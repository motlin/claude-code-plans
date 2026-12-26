import type {GitPrState} from "../lib/pr-status";
import type {IconName} from "./ui/icon";

/** Upstream `Xs` PR glyph names, for the cds `Icon` and `ICON_GLYPHS`. */
export const GIT_PR_STATE_ICON_NAMES =
{
	opened: "GitPullRequest",
	draft: "GitPullRequestDraft",
	merged: "GitMergedSimple",
	closed: "GitPullRequestClosed",
	conflicting: "GitMergeConflict",
	queued: "GitMergeQueue",
} as const satisfies Record<GitPrState, IconName>;
