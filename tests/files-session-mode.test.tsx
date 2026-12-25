// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {FILES_TREE_COACH_MARK_KEY, FilesPaneView} from "../src/components/panes/files-pane";
import {consumeFilesFocus, requestFilesFocus} from "../src/components/panes/files-filter-focus";
import {FilesPaneShortcut} from "../src/components/panes/files-pane-shortcut";
import
{
	DEFAULT_FILE_SOURCE_SELECTION,
	FILE_SOURCE_SELECTION_STORAGE_KEY,
	sessionFileLabel,
} from "../src/components/panes/session-file-sources";
import {PanePagesContext, type PanePagesApi, type PublishedPages} from "../src/components/panes/pane-pages-context";
import {resetEmptyFilesTabs, setEmptyFilesTab} from "../src/components/panes/empty-files-tab";
import {resetFilesTreeShown} from "../src/components/panes/files-tree-shown";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastProvider} from "../src/components/toast";
import {decodeFilePath} from "../src/lib/api/file";
import type {SessionFilesResponse} from "../src/lib/api/session-files";
import {writeClipboardText} from "../src/lib/clipboard";
import {TOUCH_REVEAL} from "../src/lib/touch-reveal";
import type {SessionFiles} from "../src/lib/session-files";
import {TITLED_LAYOUT, coachMarkLayout} from "./coach-mark-layout";
import {installLocalStorage} from "./fake-storage";
import {installWidthObservers, type WidthObservers} from "./helpers/width-observer";

vi.mock("../src/lib/clipboard", () => (
{
	writeClipboardText: vi.fn<typeof import("../src/lib/clipboard").writeClipboardText>(),
}));

const SESSION_ID = "session-mode";
const CWD = "/home/alice/example";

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
			path: "~/example/src/read-only.ts",
			absolutePath: "/home/alice/example/src/read-only.ts",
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

const ROOT_LISTING: SessionFilesResponse =
{
	kind: "listing",
	dir: "",
	entries: [
		{
			name: "src",
			relPath: "src",
			isDirectory: true,
		},
		{
			name: "agent.ts",
			relPath: "agent.ts",
			isDirectory: false,
		},
	],
	partial: false,
};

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

let listing: SessionFilesResponse;
let fileContents: Map<string, string>;
let fileRequests: string[];

function stubFetch(): void
{
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: string) =>
		{
			const url = new URL(input, "http://localhost");
			if (url.pathname.startsWith("/api/sessions/")) return Promise.resolve(Response.json(listing));
			if (url.pathname.startsWith("/api/file/"))
			{
				const path = decodeFilePath(url.pathname.slice("/api/file/".length)) ?? "";
				fileRequests.push(path);
				const content = fileContents.get(path);
				if (content === undefined)
				{
					return Promise.resolve(
						Response.json(
							{
								error: "File not found",
							},
							{
								status: 404,
							},
						),
					);
				}
				return Promise.resolve(
					Response.json(
						{
							content,
							path,
						},
					),
				);
			}
			return Promise.resolve(
				Response.json(
					{
						error: "unexpected",
					},
					{
						status: 500,
					},
				),
			);
		}),
	);
}

async function flush(): Promise<void>
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

let unregister: () => void = () =>
{
};

interface OpenOptions
{
	sessionFiles?: SessionFiles;
	unscanned?: number;
	sessionId?: string;
	/** Press ⇧⌘F after rendering; off when the stored layout already has the pane open. */
	toggle?: boolean;
	/** Publishes the file tabs as a pane of the side panel does, instead of drawing them. */
	inSidePanel?: boolean;
}

/** The pages the Files pane last published to the side panel's strip. */
let publishedPages: PublishedPages | null = null;
const SIDE_PANEL_PAGES: PanePagesApi =
{
	register: (_kind, pages) =>
	{
		publishedPages = pages;
	},
	shown: true,
};

async function openPane({
	sessionFiles = SESSION_FILES,
	unscanned = 0,
	sessionId = SESSION_ID,
	toggle = true,
	inSidePanel = false,
}: OpenOptions = {}): Promise<HTMLElement>
{
	unregister = registerPane(
		"files",
		{
			title: "Files",
			header: "custom",
			render: (chrome) => (
				<PanePagesContext value={inSidePanel ? SIDE_PANEL_PAGES : null}>
					<FilesPaneView
						chrome={chrome}
						sessionId={sessionId}
						cwd={CWD}
						sessionFiles={sessionFiles}
						unscannedRecordCount={unscanned}
					/>
				</PanePagesContext>
			),
		},
	);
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
	render(
		<QueryClientProvider client={queryClient}>
			<SettingsProvider>
				<ToastProvider>
					<TileHost
						sessionId={SESSION_ID}
						onExpandWithoutPane={() =>
						{
						}}
					>
						<FilesPaneShortcut />
					</TileHost>
				</ToastProvider>
			</SettingsProvider>
		</QueryClientProvider>,
	);
	if (toggle) pressFilesShortcut();
	await flush();
	return screen.getByRole(
		"region",
		{
			name: "Files",
		},
	);
}

function pressFilesShortcut(): void
{
	act(() =>
	{
		document.body.dispatchEvent(
			new KeyboardEvent(
				"keydown",
				{
					bubbles: true,
					cancelable: true,
					key: "f",
					code: "KeyF",
					metaKey: true,
					shiftKey: true,
				},
			),
		);
	});
}

function filterInput(pane: HTMLElement): HTMLInputElement
{
	return within(pane).getByLabelText("Filter files");
}

function sessionRows(pane: HTMLElement): Array<string | null>
{
	return [...pane.querySelectorAll("[data-session-file-open]")].map((row) => row.textContent);
}

function modeState(pane: HTMLElement): Array<[string, string | null]>
{
	return within(pane)
		.getAllByRole("radio")
		.map((radio) => [radio.textContent, radio.getAttribute("aria-checked")]);
}

