import {sqliteTable, text, integer, index, primaryKey, real} from "drizzle-orm/sqlite-core";
import type {ReviewBundle} from "../api/reviews";
import type {RoutineKind} from "../routines";

// Bump for an indexed-data change that leaves the DDL alone; DDL edits change
// INDEX_SCHEMA_FINGERPRINT in connection.ts and rebuild by themselves. In a
// database at any other version or fingerprint the "rebuilt" INDEX_DB_TABLES are
// dropped and reindexed; there are no migrations.
export const SCHEMA_VERSION = "2";

/**
 * Where each index.db table's rows come from. "rebuilt" rows are reindexed from
 * files, so a schema change drops them. "user-state" rows exist only here, so a
 * schema change keeps them unless that table's own definition changed.
 */
export const INDEX_DB_TABLES: Readonly<Record<string, "rebuilt" | "user-state">> =
{
	artifact_events: "rebuilt",
	artifacts: "rebuilt",
	docs_content: "rebuilt",
	docs_fts: "rebuilt",
	file_content: "rebuilt",
	file_content_fts: "rebuilt",
	indexed_files: "rebuilt",
	memories: "rebuilt",
	message_content: "rebuilt",
	message_content_fts: "rebuilt",
	// Schema stamps, finished-reindex flags and transcript bridge ids: all describe the rebuilt rows.
	metadata: "rebuilt",
	plan_sessions: "rebuilt",
	plans: "rebuilt",
	projects: "rebuilt",
	routines: "rebuilt",
	session_mcp_tools: "rebuilt",
	session_messages: "rebuilt",
	session_resource_scans: "rebuilt",
	sessions: "rebuilt",
	sessions_fts: "rebuilt",
	sessions_search: "rebuilt",
	subagents: "rebuilt",
	tasks: "rebuilt",
	usage_daily: "rebuilt",

	archived_sessions: "user-state",
	detached_sessions: "user-state",
	herdr_terminal_view_states: "user-state",
	home_dismissals: "user-state",
	// Counts and sample bodies of live hook posts, which no file records.
	hook_schema_drift: "user-state",
	permission_mode_acks: "user-state",
	reviews: "user-state",
	session_view_states: "user-state",
	unarchived_sessions: "user-state",
};

export const metadata = sqliteTable(
	"metadata",
	{
		key: text("key").primaryKey(),
		value: text("value").notNull(),
	},
);

export const indexedFiles = sqliteTable(
	"indexed_files",
	{
		path: text("path").primaryKey(),
		mtimeMs: integer("mtime_ms").notNull(),
		sizeBytes: integer("size_bytes").notNull(),
		indexedAt: integer("indexed_at").notNull(),
	},
);

export const projects = sqliteTable(
	"projects",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		projectPath: text("project_path"),
		updatedAt: integer("updated_at").notNull(),
	},
);

export const sessions = sqliteTable(
	"sessions",
	{
		id: text("id").primaryKey(),
		projectId: text("project_id").notNull(),
		title: text("title").notNull(),
		firstPrompt: text("first_prompt"),
		/** The newest prompt the user typed, on one line and capped at 500 characters plus an ellipsis (`recapText`), for a described sidebar row. */
		lastUserMessage: text("last_user_message"),
		/** The CLI's newest away summary written after the last typed prompt (upstream's postTurnSummary stand-in), normalised; null once a newer prompt arrives. */
		recap: text("recap"),
		summary: text("summary"),
		customTitle: text("custom_title"),
		aiTitle: text("ai_title"),
		prNumber: integer("pr_number"),
		prUrl: text("pr_url"),
		prRepository: text("pr_repository"),
		forkedFromSessionId: text("forked_from_session_id"),
		forkedFromMessageUuid: text("forked_from_message_uuid"),
		messageCount: integer("message_count").notNull().default(0),
		gitBranch: text("git_branch"),
		cwd: text("cwd"),
		isSidechain: integer("is_sidechain").notNull().default(0),
		createdAt: integer("created_at").notNull(),
		mtimeMs: integer("mtime_ms").notNull(),
		filePath: text("file_path").notNull(),
		/** The newest turn_duration, stop-hook summary or away summary record, which outdates a stale "busy" registry status. */
		turnEndedAt: integer("turn_ended_at"),
		/** Epoch ms of the main thread's newest non-meta user or assistant record when it is an API error message (`isApiErrorMessage`). */
		erroredAt: integer("errored_at"),
		/** JSON array of the task ids (or teammate names) a successful TaskStop or KillShell in the main transcript stopped. */
		stoppedTaskIdsJson: text("stopped_task_ids").notNull().default("[]"),
	},
	(table) => [
		index("sessions_project_id_idx").on(table.projectId),
		index("sessions_mtime_desc_idx").on(table.mtimeMs),
		index("sessions_git_branch_idx").on(table.gitBranch),
	],
);

