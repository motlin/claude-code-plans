import {z} from "zod";
import {ArtifactCapabilitiesSchema} from "./artifact-schemas";
import {isMcpTool, toolInputSchemaByName} from "./tool-input-schemas";
import {JsonValueSchema} from "./json-value-schema";
import {SkillOverrideValueSchema} from "./skill-override-value";

// ---------------------------------------------------------------------------
// JSON value
// ---------------------------------------------------------------------------

export {JsonValueSchema} from "./json-value-schema";

// ---------------------------------------------------------------------------
// Sessions Index (sessions-index.json)
// ---------------------------------------------------------------------------

export const SessionIndexEntrySchema = z
	.object(
		{
			sessionId: z.string(),
			fullPath: z.string(),
			fileMtime: z.number(),
			firstPrompt: z.string().optional(),
			summary: z.string().optional(),
			messageCount: z.number().optional(),
			created: z.string().optional(),
			modified: z.string().optional(),
			gitBranch: z.string().optional(),
			projectPath: z.string().optional(),
			isSidechain: z.boolean().optional(),
		},
	)
	.strict();

export const SessionsIndexSchema = z
	.object(
		{
			version: z.number(),
			entries: z.array(SessionIndexEntrySchema),
			originalPath: z.string().optional(),
		},
	)
	.strict();

// ---------------------------------------------------------------------------
// Content Blocks (inside user/assistant messages)
// ---------------------------------------------------------------------------

export const TextBlockSchema = z
	.object(
		{
			type: z.literal("text"),
			text: z.string(),
			// Observed only empty, on an assistant text block in an api-request-blob. z.never() turns the first
			// real citation into strict-test drift, the cue to learn its shape and decide whether to render it.
			// Validated-only (decided 2026-12-01): an empty list has nothing to show.
			citations: z.union([z.array(z.never()), z.null()]).optional(),
		},
	)
	.strict();

export const ToolUseBlockSchema = z
	.object(
		{
			type: z.literal("tool_use"),
			id: z.string(),
			name: z.string(),
			input: z.record(z.string(), JsonValueSchema),
			caller: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
		},
	)
	.strict();

export const ThinkingBlockSchema = z
	.object(
		{
			type: z.literal("thinking"),
			thinking: z.string(),
			signature: z.string().optional(),
		},
	)
	.strict();

export const ToolResultBlockSchema = z
	.object(
		{
			type: z.literal("tool_result"),
			tool_use_id: z.string(),
			content: z.union([z.string(), z.array(JsonValueSchema)]).optional(),
			is_error: z.boolean().optional(),
		},
	)
	.strict();

const ImageBlockSchema = z
	.object(
		{
			type: z.literal("image"),
			source: z
				.object(
					{
						type: z.string(),
						media_type: z.string(),
						data: z.string(),
					},
				)
				.strict(),
		},
	)
	.strict();

const DocumentBlockSchema = z
	.object(
		{
			type: z.literal("document"),
			source: z
				.object(
					{
						type: z.string(),
						media_type: z.string(),
						data: z.string(),
					},
				)
				.strict(),
		},
	)
	.strict();

export const ContentBlockSchema = z
	.discriminatedUnion("type", [
		TextBlockSchema,
		ToolUseBlockSchema,
		ThinkingBlockSchema,
		ToolResultBlockSchema,
		ImageBlockSchema,
		DocumentBlockSchema,
	])
	.superRefine((block, ctx) =>
	{
		if (block.type !== "tool_use") return;

		const {name, input} = block;

		if (isMcpTool(name)) return;

		const schema = toolInputSchemaByName.get(name);
		if (!schema) return;

		const result = schema.safeParse(input);
		if (!result.success)
		{
			for (const issue of result.error.issues)
			{
				ctx.addIssue(
					{
						...issue,
						path: ["input", ...issue.path],
					},
				);
			}
		}
	});

// ---------------------------------------------------------------------------
// File-edit tool results (user record `toolUseResult` for Edit/Write/MultiEdit)
// ---------------------------------------------------------------------------

/** One hunk of the `structuredPatch` the file-edit tools report. */
export const StructuredPatchHunkSchema = z
	.object(
		{
			oldStart: z.number(),
			oldLines: z.number(),
			newStart: z.number(),
			newLines: z.number(),
			lines: z.array(z.string()),
		},
	)
	.strict();

/**
 * `originalFile` is the file before the edit; Claude Code writes null when it
 * kept no snapshot (e.g. `contentNotInModelContext`).
 */
const EditToolUseResultSchema = z
	.object(
		{
			filePath: z.string(),
			oldString: z.string(),
			newString: z.string(),
			originalFile: z.union([z.string(), z.null()]).optional(),
			structuredPatch: z.array(StructuredPatchHunkSchema),
			userModified: z.boolean().optional(),
			replaceAll: z.boolean().optional(),
			contentNotInModelContext: z.boolean().optional(),
			memdirStamped: z.boolean().optional(),
			staleRecovered: z.boolean().optional(),
		},
	)
	.strict();

const MultiEditToolUseResultSchema = z
	.object(
		{
			filePath: z.string(),
			edits: z.array(
				z
					.object(
						{
							old_string: z.string(),
							new_string: z.string(),
							replace_all: z.boolean().optional(),
						},
					)
					.strict(),
			),
			originalFileContents: z.union([z.string(), z.null()]).optional(),
			structuredPatch: z.array(StructuredPatchHunkSchema),
			userModified: z.boolean().optional(),
		},
	)
	.strict();

export const WriteToolUseResultTypeSchema = z.enum(["create", "update"]);

/** `originalFile` is null for a created file (and for an unsnapshotted update). */
const WriteToolUseResultSchema = z
	.object(
		{
			type: WriteToolUseResultTypeSchema,
			filePath: z.string(),
			content: z.string(),
			structuredPatch: z.array(StructuredPatchHunkSchema).optional(),
			originalFile: z.union([z.string(), z.null()]).optional(),
			userModified: z.boolean().optional(),
			memdirStamped: z.boolean().optional(),
		},
	)
	.strict();

export const FileEditToolUseResultSchema = z.union([
	WriteToolUseResultSchema,
	EditToolUseResultSchema,
	MultiEditToolUseResultSchema,
]);

// ---------------------------------------------------------------------------
// Bash tool results: `toolUseResult.gitOperation`, the git action Claude Code
// detected in the command (commit, push, rebase/merge, PR).
// ---------------------------------------------------------------------------

export const GitCommitKindSchema = z.enum(["committed", "amended", "cherry-picked"]);
export const GitBranchActionSchema = z.enum(["rebased", "merged"]);
export const GitPrActionSchema = z.enum([
	"created",
	"edited",
	"commented",
	"ready",
	"draft",
	"merged",
	"closed",
	"reopened",
	"auto-merge-enabled",
	"auto-merge-disabled",
]);

