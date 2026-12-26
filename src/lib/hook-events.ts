import type {PersistentAllowKind, PersistentAllowSave} from "./permission-suggestions";
import {z} from "zod";
import type {AutoArchiveHold} from "./auto-archive-hold";
import type {SleepInterruption} from "./sleep-interruption";
import type {RemoteControlState, SessionBucket, SessionSummaryState} from "./session-state";
import {toolInputSchemas} from "./tool-input-schemas";
import {JsonValueSchema} from "./json-value-schema";
import {BashEditDiffSchema} from "./schemas";
import {defined} from "./defined";
import {objectKeys} from "./narrow";
import type {PendingPlan} from "./pending-calls";
import type {PrStatus} from "./pr-status";
import type {PermissionAskEntry} from "./permission-ask";
import type {SessionPrLink} from "./sessions";

// ---------------------------------------------------------------------------
// SSE Event Types
// ---------------------------------------------------------------------------

export {DOMAIN_EVENTS, HERDR_EVENTS, SSE_EVENTS} from "./event-names";
export {PendingPlanSchema, PendingQuestionSchema, QuestionAnswerSchema} from "./pending-calls";
export type
{
	PendingPlan,
	PendingQuestion,
	PendingQuestionItem,
	QuestionAnswer,
	SessionPendingQuestionChangedPayload,
} from "./pending-calls";

export interface ReviewOfferedPayload
{
	sessionId: string;
}

/**
 * Payload broadcast when a hook event POSTed to /api/hook fails to parse
 * against `HookEventEnvelope`. Carries the offending event name, the set of
 * missing/unknown field paths derived from the Zod issue list, and the count
 * of how many times this exact (event_name, issue_signature) drift has been seen
 * on the server since startup.
 */
export interface HookSchemaDriftPayload
{
	hookEventName: string;
	missingFields: string[];
	unknownFields: string[];
	count: number;
}

// ---------------------------------------------------------------------------
// SSE Event Payloads (sent to client)
// ---------------------------------------------------------------------------

/**
 * Summary payload for a single session, matching the serialized shape
 * emitted by the `/api/sessions` endpoint. Dates are ISO strings so payloads
 * survive JSON serialization to clients.
 */
export interface SessionSummaryPayload
{
	id: string;
	title: string;
	/** `title` only stands in for a missing one (the folder, else "Untitled"); renaming starts empty. */
	titleIsStandIn?: true;
	summary: string | undefined;
	/** The CLI's latest ai-title; absent when the session has none or it is the title. */
	aiTitle?: string;
	/** The newest prompt the user typed, on one line and capped at 500 characters plus an ellipsis (`recapText`); absent when there is none. */
	lastUserMessage?: string;
	/** The newest away summary after the last typed prompt; absent when there is none. */
	recap?: string;
	mtime: string;
	created: string;
	project: string;
	projectName: string;
	messageCount: number;
	gitBranch: string | undefined;
	/** Latest `pr-link` record; absent when the session never opened a PR. */
	pr?: SessionPrLink;
	/** PR number and state from pr-link, the statusline PR cache, or `gh`; absent when unknown. */
	prStatus?: PrStatus;
	/** Parent session from the first `forkedFrom` record; absent for non-forks. */
	forkedFromSessionId?: string;
	/** The parent's message the fork was made at; absent when the transcript names only the parent session. */
	forkedFromMessageUuid?: string;
	/** When the fork was moved out of its family to the top level (ISO, `detached_sessions`); absent while it nests. */
	detachedFromParentAt?: string;
	/** App-side archive flag (`archived_sessions`); the JSONL is never touched. */
	archived: boolean;
	/** Bridged to claude.ai/code by Remote Control; absent otherwise. */
	remoteControl?: true;
	/** The live CLI's Remote Control bridge, from its registry entry; absent without one. */
	remoteControlState?: RemoteControlState;
	/** The terminal host the session runs in (`herdr`, `herdr · <session>`, `tmux · <session>`); absent for Local. */
	terminalHost?: string;
	/** What keeps the session although it is due for auto-archiving; absent when it isn't due or nothing does. */
	autoArchiveHold?: AutoArchiveHold;
	/** The computer's sleep that caught the session mid-turn, until its next prompt; absent when none did. */
	sleepInterruption?: SleepInterruption;
	state: SessionSummaryState;
	/** Blocked on a tool permission prompt (a hook notification or the registry's `waitingFor`); absent otherwise. */
	awaitingPermission?: true;
	/** When the live CLI opened a dialog its registry reports only as `waitingFor: "dialog open"`; absent otherwise. */
	dialogOpenAt?: number;
	/** Every permission ask the live CLI holds open, oldest first, from its PermissionRequest hooks; absent when none. */
	pendingPermissionAsks?: PermissionAskEntry[];
	/** When the session's live CLI process started, from its registry entry; absent without one. */
	processStartedAt?: number;
	/** Display bucket from `resolveSessionBucket`. */
	bucket: SessionBucket;
	/** The bucket's reason is `error` (an unseen errored turn); absent otherwise. The client widens this to every unacked `failedAt` row (`withFailedError`). */
	unseenError?: true;
	/** When the unseen errored turn failed (ISO); present exactly when `unseenError` is. */
	erroredAt?: string;
	/** The last main-thread turn ended in an API error within 7 days and nothing has run since (ISO, upstream `ql`); present whether or not it was seen. */
	failedAt?: string;
	/** Running subagent nodes (`endedAt === null`) rooted at this session. */
	liveAgentCount: number;
	/** Durable viewed state: finished work nobody has looked at yet. */
	unseen: boolean;
	blockedSince: string | null;
}

/**
 * Payload describing a session that is currently blocked waiting for the user
 * to answer an `ExitPlanMode` or `AskUserQuestion` tool call. `blockedSince` is
 * an ISO string so the payload survives JSON serialization to clients.
 */
export interface PendingApprovalPayload
{
	sessionId: string;
	projectId: string;
	projectName: string;
	toolName: "ExitPlanMode" | "AskUserQuestion";
	toolUseId: string;
	blockedSince: string;
	planFilename: string | null;
	questionPreview: string | null;
	questionOptions: string[];
}

/** Summary payload for a single plan, matching `/api/plans` output. */
export interface PlanSummaryPayload
{
	filename: string;
	title: string;
	mtime: string;
}

/** Summary payload for a single memory file. */
export interface MemorySummaryPayload
{
	filename: string;
	title: string;
	mtime: string;
	project: string;
	projectName: string;
}

/** Summary payload for a single task, matching the TaskRow shape. */
export interface TaskSummaryPayload
{
	taskId: string;
	projectDir: string;
	subject: string;
	description: string;
	status: string;
	activeForm: string | null;
	owner: string | null;
	blocks: string[];
	blockedBy: string[];
}

/** Active session info for session:started — matches ActiveSession shape. */
export interface ActiveSessionPayload
{
	sessionId: string;
	cwd: string;
	model: string;
	startedAt: number;
	lastActivity: number;
}

export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	|
	  {
			[key: string]: JsonValue;
	  };

/** `JsonValueSchema` typed to the `JsonValue` it validates. */
export const TypedJsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
	z.union([
		z.string(),
		z.number(),
		z.boolean(),
		z.null(),
		z.array(TypedJsonValueSchema),
		z.record(z.string(), TypedJsonValueSchema),
	]),
);

export interface SessionLinesAppendedPayload
{
	sessionId: string;
	lines: Record<string, JsonValue>[];
	/** The byte range of the JSONL file `lines` were read from, so a client can tell it holds everything before them. */
	startByteOffset: number;
	nextByteOffset: number;
	/** The JSONL file's mtime after the read, in integer epoch ms: where field journey F6 starts. */
	writtenAt: number;
}

