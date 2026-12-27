import {appendFileSync, writeFileSync, mkdirSync, realpathSync, rmSync, statSync, symlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {vi} from "vite-plus/test";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import {indexFile, indexSessionsIndex} from "../src/lib/db/indexer";
import {dispatchHookEvent} from "../src/lib/hook-dispatcher";
import {DOMAIN_EVENTS, SSE_EVENTS} from "../src/lib/hook-events";
import type {HookBackgroundTaskPayload, HookEvent, HookSessionCronPayload} from "../src/lib/hook-events";
import {addNotification, getNotifications, clearAllNotifications} from "../src/lib/notifications-store";
import {addClient, removeClient} from "../src/lib/sse-broadcast";
import {clearLiveSubagents} from "../src/lib/live-subagent-store";
import {panesInViewReminder} from "../src/lib/panes-in-view";
import {rememberPanesInView, takePanesInViewReminder} from "../src/lib/panes-in-view-store";
import {clearSessionRegistry, refreshSessionRegistry} from "../src/lib/session-registry-store";
import * as schema from "../src/lib/db/schema";
import {getSessionViewedState} from "../src/lib/db/viewed-state";
import type {ActiveSessionEntry, PendingPermissionRequest} from "../src/lib/active-session-store";
import type {ActivityState} from "../src/lib/session-state";
import {getPendingApprovals, initPendingApprovalsCache} from "../src/lib/db/pending-approvals-cache";
import {elicitationFormFixture, elicitationResultFixture} from "./fixtures/elicitation";
import {permissionDeniedFixture} from "./fixtures/permission-denied";
import {postModelSwitchFixture} from "./fixtures/post-model-switch";
import {stopFailureFixture, stopFailureRateLimitFixture} from "./fixtures/stop-failure";

// The production herdr reporter reads the real config and talks to the real
// herdr socket on a detached promise that can log after the test ends. Tests
// must inject their own reporter; fail loudly if the real one is reached.
vi.mock("../src/lib/herdr/report-state", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/lib/herdr/report-state")>()),
	reportHookStateToHerdr: () =>
	{
		throw new Error("tests must inject reportHerdrState instead of reaching the real herdr");
	},
}));

const testDir = join(tmpdir(), "claude-hook-dispatcher-test-" + process.pid);
let db: AppDb;

type Broadcast =
{
	type: string;
	data: Record<string, unknown>;
};

function makeSessionsIndex(entries: Record<string, unknown>[]): string
{
	return JSON.stringify(
		{
			version: 1,
			entries,
		},
	);
}

type StoreMeta =
{
	cwd: string;
	model?: string;
	claudeEnv?: Record<string, string>;
};

function makeStore()
{
	const activeCalls: Array<
	{
		sessionId: string;
		meta: StoreMeta;
	}> = [];
	const endedCalls: string[] = [];
	const stateCalls: Array<
	{
		sessionId: string;
		state: ActivityState;
	}> = [];
	const touchedCalls: string[] = [];
	const touchCalls: Array<
	{
		sessionId: string;
		meta?:
		{
			claudeEnv?: Record<string, string>;
		};
	}> = [];
	const subagentActivityCalls: Array<
	{
		sessionId: string;
		agentId: string;
	}> = [];
	const backgroundTaskCalls: Array<
	{
		sessionId: string;
		backgroundTasks: HookBackgroundTaskPayload[];
	}> = [];
	const sessionCronCalls: Array<
	{
		sessionId: string;
		sessionCrons: HookSessionCronPayload[];
	}> = [];
	const pendingPermissionCalls: Array<
	{
		sessionId: string;
		requests: PendingPermissionRequest[];
	}> = [];
	const clearedSleepInterruptions: string[] = [];
	// Like the real store, one live entry per session that every setter changes in place.
	const entries = new Map<string, ActiveSessionEntry>();
	return {
		pendingPermissionCalls,
		activeCalls,
		endedCalls,
		stateCalls,
		touchedCalls,
		touchCalls,
		subagentActivityCalls,
		backgroundTaskCalls,
		sessionCronCalls,
		clearedSleepInterruptions,
		store:
		{
			clearSleepInterruption: (sessionId: string) =>
			{
				clearedSleepInterruptions.push(sessionId);
			},
			setPendingPermissionRequests: (sessionId: string, requests: PendingPermissionRequest[]) =>
			{
				pendingPermissionCalls.push(
					{
						sessionId,
						requests,
					},
				);
				const entry = entries.get(sessionId);
				if (!entry) return;
				if (requests.length === 0) delete entry.pendingPermissionRequests;
				else entry.pendingPermissionRequests = requests;
			},
			setSessionCrons: (sessionId: string, sessionCrons: HookSessionCronPayload[]) =>
			{
				sessionCronCalls.push(
					{
						sessionId,
						sessionCrons,
					},
				);
			},
			touchSubagentActivity: (sessionId: string, agentId: string) =>
			{
				subagentActivityCalls.push(
					{
						sessionId,
						agentId,
					},
				);
			},
			setBackgroundTasks: (sessionId: string, backgroundTasks: HookBackgroundTaskPayload[]) =>
			{
				backgroundTaskCalls.push(
					{
						sessionId,
						backgroundTasks,
					},
				);
			},
			markSessionActive: (sessionId: string, meta: StoreMeta) =>
			{
				activeCalls.push(
					{
						sessionId,
						meta,
					},
				);
				const existing = entries.get(sessionId);
				if (existing)
				{
					existing.cwd = meta.cwd;
					return;
				}
				entries.set(
					sessionId,
					{
						sessionId,
						state: "unknown",
						cwd: meta.cwd,
						model: meta.model ?? "",
						startedAt: 946_598_400_000,
						lastActivity: 946_598_400_000,
						claudeEnv: meta.claudeEnv ?? {},
						tmuxPane: meta.claudeEnv?.["TMUX_PANE"] ?? "",
						tmuxServerSocket: meta.claudeEnv?.["TMUX"]?.split(",")[0] ?? "",
						herdrPane: meta.claudeEnv?.["HERDR_PANE_ID"] ?? "",
						herdrWorkspace: meta.claudeEnv?.["HERDR_WORKSPACE_ID"] ?? "",
						herdrSocketPath: meta.claudeEnv?.["HERDR_SOCKET_PATH"] ?? "",
						lastSubagentActivityAt: null,
						backgroundTasks: [],
					},
				);
			},
			markSessionEnded: (sessionId: string) =>
			{
				endedCalls.push(sessionId);
				entries.delete(sessionId);
			},
			setSessionState: (sessionId: string, state: ActivityState) =>
			{
				stateCalls.push(
					{
						sessionId,
						state,
					},
				);
				const entry = entries.get(sessionId);
				if (entry) entry.state = state;
			},
			touchSession: (
				sessionId: string,
				meta?:
				{
					claudeEnv?: Record<string, string>;
				},
			) =>
			{
				touchedCalls.push(sessionId);
				touchCalls.push(
					meta === undefined
						?
							{
								sessionId,
							}
						:
							{
								sessionId,
								meta,
							},
				);
			},
			getActiveSessionEntry: (sessionId: string) => entries.get(sessionId) ?? null,
		},
	};
}

beforeEach(() =>
{
	mkdirSync(
		testDir,
		{
			recursive: true,
		},
	);
	db = openTestDb();
	clearLiveSubagents();
});

const PERMISSION_ASKED_AT = Date.UTC(1999, 11, 31);

function bashAsk(toolInput: Record<string, unknown>, agentId: string | null = null): PendingPermissionRequest
{
	return {
		toolName: "Bash",
		toolInput,
		agentId,
		suggestions: [],
		receivedAt: PERMISSION_ASKED_AT,
	};
}

afterEach(() =>
{
	vi.restoreAllMocks();
	clearLiveSubagents();
	db.close();
	rmSync(
		testDir,
		{
			recursive: true,
			force: true,
		},
	);
});

