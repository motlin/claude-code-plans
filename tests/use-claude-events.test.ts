import {describe, it, expect, vi} from "vite-plus/test";
import {QueryClient} from "@tanstack/react-query";
import
{
	applyMemoryChanged,
	applyMemoryRemoved,
	applyNotificationAdded,
	applyNotificationCleared,
	applyPlanChanged,
	applyPlanRemoved,
	applySessionAdded,
	applySessionLinesAppended,
	applySessionRemoved,
	applyReconnected,
	applySessionUpdated,
	applyTaskChanged,
	cachedSessionSummary,
	claudeEventsReducer,
	type ClaudeEventsState,
	type ClaudeEventsAction,
} from "../src/hooks/use-claude-events";
import
{
	DOMAIN_EVENTS,
	type MemorySummaryPayload,
	type NotificationEntryPayload,
	type PlanSummaryPayload,
	type SessionSummaryPayload,
} from "../src/lib/hook-events";
import {routinesQueryOptions, sessionLoopsQueryOptions} from "../src/lib/api/routines";
import {sessionQueryKeys, transcriptQueryOptions, type TranscriptData} from "../src/lib/api/sessions";
import type {LiveSubagentNode} from "../src/lib/live-subagent-store";

function makeSession(
	overrides: Partial<SessionSummaryPayload> &
	{
		id: string;
		project: string;
	},
): SessionSummaryPayload
{
	const {id, project, ...rest} = overrides;
	return {
		id,
		title: `Session ${id}`,
		summary: undefined,
		mtime: "1999-12-31T00:00:00.000Z",
		created: "1999-12-31T00:00:00.000Z",
		project,
		projectName: `Project ${project}`,
		messageCount: 0,
		gitBranch: undefined,
		archived: false,
		state: "unknown",
		bucket: "done",
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
		...rest,
	};
}

function makePlan(filename: string, title = filename): PlanSummaryPayload
{
	return {
		filename,
		title,
		mtime: "1999-12-31T00:00:00.000Z",
	};
}

function makeMemory(project: string, filename: string, title = filename): MemorySummaryPayload
{
	return {
		filename,
		title,
		mtime: "1999-12-31T00:00:00.000Z",
		project,
		projectName: `Project ${project}`,
	};
}

function makeInitialState(): ClaudeEventsState
{
	return {
		activeSessions: new Map(),
		hookContexts: new Map(),
		hookSchemaDrifts: new Map(),
		dismissedDrifts: new Set(),
		pendingTools: new Map(),
		failedTools: new Map(),
		compactingSessions: new Set(),
		notifications: new Map(),
		runningSubagents: new Map(),
		liveSubagents: new Map(),
		serverBuildSha: null,
	};
}

