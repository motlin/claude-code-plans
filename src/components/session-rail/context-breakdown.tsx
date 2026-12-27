import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {ChevronRight} from "lucide-react";
import
{
	Component,
	createRef,
	useImperativeHandle,
	useRef,
	useState,
	type ReactNode,
	type Ref,
	type RefObject,
} from "react";
import {flushSync} from "react-dom";

import {formatTokenCount} from "../../lib/composer-state";
import
{
	buildContextLegend,
	type ContextBreakdown,
	type ContextLegend,
	type ContextLegendRow,
} from "../../lib/context-breakdown";
import type {McpServerSummary} from "../../lib/api/customize";
import {fileRefStatusQueryOptions} from "../../lib/api/file-refs";
import {toConnectorSlug} from "../../lib/customize/mcp-tool-permissions";
import type {StaleEngine} from "../../lib/stale-engine";
import {BlockedFileRef} from "../blocked-file-ref";
import {homeRelative, relativeToCwd} from "../files/mention-path";
import {StackedMeter, StackedMeterGroup, StackedMeterSwatch} from "../ui/stacked-meter";
import {Icon} from "../ui/icon";
import {Tooltip} from "../ui/tooltip";
import {BLOCKED_ROW_WRAPPER_CLASS} from "../user-code-classes";

/* Upstream's rail Context breakdown (`I` with layout "rail"): a stacked meter, legend rows, deferred rows and expanders. */

const ROW_CLASS = "flex min-h-6 w-full min-w-0 items-center gap-2 px-1 text-[12px]/[15px]";
/** With a host (always, in the rail) upstream's expander rows are 24px (`K`) rather than `min-h-5`. */
const EXPANDER_ROW_CLASS = ROW_CLASS;
const LEAD_CLASS = "flex w-3 shrink-0 items-center justify-center";
const PCT_CLASS = "min-w-11 shrink-0 text-end tabular-nums whitespace-nowrap";
const ACTION_NAME_CLASS =
	"underline decoration-dotted underline-offset-2 group-hover/press:decoration-solid group-focus-visible/press:decoration-solid";
const ACTION_TOKENS_CLASS =
	"group-hover/press:text-secondary group-focus-visible/press:text-secondary group-active/press:text-secondary";
const ACTION_ROW_CLASS = `group/press relative text-start ${ROW_CLASS} rounded focus-visible:outline-hidden focus-visible:shadow-focus hover:bg-fill-ghost-hover active:bg-alpha-2`;
const TOGGLE_CLASS =
	"flex min-h-6 w-full min-w-0 items-center gap-2 rounded px-1 text-start text-[12px]/[15px] hover:bg-alpha-2 focus-visible:outline-hidden focus-visible:shadow-focus";
/** Upstream scrolls an expander's list once it passes 12 rows. */
const EXPANDER_SCROLL_AFTER = 12;
/** Upstream's `Z.rail.pressScroll`: the 2px pad keeps the rows' focus rings inside the scroller. */
const EXPANDER_SCROLL_CLASS = "-mx-0.5 max-h-73 scroll-py-0.5 overflow-y-auto overscroll-contain p-0.5";
const OVERFLOW_NAME_CLASS = "block min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap flex-1";

const PERCENT = new Intl.NumberFormat(
	"en-US",
	{
		style: "percent",
		minimumFractionDigits: 1,
		maximumFractionDigits: 1,
	},
);
const COUNT = new Intl.NumberFormat("en-US");

/** Whether a name's text is clipped, the only case its full-name tooltip opens (upstream's OverflowTooltip). */
function nameOverflows(anchor: HTMLElement): boolean
{
	const name = anchor.querySelector("[data-rail-context-row-name]");
	return name !== null && name.scrollWidth > name.clientWidth;
}

function Swatch({color}: {color: string})
{
	return (
		<span
			aria-hidden
			data-rail-context-swatch=""
			className="shrink-0 forced-color-adjust-none"
			style={
			{
				width: 10,
				height: 10,
				borderRadius: 2,
				background: color,
				display: "inline-block",
			}}
		/>
	);
}

