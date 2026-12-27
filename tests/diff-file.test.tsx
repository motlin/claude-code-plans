// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, renderHook, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {FileTypeIconSetContext} from "../src/components/file-type-icon-set-context";
import {DiffFile, DiffFileHeader} from "../src/components/changes/diff-file";
import type {FileSides} from "../src/components/changes/diff-file-lines";
import {DiffFileMenuItems} from "../src/components/changes/diff-file-menu";
import {diffFileMenuButtonShown, isSyntheticDiffRow} from "../src/components/changes/diff-file-menu-gate";
import {ToastProvider} from "../src/components/toast";
import {CA, EA, SA, WA} from "../src/components/changes/diffs-config";
import {DIFF_RAILS_CSS} from "../src/components/changes/diff-rails";
import {OCCURRENCE_HIGHLIGHT, useDiffOccurrenceHighlight} from "../src/components/changes/diff-occurrence-highlight";
import {DEFAULTS, SettingsContext} from "../src/components/settings-context";
import {preloadFileTypeIcons} from "../src/components/file-type-icons-loader";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {compileAll} from "./helpers/tailwind-design-system";

/** Counts `Menu` root renders: Base UI renders nothing for a closed root, so the DOM can't show the lazy mount. */
const menuRoots = vi.hoisted(() => (
{
	rendered: 0,
}));

vi.mock("../src/components/ui/menu", async (importOriginal) =>
{
	const actual = await importOriginal<typeof import("../src/components/ui/menu")>();
	return {
		...actual,
		Menu: (props: Parameters<typeof actual.Menu>[0]) =>
		{
			menuRoots.rendered++;
			return actual.Menu(props);
		},
	};
});

const PATCH = `diff --git a/src/greet.ts b/src/greet.ts
index 1111111..2222222 100644
--- a/src/greet.ts
+++ b/src/greet.ts
@@ -1,3 +1,5 @@
 export function greet(name: string) {
-  return "hi " + name;
+  const greeting = "hello";
+  return greeting + " " + name;
 }
+export const loud = (name: string) => greet(name).toUpperCase();
`;

function shadowRootOf(container: HTMLElement): ShadowRoot
{
	const host = container.querySelector("diffs-container");
	if (!host?.shadowRoot) throw new Error("diffs-container has no shadow root yet");
	return host.shadowRoot;
}

/** The cds FileDiff wrapper div that carries upstream's host style (ca7ba268c Va). */
function hostOf(container: HTMLElement): HTMLElement | null
{
	const parent = container.querySelector("diffs-container")?.parentElement;
	return parent instanceof HTMLElement && parent.getAttribute("data-cds") === "FileDiff" ? parent : null;
}

/** The injected `@layer unsafe` text inside the diff's shadow root. */
function unsafeLayer(container: HTMLElement): string
{
	const text = [...shadowRootOf(container).querySelectorAll("style")].map((style) => style.textContent).join("");
	const start = text.indexOf("@layer unsafe");
	return start === -1 ? "" : text.slice(start);
}

/** Whether the rails sheet (upstream ca9e46d28 `q`) is among the shadow root's adopted sheets. */
function hasRailsSheet(root: ShadowRoot): boolean
{
	return root.adoptedStyleSheets.some((sheet) =>
		[...sheet.cssRules].some((rule) => rule.cssText.includes("--diff-rail-added")),
	);
}

/** Whether the changed-rows token clamp sheet (upstream ca9e46d28 `ee`) is among the shadow root's adopted sheets. */
function hasTokenClampSheet(root: ShadowRoot): boolean
{
	return root.adoptedStyleSheets.some((sheet) =>
		[...sheet.cssRules].some((rule) => rule.cssText.includes("--diff-word-most-l")),
	);
}

/** Each gutter row as `type[:start][:end]`, from the run marks `markRailRuns` sets. */
function gutterRailMarks(root: ShadowRoot): string[]
{
	return [...root.querySelectorAll("[data-gutter] > [data-line-type]")].map((row) =>
		[
			row.getAttribute("data-line-type"),
			row.hasAttribute("data-rail-start") ? "start" : "",
			row.hasAttribute("data-rail-end") ? "end" : "",
		]
			.filter(Boolean)
			.join(":"),
	);
}

const PATCH_RAIL_MARKS = [
	"context",
	"change-addition:start",
	"change-deletion",
	"change-addition:end",
	"context",
	"change-addition:start:end",
];

/** Two hunks with function context; the second starts with a deletion (matched by deletionStart). */
const HEADED_PATCH = `--- a/src/a.ts
+++ b/src/a.ts
@@ -14,3 +14,3 @@ function foo() {
   a
-  b
+  B
   c
@@ -24,3 +24,3 @@ function second() {
-  b
+  B
   c
   d
`;

/** A session-edits style hunk: bare header, no context. */
const BARE_PATCH = `--- a/src/a.ts
+++ b/src/a.ts
@@ -14,3 +14,3 @@
   a
-  b
+  B
   c
`;

function hunkHeadingState(root: ShadowRoot)
{
	return {
		labels: [...root.querySelectorAll("[data-gutter] [data-unmodified-lines]")]
			.filter((label) => label.querySelector("[data-hunk-heading]"))
			.map((label) => (
			{
				count: label.querySelector("[data-unmodified-count]")?.textContent,
				heading: label.querySelector("[data-hunk-heading]")?.textContent,
				title: label.querySelector("[data-hunk-heading]")?.getAttribute("title"),
			})),
		sheet: root.adoptedStyleSheets.some((sheet) =>
			[...sheet.cssRules].some((rule) => rule.cssText.includes("[data-hunk-heading]")),
		),
		outsideDeletions: root.querySelectorAll("[data-additions] [data-hunk-heading]").length,
	};
}

function contentRowTypes(root: ShadowRoot): string[]
{
	return [...root.querySelectorAll("[data-content] > [data-line-type]")].map(
		(row) => row.getAttribute("data-line-type") ?? "",
	);
}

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

beforeAll(async () =>
{
	await preloadFileTypeIcons();
});

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

/** Settings context values with only Code font size changed. */
function settingsWithCodeFontSize(codeFontSize: 20 | null)
{
	return {
		settings:
		{
			...DEFAULTS,
			codeFontSize,
		},
		loaded: true,
		setSetting: () => undefined,
		setVerbosity: () => undefined,
		resetAll: () => undefined,
	};
}
const CODE_FONT_SIZE_CONTEXT =
{
	default: settingsWithCodeFontSize(null),
	twenty: settingsWithCodeFontSize(20),
};

function withCodeFontSize(codeFontSize: 20 | null)
{
	return (
		<SettingsContext.Provider
			value={codeFontSize === null ? CODE_FONT_SIZE_CONTEXT.default : CODE_FONT_SIZE_CONTEXT.twenty}
		>
			<DiffFile patch={PATCH} />
		</SettingsContext.Provider>
	);
}

