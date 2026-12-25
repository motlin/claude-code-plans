/**
 * Upstream's emptyFilesTab: the sessions whose own "Files" tab stays beside the open files. In memory only, so it
 * survives hiding the side panel and a reload drops it.
 */
const sessions = new Set<string>();

export function hasEmptyFilesTab(sessionId: string): boolean
{
	return sessions.has(sessionId);
}

export function setEmptyFilesTab(sessionId: string, open: boolean): void
{
	if (open) sessions.add(sessionId);
	else sessions.delete(sessionId);
}

/** Test seam: forget every session's tab. */
export function resetEmptyFilesTabs(): void
{
	sessions.clear();
}