/** Collapsed content mounts on first open, then stays mounted and hidden (upstream's `F`). */
function Collapse({expanded, className, children}: {expanded: boolean; className?: string; children: ReactNode})
{
	const [mounted, setMounted] = useState(expanded);
	if (expanded && !mounted) setMounted(true);
	if (!mounted) return null;
	return (
		<div className={expanded ? (className ?? "") : ""} hidden={!expanded}>
			{children}
		</div>
	);
}

/**
 * Keeps focus inside the rows when a re-render removes the focused row (upstream's `re`): refocus the same node
 * when it survived, else the fallback (an expander's toggle).
 */
class FocusKeeper extends Component<
{
	className: string;
	fallback?: RefObject<HTMLElement | null>;
	children: ReactNode;
}>
{
	rows = createRef<HTMLDivElement>();

	override getSnapshotBeforeUpdate(): HTMLElement | null
	{
		const rows = this.rows.current;
		const active = rows?.ownerDocument.activeElement ?? null;
		if (!rows || !(active instanceof HTMLElement) || !rows.contains(active)) return null;
		return active;
	}

	override componentDidUpdate(_props: unknown, _state: unknown, focused: HTMLElement | null): void
	{
		const rows = this.rows.current;
		if (!rows || focused === null) return;
		const active = rows.ownerDocument.activeElement;
		if (active !== null && active !== rows.ownerDocument.body) return;
		if (focused.isConnected)
			focused.focus(
				{
					preventScroll: true,
				},
			);
		else
			this.props.fallback?.current?.focus(
				{
					preventScroll: false,
				},
			);
	}

	override render()
	{
		return (
			<div ref={this.rows} className={this.props.className}>
				{this.props.children}
			</div>
		);
	}
}

type ExpanderKey = "mcp" | "memory" | "agents";

interface ExpanderHandle
{
	reveal: () => void;
}

interface ExpanderRow
{
	/** Distinguishes rows that share a name (upstream keys by `id ?? name`). */
	id: string;
	name: string;
	tokens: number;
	/** A memory file's row: the file's absolute path, and whether the row can open it. */
	memoryFile?:
	{
		path: string;
		opens: boolean;
	};
	/** The connector page an MCP tool row opens (upstream's `mcpToolActionOf`). */
	connectorId?: string;
}

/** A clipped name with a tooltip for the full one, which opens when the name is a shortened form or doesn't fit. */
function ClippedName({name, fullName = name}: {name: string; fullName?: string})
{
	return (
		<Tooltip
			portal
			content={fullName}
			side="right"
			openWhen={name === fullName ? nameOverflows : undefined}
			className="min-w-0 flex-1"
		>
			<span data-rail-context-row-name="" className={OVERFLOW_NAME_CLASS}>
				{name}
			</span>
		</Tooltip>
	);
}

function RowName({name, className = ""}: {name: string; className?: string})
{
	return (
		<span className={`flex min-w-0 flex-1 text-secondary${className}`}>
			<ClippedName name={name} />
		</span>
	);
}

type OpenFile = (path: string) => void;

/** A memory file's name, which opens the file when it can. */
function MemoryFileName({
	name,
	file: {path, opens},
	onOpenFile,
}: {
	name: string;
	file: NonNullable<ExpanderRow["memoryFile"]>;
	onOpenFile: OpenFile | null;
})
{
	if (!opens || onOpenFile === null)
	{
		return (
			<span className="flex flex-1 min-w-0 text-muted-as-secondary">
				<ClippedName name={name} fullName={path} />
			</span>
		);
	}
	return <MemoryFileOpener name={name} path={path} onOpenFile={onOpenFile} />;
}

/**
 * A memory file's opener (upstream's `n.onOpen` span in `de`), or its name in the blocked wrapper once the server
 * places the file outside the folders it serves.
 */
