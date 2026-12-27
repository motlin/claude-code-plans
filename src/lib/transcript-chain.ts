/**
 * The active chain of a CLI transcript, computed over the whole JSONL file.
 *
 * The CLI keeps abandoned branches in the file: a prompt pulled back and
 * resent, or an interrupted reply followed by a prompt re-parented onto the
 * same parent. Its resume loader walks `parentUuid` from the leaf, so those
 * rows are off the active chain. A plain leaf walk would also drop parallel
 * tool results and compaction preserved segments, which the CLI keeps, so the
 * rule here is narrower: hide only the subtrees of user-prompt siblings that
 * share a parent with an on-chain prompt.
 *
 * See .llm/upstream-sync/features/transcript-active-chain-paging.md.
 */

import {isRecord} from "./narrow";

type TranscriptRecord = Record<string, unknown>;

/** How many records one step of `abandonedInSteps` visits: about a millisecond of work. */
export const RECORDS_PER_STEP = 5000;

export interface AbandonedCut
{
	/** The parent both the abandoned prompt and its replacement hang off. */
	parentUuid: string;
	/** The on-chain sibling prompt that replaced the abandoned one (for a rewind with nothing sent since, the anchor). */
	replacementUuid: string;
	/** The root of the hidden subtree. */
	abandonedUuid: string;
	/** The abandoned prompt's timestamp. */
	at: string;
	/** Size of the hidden subtree, root included. */
	count: number;
}

export interface AbandonedBranches
{
	hidden: Set<string>;
	cuts: AbandonedCut[];
	/** Uuids a later record retracts (`retractedMessageUuids`, `supersedesLimitRefusals`, `supersedesUuids`), in file order; they are in `hidden` too. */
	retracted: string[];
}

function stringField(record: TranscriptRecord, key: string): string | undefined
{
	const value = record[key];
	return typeof value === "string" ? value : undefined;
}

function isMessage(record: TranscriptRecord): boolean
{
	return record["type"] === "user" || record["type"] === "assistant";
}

/** A user record's prompt text (its text blocks joined by spaces), or undefined for tool results and non-text content. */
export function promptText(record: TranscriptRecord): string | undefined
{
	const message = record["message"];
	if (!isRecord(message))
	{
		return undefined;
	}
	const content = message["content"];
	if (typeof content === "string")
	{
		return content;
	}
	if (!Array.isArray(content))
	{
		return undefined;
	}
	let hasToolResult = false;
	const texts: string[] = [];
	for (const block of content)
	{
		if (!isRecord(block))
		{
			continue;
		}
		if (block["type"] === "tool_result")
		{
			hasToolResult = true;
		}
		else if (block["type"] === "text" && typeof block["text"] === "string")
		{
			texts.push(block["text"]);
		}
	}
	return hasToolResult || texts.length === 0 ? undefined : texts.join(" ");
}

/** A user prompt: string content or a text block, not meta, not a tool result, not a task notification. */
export function isPrompt(record: TranscriptRecord): boolean
{
	if (record["type"] !== "user" || record["isMeta"] === true)
	{
		return false;
	}
	const text = promptText(record);
	return text !== undefined && text.trim() !== "" && !text.startsWith("<task-notification");
}

const SKELETON_FIELDS = [
	"type",
	"uuid",
	"parentUuid",
	"isSidechain",
	"isMeta",
	"timestamp",
	"leafUuid",
	"rewound",
	"cutUuid",
	"retractedMessageUuids",
	"supersedesLimitRefusals",
	"supersedesUuids",
] as const;

/**
 * The uuids `record` retracts: a meta retry prompt's `retractedMessageUuids`
 * (the failed tool call it replaces), a reply's `supersedesLimitRefusals`
 * (the usage-limit refusals it got past) and a reply's `supersedesUuids` (the
 * refused attempt a model_refusal_fallback retry replaced).
 */
export function retractedUuids(record: TranscriptRecord): string[]
{
	const uuids: string[] = [];
	for (const field of ["retractedMessageUuids", "supersedesLimitRefusals", "supersedesUuids"])
	{
		const value = record[field];
		if (!Array.isArray(value)) continue;
		for (const uuid of value)
		{
			if (typeof uuid === "string") uuids.push(uuid);
		}
	}
	return uuids;
}

/**
 * The part of a record `computeAbandoned` reads, so a cache can keep a whole
 * file's chain inputs without holding every message body. A prompt keeps only
 * its text; every other record drops `message`, which `computeAbandoned` reads
 * for nothing but prompt detection.
 */
