import {basename} from "node:path";
import {assertNever} from "./assert-never";
import {eq, or} from "drizzle-orm";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import * as schema from "./db/schema";
import type {ActiveSessionEntry, PendingPermissionRequest} from "./active-session-store";
import {headPermissionAsk, withoutPermissionAsk, withPermissionAsk} from "./permission-queue";
import {PERMISSION_PROMPT_NOTIFICATION} from "./permission-prompt";
import
{
	persistentAllowKind,
	persistentAllowSaves,
	type PersistentAllowKind,
	type PersistentAllowSave,
} from "./permission-suggestions";
import {outsideReadDialogKind, readHasSeenOutsideReadPrompt} from "./outside-read-prompt";
import
{
	DOMAIN_EVENTS,
	SSE_EVENTS,
	isSubagentScopedEvent,
	type HookBackgroundTaskPayload,
	type HookSessionCronPayload,
	type HookEvent,
	type PlanSummaryPayload,
	type MemorySummaryPayload,
	type NotificationPayload,
	type TaskSummaryPayload,
	type SessionPromptSubmittedPayload,
	type SessionHookContextPayload,
	type PendingPlan,
	type PendingQuestion,
	type SessionPendingPlanChangedPayload,
	type SessionPendingQuestionChangedPayload,
	type SessionToolPendingPayload,
	type SessionToolFailedPayload,
	type SessionCompactingPayload,
	type SessionCompactedPayload,
	type SubagentStartedPayload,
	type SubagentStoppedPayload,
	type SessionCwdChangedPayload,
	type InstructionsLoadedPayload,
	type ConfigChangedPayload,
	type MessageDisplayedPayload,
	type ReviewOfferedPayload,
} from "./hook-events";
import {buildSessionSummaryPayloadFromDb, toActiveSessionPayload} from "./session-summary";
import
{
	addNotification,
	broadcastNotificationsCleared,
	clearPermissionPromptsForSession,
	takeNotificationsForSession,
} from "./notifications-store";
import {addLiveSubagent, endLiveSubagent, reconcileStoredLiveSubagents} from "./live-subagent-store";
import {canonicalPath} from "./canonical-path";
import {indexFile, indexJsonlFile, liveJsonlIndexCache} from "./db/indexer";
import {isSessionArchived, setSessionArchived} from "./db/queries";
import {resolveProjectName} from "./memory";
import {recentlyBroadcast, sessionUpdatedDedupeKey} from "./update-dedupe";
import {broadcastAppendedJsonl, readAppendedJsonlLines, sharedJsonlOffsets} from "./jsonl-append-reader";
import {toSubagentSessionId} from "./subagents";
import {stateForEvent, type ActivityState} from "./session-state";
import {isSessionVisible as isSessionVisibleInBrowser} from "./session-visibility";
import {getCurrentSessionMessageIndex, markSessionCompletionUnreviewed} from "./db/viewed-state";
import {expirePendingApprovalForSession, resumePendingApprovalsForSession} from "./db/pending-approvals-cache";
import {nonEmpty} from "./non-empty";
import {defined} from "./defined";
import {asRecord} from "./narrow";
import
{
	clearPendingQuestion,
	getPendingQuestion,
	pendingQuestionFromToolInput,
	setPendingQuestion,
} from "./pending-question-store";
import {clearPendingPlan, getPendingPlan, pendingPlanFromToolInput, setPendingPlan} from "./pending-plan-store";
import {forgetHookContext, recordHookContext} from "./hook-context-store";
import {forgetSessionPanesInView} from "./panes-in-view-store";
import
{
	addPendingElicitation,
	clearPendingElicitations,
	getPendingElicitations,
	resolvePendingElicitation,
} from "./pending-elicitations";
import type {PendingElicitation, SessionElicitationChangedPayload} from "./domain-event-payload-schemas";
import {z} from "zod";

const StringArraySchema = z.array(z.string());

/** `notificationType` of the notification a `StopFailure` persists. */
const TURN_FAILED_NOTIFICATION = "turn_failed";
/** `notificationType` of the notification an MCP `Elicitation` persists. */
const MCP_ELICITATION_NOTIFICATION = "mcp_elicitation";

/**
 * TTL covering the gap between the hook fast-path broadcast and the chokidar
 * trailing broadcast. With `awaitWriteFinish: {stabilityThreshold: 300}` on
 * the watcher (`src/lib/watcher.ts`) the second broadcast lands ~300-400ms
 * later; 500ms is comfortably outside the race but short enough that a
 * second genuine edit isn't suppressed.
 */
const DEDUPE_TTL_MS = 500;

type IndexDb = BetterSQLite3Database<typeof schema>;

/**
 * Narrow surface of the active-session store the dispatcher needs. Exposed as
 * an interface so tests can substitute a fake without loading the real
 * HMR-persisted singleton.
 */
interface ActiveSessionStore
{
	markSessionActive(
		sessionId: string,
		meta:
		{
			cwd: string;
			model?: string;
			claudeEnv?: Record<string, string>;
		},
	): void;
	markSessionEnded(sessionId: string): void;
	setSessionState(sessionId: string, state: ActivityState): void;
	touchSession(
		sessionId: string,
		meta?:
		{
			claudeEnv?: Record<string, string>;
		},
	): void;
	touchSubagentActivity(sessionId: string, agentId: string): void;
	setBackgroundTasks(sessionId: string, backgroundTasks: HookBackgroundTaskPayload[]): void;
	setSessionCrons(sessionId: string, sessionCrons: HookSessionCronPayload[]): void;
	setPendingPermissionRequests(sessionId: string, requests: PendingPermissionRequest[]): void;
	clearSleepInterruption(sessionId: string): void;
	getActiveSessionEntry(sessionId: string): ActiveSessionEntry | null;
}

/**
 * Roots of the user's `~/.claude/` tree the dispatcher uses to classify which
 * domain event a `PostToolUse` `Edit | MultiEdit | Write` corresponds to.
 * The route handler at `src/routes/api/hook.ts` is responsible for filling
 * these in from the process environment.
 */
export interface HookDispatchDirs
{
	projectsDir: string;
	plansDir: string;
	tasksDir: string;
	commandsDir: string;
	pluginsDir: string;
	statuslineDir: string;
}

/**
 * Per-process state the dispatcher mutates as new lines stream in over hooks.
 * Omitted in production, where the dispatcher advances `sharedJsonlOffsets`,
 * the same map the watcher reads from; tests supply a fresh map.
 */
export interface HookDispatchState
{
	jsonlOffsets: Map<string, number>;
}

