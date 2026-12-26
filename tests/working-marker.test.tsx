// @vitest-environment jsdom

import {act, cleanup, render, renderHook} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {WorkingMarker} from "../src/components/working-marker";
import {LABEL_HOLD_DEFAULT_MS} from "../src/hooks/use-held-label";
import {TURN_STATUS_SETTLE_MS} from "../src/lib/turn-status-hold";
import {FizzyLakeContext} from "../src/lib/fizzy-lake";
import {createStreamDropStore, EventStreamStatusContext} from "../src/hooks/use-claude-events";
import {type WorkingMarkerSignals} from "../src/components/use-working-marker-state";
import {useWorkingMarkerState} from "../src/components/use-working-marker-state";
import {formatElapsed, formatPaddedElapsed} from "../src/lib/elapsed-format";
import
{
	PHASE_SETTLE_MS,
	phaseLabel,
	markerEventsFromRecords,
	stripBusyEllipsis,
	turnStatusSwapKey,
	tailMarkerQuiet,
	toolActivityLabel,
	formatTokenEstimate,
	turnTokenEstimate,
	turnTokenUsage,
	workingLineAnnouncement,
	workingLineUnderCard,
	workingLineWaitsOnUser,
	workingMarkerState,
	workingMarkerText,
	type WorkingMarkerEvent,
	type WorkingMarkerState,
} from "../src/lib/working-marker";

const T0 = Date.parse("2026-09-29T12:00:00.000Z");

function at(seconds: number): number
{
	return T0 + seconds * 1000;
}

function stubReducedMotion(reduce: boolean)
{
	vi.stubGlobal(
		"matchMedia",
		vi.fn((query: string) => (
		{
			matches: reduce && query === "(prefers-reduced-motion: reduce)",
			addEventListener: () =>
			{
			},
			removeEventListener: () =>
			{
			},
		})),
	);
}

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

/** Upstream's busy/blocked TurnStatus row (sD, items-center, .cds-row-line, the inset focus ring; no margin ease). */
const WORKING_ROW_CLASS =
	"flex min-w-0 gap-xs text-start font-sans text-body font-normal items-center cds-row-line w-stretch px-xs rounded outline-none focus-visible:[box-shadow:inset_0_0_0_1px_var(--cds-fill-accent)] focus-visible:outline-hidden";

/** The working line carries the tail AssistantMessage's 4px text inset, as upstream's line inside that turn does. */
const WORKING_LINE_CLASS = "[--cds-assistant-message-text-inset:4px] flex min-h-control flex-col";

/** Upstream's busy/blocked line wrapper pads the inset, then resets it so the TurnStatus row starts at 4 - 6 = -2px. */
const WORKING_INSET_CLASS = "ps-[var(--cds-assistant-message-text-inset,0px)]";
const WORKING_RESET_CLASS =
	"[--cds-assistant-message-text-inset:0px] [--cds-assistant-message-text-stop:0px] select-none";

/** Upstream `zG`'s 20px mark slot: mark plus gap is always 20 + 12px. */
const WORKING_MARK_SLOT_CLASS =
	"relative flex h-[1lh] shrink-0 items-center justify-center w-[20px] me-[calc(12px_-_var(--cds-gap-xs))]";

describe("workingMarkerState", () =>
{
	it("is idle with no events", () =>
	{
		expect(workingMarkerState([], at(5))).toStrictEqual(
			{
				status: "idle",
			},
		);
	});

	it("is working with an elapsed clock since the turn's prompt", () =>
	{
		const events: WorkingMarkerEvent[] = [
			{
				kind: "prompt",
				at: at(0),
			},
		];
		expect(workingMarkerState(events, at(65))).toStrictEqual(
			{
				status: "working",
				label: "Working…",
				thinking: false,
				replied: false,
				turnStartedAt: at(0),
				elapsedSeconds: 65,
			},
		);
	});

	it("shows the current tool activity and falls back to Working… once it finishes", () =>
	{
		const running: WorkingMarkerEvent[] = [
			{
				kind: "prompt",
				at: at(0),
			},
			{
				kind: "tool",
				at: at(2),
				label: "Reading app.ts",
			},
		];
		expect(workingMarkerState(running, at(3))).toStrictEqual(
			{
				status: "working",
				label: "Reading app.ts",
				thinking: false,
				replied: true,
				turnStartedAt: at(0),
				elapsedSeconds: 3,
			},
		);
		expect(
			workingMarkerState(
				[
					...running,
					{
						kind: "progress",
						at: at(4),
					},
				],
				at(5),
			),
		).toStrictEqual(
			{
				status: "working",
				label: "Working…",
				thinking: false,
				replied: true,
				turnStartedAt: at(0),
				elapsedSeconds: 5,
			},
		);
	});

	it("reports API retries until the next response arrives", () =>
	{
		const retrying: WorkingMarkerEvent[] = [
			{
				kind: "prompt",
				at: at(0),
			},
			{
				kind: "retry",
				at: at(10),
				attempt: 2,
				maxRetries: 10,
				error: "Overloaded",
			},
		];
		expect(workingMarkerState(retrying, at(12))).toStrictEqual(
			{
				status: "retrying",
				error: "Overloaded",
				attempt: 2,
				maxRetries: 10,
				turnStartedAt: at(0),
				elapsedSeconds: 12,
			},
		);
		expect(
			workingMarkerState(
				[
					...retrying,
					{
						kind: "progress",
						at: at(20),
					},
				],
				at(21),
			),
		).toStrictEqual(
			{
				status: "working",
				label: "Working…",
				thinking: false,
				replied: true,
				turnStartedAt: at(0),
				elapsedSeconds: 21,
			},
		);
	});

	it("is stopping after an interrupt until the turn ends", () =>
	{
		const stopping: WorkingMarkerEvent[] = [
			{
				kind: "prompt",
				at: at(0),
			},
			{
				kind: "tool",
				at: at(1),
				label: "Running command",
			},
			{
				kind: "interrupt",
				at: at(2),
			},
		];
		expect(workingMarkerState(stopping, at(3))).toStrictEqual(
			{
				status: "stopping",
			},
		);
		expect(
			workingMarkerState(
				[
					...stopping,
					{
						kind: "stop",
						at: at(4),
					},
				],
				at(5),
			),
		).toStrictEqual(
			{
				status: "idle",
			},
		);
	});

	it("restarts the clock on the next prompt", () =>
	{
		const events: WorkingMarkerEvent[] = [
			{
				kind: "prompt",
				at: at(0),
			},
			{
				kind: "stop",
				at: at(30),
			},
			{
				kind: "prompt",
				at: at(40),
			},
		];
		expect(workingMarkerState(events, at(45))).toStrictEqual(
			{
				status: "working",
				label: "Working…",
				thinking: false,
				replied: false,
				turnStartedAt: at(40),
				elapsedSeconds: 5,
			},
		);
	});

	it("ignores activity outside a turn", () =>
	{
		const events: WorkingMarkerEvent[] = [
			{
				kind: "tool",
				at: at(0),
				label: "Reading app.ts",
			},
			{
				kind: "retry",
				at: at(1),
				attempt: 1,
				maxRetries: 10,
				error: "Overloaded",
			},
			{
				kind: "interrupt",
				at: at(2),
			},
		];
		expect(workingMarkerState(events, at(3))).toStrictEqual(
			{
				status: "idle",
			},
		);
	});

	it("reports Thinking while a thinking block streams, until the next response arrives", () =>
	{
		const thinking: WorkingMarkerEvent[] = [
			{
				kind: "prompt",
				at: at(0),
			},
			{
				kind: "thinking",
				at: at(1),
			},
		];
		expect(
			{
				thinking: workingMarkerState(thinking, at(9)),
				after: workingMarkerState(
					[
						...thinking,
						{
							kind: "progress",
							at: at(10),
						},
					],
					at(11),
				),
				tool: workingMarkerState(
					[
						...thinking,
						{
							kind: "tool",
							at: at(10),
							label: "Reading a.ts",
						},
					],
					at(11),
				),
			},
		).toStrictEqual(
			{
				thinking:
				{
					status: "working",
					label: "Working…",
					thinking: true,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 9,
				},
				after:
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 11,
				},
				tool:
				{
					status: "working",
					label: "Reading a.ts",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 11,
				},
			},
		);
	});

	it("never reports a negative elapsed clock", () =>
	{
		expect(
			workingMarkerState(
				[
					{
						kind: "prompt",
						at: at(10),
					},
				],
				at(5),
			),
		).toStrictEqual(
			{
				status: "working",
				label: "Working…",
				thinking: false,
				replied: false,
				turnStartedAt: at(10),
				elapsedSeconds: 0,
			},
		);
	});
});

