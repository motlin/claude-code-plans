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
import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {SessionGroups} from "../src/components/sidebar/session-groups";
import {ToastProvider} from "../src/components/toast";
import {RecentSessionsResponse, recentSessionsInfiniteQueryOptions} from "../src/lib/api/sessions";
import {PIN_STORAGE_KEY, readPinState} from "../src/lib/pin-store";
import {SESSION_GROUP_STORAGE_KEY, readSessionGroupState} from "../src/lib/session-group-store";
import {readSidebarSections} from "../src/lib/sidebar-sections";
import {readProjectOrder} from "../src/lib/project-order-store";
import {DEFAULT_SESSION_LIST_PREFS, type SessionListPrefs} from "../src/lib/session-groups";
import {installLocalStorage} from "./fake-storage";
import {rowTitle} from "./sidebar-row-title";

const MINUTE = 60 * 1000;

function session(id: string, title: string, minutesAgo: number)
{
	const mtime = new Date(Date.now() - minutesAgo * MINUTE).toISOString();
	return {
		id,
		title,
		mtime,
		created: mtime,
		project: `-projects-${id}`,
		projectName: `project-${id}`,
		messageCount: 4,
		archived: false,
		state: "idle",
		bucket: "done",
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
	};
}

const FIXTURE = [
	session("a1", "Alpha one", 1),
	session("a2", "Alpha two", 2),
	session("b1", "Beta one", 3),
	session("u1", "Loose one", 4),
	session("u2", "Loose two", 5),
];

const ALPHA =
{
	id: "cg-a",
	name: "Alpha",
};
const BETA =
{
	id: "cg-b",
	name: "Beta",
};
const SEEDED_ASSIGNMENTS =
{
	a1: "cg-a",
	a2: "cg-a",
	b1: "cg-b",
};

function seedGroups(): void
{
	localStorage.setItem(
		SESSION_GROUP_STORAGE_KEY,
		JSON.stringify(
			{
				groups: [ALPHA, BETA],
				assignments: SEEDED_ASSIGNMENTS,
				order: {},
			},
		),
	);
}

async function renderGroups({
	sessions = FIXTURE,
	groupBy = "none",
}:
{
	sessions?: readonly unknown[];
	groupBy?: SessionListPrefs["groupBy"];
} = {})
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
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ToastProvider>
						<SessionGroups
							activeItemId={null}
							prefs={
							{
								...DEFAULT_SESSION_LIST_PREFS,
								groupBy,
							}}
						/>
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
			component: () => null,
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
	const result = render(<RouterProvider router={router} />);
	await waitFor(() =>
	{
		expect(result.container.querySelector("[data-group-toggle]")).toBeTruthy();
	});
	return result;
}

const ROW_STEP = 33;
const RECENTS_TOP = 300;
const UNIT_SELECTOR = "[data-sidebar-group-label], [data-drag-id], [data-ungroup-drop-row]";

function rect(top: number, height: number): DOMRect
{
	return {
		top,
		bottom: top + height,
		height,
		left: 0,
		right: 240,
		width: 240,
		x: 0,
		y: top,
		toJSON: () => ({}),
	};
}

/**
 * Sidebar geometry: the Pinned section spans 0-250 (pinned rows every 33px from 33,
 * the pin drop row at 200). Below it, from 300, every group header, row and the
 * Ungroup drop row takes a 33px step in DOM order; containers span their units.
 */
