import {assertNever} from "./assert-never";
import type {PrCheckRuns, PrStatusWithCheckRuns} from "./pr-status";

export type PrCiStatus = "passed" | "failed" | "pending" | "skipped" | "loading" | "unavailable";

export interface PrCheckCounts
{
	total: number;
	passed: number;
	failed: number;
	pending: number;
	skipped: number;
	cancelled: number;
	/** GitHub has more checks than were counted. */
	partial: boolean;
}

export interface PrCiSummary
{
	status: PrCiStatus;
	counts: PrCheckCounts;
	/** The mark's name and tooltip. */
	label: string;
	/** What the button shows beside its glyph: the failures, or done/total while checks run. */
	text: string | null;
}

/** Upstream `At`: each status's name without its counts. */
export const PR_CI_LABELS =
{
	failed: "CI: checks failing",
	pending: "CI: checks in progress",
	loading: "CI: checks in progress",
	passed: "CI: all checks passed",
	skipped: "CI: all checks skipped",
	unavailable: "CI: status unavailable",
} as const satisfies Record<PrCiStatus, string>;

function countRuns({runs, truncated}: PrCheckRuns): PrCheckCounts
{
	const counts =
	{
		pass: 0,
		fail: 0,
		pending: 0,
		skipping: 0,
		cancel: 0,
	};
	for (const {bucket} of runs) counts[bucket] += 1;
	return {
		total: runs.length,
		passed: counts.pass,
		failed: counts.fail,
		pending: counts.pending,
		skipped: counts.skipping,
		cancelled: counts.cancel,
		partial: truncated,
	};
}

/** The listed checks when there are any to read, so the button and its popover agree; else the bare totals. */
function checkCounts({checkRuns, checks}: PrStatusWithCheckRuns): PrCheckCounts
{
	if (checkRuns !== undefined) return countRuns(checkRuns);
	const {passed, failed, pending} = checks ??
	{
		passed: 0,
		failed: 0,
		pending: 0,
	};
	return {
		total: passed + failed + pending,
		passed,
		failed,
		pending,
		skipped: 0,
		cancelled: 0,
		partial: false,
	};
}

/** Upstream `mi`. */
function ciStatus(counts: PrCheckCounts, asking: boolean): PrCiStatus
{
	if (counts.total === 0) return asking ? "loading" : "unavailable";
	if (counts.failed > 0) return "failed";
	if (counts.pending > 0) return "pending";
	// A cut list can't vouch for the checks it leaves out.
	if (counts.partial) return "unavailable";
	return counts.passed > 0 ? "passed" : "skipped";
}

function checksWord(count: number): string
{
	return count === 1 ? "check" : "checks";
}

function ciLabel(status: PrCiStatus, {failed, skipped, cancelled}: PrCheckCounts): string
{
	switch (status)
	{
		case "failed":
			return `CI: ${failed} ${checksWord(failed)} failing`;
		case "skipped":
			if (skipped > 0 && cancelled > 0) return `CI: ${skipped} skipped, ${cancelled} cancelled`;
			return skipped > 0
				? `CI: ${skipped} ${checksWord(skipped)} skipped`
				: `CI: ${cancelled} ${checksWord(cancelled)} cancelled`;
		case "passed":
		case "pending":
		case "loading":
		case "unavailable":
			return PR_CI_LABELS[status];
		default:
			return assertNever(status);
	}
}

function ciText(status: PrCiStatus, {total, failed, pending, partial}: PrCheckCounts): string | null
{
	if (status === "failed") return String(failed);
	return status === "pending" && !partial ? `${total - pending}/${total}` : null;
}

/** An open or draft PR's checks as its CI button draws them (upstream `si`). */
export function prCiSummary(pr: PrStatusWithCheckRuns): PrCiSummary
{
	const counts = checkCounts(pr);
	const status = ciStatus(counts, pr.checkRunsPending === true);
	return {
		status,
		counts,
		label: ciLabel(status, counts),
		text: ciText(status, counts),
	};
}
