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
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";

import {SessionGroups} from "../src/components/sidebar/session-groups";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastProvider} from "../src/components/toast";
import {RoutineListResponse, routinesQueryOptions} from "../src/lib/api/routines";
import {RecentSessionsResponse, recentSessionsInfiniteQueryOptions} from "../src/lib/api/sessions";
import {PIN_STORAGE_KEY, readPinState} from "../src/lib/pin-store";
import {DEFAULT_SESSION_LIST_PREFS} from "../src/lib/session-groups";
import type {SessionBucket} from "../src/lib/session-state";
import {setRoutinesSectionShown} from "../src/lib/sidebar-sections";
import {DEFAULT_SIDEBAR_STATE, readSidebarState, SIDEBAR_STORAGE_KEY} from "../src/lib/sidebar-store";
import {__unreadStoreTesting, hasUnseenWork, syncUnseenFromSummaries} from "../src/lib/unread-store";
import {installLocalStorage} from "./fake-storage";
import {rowTitle} from "./sidebar-row-title";
import {tightenedSectionKeys} from "./helpers/tightened-sections";

const MINUTE = 60 * 1000;

function session(id: string, title: string, bucket: SessionBucket, minutesAgo: number, forkedFromSessionId?: string)
{
	const mtime = new Date(Date.now() - minutesAgo * MINUTE).toISOString();
	return {
		...(forkedFromSessionId === undefined
			? {}
			:
				{
					forkedFromSessionId,
				}),
		id,
		title,
		mtime,
		created: mtime,
		project: `-projects-${id}`,
		projectName: `project-${id}`,
		messageCount: 4,
		archived: false,
		state: bucket === "working" ? "working" : bucket === "blocked" ? "waiting" : "idle",
		bucket,
		liveAgentCount: 0,
		unseen: bucket === "review",
		blockedSince: null,
	};
}

const FIXTURE = [
	session("d1", "Completed newest", "done", 5),
	session("w1", "Working one", "working", 1),
	session("r1", "Review one", "review", 2),
	session("b1", "Blocked one", "blocked", 3),
	session("d2", "Completed older", "done", 30),
];

function seedPins(pinnedIds: string[], pinnedOrder: string[] = []): void
{
	localStorage.setItem(
		PIN_STORAGE_KEY,
		JSON.stringify(
			{
				pinnedIds,
				pinnedOrder,
			},
		),
	);
}

function routine(toolUseId: string, sessionId: string, overrides: object = {})
{
	return {
		toolUseId,
		recordUuid: `record-${toolUseId}`,
		kind: "cron",
		routineId: `id-${toolUseId}`,
		name: `Routine ${toolUseId}`,
		schedule: "0 9 * * *",
		humanSchedule: "Every day at 9:00 AM",
		delaySeconds: null,
		runOnceAt: null,
		recurring: true,
		durable: false,
		prompt: `Prompt ${toolUseId}`,
		createdAt: Date.UTC(2001, 0, 1),
		deletedAt: null,
		sessionId,
		projectId: `-projects-${sessionId}`,
		sessionTitle: null,
		status: "active",
		nextRunAt: Date.UTC(2099, 0, 1),
		...overrides,
	};
}

async function renderGroups(sessions: unknown[], activeItemId: string | null = null, routines: unknown[] = [])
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
		recentSessionsInfiniteQueryOptions().queryKey,
		{
			pages: [
				RecentSessionsResponse.parse(
					{
						sessions,
						nextCursor: null,
					},
				),
			],
			pageParams: [null],
		},
	);
	queryClient.setQueryData(routinesQueryOptions.queryKey, RoutineListResponse.parse(routines));
	const rootRoute = createRootRoute(
		{
			component: () => (
				<SettingsProvider>
					<QueryClientProvider client={queryClient}>
						<ToastProvider>
							<SessionGroups
								activeItemId={activeItemId}
								prefs={
								{
									...DEFAULT_SESSION_LIST_PREFS,
									groupBy: "state",
								}}
							/>
							<Outlet />
						</ToastProvider>
					</QueryClientProvider>
				</SettingsProvider>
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
			component: () => null,
		},
	);
	const sourceRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/session/$id/source/$uuid",
			component: () => null,
		},
	);
	const routinesRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/routines",
			component: () => null,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([homeRoute, sessionRoute, sourceRoute, routinesRoute]),
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	await router.load();
	const result = render(<RouterProvider router={router} />);
	await waitFor(() =>
	{
		expect(result.container.querySelector("[data-group-toggle]")).toBeTruthy();
	});
	return {
		...result,
		router,
	};
}

function pinnedSessions(count: number)
{
	return Array.from(
		{
			length: count,
		},
		(_, index) => session(`p${index}`, `Pinned ${index}`, "done", index + 1),
	);
}

/** Each header's `data-no-row` in the section, its own first: "" when it shows no rows, null otherwise. */
function noRowMarks(section: HTMLElement | null): (string | null)[]
{
	return [...(section?.querySelectorAll("[data-sidebar-group-label]") ?? [])].map((label) =>
		label.getAttribute("data-no-row"),
	);
}

