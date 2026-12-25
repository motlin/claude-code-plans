import type {ToolResultInfo} from "./sessions";
import type {SessionLine} from "./transcript";

export interface ReinviteScanEntry
{
	id: string;
	calls: readonly
	{
		id: string;
		blocked: boolean;
		interrupted: boolean;
	}[];
}

/** Where the scan for new denials starts, and the denied call it has latched. */
export interface ReinviteAnchor
{
	/** The newest entry at mount, or null when the transcript was empty. */
	entryId: string | null;
	/** That entry's last tool call at mount. */
	lastCallId: string | null;
	callId: string | null;
}

/** The transcript's records with their tool calls, as the denial scan reads them. */
export function reinviteScanEntries(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): ReinviteScanEntry[]
{
	const entries: ReinviteScanEntry[] = [];
	for (const line of lines)
	{
		if (!("uuid" in line) || typeof line.uuid !== "string") continue;
		const content = line.type === "assistant" ? line.message?.content : undefined;
		const calls = Array.isArray(content)
			? content.flatMap((block) =>
				{
					if (block.type !== "tool_use") return [];
					const result = toolResultMap.get(block.id);
					return [
						{
							id: block.id,
							blocked: result?.blocked === true,
							interrupted: result?.interrupted === true,
						},
					];
				})
			: [];
		entries.push(
			{
				id: line.uuid,
				calls,
			},
		);
	}
	return entries;
}

function anchorAtNewest(entries: readonly ReinviteScanEntry[]): ReinviteAnchor
{
	const newest = entries.at(-1);
	return {
		entryId: newest?.id ?? null,
		lastCallId: newest?.calls.at(-1)?.id ?? null,
		callId: null,
	};
}

/**
 * Upstream's anchor reducer (`nj`, `QA`): the first run anchors at the newest entry, so history never counts; later
 * runs latch the first policy-denied call after it. An anchor whose entry is gone moves to the newest one. Returns
 * the same anchor when nothing changed.
 */
export function firstNewPolicyDenial(
	entries: readonly ReinviteScanEntry[],
	anchor: ReinviteAnchor | null,
): ReinviteAnchor
{
	if (anchor === null) return anchorAtNewest(entries);
	if (anchor.callId !== null) return anchor;
	const anchorIndex = entries.findIndex((entry) => entry.id === anchor.entryId);
	if (anchor.entryId !== null && anchorIndex === -1) return anchorAtNewest(entries);
	const anchorCalls = entries[anchorIndex]?.calls ?? [];
	const newCalls = [
		...anchorCalls.slice(anchorCalls.findIndex((call) => call.id === anchor.lastCallId) + 1),
		...entries.slice(anchorIndex + 1).flatMap((entry) => entry.calls),
	];
	const denial = newCalls.find((call) => call.blocked && !call.interrupted);
	return denial === undefined
		? anchor
		:
			{
				...anchor,
				callId: denial.id,
			};
}