export const SessionLinesAppendedPayloadSchema: z.ZodType<SessionLinesAppendedPayload> = z.strictObject(
	{
		sessionId: z.string(),
		lines: z.array(z.record(z.string(), TypedJsonValueSchema)),
		startByteOffset: z.int().nonnegative(),
		nextByteOffset: z.int().nonnegative(),
		writtenAt: z.int().nonnegative(),
	},
);

/** Every session row one batch added, updated or removed. */
export interface SessionsChangedPayload
{
	added: SessionSummaryPayload[];
	updated: SessionSummaryPayload[];
	removed:
	{
		sessionId: string;
		projectDir: string;
	}[];
}

/** How far one transcript reaches on disk; `sessionId` names a session or a subagent. */
export interface TranscriptTail
{
	sessionId: string;
	byteOffset: number;
}

/** Payload telling clients where transcripts end, so one that holds less notices the lines it was never sent. */
export interface SessionTranscriptTailsPayload
{
	tails: TranscriptTail[];
}

/** Payload naming the commit the server was built from, "unknown" when its build couldn't tell. */
export interface ServerBuildPayload
{
	buildSha: string;
}

/** Payload broadcast when a session's JSONL was rewritten below the append offset, so held rows may be gone. */
export interface SessionTranscriptRewrittenPayload
{
	sessionId: string;
}

export const SessionTranscriptRewrittenPayloadSchema: z.ZodType<SessionTranscriptRewrittenPayload> = z.strictObject(
	{
		sessionId: z.string(),
	},
);

/**
 * Payload broadcast when a `UserPromptSubmit` hook fires. Lets the session view
 * render the user's message before the JSONL file has been flushed to disk.
 * `ts` is an ISO string so the payload survives JSON serialization.
 */
export interface SessionPromptSubmittedPayload
{
	sessionId: string;
	prompt: string;
	ts: string;
}

export interface HookBackgroundTaskPayload
{
	id: string;
	type: string;
	status: string;
	description: string;
	command?: string;
	agentType?: string;
	server?: string;
	tool?: string;
	name?: string;
}

export interface HookSessionCronPayload
{
	id: string;
	schedule: string;
	recurring: boolean;
	prompt: string;
}

/** Live hook-only context that has not necessarily reached the JSONL yet. */
export interface SessionHookContextPayload
{
	sessionId: string;
	sessionTitle?: string;
	promptId?: string;
	permissionMode?: string;
	effortLevel?: string;
	/** The model the root session runs, from its own hook events or the one `PostModelSwitch` moved to. */
	model?: string;
	/** `model`'s context window, always sent with it; null when the event that named the model gave no window. */
	contextWindowSize?: number | null;
	backgroundTasks?: HookBackgroundTaskPayload[];
	sessionCrons?: HookSessionCronPayload[];
}

/**
 * Payload broadcast when a `PreToolUse` hook fires. The UI uses this to show
 * an "in-flight" indicator for the tool call before the corresponding
 * `PostToolUse` event lands with the response body.
 */
export interface SessionToolPendingPayload
{
	sessionId: string;
	toolName: string;
	toolUseId: string;
}

/** Payload broadcast when a session's pending ExitPlanMode appears or resolves. */
export interface SessionPendingPlanChangedPayload
{
	sessionId: string;
	pendingPlan: PendingPlan | null;
}

/**
 * Payload broadcast when a `PostToolUseFailure` hook fires. Symmetric with
 * `SessionToolPendingPayload`; the session view uses this to flag a specific
 * tool call as errored before the failure shows up via the JSONL watcher
 * (~2s later). `error` is the human-readable failure description Claude Code
 * attaches to the hook payload.
 */
export interface SessionToolFailedPayload
{
	sessionId: string;
	toolName: string;
	toolUseId: string;
	error: string;
}

/**
 * Payload broadcast when a `Notification` hook fires. Surfaces in the
 * active-session indicator so the user sees Claude Code-issued notifications
 * (waiting for input, idle timeout, etc.) without polling.
 */
export interface NotificationPayload
{
	sessionId: string;
	message: string;
	title: string | undefined;
}

/**
 * A single persisted notification entry, broadcast via `NOTIFICATION_ADDED`
 * when a `Notification` hook lands in the server-side notifications store.
 * Mirrors the store's `NotificationEntry` shape. `notificationType` is the
 * freeform discriminator from the hook (`agent_needs_input` / `agent_completed`
 * / unknown); the presentation layer classifies known kinds and degrades to
 * `message`/`title` otherwise. `createdAt` is epoch ms; `createdAtIso` is the
 * ISO form used for relative-time rendering after JSON serialization.
 */
export interface NotificationEntryPayload
{
	id: string;
	sessionId: string;
	projectId: string;
	projectName: string;
	message: string;
	title: string | undefined;
	notificationType: string;
	/** A permission prompt's persistent allow option; absent when the dialog offers none. */
	persistentAllow?: PersistentAllowKind | undefined;
	/** What the persistent option adds; set with `persistentAllow`. */
	persistentAllowSaves?: PersistentAllowSave[] | undefined;
	createdAt: number;
	createdAtIso: string;
}

/**
 * Payload broadcast via `NOTIFICATION_CLEARED` when notifications are dismissed.
 * `id` targets a single entry (per-row dismiss); `all` signals a clear-all so
 * the client empties every notifications slice.
 */
export interface NotificationClearedPayload
{
	id?: string;
	all?: boolean;
}

/**
 * Payload broadcast when a `PreCompact` hook fires. Lets the UI render a
 * "compaction in progress" state for the session until the compacted
 * transcript shows up via the watcher / next `Stop`.
 */
export interface SessionCompactingPayload
{
	sessionId: string;
	trigger: "manual" | "auto" | undefined;
}

/**
 * Payload broadcast when a `PostCompact` hook fires. Symmetric with
 * `SessionCompactingPayload` — lets the UI clear the in-progress compacting
 * indicator that the prior `PreCompact` set.
 */
export interface SessionCompactedPayload
{
	sessionId: string;
	trigger: "manual" | "auto" | undefined;
}

/**
 * Payload broadcast when a `SubagentStart` hook fires. `sessionId` is the
 * parent session; `agentId` is the subagent session when Claude Code provides
 * it.
 */
export interface LiveSubagentPayload
{
	sessionId: string;
	parentAgentId: string | null;
	agentType: string;
	agentId: string;
	description: string;
	startedAt: string;
	endedAt: string | null;
}

export type SubagentStartedPayload = LiveSubagentPayload;

export interface SubagentStoppedPayload
{
	sessionId: string;
	agentType: string;
	agentId: string;
	endedAt?: string;
}

/**
 * Payload broadcast when a `CwdChanged` hook fires. Sessions in this viewer
 * are keyed by project (cwd), so mid-session cwd shifts are otherwise
 * invisible until the next JSONL flush. The active-session store's cwd is
 * updated via `markSessionActive` so the active-session sidebar re-homes the
 * session to the new project.
 */
export interface SessionCwdChangedPayload
{
	sessionId: string;
	oldCwd: string;
	newCwd: string;
}

/**
 * Payload broadcast when an `InstructionsLoaded` hook fires. Records that
 * Claude Code loaded a CLAUDE.md or rules markdown file into the session
 * context. The viewer is a passive observer — the event is forwarded as an SSE
 * delta so a future "context loaded" panel can populate per-session without
 * polling. `loadReason` mirrors Claude Code's vocabulary
 * (`session_start` | `nested_traversal` | `path_glob_match` | `include` |
 * `compact`); `memoryType` distinguishes user/project/local layers.
 */
export interface InstructionsLoadedPayload
{
	sessionId: string;
	filePath: string;
	memoryType: string | undefined;
	loadReason: string | undefined;
	globs: string[] | undefined;
	triggerFilePath: string | undefined;
	parentFilePath: string | undefined;
}

