import {writeFileSync, mkdirSync, rmSync, utimesSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";
import {indexJsonlFile, indexSessionsIndex} from "../src/lib/db/indexer";
import * as activeSessionStore from "../src/lib/active-session-store";
import
{
	getActiveSessionEntries,
	getActiveSessionEntry,
	markSessionActive,
	markSessionEnded,
	setSessionState,
	type ActiveSessionEntry,
} from "../src/lib/active-session-store";
import {dispatchHookEvent} from "../src/lib/hook-dispatcher";
import {buildSessionSummaryPayloadFromDb, toActiveSessionPayload} from "../src/lib/session-summary";
import {markSessionReviewed, markSessionUnreviewed} from "../src/lib/db/viewed-state";
import {initPendingApprovalsCache} from "../src/lib/db/pending-approvals-cache";
import {addLiveSubagent, clearLiveSubagents} from "../src/lib/live-subagent-store";
import {addNotification, clearAllNotifications} from "../src/lib/notifications-store";
import {clearSessionRegistry, refreshSessionRegistry} from "../src/lib/session-registry-store";
import {startTurnVerdictWorker} from "../src/lib/turn-verdict";
import {startSessionTitleWorker} from "../src/lib/session-title-generator";
import {currentKeepSources} from "../src/lib/auto-archive-keep";
import {reportKeptSessions} from "../src/lib/auto-archive-service";
import {updateAutoArchiveInactiveDays} from "../src/lib/config";

const testDir = join(tmpdir(), "claude-session-summary-test-" + process.pid);
const PROJECT_ID = "-tmp-test-alice-project";
const PROJECT_PATH = "/tmp/test/alice-project";
let db: AppDb;

function makeSessionsIndex(entries: Record<string, unknown>[]): string
{
	return JSON.stringify(
		{
			version: 1,
			entries,
		},
	);
}

beforeEach(async () =>
{
	mkdirSync(
		testDir,
		{
			recursive: true,
		},
	);
	vi.stubEnv("XDG_CONFIG_HOME", join(testDir, "config"));
	vi.stubEnv("XDG_CACHE_HOME", join(testDir, "cache"));
	db = openTestDb();
	clearLiveSubagents();
	for (const entry of getActiveSessionEntries())
	{
		markSessionEnded(entry.sessionId);
	}
	await initPendingApprovalsCache(db.index);
});

afterEach(() =>
{
	for (const entry of getActiveSessionEntries())
	{
		markSessionEnded(entry.sessionId);
	}
	clearLiveSubagents();
	vi.unstubAllEnvs();
	db.close();
	rmSync(
		testDir,
		{
			recursive: true,
			force: true,
		},
	);
});

async function indexSession(transcript = ""): Promise<void>
{
	const projectDir = join(testDir, PROJECT_ID);
	mkdirSync(
		projectDir,
		{
			recursive: true,
		},
	);
	const transcriptPath = join(projectDir, "session-test-100.jsonl");
	writeFileSync(transcriptPath, transcript);
	writeFileSync(
		join(projectDir, "sessions-index.json"),
		makeSessionsIndex([
			{
				sessionId: "session-test-100",
				fullPath: transcriptPath,
				fileMtime: 946_598_400_000,
				firstPrompt: "Fix the test login bug",
				summary: "Fixed the test auth issue",
				messageCount: 5,
				projectPath: PROJECT_PATH,
			},
		]),
	);
	await indexSessionsIndex(db.index, projectDir, PROJECT_ID);
}

describe("toActiveSessionPayload", () =>
{
	it("maps an ActiveSessionEntry into an ActiveSessionPayload 1:1", () =>
	{
		const entry: ActiveSessionEntry =
		{
			sessionId: "abc-123",
			state: "working",
			cwd: "/home/user/project",
			model: "claude-sonnet-4-6",
			startedAt: 946_598_400_000,
			lastActivity: 946_598_401_000,
			claudeEnv: {},
			tmuxPane: "",
			tmuxServerSocket: "",
			herdrPane: "",
			herdrWorkspace: "",
			herdrSocketPath: "",
			lastSubagentActivityAt: null,
			backgroundTasks: [],
		};

		const payload = toActiveSessionPayload(entry);

		expect(payload).toStrictEqual(
			{
				sessionId: "abc-123",
				cwd: "/home/user/project",
				model: "claude-sonnet-4-6",
				startedAt: 946_598_400_000,
				lastActivity: 946_598_401_000,
			},
		);
	});
});

describe("buildSessionSummaryPayloadFromDb", () =>
{
	it("returns a SessionSummaryPayload for a known session id", async () =>
	{
		await indexSession();

		const payload = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");

		expect(payload).toStrictEqual(
			{
				id: "session-test-100",
				title: "Fixed the test auth issue",
				summary: "Fixed the test auth issue",
				mtime: "1999-12-31T00:00:00.000Z",
				created: "1999-12-31T00:00:00.000Z",
				// indexSessionsIndex no longer trusts the sessions-index messageCount;
				// the transcript is empty so the canonical count is 0.
				messageCount: 0,
				project: PROJECT_ID,
				projectName: "alice-project",
				gitBranch: undefined,
				archived: false,
				state: "ended",
				bucket: "done",
				liveAgentCount: 0,
				unseen: false,
				blockedSince: null,
			},
		);
	});

	it("carries the sleep that interrupted the session until its next prompt, which tells open pages it is gone", async () =>
	{
		await indexSession();
		markSessionActive(
			"session-test-100",
			{
				cwd: PROJECT_PATH,
			},
		);
		setSessionState("session-test-100", "working");
		const entry = getActiveSessionEntry("session-test-100");
		if (entry === null) throw new Error("Expected the session to be active");
		entry.sleepInterruption =
		{
			suspendedAt: 946_598_400_000,
			wakeAt: 946_598_500_000,
		};
		const interrupted = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");
		const broadcasts: unknown[] = [];
		await dispatchHookEvent(
			{
				event:
				{
					hook_event_name: "UserPromptSubmit",
					session_id: "session-test-100",
					transcript_path: join(testDir, PROJECT_ID, "session-test-100.jsonl"),
					cwd: PROJECT_PATH,
					prompt: "Continue the test task",
				},
				db: db.index,
				store: activeSessionStore,
				broadcast: (type, data) =>
				{
					if (type === "session:updated") broadcasts.push(data);
				},
				reportHerdrState: () =>
				{
				},
			},
		);
		const {sleepInterruption, ...cleared} = interrupted ?? {};

		expect(
			{
				sleepInterruption,
				broadcasts,
			},
		).toStrictEqual(
			{
				sleepInterruption:
				{
					suspendedAt: 946_598_400_000,
					wakeAt: 946_598_500_000,
				},
				broadcasts: [
					{
						session: cleared,
					},
				],
			},
		);
	});

	describe("autoArchiveHold", () =>
	{
		const DUE_MS = 946_598_400_000;
		const broadcasts: string[] = [];
		const report = (pinnedIds: string[], openIds: string[]) =>
		{
			reportKeptSessions(
				{
					browserId: "test-browser",
					tabId: "test-tab",
					pinnedIds,
					openIds,
				},
				db.index,
				(type) =>
				{
					broadcasts.push(type);
				},
			);
		};
		const hold = () => buildSessionSummaryPayloadFromDb(db.index, "session-test-100")?.autoArchiveHold;
		const touch = (mtimeMs: number) =>
		{
			utimesSync(join(testDir, PROJECT_ID, "session-test-100.jsonl"), mtimeMs / 1000, mtimeMs / 1000);
		};

		beforeEach(async () =>
		{
			await indexSession();
			mkdirSync(
				join(testDir, "cache", "claude-code-plans"),
				{
					recursive: true,
				},
			);
			await updateAutoArchiveInactiveDays(7);
			touch(DUE_MS);
			broadcasts.length = 0;
		});

		afterEach(() =>
		{
			report([], []);
		});

		it("carries what keeps a due session, and nothing for a fresh one", () =>
		{
			const unkept = hold();
			report(["session-test-100"], []);
			const pinned = hold();
			touch(Date.now());
			const fresh = hold();
			touch(DUE_MS);
			report([], ["session-test-100"]);
			const open = hold();

			expect(
				{
					unkept,
					pinned,
					fresh,
					open,
				},
			).toStrictEqual(
				{
					unkept: undefined,
					pinned:
					{
						reason: "pinned",
					},
					fresh: undefined,
					open:
					{
						reason: "on_screen",
					},
				},
			);
		});

		it("tells open pages when a due session's pin or open tab changes, and only then", () =>
		{
			const counts: number[] = [];
			const reportAndCount = (pinnedIds: string[], openIds: string[]) =>
			{
				report(pinnedIds, openIds);
				counts.push(broadcasts.length);
			};
			reportAndCount([], ["session-test-100"]);
			reportAndCount([], ["session-test-100"]);
			reportAndCount(["session-test-100"], []);
			reportAndCount([], []);
			touch(Date.now());
			reportAndCount([], ["session-test-100"]);

			expect(
				{
					counts,
					types: [...new Set(broadcasts)],
				},
			).toStrictEqual(
				{
					counts: [1, 1, 2, 3, 3],
					types: ["session:updated"],
				},
			);
		});

		it("reads the live hook store, and lets the activity scan overrule its state", () =>
		{
			markSessionActive(
				"session-test-100",
				{
					cwd: PROJECT_PATH,
				},
			);
			setSessionState("session-test-100", "waiting");

			expect(
				{
					hold: hold(),
					live: currentKeepSources().get("session-test-100"),
					scanned: currentKeepSources([
						{
							sessionId: "session-test-100",
							state: "working",
						},
					]).get("session-test-100")?.state,
				},
			).toStrictEqual(
				{
					hold:
					{
						reason: "awaiting_input",
					},
					live:
					{
						pinned: false,
						open: false,
						state: "waiting",
						runningBackgroundTasks: 0,
						hasCrons: false,
						inPane: false,
					},
					scanned: "working",
				},
			);
		});
	});

	it("carries the CLI's AI title alongside a /rename title", async () =>
	{
		await indexSession(
			[
				{
					type: "custom-title",
					customTitle: "claude.ai",
					sessionId: "session-test-100",
				},
				{
					type: "ai-title",
					aiTitle: "Parallel do-task workstreams",
					sessionId: "session-test-100",
				},
			]
				.map((record) => JSON.stringify(record))
				.join("\n") + "\n",
		);
		await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);

		const payload = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");

		expect(
			{
				title: payload?.title,
				aiTitle: payload?.aiTitle,
			},
		).toStrictEqual(
			{
				title: "claude.ai",
				aiTitle: "Parallel do-task workstreams",
			},
		);
	});

	it("carries the last prompt the user typed on one line, skipping tool results and meta records", async () =>
	{
		const user = (content: unknown, extra: Record<string, unknown> = {}) => (
		{
			type: "user",
			sessionId: "session-test-100",
			message:
			{
				role: "user",
				content,
			},
			...extra,
		});
		await indexSession(
			[
				user("Fix the test login bug"),
				user("Fix the\n\n  flaky\ttest"),
				user([
					{
						type: "tool_result",
						tool_use_id: "t1",
						content: "ok",
					},
				]),
				user(
					"Caveat: injected",
					{
						isMeta: true,
					},
				),
			]
				.map((record) => JSON.stringify(record))
				.join("\n") + "\n",
		);
		await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);

		expect(buildSessionSummaryPayloadFromDb(db.index, "session-test-100")?.lastUserMessage).toBe(
			"Fix the flaky test",
		);
	});

	it("trims a long last prompt to 500 characters plus an ellipsis, like upstream", async () =>
	{
		await indexSession(
			JSON.stringify(
				{
					type: "user",
					sessionId: "session-test-100",
					message:
					{
						role: "user",
						content: "y".repeat(600),
					},
				},
			) + "\n",
		);
		await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);

		expect(buildSessionSummaryPayloadFromDb(db.index, "session-test-100")?.lastUserMessage).toBe(
			`${"y".repeat(500)}…`,
		);
	});

	it("carries the newest away summary after the last typed prompt as the recap, normalised and capped, and skips origin-less teammate messages", async () =>
	{
		const user = (content: string, extra: Record<string, unknown> = {}) => (
		{
			type: "user",
			sessionId: "session-test-100",
			message:
			{
				role: "user",
				content,
			},
			...extra,
		});
		const teammateDelivery =
			'Another Claude session sent a message:\n<teammate-message teammate_id="fix">Tests pass.</teammate-message>';
		const awaySummary = (content: string, extra: Record<string, unknown> = {}) => (
		{
			type: "system",
			subtype: "away_summary",
			content,
			sessionId: "session-test-100",
			uuid: "away-1",
			timestamp: "2026-11-04T10:00:00.000Z",
			...extra,
		});
		const assistant =
		{
			type: "assistant",
			sessionId: "session-test-100",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "Done.",
					},
				],
			},
		};
		const recapOf = async (records: unknown[]) =>
		{
			await indexSession(records.map((record) => JSON.stringify(record)).join("\n") + "\n");
			await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);
			const payload = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");
			return {
				recap: payload?.recap,
				lastUserMessage: payload?.lastUserMessage,
			};
		};

		expect(
			{
				fresh: await recapOf([
					user("Fix it"),
					assistant,
					awaySummary("Fixed the login bug.\nNext: push. (disable recaps in /config)"),
				]),
				stale: await recapOf([
					user("Fix it"),
					assistant,
					awaySummary("Fixed the login bug."),
					user("Now push it"),
				]),
				sidechain: await recapOf([
					user("Fix it"),
					awaySummary(
						"Subagent recap.",
						{
							isSidechain: true,
						},
					),
				]),
				long: await recapOf([user("Fix it"), awaySummary("a".repeat(600))]),
				surrogate: await recapOf([user("Fix it"), awaySummary("a".repeat(499) + "\u{1F600}" + "b".repeat(50))]),
				blank: await recapOf([user("Fix it"), awaySummary(" \n\t ")]),
				teammate: await recapOf([user("Run the tests"), awaySummary("Ran the tests."), user(teammateDelivery)]),
				quotedTeammate: await recapOf([
					user("Run the tests"),
					awaySummary("Ran the tests."),
					user(
						teammateDelivery,
						{
							origin:
							{
								kind: "human",
							},
						},
					),
				]),
			},
		).toStrictEqual(
			{
				fresh:
				{
					recap: "Fixed the login bug. Next: push.",
					lastUserMessage: "Fix it",
				},
				stale:
				{
					recap: undefined,
					lastUserMessage: "Now push it",
				},
				sidechain:
				{
					recap: undefined,
					lastUserMessage: "Fix it",
				},
				long:
				{
					recap: "a".repeat(500) + "…",
					lastUserMessage: "Fix it",
				},
				surrogate:
				{
					recap: "a".repeat(499) + "…",
					lastUserMessage: "Fix it",
				},
				blank:
				{
					recap: undefined,
					lastUserMessage: "Fix it",
				},
				teammate:
				{
					recap: undefined,
					lastUserMessage: "Run the tests",
				},
				quotedTeammate:
				{
					recap: undefined,
					lastUserMessage: "Another Claude session sent a message:",
				},
			},
		);
	});

	it("uses the active-session state when no durable approval exists", async () =>
	{
		await indexSession();
		markSessionActive(
			"session-test-100",
			{
				cwd: PROJECT_PATH,
				model: "claude-test-model",
			},
		);
		setSessionState("session-test-100", "working");

		const payload = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");

		expect(payload).toStrictEqual(
			{
				id: "session-test-100",
				title: "Fixed the test auth issue",
				summary: "Fixed the test auth issue",
				mtime: "1999-12-31T00:00:00.000Z",
				created: "1999-12-31T00:00:00.000Z",
				// indexSessionsIndex no longer trusts the sessions-index messageCount;
				// the transcript is empty so the canonical count is 0.
				messageCount: 0,
				project: PROJECT_ID,
				projectName: "alice-project",
				gitBranch: undefined,
				archived: false,
				state: "working",
				bucket: "working",
				liveAgentCount: 0,
				unseen: false,
				blockedSince: null,
			},
		);
	});

	it("prefers a durable pending approval over the active-session state", async () =>
	{
		await indexSession(
			JSON.stringify(
				{
					type: "assistant",
					sessionId: "session-test-100",
					timestamp: "2000-01-01T00:00:00.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "tool-test-100",
								name: "AskUserQuestion",
								input:
								{
									question: "Continue the test?",
								},
							},
						],
					},
				},
			) + "\n",
		);
		markSessionActive(
			"session-test-100",
			{
				cwd: PROJECT_PATH,
				model: "claude-test-model",
			},
		);
		setSessionState("session-test-100", "idle");
		await initPendingApprovalsCache(db.index);

		const payload = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");

		expect(payload).toStrictEqual(
			{
				id: "session-test-100",
				title: "Fixed the test auth issue",
				summary: "Fixed the test auth issue",
				mtime: "1999-12-31T00:00:00.000Z",
				created: "1999-12-31T00:00:00.000Z",
				// indexSessionsIndex no longer trusts the sessions-index messageCount;
				// the transcript is empty so the canonical count is 0.
				messageCount: 0,
				project: PROJECT_ID,
				projectName: "alice-project",
				gitBranch: undefined,
				archived: false,
				state: "waiting",
				bucket: "blocked",
				liveAgentCount: 0,
				unseen: false,
				blockedSince: "2000-01-01T00:00:00.000Z",
			},
		);
	});

	it("needs input for an ended session still blocked on a permission prompt", async () =>
	{
		await indexSession();
		clearAllNotifications();
		addNotification(
			db.index,
			{
				sessionId: "session-test-100",
				cwd: PROJECT_PATH,
				message: "Claude needs your permission to use Bash",
				notificationType: "permission_prompt",
			},
		);

		const payload = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");
		clearAllNotifications();

		expect(
			{
				state: payload?.state,
				bucket: payload?.bucket,
			},
		).toStrictEqual(
			{
				state: "waiting",
				bucket: "blocked",
			},
		);
	});

	it("keeps an idle session working while its subagents are live", async () =>
	{
		await indexSession();
		markSessionActive(
			"session-test-100",
			{
				cwd: PROJECT_PATH,
				model: "claude-test-model",
			},
		);
		setSessionState("session-test-100", "idle");
		addLiveSubagent(
			{
				parentSessionId: "session-test-100",
				agentId: "agent-test-1",
				agentType: "Explore",
				description: "Search the test fixtures",
			},
		);

		const payload = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");

		expect(payload).toStrictEqual(
			{
				id: "session-test-100",
				title: "Fixed the test auth issue",
				summary: "Fixed the test auth issue",
				mtime: "1999-12-31T00:00:00.000Z",
				created: "1999-12-31T00:00:00.000Z",
				messageCount: 0,
				project: PROJECT_ID,
				projectName: "alice-project",
				gitBranch: undefined,
				archived: false,
				state: "idle",
				bucket: "working",
				liveAgentCount: 1,
				unseen: false,
				blockedSince: null,
			},
		);
	});

	it("returns null when the session id is not in the db", () =>
	{
		const payload = buildSessionSummaryPayloadFromDb(db.index, "does-not-exist");

		expect(payload).toBe(null);
	});
});

