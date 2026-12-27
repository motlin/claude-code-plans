import {Check, ChevronRight} from "lucide-react";
import {type ReactNode, useState} from "react";

import type {SessionWorkflowRun} from "../../lib/api/session-workflow-runs";
import type {BackgroundTask} from "../../lib/background-tasks";
import {assertNever} from "../../lib/assert-never";
import {formatTokenCount} from "../../lib/composer-state";
import {nonEmpty} from "../../lib/non-empty";
import {workflowSummary} from "../../lib/workflow-name";
import
{
	type AgentCell,
	agentCells,
	type AgentState,
	agentState,
	buildWorkflowProgress,
	endUnfinishedAgents,
	phaseAriaLabel,
	type WorkflowAgentEntry,
	type WorkflowPhase,
	type WorkflowRunStatus,
} from "../../lib/workflow-progress";
import {formatElapsed, formatPaddedElapsed} from "../../lib/elapsed-format";
import {shimmerPhaseDelay} from "../../lib/shimmer";
import {ShimmerText} from "../shimmer-text";
import {AgentCount} from "../tool-renderers/workflow-card";
import {useNow} from "../../hooks/use-now";
import {Icon} from "../ui/icon";
import {PopoverContent, PopoverRoot, PopoverTitle, PopoverTrigger} from "../ui/popover";
import {Tooltip} from "../ui/tooltip";
import {WorkflowAgentCells} from "../workflow-agent-cells";
import {ShowMoreButton} from "./show-more-button";

/** Upstream `mf.leading.body`. */
const BODY_LEADING =
{
	lineHeight: "var(--text-body--line-height)",
};

/** Upstream `y1`. */
const RUN_STATUS_LABELS: Record<WorkflowRunStatus, string> =
{
	running: "Running",
	completed: "Completed",
	stopped: "Stopped",
	failed: "Failed",
};

/** Upstream `Xme`: an expanded phase with no agents. */
const EMPTY_PHASE_COPY: Record<WorkflowRunStatus, string> =
{
	running: "No agents have started yet",
	completed: "No agents ran in this phase",
	stopped: "Stopped before any agents started",
	failed: "Failed before any agents started",
};

/** Upstream `uT`/`dT`/`fT`: the agents table's columns and its container-query drop of Tokens. */
const AGENT_GRID =
	"gap-x-1 grid-cols-[1rem_minmax(0,1fr)_minmax(2.5625rem,max-content)_minmax(3.5rem,max-content)] @max-[22.5rem]/agents:grid-cols-[1rem_minmax(0,1fr)_minmax(3.5rem,max-content)]";
const HIDE_TOKENS = "@max-[22.5rem]/agents:hidden";
const ERROR_SPAN = "col-span-2 @max-[22.5rem]/agents:col-span-1";

/** Upstream `CT`: a running agent's row. */
const RUNNING_ROW =
	"col-span-full grid min-h-5 min-w-0 grid-cols-subgrid items-center text-footnote text-muted-as-secondary";
/** Upstream `Nw`: the hover, focus and open paint of a running agent's row that opens its error. */
const RUNNING_ROW_TRIGGER =
	"relative focus-visible:outline-hidden before:pointer-events-none before:absolute before:rounded hover:before:bg-fill-ghost-hover focus-visible:before:shadow-focus active:before:bg-alpha-2 before:inset-y-0 before:-inset-x-1.5 [&[aria-haspopup][aria-expanded=true]]:before:bg-fill-ghost-hover";
/** Upstream `yT`: a running phase's agents listed in order, before any failed or stalled ones move up. */
const AGENT_LIMIT = 10;
/** Upstream `bT`: the most failed or stalled agents that move up, and the agents each "Show more" adds. */
const AGENT_PAGE = 20;
/** Upstream `xT`: the failed agents a collapsed phase names before it counts the rest. */
const FAILED_LIMIT = 3;
/** Upstream `yw` at `h-6`: a failed agent's row under its collapsed phase. */
const FAILED_ROW = "flex h-6 w-full min-w-0 items-center gap-xs rounded px-2 text-start";
/** Upstream `xw`: the hover, focus and open paint of a failed agent's row that opens its error. */
const FAILED_ROW_TRIGGER =
	"hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-hidden active:bg-alpha-2 [&[aria-haspopup][aria-expanded=true]]:bg-fill-ghost-selected";
