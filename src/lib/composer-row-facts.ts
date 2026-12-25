import {folderName} from "./folder-row-names";
import {normalizeGitBranch} from "./git-branch";
import {sessionFolderName} from "./session-origin";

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

/** The folder, place and branch at the start of the session chin. A worktree session is named after its original folder. */
export function composerRowFacts({
	projectPath,
	cwd,
	gitBranch,
	hostLabel,
}: {
	projectPath: string | null;
	cwd: string | null;
	gitBranch: string | null;
	hostLabel: string | null;
}): ComposerRowFacts
{
	const branch = normalizeGitBranch(gitBranch);
	const namedAfterWorktree =
		branch !== null && cwd !== null && cwd !== projectPath && folderName(branch) === folderName(cwd);
	const folder = sessionFolderName(
		{
			projectPath,
			cwd,
		},
	);
	return {
		folder:
			folder === null
				? null
				:
					{
						label: folder,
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
