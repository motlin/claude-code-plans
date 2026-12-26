import type {SessionFork} from "./api/sessions";

/**
 * A session's forks by the record each was made at, as the record's index in the transcript. A fork made at a record
 * that isn't loaded, or that a rewind hides, is left out.
 */
export function forkPointsByRecord(
	forks: readonly SessionFork[],
	uuidToLine: ReadonlyMap<string, number>,
): ReadonlyMap<number, readonly string[]>
{
	const points = new Map<number, string[]>();
	for (const {sessionId, messageUuid} of forks)
	{
		const recordIndex = uuidToLine.get(messageUuid);
		if (recordIndex === undefined) continue;
		points.set(recordIndex, [...(points.get(recordIndex) ?? []), sessionId]);
	}
	return points;
}