/**
 * Payload broadcast when a `ConfigChange` hook fires. Claude Code emits this
 * when a settings file changes during the session. `configSource` mirrors the
 * underlying field — `skills` (plugin manifests) causes the dispatcher to
 * additionally re-emit `CONTENT_UPDATED` so the plugins view refreshes.
 * `changedFields` is the list of dotted paths Claude Code reports as modified.
 */
export interface ConfigChangedPayload
{
	sessionId: string;
	configSource: string | undefined;
	changedFields: string[];
}

/**
 * Payload broadcast when a `MessageDisplay` hook fires. Claude Code emits this
 * event as assistant message text streams to the terminal — other hooks can
 * transform or hide the displayed text via `hookSpecificOutput.displayContent`,
 * but the viewer is a passive observer and only forwards the event. The
 * `message` field carries whatever text Claude Code reports as the about-to-be
 * rendered assistant text (real payload shape is not yet documented; the
 * schema accepts the candidates we've observed so far and lets unknown fields
 * fall through to the schema-drift recovery path). `messageId` mirrors the
 * underlying assistant message uuid when Claude Code includes it.
 */
export interface MessageDisplayedPayload
{
	sessionId: string;
	message: string | undefined;
	messageId: string | undefined;
}

// ---------------------------------------------------------------------------
// Diff helpers for domain-event broadcasting
// ---------------------------------------------------------------------------

/**
 * Diff two keyed maps of entities and return the added/removed/updated sets.
 * `equals` controls whether two entries with the same key count as "updated"
 * — defaults to strict `===` reference equality, which is almost never what
 * callers want; pass a value-level comparator.
 */
export function diffEntityMaps<T>(
	previous: ReadonlyMap<string, T>,
	next: ReadonlyMap<string, T>,
	equals: (a: T, b: T) => boolean = Object.is,
):
{
	added: T[];
	removed: string[];
	updated: T[];
}
{
	const added: T[] = [];
	const removed: string[] = [];
	const updated: T[] = [];

	for (const [key, value] of next)
	{
		const prior = previous.get(key);
		if (prior === undefined)
		{
			added.push(value);
		}
		else if (!equals(prior, value))
		{
			updated.push(value);
		}
	}

	for (const key of previous.keys())
	{
		if (!next.has(key)) removed.push(key);
	}

	return {
		added,
		removed,
		updated,
	};
}

// ---------------------------------------------------------------------------
// Claude Hook Event Schemas (received from hooks via POST /api/hook)
// ---------------------------------------------------------------------------

/**
 * Fields present on every hook event Claude Code sends. The docs ship
 * `session_id`, `transcript_path`, `cwd`, and `hook_event_name` on every event.
 * `claude_env` is the merged snapshot of CLAUDE-prefixed environment variables
 * the jq filter in `hook-config.ts` attaches to every payload before POSTing.
 */
const BaseHookFields =
{
	session_id: z.string(),
	transcript_path: z.string(),
	cwd: z.string(),
	hook_event_name: z.string(),
	/** UUID correlating a user prompt with every event until the next prompt. */
	prompt_id: z.string().optional(),
	// Freeform for the same reason as `Notification.notification_type`: a strict
	// `z.enum` here rejects the entire envelope when a new mode ships, which
	// drops every session out of the active-session store. Claude Code itself
	// declares this field as a plain optional string.
	permission_mode: z.string().optional(),
	/** Present when the hook fires from inside a subagent. */
	agent_id: z.string().optional(),
	agent_type: z.string().optional(),
	/** Reasoning effort for the current turn, after any per-model downgrade. */
	effort: z
		.strictObject(
			{
				level: z.string(),
			},
		)
		.optional(),
	claude_env: z.record(z.string(), z.string()).optional(),
	/** The session's scratchpad directory, sent on every event since Claude Code 2.1.3xx. */
	scratchpad_dir: z.string().optional(),
	/** The model ID the session runs. */
	model: z.string().optional(),
	/** The model's window alone; the statusline's `context_window` also carries the usage. */
	context_window: z
		.strictObject(
			{
				context_window_size: z.number(),
			},
		)
		.optional(),
} as const;

/**
 * In-flight background work registered in the session, reported on `Stop` and
 * `SubagentStop` so hooks can tell "session is done" from "session is paused
 * waiting on background work". Shapes mirror Claude Code's own hook schemas.
 */
const BackgroundTaskSchema = z.strictObject(
	{
		id: z.string(),
		type: z.string(),
		status: z.string(),
		description: z.string(),
		command: z.string().optional(),
		agent_type: z.string().optional(),
		server: z.string().optional(),
		tool: z.string().optional(),
		name: z.string().optional(),
	},
);

/** Session-scoped crons (CronCreate, ScheduleWakeup, /loop) that wake it later. */
const SessionCronSchema = z.strictObject(
	{
		id: z.string(),
		schedule: z.string(),
		recurring: z.boolean(),
		prompt: z.string(),
	},
);

/** Fields both stop events carry alongside `stop_hook_active`. */
const StopSharedFields =
{
	last_assistant_message: z.string().optional(),
	background_tasks: z.array(BackgroundTaskSchema).optional(),
	session_crons: z.array(SessionCronSchema).optional(),
} as const;

// ---------------------------------------------------------------------------
// Per-tool strict schemas for PostToolUse / PreToolUse discriminated union.
// Each entry pairs a strict `tool_input` with a strict `tool_response`. The
// response shapes are derived from the renderer types in
// `src/components/tool-renderers/types.ts` and the JSONL fixtures under
// `tests/fixtures/`.
// ---------------------------------------------------------------------------

const BashToolResponseObjectSchema = z
	.object(
		{
			stdout: z.string().optional(),
			stderr: z.string().optional(),
			interrupted: z.boolean().optional(),
			isImage: z.boolean().optional(),
			sandbox: z.boolean().optional(),
			returnCodeInterpretation: z.string().optional(),
			/** Set when the command is expected to succeed silently. */
			noOutputExpected: z.boolean().optional(),
			dangerouslyDisableSandbox: z.boolean().optional(),
			gitOperation: JsonValueSchema.optional(),
			backgroundTaskId: z.string().optional(),
			backgroundedToDeliverMessage: z.boolean().optional(),
			backgroundCwdHint: z.string().optional(),
			staleReadFileStateHint: z.string().optional(),
			backgroundOutputPath: z.string().optional(),
			timedOutAfterMs: z.number().optional(),
			backgroundLimitMs: z.number().optional(),
			subagentCapApplied: z.boolean().optional(),
			persistedOutputPath: z.string().optional(),
			persistedOutputSize: z.number().optional(),
			/** Files the command changed on disk. */
			bashEditDiff: BashEditDiffSchema.optional(),
		},
	)
	.strict();

const BashToolResponseSchema = z.union([BashToolResponseObjectSchema, z.string()]);

const ReadToolResponseObjectSchema = z
	.object(
		{
			type: z.string().optional(),
			file: z
				.object(
					{
						filePath: z.string().optional(),
						content: z.string().optional(),
						numLines: z.number().optional(),
						startLine: z.number().optional(),
						totalLines: z.number().optional(),
					},
				)
				.strict()
				.optional(),
			source: z.string().optional(),
		},
	)
	.strict();

const ReadToolResponseSchema = z.union([ReadToolResponseObjectSchema, z.string()]);

const EditToolResponseObjectSchema = z
	.object(
		{
			filePath: z.string().optional(),
			oldString: z.string().optional(),
			newString: z.string().optional(),
			originalFile: z.string().optional(),
			structuredPatch: z.array(JsonValueSchema).optional(),
			userModified: z.boolean().optional(),
			replaceAll: z.boolean().optional(),
			memdirStamped: z.boolean().optional(),
			staleRecovered: z.boolean().optional(),
			/** True on some edits; possibly when the file was never read into context. */
			contentNotInModelContext: z.boolean().optional(),
		},
	)
	.strict();

const EditToolResponseSchema = z.union([EditToolResponseObjectSchema, z.string()]);