const ERROR_POPUP =
	"epitaxy-root w-72 max-w-[calc(100vw-16px)] break-words rounded-r7 bg-[var(--menu-bg)] p-md text-body text-primary shadow-[var(--menu-shadow)] outline-none";

const FOCUS = "outline-none hide-focus-ring focus-visible:ring-focus";

/** Upstream `U$`: a duration as the card's padded elapsed clock. */
function formatDuration(ms: number): string
{
	return formatPaddedElapsed(Number.isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : 0);
}

/** Upstream `Ee`: shimmers only while active; settled, it stays an inactive ShimmerText in its own ink. */
function MaybeShimmer({active, className, children}: {active: boolean; className: string; children: ReactNode})
{
	return (
		<ShimmerText active={active} className={className}>
			{children}
		</ShimmerText>
	);
}

/** Upstream `J$`: a phase title's ink for its status. */
function phaseInk(phase: WorkflowPhase): string
{
	switch (phase.status)
	{
		case "running":
			return phase.counts.stalled > 0 ? "text-warning" : "text-secondary";
		case "error":
			return "text-danger";
		default:
			return "text-secondary";
	}
}

/** Upstream `G$`: a live elapsed clock from `startedAt`. */
function LiveTimer({startedAt, now}: {startedAt: number; now: number})
{
	return <span className="tabular-nums">{formatDuration(now - startedAt)}</span>;
}

/** An agent's label, with the isolation and tools used that upstream doesn't show. */
function AgentLabel({agent}: {agent: WorkflowAgentEntry})
{
	const tools = agent.toolsUsed ?? [];
	const label = (
		<span className="truncate" title={agent.label}>
			{agent.label}
		</span>
	);
	if (tools.length === 0 && agent.isolation === undefined) return label;
	return (
		<span className="flex min-w-0 gap-1">
			{label}
			{agent.isolation !== undefined && (
				<span
					className="shrink-0 whitespace-nowrap text-ink-muted"
					title={`Ran with isolation: ${agent.isolation}`}
				>
					{agent.isolation}
				</span>
			)}
			{tools.length > 0 && (
				<span className="shrink-0 whitespace-nowrap text-ink-muted" title={tools.join(", ")}>
					{tools.length === 1 ? "1 tool" : `${tools.length} tools`}
				</span>
			)}
		</span>
	);
}

/** The status cell of upstream's `wT`: a word for the agent's state, or a done agent's duration. */
function RunningAgentStatus({agent, state, now}: {agent: WorkflowAgentEntry; state: AgentState; now: number})
{
	const [delay] = useState(shimmerPhaseDelay);
	switch (state)
	{
		case "running":
			return (
				<>
					<ShimmerText variant="secondary" delay={delay}>
						Running
					</ShimmerText>
					{agent.tokens ? <span className="sr-only">{formatTokenCount(agent.tokens)} tokens</span> : null}
				</>
			);
		case "stalled":
			return (
				<span className="text-warning">
					{agent.lastProgressAt === undefined
						? "Stalled"
						: `Stalled ${formatElapsed(Math.floor((now - agent.lastProgressAt) / 60_000) * 60)}`}
				</span>
			);
		case "error":
			return <span className="text-danger">Failed</span>;
		case "done":
			return agent.durationMs === undefined ? null : formatDuration(agent.durationMs);
		case "pending":
			return "Queued";
		case "stopped":
			return null;
		default:
			return assertNever(state);
	}
}