function layout(element: Element): DOMRect
{
	if (element.matches('[data-testid="sidebar-pinned"]')) return rect(0, 250);
	if (element.matches("[data-pin-drop-row]")) return rect(200, 32);
	const pinned = element.closest('[data-testid="sidebar-pinned"]');
	if (pinned !== null)
	{
		const index = [...pinned.querySelectorAll("[data-drag-id]")].indexOf(element);
		return index === -1 ? rect(0, 0) : rect(ROW_STEP * (index + 1), 32);
	}
	const list = element.closest('[data-testid="sidebar-sections"], [data-testid="sidebar-recents"]');
	if (list === null) return rect(0, 0);
	const units = [
		...document.querySelectorAll(
			`[data-testid="sidebar-sections"] :is(${UNIT_SELECTOR}), [data-testid="sidebar-recents"] :is(${UNIT_SELECTOR})`,
		),
	];
	const top = (unit: Element) => RECENTS_TOP + ROW_STEP * units.indexOf(unit);
	if (element.matches(UNIT_SELECTOR)) return rect(top(element), 32);
	const inside = units.filter((unit) => element.contains(unit));
	const first = inside[0];
	const last = inside.at(-1);
	if (first === undefined || last === undefined) return rect(0, 0);
	return rect(top(first), top(last) + 32 - top(first));
}

/** Center y of the n-th layout unit below the Pinned section. */
function unitY(index: number): number
{
	return RECENTS_TOP + ROW_STEP * index + 16;
}

function rowLink(title: string): HTMLElement
{
	const link = screen.getByText(title).closest("a[data-row-main-button]");
	if (!(link instanceof HTMLElement)) throw new Error(`no row ${title}`);
	return link;
}

function groupToggle(label: string): HTMLElement
{
	const toggle = screen.getByText(label).closest("[data-group-toggle]");
	if (!(toggle instanceof HTMLElement)) throw new Error(`no group ${label}`);
	return toggle;
}

function pointerMove(clientY: number): void
{
	act(() =>
	{
		fireEvent.pointerMove(
			window,
			{
				pointerId: 1,
				clientX: 50,
				clientY,
			},
		);
	});
}

function pointerUp(clientY: number): void
{
	act(() =>
	{
		fireEvent.pointerUp(
			window,
			{
				pointerId: 1,
				clientX: 50,
				clientY,
			},
		);
	});
}

function drag(element: HTMLElement, fromY: number, toY: number): void
{
	fireEvent.pointerDown(
		element,
		{
			button: 0,
			pointerId: 1,
			clientX: 50,
			clientY: fromY,
		},
	);
	pointerMove(fromY - 20);
	pointerMove(toY);
	pointerUp(toY);
}

function clickUndo(): void
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Undo",
			},
		),
	);
}

/** Section labels with their row titles, in display order. */
function sections(container: HTMLElement): [string, string[]][]
{
	return [
		...container.querySelectorAll(
			'[data-testid="sidebar-sections"] [data-group-key], [data-testid="sidebar-recents"] [data-group-key]',
		),
	].map((section) => [
		section.querySelector("[data-group-name]")?.textContent ?? "",
		[...section.querySelectorAll("a[data-row-main-button]")].map((link) => rowTitle(link)),
	]);
}

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
});

beforeEach(() =>
{
	installLocalStorage();
	seedGroups();
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
	{
		return layout(this);
	});
});

// Units: 0 Alpha, 1 Alpha one, 2 Alpha two, 3 Beta, 4 Beta one, 5 Recents, 6 Loose one, 7 Loose two.

