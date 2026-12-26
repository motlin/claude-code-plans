import {createReadStream, readFileSync, readSync, type ReadStream} from "node:fs";
import {currentPerfCounters} from "./server-scope";

/**
 * `createReadStream` that reports into the active perf scope: every byte read from disk adds to
 * `jsonl.bytesRead`, and a stream that starts at offset 0 and reaches EOF counts one `jsonl.fullScans`.
 */
export function trackedCreateReadStream(
	path: string,
	options:
	{
		encoding?: BufferEncoding;
		start?: number;
	},
): ReadStream
{
	const stream = createReadStream(path, options);
	const counters = currentPerfCounters();
	if (counters === undefined) return stream;

	const fromStart = (options.start ?? 0) === 0;
	const push = stream.push.bind(stream);
	Object.defineProperty(
		stream,
		"push",
		{
			configurable: true,
			writable: true,
			value(chunk: unknown, encoding?: BufferEncoding): boolean
			{
				if (chunk === null)
				{
					if (fromStart) counters.jsonl.fullScans += 1;
				}
				else if (Buffer.isBuffer(chunk))
				{
					counters.jsonl.bytesRead += chunk.length;
				}
				return push(chunk, encoding);
			},
		},
	);
	return stream;
}

/** `readFileSync(path, "utf-8")` that reports the whole file as bytes read and one full scan. */
export function trackedReadFileSync(path: string): string
{
	const buffer = readFileSync(path);
	const counters = currentPerfCounters();
	if (counters !== undefined)
	{
		counters.jsonl.bytesRead += buffer.length;
		counters.jsonl.fullScans += 1;
	}
	return buffer.toString("utf-8");
}

/** Bytes `[start, end)` of an open file, or up to where the file ends, reported as bytes read. */
function readRange(fd: number, start: number, end: number): Buffer
{
	const buffer = Buffer.alloc(Math.max(0, end - start));
	let filled = 0;
	while (filled < buffer.length)
	{
		const read = readSync(fd, buffer, filled, buffer.length - filled, start + filled);
		if (read === 0) break;
		filled += read;
	}
	const counters = currentPerfCounters();
	if (counters !== undefined) counters.jsonl.bytesRead += filled;
	return filled === buffer.length ? buffer : buffer.subarray(0, filled);
}

/**
 * Bytes `[start, end)` of an open file, reported as bytes read; it counts one full scan when the range covers the
 * whole file (`start` 0 and `end` at `fileSize`).
 */
export function trackedReadRange(fd: number, start: number, end: number, fileSize: number): Buffer
{
	const buffer = readRange(fd, start, end);
	if (start === 0 && end === fileSize) countFullScan();
	return buffer;
}

/**
 * One chunk of a front-to-back read of a whole file, reported as bytes read; the chunk that ends at `fileSize` counts
 * the full scan.
 */
export function trackedReadChunk(fd: number, start: number, end: number, fileSize: number): Buffer
{
	const buffer = readRange(fd, start, end);
	if (end === fileSize) countFullScan();
	return buffer;
}

function countFullScan(): void
{
	const counters = currentPerfCounters();
	if (counters !== undefined) counters.jsonl.fullScans += 1;
}
