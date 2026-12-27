import {useCallback, useSyncExternalStore} from "react";

/** What the person dismissed from under a turn (upstream's `Dr` entries, c4ea84cb3). */
export interface NextStepDismissal
{
	/** The last thing the person sent; null when the loaded transcript has none. */
	promptKey: string | null;
	/** The slash correction the row offered then. */
	correction: string | undefined;
}

const REMEMBERED_SESSIONS = 100;
/** The last dismissal in each of the 100 sessions dismissed last, forgotten on reload as upstream. */
const dismissals = new Map<string, NextStepDismissal>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () =>
	{
		listeners.delete(listener);
	};
}

export function clearNextStepDismissals(): void
{
	dismissals.clear();
}

/** Upstream's `Nr`. */
export function dismissNextStep(sessionId: string, dismissal: NextStepDismissal): void
{
	dismissals.delete(sessionId);
	dismissals.set(sessionId, dismissal);
	for (const oldest of dismissals.keys())
	{
		if (dismissals.size <= REMEMBERED_SESSIONS) break;
		dismissals.delete(oldest);
	}
	for (const listener of listeners) listener();
}

/** Upstream's `Pt` (c9bd7af9c): the row stays hidden until the next prompt, or until it offers another correction. */
export function useNextStepDismissed(sessionId: string, {promptKey, correction}: NextStepDismissal): boolean
{
	const dismissal = useSyncExternalStore(
		subscribe,
		useCallback(() => dismissals.get(sessionId), [sessionId]),
		() => undefined,
	);
	return dismissal?.promptKey === promptKey && (correction === undefined || correction === dismissal.correction);
}
