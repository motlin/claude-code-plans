/**
 * Pure utility functions for diff computation, language detection, and
 * line-number extraction. These are safe to import from client-side code
 * (no Shiki, no MarkdownIt, no Node.js dependencies).
 */

import type {FileDiffMetadata} from "@pierre/diffs";
import {structuredPatch} from "diff";
import {defined} from "./defined";

// File links and file views read the language table on the cold load; the diff builders load with the views that draw diffs.
export {detectLanguage} from "./code-language";

type DiffOp = readonly ["equal", string] | readonly ["remove", string] | readonly ["add", string];

interface DiffData
{
	ops: DiffOp[];
	added: number;
	removed: number;
	unifiedHunk?: string | undefined;
	oldContent?: string | undefined;
	newContent?: string | undefined;
	filePath?: string | undefined;
}

const MAX_LCS_MATRIX_CELLS = 250_000;

function computeDiff(oldLines: string[], newLines: string[]): DiffOp[]
{
	let prefixLength = 0;
	while (
		prefixLength < oldLines.length &&
		prefixLength < newLines.length &&
		oldLines[prefixLength] === newLines[prefixLength]
	)
	{
		prefixLength++;
	}

	let suffixLength = 0;
	while (
		suffixLength < oldLines.length - prefixLength &&
		suffixLength < newLines.length - prefixLength &&
		oldLines[oldLines.length - suffixLength - 1] === newLines[newLines.length - suffixLength - 1]
	)
	{
		suffixLength++;
	}

	const oldMiddle = oldLines.slice(prefixLength, oldLines.length - suffixLength);
	const newMiddle = newLines.slice(prefixLength, newLines.length - suffixLength);
	const prefix = oldLines.slice(0, prefixLength).map((line) => ["equal", line] as const);
	const suffix = oldLines.slice(oldLines.length - suffixLength).map((line) => ["equal", line] as const);

	if ((oldMiddle.length + 1) * (newMiddle.length + 1) > MAX_LCS_MATRIX_CELLS)
	{
		return [
			...prefix,
			...oldMiddle.map((line) => ["remove", line] as const),
			...newMiddle.map((line) => ["add", line] as const),
			...suffix,
		];
	}

	const m = oldMiddle.length;
	const n = newMiddle.length;

	// LCS via dynamic programming
	const dp: number[][] = Array.from(
		{
			length: m + 1,
		},
		() =>
			Array.from(
				{
					length: n + 1,
				},
				() => 0,
			),
	);
	for (let i = 1; i <= m; i++)
	{
		const row = defined(dp[i], "LCS row out of range");
		const previousRow = defined(dp[i - 1], "LCS row out of range");
		for (let j = 1; j <= n; j++)
		{
			row[j] =
				oldMiddle[i - 1] === newMiddle[j - 1]
					? (previousRow[j - 1] ?? 0) + 1
					: Math.max(previousRow[j] ?? 0, row[j - 1] ?? 0);
		}
	}

	// Backtrack to produce diff ops
	const ops: DiffOp[] = [];
	let i = m;
	let j = n;
	while (i > 0 || j > 0)
	{
		const oldLine = oldMiddle[i - 1];
		const newLine = newMiddle[j - 1];
		if (oldLine !== undefined && newLine !== undefined && oldLine === newLine)
		{
			ops.push(["equal", oldLine]);
			i--;
			j--;
		}
		else if (newLine !== undefined && (i === 0 || (dp[i]?.[j - 1] ?? 0) >= (dp[i - 1]?.[j] ?? 0)))
		{
			ops.push(["add", newLine]);
			j--;
		}
		else
		{
			ops.push(["remove", defined(oldLine, "LCS backtrack ran past the old lines")]);
			i--;
		}
	}
	ops.reverse();
	return [...prefix, ...ops, ...suffix];
}

export function computeDiffData(oldStr: string, newStr: string): DiffData
{
	const ops = computeDiff(oldStr.split("\n"), newStr.split("\n"));
	let added = 0;
	let removed = 0;
	for (const [type] of ops)
	{
		if (type === "add") added++;
		else if (type === "remove") removed++;
	}
	return {
		ops,
		added,
		removed,
	};
}

/** Upstream's edit distance, in added plus removed lines, past which it stops diffing. */
const MAX_EDIT_LENGTH = 1000;

/** Whether upstream would give up on diffing this edit and show the removed and added text separately. */
export function editTooLarge(oldText: string, newText: string): boolean
{
	const patch = structuredPatch(
		"file",
		"file",
		oldText,
		newText,
		undefined,
		undefined,
		{
			maxEditLength: MAX_EDIT_LENGTH,
		},
	);
	return patch === undefined;
}

/**
 * Split diff input into lines, treating the empty string as zero lines rather
 * than one empty line. `"".split("\n")` yields `[""]`, which would claim a side
 * has a single blank line that the diff renderer would show as a changed row.
 */