interface DispatchHookEventArgs
{
	event: HookEvent;
	db: IndexDb;
	store: ActiveSessionStore;
	broadcast: (type: string, data: Record<string, unknown>) => void;
	dirs?: HookDispatchDirs;
	state?: HookDispatchState;
	/**
	 * Detached herdr state reporter. Required so no caller silently inherits the
	 * process-global reporter, which reads the user's config and herdr socket.
	 */
	reportHerdrState: (event: HookEvent, entry: ActiveSessionEntry | null) => void;
	/** Whether a browser tab is showing the session right now (see session-visibility). */
	isSessionVisible?: (sessionId: string) => boolean;
	/** Reads the CLI's global `hasSeenAutoModeOutsideReadPrompt` flag from a config dir. */
	readHasSeenOutsideReadPrompt?: (configDir: string) => Promise<boolean>;
}

/**
 * The model and window an event reports for the root session. A subagent's events, its start and stop included, carry
 * the root `session_id` too, so any `agent_id` rules the event out.
 */
function reportedModel(event: HookEvent): Pick<SessionHookContextPayload, "model" | "contextWindowSize">
{
	if (event.agent_id !== undefined) return {};
	if (event.hook_event_name === "SubagentStart" || event.hook_event_name === "SubagentStop") return {};
	const model = event.hook_event_name === "PostModelSwitch" ? event.to_model : event.model;
	if (model === undefined) return {};
	return {
		model,
		// A switch event that still names the old model describes the old model's window.
		contextWindowSize: event.model === model ? (event.context_window?.context_window_size ?? null) : null,
	};
}

function broadcastHookContext(
	event: HookEvent,
	broadcast: (type: string, data: Record<string, unknown>) => void,
	options?:
	{
		clearPausedWork?: boolean;
		clearTurnContext?: boolean;
		sessionTitle?: string;
	},
): void
{
	const payload: SessionHookContextPayload =
	{
		sessionId: event.session_id,
		...reportedModel(event),
	};
	if (options?.sessionTitle !== undefined) payload.sessionTitle = options.sessionTitle;
	if (options?.clearTurnContext === true)
	{
		payload.promptId = "";
		payload.permissionMode = "";
		payload.effortLevel = "";
	}
	if (event.prompt_id !== undefined) payload.promptId = event.prompt_id;
	if (event.permission_mode !== undefined) payload.permissionMode = event.permission_mode;
	if (event.effort !== undefined) payload.effortLevel = event.effort.level;
	if (options?.clearPausedWork === true)
	{
		payload.backgroundTasks = [];
		payload.sessionCrons = [];
	}
	if (Object.keys(payload).length === 1) return;
	recordHookContext(payload);
	broadcast(
		DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
		{
			...payload,
		},
	);
}

/**
 * Whether a tool hook belongs to the pending call: its tool_use_id matches,
 * or either side lacks one to compare (a plan stored from its PermissionRequest).
 */
function sameToolCall(
	event:
	{
		tool_use_id?: string | undefined;
	},
	pendingToolUseId: string | undefined,
): boolean
{
	return (
		event.tool_use_id === undefined ||
		pendingToolUseId === undefined ||
		pendingToolUseId === "" ||
		event.tool_use_id === pendingToolUseId
	);
}

/** Hooks after which the session no longer waits on its AskUserQuestion. */
function resolvesPendingQuestion(event: HookEvent): boolean
{
	switch (event.hook_event_name)
	{
		case "PostToolUse":
		case "PostToolUseFailure":
			return (
				event.tool_name === "AskUserQuestion" &&
				sameToolCall(event, getPendingQuestion(event.session_id)?.toolUseId)
			);
		case "Stop":
		case "StopFailure":
		case "SessionEnd":
		case "SessionStart":
		case "UserPromptSubmit":
			return true;
		default:
			return false;
	}
}

/**
 * Keep the main thread's pending AskUserQuestion from its `PreToolUse` hook
 * until the call resolves, so the dock can show the question the JSONL lacks.
 * Returns true when this event cleared the pending question.
 */
function trackPendingQuestion(
	event: HookEvent,
	broadcast: (type: string, data: Record<string, unknown>) => void,
): boolean
{
	let pendingQuestion: PendingQuestion | null = null;
	if (event.hook_event_name === "PreToolUse" && event.tool_name === "AskUserQuestion")
	{
		pendingQuestion = pendingQuestionFromToolInput(event.tool_use_id ?? "", event.tool_input);
		if (pendingQuestion === null) return false;
		setPendingQuestion(event.session_id, pendingQuestion);
	}
	else if (!resolvesPendingQuestion(event) || !clearPendingQuestion(event.session_id))
	{
		return false;
	}
	broadcast(
		DOMAIN_EVENTS.SESSION_PENDING_QUESTION_CHANGED,
		{
			sessionId: event.session_id,
			pendingQuestion,
		} satisfies SessionPendingQuestionChangedPayload,
	);
	return pendingQuestion === null;
}

/** `dirs` with every root in the canonical (symlink-resolved) form the watcher reports. */
function canonicalHookDirs(dirs: HookDispatchDirs): HookDispatchDirs
{
	return {
		projectsDir: canonicalPath(dirs.projectsDir),
		plansDir: canonicalPath(dirs.plansDir),
		tasksDir: canonicalPath(dirs.tasksDir),
		commandsDir: canonicalPath(dirs.commandsDir),
		pluginsDir: canonicalPath(dirs.pluginsDir),
		statuslineDir: canonicalPath(dirs.statuslineDir),
	};
}

/** True when `candidate` is the same as `dir` or a descendant. */
function isUnder(candidate: string, dir: string): boolean
{
	if (!dir) return false;
	return candidate === dir || candidate.startsWith(dir + "/");
}

/**
 * Resolve the project id (URL-encoded directory name under PROJECTS_DIR) from
 * a transcript path of the form `<projectsDir>/<projectId>/<sessionId>.jsonl`.
 * Returns undefined if `transcriptPath` does not fall under `projectsDir`.
 */
function projectIdFromTranscriptPath(transcriptPath: string, projectsDir: string): string | undefined
{
	if (!isUnder(transcriptPath, projectsDir)) return undefined;
	const relative = transcriptPath.slice(projectsDir.length + 1);
	const parts = relative.split("/");
	return nonEmpty(parts[0]);
}

/** Session id derived from a JSONL transcript filename. */
function sessionIdFromTranscriptPath(transcriptPath: string): string
{
	return basename(transcriptPath, ".jsonl");
}

/**
 * Extract `tool_input.file_path` from a PostToolUse event for the LLM-edit
 * tools (`Edit`, `MultiEdit`, `Write`). Returns undefined for tools that do
 * not carry a file path. The hook envelope is a `z.union` rather than a
 * discriminated union — TypeScript widens `tool_name` and `tool_input`
 * independently, so we read `file_path` defensively at runtime.
 */
