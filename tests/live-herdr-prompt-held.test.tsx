// @vitest-environment jsdom

import {act, cleanup, renderHook} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {useLiveHerdrPrompt} from "../src/components/use-live-herdr-prompt";
import {type DeliveryResult} from "../src/hooks/use-composer-queue";
import {HerdrRequestError} from "../src/lib/api/herdr";
import
{
	attachContext,
	composePrompt,
	getContextChips,
	recordSentAttachments,
	registerComposer,
	removeContextChip,
	takeContextChips,
	type RejectedRefill,
} from "../src/lib/context-attach";
import {readFailedSends, resetFailedSendCache} from "../src/lib/failed-send-store";

afterEach(() =>
{
	cleanup();
	localStorage.clear();
	resetFailedSendCache();
});

type PostPrompt = (
	sessionId: string,
	prompt: string,
	options:
	{
		midTurn?: true;
	},
) => Promise<void>;

function renderHeld(
	postPrompt: PostPrompt,
	onRejected = vi.fn<(sessionId: string, prompt: string) => RejectedRefill>((_sessionId, prompt) => (
	{
		restoredAttachments: false,
		text: prompt,
	})),
)
{
	return renderHook(
		({hasLivePane}: {hasLivePane: boolean}) =>
			useLiveHerdrPrompt("session-alice", 100, [], postPrompt, onRejected, hasLivePane),
		{
			initialProps:
			{
				hasLivePane: false,
			},
		},
	);
}

