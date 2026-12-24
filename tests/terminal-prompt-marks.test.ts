import {beforeEach, describe, expect, it, vi} from "vite-plus/test";

vi.mock("../src/lib/terminal-marked-store", () => (
{
	markTerminalCommand: vi.fn<() => void>(),
}));

import
{
	runTerminalFind,
	terminalLogicalLines,
	terminalMatcher,
	type TerminalFindMode,
	type TerminalFindTarget,
} from "../src/lib/terminal-find";
import {markTerminalCommand} from "../src/lib/terminal-marked-store";
import {createPromptMarks, type PromptMarkTerminal} from "../src/lib/terminal-prompt-marks";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type FakeSelection = ReturnType<NonNullable<TerminalFindTarget["wasmTerm"]>["getSelectionRange"]>;

type FakeTerminal = PromptMarkTerminal &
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
function fakeTerminal({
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

/** Puts the cursor on absolute row `row`, keeping the scrollback as it is. */
function at(term: FakeTerminal, row: number): void
{
	term.cursorY = row - term.scrollback;
}

function command(marks: ReturnType<typeof createPromptMarks>, term: FakeTerminal, row: number): void
{
	at(term, row);
	marks.onMark("A", undefined);
	marks.onMark("B", undefined);
	marks.onMark("C", "");
}

beforeEach(() =>
{
	vi.mocked(markTerminalCommand).mockClear();
});

describe("createPromptMarks scrollToCommand", () =>
{
	function threeCommands()
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		for (const row of [0, 5, 9]) command(marks, term, row);
		term.scrollback = 20;
		term.cursorY = 23;
		return {
			term,
			marks,
		};
	}

	it("steps back one command at a time from the bottom, putting each prompt on the top row", () =>
	{
		const {term, marks} = threeCommands();
		const results = [1, 2, 3, 4].map(() => marks.scrollToCommand("previous"));
		expect(
			{
				results,
				calls: term.calls,
			},
		).toStrictEqual(
			{
				results: [true, true, true, true],
				calls: ["line 11", "line 15", "line 20"],
			},
		);
	});

	it("steps forward, then scrolls to the bottom past the last command", () =>
	{
		const {term, marks} = threeCommands();
		term.viewportY = 20;
		const results = [1, 2, 3].map(() => marks.scrollToCommand("next"));
		expect(
			{
				results,
				calls: term.calls,
			},
		).toStrictEqual(
			{
				results: [true, true, true],
				calls: ["line 15", "line 11", "bottom"],
			},
		);
	});

	it("puts the first row of a two-line prompt on top", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		at(term, 4);
		marks.onMark("A", undefined);
		at(term, 5);
		marks.onMark("B", undefined);
		marks.onMark("C", "");
		term.scrollback = 20;
		marks.scrollToCommand("previous");
		expect(
			{
				entries: marks.entries,
				calls: term.calls,
			},
		).toStrictEqual(
			{
				entries: [
					{
						row: 5,
						promptLines: 1,
						finished: false,
						exitCode: undefined,
					},
				],
				calls: ["line 16"],
			},
		);
	});

	it("re-anchors the prompt on P;k=i and walks the input row up past soft-wrapped rows", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		at(term, 2);
		marks.onMark("A", undefined);
		at(term, 3);
		marks.onMark("P", "k=i");
		at(term, 6);
		term.wrapped.add(6);
		term.wrapped.add(5);
		marks.onMark("B", undefined);
		marks.onMark("C", "");
		expect(marks.entries).toStrictEqual([
			{
				row: 4,
				promptLines: 1,
				finished: false,
				exitCode: undefined,
			},
		]);
	});

	it("leaves the key to the shell when no command is marked, and records nothing on the alternate screen", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		const before = marks.scrollToCommand("previous");
		term.type = "alternate";
		command(marks, term, 3);
		expect(
			{
				before,
				after: marks.scrollToCommand("next"),
				entries: marks.entries,
				marked: vi.mocked(markTerminalCommand).mock.calls.length,
			},
		).toStrictEqual(
			{
				before: false,
				after: false,
				entries: [],
				marked: 0,
			},
		);
	});

	it("ignores a C with no prompt mark before it, like upstream", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		at(term, 3);
		marks.onMark("C", "");
		expect(marks.entries).toStrictEqual([]);
	});

	it("reset forgets every command", () =>
	{
		const {term, marks} = threeCommands();
		marks.reset();
		expect(
			{
				result: marks.scrollToCommand("previous"),
				entries: marks.entries,
				calls: term.calls,
			},
		).toStrictEqual(
			{
				result: false,
				entries: [],
				calls: [],
			},
		);
	});
});

