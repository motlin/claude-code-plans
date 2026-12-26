// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {GroupSection} from "../src/components/sidebar/session-group-section";
import {type SidebarSessionRow, toGroupRow} from "../src/components/sidebar/sidebar-session-row";
import {ToastProvider} from "../src/components/toast";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import {ProjectListResponse, projectsQueryOptions} from "../src/lib/api/projects";
import type {SessionListItem} from "../src/lib/api/sessions";
import {takePendingHomeLaunchFolder} from "../src/lib/home-composer-focus";
import {assignLaunchedSession, readSessionGroupState, setPendingLaunchGroup} from "../src/lib/session-group-store";
import type {SessionGroup} from "../src/lib/session-groups";
import {readSidebarSections} from "../src/lib/sidebar-sections";
import {DEFAULT_SIDEBAR_STATE, readSidebarState, writeSidebarState} from "../src/lib/sidebar-store";
import {installLocalStorage} from "./fake-storage";

const GROUPS_KEY = "ccp-session-groups";
const GROUPS = [
	{
		id: "cg-blog",
		name: "Blog",
	},
	{
		id: "cg-gtd",
		name: "GTD",
	},
	{
		id: "cg-alpha",
		name: "Alpha",
	},
];

function project(id: string, name: string, projectPath: string | null)
{
	return {
		id,
		name,
		projectPath,
		sessionCount: 1,
		memoryCount: 0,
		planCount: 0,
		taskCount: 0,
		activeCount: 0,
		lastSessionCreatedAt: 0,
		lastActivity: "2026-10-01T00:00:00Z",
	};
}

const PROJECTS = [project("-projects-alpha", "alpha", "/p/alpha"), project("-projects-beta", "beta", "/p/beta")];

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

function listItem(id: string, overrides: Partial<SessionListItem> = {}): SessionListItem
{
	return {
		id,
		title: `Session ${id}`,
		mtime: "2026-09-28T10:00:00.000Z",
		created: "2026-09-28T09:00:00.000Z",
		project: "-projects-alpha",
		projectName: "alpha",
		messageCount: 4,
		archived: false,
		state: "ended",
		bucket: "done",
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
		...overrides,
	};
}

function storeGroups(assignments: Record<string, string> = {})
{
	localStorage.setItem(
		GROUPS_KEY,
		JSON.stringify(
			{
				groups: GROUPS,
				assignments,
				order: {},
			},
		),
	);
}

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

async function renderGroup(groupId: string, rows: SidebarSessionRow[] = [])
{
	const name = GROUPS.find((entry) => entry.id === groupId)?.name ?? groupId;
	const group: SessionGroup<SidebarSessionRow> =
	{
		key: `custom-${groupId}`,
		label: name,
		rows,
		hiddenCount: 0,
		revealCount: 0,
		hiddenRows: [],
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
	queryClient.setQueryData(projectsQueryOptions().queryKey, ProjectListResponse.parse(PROJECTS));
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ToastProvider>
						<GroupSection
							group={group}
							expanded
							activeItemId={null}
							filterSlot={null}
							manualIds={GROUPS.map((entry) => entry.id)}
							onReveal={() =>
							{
							}}
						/>
					</ToastProvider>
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

async function openHeaderMenu(name: string): Promise<HTMLElement>
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: `More options for ${name}`,
			},
		),
	);
	await flush();
	return await waitFor(() => screen.getByRole("menu"));
}

function menuOutline(menu: HTMLElement): string[]
{
	return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((node) =>
		node.getAttribute("role") === "separator" ? "---" : node.textContent,
	);
}

function menuItem(menu: HTMLElement, label: string): HTMLElement
{
	const item = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
		(node) => node.textContent === label,
	);
	if (item === undefined) throw new Error(`No menu item ${label}`);
	return item;
}

async function choose(name: string, label: string)
{
	const menu = await openHeaderMenu(name);
	fireEvent.click(menuItem(menu, label));
	await flush();
}

/** The manual sections' names, in section order. */
function groupNames(): string[]
{
	return readSidebarSections().flatMap((section) => (section.kind === "manual" ? [section.name] : []));
}

/** Each manual section's stored `shown`, by name. */
function sectionsShown(): Record<string, boolean>
{
	return Object.fromEntries(
		readSidebarSections().flatMap((section) => (section.kind === "manual" ? [[section.name, section.shown]] : [])),
	);
}

