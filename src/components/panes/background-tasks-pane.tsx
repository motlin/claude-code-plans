import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import
{
	type ReactElement,
	type ReactNode,
	type RefObject,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import {type BackgroundTaskStop, useStoppingTaskIds} from "../../hooks/use-background-task-stop";
import {type LoopStop, useLoopStopAnnouncement, useStoppingLoops} from "../../hooks/use-loop-stop";
import {useNow} from "../../hooks/use-now";
import type {SessionWorkflowRun} from "../../lib/api/session-workflow-runs";
import {taskOutputQueryOptions} from "../../lib/api/task-output";
import
{
	type BackgroundTaskFocus,
	onBackgroundTaskFocusRequest,
	openTaskRows,
	pushTaskAgent,
	setFinishedExpanded,
	setTaskRowsOpen,
	takePendingBackgroundTaskFocus,
	type TaskRowOpen,
	useFinishedExpanded,
	useOpenTaskRows,
} from "../../lib/background-task-focus";
import
{
	type BackgroundTask,
	type BackgroundTaskGroups,
	type BackgroundTaskStatusText,
	backgroundTaskStatus,
} from "../../lib/background-tasks";
import
{
	currentOpenRows,
	familyTasks,
	finishedFoldKey,
	foldChildren,
	isLive,
	type TaskFamily,
	type TaskFamilyGroups,
	taskFamilyGroups,
} from "../../lib/background-task-families";
import {loopCountdown} from "../../lib/elapsed-format";
import
{
	formatNextRun,
	loopCronChip,
	loopNextRunText,
	loopsByNextRun,
	loopTitle,
	type SessionLoop,
} from "../../lib/routines";
import {BackgroundTaskStopButton, STOP_REQUESTED_LABEL, STOPPING_LABEL} from "../background-task-stop-button";
import {CommandTokens} from "../tool-renderers/bash-renderer";
import {AnsiText} from "../tool-renderers/shared";
import {Icon} from "../ui/icon";
import {OverflowTooltip} from "../ui/overflow-tooltip";
import {nonEmpty} from "../../lib/non-empty";
import {type ArtifactWordLink, plainSegmentsText, taskDescriptionSegments} from "../../lib/task-description-segments";
import {TaskDescriptionLinks, TEXT_LINK} from "../task-event-run-row";
import {useOptionalPaneHost} from "./pane-host-context";
import {WorkflowTaskCard} from "./workflow-task-card";
import {BOX_ROOM_SCROLL_CLASS} from "./pane-classes";

const NO_WORKFLOW_RUNS: readonly SessionWorkflowRun[] = [];
const NO_LOOPS: readonly SessionLoop[] = [];

/** Upstream `gap-xs` (8px): between a section's heading, rows and pieces. */
const GAP_XS = "gap-g6";
/** Upstream `KL`'s heading. */
const SECTION_HEADING = "flex min-h-5 min-w-0 items-center text-footnote text-muted-as-secondary";
/**
 * Upstream `IC`: a task's rounded fill-card piece, on the same --cds-fill-card as the workflow card (3.5% / 3% wash
 * ink). A family draws two, its row's and its tasks', rounded only at their outer ends.
 */
const PIECE =
{
	only: "relative flex min-w-0 flex-col rounded-t-[10px] rounded-b-[10px] bg-fill-card",
	first: "relative flex min-w-0 flex-col rounded-t-[10px] bg-fill-card",
	last: "relative flex min-w-0 flex-col rounded-b-[10px] bg-fill-card",
} as const;
/** Upstream `RC.first`: the 44px row around the 36px opener. */
const ROW = "group/row relative flex h-11 min-w-0 items-center px-1.5 scroll-mb-24";
/** Upstream `RC.inner`: a nested task's row, no taller than its opener. */
const NESTED_ROW = "group/row relative flex h-9 min-w-0 items-center px-1.5 scroll-mb-24";
/** Upstream's list item around each task: the first one clears the sticky heading when scrolled to. */
const LIST_ITEM = "first:scroll-mt-7";
/** Upstream `zC`: the opener's box, at the row's `--task-step` indent. */
const OPENER =
	"flex h-9 w-full min-w-0 items-center gap-g6 rounded ps-[calc(var(--task-step,0)*1.25rem+0.375rem)] pe-1.5 text-start";
/** Upstream `tw`: the ink of a nested row, a family's toggle and a section's "Show more" line. */
const NESTED_TEXT = "text-footnote text-muted-as-secondary";
/** Upstream `VC`: the opener's hover, focus and press paint, only when it is a button. */
const OPENER_ACTION =
	"cursor-pointer hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-hidden active:bg-alpha-2 not-touch:group-has-[[data-task-stop]:hover]/row:bg-fill-ghost-hover";
/** Upstream `GC` + `ew`: the title line, medium weight in the Running section. */
const LABEL = "flex min-w-0 flex-1 items-center gap-1 text-start";
/**
 * Upstream's toggles inside a family, `zC` + `tw` + `VC` in a row. The family's own grows when its counts wrap; its
 * "N finished" fold (`Cw`) stays one line.
 */
const FAMILY_TOGGLE =
{
	wrapping:
	{
		row: "group/row relative flex h-auto min-h-9 min-w-0 items-center px-1.5",
		button: `flex h-auto min-h-9 w-full min-w-0 items-center gap-g6 rounded ps-[calc(var(--task-step,0)*1.25rem+0.375rem)] pe-1.5 py-1 text-start ${NESTED_TEXT} ${OPENER_ACTION}`,
		label: "flex min-w-0 flex-1 items-start gap-1 text-start",
	},
	line:
	{
		row: "group/row relative flex h-9 min-w-0 items-center px-1.5",
		button: `${OPENER} ${NESTED_TEXT} ${OPENER_ACTION}`,
		label: LABEL,
	},
} as const;
/** Upstream `WC` + `nw`: the disclosure caret's box. */
const CARET = "flex h-[1lh] w-4 shrink-0 items-center justify-center text-ink-muted";
/** Upstream's cds Collapsible caret motion: a 60ms turn, none under reduced motion. */
const CARET_ICON_MOTION = "transition-transform duration-fast motion-reduce:transition-none";
/** Upstream `gw`: the trailing status column. */
const STATUS = "shrink-0 text-end text-footnote text-muted-as-secondary tabular-nums";
/** Upstream `HC`: the Stop's slot over the row's end. */
const STOP_SLOT = "absolute inset-y-0 end-0 flex w-10 items-center justify-end pe-3";
/** Upstream `mx` + `Px.first`: a loop's Stop keeps to its first 44px, beside the title line. */
const LOOP_STOP_SLOT = "absolute top-0 end-0 flex h-11 w-10 items-center justify-end pe-3";
/** Upstream `QC`: content under the row, indented one step past the row's own. */
const UNDER_ROW = "ps-[calc(var(--task-step,0)*1.25rem+0.75rem)]";
/**
 * Upstream `oL`: the open row's detail, its pieces `gap-xs` apart; `[&>div]:leading-5` sets the notes' 20px lines.
 * Within a family it ends in upstream's smaller `pb-sm`.
 */
const DETAIL = `flex flex-col gap-g6 pe-p8 pb-p8 ${UNDER_ROW} select-text [&>div]:leading-5`;
const FAMILY_DETAIL = `flex flex-col gap-g6 pe-p8 pb-sm ${UNDER_ROW} select-text [&>div]:leading-5`;
/** Upstream's cds horizontal Separator between the command and its output. */
const SEPARATOR = "h-px w-stretch shrink-0 bg-border";
/** Upstream `iL`: the detail's plain, height-capped pres. */
const TASK_PRE =
	"max-h-[200px] overflow-y-auto rounded-sm font-mono text-code leading-5 text-muted-as-secondary focus-visible:shadow-focus focus-visible:outline-hidden whitespace-pre-wrap break-all";
const NOTE = "text-footnote text-muted-as-secondary";
const SUMMARY = "text-footnote text-secondary whitespace-pre-wrap break-words";
const SHOW_MORE =
	"flex min-h-6.5 w-full min-w-0 cursor-pointer items-center rounded px-p5 text-start text-muted-as-secondary hover:text-primary focus-visible:shadow-focus focus-visible:outline-hidden";
/** Upstream `Zw`: rows shown before "Show more", in a section and in a family. */
const LIST_LIMIT = 10;
/** Upstream: rows each "Show more" adds. */
const LIST_PAGE = 100;
/** Upstream `aL`: how far above the bottom the user must scroll before output stops following its tail. */
const TAIL_SLACK = 16;
/** Tasks whose output the user scrolled up from, so a re-render doesn't yank them back to the tail. */
const scrolledUpTasks = new Map<string, boolean>();

function taskTypeOf(task: BackgroundTask): string
{
	return task.kind === "bash" ? "local_bash" : task.kind;
}

/**
 * Upstream's row title `F`: the description's plain text (link words kept, URLs dropped) when it
 * names an artifact, else the description, command or id; plus the first artifact link, which
 * upstream draws as a separate "View artifact" row.
 */
function taskTitle(task: BackgroundTask):
{
	title: string;
	artifact: ArtifactWordLink | undefined;
}
{
	const description = nonEmpty(task.description);
	const segments = description === undefined ? undefined : taskDescriptionSegments(description, taskTypeOf(task));
	if (segments === undefined)
	{
		return {
			title: description ?? nonEmpty(task.command) ?? task.id,
			artifact: undefined,
		};
	}
	return {
		title: plainSegmentsText(segments),
		artifact: segments.find((segment) => typeof segment !== "string"),
	};
}

/** Upstream `gL`: shell and monitor tasks open onto their output, others only when they carry a distinct summary. */
function isExpandable(task: BackgroundTask): boolean
{
	if (task.kind === "bash" || task.kind === "monitor") return true;
	const summary = nonEmpty(task.summary);
	return summary !== undefined && summary !== task.description;
}

function Caret({open}: {open: boolean})
{
	return (
		<span data-task-caret="" className={CARET}>
			<Icon
				name="CaretDown"
				size="sm"
				aria-hidden="true"
				className={open ? CARET_ICON_MOTION : `${CARET_ICON_MOTION} -rotate-90 page-rtl:rotate-90`}
			/>
		</span>
	);
}

/**
 * Upstream `aL`: an output pre that follows its tail as it grows, unless the user scrolled up more than 16px
 * or is selecting inside it. A finished task's trailing newline is trimmed.
 */
function OutputRegion({task, title, output}: {task: BackgroundTask; title: string; output: string})
{
	const ref = useRef<HTMLPreElement>(null);
	const shown = task.status === "running" ? output : output.replace(/\n$/, "");
	useLayoutEffect(() =>
	{
		const pre = ref.current;
		if (pre === null || scrolledUpTasks.get(task.id) === true) return;
		const selection = document.getSelection();
		if (selection !== null && !selection.isCollapsed && pre.contains(selection.anchorNode)) return;
		pre.scrollTop = pre.scrollHeight;
	}, [shown, task.id]);
	return (
		<pre
			ref={ref}
			// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- upstream's scrollable output region takes focus so it scrolls by keyboard
			tabIndex={0}
			role="region"
			aria-label={`Output for ${title}`}
			onScroll={(event) =>
			{
				const pre = event.currentTarget;
				scrolledUpTasks.set(task.id, pre.scrollHeight - pre.scrollTop - pre.clientHeight > TAIL_SLACK);
			}}
			className={TASK_PRE}
		>
			<AnsiText content={shown} />
		</pre>
	);
}

/** Output the transcript itself carries: TaskOutput reads, Monitor events, or an agent's result; else its summary or a note. */
function InlineOutput({task, title}: {task: BackgroundTask; title: string})
{
	if (task.output !== null) return <OutputRegion task={task} title={title} output={task.output} />;
	const summary = nonEmpty(task.summary);
	if (summary !== undefined && summary !== task.description)
	{
		const segments = taskDescriptionSegments(summary, taskTypeOf(task));
		return (
			<div className={SUMMARY}>
				{segments === undefined ? summary : <TaskDescriptionLinks segments={segments} />}
			</div>
		);
	}
	return <div className={NOTE}>{task.status === "running" ? "No output yet" : "No output captured."}</div>;
}

/**
 * The tail of the CLI's output file, fetched only while the card is open and
 * re-read while the task runs.
 */
function OutputFile({
	sessionId,
	file,
	task,
	title,
}: {
	sessionId: string;
	file: string;
	task: BackgroundTask;
	title: string;
})
{
	const {data, isError} = useQuery(taskOutputQueryOptions(sessionId, file, task.status === "running"));
	if (isError || data?.status === "missing")
	{
		return task.output === null ? (
			<div className={NOTE}>Output unavailable</div>
		) : (
			<InlineOutput task={task} title={title} />
		);
	}
	if (data === undefined) return <div className={NOTE}>Loading output…</div>;
	return (
		<>
			{data.truncated && <div className={NOTE}>Showing the last 64 KB of output.</div>}
			<OutputRegion task={task} title={title} output={data.output} />
		</>
	);
}

/** Upstream `oL`: the open row's command and output, one step in from the row. */
function TaskDetail({
	task,
	title,
	sessionId,
	step,
	inFamily,
}: {
	task: BackgroundTask;
	title: string;
	sessionId: string | undefined;
	step: number;
	inFamily: boolean;
})
{
	return (
		<div
			className={inFamily ? FAMILY_DETAIL : DETAIL}
			style={
			{
				"--task-step": step,
			}}
		>
			{task.command !== null && (
				<pre
					dir="ltr"
					// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- upstream's scrollable command region takes focus so it scrolls by keyboard
					tabIndex={0}
					role="region"
					aria-label={`Command for ${title}`}
					className={TASK_PRE}
				>
					<span aria-hidden="true" className="select-none">
						$&nbsp;
					</span>
					<CommandTokens command={task.command} />
				</pre>
			)}
			{task.command !== null && (
				<div
					role="separator"
					aria-orientation="horizontal"
					data-orientation="horizontal"
					className={SEPARATOR}
				/>
			)}
			{sessionId !== undefined && task.outputFile !== null && task.kind !== "agent" ? (
				<OutputFile sessionId={sessionId} file={task.outputFile} task={task} title={title} />
			) : (
				<InlineOutput task={task} title={title} />
			)}
		</div>
	);
}

/** Upstream `ym` at a row's end: the caret of an agent's row, which opens its transcript. */
function TranscriptCaret()
{
	return (
		<span className="shrink-0 text-ink-muted flex">
			<Icon
				name="CaretRight"
				customSize={14}
				className="transition-transform duration-fast motion-reduce:transition-none"
			/>
		</span>
	);
}

/** Upstream `hF`: how long until a Monitor times out, gone in its last second. */
function StopsIn({stopsAt, now}: {stopsAt: number; now: number})
{
	const remaining = stopsAt - now;
	if (remaining < 1000) return null;
	return <span className="tabular-nums">{`Stops in ${loopCountdown(remaining)}`}</span>;
}

/** A caret and its text in a row of a family's piece, showing and hiding the rows after it. */
function FamilyDisclosure({
	layout,
	step,
	open,
	onToggle,
	children,
}: {
	layout: keyof typeof FAMILY_TOGGLE;
	step: number;
	open: boolean;
	onToggle: () => void;
	children: ReactNode;
})
{
	const classes = FAMILY_TOGGLE[layout];
	return (
		<div
			className={classes.row}
			style={
			{
				"--task-step": step,
			}}
		>
			<button
				type="button"
				data-task-opener=""
				aria-expanded={open}
				onClick={onToggle}
				className={classes.button}
			>
				<span className={classes.label}>
					<Caret open={open} />
					{children}
				</span>
			</button>
		</div>
	);
}

/**
 * Upstream's family toggle: how many tasks the agent launched, how many of them run (left out while the agent itself
 * runs) and how many failed.
 */
function FamilyToggle({family, open, onToggle}: {family: TaskFamily; open: boolean; onToggle: () => void})
{
	const count = family.children.length;
	const running = family.children.filter((task) => task.status === "running").length;
	const failed = family.children.filter((task) => task.status === "failed").length;
	return (
		<FamilyDisclosure layout="wrapping" step={0} open={open} onToggle={onToggle}>
			<span className="min-w-0">
				{count === 1 ? "1 task" : `${count} tasks`}
				{family.task.status !== "running" && running > 0 && `, ${running} running`}
				{failed > 0 && (
					<>
						{", "}
						<span className="text-danger">{`${failed} failed`}</span>
					</>
				)}
			</span>
		</FamilyDisclosure>
	);
}

/**
 * Upstream `tT` + `xf`: the first `limit` families plus any later one that must stay, in order, and the Show more /
 * Show less toggle when that leaves some out. Running families, the first page of failed ones and those holding a
 * touched row stay. Showing more moves focus to the first row it adds.
 */
function useFamilyPages(families: readonly TaskFamily[], limit: number, isTouched: (task: BackgroundTask) => boolean)
{
	const failed = new Set(
		families.filter((family) => familyTasks(family).some((task) => task.status === "failed")).slice(0, LIST_PAGE),
	);
	const keep = (family: TaskFamily) => isLive(family) || failed.has(family) || familyTasks(family).some(isTouched);
	const listRef = useRef<HTMLDivElement>(null);
	const [extra, setExtra] = useState(0);
	const [revealFrom, setRevealFrom] = useState<string | null>(null);
	const overflows = families.some((family, index) => index >= limit && !keep(family));
	if (extra > 0 && !overflows) setExtra(0);
	const shown = families.filter((family, index) => index < limit + extra || keep(family));
	const allShown = shown.length === families.length;

	useEffect(() =>
	{
		if (revealFrom === null) return;
		listRef.current
			?.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(revealFrom)}"] [data-task-opener]`)
			?.focus();
		setRevealFrom(null);
	}, [revealFrom]);

	const toggle = overflows ? (
		<button
			// A fresh button per label, like upstream's Show more / Show less pair.
			key={allShown ? "less" : "more"}
			type="button"
			aria-expanded={allShown}
			onKeyDown={(event) =>
			{
				if (event.key === "Enter" && event.repeat) event.preventDefault();
			}}
			onClick={() =>
			{
				const firstHidden = families.find((family) => !shown.includes(family));
				setExtra(firstHidden === undefined ? 0 : extra + LIST_PAGE);
				if (firstHidden !== undefined) setRevealFrom(firstHidden.task.id);
			}}
			className={SHOW_MORE}
		>
			<span className="min-w-0 truncate">{allShown ? "Show less" : "Show more"}</span>
		</button>
	) : null;
	return {
		listRef,
		shown,
		toggle,
	};
}

