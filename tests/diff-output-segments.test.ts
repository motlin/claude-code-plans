import {describe, expect, it} from "vite-plus/test";
import {diffOutputMode, diffOutputSegments} from "../src/lib/diff-output-segments";

const plain = (text: string) => (
{
	text,
});
const removed = (text: string) => (
{
	text,
	paint: "removed",
});
const added = (text: string) => (
{
	text,
	paint: "added",
});
const removedWords = (text: string) => (
{
	text,
	paint: "removed-words",
});
const addedWords = (text: string) => (
{
	text,
	paint: "added-words",
});

describe("diffOutputMode", () =>
{
	it("reads word marks only from a word diff command, and either kind without a command", () =>
	{
		expect(
			["git diff --word-diff", "git diff --color-words=.", "git diff", ""].map((command) =>
				diffOutputMode(command),
			),
		).toStrictEqual(["words", "words", "lines", "either"]);
	});
});

describe("diffOutputSegments", () =>
{
	it("paints the lines a hunk header promises, and nothing outside them", () =>
	{
		const lines = (text: string) => diffOutputSegments(text, "lines");
		expect(
			{
				fileLinesAndTail: lines("--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@ fn\n one\n-two\n+TWO\n three\nafter\n"),
				neighbours: lines("@@ -1,2 +1,2 @@\n-a\n-b\n+c\n+d\n"),
				pastTheCounts: lines("@@ -1 +1 @@\n-a\n+b\n+c\n- d\n"),
				noNewline: lines("@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n"),
				emptyContext: lines("@@ -1,2 +1,2 @@\n\n-a\n+b\n"),
				carriageReturnContext: lines("@@ -1,2 +1,2 @@\r\n\r\n-a\r\n+b\r\n"),
				removedFileLine: lines("@@ -1 +0,0 @@\n--- a"),
				noHunk: lines("-a\n+b\n"),
				mergeDiff: lines("@@@ -1,1 -1,1 +1,1 @@@\n--a\n"),
			},
		).toStrictEqual(
			{
				fileLinesAndTail: [
					plain("--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@ fn\n one\n"),
					removed("-two\n"),
					added("+TWO\n"),
					plain(" three\nafter\n"),
				],
				neighbours: [plain("@@ -1,2 +1,2 @@\n"), removed("-a\n-b\n"), added("+c\n+d\n")],
				pastTheCounts: [plain("@@ -1 +1 @@\n"), removed("-a\n"), added("+b\n"), plain("+c\n- d\n")],
				noNewline: [
					plain("@@ -1 +1 @@\n"),
					removed("-a\n"),
					plain("\\ No newline at end of file\n"),
					added("+b\n"),
				],
				emptyContext: [plain("@@ -1,2 +1,2 @@\n\n"), removed("-a\n"), added("+b\n")],
				carriageReturnContext: [plain("@@ -1,2 +1,2 @@\r\n\r\n"), removed("-a\r\n"), added("+b\r\n")],
				removedFileLine: [plain("@@ -1 +0,0 @@\n"), removed("--- a")],
				noHunk: null,
				mergeDiff: null,
			},
		);
	});

	it("paints closed word marks, unless the lines add up to a line diff", () =>
	{
		const marked = "@@ -1 +1 @@\nthe [-old-] {+new+} word\n";
		const markedRuns = [
			plain("@@ -1 +1 @@\nthe "),
			removedWords("[-old-]"),
			plain(" "),
			addedWords("{+new+}"),
			plain(" word\n"),
		];
		expect(
			{
				words: diffOutputSegments(marked, "words"),
				either: diffOutputSegments(marked, "either"),
				lines: diffOutputSegments(marked, "lines"),
				linesAddUp: diffOutputSegments("@@ -1 +1 @@\n-x[-1-]\n+y\n", "either"),
				unclosed: diffOutputSegments("@@ -1 +1 @@\nx [-old\ny {+n+}\n", "words"),
			},
		).toStrictEqual(
			{
				words: markedRuns,
				either: markedRuns,
				lines: null,
				linesAddUp: [plain("@@ -1 +1 @@\n"), removed("-x[-1-]\n"), added("+y\n")],
				unclosed: [plain("@@ -1 +1 @@\nx [-old\ny "), addedWords("{+n+}"), plain("\n")],
			},
		);
	});

	it("stops cutting at about 2,000 runs and keeps the rest of the text", () =>
	{
		const text = `@@ -1,3000 +1,3000 @@\n${"-a\n+b\n".repeat(3000)}`;
		const runs = diffOutputSegments(text, "lines") ?? [];
		expect(
			{
				withinLimit: runs.length > 1990 && runs.length <= 2002,
				last: runs.at(-1)?.paint,
				joined: runs.map((run) => run.text).join("") === text,
			},
		).toStrictEqual(
			{
				withinLimit: true,
				last: undefined,
				joined: true,
			},
		);
	});
});
