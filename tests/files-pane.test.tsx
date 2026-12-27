// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {FileTabsStrip} from "../src/components/files/file-tabs-strip";
import {filesEmptyState} from "../src/components/panes/files-empty-state";
import {FileTypeIconSetContext} from "../src/components/file-type-icon-set-context";
import {FilesPaneView} from "../src/components/panes/files-pane";
import {FilesPaneShortcut} from "../src/components/panes/files-pane-shortcut";
import {resetFilesTreeShown} from "../src/components/panes/files-tree-shown";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastProvider} from "../src/components/toast";
import {SessionPaneControls} from "../src/components/session-pane-controls";
import {PopoverContent, PopoverRoot, PopoverTrigger} from "../src/components/ui/popover";
import {decodeFilePath, fileContentUrl} from "../src/lib/api/file";
import {writeClipboardText} from "../src/lib/clipboard";
import {collapseFoldersState} from "../src/lib/files-collapse-folders";
import {requestFileOpen} from "../src/lib/file-open-requests";
import {saveFileTabs, saveSidePanelTabs} from "../src/lib/pane-layout";
import type {SessionFiles} from "../src/lib/session-files";
import {TOUCH_REVEAL} from "../src/lib/touch-reveal";
import {installLocalStorage} from "./fake-storage";
import {openTooltip} from "./helpers/tooltip-hover";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

vi.mock("../src/lib/clipboard", () => (
{
	writeClipboardText: vi.fn<typeof import("../src/lib/clipboard").writeClipboardText>(),
}));

const SESSION_FILES =
{
	files: [
		{
			path: "~/example/agent.ts",
			absolutePath: "/home/alice/example/agent.ts",
			occurrences: [
				{
					source: "visible",
					anchorIndex: 10,
					role: "assistant",
				},
				{
					source: "tool",
					anchorIndex: 20,
					role: "assistant",
					tool: "Read",
				},
			],
		},
		{
			path: "~/example/read-only.ts",
			absolutePath: "/home/alice/example/read-only.ts",
			occurrences: [
				{
					source: "tool",
					anchorIndex: 30,
					role: "assistant",
					tool: "Read",
				},
			],
		},
		{
			path: "~/notes/user.md",
			absolutePath: "/home/alice/notes/user.md",
			occurrences: [
				{
					source: "visible",
					anchorIndex: 40,
					role: "user",
				},
			],
		},
	],
	totalCount: 3,
	counts:
	{
		userMessage: 1,
		agentMessage: 1,
		read: 2,
		editWrite: 0,
		bash: 0,
		grepGlob: 0,
		thinking: 0,
		other: 0,
	},
} satisfies SessionFiles;

const FILE_BUTTONS_SEAT = '[class~="peer/file-buttons"]';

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

function press(init: KeyboardEventInit): KeyboardEvent
{
	const event = new KeyboardEvent(
		"keydown",
		{
			bubbles: true,
			cancelable: true,
			...init,
		},
	);
	act(() =>
	{
		document.body.dispatchEvent(event);
	});
	return event;
}

const CMD_SHIFT_F =
{
	key: "f",
	code: "KeyF",
	metaKey: true,
	shiftKey: true,
};
const CTRL_SHIFT_F =
{
	key: "F",
	code: "KeyF",
	ctrlKey: true,
	shiftKey: true,
};
const CTRL_SHIFT_Y =
{
	key: "Y",
	code: "KeyY",
	ctrlKey: true,
	shiftKey: true,
};
const CMD_P =
{
	key: "p",
	code: "KeyP",
	metaKey: true,
};

let unregister: () => void = () =>
{
};

function registerFilesPane(sessionFiles: SessionFiles = SESSION_FILES, unscanned = 0): void
{
	unregister = registerPane(
		"files",
		{
			title: "Files",
			header: "custom",
			render: (chrome) => (
				<FilesPaneView chrome={chrome} sessionFiles={sessionFiles} unscannedRecordCount={unscanned} />
			),
		},
	);
}

function renderSession(
	onExpandWithoutPane: () => void = () =>
	{
	},
)
{
	return render(
		<SettingsProvider>
			<TileHost sessionId="files-pane" onExpandWithoutPane={onExpandWithoutPane}>
				<FilesPaneShortcut />
			</TileHost>
		</SettingsProvider>,
	);
}

function filesPane(): HTMLElement
{
	return screen.getByRole(
		"region",
		{
			name: "Files",
		},
	);
}

function collapseFolders(pane: HTMLElement):
{
	disabled: boolean;
	reason: string | null | undefined;
}
{
	const button = within(pane).getByRole<HTMLButtonElement>(
		"button",
		{
			name: "Collapse all folders",
		},
	);
	return {
		disabled: button.disabled,
		reason: button.closest("[data-cds-disabled-reason-wrapper]")?.querySelector("[data-cds-disabled-reason]")
			?.textContent,
	};
}

function filesOpen(): string | null
{
	return String(
		screen.queryByRole(
			"region",
			{
				name: "Files",
			},
		) !== null,
	);
}

beforeEach(() =>
{
	installLocalStorage();
	resetFilesTreeShown();
	vi.mocked(writeClipboardText).mockReset();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.stubGlobal("IntersectionObserver", FakeObserver);
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
	);
	// Everything is 1200px wide except the breadcrumb's ruler, so every path fits its row.
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement)
	{
		return DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: this.closest("[aria-hidden].invisible") === null ? 1200 : 0,
				height: 800,
			},
		);
	});
});

