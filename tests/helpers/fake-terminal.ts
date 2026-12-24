import {expect} from "vite-plus/test";

import type {TerminalFindTarget} from "../../src/lib/terminal-find";
import type {PromptMarkTerminal} from "../../src/lib/terminal-prompt-marks";

const decoder = new TextDecoder();

type FakeSelection = ReturnType<NonNullable<TerminalFindTarget["wasmTerm"]>["getSelectionRange"]>;

export type FakeTerminal = PromptMarkTerminal &
	TerminalFindTarget &
	{
		rows: number;
		cols: number;
		viewportY: number;
		scrollback: number;
		cursorY: number;
		type: "normal" | "alternate";
		wrapped: Set<number>;
		calls: string[];
		writes: string[];
		pruned: number;
		selection: FakeSelection;
	};

const WIDE = /\p{Script=Han}/u;

/** A row's cells as ghostty reports them: a wide character has a spacer of width 0, and an unwritten cell no text. */
function fakeCells(text: string, cols: number)
{
	const cells = Array.from(text).flatMap((chars) =>
		WIDE.test(chars)
			? [
					{
						chars,
						width: 2,
					},
					{
						chars: "",
						width: 0,
					},
				]
			: [
					{
						chars,
						width: 1,
					},
				],
	);
	while (cells.length < cols)
		cells.push(
			{
				chars: "",
				width: 1,
			},
		);
	return cells;
}

/**
 * A ghostty-web stand-in. Its `write` moves the cursor down a row per line feed, scrolling into the scrollback
 * at the bottom, and prunes `page` rows at once when the scrollback passes `cap`, as ghostty-vt does.
 */
export function fakeTerminal({
	rows = 24,
	cols = 80,
	lines = [],
	cap = Infinity,
	page = 40,
}:
{
	rows?: number;
	cols?: number;
	/** The buffer's text, oldest row first. */
	lines?: string[];
	cap?: number;
	page?: number;
} = {}): FakeTerminal
{
	const term: FakeTerminal =
	{
		rows,
		cols,
		viewportY: 0,
		scrollback: Math.max(0, lines.length - rows),
		cursorY: 0,
		type: "normal",
		wrapped: new Set(),
		calls: [],
		writes: [],
		pruned: 0,
		selection: null,
		wasmTerm:
		{
			setSelectionRange(start, end)
			{
				term.calls.push(`select ${start.x},${start.y} to ${end.x},${end.y}`);
				term.selection =
				{
					start,
					end,
				};
			},
			getSelectionRange: () => term.selection,
		},
		renderer:
		{
			render(buffer, forceAll, viewportY, scrollbackProvider)
			{
				expect(buffer).toBe(term.wasmTerm);
				expect(scrollbackProvider).toBe(term);
				term.calls.push(`render ${viewportY}${forceAll ? " forced" : ""}`);
			},
		},
		clearSelection()
		{
			term.calls.push("clear");
			term.selection = null;
		},
		buffer:
		{
			active:
			{
				get type()
				{
					return term.type;
				},
				get cursorY()
				{
					return term.cursorY;
				},
				get length()
				{
					return term.getScrollbackLength() + term.rows;
				},
				getLine(y)
				{
					const cells = fakeCells(lines[y] ?? "", term.cols);
					return {
						isWrapped: term.wrapped.has(y),
						length: cells.length,
						getCell(x)
						{
							const cell = cells[x];
							return (
								cell &&
								{
									getChars: () => cell.chars,
									getWidth: () => cell.width,
								}
							);
						},
					};
				},
			},
		},
		getScrollbackLength: () => (term.type === "normal" ? term.scrollback : 0),
		scrollToLine(line)
		{
			term.calls.push(`line ${line}`);
			term.viewportY = Math.max(0, Math.min(term.scrollback, line));
		},
		scrollToBottom()
		{
			term.calls.push("bottom");
			term.viewportY = 0;
		},
		write(data)
		{
			const text = decoder.decode(data);
			term.writes.push(text);
			if (text === "\u001Bc")
			{
				term.scrollback = 0;
				term.cursorY = 0;
				return;
			}
			if (text === "\u001B[?1049h")
			{
				term.type = "alternate";
				return;
			}
			if (text === "\u001B[?1049l")
			{
				term.type = "normal";
				return;
			}
			for (const char of text)
			{
				if (char !== "\n" || term.type !== "normal") continue;
				if (term.cursorY < term.rows - 1)
				{
					term.cursorY++;
					continue;
				}
				term.scrollback++;
				if (term.scrollback > cap)
				{
					term.scrollback -= page;
					term.pruned += page;
				}
			}
		},
	};
	return term;
}
