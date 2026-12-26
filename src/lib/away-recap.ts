import {stripAnsi} from "./ansi-codes";
import {isRecord} from "./narrow";
import {recapText} from "./recap-text";
import {typedRecordPromptText} from "./typed-record-prompt";

/** Upstream's session `recap` and `recapAt` (milliseconds). */
export interface AwayRecap
{
	recap: string;
	recapAt: number;
}

/**
 * The newest `away_summary` the CLI wrote since the last typed prompt, or undefined when there is none. The CLI clears
 * its recap when a new prompt runs; the sidebar's index (`SessionIndexState`) applies the same rule. Records on an
 * abandoned branch (`hidden`, by uuid) don't count.
 */
export function trailingAwayRecap(records: readonly unknown[], hidden: ReadonlySet<string>): AwayRecap | undefined
{
	for (const record of records.toReversed())
	{
		if (!isRecord(record)) continue;
		if (typeof record["uuid"] === "string" && hidden.has(record["uuid"])) continue;
		if (typedRecordPromptText(record) !== null) return undefined;
		const {type, subtype, isSidechain, content, timestamp} = record;
		if (type !== "system" || subtype !== "away_summary" || isSidechain === true || typeof content !== "string")
			continue;
		const recap = recapText(stripAnsi(content));
		if (recap === undefined) return undefined;
		return {
			recap,
			// Upstream's `recapAt ?? 0`.
			recapAt: typeof timestamp === "string" ? Date.parse(timestamp) : 0,
		};
	}
	return undefined;
}