function pinnedSection(container: HTMLElement): HTMLElement
{
	const section = container.querySelector('[data-testid="sidebar-pinned"]');
	if (!(section instanceof HTMLElement)) throw new Error("no Pinned section");
	return section;
}

function rowTitles(element: Element | null): string[]
{
	if (element === null) return [];
	return [...element.querySelectorAll("a[data-row-main-button]")]
		.filter((link) => link.closest("[hidden]") === null)
		.map((link) => rowTitle(link));
}

function visibleGroupNames(container: HTMLElement): string[]
{
	return [...container.querySelectorAll('[data-testid="sidebar-recents"] [data-group-name]')].map(
		(node) => node.textContent,
	);
}

async function openRowMenu(title: string): Promise<HTMLElement>
{
	fireEvent.contextMenu(
		screen.getByText(title),
		{
			clientX: 40,
			clientY: 50,
		},
	);
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
	return screen.getByRole("menu");
}

function menuItemNames(menu: HTMLElement): string[]
{
	return [...menu.querySelectorAll('[role="menuitem"]')].map((item) => (item.firstChild?.textContent ?? "").trim());
}

afterEach(cleanup);

beforeEach(() =>
{
	installLocalStorage();
});

describe("sidebar Pinned section", () =>
{
	it("marks the Pinned and recents lists with the upstream data-perf-region anchors", async () =>
	{
		const {container} = await renderGroups(FIXTURE);
		const recents = container.querySelector('[data-testid="sidebar-recents"]');

		expect(
			{
				pinned: pinnedSection(container).getAttribute("data-perf-region"),
				recents: recents?.getAttribute("data-perf-region"),
				recentsClasses: [...(recents?.classList ?? [])],
			},
		).toStrictEqual(
			{
				pinned: "sidebar_pinned",
				recents: "sidebar_recents",
				recentsClasses: ["df-recents-anchor", "grow", "shrink-0", "min-h-[120px]"],
			},
		);
	});

	it("is a hidden, inert stub above the groups when nothing is pinned", async () =>
	{
		const {container} = await renderGroups(FIXTURE);

		const section = pinnedSection(container);
		expect(
			{
				stub: section.hasAttribute("data-stub"),
				inert: section.hasAttribute("inert"),
				reveal: section.classList.contains("df-pin-section-reveal"),
				rows: rowTitles(section),
				beforeRecents:
					section.compareDocumentPosition(
						container.querySelector('[data-testid="sidebar-recents"]') as Node,
					) === Node.DOCUMENT_POSITION_FOLLOWING,
			},
		).toEqual(
			{
				stub: true,
				inert: true,
				reveal: true,
				rows: [],
				beforeRecents: true,
			},
		);
	});

	it("lists user-ordered pins first, then the rest by Sort by", async () =>
	{
		seedPins(["r1", "w1", "d2"], ["d2", "w1"]);
		const {container} = await renderGroups(FIXTURE);

		const section = pinnedSection(container);
		expect(
			{
				stub: section.hasAttribute("data-stub"),
				inert: section.hasAttribute("inert"),
				reveal: section.classList.contains("df-pin-section-reveal"),
				label: section.querySelector("[data-group-name]")?.textContent,
				rows: rowTitles(section),
				// Upstream's `group/section relative flex flex-col gap-px`, whose gap the code list zeroes.
				relative: section.classList.contains("relative"),
				gapPx: section.classList.contains("gap-px"),
				gap0: section.classList.contains("gap-0"),
			},
		).toEqual(
			{
				stub: false,
				inert: false,
				reveal: false,
				label: "Pinned",
				rows: ["Completed older", "Working one", "Review one"],
				relative: true,
				gapPx: false,
				gap0: true,
			},
		);
	});

	it("moves pinned sessions out of their groups", async () =>
	{
		seedPins(["r1", "d2"]);
		const {container} = await renderGroups(FIXTURE);

		expect(
			{
				groups: visibleGroupNames(container),
				recents: rowTitles(container.querySelector('[data-testid="sidebar-recents"]')),
			},
		).toEqual(
			{
				groups: ["Needs input", "Working", "Idle"],
				recents: ["Blocked one", "Working one", "Completed newest"],
			},
		);
	});

	it("draws no PR tail on a pinned row, as upstream, while its unpinned twin keeps one", async () =>
	{
		seedPins(["r1"]);
		localStorage.setItem(
			"ccp-session-list-prefs",
			JSON.stringify(
				{
					...DEFAULT_SESSION_LIST_PREFS,
					showPrStatus: true,
				},
			),
		);
		const pr =
		{
			prStatus:
			{
				number: 6,
				state: "open",
			},
		};
		const {container} = await renderGroups([
			{
				...session("r1", "Review one", "review", 2),
				...pr,
			},
			{
				...session("d1", "Completed newest", "done", 5),
				...pr,
			},
		]);
		const tails = (element: Element | null) =>
			[...(element?.querySelectorAll("a[data-row-main-button] [data-pr-glyph]") ?? [])].map((node) =>
				node.getAttribute("data-pr-glyph"),
			);

		expect(
			{
				pinned: tails(pinnedSection(container)),
				recents: tails(container.querySelector('[data-testid="sidebar-recents"]')),
			},
		).toStrictEqual(
			{
				pinned: [],
				recents: ["open"],
			},
		);
	});

	it("persists collapsing the Pinned header in collapsedGroups", async () =>
	{
		seedPins(["w1"]);
		const {container} = await renderGroups(FIXTURE);

		const section = pinnedSection(container);
		const toggle = section.querySelector("[data-group-toggle]");
		if (!(toggle instanceof HTMLElement)) throw new Error("no Pinned toggle");
		const whileExpanded = noRowMarks(section);
		const tightened = tightenedSectionKeys(container);
		fireEvent.click(toggle);

		await waitFor(() =>
		{
			expect(rowTitles(section)).toEqual([]);
		});
		expect(
			{
				collapsedGroups: readSidebarState().collapsedGroups,
				expanded: toggle.getAttribute("aria-expanded"),
				whileExpanded,
				whileCollapsed: noRowMarks(section),
				tightened,
				tightenedOnCollapse: tightenedSectionKeys(container),
				firstRecents: container
					.querySelector("[data-recents-list] [data-group-key]")
					?.getAttribute("data-group-key"),
			},
		).toStrictEqual(
			{
				collapsedGroups: ["routines", "pinned"],
				expanded: "false",
				whileExpanded: [null],
				whileCollapsed: [""],
				tightened: [],
				tightenedOnCollapse: ["state-blocked"],
				firstRecents: "state-blocked",
			},
		);
	});

	it("caps Pinned at 20 rows and pages it 20 at a time with Show more", async () =>
	{
		const sessions = pinnedSessions(23);
		seedPins(sessions.map((pinned) => pinned.id));
		const {container} = await renderGroups(sessions);

		expect(rowTitles(pinnedSection(container))).toHaveLength(20);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show 3 more in Pinned",
				},
			),
		);
		await waitFor(() =>
		{
			expect(rowTitles(pinnedSection(container))).toHaveLength(23);
		});
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show less in Pinned",
				},
			),
		);
		await waitFor(() =>
		{
			expect(rowTitles(pinnedSection(container))).toHaveLength(20);
		});
		expect(
			screen.getByRole(
				"button",
				{
					name: "Show 3 more in Pinned",
				},
			),
		).toBeTruthy();
	});

	it("shows up to 21 pins whole, with no Show more", async () =>
	{
		const sessions = pinnedSessions(21);
		seedPins(sessions.map((pinned) => pinned.id));
		const {container} = await renderGroups(sessions);
		expect(
			{
				shown: rowTitles(pinnedSection(container)).length,
				showMore: screen.queryByRole(
					"button",
					{
						name: /^Show \d+ more in Pinned$/,
					},
				),
			},
		).toStrictEqual(
			{
				shown: 21,
				showMore: null,
			},
		);
	});

	it("reveals the open session when it is pinned past slot 20", async () =>
	{
		const sessions = pinnedSessions(25);
		seedPins(sessions.map((pinned) => pinned.id));
		const {container} = await renderGroups(sessions, "p22");
		await waitFor(() =>
		{
			expect(rowTitles(pinnedSection(container))).toHaveLength(23);
		});
	});

	it("reveals and focuses a pinned row that Move down pushed past slot 20", async () =>
	{
		const sessions = pinnedSessions(23);
		const ids = sessions.map((pinned) => pinned.id);
		seedPins(ids, ids);
		const {container} = await renderGroups(sessions);
		expect(rowTitles(pinnedSection(container))).toHaveLength(20);

		const menu = await openRowMenu("Pinned 19");
		const moveDown = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
			(item) => item.textContent === "Move down",
		);
		if (moveDown === undefined) throw new Error("no Move down");
		fireEvent.click(moveDown);

		await waitFor(() =>
		{
			expect(rowTitles(pinnedSection(container)).slice(18)).toStrictEqual([
				"Pinned 18",
				"Pinned 20",
				"Pinned 19",
			]);
		});
		await waitFor(() =>
		{
			expect(rowTitle(document.activeElement)).toBe("Pinned 19");
		});
	});

	it("offers Move up and Move down on pinned rows, omitted at the ends", async () =>
	{
		seedPins(["r1", "w1", "d2"], ["r1", "w1", "d2"]);
		await renderGroups(FIXTURE);

		const top = menuItemNames(await openRowMenu("Review one"));
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});
		const middle = menuItemNames(await openRowMenu("Working one"));
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});
		const bottom = menuItemNames(await openRowMenu("Completed older"));

		expect(
			{
				top: top.slice(0, 2),
				middle: middle.slice(0, 3),
				bottom: bottom.slice(0, 2),
			},
		).toEqual(
			{
				top: ["Move down", "Unpin"],
				middle: ["Move up", "Move down", "Unpin"],
				bottom: ["Move up", "Unpin"],
			},
		);
	});

	it("moves a pinned row up, writes the pin order and refocuses the row", async () =>
	{
		seedPins(["r1", "w1", "d2"]);
		const {container} = await renderGroups(FIXTURE);
		expect(rowTitles(pinnedSection(container))).toEqual(["Working one", "Review one", "Completed older"]);

		const menu = await openRowMenu("Completed older");
		const moveUp = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
			(item) => item.textContent === "Move up",
		);
		if (moveUp === undefined) throw new Error("no Move up");
		fireEvent.click(moveUp);

		await waitFor(() =>
		{
			expect(rowTitles(pinnedSection(container))).toEqual(["Working one", "Completed older", "Review one"]);
		});
		await waitFor(() =>
		{
			expect(rowTitle(document.activeElement)).toBe("Completed older");
		});
		expect(
			{
				pins: readPinState(),
				focusedRow: document.activeElement?.hasAttribute("data-row-main-button"),
			},
		).toStrictEqual(
			{
				pins:
				{
					pinnedIds: ["r1", "w1", "d2"],
					pinnedOrder: ["w1", "d2", "r1"],
				},
				focusedRow: true,
			},
		);
	});
});

