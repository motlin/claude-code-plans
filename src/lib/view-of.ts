/**
 * The window a node lives in. The side chat's pop-out renders through a portal into another window, and nodes there
 * have that window's own DOM classes, so the page's global `HTMLElement` never matches them: check a node with
 * `node instanceof viewOf(node).HTMLElement`. Anything outside a window's document gets the page's window.
 */
export function viewOf(target: EventTarget | null | undefined): Window & typeof globalThis
{
	return (target as Partial<Node> | null | undefined)?.ownerDocument?.defaultView ?? window;
}