/** Upstream `tT` nested: a family's rows at one indent, a page at a time. Under a closed fold only the kept rows show. */
function NestedRows({
	tasks,
	step,
	folded = false,
	isTouched,
	renderNested,
}: {
	tasks: readonly BackgroundTask[];
	step: number;
	folded?: boolean;
	isTouched: (task: BackgroundTask) => boolean;
	renderNested: (family: TaskFamily, step: number) => ReactElement;
})
{
	const families = tasks.map((task) => (
	{
		task,
		children: [],
	}));
	const {listRef, shown, toggle} = useFamilyPages(families, folded ? 0 : LIST_LIMIT, isTouched);
	return (
		<div ref={listRef} className="contents">
			{shown.map((family) => renderNested(family, step))}
			{!folded && toggle !== null && (
				<div
					className={`${FAMILY_TOGGLE.line.row} ${NESTED_TEXT}`}
					style={
					{
						"--task-step": step,
					}}
				>
					<div className="ps-[calc(var(--task-step,0)*1.25rem)]">{toggle}</div>
				</div>
			)}
		</div>
	);
}

/**
 * Upstream's task row `_L`: a rounded fill-card piece around a 44px row whose 36px opener holds the caret, the title
 * and the trailing status; an open row shows its detail inside the piece. An agent's row opens its transcript instead. A
 * family's head never opens itself: a second piece holds the toggle for its detail and its nested rows, which draw no
 * piece of their own. While the family runs, its finished rows sit one step further in, behind an "N finished" toggle.
 */
