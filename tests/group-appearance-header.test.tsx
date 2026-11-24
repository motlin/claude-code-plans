// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";

import type {ProjectReorder} from "../src/components/sidebar/project-group-header";
import {DEFAULTS, SettingsContext} from "../src/components/settings-context";
import {GroupSection} from "../src/components/sidebar/session-group-section";
import {type SidebarSessionRow, toGroupRow} from "../src/components/sidebar/sidebar-session-row";
import {ToastProvider} from "../src/components/toast";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import {readProjectAppearance} from "../src/lib/project-appearance-store";
import {readSessionGroupState} from "../src/lib/session-group-store";
import {DEFAULT_SESSION_LIST_PREFS, type SessionGroup} from "../src/lib/session-groups";
import {installLocalStorage} from "./fake-storage";

const GROUPS_KEY = "ccp-session-groups";
const PROJECT_APPEARANCE_KEY = "ccp-project-appearance";

/** Folder sections only exist while Recents is grouped by Folder. */
const FOLDER_SETTINGS =
{
	settings:
	{
		...DEFAULTS,
		sessionListPrefs:
		{
			...DEFAULT_SESSION_LIST_PREFS,
			groupBy: "project",
		},
	},
	loaded: true,
	setSetting: () => undefined,
	setVerbosity: () => undefined,
	resetAll: () => undefined,
} as const;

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

async function renderSection(
	key: string,
	label: string,
	rows: SidebarSessionRow[] = [],
	projectReorder: ProjectReorder | null = null,
)
{
	const group: SessionGroup<SidebarSessionRow> =
	{
		key,
		label,
		rows,
		hiddenCount: 0,
		revealCount: 0,
		hiddenAwaiting: false,
		canShowLess: false,
		nested: new Map(),
		allNested: new Map(),
		pageSize: 20,
		extraRevealed: 0,
		sorted: rows,
		headOf: new Map(),
	};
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
			writesEnabled: false,
		},
	);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<SettingsContext.Provider value={FOLDER_SETTINGS}>
						<ToastProvider>
							<GroupSection
								group={group}
								expanded
								activeItemId={null}
								filterSlot={null}
								onReveal={() =>
								{
								}}
								projectReorder={projectReorder}
							/>
						</ToastProvider>
					</SettingsContext.Provider>
				</QueryClientProvider>
			),
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute,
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
}

/** The header's appearance mark, as `icon/color` (`-` when unset), or null without one. */
function headerMark(): string | null
{
	const mark = document.querySelector("[data-sidebar-group-label] [data-group-appearance]");
	if (mark === null) return null;
	return `${mark.getAttribute("data-group-icon") ?? "-"}/${mark.getAttribute("data-group-color") ?? "-"}`;
}

async function openAppearanceSubmenu(label: string): Promise<HTMLElement>
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: `More options for ${label}`,
			},
		),
	);
	await flush();
	const trigger = await waitFor(() =>
		screen.getByRole(
			"menuitem",
			{
				name: "Icon and color",
			},
		),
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
	await flush();
	const menus = screen.getAllByRole("menu");
	expect(menus).toHaveLength(2);
	return menus[1]!;
}

function submenuOutline(menu: HTMLElement): string[]
{
	return [...menu.querySelectorAll('[role="menuitemradio"], [role="separator"]')].map((node) =>
		node.getAttribute("role") === "separator"
			? "---"
			: `${node.textContent} (${node.getAttribute("aria-checked") ?? ""})`,
	);
}

function radio(menu: HTMLElement, label: string): HTMLElement
{
	const item = [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
		(node) => node.textContent === label,
	);
	if (item === undefined) throw new Error(`No radio ${label}`);
	return item;
}