export const sessionMessages = sqliteTable(
	"session_messages",
	{
		sessionId: text("session_id").notNull(),
		messageIndex: integer("message_index").notNull(),
		role: text("role").$type<"user" | "assistant">().notNull(),
		text: text("text"),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.sessionId, table.messageIndex],
			},
		),
		index("session_messages_latest_idx").on(table.sessionId, table.role, table.messageIndex),
	],
);

export const sessionViewStates = sqliteTable(
	"session_view_states",
	{
		sessionId: text("session_id").primaryKey(),
		lastViewedMessageIndex: integer("last_viewed_message_index").notNull().default(-1),
		reviewTargetMessageIndex: integer("review_target_message_index").notNull().default(-1),
		updatedAt: integer("updated_at").notNull(),
	},
);

export const herdrTerminalViewStates = sqliteTable(
	"herdr_terminal_view_states",
	{
		terminalId: text("terminal_id").primaryKey(),
		sessionId: text("session_id").notNull(),
		viewed: integer("viewed").notNull().default(0),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [index("herdr_terminal_view_states_session_idx").on(table.sessionId)],
);

/** Distinct `mcp__<server>__<tool>` names each primary transcript called. */
export const sessionMcpTools = sqliteTable(
	"session_mcp_tools",
	{
		sessionId: text("session_id").notNull(),
		toolName: text("tool_name").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.sessionId, table.toolName],
			},
		),
		index("session_mcp_tools_tool_name_idx").on(table.toolName),
	],
);

/**
 * One row per successful `Artifact` tool call (publish, open, read, read_db,
 * pin, unpin), keyed by tool_use id. `file_path` is the transcript that made
 * the call, so a reindex replaces exactly that file's rows.
 */
export const artifactEvents = sqliteTable(
	"artifact_events",
	{
		toolUseId: text("tool_use_id").primaryKey(),
		sessionId: text("session_id").notNull(),
		projectId: text("project_id").notNull(),
		filePath: text("file_path").notNull(),
		ts: integer("ts").notNull(),
		action: text("action").notNull(),
		url: text("url").notNull(),
		isSubagent: integer("is_subagent").notNull().default(0),
		title: text("title"),
		favicon: text("favicon"),
		description: text("description"),
		sourcePath: text("source_path"),
		version: text("version"),
		audience: text("audience"),
		icon: text("icon"),
		artifactUuid: text("artifact_uuid"),
		typeUrl: text("type_url"),
	},
	(table) => [
		index("artifact_events_session_idx").on(table.sessionId),
		index("artifact_events_file_path_idx").on(table.filePath),
		index("artifact_events_url_idx").on(table.url),
	],
);

