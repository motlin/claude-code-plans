/** An unmeasured transcript row's estimated height, before the virtualizer measures it. */
export const ESTIMATED_TURN_HEIGHT_PIXELS = 320;
/** Upstream's virtualizer estimate for a chapter row (`case"chapter":return 48`). */
const ESTIMATED_CHAPTER_HEIGHT_PIXELS = 48;

/** A row's estimate by its `data-perf-row` kind; `assistant_other` is a chapter heading or a collapsed context card. */
function estimatedRowHeight(kind: string): number
{
	return kind === "assistant_other" ? ESTIMATED_CHAPTER_HEIGHT_PIXELS : ESTIMATED_TURN_HEIGHT_PIXELS;
}

/** The pixel sizes an estimate is built from (upstream's density profile). */
export interface RowProfile
{
	itemGapPx: number;
	linePx: number;
	glyphScale: number;
	codeFontPx: number;
	codeLinePx: number;
	codePadPx: number;
	codeChromeWidthPx: number;
	codeRunControlPx: number;
}

/** Upstream c1c1ec7b9 `T5`, the compact transcript. */
export const COMPACT_ROW_PROFILE: RowProfile =
{
	itemGapPx: 16,
	linePx: 20,
	glyphScale: 1,
	codeFontPx: 12,
	codeLinePx: 17,
	codePadPx: 8,
	codeChromeWidthPx: 48,
	codeRunControlPx: 27,
};

interface CodeMetrics
{
	charsPerLine: number;
	/** A shell fence is narrower: its Run control takes width. */
	shellCharsPerLine: number;
	linePx: number;
	padPx: number;
}

interface TextMetrics
{
	charsPerLine: number;
	linePx: number;
	markdown: boolean;
	code: CodeMetrics;
}

/** A transcript row as the estimate reads it; `text` is the prose it shows, when known. */
interface EstimatedEntry
{
	kind: string;
	text?: string;
}

/** An {@link EstimatedEntry} the virtualizer lists. */
interface KeyedEntry extends EstimatedEntry
{
	key: string;
}

/** The width of one character column (upstream `g5`). */
const COLUMN_PIXELS = 7.5;
const PROSE_INSET_PIXELS = 60;
const CODE_GLYPH_WIDTH_RATIO = 0.64;
const MAXIMUM_ESTIMATED_LINES = 200;
const MAXIMUM_BODY_PIXELS = 4000;
const BLOCK_GAP_PIXELS = 10;
const TABLE_ROW_PIXELS = 8;
const PROMPT_CHROME_PIXELS = 49;
const PROMPT_WIDTH_RATIO = 0.85;
const CLAMPED_PROMPT_PIXELS = 256;
const PROSE_EM_PIXELS = 10.5;
const HEADING_GAP_EMS = [2.5, 2, 1.667] as const;

const SHELL_LANGUAGES: ReadonlySet<string> = new Set([
	"bash",
	"sh",
	"shell",
	"shellscript",
	"zsh",
	"powershell",
	"ps1",
	"pwsh",
]);
const SHELL_COMMANDS: ReadonlySet<string> = new Set(
	"aws brew bun bunx cargo cd chmod claude cp curl deno docker gcloud gh git grep kubectl ls mkdir mv node npm npx pip pip3 pnpm python python3 rg rm sed ssh tar uv wget yarn".split(
		" ",
	),
);