function MemoryFileOpener({name, path, onOpenFile}: {name: string; path: string; onOpenFile: OpenFile})
{
	const {data: status} = useQuery(fileRefStatusQueryOptions(path));
	if (status === "outside")
	{
		return (
			<span className="flex flex-1 min-w-0 text-muted-as-secondary">
				<BlockedFileRef
					path={path}
					block="outside_roots"
					wholePath={name !== path}
					className={BLOCKED_ROW_WRAPPER_CLASS}
				>
					<span data-rail-context-row-name="" className={OVERFLOW_NAME_CLASS}>
						{name}
					</span>
				</BlockedFileRef>
			</span>
		);
	}
	return (
		<span
			role="button"
			tabIndex={0}
			className="flex flex-1 min-w-0 text-start text-muted-as-secondary hover:text-primary hover:underline underline-offset-[3px] outline-none focus-visible:shadow-focus rounded"
			onClick={() =>
			{
				onOpenFile(path);
			}}
			onKeyDown={(event) =>
			{
				if (event.key !== "Enter" && event.key !== " ") return;
				event.preventDefault();
				onOpenFile(path);
			}}
		>
			<ClippedName name={name} fullName={path} />
		</span>
	);
}

function ExpanderRowView({row, onOpenFile}: {row: ExpanderRow; onOpenFile: OpenFile | null})
{
	if (row.connectorId !== undefined)
	{
		return (
			<Tooltip content="Manage connector" className="flex w-full min-w-0">
				<Link
					to="/customize/connectors/id/$serverId"
					params={
					{
						serverId: toConnectorSlug(row.connectorId),
					}}
					className={`group/press relative text-start ${EXPANDER_ROW_CLASS} rounded focus-visible:outline-hidden focus-visible:shadow-focus hover:bg-fill-ghost-hover active:bg-alpha-2`}
				>
					<span aria-hidden className="w-3 shrink-0" />
					<RowName name={row.name} className={` ${ACTION_NAME_CLASS} ${ACTION_TOKENS_CLASS}`} />
					<span className={`shrink-0 tabular-nums text-secondary ${ACTION_TOKENS_CLASS}`}>
						{formatTokenCount(row.tokens)}
					</span>
					<span aria-hidden className="w-11 shrink-0" />
					<span className="sr-only">Manage connector</span>
				</Link>
			</Tooltip>
		);
	}
	return (
		<div className={EXPANDER_ROW_CLASS}>
			<span aria-hidden className="w-3 shrink-0" />
			{row.memoryFile === undefined ? (
				<RowName name={row.name} />
			) : (
				<MemoryFileName name={row.name} file={row.memoryFile} onOpenFile={onOpenFile} />
			)}
			<span className="shrink-0 tabular-nums text-secondary">{formatTokenCount(row.tokens)}</span>
			<span aria-hidden className="w-11 shrink-0" />
		</div>
	);
}

