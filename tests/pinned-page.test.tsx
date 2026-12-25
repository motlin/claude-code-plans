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
import {act, cleanup, fireEvent, render, renderHook, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {useRevealRow} from "../src/components/sidebar/reveal-row-store";
import {SessionGroups} from "../src/components/sidebar/session-groups";
import {ToastProvider} from "../src/components/toast";
import {PinnedSessionsPage} from "../src/components/pinned-sessions-page";
import {Route as PinnedRoute} from "../src/routes/pinned";
import {Route as StarredRoute} from "../src/routes/starred";
import type {SessionListItem} from "../src/lib/api/sessions";
import {movePin, pin, readPinState} from "../src/lib/pin-store";
import {installLocalStorage} from "./fake-storage";
import {seedHiddenSection, seedSidebarWithoutRows} from "./helpers/hidden-section";
import {TOUCH_REVEAL} from "../src/lib/touch-reveal";

function session(id: string, title: string, mtime: string): SessionListItem
{
	return {
		id,
		title,
		mtime,
		created: mtime,
		project: "-fixture-alice-project",
		projectName: "alice-project",
		messageCount: 0,
		archived: false,
		state: "ended",
		bucket: "done",
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
	};
}

const SESSIONS = [
	session("session-alice", "Alice session", "2000-01-03T00:00:00.000Z"),
	session("session-bob", "Bob session", "2000-01-02T00:00:00.000Z"),
	session("session-carol", "Carol session", "2000-01-01T00:00:00.000Z"),
];

const fetchMock = vi.fn<(url: string) => Promise<Response>>(async (url: string) =>
{
	const ids = new URL(url, "http://localhost").searchParams.get("ids")?.split(",") ?? [];
	return Promise.resolve(Response.json(SESSIONS.filter((s) => ids.includes(s.id))));
});

/** `sidebar` also draws the session list, loaded without any of the pinned rows. */
async function renderPage({
	sidebar = false,
}:
{
	sidebar?: boolean;
} = {})
{
	const queryClient = new QueryClient(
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
	if (sidebar) seedSidebarWithoutRows(queryClient);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ToastProvider>
						{sidebar && <SessionGroups activeItemId={null} />}
						<Outlet />
					</ToastProvider>
				</QueryClientProvider>
			),
		},
	);
	const pinnedRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/",
			component: PinnedSessionsPage,
		},
	);
	const sessionRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "session/$id",
			component: () => null,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([pinnedRoute, sessionRoute]),
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
}

function titles(): string[]
{
	return screen.queryAllByRole("listitem").map((item) => item.querySelector("a div")?.textContent ?? "");
}

describe("PinnedSessionsPage", () =>
{
	beforeEach(() =>
	{
		installLocalStorage();
		vi.stubGlobal("fetch", fetchMock);
	});

	afterEach(() =>
	{
		cleanup();
		vi.unstubAllGlobals();
		fetchMock.mockClear();
	});

	it("shows the empty state without asking the server when nothing is pinned", async () =>
	{
		await renderPage();

		await screen.findByText("No pinned sessions. Drag a session to Pinned or use Pin (P) in its menu.");
		expect(
			{
				heading: screen.getByRole(
					"heading",
					{
						level: 1,
					},
				).textContent,
				fetches: fetchMock.mock.calls,
			},
		).toStrictEqual(
			{
				heading: "Pinned sessions",
				fetches: [],
			},
		);
	});

	it("lists this browser's pins, user-ordered first, then newest first", async () =>
	{
		pin("session-carol");
		pin("session-alice");
		pin("session-bob");
		movePin("session-carol", null);

		await renderPage();

		await waitFor(() =>
		{
			expect(titles()).toStrictEqual(["Carol session", "Alice session", "Bob session"]);
		});
	});

	it("reveals the hover-only unpin button on touch", async () =>
	{
		pin("session-alice");
		await renderPage();
		const unpin = await screen.findByRole(
			"button",
			{
				name: "Unpin",
			},
		);

		expect(unpin.className.includes(TOUCH_REVEAL)).toBe(true);
	});

	it("unpins from the hover button, names the hidden section an unloaded row went to at once, and follows other tabs", async () =>
	{
		const reveal = renderHook(() => useRevealRow());
		seedHiddenSection("session-alice");
		pin("session-alice");
		pin("session-bob");
		await renderPage(
			{
				sidebar: true,
			},
		);
		await waitFor(() =>
		{
			expect(titles()).toStrictEqual(["Alice session", "Bob session"]);
		});

		fireEvent.click(
			screen.getAllByRole(
				"button",
				{
					name: "Unpin",
				},
			)[0]!,
		);
		await waitFor(() =>
		{
			expect(titles()).toStrictEqual(["Bob session"]);
		});
		const afterUnpin =
		{
			pins: readPinState(),
			reveal: reveal.result.current,
			toasts: screen.queryAllByRole(
				"dialog",
				{
					name: "Moved to hidden section “Hidden B”",
					hidden: true,
				},
			).length,
		};

		const otherTab = JSON.stringify(
			{
				pinnedIds: ["session-bob", "session-carol"],
				pinnedOrder: [],
			},
		);
		act(() =>
		{
			localStorage.setItem("ccp-pins", otherTab);
			window.dispatchEvent(
				new StorageEvent(
					"storage",
					{
						key: "ccp-pins",
						newValue: otherTab,
					},
				),
			);
		});

		await waitFor(() =>
		{
			expect(titles()).toStrictEqual(["Bob session", "Carol session"]);
		});
		expect(afterUnpin).toStrictEqual(
			{
				pins:
				{
					pinnedIds: ["session-bob"],
					pinnedOrder: [],
				},
				reveal: null,
				toasts: 1,
			},
		);
	});
});

describe("pinned sessions routes", () =>
{
	it("renders the same titled page at /pinned and the legacy /starred", () =>
	{
		const describeRoute = (route: typeof PinnedRoute | typeof StarredRoute) => (
		{
			component: route.options.component,
			head: route.options.head?.({} as never),
		});

		expect([describeRoute(PinnedRoute), describeRoute(StarredRoute)]).toStrictEqual([
			{
				component: PinnedSessionsPage,
				head:
				{
					meta: [
						{
							name: "ccb-page-title",
							content: "Pinned sessions",
						},
					],
				},
			},
			{
				component: PinnedSessionsPage,
				head:
				{
					meta: [
						{
							name: "ccb-page-title",
							content: "Pinned sessions",
						},
					],
				},
			},
		]);
	});
});
