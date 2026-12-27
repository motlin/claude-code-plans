// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {useContext, useEffect, useMemo, useRef, useState} from "react";
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";

import {useBackgroundTasksOpener} from "../src/components/background-tasks-opener-context";
import
{
	preloadBackgroundTasksPane,
	useRegisterBackgroundTasksPane,
} from "../src/components/panes/background-tasks-pane-entry";
import {consumeFilesFocus, subscribeFilesFocus} from "../src/components/panes/files-filter-focus";
import {PaneHeaderRow} from "../src/components/panes/pane-header-row";
import {type PaneHostApi, usePaneCloseGuard, usePaneHost} from "../src/components/panes/pane-host-context";
import {PanePagesContext, type PublishedPages, usePublishPages} from "../src/components/panes/pane-pages-context";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {RunningTasksControl} from "../src/components/running-tasks-control";
import {SettingsProvider} from "../src/components/settings-provider";
import {SessionPaneControls} from "../src/components/session-pane-controls";
import {SideChat} from "../src/components/side-chat";
import {preloadSideChatPanel} from "../src/components/side-chat-panel-module";
import {type SidePanelFacts, sidePanelItems} from "../src/components/side-panel-items";
import {SessionBackgroundTasksOpener} from "../src/components/subagent-opener";
import {TITLE_START_CLASS} from "../src/components/titlebar-classes";
import {ToastProvider} from "../src/components/toast";
import {sessionQueryKeys} from "../src/lib/api/sessions";
import {pushedTaskAgent} from "../src/lib/background-task-focus";
import type {BackgroundTaskGroups} from "../src/lib/background-tasks";
import
{
	changesTileId,
	defaultPaneLayout,
	type Direction,
	type LayoutNode,
	loadPaneLayout,
	loadSidePanelTabs,
	openPane,
	type PaneKind,
	savePaneLayout,
	saveSidePanelTabs,
} from "../src/lib/pane-layout";
import
{
	askSideChat,
	closeSideChat,
	getSideChat,
	openSideChat,
	openSideChatWithContext,
	resetSideChatStore,
	toggleSideChat,
} from "../src/lib/side-chat-store";
import
{
	closeRowTargets,
	closeTabs,
	dragOver,
	flattenStrip,
	orderStrip,
	overflowWindow,
	paneOfStripId,
	type PanePages,
	pickTab,
	showSidePanel,
	type SidePanelGroup,
	type SidePanelTabs,
	stepTarget,
	stripAt,
	tabMoves,
	tileTab,
	untileTab,
} from "../src/lib/side-panel-tabs";
import {PHONE_SCREENS_QUERY, PHONE_SHEET_QUERY} from "../src/lib/use-phone-sheet";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {installLocalStorage} from "./fake-storage";
import {hoverTooltip} from "./helpers/tooltip-hover";

class FakeObserver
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
	takeRecords()
	{
		return [];
	}
}

const unregisters: Array<() => void> = [];

function registerKinds(...kinds: PaneKind[]): void
{
	for (const kind of kinds)
	{
		unregisters.push(
			registerPane(
				kind,
				{
					title: kind,
					render: () => <p>{`${kind} pane body`}</p>,
				},
			),
		);
	}
}

/** Stands in for the Files pane: takes the focus request on mount, as the real one does. */
function FilterStandIn({requests}: {requests: Array<string | null>})
{
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() =>
	{
		requests.push(consumeFilesFocus());
		ref.current?.focus();
	}, [requests]);
	return <input ref={ref} aria-label="Filter files" />;
}

/** Stands in for a Files pane with unsaved edits: holds each close until its `proceed` is run. Hands out the pane host. */
function GuardStandIn({held, onHost}: {held: Array<() => void>; onHost: (host: PaneHostApi) => void})
{
	const ref = useRef(true);
	const host = usePaneHost();
	useEffect(() =>
	{
		onHost(host);
	}, [host, onHost]);
	usePaneCloseGuard("files", (proceed) =>
	{
		if (!ref.current) return false;
		held.push(() =>
		{
			ref.current = false;
			proceed();
		});
		return true;
	});
	return <p>files pane body</p>;
}

/** A Files stand-in whose draft is unsaved while `edits.unsaved`; `edits.held` collects what waits for Discard. */
function FileDraftStandIn({
	edits,
}: {
	edits:
	{
		unsaved: boolean;
		held: Array<() => void>;
	};
})
{
	usePaneCloseGuard("files", (proceed) =>
	{
		if (edits.unsaved) edits.held.push(proceed);
		return edits.unsaved;
	});
	return <input aria-label="File draft" />;
}

/** A pane with a draft of its own, which logs its mounts and whether it is in sight. */
function DraftStandIn({kind, log}: {kind: PaneKind; log: string[]})
{
	const shown = useContext(PanePagesContext)?.shown;
	useEffect(() =>
	{
		log.push("mount");
		return () =>
		{
			log.push("unmount");
		};
	}, [log]);
	useEffect(() =>
	{
		log.push(`shown ${shown}`);
	}, [log, shown]);
	return (
		<>
			<p>{`${kind} pane body`}</p>
			<input aria-label="Draft" />
		</>
	);
}

beforeEach(() =>
{
	installLocalStorage();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: 1200,
				height: 800,
			},
		),
	);
});

