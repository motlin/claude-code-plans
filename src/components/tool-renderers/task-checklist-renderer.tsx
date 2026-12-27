import {type ReactNode, useMemo} from "react";

import {taskChecklist} from "../../lib/task-checklist";
import {MarkdownInline} from "../markdown-view";
import {Icon} from "../ui/icon";
import {Spinner} from "../ui/spinner";
import type {ToolRendererProps} from "./types";

/** Upstream `Td`'s mark slot: one markdown first line tall and 1rem wide. */
const MARK_CLASS =
	"epitaxy-markdown-first-line shrink-0 w-[calc(1rem*var(--cds-rem-scale,1))] flex items-center justify-center";

/** Upstream `Td`: a check (filled and in secondary ink with `mutedDone`), the cds sm Spinner ring in currentColor or a still dots circle, a placeholder ring. */
function StatusMark({
	status,
	mutedDone,
	spin,
	spinnerClassName,
}: {
	status: string;
	mutedDone: boolean;
	spin: boolean;
	spinnerClassName?: string | undefined;
})
{
	if (status === "completed")
	{
		return (
			<span data-find-omitted="" className={`${MARK_CLASS} ${mutedDone ? "text-secondary" : "text-primary"}`}>
				<Icon name={mutedDone ? "CheckCircleFilled" : "Check"} size="sm" aria-hidden />
				<span className="sr-only select-none">done</span>
			</span>
		);
	}
	if (status === "in_progress")
	{
		return (
			<span data-find-omitted="" className={`${MARK_CLASS} text-primary`}>
				{spin ? (
					<>
						<Spinner
							size="sm"
							tone="current"
							className={`text-primary${spinnerClassName === undefined ? "" : ` ${spinnerClassName}`}`}
						/>
						<span className="sr-only select-none">in progress</span>
					</>
				) : (
					<>
						<Icon name="DotsCircle" size="sm" aria-hidden />
						<span className="sr-only select-none">in progress</span>
					</>
				)}
			</span>
		);
	}
	return (
		<span data-find-omitted="" className={MARK_CLASS}>
			<Icon name="Placeholder" size="sm" className="text-secondary" aria-hidden />
			<span className="sr-only select-none">not done</span>
		</span>
	);
}

/** One checklist row: a status (`pending`, `in_progress` or `completed`; anything else reads as pending) and its markdown. */
export interface TodoChecklistItem
{
	id: string;
	content: string;
	status: string;
}

/** Upstream `AS`'s options beyond the default (struck-through) list. */
export interface TodoChecklistVariant
{
	/** Upstream `mutedDone`: done items keep their text with a filled check; every row but the active ones (all in-progress, else the first pending) is secondary ink (the turn plan box). */
	mutedDone?: boolean;
	/** Whether an in-progress item spins (upstream `spin`, default true); still, it shows a dots circle. */
	spin?: boolean;
	/** Extra classes on the spinner (upstream `spinnerClassName`). */
	spinnerClassName?: string;
	/** Upstream `unpadded`: no block padding around the list. */
	unpadded?: boolean;
	/** Upstream `detail`: extra content under an item's markdown. */
	detail?: (item: TodoChecklistItem) => ReactNode;
}

/**
 * Upstream's todo list, shared by the task tool bodies, the Plan pane and the turn plan box: a 1rem mark slot, then
 * the item as inline markdown. By default a done item is secondary with its words struck through and every open one is
 * primary; `mutedDone` draws the turn plan box's look instead.
 */
export function TodoChecklist({
	items,
	mutedDone = false,
	spin = true,
	spinnerClassName,
	unpadded = false,
	detail,
}:
{
	items: readonly TodoChecklistItem[];
} & TodoChecklistVariant)
{
	const inProgress = items.filter((item) => item.status === "in_progress");
	const active = inProgress.length > 0 ? inProgress : items.filter((item) => item.status === "pending").slice(0, 1);
	const activeIds = new Set(active.map((item) => item.id));
	const rowInk = (item: TodoChecklistItem) =>
	{
		if (mutedDone) return activeIds.has(item.id) ? "text-primary" : "text-secondary [--code-chip-ink:currentColor]";
		return item.status === "completed" ? "text-secondary" : "text-primary";
	};
	return (
		<ul
			role="list"
			className={`m-0 list-none p-0 flex flex-col text-body select-text gap-xs${unpadded ? "" : " py-xs"}`}
		>
			{items.map((item) => (
				<li key={item.id} data-todo-status={item.status} className={`flex items-start gap-2 ${rowInk(item)}`}>
					<StatusMark
						status={item.status}
						mutedDone={mutedDone}
						spin={spin}
						spinnerClassName={spinnerClassName}
					/>
					<div
						className={`epitaxy-step-words min-w-0 flex-1${!mutedDone && item.status === "completed" ? " line-through decoration-1" : ""}`}
					>
						<MarkdownInline markdown={item.content} />
						{detail?.(item)}
					</div>
				</li>
			))}
		</ul>
	);
}

/** Upstream's checklist body for every task tool (TodoWrite and the Task* family), listing the call's own todos; upstream never spins there. */
export function TaskChecklistRenderer({toolCall}: ToolRendererProps)
{
	const items = useMemo(() => taskChecklist(toolCall.name, toolCall.input), [toolCall.name, toolCall.input]);
	if (items.length === 0) return null;
	return (
		<div className="min-w-0 flex-1">
			<TodoChecklist items={items} spin={false} />
		</div>
	);
}