describe("tailMarkerQuiet", () =>
{
	const working =
	{
		status: "working",
		label: "Recheck SSH auth",
		thinking: false,
		replied: true,
		turnStartedAt: 0,
		elapsedSeconds: 24,
	} as const;

	it("quiets the line while the in-flight call's own row is busy, as upstream draws no second status line", () =>
	{
		expect(
			{
				inFlight: tailMarkerQuiet(working, true),
				noRow: tailMarkerQuiet(working, false),
				stopping: tailMarkerQuiet(
					{
						status: "stopping",
					},
					true,
				),
			},
		).toStrictEqual(
			{
				inFlight: true,
				noRow: false,
				stopping: false,
			},
		);
	});
});

describe("formatElapsed", () =>
{
	it("formats up to three units from the largest non-zero one, unpadded, as upstream's nW does", () =>
	{
		expect([0, 1, 2, 9, 59, 60, 65, 3599, 3600, 3725, 90061].map(formatElapsed)).toStrictEqual([
			"0s",
			"1s",
			"2s",
			"9s",
			"59s",
			"1m",
			"1m 5s",
			"59m 59s",
			"1h",
			"1h 2m 5s",
			"1d 1h 1m",
		]);
	});
});

describe("formatPaddedElapsed", () =>
{
	it("pads trailing units to two digits and keeps zero units, as upstream's nW with padTrailingUnits does", () =>
	{
		expect([0, 13, 60, 65, 3600, 3725, 90061].map(formatPaddedElapsed)).toStrictEqual([
			"0s",
			"13s",
			"1m 00s",
			"1m 05s",
			"1h 00m 00s",
			"1h 02m 05s",
			"1d 01h 01m",
		]);
	});
});

describe("workingMarkerText", () =>
{
	it("renders each visible state's status line, with no Working… label as upstream's live line has none", () =>
	{
		expect([
			workingMarkerText(
				{
					status: "idle",
				},
			),
			workingMarkerText(
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 65,
				},
			),
			workingMarkerText(
				{
					status: "stopping",
				},
			),
			workingMarkerText(
				{
					status: "retrying",
					error: "Overloaded",
					attempt: 2,
					maxRetries: 10,
					turnStartedAt: at(0),
					elapsedSeconds: 12,
				},
			),
		]).toStrictEqual(["", "1m 5s", "Stopping", "Overloaded · Retrying (2/10) · 12s"]);
	});

	it("hides the elapsed clock below 2s, as upstream shows it only from 2s", () =>
	{
		const working = (elapsedSeconds: number) =>
			workingMarkerText(
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds,
				},
			);
		expect([
			working(0),
			working(1),
			working(2),
			workingMarkerText(
				{
					status: "retrying",
					error: "Overloaded",
					attempt: 1,
					maxRetries: 10,
					turnStartedAt: at(0),
					elapsedSeconds: 1,
				},
			),
		]).toStrictEqual(["", "", "2s", "Overloaded · Retrying (1/10)"]);
	});
});

describe("workingMarkerText thinking", () =>
{
	it('appends Thinking after the stats while thinking, as upstream\'s "9s · Thinking"', () =>
	{
		const thinking = (elapsedSeconds: number) =>
			workingMarkerText(
				{
					status: "working",
					label: "Working…",
					thinking: true,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds,
				},
			);
		expect([thinking(1), thinking(9)]).toStrictEqual(["Thinking", "9s · Thinking"]);
	});
});

describe("turnTokenEstimate", () =>
{
	const prompt = (content: string) => (
	{
		type: "user",
		message:
		{
			role: "user",
			content,
		},
	});
	const assistantText = (text: string) => (
	{
		type: "assistant",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text,
				},
			],
		},
	});

	it("estimates the turn's streamed characters / 4, as upstream's token counter", () =>
	{
		expect(
			[400, 4, 201_000].map((length) =>
				formatTokenEstimate(turnTokenEstimate([prompt("go"), assistantText("x".repeat(length))])),
			),
		).toStrictEqual(["100 tokens", "1 token", "50.3K tokens"]);
	});

	it("rounds chars / 4 as upstream's M6, not floor", () =>
	{
		expect(turnTokenEstimate([prompt("go"), assistantText("x".repeat(6))])).toStrictEqual(2);
	});

	it("formats the count as upstream's uB: compact one-decimal K/M/B, rolling over at 1000", () =>
	{
		expect(
			[999, 1000, 1049, 1050, 50_000, 50_250, 999_949, 999_950, 1_000_000, 1_250_000, 2_000_000_000].map(
				formatTokenEstimate,
			),
		).toStrictEqual([
			"999 tokens",
			"1.0K tokens",
			"1.0K tokens",
			"1.1K tokens",
			"50.0K tokens",
			"50.3K tokens",
			"999.9K tokens",
			"1.0M tokens",
			"1.0M tokens",
			"1.3M tokens",
			"2.0B tokens",
		]);
	});

	it("counts thinking, tool_use input JSON and tool_result content since the turn's prompt only", () =>
	{
		const input =
		{
			file_path: "/w/a.ts",
		};
		const records = [
			prompt("earlier"),
			assistantText("y".repeat(4000)),
			prompt("now"),
			{
				type: "assistant",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "thinking",
							thinking: "t".repeat(8),
						},
						{
							type: "tool_use",
							id: "t1",
							name: "Read",
							input,
						},
					],
				},
			},
			{
				type: "user",
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "t1",
							content: "r".repeat(12),
						},
					],
				},
			},
			{
				type: "user",
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "t2",
							content: [
								{
									type: "text",
									text: "s".repeat(4),
								},
							],
						},
					],
				},
			},
			{
				type: "assistant",
				isSidechain: true,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "z".repeat(400),
						},
					],
				},
			},
		];
		expect(turnTokenEstimate(records)).toStrictEqual(Math.round((8 + JSON.stringify(input).length + 12 + 4) / 4));
	});

	it("is zero before anything streams", () =>
	{
		expect([turnTokenEstimate([]), turnTokenEstimate([prompt("go")])]).toStrictEqual([0, 0]);
	});

	it("dates the turn's first record that adds characters, as upstream's firstPositiveAt", () =>
	{
		const stamped = <T extends object>(record: T, timestamp: string) => (
		{
			...record,
			timestamp,
		});
		expect([
			turnTokenUsage([prompt("go")]),
			turnTokenUsage([
				stamped(prompt("earlier"), "2026-09-29T11:59:00.000Z"),
				stamped(assistantText("old"), "2026-09-29T11:59:01.000Z"),
				stamped(prompt("go"), "2026-09-29T12:00:00.000Z"),
				stamped(assistantText(""), "2026-09-29T12:00:01.000Z"),
				stamped(assistantText("hi"), "2026-09-29T12:00:02.000Z"),
				stamped(assistantText("more"), "2026-09-29T12:00:03.000Z"),
			]),
		]).toStrictEqual([
			{
				tokens: 0,
				firstAt: undefined,
			},
			{
				tokens: 2,
				firstAt: at(2),
			},
		]);
	});
});

describe("workingMarkerText tokens", () =>
{
	const working = (elapsedSeconds: number, thinking = false) =>
		(
		{
			status: "working",
			label: "Working…",
			thinking,
			replied: true,
			turnStartedAt: at(0),
			elapsedSeconds,
		}) as const;

	it('shows the token estimate between the clock and Thinking from 2s once non-zero, as upstream\'s "9s · 49.7K tokens · Thinking"', () =>
	{
		expect([
			workingMarkerText(working(1), 49_700),
			workingMarkerText(working(9), 0),
			workingMarkerText(working(9, true), 49_700),
			workingMarkerText(
				{
					status: "stopping",
				},
				49_700,
			),
		]).toStrictEqual(["", "9s", "9s · 49.7K tokens · Thinking", "Stopping"]);
	});
});

describe("workingLineAnnouncement", () =>
{
	it("announces Working… rather than the ticking clock", () =>
	{
		expect([
			workingLineAnnouncement(
				{
					status: "idle",
				},
			),
			workingLineAnnouncement(
				{
					status: "waiting",
				},
			),
			workingLineAnnouncement(
				{
					status: "working",
					label: "Reading a.ts",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 9,
				},
			),
			workingLineAnnouncement(
				{
					status: "stopping",
				},
			),
			workingLineAnnouncement(
				{
					status: "retrying",
					error: "Overloaded",
					attempt: 2,
					maxRetries: 10,
					turnStartedAt: at(0),
					elapsedSeconds: 12,
				},
			),
		]).toStrictEqual(["", "", "Working…", "Stopping", "Overloaded · Retrying (2/10)"]);
	});
});