function BackgroundTaskRow({
	family,
	step,
	renderNested,
	isTouched,
	sessionId,
	inRunning,
	expanded,
	onToggle,
	onOpenTranscript,
	finishedExpanded,
	onToggleFinished,
	stop,
	stopping,
}: {
	family: TaskFamily;
	/** The row's indent; past 0, it is drawn inside another task's family. */
	step: number;
	renderNested: (family: TaskFamily, step: number) => ReactElement;
	/** Whether the user toggled or focused a row, which keeps it shown past its list's limit. */
	isTouched: (task: BackgroundTask) => boolean;
	sessionId: string | undefined;
	inRunning: boolean;
	expanded: boolean;
	onToggle: () => void;
	/** Opens an agent's transcript; null when there is none to open. */
	onOpenTranscript: (() => void) | null;
	/** Whether a live family's "N finished" fold is open. */
	finishedExpanded: boolean;
	onToggleFinished: () => void;
	/** Upstream's `onStop`; null when the session can't take writes. */
	stop: BackgroundTaskStop | null;
	stopping: boolean;
})
{
	const {task, children} = family;
	const titleId = useId();
	const {title, artifact} = taskTitle(task);
	const isHead = children.length > 0;
	const hasDetail = onOpenTranscript === null && isExpandable(task);
	const expandable = !isHead && hasDetail;
	const action = onOpenTranscript ?? (expandable ? onToggle : null);
	const nested = step > 0;
	const {shown, folded} = foldChildren(family);
	const openerClass = `${OPENER} ${nested ? NESTED_TEXT : "text-body"}`;
	const labelInk = `${inRunning || task.status === "running" ? "text-body-medium" : "text-body"} text-primary`;
	// A running task's clock ticks each second.
	const now = useNow(task.status === "running");
	const stoppable = task.status === "running" && stop !== null;
	// Upstream: a stopping row's status reads "Stopping…" in place of its elapsed time.
	const status: BackgroundTaskStatusText | null =
		stopping && task.status === "running"
			?
				{
					text: STOPPING_LABEL,
					tone: "plain",
					hideNarrow: false,
				}
			: backgroundTaskStatus(task, now);
	// Upstream renders a failed or stopped task's summary inline on touch, where there is no tooltip.
	const inlineSummary = task.status === "failed" || task.status === "stopped" ? nonEmpty(task.summary) : undefined;
	const label = (
		<span className={nested ? LABEL : `${LABEL} ${labelInk}`}>
			{expandable && <Caret open={expanded} />}
			<span id={titleId} data-task-title="" className="flex min-w-0">
				<OverflowTooltip className="min-w-0">{title}</OverflowTooltip>
			</span>
			{onOpenTranscript !== null && <TranscriptCaret />}
		</span>
	);
	const stopsInColumn = task.status === "running" && task.stopsAt !== null && (
		<span className={`${STATUS} @max-[296px]:hidden`}>
			<StopsIn stopsAt={task.stopsAt} now={now} />
		</span>
	);
	const statusColumn = status !== null && (
		<span className={STATUS}>
			<span className={status.tone === "danger" ? "text-danger" : status.hideNarrow ? "@max-[296px]:hidden" : ""}>
				{status.text}
			</span>
		</span>
	);
	const detail = (
		<TaskDetail task={task} title={title} sessionId={sessionId} step={step + 1} inFamily={nested || isHead} />
	);
	const row = (
		<>
			<div
				data-task-line=""
				className={nested ? NESTED_ROW : ROW}
				style={
				{
					"--task-step": step,
				}}
			>
				{action === null ? (
					<div data-background-task="" className={`${openerClass}${stoppable ? " pe-9.5" : ""}`}>
						{label}
						{stopsInColumn}
						{statusColumn}
					</div>
				) : (
					<button
						type="button"
						data-background-task=""
						data-task-opener=""
						aria-expanded={expandable ? expanded : undefined}
						onClick={action}
						className={`${openerClass}${stoppable ? " pe-9.5" : ""} ${OPENER_ACTION}`}
					>
						{label}
						{stopsInColumn}
						{statusColumn}
					</button>
				)}
				{stoppable && (
					<span
						{...(action === null
							? {}
							:
								{
									"data-task-stop": "",
								})}
						className={STOP_SLOT}
					>
						<BackgroundTaskStopButton
							variant="secondary"
							busy={stopping}
							describedBy={titleId}
							onStop={() =>
							{
								stop.stop(task);
							}}
						/>
					</span>
				)}
			</div>
			{artifact !== undefined && (
				<div
					data-task-artifact-row=""
					className={`${UNDER_ROW} pe-md flex min-h-5 items-center pb-sm text-footnote`}
					style={
					{
						"--task-step": expandable ? step + 1 : step,
					}}
				>
					<a href={artifact.href} target="_blank" rel="noreferrer" className={`shrink-0 ${TEXT_LINK}`}>
						View artifact
					</a>
				</div>
			)}
			{inlineSummary !== undefined && (
				<div
					data-background-task-summary=""
					style={
					{
						"--task-step": step,
					}}
					className={`hidden truncate pe-p6 pb-p5 ${UNDER_ROW} text-body text-secondary [@media(pointer:coarse)]:block`}
				>
					{inlineSummary}
				</div>
			)}
			{expandable && expanded && detail}
		</>
	);
	if (nested) return <div className="flex min-w-0 flex-col">{row}</div>;
	return (
		<div
			{...(isHead
				?
					{
						role: "group",
						"aria-label": title,
					}
				: {})}
			className="flex min-w-0 flex-col gap-0.5"
		>
			<div data-task-piece="" className={isHead ? PIECE.first : PIECE.only}>
				{row}
			</div>
			{isHead && (
				<div data-task-piece="" className={PIECE.last}>
					<FamilyToggle family={family} open={expanded} onToggle={onToggle} />
					{expanded && hasDetail && detail}
					{expanded && (
						<NestedRows tasks={shown} step={step + 1} isTouched={isTouched} renderNested={renderNested} />
					)}
					{expanded && folded.length > 0 && (
						<FamilyDisclosure
							layout="line"
							step={step + 1}
							open={finishedExpanded}
							onToggle={onToggleFinished}
						>
							{`${folded.length} finished`}
						</FamilyDisclosure>
					)}
					{expanded && (
						<NestedRows
							// Upstream: closing the fold forgets the pages it showed.
							key={String(finishedExpanded)}
							tasks={folded}
							step={step + 2}
							folded={!finishedExpanded}
							isTouched={isTouched}
							renderNested={renderNested}
						/>
					)}
				</div>
			)}
		</div>
	);
}