beforeEach(() =>
{
	installLocalStorage();
	fetchMock.mockReset();
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() =>
{
	cleanup();
	takePendingHomeLaunchFolder();
	setPendingLaunchGroup(null);
	vi.unstubAllGlobals();
});

describe("custom group header menu items", () =>
{
	it("offers every section move for a middle group, and Hide section with an Undo toast", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd");

		expect(menuOutline(await openHeaderMenu("GTD"))).toEqual([
			"New session",
			"---",
			"New section",
			"Rename section",
			"Icon and color",
			"Move up",
			"Move down",
			"---",
			"Select all",
			"Hide section",
			"Collapse all",
			"Expand all",
			"---",
			"Archive all (0)",
			"---",
			"Delete section",
		]);

		fireEvent.click(menuItem(screen.getByRole("menu"), "Hide section"));
		await flush();
		const hidden = sectionsShown();
		const hiddenItems = menuOutline(await openHeaderMenu("GTD"));
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		await flush();
		const toast = screen.getByRole(
			"dialog",
			{
				name: "“GTD” hidden",
			},
		);
		const description = toast.querySelector("p")?.textContent;
		fireEvent.click(
			within(toast).getByRole(
				"button",
				{
					name: "Undo",
				},
			),
		);
		// fireEvent's click has detail 0, as a keyboard press does: focus goes back to the restored section.
		await waitFor(() =>
		{
			expect(document.activeElement?.closest("[data-group-key]")?.getAttribute("data-group-key")).toBe(
				"custom-cg-gtd",
			);
		});

		expect(
			{
				hidden,
				offersHide: hiddenItems.includes("Hide section"),
				description,
				undone: sectionsShown(),
			},
		).toStrictEqual(
			{
				hidden:
				{
					Blog: true,
					GTD: false,
					Alpha: true,
				},
				offersHide: false,
				description:
					"It shows only while a session in it is open or needs you. To bring it back, check it under Group and sort → Show.",
				undone:
				{
					Blog: true,
					GTD: true,
					Alpha: true,
				},
			},
		);
	});

	it("hides Move up on the first group", async () =>
	{
		storeGroups();
		await renderGroup("cg-blog");

		expect(menuOutline(await openHeaderMenu("Blog"))).toEqual([
			"New session",
			"---",
			"New section",
			"Rename section",
			"Icon and color",
			"Move down",
			"---",
			"Select all",
			"Hide section",
			"Collapse all",
			"Expand all",
			"---",
			"Archive all (0)",
			"---",
			"Delete section",
		]);
	});

	it("hides Move down on the last group", async () =>
	{
		storeGroups();
		await renderGroup("cg-alpha");

		expect(menuOutline(await openHeaderMenu("Alpha"))).toEqual([
			"New session",
			"---",
			"New section",
			"Rename section",
			"Icon and color",
			"Move up",
			"---",
			"Select all",
			"Hide section",
			"Collapse all",
			"Expand all",
			"---",
			"Archive all (0)",
			"---",
			"Delete section",
		]);
	});

	it("drops Move up and Move down for a lone group", async () =>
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
		await renderGroup("cg-blog");

		expect(menuOutline(await openHeaderMenu("Blog"))).toEqual([
			"New session",
			"---",
			"New section",
			"Rename section",
			"Icon and color",
			"---",
			"Select all",
			"Hide section",
			"Collapse all",
			"Expand all",
			"---",
			"Archive all (0)",
			"---",
			"Delete section",
		]);
	});

	it("opens the same menu on right-click of the label", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd");

		fireEvent.contextMenu(
			screen.getByRole(
				"button",
				{
					name: "GTD",
				},
			),
			{
				clientX: 20,
				clientY: 20,
			},
		);
		await flush();

		expect(menuOutline(await waitFor(() => screen.getByRole("menu")))).toEqual([
			"New session",
			"---",
			"New section",
			"Rename section",
			"Icon and color",
			"Move up",
			"Move down",
			"---",
			"Select all",
			"Hide section",
			"Collapse all",
			"Expand all",
			"---",
			"Archive all (0)",
			"---",
			"Delete section",
		]);
	});

	it("offers Archive all with the count of active rows", async () =>
	{
		storeGroups(
			{
				s1: "cg-gtd",
				s2: "cg-gtd",
				s3: "cg-gtd",
			},
		);
		await renderGroup("cg-gtd", [
			toGroupRow(listItem("s1")),
			toGroupRow(listItem("s2")),
			toGroupRow(
				listItem(
					"s3",
					{
						archived: true,
					},
				),
			),
		]);

		expect(menuOutline(await openHeaderMenu("GTD"))).toEqual([
			"New session",
			"---",
			"New section",
			"Rename section",
			"Icon and color",
			"Move up",
			"Move down",
			"---",
			"Select all",
			"Hide section",
			"Collapse all",
			"Expand all",
			"---",
			"Archive all (2)",
			"---",
			"Delete section",
		]);
	});
});