function projectRow(id: string): SidebarSessionRow
{
	return toGroupRow(
		{
			id,
			title: `Session ${id}`,
			mtime: "2026-09-28T10:00:00.000Z",
			created: "2026-09-28T09:00:00.000Z",
			project: "-projects-foo",
			projectName: "foo",
			messageCount: 4,
			archived: false,
			state: "ended",
			bucket: "done",
			liveAgentCount: 0,
			unseen: false,
			blockedSince: null,
		},
	);
}

beforeEach(() =>
{
	installLocalStorage();
});

afterEach(() =>
{
	cleanup();
});

describe("section header appearance", () =>
{
	it("renders a custom group's icon and color on its header", async () =>
	{
		localStorage.setItem(
			GROUPS_KEY,
			JSON.stringify(
				{
					groups: [
						{
							id: "cg-blog",
							name: "Blog",
							icon: "rocket",
							color: "blue",
						},
					],
					assignments: {},
					order: {},
				},
			),
		);
		await renderSection("custom-cg-blog", "Blog");

		expect(headerMark()).toBe("rocket/blue");
	});

	it("renders a color-only custom group as a colored dot", async () =>
	{
		localStorage.setItem(
			GROUPS_KEY,
			JSON.stringify(
				{
					groups: [
						{
							id: "cg-blog",
							name: "Blog",
							color: "pink",
						},
					],
					assignments: {},
					order: {},
				},
			),
		);
		await renderSection("custom-cg-blog", "Blog");

		expect(headerMark()).toBe("-/pink");
	});

	it("renders no mark for a group without an appearance", async () =>
	{
		localStorage.setItem(
			GROUPS_KEY,
			JSON.stringify(
				{
					groups: [
						{
							id: "cg-blog",
							name: "Blog",
						},
					],
					assignments: {},
					order: {},
				},
			),
		);
		await renderSection("custom-cg-blog", "Blog");

		expect(headerMark()).toBeNull();
	});

	it("renders a project section's appearance from the projects map", async () =>
	{
		localStorage.setItem(
			PROJECT_APPEARANCE_KEY,
			JSON.stringify(
				{
					"project-alpha":
					{
						icon: "code",
						color: "green",
					},
				},
			),
		);
		await renderSection("project-alpha", "alpha");

		expect(headerMark()).toBe("code/green");
	});

	it("gives date sections no appearance menu", async () =>
	{
		await renderSection("date-today", "Today");

		expect(
			screen.queryByRole(
				"button",
				{
					name: "More options for Today",
				},
			),
		).toBeNull();
	});

	it("disables the Other section's New session with upstream's place-unknown reason", async () =>
	{
		await renderSection("project-__no_project__", "Other");

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "More options for Other",
				},
			),
		);
		await flush();
		const item = await waitFor(() => screen.getAllByRole("menuitem")[0]!);
		expect(
			{
				label: item.textContent,
				disabled: item.getAttribute("aria-disabled"),
				reason: document.getElementById(item.getAttribute("aria-describedby") ?? "")?.textContent,
			},
		).toStrictEqual(
			{
				label: "New session",
				disabled: "true",
				reason: "Where these sessions run isn’t known, so there’s nowhere to start a new one.",
			},
		);
	});
});