afterEach(() =>
{
	for (const unregister of unregisters.splice(0)) unregister();
	cleanup();
	document.getElementById("live-announcer")?.remove();
	// Not in jsdom; the drag case adds them.
	for (const api of ["animate", "setPointerCapture"]) Reflect.deleteProperty(HTMLElement.prototype, api);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("sidePanelItems", () =>
{
	const ALL_KINDS: ReadonlySet<PaneKind> = new Set<PaneKind>([
		"changes",
		"files",
		"terminal",
		"artifacts",
		"links",
		"background-tasks",
		"plan",
		"subagents",
		"session-details",
	]);

	function visible(
		registered: ReadonlySet<PaneKind>,
		facts: SidePanelFacts,
		open: readonly PaneKind[] = [],
	): Array<[PaneKind, number | null]>
	{
		return sidePanelItems(
			{
				registered,
				isOpen: (kind) => open.includes(kind),
				facts,
			},
		).map((item) => [item.kind, item.running ?? null]);
	}

	it("lists upstream's rows first, then the local panes, each only when registered and applicable or open", () =>
	{
		expect(
			{
				all: visible(
					ALL_KINDS,
					{
						artifactCount: 2,
						hasPlan: true,
						backgroundTasks:
						{
							total: 3,
							running: 1,
						},
						subagentCount: 4,
					},
				),
				bare: visible(ALL_KINDS, {}),
				keptOpen: visible(ALL_KINDS, {}, ["artifacts", "plan"]),
				unloadedPlan: visible(
					ALL_KINDS,
					{
						hasPlan: false,
						hasUnloadedHistory: true,
					},
				),
				idleTasks: visible(
					new Set<PaneKind>(["background-tasks"]),
					{
						backgroundTasks:
						{
							total: 2,
							running: 0,
						},
					},
				),
				unregistered: visible(
					new Set<PaneKind>(["links"]),
					{
						artifactCount: 2,
						subagentCount: 4,
					},
				),
			},
		).toStrictEqual(
			{
				all: [
					["changes", null],
					["files", null],
					["background-tasks", 1],
					["terminal", null],
					["artifacts", null],
					["links", null],
					["plan", null],
					["subagents", null],
					["session-details", null],
				],
				bare: [
					["changes", null],
					["files", null],
					["terminal", null],
					["links", null],
					["session-details", null],
				],
				keptOpen: [
					["changes", null],
					["files", null],
					["terminal", null],
					["artifacts", null],
					["links", null],
					["plan", null],
					["session-details", null],
				],
				unloadedPlan: [
					["changes", null],
					["files", null],
					["terminal", null],
					["links", null],
					["plan", null],
					["session-details", null],
				],
				idleTasks: [["background-tasks", null]],
				unregistered: [["links", null]],
			},
		);
	});
});

describe("side panel tabs", () =>
{
	it("shows an empty panel with no tab in its strip, and a pick fills it", () =>
	{
		const empty = showSidePanel(null);

		expect(
			{
				empty,
				picked: pickTab(empty, "files"),
			},
		).toStrictEqual(
			{
				empty:
				{
					tabs: [],
					order: [],
					active: "launcher",
					hidden: false,
					groups: [],
				},
				picked:
				{
					tabs: ["files"],
					order: [],
					active: "files",
					hidden: false,
					groups: [],
				},
			},
		);
	});

	it("puts a paged pane's pages in its place, after its own tab while no page is active", () =>
	{
		const tabs = [
			{
				id: "/r/a.ts",
				label: "a.ts",
			},
			{
				id: "/r/b.ts",
				label: "b.ts",
			},
		];
		const flatten = (pages: Omit<PanePages, "tabs"> & Partial<PanePages>) =>
			flattenStrip(
				["files", "changes", "launcher"],
				[],
				{
					files:
					{
						tabs,
						...pages,
					},
				},
			);

		expect(
			{
				pageActive: flatten(
					{
						activeId: "/r/a.ts",
						showPaneTab: false,
					},
				),
				noPageActive: flatten(
					{
						activeId: null,
						showPaneTab: false,
					},
				),
				paneTabShown: flatten(
					{
						activeId: "/r/a.ts",
						showPaneTab: true,
					},
				),
				noPages: flatten(
					{
						tabs: [],
						activeId: null,
						showPaneTab: false,
					},
				),
				unregistered: flattenStrip(["files", "changes"], [], {}),
				// A stored order lays pages among other panes' tabs, in their own pane's order; a page it misses follows
				// that pane's last one, and a pane it misses goes last.
				ordered: flattenStrip(
					["files", "changes", "links"],
					["file:/r/b.ts", "changes", "file:/r/a.ts", "files"],
					{
						files:
						{
							tabs: [
								...tabs,
								{
									id: "/r/c.ts",
									label: "c.ts",
								},
							],
							activeId: "/r/a.ts",
							showPaneTab: false,
						},
					},
				),
				// The pane's own tab leaves its place to the file opened from it.
				paneTabUsedUp: flattenStrip(
					["files", "changes"],
					["file:/r/a.ts", "changes", "files"],
					{
						files:
						{
							tabs: [
								...tabs.slice(0, 1),
								{
									id: "/r/c.ts",
									label: "c.ts",
								},
							],
							activeId: "/r/c.ts",
							showPaneTab: false,
						},
					},
				),
				terminalPage: paneOfStripId("term:3"),
				sideChatPage: paneOfStripId("chat:side-chat:abc"),
				paneTab: paneOfStripId("changes"),
			},
		).toStrictEqual(
			{
				pageActive: ["file:/r/a.ts", "file:/r/b.ts", "changes", "launcher"],
				noPageActive: ["files", "file:/r/a.ts", "file:/r/b.ts", "changes", "launcher"],
				paneTabShown: ["files", "file:/r/a.ts", "file:/r/b.ts", "changes", "launcher"],
				noPages: ["files", "changes", "launcher"],
				unregistered: ["files", "changes"],
				ordered: ["file:/r/a.ts", "changes", "file:/r/b.ts", "file:/r/c.ts", "links"],
				paneTabUsedUp: ["file:/r/a.ts", "changes", "file:/r/c.ts"],
				terminalPage:
				{
					pane: "terminal",
					page: "3",
				},
				sideChatPage:
				{
					pane: "side-chat",
					page: "side-chat:abc",
				},
				paneTab:
				{
					pane: "changes",
					page: null,
				},
			},
		);
	});

	it("closes and steps tabs the way the tab menu's rows do", () =>
	{
		const side =
		{
			tabs: ["files", "changes", "terminal"] as PaneKind[],
			order: ["file:a", "changes", "file:b", "files", "terminal"],
			active: "terminal" as PaneKind,
			hidden: false,
			groups: [],
		};
		const boxes = ["a", "b", "c"].map((id, index) => (
		{
			id,
			left: index * 104,
			width: 100,
		}));
		const strip = ["term:claude", "files", "changes", "links"];
		const closable = (id: string) => id !== "term:claude";
		const free =
		{
			hidden: [],
			fixed: (id: string) => id === "term:claude",
		};

		expect(
			{
				others: closeRowTargets(strip, "others", "files", closable),
				toRight: closeRowTargets(strip, "toRight", "files", closable),
				toRightOfLast: closeRowTargets(strip, "toRight", "links", closable),
				all: closeRowTargets(strip, "all", "files", closable),
				allOfOneClosable: closeRowTargets(["term:claude", "files"], "all", "files", closable),
				othersClosed: closeTabs(side, ["files", "terminal"], "changes"),
				shownStays: closeTabs(side, ["files"], "terminal"),
				frontGone: closeTabs(side, ["terminal"], "terminal"),
				allClosed: closeTabs(side, ["files", "changes", "terminal"], "files"),
				moved: orderStrip(side, ["changes", "file:b", "terminal", "file:a"]),
				// A pane that publishes no pages now keeps the places its pages had.
				movedUnpublished: orderStrip(side, ["terminal", "files", "changes"]).order,
				dragged: [30, 70, 500, -20].map((left) => dragOver(boxes, "a", left, 4, "a")),
				// A tab already passed gives way later than one not passed yet.
				draggedBack: dragOver(boxes, "a", 50, 4, "b"),
				steps: strip.map((id) => [stepTarget(strip, id, -1, free), stepTarget(strip, id, 1, free)]),
				intoOverflow: stepTarget(
					strip,
					"changes",
					1,
					{
						...free,
						hidden: ["links"],
					},
				),
			},
		).toStrictEqual(
			{
				others: ["changes", "links"],
				toRight: ["changes", "links"],
				toRightOfLast: [],
				all: ["files", "changes", "links"],
				// Close tab already covers a lone closable tab.
				allOfOneClosable: [],
				othersClosed:
				{
					tabs: ["changes"],
					order: ["changes"],
					active: "changes",
					hidden: false,
					groups: [],
				},
				shownStays:
				{
					tabs: ["changes", "terminal"],
					order: ["changes", "terminal"],
					active: "terminal",
					hidden: false,
					groups: [],
				},
				frontGone:
				{
					tabs: ["files", "changes"],
					order: ["file:a", "changes", "file:b", "files"],
					active: "changes",
					hidden: false,
					groups: [],
				},
				allClosed: null,
				moved:
				{
					tabs: ["changes", "files", "terminal"],
					order: ["changes", "file:b", "terminal", "file:a", "files"],
					active: "terminal",
					hidden: false,
					groups: [],
				},
				movedUnpublished: ["terminal", "file:a", "file:b", "files", "changes"],
				dragged: [
					{
						left: 30,
						over: "a",
						shifts: [0, 0, 0],
					},
					{
						left: 70,
						over: "b",
						shifts: [0, -104, 0],
					},
					{
						left: 208,
						over: "c",
						shifts: [0, -104, -104],
					},
					{
						left: 0,
						over: "a",
						shifts: [0, 0, 0],
					},
				],
				draggedBack:
				{
					left: 50,
					over: "b",
					shifts: [0, -104, 0],
				},
				steps: [
					[undefined, undefined],
					[undefined, 2],
					[1, 3],
					[2, undefined],
				],
				intoOverflow: undefined,
			},
		);
	});
});

describe("side panel tab groups", () =>
{
	it("tears a tab out into its own group, joins it back, and lets the first group take over an emptied main one", () =>
	{
		const side: SidePanelTabs =
		{
			tabs: ["files", "changes", "terminal"],
			order: [],
			active: "terminal",
			hidden: false,
			groups: [],
		};
		const torn = tileTab(side, "terminal");
		const joined = untileTab(torn, "files", "terminal");
		const tiles = (direction: Direction, ...children: Array<PaneKind | "chat" | LayoutNode>): LayoutNode => (
		{
			kind: "stack",
			direction,
			flex: 1,
			children: children.map((child) =>
				typeof child === "string"
					?
						{
							kind: "tile",
							tileId: child,
							flex: 1,
						}
					: child,
			),
		});
		const movesOf = (
			tab: PaneKind,
			main: PaneKind[],
			own: PaneKind[],
			root: LayoutNode,
			expanded: PaneKind | null = null,
		) =>
		{
			if (root.kind !== "stack") throw new Error("the root is a stack");
			return tabMoves(
				own.reduce<SidePanelTabs>(
					tileTab,
					{
						...side,
						tabs: [...main, ...own],
					},
				),
				{
					...defaultPaneLayout(),
					root,
					expanded,
				},
				tab,
			);
		};
		const strips = ["", "terminal"].map((at, index) => (
		{
			at,
			left: index * 101,
			right: index * 101 + 100,
			top: 0,
			bottom: 28,
		}));

		expect(
			{
				torn,
				tornAgain: tileTab(torn, "terminal"),
				back: untileTab(torn, "terminal"),
				joined,
				// The tab that named the group's tile leaves, so the tile takes the next front's name.
				renamed: closeTabs(joined, ["terminal"], "terminal")?.groups,
				promoted: closeTabs(torn, ["files", "changes"], "changes"),
				allClosed: closeTabs(torn, ["files", "changes", "terminal"], "changes"),
				picked: pickTab(torn, "links", "terminal").groups,
				// A move in one strip keeps the other group's stored order.
				ordered: orderStrip(
					{
						...torn,
						order: ["term:1", "terminal"],
					},
					["changes", "files"],
				),
				hits: [
					[50, 35, null] as const,
					// The strip the drag is over already keeps it 12px further.
					[50, 35, ""] as const,
					[150, 10, null] as const,
				].map(([x, y, held]) =>
					stripAt(
						strips,
						{
							x,
							y,
						},
						held,
					),
				),
				moves:
				{
					alone: movesOf("files", ["files"], [], tiles("row", "chat", "launcher")),
					aloneExpanded: movesOf("files", ["files"], [], tiles("row", "chat", "launcher"), "launcher"),
					aloneBelowChat: movesOf("files", ["files"], [], tiles("column", "chat", "launcher")),
					shared: movesOf("files", ["changes", "files"], [], tiles("row", "chat", "launcher")),
					below: movesOf(
						"changes",
						["files"],
						["changes"],
						tiles("row", "chat", tiles("column", "launcher", "changes")),
					),
					lastInMain: movesOf(
						"files",
						["files"],
						["changes"],
						tiles("row", "chat", tiles("column", "launcher", "changes")),
					),
					aloneUnderAnotherPane: movesOf(
						"files",
						["files"],
						[],
						tiles("row", "chat", tiles("column", "links", "launcher")),
					),
					atRightEdge: movesOf(
						"changes",
						["files"],
						["changes"],
						tiles("row", "chat", "launcher", "changes"),
					),
				},
			},
		).toStrictEqual(
			{
				torn:
				{
					tabs: ["files", "changes"],
					order: [],
					active: "changes",
					hidden: false,
					groups: [
						{
							tile: "terminal",
							front: "terminal",
							tabs: ["terminal"],
						},
					],
				},
				tornAgain: torn,
				back: side,
				joined:
				{
					tabs: ["changes"],
					order: [],
					active: "changes",
					hidden: false,
					groups: [
						{
							tile: "terminal",
							front: "files",
							tabs: ["terminal", "files"],
						},
					],
				},
				renamed: [
					{
						tile: "files",
						front: "files",
						tabs: ["files"],
					},
				],
				promoted:
				{
					tabs: ["terminal"],
					order: [],
					active: "terminal",
					hidden: false,
					groups: [],
				},
				allClosed: null,
				picked: [
					{
						tile: "terminal",
						front: "links",
						tabs: ["terminal", "links"],
					},
				],
				ordered:
				{
					...torn,
					tabs: ["changes", "files"],
					order: ["changes", "files", "term:1", "terminal"],
				},
				hits: [null, "", "terminal"],
				moves:
				{
					alone: ["left", "top", "bottom"],
					aloneExpanded: ["left", "right", "top", "bottom"],
					aloneBelowChat: ["left", "right", "top", "panel"],
					shared: ["left", "right", "top", "bottom", "below"],
					below: ["left", "right", "top", "bottom", "panel"],
					lastInMain: ["left", "right", "top", "bottom"],
					// Where the panel opens beside a pane with a tile of its own.
					aloneUnderAnotherPane: ["left", "right", "top", "bottom"],
					atRightEdge: ["left", "top", "bottom", "below", "panel"],
				},
			},
		);
	});
});

describe("overflowWindow", () =>
{
	const spans = [
		{
			id: "links",
			start: 4,
			end: 124,
			own: 0,
		},
		{
			id: "terminal",
			start: 128,
			end: 248,
			own: 0,
		},
		{
			id: "files",
			start: 252,
			end: 372,
			own: 0,
		},
	] as const;
	const at = (active: PaneKind, width: number, more: Partial<Parameters<typeof overflowWindow>[0]> = {}) =>
		overflowWindow(
			{
				spans,
				active,
				width,
				overflowRoom: 0,
				scrolled: 0,
				...more,
			},
		);

	it("hides the tabs outside the strip, scrolls tab by tab to keep the shown one in view, and shares the spare width among the tabs left", () =>
	{
		expect(
			{
				fits: at("links", 400),
				fitsWithoutTheMoreButton: at(
					"links",
					260,
					{
						overflowRoom: 120,
					},
				),
				first: at("links", 260),
				last: at("files", 260),
				keepsTheScroll: at(
					"terminal",
					260,
					{
						scrolled: 128,
					},
				),
				narrowerThanShown: at("terminal", 100),
				stretchedBeforeTheWindow: at(
					"files",
					260,
					{
						spans: spans.map((span) =>
							span.id === "files"
								? span
								:
									{
										...span,
										own: 6,
									},
						),
					},
				),
				empty: overflowWindow(
					{
						spans: [],
						active: "launcher",
						width: 100,
						overflowRoom: 0,
						scrolled: 0,
					},
				),
			},
		).toStrictEqual(
			{
				fits:
				{
					scroll: 0,
					hidden: [],
					stretch: new Map(),
				},
				fitsWithoutTheMoreButton:
				{
					scroll: 0,
					hidden: [],
					stretch: new Map(),
				},
				first:
				{
					scroll: 0,
					hidden: ["files"],
					stretch: new Map([
						["links", 6],
						["terminal", 6],
					]),
				},
				last:
				{
					scroll: 128,
					hidden: ["links"],
					stretch: new Map([
						["terminal", 8],
						["files", 8],
					]),
				},
				keepsTheScroll:
				{
					scroll: 128,
					hidden: ["links"],
					stretch: new Map([
						["terminal", 8],
						["files", 8],
					]),
				},
				narrowerThanShown:
				{
					scroll: 148,
					hidden: ["links", "files"],
					stretch: new Map(),
				},
				stretchedBeforeTheWindow:
				{
					scroll: 134,
					hidden: ["links"],
					stretch: new Map([
						["terminal", 8],
						["files", 8],
					]),
				},
				empty:
				{
					scroll: 0,
					hidden: [],
					stretch: new Map(),
				},
			},
		);
	});
});

/** Opens a pane as its own tile, the way an in-transcript opener does. */
function OpenAsTile({kind}: {kind: PaneKind})
{
	const host = usePaneHost();
	return (
		<button
			type="button"
			onClick={() =>
			{
				host.openPane(kind);
			}}
		>
			{`Open ${kind} tile`}
		</button>
	);
}

/** Toggles a pane the way its shortcut (⇧⌘F, ⌃`) and the palette's toggle do. */
function TogglePane({kind}: {kind: PaneKind})
{
	const host = usePaneHost();
	return (
		<button
			type="button"
			onClick={() =>
			{
				host.togglePane(kind);
			}}
		>
			{`Toggle ${kind}`}
		</button>
	);
}

const NO_TASKS: BackgroundTaskGroups =
{
	running: [],
	finished: [],
};
const NO_PROMPTS: ReadonlyMap<string, string> = new Map();

/** Registers the real Background tasks pane, and opens it at an agent's transcript as a transcript row does. */
function AgentOpener()
{
	useRegisterBackgroundTasksPane("side-panel", NO_TASKS, [], NO_PROMPTS, null);
	const opener = useBackgroundTasksOpener();
	return (
		<button
			type="button"
			onClick={() =>
			{
				opener?.open(
					{
						agent:
						{
							id: "a1",
							description: "Review the fabricated diff",
						},
					},
				);
			}}
		>
			Open agent
		</button>
	);
}

function renderControls(
	facts: SidePanelFacts = {},
	actions:
	{
		onOpenSideChat?: () => void;
		onExpandChat?: () => void;
	} = {},
)
{
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<SettingsProvider>
				<TileHost sessionId="side-panel">
					<SessionPaneControls facts={facts} {...actions} />
					<OpenAsTile kind="links" />
					<TogglePane kind="links" />
					<TogglePane kind="terminal" />
					<TogglePane kind="changes" />
				</TileHost>
			</SettingsProvider>
		</QueryClientProvider>,
	);
}

/** The side panel strip's tabs, each with whether it is the shown one. */
function stripTabs(): Array<[string, boolean]>
{
	return screen
		.queryAllByRole("tab")
		.map((tab): [string, boolean] => [tab.textContent, tab.getAttribute("aria-selected") === "true"]);
}

const CLOSABLE_TAB_CLASS =
	"flex grow h-[var(--cds-h-control)] min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--upstream-radius)] ps-2.25 text-body text-secondary outline-none group-hover/tab:bg-fill-ghost-hover aria-selected:bg-fill-ghost-hover aria-selected:text-primary pe-7.25 ";

/** Upstream's `view-tab-close`, a plain button and not a cds Button, laid over the end of its tab. */
const TAB_CLOSE_CLASS =
	"absolute end-1.25 top-1/2 grid size-5.5 -translate-y-1/2 cursor-pointer place-items-center rounded-[calc(var(--upstream-radius)-2px)] text-primary before:absolute before:-inset-px hover:bg-fill-ghost-selected focus-visible:shadow-focus focus-visible:outline-hidden touch:before:-inset-1.25";

/** An unselected tab's X, unseen until its box sets `--vtb-x`; on touch it stays unseen and takes no press. */
const FADED_TAB_CLOSE_CLASS = `${TAB_CLOSE_CLASS} opacity-[var(--vtb-x,0)] focus:opacity-100 touch:not-focus:pointer-events-none touch:not-focus:opacity-0`;

/** The box shows its X while hovered or while its tab has keyboard focus. */
const TAB_BOX_CLASS =
	"group/tab relative flex min-w-0 shrink-0 items-center rounded-[var(--upstream-radius)] data-dragging:z-[1] data-dragging:shadow-sm hover:[--vtb-x:1] has-[:focus-visible]:[--vtb-x:1] has-[:focus-visible]:shadow-focus ";

/** Each tab's box and X classes, by the tab's id. */
function stripFade(): unknown
{
	return [...screen.getByRole("tablist").children].map((box) => [
		box.getAttribute("data-vtb-id"),
		box.className,
		box.querySelector("button")?.className,
	]);
}

/** The strip's ARIA shape: the tablist's children, each tab's focus stop and set position, and each X beside its tab. */
function stripStructure(): unknown
{
	const tablist = screen.getByRole("tablist");
	return [...tablist.children].map((box) =>
	{
		const tab = box.querySelector("[role=tab]");
		const close = box.querySelector("button");
		return {
			box: [box.getAttribute("role"), box.getAttribute("data-vtb-id"), box.classList.contains("relative")],
			tabClass: tab?.className,
			labelClass: tab?.querySelector("[data-vtb-label]")?.className,
			closeIsLastInBox: close === box.lastElementChild,
			tab: [
				tab?.getAttribute("tabindex"),
				tab?.getAttribute("aria-posinset"),
				tab?.getAttribute("aria-setsize"),
				document.getElementById(tab?.getAttribute("aria-describedby") ?? "")?.textContent,
			],
			close: [
				close?.getAttribute("aria-label"),
				close?.getAttribute("aria-hidden"),
				close?.getAttribute("tabindex"),
				close?.className,
				close?.querySelector("svg")?.style.fontSize,
			],
		};
	});
}

/** Upstream's frame wrapper around the strip, and the tab bar holding the tablist inside it. */
function stripFrame(): unknown
{
	const bar = screen.getByRole("tablist").parentElement;
	const frame = bar?.parentElement;
	return {
		className: frame?.className,
		strip: frame?.getAttribute("data-side-panel-strip"),
		children: [...(frame?.children ?? [])].map((child) => child.hasAttribute("data-view-tab-bar")),
	};
}

function addButton(): HTMLElement | undefined
{
	return screen.queryAllByRole("button").find((button) => button.getAttribute("aria-haspopup") === "menu");
}

/** The tip over the disabled-reason wrapper around the + button, which takes the pointer the disabled button lets through. */
function addReason(): string | null
{
	const wrapper = addButton()?.closest("[data-cds-disabled-reason-wrapper]");
	if (wrapper === null || wrapper === undefined) return null;
	const reason = hoverTooltip(wrapper)?.textContent ?? null;
	fireEvent.pointerLeave(wrapper);
	return reason;
}

function announced(): string
{
	return document.getElementById("live-announcer")?.textContent ?? "";
}

function sidePanelToggle(): HTMLElement
{
	return screen.getByRole(
		"button",
		{
			name: "Side panel",
		},
	);
}

async function settle()
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

async function nextFrame()
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			requestAnimationFrame(resolve);
		});
	});
}

/** Focuses a button in the chat, or the named element, and presses ⌘\ there. */
async function pressClosePane(
	from: HTMLElement = screen.getByRole(
		"button",
		{
			name: "Toggle terminal",
		},
	),
)
{
	act(() =>
	{
		from.focus();
	});
	fireEvent.keyDown(
		from,
		{
			key: "\\",
			code: "Backslash",
			metaKey: true,
		},
	);
	await settle();
}

function launcherRows(): Array<[string, string | null]>
{
	const lists = screen.queryAllByRole("list");
	return lists.flatMap((list) =>
		within(list)
			.getAllByRole("button")
			.map((row): [string, string | null] => [
				row.querySelector(".truncate")?.textContent ?? "",
				row.querySelector(".tabular-nums")?.textContent ?? null,
			]),
	);
}

/** The empty panel's body: each wrapper's classes down to the column, then the column's groups and separators. */
function launcherBody(): unknown
{
	const body = document.querySelector("[data-pane-body]");
	const wrapper = body?.firstElementChild;
	const grid = wrapper?.firstElementChild;
	const column = grid?.firstElementChild;
	return {
		role: body?.getAttribute("role") ?? null,
		wrappers: [wrapper, grid, column].map((element) => element?.className),
		groups: [...(column?.children ?? [])].map((group) => [
			group.getAttribute("role"),
			group.getAttribute("aria-label"),
			group.getAttribute("data-cds"),
		]),
	};
}

const ROW_BUTTON_CLASSES = ["col-start-1", "row-start-1", "w-full", "justify-start", "text-start"];
const HINT_RESERVE_CLASSES = ["invisible", "shrink-0", "touch:hidden"];
const HINT_OVERLAY_CLASSES = [
	"pointer-events-none",
	"col-start-1",
	"row-start-1",
	"me-2.5",
	"justify-self-end",
	"touch:hidden",
];

/** Which of `wanted` the element carries, in `wanted`'s order. */
function carried(element: Element | null | undefined, wanted: readonly string[]): string[]
{
	return wanted.filter((name) => element?.classList.contains(name));
}

/** A pane list row's grid, its cds Button and its label, and where its shortcut's reserve and overlay sit. */
function launcherRowShape(label: string): unknown
{
	const item = screen.getAllByRole("listitem").find((row) => row.querySelector(".truncate")?.textContent === label);
	const button = item?.querySelector("button");
	return {
		item: item?.className,
		button: [
			button?.getAttribute("data-cds"),
			button?.getAttribute("data-size"),
			button?.hasAttribute("data-cds-ghost"),
		],
		buttonClasses: carried(button, ROW_BUTTON_CLASSES),
		label: item?.querySelector(".truncate > *")?.className,
		hints: [...(item?.querySelectorAll("[data-cds=Shortcut]") ?? [])].map((hint) =>
			button?.contains(hint) === true
				? ["reserve", hint.getAttribute("aria-hidden"), carried(hint, HINT_RESERVE_CLASSES)]
				: ["overlay", hint.getAttribute("aria-hidden"), carried(hint, HINT_OVERLAY_CLASSES)],
		),
	};
}

