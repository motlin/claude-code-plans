import {useSyncExternalStore} from "react";
import {z} from "zod";

import {composePrompt} from "./context-attach";
import {offerSessionUndo} from "./session-undo";
import {buildSideChatPrompt, sideChatBranchTitle, type SideChatMessage} from "./side-chat";

/** `stopped` ended without a settled answer, by Stop or a failed request; `error` is an API error in place of an answer. */
export type SideChatEntryStatus = "pending" | "done" | "stopped" | "error";

export interface SideChatEntry
{
	id: number;
	question: string;
	answer: string;
	status: SideChatEntryStatus;
	/** When the question was asked, in epoch milliseconds; the working line's clock counts from here. */
	startedAt: number;
	/** The API error's text, on an `error` entry. */
	error?: string;
	/** Live tool label while pending, e.g. "Reading config.ts". */
	activity?: string;
	stopping?: boolean;
	/** The user stopped the answer, whether or not some of it had arrived. */
	interrupted?: boolean;
	/** Set while "Branch to new chat" forks the session. */
	branching?: boolean;
	/** Transcript excerpts sent ahead of the question as `<!-- attach -->` blocks. */
	excerpts?: readonly string[];
}

/** A transcript excerpt waiting above the side chat input for the next question. */
export interface SideChatExcerpt
{
	id: number;
	text: string;
}

/** A question sent while Claude was answering, waiting for its turn with the excerpts it was sent with. */
export interface QueuedSideChatQuestion
{
	id: string;
	text: string;
	excerpts: readonly string[];
}

/**
 * Where an open side chat shows, like upstream: the floating card, a docked
 * `side-chat` tile in the pane host, or its own browser window.
 */
export type SideChatMode = "floating" | "docked" | "popout";

export interface SideChatSession
{
	open: boolean;
	mode: SideChatMode;
	/** Docked in the side panel but out of sight: behind another tab, or in a panel the toggle hid. */
	covered: boolean;
	/** Something asked for the side chat itself, so its input takes focus once in sight. */
	focusAsked: boolean;
	entries: readonly SideChatEntry[];
	excerpts: readonly SideChatExcerpt[];
	/** Oldest first; they go out together as one question when the answer ends. */
	queue: readonly QueuedSideChatQuestion[];
	/** The unsent question, kept here because hiding the side panel unmounts the input. */
	draft: string;
	/** Why the last request failed, shown above the input until dismissed or the next question. */
	error: string | null;
	/** The name given by Rename; absent while the tab reads "Side chat". */
	name?: string;
}

const NO_ANSWER_MESSAGE = "No answer yet. Send a message in the main chat first, then ask again.";

const EMPTY_SESSION: SideChatSession =
{
	open: false,
	mode: "docked",
	covered: false,
	focusAsked: false,
	entries: [],
	excerpts: [],
	queue: [],
	draft: "",
	error: null,
};

/**
 * Per-session side chat threads, in memory only like upstream's
 * `sideChatStore.openBySession`: a reload starts every side chat afresh.
 */
let sessions = new Map<string, SideChatSession>();
const listeners = new Set<() => void>();
const inFlight = new Map<
	number,
	{
		abort: AbortController;
		processId: string | null;
	}
>();
let nextEntryId = 1;
let nextExcerptId = 1;
let nextQueuedId = 1;
let nextCloseId = 1;

function emit(): void
{
	for (const listener of listeners) listener();
}

function update(sessionId: string, change: (session: SideChatSession) => SideChatSession): void
{
	sessions = new Map(sessions).set(sessionId, change(getSideChat(sessionId)));
	emit();
}

function updateEntry(sessionId: string, entryId: number, change: (entry: SideChatEntry) => SideChatEntry): void
{
	update(sessionId, (session) => (
	{
		...session,
		entries: session.entries.map((entry) => (entry.id === entryId ? change(entry) : entry)),
	}));
}

