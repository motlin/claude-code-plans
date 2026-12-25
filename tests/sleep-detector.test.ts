import {afterEach, beforeEach, expect, it, vi} from "vite-plus/test";
import {createSleepDetector, type SleepDetector, type SleepEvent} from "../src/lib/sleep-detector";

const TEST_TIMESTAMP = 946_684_800_000;

let clock: number;
let working: string[];
let events: SleepEvent[];
let detector: SleepDetector;

beforeEach(() =>
{
	vi.useFakeTimers();
	clock = TEST_TIMESTAMP;
	working = ["session-test-100"];
	events = [];
	detector = createSleepDetector(
		{
			now: () => clock,
			tickMs: 5000,
			gapMs: 30_000,
			workingSessionIds: () => working,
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
	expect(events).toStrictEqual([]);

	working = ["session-test-200", "session-test-300"];
	tickAfter(5000);
	// Idle at the last tick: starting work during the gap does not count, and stopping during it does not either.
	working = ["session-test-100", "session-test-300"];
	const suspendedAt = clock;
	tickAfter(95_000);
	tickAfter(5000);

	expect(events).toStrictEqual([
		{
			suspendedAt,
			wakeAt: suspendedAt + 95_000,
			sessionIds: ["session-test-200", "session-test-300"],
		},
	]);
});

it("reports nothing when no session was working, or after it stops", () =>
{
	working = [];
	tickAfter(5000);
	tickAfter(95_000);
	working = ["session-test-100"];
	tickAfter(5000);
	detector.stop();
	tickAfter(95_000);

	expect(events).toStrictEqual([]);
});
