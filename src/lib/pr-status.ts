import {z} from "zod";

import {PullRequestStateSchema, type PullRequestState} from "./session-state";
import type {SessionPrLink} from "./sessions";

/** `review` values in the statusline's `~/.claude/gh-pr-status-cache.json`. */
export const GhPrReviewDecisionSchema = z.enum(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"]);

const PrChecksSchema = z
	.object(
		{
			passed: z.number().int(),
			failed: z.number().int(),
			pending: z.number().int(),
		},
	)
	.strict();

/**
 * A session's pull request: its number and a normalized state, plus the url, title, CI checks
 * and review decision when a pr-link record or the statusline PR cache knows them.
 */
export const PrStatusSchema = z
	.object(
		{
			number: z.number().int().positive(),
			state: PullRequestStateSchema,
			url: z.string().optional(),
			title: z.string().optional(),
			checks: PrChecksSchema.optional(),
			review: GhPrReviewDecisionSchema.nullable().optional(),
			/** The PR's head branch, from the `gh api graphql` details fetch. */
			headBranch: z.string().optional(),
			/** Names of the head commit's failing checks, from the details fetch. */
			failingChecks: z.array(z.string()).optional(),
			/** Unresolved review threads, from the details fetch. */
			unresolvedReviewThreads: z.number().int().nonnegative().optional(),
			/** Lines added, from the cache, `gh` or (for open PRs, freshest) the details fetch. */
			additions: z.number().int().nonnegative().optional(),
			/** Lines deleted, from the same sources as `additions`. */
			deletions: z.number().int().nonnegative().optional(),
			/** Whether merging hits conflicts, from `gh` or the details fetch; left out while GitHub works it out. */
			conflicting: z.boolean().optional(),
		},
	)
	.strict();
export type PrStatus = z.infer<typeof PrStatusSchema>;

/** Whether the server's `gh` works: installed and signed in, not on its PATH, or signed out (upstream `ghLookup`). */
export const GhStatusSchema = z.enum(["ok", "missing", "auth"]);
export type GhStatus = z.infer<typeof GhStatusSchema>;

/** Field-by-field equality, so a checks or review change counts as a change. */
export function samePrStatus(a: PrStatus | null | undefined, b: PrStatus | null | undefined)
{
	if (a == null || b == null) return a == null && b == null;
	return (
		a.number === b.number &&
		a.state === b.state &&
		a.url === b.url &&
		a.title === b.title &&
		a.review === b.review &&
		a.checks?.passed === b.checks?.passed &&
		a.checks?.failed === b.checks?.failed &&
		a.checks?.pending === b.checks?.pending &&
		a.headBranch === b.headBranch &&
		a.unresolvedReviewThreads === b.unresolvedReviewThreads &&
		a.additions === b.additions &&
		a.deletions === b.deletions &&
		a.conflicting === b.conflicting &&
		a.failingChecks?.join("\u0000") === b.failingChecks?.join("\u0000")
	);
}

/** GraphQL `MergeableState`, also `gh pr list|view --json mergeable`; UNKNOWN while GitHub works it out. */
export const GhPrMergeableSchema = z.enum(["CONFLICTING", "MERGEABLE", "UNKNOWN"]);

/** GraphQL `MergeStateStatus`, also `gh pr list|view --json mergeStateStatus`; DIRTY means conflicts. */
export const GhPrMergeStateStatusSchema = z.enum([
	"BEHIND",
	"BLOCKED",
	"CLEAN",
	"DIRTY",
	"DRAFT",
	"HAS_HOOKS",
	"UNKNOWN",
	"UNSTABLE",
]);

/** What GitHub says about merging one head commit. */
export interface MergeVerdict
{
	headSha: string;
	mergeable: z.infer<typeof GhPrMergeableSchema>;
	mergeStateStatus: z.infer<typeof GhPrMergeStateStatusSchema>;
}

/** Upstream's `gS`. */
function verdictConflicts(verdict: MergeVerdict): boolean
{
	return verdict.mergeable === "CONFLICTING" || verdict.mergeStateStatus === "DIRTY";
}

/** Upstream's `gS`/`RX`: the PR's `conflicting` flag, left out while GitHub doesn't know. */
export function mergeConflicts(verdict: MergeVerdict):
{
	conflicting?: boolean;
}
{
	const conflicting = verdictConflicts(verdict);
	return !conflicting && verdict.mergeable === "UNKNOWN"
		? {}
		:
			{
				conflicting,
			};
}

/** Upstream's `Mm`: a known conflict stands while GitHub works out the same head commit again. */
export function keepKnownConflict(previous: MergeVerdict | null, next: MergeVerdict): MergeVerdict
{
	return previous !== null &&
		previous.headSha === next.headSha &&
		verdictConflicts(previous) &&
		next.mergeable === "UNKNOWN" &&
		next.mergeStateStatus === "UNKNOWN"
		? previous
		: next;
}

/** One row of `gh pr list|view --json number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus`. */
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
		},
	)
	.strict();
