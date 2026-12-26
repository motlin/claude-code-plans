import {queryOptions} from "@tanstack/react-query";
import {z} from "zod";
import {apiFetch} from "./client";

/** The disk space Claude Code's data and this app's cache use, in bytes. */
export const StorageUsageSchema = z.strictObject(
	{
		code: z.strictObject(
			{
				transcriptsBytes: z.number(),
				fileHistoryBytes: z.number(),
				todosBytes: z.number(),
				shellSnapshotsBytes: z.number(),
				sessionCount: z.number(),
			},
		),
		runtime: z.strictObject(
			{
				claudeCodeBytes: z.number(),
				claudeCodeVersionCount: z.number(),
			},
		),
		app: z.strictObject(
			{
				indexBytes: z.number(),
				logsBytes: z.number(),
				otherCachesBytes: z.number(),
			},
		),
		/** Some folders couldn't be read, so the sizes could be higher. */
		incomplete: z.boolean(),
		/** When the measure started, in epoch milliseconds. */
		computedAt: z.number(),
	},
);

export type StorageUsage = z.infer<typeof StorageUsageSchema>;

/** The Settings ▸ Storage measure, stale after the server's own ten minutes. */
export const storageUsageQueryOptions = queryOptions(
	{
		queryKey: ["storage-usage"] as const,
		queryFn: async () => apiFetch("/api/storage-usage", StorageUsageSchema),
		staleTime: 600_000,
	},
);

/** Upstream's Refresh: measures again however new the last measure is, into the same query. */
export const storageUsageRefreshOptions = queryOptions(
	{
		queryKey: storageUsageQueryOptions.queryKey,
		queryFn: async () => apiFetch("/api/storage-usage?refresh=1", StorageUsageSchema),
		staleTime: 0,
	},
);