describe("claudeEventsReducer", () =>
{
	it("merges live turn context and clears paused work for the next prompt", () =>
	{
		const paused = claudeEventsReducer(
			makeInitialState(),
			{
				type: "SSE_EVENT",
				eventType: DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
				data:
				{
					sessionId: "session-test-100",
					sessionTitle: "Test session",
					promptId: "prompt-test-100",
					permissionMode: "auto",
					effortLevel: "high",
					backgroundTasks: [
						{
							id: "task-test-100",
							type: "agent",
							status: "running",
							description: "Inspect the example project",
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
				},
				timestamp: 1_000,
			},
		);

		const resumed = claudeEventsReducer(
			paused,
			{
				type: "SSE_EVENT",
				eventType: DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
				data:
				{
					sessionId: "session-test-100",
					promptId: "prompt-test-200",
					permissionMode: "",
					effortLevel: "",
					backgroundTasks: [],
					sessionCrons: [],
				},
				timestamp: 2_000,
			},
		);

		expect(resumed.hookContexts).toStrictEqual(
			new Map([
				[
					"session-test-100",
					{
						sessionId: "session-test-100",
						sessionTitle: "Test session",
						promptId: "prompt-test-200",
						permissionMode: "",
						effortLevel: "",
						backgroundTasks: [],
						sessionCrons: [],
					},
				],
			]),
		);
	});

	it("keeps the model and window a mid-session switch reported beside the turn context", () =>
	{
		const switched = claudeEventsReducer(
			makeInitialState(),
			{
				type: "SSE_EVENT",
				eventType: DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
				data:
				{
					sessionId: "session-test-100",
					model: "claude-haiku-5-5",
					contextWindowSize: 100_000,
				},
				timestamp: 1_000,
			},
		);
		const nextTurn = claudeEventsReducer(
			switched,
			{
				type: "SSE_EVENT",
				eventType: DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
				data:
				{
					sessionId: "session-test-100",
					permissionMode: "auto",
				},
				timestamp: 2_000,
			},
		);

		expect(nextTurn.hookContexts).toStrictEqual(
			new Map([
				[
					"session-test-100",
					{
						sessionId: "session-test-100",
						model: "claude-haiku-5-5",
						contextWindowSize: 100_000,
						permissionMode: "auto",
					},
				],
			]),
		);
	});

	it("hydrates running and recently-ended nodes from the SSE snapshot", () =>
	{
		const runningNode: LiveSubagentNode =
		{
			sessionId: "session-test",
			parentAgentId: null,
			agentType: "Explore",
			agentId: "agent-alice",
			description: "Inspect the test project",
			startedAt: "1999-12-31T00:00:00.000Z",
			endedAt: null,
		};
		const endedNode: LiveSubagentNode =
		{
			sessionId: "session-test",
			parentAgentId: "agent-alice",
			agentType: "Plan",
			agentId: "agent-bob",
			description: "Plan the test change",
			startedAt: "1999-12-31T00:00:01.000Z",
			endedAt: "1999-12-31T00:00:02.000Z",
		};

		const state = claudeEventsReducer(
			makeInitialState(),
			{
				type: "SSE_EVENT",
				eventType: DOMAIN_EVENTS.SUBAGENTS_SNAPSHOT,
				data:
				{
					subagents: [runningNode, endedNode],
				},
				timestamp: 1_000,
			},
		);

		expect(
			{
				liveSubagents: state.liveSubagents,
				runningSubagents: state.runningSubagents,
			},
		).toStrictEqual(
			{
				liveSubagents: new Map([
					["agent-alice", runningNode],
					["agent-bob", endedNode],
				]),
				runningSubagents: new Map([["session-test:alice", runningNode]]),
			},
		);
	});

	it("tracks a subagent from start through stop", () =>
	{
		const started = claudeEventsReducer(
			makeInitialState(),
			{
				type: "SSE_EVENT",
				eventType: DOMAIN_EVENTS.SUBAGENT_STARTED,
				data:
				{
					sessionId: "session-test",
					agentType: "Explore",
					agentId: "test-agent",
					description: "Inspect test behavior",
				},
				timestamp: 1_000,
			},
		);
		const startedNode =
		{
			sessionId: "session-test",
			parentAgentId: null,
			agentType: "Explore",
			agentId: "agent-test-agent",
			description: "Inspect test behavior",
			startedAt: "1970-01-01T00:00:01.000Z",
			endedAt: null,
		};
		expect(
			{
				runningSubagents: started.runningSubagents,
				liveSubagents: started.liveSubagents,
			},
		).toStrictEqual(
			{
				runningSubagents: new Map([["session-test:test-agent", startedNode]]),
				liveSubagents: new Map([["agent-test-agent", startedNode]]),
			},
		);

		const stopped = claudeEventsReducer(
			started,
			{
				type: "SSE_EVENT",
				eventType: DOMAIN_EVENTS.SUBAGENT_STOPPED,
				data:
				{
					sessionId: "session-test",
					agentType: "Explore",
					agentId: "agent-test-agent",
				},
				timestamp: 2_000,
			},
		);
		expect(
			{
				runningSubagents: stopped.runningSubagents,
				liveSubagents: stopped.liveSubagents,
			},
		).toStrictEqual(
			{
				runningSubagents: new Map(),
				liveSubagents: new Map([
					[
						"agent-test-agent",
						{
							...startedNode,
							endedAt: "1970-01-01T00:00:02.000Z",
						},
					],
				]),
			},
		);
	});

	it("handles session:start by adding to activeSessions", () =>
	{
		const state = makeInitialState();
		const action: ClaudeEventsAction =
		{
			type: "SSE_EVENT",
			eventType: "session:start",
			data:
			{
				sessionId: "abc-123",
				cwd: "/home/user/project",
				model: "opus",
			},
			timestamp: 1000,
		};
		const next = claudeEventsReducer(state, action);
		expect(next.activeSessions.has("abc-123")).toBe(true);
		expect(next.activeSessions.get("abc-123")).toStrictEqual(
			{
				sessionId: "abc-123",
				cwd: "/home/user/project",
				model: "opus",
				startedAt: 1000,
				lastActivity: 1000,
			},
		);
	});

	it("handles session:end by removing from activeSessions", () =>
	{
		const state = makeInitialState();
		state.activeSessions.set(
			"abc-123",
			{
				sessionId: "abc-123",
				cwd: "/home/user/project",
				model: "opus",
				startedAt: 1000,
				lastActivity: 1000,
			},
		);
		const action: ClaudeEventsAction =
		{
			type: "SSE_EVENT",
			eventType: "session:end",
			data:
			{
				sessionId: "abc-123",
			},
			timestamp: 2000,
		};
		const next = claudeEventsReducer(state, action);
		expect(next.activeSessions.has("abc-123")).toBe(false);
	});

	it("handles domain session:updated by touching lastActivity via the session payload id", () =>
	{
		const state = makeInitialState();
		state.activeSessions.set(
			"abc-123",
			{
				sessionId: "abc-123",
				cwd: "/home/user/project",
				model: "opus",
				startedAt: 1000,
				lastActivity: 1000,
			},
		);
		const action: ClaudeEventsAction =
		{
			type: "SSE_EVENT",
			eventType: "session:updated",
			data:
			{
				session:
				{
					id: "abc-123",
				},
			},
			timestamp: 3000,
		};
		const next = claudeEventsReducer(state, action);
		expect(next.activeSessions.get("abc-123")?.lastActivity).toBe(3000);
	});

	it("ignores non-lifecycle events without mutating state", () =>
	{
		const state = makeInitialState();
		const action: ClaudeEventsAction =
		{
			type: "SSE_EVENT",
			eventType: "task:changed",
			data:
			{
				taskId: "task-1",
			},
			timestamp: 5000,
		};
		const next = claudeEventsReducer(state, action);
		expect(next).toBe(state);
	});

	it("does not mutate the original state", () =>
	{
		const state = makeInitialState();
		const action: ClaudeEventsAction =
		{
			type: "SSE_EVENT",
			eventType: "session:start",
			data:
			{
				sessionId: "abc-123",
				cwd: "/tmp",
			},
			timestamp: 1000,
		};
		const next = claudeEventsReducer(state, action);
		expect(state.activeSessions.size).toBe(0);
		expect(next.activeSessions.size).toBe(1);
	});

	it("session:updated for unknown session does not add it", () =>
	{
		const state = makeInitialState();
		const action: ClaudeEventsAction =
		{
			type: "SSE_EVENT",
			eventType: "session:updated",
			data:
			{
				session:
				{
					id: "unknown-id",
				},
			},
			timestamp: 1000,
		};
		const next = claudeEventsReducer(state, action);
		expect(next.activeSessions.has("unknown-id")).toBe(false);
	});

	it("handles RESET action", () =>
	{
		const state = makeInitialState();
		state.activeSessions.set(
			"abc-123",
			{
				sessionId: "abc-123",
				cwd: "/tmp",
				model: "",
				startedAt: 1000,
				lastActivity: 1000,
			},
		);
		const action: ClaudeEventsAction =
		{
			type: "RESET",
		};
		const next = claudeEventsReducer(state, action);
		expect(next.activeSessions.size).toBe(0);
		expect(next.hookSchemaDrifts.size).toBe(0);
		expect(next.dismissedDrifts.size).toBe(0);
	});

	it("records session:tool-failed payloads into failedTools keyed by sessionId:toolUseId", () =>
	{
		const state = makeInitialState();
		const action: ClaudeEventsAction =
		{
			type: "SSE_EVENT",
			eventType: "session:tool-failed",
			data:
			{
				sessionId: "abc-123",
				toolName: "Bash",
				toolUseId: "toolu_fail_01",
				error: "exit 1",
			},
			timestamp: 5000,
		};
		const next = claudeEventsReducer(state, action);
		expect(next.failedTools.get("abc-123:toolu_fail_01")).toStrictEqual(
			{
				sessionId: "abc-123",
				toolName: "Bash",
				toolUseId: "toolu_fail_01",
				error: "exit 1",
			},
		);
	});

	it("session:tool-failed clears matching pending tool indicator", () =>
	{
		const state = makeInitialState();
		state.pendingTools.set(
			"abc-123",
			{
				sessionId: "abc-123",
				toolName: "Bash",
				toolUseId: "toolu_fail_01",
			},
		);
		const next = claudeEventsReducer(
			state,
			{
				type: "SSE_EVENT",
				eventType: "session:tool-failed",
				data:
				{
					sessionId: "abc-123",
					toolName: "Bash",
					toolUseId: "toolu_fail_01",
					error: "boom",
				},
				timestamp: 6000,
			},
		);
		expect(next.pendingTools.has("abc-123")).toBe(false);
		expect(next.failedTools.get("abc-123:toolu_fail_01")?.error).toBe("boom");
	});

	it("records hook:schema-drift payloads keyed by hookEventName", () =>
	{
		const state = makeInitialState();
		const action: ClaudeEventsAction =
		{
			type: "SSE_EVENT",
			eventType: "hook:schema-drift",
			data:
			{
				hookEventName: "PostToolUse",
				missingFields: ["tool_response.foo"],
				unknownFields: ["tool_input.experimental_flag"],
				count: 3,
			},
			timestamp: 5000,
		};
		const next = claudeEventsReducer(state, action);
		expect(next.hookSchemaDrifts.get("PostToolUse")).toStrictEqual(
			{
				hookEventName: "PostToolUse",
				missingFields: ["tool_response.foo"],
				unknownFields: ["tool_input.experimental_flag"],
				count: 3,
			},
		);
	});

	it("DISMISS_DRIFT hides the named drift until a fresh one arrives", () =>
	{
		const state = makeInitialState();
		state.hookSchemaDrifts.set(
			"PostToolUse",
			{
				hookEventName: "PostToolUse",
				missingFields: [],
				unknownFields: ["x"],
				count: 1,
			},
		);
		const dismissed = claudeEventsReducer(
			state,
			{
				type: "DISMISS_DRIFT",
				hookEventName: "PostToolUse",
			},
		);
		expect(dismissed.dismissedDrifts.has("PostToolUse")).toBe(true);

		// A new drift for the same event clears the dismissal.
		const next = claudeEventsReducer(
			dismissed,
			{
				type: "SSE_EVENT",
				eventType: "hook:schema-drift",
				data:
				{
					hookEventName: "PostToolUse",
					missingFields: [],
					unknownFields: ["y"],
					count: 2,
				},
				timestamp: 6000,
			},
		);
		expect(next.dismissedDrifts.has("PostToolUse")).toBe(false);
	});
});

describe("applySessionAdded", () =>
{
	it("invalidates every registered session-list shape", () =>
	{
		const queryClient = new QueryClient();
		const groupedKey = sessionQueryKeys.grouped();
		const recentKey = sessionQueryKeys.recent(20);
		const recentInfiniteKey = sessionQueryKeys.recentInfinite();
		queryClient.setQueryData(groupedKey, []);
		queryClient.setQueryData(
			recentKey,
			{
				sessions: [],
				nextCursor: null,
			},
		);
		queryClient.setQueryData(
			recentInfiniteKey,
			{
				pages: [],
				pageParams: [],
			},
		);

		applySessionAdded(
			queryClient,
			makeSession(
				{
					id: "new",
					project: "proj-a",
				},
			),
		);

		expect([
			queryClient.getQueryState(groupedKey)?.isInvalidated,
			queryClient.getQueryState(recentKey)?.isInvalidated,
			queryClient.getQueryState(recentInfiniteKey)?.isInvalidated,
		]).toStrictEqual([true, true, true]);
	});

	it("invalidates all plan link queries", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(
			["plans", "plan-a.md", "links"],
			[
				{
					sessionId: "s1",
				},
			],
		);
		queryClient.setQueryData(
			["plans", "plan-b.md", "links"],
			[
				{
					sessionId: "s2",
				},
			],
		);
		queryClient.setQueryData(
			["plans", "plan-a.md"],
			{
				content: "keep",
			},
		);

		applySessionAdded(
			queryClient,
			makeSession(
				{
					id: "new-1",
					project: "proj-a",
				},
			),
		);

		expect(queryClient.getQueryState(["plans", "plan-a.md", "links"])?.isInvalidated).toBe(true);
		expect(queryClient.getQueryState(["plans", "plan-b.md", "links"])?.isInvalidated).toBe(true);
		// Plan detail should not be invalidated by session addition.
		expect(queryClient.getQueryState(["plans", "plan-a.md"])?.isInvalidated).toBe(false);
	});
});

describe("applySessionRemoved", () =>
{
	it("invalidates every registered session-list shape", () =>
	{
		const queryClient = new QueryClient();
		const groupedKey = sessionQueryKeys.grouped();
		const recentKey = sessionQueryKeys.recent(20);
		const recentInfiniteKey = sessionQueryKeys.recentInfinite();
		queryClient.setQueryData(groupedKey, []);
		queryClient.setQueryData(
			recentKey,
			{
				sessions: [],
				nextCursor: null,
			},
		);
		queryClient.setQueryData(
			recentInfiniteKey,
			{
				pages: [],
				pageParams: [],
			},
		);

		applySessionRemoved(queryClient, "a1", "proj-a");

		expect([
			queryClient.getQueryState(groupedKey)?.isInvalidated,
			queryClient.getQueryState(recentKey)?.isInvalidated,
			queryClient.getQueryState(recentInfiniteKey)?.isInvalidated,
		]).toStrictEqual([true, true, true]);
	});

	it("invalidates the factory-keyed session subtree without removing data", () =>
	{
		const queryClient = new QueryClient();
		const detailKey = sessionQueryKeys.detail("a1");
		const transcriptKey = sessionQueryKeys.transcript("a1");
		const subagentsKey = sessionQueryKeys.subagents("a1");
		const unrelatedDetailKey = sessionQueryKeys.detail("a2");
		queryClient.setQueryData(
			detailKey,
			{
				id: "a1",
			},
		);
		queryClient.setQueryData(
			transcriptKey,
			{
				records: [],
				byteOffset: 0,
			},
		);
		queryClient.setQueryData(subagentsKey, [
			{
				name: "planner",
			},
		]);
		queryClient.setQueryData(
			unrelatedDetailKey,
			{
				id: "a2",
			},
		);

		applySessionRemoved(queryClient, "a1", "proj-a");

		expect(
			{
				detail: queryClient.getQueryData(detailKey),
				detailInvalidated: queryClient.getQueryState(detailKey)?.isInvalidated,
				subagents: queryClient.getQueryData(subagentsKey),
				subagentsInvalidated: queryClient.getQueryState(subagentsKey)?.isInvalidated,
				transcript: queryClient.getQueryData(transcriptKey),
				transcriptInvalidated: queryClient.getQueryState(transcriptKey)?.isInvalidated,
				unrelatedDetail: queryClient.getQueryData(unrelatedDetailKey),
				unrelatedDetailInvalidated: queryClient.getQueryState(unrelatedDetailKey)?.isInvalidated,
			},
		).toStrictEqual(
			{
				detail:
				{
					id: "a1",
				},
				detailInvalidated: true,
				subagents: [
					{
						name: "planner",
					},
				],
				subagentsInvalidated: true,
				transcript:
				{
					records: [],
					byteOffset: 0,
				},
				transcriptInvalidated: true,
				unrelatedDetail:
				{
					id: "a2",
				},
				unrelatedDetailInvalidated: false,
			},
		);
	});
});

describe("applySessionUpdated", () =>
{
	it("invalidates every registered session-list shape, the routines and the session's loops", () =>
	{
		const queryClient = new QueryClient();
		const groupedKey = sessionQueryKeys.grouped();
		const recentKey = sessionQueryKeys.recent(20);
		const recentInfiniteKey = sessionQueryKeys.recentInfinite();
		queryClient.setQueryData(groupedKey, []);
		queryClient.setQueryData(
			recentKey,
			{
				sessions: [],
				nextCursor: null,
			},
		);
		queryClient.setQueryData(
			recentInfiniteKey,
			{
				pages: [],
				pageParams: [],
			},
		);

		const loopsKey = sessionLoopsQueryOptions("a1").queryKey;
		const otherLoopsKey = sessionLoopsQueryOptions("b2").queryKey;
		queryClient.setQueryData(routinesQueryOptions.queryKey, []);
		queryClient.setQueryData(loopsKey, []);
		queryClient.setQueryData(otherLoopsKey, []);

		applySessionUpdated(
			queryClient,
			makeSession(
				{
					id: "a1",
					project: "proj-a",
					title: "New",
				},
			),
		);

		expect([
			queryClient.getQueryState(groupedKey)?.isInvalidated,
			queryClient.getQueryState(recentKey)?.isInvalidated,
			queryClient.getQueryState(recentInfiniteKey)?.isInvalidated,
			queryClient.getQueryState(routinesQueryOptions.queryKey)?.isInvalidated,
			queryClient.getQueryState(loopsKey)?.isInvalidated,
			queryClient.getQueryState(otherLoopsKey)?.isInvalidated,
		]).toStrictEqual([true, true, true, true, true, false]);
	});

	it("refetches the default recent list that session pages read even while no list observes it", async () =>
	{
		const queryClient = new QueryClient();
		const queryFn = vi.fn<
			() => Promise<
			{
				sessions: SessionSummaryPayload[];
				nextCursor: null;
			}>
		>(async () =>
			Promise.resolve(
				{
					sessions: [],
					nextCursor: null,
				},
			),
		);
		await queryClient.infiniteQuery(
			{
				queryKey: sessionQueryKeys.recentInfinite(),
				queryFn,
				initialPageParam: null,
			},
		);

		applySessionUpdated(
			queryClient,
			makeSession(
				{
					id: "a1",
					project: "proj-a",
					state: "working",
				},
			),
		);

		expect(queryFn).toHaveBeenCalledTimes(2);
	});

	it("invalidates session detail without invalidating its transcript", () =>
	{
		const queryClient = new QueryClient();
		const detailKey = sessionQueryKeys.detail("a1");
		const transcriptKey = sessionQueryKeys.transcript("a1");
		queryClient.setQueryData(
			detailKey,
			{
				title: "Old",
			},
		);
		queryClient.setQueryData(
			transcriptKey,
			{
				records: [],
				byteOffset: 0,
			},
		);

		applySessionUpdated(
			queryClient,
			makeSession(
				{
					id: "a1",
					project: "proj-a",
					title: "New",
				},
			),
		);

		expect(
			{
				detailInvalidated: queryClient.getQueryState(detailKey)?.isInvalidated,
				transcriptInvalidated: queryClient.getQueryState(transcriptKey)?.isInvalidated,
			},
		).toStrictEqual(
			{
				detailInvalidated: true,
				transcriptInvalidated: false,
			},
		);
	});

	it("invalidates the parent's detail only when it doesn't list the fork at its fork point yet", () =>
	{
		const parentInvalidated = (
			forks?:
			{
				sessionId: string;
				messageUuid: string;
			}[],
		) =>
		{
			const queryClient = new QueryClient();
			const parentKey = sessionQueryKeys.detail("parent");
			queryClient.setQueryData(
				parentKey,
				{
					title: "Parent",
					forks,
				},
			);
			applySessionUpdated(
				queryClient,
				makeSession(
					{
						id: "a1",
						project: "proj-a",
						forkedFromSessionId: "parent",
						forkedFromMessageUuid: "m2",
					},
				),
			);
			return queryClient.getQueryState(parentKey)?.isInvalidated;
		};
		const at = (messageUuid: string) => [
			{
				sessionId: "a1",
				messageUuid,
			},
		];

		expect(
			{
				unlisted: parentInvalidated(),
				movedPoint: parentInvalidated(at("m1")),
				listed: parentInvalidated(at("m2")),
			},
		).toStrictEqual(
			{
				unlisted: true,
				movedPoint: true,
				listed: false,
			},
		);
	});

	it("refetches the open-in data only when the summary's Remote Control state disagrees with it", () =>
	{
		const queryClient = new QueryClient();
		const openIn = (state: "on" | "off" | null) => (
		{
			cwd: "/tmp/test/alice-project",
			bridgeSessionId: null,
			remoteHistory: null,
			githubUrl: null,
			remoteControl:
				state === null
					? null
					:
						{
							state,
							url: state === "on" ? "https://claude.ai/code/session_x" : null,
						},
		});
		const invalidatedAfter = (cached: "on" | "off" | null, summary: "on" | "off" | undefined) =>
		{
			const key = sessionQueryKeys.openIn("a1");
			queryClient.setQueryData(key, openIn(cached));
			applySessionUpdated(
				queryClient,
				makeSession(
					{
						id: "a1",
						project: "proj-a",
						...(summary === undefined
							? {}
							:
								{
									remoteControlState: summary,
								}),
					},
				),
			);
			return queryClient.getQueryState(key)?.isInvalidated;
		};

		expect(
			{
				same: invalidatedAfter("on", "on"),
				tornDown: invalidatedAfter("on", "off"),
				bridged: invalidatedAfter("off", "on"),
				ended: invalidatedAfter("off", undefined),
				stillEnded: invalidatedAfter(null, undefined),
			},
		).toStrictEqual(
			{
				same: false,
				tornDown: true,
				bridged: true,
				ended: true,
				stillEnded: false,
			},
		);
	});
});

describe("applyReconnected", () =>
{
	it("invalidates a session's transcript and loops, which missed events change, but not its resources", () =>
	{
		const queryClient = new QueryClient();
		const keys = [
			sessionQueryKeys.transcript("a1"),
			sessionLoopsQueryOptions("a1").queryKey,
			sessionQueryKeys.resources("a1"),
		];
		for (const key of keys) queryClient.setQueryData(key, []);

		applyReconnected(queryClient);

		expect(keys.map((key) => queryClient.getQueryState(key)?.isInvalidated)).toStrictEqual([true, true, false]);
	});
});

describe("cachedSessionSummary", () =>
{
	it("reads the most recently fetched list's copy, so the session page agrees with the sidebar's filtered list", () =>
	{
		const queryClient = new QueryClient();
		const answered = makeSession(
			{
				id: "a1",
				project: "proj-a",
				state: "working",
				bucket: "working",
			},
		);
		const stale = makeSession(
			{
				id: "a1",
				project: "proj-a",
				state: "waiting",
				bucket: "blocked",
			},
		);
		// The default list was fetched while the question waited and has had no observer since.
		queryClient.setQueryData(
			sessionQueryKeys.recentInfinite(),
			{
				pages: [
					{
						sessions: [stale],
						nextCursor: null,
					},
				],
				pageParams: [null],
			},
			{
				updatedAt: 1000,
			},
		);
		queryClient.setQueryData(
			sessionQueryKeys.recentInfinite(undefined, "all"),
			{
				pages: [
					{
						sessions: [answered],
						nextCursor: null,
					},
				],
				pageParams: [null],
			},
			{
				updatedAt: 2000,
			},
		);
		queryClient.setQueryData(
			sessionQueryKeys.grouped(),
			[
				{
					sessions: [stale],
				},
			],
			{
				updatedAt: 1500,
			},
		);

		expect(cachedSessionSummary(queryClient, "a1")).toStrictEqual(answered);
	});
});

describe("applyPlanChanged", () =>
{
	it("invalidates the flat plans list so it refetches with up-to-date project links", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(["plans"], [makePlan("a.md")]);

		applyPlanChanged(queryClient, makePlan("a.md", "Updated"));

		const plansState = queryClient.getQueryState(["plans"]);
		expect(plansState?.isInvalidated).toBe(true);
	});

	it("invalidates plan detail and links queries keyed by the URL slug", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(["plans"], [makePlan("a.md")]);
		// planQueryOptions/planLinksQueryOptions key by the slug, not the filename.
		queryClient.setQueryData(
			["plans", "a"],
			{
				markdown: "old",
				mtime: null,
				title: "old",
			},
		);
		queryClient.setQueryData(["plans", "a", "links"], []);

		applyPlanChanged(queryClient, makePlan("a.md", "Updated"));

		const detailState = queryClient.getQueryState(["plans", "a"]);
		const linksState = queryClient.getQueryState(["plans", "a", "links"]);
		expect(detailState?.isInvalidated).toBe(true);
		expect(linksState?.isInvalidated).toBe(true);
	});
});

