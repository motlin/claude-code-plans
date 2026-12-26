import {z} from "zod";
import {queryOptions} from "@tanstack/react-query";
import {apiFetch} from "./client";
import type {UnifiedSearchParams} from "./search-params";
import {SessionSummaryStateSchema} from "./sessions";

const FileSearchMatchSchema = z
	.object(
		{
			lineNumber: z.number().int().positive(),
			snippet: z.string(),
		},
	)
	.strict();

const FileSearchFileSchema = z
	.object(
		{
			path: z.string(),
			matchCount: z.number().int().nonnegative(),
			matches: z.array(FileSearchMatchSchema),
			mtime: z.string(),
			rank: z.number(),
		},
	)
	.strict();

export const FileSearchResponse = z
	.object(
		{
			files: z.array(FileSearchFileSchema),
			totalResults: z.number().int().nonnegative(),
			totalFiles: z.number().int().nonnegative(),
			isTruncated: z.boolean(),
			/** The initial file-content scan hasn't ended, so matches may be missing. */
			unfinished: z.boolean(),
		},
	)
	.strict();
export type FileSearchResult = z.infer<typeof FileSearchResponse>;

export const FileSearchRootsResponse = z
	.object(
		{
			roots: z.array(z.string()),
		},
	)
	.strict();

/** Searches the indexed file contents under `scopeRoot`. */
export async function fetchFileSearch(query: string, scopeRoot: string, signal: AbortSignal): Promise<FileSearchResult>
{
	const parameters = new URLSearchParams(
		{
			query,
			scopeRoot,
		},
	);
	return apiFetch(
		`/api/search/files?${parameters.toString()}`,
		FileSearchResponse,
		{
			signal,
		},
	);
}

export const fileSearchQueryOptions = (query: string, scopeRoot: string) =>
	queryOptions(
		{
			queryKey: ["search", "files", query, scopeRoot] as const,
			queryFn: async ({signal}) => fetchFileSearch(query, scopeRoot, signal),
			staleTime: 30_000,
			gcTime: 5 * 60_000,
		},
	);

export const UnifiedSearchTypeSchema = z.enum(["all", "sessions", "plans", "memories", "files"]);
export type UnifiedSearchType = z.infer<typeof UnifiedSearchTypeSchema>;

export const UnifiedSearchDateSchema = z.enum(["today", "week", "month"]);
export type UnifiedSearchDate = z.infer<typeof UnifiedSearchDateSchema>;

export const UnifiedSearchKindSchema = z.enum(["session", "plan", "memory", "file"]);

/** A half-open `[start, end)` range of UTF-16 code units. */
const TextMatchSchema = z
	.object(
		{
			start: z.number().int().nonnegative(),
			end: z.number().int().nonnegative(),
		},
	)
	.strict();

const UnifiedSearchItemSchema = z
	.object(
		{
			kind: UnifiedSearchKindSchema,
			id: z.string(),
			title: z.string(),
			titleMatches: z.array(TextMatchSchema),
			snippet: z
				.object(
					{
						text: z.string(),
						matches: z.array(TextMatchSchema),
					},
				)
				.strict()
				.optional(),
			/** App route for kinds that open a page by md-slug (plans and memories). */
			href: z.string().optional(),
			projectId: z.string(),
			projectName: z.string(),
			mtime: z.string(),
			state: SessionSummaryStateSchema.optional(),
			/** Whether the session is archived; set on every session hit. */
			archived: z.boolean().optional(),
			prNumber: z.number().optional(),
		},
	)
	.strict();
export type UnifiedSearchItem = z.infer<typeof UnifiedSearchItemSchema>;

export const UnifiedSearchResponse = z
	.object(
		{
			items: z.array(UnifiedSearchItemSchema),
		},
	)
	.strict();

/** `GET /api/search` params the palette and page send; `type` defaults to all and `limit` to 25. */
export type UnifiedSearchRequest = Pick<UnifiedSearchParams, "query"> &
	Partial<Pick<UnifiedSearchParams, "type" | "project" | "date" | "archived" | "palette" | "limit">>;

function unifiedSearchUrl({query, type, project, date, archived, palette, limit}: UnifiedSearchRequest): string
{
	const parameters = new URLSearchParams(
		{
			query,
		},
	);
	if (type !== undefined && type !== "all") parameters.set("type", type);
	if (project !== undefined) parameters.set("project", project);
	if (date !== undefined) parameters.set("date", date);
	if (archived === true) parameters.set("archived", "true");
	if (palette === true) parameters.set("palette", "true");
	if (limit !== undefined) parameters.set("limit", String(limit));
	return `/api/search?${parameters.toString()}`;
}

export const unifiedSearchQueryOptions = (request: UnifiedSearchRequest) =>
	queryOptions(
		{
			queryKey: ["search", "unified", unifiedSearchUrl(request)] as const,
			queryFn: async ({signal}) =>
				apiFetch(
					unifiedSearchUrl(request),
					UnifiedSearchResponse,
					{
						signal,
					},
				),
			staleTime: 30_000,
			gcTime: 5 * 60_000,
		},
	);

export const fileSearchRootsQueryOptions = queryOptions(
	{
		queryKey: ["search", "file-roots"] as const,
		queryFn: async ({signal}) =>
			apiFetch(
				"/api/search/file-roots",
				FileSearchRootsResponse,
				{
					signal,
				},
			),
		staleTime: 30_000,
		gcTime: 5 * 60_000,
	},
);