describe("toolActivityLabel", () =>
{
	it("names the tool's activity, with its target when the input is known", () =>
	{
		expect([
			toolActivityLabel(
				"Read",
				{
					file_path: "/work/src/app.ts",
				},
			),
			toolActivityLabel("Read", undefined),
			toolActivityLabel(
				"Edit",
				{
					file_path: "/work/src/app.ts",
				},
			),
			toolActivityLabel(
				"NotebookEdit",
				{
					notebook_path: "/work/src/plot.ipynb",
				},
			),
			toolActivityLabel(
				"Write",
				{
					file_path: "/work/notes.md",
				},
			),
			toolActivityLabel(
				"Grep",
				{
					pattern: "useThing",
				},
			),
			toolActivityLabel(
				"Glob",
				{
					pattern: "**/*.ts",
				},
			),
			toolActivityLabel(
				"Bash",
				{
					command: "pnpm test",
					description: "Run the tests",
				},
			),
			toolActivityLabel(
				"Bash",
				{
					command: "pnpm test",
				},
			),
			toolActivityLabel(
				"WebFetch",
				{
					url: "https://example.com/page",
				},
			),
			toolActivityLabel(
				"WebSearch",
				{
					query: "zod",
				},
			),
			toolActivityLabel(
				"Agent",
				{
					description: "Explore the repo",
				},
			),
			toolActivityLabel("mcp__github__list_issues", {}),
			toolActivityLabel("SetGoal", {}),
		]).toStrictEqual([
			"Reading app.ts",
			"Reading file",
			"Editing app.ts",
			"Editing plot.ipynb",
			"Writing notes.md",
			"Searching for useThing",
			"Finding files",
			"Run the tests",
			"Running command",
			"Fetching example.com",
			"Searching the web",
			"Explore the repo",
			"Using mcp__github__list_issues",
			"Using set goal",
		]);
	});
});

describe("markerEventsFromRecords", () =>
{
	it("maps transcript records to marker events", () =>
	{
		const records = [
			{
				type: "user",
				timestamp: "2026-09-29T12:00:00.000Z",
				message:
				{
					role: "user",
					content: "fix the bug",
				},
			},
			{
				type: "user",
				isMeta: true,
				timestamp: "2026-09-29T12:00:00.500Z",
				message:
				{
					role: "user",
					content: "<local-command-caveat>…</local-command-caveat>",
				},
			},
			{
				type: "assistant",
				timestamp: "2026-09-29T12:00:01.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Looking.",
						},
						{
							type: "tool_use",
							id: "t1",
							name: "Read",
							input:
							{
								file_path: "/w/app.ts",
							},
						},
					],
				},
			},
			{
				type: "user",
				timestamp: "2026-09-29T12:00:02.000Z",
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "t1",
							content: "…",
						},
					],
				},
			},
			{
				type: "system",
				subtype: "api_error",
				timestamp: "2026-09-29T12:00:03.000Z",
				error:
				{
					message: "Overloaded",
				},
				retryAttempt: 1,
				maxRetries: 10,
			},
			{
				type: "system",
				subtype: "api_error",
				timestamp: "2026-09-29T12:00:03.500Z",
				error: "boom",
			},
			{
				type: "assistant",
				timestamp: "2026-09-29T12:00:04.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Done.",
						},
					],
				},
			},
			{
				type: "system",
				subtype: "turn_duration",
				timestamp: "2026-09-29T12:00:05.000Z",
				durationMs: 5000,
			},
			{
				type: "user",
				timestamp: "2026-09-29T12:01:00.000Z",
				message:
				{
					role: "user",
					content: [
						{
							type: "text",
							text: "and again",
						},
					],
				},
			},
			{
				type: "user",
				timestamp: "2026-09-29T12:01:01.000Z",
				message:
				{
					role: "user",
					content: [
						{
							type: "text",
							text: "[Request interrupted by user for tool use]",
						},
					],
				},
			},
			{
				type: "assistant",
				isSidechain: true,
				timestamp: "2026-09-29T12:01:02.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "t2",
							name: "Bash",
							input:
							{
								command: "ls",
							},
						},
					],
				},
			},
		];
		expect(markerEventsFromRecords(records)).toStrictEqual([
			{
				kind: "prompt",
				at: at(0),
			},
			{
				kind: "tool",
				at: at(1),
				label: "Reading app.ts",
			},
			{
				kind: "progress",
				at: at(2),
			},
			{
				kind: "retry",
				at: at(3),
				attempt: 1,
				maxRetries: 10,
				error: "Model overloaded",
			},
			{
				kind: "progress",
				at: at(4),
			},
			{
				kind: "stop",
				at: at(5),
			},
			{
				kind: "prompt",
				at: at(60),
			},
			{
				kind: "stop",
				at: at(61),
			},
		]);
	});
});

describe("markerEventsFromRecords thinking", () =>
{
	it("maps an assistant record ending in a thinking block to a thinking event, and later text to progress", () =>
	{
		const records = [
			{
				type: "user",
				timestamp: "2026-09-29T12:00:00.000Z",
				message:
				{
					role: "user",
					content: "think",
				},
			},
			{
				type: "assistant",
				timestamp: "2026-09-29T12:00:01.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "thinking",
							thinking: "Hmm.",
							signature: "s",
						},
					],
				},
			},
			{
				type: "assistant",
				timestamp: "2026-09-29T12:00:02.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "thinking",
							thinking: "Hmm.",
							signature: "s",
						},
						{
							type: "text",
							text: "Done.",
						},
					],
				},
			},
		];
		expect(markerEventsFromRecords(records)).toStrictEqual([
			{
				kind: "prompt",
				at: at(0),
			},
			{
				kind: "thinking",
				at: at(1),
			},
			{
				kind: "progress",
				at: at(2),
			},
		]);
	});
});

/** The working line's visible text: upstream's TurnStatus row without its sr-only spans. */
function visibleLineText(root: ParentNode): string | null
{
	const row = root.querySelector('[data-cds="TurnStatus"]');
	if (row === null) return null;
	const copy = row.cloneNode(true) as Element;
	for (const hidden of copy.querySelectorAll(".sr-only, [inert]")) hidden.remove();
	return copy.textContent;
}

const FACE_CLASS = "cds-row-label-face";
const LINE_SLOT_CLASS = "cds-row-label group/morph max-w-full";

/** jsdom has no WAAPI: a never-finishing animate so a MorphSlot keeps its leaving face. */
function installFakeAnimate(): () => void
{
	HTMLElement.prototype.animate = function animate(): Animation
	{
		return {
			finished: new Promise<Animation>(() => {}),
			cancel: () =>
			{
			},
			playState: "running",
			startTime: null,
			effect:
			{
				getComputedTiming: () => (
				{
					progress: 0,
				}),
			},
		} as unknown as Animation;
	};
	return () =>
	{
		Reflect.deleteProperty(HTMLElement.prototype, "animate");
	};
}

