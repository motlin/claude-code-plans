/**
 * `"list"` gives the pane over to the tree and focuses its filter. `"shortcut"` and `"palette"` focus the filter only
 * when no file is open or the tree is already shown; otherwise `"shortcut"` focuses the open file and `"palette"` nothing.
 */
export type FilesFocusRequest = "shortcut" | "palette" | "list";

/** Set by whatever opens the Files pane or asks for its list, consumed by the pane that is open or mounts next. */
let pendingRequest: FilesFocusRequest | null = null;
const listeners = new Set<() => void>();

/** Asks the Files pane to take focus by the request's rule, now if it is open, else once it mounts. */
export function requestFilesFocus(request: FilesFocusRequest): void
{
	pendingRequest = request;
	for (const listener of listeners) listener();
}

/** The pending request, if any; clears it so only one pane answers it. */
export function consumeFilesFocus(): FilesFocusRequest | null
{
	const request = pendingRequest;
	pendingRequest = null;
	return request;
}

export function subscribeFilesFocus(listener: () => void): () => void
{
	listeners.add(listener);
	return () => listeners.delete(listener);
}
