import {closeSync, fstatSync, openSync, type Stats} from "node:fs";
import {runInSteps, yieldToEventLoop} from "./cooperative-queue";
import {KeyedMutex} from "./keyed-mutex";
import {trackedReadChunk, trackedReadRange} from "./perf/tracked-fs";
import {isCountableMessageRecord} from "./message-count";
import {asRecord} from "./narrow";
import {defined} from "./defined";
import {SIGNATURE_BYTES} from "./incremental-jsonl";
import {abandonedInSteps, chainSkeleton, RECORDS_PER_STEP, type AbandonedBranches} from "./transcript-chain";
import {collectClaudeChapters, type ClaudeChapterEntry} from "./session-chapters";
import {goalStatusRow, type GoalStatusRow} from "./session-goal";

/**
 * A per-file index of a transcript JSONL: where each record's line sits, the
 * whole file's active chain, and the countable-message prefix sums. Building it
 * parses every line once; after that a window request reads and parses only
 * the lines it serves, and an append parses only the appended lines.
 *
 * Only lines that parse to a JSON object are indexed. Blank and broken lines
 * have no index, so a window never spends its budget on them, and record
 * indices match the readers and the client, which count parsed records.
 */
export interface TranscriptFileIndex
{
	/** File size, mtime and inode the index was built for. */
	size: number;
	mtimeMs: number;
	ino: number;
	/** The up to `SIGNATURE_BYTES` bytes before `consumed`, re-read before an extend to confirm the prefix is unchanged. */
	signature: Buffer;
	/** Byte offset just after the last line break the index has consumed. */
	consumed: number;
	/** True when the last indexed line has no line break yet, so an append may extend it. A broken tail isn't indexed. */
	partialTail: boolean;
	/** Byte range `[start, end)` of each line, line break excluded. */
	starts: number[];
	ends: number[];
	/** Each line's `chainSkeleton`. */
	skeletons: Record<string, unknown>[];
	/** Line index of each uuid in the file; a uuid on several lines maps to its last. */
	uuidLines: Map<string, number>;
	/** Whether each line is a countable message (message-count.ts), on the chain or not. */
	countable: boolean[];
	/**
	 * `countableBefore[i]` is the countable messages on the active chain in lines
	 * `0..i-1`; one longer than `starts`. Hidden lines don't count, so a window's
	 * numbering matches the session's chain-only message count.
	 */
	countableBefore: number[];
	abandoned: AbandonedBranches;
	/** Whether each line's uuid is on an abandoned branch. */
	hidden: boolean[];
	/** Claude's chapters across the whole file (session-chapters.ts), abandoned branches included. */
	chapters: ClaudeChapterEntry[];
	/** The file's `goal_status` rows (session-goal.ts), abandoned branches included, by line. */
	goalRows:
	{
		recordIndex: number;
		row: GoalStatusRow;
	}[];
}

/** The end of a file, from offset `base`. */
interface FileTail
{
	buffer: Buffer;
	base: number;
}

interface IndexedFile
{
	index: TranscriptFileIndex;
	/** The last bytes read, when the index was just built; saves rereading a window that sits in them. */
	tail: FileTail | undefined;
}

export interface OpenTranscriptFile extends IndexedFile
{
	fd: number;
}

const CACHE_LIMIT = 8;
const cache = new Map<string, TranscriptFileIndex>();
const readings = new KeyedMutex();

/** Drop every cached index. For tests and benchmarks that need a cold read. */
export function clearTranscriptFileIndexCache(): void
{
	cache.clear();
}

/** One JSONL line as a record, or undefined when the line is not a valid JSON object. */
export function parseTranscriptLine(line: string): Record<string, unknown> | undefined
{
	try
	{
		return asRecord(JSON.parse(line));
	}
	catch
	{
		return undefined;
	}
}

const NEWLINE = 0x0a;

/** Append the lines in `buffer` (which starts at file offset `base`) to `index`. */
function appendLines(index: TranscriptFileIndex, buffer: Buffer, base: number): void
{
	let position = 0;
	while (position < buffer.length)
	{
		const newline = buffer.indexOf(NEWLINE, position);
		const end = newline === -1 ? buffer.length : newline;
		const record = parseTranscriptLine(buffer.toString("utf8", position, end));
		if (record !== undefined)
		{
			index.starts.push(base + position);
			index.ends.push(base + end);
			const skeleton = chainSkeleton(record);
			index.skeletons.push(skeleton);
			const uuid = skeleton["uuid"];
			if (typeof uuid === "string") index.uuidLines.set(uuid, index.starts.length - 1);
			index.countable.push(isCountableMessageRecord(record));
			collectClaudeChapters(index.chapters, record, index.starts.length - 1);
			const goalRow = goalStatusRow(record);
			if (goalRow !== null)
				index.goalRows.push(
					{
						recordIndex: index.starts.length - 1,
						row: goalRow,
					},
				);
			index.partialTail = newline === -1;
		}
		if (newline === -1) break;
		index.consumed = base + newline + 1;
		position = newline + 1;
	}
}