export function chainSkeleton(record: TranscriptRecord): TranscriptRecord
{
	const skeleton: TranscriptRecord = {};
	for (const field of SKELETON_FIELDS)
	{
		if (Object.hasOwn(record, field)) skeleton[field] = record[field];
	}
	if (isPrompt(record))
		skeleton["message"] =
		{
			content: promptText(record),
		};
	return skeleton;
}

/** The nearest user/assistant row at or above `uuid`, or undefined when the walk leaves the file. */
function messageAncestor(byUuid: Map<string, TranscriptRecord>, start: string): string | undefined
{
	const seen = new Set<string>();
	let uuid: string | undefined = start;
	while (uuid !== undefined && !seen.has(uuid))
	{
		seen.add(uuid);
		const current = byUuid.get(uuid);
		if (current === undefined)
		{
			return undefined;
		}
		if (isMessage(current))
		{
			return uuid;
		}
		uuid = stringField(current, "parentUuid");
	}
	return undefined;
}

function* findLeaf(
	byUuid: Map<string, TranscriptRecord>,
	records: TranscriptRecord[],
): Generator<void, string | undefined>
{
	let visited = 0;
	for (const record of records.toReversed())
	{
		if (++visited % RECORDS_PER_STEP === 0) yield;
		if (record["type"] !== "last-prompt")
		{
			continue;
		}
		// A `leafUuid: null` withdrawal has no string and falls through to the next older checkpoint, as the CLI does.
		const leafUuid = stringField(record, "leafUuid");
		if (leafUuid === undefined || !byUuid.has(leafUuid))
		{
			continue;
		}
		const leaf = messageAncestor(byUuid, leafUuid);
		if (leaf !== undefined)
		{
			return leaf;
		}
		break;
	}
	for (const record of records.toReversed())
	{
		if (++visited % RECORDS_PER_STEP === 0) yield;
		const uuid = stringField(record, "uuid");
		if (uuid !== undefined && record["isSidechain"] !== true && isMessage(record))
		{
			return uuid;
		}
	}
	return undefined;
}

export function computeAbandoned(records: TranscriptRecord[]): AbandonedBranches
{
	const steps = abandonedInSteps(records);
	let step = steps.next();
	while (step.done !== true) step = steps.next();
	return step.value;
}

/**
 * `computeAbandoned`, pausing after every `RECORDS_PER_STEP` records it visits: a long transcript has hundreds of
 * thousands, and a server that counts one after each append hands the event loop back at each pause.
 */
