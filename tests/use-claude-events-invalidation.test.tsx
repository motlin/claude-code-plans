// @vitest-environment jsdom

import {QueryClient, QueryClientProvider, QueryObserver, useQuery} from "@tanstack/react-query";
import {act, cleanup, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";
import {useEffect, type ReactNode} from "react";
import {ClientHealthSource} from "../src/components/client-health-source";
import {HookSchemaDriftBanner} from "../src/components/hook-schema-drift-banner";
import {useSubscribeSessionRemovals, useSubscribeSessionStates} from "../src/hooks/use-claude-events";
import {browserStaleChunkDeps, reloadForStaleChunk, STALE_CHUNK_RELOAD_KEY} from "../src/lib/stale-chunk-reload";
import {ClaudeEventsProvider} from "../src/components/claude-events-provider";
import {ToastProvider} from "../src/components/toast";
import {sessionQueryKeys, transcriptQueryOptions, type TranscriptData} from "../src/lib/api/sessions";
import {herdrConnectionQueryOptions} from "../src/lib/api/herdr-connection";
import {watchVisibleDiff} from "../src/lib/diff-auto-refresh";
import {DOMAIN_EVENTS, HERDR_EVENTS, SSE_EVENTS, type SessionSummaryPayload} from "../src/lib/hook-events";

class TestEventSource extends EventTarget
{
	static current: TestEventSource | null = null;

	static all: TestEventSource[] = [];

	readonly close = vi.fn<() => void>();
	readyState = 0;
	onerror: ((event: Event) => void) | null = null;

	constructor(readonly url: string | URL)
	{
		super();
		TestEventSource.current = this;
		TestEventSource.all.push(this);
	}

	emit(type: string, data: Record<string, unknown> = {}): void
	{
		this.dispatchEvent(
			new MessageEvent(
				type,
				{
					data: JSON.stringify(data),
				},
			),
		);
	}

	/** A dropped connection followed by the browser's automatic reconnect. */
	reconnect(): void
	{
		this.onerror?.(new Event("error"));
		this.dispatchEvent(new Event("open"));
	}

	/** A 503 while the dev server restarts: the browser closes the stream for good. */
	fail(): void
	{
		this.readyState = 2;
		this.onerror?.(new Event("error"));
	}
}

function RemovalProbe({onRemoved}: {onRemoved: (sessionId: string) => void}): null
{
	const subscribe = useSubscribeSessionRemovals();
	useEffect(() => subscribe(onRemoved), [subscribe, onRemoved]);
	return null;
}

function SessionStateProbe({onState}: {onState: (label: string) => void}): null
{
	const subscribe = useSubscribeSessionStates();
	useEffect(
		() =>
			subscribe((session) =>
			{
				onState(session.label);
			}),
		[subscribe, onState],
	);
	return null;
}

function renderProvider(children: ReactNode = <div />):
{
	client: QueryClient;
	eventSource: TestEventSource;
}
{
	const client = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
				},
			},
		},
	);
	client.setQueryData(["terminal", "placements"], []);
	client.setQueryData(["herdr", "panes"], []);
	client.setQueryData(["herdr", "workspaces"], []);
	client.setQueryData(
		["herdr", "terminals"],
		{
			workspaces: [],
		},
	);

	render(
		<QueryClientProvider client={client}>
			<ClaudeEventsProvider>{children}</ClaudeEventsProvider>
		</QueryClientProvider>,
	);

	const eventSource = TestEventSource.current;
	if (eventSource === null) throw new Error("Expected ClaudeEventsProvider to open EventSource");
	return {
		client,
		eventSource,
	};
}

function invalidationState(client: QueryClient)
{
	return {
		herdrPanes: client.getQueryState(["herdr", "panes"])?.isInvalidated,
		herdrWorkspaces: client.getQueryState(["herdr", "workspaces"])?.isInvalidated,
		herdrTerminals: client.getQueryState(["herdr", "terminals"])?.isInvalidated,
		terminalPlacements: client.getQueryState(["terminal", "placements"])?.isInvalidated,
	};
}