describe("WorkingMarker", () =>
{
	it("seats the stats line's empty label in a busy| morph face, as upstream's mark-only row", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 12,
				}}
			/>,
		);
		const face = container.querySelector("[data-morph-key]");
		expect(
			{
				slotClass: face?.parentElement?.className,
				face: face?.outerHTML,
			},
		).toStrictEqual(
			{
				slotClass: LINE_SLOT_CLASS,
				face: `<span data-morph-key="busy|" class="${FACE_CLASS}"><span class="inline-flex min-w-0 items-center text-secondary"></span></span>`,
			},
		);
	});

	it("renders the bare line as a tail-chrome grid child, with no column wrapper", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "idle",
				}}
				bare
			/>,
		);
		expect(
			{
				first: container.firstElementChild?.getAttribute("data-testid"),
				wrappers: container.querySelectorAll('[data-perf-row="marker"]').length,
			},
		).toStrictEqual(
			{
				first: "code-working-line",
				wrappers: 0,
			},
		);
	});
	it("keeps a control-tall code-working-line mounted when idle, holding upstream's inset h-control placeholder and no status", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "idle",
				}}
			/>,
		);
		const line = container.querySelector('[data-testid="code-working-line"]');
		expect(
			{
				children: Array.from(line?.children ?? [], (child) => [
					child.tagName,
					child.className,
					child.textContent,
				]),
				status: container.querySelector("[role=status]"),
				row: container.querySelector('[data-perf-row="marker"]') !== null,
				turnWorking: line?.getAttribute("data-turn-working"),
				className: line?.className,
				turnStatus: container.querySelector('[data-cds="TurnStatus"]'),
				mark: container.querySelector('[data-cds="WorkingMark"]'),
				oldAnnouncer: container.querySelector('[data-testid="response-status-announcer"]'),
			},
		).toStrictEqual(
			{
				children: [["DIV", "flex items-center h-control ps-[var(--cds-assistant-message-text-inset,0px)]", ""]],
				status: null,
				row: true,
				turnWorking: "false",
				className: WORKING_LINE_CLASS,
				turnStatus: null,
				mark: null,
				oldAnnouncer: null,
			},
		);
	});

	it("renders a busy TurnStatus row of mark and muted elapsed, announcing Working… only to assistive tech", () =>
	{
		stubReducedMotion(false);
		const {getByRole, container} = render(
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Reading app.ts",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 7,
				}}
			/>,
		);
		const line = container.querySelector('[data-testid="code-working-line"]');
		const status = container.querySelector('[data-cds="TurnStatus"]');
		const mark = container.querySelector("[data-cds-row-mark]");
		expect(
			{
				turnWorking: line?.getAttribute("data-turn-working"),
				hidden: line?.getAttribute("aria-hidden"),
				lineClass: line?.className,
				insetClass: status?.parentElement?.parentElement?.className,
				resetClass: status?.parentElement?.className,
				state: status?.getAttribute("data-state"),
				statusClass: status?.className,
				rowClass: status?.firstElementChild?.className,
				rowTabIndex: status?.firstElementChild?.getAttribute("tabindex"),
				rowStyle: status?.firstElementChild?.getAttribute("style"),
				markClass: mark?.className,
				markHidden: mark?.getAttribute("aria-hidden"),
				animated: mark?.querySelector('[data-cds="WorkingMark"]')?.getAttribute("data-animated"),
				activity: mark?.querySelector('[data-cds="WorkingMark"]')?.getAttribute("data-activity"),
				visible: visibleLineText(container),
				stat: [...(status?.querySelectorAll(".tabular-nums") ?? [])].map((el) => [
					el.className,
					el.textContent,
				]),
				busy: status?.querySelector(".sr-only")?.textContent,
				announcer: getByRole("status").textContent,
				announcerLive: getByRole("status").getAttribute("aria-live"),
			},
		).toStrictEqual(
			{
				turnWorking: "true",
				hidden: null,
				lineClass: WORKING_LINE_CLASS,
				insetClass: WORKING_INSET_CLASS,
				resetClass: WORKING_RESET_CLASS,
				state: "busy",
				statusClass: "group/status flex w-full min-w-0 flex-col",
				rowClass: WORKING_ROW_CLASS,
				rowTabIndex: "-1",
				rowStyle: null,
				markClass: WORKING_MARK_SLOT_CLASS,
				markHidden: "true",
				animated: "true",
				activity: "default",
				visible: "7s",
				stat: [
					[
						"inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-secondary tabular-nums",
						"7s",
					],
				],
				busy: "running",
				announcer: "Working…",
				announcerLive: "polite",
			},
		);
	});

	it("quiets the line while a tool row is in flight: invisible and aria-hidden but still 24px tall", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 3,
				}}
				quiet
			/>,
		);
		const line = container.querySelector('[data-testid="code-working-line"]');
		expect(
			{
				className: line?.className,
				hidden: line?.getAttribute("aria-hidden"),
				quiet: line?.getAttribute("data-quiet"),
				turnWorking: line?.getAttribute("data-turn-working"),
				mark: container.querySelector("[data-cds-row-mark]"),
			},
		).toStrictEqual(
			{
				className: `invisible ${WORKING_LINE_CLASS}`,
				hidden: "true",
				quiet: "true",
				turnWorking: "true",
				mark: null,
			},
		);
	});

	it("shows the running background task count after a dot inside the working line", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 3,
				}}
				runningTasks={4}
			/>,
		);
		expect(
			{
				text: visibleLineText(container),
				button: container.querySelector('[data-cds="TurnStatus"] button')?.textContent,
				// The button inherits its ink from this slot, the same one the elapsed time sits in.
				slot: container.querySelector(".epitaxy-status-control")?.parentElement?.className,
			},
		).toStrictEqual(
			{
				text: "3s·4 running tasks",
				button: "4 running tasks",
				slot: "inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-secondary tabular-nums",
			},
		);
	});

	it("draws no running task count while the turn is idle, as upstream's idle tail is empty", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "idle",
				}}
				runningTasks={16}
			/>,
		);
		expect(
			{
				text: container.querySelector('[data-testid="code-working-line"]')?.textContent,
				button: container.querySelector("button"),
			},
		).toStrictEqual(
			{
				text: "",
				button: null,
			},
		);
	});

	it("keeps the mark playing and morphs in a shimmering Stopping with no clock, as upstream does", () =>
	{
		stubReducedMotion(false);
		const {getByRole, container} = render(
			<WorkingMarker
				state={
				{
					status: "stopping",
				}}
			/>,
		);
		const shimmer = container.querySelector('[data-cds="TurnStatus"] [data-cds="ShimmerText"]');
		expect(
			{
				text: visibleLineText(container),
				announcer: getByRole("status").textContent,
				animated: container.querySelector('[data-cds="WorkingMark"]')?.getAttribute("data-animated"),
				shimmer: shimmer?.firstChild?.textContent,
				face: shimmer?.parentElement?.getAttribute("data-morph-key"),
				faceClass: shimmer?.parentElement?.className,
				slotClass: shimmer?.parentElement?.parentElement?.className,
			},
		).toStrictEqual(
			{
				text: "Stopping",
				announcer: "Stopping",
				animated: "true",
				shimmer: "Stopping",
				face: "busy|Stopping",
				faceClass: FACE_CLASS,
				slotClass: LINE_SLOT_CLASS,
			},
		);
	});

	it("shows a plain Thinking stat after the clock while thinking", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Working…",
					thinking: true,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 9,
				}}
			/>,
		);
		const status = container.querySelector('[data-cds="TurnStatus"]');
		expect(
			{
				text: visibleLineText(container),
				stats: [...(status?.querySelectorAll(".tabular-nums") ?? [])].map((el) => el.textContent),
				activity: container.querySelector('[data-cds="WorkingMark"]')?.getAttribute("data-activity"),
			},
		).toStrictEqual(
			{
				text: "9s·Thinking",
				stats: ["9s", "·", "Thinking"],
				activity: "think",
			},
		);
	});

	it("shows the token estimate as a muted stat after the clock", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 7,
				}}
				tokens={49_700}
			/>,
		);
		expect(visibleLineText(container)).toStrictEqual("7s·49.7K tokens");
	});

	it.each([
		{
			parts: undefined,
			ink: "text-secondary",
		},
		{
			parts: ["panels", "type"] as const,
			ink: "text-ink-muted",
		},
	])("inks the stats and separator $ink at rest (fizzy-lake parts $parts), as upstream's KH()", ({parts, ink}) =>
	{
		stubReducedMotion(false);
		const marker = (
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 12,
				}}
				tokens={52_500}
			/>
		);
		const {container} = render(
			parts === undefined ? (
				marker
			) : (
				<FizzyLakeContext.Provider value={parts}>{marker}</FizzyLakeContext.Provider>
			),
		);
		const status = container.querySelector('[data-cds="TurnStatus"]');
		expect(
			[...(status?.querySelectorAll(".tabular-nums") ?? [])].map((el) => [
				el.textContent,
				el.classList.contains(ink),
				el.classList.contains(ink === "text-secondary" ? "text-ink-muted" : "text-secondary"),
			]),
		).toStrictEqual([
			["12s", true, false],
			["·", true, false],
			["52.5K tokens", true, false],
		]);
	});

	it("holds the working mark still under reduced motion", () =>
	{
		stubReducedMotion(true);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 1,
				}}
			/>,
		);
		expect(container.querySelector('[data-cds="WorkingMark"]')?.getAttribute("data-animated")).toStrictEqual(
			"false",
		);
	});

	it("holds the working mark still under html[data-reduce-motion=true] and resumes when it is removed", async () =>
	{
		stubReducedMotion(false);
		document.documentElement.setAttribute("data-reduce-motion", "true");
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: true,
					turnStartedAt: at(0),
					elapsedSeconds: 1,
				}}
			/>,
		);
		const mark = container.querySelector('[data-cds="WorkingMark"]');
		const reduced = mark?.getAttribute("data-animated");
		await act(async () =>
		{
			document.documentElement.removeAttribute("data-reduce-motion");
			await Promise.resolve();
		});

		expect(
			{
				reduced,
				resumed: container.querySelector('[data-cds="WorkingMark"]')?.getAttribute("data-animated"),
				sameNode: container.querySelector('[data-cds="WorkingMark"]') === mark,
			},
		).toStrictEqual(
			{
				reduced: "false",
				resumed: "true",
				sameNode: true,
			},
		);
	});
});