export function* abandonedInSteps(records: TranscriptRecord[]): Generator<void, AbandonedBranches>
{
	let visited = 0;
	const byUuid = new Map<string, TranscriptRecord>();
	/** Child uuids per parent uuid, in file order. */
	const children = new Map<string, string[]>();
	/** Each record's position in the file, so a rewind keeps rows written after its checkpoint. */
	const fileIndex = new Map<string, number>();
	for (const [index, record] of records.entries())
	{
		if (++visited % RECORDS_PER_STEP === 0) yield;
		const uuid = stringField(record, "uuid");
		if (uuid === undefined || record["isSidechain"] === true)
		{
			continue;
		}
		byUuid.set(uuid, record);
		fileIndex.set(uuid, index);
		const parentUuid = stringField(record, "parentUuid");
		if (parentUuid !== undefined)
		{
			const siblings = children.get(parentUuid);
			if (siblings === undefined)
			{
				children.set(parentUuid, [uuid]);
			}
			else
			{
				siblings.push(uuid);
			}
		}
	}

	const chain = new Set<string>();
	let uuid = yield* findLeaf(byUuid, records);
	while (uuid !== undefined && !chain.has(uuid))
	{
		if (++visited % RECORDS_PER_STEP === 0) yield;
		const current = byUuid.get(uuid);
		if (current === undefined)
		{
			break;
		}
		chain.add(uuid);
		uuid = stringField(current, "parentUuid");
	}

	const hidden = new Set<string>();
	const cuts: AbandonedCut[] = [];
	/** Hides `root`'s subtree (rows before `limit` in file order only) and returns how many rows it hid. */
	const hideSubtree = (root: string, limit = Number.POSITIVE_INFINITY): number =>
	{
		let count = 0;
		const stack = [root];
		for (let next = stack.pop(); next !== undefined; next = stack.pop())
		{
			if (hidden.has(next) || (fileIndex.get(next) ?? 0) >= limit)
			{
				continue;
			}
			hidden.add(next);
			count++;
			stack.push(...(children.get(next) ?? []));
		}
		return count;
	};
	for (const [parentUuid, siblings] of children)
	{
		if (++visited % RECORDS_PER_STEP === 0) yield;
		const prompts = siblings.filter((sibling) =>
		{
			const record = byUuid.get(sibling);
			return record !== undefined && isPrompt(record);
		});
		if (prompts.length < 2)
		{
			continue;
		}
		const replacementUuid = prompts.find((sibling) => chain.has(sibling));
		if (replacementUuid === undefined)
		{
			continue;
		}
		for (const abandonedUuid of prompts)
		{
			if (chain.has(abandonedUuid))
			{
				continue;
			}
			const count = hideSubtree(abandonedUuid);
			cuts.push(
				{
					parentUuid,
					replacementUuid,
					abandonedUuid,
					at: stringField(byUuid.get(abandonedUuid) ?? {}, "timestamp") ?? "",
					count,
				},
			);
		}
	}

	// Terminal rewinds: each rewound checkpoint whose anchor is on the chain cuts the anchor's off-chain children written before it.
	for (const [checkpointIndex, record] of records.entries())
	{
		if (++visited % RECORDS_PER_STEP === 0) yield;
		if (record["type"] !== "last-prompt" || record["rewound"] !== true)
		{
			continue;
		}
		const leafUuid = stringField(record, "leafUuid");
		const anchor = leafUuid === undefined ? undefined : messageAncestor(byUuid, leafUuid);
		if (anchor === undefined || !chain.has(anchor))
		{
			continue;
		}
		const anchorChildren = children.get(anchor) ?? [];
		const offChain = anchorChildren.filter(
			(child) => !chain.has(child) && (fileIndex.get(child) ?? 0) < checkpointIndex,
		);
		const cutUuid = stringField(record, "cutUuid");
		const roots = cutUuid !== undefined && offChain.includes(cutUuid) ? [cutUuid] : offChain;
		const replacementUuid =
			anchorChildren.find((child) => chain.has(child) && (fileIndex.get(child) ?? 0) > checkpointIndex) ?? anchor;
		for (const abandonedUuid of roots)
		{
			if (hidden.has(abandonedUuid))
			{
				continue;
			}
			const count = hideSubtree(abandonedUuid, checkpointIndex);
			cuts.push(
				{
					parentUuid: anchor,
					replacementUuid,
					abandonedUuid,
					at: stringField(byUuid.get(abandonedUuid) ?? {}, "timestamp") ?? "",
					count,
				},
			);
		}
	}
	const retracted = yield* hideRetracted(records, hidden);
	return {
		hidden,
		cuts,
		retracted,
	};
}

/**
 * Hides the rows a later record retracts. When a response fails to produce a
 * valid tool call, the CLI (2.1.318) keeps the failed assistant row in the file
 * and appends a meta retry prompt whose `retractedMessageUuids` names it;
 * upstream evicts retracted messages. A usage-limit refusal goes the same way
 * once the CLI (2.1.352) writes a reply whose `supersedesLimitRefusals` names
 * it, and a refused attempt once a model_refusal_fallback retry's reply names
 * it in `supersedesUuids` (the CLI also drops those rows from the file, but a
 * live client may already hold them). Only the named rows and the tool results
 * answering them are hidden: the retry hangs off them and stays on the chain.
 * Sidechain rows count too, since a subagent file is all sidechain.
 */
function* hideRetracted(records: TranscriptRecord[], hidden: Set<string>): Generator<void, string[]>
{
	let visited = 0;
	const retracted: string[] = [];
	for (const record of records)
	{
		if (++visited % RECORDS_PER_STEP === 0) yield;
		for (const uuid of retractedUuids(record))
		{
			if (!retracted.includes(uuid)) retracted.push(uuid);
		}
	}
	if (retracted.length === 0) return retracted;
	const retractedSet = new Set(retracted);
	for (const record of records)
	{
		if (++visited % RECORDS_PER_STEP === 0) yield;
		const uuid = stringField(record, "uuid");
		if (uuid === undefined) continue;
		const parentUuid = stringField(record, "parentUuid");
		const ownedToolResult =
			parentUuid !== undefined &&
			retractedSet.has(parentUuid) &&
			record["type"] === "user" &&
			record["isMeta"] !== true &&
			!isPrompt(record);
		if (retractedSet.has(uuid) || ownedToolResult) hidden.add(uuid);
	}
	return retracted;
}
