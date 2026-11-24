import type {ChunkErrorState} from "./chunk-error-state";

/** What a view's Retry and Reload do, kept current through a ref as upstream's `latest`. */
export interface ChunkErrorHandlers
{
	onRetry: () => void;
	onReload: () => void;
}

/** Upstream's `_$`: views whose failed file is unknown all share one group. */
export const UNKNOWN_CHUNK_FILE: unique symbol = Symbol("unknown chunk file");

/** One mounted ErrorView in a region store (upstream `ae.put` payload). */
export interface ChunkErrorEntry
{
	key: string;
	/** The view draws only its button and hands its copy to the page toast. */
	control: boolean;
	/** The view's box has no width (a hidden tab or collapsed section). */
	hidden: boolean;
	/** The `[data-cds-portal]` the view sits in, or null on the page itself. */
	layer: Element | null;
	file: string | typeof UNKNOWN_CHUNK_FILE;
	failed: string | undefined;
	state: ChunkErrorState;
	/** The view may announce its copy (upstream `announce`, default true); a group announces only if one does. */
	announce: boolean;
	latest:
	{
		readonly current: ChunkErrorHandlers;
	};
}

export interface ChunkErrorRegionOptions
{
	/** Default true: every view of the group keeps its own copy, and the quiet ones draw a warning mark. */
	marks?: boolean;
	/** Group every visible view of the region, whatever file failed. */
	together?: boolean;
	/** The region's own copy when its views failed on different surfaces. */
	failed?: string;
}

/** Upstream `GQ`: a region's store of mounted views, in mount order. */
export interface ChunkErrorStore
{
	marks: boolean;
	together: boolean;
	failed: string | undefined;
	put: (entry: ChunkErrorEntry) => void;
	drop: (key: string) => void;
	subscribe: (listener: () => void) => () => void;
	snapshot: () => readonly ChunkErrorEntry[];
}

export function createChunkErrorStore(options?: ChunkErrorRegionOptions): ChunkErrorStore
{
	let entries: readonly ChunkErrorEntry[] = [];
	const listeners = new Set<() => void>();
	const set = (next: readonly ChunkErrorEntry[]) =>
	{
		entries = next;
		for (const listener of listeners) listener();
	};
	return {
		marks: options?.marks !== false,
		together: options?.together === true,
		failed: options?.failed,
		put: (entry) =>
		{
			set(
				entries.some(({key}) => key === entry.key)
					? entries.map((current) => (current.key === entry.key ? entry : current))
					: [...entries, entry],
			);
		},
		drop: (key) =>
		{
			set(entries.filter((entry) => entry.key !== key));
		},
		subscribe: (listener) =>
		{
			listeners.add(listener);
			return () =>
			{
				listeners.delete(listener);
			};
		},
		snapshot: () => entries,
	};
}

/** Upstream `QI`: a visible view that draws its own copy. */
function speaksVisibly(entry: ChunkErrorEntry): boolean
{
	return !entry.control && !entry.hidden;
}

/** Upstream `eD`: the group's voice, the first visible view with copy, else the first visible, else the first. */
function chunkErrorVoice(entries: readonly ChunkErrorEntry[]): ChunkErrorEntry | undefined
{
	const visible = entries.filter((entry) => !entry.hidden);
	const pool = visible.length > 0 ? visible : entries;
	return pool.find((entry) => !entry.control) ?? pool[0];
}

/** Upstream `dG`: the first view whose download can no longer be retried. */
function firstStuck<
	T extends
	{
		state: ChunkErrorState;
	},
>(entries: readonly T[]): T | undefined
{
	return entries.find((entry) => entry.state !== "retry");
}

/** Upstream `YT`: the views' shared failure copy, else the fallback. */
function sharedFailed(
	entries: readonly
	{
		failed: string | undefined;
	}[],
	fallback?: string,
): string | undefined
{
	const failed = entries[0]?.failed;
	return entries.every((entry) => entry.failed === failed) ? failed : fallback;
}

/** Upstream `l3`: reload through the first stuck view, or retry every view that can still retry. */
export function recoverChunkErrors(entries: readonly ChunkErrorEntry[], retryOnly: boolean)
{
	const stuck = firstStuck(entries);
	if (stuck !== undefined && !retryOnly)
	{
		stuck.latest.current.onReload();
		return;
	}
	for (const {state, latest} of entries)
		if (state === "retry" || latest.current.onRetry !== latest.current.onReload) latest.current.onRetry();
}

/** Upstream's role: `speak` draws the copy, `toast` only the control (the copy goes to a toast), `still` nothing. */
export type ChunkErrorRole = "speak" | "toast" | "still";

export interface ChunkErrorStanding
{
	role: ChunkErrorRole;
	/** The view is registered in its layer of the store. */
	registered: boolean;
	/** Every view grouped with this one (upstream `Oe`): a toast-role view hands their failure to the toast. */
	members: readonly ChunkErrorEntry[];
	/** The views the view speaks for and its control recovers (upstream `Fe`). */
	group: readonly ChunkErrorEntry[];
	/** The state the view shows: the group's first stuck state. */
	state: ChunkErrorState;
	/** The failure copy the view shows (before the state picks offline or updated copy). */
	failed: string | undefined;
	/** The view announces its copy: its group has a view that may announce, and this view speaks for it. */
	live: boolean;
}

/**
 * Upstream `G5`'s grouping over its store: views of one file (or, with `together` or offline, every visible view)
 * in the same layer form a group whose voice speaks; with marks on the page layer every other view with copy
 * speaks too, but only the first of each failure copy announces, and only when some view of the group may.
 */
export function chunkErrorStanding({
	store,
	entries,
	key,
	layer,
	file,
	state,
	failed,
	online,
}: {
	store: Pick<ChunkErrorStore, "marks" | "together" | "failed">;
	entries: readonly ChunkErrorEntry[];
	key: string;
	layer: Element | null;
	file: string | typeof UNKNOWN_CHUNK_FILE;
	state: ChunkErrorState;
	failed: string | undefined;
	online: boolean;
}): ChunkErrorStanding
{
	const entry = entries.find((candidate) => candidate.key === key);
	const groupFile = entry?.file ?? file;
	const groupAll = store.together || !online;
	const group = entries.filter(
		(candidate) =>
			candidate.layer === layer &&
			(candidate.file === groupFile || (groupAll && (!candidate.hidden || entry?.hidden === true))),
	);
	const own = entry?.layer === layer ? entry : undefined;
	const voice = own !== undefined && chunkErrorVoice(group) === own;
	const marks = store.marks && layer === null;
	let role: ChunkErrorRole = "still";
	if (voice) role = own.control ? "toast" : "speak";
	else if (own !== undefined && marks && !own.control) role = "speak";
	const shown =
		marks && role === "speak" && online
			? group.filter(
					(candidate) =>
						candidate.file === groupFile ||
						(voice && !group.some((other) => speaksVisibly(other) && other.file === candidate.file)),
				)
			: group;
	const shownState = own === undefined ? state : (firstStuck(shown)?.state ?? "retry");
	const live =
		role === "speak" &&
		group.some((candidate) => candidate.announce) &&
		(voice ||
			(online &&
				shownState !== "updated" &&
				shown.find((candidate) => speaksVisibly(candidate) && candidate.failed === own?.failed) === own));
	return {
		role,
		registered: own !== undefined,
		members: group,
		group: shown,
		state: shownState,
		failed:
			own === undefined || (marks && role === "speak")
				? failed
				: sharedFailed(group, layer === null ? store.failed : undefined),
		live,
	};
}