describe("useWorkingMarkerState", () =>
{
	beforeEach(() =>
	{
		vi.useFakeTimers();
		vi.setSystemTime(at(3));
	});

	const OPEN_TURN = [
		{
			type: "user",
			timestamp: new Date(at(0)).toISOString(),
			message:
			{
				role: "user",
				content: "go",
			},
		},
	];

	function Harness(props: WorkingMarkerSignals)
	{
		return <WorkingMarker state={useWorkingMarkerState(props)} />;
	}

	function statusText(props: WorkingMarkerSignals): string | null
	{
		const view = render(<Harness {...props} />);
		const text = visibleLineText(view.container) ?? "";
		view.unmount();
		return text;
	}

	it("follows the hook state, falling back to the session being live", () =>
	{
		stubReducedMotion(false);
		expect([
			statusText(
				{
					records: OPEN_TURN,
					sessionState: "working",
					isActive: false,
					pendingToolName: undefined,
				},
			),
			statusText(
				{
					records: OPEN_TURN,
					sessionState: "working",
					isActive: false,
					pendingToolName: "Bash",
				},
			),
			statusText(
				{
					records: OPEN_TURN,
					sessionState: "idle",
					isActive: true,
					pendingToolName: undefined,
				},
			),
			statusText(
				{
					records: OPEN_TURN,
					sessionState: "waiting",
					isActive: true,
					pendingToolName: undefined,
				},
			),
			statusText(
				{
					records: OPEN_TURN,
					sessionState: "ended",
					isActive: false,
					pendingToolName: undefined,
				},
			),
			statusText(
				{
					records: OPEN_TURN,
					sessionState: null,
					isActive: true,
					pendingToolName: undefined,
				},
			),
			statusText(
				{
					records: OPEN_TURN,
					sessionState: "unknown",
					isActive: false,
					pendingToolName: undefined,
				},
			),
		]).toStrictEqual(["Waiting for Claude", "3s", "", "", "", "Waiting for Claude", ""]);
	});

	it("shows no mark while an inline card holds the mark for a waiting prompt, as upstream does", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "waiting",
				}}
				waitingOnUser={false}
			/>,
		);
		expect(
			{
				status: container.querySelector("[role=status]"),
				turnStatus: container.querySelector('[data-cds="TurnStatus"]'),
				mark: container.querySelector('[data-cds="WorkingMark"]'),
			},
		).toStrictEqual(
			{
				status: null,
				turnStatus: null,
				mark: null,
			},
		);
	});

	it("shows a blocked Needs your input status when no card holds the mark, as upstream does", () =>
	{
		stubReducedMotion(false);
		const {container, getByRole} = render(
			<WorkingMarker
				state={
				{
					status: "idle",
				}}
				waitingOnUser
				quiet
				runningTasks={0}
			/>,
		);
		const line = container.querySelector('[data-testid="code-working-line"]');
		const row = container.querySelector('[data-cds="TurnStatus"]');
		const badge = row?.querySelector('[data-cds="Badge"]');
		expect(
			{
				turnWorking: line?.getAttribute("data-turn-working"),
				lineClass: line?.className,
				insetClass: row?.parentElement?.parentElement?.className,
				resetClass: row?.parentElement?.className,
				state: row?.getAttribute("data-state"),
				title: row?.getAttribute("title"),
				mark: row?.querySelector('[data-cds="WorkingMark"]')?.getAttribute("data-activity"),
				rowClass: row?.firstElementChild?.className,
				rowTabIndex: row?.firstElementChild?.getAttribute("tabindex"),
				rowStyle: row?.firstElementChild?.getAttribute("style"),
				markClass: row?.querySelector("[data-cds-row-mark]")?.className,
				badgeClass: badge?.className,
				badgeHtml: badge?.innerHTML,
				visible: visibleLineText(container),
				announcer: getByRole("status").textContent,
				announcerLive: getByRole("status").getAttribute("aria-live"),
			},
		).toStrictEqual(
			{
				turnWorking: "false",
				lineClass: WORKING_LINE_CLASS,
				insetClass: WORKING_INSET_CLASS,
				resetClass: WORKING_RESET_CLASS,
				state: "blocked",
				title: "Needs your input",
				mark: "blocked",
				rowClass: WORKING_ROW_CLASS,
				rowTabIndex: "-1",
				rowStyle: null,
				markClass: WORKING_MARK_SLOT_CLASS,
				badgeClass:
					"inline-flex h-5 min-w-0 max-w-full items-center gap-1 whitespace-nowrap rounded-full px-2 align-middle font-sans text-caption font-medium bg-[var(--warning-tint)] text-upstream-warning",
				badgeHtml:
					'<span class="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap pb-[0.05em]"><bdi>Needs your input</bdi></span>',
				visible: "Needs your input",
				announcer: "Needs your input",
				announcerLive: "polite",
			},
		);
	});
	it("keeps one state object while its value holds, so the working line it memoizes renders once per change", () =>
	{
		const signals = (records: readonly unknown[], sessionState: WorkingMarkerSignals["sessionState"]) => (
		{
			records,
			sessionState,
			isActive: false,
			pendingToolName: undefined,
		});
		const {result, rerender} = renderHook(
			(props: WorkingMarkerSignals) => useWorkingMarkerState(props),
			{
				initialProps: signals(OPEN_TURN, "idle"),
			},
		);
		const idle = result.current;
		rerender(signals([...OPEN_TURN], "idle"));
		const idleAgain = result.current;
		rerender(signals(OPEN_TURN, "working"));
		const working = result.current;
		rerender(signals([...OPEN_TURN], "working"));
		expect(
			{
				idle,
				idleKept: idleAgain === idle,
				working,
				workingKept: result.current === working,
			},
		).toStrictEqual(
			{
				idle:
				{
					status: "idle",
				},
				idleKept: true,
				working:
				{
					status: "working",
					label: "Working…",
					thinking: false,
					replied: false,
					turnStartedAt: at(0),
					elapsedSeconds: 3,
				},
				workingKept: true,
			},
		);
	});
});

describe("workingLineWaitsOnUser", () =>
{
	it("says the turn needs input only while a prompt waits with no card holding the mark", () =>
	{
		const cases: Parameters<typeof workingLineWaitsOnUser>[0][] = [
			{
				awaitingPermission: true,
				sessionState: "working",
				cardShown: false,
			},
			{
				awaitingPermission: true,
				sessionState: "working",
				cardShown: true,
			},
			{
				awaitingPermission: false,
				sessionState: "waiting",
				cardShown: false,
			},
			{
				awaitingPermission: false,
				sessionState: "waiting",
				cardShown: true,
			},
			{
				awaitingPermission: false,
				sessionState: "working",
				cardShown: false,
			},
			{
				awaitingPermission: false,
				sessionState: "idle",
				cardShown: false,
			},
			{
				awaitingPermission: false,
				sessionState: null,
				cardShown: false,
			},
		];
		expect(cases.map((signals) => workingLineWaitsOnUser(signals))).toStrictEqual([
			true,
			false,
			true,
			false,
			false,
			false,
			false,
		]);
	});
});

describe("phaseLabel", () =>
{
	it("says Sending… until the prompt lands, then Waiting for Claude… until the first reply, as upstream's pre-stream phases", () =>
	{
		expect(
			[
				{
					sending: false,
					promptSeen: false,
					firstAssistantSeen: false,
				},
				{
					sending: true,
					promptSeen: false,
					firstAssistantSeen: false,
				},
				{
					sending: true,
					promptSeen: true,
					firstAssistantSeen: false,
				},
				{
					sending: false,
					promptSeen: true,
					firstAssistantSeen: false,
				},
				{
					sending: false,
					promptSeen: true,
					firstAssistantSeen: true,
				},
				{
					sending: true,
					promptSeen: true,
					firstAssistantSeen: true,
				},
			].map((input) => phaseLabel(input)),
		).toStrictEqual([null, "Sending…", "Waiting for Claude…", "Waiting for Claude…", null, null]);
	});

	it("strips trailing ellipses and runs of 3+ dots after trailing space, as upstream's e2, so the phase word shimmers bare", () =>
	{
		expect(
			[
				"Waiting for Claude…",
				"Done....",
				"Sending… ",
				"Working",
				"…mid…word",
				"Hm..",
				"…",
				"Reading…...\u200B",
				"Plain ",
			].map((label) => stripBusyEllipsis(label)),
		).toStrictEqual([
			"Waiting for Claude",
			"Done",
			"Sending",
			"Working",
			"…mid…word",
			"Hm..",
			"…",
			"Reading",
			"Plain ",
		]);
	});

	it("keys a TurnStatus label by its state and normalized text, as upstream's pP", () =>
	{
		expect([
			turnStatusSwapKey("busy", "Reading…"),
			turnStatusSwapKey("busy", "Done...."),
			turnStatusSwapKey("busy", "Hm.."),
			turnStatusSwapKey("busy", "…"),
			turnStatusSwapKey("done", "Read…"),
			turnStatusSwapKey("busy", "a\nb"),
			turnStatusSwapKey("busy", "a\t\r\n\u2028b\u200Bc\u200Dd\u0007"),
			turnStatusSwapKey("busy", null),
			turnStatusSwapKey("stopped", "Asked “Color”"),
		]).toStrictEqual([
			"busy|Reading",
			"busy|Done",
			"busy|Hm..",
			"busy|…",
			"done|Read…",
			"busy|a b",
			"busy|a bc\u200Dd",
			"busy|",
			"stopped|Asked “Color”",
		]);
	});

	it("settles label swaps for upstream's 150ms", () =>
	{
		expect(PHASE_SETTLE_MS).toBe(150);
	});
});

