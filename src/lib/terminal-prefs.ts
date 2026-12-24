import {useSyncExternalStore} from "react";
import {isMotionReduced, subscribeReducedMotion} from "./reduced-motion";

export const TERMINAL_CURSOR_STYLES = ["block", "bar", "underline"] as const;
export const TERMINAL_SCROLLBACK_CHOICES = [1000, 5000, 10_000] as const;

export type TerminalCursorStyle = (typeof TERMINAL_CURSOR_STYLES)[number];
export type TerminalScrollback = (typeof TERMINAL_SCROLLBACK_CHOICES)[number];

export type TerminalPrefs =
{
	cursorStyle: TerminalCursorStyle;
	cursorBlink: boolean;
	copyOnSelect: boolean;
	scrollback: TerminalScrollback;
};

/** Upstream's four per-browser keys, each holding a JSON value. */
const CURSOR_STYLE_KEY = "epitaxy-terminal-cursor-style";
const CURSOR_BLINK_KEY = "epitaxy-terminal-cursor-blink";
const COPY_ON_SELECT_KEY = "epitaxy-terminal-copy-on-select";
const SCROLLBACK_KEY = "epitaxy-terminal-scrollback";
const KEYS = [CURSOR_STYLE_KEY, CURSOR_BLINK_KEY, COPY_ON_SELECT_KEY, SCROLLBACK_KEY];

const DEFAULT_TERMINAL_PREFS: TerminalPrefs =
{
	cursorStyle: "block",
	cursorBlink: true,
	copyOnSelect: false,
	scrollback: 10_000,
};

const listeners = new Set<() => void>();
// Storage can be unavailable (private mode); a change is still remembered for this visit.
const memory = new Map<string, string>();
// useSyncExternalStore needs the same object back until a stored value changes.
let cachedSignature: string | undefined;
let cachedPrefs = DEFAULT_TERMINAL_PREFS;

function notify(): void
{
	for (const listener of listeners) listener();
}

function readRaw(key: string): string | null
{
	try
	{
		return localStorage.getItem(key);
	}
	catch
	{
		return memory.get(key) ?? null;
	}
}

function parse(raw: string | null): unknown
{
	if (raw === null) return undefined;
	try
	{
		return JSON.parse(raw);
	}
	catch
	{
		return undefined;
	}
}

/** The stored prefs; an absent, unknown or unparsable value reads as upstream's default. */
export function readTerminalPrefs(): TerminalPrefs
{
	const raws = KEYS.map(readRaw);
	const signature = JSON.stringify(raws);
	if (signature === cachedSignature) return cachedPrefs;
	const [cursorStyle, cursorBlink, copyOnSelect, scrollback] = raws.map(parse);
	cachedSignature = signature;
	cachedPrefs =
	{
		cursorStyle:
			TERMINAL_CURSOR_STYLES.find((style) => style === cursorStyle) ?? DEFAULT_TERMINAL_PREFS.cursorStyle,
		cursorBlink: cursorBlink !== false,
		copyOnSelect: copyOnSelect === true,
		scrollback:
			TERMINAL_SCROLLBACK_CHOICES.find((lines) => lines === scrollback) ?? DEFAULT_TERMINAL_PREFS.scrollback,
	};
	return cachedPrefs;
}

function write(key: string, value: TerminalPrefs[keyof TerminalPrefs]): void
{
	const raw = JSON.stringify(value);
	memory.set(key, raw);
	try
	{
		localStorage.setItem(key, raw);
	}
	catch
	{
		// Kept in memory above.
	}
	notify();
}

export function setTerminalCursorStyle(cursorStyle: TerminalCursorStyle): void
{
	write(CURSOR_STYLE_KEY, cursorStyle);
}

export function setTerminalCursorBlink(cursorBlink: boolean): void
{
	write(CURSOR_BLINK_KEY, cursorBlink);
}

export function setTerminalCopyOnSelect(copyOnSelect: boolean): void
{
	write(COPY_ON_SELECT_KEY, copyOnSelect);
}

export function setTerminalScrollback(scrollback: TerminalScrollback): void
{
	write(SCROLLBACK_KEY, scrollback);
}

function onStorage(event: StorageEvent): void
{
	if (event.key === null || KEYS.includes(event.key)) notify();
}

export function subscribeTerminalPrefs(listener: () => void): () => void
{
	if (listeners.size === 0) window.addEventListener("storage", onStorage);
	listeners.add(listener);
	return () =>
	{
		listeners.delete(listener);
		if (listeners.size === 0) window.removeEventListener("storage", onStorage);
	};
}

type TerminalCursorOptions =
{
	cursorStyle?: TerminalCursorStyle;
	cursorBlink?: boolean;
};

/** The part of a ghostty Terminal the cursor prefs set; its options re-apply live when assigned. */
type CursorTerminal =
{
	options: TerminalCursorOptions;
};

/** The cursor a terminal should show: the stored style, blinking unless reduced motion holds it off. */
export function terminalCursorOptions(prefs: TerminalPrefs, reducedMotion: boolean): Required<TerminalCursorOptions>
{
	return {
		cursorStyle: prefs.cursorStyle,
		cursorBlink: prefs.cursorBlink && !reducedMotion,
	};
}

export function applyTerminalCursorPrefs(terminal: CursorTerminal, prefs: TerminalPrefs, reducedMotion: boolean): void
{
	Object.assign(terminal.options, terminalCursorOptions(prefs, reducedMotion));
}

/**
 * Applies the cursor prefs to an open terminal now and whenever they or the reduced-motion state
 * change. `blinkAllowed` is false while the terminal takes no input (an ended shell, a read-only
 * view); call `apply` when its answer changes.
 */
export function followTerminalCursorPrefs(
	terminal: CursorTerminal,
	blinkAllowed: () => boolean,
):
{
	apply: () => void;
	dispose: () => void;
}
{
	const apply = (): void =>
	{
		applyTerminalCursorPrefs(terminal, readTerminalPrefs(), isMotionReduced() || !blinkAllowed());
	};
	const unsubscribePrefs = subscribeTerminalPrefs(apply);
	const unsubscribeMotion = subscribeReducedMotion(apply);
	apply();
	return {
		apply,
		dispose: () =>
		{
			unsubscribePrefs();
			unsubscribeMotion();
		},
	};
}

function getServerSnapshot(): TerminalPrefs
{
	return DEFAULT_TERMINAL_PREFS;
}

/** The stored prefs, re-rendering when one changes; the defaults on the server and in the hydrate pass. */
export function useTerminalPrefs(): TerminalPrefs
{
	return useSyncExternalStore(subscribeTerminalPrefs, readTerminalPrefs, getServerSnapshot);
}
