// Apart from search.ts so the server-only params schema stays out of the client bundle.
import {z} from "zod";
import {UnifiedSearchDateSchema, UnifiedSearchTypeSchema} from "./search";

const UNIFIED_SEARCH_DEFAULT_LIMIT = 25;
const UNIFIED_SEARCH_MAX_LIMIT = 100;

/** Query-string parameters of `GET /api/search`. */
export const UnifiedSearchParamsSchema = z
	.object(
		{
			query: z.string().trim().default(""),
			type: UnifiedSearchTypeSchema.default("all"),
			project: z.string().trim().min(1).optional(),
			date: UnifiedSearchDateSchema.optional(),
			/** `archived=true` keeps only archived session hits, like upstream's Archived chip. */
			archived: z
				.literal("true")
				.transform(() => true as const)
				.optional(),
			/** `palette=true` leads with the sessions whose title, PR number, folder or branch holds the query, like upstream's ⌘K. */
			palette: z
				.literal("true")
				.transform(() => true as const)
				.optional(),
			limit: z.coerce.number().int().min(1).max(UNIFIED_SEARCH_MAX_LIMIT).default(UNIFIED_SEARCH_DEFAULT_LIMIT),
		},
	)
	.strict();
export type UnifiedSearchParams = z.infer<typeof UnifiedSearchParamsSchema>;