describe("WorkingMarker pre-stream phases", () =>
{
	const UNREPLIED =
	{
		status: "working",
		label: "Working…",
		thinking: false,
		replied: false,
		turnStartedAt: at(0),
		elapsedSeconds: 5,
	} as const;

	function phaseView(container: HTMLElement)
	{
		const line = container.querySelector('[data-testid="code-working-line"]');
		return {
			turnWorking: line?.getAttribute("data-turn-working"),
			state: container.querySelector('[data-cds="TurnStatus"]')?.getAttribute("data-state"),
			activity: container.querySelector('[data-cds="WorkingMark"]')?.getAttribute("data-activity"),
			visible: visibleLineText(container),
			announcer: container.querySelector("[role=status]")?.textContent,
		};
	}

	it("draws a busy Sending… line while a live-pane prompt is in flight with no open turn", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "idle",
				}}
				sending
			/>,
		);
		expect(phaseView(container)).toStrictEqual(
			{
				turnWorking: "true",
				state: "busy",
				activity: "default",
				visible: "Sending",
				announcer: "Sending",
			},
		);
	});

	it("draws the phase word as upstream's ShimmerText in a morph slot, with the ellipsis kept only in the row title", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "idle",
				}}
				sending
			/>,
		);
		const row = container.querySelector('[data-cds="TurnStatus"] > div');
		const face = container.querySelector("[data-morph-key]");
		const slot = face?.parentElement;
		expect(
			{
				title: row?.getAttribute("title"),
				slotClass: slot?.className,
				labelledBy: slot?.id !== undefined && slot.id.endsWith("-label"),
				face: face?.outerHTML,
			},
		).toStrictEqual(
			{
				title: "Sending…",
				slotClass: LINE_SLOT_CLASS,
				labelledBy: true,
				face:
					`<span data-morph-key="busy|Sending" class="${FACE_CLASS}">` +
					'<span data-cds="ShimmerText" data-shimmering="true" data-variant="secondary" data-shimmer-mode="fallback" class="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap py-[0.125em] -my-[0.125em]">' +
					"Sending</span></span>",
			},
		);
	});

	it("cross-fades Sending into Waiting for Claude through the morph slot once the phase and the row settle", () =>
	{
		vi.useFakeTimers();
		stubReducedMotion(false);
		const restore = installFakeAnimate();
		try
		{
			const view = render(
				<WorkingMarker
					state={
					{
						status: "idle",
					}}
					sending
				/>,
			);
			view.rerender(<WorkingMarker state={UNREPLIED} />);
			act(() =>
			{
				vi.advanceTimersByTime(PHASE_SETTLE_MS);
			});
			act(() =>
			{
				vi.advanceTimersByTime(TURN_STATUS_SETTLE_MS);
			});
			expect(
				[...view.container.querySelectorAll("[data-morph-key]")].map((face) => (
				{
					key: face.getAttribute("data-morph-key"),
					hidden: face.getAttribute("aria-hidden"),
					text: face.textContent,
				})),
			).toStrictEqual([
				{
					key: "busy|Sending",
					hidden: "true",
					text: "Sending",
				},
				{
					key: "busy|Waiting for Claude",
					hidden: null,
					text: "Waiting for Claude",
				},
			]);
		}
		finally
		{
			restore();
		}
	});

	it("says Waiting for Claude… in place of the stats until the turn's first reply", () =>
	{
		stubReducedMotion(false);
		const {container} = render(<WorkingMarker state={UNREPLIED} />);
		expect(phaseView(container)).toStrictEqual(
			{
				turnWorking: "true",
				state: "busy",
				activity: "default",
				visible: "Waiting for Claude",
				announcer: "Waiting for Claude",
			},
		);
	});

	it("holds the earlier phase word through the 150ms phase settle and then the row's 250ms settle (upstream g8, then Ky)", () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout", "performance"],
			},
		);
		stubReducedMotion(false);
		const view = render(
			<WorkingMarker
				state={
				{
					status: "idle",
				}}
				sending
			/>,
		);
		view.rerender(<WorkingMarker state={UNREPLIED} />);
		const held = visibleLineText(view.container);
		// The phase swap renders before the row's settle timer is planned.
		act(() =>
		{
			vi.advanceTimersByTime(PHASE_SETTLE_MS);
		});
		act(() =>
		{
			vi.advanceTimersByTime(TURN_STATUS_SETTLE_MS - 1);
		});
		const before = visibleLineText(view.container);
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(
			{
				held,
				before,
				after: visibleLineText(view.container),
			},
		).toStrictEqual(
			{
				held: "Sending",
				before: "Sending",
				after: "Waiting for Claude",
			},
		);
	});

	describe("the leaf row hold (upstream gR via QCe: 650ms after a label shows, 250ms settle)", () =>
	{
		const REPLIED =
		{
			...UNREPLIED,
			replied: true,
		} as const;

		/** Mounts Sending, then shows Waiting for Claude at 400ms; returns the view with the clock at its shownAt. */
		function waitingShown()
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
				},
			);
			stubReducedMotion(false);
			const view = render(
				<WorkingMarker
					state={
					{
						status: "idle",
					}}
					sending
				/>,
			);
			view.rerender(<WorkingMarker state={UNREPLIED} />);
			act(() =>
			{
				vi.advanceTimersByTime(PHASE_SETTLE_MS);
			});
			act(() =>
			{
				vi.advanceTimersByTime(TURN_STATUS_SETTLE_MS);
			});
			return view;
		}

		/** From the 400ms the row shows Waiting for Claude to the phase word's release at 150 + 650ms. */
		const PHASE_WORD_RELEASE_MS = 400;

		function at649And650(view: ReturnType<typeof render>): [string | null, string | null]
		{
			// The phase word's own 650ms hold (Dg) lets it go at 800ms, 250ms before the row's hold ends; step there
			// first so the row hears of it on time, as act defers renders to its end.
			act(() =>
			{
				vi.advanceTimersByTime(PHASE_WORD_RELEASE_MS);
			});
			act(() =>
			{
				vi.advanceTimersByTime(LABEL_HOLD_DEFAULT_MS - PHASE_WORD_RELEASE_MS - 1);
			});
			const before = visibleLineText(view.container);
			act(() =>
			{
				vi.advanceTimersByTime(1);
			});
			return [before, visibleLineText(view.container)];
		}

		it("holds Waiting for Claude 650ms before the stats line", () =>
		{
			const view = waitingShown();
			view.rerender(<WorkingMarker state={REPLIED} tokens={400} />);
			// A fresh turn's first count ramps up from 0 over 1200ms (upstream ut), 500ms in by now.
			expect(at649And650(view)).toStrictEqual(["Waiting for Claude", "5s·166 tokens"]);
		});

		it("holds a fresh label 650ms before Stopping", () =>
		{
			const view = waitingShown();
			view.rerender(
				<WorkingMarker
					state={
					{
						status: "stopping",
					}}
				/>,
			);
			expect(at649And650(view)).toStrictEqual(["Waiting for Claude", "Stopping"]);
		});

		it("drops the busy row in the same render once the turn goes idle", () =>
		{
			const view = waitingShown();
			view.rerender(
				<WorkingMarker
					state={
					{
						status: "idle",
					}}
				/>,
			);
			expect(visibleLineText(view.container)).toBeNull();
		});
	});

	describe("the phase word's own hold (upstream q6, then Dg at 650ms per turn epoch)", () =>
	{
		const REPLIED_WITH_TOKENS =
		{
			...UNREPLIED,
			replied: true,
		} as const;

		function fakeClock()
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
				},
			);
			stubReducedMotion(false);
		}

		function advance(ms: number)
		{
			act(() =>
			{
				vi.advanceTimersByTime(ms);
			});
		}

		it("keeps a phase word that clears soon after it shows for 650ms, so the row still shows it", () =>
		{
			fakeClock();
			const view = render(
				<WorkingMarker
					state={
					{
						status: "idle",
					}}
					sending
				/>,
			);
			view.rerender(<WorkingMarker state={UNREPLIED} />);
			advance(PHASE_SETTLE_MS);
			// Waiting for Claude is the phase word from here; the reply lands 100ms later.
			advance(100);
			view.rerender(<WorkingMarker state={REPLIED_WITH_TOKENS} tokens={400} />);
			// The row shows the word 250ms after it became the phase word, at 400ms.
			advance(150);
			const shownAt400 = visibleLineText(view.container);
			// The word lets go 650ms after it became the phase word (800ms); the row then settles 250ms.
			advance(400);
			advance(TURN_STATUS_SETTLE_MS - 1);
			const before = visibleLineText(view.container);
			advance(1);
			expect([shownAt400, before, visibleLineText(view.container)]).toStrictEqual([
				"Waiting for Claude",
				"Waiting for Claude",
				// 700ms into the first count's 1200ms ramp from 0.
				"5s·233 tokens",
			]);
		});

		it("keeps the last phase word while the turn works with no token stat and no thinking yet", () =>
		{
			fakeClock();
			const view = render(<WorkingMarker state={UNREPLIED} />);
			view.rerender(<WorkingMarker state={REPLIED_WITH_TOKENS} />);
			advance(5000);
			const noTokens = visibleLineText(view.container);
			view.rerender(<WorkingMarker state={REPLIED_WITH_TOKENS} tokens={400} />);
			advance(5000);
			expect([noTokens, visibleLineText(view.container)]).toStrictEqual(["Waiting for Claude", "5s·400 tokens"]);
		});

		it("shows a new turn's phase word at once, dropping the last turn's held word", () =>
		{
			fakeClock();
			const view = render(
				<WorkingMarker
					state={
					{
						status: "idle",
					}}
					sending
				/>,
			);
			view.rerender(<WorkingMarker state={UNREPLIED} />);
			advance(PHASE_SETTLE_MS);
			advance(50);
			view.rerender(
				<WorkingMarker
					state={
					{
						status: "idle",
					}}
				/>,
			);
			const ended = visibleLineText(view.container);
			advance(50);
			view.rerender(
				<WorkingMarker
					state={
					{
						status: "idle",
					}}
					sending
				/>,
			);
			expect([ended, visibleLineText(view.container)]).toStrictEqual([null, "Sending"]);
		});
	});

	it.each(["reconnecting", "connecting"] as const)(
		"says Connecting… in place of a phase word while the event stream is %s, as upstream's isConnecting",
		(drop) =>
		{
			stubReducedMotion(false);
			const store = createStreamDropStore(drop);
			const sending = render(
				<EventStreamStatusContext.Provider value={store}>
					<WorkingMarker
						state={
						{
							status: "idle",
						}}
						sending
					/>
				</EventStreamStatusContext.Provider>,
			);
			const sendingView = phaseView(sending.container);
			cleanup();
			const waiting = render(
				<EventStreamStatusContext.Provider value={store}>
					<WorkingMarker state={UNREPLIED} />
				</EventStreamStatusContext.Provider>,
			);
			expect(
				{
					sending: sendingView,
					waiting: phaseView(waiting.container),
				},
			).toStrictEqual(
				{
					sending:
					{
						turnWorking: "true",
						state: "busy",
						activity: "default",
						visible: "Connecting",
						announcer: "Connecting",
					},
					waiting:
					{
						turnWorking: "true",
						state: "busy",
						activity: "default",
						visible: "Connecting",
						announcer: "Connecting",
					},
				},
			);
		},
	);

	it("leaves the line alone during a stream drop once the turn is past its waiting phase", () =>
	{
		stubReducedMotion(false);
		const store = createStreamDropStore("reconnecting");
		const {container} = render(
			<EventStreamStatusContext.Provider value={store}>
				<WorkingMarker
					state={
					{
						...UNREPLIED,
						replied: true,
					}}
				/>
			</EventStreamStatusContext.Provider>,
		);
		expect(visibleLineText(container)).toBe("5s");
	});

	it("drops the phase word once the first reply lands and the row's 250ms settle passes (a mounted label is unarmed)", () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
			},
		);
		stubReducedMotion(false);
		const view = render(<WorkingMarker state={UNREPLIED} />);
		view.rerender(
			<WorkingMarker
				state={
				{
					...UNREPLIED,
					replied: true,
				}}
				tokens={400}
			/>,
		);
		act(() =>
		{
			vi.advanceTimersByTime(TURN_STATUS_SETTLE_MS - 1);
		});
		const settling = visibleLineText(view.container);
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		// 100ms into the first count's 1200ms ramp from 0.
		expect([settling, visibleLineText(view.container)]).toStrictEqual(["Waiting for Claude", "5s·33 tokens"]);
	});
});