describe("ClaudeEventsProvider terminal placement invalidation", () =>
{
	beforeEach(() =>
	{
		TestEventSource.current = null;
		vi.stubGlobal("EventSource", TestEventSource);
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("invalidates terminal placements when a prompt is submitted", () =>
	{
		const {client, eventSource} = renderProvider();

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_PROMPT_SUBMITTED,
				{
					sessionId: "session-test-100",
				},
			);
		});

		expect(invalidationState(client)).toStrictEqual(
			{
				herdrPanes: false,
				herdrWorkspaces: false,
				herdrTerminals: false,
				terminalPlacements: true,
			},
		);
	});

	it("invalidates terminal placements on session lifecycle events", () =>
	{
		const {client, eventSource} = renderProvider();

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_STARTED,
				{
					sessionId: "session-test-100",
				},
			);
		});

		expect(invalidationState(client)).toStrictEqual(
			{
				herdrPanes: false,
				herdrWorkspaces: false,
				herdrTerminals: false,
				terminalPlacements: true,
			},
		);
	});

	it("invalidates terminal placements and every Herdr read model on Herdr events", () =>
	{
		const {client, eventSource} = renderProvider();

		act(() =>
		{
			eventSource.emit(HERDR_EVENTS.PANE_CREATED);
		});

		expect(invalidationState(client)).toStrictEqual(
			{
				herdrPanes: true,
				herdrWorkspaces: true,
				herdrTerminals: true,
				terminalPlacements: true,
			},
		);
	});

	it("refetches only the session lists that carry terminal hosts on Herdr events, not the open session's queries", () =>
	{
		const {client, eventSource} = renderProvider();
		const keys =
		{
			recent: sessionQueryKeys.recent(20),
			recentInfinite: sessionQueryKeys.recentInfinite(),
			grouped: sessionQueryKeys.grouped(),
			byIds: sessionQueryKeys.byIds(["session-a"]),
			active: sessionQueryKeys.active(),
			titles: sessionQueryKeys.titles(["session-a"]),
			identity: sessionQueryKeys.identity("session-a"),
			detail: sessionQueryKeys.detail("session-a"),
			transcript: sessionQueryKeys.transcript("session-a"),
			resources: sessionQueryKeys.resources("session-a"),
			apiRequests: sessionQueryKeys.apiRequests("session-a"),
			subagents: sessionQueryKeys.subagents("session-a"),
			workflows: sessionQueryKeys.workflows("session-a"),
			contextBreakdown: sessionQueryKeys.contextBreakdown("session-a"),
			openIn: sessionQueryKeys.openIn("session-a"),
		};
		for (const key of Object.values(keys)) client.setQueryData(key, {});

		act(() =>
		{
			for (const type of [HERDR_EVENTS.PANE_UPDATED, HERDR_EVENTS.PANE_AGENT_STATUS_CHANGED])
			{
				eventSource.emit(type);
			}
		});

		expect(
			Object.fromEntries(
				Object.entries(keys).map(([name, key]) => [name, client.getQueryState(key)?.isInvalidated]),
			),
		).toStrictEqual(
			{
				recent: true,
				recentInfinite: true,
				grouped: true,
				byIds: true,
				active: false,
				titles: false,
				identity: false,
				detail: false,
				transcript: false,
				resources: false,
				apiRequests: false,
				subagents: false,
				workflows: false,
				contextBreakdown: false,
				openIn: false,
			},
		);
	});

	it("stores the herdr connection's reconnect state from its event without refetching the Herdr read models", () =>
	{
		const {client, eventSource} = renderProvider();

		act(() =>
		{
			eventSource.emit(
				HERDR_EVENTS.CONNECTION_CHANGED,
				{
					reconnecting: true,
				},
			);
		});

		expect(
			{
				connection: client.getQueryData(herdrConnectionQueryOptions.queryKey),
				invalidation: invalidationState(client),
			},
		).toStrictEqual(
			{
				connection:
				{
					reconnecting: true,
				},
				invalidation:
				{
					herdrPanes: false,
					herdrWorkspaces: false,
					herdrTerminals: false,
					terminalPlacements: false,
				},
			},
		);
	});

	it("tells session-removal subscribers which session the index dropped", () =>
	{
		const removed: string[] = [];
		const {eventSource} = renderProvider(<RemovalProbe onRemoved={(sessionId) => removed.push(sessionId)} />);

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_REMOVED,
				{
					sessionId: "session-test-100",
					projectDir: "-Users-test-project",
				},
			);
		});

		expect(removed).toStrictEqual(["session-test-100"]);
	});

	it("labels a session no summary has named Untitled, never by its id", () =>
	{
		const labels: string[] = [];
		const {eventSource} = renderProvider(<SessionStateProbe onState={(label) => labels.push(label)} />);

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_PROMPT_SUBMITTED,
				{
					sessionId: "session-test-100",
				},
			);
		});

		expect(labels).toStrictEqual(["Untitled"]);
	});
});

