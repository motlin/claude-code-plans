import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {appendFileSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";
import {currentPerfCounters, withPerfScope} from "../src/lib/perf/server-scope";
import {readStructuredTranscript} from "../src/lib/structured-transcript";
import {abandonedInSteps, RECORDS_PER_STEP} from "../src/lib/transcript-chain";
import {yieldToEventLoop} from "../src/lib/cooperative-queue";
import
{
	clearTranscriptFileIndexCache,
	readTranscriptFile,
	type TranscriptFileIndex,
} from "../src/lib/transcript-file-index";

/**
 * The whole-file chain behind every transcript window is cached per file, so a
 * `before` page or a live refetch parses only the window it serves (and, after
 * an append, only the appended lines).
 */

vi.mock("../src/lib/transcript-chain", async (importOriginal) =>
{
	const actual = await importOriginal<typeof import("../src/lib/transcript-chain")>();
	return {
		...actual,
		abandonedInSteps: vi.fn<typeof actual.abandonedInSteps>(actual.abandonedInSteps),
	};
});

const SESSION_ID = "cache-session";

let tempDir: string;
let filePath: string;
let db: AppDb;

beforeEach(() =>
{
	tempDir = mkdtempSync(join(tmpdir(), "structured-transcript-cache-test-"));
	filePath = join(tempDir, `${SESSION_ID}.jsonl`);
	db = openTestDb();
	db.index
		.insert(schema.sessions)
		.values(
			{
				id: SESSION_ID,
				projectId: "test-project",
				title: SESSION_ID,
				createdAt: 0,
				mtimeMs: 0,
				filePath,
			},
		)
		.run();
	vi.mocked(abandonedInSteps).mockClear();
});

afterEach(() =>
{
	db.close();
	rmSync(
		tempDir,
		{
			recursive: true,
			force: true,
		},
	);
});

function user(uuid: string, parentUuid: string | null, content: string): Record<string, unknown>
{
	return {
		type: "user",
		uuid,
		parentUuid,
		timestamp: "2026-10-20T10:00:00.000Z",
		message:
		{
			role: "user",
			content,
		},
	};
}

function assistant(uuid: string, parentUuid: string): Record<string, unknown>
{
	return {
		type: "assistant",
		uuid,
		parentUuid,
		message:
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text: uuid,
				},
			],
		},
	};
}

function toJsonl(records: unknown[]): string
{
	return records.map((record) => JSON.stringify(record)).join("\n") + "\n";
}

function linear(count: number): Record<string, unknown>[]
{
	return Array.from(
		{
			length: count,
		},
		(_, i) =>
			i % 2 === 0
				? user(`u-${i}`, i === 0 ? null : `u-${i - 1}`, `prompt ${i}`)
				: assistant(`u-${i}`, `u-${i - 1}`),
	);
}

async function jsonlCounters<T>(fn: () => Promise<T>): Promise<
{
	result: T;
	bytesRead: number;
	fullScans: number;
}>
{
	return withPerfScope("structured-transcript-cache-test", async () =>
	{
		const result = await fn();
		const counters = currentPerfCounters();
		return {
			result,
			...counters!.jsonl,
		};
	});
}

/** Bump the mtime so an in-place rewrite is distinguishable from the cached version. */
function touchLater(): void
{
	const later = new Date(statSync(filePath).mtimeMs + 10_000);
	utimesSync(filePath, later, later);
}

/** A snapshot of the file's index as one read sees it, and how many event-loop turns passed meanwhile. */
async function readIndex(chunkBytes?: number): Promise<
{
	index: TranscriptFileIndex;
	turns: number;
}>
{
	let turns = 0;
	let building = true;
	const countTurn = (): void =>
	{
		turns += 1;
		if (building) setImmediate(countTurn);
	};
	setImmediate(countTurn);
	const index = await readTranscriptFile(filePath, (file) => structuredClone(file.index), chunkBytes);
	building = false;
	return {
		index,
		turns,
	};
}

/** `readIndex` with nothing cached, so it builds the index cold with this chunk size. */
async function coldBuild(chunkBytes?: number): ReturnType<typeof readIndex>
{
	clearTranscriptFileIndexCache();
	return readIndex(chunkBytes);
}