describe("applyPlanRemoved", () =>
{
	it("invalidates the flat plans list and removes the slug-keyed detail caches", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(["plans"], [makePlan("a.md"), makePlan("b.md")]);
		// planQueryOptions/planLinksQueryOptions key by the slug, not the filename.
		queryClient.setQueryData(
			["plans", "a"],
			{
				markdown: "a",
				mtime: null,
				title: "a",
			},
		);
		queryClient.setQueryData(["plans", "a", "links"], []);

		applyPlanRemoved(queryClient, "a.md");

		const plansState = queryClient.getQueryState(["plans"]);
		expect(plansState?.isInvalidated).toBe(true);
		expect(queryClient.getQueryData(["plans", "a"])).toBeUndefined();
		expect(queryClient.getQueryData(["plans", "a", "links"])).toBeUndefined();
	});
});

describe("applyMemoryChanged", () =>
{
	it("invalidates the project memory list and per-memory detail caches", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(
			["projects", "proj-a", "memories"],
			{
				project:
				{
					id: "proj-a",
					name: "Project A",
					projectPath: null,
				},
				memories: [],
			},
		);
		// memoryDetailQueryOptions keys by the slug, not the filename.
		queryClient.setQueryData(
			["projects", "proj-a", "memories", "MEMORY"],
			{
				markdown: "old",
				mtime: null,
				projectName: "Project A",
			},
		);

		applyMemoryChanged(queryClient, makeMemory("proj-a", "MEMORY.md", "Updated"));

		const listState = queryClient.getQueryState(["projects", "proj-a", "memories"]);
		const detailState = queryClient.getQueryState(["projects", "proj-a", "memories", "MEMORY"]);
		expect(listState?.isInvalidated).toBe(true);
		expect(detailState?.isInvalidated).toBe(true);
	});
});