describe("sidebar drag to custom groups", () =>
{
	it("assigns an ungrouped row dropped between two group rows at that slot", async () =>
	{
		const {container} = await renderGroups();

		drag(rowLink("Loose one"), unitY(6), unitY(1) + 12);

		await waitFor(() =>
		{
			expect(sections(container)).toStrictEqual([
				["Alpha", ["Alpha one", "Loose one", "Alpha two"]],
				["Beta", ["Beta one"]],
				["Recents", ["Loose two"]],
			]);
		});
		expect(readSessionGroupState()).toStrictEqual(
			{
				groups: [ALPHA, BETA],
				assignments:
				{
					...SEEDED_ASSIGNMENTS,
					u1: "cg-a",
				},
				order:
				{
					"cg-a": ["a1", "u1", "a2"],
				},
			},
		);
	});

	it("puts a row dropped on a group header at the top of that group", async () =>
	{
		const {container} = await renderGroups();

		drag(rowLink("Loose two"), unitY(7), unitY(3));

		await waitFor(() =>
		{
			expect(sections(container)).toStrictEqual([
				["Alpha", ["Alpha one", "Alpha two"]],
				["Beta", ["Loose two", "Beta one"]],
				["Recents", ["Loose one"]],
			]);
		});
		expect(readSessionGroupState().order).toStrictEqual(
			{
				"cg-b": ["u2", "b1"],
			},
		);
	});

	it("offers Undo for a row dropped into another group, restoring its old group and both orders", async () =>
	{
		const before =
		{
			groups: [ALPHA, BETA],
			assignments: SEEDED_ASSIGNMENTS,
			order:
			{
				"cg-a": ["a2", "a1"],
			},
		};
		localStorage.setItem(SESSION_GROUP_STORAGE_KEY, JSON.stringify(before));
		const {container} = await renderGroups();

		drag(rowLink("Alpha two"), unitY(1), unitY(3));
		await screen.findByText("Moved 1 session");
		const moved = readSessionGroupState();
		clickUndo();

		await waitFor(() =>
		{
			expect(sections(container)).toStrictEqual([
				["Alpha", ["Alpha two", "Alpha one"]],
				["Beta", ["Beta one"]],
				["Recents", ["Loose one", "Loose two"]],
			]);
		});
		expect(
			{
				moved,
				undone: readSessionGroupState(),
			},
		).toStrictEqual(
			{
				moved:
				{
					groups: [ALPHA, BETA],
					assignments:
					{
						...SEEDED_ASSIGNMENTS,
						a2: "cg-b",
					},
					order:
					{
						"cg-a": ["a1"],
						"cg-b": ["a2", "b1"],
					},
				},
				undone: before,
			},
		);
	});

	it("shows the Ungroup row only while a grouped row is dragged and ungroups on drop", async () =>
	{
		const {container} = await renderGroups();
		const ungroupRow = () => container.querySelector("[data-ungroup-drop-row]");

		fireEvent.pointerDown(
			rowLink("Loose one"),
			{
				button: 0,
				pointerId: 1,
				clientX: 50,
				clientY: unitY(6),
			},
		);
		pointerMove(unitY(6) - 20);
		const whileLoose = ungroupRow();
		pointerUp(unitY(6) - 20);

		fireEvent.pointerDown(
			rowLink("Alpha one"),
			{
				button: 0,
				pointerId: 1,
				clientX: 50,
				clientY: unitY(1),
			},
		);
		pointerMove(unitY(1) + 20);
		const ink = () =>
			[
				"text-muted-as-secondary",
				"text-ink-muted",
				"opacity-80",
				"bg-[var(--sb-hover)]",
				"text-secondary",
			].filter((name) => ungroupRow()?.classList.contains(name) === true);
		const idleInk = ink();
		// The Remove from Alpha row is unit 5, between Beta one and the Recents header.
		pointerMove(unitY(5));
		const hot =
		{
			text: ungroupRow()?.textContent,
			hot: ungroupRow()?.hasAttribute("data-hot"),
			ink: ink(),
		};
		pointerUp(unitY(5));

		await waitFor(() =>
		{
			expect(sections(container)).toStrictEqual([
				["Alpha", ["Alpha two"]],
				["Beta", ["Beta one"]],
				["Recents", ["Alpha one", "Loose one", "Loose two"]],
			]);
		});
		expect(
			{
				whileLoose,
				idleInk,
				hot,
				after: ungroupRow(),
				assignments: readSessionGroupState().assignments,
			},
		).toStrictEqual(
			{
				whileLoose: null,
				idleInk: ["text-muted-as-secondary"],
				hot:
				{
					text: "Remove from Alpha",
					hot: true,
					ink: ["bg-[var(--sb-hover)]", "text-secondary"],
				},
				after: null,
				assignments:
				{
					a2: "cg-a",
					b1: "cg-b",
				},
			},
		);
	});

	it("removes a section row dropped on a Recents row from its section", async () =>
	{
		const {container} = await renderGroups();

		// While Alpha one is dragged, the Remove from Alpha row is unit 5, so Loose one is unit 7.
		drag(rowLink("Alpha one"), unitY(1), unitY(7));

		await waitFor(() =>
		{
			expect(sections(container)).toStrictEqual([
				["Alpha", ["Alpha two"]],
				["Beta", ["Beta one"]],
				["Recents", ["Alpha one", "Loose one", "Loose two"]],
			]);
		});
		expect(readSessionGroupState().assignments).toStrictEqual(
			{
				a2: "cg-a",
				b1: "cg-b",
			},
		);
	});

	it("removes every selected section row dropped on Recents from its section", async () =>
	{
		const {container} = await renderGroups();
		fireEvent.click(
			rowLink("Alpha one"),
			{
				metaKey: true,
			},
		);
		fireEvent.click(
			rowLink("Beta one"),
			{
				metaKey: true,
			},
		);

		drag(rowLink("Alpha one"), unitY(1), unitY(7));

		await waitFor(() =>
		{
			expect(sections(container)).toStrictEqual([
				["Alpha", ["Alpha two"]],
				["Beta", []],
				["Recents", ["Alpha one", "Beta one", "Loose one", "Loose two"]],
			]);
		});
		expect(readSessionGroupState().assignments).toStrictEqual(
			{
				a2: "cg-a",
			},
		);

		await screen.findByText("Moved 2 sessions");
		clickUndo();

		await waitFor(() =>
		{
			expect(readSessionGroupState()).toStrictEqual(
				{
					groups: [ALPHA, BETA],
					assignments: SEEDED_ASSIGNMENTS,
					order: {},
				},
			);
		});
	});

	it("unpins a pinned row dropped into a group and places it there", async () =>
	{
		localStorage.setItem(
			PIN_STORAGE_KEY,
			JSON.stringify(
				{
					pinnedIds: ["u2"],
					pinnedOrder: [],
				},
			),
		);
		const {container} = await renderGroups();

		drag(rowLink("Loose two"), 33 + 16, unitY(1) + 12);

		await waitFor(() =>
		{
			expect(sections(container)).toStrictEqual([
				["Alpha", ["Alpha one", "Loose two", "Alpha two"]],
				["Beta", ["Beta one"]],
				["Recents", ["Loose one"]],
			]);
		});
		expect(
			{
				pins: readPinState(),
				order: readSessionGroupState().order,
			},
		).toStrictEqual(
			{
				pins:
				{
					pinnedIds: [],
					pinnedOrder: [],
				},
				order:
				{
					"cg-a": ["a1", "u2", "a2"],
				},
			},
		);

		await screen.findByText("Moved 1 session");
		clickUndo();

		await waitFor(() =>
		{
			expect(
				{
					pins: readPinState(),
					groups: readSessionGroupState(),
				},
			).toStrictEqual(
				{
					pins:
					{
						pinnedIds: ["u2"],
						pinnedOrder: [],
					},
					groups:
					{
						groups: [ALPHA, BETA],
						assignments: SEEDED_ASSIGNMENTS,
						order: {},
					},
				},
			);
		});
	});

	it("still unpins a pinned row dropped on Recents", async () =>
	{
		localStorage.setItem(
			PIN_STORAGE_KEY,
			JSON.stringify(
				{
					pinnedIds: ["u2"],
					pinnedOrder: [],
				},
			),
		);
		const {container} = await renderGroups();

		drag(rowLink("Loose two"), 33 + 16, unitY(6));

		await waitFor(() =>
		{
			expect(sections(container)).toStrictEqual([
				["Alpha", ["Alpha one", "Alpha two"]],
				["Beta", ["Beta one"]],
				["Recents", ["Loose one", "Loose two"]],
			]);
		});
		expect(readPinState()).toStrictEqual(
			{
				pinnedIds: [],
				pinnedOrder: [],
			},
		);
	});
});