describe("ClaudeEventsProvider SSE reconnect", () =>
{
	const SESSION_ID = "session-test-100";

	beforeEach(() =>
	{
		TestEventSource.current = null;
		vi.stubGlobal("EventSource", TestEventSource);
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("drops the schema-drift banner, which a restarted server may no longer report", () =>
	{
		const {eventSource} = renderProvider(<HookSchemaDriftBanner />);
		const reportDrift = (): void =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.HOOK_SCHEMA_DRIFT,
				{
					hookEventName: "Stop",
					missingFields: [],
					unknownFields: ["example_field"],
					count: 1,
				},
			);
		};
		const bannerShown = (): boolean => screen.queryByText("Unknown: example_field") !== null;

		act(reportDrift);
		const reported = bannerShown();
		act(() =>
		{
			eventSource.reconnect();
		});
		const reconnected = bannerShown();
		act(reportDrift);

		expect([reported, reconnected, bannerShown()]).toStrictEqual([true, false, true]);
	});

	it("invalidates only the queries an event could have changed while disconnected", async () =>
	{
		const {client, eventSource} = renderProvider();
		const keys =
		{
			groupedSessions: sessionQueryKeys.grouped(5),
			recentSessions: sessionQueryKeys.recent(50),
			activeSessions: sessionQueryKeys.active(300_000),
			sessionDetail: sessionQueryKeys.detail(SESSION_ID),
			sessionIdentity: sessionQueryKeys.identity("session_alice_100"),
			transcript: sessionQueryKeys.transcript(SESSION_ID),
			approvals: ["approvals"],
			notifications: ["notifications"],
			subagents: sessionQueryKeys.subagents(SESSION_ID),
			artifacts: sessionQueryKeys.artifacts(SESSION_ID),
			plans: ["plans"],
			localAccount: ["local-account"],
			applicationSettings: ["application-settings"],
			herdrPanes: ["herdr", "panes"],
		} as const;
		for (const key of Object.values(keys)) client.setQueryData(key, {});

		act(() =>
		{
			eventSource.reconnect();
		});

		await waitFor(() =>
		{
			expect(
				Object.fromEntries(
					Object.entries(keys).map(([name, key]) => [name, client.getQueryState(key)?.isInvalidated]),
				),
			).toStrictEqual(
				{
					groupedSessions: true,
					recentSessions: true,
					activeSessions: true,
					sessionDetail: true,
					sessionIdentity: true,
					transcript: true,
					approvals: true,
					notifications: true,
					subagents: false,
					artifacts: false,
					plans: false,
					localAccount: false,
					applicationSettings: false,
					herdrPanes: false,
				},
			);
		});
	});

	it.each([DOMAIN_EVENTS.SESSION_ADDED, DOMAIN_EVENTS.SESSION_UPDATED, DOMAIN_EVENTS.SESSION_REMOVED])(
		"invalidates all cached aliases after %s, including another session's potential collision",
		async (event) =>
		{
			const {client, eventSource} = renderProvider();
			const aliases = [
				sessionQueryKeys.identity("session_alice_100"),
				sessionQueryKeys.identity("session_charlie_100"),
			];
			for (const key of aliases)
				client.setQueryData(
					key,
					{
						sessionId: "session-alice",
					},
				);
			client.setQueryData(
				sessionQueryKeys.transcript("session-alice"),
				{
					records: [],
					byteOffset: 0,
				},
			);
			act(() =>
			{
				eventSource.emit(
					event,
					event === DOMAIN_EVENTS.SESSION_REMOVED
						?
							{
								sessionId: "session-bob",
								projectDir: "example-project",
							}
						:
							{
								session:
								{
									// A key this client does not know yet must not drop the event.
									exampleNewField: "example",
									id: "session-bob",
									title: "Example Bob session",
									summary: undefined,
									mtime: "1999-12-31T00:00:00.000Z",
									created: "1999-12-31T00:00:00.000Z",
									project: "example-project",
									projectName: "Example project",
									messageCount: 0,
									gitBranch: undefined,
									archived: false,
									state: "idle",
									bucket: "done",
									liveAgentCount: 0,
									unseen: false,
									blockedSince: null,
								} satisfies SessionSummaryPayload &
								{
									exampleNewField: string;
								},
							},
				);
			});
			await waitFor(() =>
			{
				expect(
					{
						aliases: aliases.map((key) => client.getQueryState(key)?.isInvalidated),
						transcript: client.getQueryState(sessionQueryKeys.transcript("session-alice"))?.isInvalidated,
					},
				).toStrictEqual(
					{
						aliases: [true, true],
						transcript: false,
					},
				);
			});
		},
	);

	it("refetches the session lists once for a batch of changed sessions, and each changed session's detail", async () =>
	{
		const fetched: string[] = [];
		const removed: string[] = [];
		function ListProbe(): null
		{
			useQuery(
				{
					queryKey: sessionQueryKeys.recent(50),
					queryFn: async () =>
					{
						fetched.push("recent");
						return Promise.resolve(null);
					},
					staleTime: Infinity,
				},
			);
			return null;
		}
		const {client, eventSource} = renderProvider(
			<>
				<ListProbe />
				<RemovalProbe onRemoved={(sessionId) => removed.push(sessionId)} />
			</>,
		);
		await waitFor(() =>
		{
			expect(fetched).toStrictEqual(["recent"]);
		});
		const keys =
		{
			added: sessionQueryKeys.detail("session-added"),
			firstUpdated: sessionQueryKeys.detail("session-updated-1"),
			secondUpdated: sessionQueryKeys.detail("session-updated-2"),
			removed: sessionQueryKeys.detail("session-removed"),
			projects: ["projects"],
			addedProject: ["project", "project-session-added"],
			updatedProject: ["project", "project-session-updated-1"],
			removedProject: ["project", "project-removed"],
			planLinks: ["plans", "example-plan", "links"],
			identity: sessionQueryKeys.identity("session_alice_100"),
		};
		for (const key of Object.values(keys)) client.setQueryData(key, {});
		const summary = (id: string): SessionSummaryPayload => (
		{
			id,
			title: "Example session",
			summary: undefined,
			mtime: "1999-12-31T00:00:00.000Z",
			created: "1999-12-31T00:00:00.000Z",
			project: `project-${id}`,
			projectName: "Example project",
			messageCount: 0,
			gitBranch: undefined,
			archived: false,
			state: "idle",
			bucket: "done",
			liveAgentCount: 0,
			unseen: false,
			blockedSince: null,
		});

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSIONS_CHANGED,
				{
					added: [summary("session-added")],
					updated: [summary("session-updated-1"), summary("session-updated-2")],
					removed: [
						{
							sessionId: "session-removed",
							projectDir: "project-removed",
						},
					],
				},
			);
		});

		await waitFor(() =>
		{
			expect(
				{
					fetched,
					removed,
					invalidated: Object.fromEntries(
						Object.entries(keys).map(([name, key]) => [name, client.getQueryState(key)?.isInvalidated]),
					),
				},
			).toStrictEqual(
				{
					fetched: ["recent", "recent"],
					removed: ["session-removed"],
					invalidated:
					{
						added: false,
						firstUpdated: true,
						secondUpdated: true,
						removed: true,
						projects: true,
						addedProject: true,
						updatedProject: false,
						removedProject: true,
						planLinks: true,
						identity: true,
					},
				},
			);
		});
	});

	it("refetches only the details of sessions showing a PR whose checks changed, not their lists or transcripts", () =>
	{
		const {client, eventSource} = renderProvider();
		const detail = (url: string) => (
		{
			prStatus:
			{
				number: 42,
				state: "open",
				url,
			},
		});
		const url = "https://github.com/alice/widgets/pull/42";
		const queries =
		{
			shown: [sessionQueryKeys.detail("session-a"), detail(url)],
			otherPr: [sessionQueryKeys.detail("session-b"), detail("https://github.com/alice/widgets/pull/43")],
			noPr: [sessionQueryKeys.detail("session-c"), {}],
			missing: [sessionQueryKeys.detail("session-d"), null],
			transcript: [sessionQueryKeys.transcript("session-a"), {}],
			recent: [sessionQueryKeys.recent(50), {}],
		} as const;
		for (const [key, data] of Object.values(queries)) client.setQueryData(key, data);

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.PR_CHECKS_CHANGED,
				{
					url,
				},
			);
		});

		expect(
			Object.fromEntries(
				Object.entries(queries).map(([name, [key]]) => [name, client.getQueryState(key)?.isInvalidated]),
			),
		).toStrictEqual(
			{
				shown: true,
				otherPr: false,
				noPr: false,
				missing: false,
				transcript: false,
				recent: false,
			},
		);
	});

	it("does not resolve identity from transcript lines emitted before indexing commits", () =>
	{
		const {client, eventSource} = renderProvider();
		const key = sessionQueryKeys.identity("session_alice_100");
		client.setQueryData(
			key,
			{
				sessionId: "session-alice",
			},
		);
		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_LINES_APPENDED,
				{
					sessionId: "session-bob",
					startByteOffset: 0,
					nextByteOffset: 100,
					lines: [
						{
							type: "bridge-session",
							sessionId: "session-bob",
							bridgeSessionId: "cse_alice_100",
							lastSequenceNum: 0,
						},
					],
				},
			);
		});
		expect(
			{
				identity: client.getQueryData(key),
				invalidated: client.getQueryState(key)?.isInvalidated,
			},
		).toStrictEqual(
			{
				identity:
				{
					sessionId: "session-alice",
				},
				invalidated: false,
			},
		);
	});

	it("does not invalidate anything on the first open", () =>
	{
		const {client, eventSource} = renderProvider();
		client.setQueryData(sessionQueryKeys.transcript(SESSION_ID), {});

		act(() =>
		{
			eventSource.dispatchEvent(new Event("open"));
		});

		expect(client.getQueryState(sessionQueryKeys.transcript(SESSION_ID))?.isInvalidated).toBe(false);
	});

	it("catches the open transcript up on lines appended while disconnected, however many, keeping the pages it holds", async () =>
	{
		const record = (uuid: string) => (
		{
			uuid,
			type: "assistant",
		});
		const cached: TranscriptData =
		{
			records: [record("uuid-0"), record("uuid-1")],
			byteOffset: 0,
			startIndex: 0,
			precedingMessageCount: 0,
			hiddenUuids: [],
			cuts: [],
			chainVersion: "v1",
			chapters: [],
			goalRows: [],
		};
		const tail: TranscriptData =
		{
			records: [record("uuid-3")],
			byteOffset: 0,
			startIndex: 3,
			precedingMessageCount: 3,
			hiddenUuids: [],
			cuts: [],
			chainVersion: "v1",
			chapters: [],
			goalRows: [],
		};
		const beforeTail: TranscriptData =
		{
			...tail,
			records: [record("uuid-1"), record("uuid-2")],
			startIndex: 1,
			precedingMessageCount: 1,
		};
		const fetchMock = vi.fn<typeof fetch>(async (input) =>
			Promise.resolve(Response.json(String(input).endsWith("?before=3") ? beforeTail : tail)),
		);
		vi.stubGlobal("fetch", fetchMock);

		function TranscriptProbe(): null
		{
			useQuery(transcriptQueryOptions(SESSION_ID));
			return null;
		}

		const client = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
					},
				},
			},
		);
		client.setQueryData(sessionQueryKeys.transcript(SESSION_ID), cached);
		render(
			<QueryClientProvider client={client}>
				<ClaudeEventsProvider>
					<TranscriptProbe />
				</ClaudeEventsProvider>
			</QueryClientProvider>,
		);
		expect(fetchMock).not.toHaveBeenCalled();

		act(() =>
		{
			TestEventSource.current!.reconnect();
		});

		await waitFor(() =>
		{
			expect(client.getQueryData(sessionQueryKeys.transcript(SESSION_ID))).toStrictEqual(
				{
					records: [record("uuid-0"), record("uuid-1"), record("uuid-2"), record("uuid-3")],
					byteOffset: 0,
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
		expect(fetchMock.mock.calls.map(([url]) => String(url))).toStrictEqual([
			expect.stringMatching(new RegExp(`/api/sessions/${SESSION_ID}/transcript$`)),
			expect.stringMatching(new RegExp(`/api/sessions/${SESSION_ID}/transcript\\?before=3$`)),
		]);
	});
});