describe("retry wording", () =>
{
	function retryText(record: Record<string, unknown>): string
	{
		const events = markerEventsFromRecords([
			{
				type: "user",
				timestamp: "2026-09-29T12:00:00.000Z",
				message:
				{
					role: "user",
					content: "go",
				},
			},
			{
				type: "system",
				subtype: "api_error",
				timestamp: "2026-09-29T12:00:03.000Z",
				...record,
			},
		]);
		return workingMarkerText(workingMarkerState(events, at(3)));
	}

	it("maps api_error shapes to upstream's short retry phrases", () =>
	{
		const retry =
		{
			retryAttempt: 2,
			retryInMs: 4000,
			maxRetries: 10,
		};
		expect(
			{
				connection: retryText(
					{
						...retry,
						error:
						{
							message: "Connection error.",
							formatted: "Unable to connect to API (ConnectionRefused)",
						},
					},
				),
				overloadedString: retryText(
					{
						...retry,
						error: "Overloaded",
					},
				),
				overloadedStatus: retryText(
					{
						...retry,
						error:
						{
							status: 529,
							message: "boom",
						},
					},
				),
				rateLimitStatus: retryText(
					{
						...retry,
						error:
						{
							status: 429,
							message: "boom",
						},
					},
				),
				rateLimitText: retryText(
					{
						...retry,
						error:
						{
							message: "Rate limit exceeded",
						},
					},
				),
				auth401: retryText(
					{
						...retry,
						error:
						{
							status: 401,
						},
					},
				),
				auth403: retryText(
					{
						...retry,
						error:
						{
							status: 403,
						},
					},
				),
				authText: retryText(
					{
						...retry,
						error: "authentication_error: invalid x-api-key",
					},
				),
				credentials: retryText(
					{
						...retry,
						error:
						{
							message: "cloud_credential_error",
						},
					},
				),
				other: retryText(
					{
						...retry,
						error: "boom",
					},
				),
				missing: retryText(retry),
			},
		).toStrictEqual(
			{
				connection: "No response from the API · Retrying (2/10) · 3s",
				overloadedString: "Model overloaded · Retrying (2/10) · 3s",
				overloadedStatus: "Model overloaded · Retrying (2/10) · 3s",
				rateLimitStatus: "Rate limited · Retrying (2/10) · 3s",
				rateLimitText: "Rate limited · Retrying (2/10) · 3s",
				auth401: "Authentication failed · Retrying (2/10) · 3s",
				auth403: "Authentication failed · Retrying (2/10) · 3s",
				authText: "Authentication failed · Retrying (2/10) · 3s",
				credentials: "Cloud credentials unavailable · Retrying (2/10) · 3s",
				other: "Request failed · Retrying (2/10) · 3s",
				missing: "Request failed · Retrying (2/10) · 3s",
			},
		);
	});

	it("says Trying once more for a last no-response retry", () =>
	{
		const error =
		{
			message: "Connection error.",
			formatted: "Unable to connect to API (ConnectionRefused)",
		};
		expect(
			{
				onceMore: retryText(
					{
						error,
						retryAttempt: 1,
						retryInMs: 120_000,
						maxRetries: 1,
					},
				),
				onceMoreRoundsUp: retryText(
					{
						error,
						retryAttempt: 1,
						retryInMs: 90_000,
						maxRetries: 1,
					},
				),
				onceMoreOverloaded: retryText(
					{
						error: "Overloaded",
						retryAttempt: 1,
						retryInMs: 120_000,
						maxRetries: 1,
					},
				),
			},
		).toStrictEqual(
			{
				onceMore: "Trying once more, for up to 2 min · 3s",
				onceMoreRoundsUp: "Trying once more, for up to 2 min · 3s",
				onceMoreOverloaded: "Model overloaded · Retrying (1/1) · 3s",
			},
		);
	});
});

