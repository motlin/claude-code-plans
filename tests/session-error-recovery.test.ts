import {describe, expect, it, vi} from "vite-plus/test";
import
{
	errorRecoveryAvailability,
	errorRecoveryHandlers,
	errorRetryRefusalMessage,
	sendCompact,
	switchModelForRetry,
	lastEntryIsError,
	type ErrorRecoveryGate,
} from "../src/lib/session-error-recovery";
import {processTranscript} from "../src/lib/transcript";
import type {ToastOptions} from "../src/components/toast-context";
import type {DeliveryResult} from "../src/hooks/use-composer-queue";
import type {ParkDecision} from "../src/lib/parked-prompts";

const OPEN: ErrorRecoveryGate =
{
	hasLivePane: true,
	writesEnabled: true,
	paneStatus: "idle",
	pendingCard: false,
	isPending: false,
	isLastEntry: true,
};

const ERROR_RECORD =
{
	type: "assistant",
	uuid: "a1",
	timestamp: "2026-09-22T01:08:50.253Z",
	message:
	{
		id: "m1",
		model: "<synthetic>",
		role: "assistant",
		stop_reason: "stop_sequence",
		type: "message",
		content: [
			{
				type: "text",
				text: "API Error: 529 Overloaded.",
			},
		],
	},
	isApiErrorMessage: true,
	apiErrorStatus: 529,
};

function prompt(uuid: string, text: string, extra: Record<string, unknown> = {}): Record<string, unknown>
{
	return {
		type: "user",
		uuid,
		timestamp: "2026-09-22T01:08:40.000Z",
		message:
		{
			role: "user",
			content: text,
		},
		...extra,
	};
}

describe("errorRecoveryAvailability", () =>
{
	it("is retryable and idle with a live writable idle pane, no pending card or send, on the last entry", () =>
	{
		expect(errorRecoveryAvailability(OPEN)).toStrictEqual(
			{
				retryable: true,
				idle: true,
			},
		);
	});

	it.each<[string, Partial<ErrorRecoveryGate>]>([
		[
			"no live pane",
			{
				hasLivePane: false,
			},
		],
		[
			"terminal writes off",
			{
				writesEnabled: false,
			},
		],
		[
			"pane working",
			{
				paneStatus: "working",
			},
		],
		[
			"pending question, permission or plan card",
			{
				pendingCard: true,
			},
		],
		[
			"a send in flight",
			{
				isPending: true,
			},
		],
		[
			"not the last entry",
			{
				isLastEntry: false,
			},
		],
	])("offers nothing with %s", (_name, override) =>
	{
		expect(
			errorRecoveryAvailability(
				{
					...OPEN,
					...override,
				},
			),
		).toStrictEqual(
			{
				retryable: false,
				idle: false,
			},
		);
	});
});

describe("errorRecoveryHandlers", () =>
{
	it("returns no recovery when the session is neither retryable nor idle", () =>
	{
		const send = vi.fn<(text: string) => Promise<DeliveryResult>>(async () => Promise.resolve("sent"));
		expect(
			errorRecoveryHandlers(
				{
					retryable: false,
					idle: false,
				},
				send,
				vi.fn<(text: string) => void>(),
			),
		).toBe(undefined);
	});

	it("types exactly Try again and /compact into the pane", async () =>
	{
		const send = vi.fn<(text: string) => Promise<DeliveryResult>>(async () => Promise.resolve("sent"));
		const enqueue = vi.fn<(text: string) => void>();
		const recovery = errorRecoveryHandlers(
			{
				retryable: true,
				idle: true,
			},
			send,
			enqueue,
		);
		recovery?.onRetry?.();
		recovery?.onCompact?.();
		await Promise.resolve();
		expect(
			{
				sent: send.mock.calls,
				queued: enqueue.mock.calls,
			},
		).toStrictEqual(
			{
				sent: [["Try again"], ["/compact"]],
				queued: [],
			},
		);
	});

	it("queues the prompt when the pane's agent is not ready, like the composer's send", async () =>
	{
		const send = vi.fn<(text: string) => Promise<DeliveryResult>>(async () => Promise.resolve("not-ready"));
		const enqueue = vi.fn<(text: string) => void>();
		errorRecoveryHandlers(
			{
				retryable: true,
				idle: true,
			},
			send,
			enqueue,
		)?.onRetry?.();
		await vi.waitFor(() =>
		{
			expect(enqueue.mock.calls).toStrictEqual([["Try again"]]);
		});
	});
});

