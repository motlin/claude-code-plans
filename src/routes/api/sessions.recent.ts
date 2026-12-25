import {createFileRoute} from "@tanstack/react-router";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {RecentSessionsResponse} from "../../lib/api/sessions";
import {invalidSessionStatusResponse, parseSessionStatusParam} from "../../lib/api/session-status-param";

function parseCursor(raw: string | null):
	|
	  {
			mtimeMs: number;
			id: string;
	  }
	| undefined
{
	if (!raw) return undefined;
	const idx = raw.indexOf(":");
	if (idx <= 0) return undefined;
	const mtimeMs = Number(raw.slice(0, idx));
	const id = raw.slice(idx + 1);
	if (!Number.isFinite(mtimeMs) || !id) return undefined;
	return {
		mtimeMs,
		id,
	};
}

function clampLimit(raw: string | null): number
{
	const n = raw ? Number.parseInt(raw, 10) : Number.NaN;
	if (!Number.isFinite(n)) return 50;
	return Math.max(1, Math.min(200, n));
}

export const Route = createFileRoute("/api/sessions/recent")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async ({request}: {request: Request}) =>
					{
						const {getDb} = await import("../../lib/db");
						const {listRecentSessionsFromDb, getArchivedSessionIds} = await import("../../lib/db/queries");
						const {toSessionSummaryPayload} = await import("../../lib/session-summary");
						const {getSessionTerminalHosts} = await import("../../lib/session-terminal-hosts");
						const {autoArchiveHoldLookup} = await import("../../lib/auto-archive-keep");
						const {getUnseenSessionIds} = await import("../../lib/db/viewed-state");
						const {getRegistrySessionStates} = await import("../../lib/session-registry-store");

						const url = new URL(request.url);
						const limit = clampLimit(url.searchParams.get("limit"));
						const before = parseCursor(url.searchParams.get("cursor"));
						const status = parseSessionStatusParam(url);
						if (status === null) return invalidSessionStatusResponse();

						const {index} = getDb();
						// Running sessions ride along on the first page only when the caller dedupes later pages.
						const liveSessionIds =
							url.searchParams.get("live") === "1"
								? getRegistrySessionStates().map((state) => state.sessionId)
								: [];
						const page = listRecentSessionsFromDb(
							index,
							before
								?
									{
										limit,
										before,
										status,
										liveSessionIds,
									}
								:
									{
										limit,
										status,
										liveSessionIds,
									},
						);
						const unseenIds = getUnseenSessionIds(index);
						const archivedIds = getArchivedSessionIds(index);
						const terminalHosts = getSessionTerminalHosts();
						const autoArchiveHold = autoArchiveHoldLookup(index);
						const sessions = page.sessions.map((s) =>
							toSessionSummaryPayload(
								s,
								{
									unseen: unseenIds.has(s.id),
									archived: archivedIds.has(s.id),
									terminalHost: terminalHosts.get(s.id) ?? null,
									autoArchiveHold,
								},
							),
						);
						const nextCursor = page.nextCursor ? `${page.nextCursor.mtimeMs}:${page.nextCursor.id}` : null;

						return Response.json(
							RecentSessionsResponse.parse(
								{
									sessions,
									nextCursor,
								},
							),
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