async function switchMode(pane: HTMLElement, mode: "Workspace" | "Session"): Promise<void>
{
	fireEvent.click(
		within(pane).getByRole(
			"radio",
			{
				name: mode,
			},
		),
	);
	await flush();
}

async function openSourcesSubmenu(pane: HTMLElement): Promise<void>
{
	fireEvent.click(
		within(pane).getByRole(
			"button",
			{
				name: "Files settings",
			},
		),
	);
	await flush();
	const trigger = screen.getByRole(
		"menuitem",
		{
			name: /Show files from/,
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
	await flush();
}

function sourceItems(): Array<[string, string | null]>
{
	return screen
		.getAllByRole("menuitemcheckbox")
		.filter((item) => /\(\d+\)$/.test(item.textContent))
		.map((item) => [item.textContent, item.getAttribute("aria-checked")]);
}

beforeEach(() =>
{
	installLocalStorage();
	resetEmptyFilesTabs();
	resetFilesTreeShown();
	listing = ROOT_LISTING;
	fileContents = new Map();
	fileRequests = [];
	stubFetch();
	vi.mocked(writeClipboardText).mockReset();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.stubGlobal("IntersectionObserver", FakeObserver);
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
	unregister();
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("sessionFileLabel", () =>
{
	it.each([
		["inside the working directory", "/home/alice/example/src/a.ts", CWD, "src/a.ts"],
		["the working directory itself", CWD, CWD, CWD],
		["a sibling sharing a prefix", "/home/alice/example-2/a.ts", CWD, "/home/alice/example-2/a.ts"],
		["outside the working directory", "/home/alice/notes/user.md", CWD, "/home/alice/notes/user.md"],
		["a trailing slash on the cwd", "/home/alice/example/a.ts", `${CWD}/`, "a.ts"],
		["no working directory", "/home/alice/example/a.ts", undefined, "/home/alice/example/a.ts"],
	])("%s", (_name, absolutePath, cwd, expected) =>
	{
		expect(sessionFileLabel(absolutePath, cwd)).toBe(expected);
	});
});

describe("Files pane mode switch", () =>
{
	it("defaults to Workspace and keeps the filter query across mode switches", async () =>
	{
		const pane = await openPane();
		const initial = modeState(pane);

		fireEvent.change(
			filterInput(pane),
			{
				target:
				{
					value: "AGENT",
				},
			},
		);
		await switchMode(pane, "Session");
		const inSession =
		{
			mode: modeState(pane),
			query: filterInput(pane).value,
			rows: sessionRows(pane),
			tree: within(pane).queryByRole(
				"tree",
				{
					name: "Project files",
				},
			),
		};
		await switchMode(pane, "Workspace");

		expect(
			{
				group: within(pane).getByRole("radiogroup").getAttribute("aria-label"),
				initial,
				inSession,
				backInWorkspace:
				{
					mode: modeState(pane),
					query: filterInput(pane).value,
					rows: sessionRows(pane),
				},
			},
		).toStrictEqual(
			{
				group: "File list",
				initial: [
					["Workspace", "true"],
					["Session", "false"],
				],
				inSession:
				{
					mode: [
						["Workspace", "false"],
						["Session", "true"],
					],
					query: "AGENT",
					rows: ["agent.ts"],
					tree: null,
				},
				backInWorkspace:
				{
					mode: [
						["Workspace", "true"],
						["Session", "false"],
					],
					query: "AGENT",
					rows: [],
				},
			},
		);
	});

	it("offers only the Session list when the session has no working directory", async () =>
	{
		listing =
		{
			kind: "no-cwd",
		};
		const pane = await openPane();

		await waitFor(() =>
		{
			expect(sessionRows(pane)).toHaveLength(3);
		});
		expect(
			{
				radios: within(pane).queryAllByRole("radio"),
				tree: within(pane).queryByRole(
					"tree",
					{
						name: "Project files",
					},
				),
			},
		).toStrictEqual(
			{
				radios: [],
				tree: null,
			},
		);
	});
});

describe("Session mode rows", () =>
{
	it("labels paths relative to cwd, absolute outside it, with hover jump chips", async () =>
	{
		const pane = await openPane();
		await switchMode(pane, "Session");

		const rows = [...pane.querySelectorAll<HTMLElement>("[data-session-file]")].map((row) => (
		{
			label: row.querySelector("[data-session-file-open]")?.textContent,
			title: row.querySelector("[data-session-file-open]")?.getAttribute("title"),
			direction: row.querySelector("[data-session-file-open]")?.getAttribute("dir"),
			chips: within(row.querySelector<HTMLElement>("[data-jump-popover]") ?? row)
				.getAllByRole(
					"button",
					{
						name: /^Jump to file mention/,
					},
				)
				.map((chip) => chip.textContent),
		}));

		expect(rows).toStrictEqual([
			{
				label: "agent.ts",
				title: "/home/alice/example/agent.ts",
				direction: "rtl",
				chips: ["1", "2"],
			},
			{
				label: "src/read-only.ts",
				title: "/home/alice/example/src/read-only.ts",
				direction: "rtl",
				chips: ["1"],
			},
			{
				label: "/home/alice/notes/user.md",
				title: "/home/alice/notes/user.md",
				direction: "rtl",
				chips: ["1"],
			},
		]);
	});

	it("filters the displayed labels case-insensitively", async () =>
	{
		const pane = await openPane();
		await switchMode(pane, "Session");

		fireEvent.change(
			filterInput(pane),
			{
				target:
				{
					value: "SRC/",
				},
			},
		);
		const src = sessionRows(pane);
		fireEvent.change(
			filterInput(pane),
			{
				target:
				{
					value: "zzz",
				},
			},
		);

		expect(
			{
				src,
				none: sessionRows(pane),
				emptyMessage: within(pane).getByText("No files match “zzz”.").textContent,
			},
		).toStrictEqual(
			{
				src: ["src/read-only.ts"],
				none: [],
				emptyMessage: "No files match “zzz”.",
			},
		);
	});

	it("reports a coverage note while the transcript window hides earlier records", async () =>
	{
		const pane = await openPane(
			{
				unscanned: 3200,
			},
		);
		await switchMode(pane, "Session");

		expect(within(pane).getByRole("note").textContent).toBe(
			"Counted from the loaded messages only — 3200 earlier records have not been scanned. Load earlier messages to include them.",
		);
	});

	it("reveals the hover-only copy button on touch", async () =>
	{
		const pane = await openPane();
		await switchMode(pane, "Session");
		const copyButton = within(pane).getByRole(
			"button",
			{
				name: "Copy /home/alice/example/agent.ts",
			},
		);

		expect(copyButton.className.includes(TOUCH_REVEAL)).toBe(true);
	});

	it("copies the absolute path and confirms only a successful write", async () =>
	{
		vi.mocked(writeClipboardText).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		const pane = await openPane();
		await switchMode(pane, "Session");
		const copyButton = within(pane).getByRole(
			"button",
			{
				name: "Copy /home/alice/example/agent.ts",
			},
		);

		fireEvent.click(copyButton);
		await waitFor(() =>
		{
			expect(vi.mocked(writeClipboardText).mock.calls).toStrictEqual([["/home/alice/example/agent.ts"]]);
		});
		expect(copyButton.getAttribute("title")).toBe("Copy absolute path");

		fireEvent.click(copyButton);
		await waitFor(() =>
		{
			expect(copyButton.getAttribute("title")).toBe("Copied");
		});
	});
});

describe("Show files from submenu", () =>
{
	it("lists every source with its count and filters rows by the selection", async () =>
	{
		const pane = await openPane();
		await switchMode(pane, "Session");
		await openSourcesSubmenu(pane);
		const initial = sourceItems();

		fireEvent.click(
			screen.getByRole(
				"menuitemcheckbox",
				{
					name: "Read (2)",
				},
			),
		);
		await flush();

		expect(
			{
				initial,
				after: sourceItems(),
				rows: sessionRows(pane),
			},
		).toStrictEqual(
			{
				initial: [
					["User message (1)", "true"],
					["Agent message (1)", "true"],
					["Read (2)", "true"],
					["Edit/Write (0)", "true"],
					["Bash (0)", "true"],
					["Grep/Glob (0)", "true"],
					["Thinking (0)", "true"],
					["Other (0)", "true"],
				],
				after: [
					["User message (1)", "true"],
					["Agent message (1)", "true"],
					["Read (2)", "false"],
					["Edit/Write (0)", "true"],
					["Bash (0)", "true"],
					["Grep/Glob (0)", "true"],
					["Thinking (0)", "true"],
					["Other (0)", "true"],
				],
				rows: ["agent.ts", "/home/alice/notes/user.md"],
			},
		);
	});

	it("Unselect all removes every row and persists the selection", async () =>
	{
		const pane = await openPane();
		await switchMode(pane, "Session");
		await openSourcesSubmenu(pane);

		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Unselect all",
				},
			),
		);
		await flush();

		expect(
			{
				rows: sessionRows(pane),
				emptyMessage: within(pane).getByText("No files match the selected sources.").textContent,
			},
		).toStrictEqual(
			{
				rows: [],
				emptyMessage: "No files match the selected sources.",
			},
		);
		await waitFor(() =>
		{
			expect(JSON.parse(localStorage.getItem(FILE_SOURCE_SELECTION_STORAGE_KEY) ?? "null")).toStrictEqual(
				{
					userMessage: false,
					agentMessage: false,
					read: false,
					editWrite: false,
					bash: false,
					grepGlob: false,
					thinking: false,
					other: false,
				},
			);
		});
	});

	it("hydrates a stored source selection", async () =>
	{
		localStorage.setItem(
			FILE_SOURCE_SELECTION_STORAGE_KEY,
			JSON.stringify(
				{
					userMessage: false,
					agentMessage: true,
					read: false,
					editWrite: true,
					bash: false,
					grepGlob: true,
					thinking: false,
					other: true,
				},
			),
		);
		const pane = await openPane();
		await openSourcesSubmenu(pane);

		expect(sourceItems().map(([, checked]) => checked)).toStrictEqual([
			"false",
			"true",
			"false",
			"true",
			"false",
			"true",
			"false",
			"true",
		]);
	});

	it("ignores a malformed or incomplete stored source selection", async () =>
	{
		localStorage.setItem(
			FILE_SOURCE_SELECTION_STORAGE_KEY,
			JSON.stringify(
				{
					userMessage: false,
					read: "yes",
				},
			),
		);
		const pane = await openPane();

		await waitFor(() =>
		{
			expect(localStorage.getItem(FILE_SOURCE_SELECTION_STORAGE_KEY)).toBe(
				JSON.stringify(DEFAULT_FILE_SOURCE_SELECTION),
			);
		});
		await openSourcesSubmenu(pane);
		expect(sourceItems().map(([, checked]) => checked)).toStrictEqual([
			"true",
			"true",
			"true",
			"true",
			"true",
			"true",
			"true",
			"true",
		]);
	});
});

describe("Opening a session file", () =>
{
	it("clicking a row opens the file in the viewer", async () =>
	{
		fileContents.set("/home/alice/example/agent.ts", "export const agent = 1;\n");
		const pane = await openPane();
		await switchMode(pane, "Session");

		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "agent.ts",
				},
			),
		);
		// Read whole lines: once an earlier test has loaded Shiki, each line arrives split into token spans.
		await waitFor(() =>
		{
			expect([...pane.querySelectorAll(".cm-line")].map((line) => line.textContent)).toContain(
				"export const agent = 1;",
			);
		});

		expect(
			{
				requests: fileRequests,
				current: within(pane)
					.getByRole(
						"button",
						{
							name: "agent.ts",
							// Not the breadcrumb's segment of the same name.
							current: true,
						},
					)
					.getAttribute("aria-current"),
				emptyState: within(pane).queryByText("Open files appear here"),
			},
		).toStrictEqual(
			{
				requests: ["/home/alice/example/agent.ts"],
				current: "true",
				emptyState: null,
			},
		);
	});

	it("shows Couldn’t find this file when the file no longer exists", async () =>
	{
		const pane = await openPane();
		await switchMode(pane, "Session");

		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "/home/alice/notes/user.md",
				},
			),
		);

		await waitFor(() =>
		{
			expect(within(pane).getByText("Couldn’t find this file").textContent).toBe("Couldn’t find this file");
		});
		expect(
			within(pane).getByText(
				"/home/alice/notes/user.md",
				{
					selector: "p",
				},
			).tagName,
		).toBe("P");
	});
});

