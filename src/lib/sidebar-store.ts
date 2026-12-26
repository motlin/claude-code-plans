import {useSyncExternalStore} from "react";
import {z} from "zod";

import {useShortcut} from "../hooks/use-shortcut";
import {ROUTINES_GROUP_KEY} from "./session-groups";
import {narrowViewportQuery, PHONE_SHEET_QUERY, useMediaQuery} from "./use-phone-sheet";

export const SIDEBAR_STORAGE_KEY = "ccb-sidebar";

export const SIDEBAR_MIN_WIDTH = 232;
export const SIDEBAR_MAX_WIDTH = 420;

const SidebarStateSchema = z.strictObject(
	{
		collapsed: z.boolean(),
		width: z.number().int().min(SIDEBAR_MIN_WIDTH).max(SIDEBAR_MAX_WIDTH),
		collapsedGroups: z.array(z.string()),
		/** Collapsed fork families, keyed like upstream's `collapsedFamilies`: `code:<headSessionId>`. */
		collapsedFamilies: z.array(z.string()).default([]),
		/** How many Recents rows the list last showed (upstream `sidebarRowCountsByScope[…]["code.recents"]`). */
		recentsRowCount: z.number().int().optional(),
		/** Manual section id → its last row count (upstream `custom:<id>`) and Show more mark (`~show-more:<id>`). */
		sectionRowCounts: z
			.record(
				z.string(),
				z.strictObject(
					{
						rows: z.number().int(),
						showMore: z.boolean(),
					},
				),
			)
			.optional(),
	},
);

export type SidebarState = z.infer<typeof SidebarStateSchema>;

/** State saved before the Scheduled section existed has no version; reading it collapses that section once. */
const StoredSidebarStateSchema = SidebarStateSchema.extend(
	{
		version: z.literal(1).optional(),
	},
);

export const DEFAULT_SIDEBAR_STATE: SidebarState =
{
	collapsed: false,
	width: 288,
	/** Upstream `od`: every section starts expanded except Scheduled. */
	collapsedGroups: [ROUTINES_GROUP_KEY],
	collapsedFamilies: [],
};

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedState: SidebarState = DEFAULT_SIDEBAR_STATE;

function readRaw(): string | null
{
	try
	{
		return window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
	}
	catch
	{
		return null;
	}
}

function parse(raw: string | null): SidebarState
{
	if (raw === null) return DEFAULT_SIDEBAR_STATE;
	try
	{
		const result = StoredSidebarStateSchema.safeParse(JSON.parse(raw));
		if (!result.success) return DEFAULT_SIDEBAR_STATE;
		const {version, ...state} = result.data;
		if (version !== undefined) return state;
		return {
			...state,
			collapsedGroups: [...state.collapsedGroups, ROUTINES_GROUP_KEY],
		};
	}
	catch
	{
		return DEFAULT_SIDEBAR_STATE;
	}
}

/** Current persisted sidebar state; corrupt or unreadable storage yields defaults. */
export function readSidebarState(): SidebarState
{
	const raw = readRaw();
	if (raw !== cachedRaw)
	{
		cachedRaw = raw;
		cachedState = parse(raw);
	}
	return cachedState;
}

export function writeSidebarState(state: SidebarState): void
{
	try
	{
		window.localStorage.setItem(
			SIDEBAR_STORAGE_KEY,
			JSON.stringify(
				{
					version: 1,
					...state,
				},
			),
		);
	}
	catch
	{
		// Storage can be denied or full; the sidebar keeps working with its in-memory render.
	}
	for (const listener of listeners) listener();
}

export function toggleSidebarCollapsed(): void
{
	const state = readSidebarState();
	writeSidebarState(
		{
			...state,
			collapsed: !state.collapsed,
		},
	);
}

const peekToggleListeners = new Set<() => void>();

/** Subscribe the collapsed sidebar to peek toggles from ⌘B and the command palette. */
export function onPeekToggle(listener: () => void): () => void
{
	peekToggleListeners.add(listener);
	return () => peekToggleListeners.delete(listener);
}

