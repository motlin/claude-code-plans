/** What the nested-sessions archive prompt says about a family head. */
export interface NestedArchiveFacts
{
	/** The head's name, or null for the unnamed "This session…" sentence (see `confirmSessionName`). */
	title: string | null;
	/** Unarchived nested sessions, at least one. */
	nestedCount: number;
	workingCount: number;
}

/** Upstream `In` (`uJzS+s`, unnamed `5rZibb`) and, when a nested session is working, `G1uB+f`. */
export function nestedArchiveDescription({title, nestedCount, workingCount}: NestedArchiveFacts): string
{
	const subject = title === null ? "This session" : `“${title}”`;
	const [nested, moves] =
		nestedCount === 1
			? ["a nested session", "the nested one moves"]
			: [`${nestedCount} nested sessions`, "the nested ones move"];
	const family = `${subject} has ${nested}. Archive only this session and ${moves} to the top level.`;
	if (workingCount === 0) return family;
	const working =
		workingCount === 1
			? "A nested session is still working and stops if you archive it too."
			: `${workingCount} nested sessions are still working and stop if you archive them too.`;
	return `${family} ${working}`;
}

/** Upstream `d8suG8`, counting only the nested sessions that couldn't be detached. */
export function detachFailedMessage(failedCount: number): string
{
	const nested = failedCount === 1 ? "a nested session" : `${failedCount} nested sessions`;
	return `Couldn’t move ${nested} to the top level, so the session wasn’t archived. Try again.`;
}

/** Upstream `+ghh1m`, counting the head with its nested sessions. */
export function archiveFamilyLabel(nestedCount: number): string
{
	return nestedCount === 1 ? "Archive 2 sessions" : `Archive all ${nestedCount + 1} sessions`;
}
