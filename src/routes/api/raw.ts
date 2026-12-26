import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {stat} from "node:fs/promises";
import {getDb} from "../../lib/db";
import {getSubagentById} from "../../lib/db/queries";
import {sessions} from "../../lib/db/schema";
import {eq} from "drizzle-orm";

export const Route = createFileRoute("/api/raw")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async ({request}: {request: Request}) =>
					{
						const url = new URL(request.url);
						const sessionId = url.searchParams.get("sessionId");
						if (!sessionId || !/^[a-z0-9-]+$/.test(sessionId))
						{
							return new Response(
								"Missing or invalid sessionId",
								{
									status: 400,
								},
							);
						}

						const {index} = getDb();
						const row = index.select().from(sessions).where(eq(sessions.id, sessionId)).get();

						let filePath: string | undefined;
						if (row)
						{
							filePath = row.filePath;
						}
						else
						{
							const subagent = getSubagentById(index, sessionId);
							if (subagent) filePath = subagent.filePath;
						}
						if (!filePath)
						{
							return new Response(
								"Session not found",
								{
									status: 404,
								},
							);
						}

						const fileStat = await stat(filePath).catch(() => null);
						if (!fileStat?.isFile())
						{
							return new Response(
								"File not found",
								{
									status: 404,
								},
							);
						}

						const {fileBodyStream} = await import("../../lib/file-stream");
						return new Response(
							request.method === "HEAD" ? null : fileBodyStream(filePath, fileStat.size),
							{
								headers:
								{
									"Content-Type": "application/jsonl",
									"Content-Disposition": `attachment; filename="${sessionId}.jsonl"`,
									"Content-Length": String(fileStat.size),
								},
							},
						);
					},
				},
			),
		},
	},
);
