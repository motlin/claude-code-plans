import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {noteDiffLines, requestDiffRefresh, watchVisibleDiff} from "../src/lib/diff-auto-refresh";

const SESSION = "session-auto-refresh";

/** When each reread started, in milliseconds since the test began. */
let started: number[];
let finish: (() => void)[];
let release: () => void;

beforeEach(() =>
{
	vi.useFakeTimers();
	const origin = performance.now();
	started = [];
	finish = [];
	release = watchVisibleDiff(
		SESSION,
		async () =>
			new Promise((resolve) =>
			{
				started.push(performance.now() - origin);
				finish.push(resolve);
			}),
	);
});

afterEach(() =>
{
	release();
	vi.useRealTimers();
});

async function finishRead(): Promise<void>
{
	finish.shift()?.();
	await vi.advanceTimersByTimeAsync(0);
}

function toolUse(id: string, name: string)
{
	return {
		type: "assistant",
		message:
		{
			content: [
				{
					type: "tool_use",
					id,
					name,
				},
			],
		},
	};
}

function toolResult(id: string, toolUseResult: unknown)
{
	return {
		type: "user",
		message:
		{
			content: [
				{
					type: "tool_result",
					tool_use_id: id,
				},
			],
		},
		toolUseResult,
	};
}

describe("requestDiffRefresh (upstream c28de9f89)", () =>
{
	it("reads once for a run of shell results, a second after the first", async () =>
	{
		requestDiffRefresh(SESSION, "shell_result");
		await vi.advanceTimersByTimeAsync(600);
		requestDiffRefresh(SESSION, "shell_result");
		await vi.advanceTimersByTimeAsync(5000);

		expect(started).toStrictEqual([1000]);
	});

	it("lets a turn's end take over the pending shell read, asked for once by all the session's panes", async () =>
	{
		requestDiffRefresh(SESSION, "shell_result");
		await vi.advanceTimersByTimeAsync(300);
		requestDiffRefresh(SESSION, "turn_end");
		requestDiffRefresh(SESSION, "turn_end");
		await finishRead();
		await vi.advanceTimersByTimeAsync(5000);

		expect(started).toStrictEqual([300]);
	});

	it("reads once more after a read that edits came in during", async () =>
	{
		requestDiffRefresh(SESSION, "file_edited");
		await vi.advanceTimersByTimeAsync(200);
		requestDiffRefresh(SESSION, "shell_result");
		requestDiffRefresh(SESSION, "file_edited");
		requestDiffRefresh(SESSION, "file_edited");
		const whileReading = [...started];
		await finishRead();
		await finishRead();
		await vi.advanceTimersByTimeAsync(5000);

		expect(
			{
				whileReading,
				started,
			},
		).toStrictEqual(
			{
				whileReading: [0],
				started: [0, 200],
			},
		);
	});

	it("keeps five seconds between the reads for files saved in the app", async () =>
	{
		requestDiffRefresh(SESSION, "file_saved");
		await finishRead();
		await vi.advanceTimersByTimeAsync(1000);
		requestDiffRefresh(SESSION, "file_saved");
		await vi.advanceTimersByTimeAsync(10_000);

		expect(started).toStrictEqual([0, 5000]);
	});

	it("stops waiting for a read after 30 seconds", async () =>
	{
		requestDiffRefresh(SESSION, "turn_end");
		await vi.advanceTimersByTimeAsync(1);
		requestDiffRefresh(SESSION, "turn_end");
		await vi.advanceTimersByTimeAsync(40_000);

		expect(started).toStrictEqual([0, 30_000]);
	});

	it("reads nothing once the last pane is out of sight, not even what was pending", async () =>
	{
		const releaseSecond = watchVisibleDiff(SESSION, async () => Promise.resolve());
		releaseSecond();
		requestDiffRefresh(SESSION, "shell_result");
		release();
		requestDiffRefresh(SESSION, "turn_end");
		await vi.advanceTimersByTimeAsync(5000);

		expect(started).toStrictEqual([]);
	});
});

describe("noteDiffLines", () =>
{
	it.each([
		{
			name: "an Edit or Write result",
			lines: [
				toolResult(
					"toolu_1",
					{
						filePath: "/repo/src/a.ts",
					},
				),
			],
			expected: [0],
		},
		{
			name: "a NotebookEdit result",
			lines: [
				toolResult(
					"toolu_1",
					{
						notebook_path: "/repo/a.ipynb",
					},
				),
			],
			expected: [0],
		},
		{
			name: "a shell result",
			lines: [
				toolResult(
					"toolu_1",
					{
						stdout: "",
					},
				),
			],
			expected: [1000],
		},
		{
			name: "a failed shell command, known only by its call",
			lines: [toolUse("toolu_1", "Bash"), toolResult("toolu_1", "Error: Exit code 1")],
			expected: [1000],
		},
		{
			name: "a ! command's output",
			lines: [
				{
					type: "user",
					message:
					{
						content: "<bash-stdout>done</bash-stdout><bash-stderr></bash-stderr>",
					},
				},
			],
			expected: [1000],
		},
		{
			name: "calls still running, other tools and prompts",
			lines: [
				toolUse("toolu_1", "Bash"),
				toolUse("toolu_2", "Read"),
				toolResult(
					"toolu_2",
					{
						file:
						{
							filePath: "/repo/src/a.ts",
						},
					},
				),
				{
					type: "user",
					message:
					{
						content: "Fake prompt",
					},
				},
			],
			expected: [],
		},
	])("rereads after $name at $expected ms", async ({lines, expected}) =>
	{
		noteDiffLines(SESSION, lines);
		await vi.advanceTimersByTimeAsync(5000);

		expect(started).toStrictEqual(expected);
	});
});