describe("appearance picker", () =>
{
	it("lists icons and colors with the current choices checked", async () =>
	{
		localStorage.setItem(
			GROUPS_KEY,
			JSON.stringify(
				{
					groups: [
						{
							id: "cg-blog",
							name: "Blog",
							icon: "star",
						},
					],
					assignments: {},
					order: {},
				},
			),
		);
		await renderSection("custom-cg-blog", "Blog");

		expect(submenuOutline(await openAppearanceSubmenu("Blog"))).toEqual([
			"None (false)",
			"Folder (false)",
			"Star (true)",
			"Heart (false)",
			"Flag (false)",
			"Bookmark (false)",
			"Bolt (false)",
			"Code (false)",
			"Bug (false)",
			"Rocket (false)",
			"Book (false)",
			"Briefcase (false)",
			"Home (false)",
			"---",
			"Default (true)",
			"Gray (false)",
			"Red (false)",
			"Orange (false)",
			"Yellow (false)",
			"Green (false)",
			"Teal (false)",
			"Blue (false)",
			"Purple (false)",
			"Pink (false)",
		]);
	});

	it("sets and clears a custom group's icon and color", async () =>
	{
		localStorage.setItem(
			GROUPS_KEY,
			JSON.stringify(
				{
					groups: [
						{
							id: "cg-blog",
							name: "Blog",
						},
					],
					assignments: {},
					order: {},
				},
			),
		);
		await renderSection("custom-cg-blog", "Blog");

		const submenu = await openAppearanceSubmenu("Blog");
		fireEvent.click(radio(submenu, "Rocket"));
		await flush();
		fireEvent.click(radio(submenu, "Purple"));
		await flush();
		const set =
		{
			stored: readSessionGroupState().groups,
			mark: headerMark(),
		};
		fireEvent.click(radio(submenu, "None"));
		await flush();

		expect(
			{
				set,
				cleared: readSessionGroupState().groups,
				mark: headerMark(),
			},
		).toStrictEqual(
			{
				set:
				{
					stored: [
						{
							id: "cg-blog",
							name: "Blog",
							icon: "rocket",
							color: "purple",
						},
					],
					mark: "rocket/purple",
				},
				cleared: [
					{
						id: "cg-blog",
						name: "Blog",
						color: "purple",
					},
				],
				mark: "-/purple",
			},
		);
	});

	it("sets a project section's appearance in the projects map", async () =>
	{
		await renderSection("project-alpha", "alpha");

		const submenu = await openAppearanceSubmenu("alpha");
		fireEvent.click(radio(submenu, "Bug"));
		await flush();

		expect(
			{
				stored: readProjectAppearance(),
				mark: headerMark(),
			},
		).toStrictEqual(
			{
				stored:
				{
					"project-alpha":
					{
						icon: "bug",
					},
				},
				mark: "bug/-",
			},
		);
	});
});

/** The open header menu's items and separators, disabled items with their reason. */
async function menuOutline(label: string): Promise<string[]>
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: `More options for ${label}`,
			},
		),
	);
	await flush();
	const menu = await waitFor(() => screen.getByRole("menu"));
	return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((node) =>
	{
		if (node.getAttribute("role") === "separator") return "---";
		const reason = document.getElementById(node.getAttribute("aria-describedby") ?? "")?.textContent;
		return node.getAttribute("aria-disabled") === "true"
			? `${node.textContent} (${reason ?? ""})`
			: node.textContent;
	});
}

