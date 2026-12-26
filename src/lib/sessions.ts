import {createReadStream} from "node:fs";
import {trackedCreateReadStream} from "./perf/tracked-fs";
import {readdir, readFile, stat} from "node:fs/promises";
import {basename, dirname, join} from "node:path";
import {bridgePushedTitle} from "./bridge-pushed-title-store";
import {createLineReader} from "./line-reader";
import {generatedTitleSources, isPaneNameTitle} from "./session-title-generator";
import {decodeProjectDir, resolveProjectName} from "./memory";
import {TypedJsonValueSchema, type JsonValue} from "./hook-events";
import {isRecord} from "./narrow";
import {z} from "zod";
import {normalizeGitBranch} from "./git-branch";
import
{
	AiTitleRecordSchema,
	BridgeSessionRecordSchema,
	CustomTitleRecordSchema,
	CustomTitleSidecarSchema,
	HistorySuppressionRecordSchema,
	SessionsIndexSchema,
} from "./runtime-schemas";
import {ActiveChainMessageCounter} from "./message-count";
import type {SessionCostState} from "./session-cost";
import {costStateFromRecord} from "./session-cost-record";
import {narrationProse} from "./thinking-narration";
import {isCaveatLine, isCommandLine, isStdoutLine} from "./transcript";

/** The session's pull request, from its latest `pr-link` transcript record. */
export interface SessionPrLink
{
	number: number;
	url: string;
	repository: string;
}

export interface SessionEntry
{
	id: string;
	title: string;
	/** `title` only stands in for a missing one (the folder, else "Untitled"); renaming starts empty. */
	titleIsStandIn?: true | undefined;
	firstPrompt?: string | undefined;
	/** The newest prompt the user typed, on one line and capped at 500 characters plus an ellipsis (`recapText`), from the index. */
	lastUserMessage?: string | undefined;
	/** The newest away summary after the last typed prompt, from the index. */
	recap?: string | undefined;
	summary?: string | undefined;
	customTitle?: string | undefined;
	/** The CLI's latest generated ai-title, which a custom title outranks. */
	aiTitle?: string | undefined;
	mtime: Date;
	created: Date;
	project: string;
	projectName: string;
	projectPath?: string | undefined;
	messageCount: number;
	gitBranch?: string | undefined;
	cwd?: string | undefined;
	isSidechain: boolean;
	entrypoint?: string | undefined;
	sessionKind?: string | undefined;
	teamNames?: string[] | undefined;
	forkedFromSessionId?: string | undefined;
	/** Epoch ms the fork was detached from its parent (`detached_sessions`). */
	detachedAt?: number | undefined;
	pr?: SessionPrLink | undefined;
	/** Epoch ms of the transcript's newest turn-ending record, from the index. */
	turnEndedAt?: number | undefined;
	/** Epoch ms of the main thread's trailing API error record, from the index. */
	erroredAt?: number | undefined;
	/** Bridged to claude.ai/code by Remote Control, from the index. */
	remoteControl?: true | undefined;
}

export interface SessionProjectGroup
{
	project: string;
	projectName: string;
	sessions: SessionEntry[];
}

/**
 * Internal type for readSession() tool call pairing.
 * Not exported -- consumers that need a tool call shape should use
 * ToolCallLike from session-utils.ts instead.
 */
interface ToolCallInfo
{
	id: string;
	name: string;
	input: Record<string, unknown>;
	result?: string;
	isError?: boolean;
	startedAt?: string;
	duration?: number;
	sourceUuid: string;
	resultUuid?: string;
}

type MessageContent =
	|
	  {
			type: "text";
			text: string;
			sourceUuid: string;
	  }
	|
	  {
			type: "thinking";
			thinking: string;
			sourceUuid: string;
	  }
	|
	  {
			type: "image";
			mediaType: string;
			data: string;
			sourceUuid: string;
	  }
	|
	  {
			type: "document";
			mediaType: string;
			data: string;
			sourceUuid: string;
	  }
	|
	  {
			type: "tool_use";
			id: string;
			name: string;
			input: Record<string, unknown>;
			sourceUuid: string;
	  }
	|
	  {
			type: "tool_result";
			toolUseId: string;
			content: string;
			isError: boolean;
			sourceUuid: string;
	  }
	|
	  {
			type: "command";
			name: string;
			args?: string;
			sourceUuid: string;
	  }
	|
	  {
			type: "bash-input";
			command: string;
			sourceUuid: string;
	  }
	|
	  {
			type: "bash-output";
			stdout: string;
			stderr: string;
			sourceUuid: string;
	  };

interface SessionMessage
{
	role: "user" | "assistant";
	textBlocks: string[];
	content: MessageContent[];
	toolCalls: ToolCallInfo[];
	timestamp: string;
	isCommand?: boolean;
}

interface SessionDetail
{
	id: string;
	title: string;
	projectName: string;
	projectId: string;
	messages: SessionMessage[];
	messageCount: number;
	uuidToLine: Map<string, number>;
	entrypoint?: string | undefined;
	sessionKind?: string | undefined;
	teamNames?: string[] | undefined;
	forkedFromSessionId?: string | undefined;
	costState?: SessionCostState | undefined;
}

export type {SessionLine, MessageSessionLine, SessionContentBlock} from "./transcript";

/**
 * Information about a tool_result paired with its tool_use.
 */