describe("dispatchHookEvent", () =>
{
	it("SessionStart broadcasts both legacy SESSION_START and domain SESSION_STARTED with full payload", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, activeCalls} = makeStore();
		const event: HookEvent =
		{
			hook_event_name: "SessionStart",
			session_id: "abc-123",
			transcript_path: "/Users/u/.claude/projects/-h-u-p/abc-123.jsonl",
			cwd: "/home/user/project",
			model: "claude-sonnet-4-6",
			source: "startup",
			session_title: "Test hook session",
			prompt_id: "prompt-test-100",
			permission_mode: "auto",
			effort:
			{
				level: "high",
			},
			context_window:
			{
				context_window_size: 100_000,
			},
		};

		await dispatchHookEvent(
			{
				event,
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(activeCalls).toStrictEqual([
			{
				sessionId: "abc-123",
				meta:
				{
					cwd: "/home/user/project",
					model: "claude-sonnet-4-6",
				},
			},
		]);
		const legacy = broadcasts.find((b) => b.type === SSE_EVENTS.SESSION_START);
		if (!legacy) throw new Error("Expected legacy broadcast");
		expect(legacy.data).toStrictEqual(
			{
				sessionId: "abc-123",
				cwd: "/home/user/project",
				model: "claude-sonnet-4-6",
			},
		);
		const domain = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_STARTED);
		if (!domain) throw new Error("Expected domain broadcast");
		expect(domain.data).toStrictEqual(
			{
				session:
				{
					sessionId: "abc-123",
					cwd: "/home/user/project",
					model: "claude-sonnet-4-6",
					startedAt: 946_598_400_000,
					lastActivity: 946_598_400_000,
				},
			},
		);
		const context = broadcasts.find((broadcast) => broadcast.type === DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED);
		if (!context) throw new Error("Expected session:hook-context-changed broadcast");
		expect(context.data).toStrictEqual(
			{
				sessionId: "abc-123",
				sessionTitle: "Test hook session",
				promptId: "prompt-test-100",
				permissionMode: "auto",
				effortLevel: "high",
				model: "claude-sonnet-4-6",
				contextWindowSize: 100_000,
				backgroundTasks: [],
				sessionCrons: [],
			},
		);
	});

	it("Stop stores the session crons it reports, and a Stop without them leaves them alone", async () =>
	{
		const {store, sessionCronCalls} = makeStore();
		const cron =
		{
			id: "cron-test-100",
			schedule: "*/5 * * * *",
			recurring: true,
			prompt: "Poll the example PR",
		};
		const stop =
		{
			hook_event_name: "Stop" as const,
			session_id: "session-test-100",
			transcript_path: "/tmp/test/session-test-100.jsonl",
			cwd: "/tmp/test/project",
		};
		await dispatchHookEvent(
			{
				event:
				{
					...stop,
					session_crons: [cron],
				},
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				reportHerdrState: () =>
				{
				},
			},
		);
		await dispatchHookEvent(
			{
				event: stop,
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(sessionCronCalls).toStrictEqual([
			{
				sessionId: "session-test-100",
				sessionCrons: [cron],
			},
		]);
	});

	it("Stop broadcasts the background work that keeps a session paused", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Stop",
					session_id: "session-test-100",
					transcript_path: "/tmp/test/session-test-100.jsonl",
					cwd: "/tmp/test/project",
					prompt_id: "prompt-test-100",
					permission_mode: "auto",
					effort:
					{
						level: "high",
					},
					background_tasks: [
						{
							id: "task-test-100",
							type: "agent",
							status: "running",
							description: "Inspect the example project",
							agent_type: "Explore",
						},
					],
					session_crons: [
						{
							id: "cron-test-100",
							schedule: "0 * * * *",
							recurring: true,
							prompt: "Check the example service",
						},
					],
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		const context = broadcasts.find((broadcast) => broadcast.type === DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED);
		if (!context) throw new Error("Expected session:hook-context-changed broadcast");
		expect(context.data).toStrictEqual(
			{
				sessionId: "session-test-100",
				backgroundTasks: [
					{
						id: "task-test-100",
						type: "agent",
						status: "running",
						description: "Inspect the example project",
						agentType: "Explore",
					},
				],
				sessionCrons: [
					{
						id: "cron-test-100",
						schedule: "0 * * * *",
						recurring: true,
						prompt: "Check the example service",
					},
				],
				promptId: "prompt-test-100",
				permissionMode: "auto",
				effortLevel: "high",
			},
		);
	});

	it("SessionStart also emits session:added when the session is indexed in the db", async () =>
	{
		const projectDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(join(projectDir, "abc-123.jsonl"), "");
		writeFileSync(
			join(projectDir, "sessions-index.json"),
			makeSessionsIndex([
				{
					sessionId: "abc-123",
					fullPath: join(projectDir, "abc-123.jsonl"),
					fileMtime: 946_598_400_000,
					firstPrompt: "Fix the login bug",
					messageCount: 1,
					projectPath: "/Users/craig/projects/app",
				},
			]),
		);
		await indexSessionsIndex(db.index, projectDir, "-Users-craig-projects-app");

		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "SessionStart",
					session_id: "abc-123",
					transcript_path: "/Users/craig/.claude/projects/-Users-craig-projects-app/abc-123.jsonl",
					cwd: "/Users/craig/projects/app",
					source: "startup",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		const added = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_ADDED);
		if (!added) throw new Error("Expected session:added broadcast");
		expect(added.data).toStrictEqual(
			{
				session:
				{
					id: "abc-123",
					title: "Fix the login bug",
					summary: undefined,
					mtime: "1999-12-31T00:00:00.000Z",
					created: "1999-12-31T00:00:00.000Z",
					project: "-Users-craig-projects-app",
					projectName: "app",
					// indexSessionsIndex no longer trusts the sessions-index messageCount;
					// no transcript was indexed, so the canonical count is 0.
					messageCount: 0,
					gitBranch: undefined,
					archived: false,
					state: "unknown",
					bucket: "done",
					liveAgentCount: 0,
					unseen: false,
					blockedSince: null,
				},
			},
		);
	});

	it("Stop broadcasts domain SESSION_UPDATED with enriched payload", async () =>
	{
		const projectDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(join(projectDir, "abc-123.jsonl"), "");
		writeFileSync(
			join(projectDir, "sessions-index.json"),
			makeSessionsIndex([
				{
					sessionId: "abc-123",
					fullPath: join(projectDir, "abc-123.jsonl"),
					fileMtime: 946_598_400_000,
					firstPrompt: "Ship feature X",
					summary: "Shipped feature X",
					messageCount: 12,
					projectPath: "/Users/craig/projects/app",
				},
			]),
		);
		await indexSessionsIndex(db.index, projectDir, "-Users-craig-projects-app");

		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Stop",
					session_id: "abc-123",
					transcript_path: "/Users/craig/.claude/projects/-Users-craig-projects-app/abc-123.jsonl",
					cwd: "/Users/craig/projects/app",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		const domain = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_UPDATED);
		if (!domain) throw new Error("Expected session:updated broadcast");
		expect(domain.data).toStrictEqual(
			{
				session:
				{
					id: "abc-123",
					title: "Shipped feature X",
					summary: "Shipped feature X",
					mtime: "1999-12-31T00:00:00.000Z",
					created: "1999-12-31T00:00:00.000Z",
					project: "-Users-craig-projects-app",
					projectName: "app",
					// indexSessionsIndex no longer trusts the sessions-index messageCount;
					// no transcript was indexed, so the canonical count is 0.
					messageCount: 0,
					gitBranch: undefined,
					archived: false,
					state: "ended",
					bucket: "done",
					liveAgentCount: 0,
					unseen: true,
					blockedSince: null,
				},
			},
		);
		expect(broadcasts.find((broadcast) => broadcast.type === DOMAIN_EVENTS.REVIEW_OFFERED)).toStrictEqual(
			{
				type: DOMAIN_EVENTS.REVIEW_OFFERED,
				data:
				{
					sessionId: "abc-123",
				},
			},
		);
	});

	it.each([
		{
			visible: false,
			sessionId: "session-test-150",
			expected:
			{
				unseen: true,
				bucket: "done",
				viewedAnywhere: false,
			},
		},
		{
			visible: true,
			sessionId: "session-test-151",
			expected:
			{
				unseen: false,
				bucket: "done",
				viewedAnywhere: true,
			},
		},
	])(
		"a main Stop durably marks the finished turn unseen unless a browser is viewing it (visible: $visible)",
		async ({visible, sessionId, expected}) =>
		{
			const projectDir = join(testDir, "-Users-alice-projects-unseen");
			mkdirSync(
				projectDir,
				{
					recursive: true,
				},
			);
			writeFileSync(join(projectDir, `${sessionId}.jsonl`), "");
			writeFileSync(
				join(projectDir, "sessions-index.json"),
				makeSessionsIndex([
					{
						sessionId,
						fullPath: join(projectDir, `${sessionId}.jsonl`),
						fileMtime: 946_598_400_000,
						firstPrompt: "Example prompt",
						messageCount: 1,
						projectPath: "/Users/alice/projects/unseen",
					},
				]),
			);
			await indexSessionsIndex(db.index, projectDir, "-Users-alice-projects-unseen");
			const broadcasts: Broadcast[] = [];
			const {store} = makeStore();
			store.markSessionActive(
				sessionId,
				{
					cwd: "/Users/alice/projects/unseen",
				},
			);

			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "Stop",
						session_id: sessionId,
						transcript_path: join(projectDir, `${sessionId}.jsonl`),
						cwd: "/Users/alice/projects/unseen",
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					isSessionVisible: (candidate) => visible && candidate === sessionId,
					reportHerdrState: () =>
					{
					},
				},
			);

			const updated = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_UPDATED)?.data["session"] as
				|
				  {
						unseen: boolean;
						bucket: string;
				  }
				| undefined;
			expect(
				{
					unseen: updated?.unseen,
					bucket: updated?.bucket,
					viewedAnywhere: getSessionViewedState(db.index, sessionId, -1).viewedAnywhere,
				},
			).toStrictEqual(expected);
		},
	);

	it("Stop from a spawned review fork does not recursively offer another review", async () =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(join(projectDir, "session-test-100.jsonl"), "");
		writeFileSync(
			join(projectDir, "sessions-index.json"),
			makeSessionsIndex([
				{
					sessionId: "session-test-100",
					fullPath: join(projectDir, "session-test-100.jsonl"),
					fileMtime: 946_598_400_000,
					firstPrompt: "Review example",
					messageCount: 1,
					projectPath: "/Users/alice/projects/example",
				},
			]),
		);
		await indexSessionsIndex(db.index, projectDir, "-Users-alice-projects-example");
		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();

		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Stop",
					session_id: "session-test-100",
					transcript_path: join(projectDir, "session-test-100.jsonl"),
					cwd: "/Users/alice/projects/example",
					claude_env:
					{
						CLAUDE_CCP_REVIEW_RUN: "1",
					},
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(broadcasts.map((broadcast) => broadcast.type)).toStrictEqual([DOMAIN_EVENTS.SESSION_UPDATED]);
	});

	it("Stop without an indexed session emits nothing on the wire", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Stop",
					session_id: "unknown-session",
					transcript_path: "/tmp/unknown.jsonl",
					cwd: "/tmp",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(broadcasts).toStrictEqual([]);
	});

	it("does not await detached herdr reporting before completing dispatch", async () =>
	{
		const {store} = makeStore();
		const reportCalls: Array<
		{
			event: HookEvent;
			entry: ActiveSessionEntry | null;
		}> = [];
		const pendingReport = new Promise<void>(() => {});
		const neverSettlingReport = async (event: HookEvent, entry: ActiveSessionEntry | null): Promise<void> =>
		{
			reportCalls.push(
				{
					event,
					entry,
				},
			);
			await pendingReport;
		};

		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Stop",
					session_id: "session-test-100",
					transcript_path: "/tmp/test/session-test-100.jsonl",
					cwd: "/tmp/test/project",
				},
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				// oxlint-disable-next-line typescript/no-misused-promises -- deliberately promise-returning: dispatch must complete without awaiting it
				reportHerdrState: neverSettlingReport,
			},
		);

		expect(reportCalls).toStrictEqual([
			{
				event:
				{
					hook_event_name: "Stop",
					session_id: "session-test-100",
					transcript_path: "/tmp/test/session-test-100.jsonl",
					cwd: "/tmp/test/project",
				},
				entry: null,
			},
		]);
	});

	it("SessionEnd broadcasts both lifecycle SESSION_END and domain SESSION_ENDED, and drops only that session's waiting panes-in-view reminders", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, endedCalls} = makeStore();
		const panes = [
			{
				kind: "plan",
			},
		] as const;
		rememberPanesInView("abc-123", "Explain the plan", panes);
		rememberPanesInView("def-456", "Explain the plan", panes);
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "SessionEnd",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(endedCalls).toStrictEqual(["abc-123"]);
		expect(
			["abc-123", "def-456"].map((sessionId) => takePanesInViewReminder(sessionId, "Explain the plan")),
		).toStrictEqual([null, panesInViewReminder(panes)]);
		expect(broadcasts.find((b) => b.type === SSE_EVENTS.SESSION_END)!.data).toStrictEqual(
			{
				sessionId: "abc-123",
			},
		);
		expect(broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_ENDED)!.data).toStrictEqual(
			{
				sessionId: "abc-123",
			},
		);
	});

	it.each(["Stop", "SessionEnd"] as const)("%s excludes the session's pending approval", async (hookEventName) =>
	{
		const projectId = "-Users-craig-projects-app";
		const sessionId = `session-${hookEventName}`;
		const transcriptPath = join(testDir, `${sessionId}.jsonl`);
		writeFileSync(
			transcriptPath,
			`${JSON.stringify(
				{
					type: "assistant",
					sessionId,
					timestamp: "2026-08-06T12:00:00.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: `tool-${hookEventName}`,
								name: "ExitPlanMode",
								input:
								{
									plan: "## Plan",
								},
							},
						],
					},
				},
			)}\n`,
		);
		db.index
			.insert(schema.projects)
			.values(
				{
					id: projectId,
					name: "app",
					projectPath: "/Users/craig/projects/app",
					updatedAt: 1,
				},
			)
			.run();
		db.index
			.insert(schema.sessions)
			.values(
				{
					id: sessionId,
					projectId,
					title: sessionId,
					firstPrompt: null,
					summary: null,
					customTitle: null,
					messageCount: 0,
					gitBranch: null,
					cwd: null,
					isSidechain: 0,
					createdAt: 1,
					mtimeMs: 1,
					filePath: transcriptPath,
				},
			)
			.run();
		await initPendingApprovalsCache(db.index);
		expect(getPendingApprovals().map((approval) => approval.sessionId)).toStrictEqual([sessionId]);

		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: hookEventName,
					session_id: sessionId,
					transcript_path: transcriptPath,
					cwd: "/Users/craig/projects/app",
				},
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(getPendingApprovals()).toStrictEqual([]);
	});

	it("sets session state exactly once for every state-bearing event", async () =>
	{
		const {store, stateCalls} = makeStore();
		const baseEvent =
		{
			session_id: "session-test-100",
			transcript_path: "/tmp/test/session-test-100.jsonl",
			cwd: "/tmp/test/project",
		} as const;
		const events: HookEvent[] = [
			{
				...baseEvent,
				hook_event_name: "UserPromptSubmit",
				prompt: "Test prompt",
			},
			{
				...baseEvent,
				hook_event_name: "PreToolUse",
				tool_name: "AskUserQuestion",
				tool_input:
				{
					question: "Test question?",
				},
			},
			{
				...baseEvent,
				hook_event_name: "PreToolUse",
				tool_name: "ExitPlanMode",
				tool_input:
				{
					plan: "Test plan",
				},
			},
			{
				...baseEvent,
				hook_event_name: "PreToolUse",
				tool_name: "Bash",
				tool_input:
				{
					command: "true",
				},
			},
			{
				...baseEvent,
				hook_event_name: "PostToolUse",
				tool_name: "Bash",
				tool_input:
				{
					command: "true",
				},
			},
			{
				...baseEvent,
				hook_event_name: "PostToolUseFailure",
				tool_name: "Bash",
				tool_input:
				{
					command: "false",
				},
				error: "Test failure",
			},
			{
				...baseEvent,
				hook_event_name: "MessageDisplay",
				message: "Test response",
			},
			{
				...baseEvent,
				hook_event_name: "PreCompact",
				trigger: "manual",
			},
			{
				...baseEvent,
				hook_event_name: "PostCompact",
				trigger: "manual",
			},
			{
				...baseEvent,
				hook_event_name: "Stop",
			},
			{
				...baseEvent,
				hook_event_name: "SessionEnd",
			},
		];

		for (const event of events)
		{
			await dispatchHookEvent(
				{
					event,
					db: db.index,
					store,
					broadcast: () =>
					{
					},
					reportHerdrState: () =>
					{
					},
				},
			);
		}

		expect(stateCalls).toStrictEqual([
			{
				sessionId: "session-test-100",
				state: "working",
			},
			{
				sessionId: "session-test-100",
				state: "waiting",
			},
			{
				sessionId: "session-test-100",
				state: "waiting",
			},
			{
				sessionId: "session-test-100",
				state: "working",
			},
			{
				sessionId: "session-test-100",
				state: "working",
			},
			{
				sessionId: "session-test-100",
				state: "working",
			},
			{
				sessionId: "session-test-100",
				state: "working",
			},
			{
				sessionId: "session-test-100",
				state: "working",
			},
			{
				sessionId: "session-test-100",
				state: "idle",
			},
			{
				sessionId: "session-test-100",
				state: "idle",
			},
			{
				sessionId: "session-test-100",
				state: "idle",
			},
		]);
	});

	it("never sets session state for events carrying no state information", async () =>
	{
		clearAllNotifications();
		const {store, stateCalls} = makeStore();
		const baseEvent =
		{
			session_id: "session-test-100",
			transcript_path: "/tmp/test/session-test-100.jsonl",
			cwd: "/tmp/test/project",
		} as const;
		const events: HookEvent[] = [
			{
				...baseEvent,
				hook_event_name: "SessionStart",
				source: "startup",
			},
			{
				...baseEvent,
				hook_event_name: "SubagentStart",
			},
			{
				...baseEvent,
				hook_event_name: "SubagentStop",
			},
			{
				...baseEvent,
				hook_event_name: "Notification",
				message: "Test notification",
			},
			{
				...baseEvent,
				hook_event_name: "PreCompact",
				trigger: "auto",
			},
			{
				...baseEvent,
				hook_event_name: "PreCompact",
			},
			{
				...baseEvent,
				hook_event_name: "PostCompact",
				trigger: "auto",
			},
			{
				...baseEvent,
				hook_event_name: "PostCompact",
			},
			{
				...baseEvent,
				hook_event_name: "TaskCreated",
			},
			{
				...baseEvent,
				hook_event_name: "TaskCompleted",
			},
			{
				...baseEvent,
				hook_event_name: "WorktreeCreate",
			},
			{
				...baseEvent,
				hook_event_name: "WorktreeRemove",
			},
			{
				...baseEvent,
				hook_event_name: "CwdChanged",
				old_cwd: "/tmp/test/old-project",
				new_cwd: "/tmp/test/new-project",
			},
			{
				...baseEvent,
				hook_event_name: "InstructionsLoaded",
				file_path: "/tmp/test/project/CLAUDE.md",
			},
			{
				...baseEvent,
				hook_event_name: "ConfigChange",
				config_source: "project_settings",
			},
		];

		for (const event of events)
		{
			await dispatchHookEvent(
				{
					event,
					db: db.index,
					store,
					broadcast: () =>
					{
					},
					reportHerdrState: () =>
					{
					},
				},
			);
		}

		expect(stateCalls).toStrictEqual([]);
	});

	it("retains the session pane mapping for detached SessionEnd cleanup", async () =>
	{
		const activeEntry: ActiveSessionEntry =
		{
			sessionId: "session-test-100",
			state: "working",
			cwd: "/tmp/test/project",
			model: "claude-test-model",
			startedAt: 0,
			lastActivity: 0,
			claudeEnv:
			{
				HERDR_PANE_ID: "w100:p100",
			},
			tmuxPane: "",
			tmuxServerSocket: "",
			herdrPane: "w100:p100",
			herdrWorkspace: "w100",
			herdrSocketPath: "/tmp/test/herdr.sock",
			lastSubagentActivityAt: null,
			backgroundTasks: [],
		};
		let currentEntry: ActiveSessionEntry | null = activeEntry;
		const reportCalls: Array<
		{
			event: HookEvent;
			entry: ActiveSessionEntry | null;
		}> = [];

		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "SessionEnd",
					session_id: "session-test-100",
					transcript_path: "/tmp/test/session-test-100.jsonl",
					cwd: "/tmp/test/project",
				},
				db: db.index,
				store:
				{
					markSessionActive: () =>
					{
					},
					markSessionEnded: () =>
					{
						currentEntry = null;
					},
					setSessionState: (_sessionId, state) =>
					{
						activeEntry.state = state;
					},
					touchSession: () =>
					{
					},
					touchSubagentActivity: () =>
					{
					},
					setBackgroundTasks: () =>
					{
					},
					setSessionCrons: () =>
					{
					},
					clearSleepInterruption: () =>
					{
					},
					setPendingPermissionRequests: () =>
					{
					},
					getActiveSessionEntry: () => currentEntry,
				},
				broadcast: () =>
				{
				},
				reportHerdrState: (event, entryValue) =>
				{
					reportCalls.push(
						{
							event,
							entry: entryValue,
						},
					);
				},
			},
		);

		expect(
			{
				currentEntry,
				reportCalls,
			},
		).toStrictEqual(
			{
				currentEntry: null,
				reportCalls: [
					{
						event:
						{
							hook_event_name: "SessionEnd",
							session_id: "session-test-100",
							transcript_path: "/tmp/test/session-test-100.jsonl",
							cwd: "/tmp/test/project",
						},
						entry: activeEntry,
					},
				],
			},
		);
	});

	it("UserPromptSubmit broadcasts SESSION_PROMPT_SUBMITTED with the prompt body", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls, clearedSleepInterruptions} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "UserPromptSubmit",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					prompt: "fix the login bug",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		expect(clearedSleepInterruptions).toStrictEqual(["abc-123"]);
		const submitted = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_PROMPT_SUBMITTED);
		if (!submitted) throw new Error("Expected session:prompt-submitted broadcast");
		expect(submitted.data["sessionId"]).toBe("abc-123");
		expect(submitted.data["prompt"]).toBe("fix the login bug");
		expect(typeof submitted.data["ts"]).toBe("string");
		const context = broadcasts.find((broadcast) => broadcast.type === DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED);
		if (!context) throw new Error("Expected session:hook-context-changed broadcast");
		expect(context.data).toStrictEqual(
			{
				sessionId: "abc-123",
				promptId: "",
				permissionMode: "",
				effortLevel: "",
				backgroundTasks: [],
				sessionCrons: [],
			},
		);
	});

	it("UserPromptSubmit re-stamps the tmux pane by passing claude_env to touchSession", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "UserPromptSubmit",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					prompt: "resume work",
					claude_env:
					{
						TMUX_PANE: "%42",
						TMUX: "/tmp/tmux-501/default,900,0",
					},
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchCalls).toStrictEqual([
			{
				sessionId: "abc-123",
				meta:
				{
					claudeEnv:
					{
						TMUX_PANE: "%42",
						TMUX: "/tmp/tmux-501/default,900,0",
					},
				},
			},
		]);
	});

	it("Notification broadcasts NOTIFICATION with message and optional title", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, stateCalls, touchCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Notification",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					message: "Waiting for input",
					title: "Claude Code",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(
			{
				stateCalls,
				touchCalls,
			},
		).toStrictEqual(
			{
				stateCalls: [],
				touchCalls: [
					{
						sessionId: "abc-123",
					},
				],
			},
		);
		const notif = broadcasts.find((b) => b.type === DOMAIN_EVENTS.NOTIFICATION);
		if (!notif) throw new Error("Expected notification broadcast");
		expect(notif.data).toStrictEqual(
			{
				sessionId: "abc-123",
				message: "Waiting for input",
				title: "Claude Code",
			},
		);
	});

	it("Notification persists into the notifications store with the classified type", async () =>
	{
		clearAllNotifications();
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Notification",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp/my-project",
					message: "Agent needs your input",
					title: "Claude Code",
					notification_type: "agent_needs_input",
				},
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				reportHerdrState: () =>
				{
				},
			},
		);

		const stored = getNotifications();
		expect(stored).toHaveLength(1);
		expect(stored[0]).toMatchObject(
			{
				sessionId: "abc-123",
				message: "Agent needs your input",
				title: "Claude Code",
				notificationType: "agent_needs_input",
				// Session is not indexed, so project resolution falls back to basename(cwd).
				projectId: "my-project",
				projectName: "my-project",
			},
		);
	});

	it("Notification without notification_type persists with an empty-string type", async () =>
	{
		clearAllNotifications();
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Notification",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp/my-project",
					message: "Waiting for input",
				},
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				reportHerdrState: () =>
				{
				},
			},
		);

		const stored = getNotifications();
		expect(stored).toHaveLength(1);
		expect(stored[0]?.notificationType).toBe("");
		// No title on the hook → absent, not `undefined`, per exactOptionalPropertyTypes.
		expect(stored[0] && "title" in stored[0]).toBe(false);
	});

	it("a working-state event clears the session's persisted notifications but not other sessions'", async () =>
	{
		clearAllNotifications();
		const {store} = makeStore();
		for (const sessionId of ["abc-123", "other-456"])
		{
			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "Notification",
						session_id: sessionId,
						transcript_path: `/tmp/${sessionId}.jsonl`,
						cwd: "/tmp/my-project",
						message: "Claude is waiting for your input",
						notification_type: "agent_needs_input",
					},
					db: db.index,
					store,
					broadcast: () =>
					{
					},
					reportHerdrState: () =>
					{
					},
				},
			);
		}
		expect(getNotifications()).toHaveLength(2);

		// The user resumes the session: UserPromptSubmit derives state "working".
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "UserPromptSubmit",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp/my-project",
					prompt: "continue",
				},
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				reportHerdrState: () =>
				{
				},
			},
		);

		const stored = getNotifications();
		expect(stored).toHaveLength(1);
		expect(stored[0]?.sessionId).toBe("other-456");
		clearAllNotifications();
	});

	it.each(["Stop", "SessionEnd"] as const)(
		"%s clears the session's permission prompt but keeps its other notifications",
		async (hookEventName) =>
		{
			clearAllNotifications();
			const {store} = makeStore();
			const notify = async (sessionId: string, notificationType: string) =>
				dispatchHookEvent(
					{
						event:
						{
							hook_event_name: "Notification",
							session_id: sessionId,
							transcript_path: `/tmp/${sessionId}.jsonl`,
							cwd: "/tmp/my-project",
							message: "Claude needs your permission to use Bash",
							notification_type: notificationType,
						},
						db: db.index,
						store,
						broadcast: () =>
						{
						},
						reportHerdrState: () =>
						{
						},
					},
				);
			await notify("abc-123", "permission_prompt");
			await notify("other-456", "idle_prompt");

			for (const sessionId of ["abc-123", "other-456"])
			{
				await dispatchHookEvent(
					{
						event:
						{
							hook_event_name: hookEventName,
							session_id: sessionId,
							transcript_path: `/tmp/${sessionId}.jsonl`,
							cwd: "/tmp/my-project",
						},
						db: db.index,
						store,
						broadcast: () =>
						{
						},
						reportHerdrState: () =>
						{
						},
					},
				);
			}

			expect(
				getNotifications().map(({sessionId, notificationType}) => (
				{
					sessionId,
					notificationType,
				})),
			).toStrictEqual([
				{
					sessionId: "other-456",
					notificationType: "idle_prompt",
				},
			]);
			clearAllNotifications();
		},
	);

	it("PermissionRequest stores its ask, the permission prompt carries the persistent option, and its PostToolUse resolves it", async () =>
	{
		clearAllNotifications();
		vi.spyOn(Date, "now").mockReturnValue(PERMISSION_ASKED_AT);
		const {store, pendingPermissionCalls} = makeStore();
		const base =
		{
			session_id: "session-test-200",
			transcript_path: "/tmp/session-test-200.jsonl",
			cwd: "/tmp/my-project",
		};
		const suggestion =
		{
			type: "addRules" as const,
			rules: [
				{
					toolName: "Bash",
					ruleContent: "rm -rf dist",
				},
			],
			behavior: "allow" as const,
			destination: "localSettings" as const,
		};
		const events: HookEvent[] = [
			{
				...base,
				hook_event_name: "SessionStart",
				source: "startup",
			},
			{
				...base,
				hook_event_name: "PermissionRequest",
				tool_name: "Bash",
				tool_input:
				{
					command: "rm -rf dist",
				},
				permission_suggestions: [suggestion],
			},
			{
				...base,
				hook_event_name: "Notification",
				message: "Claude needs your permission to use Bash",
				notification_type: "permission_prompt",
			},
		];
		for (const event of events)
		{
			await dispatchHookEvent(
				{
					event,
					db: db.index,
					store,
					broadcast: () =>
					{
					},
					reportHerdrState: () =>
					{
					},
				},
			);
		}
		const prompted = getNotifications().map(({notificationType, persistentAllow, persistentAllowSaves}) => (
		{
			notificationType,
			persistentAllow,
			persistentAllowSaves,
		}));
		await dispatchHookEvent(
			{
				event:
				{
					...base,
					hook_event_name: "PostToolUse",
					tool_name: "Bash",
					tool_input:
					{
						command: "rm -rf dist",
					},
				},
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(
			{
				prompted,
				pendingPermissionCalls,
			},
		).toStrictEqual(
			{
				prompted: [
					{
						notificationType: "permission_prompt",
						persistentAllow: "always",
						persistentAllowSaves: [
							{
								kind: "rule",
								toolName: "Bash",
								ruleContent: "rm -rf dist",
							},
						],
					},
				],
				pendingPermissionCalls: [
					{
						sessionId: "session-test-200",
						requests: [
							{
								toolName: "Bash",
								toolInput:
								{
									command: "rm -rf dist",
								},
								agentId: null,
								suggestions: [suggestion],
								receivedAt: PERMISSION_ASKED_AT,
							},
						],
					},
					{
						sessionId: "session-test-200",
						requests: [],
					},
				],
			},
		);
		clearAllNotifications();
	});

	it.each([
		{
			hasSeen: false,
			persistentAllow: null,
		},
		{
			hasSeen: true,
			persistentAllow: "perChat",
		},
	] as const)(
		"auto mode's first outside Read stores its permission mode, and its prompt offers a persistent option only once the flag is seen ($hasSeen)",
		async ({hasSeen, persistentAllow}) =>
		{
			clearAllNotifications();
			vi.spyOn(Date, "now").mockReturnValue(PERMISSION_ASKED_AT);
			const {store, pendingPermissionCalls} = makeStore();
			const base =
			{
				session_id: "session-test-202",
				transcript_path: "/tmp/session-test-202.jsonl",
				cwd: "/tmp/spike/cwd",
			};
			const suggestion =
			{
				type: "addRules" as const,
				rules: [
					{
						toolName: "Read",
						ruleContent: "//tmp/spike/outside/**",
					},
				],
				behavior: "allow" as const,
				destination: "session" as const,
			};
			const configReads: string[] = [];
			const events: HookEvent[] = [
				{
					...base,
					hook_event_name: "SessionStart",
					source: "startup",
					claude_env:
					{
						CLAUDE_CONFIG_DIR: "/tmp/cfg",
					},
				},
				{
					...base,
					hook_event_name: "PermissionRequest",
					permission_mode: "auto",
					tool_name: "Read",
					tool_input:
					{
						file_path: "/tmp/spike/outside/note.txt",
					},
					permission_suggestions: [suggestion],
				},
				{
					...base,
					hook_event_name: "Notification",
					message: "Claude needs your permission to use Read",
					notification_type: "permission_prompt",
				},
			];
			for (const event of events)
			{
				await dispatchHookEvent(
					{
						event,
						db: db.index,
						store,
						broadcast: () =>
						{
						},
						reportHerdrState: () =>
						{
						},
						readHasSeenOutsideReadPrompt: async (configDir) =>
						{
							configReads.push(configDir);
							return Promise.resolve(hasSeen);
						},
					},
				);
			}
			expect(
				{
					pendingPermissionCalls,
					persistentAllow: getNotifications().map((notification) => notification.persistentAllow ?? null),
					saves: getNotifications().map((notification) =>
						Object.hasOwn(notification, "persistentAllowSaves"),
					),
					configReads,
				},
			).toStrictEqual(
				{
					pendingPermissionCalls: [
						{
							sessionId: "session-test-202",
							requests: [
								{
									toolName: "Read",
									toolInput:
									{
										file_path: "/tmp/spike/outside/note.txt",
									},
									agentId: null,
									suggestions: [suggestion],
									permissionMode: "auto",
									receivedAt: PERMISSION_ASKED_AT,
								},
							],
						},
					],
					persistentAllow: [persistentAllow],
					saves: [persistentAllow !== null],
					configReads: ["/tmp/cfg"],
				},
			);
			clearAllNotifications();
		},
	);

	it("a permission prompt without a PermissionRequest carries no persistent option", async () =>
	{
		clearAllNotifications();
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					session_id: "session-test-201",
					transcript_path: "/tmp/session-test-201.jsonl",
					cwd: "/tmp/my-project",
					hook_event_name: "Notification",
					message: "Claude needs your permission to use Bash",
					notification_type: "permission_prompt",
				},
				db: db.index,
				store,
				broadcast: () =>
				{
				},
				reportHerdrState: () =>
				{
				},
			},
		);
		expect(getNotifications().map(({persistentAllow}) => persistentAllow ?? null)).toStrictEqual([null]);
		clearAllNotifications();
	});

	it("PreCompact broadcasts SESSION_COMPACTING with optional trigger", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "PreCompact",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					trigger: "auto",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		const compacting = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_COMPACTING);
		if (!compacting) throw new Error("Expected session:compacting broadcast");
		expect(compacting.data).toStrictEqual(
			{
				sessionId: "abc-123",
				trigger: "auto",
			},
		);
	});

	it("PostCompact broadcasts SESSION_COMPACTED with the trigger", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "PostCompact",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					trigger: "auto",
					compact_summary: "Example summary.",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		const compacted = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_COMPACTED);
		if (!compacted) throw new Error("Expected session:compacted broadcast");
		expect(compacted.data).toStrictEqual(
			{
				sessionId: "abc-123",
				trigger: "auto",
			},
		);
	});

	it("PostCompact broadcasts SESSION_COMPACTED with an undefined trigger when the hook sends none", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "PostCompact",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		const compacted = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_COMPACTED);
		if (!compacted) throw new Error("Expected session:compacted broadcast");
		expect(compacted.data).toStrictEqual(
			{
				sessionId: "abc-123",
				trigger: undefined,
			},
		);
	});

	it("SubagentStop broadcasts SESSION_UPDATED for the subagent session id when indexed", async () =>
	{
		const projectDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(join(projectDir, "sub-456.jsonl"), "");
		writeFileSync(
			join(projectDir, "sessions-index.json"),
			makeSessionsIndex([
				{
					sessionId: "sub-456",
					fullPath: join(projectDir, "sub-456.jsonl"),
					fileMtime: 946_598_400_000,
					firstPrompt: "subagent work",
					messageCount: 3,
					projectPath: "/Users/craig/projects/app",
				},
			]),
		);
		await indexSessionsIndex(db.index, projectDir, "-Users-craig-projects-app");
		db.index
			.insert(schema.subagents)
			.values(
				{
					id: "sub-456",
					sessionId: "parent-789",
					projectId: "project-test",
					parentAgentId: null,
					agentType: "Explore",
					filePath: "/tmp/test/sub-456.jsonl",
					mtimeMs: 1_000,
				},
			)
			.run();

		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "SubagentStop",
					session_id: "sub-456",
					transcript_path: "/Users/craig/.claude/projects/-Users-craig-projects-app/sub-456.jsonl",
					cwd: "/tmp",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["sub-456"]);
		const stopped = broadcasts.find((broadcast) => broadcast.type === DOMAIN_EVENTS.SUBAGENT_STOPPED);
		if (!stopped) throw new Error("Expected subagent:stopped broadcast");
		expect(stopped.data).toStrictEqual(
			{
				sessionId: "parent-789",
				agentType: "Explore",
				agentId: "sub-456",
			},
		);
		const updated = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_UPDATED);
		if (!updated) throw new Error("Expected session:updated broadcast for subagent");
		expect(
			(
				updated.data as
				{
					session:
					{
						id: string;
					};
				}
			).session.id,
		).toBe("sub-456");
	});

	it("SubagentStart broadcasts SUBAGENT_STARTED with agent_type / agent_id and touches the parent session", async () =>
	{
		vi.spyOn(Date, "now").mockReturnValue(Date.UTC(1999, 11, 31));
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "SubagentStart",
					session_id: "parent-789",
					transcript_path: "/Users/u/.claude/projects/-h-u-p/parent-789.jsonl",
					cwd: "/tmp",
					agent_type: "general-purpose",
					agent_id: "sub-456",
					agent_config:
					{
						description: "Inspect test behavior",
					},
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["parent-789"]);
		const started = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SUBAGENT_STARTED);
		if (!started) throw new Error("Expected subagent:started broadcast");
		expect(started.data).toStrictEqual(
			{
				sessionId: "parent-789",
				parentAgentId: null,
				agentType: "general-purpose",
				agentId: "agent-sub-456",
				description: "Inspect test behavior",
				startedAt: "1999-12-31T00:00:00.000Z",
				endedAt: null,
			},
		);
	});

	it("SubagentStart without an agent id does not create an unkeyed live node", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "SubagentStart",
					session_id: "parent-789",
					transcript_path: "/Users/u/.claude/projects/-h-u-p/parent-789.jsonl",
					cwd: "/tmp",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(broadcasts.filter((b) => b.type === DOMAIN_EVENTS.SUBAGENT_STARTED)).toStrictEqual([]);
	});

	it("Stop reconciles a killed live subagent and broadcasts its ended timestamp", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();
		vi.spyOn(Date, "now")
			.mockReturnValueOnce(Date.UTC(1999, 11, 31))
			.mockReturnValueOnce(Date.UTC(1999, 11, 31, 0, 0, 5));

		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "SubagentStart",
					session_id: "parent-789",
					transcript_path: "/Users/u/.claude/projects/-h-u-p/parent-789.jsonl",
					cwd: "/tmp",
					agent_type: "Explore",
					agent_id: "alice",
					agent_config:
					{
						description: "Inspect test behavior",
					},
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);
		broadcasts.length = 0;

		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "Stop",
					session_id: "parent-789",
					transcript_path: "/Users/u/.claude/projects/-h-u-p/parent-789.jsonl",
					cwd: "/tmp",
					stop_hook_active: false,
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(broadcasts).toStrictEqual([
			{
				type: DOMAIN_EVENTS.SUBAGENT_STOPPED,
				data:
				{
					sessionId: "parent-789",
					agentType: "Explore",
					agentId: "agent-alice",
					endedAt: "1999-12-31T00:00:05.000Z",
				},
			},
		]);
	});

	describe("subagent-scoped hook events", () =>
	{
		const parentEvent =
		{
			session_id: "parent-test-100",
			transcript_path: "/tmp/test/parent-test-100.jsonl",
			cwd: "/tmp/test/project",
		} as const;
		const subagentFields =
		{
			agent_id: "alice",
			agent_type: "Explore",
		} as const;

		it("a subagent PreToolUse after the parent Stop leaves the parent idle", async () =>
		{
			const {store, stateCalls, subagentActivityCalls} = makeStore();
			const events: HookEvent[] = [
				{
					...parentEvent,
					hook_event_name: "Stop",
				},
				{
					...parentEvent,
					...subagentFields,
					hook_event_name: "PreToolUse",
					tool_name: "Bash",
					tool_input:
					{
						command: "true",
					},
				},
				{
					...parentEvent,
					...subagentFields,
					hook_event_name: "PostToolUse",
					tool_name: "Bash",
					tool_input:
					{
						command: "true",
					},
				},
			];
			for (const event of events)
			{
				await dispatchHookEvent(
					{
						event,
						db: db.index,
						store,
						broadcast: () =>
						{
						},
						reportHerdrState: () =>
						{
						},
					},
				);
			}

			expect(
				{
					stateCalls,
					subagentActivityCalls,
				},
			).toStrictEqual(
				{
					stateCalls: [
						{
							sessionId: "parent-test-100",
							state: "idle",
						},
					],
					subagentActivityCalls: [
						{
							sessionId: "parent-test-100",
							agentId: "alice",
						},
						{
							sessionId: "parent-test-100",
							agentId: "alice",
						},
					],
				},
			);
		});

		it("a subagent AskUserQuestion does not set the parent waiting or clear its notifications, but a subagent permission prompt surfaces for the parent", async () =>
		{
			clearAllNotifications();
			const {store, stateCalls} = makeStore();
			const events: HookEvent[] = [
				{
					...parentEvent,
					...subagentFields,
					hook_event_name: "Notification",
					message: "Claude needs your permission to use Bash",
					notification_type: "permission_prompt",
				},
				{
					...parentEvent,
					...subagentFields,
					hook_event_name: "PreToolUse",
					tool_name: "AskUserQuestion",
					tool_input:
					{
						questions: [],
					},
				},
			];
			for (const event of events)
			{
				await dispatchHookEvent(
					{
						event,
						db: db.index,
						store,
						broadcast: () =>
						{
						},
						reportHerdrState: () =>
						{
						},
					},
				);
			}

			expect(
				{
					stateCalls,
					notifications: getNotifications().map((notification) => (
					{
						sessionId: notification.sessionId,
						notificationType: notification.notificationType,
					})),
				},
			).toStrictEqual(
				{
					stateCalls: [],
					notifications: [
						{
							sessionId: "parent-test-100",
							notificationType: "permission_prompt",
						},
					],
				},
			);
			clearAllNotifications();
		});

		it("Stop keeps live subagents that are still running as background tasks and stores the tasks", async () =>
		{
			const broadcasts: Broadcast[] = [];
			const {store, backgroundTaskCalls} = makeStore();
			vi.spyOn(Date, "now").mockReturnValue(Date.UTC(1999, 11, 31));
			for (const agentId of ["alice", "bob"])
			{
				await dispatchHookEvent(
					{
						event:
						{
							...parentEvent,
							hook_event_name: "SubagentStart",
							agent_type: "Explore",
							agent_id: agentId,
							agent_config:
							{
								description: `Inspect ${agentId}`,
							},
						},
						db: db.index,
						store,
						broadcast: () =>
						{
						},
						reportHerdrState: () =>
						{
						},
					},
				);
			}

			await dispatchHookEvent(
				{
					event:
					{
						...parentEvent,
						hook_event_name: "Stop",
						background_tasks: [
							{
								id: "alice",
								type: "local_agent",
								status: "running",
								description: "Inspect alice",
								agent_type: "Explore",
							},
						],
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					reportHerdrState: () =>
					{
					},
				},
			);

			expect(
				{
					stopped: broadcasts.filter((broadcast) => broadcast.type === DOMAIN_EVENTS.SUBAGENT_STOPPED),
					backgroundTaskCalls,
				},
			).toStrictEqual(
				{
					stopped: [
						{
							type: DOMAIN_EVENTS.SUBAGENT_STOPPED,
							data:
							{
								sessionId: "parent-test-100",
								agentType: "Explore",
								agentId: "agent-bob",
								endedAt: "1999-12-31T00:00:00.000Z",
							},
						},
					],
					backgroundTaskCalls: [
						{
							sessionId: "parent-test-100",
							backgroundTasks: [
								{
									id: "alice",
									type: "local_agent",
									status: "running",
									description: "Inspect alice",
									agentType: "Explore",
								},
							],
						},
					],
				},
			);
		});
	});

	it("CwdChanged updates the active-session store cwd and broadcasts SESSION_CWD_CHANGED", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, activeCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "CwdChanged",
					session_id: "abc-123",
					transcript_path: "/Users/u/.claude/projects/-h-u-p/abc-123.jsonl",
					cwd: "/Users/u/projects/app",
					old_cwd: "/Users/u/projects/app",
					new_cwd: "/Users/u/projects/other-app",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(activeCalls).toStrictEqual([
			{
				sessionId: "abc-123",
				meta:
				{
					cwd: "/Users/u/projects/other-app",
				},
			},
		]);
		const changed = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_CWD_CHANGED);
		if (!changed) throw new Error("Expected session:cwd-changed broadcast");
		expect(changed.data).toStrictEqual(
			{
				sessionId: "abc-123",
				oldCwd: "/Users/u/projects/app",
				newCwd: "/Users/u/projects/other-app",
			},
		);
	});

	it("InstructionsLoaded broadcasts INSTRUCTIONS_LOADED with the full payload and touches the session", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "InstructionsLoaded",
					session_id: "abc-123",
					transcript_path: "/Users/u/.claude/projects/-h-u-p/abc-123.jsonl",
					cwd: "/Users/u/projects/app",
					file_path: "/Users/u/projects/app/CLAUDE.md",
					memory_type: "project",
					load_reason: "session_start",
					globs: ["**/*.ts"],
					trigger_file_path: "/Users/u/projects/app/CLAUDE.md",
					parent_file_path: "/Users/u/projects/app/CLAUDE.md",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		const loaded = broadcasts.find((b) => b.type === DOMAIN_EVENTS.INSTRUCTIONS_LOADED);
		if (!loaded) throw new Error("Expected instructions:loaded broadcast");
		expect(loaded.data).toStrictEqual(
			{
				sessionId: "abc-123",
				filePath: "/Users/u/projects/app/CLAUDE.md",
				memoryType: "project",
				loadReason: "session_start",
				globs: ["**/*.ts"],
				triggerFilePath: "/Users/u/projects/app/CLAUDE.md",
				parentFilePath: "/Users/u/projects/app/CLAUDE.md",
			},
		);
	});

	it("InstructionsLoaded with only required file_path emits undefined optional fields", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "InstructionsLoaded",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					file_path: "/Users/u/.claude/CLAUDE.md",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		const loaded = broadcasts.find((b) => b.type === DOMAIN_EVENTS.INSTRUCTIONS_LOADED);
		if (!loaded) throw new Error("Expected instructions:loaded broadcast");
		expect(loaded.data).toStrictEqual(
			{
				sessionId: "abc-123",
				filePath: "/Users/u/.claude/CLAUDE.md",
				memoryType: undefined,
				loadReason: undefined,
				globs: undefined,
				triggerFilePath: undefined,
				parentFilePath: undefined,
			},
		);
	});

	it("ConfigChange broadcasts CONFIG_CHANGED with sessionId, configSource, and changedFields", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "ConfigChange",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					config_source: "user_settings",
					changed_fields: ["hooks.PostToolUse", "permissions.allow"],
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		const changed = broadcasts.find((b) => b.type === DOMAIN_EVENTS.CONFIG_CHANGED);
		if (!changed) throw new Error("Expected config:changed broadcast");
		expect(changed.data).toStrictEqual(
			{
				sessionId: "abc-123",
				configSource: "user_settings",
				changedFields: ["hooks.PostToolUse", "permissions.allow"],
			},
		);
		expect(broadcasts.find((b) => b.type === SSE_EVENTS.CONTENT_UPDATED)).toBeUndefined();
	});

	it.each([
		{
			config_source: "skills" as const,
		},
		{
			source: "skills" as const,
			file_path: "/tmp/skills/example/SKILL.md",
		},
	])(
		"ConfigChange from skills (%o) additionally broadcasts CONTENT_UPDATED for the plugins view",
		async (sourceFields) =>
		{
			const broadcasts: Broadcast[] = [];
			const {store} = makeStore();
			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "ConfigChange",
						session_id: "abc-123",
						transcript_path: "/tmp/abc-123.jsonl",
						cwd: "/tmp",
						...sourceFields,
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					reportHerdrState: () =>
					{
					},
				},
			);

			const changed = broadcasts.find((b) => b.type === DOMAIN_EVENTS.CONFIG_CHANGED);
			if (!changed) throw new Error("Expected config:changed broadcast");
			expect(changed.data).toStrictEqual(
				{
					sessionId: "abc-123",
					configSource: "skills",
					changedFields: [],
				},
			);
			const content = broadcasts.find((b) => b.type === SSE_EVENTS.CONTENT_UPDATED);
			if (!content) throw new Error("Expected content:updated broadcast for skills source");
			expect(content.data).toStrictEqual({});
		},
	);

	it("MessageDisplay broadcasts MESSAGE_DISPLAYED with sessionId, message, and messageId", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "MessageDisplay",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					message: "Here is the answer you asked for.",
					message_id: "msg_018a7f9b2c3d4e5f",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		const displayed = broadcasts.find((b) => b.type === DOMAIN_EVENTS.MESSAGE_DISPLAYED);
		if (!displayed) throw new Error("Expected message:displayed broadcast");
		expect(displayed.data).toStrictEqual(
			{
				sessionId: "abc-123",
				message: "Here is the answer you asked for.",
				messageId: "msg_018a7f9b2c3d4e5f",
			},
		);
	});

	it("MessageDisplay accepts payloads missing the optional message and messageId fields", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "MessageDisplay",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		const displayed = broadcasts.find((b) => b.type === DOMAIN_EVENTS.MESSAGE_DISPLAYED);
		if (!displayed) throw new Error("Expected message:displayed broadcast");
		expect(displayed.data).toStrictEqual(
			{
				sessionId: "abc-123",
				message: undefined,
				messageId: undefined,
			},
		);
	});

	it("TaskCreated broadcasts the domain TASK_CREATED event", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "TaskCreated",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					task_id: "task-002",
					task_subject: "Ship feature",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		const created = broadcasts.filter((b) => b.type === DOMAIN_EVENTS.TASK_CREATED);
		expect(created.length).toBe(1);
		expect(created[0]!.data).toStrictEqual(
			{
				taskId: "task-002",
				subject: "Ship feature",
			},
		);
	});

	it("TaskCompleted broadcasts the domain TASK_COMPLETED event", async () =>
	{
		const broadcasts: Broadcast[] = [];
		const {store, touchedCalls} = makeStore();
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "TaskCompleted",
					session_id: "abc-123",
					transcript_path: "/tmp/abc-123.jsonl",
					cwd: "/tmp",
					task_id: "task-001",
					task_subject: "Build auth",
				},
				db: db.index,
				store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);

		expect(touchedCalls).toStrictEqual(["abc-123"]);
		const completed = broadcasts.filter((b) => b.type === DOMAIN_EVENTS.TASK_COMPLETED);
		expect(completed.length).toBe(1);
		expect(completed[0]!.data).toStrictEqual(
			{
				taskId: "task-001",
				subject: "Build auth",
			},
		);
	});

	describe("PostToolUse fast path", () =>
	{
		function makeDirs(): import("../src/lib/hook-dispatcher").HookDispatchDirs
		{
			return {
				projectsDir: join(testDir, "projects"),
				plansDir: join(testDir, "plans"),
				tasksDir: join(testDir, "tasks"),
				commandsDir: join(testDir, "commands"),
				pluginsDir: join(testDir, "plugins", "cache"),
				statuslineDir: join(testDir, "statusline"),
			};
		}

		it("keys hook-side transcript and memory indexing by the same real path the watcher reports under a symlinked ~/.claude", async () =>
		{
			const realClaude = join(realpathSync(testDir), "real");
			const linkedClaude = join(testDir, "link");
			const realProjectDir = join(realClaude, "projects", "-home-alice-app");
			mkdirSync(
				join(realProjectDir, "memory"),
				{
					recursive: true,
				},
			);
			symlinkSync(realClaude, linkedClaude);
			const realTranscript = join(realProjectDir, "alice-session.jsonl");
			const realMemory = join(realProjectDir, "memory", "alice-memory.md");
			writeFileSync(
				realTranscript,
				`${JSON.stringify(
					{
						type: "user",
						sessionId: "alice-session",
						uuid: "alice-uuid-1",
						timestamp: "1999-12-31T00:00:00.000Z",
						cwd: "/home/alice/app",
						message:
						{
							role: "user",
							content: "Hello",
						},
					},
				)}\n`,
			);
			writeFileSync(realMemory, "# Alice memory\n");
			const dirs =
			{
				projectsDir: join(linkedClaude, "projects"),
				plansDir: join(linkedClaude, "plans"),
				tasksDir: join(linkedClaude, "tasks"),
				commandsDir: join(linkedClaude, "commands"),
				pluginsDir: join(linkedClaude, "plugins", "cache"),
				statuslineDir: join(linkedClaude, "statusline"),
			};
			const {store} = makeStore();

			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUse",
						session_id: "alice-session",
						transcript_path: join(dirs.projectsDir, "-home-alice-app", "alice-session.jsonl"),
						cwd: "/home/alice/app",
						tool_name: "Write",
						tool_input:
						{
							file_path: join(dirs.projectsDir, "-home-alice-app", "memory", "alice-memory.md"),
							content: "# Alice memory\n",
						},
					},
					db: db.index,
					store,
					broadcast: () =>
					{
					},
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);
			// The recursive watcher reports the same files under their real paths.
			await indexFile(db.index, realTranscript, dirs.projectsDir, dirs.plansDir);
			await indexFile(db.index, realMemory, dirs.projectsDir, dirs.plansDir);

			expect(
				{
					indexedFiles: db.index
						.select(
							{
								path: schema.indexedFiles.path,
							},
						)
						.from(schema.indexedFiles)
						.all()
						.map((row) => row.path)
						.filter((path) => path.endsWith(".jsonl")),
					sessionFilePaths: db.index
						.select(
							{
								filePath: schema.sessions.filePath,
							},
						)
						.from(schema.sessions)
						.all()
						.map((row) => row.filePath),
					memoryFilePaths: db.index
						.select(
							{
								filePath: schema.memories.filePath,
							},
						)
						.from(schema.memories)
						.all()
						.map((row) => row.filePath),
				},
			).toStrictEqual(
				{
					indexedFiles: [realTranscript],
					sessionFilePaths: [realTranscript],
					memoryFilePaths: [realMemory],
				},
			);
		});

		it("Edit on a plan markdown file indexes the file and broadcasts plan:changed", async () =>
		{
			const dirs = makeDirs();
			mkdirSync(
				dirs.plansDir,
				{
					recursive: true,
				},
			);
			const planFilename = "2026-05-20-test-plan.md";
			const planPath = join(dirs.plansDir, planFilename);
			writeFileSync(planPath, "# Test Plan Title\n\nBody.\n");

			const broadcasts: Broadcast[] = [];
			const {store} = makeStore();

			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUse",
						session_id: "abc-123",
						transcript_path: "/tmp/missing.jsonl",
						cwd: "/tmp",
						tool_name: "Edit",
						tool_input:
						{
							file_path: planPath,
							old_string: "Body.",
							new_string: "New body.",
						},
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);

			const planChanged = broadcasts.find((b) => b.type === DOMAIN_EVENTS.PLAN_CHANGED);
			if (!planChanged) throw new Error("Expected plan:changed broadcast");
			const plan = (
				planChanged.data as
				{
					plan:
					{
						filename: string;
						title: string;
						mtime: string;
					};
				}
			).plan;
			expect(plan.filename).toBe(planFilename);
			expect(plan.title).toBe("Test Plan Title");
			expect(typeof plan.mtime).toBe("string");
		});

		it("Write on a task json file indexes the task and broadcasts task:changed", async () =>
		{
			const dirs = makeDirs();
			const projectDir = "sample-project";
			const tasksProjectDir = join(dirs.tasksDir, projectDir);
			mkdirSync(
				tasksProjectDir,
				{
					recursive: true,
				},
			);
			const taskId = "task-007";
			const taskPath = join(tasksProjectDir, `${taskId}.json`);
			writeFileSync(
				taskPath,
				JSON.stringify(
					{
						id: taskId,
						subject: "Ship the thing",
						description: "desc",
						status: "in_progress",
						blocks: [],
						blockedBy: [],
					},
				),
			);

			const broadcasts: Broadcast[] = [];
			const {store, touchedCalls} = makeStore();

			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUse",
						session_id: "abc-123",
						transcript_path: "/tmp/missing.jsonl",
						cwd: "/tmp",
						tool_name: "Write",
						tool_input:
						{
							file_path: taskPath,
							content: "{}",
						},
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);

			expect(touchedCalls).toStrictEqual(["abc-123"]);
			const taskChanged = broadcasts.find((b) => b.type === DOMAIN_EVENTS.TASK_CHANGED);
			if (!taskChanged) throw new Error("Expected task:changed broadcast");
			expect(taskChanged.data).toStrictEqual(
				{
					task:
					{
						taskId,
						projectDir,
						subject: "Ship the thing",
						description: "desc",
						status: "in_progress",
						activeForm: null,
						owner: null,
						blocks: [],
						blockedBy: [],
					},
				},
			);
		});

		it("Edit on an unrelated path emits no domain delta but still touches session", async () =>
		{
			const dirs = makeDirs();
			const broadcasts: Broadcast[] = [];
			const {store, touchedCalls} = makeStore();

			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUse",
						session_id: "abc-123",
						transcript_path: "/tmp/missing.jsonl",
						cwd: "/tmp",
						tool_name: "Edit",
						tool_input:
						{
							file_path: join(testDir, "unrelated", "note.md"),
							old_string: "a",
							new_string: "b",
						},
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);

			expect(touchedCalls).toStrictEqual(["abc-123"]);
			const domain = broadcasts.find(
				(b) =>
					b.type === DOMAIN_EVENTS.PLAN_CHANGED ||
					b.type === DOMAIN_EVENTS.TASK_CHANGED ||
					b.type === DOMAIN_EVENTS.MEMORY_CHANGED,
			);
			expect(domain).toBeUndefined();
		});

		it("PreToolUse broadcasts SESSION_TOOL_PENDING with toolName and toolUseId", async () =>
		{
			const broadcasts: Broadcast[] = [];
			const {store, touchedCalls} = makeStore();
			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PreToolUse",
						session_id: "abc-123",
						transcript_path: "/tmp/abc-123.jsonl",
						cwd: "/tmp",
						tool_name: "Bash",
						tool_use_id: "toolu_abc",
						tool_input:
						{
							command: "ls",
						},
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					reportHerdrState: () =>
					{
					},
				},
			);

			expect(touchedCalls).toStrictEqual(["abc-123"]);
			const pending = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_TOOL_PENDING);
			if (!pending) throw new Error("Expected session:tool-pending broadcast");
			expect(pending.data).toStrictEqual(
				{
					sessionId: "abc-123",
					toolName: "Bash",
					toolUseId: "toolu_abc",
				},
			);
		});

		it("PostToolUseFailure broadcasts SESSION_TOOL_FAILED with toolName, toolUseId, error", async () =>
		{
			const broadcasts: Broadcast[] = [];
			const {store, touchedCalls} = makeStore();
			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUseFailure",
						session_id: "abc-123",
						transcript_path: "/tmp/abc-123.jsonl",
						cwd: "/tmp",
						tool_name: "Bash",
						tool_use_id: "toolu_fail_01",
						tool_input:
						{
							command: "exit 1",
						},
						error: "Command exited with status 1",
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					reportHerdrState: () =>
					{
					},
				},
			);

			expect(touchedCalls).toStrictEqual(["abc-123"]);
			const failed = broadcasts.find((b) => b.type === DOMAIN_EVENTS.SESSION_TOOL_FAILED);
			if (!failed) throw new Error("Expected session:tool-failed broadcast");
			expect(failed.data).toStrictEqual(
				{
					sessionId: "abc-123",
					toolName: "Bash",
					toolUseId: "toolu_fail_01",
					error: "Command exited with status 1",
				},
			);
		});

		it("PostToolUse with a transcript_path broadcasts session:lines-appended for new lines only", async () =>
		{
			const dirs = makeDirs();
			const projectId = "-Users-craig-projects-app";
			const projectDir = join(dirs.projectsDir, projectId);
			mkdirSync(
				projectDir,
				{
					recursive: true,
				},
			);
			const sessionId = "abc-123";
			const transcriptPath = join(projectDir, `${sessionId}.jsonl`);
			const line1 = JSON.stringify(
				{
					type: "user",
					message: "hello",
				},
			);
			const line2 = JSON.stringify(
				{
					type: "assistant",
					message: "world",
				},
			);
			writeFileSync(transcriptPath, line1 + "\n" + line2 + "\n");

			const broadcasts: Broadcast[] = [];
			const {store} = makeStore();
			const state: import("../src/lib/hook-dispatcher").HookDispatchState =
			{
				jsonlOffsets: new Map(),
			};

			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUse",
						session_id: sessionId,
						transcript_path: transcriptPath,
						cwd: "/tmp",
						tool_name: "Bash",
						tool_input:
						{
							command: "echo hi",
						},
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					dirs,
					state,
					reportHerdrState: () =>
					{
					},
				},
			);

			const linesAppended = broadcasts.filter((b) => b.type === DOMAIN_EVENTS.SESSION_LINES_APPENDED);
			expect(linesAppended).toStrictEqual([
				{
					type: DOMAIN_EVENTS.SESSION_LINES_APPENDED,
					data:
					{
						sessionId,
						lines: [JSON.parse(line1), JSON.parse(line2)],
						startByteOffset: 0,
						nextByteOffset: statSync(transcriptPath).size,
						writtenAt: Math.trunc(statSync(transcriptPath).mtimeMs),
					},
				},
			]);

			// Second event with no new content -- no broadcast.
			broadcasts.length = 0;
			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUse",
						session_id: sessionId,
						transcript_path: transcriptPath,
						cwd: "/tmp",
						tool_name: "Bash",
						tool_input:
						{
							command: "echo hi",
						},
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					dirs,
					state,
					reportHerdrState: () =>
					{
					},
				},
			);

			expect(broadcasts.filter((b) => b.type === DOMAIN_EVENTS.SESSION_LINES_APPENDED).length).toBe(0);
		});

		it("after a restart, PostToolUse broadcasts only the lines appended since the transcript was indexed", async () =>
		{
			const dirs = makeDirs();
			const projectId = "-Users-craig-projects-app";
			const projectDir = join(dirs.projectsDir, projectId);
			mkdirSync(
				projectDir,
				{
					recursive: true,
				},
			);
			const sessionId = "restart-123";
			const transcriptPath = join(projectDir, `${sessionId}.jsonl`);
			const history = Array.from(
				{
					length: 50,
				},
				(_, index) =>
					JSON.stringify(
						{
							type: "user",
							uuid: `history-${index}`,
							message: `turn ${index}`,
						},
					),
			);
			writeFileSync(transcriptPath, history.map((line) => line + "\n").join(""));
			await indexFile(db.index, transcriptPath, dirs.projectsDir);
			const appended =
			{
				type: "assistant",
				uuid: "after-restart",
				message: "fresh",
			};
			appendFileSync(transcriptPath, JSON.stringify(appended) + "\n");

			const broadcasts: Broadcast[] = [];
			const {store} = makeStore();
			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUse",
						session_id: sessionId,
						transcript_path: transcriptPath,
						cwd: "/tmp",
						tool_name: "Bash",
						tool_input:
						{
							command: "echo hi",
						},
					},
					db: db.index,
					store,
					broadcast: (type, data) =>
						broadcasts.push(
							{
								type,
								data,
							},
						),
					dirs,
					state:
					{
						jsonlOffsets: new Map(),
					},
					reportHerdrState: () =>
					{
					},
				},
			);

			expect(broadcasts.filter((b) => b.type === DOMAIN_EVENTS.SESSION_LINES_APPENDED)).toStrictEqual([
				{
					type: DOMAIN_EVENTS.SESSION_LINES_APPENDED,
					data:
					{
						sessionId,
						lines: [appended],
						startByteOffset: Buffer.byteLength(history.map((line) => line + "\n").join("")),
						nextByteOffset: statSync(transcriptPath).size,
						writtenAt: Math.trunc(statSync(transcriptPath).mtimeMs),
					},
				},
			]);
		});
	});

	describe("dedupe between hook fast-path and watcher trailing broadcast", () =>
	{
		// The dedupe window is 500ms of wall clock, and a cold import of the watcher under heavy load took longer,
		// so the trailing call landed outside it. Freeze Date so the test checks the dedupe, not the machine's speed.
		beforeEach(() =>
		{
			vi.useFakeTimers(
				{
					toFake: ["Date"],
					now: new Date("2026-05-20T12:00:00Z"),
				},
			);
		});
		afterEach(() =>
		{
			vi.useRealTimers();
		});

		function setUpSharedTranscript(sessionId: string)
		{
			const root = realpathSync(testDir);
			const dirs =
			{
				projectsDir: join(root, "projects"),
				plansDir: join(root, "plans"),
				tasksDir: join(root, "tasks"),
				commandsDir: join(root, "commands"),
				pluginsDir: join(root, "plugins", "cache"),
				statuslineDir: join(root, "statusline"),
			};
			const projectDir = join(dirs.projectsDir, "-Users-craig-projects-shared");
			mkdirSync(
				projectDir,
				{
					recursive: true,
				},
			);
			const transcriptPath = join(projectDir, `${sessionId}.jsonl`);
			const line = (n: number) => (
			{
				type: "summary",
				summary: `Summary ${n}`,
			});
			const broadcasts: Broadcast[] = [];
			const broadcast = (type: string, data: Record<string, unknown>): void =>
			{
				broadcasts.push(
					{
						type,
						data,
					},
				);
			};
			const hookEvent: HookEvent =
			{
				hook_event_name: "PostToolUse",
				session_id: sessionId,
				transcript_path: transcriptPath,
				cwd: "/tmp",
				tool_name: "Bash",
				tool_input:
				{
					command: "echo hi",
				},
			};
			const appendedLines = () =>
				broadcasts.filter((b) => b.type === DOMAIN_EVENTS.SESSION_LINES_APPENDED).map((b) => b.data["lines"]);
			return {
				dirs,
				transcriptPath,
				line,
				broadcast,
				hookEvent,
				appendedLines,
			};
		}

		it("broadcasts each uuid-less transcript line once across watcher, hook and watcher appends", async () =>
		{
			const {__testing: dedupeTesting} = await import("../src/lib/update-dedupe");
			dedupeTesting.clear();
			const {processJsonlAppend} = await import("../src/lib/watcher");
			const {sharedJsonlOffsets} = await import("../src/lib/jsonl-append-reader");
			const {dirs, transcriptPath, line, broadcast, hookEvent, appendedLines} =
				setUpSharedTranscript("shared-offsets");
			const {store} = makeStore();
			const watcherDirs =
			{
				projectsDir: dirs.projectsDir,
				plansDir: dirs.plansDir,
			};

			writeFileSync(transcriptPath, JSON.stringify(line(1)) + "\n");
			await processJsonlAppend(db.index, transcriptPath, sharedJsonlOffsets, broadcast, watcherDirs);
			appendFileSync(transcriptPath, JSON.stringify(line(2)) + "\n");
			await dispatchHookEvent(
				{
					event: hookEvent,
					db: db.index,
					store,
					broadcast,
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);
			appendFileSync(transcriptPath, JSON.stringify(line(3)) + "\n");
			await processJsonlAppend(db.index, transcriptPath, sharedJsonlOffsets, broadcast, watcherDirs);

			expect(appendedLines()).toStrictEqual([[line(1)], [line(2)], [line(3)]]);
		});

		it("serializes overlapping hook and watcher reads of one transcript so each line broadcasts once", async () =>
		{
			const {__testing: dedupeTesting} = await import("../src/lib/update-dedupe");
			dedupeTesting.clear();
			const {processJsonlAppend} = await import("../src/lib/watcher");
			const {sharedJsonlOffsets} = await import("../src/lib/jsonl-append-reader");
			const {dirs, transcriptPath, line, broadcast, hookEvent, appendedLines} =
				setUpSharedTranscript("overlapping-reads");
			const {store} = makeStore();
			const watcherDirs =
			{
				projectsDir: dirs.projectsDir,
				plansDir: dirs.plansDir,
			};

			writeFileSync(transcriptPath, JSON.stringify(line(1)) + "\n");
			const first = processJsonlAppend(db.index, transcriptPath, sharedJsonlOffsets, broadcast, watcherDirs);
			appendFileSync(transcriptPath, JSON.stringify(line(2)) + "\n");
			const second = dispatchHookEvent(
				{
					event: hookEvent,
					db: db.index,
					store,
					broadcast,
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);
			await Promise.all([first, second]);

			expect(appendedLines().flat()).toStrictEqual([line(1), line(2)]);
			expect(sharedJsonlOffsets.get(transcriptPath)).toBe(statSync(transcriptPath).size);
		});

		it("only broadcasts plan:changed once when PostToolUse fires then watcher trails", async () =>
		{
			const {__testing: dedupeTesting} = await import("../src/lib/update-dedupe");
			dedupeTesting.clear();

			const dirs =
			{
				projectsDir: join(testDir, "projects"),
				plansDir: join(testDir, "plans"),
				tasksDir: join(testDir, "tasks"),
				commandsDir: join(testDir, "commands"),
				pluginsDir: join(testDir, "plugins", "cache"),
				statuslineDir: join(testDir, "statusline"),
			};
			mkdirSync(
				dirs.plansDir,
				{
					recursive: true,
				},
			);
			const planFilename = "2026-05-20-dedupe-plan.md";
			const planPath = join(dirs.plansDir, planFilename);
			writeFileSync(planPath, "# Dedupe Plan\n\nBody.\n");

			const broadcasts: Broadcast[] = [];
			const broadcast = (type: string, data: Record<string, unknown>): void =>
			{
				broadcasts.push(
					{
						type,
						data,
					},
				);
			};
			const {store} = makeStore();

			// 1. Hook fast-path broadcasts plan:changed.
			await dispatchHookEvent(
				{
					event:
					{
						hook_event_name: "PostToolUse",
						session_id: "abc-123",
						transcript_path: "/tmp/missing.jsonl",
						cwd: "/tmp",
						tool_name: "Edit",
						tool_input:
						{
							file_path: planPath,
							old_string: "Body.",
							new_string: "New.",
						},
					},
					db: db.index,
					store,
					broadcast,
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);

			// 2. Simulate the chokidar trailing broadcast for the same file.
			const {__testing: watcherTesting} = await import("../src/lib/watcher");
			await watcherTesting.handlePlanMdChange(db.index, planPath, dirs.projectsDir, dirs.plansDir, broadcast);

			const planChanged = broadcasts.filter((b) => b.type === DOMAIN_EVENTS.PLAN_CHANGED);
			expect(planChanged.length).toBe(1);
		});

		it("only broadcasts task:changed once when PostToolUse fires then a second identical call trails", async () =>
		{
			const {__testing: dedupeTesting} = await import("../src/lib/update-dedupe");
			dedupeTesting.clear();

			const dirs =
			{
				projectsDir: join(testDir, "projects"),
				plansDir: join(testDir, "plans"),
				tasksDir: join(testDir, "tasks"),
				commandsDir: join(testDir, "commands"),
				pluginsDir: join(testDir, "plugins", "cache"),
				statuslineDir: join(testDir, "statusline"),
			};
			const projectDir = "sample-project";
			const tasksProjectDir = join(dirs.tasksDir, projectDir);
			mkdirSync(
				tasksProjectDir,
				{
					recursive: true,
				},
			);
			const taskId = "task-dd-001";
			const taskPath = join(tasksProjectDir, `${taskId}.json`);
			writeFileSync(
				taskPath,
				JSON.stringify(
					{
						id: taskId,
						subject: "Dedupe me",
						description: "desc",
						status: "in_progress",
						blocks: [],
						blockedBy: [],
					},
				),
			);

			const broadcasts: Broadcast[] = [];
			const broadcast = (type: string, data: Record<string, unknown>): void =>
			{
				broadcasts.push(
					{
						type,
						data,
					},
				);
			};
			const {store} = makeStore();

			const event: HookEvent =
			{
				hook_event_name: "PostToolUse",
				session_id: "abc-123",
				transcript_path: "/tmp/missing.jsonl",
				cwd: "/tmp",
				tool_name: "Write",
				tool_input:
				{
					file_path: taskPath,
					content: "{}",
				},
			};

			await dispatchHookEvent(
				{
					event,
					db: db.index,
					store,
					broadcast,
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);
			// Fire the same hook again -- simulates the watcher's trailing broadcast
			// for the same task file with the same status signal.
			await dispatchHookEvent(
				{
					event,
					db: db.index,
					store,
					broadcast,
					dirs,
					reportHerdrState: () =>
					{
					},
				},
			);

			const taskChanged = broadcasts.filter((b) => b.type === DOMAIN_EVENTS.TASK_CHANGED);
			expect(taskChanged.length).toBe(1);
		});
	});
});

describe("dispatchHookEvent for the turn-failure, denial, model-switch and elicitation events", () =>
{
	async function dispatch(event: HookEvent, harness = makeStore())
	{
		const broadcasts: Broadcast[] = [];
		await dispatchHookEvent(
			{
				event,
				db: db.index,
				store: harness.store,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				reportHerdrState: () =>
				{
				},
			},
		);
		return {
			broadcasts,
			...harness,
		};
	}

	function storedNotifications()
	{
		return getNotifications().map(({sessionId, message, title, notificationType}) => (
		{
			sessionId,
			message,
			title,
			notificationType,
		}));
	}

	it("StopFailure ends the turn idle and persists a turn-failed notification with the error text", async () =>
	{
		clearAllNotifications();
		const {stateCalls, touchedCalls} = await dispatch(stopFailureFixture);
		expect(
			{
				stateCalls,
				touchedCalls,
				notifications: storedNotifications(),
			},
		).toStrictEqual(
			{
				stateCalls: [
					{
						sessionId: "abc-123",
						state: "idle",
					},
				],
				touchedCalls: ["abc-123"],
				notifications: [
					{
						sessionId: "abc-123",
						message: stopFailureFixture.last_assistant_message,
						title: "Turn failed: model_not_found",
						notificationType: "turn_failed",
					},
				],
			},
		);
	});

	it("StopFailure clears a standing permission prompt, since the turn that asked has ended", async () =>
	{
		clearAllNotifications();
		addNotification(
			db.index,
			{
				sessionId: "abc-123",
				cwd: "/Users/u/projects/app",
				message: "Claude needs your permission to use Bash",
				notificationType: "permission_prompt",
			},
		);
		await dispatch(stopFailureRateLimitFixture);
		expect(storedNotifications()).toStrictEqual([
			{
				sessionId: "abc-123",
				message: "API Error: Rate limit reached",
				title: "Turn failed: rate_limit",
				notificationType: "turn_failed",
			},
		]);
	});

	it("PermissionDenied resolves its own ask and drops the permission-prompt notification", async () =>
	{
		clearAllNotifications();
		const harness = makeStore();
		harness.store.markSessionActive(
			"abc-123",
			{
				cwd: "/Users/u/projects/app",
			},
		);
		const denied = bashAsk(permissionDeniedFixture.tool_input);
		const sibling = bashAsk(
			{
				command: "ls",
			},
		);
		harness.store.setPendingPermissionRequests("abc-123", [denied, sibling]);
		addNotification(
			db.index,
			{
				sessionId: "abc-123",
				cwd: "/Users/u/projects/app",
				message: "Claude needs your permission to use Bash",
				notificationType: "permission_prompt",
			},
		);
		const {pendingPermissionCalls, touchedCalls, broadcasts} = await dispatch(permissionDeniedFixture, harness);
		expect(
			{
				pendingPermissionCalls,
				touchedCalls,
				notifications: storedNotifications(),
				broadcastTypes: broadcasts.map((b) => b.type),
			},
		).toStrictEqual(
			{
				pendingPermissionCalls: [
					{
						sessionId: "abc-123",
						requests: [denied, sibling],
					},
					{
						sessionId: "abc-123",
						requests: [sibling],
					},
				],
				touchedCalls: ["abc-123"],
				notifications: [],
				broadcastTypes: [],
			},
		);
	});

	it("keeps every open PermissionRequest until its own call resolves it or the turn ends", async () =>
	{
		vi.spyOn(Date, "now").mockReturnValue(PERMISSION_ASKED_AT);
		const harness = makeStore();
		harness.store.markSessionActive(
			"abc-123",
			{
				cwd: "/Users/u/projects/app",
			},
		);
		const base =
		{
			session_id: "abc-123",
			transcript_path: "/Users/u/.claude/projects/app/abc-123.jsonl",
			cwd: "/Users/u/projects/app",
		} as const;
		const webFetch = (url: string, agentId: string | null = null) => (
		{
			toolName: "WebFetch",
			toolInput:
			{
				url,
				prompt: "Summarize",
			},
			agentId,
			suggestions: [],
			receivedAt: PERMISSION_ASKED_AT,
		});
		const asked = (url: string, agentId?: string): HookEvent => (
		{
			...base,
			...(agentId === undefined
				? {}
				:
					{
						agent_id: agentId,
						agent_type: "general-purpose",
					}),
			hook_event_name: "PermissionRequest",
			tool_name: "WebFetch",
			tool_input:
			{
				url,
				prompt: "Summarize",
			},
		});
		const lengths: number[][] = [];
		const run = async (events: HookEvent[]) =>
		{
			for (const event of events) await dispatch(event, harness);
			lengths.push(harness.pendingPermissionCalls.map((call) => call.requests.length));
		};
		await run([asked("https://a"), asked("https://b")]);
		const two = harness.pendingPermissionCalls.at(-1)?.requests;
		await run([
			{
				...base,
				hook_event_name: "PostToolUse",
				tool_name: "WebFetch",
				tool_use_id: "toolu_a",
				tool_input:
				{
					url: "https://a",
					prompt: "Summarize",
				},
				tool_response:
				{
					bytes: 1,
					code: 200,
					codeText: "OK",
					result: "ok",
					durationMs: 1,
					url: "https://a",
				},
			},
			asked("https://b"),
			asked("https://c", "agent-x"),
		]);
		const afterResolve = harness.pendingPermissionCalls.at(-1)?.requests;
		await run([
			{
				...base,
				hook_event_name: "UserPromptSubmit",
				prompt: "next",
			},
		]);
		expect(
			{
				two,
				afterResolve,
				lengths,
			},
		).toStrictEqual(
			{
				two: [webFetch("https://a"), webFetch("https://b")],
				afterResolve: [webFetch("https://b"), webFetch("https://c", "agent-x")],
				// A duplicate ask changes nothing, so it records no call.
				lengths: [
					[1, 2],
					[1, 2, 1, 2],
					[1, 2, 1, 2, 0],
				],
			},
		);
	});

	it("a background subagent's PostToolUse and SubagentStop keep the parent's pending permission request and prompt", async () =>
	{
		clearAllNotifications();
		const harness = makeStore();
		harness.store.markSessionActive(
			"abc-123",
			{
				cwd: "/Users/u/projects/app",
			},
		);
		// The main thread asks about the same command the subagent runs.
		const mainAsk = bashAsk(
			{
				command: "true",
			},
		);
		harness.store.setPendingPermissionRequests("abc-123", [mainAsk]);
		addNotification(
			db.index,
			{
				sessionId: "abc-123",
				cwd: "/Users/u/projects/app",
				message: "Claude needs your permission to use Bash",
				notificationType: "permission_prompt",
			},
		);
		const subagent =
		{
			session_id: "abc-123",
			transcript_path: "/Users/u/.claude/projects/app/abc-123.jsonl",
			cwd: "/Users/u/projects/app",
			agent_id: "agent-bob",
			agent_type: "general-purpose",
		} as const;
		await dispatch(
			{
				...subagent,
				hook_event_name: "PostToolUse",
				tool_name: "Bash",
				tool_use_id: "toolu_bob",
				tool_input:
				{
					command: "true",
				},
				tool_response:
				{
					stdout: "",
					stderr: "",
					interrupted: false,
					isImage: false,
				},
			},
			harness,
		);
		const {pendingPermissionCalls} = await dispatch(
			{
				...subagent,
				hook_event_name: "SubagentStop",
				stop_hook_active: false,
				agent_transcript_path: "/Users/u/.claude/projects/app/abc-123/subagents/agent-bob.jsonl",
			},
			harness,
		);
		expect(
			{
				pendingPermissionCalls,
				notificationTypes: storedNotifications().map((notification) => notification.notificationType),
			},
		).toStrictEqual(
			{
				pendingPermissionCalls: [
					{
						sessionId: "abc-123",
						requests: [mainAsk],
					},
				],
				notificationTypes: ["permission_prompt"],
			},
		);
	});

	it("PostModelSwitch broadcasts the new model as hook context", async () =>
	{
		const {broadcasts, touchedCalls} = await dispatch(postModelSwitchFixture);
		expect(
			{
				broadcasts,
				touchedCalls,
			},
		).toStrictEqual(
			{
				broadcasts: [
					{
						type: DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
						data:
						{
							sessionId: "abc-123",
							model: "claude-haiku-5-5",
							contextWindowSize: null,
						},
					},
				],
				touchedCalls: ["abc-123"],
			},
		);
	});

	it("Elicitation marks the session waiting and persists an input-request notification", async () =>
	{
		clearAllNotifications();
		const {stateCalls} = await dispatch(elicitationFormFixture);
		expect(
			{
				stateCalls,
				notifications: storedNotifications(),
			},
		).toStrictEqual(
			{
				stateCalls: [
					{
						sessionId: "abc-123",
						state: "waiting",
					},
				],
				notifications: [
					{
						sessionId: "abc-123",
						message: "Please provide your credentials",
						title: "my-mcp-server needs input",
						notificationType: "mcp_elicitation",
					},
				],
			},
		);
	});

	it("ElicitationResult resumes working and clears the input-request notification", async () =>
	{
		clearAllNotifications();
		const harness = makeStore();
		await dispatch(elicitationFormFixture, harness);
		const {stateCalls} = await dispatch(elicitationResultFixture, harness);
		expect(
			{
				stateCalls,
				notifications: storedNotifications(),
			},
		).toStrictEqual(
			{
				stateCalls: [
					{
						sessionId: "abc-123",
						state: "waiting",
					},
					{
						sessionId: "abc-123",
						state: "working",
					},
				],
				notifications: [],
			},
		);
	});
});

describe("dispatchHookEvent re-broadcasts the session summary when a working hook clears what it waited on", () =>
{
	const decoder = new TextDecoder();

	async function indexSession(sessionId: string)
	{
		const projectDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(join(projectDir, `${sessionId}.jsonl`), "");
		writeFileSync(
			join(projectDir, "sessions-index.json"),
			makeSessionsIndex([
				{
					sessionId,
					fullPath: join(projectDir, `${sessionId}.jsonl`),
					fileMtime: 946_598_400_000,
					firstPrompt: "Ship feature X",
					messageCount: 3,
					projectPath: "/Users/craig/projects/app",
				},
			]),
		);
		await indexSessionsIndex(db.index, projectDir, "-Users-craig-projects-app");
	}

	/** Record dispatcher broadcasts and global SSE broadcasts (notification:cleared) on one timeline. */
	async function dispatchAll(events: HookEvent[])
	{
		const timeline: Broadcast[] = [];
		const client =
		{
			enqueue: (chunk: Uint8Array) =>
			{
				const [eventLine, dataLine] = decoder.decode(chunk).split("\n");
				timeline.push(
					{
						type: (eventLine ?? "").replace("event: ", ""),
						data: JSON.parse((dataLine ?? "").replace("data: ", "")) as Record<string, unknown>,
					},
				);
			},
		} as unknown as ReadableStreamDefaultController;
		const {store} = makeStore();
		addClient(client);
		try
		{
			for (const event of events)
			{
				await dispatchHookEvent(
					{
						event,
						db: db.index,
						store,
						broadcast: (type, data) =>
							timeline.push(
								{
									type,
									data,
								},
							),
						reportHerdrState: () =>
						{
						},
					},
				);
			}
		}
		finally
		{
			removeClient(client);
		}
		return timeline;
	}

	it("PostToolUse after a permission prompt broadcasts session:updated without awaitingPermission before notification:cleared", async () =>
	{
		clearAllNotifications();
		const sessionId = "permission-cleared-601";
		await indexSession(sessionId);
		const base =
		{
			session_id: sessionId,
			transcript_path: `/tmp/${sessionId}.jsonl`,
			cwd: "/Users/craig/projects/app",
		};
		const timeline = await dispatchAll([
			{
				...base,
				hook_event_name: "SessionStart",
				source: "startup",
			},
			{
				...base,
				hook_event_name: "Notification",
				message: "Claude needs your permission to use Bash",
				notification_type: "permission_prompt",
			},
			{
				...base,
				hook_event_name: "PostToolUse",
				tool_name: "Bash",
				tool_input:
				{
					command: "ls",
				},
				tool_use_id: "toolu_601",
			},
		]);

		const relevant = timeline
			.filter((b) => b.type === DOMAIN_EVENTS.SESSION_UPDATED || b.type === DOMAIN_EVENTS.NOTIFICATION_CLEARED)
			.map((b) =>
			{
				if (b.type === DOMAIN_EVENTS.NOTIFICATION_CLEARED)
					return {
						type: b.type,
					};
				const session = b.data["session"] as
				{
					awaitingPermission?: boolean;
					state: string;
				};
				return {
					type: b.type,
					state: session.state,
					awaitingPermission: session.awaitingPermission,
				};
			});
		expect(relevant).toStrictEqual([
			{
				type: DOMAIN_EVENTS.SESSION_UPDATED,
				state: "working",
				awaitingPermission: undefined,
			},
			{
				type: DOMAIN_EVENTS.NOTIFICATION_CLEARED,
			},
		]);
		clearAllNotifications();
	});

	it("PostToolUse(AskUserQuestion) after its PreToolUse broadcasts session:updated with a non-waiting state", async () =>
	{
		clearAllNotifications();
		const sessionId = "question-cleared-602";
		await indexSession(sessionId);
		const base =
		{
			session_id: sessionId,
			transcript_path: `/tmp/${sessionId}.jsonl`,
			cwd: "/Users/craig/projects/app",
		};
		const toolInput =
		{
			questions: [
				{
					question: "Which?",
					header: "Pick",
					multiSelect: false,
					options: [
						{
							label: "A",
							description: "a",
						},
						{
							label: "B",
							description: "b",
						},
					],
				},
			],
		};
		const timeline = await dispatchAll([
			{
				...base,
				hook_event_name: "SessionStart",
				source: "startup",
			},
			{
				...base,
				hook_event_name: "PreToolUse",
				tool_name: "AskUserQuestion",
				tool_input: toolInput,
				tool_use_id: "toolu_602",
			},
			{
				...base,
				hook_event_name: "PostToolUse",
				tool_name: "AskUserQuestion",
				tool_input: toolInput,
				tool_use_id: "toolu_602",
			},
		]);

		const questionClearedIndex = timeline.findIndex(
			(b) => b.type === DOMAIN_EVENTS.SESSION_PENDING_QUESTION_CHANGED && b.data["pendingQuestion"] === null,
		);
		const states = timeline
			.filter((b, index) => b.type === DOMAIN_EVENTS.SESSION_UPDATED && index > questionClearedIndex - 1)
			.map(
				(b) =>
					(
						b.data["session"] as
						{
							state: string;
						}
					).state,
			);
		expect(
			{
				questionCleared: questionClearedIndex >= 0,
				states,
			},
		).toStrictEqual(
			{
				questionCleared: true,
				states: ["working"],
			},
		);
	});

	it("PostToolUse(AskUserQuestion) reads working over the CLI registry's waiting status written after the PreToolUse hook", async () =>
	{
		clearAllNotifications();
		const sessionId = "question-answered-603";
		await indexSession(sessionId);
		const base =
		{
			session_id: sessionId,
			transcript_path: `/tmp/${sessionId}.jsonl`,
			cwd: "/Users/craig/projects/app",
		};
		const toolInput =
		{
			questions: [
				{
					question: "Which?",
					header: "Pick",
					multiSelect: false,
					options: [
						{
							label: "A",
						},
						{
							label: "B",
						},
					],
				},
			],
		};
		// The CLI marks itself waiting once its dialog shows, after the PreToolUse hook last touched the session.
		const registryDir = join(testDir, "sessions");
		mkdirSync(
			registryDir,
			{
				recursive: true,
			},
		);
		const waitingSince = Date.now() - 60_000;
		writeFileSync(
			join(registryDir, "4603.json"),
			JSON.stringify(
				{
					pid: 4603,
					sessionId,
					cwd: "/Users/craig/projects/app",
					startedAt: 946_598_400_000,
					procStart: "Fri Dec 31 00:00:00 1999",
					version: "2.1.321",
					kind: "interactive",
					entrypoint: "cli",
					pidDomain: "darwin",
					status: "waiting",
					waitingFor: "input needed",
					updatedAt: waitingSince,
					statusUpdatedAt: waitingSince,
				},
			),
		);
		await refreshSessionRegistry(
			registryDir,
			{
				isAlive: () => true,
				readStartTimes: async () => Promise.resolve(null),
			},
		);
		try
		{
			const timeline = await dispatchAll([
				{
					...base,
					hook_event_name: "SessionStart",
					source: "startup",
				},
				{
					...base,
					hook_event_name: "PreToolUse",
					tool_name: "AskUserQuestion",
					tool_input: toolInput,
					tool_use_id: "toolu_603",
				},
				{
					...base,
					hook_event_name: "PostToolUse",
					tool_name: "AskUserQuestion",
					tool_input: toolInput,
					tool_use_id: "toolu_603",
				},
			]);

			const questionClearedIndex = timeline.findIndex(
				(b) => b.type === DOMAIN_EVENTS.SESSION_PENDING_QUESTION_CHANGED && b.data["pendingQuestion"] === null,
			);
			const cleared = timeline
				.slice(questionClearedIndex)
				.filter((b) => b.type === DOMAIN_EVENTS.SESSION_UPDATED)
				.map((b) =>
				{
					const session = b.data["session"] as
					{
						state: string;
						bucket: string;
					};
					return {
						state: session.state,
						bucket: session.bucket,
					};
				});
			expect(cleared).toStrictEqual([
				{
					state: "working",
					bucket: "working",
				},
			]);
		}
		finally
		{
			clearSessionRegistry();
		}
	});

	describe("entry hops send session:updated from the hook that changes the state", () =>
	{
		const questionInput =
		{
			questions: [
				{
					question: "Which?",
					header: "Pick",
					multiSelect: false,
					options: [
						{
							label: "A",
						},
						{
							label: "B",
						},
					],
				},
			],
		};

		function updates(timeline: Broadcast[])
		{
			return timeline
				.map((b, index) => (
				{
					b,
					index,
				}))
				.filter(({b}) => b.type === DOMAIN_EVENTS.SESSION_UPDATED)
				.map(({b, index}) =>
				{
					const session = b.data["session"] as
					{
						state: string;
						bucket: string;
					};
					return {
						index,
						state: session.state,
						bucket: session.bucket,
					};
				});
		}

		it("UserPromptSubmit sends working, then PreToolUse(AskUserQuestion) sends waiting before the question docks", async () =>
		{
			clearAllNotifications();
			const sessionId = "entry-hop-604";
			await indexSession(sessionId);
			const base =
			{
				session_id: sessionId,
				transcript_path: `/tmp/${sessionId}.jsonl`,
				cwd: "/Users/craig/projects/app",
			};
			const timeline = await dispatchAll([
				{
					...base,
					hook_event_name: "SessionStart",
					source: "startup",
				},
				{
					...base,
					hook_event_name: "UserPromptSubmit",
					prompt: "Ask me something",
				},
				{
					...base,
					hook_event_name: "PreToolUse",
					tool_name: "AskUserQuestion",
					tool_input: questionInput,
					tool_use_id: "toolu_604",
				},
			]);

			const questionDockedIndex = timeline.findIndex(
				(b) => b.type === DOMAIN_EVENTS.SESSION_PENDING_QUESTION_CHANGED && b.data["pendingQuestion"] !== null,
			);
			const sent = updates(timeline);
			expect(
				{
					states: sent.map(({state, bucket}) => (
					{
						state,
						bucket,
					})),
					waitingBeforeQuestion: (sent[1]?.index ?? Infinity) < questionDockedIndex,
				},
			).toStrictEqual(
				{
					states: [
						{
							state: "working",
							bucket: "working",
						},
						{
							state: "waiting",
							bucket: "blocked",
						},
					],
					waitingBeforeQuestion: true,
				},
			);
		});

		it("tool calls while already working send no further session:updated, and Stop sends idle once", async () =>
		{
			clearAllNotifications();
			const sessionId = "entry-hop-605";
			await indexSession(sessionId);
			const base =
			{
				session_id: sessionId,
				transcript_path: `/tmp/${sessionId}.jsonl`,
				cwd: "/Users/craig/projects/app",
			};
			const timeline = await dispatchAll([
				{
					...base,
					hook_event_name: "SessionStart",
					source: "startup",
				},
				{
					...base,
					hook_event_name: "UserPromptSubmit",
					prompt: "List files",
				},
				{
					...base,
					hook_event_name: "PreToolUse",
					tool_name: "Bash",
					tool_input:
					{
						command: "ls",
					},
				},
				{
					...base,
					hook_event_name: "PreToolUse",
					tool_name: "Read",
					tool_input:
					{
						file_path: "/tmp/a",
					},
				},
				{
					...base,
					hook_event_name: "Stop",
				},
			]);

			expect(updates(timeline).map(({state}) => state)).toStrictEqual(["working", "idle"]);
		});

		it("each hook that ends the turn sends one session:updated, with the final state", async () =>
		{
			const sentByEnding: Record<string, unknown[]> = {};
			const questionsByEnding: Record<string, unknown[]> = {};
			async function sentAfterPrompt(ending: string, eventsAfterPrompt: Array<Record<string, unknown>>)
			{
				clearAllNotifications();
				const sessionId = `turn-end-${ending}`;
				await indexSession(sessionId);
				const base =
				{
					session_id: sessionId,
					transcript_path: `/tmp/${sessionId}.jsonl`,
					cwd: "/Users/craig/projects/app",
				};
				const events = [
					{
						hook_event_name: "SessionStart",
						source: "startup",
					},
					{
						hook_event_name: "UserPromptSubmit",
						prompt: "Do the thing",
					},
					...eventsAfterPrompt,
				].map((event) => (
				{
					...base,
					...event,
				})) as HookEvent[];
				const timeline = await dispatchAll(events);
				sentByEnding[ending] = timeline
					.filter((b) => b.type === DOMAIN_EVENTS.SESSION_UPDATED)
					.map((b) =>
					{
						const session = b.data["session"] as
						{
							state: string;
							unseen: boolean;
							pendingPermissionAsks?: unknown[];
						};
						return {
							state: session.state,
							unseen: session.unseen,
							asks: session.pendingPermissionAsks?.length ?? 0,
						};
					});
				questionsByEnding[ending] = timeline
					.filter((b) => b.type === DOMAIN_EVENTS.SESSION_PENDING_QUESTION_CHANGED)
					.map(
						(b) =>
							(
								b.data["pendingQuestion"] as
								{
									toolUseId: string;
								} | null
							)?.toolUseId ?? null,
					);
			}
			const permissionRequest =
			{
				hook_event_name: "PermissionRequest",
				tool_name: "Bash",
				tool_input:
				{
					command: "ls",
				},
			};
			await sentAfterPrompt("stop-with-ask", [
				permissionRequest,
				{
					hook_event_name: "Stop",
				},
			]);
			const askQuestion =
			{
				hook_event_name: "PreToolUse",
				tool_name: "AskUserQuestion",
				tool_input: questionInput,
				tool_use_id: "toolu_610",
			};
			await sentAfterPrompt("stop-with-question", [
				askQuestion,
				{
					hook_event_name: "Stop",
				},
			]);
			await sentAfterPrompt("stop-failure", [
				{
					hook_event_name: "StopFailure",
					error: "rate_limit",
				},
			]);
			await sentAfterPrompt("stop-failure-with-ask", [
				permissionRequest,
				{
					hook_event_name: "StopFailure",
					error: "rate_limit",
				},
			]);
			await sentAfterPrompt("stop-failure-with-question", [
				askQuestion,
				{
					hook_event_name: "StopFailure",
					error: "rate_limit",
				},
			]);
			await sentAfterPrompt("manual-compact", [
				{
					hook_event_name: "PostCompact",
					trigger: "manual",
				},
			]);
			await sentAfterPrompt("auto-compact", [
				{
					hook_event_name: "PostCompact",
					trigger: "auto",
				},
			]);

			const working =
			{
				state: "working",
				unseen: false,
				asks: 0,
			};
			const workingWithAsk =
			{
				...working,
				asks: 1,
			};
			const waiting =
			{
				...working,
				state: "waiting",
			};
			const idle =
			{
				...working,
				state: "idle",
			};
			const idleUnseen =
			{
				...idle,
				unseen: true,
			};
			expect(sentByEnding).toStrictEqual(
				{
					"stop-with-ask": [working, workingWithAsk, idleUnseen],
					"stop-with-question": [working, waiting, idleUnseen],
					"stop-failure": [working, idle],
					"stop-failure-with-ask": [working, workingWithAsk, idle],
					"stop-failure-with-question": [working, waiting, idle],
					"manual-compact": [working, idle],
					"auto-compact": [working],
				},
			);
			expect(questionsByEnding).toStrictEqual(
				{
					"stop-with-ask": [],
					"stop-with-question": ["toolu_610", null],
					"stop-failure": [],
					"stop-failure-with-ask": [],
					"stop-failure-with-question": ["toolu_610", null],
					"manual-compact": [],
					"auto-compact": [],
				},
			);
			clearAllNotifications();
		});

		it("PreToolUse(ExitPlanMode) sends waiting", async () =>
		{
			clearAllNotifications();
			const sessionId = "entry-hop-606";
			await indexSession(sessionId);
			const base =
			{
				session_id: sessionId,
				transcript_path: `/tmp/${sessionId}.jsonl`,
				cwd: "/Users/craig/projects/app",
			};
			const timeline = await dispatchAll([
				{
					...base,
					hook_event_name: "SessionStart",
					source: "startup",
				},
				{
					...base,
					hook_event_name: "UserPromptSubmit",
					prompt: "Plan it",
				},
				{
					...base,
					hook_event_name: "PreToolUse",
					tool_name: "ExitPlanMode",
					tool_input:
					{
						plan: "Do the thing",
					},
					tool_use_id: "toolu_606",
				},
			]);

			expect(
				updates(timeline).map(({state, bucket}) => (
				{
					state,
					bucket,
				})),
			).toStrictEqual([
				{
					state: "working",
					bucket: "working",
				},
				{
					state: "waiting",
					bucket: "blocked",
				},
			]);
		});

		it("Elicitation sends waiting", async () =>
		{
			clearAllNotifications();
			const sessionId = "entry-hop-607";
			await indexSession(sessionId);
			const base =
			{
				session_id: sessionId,
				transcript_path: `/tmp/${sessionId}.jsonl`,
				cwd: "/Users/craig/projects/app",
			};
			const timeline = await dispatchAll([
				{
					...base,
					hook_event_name: "SessionStart",
					source: "startup",
				},
				{
					...base,
					hook_event_name: "UserPromptSubmit",
					prompt: "Use the server",
				},
				{
					...base,
					hook_event_name: "Elicitation",
					mcp_server_name: "example-server",
					message: "Pick a value",
					requested_schema:
					{
						type: "object",
						properties: {},
					},
				},
			]);

			expect(updates(timeline).map(({state}) => state)).toStrictEqual(["working", "waiting"]);
		});

		it("PreToolUse(AskUserQuestion) reads waiting over a newer CLI registry busy status", async () =>
		{
			clearAllNotifications();
			const sessionId = "entry-hop-608";
			await indexSession(sessionId);
			const base =
			{
				session_id: sessionId,
				transcript_path: `/tmp/${sessionId}.jsonl`,
				cwd: "/Users/craig/projects/app",
			};
			const registryDir = join(testDir, "sessions");
			mkdirSync(
				registryDir,
				{
					recursive: true,
				},
			);
			const busySince = Date.now() - 60_000;
			writeFileSync(
				join(registryDir, "4608.json"),
				JSON.stringify(
					{
						pid: 4608,
						sessionId,
						cwd: "/Users/craig/projects/app",
						startedAt: 946_598_400_000,
						procStart: "Fri Dec 31 00:00:00 1999",
						version: "2.1.321",
						kind: "interactive",
						entrypoint: "cli",
						pidDomain: "darwin",
						status: "busy",
						updatedAt: busySince,
						statusUpdatedAt: busySince,
					},
				),
			);
			await refreshSessionRegistry(
				registryDir,
				{
					isAlive: () => true,
					readStartTimes: async () => Promise.resolve(null),
				},
			);
			try
			{
				const timeline = await dispatchAll([
					{
						...base,
						hook_event_name: "SessionStart",
						source: "startup",
					},
					{
						...base,
						hook_event_name: "PreToolUse",
						tool_name: "AskUserQuestion",
						tool_input: questionInput,
						tool_use_id: "toolu_608",
					},
				]);

				expect(
					updates(timeline).map(({state, bucket}) => (
					{
						state,
						bucket,
					})),
				).toStrictEqual([
					{
						state: "waiting",
						bucket: "blocked",
					},
				]);
			}
			finally
			{
				clearSessionRegistry();
			}
		});

		it("a subagent-scoped PreToolUse(AskUserQuestion) sends no session:updated", async () =>
		{
			clearAllNotifications();
			const sessionId = "entry-hop-609";
			await indexSession(sessionId);
			const base =
			{
				session_id: sessionId,
				transcript_path: `/tmp/${sessionId}.jsonl`,
				cwd: "/Users/craig/projects/app",
			};
			const timeline = await dispatchAll([
				{
					...base,
					hook_event_name: "SessionStart",
					source: "startup",
				},
				{
					...base,
					agent_id: "alice",
					agent_type: "Explore",
					hook_event_name: "PreToolUse",
					tool_name: "AskUserQuestion",
					tool_input: questionInput,
					tool_use_id: "toolu_609",
				},
			]);

			expect(updates(timeline)).toStrictEqual([]);
		});
	});
});