function extractEditedFilePath(event: HookEvent): string | undefined
{
	if (event.hook_event_name !== "PostToolUse") return undefined;
	if (event.tool_name !== "Edit" && event.tool_name !== "MultiEdit" && event.tool_name !== "Write")
	{
		return undefined;
	}
	const filePath = asRecord(event.tool_input)?.["file_path"];
	return typeof filePath === "string" ? filePath : undefined;
}

/**
 * Broadcast a `plan:changed` payload for a freshly-indexed plan file. The
 * indexer has already upserted the `plans` row, so the title and mtime are
 * read back from the DB to keep this code path consistent with the watcher
 * path's payload shape.
 */
function broadcastPlanChangedFromDb(
	db: IndexDb,
	filename: string,
	broadcast: (type: string, data: Record<string, unknown>) => void,
): void
{
	const row = db.select().from(schema.plans).where(eq(schema.plans.filename, filename)).get();
	if (!row) return;
	const payload: PlanSummaryPayload =
	{
		filename,
		title: row.title,
		mtime: new Date(row.mtimeMs).toISOString(),
	};
	// Key on the integer mtimeMs (truncated) rather than the ISO string. The
	// watcher path derives mtime via `stat()` which Node may round up to the
	// nearest ms, while the DB stored a truncated copy — using the floored
	// integer here keeps both paths in agreement.
	const key = `${DOMAIN_EVENTS.PLAN_CHANGED}:${filename}:${Math.floor(row.mtimeMs)}`;
	if (recentlyBroadcast(key, DEDUPE_TTL_MS)) return;
	broadcast(
		DOMAIN_EVENTS.PLAN_CHANGED,
		{
			plan: payload,
		},
	);
}

/**
 * Broadcast a `task:changed` payload for a freshly-indexed task file. The
 * row is keyed by file path because task ids are not unique across project
 * dirs. Also emits `task:completed` when the new row's status is `completed`.
 */
function broadcastTaskChangedFromDb(
	db: IndexDb,
	filePath: string,
	broadcast: (type: string, data: Record<string, unknown>) => void,
): void
{
	const row = db.select().from(schema.tasks).where(eq(schema.tasks.filePath, filePath)).get();
	if (!row) return;
	const payload: TaskSummaryPayload =
	{
		taskId: row.taskId,
		projectDir: row.projectDir,
		subject: row.subject,
		description: row.description,
		status: row.status,
		activeForm: row.activeForm,
		owner: row.owner,
		blocks: StringArraySchema.parse(JSON.parse(row.blocksJson)),
		blockedBy: StringArraySchema.parse(JSON.parse(row.blockedByJson)),
	};
	const taskKey = `${DOMAIN_EVENTS.TASK_CHANGED}:${filePath}:${row.status}`;
	if (recentlyBroadcast(taskKey, DEDUPE_TTL_MS)) return;
	broadcast(
		DOMAIN_EVENTS.TASK_CHANGED,
		{
			task: payload,
		},
	);
	if (row.status === "completed")
	{
		broadcast(
			DOMAIN_EVENTS.TASK_COMPLETED,
			{
				taskId: row.taskId,
				subject: row.subject,
			},
		);
	}
}

/**
 * Broadcast a `memory:changed` payload for a freshly-indexed memory markdown
 * file. The dispatcher reads project metadata back from the DB to mirror the
 * watcher's payload shape exactly.
 */
async function broadcastMemoryChangedFromDb(
	db: IndexDb,
	filePath: string,
	broadcast: (type: string, data: Record<string, unknown>) => void,
): Promise<void>
{
	const row = db.select().from(schema.memories).where(eq(schema.memories.filePath, filePath)).get();
	if (!row) return;
	const projectName = await resolveProjectName(row.projectId);
	const payload: MemorySummaryPayload =
	{
		filename: row.filename,
		title: row.title,
		mtime: new Date(row.mtimeMs).toISOString(),
		project: row.projectId,
		projectName,
	};
	// Key on the integer mtimeMs (truncated) — see `broadcastPlanChangedFromDb`
	// for the precision-mismatch rationale shared with the watcher.
	const key = `${DOMAIN_EVENTS.MEMORY_CHANGED}:${filePath}:${Math.floor(row.mtimeMs)}`;
	if (recentlyBroadcast(key, DEDUPE_TTL_MS)) return;
	broadcast(
		DOMAIN_EVENTS.MEMORY_CHANGED,
		{
			memory: payload,
		},
	);
}

/**
 * Classify a `PostToolUse` file edit and call the appropriate
 * indexer + broadcast pair.
 *
 * Tasks and plan markdown files are mostly edited by the LLM via
 * `Edit | MultiEdit | Write` and surface in `PostToolUse`, so driving the
 * index update directly here cuts ~2s of chokidar debounce latency.
 */
async function handlePostToolUseFileEdit(
	db: IndexDb,
	filePath: string,
	dirs: HookDispatchDirs,
	broadcast: (type: string, data: Record<string, unknown>) => void,
): Promise<void>
{
	// Tasks: ~/.claude/tasks/{projectDir}/{taskId}.json
	if (isUnder(filePath, dirs.tasksDir) && filePath.endsWith(".json"))
	{
		await indexFile(db, filePath, dirs.projectsDir, dirs.plansDir);
		broadcastTaskChangedFromDb(db, filePath, broadcast);
		return;
	}

	// Plans: ~/.claude/plans/{filename}.md
	if (isUnder(filePath, dirs.plansDir) && filePath.endsWith(".md"))
	{
		await indexFile(db, filePath, dirs.projectsDir, dirs.plansDir);
		broadcastPlanChangedFromDb(db, basename(filePath), broadcast);
		return;
	}

	// Memory markdown files: {projectsDir}/{project}/memory/{filename}.md
	if (isUnder(filePath, dirs.projectsDir) && filePath.endsWith(".md"))
	{
		await indexFile(db, filePath, dirs.projectsDir, dirs.plansDir);
		await broadcastMemoryChangedFromDb(db, filePath, broadcast);
		return;
	}

	// Commands / Plugins / Statusline directories: the existing wire protocol
	// only has CONTENT_UPDATED for these — fall back to a generic content
	// event so the client refetches.
	if (
		isUnder(filePath, dirs.commandsDir) ||
		isUnder(filePath, dirs.pluginsDir) ||
		isUnder(filePath, dirs.statuslineDir)
	)
	{
		broadcast(SSE_EVENTS.CONTENT_UPDATED, {});
	}
}

/**
 * Index a JSONL transcript fragment that grew between the last hook event and
 * this one, then broadcast `session:lines-appended` with the newly-appended
 * lines. The prior offset is read from `state.jsonlOffsets`, or the offset map
 * shared with the watcher, so neither re-broadcasts lines the other sent.
 */
