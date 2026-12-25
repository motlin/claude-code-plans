import {z} from "zod";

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
