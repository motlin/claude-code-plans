import {z} from "zod";
import {assertNever} from "./assert-never";
import {nonEmpty} from "./non-empty";

/**
 * Settings ▸ Usage: the plan's rate-limit windows as the newest Claude Code
 * statusline reported them, plus the copy upstream derives from them.
 */

export interface UsageWindow
{
	usedPct: number;
	/** Epoch seconds. */
	resetsAt: number;
}

/** One row of the usage endpoint's `limits[]`, as the CLI caches it in `~/.claude.json`. */
export interface UsageLimit
{
	kind: string;
	group: string;
	percent: number;
	/** ISO, or null before the window has started. */
	resets_at: string | null;
	severity: string;
	is_active: boolean;
	scope?:
		|
		  {
				model?:
					|
					  {
							display_name: string;
							id?: string | null | undefined;
					  }
					| null
					| undefined;
				surface?:
					|
					  {
							display_name: string;
					  }
					| null
					| undefined;
		  }
		| null
		| undefined;
}

/** One `weekly_scoped_shares[]` entry: a model's slice of the weekly limit. */
export interface WeeklyScopedShareInput
{
	limit_index: number;
	used_percent_of_weekly: number;
	allowance_percent_of_weekly: number;
}

/** The per-model weekly rows the CLI last fetched from the usage endpoint. */
export interface ScopedUsage
{
	limits: UsageLimit[];
	shares: WeeklyScopedShareInput[];
	/** ISO time the CLI fetched them. */
	fetchedAt: string;
}

export interface UsageSummary
{
	fiveHour: UsageWindow | null;
	sevenDay: UsageWindow | null;
	/** ISO mtime of the statusline the windows came from. */
	updatedAt: string | null;
	/** Scoped rows and shares from the CLI's cached usage body, or null without a fresh cache. */
	scoped: ScopedUsage | null;
}

const UsageWindowSchema = z.strictObject(
	{
		usedPct: z.number(),
		resetsAt: z.number(),
	},
);

const UsageLimitResponse = z.strictObject(
	{
		kind: z.string(),
		group: z.string(),
		percent: z.number(),
		resets_at: z.string().nullable(),
		severity: z.string(),
		is_active: z.boolean(),
		scope: z
			.strictObject(
				{
					model: z
						.strictObject(
							{
								display_name: z.string(),
								id: z.string().nullable().optional(),
							},
						)
						.nullish(),
					surface: z
						.strictObject(
							{
								display_name: z.string(),
							},
						)
						.nullish(),
				},
			)
			.nullish(),
	},
);

const ScopedUsageResponse = z.strictObject(
	{
		limits: z.array(UsageLimitResponse),
		shares: z.array(
			z.strictObject(
				{
					limit_index: z.number(),
					used_percent_of_weekly: z.number(),
					allowance_percent_of_weekly: z.number(),
				},
			),
		),
		fetchedAt: z.string(),
	},
);

export const UsageSummaryResponse: z.ZodType<UsageSummary> = z.strictObject(
	{
		fiveHour: UsageWindowSchema.nullable(),
		sevenDay: UsageWindowSchema.nullable(),
		updatedAt: z.string().nullable(),
		scoped: ScopedUsageResponse.nullable(),
	},
);

export const EMPTY_USAGE: UsageSummary =
{
	fiveHour: null,
	sevenDay: null,
	updatedAt: null,
	scoped: null,
};

/** Upstream's `J`: a `weekly_scoped` row's trimmed model name, or undefined. */
export function scopedModelName(limit: UsageLimit): string | undefined
{
	if (limit.kind !== "weekly_scoped") return undefined;
	return nonEmpty(limit.scope?.model?.display_name.trim());
}

export interface WeeklyShare
{
	limitIndex: number;
	used: number;
	allowance: number;
}