/** The run a workflow task launched: by its harness task id, else by any of the run's launches. */
function runOf(task: BackgroundTask, runs: readonly SessionWorkflowRun[]): SessionWorkflowRun | undefined
{
	return (
		runs.find((run) => run.taskId === task.id) ??
		(task.toolUseId === null ? undefined : runs.find((run) => run.toolUseIds.includes(task.toolUseId ?? "")))
	);
}

/** Upstream's section body: each family's tasks in `display: contents` wrappers, then the Show more / Show less toggle. */
function TaskCards({
	families,
	sessionId,
	inRunning,
	openRows,
	setRowOpen,
	workflowRuns,
	keepIds,
	stop,
	stoppingIds,
}: {
	families: readonly TaskFamily[];
	sessionId: string | undefined;
	inRunning: boolean;
	openRows: ReadonlyMap<string, boolean>;
	setRowOpen: (taskId: string, open: TaskRowOpen) => void;
	workflowRuns: readonly SessionWorkflowRun[];
	/** Rows kept past the limit besides running, failed and toggled ones: the focus target and the keyboard-focused row. */
	keepIds: ReadonlySet<string>;
	stop: BackgroundTaskStop | null;
	stoppingIds: ReadonlySet<string>;
})
{
	const hosted = useOptionalPaneHost() !== null;
	const isTouched = (task: BackgroundTask) => openRows.has(task.id) || keepIds.has(task.id);
	const {listRef, shown, toggle} = useFamilyPages(families, LIST_LIMIT, isTouched);

	const renderTask = (family: TaskFamily, step: number, parent: TaskFamily | null): ReactElement =>
	{
		const {task} = family;
		const expanded = openRows.get(task.id) === true;
		const foldKey = finishedFoldKey(task.id);
		const finishedExpanded = openRows.get(foldKey) === true;
		return (
			<div key={task.id} data-task-id={task.id} className="contents">
				{task.kind === "workflow" ? (
					<WorkflowTaskCard task={task} run={runOf(task, workflowRuns)} />
				) : (
					<BackgroundTaskRow
						family={family}
						step={step}
						renderNested={(child, childStep) => renderTask(child, childStep, family)}
						isTouched={isTouched}
						sessionId={sessionId}
						inRunning={inRunning}
						expanded={expanded}
						onToggle={() =>
						{
							// Upstream: a press on a row of an ended family keeps that family open.
							if (parent !== null && !isLive(parent)) setRowOpen(parent.task.id, true);
							setRowOpen(task.id, !expanded && (isLive(family) ? "whileRunning" : true));
						}}
						onOpenTranscript={
							task.kind === "agent" && sessionId !== undefined && hosted
								? () =>
									{
										if (parent !== null) setRowOpen(parent.task.id, true);
										pushTaskAgent(
											sessionId,
											{
												id: task.id,
												description: taskTitle(task).title,
											},
										);
									}
								: null
						}
						finishedExpanded={finishedExpanded}
						onToggleFinished={() =>
						{
							setRowOpen(foldKey, !finishedExpanded);
						}}
						stop={stop}
						stopping={stoppingIds.has(task.id)}
					/>
				)}
			</div>
		);
	};

	return (
		<div ref={listRef} data-task-list="">
			<div role="list" className={`@container flex flex-col ${GAP_XS}`}>
				{shown.map((family) => (
					<div key={family.task.id} role="listitem" className={LIST_ITEM}>
						{renderTask(family, 0, null)}
					</div>
				))}
			</div>
			{toggle !== null && <div className={`ps-xs pt-xs ${NESTED_TEXT}`}>{toggle}</div>}
		</div>
	);
}