export interface ToolResultInfo
{
	result: string;
	isError: boolean;
	/** The user rejected or interrupted the call, so upstream labels it "Stopped" rather than "Failed". */
	stopped?: boolean | undefined;
	/** Upstream `vl`'s `interrupted`: the errored call was cut short rather than refused (see `isInterruptedToolResult`). */
	interrupted?: boolean | undefined;
	/** The call never started: rejected at its prompt or skipped (see `isNeverRanToolResult`). */
	neverRan?: boolean | undefined;
	/** The user rejected the call with a typed reply, so upstream labels it "Denied" rather than "Failed". */
	denied?: boolean | undefined;
	/** The words the person typed when they denied the call (upstream `Kc`); see `deniedReply`. */
	deniedReply?: string | undefined;
	/** The auto-mode classifier refused the call or gave no verdict, so upstream labels it "Blocked" rather than "Failed". */
	blocked?: boolean | undefined;
	/** The classifier's reason for a blocked call; see `autoModeDenial`. */
	blockedReason?: string | undefined;
	/** The classifier gave no verdict for a blocked call. */
	blockedNoVerdict?: "unanswered" | undefined;
	/** An open question whose CLI died, drawn stopped with upstream's "Not answered" note; see `withOrphanedQuestions`. */
	orphaned?: boolean | undefined;
	resultUuid: string;
	duration?: number | undefined;
	/** Label-relevant bits of the record's `toolUseResult`; see `toolResultMetaFrom`. */
	resultMeta?: ToolResultMeta | undefined;
	/** The artifact an `Artifact` publish/open result points at; see `parseArtifactOutput`. */
	artifact?: ParsedArtifact | undefined;
	/** The artifacts an `Artifact` `list` call returned. */
	artifactList?: ArtifactListEntry[] | undefined;
	/** How the call was permitted or denied, from the result record's `permissionDecision`. */
	permission?: PermissionDecision | undefined;
	/** Whether the Bash call ran inside the sandbox, from the result record's top-level `sandboxed`. */
	sandboxed?: boolean | undefined;
	/** Why Claude Code did not treat an MCP call as read-only, from the result record's `mcpCallNotReadOnly`. */
	mcpCallNotReadOnly?: McpCallNotReadOnly | undefined;
	/** The images the result returned, such as a Read of a .png or a browser screenshot. */
	images?: readonly ToolResultImage[] | undefined;
	/** Upstream's generic output shape, kept only when it carries a note or reads "No output"; see `classifyToolOutput`. */
	outputShape?: ToolOutputShape | undefined;
	/** The whole result pretty-printed, when it is JSON short enough for a code tile; `result` may be cut. */
	resultJson?: string | undefined;
}

import type {ToolResultImage} from "./session-utils";
import type {ToolResultMeta} from "./tool-labels";
import type {ToolOutputShape} from "./tool-output-shape";
import type {ParsedArtifact} from "./artifact-output";
import type {ArtifactListEntry} from "./artifact-schemas";
import type {McpCallNotReadOnly, PermissionDecision} from "./permission-decision";
import
{
	cleanPromptText,
	stripCommandTags,
	parseBashInput,
	parseBashOutput,
	parseCommandBlock,
	isRequestInterrupted,
	summarizeToolCalls,
	summarizeToolCallsStructured,
	formatToolName,
	extractToolResultContent,
	stripResultTags,
	truncateResult,
} from "./session-utils";
import {extractSessionTitle, isInformativePrompt} from "./prompt-title";

export {parseCommandBlock, extractSessionTitle, summarizeToolCalls, summarizeToolCallsStructured, formatToolName};

/**
 * The fields of a user/assistant `message` the session readers use. Loose, not
 * the strict JsonlRecordSchema: a record that drifts from the strict schema
 * should still render here.
 */
const RawMessageSchema = z.looseObject(
	{
		role: z.string().optional(),
		content: z
			.union([
				z.string(),
				z.array(
					z.looseObject(
						{
							type: z.string(),
							text: z.string().optional(),
							thinking: z.string().optional(),
							name: z.string().optional(),
							id: z.string().optional(),
							input: z.looseObject({}).optional(),
							tool_use_id: z.string().optional(),
							content: z.unknown().optional(),
							is_error: z.boolean().optional(),
							source: z
								.looseObject(
									{
										type: z.string(),
										media_type: z.string(),
										data: z.string(),
									},
								)
								.optional(),
						},
					),
				),
			])
			.optional(),
	},
);

const SHELL_COMPLETION_RE = /^(?:Already up to date|Done in \d+(?:\.\d+)?(?:ms|s)(?: using \S+)?)/;

function isPastedShellOutput(text: string): boolean
{
	const lines = text
		.trim()
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	const [first, ...rest] = lines;
	return (
		lines.length >= 3 &&
		first !== undefined &&
		/^>\s+\S/.test(first) &&
		rest.some((line) => SHELL_COMPLETION_RE.test(line))
	);
}

function isSessionTitlePrompt(text: string): boolean
{
	if (!text.trim() || isPastedShellOutput(text) || isRequestInterrupted(text)) return false;
	const line =
	{
		type: "user" as const,
		message:
		{
			content: text,
		},
		lineIndex: 0,
	};
	return !isCaveatLine(line) && !isCommandLine(line) && !isStdoutLine(line);
}

/**
 * A session's opening prompt plus whether the CLI injected it. `isMeta` marks a
 * record the user did not type — a slash-command body or stop-hook feedback —
 * and only those may have their template boilerplate stripped for the title.
 */
export interface FirstUserPrompt
{
	text: string;
	isMeta: boolean;
}

function extractFirstUserText(line: string): FirstUserPrompt | null
{
	try
	{
		const obj: unknown = JSON.parse(line);
		if (!isRecord(obj) || obj["type"] !== "user") return null;

		const message = RawMessageSchema.safeParse(obj["message"]);
		const content = message.success ? message.data.content : undefined;
		if (!content) return null;

		const isMeta = obj["isMeta"] === true;

		if (typeof content === "string")
		{
			return isSessionTitlePrompt(content)
				?
					{
						text: content,
						isMeta,
					}
				: null;
		}

		if (Array.isArray(content))
		{
			for (const block of content)
			{
				if (block.type === "text" && typeof block.text === "string" && isSessionTitlePrompt(block.text))
				{
					return {
						text: block.text,
						isMeta,
					};
				}
			}
		}
	}
	catch
	{
		// skip malformed lines
	}
	return null;
}