export function getSideChat(sessionId: string): SideChatSession
{
	return sessions.get(sessionId) ?? EMPTY_SESSION;
}

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useSideChat(sessionId: string): SideChatSession
{
	return useSyncExternalStore(
		subscribe,
		() => getSideChat(sessionId),
		() => EMPTY_SESSION,
	);
}

/** Opens the side chat, or brings a covered one into sight: its dock answers `covered` being cleared. */
export function openSideChat(sessionId: string): void
{
	update(sessionId, (session) => (
	{
		...session,
		open: true,
		covered: false,
		focusAsked: true,
	}));
}

/**
 * Upstream's `openWithContext`: opens the side chat with a transcript excerpt
 * waiting above its input. Nothing is sent until the next question. Text that
 * is already waiting is kept once, as the newest excerpt.
 */
export function openSideChatWithContext(sessionId: string, text: string): void
{
	const excerpt =
	{
		id: nextExcerptId++,
		text,
	};
	update(sessionId, (session) => (
	{
		...session,
		open: true,
		covered: false,
		focusAsked: true,
		excerpts: [...session.excerpts.filter((waiting) => waiting.text !== text), excerpt],
	}));
}

/** Asks for the input to take focus once the side chat is in sight. */
export function askSideChatFocus(sessionId: string): void
{
	setFocusAsked(sessionId, true);
}

/** The input took the focus that was asked for. */
export function answerSideChatFocus(sessionId: string): void
{
	setFocusAsked(sessionId, false);
}

function setFocusAsked(sessionId: string, focusAsked: boolean): void
{
	update(sessionId, (session) => (
	{
		...session,
		focusAsked,
	}));
}

export function removeSideChatExcerpt(sessionId: string, excerptId: number): void
{
	update(sessionId, (session) => (
	{
		...session,
		excerpts: session.excerpts.filter((excerpt) => excerpt.id !== excerptId),
	}));
}

export function setSideChatDraft(sessionId: string, draft: string): void
{
	update(sessionId, (session) => (
	{
		...session,
		draft,
	}));
}

/** Names the side chat's tab, and the sessions branched from it; a blank name brings the automatic ones back. */
export function renameSideChat(sessionId: string, name: string): void
{
	const trimmed = name.trim();
	update(sessionId, ({name: _previous, ...unnamed}) =>
		trimmed === ""
			? unnamed
			:
				{
					...unnamed,
					name: trimmed,
				},
	);
}

/** The question as the fork sees it: its excerpts as `<!-- attach -->` blocks, then the question. */
function entryPrompt({question, excerpts = []}: SideChatEntry): string
{
	return composePrompt(
		question,
		excerpts.map((text) => (
		{
			kind: "excerpt",
			text,
		})),
		[],
	);
}

/**
 * Upstream's side chat is ephemeral: closing it stops any pending answer and
 * discards the thread, waiting excerpts, draft and name, so the next open starts afresh.
 * Only the mode survives. Dock/undock/popout go through `setSideChatMode`.
 * Undo is offered, on this session's page, unless all it could bring back is a waiting excerpt.
 */
export function closeSideChat(sessionId: string): void
{
	const closed = getSideChat(sessionId);
	if (closed.entries.length > 0 || closed.name !== undefined || closed.draft.trim() !== "")
	{
		offerSessionUndo(
			{
				kind: "close_side_chat",
				sessionIds: [`side-chat-close:${nextCloseId++}`],
				place: sessionId,
				restore: () =>
				{
					restoreSideChat(sessionId, closed);
				},
			},
		);
	}
	// The queue goes first, so that the stopped answer doesn't send it.
	update(sessionId, ({name: _name, ...session}) => (
	{
		...session,
		open: false,
		focusAsked: false,
		entries: [],
		excerpts: [],
		queue: [],
		draft: "",
		error: null,
	}));
	for (const entry of closed.entries) void stopEntry(sessionId, entry.id);
}