/** Upstream `SF`'s Stop label. */
function loopStopLabel(loop: SessionLoop, stopping: boolean): string
{
	if (stopping) return "Stop requested. Claude will cancel it.";
	return loop.recurring ? "Stop this loop" : "Stop this scheduled prompt";
}

/**
 * Upstream `SF` on its `bF` row: a loop's prompt and next run, over its schedule. A press on its Stop moves focus from
 * the button to the row.
 */
function LoopRow({
	loop,
	now,
	stop,
	stopping,
}: {
	loop: SessionLoop;
	now: number;
	stop: LoopStop | null;
	stopping: boolean;
})
{
	const rowRef = useRef<HTMLDivElement>(null);
	const title = loopTitle(loop);
	const next = loopNextRunText(loop, now);
	const chip = loopCronChip(loop);
	const onceAt = loop.recurring || chip !== null ? null : loop.nextRunAt;
	return (
		<div data-task-piece="" className={PIECE.only}>
			<div
				ref={rowRef}
				tabIndex={-1}
				role="group"
				aria-label={`${loop.recurring ? "Loop" : "Once"}: ${title}`}
				className={`flex min-w-0 flex-col py-md pe-md ${UNDER_ROW} outline-none select-text`}
			>
				<span className={`flex min-h-5 min-w-0 items-baseline gap-g6${stop === null ? "" : " pe-8"}`}>
					<span className="min-w-0 flex-1 break-words text-body-medium text-primary">{title}</span>
					<span role="status" className="sr-only">
						{stopping && STOP_REQUESTED_LABEL}
					</span>
					<span className={`${STATUS} empty:hidden`}>
						{stopping ? (
							<span aria-hidden="true">{STOP_REQUESTED_LABEL}</span>
						) : (
							next !== null && <span className="tabular-nums">{next}</span>
						)}
					</span>
				</span>
				{stop !== null && (
					<span className={LOOP_STOP_SLOT}>
						<BackgroundTaskStopButton
							variant="secondary"
							busy={stopping}
							label={loopStopLabel(loop, stopping)}
							onStop={() =>
							{
								const row = rowRef.current;
								if (stop.stop(loop) && row?.contains(document.activeElement) === true)
									row.focus(
										{
											preventScroll: true,
										},
									);
							}}
						/>
					</span>
				)}
				<span
					className={`flex min-h-5 min-w-0 flex-wrap items-center gap-x-g6 gap-y-0 ${NOTE} [overflow-wrap:anywhere]`}
				>
					<span>{onceAt === null ? (loop.humanSchedule ?? loop.cron) : formatNextRun(onceAt, now)}</span>
					{chip !== null && (
						<bdi dir="ltr" className="inline-block max-w-full text-muted-as-secondary">
							{chip}
						</bdi>
					)}
				</span>
			</div>
		</div>
	);
}