describe("createPromptMarks entry lifecycle", () =>
{
	function entryAfter(marks: ReturnType<typeof createPromptMarks>, finish: () => void)
	{
		finish();
		return marks.entries.map(({finished, exitCode}) => (
		{
			finished,
			exitCode,
		}));
	}

	it("runs from C until D, keeping the exit code only when it is a number of up to ten digits", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		const states = [
			entryAfter(marks, () =>
			{
				command(marks, term, 0);
			}),
			entryAfter(marks, () =>
			{
				marks.onMark("D", "0");
			}),
		];
		for (const [row, code] of [
			[1, "1"],
			[2, "-1"],
			[3, "abc"],
			[4, "12345678901"],
			[5, ""],
			[6, undefined],
		] as const)
		{
			command(marks, term, row);
			marks.onMark("D", code);
		}
		expect(
			{
				states,
				final: marks.entries.map((entry) => entry.exitCode),
				marked: vi.mocked(markTerminalCommand).mock.calls.length,
			},
		).toStrictEqual(
			{
				states: [
					[
						{
							finished: false,
							exitCode: undefined,
						},
					],
					[
						{
							finished: true,
							exitCode: 0,
						},
					],
				],
				final: [0, 1, -1, undefined, undefined, undefined, undefined],
				marked: 7,
			},
		);
	});

	it("finishes a running command with no exit code when the next prompt starts without a D", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		command(marks, term, 0);
		at(term, 2);
		marks.onMark("A", undefined);
		expect(marks.entries).toStrictEqual([
			{
				row: 0,
				promptLines: 0,
				finished: true,
				exitCode: undefined,
			},
		]);
	});

	it("ignores a second C while a command runs, and a D with nothing running", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		command(marks, term, 0);
		at(term, 3);
		marks.onMark("C", "");
		marks.onMark("D", "0");
		const listener = vi.fn<() => void>();
		marks.subscribe(listener);
		marks.onMark("D", "1");
		expect(
			{
				entries: marks.entries,
				calls: listener.mock.calls.length,
			},
		).toStrictEqual(
			{
				entries: [
					{
						row: 0,
						promptLines: 0,
						finished: true,
						exitCode: 0,
					},
				],
				calls: 0,
			},
		);
	});

	it("replaces a command marked again on the same row", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		command(marks, term, 0);
		marks.onMark("D", "1");
		command(marks, term, 4);
		marks.onMark("D", "0");
		command(marks, term, 0);
		expect(marks.entries.map(({row, finished}) => [row, finished])).toStrictEqual([
			[0, false],
			[4, true],
		]);
	});

	it("tells subscribers once per C, D and reset until they unsubscribe", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		const listener = vi.fn<() => void>();
		const unsubscribe = marks.subscribe(listener);
		command(marks, term, 0);
		marks.onMark("D", "0");
		marks.reset();
		const counted = listener.mock.calls.length;
		unsubscribe();
		command(marks, term, 2);
		expect(
			{
				counted,
				total: listener.mock.calls.length,
			},
		).toStrictEqual(
			{
				counted: 3,
				total: 3,
			},
		);
	});
});