describe("buildSessionSummaryPayloadFromDb with the CLI session registry", () =>
{
	const askUserQuestionTranscript =
		JSON.stringify(
			{
				type: "assistant",
				sessionId: "session-test-100",
				timestamp: "2000-01-01T00:00:00.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "tool-test-100",
							name: "AskUserQuestion",
							input:
							{
								question: "Go?",
							},
						},
					],
				},
			},
		) + "\n";

	async function registerProcess(
		status: "idle" | "busy" | "waiting",
		statusUpdatedAt: number,
		extra: Record<string, unknown> = {},
	): Promise<void>
	{
		const dir = join(testDir, "sessions");
		mkdirSync(
			dir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(dir, "4242.json"),
			JSON.stringify(
				{
					pid: 4242,
					sessionId: "session-test-100",
					cwd: PROJECT_PATH,
					startedAt: 946_598_400_000,
					procStart: "Fri Dec 31 00:00:00 1999",
					version: "2.0.0",
					kind: "interactive",
					entrypoint: "cli",
					pidDomain: "darwin",
					status,
					...(status === "waiting"
						?
							{
								waitingFor: "input needed",
							}
						: {}),
					updatedAt: statusUpdatedAt,
					statusUpdatedAt,
					...extra,
				},
			),
		);
		await refreshSessionRegistry(
			dir,
			{
				isAlive: () => true,
				readStartTimes: async () => Promise.resolve(null),
			},
		);
	}

	function stateOf():
	{
		state: string | undefined;
		bucket: string | undefined;
		blockedSince: string | null | undefined;
	}
	{
		const payload = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");
		return {
			state: payload?.state,
			bucket: payload?.bucket,
			blockedSince: payload?.blockedSince,
		};
	}

	afterEach(() =>
	{
		clearSessionRegistry();
	});

	it("needs input while the registry says waiting, blocked since the status write", async () =>
	{
		await indexSession();
		await registerProcess("waiting", 946_598_402_000);

		expect(stateOf()).toStrictEqual(
			{
				state: "waiting",
				bucket: "blocked",
				blockedSince: "1999-12-31T00:00:02.000Z",
			},
		);
	});

	it("is working while the registry says busy, and idle (not ended) when idle", async () =>
	{
		await indexSession();
		await registerProcess("busy", 946_598_402_000);
		const busy = stateOf();
		await registerProcess("idle", 946_598_403_000);

		expect([busy, stateOf()]).toStrictEqual([
			{
				state: "working",
				bucket: "working",
				blockedSince: null,
			},
			{
				state: "idle",
				bucket: "done",
				blockedSince: null,
			},
		]);
	});

	it("carries the live process's Remote Control state from its registry bridge id, and none once it ends", async () =>
	{
		await indexSession();
		const remoteControlState = () =>
			buildSessionSummaryPayloadFromDb(db.index, "session-test-100")?.remoteControlState;
		const ended = remoteControlState();
		await registerProcess(
			"idle",
			946_598_402_000,
			{
				bridgeSessionId: "session_bridge",
			},
		);
		const on = remoteControlState();
		await registerProcess(
			"idle",
			946_598_403_000,
			{
				bridgeSessionId: null,
			},
		);

		expect([ended, on, remoteControlState()]).toStrictEqual([undefined, "on", "off"]);
	});

	it("ignores an orphaned transcript question while the registry says the process is idle", async () =>
	{
		await indexSession(askUserQuestionTranscript);
		await initPendingApprovalsCache(db.index);
		await registerProcess("idle", 946_598_402_000);

		expect(stateOf()).toStrictEqual(
			{
				state: "idle",
				bucket: "done",
				blockedSince: null,
			},
		);
	});

	it("blocks on a real-shaped registry file waiting on a permission prompt", async () =>
	{
		await indexSession();
		const dir = join(testDir, "sessions");
		mkdirSync(
			dir,
			{
				recursive: true,
			},
		);
		// Key order and fields as the CLI writes them (2026-10), values sanitized.
		writeFileSync(
			join(dir, "29232.json"),
			JSON.stringify(
				{
					pid: 29232,
					sessionId: "session-test-100",
					cwd: PROJECT_PATH,
					startedAt: 946_598_400_000,
					procStart: "Fri Dec 31 00:00:00 1999",
					version: "2.0.0",
					peerProtocol: 1,
					peerFeatures: ["notify_idle", "reply_across_default_dirs", "artifact_yield"],
					kind: "interactive",
					entrypoint: "cli",
					pidDomain: "darwin",
					messagingSocketPath: "/tmp/test/alice.sock",
					name: "test-session",
					nameSource: "auto",
					nameSince: 946_598_400_000,
					updatedAt: 946_598_402_000,
					status: "waiting",
					statusUpdatedAt: 946_598_402_000,
					bridgeSessionId: "session_test0001",
					waitingFor: "permission prompt",
				},
			),
		);
		await refreshSessionRegistry(
			dir,
			{
				isAlive: () => true,
				readStartTimes: async () => Promise.resolve(null),
			},
		);

		expect(
			{
				...stateOf(),
				awaitingPermission: buildSessionSummaryPayloadFromDb(db.index, "session-test-100")?.awaitingPermission,
			},
		).toStrictEqual(
			{
				state: "waiting",
				bucket: "blocked",
				blockedSince: "1999-12-31T00:00:02.000Z",
				awaitingPermission: true,
			},
		);
	});

	it("flags no permission wait while the registry waits for input", async () =>
	{
		await indexSession();
		await registerProcess("waiting", 946_598_402_000);

		const summary = buildSessionSummaryPayloadFromDb(db.index, "session-test-100") ?? {};
		expect([Object.hasOwn(summary, "awaitingPermission"), Object.hasOwn(summary, "dialogOpenAt")]).toStrictEqual([
			false,
			false,
		]);
	});

	it("carries when the registry's dialog opened while the CLI shows one, but no permission wait", async () =>
	{
		await indexSession();
		await registerProcess(
			"waiting",
			946_598_402_000,
			{
				waitingFor: "dialog open",
			},
		);

		const summary = buildSessionSummaryPayloadFromDb(db.index, "session-test-100");
		expect(
			{
				state: summary?.state,
				dialogOpenAt: summary?.dialogOpenAt,
				awaitingPermission: summary === null ? null : Object.hasOwn(summary, "awaitingPermission"),
			},
		).toStrictEqual(
			{
				state: "waiting",
				dialogOpenAt: 946_598_402_000,
				awaitingPermission: false,
			},
		);
	});

	it("reads a stale busy registry status as idle once the transcript records the turn ending after it", async () =>
	{
		const turnEnd = (timestamp: string) =>
			`${JSON.stringify(
				{
					type: "system",
					subtype: "turn_duration",
					durationMs: 1000,
					timestamp,
					uuid: "u1",
					sessionId: "session-test-100",
				},
			)}\n`;
		await indexSession(turnEnd("1999-12-31T00:01:02.000Z"));
		await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);
		await registerProcess("busy", 946_598_402_000);
		const ended = stateOf().state;
		await indexSession(turnEnd("1999-12-31T00:00:01.000Z"));
		await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);

		expect([ended, stateOf().state]).toStrictEqual(["idle", "working"]);
	});

	it("flags an unseen error when the last turn ended in an API error, and clears it once the session is seen", async () =>
	{
		const record = (fields: Record<string, unknown>) =>
			`${JSON.stringify(
				{
					sessionId: "session-test-100",
					uuid: `u-${String(fields["timestamp"])}`,
					...fields,
				},
			)}\n`;
		const prompt = record(
			{
				type: "user",
				timestamp: "1999-12-31T00:00:01.000Z",
				message:
				{
					role: "user",
					content: "Write the story",
				},
			},
		);
		const apiError = record(
			{
				type: "assistant",
				timestamp: "1999-12-31T00:00:02.000Z",
				isApiErrorMessage: true,
				error: "rate_limit",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "You've hit your weekly limit",
						},
					],
				},
			},
		);
		const reply = record(
			{
				type: "assistant",
				timestamp: "1999-12-31T00:00:03.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Here is the story",
						},
					],
				},
			},
		);
		const failedAtMs = Date.parse("1999-12-31T00:00:02.000Z");
		// Upstream's desktop adapter (`Mv`) drops a turn error 7 days (`RN = 6048e5`) after it happened.
		const errorOf = (now = failedAtMs + 604_799_999) =>
		{
			const payload = buildSessionSummaryPayloadFromDb(
				db.index,
				"session-test-100",
				undefined,
				{
					now,
				},
			);
			return {
				bucket: payload?.bucket,
				unseenError: payload?.unseenError,
				erroredAt: payload?.erroredAt,
				failedAt: payload?.failedAt,
			};
		};
		const index = async (transcript: string) =>
		{
			await indexSession(transcript);
			await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);
		};
		await registerProcess("idle", 946_598_404_000);
		await index(prompt + apiError);
		markSessionUnreviewed(db.index, "session-test-100", 1);
		const unseen = errorOf();
		markSessionReviewed(db.index, "session-test-100", 1);
		const seen = errorOf();
		markSessionUnreviewed(db.index, "session-test-100", 1);
		const expired = errorOf(failedAtMs + 604_800_000);
		clearSessionRegistry();
		const ended = errorOf();
		markSessionReviewed(db.index, "session-test-100", 1);
		await registerProcess("busy", 946_598_404_000);
		const working = errorOf();
		await registerProcess("idle", 946_598_404_000);
		await index(prompt + apiError + reply);
		markSessionUnreviewed(db.index, "session-test-100", 2);
		const recovered = errorOf();
		const retry = record(
			{
				type: "user",
				timestamp: "1999-12-31T00:00:03.000Z",
				message:
				{
					role: "user",
					content: "Try again",
				},
			},
		);
		await index(prompt + apiError + retry);
		markSessionUnreviewed(db.index, "session-test-100", 2);
		const retried = errorOf();

		expect(
			{
				unseen,
				seen,
				expired,
				ended,
				working,
				recovered,
				retried,
			},
		).toStrictEqual(
			{
				unseen:
				{
					bucket: "blocked",
					unseenError: true,
					erroredAt: "1999-12-31T00:00:02.000Z",
					failedAt: "1999-12-31T00:00:02.000Z",
				},
				seen:
				{
					bucket: "done",
					unseenError: undefined,
					erroredAt: undefined,
					failedAt: "1999-12-31T00:00:02.000Z",
				},
				expired:
				{
					bucket: "done",
					unseenError: undefined,
					erroredAt: undefined,
					failedAt: undefined,
				},
				ended:
				{
					bucket: "done",
					unseenError: undefined,
					erroredAt: undefined,
					failedAt: "1999-12-31T00:00:02.000Z",
				},
				working:
				{
					bucket: "working",
					unseenError: undefined,
					erroredAt: undefined,
					failedAt: undefined,
				},
				recovered:
				{
					bucket: "done",
					unseenError: undefined,
					erroredAt: undefined,
					failedAt: undefined,
				},
				retried:
				{
					bucket: "done",
					unseenError: undefined,
					erroredAt: undefined,
					failedAt: undefined,
				},
			},
		);
	});

	it("titles a bridged session named only by its pane name from its conversation", async () =>
	{
		// The worker skips sessions idle for more than two weeks, so the transcript was written a minute ago.
		const timestamp = new Date(Date.now() - 60_000).toISOString();
		const record = (fields: Record<string, unknown>) =>
			`${JSON.stringify(
				{
					sessionId: "session-test-100",
					timestamp,
					...fields,
				},
			)}\n`;
		await indexSession(
			record(
				{
					type: "custom-title",
					customTitle: "alice-project",
				},
			) +
				record(
					{
						type: "bridge-session",
						bridgeSessionId: "session_test_bridge",
						lastSequenceNum: 0,
					},
				) +
				record(
					{
						type: "user",
						uuid: "u-1",
						message:
						{
							role: "user",
							content: "Review pull request 910",
						},
					},
				) +
				record(
					{
						type: "assistant",
						uuid: "a-1",
						message:
						{
							role: "assistant",
							content: [
								{
									type: "text",
									text: "It looks good.",
								},
							],
						},
					},
				),
		);
		await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);
		db.index
			.update(schema.sessions)
			.set(
				{
					cwd: PROJECT_PATH,
				},
			)
			.run();
		let resolve = () =>
		{
		};
		const titled = new Promise<undefined>((done) =>
		{
			resolve = () =>
			{
				done(undefined);
			};
		});
		const stop = startSessionTitleWorker(
			{
				summariesDb: db.summaries,
				projectsDir: testDir,
				runModel: async () => Promise.resolve("Alice project pull request 910"),
				onTitle: () =>
				{
					resolve();
				},
			},
		);
		try
		{
			const titleOf = () => buildSessionSummaryPayloadFromDb(db.index, "session-test-100")?.title;
			const before = titleOf();
			await titled;

			expect(
				{
					before,
					after: titleOf(),
				},
			).toStrictEqual(
				{
					before: "alice-project",
					after: "Alice project pull request 910",
				},
			);
		}
		finally
		{
			stop();
		}
	});

	it("puts an unread session in Needs input once its last turn's verdict asks for input", async () =>
	{
		// The worker skips turns older than two weeks, so this turn ends a minute ago.
		const turnEndedAt = new Date(Date.now() - 60_000).toISOString();
		const record = (fields: Record<string, unknown>) =>
			`${JSON.stringify(
				{
					sessionId: "session-test-100",
					...fields,
				},
			)}\n`;
		await indexSession(
			record(
				{
					type: "user",
					uuid: "u-1",
					timestamp: turnEndedAt,
					message:
					{
						role: "user",
						content: "Fix it",
					},
				},
			) +
				record(
					{
						type: "assistant",
						uuid: "a-1",
						timestamp: turnEndedAt,
						message:
						{
							role: "assistant",
							content: [
								{
									type: "text",
									text: "Fixed. Your call: push it?",
								},
							],
						},
					},
				) +
				record(
					{
						type: "system",
						subtype: "turn_duration",
						durationMs: 1000,
						uuid: "s-1",
						timestamp: turnEndedAt,
					},
				),
		);
		await indexJsonlFile(db.index, join(testDir, PROJECT_ID, "session-test-100.jsonl"), PROJECT_ID);
		let resolve = () =>
		{
		};
		const judged = new Promise<undefined>((done) =>
		{
			resolve = () =>
			{
				done(undefined);
			};
		});
		const stop = startTurnVerdictWorker(
			{
				summariesDb: db.summaries,
				projectsDir: testDir,
				runModel: async () => Promise.resolve("NEEDS_INPUT"),
				onVerdict: () =>
				{
					resolve();
				},
			},
		);
		try
		{
			const bucketOf = () => buildSessionSummaryPayloadFromDb(db.index, "session-test-100")?.bucket;
			markSessionUnreviewed(db.index, "session-test-100", 1);
			const beforeVerdict = bucketOf();
			await judged;
			const unseen = bucketOf();
			markSessionReviewed(db.index, "session-test-100", 1);
			const seen = bucketOf();

			expect(
				{
					beforeVerdict,
					unseen,
					seen,
				},
			).toStrictEqual(
				{
					beforeVerdict: "done",
					unseen: "blocked",
					seen: "done",
				},
			);
		}
		finally
		{
			stop();
		}
	});

	it("lets a hook state written after the registry status win", async () =>
	{
		await indexSession();
		await registerProcess("waiting", 946_598_402_000);
		markSessionActive(
			"session-test-100",
			{
				cwd: PROJECT_PATH,
				model: "claude-test-model",
			},
		);
		setSessionState("session-test-100", "working");

		expect(stateOf()).toStrictEqual(
			{
				state: "working",
				bucket: "working",
				blockedSince: null,
			},
		);
	});
});
