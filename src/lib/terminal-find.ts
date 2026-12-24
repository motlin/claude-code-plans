import {FILE_MATCH_LIMIT, fileFindMatcher, type FindMatcher, type FindOptions} from "./find-in-file";
import {matchesShortcut} from "./shortcuts/match";

/**
 * Upstream's terminal find engine (c6bf19e8f `va` and its helpers), ported from xterm to ghostty-web. It
 * searches logical lines, and the current match is the terminal's selection. Rows are absolute
 * (`0` = the oldest scrollback row).
 */

export interface TerminalFindBuffer
{
	readonly length: number;
	getLine(y: number):
		|
		  {
				readonly isWrapped: boolean;
				readonly length: number;
				getCell(x: number):
					|
					  {
							/** Empty for a cell nothing was written to. */
							getChars(): string;
							/** 2 for a wide character, 0 for the spacer beside it. */
							getWidth(): number;
					  }
					| undefined;
		  }
		| undefined;
}

interface CellPoint
{
	x: number;
	y: number;
}

/**
 * The part of a ghostty-web `Terminal` that find uses. `terminal.select()` cannot reach an arbitrary row and
 * `getSelectionPosition()` loses an off-screen selection, so find uses `wasmTerm` for both.
 */
export interface TerminalFindTarget
{
	readonly rows: number;
	/** Lines scrolled up from the bottom (0 = bottom). */
	readonly viewportY: number;
	readonly buffer:
	{
		readonly active: TerminalFindBuffer;
	};
	readonly wasmTerm?:
	{
		/** Both ends are inclusive. Neither repaints nor fires `onSelectionChange`. */
		setSelectionRange(start: CellPoint, end: CellPoint): void;
		/** `start` is where the drag began, so it may come after `end`. */
		getSelectionRange():
		{
			start: CellPoint;
			end: CellPoint;
		} | null;
	};
	readonly renderer?:
	{
		render(buffer: object, forceAll: boolean, viewportY: number, scrollbackProvider: object | undefined): unknown;
	};
	getScrollbackLength(): number;
	/** Sets `viewportY`, so the top row shown is `getScrollbackLength() - line`. */
	scrollToLine(line: number): void;
	clearSelection(): void;
}

/** Rows joined across soft wraps. */
export interface TerminalLogicalLine
{
	/** The first row. */
	row: number;
	/** The offset in `text` where each row starts. */
	rowStarts: number[];
	text: string;
}

/** Which match becomes current; `none` leaves the selection alone. */
export type TerminalFindMode = "newest" | "here" | "next" | "previous" | "none";

/** Moves an open find bar to a neighbouring match. */
export type TerminalFindStep = (mode: "next" | "previous") => void;

/** Which way a key steps an open find bar (c5cf26fff `De`): ⌘G and ⇧⌘G, or Ctrl+G and F3 off the Mac. */
export function terminalFindStepMode(event: KeyboardEvent): Parameters<TerminalFindStep>[0] | null
{
	if (matchesShortcut(event, "find_next")) return "next";
	return matchesShortcut(event, "find_prev") ? "previous" : null;
}

export interface TerminalFindResult
{
	count: number;
	/** The current match, oldest first, or -1. */
	index: number;
}

interface TerminalMatch
{
	line: TerminalLogicalLine;
	start: number;
	end: number;
}

interface RowCell
{
	x: number;
	width: number;
	/** Empty for a cell nothing was written to, which still takes one character of text. */
	chars: string;
	/** Offsets in the row's text. */
	from: number;
	to: number;
}

/** One row's cells, without the spacers beside wide characters (upstream `ma`). */
function* rowCells(buffer: TerminalFindBuffer, y: number): Generator<RowCell>
{
	const line = buffer.getLine(y);
	if (line === undefined) return;
	let from = 0;
	for (let x = 0; x < line.length; x++)
	{
		const cell = line.getCell(x);
		const width = cell?.getWidth() ?? 0;
		if (cell === undefined || width === 0) continue;
		const chars = cell.getChars();
		const to = from + (chars.length || 1);
		yield {
			x,
			width,
			chars,
			from,
			to,
		};
		from = to;
	}
}

