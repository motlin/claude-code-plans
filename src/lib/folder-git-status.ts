import {stat} from "node:fs/promises";
import {isAbsolute, normalize} from "node:path";
import {type FolderGitStatus, FolderGitStatusSchema} from "./api/home-folder-status";
import {trackedExecFile} from "./perf/tracked-process";

export type FolderGitExec = typeof trackedExecFile;

const NO_STORE =
{
	"Cache-Control": "private, max-age=0, must-revalidate",
};
const GIT_TIMEOUT_MS = 5000;

/**
 * Settings that stop git from running repo-configured programs (fsmonitor hooks) in the folder, which the client
 * chooses. `GIT_OPTIONAL_LOCKS=0` keeps `git status` from rewriting the index, so every command is read-only.
 */
export const SAFE_GIT_CONFIG = ["-c", "core.fsmonitor=false"];

/** The options every git command in a folder runs with. `LC_ALL=C` keeps git's messages in English. */
export function folderGitOptions(folder: string): Parameters<FolderGitExec>[2]
{
	return {
		cwd: folder,
		timeout: GIT_TIMEOUT_MS,
		env:
		{
			...process.env,
			GIT_OPTIONAL_LOCKS: "0",
			LC_ALL: "C",
		},
	};
}

/** Raw stdouts of the git commands; null when that command failed. */
export interface FolderGitOutputs
{
	head: string | null;
	originHead: string | null;
	porcelain: string | null;
	remotes: string | null;
	/** The remote-tracking ref of `head`'s name, empty when no remote has one. */
	remoteBranch: string | null;
}

export function parseFolderGitStatus({
	head,
	originHead,
	porcelain,
	remotes,
	remoteBranch,
}: FolderGitOutputs): FolderGitStatus
{
	if (head === null)
		return {
			exists: true,
			isGitRepo: false,
			headBranch: null,
			defaultBranch: null,
			uncommittedFiles: 0,
			hasRemote: false,
			pushed: false,
		};
	const branch = head.trim();
	const defaultBranch = originHead?.trim().replace(/^origin\//, "") ?? "";
	return {
		exists: true,
		isGitRepo: true,
		headBranch: branch === "HEAD" || branch === "" ? null : branch,
		defaultBranch: defaultBranch === "" ? null : defaultBranch,
		uncommittedFiles: (porcelain ?? "").split("\n").filter((line) => line.trim() !== "").length,
		hasRemote: (remotes ?? "").trim() !== "",
		pushed: (remoteBranch ?? "").trim() !== "",
	};
}

/** Runs git (async, never blocking the server) in `folder`, which must already be a validated directory. */
export async function readFolderGitStatus(
	folder: string,
	exec: FolderGitExec = trackedExecFile,
): Promise<FolderGitStatus>
{
	const options = folderGitOptions(folder);
	const run = async (args: string[]): Promise<string | null> =>
		exec("git", [...SAFE_GIT_CONFIG, ...args], options).catch(() => null);
	const head = await run(["rev-parse", "--abbrev-ref", "HEAD"]);
	if (head === null)
		return parseFolderGitStatus(
			{
				head,
				originHead: null,
				porcelain: null,
				remotes: null,
				remoteBranch: null,
			},
		);
	const branch = head.trim();
	const [originHead, porcelain, remotes, remoteBranch] = await Promise.all([
		run(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
		run(["status", "--porcelain=v1", "--untracked-files=normal"]),
		run(["remote"]),
		// A detached HEAD's name is "HEAD", which every clone's refs/remotes/origin/HEAD would match.
		branch === "HEAD" ? null : run(["for-each-ref", "--count=1", `refs/remotes/*/${branch}`]),
	]);
	return parseFolderGitStatus(
		{
			head,
			originHead,
			porcelain,
			remotes,
			remoteBranch,
		},
	);
}

function wellFormedPath(path: string | null): path is string
{
	return path !== null && !path.includes("\0") && isAbsolute(path) && normalize(path) === path;
}

/** An absolute, normalized path to an existing directory; anything else (a file, `..`, a relative path) is refused. */
export async function validFolder(path: string | null): Promise<string | null>
{
	if (!wellFormedPath(path)) return null;
	const stats = await stat(path).catch(() => null);
	return stats?.isDirectory() === true ? path : null;
}

const GONE: FolderGitStatus =
{
	exists: false,
	isGitRepo: false,
	headBranch: null,
	defaultBranch: null,
	uncommittedFiles: 0,
	hasRemote: false,
	pushed: false,
};

/**
 * `GET /api/home/folder-status?path=<abs>`. Only the derived status (branch names and a file count) leaves the
 * server, never file contents, and git runs only in an existing directory. A well-formed absolute path that no
 * longer exists answers `exists: false`, so the home bar can say the folder is gone.
 */
export async function folderStatusResponse(request: Request, exec: FolderGitExec = trackedExecFile): Promise<Response>
{
	const path = new URL(request.url).searchParams.get("path");
	if (!wellFormedPath(path)) return badRequest();
	const stats = await stat(path).catch((error: unknown) => (isMissing(error) ? "missing" : null));
	if (stats === "missing")
		return Response.json(
			GONE,
			{
				headers: NO_STORE,
			},
		);
	if (stats?.isDirectory() !== true) return badRequest();
	return Response.json(
		FolderGitStatusSchema.parse(await readFolderGitStatus(path, exec)),
		{
			headers: NO_STORE,
		},
	);
}

function badRequest(): Response
{
	return Response.json(
		{
			error: "Expected ?path=<absolute directory>",
		},
		{
			status: 400,
			headers: NO_STORE,
		},
	);
}

function isMissing(error: unknown): boolean
{
	return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}
