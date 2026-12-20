import {useShortcut} from "../../hooks/use-shortcut";
import {assertNever} from "../../lib/assert-never";
import {usePaneHost, useSidePanel} from "./pane-host-context";
import {openNewTerminal, requestTerminalFocus} from "./pending-terminal-focus";
import {terminalShortcutAction} from "./terminal-shortcut-action";

const TERMINAL_FOCUS_SELECTOR = '[data-pane-kind="terminal"] [data-terminal-focus]';

function focusTerminal(): void
{
	document.querySelector<HTMLElement>(TERMINAL_FOCUS_SELECTOR)?.focus();
}

function isFocusInTerminal(): boolean
{
	return document.activeElement?.closest('[data-pane-kind="terminal"]') != null;
}

/**
 * ⌃` opens (as a side panel tab), focuses or closes the Terminal pane, kept apart from the pane's renderer so the cold load skips it.
 * ⌃⇧` from anywhere outside the pane is upstream's opener: a new Shell tab, focused, opening the pane if needed.
 * Inside the pane the pane's own handler takes it.
 */
export function TerminalPaneShortcut({available, shells}: {available: boolean; shells: boolean})
{
	const host = usePaneHost();
	const {panel} = useSidePanel();
	useShortcut(
		"new_terminal",
		() =>
		{
			if (isFocusInTerminal()) return false;
			openNewTerminal(host);
			return true;
		},
		{
			disabled: !shells,
		},
	);
	useShortcut("toggle_terminal", () =>
	{
		const action = terminalShortcutAction(
			{
				available,
				open: host.isOpen("terminal"),
				behind: panel !== null && panel.active !== "terminal" && panel.tabs.includes("terminal"),
				focusedTile: host.layout.focused,
				focusInTerminal: isFocusInTerminal(),
			},
		);
		switch (action)
		{
			case "noop":
				return false;
			case "open":
				// Upstream's onTerminalShortcut opens a closed terminal with setSidePane, a tile outside any
				// arrangement, which the tabbed build shows as a side panel tab, the same as a pane toggle. A tab behind
				// another comes to the front through the same toggle (upstream toggleSidePane) and mounts focused.
				requestTerminalFocus();
				host.togglePane("terminal");
				return true;
			case "close":
				host.closePane("terminal");
				return true;
			case "focus":
			case "caret":
				focusTerminal();
				return true;
			default:
				return assertNever(action);
		}
	});
	return null;
}
