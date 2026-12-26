import {FolderGit2, GitBranch, GitPullRequest, X} from "lucide-react";
import {useCallback, useEffect, useRef, useState} from "react";

import {requestChangesScope} from "../lib/changes-scope-request";
import
{
	type BranchStripSession,
	type LineCounts,
	type PullRequestSummary,
	branchStripVisible,
	middleTruncate,
	pullRequestSummary,
} from "./branch-strip-model";
import {AnimatedDiffStat} from "./diff-stat";
import {GIT_PR_STATE_ICONS} from "./git-pr-state-icons";
import {GIT_PR_STATE_LABELS} from "./git-pr-state-labels";
import {type BranchStripTerminal, GithubCliStatus} from "./github-cli-status";
import {ICON_GLYPHS} from "../lib/icon-glyphs";
import {isRecord} from "../lib/narrow";
import {prGlyph} from "../lib/pr-status";
import {useOptionalPaneHost} from "./panes/pane-host-context";
import {ProjectMenu} from "./session-titlebar";

/** Upstream hides the strip in a tile this narrow or narrower. */
const HIDDEN_AT_OR_BELOW_PX = 320;

/** Longest branch label before the middle is elided; the full name stays in the tooltip. */
const BRANCH_MAX_CHARS = 32;

const DISMISS_KEY_PREFIX = "branch-strip-dismissed:";

const GHOST_BUTTON =
	"inline-flex h-6 min-w-0 shrink-0 cursor-pointer items-center gap-1 rounded-r5 px-1.5 text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus data-[popup-open]:bg-fill-ghost-hover";

function numberAt(data: Record<string, unknown> | null, group: string, key: string)
{
	const value = data?.[group];
	if (!isRecord(value)) return undefined;
	const leaf = value[key];
	return typeof leaf === "number" ? leaf : undefined;
}

/** `+N −M` from the statusline's `cost.total_lines_added/removed`, or null when nothing changed. */
function lineCounts(statusline: Record<string, unknown> | null): LineCounts | null
{
	const additions = numberAt(statusline, "cost", "total_lines_added") ?? 0;
	const deletions = numberAt(statusline, "cost", "total_lines_removed") ?? 0;
	return additions > 0 || deletions > 0
		?
			{
				additions,
				deletions,
			}
		: null;
}

function readDismissed(sessionId: string): boolean
{
	try
	{
		return sessionStorage.getItem(DISMISS_KEY_PREFIX + sessionId) === "1";
	}
	catch
	{
		return false;
	}
}

function writeDismissed(sessionId: string): void
{
	try
	{
		sessionStorage.setItem(DISMISS_KEY_PREFIX + sessionId, "1");
	}
	catch
	{
		// Storage is unavailable; the dismissal lasts until the page reloads.
	}
}

/** Dismissal is per session and per tab, like upstream. */
function useDismissed(sessionId: string): [boolean, () => void]
{
	const [dismissed, setDismissed] = useState(false);
	useEffect(() =>
	{
		// oxlint-disable-next-line react/no-deriving-state-in-effects -- sessionStorage exists only on the client, so reading it during render would break hydration
		setDismissed(readDismissed(sessionId));
	}, [sessionId]);
	const dismiss = useCallback(() =>
	{
		writeDismissed(sessionId);
		setDismissed(true);
	}, [sessionId]);
	return [dismissed, dismiss];
}

