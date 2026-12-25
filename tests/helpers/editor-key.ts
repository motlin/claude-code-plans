import {fireEvent} from "@testing-library/react";

/**
 * Presses `key` with CodeMirror's Mod: Meta on macOS and Ctrl elsewhere. CodeMirror reads `navigator.platform`,
 * so a mocked user agent does not change which one it expects.
 */
export function pressEditorKey(content: Element, key: string, shiftKey = false): void
{
	const mac = navigator.platform.includes("Mac");
	fireEvent.keyDown(
		content,
		{
			key: shiftKey ? key.toUpperCase() : key,
			keyCode: key.toUpperCase().charCodeAt(0),
			ctrlKey: !mac,
			metaKey: mac,
			shiftKey,
		},
	);
}
