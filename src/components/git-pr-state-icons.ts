import type {GitPrState} from "../lib/pr-status";
import type {IconName} from "./ui/icon";

/** Upstream `Xs`: each PR state's icon and git colour (approved reads as opened, changes requested as closed). */
export const GIT_PR_STATE_ICONS =
{
	open:
	{
		icon: "GitPullRequest",
		color: "var(--color-git-opened)",
		textClass: "text-git-opened",
	},
	approved:
	{
		icon: "CheckCircle",
		color: "var(--color-git-opened)",
		textClass: "text-git-opened",
	},
	changesRequested:
	{
		icon: "XCircle",
		color: "var(--color-git-closed)",
		textClass: "text-git-closed",
	},
	conflicting:
	{
		icon: "GitMergeConflict",
		color: "var(--color-git-conflicting)",
		textClass: "text-git-conflicting",
	},
	draft:
	{
		icon: "GitPullRequestDraft",
		color: "var(--color-git-draft)",
		textClass: "text-git-draft",
	},
	queued:
	{
		icon: "GitMergeQueue",
		color: "var(--color-git-queued)",
		textClass: "text-git-queued",
	},
	merged:
	{
		icon: "GitMergedSimple",
		color: "var(--color-git-merged)",
		textClass: "text-git-merged",
	},
	closed:
	{
		icon: "GitPullRequestClosed",
		color: "var(--color-git-closed)",
		textClass: "text-git-closed",
	},
} as const satisfies Record<
	GitPrState,
	{
		icon: IconName;
		color: string;
		textClass: string;
	}
>;