describe("errorRetryRefusalMessage", () =>
{
	it("words each refusal verdict as upstream, with a spaced em dash", () =>
	{
		expect(
			{
				suspended: errorRetryRefusalMessage("suspended"),
				holds: errorRetryRefusalMessage("holds"),
				flush: errorRetryRefusalMessage("flush"),
				verdict: errorRetryRefusalMessage("verdict"),
			},
		).toStrictEqual(
			{
				suspended: "Your messages are held while this session is archived — unarchive it to send them.",
				holds: "Your messages are still held — use Send anyway first.",
				flush: "Your messages are still held — use Send anyway first.",
				verdict: "Your usage limit is still exceeded — try again once it resets.",
			},
		);
	});
});

describe("errorRecoveryHandlers refusal", () =>
{
	function setup(verdict: ParkDecision)
	{
		const send = vi.fn<(text: string) => Promise<DeliveryResult>>(async () => Promise.resolve("sent"));
		const toast = vi.fn<(options: ToastOptions) => void>();
		const switchTo = vi.fn<(model: string) => Promise<boolean>>(async () => Promise.resolve(true));
		const recovery = errorRecoveryHandlers(
			{
				retryable: true,
				idle: true,
			},
			send,
			vi.fn<(text: string) => void>(),
			{
				current: "claude-opus-5-5",
				switchTo,
			},
			undefined,
			undefined,
			{
				verdict: () => verdict,
				toast,
			},
		);
		return {
			recovery,
			send,
			toast,
			switchTo,
		};
	}

	it("refuses Try again with upstream's 8 s error toast while the usage limit is still exceeded, sending nothing", async () =>
	{
		const {recovery, send, toast} = setup("verdict");
		const retried = recovery?.onRetry?.();
		await Promise.resolve();
		expect(
			{
				retried,
				sent: send.mock.calls,
				toasts: toast.mock.calls,
			},
		).toStrictEqual(
			{
				retried: false,
				sent: [],
				toasts: [
					[
						{
							kind: "error",
							message: "Your usage limit is still exceeded — try again once it resets.",
							durationMs: 8000,
						},
					],
				],
			},
		);
	});

	it("types Try again and reports the retry when nothing refuses", async () =>
	{
		const {recovery, send, toast} = setup(false);
		const retried = recovery?.onRetry?.();
		await Promise.resolve();
		expect(
			{
				retried,
				sent: send.mock.calls,
				toasts: toast.mock.calls,
			},
		).toStrictEqual(
			{
				retried: true,
				sent: [["Try again"]],
				toasts: [],
			},
		);
	});

	it("switches the model, then toasts the held refusal instead of typing, still latching like upstream's Hw", async () =>
	{
		const {recovery, send, toast, switchTo} = setup("holds");
		const latched = await recovery?.onRetryWithModel?.("claude-sonnet-4-5");
		expect(
			{
				latched,
				switched: switchTo.mock.calls,
				sent: send.mock.calls,
				toasts: toast.mock.calls,
			},
		).toStrictEqual(
			{
				latched: true,
				switched: [["claude-sonnet-4-5"]],
				sent: [],
				toasts: [
					[
						{
							kind: "error",
							message: "Your messages are still held — use Send anyway first.",
							durationMs: 8000,
						},
					],
				],
			},
		);
	});
});

describe("errorRecoveryHandlers rewind", () =>
{
	const send = async (): Promise<"sent"> => Promise.resolve("sent");

	it("hands the card the rewind picker opener on a retryable session", () =>
	{
		const openRewindPicker = vi.fn<() => void>();
		errorRecoveryHandlers(
			{
				retryable: true,
				idle: true,
			},
			send,
			vi.fn<(text: string) => void>(),
			undefined,
			openRewindPicker,
		)?.onRewind?.();
		expect(openRewindPicker.mock.calls).toStrictEqual([[]]);
	});

	it("offers no rewind when the session is not retryable, or without an opener", () =>
	{
		const openRewindPicker = vi.fn<() => void>();
		expect(
			{
				closed: errorRecoveryHandlers(
					{
						retryable: false,
						idle: false,
					},
					send,
					vi.fn<(text: string) => void>(),
					undefined,
					openRewindPicker,
				),
				noOpener: errorRecoveryHandlers(
					{
						retryable: true,
						idle: true,
					},
					send,
					vi.fn<(text: string) => void>(),
				)?.onRewind,
			},
		).toStrictEqual(
			{
				closed: undefined,
				noOpener: undefined,
			},
		);
	});
});

