import {spawnSync} from "node:child_process";

/** The computer slept: the last moment it was known awake, when it woke, and who was working. */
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
	/** Ticks further apart than this mean the computer may have slept in between. */
	gapMs: number;
	workingSessionIds: () => string[];
	/** When the computer last woke, in epoch ms, or null where that is unknown. */
	readWakeTime: () => number | null;
	onWake: (event: SleepEvent) => void;
}

export interface SleepDetector
{
	/** Runs a tick now, for a caller that must know of a sleep before the interval's next tick. */
	check(): void;
	stop(): void;
}

/**
 * When the computer woke, if it slept between two moments in epoch ms, or null if it did not. A frozen process looks
 * the same as a sleep to its timers; only the computer's own wake time tells them apart.
 */
export function wakeTimeBetween(readWakeTime: () => number | null, start: number, end: number): number | null
{
	const wakeAt = readWakeTime();
	return wakeAt === null || wakeAt <= start || wakeAt > end ? null : wakeAt;
}

/**
 * Notices that the computer slept by comparing the clock with the previous tick of an interval, which cannot fire
 * during sleep. A frozen process misses ticks too, so a long gap counts only when the computer's own wake time falls
 * inside it. A sleep that interrupted no working session is not reported.
 */
export function createSleepDetector({
	now,
	tickMs,
	gapMs,
	workingSessionIds,
	readWakeTime,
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
		if (lastTick - suspendedAt <= gapMs || sessionIds.length === 0) return;
		const wakeAt = wakeTimeBetween(readWakeTime, suspendedAt, lastTick);
		if (wakeAt === null) return;
		onWake(
			{
				suspendedAt,
				wakeAt,
				sessionIds,
			},
		);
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

/** The epoch ms in `sysctl -n kern.waketime` output such as `{ sec = 946684893, usec = 313911 } Sat Jan  1 …`. */
export function parseWakeTime(output: string): number | null
{
	const match = /\bsec = (\d+), usec = (\d+)/.exec(output);
	return match === null ? null : Number(match[1]) * 1000 + Math.floor(Number(match[2]) / 1000);
}

/** When this Mac last woke; null on any other system. */
export function readMacWakeTime(): number | null
{
	if (process.platform !== "darwin") return null;
	const {stdout} = spawnSync(
		"/usr/sbin/sysctl",
		["-n", "kern.waketime"],
		{
			encoding: "utf8",
		},
	);
	return parseWakeTime(stdout);
}