/** One row per normalized artifact URL, derived from its `artifact_events`. */
export const artifacts = sqliteTable(
	"artifacts",
	{
		url: text("url").primaryKey(),
		id: text("id").notNull(),
		urlKind: text("url_kind").$type<"uuid" | "slug">().notNull(),
		title: text("title"),
		favicon: text("favicon"),
		description: text("description"),
		sourcePath: text("source_path"),
		version: text("version"),
		audience: text("audience"),
		icon: text("icon"),
		artifactUuid: text("artifact_uuid"),
		typeUrl: text("type_url"),
		firstSeenAt: integer("first_seen_at").notNull(),
		lastPublishedAt: integer("last_published_at"),
		/** The latest `open`/`read` event's time: upstream's "Last opened" sort and "Opened <t>" meta. */
		lastOpenedAt: integer("last_opened_at"),
		publishCount: integer("publish_count").notNull().default(0),
		lastSessionId: text("last_session_id").notNull(),
		projectId: text("project_id").notNull(),
	},
	(table) => [index("artifacts_last_published_idx").on(table.lastPublishedAt)],
);

/**
 * One row per scheduling tool call (CronCreate, ScheduleWakeup, RemoteTrigger
 * create) in a primary transcript, keyed by tool_use id. `file_path` is the
 * transcript, so a reindex replaces exactly that file's rows.
 */
export const routines = sqliteTable(
	"routines",
	{
		toolUseId: text("tool_use_id").primaryKey(),
		sessionId: text("session_id").notNull(),
		projectId: text("project_id").notNull(),
		filePath: text("file_path").notNull(),
		recordUuid: text("record_uuid"),
		kind: text("kind").$type<RoutineKind>().notNull(),
		routineId: text("routine_id"),
		name: text("name"),
		schedule: text("schedule"),
		humanSchedule: text("human_schedule"),
		delaySeconds: integer("delay_seconds"),
		runOnceAt: integer("run_once_at"),
		recurring: integer("recurring").notNull(),
		durable: integer("durable").notNull(),
		prompt: text("prompt").notNull(),
		createdAt: integer("created_at").notNull(),
		deletedAt: integer("deleted_at"),
	},
	(table) => [index("routines_session_idx").on(table.sessionId), index("routines_file_path_idx").on(table.filePath)],
);

/**
 * Per-transcript usage for one local day and model: countable messages plus the
 * API token usage of each distinct assistant response. `model` is null for
 * messages no model produced. `file_path` is the transcript, so a reindex
 * replaces exactly that file's rows.
 */
export const usageDaily = sqliteTable(
	"usage_daily",
	{
		filePath: text("file_path").notNull(),
		sessionId: text("session_id").notNull(),
		day: text("day").notNull(),
		model: text("model"),
		messages: integer("messages").notNull(),
		inputTokens: integer("input_tokens").notNull(),
		outputTokens: integer("output_tokens").notNull(),
		cacheReadTokens: integer("cache_read_tokens").notNull(),
		cacheCreationTokens: integer("cache_creation_tokens").notNull(),
	},
	(table) => [
		index("usage_daily_file_path_idx").on(table.filePath),
		index("usage_daily_session_idx").on(table.sessionId),
	],
);

export const planSessions = sqliteTable(
	"plan_sessions",
	{
		planFilename: text("plan_filename").notNull(),
		sessionId: text("session_id").notNull(),
		projectId: text("project_id").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.planFilename, table.sessionId],
			},
		),
		index("plan_sessions_plan_idx").on(table.planFilename),
		index("plan_sessions_session_idx").on(table.sessionId),
	],
);

