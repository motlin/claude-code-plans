import type {FileTabsAction, FileTabsState} from "./file-tabs";
import {assertNever} from "./assert-never";

/**
 * In-pane editing of `~/.claude` markdown: which files the Files viewer can
 * save, the disk-conflict ETag the save APIs compare, and the guard that asks
 * before a tab action discards unsaved edits.
 */

/** The save API for a file the viewer may edit in place. */
export interface EditableMarkdownTarget
{
	kind: "plan" | "memory";
	/** The GET/PUT endpoint, addressed by the `.md`-less slug. */
	url: string;
}

const PLAN_PATH = /\/\.claude\/plans\/([^/]+)\.md$/;
const MEMORY_PATH = /\/\.claude\/projects\/([^/]+)\/memory\/([^/]+)\.md$/;

/** Plans and project memories are editable; every other file stays read-only. */
export function editableMarkdownTarget(path: string): EditableMarkdownTarget | null
{
	const plan = PLAN_PATH.exec(path);
	if (plan?.[1] !== undefined)
	{
		return {
			kind: "plan",
			url: `/api/plans/${encodeURIComponent(plan[1])}`,
		};
	}
	const memory = MEMORY_PATH.exec(path);
	if (memory?.[1] !== undefined && memory[2] !== undefined)
	{
		return {
			kind: "memory",
			url: `/api/projects/${encodeURIComponent(memory[1])}/memories/${encodeURIComponent(memory[2])}`,
		};
	}
	return null;
}

/** The strong ETag the save APIs derive from a file's millisecond mtime. */
export function mtimeEtag(mtime: Date): string
{
	return `"${mtime.getTime()}"`;
}

export interface EditGuardState
{
	/** The open file with unsaved edits, if any. */
	dirtyPath: string | null;
	/** The tab action or close of the pane waiting on "Discard unsaved changes?". */
	pending: FileTabsAction | ClosePaneIntent | null;
}

/** A close of the whole pane, which the pane's host carries out. */
interface ClosePaneIntent
{
	type: "close-pane";
}

export type EditGuardEvent =
	|
	  {
			type: "dirty";
			path: string;
			dirty: boolean;
	  }
	|
	  {
			type: "request";
			action: FileTabsAction;
			tabs: FileTabsState;
	  }
	|
	  {
			type: "closePane";
	  }
	|
	  {
			type: "discard";
	  }
	|
	  {
			type: "keepEditing";
	  };

export const EMPTY_EDIT_GUARD: EditGuardState =
{
	dirtyPath: null,
	pending: null,
};

function leavesTab(tabs: FileTabsState, action: FileTabsAction, path: string): boolean
{
	switch (action.type)
	{
		case "open":
		case "reveal":
			return tabs.active === path && action.path !== path;
		case "close":
			return action.path === path;
		case "close-many":
			return (
				action.paths.includes(path) || (action.show !== null && tabs.active === path && action.show !== path)
			);
		case "deactivate":
			return tabs.active === path;
		case "pin":
		case "move":
		case "return":
			return false;
		default:
			return assertNever(action);
	}
}

/**
 * Upstream `Z`: the first intent keeps the question, except that opening the same preview file again replaces it, so
 * a double click still pins the file.
 */
function hold(state: EditGuardState, intent: FileTabsAction | ClosePaneIntent): EditGuardState
{
	const {pending} = state;
	const reopens = pending?.type === "open" && !pending.pin && intent.type === "open" && intent.path === pending.path;
	return pending === null || reopens
		?
			{
				...state,
				pending: intent,
			}
		: state;
}

/**
 * The unsaved-changes guard over tab actions and closes of the pane. `forward` is the tab action to
 * apply now; an action that would leave or close the dirty tab is held as
 * `pending` until Discard forwards it or Keep editing drops it. A close of the pane is never forwarded: its host
 * goes ahead when nothing is held, and closes after Discard.
 */
export function editGuardReducer(
	state: EditGuardState,
	event: EditGuardEvent,
):
{
	state: EditGuardState;
	forward: FileTabsAction | null;
}
{
	switch (event.type)
	{
		case "dirty":
		{
			if (event.dirty)
				return {
					state:
					{
						...state,
						dirtyPath: event.path,
					},
					forward: null,
				};
			if (state.dirtyPath !== event.path)
				return {
					state,
					forward: null,
				};
			return {
				state: EMPTY_EDIT_GUARD,
				forward: null,
			};
		}
		case "request":
			if (state.dirtyPath !== null && leavesTab(event.tabs, event.action, state.dirtyPath))
			{
				return {
					state: hold(state, event.action),
					forward: null,
				};
			}
			return {
				state,
				forward: event.action,
			};
		case "closePane":
			return {
				state:
					state.dirtyPath === null
						? state
						: hold(
								state,
								{
									type: "close-pane",
								},
							),
				forward: null,
			};
		case "discard":
			return {
				state: EMPTY_EDIT_GUARD,
				forward: state.pending?.type === "close-pane" ? null : state.pending,
			};
		case "keepEditing":
			return {
				state:
				{
					...state,
					pending: null,
				},
				forward: null,
			};
		default:
			return assertNever(event);
	}
}

/** The part of a matched route that tells which page it shows. */
interface PageMatch
{
	routeId: string;
	params: object;
	search: object;
}

/** The session id in the URL of a page that shows the session's panes; its other pages and terminal view don't. */
function sessionPageRouteId({routeId, params, search}: PageMatch): string | null
{
	if (routeId !== "/session/$id" || ("view" in search && search.view === "terminal")) return null;
	return "id" in params && typeof params.id === "string" ? params.id : null;
}

/**
 * Whether `page`, the one the router is on, is still the session's own while its panes are mounted. The URL may
 * already show another session as they unmount. An alias that no longer resolves is the one they were opened under.
 */
export function staysOnSessionPage(
	page: PageMatch,
	sessionId: string,
	resolveSessionId: (routeId: string) => string | null,
): boolean
{
	const routeId = sessionPageRouteId(page);
	return routeId !== null && (resolveSessionId(routeId) ?? sessionId) === sessionId;
}

/**
 * Whether a navigation unmounts the session's panes and must ask about unsaved edits first (upstream c9b26d7c4 `V`):
 * only a push or a step back does. Upstream compares session ids alone, but local pages under the same id replace the
 * panes too.
 */
export function leavesSessionPage({
	action,
	current,
	next,
	sessionId,
	resolveSessionId,
}: {
	action: "PUSH" | "REPLACE" | "FORWARD" | "BACK" | "GO";
	current: PageMatch;
	next: PageMatch;
	sessionId: string;
	resolveSessionId: (routeId: string) => string | null;
}): boolean
{
	if (action !== "PUSH" && action !== "BACK") return false;
	if (!staysOnSessionPage(current, sessionId, resolveSessionId)) return false;
	const nextId = sessionPageRouteId(next);
	return nextId === null || (nextId !== sessionPageRouteId(current) && resolveSessionId(nextId) !== sessionId);
}
