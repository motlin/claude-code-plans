/**
 * Where focus goes after "Keep editing" in a "Discard unsaved changes?" dialog (upstream c87036da5 `n1`): a control
 * with a keyboard focus ring gets focus back, and otherwise it moves into the file.
 */

const EDITOR_SELECTOR = '[contenteditable="true"], textarea';

/** Whether the control that asks has the focus ring. Read it before the dialog takes focus. */
export function askedWithFocusRing(): boolean
{
	return document.activeElement?.matches(":focus-visible") === true;
}

/**
 * The element to focus in `viewer`, or null for the dialog's usual return to the control that asked, which a pane
 * behind another tab needs too, since it can't take focus.
 */
export function keepEditingFocus(focusRing: boolean, viewer: HTMLElement | null): HTMLElement | null
{
	if (focusRing || viewer === null) return null;
	if (viewer.closest("[hidden], [inert]") !== null) return null;
	return viewer.querySelector<HTMLElement>(EDITOR_SELECTOR) ?? viewer;
}
