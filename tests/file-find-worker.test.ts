// @vitest-environment jsdom

import {act, renderHook} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {type RegExpAnswer, searchLines} from "../src/lib/file-find-regexp";
import {useLineMatcher} from "../src/lib/file-find-worker";
import type {FindMatcher} from "../src/lib/find-in-file";

const regexp =
{
	matchCase: false,
	wholeWord: false,
	regexp: true,
};

/** Records what it is sent; the test sends the answers. */
class FakeWorker extends EventTarget
{
	postMessage = vi.fn<(request: unknown) => void>();
	terminate = vi.fn<() => void>();

	answer(answered: number, ...matches: number[])
	{
		const data: RegExpAnswer =
		{
			answered,
			matches: Uint32Array.from(matches),
		};
		act(() =>
		{
			this.dispatchEvent(
				new MessageEvent(
					"message",
					{
						data,
					},
				),
			);
		});
	}
}

/** Render the matcher as the find bar does: every render searches all the lines. */
async function renderMatcher(query: string, lines: string[])
{
	const workers: FakeWorker[] = [];
	const startWorker = vi.fn<() => Worker>(() =>
	{
		const worker = new FakeWorker();
		workers.push(worker);
		return worker as unknown as Worker;
	});
	const hook = renderHook(
		(props: {query: string; lines: string[]}) =>
		{
			const matcher = useLineMatcher(props.query, regexp, startWorker);
			return matcher === null ? null : describeMatcher(matcher, props.lines);
		},
		{
			initialProps:
			{
				query,
				lines,
			},
		},
	);
	await act(async () => Promise.resolve());
	return {
		...hook,
		workers,
		startWorker,
	};
}

function describeMatcher(matcher: FindMatcher, lines: string[])
{
	return {
		matches: lines.map((line) => matcher(line)),
		waiting: lines.map((line) => matcher.awaits(line)),
		isRefused: matcher.isRefused,
	};
}

describe("searchLines", () =>
{
	function answersFor(lines: string[], maxMatches: number, times: number[])
	{
		const answers: RegExpAnswer[] = [];
		searchLines(
			{
				source: "a",
				flags: "giu",
				lines,
				maxMatches,
			},
			(answer) => answers.push(answer),
			() => times.shift() ?? 0,
		);
		return answers;
	}

	it.each([
		[
			"answers at once, then at the end",
			["a", "b"],
			1_000_000,
			[0, 0],
			[
				[0, []],
				[2, [0, 0, 1]],
			],
		],
		[
			"answers every 250 ms",
			["a", "ba", "A"],
			1_000_000,
			[1000, 1249, 1250, 1250],
			[
				[0, []],
				[2, [0, 0, 1, 1, 1, 2]],
				[3, [2, 0, 1]],
			],
		],
		[
			"stops searching once a line reaches the match limit",
			["aa", "a"],
			1,
			[0, 0],
			[
				[0, []],
				[2, [0, 0, 1, 0, 1, 2]],
			],
		],
	] as [string, string[], number, number[], [number, number[]][]][])(
		"%s",
		(_name, lines, maxMatches, times, expected) =>
		{
			expect(answersFor(lines, maxMatches, times)).toStrictEqual(
				expected.map(([answered, matches]) => (
				{
					answered,
					matches: Uint32Array.from(matches),
				})),
			);
		},
	);
});