describe("useLiveHerdrPrompt held for the terminal", () =>
{
	it.each(["session-not-found", "pane-not-found"])(
		"holds a prompt rejected with %s instead of failing it",
		async (code) =>
		{
			const postPrompt = vi.fn<PostPrompt>().mockRejectedValue(new HerdrRequestError("no live pane", 502, code));
			const onRejected = vi.fn<(sessionId: string, prompt: string) => RejectedRefill>((_sessionId, prompt) => (
			{
				restoredAttachments: false,
				text: prompt,
			}));
			const {result} = renderHeld(postPrompt, onRejected);

			let delivery: DeliveryResult | undefined;
			await act(async () =>
			{
				delivery = await result.current.send("Alice's prompt");
			});

			expect(
				{
					delivery,
					state: result.current.state,
					refilled: onRejected.mock.calls,
				},
			).toStrictEqual(
				{
					delivery: "held",
					state:
					{
						phase: "held",
						isPending: true,
						prompt: "Alice's prompt",
						rejection: null,
					},
					refilled: [],
				},
			);
		},
	);

	it("fails a 502 with another code into a durable Not delivered row rather than holding it", async () =>
	{
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockRejectedValue(new HerdrRequestError("herdr refused", 502, "agent_prompt_stalled"));
		const {result} = renderHeld(postPrompt);

		await act(async () =>
		{
			await result.current.send("Alice's prompt");
		});

		expect(
			{
				state: result.current.state,
				failed: result.current.failedSends.map(({prompt}) => prompt),
			},
		).toStrictEqual(
			{
				state:
				{
					phase: "idle",
					isPending: false,
					prompt: "",
					rejection: null,
				},
				failed: ["Alice's prompt"],
			},
		);
	});

	it("delivers the held prompt exactly once when the session gains a live pane", async () =>
	{
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockRejectedValueOnce(new HerdrRequestError("no live pane", 502, "session-not-found"))
			.mockResolvedValue(undefined);
		const {result, rerender} = renderHeld(postPrompt);

		await act(async () =>
		{
			await result.current.send("Alice's prompt");
		});
		act(() =>
		{
			rerender(
				{
					hasLivePane: true,
				},
			);
		});
		// Let the auto-delivered POST settle before the next render.
		await act(async () =>
		{
			await Promise.resolve();
		});
		act(() =>
		{
			rerender(
				{
					hasLivePane: true,
				},
			);
		});

		expect(
			{
				calls: postPrompt.mock.calls,
				state: result.current.state,
				stored: localStorage.getItem("ccp-failed-sends:session-alice"),
			},
		).toStrictEqual(
			{
				calls: [
					["session-alice", "Alice's prompt", {}],
					["session-alice", "Alice's prompt", {}],
				],
				stored: null,
				state:
				{
					phase: "sent",
					isPending: true,
					prompt: "Alice's prompt",
					rejection: null,
				},
			},
		);
	});

	it("withdraw drops the held row and takes the prompt back into the composer", async () =>
	{
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockRejectedValue(new HerdrRequestError("no live pane", 502, "pane-not-found"));
		const takeBack = vi.fn<(text: string) => boolean>().mockReturnValue(true);
		const stop = registerComposer(
			"session-alice",
			{
				insertText: () =>
				{
				},
				focus: () =>
				{
				},
				takeBack,
			},
		);
		const {result} = renderHeld(postPrompt);

		await act(async () =>
		{
			await result.current.send("Alice's prompt");
		});
		act(() =>
		{
			result.current.withdraw();
		});
		stop();

		expect(
			{
				takeBack: takeBack.mock.calls,
				state: result.current.state,
				stored: localStorage.getItem("ccp-failed-sends:session-alice"),
			},
		).toStrictEqual(
			{
				takeBack: [["Alice's prompt"]],
				stored: null,
				state:
				{
					phase: "idle",
					isPending: false,
					prompt: "",
					rejection: null,
				},
			},
		);
	});

	it("withdraw takes back a held prompt's typed text and its tiles", async () =>
	{
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockRejectedValue(new HerdrRequestError("no live pane", 502, "pane-not-found"));
		const takeBack = vi.fn<(text: string) => boolean>().mockReturnValue(true);
		const stop = registerComposer(
			"session-alice",
			{
				insertText: () =>
				{
				},
				focus: () =>
				{
				},
				takeBack,
			},
		);
		attachContext(
			"session-alice",
			{
				kind: "file",
				path: "alice.ts",
			},
		);
		const sentChips = takeContextChips("session-alice");
		const composed = composePrompt("Alice's prompt", sentChips, []);
		recordSentAttachments("session-alice", composed, "Alice's prompt", sentChips);
		const {result} = renderHeld(postPrompt);

		await act(async () =>
		{
			await result.current.send(composed);
		});
		act(() =>
		{
			result.current.withdraw();
		});
		const chips = getContextChips("session-alice").map(({id: _id, ...rest}) => rest);
		for (const chip of getContextChips("session-alice")) removeContextChip("session-alice", chip.id);
		stop();

		expect(
			{
				takeBack: takeBack.mock.calls,
				chips,
				phase: result.current.state.phase,
			},
		).toStrictEqual(
			{
				takeBack: [["Alice's prompt"]],
				chips: [
					{
						kind: "file",
						path: "alice.ts",
					},
				],
				phase: "idle",
			},
		);
	});

	it("withdraw keeps the held row when the composer refuses the take-back", async () =>
	{
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockRejectedValue(new HerdrRequestError("no live pane", 502, "pane-not-found"));
		const stop = registerComposer(
			"session-alice",
			{
				insertText: () =>
				{
				},
				focus: () =>
				{
				},
				takeBack: () => false,
			},
		);
		const {result} = renderHeld(postPrompt);

		await act(async () =>
		{
			await result.current.send("Alice's prompt");
		});
		const held = result.current.state;
		act(() =>
		{
			result.current.withdraw();
		});
		stop();

		expect(result.current.state).toStrictEqual(held);
	});
});