describe("folder section header menu", () =>
{
	it("lists upstream's live folder outline, with only the callable Move up / Move down / Sort A to Z in their own group", async () =>
	{
		const calls: string[] = [];
		const call = (name: string) => () =>
		{
			calls.push(name);
		};
		const rows = [projectRow("s1"), projectRow("s2")];
		const outlineOf = async (projectReorder: ProjectReorder) =>
		{
			await renderSection("project-foo", "foo", rows, projectReorder);
			const outline = await menuOutline("foo");
			cleanup();
			return outline;
		};
		const middle = await outlineOf(
			{
				onMoveUp: call("up"),
				onMoveDown: call("down"),
			},
		);
		const first = await outlineOf(
			{
				onMoveDown: call("down"),
			},
		);
		const lastStored = await outlineOf(
			{
				onMoveUp: call("up"),
				onReset: call("reset"),
			},
		);
		const lone = await outlineOf({});
		await renderSection(
			"project-foo",
			"foo",
			rows,
			{
				onMoveUp: call("up"),
				onMoveDown: call("down"),
				onReset: call("reset"),
			},
		);
		for (const name of ["Move up", "Move down", "Sort A to Z"])
		{
			await menuOutline("foo");
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name,
					},
				),
			);
			await flush();
		}

		expect(
			{
				middle,
				first,
				lastStored,
				lone,
				calls,
			},
		).toStrictEqual(
			{
				middle: [
					"New session (Where these sessions run isn’t known, so there’s nowhere to start a new one.)",
					"---",
					"Move up",
					"Move down",
					"---",
					"Select all (Select all needs at least two visible sessions in this group.)",
					"Group byFolder",
					"Collapse all",
					"Expand all (Everything is already expanded.)",
					"---",
					"Icon and color",
					"---",
					"Archive all (2)",
					"Delete (This group is made automatically, so it can’t be deleted.)",
				],
				first: [
					"New session (Where these sessions run isn’t known, so there’s nowhere to start a new one.)",
					"---",
					"Move down",
					"---",
					"Select all (Select all needs at least two visible sessions in this group.)",
					"Group byFolder",
					"Collapse all",
					"Expand all (Everything is already expanded.)",
					"---",
					"Icon and color",
					"---",
					"Archive all (2)",
					"Delete (This group is made automatically, so it can’t be deleted.)",
				],
				lastStored: [
					"New session (Where these sessions run isn’t known, so there’s nowhere to start a new one.)",
					"---",
					"Move up",
					"Sort A to Z",
					"---",
					"Select all (Select all needs at least two visible sessions in this group.)",
					"Group byFolder",
					"Collapse all",
					"Expand all (Everything is already expanded.)",
					"---",
					"Icon and color",
					"---",
					"Archive all (2)",
					"Delete (This group is made automatically, so it can’t be deleted.)",
				],
				lone: [
					"New session (Where these sessions run isn’t known, so there’s nowhere to start a new one.)",
					"---",
					"Select all (Select all needs at least two visible sessions in this group.)",
					"Group byFolder",
					"Collapse all",
					"Expand all (Everything is already expanded.)",
					"---",
					"Icon and color",
					"---",
					"Archive all (2)",
					"Delete (This group is made automatically, so it can’t be deleted.)",
				],
				calls: ["up", "down", "reset"],
			},
		);
	});

	it("offers upstream's live outline on Other, with Delete disabled and no Move or Sort items", async () =>
	{
		await renderSection("project-__no_project__", "Other", [projectRow("s1"), projectRow("s2")]);

		const outline = await menuOutline("Other");

		expect(outline).toStrictEqual([
			"New session (Where these sessions run isn’t known, so there’s nowhere to start a new one.)",
			"---",
			"Select all (Select all needs at least two visible sessions in this group.)",
			"Group byFolder",
			"Collapse all",
			"Expand all (Everything is already expanded.)",
			"---",
			"Icon and color",
			"---",
			"Archive all (2)",
			"Delete (This group is made automatically, so it can’t be deleted.)",
		]);
	});

	it("asks to confirm Archive all with the section's name", async () =>
	{
		await renderSection("project-foo", "foo", [projectRow("s1"), projectRow("s2")]);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "More options for foo",
				},
			),
		);
		await flush();
		fireEvent.click(
			await waitFor(() =>
				screen.getByRole(
					"menuitem",
					{
						name: "Archive all (2)",
					},
				),
			),
		);
		await flush();

		// Base UI moves initial focus a frame after the dialog mounts.
		const dialog = await waitFor(() =>
		{
			const found = screen.getByRole("alertdialog");
			if (!found.contains(document.activeElement)) throw new Error("the dialog has not taken focus yet");
			return found;
		});
		const describedBy = dialog.getAttribute("aria-describedby");

		expect(
			{
				title: dialog.querySelector("h2")?.textContent,
				description: describedBy === null ? null : document.getElementById(describedBy)?.textContent,
				buttons: Array.from(dialog.querySelectorAll("button"), (button) => button.textContent),
				focused: document.activeElement?.textContent,
			},
		).toStrictEqual(
			{
				title: "Archive all sessions in “foo”?",
				description: "2 sessions will be archived.",
				buttons: ["Cancel", "Archive all"],
				focused: "Archive all",
			},
		);
	});
});
