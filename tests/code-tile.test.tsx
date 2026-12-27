// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {cleanup, render, screen, waitFor} from "@testing-library/react";
import {createElement, use, useLayoutEffect, useRef} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {CodeTile, CommandCodeTile, CommandFrame, FenceTile} from "../src/components/code-tile";
import {CODE_TILE_CSS, commandNeedsFrame, FENCE_TILE_CSS, normalizeTileCode} from "../src/lib/code-tile";
import {collectFindRanges} from "../src/lib/find-in-page/match";
import {tileLanguage} from "../src/lib/code-tile-language";
import {DEFAULT_CODE_THEMES} from "../src/lib/code-themes";
import {customProperties, DEFAULT_CODE_THEME_VARS} from "./helpers/code-theme-vars";

/**
 * Props each pierre `File` received, newest last. The stub draws pierre's registered `diffs-container`, whose shadow
 * root mounts empty; unless `highlighting`, it then fills the shadow root and reports `onPostRender`, as pierre does
 * once highlighted. It can also suspend.
 */
const recorded = vi.hoisted(() => (
{
	file: [] as Record<string, unknown>[],
	suspend: false,
	highlighting: false,
	never: new Promise<never>(() => {}),
}));

vi.mock("@pierre/diffs/react", async (importOriginal) =>
{
	const actual = await importOriginal<typeof import("@pierre/diffs/react")>();
	return {
		...actual,
		File: (props: Record<string, unknown>) =>
		{
			if (recorded.suspend) use(recorded.never);
			recorded.file.push(props);
			const ref = useRef<HTMLElement>(null);
			useLayoutEffect(() =>
			{
				const node = ref.current;
				if (recorded.highlighting || node?.shadowRoot == null) return;
				const file = props["file"] as
				{
					contents: string;
				};
				const options = props["options"] as
				{
					onPostRender?: (node: HTMLElement, instance: unknown, phase: string) => void;
				};
				node.shadowRoot.textContent = file.contents;
				options.onPostRender?.(node, undefined, "mount");
			}, [props]);
			return createElement(
				"diffs-container",
				{
					ref,
					"data-testid": "file",
				},
			);
		},
	};
});

const ROOT_CLASS = "epitaxy-diff epitaxy-code-card rounded-lg flex overflow-clip px-md py-xs text-code";
const GLOBALS_CSS = resolve(__dirname, "..", "src", "styles", "globals.css");

afterEach(() =>
{
	cleanup();
	document.documentElement.removeAttribute("dir");
	recorded.file.length = 0;
	recorded.suspend = false;
	recorded.highlighting = false;
});

/** The tile root, once the lazily loaded pierre `File` has replaced the held text. */
async function tileRoot(): Promise<HTMLElement>
{
	const file = await screen.findByTestId("file");
	const root = file.closest<HTMLElement>(".epitaxy-code-card");
	if (root === null) throw new Error("no tile root");
	return root;
}

describe("normalizeTileCode (upstream c5071af19 `J`)", () =>
{
	it("drops one trailing newline and shows a lone carriage return as ␍", () =>
	{
		expect([
			normalizeTileCode("ls\n"),
			normalizeTileCode("a\r\n"),
			normalizeTileCode("a\rb"),
			normalizeTileCode("a\n\n"),
		]).toStrictEqual(["ls", "a", "a␍b", "a\n"]);
	});
});

describe("tileLanguage (upstream c476e9be4 `D`)", () =>
{
	it("trims, lowercases, maps aliases and falls back to text", () =>
	{
		expect([
			tileLanguage(" Bash "),
			tileLanguage("pwsh"),
			tileLanguage(""),
			tileLanguage("ansi"),
			tileLanguage("not-a-language"),
		]).toStrictEqual(["bash", "powershell", "text", "ansi", "text"]);
	});
});

describe("CODE_TILE_CSS (upstream `Qc`)", () =>
{
	it("turns ligatures on, snaps letter-spacing to 1/64px and carries the token weight skip rules", () =>
	{
		expect(
			{
				ligatures: CODE_TILE_CSS.includes('font-feature-settings: "liga", "clig", "calt";'),
				snap: CODE_TILE_CSS.includes("letter-spacing: calc(round(up, 1ch, 1px / 64) - 1ch);"),
				leading: CODE_TILE_CSS.includes(
					"--diffs-line-height: var(--code-leading, var(--upstream-leading-code));",
				),
				mono: CODE_TILE_CSS.includes("--diffs-font-family: var(--font-mono);"),
				weight: CODE_TILE_CSS.includes(
					'[data-line] span[style*="-font-weight"]{font-weight:var(--code-font-skip-dark,var(--diffs-token-dark-font-weight,inherit)) var(--code-font-skip-light,var(--diffs-token-light-font-weight,inherit))}',
				),
				noFontStyle: CODE_TILE_CSS.includes("-font-style"),
				noHover: CODE_TILE_CSS.includes("[data-line]:hover"),
				bidiLast: CODE_TILE_CSS.endsWith(
					'span[style*="-font-weight"]{font-variation-settings:var(--code-font-skip-dark,var(--code-font-dark-axes,inherit)) var(--code-font-skip-light,var(--code-font-light-axes,inherit))}[data-line] { unicode-bidi: var(--epitaxy-file-line-bidi, revert); }',
				),
			},
		).toStrictEqual(
			{
				ligatures: true,
				snap: true,
				leading: true,
				mono: true,
				weight: true,
				noFontStyle: false,
				noHover: false,
				bidiLast: true,
			},
		);
	});

	it("has globals.css pick the token weight per mode on every diffs-container, as upstream's [data-mode] rules do", () =>
	{
		const css = readFileSync(GLOBALS_CSS, "utf8");
		expect(
			{
				dark: /\.dark diffs-container\s*\{\s*--code-font-skip-light: ;\s*--code-font-skip-dark: initial;\s*\}/.test(
					css,
				),
				light: /:root:not\(\.dark\) diffs-container\s*\{\s*--code-font-skip-dark: ;\s*--code-font-skip-light: initial;\s*\}/.test(
					css,
				),
			},
		).toStrictEqual(
			{
				dark: true,
				light: true,
			},
		);
	});
});

