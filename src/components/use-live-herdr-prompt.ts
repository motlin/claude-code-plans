import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {markFailedSend, readFailedSend} from "../lib/composer-draft-store";
import {DURABLE_SENDS} from "../lib/durable-sends";
import
{
	addFailedSend,
	type FailedSend,
	newFailedSend,
	randomSendId,
	readFailedSends,
	removeFailedSend,
	takeFailedSend,
	useFailedSends,
} from "../lib/failed-send-store";
import type {DeliveryResult} from "../hooks/use-composer-queue";
import type {DeliveryOptions} from "../lib/composer-queue";
import type {PromptContext} from "../lib/panes-in-view";
import {HerdrRequestError, isAgentNotReady, sendHerdrPrompt} from "../lib/api/herdr";
import {type RejectedRefill, takeBackSend} from "../lib/context-attach";
import type {SessionLine} from "../lib/transcript";
import {unknownCommandsIn} from "../lib/unknown-command";

/**
 * Keeps the optimistic bubble for a prompt sent to the live pane until the
 * transcript echoes that prompt back (waiting in the queue, absorbed mid-turn,
 * or sent as a user record), so unrelated records landing first don't blink it out.
 */
export function useLiveHerdrPrompt(
	sessionId: string,
	transcriptRecordCount: number,
	lines: readonly SessionLine[],
	postPrompt: (sessionId: string, prompt: string, options: DeliveryOptions) => Promise<void> = sendHerdrPrompt,
	/** Hands a rejected prompt back to the session that sent it, as upstream's composer catch refills the composer. */
	onRejected?: (sessionId: string, prompt: string) => RejectedRefill,
	/** Whether the session has a live pane now; a held prompt is delivered when this turns true. */
	hasLivePane = true,
	/** Changes whenever the session's herdr pane list or revision does; a held prompt is re-sent on each change. */
	livePaneKey = "",
)
{
	const [owned, setOwned] = useState<OwnedLiveHerdrPromptState>(
		{
			sessionId,
			state: EMPTY_LIVE_HERDR_PROMPT_STATE,
			claim: null,
		},
	);
	// The page keeps this hook as it moves between sessions, so the first render of one still has the last one's state.
	const stored = owned.sessionId === sessionId ? owned.state : EMPTY_LIVE_HERDR_PROMPT_STATE;
	const setState = useCallback(
		(state: StoredLiveHerdrPromptState, claim: string | null = null) =>
		{
			setOwned(
				{
					sessionId,
					state,
					claim,
				},
			);
		},
		[sessionId],
	);
	const state = useMemo<LiveHerdrPromptState>(
		() => (
		{
			...stored,
			isPending: stored.phase !== "idle",
		}),
		[stored],
	);
	const lastPaneRef = useRef(
		{
			hasLivePane,
			livePaneKey,
		},
	);
	/** Pane changes seen so far, and how many had been seen at the latest send. */
	const paneChangesRef = useRef(0);
	const sentPaneChangesRef = useRef(0);
	/** The send the state shows. A newer send or leaving the session replaces it, and its answer then changes no state. */
	const activeSendRef = useRef<ActiveSend | null>(null);
	/** The session the page is on, null once it closes; a send still held by another session's callback shows nothing. */
	const openSessionRef = useRef<string | null>(null);
	const onRejectedRef = useRef(onRejected);
	onRejectedRef.current = onRejected;

	useEffect(() =>
	{
		openSessionRef.current = sessionId;
		// Upstream's local draft seed: a draft still equal to its failedSend re-records the rejection with the fallback copy.
		const failedSend = readFailedSend(sessionId);
		setState(
			failedSend === null
				? EMPTY_LIVE_HERDR_PROMPT_STATE
				:
					{
						phase: "idle",
						prompt: "",
						rejection:
						{
							prompt: failedSend,
							message: SEND_FAILED_MESSAGE,
							nonResendable: false,
						},
					},
		);
		return () =>
		{
			// A held prompt only waits while its session is open; its stored row then shows as Not delivered.
			openSessionRef.current = null;
			activeSendRef.current = null;
		};
	}, [sessionId, setState]);

	useEffect(() =>
	{
		const active = activeSendRef.current;
		if (active === null || active.held) return;
		const prompt = stored.prompt.trim();
		const echoed = lines.some(
			(line) =>
				(line.lineIndex >= active.recordCount && echoedPromptText(line)?.trim() === prompt) ||
				unknownCommandsIn(line).some(
					({name, args, lineIndex}) =>
						lineIndex >= active.recordCount && `/${name} ${args}`.trim() === prompt,
				),
		);
		if (!echoed) return;
		activeSendRef.current = null;
		setState(EMPTY_LIVE_HERDR_PROMPT_STATE);
	}, [lines, setState, stored.prompt]);

	const send = useCallback(
		async (
			prompt: string,
			{
				rejection,
				failed,
				...options
			}: DeliveryOptions &
			{
				/** Upstream `sendWithOutcome`: a refused send throws to the caller and leaves the composer alone. */
				rejection?: "throw";
				/** A re-send, of a held prompt or a durable retry: refused again, the row keeps this id and first send time. */
				failed?: FailedSend;
			} = {},
		): Promise<DeliveryResult> =>
		{
			const {panesInView} = options;
			const active: ActiveSend =
			{
				row: failed ?? newFailedSend(prompt),
				claim: randomSendId(),
				context:
					panesInView === undefined
						? {}
						:
							{
								panesInView,
							},
				recordCount: transcriptRecordCount,
				held: false,
			};
			if (openSessionRef.current === sessionId)
			{
				// Another held prompt gives up its place and shows as Not delivered, as when such a row is retried over it.
				activeSendRef.current = active;
				sentPaneChangesRef.current = paneChangesRef.current;
				setState(
					{
						phase: "sending",
						prompt,
						rejection: null,
					},
					active.claim,
				);
			}
			/** Ends the send with the state it leaves, unless the state now shows another send or session. */
			const settle = (state: StoredLiveHerdrPromptState) =>
			{
				if (activeSendRef.current !== active) return;
				activeSendRef.current = null;
				setState(state);
			};
			try
			{
				await postPrompt(sessionId, prompt, options);
				if (activeSendRef.current === active)
					setState(
						{
							phase: "sent",
							prompt,
							rejection: null,
						},
					);
				return "sent";
			}
			catch (error)
			{
				if (isAgentNotReady(error))
				{
					// A re-send has no queue to go back to, so its row returns.
					if (failed !== undefined)
					{
						addFailedSend(sessionId, active.row);
						settle(EMPTY_LIVE_HERDR_PROMPT_STATE);
						return "not-delivered";
					}
					settle(EMPTY_LIVE_HERDR_PROMPT_STATE);
					return "not-ready";
				}
				// Upstream `heldForHost`: with no pane to type into, the row waits for one instead of failing.
				if (isNoLivePane(error))
				{
					if (activeSendRef.current !== active)
					{
						addFailedSend(sessionId, active.row);
						return "not-delivered";
					}
					// Stored from the start, since a reload runs no cleanup.
					addFailedSend(
						sessionId,
						{
							...active.row,
							heldBy: active.claim,
						},
					);
					active.held = true;
					setState(
						{
							phase: "held",
							prompt,
							rejection: null,
						},
						active.claim,
					);
					return "held";
				}
				if (rejection === "throw")
				{
					settle(EMPTY_LIVE_HERDR_PROMPT_STATE);
					throw error;
				}
				// Upstream's durable send (`markPendingFailed`): the prompt stays as a Not delivered row, with no card or refill.
				if (DURABLE_SENDS)
				{
					addFailedSend(sessionId, active.row);
					settle(EMPTY_LIVE_HERDR_PROMPT_STATE);
					return "not-delivered";
				}
				// Upstream `local_send_rejected`: the bubble goes, the card and the refilled composer take over.
				// A prompt whose tiles came back can't be resent as is, and its draft carries no failedSend.
				// One whose diff comments went back in the queue resends as the refilled text, whose submit takes them again.
				// It goes back to the session that sent it; a view since moved to another session keeps its own state.
				const refill = onRejectedRef.current?.(sessionId, prompt);
				const nonResendable = refill?.restoredAttachments === true;
				const refilled = refill?.text ?? prompt;
				if (!nonResendable) markFailedSend(sessionId, refilled);
				settle(
					{
						phase: "idle",
						prompt: "",
						rejection:
						{
							prompt: refilled,
							message:
								error instanceof Error && error.message !== "" ? error.message : SEND_FAILED_MESSAGE,
							nonResendable,
						},
					},
				);
				return "refilled";
			}
		},
		[postPrompt, sessionId, setState, transcriptRecordCount],
	);

	/** Lets go of a held prompt whose stored row another tab took. */
	const releaseHeld = useCallback(() =>
	{
		activeSendRef.current = null;
		setState(EMPTY_LIVE_HERDR_PROMPT_STATE);
	}, [setState]);

	const storedSends = useFailedSends(sessionId);
	const claim = owned.sessionId === sessionId ? owned.claim : null;
	const failedSends = useMemo(
		() => (claim === null ? storedSends : storedSends.filter((row) => row.heldBy !== claim)),
		[claim, storedSends],
	);

	useEffect(() =>
	{
		const active = activeSendRef.current;
		if (active?.held === true && !readFailedSends(sessionId).some((row) => row.heldBy === active.claim))
			releaseHeld();
	}, [releaseHeld, sessionId, storedSends]);

	/**
	 * Only a pane change re-sends a held prompt: the server answers no-live-pane once its pane table has
	 * dropped the pane, so the pane coming back is a change. Comparing with the count at Send also catches a
	 * change that landed before the refusal did. A session whose pane list reads the same before and after
	 * (the pane left and returned between two reads) gives no change; that prompt stays in its held row,
	 * where Withdraw takes it back.
	 */
	useEffect(() =>
	{
		const last = lastPaneRef.current;
		if (last.hasLivePane !== hasLivePane || last.livePaneKey !== livePaneKey)
		{
			lastPaneRef.current =
			{
				hasLivePane,
				livePaneKey,
			};
			paneChangesRef.current += 1;
		}
		const active = activeSendRef.current;
		if (
			stored.phase === "held" &&
			active !== null &&
			hasLivePane &&
			paneChangesRef.current !== sentPaneChangesRef.current
		)
		{
			const failed = takeFailedSend(sessionId, active.row.id, active.claim);
			if (failed === null)
			{
				releaseHeld();
				return;
			}
			void send(
				failed.prompt,
				{
					...active.context,
					failed,
				},
			);
		}
	}, [hasLivePane, livePaneKey, releaseHeld, send, sessionId, stored.phase]);

	/** Upstream `onRecallHeld`: the held row goes and its text returns to the composer above the draft. */
	const withdraw = useCallback(() =>
	{
		// A composer that refuses it (a command in bash mode) leaves the held row in place.
		const active = activeSendRef.current;
		if (stored.phase !== "held" || active === null || !takeBackSend(sessionId, stored.prompt)) return;
		takeFailedSend(sessionId, active.row.id, active.claim);
		releaseHeld();
	}, [releaseHeld, sessionId, stored.phase, stored.prompt]);

	/** Upstream `retryFailedSend`: the stored text goes again; refused again, the row comes back as it was. */
	const retryFailedSend = useCallback(
		async (id: string): Promise<DeliveryResult | null> =>
		{
			const failed = takeFailedSend(sessionId, id);
			if (failed === null) return null;
			return send(
				failed.prompt,
				{
					failed,
				},
			);
		},
		[send, sessionId],
	);

	/** Upstream `discardFailedSend`: the row goes and nothing is sent. */
	const discardFailedSend = useCallback(
		(id: string) =>
		{
			removeFailedSend(sessionId, id);
		},
		[sessionId],
	);

	const clearRejection = useCallback(() =>
	{
		setOwned((current) =>
			current.sessionId !== sessionId || current.state.rejection === null
				? current
				:
					{
						...current,
						state:
						{
							...current.state,
							rejection: null,
						},
					},
		);
	}, [sessionId]);

	return {
		send,
		clearRejection,
		withdraw,
		state,
		failedSends,
		retryFailedSend,
		discardFailedSend,
	};
}