/** The texts as waiting excerpts in front of `waiting`, leaving out those that already wait. */
function excerptsAhead(texts: readonly string[], waiting: readonly SideChatExcerpt[]): readonly SideChatExcerpt[]
{
	const waitingTexts = new Set(waiting.map(({text}) => text));
	const added = [...new Set(texts)].filter((text) => !waitingTexts.has(text));
	return [
		...added.map((text) => (
		{
			id: nextExcerptId++,
			text,
		})),
		...waiting,
	];
}

function joinTexts(texts: readonly string[]): string
{
	return texts.filter((text) => text.trim() !== "").join("\n\n");
}

/**
 * Reopens a closed side chat, ahead of whatever was started in its place. Its stopped answer stays stopped, and its
 * queued questions come back above the draft, unsent.
 */
function restoreSideChat(sessionId: string, closed: SideChatSession): void
{
	const entries = closed.entries.map(({branching: _branching, ...entry}) =>
		entry.status === "pending" ? interrupt(entry) : entry,
	);
	update(sessionId, (session) =>
	{
		const waiting = new Set(session.excerpts.map(({text}) => text));
		const name = session.name ?? closed.name;
		return {
			...session,
			open: true,
			covered: false,
			focusAsked: true,
			entries: [...entries, ...session.entries],
			excerpts: excerptsAhead(
				closed.queue.flatMap(({excerpts}) => excerpts),
				[...closed.excerpts.filter(({text}) => !waiting.has(text)), ...session.excerpts],
			),
			draft: joinTexts([...closed.queue.map(({text}) => text), closed.draft, session.draft]),
			...(name === undefined
				? {}
				:
					{
						name,
					}),
		};
	});
}

/** Hides the side chat in sight; a closed or covered one comes up. */
export function toggleSideChat(sessionId: string): void
{
	update(sessionId, (session) =>
	{
		const open = !session.open || session.covered;
		return {
			...session,
			open,
			covered: false,
			focusAsked: open,
		};
	});
}

/** Set by the dock as the side chat's side panel tab goes out of sight and comes back. */
export function setSideChatCovered(sessionId: string, covered: boolean): void
{
	update(sessionId, (session) => (
	{
		...session,
		covered,
	}));
}

/** Moves the side chat between its floating, docked and pop-out variants, keeping its thread. */
export function setSideChatMode(sessionId: string, mode: SideChatMode): void
{
	update(sessionId, (session) =>
		session.mode === mode
			? session
			:
				{
					...session,
					mode,
					focusAsked: true,
				},
	);
}

export function clearSideChat(sessionId: string): void
{
	const {entries} = getSideChat(sessionId);
	// The queue goes first, so that the stopped answer doesn't send it.
	update(sessionId, (session) => (
	{
		...session,
		entries: [],
		queue: [],
		error: null,
	}));
	for (const entry of entries) void stopEntry(sessionId, entry.id);
}

export function dismissSideChatError(sessionId: string): void
{
	update(sessionId, (session) => (
	{
		...session,
		error: null,
	}));
}

/** The answered Q/A pairs before `entryId` (or all of them), for the stateless prompt. */
function priorSideChatMessages(sessionId: string, entryId?: number): SideChatMessage[]
{
	const messages: SideChatMessage[] = [];
	for (const entry of getSideChat(sessionId).entries)
	{
		if (entry.id === entryId) break;
		if (entry.status === "done")
			messages.push(
				{
					q: entryPrompt(entry),
					a: entry.answer,
				},
			);
	}
	return messages;
}

/** Test hook: forget every side chat. */
export function resetSideChatStore(): void
{
	for (const {abort} of inFlight.values()) abort.abort();
	inFlight.clear();
	sessions = new Map();
	emit();
}

/** Sends a question with the waiting excerpts: at once, or after the answer still being written. */
export function sendSideChat(sessionId: string, question: string): void
{
	const text = question.trim();
	if (text === "") return;
	const id = `side-chat-queued:${nextQueuedId++}`;
	update(sessionId, (session) => (
	{
		...session,
		queue: [
			...session.queue,
			{
				id,
				text,
				excerpts: session.excerpts.map((excerpt) => excerpt.text),
			},
		],
		excerpts: [],
		error: null,
	}));
	flushSideChatQueue(sessionId);
}

