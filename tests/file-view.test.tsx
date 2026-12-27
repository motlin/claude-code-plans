// @vitest-environment jsdom

import {EditorView} from "@codemirror/view";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {FileTypeIconSetContext} from "../src/components/file-type-icon-set-context";
import {cutBreadcrumb} from "../src/components/files/breadcrumb-cut";
import {FileView} from "../src/components/files/file-view";
import {ToastProvider} from "../src/components/toast";
import {decodeFilePath, encodeFilePath} from "../src/lib/api/file";
import {writeClipboardText} from "../src/lib/clipboard";
import {formatDecimalFileSize, formatFileSize} from "../src/lib/file-preview";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {recordDownloads} from "./helpers/record-downloads";
import {installWidthObservers} from "./helpers/width-observer";

vi.mock("../src/lib/clipboard", () => (
{
	writeClipboardText: vi.fn<typeof import("../src/lib/clipboard").writeClipboardText>(async () =>
		Promise.resolve(true),
	),
}));

vi.mock("../src/hooks/use-shiki", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/hooks/use-shiki")>()),
	// Markdown gets one bold colored token per line, proving source mode asks for its grammar.
	useHighlightedLines: (code: string, language: string | null) =>
		language === "markdown"
			? code.split("\n").map((content) => [
					{
						content,
						offset: 0,
						color: "#0000ff",
						fontStyle: 2,
					},
				])
			: null,
}));

// The fence island is covered elsewhere; here only that the preview draws it under a lightbox store matters.
vi.mock("../src/components/mermaid-fence-gate", async () =>
{
	const {useContext} = await import("react");
	const {DiagramLightboxContext} = await import("../src/lib/diagram-lightbox");
	return {
		MermaidFenceGate: ({code}: {code: string}) => (
			<span data-testid="island" data-lightbox={useContext(DiagramLightboxContext) === null ? "none" : "store"}>
				{code}
			</span>
		),
	};
});

type FakeResponse =
{
	status: number;
	body: unknown;
};

type OnOpenFile = NonNullable<Parameters<typeof FileView>[0]["onOpenFile"]>;
type OnAttachContext = NonNullable<Parameters<typeof FileView>[0]["onAttachContext"]>;
type OnRevealInTree = NonNullable<Parameters<typeof FileView>[0]["onRevealInTree"]>;

/** The options of an open from rendered markdown. */
const PREVIEW =
{
	pin: false,
};

let responses: Map<string, FakeResponse>;
let requests: string[];
let existingPaths: Set<string>;
const scrollIntoView = vi.fn<HTMLElement["scrollIntoView"]>();

function stubFetch(): void
{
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
				return Promise.resolve(
					Response.json(
						{
							statuses: Object.fromEntries(
								paths.map((path) => [path, existingPaths.has(path) ? "exists" : "missing"]),
							),
						},
					),
				);
			}
			if (input.startsWith("/api/sessions/"))
			{
				const listing = responses.get(input);
				if (listing === undefined) throw new Error(`unexpected listing ${input}`);
				return Promise.resolve(
					Response.json(
						listing.body,
						{
							status: listing.status,
						},
					),
				);
			}
			const url = new URL(input, "http://localhost");
			const path = decodeFilePath(url.pathname.slice("/api/file/".length)) ?? "";
			const key = `${path}${url.search}`;
			requests.push(key);
			const response = responses.get(key) ??
			{
				status: 404,
				body:
				{
					error: "File not found",
				},
			};
			return Promise.resolve(
				Response.json(
					response.body,
					{
						status: response.status,
					},
				),
			);
		}),
	);
}

function renderView(props: Parameters<typeof FileView>[0], container?: HTMLElement)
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
	return render(
		<QueryClientProvider client={queryClient}>
			<ToastProvider>
				<FileTypeIconSetContext value="pierre">
					<FileView {...props} />
				</FileTypeIconSetContext>
			</ToastProvider>
		</QueryClientProvider>,
		container === undefined
			? {}
			:
				{
					container,
				},
	);
}

/** The source editor's rendered line texts, once the lazy CodeMirror chunk has replaced the fallback. */
function sourceLines(): string[]
{
	return [...document.querySelectorAll(".cm-line")].map((line) => line.textContent);
}

async function sourceLoaded(): Promise<void>
{
	await waitFor(() =>
	{
		if (document.querySelector(".cm-line") === null) throw new Error("source editor not loaded");
	});
}

function jumpRangeLines(): string[]
{
	return [...document.querySelectorAll(".cm-line.cm-epitaxyJumpRange")].map((line) => line.textContent);
}

function editorView(): EditorView
{
	const view = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!);
	if (view === null) throw new Error("no editor");
	return view;
}

function textFile(path: string, content: string): void
{
	responses.set(
		path,
		{
			status: 200,
			body:
			{
				content,
				path,
			},
		},
	);
}

/** Answers the Files listing of one folder of the "alice" session; a trailing slash names a folder. */
function folderListing(dir: string, names: string[]): void
{
	responses.set(
		`/api/sessions/alice/files?dir=${encodeURIComponent(dir)}`,
		{
			status: 200,
			body:
			{
				kind: "listing",
				dir,
				entries: names.map((entry) =>
				{
					const name = entry.replace("/", "");
					return {
						name,
						relPath: `${dir}/${name}`,
						isDirectory: entry.endsWith("/"),
					};
				}),
				partial: false,
			},
		},
	);
}

beforeEach(() =>
{
	responses = new Map();
	requests = [];
	existingPaths = new Set();
	stubFetch();
	window.history.replaceState(null, "", "/session/alice");
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollIntoView",
		{
			configurable: true,
			value: scrollIntoView,
		},
	);
	scrollIntoView.mockReset();
	vi.mocked(writeClipboardText).mockClear();
});

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