describe("sendCompact and the error card's toasted sends", () =>
{
	type CompactSend = (
		text: string,
		options:
		{
			rejection: "throw";
		},
	) => Promise<DeliveryResult>;
	const deps = (send: CompactSend, isBusy = false, signal?: AbortSignal) =>
	{
		const enqueue = vi.fn<(text: string) => void>();
		const toast = vi.fn<(options: ToastOptions) => void>();
		return {
			send: vi.fn<CompactSend>(send),
			enqueue,
			toast,
			isBusy: () => isBusy,
			...(signal !== undefined &&
			{
				signal,
			}),
		};
	};
	const THROW =
	{
		rejection: "throw",
	} as const;

	it("types /compact with throw-on-rejection, queueing it when the agent is not ready", async () =>
	{
		const sent = deps(async () => Promise.resolve("sent"));
		const notReady = deps(async () => Promise.resolve("not-ready"));
		const held = deps(async () => Promise.resolve("held"));
		await sendCompact(sent);
		await sendCompact(notReady);
		await sendCompact(held);
		expect(
			{
				sent: sent.send.mock.calls,
				notReady: notReady.send.mock.calls,
				enqueued: [...sent.enqueue.mock.calls, ...notReady.enqueue.mock.calls, ...held.enqueue.mock.calls],
				toasts: [...sent.toast.mock.calls, ...notReady.toast.mock.calls, ...held.toast.mock.calls],
			},
		).toStrictEqual(
			{
				sent: [["/compact", THROW]],
				notReady: [["/compact", THROW]],
				enqueued: [["/compact"]],
				toasts: [],
			},
		);
	});

	it("toasts upstream's failure with Try again, scoped to the signal, when the send throws", async () =>
	{
		const signal = new AbortController().signal;
		const failing = deps(async () => Promise.reject(new Error("boom")), false, signal);
		await sendCompact(failing);
		expect(failing.toast.mock.calls).toStrictEqual([
			[
				{
					kind: "error",
					message: "Couldn’t start compacting.",
					action:
					{
						label: "Try again",
						onAction: expect.any(Function),
					},
					signal,
				},
			],
		]);
	});

	it("re-sends on Try again while idle, and stays silent while a send is pending", async () =>
	{
		const idle = deps(async () => Promise.reject(new Error("boom")));
		const busy = deps(async () => Promise.reject(new Error("boom")), true);
		await sendCompact(idle);
		await sendCompact(busy);
		idle.toast.mock.calls[0]?.[0].action?.onAction();
		busy.toast.mock.calls[0]?.[0].action?.onAction();
		await vi.waitFor(() =>
		{
			expect(idle.toast.mock.calls.length).toBe(2);
		});
		expect(
			{
				idleSends: idle.send.mock.calls,
				busySends: busy.send.mock.calls,
				busyToasts: busy.toast.mock.calls.length,
			},
		).toStrictEqual(
			{
				idleSends: [
					["/compact", THROW],
					["/compact", THROW],
				],
				busySends: [["/compact", THROW]],
				busyToasts: 1,
			},
		);
	});

	it("is what the error card's Compact session runs", async () =>
	{
		const compact = deps(async () => Promise.reject(new Error("boom")));
		errorRecoveryHandlers(
			{
				retryable: true,
				idle: true,
			},
			vi.fn<(text: string) => Promise<DeliveryResult>>(),
			vi.fn<(text: string) => void>(),
			undefined,
			undefined,
			compact,
		)?.onCompact?.();
		await vi.waitFor(() =>
		{
			expect(compact.toast.mock.calls.map(([options]) => options.message)).toStrictEqual([
				"Couldn’t start compacting.",
			]);
		});
	});

	const recoveryWith = (compact: ReturnType<typeof deps>) =>
		errorRecoveryHandlers(
			{
				retryable: true,
				idle: true,
			},
			vi.fn<(text: string) => Promise<DeliveryResult>>(),
			vi.fn<(text: string) => void>(),
			{
				current: "claude-opus-5-5",
				switchTo: async () => Promise.resolve(true),
			},
			undefined,
			compact,
		);

	it.each<[string, (recovery: ReturnType<typeof recoveryWith>) => unknown]>([
		["Try again", (recovery) => recovery?.onRetry?.()],
		["Switch model and retry", async (recovery) => recovery?.onRetryWithModel?.("claude-sonnet-4-5")],
	])("toasts upstream's send failure for %s, and re-sends on its action only while idle", async (_name, click) =>
	{
		const signal = new AbortController().signal;
		const reject = async (): Promise<DeliveryResult> => Promise.reject(new Error("boom"));
		const idle = deps(reject, false, signal);
		const busy = deps(reject, true, signal);
		const latched = [await click(recoveryWith(idle)), await click(recoveryWith(busy))];
		const failureToast = [
			{
				kind: "error",
				message: "Message couldn’t be sent. Try again.",
				action:
				{
					label: "Try again",
					onAction: expect.any(Function),
				},
				signal,
			},
		];
		await vi.waitFor(() =>
		{
			expect([idle.toast.mock.calls, busy.toast.mock.calls]).toStrictEqual([[failureToast], [failureToast]]);
		});
		idle.toast.mock.calls[0]?.[0].action?.onAction();
		busy.toast.mock.calls[0]?.[0].action?.onAction();
		await vi.waitFor(() =>
		{
			expect(idle.toast.mock.calls).toStrictEqual([failureToast, failureToast]);
		});
		expect(
			{
				latched,
				idleSends: idle.send.mock.calls,
				busySends: busy.send.mock.calls,
				busyToasts: busy.toast.mock.calls,
			},
		).toStrictEqual(
			{
				latched: [true, true],
				idleSends: [
					["Try again", THROW],
					["Try again", THROW],
				],
				busySends: [["Try again", THROW]],
				busyToasts: [failureToast],
			},
		);
	});

	it("queues a not-ready Try again and stays silent for a held one", async () =>
	{
		const notReady = deps(async () => Promise.resolve("not-ready"));
		const held = deps(async () => Promise.resolve("held"));
		await recoveryWith(notReady)?.onRetryWithModel?.("claude-sonnet-4-5");
		await recoveryWith(held)?.onRetryWithModel?.("claude-sonnet-4-5");
		expect(
			{
				sent: [...notReady.send.mock.calls, ...held.send.mock.calls],
				enqueued: [notReady.enqueue.mock.calls, held.enqueue.mock.calls],
				toasts: [...notReady.toast.mock.calls, ...held.toast.mock.calls],
			},
		).toStrictEqual(
			{
				sent: [
					["Try again", THROW],
					["Try again", THROW],
				],
				enqueued: [[["Try again"]], []],
				toasts: [],
			},
		);
	});
});