/** Upstream `ST`: a failed agent's row as the trigger of a popover with its error. */
function AgentErrorPopover({
	label,
	error,
	name,
	className,
	children,
}: {
	label: string;
	error: string;
	name?: string;
	className: string;
	children: ReactNode;
})
{
	return (
		<PopoverRoot>
			<PopoverTrigger aria-label={name} className={className}>
				{children}
			</PopoverTrigger>
			<PopoverContent side="top" align="end" sideOffset={8} className={ERROR_POPUP}>
				<div className="flex flex-col gap-sm">
					<PopoverTitle className="text-body text-primary">{label}</PopoverTitle>
					<span className="block whitespace-pre-wrap break-words text-footnote text-secondary select-text">
						{error}
					</span>
				</div>
			</PopoverContent>
		</PopoverRoot>
	);
}

/** Upstream `kT`: the first failed agents of a running run's collapsed phase, and how many more failed. */
function FailedAgentsList({agents}: {agents: readonly WorkflowAgentEntry[]})
{
	return (
		<ul
			role="list"
			aria-label="Failed agents"
			className="flex flex-col pb-1.5 text-footnote text-muted-as-secondary"
		>
			{agents.slice(0, FAILED_LIMIT).map((agent) => (
				<li key={agent.index} className="flex h-6 min-w-0 items-center">
					{agent.error ? (
						<AgentErrorPopover
							label={agent.label}
							error={agent.error}
							name={`${agent.label}: failed`}
							className={`${FAILED_ROW} ${FAILED_ROW_TRIGGER}`}
						>
							<span className="flex min-w-0 flex-1 text-start whitespace-pre">
								<span className="flex max-w-1/2 shrink-0">
									<span className="min-w-0 truncate">{agent.label}</span>
								</span>
								{": "}
								<span className="min-w-0 flex-1 truncate">{agent.error}</span>
							</span>
						</AgentErrorPopover>
					) : (
						<div className={FAILED_ROW}>
							<span className="min-w-0 truncate">{agent.label}</span>
							<span className="text-danger">Failed</span>
						</div>
					)}
				</li>
			))}
			{agents.length > FAILED_LIMIT && (
				<li className="flex h-6 items-center px-2">{`and ${agents.length - FAILED_LIMIT} more failed`}</li>
			)}
		</ul>
	);
}

/** Upstream `wT`: one agent's row while its workflow runs. A failed agent's row opens its error. */
function RunningAgentRow({agent, state, now}: {agent: WorkflowAgentEntry; state: AgentState; now: number})
{
	const cells = (
		<>
			<span className="flex w-4 justify-center">
				{state === "done" && <Icon name="Check" size="xs" alt="Done" className="text-muted" />}
			</span>
			<span className="flex min-w-0 text-start">
				<AgentLabel agent={agent} />
			</span>
			<span className="ps-xs text-end tabular-nums">
				<RunningAgentStatus agent={agent} state={state} now={now} />
			</span>
		</>
	);
	return (
		<div role="listitem" className="col-span-full grid grid-cols-subgrid">
			{state === "error" && agent.error ? (
				<AgentErrorPopover
					label={agent.label}
					error={agent.error}
					className={`${RUNNING_ROW} ${RUNNING_ROW_TRIGGER}`}
				>
					{cells}
				</AgentErrorPopover>
			) : (
				<div className={RUNNING_ROW}>{cells}</div>
			)}
		</div>
	);
}

/**
 * Upstream `TT` + `xf`: a running phase's agents. The first 10 come first, then up to 20 later ones that failed or
 * stalled, failed first; Show more adds the rest 20 at a time.
 */