function regions(): string[]
{
	return screen.queryAllByRole("region").map((region) => region.getAttribute("aria-label") ?? "");
}

function pick(label: string): void
{
	const row = launcherRows().findIndex(([name]) => name === label);
	const buttons = screen.getAllByRole("list").flatMap((list) => within(list).getAllByRole("button"));
	const target = buttons[row];
	if (target === undefined) throw new Error(`no launcher row ${label}`);
	fireEvent.click(target);
}

describe("SessionPaneControls", () =>
{
	it("opens the side panel on its pane list with an empty strip and closes it again from the toggle", async () =>
	{
		registerKinds("changes", "files", "links", "background-tasks");
		renderControls(
			{
				backgroundTasks:
				{
					total: 2,
					running: 2,
				},
			},
		);
		const closed =
		{
			buttons: screen.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
			expanded: sidePanelToggle().getAttribute("aria-expanded"),
		};
		const announcedBefore = announced();
		fireEvent.click(sidePanelToggle());
		await settle();
		await nextFrame();
		const toggle = sidePanelToggle();
		const headerButtons = [...(toggle.closest("[role=toolbar]")?.querySelectorAll("button") ?? [])];
		const open =
		{
			expanded: toggle.getAttribute("aria-expanded"),
			shuts: toggle.hasAttribute("data-shuts-side-panel"),
			// Upstream moves the toggle out of the session trail into the panel's own titlebar, at its far end.
			inPane: toggle.closest("[data-pane-root]")?.getAttribute("data-pane-kind") ?? null,
			lastInPaneHeader: headerButtons.at(-1) === toggle,
			focused: document.activeElement === toggle,
			regions: regions(),
			tabs: stripTabs(),
			frame: stripFrame(),
			structure: stripStructure(),
			add: addButton()?.getAttribute("aria-label") ?? null,
			body: launcherBody(),
			rows: launcherRows(),
			withShortcut: launcherRowShape("Files"),
			withStatus: launcherRowShape("Background tasks"),
			announced: announced(),
		};
		// The blank strip row opens the + button's own menu at the pointer; its controls and selected text keep the browser's.
		const add = newTabButton();
		if (add === null) throw new Error("no + button");
		vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement)
		{
			if (this === add) return new DOMRect(500, 8, 28, 28);
			return this.closest("[data-side-offset]") === null
				? new DOMRect(0, 0, 1200, 800)
				: new DOMRect(0, 0, 180, 105);
		});
		// The window the menu has to fit in, which jsdom leaves at 0 by 0.
		vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1200);
		vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
		const blankRow = () => document.querySelector("[data-view-tab-bar]");
		const headerRow = toggle.closest("[data-pane-corner-row]");
		if (headerRow === null) throw new Error("no header row");
		const onToggle = await rightClick(toggle);
		const onMoveHandle = await rightClick(headerRow.querySelector(".tiles-drag-handle"));
		window.getSelection()?.selectAllChildren(headerRow);
		const onSelectedText = await rightClick(blankRow(), 300, 20);
		window.getSelection()?.removeAllRanges();
		// A real press on the blank row takes focus off the toggle first.
		act(() =>
		{
			toggle.blur();
		});
		const onBlankRow = await rightClick(blankRow(), 300, 20);
		const elsewhere = await rightClick(blankRow(), 340, 24);
		const insideMenu = !fireEvent.contextMenu(screen.getByRole("menu"));
		await closeMenu();
		const dismissed =
		{
			menu: newTabMenu(),
			focused: document.activeElement === add,
		};
		fireEvent.click(add);
		await settle();
		const byClick = newTabMenu();
		await closeMenu();
		await rightClick(blankRow(), 300, 20);
		await closeMenu();
		const onAdd = await rightClick(add, 510, 20);
		await closeMenu();
		fireEvent.click(sidePanelToggle());
		await settle();

		const browserMenu =
		{
			prevented: false,
			menu: null,
		};
		const menuAt = (at: string) => (
		{
			labels: ["New tab"],
			rows: ["Changes⌃Control⇧ShiftD", "Files⇧Shift⌘CommandF", "Background tasks", "Links"],
			at,
			sideOffset: "6",
			expanded: "true",
		});
		expect(
			{
				closed,
				announcedBefore,
				open,
				rightClicks:
				{
					onToggle,
					onMoveHandle,
					onSelectedText,
					onBlankRow,
					elsewhere,
					insideMenu,
					dismissed,
					byClick,
					onAdd,
				},
				reclosed:
				{
					expanded: sidePanelToggle().getAttribute("aria-expanded"),
					regions: regions(),
					announced: announced(),
				},
			},
		).toStrictEqual(
			{
				closed:
				{
					buttons: ["Side panel", null, null, null, null],
					expanded: "false",
				},
				announcedBefore: "",
				open:
				{
					expanded: "true",
					shuts: true,
					inPane: "launcher",
					lastInPaneHeader: true,
					focused: true,
					regions: ["Side panel"],
					tabs: [],
					frame:
					{
						className: "z-[1] flex items-center flex-1 min-w-0 -my-0.5",
						strip: "",
						children: [true],
					},
					structure: [],
					add: "New tab",
					body:
					{
						role: null,
						wrappers: [
							"flex h-full flex-col",
							"grid h-full grid-cols-1 place-items-center overflow-auto p-6",
							"flex w-70 max-w-full flex-col gap-1",
						],
						groups: [["list", "Open in the side panel", null]],
					},
					rows: [
						["Changes", null],
						["Files", null],
						["Background tasks", "2 running"],
						["Links", null],
					],
					withShortcut:
					{
						item: "grid min-w-0 grid-cols-1 items-center",
						button: ["Button", "lg", true],
						buttonClasses: ROW_BUTTON_CLASSES,
						label: "font-normal",
						hints: [
							["reserve", "true", HINT_RESERVE_CLASSES],
							["overlay", "true", HINT_OVERLAY_CLASSES],
						],
					},
					withStatus:
					{
						item: "grid min-w-0 grid-cols-1 items-center",
						button: ["Button", "lg", true],
						buttonClasses: ROW_BUTTON_CLASSES,
						label: "font-normal",
						hints: [],
					},
					announced: "Side panel shown",
				},
				rightClicks:
				{
					onToggle: browserMenu,
					onMoveHandle: browserMenu,
					onSelectedText: browserMenu,
					onBlankRow:
					{
						prevented: true,
						menu: menuAt("translate(300px, 26px)"),
					},
					elsewhere:
					{
						prevented: true,
						menu: menuAt("translate(340px, 30px)"),
					},
					insideMenu: true,
					dismissed:
					{
						menu: null,
						focused: true,
					},
					byClick: menuAt("translate(500px, 42px)"),
					onAdd:
					{
						prevented: true,
						menu: menuAt("translate(500px, 42px)"),
					},
				},
				reclosed:
				{
					expanded: "false",
					regions: [],
					announced: "Side panel hidden",
				},
			},
		);
	});

	it("starts the strip past the Show sidebar button on a phone, but neither a header under the strip nor the strip beside a desktop chat", async () =>
	{
		unregisters.push(
			registerPane(
				"links",
				{
					title: "links",
					header: "custom",
					render: () => <PaneHeaderRow label="links" title="links" actions={null} moveHandle={null} />,
				},
			),
		);
		const insets = async (width: number) =>
		{
			vi.stubGlobal(
				"matchMedia",
				vi.fn((query: string) => (
				{
					matches:
						(query === PHONE_SHEET_QUERY && width < 640) || (query === PHONE_SCREENS_QUERY && width < 600),
					media: query,
					addEventListener: () => undefined,
					removeEventListener: () => undefined,
				})),
			);
			renderControls();
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Toggle links",
					},
				),
			);
			await settle();
			const rows = [...document.querySelectorAll("[data-pane-corner-row]")].map((row) => [
				row.closest("[data-pane-kind]")?.getAttribute("data-pane-kind"),
				row.classList.contains(TITLE_START_CLASS),
			]);
			cleanup();
			localStorage.clear();
			return rows;
		};

		expect(
			{
				phone: await insets(390),
				desktop: await insets(1200),
			},
		).toStrictEqual(
			{
				phone: [
					["launcher", true],
					["links", false],
				],
				desktop: [
					["launcher", false],
					["links", false],
				],
			},
		);
	});

	it("fills the empty panel with the picked pane, keeps the tabs and their mounted panes while the toggle hides the panel, and closes it with its last tab", async () =>
	{
		registerKinds("links");
		const log: string[] = [];
		unregisters.push(
			registerPane(
				"terminal",
				{
					title: "terminal",
					publishesPages: true,
					render: () => <DraftStandIn kind="terminal" log={log} />,
				},
			),
		);
		renderControls();
		fireEvent.click(sidePanelToggle());
		await settle();
		pick("Links");
		await settle();
		const picked =
		{
			expanded: sidePanelToggle().getAttribute("aria-expanded"),
			toggle: cdsButtonAnatomy(sidePanelToggle()),
			regions: regions(),
			tabs: stripTabs(),
			body: screen.queryByText("links pane body") !== null,
			filesFocus: consumeFilesFocus(),
		};
		fireEvent.click(sidePanelToggle());
		await settle();
		const hidden =
		{
			expanded: sidePanelToggle().getAttribute("aria-expanded"),
			regions: regions(),
		};
		// The hidden panel's tabs outlast a reload too.
		cleanup();
		renderControls();
		await settle();
		fireEvent.click(sidePanelToggle());
		await settle();
		const reshown =
		{
			tabs: stripTabs(),
			structure: stripStructure(),
		};
		const add = addButton();
		if (add === undefined) throw new Error("no + button");
		fireEvent.click(add);
		await settle();
		const menu = screen.getAllByRole("menuitem").map((item) => item.textContent);
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Terminal",
				},
			),
		);
		await settle();
		const added =
		{
			tabs: stripTabs(),
			fade: stripFade(),
			add: addButton()?.getAttribute("aria-label") ?? null,
			addDisabled: addButton()?.hasAttribute("disabled") ?? null,
			addReason: addReason(),
			blankRowMenu: await rightClick(document.querySelector("[data-view-tab-bar]")),
			body: screen.queryByText("terminal pane body") !== null,
		};
		// The toggle keeps the panes mounted, out of sight, but a panel hidden before a reload mounts none until it shows.
		const queryDraft = () =>
			screen.queryByRole<HTMLInputElement>(
				"textbox",
				{
					name: "Draft",
				},
			);
		const draft = queryDraft();
		if (draft === null) throw new Error("no draft");
		draft.value = "unsaved";
		draft.focus();
		const toggleLogged = async () =>
		{
			fireEvent.click(sidePanelToggle());
			await settle();
			await nextFrame();
			return {
				log: log.splice(0),
				regions: regions(),
				draft: queryDraft()?.value,
				same: queryDraft() === draft,
			};
		};
		const mounted = log.splice(0);
		const hiddenDraft = await toggleLogged();
		const focusWhileHidden = document.activeElement?.closest("[data-tile-slot]")?.getAttribute("data-tile-slot");
		const reshownDraft = await toggleLogged();
		await toggleLogged();
		cleanup();
		log.splice(0);
		renderControls();
		await settle();
		const reloadedHidden = log.splice(0);
		const shownAfterReload = await toggleLogged();
		// A reload restores the panel with its tabs, as upstream's `sidePanelBySession` does.
		cleanup();
		renderControls();
		await settle();
		log.splice(0);
		const reloaded =
		{
			tabs: stripTabs(),
			body: screen.queryByText("terminal pane body") !== null,
		};
		fireEvent.keyDown(
			screen.getByRole(
				"tab",
				{
					name: "terminal",
				},
			),
			{
				key: "Delete",
			},
		);
		await settle();
		await nextFrame();
		const afterClose =
		{
			tabs: stripTabs(),
			focused: document.activeElement?.textContent,
			log: log.splice(0),
		};
		// The X stays clickable though it is out of the accessibility tree.
		fireEvent.click(screen.getByLabelText("Close links"));
		await settle();
		cleanup();
		renderControls();
		await settle();
		const closedLast =
		{
			expanded: sidePanelToggle().getAttribute("aria-expanded"),
			regions: regions(),
		};

		// ⌘\ in the chat closes the shown tab, then the panel with its last one, and a panel that is empty.
		fireEvent.click(sidePanelToggle());
		await settle();
		pick("Links");
		await settle();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Toggle terminal",
				},
			),
		);
		await settle();
		const byShortcut: unknown[] = [stripTabs()];
		await pressClosePane();
		byShortcut.push([stripTabs(), announced()]);
		await pressClosePane();
		byShortcut.push([regions(), announced()]);
		fireEvent.click(sidePanelToggle());
		await settle();
		byShortcut.push(regions());
		await pressClosePane();
		byShortcut.push(regions());

		// Files asks for its list and keeps the focus it takes, from the pane list and from the + menu.
		const requests: Array<string | null> = [];
		unregisters.push(
			registerPane(
				"files",
				{
					title: "files",
					render: () => <FilterStandIn requests={requests} />,
				},
			),
		);
		const focusedLabel = () => document.activeElement?.getAttribute("aria-label");
		cleanup();
		renderControls();
		fireEvent.click(sidePanelToggle());
		await settle();
		pick("Files");
		await settle();
		await nextFrame();
		const focusedFromList = focusedLabel();
		fireEvent.click(screen.getByLabelText("Close files"));
		await settle();
		fireEvent.click(sidePanelToggle());
		await settle();
		pick("Links");
		await settle();
		const addAgain = addButton();
		if (addAgain === undefined) throw new Error("no + button");
		fireEvent.click(addAgain);
		await settle();
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Files",
				},
			),
		);
		await settle();
		await nextFrame();
		const focusedFromMenu = focusedLabel();
		const filesAdded =
		{
			requests: requests.splice(0),
			tabs: stripTabs(),
		};

		// The + menu keeps Files while it is open, leading back to its list, so the button never reaches the cap.
		const openAddMenu = async () =>
		{
			const button = addButton();
			if (button === undefined) throw new Error("no + button");
			const disabled = button.hasAttribute("disabled");
			fireEvent.click(button);
			await settle();
			return {
				disabled,
				rows: screen.getAllByRole("menuitem").map((item) => item.textContent),
			};
		};
		const pickAdd = async (name: string) =>
		{
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name,
					},
				),
			);
			await settle();
			await nextFrame();
			// The Files stand-in takes the request when its tab shows again.
			return {
				tabs: stripTabs(),
				requests: requests.splice(0),
			};
		};
		const whileFilesOpen =
		{
			menu: await openAddMenu(),
			pickedTerminal: await pickAdd("Terminal"),
			menuWithEveryViewOpen: await openAddMenu(),
			pickedFiles: await pickAdd("Files"),
		};

		expect(
			{
				picked,
				hidden,
				reshown,
				menu,
				added,
				keptMounted:
				{
					mounted,
					hiddenDraft,
					focusWhileHidden,
					reshownDraft,
					reloadedHidden,
					shownAfterReload,
				},
				reloaded,
				afterClose,
				closedLast,
				byShortcut,
				files:
				{
					...filesAdded,
					focused: [focusedFromList, focusedFromMenu],
				},
				whileFilesOpen,
			},
		).toStrictEqual(
			{
				picked:
				{
					expanded: "true",
					toggle: restingCdsButton("ghost", "", "default", undefined, true),
					regions: ["Side panel"],
					tabs: [["links", true]],
					body: true,
					filesFocus: null,
				},
				hidden:
				{
					expanded: "false",
					regions: [],
				},
				reshown:
				{
					tabs: [["links", true]],
					structure: [
						{
							box: ["presentation", "links", true],
							tabClass: CLOSABLE_TAB_CLASS,
							labelClass: "min-w-0 max-w-31 truncate",
							closeIsLastInBox: true,
							tab: ["0", "1", "1", "Press Delete or Backspace to close the tab."],
							close: [
								"Close links",
								"true",
								"-1",
								TAB_CLOSE_CLASS,
								"calc(1rem * var(--cds-rem-scale, 1))",
							],
						},
					],
				},
				menu: ["Terminal⌃Control`"],
				added:
				{
					tabs: [
						["links", false],
						["terminal", true],
					],
					fade: [
						["links", TAB_BOX_CLASS, FADED_TAB_CLOSE_CLASS],
						["terminal", TAB_BOX_CLASS, TAB_CLOSE_CLASS],
					],
					add: "New tab",
					addDisabled: true,
					addReason: "Every view is open",
					blankRowMenu:
					{
						prevented: false,
						menu: null,
					},
					body: true,
				},
				keptMounted:
				{
					mounted: ["mount", "shown true"],
					hiddenDraft:
					{
						log: ["shown false"],
						regions: [],
						draft: undefined,
						same: false,
					},
					focusWhileHidden: "chat",
					reshownDraft:
					{
						log: ["shown true"],
						regions: ["Side panel"],
						draft: "unsaved",
						same: true,
					},
					reloadedHidden: [],
					shownAfterReload:
					{
						log: ["mount", "shown true"],
						regions: ["Side panel"],
						draft: "",
						same: false,
					},
				},
				reloaded:
				{
					tabs: [
						["links", false],
						["terminal", true],
					],
					body: true,
				},
				afterClose:
				{
					tabs: [["links", true]],
					focused: "links",
					log: ["unmount"],
				},
				closedLast:
				{
					expanded: "false",
					regions: [],
				},
				byShortcut: [
					[
						["links", false],
						["terminal", true],
					],
					[[["links", true]], "Side panel shownClosed terminal"],
					// The panel goes with its last tab, which is not announced.
					[[], "Side panel shownClosed terminal"],
					["Side panel"],
					[],
				],
				files:
				{
					requests: ["list", "list"],
					focused: ["Filter files", "Filter files"],
					tabs: [
						["links", false],
						["files", true],
					],
				},
				whileFilesOpen:
				{
					menu:
					{
						disabled: false,
						rows: ["Files⇧Shift⌘CommandF", "Terminal⌃Control`"],
					},
					pickedTerminal:
					{
						tabs: [
							["links", false],
							["files", false],
							["terminal", true],
						],
						requests: [],
					},
					menuWithEveryViewOpen:
					{
						disabled: false,
						rows: ["Files⇧Shift⌘CommandF"],
					},
					pickedFiles:
					{
						tabs: [
							["links", false],
							["files", true],
							["terminal", false],
						],
						requests: ["list"],
					},
				},
			},
		);
	});

	const tabNamed = (name: string) =>
		screen.getByRole(
			"tab",
			{
				name,
				// An open menu takes the strip out of the accessibility tree.
				hidden: true,
			},
		);
	const menuRows = () =>
		[...screen.getByRole("menu").querySelectorAll("[role=menuitem], [role=separator]")].map((row) =>
			row.getAttribute("role") === "separator" ? "─" : row.textContent,
		);
	const newTabButton = () => document.querySelector<HTMLElement>('button[aria-label="New tab"]');
	/** The open New tab menu, where its positioner sits, and what its button shows; null while no menu is open. */
	const newTabMenu = () =>
	{
		const menus = screen.queryAllByRole("menu");
		if (menus.length === 0) return null;
		const positioner = menus[0]?.closest<HTMLElement>("[data-side-offset]");
		return {
			labels: menus.map((menu) => menu.getAttribute("aria-label")),
			rows: menuRows(),
			at: positioner?.style.transform,
			sideOffset: positioner?.getAttribute("data-side-offset"),
			expanded: newTabButton()?.getAttribute("aria-expanded"),
		};
	};
	/** Right-clicks `target`: whether that kept the browser menu away, and the New tab menu it left open. */
	const rightClick = async (target: Element | null | undefined, clientX = 0, clientY = 0) =>
	{
		if (!target) throw new Error("nothing to right-click");
		const prevented = !fireEvent.contextMenu(
			target,
			{
				clientX,
				clientY,
			},
		);
		await settle();
		return {
			prevented,
			menu: newTabMenu(),
		};
	};
	const closeMenu = async () =>
	{
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		await settle();
	};
	const openTabMenu = async (name: string) =>
	{
		fireEvent.contextMenu(tabNamed(name));
		await settle();
		return menuRows();
	};
	const clickRow = async (name: string) =>
	{
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name,
				},
			),
		);
		await settle();
		await nextFrame();
	};
	const openReorder = async () =>
	{
		await clickRow("Reorder");
		return ["Move left", "Move right"].map((name) =>
			screen
				.getByRole(
					"menuitem",
					{
						name,
					},
				)
				.getAttribute("aria-disabled"),
		);
	};
	/** Opens the tab menu's last submenu and returns its rows. */
	const openMoveTo = async (name: string, trigger = "Move to") =>
	{
		await openTabMenu(name);
		await clickRow(trigger);
		return within(screen.getAllByRole("menu").at(-1) ?? document.body)
			.getAllByRole("menuitem")
			.map((row) => row.textContent);
	};
	/** The strip tab holding focus, else the focused element's text. */
	const focusedTab = () =>
		document.activeElement?.closest("[data-vtb-id]")?.getAttribute("data-vtb-id") ??
		(document.activeElement === document.body ? null : document.activeElement?.textContent);
	const showPanel = (tabs: PaneKind[], active: PaneKind, order: string[] = [], groups: SidePanelGroup[] = []) =>
	{
		saveSidePanelTabs(
			"side-panel",
			{
				tabs,
				order,
				active,
				hidden: true,
				groups,
			},
		);
		renderControls();
		fireEvent.click(sidePanelToggle());
	};

	it("gives each tab a menu that closes it, the others, those to its right or all, and moves it one place", async () =>
	{
		registerKinds("files", "changes", "terminal");
		showPanel(["files", "changes", "terminal"], "changes");
		await settle();
		const aria = () =>
			["files", "changes"].map((name) => [
				tabNamed(name).getAttribute("aria-haspopup"),
				tabNamed(name).getAttribute("aria-expanded"),
			]);
		const closedAria = aria();
		// Enter on the shown tab, as ⇧F10 on a Mac, opens its menu from the keyboard.
		fireEvent.keyDown(
			tabNamed("changes"),
			{
				key: "Enter",
			},
		);
		await settle();
		const byEnter = menuRows();
		const label = screen.getByRole("menu").getAttribute("aria-label");
		const openAria = aria();
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		await settle();
		fireEvent.keyDown(
			tabNamed("changes"),
			{
				key: "F10",
				shiftKey: true,
			},
		);
		await settle();
		const byShiftF10 = menuRows();
		await clickRow("Move to");
		const moveSubmenu = screen.getAllByRole("menu").at(-1);
		if (moveSubmenu === undefined) throw new Error("no Move to submenu");
		const moveRows = within(moveSubmenu)
			.getAllByRole("menuitem")
			.map((row) => row.textContent);
		for (const key of ["ArrowRight", "ArrowLeft"])
			fireEvent.keyDown(
				moveSubmenu,
				{
					key,
				},
			);
		await settle();
		while (screen.queryAllByRole("menu").length > 0)
		{
			fireEvent.keyDown(
				screen.getAllByRole("menu").at(-1) ?? document.body,
				{
					key: "Escape",
				},
			);
			await settle();
		}
		const afterArrows = stripTabs();
		await openTabMenu("changes");
		const middleSteps = await openReorder();
		await clickRow("Move right");
		const moved =
		{
			tabs: stripTabs(),
			announced: announced(),
		};
		const last = await openTabMenu("changes");
		const lastSteps = await openReorder();
		await clickRow("Move left");
		document.documentElement.dir = "rtl";
		const rtl = await openTabMenu("files");
		const rtlSteps = await openReorder();
		await clickRow("Move left");
		document.documentElement.dir = "";
		const movedRtl = stripTabs().map(([name]) => name);
		fireEvent.keyDown(
			tabNamed("changes"),
			{
				key: "ArrowRight",
				ctrlKey: true,
				shiftKey: true,
			},
		);
		await settle();
		const movedByKey =
		{
			tabs: stripTabs().map(([name]) => name),
			announced: announced(),
		};
		// A menu that goes with its own tab leaves later moves announced.
		await openTabMenu("terminal");
		await clickRow("Close tab");
		fireEvent.keyDown(
			tabNamed("changes"),
			{
				key: "ArrowLeft",
				ctrlKey: true,
				shiftKey: true,
			},
		);
		await settle();
		const movedAfterClose = announced();
		await openTabMenu("changes");
		await clickRow("Close tabs to the right");
		const closedToRight = stripTabs();
		const alone = await openTabMenu("changes");
		await clickRow("Close tab");

		expect(
			{
				closedAria,
				byEnter,
				label,
				openAria,
				byShiftF10,
				moveRows,
				afterArrows,
				middleSteps,
				moved,
				last,
				lastSteps,
				rtl: rtl[2],
				rtlSteps,
				movedRtl,
				movedByKey,
				movedAfterClose,
				closedToRight,
				alone,
				regions: regions(),
			},
		).toStrictEqual(
			{
				closedAria: [
					[null, null],
					["menu", "false"],
				],
				byEnter: [
					"Close tab",
					"Close other tabs",
					"Close tabs to the right",
					"Close all tabs",
					"─",
					"Reorder",
					"Move to",
				],
				label: "changes",
				openAria: [
					[null, null],
					["menu", "true"],
				],
				byShiftF10: byEnter,
				moveRows: ["Left", "Right", "Top", "Bottom", "Below side panel"],
				afterArrows: [
					["files", false],
					["changes", true],
					["terminal", false],
				],
				middleSteps: [null, null],
				moved:
				{
					tabs: [
						["files", false],
						["terminal", false],
						["changes", true],
					],
					announced: "Side panel shownMoved tab changes, 3 of 3",
				},
				last: ["Close tab", "Close other tabs", "Close all tabs", "─", "Reorder", "Move to"],
				lastSteps: [null, "true"],
				rtl: "Close tabs to the left",
				rtlSteps: [null, "true"],
				movedRtl: ["changes", "files", "terminal"],
				movedByKey:
				{
					tabs: ["files", "changes", "terminal"],
					announced: "Side panel shownMoved tab changes, 2 of 3",
				},
				movedAfterClose: "Side panel shownMoved tab changes, 1 of 2",
				closedToRight: [["changes", true]],
				alone: ["Close tab", "─", "Move to"],
				regions: [],
			},
		);
	});

	it("moves a page past other panes by key and drag, closes a pane with the last of its pages, shows the tab its menu kept, keeps what the pane declines to close, leaves its own tab's X to a pane that covers a page with it, closes a pane that asks for it with the X on its last page, and adds Files' own tab last from the + menu", async () =>
	{
		const kept: string[] = [];
		let declines = false;
		let startActive: string | null = "a";
		let closesPaneTab = false;
		let opensPaneTab = false;
		let addsPaneTab = false;
		let startIds = ["a", "b"];
		let closesWithLastPage: true | undefined;
		const paneCalls: unknown[] = [];
		function PagedPane()
		{
			const [state, setState] = useState<
			{
				ids: string[];
				active: string | null;
			}>(
				{
					ids: startIds,
					active: startActive,
				},
			);
			useEffect(
				() =>
					subscribeFilesFocus(() =>
					{
						const request = consumeFilesFocus();
						if (!addsPaneTab) return;
						paneCalls.push(request);
						setState((previous) => (
						{
							...previous,
							active: null,
						}));
					}),
				[],
			);
			const pages = useMemo<PublishedPages>(
				() => (
				{
					tabs: state.ids.map((id) => (
					{
						id,
						label: id,
						icon: undefined,
						detail: undefined,
						preview: id === "b",
					})),
					activeId: state.ids.length === 0 ? null : state.active,
					showPaneTab: opensPaneTab,
					canOpenPaneTab: addsPaneTab && state.active !== null,
					activate: (id) =>
					{
						setState((previous) => (
						{
							...previous,
							active: id,
						}));
					},
					...(closesWithLastPage === undefined
						? {}
						:
							{
								closesWithLastPage,
							}),
					close: (id) =>
					{
						paneCalls.push(["close", id]);
						setState((previous) => (
						{
							...previous,
							ids: previous.ids.filter((other) => other !== id),
						}));
					},
					...(opensPaneTab
						?
							{
								openPaneTab: () =>
								{
									paneCalls.push(["openPaneTab", loadSidePanelTabs("side-panel")?.active]);
									setState((previous) => (
									{
										...previous,
										active: null,
									}));
								},
							}
						: {}),
					...(closesPaneTab
						?
							{
								closePaneTab: () =>
								{
									paneCalls.push("closePaneTab");
									setState((previous) => (
									{
										...previous,
										active: "a",
									}));
								},
							}
						: {}),
					closeMany: (ids, show, onDeclined) =>
					{
						paneCalls.push([ids, show]);
						if (declines)
						{
							onDeclined();
							return;
						}
						setState((previous) =>
						{
							const left = previous.ids.filter((id) => !ids.includes(id));
							return {
								ids: left,
								active: show ?? (previous.active === null ? null : (left[0] ?? "")),
							};
						});
					},
					reorder: (id, delta) =>
					{
						setState((previous) => (
						{
							...previous,
							ids: previous.ids
								.filter((other) => other !== id)
								.toSpliced(previous.ids.indexOf(id) + delta, 0, id),
						}));
					},
					keep: (id) =>
					{
						kept.push(id);
					},
					renderTabMenuItems: () => null,
				}),
				[state],
			);
			usePublishPages("files", pages);
			return <p>files body</p>;
		}
		unregisters.push(
			registerPane(
				"files",
				{
					title: "Files",
					publishesPages: true,
					render: () => <PagedPane />,
				},
			),
		);
		registerKinds("links");
		showPanel(["files", "links"], "links");
		await settle();
		// jsdom lays nothing out, so each tab box is 100px wide after the one before it.
		const place = (element: HTMLElement) =>
			element.dataset["vtbId"] === undefined ? -1 : [...(element.parentElement?.children ?? [])].indexOf(element);
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
		vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement)
		{
			return Math.max(place(this), 0) * 100;
		});
		vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement)
		{
			return DOMRect.fromRect(
				{
					x: Math.max(place(this), 0) * 100,
					width: place(this) === -1 ? 1000 : 100,
					height: 32,
				},
			);
		});
		const slides = vi.fn<(keyframes: unknown) => void>();
		Object.assign(
			HTMLElement.prototype,
			{
				animate: slides,
				setPointerCapture: () =>
				{
				},
			},
		);
		const pointer = (type: string, target: Element | Document, clientX: number, buttons = 1) =>
		{
			fireEvent(
				target,
				new PointerEvent(
					type,
					{
						bubbles: true,
						cancelable: true,
						pointerId: 1,
						pointerType: "mouse",
						button: type === "pointermove" ? -1 : 0,
						buttons,
						clientX,
					},
				),
			);
		};
		const boxes = () =>
			[...document.querySelectorAll<HTMLElement>("[data-vtb-id]")].map((box) => [
				box.dataset["vtbId"],
				box.style.transform,
				box.dataset["dragging"],
			]);
		fireEvent.keyDown(
			tabNamed("b, preview"),
			{
				key: "ArrowRight",
				ctrlKey: true,
				shiftKey: true,
			},
		);
		await settle();
		const steppedPast =
		{
			tabs: stripTabs().map(([name]) => name),
			announced: announced(),
			kept: kept.splice(0),
			slides: slides.mock.calls.map(([keyframes]) => keyframes),
		};
		pointer("pointerdown", tabNamed("a"), 50);
		pointer("pointermove", document, 52);
		const still = boxes();
		pointer("pointermove", document, 130);
		const dragging = boxes();
		fireEvent.keyDown(
			document,
			{
				key: "Escape",
			},
		);
		pointer("pointerup", document, 130, 0);
		const cancelled =
		{
			boxes: boxes(),
			tabs: stripTabs(),
		};
		pointer("pointerdown", tabNamed("a"), 50);
		pointer("pointermove", document, 130);
		pointer("pointerup", document, 130, 0);
		await settle();
		const dropped =
		{
			boxes: boxes(),
			announced: announced(),
			stored: loadSidePanelTabs("side-panel"),
		};
		// Dropped past its own pane's page, it moves there in the pane too.
		pointer("pointerdown", tabNamed("a"), 150);
		pointer("pointermove", document, 260);
		pointer("pointerup", document, 260, 0);
		await settle();
		const droppedPastPage = stripTabs();
		// Back to where the menu steps start.
		pointer("pointerdown", tabNamed("links"), 50);
		pointer("pointermove", document, 260);
		pointer("pointerup", document, 260, 0);
		await openTabMenu("a");
		await openReorder();
		await clickRow("Move left");
		fireEvent.click(tabNamed("links"));
		kept.length = 0;
		const previewMenu = await openTabMenu("b, preview");
		const reorder = await openReorder();
		await clickRow("Move left");
		const moved = stripTabs();
		await openTabMenu("a");
		await clickRow("Close tabs to the right");
		const keptPage = stripTabs();
		cleanup();
		installLocalStorage();
		showPanel(["files", "links"], "links");
		await settle();
		declines = true;
		await openTabMenu("links");
		await clickRow("Close other tabs");
		const declined = stripTabs();
		declines = false;
		await openTabMenu("links");
		await clickRow("Close other tabs");
		const closed = stripTabs();
		const keptByMenus = [...kept];
		cleanup();
		installLocalStorage();
		kept.length = 0;
		showPanel(["files", "links"], "links");
		await settle();
		await openMoveTo("b, preview", "Move 2 tabs to");
		await clickRow("Below side panel");
		const movedPreview =
		{
			kept: [...kept],
			groups: loadSidePanelTabs("side-panel")?.groups,
		};
		startActive = null;
		/** The strip before and after `run`, with the pane's own tab over its pages, and what the pane was asked. */
		const callsOverPages = async (
			order: string[],
			run: () => Promise<void>,
			front: "files" | "links" = "files",
			tabs: ("files" | "links")[] = ["files", "links"],
			groups: SidePanelGroup[] = [],
		) =>
		{
			cleanup();
			installLocalStorage();
			showPanel(tabs, front, order, groups);
			await settle();
			paneCalls.length = 0;
			const before = stripTabs();
			await run();
			return {
				before,
				calls: [...paneCalls],
				after: stripTabs(),
			};
		};
		const clickClose = async (name: string) =>
		{
			const close = document.querySelector(`button[aria-label="Close ${name}"]`);
			if (close === null) throw new Error(`no close button for ${name}`);
			fireEvent.click(close);
			await settle();
		};
		const clickPaneTabClose = async () => clickClose("Files");
		const closeToRightOf = (name: string) => async () =>
		{
			await openTabMenu(name);
			await clickRow("Close tabs to the right");
		};
		const withoutClosePaneTab = await callsOverPages([], clickPaneTabClose);
		closesPaneTab = true;
		const paneTabClosed = await callsOverPages([], clickPaneTabClose);
		const paneTabToRight = await callsOverPages(
			["file:a", "file:b", "files", "links"],
			closeToRightOf("b, preview"),
		);
		const paneTabAndPageToRight = await callsOverPages(["file:a", "files", "file:b", "links"], closeToRightOf("a"));
		startActive = "a";
		opensPaneTab = true;
		const paneTabOpened = await callsOverPages(
			[],
			async () =>
			{
				fireEvent.click(tabNamed("Files"));
				await settle();
			},
			"links",
		);
		opensPaneTab = false;
		const pickFiles = async () =>
		{
			const button = addButton();
			if (button === undefined) throw new Error("no + button");
			fireEvent.click(button);
			await settle();
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name: "Files",
					},
				),
			);
			await settle();
			return {
				tabs: stripTabs(),
				order: loadSidePanelTabs("side-panel")?.order,
			};
		};
		const filesLast =
		{
			tabs: [
				["a", false],
				["b, preview", false],
				["links", false],
				["Files", true],
			],
			order: ["file:a", "file:b", "links", "files"],
		};
		const filesLastInOwnStrip =
		{
			tabs: [
				["links", true],
				["a", false],
				["b, preview", false],
				["changes", false],
				["Files", true],
			],
			order: ["file:a", "file:b", "changes", "files"],
		};
		const pickedWithEdits: unknown[] = [];
		await callsOverPages(
			[],
			async () =>
			{
				pickedWithEdits.push(await pickFiles());
			},
			"links",
		);
		addsPaneTab = true;
		const picks: unknown[] = [];
		const picked = await callsOverPages(
			[],
			async () =>
			{
				picks.push(await pickFiles(), await pickFiles());
				await clickPaneTabClose();
				picks.push(loadSidePanelTabs("side-panel")?.order);
				await pickFiles();
				await closeToRightOf("links")();
				picks.push(loadSidePanelTabs("side-panel"));
			},
			"links",
		);
		registerKinds("changes");
		// Files, showing a file, shares a torn-out strip with Changes, and the + menu is the main strip's.
		const pickedFromOtherStrip: unknown[] = [];
		await callsOverPages(
			[],
			async () =>
			{
				pickedFromOtherStrip.push(await pickFiles(), await pickFiles());
			},
			"links",
			["links"],
			[
				{
					tile: "files",
					front: "changes",
					tabs: ["files", "changes"],
				},
			],
		);
		addsPaneTab = false;
		closesPaneTab = false;
		const closeA = async () => clickClose("a");
		closesWithLastPage = true;
		const oneOfTwoClosed = await callsOverPages([], closeA);
		startIds = ["a"];
		const lastPageClosed = await callsOverPages([], closeA);
		const lastTabClosed =
		{
			...(await callsOverPages([], closeA, "files", ["files"])),
			hidden: loadSidePanelTabs("side-panel")?.hidden,
		};
		declines = true;
		const lastPageDeclined = await callsOverPages([], closeA);
		declines = false;
		opensPaneTab = true;
		const lastPageBesidePaneTab = await callsOverPages([], closeA);
		opensPaneTab = false;
		startActive = null;
		const lastPageCovered = await callsOverPages([], closeA);
		startActive = "a";
		closesWithLastPage = undefined;
		const lastPageWithoutField = await callsOverPages([], closeA);

		expect(
			{
				steppedPast,
				still,
				dragging,
				cancelled,
				dropped,
				droppedPastPage,
				previewMenu,
				reorder,
				moved,
				kept: keptByMenus,
				movedPreview,
				keptPage,
				declined,
				closed,
				withoutClosePaneTab,
				paneTabClosed,
				paneTabToRight,
				paneTabAndPageToRight,
				paneTabOpened,
				pickedWithEdits,
				picks,
				picked,
				pickedFromOtherStrip,
				oneOfTwoClosed,
				lastPageClosed,
				lastTabClosed,
				lastPageDeclined,
				lastPageBesidePaneTab,
				lastPageCovered,
				lastPageWithoutField,
			},
		).toStrictEqual(
			{
				steppedPast:
				{
					tabs: ["a", "links", "b, preview"],
					announced: "Side panel shownMoved tab b, 3 of 3",
					kept: ["b"],
					slides: [
						{
							translate: ["-100px", "0px"],
						},
						{
							translate: ["100px", "0px"],
						},
					],
				},
				still: [
					["file:a", "", undefined],
					["links", "", undefined],
					["file:b", "", undefined],
				],
				dragging: [
					["file:a", "translateX(80px)", "true"],
					["links", "translateX(-100px)", undefined],
					["file:b", "translateX(0px)", undefined],
				],
				// The drag showed the tab it took; Escape puts it back in its place.
				cancelled:
				{
					boxes: still,
					tabs: [
						["a", true],
						["links", false],
						["b, preview", false],
					],
				},
				dropped:
				{
					boxes: [
						["links", "", undefined],
						["file:a", "", undefined],
						["file:b", "", undefined],
					],
					announced: "Side panel shownMoved tab a, 2 of 3",
					stored:
					{
						tabs: ["links", "files"],
						order: ["links", "file:a", "file:b", "files"],
						active: "files",
						hidden: false,
						groups: [],
					},
				},
				droppedPastPage: [
					["links", false],
					["b, preview", false],
					["a", true],
				],
				previewMenu: [
					"Close tab",
					"Close other tabs",
					"Close tabs to the right",
					"Close all tabs",
					"Keep open",
					"─",
					"Reorder",
					"Move 2 tabs to",
				],
				reorder: [null, null],
				moved: [
					["b, preview", false],
					["a", false],
					["links", true],
				],
				kept: ["b"],
				movedPreview:
				{
					kept: ["b"],
					groups: [
						{
							tile: "files",
							front: "files",
							tabs: ["files"],
						},
					],
				},
				keptPage: [
					["b, preview", false],
					["a", true],
				],
				declined: [
					["a", false],
					["b, preview", false],
					["links", true],
				],
				closed: [["links", true]],
				withoutClosePaneTab:
				{
					before: [
						["Files", true],
						["a", false],
						["b, preview", false],
						["links", false],
					],
					calls: [],
					after: [["links", true]],
				},
				paneTabClosed:
				{
					before: [
						["Files", true],
						["a", false],
						["b, preview", false],
						["links", false],
					],
					calls: ["closePaneTab"],
					after: [
						["a", true],
						["b, preview", false],
						["links", false],
					],
				},
				paneTabToRight:
				{
					before: [
						["a", false],
						["b, preview", false],
						["Files", true],
						["links", false],
					],
					calls: ["closePaneTab"],
					after: [
						["a", true],
						["b, preview", false],
					],
				},
				paneTabAndPageToRight:
				{
					before: [
						["a", false],
						["Files", true],
						["b, preview", false],
						["links", false],
					],
					calls: [[["b"], null], "closePaneTab"],
					after: [["a", true]],
				},
				paneTabOpened:
				{
					before: [
						["Files", false],
						["a", false],
						["b, preview", false],
						["links", true],
					],
					calls: [["openPaneTab", "files"]],
					after: [
						["Files", true],
						["a", false],
						["b, preview", false],
						["links", false],
					],
				},
				// Unsaved edits keep the file shown, so there is no tab to place.
				pickedWithEdits: [
					{
						tabs: [
							["a", true],
							["b, preview", false],
							["links", false],
						],
						order: [],
					},
				],
				picks: [
					filesLast,
					filesLast,
					// Without its tab, Files keeps a place beside its pages for the next file.
					["file:a", "file:b", "files", "links"],
					{
						tabs: ["files", "links"],
						order: ["file:a", "file:b", "files", "links"],
						active: "links",
						hidden: false,
						groups: [],
					},
				],
				picked:
				{
					before: [
						["a", false],
						["b, preview", false],
						["links", true],
					],
					calls: ["list", "list", "closePaneTab", "list", "closePaneTab"],
					after: [
						["a", false],
						["b, preview", false],
						["links", true],
					],
				},
				pickedFromOtherStrip: [filesLastInOwnStrip, filesLastInOwnStrip],
				oneOfTwoClosed:
				{
					before: [
						["a", true],
						["b, preview", false],
						["links", false],
					],
					calls: [["close", "a"]],
					after: [
						["b, preview", false],
						["links", false],
					],
				},
				lastPageClosed:
				{
					before: [
						["a", true],
						["links", false],
					],
					calls: [[["a"], null]],
					after: [["links", true]],
				},
				lastTabClosed:
				{
					before: [["a", true]],
					calls: [[["a"], null]],
					after: [],
					hidden: undefined,
				},
				lastPageDeclined:
				{
					before: [
						["a", true],
						["links", false],
					],
					calls: [[["a"], null]],
					after: [
						["a", true],
						["links", false],
					],
				},
				lastPageBesidePaneTab:
				{
					before: [
						["Files", false],
						["a", true],
						["links", false],
					],
					calls: [["close", "a"]],
					after: [
						["Files", true],
						["links", false],
					],
				},
				lastPageCovered:
				{
					before: [
						["Files", true],
						["a", false],
						["links", false],
					],
					calls: [["close", "a"]],
					after: [
						["Files", true],
						["links", false],
					],
				},
				lastPageWithoutField:
				{
					before: [
						["a", true],
						["links", false],
					],
					calls: [["close", "a"]],
					after: [
						["Files", true],
						["links", false],
					],
				},
			},
		);
	});

	it("tears a tab out into a tile with its own strip, keeps it through a hide, and joins it back when dropped on the strip, keeps the pane left in a strip when a close or a pane that is no longer offered renames its tile, and asks before a move drops unsaved edits", async () =>
	{
		registerKinds("links");
		const log: string[] = [];
		const registerTerminal = () =>
			registerPane(
				"terminal",
				{
					title: "terminal",
					render: () => <DraftStandIn kind="terminal" log={log} />,
				},
			);
		const unregisterTerminal = registerTerminal();
		unregisters.push(unregisterTerminal);
		const edits =
		{
			unsaved: false,
			held: new Array<() => void>(),
		};
		unregisters.push(
			registerPane(
				"files",
				{
					title: "files",
					render: () => <FileDraftStandIn edits={edits} />,
				},
			),
		);
		showPanel(["links", "terminal", "files"], "terminal");
		await settle();
		Object.assign(
			HTMLElement.prototype,
			{
				animate: () =>
				{
				},
				setPointerCapture: () =>
				{
				},
			},
		);
		// The chat's 480px column, then the side column, whose tiles split the 800px height; each strip is 28px tall.
		vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement)
		{
			const slot = this.closest<HTMLElement>("[data-tile-slot]");
			const below = slot !== null && !["chat", "launcher"].includes(slot.dataset["tileSlot"] ?? "");
			const split = document.querySelectorAll("[data-tile-slot]").length > 2;
			const top = below ? 400 : 0;
			if (this.hasAttribute("data-vtb-id") || this.hasAttribute("data-side-panel-strip"))
				return new DOMRect(480, top, 100, 28);
			if (slot === null)
				return this.dataset["tileStack"] === "column"
					? new DOMRect(480, 0, 720, 800)
					: new DOMRect(0, 0, 1200, 800);
			return slot.dataset["tileSlot"] === "chat"
				? new DOMRect(0, 0, 480, 800)
				: new DOMRect(480, top, 720, split ? 400 : 800);
		});
		const pointer = (type: string, target: Element | Document, clientX: number, clientY: number, buttons = 1) =>
		{
			fireEvent(
				target,
				new PointerEvent(
					type,
					{
						bubbles: true,
						cancelable: true,
						pointerId: 1,
						pointerType: "mouse",
						button: type === "pointermove" ? -1 : 0,
						buttons,
						clientX,
						clientY,
					},
				),
			);
		};
		const groups = () =>
			[...document.querySelectorAll("[data-side-panel-strip]")].map((strip) => [
				strip.getAttribute("data-side-panel-strip"),
				[...strip.querySelectorAll("[data-vtb-id]")].map((box) => box.getAttribute("data-vtb-id")),
				strip.closest("[data-pane-root]")?.querySelector("[data-side-panel-toggle]") !== null,
			]);
		const drag = async (name: string, from: [number, number], to: [number, number], release = true) =>
		{
			pointer("pointerdown", tabNamed(name), ...from);
			pointer("pointermove", document, ...to);
			const indicator = document
				.querySelector("[data-tile-drop-indicator]")
				?.getAttribute("data-tile-drop-indicator");
			const joining = document.querySelector("[data-tab-drop]")?.getAttribute("data-side-panel-strip");
			if (release) pointer("pointerup", document, ...to, 0);
			else
				fireEvent.keyDown(
					document,
					{
						key: "Escape",
					},
				);
			await settle();
			return {
				indicator,
				joining,
				groups: groups(),
			};
		};
		const clickClose = async (name: string) =>
		{
			const close = document.querySelector(`button[aria-label="Close ${name}"]`);
			if (close === null) throw new Error(`no close button for ${name}`);
			fireEvent.click(close);
			await settle();
		};
		const cancelled = await drag("terminal", [500, 10], [800, 780], false);
		const torn = await drag("terminal", [500, 10], [800, 780]);
		const stored = loadSidePanelTabs("side-panel");
		log.splice(0);
		fireEvent.click(sidePanelToggle());
		await settle();
		const hidden = groups();
		fireEvent.click(sidePanelToggle());
		await settle();
		const reshown = groups();
		const groupLog = log.splice(0);
		const joined = await drag("terminal", [500, 410], [800, 10]);
		// A tab leaving the strip of an expanded pane collapses it, and has no place to go until it is 24px further on.
		const expandedPane = () =>
			document.querySelector("[data-pane-expanded]")?.closest("[data-tile-slot]")?.getAttribute("data-tile-slot");
		const expandThenDrag = async (name: string, from: [number, number], path: Array<[number, number]>) =>
		{
			tabNamed(name).focus();
			fireEvent.keyDown(
				tabNamed(name),
				{
					key: "\\",
					code: "Backslash",
					metaKey: true,
					shiftKey: true,
				},
			);
			await settle();
			const steps: unknown[] = [expandedPane()];
			pointer("pointerdown", tabNamed(name), ...from);
			for (const point of path)
			{
				pointer("pointermove", document, ...point);
				steps.push([
					expandedPane(),
					document.querySelector("[data-tile-drop-indicator]")?.getAttribute("data-tile-drop-indicator"),
					document.querySelector("[data-tab-drop]")?.getAttribute("data-side-panel-strip"),
				]);
			}
			pointer("pointerup", document, ...(path.at(-1) ?? from), 0);
			await settle();
			return {
				steps,
				groups: groups(),
			};
		};
		const releasedAtCollapse = await expandThenDrag("terminal", [500, 10], [[800, 780]]);
		const tornFromExpanded = await expandThenDrag(
			"terminal",
			[500, 10],
			[
				[800, 760],
				[800, 770],
				[800, 790],
			],
		);
		const loneFromExpanded = await expandThenDrag(
			"terminal",
			[500, 410],
			[
				[520, 412],
				[800, 20],
				[800, 10],
				[830, 10],
			],
		);
		await drag("terminal", [500, 10], [800, 780]);
		tabNamed("terminal").focus();
		fireEvent.keyDown(
			tabNamed("terminal"),
			{
				key: "Delete",
			},
		);
		await settle();
		const groupClosed =
		{
			groups: groups(),
			focusIn: document.activeElement?.closest("[data-tile-slot]")?.getAttribute("data-tile-slot"),
		};
		// The group's + button opens a pane in its own strip, and the group takes the main strip over when that empties.
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Toggle terminal",
				},
			),
		);
		await settle();
		await drag("terminal", [500, 10], [800, 780]);
		await clickClose("files");
		const add = screen.getAllByRole(
			"button",
			{
				name: "New tab",
			},
		)[1];
		if (add === undefined) throw new Error("no + button in the group");
		// A right-click on the blank row of the group's strip opens that strip's menu.
		await rightClick(add.closest("[data-view-tab-bar]"), 700, 410);
		const addsExpanded = [...document.querySelectorAll('button[aria-label="New tab"]')].map((button) =>
			button.getAttribute("aria-expanded"),
		);
		await clickRow("Files");
		const added = groups();
		// Closing the tab the group's tile is named after, then the main strip's last tab, renames the tile twice.
		const draft = screen.getByLabelText<HTMLInputElement>("File draft");
		draft.value = "unsaved";
		const draftNow = () =>
		{
			const input = screen.getByLabelText<HTMLInputElement>("File draft");
			return {
				same: input === draft,
				value: input.value,
				tile: input.closest("[data-tile-slot]")?.getAttribute("data-tile-slot"),
				host: input.closest("[data-tile-host]")?.getAttribute("data-tile-host"),
			};
		};
		await clickClose("terminal");
		const renamed =
		{
			groups: groups(),
			draft: draftNow(),
		};
		tabNamed("links").focus();
		fireEvent.keyDown(
			tabNamed("links"),
			{
				key: "Delete",
			},
		);
		await settle();
		const promoted =
		{
			groups: groups(),
			draft: draftNow(),
			focusIn: document.activeElement?.closest("[data-tile-slot]")?.getAttribute("data-tile-slot"),
			hosts: [...document.querySelectorAll("[data-tile-host]")].map((host) =>
				host.getAttribute("data-tile-host"),
			),
		};
		// Moving the edited file's tab to another tile or strip remounts its pane, so its guard holds the move.
		const tabs = stripTabs();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Toggle terminal",
				},
			),
		);
		await settle();
		fireEvent.click(tabNamed("files"));
		await settle();
		const askedToMove = async (name: string, from: [number, number], to: [number, number]) =>
		{
			edits.unsaved = true;
			const {groups: whileAsked} = await drag(name, from, to);
			const held = edits.held.splice(0);
			edits.unsaved = false;
			act(() =>
			{
				for (const proceed of held) proceed();
			});
			await settle();
			return {
				held: held.length,
				whileAsked,
				discarded: groups(),
			};
		};
		const tornAsked = await askedToMove("files", [500, 10], [800, 780]);
		const joinedAsked = await askedToMove("files", [500, 410], [800, 10]);
		const otherTab = await askedToMove("terminal", [500, 10], [800, 780]);
		// ⌘\ in the chat closes one pane at a time: the main strip's shown tab first, the torn-out tile last.
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Toggle links",
				},
			),
		);
		await settle();
		document.getElementById("live-announcer")?.remove();
		const fromChat = [[groups(), announced()]];
		for (let count = 0; count < 3; count++)
		{
			await pressClosePane();
			fromChat.push([groups(), announced()]);
		}
		cleanup();
		localStorage.clear();
		showPanel(
			["links"],
			"links",
			[],
			[
				{
					tile: "terminal",
					front: "files",
					tabs: ["terminal", "files"],
				},
			],
		);
		await settle();
		document.getElementById("live-announcer")?.remove();
		await pressClosePane(tabNamed("files"));
		const fromGroup = [[groups(), announced()]];
		await pressClosePane(tabNamed("terminal"));
		fromGroup.push([groups(), announced()]);
		cleanup();
		localStorage.clear();
		showPanel(["links", "files"], "files");
		await settle();
		fireEvent.keyDown(
			tabNamed("files"),
			{
				key: "\\",
				code: "Backslash",
				metaKey: true,
				shiftKey: true,
			},
		);
		await settle();
		const whileExpanded: unknown[] = [[expandedPane(), stripTabs()]];
		await pressClosePane(tabNamed("files"));
		whileExpanded.push([expandedPane(), stripTabs()]);
		cleanup();

		// The tab menu's Move to makes the moves a drag does, and sends a tab or the whole panel back.
		localStorage.clear();
		document.getElementById("live-announcer")?.remove();
		showPanel(["links", "terminal", "files"], "links");
		await settle();
		const shape = (node: LayoutNode): unknown =>
			node.kind === "tile"
				? [node.tileId, node.flex]
				: [node.direction, node.flex, ...node.children.map((child) => shape(child))];
		const layoutShape = () => shape(loadPaneLayout("side-panel").root);
		const moveTo = async (name: string, row: string, focus?: HTMLElement) =>
		{
			document.getElementById("live-announcer")?.remove();
			act(() =>
			{
				(focus ?? tabNamed(name)).focus();
			});
			const rows = await openMoveTo(name);
			await clickRow(row);
			await nextFrame();
			return {
				rows,
				groups: groups(),
				announced: announced(),
				focused: focusedTab(),
			};
		};
		const chatButton = () =>
			screen.getByRole(
				"button",
				{
					name: "Toggle links",
				},
			);
		const expand = async (name: string) =>
		{
			act(() =>
			{
				tabNamed(name).focus();
			});
			fireEvent.keyDown(
				tabNamed(name),
				{
					key: "\\",
					code: "Backslash",
					metaKey: true,
					shiftKey: true,
				},
			);
			await settle();
			return expandedPane();
		};
		const movedBelow = await moveTo("terminal", "Below side panel");
		const movedBack = await moveTo("terminal", "Side panel", chatButton());
		const movedToEdge =
		{
			...(await moveTo("terminal", "Bottom")),
			layout: layoutShape(),
		};
		const expandedTile = await expand("terminal");
		const movedExpanded =
		{
			...(await moveTo("terminal", "Left")),
			expanded: [expandedTile, expandedPane()],
			layout: layoutShape(),
		};
		await expand("terminal");
		// The edge it holds already: the pane only collapses.
		const collapsedInPlace =
		{
			...(await moveTo("terminal", "Left")),
			expanded: expandedPane(),
			layout: layoutShape(),
		};
		edits.unsaved = true;
		edits.held.length = 0;
		const moveAsked = await moveTo("files", "Top");
		const moveHeld = edits.held.splice(0);
		edits.unsaved = false;
		act(() =>
		{
			for (const proceed of moveHeld) proceed();
		});
		await settle();
		await nextFrame();
		const moveDiscarded =
		{
			held: moveHeld.length,
			whileAsked: [moveAsked.groups, moveAsked.announced],
			groups: groups(),
			announced: announced(),
		};
		cleanup();
		localStorage.clear();
		showPanel(["links"], "links");
		await settle();
		const panelAtBottom = await moveTo("links", "Bottom");
		const panelBack =
		{
			...(await moveTo("links", "Side panel", chatButton())),
			layout: layoutShape(),
		};
		document.documentElement.dir = "rtl";
		const rtlMove =
		{
			...(await moveTo("links", "Right")),
			layout: layoutShape(),
		};
		document.documentElement.dir = "";
		cleanup();

		// A group's tile is named after a pane the session stops offering, with the panel shown and then hidden.
		const unoffered: unknown[] = [];
		let unregister = unregisterTerminal;
		for (const hide of [false, true])
		{
			localStorage.clear();
			showPanel(
				["links"],
				"links",
				[],
				[
					{
						tile: "terminal",
						front: "files",
						tabs: ["terminal", "files"],
					},
				],
			);
			await settle();
			const input = screen.getByLabelText<HTMLInputElement>("File draft");
			const kept = () => [groups(), screen.queryByLabelText("File draft") === input];
			if (hide) fireEvent.click(sidePanelToggle());
			await settle();
			act(unregister);
			await settle();
			if (hide) fireEvent.click(sidePanelToggle());
			await settle();
			const gone = kept();
			act(() =>
			{
				unregister = registerTerminal();
			});
			unregisters.push(unregister);
			await settle();
			unoffered.push(
				{
					gone,
					back: kept(),
					stored: loadSidePanelTabs("side-panel")?.groups,
				},
			);
			cleanup();
		}

		expect(
			{
				cancelled,
				torn,
				stored,
				hidden,
				reshown,
				groupLog,
				joined,
				releasedAtCollapse,
				tornFromExpanded,
				loneFromExpanded,
				groupClosed,
				addsExpanded,
				added,
				renamed,
				promoted,
				tabs,
				tornAsked,
				joinedAsked,
				otherTab,
				fromChat,
				fromGroup,
				whileExpanded,
				menuMoves:
				{
					movedBelow,
					movedBack,
					movedToEdge,
					movedExpanded,
					collapsedInPlace,
					moveDiscarded,
					panelAtBottom,
					panelBack,
					rtlMove,
				},
				unoffered,
			},
		).toStrictEqual(
			{
				cancelled:
				{
					indicator: "bottom",
					joining: undefined,
					groups: [["", ["links", "terminal", "files"], true]],
				},
				torn:
				{
					indicator: "bottom",
					joining: undefined,
					groups: [
						["", ["links", "files"], true],
						["terminal", ["terminal"], false],
					],
				},
				stored:
				{
					tabs: ["links", "files"],
					order: [],
					active: "files",
					hidden: false,
					groups: [
						{
							tile: "terminal",
							front: "terminal",
							tabs: ["terminal"],
						},
					],
				},
				hidden: [],
				reshown: torn.groups,
				groupLog: ["shown false", "shown true"],
				joined:
				{
					indicator: undefined,
					joining: "",
					groups: [["", ["links", "files", "terminal"], true]],
				},
				releasedAtCollapse:
				{
					steps: ["launcher", [undefined, undefined, undefined]],
					groups: [["", ["links", "files", "terminal"], true]],
				},
				tornFromExpanded:
				{
					steps: [
						"launcher",
						[undefined, undefined, undefined],
						[undefined, undefined, undefined],
						[undefined, "bottom", undefined],
					],
					groups: torn.groups,
				},
				// The only tab of its strip takes its whole tile along, once it is off the strip.
				loneFromExpanded:
				{
					steps: [
						"terminal",
						["terminal", undefined, undefined],
						[undefined, undefined, undefined],
						[undefined, undefined, undefined],
						[undefined, undefined, ""],
					],
					groups: [["", ["links", "files", "terminal"], true]],
				},
				groupClosed:
				{
					groups: [["", ["links", "files"], true]],
					focusIn: "launcher",
				},
				addsExpanded: ["false", "true"],
				added: [
					["", ["links"], true],
					["files", ["terminal", "files"], false],
				],
				renamed:
				{
					groups: [
						["", ["links"], true],
						["files", ["files"], false],
					],
					draft:
					{
						same: true,
						value: "unsaved",
						tile: "files",
						host: "files",
					},
				},
				promoted:
				{
					groups: [["", ["files"], true]],
					draft:
					{
						same: true,
						value: "unsaved",
						tile: "launcher",
						host: "launcher",
					},
					focusIn: "launcher",
					hosts: ["chat", "launcher"],
				},
				tabs: [["files", true]],
				tornAsked:
				{
					held: 1,
					whileAsked: [["", ["files", "terminal"], true]],
					discarded: [
						["", ["terminal"], true],
						["files", ["files"], false],
					],
				},
				joinedAsked:
				{
					held: 1,
					whileAsked: [
						["", ["terminal"], true],
						["files", ["files"], false],
					],
					discarded: [["", ["terminal", "files"], true]],
				},
				otherTab:
				{
					held: 0,
					whileAsked: [
						["", ["files"], true],
						["terminal", ["terminal"], false],
					],
					discarded: [
						["", ["files"], true],
						["terminal", ["terminal"], false],
					],
				},
				fromChat: [
					[
						[
							["", ["files", "links"], true],
							["terminal", ["terminal"], false],
						],
						"",
					],
					[
						[
							["", ["files"], true],
							["terminal", ["terminal"], false],
						],
						"Closed links",
					],
					[[["", ["terminal"], true]], "Closed files"],
					// The panel goes with its last tab, which is not announced.
					[[], "Closed files"],
				],
				fromGroup: [
					[
						[
							["", ["links"], true],
							["terminal", ["terminal"], false],
						],
						"Closed files",
					],
					[[["", ["links"], true]], "Closed terminal"],
				],
				whileExpanded: [
					[
						"launcher",
						[
							["links", false],
							["files", true],
						],
					],
					["launcher", [["links", true]]],
				],
				menuMoves:
				{
					movedBelow:
					{
						rows: ["Left", "Right", "Top", "Bottom", "Below side panel"],
						groups: torn.groups,
						announced: "Moved tab",
						focused: "terminal",
					},
					movedBack:
					{
						rows: ["Left", "Right", "Top", "Bottom", "Side panel"],
						groups: [["", ["links", "files", "terminal"], true]],
						announced: "Moved tab",
						focused: "Toggle links",
					},
					movedToEdge:
					{
						rows: ["Left", "Right", "Top", "Bottom", "Below side panel"],
						groups: torn.groups,
						announced: "Moved tab",
						focused: "terminal",
						layout: ["column", 1, ["row", 1, ["chat", 2], ["launcher", 1]], ["terminal", 1]],
					},
					movedExpanded:
					{
						rows: ["Left", "Right", "Top", "Bottom", "Below side panel", "Side panel"],
						groups: [
							["terminal", ["terminal"], false],
							["", ["links", "files"], true],
						],
						announced: "Moved tab",
						focused: "terminal",
						expanded: ["terminal", undefined],
						layout: ["row", 1, ["terminal", 1], ["row", 1, ["chat", 2], ["launcher", 1]]],
					},
					collapsedInPlace:
					{
						rows: ["Left", "Right", "Top", "Bottom", "Below side panel", "Side panel"],
						groups: movedExpanded.groups,
						announced: "",
						focused: "terminal",
						expanded: undefined,
						layout: movedExpanded.layout,
					},
					moveDiscarded:
					{
						held: 1,
						whileAsked: [movedExpanded.groups, ""],
						groups: [
							// The toggle sits in the tile at the top end corner.
							["files", ["files"], true],
							["terminal", ["terminal"], false],
							["", ["links"], false],
						],
						announced: "Moved tab",
					},
					panelAtBottom:
					{
						rows: ["Left", "Top", "Bottom"],
						groups: [["", ["links"], true]],
						announced: "Moved tab",
						focused: "links",
					},
					panelBack:
					{
						rows: ["Left", "Right", "Top", "Side panel"],
						groups: [["", ["links"], true]],
						announced: "Moved tab",
						focused: "Toggle links",
						layout: ["row", 1, ["chat", 2], ["launcher", 1]],
					},
					rtlMove:
					{
						rows: ["Right", "Top", "Bottom"],
						groups: [["", ["links"], true]],
						announced: "Moved tab",
						focused: "links",
						layout: ["row", 1, ["launcher", 1], ["chat", 2]],
					},
				},
				// Showing the hidden panel again stores it without the pane that is gone.
				unoffered: [["terminal", "files"], ["files"]].map((tabs) => (
				{
					gone: [
						[
							["", ["links"], true],
							["files", ["files"], false],
						],
						true,
					],
					back: [
						[
							["", ["links"], true],
							["files", tabs, false],
						],
						true,
					],
					stored: [
						{
							tile: "files",
							front: "files",
							tabs,
						},
					],
				})),
			},
		);
	});

	it("lets a pane's guard hold every close that takes it along, and closes the same tabs once the guard lets go", async () =>
	{
		const held: Array<() => void> = [];
		let latestHost: PaneHostApi | null = null;
		const host = (): PaneHostApi =>
		{
			if (latestHost === null) throw new Error("no pane host");
			return latestHost;
		};
		const onHost = (next: PaneHostApi) =>
		{
			latestHost = next;
		};
		unregisters.push(
			registerPane(
				"files",
				{
					title: "files",
					// Mounts it behind another tab too, as the real pane is.
					publishesPages: true,
					render: () => <GuardStandIn held={held} onHost={onHost} />,
				},
			),
		);
		registerKinds("terminal", "links");
		const clickNamed = (name: string) => () =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name,
					},
				),
			);
		};
		const group: SidePanelGroup =
		{
			tile: "files",
			tabs: ["files"],
			front: "files",
		};
		const said: string[] = [];
		const closeWith = async (active: PaneKind, close: () => void, groups: SidePanelGroup[] = []) =>
		{
			held.length = 0;
			localStorage.clear();
			showPanel(groups.length === 0 ? ["files", "terminal"] : ["terminal"], active, [], groups);
			await settle();
			act(close);
			await settle();
			const asked =
			{
				held: held.length,
				tabs: stripTabs(),
			};
			said.push(announced());
			act(() =>
			{
				held[0]?.();
			});
			await settle();
			const closed = stripTabs();
			said.push(announced());
			cleanup();
			return {
				asked,
				closed,
			};
		};
		const panelClose = await closeWith("terminal", clickNamed("Close"));
		const toggled = await closeWith("files", () =>
		{
			host().togglePane("files");
		});
		// Showing the session rail closes every open pane in one call.
		const every = await closeWith(
			"terminal",
			() =>
			{
				host().closePane(...host().openKinds);
			},
			[group],
		);
		const otherTab = await closeWith("terminal", clickNamed("Toggle terminal"));
		said.length = 0;
		const byShortcut = await closeWith("files", () =>
		{
			fireEvent.keyDown(
				document.body,
				{
					key: "\\",
					code: "Backslash",
					metaKey: true,
				},
			);
		});

		expect(
			{
				byShortcut:
				{
					...byShortcut,
					said,
				},
				panelClose,
				toggled,
				every,
				otherTab,
			},
		).toStrictEqual(
			{
				byShortcut:
				{
					asked:
					{
						held: 1,
						tabs: [
							["files", true],
							["terminal", false],
						],
					},
					closed: [["terminal", true]],
					said: ["Side panel shown", "Side panel shownClosed files"],
				},
				panelClose:
				{
					asked:
					{
						held: 1,
						tabs: [
							["files", false],
							["terminal", true],
						],
					},
					closed: [],
				},
				toggled:
				{
					asked:
					{
						held: 1,
						tabs: [
							["files", true],
							["terminal", false],
						],
					},
					closed: [["terminal", true]],
				},
				every:
				{
					asked:
					{
						held: 1,
						tabs: [
							["terminal", true],
							["files", true],
						],
					},
					closed: [],
				},
				otherTab:
				{
					asked:
					{
						held: 0,
						tabs: [["files", true]],
					},
					closed: [["files", true]],
				},
			},
		);
	});

	it("only focuses a pane that already has its own tile, closing the empty panel, and opens a closed pane's toggle as a tab", async () =>
	{
		registerKinds("links", "terminal");
		renderControls();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open links tile",
				},
			),
		);
		await settle();
		fireEvent.click(sidePanelToggle());
		await settle();
		const beside = regions();
		pick("Links");
		await settle();
		const repicked = regions();
		const toggle = async (kind: PaneKind) =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: `Toggle ${kind}`,
					},
				),
			);
			await settle();
			return {
				regions: regions(),
				tabs: stripTabs(),
			};
		};
		// A tile's toggle still closes the tile; a closed pane's toggle opens it as a side panel tab, as upstream's
		// `toggleSidePane` does, bringing up a tab behind another and closing the shown one.
		const toggles = [
			await toggle("links"),
			await toggle("terminal"),
			await toggle("links"),
			await toggle("terminal"),
			await toggle("terminal"),
			await toggle("links"),
		];

		expect(
			{
				beside,
				repicked,
				toggles,
			},
		).toStrictEqual(
			{
				beside: ["links", "Side panel"],
				repicked: ["links"],
				toggles: [
					{
						regions: [],
						tabs: [],
					},
					{
						regions: ["Side panel"],
						tabs: [["terminal", true]],
					},
					{
						regions: ["Side panel"],
						tabs: [
							["terminal", false],
							["links", true],
						],
					},
					{
						regions: ["Side panel"],
						tabs: [
							["terminal", true],
							["links", false],
						],
					},
					{
						regions: ["Side panel"],
						tabs: [["links", true]],
					},
					{
						regions: [],
						tabs: [],
					},
				],
			},
		);
	});

	it("holds a repository's Changes as its own tab, named by the repository, and closes every Changes tab with the toggle", async () =>
	{
		const peer = changesTileId("/w/peer");
		const definition = (title: string) => (
		{
			title,
			render: () => <p>{`${title} pane body`}</p>,
		});
		onTestFinished(
			registerPane(
				"changes",
				{
					...definition("Changes"),
					forRepo: (root) => definition(`Changes: ${root}`),
				},
			),
		);
		saveSidePanelTabs(
			"side-panel",
			{
				tabs: ["changes", peer],
				active: peer,
				order: [],
				hidden: false,
				groups: [],
			},
		);
		savePaneLayout("side-panel", openPane(defaultPaneLayout(), "launcher"));
		renderControls();
		await settle();
		const restored = stripTabs();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Toggle changes",
				},
			),
		);
		await settle();

		expect(
			{
				restored,
				toggled: stripTabs(),
			},
		).toStrictEqual(
			{
				restored: [
					["Changes", false],
					["Changes: /w/peer", true],
				],
				toggled: [],
			},
		);
	});

	it("drops the Background tasks pane's agent transcript on every close and plain open, keeps it while the panel is hidden or another tab shows, and brings its tab forward for a ?pane= link", async () =>
	{
		registerKinds("terminal");
		await preloadBackgroundTasksPane();
		const client = new QueryClient();
		client.setQueryData(
			sessionQueryKeys.transcript("agent-a1"),
			{
				records: [],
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
		const host = (requestedPane?: PaneKind) => (
			<QueryClientProvider client={client}>
				<SettingsProvider>
					<TileHost sessionId="side-panel" requestedPane={requestedPane}>
						<SessionPaneControls facts={{}} />
						<RunningTasksControl count={1} />
						<TogglePane kind="background-tasks" />
						<TogglePane kind="terminal" />
						<SessionBackgroundTasksOpener sessionId="side-panel" running={new Map()} launched={new Map()}>
							<AgentOpener />
						</SessionBackgroundTasksOpener>
					</TileHost>
				</SettingsProvider>
			</QueryClientProvider>
		);
		const {rerender, unmount} = render(host());
		await settle();
		/** Where the pane shows, its header title and Back button, and the agent it holds. */
		const facts = () =>
		{
			const pane = document.querySelector("[data-pane-kind=background-tasks]");
			return {
				regions: regions(),
				tabs: stripTabs(),
				title: pane?.querySelector("[data-pane-title]")?.textContent ?? null,
				back: pane?.querySelector("[aria-label=Back]") != null,
				agent: pushedTaskAgent("side-panel")?.description ?? null,
			};
		};
		const press = async (name: string) =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name,
					},
				),
			);
			await settle();
			return facts();
		};
		const pressAndHear = async (name: string) => (
		{
			...(await press(name)),
			announced: announced(),
		});
		const closeByShortcut = async () =>
		{
			await pressClosePane();
			return {
				...facts(),
				announced: announced(),
			};
		};
		const requestPane = async () =>
		{
			rerender(host("background-tasks"));
			await settle();
			rerender(host());
			await settle();
			return facts();
		};
		const pressThenRequest = async (name: string) =>
		{
			await press(name);
			return requestPane();
		};
		const steps =
		{
			tile: await press("Open agent"),
			tileOpenedPlainly: await press("1 running task"),
			tileAgain: await press("Open agent"),
			tileRequested: await requestPane(),
			tileOnceMore: await press("Open agent"),
			tileClosed: await pressAndHear("Close"),
			tileReopened: await press("Open agent"),
			tileClosedByShortcut: await closeByShortcut(),
			tabReopened: await press("Toggle background-tasks"),
			tab: await press("Open agent"),
			tabBehind: await press("Toggle terminal"),
			tabInFront: await press("Toggle background-tasks"),
			panelHidden: await press("Side panel"),
			panelShown: await press("Side panel"),
			tabOpenedPlainly: await press("1 running task"),
			tabAgain: await press("Open agent"),
			tabBehindRequested: await pressThenRequest("Toggle terminal"),
			tabHiddenRequested: await pressThenRequest("Side panel"),
			tabOnceMore: await press("Open agent"),
			tabToggledClosed: await press("Toggle background-tasks"),
		};
		const closedTab = async () =>
		{
			await press("Toggle background-tasks");
			await press("Open agent");
			await pressClosePane();
			return facts();
		};
		const closedPanel = async () =>
		{
			await press("Toggle background-tasks");
			await press("Open agent");
			return press("Close");
		};
		/** Loads the page from a link while the stored panel is hidden with the pane behind another tab. */
		const loadedFromLink = async () =>
		{
			await press("Toggle background-tasks");
			await press("Toggle terminal");
			await press("Side panel");
			unmount();
			render(host("background-tasks"));
			await settle();
			return facts();
		};
		const agent = "Review the fabricated diff";
		const terminalTab: [string, boolean] = ["terminal", true];
		const closed =
		{
			regions: [],
			tabs: [],
			title: null,
			back: false,
			agent: null,
		};
		const listTile =
		{
			...closed,
			regions: ["Background tasks"],
			title: "Background tasks",
		};
		const agentTile =
		{
			regions: [agent],
			tabs: [],
			title: agent,
			back: true,
			agent,
		};
		const agentTab =
		{
			...agentTile,
			regions: ["Side panel"],
			tabs: [
				[agent, true],
				["terminal", false],
			],
		};
		const listTab =
		{
			...closed,
			regions: ["Side panel"],
			tabs: [
				["Background tasks", true],
				["terminal", false],
			],
		};
		const terminalLeft =
		{
			...closed,
			regions: ["Side panel"],
			tabs: [terminalTab],
		};

		expect(
			{
				...steps,
				tabClosed: await closedTab(),
				panelClosed: await closedPanel(),
				loadedFromLink: await loadedFromLink(),
			},
		).toStrictEqual(
			{
				tile: agentTile,
				tileOpenedPlainly: listTile,
				tileAgain: agentTile,
				tileRequested: listTile,
				tileOnceMore: agentTile,
				// Upstream announces the close of its shortcut and palette row, not that of a header's Close button.
				tileClosed:
				{
					...closed,
					announced: "",
				},
				tileReopened: agentTile,
				tileClosedByShortcut:
				{
					...closed,
					announced: `Closed ${agent}`,
				},
				tabReopened:
				{
					...closed,
					regions: ["Side panel"],
					tabs: [["Background tasks", true]],
				},
				tab:
				{
					...agentTab,
					tabs: [[agent, true]],
				},
				// Another tab in front unmounts the pane but is not a close, and neither is hiding the panel.
				tabBehind:
				{
					...agentTab,
					tabs: [[agent, false], terminalTab],
					title: null,
					back: false,
				},
				tabInFront: agentTab,
				panelHidden:
				{
					...closed,
					agent,
				},
				panelShown: agentTab,
				tabOpenedPlainly: listTab,
				tabAgain: agentTab,
				tabBehindRequested: listTab,
				tabHiddenRequested: listTab,
				tabOnceMore: agentTab,
				tabToggledClosed: terminalLeft,
				tabClosed: terminalLeft,
				panelClosed: closed,
				loadedFromLink: listTab,
			},
		);
	});

	it.each(["ltr", "rtl"] as const)(
		"moves the tabs that do not fit the strip into upstream's More tabs menu, keeping the shown tab in view and sharing the spare width, and moves a picked one to the last place in view (%s)",
		async (direction) =>
		{
			registerKinds("links", "terminal");
			const kept: string[] = [];
			function PreviewPane()
			{
				const [active, setActive] = useState("a");
				const pages = useMemo<PublishedPages>(
					() => (
					{
						tabs: [
							{
								id: "a",
								label: "a",
								icon: undefined,
								detail: undefined,
								preview: true,
							},
						],
						activeId: active,
						showPaneTab: false,
						activate: setActive,
						close: () =>
						{
						},
						closeMany: () =>
						{
						},
						reorder: () =>
						{
						},
						keep: (id) =>
						{
							kept.push(id);
						},
						renderTabMenuItems: () => null,
					}),
					[active],
				);
				usePublishPages("files", pages);
				return <p>files body</p>;
			}
			unregisters.push(
				registerPane(
					"files",
					{
						title: "files",
						publishesPages: true,
						render: () => <PreviewPane />,
					},
				),
			);
			// Upstream's vtb geometry: 120px pills 4px apart in a 260px tablist, so only two of three fit; a tab's
			// stretch widens it, and an RTL list lays the tabs out from its right edge.
			const widthOf = (box: Element) => 120 + (Number(box.getAttribute("data-vtb-stretch")) || 0);
			vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement)
			{
				return this.dataset["vtbId"] === undefined ? 0 : widthOf(this);
			});
			vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement)
			{
				const parent = this.parentElement;
				if (this.dataset["vtbId"] === undefined || parent === null) return 0;
				const siblings = [...parent.children].filter((box) => box.hasAttribute("data-vtb-id"));
				const start =
					4 + siblings.slice(0, siblings.indexOf(this)).reduce((sum, box) => sum + widthOf(box) + 4, 0);
				return parent.style.direction === "rtl" ? 260 - start - widthOf(this) : start;
			});
			vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement)
			{
				return this.getAttribute("role") === "tablist" ? 260 : 0;
			});
			renderControls();
			for (const kind of ["links", "terminal"])
			{
				fireEvent.click(
					screen.getByRole(
						"button",
						{
							name: `Toggle ${kind}`,
						},
					),
				);
				await settle();
				const list = document.querySelector<HTMLElement>('[role="tablist"]');
				if (list !== null) list.style.direction = direction;
			}
			const add = addButton();
			if (add === undefined) throw new Error("no + button");
			fireEvent.click(add);
			await settle();
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name: "Files",
					},
				),
			);
			await settle();
			const hiddenTabs = () =>
				[...document.querySelectorAll("[data-vtb-hidden]")].map((box) => box.getAttribute("data-vtb-id"));
			const stretched = () =>
				[...document.querySelectorAll<HTMLElement>("[data-vtb-stretch]")].map((box) => [
					box.dataset["vtbId"],
					box.dataset["vtbStretch"],
					box.style.minWidth,
				]);
			const more = () =>
				screen.queryByRole(
					"button",
					{
						name: "More tabs",
					},
				);
			const openMore = async () =>
			{
				const trigger = more();
				if (trigger === null) throw new Error("no More tabs button");
				fireEvent.click(trigger);
				await settle();
				return screen.getAllByRole("menuitem");
			};
			const atEnd =
			{
				hidden: hiddenTabs(),
				stretched: stretched(),
				menu: (await openMore()).map((row) => row.textContent),
			};
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name: "links",
					},
				),
			);
			await settle();
			const picked =
			{
				tabs: stripTabs(),
				hidden: hiddenTabs(),
				stretched: stretched(),
				stored: loadSidePanelTabs("side-panel"),
			};
			await openMore();
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name: "a",
					},
				),
			);
			await settle();
			const pickedPreview =
			{
				tabs: stripTabs(),
				hidden: hiddenTabs(),
				kept,
				announced: announced(),
			};
			const [row] = await openMore();
			if (row === undefined) throw new Error("no More tabs row");
			fireEvent.keyDown(
				row,
				{
					key: "Delete",
				},
			);
			await settle();

			expect(
				{
					atEnd,
					picked,
					pickedPreview,
					closed:
					{
						tabs: stripTabs(),
						hidden: hiddenTabs(),
						stretched: stretched(),
						more: more(),
					},
				},
			).toStrictEqual(
				{
					atEnd:
					{
						hidden: ["links"],
						stretched: [
							["terminal", "8", "128px"],
							["file:a", "8", "128px"],
						],
						menu: ["links"],
					},
					picked:
					{
						tabs: [
							["terminal", false],
							["links", true],
							["a, preview", false],
						],
						hidden: ["file:a"],
						stretched: [
							["terminal", "8", "128px"],
							["links", "8", "128px"],
						],
						stored:
						{
							tabs: ["terminal", "links", "files"],
							order: ["terminal", "links", "file:a", "files"],
							active: "links",
							hidden: false,
							groups: [],
						},
					},
					pickedPreview:
					{
						tabs: [
							["terminal", false],
							["a, preview", true],
							["links", false],
						],
						hidden: ["links"],
						kept: [],
						announced: "Side panel shown",
					},
					closed:
					{
						tabs: [
							["terminal", false],
							["a, preview", true],
						],
						hidden: [],
						stretched: [],
						more: null,
					},
				},
			);
		},
	);

	it("offers Side chat after Files and Expand chat last, each closing the empty panel before it runs, and shows an open side chat as a page tab", async () =>
	{
		registerKinds("changes", "files", "links");
		const onOpenSideChat = vi.fn<() => void>();
		const onExpandChat = vi.fn<() => void>();
		renderControls(
			{},
			{
				onOpenSideChat,
				onExpandChat,
			},
		);
		fireEvent.click(sidePanelToggle());
		await settle();
		const rows = launcherRows();
		const body = launcherBody();
		const add = addButton();
		if (add === undefined) throw new Error("no + button");
		fireEvent.click(add);
		await settle();
		const addMenu =
		{
			label: screen.getByRole("menu").getAttribute("aria-label"),
			rows: menuRows(),
		};
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		await settle();
		const sideChatGlyph = screen
			.getAllByRole("list")
			.flatMap((list) => within(list).getAllByRole("button"))
			.find((row) => row.textContent.startsWith("Side chat"))
			?.querySelector("svg")
			?.classList.contains("lucide-messages-square");
		pick("Side chat");
		await settle();
		const afterSideChat = regions();
		fireEvent.click(sidePanelToggle());
		await settle();
		pick("Expand chat");
		await settle();

		expect(
			{
				rows,
				body,
				addMenu,
				sideChatGlyph,
				afterSideChat,
				afterExpand: regions(),
				calls: [onOpenSideChat.mock.calls.length, onExpandChat.mock.calls.length],
			},
		).toStrictEqual(
			{
				rows: [
					["Changes", null],
					["Files", null],
					["Side chat", null],
					["Links", null],
					["Expand chat", null],
				],
				body:
				{
					role: null,
					wrappers: [
						"flex h-full flex-col",
						"grid h-full grid-cols-1 place-items-center overflow-auto p-6",
						"flex w-70 max-w-full flex-col gap-1",
					],
					groups: [
						["list", "Open in the side panel", null],
						["separator", null, "Separator"],
						["list", null, null],
					],
				},
				addMenu:
				{
					label: "New tab",
					rows: ["Changes⌃Control⇧ShiftD", "Files⇧Shift⌘CommandF", "Links", "─", "Side chat⌘Command;"],
				},
				sideChatGlyph: true,
				afterSideChat: [],
				afterExpand: [],
				calls: [1, 1],
			},
		);

		cleanup();
		installLocalStorage();
		resetSideChatStore();
		await preloadSideChatPanel();
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Promise<Response>(() =>
					{
						// Never answers, so the side chat stays working.
					}),
			),
		);
		const id = "side-panel";
		const strip = () =>
			[...document.querySelectorAll<HTMLElement>("[data-vtb-id]")].map((box) => [
				box.dataset["vtbId"],
				box.querySelector("[data-vtb-label]")?.textContent,
				box.dataset["selected"] === "true",
			]);
		const change = async (run: () => void) =>
		{
			act(run);
			await settle();
			await nextFrame();
			return strip();
		};
		render(
			<SettingsProvider>
				<ToastProvider>
					<TileHost sessionId={id}>
						<SessionPaneControls
							facts={{}}
							onOpenSideChat={() =>
							{
								openSideChat(id);
							}}
						/>
						<button type="button">Opener</button>
						<SideChat sessionId={id} messageCount={7} />
					</TileHost>
				</ToastProvider>
			</SettingsProvider>,
		);
		await settle();
		fireEvent.click(sidePanelToggle());
		await settle();
		pick("Side chat");
		await settle();
		await nextFrame();
		const opened =
		{
			strip: strip(),
			regions: regions(),
			tablists: screen.getAllByRole("tablist").map((list) => list.getAttribute("aria-label")),
			icon: document.querySelector("[data-vtb-lead] svg")?.classList.contains("lucide-messages-square"),
			question: document.activeElement?.getAttribute("aria-label"),
			menu: await openTabMenu("Side chat"),
		};
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		const working = await change(() =>
		{
			void askSideChat(id, "Still thinking?");
		});
		const question = () =>
			screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Side chat prompt",
				},
			);
		// The unsent question and its caret, which a remounted input keeps at the end.
		const draft = () => [question().value, question().selectionStart];
		fireEvent.change(
			question(),
			{
				target:
				{
					value: "Half a thought",
				},
			},
		);
		await change(() =>
		{
			fireEvent.click(addButton() ?? document.body);
		});
		await clickRow("Links");
		const behind = strip();
		// An excerpt, and the shortcut, bring a covered side chat to the front; hiding the panel keeps its thread.
		const excerpted = await change(() =>
		{
			openSideChatWithContext(id, "an excerpt");
		});
		const draftAfterTab = draft();
		await change(() =>
		{
			fireEvent.click(sidePanelToggle());
		});
		const hidden =
		{
			regions: regions(),
			open: getSideChat(id).open,
			questions: getSideChat(id).entries.map(({question}) => question),
		};
		// Only a request for the side chat itself moves focus into its box; showing the panel again leaves it be.
		const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
		await change(() =>
		{
			sidePanelToggle().focus();
			fireEvent.click(sidePanelToggle());
		});
		const focusAfterShow = [focused(), question().value];
		await change(() =>
		{
			fireEvent.click(sidePanelToggle());
		});
		const toggled = await change(() =>
		{
			toggleSideChat(id);
		});
		const focusAfterShortcut = focused();
		const draftAfterHide = draft();
		// Hiding the panel with focus in the box gives it back to the opener, and showing it leaves it there.
		await change(() =>
		{
			fireEvent.click(sidePanelToggle());
		});
		await change(() =>
		{
			screen.getByText("Opener").focus();
			toggleSideChat(id);
		});
		const focusAroundHide = [focused()];
		await change(() =>
		{
			fireEvent.click(sidePanelToggle());
		});
		focusAroundHide.push(focused());
		await change(() =>
		{
			fireEvent.click(sidePanelToggle());
		});
		focusAroundHide.push(focused());
		await change(() =>
		{
			fireEvent.click(tabNamed("links"));
			tabNamed("links").focus();
		});
		await change(() =>
		{
			fireEvent.click(tabNamed("Side chat, Working"));
		});
		const focusAfterTab = focused();
		const menuBeforeRename = await openTabMenu("Side chat, Working");
		await clickRow("Rename");
		const renameField = await screen.findByRole<HTMLInputElement>(
			"combobox",
			{
				name: "Rename tab",
			},
		);
		const renamed = await change(() =>
		{
			fireEvent.change(
				renameField,
				{
					target:
					{
						value: " Naming ",
					},
				},
			);
			fireEvent.keyDown(
				renameField,
				{
					key: "Enter",
				},
			);
		});
		// Closing a side chat that is still working asks first; Cancel leaves its tab as it was.
		const closeQuestion = () => screen.queryByRole("alertdialog")?.textContent;
		const answerCloseQuestion = async (name: string) =>
			change(() =>
			{
				fireEvent.click(
					screen.getByRole(
						"button",
						{
							name,
						},
					),
				);
			});
		const pressDelete = async () =>
			change(() =>
			{
				fireEvent.keyDown(
					tabNamed("Naming, Working"),
					{
						key: "Delete",
					},
				);
			});
		const asked = [await pressDelete(), closeQuestion()];
		const cancelled = [await answerCloseQuestion("Cancel"), closeQuestion(), focused()];
		await openTabMenu("links");
		await clickRow("Close other tabs");
		const askedByOthers = closeQuestion();
		const cancelledOthers = await answerCloseQuestion("Cancel");
		await pressDelete();
		const closed = await answerCloseQuestion("Close tab");
		const afterClose = getSideChat(id).open;
		const reopened = await change(() =>
		{
			openSideChat(id);
		});
		const draftAfterClose = draft();
		await change(() =>
		{
			fireEvent.click(tabNamed("links"));
		});
		const uncovered = await change(() =>
		{
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			fireEvent.click(screen.getByLabelText("Close links"));
		});
		const focusAfterUncovered = focused();
		// The move remounts the side chat, whose box had focus: focus goes to the moved tab, not back to the opener.
		await change(() =>
		{
			fireEvent.click(addButton() ?? document.body);
		});
		await clickRow("Links");
		// Coming up from hidden, the side chat notes what had focus.
		await change(() =>
		{
			fireEvent.click(sidePanelToggle());
		});
		await change(() =>
		{
			screen
				.getByRole(
					"button",
					{
						name: "Opener",
					},
				)
				.focus();
			openSideChat(id);
		});
		const beforeMove = focused();
		await openMoveTo("Side chat");
		await clickRow("Below side panel");
		await nextFrame();
		const sideChatMoved =
		{
			groups: loadSidePanelTabs(id)?.groups,
			focus: [beforeMove, focusedTab()],
		};
		// On the way back its tile closes too.
		act(() =>
		{
			question().focus();
		});
		await openMoveTo("Side chat");
		await clickRow("Side panel");
		await nextFrame();
		const sideChatBack =
		{
			strip: strip(),
			focus: focusedTab(),
		};
		const closedFromStore = await change(() =>
		{
			closeSideChat(id);
		});
		// A press on the tab's small x leaves focus in the side chat, so closing gives it back to the opener.
		await change(() =>
		{
			screen.getByText("Opener").focus();
			openSideChat(id);
		});
		const focusAroundX = [focused()];
		const closedByX = await change(() =>
		{
			const close = screen.getByLabelText("Close Side chat");
			// As in a browser, a press nothing prevents moves focus.
			if (fireEvent.mouseDown(close)) close.focus();
			fireEvent.click(close);
		});
		focusAroundX.push(focused());

		const chat = "chat:side-chat:side-panel";
		const CLOSE_QUESTION = "Close 1 tab?This stops a side chat that is still working.CancelClose tab";
		expect(
			{
				opened,
				working,
				behind,
				excerpted,
				hidden,
				toggled,
				menuBeforeRename,
				renamed,
				asked,
				cancelled,
				askedByOthers,
				cancelledOthers,
				closed,
				afterClose,
				reopened,
				uncovered,
				sideChatMoved,
				sideChatBack,
				closedFromStore,
				closedByX,
				focusAroundX,
				drafts: [draftAfterTab, draftAfterHide, draftAfterClose],
				focus: [focusAfterShow, focusAfterShortcut, focusAroundHide, focusAfterTab, focusAfterUncovered],
			},
		).toStrictEqual(
			{
				opened:
				{
					strip: [[chat, "Side chat", true]],
					regions: ["Side panel", "Notifications"],
					tablists: ["Side panel tabs"],
					icon: true,
					question: "Side chat prompt",
					menu: ["Close tab", "─", "Rename", "Undock side chat", "Open in new window", "─", "Move to"],
				},
				working: [[chat, "Side chat, Working", true]],
				behind: [
					[chat, "Side chat, Working", false],
					["links", "links", true],
				],
				excerpted: [
					[chat, "Side chat, Working", true],
					["links", "links", false],
				],
				hidden:
				{
					regions: ["Notifications"],
					open: true,
					questions: ["Still thinking?"],
				},
				toggled: excerpted,
				menuBeforeRename: [
					"Close tab",
					"Close other tabs",
					"Close tabs to the right",
					"Close all tabs",
					"─",
					"Rename",
					"Undock side chat",
					"Open in new window",
					"─",
					"Reorder",
					"Move to",
				],
				renamed: [
					[chat, "Naming, Working", true],
					["links", "links", false],
				],
				asked: [renamed, CLOSE_QUESTION],
				cancelled: [renamed, undefined, "Side chat prompt"],
				askedByOthers: CLOSE_QUESTION,
				cancelledOthers: [
					[chat, "Naming, Working", false],
					["links", "links", true],
				],
				closed: [["links", "links", true]],
				afterClose: false,
				reopened: [
					["links", "links", false],
					[chat, "Side chat", true],
				],
				uncovered: [[chat, "Side chat", true]],
				sideChatMoved:
				{
					groups: [
						{
							tile: "side-chat",
							front: "side-chat",
							tabs: ["side-chat"],
						},
					],
					focus: ["Side chat prompt", chat],
				},
				sideChatBack:
				{
					strip: [
						["links", "links", false],
						[chat, "Side chat", true],
					],
					focus: chat,
				},
				closedFromStore: [["links", "links", true]],
				closedByX: [["links", "links", true]],
				focusAroundX: ["Side chat prompt", "Opener"],
				drafts: [
					["Half a thought", 14],
					["Half a thought", 14],
					["", 0],
				],
				focus: [
					["Side panel", "Half a thought"],
					"Side chat prompt",
					["Side chat prompt", "Opener", "Opener"],
					"Side chat prompt",
					"Side chat prompt",
				],
			},
		);
	});
});