describe("custom group section order", () =>
{
	it("moves a group up", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd");
		await choose("GTD", "Move up");

		expect(groupNames()).toEqual(["GTD", "Blog", "Alpha"]);
	});

	it("moves a group down", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd");
		await choose("GTD", "Move down");

		expect(groupNames()).toEqual(["Blog", "Alpha", "GTD"]);
	});
});

describe("Rename section", () =>
{
	async function startRename(): Promise<HTMLInputElement>
	{
		storeGroups();
		await renderGroup("cg-gtd");
		await choose("GTD", "Rename section");
		const input = await waitFor(() =>
			screen.getByRole(
				"combobox",
				{
					name: "Rename section",
				},
			),
		);
		return input as HTMLInputElement;
	}

	it("opens an inline input holding the name, selected", async () =>
	{
		const input = await startRename();

		expect(input.value).toBe("GTD");
		expect(document.activeElement).toBe(input);
		expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3]);
	});

	it("saves on Enter", async () =>
	{
		const input = await startRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "  Getting things done  ",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);
		await flush();

		expect(groupNames()).toEqual(["Blog", "Getting things done", "Alpha"]);
		expect(
			screen.queryByRole(
				"combobox",
				{
					name: "Rename section",
				},
			),
		).toBeNull();
	});

	it("cancels on Escape", async () =>
	{
		const input = await startRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "Never",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Escape",
			},
		);
		await flush();

		expect(groupNames()).toEqual(["Blog", "GTD", "Alpha"]);
		expect(
			screen.queryByRole(
				"combobox",
				{
					name: "Rename section",
				},
			),
		).toBeNull();
		expect(
			screen.getByRole(
				"button",
				{
					name: "GTD",
				},
			),
		).toBeTruthy();
	});

	it("saves on blur", async () =>
	{
		const input = await startRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "Chores",
				},
			},
		);
		fireEvent.blur(input);
		await flush();

		expect(groupNames()).toEqual(["Blog", "Chores", "Alpha"]);
		expect(
			screen.queryByRole(
				"combobox",
				{
					name: "Rename section",
				},
			),
		).toBeNull();
	});

	it("keeps the old name when the new one is blank", async () =>
	{
		const input = await startRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "   ",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);
		await flush();

		expect(groupNames()).toEqual(["Blog", "GTD", "Alpha"]);
	});
});

describe("New section", () =>
{
	it("creates a group after the others", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd");
		await choose("GTD", "New section");
		const input = await waitFor(() =>
			screen.getByRole(
				"textbox",
				{
					name: "Section name",
				},
			),
		);

		expect(screen.getByRole("dialog").textContent).not.toContain("The list will switch");
		fireEvent.change(
			input,
			{
				target:
				{
					value: "Blog 2",
				},
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Create section",
				},
			),
		);
		await flush();

		expect(groupNames()).toEqual(["Blog", "GTD", "Alpha", "Blog 2"]);
	});
});

describe("Delete section", () =>
{
	async function openDelete(assignments: Record<string, string>): Promise<HTMLElement>
	{
		storeGroups(assignments);
		await renderGroup("cg-gtd");
		await choose("GTD", "Delete section");
		return await waitFor(() => screen.getByRole("alertdialog"));
	}

	function dialogText(dialog: HTMLElement):
	{
		title: string;
		body: string;
		buttons: string[];
	}
	{
		return {
			title: dialog.querySelector("h2")?.textContent ?? "",
			body: dialog.querySelector("p")?.textContent ?? "",
			buttons: [...dialog.querySelectorAll("button")].map((button) => button.textContent),
		};
	}

	it("says nothing is in an empty group", async () =>
	{
		expect(dialogText(await openDelete({}))).toEqual(
			{
				title: "Delete section?",
				body: "“GTD” will be removed. Nothing is in it.",
				buttons: ["Cancel", "Delete"],
			},
		);
	});

	it("counts one item in the singular", async () =>
	{
		expect(
			dialogText(
				await openDelete(
					{
						s1: "cg-gtd",
						s2: "cg-blog",
					},
				),
			),
		).toEqual(
			{
				title: "Delete section?",
				body: "“GTD” will be removed. The 1 session in it moves back to your other sessions.",
				buttons: ["Cancel", "Delete"],
			},
		);
	});

	it("counts several items in the plural", async () =>
	{
		expect(
			dialogText(
				await openDelete(
					{
						s1: "cg-gtd",
						s2: "cg-gtd",
						s3: "cg-gtd",
					},
				),
			),
		).toEqual(
			{
				title: "Delete section?",
				body: "“GTD” will be removed. The 3 sessions in it move back to your other sessions.",
				buttons: ["Cancel", "Delete"],
			},
		);
	});

	it("deletes the group, ungroups its sessions and forgets its remembered rows on Delete", async () =>
	{
		const remembered =
		{
			rows: 1,
			showMore: false,
		};
		writeSidebarState(
			{
				...DEFAULT_SIDEBAR_STATE,
				sectionRowCounts:
				{
					"cg-gtd": remembered,
					"cg-blog": remembered,
				},
			},
		);
		await openDelete(
			{
				s1: "cg-gtd",
				s2: "cg-blog",
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Delete",
				},
			),
		);
		await flush();

		expect(readSessionGroupState()).toEqual(
			{
				groups: [
					{
						id: "cg-blog",
						name: "Blog",
					},
					{
						id: "cg-alpha",
						name: "Alpha",
					},
				],
				assignments:
				{
					s2: "cg-blog",
				},
				order: {},
			},
		);
		expect(readSidebarState().sectionRowCounts).toStrictEqual(
			{
				"cg-blog": remembered,
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("alertdialog")).toBeNull();
		});
	});

	it("keeps the group on Cancel", async () =>
	{
		await openDelete(
			{
				s1: "cg-gtd",
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Cancel",
				},
			),
		);
		await flush();

		expect(groupNames()).toEqual(["Blog", "GTD", "Alpha"]);
		expect(readSessionGroupState().assignments).toEqual(
			{
				s1: "cg-gtd",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("alertdialog")).toBeNull();
		});
	});
});