/** Whether an unlabelled fence's first line reads as a command (upstream `_e`). */
function looksLikeShellCommand(line: string): boolean
{
	if (line.startsWith("!")) return true;
	if (/[|&;<>()`$\\]/.test(line)) return false;
	const command = /^(?:sudo\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*(\S+)/.exec(line)?.[1];
	return command !== undefined && (command.startsWith("./") || SHELL_COMMANDS.has(command));
}

interface FenceOpening
{
	indent: number;
	ticks: number;
}

function indentColumns(line: string): number
{
	let columns = 0;
	for (const character of line)
	{
		if (character === " ") columns++;
		else if (character === "\t") columns += 4 - (columns % 4);
		else break;
	}
	return columns;
}

function fenceOpening(line: string): FenceOpening | undefined
{
	const ticks = /^[ \t]*(`{3,})[^`]*$/.exec(line)?.[1];
	return ticks === undefined
		? undefined
		:
			{
				indent: indentColumns(line),
				ticks: ticks.length,
			};
}

function closesFence(line: string, opening: FenceOpening): boolean
{
	const ticks = /^[ \t]*(`{3,})\s*$/.exec(line)?.[1];
	return ticks !== undefined && ticks.length >= opening.ticks && indentColumns(line) <= opening.indent + 3;
}

function isTableRow(line: string): boolean
{
	return line.trimStart().startsWith("|");
}

function wrappedLines(length: number, charsPerLine: number): number
{
	return Math.max(1, Math.ceil(length / charsPerLine));
}

/** The height of `text` once wrapped, from its line lengths alone (upstream `r7`). */
export function estimateTextHeight(text: string, {charsPerLine, linePx, markdown, code}: TextMetrics): number
{
	if (text.length >= charsPerLine * MAXIMUM_ESTIMATED_LINES) return MAXIMUM_ESTIMATED_LINES * linePx;
	let height = 0;
	let fence: FenceOpening | undefined;
	let fenceCharsPerLine = code.charsPerLine;
	let languageUnknown = false;
	for (const line of text.split("\n"))
	{
		if (fence !== undefined)
		{
			if (closesFence(line, fence))
			{
				fence = undefined;
				height += BLOCK_GAP_PIXELS;
				continue;
			}
			if (languageUnknown && line.trim() !== "")
			{
				languageUnknown = false;
				if (looksLikeShellCommand(line.trimStart())) fenceCharsPerLine = code.shellCharsPerLine;
			}
			const tabs = line.split("\t").length - 1;
			height += wrappedLines(line.length + tabs, fenceCharsPerLine) * code.linePx;
			continue;
		}
		if (markdown)
		{
			fence = fenceOpening(line);
			if (fence !== undefined)
			{
				height += BLOCK_GAP_PIXELS + 2 * code.padPx;
				const info = line.trimStart().slice(fence.ticks).trim();
				const language = info.replace(/\s.*$/, "").toLowerCase();
				fenceCharsPerLine = SHELL_LANGUAGES.has(language) ? code.shellCharsPerLine : code.charsPerLine;
				languageUnknown = language === "" || language === "text";
				continue;
			}
			if (line === "")
			{
				height += BLOCK_GAP_PIXELS;
				continue;
			}
		}
		height += wrappedLines(line.length, charsPerLine) * linePx;
		if (isTableRow(line)) height += TABLE_ROW_PIXELS;
	}
	return Math.max(linePx, height);
}

type BlockKind = "fence" | "heading" | "item" | "table" | "text";

/** The gap between two neighbouring blocks, in ems (upstream `BEe`). */
function blockGapEms(previous: BlockKind | undefined, next: BlockKind, headingLevel: number): number
{
	if (previous === undefined) return 0;
	const afterList = previous === "item" || previous === "table" ? 2 : 0;
	if (next === "heading")
	{
		const gap =
			headingLevel === 1 ? HEADING_GAP_EMS[0] : headingLevel === 2 ? HEADING_GAP_EMS[1] : HEADING_GAP_EMS[2];
		return Math.max(gap, afterList);
	}
	if (next === "item" && previous === "item") return 1 / 3;
	return afterList || (previous === "heading" ? 0.667 : 1);
}

/** The markdown block margins that `estimateTextHeight`'s flat gaps leave out (upstream `HEe`). */
function markdownSpacing(text: string, emPx: number): number
{
	let spacing = 0;
	let fence: FenceOpening | undefined;
	let previous: BlockKind | undefined;
	let afterBlank = false;
	let itemIndent = 0;
	for (const line of text.split("\n"))
	{
		if (fence !== undefined)
		{
			if (closesFence(line, fence))
			{
				fence = undefined;
				previous = "fence";
				afterBlank = false;
			}
			continue;
		}
		if (line.trim() === "")
		{
			afterBlank = true;
			continue;
		}
		fence = fenceOpening(line);
		const headingLevel = /^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0;
		const itemMarkerLength = /^\s*(?:[-*+]|\d+[.)])\s+/.exec(line)?.[0].length ?? 0;
		const kind: BlockKind =
			fence === undefined
				? headingLevel > 0
					? "heading"
					: itemMarkerLength > 0
						? "item"
						: isTableRow(line)
							? "table"
							: "text"
				: "fence";
		if (kind === "table") spacing += Math.max(0, (0.875 / 0.75) * emPx + 3 - TABLE_ROW_PIXELS);
		if (kind === "item") itemIndent = itemMarkerLength;
		const indent = line.length - line.trimStart().length;
		const continuesItem =
			kind !== "item" && previous === "item" && indent > 0 && (!afterBlank || indent >= itemIndent);
		const continuesBlock = !afterBlank && kind === previous && (kind === "text" || kind === "table");
		if (!continuesItem && !continuesBlock)
		{
			const counted =
				(afterBlank ? BLOCK_GAP_PIXELS : 0) +
				(kind === "fence" ? BLOCK_GAP_PIXELS : 0) +
				(previous === "fence" ? BLOCK_GAP_PIXELS : 0);
			spacing += Math.max(0, blockGapEms(previous, kind, headingLevel) * emPx - counted);
			if (headingLevel === 1) spacing += emPx / 3;
			previous = kind;
		}
		afterBlank = false;
	}
	return spacing;
}

