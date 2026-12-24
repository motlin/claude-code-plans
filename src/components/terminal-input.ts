import type {IDisposable, Terminal} from "ghostty-web";
import {useCallback, useEffect, useRef, useState} from "react";
import {dispatchShortcutEvent} from "../hooks/use-shortcut";
import {writeClipboardText} from "../lib/clipboard";
import {terminalHandlesKey} from "../lib/herdr/terminal-keys";
import {isMacPlatform, matchesShortcut} from "../lib/shortcuts/match";
import {type TerminalFindStep, terminalFindStepMode} from "../lib/terminal-find";
import {readTerminalPrefs} from "../lib/terminal-prefs";
import type {CommandScrollDirection} from "../lib/terminal-prompt-marks";
import
{
	attachTerminalSelection,
	browserLinkOpener,
	handleTerminalSelectionKey,
	openTerminalLink,
	type SelectableTerminal,
	type SelectionActions,
	TERMINAL_ATTACHED_MESSAGE,
	trimTerminalSelection,
} from "../lib/terminal-selection";

const ANNOUNCEMENT_MS = 3000;

/**
 * Copy and ⇧⌘L-attach for one terminal view. `actions` stays stable so the
 * terminal's key handler can hold it; `announcement` feeds the sr-only status.
 */
export function useTerminalSelectionActions(sessionId: string | null):
{
	actions: SelectionActions;
	announcement: string;
}
{
	const [announcement, setAnnouncement] = useState("");
	const sessionRef = useRef(sessionId);
	sessionRef.current = sessionId;
	const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(
		() => () =>
		{
			if (clearTimer.current) clearTimeout(clearTimer.current);
		},
		[],
	);

	const attach = useCallback((text: string) =>
	{
		if (sessionRef.current === null || !attachTerminalSelection(sessionRef.current, text)) return;
		setAnnouncement(TERMINAL_ATTACHED_MESSAGE);
		if (clearTimer.current) clearTimeout(clearTimer.current);
		clearTimer.current = setTimeout(() =>
		{
			setAnnouncement("");
		}, ANNOUNCEMENT_MS);
	}, []);

	const actions = useRef<SelectionActions>(
		{
			copy: (text) => void writeClipboardText(text),
			attach,
		},
	).current;

	return {
		actions,
		announcement,
	};
}

/**
 * Upstream's ⌘↑ / ⌘↓ (Ctrl off the Mac) in a terminal: jump to the previous or next command the shell marked.
 * Matched by `code` with key repeat allowed, and only claimed when `scrollToCommand` had marks to act on.
 */
function handleCommandScrollKey(
	event: KeyboardEvent,
	terminal: Terminal,
	scrollToCommand: (direction: CommandScrollDirection) => boolean,
): boolean
{
	if (terminal.buffer.active.type !== "normal") return false;
	if (event.code !== "ArrowUp" && event.code !== "ArrowDown") return false;
	const modifier = isMacPlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
	if (!modifier || event.shiftKey || event.altKey) return false;
	return scrollToCommand(event.code === "ArrowUp" ? "previous" : "next");
}

/** One terminal's find bar, as its key handler sees it. */
export interface TerminalFindControls
{
	open: () => void;
	/** False while the bar is closed, which leaves the key to the terminal. */
	step: (...args: Parameters<TerminalFindStep>) => boolean;
}

/**
 * Upstream's find keys in a terminal: ⌘F (Ctrl+F off the Mac) opens the bar, and ⌘G / ⇧⌘G (Ctrl+G and F3 off
 * the Mac) step it while it is open. Off the Mac a full-screen program on the alternate screen keeps them. The
 * page's own find bar stands down because the event is prevented.
 */
function handleFindKey(event: KeyboardEvent, terminal: Terminal, find: TerminalFindControls): boolean
{
	const opens = matchesShortcut(event, "find");
	const mode = terminalFindStepMode(event);
	if (!opens && mode === null) return false;
	if (!isMacPlatform() && terminal.buffer.active.type !== "normal") return false;
	if (mode !== null && !find.step(mode)) return false;
	event.preventDefault();
	if (opens && !event.repeat) find.open();
	return true;
}

type CopyOnSelectTerminal = SelectableTerminal &
	Pick<Terminal, "onSelectionChange"> &
	{
		options: Pick<Terminal["options"], "copyOnSelect">;
	};

/**
 * Upstream's Copy on select: a plain left drag copies its trimmed selection on release while the pref is on.
 * Ghostty's own copy, on by default and untrimmed, is turned off. A selection that changes outside that
 * mouse release (Select all, or one made by code) is never copied.
 */
export function installCopyOnSelect(
	terminal: CopyOnSelectTerminal,
	element: HTMLElement,
	copy: SelectionActions["copy"],
): IDisposable
{
	terminal.options.copyOnSelect = false;
	let release: MouseEvent | null = null;
	const onMouseUp = (event: MouseEvent): void =>
	{
		release = event;
	};
	const disarm = (): void =>
	{
		document.removeEventListener("mouseup", onMouseUp, true);
	};
	const onMouseDown = (event: MouseEvent): void =>
	{
		disarm();
		if (event.button !== 0 || event.ctrlKey) return;
		document.addEventListener(
			"mouseup",
			onMouseUp,
			{
				capture: true,
				once: true,
			},
		);
	};
	element.addEventListener("mousedown", onMouseDown, true);
	const selection = terminal.onSelectionChange(() =>
	{
		// The phase returns to NONE once the release has finished dispatching.
		if (release === null || release.eventPhase === Event.NONE) return;
		if (!readTerminalPrefs().copyOnSelect || !terminal.hasSelection()) return;
		const text = trimTerminalSelection(terminal.getSelection());
		if (text !== "") copy(text);
	});
	return {
		dispose: () =>
		{
			disarm();
			element.removeEventListener("mousedown", onMouseDown, true);
			selection.dispose();
		},
	};
}

/**
 * Key handling and links for an opened terminal. Selection chords come first, then the command-scroll keys
 * when the terminal tracks its shell's prompt marks, then find. Ghostty skips (and preventDefaults) keys the handler claims, which would
 * hide app chords from the document shortcut listener, so those are
 * dispatched to the app here. Links go through the "Open link?" confirm.
 */
export function installTerminalInput(
	terminal: Terminal,
	actions: SelectionActions,
	hasMultipleTabs: () => boolean = () => false,
	scrollToCommand?: (direction: CommandScrollDirection) => boolean,
	find?: TerminalFindControls,
): void
{
	terminal.attachCustomKeyEventHandler((event) =>
	{
		if (handleTerminalSelectionKey(event, terminal, actions)) return true;
		if (scrollToCommand && handleCommandScrollKey(event, terminal, scrollToCommand)) return true;
		if (find && handleFindKey(event, terminal, find)) return true;
		if (
			terminalHandlesKey(
				event,
				{
					multipleTabs: hasMultipleTabs(),
				},
			)
		)
			return false;
		dispatchShortcutEvent(event);
		return true;
	});
	terminal.options.onLinkActivate = (href) =>
	{
		openTerminalLink(href, browserLinkOpener);
	};
}
