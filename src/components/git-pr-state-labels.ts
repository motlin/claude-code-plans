import type {GitPrState} from "../lib/pr-status";

/** Upstream `M1`'s name for each PR state ("#56 · Draft"). */
export const GIT_PR_STATE_LABELS =
{
	open: "Open",
	approved: "Approved",
	changesRequested: "Changes requested",
	draft: "Draft",
	merged: "Merged",
	closed: "Closed",
	conflicting: "Merge conflicts",
	queued: "Queued",
} satisfies Record<GitPrState, string>;