describe("ClaudeEventsProvider lines appended to a session", () =>
{
	const NOW = Date.parse("2026-09-30T12:00:00.000Z");
	const ACTIVE_KEY = sessionQueryKeys.active(300_000);

	function activeSession(sessionId: string, lastModified: number)
	{
		return {
			sessionId,
			projectDir: "-Users-test-project",
			projectName: "/Users/test/project",
			title: `Session ${sessionId}`,
			createdAt: NOW - 3_600_000,
			lastModified,
			state: "idle" as const,
			unseen: false,
			blockedSince: null,
		};
	}

	function listItem(id: string)
	{
		return {
			id,
			title: `Session ${id}`,
			mtime: "2026-09-29T12:00:00.000Z",
			created: "2026-09-29T11:00:00.000Z",
			project: "-Users-test-project",
			projectName: "/Users/test/project",
			messageCount: 4,
			archived: false,
			state: "ended" as const,
			bucket: "done" as const,
			liveAgentCount: 0,
			unseen: true,
			blockedSince: null,
		};
	}

	beforeEach(() =>
	{
		TestEventSource.current = null;
		vi.stubGlobal("EventSource", TestEventSource);
		vi.spyOn(Date, "now").mockReturnValue(NOW);
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("refetches the session's MCP status only when a full deferred-tools delta lands", () =>
	{
		const {client, eventSource} = renderProvider();
		const statusKey = sessionQueryKeys.mcpStatus("s1");
		function deltaLine(fields: Record<string, unknown>)
		{
			return {
				type: "attachment",
				uuid: "a-1",
				attachment:
				{
					type: "deferred_tools_delta",
					...fields,
				},
			};
		}
		function invalidatedAfter(lines: unknown[]): boolean | undefined
		{
			client.setQueryData(
				statusKey,
				{
					failed: [],
				},
			);
			act(() =>
			{
				eventSource.emit(
					DOMAIN_EVENTS.SESSION_LINES_APPENDED,
					{
						sessionId: "s1",
						startByteOffset: 0,
						nextByteOffset: 100,
						lines,
					},
				);
			});
			return client.getQueryState(statusKey)?.isInvalidated;
		}

		expect(
			[
				[
					deltaLine(
						{
							addedNames: ["mcp__imcp__weather"],
						},
					),
				],
				[
					{
						type: "user",
						uuid: "u-1",
						message:
						{
							role: "user",
							content: "hi",
						},
					},
				],
				[
					deltaLine(
						{
							failedMcpServers: [],
							pendingMcpServers: [],
						},
					),
				],
			].map(invalidatedAfter),
		).toStrictEqual([false, false, true]);
	});

	it("rereads a visible Changes pane's diff and the edited files that are open when edit results are appended", () =>
	{
		const {client, eventSource} = renderProvider();
		const fileReads: string[] = [];
		const openFile = (path: string, skipWriteRefetch: boolean): void =>
		{
			client.setQueryData(["file", path, "auto"], "old text");
			const observer = new QueryObserver(
				client,
				{
					queryKey: ["file", path, "auto"],
					queryFn: () =>
					{
						fileReads.push(path);
						return "new text";
					},
					staleTime: Infinity,
					meta:
					{
						skipWriteRefetch,
					},
				},
			);
			onTestFinished(observer.subscribe(() => undefined));
		};
		openFile("/repo/src/a.ts", false);
		openFile("/repo/src/draft.ts", true);
		openFile("/repo/src/other.ts", false);
		const refreshed: string[] = [];
		for (const sessionId of ["session-a", "session-b"])
		{
			onTestFinished(
				watchVisibleDiff(sessionId, async () =>
				{
					refreshed.push(sessionId);
					return Promise.resolve();
				}),
			);
		}

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_LINES_APPENDED,
				{
					sessionId: "session-b",
					startByteOffset: 0,
					nextByteOffset: 100,
					lines: [
						{
							type: "user",
							toolUseResult:
							{
								filePath: "/repo/src/a.ts",
							},
						},
						{
							type: "user",
							toolUseResult:
							{
								filePath: "/repo/src/draft.ts",
							},
						},
					],
				},
			);
		});

		expect(
			{
				refreshed,
				fileReads,
				draftStale: client.getQueryState(["file", "/repo/src/draft.ts", "auto"])?.isInvalidated,
			},
		).toStrictEqual(
			{
				refreshed: ["session-b"],
				fileReads: ["/repo/src/a.ts"],
				draftStale: true,
			},
		);
	});

	it("moves an already active session to the top with a fresh activity time instead of refetching", () =>
	{
		const {client, eventSource} = renderProvider();
		client.setQueryData(ACTIVE_KEY, [
			activeSession("session-a", NOW - 1_000),
			activeSession("session-b", NOW - 9_000),
		]);

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_LINES_APPENDED,
				{
					sessionId: "session-b",
					startByteOffset: 0,
					nextByteOffset: 100,
					lines: [
						{
							type: "assistant",
						},
					],
				},
			);
		});

		expect(
			{
				data: client.getQueryData(ACTIVE_KEY),
				invalidated: client.getQueryState(ACTIVE_KEY)?.isInvalidated,
			},
		).toStrictEqual(
			{
				data: [activeSession("session-b", NOW), activeSession("session-a", NOW - 1_000)],
				invalidated: false,
			},
		);
	});

	it("adds a newly active session from its cached list row so the sidebar shows it without a refetch", () =>
	{
		const {client, eventSource} = renderProvider();
		client.setQueryData(ACTIVE_KEY, [activeSession("session-a", NOW - 1_000)]);
		client.setQueryData(
			sessionQueryKeys.recent(50),
			{
				sessions: [listItem("session-new")],
				nextCursor: null,
			},
		);

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_LINES_APPENDED,
				{
					sessionId: "session-new",
					startByteOffset: 0,
					nextByteOffset: 100,
					lines: [
						{
							type: "user",
						},
					],
				},
			);
		});

		expect(
			{
				data: client.getQueryData(ACTIVE_KEY),
				invalidated: client.getQueryState(ACTIVE_KEY)?.isInvalidated,
			},
		).toStrictEqual(
			{
				data: [
					{
						sessionId: "session-new",
						projectDir: "-Users-test-project",
						projectName: "/Users/test/project",
						title: "Session session-new",
						createdAt: Date.parse("2026-09-29T11:00:00.000Z"),
						lastModified: NOW,
						state: "unknown",
						unseen: true,
						blockedSince: null,
					},
					activeSession("session-a", NOW - 1_000),
				],
				invalidated: false,
			},
		);
	});

	it("finds a newly active session's row in the grouped and infinite recent lists too", () =>
	{
		const {client, eventSource} = renderProvider();
		client.setQueryData(ACTIVE_KEY, []);
		client.setQueryData(
			sessionQueryKeys.recentInfinite(),
			{
				pages: [
					{
						sessions: [listItem("session-paged")],
						nextCursor: null,
					},
				],
				pageParams: [null],
			},
		);
		client.setQueryData(sessionQueryKeys.grouped(5), [
			{
				project: "-Users-test-project",
				projectName: "/Users/test/project",
				sessionCount: 1,
				sessions: [listItem("session-grouped")],
			},
		]);

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_LINES_APPENDED,
				{
					sessionId: "session-paged",
					startByteOffset: 0,
					nextByteOffset: 100,
					lines: [],
				},
			);
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_LINES_APPENDED,
				{
					sessionId: "session-grouped",
					startByteOffset: 0,
					nextByteOffset: 100,
					lines: [],
				},
			);
		});

		expect(
			{
				ids: client
					.getQueryData<
						Array<
						{
							sessionId: string;
						}>
					>(ACTIVE_KEY)
					?.map((session) => session.sessionId),
				invalidated: client.getQueryState(ACTIVE_KEY)?.isInvalidated,
			},
		).toStrictEqual(
			{
				ids: ["session-grouped", "session-paged"],
				invalidated: false,
			},
		);
	});

	it("refetches the active sessions when no cached list knows the newly active session", () =>
	{
		const {client, eventSource} = renderProvider();
		client.setQueryData(ACTIVE_KEY, [activeSession("session-a", NOW - 1_000)]);

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_LINES_APPENDED,
				{
					sessionId: "session-unknown",
					startByteOffset: 0,
					nextByteOffset: 100,
					lines: [],
				},
			);
		});

		expect(client.getQueryState(ACTIVE_KEY)?.isInvalidated).toBe(true);
	});
});