type GhPrItem = z.infer<typeof GhPrItemSchema>;

const GH_PR_FIELDS = "number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus";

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
		},
		verdict:
		{
			headSha: item.headRefOid,
			mergeable: item.mergeable,
			mergeStateStatus: item.mergeStateStatus,
		},
	};
}

/** Parse `gh pr view --json number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus`; throws on anything off-schema. */
export function parseGhPrView(stdout: string): GhPrAnswer
{
	return fromGhItem(GhPrItemSchema.parse(JSON.parse(stdout)));
}

/**
 * Parse `gh pr list --head <branch> --json number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus` (newest first). An
 * open PR wins over newer closed ones; otherwise the newest PR. Throws on anything off-schema.
 */
export function parseGhPrList(stdout: string): GhPrAnswer | null
{
	const items = z.array(GhPrItemSchema).parse(JSON.parse(stdout));
	const chosen = items.find((item) => item.state === "OPEN") ?? items[0];
	return chosen === undefined ? null : fromGhItem(chosen);
}

/** `state` values in the statusline's `~/.claude/gh-pr-status-cache.json`. */
export const GhPrStatusCacheStateSchema = z.enum(["OPEN", "DRAFT", "MERGED", "CLOSED"]);

const GhPrStatusCacheEntrySchema = z
	.object(
		{
			number: z.number().int().positive(),
			title: z.string(),
			state: GhPrStatusCacheStateSchema,
			checks: PrChecksSchema,
			review: GhPrReviewDecisionSchema.nullable(),
			additions: z.number().int().nonnegative(),
			deletions: z.number().int().nonnegative(),
		},
	)
	.strict();

const CACHE_STATES =
{
	OPEN: "open",
	DRAFT: "draft",
	MERGED: "merged",
	CLOSED: "closed",
} as const satisfies Record<z.infer<typeof GhPrStatusCacheStateSchema>, PullRequestState>;

/**
 * Parse `~/.claude/gh-pr-status-cache.json` (PR url → status). Entries that fail the strict
 * schema are skipped so one odd entry cannot hide the rest; unparseable JSON is an empty cache.
 */
export function parseGhPrStatusCache(text: string): Map<string, PrStatus>
{
	const statuses = new Map<string, PrStatus>();
	let raw: unknown;
	try
	{
		raw = JSON.parse(text);
	}
	catch
	{
		return statuses;
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return statuses;
	for (const [url, value] of Object.entries(raw))
	{
		const parsed = GhPrStatusCacheEntrySchema.safeParse(value);
		if (parsed.success)
		{
			const {number, title, state, checks, review, additions, deletions} = parsed.data;
			statuses.set(
				url,
				{
					number,
					state: CACHE_STATES[state],
					url,
					title,
					checks,
					review,
					additions,
					deletions,
				},
			);
		}
	}
	return statuses;
}

/**
 * Source precedence: the indexed `pr-link` record names the PR; its state comes from the
 * statusline cache file, then from `gh`. Without a `pr-link`, a `gh pr list --head` hit stands alone.
 */
export function resolvePrStatus({
	prLink,
	cacheFile,
	gh,
}: {
	prLink: SessionPrLink | undefined;
	cacheFile: ReadonlyMap<string, PrStatus>;
	gh: PrStatus | null | undefined;
}): PrStatus | null
{
	if (prLink !== undefined)
	{
		const cached = cacheFile.get(prLink.url);
		if (cached !== undefined)
			return {
				...cached,
				number: prLink.number,
				url: prLink.url,
			};
		return gh == null
			? null
			:
				{
					...gh,
					number: prLink.number,
					url: prLink.url,
				};
	}
	return gh ?? null;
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

/** Upstream's PR states (shared-18 `Xs`), which every PR icon and card entry draws. */
export type GitPrState = PullRequestState | "approved" | "changesRequested" | "conflicting" | "queued";

/**
 * Upstream's `A_`: an open PR shows requested changes, then a merge conflict, then an approval. `queued` needs a
 * merge-queue source that `PrStatus` doesn't have yet, so nothing local produces it.
 */
function gitPrState(pr: PrStatus): GitPrState
{
	if (pr.state !== "open") return pr.state;
	if (pr.review === "CHANGES_REQUESTED") return "changesRequested";
	if (pr.conflicting === true) return "conflicting";
	if (pr.review === "APPROVED") return "approved";
	return "open";
}

/** A PR status's number and the state every PR icon draws. */
export function prGlyph(pr: PrStatus):
{
	number: number;
	state: GitPrState;
}
{
	return {
		number: pr.number,
		state: gitPrState(pr),
	};
}
