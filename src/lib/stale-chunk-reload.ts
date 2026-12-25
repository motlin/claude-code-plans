// A tab left open across a redeploy still references the previous build's hashed chunks. Once the server stops
// serving one, the next lazy import() fails; reloading picks up the new build. A sessionStorage timestamp guards the
// reload so a chunk that is genuinely missing from the new build shows the error instead of reloading forever.
// An import also fails while the server is down, when a reload would trade the page for the browser's error page, so
// the page reloads only once the server answers.

export const STALE_CHUNK_RELOAD_KEY = "ccb:stale-chunk-reload-at";
export const STALE_CHUNK_GUARD_MS = 30_000;

// Chrome, Safari and Firefox word a failed dynamic import differently; Vite's preload helper adds the CSS one.
const STALE_CHUNK_MESSAGE =
	/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS for/;

export interface StaleChunkReloadDeps
{
	storage: () => Storage;
	reload: () => void;
	now: () => number;
	/** Whether the server answers one request now. */
	serverAnswers: () => Promise<boolean>;
}

export const browserStaleChunkDeps: StaleChunkReloadDeps =
{
	storage: () => window.sessionStorage,
	reload: () =>
	{
		window.location.reload();
	},
	now: () => Date.now(),
	serverAnswers: async () =>
		fetch(
			"/api/local-user",
			{
				cache: "no-store",
			},
		).then(
			// A proxy in front of a stopped server answers with a 502.
			(response) => response.ok,
			() => false,
		),
};

export function isStaleChunkError(error: unknown): boolean
{
	return error instanceof Error && STALE_CHUNK_MESSAGE.test(error.message);
}

/* Upstream `dej`: V8's SyntaxError messages for a script cut off or corrupted in transit. */
const SCRIPT_PARSE_MESSAGES = new Set([
	"Invalid or unexpected token",
	"missing ) after argument list",
	"Invalid destructuring assignment target",
	"Invalid left-hand side in assignment",
	"Invalid regular expression: missing /",
	"Invalid shorthand property initializer",
	"Invalid Unicode escape sequence",
	"Missing } in template expression",
	"Missing initializer in destructuring declaration",
	"Unexpected number",
	"Unexpected strict mode reserved word",
	"Unexpected string",
	"Unexpected end of input",
]);

/** Why a reload would fix this error, if it would: upstream `ag` (`e7(error)?.a`). */
export type ReloadReason = "script_parse" | "chunk_load";

export function reloadReason(error: unknown): ReloadReason | undefined
{
	if (!(error instanceof Error)) return undefined;
	if (error.name === "SyntaxError" && SCRIPT_PARSE_MESSAGES.has(error.message)) return "script_parse";
	if (isStaleChunkError(error)) return "chunk_load";
	return undefined;
}

/** The chunk URL a stale-chunk error names (upstream ErrorView's `file`), when its message has one. */
export function staleChunkFile(error: unknown): string | undefined
{
	if (!(error instanceof Error) || !STALE_CHUNK_MESSAGE.test(error.message)) return undefined;
	return /https?:\/\/\S+/.exec(error.message)?.[0];
}

/** Whether a stale-chunk reload already happened within the guard window, so another one would loop. */
export function staleChunkReloadRecent(deps: StaleChunkReloadDeps = browserStaleChunkDeps): boolean
{
	try
	{
		const last = Number(deps.storage().getItem(STALE_CHUNK_RELOAD_KEY));
		return Number.isFinite(last) && last > 0 && deps.now() - last < STALE_CHUNK_GUARD_MS;
	}
	catch
	{
		return false;
	}
}

/** Reloads the page unless one already happened within the guard window; returns whether it reloaded. */
function claimReload(deps: StaleChunkReloadDeps): boolean
{
	if (staleChunkReloadRecent(deps)) return false;
	try
	{
		deps.storage().setItem(STALE_CHUNK_RELOAD_KEY, String(deps.now()));
	}
	catch
	{
		// Without a stored guard a reload could loop, so leave the error visible.
		return false;
	}
	deps.reload();
	return true;
}

/** `waiting`: the server is down, so the page reloads when the event stream connects. `blocked`: the guard refused. */
export type StaleChunkOutcome = "reloading" | "waiting" | "blocked";

export interface StaleChunkReloader
{
	/** Reloads for a failed chunk if the server answers, or else leaves the reload to `streamConnected`. */
	chunkFailed: () => Promise<StaleChunkOutcome>;
	/** The event stream connected, so the server is up: runs the reload that waits for it, if any. */
	streamConnected: () => void;
}

export function createStaleChunkReloader(deps: StaleChunkReloadDeps): StaleChunkReloader
{
	let outcome: StaleChunkOutcome | undefined;
	let asking: Promise<StaleChunkOutcome> | undefined;

	const reloadIfWaiting = (): void =>
	{
		if (outcome === "waiting") outcome = claimReload(deps) ? "reloading" : "blocked";
	};
	const ask = async (): Promise<StaleChunkOutcome> =>
	{
		// Waiting from the start: the stream may connect before a request sent to the stopped server fails.
		outcome = "waiting";
		if (await deps.serverAnswers()) reloadIfWaiting();
		asking = undefined;
		return outcome;
	};
	return {
		chunkFailed: async () =>
		{
			// The same failure arrives as a preload error, a rejection and a route error while the page unloads.
			if (outcome === "reloading" && staleChunkReloadRecent(deps)) return outcome;
			asking ??= ask();
			return asking;
		},
		streamConnected: reloadIfWaiting,
	};
}

const browserReloader = createStaleChunkReloader(browserStaleChunkDeps);

export const reloadForStaleChunk = browserReloader.chunkFailed;
export const reloadOnStreamConnect = browserReloader.streamConnected;

/**
 * Listens for Vite's preload errors and bare dynamic-import rejections; returns the uninstaller. The errors are still
 * thrown, so the part that needed the chunk shows its error state for as long as the page stays.
 */
export function installStaleChunkReload(
	target: EventTarget,
	reloader: StaleChunkReloader = browserReloader,
): () => void
{
	const onPreloadError = (): void =>
	{
		void reloader.chunkFailed();
	};
	const onUnhandledRejection = (event: Event): void =>
	{
		const reason: unknown = "reason" in event ? event.reason : undefined;
		if (isStaleChunkError(reason)) void reloader.chunkFailed();
	};
	target.addEventListener("vite:preloadError", onPreloadError);
	target.addEventListener("unhandledrejection", onUnhandledRejection);
	return () =>
	{
		target.removeEventListener("vite:preloadError", onPreloadError);
		target.removeEventListener("unhandledrejection", onUnhandledRejection);
	};
}