/** Upstream's rail expander (`ie`): a toggle with the row count, then the rows, scrolling past 12. */
function Expander({
	label,
	rows,
	onOpenFile,
	ref,
}: {
	label: string;
	rows: readonly ExpanderRow[];
	onOpenFile: OpenFile | null;
	ref?: Ref<ExpanderHandle>;
})
{
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const toggle = useRef<HTMLButtonElement>(null);
	useImperativeHandle(ref, () => (
	{
		reveal: () =>
		{
			flushSync(() =>
			{
				setOpen(true);
			});
			root.current?.scrollIntoView(
				{
					block: "nearest",
				},
			);
			toggle.current?.focus(
				{
					preventScroll: true,
				},
			);
		},
	}));
	return (
		<div ref={root} className="flex flex-col">
			<button
				ref={toggle}
				type="button"
				className={TOGGLE_CLASS}
				aria-expanded={open}
				onClick={() =>
				{
					setOpen((value) => !value);
				}}
				onKeyDown={(event) =>
				{
					if (event.key === "Enter" && event.repeat) event.preventDefault();
				}}
			>
				<span className={LEAD_CLASS}>
					<ChevronRight
						aria-hidden
						className={`size-3 text-secondary transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
					/>
				</span>
				<span className="min-w-0 flex-1 truncate text-secondary">{label}</span>
				<span className={`${PCT_CLASS} text-secondary`}>{COUNT.format(rows.length)}</span>
			</button>
			<Collapse expanded={open} className="flow-root">
				<FocusKeeper
					fallback={toggle}
					className={`flex flex-col${rows.length > EXPANDER_SCROLL_AFTER ? ` ${EXPANDER_SCROLL_CLASS}` : ""}`}
				>
					{rows.map((row) => (
						<ExpanderRowView key={row.id} row={row} onOpenFile={onOpenFile} />
					))}
				</FocusKeeper>
			</Collapse>
		</div>
	);
}

/**
 * A memory file's row, named relative to the session's folder, else to home (upstream's `ft` with `relative`). It
 * opens unless it's an organization's managed file or anything but an absolute or `~/` markdown path (upstream's `p5`).
 */
function memoryFileRow(
	file: ContextBreakdown["memoryFiles"][number],
	homeRoot: string,
	cwd: string | null,
): ExpanderRow
{
	const path = file.path.startsWith("~/") ? `${homeRoot}${file.path.slice(1)}` : file.path;
	return {
		id: file.path,
		name: relativeToCwd(path, cwd ?? undefined) ?? homeRelative(path, homeRoot),
		tokens: file.tokens,
		memoryFile:
		{
			path,
			opens: file.type !== "Managed" && /^\/.*\.(?:md|markdown)$/i.test(path),
		},
	};
}

/** A tool's short name: the last non-empty `__` segment, leading underscores stripped (upstream's `Cs`). */
function mcpToolShortName(name: string): string
{
	const segment = name.split("__").findLast((part) => part.length > 0) ?? name;
	return segment.replace(/^_+/, "");
}

/**
 * `mcp__github__get_me` from server `github` → `github · get_me`. A server the session can't manage reads with its
 * underscores as spaces (upstream's `ya`): `claude_ai_Claude_Docs` → `claude ai Claude Docs`.
 */
function mcpToolName(tool: ContextBreakdown["mcpTools"][number], server: McpServerSummary | undefined): string
{
	return `${server?.name ?? tool.serverName.replace(/_+/g, " ")} · ${mcpToolShortName(tool.name)}`;
}

/** Upstream's row id `F(t)`: `mcp__server__name` unless the name is already prefixed. */
function mcpToolId(tool: ContextBreakdown["mcpTools"][number]): string
{
	return tool.name.startsWith("mcp__") ? tool.name : `mcp__${tool.serverName}__${tool.name}`;
}

/** Ids made unique by suffixing repeats, so rows that share one keep distinct keys. */
function uniqueIds<
	T extends
	{
		id: string;
	},
>(rows: readonly T[]): T[]
{
	const seen = new Map<string, number>();
	return rows.map((row) =>
	{
		const n = seen.get(row.id) ?? 0;
		seen.set(row.id, n + 1);
		return n === 0
			? row
			:
				{
					...row,
					id: `${row.id}#${n}`,
				};
	});
}

function expanders(
	b: ContextBreakdown,
	homeRoot: string,
	cwd: string | null,
	mcpServers: readonly McpServerSummary[],
):
{
	key: ExpanderKey;
	label: string;
	rows: ExpanderRow[];
}[]
{
	return [
		...(b.mcpTools.length > 0
			? [
					{
						key: "mcp" as const,
						label: "MCP tools",
						rows: uniqueIds(
							b.mcpTools.map((t) =>
							{
								const server = mcpServers.find((candidate) => candidate.name === t.serverName);
								return {
									id: mcpToolId(t),
									name: mcpToolName(t, server),
									tokens: t.tokens,
									...(server === undefined
										? {}
										:
											{
												connectorId: server.id,
											}),
								};
							}),
						),
					},
				]
			: []),
		...(b.memoryFiles.length > 0
			? [
					{
						key: "memory" as const,
						label: "Memory files",
						rows: uniqueIds(b.memoryFiles.map((file) => memoryFileRow(file, homeRoot, cwd))),
					},
				]
			: []),
		...(b.agents.length > 0
			? [
					{
						key: "agents" as const,
						label: "Custom agents",
						rows: uniqueIds(
							b.agents.map((a) => (
							{
								id: a.agentType,
								name: a.agentType,
								tokens: a.tokens,
							})),
						),
					},
				]
			: []),
	];
}

type RowAction =
	|
	  {
			hint: string;
			to: "/customize/skills" | "/customize/connectors";
	  }
	|
	  {
			hint: string;
			reveals: ExpanderKey;
	  }
	|
	  {
			hint: string;
			onPress: () => void;
	  };