async function appendTranscriptLines(
	db: IndexDb,
	transcriptPath: string,
	projectsDir: string,
	state: HookDispatchState | undefined,
	broadcast: (type: string, data: Record<string, unknown>) => void,
): Promise<void>
{
	const project = projectIdFromTranscriptPath(transcriptPath, projectsDir);
	if (!project) return;

	const sessionId = sessionIdFromTranscriptPath(transcriptPath);
	try
	{
		const read = await readAppendedJsonlLines(db, transcriptPath, state?.jsonlOffsets ?? sharedJsonlOffsets);
		await broadcastAppendedJsonl(transcriptPath, sessionId, read, broadcast, DEDUPE_TTL_MS);
	}
	catch
	{
		// transient read error — chokidar will retry
	}

	try
	{
		await indexJsonlFile(
			db,
			transcriptPath,
			project,
			{
				cache: liveJsonlIndexCache,
			},
		);
	}
	catch
	{
		// transient index error — chokidar will retry
	}
}

/** Hooks after which the session no longer waits on its ExitPlanMode approval. */
function resolvesPendingPlan(event: HookEvent): boolean
{
	switch (event.hook_event_name)
	{
		case "PostToolUse":
		case "PostToolUseFailure":
		case "PermissionDenied":
			return (
				event.tool_name === "ExitPlanMode" && sameToolCall(event, getPendingPlan(event.session_id)?.toolUseId)
			);
		case "Stop":
		case "StopFailure":
		case "SessionEnd":
		case "SessionStart":
		case "UserPromptSubmit":
			return true;
		default:
			return false;
	}
}

/**
 * Keep the main thread's pending ExitPlanMode from its `PreToolUse` or
 * `PermissionRequest` hook until the call resolves, so the dock can show the
 * plan approval the JSONL lacks. The PermissionRequest carries no tool_use_id,
 * so it keeps the one an earlier PreToolUse gave.
 */
function trackPendingPlan(event: HookEvent, broadcast: (type: string, data: Record<string, unknown>) => void): void
{
	let pendingPlan: PendingPlan | null = null;
	if (
		(event.hook_event_name === "PreToolUse" || event.hook_event_name === "PermissionRequest") &&
		event.tool_name === "ExitPlanMode"
	)
	{
		const known = getPendingPlan(event.session_id);
		const toolUseId = event.hook_event_name === "PreToolUse" ? (event.tool_use_id ?? "") : (known?.toolUseId ?? "");
		pendingPlan = pendingPlanFromToolInput(toolUseId, event.tool_input);
		if (pendingPlan === null) return;
		if (known !== null && JSON.stringify(known) === JSON.stringify(pendingPlan)) return;
		setPendingPlan(event.session_id, pendingPlan);
	}
	else if (!resolvesPendingPlan(event) || !clearPendingPlan(event.session_id))
	{
		return;
	}
	broadcast(
		DOMAIN_EVENTS.SESSION_PENDING_PLAN_CHANGED,
		{
			sessionId: event.session_id,
			pendingPlan,
		} satisfies SessionPendingPlanChangedPayload,
	);
}

/** The pending entry an `Elicitation` hook describes; `mode` defaults to the MCP's "form". */
function pendingElicitationFrom(
	event: Extract<
		HookEvent,
		{
			hook_event_name: "Elicitation";
		}
	>,
): PendingElicitation
{
	const entry: PendingElicitation =
	{
		serverName: event.mcp_server_name,
		message: event.message,
		mode: event.mode ?? "form",
		receivedAt: Date.now(),
	};
	if (event.elicitation_id !== undefined) entry.elicitationId = event.elicitation_id;
	if (event.url !== undefined) entry.url = event.url;
	if (event.requested_schema !== undefined) entry.requestedSchema = event.requested_schema;
	return entry;
}

/**
 * Keep each MCP elicitation's payload from its `Elicitation` hook until the
 * matching `ElicitationResult` or the end of the turn, so a card can be built
 * from the schema the notification drops.
 */
function trackPendingElicitations(
	event: HookEvent,
	broadcast: (type: string, data: Record<string, unknown>) => void,
): void
{
	switch (event.hook_event_name)
	{
		case "Elicitation":
			addPendingElicitation(event.session_id, pendingElicitationFrom(event));
			break;
		case "ElicitationResult":
		{
			const result =
				event.elicitation_id === undefined
					?
						{
							serverName: event.mcp_server_name,
						}
					:
						{
							serverName: event.mcp_server_name,
							elicitationId: event.elicitation_id,
						};
			if (!resolvePendingElicitation(event.session_id, result)) return;
			break;
		}
		case "Stop":
		case "StopFailure":
		case "SessionEnd":
			if (!clearPendingElicitations(event.session_id)) return;
			break;
		default:
			return;
	}
	broadcast(
		DOMAIN_EVENTS.SESSION_ELICITATION_CHANGED,
		{
			sessionId: event.session_id,
			pendingElicitations: getPendingElicitations(event.session_id),
		} satisfies SessionElicitationChangedPayload,
	);
}

/**
 * Keep the session's open permission asks: a PermissionRequest opens one (with the persistent option its dialog
 * offers, so the inline card can show it and the answer handler knows "2" is that option rather than "No"); its
 * call's PostToolUse, PostToolUseFailure or PermissionDenied resolves it, from the same thread; the main thread's
 * turn ending or a new prompt closes them all. One allowed tool running answers none of its parallel siblings, so
 * working no longer clears the list. Returns whether the list changed.
 */
function trackPermissionAsks(event: HookEvent, entry: ActiveSessionEntry | null, store: ActiveSessionStore): boolean
{
	const asks = entry?.pendingPermissionRequests ?? [];
	let next: PendingPermissionRequest[] = asks;
	switch (event.hook_event_name)
	{
		case "PermissionRequest":
		{
			const request: PendingPermissionRequest =
			{
				toolName: event.tool_name,
				toolInput: event.tool_input,
				agentId: event.agent_id ?? null,
				suggestions: event.permission_suggestions ?? [],
				receivedAt: Date.now(),
			};
			if (event.permission_mode !== undefined) request.permissionMode = event.permission_mode;
			next = withPermissionAsk(asks, request);
			break;
		}
		case "PostToolUse":
		case "PostToolUseFailure":
		case "PermissionDenied":
			next = withoutPermissionAsk(
				asks,
				{
					toolName: event.tool_name,
					toolInput: event.tool_input,
					agentId: event.agent_id ?? null,
				},
			);
			break;
		case "Stop":
		case "StopFailure":
		case "SessionEnd":
		case "UserPromptSubmit":
			if (!isSubagentScopedEvent(event)) next = [];
			break;
		default:
			break;
	}
	if (next.length === asks.length) return false;
	store.setPendingPermissionRequests(event.session_id, next);
	return true;
}