describe("useLiveHerdrPrompt held while the pane table already says live", () =>
{
	const HELD =
	{
		phase: "held",
		isPending: true,
		prompt: "Alice's prompt",
		rejection: null,
	};
	const SENT =
	{
		...HELD,
		phase: "sent",
	};

	function renderLiveHeld(postPrompt: PostPrompt)
	{
		return renderHook(
			({hasLivePane, livePaneKey}: {hasLivePane: boolean; livePaneKey: string}) =>
				useLiveHerdrPrompt("session-alice", 100, [], postPrompt, undefined, hasLivePane, livePaneKey),
			{
				initialProps:
				{
					hasLivePane: true,
					livePaneKey: "pane-1@3",
				},
			},
		);
	}

	it("re-sends the held prompt once when the session's herdr pane updates", async () =>
	{
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockRejectedValueOnce(new HerdrRequestError("no live pane", 502, "pane-not-found"))
			.mockResolvedValue(undefined);
		const {result, rerender} = renderLiveHeld(postPrompt);

		await act(async () =>
		{
			await result.current.send("Alice's prompt");
		});
		const held = result.current.state;
		await act(async () =>
		{
			rerender(
				{
					hasLivePane: true,
					livePaneKey: "pane-1@4",
				},
			);
			await Promise.resolve();
		});
		act(() =>
		{
			rerender(
				{
					hasLivePane: true,
					livePaneKey: "pane-1@4",
				},
			);
		});

		expect(
			{
				held,
				calls: postPrompt.mock.calls,
				state: result.current.state,
			},
		).toStrictEqual(
			{
				held:
				{
					phase: "held",
					isPending: true,
					prompt: "Alice's prompt",
					rejection: null,
				},
				calls: [
					["session-alice", "Alice's prompt", {}],
					["session-alice", "Alice's prompt", {}],
				],
				state:
				{
					phase: "sent",
					isPending: true,
					prompt: "Alice's prompt",
					rejection: null,
				},
			},
		);
	});

	it("re-sends nothing however long it waits, then once when the pane goes and comes back", async () =>
	{
		vi.useFakeTimers();
		try
		{
			const postPrompt = vi
				.fn<PostPrompt>()
				.mockRejectedValueOnce(new HerdrRequestError("no live pane", 502, "pane-not-found"))
				.mockResolvedValue(undefined);
			const {result, rerender} = renderLiveHeld(postPrompt);
			const showPane = async (hasLivePane: boolean, livePaneKey: string) =>
				act(async () =>
				{
					rerender(
						{
							hasLivePane,
							livePaneKey,
						},
					);
					await vi.advanceTimersByTimeAsync(3_600_000);
				});

			await act(async () =>
			{
				await result.current.send("Alice's prompt");
				await vi.advanceTimersByTimeAsync(3_600_000);
			});
			const whileListed = postPrompt.mock.calls.length;
			await showPane(false, "");
			const whileGone = postPrompt.mock.calls.length;
			const held = result.current.state;
			await showPane(true, "pane-1@3");

			expect(
				{
					whileListed,
					whileGone,
					held,
					calls: postPrompt.mock.calls,
					state: result.current.state,
				},
			).toStrictEqual(
				{
					whileListed: 1,
					whileGone: 1,
					held: HELD,
					calls: [
						["session-alice", "Alice's prompt", {}],
						["session-alice", "Alice's prompt", {}],
					],
					state: SENT,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("re-sends once when the pane went and came back before the refusal arrived", async () =>
	{
		let refuse: (error: Error) => void = () =>
		{
		};
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockImplementationOnce(
				async () =>
					new Promise<void>((_resolve, reject) =>
					{
						refuse = reject;
					}),
			)
			.mockResolvedValue(undefined);
		const {result, rerender} = renderLiveHeld(postPrompt);

		let delivery: Promise<DeliveryResult> | undefined;
		act(() =>
		{
			delivery = result.current.send("Alice's prompt");
		});
		rerender(
			{
				hasLivePane: false,
				livePaneKey: "",
			},
		);
		rerender(
			{
				hasLivePane: true,
				livePaneKey: "pane-1@3",
			},
		);
		await act(async () =>
		{
			refuse(new HerdrRequestError("no live pane", 502, "pane-not-found"));
			await delivery;
		});

		expect(
			{
				calls: postPrompt.mock.calls,
				state: result.current.state,
			},
		).toStrictEqual(
			{
				calls: [
					["session-alice", "Alice's prompt", {}],
					["session-alice", "Alice's prompt", {}],
				],
				state: SENT,
			},
		);
	});

	const IDLE =
	{
		phase: "idle",
		isPending: false,
		prompt: "",
		rejection: null,
	};
	const noPane = () => new HerdrRequestError("no live pane", 502, "pane-not-found");

	/** The hook on one page that moves between sessions, with every state it rendered per session. */
	function renderSessions(postPrompt: PostPrompt)
	{
		const rendered:
		{
			sessionId: string;
			phase: string;
		}[] = [];
		const hook = renderHook(
			({sessionId, livePaneKey}: {sessionId: string; livePaneKey: string}) =>
			{
				const live = useLiveHerdrPrompt(sessionId, 100, [], postPrompt, undefined, true, livePaneKey);
				rendered.push(
					{
						sessionId,
						phase: live.state.phase,
					},
				);
				return live;
			},
			{
				initialProps:
				{
					sessionId: "session-alice",
					livePaneKey: "pane-1@3",
				},
			},
		);
		return {
			hook,
			show: async (sessionId: string, livePaneKey: string) =>
				act(async () =>
				{
					hook.rerender(
						{
							sessionId,
							livePaneKey,
						},
					);
					await Promise.resolve();
				}),
			view: () => (
			{
				state: hook.result.current.state,
				failed: hook.result.current.failedSends.map(({prompt}) => prompt),
			}),
			/** The phases session Bob's page ever rendered. */
			bobPhases: () => [
				...new Set(rendered.filter(({sessionId}) => sessionId === "session-bob").map(({phase}) => phase)),
			],
		};
	}

	it.each(["before", "after"])(
		"keeps a message with the session it was written for when the page leaves %s the refusal",
		async (left) =>
		{
			let refuse: (error: Error) => void = () =>
			{
			};
			const postPrompt = vi
				.fn<PostPrompt>()
				.mockImplementationOnce(
					async () =>
						new Promise<void>((_resolve, reject) =>
						{
							refuse = reject;
						}),
				)
				.mockResolvedValue(undefined);
			const {hook, show, view, bobPhases} = renderSessions(postPrompt);
			let delivery: Promise<DeliveryResult> | undefined;
			act(() =>
			{
				delivery = hook.result.current.send("Alice's prompt");
			});
			const answer = async () =>
				act(async () =>
				{
					refuse(noPane());
					await delivery;
				});

			if (left === "after") await answer();
			await show("session-bob", "pane-2@7");
			if (left === "before") await answer();
			await show("session-bob", "pane-2@8");
			const bob = view();
			await show("session-alice", "pane-1@4");
			const alice = view();
			await act(async () =>
			{
				await hook.result.current.retryFailedSend(hook.result.current.failedSends[0]?.id ?? "");
			});

			expect(
				{
					delivery: await delivery,
					bob,
					bobPhases: bobPhases(),
					alice,
					retried: view(),
					calls: postPrompt.mock.calls,
				},
			).toStrictEqual(
				{
					delivery: left === "before" ? "not-delivered" : "held",
					bob:
					{
						state: IDLE,
						failed: [],
					},
					bobPhases: ["idle"],
					alice:
					{
						state: IDLE,
						failed: ["Alice's prompt"],
					},
					retried:
					{
						state: SENT,
						failed: [],
					},
					calls: [
						["session-alice", "Alice's prompt", {}],
						["session-alice", "Alice's prompt", {}],
					],
				},
			);
		},
	);

	it("keeps a message sent for the last session after the page moved on with that session", async () =>
	{
		const {hook, show, view, bobPhases} = renderSessions(vi.fn<PostPrompt>().mockRejectedValue(noPane()));
		// An action that awaits an interrupt first still holds the send of the session it started in.
		const sendForAlice = hook.result.current.send;
		await show("session-bob", "pane-2@7");
		await act(async () =>
		{
			await sendForAlice("Alice's prompt");
		});
		await show("session-bob", "pane-2@8");
		const bob = view();
		await show("session-alice", "pane-1@4");

		expect(
			{
				bob,
				bobPhases: bobPhases(),
				alice: view(),
				bobFailed: readFailedSends("session-bob"),
			},
		).toStrictEqual(
			{
				bob:
				{
					state: IDLE,
					failed: [],
				},
				bobPhases: ["idle"],
				alice:
				{
					state: IDLE,
					failed: ["Alice's prompt"],
				},
				bobFailed: [],
			},
		);
	});

	it("keeps a held message as a Not delivered row when another one's Retry takes its place", async () =>
	{
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockRejectedValueOnce(new HerdrRequestError("boom", 502, "herdr_error"))
			.mockRejectedValue(noPane());
		const {hook, view} = renderSessions(postPrompt);
		await act(async () =>
		{
			await hook.result.current.send("Alice's first prompt");
			await hook.result.current.send("Alice's prompt");
		});
		await act(async () =>
		{
			await hook.result.current.retryFailedSend(hook.result.current.failedSends[0]?.id ?? "");
		});

		expect(view()).toStrictEqual(
			{
				state:
				{
					...HELD,
					prompt: "Alice's first prompt",
				},
				failed: ["Alice's prompt"],
			},
		);
	});

	it.each(["closes", "reloads"])("keeps a held message as one Not delivered row when the page %s", async (ending) =>
	{
		vi.useFakeTimers(
			{
				now: new Date("2000-01-01T00:00:00Z"),
				toFake: ["Date"],
			},
		);
		try
		{
			const postPrompt = vi.fn<PostPrompt>().mockRejectedValue(noPane());
			const {hook, view} = renderSessions(postPrompt);
			await act(async () =>
			{
				await hook.result.current.send("Alice's prompt");
			});
			const whileOpen = view();
			vi.setSystemTime(new Date("2000-01-02T00:00:00Z"));
			// A reload runs no cleanup, so the next page has only what storage held already.
			if (ending === "closes") hook.unmount();
			resetFailedSendCache();
			const next = renderSessions(postPrompt);
			await next.show("session-alice", "pane-1@4");

			expect(
				{
					whileOpen,
					state: next.view().state,
					failed: next.hook.result.current.failedSends.map(({prompt, sentAt}) => (
					{
						prompt,
						sentAt,
					})),
					calls: postPrompt.mock.calls,
				},
			).toStrictEqual(
				{
					whileOpen:
					{
						state: HELD,
						failed: [],
					},
					state: IDLE,
					failed: [
						{
							prompt: "Alice's prompt",
							sentAt: "2000-01-01T00:00:00.000Z",
						},
					],
					calls: [["session-alice", "Alice's prompt", {}]],
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it.each([
		{
			otherTab: "sent it",
			heardFirst: true,
			heldThere: false,
		},
		{
			otherTab: "sent it, unheard here",
			heardFirst: false,
			heldThere: false,
		},
		{
			otherTab: "holds it now",
			heardFirst: true,
			heldThere: true,
		},
		{
			otherTab: "holds it now, unheard here",
			heardFirst: false,
			heldThere: true,
		},
	])("does not send a held message again when another tab $otherTab", async ({heardFirst, heldThere}) =>
	{
		const postPrompt = vi.fn<PostPrompt>().mockRejectedValueOnce(noPane()).mockResolvedValue(undefined);
		const {hook, show, view} = renderSessions(postPrompt);
		await act(async () =>
		{
			await hook.result.current.send("Alice's prompt");
		});
		// A second copy of the module has its own memory and shares only localStorage, like another tab.
		vi.resetModules();
		const otherTab = await import("../src/lib/failed-send-store");
		const [row] = otherTab.readFailedSends("session-alice");
		const taken = otherTab.takeFailedSend("session-alice", row?.id ?? "");
		if (heldThere && taken !== null)
			otherTab.addFailedSend(
				"session-alice",
				{
					...taken,
					heldBy: "other-tab",
				},
			);
		const after =
		{
			state: IDLE,
			failed: heldThere ? ["Alice's prompt"] : [],
		};
		if (heardFirst)
		{
			act(() =>
			{
				window.dispatchEvent(
					new StorageEvent(
						"storage",
						{
							key: "ccp-failed-sends:session-alice",
						},
					),
				);
			});
			expect(view()).toStrictEqual(after);
		}
		await show("session-alice", "pane-1@4");

		expect(
			{
				view: view(),
				calls: postPrompt.mock.calls,
			},
		).toStrictEqual(
			{
				view: after,
				calls: [["session-alice", "Alice's prompt", {}]],
			},
		);
	});

	it("still re-sends a held message when the browser stores nothing", async () =>
	{
		const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() =>
		{
			throw new DOMException("full", "QuotaExceededError");
		});
		try
		{
			const postPrompt = vi.fn<PostPrompt>().mockRejectedValueOnce(noPane()).mockResolvedValue(undefined);
			const {hook, show, view} = renderSessions(postPrompt);
			await act(async () =>
			{
				await hook.result.current.send("Alice's prompt");
			});
			await show("session-alice", "pane-1@4");

			expect(
				{
					view: view(),
					calls: postPrompt.mock.calls.length,
				},
			).toStrictEqual(
				{
					view:
					{
						state: SENT,
						failed: [],
					},
					calls: 2,
				},
			);
		}
		finally
		{
			setItem.mockRestore();
		}
	});

	it("keeps a held message as a Not delivered row when its re-send finds the agent not ready", async () =>
	{
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockRejectedValueOnce(noPane())
			.mockRejectedValue(new HerdrRequestError("busy", 409, "agent_not_ready"));
		const {hook, show, view} = renderSessions(postPrompt);
		await act(async () =>
		{
			await hook.result.current.send("Alice's prompt");
		});
		await show("session-alice", "pane-1@4");

		expect(
			{
				view: view(),
				calls: postPrompt.mock.calls.length,
			},
		).toStrictEqual(
			{
				view:
				{
					state: IDLE,
					failed: ["Alice's prompt"],
				},
				calls: 2,
			},
		);
	});

	it.each([
		{
			answer: "delivered",
			settle: async () => Promise.resolve(),
			failed: [],
		},
		{
			answer: "not ready",
			settle: async () => Promise.reject(new HerdrRequestError("busy", 409, "agent_not_ready")),
			failed: [],
		},
		{
			answer: "refused",
			settle: async () => Promise.reject(new HerdrRequestError("boom", 502, "herdr_error")),
			failed: ["Alice's prompt"],
		},
	])("leaves the next session's own send alone when the last session's is $answer", async ({settle, failed}) =>
	{
		let answer: () => void = () =>
		{
		};
		const postPrompt = vi
			.fn<PostPrompt>()
			.mockImplementationOnce(async () =>
			{
				await new Promise<void>((resolve) =>
				{
					answer = resolve;
				});
				return settle();
			})
			// Bob's send stays in flight.
			.mockImplementationOnce(async () => new Promise<void>(() => {}));
		const {hook, show, view} = renderSessions(postPrompt);
		let delivery: Promise<DeliveryResult> | undefined;
		act(() =>
		{
			delivery = hook.result.current.send("Alice's prompt");
		});
		await show("session-bob", "pane-2@7");
		act(() =>
		{
			// The same text, so only the session tells the two sends apart.
			void hook.result.current.send("Alice's prompt");
		});
		await act(async () =>
		{
			answer();
			await delivery;
		});

		expect(
			{
				bob: view(),
				aliceFailed: readFailedSends("session-alice").map(({prompt}) => prompt),
			},
		).toStrictEqual(
			{
				bob:
				{
					state:
					{
						...SENT,
						phase: "sending",
					},
					failed: [],
				},
				aliceFailed: failed,
			},
		);
	});
});