/** The local analogue of upstream's `host.actionOf(category)`. */
function actionOf(
	row: ContextLegendRow,
	available: ReadonlySet<ExpanderKey>,
	openMemory: (() => void) | null,
): RowAction | null
{
	if (row.kind === "deferred") return null;
	if (row.name === "Skills")
		return {
			hint: "Manage skills",
			to: "/customize/skills",
		};
	if (row.name === "MCP tools" || row.name === "MCP server instructions")
	{
		return {
			hint: "Manage connectors",
			to: "/customize/connectors",
		};
	}
	// Upstream's `ie` ignores the expander when the row opens the Memory dialog, so it acts even with no files listed.
	if (row.name === "Memory files" && openMemory !== null)
		return {
			hint: "Edit memory files",
			onPress: openMemory,
		};
	if (row.name === "Memory files" && available.has("memory"))
		return {
			hint: "View memory files",
			reveals: "memory",
		};
	if (row.name === "Custom agents" && available.has("agents"))
		return {
			hint: "View custom agents",
			reveals: "agents",
		};
	return null;
}

/** Upstream's legend row (`ne`): swatch, name, compact tokens and percent of the window. */
function LegendRow({
	row,
	rawMaxTokens,
	action,
	onReveal,
}: {
	row: ContextLegendRow;
	rawMaxTokens: number;
	action: RowAction | null;
	onReveal: (key: ExpanderKey) => void;
})
{
	const deferred = row.kind === "deferred";
	const cells = (
		<>
			<span className={LEAD_CLASS}>
				{row.meterSeries === null ? (
					<Swatch color={row.color ?? ""} />
				) : (
					<StackedMeterSwatch series={row.meterSeries} data-rail-context-swatch="" />
				)}
			</span>
			<span className={`min-w-0 flex-1 truncate text-secondary${action ? ` ${ACTION_NAME_CLASS}` : ""}`}>
				{row.name}
			</span>
			<span className={`shrink-0 tabular-nums text-secondary${action ? ` ${ACTION_TOKENS_CLASS}` : ""}`}>
				{formatTokenCount(row.tokens)}
			</span>
			<span className={`${PCT_CLASS} ${deferred ? "text-secondary" : "text-primary"}`}>
				{deferred || rawMaxTokens <= 0 ? "—" : PERCENT.format(row.tokens / rawMaxTokens)}
			</span>
		</>
	);
	if (action === null)
	{
		return (
			<div data-rail-context-row="" className={ROW_CLASS}>
				{cells}
			</div>
		);
	}
	const hint = <span className="sr-only">{action.hint}</span>;
	return (
		<Tooltip content={action.hint} side="top" className="flex w-full min-w-0">
			{"to" in action ? (
				<Link data-rail-context-row="" to={action.to} className={ACTION_ROW_CLASS}>
					{cells}
					{hint}
				</Link>
			) : (
				<button
					type="button"
					data-rail-context-row=""
					className={ACTION_ROW_CLASS}
					onClick={() =>
					{
						if ("onPress" in action) action.onPress();
						else onReveal(action.reveals);
					}}
				>
					{cells}
					{hint}
				</button>
			)}
		</Tooltip>
	);
}

/** Rows that share a name keep distinct keys (upstream's `L`). */
function keyed(rows: readonly ContextLegendRow[]):
{
	key: string;
	row: ContextLegendRow;
}[]
{
	const seen = new Map<string, number>();
	return rows.map((row) =>
	{
		const n = seen.get(row.name) ?? 0;
		seen.set(row.name, n + 1);
		return {
			key: `${row.name}#${n}`,
			row,
		};
	});
}

/** Upstream's `vr` label without a desktop updater (`J8Wukb`); also the rail rollup's warning. */
export const STALE_ENGINE_LIMITED_LABEL = "Limited until Claude Code updates";

/**
 * Upstream's stale-engine notice `_r` in the Context section's wrapper (c2d611398 `X`): the enforced warning row `vr`,
 * or the web sentence (`VXumwR`) when the engine only misreports the window. Local has no desktop updater, so neither
 * "Smaller context window" with its Update button nor the desktop "Restart the app" sentence applies.
 */
