import {queryOptions} from "@tanstack/react-query";
import {PeriodUsageSchema} from "../session-usage-stats";
import {UsageSummaryResponse} from "../usage";
import {apiFetch} from "./client";

export const usageQueryOptions = queryOptions(
	{
		queryKey: ["usage"] as const,
		queryFn: async () => apiFetch("/api/usage", UsageSummaryResponse),
		// Upstream's usage hook: every 5 minutes, and always on mount and window focus.
		refetchInterval: 300_000,
		refetchOnMount: "always",
		refetchOnWindowFocus: "always",
	},
);

/** The `/usage` card's 24h and 7d scopes: upstream's period query (`["epitaxy","period-usage"]`, 5 minutes stale). */
export const usagePeriodQueryOptions = queryOptions(
	{
		queryKey: ["usage-period"] as const,
		queryFn: async () => apiFetch("/api/usage-period", PeriodUsageSchema),
		staleTime: 300_000,
		retry: false,
	},
);