describe("DiffFile", () =>
{
	// Upstream c44d00c7f passes c82eca2bd c()'s ×1.5 lineHeight, so za() writes it on the host; a size also sets the font.
	it("sizes Changes rows from Settings ▸ Code font size at ×1.5 on the host, and remounts when the metric changes", async () =>
	{
		const hostVars = (container: HTMLElement) =>
		{
			const host = hostOf(container);
			return {
				leading: host?.style.getPropertyValue("--diffs-line-height"),
				size: host?.style.getPropertyValue("--diffs-font-size"),
			};
		};
		const view = render(withCodeFontSize(null));
		await waitFor(() =>
		{
			expect(hostVars(view.container)).toStrictEqual(
				{
					leading: "20px",
					size: "var(--upstream-text-code)",
				},
			);
		});
		const previousHost = view.container.querySelector("diffs-container");

		view.rerender(withCodeFontSize(20));
		await waitFor(() =>
		{
			expect(hostVars(view.container)).toStrictEqual(
				{
					leading: "30px",
					size: "1.25rem",
				},
			);
		});
		expect(view.container.querySelector("diffs-container")).not.toBe(previousHost);
	});

	it("renders every added, removed and context row of a patch, pairing the rewritten line with its replacement", async () =>
	{
		const {container} = render(<DiffFile patch={PATCH} />);

		await waitFor(() =>
		{
			expect(contentRowTypes(shadowRootOf(container))).toEqual([
				"context",
				"change-addition",
				"change-deletion",
				"change-addition",
				"context",
				"change-addition",
			]);
		});
	});

	it("applies the upstream Changes pane options to the rendered <pre>", async () =>
	{
		const {container} = render(<DiffFile patch={PATCH} />);

		await waitFor(() =>
		{
			const pre = shadowRootOf(container).querySelector("pre[data-diff]");
			expect(
				{
					indicators: pre?.getAttribute("data-indicators"),
					diffType: pre?.getAttribute("data-diff-type"),
					overflow: pre?.getAttribute("data-overflow"),
				},
			).toEqual(
				{
					indicators: "classic",
					diffType: "single",
					overflow: "wrap",
				},
			);
		});
	});

	it("sets upstream's wrap-only overflow vars on the host only when word wrap is on, so scroll mode can scroll", async () =>
	{
		const overflowVars = (container: HTMLElement) =>
		{
			const host = hostOf(container);
			return {
				overflow: host?.style.getPropertyValue("--diffs-overflow-override"),
				gutter: host?.style.getPropertyValue("--diffs-scrollbar-gutter-override"),
			};
		};
		const wrapped = render(<DiffFile patch={PATCH} />);
		await waitFor(() =>
		{
			expect(overflowVars(wrapped.container)).toStrictEqual(
				{
					overflow: "clip",
					gutter: "0px",
				},
			);
		});
		cleanup();

		const scrolled = render(<DiffFile patch={PATCH} wordWrap={false} />);
		await waitFor(() =>
		{
			expect(overflowVars(scrolled.container)).toStrictEqual(
				{
					overflow: "",
					gutter: "",
				},
			);
		});
	});

	it("injects upstream's _a() list into the shadow root's unsafe layer, Ca only with the gutter +", async () =>
	{
		const plain = render(<DiffFile patch={PATCH} />);
		await waitFor(() =>
		{
			expect(contentRowTypes(shadowRootOf(plain.container))).toHaveLength(6);
		});
		const plainCss = unsafeLayer(plain.container);
		cleanup();

		const commenting = render(<DiffFile patch={PATCH} onRequestChanges={() => undefined} />);
		await waitFor(() =>
		{
			expect(contentRowTypes(shadowRootOf(commenting.container))).toHaveLength(6);
		});
		const gutterCss = unsafeLayer(commenting.container);
		expect(
			{
				plain:
				{
					wa: plainCss.includes(WA + EA),
					sa: plainCss.includes(SA),
					ca: plainCss.includes(CA),
				},
				gutter: gutterCss.includes(CA + WA + EA),
			},
		).toStrictEqual(
			{
				plain:
				{
					wa: true,
					sa: false,
					ca: false,
				},
				gutter: true,
			},
		);
	});

	it("wraps pierre in upstream's cds FileDiff div carrying the host style and the code theme background", async () =>
	{
		const {container} = render(<DiffFile patch={PATCH} />);
		await waitFor(() =>
		{
			const host = hostOf(container);
			expect(
				{
					dir: host?.getAttribute("dir"),
					className: host?.getAttribute("class"),
					gap: host?.style.getPropertyValue("--diffs-gap-style"),
					bg: host?.style.getPropertyValue("--cds-filediff-bg"),
					pierreStyle: container.querySelector("diffs-container")?.getAttribute("style") ?? null,
				},
			).toStrictEqual(
				{
					dir: "ltr",
					className: "text-code text-primary font-normal",
					gap: "0",
					bg: "light-dark(#ffffff, #191919)",
					pierreStyle: null,
				},
			);
		});
	});

	it("renders side-by-side when diffStyle is split", async () =>
	{
		const {container} = render(<DiffFile patch={PATCH} diffStyle="split" />);

		await waitFor(() =>
		{
			const pre = shadowRootOf(container).querySelector("pre[data-diff]");
			expect(pre?.getAttribute("data-diff-type")).toBe("split");
		});
	});

	it("slots the custom header with the file name and +/- counts instead of the library header", async () =>
	{
		const {container} = render(<DiffFile patch={PATCH} />);

		await waitFor(() =>
		{
			const header = container.querySelector("[data-diff-file-header]");
			expect(
				{
					path: header?.getAttribute("data-diff-file-header"),
					slot: header?.parentElement?.getAttribute("slot"),
					text: header?.textContent,
				},
			).toEqual(
				{
					path: "src/greet.ts",
					slot: "header-custom",
					text: "greet.tssrc+3−13 added, 1 removed",
				},
			);
		});
	});

	it("draws upstream's 12px file-type icon for the header's file before the path", async () =>
	{
		const {container} = render(
			<FileTypeIconSetContext value="pierre">
				<DiffFile patch={PATCH} />
			</FileTypeIconSetContext>,
		);

		await waitFor(() =>
		{
			const header = container.querySelector("[data-diff-file-header]");
			const icon = header?.querySelector<SVGSVGElement>("svg[data-file-type-icon]");
			expect(
				{
					className: icon?.getAttribute("class"),
					width: icon?.style.width,
					height: icon?.style.height,
					fills: [...(icon?.querySelectorAll("path") ?? [])].map((path) => path.getAttribute("fill")),
					nextClass: icon?.nextElementSibling?.getAttribute("class"),
					lucide: header?.querySelectorAll(".lucide-file-text").length,
				},
			).toEqual(
				{
					className: "shrink-0 text-ink-muted",
					width: "12px",
					height: "12px",
					fills: ["var(--fti-typescript)", "var(--fti-typescript)"],
					nextClass: "flex min-w-0 text-body text-secondary",
					lucide: 0,
				},
			);
		});
	});

	it("mounts the custom header slot inside the shadow root so the header is visible", async () =>
	{
		const {container} = render(<DiffFile patch={PATCH} />);

		await waitFor(() =>
		{
			const header = shadowRootOf(container).querySelector("[data-diffs-header]");
			expect(
				{
					mode: header?.getAttribute("data-diffs-header"),
					changeType: header?.getAttribute("data-change-type"),
					slot: header?.querySelector("slot")?.getAttribute("name"),
				},
			).toEqual(
				{
					mode: "custom",
					changeType: "change",
					slot: "header-custom",
				},
			);
		});
	});

	// Upstream ca9e46d28 Q(wordDiff, !readOnly).draw from each onPostRender (Changes pane c44d00c7f `se.draw(e)`).
	it("adopts upstream's rails sheet and marks change runs after every render, with data-add-button only when commenting", async () =>
	{
		const view = render(<DiffFile patch={PATCH} />);
		const state = () =>
		{
			const host = view.container.querySelector("diffs-container");
			const root = shadowRootOf(view.container);
			return {
				rails: hasRailsSheet(root),
				clamp: hasTokenClampSheet(root),
				marks: gutterRailMarks(root),
				addButton: host?.hasAttribute("data-add-button"),
				words: [
					hostOf(view.container)?.style.getPropertyValue("--diff-word-added"),
					hostOf(view.container)?.style.getPropertyValue("--diff-word-removed"),
				],
				// Upstream ca9e46d28 j(wordDiff).style (2026-11-21 dump): T with word diff on, E with it off.
				// Upstream u(wordDiff) underneath: both word emphases transparent with word diff off.
				clampVars: [
					hostOf(view.container)?.style.getPropertyValue("--diffs-bg-addition-emphasis-override"),
					hostOf(view.container)?.style.getPropertyValue("--diffs-bg-deletion-emphasis-override"),
					hostOf(view.container)?.style.getPropertyValue("--diff-word-most-l"),
					hostOf(view.container)?.style.getPropertyValue("--diff-word-least-l"),
				],
			};
		};
		const expected =
		{
			rails: true,
			clamp: true,
			marks: PATCH_RAIL_MARKS,
			addButton: false,
			words: ['"added"', '"removed"'],
			clampVars: [
				"light-dark(rgb(from var(--cds-text-git-added) r g b / 0.15),rgb(from var(--cds-text-git-added) r g b / 0.14))",
				"light-dark(rgb(from var(--cds-text-git-removed) r g b / 0.14),rgb(from var(--cds-text-git-removed) r g b / 0.2))",
				"",
				"",
			],
		};
		await waitFor(() =>
		{
			expect(state()).toStrictEqual(expected);
		});

		view.rerender(<DiffFile patch={PATCH} wordWrap={false} />);
		await waitFor(() =>
		{
			expect(shadowRootOf(view.container).querySelector("pre[data-diff]")?.getAttribute("data-overflow")).toBe(
				"scroll",
			);
		});
		expect(state()).toStrictEqual(expected);

		view.rerender(<DiffFile patch={PATCH} onRequestChanges={() => undefined} />);
		await waitFor(() =>
		{
			expect(state()).toStrictEqual(
				{
					...expected,
					addButton: true,
				},
			);
		});

		view.rerender(<DiffFile patch={PATCH} wordDiff={false} />);
		await waitFor(() =>
		{
			expect(state()).toStrictEqual(
				{
					...expected,
					clampVars: ["transparent", "transparent", "0.5", "0.75"],
				},
			);
		});
	});

	// Upstream c44d00c7f: `enableLineSelection: !readOnly`, so the library marks the <pre> for line-number drags.
	it("makes line numbers draggable only when commenting, and draws a controlled selected range", async () =>
	{
		const state = (container: HTMLElement) =>
		{
			const root = shadowRootOf(container);
			return {
				interactive: root.querySelector("pre[data-diff]")?.hasAttribute("data-interactive-line-numbers"),
				selected: [...root.querySelectorAll("[data-column-number][data-selected-line]")].map(
					(cell) =>
						`${cell.getAttribute("data-line-type")}:${cell.getAttribute("data-column-number")}:${cell.getAttribute("data-selected-line")}`,
				),
			};
		};
		const view = render(<DiffFile patch={PATCH} />);
		await waitFor(() =>
		{
			expect(state(view.container)).toStrictEqual(
				{
					interactive: false,
					selected: [],
				},
			);
		});

		view.rerender(
			<DiffFile
				patch={PATCH}
				onRequestChanges={() => undefined}
				selectedLines={
				{
					start: 2,
					end: 3,
					side: "additions",
				}}
			/>,
		);
		await waitFor(() =>
		{
			expect(state(view.container)).toStrictEqual(
				{
					interactive: true,
					// pierre parses new line 2 as an insert and pairs old line 2 with new line 3.
					selected: ["change-addition:2:first", "change-deletion:2:", "change-addition:3:last"],
				},
			);
		});
	});

	// Upstream c44d00c7f fn/xn end with Ol(e): a diff that renders inside the active occurrence scope repaints.
	it("repaints the active selection's occurrences into its rows after it renders, adopting the occurrence sheet", async () =>
	{
		const registry = new Map<string, Set<AbstractRange>>();
		vi.stubGlobal(
			"Highlight",
			class extends Set<AbstractRange>
			{
				priority = 0;
			},
		);
		Object.defineProperty(
			CSS,
			"highlights",
			{
				configurable: true,
				value: registry,
			},
		);
		const scope = document.createElement("div");
		document.body.append(scope);
		const source = document.createElement("diffs-container");
		scope.append(source);
		// pierre's registered <diffs-container> attaches its own open shadow root.
		const sourceRoot = source.shadowRoot;
		if (!sourceRoot) throw new Error("source shadow root");
		sourceRoot.innerHTML = '<div data-line="1">greeting</div>';
		const text = sourceRoot.querySelector("[data-line]")?.firstChild;
		if (!text) throw new Error("source row");
		const own = document.createRange();
		own.setStart(text, 0);
		own.setEnd(text, 8);
		vi.spyOn(window, "getSelection").mockReturnValue(
			{
				getComposedRanges: () => [own],
				toString: () => "greeting",
			} as unknown as Selection,
		);
		const scopeRef =
		{
			current: scope,
		};
		renderHook(() =>
		{
			useDiffOccurrenceHighlight(scopeRef, "k");
		});
		document.dispatchEvent(new Event("selectionchange"));
		await waitFor(() =>
		{
			expect(registry.get(OCCURRENCE_HIGHLIGHT)?.size).toBe(0);
		});

		const mount = document.createElement("div");
		scope.append(mount);
		const view = render(
			<DiffFile patch={PATCH} />,
			{
				container: mount,
			},
		);
		await waitFor(() =>
		{
			expect(
				[...(registry.get(OCCURRENCE_HIGHLIGHT) ?? [])].map((range) => (range as Range).toString()),
			).toStrictEqual(["greeting", "greeting"]);
		});
		const root = shadowRootOf(view.container);
		expect(
			root.adoptedStyleSheets.some((sheet) =>
				[...sheet.cssRules].some((rule) => rule.cssText.includes(OCCURRENCE_HIGHLIGHT)),
			),
		).toBe(true);
		view.unmount();
		scope.remove();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	// Upstream c44d00c7f xn: Bn(e, fileDiff) (c91a5e4a6 g) after the other post-render passes.
	it("heads each gutter separator with its hunk's context and adopts the hunk-heading sheet", async () =>
	{
		const view = render(<DiffFile patch={HEADED_PATCH} />);
		const expected =
		{
			labels: [
				{
					count: "13 unmodified lines",
					heading: "function foo() {",
					title: "function foo() {",
				},
				{
					count: "7 unmodified lines",
					heading: "function second() {",
					title: "function second() {",
				},
			],
			sheet: true,
			outsideDeletions: 0,
		};
		await waitFor(() =>
		{
			expect(hunkHeadingState(shadowRootOf(view.container))).toStrictEqual(expected);
		});

		view.rerender(<DiffFile patch={HEADED_PATCH} wordWrap={false} />);
		await waitFor(() =>
		{
			expect(shadowRootOf(view.container).querySelector("pre[data-diff]")?.getAttribute("data-overflow")).toBe(
				"scroll",
			);
		});
		expect(hunkHeadingState(shadowRootOf(view.container))).toStrictEqual(expected);
	});

	it("puts split-view headings in the deletions column only", async () =>
	{
		const view = render(<DiffFile patch={HEADED_PATCH} diffStyle="split" />);
		await waitFor(() =>
		{
			const root = shadowRootOf(view.container);
			expect(
				{
					deletions: root.querySelectorAll("[data-deletions] [data-hunk-heading]").length,
					all: root.querySelectorAll("[data-hunk-heading]").length,
				},
			).toStrictEqual(
				{
					deletions: 2,
					all: 2,
				},
			);
		});
	});

	it("gives a context-less session-edits hunk no heading", async () =>
	{
		const view = render(<DiffFile patch={BARE_PATCH} />);
		await waitFor(() =>
		{
			expect(shadowRootOf(view.container).querySelector("[data-gutter] [data-unmodified-lines]")?.innerHTML).toBe(
				"13 unmodified lines",
			);
		});
		expect(shadowRootOf(view.container).querySelectorAll("[data-hunk-heading]").length).toBe(0);
	});

	it("moves the gutter + clear of the rail under data-add-button", () =>
	{
		expect(DIFF_RAILS_CSS).toContain(
			":host([data-add-button]) [data-diff]:not([data-disable-line-numbers]) [data-gutter-utility-slot]{left:calc(6px + 2px + 0.125rem)}",
		);
	});
});

/** `line 1` … `line N`, each newline-terminated, with the given lines rewritten in capitals. */
function numberedFile(count: number, changed: readonly number[] = []): string
{
	return Array.from(
		{
			length: count,
		},
		(_, index) => (changed.includes(index + 1) ? `LINE ${index + 1}\n` : `line ${index + 1}\n`),
	).join("");
}

/** The live probe's file: 40 lines, hunks at 14-16 and 20-22, a 13-line lead, a 3-line gap and an 18-line tail. */
const TWO_HUNK_PATCH = `--- a/src/a.ts
+++ b/src/a.ts
@@ -14,3 +14,3 @@
 line 14
-line 15
+LINE 15
 line 16
@@ -20,3 +20,3 @@
 line 20
-line 21
+LINE 21
 line 22
`;
const TWO_HUNK_SIDES =
{
	oldText: numberedFile(40),
	newText: numberedFile(40, [15, 21]),
};

/** U0 one-line hunks at 10, 13, 17 and 22 of a 23-line file: gaps of 2, 3 and 4 lines and a 1-line tail. */
const GAPS_PATCH = `--- a/src/gaps.ts
+++ b/src/gaps.ts
@@ -10 +10 @@
-line 10
+LINE 10
@@ -13 +13 @@
-line 13
+LINE 13
@@ -17 +17 @@
-line 17
+LINE 17
@@ -22 +22 @@
-line 22
+LINE 22
`;
const GAPS_SIDES =
{
	oldText: numberedFile(23),
	newText: numberedFile(23, [10, 13, 17, 22]),
};

/** Each gutter separator as upstream's live probe read it. */
function separators(root: ShadowRoot)
{
	return [...root.querySelectorAll("[data-gutter] > [data-separator]")].map((separator) => (
	{
		index: separator.getAttribute("data-expand-index"),
		first: separator.hasAttribute("data-separator-first"),
		last: separator.hasAttribute("data-separator-last"),
		buttons: [...separator.querySelectorAll("[data-expand-button]")].map(
			(button) =>
				[...button.attributes]
					.map((attribute) => attribute.name)
					.find((name) => name.startsWith("data-expand-") && name !== "data-expand-button") ?? "",
		),
		text: separator.querySelector("[data-unmodified-lines]")?.textContent,
	}));
}

function separatorButton(root: ShadowRoot, index: number, direction: string): HTMLElement
{
	const button = root.querySelector(
		`[data-gutter] > [data-separator][data-expand-index="${index}"] [data-expand-button][data-${direction}]`,
	);
	if (!(button instanceof HTMLElement)) throw new Error(`no ${direction} button on separator ${index}`);
	return button;
}

describe("DiffFile lazy full-file context (upstream c44d00c7f qt/Kt, Cn, bd, xn, Xn)", () =>
{
	it("draws expandable separators without loading, with the tail relabelled Show more lines", async () =>
	{
		const load = vi.fn<
			() => Promise<
			{
				oldText: string;
				newText: string;
			}>
		>(async () => Promise.resolve(TWO_HUNK_SIDES));
		const view = render(<DiffFile patch={TWO_HUNK_PATCH} loadFileSides={load} />);

		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container))).toStrictEqual([
				{
					index: "0",
					first: true,
					last: false,
					buttons: ["data-expand-down"],
					text: "13 unmodified lines",
				},
				{
					index: "1",
					first: false,
					last: false,
					buttons: ["data-expand-both"],
					text: "3 unmodified lines",
				},
				{
					index: "2",
					first: false,
					last: true,
					buttons: ["data-expand-up"],
					text: "Show more lines",
				},
			]);
		});
		expect(load).not.toHaveBeenCalled();
	});

	it("loads once on an expand click, then shows a gap of 3 inline and counts the 18-line tail", async () =>
	{
		const load = vi.fn<
			() => Promise<
			{
				oldText: string;
				newText: string;
			}>
		>(async () => Promise.resolve(TWO_HUNK_SIDES));
		const view = render(<DiffFile patch={TWO_HUNK_PATCH} loadFileSides={load} />);
		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container))).toHaveLength(3);
		});

		fireEvent.click(separatorButton(shadowRootOf(view.container), 0, "expand-down"));

		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container))).toStrictEqual([
				{
					index: "2",
					first: false,
					last: true,
					buttons: ["data-expand-up"],
					text: "18 unmodified lines",
				},
			]);
		});
		expect(
			{
				calls: load.mock.calls,
				rows: contentRowTypes(shadowRootOf(view.container)).length,
			},
		).toStrictEqual(
			{
				calls: [[]],
				rows: 13 + 4 + 3 + 4,
			},
		);
	});

	it("keeps today's plain separators and no tail without a loader", async () =>
	{
		const view = render(<DiffFile patch={TWO_HUNK_PATCH} />);
		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container))).toStrictEqual([
				{
					index: null,
					first: true,
					last: false,
					buttons: [],
					text: "13 unmodified lines",
				},
				{
					index: null,
					first: false,
					last: false,
					buttons: [],
					text: "3 unmodified lines",
				},
			]);
		});
	});

	it("inlines hydrated gaps of up to 3 lines and a 1-line tail (collapsedContextThreshold 3)", async () =>
	{
		const load = vi.fn<
			() => Promise<
			{
				oldText: string;
				newText: string;
			}>
		>(async () => Promise.resolve(GAPS_SIDES));
		const view = render(<DiffFile patch={GAPS_PATCH} loadFileSides={load} />);
		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container))).toHaveLength(5);
		});

		fireEvent.click(separatorButton(shadowRootOf(view.container), 0, "expand-down"));

		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container))).toStrictEqual([
				{
					index: "3",
					first: false,
					last: false,
					buttons: ["data-expand-both"],
					text: "4 unmodified lines",
				},
			]);
		});
	});

	it("leaves a file that drifted since its patch partial, giving up once", async () =>
	{
		const onGiveUp = vi.fn<() => void>();
		const load = vi.fn<
			() => Promise<
			{
				oldText: string;
				newText: string;
			}>
		>(async () =>
			Promise.resolve(
				{
					oldText: numberedFile(41),
					newText: numberedFile(40, [15, 21]),
				},
			),
		);
		const view = render(<DiffFile patch={TWO_HUNK_PATCH} loadFileSides={load} onLoaderGaveUp={onGiveUp} />);
		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container))).toHaveLength(3);
		});

		fireEvent.click(separatorButton(shadowRootOf(view.container), 1, "expand-both"));

		await waitFor(() =>
		{
			expect(onGiveUp).toHaveBeenCalledTimes(1);
		});
		expect(
			{
				calls: load.mock.calls,
				separators: separators(shadowRootOf(view.container)).length,
			},
		).toStrictEqual(
			{
				calls: [[]],
				separators: 3,
			},
		);
	});

	it("expands a gap when its label, not a button, is clicked (upstream c91a5e4a6 i)", async () =>
	{
		const load = vi.fn<
			() => Promise<
			{
				oldText: string;
				newText: string;
			}>
		>(async () => Promise.resolve(TWO_HUNK_SIDES));
		const view = render(<DiffFile patch={TWO_HUNK_PATCH} loadFileSides={load} />);
		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container))).toHaveLength(3);
		});

		const label = shadowRootOf(view.container).querySelector(
			'[data-gutter] > [data-separator][data-expand-index="1"] [data-separator-content]',
		);
		if (!(label instanceof HTMLElement)) throw new Error("no separator label");
		fireEvent.click(label);

		await waitFor(() =>
		{
			expect(separators(shadowRootOf(view.container)).map((separator) => separator.text)).toStrictEqual([
				"13 unmodified lines",
				"18 unmodified lines",
			]);
		});
		expect(load).toHaveBeenCalledTimes(1);
	});

	it("loads without a click and draws no separators when expandUnchanged is on, but only with a loader", async () =>
	{
		const load = vi.fn<
			() => Promise<
			{
				oldText: string;
				newText: string;
			}>
		>(async () => Promise.resolve(TWO_HUNK_SIDES));
		const view = render(<DiffFile patch={TWO_HUNK_PATCH} loadFileSides={load} expandUnchanged />);
		await waitFor(() =>
		{
			expect(contentRowTypes(shadowRootOf(view.container))).toHaveLength(40 + 2);
		});
		expect(
			{
				calls: load.mock.calls,
				separators: separators(shadowRootOf(view.container)),
			},
		).toStrictEqual(
			{
				calls: [[]],
				separators: [],
			},
		);
		cleanup();

		const plain = render(<DiffFile patch={TWO_HUNK_PATCH} expandUnchanged />);
		await waitFor(() =>
		{
			expect(separators(shadowRootOf(plain.container))).toHaveLength(2);
		});
	});

	it("reads an unreadable file once, says why, and reads again when its diff changes", async () =>
	{
		const load = vi
			.fn<() => Promise<FileSides>>(async () => Promise.resolve(TWO_HUNK_SIDES))
			.mockResolvedValueOnce(
				{
					oldText: null,
					newText: null,
				},
			);
		const onGiveUp = vi.fn<(reason: string) => void>();
		const element = (patch: string) => (
			<DiffFile patch={patch} loadFileSides={load} onLoaderGaveUp={onGiveUp} expandUnchanged />
		);
		const view = render(element(TWO_HUNK_PATCH));
		await waitFor(() =>
		{
			expect(onGiveUp.mock.calls).toStrictEqual([["This file’s unmodified lines couldn’t be read."]]);
		});
		view.rerender(element(TWO_HUNK_PATCH));
		const callsForOnePatch = load.mock.calls.length;

		view.rerender(element(TWO_HUNK_PATCH.replace("+20,3 @@", "+20,3 @@ fakeHeading")));
		await waitFor(() =>
		{
			expect(contentRowTypes(shadowRootOf(view.container))).toHaveLength(40 + 2);
		});
		expect(
			{
				callsForOnePatch,
				calls: load.mock.calls,
				gaveUp: onGiveUp.mock.calls.length,
			},
		).toStrictEqual(
			{
				callsForOnePatch: 1,
				calls: [[], []],
				gaveUp: 1,
			},
		);
	});
});

