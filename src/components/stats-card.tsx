import {useQuery} from "@tanstack/react-query";
import
{
	type CSSProperties,
	Fragment,
	type ReactNode,
	type RefObject,
	startTransition,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

import {type CodeStats, codeStatsQueryOptions, type ModelUsage} from "../lib/api/code-stats";
import
{
	activityHeatmap,
	chartTicks,
	formatSessionLength,
	formatShare,
	funFacts,
	HEATMAP_LEVELS,
	type HeatmapDay,
	type HeatmapLevel,
	type ModelTotal,
	type RangedStats,
	rangedStats,
	STATS_RANGE_LABEL,
	STATS_RANGES,
	statsModelName,
	statsReport,
	type StatsRange,
	usageTotal,
} from "../lib/code-stats-view";
import {formatTokenCount} from "../lib/composer-state";
import {localDateKey} from "../lib/home-stats";
import {CardChoiceMenu, ReportCardHeader, ShowMoreButton} from "./report-card-parts";
import {cdsButtonClass} from "./ui/cds-button";
import {OverflowTooltip} from "./ui/overflow-tooltip";
import {Skeleton, SkeletonGroup} from "./ui/skeleton";
import {Tooltip, TooltipGroup} from "./ui/tooltip";
import {UsageMeter} from "./usage-limit-row";

const VIEWS = ["overview", "models"] as const;
type StatsView = (typeof VIEWS)[number];

const VIEW_LABEL =
{
	overview: "Overview",
	models: "Models",
} as const satisfies Record<StatsView, string>;

const CARD_CLASS = "flex flex-col gap-[24px] p-[16px] pt-lg rounded-lg w-[480px] max-w-full card-ring";

/** Upstream's `Ng`: model rows shown before "Show N more". */
const VISIBLE_MODELS = 6;

const INTEGER = new Intl.NumberFormat("en-US");
/* Day keys are calendar days, so they are formatted as the UTC midnights they parse to. */
const MONTH_DAY = new Intl.DateTimeFormat(
	"en-US",
	{
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	},
);
const MONTH = new Intl.DateTimeFormat(
	"en-US",
	{
		month: "short",
		timeZone: "UTC",
	},
);
const WEEKDAY = new Intl.DateTimeFormat(
	"en-US",
	{
		weekday: "short",
		timeZone: "UTC",
	},
);

function monthDay(date: string): string
{
	return MONTH_DAY.format(new Date(date));
}

/** Upstream's `_g`: the view and range menus, drawn disabled while the card loads. */
function StatsMenus({
	view,
	range,
	onViewChange,
	onRangeChange,
}: {
	view: StatsView;
	range: StatsRange;
	onViewChange?: (view: StatsView) => void;
	onRangeChange?: (range: StatsRange) => void;
})
{
	return (
		<div className="flex items-center justify-between gap-sm">
			<CardChoiceMenu
				label={`Stats view: ${VIEW_LABEL[view]}`}
				options={VIEWS.map((option) => [option, VIEW_LABEL[option]] as const)}
				value={view}
				onPick={onViewChange}
				align="start"
				flush
			/>
			<CardChoiceMenu
				label={`Date range: ${STATS_RANGE_LABEL[range]}`}
				options={STATS_RANGES.map((option) => [option, STATS_RANGE_LABEL[option]] as const)}
				value={range}
				onPick={onRangeChange}
				flush
			/>
		</div>
	);
}

const LEVEL_COLOR =
{
	0: undefined,
	1: "var(--chart-sequential-2)",
	2: "var(--chart-sequential-3)",
	3: "var(--chart-sequential-4)",
	4: "var(--chart-sequential-6)",
} as const satisfies Record<HeatmapLevel, string | undefined>;

function levelStyle(level: HeatmapLevel): CSSProperties | undefined
{
	const backgroundColor = LEVEL_COLOR[level];
	return backgroundColor === undefined
		? undefined
		:
			{
				backgroundColor,
			};
}

/** The weekday rows with room for a label: Mon, Wed and Fri. */
const LABELLED_WEEKDAYS: ReadonlySet<number> = new Set([1, 3, 5]);

function HeatmapCell({day, armed}: {day: HeatmapDay; armed: boolean})
{
	if (day.future) return <div className="aspect-square rounded-xs" />;
	const cell = <div className="aspect-square rounded-xs bg-alpha-2" style={levelStyle(day.level)} />;
	return armed ? <Tooltip content={`${monthDay(day.date)} — ${INTEGER.format(day.count)}`}>{cell}</Tooltip> : cell;
}

/** Upstream's `Mg`: messages per day. Its hundreds of cell tooltips mount when a pointer first enters. */
function ActivityHeatmap({dailyActivity}: {dailyActivity: CodeStats["dailyActivity"]})
{
	const [armed, setArmed] = useState(false);
	const {weeks, monthLabels, activeDays, mostActiveDay} = activityHeatmap(dailyActivity, localDateKey(new Date()));
	const summary =
		mostActiveDay === null
			? "no active days"
			: `${INTEGER.format(activeDays)} active ${activeDays === 1 ? "day" : "days"}, most active on ${monthDay(mostActiveDay)}`;
	return (
		<div className="flex flex-col gap-sm">
			<TooltipGroup>
				<div
					role="img"
					aria-label={`Daily activity over the last ${weeks.length} weeks: ${summary}`}
					data-size="sm"
					className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-xs gap-y-0.75 text-caption leading-none text-muted-as-secondary"
					onPointerEnter={(event) =>
					{
						if (armed || event.pointerType === "touch") return;
						startTransition(() =>
						{
							setArmed(true);
						});
					}}
				>
					<span />
					<div className="flex gap-0.5" aria-hidden>
						{weeks.map((week, index) =>
						{
							const month = monthLabels.get(index);
							return (
								<span key={week[0]?.date} className="min-w-0 flex-1 whitespace-nowrap">
									{month !== undefined && MONTH.format(new Date(month))}
								</span>
							);
						})}
					</div>
					<div className="flex flex-col gap-0.5" aria-hidden>
						{weeks[0]?.map((day, index) => (
							<span key={day.date} className="flex flex-1 items-center">
								<span className="flex h-0 items-center whitespace-nowrap">
									{LABELLED_WEEKDAYS.has(index) && WEEKDAY.format(new Date(day.date))}
								</span>
							</span>
						))}
					</div>
					<div className="flex gap-0.5">
						{weeks.map((week) => (
							<div key={week[0]?.date} className="flex min-w-0 flex-1 flex-col gap-0.5">
								{week.map((day) => (
									<HeatmapCell key={day.date} day={day} armed={armed} />
								))}
							</div>
						))}
					</div>
				</div>
			</TooltipGroup>
			<div
				aria-hidden
				data-size="sm"
				className="flex items-center justify-end gap-xs text-caption leading-none text-muted-as-secondary"
			>
				<span>Less</span>
				<span className="flex gap-0.5">
					{HEATMAP_LEVELS.map((level) => (
						<span key={level} className="size-[8px] rounded-xs bg-alpha-2" style={levelStyle(level)} />
					))}
				</span>
				<span>More</span>
			</div>
		</div>
	);
}

/** Upstream's `yg` rows, two to a line. */
function StatRows({rows}: {rows: readonly (readonly [label: string, value: ReactNode])[]})
{
	return (
		<dl className="grid grid-cols-2 gap-x-[24px] text-footnote">
			{rows.map(([label, value]) => (
				<div
					key={label}
					className="flex min-w-0 items-center justify-between gap-sm py-0.75 border-b-[0.5px] border-alpha-3"
				>
					<dt className="min-w-0 truncate text-muted-as-secondary">{label}</dt>
					<dd className="min-w-0 truncate text-primary tabular-nums">{value}</dd>
				</div>
			))}
		</dl>
	);
}

function favoriteRow(ranged: RangedStats): readonly [string, string]
{
	const favorite = ranged.modelTotals[0];
	return ["Favorite model", favorite === undefined ? "—" : statsModelName(favorite.model)];
}

function totalTokensRow(ranged: RangedStats): readonly [string, string]
{
	return ["Total tokens", formatTokenCount(ranged.totalTokens)];
}

const RULE = <span aria-hidden className="col-span-full border-b-[0.5px] border-alpha-3" />;

/** Upstream's `Cg`: the range's tokens by kind, over their total. */
function TokensGrid({usage, rangeLabel}: {usage: ModelUsage; rangeLabel: string})
{
	const rows = [
		["Input", usage.inputTokens],
		["Output", usage.outputTokens],
		["Cache read", usage.cacheReadInputTokens],
		["Cache write", usage.cacheCreationInputTokens],
		["Total", usageTotal(usage)],
	] as const;
	return (
		<div className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-xs gap-y-0.75 text-footnote tabular-nums">
			<span className="pb-0.5 text-footnote text-primary">Tokens</span>
			<span className="pb-0.5 text-end text-muted-as-secondary">{rangeLabel}</span>
			{RULE}
			{rows.map(([label, tokens]) => (
				<Fragment key={label}>
					<span className="text-muted-as-secondary">{label}</span>
					<span className={`text-end ${label === "Total" ? "text-primary" : "text-muted-as-secondary"}`}>
						{formatTokenCount(tokens)}
					</span>
					{RULE}
				</Fragment>
			))}
		</div>
	);
}

/** Upstream's `Dg`: one comparison at random, the same roll for as long as the card is mounted. */
function FunFact({ranged}: {ranged: RangedStats})
{
	const [roll] = useState(Math.random);
	const facts = funFacts(ranged);
	const fact = facts[Math.floor(roll * facts.length)];
	return fact === undefined ? null : <span className="text-footnote text-muted-as-secondary">{fact}</span>;
}

/** Upstream's `Sg`, under the heatmap. */
function OverviewSection({ranged, rangeLabel}: {ranged: RangedStats; rangeLabel: string})
{
	const rows: (readonly [string, ReactNode])[] = [
		favoriteRow(ranged),
		totalTokensRow(ranged),
		["Sessions", INTEGER.format(ranged.totalSessions)],
	];
	if (ranged.longestSessionMs !== null) rows.push(["Longest session", formatSessionLength(ranged.longestSessionMs)]);
	rows.push([
		"Active days",
		<Fragment key="active-days">
			{INTEGER.format(ranged.activeDays)}
			{ranged.rangeDays > 0 && (
				<span className="text-muted-as-secondary">/{INTEGER.format(ranged.rangeDays)}</span>
			)}
		</Fragment>,
	]);
	if (ranged.mostActiveDay !== null) rows.push(["Most active day", monthDay(ranged.mostActiveDay)]);
	return (
		<>
			<StatRows rows={rows} />
			{ranged.usage !== null && ranged.totalTokens > 0 && (
				<TokensGrid usage={ranged.usage} rangeLabel={rangeLabel} />
			)}
			<FunFact ranged={ranged} />
		</>
	);
}

/** Upstream's `rg`: one blue, lighter for each smaller model. */
function modelColor(index: number): string
{
	return `hsl(217 70% ${Math.min(88, 58 + index * 7)}%)`;
}

/** Upstream's `Vg`: swatch and name, tokens and share, a meter, and the four-way split. */
function ModelShareRow({total, color, rangeTokens}: {total: ModelTotal; color: string; rangeTokens: number})
{
	const nameId = useId();
	const share = formatShare(total.tokens, rangeTokens);
	const {usage} = total;
	return (
		<div data-testid="stats-model-row" className="flex flex-col gap-0.75 text-footnote">
			<div className="flex items-baseline justify-between gap-sm">
				<span className="flex min-w-0 items-center gap-1">
					<span
						className="size-[8px] shrink-0 rounded-xs"
						style={
						{
							backgroundColor: color,
						}}
						aria-hidden
					/>
					<span id={nameId} className="min-w-0 text-secondary">
						<OverflowTooltip className="flex min-w-0">{statsModelName(total.model)}</OverflowTooltip>
					</span>
				</span>
				<span className="flex shrink-0 items-baseline gap-xs text-muted-as-secondary tabular-nums">
					<span>{`${formatTokenCount(total.tokens)} tokens`}</span>
					<span className="text-primary">{share}</span>
				</span>
			</div>
			<UsageMeter
				percent={rangeTokens > 0 ? (total.tokens / rangeTokens) * 100 : 0}
				variant="accent"
				labelledBy={nameId}
				valueText={share}
			/>
			{usage !== null && (
				<span className="text-muted-as-secondary tabular-nums">
					{`${formatTokenCount(usage.inputTokens)} in · ${formatTokenCount(usage.outputTokens)} out · ${formatTokenCount(usage.cacheReadInputTokens)} cache read · ${formatTokenCount(usage.cacheCreationInputTokens)} cache write`}
				</span>
			)}
		</div>
	);
}

interface ChartSegment
{
	model: string;
	tokens: number;
	color: string;
}

/** A label as wide as the axis draws, to measure how many fit. */
const WIDEST_DAY_LABEL = "Sep 30";
/** The least space between two day labels. */
const DAY_LABEL_GAP_PX = 8;

/** Upstream's `Ug`: how many day labels fit across the plot, at least two. */
function useDayLabelCapacity(plot: RefObject<HTMLElement | null>, label: RefObject<HTMLElement | null>): number
{
	const [capacity, setCapacity] = useState(0);
	useLayoutEffect(() =>
	{
		const plotElement = plot.current;
		const labelElement = label.current;
		if (plotElement === null || labelElement === null) return undefined;
		const measure = () =>
		{
			const slot = labelElement.getBoundingClientRect().width + DAY_LABEL_GAP_PX;
			setCapacity(Math.floor(plotElement.getBoundingClientRect().width / slot));
		};
		measure();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		observer?.observe(plotElement);
		return () =>
		{
			observer?.disconnect();
		};
	}, [plot, label]);
	return Math.max(2, capacity);
}

/** Upstream's `Wg`: a chart day's date over each model's tokens. */
function ChartDayTip({date, segments}: {date: string; segments: readonly ChartSegment[]})
{
	return (
		<span className="flex flex-col gap-0.75 text-footnote">
			<span className="font-semibold">{monthDay(date)}</span>
			{segments.map((segment) => (
				<span key={segment.model} className="flex items-center gap-1 tabular-nums">
					<span
						className="size-[6px] shrink-0 rounded-full"
						style={
						{
							backgroundColor: segment.color,
						}}
						aria-hidden
					/>
					{`${statsModelName(segment.model)}: ${formatTokenCount(segment.tokens)}`}
				</span>
			))}
		</span>
	);
}

/** Upstream's `zg` and `Hg`: each day's tokens stacked by model, in the share rows' colors. */
function TokensPerDayChart({ranged}: {ranged: RangedStats})
{
	const plotRef = useRef<HTMLDivElement>(null);
	const labelRef = useRef<HTMLSpanElement>(null);
	const days = ranged.chartDays.map((day) => (
	{
		date: day.date,
		segments: ranged.modelTotals.flatMap(({model}, index): ChartSegment[] =>
		{
			const tokens = day.tokensByModel[model] ?? 0;
			return tokens > 0
				? [
						{
							model,
							tokens,
							color: modelColor(index),
						},
					]
				: [];
		}),
	}));
	const ticks = chartTicks(
		Math.max(...days.map((day) => day.segments.reduce((sum, segment) => sum + segment.tokens, 0))),
	);
	const top = ticks.at(-1) ?? 1;
	const labelEvery = Math.ceil(days.length / useDayLabelCapacity(plotRef, labelRef));
	return (
		<div
			role="img"
			aria-label="Daily tokens by model"
			data-size="sm"
			className="grid h-[160px] grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] gap-x-[11px] gap-y-md pt-[8px] pe-[10px] pb-[5px] ps-[3px] text-caption leading-none text-secondary"
		>
			<div className="flex flex-col-reverse items-end justify-between" aria-hidden>
				{ticks.map((tick) => (
					<span key={tick} className="flex h-0 items-center whitespace-nowrap">
						{formatTokenCount(tick)}
					</span>
				))}
			</div>
			<TooltipGroup>
				<div ref={plotRef} className="flex min-h-0 min-w-0">
					{days.map((day) => (
						<Tooltip
							key={day.date}
							content={<ChartDayTip date={day.date} segments={day.segments} />}
							multiline
						>
							<div
								data-testid="token-chart-day"
								className="group flex h-full min-w-0 flex-1 flex-col-reverse items-center"
							>
								{day.segments.map((segment) => (
									<div
										key={segment.model}
										className="w-[72%] shrink-0 last:rounded-t-[2px] group-hover:brightness-90"
										style={
										{
											height: `${(segment.tokens / top) * 100}%`,
											backgroundColor: segment.color,
										}}
									/>
								))}
							</div>
						</Tooltip>
					))}
				</div>
			</TooltipGroup>
			<div className="col-start-2 flex min-w-0" aria-hidden>
				<span className="invisible w-0 shrink-0">
					<span ref={labelRef} className="whitespace-nowrap">
						{WIDEST_DAY_LABEL}
					</span>
				</span>
				{days.map((day, index) => (
					<span key={day.date} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
						{index % labelEvery === 0 && monthDay(day.date)}
					</span>
				))}
			</div>
		</div>
	);
}

/** Upstream's `Bg`. */
function ModelsSection({ranged, rangeLabel}: {ranged: RangedStats; rangeLabel: string})
{
	const [expanded, setExpanded] = useState(false);
	const {modelTotals, totalTokens} = ranged;
	const visible = expanded ? modelTotals : modelTotals.slice(0, VISIBLE_MODELS);
	return (
		<>
			<div className="flex flex-col gap-sm">
				<span className="min-w-0 truncate text-footnote text-muted-as-secondary">
					{`Share of tokens · ${rangeLabel}`}
				</span>
				<TooltipGroup>
					{visible.map((total, index) => (
						<ModelShareRow
							key={total.model}
							total={total}
							color={modelColor(index)}
							rangeTokens={totalTokens}
						/>
					))}
				</TooltipGroup>
				{modelTotals.length === 0 && (
					<span className="text-footnote text-muted-as-secondary">No model usage in this range</span>
				)}
				{modelTotals.length > VISIBLE_MODELS && (
					<ShowMoreButton
						expanded={expanded}
						hidden={modelTotals.length - VISIBLE_MODELS}
						onToggle={() =>
						{
							setExpanded((open) => !open);
						}}
					/>
				)}
			</div>
			{ranged.chartDays.length > 0 && (
				<div className="flex flex-col gap-sm">
					<span className="text-footnote text-primary">Tokens per day</span>
					<TokensPerDayChart ranged={ranged} />
				</div>
			)}
			<StatRows rows={[favoriteRow(ranged), totalTokensRow(ranged)]} />
		</>
	);
}

/** Upstream's `pg`. */
function StatsCardSkeleton()
{
	return (
		<SkeletonGroup
			hold={
			{
				none: "predicted-slow",
			}}
		>
			<div className={CARD_CLASS}>
				<div className="flex flex-col gap-md">
					<span className="box-content flex h-control items-center pb-xs text-footnote text-primary">
						Stats
					</span>
					<StatsMenus view="overview" range="all" />
					<Skeleton decorative className="h-[96px] rounded-xs" />
				</div>
				<div className="grid grid-cols-2 gap-x-[24px] gap-y-xs">
					{["a", "b", "c", "d", "e", "f"].map((cell) => (
						<Skeleton key={cell} decorative className="h-[20px] rounded-sm" />
					))}
				</div>
				<Skeleton decorative className="h-[120px] rounded-xs" />
				<Skeleton decorative className="h-[12px] w-[240px] rounded-sm" />
			</div>
		</SkeletonGroup>
	);
}

/** Upstream's `mg`. */
function StatsCardFailure({onRetry}: {onRetry: (() => void) | undefined})
{
	return (
		<div className={CARD_CLASS}>
			<div className="flex items-center justify-between gap-md min-w-0">
				<span className="text-body text-primary">Couldn’t load usage stats</span>
				{onRetry !== undefined && (
					<button type="button" className={cdsButtonClass("secondary", "sm")} onClick={onRetry}>
						Retry
					</button>
				)}
			</div>
		</div>
	);
}

/** Upstream's `vg`. */
function LoadedStatsCard({stats}: {stats: CodeStats})
{
	const [view, setView] = useState<StatsView>("overview");
	const [range, setRange] = useState<StatsRange>("all");
	const ranged = rangedStats(stats, range, localDateKey(new Date()));
	const Section = view === "overview" ? OverviewSection : ModelsSection;
	return (
		<div data-testid="epitaxy-stats-card" role="group" aria-label="Stats" className={CARD_CLASS}>
			<div className="flex flex-col gap-md">
				<ReportCardHeader
					title="Stats"
					report={() =>
						statsReport(
							{
								generatedAt: new Date().toISOString(),
								range,
								ranged,
								peakActivityHour: range === "all" ? stats.peakActivityHour : null,
							},
						)
					}
				/>
				<StatsMenus view={view} range={range} onViewChange={setView} onRangeChange={setRange} />
				{view === "overview" && <ActivityHeatmap dailyActivity={stats.dailyActivity} />}
			</div>
			<Section ranged={ranged} rangeLabel={STATS_RANGE_LABEL[range]} />
		</div>
	);
}

export interface StatsCardProps
{
	/** Null while they load. */
	stats: CodeStats | null;
	failed?: boolean;
	onRetry?: (() => void) | undefined;
}

/** Upstream's `/stats` card (c3fef5c6f `lg`): an activity heatmap and this machine's usage by range and model. */
export function StatsCard({stats, failed = false, onRetry}: StatsCardProps)
{
	if (failed) return <StatsCardFailure onRetry={onRetry} />;
	return stats === null ? <StatsCardSkeleton /> : <LoadedStatsCard stats={stats} />;
}

/** The transcript's Stats card. Retry shows the skeleton again: a first read of a large projects folder is slow. */
export function LiveStatsCard()
{
	const stats = useQuery(codeStatsQueryOptions);
	return (
		<StatsCard
			stats={stats.data ?? null}
			failed={stats.isError && !stats.isFetching && stats.data === undefined}
			onRetry={() => void stats.refetch()}
		/>
	);
}
