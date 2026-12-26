// @vitest-environment jsdom

import {mkdtemp, mkdir, realpath, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {type ComponentProps, type ReactNode, useReducer} from "react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {EditorView} from "@codemirror/view";

import {Composer} from "../src/components/composer";
import {FileTabsStrip} from "../src/components/files/file-tabs-strip";
import {FileView} from "../src/components/files/file-view";
import {FilesTree, FilesTreeColumn} from "../src/components/files/files-tree";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastProvider} from "../src/components/toast";
import {decodeFilePath} from "../src/lib/api/file";
import {writeClipboardText} from "../src/lib/clipboard";
import
{
	appendAttachment,
	type AttachContextHandler,
	attachContext,
	formatAttachContext,
	getContextChips,
	requestComposerInsert,
	takeContextChips,
} from "../src/lib/context-attach";
import
{
	clearDiffComments,
	getDiffCommentEditing,
	getDiffComments,
	highlightDiffComment,
	openDiffCommentDraft,
	saveDiffComment,
} from "../src/lib/diff-comments";
import {type FileTabsAction, type FileTabsState, fileTabsReducer} from "../src/lib/file-tabs";
import {handleRevealInFinder} from "../src/lib/open-in-finder";
import {installLocalStorage} from "./fake-storage";
import {preloadComposerSurfaces} from "../src/components/composer-surfaces-entry";
import {showLazyChunks} from "./helpers/lazy-chunks";
import {recordDownloads} from "./helpers/record-downloads";

// The deferred chunks these tests render, loaded up front as the page warms them before first use.
beforeAll(async () =>
{
	await preloadComposerSurfaces();
});

vi.mock("../src/lib/clipboard", () => (
{
	writeClipboardText: vi.fn<typeof writeClipboardText>(async () => Promise.resolve(true)),
}));

vi.mock("../src/hooks/use-shiki", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/hooks/use-shiki")>()),
	useHighlightedLines: () => null,
}));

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

const CWD = "/home/alice/project";
const AGENT = `${CWD}/src/agent.ts`;
const AGENT_SOURCE = "const alice = 1;\nconst bob = 2;\nconst carol = 3;\n";
const NOTES = `${CWD}/notes.md`;
const NOTES_SOURCE = "# Alice\nBob\n";

let fetchCalls: Array<
{
	url: string;
	init: RequestInit | undefined;
}>;
/** What the GET reports about AGENT beside its text. */
let agentFlags:
{
	lossy?: boolean;
	writable?: boolean;
};

function stubFetch(): void
{
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: string, init?: RequestInit) =>
		{
			fetchCalls.push(
				{
					url: input,
					init,
				},
			);
			const url = new URL(input, "http://localhost");
			if (url.pathname.startsWith("/api/file/"))
			{
				const path = decodeFilePath(url.pathname.slice("/api/file/".length)) ?? "";
				if (path === AGENT || path === NOTES)
					return Promise.resolve(
						Response.json(
							{
								content: path === AGENT ? AGENT_SOURCE : NOTES_SOURCE,
								path,
								...(path === AGENT && agentFlags),
							},
						),
					);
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
			if (url.pathname === "/api/reveal-in-finder")
				return Promise.resolve(
					Response.json(
						{
							ok: true,
						},
					),
				);
			if (url.pathname.endsWith("/files"))
			{
				return Promise.resolve(
					Response.json(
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
									name: "README.md",
									relPath: "README.md",
									isDirectory: false,
								},
							],
							partial: false,
						},
					),
				);
			}
			return Promise.resolve(
				Response.json(
					{
						error: "not found",
					},
					{
						status: 404,
					},
				),
			);
		}),
	);
}

function wrap(children: ReactNode)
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
	return (
		<QueryClientProvider client={queryClient}>
			<SettingsProvider>
				<ToastProvider>{children}</ToastProvider>
			</SettingsProvider>
		</QueryClientProvider>
	);
}

/** The open menu's rows, top to bottom: item labels, with "─" for separators. */
function menuRows(): string[]
{
	const menus = screen.getAllByRole("menu");
	const menu = menus.at(-1);
	if (menu === undefined) throw new Error("no menu open");
	return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
		row.getAttribute("role") === "separator" ? "─" : (row.firstElementChild?.textContent ?? row.textContent),
	);
}

/** Right-clicks the open menu's first row; true when the popup kept the browser menu away (upstream `Td`/`Pi`). */
function rightClickInsideMenu(): boolean
{
	const item = screen.getAllByRole("menu").at(-1)?.querySelector('[role="menuitem"]');
	if (item === null || item === undefined) throw new Error("no menu item");
	return !fireEvent.contextMenu(item);
}

function openSubmenu(label: string): string[]
{
	const trigger = screen.getAllByRole("menuitem").find((item) => item.firstElementChild?.textContent === label);
	if (trigger === undefined) throw new Error(`no submenu ${label}`);
	fireEvent.click(trigger);
	return menuRows();
}

function clickItem(label: string): void
{
	const item = screen
		.getAllByRole("menuitem")
		.find((candidate) => candidate.firstElementChild?.textContent === label);
	if (item === undefined) throw new Error(`no item ${label}`);
	fireEvent.click(item);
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

const CMD_SHIFT_L =
{
	key: "l",
	code: "KeyL",
	metaKey: true,
	shiftKey: true,
};

function editorView(): EditorView
{
	const view = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!);
	if (view === null) throw new Error("no editor");
	return view;
}

