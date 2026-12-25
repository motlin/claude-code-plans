import {useEffect, useMemo} from "react";

import {type FetchScheduler, type FetchSchedulerView, createFetchScheduler} from "../lib/diff-fetch-scheduler";

interface SharedScheduler
{
	scheduler: FetchScheduler;
	views: number;
}

const sharedBySession = new Map<string, SharedScheduler>();

// Upstream `Es`.
function sharedScheduler(sessionId: string): FetchScheduler
{
	const existing = sharedBySession.get(sessionId);
	if (existing !== undefined) return existing.scheduler;
	const scheduler = createFetchScheduler();
	sharedBySession.set(
		sessionId,
		{
			scheduler,
			views: 0,
		},
	);
	return scheduler;
}

/**
 * This view's handle on the session's diff fetch scheduler (upstream c44d00c7f `Ds`). Every view of a session shares one
 * scheduler, and so its slots; the last view to unmount drops it.
 */
export function useDiffFetchScheduler(sessionId: string): FetchSchedulerView
{
	const {scheduler, view} = useMemo(() =>
	{
		const shared = sharedScheduler(sessionId);
		return {
			scheduler: shared,
			view: shared.attach(),
		};
	}, [sessionId]);
	useEffect(() =>
	{
		let shared = sharedBySession.get(sessionId);
		// The entry is gone when another view's unmount dropped it between this view's render and its effect.
		if (shared?.scheduler !== scheduler)
		{
			shared =
			{
				scheduler,
				views: 0,
			};
			sharedBySession.set(sessionId, shared);
		}
		const entry = shared;
		entry.views += 1;
		return () =>
		{
			view.detach();
			entry.views -= 1;
			if (entry.views === 0 && sharedBySession.get(sessionId) === entry) sharedBySession.delete(sessionId);
		};
	}, [sessionId, scheduler, view]);
	return view;
}