describe("DiffFileHeader More actions (upstream c44d00c7f rc/ic/tc)", () =>
{
	const FILE = "src/greet.ts";

	beforeEach(() =>
	{
		menuRoots.rendered = 0;
	});

	function renderHeader({
		showMenuButton = true,
		onOpenFile,
		wholeFile = "unread",
	}:
	{
		showMenuButton?: boolean;
		onOpenFile?: () => void;
		wholeFile?: "folded" | "unread" | undefined;
	} = {})
	{
		return render(
			<ToastProvider>
				<DiffFileHeader
					path={FILE}
					additions={2}
					deletions={1}
					collapsed={false}
					onToggle={() =>
					{
					}}
					onOpenFile={onOpenFile}
					showMenuButton={showMenuButton}
					menu={
						<DiffFileMenuItems
							path={FILE}
							absolutePath={`/repo/${FILE}`}
							wholeFile={wholeFile}
							onShowWholeFile={() =>
							{
							}}
						/>
					}
				/>
			</ToastProvider>,
		);
	}

	function moreButton(): HTMLElement
	{
		return screen.getByRole(
			"button",
			{
				name: "More actions",
			},
		);
	}

	function rows(menu: HTMLElement): string[]
	{
		return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
			row.getAttribute("role") === "separator" ? "─" : (row.firstElementChild?.textContent ?? row.textContent),
		);
	}

	function label(element: Element | null): string | null | undefined
	{
		return element?.getAttribute("aria-label") ?? element?.firstElementChild?.textContent;
	}

	it("opens the file menu end-aligned from the More button, with the right-click menu's rows", async () =>
	{
		renderHeader();
		const atRest =
		{
			expanded: moreButton().getAttribute("aria-expanded"),
			haspopup: moreButton().getAttribute("aria-haspopup"),
			textPrimary: moreButton().classList.contains("text-primary"),
			textSecondary: moreButton().classList.contains("text-secondary"),
			emphasized: ["hover:text-primary", "focus-visible:text-primary", "aria-expanded:text-primary"].filter(
				(name) => moreButton().classList.contains(name),
			),
		};
		fireEvent.pointerEnter(
			moreButton(),
			{
				pointerType: "mouse",
			},
		);
		fireEvent.click(moreButton());
		const menu = await screen.findByRole("menu");

		expect(
			{
				atRest,
				open: moreButton().getAttribute("aria-expanded"),
				align: menu.getAttribute("data-align"),
				rows: rows(menu),
				popupPrevented: !fireEvent.contextMenu(within(menu).getAllByRole("menuitem")[0]!),
			},
		).toStrictEqual(
			{
				atRest:
				{
					expanded: "false",
					haspopup: "menu",
					textPrimary: false,
					textSecondary: true,
					emphasized: ["hover:text-primary", "focus-visible:text-primary", "aria-expanded:text-primary"],
				},
				open: "true",
				align: "end",
				rows: ["Copy", "─", "Show whole file"],
				popupPrevented: true,
			},
		);
	});

	it("has no More button without showMenuButton, but right-click still opens the menu", async () =>
	{
		renderHeader(
			{
				showMenuButton: false,
			},
		);
		const button = screen.queryByRole(
			"button",
			{
				name: "More actions",
			},
		);
		fireEvent.contextMenu(
			screen.getByRole(
				"button",
				{
					expanded: true,
				},
			),
			{
				clientX: 10,
				clientY: 10,
			},
		);

		const menu = await screen.findByRole("menu");

		expect(
			{
				button,
				rows: rows(menu),
				popupPrevented: !fireEvent.contextMenu(within(menu).getAllByRole("menuitem")[0]!),
			},
		).toStrictEqual(
			{
				button: null,
				rows: ["Copy", "─", "Show whole file"],
				popupPrevented: true,
			},
		);
	});

	it("shows a More actions tooltip below the button on hover, but not while the menu is open", () =>
	{
		vi.useFakeTimers();
		try
		{
			renderHeader();
			act(() =>
			{
				fireEvent.pointerEnter(
					moreButton(),
					{
						pointerType: "mouse",
					},
				);
				vi.advanceTimersByTime(1000);
			});
			const tip = screen.getByRole("tooltip");
			const hovered =
			{
				text: tip.textContent,
				side: tip.getAttribute("data-side"),
			};
			act(() =>
			{
				fireEvent.pointerDown(
					moreButton(),
					{
						pointerType: "mouse",
					},
				);
				fireEvent.click(moreButton());
				vi.advanceTimersByTime(1000);
			});

			expect(
				{
					hovered,
					whileOpen: screen.queryByRole("tooltip"),
				},
			).toStrictEqual(
				{
					hovered:
					{
						text: "More actions",
						side: "bottom",
					},
					whileOpen: null,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it.each(["Enter", " "])("opens on %j with the first row focused", async (key) =>
	{
		renderHeader();
		act(() =>
		{
			moreButton().focus();
		});
		// jsdom has no native button activation: a browser follows Enter's keydown or Space's keyup with a click.
		fireEvent.keyDown(
			moreButton(),
			{
				key,
			},
		);
		fireEvent.keyUp(
			moreButton(),
			{
				key,
			},
		);
		fireEvent.click(
			moreButton(),
			{
				detail: 0,
			},
		);
		await screen.findByRole("menu");

		await waitFor(() =>
		{
			expect(label(document.activeElement)).toBe("Copy");
		});
	});

	it("walks the menu by keyboard: disabled row, Copy submenu, Escape back out to the More button", async () =>
	{
		renderHeader();
		act(() =>
		{
			moreButton().focus();
		});
		fireEvent.keyDown(
			moreButton(),
			{
				key: "Enter",
			},
		);
		fireEvent.click(
			moreButton(),
			{
				detail: 0,
			},
		);
		const menu = await screen.findByRole("menu");
		await waitFor(() =>
		{
			expect(label(document.activeElement)).toBe("Copy");
		});
		fireEvent.keyDown(
			document.activeElement ?? menu,
			{
				key: "ArrowDown",
			},
		);
		const disabled = document.activeElement;
		const reasonId = disabled?.getAttribute("aria-describedby");
		const disabledRow =
		{
			label: label(disabled),
			disabled: disabled?.getAttribute("aria-disabled"),
			reason: reasonId ? document.getElementById(reasonId)?.textContent : undefined,
		};
		fireEvent.keyDown(
			document.activeElement ?? menu,
			{
				key: "ArrowUp",
			},
		);
		fireEvent.keyDown(
			document.activeElement ?? menu,
			{
				key: "ArrowRight",
			},
		);
		await waitFor(() =>
		{
			expect(label(document.activeElement)).toBe("Absolute path");
		});
		fireEvent.keyDown(
			document.activeElement ?? menu,
			{
				key: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(label(document.activeElement)).toBe("Copy");
		});
		fireEvent.keyDown(
			document.activeElement ?? menu,
			{
				key: "Escape",
			},
		);

		await waitFor(() =>
		{
			expect(
				{
					disabledRow,
					focused: label(document.activeElement),
				},
			).toStrictEqual(
				{
					disabledRow:
					{
						label: "Show whole file",
						disabled: "true",
						reason: "This file’s unmodified lines couldn’t be read.",
					},
					focused: "More actions",
				},
			);
		});
	});

	it("closes on a chosen row and returns focus to the More button", async () =>
	{
		renderHeader(
			{
				wholeFile: "folded",
			},
		);
		act(() =>
		{
			moreButton().focus();
		});
		fireEvent.keyDown(
			moreButton(),
			{
				key: "Enter",
			},
		);
		fireEvent.click(
			moreButton(),
			{
				detail: 0,
			},
		);
		fireEvent.click(
			await screen.findByRole(
				"menuitem",
				{
					name: "Show whole file",
				},
			),
		);

		await waitFor(() =>
		{
			expect(
				{
					menu: screen.queryByRole("menu"),
					focused: label(document.activeElement),
				},
			).toStrictEqual(
				{
					menu: null,
					focused: "More actions",
				},
			);
		});
	});

	it("lays the actions out in one overlay cluster with upstream's reserved spacers", () =>
	{
		const {container} = renderHeader(
			{
				onOpenFile: () =>
				{
				},
			},
		);
		const cluster = container.querySelector("[data-diff-file-header] > span");
		const spacers = [
			...container.querySelectorAll("[data-diff-file-header] > button > span[aria-hidden][data-size]"),
		];
		cleanup();
		const {container: openOnly} = renderHeader(
			{
				showMenuButton: false,
				onOpenFile: () =>
				{
				},
			},
		);
		const openOnlySpacers = [
			...openOnly.querySelectorAll("[data-diff-file-header] > button > span[aria-hidden][data-size]"),
		];
		const openOnlyWrapper = openOnly.querySelector("[data-diff-file-header] > span");

		expect(
			{
				cluster: cluster?.className,
				children: [...(cluster?.children ?? [])].map((child) => [
					child.className,
					label(child.querySelector("button")),
				]),
				spacers: spacers.map((spacer) => [spacer.getAttribute("data-size"), spacer.className]),
				openOnlySpacers: openOnlySpacers.map((spacer) => spacer.className),
				openOnlyWrapper: [
					openOnlyWrapper?.className,
					openOnlyWrapper?.firstElementChild?.className,
					label(openOnlyWrapper?.querySelector("button") ?? null),
				],
				narrowHidden: openOnly.querySelector('[class*="@max-[15rem]"]'),
			},
		).toStrictEqual(
			{
				cluster: "pointer-events-none absolute inset-0 flex items-center justify-end gap-[4px] px-3",
				children: [
					[
						expect.stringMatching(/^pointer-events-auto flex @max-\[15rem\]\/diff-file:hidden( |$)/),
						"Open file",
					],
					["pointer-events-auto flex", "More actions"],
				],
				spacers: [
					["xs", "w-control shrink-0 @max-[15rem]/diff-file:hidden"],
					["xs", "w-control shrink-0"],
				],
				openOnlySpacers: ["w-control shrink-0"],
				openOnlyWrapper: [
					"pointer-events-none absolute inset-y-0 end-0 flex items-center pe-3",
					expect.stringMatching(/^pointer-events-auto flex( |$)/),
					"Open file",
				],
				narrowHidden: null,
			},
		);
	});

	it("mounts the dropdown's menu root only once the trigger is hovered or focused (upstream BK)", () =>
	{
		renderHeader();
		const before = menuRoots.rendered;
		fireEvent.pointerEnter(
			moreButton(),
			{
				pointerType: "mouse",
			},
		);
		const afterHover = menuRoots.rendered;
		cleanup();
		menuRoots.rendered = 0;
		renderHeader();
		fireEvent.pointerEnter(
			moreButton(),
			{
				pointerType: "touch",
			},
		);
		const afterTouch = menuRoots.rendered;
		act(() =>
		{
			moreButton().focus();
		});

		expect(
			{
				before,
				hovered: afterHover > 0,
				afterTouch,
				focused: menuRoots.rendered > 0,
			},
		).toStrictEqual(
			{
				before: 0,
				hovered: true,
				afterTouch: 0,
				focused: true,
			},
		);
	});
});

describe("isSyntheticDiffRow (upstream Iu)", () =>
{
	it("flags the … N more and index-flag rows only", () =>
	{
		expect(
			[
				"… 12 more files",
				"src/a.ts hidden from Git by index flags (skip-worktree)",
				"src/… b.ts",
				"src/a.ts",
			].map(isSyntheticDiffRow),
		).toStrictEqual([true, true, false, false]);
	});

	it("gates the More button on a viewed mark, or on the whole-file toggle for a real file", () =>
	{
		const mark =
		{
			status: "none" as const,
			canMark: true,
			setMarked: () =>
			{
			},
		};
		expect([
			diffFileMenuButtonShown(
				{
					path: "src/a.ts",
					mark: undefined,
					wholeFileOffered: false,
				},
			),
			diffFileMenuButtonShown(
				{
					path: "src/a.ts",
					mark: undefined,
					wholeFileOffered: true,
				},
			),
			diffFileMenuButtonShown(
				{
					path: "… 12 more files",
					mark: undefined,
					wholeFileOffered: true,
				},
			),
			diffFileMenuButtonShown(
				{
					path: "… 12 more files",
					mark,
					wholeFileOffered: false,
				},
			),
		]).toStrictEqual([false, true, false, true]);
	});
});

describe("DiffFileHeader Viewed check (upstream c44d00c7f Mo/jo/go)", () =>
{
	const FILE = "src/greet.ts";
	const UNAVAILABLE = "This file can’t be marked as viewed. Later changes to it wouldn’t be detected.";
	// Upstream's `Fs`, which keeps the paint span clear when pressed.
	const VIEWED_CLASS =
		"aria-pressed:[&_[data-cds-part=paint]]:bg-transparent aria-pressed:hover:[&_[data-cds-part=paint]]:bg-fill-ghost-hover aria-pressed:hover:[&_[data-cds-part=paint]]:bg-none";
	const OPEN_FILE_CLASS = "text-secondary hover:text-primary focus-visible:text-primary aria-expanded:text-primary";

	function renderMarked(
		status: "marked" | "stale" | "none",
		{
			canMark = true,
			fileStatus,
			onOpenFile,
			onViewImage,
		}:
		{
			canMark?: boolean;
			fileStatus?: "deleted";
			onOpenFile?: () => void;
			onViewImage?: () => void;
		} = {},
	)
	{
		const setMarked = vi.fn<(marked: boolean) => void>();
		const view = render(
			<ToastProvider>
				<DiffFileHeader
					path={FILE}
					additions={2}
					deletions={1}
					collapsed={false}
					onToggle={() =>
					{
					}}
					status={fileStatus}
					onOpenFile={onOpenFile}
					onViewImage={onViewImage}
					mark={
					{
						status,
						canMark,
						setMarked,
					}}
					showMenuButton
					menu={<DiffFileMenuItems path={FILE} />}
				/>
			</ToastProvider>,
		);
		return {
			setMarked,
			view,
		};
	}

	function viewed(): HTMLElement
	{
		return screen.getByRole(
			"button",
			{
				name: "Viewed",
			},
		);
	}

	function hoverTip(
		element: HTMLElement,
		elapsed = 1000,
	):
	{
		text: string | null;
		side: string | null;
	} | null
	{
		vi.useFakeTimers();
		try
		{
			act(() =>
			{
				fireEvent.pointerEnter(
					element,
					{
						pointerType: "mouse",
					},
				);
				vi.advanceTimersByTime(elapsed);
			});
			const tip = screen.queryByRole("tooltip");
			return tip === null
				? null
				:
					{
						text: tip.textContent,
						side: tip.getAttribute("data-side"),
					};
		}
		finally
		{
			vi.useRealTimers();
		}
	}

	function headerName(view: ReturnType<typeof render>): HTMLElement
	{
		const name = view.container.querySelector("[data-diff-file-header] > button > span.flex.min-w-0.text-body");
		if (!(name instanceof HTMLElement)) throw new Error("no header name");
		return name;
	}

	function glyph(button: HTMLElement): string | undefined
	{
		return button.querySelector("svg path")?.getAttribute("fill") === "currentColor" ? "filled" : "outline";
	}

	it("renders an unpressed outline check whose tooltip says Mark as viewed below it, and marks on click", () =>
	{
		const {setMarked} = renderMarked("none");
		const button = viewed();
		// Upstream `lazy`: the tip isn't mounted until it opens.
		const beforeHover = screen.queryByRole("tooltip");
		const tip = hoverTip(button);
		// Upstream `hoverable={false}`: the tip takes no pointer, so leaving the button closes it.
		const hoverable = !screen.getByRole("tooltip").classList.contains("pointer-events-none");
		fireEvent.click(button);
		expect(
			{
				beforeHover,
				pressed: button.getAttribute("aria-pressed"),
				glyph: glyph(button),
				tip,
				hoverable,
				calls: setMarked.mock.calls,
			},
		).toStrictEqual(
			{
				beforeHover: null,
				pressed: "false",
				glyph: "outline",
				tip:
				{
					text: "Mark as viewed",
					side: "bottom",
				},
				hoverable: false,
				calls: [[true]],
			},
		);
	});

	it("presses a marked check with the filled glyph and no selected paint, and unmarks on click", () =>
	{
		const {setMarked} = renderMarked("marked");
		const button = viewed();
		const tip = hoverTip(button);
		fireEvent.click(button);
		expect(
			{
				pressed: button.getAttribute("aria-pressed"),
				glyph: glyph(button),
				anatomy: cdsButtonAnatomy(button),
				tip,
				calls: setMarked.mock.calls,
			},
		).toStrictEqual(
			{
				pressed: "true",
				glyph: "filled",
				anatomy: restingCdsButton("ghost", "", "xs", VIEWED_CLASS, true, true, true),
				tip:
				{
					text: "Mark as not viewed",
					side: "bottom",
				},
				calls: [[false]],
			},
		);
	});

	it("beats the pressed ghost's accent and selected paints in the compiled CSS", async () =>
	{
		// The caller's selectors carry one more attribute than the paint span's own, so they win at any rule order.
		expect(
			await compileAll([
				"aria-pressed:[&_[data-cds-part=paint]]:bg-transparent",
				"group-aria-pressed/btn:bg-upstream-accent-pressed",
				"aria-pressed:hover:[&_[data-cds-part=paint]]:bg-none",
				"stacks:group-aria-pressed/btn:bg-fill-button-ghost-hover",
				"aria-pressed:hover:[&_[data-cds-part=paint]]:bg-fill-ghost-hover",
				"stacks:group-hover/btn:group-aria-pressed/btn:bg-fill-button-ghost-hover",
				"stacks:group-hover/btn:group-aria-pressed/btn:layers-1-fill-button-layer",
			]),
		).toStrictEqual(
			{
				"aria-pressed:[&_[data-cds-part=paint]]:bg-transparent": String.raw`.aria-pressed\:\[\&_\[data-cds-part\=paint\]\]\:bg-transparent[aria-pressed="true"] [data-cds-part=paint] { background-color: transparent; }`,
				"group-aria-pressed/btn:bg-upstream-accent-pressed": String.raw`:is(:where(.group\/btn)[aria-pressed="true"] .group-aria-pressed\/btn\:bg-upstream-accent-pressed) { background-color: var(--upstream-accent-pressed); }`,
				"aria-pressed:hover:[&_[data-cds-part=paint]]:bg-none": String.raw`@media (hover: hover) { .aria-pressed\:hover\:\[\&_\[data-cds-part\=paint\]\]\:bg-none[aria-pressed="true"]:hover [data-cds-part=paint] { background-image: none; } }`,
				"stacks:group-aria-pressed/btn:bg-fill-button-ghost-hover": String.raw`@media (forced-colors: none) { :is(:where(.group\/btn)[aria-pressed="true"] .stacks\:group-aria-pressed\/btn\:bg-fill-button-ghost-hover:not(:where([data-cds-theme], [data-cds-theme] *))) { background-color: var(--upstream-fill-button-ghost-hover); } }`,
				"aria-pressed:hover:[&_[data-cds-part=paint]]:bg-fill-ghost-hover": String.raw`@media (hover: hover) { .aria-pressed\:hover\:\[\&_\[data-cds-part\=paint\]\]\:bg-fill-ghost-hover[aria-pressed="true"]:hover [data-cds-part=paint] { background-color: var(--upstream-fill-ghost-hover); } }`,
				"stacks:group-hover/btn:group-aria-pressed/btn:bg-fill-button-ghost-hover": String.raw`@media (forced-colors: none) { @media (hover: hover) { :is(:where(.group\/btn)[aria-pressed="true"] :is(:where(.group\/btn):hover .stacks\:group-hover\/btn\:group-aria-pressed\/btn\:bg-fill-button-ghost-hover:not(:where([data-cds-theme], [data-cds-theme] *)))) { background-color: var(--upstream-fill-button-ghost-hover); } } }`,
				"stacks:group-hover/btn:group-aria-pressed/btn:layers-1-fill-button-layer": String.raw`@media (forced-colors: none) { @media (hover: hover) { :is(:where(.group\/btn)[aria-pressed="true"] :is(:where(.group\/btn):hover .stacks\:group-hover\/btn\:group-aria-pressed\/btn\:layers-1-fill-button-layer:not(:where([data-cds-theme], [data-cds-theme] *)))) { background-image: linear-gradient(var(--color-fill-button-layer) 0 0); } } }`,
			},
		);
	});

	it("disables the check behind upstream's disabled reason when the file can't be marked", () =>
	{
		renderMarked(
			"none",
			{
				canMark: false,
			},
		);
		const button = viewed() as HTMLButtonElement;
		const wrapper = button.closest("[data-cds-disabled-reason-wrapper]");
		const tip = hoverTip(wrapper instanceof HTMLElement ? wrapper : button);
		expect(
			{
				disabled: button.disabled,
				reason: wrapper?.querySelector("[data-cds-disabled-reason]")?.textContent,
				tip,
			},
		).toStrictEqual(
			{
				disabled: true,
				reason: UNAVAILABLE,
				tip:
				{
					text: UNAVAILABLE,
					side: "bottom",
				},
			},
		);
	});

	it("puts the Pulse indicator on a stale check, described as Changed since you viewed it", () =>
	{
		renderMarked("stale");
		const button = viewed();
		const described = button.getAttribute("aria-describedby");
		const description = described === null ? null : document.getElementById(described);
		const tip = hoverTip(button);
		expect(
			{
				description: description?.textContent,
				hidden: description?.hidden,
				pulse: button.querySelector("[data-cds-part=indicator] > [data-cds=Pulse]") !== null,
				notched: button
					.querySelector("[data-cds-part=indicator]")
					?.previousElementSibling?.className.includes("[--btn-dot-r:"),
				tip,
			},
		).toStrictEqual(
			{
				description: "Changed since you viewed it",
				hidden: true,
				pulse: true,
				notched: true,
				tip:
				{
					text: "Mark as viewedChanged since you viewed it",
					side: "bottom",
				},
			},
		);
	});

	it("orders the cluster View image, Viewed, Open file, More with a spacer for each", () =>
	{
		const onOpenFile = vi.fn<() => void>();
		const onViewImage = vi.fn<() => void>();
		const {view} = renderMarked(
			"none",
			{
				onOpenFile,
				onViewImage,
			},
		);
		const cluster = view.container.querySelector("[data-diff-file-header] > span");
		const spacers = [
			...view.container.querySelectorAll("[data-diff-file-header] > button > span[aria-hidden][data-size]"),
		];
		const openFile = screen.getByRole(
			"button",
			{
				name: "Open file",
			},
		);
		const viewImage = screen.getByRole(
			"button",
			{
				name: "View image",
			},
		);
		const viewImageTip = hoverTip(viewImage);
		fireEvent.click(viewImage);
		fireEvent.pointerLeave(viewImage);
		const openFileTip = hoverTip(openFile);
		fireEvent.click(openFile);
		expect(
			{
				cluster: cluster?.className,
				actions: [...(cluster?.querySelectorAll("button") ?? [])].map((button) =>
					button.getAttribute("aria-label"),
				),
				spacers: spacers.map((spacer) => spacer.className),
				viewImage: [viewImage.getAttribute("data-size"), viewImage.hasAttribute("data-cds-ghost")],
				viewImageTip,
				viewImageCalls: onViewImage.mock.calls,
				openFile: [
					openFile.getAttribute("data-size"),
					openFile.hasAttribute("data-cds-ghost"),
					openFile.hasAttribute("data-cds-icon-only"),
					openFile.querySelector("svg.lucide-arrow-up-right")?.getAttribute("data-cds"),
				],
				openFileAnatomy: cdsButtonAnatomy(openFile),
				openFileTip,
				openFileCalls: onOpenFile.mock.calls,
			},
		).toStrictEqual(
			{
				cluster: "pointer-events-none absolute inset-0 flex items-center justify-end gap-[4px] px-3",
				actions: ["View image", "Viewed", "Open file", "More actions"],
				spacers: [
					"w-control shrink-0",
					"w-control shrink-0 @max-[15rem]/diff-file:hidden",
					"w-control shrink-0",
					"w-control shrink-0",
				],
				viewImage: ["xs", true],
				viewImageTip:
				{
					text: "View image",
					side: "bottom",
				},
				viewImageCalls: [[]],
				openFile: ["xs", true, true, "Icon"],
				openFileAnatomy: restingCdsButton("ghost", "", "xs", OPEN_FILE_CLASS, true),
				openFileTip:
				{
					text: "Open file",
					side: "bottom",
				},
				openFileCalls: [[]],
			},
		);
	});

	it("disables a deleted file's Open file behind upstream's reason, keeping its spacer", () =>
	{
		const onOpenFile = vi.fn<() => void>();
		const {view} = renderMarked(
			"none",
			{
				fileStatus: "deleted",
				onOpenFile,
			},
		);
		const button = screen.getByRole<HTMLButtonElement>(
			"button",
			{
				name: "Open file",
			},
		);
		const wrapper = button.closest<HTMLElement>("[data-cds-disabled-reason-wrapper]");
		const tip = hoverTip(wrapper ?? button);
		fireEvent.click(button);
		expect(
			{
				disabled: button.disabled,
				reason: wrapper?.querySelector("[data-cds-disabled-reason]")?.textContent,
				tip,
				calls: onOpenFile.mock.calls,
				spacers: [
					...view.container.querySelectorAll(
						"[data-diff-file-header] > button > span[aria-hidden][data-size]",
					),
				].map((spacer) => spacer.className),
			},
		).toStrictEqual(
			{
				disabled: true,
				reason: "Deleted files can’t be opened.",
				tip:
				{
					text: "Deleted files can’t be opened.",
					side: "bottom",
				},
				calls: [],
				spacers: [
					"w-control shrink-0 @max-[15rem]/diff-file:hidden",
					"w-control shrink-0",
					"w-control shrink-0",
				],
			},
		);
	});

	it("puts a stale View image outside the cluster in its own end wrapper, clear of Open file", () =>
	{
		const noop = () =>
		{
		};
		const {container} = render(
			<DiffFileHeader
				path="img/a.png"
				additions={0}
				deletions={0}
				collapsed
				onToggle={noop}
				onOpenFile={noop}
				onViewImage={noop}
				imageStale
			/>,
		);
		const button = screen.getByRole<HTMLButtonElement>(
			"button",
			{
				name: "View image",
			},
		);
		const reasonWrapper = button.closest<HTMLElement>("[data-cds-disabled-reason-wrapper]");
		if (reasonWrapper === null) throw new Error("no disabled reason wrapper");
		expect(
			{
				wrappers: [...container.querySelectorAll("[data-diff-file-header] > span")].map((wrapper) => [
					wrapper.className,
					[...wrapper.querySelectorAll("button")].map((action) => action.getAttribute("aria-label")),
					wrapper.lastElementChild?.className === "w-control shrink-0",
				]),
				reserved: [
					...container.querySelectorAll("[data-diff-file-header] > button > span[aria-hidden][data-size]"),
				].map((spacer) => spacer.className),
				disabled: button.disabled,
				tip: hoverTip(reasonWrapper),
			},
		).toStrictEqual(
			{
				wrappers: [
					[
						"pointer-events-none absolute inset-y-0 end-0 flex items-center gap-[4px] pe-3",
						["View image"],
						true,
					],
					["pointer-events-none absolute inset-y-0 end-0 flex items-center pe-3", ["Open file"], false],
				],
				reserved: ["w-control shrink-0", "w-control shrink-0"],
				disabled: true,
				tip:
				{
					text: "Loading the new changes",
					side: "bottom",
				},
			},
		);
	});

	it("moves a stale file's stats into the wrapping row beside the Changed since you viewed it label", () =>
	{
		const {view} = renderMarked("stale");
		const row = view.container.querySelector("[data-diff-file-header] > button > span.overflow-clip");
		const label = row?.firstElementChild;
		const stats = row?.lastElementChild;
		expect(
			{
				row: row?.className,
				label: [label?.className, label?.firstElementChild?.className, label?.textContent],
				stats: [stats?.className, stats?.textContent],
				title: view.container.querySelector("[data-diff-file-header] [title]"),
				tip: hoverTip(headerName(view)),
			},
		).toStrictEqual(
			{
				row: "flex h-[1lh] min-w-min grow shrink-[1e12] flex-row-reverse flex-wrap items-center justify-end gap-[4px] overflow-clip text-body",
				label: [
					"grid max-w-max min-w-0 grow basis-[8ch] grid-cols-[minmax(0,max-content)] text-muted-as-secondary",
					"truncate",
					"Changed since you viewed it",
				],
				stats: ["order-first ms-auto flex shrink-0 items-center gap-[4px]", "+2−12 added, 1 removed"],
				title: null,
				tip:
				{
					text: "src/greet.ts (changed since you viewed it)",
					side: "bottom",
				},
			},
		);
	});

	it("keeps the plain stats span and shows the path below the name after 150ms when the file isn't stale", () =>
	{
		const {view} = renderMarked("marked");
		const name = headerName(view);
		const early = hoverTip(name, 149);
		fireEvent.pointerLeave(name);
		const tip = hoverTip(name, 150);
		expect(
			{
				row: view.container.querySelector("[data-diff-file-header] span.overflow-clip"),
				stats: view.container.querySelector("[data-diff-file-header] > button > span.ms-auto")?.textContent,
				title: view.container.querySelector("[data-diff-file-header] [title]"),
				early,
				tip,
			},
		).toStrictEqual(
			{
				row: null,
				stats: "+2−12 added, 1 removed",
				title: null,
				early: null,
				tip:
				{
					text: "src/greet.ts",
					side: "bottom",
				},
			},
		);
	});
});

describe("DiffFileHeader notes and ink (upstream c44d00c7f Bs/Vs/xs/Ss/Js)", () =>
{
	const NOTE_CLASS = "min-w-0 shrink-[9999] truncate text-body text-muted-as-secondary";

	function renderHeader(props: Partial<Parameters<typeof DiffFileHeader>[0]> = {})
	{
		const onToggle = vi.fn<() => void>();
		const view = render(
			<DiffFileHeader
				path="src/a.png"
				additions={0}
				deletions={0}
				collapsed={false}
				onToggle={onToggle}
				{...props}
			/>,
		);
		const button = view.container.querySelector("[data-diff-file-header] > button");
		if (!(button instanceof HTMLElement)) throw new Error("no header button");
		return {
			onToggle,
			button,
		};
	}

	function nameSpan(button: HTMLElement): Element | null
	{
		return button.querySelector('[dir="ltr"]')?.parentElement ?? null;
	}

	function notes(button: HTMLElement): [string, string][]
	{
		return [
			...button.querySelectorAll("span.sr-only, span.shrink-\\[9999\\].truncate.text-muted-as-secondary"),
		].map((note) => [note.className, note.textContent]);
	}

	it("inks an added file's name green and adds the sr-only New file note after it", () =>
	{
		const {button} = renderHeader(
			{
				status: "added",
			},
		);

		expect(
			{
				name: nameSpan(button)?.className,
				next: nameSpan(button)?.nextElementSibling?.outerHTML,
			},
		).toStrictEqual(
			{
				name: "flex min-w-0 text-body text-success",
				next: '<span class="sr-only">New file</span>',
			},
		);
	});

	it("inks a deleted file red with an sr-only Deleted file note, and leaves a modified one secondary", () =>
	{
		const deleted = renderHeader(
			{
				status: "deleted",
			},
		);
		const deletedState =
		{
			name: nameSpan(deleted.button)?.className,
			notes: notes(deleted.button),
		};
		cleanup();
		const modified = renderHeader(
			{
				status: "modified",
			},
		);

		expect([
			deletedState,
			{
				name: nameSpan(modified.button)?.className,
				notes: notes(modified.button),
			},
		]).toStrictEqual([
			{
				name: "flex min-w-0 text-body text-danger",
				notes: [["sr-only", "Deleted file"]],
			},
			{
				name: "flex min-w-0 text-body text-secondary",
				notes: [],
			},
		]);
	});

	it("labels binary, too large, whitespace-only and mode changes, ignoring other mode pairs", () =>
	{
		const cases: Partial<Parameters<typeof DiffFileHeader>[0]>[] = [
			{
				binary: true,
			},
			{
				tooLarge: true,
			},
			{
				whitespaceOnly: true,
			},
			{
				modeChange:
				{
					previous: "100644",
					next: "100755",
				},
			},
			{
				modeChange:
				{
					previous: "100755",
					next: "100644",
				},
			},
			{
				modeChange:
				{
					previous: "100644",
					next: "120000",
				},
			},
		];

		const labels = cases.map((props) =>
		{
			const {button} = renderHeader(props);
			const found = notes(button);
			cleanup();
			return found;
		});

		expect(labels).toStrictEqual([
			[[NOTE_CLASS, "Binary file"]],
			[[NOTE_CLASS, "Too large to show"]],
			[[NOTE_CLASS, "Whitespace only"]],
			[[NOTE_CLASS, "Made executable"]],
			[[NOTE_CLASS, "No longer executable"]],
			[],
		]);
	});

	it("orders the notes after Renamed from and before the stats", () =>
	{
		const {button} = renderHeader(
			{
				status: "added",
				prevPath: "src/old.png",
				binary: true,
				additions: 1,
				modeChange:
				{
					previous: "100644",
					next: "100755",
				},
			},
		);

		expect([...button.children].slice(3).map((child) => child.textContent)).toStrictEqual([
			"Renamed from old.png",
			"New file",
			"Binary file",
			"Made executable",
			"+11 added, 0 removed",
		]);
	});

	it("shows Renamed from as the basename within one directory and the full path across directories", () =>
	{
		const renamedFrom = (path: string, prevPath: string) =>
		{
			const {button} = renderHeader(
				{
					path,
					prevPath,
				},
			);
			const wrapper = button.children[3];
			const found = [wrapper?.textContent, wrapper?.lastElementChild?.getAttribute("title")];
			cleanup();
			return found;
		};

		expect([
			renamedFrom("src/a.png", "src/old.png"),
			renamedFrom("a.png", "old.png"),
			renamedFrom("src/a.png", "lib/old.png"),
			renamedFrom("src/a.png", "src/lib/old.png"),
			renamedFrom("src/a.png", "old.png"),
		]).toStrictEqual([
			["Renamed from old.png", "src/old.png"],
			["Renamed from old.png", "old.png"],
			["Renamed from lib/old.png", "lib/old.png"],
			["Renamed from src/lib/old.png", "src/lib/old.png"],
			["Renamed from old.png", "old.png"],
		]);
	});

	it("shows no stats at 0/0, like upstream `ws`", () =>
	{
		const {button} = renderHeader(
			{
				binary: true,
			},
		);

		expect(button.textContent).toBe("a.pngsrcBinary file");
	});

	it("renders upstream's `Os` > `ws` stats: ltr, aria-hidden non-zero sides and an sr-only summary", () =>
	{
		const stats = (additions: number, deletions: number) =>
		{
			const {button} = renderHeader(
				{
					additions,
					deletions,
				},
			);
			const html = button.querySelector(":scope > span.ms-auto")?.outerHTML;
			cleanup();
			return html;
		};

		expect(
			{
				both: stats(3, 1),
				additionsOnly: stats(5, 0),
				deletionsOnly: stats(0, 2),
			},
		).toStrictEqual(
			{
				both:
					'<span class="ms-auto flex shrink-0 items-center gap-[4px]">' +
					'<span dir="ltr" class="flex shrink-0 items-center gap-0.5 tabular-nums [font-feature-settings:\'case\'] text-body">' +
					'<span aria-hidden="true" class="text-diff-added">+3</span>' +
					'<span aria-hidden="true" class="text-diff-removed">−1</span>' +
					'<span class="sr-only">3 added, 1 removed</span></span></span>',
				additionsOnly:
					'<span class="ms-auto flex shrink-0 items-center gap-[4px]">' +
					'<span dir="ltr" class="flex shrink-0 items-center gap-0.5 tabular-nums [font-feature-settings:\'case\'] text-body">' +
					'<span aria-hidden="true" class="text-diff-added">+5</span>' +
					'<span class="sr-only">5 added, 0 removed</span></span></span>',
				deletionsOnly:
					'<span class="ms-auto flex shrink-0 items-center gap-[4px]">' +
					'<span dir="ltr" class="flex shrink-0 items-center gap-0.5 tabular-nums [font-feature-settings:\'case\'] text-body">' +
					'<span aria-hidden="true" class="text-diff-removed">−2</span>' +
					'<span class="sr-only">0 added, 2 removed</span></span></span>',
			},
		);
	});

	it("disables a bodyless header: aria-disabled, no aria-expanded, faded right chevron, no toggle", () =>
	{
		const {button, onToggle} = renderHeader(
			{
				binary: true,
				disabled: true,
			},
		);
		fireEvent.click(button);
		const chevron = button.firstElementChild;

		expect(
			{
				disabled: button.getAttribute("aria-disabled"),
				expanded: button.hasAttribute("aria-expanded"),
				cursor: button.classList.contains("aria-disabled:cursor-default"),
				bareHover: button.classList.contains("hover:bg-fill-ghost-hover"),
				gatedHover: button.classList.contains("not-aria-disabled:hover:bg-fill-ghost-hover"),
				faded: chevron?.classList.contains("opacity-40"),
				rightChevron: chevron?.querySelector("svg")?.classList.contains("lucide-chevron-right"),
				toggles: onToggle.mock.calls.length,
			},
		).toStrictEqual(
			{
				disabled: "true",
				expanded: false,
				cursor: true,
				bareHover: false,
				gatedHover: true,
				faded: true,
				rightChevron: true,
				toggles: 0,
			},
		);
	});
});
