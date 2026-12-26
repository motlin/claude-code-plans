import {useQueries, useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {type Ref, useCallback, useEffect, useMemo, useRef, useState} from "react";
import
{
	AppWindow,
	Bot,
	Clock,
	Cpu,
	Gauge,
	GitBranch,
	Laptop,
	ListChecks,
	Plug,
	Server,
	SquareTerminal,
	Workflow,
	type LucideIcon,
} from "lucide-react";

import type {SessionArtifact} from "../../lib/api/artifacts";
import {customizeMcpServersQueryOptions, type McpServerSummary, sessionConnectors} from "../../lib/api/customize";
import type {HerdrPaneIndexData} from "../../lib/api/herdr";
import {sessionDiffQueryOptions, sessionDiffScopesQueryOptions} from "../../lib/api/session-diff";
import
{
	sessionDevServersQueryOptions,
	sessionMcpStatusQueryOptions,
	sessionOpenInQueryOptions,
	type SessionDetailData,
} from "../../lib/api/sessions";
import type {BackgroundTask, BackgroundTaskGroups} from "../../lib/background-tasks";
import {writeClipboardText} from "../../lib/clipboard";
import {toConnectorSlug} from "../../lib/customize/mcp-tool-permissions";
import {autoCompactHint, type CompactActionState} from "../../lib/compact-action";
import {buildContextLegend, contextRefreshHint, type ContextBreakdown} from "../../lib/context-breakdown";
import {formatContextSummary, formatTokenCount, formatUpdatedAgo, type ComposerUsage} from "../../lib/composer-state";
import {changesTileId} from "../../lib/pane-layout";
import {prGlyph, type PrStatus} from "../../lib/pr-status";
import {resolveStaleEngine} from "../../lib/stale-engine";
import {requestFileOpen} from "../../lib/file-open-requests";
import {gitHubBranchUrl} from "../../lib/git-branch";
import {formatCount} from "../../lib/pluralize";
import {useConnectorsRoom, useRememberedConnectors} from "../../lib/rail-no-connectors";
import {useFirstWindow, useHoldNonzero} from "../../lib/use-hold-nonzero";
import
{
	type ConnectorRow,
	type ConnectorState,
	connectorCounts,
	connectorRows,
	connectorsSummary,
} from "../../lib/session-rail-connectors";
import
{
	PR_ENTRIES_RECORD_DEBOUNCE_MS,
	PR_ENTRIES_RESERVE_MAX_MS,
	railPrEntriesSplit,
	readRailPrEntriesHeight,
	recordRailPrEntriesHeight,
} from "../../lib/session-rail-store";
import type {OutputFile} from "../../lib/session-outputs";
import {loopCronChip, loopNextRunText, loopsByNextRun, loopTitle, type SessionLoop} from "../../lib/routines";
import {goalTurnsSummary, type SessionGoal} from "../../lib/session-goal";
import {paneShownIn} from "../../lib/side-panel-tabs";
import {type BackgroundTaskStop, useStoppingTaskIds} from "../../hooks/use-background-task-stop";
import {type LoopStop, useLoopStopAnnouncement, useStoppingLoops} from "../../hooks/use-loop-stop";
import {useNow} from "../../hooks/use-now";
import {useEventStreamStatus} from "../../hooks/use-claude-events";
import {sessionEnvironment, terminalHostLabel} from "../../lib/session-environment";
import {streamDropHint} from "../../lib/stream-drop";
import {type BackgroundTasksFocus, useBackgroundTasksOpener} from "../background-tasks-opener-context";
import {BackgroundTaskStopButton, STOP_REQUESTED_LABEL, STOPPING_LABEL} from "../background-task-stop-button";
import {fileBaseName, homeRelative} from "../files/mention-path";
import {useCopyToClipboard} from "../files/use-copy-to-clipboard";
import {ConnectorLetterTile} from "../connector-letter-tile";
import {FileTypeIcon} from "../file-type-icon";
import {usePaneHost, useSidePanel} from "../panes/pane-host-context";
import {useSessionFileOpener} from "../panes/use-session-file-opener";
import {CompactActionRow} from "./compact-action-row";
import
{
	CONTEXT_HEADLINE_BLOCK_CLASS,
	ContextBreakdownBody,
	ContextHeadline,
	STALE_ENGINE_LIMITED_LABEL,
	StaleEngineNotice,
} from "./context-breakdown";
import {useSettings} from "../settings-context";
import {useToast} from "../toast-context";
import {Menu, MenuContent, MenuItem, MenuTrigger} from "../ui/menu";
import {Skeleton} from "../ui/skeleton";
import {openInFinderWithToast} from "../open-in-finder-with-toast";
import {useMenuOpensOnContextMenu} from "../ui/use-menu-opens-on-context-menu";
import {RailChangesPrRow, RailChangesRow} from "./rail-changes-row";
import {RailPrEntriesReserve} from "./rail-pr-entries-reserve";
import
{
	ENVIRONMENT_MENU_BUTTON_CLASS,
	RAIL_ROW_ACTION_CLASS,
	RailGlyph,
	RailRow,
	RailPreviewRows,
	RailRowContent,
	ShowMoreButton,
} from "./rail-row";
import {useShowMore} from "./use-show-more";
import {RemoteControlRow, RemoteControlRowPending, RemoteControlToggleRow} from "./remote-control-row";
import {GoalBody} from "./goal-card";
import {SessionRail, type RailCard} from "./session-rail";
import {CONTEXT_BAR_TRACK_CLASS, usageFillClass} from "./usage-fill";

/** What the session page knows that the rail's cards show. */
export interface SessionRailInputs
{
	sessionId: string;
	homeRoot: string;
	cwd: string | null;
	gitBranch: string | null;
	/** The composer chin's model label. */
	model: string | null;
	herdrPane: HerdrPaneIndexData["panes"][number] | null;
	/** The session's CLI process is running: a bridged session's Remote Control is connected. */
	live: boolean;
	/** A turn is running: the Context card's usage refreshes when it ends. */
	working: boolean;
	/** The session has a live terminal pane and Live terminal input is on, so the Remote Control switch can type `/remote-control`. */
	canToggleRemoteControl?: boolean;
	usage: ComposerUsage | null;
	/** The newest `/context` run's per-category breakdown, null when none or stale. */
	breakdown: ContextBreakdown | null;
	/** The CLI version running the session, for the stale-engine notice; null or absent when unknown. */
	engineVersion?: string | null | undefined;
	/** Opens the Memory dialog; null when this session page can't show it (upstream's panel-store `openMemoryDialog`). */
	openMemoryDialog?: (() => void) | null;
	/** The Context card's Compact session row: its availability and the `/compact` send. */
	compact?:
		|
		  {
				state: CompactActionState;
				onCompact: () => void;
		  }
		| undefined;
	artifacts: readonly SessionArtifact[];
	/** Files the transcript shows the session wrote or sent for the user. */
	outputFiles: readonly OutputFile[];
	backgroundTasks: BackgroundTaskGroups;
	/** The session's running loops and scheduled prompts, listed before its tasks. */
	loops: readonly SessionLoop[];
	/** Per-row Stop through the session's live CLI; null or absent (no Stop) when it can't take writes. */
	taskStop?: BackgroundTaskStop | null;
	/** The same for the loops, by a message that asks Claude to cancel one. */
	loopStop?: LoopStop | null;
	pr: SessionDetailData["pr"] | null;
	prStatus: PrStatus | null;
	/** The session's active `/goal`, folded from its transcript's `goal_status` rows; null when none. */
	goal: SessionGoal | null;
}

/** Upstream lists four background tasks before its Show more row. */
const BACKGROUND_TASKS_SHOWN = 4;

function Rows({children, ref}: {children: React.ReactNode; ref?: Ref<HTMLDivElement>})
{
	return (
		<div ref={ref} data-testid="rail-rows" className="flex flex-col">
			{children}
		</div>
	);
}

function Icon({icon: IconComponent}: {icon: LucideIcon})
{
	return <IconComponent aria-hidden />;
}

/**
 * Upstream's folder and branch rows: a ghost menu button padded past the icon, which overlays it without taking clicks.
 * Upstream's label (`Qn`) is a plain `truncate` span, not RailRowContent's clipped-only OverflowTooltip.
 */
function EnvironmentMenuRow({
	icon,
	label,
	hint,
	hintStatus,
	title,
	children,
}: {
	icon: LucideIcon;
	label: string;
	hint?: string;
	/** Set when the hint is the event stream's state rather than a detail of the row. */
	hintStatus?: string;
	title: string;
	children: React.ReactNode;
})
{
	// Upstream's rail repository and branch rows open their own dropdown on right-click, anchored to the row.
	const {rootProps, onContextMenu} = useMenuOpensOnContextMenu();
	return (
		<div className="relative flex min-w-0 flex-1">
			<Menu {...rootProps}>
				<MenuTrigger title={title} className={ENVIRONMENT_MENU_BUTTON_CLASS} onContextMenu={onContextMenu}>
					<span data-rail-row-label="" className="min-w-0 flex-1 truncate text-primary">
						{label}
					</span>
					{hint !== undefined && (
						<span
							data-rail-row-hint=""
							data-stream-status={hintStatus}
							className="shrink-0 text-[12px]/[15px] text-ink-muted tabular-nums"
						>
							{hint}
						</span>
					)}
				</MenuTrigger>
				{/* Upstream's row dropdown: end-aligned 6px below the row, never narrower than it. */}
				<MenuContent align="end" sideOffset={6} className="!min-w-[var(--anchor-width)]">
					{children}
				</MenuContent>
			</Menu>
			<span className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-2">
				<RailGlyph>
					<Icon icon={icon} />
				</RailGlyph>
			</span>
		</div>
	);
}

/**
 * Upstream's Environment card: where the session runs. Locally, its folder
 * hinted with its terminal host (herdr, tmux or Local), its branch, the Remote
 * Control setting row while its CLI runs (on or off from its registry entry),
 * then its model and herdr pane.
 */
function EnvironmentBody({inputs}: {inputs: SessionRailInputs})
{
	const toast = useToast();
	const copy = useCopyToClipboard();
	const {cwd, gitBranch, model, herdrPane} = inputs;
	const openInQuery = useQuery(sessionOpenInQueryOptions(inputs.sessionId));
	const openIn = openInQuery.data;
	const openInPending = openInQuery.isPending;
	const remoteControl = openIn?.remoteControl ?? null;
	const githubUrl = openIn?.githubUrl ?? null;
	const environment = sessionEnvironment(
		{
			terminalHost: herdrPane === null ? null : terminalHostLabel(herdrPane),
			remoteControl: remoteControl?.state ?? null,
		},
	);
	const streamDrop = useEventStreamStatus();
	return (
		<Rows>
			{cwd !== null && (
				<EnvironmentMenuRow
					icon={Laptop}
					label={homeRelative(cwd, inputs.homeRoot)}
					{...(streamDrop === null
						?
							{
								hint: environment.label,
								title: cwd,
							}
						:
							{
								hint: streamDropHint(streamDrop),
								hintStatus: streamDrop,
								// The stream's state takes the terminal host's place; the title keeps it.
								title: `${cwd} · ${environment.label}`,
							})}
				>
					<MenuItem
						onSelect={() =>
						{
							openInFinderWithToast(toast, inputs.sessionId);
						}}
					>
						Open in Finder
					</MenuItem>
					<MenuItem
						onSelect={() =>
						{
							copy(cwd);
						}}
					>
						Copy path
					</MenuItem>
				</EnvironmentMenuRow>
			)}
			{cwd === null && streamDrop !== null && (
				// Upstream's Environment row always exists; without a folder the stream's state rides a plain row.
				<RailRow
					icon={<Icon icon={Laptop} />}
					label={environment.label}
					hint={streamDropHint(streamDrop)}
					hintStatus={streamDrop}
				/>
			)}
			{gitBranch !== null && (
				<EnvironmentMenuRow icon={GitBranch} label={gitBranch} title={gitBranch}>
					<MenuItem
						onSelect={() =>
						{
							void writeClipboardText(gitBranch).then((copied) =>
							{
								toast(
									copied
										?
											{
												kind: "success",
												message: "Branch name copied to clipboard.",
											}
										:
											{
												kind: "error",
												message: "Couldn’t copy the branch name. Try again.",
											},
								);
							});
						}}
					>
						Copy branch name
					</MenuItem>
					{githubUrl !== null && (
						<MenuItem
							onSelect={() =>
							{
								window.open(gitHubBranchUrl(githubUrl, gitBranch), "_blank", "noopener,noreferrer");
							}}
						>
							Open branch on GitHub
						</MenuItem>
					)}
				</EnvironmentMenuRow>
			)}
			{cwd !== null &&
				(openInPending && inputs.live ? (
					<RemoteControlRowPending />
				) : (
					remoteControl !== null &&
					(inputs.canToggleRemoteControl === true ? (
						<RemoteControlToggleRow
							sessionId={inputs.sessionId}
							state={remoteControl.state}
							url={remoteControl.url}
							working={inputs.working}
							historySuppressed={openIn?.remoteHistory ?? null}
						/>
					) : (
						<RemoteControlRow
							state={remoteControl.state}
							url={remoteControl.url}
							historySuppressed={openIn?.remoteHistory ?? null}
						/>
					))
				))}
			{model !== null && <RailRow icon={<Icon icon={Cpu} />} label={model} />}
			{herdrPane === null ? (
				<RailRow icon={<Icon icon={SquareTerminal} />} label="herdr" hint="No pane" />
			) : herdrPane.host === "tmux" ? (
				<RailRow icon={<Icon icon={SquareTerminal} />} label="tmux" hint={herdrPane.paneId} />
			) : herdrPane.host === "headless" ? (
				<RailRow icon={<Icon icon={SquareTerminal} />} label="Headless" hint={herdrPane.agentStatus} />
			) : (
				<Link
					to="/terminals/$sessionId"
					params={
					{
						sessionId: inputs.sessionId,
					}}
					className={RAIL_ROW_ACTION_CLASS}
				>
					<RailRowContent icon={<Icon icon={SquareTerminal} />} label="herdr" hint={herdrPane.agentStatus} />
				</Link>
			)}
		</Rows>
	);
}

function ContextUpdated({
	updatedAt,
	working,
	source = null,
}: {
	updatedAt: string;
	working: boolean;
	source?: ContextBreakdown["source"] | null;
})
{
	return (
		<div data-rail-context-updated="" className="mt-1 px-2 pb-1 text-[12px]/[15px] text-secondary">
			Last updated <time dateTime={updatedAt}>{formatUpdatedAgo(updatedAt, Date.now())}</time>.{" "}
			{contextRefreshHint(working, source)}
		</div>
	);
}

/** The compact row for the card, or null when its state hides it. */
function compactRow(inputs: SessionRailInputs, threshold: number | null): React.ReactNode
{
	const {compact} = inputs;
	if (compact === undefined || compact.state.kind === "hidden") return null;
	return (
		<CompactActionRow
			inset="px-xs"
			state={compact.state}
			hint={autoCompactHint(threshold, inputs.usage?.contextTokens ?? null)}
			onCompact={compact.onCompact}
		/>
	);
}

/** Upstream's rail Context card: "N% used" over the token summary, a 4px meter, and when the usage was last updated. */
function contextCard(
	inputs: SessionRailInputs,
	connectors: readonly McpServerSummary[],
	openFile: ((path: string) => void) | null,
): RailCard
{
	const {usage, working} = inputs;
	if (inputs.breakdown !== null)
	{
		const {staleEngine, breakdown} = resolveStaleEngine(inputs.breakdown, inputs.engineVersion ?? null);
		const liveTokens = usage?.contextTokens ?? null;
		const {usedTokens, usedPct} = buildContextLegend(breakdown, liveTokens);
		return {
			id: "context",
			// Upstream's `zC`: the notice row turns the rollup into the warning-coloured token summary.
			...(staleEngine?.enforced === true
				?
					{
						summary: `${formatTokenCount(usedTokens)} / ${formatTokenCount(breakdown.rawMaxTokens)}`,
						rollupWarning: STALE_ENGINE_LIMITED_LABEL,
					}
				:
					{
						rollupPct: Math.min(100, Math.round(usedPct)),
					}),
			body: (
				<div className="flex flex-col">
					<ContextBreakdownBody
						breakdown={breakdown}
						liveTokens={liveTokens}
						homeRoot={inputs.homeRoot}
						cwd={inputs.cwd}
						mcpServers={connectors}
						openMemory={inputs.openMemoryDialog ?? null}
						onOpenFile={openFile}
					/>
					{compactRow(inputs, breakdown.autoCompactThreshold)}
					{staleEngine !== null && <StaleEngineNotice staleEngine={staleEngine} inset="px-xs" />}
					<ContextUpdated updatedAt={breakdown.fetchedAt} working={working} source={breakdown.source} />
				</div>
			),
		};
	}
	if (usage?.contextTokens == null || usage.contextWindowSize === null)
	{
		return {
			id: "context",
			body: <p className="px-2 pb-1 text-[12px]/[15px] text-secondary">Send a message to see context usage.</p>,
		};
	}
	const percent = Math.min(
		100,
		Math.max(0, usage.contextPercent ?? (usage.contextTokens / usage.contextWindowSize) * 100),
	);
	// Upstream's `ru` drops the percent when tokens overrun a window that is only an estimate.
	if (usage.estimatedWindow === true && usage.contextTokens > usage.contextWindowSize)
	{
		const summary = formatTokenCount(usage.contextTokens);
		return {
			id: "context",
			summary,
			body: windowOnlyBody(
				inputs,
				<ContextHeadline pct={null} summary={summary} />,
				<div
					className={CONTEXT_BAR_TRACK_CLASS}
					style={
					{
						backgroundColor: "var(--chart-reference-tint)",
					}}
					role="progressbar"
					aria-label="Context window"
					aria-valuetext={summary}
					aria-valuemin={0}
					aria-valuemax={100}
				/>,
			),
		};
	}
	const rounded = Math.round(percent);
	return {
		id: "context",
		rollupPct: rounded,
		body: windowOnlyBody(
			inputs,
			<ContextHeadline pct={rounded} summary={formatContextSummary(usage)} />,
			<div
				className={CONTEXT_BAR_TRACK_CLASS}
				style={
				{
					backgroundColor: "var(--chart-reference-tint)",
				}}
				role="progressbar"
				aria-label="Context window"
				aria-valuenow={rounded}
				aria-valuemin={0}
				aria-valuemax={100}
			>
				<div
					// Upstream tones and sizes the fill by the rounded `ru` percent.
					className={`h-full ${usageFillClass(rounded)} transition-[width]`}
					style={
					{
						width: `${rounded}%`,
					}}
				/>
			</div>,
		),
	};
}

/** Upstream's window-only Context body: the headline over a 4px bar, the compact row, and the breakdown hint. */
function windowOnlyBody(inputs: SessionRailInputs, headline: React.ReactNode, bar: React.ReactNode): React.ReactNode
{
	return (
		<div className="flex flex-col">
			<div className={CONTEXT_HEADLINE_BLOCK_CLASS}>
				{headline}
				{bar}
			</div>
			{compactRow(inputs, null)}
			{/* Upstream's window-only state: no Last updated footer, which needs a breakdown. */}
			{!inputs.working && (
				<div
					data-rail-context-hint=""
					className="mt-1 flex min-h-6 items-center px-2 pb-1 text-[12px]/[15px] text-secondary"
				>
					Send a message to see the breakdown.
				</div>
			)}
		</div>
	);
}

/** Upstream's `sN`: three connectors before its Show more row. */
const CONNECTORS_SHOWN = 3;

/** Upstream's trailing state span per connector state; a healthy row has none. */
const CONNECTOR_STATE_HINT =
{
	failed:
	{
		hint: "Reconnect",
		hintTone: "warning",
	},
	"needs-auth":
	{
		hint: "Authenticate",
		hintTone: "warning",
	},
	unavailable:
	{
		hint: "Unavailable",
		hintTone: "muted",
	},
	off:
	{
		hint: "Off",
		hintTone: "muted",
	},
} as const satisfies Record<
	ConnectorState,
	{
		hint: string;
		hintTone: "muted" | "warning";
	}
>;

function ConnectorsBody({rows}: {rows: readonly ConnectorRow[]})
{
	const showMore = useShowMore();
	const shown = showMore.expanded ? rows : rows.slice(0, CONNECTORS_SHOWN);
	return (
		<div data-testid="rail-rows" tabIndex={-1} className="flex flex-col outline-none">
			<RailPreviewRows>
				{shown.map((row, index) => (
					<Link
						key={row.id}
						ref={index === CONNECTORS_SHOWN ? showMore.firstNewRow : undefined}
						to="/customize/connectors/id/$serverId"
						params={
						{
							serverId: toConnectorSlug(row.id),
						}}
						className={RAIL_ROW_ACTION_CLASS}
					>
						<RailRowContent
							icon={<ConnectorLetterTile name={row.name} />}
							label={row.label}
							{...(row.state === undefined ? {} : CONNECTOR_STATE_HINT[row.state])}
						/>
					</Link>
				))}
			</RailPreviewRows>
			{rows.length > CONNECTORS_SHOWN && <ShowMoreButton state={showMore} />}
		</div>
	);
}

/** Upstream `hW`: the rows a list of `count` connectors takes, three plus its Show more row. */
function connectorsRowsFor(count: number): number
{
	return Math.min(count, CONNECTORS_SHOWN) + (count > CONNECTORS_SHOWN ? 1 : 0);
}

/** Upstream `mW`: the spare rows' text skeleton widths, in turn. */
const SPARE_ROW_WIDTHS = ["w-[64px]", "w-[96px]", "w-[72px]"] as const;

/**
 * Upstream's spare rows: skeleton rows standing in for the rows `room` connectors would take beyond the `shown`
 * ones (at least the one row the card always has), so the card keeps its height when the list lands. Past three,
 * the last one stands in for Show more and has no icon.
 */
function ConnectorsSpareRows({room, shown}: {room: number; shown: number})
{
	const spare = connectorsRowsFor(room) - Math.max(1, connectorsRowsFor(shown));
	if (spare <= 0) return null;
	return (
		<div aria-hidden="true" className="flex flex-col gap-[var(--rail-row-gap,--spacing(0.5))]">
			{Array.from(
				{
					length: spare,
				},
				(_, index) => (
					<div
						// oxlint-disable-next-line react/no-array-index-key -- placeholder rows have no identity
						key={index}
						data-testid="rail-spare-row"
						className="flex min-h-6.5 w-full min-w-0 items-center gap-sm px-xs text-body"
					>
						{(room <= CONNECTORS_SHOWN || index < spare - 1) && (
							<span className="flex size-5 shrink-0 items-center justify-center text-secondary">
								<Skeleton silent className="size-4 rounded" />
							</span>
						)}
						<Skeleton
							silent
							className={`h-3 rounded ${SPARE_ROW_WIDTHS[index % SPARE_ROW_WIDTHS.length]}`}
						/>
					</div>
				),
			)}
		</div>
	);
}

/**
 * Upstream's Connectors card (`SW`): mounted while any server is listed, even when every one is off. While the list
 * loads (`rows === null`) it shows at once with no summary and one "Manage connectors" row over an 84×12 skeleton,
 * unless the session (or the last one) is remembered to have none. Spare rows reserve room for the remembered count.
 */
function connectorsCard(rows: readonly ConnectorRow[] | null, rememberedNone: boolean, room: number): RailCard | null
{
	if (rows === null)
	{
		if (rememberedNone) return null;
		return {
			id: "connectors",
			body: (
				<>
					<div data-testid="rail-rows" tabIndex={-1} className="flex flex-col outline-none">
						<Link
							to="/customize/connectors"
							aria-label="Manage connectors"
							className={RAIL_ROW_ACTION_CLASS}
						>
							<RailGlyph>
								<Icon icon={Plug} />
							</RailGlyph>
							<span className="min-w-0 flex-1 truncate text-start text-primary">
								{/* Upstream `HW`: a decorative Text span around a standalone 84×12 Skeleton. */}
								<span className="flex min-w-0 items-center">
									<Skeleton as="span" silent className="h-3 w-[84px] rounded" />
								</span>
							</span>
						</Link>
					</div>
					<ConnectorsSpareRows room={room} shown={0} />
				</>
			),
		};
	}
	const counts = connectorCounts(rows);
	if (counts.count === 0) return null;
	return {
		id: "connectors",
		summary: connectorsSummary(counts),
		body: (
			<>
				<ConnectorsBody rows={rows} />
				<ConnectorsSpareRows room={room} shown={rows.length} />
			</>
		),
	};
}

/** Upstream lists five outputs before its Show more row. */
const OUTPUTS_SHOWN = 5;

type Output =
	|
	  {
			kind: "artifact";
			artifact: SessionArtifact;
			at: number;
	  }
	|
	  {
			kind: "file";
			file: OutputFile;
			at: number;
	  };

function basename(path: string): string
{
	return path.slice(path.lastIndexOf("/") + 1);
}

function OutputsBody({outputs, sessionId}: {outputs: readonly Output[]; sessionId: string})
{
	const host = usePaneHost();
	const showMore = useShowMore();
	const shown = showMore.expanded ? outputs : outputs.slice(0, OUTPUTS_SHOWN);
	return (
		<Rows>
			<RailPreviewRows>
				{shown.map((output, index) =>
				{
					const ref = index === OUTPUTS_SHOWN ? showMore.firstNewRow : undefined;
					if (output.kind === "artifact")
					{
						return (
							<Link
								key={`artifact:${output.artifact.id}`}
								ref={ref}
								to="/artifact/$id"
								params={
								{
									id: output.artifact.id,
								}}
								className={RAIL_ROW_ACTION_CLASS}
							>
								<RailRowContent icon={<Icon icon={AppWindow} />} label={output.artifact.title} />
							</Link>
						);
					}
					const name = basename(output.file.path);
					return (
						<button
							key={`file:${output.file.path}`}
							ref={ref}
							type="button"
							title={output.file.path}
							aria-label={`Open ${name} in Files`}
							className={RAIL_ROW_ACTION_CLASS}
							onClick={() =>
							{
								requestFileOpen(
									sessionId,
									{
										path: output.file.path,
									},
								);
								host.openPane("files");
							}}
						>
							<RailRowContent icon={<FileTypeIcon fileName={name} size="sm" />} label={name} />
						</button>
					);
				})}
			</RailPreviewRows>
			{outputs.length > OUTPUTS_SHOWN && <ShowMoreButton state={showMore} />}
		</Rows>
	);
}

/** Upstream's Outputs card; locally, the artifacts the session published or opened and the files it wrote or sent, newest first. */
function outputsCard(inputs: SessionRailInputs): RailCard | null
{
	const outputs: Output[] = [
		...inputs.artifacts.map((artifact) => (
		{
			kind: "artifact" as const,
			artifact,
			at: artifact.lastEventAt,
		})),
		...inputs.outputFiles.map((file) => (
		{
			kind: "file" as const,
			file,
			at: file.at,
		})),
	].toSorted((left, right) => right.at - left.at);
	if (outputs.length === 0) return null;
	return {
		id: "outputs",
		summary: String(outputs.length),
		body: <OutputsBody outputs={outputs} sessionId={inputs.sessionId} />,
	};
}

interface DiffStats
{
	files: number;
	additions: number;
	deletions: number;
}

/** Another repository the session edited files in, with its uncommitted changes. */
interface PeerChanges
{
	root: string;
	diff: DiffStats;
}

/** Upstream `Uo` for a repository other than the cwd's: its stat button toggles that repository's own Changes pane. */
function PeerChangesRow({root, diff}: PeerChanges)
{
	const host = usePaneHost();
	const {panel} = useSidePanel();
	const tileId = changesTileId(root);
	const shown = host.openKinds.some((tile) => paneShownIn(panel, tile) === tileId);
	return (
		<RailChangesRow
			added={diff.additions}
			removed={diff.deletions}
			branch={null}
			repoName={fileBaseName(root)}
			onOpen={() =>
			{
				host.openPane(tileId);
			}}
			onToggle={() =>
			{
				if (shown) host.closePane(tileId);
				else host.openPane(tileId);
			}}
		/>
	);
}

/**
 * Upstream's Changes card: the session's pull request, and locally its uncommitted working-copy diff, then a row per
 * other repository.
 */
function ChangesBody({
	pr,
	prStatus,
	diff,
	branch,
	repoName,
	peers,
	bodyRef,
}: {
	pr: NonNullable<SessionDetailData["pr"]> | null;
	prStatus: PrStatus | null;
	diff: DiffStats | null;
	branch: string | null;
	/** The cwd's repository, named only when the session has others. */
	repoName: string | undefined;
	peers: readonly PeerChanges[];
	bodyRef: Ref<HTMLDivElement>;
})
{
	const host = usePaneHost();
	const prUrl = prStatus?.url ?? pr?.url;
	const prNumber = prStatus?.number ?? pr?.number;
	const openChanges = () =>
	{
		host.openPane("changes");
	};
	return (
		<Rows ref={bodyRef}>
			{prUrl !== undefined && prNumber !== undefined ? (
				<RailChangesPrRow
					url={prUrl}
					number={prNumber}
					title={prStatus?.title ?? branch ?? `#${prNumber}`}
					prState={prStatus === null ? "open" : prGlyph(prStatus).state}
					diff={
						diff === null
							? null
							:
								{
									added: diff.additions,
									removed: diff.deletions,
								}
					}
					repoName={repoName}
					onOpen={openChanges}
				/>
			) : (
				diff !== null && (
					<RailChangesRow
						added={diff.additions}
						removed={diff.deletions}
						branch={branch}
						repoName={repoName}
						onOpen={openChanges}
					/>
				)
			)}
			{peers.map(({root, diff: peerDiff}) => (
				<PeerChangesRow key={root} root={root} diff={peerDiff} />
			))}
		</Rows>
	);
}

/**
 * Upstream's `Ii`: once the diff has settled, the Changes card body's height is recorded after it has held still for
 * 1000ms, for the next load's reserve. A session with no Changes card records 0; a folded card records nothing.
 */
function useRecordPrEntriesHeight(
	sessionId: string,
	settled: boolean,
	empty: boolean,
): (node: HTMLDivElement | null) => void
{
	const [node, setNode] = useState<HTMLDivElement | null>(null);
	useEffect(() =>
	{
		if (!settled || (!empty && node === null)) return undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const schedule = () =>
		{
			clearTimeout(timer);
			timer = setTimeout(() =>
			{
				recordRailPrEntriesHeight(sessionId, node?.offsetHeight ?? 0);
			}, PR_ENTRIES_RECORD_DEBOUNCE_MS);
		};
		if (node === null)
		{
			schedule();
			return () =>
			{
				clearTimeout(timer);
			};
		}
		const observer = new ResizeObserver(schedule);
		observer.observe(node);
		return () =>
		{
			clearTimeout(timer);
			observer.disconnect();
		};
	}, [sessionId, settled, empty, node]);
	return setNode;
}

/** The Changes card held at its remembered height while the diff loads; null when nothing is remembered. */
function changesReserveCard(sessionId: string): RailCard | null
{
	const heightPx = readRailPrEntriesHeight(sessionId) ?? 0;
	if (heightPx === 0) return null;
	return {
		id: "pullRequests",
		body: <RailPrEntriesReserve heightPx={heightPx} {...railPrEntriesSplit(heightPx)} />,
	};
}

function changesCard(
	inputs: SessionRailInputs,
	diff: DiffStats | null,
	repoName: string | undefined,
	peers: readonly PeerChanges[],
	bodyRef: Ref<HTMLDivElement>,
): RailCard
{
	const hasPr = inputs.pr !== null || inputs.prStatus !== null;
	const liveDiff = diff !== null && diff.files > 0 ? diff : null;
	return {
		id: "pullRequests",
		...(hasPr
			?
				{
					summary: formatCount(1, "pull request"),
				}
			: {}),
		body: (
			<ChangesBody
				pr={inputs.pr ?? null}
				prStatus={inputs.prStatus}
				diff={liveDiff}
				branch={inputs.gitBranch}
				repoName={repoName}
				peers={peers}
				bodyRef={bodyRef}
			/>
		),
	};
}

interface DevServer
{
	url: string;
	name?: string | undefined;
	live: boolean;
}

/** Upstream's `zM`: four servers before its Show more row. */
const SERVERS_SHOWN = 4;

function ServersBody({servers}: {servers: readonly DevServer[]})
{
	const showMore = useShowMore();
	const shown = showMore.expanded ? servers : servers.slice(0, SERVERS_SHOWN);
	return (
		<div data-testid="rail-rows" tabIndex={-1} className="flex flex-col outline-none">
			<RailPreviewRows>
				{shown.map((server, index) =>
				{
					const hostLabel = server.url.replace(/^https?:\/\//, "");
					const label = server.name ?? hostLabel;
					const icon = <Icon icon={Server} />;
					// Local adaptation: upstream drops stopped servers; a probe that fails here leaves a row with nothing to open.
					if (!server.live)
						return <RailRow key={server.url} icon={icon} label={label} hint="Not responding" />;
					return (
						<a
							key={server.url}
							ref={index === SERVERS_SHOWN ? showMore.firstNewRow : undefined}
							href={server.url}
							target="_blank"
							rel="noopener noreferrer"
							title={server.url}
							aria-label={`Open ${label} in Browser`}
							className={`${RAIL_ROW_ACTION_CLASS} flex-1`}
						>
							{/* Upstream trails `localhost:<port>` only when the label is something else. */}
							<RailRowContent
								icon={icon}
								label={label}
								{...(label === hostLabel
									? {}
									:
										{
											hint: hostLabel,
										})}
							/>
						</a>
					);
				})}
			</RailPreviewRows>
			{servers.length > SERVERS_SHOWN && <ShowMoreButton state={showMore} />}
		</div>
	);
}

/** Upstream's Servers card: "{count} running", always shown, then each server, launch.json's first. */
function serversCard(servers: readonly DevServer[]): RailCard | null
{
	if (servers.length === 0) return null;
	return {
		id: "servers",
		summary: `${servers.filter((server) => server.live).length} running`,
		body: <ServersBody servers={servers} />,
	};
}

const TASK_ICONS: Record<BackgroundTask["kind"], LucideIcon> =
{
	bash: SquareTerminal,
	agent: Bot,
	monitor: Gauge,
	workflow: Workflow,
	task: ListChecks,
};

/** Upstream's running-task clock: whole minutes, hours past the first. */
function formatTaskElapsed(ms: number): string
{
	const minutes = Math.max(0, Math.floor(ms / 60_000));
	return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

const MINUTE_MS = 60_000;

/** The current time, re-read each minute while `ticking`. */
function useMinuteClock(ticking: boolean): number
{
	const [now, setNow] = useState(() => Date.now());
	useEffect(() =>
	{
		if (!ticking) return undefined;
		setNow(Date.now());
		const timer = setInterval(() =>
		{
			setNow(Date.now());
		}, MINUTE_MS);
		return () =>
		{
			clearInterval(timer);
		};
	}, [ticking]);
	return now;
}

/** Upstream's `GNohze`: what the card's polite live region says once a task it stopped has stopped. */
const TASK_STOPPED = "Task stopped";

/**
 * Upstream's rail announcements (`Oi` + `Vi`): a task whose Stop was pressed here is remembered, and once the
 * transcript shows it stopped the polite region says so.
 */
function useStopAnnouncement(tasks: BackgroundTaskGroups)
{
	const pressed = useRef(new Set<string>());
	const [announcement, setAnnouncement] = useState("");
	useEffect(() =>
	{
		for (const id of pressed.current)
		{
			if (tasks.running.some((task) => task.id === id)) continue;
			pressed.current.delete(id);
			if (tasks.finished.some((task) => task.id === id && task.status === "stopped"))
				setAnnouncement(TASK_STOPPED);
		}
	}, [tasks]);
	return {
		announcement,
		announce: setAnnouncement,
		remember: (taskId: string) =>
		{
			pressed.current.add(taskId);
		},
	};
}

/**
 * Upstream's Background tasks card: four rows, loops by next run and then running tasks with their
 * elapsed time, an in-place Show more, then a finished count; each row opens the
 * Background tasks pane, and a running row has its own Stop while the
 * session can take writes.
 */
function BackgroundTasksBody({
	tasks,
	loops,
	sessionId,
	stop,
	loopStop,
}: {
	tasks: BackgroundTaskGroups;
	loops: readonly SessionLoop[];
	sessionId: string;
	stop: BackgroundTaskStop | null;
	loopStop: LoopStop | null;
})
{
	const host = usePaneHost();
	const opener = useBackgroundTasksOpener();
	const showMore = useShowMore();
	const now = useMinuteClock(tasks.running.some((task) => task.startedAt !== null));
	const stoppingIds = useStoppingTaskIds(sessionId);
	const listRef = useRef<HTMLDivElement>(null);
	const stoppingLoops = useStoppingLoops(sessionId);
	const {announcement, announce, remember} = useStopAnnouncement(tasks);
	// Upstream's rail rows call openTask: an agent opens its transcript, a task is focused, "N finished" expands Finished.
	const open = (focus?: BackgroundTasksFocus) =>
	{
		if (opener === null) host.openPane("background-tasks");
		else opener.open(focus);
	};
	// Upstream `MI`'s focus rescue: the row and its Stop are about to leave, so focus moves to the list first.
	const rescueFocus = () =>
	{
		const list = listRef.current;
		if (list?.contains(document.activeElement) === true)
			list.focus(
				{
					preventScroll: true,
				},
			);
	};
	const stopTask = (task: BackgroundTask) =>
	{
		rescueFocus();
		remember(task.id);
		stop?.stop(task);
	};
	const loopNow = useNow(loops.length > 0);
	const limit = showMore.expanded ? Infinity : BACKGROUND_TASKS_SHOWN;
	const shownLoops = loopsByNextRun(loops, loopNow).slice(0, limit);
	const shown = tasks.running.slice(0, limit - shownLoops.length);
	const firstNewRow = (index: number) => (index === BACKGROUND_TASKS_SHOWN ? showMore.firstNewRow : undefined);
	return (
		<>
			<div ref={listRef} data-testid="rail-rows" tabIndex={-1} className="flex flex-col outline-none">
				<RailPreviewRows>
					{shownLoops.map((loop, index) =>
					{
						const title = loopTitle(loop);
						const next = loopNextRunText(loop, loopNow);
						const stopping = stoppingLoops.has(loop.id);
						const hint = stopping ? STOP_REQUESTED_LABEL : next;
						const stoppable = loopStop !== null && !stopping;
						return (
							<div
								key={`loop:${loop.id}`}
								data-rail-loop-row=""
								className={`flex min-w-0 items-center${stoppable ? " pe-xs" : ""}`}
							>
								<button
									ref={firstNewRow(index)}
									type="button"
									title={[loop.humanSchedule ?? loop.cron, loopCronChip(loop)]
										.filter((part) => part !== null)
										.join(" ")}
									aria-label={`Open ${title} in Background tasks`}
									className={`${RAIL_ROW_ACTION_CLASS} flex-1`}
									onClick={() =>
									{
										open();
									}}
								>
									<RailRowContent
										icon={<Icon icon={Clock} />}
										label={title}
										{...(hint === null
											? {}
											:
												{
													hint,
												})}
									/>
								</button>
								{stoppable && (
									<BackgroundTaskStopButton
										variant="ghost"
										flushEnd
										busy={false}
										label={`Stop this ${loop.recurring ? "loop" : "scheduled prompt"}. Claude will cancel it.`}
										onStop={() =>
										{
											rescueFocus();
											if (loopStop.stop(loop)) announce(STOP_REQUESTED_LABEL);
										}}
									/>
								)}
							</div>
						);
					})}
					{shown.map((task, index) =>
					{
						const stopping = stoppingIds.has(task.id);
						const elapsed =
							task.startedAt === null ? undefined : formatTaskElapsed(now - Date.parse(task.startedAt));
						const hint = stopping ? STOPPING_LABEL : elapsed;
						return (
							<div
								key={task.id}
								data-rail-task-row=""
								className={`flex min-w-0 items-center${stop === null ? "" : " pe-xs"}`}
							>
								<button
									ref={firstNewRow(shownLoops.length + index)}
									type="button"
									title={task.command ?? task.description}
									aria-label={`Open ${task.description} in background tasks`}
									className={`${RAIL_ROW_ACTION_CLASS} flex-1`}
									onClick={() =>
									{
										open(
											task.kind === "agent"
												?
													{
														agent:
														{
															id: task.id,
															description: task.description,
														},
													}
												:
													{
														taskId: task.id,
													},
										);
									}}
								>
									<RailRowContent
										icon={<Icon icon={TASK_ICONS[task.kind]} />}
										label={task.description}
										{...(hint === undefined
											? {}
											:
												{
													hint,
												})}
									/>
								</button>
								{stop !== null && (
									<BackgroundTaskStopButton
										variant="ghost"
										flushEnd
										busy={stopping}
										onStop={() =>
										{
											stopTask(task);
										}}
									/>
								)}
							</div>
						);
					})}
				</RailPreviewRows>
				{loops.length + tasks.running.length > BACKGROUND_TASKS_SHOWN && <ShowMoreButton state={showMore} />}
				{tasks.finished.length > 0 && (
					<button
						type="button"
						className={RAIL_ROW_ACTION_CLASS}
						onClick={() =>
						{
							open(
								{
									finished: true,
								},
							);
						}}
					>
						<RailRowContent icon={<Icon icon={Bot} />} label={`${tasks.finished.length} finished`} />
					</button>
				)}
			</div>
			<div role="status" aria-live="polite" className="sr-only">
				{announcement}
			</div>
		</>
	);
}

/** Upstream's `iL` region: outside the card, which leaves with its last row. */
function LoopStopStatus({sessionId}: {sessionId: string})
{
	return (
		<div role="status" aria-live="polite" className="sr-only">
			{useLoopStopAnnouncement(sessionId)}
		</div>
	);
}

/** Upstream's card leaves once nothing runs, however many tasks finished. */
function backgroundTasksCard(inputs: SessionRailInputs): RailCard | null
{
	const tasks = inputs.backgroundTasks;
	const running = inputs.loops.length + tasks.running.length;
	if (running === 0) return null;
	return {
		id: "backgroundTasks",
		summary: `${running} running`,
		body: (
			<BackgroundTasksBody
				tasks={tasks}
				loops={inputs.loops}
				sessionId={inputs.sessionId}
				stop={inputs.taskStop ?? null}
				loopStop={inputs.loopStop ?? null}
			/>
		),
	};
}

/** Upstream's Goal card: shown while the session has an active `/goal`, kept mounted while it leaves. */
function goalCard(sessionId: string, goal: SessionGoal | null, leaving: boolean, onLeft: () => void): RailCard | null
{
	if (goal === null) return null;
	return {
		id: "goal",
		summary: goalTurnsSummary(goal.iterations),
		leaving,
		onLeft,
		body: <GoalBody key={goal.setAt} sessionId={sessionId} goal={goal} />,
	};
}

/**
 * Upstream `lv`: the last value seen while `value` was present, so a card can fade out with its content after the
 * value goes; `onLeft` drops it once the card has left.
 */
function useLeavingValue<T>(value: T | null):
{
	shown: T | null;
	leaving: boolean;
	onLeft: () => void;
}
{
	const [kept, setKept] = useState(value);
	if (value !== null && value !== kept) setKept(value);
	const onLeft = useCallback(() =>
	{
		setKept(null);
	}, []);
	return {
		shown: value ?? kept,
		leaving: value === null && kept !== null,
		onLeft,
	};
}

/** The cwd's repository name, undefined unless the session has others, and each other repository with changes. */
function useRepoChanges(
	sessionId: string,
	enabled: boolean,
	hideWhitespace: boolean,
):
{
	repoName: string | undefined;
	peers: PeerChanges[];
}
{
	const repos =
		useQuery(
			{
				...sessionDiffScopesQueryOptions(sessionId),
				enabled,
			},
		).data?.repos ?? [];
	const peerRepos = repos.filter(({primary}) => !primary);
	const peerDiffs = useQueries(
		{
			queries: peerRepos.map(({root}) =>
				sessionDiffQueryOptions(
					sessionId,
					"uncommitted",
					{
						hideWhitespace,
						repo: root,
					},
				),
			),
		},
	);
	const primary = repos.find((repo) => repo.primary);
	return {
		repoName: primary === undefined || peerRepos.length === 0 ? undefined : fileBaseName(primary.root),
		peers: peerRepos.flatMap(({root}, index) =>
		{
			const diff = peerDiffs[index]?.data?.stats;
			return diff === undefined || diff.files === 0
				? []
				: [
						{
							root,
							diff,
						},
					];
		}),
	};
}

/**
 * The rail's lazy chunk: the cards the session has content for, in upstream's
 * default order. Connectors, Servers and the working-copy diff are fetched only
 * while the rail is docked.
 */
export function SessionRailCards({inputs}: {inputs: SessionRailInputs})
{
	const mcpQuery = useQuery(customizeMcpServersQueryOptions);
	const mcpServers = mcpQuery.data;
	const failedMcpServers = useQuery(sessionMcpStatusQueryOptions(inputs.sessionId, inputs.cwd !== null)).data?.failed;
	const loadedConnectorRows = useMemo(
		() => (mcpServers === undefined ? null : connectorRows(mcpServers, inputs.cwd, failedMcpServers ?? [])),
		[mcpServers, inputs.cwd, failedMcpServers],
	);
	// Local deviation: upstream's desktop branch keeps loading forever on an error; here an error counts as none.
	const connectorCount = loadedConnectorRows?.length ?? (mcpQuery.isError ? 0 : null);
	const rememberedConnectors = useRememberedConnectors(
		inputs.sessionId,
		connectorCount,
		mcpQuery.isSuccess && !mcpQuery.isPlaceholderData,
	);
	const connectorsRoom = useConnectorsRoom(connectorCount, rememberedConnectors?.count ?? 0);
	const shownConnectorRows = useHoldNonzero(loadedConnectorRows, connectorCount, true);
	const devServers = useQuery(sessionDevServersQueryOptions(inputs.sessionId, inputs.cwd !== null)).data?.servers;
	// The Changes panes' own setting, so the rail and the panes share one cached diff.
	const hideWhitespace = useSettings().settings.diffHideWhitespace;
	const diffQuery = useQuery(
		{
			...sessionDiffQueryOptions(
				inputs.sessionId,
				"uncommitted",
				{
					hideWhitespace,
				},
			),
			enabled: inputs.cwd !== null,
		},
	);
	const diff = diffQuery.data?.stats ?? null;
	const reserveChanges = useFirstWindow(diffQuery.isLoading, PR_ENTRIES_RESERVE_MAX_MS);
	const {repoName, peers} = useRepoChanges(inputs.sessionId, inputs.cwd !== null, hideWhitespace);
	const changesEmpty =
		inputs.pr === null && inputs.prStatus === null && (diff?.files ?? 0) === 0 && peers.length === 0;
	const changesBodyRef = useRecordPrEntriesHeight(inputs.sessionId, diffQuery.isSuccess, changesEmpty);
	const changes = changesEmpty
		? reserveChanges
			? changesReserveCard(inputs.sessionId)
			: null
		: changesCard(inputs, diff, repoName, peers, changesBodyRef);
	const connectors = sessionConnectors(mcpServers ?? [], inputs.cwd);
	const openFile = useSessionFileOpener(inputs.sessionId);
	const goal = useLeavingValue(inputs.goal);
	const cards = [
		{
			id: "environment",
			...(inputs.gitBranch === null
				? {}
				:
					{
						summary: inputs.gitBranch,
					}),
			body: <EnvironmentBody inputs={inputs} />,
		} satisfies RailCard,
		goalCard(inputs.sessionId, goal.shown, goal.leaving, goal.onLeft),
		contextCard(inputs, connectors, openFile),
		connectorCount === 0 && shownConnectorRows === null
			? null
			: connectorsCard(shownConnectorRows, rememberedConnectors?.none === true, connectorsRoom),
		outputsCard(inputs),
		changes,
		serversCard(devServers ?? []),
		backgroundTasksCard(inputs),
	].filter((card) => card !== null);
	return (
		<>
			<SessionRail sessionId={inputs.sessionId} cards={cards} />
			<LoopStopStatus key={inputs.sessionId} sessionId={inputs.sessionId} />
		</>
	);
}