// h1 ← c1 ← g1, plus a solo d1.
const FAMILY = [
	session("h1", "Head one", "done", 10),
	session("c1", "Child one", "done", 4, "h1"),
	session("g1", "Grandchild one", "done", 6, "c1"),
	session("d1", "Solo one", "done", 8),
];

/** Visible row titles without a nested row's sr-only lineage note. */
function labelTitles(element: Element | null): string[]
{
	if (element === null) return [];
	return [...element.querySelectorAll("a[data-row-main-button] [data-row-label]")]
		.filter((label) => label.closest("[hidden]") === null)
		.map((label) => rowTitle(label));
}

function pinnedFamily(container: HTMLElement): HTMLElement | null
{
	return pinnedSection(container).querySelector<HTMLElement>("[data-pinned-family].df-drag-shiftable > .df-family");
}

/** The Pinned section's slot rows: direct `[data-row-key]` children of its rows container. */
function slotTitles(container: HTMLElement): string[]
{
	return [
		...pinnedSection(container).querySelectorAll("[data-group-rows] > [data-row-key] a[data-row-main-button]"),
	].map((link) => rowTitle(link));
}

describe("sidebar Pinned families", () =>
{
	it("nests a pinned head's forks under it in Pinned and takes them out of every section", async () =>
	{
		seedPins(["h1"]);
		const {container} = await renderGroups(FAMILY);

		const family = pinnedFamily(container);
		expect(
			{
				nested: labelTitles(family),
				slots: slotTitles(container),
				childIndent: [...(family?.querySelectorAll("[data-family-child]") ?? [])].map((child) =>
					[...child.classList].filter((name) => name.startsWith("pl-")),
				),
				recents: rowTitles(container.querySelector('[data-testid="sidebar-recents"]')),
			},
		).toStrictEqual(
			{
				nested: ["Child one", "Grandchild one"],
				slots: ["Head one"],
				childIndent: [["pl-[var(--sb-row-indent)]"], ["pl-[var(--sb-row-indent)]"]],
				recents: ["Solo one"],
			},
		);
	});

	it("nests a pinned fork of a pinned head instead of giving it its own slot", async () =>
	{
		seedPins(["h1", "c1"]);
		const {container} = await renderGroups(FAMILY);

		expect(
			{
				nested: labelTitles(pinnedFamily(container)),
				slots: slotTitles(container),
			},
		).toStrictEqual(
			{
				nested: ["Child one", "Grandchild one"],
				slots: ["Head one"],
			},
		);
	});

	it("draws nested pinned rows with the pinned look: no PR tail and no Move up or Move down", async () =>
	{
		seedPins(["h1", "d1"], ["h1", "d1"]);
		localStorage.setItem(
			"ccp-session-list-prefs",
			JSON.stringify(
				{
					...DEFAULT_SESSION_LIST_PREFS,
					showPrStatus: true,
				},
			),
		);
		const {container} = await renderGroups(
			FAMILY.map((entry) => (
			{
				...entry,
				prStatus:
				{
					number: 6,
					state: "open",
				},
			})),
		);

		const tails = [...(pinnedFamily(container)?.querySelectorAll("[data-pr-glyph]") ?? [])];
		const menu = menuItemNames(await openRowMenu("Child one"));
		expect(
			{
				tails: tails.length,
				move: menu.filter((name) => name === "Move up" || name === "Move down"),
			},
		).toStrictEqual(
			{
				tails: 0,
				move: [],
			},
		);
	});

	it("keeps a pinned member listed above the stub when its pinned family folds", async () =>
	{
		seedPins(["h1", "c1"]);
		const {container} = await renderGroups(FAMILY);

		const caret = pinnedSection(container).querySelector<HTMLElement>(
			'[role="button"][aria-label="Hide nested sessions"]',
		);
		if (caret === null) throw new Error("no family caret");
		fireEvent.click(caret);

		await waitFor(() =>
		{
			expect(pinnedSection(container).querySelector("[data-pinned-family] button.df-family-stub")).not.toBeNull();
		});
		expect(
			{
				collapsed: readSidebarState().collapsedFamilies,
				kept: labelTitles(pinnedFamily(container)),
			},
		).toStrictEqual(
			{
				collapsed: ["code:h1"],
				kept: ["Child one"],
			},
		);
	});

	it("keeps an open nested row with its head under a collapsed Pinned header, with no stub or caret", async () =>
	{
		seedPins(["h1"]);
		const {container} = await renderGroups(FAMILY, "c1");
		const section = pinnedSection(container);
		const toggle = section.querySelector("[data-group-toggle]");
		if (!(toggle instanceof HTMLElement)) throw new Error("no Pinned toggle");
		fireEvent.click(toggle);

		await waitFor(() =>
		{
			expect(toggle.getAttribute("aria-expanded")).toBe("false");
		});
		expect(
			{
				rows: labelTitles(section),
				familyRows: labelTitles(
					[...section.querySelectorAll(".df-family")].find((family) => family.closest("[hidden]") === null) ??
						null,
				),
				stubs: section.querySelectorAll("button.df-family-stub").length,
				carets: [...section.querySelectorAll('[aria-label="Hide nested sessions"]')].filter(
					(caret) => caret.closest("[hidden]") === null,
				).length,
			},
		).toStrictEqual(
			{
				rows: ["Head one", "Child one"],
				familyRows: ["Child one"],
				stubs: 0,
				carets: 0,
			},
		);
	});

	it("runs a ⇧-click range through a pinned family's listed rows in display order", async () =>
	{
		const selectRange = async (collapsedFamilies: string[]) =>
		{
			seedPins(["h1"]);
			localStorage.setItem(
				SIDEBAR_STORAGE_KEY,
				JSON.stringify(
					{
						...DEFAULT_SIDEBAR_STATE,
						collapsedFamilies,
					},
				),
			);
			const {container, unmount} = await renderGroups(FAMILY);
			const link = (id: string) =>
			{
				const element = container.querySelector(`[data-row-key="${id}"] a[data-row-main-button]`);
				if (element === null) throw new Error(`no row ${id}`);
				return element;
			};
			fireEvent.click(
				link("h1"),
				{
					metaKey: true,
				},
			);
			fireEvent.click(
				link("d1"),
				{
					shiftKey: true,
				},
			);
			const selected = [
				...container.querySelectorAll(
					'div[data-row][data-selected="focused"] a[data-row-main-button]:not([aria-current="page"]) [data-row-label]',
				),
			].map((label) => rowTitle(label));
			unmount();
			return selected;
		};

		expect(
			{
				expanded: await selectRange([]),
				folded: await selectRange(["code:h1"]),
			},
		).toStrictEqual(
			{
				expanded: ["Head one", "Child one", "Grandchild one", "Solo one"],
				folded: ["Head one", "Solo one"],
			},
		);
	});

	it("holds a pinned head past slot 20 while its nested fork is open, counting only other slots as hidden", async () =>
	{
		const flat = pinnedSessions(23).filter((_, index) => index !== 20);
		const head = session("p20", "Pinned 20", "done", 21);
		const fork = session("f20", "Fork 20", "done", 30, "p20");
		const sessions = [...flat.slice(0, 20), head, fork, ...flat.slice(20)];
		seedPins([...sessions.map((entry) => entry.id)]);
		const {container} = await renderGroups(sessions, "f20");

		await waitFor(() =>
		{
			expect(slotTitles(container).slice(19)).toStrictEqual(["Pinned 19", "Pinned 20"]);
		});
		expect(
			{
				nested: labelTitles(pinnedFamily(container)),
				more: screen
					.queryByRole(
						"button",
						{
							name: /^Show \d+ more in Pinned$/,
						},
					)
					?.getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				nested: ["Fork 20"],
				more: "Show 2 more in Pinned",
			},
		);
	});
});