describe("markdown files", () =>
{
	const README = "/home/alice/notes/README.md";

	it("renders markdown by default and the toggle flips between source and preview", async () =>
	{
		textFile(README, "# Alice notes\n\nSee [bob](bob.md).");
		renderView(
			{
				path: README,
			},
		);

		await screen.findByRole(
			"heading",
			{
				name: "Alice notes",
			},
		);
		const viewModes = () =>
		{
			const group = screen.getByRole(
				"radiogroup",
				{
					name: "File view mode",
				},
			);
			return {
				size: group.dataset["size"],
				inSwitchSeat: group.parentElement?.matches("span.contents[data-file-view-switch]"),
				radios: within(group)
					.getAllByRole("radio")
					.map((radio) => [radio.getAttribute("aria-label"), radio.getAttribute("aria-checked")]),
			};
		};
		const rendered = viewModes();

		fireEvent.click(
			screen.getByRole(
				"radio",
				{
					name: "Code",
				},
			),
		);
		await sourceLoaded();

		expect(
			{
				rendered,
				toggled: viewModes(),
				heading: screen.queryByRole(
					"heading",
					{
						name: "Alice notes",
					},
				),
				firstSourceLine: sourceLines()[0],
				language: document.querySelector(".cm-content")?.getAttribute("data-language"),
				headingMarkClasses: [...(document.querySelector(".cm-line [class*=cm-shiki]")?.classList ?? [])],
			},
		).toStrictEqual(
			{
				rendered:
				{
					size: "sm",
					inSwitchSeat: true,
					radios: [
						["Preview", "true"],
						["Code", "false"],
					],
				},
				toggled:
				{
					size: "sm",
					inSwitchSeat: true,
					radios: [
						["Preview", "false"],
						["Code", "true"],
					],
				},
				heading: null,
				firstSourceLine: "# Alice notes",
				language: "markdown",
				headingMarkClasses: ["cm-shikiColor1", "cm-shikiBold"],
			},
		);
	});

	it("opens sibling markdown links through onOpenFile instead of navigating", async () =>
	{
		textFile(README, "See [bob](bob.md) and [carol](./carol.md#intro).");
		const onOpenFile = vi.fn<OnOpenFile>();
		renderView(
			{
				path: README,
				onOpenFile,
			},
		);

		fireEvent.click(
			await screen.findByRole(
				"link",
				{
					name: "bob",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"link",
				{
					name: "carol",
				},
			),
		);

		expect(
			{
				opened: onOpenFile.mock.calls,
				url: window.location.pathname,
			},
		).toStrictEqual(
			{
				opened: [
					["/home/alice/notes/bob.md", PREVIEW],
					["/home/alice/notes/carol.md", PREVIEW],
				],
				url: "/session/alice",
			},
		);
	});
	it("draws mermaid fences as diagrams under the document lightbox store, as upstream's file prose does", async () =>
	{
		textFile(README, "Flow:\n\n```mermaid\ngraph TD; A-->B\n```\n");
		const islands = () =>
			[...document.querySelectorAll<HTMLElement>("[data-testid=island]")].map((island) => [
				island.textContent,
				island.dataset["lightbox"],
			]);
		renderView(
			{
				path: README,
			},
		);
		await waitFor(() =>
		{
			expect(islands()).toStrictEqual([["graph TD; A-->B", "store"]]);
		});
		cleanup();
		renderView(
			{
				path: README,
				onOpenFile: vi.fn<OnOpenFile>(),
			},
		);
		await waitFor(() =>
		{
			expect(islands()).toStrictEqual([["graph TD; A-->B", "store"]]);
		});
	});

	it("puts a Copy code button on each fenced block that copies the block text", async () =>
	{
		textFile(README, "Run this:\n\n```sh\npnpm install\n```\n");
		renderView(
			{
				path: README,
			},
		);

		// The highlighter can re-render the article, detaching an earlier button; click until one lands.
		await waitFor(() =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Copy code",
					},
				),
			);
			expect(vi.mocked(writeClipboardText).mock.calls).toHaveLength(1);
		});

		expect(
			{
				tooltip: screen
					.getByRole(
						"button",
						{
							name: "Copy code",
						},
					)
					.getAttribute("data-tooltip"),
				copied: vi.mocked(writeClipboardText).mock.calls,
			},
		).toStrictEqual(
			{
				tooltip: "Copy code",
				copied: [["pnpm install"]],
			},
		);
	});

	it("turns inline-code file paths into buttons that open the file, resolved against the file's directory, then the cwd", async () =>
	{
		textFile(README, "See `src/lib/foo.ts`, `./bob.md:3` and `src/missing.ts`.");
		existingPaths = new Set(["/home/alice/src/lib/foo.ts", "/home/alice/notes/bob.md", "/home/alice/bob.md"]);
		const onOpenFile = vi.fn<OnOpenFile>();
		renderView(
			{
				path: README,
				cwd: "/home/alice",
				onOpenFile,
			},
		);

		// The highlighter can re-render the article, detaching earlier buttons; retry until both land.
		await waitFor(() =>
		{
			onOpenFile.mockClear();
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "src/lib/foo.ts",
					},
				),
			);
			fireEvent.keyDown(
				screen.getByRole(
					"button",
					{
						name: "./bob.md:3",
					},
				),
				{
					key: "Enter",
				},
			);
			expect(onOpenFile.mock.calls).toHaveLength(2);
		});

		expect(
			{
				opened: onOpenFile.mock.calls,
				missing: screen.queryByRole(
					"button",
					{
						name: "src/missing.ts",
					},
				),
			},
		).toStrictEqual(
			{
				opened: [
					["/home/alice/src/lib/foo.ts", PREVIEW],
					["/home/alice/notes/bob.md", PREVIEW],
				],
				missing: null,
			},
		);
	});

	it("leaves inline-code paths as plain code without onOpenFile", async () =>
	{
		textFile(README, "See `src/lib/foo.ts`.");
		existingPaths = new Set(["/home/alice/src/lib/foo.ts"]);
		renderView(
			{
				path: README,
				cwd: "/home/alice",
			},
		);

		await screen.findByText("src/lib/foo.ts");
		expect(
			screen.queryByRole(
				"button",
				{
					name: "src/lib/foo.ts",
				},
			),
		).toBeNull();
	});
});

describe("breadcrumb", () =>
{
	it("copies the path shown relative to cwd and confirms with a toast", async () =>
	{
		textFile("/home/alice/project/src/agent.ts", "export const agent = 1;");
		renderView(
			{
				path: "/home/alice/project/src/agent.ts",
				cwd: "/home/alice/project",
			},
		);

		const button = screen.getByRole(
			"button",
			{
				name: "Copy path src/agent.ts",
			},
		);
		act(() =>
		{
			fireEvent.click(button);
		});

		expect(
			{
				copied: vi.mocked(writeClipboardText).mock.calls,
				toast: (await screen.findByText("Copied to clipboard.")).textContent,
				segments: [...button.querySelectorAll("[data-breadcrumb-segment]")].map(
					(segment) => segment.textContent,
				),
			},
		).toStrictEqual(
			{
				copied: [["src/agent.ts"]],
				toast: "Copied to clipboard.",
				segments: ["src", "agent.ts"],
			},
		);
	});
	it("titles each segment with its cumulative path", () =>
	{
		textFile("/home/alice/project/.llm/plan.md", "# Plan");
		renderView(
			{
				path: "/home/alice/project/.llm/plan.md",
				cwd: "/home/alice/project",
			},
		);

		const button = screen.getByRole(
			"button",
			{
				name: "Copy path .llm/plan.md",
			},
		);
		expect(
			{
				titles: [...button.querySelectorAll("[data-breadcrumb-segment]")].map((segment) =>
					segment.getAttribute("title"),
				),
				buttonTitle: button.getAttribute("title"),
				mutedSegments: [...button.querySelectorAll("[data-breadcrumb-segment]")].map((segment) =>
					segment.classList.contains("text-ink-muted"),
				),
				mutedSlashes: [...button.querySelectorAll("span")]
					.filter((span) => span.textContent === "/")
					.map((span) => span.classList.contains("text-ink-muted")),
			},
		).toStrictEqual(
			{
				titles: [".llm", ".llm/plan.md"],
				buttonTitle: null,
				mutedSegments: [true, false],
				mutedSlashes: [true],
			},
		);
	});
});