/**
 * Broadcast the session's summary as of this hook. The hook is the session's
 * newest activity, so its state outranks a registry status the CLI wrote
 * earlier (a `waiting` while the dialog showed, a `busy` before the question);
 * the per-event case below touches the store's lastActivity only later.
 */
function broadcastHookSessionSummary(
	sessionId: string,
	db: IndexDb,
	store: ActiveSessionStore,
	broadcast: DispatchHookEventArgs["broadcast"],
): void
{
	const now = Date.now();
	const summary = buildSessionSummaryPayloadFromDb(db, sessionId, (id) =>
	{
		const entry = store.getActiveSessionEntry(id);
		return entry === null
			? null
			:
				{
					...entry,
					lastActivity: Math.max(entry.lastActivity, now),
				};
	});
	if (summary && !recentlyBroadcast(sessionUpdatedDedupeKey(summary), DEDUPE_TTL_MS))
	{
		broadcast(
			DOMAIN_EVENTS.SESSION_UPDATED,
			{
				session: summary,
			},
		);
	}
}

/**
 * Route a single parsed hook event to the active-session store and SSE
 * broadcaster. Each case emits enriched domain-level deltas that the client
 * patches directly into the TanStack Query cache. SESSION_START / SESSION_END
 * remain on the wire as lifecycle signals for the active-session indicator;
 * everything else is a DOMAIN_EVENTS delta.
 */
