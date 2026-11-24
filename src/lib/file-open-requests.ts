import type {FileRef} from "./file-refs";

/**
 * A per-session request to the Files pane: a mounted pane handles it at once; otherwise the latest one
 * waits until the pane mounts and takes it.
 */
function requestChannel<T>()
{
	const listeners = new Map<string, Set<(request: T) => void>>();
	const pendingBySession = new Map<string, T>();
	return {
		request: (sessionId: string, request: T): void =>
		{
			const sessionListeners = listeners.get(sessionId);
			if (sessionListeners === undefined || sessionListeners.size === 0)
			{
				pendingBySession.set(sessionId, request);
				return;
			}
			for (const listener of sessionListeners) listener(request);
		},
		takePending: (sessionId: string): T | null =>
		{
			const request = pendingBySession.get(sessionId) ?? null;
			pendingBySession.delete(sessionId);
			return request;
		},
		listen: (sessionId: string, listener: (request: T) => void): (() => void) =>
		{
			const sessionListeners = listeners.get(sessionId) ?? new Set();
			sessionListeners.add(listener);
			listeners.set(sessionId, sessionListeners);
			return () =>
			{
				sessionListeners.delete(listener);
				if (sessionListeners.size === 0) listeners.delete(sessionId);
			};
		},
	};
}

const fileOpens = requestChannel<FileRef>();
const folderReveals = requestChannel<string>();

/** Ask the session's Files pane to open `ref` as a preview tab. */
export const requestFileOpen = fileOpens.request;

/** Take the file open requested while the session's Files pane was closed, if any. */
export const takePendingFileOpen = fileOpens.takePending;

export const onFileOpenRequest = fileOpens.listen;

/** Ask the session's Files pane to reveal the absolute folder `path` in its tree. */
export const requestFolderReveal = folderReveals.request;

/** Take the folder reveal requested while the session's Files pane was closed, if any. */
export const takePendingFolderReveal = folderReveals.takePending;

export const onFolderRevealRequest = folderReveals.listen;