describe("header slots", () =>
{
	const menuLabels = () =>
		screen.queryAllByRole("menuitem").map((item) => item.firstElementChild?.textContent ?? item.textContent);

	it("draws a path outside the cwd from its root, and nothing in the buttons slot for a missing file", async () =>
	{
		const lead = document.body.appendChild(document.createElement("span"));
		const actions = document.body.appendChild(document.createElement("span"));
		existingPaths.add("/home/alice");
		const {unmount} = renderView(
			{
				path: "/home/alice/missing.ts",
				cwd: "/home/alice/project",
				onAttachContext: vi.fn<OnAttachContext>(),
				onRevealInTree: vi.fn<OnRevealInTree>(),
				headerSlots:
				{
					lead,
					actions,
				},
			},
		);
		await screen.findByText("Couldn’t find this file");

		expect(
			{
				path: lead.querySelector("[data-file-breadcrumb]")?.textContent,
				titles: [...lead.querySelectorAll("[title]")].map((segment) => segment.getAttribute("title")),
				// Only folders inside the working directory can be listed.
				segmentButtons: lead.querySelectorAll("button").length,
				buttons: actions.childNodes.length,
			},
		).toStrictEqual(
			{
				path: "/home/alice/missing.ts",
				titles: ["/home", "/home/alice", "/home/alice/missing.ts"],
				segmentButtons: 0,
				buttons: 0,
			},
		);

		// A folder outside the working directory has no editor, Finder or tree row to go to.
		fireEvent.contextMenu(within(lead).getByText("alice"));
		await waitFor(() =>
		{
			expect(menuLabels()).toStrictEqual(["Attach as context", "Copy"]);
		});
		unmount();
		lead.remove();
		actions.remove();
	});

	it("lists a segment's folder in a popover that opens files, and shows its path in a tooltip", async () =>
	{
		const lead = document.body.appendChild(document.createElement("span"));
		textFile("/repo/src/lib/a.ts", "export const a = 1;");
		folderListing("src/lib", ["nested/", "a.ts", "b.ts"]);
		folderListing("src/lib/nested", ["c.ts"]);
		existingPaths.add("/repo/src/lib");
		const onOpenFile = vi.fn<OnOpenFile>();
		const onAttachContext = vi.fn<OnAttachContext>();
		const onRevealInTree = vi.fn<OnRevealInTree>();
		const {unmount} = renderView(
			{
				path: "/repo/src/lib/a.ts",
				cwd: "/repo",
				sessionId: "alice",
				onOpenFile,
				onAttachContext,
				onRevealInTree,
				headerSlots:
				{
					lead,
					actions: null,
				},
			},
		);
		const segment = (name: string) =>
			within(lead).getByRole(
				"button",
				{
					name,
				},
			);
		const rows = (dialog: HTMLElement) =>
			[...dialog.querySelectorAll("[data-folder-tree-row]")].map((row) => [
				row.getAttribute("data-folder-tree-row"),
				row.textContent,
				row.getAttribute("aria-label"),
				row.getAttribute("aria-expanded"),
				row.getAttribute("aria-current"),
			]);
		const findRow = async (name: string) =>
			screen.findByRole(
				"button",
				{
					name,
				},
			);

		// Each press reports whether the segment handled the key, and where focus went.
		// Focus alone lists the segment's folder ahead of its popover.
		const press = (name: string, init: KeyboardEventInit) =>
		{
			act(() =>
			{
				segment(name).focus();
			});
			const handled = !fireEvent.keyDown(segment(name), init);
			return [handled, document.activeElement?.textContent];
		};
		const moves =
		{
			right: press(
				"src",
				{
					key: "ArrowRight",
				},
			),
			left: press(
				"a.ts",
				{
					key: "ArrowLeft",
				},
			),
			beforeFirst: press(
				"src",
				{
					key: "ArrowLeft",
				},
			),
			afterLast: press(
				"a.ts",
				{
					key: "ArrowRight",
				},
			),
			modified: press(
				"src",
				{
					key: "ArrowRight",
					shiftKey: true,
				},
			),
			otherKey: press(
				"src",
				{
					key: "ArrowUp",
				},
			),
		};
		expect(moves).toStrictEqual(
			{
				right: [true, "lib"],
				left: [true, "lib"],
				beforeFirst: [false, "src"],
				afterLast: [false, "a.ts"],
				modified: [false, "src"],
				otherKey: [false, "src"],
			},
		);

		const listingRequests = () =>
			vi
				.mocked(fetch)
				.mock.calls.map(([input]) => String(input))
				.filter((url) => url.startsWith("/api/sessions/"));
		expect(new Set(listingRequests())).toStrictEqual(
			new Set(["/api/sessions/alice/files?dir=src", "/api/sessions/alice/files?dir=src%2Flib"]),
		);

		act(() =>
		{
			segment("lib").focus();
		});
		const tooltip = screen.getByRole("tooltip").textContent;
		fireEvent.keyDown(
			segment("lib"),
			{
				key: "ArrowDown",
			},
		);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Files in lib",
			},
		);
		const loadingRows = dialog.querySelectorAll("[data-skeleton-row]").length;
		const current = await within(dialog).findByRole(
			"button",
			{
				name: "a.ts",
			},
		);
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(current);
		});
		const listed = rows(dialog);
		fireEvent.click(await findRow("Expand folder nested"));
		await findRow("c.ts");

		expect(
			{
				tooltip,
				tooltipWhileOpen: screen.queryByRole("tooltip"),
				haspopup: segment("lib").getAttribute("aria-haspopup"),
				expanded: segment("lib").getAttribute("aria-expanded"),
				loadingRows,
				listed,
				nested: rows(dialog),
			},
		).toStrictEqual(
			{
				tooltip: "/repo/src/lib",
				tooltipWhileOpen: null,
				haspopup: "dialog",
				expanded: "true",
				loadingRows: 6,
				listed: [
					["0", "nested", "Expand folder nested", "false", null],
					["0", "a.ts", null, null, "true"],
					["0", "b.ts", null, null, null],
				],
				nested: [
					["0", "nested", "Collapse folder nested", "true", null],
					["1", "c.ts", null, null, null],
					["0", "a.ts", null, null, "true"],
					["0", "b.ts", null, null, null],
				],
			},
		);

		// Each key reports whether the row handled it, the focused row, and that row's expansion. Real key presses are
		// separate tasks, so the popover's deferred focus-out check runs between them.
		const rowKey = async (key: string, init: KeyboardEventInit = {}) =>
		{
			const handled = !fireEvent.keyDown(
				document.activeElement!,
				{
					key,
					...init,
				},
			);
			await act(async () => Promise.resolve());
			const row = document.activeElement;
			return [key, handled, row?.textContent, row?.getAttribute("aria-expanded")];
		};
		act(() =>
		{
			current.focus();
		});
		expect([
			await rowKey("ArrowDown"),
			await rowKey("ArrowDown"),
			await rowKey("Home"),
			await rowKey("ArrowUp"),
			await rowKey("ArrowRight"),
			await rowKey("ArrowRight"),
			await rowKey("ArrowLeft"),
			await rowKey("End"),
			await rowKey("N"),
			await rowKey("z"),
			await rowKey(" "),
			await rowKey(
				"b",
				{
					metaKey: true,
				},
			),
			await rowKey("ArrowLeft"),
			await rowKey("ArrowLeft"),
			await rowKey("ArrowRight"),
		]).toStrictEqual([
			["ArrowDown", true, "b.ts", null],
			["ArrowDown", true, "b.ts", null],
			["Home", true, "nested", "true"],
			["ArrowUp", true, "nested", "true"],
			["ArrowRight", true, "c.ts", null],
			["ArrowRight", true, "c.ts", null],
			["ArrowLeft", true, "nested", "true"],
			["End", true, "b.ts", null],
			["N", true, "nested", "true"],
			["z", true, "nested", "true"],
			[" ", false, "nested", "true"],
			["b", false, "nested", "true"],
			["ArrowLeft", true, "nested", "false"],
			["ArrowLeft", true, "nested", "false"],
			["ArrowRight", true, "nested", "true"],
		]);

		// Only a clipped file name gets a tooltip.
		await rowKey("b");
		const fittingTooltip = screen.queryByRole("tooltip");
		await rowKey("Home");
		Object.defineProperty(
			within(dialog).getByText("b.ts"),
			"scrollWidth",
			{
				value: 300,
			},
		);
		await rowKey("b");
		expect([fittingTooltip, screen.getByRole("tooltip").textContent]).toStrictEqual([null, "b.ts"]);

		// A pointer click previews the file; Enter on a row, a click with no detail, pins it.
		fireEvent.click(
			await findRow("b.ts"),
			{
				detail: 1,
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		fireEvent.click(segment("a.ts"));
		fireEvent.click(await findRow("Expand folder nested"));
		fireEvent.click(await findRow("c.ts"));
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		expect(onOpenFile.mock.calls).toStrictEqual([
			[
				"/repo/src/lib/b.ts",
				{
					pin: false,
				},
			],
			[
				"/repo/src/lib/nested/c.ts",
				{
					pin: true,
				},
			],
		]);

		// A right-click opens the segment's file actions; a file that is gone offers only what needs no file.
		const clickMenuItem = async (name: string) =>
		{
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name,
					},
				),
			);
			await waitFor(() =>
			{
				expect(screen.queryByRole("menu")).toBeNull();
			});
		};
		fireEvent.contextMenu(segment("lib"));
		await screen.findByRole("menu");
		const folderMenu = menuLabels();
		const popoverWithMenu = screen.queryByRole("dialog");
		await clickMenuItem("Show in file tree");
		fireEvent.contextMenu(segment("lib"));
		await screen.findByRole("menu");
		await clickMenuItem("Attach as context");
		fireEvent.contextMenu(segment("a.ts"));
		await waitFor(() =>
		{
			expect(menuLabels()).toStrictEqual(["Attach as context", "Copy"]);
		});
		await clickMenuItem("Attach as context");
		existingPaths.add("/repo/src/lib/a.ts");
		fireEvent.contextMenu(segment("a.ts"));
		await clickMenuItem("Show in file tree");
		expect(
			{
				folderMenu,
				popoverWithMenu,
				revealed: onRevealInTree.mock.calls,
				attached: onAttachContext.mock.calls,
			},
		).toStrictEqual(
			{
				folderMenu: ["Attach as context", "Copy", "Open in", "Show in Finder", "Show in file tree"],
				popoverWithMenu: null,
				revealed: [["/repo/src/lib/"], ["/repo/src/lib/a.ts"]],
				attached: [
					[
						{
							kind: "file",
							path: "src/lib/",
						},
					],
					[
						{
							kind: "file",
							path: "src/lib/a.ts",
						},
					],
				],
			},
		);

		responses.set(
			"/api/sessions/alice/files?dir=src",
			{
				status: 500,
				body:
				{
					error: "unreadable",
				},
			},
		);
		fireEvent.click(segment("src"));
		await screen.findByText("Couldn’t list this folder");
		folderListing(
			"src",
			Array.from(
				{
					length: 201,
				},
				(_, index) => `file-${index}.ts`,
			),
		);
		fireEvent.click(await findRow("Try again"));
		await screen.findByText("1 more item not shown");
		expect(rows(screen.getByRole("dialog"))).toHaveLength(200);
		unmount();
		lead.remove();
	});

	it("picks the middle run to cut from the measured widths", () =>
	{
		expect(
			{
				fits: cutBreadcrumb([50, 50, 50], 25, 149.5),
				deep: cutBreadcrumb([104, 31, 45, 45, 35, 65, 95, 98, 77], 25, 374),
				firstTooWide: cutBreadcrumb([200, 30, 30, 50], 25, 120),
				runNoWiderThanEllipsis: cutBreadcrumb([20, 60], 25, 70),
				onlyFile: cutBreadcrumb([90], 25, 40),
			},
		).toStrictEqual(
			{
				fits: null,
				deep:
				{
					from: 2,
					to: 7,
				},
				firstTooWide:
				{
					from: 0,
					to: 2,
				},
				runNoWiderThanEllipsis:
				{
					from: 0,
					to: 0,
				},
				onlyFile:
				{
					from: 0,
					to: 0,
				},
			},
		);
	});

	it("cuts the middle of a path wider than the row to one … segment that lists the first cut folder", async () =>
	{
		const labelWidths = new Map([
			["…", 20],
			["/", 5],
			["company-kata", 99],
			["src", 26],
			["main", 40],
			["java", 40],
			["org", 30],
			["eclipse", 60],
			["collections", 90],
			["companykata", 93],
			["Order.java", 77],
		]);
		let available = 1000;
		vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
		{
			const width = this.matches("[data-file-breadcrumb]")
				? available
				: [...this.querySelectorAll("[data-text]")].reduce(
						(sum, text) => sum + (labelWidths.get(text.getAttribute("data-text") ?? "") ?? Number.NaN),
						0,
					);
			return new DOMRect(0, 0, width, 20);
		});
		const observers = installWidthObservers();
		const lead = document.body.appendChild(document.createElement("span"));
		const folder = "company-kata/src/main/java/org/eclipse/collections/companykata";
		const path = `/repo/${folder}/Order.java`;
		textFile(path, "class Order {}");
		folderListing("company-kata/src/main", ["java/"]);
		const {unmount} = renderView(
			{
				path,
				cwd: "/repo",
				sessionId: "alice",
				onOpenFile: vi.fn<OnOpenFile>(),
				headerSlots:
				{
					lead,
					actions: null,
				},
			},
		);
		const resize = (width: number) =>
		{
			available = width;
			act(() =>
			{
				observers.resize(width);
			});
		};
		const shown = () => (
		{
			path: lead.querySelector("[data-file-breadcrumb]")?.textContent,
			fileShrinks: [...lead.querySelectorAll("[data-breadcrumb-segment]")].at(-1)?.classList.contains("min-w-0"),
		});
		const wide = shown();
		within(lead)
			.getByRole(
				"button",
				{
					name: "java",
				},
			)
			.focus();
		resize(374);
		const cut = shown();
		// The focused segment left the row, so focus moves to its first segment instead of the page.
		await waitFor(() =>
		{
			expect(document.activeElement?.textContent).toBe("company-kata");
		});
		const ellipsis = within(lead).getByRole(
			"button",
			{
				name: "main/java/org/eclipse/collections",
			},
		);
		fireEvent.click(ellipsis);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Files in main",
			},
		);
		await within(dialog).findByText("java");

		expect(
			{
				wide,
				cut,
				ellipsis: ellipsis.textContent,
				description: ellipsis.getAttribute("aria-description"),
			},
		).toStrictEqual(
			{
				wide:
				{
					path: `${folder}/Order.java`,
					fileShrinks: false,
				},
				cut:
				{
					path: "company-kata/src/…/companykata/Order.java",
					fileShrinks: true,
				},
				ellipsis: "…",
				description: path,
			},
		);
		resize(1000);
		expect(shown()).toStrictEqual(wide);
		unmount();
		lead.remove();
	});
});

