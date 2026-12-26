import {closeSync, fstatSync, openSync} from "node:fs";
import type {z} from "zod";
import type {ApiRequestMessage, ApiRequestMessageBlock, ApiRequestMessages} from "./api-request-messages";
import {TranscriptMessageHasher, type HashedRecord} from "./api-request-hash";
import {assertNever} from "./assert-never";
import type {LineRange} from "./incremental-jsonl";
import {trackedReadRange} from "./perf/tracked-fs";
import {ApiRequestBlobRecordSchema, ApiRequestRecordSchema} from "./runtime-schemas";
import {parseTranscriptLine} from "./structured-transcript";

// Server-side: notes where a transcript holds its requests' messages, and reads one request's tail from there. Kept apart from `api-request-messages.ts` so the client,
// which only parses the summary, doesn't download the transcript schemas.

type BlobMessage = z.infer<typeof ApiRequestBlobRecordSchema>["message"];
type Image =
{
	mediaType: string;
	data: string;
};

export const NOT_FOUND: ApiRequestMessages =
{
	found: false,
	messages: [],
	missing: [],
};

function isRecord(value: unknown): value is Record<string, unknown>
{
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A JSON content part's image, when it is a well-formed `{type: "image", source}` block. */
function imageOf(part: Record<string, unknown>): Image | null
{
	const {source} = part;
	if (part["type"] !== "image" || !isRecord(source)) return null;
	const mediaType = source["media_type"];
	const data = source["data"];
	return typeof mediaType === "string" && typeof data === "string"
		?
			{
				mediaType,
				data,
			}
		: null;
}

function summarizeToolResultContent(content: string | readonly unknown[] | undefined)
{
	if (content === undefined)
		return {
			text: "",
			images: [],
		};
	if (typeof content === "string")
		return {
			text: content,
			images: [],
		};
	const texts: string[] = [];
	const images: Image[] = [];
	for (const part of content)
	{
		if (!isRecord(part)) continue;
		if (part["type"] === "text" && typeof part["text"] === "string") texts.push(part["text"]);
		const image = imageOf(part);
		if (image !== null) images.push(image);
	}
	return {
		text: texts.join("\n"),
		images,
	};
}

function summarizeBlocks(content: BlobMessage["content"]): ApiRequestMessageBlock[]
{
	if (typeof content === "string")
		return [
			{
				type: "text",
				text: content,
			},
		];
	return content.map((block): ApiRequestMessageBlock =>
	{
		switch (block.type)
		{
			case "text":
				return {
					type: "text",
					text: block.text,
				};
			case "thinking":
				return {
					type: "thinking",
					text: block.thinking,
				};
			case "tool_use":
				return {
					type: "tool_use",
					id: block.id,
					name: block.name,
					input: JSON.stringify(block.input, null, 2),
				};
			case "tool_result":
				return {
					type: "tool_result",
					toolUseId: block.tool_use_id,
					isError: block.is_error === true,
					...summarizeToolResultContent(block.content),
				};
			case "tool_addition":
				return block.tool.type === "tool_definition"
					?
						{
							type: "tool_addition",
							name: block.tool.definition.name,
							definition: true,
						}
					:
						{
							type: "tool_addition",
							name: block.tool.name,
							definition: false,
						};
			case "tool_removal":
				return {
					type: "tool_removal",
					name: block.tool.name,
				};
			case "image":
				return {
					type: "image",
					mediaType: block.source.media_type,
					data: block.source.data,
				};
			default:
				return assertNever(block);
		}
	});
}

/** A transcript message's blocks, through the blob schema so they summarize alike; unrecognized blocks are left out. */
function summarizeTranscriptMessage(hash: string, role: string, blocks: readonly unknown[]): ApiRequestMessage
{
	const parsed = blocks.flatMap((block) =>
	{
		const result = ApiRequestBlobRecordSchema.safeParse(
			{
				type: "api-request-blob",
				sessionId: "",
				hash,
				message:
				{
					role,
					content: [block],
				},
			},
		);
		return result.success && typeof result.data.message.content !== "string" ? result.data.message.content : [];
	});
	return {
		hash,
		role,
		blocks: summarizeBlocks(parsed),
	};
}

/** The first `count` records of a run: a longer run holds an earlier message in each of its prefixes. */
interface RunPrefix
{
	/** Every record of the run read so far, shared by its prefixes. */
	run: LineRange[];
	count: number;
}

/**
 * Where a transcript holds each request and each message a request's tail can name, so opening one request reads only
 * its own records. Holds byte ranges, never message bodies. The first record of an id or hash wins.
 */
export interface ApiRequestLocations
{
	requests: Map<string, LineRange>;
	blobs: Map<string, LineRange>;
	/** The user/assistant records the CLI hashed instead of writing them as blobs, by the hash of their message. */
	transcriptMessages: Map<string, RunPrefix>;
	hasher: TranscriptMessageHasher;
	/** The run the last user/assistant record belongs to. */
	run: LineRange[];
}

export function createApiRequestLocations(): ApiRequestLocations
{
	return {
		requests: new Map(),
		blobs: new Map(),
		transcriptMessages: new Map(),
		hasher: new TranscriptMessageHasher(),
		run: [],
	};
}

/** Cheap pre-filter for the JSONL lines `addApiRequestMessageLocation` takes. */
export function mightHoldApiRequestMessage(line: string): boolean
{
	return (
		line.includes('"type":"api-request-blob"') ||
		line.includes('"type":"user"') ||
		line.includes('"type":"assistant"') ||
		line.includes("compact_boundary")
	);
}

function setFirst<T>(map: Map<string, T>, key: string, value: T): void
{
	if (!map.has(key)) map.set(key, value);
}

export function addApiRequestLocation({requests}: ApiRequestLocations, requestId: string, range: LineRange): void
{
	setFirst(requests, requestId, range);
}

/** Notes where a blob, user or assistant record is. Other records, and blobs the schema rejects, are skipped. */
export function addApiRequestMessageLocation(
	locations: ApiRequestLocations,
	record: Record<string, unknown>,
	range: LineRange,
): void
{
	const {blobs, transcriptMessages, hasher} = locations;
	if (record["type"] === "api-request-blob")
	{
		const blob = ApiRequestBlobRecordSchema.safeParse(record);
		if (blob.success) setFirst(blobs, blob.data.hash, range);
		return;
	}
	const hashed = hasher.note(record);
	if (hashed === null) return;
	if (hashed.startsRun) locations.run = [];
	const {run} = locations;
	run.push(range);
	setFirst(
		transcriptMessages,
		hashed.hash,
		{
			run,
			count: run.length,
		},
	);
}

type ReadRecord = (range: LineRange) => Record<string, unknown> | undefined;

/** The message of the blob at `range`, or null when the blob for `hash` is no longer there. */
function readBlobMessage(read: ReadRecord, hash: string, range: LineRange): ApiRequestMessage | null
{
	const parsed = ApiRequestBlobRecordSchema.safeParse(read(range));
	if (!parsed.success || parsed.data.hash !== hash) return null;
	const {message} = parsed.data;
	return {
		hash,
		role: message.role,
		blocks: summarizeBlocks(message.content),
	};
}

/** The message the records of a run prefix make up, or null when they no longer hash to `hash`. */
function readTranscriptMessage(read: ReadRecord, hash: string, {run, count}: RunPrefix): ApiRequestMessage | null
{
	const hasher = new TranscriptMessageHasher();
	const blocks: unknown[] = [];
	let last: HashedRecord | null = null;
	for (const range of run.slice(0, count))
	{
		const record = read(range);
		last = record === undefined ? null : hasher.note(record);
		if (last === null) return null;
		blocks.push(...last.blocks);
	}
	return last?.hash === hash ? summarizeTranscriptMessage(hash, last.role, blocks) : null;
}

/**
 * The messages the request appended after its kept prefix, read from where `locations` says the transcript at `path`
 * holds them, or null when one of those places holds something else now. The CLI writes a blob only for a message its
 * transcript doesn't already hold, so a hash without one names some of the transcript's own records.
 */
export function readApiRequestMessages(
	path: string,
	{requests, blobs, transcriptMessages}: ApiRequestLocations,
	requestId: string,
): ApiRequestMessages | null
{
	const requestRange = requests.get(requestId);
	if (requestRange === undefined) return NOT_FOUND;
	const fd = openSync(path, "r");
	try
	{
		const {size} = fstatSync(fd);
		const read: ReadRecord = ({start, end}) =>
			parseTranscriptLine(trackedReadRange(fd, start, end, size).toString("utf-8"));
		const request = ApiRequestRecordSchema.safeParse(read(requestRange));
		if (!request.success || request.data.id !== requestId) return null;
		const messages: ApiRequestMessage[] = [];
		const missing: string[] = [];
		for (const hash of request.data.tail)
		{
			const blob = blobs.get(hash);
			const prefix = transcriptMessages.get(hash);
			let message: ApiRequestMessage | null;
			if (blob !== undefined) message = readBlobMessage(read, hash, blob);
			else if (prefix === undefined)
			{
				missing.push(hash);
				continue;
			}
			else
			{
				message = readTranscriptMessage(read, hash, prefix);
			}
			if (message === null) return null;
			messages.push(message);
		}
		return {
			found: true,
			messages,
			missing,
		};
	}
	finally
	{
		closeSync(fd);
	}
}
