import {useSyncExternalStore} from "react";

/**
 * A request to open the Background tasks pane at a task, like claude.ai/code's
 * `openTasksPaneAtTask` / `tasksFocusTaskId`. `finished` asks for the Finished
 * section to open.
 */
export interface BackgroundTaskFocus
{
	readonly taskId?: string;
	readonly finished: boolean;
}

type FocusListener = (focus: BackgroundTaskFocus) => void;

const focusListeners = new Map<string, Set<FocusListener>>();
const pendingBySession = new Map<string, BackgroundTaskFocus>();

/**
 * Ask the session's Background tasks pane to focus a task. A mounted pane
 * handles it at once; otherwise the pane takes the request when it mounts.
 */
export function requestBackgroundTaskFocus(sessionId: string, focus: BackgroundTaskFocus): void
{
	const sessionListeners = focusListeners.get(sessionId);
	if (sessionListeners === undefined || sessionListeners.size === 0)
	{
		pendingBySession.set(sessionId, focus);
		return;
	}
	for (const listener of sessionListeners) listener(focus);
}

/** Take the request made while the session's Background tasks pane was closed, if any. */
export function takePendingBackgroundTaskFocus(sessionId: string): BackgroundTaskFocus | null
{
	const focus = pendingBySession.get(sessionId) ?? null;
	pendingBySession.delete(sessionId);
	return focus;
}

export function onBackgroundTaskFocusRequest(sessionId: string, listener: FocusListener): () => void
{
	const sessionListeners = focusListeners.get(sessionId) ?? new Set();
	sessionListeners.add(listener);
	focusListeners.set(sessionId, sessionListeners);
	return () =>
	{
		sessionListeners.delete(listener);
		if (sessionListeners.size === 0) focusListeners.delete(sessionId);
	};
}

/** A row's recorded open state. "whileRunning" is a family opened while it ran, which folds again when it ends. */
export type TaskRowOpen = boolean | "whileRunning";

/** An agent whose transcript covers the pane's list, titled by its description. */
export interface TaskAgent
{
	readonly id: string;
	readonly description: string;
}

/*
 * Per-session pane view state, in memory only like upstream's
 * `finishedExpandedBySession` and `openTaskRowsBySession`: a reload resets it.
 * All but the pushed agent outlives the pane closing.
 */
const EMPTY_ROWS: ReadonlyMap<string, TaskRowOpen> = new Map();
const finishedBySession = new Map<string, boolean>();
const openRowsBySession = new Map<string, ReadonlyMap<string, TaskRowOpen>>();
const pushedAgentBySession = new Map<string, TaskAgent>();
const viewListeners = new Set<() => void>();

function notifyView(): void
{
	for (const listener of viewListeners) listener();
}

function subscribeView(listener: () => void): () => void
{
	viewListeners.add(listener);
	return () => viewListeners.delete(listener);
}

export function finishedExpanded(sessionId: string): boolean | undefined
{
	return finishedBySession.get(sessionId);
}

export function setFinishedExpanded(sessionId: string, open: boolean): void
{
	if (finishedBySession.get(sessionId) === open) return;
	finishedBySession.set(sessionId, open);
	notifyView();
}

export function openTaskRows(sessionId: string): ReadonlyMap<string, TaskRowOpen>
{
	return openRowsBySession.get(sessionId) ?? EMPTY_ROWS;
}

export function setTaskRowsOpen(sessionId: string, taskIds: readonly string[], open: TaskRowOpen): void
{
	const current = openTaskRows(sessionId);
	if (taskIds.every((taskId) => current.get(taskId) === open)) return;
	const next = new Map(current);
	for (const taskId of taskIds) next.set(taskId, open);
	openRowsBySession.set(sessionId, next);
	notifyView();
}

/** The agent whose transcript the session's pane shows in place of its list; null for the list. */
export function pushedTaskAgent(sessionId: string): TaskAgent | null
{
	return pushedAgentBySession.get(sessionId) ?? null;
}

/** Upstream `pushPaneView("tasks", {kind: "subagent"}, {fromRoot: true})`: one level deep, so it replaces a pushed agent. */
export function pushTaskAgent(sessionId: string, agent: TaskAgent): void
{
	pushedAgentBySession.set(sessionId, agent);
	notifyView();
}

/** Upstream `popPaneView("tasks")`: back to the list. `<TileHost>` also calls it when the pane closes or opens plainly. */
export function popTaskAgent(sessionId: string): void
{
	if (pushedAgentBySession.delete(sessionId)) notifyView();
}

export function usePushedTaskAgent(sessionId: string): TaskAgent | null
{
	return useSyncExternalStore(
		subscribeView,
		() => pushedTaskAgent(sessionId),
		() => null,
	);
}

/** The session's Finished state; undefined when unset or with no session. */
export function useFinishedExpanded(sessionId: string | undefined): boolean | undefined
{
	return useSyncExternalStore(
		subscribeView,
		() => (sessionId === undefined ? undefined : finishedExpanded(sessionId)),
		() => undefined,
	);
}

export function useOpenTaskRows(sessionId: string | undefined): ReadonlyMap<string, TaskRowOpen>
{
	return useSyncExternalStore(
		subscribeView,
		() => (sessionId === undefined ? EMPTY_ROWS : openTaskRows(sessionId)),
		() => EMPTY_ROWS,
	);
}

/** Forget every session's pending focus request and pane view state, as a reload would. */
export function resetBackgroundTaskViews(): void
{
	pendingBySession.clear();
	finishedBySession.clear();
	openRowsBySession.clear();
	pushedAgentBySession.clear();
	notifyView();
}