describe("Archive all", () =>
{
	it("confirms, archives every active row and toasts the count", async () =>
	{
		fetchMock.mockImplementation(async () =>
			Promise.resolve(
				Response.json(
					{
						archived: true,
					},
				),
			),
		);
		storeGroups(
			{
				s1: "cg-gtd",
				s2: "cg-gtd",
			},
		);
		await renderGroup("cg-gtd", [toGroupRow(listItem("s1")), toGroupRow(listItem("s2"))]);
		await choose("GTD", "Archive all (2)");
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
				initialFocus: dialog.querySelector("[data-initial-focus]")?.textContent,
			},
		).toStrictEqual(
			{
				title: "Archive all sessions in “GTD”?",
				description: "2 sessions will be archived.",
				buttons: ["Cancel", "Archive all"],
				focused: "Archive all",
				initialFocus: "Archive all",
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Archive all",
				},
			),
		);
		await flush();
		await flush();

		expect(
			fetchMock.mock.calls.map(([input, init]) => (
			{
				url: input instanceof Request ? input.url : input.toString(),
				method: init?.method,
			})),
		).toEqual([
			{
				url: expect.stringMatching(/\/api\/sessions\/s1\/archived$/),
				method: "PUT",
			},
			{
				url: expect.stringMatching(/\/api\/sessions\/s2\/archived$/),
				method: "PUT",
			},
		]);
		await waitFor(() =>
		{
			expect(screen.getByText("Archived 2 sessions")).toBeTruthy();
		});
	});
});

describe("custom group New session +", () =>
{
	function plusLabel(): string | null
	{
		return (
			document
				.querySelector("[data-sidebar-group-label] button[aria-label^='New session']")
				?.getAttribute("aria-label") ?? null
		);
	}

	it("names the newest session's folder and the group it will be added to", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd", [
			toGroupRow(
				listItem(
					"a",
					{
						mtime: "2026-09-28T10:00:00.000Z",
					},
				),
			),
			toGroupRow(
				listItem(
					"b",
					{
						project: "-projects-beta",
						projectName: "beta",
						mtime: "2026-09-28T11:00:00.000Z",
					},
				),
			),
		]);

		expect(plusLabel()).toBe("New session in beta, added to GTD");
	});

	it("says no folder is picked for an empty group", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd");

		expect(plusLabel()).toBe("New session with no folder picked, added to GTD");
	});

	it("goes home with the group's folder and adds the launched session to the group", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd", [toGroupRow(listItem("a"))]);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "New session in alpha, added to GTD",
				},
			),
		);
		await flush();
		assignLaunchedSession("launched");

		expect(
			{
				folder: takePendingHomeLaunchFolder(),
				assignments: readSessionGroupState().assignments,
			},
		).toStrictEqual(
			{
				folder: "-projects-alpha",
				assignments:
				{
					launched: "cg-gtd",
				},
			},
		);
	});

	it("starts the same launch from the header menu's New session", async () =>
	{
		storeGroups();
		await renderGroup("cg-gtd", [toGroupRow(listItem("a"))]);

		await choose("GTD", "New session");
		assignLaunchedSession("launched");

		expect(
			{
				folder: takePendingHomeLaunchFolder(),
				assignments: readSessionGroupState().assignments,
			},
		).toStrictEqual(
			{
				folder: "-projects-alpha",
				assignments:
				{
					launched: "cg-gtd",
				},
			},
		);
	});
});