function matches(query: string): boolean
{
	return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

/**
 * Upstream's `toggleCollapsed`: in the narrow forced-collapse band (640px up to the width-aware
 * `narrowViewportQuery`) it toggles the hover
 * peek and leaves the persisted preference alone; elsewhere it flips `collapsed`.
 */
export function toggleSidebar(): void
{
	if (
		peekToggleListeners.size > 0 &&
		matches(narrowViewportQuery(readSidebarState().width)) &&
		!matches(PHONE_SHEET_QUERY)
	)
	{
		for (const listener of peekToggleListeners) listener();
		return;
	}
	toggleSidebarCollapsed();
}

let peekSuppressedUntilLeave = false;

/**
 * Upstream's `peekSuppressedUntilLeave` (`Gm`): a mouse click on Hide sidebar leaves the pointer over the
 * collapsed trigger, which must not hover-open the peek (or its tooltip) until the pointer leaves it.
 */
export function suppressPeekUntilLeave(): void
{
	peekSuppressedUntilLeave = true;
}

export function isPeekSuppressed(): boolean
{
	return peekSuppressedUntilLeave;
}

export function clearPeekSuppression(): void
{
	peekSuppressedUntilLeave = false;
}

export function setSidebarWidth(width: number): void
{
	writeSidebarState(
		{
			...readSidebarState(),
			width,
		},
	);
}

/** Collapse or expand one session-list group, keyed like upstream's `collapsedGroups`. */
export function toggleSidebarGroup(key: string): void
{
	const state = readSidebarState();
	const collapsedGroups = state.collapsedGroups.includes(key)
		? state.collapsedGroups.filter((collapsed) => collapsed !== key)
		: [...state.collapsedGroups, key];
	writeSidebarState(
		{
			...state,
			collapsedGroups,
		},
	);
}

/** Expand one session-list group (upstream's `expandGroup`); a no-op when it is already expanded. */
export function expandSidebarGroup(key: string): void
{
	const state = readSidebarState();
	if (!state.collapsedGroups.includes(key)) return;
	writeSidebarState(
		{
			...state,
			collapsedGroups: state.collapsedGroups.filter((collapsed) => collapsed !== key),
		},
	);
}

/** Collapse or expand several session-list groups at once (upstream's header Collapse all / Expand all). */
export function setSidebarGroupsCollapsed(keys: readonly string[], collapsed: boolean): void
{
	const state = readSidebarState();
	const targets = new Set(keys);
	const collapsedGroups = collapsed
		? [...new Set([...state.collapsedGroups, ...targets])]
		: state.collapsedGroups.filter((key) => !targets.has(key));
	writeSidebarState(
		{
			...state,
			collapsedGroups,
		},
	);
}

export function familyKey(headSessionId: string): string
{
	return `code:${headSessionId}`;
}

/** Collapse or expand one fork family's nested sessions. */
export function toggleFamilyCollapsed(headSessionId: string): void
{
	const state = readSidebarState();
	const key = familyKey(headSessionId);
	const collapsedFamilies = state.collapsedFamilies.includes(key)
		? state.collapsedFamilies.filter((collapsed) => collapsed !== key)
		: [...state.collapsedFamilies, key];
	writeSidebarState(
		{
			...state,
			collapsedFamilies,
		},
	);
}

/** Collapse or expand several fork families at once (upstream `wI`; ⌘K Hide all nested sessions). */
export function setFamiliesCollapsed(headSessionIds: readonly string[], collapsed: boolean): void
{
	const state = readSidebarState();
	const keys = new Set(headSessionIds.map(familyKey));
	const collapsedFamilies = collapsed
		? [...new Set([...state.collapsedFamilies, ...keys])]
		: state.collapsedFamilies.filter((key) => !keys.has(key));
	writeSidebarState(
		{
			...state,
			collapsedFamilies,
		},
	);
}

/** Expand every fork family, stale keys included (upstream `wI(false)`; ⌘K Show all nested sessions). */
export function showAllNestedSessions(): void
{
	writeSidebarState(
		{
			...readSidebarState(),
			collapsedFamilies: [],
		},
	);
}

/** Upstream `m4.recents` with a section view: the code list's placeholder holds at most 21 rows. */
const RECENTS_ROW_CAP = 21;
/** Upstream `mz` with `truncateAt + 2`: one past the 21 rows a section's placeholder draws, so more rows still show. */
const SECTION_ROW_CAP = 22;
/** Upstream `Fg`: a remembered count settles for 2s before it is written. */
const ROW_COUNT_WRITE_MS = 2000;
/** Upstream `PA`: a count that shrinks is written after 250ms, so a reload never reserves rows that are gone. */
const ROW_COUNT_SHRINK_WRITE_MS = 250;

let pendingRowCount: ReturnType<typeof setTimeout> | undefined;
const pendingSectionRowCounts = new Map<string, ReturnType<typeof setTimeout>>();

function rowCountDelay(count: number, stored: number | undefined): number
{
	return stored !== undefined && count < stored ? ROW_COUNT_SHRINK_WRITE_MS : ROW_COUNT_WRITE_MS;
}

/** Upstream `recordSidebarRowCount(scope, "code.recents", n)`: remember how many Recents rows the list shows. */
export function recordRecentsRowCount(count: number): void
{
	clearTimeout(pendingRowCount);
	pendingRowCount = undefined;
	const stored = readSidebarState().recentsRowCount;
	if (stored === count) return;
	pendingRowCount = setTimeout(
		() =>
		{
			pendingRowCount = undefined;
			writeSidebarState(
				{
					...readSidebarState(),
					recentsRowCount: count,
				},
			);
		},
		rowCountDelay(count, stored),
	);
}

/** Remember how many rows a manual section holds and whether Show more follows its first page. */
export function recordSectionRowCount(
	sectionId: string,
	rows: number,
	{
		showMore,
	}:
	{
		showMore: boolean;
	},
): void
{
	clearTimeout(pendingSectionRowCounts.get(sectionId));
	pendingSectionRowCounts.delete(sectionId);
	const stored = readSidebarState().sectionRowCounts?.[sectionId];
	if (stored?.rows === rows && stored.showMore === showMore) return;
	pendingSectionRowCounts.set(
		sectionId,
		setTimeout(
			() =>
			{
				pendingSectionRowCounts.delete(sectionId);
				const state = readSidebarState();
				writeSidebarState(
					{
						...state,
						sectionRowCounts:
						{
							...state.sectionRowCounts,
							[sectionId]:
							{
								rows,
								showMore,
							},
						},
					},
				);
			},
			rowCountDelay(rows, stored?.rows),
		),
	);
}

/** Drop a deleted manual section's remembered rows, and any count still waiting to be written for it. */
export function forgetSectionRowCount(sectionId: string): void
{
	clearTimeout(pendingSectionRowCounts.get(sectionId));
	pendingSectionRowCounts.delete(sectionId);
	const state = readSidebarState();
	if (state.sectionRowCounts?.[sectionId] === undefined) return;
	const {[sectionId]: _removed, ...sectionRowCounts} = state.sectionRowCounts;
	writeSidebarState(
		{
			...state,
			sectionRowCounts,
		},
	);
}

/** Drop the Recents and section counts still waiting to be written, as leaving the page would. */
export function cancelPendingRecentsRowCount(): void
{
	clearTimeout(pendingRowCount);
	pendingRowCount = undefined;
	for (const pending of pendingSectionRowCounts.values()) clearTimeout(pending);
	pendingSectionRowCounts.clear();
}

/** Whether a Recents or section count still waits to be written; the client perf lab fails on one on the real clock. */
export function hasPendingRecentsRowCount(): boolean
{
	return pendingRowCount !== undefined || pendingSectionRowCounts.size > 0;
}

/** Upstream `Xw`: the remembered Recents row count clamped to 0…21, or undefined when none is stored. */
export function rememberedRecentsRows(): number | undefined
{
	const stored = readSidebarState().recentsRowCount;
	return stored === undefined ? undefined : Math.min(Math.max(0, stored), RECENTS_ROW_CAP);
}

/** Upstream `mz`: a manual section's remembered rows clamped to 0…22, or undefined when none are stored. */
export function rememberedSectionRows(sectionId: string):
	|
	  {
			rows: number;
			showMore: boolean;
	  }
	| undefined
{
	const stored = readSidebarState().sectionRowCounts?.[sectionId];
	return stored === undefined
		? undefined
		:
			{
				rows: Math.min(Math.max(0, stored.rows), SECTION_ROW_CAP),
				showMore: stored.showMore,
			};
}

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () => listeners.delete(listener);
}

function getServerSnapshot(): SidebarState
{
	return DEFAULT_SIDEBAR_STATE;
}

export function useSidebarState(): SidebarState
{
	return useSyncExternalStore(subscribe, readSidebarState, getServerSnapshot);
}

/** Bind ⌘B / Ctrl+B to the sidebar toggle, including while a text field has focus. */
export function useSidebarToggleShortcut(): void
{
	useShortcut(
		"toggle_sidebar",
		() =>
		{
			toggleSidebar();
		},
		{
			allowInEditable: true,
		},
	);
}

/**
 * Upstream's `isNarrowViewport`: true at or below `narrowViewportQuery(sidebarWidth)`, where the sidebar
 * renders collapsed with hover peek. Lives here, not in use-phone-sheet, because it reads the stored width.
 */
export function useNarrowViewport(): boolean
{
	return useMediaQuery(narrowViewportQuery(useSidebarState().width));
}
