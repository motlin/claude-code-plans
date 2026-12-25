import {queryOptions} from "@tanstack/react-query";
import {z} from "zod";

import {apiFetch} from "./client";
import {sessionQueryKeys} from "./sessions";

/** The local git branches of a session's folder, for the chin's Switch branch menu. */
export const SessionBranchesSchema = z.strictObject(
	{
		/** Latest commit first; empty outside a repository. */
		branches: z.array(z.string()),
		/** null on a detached HEAD or outside a repository. */
		current: z.string().nullable(),
	},
);
export type SessionBranches = z.infer<typeof SessionBranchesSchema>;

export const sessionBranchesQueryOptions = (id: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.branches(id),
			queryFn: async () => apiFetch(`/api/sessions/${encodeURIComponent(id)}/branches`, SessionBranchesSchema),
			// Read again on every open: branches change outside the app.
			staleTime: 0,
			// The menu says at once when git fails; opening it again asks again.
			retry: false,
		},
	);