const MultiEditToolResponseSchema = z
	.object(
		{
			filePath: z.string().optional(),
			edits: z.array(JsonValueSchema).optional(),
			originalFileContents: z.string().optional(),
			structuredPatch: z.array(JsonValueSchema).optional(),
			userModified: z.boolean().optional(),
		},
	)
	.strict();

const WriteToolResponseObjectSchema = z
	.object(
		{
			type: z.string().optional(),
			filePath: z.string().optional(),
			content: z.string().optional(),
			structuredPatch: z.array(JsonValueSchema).optional(),
			originalFile: z.union([z.string(), z.null()]).optional(),
			userModified: z.boolean().optional(),
			memdirStamped: z.boolean().optional(),
		},
	)
	.strict();

const WriteToolResponseSchema = z.union([WriteToolResponseObjectSchema, z.string()]);

const GlobToolResponseSchema = z
	.object(
		{
			filenames: z.array(z.string()).optional(),
			durationMs: z.number().optional(),
			numFiles: z.number().optional(),
			truncated: z.boolean().optional(),
		},
	)
	.strict();

const GrepToolResponseSchema = z
	.object(
		{
			mode: z.string().optional(),
			filenames: z.array(z.string()).optional(),
			content: z.string().optional(),
			numFiles: z.number().optional(),
			numLines: z.number().optional(),
		},
	)
	.strict();

const WebFetchToolResponseSchema = z
	.object(
		{
			url: z.string().optional(),
			bytes: z.number().optional(),
			code: z.number().optional(),
			codeText: z.string().optional(),
			result: z.string().optional(),
			durationMs: z.number().optional(),
		},
	)
	.strict();

const TodoWriteToolResponseSchema = z
	.object(
		{
			oldTodos: z.array(JsonValueSchema).optional(),
			newTodos: z.array(JsonValueSchema).optional(),
		},
	)
	.strict();

const ExitPlanModeToolResponseObjectSchema = z
	.object(
		{
			plan: z.string().optional(),
			approved: z.boolean().optional(),
			isAgent: z.boolean().optional(),
			filePath: z.string().optional(),
			hasTaskTool: z.boolean().optional(),
			planWasEdited: z.boolean().optional(),
		},
	)
	.strict();

const ExitPlanModeToolResponseSchema = z.union([ExitPlanModeToolResponseObjectSchema, z.string()]);

const AgentTeamToolResponseSchema = z
	.object(
		{
			status: z.string().optional(),
			prompt: z.string().optional(),
			teammate_id: z.string().optional(),
			agent_id: z.string().optional(),
			model: z.string().optional(),
			name: z.string().optional(),
			color: z.string().optional(),
			tmux_session_name: z.string().optional(),
			tmux_window_name: z.string().optional(),
			tmux_pane_id: z.string().optional(),
			team_name: z.string().optional(),
			is_splitpane: z.boolean().optional(),
			agentId: z.string().optional(),
			// Validated-only (decided 2026-12-01): it restates the Agent call's `subagent_type` input.
			agent_type: z.string().optional(),
			resolvedModel: z.string().optional(),
			// Validated-only (decided 2026-12-01): observed only as false.
			plan_mode_required: z.boolean().optional(),
		},
	)
	.strict();

const AgentBackgroundToolResponseSchema = z
	.object(
		{
			status: z.string().optional(),
			prompt: z.string().optional(),
			agentId: z.string().optional(),
			agentType: z.string().optional(),
			description: z.string().optional(),
			isAsync: z.boolean().optional(),
			resolvedModel: z.string().optional(),
			outputFile: z.string().optional(),
			canReadOutputFile: z.boolean().optional(),
			// Validated-only (decided 2026-12-01): observed only as true, so it tells nothing apart.
			canContinueAgent: z.boolean().optional(),
			content: z.array(JsonValueSchema).optional(),
			toolStats: JsonValueSchema.optional(),
			usage: JsonValueSchema.optional(),
			totalDurationMs: z.number().optional(),
			totalTokens: z.number().optional(),
			totalToolUseCount: z.number().optional(),
		},
	)
	.strict();

const AgentToolResponseSchema = z.union([AgentTeamToolResponseSchema, AgentBackgroundToolResponseSchema]);

const AskUserQuestionToolResponseObjectSchema = z
	.object(
		{
			questions: toolInputSchemas.AskUserQuestion.shape.questions,
			answers: z.union([z.array(JsonValueSchema), z.record(z.string(), z.string())]).optional(),
			annotations: toolInputSchemas.AskUserQuestion.shape.annotations,
			answer: z.string().optional(),
		},
	)
	.strict();

const AskUserQuestionToolResponseSchema = z.union([AskUserQuestionToolResponseObjectSchema, z.string()]);

const ToolSearchToolResponseSchema = z
	.object(
		{
			matches: z.array(z.string()).optional(),
			query: z.string().optional(),
			total_deferred_tools: z.number().optional(),
		},
	)
	.strict();

const SendMessageToolResponseObjectSchema = z
	.object(
		{
			success: z.boolean().optional(),
			message: z.string().optional(),
			routing: JsonValueSchema.optional(),
			msg_id: z.string().optional(),
			pin: JsonValueSchema.optional(),
			resumedAgentId: z.string().optional(),
		},
	)
	.strict();

const SendMessageToolResponseSchema = z.union([SendMessageToolResponseObjectSchema, z.string()]);

const SkillToolResponseSchema = z
	.object(
		{
			success: z.boolean().optional(),
			commandName: z.string().optional(),
			allowedTools: z.array(z.string()).optional(),
			model: z.string().optional(),
		},
	)
	.strict();