describe("applyMemoryRemoved", () =>
{
	it("invalidates the project memory list and evicts the per-memory cache", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(
			["projects", "proj-a", "memories"],
			{
				project:
				{
					id: "proj-a",
					name: "Project A",
					projectPath: null,
				},
				memories: [],
			},
		);
		// memoryDetailQueryOptions keys by the slug, not the filename.
		queryClient.setQueryData(
			["projects", "proj-a", "memories", "MEMORY"],
			{
				markdown: "old",
				mtime: null,
				projectName: "Project A",
			},
		);
		queryClient.setQueryData(
			["projects", "proj-b", "memories", "OTHER"],
			{
				markdown: "keep",
				mtime: null,
				projectName: "Project B",
			},
		);

		applyMemoryRemoved(queryClient, "proj-a", "MEMORY.md");

		const listState = queryClient.getQueryState(["projects", "proj-a", "memories"]);
		expect(listState?.isInvalidated).toBe(true);
		expect(queryClient.getQueryData(["projects", "proj-a", "memories", "MEMORY"])).toBeUndefined();
		expect(queryClient.getQueryData(["projects", "proj-b", "memories", "OTHER"])).toStrictEqual(
			{
				markdown: "keep",
				mtime: null,
				projectName: "Project B",
			},
		);
	});

	it("is a no-op when the memories query has never been populated", () =>
	{
		const queryClient = new QueryClient();
		applyMemoryRemoved(queryClient, "proj-a", "MEMORY.md");
		expect(queryClient.getQueryData(["projects", "proj-a", "memories"])).toBeUndefined();
	});
});

