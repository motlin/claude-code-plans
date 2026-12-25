/** `"filter"` shows the tree beside an open file; `"list"` gives the pane over to it. Both focus the filter. */
export type FilesFocusRequest = "filter" | "list";

/** Set by whatever opens the Files pane or asks for its list, consumed by the pane that is open or mounts next. */
let pendingRequest: FilesFocusRequest | null = null;
const listeners = new Set<() => void>();

/** Asks the Files pane to show its tree and focus the filter, now if it is open, else once it mounts. */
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