/** The session's loops, their countdowns ticking together. */
function LoopRows({
	loops,
	stop,
	stopping,
}: {
	loops: readonly SessionLoop[];
	stop: LoopStop | null;
	stopping: ReadonlyMap<string, SessionLoop>;
})
{
	const now = useNow();
	return (
		<div role="list" className={`flex flex-col ${GAP_XS}`}>
			{loopsByNextRun(loops, now).map((loop) => (
				<div key={loop.id} role="listitem">
					<LoopRow loop={loop} now={now} stop={stop} stopping={stopping.has(loop.id)} />
				</div>
			))}
		</div>
	);
}

/**
 * Finished-open and per-row open state: the session's in-memory store (kept
 * across pane remounts until reload, like upstream), or component state when
 * there is no session.
 */
function usePaneViewState(sessionId: string | undefined)
{
	const sessionFinished = useFinishedExpanded(sessionId);
	const sessionRows = useOpenTaskRows(sessionId);
	const [localFinished, setLocalFinished] = useState<boolean | undefined>(undefined);
	const [localRows, setLocalRows] = useState<ReadonlyMap<string, TaskRowOpen>>(new Map());
	if (sessionId === undefined)
	{
		return {
			finishedExpanded: localFinished,
			setFinished: setLocalFinished,
			openRows: localRows,
			setRowOpen: (taskId: string, open: TaskRowOpen) =>
			{
				setLocalRows((rows) => new Map(rows).set(taskId, open));
			},
		};
	}
	return {
		finishedExpanded: sessionFinished,
		setFinished: (open: boolean) =>
		{
			setFinishedExpanded(sessionId, open);
		},
		openRows: sessionRows,
		setRowOpen: (taskId: string, open: TaskRowOpen) =>
		{
			setTaskRowsOpen(sessionId, [taskId], open);
		},
	};
}