describe("readTranscriptFile cold build", () =>
{
	it("yields between chunks and gives the index one whole-file chunk gives, lines and characters split across chunks", async () =>
	{
		const records = [
			...linear(4),
			user("a-0", "u-3", "abandoned 🌳 é"),
			user("r-0", "u-3", "replacement 🌲"),
			{
				type: "attachment",
				uuid: "g-0",
				parentUuid: "r-0",
				attachment:
				{
					type: "goal_status",
					met: false,
					condition: "test goal",
				},
			},
		];
		const complete = `${toJsonl(records.slice(0, 3))}\n{not json\n${toJsonl(records.slice(3))}`;
		const last = JSON.stringify(assistant("u-9", "r-0"));

		for (const tail of ["", last.slice(0, 10), last])
		{
			writeFileSync(filePath, complete + tail);
			const size = statSync(filePath).size;
			const whole = await coldBuild();
			expect(whole.turns).toBe(0);
			for (const chunkBytes of [7, 100, Math.floor(size / 2)])
			{
				const chunked = await coldBuild(chunkBytes);
				expect(chunked.index).toStrictEqual(whole.index);
				expect(chunked.turns).toBeGreaterThanOrEqual(Math.floor(size / chunkBytes) - 1);
			}
		}
	});

	it("shares one build between two reads of the same file at once", async () =>
	{
		clearTranscriptFileIndexCache();
		writeFileSync(filePath, toJsonl(linear(10)));

		const {result, fullScans} = await jsonlCounters(async () =>
			Promise.all([
				readTranscriptFile(filePath, ({index}) => index, 100),
				readTranscriptFile(filePath, ({index}) => index, 100),
			]),
		);

		expect(result[1]).toBe(result[0]);
		expect(fullScans).toBe(1);
		expect(vi.mocked(abandonedInSteps)).toHaveBeenCalledTimes(1);
	});

	it("starts over when a line it already read is removed in place during the build", async () =>
	{
		clearTranscriptFileIndexCache();
		const records = linear(10);
		writeFileSync(filePath, toJsonl(records));

		const reading = readIndex(300);
		await yieldToEventLoop();
		const rewritten = [...records.slice(1), ...linear(14).slice(10)];
		writeFileSync(filePath, toJsonl(rewritten));
		const {index} = await reading;

		expect(index).toStrictEqual((await coldBuild()).index);
		expect([...index.uuidLines.keys()]).toStrictEqual(rewritten.map((record) => record["uuid"]));
	});
});

describe("readTranscriptFile chain steps", () =>
{
	const records = linear(RECORDS_PER_STEP + 2);
	const lastUuid = `u-${records.length - 1}`;
	const first = [user("a-0", lastUuid, "abandoned"), user("r-0", lastUuid, "replacement")];
	const second = [user("r-1", lastUuid, "second replacement")];

	/** Reads `records` once, so the next read extends the cached index, and appends `first`. */
	async function cacheThenAppend(): Promise<void>
	{
		writeFileSync(filePath, toJsonl(records));
		await coldBuild();
		appendFileSync(filePath, toJsonl(first));
	}

	it("pauses while it works out a long file's chain after an append, and not at all when the file is unchanged", async () =>
	{
		await cacheThenAppend();
		const chainPauses = [...abandonedInSteps([...records, ...first])].length;

		const appended = await readIndex();
		const unchanged = await readIndex();

		// One more pause for the pass that marks each line hidden or counted.
		expect(appended.turns).toBe(chainPauses + 1);
		expect(unchanged).toStrictEqual(
			{
				index: appended.index,
				turns: 0,
			},
		);
		expect(appended.index).toStrictEqual((await coldBuild()).index);
	});

	it("gives overlapping reads each a whole answer when the file grows during a pause", async () =>
	{
		await cacheThenAppend();

		const readings = Promise.all([readIndex(), readIndex()]);
		await yieldToEventLoop();
		appendFileSync(filePath, toJsonl(second));
		const [before, after] = await readings;

		expect(after.index).toStrictEqual((await coldBuild()).index);
		writeFileSync(filePath, toJsonl([...records, ...first]));
		expect(before.index).toStrictEqual(
			{
				...(await coldBuild()).index,
				mtimeMs: before.index.mtimeMs,
			},
		);
	});

	it("starts over when a line is removed in place during a pause", async () =>
	{
		await cacheThenAppend();

		const reading = readIndex();
		await yieldToEventLoop();
		writeFileSync(filePath, toJsonl([...records.slice(1), ...first, ...second]));
		const {index} = await reading;

		expect(index).toStrictEqual((await coldBuild()).index);
	});
});