describe("applyTaskChanged", () =>
{
	it("invalidates both the global and per-project task queries", () =>
	{
		const queryClient = new QueryClient();
		// Prime two task queries.
		queryClient.setQueryData(["tasks"], []);
		queryClient.setQueryData(["tasks", "project", "proj-a"], []);

		applyTaskChanged(queryClient, "proj-a");

		const globalState = queryClient.getQueryState(["tasks"]);
		const projectState = queryClient.getQueryState(["tasks", "project", "proj-a"]);
		expect(globalState?.isInvalidated).toBe(true);
		expect(projectState?.isInvalidated).toBe(true);
	});
});

function makeNotification(
	overrides: Partial<NotificationEntryPayload> &
	{
		id: string;
		projectId: string;
	},
): NotificationEntryPayload
{
	const {id, projectId, ...rest} = overrides;
	return {
		id,
		sessionId: `sess-${id}`,
		projectId,
		projectName: `Project ${projectId}`,
		message: `Message ${id}`,
		title: undefined,
		notificationType: "agent_needs_input",
		createdAt: 1_000,
		createdAtIso: "1999-12-31T00:00:00.000Z",
		...rest,
	};
}

type NotificationsData =
{
	notifications: Array<
		NotificationEntryPayload &
		{
			unread: boolean;
		}
	>;
};