/** herdr's answer for a session with no live pane to type into: hold the prompt until one appears. */
function isNoLivePane(error: unknown): boolean
{
	return (
		error instanceof HerdrRequestError && (error.code === "session-not-found" || error.code === "pane-not-found")
	);
}

/** The prompt text a line hands back to the person, or null for a line that echoes no prompt. */
function echoedPromptText(line: SessionLine): string | null
{
	switch (line.type)
	{
		case "queued-prompt":
			return line.content;
		case "user":
			return line.message?.content === undefined ? null : promptText(line.message.content);
		case "attachment":
			return line.humanPrompt === undefined ? null : promptText(line.humanPrompt.content);
		default:
			return null;
	}
}

function promptText(
	content:
		| string
		| readonly
		  {
				type: string;
				text?: unknown;
		  }[],
): string
{
	if (typeof content === "string") return content;
	return content
		.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : []))
		.join("\n");
}

/** Upstream `MjKIej4fmp`, for a rejection with no error text. */
const SEND_FAILED_MESSAGE = "Send failed";

/** A send the pane refused: the text put back in the composer, herdr's message, and whether Try again can resend it. */
export interface SendRejection
{
	prompt: string;
	message: string;
	nonResendable: boolean;
}

/**
 * Where the live-pane prompt is: `sending` while the POST is in flight (upstream's
 * `deliveryStatus:"sending"` row), `sent` once herdr typed it and the transcript has yet to echo it,
 * `held` while the session has no live pane to take it (upstream's `heldForHost` row).
 */
