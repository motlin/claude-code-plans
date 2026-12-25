import {useCallback, useSyncExternalStore} from "react";

/** Upstream's filesTreeShown: the sessions whose tree is shown beside an open file, in memory so a reopened pane keeps it. */
const shownSessions = new Set<string>();
const listeners = new Set<() => void>();

function emit(): void
{
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Whether the session's tree is shown beside an open file, and its setter. */
export function useFilesTreeShown(sessionId: string): [boolean, (shown: boolean) => void]
{
	const shown = useSyncExternalStore(
		subscribe,
		() => shownSessions.has(sessionId),
		() => false,
	);
	const setShown = useCallback(
		(next: boolean) =>
		{
			if (next) shownSessions.add(sessionId);
			else shownSessions.delete(sessionId);
			emit();
		},
		[sessionId],
	);
	return [shown, setShown];
}

/** Test seam: forget every session's tree. */
export function resetFilesTreeShown(): void
{
	shownSessions.clear();
	emit();
}
