import {z} from "zod";
import {assertNever} from "./assert-never";

/**
 * The Files pane's open-file tabs with VS Code preview semantics, as on
 * claude.ai/code: a single click opens an italic preview tab that replaces the
 * previous preview tab, while a double-click (or the "Preview tabs" setting
 * being off) opens an upright pinned tab.
 */

export interface FileTab
{
	/** Absolute path of the open file; also the tab's identity. */
	path: string;
	preview: boolean;
}

export interface FileTabsState
{
	tabs: FileTab[];
	active: string | null;
}

export type FileTabsAction =
	|
	  {
			type: "open";
			path: string;
			pin: boolean;
			/** The file takes the place of the pane's own empty "Files" tab, so it replaces no preview tab. */
			fromEmptyTab?: true;
	  }
	|
	  {
			type: "pin";
			path: string;
	  }
	|
	  {
			type: "close";
			path: string;
	  }
	|
	  {
			/** Closes `paths`, then shows `show`; null keeps the active tab, or its neighbour when it closed. */
			type: "close-many";
			paths: readonly string[];
			show: string | null;
	  }
	|
	  {
			type: "move";
			path: string;
			delta: number;
	  }
	|
	  {
			type: "reveal";
			path: string;
	  }
	|
	  {
			/** Upstream's showFilesTreeOverTabs: no file is shown, and every tab stays open. */
			type: "deactivate";
	  }
	|
	  {
			/** Undoes `deactivate`: shows `path`, the file the tree covered, or the last tab when it is not open. */
			type: "return";
			path: string | null;
	  };

export interface FileTabsOptions
{
	/** The "Preview tabs" setting; off pins every open. */
	previewTabs: boolean;
}

export const EMPTY_FILE_TABS: FileTabsState =
{
	tabs: [],
	active: null,
};

export const FileTabsStateSchema = z
	.strictObject(
		{
			tabs: z.array(
				z.strictObject(
					{
						path: z.string().min(1),
						preview: z.boolean(),
					},
				),
			),
			active: z.string().nullable(),
		},
	)
	.superRefine((state, ctx) =>
	{
		const paths = state.tabs.map((tab) => tab.path);
		if (new Set(paths).size !== paths.length)
		{
			ctx.addIssue(
				{
					code: "custom",
					message: "duplicate tab",
				},
			);
		}
		if (state.tabs.filter((tab) => tab.preview).length > 1)
		{
			ctx.addIssue(
				{
					code: "custom",
					message: "more than one preview tab",
				},
			);
		}
		if (state.active !== null && !paths.includes(state.active))
		{
			ctx.addIssue(
				{
					code: "custom",
					message: "active tab is not open",
				},
			);
		}
	});

function indexOf(state: FileTabsState, path: string): number
{
	return state.tabs.findIndex((tab) => tab.path === path);
}

function keepAll(state: FileTabsState): FileTabsState
{
	return {
		...state,
		tabs: state.tabs.map((tab) => (
		{
			...tab,
			preview: false,
		})),
	};
}

function open(state: FileTabsState, path: string, pin: boolean): FileTabsState
{
	const existing = state.tabs[indexOf(state, path)];
	if (existing !== undefined)
	{
		const preview = existing.preview && !pin;
		if (preview === existing.preview && state.active === path) return state;
		return {
			tabs: state.tabs.map((tab) =>
				tab.path === path
					?
						{
							path,
							preview,
						}
					: tab,
			),
			active: path,
		};
	}
	const tab: FileTab =
	{
		path,
		preview: !pin,
	};
	const previewIndex = state.tabs.findIndex((candidate) => candidate.preview);
	if (!pin && previewIndex >= 0)
	{
		return {
			tabs: state.tabs.map((candidate, index) => (index === previewIndex ? tab : candidate)),
			active: path,
		};
	}
	const tabs = [...state.tabs];
	const activeIndex = state.active === null ? -1 : indexOf(state, state.active);
	tabs.splice(activeIndex < 0 ? tabs.length : activeIndex + 1, 0, tab);
	return {
		tabs,
		active: path,
	};
}

function close(state: FileTabsState, path: string): FileTabsState
{
	const index = indexOf(state, path);
	if (index < 0) return state;
	const tabs = state.tabs.filter((tab) => tab.path !== path);
	if (state.active !== path)
		return {
			...state,
			tabs,
		};
	const neighbour = tabs[index] ?? tabs[index - 1];
	return {
		tabs,
		active: neighbour?.path ?? null,
	};
}

function closeMany(state: FileTabsState, paths: readonly string[], show: string | null): FileTabsState
{
	// The active tab goes last, so its neighbour is a tab that stays.
	const closing = paths.toSorted((a, b) => Number(a === state.active) - Number(b === state.active));
	const closed = closing.reduce(close, state);
	return show === null || indexOf(closed, show) < 0
		? closed
		:
			{
				...closed,
				active: show,
			};
}

function move(state: FileTabsState, path: string, delta: number): FileTabsState
{
	const index = indexOf(state, path);
	const target = index + delta;
	const tab = state.tabs[index];
	if (tab === undefined || state.tabs[target] === undefined) return state;
	return {
		...state,
		tabs: state.tabs.toSpliced(index, 1).toSpliced(target, 0, tab),
	};
}

/** The file that comes back when the tree over the tabs goes: the one it covered, or the last tab when that closed. */
export function returnTarget(tabs: readonly FileTab[], covered: string | null): string | null
{
	return (tabs.find((tab) => tab.path === covered) ?? tabs.at(-1))?.path ?? null;
}

export function fileTabsReducer(state: FileTabsState, action: FileTabsAction, options: FileTabsOptions): FileTabsState
{
	switch (action.type)
	{
		case "open":
			return open(
				action.fromEmptyTab === true ? keepAll(state) : state,
				action.path,
				action.pin || !options.previewTabs,
			);
		case "pin":
		{
			const tab = state.tabs[indexOf(state, action.path)];
			if (tab === undefined || !tab.preview) return state;
			return {
				...state,
				tabs: state.tabs.map((candidate) =>
					candidate.path === action.path
						?
							{
								...candidate,
								preview: false,
							}
						: candidate,
				),
			};
		}
		case "close":
			return close(state, action.path);
		case "close-many":
			return closeMany(state, action.paths, action.show);
		case "move":
			return move(state, action.path, action.delta);
		case "reveal":
			return indexOf(state, action.path) < 0 || state.active === action.path
				? state
				:
					{
						...state,
						active: action.path,
					};
		case "deactivate":
			return state.active === null
				? state
				:
					{
						...state,
						active: null,
					};
		case "return":
			return state.active !== null || state.tabs.length === 0
				? state
				:
					{
						...state,
						active: returnTarget(state.tabs, action.path),
					};
		default:
			return assertNever(action);
	}
}
