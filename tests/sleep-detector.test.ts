import {afterEach, beforeEach, expect, it, vi} from "vite-plus/test";
import {createSleepDetector, parseWakeTime, type SleepDetector, type SleepEvent} from "../src/lib/sleep-detector";

const TEST_TIMESTAMP = 946_684_800_000;

let clock: number;
let working: string[];
let wakeTime: number | null;
let wakeTimeReads: number;
let events: SleepEvent[];
let detector: SleepDetector;

beforeEach(() =>
{
	vi.useFakeTimers();
	clock = TEST_TIMESTAMP;
	working = ["session-test-100"];
	wakeTime = null;
	wakeTimeReads = 0;
	events = [];
	detector = createSleepDetector(
		{
			now: () => clock,
			tickMs: 5000,
			gapMs: 30_000,
			workingSessionIds: () => working,
			readWakeTime: () =>
			{
				wakeTimeReads += 1;
				return wakeTime;
			},
			onWake: (event) => events.push(event),
		},
	);
});

afterEach(() =>
{
	detector.stop();
	vi.useRealTimers();
});

/** Fires the next interval tick with the clock `elapsedMs` past the previous one. */
function tickAfter(elapsedMs: number): void
{
	clock += elapsedMs;
	vi.advanceTimersByTime(5000);
}

it("reports a gap between ticks once, with the sessions that were working at the last tick", () =>
{
	tickAfter(4000);
	// The gap must be longer than gapMs.
	tickAfter(30_000);
	expect(
		{
			events,
			wakeTimeReads,
		},
	).toStrictEqual(
		{
			events: [],
			wakeTimeReads: 0,
		},
	);

	working = ["session-test-200", "session-test-300"];
	tickAfter(5000);
	// Idle at the last tick: starting work during the gap does not count, and stopping during it does not either.
	working = ["session-test-100", "session-test-300"];
	const suspendedAt = clock;
	wakeTime = suspendedAt + 93_000;
	tickAfter(95_000);
	tickAfter(5000);

	expect(
		{
			events,
			wakeTimeReads,
		},
	).toStrictEqual(
		{
			events: [
				{
					suspendedAt,
					wakeAt: suspendedAt + 93_000,
					sessionIds: ["session-test-200", "session-test-300"],
				},
			],
			wakeTimeReads: 1,
		},
	);
});

it("reports nothing when no session was working, or after it stops", () =>
{
	working = [];
	tickAfter(5000);
	wakeTime = clock + 90_000;
	tickAfter(95_000);
	working = ["session-test-100"];
	tickAfter(5000);
	detector.stop();
	wakeTime = clock + 90_000;
	tickAfter(95_000);

	expect(events).toStrictEqual([]);
});

it.each([
	["before the gap", -1],
	["at the last tick", 0],
	["never read", null],
])("reports nothing for a frozen process: the last wake was %s", (_, offset) =>
{
	wakeTime = offset === null ? null : clock + offset;
	tickAfter(95_000);

	expect(events).toStrictEqual([]);
});

it.each([
	["{ sec = 946684893, usec = 313911 } Sat Jan  1 00:01:33 2000\n", 946_684_893_313],
	["", null],
])("parses kern.waketime %o", (output, expected) =>
{
	expect(parseWakeTime(output)).toBe(expected);
});