describe("applyNotificationAdded", () =>
{
	it("prepends the new notification newest-first into both the global and per-project slices", () =>
	{
		const queryClient = new QueryClient();
		const existing = makeNotification(
			{
				id: "old",
				projectId: "proj-a",
			},
		);
		queryClient.setQueryData<NotificationsData>(
			["notifications"],
			{
				notifications: [
					{
						...existing,
						unread: false,
					},
				],
			},
		);
		queryClient.setQueryData<NotificationsData>(
			["notifications", "proj-a"],
			{
				notifications: [
					{
						...existing,
						unread: false,
					},
				],
			},
		);

		applyNotificationAdded(
			queryClient,
			makeNotification(
				{
					id: "new",
					projectId: "proj-a",
				},
			),
		);

		const global = queryClient.getQueryData<NotificationsData>(["notifications"]);
		const scoped = queryClient.getQueryData<NotificationsData>(["notifications", "proj-a"]);
		expect(
			global?.notifications.map(({id, unread}) => (
			{
				id,
				unread,
			})),
		).toStrictEqual([
			{
				id: "new",
				unread: true,
			},
			{
				id: "old",
				unread: false,
			},
		]);
		expect(
			scoped?.notifications.map(({id, unread}) => (
			{
				id,
				unread,
			})),
		).toStrictEqual([
			{
				id: "new",
				unread: true,
			},
			{
				id: "old",
				unread: false,
			},
		]);
	});

	it("replaces an existing entry with the same id and moves it to the front", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData<NotificationsData>(
			["notifications"],
			{
				notifications: [
					{
						...makeNotification(
							{
								id: "a",
								projectId: "proj-a",
								message: "old text",
							},
						),
						unread: false,
					},
					{
						...makeNotification(
							{
								id: "b",
								projectId: "proj-a",
							},
						),
						unread: false,
					},
				],
			},
		);

		applyNotificationAdded(
			queryClient,
			makeNotification(
				{
					id: "a",
					projectId: "proj-a",
					message: "new text",
				},
			),
		);

		const global = queryClient.getQueryData<NotificationsData>(["notifications"]);
		expect(
			global?.notifications.map(({id, message, unread}) => (
			{
				id,
				message,
				unread,
			})),
		).toStrictEqual([
			{
				id: "a",
				message: "new text",
				unread: true,
			},
			{
				id: "b",
				message: "Message b",
				unread: false,
			},
		]);
	});

	it("is a no-op when a slice has never been populated", () =>
	{
		const queryClient = new QueryClient();
		applyNotificationAdded(
			queryClient,
			makeNotification(
				{
					id: "x",
					projectId: "proj-a",
				},
			),
		);
		expect(queryClient.getQueryData(["notifications"])).toBeUndefined();
		expect(queryClient.getQueryData(["notifications", "proj-a"])).toBeUndefined();
	});
});

