import type {z} from "zod";
import type {JsonlRecordSchema} from "../../src/lib/schemas";

type JsonlRecord = z.infer<typeof JsonlRecordSchema>;
type JsonlRecordFixtures = {
	[RecordType in JsonlRecord["type"]]: Extract<
		JsonlRecord,
		{
			type: RecordType;
		}
	>;
};

const baseRecordFields =
{
	uuid: "message-alice-100",
	timestamp: "2000-01-01T00:00:00.000Z",
	sessionId: "session-alice-100",
	parentUuid: null,
	isSidechain: false,
	userType: "external",
	cwd: "/tmp/test/alice-project",
	gitBranch: "test/alice-branch",
	version: "1.0.0-test",
	entrypoint: "cli",
};

export const jsonlRecordFixtures =
{
	user:
	{
		type: "user",
		...baseRecordFields,
		message:
		{
			role: "user",
			content: "Inspect the example project.",
		},
	},
	assistant:
	{
		type: "assistant",
		...baseRecordFields,
		requestId: "request-alice-100",
		message:
		{
			role: "assistant",
			model: "test-model",
			content: [
				{
					type: "text",
					text: "I will inspect the example project.",
				},
			],
		},
	},
	"custom-title":
	{
		type: "custom-title",
		customTitle: "Alice's Example Session",
		sessionId: "session-alice-100",
	},
	"file-history-snapshot":
	{
		type: "file-history-snapshot",
		messageId: "message-alice-100",
		snapshot:
		{
			messageId: "message-alice-100",
			timestamp: "2000-01-01T00:00:00.000Z",
			trackedFileBackups: {},
		},
	},
	"file-history-delta":
	{
		type: "file-history-delta",
		messageId: "message-alice-100",
		snapshotMessageId: "message-alice-100",
		trackingPath: "/tmp/test/alice-project/src/example.ts",
		timestamp: "2000-01-01T00:00:00.000Z",
		backup:
		{
			backupFileName: "backup-alice-100@v2",
			version: 2,
			backupTime: "2000-01-01T00:00:00.000Z",
			realParentDir: "/tmp/test/alice-project/src",
		},
	},
	"fork-context-ref":
	{
		type: "fork-context-ref",
		agentId: "agent-alice-100",
		parentSessionId: "session-alice-100",
		parentLastUuid: "message-alice-100",
		contextLength: 100,
	},
	attachment:
	{
		type: "attachment",
		...baseRecordFields,
		attachment:
		{
			type: "plan_mode",
			planFilePath: "/tmp/test/alice-plan.md",
		},
	},
	progress:
	{
		type: "progress",
		...baseRecordFields,
		data:
		{
			type: "hook_progress",
			message: "Example progress",
		},
	},
	system:
	{
		type: "system",
		...baseRecordFields,
		subtype: "turn_duration",
		durationMs: 1000,
	},
	"ai-title":
	{
		type: "ai-title",
		aiTitle: "Alice's Generated Title",
		sessionId: "session-alice-100",
	},
	"last-prompt":
	{
		type: "last-prompt",
		lastPrompt: "Inspect the example project.",
		sessionId: "session-alice-100",
	},
	"queue-operation":
	{
		type: "queue-operation",
		operation: "enqueue",
		timestamp: "2000-01-01T00:00:00.000Z",
		sessionId: "session-alice-100",
		content: "Run the example task.",
	},
	"agent-name":
	{
		type: "agent-name",
		agentName: "Alice",
		sessionId: "session-alice-100",
	},
	"agent-setting":
	{
		type: "agent-setting",
		agentSetting: "example-setting",
		sessionId: "session-alice-100",
	},
	"agent-color":
	{
		type: "agent-color",
		agentColor: "blue",
		sessionId: "session-alice-100",
	},
	"permission-mode":
	{
		type: "permission-mode",
		permissionMode: "default",
		sessionId: "session-alice-100",
	},
	"worktree-state":
	{
		type: "worktree-state",
		sessionId: "session-alice-100",
		worktreeSession:
		{
			originalCwd: "/tmp/test/alice-project",
			worktreePath: "/tmp/test/alice-worktree",
			worktreeName: "alice-worktree",
			worktreeBranch: "test/alice-worktree",
			sessionId: "session-alice-100",
		},
	},
	relocated:
	{
		type: "relocated",
		sessionId: "session-alice-100",
		relocatedCwd: "/tmp/test/alice-worktree",
	},
	"pr-link":
	{
		type: "pr-link",
		prUrl: "https://example.com/alice/repository/pull/100",
		prNumber: 100,
		prRepository: "alice/repository",
		sessionId: "session-alice-100",
		timestamp: "2000-01-01T00:00:00.000Z",
	},
	mode:
	{
		type: "mode",
		mode: "default",
		sessionId: "session-alice-100",
	},
	"atis-latch":
	{
		type: "atis-latch",
		atis: "v1.test-latch",
		sessionId: "session-alice-100",
	},
	"bridge-session":
	{
		type: "bridge-session",
		sessionId: "session-alice-100",
		bridgeSessionId: "cse_alice_100",
		lastSequenceNum: 100,
	},
	"history-suppression":
	{
		type: "history-suppression",
		sessionId: "session-alice-100",
		cause: "migration",
		ts: "2000-01-01T00:00:00.000Z",
	},
	"cost-state":
	{
		type: "cost-state",
		sessionId: "session-alice-100",
		totalCostUSD: 1,
		modelUsage:
		{
			"claude-test":
			{
				inputTokens: 100,
				outputTokens: 100,
				costUSD: 1,
			},
		},
	},
	"frame-link":
	{
		type: "frame-link",
		sessionId: "session-alice-100",
		path: "/tmp/test/alice-page.html",
		frameUrl: "https://example.com/artifact/alice-100",
		title: "Alice page",
		artifactCount: 1,
		timestamp: "2000-01-01T00:00:00.000Z",
	},
	"artifact-comment-monitor":
	{
		type: "artifact-comment-monitor",
		v: 1,
		sessionId: "session-alice-100",
		artifacts:
		{
			"https://example.com/artifact/alice-100":
			{
				state: "armed",
				title: "Alice page",
			},
		},
	},
	"artifact-autoreact-ledger":
	{
		type: "artifact-autoreact-ledger",
		v: 1,
		sessionId: "session-alice-100",
		artifacts:
		{
			"https://example.com/artifact/alice-100":
			{
				savedAt: 1,
				stampHighWater: null,
			},
		},
	},
	"dev-mods":
	{
		type: "dev-mods",
		folder: "/tmp/test/dev-mods/session-alice-100",
		sessionId: "session-alice-100",
	},
	"api-request-route":
	{
		type: "api-request-route",
		provider: "anthropic",
		credential: "login",
		sessionId: "session-alice-100",
	},
	"call-started":
	{
		type: "call-started",
		sessionId: "session-alice-100",
		timestamp: "2000-01-01T00:00:00.000Z",
		toolUseId: "toolu_alice_100",
		name: "Bash",
		input:
		{
			command: "ls",
		},
		promptUuid: "prompt-alice-100",
		lastRowUuid: "message-alice-100",
	},
	"tools-used":
	{
		type: "tools-used",
		tools: ["Bash", "Read"],
		sessionId: "session-alice-100",
	},
	"session-owner":
	{
		type: "session-owner",
		accountUuid: "account-alice",
		organizationUuid: "org-alice",
		sessionId: "session-alice-100",
	},
	"continued-in":
	{
		type: "continued-in",
		timestamp: "2000-01-01T00:00:00.000Z",
		sessionId: "session-alice-100",
		continuedInSessionId: "session-alice-200",
	},
	"derived-from":
	{
		type: "derived-from",
		v: 1,
		sessionId: "session-alice-100",
		sessions: [
			{
				type: "claude_code_session",
				id: "session-alice-100",
				via: "compact",
			},
		],
	},
	"data-flow-records":
	{
		type: "data-flow-records",
		v: 1,
		sessionId: "session-alice-100",
		records: [
			{
				tool_name: "Bash",
				tool_use_id: "toolu-alice-100",
			},
		],
	},
	"data-flow-incomplete":
	{
		type: "data-flow-incomplete",
		v: 1,
		sessionId: "session-alice-100",
	},
	"api-request":
	{
		type: "api-request",
		sessionId: "session-alice-100",
		id: "request-alice-100",
		timestamp: "2000-01-01T00:00:00.000Z",
		version: "1.0.0-test",
		querySource: "repl_main_thread",
		shapeHash: "shape-alice-100",
		params:
		{
			model: "test-model",
			betas: ["test-beta"],
			max_tokens: 100,
			thinking:
			{
				type: "adaptive",
				display: "updates",
			},
			context_management:
			{
				edits: [
					{
						type: "clear_thinking_test",
						keep: "all",
					},
				],
			},
			safeguards: [
				{
					type: "dangerous_tool_use",
					classifier_context:
					{
						v: 1,
						permission_mode: "auto",
						platform: "macos",
						live_cwd: "/tmp/test/alice-project",
						home_dir: "/tmp/test",
						rule_roots:
						{
							userSettings: "/tmp/test/.claude",
						},
						trusted_directories:
						{
							primary:
							{
								path: "/tmp/test/alice-project",
								resolved: ["/tmp/test/alice-project"],
							},
							additional: [],
							network: [],
							block_reads_outside_working_directories: false,
						},
						rules:
						{
							allow: [
								{
									rule: "Bash(ls:*)",
									source: "userSettings",
								},
							],
							deny: [],
							ask: [],
						},
						auto_mode:
						{
							allow: [],
							soft_deny: [],
							hard_deny: [],
							environment: [],
						},
						artifact_consent_holdback: false,
						case_insensitive_paths: false,
						restricted: false,
						is_remote_mode: false,
						classify_all_shell: false,
						user_identity: "alice",
						dropped:
						{
							allow: 0,
						},
						git_state:
						{
							cwd: "/tmp/test/alice-project",
							root: null,
							branch: null,
							status: null,
							visibility: null,
						},
						artifacts:
						{
							by_slug: {},
							by_path: {},
							live_docs: [],
							room_armed: [],
							type_reads: {},
							session:
							{
								frame_env: "prod",
								viewer_origin: "https://example.com",
								short_links: false,
								ant_build: false,
								comments_in_schema: false,
								handlers: false,
								room_client: false,
								eval_stub: false,
								scratchpad_dir: "/tmp/test/scratchpad",
								tool_results_dir: "/tmp/test/tool-results",
								toolset: false,
								live_edit: false,
								live_doc_stream: false,
								live_paths_schema: false,
								copy_from: false,
								db_str_replace: false,
								types_on: false,
								five_class_asks: false,
								watch_rail: "live",
								auto_react: false,
							},
						},
					},
				},
			],
			output_config:
			{
				effort: "medium",
			},
		},
		keep: 0,
		tail: ["blob-alice-100"],
		cacheControl: [
			{
				path: ["system", 1],
				value:
				{
					type: "ephemeral",
					ttl: "1h",
				},
			},
		],
		requestDigest: "digest-alice-100",
	},
	"api-request-blob":
	{
		type: "api-request-blob",
		sessionId: "session-alice-100",
		hash: "blob-alice-100",
		message:
		{
			role: "user",
			content: [
				{
					type: "text",
					text: "Inspect the example project.",
				},
			],
		},
	},
	"api-request-shape":
	{
		type: "api-request-shape",
		sessionId: "session-alice-100",
		timestamp: "2000-01-01T00:00:00.000Z",
		version: "1.0.0-test",
		shapeHash: "shape-alice-100",
		shape:
		{
			system: [
				{
					type: "text",
					text: "You are a test.",
				},
			],
			tools: [
				{
					name: "Read",
					input_schema: {},
				},
			],
		},
	},
} satisfies JsonlRecordFixtures;
