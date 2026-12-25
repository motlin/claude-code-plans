import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";

/** The local git branches of the session's folder, which comes from the index and never from the request. */
export const Route = createFileRoute("/api/sessions/$id/branches")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async ({
						params,
					}: {
						params:
						{
							id: string;
						};
					}) =>
					{
						const [{getDb}, {getSessionDirectory}, {sessionBranchesResponse}] = await Promise.all([
							import("../../lib/db"),
							import("../../lib/db/queries"),
							import("../../lib/session-branches"),
						]);
						return sessionBranchesResponse(getSessionDirectory(getDb().index, params.id));
					},
				},
			),
		},
	},
);