function RunningAgentList({agents, now}: {agents: readonly WorkflowAgentEntry[]; now: number})
{
	const [extra, setExtra] = useState(0);
	const rows = agents.map((agent) => (
	{
		agent,
		state: agentState(
			agent,
			{
				now,
			},
		),
	}));
	const later = rows.slice(AGENT_LIMIT);
	const promoted = [
		...later.filter((row) => row.state === "error"),
		...later.filter((row) => row.state === "stalled"),
	].slice(0, AGENT_PAGE);
	const ordered = [...rows.slice(0, AGENT_LIMIT), ...promoted, ...later.filter((row) => !promoted.includes(row))];
	const limit = AGENT_LIMIT + promoted.length;
	const overflows = ordered.length > limit;
	if (extra > 0 && !overflows) setExtra(0);
	const allShown = ordered.length <= limit + extra;
	return (
		<div className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-1 px-2 pb-sm">
			<div role="list" className="col-span-full grid grid-cols-subgrid">
				{ordered.slice(0, limit + extra).map(({agent, state}) => (
					<RunningAgentRow key={agent.index} agent={agent} state={state} now={now} />
				))}
			</div>
			{overflows && (
				<div className="col-start-2 -col-end-1 ms-outset text-footnote [--cds-outset-x:var(--cds-pad-xs)]">
					<ShowMoreButton
						expanded={allShown}
						onToggle={() =>
						{
							setExtra(allShown ? 0 : extra + AGENT_PAGE);
						}}
					/>
				</div>
			)}
		</div>
	);
}

/** Upstream `hT`: one agent's row of a settled run's phase table. */
function AgentRow({agent, stopped}: {agent: WorkflowAgentEntry; stopped: boolean})
{
	const isDone = agent.state === "done";
	let time: ReactNode = null;
	if (stopped)
	{
		time = "Stopped";
	}
	else if (agent.durationMs !== undefined)
	{
		time = formatDuration(agent.durationMs);
	}
	return (
		<li role="listitem" className="contents text-ink-muted">
			<span className="flex items-center justify-center">
				{isDone && (
					<span role="img" aria-label="Done" className="flex">
						<Check size={12} aria-hidden="true" />
					</span>
				)}
			</span>
			<AgentLabel agent={agent} />
			{agent.error ? (
				<span className={`flex justify-end ${ERROR_SPAN}`}>
					<Tooltip content={agent.error} multiline keepLines>
						<span
							// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- upstream's error is a tab stop that reaches its popover
							tabIndex={0}
							aria-label={agent.error}
							className={`cursor-default text-danger ${FOCUS}`}
						>
							Error
						</span>
					</Tooltip>
				</span>
			) : (
				<>
					<span className={`whitespace-nowrap text-end tabular-nums ${HIDE_TOKENS}`}>
						{agent.tokens ? formatTokenCount(agent.tokens) : null}
					</span>
					<span className="whitespace-nowrap text-end tabular-nums">{time}</span>
				</>
			)}
		</li>
	);
}

/** A phase's agents: a running run's list, a settled run's table (`mT`), or the empty-phase copy. */
function AgentsTable({
	agents,
	cells,
	status,
	now,
}: {
	agents: readonly WorkflowAgentEntry[];
	cells: readonly AgentCell[];
	status: WorkflowRunStatus;
	now: number;
})
{
	if (agents.length === 0) return <div className="text-footnote text-ink-muted ps-2">{EMPTY_PHASE_COPY[status]}</div>;
	if (status === "running") return <RunningAgentList agents={agents} now={now} />;
	return (
		<div className="@container/agents px-2">
			<div
				className={`relative grid items-center gap-y-1 text-footnote ${AGENT_GRID}`}
				style={
				{
					gridTemplateRows: "auto",
					gridAutoRows: "16px",
				}}
			>
				<span />
				<span className="whitespace-nowrap text-ink-muted">Agent</span>
				<span className={`text-end text-ink-muted ${HIDE_TOKENS}`}>Tokens</span>
				<span className="text-end text-ink-muted">Time</span>
				<ul role="list" className="contents">
					{agents.map((agent, i) => (
						<AgentRow key={agent.index} agent={agent} stopped={cells[i]?.state === "stopped"} />
					))}
				</ul>
			</div>
		</div>
	);
}