export async function dispatchHookEvent({
	event,
	db,
	store,
	broadcast,
	dirs,
	state,
	reportHerdrState,
	isSessionVisible = isSessionVisibleInBrowser,
	readHasSeenOutsideReadPrompt: readHasSeen = readHasSeenOutsideReadPrompt,
}: DispatchHookEventArgs): Promise<void>
{
	// The store changes this entry in place, so read what it held before dispatch now, not after a setter runs.
	const entryBeforeDispatch = store.getActiveSessionEntry(event.session_id);
	const stateBeforeDispatch = entryBeforeDispatch?.state;
	const permissionAsksChanged = trackPermissionAsks(event, entryBeforeDispatch, store);
	const sleepNoticeEnds =
		event.hook_event_name === "UserPromptSubmit" && entryBeforeDispatch?.sleepInterruption !== undefined;
	if (event.hook_event_name === "UserPromptSubmit") store.clearSleepInterruption(event.session_id);
	// These send their one summary from their own case below, once the turn's end is fully recorded.
	const summaryComesLater = event.hook_event_name === "Stop" || event.hook_event_name === "StopFailure";
	// Subagent hooks carry the root session_id plus agent_id. They describe the
	// subagent, so they must not flip an idle root back to working (or to
	// waiting on a subagent AskUserQuestion), nor clear the root's pending
	// notifications — a subagent permission prompt still reaches the root via
	// the Notification path below.
	if (isSubagentScopedEvent(event))
	{
		store.touchSubagentActivity(event.session_id, event.agent_id);
	}
	else
	{
		const nextState = stateForEvent(event);
		if (nextState !== null) store.setSessionState(event.session_id, nextState);
		// A session that resumes working no longer needs its "waiting for input" /
		// "needs your permission" notification — clear it so the badge tracks only
		// sessions that still want attention. No-op (no broadcast) when the
		// session has no persisted notifications.
		const clearedNotificationIds = nextState === "working" ? takeNotificationsForSession(event.session_id) : [];
		// A turn that ended (Stop / StopFailure / SessionEnd) is no longer blocked
		// on a tool permission prompt, and neither is a call the classifier denied.
		const permissionPromptGone =
			event.hook_event_name === "Stop" ||
			event.hook_event_name === "StopFailure" ||
			event.hook_event_name === "SessionEnd" ||
			event.hook_event_name === "PermissionDenied";
		if (permissionPromptGone) clearPermissionPromptsForSession(event.session_id);
		// Only a session the store tracks records the new state, so only its change is news.
		const stateChanged =
			nextState !== null && stateBeforeDispatch !== undefined && stateBeforeDispatch !== nextState;
		// A new prompt brings an archived session back, matching claude.ai/code. It comes back before the
		// summary below goes out, so one broadcast carries both the new state and the unarchive.
		const unarchives = event.hook_event_name === "UserPromptSubmit" && isSessionArchived(db, event.session_id);
		if (unarchives) setSessionArchived(db, event.session_id, false);
		// Entering Needs input: the row, start card and palette flip with the docked
		// card, so the summary goes out before the question or plan does.
		if (stateChanged && nextState === "waiting")
			broadcastHookSessionSummary(event.session_id, db, store, broadcast);
		const questionCleared = trackPendingQuestion(event, broadcast);
		trackPendingPlan(event, broadcast);
		// The summary no longer waits on what was cleared. Send it before
		// notification:cleared so a client never holds "no notification, still
		// awaiting" while the working hook's own summary is still in flight.
		if (
			clearedNotificationIds.length > 0 ||
			(questionCleared && !summaryComesLater) ||
			sleepNoticeEnds ||
			unarchives ||
			(stateChanged && nextState === "working")
		)
		{
			broadcastHookSessionSummary(event.session_id, db, store, broadcast);
		}
		broadcastNotificationsCleared(clearedNotificationIds);
	}
	// An ask opening or resolving reshapes the session's approval queue even when its state holds.
	if (permissionAsksChanged && !summaryComesLater)
		broadcastHookSessionSummary(event.session_id, db, store, broadcast);

	// A subagent's MCP server can ask the user too, so this runs for both scopes.
	trackPendingElicitations(event, broadcast);

	switch (event.hook_event_name)
	{
		case "SessionStart":
		{
			resumePendingApprovalsForSession(event.session_id);
			const meta:
			{
				cwd: string;
				model?: string;
				claudeEnv?: Record<string, string>;
			} =
			{
				cwd: event.cwd,
			};
			if (event.model !== undefined)
			{
				meta.model = event.model;
			}
			if (event.claude_env !== undefined)
			{
				meta.claudeEnv = event.claude_env;
			}
			store.markSessionActive(event.session_id, meta);
			broadcastHookContext(
				event,
				broadcast,
				{
					clearPausedWork: true,
					clearTurnContext: true,
					...(event.session_title === undefined
						? {}
						:
							{
								sessionTitle: event.session_title,
							}),
				},
			);

			// Lifecycle signal for the active-session indicator.
			broadcast(
				SSE_EVENTS.SESSION_START,
				{
					sessionId: event.session_id,
					cwd: event.cwd,
					model: event.model ?? "",
				},
			);

			// Enriched domain events
			const active = store.getActiveSessionEntry(event.session_id);
			if (active)
			{
				broadcast(
					DOMAIN_EVENTS.SESSION_STARTED,
					{
						session: toActiveSessionPayload(active),
					},
				);
			}
			const summary = buildSessionSummaryPayloadFromDb(db, event.session_id, (sessionId) =>
				store.getActiveSessionEntry(sessionId),
			);
			if (summary)
			{
				const key = `${DOMAIN_EVENTS.SESSION_ADDED}:${summary.id}:${summary.mtime}`;
				if (!recentlyBroadcast(key, DEDUPE_TTL_MS))
				{
					broadcast(
						DOMAIN_EVENTS.SESSION_ADDED,
						{
							session: summary,
						},
					);
				}
			}
			break;
		}

		case "SessionEnd":
		{
			expirePendingApprovalForSession(event.session_id);
			store.markSessionEnded(event.session_id);
			forgetHookContext(event.session_id);
			forgetSessionPanesInView(event.session_id);
			broadcast(
				SSE_EVENTS.SESSION_END,
				{
					sessionId: event.session_id,
				},
			);
			broadcast(
				DOMAIN_EVENTS.SESSION_ENDED,
				{
					sessionId: event.session_id,
				},
			);
			break;
		}

		case "Stop":
		{
			expirePendingApprovalForSession(event.session_id);
			store.touchSession(event.session_id);
			const backgroundTasks: HookBackgroundTaskPayload[] | undefined = event.background_tasks?.map((task) => (
			{
				id: task.id,
				type: task.type,
				status: task.status,
				description: task.description,
				...(task.command === undefined
					? {}
					:
						{
							command: task.command,
						}),
				...(task.agent_type === undefined
					? {}
					:
						{
							agentType: task.agent_type,
						}),
				...(task.server === undefined
					? {}
					:
						{
							server: task.server,
						}),
				...(task.tool === undefined
					? {}
					:
						{
							tool: task.tool,
						}),
				...(task.name === undefined
					? {}
					:
						{
							name: task.name,
						}),
			}));
			store.setBackgroundTasks(event.session_id, backgroundTasks ?? []);
			if (event.session_crons !== undefined)
			{
				store.setSessionCrons(event.session_id, event.session_crons);
			}
			const context: SessionHookContextPayload =
			{
				sessionId: event.session_id,
				...reportedModel(event),
				...(backgroundTasks === undefined
					? {}
					:
						{
							backgroundTasks,
						}),
				...(event.session_crons === undefined
					? {}
					:
						{
							sessionCrons: event.session_crons,
						}),
				...(event.prompt_id === undefined
					? {}
					:
						{
							promptId: event.prompt_id,
						}),
				...(event.permission_mode === undefined
					? {}
					:
						{
							permissionMode: event.permission_mode,
						}),
				...(event.effort === undefined
					? {}
					:
						{
							effortLevel: event.effort.level,
						}),
			};
			if (Object.keys(context).length > 1)
			{
				recordHookContext(context);
				broadcast(
					DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
					{
						...context,
					},
				);
			}
			// Agents still running in the background outlive the main turn's Stop.
			for (const node of reconcileStoredLiveSubagents(event.session_id, backgroundTasks))
			{
				broadcast(
					DOMAIN_EVENTS.SUBAGENT_STOPPED,
					{
						sessionId: node.sessionId,
						agentType: node.agentType,
						agentId: node.agentId,
						endedAt: defined(node.endedAt, "a stopped subagent has an end time"),
					} satisfies SubagentStoppedPayload,
				);
			}
			// The finished turn is unseen work unless a browser is already showing it.
			if (!isSessionVisible(event.session_id))
			{
				markSessionCompletionUnreviewed(
					db,
					event.session_id,
					getCurrentSessionMessageIndex(db, event.session_id),
				);
			}
			const summary = buildSessionSummaryPayloadFromDb(db, event.session_id, (sessionId) =>
				store.getActiveSessionEntry(sessionId),
			);
			if (summary)
			{
				const key = sessionUpdatedDedupeKey(summary);
				if (!recentlyBroadcast(key, DEDUPE_TTL_MS))
				{
					broadcast(
						DOMAIN_EVENTS.SESSION_UPDATED,
						{
							session: summary,
						},
					);
				}
				if (event.claude_env?.["CLAUDE_CCP_REVIEW_RUN"] !== "1")
				{
					broadcast(
						DOMAIN_EVENTS.REVIEW_OFFERED,
						{
							sessionId: event.session_id,
						} satisfies ReviewOfferedPayload,
					);
				}
			}
			break;
		}

		case "PostToolUse":
		{
			store.touchSession(event.session_id);

			// Fast-path: LLM edits to plan / task / memory / commands / plugins /
			// statusline files. The watcher will pick these up ~2s later; the
			// dedupe layer (Section 6) suppresses the trailing duplicate.
			const editedFilePath = extractEditedFilePath(event);
			// Hooks report paths through `~/.claude` as configured; the watcher
			// reports real paths. Index both under the real path so one file keeps
			// one indexed_files row, session filePath and memory row.
			const canonicalDirs = dirs ? canonicalHookDirs(dirs) : undefined;
			if (canonicalDirs && editedFilePath)
			{
				try
				{
					await handlePostToolUseFileEdit(db, canonicalPath(editedFilePath), canonicalDirs, broadcast);
				}
				catch
				{
					// transient indexing error — chokidar will retry
				}
			}

			// Any tool that carries a transcript_path lets us emit
			// SESSION_LINES_APPENDED without waiting for chokidar to re-read
			// the JSONL on a 2s debounce.
			if (canonicalDirs && event.transcript_path)
			{
				await appendTranscriptLines(
					db,
					canonicalPath(event.transcript_path),
					canonicalDirs.projectsDir,
					state,
					broadcast,
				);
			}
			break;
		}

		case "SubagentStop":
		{
			store.touchSession(event.session_id);
			const liveSubagent = endLiveSubagent(event.session_id);
			if (liveSubagent)
			{
				broadcast(
					DOMAIN_EVENTS.SUBAGENT_STOPPED,
					{
						sessionId: liveSubagent.sessionId,
						agentType: liveSubagent.agentType,
						agentId: liveSubagent.agentId,
						endedAt: defined(liveSubagent.endedAt, "an ended subagent has an end time"),
					} satisfies SubagentStoppedPayload,
				);
			}
			const subagent = db
				.select(
					{
						id: schema.subagents.id,
						sessionId: schema.subagents.sessionId,
						agentType: schema.subagents.agentType,
					},
				)
				.from(schema.subagents)
				.where(
					or(
						eq(schema.subagents.id, event.session_id),
						eq(schema.subagents.id, toSubagentSessionId(event.session_id)),
					),
				)
				.get();
			if (subagent && !liveSubagent)
			{
				broadcast(
					DOMAIN_EVENTS.SUBAGENT_STOPPED,
					{
						sessionId: subagent.sessionId,
						agentType: subagent.agentType ?? "",
						agentId: subagent.id,
					} satisfies SubagentStoppedPayload,
				);
			}
			const summary = buildSessionSummaryPayloadFromDb(db, event.session_id, (sessionId) =>
				store.getActiveSessionEntry(sessionId),
			);
			if (summary)
			{
				const key = sessionUpdatedDedupeKey(summary);
				if (!recentlyBroadcast(key, DEDUPE_TTL_MS))
				{
					broadcast(
						DOMAIN_EVENTS.SESSION_UPDATED,
						{
							session: summary,
						},
					);
				}
			}
			break;
		}

		case "SubagentStart":
		{
			// Symmetric with SubagentStop. The viewer is a passive observer — we
			// touch the parent session so the active-indicator stays alive, emit a
			// SUBAGENT_STARTED delta, and re-broadcast the parent session summary
			// if it is already indexed.
			store.touchSession(event.session_id);
			const liveSubagent = addLiveSubagent(
				{
					parentSessionId: event.session_id,
					agentType: event.agent_type ?? "",
					agentId: event.agent_id ?? "",
					description: event.agent_config?.description ?? "",
				},
			);
			if (liveSubagent)
			{
				broadcast(
					DOMAIN_EVENTS.SUBAGENT_STARTED,
					{
						sessionId: liveSubagent.sessionId,
						parentAgentId: liveSubagent.parentAgentId,
						agentType: liveSubagent.agentType,
						agentId: liveSubagent.agentId,
						description: liveSubagent.description,
						startedAt: liveSubagent.startedAt,
						endedAt: null,
					} satisfies SubagentStartedPayload,
				);
			}
			const summary = buildSessionSummaryPayloadFromDb(db, event.session_id, (sessionId) =>
				store.getActiveSessionEntry(sessionId),
			);
			if (summary)
			{
				const key = sessionUpdatedDedupeKey(summary);
				if (!recentlyBroadcast(key, DEDUPE_TTL_MS))
				{
					broadcast(
						DOMAIN_EVENTS.SESSION_UPDATED,
						{
							session: summary,
						},
					);
				}
			}
			break;
		}

		case "UserPromptSubmit":
		{
			// Re-stamp the tmux pane/socket every prompt so the mapping survives a
			// `claude --resume` into a new pane. Only pass claude_env when present so
			// the store keeps any prior mapping rather than clobbering it with "".
			store.touchSession(
				event.session_id,
				event.claude_env === undefined
					? undefined
					:
						{
							claudeEnv: event.claude_env,
						},
			);
			broadcastHookContext(
				event,
				broadcast,
				{
					clearPausedWork: true,
					clearTurnContext: true,
				},
			);
			broadcast(
				DOMAIN_EVENTS.SESSION_PROMPT_SUBMITTED,
				{
					sessionId: event.session_id,
					prompt: event.prompt,
					ts: new Date().toISOString(),
				} satisfies SessionPromptSubmittedPayload,
			);
			break;
		}

		case "PreToolUse":
		{
			store.touchSession(event.session_id);
			broadcastHookContext(event, broadcast);
			broadcast(
				DOMAIN_EVENTS.SESSION_TOOL_PENDING,
				{
					sessionId: event.session_id,
					toolName: event.tool_name,
					toolUseId: event.tool_use_id ?? "",
				} satisfies SessionToolPendingPayload,
			);
			break;
		}

		case "PostToolUseFailure":
		{
			store.touchSession(event.session_id);
			broadcast(
				DOMAIN_EVENTS.SESSION_TOOL_FAILED,
				{
					sessionId: event.session_id,
					toolName: event.tool_name,
					toolUseId: event.tool_use_id ?? "",
					error: event.error ?? "",
				} satisfies SessionToolFailedPayload,
			);
			break;
		}

		case "Notification":
		{
			store.touchSession(event.session_id);
			broadcast(
				DOMAIN_EVENTS.NOTIFICATION,
				{
					sessionId: event.session_id,
					message: event.message,
					title: event.title,
				} satisfies NotificationPayload,
			);
			// Persist into the server-side notifications store so the notification
			// is queryable via /api/notifications and survives page reloads. The
			// store resolves projectId/projectName and broadcasts NOTIFICATION_ADDED
			// itself, so no extra broadcast is needed here.
			const notificationInput:
			{
				sessionId: string;
				cwd: string;
				message: string;
				title?: string;
				notificationType: string;
				persistentAllow?: PersistentAllowKind;
				persistentAllowSaves?: PersistentAllowSave[];
			} =
			{
				sessionId: event.session_id,
				cwd: event.cwd,
				message: event.message,
				notificationType: event.notification_type ?? "",
			};
			if (event.title !== undefined)
			{
				notificationInput.title = event.title;
			}
			if (notificationInput.notificationType === PERMISSION_PROMPT_NOTIFICATION)
			{
				// Auto mode's first outside-read prompt has no session-grant row, so its card offers none.
				const entry = store.getActiveSessionEntry(event.session_id);
				const request = headPermissionAsk(entry?.pendingPermissionRequests ?? []);
				const dialogKind = await outsideReadDialogKind(request, entry?.claudeEnv ?? {}, readHasSeen);
				const persistentAllow = dialogKind === "generic" ? persistentAllowKind(request?.suggestions) : null;
				if (persistentAllow !== null)
				{
					notificationInput.persistentAllow = persistentAllow;
					notificationInput.persistentAllowSaves = persistentAllowSaves(request?.suggestions ?? []);
				}
			}
			addNotification(db, notificationInput);
			break;
		}

		case "PermissionRequest":
		{
			// The CLI is about to show its permission dialog; `trackPermissionAsks` queued the ask above.
			store.touchSession(event.session_id);
			break;
		}

		case "PreCompact":
		{
			store.touchSession(event.session_id);
			broadcast(
				DOMAIN_EVENTS.SESSION_COMPACTING,
				{
					sessionId: event.session_id,
					trigger: event.trigger,
				} satisfies SessionCompactingPayload,
			);
			break;
		}

		case "PostCompact":
		{
			// Symmetric with PreCompact. The viewer broadcasts SESSION_COMPACTED so
			// the UI can clear the in-progress compacting indicator that PreCompact
			// set without waiting for the next transcript line to arrive.
			store.touchSession(event.session_id);
			broadcast(
				DOMAIN_EVENTS.SESSION_COMPACTED,
				{
					sessionId: event.session_id,
					trigger: event.trigger,
				} satisfies SessionCompactedPayload,
			);
			// A manual /compact ends idle with no Stop to say so.
			if (stateForEvent(event) === "idle") broadcastHookSessionSummary(event.session_id, db, store, broadcast);
			break;
		}

		case "TaskCreated":
		{
			// Symmetric with TaskCompleted. The viewer is a passive observer — the
			// existing handlePostToolUseFileEdit path already covers indexing the
			// ~/.claude/tasks/ JSON write. This event exists so the tasks page can
			// optimistically render the new row before that file write lands.
			broadcast(
				DOMAIN_EVENTS.TASK_CREATED,
				{
					taskId: event.task_id ?? "",
					subject: event.task_subject ?? "",
				},
			);
			store.touchSession(event.session_id);
			break;
		}

		case "TaskCompleted":
		{
			broadcast(
				DOMAIN_EVENTS.TASK_COMPLETED,
				{
					taskId: event.task_id ?? "",
					subject: event.task_subject ?? "",
				},
			);
			store.touchSession(event.session_id);
			break;
		}

		case "WorktreeCreate":
		{
			broadcast(
				SSE_EVENTS.WORKTREE_CREATED,
				{
					sessionId: event.session_id,
					name: event.name ?? "",
				},
			);
			break;
		}

		case "WorktreeRemove":
		{
			broadcast(
				SSE_EVENTS.WORKTREE_REMOVED,
				{
					sessionId: event.session_id,
					worktreePath: event.worktree_path ?? "",
				},
			);
			break;
		}

		case "InstructionsLoaded":
		{
			// Observability-only. The viewer is a passive observer — record the load
			// event so a future per-session "context loaded" panel can populate from
			// the SSE stream without polling. We touch the session so the
			// active-session indicator stays alive while a fresh load is happening
			// (compactions can fire InstructionsLoaded long after SessionStart).
			store.touchSession(event.session_id);
			broadcast(
				DOMAIN_EVENTS.INSTRUCTIONS_LOADED,
				{
					sessionId: event.session_id,
					filePath: event.file_path,
					memoryType: event.memory_type,
					loadReason: event.load_reason,
					globs: event.globs,
					triggerFilePath: event.trigger_file_path,
					parentFilePath: event.parent_file_path,
				} satisfies InstructionsLoadedPayload,
			);
			break;
		}

		case "ConfigChange":
		{
			// Settings file changed mid-session. Broadcast CONFIG_CHANGED so any
			// settings-aware UI can react; when the changed layer is `skills`
			// (plugin manifests) also emit CONTENT_UPDATED so the plugins view
			// refetches — same wire protocol the existing
			// commands/plugins/statusline fast-path in handlePostToolUseFileEdit
			// uses. The viewer is a passive observer — the event is not acted on
			// beyond the broadcast.
			store.touchSession(event.session_id);
			const configSource = event.config_source ?? event.source;
			broadcast(
				DOMAIN_EVENTS.CONFIG_CHANGED,
				{
					sessionId: event.session_id,
					configSource,
					changedFields: event.changed_fields ?? [],
				} satisfies ConfigChangedPayload,
			);
			if (configSource === "skills")
			{
				broadcast(SSE_EVENTS.CONTENT_UPDATED, {});
			}
			break;
		}

		case "MessageDisplay":
		{
			// Fires while assistant message text streams to the terminal — other
			// hooks can transform or hide the displayed text via
			// `hookSpecificOutput.displayContent`. The viewer is a passive observer:
			// forward the about-to-render text so the live session view can diff
			// what the CLI actually rendered against the JSONL transcript and
			// surface hook-hidden text. Touch the session to keep the
			// active-session indicator alive while a message streams.
			store.touchSession(event.session_id);
			broadcast(
				DOMAIN_EVENTS.MESSAGE_DISPLAYED,
				{
					sessionId: event.session_id,
					// Newer Claude Code streams the text as `delta` batches instead of a
					// whole-`message` snapshot; prefer whichever this build sends.
					message: event.message ?? event.delta,
					messageId: event.message_id,
				} satisfies MessageDisplayedPayload,
			);
			break;
		}

		case "StopFailure":
		{
			// The turn ended on an API error instead of a Stop. The state change
			// and permission-prompt cleanup above already ran; persist the error
			// so a rate limit or auth failure is visible after the fact.
			expirePendingApprovalForSession(event.session_id);
			store.touchSession(event.session_id);
			broadcastHookSessionSummary(event.session_id, db, store, broadcast);
			addNotification(
				db,
				{
					sessionId: event.session_id,
					cwd: event.cwd,
					message: nonEmpty(event.last_assistant_message) ?? nonEmpty(event.error_details) ?? event.error,
					title: `Turn failed: ${event.error}`,
					notificationType: TURN_FAILED_NOTIFICATION,
				},
			);
			break;
		}

		case "PermissionDenied":
		{
			// The auto-mode classifier denied the call; the pending permission
			// request and prompt notification were dropped above.
			store.touchSession(event.session_id);
			break;
		}

		case "PostModelSwitch":
		{
			store.touchSession(event.session_id);
			broadcastHookContext(event, broadcast);
			break;
		}

		case "Elicitation":
		{
			// An MCP server waits on the user. The waiting state was set above;
			// the notification is cleared by the next working-state event, which
			// ElicitationResult is.
			store.touchSession(event.session_id);
			addNotification(
				db,
				{
					sessionId: event.session_id,
					cwd: event.cwd,
					message: event.message,
					title: `${event.mcp_server_name} needs input`,
					notificationType: MCP_ELICITATION_NOTIFICATION,
				},
			);
			break;
		}

		case "ElicitationResult":
		{
			store.touchSession(event.session_id);
			break;
		}

		case "CwdChanged":
		{
			// Sessions in this viewer are keyed by project (cwd), so a mid-session
			// cwd change must re-home the session in the active-session store
			// before the active-session sidebar query is invalidated. Reusing
			// markSessionActive mirrors the SessionStart path: it updates `cwd` on
			// an existing entry and refreshes lastActivity, leaving startedAt
			// untouched so the session keeps its original start time.
			store.markSessionActive(
				event.session_id,
				{
					cwd: event.new_cwd,
				},
			);
			broadcast(
				DOMAIN_EVENTS.SESSION_CWD_CHANGED,
				{
					sessionId: event.session_id,
					oldCwd: event.old_cwd,
					newCwd: event.new_cwd,
				} satisfies SessionCwdChangedPayload,
			);
			break;
		}

		default:
			assertNever(event);
	}

	reportHerdrState(
		event,
		event.hook_event_name === "SessionEnd" ? entryBeforeDispatch : store.getActiveSessionEntry(event.session_id),
	);
}
