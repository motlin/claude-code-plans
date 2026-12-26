import {queryOptions} from "@tanstack/react-query";
import {z} from "zod";
import {apiFetch} from "./client";

/**
 * A folder's working tree (upstream `dt.getWorkingTreeStatus`), for the home launch folder's Next steps rows and a
 * session's suggested next actions.
 */
export const FolderGitStatusSchema = z.strictObject(
	{
		/** False for an absolute folder that no longer exists (the home bar's blocking line); every other field is empty then. */
		exists: z.boolean(),
		isGitRepo: z.boolean(),
		/** null on a detached HEAD or outside a repo. */
		headBranch: z.string().nullable(),
		/** `origin/HEAD`'s branch, null when unset. */
		defaultBranch: z.string().nullable(),
		uncommittedFiles: z.number().int().nonnegative(),
		hasRemote: z.boolean(),
		/** Some remote has a branch of `headBranch`'s name; commits made since the push don't change that. */
		pushed: z.boolean(),
	},
);
export type FolderGitStatus = z.infer<typeof FolderGitStatusSchema>;

async function fetchFolderStatus(path: string | undefined): Promise<FolderGitStatus>
{
	return apiFetch(
		`/api/home/folder-status?${new URLSearchParams(
			{
				path: path ?? "",
			},
		).toString()}`,
		FolderGitStatusSchema,
	);
}

/** Upstream `["epitaxy","turn0","working-tree",folder]`, staleTime 30000. */
export function homeFolderStatusQueryOptions(path: string | undefined)
{
	return queryOptions(
		{
			queryKey: ["home", "folder-status", path] as const,
			queryFn: async () => fetchFolderStatus(path),
			staleTime: 30_000,
			enabled: path !== undefined,
		},
	);
}

/** The folder a session works in, read again once its transcript has a newer message. */
export function sessionFolderStatusQueryOptions(path: string | undefined, lastMessageIndex: number | undefined)
{
	return queryOptions(
		{
			queryKey: ["session", "folder-status", path, lastMessageIndex] as const,
			queryFn: async () => fetchFolderStatus(path),
			staleTime: 30_000,
		},
	);
}
