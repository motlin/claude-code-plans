import {closeSync, fstatSync, openSync} from "node:fs";
import {trackedReadRange} from "./perf/tracked-fs";
import {isCountableMessageRecord} from "./message-count";
import {asRecord} from "./narrow";
import {defined} from "./defined";
import {SIGNATURE_BYTES} from "./incremental-jsonl";
import {chainSkeleton, computeAbandoned, type AbandonedBranches} from "./transcript-chain";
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

export interface OpenTranscriptFile
{
	fd: number;
	index: TranscriptFileIndex;
	/** The whole file, when the index was just built from it; saves rereading the window. */
	buffer: Buffer | undefined;
}

const CACHE_LIMIT = 8;
const cache = new Map<string, TranscriptFileIndex>();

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

function refreshChain(index: TranscriptFileIndex): void
{
	index.abandoned = computeAbandoned(index.skeletons);
	index.hidden = index.skeletons.map((skeleton) =>
	{
		const uuid = skeleton["uuid"];
		return typeof uuid === "string" && index.abandoned.hidden.has(uuid);
	});
	// A fork can hide lines anywhere in the file, so the prefix sums restart from zero.
	let count = 0;
	index.countableBefore = [0];
	for (const [i, countable] of index.countable.entries())
	{
		if (countable && index.hidden[i] !== true) count += 1;
		index.countableBefore.push(count);
	}
}

/** The up to `SIGNATURE_BYTES` bytes before `consumed`, from `buffer`, which starts at file offset `base`. */
function signatureBefore(buffer: Buffer, base: number, consumed: number): Buffer
{
	const end = consumed - base;
	return Buffer.from(buffer.subarray(Math.max(0, end - SIGNATURE_BYTES), end));
}

function build(
	fd: number,
	size: number,
	mtimeMs: number,
	ino: number,
):
{
	index: TranscriptFileIndex;
	buffer: Buffer;
}
{
	const buffer = trackedReadRange(fd, 0, size, size);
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
	appendLines(index, buffer, 0);
	index.signature = signatureBefore(buffer, 0, index.consumed);
	refreshChain(index);
	return {
		index,
		buffer,
	};
}

/**
 * Extend `index` in place with the bytes appended since it was built. Returns
 * false when the file may no longer start with the indexed bytes: a different
 * inode, or the bytes before `consumed` differ from the stored signature (the
 * CLI removed a line in place, shifting every later byte).
 */
function extend(fd: number, index: TranscriptFileIndex, size: number, mtimeMs: number, ino: number): boolean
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
	refreshChain(index);
	index.size = size;
	index.mtimeMs = mtimeMs;
	return true;
}

/**
 * Open `filePath` and return its index, reusing the cached one while the file's
 * size and mtime are unchanged and extending it when the file only grew. The
 * caller closes `fd`.
 */
export function openTranscriptFile(filePath: string): OpenTranscriptFile
{
	const fd = openSync(filePath, "r");
	try
	{
		const {size, mtimeMs, ino} = fstatSync(fd);
		const cached = cache.get(filePath);
		cache.delete(filePath);
		let result: OpenTranscriptFile;
		if (cached?.size === size && cached.mtimeMs === mtimeMs && cached.ino === ino)
		{
			result =
			{
				fd,
				index: cached,
				buffer: undefined,
			};
		}
		else if (cached !== undefined && size > cached.size && extend(fd, cached, size, mtimeMs, ino))
		{
			result =
			{
				fd,
				index: cached,
				buffer: undefined,
			};
		}
		else
		{
			result =
			{
				fd,
				...build(fd, size, mtimeMs, ino),
			};
		}
		cache.set(filePath, result.index);
		for (const key of cache.keys())
		{
			if (cache.size <= CACHE_LIMIT) break;
			cache.delete(key);
		}
		return result;
	}
	catch (error)
	{
		closeSync(fd);
		throw error;
	}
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
	const {index} = file;
	const lines: Record<string, unknown>[] = [];
	let runStart = start;
	while (runStart < end)
	{
		let runEnd = runStart + 1;
		while (runEnd < end && lineStart(index, runEnd) === lineEnd(index, runEnd - 1) + 1) runEnd += 1;
		const from = lineStart(index, runStart);
		const to = lineEnd(index, runEnd - 1);
		const bytes = file.buffer?.subarray(from, to) ?? trackedReadRange(file.fd, from, to, index.size);
		for (let i = runStart; i < runEnd; i += 1)
		{
			const line = bytes.toString("utf8", lineStart(index, i) - from, lineEnd(index, i) - from);
			lines.push(defined(parseTranscriptLine(line), "An indexed line parses"));
		}
		runStart = runEnd;
	}
	return lines;
}
