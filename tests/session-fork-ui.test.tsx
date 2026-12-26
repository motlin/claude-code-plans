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
import {forkPointsByRecord} from "../src/lib/fork-points";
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
		lookedUp = [SESSION_ID, FORK_ID],
	}:
	{
		writesEnabled?: boolean;
		rows?: SessionListItem[];
		/** The ids whose lookup answers with `rows`. */
		lookedUp?: string[];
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
	queryClient.setQueryData(sessionsByIdsQueryOptions(lookedUp, "all").queryKey, rows);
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

describe("the forked-from transcript row", () =>
{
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

describe("the fork marker row", () =>
{
	beforeEach(() =>
	{
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	});

	const SECOND_FORK_ID = "2e3f4051-6666-4777-8888-999900001111";

	function message(type: "user" | "assistant", uuid: string, parentUuid: string | null, text: string)
	{
		return {
			type,
			uuid,
			parentUuid,
			sessionId: SESSION_ID,
			timestamp: "2026-01-01T00:00:00.000Z",
			message:
			{
				role: type,
				content: [
					{
						type: "text",
						text,
					},
				],
			},
		};
	}

	const records = [
		message("user", "p1", null, "First prompt"),
		message("assistant", "a1", "p1", "First reply"),
		// Draws no row of its own.
		{
			type: "system",
			subtype: "turn_duration",
			uuid: "s1",
			parentUuid: "a1",
			sessionId: SESSION_ID,
			timestamp: "2026-01-01T00:00:01.000Z",
			durationMs: 1000,
		},
		message("user", "p2", "s1", "Second prompt"),
		message("assistant", "a2", "p2", "Second reply"),
	];

	function fork(id: string, title: string, overrides: Partial<SessionListItem> = {}): SessionListItem
	{
		return sessionRow(
			id,
			title,
			{
				created: new Date(Date.now() - 3 * 3_600_000).toISOString(),
				...overrides,
			},
		);
	}

	const ROWS = ["First prompt", "First reply", "Second prompt", "Second reply"];

	/** The transcript's rows in order, each named by its message, and the markers' markup and parts. */
	async function transcript(
		forks:
		{
			sessionId: string;
			messageUuid: string;
		}[],
		rows: SessionListItem[],
	)
	{
		cleanup();
		const {lines, toolResultMap, uuidToLine} = processTranscript(records);
		const router = await renderWithRouter(
			<SessionChat
				sessionId={SESSION_ID}
				lines={lines}
				toolResultMap={toolResultMap}
				shouldScrollToEnd={false}
				forkPoints={forkPointsByRecord(forks, uuidToLine)}
			/>,
			{
				rows,
				lookedUp: forks.map(({sessionId}) => sessionId),
			},
		);
		const markers = Array.from(document.querySelectorAll("[data-testid='fork-marker']"));
		return {
			router,
			order: Array.from(document.querySelectorAll("[data-perf-row]"), (row) =>
				row.querySelector("[data-testid='fork-marker']") === null
					? ROWS.find((text) => row.textContent.includes(text))
					: "fork marker",
			),
			markers: markers.map((marker) => (
			{
				findOmitted: marker.getAttribute("data-find-omitted"),
				parts: Array.from(marker.querySelector("[data-cds-row]")?.children ?? [], (part) => part.textContent),
				href: marker.querySelector("a")?.getAttribute("href"),
			})),
		};
	}

	it("marks where one session was forked, before the next prompt or at the end", async () =>
	{
		const child = fork(FORK_ID, "Try B");
		const read = async (messageUuid: string, row: SessionListItem) =>
		{
			const {order, markers} = await transcript(
				[
					{
						sessionId: FORK_ID,
						messageUuid,
					},
				],
				[row],
			);
			return {
				order,
				markers,
			};
		};
		const linked =
		{
			findOmitted: "",
			parts: ["Forked here", "Try B"],
			href: `/session/${FORK_ID}`,
		};
		const beforeSecondPrompt = ["First prompt", "First reply", "fork marker", "Second prompt", "Second reply"];

		expect(
			{
				atReply: await read("a1", child),
				atUndrawnRecord: await read("s1", child),
				atLastReply: await read("a2", child),
				archived: await read(
					"a1",
					{
						...child,
						archived: true,
					},
				),
				outsideTheWindow: await read("unloaded", child),
			},
		).toStrictEqual(
			{
				atReply:
				{
					order: beforeSecondPrompt,
					markers: [linked],
				},
				atUndrawnRecord:
				{
					order: beforeSecondPrompt,
					markers: [linked],
				},
				atLastReply:
				{
					order: [...ROWS, "fork marker"],
					markers: [linked],
				},
				archived:
				{
					order: beforeSecondPrompt,
					markers: [
						{
							findOmitted: "",
							parts: ["Forked here", "Try B", "Archived"],
							href: undefined,
						},
					],
				},
				outsideTheWindow:
				{
					order: ROWS,
					markers: [],
				},
			},
		);
	});

	it("lists several forks before one prompt in a menu that opens each, with the archived ones disabled", async () =>
	{
		const {order, markers, router} = await transcript(
			[
				{
					sessionId: FORK_ID,
					messageUuid: "a1",
				},
				{
					sessionId: SECOND_FORK_ID,
					messageUuid: "s1",
				},
			],
			[
				fork(
					SECOND_FORK_ID,
					"Try C",
					{
						archived: true,
					},
				),
				fork(FORK_ID, "Try B"),
			],
		);
		const trigger = document.querySelector<HTMLElement>("[data-testid='fork-marker'] button");
		fireEvent.click(trigger!);
		await flush();
		const items = Array.from(document.querySelectorAll<HTMLElement>("[role='menuitem']"));

		expect(
			{
				order,
				markers,
				popup: document
					.querySelector("[role='menu']")
					?.className.includes("max-w-[min(24rem,var(--available-width))]"),
				items: items.map((item) => (
				{
					text: item.textContent,
					disabled: item.getAttribute("aria-disabled"),
				})),
			},
		).toStrictEqual(
			{
				order: ["First prompt", "First reply", "fork marker", "Second prompt", "Second reply"],
				markers: [
					{
						findOmitted: "",
						parts: ["2 forks from here"],
						href: undefined,
					},
				],
				popup: true,
				items: [
					{
						text: "Try B3h ago",
						disabled: null,
					},
					{
						text: "Try CArchived",
						disabled: "true",
					},
				],
			},
		);

		fireEvent.click(items[0]!);
		await waitFor(() =>
		{
			expect(router.state.location.pathname).toBe(`/session/${FORK_ID}`);
		});
	});
});
