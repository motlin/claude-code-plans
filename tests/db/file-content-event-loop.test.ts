import {mkdtempSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {sql} from "drizzle-orm";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";
import {openTestDb, type AppDb} from "../../src/lib/db/connection";
import {replaceDb} from "../../src/lib/db";
import {findStaleFileContentPaths} from "../../src/lib/db/indexer";
import {startStallMonitor} from "../../src/lib/perf/event-loop-stalls";
import {__testing as watcherTesting} from "../../src/lib/watcher";
import {initEmptyRepository, runGit} from "../git-fixture";

// A git checkout or rebase rewrites hundreds of tracked files at once, and the watcher fires one change event per
// file. Indexing that burst must hand the event loop back to requests and SSE streams between files, so no loop turn
// may run more than one file's FTS write. The per-turn write count is the main assertion. The backstop on how long a
// single loop turn ran is measured in this thread's CPU time, not wall time: on a loaded machine the thread is
// descheduled mid-turn for seconds, which stretches wall-clock stalls without the indexer doing any more work.
const STALL_CPU_BACKSTOP_MS = 1000;
const FILE_COUNT = 100;
const WORDS_PER_FILE = 400;

function fileText(fileIndex: number, generation: number): string
{
	const words: string[] = [];
	for (let wordIndex = 0; wordIndex < WORDS_PER_FILE; wordIndex++)
	{
		words.push(`term${(fileIndex * 7919 + wordIndex * 104_729 + generation) % 50_000}`);
	}
	return `generation${generation} file${fileIndex}\n${words.join(" ")}\n`;
}

/** A root set that counts its lookups, grouped by the event-loop turn they ran in. */
class CountingRootSet extends Set<string>
{
	readonly lookupsByTurn: number[] = [];
	private turnOpen = false;

	override has(path: string): boolean
	{
		if (!this.turnOpen)
		{
			this.turnOpen = true;
			this.lookupsByTurn.push(0);
			setImmediate(() =>
			{
				this.turnOpen = false;
			});
		}
		this.lookupsByTurn[this.lookupsByTurn.length - 1]! += 1;
		return super.has(path);
	}
}

describe("file content indexing and the event loop", () =>
{
	let fixtureDirectory: string;
	let repositoryDirectory: string;
	let db: AppDb;

	beforeEach(() =>
	{
		fixtureDirectory = realpathSync(mkdtempSync(join(tmpdir(), "file-content-event-loop-")));
		repositoryDirectory = join(fixtureDirectory, "repository");
		initEmptyRepository(repositoryDirectory);
		db = openTestDb();
		replaceDb(db);
		watcherTesting.setFileContentRoots([repositoryDirectory]);
	});

	afterEach(() =>
	{
		watcherTesting.setFileContentRoots([]);
		replaceDb(null);
		db.close();
		rmSync(
			fixtureDirectory,
			{
				recursive: true,
				force: true,
			},
		);
	});

	it("indexes a burst of watcher change events in short slices", async () =>
	{
		const filePaths = Array.from(
			{
				length: FILE_COUNT,
			},
			(_, fileIndex) => join(repositoryDirectory, `file-${String(fileIndex).padStart(4, "0")}.txt`),
		);
		for (const [fileIndex, filePath] of filePaths.entries()) writeFileSync(filePath, fileText(fileIndex, 1));
		runGit(repositoryDirectory, ["add", "."]);
		await watcherTesting.handleFileChange(join(repositoryDirectory, ".git", "index"));

		for (const [fileIndex, filePath] of filePaths.entries()) writeFileSync(filePath, fileText(fileIndex, 2));
		let loopTurn = 0;
		let turnOfLastWrite = -1;
		let writesInTurn = 0;
		let maxWritesPerLoopTurn = 0;
		db.index.$client.function("note_file_content_write", () =>
		{
			writesInTurn = loopTurn === turnOfLastWrite ? writesInTurn + 1 : 1;
			turnOfLastWrite = loopTurn;
			maxWritesPerLoopTurn = Math.max(maxWritesPerLoopTurn, writesInTurn);
			return null;
		});
		db.index.$client.exec(
			"CREATE TEMP TRIGGER note_file_content_write AFTER INSERT ON file_content BEGIN SELECT note_file_content_write(); END",
		);
		let countingTurns = true;
		const countTurn = (): void =>
		{
			loopTurn++;
			if (countingTurns) setImmediate(countTurn);
		};
		setImmediate(countTurn);

		let longestStallCpuMs = 0;
		const stopMonitor = startStallMonitor(
			{
				thresholdMs: 0,
				intervalMs: 5,
				readWakeTime: () => null,
				onStall: (stall) =>
				{
					longestStallCpuMs = Math.max(longestStallCpuMs, stall.cpuMs);
				},
			},
		);
		try
		{
			await Promise.all(filePaths.map(async (filePath) => watcherTesting.handleFileChange(filePath)));
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 20);
			});
		}
		finally
		{
			countingTurns = false;
			stopMonitor();
		}

		const rows = db.index.all(sql`SELECT path, content FROM file_content_fts ORDER BY path`);
		const matches = db.index.all(
			sql`SELECT path FROM file_content_fts WHERE file_content_fts MATCH ${"generation2"} ORDER BY path`,
		);
		expect(
			{
				maxWritesPerLoopTurn,
				withinBackstop: longestStallCpuMs <= STALL_CPU_BACKSTOP_MS || Math.round(longestStallCpuMs),
				rows,
				matches,
			},
		).toStrictEqual(
			{
				maxWritesPerLoopTurn: 1,
				withinBackstop: true,
				rows: filePaths.map((path, fileIndex) => (
				{
					path,
					content: fileText(fileIndex, 2),
				})),
				matches: filePaths.map((path) => (
				{
					path,
				})),
			},
		);
	}, 60_000);

	it.each([1, 100])("checks indexed paths for staleness in short slices with %i roots", async (rootCount) =>
	{
		const roots = new CountingRootSet(
			Array.from(
				{
					length: rootCount,
				},
				(_, rootIndex) => `/repositories/repository-${rootIndex}`,
			),
		);
		// Every path takes three lookups: the file, its directory, then its root or the filesystem root.
		const currentPaths = Array.from(
			{
				length: 2498,
			},
			(_, fileIndex) => `/repositories/repository-${fileIndex % rootCount}/src/file-${fileIndex}.txt`,
		);
		const deletedPath = "/repositories/repository-0/src/deleted.txt";
		const outsidePath = "/repositories-old/file.txt";
		const discoveredPaths = new Set(currentPaths);

		const stalePaths = await findStaleFileContentPaths([deletedPath, ...currentPaths, outsidePath], roots, (path) =>
			discoveredPaths.has(path),
		);

		expect(
			{
				lookupsByTurn: roots.lookupsByTurn,
				stalePaths,
			},
		).toStrictEqual(
			{
				lookupsByTurn: [3000, 3000, 1500],
				stalePaths: [deletedPath, outsidePath],
			},
		);
	});
});
