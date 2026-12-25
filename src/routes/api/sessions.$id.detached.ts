import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {DetachedMutationResponse} from "../../lib/api/sessions";
import {rejectCrossSite} from "../../lib/same-origin-guard";

type HandlerContext =
{
	params:
	{
		id: string;
	};
	request: Request;
};

function detachHandler(detached: boolean)
{
	return async ({params, request}: HandlerContext) =>
	{
		const rejection = rejectCrossSite(request);
		if (rejection) return rejection;

		const {getDb} = await import("../../lib/db");
		const {setSessionDetached} = await import("../../lib/db/queries");
		const {broadcastSessionUpdated} = await import("../../lib/session-archive");
		const {broadcastTyped} = await import("../../lib/sse-broadcast");
		const db = getDb().index;
		const result = setSessionDetached(db, params.id, detached);
		broadcastSessionUpdated(db, params.id, broadcastTyped);
		return Response.json(
			DetachedMutationResponse.parse(
				{
					detached: result,
				},
			),
			{
				headers:
				{
					"Cache-Control": "private, max-age=0, must-revalidate",
				},
			},
		);
	};
}

export const Route = createFileRoute("/api/sessions/$id/detached")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					PUT: detachHandler(true),
					DELETE: detachHandler(false),
				},
			),
		},
	},
);