function useContainerWidth()
{
	const ref = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState<number | null>(null);
	useEffect(() =>
	{
		const element = ref.current;
		if (element === null || typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver((entries) =>
		{
			const measured = entries[0]?.contentRect.width;
			if (measured !== undefined) setWidth(measured);
		});
		observer.observe(element);
		return () =>
		{
			observer.disconnect();
		};
	}, []);
	return {
		ref,
		width,
	};
}

/** Upstream's clickable env-bar diff button (`pr` in c390f938b): the animated `Qe` stat, tooltip "View changes". */
function DiffStatButton({sessionId, additions, deletions}: {sessionId: string; additions: number; deletions: number})
{
	const host = useOptionalPaneHost();
	return (
		<button
			type="button"
			dir="ltr"
			title="View changes"
			className={GHOST_BUTTON}
			onClick={() =>
			{
				requestChangesScope(sessionId, "branch");
				host?.openPane("changes");
			}}
		>
			<AnimatedDiffStat added={additions} removed={deletions} className="contents text-body-medium" />
		</button>
	);
}

const PR_REPOSITORY_BUTTON =
	"inline-flex h-6 min-w-0 max-w-[160px] shrink cursor-pointer items-center rounded-r5 px-[5px] text-body opacity-60 transition-colors hover:bg-fill-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus data-[popup-open]:bg-fill-ghost-hover";

function PullRequestStripContent({
	sessionId,
	session,
	pr,
}: {
	sessionId: string;
	session: BranchStripSession;
	pr: PullRequestSummary;
})
{
	const state = pr.status === undefined ? undefined : prGlyph(pr.status).state;
	const color = state === undefined ? undefined : GIT_PR_STATE_ICONS[state].color;
	const Icon = state === undefined ? GitPullRequest : ICON_GLYPHS[GIT_PR_STATE_ICONS[state].icon];
	const label = `#${pr.number}`;
	const repositoryName = pr.repository?.slice(pr.repository.lastIndexOf("/") + 1).trim();
	return (
		<>
			<div className="flex min-w-0 flex-1 items-center gap-0">
				<Icon
					aria-hidden
					className="size-4 shrink-0"
					style={
					{
						color,
					}}
				/>
				{pr.url === undefined ? (
					<span
						className="shrink-0 px-[5px] tabular-nums"
						style={
						{
							color,
						}}
					>
						{label}
					</span>
				) : (
					<a
						href={pr.url}
						target="_blank"
						rel="noopener noreferrer"
						className="shrink-0 rounded-r5 px-[5px] tabular-nums hover:underline hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus"
						style={
						{
							color,
						}}
					>
						{label}
					</a>
				)}
				{pr.repository !== undefined && repositoryName && (
					<>
						<span aria-hidden className="w-3 min-w-0 shrink" />
						<ProjectMenu
							sessionId={sessionId}
							session={session}
							aria-label={`Repository ${pr.repository}`}
							title={pr.repository}
							className={PR_REPOSITORY_BUTTON}
							style={
							{
								color,
							}}
						>
							<span className="truncate">{repositoryName}</span>
						</ProjectMenu>
					</>
				)}
			</div>
			<span
				className="shrink-0 whitespace-nowrap"
				style={
				{
					color,
				}}
			>
				{state === undefined ? "Status unknown" : GIT_PR_STATE_LABELS[state]}
			</span>
		</>
	);
}

/**
 * Known PR metadata, or the session branch and cumulative edit counts before a PR.
 * PR head branches and PR diff counts remain absent until the data contract provides them.
 */
export function BranchStrip({
	sessionId,
	session,
	statusline,
	terminal,
}: {
	sessionId: string;
	session: BranchStripSession;
	statusline: Record<string, unknown> | null;
	/** Omitted without a live pane, which leaves the sign-in command copy-only. */
	terminal?: BranchStripTerminal | undefined;
})
{
	const [dismissed, dismiss] = useDismissed(sessionId);
	const {ref, width} = useContainerWidth();
	const counts = lineCounts(statusline);
	const branch = session.gitBranch;
	const pr = pullRequestSummary(session);
	const prColor = pr?.status === undefined ? undefined : GIT_PR_STATE_ICONS[prGlyph(pr.status).state].color;

	if (dismissed || !branchStripVisible(session, counts)) return null;
	const narrow = width !== null && width <= HIDDEN_AT_OR_BELOW_PX;
	const path = session.projectPath ?? session.cwd;
	const StripContainer = pr === null ? "div" : "nav";

	return (
		<div ref={ref}>
			{!narrow && (
				<StripContainer
					aria-label={pr === null ? undefined : "Repository and pull request controls"}
					data-branch-strip=""
					data-pull-request-strip={pr === null ? undefined : ""}
					className={
						pr === null
							? "@container/branch-row mb-2 flex min-h-10 min-w-0 items-center gap-1 rounded-r7 bg-alpha-1 p-2 text-[13px]"
							: "flex min-h-10 min-w-0 items-center gap-[5px] rounded-r7 bg-alpha-1 p-2 text-body text-secondary"
					}
					style={
						prColor === undefined
							? undefined
							:
								{
									backgroundColor: `color-mix(in srgb, ${prColor} 20%, transparent)`,
								}
					}
				>
					{pr === null ? (
						<>
							<ProjectMenu
								sessionId={sessionId}
								session={session}
								title={path ?? session.projectName}
								className={GHOST_BUTTON}
							>
								<FolderGit2 aria-hidden className="size-3.5 shrink-0" />
								<span className="truncate">{session.projectName}</span>
							</ProjectMenu>
							{branch !== null && (
								<span
									data-branch-name=""
									title={branch}
									className="inline-flex min-w-0 items-center gap-1 px-1.5 font-mono text-secondary"
								>
									<GitBranch aria-hidden className="size-3.5 shrink-0" />
									<span className="truncate">{middleTruncate(branch, BRANCH_MAX_CHARS)}</span>
								</span>
							)}
							{counts !== null && <DiffStatButton sessionId={sessionId} {...counts} />}
							<span aria-hidden className="flex-1" />
							{session.githubRemote === true &&
								session.ghStatus !== undefined &&
								session.ghStatus !== "ok" && (
									<GithubCliStatus
										key={sessionId}
										sessionId={sessionId}
										status={session.ghStatus}
										terminal={terminal}
									/>
								)}
						</>
					) : (
						<PullRequestStripContent sessionId={sessionId} session={session} pr={pr} />
					)}
					<button
						type="button"
						aria-label="Dismiss"
						title="Dismiss"
						className={
							pr === null
								? GHOST_BUTTON
								: "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-r5 p-0 text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus"
						}
						style={
						{
							color: prColor,
						}}
						onClick={dismiss}
					>
						<X aria-hidden className={pr === null ? "size-3.5" : "size-4"} />
					</button>
				</StripContainer>
			)}
		</div>
	);
}