export function StaleEngineNotice({staleEngine, inset}: {staleEngine: StaleEngine; inset: "px-xs" | "px-lg"})
{
	return (
		<div data-rail-context-stale="" className={`${inset} py-xs text-footnote text-secondary`}>
			{staleEngine.enforced ? (
				<div className="flex items-center gap-sm">
					<Icon name="Warning" size="xs" className="shrink-0 text-fill-warning" />
					<span data-rail-context-notice="" className="min-w-0 flex-1">
						{STALE_ENGINE_LIMITED_LABEL}
					</span>
				</div>
			) : (
				"The context limit shown is this session\u2019s actual limit. The engine running this session is out of date and misreports this model\u2019s context window. Update Claude Code where this session runs to fix it."
			)}
		</div>
	);
}

/** Upstream's headline block (c2d611398 `X`): the headline over its meter. */
export const CONTEXT_HEADLINE_BLOCK_CLASS = "flex flex-col gap-1 px-xs pt-1 pb-1.5";

/**
 * Upstream's Context headline `re` (c2d611398): "N% used" over the token summary, or the summary alone in
 * `text-primary` when the percent is unknown (`contextPct === null`).
 */
export function ContextHeadline({pct, summary}: {pct: number | null; summary: string})
{
	if (pct === null)
	{
		return (
			<span data-rail-context-summary="" className="min-w-0 truncate text-primary tabular-nums">
				{summary}
			</span>
		);
	}
	return (
		<div className="flex min-w-0 items-baseline justify-between gap-sm text-body">
			<span data-rail-context-used="" className="shrink-0 text-primary tabular-nums">
				{pct}% used
			</span>
			<span
				data-rail-context-summary=""
				data-rail-context-pct={pct}
				className="min-w-0 truncate text-footnote text-muted-as-secondary tabular-nums"
			>
				{summary}
			</span>
		</div>
	);
}

/** The rail Context card's breakdown body: headline and stacked meter, then legend, deferred rows and expanders. */
export function ContextBreakdownBody({
	breakdown,
	liveTokens,
	homeRoot,
	cwd,
	mcpServers,
	openMemory = null,
	onOpenFile,
}: {
	breakdown: ContextBreakdown;
	liveTokens: number | null;
	homeRoot: string;
	/** The session's folder, which the memory files inside it are named relative to. */
	cwd: string | null;
	/** The connectors the session can manage; their MCP tool rows link to the connector page. */
	mcpServers: readonly McpServerSummary[];
	/** Opens the session's Memory dialog from the Memory files row; null reveals the listed files instead. */
	openMemory?: (() => void) | null;
	/** Opens a listed memory file; null, without a pane host, leaves the names plain. */
	onOpenFile: OpenFile | null;
})
{
	const {legend, meterCategories, meterValues, barTotal, usedTokens, usedPct} = buildContextLegend(
		breakdown,
		liveTokens,
	);
	const expanderRefs =
	{
		memory: useRef<ExpanderHandle>(null),
		agents: useRef<ExpanderHandle>(null),
	};
	const lists = expanders(breakdown, homeRoot, cwd, mcpServers);
	const available = new Set(lists.map((list) => list.key));
	const reveal = (key: ExpanderKey) =>
	{
		if (key !== "mcp") expanderRefs[key].current?.reveal();
	};
	const rounded = Math.min(100, Math.round(usedPct));
	const renderRows = (rows: readonly ContextLegendRow[]) =>
		keyed(rows).map(({key, row}) => (
			<LegendRow
				key={key}
				row={row}
				rawMaxTokens={breakdown.rawMaxTokens}
				action={actionOf(row, available, openMemory)}
				onReveal={reveal}
			/>
		));
	const plain = legend.filter((row) => row.kind !== "deferred");
	const deferred = legend.filter((row) => row.kind === "deferred");
	return (
		<StackedMeterGroup categories={meterCategories} size="sm" formatValue={formatTokenCount}>
			<div className="flex flex-col">
				<div className={CONTEXT_HEADLINE_BLOCK_CLASS}>
					<ContextHeadline
						pct={rounded}
						summary={`${formatTokenCount(usedTokens)} / ${formatTokenCount(breakdown.rawMaxTokens)}`}
					/>
					<StackedMeter
						className="shrink-0"
						values={meterValues}
						total={barTotal}
						readout
						label="Context window"
					/>
				</div>
				<div className="flow-root">
					<div className="flex flex-col gap-1.5 pb-1.5">
						{plain.length > 0 && <FocusKeeper className="flex flex-col">{renderRows(plain)}</FocusKeeper>}
						{deferred.length > 0 && <div className="flex flex-col">{renderRows(deferred)}</div>}
						{lists.length > 0 && (
							<div className="flex flex-col">
								{lists.map((list) => (
									<Expander
										key={list.key}
										{...(list.key === "mcp"
											? {}
											:
												{
													ref: expanderRefs[list.key],
												})}
										label={list.label}
										rows={list.rows}
										onOpenFile={onOpenFile}
									/>
								))}
							</div>
						)}
					</div>
				</div>
			</div>
		</StackedMeterGroup>
	);
}

