// @vitest-environment jsdom

import {cleanup, render, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {InlineDiff} from "../src/components/tool-renderers/inline-diff";
import {EditRenderer} from "../src/components/tool-renderers/edit-renderer";
import {NotebookEditRenderer} from "../src/components/tool-renderers/notebook-edit-renderer";
import {WriteRenderer} from "../src/components/tool-renderers/write-renderer";
import type {ClientToolCall} from "../src/components/tool-renderers/types";
import {OA, SA, WA} from "../src/components/changes/diffs-config";
import {TOKEN_FONT_CSS} from "../src/lib/code-tile";
import type {PatchHunk} from "../src/lib/diff-utils";
import type {ToolResultMeta} from "../src/lib/tool-labels";

class FakeResizeObserver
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

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

function toolCall(name: string, input: Record<string, unknown>, patch?: PatchHunk[]): ClientToolCall
{
	return {
		id: "tool-call-64",
		name,
		input,
		param: "",
		result: "ok",
		sourceUuid: "source-64",
		...(patch === undefined
			? {}
			:
				{
					resultMeta:
					{
						patch,
					},
				}),
	};
}

function shadowRoots(container: HTMLElement): ShadowRoot[]
{
	return [...container.querySelectorAll("diffs-container")].map((host) =>
	{
		if (!host.shadowRoot) throw new Error("diffs-container has no shadow root yet");
		return host.shadowRoot;
	});
}

interface InlineDiffMarkup
{
	rows: string[];
	numbers: string[];
	pre: Record<string, string | boolean | null>;
	hasLibraryHeader: boolean;
}

function inlineDiffMarkup(root: ShadowRoot): InlineDiffMarkup
{
	const pre = root.querySelector("pre[data-diff]");
	if (!pre) throw new Error("no rendered <pre> yet");
	return {
		rows: [...root.querySelectorAll("[data-content] > *")].map((row) =>
			row.hasAttribute("data-separator")
				? "separator"
				: `${row.getAttribute("data-line-type")}:${row.textContent}`,
		),
		numbers: [...root.querySelectorAll("[data-gutter] [data-line-number-content]")].map((cell) => cell.textContent),
		pre:
		{
			diffType: pre.getAttribute("data-diff-type"),
			overflow: pre.getAttribute("data-overflow"),
			indicators: pre.getAttribute("data-indicators"),
			disableLineNumbers: pre.hasAttribute("data-disable-line-numbers"),
		},
		hasLibraryHeader: root.querySelector("[data-diffs-header]") !== null,
	};
}

/** Upstream `my`'s two boxes: `X`'s mask classes on a 200px clamp, then its own class, which leaves only the bottom fade. */
const TOO_LARGE_SIDE_CLASS =
	"max-h-[200px] overflow-y-auto scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0 scroll-fade-hide-top";

interface PureSideMarkup
{
	lines: string[];
	diff: boolean;
	sign: string | null;
	excerpt: boolean;
	tint: string | undefined;
	base: string;
	gapStyle: string | undefined;
	wrapper: boolean;
	minHeight: string | undefined;
	rails: string;
}

/** Upstream's live pure-side sheet before the tint (2026-11-22): `Fx`, the token font rules, then the bidi rule. */
const PURE_SIDE_BASE_CSS =
	'[data-file] { letter-spacing: calc(round(up, 1ch, 1px / 64) - 1ch); font-feature-settings: "liga", "clig", "calt"; } [data-line] { min-height: 1lh; } [data-code] { padding-bottom: var(--diffs-gap-block, var(--diffs-gap-fallback)); overflow: clip; } ' +
	TOKEN_FONT_CSS +
	"[data-line] { unicode-bidi: var(--epitaxy-file-line-bidi, revert); }";

const RAIL_VARS =
	":host{--diff-rail-added:light-dark(color-mix(in lab,var(--diffs-addition-base) 86%,black),color-mix(in lab,var(--diffs-addition-base) 80%,var(--diffs-bg)));--diff-rail-removed:light-dark(color-mix(in lab,var(--diffs-deletion-base) 90%,black),color-mix(in lab,var(--diffs-deletion-base) 76%,white))}";
const RAIL_BOX = 'content:"";position:absolute;left:0;width:6px;top:0;bottom:0;pointer-events:none';
const RAIL_FORCED_COLORS =
	"@media (forced-colors:active){[data-column-number]::after{forced-color-adjust:none;--diff-rail-added:CanvasText;--diff-rail-removed:CanvasText}}";

/** Upstream ca9e46d28 `te` (via `N()`), the sheet that ends `Vd`: every line's tokens clamped to a contrast-safe oklch lightness. */
const TOKEN_CLAMP =
	"@supports (color:light-dark(oklch(from red min(l,0.5) calc(c*min(l,0.5)/max(l,.001)) h / max(alpha,.85)),oklch(from red max(l,0.5) calc(c*(1 - max(l,0.5))/max(1 - l,.001)) h / max(alpha,.85)))){" +
	"[data-line]{--diff-token-most-l:0.5;--diff-token-least-l:0.75}" +
	"[data-line] span{color:light-dark(oklch(from var(--diffs-token-light,var(--diffs-light)) min(l,var(--diff-token-most-l)) calc(c*min(l,var(--diff-token-most-l))/max(l,.001)) h / max(alpha,.85)),oklch(from var(--diffs-token-dark,var(--diffs-dark)) max(l,var(--diff-token-least-l)) calc(c*(1 - max(l,var(--diff-token-least-l)))/max(1 - l,.001)) h / max(alpha,.85)))}}";

/** Upstream's `ES` pure-side view: a `File` (no `data-diff`) tinted one side, its sign drawn before each number. */
function pureSideMarkup(container: HTMLElement): PureSideMarkup
{
	const [root] = shadowRoots(container);
	const pre = root?.querySelector("pre[data-file]");
	if (!root || !pre?.querySelector("[data-line]")) throw new Error("no rendered file yet");
	const css = [...root.querySelectorAll("style")].map((style) => style.textContent).join("");
	const unsafe = (root.querySelector("style[data-unsafe-css]")?.textContent ?? "").replace(
		/^[^]*?@layer unsafe\s*\{\s*/,
		"",
	);
	return {
		lines: [...root.querySelectorAll("[data-content] > [data-line]")].map((line) => line.textContent),
		diff: pre.hasAttribute("data-diff"),
		sign: /\[data-line-number-content\]::before\{content:"([^"]*)"/.exec(css)?.[1] ?? null,
		excerpt: css.includes("[data-line-number-content]{visibility:hidden;}"),
		tint: container.querySelector<HTMLElement>("[data-pure-side]")?.style.background,
		base: unsafe.slice(0, unsafe.indexOf("[data-line]{background:")),
		gapStyle: container.querySelector<HTMLElement>("diffs-container")?.style.getPropertyValue("--diffs-gap-style"),
		// Upstream's live 2026-11-21 DOM: the diffs-container sits directly in the code card.
		wrapper: container.querySelector("[data-cds=FileDiff]") !== null,
		minHeight: container.querySelector<HTMLElement>("diffs-container")?.style.minHeight,
		rails: unsafe.slice(unsafe.indexOf(":host{--diff-rail-added")).replace(/\s*\}\s*$/, ""),
	};
}

