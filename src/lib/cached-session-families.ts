import type {QueryClient} from "@tanstack/react-query";

import {type SidebarSessionRow, toGroupRow} from "../components/sidebar/sidebar-session-row";
import {cachedRecentSessions} from "./api/sessions";
import {resolveFamilies, type SessionFamily} from "./session-families";

/** The fork families of every session in a cached recent list. */
export function cachedSessionFamilies(queryClient: QueryClient): SessionFamily<SidebarSessionRow>[]
{
	return resolveFamilies(cachedRecentSessions(queryClient).map((session) => toGroupRow(session)));
}

/** Whether the session is a fork still nested under a listed parent. */
export function isNestedSession(queryClient: QueryClient, sessionId: string): boolean
{
	return cachedSessionFamilies(queryClient).some(({children}) => children.some((row) => row.sessionId === sessionId));
}
