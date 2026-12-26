// @vitest-environment jsdom

import {act, renderHook} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {useLiveHerdrPrompt} from "../src/components/use-live-herdr-prompt";
import {readFailedSends, resetFailedSendCache} from "../src/lib/failed-send-store";
import {HerdrRequestError} from "../src/lib/api/herdr";
import type {DeliveryOptions} from "../src/lib/composer-queue";
import
{
	attachContext,
	composePrompt,
	getContextChips,
	recordSentAttachments,
	refillRejectedSend,
	registerComposer,
	removeContextChip,
	takeContextChips,
	type RejectedRefill,
} from "../src/lib/context-attach";
import {type SessionLine, processTranscript} from "../src/lib/transcript";

const durableGate = vi.hoisted(() => (
{
	override: undefined as boolean | undefined,
}));

vi.mock("../src/lib/durable-sends", async (importActual) =>
{
	const actual = await importActual<typeof import("../src/lib/durable-sends")>();
	return {
		get DURABLE_SENDS()
		{
			return durableGate.override ?? actual.DURABLE_SENDS;
		},
	};
});

afterEach(() =>
{
	durableGate.override = undefined;
});

/** The send-rejected card + refill path, upstream's behaviour with the durable-send gate off. */
const withoutDurableSends = () =>
{
	beforeEach(() =>
	{
		durableGate.override = false;
	});
};

const PENDING =
{
	phase: "sent",
	isPending: true,
	prompt: "Fix Alice's test",
	rejection: null,
};
const CLEARED =
{
	phase: "idle",
	isPending: false,
	prompt: "",
	rejection: null,
};