/**
 * How many opening user records to weigh before settling for the first one. A
 * session whose user turns are all acknowledgements would otherwise stream to
 * the end of a multi-megabyte transcript looking for a request that is not
 * there.
 */
const MAX_TITLE_CANDIDATES = 20;

/**
 * The opening user message that says what a session is for. That is usually
 * the first one, but a resumed session opens with the user answering an
 * earlier question -- "yes", "x", "resume" -- so those are passed over for the
 * next message that asks for something. When none does, the acknowledgement
 * still beats titling the session with its id.
 */
export async function readFirstUserMessage(filePath: string): Promise<FirstUserPrompt | null>
{
	const rl = createLineReader(
		createReadStream(
			filePath,
			{
				encoding: "utf-8",
			},
		),
	);

	const collector = new FirstUserMessageCollector();
	try
	{
		for await (const line of rl)
		{
			if (!line.trim()) continue;
			if (collector.add(line)) break;
		}
	}
	finally
	{
		await rl.close();
	}
	return collector.result();
}

/** readFirstUserMessage one line at a time, for callers that already stream the transcript. */
export class FirstUserMessageCollector
{
	private found: FirstUserPrompt | null = null;
	private fallback: FirstUserPrompt | null = null;
	private examined = 0;
	private settled = false;

	/** Returns true once later lines can no longer change the result. */
	add(line: string): boolean
	{
		if (this.settled) return true;
		const prompt = extractFirstUserText(line);
		if (prompt === null) return false;
		if (
			isInformativePrompt(
				prompt.text,
				{
					isMeta: prompt.isMeta,
				},
			)
		)
		{
			this.found = prompt;
			this.settled = true;
		}
		else
		{
			this.fallback ??= prompt;
			if (++this.examined >= MAX_TITLE_CANDIDATES) this.settled = true;
		}
		return this.settled;
	}

	result(): FirstUserPrompt | null
	{
		return this.found ?? this.fallback;
	}
}

/**
 * The text a user record's bubble shows, or null when the user typed none of it:
 * meta and compact-summary records, tool results, slash commands with their
 * caveat and stdout, bash-mode records, interruptions, and anything left empty
 * once the harness tags the bubble hides (`<task-notification>`,
 * `<system-reminder>`, ...) are stripped.
 */
export function typedRecordPromptText(obj: unknown): string | null
{
	if (!isRecord(obj) || obj["type"] !== "user") return null;
	if (obj["isMeta"] === true || obj["isCompactSummary"] === true || obj["isVisibleInTranscriptOnly"] === true)
	{
		return null;
	}
	const message = RawMessageSchema.safeParse(obj["message"]);
	const content = message.success ? message.data.content : undefined;
	if (content === undefined) return null;
	const texts =
		typeof content === "string"
			? [content]
			: content.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : []));
	for (const text of texts)
	{
		if (!isSessionTitlePrompt(text) || parseBashInput(text) !== null || parseBashOutput(text) !== null) continue;
		const cleaned = cleanPromptText(text);
		if (cleaned !== "") return cleaned;
	}
	return null;
}

/** The command of a typed `! command` record (`<bash-input>`), as upstream's bash history extractor reads it. */
function typedRecordBashCommand(obj: unknown): string | null
{
	if (!isRecord(obj) || obj["type"] !== "user" || obj["isMeta"] === true) return null;
	const message = RawMessageSchema.safeParse(obj["message"]);
	const content = message.success ? message.data.content : undefined;
	if (content === undefined) return null;
	const texts =
		typeof content === "string"
			? [content]
			: content.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : []));
	for (const text of texts)
	{
		const command = parseBashInput(text)?.command;
		if (command !== undefined && command.trim() !== "") return command;
	}
	return null;
}

/**
 * Every prompt the user typed into a session, oldest first, as its bubble shows it, and every `! command` they
 * ran, oldest first; harness-injected records are skipped.
 */
export async function readSessionPrompts(filePath: string): Promise<
{
	prompts: string[];
	bashCommands: string[];
}>
{
	const rl = createLineReader(
		createReadStream(
			filePath,
			{
				encoding: "utf-8",
			},
		),
	);
	const prompts: string[] = [];
	const bashCommands: string[] = [];
	try
	{
		for await (const line of rl)
		{
			if (!line.trim()) continue;
			let obj: unknown;
			try
			{
				obj = JSON.parse(line);
			}
			catch
			{
				continue;
			}
			const prompt = typedRecordPromptText(obj);
			if (prompt !== null) prompts.push(prompt);
			const command = typedRecordBashCommand(obj);
			if (command !== null) bashCommands.push(command);
		}
	}
	finally
	{
		await rl.close();
	}
	return {
		prompts,
		bashCommands,
	};
}

async function readSessionMessageCount(filePath: string): Promise<number>
{
	const rl = createLineReader(
		createReadStream(
			filePath,
			{
				encoding: "utf-8",
			},
		),
	);
	const messages = new ActiveChainMessageCounter();

	try
	{
		for await (const line of rl)
		{
			if (!line.trim()) continue;
			try
			{
				messages.add(JSON.parse(line));
			}
			catch
			{
				// skip malformed lines
			}
		}
	}
	finally
	{
		await rl.close();
	}

	return messages.count();
}

/**
 * Count messages by streaming the transcript. The messageCount recorded in
 * sessions-index.json is deliberately ignored: it counts with Claude Code's
 * own definition, which disagrees with ours (see message-count.ts).
 */
async function resolveMessageCount(filePath: string): Promise<number>
{
	try
	{
		return await readSessionMessageCount(filePath);
	}
	catch
	{
		return 0;
	}
}