export const subagents = sqliteTable(
	"subagents",
	{
		id: text("id").primaryKey(),
		sessionId: text("session_id").notNull(),
		projectId: text("project_id").notNull(),
		parentAgentId: text("parent_agent_id"),
		agentType: text("agent_type"),
		attributionAgent: text("attribution_agent"),
		slug: text("slug"),
		description: text("description"),
		model: text("model"),
		startedAt: text("started_at"),
		finishedAt: text("finished_at"),
		/** JSON array of the agent's slow foreground and background commands, each `{finishedAt, description, status}`. */
		slowCommandsJson: text("background_commands").notNull().default("[]"),
		/** JSON array of the background tasks the agent launched, as its own transcript leaves them; see `SidechainTasksSchema`. */
		backgroundTasksJson: text("background_tasks").notNull().default("[]"),
		/** The meta.json `taskKind`, e.g. `in_process_teammate`. */
		taskKind: text("task_kind"),
		/** The meta.json `name` a teammate is addressed (and stopped) by. */
		name: text("name"),
		/** The description of the agent's foreground Bash call still waiting on its result, if any. */
		pendingCommand: text("pending_command"),
		/** The agent's last turn ended (its final message is an end_turn) and nothing has woken it since. */
		idle: integer(
			"idle",
			{
				mode: "boolean",
			},
		)
			.notNull()
			.default(false),
		/** How many tool calls the agent has made. */
		toolCallCount: integer("tool_call_count").notNull().default(0),
		/** The name of the agent's newest tool call, null before its first. */
		latestToolName: text("latest_tool_name"),
		/** The workflow run (`wf_…`) this agent ran in, from its `subagents/workflows/<runId>/` directory. */
		workflowRunId: text("workflow_run_id"),
		/** The workflow phase title: meta `workflowPhase`, else the journal `started.phase`, else the run JSON `phaseTitle`. */
		workflowPhase: text("workflow_phase"),
		/** The 1-based workflow phase index: the run JSON `phaseIndex`, else the phase's first-seen order in the journal. */
		workflowPhaseIndex: integer("workflow_phase_index"),
		/** The script's `agent({isolation})` option, e.g. "worktree": the run JSON `isolation`. */
		workflowIsolation: text("workflow_isolation"),
		filePath: text("file_path").notNull(),
		mtimeMs: integer("mtime_ms").notNull(),
	},
	(table) => [index("subagents_session_idx").on(table.sessionId)],
);

export const tasks = sqliteTable(
	"tasks",
	{
		filePath: text("file_path").primaryKey(),
		taskId: text("task_id").notNull(),
		projectDir: text("project_dir").notNull(),
		subject: text("subject").notNull(),
		description: text("description").notNull(),
		status: text("status").notNull(),
		activeForm: text("active_form"),
		owner: text("owner"),
		blocksJson: text("blocks_json").notNull().default("[]"),
		blockedByJson: text("blocked_by_json").notNull().default("[]"),
		metadataJson: text("metadata_json").notNull().default("{}"),
		mtimeMs: integer("mtime_ms").notNull(),
	},
	(table) => [
		index("tasks_project_dir_idx").on(table.projectDir),
		index("tasks_status_idx").on(table.status),
		index("tasks_owner_idx").on(table.owner),
	],
);

export const memories = sqliteTable(
	"memories",
	{
		filePath: text("file_path").primaryKey(),
		projectId: text("project_id").notNull(),
		filename: text("filename").notNull(),
		title: text("title").notNull(),
		mtimeMs: integer("mtime_ms").notNull(),
	},
	(table) => [index("memories_project_id_idx").on(table.projectId)],
);

export const plans = sqliteTable(
	"plans",
	{
		filename: text("filename").primaryKey(),
		title: text("title").notNull(),
		mtimeMs: integer("mtime_ms").notNull(),
	},
	(table) => [index("plans_mtime_desc_idx").on(table.mtimeMs)],
);

/** App-side archive flag: the session's JSONL is never touched. */
export const archivedSessions = sqliteTable(
	"archived_sessions",
	{
		sessionId: text("session_id").primaryKey(),
		archivedAt: integer("archived_at").notNull(),
	},
);

/** When each session was last unarchived; the auto-archive sweeper counts it as activity. */
export const unarchivedSessions = sqliteTable(
	"unarchived_sessions",
	{
		sessionId: text("session_id").primaryKey(),
		unarchivedAt: integer("unarchived_at").notNull(),
	},
);

/** Forks moved out of their family to the top level: the session's JSONL is never touched. */
export const detachedSessions = sqliteTable(
	"detached_sessions",
	{
		sessionId: text("session_id").primaryKey(),
		detachedAt: integer("detached_at").notNull(),
	},
);