/** Every logical line in the buffer, without the unwritten cells at its end. */
export function terminalLogicalLines(buffer: TerminalFindBuffer): TerminalLogicalLine[]
{
	const lines: TerminalLogicalLine[] = [];
	for (let row = 0; row < buffer.length;)
	{
		const rowStarts: number[] = [];
		let text = "";
		let written = 0;
		do
		{
			rowStarts.push(text.length);
			for (const {chars} of rowCells(buffer, row + rowStarts.length - 1))
			{
				text += chars || " ";
				if (chars !== "") written = text.length;
			}
		}
		while (row + rowStarts.length < buffer.length && buffer.getLine(row + rowStarts.length)?.isWrapped === true);
		lines.push(
			{
				row,
				rowStarts,
				text: text.slice(0, written),
			},
		);
		row += rowStarts.length;
	}
	return lines;
}

/** The shared find matcher; the terminal's bar offers no regexp option (upstream `ya`). */
export function terminalMatcher(query: string, options: Omit<FindOptions, "regexp">): FindMatcher | null
{
	return fileFindMatcher(
		query,
		{
			...options,
			regexp: false,
		},
	);
}

function terminalMatches(lines: readonly TerminalLogicalLine[], matcher: FindMatcher): TerminalMatch[]
{
	const matches: TerminalMatch[] = [];
	for (const line of lines)
	{
		for (const [start, end] of matcher(line.text))
		{
			if (matches.length === FILE_MATCH_LIMIT) return matches;
			matches.push(
				{
					line,
					start,
					end,
				},
			);
		}
	}
	return matches;
}

/** The offset in a logical line's text of the cell at `point` (upstream `ha`). */
function textOffset(buffer: TerminalFindBuffer, {row, rowStarts}: TerminalLogicalLine, {x, y}: CellPoint): number
{
	let offset = rowStarts[y - row] ?? 0;
	for (const cell of rowCells(buffer, y))
	{
		if (cell.x >= x) break;
		offset += cell.to - cell.from;
	}
	return offset;
}

/** The first and last column of the character at `offset` in a logical line's text (upstream `ga`). */
function cellAt(
	buffer: TerminalFindBuffer,
	{row, rowStarts}: TerminalLogicalLine,
	offset: number,
):
{
	first: CellPoint;
	last: CellPoint;
}
{
	const rowIndex = rowStarts.findLastIndex((start) => start <= offset);
	const y = row + rowIndex;
	const rowOffset = offset - (rowStarts[rowIndex] ?? 0);
	for (const {x, width, to} of rowCells(buffer, y))
	{
		if (to <= rowOffset) continue;
		return {
			first:
			{
				x,
				y,
			},
			last:
			{
				x: x + width - 1,
				y,
			},
		};
	}
	throw new Error(`No terminal cell at offset ${offset} of the line on row ${row}`);
}

/** The terminal's selection with its earlier end first; both ends are inclusive. */
function orderedSelection(terminal: TerminalFindTarget):
{
	start: CellPoint;
	end: CellPoint;
} | null
{
	const selection = terminal.wasmTerm?.getSelectionRange() ?? null;
	if (selection === null) return null;
	const {start, end} = selection;
	return end.y < start.y || (end.y === start.y && end.x < start.x)
		?
			{
				start: end,
				end: start,
			}
		: selection;
}

/** The longest selection that prefills the find bar. */
const PREFILL_LIMIT = 200;

/**
 * What a find bar opened over the selection searches for (upstream `Ue` and c5cf26fff `He`): a selection on
 * one row that is itself a match with `options`, otherwise nothing.
 */