describe("lastEntryIsError", () =>
{
	it("is true when the API error is the transcript's last entry, past trailing system records", () =>
	{
		const {lines} = processTranscript([
			prompt("u1", "hello"),
			ERROR_RECORD,
			{
				type: "system",
				subtype: "turn_duration",
				uuid: "s1",
				timestamp: "2026-09-22T01:08:51.000Z",
				durationMs: 5,
			},
		]);
		expect(lastEntryIsError(lines)).toBe(true);
	});

	it("skips meta user lines after the error", () =>
	{
		const {lines} = processTranscript([
			prompt("u1", "hello"),
			ERROR_RECORD,
			prompt(
				"u2",
				"<local-command-caveat>x</local-command-caveat>",
				{
					isMeta: true,
				},
			),
		]);
		expect(lastEntryIsError(lines)).toBe(true);
	});

	it("is false once a later prompt follows the error", () =>
	{
		const {lines} = processTranscript([prompt("u1", "hello"), ERROR_RECORD, prompt("u2", "Try again")]);
		expect(lastEntryIsError(lines)).toBe(false);
	});

	it("is false without an error", () =>
	{
		const {lines} = processTranscript([prompt("u1", "hello")]);
		expect(lastEntryIsError(lines)).toBe(false);
	});
});

describe("switchModelForRetry", () =>
{
	it("applies the model as a live option and reports success", async () =>
	{
		const sent: unknown[] = [];
		const toast = vi.fn<(options: unknown) => void>();
		const ok = await switchModelForRetry(
			"s1",
			"sonnet",
			{
				send: async (sessionId, change) =>
				{
					sent.push([sessionId, change]);
					return Promise.resolve();
				},
				toast,
			},
		);
		expect(
			{
				ok,
				sent,
				toasts: toast.mock.calls,
			},
		).toStrictEqual(
			{
				ok: true,
				sent: [
					[
						"s1",
						{
							kind: "model",
							model: "sonnet",
						},
					],
				],
				toasts: [],
			},
		);
	});

	it("toasts the chin's model failure copy and reports failure when the live option is rejected", async () =>
	{
		const toast = vi.fn<(options: unknown) => void>();
		const ok = await switchModelForRetry(
			"s1",
			"sonnet",
			{
				send: async () => Promise.reject(new Error("pane gone")),
				toast,
			},
		);
		expect(
			{
				ok,
				toasts: toast.mock.calls,
			},
		).toStrictEqual(
			{
				ok: false,
				toasts: [
					[
						{
							kind: "error",
							message: "Model change couldn’t be applied. You can try again.",
							description: "pane gone",
						},
					],
				],
			},
		);
	});
});