export async function resolveFirstPrompt(
	indexedPrompt: string | undefined,
	filePath: string,
): Promise<FirstUserPrompt | null>
{
	// sessions-index.json records the typed `/command` line, never the body the
	// CLI expands it into, so an indexed prompt is never a meta record. It also
	// records a bare "yes" as faithfully as a request, so an uninformative one
	// sends us to the transcript for a message that names the work.
	const indexed =
		indexedPrompt && isSessionTitlePrompt(indexedPrompt)
			?
				{
					text: indexedPrompt,
					isMeta: false,
				}
			: null;
	if (indexed !== null && isInformativePrompt(indexed.text)) return indexed;
	try
	{
		return (await readFirstUserMessage(filePath)) ?? indexed;
	}
	catch
	{
		return indexed;
	}
}

/**
 * Title precedence matches the `claude --resume` picker: a user-set custom
 * title, then the CLI's generated ai-title, then the sessions-index summary,
 * then the first prompt. A session bridged to claude.ai/code (Remote Control)
 * instead puts the ai-title first, because claude.ai/code titles it by the
 * generated title and never sees a local custom title. The `title` column in
 * the index mirrors this order (see indexSessionsIndex's coalesce). A bridged
 * session whose custom title only repeats its pane name takes the title this
 * app generated from its conversation (session-title-generator.ts) first, as
 * claude.ai/code retitles it on the server; a deliberate /rename still wins.
 */
export function resolveSessionTitle(entry: {
	customTitle?: string | undefined;
	aiTitle?: string | undefined;
	bridged?: boolean | undefined;
	generatedTitle?: string | undefined;
	agentName?: string | undefined;
	cwdBasename?: string | undefined;
	summary?: string | undefined;
	firstPrompt?: FirstUserPrompt | undefined;
	sessionId: string;
}): string
{
	const named = namedSessionTitle(entry);
	if (named) return named;
	if (entry.summary) return entry.summary;
	if (entry.firstPrompt)
	{
		return extractSessionTitle(
			entry.firstPrompt.text,
			entry.sessionId,
			{
				isMeta: entry.firstPrompt.isMeta,
			},
		);
	}
	return entry.sessionId;
}

/** The generated, custom or ai title a session is named by, in resolveSessionTitle's order, or undefined when it has none. */
function namedSessionTitle(sources: {
	customTitle?: string | undefined;
	aiTitle?: string | undefined;
	bridged?: boolean | undefined;
	generatedTitle?: string | undefined;
	agentName?: string | undefined;
	cwdBasename?: string | undefined;
}): string | undefined
{
	if (sources.bridged && sources.generatedTitle?.trim() && isPaneNameTitle(sources.customTitle, sources))
	{
		return sources.generatedTitle;
	}
	const [first, second] = sources.bridged
		? [sources.aiTitle, sources.customTitle]
		: [sources.customTitle, sources.aiTitle];
	return first ?? second;
}

export interface SessionTitleSources
{
	customTitle: string | undefined;
	aiTitle: string | undefined;
	/**
	 * The transcript carries a `bridge-session` record, so claude.ai/code shows this session too and titles it by
	 * its ai-title — unless the custom title is the one this app pushed to claude.ai/code, which it shows as well.
	 */
	bridged: boolean;
}

/** Whether a raw transcript line can hold a record TitleRecordCollector reads. */
export function isTitleSourceLine(line: string): boolean
{
	return line.includes('"custom-title"') || line.includes('"ai-title"') || line.includes('"bridge-session"');
}

/**
 * Accumulates custom-title, ai-title and bridge-session records while a caller
 * streams a transcript. Titles are last-wins; an empty custom-title clears the name.
 */
export class TitleRecordCollector
{
	private customTitle: string | undefined;
	private sawCustomTitle = false;
	private aiTitle: string | undefined;
	private bridged = false;

	add(record: unknown): void
	{
		const bridge = BridgeSessionRecordSchema.safeParse(record);
		if (bridge.success)
		{
			if (bridge.data.bridgeSessionId) this.bridged = true;
			return;
		}
		const custom = CustomTitleRecordSchema.safeParse(record);
		if (custom.success)
		{
			this.sawCustomTitle = true;
			this.customTitle = custom.data.customTitle || undefined;
			return;
		}
		const ai = AiTitleRecordSchema.safeParse(record);
		if (ai.success)
		{
			this.aiTitle = ai.data.aiTitle || undefined;
		}
	}

	/** The sidecar is consulted only when the transcript never named the session. */
	async finish(transcriptPath: string): Promise<SessionTitleSources>
	{
		const customTitle = this.sawCustomTitle ? this.customTitle : await readCustomTitleSidecar(transcriptPath);
		const pushed =
			customTitle !== undefined && bridgePushedTitle(basename(transcriptPath, ".jsonl")) === customTitle;
		return {
			customTitle,
			aiTitle: this.aiTitle,
			bridged: this.bridged && !pushed,
		};
	}
}

async function readCustomTitleSidecar(transcriptPath: string): Promise<string | undefined>
{
	const sidecarPath = join(dirname(transcriptPath), basename(transcriptPath, ".jsonl"), "custom-title.json");
	let raw: string;
	try
	{
		raw = await readFile(sidecarPath, "utf-8");
	}
	catch
	{
		return undefined;
	}
	try
	{
		const parsed = CustomTitleSidecarSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data.customTitle || undefined : undefined;
	}
	catch
	{
		return undefined;
	}
}

export async function readSessionTitleSources(filePath: string): Promise<SessionTitleSources>
{
	const collector = new TitleRecordCollector();
	const rl = createLineReader(
		createReadStream(
			filePath,
			{
				encoding: "utf-8",
			},
		),
	);
	try
	{
		for await (const line of rl)
		{
			if (!isTitleSourceLine(line)) continue;
			try
			{
				collector.add(JSON.parse(line));
			}
			catch
			{
				// skip malformed lines
			}
		}
	}
	catch
	{
		// unreadable transcript: fall through to the sidecar
	}
	finally
	{
		await rl.close();
	}
	return collector.finish(filePath);
}