describe("createPromptMarks write", () =>
{
	it("acts on each mark with the cursor where the bytes before it left it", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		marks.write(
			encoder.encode(
				"\n\n\u001B]133;A\u0007$ \u001B]133;B\u0007ls\r\n\u001B]133;C;\u0007a\r\nb\r\n\u001B]133;D;0\u0007",
			),
		);
		expect(
			{
				entries: marks.entries,
				written: term.writes.join(""),
			},
		).toStrictEqual(
			{
				entries: [
					{
						row: 2,
						promptLines: 0,
						finished: true,
						exitCode: 0,
					},
				],
				written:
					"\n\n\u001B]133;A\u0007$ \u001B]133;B\u0007ls\r\n\u001B]133;C;\u0007a\r\nb\r\n\u001B]133;D;0\u0007",
			},
		);
	});

	it("writes at most 32 line feeds at a time", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		const text = "x\n".repeat(100);
		marks.write(encoder.encode(text));
		expect(
			{
				joined: term.writes.join(""),
				feeds: term.writes.map((write) => write.split("\n").length - 1),
			},
		).toStrictEqual(
			{
				joined: text,
				feeds: [32, 32, 32, 4],
			},
		);
	});

	it("shifts rows by the scrollback ghostty prunes, dropping the commands pruned away", () =>
	{
		const term = fakeTerminal(
			{
				cap: 60,
				page: 40,
			},
		);
		const marks = createPromptMarks(term);
		for (const row of [0, 30, 50])
		{
			marks.write(encoder.encode("\n".repeat(row - (term.scrollback + term.cursorY))));
			marks.write(encoder.encode("\u001B]133;A\u0007\u001B]133;B\u0007\u001B]133;C\u0007\u001B]133;D;0\u0007"));
		}
		marks.write(encoder.encode("out\n".repeat(70)));
		expect(
			{
				pruned: term.pruned,
				rows: marks.entries.map((entry) => entry.row),
			},
		).toStrictEqual(
			{
				pruned: 40,
				rows: [10],
			},
		);
	});

	it("keeps rows while the alternate screen shows, and drops every command on ESC c", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		marks.write(encoder.encode("\u001B]133;A\u0007\u001B]133;B\u0007\u001B]133;C\u0007\n\n"));
		marks.write(encoder.encode("\u001B[?1049h"));
		marks.write(encoder.encode("\n".repeat(40)));
		marks.write(encoder.encode("\u001B[?1049l"));
		const afterAlternate = marks.entries.map((entry) => entry.row);
		marks.write(encoder.encode("\u001Bc"));
		expect(
			{
				afterAlternate,
				afterReset: marks.entries,
			},
		).toStrictEqual(
			{
				afterAlternate: [0],
				afterReset: [],
			},
		);
	});

	it("keeps rows when only the row count changes, and drops them when a column change reflows the buffer", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term);
		marks.write(encoder.encode("\n".repeat(30)));
		marks.write(encoder.encode("\u001B]133;A\u0007\u001B]133;B\u0007\u001B]133;C\u0007"));
		term.rows = 30;
		term.scrollback = 1;
		term.cursorY = 29;
		marks.handleResize();
		marks.write(encoder.encode("x"));
		const afterRows = marks.entries.map((entry) => entry.row);
		term.cols = 40;
		marks.handleResize();
		expect(
			{
				afterRows,
				afterCols: marks.entries,
			},
		).toStrictEqual(
			{
				afterRows: [30],
				afterCols: [],
			},
		);
	});
});