function tabStrip(pane: HTMLElement): Array<
{
	name: string;
	selected: string | null;
	italic: boolean;
}>
{
	const list = within(pane).queryByRole(
		"tablist",
		{
			name: "Open files",
		},
	);
	if (list === null) return [];
	return within(list)
		.getAllByRole("tab")
		.map((tab) => (
		{
			name: tab.textContent,
			selected: tab.getAttribute("aria-selected"),
			italic: tab.className.split(/\s+/).includes("italic"),
		}));
}

async function treeFile(pane: HTMLElement, name: string): Promise<HTMLElement>
{
	return waitFor(() =>
	{
		const row = [...pane.querySelectorAll<HTMLElement>("[data-tree-row]")].find(
			(candidate) => candidate.querySelector("[data-tree-name]")?.textContent === name,
		);
		const button = row?.querySelector<HTMLElement>("[data-tree-primary]");
		if (!button) throw new Error(`no tree row ${name}`);
		return button;
	});
}

describe("File tabs", () =>
{
	beforeEach(() =>
	{
		fileContents.set("/home/alice/example/agent.ts", "export const agent = 1;\n");
		fileContents.set("/home/alice/example/src/read-only.ts", "export const ro = 1;\n");
	});

	it("a tree click opens an italic preview tab that replaces the header title", async () =>
	{
		const pane = await openPane();
		expect(
			within(pane).queryByText(
				"Files",
				{
					selector: "[data-pane-title]",
				},
			),
		).not.toBeNull();

		fireEvent.click(await treeFile(pane, "agent.ts"));
		await flush();

		expect(
			{
				tabs: tabStrip(pane),
				title: within(pane).queryByText(
					"Files",
					{
						selector: "[data-pane-title]",
					},
				),
				tabName: within(pane).getByRole("tab").getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				tabs: [
					{
						name: "agent.ts, preview",
						selected: "true",
						italic: true,
					},
				],
				title: null,
				tabName: null,
			},
		);
		await waitFor(() =>
		{
			expect(fileRequests).toStrictEqual(["/home/alice/example/agent.ts"]);
		});
	});

	it("a double-click pins, and the next click opens a new preview tab beside it", async () =>
	{
		const pane = await openPane();
		fireEvent.doubleClick(await treeFile(pane, "agent.ts"));
		await flush();
		await switchMode(pane, "Session");
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "src/read-only.ts",
				},
			),
		);
		await flush();
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "/home/alice/notes/user.md",
				},
			),
		);
		await flush();

		expect(tabStrip(pane)).toStrictEqual([
			{
				name: "agent.ts",
				selected: "false",
				italic: false,
			},
			{
				name: "user.md, preview",
				selected: "true",
				italic: true,
			},
		]);
	});

	it("double-clicking a preview tab pins it", async () =>
	{
		const pane = await openPane();
		fireEvent.click(await treeFile(pane, "agent.ts"));
		await flush();
		const row = (await treeFile(pane, "agent.ts")).closest("[data-tree-row]");
		const previewRow = [row?.getAttribute("aria-current"), row?.getAttribute("aria-selected")];
		fireEvent.doubleClick(within(pane).getByRole("tab"));
		await flush();

		expect(
			{
				tabs: tabStrip(pane),
				previewRow,
				pinnedRow: [row?.getAttribute("aria-current"), row?.getAttribute("aria-selected")],
			},
		).toStrictEqual(
			{
				tabs: [
					{
						name: "agent.ts",
						selected: "true",
						italic: false,
					},
				],
				previewRow: ["true", "false"],
				pinnedRow: ["true", "true"],
			},
		);
	});

	it("Delete closes the focused tab and ⌃⇧→ moves it", async () =>
	{
		const pane = await openPane();
		await switchMode(pane, "Session");
		fireEvent.doubleClick(
			within(pane).getByRole(
				"button",
				{
					name: "agent.ts",
				},
			),
		);
		await flush();
		fireEvent.doubleClick(
			within(pane).getByRole(
				"button",
				{
					name: "src/read-only.ts",
				},
			),
		);
		await flush();
		fireEvent.doubleClick(
			within(pane).getByRole(
				"button",
				{
					name: "/home/alice/notes/user.md",
				},
			),
		);
		await flush();

		const [first] = within(pane).getAllByRole("tab");
		if (!first) throw new Error("no tab");
		fireEvent.keyDown(
			first,
			{
				key: "ArrowRight",
				ctrlKey: true,
				shiftKey: true,
			},
		);
		await flush();
		const moved = tabStrip(pane).map((tab) => tab.name);
		const readOnly = within(pane).getByRole(
			"tab",
			{
				name: "read-only.ts",
			},
		);
		fireEvent.keyDown(
			readOnly,
			{
				key: "Delete",
			},
		);
		await flush();

		expect(
			{
				moved,
				closed: tabStrip(pane),
			},
		).toStrictEqual(
			{
				moved: ["read-only.ts", "agent.ts", "user.md"],
				closed: [
					{
						name: "agent.ts",
						selected: "false",
						italic: false,
					},
					{
						name: "user.md",
						selected: "true",
						italic: false,
					},
				],
			},
		);
	});

	it("the close button closes a tab and the last close restores the title", async () =>
	{
		const pane = await openPane();
		fireEvent.click(await treeFile(pane, "agent.ts"));
		await flush();
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Close agent.ts",
				},
			),
		);
		await flush();

		expect(
			{
				tabs: tabStrip(pane),
				title: within(pane).queryByText(
					"Files",
					{
						selector: "[data-pane-title]",
					},
				)?.textContent,
				empty: within(pane).queryByText("Open files appear here")?.textContent,
			},
		).toStrictEqual(
			{
				tabs: [],
				title: "Files",
				empty: "Open files appear here",
			},
		);
	});

	it("with Preview tabs off, every open pins", async () =>
	{
		const pane = await openPane();
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Files settings",
				},
			),
		);
		await flush();
		const item = screen.getByRole(
			"menuitemcheckbox",
			{
				name: "Preview tabs",
			},
		);
		const checkedByDefault = item.getAttribute("aria-checked");
		fireEvent.click(item);
		await flush();
		fireEvent.click(await treeFile(pane, "agent.ts"));
		await flush();
		await switchMode(pane, "Session");
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "src/read-only.ts",
				},
			),
		);
		await flush();

		expect(
			{
				checkedByDefault,
				tabs: tabStrip(pane),
			},
		).toStrictEqual(
			{
				checkedByDefault: "true",
				tabs: [
					{
						name: "agent.ts",
						selected: "false",
						italic: false,
					},
					{
						name: "read-only.ts",
						selected: "true",
						italic: false,
					},
				],
			},
		);
	});

	it("persists tabs per session and discards them when the pane closes", async () =>
	{
		const pane = await openPane();
		fireEvent.doubleClick(await treeFile(pane, "agent.ts"));
		await flush();
		cleanup();
		unregister();

		const reopened = await openPane(
			{
				toggle: false,
			},
		);
		const restored = tabStrip(reopened);
		act(() =>
		{
			filterInput(reopened).focus();
		});
		pressFilesShortcut();
		await flush();
		cleanup();
		unregister();

		const afterClose = await openPane();
		expect(
			{
				restored,
				afterClose: tabStrip(afterClose),
			},
		).toStrictEqual(
			{
				restored: [
					{
						name: "agent.ts",
						selected: "true",
						italic: false,
					},
				],
				afterClose: [],
			},
		);
	});
});

