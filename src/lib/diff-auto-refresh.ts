import {asRecord} from "./narrow";

/** What makes a session's visible Changes panes reread their diffs. */
export type DiffRefreshTrigger =
	| "app_focus"
	| "file_edited"
	| "file_saved"
	| "pane_shown"
	| "shell_result"
	| "turn_end";

/** Upstream c28de9f89 `c`: how long after the app comes back to the front. */
const APP_FOCUS_DELAY = 500;
/** Upstream `d`: how long after a shell command's result, so a run of commands is read once. */
const SHELL_RESULT_DELAY = 1000;
/** Upstream `u`: the shortest gap between two rereads for files saved in the app, whose autosave can write every second. */
const FILE_SAVED_GAP = 5000;
/** Upstream `p`: a reread that takes longer no longer holds back the next one. */
const REFRESH_TIME_LIMIT = 30_000;

/** Upstream c28de9f89 `y`: one session's refresh state, shared by its visible panes and dropped with the last of them. */
interface DiffWatch
{
	refresh: () => Promise<void>;
	visiblePanes: number;
	running: boolean;
	/** The reread began in this tick, so another trigger in it (a second pane, the same batch of lines) asks for the same one. */
	startedThisTick: boolean;
	/** The trigger to act on once the reread in flight ends. */
	queued: DiffRefreshTrigger | null;
	timer: ReturnType<typeof setTimeout> | null;
	timerDueAt: number;
	savedRunEndedAt: number;
	shellToolUseIds: Set<string>;
}

const watches = new Map<string, DiffWatch>();

function clearTimer(watch: DiffWatch): void
{
	if (watch.timer !== null) clearTimeout(watch.timer);
	watch.timer = null;
}

/** Count a pane showing the session's diffs until the returned function runs. Nothing is refreshed while there is none. */
export function watchVisibleDiff(sessionId: string, refresh: () => Promise<void>): () => void
{
	const watch: DiffWatch = watches.get(sessionId) ??
	{
		refresh,
		visiblePanes: 0,
		running: false,
		startedThisTick: false,
		queued: null,
		timer: null,
		timerDueAt: 0,
		savedRunEndedAt: -Infinity,
		shellToolUseIds: new Set(),
	};
	watches.set(sessionId, watch);
	watch.visiblePanes += 1;
	return () =>
	{
		watch.visiblePanes -= 1;
		if (watch.visiblePanes > 0) return;
		clearTimer(watch);
		watches.delete(sessionId);
	};
}

/** Upstream c28de9f89 `w`. */
function refreshDelay(watch: DiffWatch, trigger: DiffRefreshTrigger, now: number): number
{
	if (trigger === "app_focus") return APP_FOCUS_DELAY;
	if (trigger === "shell_result") return SHELL_RESULT_DELAY;
	if (trigger === "file_saved") return Math.max(0, watch.savedRunEndedAt + FILE_SAVED_GAP - now);
	return 0;
}

/** Upstream c28de9f89 `T`. */
function runRefresh(sessionId: string, watch: DiffWatch, trigger: DiffRefreshTrigger): void
{
	clearTimer(watch);
	watch.running = true;
	watch.startedThisTick = true;
	queueMicrotask(() =>
	{
		watch.startedThisTick = false;
	});
	let ended = false;
	const end = (): void =>
	{
		if (ended) return;
		ended = true;
		clearTimeout(limit);
		watch.running = false;
		if (trigger === "file_saved") watch.savedRunEndedAt = performance.now();
		const {queued} = watch;
		watch.queued = null;
		if (queued !== null && watches.get(sessionId) === watch) requestDiffRefresh(sessionId, queued);
	};
	const limit = setTimeout(end, REFRESH_TIME_LIMIT);
	void watch.refresh().finally(end);
}

/** Upstream c28de9f89 `E`: reread the session's diffs for `trigger`, together with whatever else asks around then. */
export function requestDiffRefresh(sessionId: string, trigger: DiffRefreshTrigger): void
{
	const watch = watches.get(sessionId);
	if (watch === undefined) return;
	const now = performance.now();
	const delay = refreshDelay(watch, trigger, now);
	if (watch.running)
	{
		if (!watch.startedThisTick && (watch.queued === null || delay === 0)) watch.queued = trigger;
		return;
	}
	if (delay === 0)
	{
		runRefresh(sessionId, watch, trigger);
		return;
	}
	if (watch.timer !== null && watch.timerDueAt <= now + delay) return;
	clearTimer(watch);
	watch.timerDueAt = now + delay;
	watch.timer = setTimeout(() =>
	{
		runRefresh(sessionId, watch, trigger);
	}, delay);
}

/** The file a tool result says it wrote, when `line` is one (upstream c28de9f89 `N`). */
export function editedPath(line: Record<string, unknown>): string | undefined
{
	if (line["type"] !== "user") return undefined;
	const result = asRecord(line["toolUseResult"]);
	const path = result?.["filePath"] ?? result?.["notebook_path"];
	return typeof path === "string" ? path : undefined;
}

/** Refresh for the file edits and shell results among a session's new transcript lines (upstream c4e0cfada `W`, c28de9f89 `M`). */
export function noteDiffLines(sessionId: string, lines: readonly Record<string, unknown>[]): void
{
	const watch = watches.get(sessionId);
	if (watch === undefined) return;
	let edited = false;
	let shellEnded = false;
	for (const line of lines)
	{
		const content = asRecord(line["message"])?.["content"];
		if (editedPath(line) !== undefined) edited = true;
		if (line["type"] === "user")
		{
			const result = asRecord(line["toolUseResult"]);
			if (typeof result?.["stdout"] === "string") shellEnded = true;
			// A `!` command's output. Not `parseBashOutput`, whose module would join Home's first load.
			if (typeof content === "string" && content.startsWith("<bash-stdout>")) shellEnded = true;
		}
		if (!Array.isArray(content)) continue;
		for (const item of content)
		{
			const block = asRecord(item);
			if (block === undefined) continue;
			const {id, name, tool_use_id: toolUseId} = block;
			if (typeof id === "string" && (name === "Bash" || name === "PowerShell")) watch.shellToolUseIds.add(id);
			// A failed command's result has no stdout, only its call's id.
			if (typeof toolUseId === "string" && watch.shellToolUseIds.delete(toolUseId)) shellEnded = true;
		}
	}
	if (edited) requestDiffRefresh(sessionId, "file_edited");
	if (shellEnded) requestDiffRefresh(sessionId, "shell_result");
}
