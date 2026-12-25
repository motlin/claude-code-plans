import {normalizeGitBranch} from "./git-branch";

/** What the session chin says about where a session runs; a fact that isn't known is null. */
export interface ComposerRowFacts
{
	folder:
	{
		label: string;
	} | null;
	place:
	{
		label: string;
	};
	branch:
	{
		label: string;
		/** Claude made the name up, so the chin draws only the icon. */
		madeUp: boolean;
	} | null;
}

/** Upstream's pattern for the branch names a bridged session makes up. */
const MADE_UP_BRANCH = /^(worktree-bridge-(cse|session)_\w+|claude\/.+-[0-9a-f]{6})$/;

function lastSegment(path: string): string
{
	return path.slice(path.lastIndexOf("/") + 1);
}

/** The folder, place and branch at the start of the session chin. A worktree session is named after its project's folder. */
export function composerRowFacts({
	projectName,
	projectPath,
	cwd,
	gitBranch,
	hostLabel,
}: {
	projectName: string;
	projectPath: string | null;
	cwd: string | null;
	gitBranch: string | null;
	hostLabel: string | null;
}): ComposerRowFacts
{
	const branch = normalizeGitBranch(gitBranch);
	const namedAfterWorktree =
		branch !== null && cwd !== null && cwd !== projectPath && lastSegment(branch) === lastSegment(cwd);
	return {
		folder:
			projectPath === null && cwd === null
				? null
				:
					{
						label: projectName,
					},
		place:
		{
			label: hostLabel ?? "Local",
		},
		branch:
			branch === null
				? null
				:
					{
						label: branch,
						madeUp: namedAfterWorktree || MADE_UP_BRANCH.test(branch),
					},
	};
}