/** Asks the whole queue as one question, led by all its excerpts, unless Claude is still answering. */
export function flushSideChatQueue(sessionId: string): void
{
	const {entries, queue} = getSideChat(sessionId);
	if (queue.length === 0 || entries.some((entry) => entry.status === "pending")) return;
	clearQueue(sessionId);
	void askSideChat(
		sessionId,
		joinTexts(queue.map(({text}) => text)),
		queue.flatMap(({excerpts}) => excerpts),
	);
}

export function removeQueued(sessionId: string, id: string): void
{
	update(sessionId, (session) => (
	{
		...session,
		queue: session.queue.filter((queued) => queued.id !== id),
	}));
}

export function clearQueue(sessionId: string): void
{
	update(sessionId, (session) => (
	{
		...session,
		queue: [],
	}));
}

/** Takes a queued question back into the input, above the draft, and its excerpts back among the waiting ones. */
export function editQueued(sessionId: string, id: string): void
{
	const edited = getSideChat(sessionId).queue.find((queued) => queued.id === id);
	if (edited === undefined) return;
	update(sessionId, (session) => (
	{
		...session,
		queue: session.queue.filter((queued) => queued !== edited),
		excerpts: excerptsAhead(edited.excerpts, session.excerpts),
		draft: joinTexts([edited.text, session.draft]),
	}));
}

/** Asks at once, then sends what was queued meanwhile, unless the question failed. */
export async function askSideChat(sessionId: string, question: string, excerpts: readonly string[] = []): Promise<void>
{
	const trimmed = question.trim();
	if (trimmed === "") return;
	const messages = priorSideChatMessages(sessionId);
	const entryId = nextEntryId++;
	const entry: SideChatEntry =
	{
		id: entryId,
		question: trimmed,
		answer: "",
		status: "pending",
		startedAt: Date.now(),
	};
	if (excerpts.length > 0) entry.excerpts = excerpts;
	update(sessionId, (session) => (
	{
		...session,
		entries: [...session.entries, entry],
		error: null,
	}));

	const abort = new AbortController();
	const flight =
	{
		abort,
		processId: null as string | null,
	};
	inFlight.set(entryId, flight);
	try
	{
		const response = await fetch(
			"/api/side-chat",
			{
				method: "POST",
				headers:
				{
					"Content-Type": "application/json",
				},
				body: JSON.stringify(
					{
						sessionId,
						messages,
						question: entryPrompt(entry),
					},
				),
				signal: abort.signal,
			},
		);
		if (!response.ok)
		{
			failRequest(sessionId, entryId, await readResponseError(response));
			return;
		}
		flight.processId = response.headers.get("X-Process-Id");
		let answer = "";
		let turnError = null as string | null;
		let requestError = null as string | null;
		await readStreamEvents(response, (event) =>
		{
			const delta = textDelta(event);
			if (delta !== null)
			{
				answer += delta;
				updateEntry(sessionId, entryId, (entry) =>
					withoutActivity(
						{
							...entry,
							answer,
						},
					),
				);
				return;
			}
			const activity = toolActivity(event);
			if (activity !== null)
			{
				updateEntry(sessionId, entryId, (entry) => (
				{
					...entry,
					activity,
				}));
				return;
			}
			const failure = streamError(event);
			if (failure !== null)
			{
				if (event.type === "result") turnError = failure;
				else requestError = failure;
			}
			else if (answer === "" && event.type === "result" && typeof event.result === "string")
			{
				answer = event.result;
			}
		});
		if (turnError !== null) failTurn(sessionId, entryId, turnError);
		else if (requestError !== null) failRequest(sessionId, entryId, requestError);
		else if (answer.trim() === "") failRequest(sessionId, entryId, NO_ANSWER_MESSAGE);
		else
			updateEntry(sessionId, entryId, (entry) =>
				finish(
					{
						...entry,
						answer,
					},
					"done",
				),
			);
	}
	catch (err)
	{
		if (abort.signal.aborted)
		{
			updateEntry(sessionId, entryId, interrupt);
		}
		else
		{
			failRequest(sessionId, entryId, err instanceof Error ? err.message : String(err));
		}
	}
	finally
	{
		inFlight.delete(entryId);
	}
	const ended = getSideChat(sessionId).entries.find(({id}) => id === entryId);
	if (ended?.status === "done" || ended?.interrupted === true) flushSideChatQueue(sessionId);
}

