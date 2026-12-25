import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {SessionLoopListResponse} from "../../lib/api/routines";
import {sessionLoops} from "../../lib/routines";

/** The session's active loops and scheduled prompts, for its Background tasks. */
export const Route = createFileRoute("/api/sessions/$id/loops")(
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
						const {getDb} = await import("../../lib/db");
						const {getRoutines} = await import("../../lib/db/routine-index");
						const {liveSessionRoutines} = await import("../../lib/active-session-store");

						const now = Date.now();
						const liveSessions = liveSessionRoutines();
						const routines = getRoutines(
							getDb().index,
							{
								now,
								liveSessions,
								sessionId: params.id,
							},
						);

						return Response.json(
							SessionLoopListResponse.parse(sessionLoops(routines, liveSessions.get(params.id), now)),
							{
								headers:
								{
									"Cache-Control": "private, max-age=0, must-revalidate",
								},
							},
						);
					},
				},
			),
		},
	},
);
