// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, waitFor} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {PendingForkNavigator} from "../src/components/fork-navigator";
import {SessionChat} from "../src/components/session-chat";
import {SessionTitleHeading} from "../src/components/session-title-heading";
import {ToastProvider} from "../src/components/toast";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import {type SessionListItem, sessionsByIdsQueryOptions} from "../src/lib/api/sessions";
import {getPendingFork, setPendingFork} from "../src/lib/session-fork";
import {processTranscript} from "../src/lib/transcript";
import {stubClaudeEvents} from "./helpers/fake-claude-events";
import {stubSettings} from "./helpers/fake-settings";

stubSettings();
stubClaudeEvents();

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
const SESSION_ID = "8f0c2c7e-1111-4222-8333-944445555666";
const FORK_ID = "1d2e3f40-5555-4666-8777-988889999000";
const CWD = "/Users/alice/alpha";

async function flush()
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

function sessionRow(id: string, title: string, overrides: Partial<SessionListItem> = {}): SessionListItem
{
	return {
		id,
		title,
		mtime: "2026-01-02T00:00:00.000Z",
		created: "2026-01-01T00:00:00.000Z",
		project: "-Users-alice-alpha",
		projectName: "alpha",
		messageCount: 2,
		archived: false,
		state: "idle",
		bucket: "done",
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
		...overrides,
	};
}

async function renderWithRouter(
	content: ReactNode,
	{
		writesEnabled = false,
		rows = [],
	}:
	{
		writesEnabled?: boolean;
		rows?: SessionListItem[];
	} = {},
)
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
					staleTime: Infinity,
					gcTime: Infinity,
					refetchOnMount: false,
				},
			},
		},
	);
	queryClient.setQueryData(
		herdrPanesQueryOptions.queryKey,
		{
			panes: [],
			writesEnabled,
		},
	);
	queryClient.setQueryData(sessionsByIdsQueryOptions([SESSION_ID, FORK_ID]).queryKey, rows);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ToastProvider>
						{content}
						<Outlet />
					</ToastProvider>
				</QueryClientProvider>
			),
		},
	);
	const homeRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/",
			component: () => null,
		},
	);
	const sessionRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/session/$id",
			component: () => <p>session page</p>,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([homeRoute, sessionRoute]),
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
	await flush();
	return router;
}

function pressForkShortcut()
{
	fireEvent.keyDown(
		document.body,
		{
			key: "ø",
			code: "KeyO",
			metaKey: true,
			altKey: true,
		},
	);
}

const fetchMock = vi.fn<typeof fetch>();
const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() =>
{
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
	fetchMock.mockReset();
	fetchMock.mockResolvedValue(
		Response.json(
			{
				ok: true,
				tabId: "w1:t2",
				paneId: "w1:p3",
				sessionId: null,
			},
		),
	);
	vi.stubGlobal("fetch", fetchMock);
	writeText.mockReset();
	writeText.mockResolvedValue(undefined);
	Object.defineProperty(
		navigator,
		"clipboard",
		{
			value:
			{
				writeText,
			},
			configurable: true,
		},
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	setPendingFork(null);
});

describe("⌥⌘O on the session page", () =>
{
	it("launches the fork in herdr from the session directory", async () =>
	{
		await renderWithRouter(
			<SessionTitleHeading sessionId={SESSION_ID} title="Fix it" archived={false} cwd={CWD} />,
			{
				writesEnabled: true,
			},
		);

		pressForkShortcut();
		await flush();

		expect(fetchMock.mock.calls.map(([input, init]) => [input, init?.body])).toEqual([
			[
				"/api/herdr/launch",
				JSON.stringify(
					{
						cwd: CWD,
						args: ["--resume", SESSION_ID, "--fork-session"],
					},
				),
			],
		]);
		expect(getPendingFork()?.parentSessionId).toBe(SESSION_ID);
	});

	it("copies the fork command when herdr writes are disabled", async () =>
	{
		await renderWithRouter(
			<SessionTitleHeading sessionId={SESSION_ID} title="Fix it" archived={false} cwd={CWD} />,
		);

		pressForkShortcut();
		await flush();

		expect(fetchMock).not.toHaveBeenCalled();
		expect(writeText.mock.calls).toEqual([[`cd '${CWD}' && claude --resume ${SESSION_ID} --fork-session`]]);
		await waitFor(() =>
		{
			expect(document.querySelector("[data-toast-message]")?.textContent).toBe(
				"Command copied. Paste it in a terminal to fork this session.",
			);
		});
	});

	it("does nothing when the session directory is unknown", async () =>
	{
		await renderWithRouter(
			<SessionTitleHeading sessionId={SESSION_ID} title="Fix it" archived={false} cwd={null} />,
			{
				writesEnabled: true,
			},
		);

		pressForkShortcut();
		await flush();

		expect(fetchMock).not.toHaveBeenCalled();
		expect(writeText).not.toHaveBeenCalled();
	});
});