type LiveHerdrPromptPhase = "idle" | "sending" | "sent" | "held";

interface StoredLiveHerdrPromptState
{
	phase: LiveHerdrPromptPhase;
	prompt: string;
	rejection: SendRejection | null;
}

/** The state with the session it belongs to; any other session on the page reads as idle. */
interface OwnedLiveHerdrPromptState
{
	sessionId: string;
	state: StoredLiveHerdrPromptState;
	/** The claim of the send the state shows, whose stored row is hidden so the message shows once. */
	claim: string | null;
}

/** One send from Send to its echo, refusal or withdrawal. */
interface ActiveSend
{
	/** The Not delivered row it becomes if refused; a re-send keeps it, so the first send time stands. */
	row: FailedSend;
	/** Marks the stored row as held by this send, so no other tab's hold of the same row passes for it. */
	claim: string;
	/** The panes it was sent with, which every re-send of it carries. */
	context: PromptContext;
	/** Transcript records at Send; only a later one can echo it. */
	recordCount: number;
	/** Refused for want of a pane and waiting for one. */
	held: boolean;
}

interface LiveHerdrPromptState extends StoredLiveHerdrPromptState
{
	/** The pane has a prompt of ours on the way: sending, sent, or held for a pane. */
	isPending: boolean;
}

const EMPTY_LIVE_HERDR_PROMPT_STATE: StoredLiveHerdrPromptState =
{
	phase: "idle",
	prompt: "",
	rejection: null,
};