afterEach(() =>
{
	cleanup();
	unregister();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("filesEmptyState", () =>
{
	it.each([
		[
			"tabs open, none selected, in a session",
			false,
			2,
			true,
			true,
			"No file selected",
			"Pick an open file above, or click a file path in the conversation.",
		],
		[
			"tabs open, none selected, no session",
			true,
			1,
			false,
			true,
			"No file selected",
			"Pick one of the open files.",
		],
		[
			"no tabs, tree shown, in a session",
			true,
			0,
			true,
			true,
			"Open files appear here",
			"Pick a file in the tree, or click a file path in the conversation.",
		],
		["no tabs, tree shown, no session", true, 0, false, true, "Open files appear here", "Pick a file in the tree."],
		[
			"no tabs, tree hidden, in a session",
			false,
			0,
			true,
			true,
			"Open files appear here",
			"Click a file path in the conversation to open it.",
		],
		[
			"no tabs, tree hidden, no session",
			false,
			0,
			false,
			true,
			"Open files appear here",
			"Show the file tree to pick a file.",
		],
		["no tabs, no tree, no session", false, 0, false, false, "Open files appear here", ""],
	])("%s", (_name, hasTree, tabCount, inSession, treeAvailable, title, detail) =>
	{
		expect(
			filesEmptyState(
				hasTree,
				tabCount,
				{
					inSession,
					treeAvailable,
				},
			),
		).toStrictEqual(
			{
				title,
				detail,
			},
		);
	});
});

describe("collapseFoldersState", () =>
{
	const open =
	{
		hasOpenFolder: true,
	};
	const closed =
	{
		hasOpenFolder: false,
	};
	it.each([
		["tree shown, a folder open", true, open, false, "There are no open folders to collapse."],
		["tree shown, no folder open", true, closed, true, "There are no open folders to collapse."],
		["tree shown, none registered", true, null, true, "There is no file tree to collapse right now."],
		["tree hidden, a folder open", false, open, true, "Show the file tree to collapse its folders."],
		["tree hidden, none registered", false, null, true, "Show the file tree to collapse its folders."],
	])("%s", (_name, treeShown, tree, disabled, disabledReason) =>
	{
		expect(collapseFoldersState(treeShown, tree)).toStrictEqual(
			{
				disabled,
				disabledReason,
			},
		);
	});
});

describe("Files pane shortcut", () =>
{
	it("⇧⌘F opens the pane on its filter, brings focus back from elsewhere, closes it from inside, and never toggles chromeHidden", () =>
	{
		registerFilesPane();
		const onExpandWithoutPane = vi.fn<() => void>();
		renderSession(onExpandWithoutPane);

		const before = filesOpen();
		const opened = press(CMD_SHIFT_F);
		const afterOpen = filesOpen();
		const focusedLabel = document.activeElement?.getAttribute("aria-label");
		act(() =>
		{
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		});
		const focusElsewhere = document.activeElement === document.body;
		const refocused = press(CMD_SHIFT_F);
		const afterRefocus = filesOpen();
		const refocusedLabel = document.activeElement?.getAttribute("aria-label");
		const closed = press(CMD_SHIFT_F);

		expect(
			{
				before,
				afterOpen,
				focusedLabel,
				focusElsewhere,
				afterRefocus,
				refocusedLabel,
				afterClose: filesOpen(),
				paneAfterClose: screen.queryByRole(
					"region",
					{
						name: "Files",
					},
				),
				prevented: [opened.defaultPrevented, refocused.defaultPrevented, closed.defaultPrevented],
				chromeToggles: onExpandWithoutPane.mock.calls.length,
			},
		).toStrictEqual(
			{
				before: "false",
				afterOpen: "true",
				focusedLabel: "Filter files",
				focusElsewhere: true,
				afterRefocus: "true",
				refocusedLabel: "Filter files",
				afterClose: "false",
				paneAfterClose: null,
				prevented: [true, true, true],
				chromeToggles: 0,
			},
		);
	});

	it("⇧⌘F brings Files up from behind another side panel tab on its filter, then closes it", () =>
	{
		saveSidePanelTabs(
			"files-pane",
			{
				tabs: ["files", "links"],
				order: [],
				active: "links",
				hidden: true,
				groups: [],
			},
		);
		registerFilesPane();
		const unregisterFiles = unregister;
		const unregisterLinks = registerPane(
			"links",
			{
				title: "Links",
				render: () => <p>links body</p>,
			},
		);
		unregister = () =>
		{
			unregisterFiles();
			unregisterLinks();
		};
		render(
			<SettingsProvider>
				<TileHost sessionId="files-pane">
					<SessionPaneControls facts={{}} />
					<FilesPaneShortcut />
				</TileHost>
			</SettingsProvider>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		const state = () => (
		{
			panels: screen.getAllByRole("tabpanel").map((panel) => panel.getAttribute("aria-label")),
			filterFocused: document.activeElement?.getAttribute("aria-label") === "Filter files",
		});
		const behind = state();
		press(CMD_SHIFT_F);
		const shown = state();
		press(CMD_SHIFT_F);

		expect(
			{
				behind,
				shown,
				closed: state(),
			},
		).toStrictEqual(
			{
				behind:
				{
					panels: ["Links"],
					filterFocused: false,
				},
				shown:
				{
					panels: ["Files"],
					filterFocused: true,
				},
				closed:
				{
					panels: ["Links"],
					filterFocused: false,
				},
			},
		);
	});

	it("⌃⇧F is not the Files shortcut on mac", () =>
	{
		registerFilesPane();
		renderSession();

		const event = press(CTRL_SHIFT_F);

		expect(
			{
				pressed: filesOpen(),
				prevented: event.defaultPrevented,
			},
		).toStrictEqual(
			{
				pressed: "false",
				prevented: false,
			},
		);
	});
});

describe("Files pane header", () =>
{
	it("lists the header controls in upstream order", async () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		const header = filesPane().querySelector("[data-files-header]");
		const secondRow = filesPane().querySelector("[data-files-header] + [role=presentation]");
		const labelsIn = (element: Element | null | undefined) =>
			[...(element?.querySelectorAll("button, a[href]") ?? [])].map(
				(control) => control.getAttribute("aria-label") ?? control.textContent,
			);

		render(
			<SettingsProvider>
				<TileHost
					sessionId="files-tab"
					onExpandWithoutPane={() =>
					{
					}}
				>
					<SessionPaneControls facts={{}} />
				</TileHost>
			</SettingsProvider>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		fireEvent.click(
			within(
				screen.getByRole(
					"list",
					{
						name: "Open in the side panel",
					},
				),
			).getByRole(
				"button",
				{
					name: /^Files/,
				},
			),
		);
		const filesTab = screen.getByRole(
			"tabpanel",
			{
				name: "Files",
			},
		);

		expect(
			{
				rowOne: labelsIn(header),
				title: header?.querySelector("[data-pane-title]")?.textContent,
				rowTwo: labelsIn(secondRow),
				seatNodes: secondRow?.querySelector(FILE_BUTTONS_SEAT)?.childNodes.length,
				separator: secondRow
					?.querySelector(`${FILE_BUTTONS_SEAT} + [data-toolbar-separator]`)
					?.className.split(" "),
				rowTwoToolbar: secondRow?.querySelector(":scope > [role=toolbar]")?.getAttribute("aria-label"),
				lead: secondRow?.querySelector("[data-files-breadcrumb]")?.parentElement?.className,
				leadUnderTabStrip: filesTab.querySelector("[data-files-breadcrumb]")?.parentElement?.className,
				// Under the strip, which is its first row, the pane draws only the second.
				rowsUnderTabStrip: [...filesTab.querySelectorAll("[role=toolbar]")].map(labelsIn),
				titleUnderTabStrip: filesTab.querySelector("[data-pane-title]"),
				breadcrumb: secondRow?.querySelector("[data-files-breadcrumb]")?.className,
				rowTwoClasses: secondRow?.className.split(" "),
			},
		).toStrictEqual(
			{
				rowOne: ["Expand", "Close", "Move Files"],
				title: "Files",
				rowTwo: ["Go to file or search", "Collapse all folders", "Show file tree", "Files settings"],
				seatNodes: 0,
				separator: [
					"shrink-0",
					"forced-colors:bg-[color:CanvasText]",
					"w-px",
					"bg-[color:var(--color-border-line-muted)]",
					"h-4",
					"self-auto",
					"mx-1",
					"peer-empty/file-buttons:hidden",
				],
				rowTwoToolbar: "Files controls",
				lead: "flex min-w-0 flex-1 items-center ms-pad-md",
				leadUnderTabStrip: "flex min-w-0 flex-1 items-center ms-2.25",
				rowsUnderTabStrip: [
					["Go to file or search", "Collapse all folders", "Show file tree", "Files settings"],
				],
				titleUnderTabStrip: null,
				breadcrumb:
					"draggable-none flex min-w-0 items-center gap-1 self-stretch overflow-x-clip px-1.5 -mx-1.5 flex-1",
				rowTwoClasses: [
					"relative",
					"shrink-0",
					"after:pointer-events-none",
					"after:absolute",
					"after:inset-x-0",
					"after:bottom-0",
					"after:border-b",
					"after:content-['']",
					"after:border-transparent",
					"forced-colors:after:border-[color:CanvasText]",
					"data-[second-header-line]:after:border-[color:var(--color-border-line-muted)]",
					"has-data-[second-header-line]:after:border-[color:var(--color-border-line-muted)]",
				],
			},
		);

		cleanup();
		unregister();
		const path = "/repo/src/lib/a.ts";
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>(async (input) =>
				Promise.resolve(
					input === fileContentUrl(path)
						? Response.json(
								{
									content: "export const a = 1;",
									path,
								},
							)
						: Response.json(
								{},
								{
									status: 404,
								},
							),
				),
			),
		);
		saveFileTabs(
			"files-header",
			{
				tabs: [
					{
						path,
						preview: false,
					},
				],
				active: path,
			},
		);
		unregister = registerPane(
			"files",
			{
				title: "Files",
				header: "custom",
				render: (chrome) => (
					<FilesPaneView
						chrome={chrome}
						sessionId="files-header"
						cwd="/repo"
						sessionFiles={SESSION_FILES}
						unscannedRecordCount={0}
					/>
				),
			},
		);
		render(
			<QueryClientProvider
				client={
					new QueryClient(
						{
							defaultOptions:
							{
								queries:
								{
									retry: false,
								},
							},
						},
					)
				}
			>
				<ToastProvider>
					<SettingsProvider>
						<TileHost
							sessionId="files-header"
							onExpandWithoutPane={() =>
							{
							}}
						>
							<FilesPaneShortcut />
						</TileHost>
					</SettingsProvider>
				</ToastProvider>
			</QueryClientProvider>,
		);
		press(CMD_SHIFT_F);
		await within(filesPane()).findByRole(
			"button",
			{
				name: "Download file",
			},
		);
		const openRow = filesPane().querySelector("[data-files-header] + [role=presentation]");
		const segments = [
			...(openRow?.querySelectorAll<HTMLButtonElement>(
				"[data-files-breadcrumb] [data-file-breadcrumb] button[data-breadcrumb-segment]",
			) ?? []),
		];
		// The row's toolbar is one tab stop, and an arrow on a segment moves it by one.
		const tabStops = () => [...(openRow?.querySelectorAll('[tabindex="0"]') ?? [])].map((stop) => stop.textContent);
		const initialTabStops = tabStops();
		act(() =>
		{
			segments[0]?.focus();
		});
		fireEvent.keyDown(
			segments[0] ?? document.body,
			{
				key: "ArrowRight",
			},
		);
		const segmentClass =
			"rounded-sm px-0.75 bg-transparent border-0 text-start cursor-default focus-visible:outline-hidden focus-visible:shadow-focus hover:bg-fill-ghost-hover aria-expanded:bg-fill-ghost-selected";

		expect(
			{
				controls: labelsIn(openRow),
				segments: segments.map((segment) => [
					segment.textContent,
					segment.getAttribute("aria-description"),
					segment.className,
				]),
				path: openRow?.querySelector("[data-file-breadcrumb]")?.textContent,
				initialTabStops,
				tabStopsAfterArrowRight: tabStops(),
				focused: document.activeElement?.textContent,
				// The rest of the pane keeps no second path or buttons of its own.
				copyPath: filesPane().querySelector('button[aria-label^="Copy path"]'),
				downloads: within(filesPane()).getAllByRole(
					"button",
					{
						name: "Download file",
					},
				).length,
			},
		).toStrictEqual(
			{
				controls: [
					"src",
					"lib",
					"a.ts",
					"Download file",
					"Copy file contents",
					"Go to file or search",
					"Collapse all folders",
					"Show file tree",
					"Files settings",
				],
				segments: [
					["src", "/repo/src", `${segmentClass} shrink-0 text-secondary`],
					["lib", "/repo/src/lib", `${segmentClass} shrink-0 text-secondary`],
					["a.ts", path, `${segmentClass} flex shrink-0`],
				],
				path: "src/lib/a.ts",
				initialTabStops: ["src"],
				tabStopsAfterArrowRight: ["lib"],
				focused: "lib",
				copyPath: null,
				downloads: 1,
			},
		);

		// ⇧⌘F leaves the tree hidden beside the stored file.
		fireEvent.click(
			within(filesPane()).getByRole(
				"button",
				{
					name: "Show file tree",
				},
			),
		);
		const collapseAtRoot = collapseFolders(filesPane());

		// A folder segment's menu filters the tree to that folder.
		fireEvent.contextMenu(segments[1] ?? document.body);
		fireEvent.click(
			await screen.findByRole(
				"menuitem",
				{
					name: "Show in file tree",
				},
			),
		);
		// The closed menu hands focus back on an animation frame, which would open the segment's tooltip later on.
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(segments[1]);
		});
		const filter = within(filesPane()).getByLabelText<HTMLInputElement>("Filter files");
		act(() =>
		{
			filter.focus();
		});
		const filterInFolder = filter.value;
		const collapseInFolder = collapseFolders(filesPane());
		fireEvent.change(
			filter,
			{
				target:
				{
					value: "src/lib/agent",
				},
			},
		);
		const collapseButton = within(filesPane()).getByRole(
			"button",
			{
				name: "Collapse all folders",
			},
		);
		const collapseTooltip = openTooltip(collapseButton).textContent;
		act(() =>
		{
			collapseButton.focus();
		});
		fireEvent.click(collapseButton);
		const collapsed =
		{
			filter: filter.value,
			button: collapseFolders(filesPane()),
			focusOnReason: document.activeElement === collapseButton.closest("[data-cds-disabled-reason-wrapper]"),
		};
		// The Files settings menu repeats the button, with the same reason and action.
		fireEvent.click(
			within(filesPane()).getByRole(
				"button",
				{
					name: "Files settings",
				},
			),
		);
		const menuItem = await screen.findByRole(
			"menuitem",
			{
				name: "Collapse all folders",
			},
		);
		// The opened menu takes focus on an animation frame too, which closes the focused button's own tooltip.
		await waitFor(() =>
		{
			expect(menuItem.closest("[role=menu]")?.contains(document.activeElement)).toBe(true);
		});
		const menuItemAtRoot =
		{
			disabled: menuItem.getAttribute("aria-disabled"),
			reason: openTooltip(menuItem.parentElement ?? document.body).textContent,
		};
		fireEvent.change(
			filter,
			{
				target:
				{
					value: "src/lib/agent",
				},
			},
		);
		const menuItemInFolder = screen.getByRole(
			"menuitem",
			{
				name: "Collapse all folders",
			},
		);
		const menuItemInFolderDisabled = menuItemInFolder.getAttribute("aria-disabled");
		fireEvent.click(menuItemInFolder);
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});
		const filterAfterMenuItem = filter.value;
		// "?" searches file contents in place of the tree, even with a "/" in the text.
		fireEvent.change(
			filter,
			{
				target:
				{
					value: "?a/b",
				},
			},
		);
		const collapseInContentSearch = collapseFolders(filesPane());
		fireEvent.click(
			within(filesPane()).getByRole(
				"radio",
				{
					name: "Session",
				},
			),
		);

		expect(
			{
				collapseAtRoot,
				filterInFolder,
				collapseInFolder,
				collapseTooltip,
				collapsed,
				menuItemAtRoot,
				menuItemInFolderDisabled,
				filterAfterMenuItem,
				collapseInContentSearch,
				collapseInSessionMode: collapseFolders(filesPane()),
			},
		).toStrictEqual(
			{
				collapseAtRoot:
				{
					disabled: true,
					reason: "There are no open folders to collapse.",
				},
				filterInFolder: "src/lib/",
				collapseInFolder:
				{
					disabled: false,
					reason: "",
				},
				collapseTooltip: "Collapse all folders",
				collapsed:
				{
					filter: "agent",
					button:
					{
						disabled: true,
						reason: "There are no open folders to collapse.",
					},
					focusOnReason: true,
				},
				menuItemAtRoot:
				{
					disabled: "true",
					reason: "There are no open folders to collapse.",
				},
				menuItemInFolderDisabled: null,
				filterAfterMenuItem: "agent",
				collapseInContentSearch:
				{
					disabled: true,
					reason: "There is no file tree to collapse right now.",
				},
				collapseInSessionMode:
				{
					disabled: true,
					reason: "There is no file tree to collapse right now.",
				},
			},
		);
	});

	it("sets the pane title as upstream's name-step toolbar title (Hn titleTakesNameStep, file)", () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		const title = filesPane().querySelector("[data-files-header] [data-pane-title]");
		expect(
			{
				wrapper: title?.parentElement?.className.split(" "),
				title: title?.className.split(" "),
			},
		).toStrictEqual(
			{
				wrapper: ["min-w-0", "ms-pad-sm"],
				title: [
					"block",
					"min-w-0",
					"truncate",
					"px-1",
					"text-body",
					"font-control",
					"text-primary",
					"select-none",
				],
			},
		);
	});

	it("paints the pressed tree toggle with upstream's selected paint", () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		const toggle = within(filesPane()).getByRole(
			"button",
			{
				name: "Show file tree",
			},
		);
		expect(
			{
				pressed: toggle.getAttribute("aria-pressed"),
				pressedVariant: toggle.getAttribute("data-cds-pressed-variant"),
				anatomy: cdsButtonAnatomy(toggle),
			},
		).toStrictEqual(
			{
				pressed: "true",
				pressedVariant: "selected",
				anatomy: restingCdsButton("ghost", "", "default", undefined, true, true, true),
			},
		);
	});

	it("the tree toggle hides the tree without unmounting it and switches the empty state copy", () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		const pane = filesPane();
		const toggle = within(pane).getByRole(
			"button",
			{
				name: "Show file tree",
			},
		);
		const secondHeaderLine = () =>
			pane.querySelector("[data-files-breadcrumb] > i[hidden][data-second-header-line]") !== null;
		const before =
		{
			secondHeaderLine: secondHeaderLine(),
			pressed: toggle.getAttribute("aria-pressed"),
			keyshortcuts: toggle.getAttribute("aria-keyshortcuts"),
			tree: pane.querySelector("[data-files-tree]:not(.hidden)") !== null,
			detail: within(pane).queryByText("Pick a file in the tree.") !== null,
		};
		fireEvent.change(
			within(pane).getByLabelText("Filter files"),
			{
				target:
				{
					value: "agent",
				},
			},
		);
		fireEvent.click(toggle);
		const after =
		{
			secondHeaderLine: secondHeaderLine(),
			pressed: within(pane)
				.getByRole(
					"button",
					{
						name: "Show file tree",
					},
				)
				.getAttribute("aria-pressed"),
			treeClasses: [...(pane.querySelector("[data-files-tree]")?.classList ?? [])],
			detail: within(pane).queryByText("Show the file tree to pick a file.") !== null,
			collapse: collapseFolders(pane),
		};
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Show file tree",
				},
			),
		);

		expect(
			{
				before,
				after,
				filter: within(pane).getByLabelText<HTMLInputElement>("Filter files").value,
			},
		).toStrictEqual(
			{
				before:
				{
					secondHeaderLine: true,
					pressed: "true",
					keyshortcuts: "Control+Shift+y",
					tree: true,
					detail: true,
				},
				after:
				{
					secondHeaderLine: false,
					pressed: "false",
					treeClasses: ["hidden"],
					detail: true,
					collapse:
					{
						disabled: true,
						reason: "Show the file tree to collapse its folders.",
					},
				},
				filter: "agent",
			},
		);
	});

	it("wraps the tree and viewer in upstream's files-body container", () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		const body = filesPane().querySelector("[data-files-tree]")?.parentElement;
		expect(
			["@container/files-body", "flex", "min-h-0", "flex-1"].filter((name) => body?.classList.contains(name)),
		).toStrictEqual(["@container/files-body", "flex", "min-h-0", "flex-1"]);
	});

	it("a click on the tree's resize handle hides it, and the edge handle shows it again, in step with the toggle", () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);
		const pane = filesPane();

		const handle = within(pane).getByRole(
			"separator",
			{
				name: "Resize file tree",
			},
		);
		handle.focus();
		fireEvent.pointerDown(
			handle,
			{
				button: 0,
				clientX: 240,
			},
		);
		fireEvent.pointerUp(
			handle,
			{
				clientX: 240,
			},
		);
		const edge = within(pane).getByRole(
			"separator",
			{
				name: "Resize file tree",
			},
		);
		const hidden =
		{
			toggle: within(pane)
				.getByRole(
					"button",
					{
						name: /file tree$/,
					},
				)
				.getAttribute("aria-pressed"),
			tree: pane.querySelector("[data-files-tree]:not(.hidden)") !== null,
			edgeFocused: document.activeElement === edge,
			valuenow: edge.getAttribute("aria-valuenow"),
		};
		fireEvent.pointerDown(
			edge,
			{
				button: 0,
				clientX: 0,
			},
		);
		fireEvent.pointerUp(
			edge,
			{
				clientX: 0,
			},
		);
		const shown =
		{
			toggle: within(pane)
				.getByRole(
					"button",
					{
						name: /file tree$/,
					},
				)
				.getAttribute("aria-pressed"),
			tree: pane.querySelector("[data-files-tree]:not(.hidden)") !== null,
			handleFocused:
				document.activeElement ===
				within(pane).getByRole(
					"separator",
					{
						name: "Resize file tree",
					},
				),
		};

		expect(
			{
				hidden,
				shown,
			},
		).toStrictEqual(
			{
				hidden:
				{
					toggle: "false",
					tree: false,
					edgeFocused: true,
					valuenow: "0",
				},
				shown:
				{
					toggle: "true",
					tree: true,
					handleFocused: true,
				},
			},
		);
	});

	it("⌃⇧Y toggles the file tree while the Files pane is focused", () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		const event = press(CTRL_SHIFT_Y);

		expect(
			{
				prevented: event.defaultPrevented,
				toggle: within(filesPane())
					.getByRole(
						"button",
						{
							name: /file tree$/,
						},
					)
					.getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				prevented: true,
				toggle: "Show file tree",
			},
		);
	});

	it("Files settings offers Hide ignored files, off by default and persisted", async () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		fireEvent.click(
			within(filesPane()).getByRole(
				"button",
				{
					name: "Files settings",
				},
			),
		);
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		});
		const before = [...screen.getByRole("menu").querySelectorAll<HTMLElement>("[role^=menuitem]")].map((item) => [
			item.textContent,
			item.getAttribute("aria-checked"),
		]);
		fireEvent.click(
			screen.getByRole(
				"menuitemcheckbox",
				{
					name: "Hide ignored files",
				},
			),
		);

		expect(
			{
				before,
				stored: localStorage.getItem("ccp-files-hide-ignored"),
				checked: screen
					.getByRole(
						"menuitemcheckbox",
						{
							name: "Hide ignored files",
						},
					)
					.getAttribute("aria-checked"),
			},
		).toStrictEqual(
			{
				before: [
					["Show file tree⌃Control⇧ShiftY", "true"],
					["File tree positionAutomatic", null],
					["Collapse all folders", null],
					["Preview tabs", "true"],
					["Word wrap", "true"],
					["Indent guides", "true"],
					["Show whitespace", "false"],
					["Scroll past end", "false"],
					["Tab size4", null],
					["Hide ignored files", "false"],
					["Show files from", null],
				],
				stored: "true",
				checked: "true",
			},
		);
	});

	it("Files settings toggles Word wrap, Indent guides, Show whitespace and Scroll past end and picks a Tab size, all persisted", async () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		fireEvent.click(
			within(filesPane()).getByRole(
				"button",
				{
					name: "Files settings",
				},
			),
		);
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		});
		for (const name of ["Word wrap", "Indent guides", "Show whitespace", "Scroll past end"])
		{
			fireEvent.click(
				screen.getByRole(
					"menuitemcheckbox",
					{
						name,
					},
				),
			);
		}
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: /^Tab size/,
				},
			),
		);
		fireEvent.click(
			await screen.findByRole(
				"menuitemradio",
				{
					name: "8",
				},
			),
		);

		expect(
			{
				wrap: localStorage.getItem("ccp-files-word-wrap"),
				indentGuides: localStorage.getItem("ccp-files-indent-guides"),
				whitespace: localStorage.getItem("ccp-files-show-whitespace"),
				pastEnd: localStorage.getItem("ccp-files-scroll-past-end"),
				tabSize: localStorage.getItem("ccp-files-tab-size"),
				radios: screen
					.getAllByRole("menuitemradio")
					.map((item) => [item.textContent, item.getAttribute("aria-checked")]),
			},
		).toStrictEqual(
			{
				wrap: "false",
				indentGuides: "false",
				whitespace: "true",
				pastEnd: "true",
				tabSize: "8",
				radios: [
					["2", "false"],
					["4", "false"],
					["8", "true"],
				],
			},
		);
	});

	it("Files settings lists upstream's items first, then the local extras after a separator", async () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		fireEvent.click(
			within(filesPane()).getByRole(
				"button",
				{
					name: "Files settings",
				},
			),
		);
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		});
		const rows = [
			...screen.getByRole("menu").querySelectorAll<HTMLElement>("[role^=menuitem], [role=separator]"),
		].map((row) => (row.getAttribute("role") === "separator" ? "─" : (row.firstElementChild?.textContent ?? "")));

		expect(
			{
				rows,
				popupContextMenuPrevented: !fireEvent.contextMenu(screen.getByRole("menu")),
				itemContextMenuPrevented: !fireEvent.contextMenu(screen.getAllByRole("menuitemcheckbox")[0]!),
				separatorContextMenuPrevented: !fireEvent.contextMenu(
					screen.getByRole("menu").querySelector("[role=separator]")!,
				),
			},
		).toStrictEqual(
			{
				rows: [
					"Show file tree",
					"File tree position",
					"─",
					"Collapse all folders",
					"─",
					"Preview tabs",
					"─",
					"Word wrap",
					"Indent guides",
					"Show whitespace",
					"Scroll past end",
					"Tab size",
					"─",
					"Hide ignored files",
					"Show files from",
				],
				popupContextMenuPrevented: true,
				itemContextMenuPrevented: true,
				separatorContextMenuPrevented: true,
			},
		);
	});

	it("File tree position defaults to Automatic, putting the tree right of the chat's pane, and Left moves it", async () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);
		function side()
		{
			const column = filesPane().querySelector<HTMLElement>("[data-files-tree]");
			return {
				reversed: column?.parentElement?.classList.contains("flex-row-reverse"),
				border: [...(column?.classList ?? [])].filter((name) => /^border-[se]$/.test(name)),
			};
		}
		const before = side();
		fireEvent.click(
			within(filesPane()).getByRole(
				"button",
				{
					name: "Files settings",
				},
			),
		);
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		});
		const trigger = screen.getByRole(
			"menuitem",
			{
				name: /^File tree position/,
			},
		);
		const hint = trigger.textContent;
		fireEvent.click(trigger);
		const radios = (await screen.findAllByRole("menuitemradio")).map((item) => [
			item.textContent,
			item.getAttribute("aria-checked"),
		]);
		fireEvent.click(
			screen.getByRole(
				"menuitemradio",
				{
					name: "Left",
				},
			),
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("menu")).toBeNull();
		});

		expect(
			{
				before,
				hint,
				radios,
				stored: localStorage.getItem("ccp-file-column-position"),
				after: side(),
			},
		).toStrictEqual(
			{
				before:
				{
					reversed: true,
					border: ["border-s"],
				},
				hint: "File tree positionAutomatic",
				radios: [
					["Automatic", "true"],
					["Left", "false"],
					["Right", "false"],
				],
				stored: "left",
				after:
				{
					reversed: false,
					border: ["border-e"],
				},
			},
		);
	});

	it("Go to file or search shows its ⌘P keycap", () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);

		const button = within(filesPane()).getByRole(
			"button",
			{
				name: "Go to file or search",
			},
		);
		const tooltip = openTooltip(button);

		expect(
			{
				tooltip: tooltip.textContent,
				keyshortcuts: button.getAttribute("aria-keyshortcuts"),
				anatomy: cdsButtonAnatomy(button),
			},
		).toStrictEqual(
			{
				tooltip: "Go to file or search⌘CommandP",
				keyshortcuts: "Meta+p",
				anatomy: restingCdsButton("ghost", "", "default", undefined, true),
			},
		);
	});

	it("⌘P inside the Files pane focuses the filter with its text selected", () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);
		const input = within(filesPane()).getByRole<HTMLInputElement>(
			"searchbox",
			{
				name: "Filter files",
			},
		);
		fireEvent.change(
			input,
			{
				target:
				{
					value: "agent",
				},
			},
		);
		input.setSelectionRange(5, 5);
		input.blur();
		act(() =>
		{
			within(filesPane())
				.getByRole(
					"button",
					{
						name: "Files settings",
					},
				)
				.focus();
		});

		const event = press(CMD_P);

		expect(
			{
				prevented: event.defaultPrevented,
				focused: document.activeElement?.getAttribute("aria-label"),
				selection: [input.selectionStart, input.selectionEnd],
			},
		).toStrictEqual(
			{
				prevented: true,
				focused: "Filter files",
				selection: [0, 5],
			},
		);
	});

	function pressGoToFileFromBody(withOpenPopover: boolean)
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);
		if (withOpenPopover)
		{
			render(
				<PopoverRoot defaultOpen>
					<PopoverTrigger>Usage</PopoverTrigger>
					<PopoverContent>
						<p>Usage body</p>
					</PopoverContent>
				</PopoverRoot>,
			);
		}
		act(() =>
		{
			(document.activeElement as HTMLElement | null)?.blur();
		});
		const event = press(CMD_P);
		return {
			prevented: event.defaultPrevented,
			focused:
				document.activeElement === document.body ? "body" : document.activeElement?.getAttribute("aria-label"),
		};
	}

	it("⌘P from the body focuses the Files filter while no overlay is open", () =>
	{
		expect(pressGoToFileFromBody(false)).toStrictEqual(
			{
				prevented: true,
				focused: "Filter files",
			},
		);
	});

	it("⌘P does nothing while another overlay is open, as upstream's KA gates on zI(document)", () =>
	{
		expect(pressGoToFileFromBody(true)).toStrictEqual(
			{
				prevented: true,
				focused: "body",
			},
		);
	});

	it("Go to file or search reveals a hidden tree and focuses the filter", async () =>
	{
		registerFilesPane();
		renderSession();
		press(CMD_SHIFT_F);
		const pane = filesPane();
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Show file tree",
				},
			),
		);
		(document.activeElement as HTMLElement | null)?.blur();

		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Go to file or search",
				},
			),
		);

		await waitFor(() =>
		{
			expect(
				{
					tree: pane.querySelector("[data-files-tree]:not(.hidden)") !== null,
					focused: document.activeElement?.getAttribute("aria-label"),
				},
			).toStrictEqual(
				{
					tree: true,
					focused: "Filter files",
				},
			);
		});
	});
});