describe("ClaudeEventsProvider SSE stream refused while the dev server restarts", () =>
{
	beforeEach(() =>
	{
		TestEventSource.current = null;
		TestEventSource.all = [];
		vi.stubGlobal("EventSource", TestEventSource);
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
	});

	afterEach(() =>
	{
		cleanup();
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("opens a fresh stream after a 503 closes it, then catches up and handles its events", () =>
	{
		const {client, eventSource} = renderProvider();
		client.setQueryData(["approvals"], {});

		act(() =>
		{
			eventSource.fail();
			// The first reopen waits 1s jittered by ×[0.75, 1.25].
			vi.advanceTimersByTime(1250);
		});
		const reopened = TestEventSource.current!;
		act(() =>
		{
			reopened.dispatchEvent(new Event("open"));
		});
		const caughtUp = client.getQueryState(["approvals"])?.isInvalidated;
		act(() =>
		{
			reopened.emit(HERDR_EVENTS.PANE_CREATED);
		});

		expect(
			{
				streams: TestEventSource.all.length,
				firstClosed: eventSource.close.mock.calls.length > 0,
				caughtUp,
				handledAfterReopen: invalidationState(client).herdrPanes,
			},
		).toStrictEqual(
			{
				streams: 2,
				firstClosed: true,
				caughtUp: true,
				handledAfterReopen: true,
			},
		);
	});

	it("offers a reload once the stream reports a build other than the tab's", () =>
	{
		vi.stubGlobal("__CCB_BUILD_SHA__", "abc1234");
		const {eventSource} = renderProvider(
			<ToastProvider>
				<ClientHealthSource />
			</ToastProvider>,
		);
		const titleAfter = (data: Record<string, unknown>) =>
		{
			act(() =>
			{
				eventSource.emit(SSE_EVENTS.SERVER_BUILD, data);
			});
			return document.querySelector("[data-pinned] .font-medium")?.textContent;
		};

		expect(
			[
				{
					buildSha: "abc1234",
				},
				{
					buildSha: "def5678",
				},
				{
					buildSha: 100,
				},
				{
					buildSha: "abc1234",
				},
			].map(titleAfter),
		).toStrictEqual([
			undefined,
			"A new version of Claude Code Browser is available.",
			"A new version of Claude Code Browser is available.",
			undefined,
		]);
	});

	it("reloads the page once the stream connects when a chunk failed while the server was down", async () =>
	{
		vi.spyOn(browserStaleChunkDeps, "serverAnswers").mockResolvedValue(false);
		const reload = vi.spyOn(browserStaleChunkDeps, "reload").mockReturnValue(undefined);
		const {eventSource} = renderProvider();
		const outcome = await reloadForStaleChunk();
		act(() =>
		{
			eventSource.fail();
			vi.advanceTimersByTime(1250);
		});
		const whileDown = reload.mock.calls.length;
		act(() =>
		{
			TestEventSource.current!.dispatchEvent(new Event("open"));
		});
		window.sessionStorage.removeItem(STALE_CHUNK_RELOAD_KEY);

		expect(
			{
				outcome,
				whileDown,
				reloads: reload.mock.calls.length,
			},
		).toStrictEqual(
			{
				outcome: "waiting",
				whileDown: 0,
				reloads: 1,
			},
		);
	});

	it.each(["before the stream first connects", "while the stream is down"])(
		"refetches only the mounted queries that failed, once, when they failed %s",
		async (when) =>
		{
			let serverUp = false;
			const requests: string[] = [];
			function Probe({name, fails}: {name: string; fails: boolean}): ReactNode
			{
				const {status} = useQuery(
					{
						queryKey: ["probe", name],
						queryFn: async () =>
						{
							requests.push(name);
							if (fails && !serverUp) throw new Error("503");
							return Promise.resolve(name);
						},
						staleTime: Infinity,
					},
				);
				return <output aria-label={name}>{status}</output>;
			}
			const {client, eventSource} = renderProvider(
				<>
					<Probe name="failed" fails />
					<Probe name="loaded" fails={false} />
				</>,
			);
			const statuses = () => screen.getAllByRole("status").map((probe) => probe.textContent);
			await act(async () =>
				vi.waitFor(
					() =>
					{
						expect(client.isFetching()).toBe(0);
					},
					{
						interval: 1,
					},
				),
			);
			const failed = statuses();

			serverUp = true;
			if (when === "while the stream is down")
			{
				act(() =>
				{
					eventSource.fail();
					vi.advanceTimersByTime(1250);
				});
			}
			const whileDown = [...requests];
			await act(async () =>
			{
				TestEventSource.current!.dispatchEvent(new Event("open"));
				await vi.waitFor(
					() =>
					{
						expect(client.isFetching()).toBe(0);
					},
					{
						interval: 1,
					},
				);
			});

			expect(
				{
					failed,
					whileDown,
					requests,
					recovered: statuses(),
				},
			).toStrictEqual(
				{
					failed: ["error", "success"],
					whileDown: ["failed", "loaded"],
					requests: ["failed", "loaded", "failed"],
					recovered: ["success", "success"],
				},
			);
		},
	);
});

describe("ClaudeEventsProvider transcript rewritten", () =>
{
	beforeEach(() =>
	{
		TestEventSource.current = null;
		vi.stubGlobal("EventSource", TestEventSource);
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("replaces the cached transcript with a fresh tail when the CLI rewrote the file", async () =>
	{
		const window = (uuids: string[], startIndex: number): TranscriptData => (
		{
			records: uuids.map((uuid) => (
			{
				type: "user",
				uuid,
			})),
			byteOffset: 100 + startIndex,
			startIndex,
			precedingMessageCount: startIndex,
			hiddenUuids: [],
			cuts: [],
			chainVersion: "v-1",
			chapters: [],
			goalRows: [],
		});
		const fresh = window(["u-2", "u-4"], 2);
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			Promise.resolve(
				new Response(
					JSON.stringify(fresh),
					{
						status: 200,
						headers:
						{
							"Content-Type": "application/json",
						},
					},
				),
			),
		);
		const {client, eventSource} = renderProvider();
		client.setQueryData(sessionQueryKeys.transcript("session-r"), window(["u-0", "u-1", "u-2", "u-3"], 0));

		act(() =>
		{
			eventSource.emit(
				DOMAIN_EVENTS.SESSION_TRANSCRIPT_REWRITTEN,
				{
					sessionId: "session-r",
				},
			);
		});

		await waitFor(() =>
		{
			expect(client.getQueryData(sessionQueryKeys.transcript("session-r"))).toStrictEqual(fresh);
		});

		// A window that ends before the file does was never sent some lines; one that reaches the end was.
		const stale = (byteOffset: number) =>
		{
			act(() =>
			{
				eventSource.emit(
					DOMAIN_EVENTS.SESSION_TRANSCRIPT_TAILS,
					{
						tails: [
							{
								sessionId: "session-r",
								byteOffset,
							},
						],
					},
				);
			});
			return client.getQueryState(sessionQueryKeys.transcript("session-r"))?.isInvalidated;
		};
		expect([stale(fresh.byteOffset), stale(fresh.byteOffset + 1)]).toStrictEqual([false, true]);
	});
});