const TaskUpdateToolResponseSchema = z
	.object(
		{
			success: z.boolean().optional(),
			taskId: z.string().optional(),
			updatedFields: z.array(z.string()).optional(),
			statusChange: z
				.object(
					{
						from: z.string().optional(),
						to: z.string().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const TaskCreateToolResponseSchema = z
	.object(
		{
			task: z
				.object(
					{
						id: z.string().optional(),
						subject: z.string().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const TaskGetToolResponseObjectSchema = z
	.object(
		{
			task: z
				.object(
					{
						id: z.string().optional(),
						subject: z.string().optional(),
						description: z.string().optional(),
						status: z.string().optional(),
						blocks: z.array(z.string()).optional(),
						blockedBy: z.array(z.string()).optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const TaskGetToolResponseSchema = z.union([TaskGetToolResponseObjectSchema, z.string()]);

const TaskListToolResponseSchema = z
	.object(
		{
			tasks: z
				.array(
					z
						.object(
							{
								id: z.string().optional(),
								subject: z.string().optional(),
								status: z.string().optional(),
								owner: z.string().optional(),
								blockedBy: z.array(z.string()).optional(),
							},
						)
						.strict(),
				)
				.optional(),
		},
	)
	.strict();

const TaskStopToolResponseSchema = z
	.object(
		{
			message: z.string().optional(),
			task_id: z.string().optional(),
			task_type: z.string().optional(),
			command: z.string().optional(),
		},
	)
	.strict();

const TaskOutputToolResponseSchema = z
	.object(
		{
			retrieval_status: z.string().optional(),
			task: z
				.object(
					{
						description: z.string().optional(),
						exitCode: z.union([z.number(), z.null()]).optional(),
						isRawTranscript: z.boolean().optional(),
						output: z.string().optional(),
						prompt: z.string().optional(),
						result: z.string().optional(),
						status: z.string().optional(),
						task_id: z.string().optional(),
						task_type: z.string().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const WebSearchToolResponseSchema = z
	.object(
		{
			query: z.string().optional(),
			results: z.array(JsonValueSchema).optional(),
			durationSeconds: z.number().optional(),
			searchCount: z.number().optional(),
		},
	)
	.strict();

const EnterWorktreeToolResponseObjectSchema = z
	.object(
		{
			worktreePath: z.string().optional(),
			worktreeBranch: z.string().optional(),
			message: z.string().optional(),
		},
	)
	.strict();

const EnterWorktreeToolResponseSchema = z.union([EnterWorktreeToolResponseObjectSchema, z.string()]);

const EnterPlanModeToolResponseSchema = z
	.object(
		{
			message: z.string().optional(),
		},
	)
	.strict();

type ToolVariant =
{
	input: z.ZodType;
	response: z.ZodType;
};

/**
 * Explicit input/response selection for every built-in tool. The registry key
 * gate makes a newly added built-in a type error until its hook variant is
 * declared here. Responses without an authored shape stay JSON-bounded until
 * observed data supports a stricter schema.
 */
const TOOL_VARIANTS =
{
	Bash:
	{
		input: toolInputSchemas.Bash,
		response: BashToolResponseSchema,
	},
	Read:
	{
		input: toolInputSchemas.Read,
		response: ReadToolResponseSchema,
	},
	Edit:
	{
		input: toolInputSchemas.Edit,
		response: EditToolResponseSchema,
	},
	MultiEdit:
	{
		input: toolInputSchemas.MultiEdit,
		response: MultiEditToolResponseSchema,
	},
	Write:
	{
		input: toolInputSchemas.Write,
		response: WriteToolResponseSchema,
	},
	Glob:
	{
		input: toolInputSchemas.Glob,
		response: GlobToolResponseSchema,
	},
	Grep:
	{
		input: toolInputSchemas.Grep,
		response: GrepToolResponseSchema,
	},
	Agent:
	{
		input: toolInputSchemas.Agent,
		response: AgentToolResponseSchema,
	},
	WebFetch:
	{
		input: toolInputSchemas.WebFetch,
		response: WebFetchToolResponseSchema,
	},
	Skill:
	{
		input: toolInputSchemas.Skill,
		response: SkillToolResponseSchema,
	},
	TaskCreate:
	{
		input: toolInputSchemas.TaskCreate,
		response: TaskCreateToolResponseSchema,
	},
	TaskUpdate:
	{
		input: toolInputSchemas.TaskUpdate,
		response: TaskUpdateToolResponseSchema,
	},
	TaskGet:
	{
		input: toolInputSchemas.TaskGet,
		response: TaskGetToolResponseSchema,
	},
	TaskList:
	{
		input: toolInputSchemas.TaskList,
		response: TaskListToolResponseSchema,
	},
	AskUserQuestion:
	{
		input: toolInputSchemas.AskUserQuestion,
		response: AskUserQuestionToolResponseSchema,
	},
	ExitPlanMode:
	{
		input: toolInputSchemas.ExitPlanMode,
		response: ExitPlanModeToolResponseSchema,
	},
	EnterPlanMode:
	{
		input: toolInputSchemas.EnterPlanMode,
		response: EnterPlanModeToolResponseSchema,
	},
	ToolSearch:
	{
		input: toolInputSchemas.ToolSearch,
		response: ToolSearchToolResponseSchema,
	},
	TodoWrite:
	{
		input: toolInputSchemas.TodoWrite,
		response: TodoWriteToolResponseSchema,
	},
	WebSearch:
	{
		input: toolInputSchemas.WebSearch,
		response: WebSearchToolResponseSchema,
	},
	SendMessage:
	{
		input: toolInputSchemas.SendMessage,
		response: SendMessageToolResponseSchema,
	},
	SubagentHandback:
	{
		input: toolInputSchemas.SubagentHandback,
		response: z
			.object(
				{
					success: z.boolean(),
					message: z.string(),
				},
			)
			.strict(),
	},
	StructuredOutput:
	{
		input: toolInputSchemas.StructuredOutput,
		response: z.string(),
	},
	TaskStop:
	{
		input: toolInputSchemas.TaskStop,
		response: TaskStopToolResponseSchema,
	},
	TaskOutput:
	{
		input: toolInputSchemas.TaskOutput,
		response: TaskOutputToolResponseSchema,
	},
	Monitor:
	{
		input: toolInputSchemas.Monitor,
		response: JsonValueSchema,
	}, // no hook samples observed yet
	CronCreate:
	{
		input: toolInputSchemas.CronCreate,
		response: JsonValueSchema,
	}, // no samples observed yet
	CronDelete:
	{
		input: toolInputSchemas.CronDelete,
		response: JsonValueSchema,
	}, // no samples observed yet
	CronList:
	{
		input: toolInputSchemas.CronList,
		response: JsonValueSchema,
	}, // no samples observed yet
	TeamCreate:
	{
		input: toolInputSchemas.TeamCreate,
		response: JsonValueSchema,
	}, // no samples observed yet
	TeamDelete:
	{
		input: toolInputSchemas.TeamDelete,
		response: JsonValueSchema,
	}, // no samples observed yet
	ScheduleWakeup:
	{
		input: toolInputSchemas.ScheduleWakeup,
		response: JsonValueSchema,
	}, // no samples observed yet
	EnterWorktree:
	{
		input: toolInputSchemas.EnterWorktree,
		response: EnterWorktreeToolResponseSchema,
	},
	ExitWorktree:
	{
		input: toolInputSchemas.ExitWorktree,
		response: JsonValueSchema,
	}, // no samples observed yet
	LSP:
	{
		input: toolInputSchemas.LSP,
		response: JsonValueSchema,
	}, // no samples observed yet
	NotebookEdit:
	{
		input: toolInputSchemas.NotebookEdit,
		response: JsonValueSchema,
	}, // no samples observed yet
	NotebookRead:
	{
		input: toolInputSchemas.NotebookRead,
		response: JsonValueSchema,
	}, // no samples observed yet
	ReportFindings:
	{
		input: toolInputSchemas.ReportFindings,
		response: JsonValueSchema,
	},
	LS:
	{
		input: toolInputSchemas.LS,
		response: JsonValueSchema,
	}, // no samples observed yet
	Artifact:
	{
		input: toolInputSchemas.Artifact,
		response: JsonValueSchema,
	}, // no hook samples observed yet
	RemoteTrigger:
	{
		input: toolInputSchemas.RemoteTrigger,
		response: JsonValueSchema,
	}, // no hook samples observed yet
	SendUserFile:
	{
		input: toolInputSchemas.SendUserFile,
		response: JsonValueSchema,
	}, // no hook samples observed yet
	PushNotification:
	{
		input: toolInputSchemas.PushNotification,
		response: JsonValueSchema,
	}, // no hook samples observed yet
	Workflow:
	{
		input: toolInputSchemas.Workflow,
		response: JsonValueSchema,
	}, // no hook samples observed yet
} satisfies Record<keyof typeof toolInputSchemas, ToolVariant>;

const toolUseVariants = objectKeys(TOOL_VARIANTS).map((toolName) =>
{
	const {input, response} = TOOL_VARIANTS[toolName] as ToolVariant;
	return z.strictObject(
		{
			tool_name: z.literal(toolName),
			tool_input: input,
			tool_response: response.optional(),
		},
	);
});

/** Discriminated union over every built-in tool declared in `toolInputSchemas`. */
export const ToolUseUnion = z.discriminatedUnion("tool_name", [
	defined(toolUseVariants[0], "TOOL_VARIANTS declares at least one tool"),
	...toolUseVariants.slice(1),
]);

const SessionStartHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("SessionStart"),
		source: z.enum(["startup", "resume", "clear", "compact", "fork"]),
		session_title: z.string().optional(),
		// Prompt-cache state sent on resume.
		// Validated-only (decided 2026-12-01): the cold-resume notice already estimates the resume cost from the
		// transcript before the user resumes, while this hook fires once the resume has started, and upstream's
		// notice reads its own quota feed, never these fields.
		context_tokens: z.number().optional(),
		estimated_cache_write_usd: z.number().optional(),
		prompt_cache_likely_expired: z.boolean().optional(),
		seconds_since_last_response: z.number().optional(),
	},
);

const SessionEndHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("SessionEnd"),
		reason: z.string().optional(),
	},
);

const StopHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("Stop"),
		stop_hook_active: z.boolean().optional(),
		...StopSharedFields,
	},
);

const SubagentStopHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("SubagentStop"),
		stop_hook_active: z.boolean().optional(),
		agent_transcript_path: z.string().optional(),
		...StopSharedFields,
	},
);

/**
 * Symmetric with `SubagentStop` — fires when a subagent is spawned. The viewer
 * uses this to surface a "subagent running" state in the subagents view before
 * the matching `SubagentStop` lands. `agent_config` is a structured snapshot of
 * the spawn site's args (model, tool allowlist, system prompt); fields are
 * strictly enumerated so the schema-drift counter fires when Claude Code
 * extends the shape. `hook_specific_output.additionalContext` is Claude Code's
 * slot for injecting strings back into the subagent's turn — accepted but not
 * acted on (the viewer is a passive observer).
 */
const SubagentStartHookSpecificOutput = z
	.object(
		{
			hookEventName: z.literal("SubagentStart").optional(),
			additionalContext: z.string().optional(),
		},
	)
	.strict();

const SubagentStartAgentConfig = z
	.object(
		{
			model: z.string().optional(),
			system_prompt: z.string().optional(),
			tools: z.array(z.string()).optional(),
			description: z.string().optional(),
		},
	)
	.strict();

const SubagentStartHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("SubagentStart"),
		agent_type: z.string().optional(),
		agent_id: z.string().optional(),
		agent_config: SubagentStartAgentConfig.optional(),
		hook_specific_output: SubagentStartHookSpecificOutput.optional(),
	},
);

const UserPromptSubmitHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("UserPromptSubmit"),
		prompt: z.string(),
		/** What drove the turn; absent for ordinary typed prompts. */
		source: z.enum(["user", "sdk", "system", "loop_wakeup", "schedule_wakeup"]).optional(),
		session_title: z.string().optional(),
	},
);

const NotificationHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("Notification"),
		message: z.string(),
		title: z.string().optional(),
		// Freeform discriminator for background-agent notifications
		// (`agent_needs_input` / `agent_completed`). Must stay `z.string()`, never a
		// strict `z.enum` — the envelope is `safeParse`d, so an enum would reject any
		// unknown/future value and route the event to the schema-drift path, silently
		// dropping the notification exactly when a new kind ships. Known kinds are
		// classified in the presentation layer instead.
		notification_type: z.string().optional(),
	},
);

const PreCompactHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("PreCompact"),
		trigger: z.enum(["manual", "auto"]).optional(),
		custom_instructions: z.string().nullish(),
	},
);

