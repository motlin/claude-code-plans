import {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from "react";

import type {ToastOptions} from "../components/toast-context";
import {sendHerdrPrompt, type SendHerdrPromptOptions} from "../lib/api/herdr";
import {loopHiddenAt, type SessionLoop} from "../lib/routines";

/** Upstream's `Z/j4hc` toast for any message that fails to send. */
const SEND_FAILED = "Message couldn’t be sent. Try again.";

interface LoopStops
{
	/** The loops asked to stop and still listed, by job id. */
	stopping: ReadonlyMap<string, SessionLoop>;
	/** What the last loops to go were, for the polite regions; empty again from the next press. */
	announcement: string;
}

const NONE: LoopStops =
{
	stopping: new Map(),
	announcement: "",
};

/** Upstream's `stoppingIdsBySession` loops, kept outside React so the pane and the rail card read the same set. */
const stopsBySession = new Map<string, LoopStops>();
const listeners = new Set<() => void>();

function setStops(sessionId: string, stops: LoopStops): void
{
	stopsBySession.set(sessionId, stops);
	for (const listener of listeners) listener();
}

function release(sessionId: string, loopIds: ReadonlySet<string>, announcement: string): void
{
	const {stopping} = stopsBySession.get(sessionId) ?? NONE;
	setStops(
		sessionId,
		{
			stopping: new Map([...stopping].filter(([id]) => !loopIds.has(id))),
			announcement,
		},
	);
}

/** Test seam: forget every stop in flight. */
export function resetStoppingLoops(): void
{
	stopsBySession.clear();
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () =>
	{
		listeners.delete(listener);
	};
}

function useLoopStops(sessionId: string): LoopStops
{
	const snapshot = useCallback(() => stopsBySession.get(sessionId) ?? NONE, [sessionId]);
	return useSyncExternalStore(subscribe, snapshot, () => NONE);
}

/** The session's loops whose stop was sent and that are still listed, by job id. */
export function useStoppingLoops(sessionId: string): ReadonlyMap<string, SessionLoop>
{
	return useLoopStops(sessionId).stopping;
}

/** "Loop stopped" or "Scheduled prompt stopped" once a stopping loop goes while the caller is mounted, else empty. */
export function useLoopStopAnnouncement(sessionId: string): string
{
	const stops = useLoopStops(sessionId);
	const [atMount] = useState(stops);
	return stops === atMount ? "" : stops.announcement;
}

export interface LoopStop
{
	/** Asks Claude to cancel the loop; false when that was already asked. */
	stop: (loop: SessionLoop) => boolean;
}

export interface LoopStopOptions
{
	sessionId: string;
	/** A live pane that accepts writes, on a session that isn't archived. */
	enabled: boolean;
	/** The session's listed loops. */
	loops: readonly SessionLoop[];
	toast: (options: ToastOptions) => void;
	send?: (sessionId: string, prompt: string, options: SendHerdrPromptOptions) => Promise<void>;
}

/**
 * Upstream's `AP`: a loop's Stop sends Claude a message to cancel it, typed in mid-turn while Claude works like the
 * composer's own, and the loop stays "Stop requested…" until it leaves the list. A failed send releases it with an
 * error toast. Null when the session can't take writes, so no Stop renders.
 */
export function useLoopStop({
	sessionId,
	enabled,
	loops,
	toast,
	send = sendHerdrPrompt,
}: LoopStopOptions): LoopStop | null
{
	const listed = useRef<ReadonlySet<string>>(new Set());
	useEffect(() =>
	{
		const before = listed.current;
		const ids = new Set(loops.map((loop) => loop.id));
		listed.current = ids;
		const {stopping} = stopsBySession.get(sessionId) ?? NONE;
		// A loop this page never listed may only not have loaded yet.
		const gone = [...stopping.values()].filter((loop) => before.has(loop.id) && !ids.has(loop.id));
		if (gone.length === 0) return;
		// Upstream: a one-time prompt that ran out by itself wasn't stopped.
		const now = Date.now();
		const stopped = gone.filter((loop) => now < loopHiddenAt(loop));
		const kind = stopped.every((loop) => !loop.recurring) ? "Scheduled prompt" : "Loop";
		release(sessionId, new Set(gone.map((loop) => loop.id)), stopped.length === 0 ? "" : `${kind} stopped`);
	}, [loops, sessionId]);

	const stop = useCallback(
		(loop: SessionLoop) =>
		{
			const {stopping} = stopsBySession.get(sessionId) ?? NONE;
			if (stopping.has(loop.id)) return false;
			setStops(
				sessionId,
				{
					stopping: new Map(stopping).set(loop.id, loop),
					announcement: "",
				},
			);
			send(
				sessionId,
				`Cancel the recurring loop with job ID \`${loop.id}\` by calling CronDelete, then confirm.`,
				{
					midTurn: true,
				},
			).catch((error: unknown) =>
			{
				release(sessionId, new Set([loop.id]), "");
				toast(
					{
						kind: "error",
						message: SEND_FAILED,
						description: error instanceof Error ? error.message : String(error),
					},
				);
			});
			return true;
		},
		[sessionId, send, toast],
	);

	return useMemo(
		() =>
			enabled
				?
					{
						stop,
					}
				: null,
		[enabled, stop],
	);
}