/** Work out the chain over every line in `index`, pausing after every `RECORDS_PER_STEP` lines. */
function* chainInSteps(index: TranscriptFileIndex): Generator<void, void>
{
	index.abandoned = yield* abandonedInSteps(index.skeletons);
	// A fork can hide lines anywhere in the file, so the marks and prefix sums restart from zero.
	let count = 0;
	index.hidden = [];
	index.countableBefore = [0];
	for (const [i, skeleton] of index.skeletons.entries())
	{
		if ((i + 1) % RECORDS_PER_STEP === 0) yield;
		const uuid = skeleton["uuid"];
		const isHidden = typeof uuid === "string" && index.abandoned.hidden.has(uuid);
		index.hidden.push(isHidden);
		if (index.countable[i] === true && !isHidden) count += 1;
		index.countableBefore.push(count);
	}
}

/**
 * Refresh the chain of `index`, yielding to the event loop along the way. Bytes appended meanwhile are left for the
 * next read to extend with. Returns false when the file changed during a pause and no longer holds the indexed bytes.
 */
async function refreshChain(fd: number, index: TranscriptFileIndex): Promise<boolean>
{
	await runInSteps(chainInSteps(index));
	if (fstatSync(fd).mtimeMs === index.mtimeMs) return true;
	const {consumed, signature, size} = index;
	return trackedReadRange(fd, consumed - signature.length, consumed, size).equals(signature);
}

/** The up to `SIGNATURE_BYTES` bytes before `consumed`, from `buffer`, which starts at file offset `base`. */
function signatureBefore(buffer: Buffer, base: number, consumed: number): Buffer
{
	const end = consumed - base;
	return Buffer.from(buffer.subarray(Math.max(0, end - SIGNATURE_BYTES), end));
}

/**
 * Bytes a cold build reads and parses between two yields; a few milliseconds of work. The last chunk takes a short
 * remainder with it, so it always holds a whole default transcript window.
 */
const BUILD_CHUNK_BYTES = 1024 * 1024;

/**
 * Index the whole file a chunk at a time, yielding to the event loop between chunks. Bytes appended meanwhile are left
 * for the next read to extend with. Returns undefined when the file no longer holds the bytes already indexed: each
 * chunk re-reads the bytes before it, which shift when the CLI removes an earlier line in place.
 */
async function build(fd: number, {size, mtimeMs, ino}: Stats, chunkBytes: number): Promise<IndexedFile | undefined>
{
	const index: TranscriptFileIndex =
	{
		size,
		mtimeMs,
		ino,
		signature: Buffer.alloc(0),
		consumed: 0,
		partialTail: false,
		starts: [],
		ends: [],
		skeletons: [],
		uuidLines: new Map(),
		countable: [],
		countableBefore: [0],
		abandoned:
		{
			hidden: new Set(),
			cuts: [],
			retracted: [],
		},
		hidden: [],
		chapters: [],
		goalRows: [],
	};
	/** The signature bytes before `consumed` and everything read after it, starting at file offset `base`. */
	let buffer = Buffer.alloc(0);
	let base = 0;
	let position = 0;
	while (position < size)
	{
		if (position > 0) await yieldToEventLoop();
		const overlap = Math.min(SIGNATURE_BYTES, position);
		const end = size - position < 2 * chunkBytes ? size : position + chunkBytes;
		const chunk = trackedReadChunk(fd, position - overlap, end, size);
		const isUnchanged =
			chunk.length === end - position + overlap &&
			chunk.subarray(0, overlap).equals(buffer.subarray(buffer.length - overlap));
		if (!isUnchanged) return undefined;

		const from = Math.max(0, index.consumed - SIGNATURE_BYTES);
		buffer = Buffer.concat([buffer.subarray(from - base), chunk.subarray(overlap)]);
		base = from;
		position = end;
		// Only the last chunk may end in a line without its break; any other partial line waits for the next chunk.
		const linesEnd = end === size ? buffer.length : buffer.lastIndexOf(NEWLINE) + 1;
		appendLines(index, buffer.subarray(index.consumed - base, linesEnd), index.consumed);
	}
	index.signature = signatureBefore(buffer, base, index.consumed);
	if (!(await refreshChain(fd, index))) return undefined;
	return {
		index,
		tail:
		{
			buffer,
			base,
		},
	};
}

