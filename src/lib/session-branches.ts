import {type SessionBranches, SessionBranchesSchema} from "./api/session-branches";
import {type FolderGitExec, folderGitOptions, SAFE_GIT_CONFIG, validFolder} from "./folder-git-status";
import {trackedExecFile} from "./perf/tracked-process";

const NO_STORE =
{
	"Cache-Control": "private, max-age=0, must-revalidate",
};

const NO_BRANCHES: SessionBranches =
{
	branches: [],
	current: null,
};

/** From the stdouts of `git for-each-ref` and `git branch --show-current`, which prints nothing on a detached HEAD. */
export function parseSessionBranches(refs: string, current: string): SessionBranches
{
	const branch = current.trim();
	return {
		branches: refs.split("\n").filter((line) => line !== ""),
		current: branch === "" ? null : branch,
	};
}

/**
 * `GET /api/sessions/$id/branches`: the local branches of the session's folder, latest commit first. Read-only. No
 * folder, or one outside a repository, has no branches; any other git failure is a 500, so the menu can say so.
 */
export async function sessionBranchesResponse(
	directory: string | null,
	exec: FolderGitExec = trackedExecFile,
): Promise<Response>
{
	const folder = await validFolder(directory);
	if (folder === null) return branchesJson(NO_BRANCHES);
	const options = folderGitOptions(folder);
	const run = async (args: string[]): Promise<string> => exec("git", [...SAFE_GIT_CONFIG, ...args], options);
	try
	{
		// Not `refname:short`, which prints `heads/x` when a tag is also named `x`.
		const [refs, current] = await Promise.all([
			run(["for-each-ref", "--sort=-committerdate", "--format=%(refname:lstrip=2)", "refs/heads"]),
			run(["branch", "--show-current"]),
		]);
		return branchesJson(parseSessionBranches(refs, current));
	}
	catch (error)
	{
		if (isNotARepository(error)) return branchesJson(NO_BRANCHES);
		return Response.json(
			{
				error: "Couldn't list the folder's branches",
			},
			{
				status: 500,
				headers: NO_STORE,
			},
		);
	}
}

function branchesJson(branches: SessionBranches): Response
{
	return Response.json(
		SessionBranchesSchema.parse(branches),
		{
			headers: NO_STORE,
		},
	);
}

/** `execFile` puts git's stderr in the error's message; `folderGitOptions` keeps it in English. */
function isNotARepository(error: unknown): boolean
{
	return error instanceof Error && error.message.includes("fatal: not a git repository");
}