/** A transcript's Remote Control bridge, from its `bridge-session` and `history-suppression` records. */
export interface BridgeSession
{
	/** The claude.ai/code session the transcript was bridged to, from its latest `bridge-session` record. */
	bridgeSessionId: string | null;
	/**
	 * Non-null when the latest `bridge-session` record says the CLI did not backfill this session's history to
	 * claude.ai (`noHistoryBackfill`), with the latest `history-suppression` record's cause when there is one.
	 */
	remoteHistory:
	{
		cause: string | null;
	} | null;
}

/** Reads a transcript's Remote Control bridge; a missing or unreadable file has none. */
export async function readBridgeSession(filePath: string): Promise<BridgeSession>
{
	let bridgeSessionId: string | null = null;
	let noHistoryBackfill = false;
	let cause: string | null = null;
	const rl = createLineReader(
		createReadStream(
			filePath,
			{
				encoding: "utf-8",
			},
		),
	);
	try
	{
		for await (const line of rl)
		{
			const bridge = line.includes('"bridge-session"');
			if (!bridge && !line.includes('"history-suppression"')) continue;
			try
			{
				const record: unknown = JSON.parse(line);
				if (bridge)
				{
					const parsed = BridgeSessionRecordSchema.safeParse(record);
					if (parsed.success && parsed.data.bridgeSessionId !== undefined)
					{
						bridgeSessionId = parsed.data.bridgeSessionId;
						noHistoryBackfill = parsed.data.noHistoryBackfill === true;
					}
				}
				else
				{
					const parsed = HistorySuppressionRecordSchema.safeParse(record);
					if (parsed.success) cause = parsed.data.cause;
				}
			}
			catch
			{
				// skip malformed lines
			}
		}
	}
	catch
	{
		return {
			bridgeSessionId: null,
			remoteHistory: null,
		};
	}
	finally
	{
		await rl.close();
	}
	return {
		bridgeSessionId,
		remoteHistory: noHistoryBackfill
			?
				{
					cause,
				}
			: null,
	};
}

async function listSessionsForProject(projectsDir: string, project: string): Promise<SessionEntry[] | null>
{
	const projectDir = join(projectsDir, project);
	const indexPath = join(projectDir, "sessions-index.json");
	let raw: string;
	try
	{
		raw = await readFile(indexPath, "utf-8");
	}
	catch
	{
		return null;
	}

	let parsed: unknown;
	try
	{
		parsed = JSON.parse(raw);
	}
	catch
	{
		return null;
	}

	const result = SessionsIndexSchema.safeParse(parsed);
	if (!result.success)
	{
		return null;
	}

	const firstProjectPath = result.data.entries[0]?.projectPath;
	const projectName = decodeProjectDir(project, firstProjectPath);
	const sessions: SessionEntry[] = [];
	const indexedIds = new Set<string>();

	for (const entry of result.data.entries)
	{
		indexedIds.add(entry.sessionId);
		if (entry.isSidechain) continue;

		const firstPrompt = await resolveFirstPrompt(entry.firstPrompt, entry.fullPath);

		const title = resolveSessionTitle(
			{
				...(await readSessionTitleSources(entry.fullPath)),
				summary: entry.summary,
				firstPrompt: firstPrompt ?? undefined,
				sessionId: entry.sessionId,
			},
		);

		sessions.push(
			{
				id: entry.sessionId,
				title,
				firstPrompt: firstPrompt?.text,
				summary: entry.summary,
				mtime: new Date(entry.fileMtime),
				created: entry.created ? new Date(entry.created) : new Date(entry.fileMtime),
				project,
				projectName,
				projectPath: entry.projectPath,
				messageCount: await resolveMessageCount(entry.fullPath),
				gitBranch: normalizeGitBranch(entry.gitBranch) ?? undefined,
				isSidechain: entry.isSidechain ?? false,
			},
		);
	}

	// Pick up JSONL files not in the index (created after index was last rebuilt)
	let files: string[];
	try
	{
		files = await readdir(projectDir);
	}
	catch
	{
		return sessions;
	}

	for (const file of files)
	{
		if (!file.endsWith(".jsonl")) continue;
		const id = file.replace(/\.jsonl$/, "");
		if (indexedIds.has(id)) continue;

		const filePath = join(projectDir, file);
		try
		{
			const fileStat = await stat(filePath);
			const prompt = await readFirstUserMessage(filePath);
			const title = resolveSessionTitle(
				{
					...(await readSessionTitleSources(filePath)),
					firstPrompt: prompt ?? undefined,
					sessionId: id,
				},
			);
			sessions.push(
				{
					id,
					title,
					firstPrompt: prompt?.text,
					mtime: fileStat.mtime,
					created: fileStat.birthtime,
					project,
					projectName,
					projectPath: firstProjectPath,
					messageCount: await readSessionMessageCount(filePath),
					isSidechain: false,
				},
			);
		}
		catch
		{
			// skip
		}
	}

	return sessions;
}

async function listSessionsFromJsonl(projectsDir: string, project: string): Promise<SessionEntry[]>
{
	const projectPath = join(projectsDir, project);
	let files: string[];
	try
	{
		files = await readdir(projectPath);
	}
	catch
	{
		return [];
	}

	const jsonlFiles = files.filter((f) => f.endsWith(".jsonl"));
	if (jsonlFiles.length === 0) return [];

	const projectName = await resolveProjectName(project);
	const sessions: SessionEntry[] = [];

	for (const file of jsonlFiles)
	{
		const filePath = join(projectPath, file);
		try
		{
			const fileStat = await stat(filePath);
			const id = file.replace(/\.jsonl$/, "");
			const prompt = await readFirstUserMessage(filePath);
			const title = resolveSessionTitle(
				{
					...(await readSessionTitleSources(filePath)),
					firstPrompt: prompt ?? undefined,
					sessionId: id,
				},
			);
			sessions.push(
				{
					id,
					title,
					firstPrompt: prompt?.text,
					mtime: fileStat.mtime,
					created: fileStat.birthtime,
					project,
					projectName,
					messageCount: await readSessionMessageCount(filePath),
					isSidechain: false,
				},
			);
		}
		catch
		{
			// skip unreadable files
		}
	}

	return sessions;
}