/** Upstream `$me`: a disclosable phase row with its done/total count and cell grid. */
function PhaseRow({
	phase,
	status,
	anticipate,
	now,
}: {
	phase: WorkflowPhase;
	status: WorkflowRunStatus;
	anticipate: boolean;
	now: number;
})
{
	const running = status === "running";
	const [chosen, setChosen] = useState<boolean | null>(null);
	const open = chosen ?? (running && phase.counts.total > 0);
	const cells = agentCells(
		phase.agents,
		{
			now,
			taskStopped: status === "stopped",
		},
	);
	const failedAgents = phase.agents.filter((_, index) => cells[index]?.state === "error");
	const hasAgents = phase.counts.total > 0;
	let ink = "text-ink-muted";
	if (running)
	{
		if (phase.status === "running" || phase.status === "error") ink = phaseInk(phase);
		else ink = open ? "text-primary" : phaseInk(phase);
	}
	return (
		<li className={`flex flex-col gap-2 ${open ? "pb-3" : ""}`}>
			<button
				type="button"
				onClick={() =>
				{
					setChosen(!open);
				}}
				aria-expanded={open}
				aria-label={phaseAriaLabel(phase)}
				className={`text-start ${FOCUS} w-full rounded-r3 px-2 pt-1 ${open ? "bg-alpha-1" : "hover:bg-fill-ghost-hover"} ${hasAgents ? "pb-2" : "pb-1.5"}`}
			>
				<span className="flex w-full flex-col gap-g5 text-footnote">
					<span className="flex w-full items-start">
						<span className="flex min-w-0 flex-1 items-start gap-2">
							<span className="flex min-h-5 min-w-0 flex-1 items-center">
								<MaybeShimmer
									active={running && phase.status === "running" && phase.counts.stalled === 0}
									className={`min-w-0 break-words text-balance ${ink}`}
								>
									{phase.title}
								</MaybeShimmer>
							</span>
							{hasAgents && (
								<span className="flex min-h-5 shrink-0 items-center tabular-nums text-ink-muted">
									{phase.counts.done}/{phase.counts.total}
								</span>
							)}
							<span className="flex min-h-5 shrink-0 items-center justify-center w-[16px]">
								<ChevronRight
									size={16}
									aria-hidden="true"
									className={`text-ink-muted transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
								/>
							</span>
						</span>
					</span>
					{hasAgents && (
						<span className="block pe-[calc(16px+var(--spacing-g5))]">
							<WorkflowAgentCells
								counts={phase.counts}
								wrap
								cols={16}
								anticipate={anticipate}
								agents={cells}
							/>
						</span>
					)}
				</span>
			</button>
			{running && !open && failedAgents.length > 0 && <FailedAgentsList agents={failedAgents} />}
			{open && <AgentsTable agents={phase.agents} cells={cells} status={status} now={now} />}
		</li>
	);
}

/** Upstream `Rhe`'s failed/stopped summary block. */
function SummaryRegion({status, summary}: {status: "failed" | "stopped"; summary: string})
{
	const failed = status === "failed";
	const label = failed ? "Error" : "Stopped";
	return (
		<span
			className={`flex flex-col gap-1 ${failed ? "rounded-r5 p-2 pt-[7px]" : "rounded-r5 bg-alpha-1 p-2 pt-[7px]"}`}
			style={
				failed
					?
						{
							background: "color-mix(in srgb, var(--color-fill-danger) 8%, transparent)",
						}
					: undefined
			}
		>
			<span className={`text-footnote ${failed ? "text-danger" : "text-ink-muted"}`}>{label}</span>
			<span
				role="region"
				aria-label={label}
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region needs focus for keyboard scrolling
				tabIndex={0}
				className={`block max-h-[120px] overflow-y-auto rounded-r3 text-footnote text-secondary whitespace-pre-wrap break-words select-text ${FOCUS}`}
				style={BODY_LEADING}
			>
				{summary}
			</span>
		</span>
	);
}

/**
 * Upstream `Rhe` (the non-"panels" task card): a workflow in the Background
 * tasks pane -- its name (shimmering while it runs, else muted with its
 * duration), "Workflow" + status, the agent and token counts, its
 * description, a failed or stopped run's summary, and its phases. Upstream's
 * card has no Stop of its own: the per-row Stop belongs to the task rows, so a
 * running workflow is stopped from the rail card's row or the composer.
 */
export function WorkflowTaskCard({task, run}: {task: BackgroundTask; run?: SessionWorkflowRun | undefined})
{
	const runStatus = run?.status;
	const status: WorkflowRunStatus = runStatus !== undefined && runStatus !== "running" ? runStatus : task.status;
	const running = status === "running";
	const now = useNow();
	const entries = run?.progress ?? [];
	const model = buildWorkflowProgress(
		running ? entries : endUnfinishedAgents(entries, status),
		{
			now,
			settled: !running,
			taskStopped: status === "stopped",
		},
	);
	const title = nonEmpty(run?.workflowName) ?? nonEmpty(task.description) ?? task.id;
	const description = run?.description ?? "";
	const summary = workflowSummary(run?.summary ?? task.summary ?? undefined, description || undefined);
	const startedAt = run?.startedAt ?? (task.startedAt === null ? null : Date.parse(task.startedAt));
	const durationMs = run?.durationMs ?? null;
	const timer =
		running && startedAt !== null ? (
			<LiveTimer startedAt={startedAt} now={now} />
		) : durationMs !== null && durationMs > 0 ? (
			formatDuration(durationMs)
		) : null;
	const totalTokens = run?.totalTokens ?? null;
	const agentTotal = model?.counts.total ?? 0;
	return (
		<div className="flex flex-col gap-[24px] text-pretty rounded-r6 bg-alpha-1 p-2 pb-3">
			<span className="min-w-0 flex flex-col gap-[12px] select-none">
				<span className="flex flex-col gap-1.25">
					<span className="flex items-start gap-2">
						<MaybeShimmer
							active={running}
							className={`flex-1 min-w-0 text-body break-words text-balance ${running ? "text-primary" : "text-ink-muted"}`}
						>
							{title}
						</MaybeShimmer>
						{!running && timer !== null && (
							<span
								className="shrink-0 text-footnote text-ink-muted tabular-nums pe-0.75"
								style={BODY_LEADING}
							>
								{timer}
							</span>
						)}
					</span>
					<span className="contents text-footnote text-ink-muted [overflow-wrap:anywhere]">
						<span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.75">
							<span className={running ? "text-secondary" : undefined}>Workflow</span>
							{!running && (
								<span className={status === "failed" ? "text-danger" : undefined}>
									{RUN_STATUS_LABELS[status]}
								</span>
							)}
							{running && timer !== null && <span className="tabular-nums">{timer}</span>}
						</span>
						{(agentTotal > 0 || totalTokens !== null) && (
							<span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.75">
								{agentTotal > 0 && <AgentCount total={agentTotal} muted={!running} />}
								{totalTokens !== null && (
									<span>
										{running ? (
											<span className="text-secondary">{formatTokenCount(totalTokens)}</span>
										) : (
											formatTokenCount(totalTokens)
										)}{" "}
										tokens
									</span>
								)}
							</span>
						)}
					</span>
				</span>
				{description !== "" && description !== title && (
					<span className="block text-footnote text-ink-muted break-words" style={BODY_LEADING}>
						{description}
					</span>
				)}
				{summary !== undefined && (status === "failed" || status === "stopped") && (
					<SummaryRegion status={status} summary={summary} />
				)}
			</span>
			{model !== undefined && model.phases.length > 0 && (
				<div className="flex flex-col gap-g5">
					<span className={`text-footnote font-medium ${running ? "text-primary" : "text-ink-muted"}`}>
						Phases
					</span>
					<ul role="list" className="flex flex-col">
						{model.phases.map((phase) => (
							<PhaseRow
								key={phase.index}
								phase={phase}
								status={status}
								anticipate={running && phase.status !== "done"}
								now={now}
							/>
						))}
					</ul>
				</div>
			)}
		</div>
	);
}
