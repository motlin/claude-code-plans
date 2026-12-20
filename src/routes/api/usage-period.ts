import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {PeriodUsageSchema} from "../../lib/session-usage-stats";

/** The `/usage` card's 24h and 7d scopes over every transcript under `projectsRoot`. */
export async function handleUsagePeriodRequest(projectsRoot: string, nowMs: number = Date.now()): Promise<Response>
{
	const {readPeriodUsage} = await import("../../lib/period-usage");
	return Response.json(
		PeriodUsageSchema.parse(await readPeriodUsage(projectsRoot, nowMs)),
		{
			headers:
			{
				"Cache-Control": "private, max-age=0, must-revalidate",
			},
		},
	);
}

export const Route = createFileRoute("/api/usage-period")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async () =>
					{
						const [{join}, {homedir}] = await Promise.all([import("node:path"), import("node:os")]);
						return handleUsagePeriodRequest(join(homedir(), ".claude", "projects"));
					},
				},
			),
		},
	},
);