export async function listSessions(projectsDir: string): Promise<SessionProjectGroup[]>
{
	let projectDirs: string[];
	try
	{
		projectDirs = await readdir(projectsDir);
	}
	catch
	{
		return [];
	}

	const groups: SessionProjectGroup[] = [];

	for (const project of projectDirs)
	{
		const projectPath = join(projectsDir, project);
		try
		{
			const dirStat = await stat(projectPath);
			if (!dirStat.isDirectory()) continue;
		}
		catch
		{
			continue;
		}

		let sessions = await listSessionsForProject(projectsDir, project);
		sessions ??= await listSessionsFromJsonl(projectsDir, project);

		if (sessions.length === 0) continue;
		sessions.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
		const projectName = sessions[0]?.projectName ?? (await resolveProjectName(project));
		groups.push(
			{
				project,
				projectName,
				sessions,
			},
		);
	}

	return groups
		.map((group) => (
		{
			group,
			maxMtime: Math.max(...group.sessions.map((s) => s.mtime.getTime())),
		}))
		.toSorted((a, b) => b.maxMtime - a.maxMtime)
		.map(({group}) => group);
}

const SESSION_ID_RE = /^[a-z0-9-]+$/;

async function fileExists(path: string): Promise<boolean>
{
	try
	{
		await stat(path);
		return true;
	}
	catch
	{
		return false;
	}
}

/** Agent-tool transcripts sit directly in `subagents/`; workflow agents sit in `subagents/workflows/<runId>/`. */
async function findSubagentFile(subagentsDir: string, filename: string): Promise<string | null>
{
	const direct = join(subagentsDir, filename);
	if (await fileExists(direct)) return direct;

	const workflowsDir = join(subagentsDir, "workflows");
	let runDirs: string[];
	try
	{
		runDirs = await readdir(workflowsDir);
	}
	catch
	{
		return null;
	}
	for (const runDir of runDirs)
	{
		const candidate = join(workflowsDir, runDir, filename);
		if (await fileExists(candidate)) return candidate;
	}
	return null;
}

export async function resolveSessionFilePath(
	projectsDir: string,
	sessionId: string,
): Promise<
{
	filePath: string;
	project: string;
} | null>
{
	if (!SESSION_ID_RE.test(sessionId)) return null;
	if (sessionId.includes("..")) return null;

	let projectDirs: string[];
	try
	{
		projectDirs = await readdir(projectsDir);
	}
	catch
	{
		return null;
	}

	const filename = `${sessionId}.jsonl`;

	for (const dir of projectDirs)
	{
		const candidate = join(projectsDir, dir, filename);
		try
		{
			await stat(candidate);
			return {
				filePath: candidate,
				project: dir,
			};
		}
		catch
		{
			// not in this dir
		}
	}

	if (sessionId.startsWith("agent-"))
	{
		for (const dir of projectDirs)
		{
			const subagentsDir = join(projectsDir, dir);
			let sessionDirs: string[];
			try
			{
				sessionDirs = await readdir(subagentsDir);
			}
			catch
			{
				continue;
			}

			for (const sessionDir of sessionDirs)
			{
				const found = await findSubagentFile(join(projectsDir, dir, sessionDir, "subagents"), filename);
				if (found !== null)
					return {
						filePath: found,
						project: dir,
					};
			}
		}
	}

	return null;
}

export interface RawJsonlLine
{
	raw: string;
	lineIndex: number;
	uuid?: string;
	parseError?: boolean;
}

export interface RawWindow
{
	focal: RawJsonlLine;
	before: RawJsonlLine[];
	after: RawJsonlLine[];
}

function parseRawLine(raw: string, lineIndex: number): RawJsonlLine
{
	try
	{
		const parsed: unknown = JSON.parse(raw);
		const uuid = isRecord(parsed) && typeof parsed["uuid"] === "string" ? parsed["uuid"] : undefined;
		const result: RawJsonlLine =
		{
			raw,
			lineIndex,
		};
		if (uuid !== undefined) result.uuid = uuid;
		return result;
	}
	catch
	{
		return {
			raw,
			lineIndex,
			parseError: true,
		};
	}
}

export async function readSessionRawWindow(
	projectsDir: string,
	sessionId: string,
	focalUuid: string,
	contextN = 5,
): Promise<RawWindow | null>
{
	const resolved = await resolveSessionFilePath(projectsDir, sessionId);
	if (!resolved) return null;

	const rl = createLineReader(
		trackedCreateReadStream(
			resolved.filePath,
			{
				encoding: "utf-8",
			},
		),
	);

	const ringBuffer: RawJsonlLine[] = [];
	let focal: RawJsonlLine | null = null;
	const after: RawJsonlLine[] = [];
	let lineIndex = -1;

	try
	{
		for await (const line of rl)
		{
			lineIndex++;
			if (!line.trim()) continue;
			const entry = parseRawLine(line, lineIndex);

			if (focal === null)
			{
				if (entry.uuid === focalUuid)
				{
					focal = entry;
				}
				else
				{
					ringBuffer.push(entry);
					if (ringBuffer.length > contextN) ringBuffer.shift();
				}
			}
			else
			{
				after.push(entry);
				if (after.length >= contextN) break;
			}
		}
	}
	finally
	{
		await rl.close();
	}

	if (!focal) return null;

	return {
		focal,
		before: ringBuffer,
		after,
	};
}