describe("WorkingMarker tool label hand-off", () =>
{
	const WORKING =
	{
		status: "working",
		label: "Working…",
		thinking: false,
		replied: true,
		turnStartedAt: at(0),
		elapsedSeconds: 20,
	} as const;
	const READING =
	{
		words: "Reading foo.ts",
		unspoken: false,
		since: at(15),
	} as const;

	function toolView(container: HTMLElement)
	{
		const line = container.querySelector('[data-testid="code-working-line"]');
		return {
			quiet: line?.getAttribute("data-quiet") ?? null,
			state: container.querySelector('[data-cds="TurnStatus"]')?.getAttribute("data-state") ?? null,
			title: container.querySelector('[data-cds="TurnStatus"] > div')?.getAttribute("title") ?? null,
			shimmer: container.querySelector('[data-morph-key] [data-cds="ShimmerText"]')?.textContent ?? null,
			morphKey: container.querySelector("[data-morph-key]")?.getAttribute("data-morph-key") ?? null,
			visible: visibleLineText(container),
			announcer: container.querySelector("[role=status]")?.textContent,
		};
	}

	it("shows the tool's running words as ShimmerText with the call's clock, announcing Working…, even while quiet", () =>
	{
		stubReducedMotion(false);
		const {container} = render(<WorkingMarker state={WORKING} toolLabel={READING} tokens={1200} quiet />);
		expect(toolView(container)).toStrictEqual(
			{
				quiet: null,
				state: "busy",
				title: "Reading foo.ts",
				shimmer: "Reading foo.ts",
				morphKey: "busy|Reading foo.ts",
				visible: "Reading foo.ts·5s·1.2K tokens",
				announcer: "Working…",
			},
		);
	});

	it("announces the words themselves when they are unspoken (a grouped step's), without the ellipsis", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={WORKING}
				toolLabel={
				{
					words: "Reading foo.ts…",
					unspoken: true,
					since: at(15),
				}}
			/>,
		);
		expect(
			{
				shimmer: toolView(container).shimmer,
				title: toolView(container).title,
				announcer: toolView(container).announcer,
			},
		).toStrictEqual(
			{
				shimmer: "Reading foo.ts",
				title: "Reading foo.ts…",
				announcer: "Reading foo.ts",
			},
		);
	});

	it("masks a secret in the handed-off words as seven bullets (upstream VS)", () =>
	{
		stubReducedMotion(false);
		const fakeJwt = "eyJGQUtFRkFLRQ.eyJGQUtFRkFLRQ.FAKESIGNATUREFAKE";
		const words = `curl -H "Authorization: Bearer ${fakeJwt}"`;
		const {container} = render(
			<WorkingMarker
				state={WORKING}
				toolLabel={
				{
					...READING,
					words,
				}}
			/>,
		);
		const masked = `curl -H "Authorization: Bearer •••••••"`;
		expect(
			{
				title: toolView(container).title,
				shimmer: toolView(container).shimmer,
				visible: toolView(container).visible,
			},
		).toStrictEqual(
			{
				title: masked,
				shimmer: masked,
				visible: `${masked}·5s`,
			},
		);
	});

	it("cuts the words before an unterminated private key (upstream _h after VS)", () =>
	{
		stubReducedMotion(false);
		const keyHeader = `-----BEGIN ${["RSA", "PRIVATE", "KEY"].join(" ")}-----`;
		const fakeGh = `ghp_${"A".repeat(36)}`;
		const words = `Pushing ${fakeGh} then ${keyHeader} FAKEBODY`;
		const {container} = render(
			<WorkingMarker
				state={WORKING}
				toolLabel={
				{
					...READING,
					words,
				}}
			/>,
		);
		expect(toolView(container).title).toBe("Pushing ••••••• then ");
	});

	it("drops the Thinking stat while the words show", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					...WORKING,
					thinking: true,
				}}
				toolLabel={READING}
			/>,
		);
		expect(visibleLineText(container)).toBe("Reading foo.ts·5s");
	});

	it("shows no clock while the call is under 2s old, though the line is busy", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={WORKING}
				toolLabel={
				{
					...READING,
					since: at(19),
				}}
			/>,
		);
		expect(visibleLineText(container)).toBe("Reading foo.ts");
	});

	it("counts from the turn start when the call has no start", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={WORKING}
				toolLabel={
				{
					...READING,
					since: null,
				}}
			/>,
		);
		expect(visibleLineText(container)).toBe("Reading foo.ts·20s");
	});

	it("lets Stopping win over the words", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker
				state={
				{
					status: "stopping",
				}}
				toolLabel={READING}
			/>,
		);
		expect(visibleLineText(container)).toBe("Stopping");
	});

	it("hides the turn clock for 2s after the call's words clear", () =>
	{
		stubReducedMotion(false);
		const held = render(<WorkingMarker state={WORKING} toolLabelEndedAt={at(20) - 1500} />);
		const heldText = visibleLineText(held.container);
		cleanup();
		const released = render(<WorkingMarker state={WORKING} toolLabelEndedAt={at(20) - 2100} />);
		expect(
			{
				held: heldText,
				released: visibleLineText(released.container),
			},
		).toStrictEqual(
			{
				held: "",
				released: "20s",
			},
		);
	});
});

describe("WorkingMarker smoothed token count", () =>
{
	const WORKING_7S: WorkingMarkerState =
	{
		status: "working",
		label: "Working…",
		thinking: false,
		replied: true,
		turnStartedAt: at(0),
		elapsedSeconds: 7,
	};

	beforeEach(() =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
			},
		);
		vi.setSystemTime(at(7));
	});

	function advance(ms: number)
	{
		act(() =>
		{
			vi.advanceTimersByTime(ms);
		});
	}

	const tokensSpan = (root: ParentNode) =>
		root.querySelector(
			'[data-cds="TurnStatus"] span.inline-flex.h-\\[1lh\\].min-w-0.shrink-0.items-center.overflow-visible > span.epitaxy-status-control.inline-flex.min-w-0.items-center.gap-xs',
		);

	it("ramps a fresh turn's first count up from 0 over 1200ms in a stable tokens segment", () =>
	{
		stubReducedMotion(false);
		const view = render(<WorkingMarker state={WORKING_7S} sessionKey="s" tokens={1000} tokenFirstAt={at(6)} />);
		const empty = visibleLineText(view.container);
		advance(100);
		const firstTick = visibleLineText(view.container);
		advance(600);
		const half = tokensSpan(view.container);
		const halfText = visibleLineText(view.container);
		advance(600);
		expect(
			{
				empty,
				firstTick,
				halfText,
				full: visibleLineText(view.container),
				sameNode: tokensSpan(view.container) === half && half !== null,
			},
		).toStrictEqual(
			{
				empty: "7s",
				firstTick: "7s",
				halfText: "7s·500 tokens",
				full: "7s·1.0K tokens",
				sameNode: true,
			},
		);
	});

	it("shows the count at once when it turned positive over 5s ago", () =>
	{
		stubReducedMotion(false);
		const {container} = render(
			<WorkingMarker state={WORKING_7S} sessionKey="s" tokens={49_700} tokenFirstAt={at(1)} />,
		);
		expect(tokensSpan(container)?.textContent).toStrictEqual("49.7K tokens");
	});

	it("ramps a growing count over the gap since the last update, and snaps a lower one at the next tick", () =>
	{
		stubReducedMotion(false);
		const view = render(<WorkingMarker state={WORKING_7S} sessionKey="s" tokens={52_000} tokenFirstAt={at(1)} />);
		advance(1900);
		view.rerender(<WorkingMarker state={WORKING_7S} sessionKey="s" tokens={60_000} tokenFirstAt={at(1)} />);
		advance(100);
		const started = tokensSpan(view.container)?.textContent;
		advance(1000);
		const mid = tokensSpan(view.container)?.textContent;
		view.rerender(<WorkingMarker state={WORKING_7S} sessionKey="s" tokens={30_000} tokenFirstAt={at(1)} />);
		const beforeTick = tokensSpan(view.container)?.textContent;
		advance(100);
		expect([started, mid, beforeTick, tokensSpan(view.container)?.textContent]).toStrictEqual([
			"52.0K tokens",
			"56.0K tokens",
			"56.0K tokens",
			"30.0K tokens",
		]);
	});

	it("snaps to the raw count every 1000ms under reduced motion", () =>
	{
		stubReducedMotion(true);
		const view = render(<WorkingMarker state={WORKING_7S} sessionKey="s" tokens={1000} tokenFirstAt={at(1)} />);
		view.rerender(<WorkingMarker state={WORKING_7S} sessionKey="s" tokens={9000} tokenFirstAt={at(1)} />);
		const seen = new Set<string | null | undefined>();
		for (let i = 0; i < 9; i++)
		{
			advance(111);
			seen.add(tokensSpan(view.container)?.textContent);
		}
		advance(1);
		expect([[...seen], tokensSpan(view.container)?.textContent]).toStrictEqual([["1.0K tokens"], "9.0K tokens"]);
	});

	it("runs no tick while the line is quiet", () =>
	{
		stubReducedMotion(false);
		render(<WorkingMarker state={WORKING_7S} sessionKey="s" tokens={1000} tokenFirstAt={at(6)} quiet />);
		expect(vi.getTimerCount()).toStrictEqual(0);
	});
});

describe("workingLineUnderCard", () =>
{
	it("draws no line under a live card unless this page watched the turn, which gets the blocked line, or an empty one under a plan card", () =>
	{
		const cases: Parameters<typeof workingLineUnderCard>[0][] = [
			{
				cardShown: false,
				respondingHere: false,
			},
			{
				cardShown: false,
				respondingHere: true,
			},
			{
				cardShown: true,
				respondingHere: false,
			},
			{
				cardShown: true,
				respondingHere: true,
			},
		].map((signals) => (
		{
			...signals,
			planCard: false,
		}));
		cases.push(
			{
				cardShown: true,
				respondingHere: true,
				planCard: true,
			},
			{
				cardShown: true,
				respondingHere: false,
				planCard: true,
			},
		);
		expect(cases.map((signals) => workingLineUnderCard(signals))).toStrictEqual([
			null,
			null,
			"none",
			"blocked",
			"empty",
			"none",
		]);
	});
});
