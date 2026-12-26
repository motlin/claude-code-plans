import {createFileRoute} from "@tanstack/react-router";
import {CodeStatsSchema} from "../../lib/api/code-stats";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";

export const Route = createFileRoute("/api/code-stats")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async () =>
					{
						const {readCodeStats} = await import("../../lib/code-stats");
						return Response.json(
							CodeStatsSchema.parse(await readCodeStats()),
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
