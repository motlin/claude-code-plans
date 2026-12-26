import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";

/**
 * One image file's bytes before and after a scope's changes. The path travels in the query string
 * (`?path=<path>&scope=<scope>`) because vp dev 404s dotted URL path segments.
 */
export const Route = createFileRoute("/api/sessions/$id/diff/images")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async ({
						params,
						request,
					}: {
						params:
						{
							id: string;
						};
						request: Request;
					}) =>
					{
						const {handleSessionDiffImagesRequest} = await import("../../lib/session-diff-handler");
						return handleSessionDiffImagesRequest(params.id, new URL(request.url).searchParams);
					},
				},
			),
		},
	},
);
