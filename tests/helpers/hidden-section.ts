import type {QueryClient} from "@tanstack/react-query";
import {recentSessionsInfiniteQueryOptions} from "../../src/lib/api/sessions";
import {setSidebarSectionView} from "../../src/lib/sidebar-sections";

/** Files `sessionId` in a manual section "Hidden B" that Group and sort → Show has unchecked. */
export function seedHiddenSection(sessionId: string): void
{
	localStorage.setItem(
		"ccp-session-groups",
		JSON.stringify(
			{
				groups: [
					{
						id: "cg-b",
						name: "Hidden B",
					},
				],
				assignments:
				{
					[sessionId]: "cg-b",
				},
				order: {},
			},
		),
	);
	setSidebarSectionView(
		"cg-b",
		{
			shown: false,
		},
	);
}

/** Gives the sidebar a list that finished loading its first page without the session a test acts on. */
export function seedSidebarWithoutRows(queryClient: QueryClient): void
{
	queryClient.setQueryData(
		recentSessionsInfiniteQueryOptions().queryKey,
		{
			pages: [
				{
					sessions: [],
					nextCursor: "2000-01-01T00:00:00.000Z",
				},
			],
			pageParams: [null],
		},
	);
}