describe("images", () =>
{
	it("streams images from the file API without fetching them as text", () =>
	{
		renderView(
			{
				path: "/home/alice/pictures/bg.png",
			},
		);

		const image = screen.getByRole(
			"img",
			{
				name: "bg.png",
			},
		);
		expect(
			{
				src: image.getAttribute("src"),
				requests,
				toggle: screen.queryByRole(
					"radiogroup",
					{
						name: "File view mode",
					},
				),
				download: cdsButtonAnatomy(
					screen.getByRole(
						"button",
						{
							name: "Download file",
						},
					),
				),
				copy: screen.queryByRole(
					"button",
					{
						name: "Copy file contents",
					},
				),
			},
		).toStrictEqual(
			{
				src: `/api/file/${encodeFilePath("/home/alice/pictures/bg.png")}`,
				requests: [],
				toggle: null,
				download: restingCdsButton("ghost", "", "default", undefined, true),
				copy: null,
			},
		);
	});
});

describe("non-previewable files", () =>
{
	it("offers View as text anyway for binary files and refetches with force=text", async () =>
	{
		const path = "/home/alice/data/alice.bin";
		responses.set(
			path,
			{
				status: 415,
				body:
				{
					error: "Binary files are not supported",
					kind: "binary",
					size: 3,
					type: "BIN file",
				},
			},
		);
		textFile(`${path}?force=text`, "A\u0000B");
		renderView(
			{
				path,
			},
		);

		const message = await screen.findByText("This file looks like binary data and can’t be previewed as text.");
		const messageText = message.textContent;
		const viewAsText = screen.getByRole(
			"button",
			{
				name: "View as text anyway",
			},
		);
		const anatomy = cdsButtonAnatomy(viewAsText);
		fireEvent.click(viewAsText);
		await waitFor(() =>
		{
			expect(sourceLines()).toStrictEqual(["A\u0000B"]);
		});

		expect(
			{
				messageText,
				anatomy,
				requests,
			},
		).toStrictEqual(
			{
				anatomy: restingCdsButton("secondary", "View as text anyway"),
				messageText: "This file looks like binary data and can’t be previewed as text.",
				requests: [path, `${path}?force=text`],
			},
		);
	});

	it("describes too-large files with type and size and offers a download", async () =>
	{
		const path = "/home/alice/logs/huge.txt";
		responses.set(
			path,
			{
				status: 413,
				body:
				{
					error: "File exceeds the 5 MiB size limit",
					kind: "too-large",
					size: 6 * 1024 * 1024,
					type: "TXT file",
				},
			},
		);
		renderView(
			{
				path,
			},
		);

		const summary = await screen.findByText("TXT file · 6.0 MB");
		const download = screen.getByRole(
			"button",
			{
				name: "Download",
			},
		);
		const downloads = recordDownloads();
		fireEvent.click(download);
		const missing = (await screen.findByText("Couldn’t download huge.txt")).closest("[data-toast]")?.textContent;
		const downloadsWhenMissing = await downloads();
		responses.set(
			`${path}?download=1`,
			{
				status: 200,
				body: {},
			},
		);
		fireEvent.click(download);
		await waitFor(async () =>
		{
			expect(await downloads()).toHaveLength(1);
		});
		expect(
			{
				summary: summary.textContent,
				detail: screen.getByText("It’s too large to preview here.").textContent,
				anatomy: cdsButtonAnatomy(download),
				missing,
				downloadsWhenMissing,
				downloads: await downloads(),
			},
		).toStrictEqual(
			{
				summary: "TXT file · 6.0 MB",
				detail: "It’s too large to preview here.",
				anatomy: restingCdsButton("secondary", "Download"),
				missing: "Couldn’t download huge.txtThis file is no longer available.",
				downloadsWhenMissing: [],
				downloads: [
					{
						name: "",
						url: `/api/file/${encodeFilePath(path)}?download=1`,
					},
				],
			},
		);
	});

	it("downloads a lossy file's exact bytes, or its loaded text with a warning once the file is gone", async () =>
	{
		const path = "/home/alice/notes/latin1.txt";
		responses.set(
			path,
			{
				status: 200,
				body:
				{
					content: "caf\uFFFD\n",
					path,
					lossy: true,
				},
			},
		);
		responses.set(
			`${path}?download=1`,
			{
				status: 200,
				body: {},
			},
		);
		const downloads = recordDownloads();
		renderView(
			{
				path,
			},
		);
		const download = await screen.findByRole(
			"button",
			{
				name: "Download file",
			},
		);
		const toasts = () => [...document.querySelectorAll("[data-toast]")].map((toast) => toast.textContent);

		fireEvent.click(download);
		await waitFor(async () =>
		{
			expect(await downloads()).toHaveLength(1);
		});
		const toastsWhenPresent = toasts();
		responses.delete(`${path}?download=1`);
		fireEvent.click(download);
		await waitFor(async () =>
		{
			expect(await downloads()).toHaveLength(2);
		});

		expect(
			{
				downloads: await downloads(),
				toastsWhenPresent,
				toastsWhenGone: toasts(),
			},
		).toStrictEqual(
			{
				downloads: [
					{
						name: "",
						url: `/api/file/${encodeFilePath(path)}?download=1`,
					},
					{
						name: "latin1.txt",
						blob:
						{
							type: "application/octet-stream",
							text: "caf\uFFFD\n",
						},
					},
				],
				toastsWhenPresent: [],
				toastsWhenGone: [
					"Some characters in this file couldn’t be read, so the download has \uFFFD in their place.",
				],
			},
		);
	});

	it("draws the file's own 28px file-type icon instead of FileX on the binary placeholder", async () =>
	{
		const path = "/home/alice/data/alice.zip";
		responses.set(
			path,
			{
				status: 415,
				body:
				{
					error: "Binary files are not supported",
					kind: "binary",
					size: 3,
					type: "ZIP file",
				},
			},
		);
		renderView(
			{
				path,
			},
		);

		await screen.findByText("This file looks like binary data and can’t be previewed as text.");
		const icon = document.querySelector<SVGElement>("svg[data-file-type-icon]");
		expect(
			{
				width: icon?.style.width,
				height: icon?.style.height,
				className: icon?.getAttribute("class"),
				fills: [...(icon?.querySelectorAll("path") ?? [])].map((node) => node.getAttribute("fill")),
				fileX: document.querySelector(".lucide-file-x"),
			},
		).toStrictEqual(
			{
				width: "28px",
				height: "28px",
				className: "shrink-0 text-ink-muted",
				fills: ["var(--fti-zip)", "var(--fti-zip)"],
				fileX: null,
			},
		);
	});

	it("draws the file-type icon on the too-large placeholder", async () =>
	{
		const path = "/home/alice/logs/huge.ts";
		responses.set(
			path,
			{
				status: 413,
				body:
				{
					error: "File exceeds the 5 MiB size limit",
					kind: "too-large",
					size: 6 * 1024 * 1024,
					type: "TS file",
				},
			},
		);
		renderView(
			{
				path,
			},
		);

		await screen.findByText("TS file · 6.0 MB");
		const icon = document.querySelector<SVGElement>("svg[data-file-type-icon]");
		expect(
			{
				width: icon?.style.width,
				fileX: document.querySelector(".lucide-file-x"),
			},
		).toStrictEqual(
			{
				width: "28px",
				fileX: null,
			},
		);
	});

	it("keeps FileX on placeholders that name no file", async () =>
	{
		textFile("/home/alice/empty.ts", "");
		renderView(
			{
				path: "/home/alice/empty.ts",
			},
		);

		await screen.findByText("This file is empty.");
		expect(
			{
				typeIcon: document.querySelector("[data-file-type-icon]"),
				fileX: document.querySelector(".lucide-file-x")?.getAttribute("class"),
			},
		).toStrictEqual(
			{
				typeIcon: null,
				fileX: "lucide lucide-file-x size-7 text-t6",
			},
		);
	});

	it("formats sizes like the upstream summary line", () =>
	{
		expect([0, 512, 1536, 6 * 1024 * 1024, 3 * 1024 ** 3].map(formatFileSize)).toStrictEqual([
			"0 B",
			"512 B",
			"1.5 KB",
			"6.0 MB",
			"3.0 GB",
		]);
		expect([1, 577, 1234, 999950].map(formatDecimalFileSize)).toStrictEqual([
			"1 byte",
			"577 bytes",
			"1.2 kB",
			"1 MB",
		]);
	});
});