/**
 * Symmetric with `PreCompact` — fires after Claude Code finishes compacting
 * the session transcript. The viewer broadcasts a `SESSION_COMPACTED` domain
 * event so the UI can clear the in-progress compacting indicator that the
 * prior `PreCompact` set. `compact_summary` is the summary the compaction
 * generated.
 */
const PostCompactHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("PostCompact"),
		trigger: z.enum(["manual", "auto"]).optional(),
		compact_summary: z.string().optional(),
	},
);

/** The MCP server that owns a tool, sent beside MCP tool calls. `source` is an open set. */
const HookMcpServerSchema = z.strictObject(
	{
		name: z.string(),
		source: z.string(),
	},
);

/**
 * Build a strict `PreToolUse` / `PostToolUse` variant union. The outer
 * `HookEventEnvelope` discriminates on `hook_event_name`, so we cannot keep a
 * nested `tool_name` discriminated union as a child of a single
 * `PreToolUse` / `PostToolUse` variant — `z.union` of these is the closest
 * strict alternative. Each option is a strict object that pins both
 * `hook_event_name` and `tool_name` to a literal.
 */
function buildToolUseEvent(eventName: "PreToolUse" | "PostToolUse")
{
	const variants = ToolUseUnion.options.map((toolVariant) =>
		z.strictObject(
			{
				...BaseHookFields,
				hook_event_name: z.literal(eventName),
				tool_name: toolVariant.shape.tool_name,
				tool_use_id: z.string().optional(),
				tool_input: toolVariant.shape.tool_input,
				tool_response: toolVariant.shape.tool_response,
				/** Tool execution time; excludes permission-prompt and hook time. */
				duration_ms: z.number().optional(),
			},
		),
	);
	// MCP inputs and outputs belong to their server-defined protocol. This is
	// the one deliberately unbounded tool namespace; see `isMcpTool`.
	const mcpVariant = z.strictObject(
		{
			...BaseHookFields,
			hook_event_name: z.literal(eventName),
			tool_name: z.string().startsWith("mcp__"),
			tool_use_id: z.string().optional(),
			tool_input: JsonValueSchema,
			tool_response: JsonValueSchema.optional(),
			duration_ms: z.number().optional(),
			mcp_server: HookMcpServerSchema.optional(),
		},
	);
	return z.union([...variants, mcpVariant]);
}

const PreToolUseHookEvent = buildToolUseEvent("PreToolUse");
const PostToolUseHookEvent = buildToolUseEvent("PostToolUse");

/**
 * Build the `PostToolUseFailure` per-tool union. Symmetric with `PostToolUse`,
 * fired when a tool call fails instead of succeeding. Carries the failing
 * `tool_input`, an `error` description, an optional `tool_use_id`, and the
 * `hook_specific_output` slot Claude Code uses to inject `additionalContext`
 * / `systemMessage` strings into the next turn. The viewer is a passive
 * observer so we don't act on the injected strings, but we accept them so
 * the schema-drift counter doesn't fire on otherwise-valid payloads.
 */
const PostToolUseFailureHookSpecificOutput = z
	.object(
		{
			hookEventName: z.literal("PostToolUseFailure").optional(),
			additionalContext: z.string().optional(),
			systemMessage: z.string().optional(),
		},
	)
	.strict();

function buildPostToolUseFailureEvent()
{
	const variants = ToolUseUnion.options.map((toolVariant) =>
		z.strictObject(
			{
				...BaseHookFields,
				hook_event_name: z.literal("PostToolUseFailure"),
				tool_name: toolVariant.shape.tool_name,
				tool_use_id: z.string().optional(),
				tool_input: toolVariant.shape.tool_input,
				is_interrupt: z.boolean().optional(),
				duration_ms: z.number().optional(),
				error: z.string().optional(),
				hook_specific_output: PostToolUseFailureHookSpecificOutput.optional(),
			},
		),
	);
	// MCP inputs and outputs belong to their server-defined protocol. This is
	// the one deliberately unbounded tool namespace; see `isMcpTool`.
	const mcpVariant = z.strictObject(
		{
			...BaseHookFields,
			hook_event_name: z.literal("PostToolUseFailure"),
			tool_name: z.string().startsWith("mcp__"),
			tool_use_id: z.string().optional(),
			tool_input: JsonValueSchema,
			tool_response: JsonValueSchema.optional(),
			is_interrupt: z.boolean().optional(),
			duration_ms: z.number().optional(),
			error: z.string().optional(),
			hook_specific_output: PostToolUseFailureHookSpecificOutput.optional(),
			mcp_server: HookMcpServerSchema.optional(),
		},
	);
	return z.union([...variants, mcpVariant]);
}

const PostToolUseFailureHookEvent = buildPostToolUseFailureEvent();

/**
 * Where a permission update would be saved, mirroring Claude Code's
 * `PermissionUpdateDestination`. `session` lasts until the CLI exits; the
 * settings files persist across sessions.
 */
const PermissionUpdateDestinationSchema = z.enum([
	"userSettings",
	"projectSettings",
	"localSettings",
	"session",
	"cliArg",
]);

const PermissionRuleBehaviorSchema = z.enum(["allow", "deny", "ask"]);