export async function readSession(projectsDir: string, sessionId: string): Promise<SessionDetail | null>
{
	const resolved = await resolveSessionFilePath(projectsDir, sessionId);
	if (!resolved) return null;
	const {filePath, project} = resolved;

	const projectName = await resolveProjectName(project);
	const messages: SessionMessage[] = [];
	const messageCounter = new ActiveChainMessageCounter();
	let title = sessionId;
	let titleNamesWork = false;
	const titleRecords = new TitleRecordCollector();
	let entrypoint: string | undefined;
	let sessionKind: string | undefined;
	let forkedFromSessionId: string | undefined;
	let costState: SessionCostState | undefined;
	const teamNameSet = new Set<string>();
	const toolCallMap = new Map<string, ToolCallInfo>();
	const toolStartTimes = new Map<string, number>();
	const uuidToLine = new Map<string, number>();

	const rl = createLineReader(
		trackedCreateReadStream(
			filePath,
			{
				encoding: "utf-8",
			},
		),
	);

	let lineIndex = -1;
	try
	{
		for await (const line of rl)
		{
			lineIndex++;
			if (!line.trim()) continue;

			let obj: unknown;
			try
			{
				obj = JSON.parse(line);
			}
			catch
			{
				continue;
			}
			if (!isRecord(obj)) continue;
			messageCounter.add(obj);

			const sourceUuid = typeof obj["uuid"] === "string" ? obj["uuid"] : "";
			if (sourceUuid) uuidToLine.set(sourceUuid, lineIndex);

			if (entrypoint === undefined && typeof obj["entrypoint"] === "string")
			{
				entrypoint = obj["entrypoint"];
			}
			if (sessionKind === undefined && typeof obj["sessionKind"] === "string")
			{
				sessionKind = obj["sessionKind"];
			}
			if (typeof obj["teamName"] === "string")
			{
				teamNameSet.add(obj["teamName"]);
			}
			if (forkedFromSessionId === undefined)
			{
				const forked = obj["forkedFrom"];
				if (typeof forked === "string")
				{
					forkedFromSessionId = forked;
				}
				else if (isRecord(forked))
				{
					const forkedId = forked["sessionId"];
					if (typeof forkedId === "string")
					{
						forkedFromSessionId = forkedId;
					}
				}
			}

			if (obj["type"] === "custom-title" || obj["type"] === "ai-title" || obj["type"] === "bridge-session")
			{
				titleRecords.add(obj);
				continue;
			}
			if (obj["type"] === "cost-state")
			{
				costState = costStateFromRecord(obj) ?? costState;
				continue;
			}

			const type = obj["type"];
			if (type !== "user" && type !== "assistant") continue;

			const parsedMessage = RawMessageSchema.safeParse(obj["message"]);
			if (!parsedMessage.success) continue;
			const message = parsedMessage.data;

			const timestamp = typeof obj["timestamp"] === "string" ? obj["timestamp"] : "";
			const textBlocks: string[] = [];
			const contentBlocks: MessageContent[] = [];
			const toolCalls: ToolCallInfo[] = [];
			const content = message.content;
			let isCommand = false as boolean;

			if (type === "user")
			{
				const processUserText = (text: string) =>
				{
					const cmd = parseCommandBlock(text);
					if (cmd)
					{
						isCommand = true;
						const label = cmd.args ? `${cmd.name} ${cmd.args}` : cmd.name;
						textBlocks.push(label);
						const cmdContent =
						{
							type: "command",
							name: cmd.name,
							sourceUuid,
						} as MessageContent &
						{
							type: "command";
						};
						if (cmd.args) cmdContent.args = cmd.args;
						contentBlocks.push(cmdContent);
						return;
					}
					const bashIn = parseBashInput(text);
					if (bashIn)
					{
						contentBlocks.push(
							{
								type: "bash-input",
								command: bashIn.command,
								sourceUuid,
							},
						);
						return;
					}
					const bashOut = parseBashOutput(text);
					if (bashOut)
					{
						contentBlocks.push(
							{
								type: "bash-output",
								stdout: bashOut.stdout,
								stderr: bashOut.stderr,
								sourceUuid,
							},
						);
						return;
					}
					if (text.includes("<local-command-caveat>")) return;
					const cleaned = stripCommandTags(text);
					if (cleaned)
					{
						textBlocks.push(cleaned);
						contentBlocks.push(
							{
								type: "text",
								text: cleaned,
								sourceUuid,
							},
						);
					}
				};

				if (typeof content === "string")
				{
					processUserText(content);
				}
				else if (Array.isArray(content))
				{
					for (const block of content)
					{
						if (block.type === "text" && typeof block.text === "string")
						{
							processUserText(block.text);
						}
						else if (block.type === "image" && block.source)
						{
							contentBlocks.push(
								{
									type: "image",
									mediaType: block.source.media_type,
									data: block.source.data,
									sourceUuid,
								},
							);
						}
						else if (block.type === "document" && block.source)
						{
							contentBlocks.push(
								{
									type: "document",
									mediaType: block.source.media_type,
									data: block.source.data,
									sourceUuid,
								},
							);
						}
						else if (block.type === "tool_result" && block.tool_use_id)
						{
							const rawResult = extractToolResultContent(block.content);
							const info = toolCallMap.get(block.tool_use_id);
							if (info && rawResult !== undefined)
							{
								const resultText = stripResultTags(rawResult);
								info.result = truncateResult(resultText, 150);
								if (block.is_error) info.isError = true;
								if (sourceUuid) info.resultUuid = sourceUuid;
								const startTime = toolStartTimes.get(block.tool_use_id);
								if (startTime && timestamp)
								{
									const resultTime = new Date(timestamp).getTime();
									if (!isNaN(resultTime) && resultTime > startTime)
									{
										info.duration = resultTime - startTime;
									}
								}
							}
						}
					}
				}
			}
			else
			{
				if (Array.isArray(content))
				{
					for (const block of content)
					{
						const narration = narrationProse(block);
						if (block.type === "text" && typeof block.text === "string")
						{
							textBlocks.push(block.text);
							contentBlocks.push(
								{
									type: "text",
									text: block.text,
									sourceUuid,
								},
							);
						}
						else if (narration !== null)
						{
							textBlocks.push(narration);
							contentBlocks.push(
								{
									type: "text",
									text: narration,
									sourceUuid,
								},
							);
						}
						else if (block.type === "thinking" && typeof block.thinking === "string")
						{
							contentBlocks.push(
								{
									type: "thinking",
									thinking: block.thinking,
									sourceUuid,
								},
							);
						}
						else if (block.type === "tool_use")
						{
							const tc: ToolCallInfo =
							{
								id: block.id ?? "",
								name: block.name ?? "",
								input: block.input ?? {},
								sourceUuid,
							};
							if (timestamp) tc.startedAt = timestamp;
							toolCalls.push(tc);
							if (tc.id)
							{
								toolCallMap.set(tc.id, tc);
								if (timestamp)
								{
									const t = new Date(timestamp).getTime();
									if (!isNaN(t)) toolStartTimes.set(tc.id, t);
								}
							}
							contentBlocks.push(
								{
									type: "tool_use",
									id: tc.id,
									name: tc.name,
									input: tc.input,
									sourceUuid,
								},
							);
						}
					}
				}
			}

			if (textBlocks.length === 0 && toolCalls.length === 0 && contentBlocks.length === 0) continue;

			// A session resumed with a bare "yes" keeps looking for the message that
			// names the work, and settles for the acknowledgement only if none does.
			const firstText = textBlocks[0];
			if (type === "user" && firstText !== undefined && !titleNamesWork)
			{
				const isMeta = obj["isMeta"] === true;
				titleNamesWork = isInformativePrompt(
					firstText,
					{
						isMeta,
					},
				);
				if (titleNamesWork || title === sessionId)
				{
					title = extractSessionTitle(
						firstText,
						sessionId,
						{
							isMeta,
						},
					);
				}
			}

			const last = messages[messages.length - 1];
			if (last?.role === type)
			{
				if (last.isCommand)
				{
					last.toolCalls.push(...toolCalls);
					last.content.push(...contentBlocks);
				}
				else
				{
					last.textBlocks.push(...textBlocks);
					last.toolCalls.push(...toolCalls);
					last.content.push(...contentBlocks);
				}
			}
			else
			{
				const msg: SessionMessage =
				{
					role: type,
					textBlocks,
					content: contentBlocks,
					toolCalls,
					timestamp,
				};
				if (isCommand) msg.isCommand = true;
				messages.push(msg);
			}
		}
	}
	finally
	{
		await rl.close();
	}

	const titleSources = await titleRecords.finish(filePath);
	title =
		namedSessionTitle(
			{
				...titleSources,
				...generatedTitleSources(sessionId, titleSources.customTitle),
			},
		) ?? title;

	const detail: SessionDetail =
	{
		id: sessionId,
		title,
		projectName,
		projectId: project,
		messages,
		messageCount: messageCounter.count(),
		uuidToLine,
	};
	if (entrypoint !== undefined) detail.entrypoint = entrypoint;
	if (sessionKind !== undefined) detail.sessionKind = sessionKind;
	if (teamNameSet.size > 0) detail.teamNames = [...teamNameSet];
	if (forkedFromSessionId !== undefined) detail.forkedFromSessionId = forkedFromSessionId;
	if (costState !== undefined) detail.costState = costState;
	return detail;
}

