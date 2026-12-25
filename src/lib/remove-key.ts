import type {KeyboardEvent} from "react";

/** Upstream's `Fi` test: Delete or Backspace on a focused attachment removes it; modifiers, key repeat and IME composition don't. */
export function isRemoveKey(event: KeyboardEvent): boolean
{
	if (event.key !== "Delete" && event.key !== "Backspace") return false;
	if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
	return !event.repeat && !event.nativeEvent.isComposing;
}
