import {queryOptions} from "@tanstack/react-query";
import {z} from "zod";
import {apiFetch} from "./client";

const ModelUsageSchema = z.strictObject(
	{
		inputTokens: z.number(),
		outputTokens: z.number(),
		cacheReadInputTokens: z.number(),
		cacheCreationInputTokens: z.number(),
	},
);

// Keyed by raw model id.
const UsageByModelSchema = z.record(z.string(), ModelUsageSchema);

/** Upstream's `<code-stats>` payload (c28efd0ef `oe`). Every `date` is a local `YYYY-MM-DD`. */
export const CodeStatsSchema = z.strictObject(
	{
		totalSessions: z.number(),
		totalMessages: z.number(),
		activeDays: z.number(),
		firstSessionDate: z.string().nullable(),
		lastSessionDate: z.string().nullable(),
		/** The local hour most sessions start in. */
		peakActivityHour: z.number().nullable(),
		streaks: z.strictObject(
			{
				currentStreak: z.number(),
				longestStreak: z.number(),
			},
		),
		dailyActivity: z.array(
			z.strictObject(
				{
					date: z.string(),
					messageCount: z.number(),
					sessionCount: z.number(),
					toolCallCount: z.number(),
				},
			),
		),
		dailyModelTokens: z.array(
			z.strictObject(
				{
					date: z.string(),
					// Keyed by raw model id.
					tokensByModel: z.record(z.string(), z.number()),
				},
			),
		),
		modelUsage: UsageByModelSchema,
		/** The last 30 days, for the card's shorter ranges. */
		detail: z
			.strictObject(
				{
					longestSessionMs: z.number().nullable(),
					fromDate: z.string(),
					days: z.array(
						z.strictObject(
							{
								date: z.string(),
								usageByModel: UsageByModelSchema,
								longestSessionMs: z.number().optional(),
							},
						),
					),
				},
			)
			.optional(),
	},
);

export type CodeStats = z.infer<typeof CodeStatsSchema>;
export type ModelUsage = z.infer<typeof ModelUsageSchema>;

/** The `/stats` card's payload: upstream's `["epitaxy","code-stats"]` query, five minutes stale. */
export const codeStatsQueryOptions = queryOptions(
	{
		queryKey: ["code-stats"] as const,
		queryFn: async () => apiFetch("/api/code-stats", CodeStatsSchema),
		staleTime: 300_000,
	},
);
