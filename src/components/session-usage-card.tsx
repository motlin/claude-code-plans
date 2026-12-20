import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {type ReactNode, useContext, useEffect, useId, useRef, useState} from "react";

import {useIsOverflowing} from "../hooks/use-is-overflowing";
import {useTimedFlag} from "../hooks/use-timed-flag";
import {sessionQueryKeys, sessionUsageStatsQueryOptions} from "../lib/api/sessions";
import {usagePeriodQueryOptions, usageQueryOptions} from "../lib/api/usage";
import {writeClipboardText} from "../lib/clipboard";
import {formatResetLabel, WEEKLY_LABEL} from "../lib/composer-state";
import {formatModelName} from "../lib/model-name";
import
{
	type AttributionRow,
	formatNarrowDuration,
	formatTokensShort,
	type ModelTokens,
	type PeriodRecommendation,
	type PeriodUsage,
	type PeriodUsageWindow,
	type SessionUsageResult,
	type SessionUsageStats,
	usageReport,
	type UsageReportWindow,
} from "../lib/session-usage-stats";
import {type UsageSummary, type UsageVariant, type UsageWindow, usageVariant} from "../lib/usage";
import {GhostCopyButton} from "./session-status-card";
import {cdsButtonClass} from "./ui/cds-button";
import {DisabledReason} from "./ui/disabled-reason";
import {Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger} from "./ui/menu";
import {Tooltip} from "./ui/tooltip";
import {TranscriptRevisionContext} from "./transcript-revision-context";
import {UsageMeter} from "./usage-limit-row";

/** How long the Copy report button shows "Copied" with a check. */
const COPIED_MS = 1200;
/** Upstream's `JB`: attribution rows shown before "Show N more". */
const VISIBLE_ROWS = 5;
/** Upstream's `Zg` label for the five-hour window (the composer chin says "Session limit" instead). */
const FIVE_HOUR_WINDOW_LABEL = "5-hour limit";
/** Upstream's `jB`: a model with no cost in the Cost row. */
const NO_COST = "–";

const USD = new Intl.NumberFormat(
	"en-US",
	{
		style: "currency",
		currency: "USD",
	},
);
const PERCENT = new Intl.NumberFormat(
	"en-US",
	{
		style: "percent",
		maximumFractionDigits: 0,
	},
);
const INTEGER = new Intl.NumberFormat("en-US");

/** Upstream's `Wp` display name: "Opus 5.5", or the raw id. */
function modelName(model: string): string
{
	return formatModelName(model) ?? model;
}

/** Upstream's `GB`: the family a model's cost share is grouped under. */
function modelFamily(model: string): string
{
	const lower = model.toLowerCase();
	if (lower.includes("opus")) return "Opus";
	if (lower.includes("sonnet")) return "Sonnet";
	if (lower.includes("haiku")) return "Haiku";
	return modelName(model);
}

/** Upstream's `nc` severity ink, with no inline colour at normal severity (`AB`). */
const SEVERITY_COLOR =
{
	accent: undefined,
	warning: "var(--color-warning)",
	danger: "var(--color-danger)",
} as const satisfies Record<UsageVariant, string | undefined>;

interface PlanWindow
{
	key: "five_hour" | "seven_day";
	label: string;
	window: UsageWindow;
}

function planWindows(usage: UsageSummary | undefined): PlanWindow[]
{
	const windows: PlanWindow[] = [];
	if (usage?.fiveHour)
		windows.push(
			{
				key: "five_hour",
				label: FIVE_HOUR_WINDOW_LABEL,
				window: usage.fiveHour,
			},
		);
	if (usage?.sevenDay)
		windows.push(
			{
				key: "seven_day",
				label: WEEKLY_LABEL,
				window: usage.sevenDay,
			},
		);
	return windows;
}

/** Upstream's `MB`: label and reset readout over a meter that names the window. */
function PlanWindowRow({plan, nowMs}: {plan: PlanWindow; nowMs: number})
{
	const labelId = useId();
	const percent = Math.round(Math.max(0, Math.min(100, plan.window.usedPct)));
	const variant = usageVariant(percent);
	const color = SEVERITY_COLOR[variant];
	const percentText = PERCENT.format(percent / 100);
	const reset = formatResetLabel(plan.window.resetsAt, nowMs);
	return (
		<div className="flex flex-col gap-0.75">
			<div className="flex flex-wrap items-baseline justify-between gap-x-sm">
				<span id={labelId} className="min-w-0 text-footnote text-secondary wrap-anywhere">
					{plan.label}
				</span>
				<span className="ms-auto flex items-baseline gap-xs text-footnote text-secondary tabular-nums shrink-0">
					{reset !== null && <span>{reset}</span>}
					<span
						className={percent === 0 ? "text-muted-as-secondary" : "text-primary"}
						style={
							color === undefined
								? undefined
								:
									{
										color,
									}
						}
					>
						{percentText}
					</span>
				</span>
			</div>
			<UsageMeter
				percent={percent}
				variant={variant}
				labelledBy={labelId}
				valueText={reset === null ? percentText : `${percentText} · ${reset}`}
			/>
		</div>
	);
}

