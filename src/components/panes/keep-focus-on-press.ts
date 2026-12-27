import type {MouseEvent} from "react";

/**
 * Upstream's mousedown handler on a pane's Close and on every tab's X: the press leaves focus where it is, so a pane
 * that closes with focus still inside can give it back.
 */
export function keepFocusOnPress(event: MouseEvent): void
{
	event.preventDefault();
}
