import snoozeJson from "../src/components/home/clawd/snooze.json";
import {decodeClawdScene, groupShownAt, playClawdScene, visibleRectsAt} from "../src/lib/clawd-scene";

/** A window stand-in whose focus the test flips, driving the player's focus/blur listeners. */
function fakeWindow(focused: boolean)
{
	const target = new EventTarget();
	const state =
	{
		focused,
	};
	const win = Object.assign(
		target,
		{
			document:
			{
				hasFocus: () => state.focused,
			},
			setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
			clearTimeout: (id: ReturnType<typeof setTimeout>) =>
			{
				clearTimeout(id);
			},
		},
	);
	return {
		win,
		setFocused(next: boolean)
		{
			state.focused = next;
			target.dispatchEvent(new Event(next ? "focus" : "blur"));
		},
	};
}

describe("clawd scene", () =>
{
	const snooze = decodeClawdScene(snoozeJson);

	it("decodes upstream's Clawd-Snooze into rect groups with held on/off keys", () =>
	{
		expect(
			{
				size: [snooze.w, snooze.h, snooze.fr, snooze.op],
				groups: snooze.groups.length,
				times: snooze.times,
				firstEyes: snooze.groups.findLast((group) => group.color === "rgb(20,20,19)"),
				zz: snooze.groups
					.filter((group) => group.color === "rgb(139,139,139)")
					.map((group) => group.rects.length),
			},
		).toStrictEqual(
			{
				size: [2750, 1850, 12, 55],
				groups: 18,
				times: [0, 4, 6, 8, 10, 15, 20, 21, 25, 27, 30, 35, 38, 40, 44, 45, 50],
				firstEyes:
				{
					color: "rgb(20,20,19)",
					rects: [
						[1036, 1151, 100, 100],
						[1536, 1151, 100, 100],
					],
					keys: [
						{
							t: 0,
							on: true,
						},
						{
							t: 4,
							on: false,
						},
					],
				},
				zz: [15, 10, 5],
			},
		);
	});

	it("holds each group's last key at or before the frame, off before its first", () =>
	{
		const zz = snooze.groups.filter((group) => group.color === "rgb(139,139,139)").toReversed();

		expect(
			[0, 10, 14, 15, 20, 49, 50, 54].map((frame) => zz.map((group) => groupShownAt(group, frame))),
		).toStrictEqual([
			[false, false, false],
			[true, false, false],
			[true, false, false],
			[false, true, false],
			[false, false, true],
			[false, true, false],
			[false, false, true],
			[false, false, true],
		]);
	});

	it("paints the lottie's bottom layer first, so the eyes land over the body", () =>
	{
		const frame10 = visibleRectsAt(snooze, 10);

		expect(
			{
				colors: [...new Set(frame10.map(({color}) => color))],
				count: frame10.length,
			},
		).toStrictEqual(
			{
				colors: ["rgb(139,139,139)", "rgb(190,105,77)", "rgb(217,120,87)", "rgb(20,20,19)"],
				count: 5 + 4 + 14 + 6,
			},
		);
	});

	describe("player", () =>
	{
		beforeEach(() =>
		{
			vi.useFakeTimers();
		});

		afterEach(() =>
		{
			vi.useRealTimers();
		});

		it("steps key to key at 12fps, loops from loopFromFrame, and completes once the loop stops", () =>
		{
			const {win} = fakeWindow(true);
			const frames: number[] = [];
			let looping = true;
			let completed = 0;
			const player = playClawdScene(
				win,
				snooze,
				10,
				() => looping,
				(frame) =>
				{
					frames.push(frame);
				},
				() =>
				{
					completed++;
				},
			);

			vi.advanceTimersByTime(300);
			expect(frames).toStrictEqual([0]);
			vi.advanceTimersByTime(34);
			expect(frames).toStrictEqual([0, 4]);
			// 4 -> 50 is 46 frames; 50 -> 55 (op) wraps to 10.
			vi.advanceTimersByTime((46 * 1000) / 12 + (5 * 1000) / 12);
			expect(frames.slice(-3)).toStrictEqual([45, 50, 10]);

			looping = false;
			vi.advanceTimersByTime((45 * 1000) / 12);
			expect(
				{
					last: frames.at(-1),
					completed,
				},
			).toStrictEqual(
				{
					last: 50,
					completed: 1,
				},
			);

			looping = true;
			player.restart();
			expect(frames.at(-1)).toBe(10);
			player.stop();
		});

		it("pauses while the window is blurred and resumes on focus", () =>
		{
			const {win, setFocused} = fakeWindow(false);
			const frames: number[] = [];
			const player = playClawdScene(
				win,
				snooze,
				10,
				() => true,
				(frame) =>
				{
					frames.push(frame);
				},
				() => {},
			);

			vi.advanceTimersByTime(5000);
			expect(frames).toStrictEqual([0]);
			setFocused(true);
			vi.advanceTimersByTime(300);
			expect(frames).toStrictEqual([0]);
			vi.advanceTimersByTime(34);
			expect(frames).toStrictEqual([0, 4]);
			player.stop();
		});
	});
});
