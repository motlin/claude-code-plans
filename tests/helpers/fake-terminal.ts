import {fireEvent} from "@testing-library/react";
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

/** The escape sequences the tests write, which take up no cells: OSC strings and CSI. */
// oxlint-disable-next-line no-control-regex -- terminal escape sequences start with ESC
const ESCAPES = /\u001B(?:\][^\u0007]*\u0007|\[[\d;?]*[a-zA-Z])/g;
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
 * A ghostty-web stand-in. Its `write` moves the cursor down a row per line feed (which also returns it to column 0)
 * and per soft wrap at `cols`, scrolling into the scrollback at the bottom, and prunes `page` rows at once when the scrollback passes `cap`, as ghostty-vt does.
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
	let column = 0;
	const nextRow = (wrapped: boolean): void =>
	{
		column = 0;
		if (term.cursorY < term.rows - 1) term.cursorY++;
		else term.scrollback++;
		const row = term.scrollback + term.cursorY;
		if (wrapped) term.wrapped.add(row);
		else term.wrapped.delete(row);
		if (term.scrollback <= cap) return;
		term.scrollback -= page;
		term.pruned += page;
		term.wrapped = new Set([...term.wrapped].map((each) => each - page).filter((each) => each >= 0));
	};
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
				term.wrapped.clear();
				column = 0;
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
			if (term.type !== "normal") return;
			for (const char of text.replace(ESCAPES, ""))
			{
				if (char === "\n")
				{
					nextRow(false);
					continue;
				}
				if (column === term.cols) nextRow(true);
				column++;
			}
		},
	};
	return term;
}

/** Gives a component test's own ghostty-web mock the buffer and selection of a {@link fakeTerminal} holding `lines`. */
export function installFakeFind(terminal: object | undefined, lines: string[]): void
{
	if (terminal === undefined) throw new Error("no terminal to search");
	Object.assign(
		terminal,
		fakeTerminal(
			{
				lines,
			},
		),
		{
			renderer:
			{
				render()
				{
				},
			},
		},
	);
}

/** ⌘F, which opens a terminal's find bar on a Mac. */
export function findKey(): KeyboardEvent
{
	return new KeyboardEvent(
		"keydown",
		{
			key: "f",
			code: "KeyF",
			metaKey: true,
		},
	);
}

/** The terminal's theme at each step of a search for "alice" in its open find bar, up to closing the bar. */
export function findThemes(container: HTMLElement, theme: () => unknown)
{
	const input = container.querySelector("[data-terminal-find] input");
	if (input === null) throw new Error("the terminal find bar is not open");
	const search = (value: string): unknown =>
	{
		fireEvent.change(
			input,
			{
				target:
				{
					value,
				},
			},
		);
		return theme();
	};
	const empty = theme();
	const match = search("alice");
	const miss = search("bob");
	const matchAgain = search("alice");
	fireEvent.keyDown(
		input,
		{
			key: "Escape",
		},
	);
	return {
		empty,
		match,
		miss,
		matchAgain,
		closed: theme(),
	};
}