/** Upstream's `VB` stat chip. */
function StatChip({label, children}: {label: string; children: ReactNode})
{
	return (
		<span className="inline-flex min-w-0 items-center gap-0.75 whitespace-nowrap">
			<span className="min-w-0 text-secondary">
				<span className={ELLIPSIS}>{label}</span>
			</span>
			<span className="shrink-0 tabular-nums text-muted-as-secondary">{children}</span>
		</span>
	);
}

interface ModelRow extends ModelTokens
{
	model: string;
	total: number;
}

const BREAKDOWN_ROWS: ReadonlyArray<
{
	key: string;
	label: string;
	pick: (tokens: ModelTokens) => number;
}> = [
	{
		key: "in",
		label: "Input",
		pick: (tokens) => tokens.input,
	},
	{
		key: "out",
		label: "Output",
		pick: (tokens) => tokens.output,
	},
	{
		key: "cr",
		label: "Cache read",
		pick: (tokens) => tokens.cacheRead,
	},
	{
		key: "cw",
		label: "Cache write",
		pick: (tokens) => tokens.cacheWrite,
	},
];

/** Upstream's `WB`: each family's share of the cost, largest first, then the cache hit rate. */
function shareChips(
	totals: ModelTokens,
	result: SessionUsageResult | null,
):
{
	key: string;
	label: string;
	pct: number;
}[]
{
	const chips:
	{
		key: string;
		label: string;
		pct: number;
	}[] = [];
	if (result !== null)
	{
		const byFamily = new Map<string, number>();
		let total = 0;
		for (const [model, cost] of Object.entries(result.perModel))
		{
			const family = modelFamily(model);
			byFamily.set(family, (byFamily.get(family) ?? 0) + cost.costUSD);
			total += cost.costUSD;
		}
		if (total > 0)
			for (const [family, cost] of [...byFamily.entries()].toSorted((a, b) => b[1] - a[1]))
				chips.push(
					{
						key: `family-${family}`,
						label: family,
						pct: Math.round((cost / total) * 100),
					},
				);
	}
	const cacheable = totals.input + totals.cacheRead + totals.cacheWrite;
	if (cacheable > 0)
		chips.push(
			{
				key: "cache-hit",
				label: "Cache hit",
				pct: Math.round((totals.cacheRead / cacheable) * 100),
			},
		);
	return chips;
}

/** Upstream's single-line label that clips with an ellipsis. */
const ELLIPSIS = "block min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap";

const RULE = <span aria-hidden="true" className="col-span-full border-b-[0.5px] border-alpha-3" />;