describe("Files pane tabs", () =>
{
	it("draws 13px tabs with 6px leading padding, the selected pill on the tab, and a 20x20 close button with a 4px radius that takes no focus when pressed", () =>
	{
		render(
			<FileTabsStrip
				state={
				{
					tabs: [
						{
							path: "/w/a.ts",
							preview: false,
						},
						{
							path: "/w/b.ts",
							preview: true,
						},
					],
					active: "/w/a.ts",
				}}
				dispatch={() =>
				{
				}}
			/>,
		);
		const [selected, other] = screen.getAllByRole("tab");
		const selectedClasses = selected?.className.split(" ") ?? [];
		const close = screen.getByRole(
			"button",
			{
				name: "Close a.ts",
			},
		);
		const closeClasses = close.className.split(" ");
		expect(
			{
				text: selectedClasses.includes("text-pane"),
				paddingLeft: selectedClasses.includes("pl-1.5"),
				selectedPill: selectedClasses.includes("bg-fill-control"),
				otherPill: other?.className.split(" ").includes("bg-fill-control"),
				closeSize: closeClasses.includes("size-5"),
				closeRadius: closeClasses.includes("rounded-r3"),
				closeTakesFocus: fireEvent.mouseDown(close),
			},
		).toStrictEqual(
			{
				text: true,
				paddingLeft: true,
				selectedPill: true,
				otherPill: false,
				closeSize: true,
				closeRadius: true,
				closeTakesFocus: false,
			},
		);
	});
	it("draws upstream's 12px file-type icon in each tab", () =>
	{
		render(
			<FileTypeIconSetContext value="pierre">
				<FileTabsStrip
					state={
					{
						tabs: [
							{
								path: "/w/README.md",
								preview: false,
							},
						],
						active: "/w/README.md",
					}}
					dispatch={() =>
					{
					}}
				/>
			</FileTypeIconSetContext>,
		);
		const svg = screen.getByRole("tab").querySelector("svg");

		expect(
			{
				fileTypeIcon: svg?.hasAttribute("data-file-type-icon"),
				width: svg?.style.width,
				className: svg?.getAttribute("class"),
				fill: svg?.querySelector("path")?.getAttribute("fill"),
			},
		).toStrictEqual(
			{
				fileTypeIcon: true,
				width: "12px",
				className: "shrink-0 text-ink-muted",
				fill: "var(--fti-markdown)",
			},
		);
	});

	it.each([
		[
			"github-light",
			{
				coloured: true,
				width: "12px",
				glyph: false,
			},
		],
		[
			"claude-light",
			{
				coloured: false,
				width: "12px",
				glyph: true,
			},
		],
	] as const)("follows the %s code theme for the pane's tab icons", async (theme, expected) =>
	{
		localStorage.setItem("ccp-code-theme-light", theme);
		requestFileOpen(
			"files-pane-icons",
			{
				path: "/w/README.md",
			},
		);
		unregister = registerPane(
			"files",
			{
				title: "Files",
				header: "custom",
				render: (chrome) => (
					<FilesPaneView
						chrome={chrome}
						sessionId="files-pane-icons"
						sessionFiles={SESSION_FILES}
						unscannedRecordCount={0}
					/>
				),
			},
		);
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>(async () =>
				Promise.resolve(
					Response.json(
						{},
						{
							status: 404,
						},
					),
				),
			),
		);
		render(
			<QueryClientProvider
				client={
					new QueryClient(
						{
							defaultOptions:
							{
								queries:
								{
									retry: false,
								},
							},
						},
					)
				}
			>
				<ToastProvider>
					<SettingsProvider>
						<TileHost
							sessionId="files-pane"
							onExpandWithoutPane={() =>
							{
							}}
						>
							<FilesPaneShortcut />
						</TileHost>
					</SettingsProvider>
				</ToastProvider>
			</QueryClientProvider>,
		);
		press(CMD_SHIFT_F);
		const tab = await within(filesPane()).findByRole("tab");
		const svg = tab.querySelector("svg");

		expect(
			{
				coloured: tab.querySelector("[data-file-type-icon]") !== null,
				width: svg?.style.width,
				glyph: tab.querySelector(".lucide-sticky-note") !== null,
			},
		).toStrictEqual(expected);
	});
	it("publishes its file tabs to the side panel strip, which shows, keeps, moves and closes them, also from behind another tab", async () =>
	{
		localStorage.setItem("ccp-code-theme-light", "github-light");
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>(async () =>
				Promise.resolve(
					Response.json(
						{},
						{
							status: 404,
						},
					),
				),
			),
		);
		saveFileTabs(
			"files-strip",
			{
				tabs: [
					{
						path: "/repo/src/a.ts",
						preview: false,
					},
					{
						path: "/repo/b.ts",
						preview: true,
					},
				],
				active: "/repo/src/a.ts",
			},
		);
		saveSidePanelTabs(
			"files-strip",
			{
				tabs: ["files", "links"],
				order: [],
				active: "files",
				hidden: true,
				groups: [],
			},
		);
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				header: "custom",
				publishesPages: true,
				render: (chrome) => (
					<FilesPaneView
						chrome={chrome}
						sessionId="files-strip"
						cwd="/repo"
						sessionFiles={SESSION_FILES}
						unscannedRecordCount={0}
					/>
				),
			},
		);
		const unregisterLinks = registerPane(
			"links",
			{
				title: "Links",
				render: () => <p>links body</p>,
			},
		);
		unregister = () =>
		{
			unregisterFiles();
			unregisterLinks();
		};
		render(
			<QueryClientProvider
				client={
					new QueryClient(
						{
							defaultOptions:
							{
								queries:
								{
									retry: false,
								},
							},
						},
					)
				}
			>
				<ToastProvider>
					<SettingsProvider>
						<TileHost sessionId="files-strip">
							<SessionPaneControls facts={{}} />
						</TileHost>
					</SettingsProvider>
				</ToastProvider>
			</QueryClientProvider>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		const strip = screen.getByRole(
			"tablist",
			{
				name: "Side panel tabs",
			},
		);
		const box = (id: string) =>
		{
			const found = strip.querySelector<HTMLElement>(`[data-vtb-id="${id}"]`);
			if (found === null) throw new Error(`no strip tab ${id}`);
			return found;
		};
		const tab = (id: string) => within(box(id)).getByRole("tab");
		const tabs = () =>
			[...strip.children].map((child) => [
				child.getAttribute("data-vtb-id"),
				child.querySelector("[role=tab]")?.getAttribute("aria-selected"),
				child.querySelector("[data-vtb-label]")?.textContent,
			]);
		await waitFor(() => tab("file:/repo/b.ts"));
		const opened = tabs();
		const tablists = screen.getAllByRole("tablist").map((list) => list.getAttribute("aria-label"));
		const icon = tab("file:/repo/b.ts").querySelector<HTMLElement>("[data-vtb-lead] [data-file-type-icon]");
		const hints = (tab("file:/repo/b.ts").getAttribute("aria-describedby") ?? "")
			.split(" ")
			.map((id) => document.getElementById(id)?.textContent);
		const tooltip = openTooltip(tab("file:/repo/src/a.ts")).textContent;

		fireEvent.click(tab("file:/repo/b.ts"));
		const activated = tabs();
		fireEvent.doubleClick(tab("file:/repo/b.ts"));
		const kept = tabs();
		fireEvent.keyDown(
			tab("file:/repo/src/a.ts"),
			{
				key: "ArrowRight",
				ctrlKey: true,
				shiftKey: true,
			},
		);
		const moved = tabs();
		fireEvent.contextMenu(tab("file:/repo/b.ts"));
		const menu = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);

		fireEvent.click(tab("links"));
		const behind = tabs();
		fireEvent.keyDown(
			tab("links"),
			{
				key: "Home",
			},
		);
		const walked = tabs();
		const panels = () => screen.getAllByRole("tabpanel").map((panel) => panel.getAttribute("aria-label"));
		fireEvent.click(tab("links"));
		const behindPanels = panels();
		fireEvent.contextMenu(tab("file:/repo/b.ts"));
		fireEvent.click(
			await screen.findByRole(
				"menuitem",
				{
					name: "Reveal in file tree",
				},
			),
		);
		const revealedPanels = panels();
		fireEvent.keyDown(
			tab("file:/repo/b.ts"),
			{
				key: "Delete",
			},
		);
		const closedOne = tabs();
		fireEvent.click(within(box("file:/repo/src/a.ts")).getByLabelText("Close a.ts"));

		expect(
			{
				opened,
				tablists,
				icon: icon?.style.width,
				hints,
				tooltip,
				activated,
				kept,
				moved,
				menu,
				behind,
				walked,
				behindPanels,
				revealedPanels,
				closedOne,
				closedLast: tabs(),
			},
		).toStrictEqual(
			{
				opened: [
					["file:/repo/src/a.ts", "true", "a.ts"],
					["file:/repo/b.ts", "false", "b.ts, preview"],
					["links", "false", "Links"],
				],
				tablists: ["Side panel tabs"],
				icon: "20px",
				hints: [
					"Press Delete or Backspace to close the tab.",
					"Press Control+Shift+Left Arrow or Right Arrow to move the tab.",
				],
				tooltip: "a.tssrc",
				activated: [
					["file:/repo/src/a.ts", "false", "a.ts"],
					["file:/repo/b.ts", "true", "b.ts, preview"],
					["links", "false", "Links"],
				],
				kept: [
					["file:/repo/src/a.ts", "false", "a.ts"],
					["file:/repo/b.ts", "true", "b.ts"],
					["links", "false", "Links"],
				],
				moved: [
					["file:/repo/b.ts", "true", "b.ts"],
					["file:/repo/src/a.ts", "false", "a.ts"],
					["links", "false", "Links"],
				],
				menu: [
					"Close tab",
					"Close other tabs",
					"Close tabs to the right",
					"Close all tabs",
					"Attach as context",
					"Copy",
					"Reveal in file tree",
					"Reorder",
					"Move 2 tabs to",
				],
				behind: [
					["file:/repo/b.ts", "false", "b.ts"],
					["file:/repo/src/a.ts", "false", "a.ts"],
					["links", "true", "Links"],
				],
				behindPanels: ["Links"],
				revealedPanels: ["Files"],
				walked: [
					["file:/repo/b.ts", "true", "b.ts"],
					["file:/repo/src/a.ts", "false", "a.ts"],
					["links", "false", "Links"],
				],
				closedOne: [
					["file:/repo/src/a.ts", "true", "a.ts"],
					["links", "false", "Links"],
				],
				// The pane goes with its last file.
				closedLast: [["links", "true", "Links"]],
			},
		);
	});

	it("⌘-click on a code link opens a quoted path in the pane and a URL in a new browser tab, unless the file changed meanwhile", async () =>
	{
		const contents: Record<string, string> =
		{
			"/repo/src/a.ts": 'import "./b";\nimport "./missing";\n// https://example.com/docs',
			"/repo/src/b.ts": "export {};",
			"/repo/src/c.ts": "export {};",
		};
		let answerFileRefs = Promise.resolve();
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string, init?: RequestInit) =>
			{
				if (input === "/api/file-refs")
				{
					const {paths} = JSON.parse(String(init?.body)) as
					{
						paths: string[];
					};
					await answerFileRefs;
					return Response.json(
						{
							statuses: Object.fromEntries(
								paths.map((path) => [path, path in contents ? "exists" : "missing"]),
							),
						},
					);
				}
				const {pathname} = new URL(input, "http://localhost");
				const path = pathname.startsWith("/api/file/")
					? decodeFilePath(pathname.slice("/api/file/".length))
					: null;
				const content = path === null ? undefined : contents[path];
				return content === undefined
					? Response.json(
							{},
							{
								status: 404,
							},
						)
					: Response.json(
							{
								content,
								path,
							},
						);
			}),
		);
		const openWindow = vi.fn<typeof window.open>(() => null);
		vi.stubGlobal("open", openWindow);
		saveFileTabs(
			"files-code-links",
			{
				tabs: ["a", "c"].map((name) => (
				{
					path: `/repo/src/${name}.ts`,
					preview: false,
				})),
				active: "/repo/src/a.ts",
			},
		);
		unregister = registerPane(
			"files",
			{
				title: "Files",
				header: "custom",
				render: (chrome) => (
					<FilesPaneView
						chrome={chrome}
						sessionId="files-code-links"
						cwd="/repo"
						sessionFiles={SESSION_FILES}
						unscannedRecordCount={0}
					/>
				),
			},
		);
		render(
			<QueryClientProvider
				client={
					new QueryClient(
						{
							defaultOptions:
							{
								queries:
								{
									retry: false,
								},
							},
						},
					)
				}
			>
				<ToastProvider>
					<SettingsProvider>
						<TileHost
							sessionId="files-code-links"
							onExpandWithoutPane={() =>
							{
							}}
						>
							<FilesPaneShortcut />
						</TileHost>
					</SettingsProvider>
				</ToastProvider>
			</QueryClientProvider>,
		);
		press(CMD_SHIFT_F);
		const activeTab = () =>
			within(filesPane())
				.getAllByRole("tab")
				.find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
		const selectTab = (name: string) =>
		{
			const tab = within(filesPane())
				.getAllByRole("tab")
				.find((candidate) => candidate.textContent.includes(name));
			if (tab === undefined) throw new Error(`no tab ${name}`);
			fireEvent.click(tab);
		};
		const commandClick = async (link: string) =>
		{
			const element = await waitFor(() =>
			{
				const found = filesPane().querySelector(`[data-code-link="${link}"]`);
				if (found === null) throw new Error(`no code link ${link}`);
				return found;
			});
			const init =
			{
				button: 0,
				detail: 1,
				metaKey: true,
			};
			fireEvent.mouseDown(element, init);
			fireEvent.mouseUp(element, init);
		};
		const settle = async () =>
			act(async () =>
			{
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});

		await commandClick("https://example.com/docs");
		await commandClick("./missing");
		await settle();
		const afterMissing = activeTab();

		let answer = (): void =>
		{
		};
		answerFileRefs = new Promise((resolve) =>
		{
			answer = resolve;
		});
		await commandClick("./b");
		selectTab("c.ts");
		answer();
		await settle();
		const afterLateAnswer = activeTab();

		selectTab("a.ts");
		await commandClick("./b");
		await settle();

		expect(
			{
				windows: openWindow.mock.calls,
				afterMissing,
				afterLateAnswer,
				afterPath: activeTab(),
			},
		).toStrictEqual(
			{
				windows: [["https://example.com/docs", "_blank", "noopener,noreferrer"]],
				afterMissing: "a.ts",
				afterLateAnswer: "c.ts",
				afterPath: "b.ts, preview",
			},
		);
	});

	it("reveals an inactive tab's hover-only close button on touch", () =>
	{
		render(
			<FileTabsStrip
				state={
				{
					tabs: [
						{
							path: "/w/a.ts",
							preview: false,
						},
						{
							path: "/w/b.ts",
							preview: false,
						},
					],
					active: "/w/a.ts",
				}}
				dispatch={() =>
				{
				}}
			/>,
		);

		expect(
			screen
				.getByRole(
					"button",
					{
						name: "Close b.ts",
					},
				)
				.className.includes(TOUCH_REVEAL),
		).toBe(true);
	});

	it("shows the name and its folder in a tooltip and describes the close and move keys, without a native title", () =>
	{
		render(
			<FileTabsStrip
				state={
				{
					tabs: [
						{
							path: "/w/.llm/plan.md",
							preview: false,
						},
					],
					active: "/w/.llm/plan.md",
				}}
				dispatch={() =>
				{
				}}
				cwd="/w"
			/>,
		);
		const tab = screen.getByRole("tab");
		const descriptions = (tab.getAttribute("aria-describedby") ?? "")
			.split(" ")
			.map((id) => document.getElementById(id)?.textContent);
		const tooltip = openTooltip(tab);

		expect(
			{
				tooltip: tooltip.textContent,
				folderMuted: tooltip.querySelector("[data-tooltip-detail]")?.textContent,
				descriptions,
				title: tab.getAttribute("title"),
				parentRole: tab.parentElement?.getAttribute("role"),
			},
		).toStrictEqual(
			{
				tooltip: "plan.md.llm",
				folderMuted: ".llm",
				descriptions: [
					"Press Delete or Backspace to close the file",
					"Press Control+Shift+Left Arrow or Right Arrow to move the file",
				],
				title: null,
				parentRole: "presentation",
			},
		);
	});
});