describe("terminal find", () =>
{
	const PLAIN =
	{
		matchCase: false,
		wholeWord: false,
	};

	/** Runs one find, returning its result with the terminal calls it made. */
	function find(term: FakeTerminal, query: string, mode: TerminalFindMode)
	{
		term.calls.length = 0;
		const result = runTerminalFind(term, terminalMatcher(query, PLAIN), mode);
		return {
			...result,
			calls: [...term.calls],
		};
	}

	it("joins soft-wrapped rows, keeps written trailing spaces, and counts a wide cell as its text", () =>
	{
		const wrapped = fakeTerminal(
			{
				rows: 3,
				cols: 9,
				lines: ["hello wor", "ld foo", "bar"],
			},
		);
		wrapped.wrapped.add(1);
		const wide = fakeTerminal(
			{
				rows: 3,
				cols: 5,
				lines: ["漢字x", "y  ", ""],
			},
		);
		wide.wrapped.add(1);
		expect(
			{
				wrapped: terminalLogicalLines(wrapped.buffer.active),
				wide: terminalLogicalLines(wide.buffer.active),
			},
		).toStrictEqual(
			{
				wrapped: [
					{
						row: 0,
						rowStarts: [0, 9],
						text: "hello world foo",
					},
					{
						row: 2,
						rowStarts: [0],
						text: "bar",
					},
				],
				wide: [
					{
						row: 0,
						rowStarts: [0, 3],
						text: "漢字xy  ",
					},
					{
						row: 2,
						rowStarts: [0],
						text: "",
					},
				],
			},
		);
	});

	it("matches with match case and whole word, and never as a regexp", () =>
	{
		const matchCase =
		{
			...PLAIN,
			matchCase: true,
		};
		const wholeWord =
		{
			...PLAIN,
			wholeWord: true,
		};
		expect(
			{
				plain: terminalMatcher("Foo", PLAIN)?.("a foo FOO"),
				matchCase: terminalMatcher("Foo", matchCase)?.("a foo FOO"),
				wholeWord: terminalMatcher("foo", wholeWord)?.("food foo"),
				literal: terminalMatcher("f.o", PLAIN)?.("foo f.o"),
				empty: terminalMatcher("", PLAIN),
				newline: terminalMatcher("a\nb", PLAIN),
			},
		).toStrictEqual(
			{
				plain: [
					[2, 5],
					[6, 9],
				],
				matchCase: [],
				wholeWord: [[5, 8]],
				literal: [[4, 7]],
				empty: null,
				newline: null,
			},
		);
	});

	it("selects the newest match, then steps both ways and wraps around", () =>
	{
		const term = fakeTerminal(
			{
				rows: 3,
				lines: ["foo", "a foo foo"],
			},
		);
		const modes = ["newest", "next", "next", "previous", "previous", "here"] as const;
		expect(modes.map((mode) => find(term, "foo", mode))).toStrictEqual([
			{
				count: 3,
				index: 2,
				calls: ["select 6,1 to 8,1", "render 0 forced"],
			},
			{
				count: 3,
				index: 0,
				calls: ["select 0,0 to 2,0", "render 0 forced"],
			},
			{
				count: 3,
				index: 1,
				calls: ["select 2,1 to 4,1", "render 0 forced"],
			},
			{
				count: 3,
				index: 0,
				calls: ["select 0,0 to 2,0", "render 0 forced"],
			},
			{
				count: 3,
				index: 2,
				calls: ["select 6,1 to 8,1", "render 0 forced"],
			},
			{
				count: 3,
				index: 2,
				calls: ["select 6,1 to 8,1", "render 0 forced"],
			},
		]);
	});

	it("anchors on the earlier end of the user's selection, and here falls back to the newest match", () =>
	{
		const term = fakeTerminal(
			{
				rows: 3,
				lines: ["foo", "a foo foo"],
			},
		);
		const indexFrom = (x: number, mode: TerminalFindMode): number =>
		{
			term.selection =
			{
				start:
				{
					x: 8,
					y: 1,
				},
				end:
				{
					x,
					y: 1,
				},
			};
			return find(term, "foo", mode).index;
		};
		expect(
			{
				onMatch: (["here", "next", "previous", "none"] as const).map((mode) => indexFrom(2, mode)),
				offMatch: (["here", "next", "previous", "none"] as const).map((mode) => indexFrom(1, mode)),
			},
		).toStrictEqual(
			{
				onMatch: [1, 2, 0, 1],
				offMatch: [2, 1, 0, -1],
			},
		);
	});

	it("selects across a wrap and through a wide character's second column", () =>
	{
		const wrapped = fakeTerminal(
			{
				rows: 2,
				cols: 10,
				lines: ["12345678fo", "ob"],
			},
		);
		wrapped.wrapped.add(1);
		const wide = fakeTerminal(
			{
				rows: 1,
				lines: ["漢字 x"],
			},
		);
		expect([find(wrapped, "foob", "newest").calls[0], find(wide, "漢字", "newest").calls[0]]).toStrictEqual([
			"select 8,0 to 1,1",
			"select 0,0 to 3,0",
		]);
	});

	it("scrolls an off-screen match to mid-viewport, clamped to the buffer, and keeps anchoring on it off screen", () =>
	{
		const lines = Array.from(
			{
				length: 101,
			},
			(_, row) => (row === 2 || row === 40 ? "foo" : ""),
		);
		const term = fakeTerminal(
			{
				rows: 10,
				lines,
			},
		);
		const newest = find(term, "foo", "newest");
		const onScreen = find(term, "foo", "here");
		term.viewportY = 0;
		const previous = find(term, "foo", "previous");
		expect(
			{
				newest,
				onScreen,
				previous,
			},
		).toStrictEqual(
			{
				newest:
				{
					count: 2,
					index: 1,
					calls: ["select 0,40 to 2,40", "line 56", "render 56 forced"],
				},
				onScreen:
				{
					count: 2,
					index: 1,
					calls: ["select 0,40 to 2,40", "render 56 forced"],
				},
				previous:
				{
					count: 2,
					index: 0,
					calls: ["select 0,2 to 2,2", "line 91", "render 91 forced"],
				},
			},
		);
	});

	it("clears the selection with no match or no query, except in mode none, and counts matches without overlap", () =>
	{
		const term = fakeTerminal(
			{
				rows: 1,
				lines: ["aaaa"],
			},
		);
		expect(
			{
				miss: find(term, "b", "newest"),
				emptyQuery: find(term, "", "here"),
				none: find(term, "", "none"),
				overlap: find(term, "aa", "none"),
			},
		).toStrictEqual(
			{
				miss:
				{
					count: 0,
					index: -1,
					calls: ["clear"],
				},
				emptyQuery:
				{
					count: 0,
					index: -1,
					calls: ["clear"],
				},
				none:
				{
					count: 0,
					index: -1,
					calls: [],
				},
				overlap:
				{
					count: 2,
					index: -1,
					calls: [],
				},
			},
		);
	});
});