const assistantRecord = (text: string) => (
{
	type: "assistant",
	uuid: "a-1",
	timestamp: "1999-12-31T00:00:05Z",
	sessionId: "s-1",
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

const userRecord = (text: string) => (
{
	type: "user",
	uuid: "u-1",
	timestamp: "1999-12-31T00:00:06Z",
	sessionId: "s-1",
	message:
	{
		role: "user",
		content: text,
	},
});

const enqueueRecord = (content: string) => (
{
	type: "queue-operation",
	operation: "enqueue",
	timestamp: "1999-12-31T00:00:07Z",
	sessionId: "s-1",
	content,
});

const absorbedRecords = (prompt: string) => [
	{
		type: "queue-operation",
		operation: "remove",
		timestamp: "1999-12-31T00:00:08Z",
		sessionId: "s-1",
		content: prompt,
		reason: "absorbed_mid_turn",
		commandUuid: "cmd-1",
		deliveryId: "d-1",
	},
	{
		type: "attachment",
		uuid: "att-q",
		timestamp: "1999-12-31T00:00:09Z",
		sessionId: "s-1",
		attachment:
		{
			type: "queued_command",
			commandMode: "prompt",
			prompt,
			source_uuid: "cmd-1",
			origin:
			{
				kind: "human",
			},
			timestamp: "1999-12-31T00:00:01Z",
		},
	},
];

/** Lines a transcript window starting at record `startIndex` produces. */
const linesOf = (records: unknown[], startIndex: number) => processTranscript(records, startIndex).lines;

async function sentAt(recordCount: number, prompt = "Fix Alice's test", lines: SessionLine[] = [])
{
	const postPrompt = vi.fn<(sessionId: string, prompt: string) => Promise<void>>().mockResolvedValue(undefined);
	const hook = renderHook(
		({count, current}) => useLiveHerdrPrompt("session-alice", count, current, postPrompt),
		{
			initialProps:
			{
				count: recordCount,
				current: lines,
			},
		},
	);
	await act(async () =>
	{
		await hook.result.current.send(prompt);
	});
	return hook;
}

describe("useLiveHerdrPrompt clears only on its own echo", () =>
{
	it("keeps the prompt when an unrelated assistant record lands", async () =>
	{
		const {result, rerender} = await sentAt(100);

		rerender(
			{
				count: 101,
				current: linesOf([assistantRecord("Still working")], 100),
			},
		);

		expect(result.current.state).toStrictEqual(PENDING);
	});

	it("clears when a queued-prompt line with the same text appears", async () =>
	{
		const {result, rerender} = await sentAt(100);

		rerender(
			{
				count: 101,
				current: linesOf([enqueueRecord("  Fix Alice's test\n")], 100),
			},
		);

		expect(result.current.state).toStrictEqual(CLEARED);
	});

	it("clears when a user record with the same text appears", async () =>
	{
		const {result, rerender} = await sentAt(100);

		rerender(
			{
				count: 102,
				current: linesOf([assistantRecord("Done"), userRecord("Fix Alice's test")], 100),
			},
		);

		expect(result.current.state).toStrictEqual(CLEARED);
	});

	it("clears each of two prompts in a row the CLI answers as unknown commands", async () =>
	{
		const {result, rerender} = await sentAt(100, "/statuss now");
		const notice = (uuid: string, content: string) => (
		{
			type: "system",
			subtype: "informational",
			level: "warning",
			uuid,
			timestamp: "1999-12-31T00:00:06Z",
			sessionId: "s-1",
			content,
		});
		const firstAnswer = [notice("n-1", "Unknown command: /statuss"), notice("n-2", "Args from unknown skill: now")];

		rerender(
			{
				count: 102,
				current: linesOf(firstAnswer, 100),
			},
		);
		const first = result.current.state;
		// The same mistake again: the first answer, now merged into one line with the second's, must not clear it.
		await act(async () =>
		{
			await result.current.send("/statuss now");
		});
		rerender(
			{
				count: 102,
				current: linesOf(firstAnswer, 100),
			},
		);
		const second = result.current.state;
		rerender(
			{
				count: 104,
				current: linesOf(
					[
						...firstAnswer,
						notice("n-3", "Unknown command: /statuss"),
						notice("n-4", "Args from unknown skill: now"),
					],
					100,
				),
			},
		);

		expect(
			{
				first,
				second,
				secondAnswered: result.current.state,
			},
		).toStrictEqual(
			{
				first: CLEARED,
				second:
				{
					...PENDING,
					prompt: "/statuss now",
				},
				secondAnswered: CLEARED,
			},
		);
	});

	it("clears when the prompt is absorbed mid-turn as a human queued command", async () =>
	{
		const {result, rerender} = await sentAt(100);

		rerender(
			{
				count: 102,
				current: linesOf(absorbedRecords("Fix Alice's test"), 100),
			},
		);

		expect(result.current.state).toStrictEqual(CLEARED);
	});

	it("ignores a matching user record from before the send", async () =>
	{
		const earlier = linesOf([userRecord("Fix Alice's test")], 99);
		const {result, rerender} = await sentAt(100, undefined, earlier);

		rerender(
			{
				count: 101,
				current: [...earlier, ...linesOf([assistantRecord("Working")], 100)],
			},
		);

		expect(result.current.state).toStrictEqual(PENDING);
	});

	it("keeps the prompt when a user record with different text lands", async () =>
	{
		const {result, rerender} = await sentAt(100);

		rerender(
			{
				count: 101,
				current: linesOf([userRecord("Fix Bob's test")], 100),
			},
		);

		expect(result.current.state).toStrictEqual(PENDING);
	});
});

describe("useLiveHerdrPrompt tracks the send phase", () =>
{
	it("is sending while the POST is in flight, sent once it resolves, idle once the transcript echoes it", async () =>
	{
		let resolvePost: () => void = () =>
		{
		};
		const postPrompt = vi.fn<(sessionId: string, prompt: string) => Promise<void>>(
			async () =>
				new Promise<void>((resolve) =>
				{
					resolvePost = resolve;
				}),
		);
		const hook = renderHook(
			({count, current}) => useLiveHerdrPrompt("session-alice", count, current, postPrompt),
			{
				initialProps:
				{
					count: 100,
					current: [] as SessionLine[],
				},
			},
		);
		let sending: Promise<unknown> = Promise.resolve();
		act(() =>
		{
			sending = hook.result.current.send("Fix Alice's test");
		});
		const inFlight = hook.result.current.state;
		await act(async () =>
		{
			resolvePost();
			await sending;
		});
		const posted = hook.result.current.state;
		hook.rerender(
			{
				count: 101,
				current: linesOf([userRecord("Fix Alice's test")], 100),
			},
		);

		expect(
			{
				inFlight,
				posted,
				echoed: hook.result.current.state,
			},
		).toStrictEqual(
			{
				inFlight:
				{
					phase: "sending",
					isPending: true,
					prompt: "Fix Alice's test",
					rejection: null,
				},
				posted: PENDING,
				echoed: CLEARED,
			},
		);
	});

	it("re-sends a held prompt with the panes captured at Send", async () =>
	{
		const postPrompt = vi
			.fn<(sessionId: string, prompt: string, options: DeliveryOptions) => Promise<void>>()
			.mockRejectedValueOnce(new HerdrRequestError("no live pane", 502, "pane-not-found"))
			.mockResolvedValue(undefined);
		const hook = renderHook(
			({hasLivePane}) => useLiveHerdrPrompt("session-alice", 100, [], postPrompt, undefined, hasLivePane),
			{
				initialProps:
				{
					hasLivePane: false,
				},
			},
		);
		const options: DeliveryOptions =
		{
			panesInView: [
				{
					kind: "changes",
					path: "src/alice.ts",
					diffScope: "branch",
					fullScreen: true,
				},
			],
		};
		await act(async () =>
		{
			await hook.result.current.send("Fix Alice's test", options);
		});
		await act(async () =>
		{
			hook.rerender(
				{
					hasLivePane: true,
				},
			);
			await Promise.resolve();
		});

		expect(
			{
				posted: postPrompt.mock.calls,
				state: hook.result.current.state,
			},
		).toStrictEqual(
			{
				posted: [
					["session-alice", "Fix Alice's test", options],
					["session-alice", "Fix Alice's test", options],
				],
				state: PENDING,
			},
		);
	});
});

describe("useLiveHerdrPrompt records a rejected send", () =>
{
	withoutDurableSends();

	const rejectingHook = (error: Error, restoredAttachments = false) =>
	{
		const postPrompt = vi.fn<(sessionId: string, prompt: string) => Promise<void>>().mockRejectedValue(error);
		const onRejected = vi.fn<(sessionId: string, prompt: string) => RejectedRefill>((_sessionId, prompt) => (
		{
			restoredAttachments,
			text: prompt,
		}));
		const hook = renderHook(() => useLiveHerdrPrompt("s1", 100, [], postPrompt, onRejected));
		return {
			hook,
			onRejected,
		};
	};

	it("records the rejection, drops the bubble and hands the prompt back for a refill", async () =>
	{
		const {hook, onRejected} = rejectingHook(new HerdrRequestError("boom", 502, "x"));
		let result: string | undefined;
		await act(async () =>
		{
			result = await hook.result.current.send("hi");
		});

		expect(
			{
				result,
				state: hook.result.current.state,
				refills: onRejected.mock.calls,
			},
		).toStrictEqual(
			{
				result: "refilled",
				state:
				{
					phase: "idle",
					isPending: false,
					prompt: "",
					rejection:
					{
						prompt: "hi",
						message: "boom",
						nonResendable: false,
					},
				},
				refills: [["s1", "hi"]],
			},
		);
	});

	it("marks a prompt whose tiles came back as not resendable, with no failedSend in the draft", async () =>
	{
		localStorage.clear();
		const {hook} = rejectingHook(new HerdrRequestError("boom", 502, "x"), true);
		await act(async () =>
		{
			await hook.result.current.send("@alice.ts\n\nhi");
		});

		expect(
			{
				rejection: hook.result.current.state.rejection,
				draft: localStorage.getItem("ccp-composer-draft:s1"),
			},
		).toStrictEqual(
			{
				rejection:
				{
					prompt: "@alice.ts\n\nhi",
					message: "boom",
					nonResendable: true,
				},
				draft: null,
			},
		);
	});

	it("clears the rejection on request", async () =>
	{
		const {hook} = rejectingHook(new HerdrRequestError("boom", 502, "x"));
		await act(async () =>
		{
			await hook.result.current.send("hi");
		});
		act(() =>
		{
			hook.result.current.clearRejection();
		});

		expect(hook.result.current.state).toStrictEqual(CLEARED);
	});

	it("leaves a not-ready agent to the queue without a rejection", async () =>
	{
		const {hook, onRejected} = rejectingHook(new HerdrRequestError("busy", 409, "agent_not_ready"));
		let result: string | undefined;
		await act(async () =>
		{
			result = await hook.result.current.send("hi");
		});

		expect(
			{
				result,
				state: hook.result.current.state,
				refills: onRejected.mock.calls,
			},
		).toStrictEqual(
			{
				result: "not-ready",
				state: CLEARED,
				refills: [],
			},
		);
	});

	it("throws a rejection back to a caller that asks for it, leaving the composer and draft alone", async () =>
	{
		localStorage.clear();
		const error = new HerdrRequestError("boom", 502, "x");
		const {hook, onRejected} = rejectingHook(error);
		let thrown: unknown;
		await act(async () =>
		{
			await hook.result.current
				.send(
					"/compact",
					{
						rejection: "throw",
					},
				)
				.catch((caught: unknown) =>
				{
					thrown = caught;
				});
		});

		expect(
			{
				thrown,
				state: hook.result.current.state,
				refills: onRejected.mock.calls,
				draft: localStorage.getItem("ccp-composer-draft:s1"),
			},
		).toStrictEqual(
			{
				thrown: error,
				state: CLEARED,
				refills: [],
				draft: null,
			},
		);
	});

	it("still holds a throw-on-rejection send that finds no live pane, and leaves not-ready to the queue", async () =>
	{
		const held = rejectingHook(new HerdrRequestError("gone", 404, "session-not-found"));
		const notReady = rejectingHook(new HerdrRequestError("busy", 409, "agent_not_ready"));
		const results: string[] = [];
		await act(async () =>
		{
			results.push(
				await held.hook.result.current.send(
					"/compact",
					{
						rejection: "throw",
					},
				),
				await notReady.hook.result.current.send(
					"/compact",
					{
						rejection: "throw",
					},
				),
			);
		});

		expect(
			{
				results,
				phase: held.hook.result.current.state.phase,
				refills: [...held.onRejected.mock.calls, ...notReady.onRejected.mock.calls],
			},
		).toStrictEqual(
			{
				results: ["held", "not-ready"],
				phase: "held",
				refills: [],
			},
		);
	});
});

describe("useLiveHerdrPrompt routes a rejection to the session that sent it", () =>
{
	withoutDurableSends();

	afterEach(() =>
	{
		localStorage.clear();
		for (const id of ["a", "b"]) for (const chip of getContextChips(id)) removeContextChip(id, chip.id);
	});

	it("refills the sending session's stored draft, not the session now on screen", async () =>
	{
		let rejectSend: (error: Error) => void = () =>
		{
		};
		const postPrompt = vi.fn<(sessionId: string, prompt: string) => Promise<void>>(
			async () =>
				new Promise<void>((_resolve, reject) =>
				{
					rejectSend = reject;
				}),
		);
		const onRejected = vi.fn<(sessionId: string, prompt: string) => RejectedRefill>((sessionId, prompt) =>
			refillRejectedSend(sessionId, prompt),
		);
		const bText: string[] = [];
		const stopB = registerComposer(
			"b",
			{
				insertText: () =>
				{
				},
				focus: () =>
				{
				},
				setText: (text) => bText.push(text),
				getText: () => "",
			},
		);
		const hook = renderHook(
			({id}) => useLiveHerdrPrompt(id, 100, [], postPrompt, onRejected),
			{
				initialProps:
				{
					id: "a",
				},
			},
		);
		let sent: Promise<unknown> = Promise.resolve();
		act(() =>
		{
			sent = hook.result.current.send("hi");
		});
		hook.rerender(
			{
				id: "b",
			},
		);
		await act(async () =>
		{
			rejectSend(new HerdrRequestError("boom", 502, "x"));
			await sent;
		});
		stopB();

		expect(
			{
				refills: onRejected.mock.calls,
				bText,
				rejection: hook.result.current.state.rejection,
				draft: localStorage.getItem("ccp-composer-draft:a"),
			},
		).toStrictEqual(
			{
				refills: [["a", "hi"]],
				bText: [],
				rejection: null,
				draft: JSON.stringify(
					{
						text: "hi",
						failedSend: "hi",
					},
				),
			},
		);
	});

	it("keeps the typed text and tiles of a send rejected with no composer mounted", async () =>
	{
		const stop = registerComposer(
			"a",
			{
				insertText: () =>
				{
				},
				focus: () =>
				{
				},
			},
		);
		attachContext(
			"a",
			{
				kind: "file",
				path: "alice.ts",
			},
		);
		const sentChips = takeContextChips("a");
		const composed = composePrompt("hi", sentChips, []);
		recordSentAttachments("a", composed, "hi", sentChips);
		stop();
		const postPrompt = vi
			.fn<(sessionId: string, prompt: string) => Promise<void>>()
			.mockRejectedValue(new HerdrRequestError("boom", 502, "x"));
		const hook = renderHook(() =>
			useLiveHerdrPrompt("a", 100, [], postPrompt, (sessionId, prompt) => refillRejectedSend(sessionId, prompt)),
		);
		await act(async () =>
		{
			await hook.result.current.send(composed);
		});

		expect(
			{
				draft: localStorage.getItem("ccp-composer-draft:a"),
				attachments: localStorage.getItem("ccp-composer-attachments:a"),
				nonResendable: hook.result.current.state.rejection?.nonResendable,
			},
		).toStrictEqual(
			{
				draft: JSON.stringify(
					{
						text: "hi",
					},
				),
				attachments: JSON.stringify([
					{
						kind: "file",
						path: "alice.ts",
					},
				]),
				nonResendable: true,
			},
		);
	});

	it("merges a text-only rejection above newer stored text, without failedSend", async () =>
	{
		localStorage.setItem(
			"ccp-composer-draft:a",
			JSON.stringify(
				{
					text: "newer",
				},
			),
		);
		const postPrompt = vi
			.fn<(sessionId: string, prompt: string) => Promise<void>>()
			.mockRejectedValue(new HerdrRequestError("boom", 502, "x"));
		const hook = renderHook(() =>
			useLiveHerdrPrompt("a", 100, [], postPrompt, (sessionId, prompt) => refillRejectedSend(sessionId, prompt)),
		);
		await act(async () =>
		{
			await hook.result.current.send("hi");
		});

		expect(localStorage.getItem("ccp-composer-draft:a")).toBe(
			JSON.stringify(
				{
					text: "hi\n\nnewer",
				},
			),
		);
	});
});

describe("useLiveHerdrPrompt keeps a refused send as a durable Not delivered row", () =>
{
	beforeEach(() =>
	{
		localStorage.clear();
		resetFailedSendCache();
		vi.useFakeTimers(
			{
				now: new Date("2026-11-17T15:42:00Z"),
				toFake: ["Date"],
			},
		);
	});

	afterEach(() =>
	{
		vi.useRealTimers();
		localStorage.clear();
		resetFailedSendCache();
	});

	const durableHook = (post: (sessionId: string, prompt: string) => Promise<void>) =>
	{
		const postPrompt = vi.fn<(sessionId: string, prompt: string) => Promise<void>>(post);
		const onRejected = vi.fn<(sessionId: string, prompt: string) => RejectedRefill>((_sessionId, prompt) => (
		{
			restoredAttachments: false,
			text: prompt,
		}));
		const hook = renderHook(() => useLiveHerdrPrompt("s1", 100, [], postPrompt, onRejected));
		return {
			hook,
			postPrompt,
			onRejected,
		};
	};

	it("marks the send failed in the persisted store, with no card and no composer refill", async () =>
	{
		const {hook, onRejected} = durableHook(async () => Promise.reject(new HerdrRequestError("boom", 502, "x")));
		let result: string | undefined;
		await act(async () =>
		{
			result = await hook.result.current.send("hi");
		});
		resetFailedSendCache();

		expect(
			{
				result,
				state: hook.result.current.state,
				failed: hook.result.current.failedSends.map(({prompt, sentAt}) => (
				{
					prompt,
					sentAt,
				})),
				persisted: readFailedSends("s1").map(({prompt}) => prompt),
				refills: onRejected.mock.calls,
				draft: localStorage.getItem("ccp-composer-draft:s1"),
			},
		).toStrictEqual(
			{
				result: "not-delivered",
				state: CLEARED,
				failed: [
					{
						prompt: "hi",
						sentAt: "2026-11-17T15:42:00.000Z",
					},
				],
				persisted: ["hi"],
				refills: [],
				draft: null,
			},
		);
	});

	it("Retry resends the same text and the row goes once the pane takes it", async () =>
	{
		let fail = true;
		const {hook, postPrompt} = durableHook(async () =>
			fail ? Promise.reject(new HerdrRequestError("boom", 502, "x")) : Promise.resolve(),
		);
		await act(async () =>
		{
			await hook.result.current.send("hi");
		});
		fail = false;
		const [failed] = hook.result.current.failedSends;
		await act(async () =>
		{
			await hook.result.current.retryFailedSend(failed?.id ?? "");
		});

		expect(
			{
				posts: postPrompt.mock.calls.map(([, prompt]) => prompt),
				failed: hook.result.current.failedSends,
				phase: hook.result.current.state.phase,
			},
		).toStrictEqual(
			{
				posts: ["hi", "hi"],
				failed: [],
				phase: "sent",
			},
		);
	});

	it("a Retry the pane refuses again keeps the row's id and first send time", async () =>
	{
		const {hook} = durableHook(async () => Promise.reject(new HerdrRequestError("boom", 502, "x")));
		await act(async () =>
		{
			await hook.result.current.send("hi");
		});
		const before = hook.result.current.failedSends;
		vi.setSystemTime(new Date("2026-11-17T15:50:00Z"));
		await act(async () =>
		{
			await hook.result.current.retryFailedSend(before[0]?.id ?? "");
		});

		expect(hook.result.current.failedSends).toStrictEqual(before);
	});

	it("Discard drops the row without sending", async () =>
	{
		const {hook, postPrompt} = durableHook(async () => Promise.reject(new HerdrRequestError("boom", 502, "x")));
		await act(async () =>
		{
			await hook.result.current.send("hi");
		});
		act(() =>
		{
			hook.result.current.discardFailedSend(hook.result.current.failedSends[0]?.id ?? "");
		});

		expect(
			{
				posts: postPrompt.mock.calls.length,
				failed: hook.result.current.failedSends,
				persisted: localStorage.getItem("ccp-failed-sends:s1"),
			},
		).toStrictEqual(
			{
				posts: 1,
				failed: [],
				persisted: null,
			},
		);
	});
});