function splitDiffLines(text: string): string[]
{
	return text === "" ? [] : text.split("\n");
}

/**
 * Synthesize a complete unified diff string from the Edit tool's
 * `old_string` / `new_string` fragments, in the git-style format (header +
 * hunks) that `@pierre/diffs` parses. Line numbers are relative to the
 * fragment (starting at 1) -- not the surrounding file -- because the tool
 * payload doesn't capture the full-file context.
 *
 * An empty side uses git's `0,0` convention (as for file creation, which is how
 * the Write tool renders), since a missing side starts at line 0, not line 1.
 */
export function buildUnifiedHunk(oldStr: string, newStr: string, filePath = "file"): string
{
	const oldLines = splitDiffLines(oldStr);
	const newLines = splitDiffLines(newStr);
	const ops = computeDiff(oldLines, newLines);

	const body: string[] = [];
	for (const [type, line] of ops)
	{
		if (type === "equal") body.push(" " + line);
		else if (type === "add") body.push("+" + line);
		else body.push("-" + line);
	}

	const oldStart = oldLines.length === 0 ? 0 : 1;
	const newStart = newLines.length === 0 ? 0 : 1;

	return [
		`diff --git a/${filePath} b/${filePath}`,
		`--- a/${filePath}`,
		`+++ b/${filePath}`,
		`@@ -${oldStart},${oldLines.length} +${newStart},${newLines.length} @@`,
		...body,
	].join("\n");
}

/**
 * Upstream's input-only MultiEdit diff: every edit's lines in one hunk, the
 * edits separated by a context row holding "…".
 */
export function buildMultiEditHunk(
	edits: ReadonlyArray<
	{
		oldString: string;
		newString: string;
	}>,
	filePath = "file",
): string
{
	const body: string[] = [];
	edits.forEach(({oldString, newString}, index) =>
	{
		if (index > 0) body.push(" …");
		for (const [type, line] of computeDiff(splitDiffLines(oldString), splitDiffLines(newString)))
		{
			body.push((type === "equal" ? " " : type === "add" ? "+" : "-") + line);
		}
	});
	const oldCount = body.filter((line) => !line.startsWith("+")).length;
	const newCount = body.filter((line) => !line.startsWith("-")).length;
	return [
		`diff --git a/${filePath} b/${filePath}`,
		`--- a/${filePath}`,
		`+++ b/${filePath}`,
		`@@ -${oldCount === 0 ? 0 : 1},${oldCount} +${newCount === 0 ? 0 : 1},${newCount} @@`,
		...body,
	].join("\n");
}

interface FilePatch
{
	patch: string;
	additions: number;
	deletions: number;
}

