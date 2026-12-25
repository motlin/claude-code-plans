// @vitest-environment jsdom

import {act, cleanup, renderHook} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {useLiveHerdrPrompt} from "../src/components/use-live-herdr-prompt";
import type {DeliveryResult} from "../src/hooks/use-composer-queue";
import {type ParkedPromptsOptions, resetParkedPrompts, useParkedPrompts} from "../src/hooks/use-parked-prompts";
import {HerdrRequestError} from "../src/lib/api/herdr";
import {clearComposerQueues, dispatchComposerQueue, newQueuedPrompt} from "../src/lib/composer-queue";
import {resetFailedSendCache} from "../src/lib/failed-send-store";
import type {SessionLine} from "../src/lib/transcript";
import type {UsageSummary} from "../src/lib/usage";

const T0 = Date.UTC(2026, 10, 6, 7, 0);
const RESETS_AT = T0 / 1000 + 60;
const DUE = 150_000;
const SESSION = "session-parked";

const NO_LINES: readonly SessionLine[] = [];

function spent(resetsAt = RESETS_AT): UsageSummary
{
	return {
		fiveHour:
		{
			usedPct: 100,
			resetsAt,
		},
		sevenDay: null,
		updatedAt: null,
		scoped: null,
	};
}

const CLEAR: UsageSummary =
{
	fiveHour:
	{
		usedPct: 40,
		resetsAt: RESETS_AT,
	},
	sevenDay: null,
	updatedAt: null,
	scoped: null,
};

beforeEach(() =>
{
	vi.useFakeTimers();
	vi.setSystemTime(T0);
});

afterEach(() =>
{
	cleanup();
	clearComposerQueues();
	resetParkedPrompts();
	localStorage.clear();
	resetFailedSendCache();
	vi.useRealTimers();
});

function setup(overrides: Partial<ParkedPromptsOptions> = {}, results: DeliveryResult[] = [])
{
	// A sent prompt starts a turn, as the live pane's pending send does.
	const deliver = vi.fn<(text: string) => Promise<DeliveryResult>>(async () =>
	{
		const result = results.shift() ?? "sent";
		if (result === "sent")
			rerender(
				{
					busy: true,
				},
			);
		return Promise.resolve(result);
	});
	const initial: ParkedPromptsOptions =
	{
		sessionId: SESSION,
		usage: spent(),
		busy: false,
		blocked: false,
		archived: false,
		interruptedAt: null,
		deliver,
		jitter: () => 0,
		...overrides,
	};
	const hook = renderHook(
		(props: ParkedPromptsOptions) => useParkedPrompts(props),
		{
			initialProps: initial,
		},
	);
	function rerender(next: Partial<ParkedPromptsOptions>)
	{
		Object.assign(initial, next);
		hook.rerender(
			{
				...initial,
			},
		);
	}
	return {
		...hook,
		deliver,
		rerender,
	};
}

async function advanceTo(ms: number)
{
	await act(async () =>
	{
		await vi.advanceTimersByTimeAsync(T0 + ms - Date.now());
	});
}

function texts(
	items: readonly
	{
		text: string;
	}[],
): string[]
{
	return items.map((item) => item.text);
}

