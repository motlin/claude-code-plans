// @vitest-environment jsdom

import {act, cleanup, renderHook} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {useSleepNotice, type SleepContinue} from "../src/hooks/use-sleep-notice";
import {sleepResumeState, turnProgressMs, type SleepResumeInput} from "../src/lib/sleep-resume";

const SUSPENDED_AT = Date.UTC(2000, 0, 1, 4, 1);
const WAKE_AT = SUSPENDED_AT + 3_600_000;

describe("sleepResumeState (upstream kN)", () =>
{
	const running: SleepResumeInput =
	{
		wakeAt: WAKE_AT,
		dismissed: false,
		running: true,
		progressMs: SUSPENDED_AT,
		nowMs: WAKE_AT + 74_999,
	};

	it.each([
		["running under 75s", running, "expected"],
		[
			"running with no record at all",
			{
				...running,
				progressMs: null,
			},
			"expected",
		],
		[
			"running 75s with no progress",
			{
				...running,
				nowMs: WAKE_AT + 75_000,
			},
			"needed",
		],
		[
			"progress after the wake",
			{
				...running,
				progressMs: WAKE_AT + 1,
			},
			"resumed",
		],
		[
			"progress after the wake, then the turn ended",
			{
				...running,
				running: false,
				progressMs: WAKE_AT + 1,
			},
			"resumed",
		],
		[
			"not running",
			{
				...running,
				running: false,
			},
			"needed",
		],
		[
			"dismissed",
			{
				...running,
				dismissed: true,
			},
			"none",
		],
	])("%s", (_, input, expected) =>
	{
		expect(sleepResumeState(input)).toBe(expected);
	});
});

describe("turnProgressMs", () =>
{
	const at = (ms: number) => new Date(ms).toISOString();
	const reply =
	{
		type: "assistant",
		timestamp: at(WAKE_AT + 1000),
	};
	const toolResult =
	{
		type: "user",
		timestamp: at(WAKE_AT + 2000),
		message:
		{
			content: [
				{
					type: "tool_result",
				},
			],
		},
	};
	const typed =
	{
		type: "user",
		timestamp: at(WAKE_AT + 3000),
		message:
		{
			content: "Test prompt",
		},
	};
	const failure =
	{
		type: "assistant",
		isApiErrorMessage: true,
		timestamp: at(WAKE_AT + 4000),
	};

	it.each([
		[
			"the newest reply, past a prompt and bookkeeping",
			[
				reply,
				typed,
				{
					type: "system",
					timestamp: at(WAKE_AT + 5000),
				},
			],
			WAKE_AT + 1000,
		],
		["the newest tool result", [reply, toolResult], WAKE_AT + 2000],
		["nothing when the turn ended in an API error", [reply, failure], null],
		["nothing in an empty transcript", [], null],
	])("reads %s", (_, records, expected) =>
	{
		expect(turnProgressMs(records)).toBe(expected);
	});
});

describe("useSleepNotice", () =>
{
	beforeEach(() =>
	{
		vi.stubEnv("TZ", "UTC");
		vi.useFakeTimers(
			{
				now: WAKE_AT + 1000,
			},
		);
		localStorage.clear();
	});

	afterEach(() =>
	{
		cleanup();
		vi.useRealTimers();
		vi.unstubAllEnvs();
	});

	const focusComposer = () =>
	{
	};
	const renderNotice = (
		interruption =
		{
			suspendedAt: SUSPENDED_AT,
			wakeAt: WAKE_AT,
		},
		sleepContinue?: SleepContinue,
	) =>
		renderHook(() =>
			useSleepNotice(
				{
					sessionId: "session-test-100",
					interruption,
					running: true,
					records: [],
					focusComposer,
					sleepContinue,
				},
			),
		).result;

	it("gives up on the pick-up 75s after the wake, and stays dismissed for that sleep only", () =>
	{
		const notice = renderNotice();
		const messages = [notice.current?.message];
		act(() =>
		{
			vi.advanceTimersByTime(74_000);
		});
		messages.push(notice.current?.message);
		const detail = notice.current?.detail;
		act(() =>
		{
			notice.current?.actions[0]?.onAction();
		});

		expect(
			{
				messages,
				detail,
				dismissed: notice.current,
				reopened: renderNotice().current,
				nextSleep: renderNotice(
					{
						suspendedAt: SUSPENDED_AT + 1,
						wakeAt: WAKE_AT + 74_000,
					},
				).current?.message,
			},
		).toStrictEqual(
			{
				messages: [
					"Your computer went to sleep while Claude was working. Claude will pick up where it left off.",
					"Your computer went to sleep while Claude was working. Claude couldn’t pick up where it left off.",
				],
				detail: "Claude was working on this when your computer went to sleep at 4:01 AM and hasn’t made progress since it woke up.",
				dismissed: undefined,
				reopened: undefined,
				nextSleep:
					"Your computer went to sleep while Claude was working. Claude will pick up where it left off.",
			},
		);
	});

	describe("Continue", () =>
	{
		const NUDGE = "My computer went to sleep while you were working. Please continue from where you left off.";
		const sent = [
			"interrupt",
			[
				"send",
				NUDGE,
				{
					rejection: "throw",
				},
			],
		];

		it.each<[string, Partial<Pick<SleepContinue, "interrupt" | "send">>, unknown[]]>([
			["interrupts, then sends the nudge", {}, sent],
			[
				"queues the nudge when the agent is not ready",
				{
					send: async () => Promise.resolve("not-ready"),
				},
				[...sent, ["enqueue", NUDGE]],
			],
			[
				"sends nothing when the interrupt fails",
				{
					interrupt: async () => Promise.reject(new Error("Test interrupt failure")),
				},
				["interrupt"],
			],
			[
				"toasts when the send fails",
				{
					send: async () => Promise.reject(new Error("Test send failure")),
				},
				[
					...sent,
					[
						"toast",
						{
							kind: "error",
							message: "Message couldn’t be sent. Try again.",
						},
					],
				],
			],
		])("%s, once clicked", async (_, outcome, expected) =>
		{
			const calls: unknown[] = [];
			const notice = renderNotice(
				undefined,
				{
					interrupt: async () =>
					{
						calls.push("interrupt");
						await outcome.interrupt?.();
					},
					send: async (...sending) =>
					{
						calls.push(["send", ...sending]);
						return outcome.send?.(...sending) ?? "sent";
					},
					enqueue: (prompt) => calls.push(["enqueue", prompt]),
					toast: (options) => calls.push(["toast", options]),
				},
			);
			const actions = () => notice.current?.actions.map(({label, busy}) => [label, busy]);
			const expectedState = actions();
			act(() =>
			{
				vi.advanceTimersByTime(74_000);
			});
			const needed =
			{
				actions: actions(),
				calls: [...calls],
			};
			act(() =>
			{
				notice.current?.actions[0]?.onAction();
			});
			const pending = actions();
			await act(async () => vi.advanceTimersByTimeAsync(0));

			expect(
				{
					expectedState,
					needed,
					pending,
					settled: actions(),
					calls,
				},
			).toStrictEqual(
				{
					expectedState: [["Dismiss", undefined]],
					needed:
					{
						actions: [
							["Continue", false],
							["Dismiss", undefined],
						],
						calls: [],
					},
					pending: [
						["Continuing…", true],
						["Dismiss", undefined],
					],
					settled: [
						["Continue", false],
						["Dismiss", undefined],
					],
					calls: expected,
				},
			);
		});
	});
});