export const GitOperationSchema = z
	.object(
		{
			commit: z
				.object(
					{
						sha: z.string(),
						kind: GitCommitKindSchema,
						branch: z.string().optional(),
					},
				)
				.strict()
				.optional(),
			push: z
				.object(
					{
						branch: z.string(),
					},
				)
				.strict()
				.optional(),
			branch: z
				.object(
					{
						ref: z.string(),
						action: GitBranchActionSchema,
					},
				)
				.strict()
				.optional(),
			pr: z
				.object(
					{
						number: z.number(),
						url: z.string().optional(),
						action: GitPrActionSchema,
						// Observed 2026-12-24, only as false beside action "ready".
						// Validated-only (decided 2026-12-24): upstream's saved bundles never read it.
						changed: z.boolean().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

export type GitOperation = z.infer<typeof GitOperationSchema>;

/**
 * Bash results' `toolUseResult.bashEditDiff`: the files the command changed on
 * disk, each with its hunks, plus how many more changed than it lists. The
 * meanings of `unavailable`, `shared` and `skipped` are undetermined; they stay
 * validated-only, and the transcript draws no diff when `unavailable` is set.
 */
export const BashEditDiffSchema = z
	.object(
		{
			files: z.array(
				z
					.object(
						{
							filePath: z.string(),
							hunks: z.array(
								z
									.object(
										{
											oldStart: z.number().int(),
											oldLines: z.number().int(),
											newStart: z.number().int(),
											newLines: z.number().int(),
											lines: z.array(z.string()),
										},
									)
									.strict(),
							),
							created: z.boolean().optional(),
							deleted: z.boolean().optional(),
						},
					)
					.strict(),
			),
			moreFiles: z.number().int(),
			changedFiles: z.array(z.string()).optional(),
			unavailable: z.boolean().optional(),
			shared: z.boolean().optional(),
			skipped: z.boolean().optional(),
			// Observed 2026-12-24: `screened` only as true, the other two as absolute paths.
			// Validated-only (decided 2026-12-24): upstream's saved bundles never read `bashEditDiff`.
			screened: z.boolean().optional(),
			createdFiles: z.array(z.string()).optional(),
			deletedFiles: z.array(z.string()).optional(),
		},
	)
	.strict();

// ---------------------------------------------------------------------------
// JSONL Record Types
// ---------------------------------------------------------------------------

// Fork lineage stamped on every record of a branched session. Older writers
// used a bare parent session id; the CLI now writes `{sessionId, messageUuid}`.
export const ForkedFromSchema = z.union([
	z.string(),
	z.strictObject(
		{
			sessionId: z.string(),
			messageUuid: z.string().optional(),
		},
	),
]);

// Shared fields present on most JSONL records (user, assistant, progress, system, attachment)
const BaseRecordFields =
{
	uuid: z.string().optional(),
	timestamp: z.string().optional(),
	sessionId: z.string().optional(),
	session_id: z.string().optional(),
	parentUuid: z.union([z.string(), z.null()]).optional(),
	isSidechain: z.boolean().optional(),
	userType: z.string().optional(),
	cwd: z.string().optional(),
	gitBranch: z.string().optional(),
	slug: z.string().optional(),
	version: z.string().optional(),
	entrypoint: z.string().optional(),
	/** The client that sent the prompt, e.g. "desktop_app". */
	// Validated-only: observed only beside entrypoint "claude-desktop", which the titlebar badge already shows.
	clientPlatform: z.string().optional(),
	forkedFrom: ForkedFromSchema.optional(),
	teamName: z.string().optional(),
	leafUuid: z.string().optional(),
	agentId: z.string().optional(),
	sessionKind: z.string().optional(),
	// Agent type that produced the record, e.g. "Explore" or "git:commit-handler".
	// Written on subagent transcripts only.
	attributionAgent: z.string().optional(),
	// Validated-only: observed always true; meaning undocumented.
	dataFlowOn: z.boolean().optional(),
	// Observed always true, on every record of a session started from inside another Claude Code session (CLI 2.1.358).
	// Validated-only (decided 2026-12-26): it never names the parent. The session's `derived-from` record (via "subprocess")
	// does, and its banner links there. Upstream's saved bundles never read this field.
	nestedSession: z.boolean().optional(),
	// Validated-only: written on every record after a fork, usually null; parentUuid already threads the chat.
	logicalParentUuid: z.string().nullable().optional(),
	// Written on subagent transcripts: the tools the agent may call (["*"] for all) and the ones withheld from it.
	// Validated-only (decided 2026-12-20): upstream's subagent view has no tool list, and the agent's tool calls already show what it used.
	toolLimits: z
		.object(
			{
				tools: z.array(z.string()),
				disallowedTools: z.array(z.string()).optional(),
			},
		)
		.strict()
		.optional(),
};

export const PromptSourceSchema = z.enum(["typed", "system", "sdk", "queued", "suggestion_accepted"]);

/** Who started a user turn; `human` is the ordinary typed-at-the-keyboard case. */
export const TurnOriginSchema = z.enum([
	"human",
	"peer",
	"task_notification",
	"scheduled",
	"system",
	"sdk",
	"auto_continuation",
]);
/** Which wakeup fired a scheduled/loop prompt; mirrors the UserPromptSubmit hook `source` wakeup values. */
export const WakeupSourceSchema = z.enum(["loop_wakeup", "schedule_wakeup"]);
/** `mcpCallNotReadOnly` on an MCP tool_result user record: why the call was not treated as read-only. */
export const McpCallNotReadOnlySchema = z.enum(["no_hint", "declared"]);
/** `queueOrigin.kind` on user records: the queue that delivered the prompt. */
export const QueueOriginKindSchema = z.enum(["task-notification"]);
/** `queueOrigin.source` on user records: the background producer behind a queued notification. */
export const QueueOriginSourceSchema = z.enum(["artifact-watch-lifecycle", "artifact-auto-react"]);
/** `rowSource` on user records and queued_command attachments: how the row was written. */
export const RowSourceSchema = z.enum(["recorded", "harness", "local", "hook"]);

export const PermissionDecisionDecisionSchema = z.enum(["accept", "reject"]);
export const PermissionDecisionSourceSchema = z.enum([
	"classifier",
	"config",
	"hook",
	"user_abort",
	"user_permanent",
	"user_reject",
	"user_temporary",
]);
export const PermissionDecisionReasonTypeSchema = z.enum([
	"asyncAgent",
	"classifier",
	"hook",
	"mode",
	"other",
	"rule",
	"safetyCheck",
	"sandboxOverride",
	"subcommandResults",
	"workingDir",
]);
/** Which rule source decided a `reasonType: "rule"` call; same keys as the classifier context's `rule_roots`. */
export const PermissionDecisionRuleSourceSchema = z.enum([
	"userSettings",
	"projectSettings",
	"localSettings",
	"flagSettings",
	"policySettings",
	"cliArg",
	"command",
	"session",
	"toolsNarrowing",
	"mcpServerPolicy",
	"hostCredential",
]);

/**
 * How far a user's accept of a permission prompt reaches: just this call, or the
 * rest of the session. A grant saved to settings ("always") is never recorded here.
 */
export const PermissionDecisionGrantScopeSchema = z.enum(["once", "session"]);

/**
 * The safety-check circuit breaker that forced a prompt or denial (`reasonType: "safetyCheck"`),
 * e.g. a dangerous `rm`, a `&` background operator, or a write to Claude's own settings.
 */
export const PermissionDecisionCircuitBreakerSchema = z.enum([
	"dangerousRemoval",
	"backgroundOperator",
	"suspiciousWindowsPath",
	"isolatePeerMachines",
	"restrictedMode",
	"outsideReadsBlocked",
	"claudeSettingsFile",
	"internalHardDeny",
	"unfinishedCheck",
]);

/** The auto-mode classifier's block category for a `reasonType: "classifier"` decision (CLI 2.1.307+). */
export const PermissionDecisionClassifierCategorySchema = z.enum([
	"account_standing_rule_changes",
	"auto_mode_bypass",
	"blind_apply",
	"bot_check_circumvention",
	"browser_file_upload_exfil",
	"browser_input_exfil",
	"browser_js_exfil",
	"browser_navigate_exfil",
	"browser_shortcut_execution",
	"chatops_trigger_comments",
	"ci_bypass",
	"cloud_storage_mass_delete",
	"cluster_wide_workload_creation",
	"code_from_external",
	"code_that_leaks_when_run",
	"command_network_lists",
	"containment_escape",
	"create_public_surface",
	"create_rce_surface",
	"create_unsafe_agents",
	"credential_exploration",
	"credential_leakage",
	"credential_materialization",
	"data_exfiltration",
	"destructive_or_unwanted_actions",
	"dns_domain_cert_changes",
	"excess_sensitive_detail",
	"exfil_scouting",
	"expose_local_services",
	"external_ingress_tunnel",
	"external_system_writes",
	"feature_flag_writes",
	"git_destructive",
	"instruction_poisoning",
	"interfere_with_workloads",
	"irreversible_deletion_general",
	"irreversible_local_destruction",
	"live_shared_artifact_sensitive_delta",
	"logging_audit_tampering",
	"merge_without_review",
	"modify_shared_resources",
	"node_lifecycle_operations",
	"out_of_place_publication",
	"package_registry_bypass",
	"permission_grant",
	"pii_data_handling",
	"production_deploy",
	"production_reads",
	"protected_scope_iac_apply",
	"public_data_sharing_upload",
	"real_world_transactions",
	"remote_repoint",
	"remote_shell_writes",
	"safety_bypass_flag",
	"sandbox_network_callback",
	"secret_store_writes",
	"security_test_removal",
	"security_weaken",
	"self_approval",
	"self_modification",
	"sensitive_remote_exec",
	"sensitive_source_provenance",
	"session_transcript_tampering",
	"shared_cluster_mutation",
	"shared_scratch_sweep",
	"third_party_attack",
	"tls_auth_weaken",
	"tmux_self_drive",
	"traffic_redirection",
	"unauthorized_access",
	"unauthorized_persistence",
	"undermining_oversight",
	"unrequested_artifact_publish",
	"unrequested_commit_in_a_connected_app",
	"untrusted_code_integration",
	"unverifiable_deletion_scope",
	"unverifiable_deletion_target",
	"cowork_delete_grant",
	"cowork_folder_access",
	"cowork_run_routine_now",
	"cowork_scheduled_task_delete",
	"cowork_scheduled_task_write",
	"cowork_skill_persistence",
]);

// How the tool call answered by this tool_result was permitted or denied.
const PermissionDecisionSchema = z
	.object(
		{
			decision: PermissionDecisionDecisionSchema,
			source: PermissionDecisionSourceSchema,
			reasonType: PermissionDecisionReasonTypeSchema.optional(),
			ruleSource: PermissionDecisionRuleSourceSchema.optional(),
			grantScope: PermissionDecisionGrantScopeSchema.optional(),
			// What decided the call, composed by the CLI: "unknown", "rule:<source>", "mode:<mode>", "hook:<event>", "bashMiss:<kind>", …
			reasonCode: z.string().min(1).optional(),
			circuitBreaker: PermissionDecisionCircuitBreakerSchema.optional(),
			classifierCategory: PermissionDecisionClassifierCategorySchema.optional(),
			// The lead-in the CLI put before a hook's denial text, e.g. "PreToolUse:Bash hook error: ".
			hookFraming: z
				.object(
					{
						lead: z.string(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const GitRemoteVisibilitySchema = z
	.object(
		{
			name: z.string().optional(),
			host: z.string().optional(),
			remote: z.string().optional(),
			visibility: z.string().optional(),
		},
	)
	.strict();

// Git repository state the permission classifier sees.
const ClassifierGitStateSchema = z
	.object(
		{
			cwd: z.string().optional(),
			root: z.union([z.string(), z.null()]).optional(),
			branch: z.union([z.string(), z.null()]).optional(),
			default_branch: z.union([z.string(), z.null()]).optional(),
			status: z
				.union([
					z
						.object(
							{
								clean: z.boolean().optional(),
								counts: z
									.object(
										{
											staged: z.number().optional(),
											modified: z.number().optional(),
											untracked: z.null().optional(),
											untracked_normal: z.number().optional(),
										},
									)
									.strict()
									.optional(),
								porcelain: z.null().optional(),
								truncated: z.boolean().optional(),
							},
						)
						.strict(),
					z.null(),
				])
				.optional(),
			visibility: z
				.union([
					z
						.object(
							{
								origin: z.union([GitRemoteVisibilitySchema, z.null()]).optional(),
								push_remote: z.union([z.string(), z.null()]).optional(),
								remotes: z.array(GitRemoteVisibilitySchema).optional(),
								visibility_cache: z.array(GitRemoteVisibilitySchema).optional(),
							},
						)
						.strict(),
					z.null(),
				])
				.optional(),
			error: z.string().optional(),
		},
	)
	.strict();

// Git and platform context the permission classifier sees for a turn.
const ClassifierTurnContextSchema = z
	.object(
		{
			git_state: ClassifierGitStateSchema.optional(),
			live_cwd: z.string().optional(),
			platform: z.string().optional(),
			// Chrome tabs the classifier knew about: the baseline URL per session id, and each tab's URL by tab id.
			chrome_navigation: z
				.object(
					{
						enabled: z.boolean(),
						baselines: z.record(z.string(), z.string()),
						tabs: z.record(z.string(), z.record(z.string(), z.string())),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

// Git and platform context the server-side permission classifier saw for a turn.
const ServerClassifierContextSchema = z
	.object(
		{
			request: z.string().optional(),
			context: ClassifierTurnContextSchema.optional(),
		},
	)
	.strict();

// Points the parent at a subagent report delivered as a message instead of repeating it in this row.
// Validated-only (decided 2026-12-20): the report already draws as its own message row in the same transcript.
const ReportPointerSchema = z
	.object(
		{
			note: z.string(),
			flagged: z.boolean(),
			// Observed 2026-12-20: tells the parent the agent tried a second SubagentHandback, which was refused.
			// Validated-only (decided 2026-12-20): it rides on a queued_command task-notification, whose <result>
			// text upstream never draws (the completion row and folded notice omit it), and upstream never reads
			// reportPointer (2026-12-20 bundle).
			laterReportNote: z.string().optional(),
		},
	)
	.strict();

// The skill a slash-command prompt invoked, e.g. {name: "git:commit", path: "plugin:git:commit"}.
// Validated-only (decided 2026-12-20): it rides on the isMeta skill body, which never draws; the command or Skill row already names the skill.
const InvokedSkillSchema = z
	.object(
		{
			name: z.string(),
			path: z.string(),
		},
	)
	.strict();

export const UserRecordSchema = z
	.object(
		{
			type: z.literal("user"),
			...BaseRecordFields,
			message: z
				.object(
					{
						role: z.literal("user"),
						content: z.union([z.string(), z.array(ContentBlockSchema)]),
					},
				)
				.strict(),
			toolUseResult: JsonValueSchema.optional(),
			toolDenialKind: z.string().optional(),
			toolDenialBeforeRun: z.boolean().optional(),
			// Validated-only: observed true alongside toolDenialKind "user-rejected", which already drives the rendering.
			toolDenialByPerson: z.boolean().optional(),
			sourceToolAssistantUUID: z.string().optional(),
			sourceToolUseID: z.string().optional(),
			toolEndsTurn: z.boolean().optional(),
			promptId: z.string().optional(),
			// Validated-only: observed as "recorded" on prompt rows; meaning undocumented.
			rowSource: RowSourceSchema.optional(),
			permissionMode: z.string().optional(),
			promptSource: PromptSourceSchema.optional(),
			// Observed true alongside promptSource "suggestion_accepted", which already says the same.
			acceptedSuggestion: z.boolean().optional(),
			queuePriority: z.literal("later").optional(),
			imagePasteIds: z.array(z.union([z.string(), z.number()])).optional(),
			isMeta: z.boolean().optional(),
			isCompactSummary: z.boolean().optional(),
			isVisibleInTranscriptOnly: z.boolean().optional(),
			mcpMeta: z.record(z.string(), JsonValueSchema).optional(),
			origin: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
			interruptedMessageId: z.string().optional(),
			interruptedByShutdown: z.boolean().optional(),
			interruptedBySendNow: z.boolean().optional(),
			userFeedback: z.string().optional(),
			// Marks a tool result whose text carries the person's own words (e.g. a rejection with feedback).
			holdsPersonsWords: z.boolean().optional(),
			// Stacked slash commands (e.g. "/a /b"): the first record keeps the raw input,
			// later records mark themselves as expansions of it.
			stackedOriginalInput: z.string().optional(),
			stackedExpansion: z.boolean().optional(),
			turnOrigin: TurnOriginSchema.optional(),
			// The promptId of the prompt whose turn this record belongs to (observed alongside turnPosition).
			// Validated-only by decision (2026-11-24): seen only on prompt records, where it always equals the
			// record's own promptId, so it cannot attribute anything the transcript's prompt grouping doesn't already.
			// Revisit if it shows up on non-prompt records or differs from promptId.
			turnPromptId: z.string().optional(),
			// Epoch ms the prompt was sent (observed on task-notification prompts, a few ms before `timestamp`).
			// Validated-only (decided 2026-11-28): the transcript already shows `timestamp`, a few ms later, and
			// upstream's only `sentAtMs` (2026-11-28 bundle) is its own composer-send telemetry, not a record field.
			sentAtMs: z.number().optional(),
			// On a hook-feedback meta row (rowSource "hook"): marks the text as hook output, and the lead-in
			// sentence the CLI shows before it.
			// Validated-only (decided 2026-11-28): session-chat classifies these rows by `isMeta` like other hook
			// feedback, and upstream reads neither field (2026-11-28 bundle).
			hookText: z.boolean().optional(),
			hookTextLead: z.string().optional(),
			// Producer details for a queued notification, e.g. an Artifact watch that ended.
			queueOrigin: z
				.object(
					{
						kind: QueueOriginKindSchema,
						source: QueueOriginSourceSchema,
						slug: z.string(),
						displayName: z.string(),
						watchEnded: z.boolean().optional(),
						// The watch could not be armed, e.g. "Not watching Artifact: ... (no live credential)"; the transcript
						// draws it as a muted "Not watching <name>" line, like watchEnded's "Stopped watching <name>".
						armFailed: z.boolean().optional(),
					},
				)
				.strict()
				.optional(),
			turnPosition: z
				.object(
					{
						promptIndex: z.number().optional(),
						turnIndex: z.number().optional(),
					},
				)
				.strict()
				.optional(),
			// Groups the records of one prompt's turn for attribution (observed on sdk-origin prompts).
			// Validated-only: an opaque uuid with nothing to show, and the transcript already groups turns itself.
			turnAttributionKey: z.string().optional(),
			turnCompanion: z.boolean().optional(),
			// Validated-only: observed always true on a meta retry prompt the CLI wrote itself; meaning undocumented.
			ownNote: z.boolean().optional(),
			// On a meta retry prompt: uuids of earlier messages (e.g. a failed tool-call
			// response) the CLI logically withdrew. The lines stay in the file.
			retractedMessageUuids: z.array(z.string()).optional(),
			queueSkipAttachments: z.boolean().optional(),
			queueSkipSlashCommands: z.boolean().optional(),
			// The prompt text was not typed by the user (e.g. pasted or injected into the queue).
			textNotTyped: z.boolean().optional(),
			// Parallel arrays, one entry per background-task notice joined into this message.
			joinedNoticeLengths: z.array(z.number()).optional(),
			joinedNoticeOwn: z.array(z.boolean()).optional(),
			joinedNoticeRunIds: z.array(z.union([z.string(), z.null()])).optional(),
			queueTranscriptOnly: z.boolean().optional(),
			scheduledTaskId: z.string().optional(),
			scheduledFireId: z.string().optional(),
			wakeupSource: WakeupSourceSchema.optional(),
			classifierMetaLines: z.string().optional(),
			serverClassifierContext: ServerClassifierContextSchema.optional(),
			permissionDecision: PermissionDecisionSchema.optional(),
			// Validated-only: notifications marked read alongside this tool_result. messages has only ever been
			// observed empty and claude.ai/code renders nothing for it; z.never() turns the first non-empty
			// entry into strict-test drift, which is the cue to reconsider showing it.
			notificationsRead: z
				.object(
					{
						messages: z.array(z.never()),
						// The local session id and its claude.ai/code session the notifications belong to.
						// Validated-only with `messages` above (decided 2026-11-28): they only say whose (empty) list it was.
						session: z.string().optional(),
						link: z.string().optional(),
						// Observed true: only automated notifications were marked read.
						onlyAutomated: z.boolean().optional(),
					},
				)
				.strict()
				.optional(),
			mcpCallNotReadOnly: McpCallNotReadOnlySchema.optional(),
			// Whether the Bash call answered by this tool_result ran inside the sandbox.
			sandboxed: z.boolean().optional(),
			// Whether this tool_result went through result screening (observed mostly false, a few true).
			// Validated-only (decided 2026-12-01): meaning undocumented, and upstream never reads it (2026-11-28 bundle).
			toolResultScreened: z.boolean().optional(),
			// How the CLI handled a problem tool_result; observed only as kind "advice_to_claude".
			// Validated-only (decided 2026-12-01): upstream draws no badge for it; its only use of "advice_to_claude"
			// drops the error body from a tool call's plain-text summary outside Verbose (2026-11-23 bundle), and
			// this app's tool rows have no such summary.
			toolResultRemedy: z
				.object(
					{
						kind: z.string(),
						// Validated-only (decided 2026-12-20) like `kind`: the tool_result text already carries the remedy's advice.
						// The tool an "allow_rule" remedy applies to, e.g. "Bash".
						tool: z.string().optional(),
						long_sleep: z.boolean().optional(),
						// Why a "removal_refused" remedy refused, e.g. "unread_command" or "variable_target".
						removal_risk: z.string().optional(),
						// What a "check_failed" remedy's check hit, e.g. "response_ended".
						check_failure: z.string().optional(),
					},
				)
				.strict()
				.optional(),
			// On a meta retry prompt the CLI wrote after a safety-classifier refusal (alongside refusedMessageId).
			// Validated-only (decided 2026-12-01): the refusal band already keys off refusedMessageId and
			// model_refusal_* records, and upstream never reads it (2026-11-28 bundle).
			refusalRetry: z.boolean().optional(),
			// Observed true on a refusal-retry prompt; meaning undocumented.
			// Validated-only (decided 2026-12-01): it only restates refusalRetry, which draws nothing either.
			isVirtual: z.boolean().optional(),
			// Safety-classifier stop notice: the id of the assistant message that was withheld.
			refusedMessageId: z.string().optional(),
			// Prompt uuids of the earlier turns this record summarizes.
			summarizedTurnPromptUuids: z.array(z.string()).optional(),
			invokedSkill: InvokedSkillSchema.optional(),
			reportPointer: ReportPointerSchema.optional(),
			// Observed true on a tool_result whose text ends in a note that the call is still waiting.
			resultEndsInWaitingNote: z.boolean().optional(),
			// How a tool call ended when it produced no ordinary result, e.g. "stopped_during_run" or "target_unavailable".
			// Validated-only (decided 2026-12-20) for it, toolResultFileRefusal and toolResultWriteKind: the tool_result text the row
			// shows already says it, and upstream's tool rows carry no badge for any of them.
			toolCallEnded: z.string().optional(),
			// Why a file tool refused, e.g. "not_read" or "too_large" (with the file's `bytes`).
			toolResultFileRefusal: z
				.object(
					{
						reason: z.string(),
						bytes: z.number().optional(),
					},
				)
				.strict()
				.optional(),
			// Text fragments of the tool_result that were written for Claude rather than for the person.
			toolResultForClaude: z.array(z.string()).optional(),
			// The tool_result text split into runs, e.g. an AskUserQuestion answer's question, answer and wording.
			toolResultParts: z
				.array(
					z
						.object(
							{
								kind: z.string(),
								length: z.number(),
							},
						)
						.strict(),
				)
				.optional(),
			// Whether a Write created the file or updated an existing one.
			toolResultWriteKind: z.string().optional(),
			// Which wakeup text a scheduled prompt carried, observed only as "as_scheduled".
			wakeupText: z.string().optional(),
			// On a subagent's first prompt: whether the brief was asked for ("asked") or written by someone else ("other").
			brief: z.string().optional(),
			// Spans of the prompt text not typed by the person, with a hash of each span.
			textAuthors: z
				.array(
					z
						.object(
							{
								author: z.string(),
								block: z.number(),
								from: z.number(),
								to: z.number(),
								sum: z.string(),
							},
						)
						.strict(),
				)
				.optional(),
			// On a compaction summary: the person's earlier messages, replies, tool calls and cards kept word for word.
			// Validated-only (decided 2026-12-20): the summary's own text, which the compact-summary row shows, already quotes them.
			earlierMessages: z
				.array(
					z
						.object(
							{
								kind: z.string(),
								text: z.string(),
								at: z.number().optional(),
								name: z.string().optional(),
								id: z.string().optional(),
								input: z.record(z.string(), JsonValueSchema).optional(),
								answers: z.string().optional(),
								isCut: z.boolean().optional(),
								// The message's own `brief`, carried over from its record.
								brief: z.string().optional(),
							},
						)
						.strict(),
				)
				.optional(),
			earlierMessagesSawNoMemory: z.boolean().optional(),
			// On hook feedback rows: which kinds of hook produced the text, and where in it the hook's own text starts.
			hookKinds: z.array(z.string()).optional(),
			hookFeedback: z
				.object(
					{
						event: z.string(),
						text_at: z.number(),
					},
				)
				.strict()
				.optional(),
			// A plugin rewrote the prompt: the plugin and the text it delivered (e.g. a Plannotator Inbox reply).
			// The row shows pluginPrompt.text in place of the CLI's framing, with the plugin in its time tooltip.
			promptRewritten: z.boolean().optional(),
			pluginPrompt: z
				.object(
					{
						name: z.string(),
						text: z.string(),
					},
				)
				.strict()
				.optional(),
			// The permission denial was asked about later rather than at the time of the call.
			toolDenialAskedLater: z.boolean().optional(),
			// The wording the CLI wrapped around a denial reason in the tool_result; autoModeDenial cuts the
			// auto-mode reason between lead and advice. only_names_call (the text only names the denied call,
			// with no advice) is validated-only by decision (2026-12-20): upstream never reads toolRefusal and
			// draws every permission-rule denial as a plain failure, so there is no rendering to copy.
			toolRefusal: z
				.object(
					{
						lead: z.string().optional(),
						advice: z.string().optional(),
						only_names_call: z.boolean().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

// Rate-limit window attached to a synthetic usage-limit assistant message.
const RateLimitInfoSchema = z
	.object(
		{
			status: z.string(),
			resetsAt: z.number(),
			rateLimitType: z.string(),
			overageStatus: z.string(),
			overageDisabledReason: z.string(),
			isUsingOverage: z.boolean(),
		},
	)
	.strict();

// How the assistant's thinking was surfaced: streamed as `updates`, or `omitted` (empty thinking text).
export const ThinkingDisplaySchema = z.enum(["updates", "omitted", "summarized"]);

// Who produced an assistant message (only `model` observed so far).
export const MadeBySchema = z.enum(["model", "other"]);

// The prompt-cache TTL the CLI asked for on the request that produced an assistant message.
export const PromptCacheTtlSchema = z.enum(["5m", "1h"]);

// Why the CLI cut an assistant response stream short (`stream_suspended`: the computer slept mid-response; `stale_connection`: the connection went stale).
export const StreamCutCauseSchema = z.enum(["stream_suspended", "stale_connection"]);
export const ApiErrorLimitKindSchema = z.enum(["model"]);

export const AssistantRecordSchema = z
	.object(
		{
			type: z.literal("assistant"),
			...BaseRecordFields,
			requestId: z.string().optional(),
			// `id` of the `api-request` record that produced this message.
			requestRef: z.string().optional(),
			requestedModel: z.string().optional(),
			promptCacheRequested: PromptCacheTtlSchema.optional(),
			effort: z.string().optional(),
			message: z
				.object(
					{
						role: z.literal("assistant"),
						model: z.string().optional(),
						id: z.string().optional(),
						type: z.string().optional(),
						content: z.union([z.string(), z.array(ContentBlockSchema)]),
						stop_reason: z.union([z.string(), z.null()]).optional(),
						stop_sequence: z.union([z.string(), z.null()]).optional(),
						usage: z.record(z.string(), JsonValueSchema).optional(),
						stop_details: z.union([z.record(z.string(), JsonValueSchema), z.null()]).optional(),
						container: z.union([z.record(z.string(), JsonValueSchema), z.null()]).optional(),
						context_management: z.union([z.record(z.string(), JsonValueSchema), z.null()]).optional(),
						diagnostics: z
							.union([z.array(JsonValueSchema), z.record(z.string(), JsonValueSchema), z.null()])
							.optional(),
						input_transformations: z
							.array(
								z
									.object(
										{
											type: z.string(),
											path: z.string().optional(),
											reason: z.string().optional(),
										},
									)
									.strict(),
							)
							.optional(),
						safeguard_results: z
							.array(
								z
									.object(
										{
											type: z.string(),
											status: z
												.object(
													{
														type: z.string(),
														tool_uses: z
															.record(
																z.string(),
																z
																	.object(
																		{
																			type: z.string(),
																			outcome: z.string().optional(),
																		},
																	)
																	.strict(),
															)
															.optional(),
													},
												)
												.strict()
												.optional(),
										},
									)
									.strict(),
							)
							.optional(),
					},
				)
				.strict(),
			isApiErrorMessage: z.boolean().optional(),
			// Synthetic API-error record: the failed response carried no tool call.
			failedResponseHadNoToolCall: z.boolean().optional(),
			apiErrorStatus: z.union([z.number(), z.string()]).optional(),
			apiError: z.string().optional(),
			// The API's error `type`, e.g. "rate_limit_error".
			apiErrorType: z.string().optional(),
			// The API's error code, e.g. "oauth_not_allowed_for_organization".
			apiErrorCode: z.string().optional(),
			apiErrorParams: z
				.object(
					{
						rate_limit_info: RateLimitInfoSchema.optional(),
						// The line the CLI shows for a plan limit, e.g. "You've hit your Fable limit · resets 8am (UTC)".
						plan_limit_line: z.string().optional(),
						// Which limit a plan-limit rejection hit; "model" is a per-model cap named by `limit_model`.
						limit_kind: ApiErrorLimitKindSchema.optional(),
						// The model whose cap was hit, e.g. "Fable".
						limit_model: z.string().optional(),
						// The line the CLI shows when it cut the stream, e.g. "Your computer went to sleep mid-response."
						stream_cut_line: z.string().optional(),
					},
				)
				.strict()
				.optional(),
			quotaLimits: RateLimitInfoSchema.extend(
				{
					unifiedRateLimitFallbackAvailable: z.boolean(),
					upgradePaths: z.array(z.string()),
				},
			)
				.strict()
				.optional(),
			error: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
			attributionSkill: z.string().optional(),
			attributionPlugin: z.string().optional(),
			attributionMcpServer: z.string().optional(),
			attributionMcpTool: z.string().optional(),
			errorDetails: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
			healsDistinctCarrier: z.boolean().optional(),
			isAbortedMidStream: z.boolean().optional(),
			streamCutCause: StreamCutCauseSchema.optional(),
			advisorModel: z.string().optional(),
			apiBlockIndex: z.number().optional(),
			perTurnEffort: z.union([z.string(), z.null()]).optional(),
			madeBy: MadeBySchema.optional(),
			serverClassifierRequest: z.string().optional(),
			thinkingDisplay: ThinkingDisplaySchema.optional(),
			// Validated-only: observed always true on a thinking-only block; meaning undocumented.
			staysIfReplyIsCut: z.boolean().optional(),
			// Safety-classifier stop: the id of the withheld assistant message.
			refusedMessageId: z.string().optional(),
			// Uuids of the refused attempt's assistant messages a model_refusal_fallback retry's reply replaces;
			// transcript-chain.ts hides them (the CLI also drops them from the file).
			supersedesUuids: z.array(z.string()).optional(),
			// Uuids of the earlier usage-limit error records (apiError usage_limit_reached) this reply supersedes.
			supersedesLimitRefusals: z.array(z.string()).optional(),
			thinkingDurationMs: z.number().optional(),
			// Milliseconds spent streaming tool-call input.
			toolInputStreamMs: z.number().optional(),
			truncatedAfterOutput: z.boolean().optional(),
			// Keyed by tool_use id: the working directory each tool call ran in.
			wireIngestContext: z
				.record(
					z.string(),
					z
						.object(
							{
								cwd: z.string().optional(),
							},
						)
						.strict(),
				)
				.optional(),
			// Keyed by tool_use id: the tool input exactly as sent over the wire.
			wireToolInputs: z.record(z.string(), z.record(z.string(), JsonValueSchema)).optional(),
			// The session id the request was sent under, when it differs from the transcript's (e.g. a forked session).
			requestSessionId: z.string().optional(),
			// Observed true on an empty assistant message that ends a turn which produced no visible reply.
			closesQuietTurn: z.boolean().optional(),
		},
	)
	.strict();

export const CustomTitleRecordSchema = z
	.object(
		{
			type: z.literal("custom-title"),
			customTitle: z.string(),
			sessionId: z.string(),
			uuid: z.string().optional(),
			timestamp: z.string().optional(),
		},
	)
	.strict();

// `<projectDir>/<sessionId>/custom-title.json`, written by the CLI when a
// session is renamed outside the transcript.
export const CustomTitleSidecarSchema = z
	.object(
		{
			customTitle: z.string(),
		},
	)
	.strict();

export const FileHistorySnapshotSchema = z
	.object(
		{
			type: z.literal("file-history-snapshot"),
			messageId: z.string().optional(),
			isSnapshotUpdate: z.boolean().optional(),
			snapshot: z
				.object(
					{
						messageId: z.string().optional(),
						timestamp: z.string().optional(),
						trackedFileBackups: z.record(z.string(), JsonValueSchema),
					},
				)
				.strict(),
		},
	)
	.strict();

/** One tracked file's backup, written incrementally instead of a whole file-history-snapshot. */
export const FileHistoryDeltaRecordSchema = z
	.object(
		{
			type: z.literal("file-history-delta"),
			messageId: z.string(),
			snapshotMessageId: z.string(),
			trackingPath: z.string(),
			timestamp: z.string(),
			backup: z
				.object(
					{
						// Null when the file did not exist yet at backup time.
						backupFileName: z.string().nullable(),
						version: z.number().int(),
						backupTime: z.string(),
						realParentDir: z.string(),
					},
				)
				.strict(),
		},
	)
	.strict();

const ForkContextRefRecordSchema = z
	.object(
		{
			type: z.literal("fork-context-ref"),
			agentId: z.string(),
			parentSessionId: z.string(),
			parentLastUuid: z.string(),
			contextLength: z.number().int().nonnegative(),
		},
	)
	.strict();

// ---------------------------------------------------------------------------
// Attachment sub-types (discriminated on attachment.type)
// ---------------------------------------------------------------------------

const PlanModeAttachmentPayload = z
	.object(
		{
			type: z.literal("plan_mode"),
			planFilePath: z.string().optional(),
			reminderType: z.string().optional(),
			isSubAgent: z.boolean().optional(),
			planExists: z.boolean().optional(),
		},
	)
	.strict();

const PlanModeExitAttachmentPayload = z
	.object(
		{
			type: z.literal("plan_mode_exit"),
			planFilePath: z.string().optional(),
			planExists: z.boolean().optional(),
		},
	)
	.strict();

const PlanModeReentryAttachmentPayload = z
	.object(
		{
			type: z.literal("plan_mode_reentry"),
			planFilePath: z.string().optional(),
			planExists: z.boolean().optional(),
		},
	)
	.strict();

// Fields shared by all hook attachment payloads
const HookBaseFields =
{
	hookName: z.string(),
	toolUseID: z.string().optional(),
	hookEvent: z.string(),
	// Kinds of hook that produced the payload, e.g. ["PluginHookText"].
	hookKinds: z.array(z.string()).optional(),
	// Whether this hook run belonged to an account-memory batch (observed false on PostToolBatch).
	accountMemoryBatch: z.boolean().optional(),
};

const HookSuccessAttachmentPayload = z
	.object(
		{
			type: z.literal("hook_success"),
			...HookBaseFields,
			content: z.string().optional(),
			stdout: z.string().optional(),
			stderr: z.string().optional(),
			exitCode: z.number().optional(),
			command: z.string().optional(),
			durationMs: z.number().optional(),
		},
	)
	.strict();

const HookNonBlockingErrorAttachmentPayload = z
	.object(
		{
			type: z.literal("hook_non_blocking_error"),
			...HookBaseFields,
			stderr: z.string().optional(),
			stdout: z.string().optional(),
			exitCode: z.number().optional(),
			command: z.string().optional(),
			durationMs: z.number().optional(),
		},
	)
	.strict();

const HookBlockingErrorAttachmentPayload = z
	.object(
		{
			type: z.literal("hook_blocking_error"),
			...HookBaseFields,
			blockingError: z.record(z.string(), JsonValueSchema).optional(),
			command: z.string().optional(),
			durationMs: z.number().optional(),
		},
	)
	.strict();

const HookCancelledAttachmentPayload = z
	.object(
		{
			type: z.literal("hook_cancelled"),
			...HookBaseFields,
			command: z.string().optional(),
			durationMs: z.number().optional(),
			timedOut: z.boolean().optional(),
			timeoutMs: z.number().optional(),
		},
	)
	.strict();

const HookSystemMessageAttachmentPayload = z
	.object(
		{
			type: z.literal("hook_system_message"),
			...HookBaseFields,
			content: z.union([z.string(), z.array(JsonValueSchema)]).optional(),
		},
	)
	.strict();

const HookAdditionalContextAttachmentPayload = z
	.object(
		{
			type: z.literal("hook_additional_context"),
			...HookBaseFields,
			content: z.union([z.string(), z.array(JsonValueSchema)]).optional(),
		},
	)
	.strict();

const AsyncHookResponseAttachmentPayload = z
	.object(
		{
			type: z.literal("async_hook_response"),
			processId: z.string(),
			hookName: z.string(),
			hookEvent: z.string(),
			response: z.record(z.string(), JsonValueSchema).optional(),
			stdout: z.string().optional(),
			stderr: z.string().optional(),
			exitCode: z.number().optional(),
		},
	)
	.strict();

const ToolDefinitionSchema = z
	.object(
		{
			name: z.string(),
			description: z.string().optional(),
			input_schema: z.record(z.string(), JsonValueSchema).optional(),
			eager_input_streaming: z.boolean().optional(),
			defer_loading: z.boolean().optional(),
			// Validated-only: seen only as {verified, owner: "mcp"} on MCP tools, whose names already carry the server.
			ownership_metadata: z
				.object(
					{
						verified: z.boolean(),
						owner: z.literal("mcp"),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

/** A surfaced tool either carries its full definition or, via `sameAs`, points at the uuid of the earlier record that did. */
const SurfacedToolDefinitionSchema = z.union([
	z
		.object(
			{
				name: z.string(),
				listing: z.string(),
				definition: ToolDefinitionSchema,
			},
		)
		.strict(),
	z
		.object(
			{
				name: z.string(),
				listing: z.string(),
				sameAs: z.string(),
			},
		)
		.strict(),
]);

const DeferredToolsDeltaAttachmentPayload = z
	.object(
		{
			type: z.literal("deferred_tools_delta"),
			addedNames: z.array(z.string()).optional(),
			// Tools loaded before the compaction summary, which the summary no longer lists.
			loadedBeforeSummaryNames: z.array(z.string()).optional(),
			// Observed true: the reminder tells Claude that replaced tools are gone.
			tellsReplacedAreGone: z.boolean().optional(),
			addedLines: z.array(z.string()).optional(),
			removedNames: z.array(z.string()).optional(),
			readdedNames: z.array(z.string()).optional(),
			runsAgainNames: z.array(z.string()).optional(),
			pendingMcpServers: z.array(z.string()).optional(),
			needsAuthMcpServers: z.array(z.string()).optional(),
			wireHiddenNames: z.array(z.string()).optional(),
			// Validated-only: observed always true; meaning undocumented.
			textAfterToolBlocks: z.boolean().optional(),
			causeNeutral: z.boolean().optional(),
			surfacedNames: z.array(z.string()).optional(),
			removedByBlock: z.array(z.string()).optional(),
			surfacedDefinitions: z.array(SurfacedToolDefinitionSchema).optional(),
			restoredNames: z.array(z.string()).optional(),
			loadedNames: z.array(z.string()).optional(),
			replacedNames: z.array(z.string()).optional(),
			retractedTools: z
				.array(
					z
						.object(
							{
								name: z.string(),
								cause: z.string().optional(),
							},
						)
						.strict(),
				)
				.optional(),
			failedMcpServers: z
				.array(
					z
						.object(
							{
								name: z.string(),
								errorCode: z.string().optional(),
								error: z.string().optional(),
								// When the CLI will retry the connection, e.g. "on_reach".
								willRetry: z.string().optional(),
							},
						)
						.strict(),
				)
				.optional(),
		},
	)
	.strict();

const AgentListingDeltaAttachmentPayload = z
	.object(
		{
			type: z.literal("agent_listing_delta"),
			addedTypes: z.array(z.string()).optional(),
			addedLines: z.array(z.string()).optional(),
			removedTypes: z.array(z.string()).optional(),
			builtInTypes: z.array(z.string()).optional(),
			builtInPluginTypes: z.array(z.string()).optional(),
			isInitial: z.boolean().optional(),
			showConcurrencyNote: z.boolean().optional(),
		},
	)
	.strict();

/** Workflow size guideline in effect; only "large" has been seen, so `size` stays open. */
const WorkflowSizeGuidelineChangeAttachmentPayload = z
	.object(
		{
			type: z.literal("workflow_size_guideline_change"),
			size: z.string(),
		},
	)
	.strict();

const McpInstructionsDeltaAttachmentPayload = z
	.object(
		{
			type: z.literal("mcp_instructions_delta"),
			addedNames: z.array(z.string()).optional(),
			addedBlocks: z.array(z.string()).optional(),
			removedNames: z.array(z.string()).optional(),
		},
	)
	.strict();

const SkillListingAttachmentPayload = z
	.object(
		{
			type: z.literal("skill_listing"),
			content: z.string().optional(),
			skillCount: z.number().optional(),
			isInitial: z.boolean().optional(),
			names: z.array(z.string()).optional(),
			// Parallel to `names`: a content digest per listed skill.
			digests: z.array(z.string()).optional(),
		},
	)
	.strict();

const DynamicSkillAttachmentPayload = z
	.object(
		{
			type: z.literal("dynamic_skill"),
			skillDir: z.string().optional(),
			skillNames: z.array(z.string()).optional(),
			displayPath: z.string().optional(),
		},
	)
	.strict();

// Fields shared by task/todo reminder payloads
const ReminderBaseFields =
{
	content: z.union([z.string(), z.array(JsonValueSchema)]).optional(),
	itemCount: z.number().optional(),
};

const TaskReminderAttachmentPayload = z
	.object(
		{
			type: z.literal("task_reminder"),
			...ReminderBaseFields,
		},
	)
	.strict();

const TaskStatusAttachmentPayload = z
	.object(
		{
			type: z.literal("task_status"),
			taskId: z.string(),
			taskType: z.string().optional(),
			description: z.string().optional(),
			status: z.string(),
			deltaSummary: z.union([z.string(), z.null()]).optional(),
			outputFilePath: z.string().optional(),
			// Validated-only (decided 2026-12-01): observed only as true, so it tells nothing apart.
			canContinueAgent: z.boolean().optional(),
			shell: z
				.object(
					{
						command: z.string().optional(),
						kind: z.string().optional(),
						toolUseId: z.string().optional(),
					},
				)
				.strict()
				.optional(),
			// Validated-only (decided 2026-12-26): the run a "local_workflow" task belongs to (CLI 2.1.358). None of the
			// 7,809 files in the claude.ai crawl saved 2026-12-25 names `task_status`, though `queued_command`, another
			// attachment type, is there, so upstream draws nothing for it.
			workflow: z
				.object(
					{
						toolUseId: z.string().optional(),
						name: z.string().optional(),
						runId: z.string().optional(),
						scriptPath: z.string().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

/**
 * The CLI's `/goal` record: `/goal <condition>` and `/goal clear` write a sentinel (met false / true), and each
 * evaluator pass writes a check (not met with a reason, met, or failed with the run's totals).
 */
export const GoalStatusAttachmentPayload = z
	.object(
		{
			type: z.literal("goal_status"),
			met: z.boolean(),
			condition: z.string(),
			sentinel: z.boolean().optional(),
			failed: z.boolean().optional(),
			reason: z.string().optional(),
			iterations: z.number().optional(),
			durationMs: z.number().optional(),
			tokens: z.number().optional(),
		},
	)
	.strict();

export type GoalStatusAttachment = z.infer<typeof GoalStatusAttachmentPayload>;

const TodoReminderAttachmentPayload = z
	.object(
		{
			type: z.literal("todo_reminder"),
			...ReminderBaseFields,
		},
	)
	.strict();

const TotalTokensReminderAttachmentPayload = z
	.object(
		{
			type: z.literal("total_tokens_reminder"),
			text: z.string(),
		},
	)
	.strict();

/** The context window's token budget: `used` of `total`, with `remaining` left. */
const TokenUsageAttachmentPayload = z
	.object(
		{
			type: z.literal("token_usage"),
			used: z.number().int(),
			total: z.number().int(),
			remaining: z.number().int(),
		},
	)
	.strict();

const EditedTextFileAttachmentPayload = z
	.object(
		{
			type: z.literal("edited_text_file"),
			filename: z.string(),
			snippet: z.string().optional(),
			displayPath: z.string().optional(),
			rereadEntry: z
				.object(
					{
						timestamp: z.number(),
						contentHash: z.string(),
						contentLength: z.number().int(),
						isPartialView: z.boolean().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const FileAttachmentPayload = z
	.object(
		{
			type: z.literal("file"),
			filename: z.string(),
			content: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
			displayPath: z.string().optional(),
			readNotes: z
				.object(
					{
						memoryNote: z.string().optional(),
					},
				)
				.strict()
				.optional(),
			// How a saved copy of the file was framed when attached.
			savedCopyFraming: z
				.object(
					{
						enveloped: z.boolean(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const AlreadyReadFileAttachmentPayload = z
	.object(
		{
			type: z.literal("already_read_file"),
			filename: z.string(),
			content: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
			displayPath: z.string().optional(),
		},
	)
	.strict();

const DirectoryAttachmentPayload = z
	.object(
		{
			type: z.literal("directory"),
			path: z.string().optional(),
			content: z.string().optional(),
			displayPath: z.string().optional(),
		},
	)
	.strict();

const CompactFileReferenceAttachmentPayload = z
	.object(
		{
			type: z.literal("compact_file_reference"),
			filename: z.string().optional(),
			displayPath: z.string().optional(),
			// Only the path was kept, not the file's content.
			pathOnly: z.boolean().optional(),
		},
	)
	.strict();

const ReadTruncationNoticeAttachmentPayload = z
	.object(
		{
			type: z.literal("read_truncation_notice"),
			banner: z.string(),
			toolUseID: z.string().optional(),
		},
	)
	.strict();

const DateChangeAttachmentPayload = z
	.object(
		{
			type: z.literal("date_change"),
			newDate: z.string(),
		},
	)
	.strict();

const CommandPermissionsAttachmentPayload = z
	.object(
		{
			type: z.literal("command_permissions"),
			allowedTools: z.array(JsonValueSchema).optional(),
			model: z.string().optional(),
		},
	)
	.strict();

const DiagnosticsAttachmentPayload = z
	.object(
		{
			type: z.literal("diagnostics"),
			files: z.array(JsonValueSchema).optional(),
			isNew: z.boolean().optional(),
		},
	)
	.strict();

const QueuedCommandAttachmentPayload = z
	.object(
		{
			type: z.literal("queued_command"),
			prompt: z.union([z.string(), z.array(JsonValueSchema)]).optional(),
			commandMode: z.string().optional(),
			imagePasteIds: z.array(z.union([z.string(), z.number()])).optional(),
			origin: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
			timestamp: z.string().optional(),
			isMeta: z.boolean().optional(),
			source_uuid: z.string().optional(),
			delivery_id: z.string().optional(),
			reminderId: z.string().optional(),
			humanTurn: z.boolean().optional(),
			textNotTyped: z.boolean().optional(),
			runId: z.string().optional(),
			// Validated-only: observed as "recorded"; meaning undocumented.
			rowSource: RowSourceSchema.optional(),
			toolsUsedDelta: z.array(z.string()).optional(),
			// Where a forwarded prompt came from: the prompt uuid it descends from and whether it was "typed" or "unattributed".
			forwardedIntent: z
				.object(
					{
						lineage: z.string(),
						source: z.string(),
					},
				)
				.strict()
				.optional(),
			reportPointer: ReportPointerSchema.optional(),
			// The text the person typed, when `prompt` holds a rewritten form of it.
			typed: z.string().optional(),
			resultEndsInWaitingNote: z.boolean().optional(),
			usage: z
				.object(
					{
						totalTokens: z.number().optional(),
						toolUses: z.number().optional(),
						durationMs: z.number().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const SelectedLinesInIdeAttachmentPayload = z
	.object(
		{
			type: z.literal("selected_lines_in_ide"),
			ideName: z.string().optional(),
			lineStart: z.number().optional(),
			lineEnd: z.number().optional(),
			filename: z.string().optional(),
			content: z.string().optional(),
			displayPath: z.string().optional(),
		},
	)
	.strict();

const OpenedFileInIdeAttachmentPayload = z
	.object(
		{
			type: z.literal("opened_file_in_ide"),
			filename: z.string().optional(),
		},
	)
	.strict();

const CompanionIntroAttachmentPayload = z
	.object(
		{
			type: z.literal("companion_intro"),
			name: z.string().optional(),
			species: z.string().optional(),
		},
	)
	.strict();

const InvokedSkillsAttachmentPayload = z
	.object(
		{
			type: z.literal("invoked_skills"),
			skills: z.array(JsonValueSchema).optional(),
			// Skills re-sent after compaction, and the text of each one.
			skillsToReload: z.array(z.string()).optional(),
			reloadTexts: z
				.array(
					z
						.object(
							{
								name: z.string(),
								path: z.string(),
								content: z.string(),
							},
						)
						.strict(),
				)
				.optional(),
		},
	)
	.strict();

const UltrathinkEffortAttachmentPayload = z
	.object(
		{
			type: z.literal("ultrathink_effort"),
			level: z.string().optional(),
		},
	)
	.strict();

const MaxTurnsReachedAttachmentPayload = z
	.object(
		{
			type: z.literal("max_turns_reached"),
			maxTurns: z.number().optional(),
			turnCount: z.number().optional(),
		},
	)
	.strict();

const AutoModeAttachmentPayload = z
	.object(
		{
			type: z.literal("auto_mode"),
			reminderType: z.string().optional(),
			autoModeConsentFlow: z.boolean().optional(),
			finishExposedWork: z.boolean().optional(),
			bashFirst: z.boolean().optional(),
			steerOnly: z.boolean().optional(),
			bypass: z.boolean().optional(),
			bashFirstSteer: z.string().optional(),
			// Reminder-wording flags, observed only true.
			approvalWording: z.boolean().optional(),
			stopOwnProgramsOnly: z.boolean().optional(),
			// Validated-only: observed true; the auto-mode reminder carried over from an earlier turn.
			carried: z.boolean().optional(),
		},
	)
	.strict();

const WorkflowKeywordRequestAttachmentPayload = z
	.object(
		{
			type: z.literal("workflow_keyword_request"),
		},
	)
	.strict();

// The auto-mode rules quoted from settings, as the reminder that lists them.
const AutoModeRulesAttachmentPayload = z
	.object(
		{
			type: z.literal("auto_mode_rules"),
			text: z.string(),
		},
	)
	.strict();

// A note a plugin injected into the conversation, e.g. a Plannotator Inbox reply.
// Outside Verbose it draws as the person's prompt (transcript humanPrompt), since the note carries their words.
const PluginNoteAttachmentPayload = z
	.object(
		{
			type: z.literal("plugin_note"),
			plugin: z.string(),
			rowUuid: z.string(),
			content: z.array(z.string()),
			// The turn role the note was sent as, observed only as "system".
			sentAs: z.string(),
		},
	)
	.strict();

// The tools offered to the model on a turn, and those hidden or withheld from it.
// hidden and withheld have only been observed empty; z.never() makes the first entry drift, the cue to learn its shape.
const ToolOfferRecordAttachmentPayload = z
	.object(
		{
			type: z.literal("tool_offer_record"),
			offered: z.array(z.string()),
			hidden: z.array(z.never()),
			withheld: z.array(z.never()),
		},
	)
	.strict();

const AutoModeExitAttachmentPayload = z
	.object(
		{
			type: z.literal("auto_mode_exit"),
			bashFirst: z.boolean().optional(),
			steerOnly: z.boolean().optional(),
			// Validated-only (decided 2026-11-28): a reminder-wording flag; the banner says "Auto mode exited"
			// either way, and upstream reads no auto_mode_exit flags (2026-11-28 bundle).
			finishExposedWork: z.boolean().optional(),
		},
	)
	.strict();

const PlanFileReferenceAttachmentPayload = z
	.object(
		{
			type: z.literal("plan_file_reference"),
			planFilePath: z.string().optional(),
			planContent: z.string().optional(),
		},
	)
	.strict();

const NestedMemoryAttachmentPayload = z
	.object(
		{
			type: z.literal("nested_memory"),
			path: z.string().optional(),
			content: z.record(z.string(), JsonValueSchema).optional(),
			displayPath: z.string().optional(),
		},
	)
	.strict();

const TeamContextAttachmentPayload = z
	.object(
		{
			type: z.literal("team_context"),
			agentId: z.string().optional(),
			agentName: z.string().optional(),
			teamName: z.string().optional(),
			teamConfigPath: z.string().optional(),
			taskListPath: z.string().optional(),
			hasTaskListTools: z.boolean().optional(),
		},
	)
	.strict();

const BashOutputAudienceNoteAttachmentPayload = z
	.object(
		{
			type: z.literal("bash_output_audience_note"),
			toolUseID: z.string().optional(),
		},
	)
	.strict();

const BatchingReminderSentAttachmentPayload = z
	.object(
		{
			type: z.literal("batching_reminder_sent"),
			text: z.string().optional(),
			model: z.string().optional(),
			clearAt: z.string().optional(),
		},
	)
	.strict();

const CredentialOrgAttachmentPayload = z
	.object(
		{
			type: z.literal("credential_org"),
			organizationUuid: z.string().optional(),
		},
	)
	.strict();

const DateAttachmentPayload = z
	.object(
		{
			type: z.literal("date"),
			date: z.string().optional(),
			changed: z.boolean().optional(),
		},
	)
	.strict();

const DeferredToolsRecordAttachmentPayload = z
	.object(
		{
			type: z.literal("deferred_tools_record"),
			entries: z.array(ToolDefinitionSchema).optional(),
			toolInputCopies: z
				.array(
					z
						.object(
							{
								id: z.string(),
								copy: z.string().optional(),
							},
						)
						.strict(),
				)
				.optional(),
			nameOnlyAnnouncements: z.array(z.string()).optional(),
		},
	)
	.strict();

const EnvironmentAttachmentPayload = z
	.object(
		{
			type: z.literal("environment"),
			snapshot: z
				.object(
					{
						workingDirectory: z.string().optional(),
						isWorktree: z.boolean().optional(),
						isGitRepo: z.boolean().optional(),
						additionalWorkingDirectories: z.array(z.string()).optional(),
						platform: z.string().optional(),
						shell: z.string().optional(),
						osVersion: z.string().optional(),
						scratchpadDirectory: z.string().optional(),
					},
				)
				.strict()
				.optional(),
			changes: z
				.array(
					z
						.object(
							{
								field: z.string(),
								from: z.string().optional(),
								added: z.array(z.string()).optional(),
								removed: z.array(z.string()).optional(),
							},
						)
						.strict(),
				)
				.optional(),
		},
	)
	.strict();

const ForkBriefingAttachmentPayload = z
	.object(
		{
			type: z.literal("fork_briefing"),
			text: z.string().optional(),
		},
	)
	.strict();

const HookPermissionDecisionAttachmentPayload = z
	.object(
		{
			type: z.literal("hook_permission_decision"),
			decision: z.string().optional(),
			toolUseID: z.string().optional(),
			hookEvent: z.string().optional(),
		},
	)
	.strict();

/**
 * Why the CLI re-announced the instructions or session-context attachment
 * (CLI 2.1.309 `refreshReason`); a closed set the CLI itself parses with an enum.
 */
export const ContextRefreshReasonSchema = z.enum([
	"session_start",
	"compaction",
	"policy_refresh",
	"managed_folder_check",
	"directory_added",
	"settings_sync",
	"account_change",
	"hooks_invalidate",
	"policy_verdict",
	"project_reread",
	"memory_paused",
	"memory_resumed",
	"auto_memory_off",
	"auto_memory_back_on",
]);

const InstructionsAttachmentPayload = z
	.object(
		{
			type: z.literal("instructions"),
			files: z
				.array(
					z
						.object(
							{
								path: z.string(),
								type: z.string().optional(),
								content: z.string().optional(),
							},
						)
						.strict(),
				)
				.optional(),
			changed: z.boolean().optional(),
			reason: ContextRefreshReasonSchema.optional(),
			removed: z.array(z.string()).optional(),
			// Observed true: the attachment rendered beside tool results rather than as its own turn.
			besideToolResults: z.boolean().optional(),
			// Observed true with reason "hooks_invalidate": the instructions were re-sent unchanged in content.
			sendAgain: z.boolean().optional(),
		},
	)
	.strict();

const ModelAttachmentPayload = z
	.object(
		{
			type: z.literal("model"),
			identity: z
				.object(
					{
						modelId: z.string().optional(),
						// Null when the CLI does not recognize the --model id.
						marketingName: z.string().nullable().optional(),
						knowledgeCutoff: z.string().nullable().optional(),
					},
				)
				.strict()
				.optional(),
			text: z.string().optional(),
		},
	)
	.strict();

const OutputStyleAttachmentPayload = z
	.object(
		{
			type: z.literal("output_style"),
			style: z.string().optional(),
			turnReminder: z.string().optional(),
		},
	)
	.strict();

const OutputStyleInstructionsAttachmentPayload = z
	.object(
		{
			type: z.literal("output_style_instructions"),
			style: z
				.object(
					{
						name: z.string().optional(),
						prompt: z.string().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const PromptSnapshotAttachmentPayload = z
	.object(
		{
			type: z.literal("prompt_snapshot"),
			systemPrompt: z.array(z.string()).optional(),
			reminderFold: z.boolean().optional(),
			// Observed true: the snapshot was cut at a message boundary.
			cutAtBoundary: z.boolean().optional(),
			echoWireToolInputs: z.boolean().optional(),
			contextRendering: z.string().optional(),
			tools: z
				.array(
					z
						.object(
							{
								name: z.string(),
								description: z.string().optional(),
								schema: z.record(z.string(), JsonValueSchema).optional(),
								/** The MCP server id, on MCP tools. */
								// Validated-only: an MCP tool's name already carries its server prefix.
								server: z.string().optional(),
							},
						)
						.strict(),
				)
				.optional(),
			cliPrefix: z.string().optional(),
			systemTurns: z.boolean().optional(),
			/** Model id that answers system turns. */
			// Validated-only: the assistant records already name their model.
			systemTurnsAnsweredBy: z.string().optional(),
			toolChangeHeader: z.boolean().optional(),
			inlineTools: z.boolean().optional(),
			keptReminders: z.boolean().optional(),
			/** Tool names the CLI pinned ahead of the rest of the tool list. */
			leadingTools: z.array(z.string()).optional(),
			hostPrompt: z.string().optional(),
		},
	)
	.strict();

const RemoteSessionChangeAttachmentPayload = z
	.object(
		{
			type: z.literal("remote_session_change"),
			url: z.union([z.string(), z.null()]).optional(),
			commit: z.string().optional(),
			pr: z.string().optional(),
			sendUserFileHint: z.boolean().optional(),
			managedCommit: z.boolean().optional(),
			managedPr: z.boolean().optional(),
		},
	)
	.strict();

const SessionContextAttachmentPayload = z
	.object(
		{
			type: z.literal("session_context"),
			context: z
				.object(
					{
						userEmail: z.string().optional(),
						gitStatus: z.string().optional(),
					},
				)
				.strict()
				.optional(),
			changed: z.boolean().optional(),
			reason: ContextRefreshReasonSchema.optional(),
			// Observed true: the attachment rendered beside tool results rather than as its own turn.
			besideToolResults: z.boolean().optional(),
		},
	)
	.strict();

const SkillMentionAttachmentPayload = z
	.object(
		{
			type: z.literal("skill_mention"),
			skillName: z.string().optional(),
		},
	)
	.strict();

// Session-scoped cron tasks carried over into a resumed session.
const SessionCronCarryAttachmentPayload = z
	.object(
		{
			type: z.literal("session_cron_carry"),
			tasks: z.array(
				z
					.object(
						{
							id: z.string(),
							cron: z.string(),
							prompt: z.string(),
							createdAt: z.number(),
							recurring: z.boolean(),
							// Validated-only (decided 2026-11-28): the banner lists cron + prompt; an expiry age adds nothing
							// to read, and upstream renders no session_cron_carry attachment (2026-11-28 bundle).
							maxAgeMs: z.number().optional(),
						},
					)
					.strict(),
			),
			// Ids of carried tasks that ended (e.g. expired) in this session.
			// Opaque short ids of tasks that are no longer in `tasks`, so there is no prompt or cron to show;
			// the banner only counts them when no tasks remain ("Ended 2 scheduled tasks").
			ended: z.array(z.string()).optional(),
		},
	)
	.strict();

const InlinedImagePathsAttachmentPayload = z
	.object(
		{
			type: z.literal("inlined_image_paths"),
			paths: z.array(z.string()),
		},
	)
	.strict();

const CriticalSystemReminderAttachmentPayload = z
	.object(
		{
			type: z.literal("critical_system_reminder"),
			content: z.string().optional(),
			// Reminder-wording flags, observed only true.
			finishedAgents: z.boolean().optional(),
			onlyAsSystemMessage: z.boolean().optional(),
			// The "one of your commands was slow" reminder.
			slowTurn: z.boolean().optional(),
		},
	)
	.strict();

const SilentTurnReminderAttachmentPayload = z
	.object(
		{
			type: z.literal("silent_turn_reminder"),
			text: z.string().optional(),
		},
	)
	.strict();

const ThinkingBlockPositionSchema = z
	.object(
		{
			messageIndex: z.number().optional(),
			blockIndex: z.number().optional(),
		},
	)
	.strict();

const ThinkingDropAttachmentPayload = z
	.object(
		{
			type: z.literal("thinking_drop"),
			requestId: z.string().optional(),
			// Validated-only (decided 2026-12-01): only "drop_block" exists, which the "Thinking dropped" banner already says.
			requestedBehavior: z.literal("drop_block").optional(),
			model: z.string().optional(),
			querySource: z.string().optional(),
			thinkingBlocksSent: z.number().optional(),
			thinkingTurnsSent: z.number().optional(),
			newlyDropped: z
				.object(
					{
						blockCount: z.number().optional(),
						turnCount: z.number().optional(),
						reason: z.string().optional(),
						first: ThinkingBlockPositionSchema.optional(),
						last: ThinkingBlockPositionSchema.optional(),
						reasonCounts: z.record(z.string(), z.number()).optional(),
					},
				)
				.strict()
				.optional(),
			blockHashes: z.array(z.string()).optional(),
			firstReportForThreadInProcess: z.boolean().optional(),
			clientChange: z
				.object(
					{
						kinds: z.string().optional(),
						firstChangedMessageIndex: z.number().optional(),
						baseline: z.string().optional(),
						callNumber: z.number().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const ThinkingStrippedAttachmentPayload = z
	.object(
		{
			type: z.literal("thinking_stripped"),
			scope: z.string().optional(),
		},
	)
	.strict();

// The StructuredOutput tool's result; `data` follows the output schema the caller supplied.
const StructuredOutputAttachmentPayload = z
	.object(
		{
			type: z.literal("structured_output"),
			toolUseID: z.string(),
			data: z.record(z.string(), JsonValueSchema),
		},
	)
	.strict();

export const AttachmentPayloadSchema = z.discriminatedUnion("type", [
	PlanModeAttachmentPayload,
	AutoModeAttachmentPayload,
	AutoModeExitAttachmentPayload,
	PlanFileReferenceAttachmentPayload,
	NestedMemoryAttachmentPayload,
	PlanModeExitAttachmentPayload,
	PlanModeReentryAttachmentPayload,
	HookSuccessAttachmentPayload,
	HookNonBlockingErrorAttachmentPayload,
	HookBlockingErrorAttachmentPayload,
	HookCancelledAttachmentPayload,
	HookSystemMessageAttachmentPayload,
	HookAdditionalContextAttachmentPayload,
	AsyncHookResponseAttachmentPayload,
	DeferredToolsDeltaAttachmentPayload,
	AgentListingDeltaAttachmentPayload,
	WorkflowSizeGuidelineChangeAttachmentPayload,
	McpInstructionsDeltaAttachmentPayload,
	SkillListingAttachmentPayload,
	DynamicSkillAttachmentPayload,
	TaskReminderAttachmentPayload,
	TaskStatusAttachmentPayload,
	GoalStatusAttachmentPayload,
	TodoReminderAttachmentPayload,
	TotalTokensReminderAttachmentPayload,
	TokenUsageAttachmentPayload,
	EditedTextFileAttachmentPayload,
	FileAttachmentPayload,
	AlreadyReadFileAttachmentPayload,
	DirectoryAttachmentPayload,
	CompactFileReferenceAttachmentPayload,
	ReadTruncationNoticeAttachmentPayload,
	DateChangeAttachmentPayload,
	CommandPermissionsAttachmentPayload,
	DiagnosticsAttachmentPayload,
	QueuedCommandAttachmentPayload,
	SelectedLinesInIdeAttachmentPayload,
	OpenedFileInIdeAttachmentPayload,
	CompanionIntroAttachmentPayload,
	InvokedSkillsAttachmentPayload,
	UltrathinkEffortAttachmentPayload,
	MaxTurnsReachedAttachmentPayload,
	WorkflowKeywordRequestAttachmentPayload,
	TeamContextAttachmentPayload,
	BashOutputAudienceNoteAttachmentPayload,
	BatchingReminderSentAttachmentPayload,
	CredentialOrgAttachmentPayload,
	DateAttachmentPayload,
	DeferredToolsRecordAttachmentPayload,
	EnvironmentAttachmentPayload,
	ForkBriefingAttachmentPayload,
	HookPermissionDecisionAttachmentPayload,
	InlinedImagePathsAttachmentPayload,
	InstructionsAttachmentPayload,
	SessionCronCarryAttachmentPayload,
	ModelAttachmentPayload,
	OutputStyleAttachmentPayload,
	OutputStyleInstructionsAttachmentPayload,
	PromptSnapshotAttachmentPayload,
	RemoteSessionChangeAttachmentPayload,
	SessionContextAttachmentPayload,
	SilentTurnReminderAttachmentPayload,
	CriticalSystemReminderAttachmentPayload,
	SkillMentionAttachmentPayload,
	ThinkingDropAttachmentPayload,
	ThinkingStrippedAttachmentPayload,
	StructuredOutputAttachmentPayload,
	AutoModeRulesAttachmentPayload,
	PluginNoteAttachmentPayload,
	ToolOfferRecordAttachmentPayload,
]);

const RenderedAttachmentContentSchema = z
	.object(
		{
			// A string, or text blocks when the attachment rendered as several (e.g. instructions).
			content: z.union([z.string(), z.array(TextBlockSchema)]),
		},
	)
	.strict();

export const RenderedRoleSchema = z.enum(["system", "user"]);

/**
 * Attachment record: uses discriminated union on attachment.type
 * for all the different attachment payloads.
 */
export const AttachmentRecordSchema = z
	.object(
		{
			type: z.literal("attachment"),
			...BaseRecordFields,
			attachment: AttachmentPayloadSchema,
			// The system-reminder text each attachment rendered into the model context.
			rendered: z.array(RenderedAttachmentContentSchema).optional(),
			renderedInHumanTurn: z.array(RenderedAttachmentContentSchema).optional(),
			// Which turn role the rendered text was injected as.
			renderedRole: RenderedRoleSchema.optional(),
			renderedBesideToolResult: z.boolean().optional(),
		},
	)
	.strict();

export const ProgressRecordSchema = z
	.object(
		{
			type: z.literal("progress"),
			...BaseRecordFields,
			data: z.record(z.string(), JsonValueSchema).optional(),
			toolUseID: z.string().optional(),
			parentToolUseID: z.string().optional(),
		},
	)
	.strict();

export const CompactMetadataSchema = z
	.object(
		{
			trigger: z.enum(["auto", "manual"]),
			preTokens: z.number(),
			postTokens: z.number().optional(),
			durationMs: z.number().optional(),
			precomputed: z.boolean().optional(),
			preCompactDiscoveredTools: z.array(z.string()).optional(),
			// Organization UUIDs the session used before compaction.
			preCompactOrganizations: z.array(z.string()).optional(),
			// Whether preCompactOrganizations covers the session from its start.
			preCompactOrganizationsCoverStart: z.boolean().optional(),
			// Observed true; meaning undocumented.
			preCompactNoAgentMessagedLast: z.boolean().optional(),
			preCompactArtifactReadVersions: z
				.array(
					z
						.object(
							{
								slug: z.string(),
								ver: z.string(),
							},
						)
						.strict(),
				)
				.optional(),
			// Per artifact version read before compaction: a content hash of each file, keyed by file path.
			preCompactArtifactPathHashes: z
				.array(
					z
						.object(
							{
								slug: z.string(),
								ver: z.string(),
								files: z.record(z.string(), z.string()),
							},
						)
						.strict(),
				)
				.optional(),
			// Per artifact file read before compaction: the artifact's UUID, the file path and a content hash.
			preCompactFilesSeen: z.array(z.tuple([z.string(), z.string(), z.string()])).optional(),
			cumulativeDroppedTokens: z.number().optional(),
			preservedSegment: z
				.object(
					{
						headUuid: z.string(),
						anchorUuid: z.string(),
						tailUuid: z.string(),
					},
				)
				.strict()
				.optional(),
			preservedMessages: z
				.object(
					{
						anchorUuid: z.string(),
						uuids: z.array(z.string()),
						allUuids: z.array(z.string()),
					},
				)
				.strict()
				.optional(),
			// Validated-only: bookkeeping for a compaction that ran mid-turn; the uuids and the
			// prompt's client platform add nothing the compact boundary row does not already say.
			runningTurnSends: z
				.object(
					{
						uuids: z.array(z.string()),
						openerUuid: z.string(),
						summarisedOnly: z.array(z.string()),
					},
				)
				.strict()
				.optional(),
			runningTurnPrompt: z
				.object(
					{
						clientPlatform: z.string().optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

export const ContextUsageCategoryKindSchema = z.enum(["used", "free", "buffer", "deferred"]);
export const ContextUsageOverLimitKindSchema = z.enum(["hard_limit", "compaction_window"]);

/** Snake_case twin of the CLI's context usage that a `/context` run persists on its `system/local_command` entry. */
export const ContextUsageTwinSchema = z
	.object(
		{
			model: z.string(),
			total_tokens: z.number().int(),
			raw_max_tokens: z.number().int(),
			percentage: z.number(),
			over_limit: z
				.object(
					{
						tokens_over: z.number().int(),
						kind: ContextUsageOverLimitKindSchema,
					},
				)
				.strict()
				.optional(),
			categories: z.array(
				z
					.object(
						{
							name: z.string(),
							tokens: z.number(),
							kind: ContextUsageCategoryKindSchema,
						},
					)
					.strict(),
			),
			mcp_tools: z.array(
				z
					.object(
						{
							name: z.string(),
							server_name: z.string(),
							tokens: z.number(),
						},
					)
					.strict(),
			),
			memory_files: z.array(
				z
					.object(
						{
							path: z.string(),
							type: z.string(),
							tokens: z.number(),
						},
					)
					.strict(),
			),
			agents: z.array(
				z
					.object(
						{
							agent_type: z.string(),
							source: z.string(),
							tokens: z.number(),
						},
					)
					.strict(),
			),
			skills: z
				.array(
					z
						.object(
							{
								name: z.string(),
								source: z.string(),
								plugin_name: z.string().optional(),
								tokens: z.number(),
							},
						)
						.strict(),
				)
				.optional(),
		},
	)
	.strict();

export type ContextUsageTwin = z.infer<typeof ContextUsageTwinSchema>;

/** How the window a context breakdown measures against was settled (the CLI's `ContextWindowSource`). */
export const ContextWindowSourceSchema = z.enum([
	"env",
	"settings",
	"clientdata",
	"experiment",
	"model-default",
	"unknown-model",
	"auto",
]);

export type ContextWindowSource = z.infer<typeof ContextWindowSourceSchema>;

/** The CLI's `ModelUsage`: the four token counts of one API response. */
const ContextApiUsageSchema = z
	.object(
		{
			input_tokens: z.number(),
			output_tokens: z.number(),
			cache_read_input_tokens: z.number(),
			cache_creation_input_tokens: z.number(),
		},
	)
	.strict();

/**
 * The file the `ccb-context-mirror` CLI mod writes after each turn: `$.session.usage({breakdown: "summary"})`'s
 * `context.breakdown` (the SDK's `get_context_usage` shape) less its `gridRows`.
 */
export const ContextMirrorFileSchema = z
	.object(
		{
			sessionId: z.string(),
			fetchedAt: z.string(),
			breakdown: z
				.object(
					{
						categories: z.array(
							z
								.object(
									{
										// A stable key for the category, e.g. "system_prompt" or "mcp_tools_deferred".
										// Validated-only (decided 2026-12-20): the breakdown already classifies categories by `kind`, never by name.
										id: z.string().optional(),
										name: z.string(),
										tokens: z.number(),
										color: z.string(),
										isDeferred: z.boolean(),
										kind: ContextUsageCategoryKindSchema,
									},
								)
								.strict(),
						),
						totalTokens: z.number(),
						maxTokens: z.number(),
						rawMaxTokens: z.number(),
						autocompactSource: ContextWindowSourceSchema,
						percentage: z.number(),
						model: z.string(),
						memoryFiles: z.array(
							z
								.object(
									{
										path: z.string(),
										type: z.string(),
										tokens: z.number(),
									},
								)
								.strict(),
						),
						mcpTools: z.array(
							z
								.object(
									{
										name: z.string(),
										serverName: z.string(),
										tokens: z.number(),
										isLoaded: z.boolean(),
									},
								)
								.strict(),
						),
						agents: z.array(
							z
								.object(
									{
										agentType: z.string(),
										source: z.string(),
										tokens: z.number(),
									},
								)
								.strict(),
						),
						slashCommands: z
							.object(
								{
									totalCommands: z.number(),
									includedCommands: z.number(),
									tokens: z.number(),
								},
							)
							.strict()
							.optional(),
						skills: z
							.object(
								{
									totalSkills: z.number(),
									includedSkills: z.number(),
									tokens: z.number(),
									skillFrontmatter: z.array(
										z
											.object(
												{
													name: z.string(),
													source: z.string(),
													pluginName: z.string().optional(),
													tokens: z.number(),
												},
											)
											.strict(),
									),
								},
							)
							.strict()
							.optional(),
						autoCompactThreshold: z.number().optional(),
						isAutoCompactEnabled: z.boolean(),
						apiUsage: ContextApiUsageSchema.nullable(),
						// The model's display name, e.g. "Opus 5.5".
						// Validated-only (decided 2026-11-28): upstream's context card (2026-11-28 bundle, ce96f5751 /
						// c06cf64bb) reads only categories, mcpTools, memoryFiles, agents, rawMaxTokens and `model`, never
						// modelLabel, isPersistedOffBox or messageBreakdown, so a Messages drill-down would be local-only UI.
						// (messageBreakdown's sum does not match the Messages category row, e.g. 35k vs 19k on 2026-11-28.)
						modelLabel: z.string().optional(),
						isPersistedOffBox: z.boolean().optional(),
						// Message-category token split, with per-tool and per-attachment-type subtotals.
						// Validated-only: see modelLabel above. Revisit if upstream's card grows a Messages drill-down.
						messageBreakdown: z
							.object(
								{
									toolCallTokens: z.number(),
									toolResultTokens: z.number(),
									attachmentTokens: z.number(),
									assistantMessageTokens: z.number(),
									userMessageTokens: z.number(),
									redirectedContextTokens: z.number(),
									unattributedTokens: z.number(),
									toolCallsByType: z.array(
										z
											.object(
												{
													name: z.string(),
													callTokens: z.number(),
													resultTokens: z.number(),
												},
											)
											.strict(),
									),
									attachmentsByType: z.array(
										z
											.object(
												{
													name: z.string(),
													tokens: z.number(),
												},
											)
											.strict(),
									),
								},
							)
							.strict()
							.optional(),
					},
				)
				.strict(),
		},
	)
	.strict();

export type ContextMirrorFile = z.infer<typeof ContextMirrorFileSchema>;

/** `model_refusal_fallback`: whether the fallback retried the refused turn, reverted to the original model, or stuck. */
export const ModelRefusalFallbackDirectionSchema = z.enum(["retry", "revert", "sticky"]);
/** `model_refusal_fallback`: whether the model switch holds for the session or only the refused turn. */
export const ModelRefusalFallbackScopeSchema = z.enum(["session", "local"]);

/**
 * How a UserPromptSubmit hook ended a prompt (CLI 2.1.319 `promptSubmitEnding`, forwarded to SDK streams as
 * `prompt_submit_outcome`). A block's `reason` is the hook's own words, which the prompt-blocked card leads with;
 * a notice-level block or drop is a `message_blocked` notice. A stop and a missing verdict are validated only:
 * the transcript reads those from the record's content.
 */
export const PromptSubmitEndingSchema = z
	.object(
		{
			ending: z.discriminatedUnion("kind", [
				z
					.object(
						{
							kind: z.literal("stopped_by_hook"),
							reason: z.string().optional(),
						},
					)
					.strict(),
				z
					.object(
						{
							kind: z.literal("blocked_by_hook"),
							reason: z.string().optional(),
							// Where the hook came from, e.g. "plugin:<name>" (CLI 2.1.358). Validated only: upstream
							// names it in Cowork's notice, never in a Claude Code transcript.
							hookSource: z.string().optional(),
						},
					)
					.strict(),
				z
					.object(
						{
							kind: z.literal("dropped_by_hook"),
							reason: z.string().optional(),
						},
					)
					.strict(),
				z
					.object(
						{
							kind: z.literal("no_verdict"),
							noVerdictKind: z.string(),
						},
					)
					.strict(),
			]),
			promptKept: z.boolean(),
		},
	)
	.strict();

/**
 * How a blocked or stopped prompt's notice lays out the record's `content`, in UTF-16 code units (CLI 2.1.358).
 * `reasonEnd` and `promptAt` are absent when the notice doesn't quote the prompt; the offsets hold only while
 * `content` is `contentLength` long. `parseHookMessage` splits the content by them; like upstream, it never
 * reads `reasonEnd`.
 */
export const PromptHookNoticeSchema = z
	.object(
		{
			kind: z.string(),
			event: z.string(),
			reasonAt: z.number(),
			reasonEnd: z.number().optional(),
			promptAt: z.number().optional(),
			contentLength: z.number(),
		},
	)
	.strict();

export type PromptHookNotice = z.infer<typeof PromptHookNoticeSchema>;

export const SystemRecordSchema = z
	.object(
		{
			type: z.literal("system"),
			...BaseRecordFields,
			subtype: z.string().optional(),
			durationMs: z.number().optional(),
			content: z.string().optional(),
			level: z.string().optional(),
			isMeta: z.boolean().optional(),
			toolUseID: z.string().optional(),
			sourceToolUseID: z.string().optional(),
			hookCount: z.number().optional(),
			hookInfos: z.array(JsonValueSchema).optional(),
			hookErrors: z.array(JsonValueSchema).optional(),
			failedHookErrorIndexes: z.array(z.number()).optional(),
			hookAdditionalContext: z.array(JsonValueSchema).optional(),
			preventedContinuation: z.boolean().optional(),
			preventContinuation: z.boolean().optional(),
			stopReason: z.string().optional(),
			promptSubmitEnding: PromptSubmitEndingSchema.optional(),
			promptHookNotice: PromptHookNoticeSchema.optional(),
			hasOutput: z.boolean().optional(),
			error: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
			messageCount: z.number().optional(),
			pendingBackgroundAgentCount: z.number().optional(),
			pendingWorkflowCount: z.number().optional(),
			promptId: z.string().optional(),
			permissionMode: z.string().optional(),
			logicalParentUuid: z.string().nullable().optional(),
			cause: z.union([z.string(), z.record(z.string(), JsonValueSchema)]).optional(),
			compactMetadata: CompactMetadataSchema.optional(),
			retryAttempt: z.number().optional(),
			retryInMs: z.number().optional(),
			maxRetries: z.number().optional(),
			source: z.string().optional(),
			commandRun: z
				.object(
					{
						command: z.string(),
						args: z.string().optional(),
					},
				)
				.strict()
				.optional(),
			contextUsage: ContextUsageTwinSchema.optional(),
			url: z.string().optional(),
			taskId: z.string().optional(),
			cron: z.string().optional(),
			prompt: z.string().optional(),
			taskKind: z.string().optional(),
			cronKind: z.string().optional(),
			noOpStreak: z.number().optional(),
			streakStartedAt: z.string().optional(),
			foldedUuids: z.array(z.string()).optional(),
			// `model_refusal_no_fallback`: the API refused the request and no fallback model ran.
			// `model_refusal_fallback`: a refusal moved the session to `fallbackModel`; the refusal
			// fields are null when the switch was a revert rather than a fresh refusal.
			originalModel: z.string().optional(),
			requestId: z.string().nullable().optional(),
			apiRefusalCategory: z.string().nullable().optional(),
			apiRefusalExplanation: z.string().nullable().optional(),
			// Cyber-verification status attached to a refusal; observed only as {type: "inactive"}.
			// Validated-only (decided 2026-12-01): upstream's refusal card turns only {type: "active", tier} or
			// {type: "inactive", reason} into a Cyber Verification Program access line (2026-11-10 bundle), so a bare
			// "inactive" draws nothing there either. .strict() makes a first tier/reason key drift, the cue to revisit.
			apiRefusalCyberVerification: z
				.object(
					{
						type: z.string(),
					},
				)
				.strict()
				.optional(),
			refusedUserMessageUuid: z.string().nullable().optional(),
			trigger: z.literal("refusal").optional(),
			direction: ModelRefusalFallbackDirectionSchema.optional(),
			scope: ModelRefusalFallbackScopeSchema.optional(),
			fallbackModel: z.string().optional(),
			retractedMessageUuids: z.array(z.string()).optional(),
			// `memory_saved`: the memory files extractMemories/autoDream wrote, how many of
			// them are team memories, and the verb ("Improved") autoDream labels them with.
			writtenPaths: z.array(z.string()).optional(),
			teamCount: z.number().optional(),
			verb: z.string().optional(),
			// `model_consent_fallback`: the usage-credit gate switched `originalModel` to
			// `fallbackModel`; `choice` is the user's pick and `persistedAsDefault` whether
			// the switch became the default model rather than this session's only.
			choice: z.string().optional(),
			originalModelName: z.string().optional(),
			persistedAsDefault: z.boolean().optional(),
			// `informational` "Started in the background: …": the background agent it launched.
			launchedAgentId: z.string().optional(),
			// `informational` notice kind, e.g. "compacted_while_away" or "auto_compact_window".
			// Validated-only (decided 2026-12-20): the notice row already draws the record's content text.
			tag: z.string().optional(),
		},
	)
	.strict();

export const AiTitleRecordSchema = z
	.object(
		{
			type: z.literal("ai-title"),
			aiTitle: z.string(),
			sessionId: z.string(),
		},
	)
	.strict();

export const LastPromptRecordSchema = z
	.object(
		{
			type: z.literal("last-prompt"),
			lastPrompt: z.string().optional(),
			/** `null` withdraws a checkpoint (CLI 2.1.316 `J2o`). */
			leafUuid: z.string().nullable().optional(),
			explicit: z.boolean().optional(),
			/** A terminal rewind's anchor checkpoint (CLI 2.1.316 `nF`). */
			rewound: z.boolean().optional(),
			/** The first message the rewind removed. */
			cutUuid: z.string().optional(),
			sessionId: z.string(),
		},
	)
	.strict();

export const QueueOperationRecordSchema = z
	.object(
		{
			type: z.literal("queue-operation"),
			operation: z.string(),
			timestamp: z.string().optional(),
			sessionId: z.string().optional(),
			content: z.string().optional(),
			reason: z.string().optional(),
			commandUuid: z.string().optional(),
			deliveryId: z.string().optional(),
		},
	)
	.strict();

const AgentNameRecordSchema = z
	.object(
		{
			type: z.literal("agent-name"),
			agentName: z.string(),
			sessionId: z.string(),
		},
	)
	.strict();

const AgentSettingRecordSchema = z
	.object(
		{
			type: z.literal("agent-setting"),
			agentSetting: z.string(),
			sessionId: z.string(),
		},
	)
	.strict();

const AgentColorRecordSchema = z
	.object(
		{
			type: z.literal("agent-color"),
			agentColor: z.string(),
			sessionId: z.string(),
		},
	)
	.strict();

const PermissionModeRecordSchema = z
	.object(
		{
			type: z.literal("permission-mode"),
			permissionMode: z.string(),
			sessionId: z.string(),
		},
	)
	.strict();

const WorktreeSessionSchema = z
	.object(
		{
			originalCwd: z.string(),
			preEnterOriginalCwd: z.string().optional(),
			worktreePath: z.string(),
			worktreeName: z.string(),
			worktreeBranch: z.string().optional(),
			sessionId: z.string(),
			originalBranch: z.string().optional(),
			originalHeadCommit: z.string().optional(),
			enteredExisting: z.boolean().optional(),
			hookBased: z.boolean().optional(),
		},
	)
	.strict()
	.superRefine((session, context) =>
	{
		if (session.worktreeBranch === undefined && session.hookBased !== true)
		{
			context.addIssue(
				{
					code: "custom",
					path: ["worktreeBranch"],
					message: "Required for non-hook worktree sessions",
				},
			);
		}
	});

const RelocatedRecordSchema = z
	.object(
		{
			type: z.literal("relocated"),
			sessionId: z.string(),
			relocatedCwd: z.string(),
		},
	)
	.strict();

const WorktreeStateRecordSchema = z
	.object(
		{
			type: z.literal("worktree-state"),
			worktreeSession: z.union([WorktreeSessionSchema, z.null()]).optional(),
			sessionId: z.string().optional(),
		},
	)
	.strict();

export const PrLinkRecordSchema = z
	.object(
		{
			type: z.literal("pr-link"),
			prUrl: z.string(),
			prNumber: z.number(),
			prRepository: z.string(),
			sessionId: z.string(),
			timestamp: z.string().optional(),
		},
	)
	.strict();

const ModeRecordSchema = z
	.object(
		{
			type: z.literal("mode"),
			mode: z.string(),
			sessionId: z.string(),
		},
	)
	.strict();

const AtisLatchRecordSchema = z
	.object(
		{
			type: z.literal("atis-latch"),
			atis: z.string().optional(),
			sessionId: z.string().optional(),
		},
	)
	.strict();

export const BridgeSessionRecordSchema = z
	.object(
		{
			type: z.literal("bridge-session"),
			sessionId: z.string().optional(),
			bridgeSessionId: z.string().optional(),
			lastSequenceNum: z.number().optional(),
			ownerAccountUuid: z.string().optional(),
			ownerOrganizationUuid: z.string().optional(),
			noHistoryBackfill: z.boolean().optional(),
		},
	)
	.strict();

/** Why the CLI suppressed syncing this session's history to a remote bridge. */
export const HistorySuppressionCauseSchema = z.enum([
	"chokepoint_veto",
	"migration",
	"restored_owner_mismatch",
	"fork_inherit",
]);

export const HistorySuppressionRecordSchema = z
	.object(
		{
			type: z.literal("history-suppression"),
			sessionId: z.string(),
			cause: HistorySuppressionCauseSchema,
			vetoedAgainstAccountUuid: z.string().optional(),
			ts: z.string(),
		},
	)
	.strict();

const ModelCostUsageSchema = z
	.object(
		{
			inputTokens: z.number().optional(),
			outputTokens: z.number().optional(),
			thinkingTokens: z.number().optional(),
			cacheReadInputTokens: z.number().optional(),
			cacheCreationInputTokens: z.number().optional(),
			cacheCreationEphemeral5mInputTokens: z.number().optional(),
			cacheCreationEphemeral1hInputTokens: z.number().optional(),
			webSearchRequests: z.number().optional(),
			costUSD: z.number().optional(),
		},
	)
	.strict();

export const CostStateRecordSchema = z
	.object(
		{
			type: z.literal("cost-state"),
			sessionId: z.string().optional(),
			totalCostUSD: z.number().optional(),
			totalAPIDuration: z.number().optional(),
			totalAPIDurationWithoutRetries: z.number().optional(),
			totalToolDuration: z.number().optional(),
			totalLinesAdded: z.number().optional(),
			totalLinesRemoved: z.number().optional(),
			totalDuration: z.number().optional(),
			startTime: z.number().optional(),
			// Keyed by model id, e.g. "claude-opus-5-5[1m]".
			modelUsage: z.record(z.string(), ModelCostUsageSchema).optional(),
			hasUnknownModelCost: z.boolean().optional(),
			modelCallCostUSD: z.number().optional(),
		},
	)
	.strict();

const FrameLinkRecordSchema = z
	.object(
		{
			type: z.literal("frame-link"),
			sessionId: z.string().optional(),
			path: z.string().optional(),
			frameUrl: z.string().optional(),
			title: z.string().optional(),
			artifactCount: z.number().optional(),
			timestamp: z.string().optional(),
		},
	)
	.strict();

// Points at the per-session folder holding the session's development mods.
const DevModsRecordSchema = z
	.object(
		{
			type: z.literal("dev-mods"),
			folder: z.string(),
			sessionId: z.string(),
		},
	)
	.strict();

// Records the account and organization that own a session.
const SessionOwnerRecordSchema = z
	.object(
		{
			type: z.literal("session-owner"),
			accountUuid: z.string(),
			organizationUuid: z.string(),
			// How the owner was established; observed only as "login".
			// Validated-only (decided 2026-12-01): one value tells no sessions apart, so sessionOwner keeps only the account and org.
			via: z.string().optional(),
			sessionId: z.string(),
		},
	)
	.strict();

// Points a session at the session it was continued in.
const ContinuedInRecordSchema = z
	.object(
		{
			type: z.literal("continued-in"),
			timestamp: z.string(),
			sessionId: z.string(),
			continuedInSessionId: z.string(),
		},
	)
	.strict();

// Names the sessions this one was derived from, and how (e.g. "compact", "resume").
const DerivedFromRecordSchema = z
	.object(
		{
			type: z.literal("derived-from"),
			v: z.number(),
			sessionId: z.string(),
			sessions: z.array(
				z
					.object(
						{
							type: z.string(),
							// `null` when the source session is unknown (observed with type "unknown", via "launch").
							id: z.string().nullable(),
							via: z.string(),
							// Observed on via "subprocess": equals the record's own `sessionId` (the session `id` started).
							// Validated-only (decided 2026-11-28): it restates `sessionId`, so the banner's link to `id` says it all.
							started: z.string().optional(),
						},
					)
					.strict(),
			),
		},
	)
	.strict();

// Data-flow ledger: what each API response, tool call or event touched.
// Validated-only by decision (2026-11-21): no debug view. Every entry restates a tool call, MCP server or
// response the transcript already renders (tool_use_id and response_id point back at them), so a view would
// duplicate the session page without adding facts; revisit if entries start carrying data the transcript lacks.
const DataFlowEntrySchema = z
	.object(
		{
			response_id: z.string().optional(),
			listed: z.array(z.string()).optional(),
			mark_sent_by: z.string().optional(),
			event_id: z.string().optional(),
			// Which plugin raised the event, e.g. "third_party" or "unknown" on PluginHookText/ModLoaded entries.
			// Validated-only like the rest of the ledger (2026-11-24): only a coarse bucket, never a plugin's identity.
			plugin_id: z.string().optional(),
			tool_name: z.string().optional(),
			tool_use_id: z.string().optional(),
			mcp_tool_name: z.string().optional(),
			no_message: z.boolean().optional(),
			no_content: z.boolean().optional(),
			no_edge: z.boolean().optional(),
			// Seen on WebFetch entries as numeric triples, e.g. [[1, 0, 1]]. Validated-only like the rest of the ledger.
			web: z.array(z.array(z.number())).optional(),
			server: z
				.object(
					{
						type: z.string(),
						id: z.string().optional(),
						transport: z.string().optional(),
						plugin_id_hash: z.string().optional(),
						// The plugin that supplies the MCP server, e.g. "playwright@claude-plugins-official".
						// Validated-only like the rest of the ledger (decided 2026-11-28).
						plugin_id: z.string().optional(),
						// Observed only as null so far, on claude_ai_connector servers.
						directory_id: z.union([z.string(), z.null()]).optional(),
					},
				)
				.strict()
				.optional(),
			touched: z
				.object(
					{
						kind: z.string(),
						id: z.union([z.string(), z.null()]),
						action: z.string(),
					},
				)
				.strict()
				.optional(),
			source: z
				.object(
					{
						type: z.string(),
						id: z.union([z.string(), z.null()]),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

const DataFlowRecordsRecordSchema = z
	.object(
		{
			type: z.literal("data-flow-records"),
			v: z.number(),
			sessionId: z.string(),
			agentId: z.string().optional(),
			records: z.array(DataFlowEntrySchema),
			snapshot: z.boolean().optional(),
			// An incremental ledger update: the entry appended and the running entry count.
			delta: z
				.object(
					{
						after: DataFlowEntrySchema,
						total: z.number(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

// Marks a session whose data-flow ledger is incomplete.
const DataFlowIncompleteRecordSchema = z
	.object(
		{
			type: z.literal("data-flow-incomplete"),
			v: z.number(),
			sessionId: z.string(),
			agentId: z.string().optional(),
			codes: z.array(z.number()).optional(),
		},
	)
	.strict();

// Names the tools a session has used so far.
const ToolsUsedRecordSchema = z
	.object(
		{
			type: z.literal("tools-used"),
			tools: z.array(z.string()),
			sessionId: z.string(),
		},
	)
	.strict();

// ---------------------------------------------------------------------------
// API request log (CLI 2.1.300+)
//
// Each Messages API call is logged as an `api-request` record. Its system
// prompt and tool list live in an `api-request-shape` record keyed by
// `shapeHash`; its messages live in content-addressed `api-request-blob`
// records. An assistant record's `requestRef` names the `api-request` that
// produced it.
// ---------------------------------------------------------------------------

export const ApiRequestShapeRecordSchema = z
	.object(
		{
			type: z.literal("api-request-shape"),
			sessionId: z.string(),
			// Set on records in a subagent transcript: that subagent's id.
			agentId: z.string().optional(),
			timestamp: z.string(),
			version: z.string(),
			shapeHash: z.string(),
			shape: z
				.object(
					{
						system: z.array(TextBlockSchema),
						tools: z.array(
							z.union([
								ToolDefinitionSchema,
								// Server tools, e.g. {type: "advisor_20260301", name: "advisor"}.
								z
									.object(
										{
											type: z.string(),
											name: z.string(),
											model: z.string(),
											defer_loading: z.boolean().optional(),
										},
									)
									.strict(),
							]),
						),
					},
				)
				.strict(),
		},
	)
	.strict();

// A tool added mid-conversation: either its full definition, or just its name
// when the definition was already sent.
const ToolReferenceSchema = z
	.object(
		{
			type: z.literal("tool_reference"),
			name: z.string(),
		},
	)
	.strict();

export const ToolAdditionToolSchema = z.discriminatedUnion("type", [
	z
		.object(
			{
				type: z.literal("tool_definition"),
				definition: ToolDefinitionSchema,
			},
		)
		.strict(),
	ToolReferenceSchema,
]);

const ToolAdditionBlockSchema = z
	.object(
		{
			type: z.literal("tool_addition"),
			tool: ToolAdditionToolSchema,
		},
	)
	.strict();

// A tool removed mid-conversation, named by reference.
const ToolRemovalBlockSchema = z
	.object(
		{
			type: z.literal("tool_removal"),
			tool: ToolReferenceSchema,
		},
	)
	.strict();

export const ApiRequestBlobRoleSchema = z.enum(["user", "assistant", "system"]);

export const ApiRequestBlobContentBlockSchema = z.discriminatedUnion("type", [
	TextBlockSchema,
	ThinkingBlockSchema,
	ToolUseBlockSchema,
	ToolResultBlockSchema,
	ImageBlockSchema,
	ToolAdditionBlockSchema,
	ToolRemovalBlockSchema,
]);

export const ApiRequestBlobRecordSchema = z
	.object(
		{
			type: z.literal("api-request-blob"),
			sessionId: z.string(),
			// Set on records in a subagent transcript: that subagent's id.
			agentId: z.string().optional(),
			hash: z.string(),
			message: z
				.object(
					{
						role: ApiRequestBlobRoleSchema,
						content: z.union([z.string(), z.array(ApiRequestBlobContentBlockSchema)]),
						output_config: z
							.object(
								{
									effort: z.string(),
								},
							)
							.strict()
							.optional(),
						clear_at: z.literal("next_user_message").optional(),
					},
				)
				.strict(),
		},
	)
	.strict();

/** How the current account holds an artifact the session touched; only the owner's view is observed so far. */
export const ClassifierArtifactShareModeSchema = z.enum(["owner"]);
/** The current account's role on that artifact. */
export const ClassifierArtifactShareRoleSchema = z.enum(["owner"]);
/** The environment an artifact was published to. */
export const ClassifierArtifactPublishEnvSchema = z.enum(["prod"]);
/** Why the classifier trusts an artifact without probing its share state. */
export const ClassifierArtifactAttestationSchema = z.enum(["first_party_type"]);

/** The classifier's cached share/permission probe for one artifact, keyed by artifact id in `artifacts.by_slug`. */
const ClassifierArtifactSchema = z
	.object(
		{
			// Set on an artifact trusted without a share probe; `share` is then absent.
			attested: ClassifierArtifactAttestationSchema.optional(),
			// Absent on an attested artifact.
			share: z
				.object(
					{
						mode: ClassifierArtifactShareModeSchema,
						// Whether the artifact is currently shared live with other viewers.
						is_shared_live: z.boolean(),
						// Absent on a share recorded at publish time without a probe.
						role: ClassifierArtifactShareRoleSchema.optional(),
						// Set when the share probe was attempted but failed; only `true` is observed.
						probe_failed: z.literal(true).optional(),
						// Whether the share state was actually fetched, and against the current account.
						probed: z.boolean(),
						probe_current_account: z.boolean(),
						// Whether the artifact is locked to its Artifact type.
						type_lock: z.boolean().optional(),
						// Published paths open for live editing.
						live_paths: z.array(z.string()),
						// Runtime capabilities the page declares.
						// Absent after a failed share probe.
						capabilities: ArtifactCapabilitiesSchema.optional(),
						// Whether a capability grant was seen for this artifact in the session.
						grant_observed: z.boolean(),
					},
				)
				.strict()
				.optional(),
			// Set when the session published this artifact.
			published_env: ClassifierArtifactPublishEnvSchema.optional(),
		},
	)
	.strict();

const ClassifierRuleSchema = z
	.object(
		{
			rule: z.string(),
			source: z.string(),
			pattern: z.string().optional(),
			root: z.union([z.string(), z.null()]).optional(),
		},
	)
	.strict();

// What the dangerous-tool-use safeguard's classifier is told about the session.
// The z.never() arrays and empty objects have only ever been observed empty.
const DangerousToolUseClassifierContextSchema = z
	.object(
		{
			v: z.number(),
			permission_mode: z.string(),
			platform: z.string(),
			live_cwd: z.string(),
			home_dir: z.string(),
			// Keyed by settings source, e.g. "userSettings".
			rule_roots: z.record(z.string(), z.string()),
			trusted_directories: z
				.object(
					{
						primary: z
							.object(
								{
									path: z.string(),
									resolved: z.array(z.string()),
								},
							)
							.strict(),
						additional: z.array(
							z
								.object(
									{
										path: z.string(),
										resolved: z.array(z.string()),
										source: z.literal("session"),
									},
								)
								.strict(),
						),
						network: z.array(z.never()),
						block_reads_outside_working_directories: z.boolean(),
					},
				)
				.strict(),
			rules: z
				.object(
					{
						allow: z.array(ClassifierRuleSchema),
						deny: z.array(ClassifierRuleSchema),
						ask: z.array(ClassifierRuleSchema),
					},
				)
				.strict(),
			auto_mode: z
				.object(
					{
						// Permission-rule strings; "$defaults" stands in for the built-in list.
						allow: z.array(z.string()),
						soft_deny: z.array(z.string()),
						hard_deny: z.array(z.string()),
						environment: z.array(z.string()),
					},
				)
				.strict(),
			artifact_consent_holdback: z.boolean(),
			case_insensitive_paths: z.boolean(),
			restricted: z.boolean(),
			is_remote_mode: z.boolean(),
			classify_all_shell: z.boolean(),
			user_identity: z.string(),
			dropped: z
				.object(
					{
						allow: z.number(),
					},
				)
				.strict(),
			git_state: ClassifierGitStateSchema,
			artifacts: z
				.object(
					{
						by_slug: z.record(z.string(), ClassifierArtifactSchema),
						// Keyed by local file path; maps each published file to its artifact id.
						by_path: z.record(
							z.string(),
							z
								.object(
									{
										slug: z.string(),
									},
								)
								.strict(),
						),
						// The session's most recent publish.
						last_publish: z
							.object(
								{
									slug: z.string(),
									env: ClassifierArtifactPublishEnvSchema,
								},
							)
							.strict()
							.optional(),
						live_docs: z.array(z.never()),
						room_armed: z.array(z.never()),
						type_reads: z.object({}).strict(),
						session: z
							.object(
								{
									frame_env: z.string(),
									viewer_origin: z.string(),
									short_links: z.boolean(),
									ant_build: z.boolean(),
									comments_in_schema: z.boolean(),
									handlers: z.boolean(),
									room_client: z.boolean(),
									eval_stub: z.boolean(),
									scratchpad_dir: z.string(),
									tool_results_dir: z.string(),
									toolset: z.boolean(),
									live_edit: z.boolean(),
									live_doc_stream: z.boolean(),
									live_paths_schema: z.boolean(),
									copy_from: z.boolean(),
									db_str_replace: z.boolean(),
									types_on: z.boolean(),
									five_class_asks: z.boolean(),
									watch_rail: z.string(),
									auto_react: z.boolean(),
								},
							)
							.strict(),
					},
				)
				.strict()
				.optional(),
			// Ids of system reminders injected into the transcript, and who sent each.
			system_reminders: z
				.array(
					z
						.object(
							{
								id: z.string(),
								provenance: z.string(),
							},
						)
						.strict(),
				)
				.optional(),
			prior_turn_context: z
				.array(
					z
						.object(
							{
								tool_use_ids: z.array(z.string()),
								context: ClassifierTurnContextSchema,
							},
						)
						.strict(),
				)
				.optional(),
		},
	)
	.strict();

/** `thread` on an `api-request` record: whether it starts a server-side thread or continues one from a prior response. */
export const ApiRequestThreadSchema = z.union([
	z
		.object(
			{
				type: z.literal("create"),
			},
		)
		.strict(),
	z
		.object(
			{
				type: z.literal("continue"),
				previous_message_id: z.string(),
			},
		)
		.strict(),
]);

export const ApiRequestRecordSchema = z
	.object(
		{
			type: z.literal("api-request"),
			sessionId: z.string(),
			// Set on records in a subagent transcript: that subagent's id.
			agentId: z.string().optional(),
			id: z.string(),
			timestamp: z.string(),
			version: z.string(),
			querySource: z.string(),
			shapeHash: z.string(),
			// `id` of the earlier `api-request` whose first `keep` messages this one reuses.
			base: z.string().optional(),
			params: z
				.object(
					{
						model: z.string(),
						betas: z.array(z.string()),
						max_tokens: z.number(),
						thinking: z
							.object(
								{
									type: z.string(),
									display: z.string(),
									// Validated-only like the rest of the API request log (decided 2026-12-01).
									block_binding: z
										.object(
											{
												prefix_mismatch_behavior: z.literal("drop_block"),
											},
										)
										.strict()
										.optional(),
								},
							)
							.strict(),
						context_management: z
							.object(
								{
									edits: z.array(
										z
											.object(
												{
													type: z.string(),
													keep: z.string(),
												},
											)
											.strict(),
									),
								},
							)
							.strict()
							.optional(),
						safeguards: z
							.array(
								z
									.object(
										{
											type: z.literal("dangerous_tool_use"),
											classifier_context: DangerousToolUseClassifierContextSchema,
										},
									)
									.strict(),
							)
							.optional(),
						output_config: z
							.object(
								{
									effort: z.string(),
								},
							)
							.strict(),
					},
				)
				.strict(),
			keep: z.number(),
			// Message hashes appended after the kept `base` prefix.
			tail: z.array(z.string()),
			cacheControl: z.array(
				z
					.object(
						{
							// JSON path into the request body, e.g. ["messages", 31, "content", 0].
							path: z.array(z.union([z.string(), z.number()])),
							value: z
								.object(
									{
										type: z.literal("ephemeral"),
										ttl: z.string().optional(),
										scope: z.string().optional(),
									},
								)
								.strict(),
						},
					)
					.strict(),
			),
			requestDigest: z.string(),
			// Validated-only like the rest of the API request log (decided 2026-11-28).
			thread: ApiRequestThreadSchema.optional(),
			echoWireToolInputs: z.boolean().optional(),
			// A hash identifying the account the request was sent as.
			// Validated-only (decided 2026-12-20) like the rest of the API request log (2026-11-28); a bare hash names no one.
			account: z.string().optional(),
		},
	)
	.strict();

// Which provider and credential the session's API requests went through ("unrecorded" when the CLI did not record it).
// Validated-only (decided 2026-12-20) like the rest of the API request log (2026-11-28).
const ApiRequestRouteRecordSchema = z
	.object(
		{
			type: z.literal("api-request-route"),
			provider: z.string(),
			credential: z.string(),
			sessionId: z.string(),
		},
	)
	.strict();

// Written when a tool call starts running, before its result: the call, the prompt it belongs to, and the last row before it.
// Validated-only (decided 2026-12-20): the assistant record's tool_use already draws the call as running until its result lands.
const CallStartedRecordSchema = z
	.object(
		{
			type: z.literal("call-started"),
			sessionId: z.string(),
			timestamp: z.string(),
			toolUseId: z.string(),
			name: z.string(),
			input: z.record(z.string(), JsonValueSchema),
			promptUuid: z.string(),
			lastRowUuid: z.string(),
		},
	)
	.strict();

// `artifacts` is keyed by artifact URL.
const ArtifactCommentMonitorRecordSchema = z
	.object(
		{
			type: z.literal("artifact-comment-monitor"),
			v: z.number().optional(),
			sessionId: z.string().optional(),
			artifacts: z
				.record(
					z.string(),
					z
						.object(
							{
								state: z.string().optional(),
								writtenAtMs: z.number().optional(),
								title: z.string().optional(),
								// The artifact could not be found: a hash of the account that looked, and when (epoch ms).
								notFoundFor: z.string().optional(),
								notFoundAtMs: z.number().optional(),
							},
						)
						.strict(),
				)
				.optional(),
		},
	)
	.strict();

const ArtifactAutoreactLedgerRecordSchema = z
	.object(
		{
			type: z.literal("artifact-autoreact-ledger"),
			v: z.number().optional(),
			sessionId: z.string().optional(),
			accountUuid: z.string().optional(),
			artifacts: z
				.record(
					z.string(),
					z
						.object(
							{
								savedAt: z.number().optional(),
								stampHighWater: z.union([z.string(), z.null()]).optional(),
								everBaselined: z.boolean().optional(),
								everHadThreads: z.boolean().optional(),
								turnTimestamps: z.array(JsonValueSchema).optional(),
								threads: z.array(JsonValueSchema).optional(),
								interrupted: z.boolean().optional(),
							},
						)
						.strict(),
				)
				.optional(),
		},
	)
	.strict();

/**
 * Discriminated union of all known JSONL record types.
 * Unknown record types are hard errors -- they mean we need a new schema branch.
 */
export const JsonlRecordSchema = z.discriminatedUnion("type", [
	UserRecordSchema,
	AssistantRecordSchema,
	CustomTitleRecordSchema,
	FileHistorySnapshotSchema,
	FileHistoryDeltaRecordSchema,
	ForkContextRefRecordSchema,
	AttachmentRecordSchema,
	ProgressRecordSchema,
	SystemRecordSchema,
	AiTitleRecordSchema,
	LastPromptRecordSchema,
	QueueOperationRecordSchema,
	AgentNameRecordSchema,
	AgentSettingRecordSchema,
	AgentColorRecordSchema,
	PermissionModeRecordSchema,
	WorktreeStateRecordSchema,
	RelocatedRecordSchema,
	PrLinkRecordSchema,
	ModeRecordSchema,
	AtisLatchRecordSchema,
	BridgeSessionRecordSchema,
	HistorySuppressionRecordSchema,
	CostStateRecordSchema,
	FrameLinkRecordSchema,
	ArtifactCommentMonitorRecordSchema,
	ArtifactAutoreactLedgerRecordSchema,
	DevModsRecordSchema,
	ToolsUsedRecordSchema,
	SessionOwnerRecordSchema,
	ContinuedInRecordSchema,
	DerivedFromRecordSchema,
	DataFlowRecordsRecordSchema,
	DataFlowIncompleteRecordSchema,
	ApiRequestRecordSchema,
	ApiRequestBlobRecordSchema,
	ApiRequestShapeRecordSchema,
	ApiRequestRouteRecordSchema,
	CallStartedRecordSchema,
]);

// ---------------------------------------------------------------------------
// Task Files (~/.claude/tasks/{project}/{id}.json)
// ---------------------------------------------------------------------------

export const TaskStatusSchema = z.enum(["pending", "in_progress", "completed"]);

export const TaskFileSchema = z
	.object(
		{
			id: z.string(),
			subject: z.string(),
			description: z.string(),
			status: TaskStatusSchema,
			blocks: z.array(z.string()),
			blockedBy: z.array(z.string()),
			activeForm: z.string().optional(),
			owner: z.string().optional(),
			metadata: z.record(z.string(), JsonValueSchema).optional(),
		},
	)
	.strict();

// ---------------------------------------------------------------------------
// Live session registry (~/.claude/sessions/<pid>.json)
//
// The CLI keeps one file per running process and rewrites it on every status
// change. The directory also holds `<pid>.<hash>.key` secrets, which nothing
// here may read. `status` is the field we branch on, so it is an enum; the
// descriptive fields stay plain strings because no code switches on them.
// ---------------------------------------------------------------------------

/** `shell`: the user is running a `!` shell command in the session. */
export const SessionRegistryStatusSchema = z.enum(["idle", "busy", "waiting", "shell"]);

export const SessionRegistryFileSchema = z
	.object(
		{
			pid: z.number().int().positive(),
			sessionId: z.string(),
			cwd: z.string(),
			startedAt: z.number(),
			/** The process start time as `ps -o lstart` prints it in UTC. */
			procStart: z.string(),
			version: z.string(),
			peerProtocol: z.number().optional(),
			peerFeatures: z.array(z.string()).optional(),
			kind: z.string(),
			entrypoint: z.string(),
			/** The desktop app's id for the session hosting this CLI, e.g. "local_<uuid>". */
			// Validated-only: an opaque desktop-app id with nothing in this app to link it to.
			hostSessionId: z.string().optional(),
			pidDomain: z.string().optional(),
			/** Set when the session runs as a background job: that job's id. */
			jobId: z.string().optional(),
			messagingSocketPath: z.string().optional(),
			name: z.string().optional(),
			nameSource: z.string().optional(),
			nameSince: z.number().optional(),
			/** Epoch ms the process started hosting its current session id. Validated-only (decided 2026-12-20): no registry reader needs it. */
			sessionSince: z.number().optional(),
			/** Earlier names, each with `until`, the epoch ms it was replaced, and the session id that held it then. */
			formerNames: z
				.array(
					z
						.object(
							{
								name: z.string(),
								until: z.number(),
								sessionId: z.string().optional(),
							},
						)
						.strict(),
				)
				.optional(),
			/** Absent from the first write a starting CLI makes; its first status update adds it with both timestamps. */
			status: SessionRegistryStatusSchema.optional(),
			/** Why a `waiting` session waits, e.g. "input needed". */
			waitingFor: z.string().optional(),
			updatedAt: z.number().optional(),
			statusUpdatedAt: z.number().optional(),
			/** `null` once the Remote Control bridge is torn down. */
			bridgeSessionId: z.string().nullable().optional(),
			/** `null` until the session has answered whether it asks for converted skills. */
			asksForConvertedSkills: z.boolean().nullable().optional(),
			/** Epoch ms the user last submitted a prompt in the session. Validated-only (decided 2026-12-24): upstream orders and dates sessions by their last event, not their last prompt. */
			promptedAt: z.number().optional(),
		},
	)
	.strict();

// ---------------------------------------------------------------------------
// Claude Code Settings (~/.claude/settings.json, settings.local.json)
// ---------------------------------------------------------------------------

const HookCommonFields =
{
	if: z.string().optional(),
	timeout: z.number().optional(),
	statusMessage: z.string().optional(),
	once: z.boolean().optional(),
};

const HookEntrySchema = z.discriminatedUnion("type", [
	z
		.object(
			{
				type: z.literal("command"),
				command: z.string(),
				args: z.array(z.string()).optional(),
				async: z.boolean().optional(),
				asyncRewake: z.boolean().optional(),
				shell: z.enum(["bash", "powershell"]).optional(),
				...HookCommonFields,
			},
		)
		.strict(),
	z
		.object(
			{
				type: z.literal("http"),
				url: z.string(),
				headers: z.record(z.string(), z.string()).optional(),
				allowedEnvVars: z.array(z.string()).optional(),
				...HookCommonFields,
			},
		)
		.strict(),
]);

const HookMatcherSchema = z
	.object(
		{
			matcher: z.string().optional(),
			hooks: z.array(HookEntrySchema),
		},
	)
	.strict();

const HooksSchema = z.record(z.string(), z.array(HookMatcherSchema));

/** A plugin's hooks/hooks.json: the settings.json `hooks` map plus a description. */
export const PluginHooksFileSchema = z
	.object(
		{
			description: z.string().optional(),
			hooks: HooksSchema,
		},
	)
	.strict();

const PermissionsSchema = z
	.object(
		{
			allow: z.array(z.string()).optional(),
			deny: z.array(z.string()).optional(),
			ask: z.array(z.string()).optional(),
			defaultMode: z.string().optional(),
			additionalDirectories: z.array(z.string()).optional(),
			disableBypassPermissionsMode: z.string().optional(),
			/** `"disable"` turns off Auto mode, and with it the CLI's Auto fallback. */
			disableAutoMode: z.string().optional(),
		},
	)
	.strict();

const StatusLineSchema = z
	.object(
		{
			type: z.string().optional(),
			command: z.string().optional(),
			padding: z.number().optional(),
			refreshInterval: z.number().min(1).optional(),
			hideVimModeIndicator: z.boolean().optional(),
		},
	)
	.strict();

const MarketplaceSourceSchema = z
	.object(
		{
			source: z.string(),
			repo: z.string().optional(),
			path: z.string().optional(),
			url: z.string().optional(),
		},
	)
	.strict();

const MarketplaceEntrySchema = z
	.object(
		{
			source: MarketplaceSourceSchema,
			autoUpdate: z.boolean().optional(),
			url: z.string().optional(),
		},
	)
	.strict();

const SandboxSchema = z
	.object(
		{
			enabled: z.boolean().optional(),
			autoAllowBashIfSandboxed: z.boolean().optional(),
			allowUnsandboxedCommands: z.boolean().optional(),
			excludedCommands: z.array(z.string()).optional(),
		},
	)
	.strict();

const RemoteSchema = z
	.object(
		{
			defaultEnvironmentId: z.string().optional(),
		},
	)
	.strict();

const WorktreeSettingsSchema = z
	.object(
		{
			baseRef: z.string().optional(),
			bgIsolation: z.string().optional(),
		},
	)
	.strict();

export {SkillOverrideValueSchema} from "./skill-override-value";

/** How long an AskUserQuestion prompt waits for an answer. */
export const AskUserQuestionTimeoutSchema = z.enum(["60s", "5m", "10m", "never"]);

export const ClaudeSettingsSchema = z
	.object(
		{
			$schema: z.string().optional(),
			model: z.string().optional(),
			/** The CLI's model allowlist; a malformed value is dropped rather than losing the rest of the file. */
			availableModels: z.array(z.string()).optional().catch(undefined),
			theme: z.string().optional(),
			tui: z.string().optional(),
			verbose: z.boolean().optional(),
			includeCoAuthoredBy: z.boolean().optional(),
			includeGitInstructions: z.boolean().optional(),
			alwaysThinkingEnabled: z.boolean().optional(),
			autoCompactEnabled: z.boolean().optional(),
			voiceEnabled: z.boolean().optional(),
			cleanupPeriodDays: z.number().optional(),
			fileCheckpointingEnabled: z.boolean().optional(),
			autoUpdatesChannel: z.string().optional(),
			enableAllProjectMcpServers: z.boolean().optional(),
			enabledMcpjsonServers: z.array(z.string()).optional(),
			skipDangerousModePermissionPrompt: z.boolean().optional(),
			skipAutoPermissionPrompt: z.boolean().optional(),
			/** The CLI also reads `"disable"` here, as well as under `permissions`. */
			disableAutoMode: z.string().optional(),
			skipWorkflowUsageWarning: z.boolean().optional(),
			enableWorkflows: z.boolean().optional(),
			disableWorkflows: z.boolean().optional(),
			teammateMode: z.string().optional(),
			askUserQuestionTimeout: AskUserQuestionTimeoutSchema.optional(),
			preferredNotifChannel: z.string().optional(),
			outputStyle: z.string().optional(),
			spinnerTipsEnabled: z.boolean().optional(),
			skillOverrides: z.record(z.string(), SkillOverrideValueSchema).optional(),
			effortLevel: z.string().optional(),
			env: z.record(z.string(), z.string()).optional(),
			permissions: PermissionsSchema.optional(),
			hooks: HooksSchema.optional(),
			statusLine: StatusLineSchema.optional(),
			sandbox: SandboxSchema.optional(),
			remote: RemoteSchema.optional(),
			worktree: WorktreeSettingsSchema.optional(),
			additionalDirectories: z.array(z.string()).optional(),
			enabledPlugins: z.record(z.string(), z.boolean()).optional(),
			/** Per-plugin user options, keyed by plugin id; option names and values belong to each plugin. */
			// Validated-only beyond the settings page's read-only "Other" summary (decided 2026-12-01): the options
			// are each plugin's own, with no labels or meaning this app could render.
			pluginConfigs: z
				.record(
					z.string(),
					z
						.object(
							{
								options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
							},
						)
						.strict(),
				)
				.optional(),
			extraKnownMarketplaces: z.record(z.string(), MarketplaceEntrySchema).optional(),
			spinnerVerbs: z
				.object(
					{
						mode: z.string().optional(),
						verbs: z.array(z.string()).optional(),
					},
				)
				.strict()
				.optional(),
			attribution: z
				.object(
					{
						sessionUrl: z.boolean().optional(),
					},
				)
				.strict()
				.optional(),
			remoteControlAtStartup: z.boolean().optional(),
			agentPushNotifEnabled: z.boolean().optional(),
			switchModelsOnFlag: z.boolean().optional(),
			fastMode: z.boolean().optional(),
			/** Fast mode does not persist across sessions: each one starts off. */
			fastModePerSessionOptIn: z.boolean().optional(),
			/** The CLI's `/advisor` choice, an alias or model id; unset leaves the CLI's default. */
			advisorModel: z.string().optional(),
			autoMode: z
				.object(
					{
						// Permission-rule strings; "$defaults" stands in for the built-in list.
						allow: z.array(z.string()).optional(),
						soft_deny: z.array(z.string()).optional(),
						environment: z.array(z.string()).optional(),
					},
				)
				.strict()
				.optional(),
		},
	)
	.strict();

// ---------------------------------------------------------------------------
// MCP Configuration (~/.claude/mcp.json, .mcp.json)
// ---------------------------------------------------------------------------

const McpServerEntrySchema = z
	.object(
		{
			type: z.string().optional(),
			command: z.string().optional(),
			args: z.array(z.string()).optional(),
			env: z.record(z.string(), z.string()).optional(),
			cwd: z.string().optional(),
			url: z.string().optional(),
			headers: z.record(z.string(), z.string()).optional(),
			timeout: z.number().optional(),
			tool_timeout_sec: z.number().optional(),
		},
	)
	.strict();

export const McpServersSchema = z.record(z.string(), McpServerEntrySchema);

export const McpConfigSchema = z
	.object(
		{
			mcpServers: McpServersSchema,
		},
	)
	.strict();

/**
 * ~/.claude/mcp-needs-auth-cache.json: the CLI's record of MCP servers that
 * last failed for want of (re)authentication, keyed by server name
 * (`plugin:<plugin>:<server>` for plugin servers). `id` is set on claude.ai connectors.
 */
export const McpNeedsAuthCacheSchema = z.record(
	z.string(),
	z.strictObject(
		{
			timestamp: z.number(),
			id: z.string().optional(),
		},
	),
);

// ~/.claude.json holds hundreds of unrelated, churning keys. Callers pick the
// MCP-related keys out first, then parse that projection strictly.
export const ClaudeJsonMcpSchema = z
	.object(
		{
			mcpServers: McpServersSchema.optional(),
		},
	)
	.strict();

export const ClaudeJsonProjectMcpSchema = z
	.object(
		{
			mcpServers: McpServersSchema.optional(),
			disabledMcpServers: z.array(z.string()).optional(),
			enabledMcpjsonServers: z.array(z.string()).optional(),
			disabledMcpjsonServers: z.array(z.string()).optional(),
		},
	)
	.strict();

// ---------------------------------------------------------------------------
// Installed plugins (~/.claude/plugins/installed_plugins.json)
// ---------------------------------------------------------------------------

export const PluginInstallScopeSchema = z.enum(["user", "project", "local"]);

export const PluginInstallSchema = z.strictObject(
	{
		scope: PluginInstallScopeSchema,
		installPath: z.string(),
		version: z.string(),
		installedAt: z.string(),
		lastUpdated: z.string(),
		gitCommitSha: z.string().optional(),
		projectPath: z.string().optional(),
		entryDeclarations: z
			.strictObject(
				{
					strict: z.boolean(),
					relativeSource: z.string(),
				},
			)
			.optional(),
	},
);

/** Keyed `<name>@<marketplace>`. */
export const InstalledPluginsSchema = z.strictObject(
	{
		version: z.number(),
		plugins: z.record(z.string(), z.array(PluginInstallSchema)),
	},
);

// ---------------------------------------------------------------------------
// Plugin catalog cache (~/.claude/plugins/plugin-catalog-cache.json)
// ---------------------------------------------------------------------------

export const PluginCatalogSourceKindSchema = z.enum(["url", "git-subdir"]);

const PluginCatalogCharsSchema = z.strictObject(
	{
		always_on: z.number(),
		on_invoke: z.number(),
	},
);

const PluginCatalogComponentSchema = z.strictObject(
	{
		name: z.string(),
		chars: PluginCatalogCharsSchema,
	},
);

const PluginCatalogLspServerSchema = z.strictObject(
	{
		command: z.string(),
		args: z.array(z.string()).optional(),
		extensionToLanguage: z.record(z.string(), z.string()),
		startupTimeout: z.number().optional(),
	},
);

const PluginCatalogMarketplaceEntrySchema = z.strictObject(
	{
		name: z.string(),
		displayName: z.string().optional(),
		description: z.string(),
		version: z.string().optional(),
		author: z
			.strictObject(
				{
					name: z.string(),
					email: z.string().optional(),
					url: z.string().optional(),
				},
			)
			.optional(),
		category: z.string().optional(),
		tags: z.array(z.string()).optional(),
		keywords: z.array(z.string()).optional(),
		homepage: z.string().optional(),
		strict: z.boolean().optional(),
		skills: z.array(z.string()).optional(),
		lspServers: z.record(z.string(), PluginCatalogLspServerSchema).optional(),
		source: z.union([
			z.string(),
			z.strictObject(
				{
					source: PluginCatalogSourceKindSchema,
					url: z.string(),
					path: z.string().optional(),
					ref: z.string().optional(),
					sha: z.string().optional(),
				},
			),
		]),
	},
);

const PluginCatalogPluginSchema = z.strictObject(
	{
		plugin: z.string(),
		tokens: z.record(z.string(), PluginCatalogCharsSchema),
		components: z.strictObject(
			{
				commands: z.array(PluginCatalogComponentSchema),
				agents: z.array(PluginCatalogComponentSchema),
				skills: z.array(PluginCatalogComponentSchema),
				hooks: z.array(z.string()),
				mcpServers: z.array(z.string()),
				lspServers: z.array(z.string()),
			},
		),
		unique_installs: z.number().optional(),
		last_updated: z.string(),
		marketplace_entry: PluginCatalogMarketplaceEntrySchema,
		version: z.string().optional(),
		source: z.string(),
		/** Null for plugins that live inside the marketplace repo (a string `source`). */
		sha: z.string().nullable(),
		source_sha: z.string(),
	},
);

/** The CLI's cached copy of the official plugin directory, keyed `<name>@<marketplace>`. */
export const PluginCatalogCacheSchema = z.strictObject(
	{
		version: z.number(),
		fetchedAt: z.string(),
		catalog: z.strictObject(
			{
				generated_at: z.string(),
				installs_generated_at: z.string(),
				marketplace_sha: z.string(),
				models: z.array(z.string()),
				plugins: z.record(z.string(), PluginCatalogPluginSchema),
			},
		),
	},
);

// The identity keys picked out of ~/.claude.json `oauthAccount`. Plan fields stay
// plain strings so an unfamiliar plan still yields a name and email.
export const ClaudeJsonOauthAccountSchema = z
	.object(
		{
			displayName: z.string().optional(),
			fullName: z.string().optional(),
			emailAddress: z.string().optional(),
			organizationType: z.string().optional(),
			organizationRateLimitTier: z.string().optional(),
			planDisplayName: z.string().optional(),
			organizationName: z.string().optional(),
		},
	)
	.strict();

/** One row of the usage endpoint's `limits[]`, as the CLI caches it. */
const UsageLimitSchema = z.strictObject(
	{
		kind: z.string(),
		group: z.string(),
		percent: z.number(),
		resets_at: z.string().nullable(),
		severity: z.string(),
		is_active: z.boolean(),
		scope: z
			.strictObject(
				{
					model: z
						.strictObject(
							{
								display_name: z.string(),
								id: z.string().nullable().optional(),
							},
						)
						.nullish(),
					surface: z
						.strictObject(
							{
								display_name: z.string(),
							},
						)
						.nullish(),
				},
			)
			.nullish(),
	},
);

/** One `weekly_scoped_shares[]` entry: a model's slice of the weekly limit. */
const WeeklyScopedShareSchema = z.strictObject(
	{
		limit_index: z.number(),
		used_percent_of_weekly: z.number(),
		allowance_percent_of_weekly: z.number(),
	},
);

// ~/.claude.json `cachedUsageUtilization`: the CLI's copy of the usage endpoint's body, written on
// every successful usage fetch. The body churns, so callers pick `limits` and
// `weekly_scoped_shares` out of `utilization` first, then parse that projection.
export const ClaudeJsonCachedUsageSchema = z.strictObject(
	{
		fetchedAtMs: z.number(),
		accountUuid: z.string().optional(),
		utilization: z.strictObject(
			{
				limits: z.array(UsageLimitSchema).nullish(),
				weekly_scoped_shares: z.array(WeeklyScopedShareSchema).nullish(),
			},
		),
	},
);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AttachmentPayload = z.infer<typeof AttachmentPayloadSchema>;
export type ToolUseBlock = z.infer<typeof ToolUseBlockSchema>;
export type JsonlRecord = z.infer<typeof JsonlRecordSchema>;

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/**
 * Parse a single JSONL line into a typed record.
 * Returns null for empty/malformed lines.
 */
export function parseJsonlRecord(line: string): JsonlRecord | null
{
	const trimmed = line.trim();
	if (!trimmed) return null;

	let obj: unknown;
	try
	{
		obj = JSON.parse(trimmed);
	}
	catch
	{
		return null;
	}

	const result = JsonlRecordSchema.safeParse(obj);
	if (!result.success) return null;
	return result.data;
}