/** Upstream's `we`: a non-negative integer. */
function isIndex(value: unknown): value is number
{
	return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Upstream's `q`: a finite, non-negative number. */
function isPercent(value: unknown): value is number
{
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Upstream's `Te`: each model's slice of the weekly limit, in limit order, with the used parts
 * capped together by the weekly percent. Null without a `weekly_all` row or a valid share.
 */
export function weeklyScopedShares(
	limits: readonly UsageLimit[] | null | undefined,
	shares: readonly WeeklyScopedShareInput[] | null | undefined,
):
{
	weeklyAllIndex: number;
	shares: WeeklyShare[];
} | null
{
	if (!limits || !shares || shares.length === 0) return null;
	const weeklyAllIndex = limits.findIndex((limit) => limit.kind === "weekly_all");
	if (weeklyAllIndex < 0) return null;
	const weeklyPercent = limits[weeklyAllIndex]?.percent;
	if (weeklyPercent === undefined || !Number.isFinite(weeklyPercent)) return null;
	const weekly = Math.max(0, Math.min(100, weeklyPercent));
	const seen = new Set<number>();
	const kept: WeeklyShare[] = [];
	for (const entry of shares)
	{
		const index = entry.limit_index;
		if (
			!isIndex(index) ||
			!isPercent(entry.used_percent_of_weekly) ||
			!isPercent(entry.allowance_percent_of_weekly) ||
			entry.allowance_percent_of_weekly === 0 ||
			seen.has(index)
		)
		{
			continue;
		}
		const target = limits[index];
		if (target === undefined || scopedModelName(target) === undefined) continue;
		seen.add(index);
		const allowance = Math.min(100, Math.round(entry.allowance_percent_of_weekly));
		kept.push(
			{
				limitIndex: index,
				used: Math.min(Math.round(entry.used_percent_of_weekly), weekly, allowance),
				allowance,
			},
		);
	}
	if (kept.length === 0) return null;
	kept.sort((left, right) => left.limitIndex - right.limitIndex);
	let remaining = weekly;
	for (const entry of kept)
	{
		entry.used = Math.min(entry.used, remaining);
		remaining -= entry.used;
	}
	return {
		weeklyAllIndex,
		shares: kept,
	};
}

/**
 * Upstream's `Ee`: the scoped row names the model's family ("claude-fable-1" → "fable"), and a
 * mythos model counts as Fable. Bare "claude"/"anthropic" ids and missing models never match.
 */
export function matchesModelFamily(limit: UsageLimit, modelId: string | null | undefined): boolean
{
	const name = scopedModelName(limit)?.toLowerCase();
	if (!modelId || !name) return false;
	const family = /^(?:claude-)?([a-z]+)/.exec(modelId.toLowerCase())?.[1];
	if (!family || family === "claude" || family === "anthropic") return false;
	return name.includes(family) || (family === "mythos" && name.includes("fable"));
}

const SEVEN_DAY_MS = 7 * 86_400_000;

/** Whole-number percent clamped to the meter's 0–100 range. */
export function meterPercent(usedPct: number): number
{
	return Math.min(100, Math.max(0, Math.round(usedPct)));
}

function formatParts(resetsAt: number, timeZone: string | undefined, weekday?: "short" | "long"): string
{
	return new Intl.DateTimeFormat(
		"en-US",
		{
			...(weekday === undefined
				? {}
				:
					{
						weekday,
					}),
			hour: "numeric",
			minute: "2-digit",
			...(timeZone === undefined
				? {}
				:
					{
						timeZone,
					}),
		},
	)
		.format(resetsAt * 1000)
		.replace(",", "");
}

export type UsageVariant = "accent" | "warning" | "danger";

/** Upstream's `fH`: the meter variant for each severity the server sends with a limit. */
const SEVERITY_VARIANTS =
{
	normal: "accent",
	warning: "warning",
	critical: "danger",
} as const satisfies Record<string, UsageVariant>;

export type UsageSeverity = keyof typeof SEVERITY_VARIANTS;

/** Upstream's `T3`. */
function isUsageSeverity(severity: string | undefined): severity is UsageSeverity
{
	return severity !== undefined && Object.hasOwn(SEVERITY_VARIANTS, severity);
}

/** Upstream's `iv`: the severity of a limit whose own is missing or unknown. */
function percentSeverity(percent: number): UsageSeverity
{
	return percent >= 90 ? "critical" : percent >= 75 ? "warning" : "normal";
}

/** The server's severity wins over the percent. */
export function usageSeverity(percent: number, severity?: string): UsageSeverity
{
	return isUsageSeverity(severity) ? severity : percentSeverity(percent);
}

/** Upstream's `wV` meter variant. */
export function usageVariant(percent: number, severity?: string): UsageVariant
{
	return SEVERITY_VARIANTS[usageSeverity(percent, severity)];
}

/** Upstream's `LV`: a reset this many minutes away is named by its date. */
const DATE_CAPTION_MINUTES = 10_080;

/**
 * Settings ▸ Usage's row caption (`dN`/`LV`): "Resets at 5:40 PM" on the reset's own day,
 * "Resets Oct 27, 4:00 AM" a week or more out, else "Resets Wed 1:00 AM" with the given weekday
 * width, and "Starts with your first message" once the reset has passed.
 */
export function formatLimitCaption(
	resetsAt: number,
	nowMs: number,
	weekday: "short" | "long",
	timeZone?: string,
): string
{
	const resetMs = resetsAt * 1000;
	if (!Number.isFinite(resetMs) || resetMs <= nowMs) return "Starts with your first message";
	return formatResetCaption(resetMs, nowMs, weekday, DATE_CAPTION_MINUTES, timeZone);
}

/**
 * The shared reset caption for a reset that has not passed: the time alone on the reset's own day,
 * the date once `dateMinutes` or more away, else the weekday and time.
 */
export function formatResetCaption(
	resetMs: number,
	nowMs: number,
	weekday: "short" | "long",
	dateMinutes: number,
	timeZone?: string,
): string
{
	const resetsAt = resetMs / 1000;
	if (calendarDay(resetMs, timeZone) === calendarDay(nowMs, timeZone))
	{
		return `Resets at ${formatParts(resetsAt, timeZone)}`;
	}
	if (Math.floor((resetMs - nowMs) / 60_000) >= dateMinutes)
	{
		const when = new Intl.DateTimeFormat(
			"en-US",
			{
				month: "short",
				day: "numeric",
				hour: "numeric",
				minute: "2-digit",
				...(timeZone === undefined
					? {}
					:
						{
							timeZone,
						}),
			},
		).format(resetMs);
		return `Resets ${when}`;
	}
	return `Resets ${formatParts(resetsAt, timeZone, weekday)}`;
}

/**
 * Settings ▸ Usage's footer text (upstream `Tr`): "just now" at or before the update,
 * "less than a minute ago" under 60s, "N minute(s) ago" under an hour, else the update's
 * time of day ("3:05 PM").
 */
export function formatUsageUpdated(iso: string, nowMs: number, timeZone?: string): string
{
	const updatedMs = Date.parse(iso);
	const seconds = (nowMs - updatedMs) / 1000;
	if (seconds <= 0) return "Last updated: just now";
	if (seconds < 60) return "Last updated: less than a minute ago";
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `Last updated: ${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
	const time = new Intl.DateTimeFormat(
		"en-US",
		{
			hour: "numeric",
			minute: "2-digit",
			...(timeZone === undefined
				? {}
				:
					{
						timeZone,
					}),
		},
	).format(updatedMs);
	return `Last updated: ${time}`;
}

function calendarDay(ms: number, timeZone: string | undefined): number
{
	const parts = new Intl.DateTimeFormat(
		"en-US",
		{
			year: "numeric",
			month: "numeric",
			day: "numeric",
			...(timeZone === undefined
				? {}
				:
					{
						timeZone,
					}),
		},
	).formatToParts(ms);
	const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
	return Date.UTC(part("year"), part("month") - 1, part("day")) / 86_400_000;
}

export type PaceState = "zero" | "fresh" | "early" | "on_track" | "heads_up" | "limit_hit";

export interface Pace
{
	state: PaceState;
	/** Whole-number percent used, floored at 0. */
	percent: number;
	/** The reset rounded to the minute, or null when it is unknown or already past. */
	resetsAtMs: number | null;
	/** The straight-line run-out time, only for `heads_up`. */
	runsOutAtMs?: number;
}

/** Upstream's `FR`: below this percent the week reads as fresh. */
const FRESH_PERCENT = 10;
/** Upstream's `432e5`: the projection waits until 12h into the window. */
const EARLY_MS = 12 * 3_600_000;
/** Upstream's `re`: above this utilization the server's threshold band replaces the on-pace one. */
const ON_PACE_CEILING_PCT = 70;

/** Upstream's weekly pace projection (shared-3 `Xi`). */
export function paceState(sevenDay: UsageWindow, nowMs: number): Pace
{
	const resetMs = sevenDay.resetsAt * 1000;
	const resetsAtMs = Number.isFinite(resetMs) && resetMs > nowMs ? Math.round(resetMs / 60_000) * 60_000 : null;
	const percent = Number.isFinite(sevenDay.usedPct) ? Math.round(Math.max(0, sevenDay.usedPct)) : 0;
	if (percent >= 100)
		return {
			state: "limit_hit",
			percent,
			resetsAtMs,
		};
	if (percent === 0)
		return {
			state: "zero",
			percent,
			resetsAtMs,
		};
	if (percent < FRESH_PERCENT)
		return {
			state: "fresh",
			percent,
			resetsAtMs,
		};
	const elapsed = resetsAtMs === null ? null : nowMs - (resetsAtMs - SEVEN_DAY_MS);
	if (resetsAtMs === null || elapsed === null || elapsed < EARLY_MS)
		return {
			state: "early",
			percent,
			resetsAtMs,
		};
	const runsOutAtMs = nowMs + ((100 - percent) * elapsed) / percent;
	return runsOutAtMs < resetsAtMs
		?
			{
				state: "heads_up",
				percent,
				runsOutAtMs,
				resetsAtMs,
			}
		:
			{
				state: "on_track",
				percent,
				resetsAtMs,
			};
}

/** Upstream's on-pace gate: the weekly projection runs out before the reset while still under 70%. */
export function weeklyAheadOfPace(usage: UsageSummary, nowMs: number): boolean
{
	const {sevenDay} = usage;
	if (sevenDay === null || sevenDay.usedPct >= ON_PACE_CEILING_PCT) return false;
	return paceState(sevenDay, nowMs).state === "heads_up";
}

/**
 * The window the statusline reports exhausted before its reset, as upstream's composer names a
 * reached limit: the weekly window first, then the session's. Null while neither is spent.
 */
export function limitReached(
	usage: UsageSummary,
	nowMs: number,
):
{
	headline: string;
	resetsAt: number;
} | null
{
	const spent = (window: UsageWindow | null) =>
		window !== null && window.usedPct >= 100 && window.resetsAt * 1000 > nowMs;
	if (usage.sevenDay !== null && spent(usage.sevenDay))
	{
		return {
			headline: "Weekly limit reached",
			resetsAt: usage.sevenDay.resetsAt,
		};
	}
	if (usage.fiveHour !== null && spent(usage.fiveHour))
	{
		return {
			headline: "Session limit reached",
			resetsAt: usage.fiveHour.resetsAt,
		};
	}
	return null;
}

/** The rate-limit window a composer usage band speaks for, in upstream's window names. */
export type UsageBandWindow = "5h" | "7d";

/** Upstream's `Kt` dismissal record: hidden until a higher threshold or a later reset. */
export interface UsageBandDismissal
{
	/** The dismissed band's reset, epoch seconds. */
	validUntil: number;
	threshold: number;
}

export type UsageBandDismissals = Partial<Record<UsageBandWindow, UsageBandDismissal>>;

/** Upstream's `V9`: the on-pace band dismisses below every real threshold, so a crossed one re-shows. */
const PACE_THRESHOLD = -1;

/**
 * The server's `approaching_limit` thresholds. The statusline only carries the used percent, so
 * these are assumed: 70% matches upstream's on-pace ceiling (`re`), 90% is the next step.
 */
function approachingThreshold(usedPct: number): number
{
	return usedPct >= 90 ? 90 : ON_PACE_CEILING_PCT;
}

export interface ApproachingLimit
{
	window: UsageBandWindow;
	headline: string;
	resetsAt: number;
	threshold: number;
}

/**
 * Upstream's "approaching" band: a window at 70% or more but not yet spent, before its reset. The
 * weekly window binds first; the session window speaks only when the weekly one is not approaching.
 */
export function approachingLimit(usage: UsageSummary, nowMs: number): ApproachingLimit | null
{
	const approaching = (window: UsageWindow | null): window is UsageWindow =>
		window !== null &&
		window.usedPct >= ON_PACE_CEILING_PCT &&
		window.usedPct < 100 &&
		window.resetsAt * 1000 > nowMs;
	if (approaching(usage.sevenDay))
	{
		return {
			window: "7d",
			headline: "Approaching weekly usage limit",
			resetsAt: usage.sevenDay.resetsAt,
			threshold: approachingThreshold(usage.sevenDay.usedPct),
		};
	}
	if (approaching(usage.fiveHour))
	{
		return {
			window: "5h",
			headline: "Approaching session usage limit",
			resetsAt: usage.fiveHour.resetsAt,
			threshold: approachingThreshold(usage.fiveHour.usedPct),
		};
	}
	return null;
}

export type UsageBand =
	| (
	  {
			kind: "approaching";
	  } & ApproachingLimit)
	| (
	  {
			kind: "pace";
			usedPct: number;
	  } & ApproachingLimit);

/** Upstream's `uU`: a dismissal holds while the threshold has not risen and the window has not reset. */
function isDismissed(dismissals: UsageBandDismissals, band: ApproachingLimit): boolean
{
	const stored = dismissals[band.window];
	return stored !== undefined && band.threshold <= stored.threshold && band.resetsAt <= stored.validUntil;
}

/**
 * The composer's dismissible usage band: approaching a window's limit, else on pace to hit the
 * weekly limit early, unless the user dismissed it for this threshold and reset.
 */
export function usageBand(usage: UsageSummary, nowMs: number, dismissals: UsageBandDismissals): UsageBand | null
{
	const approaching = approachingLimit(usage, nowMs);
	let band: UsageBand | null = null;
	if (approaching !== null)
	{
		band =
		{
			kind: "approaching",
			...approaching,
		};
	}
	else if (usage.sevenDay !== null && weeklyAheadOfPace(usage, nowMs))
	{
		band =
		{
			kind: "pace",
			window: "7d",
			headline: "On pace to hit your weekly limit early",
			usedPct: usage.sevenDay.usedPct,
			resetsAt: usage.sevenDay.resetsAt,
			threshold: PACE_THRESHOLD,
		};
	}
	return band === null || isDismissed(dismissals, band) ? null : band;
}

/** Upstream's pace band reset: "Resets at 5:40 PM" on the reset's own day, else "Resets Tue, Oct 6, 4:00 AM". */
export function formatPaceBannerReset(resetsAt: number, nowMs: number, timeZone?: string): string
{
	if (calendarDay(resetsAt * 1000, timeZone) === calendarDay(nowMs, timeZone))
	{
		return `Resets at ${formatParts(resetsAt, timeZone)}`;
	}
	const when = new Intl.DateTimeFormat(
		"en-US",
		{
			weekday: "short",
			month: "short",
			day: "numeric",
			hour: "numeric",
			minute: "2-digit",
			...(timeZone === undefined
				? {}
				:
					{
						timeZone,
					}),
		},
	).format(resetsAt * 1000);
	return `Resets ${when}`;
}

const HOUR_MS = 3_600_000;
/** Upstream's `s`: run-outs before 5 AM count as the night before. */
const NIGHT_END_HOUR = 5;
/** Upstream's `c`: a reset this far away is named by its date. */
const DATE_KIND_MS = 6 * 24 * HOUR_MS;

function hourOf(ms: number, timeZone: string | undefined): number
{
	const hour = new Intl.DateTimeFormat(
		"en-US",
		{
			hour: "numeric",
			hourCycle: "h23",
			...(timeZone === undefined
				? {}
				:
					{
						timeZone,
					}),
		},
	)
		.formatToParts(ms)
		.find((part) => part.type === "hour");
	return Number(hour?.value) % 24;
}

function format(ms: number, timeZone: string | undefined, options: Intl.DateTimeFormatOptions): string
{
	return new Intl.DateTimeFormat(
		"en-US",
		{
			...options,
			...(timeZone === undefined
				? {}
				:
					{
						timeZone,
					}),
		},
	).format(ms);
}

/** Upstream's `h`: a run-out before 5 AM belongs to the previous day, unless that day is already over. */
function runOutDayMs(runsOutAtMs: number, nowMs: number, timeZone: string | undefined): number
{
	if (hourOf(runsOutAtMs, timeZone) >= NIGHT_END_HOUR) return runsOutAtMs;
	const shifted = runsOutAtMs - NIGHT_END_HOUR * HOUR_MS;
	return calendarDay(shifted, timeZone) < calendarDay(nowMs, timeZone) ? runsOutAtMs : shifted;
}

function relativeDay(ms: number, nowMs: number, timeZone: string | undefined): "today" | "tomorrow" | "other"
{
	const days = calendarDay(ms, timeZone) - calendarDay(nowMs, timeZone);
	return days === 0 ? "today" : days === 1 ? "tomorrow" : "other";
}

/** How upstream's pace copy names the weekly reset (c9d0efac2 `g`). */
type ResetKind =
	|
	  {
			kind: "time";
			time: string;
	  }
	|
	  {
			kind: "date";
			date: string;
	  }
	|
	  {
			kind: "today";
	  }
	|
	  {
			kind: "tomorrow";
	  }
	|
	  {
			kind: "weekday";
			weekday: string;
	  };

function resetKind(resetsAtMs: number, nowMs: number, timeZone?: string, runsOutAtMs?: number): ResetKind
{
	if (
		runsOutAtMs !== undefined &&
		calendarDay(runOutDayMs(runsOutAtMs, nowMs, timeZone), timeZone) === calendarDay(resetsAtMs, timeZone)
	)
	{
		return {
			kind: "time",
			time: format(
				resetsAtMs,
				timeZone,
				{
					hour: "numeric",
					minute: "2-digit",
				},
			),
		};
	}
	if (resetsAtMs - nowMs >= DATE_KIND_MS)
	{
		return {
			kind: "date",
			date: format(
				resetsAtMs,
				timeZone,
				{
					month: "short",
					day: "numeric",
				},
			),
		};
	}
	const day = relativeDay(resetsAtMs, nowMs, timeZone);
	return day === "other"
		?
			{
				kind: "weekday",
				weekday: format(
					resetsAtMs,
					timeZone,
					{
						weekday: "long",
					},
				),
			}
		:
			{
				kind: day,
			};
}

/** Upstream's run-out phrase (c9d0efac2 `_`): "this evening", "tomorrow night", "Friday morning". */
function runOutPhrase(runsOutAtMs: number, nowMs: number, timeZone?: string): string
{
	const hour = hourOf(runsOutAtMs, timeZone);
	const part =
		hour < NIGHT_END_HOUR
			? "night"
			: hour < 12
				? "morning"
				: hour < 17
					? "afternoon"
					: hour < 21
						? "evening"
						: "night";
	const dayMs = runOutDayMs(runsOutAtMs, nowMs, timeZone);
	const day = relativeDay(dayMs, nowMs, timeZone);
	switch (day)
	{
		case "today":
			return part === "night" ? "tonight" : `this ${part}`;
		case "tomorrow":
			return `tomorrow ${part}`;
		case "other":
			return `${format(
				dayMs,
				timeZone,
				{
					weekday: "long",
				},
			)} ${part}`;
		default:
			return assertNever(day);
	}
}

/** Upstream's limit-hit reset (c9d0efac2 `v`): "Tuesday 4:00 AM EDT", or "Oct 27, 4:00 AM EDT" six or more days out. */
function limitHitReset(resetsAtMs: number, nowMs: number, timeZone: string | undefined): string
{
	const time: Intl.DateTimeFormatOptions =
	{
		hour: "numeric",
		minute: "2-digit",
		timeZoneName: "short",
	};
	return resetsAtMs - nowMs >= DATE_KIND_MS
		? format(
				resetsAtMs,
				timeZone,
				{
					month: "short",
					day: "numeric",
					...time,
				},
			)
		: format(
				resetsAtMs,
				timeZone,
				{
					weekday: "long",
					...time,
				},
			).replace(",", "");
}

function resetPhrase(reset: ResetKind): string
{
	switch (reset.kind)
	{
		case "time":
			return `the ${reset.time}`;
		case "date":
			return `the ${reset.date}`;
		case "today":
			return "today’s";
		case "tomorrow":
			return "tomorrow’s";
		case "weekday":
			return `${reset.weekday}’s`;
		default:
			return assertNever(reset);
	}
}

/**
 * Upstream's pace headline above the meters (`mi`), driven only by the weekly window. The
 * statusline carries no usage-credit state, so limit_hit uses the credits-off copy.
 */
export function paceHeadline(usage: UsageSummary, nowMs: number, timeZone?: string): string | null
{
	if (usage.sevenDay === null) return null;
	const pace = paceState(usage.sevenDay, nowMs);
	const reset =
		pace.resetsAtMs === null
			? null
			: resetKind(pace.resetsAtMs, nowMs, timeZone, pace.state === "heads_up" ? pace.runsOutAtMs : undefined);
	switch (pace.state)
	{
		case "zero":
			return "No usage yet. 100% of your weekly limit is available.";
		case "fresh":
			return `Fresh week. ${pace.percent}% of your weekly limit used.`;
		case "early":
			return `${pace.percent}% of your weekly limit used.`;
		case "on_track":
			return reset === null
				? "On track. You have room to spare this week."
				: `On track. You should reach ${resetPhrase(reset)} reset with room to spare.`;
		case "heads_up":
		{
			const runOut = runOutPhrase(pace.runsOutAtMs ?? nowMs, nowMs, timeZone);
			return reset === null
				? `Heads up. At this pace you’ll run out ${runOut}.`
				: `Heads up. At this pace you’ll run out ${runOut}, before ${resetPhrase(reset)} reset.`;
		}
		case "limit_hit":
			return pace.resetsAtMs === null
				? "Limit hit."
				: `Limit hit. You can send new messages when your week resets ${limitHitReset(pace.resetsAtMs, nowMs, timeZone)}.`;
		default:
			return assertNever(pace.state);
	}
}