/** Select from inside line `first` into line `last` in the focused source editor. */
function selectLines(first: number, last: number): void
{
	const view = editorView();
	const {doc} = view.state;
	act(() =>
	{
		view.focus();
		view.dispatch(
			{
				selection:
				{
					anchor: doc.line(first).from + 2,
					head: doc.line(last).from + 3,
				},
			},
		);
	});
}

beforeEach(() =>
{
	installLocalStorage();
	fetchCalls = [];
	agentFlags = {};
	stubFetch();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.stubGlobal("IntersectionObserver", FakeObserver);
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
	);
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollIntoView",
		{
			configurable: true,
			value: () =>
			{
			},
		},
	);
	vi.mocked(writeClipboardText).mockClear();
});

afterEach(() =>
{
	window.getSelection()?.removeAllRanges();
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

describe("formatAttachContext", () =>
{
	it.each([
		[
			"a whole file",
			{
				path: "src/agent.ts",
			},
			"@src/agent.ts",
		],
		[
			"a line range",
			{
				path: "src/agent.ts",
				range:
				{
					start: 3,
					end: 7,
				},
			},
			"@src/agent.ts#L3-7",
		],
		[
			"a single line",
			{
				path: "src/agent.ts",
				range:
				{
					start: 4,
					end: 4,
				},
			},
			"@src/agent.ts#L4",
		],
		[
			"a selection with lines",
			{
				path: "src/agent.ts",
				range:
				{
					start: 1,
					end: 2,
				},
				text: "const alice = 1;\nconst bob = 2;",
				language: "typescript",
			},
			"@src/agent.ts#L1-2\n```typescript\nconst alice = 1;\nconst bob = 2;\n```",
		],
		[
			"a selection without lines",
			{
				path: "notes/alice.md",
				text: "Alice's notes",
				language: null,
			},
			"@notes/alice.md\n```\nAlice's notes\n```",
		],
		[
			"a selection holding a fence",
			{
				path: "notes/bob.md",
				text: "```sh\nls\n```",
				language: "markdown",
			},
			"@notes/bob.md\n````markdown\n```sh\nls\n```\n````",
		],
	])("%s", (_name, input, expected) =>
	{
		expect(formatAttachContext(input)).toBe(expected);
	});
});

describe("appendAttachment", () =>
{
	it.each([
		["an empty prompt", "", "@src/agent.ts", "@src/agent.ts "],
		["a prompt without trailing space", "Look at", "@src/agent.ts", "Look at @src/agent.ts "],
		["a prompt with trailing space", "Look at ", "@src/agent.ts", "Look at @src/agent.ts "],
		["a fenced selection", "Explain", "@a.ts#L1\n```\nx\n```", "Explain\n@a.ts#L1\n```\nx\n```\n"],
		["a fenced selection into an empty prompt", "", "@a.ts#L1\n```\nx\n```", "@a.ts#L1\n```\nx\n```\n"],
	])("%s", (_name, prompt, snippet, expected) =>
	{
		expect(appendAttachment(prompt, snippet)).toBe(expected);
	});
});

describe("tree row context menu", () =>
{
	// Upstream's cds ContextMenu (`L` in c9a0cb909) anchors at the pointer +2px, side bottom, align start.
	it("opens a context menu 2px right of and below the pointer", async () =>
	{
		render(
			wrap(
				<FilesTreeColumn>
					<FilesTree sessionId="alice" cwd={CWD} onAttachContext={vi.fn<AttachContextHandler>()} />
				</FilesTreeColumn>,
			),
		);
		fireEvent.contextMenu(
			await screen.findByText("README.md"),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		const positioner = await waitFor(() =>
		{
			const found = screen.getByRole("menu").closest("[data-side-offset]");
			if (found === null) throw new Error("no positioner");
			return found;
		});

		expect(
			{
				side: positioner.getAttribute("data-side"),
				sideOffset: positioner.getAttribute("data-side-offset"),
				alignOffset: positioner.getAttribute("data-align-offset"),
				popupPrevented: rightClickInsideMenu(),
			},
		).toStrictEqual(
			{
				side: "bottom",
				sideOffset: "2",
				alignOffset: "2",
				popupPrevented: true,
			},
		);
	});

	it("opens Copy ▸ like upstream's Xu: inline-end with sideOffset -4 from the parent popup", async () =>
	{
		render(
			wrap(
				<FilesTreeColumn>
					<FilesTree sessionId="alice" cwd={CWD} onAttachContext={vi.fn<AttachContextHandler>()} />
				</FilesTreeColumn>,
			),
		);
		fireEvent.contextMenu(
			await screen.findByText("README.md"),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		await waitFor(() => menuRows());
		openSubmenu("Copy");
		const positioner = await waitFor(() =>
		{
			const found = screen
				.getByRole(
					"menuitem",
					{
						name: "Filename",
					},
				)
				.closest("[data-side-offset]");
			if (found === null) throw new Error("no Copy positioner");
			return found;
		});

		expect(
			{
				side: positioner.getAttribute("data-side"),
				sideOffset: positioner.getAttribute("data-side-offset"),
			},
		).toStrictEqual(
			{
				side: "right",
				sideOffset: "-4",
			},
		);
	});

	it("offers Attach as context and Copy ▸ {Absolute path, Relative path, Filename}", async () =>
	{
		const onAttachContext = vi.fn<AttachContextHandler>();
		render(
			wrap(
				<FilesTreeColumn>
					<FilesTree sessionId="alice" cwd={CWD} onAttachContext={onAttachContext} />
				</FilesTreeColumn>,
			),
		);
		const row = await screen.findByText("README.md");

		fireEvent.contextMenu(
			row,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		const rows = await waitFor(() => menuRows());
		const copyRows = openSubmenu("Copy");
		clickItem("Absolute path");
		const toast = await waitFor(() =>
		{
			const message = document.querySelector("[data-toast-message]");
			if (message === null) throw new Error("no toast");
			return message.textContent;
		});

		fireEvent.contextMenu(
			screen.getByText("README.md"),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		await waitFor(() => menuRows());
		clickItem("Attach as context");

		expect(
			{
				rows,
				copyRows,
				copied: vi.mocked(writeClipboardText).mock.calls,
				toast,
				attached: onAttachContext.mock.calls,
			},
		).toStrictEqual(
			{
				rows: ["Attach as context", "Copy", "─", "Open in", "Show in Finder"],
				copyRows: ["Absolute path", "Relative path", "Filename"],
				copied: [[`${CWD}/README.md`]],
				toast: "Copied to clipboard.",
				attached: [
					[
						{
							kind: "file",
							path: "README.md",
						},
					],
				],
			},
		);
	});
});

describe("tab context menu", () =>
{
	const README = `${CWD}/README.md`;
	const initial: FileTabsState =
	{
		tabs: [
			{
				path: AGENT,
				preview: true,
			},
			{
				path: README,
				preview: false,
			},
		],
		active: AGENT,
	};

	function Harness({onRevealInTree}: {onRevealInTree: (path: string) => void})
	{
		const [state, dispatch] = useReducer(
			(current: FileTabsState, action: FileTabsAction) =>
				fileTabsReducer(
					current,
					action,
					{
						previewTabs: true,
					},
				),
			initial,
		);
		return (
			<>
				<FileTabsStrip
					state={state}
					dispatch={dispatch}
					cwd={CWD}
					onAttachContext={() =>
					{
					}}
					onRevealInTree={onRevealInTree}
				/>
				<FileView path={AGENT} cwd={CWD} />
				<FileView path={README} cwd={CWD} />
			</>
		);
	}

	async function renderLoaded(
		onRevealInTree: (path: string) => void = () =>
		{
		},
	)
	{
		render(wrap(<Harness onRevealInTree={onRevealInTree} />));
		// The first settle loads the pane and answers its file request, the second shows the editor chunk that asks for.
		await showLazyChunks();
		await showLazyChunks();
		await waitFor(() =>
		{
			if (document.querySelectorAll(".cm-line").length < 3) throw new Error("not loaded");
		});
		await screen.findByText("Couldn’t find this file");
	}

	async function openTabMenu(name: RegExp): Promise<string[]>
	{
		fireEvent.contextMenu(
			screen.getByRole(
				"tab",
				{
					name,
				},
			),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		return waitFor(() => menuRows());
	}

	it("matches claude.ai/code for a loaded preview tab and an unreadable pinned tab", async () =>
	{
		const onRevealInTree = vi.fn<(path: string) => void>();
		await renderLoaded(onRevealInTree);

		const loaded = await openTabMenu(/agent\.ts/);
		const popupPrevented = rightClickInsideMenu();
		const copyRows = openSubmenu("Copy");
		clickItem("Filename");
		const toast = await waitFor(() =>
		{
			const message = document.querySelector("[data-toast-message]");
			if (message === null) throw new Error("no toast");
			return message.textContent;
		});
		const unreadable = await openTabMenu(/README\.md/);
		clickItem("Reveal in file tree");

		expect(
			{
				loaded,
				popupPrevented,
				copyRows,
				unreadable,
				copied: vi.mocked(writeClipboardText).mock.calls,
				toast,
				revealed: onRevealInTree.mock.calls,
			},
		).toStrictEqual(
			{
				loaded: [
					"Attach as context",
					"Copy",
					"─",
					"Reveal in file tree",
					"─",
					"Find in file",
					"Copy file contents",
					"Download file",
					"Reload file",
					"─",
					"Keep open",
					"Close file",
				],
				popupPrevented: true,
				copyRows: ["Relative path", "Filename"],
				unreadable: ["Attach as context", "Copy", "─", "Reveal in file tree", "─", "Close file"],
				copied: [["agent.ts"]],
				toast: "Copied to clipboard.",
				revealed: [[README]],
			},
		);
	});

	it("Keep open pins the preview tab", async () =>
	{
		await renderLoaded();
		const tab = screen.getByRole(
			"tab",
			{
				name: /agent\.ts/,
			},
		);
		const before = tab.classList.contains("italic");

		await openTabMenu(/agent\.ts/);
		clickItem("Keep open");

		expect(
			{
				before,
				after: tab.classList.contains("italic"),
			},
		).toStrictEqual(
			{
				before: true,
				after: false,
			},
		);
	});

	it("Copy file contents copies and Download file saves the loaded text, without asking the server again", async () =>
	{
		const downloads = recordDownloads();
		await renderLoaded();
		await openTabMenu(/agent\.ts/);
		clickItem("Copy file contents");
		await waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalled();
		});
		await openTabMenu(/agent\.ts/);
		const fetchesBefore = fetchCalls.length;
		clickItem("Download file");

		expect(
			{
				copied: vi.mocked(writeClipboardText).mock.calls,
				downloads: await downloads(),
				newFetches: fetchCalls.slice(fetchesBefore),
			},
		).toStrictEqual(
			{
				copied: [[AGENT_SOURCE]],
				downloads: [
					{
						name: "agent.ts",
						blob:
						{
							type: "application/octet-stream",
							text: AGENT_SOURCE,
						},
					},
				],
				newFetches: [],
			},
		);
	});

	it.each([
		[
			"a clean read-only file",
			{
				lossy: false,
				writable: false,
			},
			["Copied to clipboard. (×2)"],
		],
		[
			"a lossy writable file, whose notice already says so",
			{
				lossy: true,
				writable: true,
			},
			["Copied to clipboard. (×2)"],
		],
		[
			"a lossy read-only file",
			{
				lossy: true,
				writable: false,
			},
			["Some characters in this file couldn’t be read, so the copy has \uFFFD in their place. (×3)"],
		],
	])("Copy file contents from the tab menu, viewer menu and header toasts for %s", async (_name, flags, toasts) =>
	{
		agentFlags = flags;
		await renderLoaded();
		const copied = async (count: number) =>
			waitFor(() =>
			{
				expect(writeClipboardText).toHaveBeenCalledTimes(count);
			});

		await openTabMenu(/agent\.ts/);
		clickItem("Copy file contents");
		await copied(1);
		fireEvent.contextMenu(
			document.querySelector(".cm-line")!,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		await waitFor(() => menuRows());
		clickItem("Copy file contents");
		await copied(2);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Copy file contents",
				},
			),
		);
		await copied(3);

		await waitFor(() =>
		{
			expect(
				[...document.querySelectorAll("[data-toast-message]")].map((message) => message.textContent),
			).toStrictEqual(toasts);
		});
	});

	it("Reload file refetches the file", async () =>
	{
		await renderLoaded();
		const agentFetches = () =>
			fetchCalls.filter(
				(call) => decodeFilePath(call.url.split("?")[0]?.slice("/api/file/".length) ?? "") === AGENT,
			).length;
		const before = agentFetches();

		await openTabMenu(/agent\.ts/);
		clickItem("Reload file");
		await waitFor(() =>
		{
			expect(agentFetches()).toBe(2);
		});

		expect(before).toBe(1);
	});

	it("Find in file opens the find bar for the tab's file", async () =>
	{
		await renderLoaded();
		const before = screen.queryByRole(
			"textbox",
			{
				name: "Find in file",
			},
		);

		await openTabMenu(/agent\.ts/);
		clickItem("Find in file");
		const input = await screen.findByRole(
			"textbox",
			{
				name: "Find in file",
			},
		);

		expect(
			{
				before,
				focused: document.activeElement === input,
			},
		).toStrictEqual(
			{
				before: null,
				focused: true,
			},
		);
	});
});

describe("viewer context menu", () =>
{
	it("adds Copy file contents, Download file, Open in ▸ {VS Code} and a sibling Show in Finder", async () =>
	{
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		render(
			wrap(
				<FileView
					path={AGENT}
					cwd={CWD}
					onAttachContext={() =>
					{
					}}
				/>,
			),
		);
		const viewer = await waitFor(() =>
		{
			const element = document.querySelector<HTMLElement>("[data-file-viewer]");
			if (!element?.querySelector(".cm-line")) throw new Error("not loaded");
			return element;
		});

		fireEvent.contextMenu(
			viewer,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		const rows = await waitFor(() => menuRows());
		const popupPrevented = rightClickInsideMenu();
		const openInRows = openSubmenu("Open in");
		clickItem("VS Code");

		fireEvent.contextMenu(
			viewer,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		await waitFor(() => menuRows());
		clickItem("Show in Finder");
		await waitFor(() =>
		{
			expect(fetchCalls.some((call) => call.url === "/api/reveal-in-finder")).toBe(true);
		});

		fireEvent.contextMenu(
			viewer,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		await waitFor(() => menuRows());
		clickItem("Copy file contents");
		await waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalled();
		});

		const reveal = fetchCalls.find((call) => call.url === "/api/reveal-in-finder");
		expect(
			{
				rows,
				popupPrevented,
				openInRows,
				opened: open.mock.calls,
				revealBody: reveal?.init?.body,
				copied: vi.mocked(writeClipboardText).mock.calls,
			},
		).toStrictEqual(
			{
				rows: [
					"Attach as context",
					"Copy",
					"─",
					"Copy",
					"─",
					"Select all",
					"─",
					"Go to line",
					"─",
					"Copy file contents",
					"Download file",
					"─",
					"Open in",
					"Show in Finder",
				],
				popupPrevented: true,
				openInRows: ["VS Code"],
				opened: [["vscode://file/home/alice/project/src/agent.ts:1", "_self"]],
				revealBody: JSON.stringify(
					{
						path: AGENT,
					},
				),
				copied: [[AGENT_SOURCE]],
			},
		);
	});

	it("toasts upstream's reveal error when Show in Finder fails", async () =>
	{
		const stubbed = vi.mocked(fetch);
		const respond = stubbed.getMockImplementation();
		stubbed.mockImplementation(async (input, init) =>
		{
			if (input === "/api/reveal-in-finder")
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
			return respond === undefined ? Promise.reject(new Error("no stub")) : respond(input, init);
		});
		render(
			wrap(
				<FileView
					path={AGENT}
					cwd={CWD}
					onAttachContext={() =>
					{
					}}
				/>,
			),
		);
		const viewer = await waitFor(() =>
		{
			const element = document.querySelector<HTMLElement>("[data-file-viewer]");
			if (!element?.querySelector(".cm-line")) throw new Error("not loaded");
			return element;
		});

		fireEvent.contextMenu(
			viewer,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		await waitFor(() => menuRows());
		clickItem("Show in Finder");
		const toast = await waitFor(() =>
		{
			const message = document.querySelector("[data-toast-message]");
			if (message === null) throw new Error("no toast");
			return message.textContent;
		});

		expect(toast).toBe("Couldn’t show this in Finder. It may have been deleted or moved.");
	});

	it("hides Copy ▸ Relative path for a file outside the cwd, as upstream's Xu does", async () =>
	{
		render(
			wrap(
				<FileView
					path={AGENT}
					cwd="/w"
					onAttachContext={() =>
					{
					}}
				/>,
			),
		);
		const viewer = await waitFor(() =>
		{
			const element = document.querySelector<HTMLElement>("[data-file-viewer]");
			if (!element?.querySelector(".cm-line")) throw new Error("not loaded");
			return element;
		});

		fireEvent.contextMenu(
			viewer,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		await waitFor(() => menuRows());

		expect(openSubmenu("Copy")).toStrictEqual(["Absolute path", "Filename"]);
	});

	it("attaches the selected lines from the menu", async () =>
	{
		const onAttachContext = vi.fn<AttachContextHandler>();
		render(wrap(<FileView path={AGENT} cwd={CWD} onAttachContext={onAttachContext} />));
		await waitFor(() =>
		{
			if (document.querySelectorAll(".cm-line").length < 3) throw new Error("not loaded");
		});
		selectLines(1, 2);

		fireEvent.contextMenu(
			document.querySelectorAll(".cm-line")[1]!,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		await waitFor(() => menuRows());
		clickItem("Attach as context");

		expect(onAttachContext.mock.calls).toStrictEqual([
			[
				{
					kind: "selection",
					path: "src/agent.ts",
					range:
					{
						start: 1,
						end: 2,
					},
					text: "const alice = 1;\nconst bob = 2;",
					language: "typescript",
				},
			],
		]);
	});
});

describe("viewer context menu editor items", () =>
{
	async function openMenu(): Promise<string[]>
	{
		fireEvent.contextMenu(
			document.querySelectorAll(".cm-line")[0]!,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		return waitFor(() => menuRows());
	}

	/** The editor's rows in menu order: label, keys, disabled. */
	function editorItems(): (string | null | boolean)[][]
	{
		const editorKeys = ["Meta+z", "Shift+Meta+z", "Control+z", "Control+y", "Meta+c", "Meta+a", "Control+g"];
		return [...document.querySelectorAll("[role=menuitem][aria-keyshortcuts]")]
			.map((item) => [
				item.firstElementChild?.textContent ?? null,
				item.getAttribute("aria-keyshortcuts"),
				item.hasAttribute("data-disabled"),
			])
			.filter(([, keys]) => typeof keys === "string" && editorKeys.includes(keys));
	}

	it("offers Copy ⌘C (enabled even without a selection, like upstream), Select all ⌘A and Go to line ⌃G", async () =>
	{
		render(wrap(<FileView path={AGENT} cwd={CWD} />));
		await waitFor(() =>
		{
			if (document.querySelectorAll(".cm-line").length < 3) throw new Error("not loaded");
		});

		await openMenu();
		const empty = editorItems();
		clickItem("Select all");
		const selected = editorView().state.selection.main;
		await openMenu();
		const withSelection = editorItems();
		fireEvent.click(document.querySelector("[role=menuitem][aria-keyshortcuts='Meta+c']")!);
		await waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalled();
		});
		await openMenu();
		clickItem("Go to line");
		const input = await screen.findByRole(
			"textbox",
			{
				name: "Go to line",
			},
		);

		expect(
			{
				empty,
				selected: [selected.from, selected.to],
				withSelection,
				copied: vi.mocked(writeClipboardText).mock.calls,
				status: document.querySelector("[data-pane-editor] [aria-live=polite]")?.textContent,
				focused: document.activeElement === input,
			},
		).toStrictEqual(
			{
				empty: [
					["Copy", "Meta+c", false],
					["Select all", "Meta+a", false],
					["Go to line", "Control+g", false],
				],
				selected: [0, AGENT_SOURCE.length],
				withSelection: [
					["Copy", "Meta+c", false],
					["Select all", "Meta+a", false],
					["Go to line", "Control+g", false],
				],
				copied: [[AGENT_SOURCE]],
				status: "Line 4 of 4",
				focused: true,
			},
		);
	});

	it("starts a writable file's editor rows with Undo ⌘Z and Redo ⇧⌘Z (Ctrl+Y off the Mac), disabled at depth 0, and keeps the history for a reopened file", async () =>
	{
		agentFlags =
		{
			writable: true,
		};
		// Autosave off, so that no save runs while the menu is open.
		localStorage.setItem("epitaxy-thimble", "false");
		render(wrap(<FileView path={AGENT} cwd={CWD} />));
		await waitFor(() =>
		{
			if (document.querySelectorAll(".cm-line").length < 3) throw new Error("not loaded");
		});
		const view = editorView();
		/** A browser's right mouse press focuses the editor before the menu opens. */
		async function rightClick(): Promise<string[]>
		{
			act(() =>
			{
				view.focus();
			});
			return openMenu();
		}
		/** Picks a row, then reads the editor once the menu has closed. */
		async function pick(label: string): Promise<[string, boolean]>
		{
			clickItem(label);
			await waitFor(() =>
			{
				expect(screen.queryAllByRole("menu")).toStrictEqual([]);
			});
			return [view.state.sliceDoc(), document.activeElement === view.contentDOM];
		}

		const rows = await rightClick();
		const untouched = editorItems();
		await pick("Select all");
		act(() =>
		{
			view.dispatch(
				{
					changes:
					{
						from: 0,
						insert: "!",
					},
					userEvent: "input.type",
				},
			);
		});
		await rightClick();
		const typed = editorItems().slice(0, 2);
		const undone = await pick("Undo");
		await rightClick();
		const afterUndo = editorItems().slice(0, 2);
		const redone = await pick("Redo");
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36");
		await rightClick();
		const offMac = editorItems().slice(0, 2);
		await pick("Undo");
		cleanup();
		render(wrap(<FileView path={AGENT} cwd={CWD} />));
		await waitFor(() =>
		{
			if (document.querySelectorAll(".cm-line").length < 3) throw new Error("not loaded");
		});
		await openMenu();
		const reopened = editorItems().slice(0, 2);

		expect(
			{
				rows: rows.slice(rows.indexOf("Undo") - 1, rows.indexOf("Go to line") + 1),
				untouched,
				typed,
				undone,
				afterUndo,
				redone,
				offMac,
				reopened,
			},
		).toStrictEqual(
			{
				rows: ["─", "Undo", "Redo", "─", "Copy", "─", "Select all", "─", "Go to line"],
				untouched: [
					["Undo", "Meta+z", true],
					["Redo", "Shift+Meta+z", true],
					["Copy", "Meta+c", false],
					["Select all", "Meta+a", false],
					["Go to line", "Control+g", false],
				],
				typed: [
					["Undo", "Meta+z", false],
					["Redo", "Shift+Meta+z", true],
				],
				undone: [AGENT_SOURCE, true],
				afterUndo: [
					["Undo", "Meta+z", true],
					["Redo", "Shift+Meta+z", false],
				],
				redone: [`!${AGENT_SOURCE}`, true],
				offMac: [
					["Undo", "Control+z", false],
					["Redo", "Control+y", true],
				],
				reopened: [
					["Undo", "Control+z", true],
					["Redo", "Control+y", false],
				],
			},
		);
	});
});

describe("viewer Add comment", () =>
{
	const SESSION = "alice-session";

	afterEach(() =>
	{
		cleanup();
		clearDiffComments(SESSION);
	});

	async function renderViewer(sessionId?: string)
	{
		const result = render(
			wrap(
				<FileView
					path={AGENT}
					cwd={CWD}
					sessionId={sessionId}
					onAttachContext={() =>
					{
					}}
				/>,
			),
		);
		await waitFor(() =>
		{
			if (document.querySelectorAll(".cm-line").length < 3) throw new Error("not loaded");
		});
		return result;
	}

	async function openMenu(): Promise<string[]>
	{
		fireEvent.contextMenu(
			document.querySelectorAll(".cm-line")[0]!,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		return waitFor(() => menuRows());
	}

	function addCommentRow(): string | null
	{
		return (
			screen
				.getAllByRole("menuitem")
				.find((item) => item.textContent === "Add comment")
				?.getAttribute("aria-label") ?? null
		);
	}

	/** The editor's rows: each line's text, or its comment card's. */
	function blocks(): (string | null)[]
	{
		return [...document.querySelector(".cm-content")!.children].map((block) =>
			block.querySelector("[data-file-comment-card]") === null
				? block.textContent
				: `card: ${block.querySelector("[data-line-comment], [data-saved-comment]")?.textContent}`,
		);
	}

	it("offers no Add comment without a session", async () =>
	{
		await renderViewer();
		expect((await openMenu()).slice(0, 3)).toStrictEqual(["Attach as context", "Copy", "─"]);
	});

	it("opens a draft card under the caret line or the selected lines, and drops a blank one on unmount", async () =>
	{
		const {unmount} = await renderViewer(SESSION);
		act(() =>
		{
			editorView().dispatch(
				{
					selection:
					{
						anchor: editorView().state.doc.line(2).from,
					},
				},
			);
		});
		const rows = (await openMenu()).slice(0, 4);
		const caretRow = addCommentRow();
		clickItem("Add comment");
		const caretBlocks = blocks();
		const caretDraft = getDiffComments(SESSION).drafts[0]!;
		act(() =>
		{
			saveDiffComment(SESSION, caretDraft.id, "Rename bob");
		});
		const savedBlocks = blocks();

		// jsdom has no isContentEditable, so the editor is only tabbable, and a focus return target, with a tabindex.
		editorView().contentDOM.tabIndex = 0;
		await openMenu();
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(screen.getByRole("menu"));
		});
		clickItem("Add comment");
		// The clicked row takes focus a frame later, and the closed menu then returns it in a microtask.
		await act(
			async () =>
				new Promise<number>((resolve) =>
				{
					requestAnimationFrame(() =>
					{
						requestAnimationFrame(resolve);
					});
				}),
		);
		const reopenedFocus = document.activeElement?.getAttribute("aria-label");

		selectLines(1, 3);
		await openMenu();
		const rangeRow = addCommentRow();
		clickItem("Add comment");
		const painted = [...document.querySelectorAll(".cm-line")].map((line) =>
			line.classList.contains("cm-epitaxyJumpRange"),
		);
		const {drafts, queued} = getDiffComments(SESSION);
		const selectionEmpty = editorView().state.selection.main.empty;
		unmount();

		expect(
			{
				rows,
				caretRow,
				caretBlocks,
				savedBlocks,
				reopenedFocus,
				rangeRow,
				painted,
				selectionEmpty,
				drafts: drafts.map(({id: _id, ...draft}) => draft),
				queued: queued.map(({id: _id, ...comment}) => comment),
				draftsAfterUnmount: getDiffComments(SESSION).drafts,
			},
		).toStrictEqual(
			{
				rows: ["Attach as context", "Add comment", "Copy", "─"],
				caretRow: "Add comment on line 2",
				caretBlocks: ["const alice = 1;", "const bob = 2;", "card: Line 2", "const carol = 3;", ""],
				savedBlocks: ["const alice = 1;", "const bob = 2;", "card: Line 2Rename bob", "const carol = 3;", ""],
				reopenedFocus: "Comment on line 2",
				rangeRow: "Add comment on lines 1–3",
				painted: [true, true, true, false],
				selectionEmpty: true,
				drafts: [
					{
						path: "src/agent.ts",
						source: "file",
						side: "additions",
						line: 1,
						endLine: 3,
						snippet: "const alice = 1;\nconst bob = 2;\nconst carol = 3;",
						lang: "typescript",
					},
				],
				queued: [
					{
						path: "src/agent.ts",
						source: "file",
						side: "additions",
						line: 2,
						snippet: "const bob = 2;",
						lang: "typescript",
						text: "Rename bob",
					},
				],
				draftsAfterUnmount: [],
			},
		);
	});

	it("shows a previewed markdown file's source when its comment is revealed, until the next press", async () =>
	{
		const id = openDiffCommentDraft(
			SESSION,
			{
				path: "notes.md",
				source: "file",
				side: "additions",
				line: 2,
			},
		);
		saveDiffComment(SESSION, id, "Who?");
		render(wrap(<FileView path={NOTES} cwd={CWD} sessionId={SESSION} />));
		await screen.findByRole(
			"heading",
			{
				name: "Alice",
			},
		);
		const previewed = document.querySelector(".cm-editor") === null;
		act(() =>
		{
			highlightDiffComment(SESSION, id);
		});
		await waitFor(() =>
		{
			if (document.querySelector("[data-saved-comment]") === null) throw new Error("no card");
		});
		const revealed = blocks();
		fireEvent.pointerDown(document.querySelector(".cm-line")!);
		expect(
			{
				previewed,
				revealed,
				highlightId: getDiffCommentEditing(SESSION).highlightId,
				afterPress: blocks(),
			},
		).toStrictEqual(
			{
				previewed: true,
				revealed: ["# Alice", "Bob", "card: Line 2Who?", ""],
				highlightId: null,
				afterPress: ["# Alice", "Bob", "card: Line 2Who?", ""],
			},
		);
	});
});

describe("⇧⌘L attach selection", () =>
{
	async function renderLoaded(onAttachContext: AttachContextHandler)
	{
		render(
			wrap(
				<>
					<p>Alice's transcript text</p>
					<FileView path={AGENT} cwd={CWD} onAttachContext={onAttachContext} />
				</>,
			),
		);
		await waitFor(() =>
		{
			if (document.querySelectorAll(".cm-line").length < 3) throw new Error("not loaded");
		});
	}

	it("attaches the selection when it is inside the viewer", async () =>
	{
		const onAttachContext = vi.fn<AttachContextHandler>();
		await renderLoaded(onAttachContext);
		selectLines(2, 3);

		const event = press(CMD_SHIFT_L);

		expect(
			{
				prevented: event.defaultPrevented,
				attached: onAttachContext.mock.calls,
			},
		).toStrictEqual(
			{
				prevented: true,
				attached: [
					[
						{
							kind: "selection",
							path: "src/agent.ts",
							range:
							{
								start: 2,
								end: 3,
							},
							text: "const bob = 2;\nconst carol = 3;",
							language: "typescript",
						},
					],
				],
			},
		);
	});

	it("does nothing without a selection or with one outside the viewer", async () =>
	{
		const onAttachContext = vi.fn<AttachContextHandler>();
		await renderLoaded(onAttachContext);

		const empty = press(CMD_SHIFT_L);
		const outside = screen.getByText("Alice's transcript text").firstChild as Text;
		const range = document.createRange();
		range.setStart(outside, 0);
		range.setEnd(outside, 5);
		window.getSelection()?.addRange(range);
		const elsewhere = press(CMD_SHIFT_L);

		expect(
			{
				emptyPrevented: empty.defaultPrevented,
				elsewherePrevented: elsewhere.defaultPrevented,
				attached: onAttachContext.mock.calls,
			},
		).toStrictEqual(
			{
				emptyPrevented: false,
				elsewherePrevented: false,
				attached: [],
			},
		);
	});
});

describe("composer attach requests", () =>
{
	afterEach(() =>
	{
		takeContextChips("alice-session");
	});

	it("appends requested text, such as a fix prompt, to the session's prompt", () =>
	{
		render(
			<Composer
				variant="session"
				draftKey="alice-session"
				onSend={() =>
				{
				}}
			/>,
		);
		const textarea = screen.getByRole<HTMLTextAreaElement>(
			"textbox",
			{
				name: "Prompt",
			},
		);
		fireEvent.change(
			textarea,
			{
				target:
				{
					value: "Look at",
				},
			},
		);

		let delivered = false;
		act(() =>
		{
			delivered = requestComposerInsert("alice-session", "@src/agent.ts");
		});
		const otherSession = requestComposerInsert("bob-session", "@src/bob.ts");

		expect(
			{
				delivered,
				otherSession,
				value: textarea.value,
			},
		).toStrictEqual(
			{
				delivered: true,
				otherSession: false,
				value: "Look at @src/agent.ts ",
			},
		);
	});

	it("shows attached context as removable chips and sends it ahead of the prompt", () =>
	{
		const onSend = vi.fn<ComponentProps<typeof Composer>["onSend"]>();
		render(<Composer variant="session" draftKey="alice-session" onSend={onSend} />);
		const textarea = screen.getByRole<HTMLTextAreaElement>(
			"textbox",
			{
				name: "Prompt",
			},
		);

		act(() =>
		{
			attachContext(
				"alice-session",
				{
					kind: "file",
					path: "/uploads/fake-uuid.ts",
					name: "alice.ts",
				},
			);
			attachContext(
				"alice-session",
				{
					kind: "selection",
					path: "src/agent.ts",
					range:
					{
						start: 2,
						end: 3,
					},
					text: "const bob = 2;\nconst carol = 3;",
					language: "typescript",
				},
			);
			attachContext(
				"alice-session",
				{
					kind: "terminal",
					text: "$ ls",
				},
			);
		});
		const strip = screen.getByRole(
			"list",
			{
				name: "Attached context",
			},
		);
		const chips = Array.from(strip.querySelectorAll("li")).map((chip) => chip.getAttribute("data-chip-label"));
		const sendEnabled = !screen.getByRole<HTMLButtonElement>(
			"button",
			{
				name: "Send",
			},
		).disabled;

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Remove Terminal output",
				},
			),
		);
		fireEvent.change(
			textarea,
			{
				target:
				{
					value: "Explain",
				},
			},
		);
		fireEvent.keyDown(
			textarea,
			{
				key: "Enter",
			},
		);

		expect(
			{
				chips,
				sendEnabled,
				prompt: textarea.value,
				sent: onSend.mock.calls,
				stripAfter: screen.queryByRole(
					"list",
					{
						name: "Attached context",
					},
				),
				left: getContextChips("alice-session"),
			},
		).toStrictEqual(
			{
				chips: ["alice.ts", "agent.ts:2-3", "Terminal output"],
				sendEnabled: true,
				prompt: "",
				sent: [
					[
						'@"/uploads/fake-uuid.ts"\n@src/agent.ts#L2-3\n```typescript\nconst bob = 2;\nconst carol = 3;\n```\n\nExplain',
						{},
					],
				],
				stripAfter: null,
				left: [],
			},
		);
	});
});

describe("handleRevealInFinder", () =>
{
	let root: string;

	beforeEach(async () =>
	{
		root = await realpath(await mkdtemp(join(tmpdir(), "reveal-in-finder-")));
		await mkdir(join(root, "allowed"));
		await writeFile(join(root, "allowed", "alice.ts"), "alice");
		await writeFile(join(root, "outside.ts"), "bob");
	});

	afterEach(async () =>
	{
		await rm(
			root,
			{
				recursive: true,
				force: true,
			},
		);
	});

	async function reveal(body: unknown, revealPath: (path: string) => Promise<void>)
	{
		return handleRevealInFinder(
			new Request(
				"http://localhost/api/reveal-in-finder",
				{
					method: "POST",
					body: JSON.stringify(body),
				},
			),
			{
				rejectRequest: () => null,
				resolveRoots: async () => Promise.resolve([join(root, "allowed")]),
				configPath: join(root, "missing-config.json"),
				revealPath,
			},
		);
	}

	it("reveals an allowed file and refuses paths outside the allowed roots", async () =>
	{
		const revealPath = vi.fn<(path: string) => Promise<void>>(async () => {});
		const allowed = await reveal(
			{
				path: join(root, "allowed", "alice.ts"),
			},
			revealPath,
		);
		const outside = await reveal(
			{
				path: join(root, "outside.ts"),
			},
			revealPath,
		);
		const malformed = await reveal(
			{
				path: 42,
			},
			revealPath,
		);

		expect(
			{
				statuses: [allowed.status, outside.status, malformed.status],
				revealed: revealPath.mock.calls,
			},
		).toStrictEqual(
			{
				statuses: [200, 403, 400],
				revealed: [[join(root, "allowed", "alice.ts")]],
			},
		);
	});

	it("reveals an allowed directory, and 404s a missing path", async () =>
	{
		const revealPath = vi.fn<(path: string) => Promise<void>>(async () => {});
		const directory = await reveal(
			{
				path: join(root, "allowed"),
			},
			revealPath,
		);
		const missing = await reveal(
			{
				path: join(root, "allowed", "gone.ts"),
			},
			revealPath,
		);

		expect(
			{
				statuses: [directory.status, missing.status],
				bodies: [await directory.json(), await missing.json()],
				revealed: revealPath.mock.calls,
			},
		).toStrictEqual(
			{
				statuses: [200, 404],
				bodies: [
					{
						ok: true,
					},
					{
						error: "File not found",
					},
				],
				revealed: [[join(root, "allowed")]],
			},
		);
	});
});