const PermissionRuleValueSchema = z.strictObject(
	{
		toolName: z.string(),
		ruleContent: z.string().optional(),
	},
);

/**
 * One of the CLI's `permission_suggestions`: the update its permission dialog
 * applies when the user picks a "Yes, and don't ask again" style option.
 * Mirrors Claude Code's `PermissionUpdate` union (hooks reference, 2.1.301).
 */
const PermissionUpdateSchema = z.discriminatedUnion("type", [
	z.strictObject(
		{
			type: z.literal("addRules"),
			rules: z.array(PermissionRuleValueSchema),
			behavior: PermissionRuleBehaviorSchema,
			destination: PermissionUpdateDestinationSchema,
		},
	),
	z.strictObject(
		{
			type: z.literal("replaceRules"),
			rules: z.array(PermissionRuleValueSchema),
			behavior: PermissionRuleBehaviorSchema,
			destination: PermissionUpdateDestinationSchema,
		},
	),
	z.strictObject(
		{
			type: z.literal("removeRules"),
			rules: z.array(PermissionRuleValueSchema),
			behavior: PermissionRuleBehaviorSchema,
			destination: PermissionUpdateDestinationSchema,
		},
	),
	z.strictObject(
		{
			type: z.literal("setMode"),
			// Freeform for the same reason as `permission_mode`: a new mode must not
			// reject the whole PermissionRequest envelope.
			mode: z.string(),
			destination: PermissionUpdateDestinationSchema,
		},
	),
	z.strictObject(
		{
			type: z.literal("addDirectories"),
			directories: z.array(z.string()),
			destination: PermissionUpdateDestinationSchema,
		},
	),
	z.strictObject(
		{
			type: z.literal("removeDirectories"),
			directories: z.array(z.string()),
			destination: PermissionUpdateDestinationSchema,
		},
	),
]);

export type PermissionUpdate = z.infer<typeof PermissionUpdateSchema>;

/**
 * Build the `PermissionRequest` per-tool union. Fires when the CLI is about to
 * show its tool permission dialog; `permission_suggestions` lists the updates
 * behind the dialog's persistent "don't ask again" option, absent or empty
 * when the dialog offers none.
 */
function buildPermissionRequestEvent()
{
	const variants = ToolUseUnion.options.map((toolVariant) =>
		z.strictObject(
			{
				...BaseHookFields,
				hook_event_name: z.literal("PermissionRequest"),
				tool_name: toolVariant.shape.tool_name,
				tool_input: toolVariant.shape.tool_input,
				permission_suggestions: z.array(PermissionUpdateSchema).optional(),
			},
		),
	);
	// MCP inputs belong to their server-defined protocol; see `isMcpTool`.
	const mcpVariant = z.strictObject(
		{
			...BaseHookFields,
			hook_event_name: z.literal("PermissionRequest"),
			tool_name: z.string().startsWith("mcp__"),
			tool_input: JsonValueSchema,
			permission_suggestions: z.array(PermissionUpdateSchema).optional(),
			mcp_server: HookMcpServerSchema.optional(),
		},
	);
	return z.union([...variants, mcpVariant]);
}

const PermissionRequestHookEvent = buildPermissionRequestEvent();

const TaskCompletedHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("TaskCompleted"),
		task_id: z.string().optional(),
		task_subject: z.string().optional(),
		task_description: z.string().optional(),
	},
);

/**
 * Symmetric with `TaskCompleted` — fires when a `TaskCreate` tool runs. The
 * viewer broadcasts a `TASK_CREATED` domain event so the tasks page can update
 * the moment a task is created, before the `~/.claude/tasks/` JSON file edit
 * is picked up by the chokidar watcher (~2s later) or by the
 * `handlePostToolUseFileEdit` fast path. Field names mirror `TaskCompleted`
 * (`task_id`, `task_subject`, `task_description`) for consistency, even though
 * Claude Code's underlying tool input uses `task_name`.
 */
const TaskCreatedHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("TaskCreated"),
		task_id: z.string().optional(),
		task_subject: z.string().optional(),
		task_description: z.string().optional(),
	},
);

const WorktreeCreateHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("WorktreeCreate"),
		name: z.string().optional(),
	},
);

/**
 * Fires when the working directory changes mid-session (e.g. the user runs
 * `cd` via Bash). Sessions in this viewer are keyed by project (cwd), so
 * without this event a mid-session cwd shift is invisible until the next
 * JSONL flush. Strict schema from day one — unknown fields trigger the
 * schema-drift recovery path.
 */
const CwdChangedHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("CwdChanged"),
		old_cwd: z.string(),
		new_cwd: z.string(),
	},
);

/**
 * Symmetric with `WorktreeCreate` — fires when a worktree is removed. The
 * viewer broadcasts `WORKTREE_REMOVED` so any worktree-aware UI can react in
 * real time. `worktree_path` is the absolute path Claude Code reports for the
 * removed worktree (mirrors the `worktree_path` field in the underlying tool
 * input). Strict schema from day one — unknown fields trigger schema drift.
 */
const WorktreeRemoveHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("WorktreeRemove"),
		worktree_path: z.string().optional(),
	},
);

/**
 * Fires when Claude Code loads a CLAUDE.md or `.claude/rules/*.md` file into
 * the session context. Observability-only — the viewer just rebroadcasts the
 * event so a future per-session "context loaded" panel can render the loaded
 * instruction set. `load_reason` mirrors Claude Code's vocabulary
 * (`session_start`, `nested_traversal`, `path_glob_match`, `include`,
 * `compact`); `memory_type` distinguishes user / project / local layers.
 * Strict schema from day one — unknown fields trigger schema drift.
 */
const InstructionsLoadedHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("InstructionsLoaded"),
		file_path: z.string(),
		memory_type: z.string().optional(),
		load_reason: z.enum(["session_start", "nested_traversal", "path_glob_match", "include", "compact"]).optional(),
		globs: z.array(z.string()).optional(),
		trigger_file_path: z.string().optional(),
		parent_file_path: z.string().optional(),
	},
);

const ConfigChangeSourceSchema = z.enum([
	"user_settings",
	"project_settings",
	"local_settings",
	"policy_settings",
	"skills",
]);

/**
 * Fires when a configuration file changes during the session. The viewer's
 * plugins / skills view can go stale if `~/.claude/settings.json` is edited
 * mid-session — this event lets the dispatcher refresh the relevant UI without
 * waiting for the chokidar watcher. `config_source` is Claude Code's
 * vocabulary for which settings layer changed; `skills` corresponds to the
 * plugin manifests directory. `changed_fields` lists the dotted paths Claude
 * Code reports as modified. Strict schema from day one — unknown fields
 * trigger schema drift.
 */
const ConfigChangeHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("ConfigChange"),
		/** Older CLIs; newer ones send `source` and `file_path` instead. */
		config_source: ConfigChangeSourceSchema.optional(),
		source: ConfigChangeSourceSchema.optional(),
		// Validated-only (decided 2026-12-01): CONFIG_CHANGED has no client consumer that could name the file,
		// and the chokidar watcher already refreshes views from the file itself.
		file_path: z.string().optional(),
		changed_fields: z.array(z.string()).optional(),
	},
);

/**
 * Fires while assistant message text streams to the terminal — other hooks
 * can transform or hide the displayed text via
 * `hookSpecificOutput.displayContent`. The viewer is a passive observer: it
 * forwards the event so the live session view can diff what the CLI actually
 * rendered against the JSONL transcript and surface hook-hidden text.
 *
 * The official input shape is not yet documented (this event lands in recent
 * Claude Code release notes but the hooks reference at code.claude.com still
 * lists only the common fields). The strict schema below captures the
 * candidates we expect to see on the wire — `message` for the about-to-render
 * text, `message_id` for the underlying assistant uuid — and leaves the
 * schema-drift recovery path in `src/routes/api/hook.ts` to surface anything
 * else so we can extend this with confidence.
 */
const MessageDisplayHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("MessageDisplay"),
		message: z.string().optional(),
		message_id: z.string().optional(),
		/** Streaming shape: one event per batch of newly completed lines. */
		turn_id: z.string().optional(),
		index: z.number().int().optional(),
		final: z.boolean().optional(),
		delta: z.string().optional(),
	},
);

/**
 * Fires instead of `Stop` when the turn ends on an API error. The viewer ends
 * the turn (idle) and persists a "turn failed" notification. `error` is the
 * error type the matcher filters on; it stays `z.string()` for the same reason
 * as `Notification.notification_type`: the CLI has already grown the set
 * (`oauth_org_not_allowed`, `account_on_hold`), and an unknown value must not
 * drop the event. `last_assistant_message` is the API error text the
 * conversation shows, not Claude's output.
 */
const StopFailureHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("StopFailure"),
		error: z.string(),
		error_details: z.string().optional(),
		last_assistant_message: z.string().optional(),
	},
);

/**
 * Build the `PermissionDenied` per-tool union. Fires when the auto-mode
 * classifier denies a tool call; `reason` names the matched rule (such as
 * `[Data Exfiltration]`) or explains a no-verdict denial.
 */
function buildPermissionDeniedEvent()
{
	const variants = ToolUseUnion.options.map((toolVariant) =>
		z.strictObject(
			{
				...BaseHookFields,
				hook_event_name: z.literal("PermissionDenied"),
				tool_name: toolVariant.shape.tool_name,
				tool_input: toolVariant.shape.tool_input,
				tool_use_id: z.string().optional(),
				reason: z.string(),
			},
		),
	);
	// MCP inputs belong to their server-defined protocol; see `isMcpTool`.
	const mcpVariant = z.strictObject(
		{
			...BaseHookFields,
			hook_event_name: z.literal("PermissionDenied"),
			tool_name: z.string().startsWith("mcp__"),
			tool_input: JsonValueSchema,
			tool_use_id: z.string().optional(),
			reason: z.string(),
			mcp_server: HookMcpServerSchema.optional(),
		},
	);
	return z.union([...variants, mcpVariant]);
}

const PermissionDeniedHookEvent = buildPermissionDeniedEvent();

/**
 * Fires after the session's model changed: `/model`, a model picker, an SDK
 * `set_model`, an automatic fallback, or the model restored on resume. The
 * viewer forwards `to_model` as hook context for the session's model pill.
 * The cost fields describe re-sending the conversation to the new model.
 * `PreModelSwitch` carries the same fields but can still be cancelled, so the
 * viewer does not consume it.
 */
const PostModelSwitchHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("PostModelSwitch"),
		from_model: z.string(),
		to_model: z.string(),
		/** The alias or ID the request named; null for the default model or an automatic switch. */
		requested_model: z.string().nullable(),
		source: z.enum(["command", "picker", "sdk", "auto", "resume"]),
		context_tokens: z.number(),
		prompt_cache_warm: z.boolean(),
		cache_ttl: z.enum(["5m", "1h"]),
		estimated_cache_write_usd: z.number(),
		pricing: z.enum(["configured", "catalog", "default"]),
	},
);

/**
 * Fires when an MCP server asks the user for input mid-tool-call: a form
 * (`requested_schema`) or a URL to open (`url`). The forwarder exits 0 silently,
 * which leaves the dialog to the user; the viewer marks the session waiting
 * and persists a notification. `requested_schema` is the server's JSON Schema,
 * so it belongs to the MCP protocol, not to Claude Code.
 */
const ElicitationModeSchema = z.enum(["form", "url"]);

const ElicitationHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("Elicitation"),
		mcp_server_name: z.string(),
		message: z.string(),
		mode: ElicitationModeSchema.optional(),
		url: z.string().optional(),
		elicitation_id: z.string().optional(),
		requested_schema: JsonValueSchema.optional(),
	},
);

/** Fires once the user answers an MCP elicitation; the session is working again. */
const ElicitationResultHookEvent = z.strictObject(
	{
		...BaseHookFields,
		hook_event_name: z.literal("ElicitationResult"),
		mcp_server_name: z.string(),
		action: z.enum(["accept", "decline", "cancel"]),
		mode: ElicitationModeSchema.optional(),
		elicitation_id: z.string().optional(),
		content: JsonValueSchema.optional(),
	},
);

/**
 * Union over every hook event Claude Code can send. Each variant is a strict
 * object — unknown fields fail parsing and trigger the schema-drift recovery
 * path in `src/routes/api/hook.ts`. `PreToolUse` and `PostToolUse` are
 * themselves unions over per-tool strict variants (see `ToolUseUnion`).
 *
 * The outer discriminator (`hook_event_name`) cannot be expressed via
 * `z.discriminatedUnion` because the `PreToolUse` / `PostToolUse` arms are
 * already discriminated unions (Zod's discriminatedUnion only accepts plain
 * object schemas). `z.union` matches the same set of payloads and still emits
 * useful per-arm errors.
 */
export const HookEventEnvelope = z.union([
	SessionStartHookEvent,
	SessionEndHookEvent,
	StopHookEvent,
	SubagentStartHookEvent,
	SubagentStopHookEvent,
	UserPromptSubmitHookEvent,
	NotificationHookEvent,
	PreCompactHookEvent,
	PostCompactHookEvent,
	PreToolUseHookEvent,
	PostToolUseHookEvent,
	PostToolUseFailureHookEvent,
	PermissionRequestHookEvent,
	TaskCreatedHookEvent,
	TaskCompletedHookEvent,
	WorktreeCreateHookEvent,
	WorktreeRemoveHookEvent,
	CwdChangedHookEvent,
	InstructionsLoadedHookEvent,
	ConfigChangeHookEvent,
	MessageDisplayHookEvent,
	StopFailureHookEvent,
	PermissionDeniedHookEvent,
	PostModelSwitchHookEvent,
	ElicitationHookEvent,
	ElicitationResultHookEvent,
]);

export type HookEvent = z.infer<typeof HookEventEnvelope>;
export type HookEventName = HookEvent["hook_event_name"];

/**
 * True for hooks fired from inside a subagent. They carry the root session's
 * `session_id` plus the agent's `agent_id`, so they describe the subagent's
 * activity, not the root session's main turn. SubagentStart/SubagentStop also
 * carry `agent_id` but are lifecycle edges the root session owns.
 */
export function isSubagentScopedEvent(event: HookEvent): event is HookEvent &
{
	agent_id: string;
}
{
	return (
		event.agent_id !== undefined &&
		event.hook_event_name !== "SubagentStart" &&
		event.hook_event_name !== "SubagentStop"
	);
}

/**
 * The set of hook event names handled by the receiver, derived directly from
 * the discriminated union above so there's no second list to keep in sync.
 * Each variant declares `hook_event_name: z.literal('...')` — we read that
 * literal back out of the schema definition. `PreToolUse` / `PostToolUse` are
 * `ZodIntersection`s so we hand-list them; everything else is read from the
 * strict envelope.
 */
export const KNOWN_HOOK_EVENTS: readonly HookEventName[] = [
	"SessionStart",
	"SessionEnd",
	"Stop",
	"SubagentStart",
	"SubagentStop",
	"UserPromptSubmit",
	"Notification",
	"PreCompact",
	"PostCompact",
	"PreToolUse",
	"PostToolUse",
	"PostToolUseFailure",
	"PermissionRequest",
	"TaskCreated",
	"TaskCompleted",
	"WorktreeCreate",
	"WorktreeRemove",
	"CwdChanged",
	"InstructionsLoaded",
	"ConfigChange",
	"MessageDisplay",
	"StopFailure",
	"PermissionDenied",
	"PostModelSwitch",
	"Elicitation",
	"ElicitationResult",
];