describe("section drag (upstream `ProjectReorderBindings`)", () =>
{
	function sectionPointer(type: "pointerMove" | "pointerUp", clientX: number, clientY: number): void
	{
		act(() =>
		{
			fireEvent[type](
				document,
				{
					pointerId: 1,
					isPrimary: true,
					button: 0,
					clientX,
					clientY,
				},
			);
		});
	}

	function pressHeader(label: string, clientY: number): void
	{
		fireEvent.pointerDown(
			groupToggle(label),
			{
				pointerId: 1,
				isPrimary: true,
				button: 0,
				clientX: 50,
				clientY,
			},
		);
	}

	/** dnd-kit's screen-reader instructions node: the lazy section bindings have mounted. */
	function dndMounted(): boolean
	{
		return document.querySelector('[id^="DndDescribedBy"]') !== null;
	}

	async function renderSortable(): Promise<HTMLElement>
	{
		const {container} = await renderGroups();
		await waitFor(() =>
		{
			expect(dndMounted()).toBe(true);
		});
		return container;
	}

	/** Each lifted section wrapper's labels with its inline transform. */
	function lifted(container: HTMLElement): [string, string][]
	{
		return [...container.querySelectorAll<HTMLElement>(".df-sortable-section.df-section-lifted")].map((wrapper) => [
			wrapper.querySelector("[data-group-name]")?.textContent ?? "",
			wrapper.style.transform,
		]);
	}

	it("lifts the whole section after 8px, y-only, and drops it into the slot whose midpoint it crossed", async () =>
	{
		const container = await renderSortable();

		// Beta's header is unit 3; its section spans 399-464 under Alpha's 300-398.
		pressHeader("Beta", unitY(3));
		sectionPointer("pointerMove", 50, unitY(3) - 5);
		const underThreshold = lifted(container);
		// dnd-kit activates on the move that passes 8px and follows the pointer from the next one.
		sectionPointer("pointerMove", 50, unitY(3) - 20);
		sectionPointer("pointerMove", 80, unitY(3) - 60);
		const midDrag =
		{
			lifted: lifted(container),
			ghost: container.ownerDocument.querySelector("[data-drag-ghost]"),
			dropHot: container.querySelector("[data-drop-hot]"),
			grabbing: document.documentElement.hasAttribute("data-session-dragging"),
		};
		sectionPointer("pointerUp", 80, unitY(3) - 60);

		await waitFor(() =>
		{
			expect(sections(container).map(([label]) => label)).toStrictEqual(["Beta", "Alpha", "Recents"]);
		});
		expect(
			{
				underThreshold,
				midDrag,
				grabbingAfter: document.documentElement.hasAttribute("data-session-dragging"),
				stored: readSidebarSections().map((section) => section.id),
			},
		).toStrictEqual(
			{
				underThreshold: [],
				midDrag:
				{
					lifted: [["Beta", "translate3d(0px, -60px, 0px)"]],
					ghost: null,
					dropHot: null,
					grabbing: true,
				},
				grabbingAfter: false,
				stored: ["pinned", "routines", "cg-b", "cg-a", "sessions"],
			},
		);
	});

	it("clamps a drag past the last manual section, so it never reaches Recents", async () =>
	{
		const container = await renderSortable();

		pressHeader("Beta", unitY(3));
		sectionPointer("pointerMove", 50, unitY(3) + 20);
		sectionPointer("pointerMove", 50, unitY(7));
		const midDrag = lifted(container);
		sectionPointer("pointerUp", 50, unitY(7));

		expect(
			{
				midDrag,
				shown: sections(container).map(([label]) => label),
				stored: readSidebarSections().map((section) => section.id),
			},
		).toStrictEqual(
			{
				midDrag: [["Beta", "translate3d(0px, 0px, 0px)"]],
				shown: ["Alpha", "Beta", "Recents"],
				stored: ["pinned", "routines", "cg-a", "cg-b", "sessions"],
			},
		);
	});

	it("never lifts a lone manual section", async () =>
	{
		localStorage.setItem(
			SESSION_GROUP_STORAGE_KEY,
			JSON.stringify(
				{
					groups: [ALPHA],
					assignments:
					{
						a1: "cg-a",
					},
					order: {},
				},
			),
		);
		const {container} = await renderGroups();

		pressHeader("Alpha", unitY(0));
		sectionPointer("pointerMove", 50, unitY(0) + 20);
		sectionPointer("pointerMove", 50, unitY(0) + 60);
		const midDrag = lifted(container);
		sectionPointer("pointerUp", 50, unitY(0) + 60);

		expect(
			{
				dndLoaded: dndMounted(),
				midDrag,
				stored: readSidebarSections().map((section) => section.id),
			},
		).toStrictEqual(
			{
				dndLoaded: false,
				midDrag: [],
				stored: ["pinned", "routines", "cg-a", "sessions"],
			},
		);
	});
});

