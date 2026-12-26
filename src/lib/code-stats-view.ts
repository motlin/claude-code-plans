import type {CodeStats, ModelUsage} from "./api/code-stats";
import {formatTokenCount} from "./composer-state";
import {formatModelName} from "./model-name";

/**
 * The numbers behind upstream's `/stats` card (c3fef5c6f): the ranged view, the heatmap, the fun facts, the daily
 * chart and the copy report.
 *
 * Isomorphic: no Node-specific imports. Every day is a `YYYY-MM-DD` key.
 */

export const STATS_RANGES = ["all", "7d", "30d"] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

export const STATS_RANGE_LABEL =
{
	all: "All time",
	"7d": "Last 7 days",
	"30d": "Last 30 days",
} as const satisfies Record<StatsRange, string>;

const RANGE_DAYS =
{
	all: null,
	"7d": 7,
	"30d": 30,
} as const satisfies Record<StatsRange, number | null>;

const DAY_MS = 86_400_000;

/** Days since the epoch, so calendar arithmetic never meets a DST change. */
function dayNumber(date: string): number
{
	return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

function dayKey(day: number): string
{
	return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Upstream's `Pa` display name: "Opus 4.1", or the raw id. */
export function statsModelName(model: string): string
{
	return formatModelName(model) ?? model;
}

const NO_USAGE: ModelUsage =
{
	inputTokens: 0,
	outputTokens: 0,
	cacheReadInputTokens: 0,
	cacheCreationInputTokens: 0,
};

export function usageTotal(usage: ModelUsage): number
{
	return usage.inputTokens + usage.outputTokens + usage.cacheReadInputTokens + usage.cacheCreationInputTokens;
}

function addUsage(a: ModelUsage, b: ModelUsage): ModelUsage
{
	return {
		inputTokens: a.inputTokens + b.inputTokens,
		outputTokens: a.outputTokens + b.outputTokens,
		cacheReadInputTokens: a.cacheReadInputTokens + b.cacheReadInputTokens,
		cacheCreationInputTokens: a.cacheCreationInputTokens + b.cacheCreationInputTokens,
	};
}

export interface ModelTotal
{
	model: string;
	tokens: number;
	/** The four-way split, or null when the range has only daily totals. */
	usage: ModelUsage | null;
}

export interface RangedStats
{
	totalSessions: number;
	totalTokens: number;
	activeDays: number;
	/** The range's length; for All time, the first active day to the last. */
	rangeDays: number;
	mostActiveDay: string | null;
	longestSessionMs: number | null;
	usage: ModelUsage | null;
	/** Largest first, without models under 0.05% of the tokens. */
	modelTotals: ModelTotal[];
	chartDays: CodeStats["dailyModelTokens"];
}

/** Models below this share of the range's tokens are left out. */
const MIN_MODEL_SHARE = 5e-4;

/** Upstream's `Fh`. */
function allTimeDays(stats: CodeStats): number
{
	const days = stats.dailyActivity.map((day) => dayNumber(day.date));
	const span = days.length === 0 ? 0 : Math.max(...days) - Math.min(...days) + 1;
	return Math.max(span, stats.activeDays);
}

interface RangeUsage
{
	tokensByModel: Map<string, number>;
	usageByModel: Map<string, ModelUsage> | null;
	longestSessionMs: number | null;
}

function allTimeUsage(stats: CodeStats): RangeUsage
{
	const usageByModel = new Map(Object.entries(stats.modelUsage));
	return {
		tokensByModel: new Map([...usageByModel].map(([model, usage]) => [model, usageTotal(usage)])),
		usageByModel,
		longestSessionMs: stats.detail?.longestSessionMs ?? null,
	};
}

function usageSince(stats: CodeStats, from: string, chartDays: CodeStats["dailyModelTokens"]): RangeUsage
{
	const tokensByModel = new Map<string, number>();
	for (const day of chartDays)
		for (const [model, tokens] of Object.entries(day.tokensByModel))
			tokensByModel.set(model, (tokensByModel.get(model) ?? 0) + tokens);
	if (stats.detail === undefined || stats.detail.fromDate > from)
		return {
			tokensByModel,
			usageByModel: null,
			longestSessionMs: null,
		};
	const usageByModel = new Map<string, ModelUsage>();
	let longestSessionMs: number | null = null;
	for (const day of stats.detail.days)
	{
		if (day.date < from) continue;
		for (const [model, usage] of Object.entries(day.usageByModel))
			usageByModel.set(model, addUsage(usageByModel.get(model) ?? NO_USAGE, usage));
		if (day.longestSessionMs !== undefined)
			longestSessionMs = Math.max(longestSessionMs ?? 0, day.longestSessionMs);
	}
	return {
		tokensByModel,
		usageByModel,
		longestSessionMs,
	};
}

/** Upstream's `Ih`: the payload cut to a range ending `today`. */
export function rangedStats(stats: CodeStats, range: StatsRange, today: string): RangedStats
{
	const length = RANGE_DAYS[range];
	const from = length === null ? null : dayKey(dayNumber(today) - (length - 1));
	const inRange = (day: {date: string}) => from === null || day.date >= from;
	const activity = stats.dailyActivity.filter(inRange);
	const chartDays = stats.dailyModelTokens.filter(inRange);
	const {tokensByModel, usageByModel, longestSessionMs} =
		from === null ? allTimeUsage(stats) : usageSince(stats, from, chartDays);
	const models = [...tokensByModel]
		.map(([model, tokens]) => (
		{
			model,
			tokens,
			usage: usageByModel === null ? null : (usageByModel.get(model) ?? NO_USAGE),
		}))
		.toSorted((a, b) => b.tokens - a.tokens);
	const totalTokens = models.reduce((sum, model) => sum + model.tokens, 0);
	return {
		totalSessions: from === null ? stats.totalSessions : activity.reduce((sum, day) => sum + day.sessionCount, 0),
		totalTokens,
		activeDays: from === null ? stats.activeDays : activity.length,
		rangeDays: length ?? allTimeDays(stats),
		mostActiveDay: activity.toSorted((a, b) => b.messageCount - a.messageCount)[0]?.date ?? null,
		longestSessionMs,
		usage: usageByModel === null ? null : [...usageByModel.values()].reduce(addUsage, NO_USAGE),
		modelTotals: models.filter((model) => model.tokens >= totalTokens * MIN_MODEL_SHARE),
		chartDays,
	};
}

const HEATMAP_WEEKS = 26;
const WIDE_HEATMAP_WEEKS = 52;
/** A month shorter than this on the heatmap has no room for its label. */
const MIN_MONTH_WEEKS = 3;

export const HEATMAP_LEVELS = [0, 1, 2, 3, 4] as const;
export type HeatmapLevel = (typeof HEATMAP_LEVELS)[number];

export interface HeatmapDay
{
	date: string;
	count: number;
	level: HeatmapLevel;
	/** After today: drawn blank. */
	future: boolean;
}

export interface Heatmap
{
	/** Sunday-start columns, oldest first. */
	weeks: HeatmapDay[][];
	/** The first day of each labelled month's first week, by week index. */
	monthLabels: ReadonlyMap<number, string>;
	activeDays: number;
	mostActiveDay: string | null;
}

/** 0 for Sunday; the epoch was a Thursday. */
function weekday(day: number): number
{
	return (day + 4) % 7;
}

/** Upstream's `Hh`: 26 weeks of messages per day, or 52 when there was activity before them. */
export function activityHeatmap(dailyActivity: CodeStats["dailyActivity"], today: string): Heatmap
{
	const active = dailyActivity.filter((day) => day.messageCount > 0);
	const counts = new Map(active.map((day) => [day.date, day.messageCount]));
	const sorted = active.map((day) => day.messageCount).toSorted((a, b) => a - b);
	const quartile = (share: number) => sorted[Math.floor(sorted.length * share)] ?? Infinity;
	const [low, middle, high] = [quartile(0.25), quartile(0.5), quartile(0.75)];
	const levelOf = (count: number): HeatmapLevel =>
	{
		if (count === 0) return 0;
		if (count >= high) return 4;
		if (count >= middle) return 3;
		return count >= low ? 2 : 1;
	};

	const todayNumber = dayNumber(today);
	const lastDay = todayNumber + 6 - weekday(todayNumber);
	const startOf = (weekCount: number) => lastDay - weekCount * 7 + 1;
	const narrowStart = dayKey(startOf(HEATMAP_WEEKS));
	const weekCount = active.some((day) => day.date < narrowStart) ? WIDE_HEATMAP_WEEKS : HEATMAP_WEEKS;
	const start = startOf(weekCount);
	const weeks = Array.from(
		{
			length: weekCount,
		},
		(_week, week) =>
			Array.from(
				{
					length: 7,
				},
				(_day, day): HeatmapDay =>
				{
					const at = start + week * 7 + day;
					const date = dayKey(at);
					const future = at > todayNumber;
					const count = future ? 0 : (counts.get(date) ?? 0);
					return {
						date,
						count,
						level: levelOf(count),
						future,
					};
				},
			),
	);

	const months: [week: number, date: string][] = [];
	for (let week = 0; week < weekCount; week++)
	{
		const date = dayKey(start + week * 7);
		if (months.at(-1)?.[1].slice(0, 7) !== date.slice(0, 7)) months.push([week, date]);
	}
	const drawn = weeks.flat().filter((day) => day.count > 0);
	return {
		weeks,
		monthLabels: new Map(
			months.filter(([week], index) => (months[index + 1]?.[0] ?? weekCount) - week >= MIN_MONTH_WEEKS),
		),
		activeDays: drawn.length,
		mostActiveDay: drawn.toSorted((a, b) => b.count - a.count)[0]?.date ?? null,
	};
}

/** Upstream's `Uh`: books by their token count. */
const BOOKS: ReadonlyArray<readonly [name: string, tokens: number]> = [
	["The Little Prince", 22_000],
	["The Old Man and the Sea", 35_000],
	["A Christmas Carol", 37_000],
	["Animal Farm", 39_000],
	["Fahrenheit 451", 60_000],
	["The Great Gatsby", 62_000],
	["Slaughterhouse-Five", 64_000],
	["Brave New World", 83_000],
	["The Catcher in the Rye", 95_000],
	["Harry Potter and the Philosopher’s Stone", 103_000],
	["The Hobbit", 123_000],
	["1984", 123_000],
	["To Kill a Mockingbird", 130_000],
	["Pride and Prejudice", 156_000],
	["Dune", 244_000],
	["Moby-Dick", 268_000],
	["Crime and Punishment", 274_000],
	["A Game of Thrones", 381_000],
	["Anna Karenina", 468_000],
	["Don Quixote", 520_000],
	["The Lord of the Rings", 576_000],
	["The Count of Monte Cristo", 603_000],
	["Les Misérables", 689_000],
	["War and Peace", 730_000],
];

/** Upstream's `Wh` and `Qh`: things a session can outlast. */
const SESSION_COMPARISONS: ReadonlyArray<readonly [thing: string, minutes: number]> = [
	["a TED talk", 18],
	["an episode of The Office", 22],
	["listening to Abbey Road", 47],
	["a yoga class", 60],
	["a World Cup soccer match", 90],
	["a half marathon (average time)", 120],
	["the movie Inception", 148],
	["watching Titanic", 195],
	["a transatlantic flight", 420],
	["a full night of sleep", 480],
];

const INTEGER = new Intl.NumberFormat("en-US");

/** Upstream's `Gh`: every comparison that holds for the range, for the card to pick one from. */
export function funFacts(stats: Pick<RangedStats, "usage" | "longestSessionMs">): string[]
{
	const tokens = stats.usage === null ? 0 : stats.usage.inputTokens + stats.usage.outputTokens;
	const books = BOOKS.filter(([, bookTokens]) => tokens >= bookTokens).map(([book, bookTokens]) =>
	{
		const times = Math.floor(tokens / bookTokens);
		return times >= 2
			? `Your input and output are ~${INTEGER.format(times)}× the tokens in ${book}.`
			: `Your input and output are about as many tokens as ${book}.`;
	});
	const sessionMinutes = (stats.longestSessionMs ?? 0) / 60_000;
	const sessions = SESSION_COMPARISONS.map(
		([thing, minutes]) => [thing, Math.floor(sessionMinutes / minutes)] as const,
	)
		.filter(([, times]) => times >= 2)
		.map(([thing, times]) => `Your longest session is ~${INTEGER.format(times)}× longer than ${thing}.`);
	return [...books, ...sessions];
}

/** The non-zero units of a duration as "2d 3h 5m", or its seconds (at least 1) when it rounds to no minutes. */
function durationParts(ms: number): string[]
{
	const minutes = Math.round(ms / 60_000);
	if (minutes < 1) return [`${Math.max(1, Math.round(ms / 1000))}s`];
	return [
		[Math.floor(minutes / 1440), "d"] as const,
		[Math.floor((minutes % 1440) / 60), "h"] as const,
		[minutes % 60, "m"] as const,
	]
		.filter(([amount]) => amount > 0)
		.map(([amount, unit]) => `${amount}${unit}`);
}

/** Upstream's `ag`: the card drops the minutes of a session that ran for days. */
export function formatSessionLength(ms: number): string
{
	const parts = durationParts(ms);
	return (parts[0]?.endsWith("d") === true ? parts.filter((part) => !part.endsWith("m")) : parts).join(" ");
}

/** The most intervals the daily chart's axis may have, and the count it prefers between equal tops. */
const MAX_TICK_STEPS = 6;
const PREFERRED_TICK_STEPS = 4;

/** Upstream's `Rg`: round ticks from 0 to the lowest top that covers `max`. */
export function chartTicks(max: number): number[]
{
	if (max <= 0) return [];
	const magnitude = 10 ** Math.floor(Math.log10(max / MAX_TICK_STEPS));
	const best = [1, 2, 5, 10, 20, 50]
		.map((multiple) =>
		{
			const step = Math.max(1, multiple * magnitude);
			return {
				step,
				steps: Math.ceil(max / step),
			};
		})
		.filter(({steps}) => steps <= MAX_TICK_STEPS)
		.reduce((a, b) =>
		{
			const lower = b.step * b.steps - a.step * a.steps;
			const nearer = Math.abs(b.steps - PREFERRED_TICK_STEPS) < Math.abs(a.steps - PREFERRED_TICK_STEPS);
			return lower < 0 || (lower === 0 && nearer) ? b : a;
		});
	return Array.from(
		{
			length: best.steps + 1,
		},
		(_, index) => index * best.step,
	);
}

export function formatShare(tokens: number, totalTokens: number): string
{
	return `${(totalTokens > 0 ? (tokens / totalTokens) * 100 : 0).toFixed(1)}%`;
}

/** Upstream's `Yh`: the Copy report text for one range. */
export function statsReport({
	generatedAt,
	range,
	ranged,
	peakActivityHour,
}: {
	generatedAt: string;
	range: StatsRange;
	ranged: RangedStats;
	/** Null for the shorter ranges, whose peak hour the payload doesn't carry. */
	peakActivityHour: number | null;
}): string
{
	const favorite = ranged.modelTotals[0];
	const lines = [`Claude Code stats: ${STATS_RANGE_LABEL[range]} (${generatedAt})`, ""];
	if (favorite !== undefined) lines.push(`Favorite model: ${statsModelName(favorite.model)}`);
	lines.push(`Total tokens: ${formatTokenCount(ranged.totalTokens)}`, `Sessions: ${ranged.totalSessions}`);
	if (ranged.longestSessionMs !== null)
		lines.push(`Longest session: ${durationParts(ranged.longestSessionMs).join(" ")}`);
	lines.push(`Active days: ${ranged.activeDays}${ranged.rangeDays > 0 ? `/${ranged.rangeDays}` : ""}`);
	if (ranged.mostActiveDay !== null) lines.push(`Most active day: ${ranged.mostActiveDay}`);
	if (peakActivityHour !== null) lines.push(`Peak hour: ${peakActivityHour}:00-${peakActivityHour + 1}:00`);
	if (ranged.usage !== null) lines.push(`Tokens: ${reportSplit(ranged.usage, "input", "output")}`);
	if (ranged.modelTotals.length > 0)
	{
		lines.push("", "Models:");
		for (const {model, tokens, usage} of ranged.modelTotals)
		{
			const share = `- ${statsModelName(model)}: ${formatTokenCount(tokens)} (${formatShare(tokens, ranged.totalTokens)})`;
			lines.push(usage === null ? share : `${share}: ${reportSplit(usage, "in", "out")}`);
		}
	}
	return lines.join("\n");
}

function reportSplit(usage: ModelUsage, input: string, output: string): string
{
	return [
		`${formatTokenCount(usage.inputTokens)} ${input}`,
		`${formatTokenCount(usage.outputTokens)} ${output}`,
		`${formatTokenCount(usage.cacheReadInputTokens)} cache read`,
		`${formatTokenCount(usage.cacheCreationInputTokens)} cache write`,
	].join(" / ");
}
