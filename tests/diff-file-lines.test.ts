import {getSingularPatch} from "@pierre/diffs";
import {describe, expect, it, vi} from "vite-plus/test";
import
{
	commentsNeedWholeFile,
	countFileLines,
	loadOrGiveUp,
	toLoadedFiles,
	wholeFileState,
} from "../src/components/changes/diff-file-lines";

/** Last hunk ends at new line 5 and old line 4. */
const PATCH = `--- a/src/a.ts
+++ b/src/a.ts
@@ -2,3 +2,4 @@
 two
-three
+THREE
+three-and-a-half
 four
`;

const RENAME_PATCH = `diff --git a/src/old.ts b/src/new.ts
similarity index 100%
rename from src/old.ts
rename to src/new.ts
`;

function lines(count: number): string
{
	return Array.from(
		{
			length: count,
		},
		(_, index) => `line ${index + 1}\n`,
	).join("");
}

describe("countFileLines (upstream pa)", () =>
{
	it("counts lines without counting a trailing newline as one", () =>
	{
		expect(["", "a", "a\n", "a\nb", "a\nb\n", "\n"].map(countFileLines)).toStrictEqual([0, 1, 1, 2, 2, 1]);
	});
});

describe("toLoadedFiles (upstream ma)", () =>
{
	const fileDiff = getSingularPatch(PATCH);

	it("validates loaded sides against the patch", () =>
	{
		expect([
			toLoadedFiles(
				fileDiff,
				{
					path: "src/a.ts",
				},
				{
					oldText: lines(7),
					newText: null,
				},
			),
			toLoadedFiles(
				fileDiff,
				{
					path: "src/a.ts",
				},
				{
					oldText: null,
					newText: lines(9),
				},
			),
			toLoadedFiles(
				fileDiff,
				{
					path: "src/a.ts",
				},
				{
					oldText: lines(7),
					newText: lines(9),
				},
			),
			toLoadedFiles(
				fileDiff,
				{
					path: "src/a.ts",
				},
				{
					oldText: lines(3),
					newText: lines(4),
				},
			),
			toLoadedFiles(
				fileDiff,
				{
					path: "src/a.ts",
					oldPath: "src/was.ts",
				},
				{
					oldText: lines(7),
					newText: lines(8),
				},
			),
		]).toStrictEqual([
			"unavailable",
			"unavailable",
			"drifted",
			"drifted",
			{
				oldFile:
				{
					name: "src/was.ts",
					contents: lines(7),
				},
				newFile:
				{
					name: "src/a.ts",
					contents: lines(8),
				},
			},
		]);
	});

	it("needs only the new side of a pure rename", () =>
	{
		expect(
			toLoadedFiles(
				getSingularPatch(RENAME_PATCH),
				{
					path: "src/new.ts",
					oldPath: "src/old.ts",
				},
				{
					oldText: null,
					newText: "x\n",
				},
			),
		).toStrictEqual(
			{
				oldFile: null,
				newFile:
				{
					name: "src/new.ts",
					contents: "x\n",
				},
			},
		);
	});
});

describe("loadOrGiveUp (upstream bd, without its retries)", () =>
{
	const FILES =
	{
		oldFile:
		{
			name: "a",
			contents: "a\n",
		},
		newFile:
		{
			name: "a",
			contents: "b\n",
		},
	};
	const PENDING = Symbol("pending");

	it("loads once, resolving with the files or saying why it gave up and never settling", async () =>
	{
		vi.useFakeTimers();
		try
		{
			const outcomes = [];
			for (const load of [
				async () => Promise.resolve(FILES),
				async () => Promise.resolve("unavailable" as const),
				async () => Promise.resolve("drifted" as const),
				async () => Promise.reject(new Error("fake read failure")),
			])
			{
				const attempt = vi.fn<Parameters<typeof loadOrGiveUp>[0]>(load);
				const onGiveUp = vi.fn<(reason: string) => void>();
				const loading = loadOrGiveUp(attempt, onGiveUp);
				await vi.advanceTimersByTimeAsync(200_000);
				outcomes.push(
					{
						result: await Promise.race([loading, Promise.resolve(PENDING)]),
						attempts: attempt.mock.calls.length,
						gaveUp: onGiveUp.mock.calls,
					},
				);
			}
			expect(outcomes).toStrictEqual([
				{
					result: FILES,
					attempts: 1,
					gaveUp: [],
				},
				{
					result: PENDING,
					attempts: 1,
					gaveUp: [["This file’s unmodified lines couldn’t be read."]],
				},
				{
					result: PENDING,
					attempts: 1,
					gaveUp: [["This file changed after its diff was loaded."]],
				},
				{
					result: PENDING,
					attempts: 1,
					gaveUp: [["This file’s unmodified lines couldn’t be read: fake read failure."]],
				},
			]);
		}
		finally
		{
			vi.useRealTimers();
		}
	});
});

describe("commentsNeedWholeFile (upstream Id/Nd)", () =>
{
	const fileDiff = getSingularPatch(PATCH);

	it("is true when a comment sits on a line outside every hunk", () =>
	{
		expect([
			commentsNeedWholeFile(fileDiff, []),
			commentsNeedWholeFile(fileDiff, [
				{
					side: "additions",
					line: 2,
				},
			]),
			commentsNeedWholeFile(fileDiff, [
				{
					side: "additions",
					line: 5,
				},
			]),
			commentsNeedWholeFile(fileDiff, [
				{
					side: "additions",
					line: 6,
				},
			]),
			commentsNeedWholeFile(fileDiff, [
				{
					side: "deletions",
					line: 4,
				},
			]),
			commentsNeedWholeFile(fileDiff, [
				{
					side: "deletions",
					line: 5,
				},
			]),
			commentsNeedWholeFile(fileDiff, [
				{
					side: "additions",
					line: 3,
				},
				{
					side: "deletions",
					line: 1,
				},
			]),
		]).toStrictEqual([false, false, false, true, false, true, true]);
	});
});

describe("wholeFileState (upstream Fo wholeFile)", () =>
{
	const base =
	{
		offered: true,
		hasHunks: true,
		status: "modified" as const,
		loaderGaveUp: false,
		shown: false,
		locked: false,
	};

	it("says whether, and how, the whole-file toggle is offered", () =>
	{
		expect([
			wholeFileState(
				{
					...base,
					offered: false,
				},
			),
			wholeFileState(
				{
					...base,
					hasHunks: false,
				},
			),
			wholeFileState(
				{
					...base,
					status: "added",
				},
			),
			wholeFileState(
				{
					...base,
					status: "deleted",
				},
			),
			wholeFileState(
				{
					...base,
					loaderGaveUp: true,
					shown: true,
				},
			),
			wholeFileState(
				{
					...base,
					shown: true,
					locked: true,
				},
			),
			wholeFileState(
				{
					...base,
					shown: true,
				},
			),
			wholeFileState(base),
			wholeFileState(
				{
					...base,
					status: "renamed",
				},
			),
		]).toStrictEqual([undefined, undefined, undefined, undefined, "unread", "locked", "shown", "folded", "folded"]);
	});
});