describe("useLineMatcher", () =>
{
	beforeEach(() =>
	{
		vi.useFakeTimers();
	});

	afterEach(() =>
	{
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("waits for the worker, then matches from its answers", async () =>
	{
		const long = "a".repeat(1001);
		const {result, rerender, workers, unmount} = await renderMatcher("a", ["a", "b", long]);
		const [worker] = workers;
		expect(worker!.postMessage.mock.calls).toStrictEqual([
			[
				{
					source: "a",
					flags: "giu",
					lines: ["a", "b"],
					maxMatches: 1_000_000,
				},
			],
		]);
		const unanswered =
		{
			matches: [[], [], []],
			waiting: [true, true, false],
			isRefused: false,
		};
		expect(result.current).toStrictEqual(unanswered);
		worker!.answer(0);
		expect(result.current).toStrictEqual(unanswered);
		worker!.answer(1, 0, 0, 1);
		expect(result.current).toStrictEqual(
			{
				matches: [[[0, 1]], [], []],
				waiting: [false, true, false],
				isRefused: false,
			},
		);
		worker!.answer(2);
		expect(result.current).toStrictEqual(
			{
				matches: [[[0, 1]], [], []],
				waiting: [false, false, false],
				isRefused: false,
			},
		);
		expect(worker!.terminate).toHaveBeenCalledTimes(1);

		// A line the file gains later goes to a new worker, alone.
		rerender(
			{
				query: "a",
				lines: ["a", "ca"],
			},
		);
		await act(async () => Promise.resolve());
		expect(workers.map((started) => started.postMessage.mock.calls.length)).toStrictEqual([1, 1]);
		expect(workers[1]!.postMessage.mock.calls[0]).toStrictEqual([
			{
				source: "a",
				flags: "giu",
				lines: ["ca"],
				maxMatches: 1_000_000,
			},
		]);
		unmount();
		expect(workers[1]!.terminate).toHaveBeenCalledTimes(1);
	});

	it("refuses a pattern after 2 s without an answer", async () =>
	{
		const {result, workers, startWorker} = await renderMatcher("(a+)+$", ["a", "b"]);
		const [worker] = workers;
		// The clock starts at the first answer, so a slow start is not a slow pattern.
		act(() =>
		{
			vi.advanceTimersByTime(5000);
		});
		worker!.answer(0);
		act(() =>
		{
			vi.advanceTimersByTime(1999);
		});
		worker!.answer(1, 0, 0, 1);
		act(() =>
		{
			vi.advanceTimersByTime(1999);
		});
		expect(worker!.terminate).not.toHaveBeenCalled();
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(worker!.terminate).toHaveBeenCalledTimes(1);
		expect(result.current).toStrictEqual(
			{
				matches: [[], []],
				waiting: [false, false],
				isRefused: true,
			},
		);
		expect(startWorker).toHaveBeenCalledTimes(1);
	});

	it("refuses a pattern whose worker fails after answering", async () =>
	{
		const {result, workers} = await renderMatcher("a", ["a"]);
		workers[0]!.answer(0);
		act(() =>
		{
			workers[0]!.dispatchEvent(new Event("error"));
		});
		expect(result.current).toStrictEqual(
			{
				matches: [[]],
				waiting: [false],
				isRefused: true,
			},
		);
		expect(workers[0]!.terminate).toHaveBeenCalledTimes(1);
	});

	it.each(["throws", "fails to load"])("matches on the main thread when the worker %s", async (failure) =>
	{
		const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const worker = new FakeWorker();
		const startWorker = (): Worker =>
		{
			if (failure === "throws") throw new Error("no worker");
			return worker as unknown as Worker;
		};
		const {result} = renderHook(() =>
		{
			const matcher = useLineMatcher("a", regexp, startWorker);
			return describeMatcher(matcher!, ["ba"]);
		});
		await act(async () => Promise.resolve());
		if (failure !== "throws")
			act(() =>
			{
				worker.dispatchEvent(new Event("error"));
			});
		expect(result.current).toStrictEqual(
			{
				matches: [[[1, 2]]],
				waiting: [false],
				isRefused: false,
			},
		);
		expect(reported).toHaveBeenCalledTimes(1);
	});

	it("keeps the last answers until a new pattern has its own", async () =>
	{
		const {result, rerender, workers} = await renderMatcher("a", ["ab"]);
		workers[0]!.answer(1, 0, 0, 1);
		rerender(
			{
				query: "b",
				lines: ["ab"],
			},
		);
		await act(async () => Promise.resolve());
		const held =
		{
			matches: [[[0, 1]]],
			waiting: [false],
			isRefused: false,
		};
		expect(result.current).toStrictEqual(held);
		workers[1]!.answer(0);
		expect(result.current).toStrictEqual(held);
		workers[1]!.answer(1, 0, 1, 2);
		expect(result.current).toStrictEqual(
			{
				...held,
				matches: [[[1, 2]]],
			},
		);
		rerender(
			{
				query: "(",
				lines: ["ab"],
			},
		);
		expect(result.current).toBeNull();
	});
});
