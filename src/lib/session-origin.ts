import {folderName} from "./folder-row-names";

/** Where Claude keeps the worktrees it makes for a folder, and everything below. */
const CLAUDE_WORKTREE = /\/\.claude\/worktrees\/.*$/u;

/** A session's folder as the titlebar and the session chin both name it: a worktree session's is the original folder. */
export function sessionFolderName({projectPath, cwd}: {projectPath: string | null; cwd: string | null}): string | null
{
	const path = projectPath ?? cwd;
	return path === null ? null : folderName(path.replace(CLAUDE_WORKTREE, ""));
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
