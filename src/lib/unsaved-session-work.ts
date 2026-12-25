/** Edits on screen that are lost when their session is archived. */
interface UnsavedWork
{
	/** The session's UUID. */
	sessionId: string;
	/** Asks whether to discard the edits; false keeps them, and stops what would drop them. */
	ask: () => Promise<boolean>;
}

const registered = new Set<UnsavedWork>();
/** The sessions of each action that is running after its questions were answered. */
const running = new Set<readonly string[]>();

/** Registers edits to ask about while they are unsaved; returns the remover. */
export function registerUnsavedWork(work: UnsavedWork): () => void
{
	registered.add(work);
	return () =>
	{
		registered.delete(work);
	};
}

/** Whether a running action already asked about the session, so its own navigation must not ask again. */
export function mayLeave(sessionId: string): boolean
{
	return [...running].some((sessionIds) => sessionIds.includes(sessionId));
}

/**
 * Upstream shared-38 `Ao`: asks about the unsaved edits of each session in turn, then runs `run`. One "Keep editing"
 * stops the whole action.
 */
export async function withUnsavedWorkConfirmed(sessionIds: readonly string[], run: () => Promise<void>): Promise<void>
{
	const asked = sessionIds.flatMap((sessionId) => [...registered].filter((work) => work.sessionId === sessionId));
	for (const work of asked)
	{
		// The questions come one at a time, and edits saved since then need none.
		if (registered.has(work) && !(await work.ask())) return;
	}
	running.add(sessionIds);
	try
	{
		await run();
	}
	finally
	{
		running.delete(sessionIds);
	}
}
