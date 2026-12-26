import type {ContextAttachment} from "../../lib/context-attach";
import {canMentionPath} from "../../lib/file-mentions";

/** A file's path relative to the working directory, or null outside it. */
export function relativeToCwd(path: string, cwd: string | undefined): string | null
{
	if (cwd === undefined) return null;
	const prefix = `${cwd.replace(/\/+$/, "")}/`;
	return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

/** The path an `@` mention uses: relative inside the working directory, absolute outside. */
export function mentionPath(path: string, cwd: string | undefined): string
{
	return relativeToCwd(path, cwd) ?? path;
}

/** A path with the home folder shortened to `~`, or unchanged outside it. */
export function homeRelative(path: string, homeRoot: string): string
{
	return path === homeRoot || path.startsWith(`${homeRoot}/`) ? `~${path.slice(homeRoot.length)}` : path;
}

/** A path's last segment. */
export function fileBaseName(path: string): string
{
	return path.slice(path.lastIndexOf("/") + 1) || path;
}

/** A file's folder as its tab's tooltip shows it: relative inside the working directory, empty at its root. */
export function shownFolder(path: string, cwd: string | undefined): string
{
	const shown = mentionPath(path, cwd);
	return shown.slice(0, Math.max(0, shown.lastIndexOf("/")));
}

/** The absolute path a mention points at, without a folder's trailing slash; null for a relative one with no cwd. */
export function absoluteMentionPath(path: string, cwd: string | undefined): string | null
{
	const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
	if (trimmed.startsWith("/")) return trimmed;
	if (cwd === undefined) return null;
	return `${cwd.replace(/\/+$/, "")}/${trimmed}`;
}

/** What "Attach as context" attaches for a whole file or folder, or null when its path can't be mentioned. */
export function pathAttachment(path: string, cwd: string | undefined, isDirectory: boolean): ContextAttachment | null
{
	const mention = `${mentionPath(path, cwd)}${isDirectory ? "/" : ""}`;
	if (!canMentionPath(mention)) return null;
	return {
		kind: "file",
		path: mention,
	};
}
