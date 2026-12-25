import {folderName} from "./folder-row-names";
import {normalizeGitBranch} from "./git-branch";

/** The original folder, then the worktree Claude made for it, of a path in that worktree. */
const CLAUDE_WORKTREE = /^(.*)\/\.claude\/worktrees\/([^/]+)/u;

/** The folder Claude made a worktree for and the worktree's name, or null for a path outside such a worktree. */
function claudeWorktree(path: string):
{
	originalFolder: string;
	name: string;
} | null
{
	const [, originalFolder, name] = CLAUDE_WORKTREE.exec(path) ?? [];
	return originalFolder === undefined || name === undefined
		? null
		:
			{
				originalFolder,
				name,
			};
}

/** A session's folder as the titlebar and the session chin both name it: a worktree session's is the original folder. */
export function sessionFolderName({projectPath, cwd}: {projectPath: string | null; cwd: string | null}): string | null
{
	const path = projectPath ?? cwd;
	return path === null ? null : folderName(claudeWorktree(path)?.originalFolder ?? path);
}

/** The titlebar environment icon's name and tooltip: where the session runs, then its folder. */
export function sessionOriginLabel({
	hostLabel,
	remoteControlOn,
	folder,
}: {
	hostLabel: string;
	remoteControlOn: boolean;
	folder: string | null;
}): string
{
	return [hostLabel, remoteControlOn ? "Remote Control" : null, folder].filter((part) => part !== null).join(" · ");
}

/** What picking a row of the environment icon's menu does, which its tooltip names. */
export type SessionOriginAction = "Copy path" | "Open in Finder" | "Open repository on GitHub" | "Copy branch name";

/** One known fact in the environment icon's menu. */
export interface SessionOriginRow
{
	kind: "folder" | "worktree" | "repository" | "branch";
	name: string;
	hint: string;
	action: SessionOriginAction;
	/** The whole value the action applies to. */
	value: string;
}

/**
 * The environment icon's menu, a row per known fact. A session in a worktree Claude made lists the original folder
 * first, which can only be copied since the Finder endpoint opens the session's own directory.
 */
export function sessionOriginRows({
	cwd,
	projectPath,
	repositoryUrl,
	gitBranch,
}: {
	cwd: string | null;
	projectPath: string | null;
	repositoryUrl: string | null;
	gitBranch: string | null;
}): SessionOriginRow[]
{
	const rows: SessionOriginRow[] = [];
	const directory = cwd ?? projectPath;
	if (directory !== null)
	{
		const worktree = claudeWorktree(directory);
		if (worktree !== null)
		{
			rows.push(
				{
					kind: "folder",
					name: folderName(worktree.originalFolder),
					hint: "Folder",
					action: "Copy path",
					value: worktree.originalFolder,
				},
			);
		}
		rows.push(
			{
				...(worktree === null
					?
						{
							kind: "folder",
							name: folderName(directory),
							hint: "Folder",
						}
					:
						{
							kind: "worktree",
							name: worktree.name,
							hint: "Worktree",
						}),
				action: "Open in Finder",
				value: directory,
			},
		);
	}
	if (repositoryUrl !== null)
	{
		rows.push(
			{
				kind: "repository",
				name: new URL(repositoryUrl).pathname.slice(1),
				hint: "Repository",
				action: "Open repository on GitHub",
				value: repositoryUrl,
			},
		);
	}
	const branch = normalizeGitBranch(gitBranch);
	if (branch !== null)
	{
		rows.push(
			{
				kind: "branch",
				name: branch,
				hint: "Branch",
				action: "Copy branch name",
				value: branch,
			},
		);
	}
	return rows;
}