function scheduledSection(container: HTMLElement): HTMLElement | null
{
	return container.querySelector('[data-testid="sidebar-scheduled"]');
}

function scheduledToggle(container: HTMLElement): HTMLElement
{
	const toggle = scheduledSection(container)?.querySelector<HTMLElement>("[data-group-toggle]");
	if (!toggle) throw new Error("no Scheduled toggle");
	return toggle;
}

function scheduledRowNames(container: HTMLElement): (string | null)[]
{
	return [...(scheduledSection(container)?.querySelectorAll("a [data-row-label]") ?? [])].map(
		(label) => label.textContent,
	);
}

describe("sidebar Scheduled section", () =>
{
	it("lists the active routines between Pinned and Recents once shown, collapsed until its header is clicked", async () =>
	{
		const {container, router} = await renderGroups(FIXTURE, null, [
			routine("cron", "w1"),
			routine(
				"done",
				"d1",
				{
					status: "completed",
					nextRunAt: null,
				},
			),
		]);
		const whileHidden = scheduledSection(container);

		act(() =>
		{
			setRoutinesSectionShown(true);
		});
		const section = scheduledSection(container);
		const collapsed =
		{
			className: section?.className,
			tabSection: section?.hasAttribute("data-tab-section"),
			label: section?.querySelector("[data-group-name]")?.textContent,
			expanded: scheduledToggle(container).getAttribute("aria-expanded"),
			rowless: section?.querySelector("[data-sidebar-group-label]")?.hasAttribute("data-rowless"),
			noRow: noRowMarks(section),
			rows: scheduledRowNames(container),
			afterPinned: pinnedSection(container).nextElementSibling === section,
		};

		fireEvent.click(scheduledToggle(container));
		const link = section?.querySelector("a");
		const tail = section?.querySelector("[data-routine-schedule]");
		const expanded =
		{
			expanded: scheduledToggle(container).getAttribute("aria-expanded"),
			noRow: noRowMarks(section),
			rows: scheduledRowNames(container),
			href: link?.getAttribute("href"),
			tail: tail?.textContent,
			tailClass: tail?.className,
			// A running session's row has no menu, so hovering it must not hide the schedule or the mark.
			menuButton: section?.querySelector('[aria-label^="More options for"]'),
			hoverHidesMark: section?.querySelector("[data-row-decoration]")?.closest(".group\\/session-row"),
			mark: section?.querySelector('[data-row-decoration] [role="img"]')?.getAttribute("aria-label"),
		};
		if (!link) throw new Error("no routine link");
		fireEvent.click(link);
		await waitFor(() =>
		{
			expect(router.state.location.pathname).toBe("/session/w1/source/record-cron");
		});

		expect(
			{
				whileHidden,
				collapsed,
				expanded,
			},
		).toStrictEqual(
			{
				whileHidden: null,
				collapsed:
				{
					className: "group/section flex flex-col gap-px",
					tabSection: true,
					label: "Scheduled",
					expanded: "false",
					rowless: true,
					noRow: [""],
					rows: [],
					afterPinned: true,
				},
				expanded:
				{
					expanded: "true",
					noRow: [null],
					rows: ["Routine cron Running"],
					href: "/session/w1/source/record-cron",
					tail: "Every day at 9:00 AM",
					tailClass: "pointer-events-none flex items-center gap-1.5",
					menuButton: null,
					hoverHidesMark: null,
					mark: "Running",
				},
			},
		);
	});

	it("marks the collapsed header with what its routines' sessions need: awaiting, then failed, then unread", async () =>
	{
		setRoutinesSectionShown(true);
		const failed = (id: string, minutesAgo: number) => (
		{
			...session(id, `Session ${id}`, "blocked", minutesAgo),
			unseenError: true,
		});
		const awaiting = session("awaiting", "Session awaiting", "blocked", 1);
		const unread = session("unread", "Session unread", "review", 1);
		const failures = [failed("f1", 1), failed("f2", 8 * 24 * 60)];
		const running = session("running", "Session running", "working", 1);
		const marks = async (sessions: ReturnType<typeof session>[], activeItemId: string | null = null) =>
		{
			__unreadStoreTesting.reset();
			syncUnseenFromSummaries(
				sessions.map(({id, unseen}) => (
				{
					id,
					unseen,
				})),
			);
			const {container, unmount} = await renderGroups(
				sessions,
				activeItemId,
				sessions.map(({id}) => routine(id, id)),
			);
			const badge = () =>
			{
				const element = scheduledToggle(container).querySelector("[data-group-badge]");
				const mark = element?.querySelector("[role=img]");
				return element === null
					? null
					:
						{
							label: mark?.getAttribute("aria-label"),
							namesFailed:
								mark?.parentElement?.className === "flex" &&
								mark.parentElement.hasAttribute("data-names-failed"),
						};
			};
			const collapsed = badge();
			fireEvent.click(scheduledToggle(container));
			const expanded = badge();
			fireEvent.click(scheduledToggle(container));
			unmount();
			return {
				collapsed,
				expanded,
			};
		};

		expect(
			{
				awaiting: await marks([running, unread, ...failures, awaiting]),
				failures: await marks([running, unread, ...failures]),
				failure: await marks([failures[0]!]),
				unread: await marks([running, unread]),
				openUnread: await marks([unread], "unread"),
				running: await marks([running]),
			},
		).toStrictEqual(
			{
				awaiting:
				{
					collapsed:
					{
						label: "A session in this group is waiting on you",
						namesFailed: false,
					},
					expanded: null,
				},
				failures:
				{
					collapsed:
					{
						label: "2 failed, including “Routine f1”",
						namesFailed: true,
					},
					expanded: null,
				},
				failure:
				{
					collapsed:
					{
						label: "“Routine f1” failed",
						namesFailed: true,
					},
					expanded: null,
				},
				unread:
				{
					collapsed:
					{
						label: "Unread",
						namesFailed: false,
					},
					expanded: null,
				},
				openUnread:
				{
					collapsed: null,
					expanded: null,
				},
				running:
				{
					collapsed: null,
					expanded: null,
				},
			},
		);
	});

	it("renders nothing while shown with no active routines", async () =>
	{
		setRoutinesSectionShown(true);
		const {container} = await renderGroups(FIXTURE, null, [
			routine(
				"done",
				"d1",
				{
					status: "completed",
					nextRunAt: null,
				},
			),
		]);

		expect(scheduledSection(container)).toBeNull();
	});

	it("keeps the open session's routines listed while collapsed, and pages the rest by 20", async () =>
	{
		setRoutinesSectionShown(true);
		const {container} = await renderGroups(FIXTURE, "w1", [
			routine("open", "w1"),
			...Array.from(
				{
					length: 21,
				},
				(_, index) => routine(`other-${index}`, "gone"),
			),
		]);
		const collapsed = scheduledRowNames(container);
		const collapsedNoRow = noRowMarks(scheduledSection(container));

		fireEvent.click(scheduledToggle(container));
		const firstPage = scheduledRowNames(container).length;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show 2 more in Scheduled",
				},
			),
		);
		const allRows = scheduledRowNames(container).length;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show less in Scheduled",
				},
			),
		);

		expect(
			{
				collapsed,
				collapsedNoRow,
				firstPage,
				allRows,
				afterShowLess: scheduledRowNames(container).length,
			},
		).toStrictEqual(
			{
				collapsed: ["Routine open Running"],
				collapsedNoRow: [null],
				firstPage: 20,
				allRows: 22,
				afterShowLess: 20,
			},
		);
	});

	it("marks a finished row's session read or unread from the row's menu button and right-click menu", async () =>
	{
		const persisted: string[] = [];
		__unreadStoreTesting.reset();
		__unreadStoreTesting.setPersist(async (sessionId, action) =>
			Promise.resolve(persisted.push(`${action} ${sessionId}`)),
		);
		syncUnseenFromSummaries(FIXTURE);
		setRoutinesSectionShown(true);
		const {container} = await renderGroups(FIXTURE, null, [routine("cron", "r1"), routine("unloaded", "gone")]);
		fireEvent.click(scheduledToggle(container));

		const menuButtons = [
			...(scheduledSection(container)?.querySelectorAll('[aria-label^="More options for"]') ?? []),
		];
		const row = menuButtons[0]?.closest("[data-row]");
		fireEvent.click(menuButtons[0]!);
		const fromButton = menuItemNames(await waitFor(() => screen.getByRole("menu")));
		const whileOpen = row?.getAttribute("data-menu-open");
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Mark as read",
				},
			),
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});
		const fromRightClick = menuItemNames(await openRowMenu("Routine cron"));
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Mark as unread",
				},
			),
		);
		await waitFor(() =>
		{
			expect(persisted).toHaveLength(2);
		});

		expect(
			{
				labels: menuButtons.map((button) => button.getAttribute("aria-label")),
				fromButton,
				whileOpen,
				fromRightClick,
				persisted,
				tailClass: row?.querySelector("[data-routine-schedule]")?.className,
			},
		).toStrictEqual(
			{
				labels: ["More options for Routine cron"],
				fromButton: ["Mark as read"],
				whileOpen: "true",
				fromRightClick: ["Mark as unread"],
				persisted: ["reviewed r1", "unreviewed r1"],
				tailClass:
					"pointer-events-none flex items-center gap-1.5 group-hover:opacity-0 group-has-[:focus-visible]:opacity-0 group-data-[menu-open=true]:opacity-0",
			},
		);
	});

	it("sorts, groups and hides itself from its own Group and sort menu", async () =>
	{
		setRoutinesSectionShown(true);
		const {container, router} = await renderGroups(FIXTURE, null, [
			routine("b", "d2"),
			routine("c", "w1"),
			routine("a", "d1"),
		]);
		fireEvent.click(scheduledToggle(container));
		const rows = () =>
			[...(scheduledSection(container)?.querySelectorAll("[data-group-name], a [data-row-label]") ?? [])].map(
				(label) => label.textContent,
			);
		const openMenu = async () =>
		{
			fireEvent.click(
				within(scheduledSection(container)!).getByRole(
					"button",
					{
						name: "Group and sort",
					},
				),
			);
			return await waitFor(() => screen.getByRole("menu"));
		};
		const itemsOf = (menu: HTMLElement) =>
			[...menu.querySelectorAll('[role^="menuitem"]')].map((item) => item.textContent.trim());
		const openSubmenu = async (name: RegExp) =>
		{
			const trigger = screen.getByRole(
				"menuitem",
				{
					name,
				},
			);
			act(() =>
			{
				trigger.focus();
			});
			fireEvent.keyDown(
				trigger,
				{
					key: "ArrowRight",
				},
			);
			return await waitFor(() =>
			{
				const submenu = screen.getAllByRole("menu").at(-1);
				if (submenu === undefined || screen.getAllByRole("menu").length < 2) throw new Error("no submenu");
				return submenu;
			});
		};
		const choose = (menu: HTMLElement, name: string) =>
		{
			fireEvent.click(
				within(menu).getByRole(
					"menuitemradio",
					{
						name,
					},
				),
			);
		};
		const closeSubmenu = async (menu: HTMLElement) =>
		{
			fireEvent.keyDown(
				menu,
				{
					key: "ArrowLeft",
				},
			);
			await waitFor(() =>
			{
				expect(screen.getAllByRole("menu")).toHaveLength(1);
			});
		};

		const byActivity = rows();
		const top = itemsOf(await openMenu());
		const sortBy = await openSubmenu(/^Sort by/);
		choose(sortBy, "Name");
		const byName = rows();
		await closeSubmenu(sortBy);
		const groupBy = await openSubmenu(/^Group by/);
		choose(groupBy, "Status");
		const byStatus = rows();
		fireEvent.click(scheduledSection(container)!.querySelectorAll("[data-group-toggle]")[1]!);
		const workingFolded =
		{
			rows: rows(),
			noRow: noRowMarks(scheduledSection(container)),
		};
		await closeSubmenu(groupBy);
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "View all",
				},
			),
		);
		await waitFor(() =>
		{
			expect(router.state.location.pathname).toBe("/routines");
		});
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});
		await openMenu();
		const show = await openSubmenu(/^Show/);
		const metadata = within(show).getByRole(
			"menuitemcheckbox",
			{
				name: "Metadata",
			},
		);
		const showItems = itemsOf(show);
		const metadataReason = document.getElementById(metadata.getAttribute("aria-describedby") ?? "")?.textContent;
		fireEvent.click(
			within(show).getByRole(
				"menuitemcheckbox",
				{
					name: "Scheduled",
				},
			),
		);

		expect(
			{
				byActivity,
				top,
				byName,
				byStatus,
				workingFolded,
				showItems,
				metadataDisabled: metadata.getAttribute("aria-disabled"),
				metadataReason,
				section: scheduledSection(container),
			},
		).toStrictEqual(
			{
				byActivity: ["Scheduled", "Routine c Running", "Routine a", "Routine b"],
				top: ["Group byNone", "Sort byLast updated", "Show", "New section", "Reset to defaults", "View all"],
				byName: ["Scheduled", "Routine a", "Routine b", "Routine c Running"],
				byStatus: ["Scheduled", "Working", "Routine c Running", "Idle", "Routine a", "Routine b"],
				workingFolded:
				{
					rows: ["Scheduled", "Working", "Idle", "Routine a", "Routine b"],
					noRow: [null, "", null],
				},
				showItems: ["Metadata", "Scheduled"],
				metadataDisabled: "true",
				metadataReason: "Metadata is shown for sessions only.",
				section: null,
			},
		);
	});

	it("marks every owning session read and folds the sections from header menus", async () =>
	{
		const persisted: string[] = [];
		__unreadStoreTesting.reset();
		__unreadStoreTesting.setPersist(async (sessionId, action) =>
			Promise.resolve(persisted.push(`${action} ${sessionId}`)),
		);
		const unread = session("r2", "Review two", "review", 4);
		const unowned = session("r3", "Review three", "review", 6);
		const sessions = [...FIXTURE, unread, unowned];
		syncUnseenFromSummaries(sessions);
		setRoutinesSectionShown(true);
		const {container} = await renderGroups(sessions, null, [
			routine("cron", "w1"),
			routine("first", "r1"),
			routine("again", "r1"),
			routine("second", "r2"),
		]);
		const menuItems = async () =>
			[...(await openRowMenu("Scheduled")).querySelectorAll('[role="menuitem"]')].map((item) =>
			{
				const reasonId = item.getAttribute("aria-describedby");
				return {
					label: item.firstChild?.textContent,
					disabledReason: reasonId === null ? null : document.getElementById(reasonId)?.textContent,
				};
			});
		const choose = (name: string) =>
		{
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name,
					},
				),
			);
		};

		const withUnread = await menuItems();
		choose("Mark all as read");
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});
		const badge = scheduledToggle(container).querySelector("[data-group-badge]");
		const allRead = await menuItems();
		choose("Expand all");
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});
		const expanded = scheduledToggle(container).getAttribute("aria-expanded");
		await openRowMenu("Working");
		choose("Collapse all");

		expect(
			{
				withUnread,
				persisted,
				badge,
				allRead,
				unownedUnread: hasUnseenWork("r3"),
				expanded,
				collapsed: scheduledToggle(container).getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				withUnread: [
					{
						label: "New session",
						disabledReason: null,
					},
					{
						label: "Mark all as read",
						disabledReason: null,
					},
					{
						label: "Collapse all",
						disabledReason: null,
					},
					{
						label: "Expand all",
						disabledReason: null,
					},
				],
				persisted: ["reviewed r1", "reviewed r2"],
				badge: null,
				allRead: [
					{
						label: "New session",
						disabledReason: null,
					},
					{
						label: "Mark all as read",
						disabledReason: "Nothing to mark as read right now.",
					},
					{
						label: "Collapse all",
						disabledReason: null,
					},
					{
						label: "Expand all",
						disabledReason: null,
					},
				],
				unownedUnread: true,
				expanded: "true",
				collapsed: "false",
			},
		);
	});
});