/** Upstream's `PB`: "This session" stat chips, the Breakdown grid, and the unknown-cost note. */
function SessionSection({
	usage,
	result,
	lineChanges,
	hasUnknownModelCost,
}: {
	usage: Readonly<Record<string, ModelTokens>>;
	result: SessionUsageResult | null;
	lineChanges: SessionUsageStats["lineChanges"] | null;
	/** The `cost-state` record's own flag: some model had no known price. */
	hasUnknownModelCost: boolean;
})
{
	const models: ModelRow[] = Object.entries(usage)
		.map(([model, tokens]) => (
		{
			model,
			...tokens,
			total: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
		}))
		.toSorted((a, b) => b.total - a.total);
	const totals = models.reduce<ModelTokens>(
		(sum, row) => (
		{
			input: sum.input + row.input,
			output: sum.output + row.output,
			cacheRead: sum.cacheRead + row.cacheRead,
			cacheWrite: sum.cacheWrite + row.cacheWrite,
		}),
		{
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	);
	const hasTokens = totals.input + totals.output + totals.cacheRead + totals.cacheWrite > 0;
	if (result === null && !hasTokens) return null;
	const costOf = (model: string) => result?.perModel[model]?.costUSD ?? 0;
	const unknownCost =
		hasUnknownModelCost ||
		(result !== null &&
			models.some((row) =>
			{
				const cost = result.perModel[row.model];
				return row.total > 0 && cost !== undefined && !(cost.costUSD > 0);
			}));
	const someCost = result !== null && models.some((row) => costOf(row.model) > 0);
	const webSearches =
		result === null ? 0 : Object.values(result.perModel).reduce((sum, cost) => sum + cost.webSearch, 0);
	const totalColumn = models.length >= 2 && models.length <= 3;
	const costRow = someCost && models.length > 1;
	const totalCost = models.reduce((sum, row) => sum + costOf(row.model), 0);
	const columns = models.length + (totalColumn ? 1 : 0);

	const chips: ReactNode[] = [];
	if (result !== null)
	{
		chips.push(
			<StatChip key="cost" label="Cost">
				{USD.format(result.costUSD)}
			</StatChip>,
		);
		if (result.apiMs > 0)
			chips.push(
				<StatChip key="api" label="API">
					{formatNarrowDuration(result.apiMs)}
				</StatChip>,
			);
		if (result.wallMs > 0)
			chips.push(
				<StatChip key="active" label="Active">
					{formatNarrowDuration(result.wallMs)}
				</StatChip>,
			);
		if (lineChanges !== null && (lineChanges.added > 0 || lineChanges.removed > 0))
			chips.push(
				<StatChip key="lines" label="Lines">
					<span className="text-git-added">+{lineChanges.added}</span>{" "}
					<span className="text-git-removed">
						{"−"}
						{lineChanges.removed}
					</span>
				</StatChip>,
			);
		if (webSearches > 0)
			chips.push(
				<StatChip key="web-searches" label="Web searches">
					{INTEGER.format(webSearches)}
				</StatChip>,
			);
	}
	for (const chip of shareChips(totals, result))
		chips.push(
			<StatChip key={chip.key} label={chip.label}>
				{PERCENT.format(chip.pct / 100)}
			</StatChip>,
		);
	const chipRows: ReactNode[][] = [];
	for (let index = 0; index < chips.length; index += 3) chipRows.push(chips.slice(index, index + 3));

	return (
		<div className="flex flex-col gap-[24px]">
			<div className="flex flex-col gap-1.25">
				<span className="text-footnote text-primary">This session</span>
				{chipRows.length > 0 && (
					<div className="flex flex-col">
						{chipRows.map((row, index) => (
							<div
								// The rows are positional chunks of a fixed chip order.
								// eslint-disable-next-line react/no-array-index-key
								key={index}
								className="grid grid-cols-3 max-sm:grid-cols-1 gap-x-2.5 py-0.75 text-footnote first:pt-0 border-b-[0.5px] border-alpha-3"
							>
								{row}
							</div>
						))}
					</div>
				)}
			</div>
			{hasTokens && (
				<ScrollGrid columns={columns} contentKey={models.map((row) => row.model).join()}>
					<span className="pb-0.5 text-footnote text-primary">Breakdown</span>
					{models.map((row) => (
						<span key={row.model} className="min-w-11 pb-0.5 text-end text-muted-as-secondary">
							<span className={ELLIPSIS}>{modelName(row.model)}</span>
						</span>
					))}
					{totalColumn && <span className="pb-0.5 text-end text-muted-as-secondary">Total</span>}
					{RULE}
					{BREAKDOWN_ROWS.map((breakdown) => (
						<BreakdownRow key={breakdown.key} label={breakdown.label}>
							{models.map((row) => (
								<span key={row.model} className="text-end text-muted-as-secondary">
									{formatTokensShort(breakdown.pick(row))}
								</span>
							))}
							{totalColumn && (
								<span className="text-end text-muted-as-secondary">
									{formatTokensShort(breakdown.pick(totals))}
								</span>
							)}
						</BreakdownRow>
					))}
					{costRow && (
						<BreakdownRow label="Cost">
							{models.map((row) => (
								<span key={row.model} className="text-end text-muted-as-secondary">
									{costOf(row.model) > 0 ? USD.format(costOf(row.model)) : NO_COST}
								</span>
							))}
							{totalColumn && (
								<span className="text-end text-muted-as-secondary">{USD.format(totalCost)}</span>
							)}
						</BreakdownRow>
					)}
				</ScrollGrid>
			)}
			{unknownCost && (
				<span className="text-footnote text-muted-as-secondary">
					Costs may be inaccurate due to usage of unknown models.
				</span>
			)}
		</div>
	);
}

/**
 * Upstream's sideways-scrolling table grid (cdf950184 `_wn`): a focus-ring wrapper around a `max-content` label column
 * and `columns` equal value columns. While its content overflows by more than 3px it becomes a tab stop, a group
 * labelled "Table, scrolls sideways", so keyboard users can scroll it.
 */
function ScrollGrid({columns, contentKey, children}: {columns: number; contentKey: string; children: ReactNode})
{
	const [grid, setGrid] = useState<HTMLDivElement | null>(null);
	const overflowing = useIsOverflowing(grid, contentKey, 3);
	return (
		<div className="rounded has-[>:focus-visible]:shadow-focus has-[>:focus-visible]:outline-hidden">
			<div
				ref={setGrid}
				className="grid items-center overflow-x-auto scroll-fade-x whitespace-nowrap tabular-nums focus-visible:outline-hidden gap-x-xs gap-y-0.75 text-footnote"
				style={
				{
					gridTemplateColumns: `max-content repeat(${columns}, 1fr)`,
				}}
				{...(overflowing &&
				{
					tabIndex: 0,
					role: "group",
					"aria-label": "Table, scrolls sideways",
				})}
			>
				{children}
			</div>
		</div>
	);
}

function BreakdownRow({label, children}: {label: string; children: ReactNode})
{
	return (
		<>
			<span className="text-muted-as-secondary">{label}</span>
			{children}
			{RULE}
		</>
	);
}

type AttributionCategory = "skill" | "subagent" | "plugin" | "mcp";

/** Upstream's `Ve` category order, which the rows' tie order and the filter list follow. */
const CATEGORIES = ["skill", "subagent", "plugin", "mcp"] as const satisfies readonly AttributionCategory[];

const CATEGORY_LABEL =
{
	skill: "Skill",
	subagent: "Subagent",
	plugin: "Plugin",
	mcp: "MCP",
} as const satisfies Record<AttributionCategory, string>;

/** The filter picker's plural labels. */
const CATEGORY_PLURAL =
{
	skill: "Skills",
	subagent: "Subagents",
	plugin: "Plugins",
	mcp: "MCP",
} as const satisfies Record<AttributionCategory, string>;

const MCP_TIP =
	"MCP tool results stay in context for the rest of the session. Compacting clears them, or you can turn off servers you don’t need.";

/** Each category's row tip in the session scope (`sessionTip`) and the 24h/7d scopes (`tip`). */
const TIPS =
{
	session:
	{
		mcp: MCP_TIP,
		subagent:
			"Each subagent runs its own requests. Consider a cheaper model for simple subagents, or tighten their prompts.",
		skill: "Heavy slash commands can be scoped down or run with a cheaper model.",
		plugin: "A plugin’s agents, skills, and MCP tools all count toward your limit.",
	},
	period:
	{
		mcp: MCP_TIP,
		subagent:
			"If a skill’s subagents run frequently, consider configuring them with a cheaper model or tightening their prompts.",
		skill: "Heavy skills can be scoped down or run with a cheaper model via skill frontmatter.",
		plugin: "A plugin’s agents, skills, and MCP tools all count toward your limit.",
	},
} as const satisfies Record<"session" | "period", Record<AttributionCategory, string>>;

/** Upstream's `K`: the behaviours with copy, a head (after the share) and a body (its tooltip and the Tip). */
const BEHAVIOR_COPY: ReadonlyMap<string, readonly [head: string, body: string]> = new Map([
	[
		"cache_miss",
		[
			"hit a >100k-token cache miss",
			"Uncached input costs more, and it often comes from messaging a session that sat idle. Compacting before you step away makes your next message cost less.",
		],
	],
	[
		"long_context",
		[
			"ran above 150k context",
			"Longer sessions cost more, even when cached. Compact mid-task, and start a new session when you switch tasks.",
		],
	],
	[
		"subagent_heavy",
		[
			"came from subagent-heavy sessions",
			"Each subagent runs its own requests. Be deliberate about spawning them, and consider configuring a cheaper model for simpler subagents.",
		],
	],
	[
		"high_parallel",
		[
			"ran while 4+ sessions were in parallel",
			"All sessions share one limit. If you don’t need them all at once, queueing uses it more evenly.",
		],
	],
	[
		"cron",
		[
			"came from sessions active for 8+ hours",
			"These are often background or loop sessions. Continuous usage can add up quickly so make sure it is intentional.",
		],
	],
]);

const SCOPES = ["session", "day", "week"] as const;
type Scope = (typeof SCOPES)[number];

/** Upstream's `q` scope picker options. */
const SCOPE_LABEL =
{
	session: "This session",
	day: "24h",
	week: "7d",
} as const satisfies Record<Scope, string>;

const DISCLAIMER =
{
	day: "Last 24h · approximate, overlapping measures · this machine only, excludes claude.ai",
	week: "Last 7d · approximate, overlapping measures · this machine only, excludes claude.ai",
} as const satisfies Record<Exclude<Scope, "session">, string>;

/** Upstream's `qe`/`Ye`: the smallest share that earns a tip or a behaviour row. */
const SHOWN_MIN_PCT = 10;

/** Upstream's `oh`: the Tip's actions, in button order. */
const TIP_ACTIONS = ["compact", "newSession", "mcpServers"] as const;
type TipAction = (typeof TIP_ACTIONS)[number];

/** Upstream's `ph`. */
const TIP_ACTION_LABEL =
{
	compact: "Compact this session",
	newSession: "New session",
	mcpServers: "Open MCP servers",
} as const satisfies Record<TipAction, string>;

/** Upstream's `dh`: the actions a tip or recommendation key offers. */
function tipActionsFor(key: string): readonly TipAction[]
{
	switch (key)
	{
		case "mcp_server":
			return ["mcpServers"];
		case "cache_miss":
			return ["compact"];
		case "long_context":
			return ["compact", "newSession"];
		default:
			return [];
	}
}

/** The session's handlers behind the Tip's actions (upstream's `tipActions`); a missing one hides its button. */
interface TipHandlers
{
	onCompact?: (() => void) | undefined;
	/** Why Compact this session is disabled right now, or undefined when it is enabled. */
	compactDisabledReason?: string | undefined;
	onNewSession?: (() => void) | undefined;
	onOpenMcpServers?: (() => void) | undefined;
}

/** Upstream's `fh`. */
function tipHandler(action: TipAction, handlers: TipHandlers): (() => void) | undefined
{
	const byAction =
	{
		compact: handlers.onCompact,
		newSession: handlers.onNewSession,
		mcpServers: handlers.onOpenMcpServers,
	} as const satisfies Record<TipAction, (() => void) | undefined>;
	return byAction[action];
}

/** Upstream's `mh`: a small button per action that has a handler. */
function TipActionButtons({actions, handlers}: {actions: readonly TipAction[]; handlers: TipHandlers})
{
	return actions.map((action) =>
	{
		const onClick = tipHandler(action, handlers);
		if (onClick === undefined) return null;
		const reason = action === "compact" ? handlers.compactDisabledReason : undefined;
		return (
			<DisabledReason key={action} reason={reason}>
				<button
					type="button"
					disabled={reason !== undefined}
					className={cdsButtonClass("secondary", "sm")}
					onClick={onClick}
				>
					{TIP_ACTION_LABEL[action]}
				</button>
			</DisabledReason>
		);
	});
}

/**
 * Upstream's `gm`: each recommendation's share with its title and detail, then the buttons of every action they
 * offer. The window's `fix` prompt is ready, but upstream draws its Fix button and prompt panel only when the intl
 * catalog holds 5zdm84, and the live 13,434-key catalog held none of 5zdm84/17etl4h/eftoxh on 2026-12-20, so Fix stays
 * hidden here too.
 */
function Recommendations({
	recommendations,
	handlers,
}: {
	recommendations: readonly PeriodRecommendation[];
	handlers: TipHandlers;
})
{
	const actions = TIP_ACTIONS.filter(
		(action) =>
			tipHandler(action, handlers) !== undefined &&
			recommendations.some((recommendation) => tipActionsFor(recommendation.key).includes(action)),
	);
	return (
		<div className="flex flex-col gap-md">
			<div className="flex flex-col gap-sm">
				{recommendations.map((recommendation) => (
					<div key={`${recommendation.key}:${recommendation.title}`} className="flex items-baseline gap-1">
						<span className="w-[36px] shrink-0 text-footnote text-primary tabular-nums">
							{PERCENT.format(recommendation.pct / 100)}
						</span>
						<span className="min-w-0 text-footnote text-primary break-words">
							{recommendation.title}
							{recommendation.detail !== undefined && (
								<span className="text-muted-as-secondary">
									{" · "}
									{recommendation.detail}
								</span>
							)}
						</span>
					</div>
				))}
			</div>
			{actions.length > 0 && (
				<div className="flex gap-1">
					<span className="w-[36px] shrink-0" />
					<div className="flex flex-col gap-sm min-w-0">
						<div className="flex flex-wrap items-center gap-sm">
							<TipActionButtons actions={actions} handlers={handlers} />
						</div>
					</div>
				</div>
			)}
		</div>
	);
}

interface ShareRow
{
	id: string;
	display: string;
	pct: number;
	category: AttributionCategory;
	tip: string;
}

/** The rows one scope shows, per category, in upstream's `Ve` order. */
type ScopeRows = Record<AttributionCategory, readonly AttributionRow[]>;

function sessionScopeRows(attribution: SessionUsageStats["attribution"]): ScopeRows
{
	return {
		skill: attribution.skills,
		subagent: attribution.subagents,
		plugin: [],
		mcp: attribution.mcpServers,
	};
}

function periodScopeRows(periodWindow: PeriodUsageWindow): ScopeRows
{
	return {
		skill: periodWindow.skills,
		subagent: periodWindow.agents,
		plugin: periodWindow.plugins,
		mcp: periodWindow.mcpServers,
	};
}

/** Upstream's `xV`: every category's rows merged, largest share first. */
function shareRows(scopeRows: ScopeRows, tips: Record<AttributionCategory, string>): ShareRow[]
{
	const rows: ShareRow[] = [];
	for (const category of CATEGORIES)
		for (const entry of scopeRows[category])
		{
			const display = category === "skill" ? `/${entry.name}` : entry.name;
			rows.push(
				{
					id: `${category}:${display}`,
					display,
					pct: entry.pct,
					category,
					tip: tips[category],
				},
			);
		}
	return rows.toSorted((a, b) => b.pct - a.pct);
}

/** Upstream's share row name (`Ze`): clipped on one line, wrapping on narrow screens and cards. */
const SHARE_NAME_CLASS =
	"-mb-1 block pb-1 truncate max-sm:whitespace-normal max-sm:wrap-anywhere @max-[320px]:whitespace-normal @max-[320px]:wrap-anywhere [text-align:-webkit-match-parent] supports-[text-align:match-parent]:[text-align:match-parent]";

/** Upstream's `Ze` row: name behind a tip with the category beside it (unless filtered), a small meter, and the share. */
function ShareRowView({row, tagged}: {row: ShareRow; tagged: boolean})
{
	const nameId = useId();
	const shareId = useId();
	const percent = PERCENT.format(row.pct / 100);
	const category = tagged ? CATEGORY_LABEL[row.category] : undefined;
	return (
		<div className="flex items-center gap-1.25">
			<span className="flex items-center gap-x-1 flex-1 min-w-0 max-sm:flex-wrap @max-[320px]:flex-wrap">
				<Tooltip content={row.tip} multiline className="min-w-0 text-primary">
					<button type="button" className="min-w-0 cursor-help text-start">
						<span id={nameId} dir="auto" className={SHARE_NAME_CLASS}>
							{row.display}
						</span>
						{category !== undefined && <span className="sr-only select-none">{category}</span>}
					</button>
				</Tooltip>
				{category !== undefined && (
					<span aria-hidden className="shrink-0">
						{category}
					</span>
				)}
			</span>
			<UsageMeter
				percent={row.pct}
				variant="accent"
				size="sm"
				labelledBy={`${nameId} ${shareId}`}
				valueText={percent}
				className="w-20 shrink-0"
			/>
			<span className="tabular-nums text-end min-w-11 shrink-0 whitespace-nowrap">
				<span id={shareId} className="sr-only">
					Share{" "}
				</span>
				{percent}
			</span>
		</div>
	);
}

/** Upstream's `Ze` list: the first five rows, then Show N more. */
function ShareRows({rows, tagged}: {rows: readonly ShareRow[]; tagged: boolean})
{
	const [expanded, setExpanded] = useState(false);
	const visible = expanded ? rows : rows.slice(0, VISIBLE_ROWS);
	const hidden = rows.length - visible.length;
	return (
		<div className="flex flex-col gap-xs">
			{visible.map((row) => (
				<ShareRowView key={row.id} row={row} tagged={tagged} />
			))}
			{(hidden > 0 || (expanded && rows.length > VISIBLE_ROWS)) && (
				<button
					type="button"
					aria-expanded={expanded}
					className={`${cdsButtonClass("ghost", "sm")} -ms-1.5 self-start`}
					onClick={() =>
					{
						setExpanded((open) => !open);
					}}
				>
					{expanded ? "Show less" : `Show ${hidden} more`}
				</button>
			)}
		</div>
	);
}

/** Upstream's header picker (`D`): a ghost trigger reading the current choice over a radio menu. */
function ScopePicker<Value extends string>({
	label,
	options,
	value,
	onPick,
}: {
	label: string;
	options: readonly (readonly [Value, string])[];
	value: Value;
	onPick: (value: Value) => void;
})
{
	const [open, setOpen] = useState(false);
	const current = options.find(([option]) => option === value)?.[1];
	return (
		<Menu open={open} onOpenChange={setOpen}>
			<MenuTrigger aria-label={label} className={cdsButtonClass("ghost", "sm")}>
				{current}
			</MenuTrigger>
			<MenuContent side="bottom" align="end">
				<MenuRadioGroup
					value={value}
					onValueChange={(next: Value) =>
					{
						setOpen(false);
						onPick(next);
					}}
				>
					{options.map(([option, optionLabel]) => (
						<MenuRadioItem key={option} value={option}>
							{optionLabel}
						</MenuRadioItem>
					))}
				</MenuRadioGroup>
			</MenuContent>
		</Menu>
	);
}

/** Upstream's behaviour row: the share, then its head behind the body's tooltip, or the raw key. */
function BehaviorRow({behaviorKey, pct}: {behaviorKey: string; pct: number})
{
	const copy = BEHAVIOR_COPY.get(behaviorKey);
	return (
		<div className="flex items-baseline gap-1 w-fit">
			<span className="min-w-11 shrink-0 whitespace-nowrap text-primary tabular-nums">
				{PERCENT.format(pct / 100)}
			</span>
			<span className="min-w-0">
				{copy === undefined ? (
					behaviorKey.replaceAll("_", " ")
				) : (
					<Tooltip content={copy[1]} multiline>
						<button type="button" className="cursor-help text-start">
							{copy[0]}
						</button>
					</Tooltip>
				)}
			</span>
		</div>
	);
}

/**
 * Upstream's `Ue`: what's using the limits. Without period windows it is the session scope alone under "What's
 * contributing"; with them, a header with scope (this session, 24h, 7d) and category pickers, and the 24h/7d scopes
 * add a disclaimer and the behaviours over 10%. The rows follow the filter, and a Tip names the biggest lever.
 */
function AttributionSection({
	attribution,
	period,
	handlers,
}: {
	attribution: SessionUsageStats["attribution"];
	period: PeriodUsage | undefined;
	handlers: TipHandlers;
})
{
	const sessionRows = sessionScopeRows(attribution);
	const sessionHasRows = CATEGORIES.some((category) => sessionRows[category].length > 0);
	const [pickedScope, setScope] = useState<Scope | null>(null);
	const [pickedFilter, setFilter] = useState<AttributionCategory | "all">("all");
	const scope: Scope = period === undefined ? "session" : (pickedScope ?? (sessionHasRows ? "session" : "day"));
	const periodWindow = scope === "session" ? undefined : period?.[scope];
	if (period === undefined && !sessionHasRows) return null;
	const scopeRows = periodWindow === undefined ? sessionRows : periodScopeRows(periodWindow);
	const available = CATEGORIES.filter((category) => scopeRows[category].length > 0);
	const filter = pickedFilter !== "all" && available.includes(pickedFilter) ? pickedFilter : undefined;
	const all = shareRows(scopeRows, TIPS[periodWindow === undefined ? "session" : "period"]);
	const rows = all.filter((row) => filter === undefined || row.category === filter);
	const behaviors = (periodWindow?.behaviors ?? [])
		.filter((behavior) => behavior.pct >= SHOWN_MIN_PCT)
		.toSorted((a, b) => b.pct - a.pct);
	const topRow = periodWindow === undefined ? [...rows, ...all].find((row) => row.pct >= SHOWN_MIN_PCT) : undefined;
	const tipKey =
		topRow?.category === "mcp"
			? "mcp_server"
			: (behaviors.find((behavior) => BEHAVIOR_COPY.has(behavior.key))?.key ?? "");
	const recommendations = periodWindow?.recommendations ?? [];
	const tip = recommendations.length > 0 ? undefined : (topRow?.tip ?? BEHAVIOR_COPY.get(tipKey)?.[1]);
	const tipActions = tipActionsFor(tipKey).filter((action) => tipHandler(action, handlers) !== undefined);
	let empty: string | undefined;
	if (behaviors.length + rows.length + recommendations.length === 0)
	{
		if (periodWindow === undefined)
			empty =
				"Nothing attributed in this session yet. Subagent, skill, and MCP activity shows up here as the session runs.";
		else if (periodWindow.requestCount > 0)
			empty = `Nothing over ${PERCENT.format(SHOWN_MIN_PCT / 100)} in this period. Try the other window.`;
		else empty = "No local activity in this window.";
	}
	return (
		<div className="flex flex-col gap-1.25 text-footnote text-secondary">
			{period !== undefined && (
				<div className="flex items-center justify-between gap-1.25">
					<span className="text-primary min-w-0">What’s using your usage limits?</span>
					<div className="flex items-center gap-0.75 shrink-0">
						<ScopePicker
							label="Contribution scope"
							options={SCOPES.map((option) => [option, SCOPE_LABEL[option]] as const)}
							value={scope}
							onPick={setScope}
						/>
						<ScopePicker
							label="Filter sources by category"
							options={[
								["all", "All"],
								...available.map((category) => [category, CATEGORY_PLURAL[category]] as const),
							]}
							value={filter ?? "all"}
							onPick={setFilter}
						/>
					</div>
				</div>
			)}
			<div className="flex flex-col gap-md">
				{period === undefined && <span>What’s contributing (this session)</span>}
				{periodWindow !== undefined && scope !== "session" && <span>{DISCLAIMER[scope]}</span>}
				{empty !== undefined && <span>{empty}</span>}
				{recommendations.length > 0 && (
					<Recommendations recommendations={recommendations} handlers={handlers} />
				)}
				{recommendations.length === 0 && behaviors.length > 0 && (
					<div className="flex flex-col gap-1">
						{behaviors.map((behavior) => (
							<BehaviorRow key={behavior.key} behaviorKey={behavior.key} pct={behavior.pct} />
						))}
					</div>
				)}
				{rows.length > 0 && (
					<ShareRows key={`${scope}:${filter ?? "all"}`} rows={rows} tagged={filter === undefined} />
				)}
				{tip !== undefined && (
					<div className="flex flex-col gap-sm pt-[12px]">
						<div className="flex flex-col gap-1.25">
							<span className="text-primary">Tip</span>
							<span>{tip}</span>
						</div>
						{tipActions.length > 0 && (
							<div className="flex flex-wrap gap-sm">
								<TipActionButtons actions={tipActions} handlers={handlers} />
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
}

function reportWindows(windows: readonly PlanWindow[]): UsageReportWindow[]
{
	return windows.map((plan) => (
	{
		key: plan.key,
		utilization: plan.window.usedPct,
		resetsAt: new Date(plan.window.resetsAt * 1000).toISOString(),
		expires: false,
	}));
}

export interface SessionUsageCardProps
{
	usage: UsageSummary | undefined;
	usageLoading: boolean;
	usageError: boolean;
	onRetry: () => void;
	retrying: boolean;
	stats: SessionUsageStats | undefined;
	/** This machine's 24h and 7d windows; with them the attribution section gains its scope and category pickers. */
	period?: PeriodUsage | undefined;
	onOpenMcpServers?: (() => void) | undefined;
	/** The session's `/compact` send, behind the 24h/7d Tip's and recommendations' Compact this session. */
	onCompact?: (() => void) | undefined;
	/** Why compacting is unavailable right now (a turn is running, the pane is reconnecting). */
	compactDisabledReason?: string | undefined;
	/** Starts a new session, for the long-context Tip's New session. */
	onNewSession?: (() => void) | undefined;
}

/**
 * Upstream's `/usage` card (c44e562e8 `kB`): plan limits with Copy report, this session's stats and Breakdown, and
 * what's using the limits, this session or this machine's last 24h/7d. The billing credit rows have no local meaning.
 */
export function SessionUsageCard({
	usage,
	usageLoading,
	usageError,
	onRetry,
	retrying,
	stats,
	period,
	onOpenMcpServers,
	onCompact,
	compactDisabledReason,
	onNewSession,
}: SessionUsageCardProps)
{
	const [copied, showCopied] = useTimedFlag(COPIED_MS);
	const windows = planWindows(usage);
	const sessionUsage = stats?.usage ?? {};
	const result = stats?.result ?? null;
	const showPlan = usageLoading || usageError || windows.length > 0;
	const hasModels = Object.keys(sessionUsage).length > 0;
	const nowMs = Date.now();
	const loadingWithNone = usageLoading && windows.length === 0;
	const copyReport = () =>
	{
		const report = usageReport(
			{
				generatedAt: new Date().toISOString(),
				userAgent: navigator.userAgent,
				windows: reportWindows(windows),
				planError: usageError,
				sessionUsage,
				resultStats: result,
				modelName,
				periodRequests:
					period === undefined
						? null
						:
							{
								day: period.day.requestCount,
								week: period.week.requestCount,
							},
			},
		);
		void writeClipboardText(report).then((ok) =>
		{
			if (ok) showCopied();
		});
	};
	const attribution = stats?.attribution;
	return (
		<div
			tabIndex={-1}
			role="group"
			aria-label="Usage"
			className="flex flex-col gap-[24px] p-[16px] pt-lg rounded-lg w-[360px] max-w-full card-ring forced-colors:not-focus-visible:outline-1 forced-colors:not-focus-visible:outline-solid forced-colors:not-focus-visible:outline-[CanvasText] outline-none"
		>
			{showPlan || hasModels || result !== null ? (
				<>
					{showPlan && (
						<div className="flex flex-col gap-md">
							<span className="flex items-center justify-between text-footnote text-primary pb-xs">
								Usage
								{!loadingWithNone && (
									<GhostCopyButton
										size="base"
										copied={copied}
										label="Copy report"
										onCopy={copyReport}
									/>
								)}
							</span>
							{loadingWithNone ? (
								<span className="text-footnote text-muted-as-secondary">Loading usage…</span>
							) : (
								<>
									{usageError && (
										<div className="flex items-center justify-between gap-md">
											<span className="text-footnote text-muted-as-secondary">
												Couldn’t load usage limits
											</span>
											<button
												type="button"
												aria-busy={retrying || undefined}
												disabled={retrying}
												className={cdsButtonClass("secondary", "sm")}
												onClick={onRetry}
											>
												Retry
											</button>
										</div>
									)}
									{windows.map((plan) => (
										<PlanWindowRow key={plan.key} plan={plan} nowMs={nowMs} />
									))}
								</>
							)}
						</div>
					)}
					<SessionSection
						usage={sessionUsage}
						result={result}
						lineChanges={result === null ? null : (stats?.lineChanges ?? null)}
						hasUnknownModelCost={stats?.hasUnknownModelCost ?? false}
					/>
					{attribution !== undefined && (
						<AttributionSection
							attribution={attribution}
							period={period}
							handlers={
							{
								onCompact,
								compactDisabledReason,
								onNewSession,
								onOpenMcpServers,
							}}
						/>
					)}
				</>
			) : (
				<span className="text-footnote text-muted-as-secondary">
					No usage data yet — plan usage appears once limits load, and session usage after Claude’s first
					reply
				</span>
			)}
		</div>
	);
}

/** The transcript's Usage card: plan limits from `/api/usage`, session stats from the transcript, both live. */
export function LiveSessionUsageCard({
	sessionId,
	onCompact,
	compactDisabledReason,
	onNewSession,
}:
{
	sessionId: string;
} & Pick<SessionUsageCardProps, "onCompact" | "compactDisabledReason" | "onNewSession">)
{
	const usage = useQuery(usageQueryOptions);
	const stats = useQuery(sessionUsageStatsQueryOptions(sessionId));
	const period = useQuery(usagePeriodQueryOptions);
	const revision = useContext(TranscriptRevisionContext);
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const seenRevision = useRef(revision);
	useEffect(() =>
	{
		if (seenRevision.current === revision) return;
		seenRevision.current = revision;
		void queryClient.invalidateQueries(
			{
				queryKey: sessionQueryKeys.usageStats(sessionId),
			},
		);
	}, [revision, queryClient, sessionId]);
	return (
		<SessionUsageCard
			usage={usage.data}
			usageLoading={usage.isPending}
			usageError={usage.isError}
			retrying={usage.isError && usage.isFetching}
			onRetry={() => void usage.refetch()}
			stats={stats.data}
			period={period.data}
			onCompact={onCompact}
			compactDisabledReason={compactDisabledReason}
			onNewSession={onNewSession}
			onOpenMcpServers={() =>
				void navigate(
					{
						to: "/customize/connectors",
					},
				)
			}
		/>
	);
}
