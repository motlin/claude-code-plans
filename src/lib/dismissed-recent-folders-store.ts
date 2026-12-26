import {useSyncExternalStore} from "react";
import {z} from "zod";

/**
 * Per-browser dismissals of recent folders, like claude.ai/code's `ccd-dismissed-recent-folders-v1`
 * (c749529a1): each folder's path and when it was dismissed (epoch ms). A folder stays hidden until a
 * session is created in it after that.
 */
export const DISMISSED_RECENT_FOLDERS_STORAGE_KEY = "ccp-dismissed-recent-folders";

const DismissedRecentFoldersSchema = z.record(z.string(), z.number());

export type DismissedRecentFolders = Readonly<z.infer<typeof DismissedRecentFoldersSchema>>;

const EMPTY: DismissedRecentFolders = {};

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedState: DismissedRecentFolders = EMPTY;

function readRaw(): string | null
{
	try
	{
		return localStorage.getItem(DISMISSED_RECENT_FOLDERS_STORAGE_KEY);
	}
	catch
	{
		return null;
	}
}

function parse(raw: string | null): DismissedRecentFolders
{
	if (raw === null) return EMPTY;
	try
	{
		const result = DismissedRecentFoldersSchema.safeParse(JSON.parse(raw));
		return result.success ? result.data : EMPTY;
	}
	catch
	{
		return EMPTY;
	}
}

/** Current dismissals; absent, corrupt or unreadable storage yields none. */
export function readDismissedRecentFolders(): DismissedRecentFolders
{
	const raw = readRaw();
	if (raw !== cachedRaw)
	{
		cachedRaw = raw;
		cachedState = parse(raw);
	}
	return cachedState;
}

function notify(): void
{
	for (const listener of listeners) listener();
}

function write(state: DismissedRecentFolders): void
{
	try
	{
		localStorage.setItem(DISMISSED_RECENT_FOLDERS_STORAGE_KEY, JSON.stringify(state));
	}
	catch
	{
		// Storage can be denied or full; dismissals are best-effort per browser.
	}
	notify();
}

/** Hide a folder from the recent folders until a new session is created in it. */
export function dismissRecentFolder(projectPath: string): void
{
	write(
		{
			...readDismissedRecentFolders(),
			[projectPath]: Date.now(),
		},
	);
}

/** Forget the dismissals of `projectPaths`; writes nothing when none of them is dismissed. */
export function clearRecentFolders(projectPaths: readonly string[]): void
{
	const entries = Object.entries(readDismissedRecentFolders());
	const kept = entries.filter(([projectPath]) => !projectPaths.includes(projectPath));
	if (kept.length === entries.length) return;
	write(Object.fromEntries(kept));
}

interface RecentProject
{
	projectPath: string | null;
	/** Epoch ms of the newest session creation in the folder; later activity in an old session doesn't move it. */
	lastSessionCreatedAt: number;
}

export interface VisibleRecentProjects<T>
{
	visible: T[];
	/** Dismissed paths with a session created since, whose stored dismissals can be cleared. */
	stale: string[];
}

/** Upstream's recents filter: drops dismissed folders, except those with a session created since the dismissal. */
export function visibleRecentProjects<T extends RecentProject>(
	projects: readonly T[],
	dismissedAt: DismissedRecentFolders,
): VisibleRecentProjects<T>
{
	const visible: T[] = [];
	const stale: string[] = [];
	for (const project of projects)
	{
		const {projectPath, lastSessionCreatedAt} = project;
		const at = projectPath === null ? undefined : dismissedAt[projectPath];
		if (at !== undefined && lastSessionCreatedAt <= at) continue;
		visible.push(project);
		if (projectPath !== null && at !== undefined) stale.push(projectPath);
	}
	return {
		visible,
		stale,
	};
}

function onStorage(event: StorageEvent): void
{
	if (event.key === null || event.key === DISMISSED_RECENT_FOLDERS_STORAGE_KEY) notify();
}

function subscribe(listener: () => void): () => void
{
	if (listeners.size === 0) window.addEventListener("storage", onStorage);
	listeners.add(listener);
	return () =>
	{
		listeners.delete(listener);
		if (listeners.size === 0) window.removeEventListener("storage", onStorage);
	};
}

function getServerSnapshot(): DismissedRecentFolders
{
	return EMPTY;
}

/** Live dismissals for this browser, kept in sync across tabs via the `storage` event. */
export function useDismissedRecentFolders(): DismissedRecentFolders
{
	return useSyncExternalStore(subscribe, readDismissedRecentFolders, getServerSnapshot);
}