/** Text metrics for a row `widthChars` columns wide (upstream `D5` and `f7`). */
function textMetrics(widthChars: number, profile: RowProfile, markdown: boolean): TextMetrics
{
	const codeCharsPerLine = (chromePx: number): number =>
		Math.max(1, (widthChars * COLUMN_PIXELS - chromePx) / (profile.codeFontPx * CODE_GLYPH_WIDTH_RATIO) - 2);
	return {
		charsPerLine: Math.max(1, (widthChars - PROSE_INSET_PIXELS / COLUMN_PIXELS) / profile.glyphScale),
		linePx: profile.linePx,
		markdown,
		code:
		{
			charsPerLine: codeCharsPerLine(profile.codeChromeWidthPx),
			shellCharsPerLine: codeCharsPerLine(profile.codeChromeWidthPx + profile.codeRunControlPx),
			linePx: profile.codeLinePx,
			padPx: profile.codePadPx,
		},
	};
}

function estimateMarkdownHeight(text: string, widthChars: number, profile: RowProfile): number
{
	const metrics = textMetrics(widthChars, profile, true);
	const capped = text.length >= metrics.charsPerLine * MAXIMUM_ESTIMATED_LINES;
	const spacing = capped ? 0 : markdownSpacing(text, PROSE_EM_PIXELS * profile.glyphScale);
	return estimateTextHeight(text, metrics) + spacing;
}

/**
 * An unmeasured row's height from its content, `widthChars` columns of 7.5px wide.
 * A row whose content isn't modelled keeps its kind's flat estimate.
 */
export function estimateEntryHeight(entry: EstimatedEntry, widthChars: number, profile: RowProfile): number
{
	const {kind, text} = entry;
	if (text === undefined) return estimatedRowHeight(kind);
	if (kind === "assistant_text")
	{
		return profile.itemGapPx + Math.min(estimateMarkdownHeight(text, widthChars, profile), MAXIMUM_BODY_PIXELS);
	}
	if (kind === "human")
	{
		// Upstream wraps a prompt at 85% of the raw column count, without the prose inset.
		const metrics =
		{
			...textMetrics(widthChars, profile, false),
			charsPerLine: widthChars * PROMPT_WIDTH_RATIO,
		};
		return (
			PROMPT_CHROME_PIXELS + Math.min(estimateTextHeight(text, metrics), CLAMPED_PROMPT_PIXELS) + BLOCK_GAP_PIXELS
		);
	}
	return estimatedRowHeight(kind);
}

/** How many whole character columns a transcript `widthPx` wide holds, the width an estimate depends on. */
export function columnsForWidth(widthPx: number): number
{
	return Math.floor(widthPx / COLUMN_PIXELS);
}

/** {@link estimateEntryHeight} at one width, kept per entry key until the entry's text changes. */
export function createRowEstimator(widthChars: number): (entry: KeyedEntry) => number
{
	const estimates = new Map<
		string,
		{
			text: string;
			height: number;
		}
	>();
	return (entry) =>
	{
		const {key, text} = entry;
		if (text === undefined) return estimateEntryHeight(entry, widthChars, COMPACT_ROW_PROFILE);
		const known = estimates.get(key);
		if (known?.text === text) return known.height;
		const height = estimateEntryHeight(entry, widthChars, COMPACT_ROW_PROFILE);
		estimates.set(
			key,
			{
				text,
				height,
			},
		);
		return height;
	};
}