describe("applyNotificationCleared", () =>
{
	it("removes a single id from every matching slice", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData<NotificationsData>(
			["notifications"],
			{
				notifications: [
					{
						...makeNotification(
							{
								id: "a",
								projectId: "proj-a",
							},
						),
						unread: true,
					},
					{
						...makeNotification(
							{
								id: "b",
								projectId: "proj-b",
							},
						),
						unread: false,
					},
				],
			},
		);
		queryClient.setQueryData<NotificationsData>(
			["notifications", "proj-a"],
			{
				notifications: [
					{
						...makeNotification(
							{
								id: "a",
								projectId: "proj-a",
							},
						),
						unread: true,
					},
				],
			},
		);

		applyNotificationCleared(
			queryClient,
			{
				id: "a",
			},
		);

		expect(
			queryClient.getQueryData<NotificationsData>(["notifications"])?.notifications.map((n) => n.id),
		).toStrictEqual(["b"]);
		expect(queryClient.getQueryData<NotificationsData>(["notifications", "proj-a"])?.notifications).toStrictEqual(
			[],
		);
	});

	it("empties every slice when all:true", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData<NotificationsData>(
			["notifications"],
			{
				notifications: [
					{
						...makeNotification(
							{
								id: "a",
								projectId: "proj-a",
							},
						),
						unread: true,
					},
					{
						...makeNotification(
							{
								id: "b",
								projectId: "proj-b",
							},
						),
						unread: false,
					},
				],
			},
		);
		queryClient.setQueryData<NotificationsData>(
			["notifications", "proj-a"],
			{
				notifications: [
					{
						...makeNotification(
							{
								id: "a",
								projectId: "proj-a",
							},
						),
						unread: true,
					},
				],
			},
		);

		applyNotificationCleared(
			queryClient,
			{
				all: true,
			},
		);

		expect(queryClient.getQueryData<NotificationsData>(["notifications"])?.notifications).toStrictEqual([]);
		expect(queryClient.getQueryData<NotificationsData>(["notifications", "proj-a"])?.notifications).toStrictEqual(
			[],
		);
	});
});

// -----------------------------------------------------------------------
// applySessionLinesAppended
// -----------------------------------------------------------------------

function makeTranscriptCache(overrides?: Partial<TranscriptData>): TranscriptData
{
	return {
		records: [],
		byteOffset: 0,
		startIndex: 0,
		precedingMessageCount: 0,
		hiddenUuids: [],
		cuts: [],
		chainVersion: "v1",
		chapters: [],
		goalRows: [],
		...overrides,
	};
}