/**
 * The JSONL file's mtime in integer epoch ms, stamped on `session:lines-appended` as `writtenAt` so the client can time
 * a live append from the write (field journey F6). Integer keeps the SSE frame size deterministic.
 */
export async function jsonlWrittenAt(filePath: string): Promise<number>
{
	return Math.trunc((await stat(filePath)).mtimeMs);
}

const JsonObjectSchema = z.record(z.string(), TypedJsonValueSchema);

/**
 * Read new JSONL lines from a file starting at a byte offset.
 * Returns the parsed JSON objects and the next byte offset to resume from.
 * Tracks bytes per consumed line (not stat().size) to handle partial
 * writes: an unparseable unterminated tail is left unconsumed and re-read
 * on the next call, while an unparseable newline-terminated line (e.g. one
 * truncated by a killed CLI before `--resume` appended more) is skipped so
 * it cannot block every later read.
 */
export async function readNewJsonlLines(
	filePath: string,
	fromByteOffset: number,
): Promise<
{
	lines: Record<string, JsonValue>[];
	nextByteOffset: number;
}>
{
	const lines: Record<string, JsonValue>[] = [];
	let bytesConsumed = 0;
	// Byte length (with newline) of the last line that failed to parse, until a later line proves it was terminated.
	let unparsedByteLength: number | undefined;

	const stream = trackedCreateReadStream(
		filePath,
		{
			encoding: "utf-8",
			start: fromByteOffset,
		},
	);
	const rl = createLineReader(stream);

	try
	{
		for await (const line of rl)
		{
			if (unparsedByteLength !== undefined)
			{
				// A line followed it, so the unparseable line was newline-terminated: skip it.
				bytesConsumed += unparsedByteLength;
				unparsedByteLength = undefined;
			}
			// Each line in the stream has its newline stripped by readline.
			// Account for the line content + 1 byte for the newline character.
			const lineByteLength = Buffer.byteLength(line, "utf-8") + 1;
			if (!line.trim())
			{
				bytesConsumed += lineByteLength;
				continue;
			}
			try
			{
				const parsed = JsonObjectSchema.safeParse(JSON.parse(line));
				if (parsed.success) lines.push(parsed.data);
				bytesConsumed += lineByteLength;
			}
			catch
			{
				unparsedByteLength = lineByteLength;
			}
		}
		// A final unparseable line is skipped only if its newline was read; an unterminated tail is a partial write
		// still in progress, so leave the offset before it and re-read it on the next change.
		if (unparsedByteLength !== undefined && bytesConsumed + unparsedByteLength <= stream.bytesRead)
		{
			bytesConsumed += unparsedByteLength;
		}
	}
	finally
	{
		await rl.close();
	}

	return {
		lines,
		nextByteOffset: fromByteOffset + bytesConsumed,
	};
}