/** Home "Sessions" dismissals: a row stays hidden until the session has newer activity. */
export const homeDismissals = sqliteTable(
	"home_dismissals",
	{
		sessionId: text("session_id").primaryKey(),
		dismissedAt: integer("dismissed_at").notNull(),
	},
);

/** Upstream's per-workspace Bypass permissions acks (`epitaxy-perm-mode-acks-v2`), `${workspace}:bypassPermissions`. */
export const permissionModeAcks = sqliteTable(
	"permission_mode_acks",
	{
		key: text("key").primaryKey(),
		ackedAt: integer("acked_at").notNull(),
	},
);

export const summaries = sqliteTable(
	"summaries",
	{
		sessionId: text("session_id").primaryKey(),
		lastMessageId: text("last_message_id").notNull(),
		summary: text("summary").notNull(),
		generatedAt: integer("generated_at").notNull(),
	},
);

/**
 * The post-turn verdict on a session's final main-thread assistant turn (upstream
 * `post_turn_summary.status_category`): whether it asks the user to decide or act.
 * `turnUuid` keys the model call; `turnEndedAt` is the session's turn end it answers for.
 */
export const turnVerdicts = sqliteTable(
	"turn_verdicts",
	{
		sessionId: text("session_id").primaryKey(),
		turnUuid: text("turn_uuid").notNull(),
		turnEndedAt: integer("turn_ended_at").notNull(),
		needsInput: integer("needs_input").notNull(),
		generatedAt: integer("generated_at").notNull(),
	},
);

/**
 * A conversation title generated for a Remote Control bridged session whose only name is its pane name (upstream
 * retitles bridged sessions on the claude.ai server and never writes those titles to disk). `customTitle` is the
 * custom title the row judged; `paneNamed` says it equals the agent name or cwd basename, so the title applies.
 */
export const generatedTitles = sqliteTable(
	"generated_titles",
	{
		sessionId: text("session_id").primaryKey(),
		customTitle: text("custom_title").notNull(),
		paneNamed: integer("pane_named").notNull(),
		agentName: text("agent_name"),
		cwdBasename: text("cwd_basename"),
		title: text("title"),
		messageCount: integer("message_count").notNull(),
		generatedAt: integer("generated_at").notNull(),
	},
);

/**
 * The last whole-transcript file and link scan per JSONL (see
 * session-resource-scan.ts), so a server restart does not rescan a 400 MB
 * session. A row answers only while the file's size and mtime, the home root
 * and the scan version all still match. `resources` is the JSON result.
 */
export const sessionResourceScans = sqliteTable(
	"session_resource_scans",
	{
		filePath: text("file_path").primaryKey(),
		homeRoot: text("home_root").notNull(),
		size: integer("size").notNull(),
		mtimeMs: real("mtime_ms").notNull(),
		scanVersion: integer("scan_version").notNull(),
		resources: text("resources").notNull(),
	},
);

export const reviews = sqliteTable(
	"reviews",
	{
		reviewId: text("review_id").primaryKey(),
		bundle: text(
			"bundle",
			{
				mode: "json",
			},
		)
			.$type<ReviewBundle>()
			.notNull(),
	},
);

export const hookSchemaDrift = sqliteTable(
	"hook_schema_drift",
	{
		hookEventName: text("hook_event_name").notNull(),
		issueSignature: text("issue_signature").notNull(),
		rawBody: text("raw_body").notNull(),
		issuesJson: text("issues_json").notNull(),
		count: integer("count").notNull().default(1),
		firstSeenAt: integer("first_seen_at").notNull(),
		lastSeenAt: integer("last_seen_at").notNull(),
	},
	(table) => [
		primaryKey(
			{
				columns: [table.hookEventName, table.issueSignature],
			},
		),
		index("hook_schema_drift_last_seen_idx").on(table.lastSeenAt),
	],
);