/** Stop a pending answer: abort the request and kill its CLI process. */
export async function stopEntry(sessionId: string, entryId: number): Promise<void>
{
	const flight = inFlight.get(entryId);
	if (flight === undefined) return;
	updateEntry(sessionId, entryId, (entry) => (
	{
		...entry,
		stopping: true,
	}));
	flight.abort.abort();
	if (flight.processId === null) return;
	try
	{
		await fetch(
			"/api/side-chat",
			{
				method: "POST",
				headers:
				{
					"Content-Type": "application/json",
				},
				body: JSON.stringify(
					{
						action: "cancel",
						processId: flight.processId,
					},
				),
			},
		);
	}
	catch
	{
		// Best effort: the process exits on its own once the answer is done.
	}
}

/**
 * "Branch to new chat": replay the side question as a real forked session via
 * `/api/chat` (the same `--fork-session` call without
 * `--no-session-persistence`), title the fork with the side chat's name, or
 * `btw: <question>` without one, and resolve with its id. Resolves null when the fork never reported a session id.
 */
export async function branchSideChatEntry(sessionId: string, entryId: number): Promise<string | null>
{
	const {entries, name} = getSideChat(sessionId);
	const entry = entries.find((e) => e.id === entryId);
	if (entry === undefined) return null;
	updateEntry(sessionId, entryId, (e) => (
	{
		...e,
		branching: true,
	}));
	try
	{
		const prompt = buildSideChatPrompt(priorSideChatMessages(sessionId, entryId), entryPrompt(entry));
		const response = await fetch(
			"/api/chat",
			{
				method: "POST",
				headers:
				{
					"Content-Type": "application/json",
				},
				body: JSON.stringify(
					{
						sessionId,
						prompt,
					},
				),
			},
		);
		if (!response.ok) throw new Error(await readResponseError(response));
		let forkedId = null as string | null;
		let error = null as string | null;
		await readStreamEvents(response, (event) =>
		{
			if (typeof event.session_id === "string" && event.session_id !== "")
			{
				forkedId = event.session_id;
			}
			error = streamError(event) ?? error;
		});
		if (error !== null) throw new Error(error);
		if (forkedId === null) return null;
		await fetch(
			`/api/sessions/${encodeURIComponent(forkedId)}/title`,
			{
				method: "PUT",
				headers:
				{
					"Content-Type": "application/json",
				},
				body: JSON.stringify(
					{
						title: name ?? sideChatBranchTitle(entry.question),
					},
				),
			},
		).catch(() => undefined);
		return forkedId;
	}
	finally
	{
		updateEntry(sessionId, entryId, ({branching: _branching, ...rest}) => rest);
	}
}

function withoutActivity(entry: SideChatEntry): SideChatEntry
{
	const {activity: _activity, ...rest} = entry;
	return rest;
}

function finish(entry: SideChatEntry, status: SideChatEntryStatus): SideChatEntry
{
	const {activity: _activity, stopping: _stopping, ...rest} = entry;
	return {
		...rest,
		status,
	};
}

/** Settles an answer the user stopped, keeping the part that had arrived. */
function interrupt(entry: SideChatEntry): SideChatEntry
{
	return {
		...finish(entry, entry.answer === "" ? "stopped" : "done"),
		interrupted: true,
	};
}

/** The API answered with an error, which stays in the thread as that question's failed turn. */
function failTurn(sessionId: string, entryId: number, error: string): void
{
	updateEntry(sessionId, entryId, (entry) => (
	{
		...finish(entry, "error"),
		error,
	}));
}