describe("folder section drag (upstream gJ over the folder buckets)", () =>
{
	function inProject(id: string, projectName: string, minutesAgo: number)
	{
		return {
			...session(id, `${projectName} one`, minutesAgo),
			project: `-projects-${projectName}`,
			projectName,
		};
	}

	const FOLDERS = [inProject("c1", "c", 1), inProject("b1", "b", 2), inProject("a1", "a", 3)];

	function folderPointer(type: "pointerMove" | "pointerUp", clientY: number): void
	{
		act(() =>
		{
			fireEvent[type](
				document,
				{
					pointerId: 1,
					isPrimary: true,
					button: 0,
					clientX: 50,
					clientY,
				},
			);
		});
	}

	/** Presses a folder header, moves past 8px, then by `dy`, reporting the lifted wrappers before letting go. */
	function dragFolder(label: string, fromY: number, dy: number): string[]
	{
		fireEvent.pointerDown(
			groupToggle(label),
			{
				pointerId: 1,
				isPrimary: true,
				button: 0,
				clientX: 50,
				clientY: fromY,
			},
		);
		folderPointer("pointerMove", fromY + Math.sign(dy) * 20);
		folderPointer("pointerMove", fromY + dy);
		const lifted = [...document.querySelectorAll(".df-section-lifted [data-group-name]")].map(
			(name) => name.textContent,
		);
		folderPointer("pointerUp", fromY + dy);
		return lifted;
	}

	async function renderFolders(): Promise<HTMLElement>
	{
		localStorage.removeItem(SESSION_GROUP_STORAGE_KEY);
		const {container} = await renderGroups(
			{
				sessions: FOLDERS,
				groupBy: "project",
			},
		);
		await waitFor(() =>
		{
			expect(document.querySelector('[id^="DndDescribedBy"]')).not.toBeNull();
		});
		return container;
	}

	// Units: 0 a, 1 a one, 2 b, 3 b one, 4 c, 5 c one.

	it("wraps each folder section in a margin-less df-sortable-section", async () =>
	{
		const container = await renderFolders();

		expect(
			[...container.querySelectorAll<HTMLElement>('[data-testid="sidebar-recents"] .df-sortable-section')].map(
				(wrapper) => (
				{
					classes: [...wrapper.classList],
					gapAfter: wrapper.getAttribute("data-gap-after"),
					labels: [...wrapper.querySelectorAll("[data-sidebar-group-label] [data-group-name]")].map(
						(name) => name.textContent,
					),
				}),
			),
		).toStrictEqual(
			["a", "b", "c"].map((label) => (
			{
				classes: ["df-sortable-section"],
				gapAfter: "",
				labels: [label],
			})),
		);
	});

	it("drags a folder header into the slot whose midpoint it crossed and stores the folder order", async () =>
	{
		const container = await renderFolders();

		const midDrag = dragFolder("c", unitY(4), -60);

		await waitFor(() =>
		{
			expect(sections(container).map(([label]) => label)).toStrictEqual(["a", "c", "b"]);
		});
		expect(
			{
				midDrag,
				stored: readProjectOrder(),
			},
		).toStrictEqual(
			{
				midDrag: ["c"],
				stored: ["a", "c", "b"],
			},
		);
	});

	it("clamps a folder drag to the folder span and never lifts under 8px", async () =>
	{
		const container = await renderFolders();

		const farDown = dragFolder("a", unitY(0), 600);
		await waitFor(() =>
		{
			expect(sections(container).map(([label]) => label)).toStrictEqual(["b", "c", "a"]);
		});
		fireEvent.pointerDown(
			groupToggle("c"),
			{
				pointerId: 1,
				isPrimary: true,
				button: 0,
				clientX: 50,
				clientY: unitY(2),
			},
		);
		folderPointer("pointerMove", unitY(2) - 5);
		const underThreshold = document.querySelectorAll(".df-section-lifted").length;
		folderPointer("pointerUp", unitY(2) - 5);

		expect(
			{
				farDown,
				underThreshold,
				stored: readProjectOrder(),
			},
		).toStrictEqual(
			{
				farDown: ["a"],
				underThreshold: 0,
				stored: ["b", "c", "a"],
			},
		);
	});
});