describe("Files pane narrower than 400px", () =>
{
	const AGENT = "/home/alice/example/agent.ts";
	const FILL = ["flex", "flex-1", "flex-col", "min-h-0", "min-w-0"];

	function resize(observers: WidthObservers, width: number): void
	{
		act(() =>
		{
			observers.resize(width);
		});
	}

	function state(pane: HTMLElement)
	{
		const tree = pane.querySelector<HTMLElement>("[data-files-tree]");
		const toggle = within(pane).getByRole(
			"button",
			{
				name: /file tree$/,
			},
		);
		return {
			tree: tree === null ? null : [...tree.classList].toSorted(),
			separators: within(pane).queryAllByRole(
				"separator",
				{
					name: "Resize file tree",
				},
			).length,
			toggle: [toggle.getAttribute("aria-label"), toggle.getAttribute("aria-pressed")],
			viewer: pane.querySelector(".cm-content") !== null,
			preview: pane.querySelector("[data-files-preview]") !== null,
			empty:
				within(pane).queryByText("No file selected") !== null ||
				within(pane).queryByText("Open files appear here") !== null,
		};
	}

	async function openAgent(pane: HTMLElement): Promise<void>
	{
		await switchMode(pane, "Session");
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "agent.ts",
				},
			),
		);
		await waitFor(() =>
		{
			expect(pane.querySelector(".cm-content")).not.toBeNull();
		});
	}

	function clickToggle(pane: HTMLElement): void
	{
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: /file tree$/,
				},
			),
		);
	}

	it("shows the tree OR the file: the toggle swaps the file for a full-width tree and back", async () =>
	{
		const observers = installWidthObservers();
		fileContents.set(AGENT, "export const agent = 1;\n");
		const pane = await openPane();
		await openAgent(pane);
		resize(observers, 360);
		const narrow = state(pane);
		clickToggle(pane);
		const treeOverTabs = state(pane);
		clickToggle(pane);
		await waitFor(() =>
		{
			expect(pane.querySelector(".cm-content")).not.toBeNull();
		});

		expect(
			{
				narrow,
				treeOverTabs,
				back: state(pane),
			},
		).toStrictEqual(
			{
				narrow:
				{
					tree: narrow.tree,
					separators: 0,
					toggle: ["Show file tree", "false"],
					viewer: true,
					preview: true,
					empty: false,
				},
				treeOverTabs:
				{
					tree: FILL,
					separators: 0,
					toggle: ["Show file tree", "true"],
					viewer: false,
					preview: false,
					empty: false,
				},
				// Swapping to the tree over tabs ended the peek, so the file comes back alone.
				back:
				{
					tree: ["hidden"],
					separators: 0,
					toggle: ["Show file tree", "false"],
					viewer: true,
					preview: true,
					empty: false,
				},
			},
		);
		expect(narrow.tree).toContain("@max-[400px]/files-body:hidden");
	});

	it("closing the strip's Files tab brings back the file the tree covered, not the last one", async () =>
	{
		const observers = installWidthObservers();
		fileContents.set(AGENT, "export const agent = 1;\n");
		const pane = await openPane(
			{
				inSidePanel: true,
			},
		);
		await openAgent(pane);
		act(() =>
		{
			publishedPages?.keep?.(AGENT);
		});
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "src/read-only.ts",
				},
			),
		);
		await flush();
		act(() =>
		{
			publishedPages?.activate(AGENT);
		});
		resize(observers, 360);
		const strip = () => (
		{
			tabs: publishedPages?.tabs.map((tab) => tab.label),
			activeId: publishedPages?.activeId,
		});
		clickToggle(pane);
		const covered = strip();
		act(() =>
		{
			publishedPages?.closePaneTab?.();
		});
		await waitFor(() =>
		{
			expect(pane.querySelector(".cm-content")).not.toBeNull();
		});

		expect(
			{
				covered,
				returned: strip(),
				pane: state(pane),
			},
		).toStrictEqual(
			{
				covered:
				{
					tabs: ["agent.ts", "read-only.ts"],
					activeId: null,
				},
				returned:
				{
					tabs: ["agent.ts", "read-only.ts"],
					activeId: AGENT,
				},
				pane:
				{
					tree: ["hidden"],
					separators: 0,
					toggle: ["Show file tree", "false"],
					viewer: true,
					preview: true,
					empty: false,
				},
			},
		);
	});

	it("keeps the empty Files tab, which a list request adds, beside a shown file until a file opened from it, its close or the pane's takes it", async () =>
	{
		const observers = installWidthObservers();
		fileContents.set(AGENT, "export const agent = 1;\n");
		fileContents.set("/home/alice/example/src/read-only.ts", "export const readOnly = 1;\n");
		/** Mounts the still-open pane again, as hiding and showing the side panel does. */
		const remount = async (emptyTab?: true) =>
		{
			cleanup();
			unregister();
			if (emptyTab) setEmptyFilesTab(SESSION_ID, true);
			const mounted = await openPane(
				{
					toggle: false,
					inSidePanel: true,
				},
			);
			resize(observers, 500);
			return mounted;
		};
		const shown = (mounted: HTMLElement) => (
		{
			tabs: publishedPages?.tabs.map((tab) => [tab.label, tab.preview]),
			activeId: publishedPages?.activeId,
			showPaneTab: publishedPages?.showPaneTab,
			closesWithLastPage: publishedPages?.closesWithLastPage,
			opensPaneTab: publishedPages?.openPaneTab !== undefined,
			treePressed: state(mounted).toggle[1],
			// A pane this wide shows the open file whenever it shows no note.
			note: ["No file selected", "Open files appear here"].filter(
				(title) => within(mounted).queryByText(title) !== null,
			),
		});
		const perform = async (run: () => void) =>
		{
			act(run);
			await flush();
		};
		const openPaneTab = async () => perform(() => publishedPages?.openPaneTab?.());

		await openAgent(
			await openPane(
				{
					inSidePanel: true,
				},
			),
		);
		let pane = await remount(true);
		const restored = shown(pane);
		await openPaneTab();
		const paneTabOpened = shown(pane);
		await openPaneTab();
		clickToggle(pane);
		await flush();
		const toggledBack = shown(pane);
		await openPaneTab();
		await perform(() => publishedPages?.activate(AGENT));
		const activated = shown(pane);
		await openPaneTab();
		resize(observers, 360);
		resize(observers, 500);
		await flush();
		const widened = shown(pane);
		pane = await remount();
		const remounted = shown(pane);
		await switchMode(pane, "Session");
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "src/read-only.ts",
				},
			),
		);
		await flush();
		const opened = shown(pane);
		const usedUp = shown(await remount());
		pane = await remount(true);
		await perform(() => publishedPages?.closePaneTab?.());
		const paneTabClosed = shown(pane);
		resize(observers, 360);
		await perform(() =>
		{
			requestFilesFocus("list");
		});
		const listed =
		{
			...shown(pane),
			treeFills: state(pane).tree?.includes("flex-1"),
			focused: document.activeElement?.getAttribute("aria-label"),
		};
		pane = await remount(true);
		clickToggle(pane);
		act(() =>
		{
			filterInput(pane).focus();
		});
		pressFilesShortcut();
		await flush();
		cleanup();
		unregister();
		await openAgent(
			await openPane(
				{
					inSidePanel: true,
				},
			),
		);
		const reopened =
		{
			tabs: publishedPages?.tabs.map((tab) => tab.label),
			showPaneTab: publishedPages?.showPaneTab,
		};

		const READ_ONLY = "/home/alice/example/src/read-only.ts";
		const agentShown =
		{
			tabs: [["agent.ts", true]],
			activeId: AGENT,
			showPaneTab: true,
			closesWithLastPage: true,
			opensPaneTab: true,
			treePressed: "false",
			note: [],
		};
		const treeOverTabs =
		{
			...agentShown,
			activeId: null,
			opensPaneTab: false,
			treePressed: "true",
			note: ["Open files appear here"],
		};
		const readOnlyShown =
		{
			tabs: [
				["agent.ts", false],
				["read-only.ts", true],
			],
			activeId: READ_ONLY,
			showPaneTab: false,
			closesWithLastPage: true,
			opensPaneTab: false,
			treePressed: "false",
			note: [],
		};
		expect(
			{
				restored,
				paneTabOpened,
				toggledBack,
				activated,
				widened,
				remounted,
				opened,
				usedUp,
				paneTabClosed,
				listed,
				reopened,
			},
		).toStrictEqual(
			{
				restored: agentShown,
				paneTabOpened: treeOverTabs,
				toggledBack: agentShown,
				// Showing a file from the full tree peeks the tree beside it.
				activated:
				{
					...agentShown,
					treePressed: "true",
				},
				widened: treeOverTabs,
				remounted: treeOverTabs,
				opened:
				{
					...readOnlyShown,
					treePressed: "true",
				},
				usedUp: readOnlyShown,
				paneTabClosed: readOnlyShown,
				listed:
				{
					...readOnlyShown,
					activeId: null,
					showPaneTab: true,
					treePressed: "true",
					note: [],
					treeFills: true,
					focused: "Filter files",
				},
				reopened:
				{
					tabs: ["agent.ts"],
					showPaneTab: false,
				},
			},
		);
	});

	it("widening past 400px brings back the file it left, with the tree beside it", async () =>
	{
		const observers = installWidthObservers();
		fileContents.set(AGENT, "export const agent = 1;\n");
		const pane = await openPane();
		await openAgent(pane);
		resize(observers, 360);
		clickToggle(pane);
		resize(observers, 500);
		await waitFor(() =>
		{
			expect(pane.querySelector(".cm-content")).not.toBeNull();
		});
		const wide = state(pane);

		expect(
			{
				...wide,
				tree: wide.tree?.includes("shrink-0"),
			},
		).toStrictEqual(
			{
				tree: true,
				separators: 1,
				toggle: ["Show file tree", "true"],
				viewer: true,
				preview: true,
				empty: false,
			},
		);
	});

	it("with no file open the tree fills the pane, and picking a file shows it with the tree still mounted but hidden", async () =>
	{
		const observers = installWidthObservers();
		fileContents.set(AGENT, "export const agent = 1;\n");
		const pane = await openPane();
		resize(observers, 360);
		const empty = state(pane);
		await openAgent(pane);
		const opened = state(pane);

		expect(
			{
				empty,
				opened,
			},
		).toStrictEqual(
			{
				empty:
				{
					tree: FILL,
					separators: 0,
					toggle: ["Show file tree", "true"],
					viewer: false,
					preview: false,
					empty: false,
				},
				opened:
				{
					tree: ["hidden"],
					separators: 0,
					toggle: ["Show file tree", "false"],
					viewer: true,
					preview: true,
					empty: false,
				},
			},
		);
	});

	it("keeps the tree and the file side by side at 400px and up", async () =>
	{
		const observers = installWidthObservers();
		fileContents.set(AGENT, "export const agent = 1;\n");
		const pane = await openPane();
		await openAgent(pane);
		resize(observers, 400);
		const wide = state(pane);

		expect(
			{
				...wide,
				tree: wide.tree?.includes("shrink-0"),
			},
		).toStrictEqual(
			{
				tree: true,
				separators: 1,
				toggle: ["Show file tree", "true"],
				viewer: true,
				preview: true,
				empty: false,
			},
		);
	});
});