/** The request itself failed: the question stays, and the error belongs to the side chat unless its thread is gone. */
function failRequest(sessionId: string, entryId: number, error: string): void
{
	if (!getSideChat(sessionId).entries.some((entry) => entry.id === entryId)) return;
	updateEntry(sessionId, entryId, (entry) => finish(entry, "stopped"));
	update(sessionId, (session) => (
	{
		...session,
		error,
	}));
}

interface StreamEvent
{
	type?: unknown;
	subtype?: unknown;
	session_id?: unknown;
	result?: unknown;
	is_error?: unknown;
	message?: unknown;
	event?: unknown;
}

async function readResponseError(response: Response): Promise<string>
{
	const fallback = `Request failed (${response.status})`;
	const body: unknown = await response.json().catch(() => null);
	if (typeof body === "object" && body !== null && "error" in body)
	{
		return typeof body.error === "string" ? body.error : fallback;
	}
	return fallback;
}

/** Feed each parsed NDJSON line of a streaming response to `onEvent`. */
async function readStreamEvents(response: Response, onEvent: (event: StreamEvent) => void): Promise<void>
{
	if (response.body === null) return;
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	const flush = (line: string) =>
	{
		const trimmed = line.trim();
		if (trimmed === "") return;
		let parsed: unknown;
		try
		{
			parsed = JSON.parse(trimmed);
		}
		catch
		{
			return;
		}
		if (typeof parsed === "object" && parsed !== null) onEvent(parsed);
	};
	while (true)
	{
		const {done, value} = await reader.read();
		if (done) break;
		buffer += decoder.decode(
			value,
			{
				stream: true,
			},
		);
		const lines = buffer.split("\n");
		buffer = lines.pop() ?? "";
		for (const line of lines) flush(line);
	}
	flush(buffer + decoder.decode());
}

const TextDeltaEventSchema = z.object(
	{
		type: z.literal("stream_event"),
		event: z.object(
			{
				type: z.literal("content_block_delta"),
				delta: z.object(
					{
						type: z.literal("text_delta"),
						text: z.string(),
					},
				),
			},
		),
	},
);

const ToolUseBlockSchema = z.object(
	{
		type: z.literal("tool_use"),
		name: z.string(),
		input: z.object(
			{
				file_path: z.string().optional(),
				pattern: z.string().optional(),
			},
		),
	},
);

const AssistantEventSchema = z.object(
	{
		type: z.literal("assistant"),
		message: z.object(
			{
				content: z.array(z.unknown()),
			},
		),
	},
);

function textDelta(event: StreamEvent): string | null
{
	const parsed = TextDeltaEventSchema.safeParse(event);
	return parsed.success ? parsed.data.event.delta.text : null;
}

function basename(path: string): string
{
	return path.split(/[\\/]/).pop() ?? path;
}

/** Upstream's pending labels for the tools a side question typically runs. */
function toolActivityLabel({name, input}: z.infer<typeof ToolUseBlockSchema>): string | null
{
	if (name === "Read" && input.file_path !== undefined)
	{
		return `Reading ${basename(input.file_path)}`;
	}
	if (name === "Grep" && input.pattern !== undefined) return `Searching for ${input.pattern}`;
	if (name === "Glob") return "Finding files";
	return null;
}

function toolActivity(event: StreamEvent): string | null
{
	const parsed = AssistantEventSchema.safeParse(event);
	if (!parsed.success) return null;
	let label: string | null = null;
	for (const block of parsed.data.message.content)
	{
		const toolUse = ToolUseBlockSchema.safeParse(block);
		if (toolUse.success) label = toolActivityLabel(toolUse.data) ?? label;
	}
	return label;
}

function streamError(event: StreamEvent): string | null
{
	if (event.type === "result" && event.is_error === true)
	{
		return typeof event.result === "string" ? event.result : "Unknown error";
	}
	if (event.type === "error")
	{
		return typeof event.message === "string" ? event.message : "Unknown error";
	}
	return null;
}
