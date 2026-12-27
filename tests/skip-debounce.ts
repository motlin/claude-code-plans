import {vi} from "vite-plus/test";

/**
 * Makes a debounce of any of these exact lengths fire on the next timer turn, still after the typing that scheduled it,
 * so a test that waits for the settled query does not wait the debounce out for real. Every other timer keeps its
 * delay, and a test that installs fake timers still sees the real lengths. vi.unstubAllGlobals() undoes it.
 */
export function skipDebounce(...debounceLengthsMs: readonly number[]): void
{
	const realSetTimeout = globalThis.setTimeout;
	vi.stubGlobal("setTimeout", (callback: (...args: unknown[]) => void, delayMs?: number, ...args: unknown[]) =>
		realSetTimeout(callback, delayMs !== undefined && debounceLengthsMs.includes(delayMs) ? 0 : delayMs, ...args),
	);
}