describe("Files tree peek, coach mark and first-measure replay", () =>
{
	const AGENT = "/home/alice/example/agent.ts";
	const COACH_TITLE = "Browse the project beside your file";

	beforeEach(() =>
	{
		fileContents.set(AGENT, "export const agent = 1;\n");
	});

	function treeState(pane: HTMLElement)
	{
		const toggle = within(pane).getByRole(
			"button",
			{
				name: /file tree$/,
			},
		);
		const tree = pane.querySelector<HTMLElement>("[data-files-tree]");
		return {
			tree:
				tree === null
					? null
					: tree.classList.contains("hidden")
						? "hidden"
						: tree.classList.contains("flex-1")
							? "fill"
							: "beside",
			toggle: [toggle.getAttribute("aria-label"), toggle.getAttribute("aria-pressed")],
			viewer: pane.querySelector(".cm-content") !== null,
		};
	}

	function coachMark(): HTMLElement | null
	{
		return document.querySelector<HTMLElement>('[data-cds="CoachMark"]');
	}

	async function waitForViewer(pane: HTMLElement): Promise<void>
	{
		await waitFor(() =>
		{
			expect(pane.querySelector(".cm-content")).not.toBeNull();
		});
	}

	/** Pins agent.ts, then remounts the still-open pane so the tab comes back restored. */
	async function restoreAgentTab(): Promise<HTMLElement>
	{
		const first = await openPane();
		fireEvent.doubleClick(await treeFile(first, "agent.ts"));
		await flush();
		cleanup();
		unregister();
		const pane = await openPane(
			{
				toggle: false,
			},
		);
		await waitForViewer(pane);
		return pane;
	}

	function clickToggle(pane: HTMLElement): void
	{
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: /file tree$/,
				},
			),
		);
	}

	/** Hides the peeking tree, then shows it for good, which the session remembers. */
	function showTreeForSession(pane: HTMLElement): void
	{
		clickToggle(pane);
		clickToggle(pane);
	}

	it("a file opened from the no-file tree column peeks the tree beside it; the toggle hides it and the next open peeks again", async () =>
	{
		const pane = await openPane();
		fireEvent.click(await treeFile(pane, "agent.ts"));
		await waitForViewer(pane);
		const peek = treeState(pane);
		clickToggle(pane);
		const hidden = treeState(pane);
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Close agent.ts",
				},
			),
		);
		await flush();
		fireEvent.click(await treeFile(pane, "agent.ts"));
		await waitForViewer(pane);

		expect(
			{
				peek,
				hidden,
				again: treeState(pane),
			},
		).toStrictEqual(
			{
				peek:
				{
					tree: "beside",
					toggle: ["Show file tree", "true"],
					viewer: true,
				},
				hidden:
				{
					tree: "hidden",
					toggle: ["Show file tree", "false"],
					viewer: true,
				},
				again:
				{
					tree: "beside",
					toggle: ["Show file tree", "true"],
					viewer: true,
				},
			},
		);
	});

	it("a restored file opens with the tree hidden and the coach mark, whose action shows the tree and retires it", async () =>
	{
		const pane = await restoreAgentTab();
		const before = treeState(pane);
		const mark = await waitFor(() =>
		{
			const found = coachMark();
			if (found === null) throw new Error("no coach mark");
			return found;
		});
		const content = mark.textContent;
		const layout = coachMarkLayout(mark);
		fireEvent.click(
			within(mark).getByRole(
				"button",
				{
					name: "Show file tree",
				},
			),
		);
		await flush();

		expect(
			{
				before,
				content,
				layout,
				after: treeState(pane),
				seen: localStorage.getItem(FILES_TREE_COACH_MARK_KEY),
			},
		).toStrictEqual(
			{
				before:
				{
					tree: "hidden",
					toggle: ["Show file tree", "false"],
					viewer: true,
				},
				content:
					"Browse the project beside your fileShow the file tree to jump between files without leaving this pane. Files you open line up here as tabs.Show file tree",
				layout: TITLED_LAYOUT,
				after:
				{
					tree: "beside",
					toggle: ["Show file tree", "true"],
					viewer: true,
				},
				seen: "true",
			},
		);
	});

	it("any other tree toggle retires the coach mark for good", async () =>
	{
		const pane = await restoreAgentTab();
		await waitFor(() =>
		{
			expect(within(document.body).queryByText(COACH_TITLE)).not.toBeNull();
		});
		clickToggle(pane);
		clickToggle(pane);
		await flush();

		expect(
			{
				state: treeState(pane),
				mark: within(document.body).queryByText(COACH_TITLE),
				seen: localStorage.getItem(FILES_TREE_COACH_MARK_KEY),
			},
		).toStrictEqual(
			{
				state:
				{
					tree: "hidden",
					toggle: ["Show file tree", "false"],
					viewer: true,
				},
				mark: null,
				seen: "true",
			},
		);
	});

	it("keeps the coach mark closed in a pane narrower than 400px", async () =>
	{
		const observers = installWidthObservers();
		const pane = await restoreAgentTab();
		act(() =>
		{
			observers.resize(360);
		});
		await flush();

		expect(
			{
				state: treeState(pane),
				mark: within(document.body).queryByText(COACH_TITLE),
			},
		).toStrictEqual(
			{
				state:
				{
					tree: "hidden",
					toggle: ["Show file tree", "false"],
					viewer: true,
				},
				mark: null,
			},
		);
	});

	it.each(["shortcut", "palette"] as const)(
		"replays a pending %s focus on a narrow first measure: the restored file whose tree was shown gives way to the full-width tree",
		async (request) =>
		{
			const observers = installWidthObservers();
			const first = await openPane();
			fireEvent.doubleClick(await treeFile(first, "agent.ts"));
			await flush();
			showTreeForSession(first);
			cleanup();
			unregister();
			requestFilesFocus(request);
			const pane = await openPane(
				{
					toggle: false,
				},
			);
			act(() =>
			{
				observers.resize(360);
			});
			await flush();

			expect(
				{
					state: treeState(pane),
					focused: document.activeElement?.getAttribute("aria-label"),
				},
			).toStrictEqual(
				{
					state:
					{
						tree: "fill",
						toggle: ["Show file tree", "true"],
						viewer: false,
					},
					focused: "Filter files",
				},
			);
		},
	);

	it.each([
		["shortcut", "viewer"],
		["palette", "body"],
	] as const)(
		"a %s request beside a restored file with the tree hidden keeps it hidden and leaves focus on the %s, mounted or not",
		async (request, focused) =>
		{
			const first = await openPane();
			fireEvent.doubleClick(await treeFile(first, "agent.ts"));
			await flush();
			cleanup();
			unregister();
			requestFilesFocus(request);
			const pane = await openPane(
				{
					toggle: false,
				},
			);
			await waitForViewer(pane);
			const focusState = () =>
			{
				const active = document.activeElement;
				return {
					state: treeState(pane),
					focused:
						active === document.body
							? "body"
							: active?.matches('[data-files-preview] [role="group"][tabindex="-1"]') === true
								? "viewer"
								: active?.outerHTML,
					left: consumeFilesFocus(),
				};
			};
			const onMount = focusState();
			act(() =>
			{
				if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
				requestFilesFocus(request);
			});
			const mounted = focusState();

			const expected =
			{
				state:
				{
					tree: "hidden",
					toggle: ["Show file tree", "false"],
					viewer: true,
				},
				focused,
				left: null,
			};
			expect(
				{
					onMount,
					mounted,
				},
			).toStrictEqual(
				{
					onMount: expected,
					mounted: expected,
				},
			);
		},
	);

	it.each(["shortcut", "palette"] as const)(
		"a pending %s focus in a pane that fits focuses the filter of the tree shown beside the restored file, and a list request replaces the file with it, mounted or not",
		async (request) =>
		{
			const observers = installWidthObservers();
			const first = await openPane();
			fireEvent.doubleClick(await treeFile(first, "agent.ts"));
			await flush();
			showTreeForSession(first);
			cleanup();
			unregister();
			requestFilesFocus(request);
			const pane = await openPane(
				{
					toggle: false,
				},
			);
			act(() =>
			{
				observers.resize(500);
			});
			await waitForViewer(pane);

			const focusState = () => (
			{
				state: treeState(pane),
				focused: document.activeElement?.getAttribute("aria-label"),
			});
			const filter = focusState();
			act(() =>
			{
				filterInput(pane).blur();
				requestFilesFocus("list");
			});
			await flush();
			const listMounted = focusState();
			fireEvent.doubleClick(await treeFile(pane, "agent.ts"));
			await flush();
			cleanup();
			unregister();
			requestFilesFocus("list");
			const reopened = await openPane(
				{
					toggle: false,
				},
			);
			act(() =>
			{
				observers.resize(360);
			});
			await flush();

			expect(
				{
					filter,
					listMounted,
					listOnMount:
					{
						state: treeState(reopened),
						focused: document.activeElement?.getAttribute("aria-label"),
					},
					left: consumeFilesFocus(),
				},
			).toStrictEqual(
				{
					filter:
					{
						state:
						{
							tree: "beside",
							toggle: ["Show file tree", "true"],
							viewer: true,
						},
						focused: "Filter files",
					},
					// With no file, a pane that fits keeps the tree a column beside the empty state; a narrow one fills with it.
					listMounted:
					{
						state:
						{
							tree: "beside",
							toggle: ["Show file tree", "true"],
							viewer: false,
						},
						focused: "Filter files",
					},
					listOnMount:
					{
						state:
						{
							tree: "fill",
							toggle: ["Show file tree", "true"],
							viewer: false,
						},
						focused: "Filter files",
					},
					left: null,
				},
			);
		},
	);
});