describe("source view", () =>
{
	const SOURCE = "/home/alice/project/agent.ts";

	it("renders the read-only CodeMirror editor in upstream's full-bleed wrapper chain", async () =>
	{
		textFile(SOURCE, "const alice = 1;");
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();

		const viewer = document.querySelector<HTMLElement>("[data-file-viewer]");
		expect(
			{
				readOnly: viewer?.querySelector(".cm-editor .cm-content")?.getAttribute("aria-readonly"),
				staticRows: document.querySelector("[data-file-source]"),
				viewerClass: viewer?.className,
				editorIsDirectChild: viewer?.querySelector(":scope > .cm-editor") !== null,
				contain: viewer?.style.contain,
				groupRole: viewer?.closest("[tabindex='-1']")?.getAttribute("role"),
				chain: [viewer?.parentElement?.className, viewer?.parentElement?.parentElement?.className],
				tabSizeVar: viewer?.parentElement?.parentElement?.style.getPropertyValue("--diffs-tab-size"),
			},
		).toStrictEqual(
			{
				readOnly: "true",
				staticRows: null,
				viewerClass: "h-full overflow-hidden text-code [&_.cm-editor]:h-full",
				editorIsDirectChild: true,
				contain: "size layout",
				groupRole: "group",
				chain: [
					"relative h-full min-h-0 flex-1",
					"epitaxy-diff epitaxy-file-rows min-h-0 flex-1 overflow-hidden",
				],
				tabSizeVar: "4",
			},
		);
	});

	it("selects line and paints the line..endLine jump range from props", async () =>
	{
		textFile(
			SOURCE,
			Array.from(
				{
					length: 10,
				},
				(_, index) => `line ${index + 1}`,
			).join("\n"),
		);
		renderView(
			{
				path: SOURCE,
				line: 3,
				endLine: 4,
			},
		);
		await sourceLoaded();

		await waitFor(() =>
		{
			expect(jumpRangeLines()).toStrictEqual(["line 3", "line 4"]);
		});
		expect(editorView().state.doc.lineAt(editorView().state.selection.main.head).number).toBe(3);
	});

	it("wraps by default with a tab size of 4", async () =>
	{
		textFile(SOURCE, "\tconst alice = 1;");
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();

		const content = document.querySelector<HTMLElement>(".cm-content");
		expect(
			{
				wraps: content?.classList.contains("cm-lineWrapping"),
				tabSize: content?.style.getPropertyValue("tab-size"),
			},
		).toStrictEqual(
			{
				wraps: true,
				tabSize: "4",
			},
		);
	});

	it("reaches a targeted line deep in a long file", async () =>
	{
		textFile(
			SOURCE,
			Array.from(
				{
					length: 5000,
				},
				(_, index) => `line ${index + 1}`,
			).join("\n"),
		);
		renderView(
			{
				path: SOURCE,
				line: 4500,
			},
		);
		await sourceLoaded();

		await waitFor(() =>
		{
			expect(jumpRangeLines()).toStrictEqual(["line 4500"]);
		});
		expect(document.querySelectorAll(".cm-line").length < 1000).toBe(true);
	});

	it("opens the go to line bar on Ctrl-G and moves the caret on Enter", async () =>
	{
		textFile(SOURCE, "one\ntwo\nthree");
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();

		fireEvent.keyDown(
			document.querySelector(".cm-content")!,
			{
				key: "g",
				ctrlKey: true,
			},
		);
		const input = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Go to line",
			},
		);
		const status = document.querySelector("[data-pane-editor] [aria-live=polite]")?.textContent;
		// Upstream inserts the bar directly above .epitaxy-diff inside the [tabindex=-1] column.
		const bar = document.querySelector("[data-pane-editor]");
		const placement =
		{
			next: bar?.nextElementSibling?.className,
			parentTabIndex: bar?.parentElement?.getAttribute("tabindex"),
		};
		fireEvent.change(
			input,
			{
				target:
				{
					value: "3:2",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);

		expect(
			{
				status,
				placement,
				head: editorView().state.selection.main.head,
				closed: document.querySelector("[data-pane-editor]"),
			},
		).toStrictEqual(
			{
				status: "Line 1 of 3",
				placement:
				{
					next: "epitaxy-diff epitaxy-file-rows min-h-0 flex-1 overflow-hidden",
					parentTabIndex: "-1",
				},
				head: 9,
				closed: null,
			},
		);
	});

	it("shows Couldn’t find this file for a missing file", async () =>
	{
		renderView(
			{
				path: "/home/alice/missing.ts",
			},
		);

		expect((await screen.findByText("Couldn’t find this file")).textContent).toBe("Couldn’t find this file");
		expect(document.querySelector<SVGElement>("svg[data-file-type-icon]")?.style.width).toBe("28px");
	});
});

