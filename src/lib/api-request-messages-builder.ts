import type {z} from "zod";
import type {ApiRequestMessage, ApiRequestMessageBlock, ApiRequestMessages} from "./api-request-messages";
import {TranscriptMessageHasher, type TranscriptMessage} from "./api-request-hash";
import {assertNever} from "./assert-never";
import {foldJsonl} from "./incremental-jsonl";
import {ApiRequestBlobRecordSchema, ApiRequestRecordSchema} from "./runtime-schemas";
import {parseTranscriptLine} from "./structured-transcript";

// Server-side: resolves one request's tail to its blobs, or to the transcript records a blob-less hash names. Kept apart from `api-request-messages.ts` so the client,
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

/** The tail of the request whose `id` is `requestId`, or null when no line logs it. */
async function findTail(path: string, requestId: string): Promise<readonly string[] | null>
{
	const idNeedle = `"id":${JSON.stringify(requestId)}`;
	const {tail} = await foldJsonl<
	{
		tail: readonly string[] | null;
	}>(
		path,
		{
			create: () => (
			{
				tail: null,
			}),
			add(state, line)
			{
				if (state.tail !== null) return;
				if (!line.includes('"type":"api-request"') || !line.includes(idNeedle)) return;
				const parsed = ApiRequestRecordSchema.safeParse(parseTranscriptLine(line));
				if (parsed.success && parsed.data.id === requestId) state.tail = parsed.data.tail;
			},
		},
	);
	return tail;
}

/** A transcript message's blocks, through the blob schema so they summarize alike; unrecognized blocks are left out. */
function summarizeTranscriptMessage(hash: string, {role, blocks}: TranscriptMessage): ApiRequestMessage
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

type MessagesByHash = Map<string, ApiRequestMessage>;

/** The messages that blob records hold for `hashes`. Only blob lines naming a hash still to be found are parsed. */
async function findBlobMessages(path: string, hashes: readonly string[]): Promise<MessagesByHash>
{
	const needles = new Map(hashes.map((hash) => [hash, `"hash":${JSON.stringify(hash)}`]));
	return foldJsonl<MessagesByHash>(
		path,
		{
			create: () => new Map(),
			add(byHash, line)
			{
				if (needles.size === 0 || !line.includes('"type":"api-request-blob"')) return;
				if (![...needles.values()].some((needle) => line.includes(needle))) return;
				const parsed = ApiRequestBlobRecordSchema.safeParse(parseTranscriptLine(line));
				if (!parsed.success || !needles.delete(parsed.data.hash)) return;
				const {hash, message} = parsed.data;
				byHash.set(
					hash,
					{
						hash,
						role: message.role,
						blocks: summarizeBlocks(message.content),
					},
				);
			},
		},
	);
}

/** The messages that `hashes` name among the user/assistant records the CLI hashed instead of writing them as blobs. */
async function findTranscriptMessages(path: string, hashes: readonly string[]): Promise<MessagesByHash>
{
	const pending = new Set(hashes);
	const hasher = new TranscriptMessageHasher();
	return foldJsonl<MessagesByHash>(
		path,
		{
			create: () => new Map(),
			add(byHash, line)
			{
				if (pending.size === 0) return;
				if (
					!line.includes('"type":"user"') &&
					!line.includes('"type":"assistant"') &&
					!line.includes("compact_boundary")
				)
				{
					return;
				}
				const record = parseTranscriptLine(line);
				const hash = record === undefined ? null : hasher.note(record);
				if (hash === null || !pending.has(hash)) return;
				const message = hasher.currentMessage();
				if (message === null) return;
				pending.delete(hash);
				byHash.set(hash, summarizeTranscriptMessage(hash, message));
			},
		},
	);
}

/**
 * The messages the request appended after its kept prefix, from the transcript at `path`. Each step streams the file
 * and keeps only what it matches, so nothing holds the whole transcript. The CLI writes a blob only for a message its
 * transcript doesn't already hold, so hashes left over are resolved by hashing the transcript's own messages.
 */
export async function collectApiRequestMessages(path: string, requestId: string): Promise<ApiRequestMessages>
{
	const tail = await findTail(path, requestId);
	if (tail === null) return NOT_FOUND;
	const byHash = await findBlobMessages(path, tail);
	const withoutBlob = tail.filter((hash) => !byHash.has(hash));
	if (withoutBlob.length > 0)
	{
		for (const [hash, message] of await findTranscriptMessages(path, withoutBlob)) byHash.set(hash, message);
	}
	return {
		found: true,
		messages: tail.flatMap((hash) => byHash.get(hash) ?? []),
		missing: tail.filter((hash) => !byHash.has(hash)),
	};
}