describe("inline Edit/Write diffs render with @pierre/diffs", () =>
{
	// Upstream _a keeps --diffs-line-height: var(--cds-leading-code) unless a caller passes metrics.lineHeight (ca7ba268c za).
	it("reads the code tokens on the host rather than a fixed 12/17", async () =>
	{
		const hostVars = (container: HTMLElement) =>
			[...container.querySelectorAll<HTMLElement>("[data-cds=FileDiff]")].map((host) => (
			{
				size: host.style.getPropertyValue("--diffs-font-size"),
				leading: host.style.getPropertyValue("--diffs-line-height"),
			}));
		const {container} = render(
			<InlineDiff filePath="/test/alice.ts" oldStr="const alice = 1;" newStr="const alice = 2;" />,
		);
		const tokens =
		{
			size: "var(--code-size, var(--upstream-text-code))",
			leading: "var(--code-leading, var(--upstream-leading-code))",
		};
		await waitFor(() =>
		{
			expect(hostVars(container)).toStrictEqual([tokens]);
		});
	});

	it("injects upstream's za() list led by Sa (header disabled) and paints the transcript's surface-1 background", async () =>
	{
		const {container} = render(
			<InlineDiff filePath="/test/alice.ts" oldStr="const alice = 1;" newStr="const alice = 2;" />,
		);
		await waitFor(() =>
		{
			const [root] = shadowRoots(container);
			const text = [...(root?.querySelectorAll("style") ?? [])].map((style) => style.textContent).join("");
			const layer = text.slice(text.indexOf("@layer unsafe"));
			const host = container.querySelector<HTMLElement>("[data-cds=FileDiff]");
			expect(
				{
					leadsWithSa: layer.replace(/^@layer unsafe\s*\{\s*/, "").startsWith(SA + WA),
					oa: layer.includes(OA),
					bg: host?.style.getPropertyValue("--cds-filediff-bg"),
				},
			).toStrictEqual(
				{
					leadsWithSa: true,
					oa: true,
					bg: "var(--cds-surface-1)",
				},
			);
		});
	});

	// Upstream c81f2e888 transcript FileDiff: ne() = Q(true, false), merged into style + onPostRender.
	it("adopts upstream's rails sheet and marks change runs, never with data-add-button", async () =>
	{
		const {container} = render(
			<InlineDiff
				filePath="/test/alice.ts"
				oldStr={"const alice = 1;\nconst bob = 1;\nconst carol = 1;"}
				newStr={"const alice = 2;\nconst bob = 1;\nconst carol = 2;"}
			/>,
		);
		await waitFor(() =>
		{
			const host = container.querySelector("diffs-container");
			const [root] = shadowRoots(container);
			if (!root) throw new Error("no shadow root");
			const wrapper = container.querySelector<HTMLElement>("[data-cds=FileDiff]");
			expect(
				{
					rails: root.adoptedStyleSheets.some((sheet) =>
						[...sheet.cssRules].some((rule) => rule.cssText.includes("--diff-rail-added")),
					),
					clamp: root.adoptedStyleSheets.some((sheet) =>
						[...sheet.cssRules].some((rule) => rule.cssText.includes("--diff-word-most-l")),
					),
					emphasis: wrapper?.style.getPropertyValue("--diffs-bg-deletion-emphasis-override"),
					marks: [...root.querySelectorAll("[data-gutter] > [data-line-type]")].map((row) =>
						[
							row.getAttribute("data-line-type"),
							row.hasAttribute("data-rail-start") ? "start" : "",
							row.hasAttribute("data-rail-end") ? "end" : "",
						]
							.filter(Boolean)
							.join(":"),
					),
					addButton: host?.hasAttribute("data-add-button"),
					word: wrapper?.style.getPropertyValue("--diff-word-removed"),
				},
			).toStrictEqual(
				{
					rails: true,
					clamp: true,
					emphasis:
						"light-dark(rgb(from var(--cds-text-git-removed) r g b / 0.14),rgb(from var(--cds-text-git-removed) r g b / 0.2))",
					marks: [
						"change-deletion:start",
						"change-addition:end",
						"context",
						"change-deletion:start",
						"change-addition:end",
					],
					addButton: false,
					word: '"removed"',
				},
			);
		});
	});

	it("renders an Edit as a unified, wrapped diff with no file header", async () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={toolCall(
					"Edit",
					{
						file_path: "/test/alice.ts",
						old_string: "const alice = 100;\nconst bob = 1;",
						new_string: "const alice = 200;\nconst bob = 1;",
					},
				)}
			/>,
		);

		await waitFor(() =>
		{
			expect(shadowRoots(container).map(inlineDiffMarkup)).toStrictEqual([
				{
					rows: [
						"change-deletion:const alice = 100;",
						"change-addition:const alice = 200;",
						"context:const bob = 1;",
					],
					numbers: ["1", "1", "2"],
					pre:
					{
						diffType: "single",
						overflow: "wrap",
						indicators: "classic",
						disableLineNumbers: true,
					},
					hasLibraryHeader: false,
				},
			]);
		});
		expect(container.querySelector(".diff-tailwindcss-wrapper")).toBe(null);
	});

	it("numbers an Edit's diff from its result's real hunks", async () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={toolCall(
					"Edit",
					{
						file_path: "/test/alice.ts",
						old_string: "const alice = 100;",
						new_string: "const alice = 200;",
					},
					[
						{
							oldStart: 26,
							oldLines: 2,
							newStart: 26,
							newLines: 2,
							lines: ["-const alice = 100;", "+const alice = 200;", " const bob = 1;"],
						},
					],
				)}
			/>,
		);

		await waitFor(() =>
		{
			expect(shadowRoots(container).map(inlineDiffMarkup)).toStrictEqual([
				{
					rows: [
						"change-deletion:const alice = 100;",
						"change-addition:const alice = 200;",
						"context:const bob = 1;",
					],
					numbers: ["26", "26", "27"],
					pre:
					{
						diffType: "single",
						overflow: "wrap",
						indicators: "classic",
						disableLineNumbers: false,
					},
					hasLibraryHeader: false,
				},
			]);
		});
		// Upstream reserves rows × the 19px code leading, so the row keeps its height while pierre draws.
		// The code tile is the one ringed box: the diff in it reserves its height and paints the tile's ground.
		expect(
			{
				reserved: [...container.querySelectorAll<HTMLElement>(".epitaxy-diff > .text-code")].map(
					(wrapper) => wrapper.style.minHeight,
				),
				rings: container.querySelectorAll(".epitaxy-diff").length,
				ground: container
					.querySelector<HTMLElement>("[data-cds=FileDiff]")
					?.style.getPropertyValue("--cds-filediff-bg")
					.startsWith("light-dark("),
			},
		).toStrictEqual(
			{
				reserved: ["57px"],
				rings: 1,
				ground: true,
			},
		);
	});

	it("draws every hunk of a two-hunk patch with a separator between them", async () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={toolCall(
					"Edit",
					{
						file_path: "/test/alice.ts",
						old_string: "x",
						new_string: "y",
						replace_all: true,
					},
					[
						{
							oldStart: 3,
							oldLines: 1,
							newStart: 3,
							newLines: 1,
							lines: ["-x", "+y"],
						},
						{
							oldStart: 40,
							oldLines: 2,
							newStart: 40,
							newLines: 2,
							lines: [" a", "-x", "+y", "\\ No newline at end of file"],
						},
					],
				)}
			/>,
		);

		await waitFor(() =>
		{
			const [markup] = shadowRoots(container).map(inlineDiffMarkup);
			expect(
				{
					rows: markup?.rows,
					numbers: markup?.numbers,
				},
			).toStrictEqual(
				{
					rows: [
						"change-deletion:x",
						"change-addition:y",
						"separator",
						"context:a",
						"change-deletion:x",
						"change-addition:y",
					],
					numbers: ["3", "3", "40", "41", "41"],
				},
			);
		});
	});

	it("renders a MultiEdit as one unnumbered diff, its edits joined by a … row", async () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={toolCall(
					"MultiEdit",
					{
						file_path: "/test/alice.ts",
						edits: [
							{
								old_string: "a",
								new_string: "b",
							},
							{
								old_string: "c",
								new_string: "d",
							},
						],
					},
				)}
			/>,
		);

		await waitFor(() =>
		{
			expect(shadowRoots(container).map((root) => inlineDiffMarkup(root))).toStrictEqual([
				{
					rows: [
						"change-deletion:a",
						"change-addition:b",
						"context:…",
						"change-deletion:c",
						"change-addition:d",
					],
					numbers: ["1", "1", "2", "3", "3"],
					pre:
					{
						diffType: "single",
						overflow: "wrap",
						indicators: "classic",
						disableLineNumbers: true,
					},
					hasLibraryHeader: false,
				},
			]);
		});
	});

	it("renders a MultiEdit with a matching patch as one diff numbered from the patch", async () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={toolCall(
					"MultiEdit",
					{
						file_path: "/test/alice.ts",
						edits: [
							{
								old_string: "a",
								new_string: "b",
							},
							{
								old_string: "c",
								new_string: "d",
							},
						],
					},
					[
						{
							oldStart: 12,
							oldLines: 3,
							newStart: 12,
							newLines: 3,
							lines: ["-a", "+b", " x", "-c", "+d"],
						},
					],
				)}
			/>,
		);

		await waitFor(() =>
		{
			expect(shadowRoots(container).map((root) => inlineDiffMarkup(root).numbers)).toStrictEqual([
				["12", "12", "13", "14", "14"],
			]);
		});
	});

	it("renders a Write update with a matching patch as the real diff against the old file", async () =>
	{
		const {container} = render(
			<WriteRenderer
				toolCall={toolCall(
					"Write",
					{
						file_path: "/test/alice.ts",
						content: "new\n",
					},
					[
						{
							oldStart: 1,
							oldLines: 1,
							newStart: 1,
							newLines: 1,
							lines: ["-old", "+new"],
						},
					],
				)}
			/>,
		);

		await waitFor(() =>
		{
			expect(shadowRoots(container).map(inlineDiffMarkup)).toStrictEqual([
				{
					rows: ["change-deletion:old", "change-addition:new"],
					numbers: ["1", "1"],
					pre:
					{
						diffType: "single",
						overflow: "wrap",
						indicators: "classic",
						disableLineNumbers: false,
					},
					hasLibraryHeader: false,
				},
			]);
		});
	});

	it("renders a new file's Write as upstream's pure-additions file view, numbers shown", async () =>
	{
		const {container} = render(
			<WriteRenderer
				toolCall={toolCall(
					"Write",
					{
						file_path: "/test/alice.ts",
						content: "a\nb",
					},
				)}
			/>,
		);

		await waitFor(() =>
		{
			expect(pureSideMarkup(container)).toStrictEqual(
				{
					lines: ["a", "b"],
					diff: false,
					sign: "+ ",
					excerpt: false,
					tint: undefined,
					base: PURE_SIDE_BASE_CSS,
					gapStyle: "",
					wrapper: false,
					minHeight: "38px",
					// Upstream cb6930dae Vd("additions"), appended after the sign rule.
					rails: [
						RAIL_VARS,
						'[data-line-number-content]::before{content:"+ " / "added";opacity:var(--diff-sign-opacity,0)}',
						"@media (forced-colors:active),(prefers-contrast:more){[data-line-number-content]::before{opacity:1}}",
						":is([data-line],[data-column-number]){background:light-dark(color-mix(in lab,var(--diffs-bg) 88%,var(--diffs-addition-base)),color-mix(in lab,var(--diffs-bg) 85%,var(--diffs-addition-base)))}",
						"[data-column-number]{border-color:transparent;color:var(--cds-text-secondary)}",
						`[data-column-number]::after{${RAIL_BOX};background:var(--diff-rail-added)}`,
						RAIL_FORCED_COLORS,
						TOKEN_CLAMP,
					].join(""),
				},
			);
		});
		expect(container.querySelector(".diff-tailwindcss-wrapper")).toBe(null);
	});

	it("renders an Edit that only deletes as a pure-deletions excerpt with its numbers hidden", async () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={toolCall(
					"Edit",
					{
						file_path: "/test/alice.ts",
						old_string: "x\n",
						new_string: "",
					},
				)}
			/>,
		);

		await waitFor(() =>
		{
			expect(pureSideMarkup(container)).toStrictEqual(
				{
					lines: ["x"],
					diff: false,
					sign: "− ",
					excerpt: true,
					tint: undefined,
					base: PURE_SIDE_BASE_CSS,
					gapStyle: "",
					wrapper: false,
					minHeight: "19px",
					// Upstream cb6930dae Vd("deletions"): U+2212, the 90%/82% mix and the striped rail.
					rails: [
						RAIL_VARS,
						'[data-line-number-content]::before{content:"\u2212 " / "removed";opacity:var(--diff-sign-opacity,0)}',
						"@media (forced-colors:active),(prefers-contrast:more){[data-line-number-content]::before{opacity:1}}",
						":is([data-line],[data-column-number]){background:light-dark(color-mix(in lab,var(--diffs-bg) 90%,var(--diffs-deletion-base)),color-mix(in lab,var(--diffs-bg) 82%,var(--diffs-deletion-base)))}",
						"[data-column-number]{border-color:transparent;color:var(--cds-text-secondary)}",
						`[data-column-number]::after{${RAIL_BOX};background:linear-gradient(135deg,var(--diff-rail-removed) 25%,transparent 25% 50%,var(--diff-rail-removed) 50% 75%,transparent 75%) 0 0/calc(var(--diffs-line-height,20px) / 4) calc(var(--diffs-line-height,20px) / 4)}`,
						RAIL_FORCED_COLORS,
						TOKEN_CLAMP,
					].join(""),
				},
			);
		});
	});

	// Upstream c254f7f8c `b` and `y`: a notebook cell's sides and language, never a sidecar patch.
	it("renders a NotebookEdit as its cell's unnumbered diff or lone side, in the cell's language", async () =>
	{
		const highlighted = (container: HTMLElement) =>
			shadowRoots(container).flatMap((root) =>
				[...root.querySelectorAll("[data-content] > [data-line]")].map((line) => line.innerHTML),
			);
		const notebookEdit = (input: Record<string, string>, resultMeta?: ToolResultMeta) =>
			render(
				<NotebookEditRenderer
					toolCall={
					{
						...toolCall(
							"NotebookEdit",
							{
								notebook_path: "/test/alice.ipynb",
								...input,
							},
						),
						resultMeta,
					}}
				/>,
			).container;
		const oldCell: ToolResultMeta =
		{
			notebookOldSource: "x = 1",
			notebookLanguage: "python",
		};

		const replace = notebookEdit(
			{
				new_source: "x = 2",
			},
			oldCell,
		);
		const insert = notebookEdit(
			{
				new_source: "x = 2",
				edit_mode: "insert",
			},
			{
				notebookLanguage: "python",
			},
		);
		const remove = notebookEdit(
			{
				new_source: "ignored",
				edit_mode: "delete",
			},
			oldCell,
		);
		await waitFor(() =>
		{
			const side = (container: HTMLElement) =>
			{
				const {lines, sign, excerpt} = pureSideMarkup(container);
				return {
					lines,
					sign,
					excerpt,
				};
			};
			expect(
				{
					replace: shadowRoots(replace).map(inlineDiffMarkup),
					insert: side(insert),
					remove: side(remove),
				},
			).toStrictEqual(
				{
					replace: [
						{
							rows: ["change-deletion:x = 1", "change-addition:x = 2"],
							numbers: ["1", "1"],
							pre:
							{
								diffType: "single",
								overflow: "wrap",
								indicators: "classic",
								disableLineNumbers: true,
							},
							hasLibraryHeader: false,
						},
					],
					insert:
					{
						lines: ["x = 2"],
						sign: "+ ",
						excerpt: true,
					},
					remove:
					{
						lines: ["x = 1"],
						sign: "− ",
						excerpt: true,
					},
				},
			);
		});
		cleanup();

		// `# *x*` is a comment in Python and R, a heading in markdown and plain text in an unknown language;
		// `function` is a keyword in R but not in Python.
		const source = "# *x*\nfunction";
		const cells =
		{
			fallback: notebookEdit(
				{
					new_source: source,
				},
			),
			r: notebookEdit(
				{
					new_source: source,
				},
				{
					notebookLanguage: "R",
				},
			),
			unknown: notebookEdit(
				{
					new_source: source,
				},
				{
					notebookLanguage: "alice-lang",
				},
			),
			markdown: notebookEdit(
				{
					new_source: source,
					cell_type: "markdown",
				},
				{
					notebookLanguage: "python",
				},
			),
		};
		const asFile = (extension: string) =>
			render(<InlineDiff filePath={`/test/alice.${extension}`} oldStr="" newStr={source} />).container;
		const files =
		{
			fallback: asFile("py"),
			r: asFile("r"),
			unknown: asFile("txt"),
			markdown: asFile("md"),
		};
		await waitFor(() =>
		{
			const drawn = Object.fromEntries(
				Object.entries(files).map(([language, container]) => [language, highlighted(container)]),
			);
			// Every language draws the cell its own way, so equal markup means the same language.
			expect(new Set(Object.values(drawn).map((lines) => lines.join("\n"))).size).toBe(4);
			expect(
				Object.fromEntries(
					Object.entries(cells).map(([language, container]) => [language, highlighted(container)]),
				),
			).toStrictEqual(drawn);
		});
		cleanup();

		const diffOf = (language: string, input: Record<string, string> = {}) =>
			notebookEdit(
				{
					new_source: source,
					...input,
				},
				{
					notebookOldSource: "# *y*",
					notebookLanguage: language,
				},
			);
		const diffs = [
			diffOf("R"),
			diffOf(
				"python",
				{
					cell_type: "markdown",
				},
			),
		];
		const fileDiffs = ["r", "md"].map(
			(extension) =>
				render(<InlineDiff filePath={`/test/alice.${extension}`} oldStr="# *y*" newStr={source} />).container,
		);
		await waitFor(() =>
		{
			const drawn = fileDiffs.map(highlighted);
			expect(new Set(drawn.map((lines) => lines.join("\n"))).size).toBe(2);
			expect(diffs.map(highlighted)).toStrictEqual(drawn);
		});
	});

	it("shows an Edit past upstream's diff limit as a note, then its removed and added text in the tile's only scrollers", async () =>
	{
		const lines = (prefix: string) =>
			Array.from(
				{
					length: 1100,
				},
				(_, index) => `${prefix} ${index}`,
			);
		const {container} = render(
			<EditRenderer
				toolCall={toolCall(
					"Edit",
					{
						file_path: "/test/alice.txt",
						old_string: lines("old").join("\n"),
						new_string: lines("new").join("\n"),
					},
				)}
			/>,
		);

		await waitFor(() =>
		{
			const note = container.querySelector("p[data-find-omitted]");
			if (!note?.parentElement) throw new Error("no note yet");
			const tile = note.parentElement;
			const regions = [...container.querySelectorAll<HTMLElement>("[role=group]")];
			expect(
				{
					tile:
					{
						className: tile.className,
						role: tile.getAttribute("role"),
						tabIndex: tile.getAttribute("tabindex"),
						children: [...tile.children].map((child) => child.getAttribute("aria-label") ?? child.tagName),
					},
					fadeStrips: container.querySelectorAll(".scroll-fade-strip-bottom").length,
					note:
					{
						className: note.className,
						text: note.textContent,
					},
					regions: regions.map((region) =>
					{
						const {lines: drawn, diff, sign, excerpt, minHeight} = pureSideMarkup(region);
						return {
							role: region.getAttribute("role"),
							label: region.getAttribute("aria-label"),
							tabIndex: region.tabIndex,
							className: region.className,
							maskImage: region.style.maskImage,
							drawn,
							diff,
							sign,
							excerpt,
							minHeight,
						};
					}),
					diffs: shadowRoots(container).filter((root) => root.querySelector("pre[data-diff]")).length,
				},
			).toStrictEqual(
				{
					tile:
					{
						className: "epitaxy-diff epitaxy-code-card rounded-lg overflow-clip",
						role: null,
						tabIndex: null,
						children: ["P", "Removed text", "Added text"],
					},
					fadeStrips: 0,
					note:
					{
						className: "px-md py-xs font-sans text-caption text-secondary",
						text: "Too many changes to show as a diff. Showing the removed and added text separately.",
					},
					regions: [
						{
							role: "group",
							label: "Removed text",
							tabIndex: 0,
							className: TOO_LARGE_SIDE_CLASS,
							maskImage: "if(style(--scroll-fade-y-active: 0): none; else: revert-layer)",
							drawn: lines("old"),
							diff: false,
							sign: "− ",
							excerpt: false,
							minHeight: "400px",
						},
						{
							role: "group",
							label: "Added text",
							tabIndex: 0,
							className: TOO_LARGE_SIDE_CLASS,
							maskImage: "if(style(--scroll-fade-y-active: 0): none; else: revert-layer)",
							drawn: lines("new"),
							diff: false,
							sign: "+ ",
							excerpt: false,
							minHeight: "400px",
						},
					],
					diffs: 0,
				},
			);
		});
	});
});