/**
 * Upstream's tasks-pane focus: a requested task (and the family it nests in, and, when
 * finished, the Finished section) opens, then after the commit, in a frame, the row scrolls
 * to the top of the pane. Keyboard focus stays where it was.
 */
function useTaskFocusRequests(
	sessionId: string | undefined,
	families: TaskFamilyGroups,
	rootRef: RefObject<HTMLDivElement | null>,
)
{
	const familiesRef = useRef(families);
	familiesRef.current = families;
	const [scrollTarget, setScrollTarget] = useState<
	{
		taskId: string;
	} | null>(null);

	useEffect(() =>
	{
		if (sessionId === undefined) return undefined;
		const handle = ({taskId}: BackgroundTaskFocus) =>
		{
			if (taskId === undefined) return;
			const {running, finished} = familiesRef.current;
			const holdsTask = (family: TaskFamily) => familyTasks(family).some((task) => task.id === taskId);
			const family = [...running, ...finished].find(holdsTask);
			const pinned = family !== undefined && openTaskRows(sessionId).get(family.task.id) === true;
			// Upstream: a closed "N finished" fold stays closed; it still shows its open rows.
			setTaskRowsOpen(sessionId, [taskId], true);
			// Upstream: a running family opened this way still folds when it ends, unless the user had pinned it open.
			if (family !== undefined)
				setTaskRowsOpen(sessionId, [family.task.id], isLive(family) && !pinned ? "whileRunning" : true);
			if (finished.some(holdsTask)) setFinishedExpanded(sessionId, true);
			setScrollTarget(
				{
					taskId,
				},
			);
		};
		const pending = takePendingBackgroundTaskFocus(sessionId);
		if (pending !== null) handle(pending);
		return onBackgroundTaskFocusRequest(sessionId, handle);
	}, [sessionId]);

	useEffect(() =>
	{
		if (scrollTarget === null) return undefined;
		const frame = requestAnimationFrame(() =>
		{
			// The wrapper is `display: contents`, so upstream scrolls its row.
			rootRef.current
				?.querySelector(`[data-task-id="${CSS.escape(scrollTarget.taskId)}"]`)
				?.firstElementChild?.scrollIntoView(
					{
						block: "start",
					},
				);
		});
		return () =>
		{
			cancelAnimationFrame(frame);
		};
	}, [scrollTarget, rootRef]);
	return scrollTarget?.taskId;
}

/** Upstream `KL`'s heading: "Running" and the muted count. */
function RunningHeading({count}: {count: number})
{
	return (
		<div className="flex">
			<h3 className={SECTION_HEADING}>
				<span className="flex items-center gap-1">
					<span>Running</span>
					<span className="text-ink-muted">{count}</span>
				</span>
			</h3>
		</div>
	);
}

/** Upstream `Yd`: the pane placeholder, centred in the pane. */
/**
 * Upstream's pane body: a focusable group that scrolls with a gutter on one edge only, led by the polite status its
 * loop and server stops announce through.
 */
function PaneScroller({announcement, children}: {announcement: string; children: ReactNode})
{
	return (
		<div
			tabIndex={-1}
			role="group"
			className={`h-full overflow-y-auto scroll-py-2.5 outline-none [scrollbar-gutter:stable] ${BOX_ROOM_SCROLL_CLASS}`}
		>
			<span className="sr-only" role="status">
				{announcement}
			</span>
			{children}
		</div>
	);
}

function EmptyPlaceholder()
{
	return (
		<div className="grid h-full min-h-0 grid-cols-1 grid-rows-1">
			<div className="col-start-1 row-start-1 flex flex-col overflow-y-auto px-p8 text-center before:min-h-2 before:flex-[1_1_12px] before:content-[''] after:min-h-2 after:flex-[1_1_12px] after:content-['']">
				<div className="flex flex-col items-center gap-p6">
					<Icon name="AgentsSimple" size="lg" className="!size-7 text-muted-as-secondary" />
					<p className="max-w-[36ch] text-pretty break-words text-body text-primary">
						Background tasks appear here
					</p>
				</div>
			</div>
		</div>
	);
}

/** The task row holding keyboard focus, which the list limit keeps shown. */
function useFocusedTaskId(rootRef: RefObject<HTMLDivElement | null>): string | undefined
{
	const [focused, setFocused] = useState<string | undefined>(undefined);
	useEffect(() =>
	{
		const root = rootRef.current;
		if (root === null) return undefined;
		const onFocus = (event: FocusEvent) =>
		{
			const row = event.target instanceof Element ? event.target.closest("[data-task-id]") : null;
			setFocused(row?.getAttribute("data-task-id") ?? undefined);
		};
		root.addEventListener("focusin", onFocus);
		return () =>
		{
			root.removeEventListener("focusin", onFocus);
		};
	});
	return focused;
}