/**
 * Extend `index` in place with the bytes appended since it was built. Returns
 * false when the file may no longer start with the indexed bytes: a different
 * inode, or the bytes before `consumed` differ from the stored signature (the
 * CLI removed a line in place, shifting every later byte). `index` is then half
 * updated and must be dropped.
 */
async function extend(fd: number, index: TranscriptFileIndex, {size, mtimeMs, ino}: Stats): Promise<boolean>
{
	if (ino !== index.ino) return false;
	const from = index.consumed - index.signature.length;
	const appended = trackedReadRange(fd, from, size, size);
	if (!appended.subarray(0, index.signature.length).equals(index.signature)) return false;
	if (index.partialTail)
	{
		index.starts.pop();
		index.ends.pop();
		const uuid = index.skeletons.pop()?.["uuid"];
		index.countable.pop();
		const popped = index.starts.length;
		if (typeof uuid === "string" && index.uuidLines.get(uuid) === popped) index.uuidLines.delete(uuid);
		index.chapters = index.chapters.filter((chapter) => chapter.recordIndex !== popped);
		index.goalRows = index.goalRows.filter((goalRow) => goalRow.recordIndex !== popped);
		index.partialTail = false;
	}
	appendLines(index, appended.subarray(index.consumed - from), index.consumed);
	index.signature = signatureBefore(appended, from, index.consumed);
	index.size = size;
	index.mtimeMs = mtimeMs;
	return refreshChain(fd, index);
}

/**
 * Open `filePath` and return what `read` makes of it, reusing the cached index while the file's size and mtime are
 * unchanged and extending it when the file only grew. Reads of one file take turns, so a read that arrives during a
 * cold build waits for it and reuses its index. `read` runs inside its turn and must not keep the file or its index:
 * the next read extends the index in place.
 */
export async function readTranscriptFile<T>(
	filePath: string,
	read: (file: OpenTranscriptFile) => T,
	chunkBytes = BUILD_CHUNK_BYTES,
): Promise<T>
{
	return readings.run(filePath, async () =>
	{
		const fd = openSync(filePath, "r");
		try
		{
			const stats = fstatSync(fd);
			const {size, mtimeMs, ino} = stats;
			const cached = cache.get(filePath);
			cache.delete(filePath);
			const isCurrent =
				cached !== undefined &&
				((cached.size === size && cached.mtimeMs === mtimeMs && cached.ino === ino) ||
					(size > cached.size && (await extend(fd, cached, stats))));
			let result: IndexedFile | undefined = isCurrent
				?
					{
						index: cached,
						tail: undefined,
					}
				: undefined;
			// An extend or a build whose file was rewritten under it indexed bytes that are gone, so index what the file holds now.
			while (result === undefined) result = await build(fd, fstatSync(fd), chunkBytes);
			cache.set(filePath, result.index);
			for (const key of cache.keys())
			{
				if (cache.size <= CACHE_LIMIT) break;
				cache.delete(key);
			}
			return read(
				{
					fd,
					...result,
				},
			);
		}
		finally
		{
			closeSync(fd);
		}
	});
}

/** Byte offset where line `i` starts. */
export function lineStart(index: TranscriptFileIndex, i: number): number
{
	return index.starts[i] ?? index.size;
}

/** Byte offset where line `i` ends, line break excluded. */
export function lineEnd(index: TranscriptFileIndex, i: number): number
{
	return index.ends[i] ?? index.size;
}

/**
 * Lines `[start, end)` of an open transcript file, parsed. Each run of adjacent
 * lines is one read, so the bytes of a stretch the index skipped are not read.
 */
export function readTranscriptLines(file: OpenTranscriptFile, start: number, end: number): Record<string, unknown>[]
{
	const {fd, index, tail} = file;
	const lines: Record<string, unknown>[] = [];
	let runStart = start;
	while (runStart < end)
	{
		let runEnd = runStart + 1;
		while (runEnd < end && lineStart(index, runEnd) === lineEnd(index, runEnd - 1) + 1) runEnd += 1;
		const from = lineStart(index, runStart);
		const to = lineEnd(index, runEnd - 1);
		const bytes =
			tail !== undefined && from >= tail.base
				? tail.buffer.subarray(from - tail.base, to - tail.base)
				: trackedReadRange(fd, from, to, index.size);
		for (let i = runStart; i < runEnd; i += 1)
		{
			const line = bytes.toString("utf8", lineStart(index, i) - from, lineEnd(index, i) - from);
			lines.push(defined(parseTranscriptLine(line), "An indexed line parses"));
		}
		runStart = runEnd;
	}
	return lines;
}
