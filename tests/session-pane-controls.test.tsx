// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {SettingsProvider} from "../src/components/settings-provider";
import {SessionPaneControls} from "../src/components/session-pane-controls";
import {type SidePanelFacts, sidePanelItems} from "../src/components/side-panel-items";
import type {PaneKind} from "../src/lib/pane-layout";
import {installLocalStorage} from "./fake-storage";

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
		).map((item) => [item.kind, item.badge ?? null]);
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
		<SettingsProvider>
			<TileHost sessionId="side-panel">
				<SessionPaneControls facts={facts} {...actions} />
			</TileHost>
		</SettingsProvider>,
	);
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

function launcherRows(): Array<[string, string | null]>
{
	const lists = screen.queryAllByRole("list");
	return lists.flatMap((list) =>
		within(list)
			.getAllByRole("button")
			.map((row): [string, string | null] => [
				row.querySelector(".truncate")?.textContent ?? "",
				row.querySelector("[data-cds=Counter]")?.textContent ?? null,
			]),
	);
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
	it("opens the side panel on its launcher and closes it again from the toggle", async () =>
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
			rows: launcherRows(),
		};
		fireEvent.click(sidePanelToggle());
		await settle();

		expect(
			{
				closed,
				open,
				reclosed:
				{
					expanded: sidePanelToggle().getAttribute("aria-expanded"),
					regions: regions(),
				},
			},
		).toStrictEqual(
			{
				closed:
				{
					buttons: ["Side panel"],
					expanded: "false",
				},
				open:
				{
					expanded: "true",
					shuts: true,
					inPane: "launcher",
					lastInPaneHeader: true,
					focused: true,
					regions: ["Side panel"],
					rows: [
						["Changes", null],
						["Files", null],
						["Background tasks", "2"],
						["Links", null],
					],
				},
				reclosed:
				{
					expanded: "false",
					regions: [],
				},
			},
		);
	});

	it("turns the launcher into the picked pane, and only focuses a pane that is already open", async () =>
	{
		registerKinds("links", "terminal");
		renderControls();
		fireEvent.click(sidePanelToggle());
		await settle();
		pick("Links");
		await settle();
		const picked =
		{
			expanded: sidePanelToggle().getAttribute("aria-expanded"),
			regions: regions(),
		};
		fireEvent.click(sidePanelToggle());
		await settle();
		const beside = regions();
		pick("Links");
		await settle();

		expect(
			{
				picked,
				beside,
				repicked: regions(),
			},
		).toStrictEqual(
			{
				picked:
				{
					expanded: "false",
					regions: ["links"],
				},
				beside: ["links", "Side panel"],
				repicked: ["links"],
			},
		);
	});

	it("offers Side chat after Files and Expand chat last, each closing the launcher before it runs", async () =>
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
				sideChatGlyph: true,
				afterSideChat: [],
				afterExpand: [],
				calls: [1, 1],
			},
		);
	});
});
