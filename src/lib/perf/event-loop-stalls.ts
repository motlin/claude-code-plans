import {readMacWakeTime, wakeTimeBetween} from "../sleep-detector";

// While the server's event loop is blocked it answers nothing, and herdr drops a connection that sends nothing for 5s.
// In dev, nitro forwards every request to one worker thread. While that thread's event loop is blocked it cannot
// accept connections, so the proxy fails with "connect ETIMEDOUT". This monitor names what was running when the
// loop stalled: requests, scan steps and the other long server phases register themselves with trackActivity or
// trackActivitySync. Each stall also reports how much CPU the thread used meanwhile: a stall with little CPU was not
// this thread's code running but the thread waiting (a blocking syscall, a SQLite lock, or a busy machine).
//
// It runs in production too, because it costs next to nothing: measured on an M-series Mac under Node 26, a tick takes
// about 1 µs (ten a second, so 0.001% of the thread) and tracking an activity about 0.2 µs.

export interface EventLoopStall
{
	/** When the monitor's timer last fired on time, in epoch ms: the stall began within one interval of it. */
	startedAt: number;
	/** How much later than scheduled the monitor's timer fired, in milliseconds: a lower bound on the stall. */
	durationMs: number;
	/** CPU time this thread used over the window, in milliseconds, including garbage collection on the thread. */
	cpuMs: number;
	/** Labels of the activities that were running at any point in the window, oldest first. */
	activities: string[];
}

interface Activity
{
	label: string;
	startedAt: number;
}

interface EndedActivity extends Activity
{
	endedAt: number;
}

const inFlight = new Set<Activity>();
let recentlyEnded: EndedActivity[] = [];
let runningMonitors = 0;

/** Runs `fn` as a named activity, so a stall monitor can report it if the event loop stalls meanwhile. */
export async function trackActivity<T>(label: string, fn: () => T | Promise<T>): Promise<T>
{
	const activity: Activity =
	{
		label,
		startedAt: performance.now(),
	};
	inFlight.add(activity);
	try
	{
		return await fn();
	}
	finally
	{
		inFlight.delete(activity);
		// Ended activities are only kept while a monitor can still attribute a stall to them.
		if (runningMonitors > 0)
			recentlyEnded.push(
				{
					...activity,
					endedAt: performance.now(),
				},
			);
	}
}

/** Runs synchronous `fn` as a named activity, so a stall monitor can report it if `fn` blocks the event loop. */
export function trackActivitySync<T>(label: string, fn: () => T): T
{
	const activity: Activity =
	{
		label,
		startedAt: performance.now(),
	};
	inFlight.add(activity);
	try
	{
		return fn();
	}
	finally
	{
		inFlight.delete(activity);
		if (runningMonitors > 0)
			recentlyEnded.push(
				{
					...activity,
					endedAt: performance.now(),
				},
			);
	}
}

function threadCpuMs(): number
{
	const {user, system} = process.threadCpuUsage();
	return (user + system) / 1000;
}

function activitiesSince(windowStart: number): string[]
{
	const overlapping = [...recentlyEnded.filter((activity) => activity.endedAt >= windowStart), ...inFlight];
	overlapping.sort((a, b) => a.startedAt - b.startedAt);
	return [...new Set(overlapping.map((activity) => activity.label))];
}

export interface StallMonitorOptions
{
	/** Report any single event-loop delay longer than this. */
	thresholdMs: number;
	onStall: (stall: EventLoopStall) => void;
	/** When the computer last woke, in epoch ms, or null where that is unknown. Read only after a late tick. */
	readWakeTime: () => number | null;
	/** How often the monitor's timer ticks; each tick reports on the window since the previous one. */
	intervalMs?: number;
}

/**
 * Starts watching the event loop. A timer that fires late was held up by whatever ran in between, so the lateness
 * is measured on the monitor's own timer rather than with perf_hooks' monitorEventLoopDelay, whose histogram can
 * record a stall only after this timer has already read it, attributing it to the wrong window.
 * A tick that is late because the computer slept is not a stall. Returns a function that stops the monitor.
 */
export function startStallMonitor({
	thresholdMs,
	onStall,
	readWakeTime,
	intervalMs = 100,
}: StallMonitorOptions): () => void
{
	runningMonitors += 1;
	let windowStart = performance.now();
	let windowStartedAt = Date.now();
	let windowStartCpuMs = threadCpuMs();

	const timer = setInterval(() =>
	{
		const now = performance.now();
		const nowEpochMs = Date.now();
		const nowCpuMs = threadCpuMs();
		const durationMs = now - windowStart - intervalMs;
		if (durationMs > thresholdMs && wakeTimeBetween(readWakeTime, windowStartedAt, nowEpochMs) === null)
		{
			onStall(
				{
					startedAt: windowStartedAt,
					durationMs,
					cpuMs: nowCpuMs - windowStartCpuMs,
					activities: activitiesSince(windowStart),
				},
			);
		}
		windowStart = now;
		windowStartedAt = nowEpochMs;
		windowStartCpuMs = nowCpuMs;
		recentlyEnded = recentlyEnded.filter((activity) => activity.endedAt >= windowStart);
	}, intervalMs);
	timer.unref();

	let stopped = false;
	return () =>
	{
		if (stopped) return;
		stopped = true;
		clearInterval(timer);
		runningMonitors -= 1;
		if (runningMonitors === 0) recentlyEnded = [];
	};
}

export function formatStall(stall: EventLoopStall): string
{
	const during = stall.activities.length > 0 ? stall.activities.join(", ") : "no tracked activity";
	const offCpu = stall.cpuMs < stall.durationMs / 2 ? ", off-CPU: blocking syscall, lock wait or busy machine" : "";
	return `[event-loop] ${new Date(stall.startedAt).toISOString()} blocked for ${Math.round(stall.durationMs)} ms (cpu ${Math.round(stall.cpuMs)} ms${offCpu}) during: ${during}`;
}

const DEVELOPMENT_STALL_LOG_MS = 500;
// Higher in production, so its log stays readable.
const PRODUCTION_STALL_LOG_MS = 1000;

/** Logs the server's event-loop stalls with what ran during each. Returns a function that stops it. */
export function startServerStallLog(isDevelopment: boolean): () => void
{
	return startStallMonitor(
		{
			thresholdMs: isDevelopment ? DEVELOPMENT_STALL_LOG_MS : PRODUCTION_STALL_LOG_MS,
			readWakeTime: readMacWakeTime,
			onStall: (stall) =>
			{
				console.warn(formatStall(stall));
			},
		},
	);
}

/** Wraps a fetch handler so each request is a tracked activity named by its method and path. */
export function withActivityTracking(
	handler: (request: Request) => Response | Promise<Response>,
): (request: Request) => Promise<Response>
{
	return async (request) =>
		trackActivity(`${request.method} ${new URL(request.url).pathname}`, (): Response | Promise<Response> =>
			handler(request),
		);
}
