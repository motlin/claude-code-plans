/** Which diff marks a command's output can hold: whole `-`/`+` lines, inline word marks, or either when unknown. */
export type DiffOutputMode = "lines" | "words" | "either";

type DiffPaint = "added" | "removed" | "added-words" | "removed-words";

export interface DiffOutputRun
{
	text: string;
	/** Left out of a run that is not painted. */
	paint?: DiffPaint;
}

/** Upstream c23c27819 `Di`: cutting stops at this many runs, and the rest of the text stays plain. */
const RUN_LIMIT = 2000;

const HUNK_HEADER = /@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const FIRST_HUNK_HEADER = new RegExp(`^${HUNK_HEADER.source}`, "m");

const WORD_MARK = /\[-|\{\+/g;

/** Upstream c5071af19 `pn`. */
export function diffOutputMode(command: string): DiffOutputMode
{
	if (command === "") return "either";
	return /--(?:word-diff|color-words)/.test(command) ? "words" : "lines";
}

/** Upstream c23c27819 `Oi`: cuts a text into runs, each taking the paint named at its start. */
class RunCutter
{
	readonly runs: DiffOutputRun[] = [];
	private readonly text: string;
	private start = 0;
	private paint: DiffPaint | undefined;

	constructor(text: string)
	{
		this.text = text;
	}

	isFull(): boolean
	{
		return this.runs.length >= RUN_LIMIT;
	}

	cut(at: number, nextPaint: DiffPaint | undefined): void
	{
		if (at > this.start)
		{
			const run: DiffOutputRun =
			{
				text: this.text.slice(this.start, at),
			};
			if (this.paint !== undefined) run.paint = this.paint;
			this.runs.push(run);
		}
		this.start = at;
		this.paint = nextPaint;
	}

	/** All the runs, or null when none is painted. */
	finish(): DiffOutputRun[] | null
	{
		this.cut(this.text.length, undefined);
		return this.runs.some((run) => run.paint !== undefined) ? this.runs : null;
	}
}

/** Paints each `[-…-]` and `{+…+}` that closes on its own line, from the first hunk header on. */
function wordRuns(text: string, firstHunk: number): DiffOutputRun[] | null
{
	const cutter = new RunCutter(text);
	let lineStart = firstHunk;
	while (lineStart < text.length && !cutter.isFull())
	{
		const newline = text.indexOf("\n", lineStart);
		const line = text.slice(lineStart, newline === -1 ? undefined : newline);
		// A mark without a close has none later on the line either, so it is looked for only once.
		const unclosed = new Set<string>();
		const marks = new RegExp(WORD_MARK);
		for (let mark = marks.exec(line); mark !== null && !cutter.isFull(); mark = marks.exec(line))
		{
			const [open] = mark;
			const close = open === "[-" ? "-]" : "+}";
			const closeAt = unclosed.has(open) ? -1 : line.indexOf(close, marks.lastIndex);
			if (closeAt === -1)
			{
				unclosed.add(open);
				continue;
			}
			marks.lastIndex = closeAt + close.length;
			cutter.cut(lineStart + mark.index, open === "[-" ? "removed-words" : "added-words");
			cutter.cut(lineStart + marks.lastIndex, undefined);
		}
		lineStart += line.length + 1;
	}
	return cutter.finish();
}

/** Paints the removed and added lines each hunk header promises; `addsUp` when every hunk held just those lines. */
function lineRuns(text: string):
{
	runs: DiffOutputRun[] | null;
	addsUp: boolean;
}
{
	const cutter = new RunCutter(text);
	const header = new RegExp(HUNK_HEADER, "y");
	let removedLeft = 0;
	let addedLeft = 0;
	let addsUp = true;
	let current: DiffPaint | undefined;
	let lineStart = 0;
	while (lineStart < text.length && !cutter.isFull())
	{
		const newline = text.indexOf("\n", lineStart);
		const mark = newline === lineStart || text.startsWith("\r\n", lineStart) ? " " : text[lineStart];
		let paint: DiffPaint | undefined;
		if (mark === "+" && addedLeft > 0)
		{
			addedLeft--;
			paint = "added";
		}
		else if (mark === "-" && removedLeft > 0)
		{
			removedLeft--;
			paint = "removed";
		}
		else if (mark === " " && removedLeft > 0 && addedLeft > 0)
		{
			removedLeft--;
			addedLeft--;
		}
		else if (mark !== "\\")
		{
			addsUp &&= removedLeft + addedLeft === 0;
			header.lastIndex = lineStart;
			const counts = header.exec(text);
			removedLeft = counts === null ? 0 : Number(counts[1] ?? 1);
			addedLeft = counts === null ? 0 : Number(counts[2] ?? 1);
		}
		if (paint !== current)
		{
			cutter.cut(lineStart, paint);
			current = paint;
		}
		lineStart = newline === -1 ? text.length : newline + 1;
	}
	addsUp &&= lineStart < text.length || removedLeft + addedLeft === 0;
	cutter.cut(lineStart, undefined);
	return {
		runs: cutter.finish(),
		addsUp,
	};
}

/**
 * Upstream c23c27819 `Di`: an uncoloured diff cut into painted and plain runs that join back to the text, or null
 * when nothing in it is painted. Only a text with a hunk header is a diff.
 */
export function diffOutputSegments(text: string, mode: DiffOutputMode): DiffOutputRun[] | null
{
	const firstHunk = FIRST_HUNK_HEADER.exec(text);
	if (firstHunk === null) return null;
	const words = mode === "lines" ? null : wordRuns(text, firstHunk.index);
	if (mode === "words") return words;
	const lines = lineRuns(text);
	return words !== null && !(lines.runs !== null && lines.addsUp) ? words : lines.runs;
}