describe("readStructuredTranscript chain cache", () =>
{
	it("computes the chain once for two window requests on an unchanged file", async () =>
	{
		writeFileSync(filePath, toJsonl(linear(10)));

		const tail = await readStructuredTranscript(
			db.index,
			SESSION_ID,
			{
				maxRecords: 3,
			},
		);
		const page = await readStructuredTranscript(
			db.index,
			SESSION_ID,
			{
				before: tail.startIndex,
				maxRecords: 3,
			},
		);

		expect(vi.mocked(abandonedInSteps)).toHaveBeenCalledTimes(1);
		expect(tail.records).toStrictEqual(linear(10).slice(7));
		expect(page.records).toStrictEqual(linear(10).slice(4, 7));
		expect(page.startIndex).toBe(4);
		expect(page.precedingMessageCount).toBe(4);
	});

	it("ends where the append reader would: before a last line still being written, past one that only lacks its break", async () =>
	{
		const complete = toJsonl(linear(2));
		const last = JSON.stringify(linear(3)[2]);
		const offsets: number[] = [];
		for (const tail of [last.slice(0, 10), last, `${last}\n`])
		{
			writeFileSync(filePath, complete + tail);
			offsets.push((await readStructuredTranscript(db.index, SESSION_ID)).byteOffset);
		}

		const start = Buffer.byteLength(complete);
		const end = start + Buffer.byteLength(last) + 1;
		expect(offsets).toStrictEqual([start, end, end]);
	});

	it("reads only the served window's bytes once the file is cached, skipping lines that don't parse", async () =>
	{
		const records = linear(10);
		writeFileSync(filePath, `${toJsonl(records.slice(0, 8))}{not json\n${toJsonl(records.slice(8))}`);
		await readStructuredTranscript(db.index, SESSION_ID);

		const {result, bytesRead, fullScans} = await jsonlCounters(async () =>
			readStructuredTranscript(
				db.index,
				SESSION_ID,
				{
					before: 9,
					maxRecords: 2,
				},
			),
		);

		expect(result.records).toStrictEqual(records.slice(7, 9));
		expect(
			{
				bytesRead,
				fullScans,
			},
		).toStrictEqual(
			{
				bytesRead: Buffer.byteLength(toJsonl(records.slice(7, 9))) - 2,
				fullScans: 0,
			},
		);
	});

	it("extends the cached chain from the old end on append, reading only the appended bytes and the window", async () =>
	{
		const records = linear(6);
		writeFileSync(filePath, toJsonl(records));
		await readStructuredTranscript(db.index, SESSION_ID);

		const appended = [user("u-6", "u-5", "prompt 6")];
		appendFileSync(filePath, toJsonl(appended));
		const {result, bytesRead, fullScans} = await jsonlCounters(async () =>
			readStructuredTranscript(
				db.index,
				SESSION_ID,
				{
					maxRecords: 1,
				},
			),
		);

		const appendedBytes = Buffer.byteLength(toJsonl(appended));
		const signatureBytes = Math.min(64, Buffer.byteLength(toJsonl(records)));
		expect(result.records).toStrictEqual(appended);
		expect(result.startIndex).toBe(6);
		expect(result.precedingMessageCount).toBe(6);
		expect(result.byteOffset).toBe(statSync(filePath).size);
		// The appended bytes plus the up to 64 bytes before them, which prove the
		// cached prefix is still there, then the one-line window without its line
		// break.
		expect(
			{
				bytesRead,
				fullScans,
			},
		).toStrictEqual(
			{
				bytesRead: signatureBytes + appendedBytes + appendedBytes - 1,
				fullScans: 0,
			},
		);
	});

	it("re-derives the hidden set when an append forks the chain", async () =>
	{
		writeFileSync(
			filePath,
			toJsonl([user("u-0", null, "first"), assistant("u-1", "u-0"), user("a-0", "u-1", "abandoned")]),
		);
		const before = await readStructuredTranscript(db.index, SESSION_ID);
		expect(before.hiddenUuids).toStrictEqual([]);

		appendFileSync(filePath, toJsonl([user("r", "u-1", "replacement")]));
		const after = await readStructuredTranscript(db.index, SESSION_ID);

		expect(after.hiddenUuids).toStrictEqual(["a-0"]);
		expect(after.cuts).toStrictEqual([
			{
				parentUuid: "u-1",
				replacementUuid: "r",
				at: "2026-10-20T10:00:00.000Z",
				count: 1,
			},
		]);
		expect(after.chainVersion).not.toBe(before.chainVersion);
	});

	it("completes a trailing line that had no newline when the rest of it is appended", async () =>
	{
		const first = JSON.stringify(user("u-0", null, "first"));
		const second = JSON.stringify(user("u-1", "u-0", "second"));
		writeFileSync(filePath, `${first}\n${second.slice(0, 10)}`);
		expect((await readStructuredTranscript(db.index, SESSION_ID)).records).toStrictEqual([
			user("u-0", null, "first"),
		]);

		appendFileSync(filePath, `${second.slice(10)}\n`);
		const transcript = await readStructuredTranscript(db.index, SESSION_ID);

		expect(transcript.records).toStrictEqual([user("u-0", null, "first"), user("u-1", "u-0", "second")]);
	});

	it("rebuilds when the file is rewritten in place", async () =>
	{
		writeFileSync(filePath, toJsonl(linear(4)));
		await readStructuredTranscript(db.index, SESSION_ID);

		const rewritten = linear(4).map((record) => (
		{
			...record,
			uuid: String(record["uuid"]).replace("u", "w"),
		}));
		writeFileSync(filePath, toJsonl(rewritten));
		touchLater();
		const transcript = await readStructuredTranscript(db.index, SESSION_ID);

		expect(transcript.records).toStrictEqual(rewritten);
		expect(vi.mocked(abandonedInSteps)).toHaveBeenCalledTimes(2);
	});

	it("rebuilds when the file shrinks", async () =>
	{
		writeFileSync(filePath, toJsonl(linear(6)));
		await readStructuredTranscript(db.index, SESSION_ID);

		writeFileSync(filePath, toJsonl(linear(2)));
		touchLater();

		expect((await readStructuredTranscript(db.index, SESSION_ID)).records).toStrictEqual(linear(2));
	});

	it("rebuilds when a line was removed in place and the first appended line is exactly as long as the removed one", async () =>
	{
		const records = linear(6);
		writeFileSync(filePath, toJsonl(records));
		await readStructuredTranscript(db.index, SESSION_ID);

		const sameLength = assistant("u-6", "u-5");
		const rewritten = [...records.slice(0, 3), ...records.slice(4), sameLength, user("u-7", "u-6", "prompt 7")];
		expect(Buffer.byteLength(JSON.stringify(sameLength))).toBe(Buffer.byteLength(JSON.stringify(records[3])));
		writeFileSync(filePath, toJsonl(rewritten));
		const transcript = await readStructuredTranscript(
			db.index,
			SESSION_ID,
			{
				maxRecords: 3,
			},
		);

		expect(
			{
				records: transcript.records,
				startIndex: transcript.startIndex,
			},
		).toStrictEqual(
			{
				records: rewritten.slice(4),
				startIndex: 4,
			},
		);
		expect(vi.mocked(abandonedInSteps)).toHaveBeenCalledTimes(2);
	});

	it("rebuilds when a different, larger file is renamed over the transcript", async () =>
	{
		writeFileSync(filePath, toJsonl(linear(4)));
		await readStructuredTranscript(db.index, SESSION_ID);

		const replacement = join(tempDir, "replacement.jsonl");
		writeFileSync(replacement, toJsonl([...linear(4), ...linear(6).slice(4)]));
		renameSync(replacement, filePath);
		const transcript = await readStructuredTranscript(db.index, SESSION_ID);

		expect(transcript.records).toStrictEqual(linear(6));
		expect(vi.mocked(abandonedInSteps)).toHaveBeenCalledTimes(2);
	});
});