/** The tile root's inline background and every custom property it sets. */
function rootStyle(root: HTMLElement): Record<string, string>
{
	return {
		background: root.style.background,
		...customProperties(root),
	};
}

describe("CommandCodeTile (upstream `tl` > `el`)", () =>
{
	it("carries upstream's code-theme vars and wraps the background in --code-fence-bg", async () =>
	{
		render(<CommandCodeTile command="ls" />);
		const root = await tileRoot();
		await waitFor(() =>
		{
			expect(root.style.getPropertyValue("--code-theme-light-bg")).toBe("#ffffff");
		});
		expect(rootStyle(root)).toStrictEqual(
			{
				background: "var(--code-fence-bg, light-dark(#ffffff, #191919))",
				...DEFAULT_CODE_THEME_VARS,
			},
		);
	});

	it("draws the prompt gutter, the File column and passes upstream's File props", async () =>
	{
		render(<CommandCodeTile command={"git status\n"} />);
		const root = await tileRoot();
		expect(
			{
				className: root.className,
				dir: root.getAttribute("dir"),
				childCount: root.children.length,
				gutter: root.children[0]?.outerHTML,
				column: root.children[1]?.className,
				file: recorded.file.at(-1),
			},
		).toStrictEqual(
			{
				className: ROOT_CLASS,
				dir: "ltr",
				childCount: 2,
				gutter: '<span aria-hidden="true" data-find-omitted="" class="select-none text-secondary">$&nbsp;</span>',
				column: "min-w-0 flex-1",
				file:
				{
					file:
					{
						name: "cmd",
						contents: "git status",
						lang: "bash",
						cacheKey: "bashtool:bash:git status\n",
					},
					options:
					{
						theme: DEFAULT_CODE_THEMES,
						themeType: "light",
						disableFileHeader: true,
						disableLineNumbers: true,
						overflow: "wrap",
						unsafeCSS: CODE_TILE_CSS,
						onPostRender: expect.any(Function),
					},
					disableWorkerPool: true,
				},
			},
		);
	});

	it("gives the fence look its own CSS and cache key, on the code theme's background", async () =>
	{
		render(<FenceTile code={"ls\n"} lang="bash" />);
		const file = await screen.findByTestId("file");
		expect(
			{
				background: file
					.closest<HTMLElement>(".epitaxy-fence")
					?.style.background.startsWith("var(--code-fence-bg, "),
				file: recorded.file.at(-1),
			},
		).toStrictEqual(
			{
				background: true,
				file:
				{
					file:
					{
						name: "cmd",
						contents: "ls",
						lang: "bash",
						cacheKey: "bashrun:bash:ls\n",
					},
					options:
					{
						theme: DEFAULT_CODE_THEMES,
						themeType: "light",
						disableFileHeader: true,
						disableLineNumbers: true,
						overflow: "wrap",
						unsafeCSS: FENCE_TILE_CSS,
						onPostRender: expect.any(Function),
					},
					disableWorkerPool: true,
				},
			},
		);
	});

	it("keeps the held text findable while File's shadow root is still empty, and drops it once File has rendered", async () =>
	{
		recorded.highlighting = true;
		const {container, rerender} = render(<CommandCodeTile command="git status" />);
		const file = await screen.findByTestId("file");
		const highlighting =
		{
			shadowEmpty: file.shadowRoot?.childNodes.length,
			found: collectFindRanges(container, "git status").map(
				(range) => range.startContainer.parentElement?.className,
			),
		};
		recorded.highlighting = false;
		rerender(<CommandCodeTile command="git status" />);
		expect(
			{
				highlighting,
				rendered: collectFindRanges(container, "git status").map(
					(range) => range.startContainer.parentNode === file.shadowRoot,
				),
			},
		).toStrictEqual(
			{
				highlighting:
				{
					shadowEmpty: 0,
					found: ["whitespace-pre-wrap break-words"],
				},
				rendered: [true],
			},
		);
	});

	it("uses the > gutter for PowerShell", async () =>
	{
		render(<CommandCodeTile command="Get-ChildItem" lang="powershell" />);
		const root = await tileRoot();
		expect(root.children[0]?.textContent).toBe("> ");
	});

	it("holds the plain normalized text in the File's place until pierre is ready", () =>
	{
		recorded.suspend = true;
		const {container} = render(<CommandCodeTile command={"a\rb\n"} />);
		const held = container.querySelector(".epitaxy-code-card > .min-w-0 > span");
		expect(
			{
				className: held?.className,
				text: held?.textContent,
			},
		).toStrictEqual(
			{
				className: "whitespace-pre-wrap break-words",
				text: "a␍b",
			},
		);
	});
});

