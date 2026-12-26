import {codeFolding, foldedRanges, foldGutter, foldService, getIndentUnit} from "@codemirror/language";
import
{
	countColumn,
	type EditorSelection,
	type EditorState,
	type Extension,
	RangeSetBuilder,
	StateEffect,
	StateField,
	type Text,
	Transaction,
} from "@codemirror/state";
import
{
	BlockType,
	Decoration,
	type DecorationSet,
	EditorView,
	MatchDecorator,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import type {ThemedToken} from "@shikijs/core";

import {CODE_LINK, type CodeLinkOpener, HIDDEN_CONTROL, isCodeLink, isPathLink} from "../../lib/code-links";
import {type CssColorHit, scanCssColors} from "../../lib/css-color-chips";
import type {FindMatcher} from "../../lib/find-in-file";
import {shikiMarks} from "../../lib/shiki-cm-marks";
import {holdsPlatformModifier, isMacPlatform} from "../../lib/shortcuts/match";
import {viewOf} from "../../lib/view-of";

/** Upstream's code theme (`ͼ3w`, overridden by `ͼo`) and File editor decorations, in local tokens. */
export const sourceEditorThemeSpec =
{
	"&":
	{
		flex: "1 1 0%",
		minHeight: 0,
		height: "100%",
		backgroundColor: "var(--code-theme-bg, var(--color-surface-1))",
		color: "var(--code-theme-fg, var(--color-primary))",
	},
	"&.cm-focused":
	{
		outline: "none",
	},
	".cm-scroller":
	{
		fontFamily: "var(--font-mono)",
		lineHeight: "inherit",
		overflow: "auto",
	},
	".cm-content":
	{
		padding: "8px 0",
	},
	".cm-line":
	{
		padding: "0 12px 0 4px",
	},
	".cm-gutters":
	{
		backgroundColor: "inherit",
		color: "var(--muted-as-secondary)",
		border: "none",
	},
	".cm-gutters .cm-lineNumbers .cm-gutterElement":
	{
		padding: "0 10px 0 24px",
		minWidth: "2rem",
		cursor: "default",
		userSelect: "none",
	},
	// Upstream paints rgba(255,255,255,.05) on its dark theme; currentColor keeps light themes legible.
	".cm-activeLine":
	{
		backgroundColor: "color-mix(in srgb, currentColor 5%, transparent)",
	},
	".cm-activeLineGutter":
	{
		backgroundColor: "transparent",
		color: "var(--code-theme-fg, var(--color-primary))",
	},
	"&.cm-focused .cm-cursor":
	{
		borderLeftColor: "var(--code-theme-fg, var(--color-primary))",
	},
	".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground":
	{
		background: "rgba(0,153,255,.3)",
	},
	".cm-selectionMatch":
	{
		backgroundColor: "rgba(0,153,255,.14)",
	},
	":where(.cm-shikiItalic)":
	{
		fontStyle: "italic",
	},
	":where(.cm-shikiBold)":
	{
		fontWeight: "bold",
		fontVariationSettings: "normal",
	},
	":where(.cm-shikiUnderline)":
	{
		textDecoration: "underline",
	},
	":where(.cm-shikiStrikethrough)":
	{
		textDecoration: "line-through",
	},
	":where(.cm-shikiUnderline.cm-shikiStrikethrough)":
	{
		textDecoration: "underline line-through",
	},
	".cm-epitaxyJumpRange":
	{
		backgroundColor: "color-mix(in srgb, currentColor 8%, transparent)",
	},
	".cm-foldGutter .cm-gutterElement":
	{
		width: "12px",
		display: "flex",
		alignItems: "flex-start",
		justifyContent: "center",
		padding: 0,
	},
	".cm-foldGutter span":
	{
		display: "flex",
		alignItems: "center",
		height: "1lh",
		padding: 0,
		cursor: "pointer",
	},
	".cm-fold-open svg":
	{
		transform: "rotate(90deg)",
	},
	"@media (hover: hover) and (pointer: fine)":
	{
		".cm-fold-open":
		{
			opacity: 0,
			transition: "opacity var(--cds-dur-base, 150ms) var(--cds-ease-out)",
		},
		".cm-gutters:hover .cm-fold-open":
		{
			opacity: 1,
		},
	},
	"&.cm-focused .cm-activeLineGutter .cm-fold-open":
	{
		opacity: 1,
	},
	"@media (prefers-reduced-motion: reduce)":
	{
		".cm-fold-open":
		{
			transition: "none",
		},
	},
	"[data-reduce-motion=true] & .cm-fold-open":
	{
		transition: "none",
	},
	".cm-foldPlaceholder":
	{
		background: "transparent",
		border: "none",
		color: "var(--muted-as-secondary)",
		padding: "0 var(--cds-pad-xs, 4px)",
		cursor: "pointer",
	},
	".cm-epitaxyFindMatch:not(.cm-epitaxyFindMatch-active)":
	{
		backgroundColor: "rgba(255,213,0,.18)",
		borderRadius: "2px",
	},
	".cm-epitaxyFindMatch-active":
	{
		backgroundColor: "rgba(255,213,0,.55)",
		borderRadius: "2px",
		color: "#000",
		outline: "1px solid color-mix(in srgb, currentColor 60%, transparent)",
		outlineOffset: "-1px",
	},
	".cm-line .cm-epitaxyFindMatch-active span":
	{
		color: "#000",
	},
	".cm-epitaxyBracketPair0, .cm-epitaxyBracketPair0 span":
	{
		color: "rgb(255,208,20)",
	},
	".cm-epitaxyBracketPair1, .cm-epitaxyBracketPair1 span":
	{
		color: "rgb(243,192,211)",
	},
	".cm-epitaxyBracketPair2, .cm-epitaxyBracketPair2 span":
	{
		color: "rgb(59,189,140)",
	},
	"&.cm-focused .cm-matchingBracket":
	{
		backgroundColor: "rgba(0,153,255,.14)",
		outline: "1px solid color-mix(in srgb, currentColor 45%, transparent)",
		outlineOffset: "-1px",
	},
	".cm-highlightSpace":
	{
		backgroundImage:
			"radial-gradient(circle, color-mix(in srgb, currentColor 25%, transparent 75%) 1px, transparent 1.25px)",
	},
	// A data-URI svg can't read currentColor, so the tab arrow keeps CodeMirror's stroke.
	".cm-highlightTab":
	{
		backgroundPosition: "left center",
	},
} satisfies Parameters<typeof EditorView.theme>[0];

export const sourceEditorTheme = EditorView.theme(sourceEditorThemeSpec);

/* ---------- Shiki syntax colors ---------- */

interface ShikiState
{
	marks: DecorationSet;
	/** Comment, string and regex token ranges, whose brackets are text rather than code. */
	nonCode: DecorationSet;
}

const setShikiMarks = StateEffect.define<ShikiState>();

const noShikiState: ShikiState =
{
	marks: Decoration.none,
	nonCode: Decoration.none,
};

const shikiField = StateField.define<ShikiState>(
	{
		create: () => noShikiState,
		update: (state, tr) =>
		{
			for (const effect of tr.effects)
			{
				if (effect.is(setShikiMarks)) return effect.value;
			}
			return tr.docChanged
				?
					{
						marks: state.marks.map(tr.changes),
						nonCode: state.nonCode.map(tr.changes),
					}
				: state;
		},
		provide: (field) => EditorView.decorations.from(field, (state) => state.marks),
	},
);

/** Shiki's `includeExplanation: "tokenType"` types (vscode-textmate's StandardTokenType) for comments, strings and regexes. */
const NON_CODE_TOKEN_TYPES = new Set([1, 2, 3]);

const nonCodeMark = Decoration.mark({});

/** The ranges of comment, string and regex tokens, from Shiki's tokenType explanation. */
function nonCodeRanges(doc: Text, tokens: readonly (readonly ThemedToken[])[]): DecorationSet
{
	const builder = new RangeSetBuilder<Decoration>();
	tokens.forEach((line, index) =>
	{
		let from = doc.line(index + 1).from;
		for (const token of line)
		{
			const to = from + token.content.length;
			if (token.type !== undefined && NON_CODE_TOKEN_TYPES.has(token.type) && to > from && to <= doc.length)
				builder.add(from, to, nonCodeMark);
			from = to;
		}
	});
	return builder.finish();
}

/** The Shiki marks for `tokens` over `doc`, dropped when the tokens don't fit the document. */
export function shikiUpdate(
	doc: Text,
	tokens: readonly (readonly ThemedToken[])[] | null | undefined,
):
{
	effect: StateEffect<ShikiState>;
	palette: string[];
}
{
	if (!tokens || tokens.length > doc.lines)
	{
		return {
			effect: setShikiMarks.of(noShikiState),
			palette: [],
		};
	}
	const lineStarts = tokens.map((_, index) => doc.line(index + 1).from);
	const {decorations, palette} = shikiMarks(tokens, lineStarts);
	const builder = new RangeSetBuilder<Decoration>();
	for (const mark of decorations)
	{
		if (mark.to <= doc.length)
			builder.add(
				mark.from,
				mark.to,
				Decoration.mark(
					{
						class: mark.class,
					},
				),
			);
	}
	return {
		effect: setShikiMarks.of(
			{
				marks: builder.finish(),
				nonCode: nonCodeRanges(doc, tokens),
			},
		),
		palette,
	};
}

/** Upstream's per-theme `:where(.cm-shikiColorN)` rules. */
export function shikiPaletteTheme(palette: readonly string[]): Extension
{
	if (palette.length === 0) return [];
	return EditorView.theme(
		Object.fromEntries(
			palette.map((color, index) => [
				`:where(.cm-shikiColor${index + 1})`,
				{
					color,
				},
			]),
		),
	);
}

export const shikiExtension: Extension = shikiField;

/* ---------- Jump range (deep-linked lines) ---------- */

export interface LineRange
{
	line: number;
	endLine: number;
}

export const setJumpRange = StateEffect.define<LineRange | null>();

const jumpLine = Decoration.line(
	{
		class: "cm-epitaxyJumpRange",
	},
);

function updateLineRange(ranges: DecorationSet, tr: Transaction, setRange: typeof setJumpRange): DecorationSet
{
	for (const effect of tr.effects)
	{
		if (!effect.is(setRange)) continue;
		if (effect.value === null) return Decoration.none;
		const {doc} = tr.state;
		const builder = new RangeSetBuilder<Decoration>();
		const last = Math.min(effect.value.endLine, doc.lines);
		for (let number = effect.value.line; number <= last; number += 1)
		{
			const from = doc.line(number).from;
			builder.add(from, from, jumpLine);
		}
		return builder.finish();
	}
	return tr.docChanged ? ranges.map(tr.changes) : ranges;
}

export const jumpRangeExtension: Extension = StateField.define<DecorationSet>(
	{
		create: () => Decoration.none,
		update: (ranges, tr) => updateLineRange(ranges, tr, setJumpRange),
		provide: (field) => EditorView.decorations.from(field),
	},
);

/** The active multi-line comment's lines, painted like a jump range (upstream `Dd`). */
export const setCommentRange = StateEffect.define<LineRange | null>();

/** Hidden while anything is selected, whose own background would be hard to tell apart. */
export const commentRangeExtension: Extension = StateField.define<DecorationSet>(
	{
		create: () => Decoration.none,
		update: (ranges, tr) => updateLineRange(ranges, tr, setCommentRange),
		provide: (field) =>
			EditorView.decorations.compute([field, "selection"], (state) =>
				state.selection.ranges.some((range) => !range.empty) ? Decoration.none : state.field(field),
			),
	},
);

/* ---------- Find in file ---------- */

export interface FindHighlight
{
	matcher: FindMatcher;
	/** Zero-based index of the active match, counted line by line like `scanFileFind`, or -1 for none. */
	active: number;
	/** Changes whenever the active match should scroll into view. */
	nonce: number;
}

/** Every match in `doc`, matched per line so the order agrees with `scanFileFind`. */
export function findRanges(
	doc: Text,
	matcher: FindMatcher,
):
{
	from: number;
	to: number;
}[]
{
	const ranges:
	{
		from: number;
		to: number;
	}[] = [];
	for (let number = 1; number <= doc.lines; number += 1)
	{
		const line = doc.line(number);
		for (const [start, end] of matcher(line.text))
		{
			ranges.push(
				{
					from: line.from + start,
					to: line.from + end,
				},
			);
		}
	}
	return ranges;
}

const findMark = Decoration.mark(
	{
		class: "cm-epitaxyFindMatch",
	},
);
const activeFindMark = Decoration.mark(
	{
		class: "cm-epitaxyFindMatch cm-epitaxyFindMatch-active",
	},
);

export const setFindHighlight = StateEffect.define<FindHighlight | null>();

function findDecorations(state: EditorState, highlight: FindHighlight | null): DecorationSet
{
	if (highlight === null) return Decoration.none;
	const builder = new RangeSetBuilder<Decoration>();
	findRanges(state.doc, highlight.matcher).forEach((range, index) =>
	{
		builder.add(range.from, range.to, index === highlight.active ? activeFindMark : findMark);
	});
	return builder.finish();
}

const findField = StateField.define<
{
	highlight: FindHighlight | null;
	decorations: DecorationSet;
}>(
	{
		create: () => (
		{
			highlight: null,
			decorations: Decoration.none,
		}),
		update: (value, tr) =>
		{
			let highlight = value.highlight;
			let changed = tr.docChanged;
			for (const effect of tr.effects)
			{
				if (effect.is(setFindHighlight))
				{
					highlight = effect.value;
					changed = true;
				}
			}
			return changed
				?
					{
						highlight,
						decorations: findDecorations(tr.state, highlight),
					}
				: value;
		},
		provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
	},
);

export const findExtension: Extension = findField;

/* ---------- Folding ---------- */

function headingLevel(text: string): number
{
	return /^(#{1,6})(?:\s|$)/.exec(text)?.[1]?.length ?? 0;
}

/** A markdown heading folds to the line before the next heading of its level or higher. */
const markdownFolds = foldService.of((state, lineStart) =>
{
	const {doc} = state;
	const line = doc.lineAt(lineStart);
	const level = headingLevel(line.text);
	if (level === 0) return null;
	let last = line.number;
	for (let number = line.number + 1; number <= doc.lines; number += 1)
	{
		const text = doc.line(number).text;
		const nextLevel = headingLevel(text);
		if (nextLevel > 0 && nextLevel <= level) break;
		if (text.trim() !== "") last = number;
	}
	return last === line.number
		? null
		:
			{
				from: line.to,
				to: doc.line(last).to,
			};
});

function indentOf(text: string, tabSize: number): number
{
	return countColumn(/^\s*/.exec(text)?.[0] ?? "", tabSize);
}

/** A line folds over the following lines indented deeper than it, ignoring blank lines. */
const indentFolds = foldService.of((state, lineStart) =>
{
	const {doc} = state;
	const line = doc.lineAt(lineStart);
	if (line.text.trim() === "") return null;
	const indent = indentOf(line.text, state.tabSize);
	let last = line.number;
	for (let number = line.number + 1; number <= doc.lines; number += 1)
	{
		const text = doc.line(number).text;
		if (text.trim() === "") continue;
		if (indentOf(text, state.tabSize) <= indent) break;
		last = number;
	}
	return last === line.number
		? null
		:
			{
				from: line.to,
				to: doc.line(last).to,
			};
});

const SVG_NS = "http://www.w3.org/2000/svg";

/** Upstream's 12px fold chevron, rotated 90° while the range is open. */
function foldMarker(open: boolean): HTMLElement
{
	const marker = document.createElement("span");
	marker.className = open ? "cm-fold-open" : "cm-fold-closed";
	marker.title = open ? "Fold line" : "Unfold line";
	const svg = document.createElementNS(SVG_NS, "svg");
	for (const [name, value] of Object.entries(
		{
			viewBox: "0 0 16 16",
			width: "12px",
			height: "12",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "1.33",
			"stroke-linecap": "round",
			"stroke-linejoin": "round",
			"aria-hidden": "true",
		},
	))
	{
		svg.setAttribute(name, value);
	}
	const path = document.createElementNS(SVG_NS, "path");
	path.setAttribute("d", "M6 4L10 8L6 12");
	svg.append(path);
	marker.append(svg);
	return marker;
}

function foldPlaceholder(_view: EditorView, onclick: (event: Event) => void): HTMLElement
{
	const placeholder = document.createElement("span");
	placeholder.className = "cm-foldPlaceholder";
	placeholder.setAttribute("aria-label", "Folded code");
	placeholder.title = "Unfold";
	placeholder.contentEditable = "false";
	placeholder.textContent = "…";
	placeholder.addEventListener("click", onclick);
	return placeholder;
}

/** The fold gutter and placeholder, folding markdown by heading and code by indentation. */
export function foldingExtension(language: string | null | undefined): Extension
{
	return [
		language === "markdown" ? markdownFolds : indentFolds,
		codeFolding(
			{
				placeholderDOM: foldPlaceholder,
			},
		),
		foldGutter(
			{
				markerDOM: foldMarker,
			},
		),
	];
}

/* ---------- Bracket pair colors ---------- */

const OPENERS: Record<string, string> =
{
	"(": ")",
	"[": "]",
	"{": "}",
};
const CLOSERS = new Set(Object.values(OPENERS));

const bracketMarks = [0, 1, 2].map((depth) =>
	Decoration.mark(
		{
			class: `cm-epitaxyBracketPair${depth}`,
		},
	),
);

/**
 * Upstream's bracket pair colorizer: depth % 3 colors over the viewport, scanning from the top for depth.
 * Like upstream's syntax-tree walk, brackets inside Shiki's comment, string and regex tokens are not code.
 */
function bracketDecorations(view: EditorView): DecorationSet
{
	const {from: viewFrom, to: viewTo} = view.viewport;
	const builder = new RangeSetBuilder<Decoration>();
	const nonCode = (view.state.field(shikiField, false) ?? noShikiState).nonCode.iter();
	const isCode = (at: number): boolean =>
	{
		while (nonCode.value !== null && nonCode.to <= at) nonCode.next();
		return nonCode.value === null || at < nonCode.from;
	};
	const stack:
	{
		closer: string;
		depth: number;
	}[] = [];
	let position = 0;
	for (const iterator = view.state.doc.iterRange(0, viewTo); !iterator.next().done;)
	{
		const text = iterator.value;
		if (!iterator.lineBreak)
		{
			for (let index = 0; index < text.length; index += 1)
			{
				const char = text.charAt(index);
				const at = position + index;
				if (!(char in OPENERS || CLOSERS.has(char)) || !isCode(at)) continue;
				const closer = OPENERS[char];
				let depth: number | null = null;
				if (closer !== undefined)
				{
					depth = stack.length;
					stack.push(
						{
							closer,
							depth,
						},
					);
				}
				else if (CLOSERS.has(char) && stack.at(-1)?.closer === char)
				{
					depth = stack.pop()?.depth ?? null;
				}
				const mark = depth === null ? undefined : bracketMarks[depth % 3];
				if (mark !== undefined && at >= viewFrom) builder.add(at, at + 1, mark);
			}
		}
		position += text.length;
	}
	return builder.finish();
}

const bracketPairPlugin = ViewPlugin.fromClass(
	class
	{
		decorations: DecorationSet;

		constructor(view: EditorView)
		{
			this.decorations = bracketDecorations(view);
		}

		update(update: ViewUpdate)
		{
			const shikiChanged = update.startState.field(shikiField, false) !== update.state.field(shikiField, false);
			if (update.docChanged || update.viewportChanged || shikiChanged)
				this.decorations = bracketDecorations(update.view);
		}
	},
	{
		decorations: (plugin) => plugin.decorations,
	},
);

/** Languages whose brackets are prose, not code tokens; upstream's tree-walking colorizer finds no bracket nodes there. */
const PROSE_LANGUAGES = new Set(["markdown", "mdx", "plaintext", "text", "txt"]);

/** Bracket pair colors for code languages only; markdown and unknown-language files get none, like upstream. */
export function bracketPairColors(language: string | null | undefined): Extension
{
	return language && !PROSE_LANGUAGES.has(language) ? bracketPairPlugin : [];
}

/* ---------- Indent guides ---------- */

/** Upstream's `q`: no indent, for blank lines and lines past the document. */
const NO_INDENT = -1;
/** Only this many leading characters are scanned for indentation. */
const MAX_INDENT_SCAN = 1000;
/** How far a blank line looks up and down for a non-blank neighbour. */
const MAX_BLANK_SEARCH = 100;
/** Levels are computed and cached in chunks of this many lines. */
const LEVEL_CHUNK = 200;
/** Lines deeper than this keep the plain guides even inside the active block. */
const MAX_ACTIVE_LEVEL = 64;
const GUIDE_COLOR = "var(--epitaxy-indent-guide, color-mix(in srgb, currentColor 14%, transparent))";
const ACTIVE_GUIDE_COLOR = "var(--epitaxy-indent-guide-active, color-mix(in srgb, currentColor 40%, transparent))";

interface IndentedLine
{
	number: number;
	columns: number;
}

/** The leading indentation in columns, or NO_INDENT for a blank or whitespace-only line. */
function leadingColumns(text: string, tabSize: number): number
{
	let columns = 0;
	const end = Math.min(text.length, MAX_INDENT_SCAN);
	for (let index = 0; index < end; index += 1)
	{
		const code = text.charCodeAt(index);
		if (code === 32) columns += 1;
		else if (code === 9) columns += tabSize - (columns % tabSize);
		else return columns;
	}
	return NO_INDENT;
}

/** The nearest non-blank line from `start` in `direction`, or the last line looked at with NO_INDENT. */
function nearestIndented(doc: Text, start: number, direction: 1 | -1, tabSize: number): IndentedLine
{
	let number = start;
	for (let step = 1; step <= MAX_BLANK_SEARCH; step += 1)
	{
		const candidate = start + direction * step;
		if (candidate < 1 || candidate > doc.lines) break;
		number = candidate;
		const columns = leadingColumns(doc.line(candidate).text, tabSize);
		if (columns !== NO_INDENT)
			return {
				number,
				columns,
			};
	}
	return {
		number,
		columns: NO_INDENT,
	};
}

/** Guide levels for lines `first..last`; blank lines borrow from the non-blank lines around them. */
function chunkLevels(doc: Text, first: number, last: number, tabSize: number, unit: number): number[]
{
	const levels: number[] = [];
	let above = nearestIndented(doc, first, -1, tabSize);
	let below: IndentedLine | null = null;
	for (let number = first; number <= last; number += 1)
	{
		const columns = leadingColumns(doc.line(number).text, tabSize);
		if (columns !== NO_INDENT)
		{
			above =
			{
				number,
				columns,
			};
			below = null;
			levels.push(Math.ceil(columns / unit));
			continue;
		}
		below ??=
			above.columns === NO_INDENT
				?
					{
						number: 0,
						columns: NO_INDENT,
					}
				: nearestIndented(doc, above.number, 1, tabSize);
		if (below.columns === NO_INDENT) levels.push(0);
		else if (above.columns === below.columns) levels.push(Math.ceil(above.columns / unit));
		else levels.push(1 + Math.floor(Math.min(above.columns, below.columns) / unit));
	}
	return levels;
}

type LevelOf = (line: number) => number;

/** A lazy, chunk-cached line number to guide level lookup for `state`. */
function levelLookup(state: EditorState): LevelOf
{
	const {doc, tabSize} = state;
	const unit = getIndentUnit(state);
	const chunks = new Map<number, number[]>();
	return (line) =>
	{
		if (line < 1 || line > doc.lines) return NO_INDENT;
		const start = line - ((line - 1) % LEVEL_CHUNK);
		let levels = chunks.get(start);
		if (!levels)
		{
			levels = chunkLevels(doc, start, Math.min(doc.lines, start + LEVEL_CHUNK - 1), tabSize, unit);
			chunks.set(start, levels);
		}
		return levels[line - start] ?? NO_INDENT;
	};
}

interface ActiveBlock
{
	first: number;
	last: number;
	level: number;
}

/**
 * The block whose guide holds the caret: the caret line's level, one deeper when the caret sits
 * on a block opener or closer, extended through neighbouring lines at least that deep.
 */
function activeBlock(
	levelOf: LevelOf,
	caret: number,
	top: number,
	bottom: number,
	previous: ActiveBlock | null,
): ActiveBlock | null
{
	let level = levelOf(caret);
	let anchor = caret;
	if (levelOf(caret + 1) === level + 1)
	{
		level += 1;
		anchor = caret + 1;
	}
	else if (levelOf(caret - 1) === level + 1)
	{
		level += 1;
		anchor = caret - 1;
	}
	if (level <= 0) return null;
	const reuse = previous?.level === level && anchor >= previous.first && anchor <= previous.last;
	let first = reuse ? previous.first : anchor;
	let last = reuse ? previous.last : anchor;
	while (first > top && levelOf(first - 1) >= level) first -= 1;
	while (last < bottom && levelOf(last + 1) >= level) last += 1;
	return {
		first,
		last,
		level,
	};
}

function caretLine(state: EditorState): number
{
	return state.doc.lineAt(state.selection.main.head).number;
}

function viewActiveBlock(view: EditorView, levelOf: LevelOf, previous: ActiveBlock | null): ActiveBlock | null
{
	const {doc} = view.state;
	return activeBlock(
		levelOf,
		caretLine(view.state),
		doc.lineAt(view.viewport.from).number,
		doc.lineAt(view.viewport.to).number,
		previous,
	);
}

/** One 1px stop per level, with the active level's guide in the active color. */
function activeGuidesImage(level: number, activeLevel: number, unit: number): string
{
	const stops: string[] = [];
	for (let index = 0; index < level; index += 1)
	{
		const color = index === activeLevel - 1 ? ACTIVE_GUIDE_COLOR : GUIDE_COLOR;
		const start = `${index * unit}ch`;
		const end = `calc(${start} + 1px)`;
		stops.push(`transparent ${start}`, `${color} ${start} ${end}`, `transparent ${end}`);
	}
	return `linear-gradient(to right,${stops.join(",")})`;
}

function guideDecorations(view: EditorView, levelOf: LevelOf, active: ActiveBlock | null): DecorationSet
{
	const {doc} = view.state;
	const unit = getIndentUnit(view.state);
	const builder = new RangeSetBuilder<Decoration>();
	const plain = new Map<number, Decoration>();
	const highlighted = new Map<number, Decoration>();
	for (const {from, to} of view.visibleRanges)
	{
		const last = doc.lineAt(to).number;
		for (let number = doc.lineAt(from).number; number <= last; number += 1)
		{
			const level = levelOf(number);
			if (level <= 0) continue;
			let decoration = plain.get(level);
			if (!decoration)
			{
				decoration = Decoration.line(
					{
						class: "cm-epitaxyIndentGuides",
						attributes:
						{
							style: `--epitaxy-indent-unit:${unit}ch;--epitaxy-indent-guides-width:${(level - 1) * unit + 1}ch`,
						},
					},
				);
				plain.set(level, decoration);
			}
			if (active && number >= active.first && number <= active.last && level <= MAX_ACTIVE_LEVEL)
			{
				let activeDecoration = highlighted.get(level);
				if (!activeDecoration)
				{
					activeDecoration = Decoration.line(
						{
							class: "cm-epitaxyIndentGuides",
							attributes:
							{
								style: `--epitaxy-indent-guides-width:${(level - 1) * unit + 1}ch;background-image:${activeGuidesImage(level, active.level, unit)}`,
							},
						},
					);
					highlighted.set(level, activeDecoration);
				}
				decoration = activeDecoration;
			}
			const {from: lineStart} = doc.line(number);
			builder.add(lineStart, lineStart, decoration);
		}
	}
	return builder.finish();
}

const indentGuidesPlugin = ViewPlugin.fromClass(
	class
	{
		levelOf: LevelOf;
		active: ActiveBlock | null;
		decorations: DecorationSet;

		constructor(view: EditorView)
		{
			this.levelOf = levelLookup(view.state);
			this.active = viewActiveBlock(view, this.levelOf, null);
			this.decorations = guideDecorations(view, this.levelOf, this.active);
		}

		update(update: ViewUpdate)
		{
			const relevel =
				update.docChanged ||
				update.startState.tabSize !== update.state.tabSize ||
				getIndentUnit(update.startState) !== getIndentUnit(update.state);
			if (relevel) this.levelOf = levelLookup(update.state);
			const previous = this.active;
			if (relevel || update.viewportChanged || caretLine(update.startState) !== caretLine(update.state))
				this.active = viewActiveBlock(update.view, this.levelOf, relevel ? null : previous);
			if (
				relevel ||
				update.viewportChanged ||
				this.active?.level !== previous?.level ||
				this.active?.first !== previous?.first ||
				this.active?.last !== previous?.last
			)
				this.decorations = guideDecorations(update.view, this.levelOf, this.active);
		}
	},
	{
		decorations: (plugin) => plugin.decorations,
	},
);

const indentGuidesTheme = EditorView.baseTheme(
	{
		".cm-epitaxyIndentGuides":
		{
			backgroundImage: `repeating-linear-gradient(to right, ${GUIDE_COLOR} 0 1px, transparent 1px var(--epitaxy-indent-unit))`,
			backgroundSize: "var(--epitaxy-indent-guides-width) 100%",
			backgroundRepeat: "no-repeat",
			backgroundOrigin: "content-box",
		},
		"@supports (height: 1lh)":
		{
			".cm-epitaxyIndentGuides":
			{
				backgroundSize: "var(--epitaxy-indent-guides-width) 1lh",
			},
		},
	},
);

/** Upstream's indent guides (`oa()`, chunk cbd02b8f2): 1px guides per indent level, the caret's block at 40%. */
export function indentGuides(): Extension
{
	return [indentGuidesPlugin, indentGuidesTheme];
}

/** A line's hanging indent in columns; a whitespace run past the scan limit still indents fully. */
function hangingColumns(text: string, tabSize: number): number
{
	const columns = leadingColumns(text, tabSize);
	if (columns !== NO_INDENT || text.length <= MAX_INDENT_SCAN) return columns;
	return text.trim() === "" ? NO_INDENT : MAX_INDENT_SCAN;
}

function hangingIndentDecorations(view: EditorView): DecorationSet
{
	const {doc, tabSize} = view.state;
	const builder = new RangeSetBuilder<Decoration>();
	const byColumns = new Map<number, Decoration>();
	for (const {from, to} of view.visibleRanges)
	{
		const last = doc.lineAt(to).number;
		for (let number = doc.lineAt(from).number; number <= last; number += 1)
		{
			const line = doc.line(number);
			const columns = hangingColumns(line.text, tabSize);
			if (columns <= 0) continue;
			let decoration = byColumns.get(columns);
			if (!decoration)
			{
				decoration = Decoration.line(
					{
						class: "cm-epitaxyHangingIndent",
						attributes:
						{
							style: `--epitaxy-hanging-indent:${columns}`,
						},
					},
				);
				byColumns.set(columns, decoration);
			}
			builder.add(line.from, line.from, decoration);
		}
	}
	return builder.finish();
}

const hangingIndentPlugin = ViewPlugin.fromClass(
	class
	{
		decorations: DecorationSet;

		constructor(view: EditorView)
		{
			this.decorations = hangingIndentDecorations(view);
		}

		update(update: ViewUpdate)
		{
			if (update.docChanged || update.viewportChanged || update.startState.tabSize !== update.state.tabSize)
				this.decorations = hangingIndentDecorations(update.view);
		}
	},
	{
		decorations: (plugin) => plugin.decorations,
	},
);

/** The 4px and 12px are `.cm-line`'s start and end padding in `sourceEditorTheme`. */
const hangingIndentTheme = EditorView.baseTheme(
	{
		".cm-epitaxyHangingIndentContainer":
		{
			containerType: "inline-size",
		},
		".cm-epitaxyHangingIndent":
		{
			textIndent: "min((100cqi - 4px - 12px) / 2, var(--epitaxy-hanging-indent) * 1ch) hanging",
		},
		".cm-epitaxyHangingIndent.cm-epitaxyIndentGuides":
		{
			backgroundSize:
				"var(--epitaxy-indent-guides-width) max(1lh, min(100%, ((100cqi - 16px) / 2 - var(--epitaxy-indent-guides-width)) * 999))",
		},
	},
);

/**
 * Upstream's wrapped-line hanging indent (`fa()`, chunk cbd02b8f2): continuation rows start under
 * the line's indent, capped at half the text width.
 */
export function hangingIndent(): Extension
{
	return [
		hangingIndentPlugin,
		EditorView.contentAttributes.of(
			{
				class: "cm-epitaxyHangingIndentContainer",
			},
		),
		hangingIndentTheme,
	];
}

/* ---------- CSS color chips ---------- */

type ColorHits = ReadonlyMap<number, readonly CssColorHit[]>;

const COLOR_RESCAN_MILLISECONDS = 300;

const rescanColors = StateEffect.define();

function colorHits(doc: Text): ColorHits
{
	return scanCssColors(doc.toJSON(), (property, value) => CSS.supports(property, value));
}

/** One color fills the swatch; two split it down the middle. */
function chipGradient([first, second = first]: readonly string[]): string
{
	return `linear-gradient(90deg,${first} 50%,${second} 0)`;
}

/** Marks the first character of each color literal in the visible lines; the theme draws the swatch before it. */
function colorChipDecorations(view: EditorView, hits: ColorHits): DecorationSet
{
	const {doc} = view.state;
	const builder = new RangeSetBuilder<Decoration>();
	let number = 1;
	for (const {from, to} of view.visibleRanges)
	{
		const last = doc.lineAt(to).number;
		// Two visible ranges can share a line, around a fold.
		for (number = Math.max(number, doc.lineAt(from).number); number <= last; number += 1)
		{
			for (const {column, colors} of hits.get(number) ?? [])
			{
				const start = doc.line(number).from + column;
				builder.add(
					start,
					start + 1,
					Decoration.mark(
						{
							attributes:
							{
								"data-color-chip": "",
								style: `--diff-color-chip:${chipGradient(colors)}`,
							},
						},
					),
				);
			}
		}
	}
	return builder.finish();
}

function isUserEdit(transaction: Transaction): boolean
{
	return (
		transaction.docChanged && ["input", "delete", "undo", "redo"].some((event) => transaction.isUserEvent(event))
	);
}

const colorChipsPlugin = ViewPlugin.fromClass(
	class
	{
		/** Null while an edit waits for its rescan. */
		hits: ColorHits | null;
		decorations: DecorationSet;
		rescanTimer: ReturnType<typeof setTimeout> | undefined;

		constructor(view: EditorView)
		{
			const hits = colorHits(view.state.doc);
			this.hits = hits;
			this.decorations = colorChipDecorations(view, hits);
		}

		update(update: ViewUpdate)
		{
			const {view, state, transactions} = update;
			if (transactions.some(isUserEdit) && !update.viewportMoved)
			{
				this.decorations = this.decorations.map(update.changes);
				this.hits = null;
				clearTimeout(this.rescanTimer);
				this.rescanTimer = setTimeout(() =>
				{
					view.dispatch(
						{
							effects: rescanColors.of(null),
						},
					);
				}, COLOR_RESCAN_MILLISECONDS);
				return;
			}
			const rescan = transactions.some(({effects}) => effects.some((effect) => effect.is(rescanColors)));
			if (!update.docChanged && !update.viewportChanged && !rescan) return;
			clearTimeout(this.rescanTimer);
			const hits = update.docChanged || this.hits === null ? colorHits(state.doc) : this.hits;
			this.hits = hits;
			this.decorations = colorChipDecorations(view, hits);
		}

		destroy()
		{
			clearTimeout(this.rescanTimer);
		}
	},
	{
		decorations: (plugin) => plugin.decorations,
	},
);

const CHIP_SIZE = "round(.77em,1px)";

/** The swatch takes about two character cells, with a checkerboard showing through translucent colors. */
const colorChipsTheme = EditorView.baseTheme(
	{
		[`@supports (width:${CHIP_SIZE})`]:
		{
			"[data-color-chip]":
			{
				whiteSpace: "nowrap",
			},
			"[data-color-chip]::before":
			{
				content: '""',
				display: "inline-block",
				boxSizing: "border-box",
				width: CHIP_SIZE,
				height: CHIP_SIZE,
				marginInline: `calc(1ch - ${CHIP_SIZE}/2)`,
				verticalAlign: "-1px",
				border: "1px solid color-mix(in srgb,var(--code-theme-fg, currentColor) 40%,transparent)",
				borderRadius: "2px",
				background:
					"var(--diff-color-chip) padding-box,repeating-conic-gradient(#999 0 25%,#fff 0 50%) 0 0/6px 6px padding-box",
				forcedColorAdjust: "none",
			},
		},
	},
);

/** Upstream's color swatches in CSS source (`Gr()`, chunk cbd02b8f2), rescanned 300ms after the last edit. */
export function colorChips(): Extension
{
	return [colorChipsPlugin, colorChipsTheme];
}

/* ---------- Code links ---------- */

/** Where each line's first hidden control character is, or -1, by the line's start. */
const hiddenControls = new WeakMap<Text, Map<number, number>>();

/** Whether a hidden control character comes before `end` on its line. */
function followsHiddenControl(doc: Text, end: number): boolean
{
	const line = doc.lineAt(end);
	const offsets = hiddenControls.get(doc) ?? new Map<number, number>();
	hiddenControls.set(doc, offsets);
	const offset = offsets.get(line.from) ?? line.text.search(HIDDEN_CONTROL);
	offsets.set(line.from, offset);
	return offset >= 0 && line.from + offset < end;
}

const LINK_ATTRIBUTE = "data-code-link";

const codeLinkDecorator = new MatchDecorator(
	{
		regexp: CODE_LINK,
		decoration: ([link], {state}, position) =>
			isCodeLink(link) && !followsHiddenControl(state.doc, position + link.length)
				? Decoration.mark(
						{
							attributes:
							{
								[LINK_ATTRIBUTE]: link,
							},
						},
					)
				: null,
	},
);

/** On the scroller while the modifier is held: `"urls"`, or `"all"` when the hovered path leads to a file. */
const LIVE_LINKS_ATTRIBUTE = "data-live-code-links";
/** How far, in pixels, the pointer may move between press and release and still click. */
const CLICK_TOLERANCE = 3;

const codeLinksTheme = EditorView.baseTheme(
	{
		"@media (hover: hover)":
		{
			[`.cm-scroller[${LIVE_LINKS_ATTRIBUTE}="all"] [${LINK_ATTRIBUTE}]:hover, .cm-scroller[${LIVE_LINKS_ATTRIBUTE}] [${LINK_ATTRIBUTE}^="http" i]:hover`]:
				{
					textDecoration: "underline",
					cursor: "pointer",
				},
		},
	},
);

function linkUnder({target}: MouseEvent): string | null
{
	return target instanceof viewOf(target).Element
		? (target.closest(`[${LINK_ATTRIBUTE}]`)?.getAttribute(LINK_ATTRIBUTE) ?? null)
		: null;
}

/** A modified press on a link, which opens it if the release makes it a click. */
interface LinkPress
{
	link: string;
	before: EditorState;
	x: number;
	y: number;
}

class CodeLinks
{
	decorations: DecorationSet;
	private press: LinkPress | null = null;
	private release: AbortController | null = null;
	private keyListeners: AbortController | null = null;
	/** The selection the last click left, and how many clicks started from another one. */
	private left: EditorSelection | null = null;
	private streak = 0;
	private modifierHeld = false;
	private hoveredPath: string | null = null;
	/** Whether {@link hoveredPath} leads to a file. */
	private found = false;
	private checking = false;

	constructor(
		private readonly view: EditorView,
		private readonly getOpener: () => CodeLinkOpener | undefined,
	)
	{
		this.decorations = codeLinkDecorator.createDeco(view);
	}

	update({docChanged, viewportChanged, view}: ViewUpdate): void
	{
		if (docChanged || viewportChanged) this.decorations = codeLinkDecorator.createDeco(view);
	}

	destroy(): void
	{
		this.release?.abort();
		this.keyListeners?.abort();
		this.noteModifier(false);
	}

	private opens(link: string): boolean
	{
		const opener = this.getOpener();
		return opener !== undefined && (opener.opensPaths || !isPathLink(link));
	}

	/** Shows whether links are live, and follows the modifier from here on. */
	pointerMoved(event: MouseEvent): void
	{
		this.noteModifier(holdsPlatformModifier(event));
		if (this.keyListeners) return;
		this.keyListeners = new AbortController();
		const editorWindow = viewOf(this.view.dom);
		const options =
		{
			signal: this.keyListeners.signal,
			capture: true,
		};
		const onKey = (key: KeyboardEvent) =>
		{
			this.noteModifier(holdsPlatformModifier(key));
		};
		editorWindow.addEventListener("keydown", onKey, options);
		editorWindow.addEventListener("keyup", onKey, options);
		editorWindow.addEventListener(
			"blur",
			() =>
			{
				this.noteModifier(false);
			},
			options,
		);
	}

	private noteModifier(held: boolean): void
	{
		if (held !== this.modifierHeld)
		{
			this.modifierHeld = held;
			this.found = false;
			this.checkPath();
		}
		this.showLive();
	}

	private showLive(): void
	{
		const {scrollDOM} = this.view;
		const opener = this.modifierHeld ? this.getOpener() : undefined;
		if (!opener)
		{
			scrollDOM.removeAttribute(LIVE_LINKS_ATTRIBUTE);
			return;
		}
		scrollDOM.setAttribute(LIVE_LINKS_ATTRIBUTE, opener.opensPaths && this.found ? "all" : "urls");
	}

	hover(link: string | null): void
	{
		const path = link !== null && isPathLink(link) ? link : null;
		if (path === this.hoveredPath) return;
		this.hoveredPath = path;
		this.found = false;
		this.showLive();
		this.checkPath();
	}

	/** Asks whether the hovered path leads to a file, one question at a time. */
	private checkPath(): void
	{
		const path = this.hoveredPath;
		const findsPath = this.getOpener()?.findsPath;
		if (path === null || !this.modifierHeld || !findsPath || this.checking) return;
		this.checking = true;
		void findsPath(path)
			.catch(() => false)
			.then((found) =>
			{
				this.checking = false;
				if (this.hoveredPath !== path || this.getOpener()?.findsPath !== findsPath)
				{
					this.checkPath();
					return;
				}
				if (!this.modifierHeld) return;
				this.found = found;
				this.showLive();
			});
	}

	pressed(event: MouseEvent): void
	{
		const link = event.button === 0 && holdsPlatformModifier(event) ? linkUnder(event) : null;
		this.release?.abort();
		this.press = null;
		if (link === null || !this.opens(link)) return;
		this.press =
		{
			link,
			before: this.view.state,
			x: event.clientX,
			y: event.clientY,
		};
		const release = new AbortController();
		const editorWindow = viewOf(this.view.dom);
		this.release = release;
		const options =
		{
			signal: release.signal,
		};
		editorWindow.addEventListener(
			"mouseup",
			(up) =>
			{
				this.released(up);
			},
			options,
		);
		for (const cancel of ["dragstart", "blur", "pointercancel"])
		{
			editorWindow.addEventListener(
				cancel,
				() =>
				{
					release.abort();
				},
				options,
			);
		}
	}

	private released(event: MouseEvent): void
	{
		if (event.button !== 0) return;
		this.release?.abort();
		const {press, view} = this;
		this.press = null;
		const {doc, selection: clicked} = view.state;
		if (
			press?.before.doc !== doc ||
			!this.opens(press.link) ||
			!holdsPlatformModifier(event) ||
			event.detail > 1 ||
			Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_TOLERANCE
		)
		{
			return;
		}
		// Takes back the cursor that CodeMirror adds on a modified click.
		const {selection} = press.before;
		view.dispatch(
			{
				selection,
			},
		);
		if (!this.left?.eq(selection)) this.streak += 1;
		this.left = selection;
		const {streak} = this;
		void Promise.resolve(this.getOpener()?.open(press.link)).then((opened) =>
		{
			const {state} = view;
			if (opened || state.doc !== doc || streak !== this.streak || !this.left?.eq(state.selection)) return;
			// Nothing opened, so the click adds its cursor after all, next to those of other failed clicks.
			this.left = state.selection.eq(selection) ? clicked : state.selection.addRange(clicked.main);
			view.dispatch(
				{
					selection: this.left,
				},
			);
		});
	}

	/** F12 off the Mac opens the link under the caret. Returns whether there is one. */
	keyPressed(event: KeyboardEvent): boolean
	{
		if (event.key !== "F12" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
		if (isMacPlatform()) return false;
		const link = this.linkAt(this.view.state.selection.main.head);
		if (link === null || !this.opens(link)) return false;
		if (!event.repeat) void this.getOpener()?.open(link);
		return true;
	}

	private linkAt(position: number): string | null
	{
		let link: string | null = null;
		this.decorations.between(position, position, (from, to) =>
		{
			link = this.view.state.sliceDoc(from, to);
		});
		return link;
	}
}

/**
 * Upstream's `data-code-link` marks (`Us`, chunk cbd02b8f2) on URLs and quoted paths. While ⌘ (Ctrl off the Mac) is
 * held they underline on hover, and a click opens them with the opener that `getOpener` returns.
 */
export function codeLinks(getOpener: () => CodeLinkOpener | undefined): Extension
{
	return [
		codeLinksTheme,
		ViewPlugin.define(
			(view) => new CodeLinks(view, getOpener),
			{
				// Outer, so that one link wraps all of its syntax color marks.
				provide: (plugin) =>
					EditorView.outerDecorations.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none),
				eventObservers:
				{
					mousemove(event)
					{
						this.pointerMoved(event);
					},
					mouseover(event)
					{
						this.hover(linkUnder(event));
					},
					mouseleave()
					{
						this.hover(null);
					},
					mousedown(event)
					{
						this.pressed(event);
					},
				},
				eventHandlers:
				{
					keydown(event)
					{
						return this.keyPressed(event);
					},
				},
			},
		),
	];
}

/* ---------- Line comments ---------- */

/** A comment whose card sits under `line` (one-based). */
export interface CommentSlot
{
	id: string;
	line: number;
}

/** A mounted card element for the editor's owner to render the comment into. */
export interface CommentCard
{
	id: string;
	dom: HTMLElement;
}

export type CommentCardLifecycle = (event: "mount" | "unmount", card: CommentCard) => void;

export const setCommentSlots = StateEffect.define<readonly CommentSlot[]>();

const setCommentHeight = StateEffect.define<
{
	id: string;
	height: number;
}>();

const DEFAULT_COMMENT_HEIGHT = 64;

const mountedCards = new WeakMap<
	HTMLElement,
	{
		card: CommentCard;
		observer: ResizeObserver | undefined;
	}
>();

/** Upstream `cd`: a card's place in the document, which feeds its measured height back as the height estimate. */
class CommentWidget extends WidgetType
{
	constructor(
		readonly id: string,
		readonly height: number | undefined,
		readonly lifecycle: CommentCardLifecycle,
	)
	{
		super();
	}

	override eq(other: CommentWidget): boolean
	{
		return other.id === this.id && other.height === this.height;
	}

	/** A new height keeps the element, and with it the comment's React tree. */
	override updateDOM(_dom: HTMLElement, _view: EditorView, from: this): boolean
	{
		return from.id === this.id;
	}

	override get estimatedHeight(): number
	{
		return this.height ?? DEFAULT_COMMENT_HEIGHT;
	}

	override toDOM(view: EditorView): HTMLElement
	{
		const {id} = this;
		const {ownerDocument} = view.dom;
		const dom = ownerDocument.createElement("div");
		dom.className = "cm-epitaxyCommentCard";
		const card =
		{
			id,
			dom,
		};
		// jsdom lacks ResizeObserver.
		const Observer = ownerDocument.defaultView?.ResizeObserver;
		let reported: number | undefined;
		const observer =
			Observer &&
			new Observer(() =>
			{
				const {height} = dom.getBoundingClientRect();
				if (height === reported) return;
				reported = height;
				view.dispatch(
					{
						effects: setCommentHeight.of(
							{
								id,
								height,
							},
						),
						annotations: Transaction.addToHistory.of(false),
					},
				);
			});
		observer?.observe(dom);
		mountedCards.set(
			dom,
			{
				card,
				observer,
			},
		);
		this.lifecycle("mount", card);
		return dom;
	}

	override destroy(dom: HTMLElement): void
	{
		const mounted = mountedCards.get(dom);
		if (mounted === undefined) return;
		mounted.observer?.disconnect();
		this.lifecycle("unmount", mounted.card);
	}
}

/** The end of the visible line holding `position`, past any folds that start on it (upstream `Di`). */
function visibleLineEnd(state: EditorState, position: number): number
{
	let end = position;
	const folds = foldedRanges(state).iter(position);
	while (folds.value !== null && folds.from <= end)
	{
		end = Math.max(end, state.doc.lineAt(folds.to).to);
		folds.next();
	}
	return end;
}

function commentDecorations(
	state: EditorState,
	slots: readonly CommentSlot[],
	heights: ReadonlyMap<string, number>,
	lifecycle: CommentCardLifecycle,
): DecorationSet
{
	const {doc} = state;
	return Decoration.set(
		slots.map(({id, line}) =>
			Decoration.widget(
				{
					widget: new CommentWidget(id, heights.get(id), lifecycle),
					block: true,
					side: 1,
				},
			).range(visibleLineEnd(state, doc.line(Math.max(1, Math.min(line, doc.lines))).to)),
		),
		true,
	);
}

/** The cards stay on the text column while the code scrolls sideways. */
const commentTheme = EditorView.theme(
	{
		".cm-epitaxyCommentCard":
		{
			cursor: "default",
			position: "sticky",
			left: "var(--epitaxy-cm-text-left, 0px)",
			maxWidth: "var(--epitaxy-cm-text-width, 100%)",
		},
	},
);

/** Upstream `ud`: publishes the text column's left edge and visible width for {@link commentTheme}. */
const textColumnPlugin = ViewPlugin.fromClass(
	class
	{
		constructor(view: EditorView)
		{
			this.measure(view);
		}

		update(update: ViewUpdate)
		{
			if (update.geometryChanged) this.measure(update.view);
		}

		measure(view: EditorView)
		{
			view.requestMeasure(
				{
					key: this,
					read: ({contentDOM, scrollDOM}) => (
					{
						left: contentDOM.offsetLeft,
						width: scrollDOM.clientWidth - contentDOM.offsetLeft,
					}),
					write: ({left, width}, {dom}) =>
					{
						dom.style.setProperty("--epitaxy-cm-text-left", `${left}px`);
						dom.style.setProperty("--epitaxy-cm-text-width", `${width}px`);
					},
				},
			);
		}
	},
);

/** Upstream `dd`: a block widget under each {@link setCommentSlots} line; `lifecycle` hears its elements come and go. */
export function commentCards(lifecycle: CommentCardLifecycle): Extension
{
	const field = StateField.define<
	{
		slots: readonly CommentSlot[];
		heights: ReadonlyMap<string, number>;
		decorations: DecorationSet;
	}>(
		{
			create: () => (
			{
				slots: [],
				heights: new Map(),
				decorations: Decoration.none,
			}),
			update(value, transaction)
			{
				let {slots, heights} = value;
				for (const effect of transaction.effects)
				{
					if (effect.is(setCommentSlots))
					{
						slots = effect.value;
						const ids = new Set(slots.map(({id}) => id));
						heights = new Map([...heights].filter(([id]) => ids.has(id)));
					}
					else if (effect.is(setCommentHeight))
					{
						heights = new Map(heights).set(effect.value.id, effect.value.height);
					}
				}
				const {state, startState} = transaction;
				if (
					slots === value.slots &&
					heights === value.heights &&
					!transaction.docChanged &&
					foldedRanges(state) === foldedRanges(startState)
				)
				{
					return value;
				}
				return {
					slots,
					heights,
					decorations: commentDecorations(state, slots, heights, lifecycle),
				};
			},
			provide: (self) => EditorView.decorations.from(self, ({decorations}) => decorations),
		},
	);
	return [field, commentTheme, textColumnPlugin];
}

export interface HoveredLine
{
	line: number;
	/** The row's top, relative to the `top` given to {@link hoveredLineAt}. */
	top: number;
	/** The first visual row's height, for a wrapped line. */
	rowHeight: number;
}

/** Upstream `fd`: the text line at `clientY`, or null over a comment card or past the document. */
export function hoveredLineAt(view: EditorView, top: number, clientY: number): HoveredLine | null
{
	const height = clientY - view.documentTop;
	if (height < 0 || height > view.lineBlockAt(view.state.doc.length).bottom) return null;
	const block = view.lineBlockAtHeight(height);
	const text = typeof block.type === "object" ? block.type.find(({type}) => type === BlockType.Text) : block;
	if (text === undefined || height < text.top || height > text.bottom) return null;
	return {
		line: view.state.doc.lineAt(block.from).number,
		top: text.top + view.documentTop - top,
		rowHeight: Math.min(text.height, view.defaultLineHeight),
	};
}