describe("useParkedPrompts", () =>
{
	it("parks a send while the limit is spent instead of delivering it", () =>
	{
		const {result, deliver} = setup();
		let parked = false;
		act(() =>
		{
			parked = result.current.park("Alice's follow-up");
		});
		expect(
			{
				parked,
				items: result.current.items.map((item) => (
				{
					text: item.text,
					parked: item.parked,
				})),
				delivered: deliver.mock.calls,
				willAutoSend: result.current.willAutoSend,
				windowResetsAt: result.current.windowResetsAt,
			},
		).toStrictEqual(
			{
				parked: true,
				items: [
					{
						text: "Alice's follow-up",
						parked:
						{
							parkedAtMs: T0,
							parkedForResetsAt: RESETS_AT,
						},
					},
				],
				delivered: [],
				willAutoSend: true,
				windowResetsAt: RESETS_AT,
			},
		);
	});

	it("parks behind held messages even once the limit clears, and sends normally without holds", () =>
	{
		const {result, rerender} = setup(
			{
				usage: CLEAR,
			},
		);
		const clearDecision = result.current.decision();
		const clearSend = result.current.park("not held");
		rerender(
			{
				usage: spent(),
			},
		);
		const spentDecision = result.current.decision();
		act(() =>
		{
			result.current.park("Alice's follow-up");
		});
		rerender(
			{
				usage: CLEAR,
			},
		);
		const heldDecision = result.current.decision();
		rerender(
			{
				archived: true,
			},
		);
		const archivedDecision = result.current.decision();
		rerender(
			{
				archived: false,
			},
		);
		let second = false;
		act(() =>
		{
			second = result.current.park("Bob's follow-up");
		});
		expect(
			{
				decisions: [clearDecision, spentDecision, heldDecision, archivedDecision],
				clearSend,
				second,
				items: texts(result.current.items),
			},
		).toStrictEqual(
			{
				decisions: [false, "verdict", "holds", "suspended"],
				clearSend: false,
				second: true,
				items: ["Alice's follow-up", "Bob's follow-up"],
			},
		);
	});

	it("auto-sends at the reset plus the 90 s floor and the jitter, not a moment before", async () =>
	{
		const {result, deliver} = setup();
		act(() =>
		{
			result.current.park("Alice's follow-up");
		});
		await advanceTo(DUE - 1);
		const before = deliver.mock.calls.length;
		await advanceTo(DUE);
		expect(
			{
				before,
				after: deliver.mock.calls,
				items: result.current.items,
				flushing: result.current.flushing,
			},
		).toStrictEqual(
			{
				before: 0,
				after: [["Alice's follow-up"]],
				items: [],
				flushing: false,
			},
		);
	});

	it("never auto-sends past the 30 min late window", async () =>
	{
		const {result, deliver, rerender} = setup();
		act(() =>
		{
			result.current.park("Alice's follow-up");
		});
		rerender(
			{
				busy: true,
			},
		);
		await advanceTo(DUE + 1_800_001);
		rerender(
			{
				busy: false,
			},
		);
		await advanceTo(DUE + 1_900_000);
		expect(
			{
				delivered: deliver.mock.calls,
				willAutoSend: result.current.willAutoSend,
			},
		).toStrictEqual(
			{
				delivered: [],
				willAutoSend: false,
			},
		);
	});

	it("retries a not-ready machine run 45 s later, at most three runs per window", async () =>
	{
		const {result, deliver} = setup({}, ["not-ready", "not-ready", "not-ready"]);
		act(() =>
		{
			result.current.park("Alice's follow-up");
		});
		await advanceTo(DUE);
		await advanceTo(DUE + 44_999);
		const afterFirst = deliver.mock.calls.length;
		await advanceTo(DUE + 45_000);
		await advanceTo(DUE + 90_000);
		await advanceTo(DUE + 200_000);
		expect(
			{
				afterFirst,
				runs: deliver.mock.calls.length,
				items: texts(result.current.items),
				willAutoSend: result.current.willAutoSend,
			},
		).toStrictEqual(
			{
				afterFirst: 1,
				runs: 3,
				items: ["Alice's follow-up"],
				willAutoSend: false,
			},
		);
	});

	it.each<DeliveryResult>(["held", "not-delivered", "refilled"])(
		"gives up a message whose machine send ends %s, and forfeits the window for the rest, as upstream's ej does",
		async (ending) =>
		{
			const {result, deliver} = setup({}, [ending]);
			act(() =>
			{
				result.current.park("Alice's follow-up");
				result.current.park("Bob's follow-up");
			});
			await advanceTo(DUE + 200_000);
			expect(
				{
					delivered: deliver.mock.calls,
					items: texts(result.current.items),
					willAutoSend: result.current.willAutoSend,
				},
			).toStrictEqual(
				{
					delivered: [["Alice's follow-up"]],
					items: ["Bob's follow-up"],
					willAutoSend: false,
				},
			);
		},
	);

	it.each([
		{
			code: "session-not-found",
			phase: "held",
			failed: [],
			posts: 2,
		},
		{
			code: "agent_prompt_stalled",
			phase: "idle",
			failed: ["Alice's follow-up"],
			posts: 1,
		},
	])("leaves a message herdr refuses with $code to the live prompt alone", async ({code, phase, failed, posts}) =>
	{
		const postPrompt = vi
			.fn<(sessionId: string, prompt: string) => Promise<void>>()
			.mockRejectedValueOnce(new HerdrRequestError("refused", 502, code))
			.mockResolvedValue(undefined);
		const {result, rerender} = renderHook(
			({hasLivePane}: {hasLivePane: boolean}) =>
			{
				const live = useLiveHerdrPrompt(SESSION, 0, NO_LINES, postPrompt, undefined, hasLivePane);
				const parked = useParkedPrompts(
					{
						sessionId: SESSION,
						usage: spent(),
						busy: live.state.isPending,
						blocked: false,
						archived: false,
						interruptedAt: null,
						deliver: live.send,
						jitter: () => 0,
					},
				);
				return {
					live,
					parked,
				};
			},
			{
				initialProps:
				{
					hasLivePane: false,
				},
			},
		);
		act(() =>
		{
			result.current.parked.park("Alice's follow-up");
		});
		await advanceTo(DUE);
		const refused =
		{
			parked: texts(result.current.parked.items),
			phase: result.current.live.state.phase,
			failed: result.current.live.failedSends.map(({prompt}) => prompt),
		};
		rerender(
			{
				hasLivePane: true,
			},
		);
		await advanceTo(DUE + 200_000);
		expect(
			{
				refused,
				posts: postPrompt.mock.calls.map(([, prompt]) => prompt),
			},
		).toStrictEqual(
			{
				refused:
				{
					parked: [],
					phase,
					failed,
				},
				posts: Array.from(
					{
						length: posts,
					},
					() => "Alice's follow-up",
				),
			},
		);
	});

	it.each(["while the send is in flight", "while the sent turn runs"])(
		"ends a session's flush when the page leaves it %s, sending nothing of the next session's early",
		async (moment) =>
		{
			const delivered: string[] = [];
			let settleFirst = () =>
			{
			};
			const deliverAlice = async (text: string): Promise<DeliveryResult> =>
			{
				delivered.push(`alice: ${text}`);
				if (delivered.length > 1) return "sent";
				return new Promise((resolve) =>
				{
					settleFirst = () =>
					{
						resolve("sent");
					};
				});
			};
			const deliverBob = async (text: string): Promise<DeliveryResult> =>
			{
				delivered.push(`bob: ${text}`);
				return Promise.resolve("sent");
			};
			const {result, rerender} = setup(
				{
					deliver: deliverAlice,
				},
			);
			act(() =>
			{
				result.current.park("first");
				result.current.park("second");
			});
			dispatchComposerQueue(
				"session-bob",
				{
					type: "enqueue",
					item:
					{
						...newQueuedPrompt("third"),
						parked:
						{
							parkedAtMs: T0,
							parkedForResetsAt: RESETS_AT,
						},
					},
				},
			);
			rerender(
				{
					usage: CLEAR,
				},
			);
			await act(async () =>
			{
				result.current.sendAnyway();
				await Promise.resolve();
			});
			const settle = async () =>
				act(async () =>
				{
					settleFirst();
					await Promise.resolve();
				});
			const openBob = () =>
			{
				rerender(
					{
						sessionId: "session-bob",
						deliver: deliverBob,
						busy: false,
					},
				);
			};
			if (moment === "while the sent turn runs")
			{
				rerender(
					{
						busy: true,
					},
				);
				await settle();
				openBob();
			}
			else
			{
				openBob();
				await settle();
			}
			await advanceTo(1000);
			const onArrival =
			{
				delivered: [...delivered],
				items: texts(result.current.items),
				flushing: result.current.flushing,
			};
			rerender(
				{
					usage: spent(),
				},
			);
			await advanceTo(DUE - 1);
			const beforeReset = [...delivered];
			await advanceTo(DUE);
			const atReset = [...delivered];
			rerender(
				{
					sessionId: SESSION,
					deliver: deliverAlice,
				},
			);
			await advanceTo(DUE + 12_000);
			expect(
				{
					onArrival,
					beforeReset,
					atReset,
					backOnAlice: delivered,
				},
			).toStrictEqual(
				{
					onArrival:
					{
						delivered: ["alice: first"],
						items: ["third"],
						flushing: false,
					},
					beforeReset: ["alice: first"],
					atReset: ["alice: first", "bob: third"],
					backOnAlice: ["alice: first", "bob: third", "alice: second"],
				},
			);
		},
	);

	it("sends at once on Send anyway, one held message per idle", async () =>
	{
		const {result, deliver, rerender} = setup();
		act(() =>
		{
			result.current.park(
				"Alice's follow-up",
				{
					panesInView: [
						{
							kind: "plan",
						},
					],
				},
			);
			result.current.park("Bob's follow-up");
		});
		rerender(
			{
				usage: CLEAR,
			},
		);
		await act(async () =>
		{
			result.current.sendAnyway();
			await Promise.resolve();
		});
		const whileBusy = deliver.mock.calls.length;
		rerender(
			{
				busy: false,
			},
		);
		await act(async () =>
		{
			await Promise.resolve();
		});
		expect(
			{
				whileBusy,
				delivered: deliver.mock.calls,
				items: result.current.items,
			},
		).toStrictEqual(
			{
				whileBusy: 1,
				delivered: [
					[
						"Alice's follow-up",
						{
							panesInView: [
								{
									kind: "plan",
								},
							],
						},
					],
					["Bob's follow-up"],
				],
				items: [],
			},
		);
	});

	it("stops the flush when the limit is spent again after the first send", async () =>
	{
		const {result, deliver, rerender} = setup();
		act(() =>
		{
			result.current.park("Alice's follow-up");
			result.current.park("Bob's follow-up");
		});
		await act(async () =>
		{
			result.current.sendAnyway();
			await Promise.resolve();
		});
		rerender(
			{
				busy: true,
				usage: spent(RESETS_AT + 5 * 3600),
			},
		);
		rerender(
			{
				busy: false,
			},
		);
		await act(async () =>
		{
			await Promise.resolve();
		});
		expect(
			{
				delivered: deliver.mock.calls,
				items: texts(result.current.items),
				flushing: result.current.flushing,
			},
		).toStrictEqual(
			{
				delivered: [["Alice's follow-up"]],
				items: ["Bob's follow-up"],
				flushing: false,
			},
		);
	});

	it("forfeits the window when the user stops the auto-sent turn", async () =>
	{
		const {result, deliver, rerender} = setup();
		act(() =>
		{
			result.current.park("Alice's follow-up");
			result.current.park("Bob's follow-up");
		});
		await advanceTo(DUE);
		rerender(
			{
				busy: true,
			},
		);
		rerender(
			{
				interruptedAt: Date.now(),
			},
		);
		rerender(
			{
				busy: false,
			},
		);
		await advanceTo(DUE + 200_000);
		expect(
			{
				delivered: deliver.mock.calls,
				items: texts(result.current.items),
				willAutoSend: result.current.willAutoSend,
			},
		).toStrictEqual(
			{
				delivered: [["Alice's follow-up"]],
				items: ["Bob's follow-up"],
				willAutoSend: false,
			},
		);
	});

	it("keeps the window on a Stop before the promised time with no run yet", () =>
	{
		const {result, rerender} = setup();
		act(() =>
		{
			result.current.park("Alice's follow-up");
		});
		rerender(
			{
				interruptedAt: Date.now(),
			},
		);
		expect(result.current.willAutoSend).toBe(true);
	});

	it("counts a Stop once, so coming back to its session keeps auto-send until a new Stop", async () =>
	{
		const {result, deliver, rerender} = setup();
		act(() =>
		{
			result.current.park("Alice's follow-up");
			result.current.park("Bob's follow-up");
		});
		rerender(
			{
				interruptedAt: T0,
			},
		);
		rerender(
			{
				sessionId: "session-other",
				interruptedAt: null,
			},
		);
		await advanceTo(DUE);
		rerender(
			{
				sessionId: SESSION,
				interruptedAt: T0,
			},
		);
		await advanceTo(DUE + 1000);
		const back =
		{
			delivered: [...deliver.mock.calls],
			items: texts(result.current.items),
			flushing: result.current.flushing,
		};
		rerender(
			{
				interruptedAt: Date.now(),
			},
		);
		rerender(
			{
				busy: false,
			},
		);
		await advanceTo(DUE + 200_000);
		expect(
			{
				back,
				afterNewStop:
				{
					delivered: deliver.mock.calls,
					items: texts(result.current.items),
					flushing: result.current.flushing,
					willAutoSend: result.current.willAutoSend,
				},
			},
		).toStrictEqual(
			{
				back:
				{
					delivered: [["Alice's follow-up"]],
					items: ["Bob's follow-up"],
					flushing: true,
				},
				afterNewStop:
				{
					delivered: [["Alice's follow-up"]],
					items: ["Bob's follow-up"],
					flushing: false,
					willAutoSend: false,
				},
			},
		);
	});

	it("never fires for an archived session", async () =>
	{
		dispatchComposerQueue(
			SESSION,
			{
				type: "enqueue",
				item:
				{
					...newQueuedPrompt("Alice's follow-up"),
					parked:
					{
						parkedAtMs: T0,
						parkedForResetsAt: RESETS_AT,
					},
				},
			},
		);
		const {result, deliver} = setup(
			{
				archived: true,
			},
		);
		await advanceTo(DUE + 60_000);
		expect(
			{
				delivered: deliver.mock.calls,
				willAutoSend: result.current.willAutoSend,
				parksWhileArchived: result.current.park("Bob's follow-up"),
			},
		).toStrictEqual(
			{
				delivered: [],
				willAutoSend: false,
				parksWhileArchived: true,
			},
		);
	});

	it("spaces fires across sessions by 12 s", async () =>
	{
		const first = setup();
		const second = setup(
			{
				sessionId: "session-other",
			},
		);
		act(() =>
		{
			first.result.current.park("Alice's follow-up");
			second.result.current.park("Bob's follow-up");
		});
		await advanceTo(DUE);
		const atDue = first.deliver.mock.calls.length + second.deliver.mock.calls.length;
		await advanceTo(DUE + 11_999);
		const beforeSlot = first.deliver.mock.calls.length + second.deliver.mock.calls.length;
		await advanceTo(DUE + 12_000);
		expect(
			{
				atDue,
				beforeSlot,
				afterSlot: first.deliver.mock.calls.length + second.deliver.mock.calls.length,
			},
		).toStrictEqual(
			{
				atDue: 1,
				beforeSlot: 1,
				afterSlot: 2,
			},
		);
	});
});
