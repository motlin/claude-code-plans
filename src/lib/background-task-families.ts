import type {TaskRowOpen} from "./background-task-focus";
import {type BackgroundTask, type BackgroundTaskGroups, byTime, epoch} from "./background-tasks";

/**
 * Whether the Background tasks pane nests a task under the agent that launched it. Upstream's gate is
 * `claudeai_cc_epitaxy_session_presets_main`: on by default in the bundle, its live value not checked.
 */
const BACKGROUND_TASK_FAMILIES: boolean = true;

/** A pane row and the tasks drawn nested under it; most tasks have none. */
export interface TaskFamily
{
	readonly task: BackgroundTask;
	readonly children: readonly BackgroundTask[];
}

export interface TaskFamilyGroups
{
	readonly running: readonly TaskFamily[];
	readonly finished: readonly TaskFamily[];
}

export function familyTasks(family: TaskFamily): readonly BackgroundTask[]
{
	return [family.task, ...family.children];
}

export function isLive(family: TaskFamily): boolean
{
	return familyTasks(family).some((task) => task.status === "running");
}

/** When the family's last task settled, or null when no end is known. */
function endedAt(family: TaskFamily): number | null
{
	const ends = familyTasks(family)
		.map((task) => epoch(task.completedAt))
		.filter((end) => end !== null);
	return ends.length === 0 ? null : Math.max(...ends);
}

/** Upstream `Ew`: a running or failed child comes first in its family and never folds away. */
function leads(task: BackgroundTask): boolean
{
	return task.status === "running" || task.status === "failed";
}

/** The key a family's "N finished" fold keeps its open state under, among the pane's open rows. */
export function finishedFoldKey(taskId: string): string
{
	return `${taskId}/finished`;
}

/**
 * Upstream `Hw`: which rows are open now. A family opened while it ran is closed once it has ended, unless one of its
 * own rows is open.
 */
export function currentOpenRows(
	families: readonly TaskFamily[],
	recorded: ReadonlyMap<string, TaskRowOpen>,
): ReadonlyMap<string, boolean>
{
	const open = new Map([...recorded].map(([taskId, value]) => [taskId, value !== false]));
	for (const family of families)
	{
		if (
			recorded.get(family.task.id) === "whileRunning" &&
			family.children.length > 0 &&
			!isLive(family) &&
			!family.children.some((child) => open.get(child.id) === true)
		)
			open.set(family.task.id, false);
	}
	return open;
}

/** Upstream `ww`: the children a family draws directly, and those a live family folds behind "N finished". */
export function foldChildren(family: TaskFamily):
{
	readonly shown: readonly BackgroundTask[];
	readonly folded: readonly BackgroundTask[];
}
{
	if (!isLive(family))
	{
		return {
			shown: family.children,
			folded: [],
		};
	}
	return {
		shown: family.children.filter(leads),
		folded: family.children.filter((task) => !leads(task)),
	};
}

/** Upstream `Ew` + `aw`: running and failed children by start, then the rest, newest settled first. */
function orderChildren(children: readonly BackgroundTask[]): readonly BackgroundTask[]
{
	return [
		...children.filter(leads).toSorted(byTime(1, (task) => epoch(task.startedAt))),
		...children.filter((task) => !leads(task)).toSorted(byTime(-1, (task) => epoch(task.completedAt))),
	];
}

/**
 * Upstream `iw`/`pw`: the pane's sections as families, each one level deep. A child that has children of its own
 * becomes a family beside its parent's, and a task whose parent isn't listed (or whose parents form a cycle) stands
 * alone. A family counts as running while any of its tasks runs.
 */
export function taskFamilyGroups(groups: BackgroundTaskGroups): TaskFamilyGroups
{
	const tasks = [...groups.running, ...groups.finished];
	const byId = new Map(tasks.map((task) => [task.id, task]));
	const listedParent = (task: BackgroundTask): BackgroundTask | undefined =>
	{
		if (!BACKGROUND_TASK_FAMILIES || task.parentTaskId === null) return undefined;
		const parent = byId.get(task.parentTaskId);
		// A workflow's card draws its own agents and has no place for other tasks.
		return parent?.kind === "workflow" ? undefined : parent;
	};
	const inCycle = (task: BackgroundTask): boolean =>
	{
		const seen = new Set([task]);
		for (let parent = listedParent(task); parent !== undefined; parent = listedParent(parent))
		{
			if (seen.has(parent)) return true;
			seen.add(parent);
		}
		return false;
	};

	const roots: BackgroundTask[] = [];
	const childrenById = new Map<string, BackgroundTask[]>();
	for (const task of tasks)
	{
		const parent = inCycle(task) ? undefined : listedParent(task);
		if (parent === undefined) roots.push(task);
		else childrenById.set(parent.id, [...(childrenById.get(parent.id) ?? []), task]);
	}
	const familiesFrom = (task: BackgroundTask): TaskFamily[] =>
	{
		const children = childrenById.get(task.id) ?? [];
		return [
			{
				task,
				children: orderChildren(children.filter((child) => !childrenById.has(child.id))),
			},
			...children.filter((child) => childrenById.has(child.id)).flatMap(familiesFrom),
		];
	};
	const families = roots.flatMap(familiesFrom);
	return {
		running: families.filter(isLive).toSorted(byTime(1, (family) => epoch(family.task.startedAt))),
		finished: families.filter((family) => !isLive(family)).toSorted(byTime(-1, endedAt)),
	};
}
