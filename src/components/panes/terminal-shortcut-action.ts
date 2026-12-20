import type {TileId} from "../../lib/pane-layout";

export type TerminalShortcutAction = "noop" | "open" | "focus" | "close" | "caret";

/**
 * Upstream's ⌃` state machine: nothing without a transport, open a closed
 * pane or bring a side panel tab behind another to the front (both through
 * upstream's toggleSidePane), pull focus over from another tile, close when
 * focus is already inside the terminal, and otherwise put the caret back into
 * the active terminal.
 */
export function terminalShortcutAction({
	available,
	open,
	behind = false,
	focusedTile,
	focusInTerminal,
}: {
	available: boolean;
	open: boolean;
	/** Terminal is a side panel tab with another tab shown in front of it. */
	behind?: boolean;
	focusedTile: TileId;
	focusInTerminal: boolean;
}): TerminalShortcutAction
{
	if (!available) return "noop";
	if (!open || behind) return "open";
	if (focusInTerminal) return "close";
	if (focusedTile !== "terminal") return "focus";
	return "caret";
}