/** Upstream's `Z.popover`: the ring popover's deferred groups (MCP tools, Memory files, Custom agents). */
const POPOVER_GROUP =
{
	root: "flex flex-col gap-0.5 mt-sm",
	toggle: "flex items-center gap-1 text-footnote text-start",
	leadSlot: "size-[10px] shrink-0 flex items-center justify-center",
	caret: "text-secondary transition-transform duration-fast motion-reduce:transition-none",
	label: "text-secondary flex-1",
	count: "text-secondary shrink-0 tabular-nums w-[44px] text-end",
	list: "flex flex-col gap-0.5",
	scroll: "-mx-0.5 max-h-43 scroll-py-0.5 overflow-y-auto overscroll-contain p-0.5",
	row: "flex items-center gap-1 text-footnote",
	rowLead: "size-[10px] shrink-0",
	rowTrail: "w-[44px] shrink-0",
};

/** Upstream's popover expander (`se` without `rail`): caret, label, total tokens and count, then the rows. */
function PopoverGroup({
	label,
	rows,
	onOpenFile,
}: {
	label: string;
	rows: readonly ExpanderRow[];
	onOpenFile: OpenFile | null;
})
{
	const [open, setOpen] = useState(false);
	const total = rows.reduce((sum, row) => sum + row.tokens, 0);
	return (
		<div className={POPOVER_GROUP.root}>
			<button
				type="button"
				className={POPOVER_GROUP.toggle}
				aria-expanded={open}
				onClick={() =>
				{
					setOpen((value) => !value);
				}}
				onKeyDown={(event) =>
				{
					if (event.key === "Enter" && event.repeat) event.preventDefault();
				}}
			>
				<span className={POPOVER_GROUP.leadSlot}>
					<Icon name="CaretRight" size="xs" rotate={open ? 90 : 0} className={POPOVER_GROUP.caret} />
				</span>
				<span className={POPOVER_GROUP.label}>{label}</span>
				<span className="text-secondary shrink-0 tabular-nums">{formatTokenCount(total)}</span>
				<span className={POPOVER_GROUP.count}>{rows.length}</span>
			</button>
			<Collapse expanded={open}>
				<div
					className={`${POPOVER_GROUP.list} ${rows.length > EXPANDER_SCROLL_AFTER ? POPOVER_GROUP.scroll : ""}`}
				>
					{rows.map((row) => (
						<div key={row.id} className={POPOVER_GROUP.row}>
							<span aria-hidden className={POPOVER_GROUP.rowLead} />
							{row.memoryFile === undefined ? (
								<RowName name={row.name} />
							) : (
								<MemoryFileName name={row.name} file={row.memoryFile} onOpenFile={onOpenFile} />
							)}
							<span className="text-secondary shrink-0 tabular-nums">{formatTokenCount(row.tokens)}</span>
							<span aria-hidden className={POPOVER_GROUP.rowTrail} />
						</div>
					))}
				</div>
			</Collapse>
		</div>
	);
}

/** Upstream's popover legend swatch (`ne`): the meter series swatch, or a 10px inline block for rows off the meter. */
function CardSwatch({row}: {row: ContextLegendRow})
{
	if (row.meterSeries !== null) return <StackedMeterSwatch series={row.meterSeries} />;
	return (
		<span
			aria-hidden
			className="shrink-0"
			style={
			{
				width: 10,
				height: 10,
				borderRadius: 2,
				background: row.color ?? undefined,
				display: "inline-block",
			}}
		/>
	);
}

interface ContextCardProps
{
	breakdown: ContextBreakdown;
	homeRoot: string;
	/** The session's folder, which the memory files inside it are named relative to. */
	cwd: string | null;
	mcpServers: readonly McpServerSummary[];
	/** Opens a listed memory file; null, without a pane host, leaves the names plain. */
	onOpenFile: OpenFile | null;
}