export function terminalFindPrefill(terminal: TerminalFindTarget, options: Omit<FindOptions, "regexp">): string
{
	const selection = orderedSelection(terminal);
	if (selection === null || selection.start.y !== selection.end.y) return "";
	const buffer = terminal.buffer.active;
	const {start, end} = selection;
	const line = terminalLogicalLines(buffer).findLast(({row}) => row <= start.y);
	if (line === undefined) return "";
	const from = textOffset(buffer, line, start);
	const text = line.text.slice(
		from,
		textOffset(
			buffer,
			line,
			{
				x: end.x + 1,
				y: end.y,
			},
		),
	);
	if (text.trim() === "" || text.length > PREFILL_LIMIT) return "";
	const matches = terminalMatcher(text, options)?.(line.text) ?? [];
	return matches.some(([matchStart]) => matchStart === from) ? text : "";
}

/** Where the selection sits among the matches: `index` is the first match at or after it. */
function anchorIndex(
	terminal: TerminalFindTarget,
	lines: readonly TerminalLogicalLine[],
	matches: readonly TerminalMatch[],
):
{
	index: number;
	/** The selection starts exactly on match `index`. */
	here: boolean;
}
{
	const anchor = orderedSelection(terminal)?.start ?? null;
	const line = anchor === null ? undefined : lines.findLast(({row}) => row <= anchor.y);
	if (anchor === null || line === undefined)
	{
		return {
			index: matches.length,
			here: false,
		};
	}
	const offset = textOffset(terminal.buffer.active, line, anchor);
	const following = matches.findIndex(
		(match) => match.line.row > line.row || (match.line === line && match.start >= offset),
	);
	const match = matches[following];
	return {
		index: match === undefined ? matches.length : following,
		here: match?.line === line && match.start === offset,
	};
}

/** Selects a match, and centres its first row when that is off screen (upstream `_a`). */
function showMatch(terminal: TerminalFindTarget, {line, start, end}: TerminalMatch): void
{
	const {wasmTerm, renderer} = terminal;
	if (wasmTerm === undefined || renderer === undefined) throw new Error("Cannot find in a terminal that is not open");
	const buffer = terminal.buffer.active;
	const {first} = cellAt(buffer, line, start);
	wasmTerm.setSelectionRange(first, cellAt(buffer, line, end - 1).last);
	const scrollback = terminal.getScrollbackLength();
	const top = scrollback - terminal.viewportY;
	if (first.y < top || first.y >= top + terminal.rows)
	{
		const centred = scrollback - (first.y - Math.floor(terminal.rows / 2));
		terminal.scrollToLine(Math.max(0, Math.min(scrollback, centred)));
	}
	renderer.render(wasmTerm, true, terminal.viewportY, terminal);
}

/**
 * Searches the whole buffer and makes one match current (upstream `va`). Stepping starts from the
 * selection, so a selection made by hand moves it. `here` keeps the match the selection starts on, and
 * otherwise takes the newest.
 */
export function runTerminalFind(
	terminal: TerminalFindTarget,
	matcher: FindMatcher | null,
	mode: TerminalFindMode,
): TerminalFindResult
{
	const lines = matcher === null ? [] : terminalLogicalLines(terminal.buffer.active);
	const matches = matcher === null ? [] : terminalMatches(lines, matcher);
	const count = matches.length;
	const anchor = anchorIndex(terminal, lines, matches);
	if (mode === "none")
	{
		return {
			count,
			index: anchor.here ? anchor.index : -1,
		};
	}
	const newest = count - 1;
	const index =
	{
		newest,
		here: anchor.here ? anchor.index : newest,
		next: (anchor.here ? anchor.index + 1 : anchor.index) % count,
		previous: anchor.index > 0 ? anchor.index - 1 : newest,
	}[mode];
	const match = matches[index];
	if (match === undefined)
	{
		terminal.clearSelection();
		return {
			count,
			index: -1,
		};
	}
	showMatch(terminal, match);
	return {
		count,
		index,
	};
}