describe("find in file", () =>
{
	const SOURCE = "/home/alice/project/agent.ts";
	const README = "/home/alice/notes/README.md";

	function viewer(): HTMLElement
	{
		const element = document.querySelector<HTMLElement>("[data-file-viewer]");
		if (element === null) throw new Error("no viewer");
		return element;
	}

	function findInput(): HTMLInputElement
	{
		return screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Find in file",
			},
		);
	}

	function counter(): string | null | undefined
	{
		return document.querySelector("[role=search] [aria-live=polite]")?.textContent;
	}

	it("opens on ⌘F inside the pane, counts source matches whatever their case and steps with Enter / ⇧Enter", async () =>
	{
		textFile(SOURCE, "const alice = 1;\nconst bob = alice;\nconst Alice = bob;");
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();

		const opened = fireEvent.keyDown(
			viewer(),
			{
				key: "f",
				ctrlKey: true,
			},
		);
		fireEvent.change(
			findInput(),
			{
				target:
				{
					value: "alice",
				},
			},
		);
		const lowercase = counter();
		const marks = [...document.querySelectorAll(".cm-epitaxyFindMatch")].map((mark) => [
			mark.textContent,
			mark.classList.contains("cm-epitaxyFindMatch-active"),
		]);
		fireEvent.keyDown(
			findInput(),
			{
				key: "Enter",
			},
		);
		const afterNext = counter();
		fireEvent.keyDown(
			findInput(),
			{
				key: "Enter",
				shiftKey: true,
			},
		);
		fireEvent.keyDown(
			findInput(),
			{
				key: "Enter",
				shiftKey: true,
			},
		);
		const afterPreviousWrap = counter();
		fireEvent.change(
			findInput(),
			{
				target:
				{
					value: "Alice",
				},
			},
		);
		const uppercase = counter();
		fireEvent.change(
			findInput(),
			{
				target:
				{
					value: "carol",
				},
			},
		);

		expect(
			{
				defaultPrevented: !opened,
				placeholder: findInput().placeholder,
				focused: document.activeElement === findInput(),
				lowercase,
				marks,
				afterNext,
				afterPreviousWrap,
				uppercase,
				missing: counter(),
				missingStep: ["Previous match", "Next match"].map((name) =>
				{
					const step = screen.getByRole<HTMLButtonElement>(
						"button",
						{
							name,
						},
					);
					return {
						disabled: step.disabled,
						reason: step.parentElement?.querySelector("[data-cds-disabled-reason]")?.textContent,
					};
				}),
			},
		).toStrictEqual(
			{
				defaultPrevented: true,
				placeholder: "Find in file…",
				focused: true,
				lowercase: "1 of 3",
				marks: [
					["alice", true],
					["alice", false],
					["Alice", false],
				],
				afterNext: "2 of 3",
				afterPreviousWrap: "3 of 3",
				uppercase: "1 of 3",
				missing: "No results",
				missingStep: [
					{
						disabled: true,
						reason: "No matches to go to",
					},
					{
						disabled: true,
						reason: "No matches to go to",
					},
				],
			},
		);
	});

	function openFind(): void
	{
		fireEvent.keyDown(
			viewer(),
			{
				key: "f",
				ctrlKey: true,
			},
		);
	}

	function find(value: string): void
	{
		fireEvent.change(
			findInput(),
			{
				target:
				{
					value,
				},
			},
		);
	}

	function barButton(name: string): HTMLButtonElement
	{
		return screen.getByRole<HTMLButtonElement>(
			"button",
			{
				name,
			},
		);
	}

	function activeLine(): number
	{
		return editorView().state.doc.lineAt(
			editorView().posAtDOM(document.querySelector(".cm-epitaxyFindMatch-active")!),
		).number;
	}

	it("draws upstream's bar in place of the go to line bar", async () =>
	{
		textFile(SOURCE, "alice");
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();
		fireEvent.keyDown(
			document.querySelector(".cm-content")!,
			{
				key: "g",
				code: "KeyG",
				keyCode: 71,
				ctrlKey: true,
			},
		);
		const goToLineBefore = screen.queryByLabelText("Go to line") !== null;
		openFind();
		const root = document.querySelector("[role=search]");
		const toolbar = root?.firstElementChild;
		const field = root?.querySelector("[data-cds=Field]");
		const row = field?.parentElement;
		const options = root?.querySelector("[data-cds-end-slot] > [role=group]");

		expect(
			{
				goToLine: [goToLineBefore, screen.queryByLabelText("Go to line") !== null],
				root: [root?.getAttribute("data-pane-editor"), root?.className],
				toolbar: [toolbar?.getAttribute("role"), toolbar?.getAttribute("aria-label")],
				row: row?.className,
				field: [field?.className, field?.hasAttribute("data-invalid")],
				options: [options?.tagName, options?.getAttribute("aria-label"), options?.className],
				toggles: [...(options?.children ?? [])].map((toggle) => [
					toggle.getAttribute("aria-label"),
					toggle.getAttribute("data-size"),
					toggle.getAttribute("aria-pressed"),
					toggle.querySelector("[dir=ltr]")?.className,
					toggle.textContent,
				]),
				status: [row?.children[1]?.className, counter()],
				steps: ["Previous match", "Next match"].map((name) => [
					barButton(name).disabled,
					barButton(name).parentElement?.querySelector("[data-cds-disabled-reason]")?.textContent,
				]),
				close: barButton("Close find bar").getAttribute("aria-keyshortcuts"),
				mouseDownPrevented: ["Match case", "Close find bar"].map(
					(name) => !fireEvent.mouseDown(barButton(name)),
				),
			},
		).toStrictEqual(
			{
				goToLine: [true, false],
				root: ["true", "epitaxy-panel-subheader shrink-0 bg-alpha-1"],
				toolbar: ["toolbar", "Find controls"],
				row: "flex min-w-0 flex-1 items-center gap-[4px] min-h-control @container flex-wrap justify-end items-start",
				field: ["flex flex-col gap-xs font-sans min-w-0 grow basis-40 @max-[23.5rem]:basis-full", false],
				options: ["SPAN", "Search options", "flex items-center gap-xs"],
				toggles: [
					["Match case", "xs", "false", "text-caption", "Aa"],
					["Match whole word", "xs", "false", "text-caption underline", "ab"],
					["Use regular expression", "xs", "false", "text-caption", ".*"],
				],
				status: [
					"text-footnote text-secondary tabular-nums flex min-h-control items-center max-w-[calc(100cqw-10rem-3*var(--cds-h-control)-17px)] @max-[23.5rem]:max-w-none @max-[23.5rem]:min-w-0 @max-[23.5rem]:flex-1 @max-[12rem]:order-last @max-[12rem]:min-h-[1lh] @max-[12rem]:basis-full",
					"",
				],
				steps: [
					[true, "Type to find"],
					[true, "Type to find"],
				],
				close: "Escape",
				mouseDownPrevented: [true, true],
			},
		);
	});

	it("searches with the options, keeps the match's line on a toggle, and shares them with the next file", async () =>
	{
		textFile(SOURCE, "alice\nAlice\nalice\nAlice");
		const first = renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();
		openFind();
		find("Alice");
		fireEvent.click(barButton("Next match"));
		const before = [counter(), activeLine()];
		fireEvent.click(barButton("Match case"));
		const exact = [counter(), activeLine()];
		fireEvent.click(barButton("Use regular expression"));
		find("(");
		const invalid = [
			counter(),
			document.querySelector("[role=search] [data-cds=Field]")?.hasAttribute("data-invalid"),
		];
		fireEvent.click(barButton("Use regular expression"));
		first.unmount();

		textFile(README, "Bob met bob.");
		renderView(
			{
				path: README,
			},
		);
		await screen.findByText("Bob met bob.");
		openFind();
		find("bob");
		const pressed = barButton("Match case").getAttribute("aria-pressed");
		const rendered = counter();
		fireEvent.click(barButton("Match case"));

		expect(
			{
				before,
				exact,
				invalid,
				pressed,
				rendered,
				renderedAnyCase: counter(),
			},
		).toStrictEqual(
			{
				before: ["2 of 4", 2],
				exact: ["1 of 2", 2],
				invalid: ["Invalid regular expression", true],
				pressed: "true",
				rendered: "1 of 1",
				renderedAnyCase: "1 of 2",
			},
		);
	});

	it("prefills a one-line selection as the current match, and marks what the regexp matches", async () =>
	{
		textFile(SOURCE, `foo\nabc axc\nfoo a.c foo\n${"x".repeat(201)}`);
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();
		const openOn = (line: number, from: number, to: number) =>
		{
			const start = editorView().state.doc.line(line).from;
			act(() =>
			{
				editorView().dispatch(
					{
						selection:
						{
							anchor: start + from,
							head: start + to,
						},
					},
				);
			});
			openFind();
			return [findInput().value, counter()];
		};
		const close = () => fireEvent.click(barButton("Close find bar"));
		const marks = () =>
			[...document.querySelectorAll(".cm-epitaxyFindMatch")].map((mark) => [
				mark.textContent,
				mark.classList.contains("cm-epitaxyFindMatch-active"),
			]);

		const secondOnLine = openOn(3, 8, 11);
		fireEvent.click(barButton("Previous match"));
		const stepped = counter();
		close();
		const tooLong = openOn(4, 0, 201);
		close();
		const longest = openOn(4, 0, 200);
		close();
		const twoLines = openOn(1, 0, 7);
		close();
		const blank = openOn(2, 3, 4);
		fireEvent.click(barButton("Use regular expression"));
		close();
		const escaped = openOn(3, 4, 7);
		find("a.c");
		const regexpMarks = marks();
		fireEvent.click(barButton("Use regular expression"));

		expect(
			{
				secondOnLine,
				stepped,
				tooLong,
				longest,
				twoLines,
				blank,
				escaped,
				regexpMarks,
			},
		).toStrictEqual(
			{
				secondOnLine: ["foo", "3 of 3"],
				stepped: "2 of 3",
				tooLong: ["", ""],
				longest: ["x".repeat(200), "1 of 1"],
				twoLines: ["", ""],
				blank: ["", ""],
				escaped: ["a\\.c", "1 of 1"],
				regexpMarks: [
					["abc", false],
					["axc", false],
					["a.c", true],
				],
			},
		);
	});

	it("colours and searches a file as if its byte order mark were not there", async () =>
	{
		textFile(README, "\uFEFF# bob");
		renderView(
			{
				path: README,
			},
		);
		fireEvent.click(
			await screen.findByRole(
				"radio",
				{
					name: "Code",
				},
			),
		);
		await sourceLoaded();
		const coloured = document.querySelector(".cm-line [class*=cm-shiki]")?.textContent;
		act(() =>
		{
			editorView().dispatch(
				{
					selection:
					{
						anchor: 2,
						head: 5,
					},
				},
			);
		});
		openFind();
		expect([coloured, findInput().value, counter()]).toStrictEqual(["# bob", "bob", "1 of 1"]);
	});

	it("pauses a slow regexp scan and continues it from Next match", async () =>
	{
		textFile(SOURCE, "hay\nhay\nhay\nneedle");
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();
		openFind();
		fireEvent.click(barButton("Use regular expression"));
		let clock = 0;
		vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
		find("n.+e");
		const paused = [counter(), barButton("Previous match").disabled, barButton("Next match").disabled];
		fireEvent.click(barButton("Next match"));
		const continued = counter();
		cleanup();

		vi.mocked(performance.now).mockRestore();
		textFile(README, `needle\n\nneedle\n\n${"x".repeat(1001)}`);
		renderView(
			{
				path: README,
			},
		);
		await screen.findAllByText("needle");
		openFind();
		clock = 0;
		vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
		find("n.+e");
		const renderedPaused = counter();
		fireEvent.click(barButton("Next match"));
		const renderedContinued = counter();
		vi.mocked(performance.now).mockRestore();
		find("n.+l");
		const renderedLongLine = counter();
		find("x+");
		const renderedOnlyLongLine = counter();
		fireEvent.click(barButton("Use regular expression"));

		expect(
			{
				paused,
				continued,
				renderedPaused,
				renderedContinued,
				renderedLongLine,
				renderedOnlyLongLine,
			},
		).toStrictEqual(
			{
				paused: ["Search paused. Select Next match to continue.", true, false],
				continued: "1 of 1",
				renderedPaused: "1 of 1+",
				renderedContinued: "2 of 2+",
				renderedLongLine: "1 of 2+",
				renderedOnlyLongLine: "Long lines not searched",
			},
		);
	});

	it("steps from the caret once it moves, and closes on Escape in the editor with the focus left there", async () =>
	{
		textFile(SOURCE, "alice\nbob\nalice\nbob\nalice");
		const pane = document.createElement("div");
		pane.dataset["paneRoot"] = "";
		document.body.append(pane);
		renderView(
			{
				path: SOURCE,
			},
			pane,
		);
		await sourceLoaded();
		openFind();
		find("alice");
		const start = counter();
		act(() =>
		{
			editorView().dispatch(
				{
					selection:
					{
						anchor: editorView().state.doc.line(4).from,
					},
				},
			);
			editorView().focus();
		});
		fireEvent.click(barButton("Previous match"));
		const fromCaret = counter();
		fireEvent.click(barButton("Next match"));
		const next = counter();
		fireEvent.keyDown(
			document.querySelector(".cm-content")!,
			{
				key: "Escape",
			},
		);

		expect(
			{
				start,
				fromCaret,
				next,
				bar: document.querySelector("[role=search]"),
				editorFocused: editorView().hasFocus,
			},
		).toStrictEqual(
			{
				start: "1 of 3",
				fromCaret: "2 of 3",
				next: "3 of 3",
				bar: null,
				editorFocused: true,
			},
		);
		pane.remove();
	});

	it("closes on Escape and with the Close find bar button", async () =>
	{
		textFile(SOURCE, "alice");
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();

		fireEvent.keyDown(
			viewer(),
			{
				key: "f",
				ctrlKey: true,
			},
		);
		fireEvent.keyDown(
			findInput(),
			{
				key: "Escape",
			},
		);
		const afterEscape = screen.queryByRole(
			"textbox",
			{
				name: "Find in file",
			},
		);
		fireEvent.keyDown(
			viewer(),
			{
				key: "f",
				ctrlKey: true,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Close find bar",
				},
			),
		);

		expect(
			{
				afterEscape,
				afterClose: screen.queryByRole(
					"textbox",
					{
						name: "Find in file",
					},
				),
			},
		).toStrictEqual(
			{
				afterEscape: null,
				afterClose: null,
			},
		);
	});

	it("leaves ⌘F alone when focus is outside the pane", async () =>
	{
		textFile(SOURCE, "alice");
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();

		const notPrevented = fireEvent.keyDown(
			document.body,
			{
				key: "f",
				ctrlKey: true,
			},
		);

		expect(
			{
				notPrevented,
				bar: screen.queryByRole(
					"textbox",
					{
						name: "Find in file",
					},
				),
			},
		).toStrictEqual(
			{
				notPrevented: true,
				bar: null,
			},
		);
	});

	it("opens prefilled from the content search query with the match on the target line active", async () =>
	{
		textFile(SOURCE, "needle one\nhay\nneedle two\nneedle three");
		renderView(
			{
				path: SOURCE,
				line: 3,
				findQuery: "needle",
			},
		);

		await waitFor(() =>
		{
			expect(counter()).toBe("2 of 3");
		});
		expect(findInput().value).toBe("needle");
	});

	it("counts every match in a long file and scrolls the editor to the active one", async () =>
	{
		textFile(
			SOURCE,
			Array.from(
				{
					length: 5000,
				},
				(_, index) => (index % 1000 === 999 ? "needle" : "hay"),
			).join("\n"),
		);
		renderView(
			{
				path: SOURCE,
			},
		);
		await sourceLoaded();

		fireEvent.keyDown(
			viewer(),
			{
				key: "f",
				ctrlKey: true,
			},
		);
		fireEvent.change(
			findInput(),
			{
				target:
				{
					value: "needle",
				},
			},
		);
		fireEvent.keyDown(
			findInput(),
			{
				key: "Enter",
				shiftKey: true,
			},
		);

		await waitFor(() =>
		{
			expect(
				editorView().state.doc.lineAt(
					editorView().posAtDOM(document.querySelector(".cm-epitaxyFindMatch-active")!),
				).number,
			).toBe(5000);
		});
		expect(counter()).toBe("5 of 5");
	});

	it("finds text in rendered markdown", async () =>
	{
		textFile(README, "# Alice notes\n\nAlice met **alice** and bob.");
		renderView(
			{
				path: README,
			},
		);
		await screen.findByRole(
			"heading",
			{
				name: "Alice notes",
			},
		);

		fireEvent.keyDown(
			viewer(),
			{
				key: "f",
				ctrlKey: true,
			},
		);
		fireEvent.change(
			findInput(),
			{
				target:
				{
					value: "alice",
				},
			},
		);
		const all = counter();
		fireEvent.change(
			findInput(),
			{
				target:
				{
					value: "notes",
				},
			},
		);

		const one = counter();

		// Rendered markdown has no raw HTML, so the test adds what upstream's documents can hold.
		viewer().insertAdjacentHTML(
			"beforeend",
			`<h2 class="sr-only">carol</h2>
			<nav class="epitaxy-document-rail">carol</nav>
			<details id="other"><summary>Other</summary><p>dave</p></details>
			<details id="outer"><summary>carol</summary><details id="inner"><p>carol</p></details></details>
			<p>${"z".repeat(10_001)}</p>`,
		);
		const openDetails = () => [...viewer().querySelectorAll("details[open]")].map((details) => details.id);
		find("carol");
		const summary = [counter(), openDetails()];
		fireEvent.click(barButton("Next match"));
		const folded = [counter(), openDetails()];
		find("z");

		expect(
			{
				all,
				one,
				summary,
				folded,
				capped: counter(),
			},
		).toStrictEqual(
			{
				all: "1 of 3",
				one: "1 of 1",
				summary: ["1 of 2", []],
				folded: ["2 of 2", ["outer", "inner"]],
				capped: "1 of 10,000+",
			},
		);
	});
});