/**
 * Upstream's Background tasks pane: a "Running" section, then a collapsible "Finished" one (open by default when
 * nothing runs). The groups arrive without the tasks the header's "Clear finished tasks" dismissed.
 */
export function BackgroundTasksList({
	groups,
	loops = NO_LOOPS,
	subagents,
	sessionId,
	workflowRuns = NO_WORKFLOW_RUNS,
	stop = null,
	loopStop = null,
}: {
	groups: BackgroundTaskGroups;
	/** The session's running loops and scheduled prompts, listed before its running tasks. */
	loops?: readonly SessionLoop[];
	/** The session's workflow runs, whose progress the workflow cards draw. */
	workflowRuns?: readonly SessionWorkflowRun[];
	/** The session whose task output files the cards may read. */
	sessionId?: string;
	/** The session's subagents, linked to their tree/Gantt page. */
	subagents?:
	{
		sessionId: string;
		count: number;
	};
	/** Per-row Stop through the session's live CLI; null (no Stop) when it can't take writes. */
	stop?: BackgroundTaskStop | null;
	/** The same for the loops, by a message that asks Claude to cancel one. */
	loopStop?: LoopStop | null;
})
{
	const stoppingLoops = useStoppingLoops(sessionId ?? "");
	const announcement = useLoopStopAnnouncement(sessionId ?? "");
	const stoppingIds = useStoppingTaskIds(sessionId ?? "");
	const rowStop = sessionId === undefined ? null : stop;
	const families = useMemo(() => taskFamilyGroups(groups), [groups]);
	const {running, finished} = families;
	const runningCount = running.length + loops.length;
	const finishedTasks = finished.flatMap(familyTasks);
	const failedCount = finishedTasks.filter((task) => task.status === "failed").length;
	const subagentCount = subagents?.count ?? 0;
	const {finishedExpanded, setFinished, openRows: recordedRows, setRowOpen} = usePaneViewState(sessionId);
	const openRows = useMemo(
		() => currentOpenRows([...running, ...finished], recordedRows),
		[running, finished, recordedRows],
	);
	// Upstream: the section's own state, else open when nothing runs or while it holds a row left open, even a family
	// that folded as it ended.
	const finishedOpen =
		finishedExpanded ??
		(runningCount === 0 || finishedTasks.some((task) => (recordedRows.get(task.id) ?? false) !== false));
	const rootRef = useRef<HTMLDivElement>(null);
	const focusTarget = useTaskFocusRequests(sessionId, families, rootRef);
	const focusedId = useFocusedTaskId(rootRef);
	const keepIds = new Set([focusTarget, focusedId].filter((id) => id !== undefined));

	if (runningCount === 0 && finished.length === 0 && subagentCount === 0)
		return (
			<PaneScroller announcement={announcement}>
				<EmptyPlaceholder />
			</PaneScroller>
		);
	return (
		<PaneScroller announcement={announcement}>
			<div ref={rootRef} className="flex min-w-[220px] flex-col gap-8 px-p8 py-p8">
				{runningCount > 0 && (
					<section className={`flex flex-col ${GAP_XS}`}>
						<RunningHeading count={runningCount} />
						{loops.length > 0 && <LoopRows loops={loops} stop={loopStop} stopping={stoppingLoops} />}
						{running.length > 0 && (
							<TaskCards
								families={running}
								sessionId={sessionId}
								inRunning
								openRows={openRows}
								setRowOpen={setRowOpen}
								workflowRuns={workflowRuns}
								keepIds={keepIds}
								stop={rowStop}
								stoppingIds={stoppingIds}
							/>
						)}
					</section>
				)}
				{finished.length > 0 && (
					<section className={`flex flex-col ${GAP_XS}`}>
						<h3 className={SECTION_HEADING}>
							<button
								type="button"
								aria-expanded={finishedOpen}
								onClick={() =>
								{
									setFinished(!finishedOpen);
								}}
								className="-mx-1.5 flex min-h-5 min-w-0 cursor-pointer items-center gap-1 rounded px-1.5 hide-focus-ring hover:text-secondary-control focus-visible:shadow-focus focus-visible:outline-hidden"
							>
								<Caret open={finishedOpen} />
								<span>Finished</span>
								<span className="text-ink-muted">{finished.length}</span>
								{failedCount > 0 && (
									<span aria-hidden="false" className="relative flex min-w-0 gap-1">
										<span className="sr-only">, </span>
										<span aria-hidden="true">·</span>
										<span className="truncate text-danger">{failedCount} failed</span>
									</span>
								)}
							</button>
						</h3>
						{finishedOpen && (
							// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- upstream's capture latch: a press on a control inside keeps the section open
							<div
								className="contents"
								onClickCapture={(event) =>
								{
									if (event.target instanceof Element && event.target.closest("button, a") !== null)
										setFinished(true);
								}}
							>
								<TaskCards
									families={finished}
									sessionId={sessionId}
									inRunning={false}
									openRows={openRows}
									setRowOpen={setRowOpen}
									workflowRuns={workflowRuns}
									keepIds={keepIds}
									stop={rowStop}
									stoppingIds={stoppingIds}
								/>
							</div>
						)}
					</section>
				)}
				{subagents !== undefined && subagentCount > 0 && (
					<Link
						to="/session/$id/subagents"
						params={
						{
							id: subagents.sessionId,
						}}
						className="self-start text-caption text-secondary underline-offset-2 hover:text-primary hover:underline"
					>
						{subagentCount} subagent{subagentCount === 1 ? "" : "s"}
					</Link>
				)}
			</div>
		</PaneScroller>
	);
}