/** File content as lines; a single trailing newline terminates the last line rather than adding an empty one. */
function contentLines(text: string): string[]
{
	if (text === "") return [];
	return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

/** One unified-diff hunk, as a tool's `structuredPatch` holds it: each line led by " ", "-" or "+". */
export interface PatchHunk
{
	oldStart: number;
	oldLines: number;
	newStart: number;
	newLines: number;
	lines: string[];
}

/**
 * The hunks of a line diff of two full file versions with `context` lines
 * around each change, merging changes whose context would overlap.
 */
export function buildFileHunks(oldText: string, newText: string, context = 3): PatchHunk[]
{
	const ops = computeDiff(contentLines(oldText), contentLines(newText));

	const oldLineBefore: number[] = [];
	const newLineBefore: number[] = [];
	const changed: number[] = [];
	let oldLine = 0;
	let newLine = 0;
	ops.forEach(([type], index) =>
	{
		oldLineBefore.push(oldLine);
		newLineBefore.push(newLine);
		if (type !== "add") oldLine++;
		if (type !== "remove") newLine++;
		if (type !== "equal") changed.push(index);
	});

	const groups: Array<
	{
		first: number;
		last: number;
	}> = [];
	for (const index of changed)
	{
		const current = groups.at(-1);
		if (current !== undefined && index - current.last - 1 <= 2 * context)
		{
			current.last = index;
		}
		else
		{
			groups.push(
				{
					first: index,
					last: index,
				},
			);
		}
	}

	return groups.map(({first, last}) =>
	{
		const from = Math.max(0, first - context);
		const to = Math.min(ops.length - 1, last + context);
		const hunkOps = ops.slice(from, to + 1);
		const oldCount = hunkOps.filter(([type]) => type !== "add").length;
		const newCount = hunkOps.filter(([type]) => type !== "remove").length;
		return {
			oldStart: defined(oldLineBefore[from], "hunk start out of range") + (oldCount === 0 ? 0 : 1),
			oldLines: oldCount,
			newStart: defined(newLineBefore[from], "hunk start out of range") + (newCount === 0 ? 0 : 1),
			newLines: newCount,
			lines: hunkOps.map(([type, line]) => (type === "equal" ? " " : type === "add" ? "+" : "-") + line),
		};
	});
}

/**
 * Build a git-style unified diff of two full file versions with `context`
 * lines around each change, merging changes whose context would overlap.
 * `oldText === null` marks a newly created file.
 */
export function buildFilePatch(oldText: string | null, newText: string, filePath: string, context = 3): FilePatch
{
	const hunks = buildFileHunks(oldText ?? "", newText, context);
	const body: string[] = [];
	let additions = 0;
	let deletions = 0;
	for (const hunk of hunks)
	{
		body.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
		for (const line of hunk.lines)
		{
			body.push(line);
			if (line.startsWith("+")) additions++;
			else if (line.startsWith("-")) deletions++;
		}
	}

	const path = filePath.replace(/^\/+/, "");
	const header =
		oldText === null
			? [`diff --git a/${path} b/${path}`, "new file mode 100644", "--- /dev/null"]
			: [`diff --git a/${path} b/${path}`, `--- a/${path}`];
	return {
		patch: [...header, `+++ b/${path}`, ...body, ""].join("\n"),
		additions,
		deletions,
	};
}

/**
 * Render tool-reported `structuredPatch` hunks as a git-style unified diff.
 */
export function buildPatchFromHunks(
	hunks: ReadonlyArray<
	{
		oldStart: number;
		oldLines: number;
		newStart: number;
		newLines: number;
		lines: readonly string[];
	}>,
	filePath: string,
): FilePatch
{
	const path = filePath.replace(/^\/+/, "");
	const body: string[] = [];
	let additions = 0;
	let deletions = 0;
	for (const hunk of hunks)
	{
		body.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
		for (const line of hunk.lines)
		{
			body.push(line);
			if (line.startsWith("+")) additions++;
			else if (line.startsWith("-")) deletions++;
		}
	}
	return {
		patch: [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...body, ""].join("\n"),
		additions,
		deletions,
	};
}

/** Upstream's `Z_`: the height the transcript's code scroller clamps at. */
const RESERVE_MAX_PX = 400;

/** Upstream's `ev`: one row more than fills the clamp, so counting can stop there. */
function reserveRowCap(linePx: number): number
{
	return Math.ceil(RESERVE_MAX_PX / linePx) + 1;
}

/** Upstream's `j`: a unified diff's drawn rows, counted only as far as the height reserve needs. */
export function diffReserveRows({hunks}: FileDiffMetadata, linePx: number): number
{
	const cap = reserveRowCap(linePx);
	let rows = 0;
	for (const hunk of hunks)
	{
		for (const content of hunk.hunkContent)
		{
			rows += content.type === "context" ? content.lines : content.deletions + content.additions;
			if (rows >= cap) return cap;
		}
	}
	return rows;
}

/** Upstream's `A`: a text's lines, a final newline ending the last one, counted only as far as the reserve needs. */
export function textReserveRows(text: string, linePx: number): number
{
	if (text === "") return 0;
	const cap = reserveRowCap(linePx);
	let rows = 1;
	let newline = text.indexOf("\n");
	while (newline !== -1 && newline !== text.length - 1 && rows < cap)
	{
		rows++;
		newline = text.indexOf("\n", newline + 1);
	}
	return rows;
}

/** Upstream's `tv`: the height to hold for rows not drawn yet, never past the scroller's clamp. */
export function reservePx(rows: number, linePx: number): number
{
	return Math.min(rows * linePx, RESERVE_MAX_PX);
}

/**
 * Extracts line numbers from Read tool prefixes (e.g., "1→content" -> {content: "content", lineNumber: 1})
 * and removes the prefix from the line.
 * Returns {text, startLine, hasLineNumbers} where:
 * - text: the code without line number prefixes
 * - startLine: the starting line number (or 1 if not found)
 * - hasLineNumbers: whether line numbers were detected in the original text
 */
export function extractLineNumbers(text: string):
{
	text: string;
	startLine: number;
	hasLineNumbers: boolean;
}
{
	const lines = text.split("\n");
	let startLine = 1;
	let hasLineNumbers = false as boolean;

	const processedLines = lines.map((line, index) =>
	{
		// Match line number prefix patterns: "  1→" or "1→" or "1\t"
		const match = line.match(/^\s*(\d+)[→\t]/);
		if (match)
		{
			hasLineNumbers = true;
			if (index === 0)
			{
				startLine = parseInt(defined(match[1], "line-number group missing"), 10);
			}
			// Remove the prefix and preserve the rest of the line
			return line.replace(/^\s*\d+[→\t]/, "");
		}
		return line;
	});

	return {
		text: processedLines.join("\n"),
		startLine: hasLineNumbers ? startLine : 1,
		hasLineNumbers,
	};
}