/** The card layout's meter with its readout, then, once expanded, the legend rows and the popover-style groups. */
function ContextCardMeter({
	breakdown,
	contextLegend: {legend, meterCategories, meterValues, barTotal},
	size,
	expanded,
	homeRoot,
	cwd,
	mcpServers,
	onOpenFile,
}: ContextCardProps &
{
	contextLegend: ContextLegend;
	size: "sm" | "md";
	expanded: boolean;
})
{
	const lists = expanders(breakdown, homeRoot, cwd, mcpServers);
	return (
		<StackedMeterGroup categories={meterCategories} size={size} formatValue={formatTokenCount}>
			<StackedMeter className="shrink-0" values={meterValues} total={barTotal} readout label="Context window" />
			<Collapse expanded={expanded}>
				<div className="flex flex-col">
					{keyed(legend).map(({key, row}, index) => (
						<div
							key={key}
							data-context-card-row=""
							className={`flex items-center gap-1 text-footnote ${index > 0 ? "mt-pad-xs" : ""}`}
						>
							<CardSwatch row={row} />
							<span className="text-primary flex-1 truncate">{row.name}</span>
							<span className="text-secondary shrink-0 tabular-nums">{formatTokenCount(row.tokens)}</span>
							<span className="text-primary shrink-0 tabular-nums min-w-[44px] text-end whitespace-nowrap">
								{row.kind === "deferred" || breakdown.rawMaxTokens <= 0
									? "—"
									: `${((row.tokens / breakdown.rawMaxTokens) * 100).toFixed(1)}%`}
							</span>
						</div>
					))}
					{lists.map((list) => (
						<PopoverGroup key={list.key} label={list.label} rows={list.rows} onOpenFile={onOpenFile} />
					))}
				</div>
			</Collapse>
		</StackedMeterGroup>
	);
}

/**
 * The usage ring popover's breakdown (upstream ce96f5751 `V` with `layout: "card"` and `compact`). The section's own
 * toggle carries the summary and the open state, so there is no headline or inner toggle.
 */
export function ContextBreakdownCard({
	liveTokens,
	expanded,
	...card
}: ContextCardProps &
{
	liveTokens: number | null;
	expanded: boolean;
})
{
	return (
		<div className="flex flex-col gap-xs">
			<ContextCardMeter
				{...card}
				contextLegend={buildContextLegend(card.breakdown, liveTokens)}
				size="sm"
				expanded={expanded}
			/>
		</div>
	);
}

/**
 * A `/context` result in the transcript (upstream c7b80eb8e `v`: the same card without `compact`): bordered, with a
 * header that names the window's use and toggles the legend. It starts closed and keeps its own state.
 */
export function ContextWindowCard(card: ContextCardProps)
{
	const [open, setOpen] = useState(false);
	const contextLegend = buildContextLegend(card.breakdown, null);
	const pct = Math.min(100, Math.round(contextLegend.usedPct));
	return (
		<div
			data-context-card=""
			className="flex flex-col gap-xs p-[12px] rounded-lg shadow-[0_0_0_1px_var(--color-border)] max-w-[520px]"
		>
			<button
				type="button"
				aria-expanded={open}
				onClick={() =>
				{
					setOpen((value) => !value);
				}}
				className="flex items-center gap-xs min-w-0 text-start outline-none focus-visible:shadow-focus rounded"
			>
				<Icon name="ProgressQuarter" size="sm" className="text-secondary shrink-0" />
				<span className="text-body text-primary shrink-0">Context window</span>
				<span className="text-footnote text-muted-as-secondary tabular-nums truncate flex-1 text-end">
					{`${formatTokenCount(contextLegend.usedTokens)} / ${formatTokenCount(card.breakdown.rawMaxTokens)} (${pct}%)`}
				</span>
				<Icon
					name="CaretRight"
					customSize={14}
					rotate={open ? 90 : 0}
					className="text-secondary transition-transform duration-fast motion-reduce:transition-none"
				/>
			</button>
			<ContextCardMeter {...card} contextLegend={contextLegend} size="md" expanded={open} />
		</div>
	);
}
