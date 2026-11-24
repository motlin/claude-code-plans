import {CHUNK_ERROR_COPY} from "./chunk-error-state";

/** Upstream `Mi`'s notice: one control-sized ErrorView group whose copy went to the page toast. */
export interface ChunkErrorNotice
{
	failed: string | undefined;
	/** Undefined once a view of the group can only reload. */
	retry: (() => void) | undefined;
	reload: () => void;
}

/** Upstream `mu.partOfPage`: the toast's copy when its notices failed on different surfaces. */
export const PART_OF_PAGE_COPY = "Couldn’t load part of this page.";

/** Upstream `yE`: a closed toast stays away this long unless a new failure arrives. */
const DISMISSAL_MS = 120_000;

const notices = new Set<ChunkErrorNotice>();
const listeners = new Set<() => void>();
const seenFiles = new Set<string | symbol>();
let shown: readonly ChunkErrorNotice[] = [];
let dismissal: ReturnType<typeof setTimeout> | undefined;
let hosts = 0;

const EMPTY: readonly ChunkErrorNotice[] = [];

/** Upstream `MB`: the notices the toast shows, none while a dismissal holds. */
function publish()
{
	shown = dismissal === undefined ? [...notices] : EMPTY;
	for (const listener of listeners) listener();
}

function clearDismissal()
{
	clearTimeout(dismissal);
	dismissal = undefined;
}

export function subscribeChunkErrorNotices(listener: () => void)
{
	listeners.add(listener);
	return () =>
	{
		listeners.delete(listener);
	};
}

export function chunkErrorNotices(): readonly ChunkErrorNotice[]
{
	return shown;
}

export function serverChunkErrorNotices(): readonly ChunkErrorNotice[]
{
	return EMPTY;
}

/** Upstream `BK`: the toast host counts itself so views know their copy has somewhere to go. */
export function mountChunkErrorToastHost()
{
	hosts += 1;
	publish();
	return () =>
	{
		hosts -= 1;
		publish();
	};
}

export function chunkErrorToastHosted(): boolean
{
	return hosts > 0;
}

/**
 * Upstream `K6` → `Mi`: raises a notice until the returned cleanup. A failure of a file already raised keeps a
 * closed toast closed; a new one brings it back.
 */
export function raiseChunkErrorNotice(notice: ChunkErrorNotice, file: string | symbol)
{
	if (!seenFiles.has(file)) clearDismissal();
	seenFiles.add(file);
	notices.add(notice);
	publish();
	return () =>
	{
		notices.delete(notice);
		publish();
	};
}

/** Upstream `yE`: the person closed the toast. */
export function dismissChunkErrorNotices()
{
	clearDismissal();
	dismissal = setTimeout(() =>
	{
		dismissal = undefined;
		publish();
	}, DISMISSAL_MS);
	publish();
}

/** Upstream `mX`: offline copy, else the notices' shared failure copy, else part of the page. */
export function chunkErrorNoticeCopy(current: readonly ChunkErrorNotice[], online: boolean): string
{
	if (!online) return CHUNK_ERROR_COPY.waiting;
	const failed = current[0]?.failed;
	return failed !== undefined && current.every((notice) => notice.failed === failed) ? failed : PART_OF_PAGE_COPY;
}

/** Upstream `UI`: Reload through the last notice that can only reload, else Retry every notice. */
export function chunkErrorNoticeAction(current: readonly ChunkErrorNotice[], online: boolean)
{
	const stuck = current.findLast((notice) => notice.retry === undefined);
	if (stuck !== undefined && online)
		return {
			label: "Reload",
			run: stuck.reload,
		};
	return {
		label: "Retry",
		run: () =>
		{
			for (const notice of current) (notice.retry ?? (online ? undefined : notice.reload))?.();
		},
	};
}

/** Test seam: forget every notice, dismissal and seen file. */
export function resetChunkErrorNotices()
{
	notices.clear();
	seenFiles.clear();
	clearDismissal();
	publish();
}