describe("CodeTile (upstream `el`)", () =>
{
	it("puts an action after the code and drops dir=ltr for prose", async () =>
	{
		render(<CodeTile code="# Title" lang="markdown" prose action={<button type="button">c</button>} />);
		const root = await tileRoot();
		expect(
			{
				dir: root.getAttribute("dir"),
				children: [...root.children].map((child) => child.className),
				action: root.children[1]?.innerHTML,
			},
		).toStrictEqual(
			{
				dir: null,
				children: ["min-w-0 flex-1", "flex h-[1lh] shrink-0 items-center gap-1"],
				action: '<button type="button">c</button>',
			},
		);
	});

	it("wraps a prose File on a right-to-left page only, by whether its markdown holds right-to-left text (upstream c2479da9f `O`)", async () =>
	{
		const wrapper = async (pageDirection: string, code: string, lang: string, prose: boolean) =>
		{
			document.documentElement.dir = pageDirection;
			render(<CodeTile code={code} lang={lang} prose={prose} />);
			const column = (await tileRoot()).firstElementChild;
			const parent = screen.getByTestId("file").parentElement;
			const attributes =
				parent === column
					? null
					: Object.fromEntries([...(parent?.attributes ?? [])].map(({name, value}) => [name, value]));
			cleanup();
			return attributes;
		};
		expect(
			{
				hebrew: await wrapper("rtl", "# Title\n\u05E9\u05DC\u05D5\u05DD", "markdown", true),
				latin: await wrapper("rtl", "# Title", "markdown", true),
				bidiControl: await wrapper("rtl", "# Title\u200E", "markdown", true),
				byteOrderMark: await wrapper("rtl", "\uFEFF# Title", "markdown", true),
				hebrewNotMarkdown: await wrapper("rtl", "\u05E9\u05DC\u05D5\u05DD", "python", true),
				notProse: await wrapper("rtl", "\u05E9\u05DC\u05D5\u05DD", "markdown", false),
				leftToRightPage: await wrapper("ltr", "\u05E9\u05DC\u05D5\u05DD", "markdown", true),
			},
		).toStrictEqual(
			{
				hebrew:
				{
					style: "--epitaxy-file-line-bidi: plaintext;",
				},
				latin:
				{
					dir: "ltr",
				},
				bidiControl:
				{
					style: "--epitaxy-file-line-bidi: plaintext;",
				},
				byteOrderMark:
				{
					dir: "ltr",
				},
				hebrewNotMarkdown:
				{
					dir: "ltr",
				},
				notProse: null,
				leftToRightPage: null,
			},
		);
	});
});

describe("commandNeedsFrame (upstream `hv`)", () =>
{
	it("frames a command over 300 characters or over 10 lines", () =>
	{
		expect([
			commandNeedsFrame("x".repeat(300)),
			commandNeedsFrame("x".repeat(301)),
			commandNeedsFrame(Array(10).fill("a").join("\n")),
			commandNeedsFrame(Array(11).fill("a").join("\n")),
		]).toStrictEqual([false, true, false, true]);
	});
});

describe("CommandCodeTile codeFrame (upstream `gv` > `_v`)", () =>
{
	it("wraps the File in the 10.5-line Command scroll group and keeps the action after the code", async () =>
	{
		render(
			<CommandCodeTile
				command="ls"
				action={<button type="button">c</button>}
				codeFrame={(file) => <CommandFrame>{file}</CommandFrame>}
			/>,
		);
		const root = await tileRoot();
		const frame = root.children[1]?.firstElementChild;
		expect(
			{
				childCount: root.children.length,
				frame:
				{
					role: frame?.getAttribute("role"),
					label: frame?.getAttribute("aria-label"),
					tabIndex: frame?.getAttribute("tabindex"),
					className: frame?.className,
					holdsFile: frame?.querySelector("[data-testid=file]") !== null,
				},
				action: root.children[2]?.className,
				actionHtml: root.children[2]?.innerHTML,
			},
		).toStrictEqual(
			{
				childCount: 3,
				frame:
				{
					role: "group",
					label: "Command",
					tabIndex: "0",
					className: "max-h-[calc(var(--code-leading,var(--upstream-leading-code))*10.5)] overflow-y-auto",
					holdsFile: true,
				},
				action: "flex h-[1lh] shrink-0 items-center gap-1",
				actionHtml: '<button type="button">c</button>',
			},
		);
	});
});
