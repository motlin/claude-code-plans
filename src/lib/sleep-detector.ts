/** The computer slept: the last moment it was known awake, when it was next seen awake, and who was working. */
export interface SleepEvent
{
	suspendedAt: number;
	wakeAt: number;
	sessionIds: string[];
}

interface SleepDetectorOptions
{
	/** Wall clock in epoch ms, which keeps counting while the computer sleeps. */
	now: () => number;
	tickMs: number;
	/** Ticks further apart than this mean the computer slept in between. */
	gapMs: number;
	workingSessionIds: () => string[];
	onWake: (event: SleepEvent) => void;
}

export interface SleepDetector
{
	/** Runs a tick now, for a caller that must know of a sleep before the interval's next tick. */
	check(): void;
	stop(): void;
}

/**
 * Notices that the computer slept by comparing the clock with the previous tick of an interval, which cannot fire
 * during sleep. A sleep that interrupted no working session is not reported.
 */
export function createSleepDetector({
	now,
	tickMs,
	gapMs,
	workingSessionIds,
	onWake,
}: SleepDetectorOptions): SleepDetector
{
	let lastTick = now();
	let workingAtLastTick = workingSessionIds();

	function check(): void
	{
		const suspendedAt = lastTick;
		const sessionIds = workingAtLastTick;
		lastTick = now();
		workingAtLastTick = workingSessionIds();
		if (lastTick - suspendedAt > gapMs && sessionIds.length > 0)
		{
			onWake(
				{
					suspendedAt,
					wakeAt: lastTick,
					sessionIds,
				},
			);
		}
	}

	const timer = setInterval(check, tickMs);
	return {
		check,
		stop: () =>
		{
			clearInterval(timer);
		},
	};
}
