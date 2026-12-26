import {z} from "zod";

import {GhCheckRunConclusionSchema, GhStatusContextStateSchema} from "./pr-details";
import
{
	GhPrMergeableSchema,
	GhPrMergeStateStatusSchema,
	GhPrReviewDecisionSchema,
	type MergeVerdict,
	type PrStatus,
} from "./pr-status";
import type {PullRequestState} from "./session-state";
import type {SessionPrLink} from "./sessions";

/**
 * Server-only: the `gh pr list|view` question about a session's PR and its answer, kept out of
 * `pr-status.ts` so client bundles never carry it.
 */

/** GraphQL `CheckStatusState`: how far a check run is. */
export const GhCheckRunStatusSchema = z.enum(["COMPLETED", "IN_PROGRESS", "PENDING", "QUEUED", "REQUESTED", "WAITING"]);

/** One `statusCheckRollup` entry. `gh` picks the fields inside it, so a new one is ignored, not an error. */
const GhRollupCheckSchema = z.discriminatedUnion("__typename", [
	z.object(
		{
			__typename: z.literal("CheckRun"),
			status: GhCheckRunStatusSchema,
			/** Empty until the run completes. */
			conclusion: z.union([GhCheckRunConclusionSchema, z.literal("")]),
		},
	),
	z.object(
		{
			__typename: z.literal("StatusContext"),
			state: GhStatusContextStateSchema,
		},
	),
]);

type PrChecks = NonNullable<PrStatus["checks"]>;

/** Upstream's `JR` (c5da7eb42): a completed check run's bucket, null for the ones it counts in none of the three. */
const CONCLUSION_BUCKETS =
{
	ACTION_REQUIRED: "failed",
	CANCELLED: null,
	FAILURE: "failed",
	NEUTRAL: null,
	SKIPPED: null,
	STALE: "pending",
	STARTUP_FAILURE: "failed",
	SUCCESS: "passed",
	TIMED_OUT: "failed",
} as const satisfies Record<z.infer<typeof GhCheckRunConclusionSchema>, keyof PrChecks | null>;

const CONTEXT_BUCKETS =
{
	ERROR: "failed",
	EXPECTED: "pending",
	FAILURE: "failed",
	PENDING: "pending",
	SUCCESS: "passed",
} as const satisfies Record<z.infer<typeof GhStatusContextStateSchema>, keyof PrChecks>;

function checkBucket(check: z.infer<typeof GhRollupCheckSchema>): keyof PrChecks | null
{
	if (check.__typename === "StatusContext") return CONTEXT_BUCKETS[check.state];
	if (check.status !== "COMPLETED" || check.conclusion === "") return "pending";
	return CONCLUSION_BUCKETS[check.conclusion];
}

/** Upstream's `DR`: the PR's `checks` counts, left out when nothing counts so no icon claims the checks passed. */
function countedChecks(rollup: readonly z.infer<typeof GhRollupCheckSchema>[]):
{
	checks?: PrChecks;
}
{
	const checks: PrChecks =
	{
		passed: 0,
		failed: 0,
		pending: 0,
	};
	for (const check of rollup)
	{
		const bucket = checkBucket(check);
		if (bucket !== null) checks[bucket] += 1;
	}
	return checks.passed + checks.failed + checks.pending === 0
		? {}
		:
			{
				checks,
			};
}

/** One row of `gh pr list|view --json number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup`. */
export const GhPrStateSchema = z.enum(["OPEN", "CLOSED", "MERGED"]);
const GhPrItemSchema = z
	.object(
		{
			number: z.number().int().positive(),
			state: GhPrStateSchema,
			isDraft: z.boolean(),
			additions: z.number().int().nonnegative(),
			deletions: z.number().int().nonnegative(),
			headRefOid: z.string(),
			mergeable: GhPrMergeableSchema,
			mergeStateStatus: GhPrMergeStateStatusSchema,
			/** Empty when the repository requires no review and nobody gave one. */
			reviewDecision: z.union([GhPrReviewDecisionSchema, z.literal("")]),
			statusCheckRollup: z.array(GhRollupCheckSchema),
		},
	)
	.strict();
type GhPrItem = z.infer<typeof GhPrItemSchema>;

const GH_PR_FIELDS =
	"number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup";

/** A PR from `gh pr list|view`, with the merge verdict its `conflicting` flag comes from. */
export interface GhPrAnswer
{
	status: PrStatus;
	verdict: MergeVerdict;
}

function fromGhItem(item: GhPrItem): GhPrAnswer
{
	const state: PullRequestState =
		item.state === "OPEN" ? (item.isDraft ? "draft" : "open") : item.state === "MERGED" ? "merged" : "closed";
	return {
		status:
		{
			number: item.number,
			state,
			additions: item.additions,
			deletions: item.deletions,
			...countedChecks(item.statusCheckRollup),
			review: item.reviewDecision === "" ? null : item.reviewDecision,
		},
		verdict:
		{
			headSha: item.headRefOid,
			mergeable: item.mergeable,
			mergeStateStatus: item.mergeStateStatus,
		},
	};
}

/** Parse `gh pr view --json number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup`; throws on anything off-schema. */
export function parseGhPrView(stdout: string): GhPrAnswer
{
	return fromGhItem(GhPrItemSchema.parse(JSON.parse(stdout)));
}

/**
 * Parse `gh pr list --head <branch> --json number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup` (newest first). An
 * open PR wins over newer closed ones; otherwise the newest PR. Throws on anything off-schema.
 */
export function parseGhPrList(stdout: string): GhPrAnswer | null
{
	const items = z.array(GhPrItemSchema).parse(JSON.parse(stdout));
	const chosen = items.find((item) => item.state === "OPEN") ?? items[0];
	return chosen === undefined ? null : fromGhItem(chosen);
}

export interface GhPrLookup
{
	/** Dedupe key shared by every session asking the same question. */
	key: string;
	args: string[];
	cwd: string | undefined;
	kind: "view" | "list";
}

const DEFAULT_BRANCHES = new Set(["main", "master", "HEAD"]);

/** The `gh` argv answering a session's PR question, or null when there is nothing to ask. */
export function ghPrLookup({
	prLink,
	cwd,
	branch,
}: {
	prLink: SessionPrLink | undefined;
	cwd: string | undefined;
	branch: string | undefined;
}): GhPrLookup | null
{
	if (prLink !== undefined)
	{
		return {
			key: `url:${prLink.url}`,
			args: ["pr", "view", prLink.url, "--json", GH_PR_FIELDS],
			cwd: undefined,
			kind: "view",
		};
	}
	if (cwd === undefined || branch === undefined || DEFAULT_BRANCHES.has(branch)) return null;
	return {
		key: `branch:${cwd}\u0000${branch}`,
		args: ["pr", "list", "--head", branch, "--state", "all", "--limit", "10", "--json", GH_PR_FIELDS],
		cwd,
		kind: "list",
	};
}