describe("keyboard section reorder", () =>
{
	function keyMove(
		label: string,
		key: "ArrowUp" | "ArrowDown",
		modifiers:
		{
			altKey?: boolean;
			shiftKey?: boolean;
		},
	)
	{
		const toggle = groupToggle(label);
		toggle.focus();
		fireEvent.keyDown(
			toggle,
			{
				key,
				...modifiers,
			},
		);
	}

	it("moves a section up with Alt+Shift+ArrowUp and keeps focus on its header", async () =>
	{
		const {container} = await renderGroups();

		keyMove(
			"Beta",
			"ArrowUp",
			{
				altKey: true,
				shiftKey: true,
			},
		);

		await waitFor(() =>
		{
			expect(sections(container).map(([label]) => label)).toStrictEqual(["Beta", "Alpha", "Recents"]);
		});
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(groupToggle("Beta"));
		});
		expect(readSidebarSections().map((section) => section.id)).toStrictEqual([
			"pinned",
			"routines",
			"cg-b",
			"cg-a",
			"sessions",
		]);
	});

	it("moves a section down with Alt+Shift+ArrowDown", async () =>
	{
		const {container} = await renderGroups();

		keyMove(
			"Alpha",
			"ArrowDown",
			{
				altKey: true,
				shiftKey: true,
			},
		);

		await waitFor(() =>
		{
			expect(sections(container).map(([label]) => label)).toStrictEqual(["Beta", "Alpha", "Recents"]);
		});
	});

	it("leaves the order alone past either end, without both modifiers or from a header control", async () =>
	{
		const {container} = await renderGroups();
		// Upstream `XQ`: keys on the header's ⋯ (a `[data-row-action]`) never move the section.
		fireEvent.keyDown(
			screen.getByRole(
				"button",
				{
					name: "More options for Alpha",
				},
			),
			{
				key: "ArrowDown",
				altKey: true,
				shiftKey: true,
			},
		);

		keyMove(
			"Alpha",
			"ArrowUp",
			{
				altKey: true,
				shiftKey: true,
			},
		);
		keyMove(
			"Beta",
			"ArrowDown",
			{
				altKey: true,
				shiftKey: true,
			},
		);
		keyMove(
			"Beta",
			"ArrowUp",
			{
				altKey: true,
			},
		);
		keyMove(
			"Beta",
			"ArrowUp",
			{
				shiftKey: true,
			},
		);

		expect(
			{
				shown: sections(container).map(([label]) => label),
				stored: readSidebarSections().map((section) => section.id),
			},
		).toStrictEqual(
			{
				shown: ["Alpha", "Beta", "Recents"],
				stored: ["pinned", "routines", "cg-a", "cg-b", "sessions"],
			},
		);
	});
});