describe("applySessionLinesAppended", () =>
{
	it("ignores event when no cached data exists for the session", () =>
	{
		const queryClient = new QueryClient();
		applySessionLinesAppended(
			queryClient,
			"sess-1",
			{
				sessionId: "sess-1",
				startByteOffset: 0,
				nextByteOffset: 100,
				lines: [
					{
						type: "assistant",
						uuid: "a-1",
						message:
						{
							role: "assistant",
							content: [
								{
									type: "text",
									text: "hi",
								},
							],
						},
					},
				],
			},
		);
		expect(queryClient.getQueryData(sessionQueryKeys.transcript("sess-1"))).toBeUndefined();
	});

	it("appends new raw records to cached transcript data", () =>
	{
		const queryClient = new QueryClient();
		const existingRecord =
		{
			type: "user",
			uuid: "u-1",
			message:
			{
				role: "user",
				content: "hello",
			},
		};
		queryClient.setQueryData(
			sessionQueryKeys.transcript("sess-1"),
			makeTranscriptCache(
				{
					records: [existingRecord],
					byteOffset: 100,
				},
			),
		);

		const newRecord =
		{
			type: "assistant",
			uuid: "a-1",
			timestamp: "1999-12-31T00:00:00Z",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "response",
					},
				],
			},
		};
		applySessionLinesAppended(
			queryClient,
			"sess-1",
			{
				sessionId: "sess-1",
				startByteOffset: 100,
				nextByteOffset: 200,
				lines: [newRecord],
			},
		);

		const cached = queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))!;
		expect(cached).toStrictEqual(
			{
				records: [existingRecord, newRecord],
				byteOffset: 200,
				startIndex: 0,
				precedingMessageCount: 0,
				hiddenUuids: [],
				cuts: [],
				chainVersion: "v1",
				chapters: [],
				goalRows: [],
			},
		);
	});

	it("adds an appended chapter call to the cached chapters and drops one a failed result removes", () =>
	{
		const queryClient = new QueryClient();
		const early =
		{
			id: "toolu_early",
			title: "Early",
			uuid: "a-0",
			recordIndex: 0,
		};
		const failed =
		{
			id: "toolu_failed",
			title: "Failed",
			uuid: "a-1",
			recordIndex: 1,
		};
		queryClient.setQueryData(
			sessionQueryKeys.transcript("sess-1"),
			makeTranscriptCache(
				{
					records: [
						{
							type: "user",
							uuid: "u-0",
						},
						{
							type: "user",
							uuid: "u-1",
						},
					],
					chapters: [early, failed],
				},
			),
		);

		applySessionLinesAppended(
			queryClient,
			"sess-1",
			{
				sessionId: "sess-1",
				startByteOffset: 0,
				nextByteOffset: 100,
				lines: [
					{
						type: "user",
						uuid: "r-1",
						message:
						{
							role: "user",
							content: [
								{
									type: "tool_result",
									tool_use_id: "toolu_failed",
									content: "boom",
									is_error: true,
								},
							],
						},
					},
					{
						type: "assistant",
						uuid: "a-3",
						message:
						{
							role: "assistant",
							content: [
								{
									type: "tool_use",
									id: "toolu_late",
									name: "MarkChapter",
									input:
									{
										title: "Late",
									},
								},
							],
						},
					},
				],
			},
		);

		const cached = queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))!;
		expect(cached.chapters).toStrictEqual([
			early,
			{
				id: "toolu_late",
				title: "Late",
				uuid: "a-3",
				recordIndex: 3,
			},
		]);
	});

	it("adds an appended goal_status row to the cached goal rows", () =>
	{
		const queryClient = new QueryClient();
		const early =
		{
			timestamp: "2001-01-01T00:00:00.000Z",
			attachment:
			{
				met: false,
				sentinel: true,
				condition: "fake goal",
			},
		};
		queryClient.setQueryData(
			sessionQueryKeys.transcript("sess-1"),
			makeTranscriptCache(
				{
					goalRows: [early],
				},
			),
		);

		applySessionLinesAppended(
			queryClient,
			"sess-1",
			{
				sessionId: "sess-1",
				startByteOffset: 0,
				nextByteOffset: 100,
				lines: [
					{
						type: "attachment",
						uuid: "g-1",
						timestamp: "2001-01-01T00:01:00.000Z",
						attachment:
						{
							type: "goal_status",
							met: false,
							condition: "fake goal",
							reason: "fake reason",
						},
					},
				],
			},
		);

		expect(queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))?.goalRows).toStrictEqual(
			[
				early,
				{
					timestamp: "2001-01-01T00:01:00.000Z",
					attachment:
					{
						met: false,
						condition: "fake goal",
						reason: "fake reason",
					},
				},
			],
		);
	});

	it("marks the api request log stale only when api request records are appended", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(sessionQueryKeys.transcript("sess-1"), makeTranscriptCache());
		queryClient.setQueryData(
			sessionQueryKeys.apiRequests("sess-1"),
			{
				requests: {},
				shapes: {},
			},
		);
		const isStale = () => queryClient.getQueryState(sessionQueryKeys.apiRequests("sess-1"))?.isInvalidated;

		applySessionLinesAppended(
			queryClient,
			"sess-1",
			{
				sessionId: "sess-1",
				startByteOffset: 0,
				nextByteOffset: 100,
				lines: [
					{
						type: "user",
						uuid: "u-1",
						message:
						{
							role: "user",
							content: "hello",
						},
					},
				],
			},
		);
		expect(isStale()).toBe(false);

		applySessionLinesAppended(
			queryClient,
			"sess-1",
			{
				sessionId: "sess-1",
				startByteOffset: 100,
				nextByteOffset: 200,
				lines: [
					{
						type: "api-request",
						id: "r1",
					},
				],
			},
		);
		expect(isStale()).toBe(true);
	});

	it("does not modify cache when lines array is empty", () =>
	{
		const queryClient = new QueryClient();
		const original = makeTranscriptCache(
			{
				byteOffset: 50,
			},
		);
		queryClient.setQueryData(sessionQueryKeys.transcript("sess-1"), original);

		applySessionLinesAppended(
			queryClient,
			"sess-1",
			{
				sessionId: "sess-1",
				startByteOffset: 50,
				nextByteOffset: 50,
				lines: [],
			},
		);

		const cached = queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))!;
		expect(cached).toBe(original);
	});

	it("appends all record types including non-user/assistant", () =>
	{
		const queryClient = new QueryClient();
		queryClient.setQueryData(
			sessionQueryKeys.transcript("sess-1"),
			makeTranscriptCache(
				{
					byteOffset: 50,
				},
			),
		);

		const records = [
			{
				type: "progress",
				uuid: "p-1",
			},
			{
				type: "assistant",
				uuid: "a-1",
				message:
				{
					role: "assistant",
					content: "hi",
				},
			},
		];
		applySessionLinesAppended(
			queryClient,
			"sess-1",
			{
				sessionId: "sess-1",
				startByteOffset: 50,
				nextByteOffset: 100,
				lines: records,
			},
		);

		const cached = queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))!;
		expect(cached).toStrictEqual(
			{
				records,
				byteOffset: 100,
				startIndex: 0,
				precedingMessageCount: 0,
				hiddenUuids: [],
				cuts: [],
				chainVersion: "v1",
				chapters: [],
				goalRows: [],
			},
		);
	});

	it("preserves an appended line when an older in-flight refetch resolves afterward", async () =>
	{
		const queryClient = new QueryClient();
		const queryKey = sessionQueryKeys.transcript("session-test-100");
		const existingRecord =
		{
			type: "user",
			uuid: "user-test-100",
			message:
			{
				role: "user",
				content: "hello",
			},
		};
		const appendedRecord =
		{
			type: "assistant",
			uuid: "assistant-test-100",
			message:
			{
				role: "assistant",
				content: "response",
			},
		};
		queryClient.setQueryData(
			queryKey,
			makeTranscriptCache(
				{
					records: [existingRecord],
					byteOffset: 100,
				},
			),
		);
		let resolveRefetch: () => void = () => undefined;
		const responseReady = new Promise<void>((resolve) =>
		{
			resolveRefetch = resolve;
		});
		const refetch = queryClient.query(
			{
				...transcriptQueryOptions("session-test-100"),
				staleTime: 0,
				queryFn: async () =>
				{
					await responseReady;
					return makeTranscriptCache(
						{
							records: [existingRecord],
							byteOffset: 100,
						},
					);
				},
			},
		);

		applySessionLinesAppended(
			queryClient,
			"session-test-100",
			{
				sessionId: "session-test-100",
				startByteOffset: 100,
				nextByteOffset: 200,
				lines: [appendedRecord],
			},
		);
		resolveRefetch();
		await refetch;

		expect(queryClient.getQueryData<TranscriptData>(queryKey)).toStrictEqual(
			{
				records: [existingRecord, appendedRecord],
				byteOffset: 200,
				startIndex: 0,
				precedingMessageCount: 0,
				hiddenUuids: [],
				cuts: [],
				chainVersion: "v1",
				chapters: [],
				goalRows: [],
			},
		);
	});

	it("does not duplicate a line appended after a refetch already returned it", async () =>
	{
		const queryClient = new QueryClient();
		const queryKey = sessionQueryKeys.transcript("session-test-100");
		const existingRecord =
		{
			type: "user",
			uuid: "user-test-100",
			message:
			{
				role: "user",
				content: "hello",
			},
		};
		const appendedRecord =
		{
			type: "assistant",
			uuid: "assistant-test-100",
			message:
			{
				role: "assistant",
				content: "response",
			},
		};
		queryClient.setQueryData(
			queryKey,
			makeTranscriptCache(
				{
					records: [existingRecord],
					byteOffset: 100,
				},
			),
		);

		await queryClient.query(
			{
				...transcriptQueryOptions("session-test-100"),
				staleTime: 0,
				queryFn: async () =>
					Promise.resolve(
						makeTranscriptCache(
							{
								records: [existingRecord, appendedRecord],
								byteOffset: 200,
							},
						),
					),
			},
		);
		applySessionLinesAppended(
			queryClient,
			"session-test-100",
			{
				sessionId: "session-test-100",
				startByteOffset: 100,
				nextByteOffset: 200,
				lines: [appendedRecord],
			},
		);

		expect(queryClient.getQueryData<TranscriptData>(queryKey)).toStrictEqual(
			{
				records: [existingRecord, appendedRecord],
				byteOffset: 200,
				startIndex: 0,
				precedingMessageCount: 0,
				hiddenUuids: [],
				cuts: [],
				chainVersion: "v1",
				chapters: [],
				goalRows: [],
			},
		);
	});
});