describe("PendingForkNavigator", () =>
{
	it("opens the fork once its SessionStart arrives and forgets the pending fork", async () =>
	{
		const since = Date.now();
		setPendingFork(
			{
				cwd: CWD,
				since,
				sessionId: null,
				parentSessionId: SESSION_ID,
			},
		);
		const parentOnly = new Map([
			[
				SESSION_ID,
				{
					sessionId: SESSION_ID,
					cwd: CWD,
					startedAt: since + 5,
				},
			],
		]);
		const router = await renderWithRouter(<PendingForkNavigator activeSessions={parentOnly} />);

		expect(router.state.location.pathname).toBe("/");

		cleanup();
		const withFork = new Map([
			...parentOnly,
			[
				FORK_ID,
				{
					sessionId: FORK_ID,
					cwd: CWD,
					startedAt: since + 10,
				},
			],
		]);
		const next = await renderWithRouter(<PendingForkNavigator activeSessions={withFork} />);

		await waitFor(() =>
		{
			expect(next.state.location.pathname).toBe(`/session/${FORK_ID}`);
		});
		expect(getPendingFork()).toBeNull();
	});
});

describe("the forked-from transcript row", () =>
{
	class FakeResizeObserver
	{
		observe()
		{
		}
		unobserve()
		{
		}
		disconnect()
		{
		}
	}

	beforeEach(() =>
	{
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	});

	const records = [
		{
			type: "permission-mode",
			permissionMode: "plan",
			sessionId: FORK_ID,
		},
		{
			type: "user",
			uuid: "user-test-100",
			parentUuid: null,
			sessionId: FORK_ID,
			timestamp: "2026-01-01T00:00:00.000Z",
			message:
			{
				role: "user",
				content: "Try another way",
			},
		},
	];

	/** The first transcript row's marker, part by part, and how many lineage rows the transcript draws. */
	async function firstRow(
		rows: SessionListItem[],
		{
			forked = true,
			hasEarlier = false,
		}:
		{
			forked?: boolean;
			hasEarlier?: boolean;
		} = {},
	)
	{
		cleanup();
		const {lines, toolResultMap} = processTranscript(records);
		await renderWithRouter(
			<SessionChat
				sessionId={FORK_ID}
				lines={lines}
				toolResultMap={toolResultMap}
				hasEarlier={hasEarlier}
				showSystemBanners
				shouldScrollToEnd={false}
				{...(forked &&
				{
					forkedFromSessionId: SESSION_ID,
				})}
			/>,
			{
				rows,
			},
		);
		const first = document.querySelector("[data-perf-row]");
		const row = first?.querySelector("[data-testid='forked-from']");
		return {
			text: first?.textContent,
			count: document.querySelectorAll("[data-testid='forked-from']").length,
			findOmitted: row?.getAttribute("data-find-omitted"),
			parts: Array.from(row?.querySelector("[data-cds-row]")?.children ?? [], (part) => part.textContent),
			href: row?.querySelector("a")?.getAttribute("href"),
		};
	}

	it("opens a fork's transcript with its parent, created date and the parent's archived state", async () =>
	{
		const fork = sessionRow(
			FORK_ID,
			"Try another way",
			{
				created: new Date(Date.now() - 3 * 3_600_000).toISOString(),
			},
		);
		const parent = sessionRow(SESSION_ID, "Fix the build");
		const absent =
		{
			text: "Initialized session",
			count: 0,
			findOmitted: undefined,
			parts: [],
			href: undefined,
		};

		expect(
			{
				listed: await firstRow([parent, fork]),
				archived: await firstRow([
					{
						...parent,
						archived: true,
					},
					fork,
				]),
				unlisted: await firstRow([fork]),
				olderRecordsUnloaded: await firstRow(
					[parent, fork],
					{
						hasEarlier: true,
					},
				),
				notAFork: await firstRow(
					[parent, fork],
					{
						forked: false,
					},
				),
			},
		).toStrictEqual(
			{
				listed:
				{
					text: "Forked fromFix the build3h ago",
					count: 1,
					findOmitted: "",
					parts: ["Forked from", "Fix the build", "3h ago"],
					href: `/session/${SESSION_ID}`,
				},
				archived:
				{
					text: "Forked fromFix the build3h agoArchived",
					count: 1,
					findOmitted: "",
					parts: ["Forked from", "Fix the build", "3h ago", "Archived"],
					href: `/session/${SESSION_ID}`,
				},
				unlisted:
				{
					text: "Forked from another session3h ago",
					count: 1,
					findOmitted: "",
					parts: ["Forked from another session", "3h ago"],
					href: undefined,
				},
				olderRecordsUnloaded: absent,
				notAFork: absent,
			},
		);
	});
});
