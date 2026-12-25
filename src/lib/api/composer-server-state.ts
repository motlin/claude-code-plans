import {queryOptions} from "@tanstack/react-query";
import {ComposerServerStateResponse} from "../composer-state";
import {apiFetch} from "./client";

/** Prefix of every session's composer-state query, for a settings change that affects them all. */
export const COMPOSER_SERVER_STATE_KEY = ["composer-server-state"] as const;

export function composerServerStateQueryOptions(sessionId: string)
{
	return queryOptions(
		{
			queryKey: [...COMPOSER_SERVER_STATE_KEY, sessionId] as const,
			queryFn: async () =>
				apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/composer-state`, ComposerServerStateResponse),
			// The next statusline event refetches it.
			retry: false,
		},
	);
}
