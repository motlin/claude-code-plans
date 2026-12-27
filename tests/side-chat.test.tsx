// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import type {useNavigate} from "@tanstack/react-router";
import {afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";

const navigate = vi.fn<ReturnType<typeof useNavigate>>();
vi.mock("@tanstack/react-router", () => (
{
	useNavigate: () => navigate,
}));

import {SideChat} from "../src/components/side-chat";
import {preloadSideChatPanel} from "../src/components/side-chat-panel-module";
import {handleBtwPrompt} from "../src/components/btw-prompt";
import {useSideChatShortcut} from "../src/components/use-side-chat-shortcut";
import {ToastProvider} from "../src/components/toast";
import type {ToastOptions} from "../src/components/toast-context";
import {parseBtwCommand, sideChatBranchTitle} from "../src/lib/side-chat";
import
{
	askSideChat,
	branchSideChatEntry,
	clearSideChat,
	clearQueue,
	closeSideChat,
	editQueued,
	flushSideChatQueue,
	getSideChat,
	openSideChat,
	openSideChatWithContext,
	removeQueued,
	renameSideChat,
	resetSideChatStore,
	sendSideChat,
	setSideChatDraft,
	setSideChatMode,
	stopEntry,
} from "../src/lib/side-chat-store";
import {sessionUndoNotice, showUndoPlace, undoSessions} from "../src/lib/session-undo";
import {getContextChips, registerComposer, removeContextChip} from "../src/lib/context-attach";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {openTooltip} from "./helpers/tooltip-hover";
import {installWidthObservers} from "./helpers/width-observer";

// The deferred chunks these tests render, loaded up front as the page warms them before first use.
beforeAll(async () =>
{
	await preloadSideChatPanel();
});

const SESSION_ID = "session-side-chat-100";

function ndjsonResponse(events: unknown[], headers: Record<string, string> = {}): Response
{
	const body = events.map((event) => `${JSON.stringify(event)}\n`).join("");
	return new Response(
		body,
		{
			status: 200,
			headers:
			{
				"Content-Type": "application/x-ndjson",
				"X-Process-Id": "proc-1",
				...headers,
			},
		},
	);
}

/** Holds every side chat answer until the test responds to it or it is aborted; cancel requests settle at once. */
function holdAnswers()
{
	const requests:
	{
		question: string;
		signal: AbortSignal;
		respond: (response: Response) => void;
	}[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (_url: string, init: RequestInit) =>
		{
			const {signal} = init;
			if (signal === null || signal === undefined) return new Response(null);
			const {question} = JSON.parse(init.body as string) as
			{
				question: string;
			};
			return new Promise<Response>((resolve, reject) =>
			{
				requests.push(
					{
						question,
						signal,
						respond: resolve,
					},
				);
				signal.addEventListener("abort", () =>
				{
					reject(new DOMException("Aborted", "AbortError"));
				});
			});
		}),
	);
	return requests;
}

function textDelta(text: string)
{
	return {
		type: "stream_event",
		event:
		{
			type: "content_block_delta",
			delta:
			{
				type: "text_delta",
				text,
			},
		},
	};
}

function renderSideChat(messageCount = 12)
{
	return render(
		<ToastProvider>
			<SideChat sessionId={SESSION_ID} messageCount={messageCount} />
		</ToastProvider>,
	);
}

async function readBlob(blob: Blob): Promise<string>
{
	return new Promise((resolve, reject) =>
	{
		const reader = new FileReader();
		reader.addEventListener("load", () =>
		{
			resolve(String(reader.result));
		});
		reader.addEventListener("error", () =>
		{
			reject(new Error("Could not read the copied blob"));
		});
		reader.readAsText(blob);
	});
}

/** The thread's working line: whether it works, and the words its status speaks. */
function workingLine()
{
	const thread = within(aside()).getByRole(
		"group",
		{
			name: "Chat messages",
		},
	);
	return {
		working: within(thread).getByTestId("code-working-line").getAttribute("data-turn-working"),
		// Each answer's toolbar has a status of its own; the working line comes after them all.
		status: within(thread).getAllByRole("status").at(-1)?.textContent,
	};
}

/** Where a failure shows: the thread's error cards and settled rows, and the request error above the composer. */
function failures()
{
	const thread = within(aside()).getByRole(
		"group",
		{
			name: "Chat messages",
		},
	);
	return {
		alerts: within(aside())
			.queryAllByRole("alert")
			.map((alert) => (
			{
				text: alert.textContent,
				inThread: thread.contains(alert),
			})),
		threadCards: thread.querySelectorAll(".card-outline-layer").length,
		threadMarkers: [...thread.querySelectorAll("[data-side-chat-error-marker]")].map(
			(marker) => marker.textContent,
		),
		details: [...aside().querySelectorAll("[data-api-error-details]")].map((details) => details.textContent),
		questions: [...thread.querySelectorAll('[data-cds="UserMessage"]')].map((question) => question.textContent),
	};
}

function aside(): HTMLElement
{
	const element = document.querySelector<HTMLElement>('aside[aria-label="Side chat"]');
	if (element === null) throw new Error("Side chat card is not rendered");
	return element;
}

function ShortcutProbe({available}: {available: boolean})
{
	useSideChatShortcut(SESSION_ID, available);
	return null;
}

function renderShortcutProbe(available: boolean)
{
	return render(
		<ToastProvider>
			<ShortcutProbe available={available} />
			<button type="button">Main chat</button>
			<div data-pane-root="" data-pane-kind="terminal">
				<button type="button">Pane control</button>
			</div>
			<div data-pane-root="" data-pane-kind="launcher">
				<button type="button">Side panel control</button>
				<div data-pane-kind="side-chat" />
			</div>
		</ToastProvider>,
	);
}

function pressToggle(): KeyboardEvent
{
	const event = new KeyboardEvent(
		"keydown",
		{
			key: ";",
			code: "Semicolon",
			ctrlKey: true,
			bubbles: true,
			cancelable: true,
		},
	);
	document.dispatchEvent(event);
	return event;
}

/** Whether the prompt's row leaves room for its buttons beside the text or under it. */
function promptLayout(input: HTMLElement): string
{
	const classes = input.parentElement!.classList;
	return classes.contains("pb-9") ? "buttons below" : classes.contains("pr-9") ? "buttons beside" : "no room";
}

/** The opener of the first excerpt waiting in the side chat's card. */
function excerptLink(): HTMLElement
{
	const link = aside().querySelector<HTMLElement>("[data-composer-card] [data-cds=CardLink]");
	if (link === null) throw new Error("No excerpt row");
	return link;
}

beforeEach(() =>
{
	resetSideChatStore();
	navigate.mockReset();
	installWidthObservers();
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("parseBtwCommand", () =>
{
	it("matches /btw and its /side alias in any case, with and without a question", () =>
	{
		expect([
			parseBtwCommand("/btw"),
			parseBtwCommand("/btw   what does foo do?"),
			parseBtwCommand("/btw line one\nline two"),
			parseBtwCommand("/btwx"),
			parseBtwCommand("ask /btw later"),
			parseBtwCommand(" /btw"),
			parseBtwCommand("/side"),
			parseBtwCommand("/side why?"),
			parseBtwCommand("/sidebar"),
			parseBtwCommand("/btw: why?"),
			parseBtwCommand("/btw,why?"),
			parseBtwCommand("/BTW why?"),
			parseBtwCommand("/btw."),
		]).toStrictEqual([
			{
				question: "",
			},
			{
				question: "what does foo do?",
			},
			{
				question: "line one\nline two",
			},
			null,
			null,
			null,
			{
				question: "",
			},
			{
				question: "why?",
			},
			null,
			{
				question: "why?",
			},
			{
				question: "why?",
			},
			{
				question: "why?",
			},
			{
				question: "",
			},
		]);
	});
});

describe("sideChatBranchTitle", () =>
{
	it("prefixes btw: and cuts the question at 59 characters", () =>
	{
		const long = "a".repeat(70);
		expect([sideChatBranchTitle("Why is the build red?"), sideChatBranchTitle(long)]).toEqual([
			"btw: Why is the build red?",
			`btw: ${"a".repeat(59)}…`,
		]);
	});
});

describe("SideChat", () =>
{
	it("hides the closed card from layout hit-testing so it never sits over the phone composer", () =>
	{
		renderSideChat();
		const hiding = (classes: string) =>
			classes
				.split(" ")
				.filter((c) => /^(data-\[open\]:)?(invisible|visible|pointer-events-\w+)$|visibility/.test(c));
		const closed = hiding(aside().className);
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		expect(
			{
				closed,
				open: aside().hasAttribute("data-open"),
			},
		).toStrictEqual(
			{
				closed: [
					"invisible",
					"pointer-events-none",
					"transition-[opacity,transform,visibility]",
					"data-[open]:visible",
					"data-[open]:pointer-events-auto",
				],
				open: true,
			},
		);
	});

	it("relies on the global text-entry floor on coarse pointers", () =>
	{
		renderSideChat();

		expect(
			screen
				.getByRole(
					"textbox",
					{
						name: "Side chat prompt",
						hidden: true,
					},
				)
				.className.split(" ")
				.filter((token) => token.startsWith("pointer-coarse:")),
		).toStrictEqual([]);
	});

	it("opens, closes with the X button, and closes on Escape", () =>
	{
		renderSideChat();
		expect(aside().hasAttribute("data-open")).toBe(false);
		expect(aside().hasAttribute("inert")).toBe(true);

		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		expect(aside().hasAttribute("data-open")).toBe(true);
		expect(screen.getByText("Sees 12 messages from main chat · read-only")).toBeTruthy();
		// The empty question's Send is disabled and lets the pointer through to upstream's flex trigger around it.
		const send = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);
		const trigger = send.closest("[data-base-ui-tooltip-trigger]")!;
		expect(
			{
				disabled: send.hasAttribute("disabled"),
				trigger: `${trigger.tagName}.${trigger.className}`,
				tooltip: openTooltip(trigger).querySelector("[data-dark-scope]")?.firstChild?.textContent,
			},
		).toStrictEqual(
			{
				disabled: true,
				trigger: "DIV.flex",
				tooltip: "Send",
			},
		);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Close side chat",
				},
			),
		);
		expect(aside().hasAttribute("data-open")).toBe(false);

		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		fireEvent.keyDown(
			screen.getByRole(
				"textbox",
				{
					name: "Side chat prompt",
				},
			),
			{
				key: "Escape",
			},
		);
		expect(aside().hasAttribute("data-open")).toBe(false);
	});

	it("stops a pending answer on the first Escape and closes on the next, ignoring Escape while composing", async () =>
	{
		const signals: AbortSignal[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (_url: string, init: RequestInit) =>
			{
				const signal = init.signal;
				if (signal === null || signal === undefined) throw new Error("fetch called without a signal");
				signals.push(signal);
				return new Promise<Response>((_resolve, reject) =>
				{
					signal.addEventListener("abort", () =>
					{
						reject(new DOMException("Aborted", "AbortError"));
					});
				});
			}),
		);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		const input = screen.getByRole(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		let pending: Promise<void> = Promise.resolve();
		act(() =>
		{
			pending = askSideChat(SESSION_ID, "Where is config?");
		});

		fireEvent.keyDown(
			input,
			{
				key: "Escape",
				isComposing: true,
			},
		);
		const composing =
		{
			open: getSideChat(SESSION_ID).open,
			aborted: signals.map((signal) => signal.aborted),
		};

		fireEvent.keyDown(
			input,
			{
				key: "Escape",
			},
		);
		await act(async () => pending);
		const stopped =
		{
			open: getSideChat(SESSION_ID).open,
			aborted: signals.map((signal) => signal.aborted),
			statuses: getSideChat(SESSION_ID).entries.map((entry) => entry.status),
			failures: failures(),
			line: workingLine(),
		};

		fireEvent.keyDown(
			input,
			{
				key: "Escape",
			},
		);

		expect(
			{
				composing,
				stopped,
				open: getSideChat(SESSION_ID).open,
			},
		).toStrictEqual(
			{
				composing:
				{
					open: true,
					aborted: [false],
				},
				stopped:
				{
					open: true,
					aborted: [true],
					statuses: ["stopped"],
					failures:
					{
						alerts: [],
						threadCards: 0,
						threadMarkers: [],
						details: [],
						questions: ["Where is config?"],
					},
					line:
					{
						working: "false",
						status: "Side chat: Claude’s response was interrupted.",
					},
				},
				open: false,
			},
		);
	});

	it("queues what is sent while Claude answers in a band above the card, offers Send now once the answer fails, and ignores Stop for 500ms after a click on Send or Stop", async () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["Date"],
			},
		);
		vi.setSystemTime(10_000);
		onTestFinished(() =>
		{
			vi.useRealTimers();
		});
		const requests = holdAnswers();
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		const input = screen.getByRole<HTMLTextAreaElement>(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		const type = (value: string) =>
		{
			fireEvent.change(
				input,
				{
					target:
					{
						value,
					},
				},
			);
		};
		const enter = (value: string) =>
		{
			type(value);
			fireEvent.keyDown(
				input,
				{
					key: "Enter",
				},
			);
		};
		const press = (name: string | RegExp) =>
		{
			const button = within(aside()).getByRole(
				"button",
				{
					name,
				},
			);
			button.focus();
			fireEvent.click(button);
		};
		const chooseFromRow = async (row: number, name: string) =>
		{
			fireEvent.click(
				within(aside()).getAllByRole(
					"button",
					{
						name: "Queued message actions",
					},
				)[row]!,
			);
			fireEvent.click(
				await screen.findByRole(
					"menuitem",
					{
						name,
					},
				),
			);
			await waitFor(() =>
			{
				expect(document.activeElement).toBe(input);
			});
		};
		const face = () =>
			aside()
				.querySelector("[data-composer-card] [data-send-face]:not([inert]) button")
				?.getAttribute("aria-label");
		const state = () =>
		{
			const band = aside().querySelector<HTMLElement>(".band-enter:not([inert])");
			return {
				draft: input.value,
				caret: input.selectionStart,
				focused: document.activeElement === input,
				face: face(),
				announced: within(aside()).getByTestId("side-chat-queued-status").textContent,
				buttons:
					band === null
						? []
						: within(band)
								.getAllByRole("button")
								.map((button) => button.getAttribute("aria-label") ?? button.textContent),
			};
		};

		enter("Where is config?");
		const working = state();
		enter("one");
		const queued = state();
		type("my draft");
		const drafting = state();
		press("Edit in composer");
		const edited = state();
		press("Send");
		const requeued = state();
		press("Remove from queue");
		const removed = state();

		enter("one");
		enter("two");
		const collapsed = state();
		press(/2 messages queued/);
		await chooseFromRow(1, "Edit in composer");
		const rowEdited = state();
		enter("two");
		fireEvent.keyDown(
			input,
			{
				key: "ArrowUp",
			},
		);
		const takenBack = state();
		enter("two");
		press("Clear all");
		const cleared = state();

		enter("three");
		act(() =>
		{
			requests[0]!.respond(
				Response.json(
					{
						error: "Session not found",
					},
					{
						status: 404,
					},
				),
			);
		});
		await within(aside()).findByRole("alert");
		const failed =
		{
			...state(),
			alertThenBand:
				(within(aside()).getByRole("alert").compareDocumentPosition(aside().querySelector(".band-enter")!) &
					Node.DOCUMENT_POSITION_FOLLOWING) !==
				0,
		};
		press("Send now");
		const sent = state();

		const stopping = () => (
		{
			...state(),
			aborted: requests.map(({signal}) => signal.aborted),
		});
		type("four");
		press("Send");
		vi.setSystemTime(10_499);
		press("Stop");
		const doubleClicked = stopping();
		vi.setSystemTime(10_500);
		press("Stop");
		await waitFor(() =>
		{
			expect(requests).toHaveLength(3);
		});
		const stopped = stopping();
		vi.setSystemTime(10_999);
		press("Stop");
		await act(async () => Promise.resolve());
		const stopDoubleClicked = stopping();
		vi.setSystemTime(11_000);
		press("Stop");
		await waitFor(() =>
		{
			expect(face()).toBe("Send");
		});

		const band = ["Edit in composer", "Remove from queue"];
		const idle =
		{
			draft: "",
			caret: 0,
			focused: true,
			face: "Stop",
			announced: "",
			buttons: [],
		};
		expect(
			{
				working,
				queued,
				drafting,
				edited,
				requeued,
				removed,
				collapsed,
				rowEdited,
				takenBack,
				cleared,
				failed,
				sent,
				doubleClicked,
				stopped,
				stopDoubleClicked,
				stoppedAgain: stopping(),
				requests: requests.map(({question}) => question),
			},
		).toStrictEqual(
			{
				working: idle,
				queued:
				{
					...idle,
					announced: "1 message queued",
					buttons: band,
				},
				drafting:
				{
					...idle,
					draft: "my draft",
					caret: 8,
					face: "Send",
					announced: "1 message queued",
					buttons: band,
				},
				edited:
				{
					...idle,
					draft: "one\n\nmy draft",
					caret: 13,
					face: "Send",
				},
				requeued:
				{
					...idle,
					announced: "1 message queued",
					buttons: band,
				},
				removed: idle,
				collapsed:
				{
					...idle,
					announced: "2 messages queued",
					buttons: ["2 messages queuedNext: one"],
				},
				rowEdited:
				{
					...idle,
					draft: "two",
					caret: 3,
					face: "Send",
					announced: "1 message queued",
					buttons: band,
				},
				takenBack:
				{
					...idle,
					draft: "two",
					caret: 3,
					face: "Send",
					announced: "1 message queued",
					buttons: band,
				},
				cleared: idle,
				failed:
				{
					...idle,
					face: "Send",
					announced: "1 message queued",
					buttons: ["Send now", ...band],
					alertThenBand: true,
				},
				sent: idle,
				doubleClicked:
				{
					...idle,
					announced: "1 message queued",
					buttons: band,
					aborted: [false, false],
				},
				stopped:
				{
					...idle,
					aborted: [false, true, false],
				},
				stopDoubleClicked:
				{
					...idle,
					aborted: [false, true, false],
				},
				stoppedAgain:
				{
					...idle,
					face: "Send",
					aborted: [false, true, true],
				},
				requests: ["Where is config?", "three", "four"],
			},
		);
	});

	it("walks its own questions with ↑ and ↓, and restores the draft on Escape without stopping the answer or closing", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Promise.resolve(ndjsonResponse([textDelta("An answer.")]))),
		);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		for (const question of ["older", "newer\nlines", "newer\nlines"])
		{
			await act(async () => askSideChat(SESSION_ID, question));
		}
		const requests = holdAnswers();
		const input = screen.getByRole<HTMLTextAreaElement>(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		const type = (value: string) =>
		{
			fireEvent.change(
				input,
				{
					target:
					{
						value,
					},
				},
			);
		};
		const press = (key: string, init: KeyboardEventInit = {}) =>
		{
			// False when the box took the key from the caret.
			const passed = fireEvent.keyDown(
				input,
				{
					key,
					...init,
				},
			);
			return [input.value, input.selectionStart, passed];
		};

		type("my draft");
		const walk = [
			press(
				"ArrowUp",
				{
					shiftKey: true,
				},
			),
			press(
				"ArrowUp",
				{
					isComposing: true,
				},
			),
			press("ArrowDown"),
			press("ArrowUp"),
			press("ArrowUp"),
			press("ArrowUp"),
			press("ArrowDown"),
			press("ArrowDown"),
		];

		press("ArrowUp");
		press("ArrowUp");
		press("Enter");
		press("ArrowUp");
		const escaped =
		{
			box: press("Escape"),
			open: getSideChat(SESSION_ID).open,
			aborted: requests.map(({question, signal}) => [question, signal.aborted]),
		};

		// Sending ends the walk: the recalled text taken back from the queue is a draft of its own.
		press("ArrowUp");
		press("Enter");
		const takenBack = press("ArrowUp");
		press("Escape");
		const stopped =
		{
			draft: input.value,
			aborted: requests.map(({signal}) => signal.aborted),
		};

		// Typing ends it too, so Escape closes the side chat.
		type("");
		await waitFor(() =>
		{
			expect(getSideChat(SESSION_ID).entries.at(-1)?.status).toBe("stopped");
		});
		press("ArrowUp");
		type("older, edited");
		press("Escape");

		expect(
			{
				walk,
				escaped,
				takenBack,
				stopped,
				open: getSideChat(SESSION_ID).open,
			},
		).toStrictEqual(
			{
				walk: [
					["my draft", 8, true],
					["my draft", 8, true],
					["my draft", 8, true],
					["newer\nlines", 0, false],
					["older", 0, false],
					["older", 0, true],
					["newer\nlines", 11, false],
					["my draft", 8, false],
				],
				escaped:
				{
					box: ["", 0, false],
					open: true,
					aborted: [["older", false]],
				},
				takenBack: ["older", 5, false],
				stopped:
				{
					draft: "older",
					aborted: [true],
				},
				open: false,
			},
		);
	});

	it.each(["/clear", "/RESET now", "/new"])("clears the thread instead of asking when %s is sent", async (command) =>
	{
		const fetchMock = vi.fn<typeof fetch>(async () => Promise.resolve(ndjsonResponse([textDelta("An answer.")])));
		vi.stubGlobal("fetch", fetchMock);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		await act(async () => askSideChat(SESSION_ID, "What does load() do?"));
		const input = screen.getByRole(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);

		fireEvent.change(
			input,
			{
				target:
				{
					value: command,
				},
			},
		);
		const sendButton = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);
		sendButton.focus();
		fireEvent.click(sendButton);

		expect(
			{
				fetches: fetchMock.mock.calls.length,
				entries: getSideChat(SESSION_ID).entries,
				draft: (input as HTMLTextAreaElement).value,
				focused: document.activeElement === input,
			},
		).toStrictEqual(
			{
				fetches: 1,
				entries: [],
				draft: "",
				focused: true,
			},
		);
	});

	it("sends /clearly as a question", async () =>
	{
		const fetchMock = vi.fn<typeof fetch>(async () => Promise.resolve(ndjsonResponse([textDelta("An answer.")])));
		vi.stubGlobal("fetch", fetchMock);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		const input = screen.getByRole(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		fireEvent.change(
			input,
			{
				target:
				{
					value: "/clearly",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);
		await screen.findByText("An answer.");
		expect(getSideChat(SESSION_ID).entries.map((entry) => entry.question)).toStrictEqual(["/clearly"]);
	});

	it("switches the placeholder to Follow up… once there is an answer, and Clear resets it", async () =>
	{
		const fetchMock = vi.fn<typeof fetch>(async () =>
			Promise.resolve(
				ndjsonResponse([
					textDelta("It parses "),
					textDelta("the config."),
					{
						type: "result",
						subtype: "success",
						is_error: false,
						result: "It parses the config.",
					},
				]),
			),
		);
		vi.stubGlobal("fetch", fetchMock);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});

		const input = screen.getByRole(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		expect(input.getAttribute("placeholder")).toBe("Ask a quick question…");
		expect(
			screen.queryByRole(
				"button",
				{
					name: "Clear side chat",
				},
			),
		).toBeNull();

		fireEvent.change(
			input,
			{
				target:
				{
					value: "What does load() do?",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);

		await screen.findByText("It parses the config.");
		expect(fetchMock.mock.calls).toEqual([
			[
				"/api/side-chat",
				expect.objectContaining(
					{
						method: "POST",
						body: JSON.stringify(
							{
								sessionId: SESSION_ID,
								messages: [],
								question: "What does load() do?",
							},
						),
					},
				),
			],
		]);
		expect(input.getAttribute("placeholder")).toBe("Follow up…");
		expect(
			screen.getByRole(
				"button",
				{
					name: "Copy",
				},
			),
		).toBeTruthy();
		expect(
			screen.getByRole(
				"button",
				{
					name: "Branch to new chat",
				},
			),
		).toBeTruthy();

		const clear = screen.getByRole(
			"button",
			{
				name: "Clear side chat",
			},
		);
		expect(
			[clear, screen.getByLabelText("Close side chat")].map((button) => cdsButtonAnatomy(button)),
		).toStrictEqual([
			restingCdsButton("ghost", "", "default", undefined, true),
			restingCdsButton("ghost", "", "default", undefined, true),
		]);
		clear.focus();
		fireEvent.click(clear);
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Side chat prompt");
		expect(screen.queryByText("It parses the config.")).toBeNull();
		expect(input.getAttribute("placeholder")).toBe("Ask a quick question…");
	});

	it("renders answers as markdown", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Promise.resolve(ndjsonResponse([textDelta("Use **load()**:\n\n- reads `config.ts`")]))),
		);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});

		await act(async () => askSideChat(SESSION_ID, "How?"));

		expect([within(aside()).getByText("load()").tagName, within(aside()).getByText("config.ts").tagName]).toEqual([
			"STRONG",
			"CODE",
		]);
	});

	it("gives each answer a toolbar, always visible on the last one only, that copies its prose and adds it to a mounted composer", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi
				.fn<typeof fetch>()
				.mockResolvedValueOnce(ndjsonResponse([textDelta("First answer.")]))
				.mockResolvedValueOnce(ndjsonResponse([textDelta("Second **answer**.")])),
		);
		const write = vi.fn<
			(
				items:
				{
					parts: Record<string, Blob>;
				}[],
			) => Promise<void>
		>(async () => Promise.resolve());
		vi.stubGlobal(
			"ClipboardItem",
			class
			{
				constructor(readonly parts: Record<string, Blob>)
				{
				}
			},
		);
		Object.defineProperty(
			navigator,
			"clipboard",
			{
				configurable: true,
				value:
				{
					write,
				},
			},
		);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		await act(async () => askSideChat(SESSION_ID, "First?"));
		await act(async () => askSideChat(SESSION_ID, "Second?"));
		const toolbars = () =>
			within(aside())
				.getAllByRole(
					"toolbar",
					{
						name: "Message actions",
					},
				)
				.map((toolbar) => (
				{
					labels: [...toolbar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
					alwaysVisible: toolbar.hasAttribute("data-always-visible"),
				}));
		const withoutComposer = toolbars();

		const focus = vi.fn<() => void>();
		let unregister = () =>
		{
		};
		act(() =>
		{
			unregister = registerComposer(
				SESSION_ID,
				{
					insertText: () => undefined,
					focus,
				},
			);
		});
		const withComposer = toolbars();
		fireEvent.click(
			within(aside())
				.getAllByRole(
					"button",
					{
						name: "Add to main prompt",
					},
				)
				.at(-1)!,
		);
		const chips = getContextChips(SESSION_ID);
		const toast = await screen.findByText("Attached as context.");
		await act(async () =>
		{
			fireEvent.click(
				within(aside())
					.getAllByRole(
						"button",
						{
							name: "Copy",
						},
					)
					.at(-1)!,
			);
			await Promise.resolve();
		});
		const copied = await Promise.all(
			Object.entries(write.mock.calls[0]![0][0]!.parts).map(async ([type, blob]) => [type, await readBlob(blob)]),
		);
		act(() =>
		{
			for (const chip of chips) removeContextChip(SESSION_ID, chip.id);
			unregister();
		});
		Reflect.deleteProperty(navigator, "clipboard");

		expect(
			{
				withoutComposer,
				withComposer,
				chips: chips.map(({id: _id, ...chip}) => chip),
				focused: focus.mock.calls.length,
				toast: toast.textContent,
				copied,
			},
		).toStrictEqual(
			{
				withoutComposer: [
					{
						labels: ["Copy", "Branch to new chat"],
						alwaysVisible: false,
					},
					{
						labels: ["Copy", "Branch to new chat"],
						alwaysVisible: true,
					},
				],
				withComposer: [
					{
						labels: ["Copy", "Add to main prompt", "Branch to new chat"],
						alwaysVisible: false,
					},
					{
						labels: ["Copy", "Add to main prompt", "Branch to new chat"],
						alwaysVisible: true,
					},
				],
				chips: [
					{
						kind: "excerpt",
						text: "Second **answer**.",
					},
				],
				focused: 1,
				toast: "Attached as context.",
				copied: [
					["text/plain", "Second **answer**."],
					["text/html", "<p>Second <strong>answer</strong>.</p>"],
				],
			},
		);
	});

	it("sends earlier Q/A pairs with a follow-up", async () =>
	{
		const fetchMock = vi
			.fn<(url: string, init: RequestInit) => Promise<Response>>()
			.mockResolvedValueOnce(ndjsonResponse([textDelta("First answer.")]))
			.mockResolvedValueOnce(ndjsonResponse([textDelta("Second answer.")]));
		vi.stubGlobal("fetch", fetchMock);

		await askSideChat(SESSION_ID, "First?");
		await askSideChat(SESSION_ID, "Second?");

		expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string)).toEqual(
			{
				sessionId: SESSION_ID,
				messages: [
					{
						q: "First?",
						a: "First answer.",
					},
				],
				question: "Second?",
			},
		);
		expect(
			getSideChat(SESSION_ID).entries.map(({question, answer, status}) => (
			{
				question,
				answer,
				status,
			})),
		).toEqual([
			{
				question: "First?",
				answer: "First answer.",
				status: "done",
			},
			{
				question: "Second?",
				answer: "Second answer.",
				status: "done",
			},
		]);
	});

	it("shows server errors in an alert above the composer, which Dismiss or the next question removes", async () =>
	{
		const longError = `Request failed\n${"x".repeat(20)}`;
		const responses = [
			Response.json(
				{
					error: "Could not determine project directory for session",
				},
				{
					status: 404,
				},
			),
			Response.json(
				{
					error: longError,
				},
				{
					status: 500,
				},
			),
			ndjsonResponse([]),
			ndjsonResponse([textDelta("An answer.")]),
		];
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
			{
				const response = responses.shift();
				if (response === undefined) throw new Error("Unexpected fetch");
				return Promise.resolve(response);
			}),
		);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});

		await act(async () => askSideChat(SESSION_ID, "One?"));
		const notFound =
		{
			failures: failures(),
			line: workingLine(),
		};
		fireEvent.click(
			within(aside()).getByRole(
				"button",
				{
					name: "Dismiss",
				},
			),
		);
		const dismissed =
		{
			failures: failures(),
			focused: document.activeElement?.getAttribute("aria-label"),
		};
		await act(async () => askSideChat(SESSION_ID, "Two?"));
		const long = failures();
		await act(async () => askSideChat(SESSION_ID, "Three?"));
		const noAnswer = failures();
		await act(async () => askSideChat(SESSION_ID, "Four?"));

		expect(
			{
				notFound,
				dismissed,
				long,
				noAnswer,
				answered: failures(),
				statuses: getSideChat(SESSION_ID).entries.map((entry) => entry.status),
			},
		).toStrictEqual(
			{
				notFound:
				{
					failures:
					{
						alerts: [
							{
								text: "Could not determine project directory for session ",
								inThread: false,
							},
						],
						threadCards: 0,
						threadMarkers: [],
						details: [],
						questions: ["One?"],
					},
					line:
					{
						working: "false",
						status: "",
					},
				},
				dismissed:
				{
					failures:
					{
						alerts: [],
						threadCards: 0,
						threadMarkers: [],
						details: [],
						questions: ["One?"],
					},
					focused: "Side chat prompt",
				},
				long:
				{
					alerts: [
						{
							text: "Couldn’t get an answer ",
							inThread: false,
						},
					],
					threadCards: 0,
					threadMarkers: [],
					details: [],
					questions: ["One?", "Two?"],
				},
				noAnswer:
				{
					alerts: [
						{
							text: "No answer yet. Send a message in the main chat first, then ask again. ",
							inThread: false,
						},
					],
					threadCards: 0,
					threadMarkers: [],
					details: [],
					questions: ["One?", "Two?", "Three?"],
				},
				answered:
				{
					alerts: [],
					threadCards: 0,
					threadMarkers: [],
					details: [],
					questions: ["One?", "Two?", "Three?", "Four?"],
				},
				statuses: ["stopped", "stopped", "stopped", "done"],
			},
		);
	});

	it("draws an API error answer as a card in the thread, then as a settled row once another turn follows", async () =>
	{
		const responses = [
			ndjsonResponse([
				{
					type: "result",
					is_error: true,
					result: "API Error: 529 Overloaded",
				},
			]),
			ndjsonResponse([textDelta("An answer.")]),
		];
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
			{
				const response = responses.shift();
				if (response === undefined) throw new Error("Unexpected fetch");
				return Promise.resolve(response);
			}),
		);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});

		await act(async () => askSideChat(SESSION_ID, "One?"));
		const failed =
		{
			failures: failures(),
			line: workingLine(),
		};
		await act(async () => askSideChat(SESSION_ID, "Two?"));

		expect(
			{
				failed,
				settled: failures(),
			},
		).toStrictEqual(
			{
				failed:
				{
					failures:
					{
						alerts: [],
						threadCards: 1,
						threadMarkers: [],
						details: ["API Error: 529 Overloaded"],
						questions: ["One?"],
					},
					line:
					{
						working: "false",
						status: "",
					},
				},
				settled:
				{
					alerts: [],
					threadCards: 0,
					threadMarkers: ["Couldn’t get an answerView details"],
					details: [],
					questions: ["One?", "Two?"],
				},
			},
		);
	});

	it("labels tool use while the answer is pending", async () =>
	{
		let finish: () => void = () =>
		{
		};
		const stream = new ReadableStream<Uint8Array>(
			{
				start(controller)
				{
					const encoder = new TextEncoder();
					controller.enqueue(
						encoder.encode(
							`${JSON.stringify(
								{
									type: "assistant",
									message:
									{
										content: [
											{
												type: "tool_use",
												name: "Read",
												input:
												{
													file_path: "/repo/src/config.ts",
												},
											},
										],
									},
								},
							)}\n`,
						),
					);
					finish = () =>
					{
						controller.enqueue(encoder.encode(`${JSON.stringify(textDelta("In src/config.ts."))}\n`));
						controller.close();
					};
				},
			},
		);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Promise.resolve(
					new Response(
						stream,
						{
							status: 200,
						},
					),
				),
			),
		);
		const {unmount} = renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});

		let pending: Promise<void> = Promise.resolve();
		act(() =>
		{
			pending = askSideChat(SESSION_ID, "Where is config?");
		});

		await screen.findByText("Reading config.ts");
		const reading = workingLine();
		await act(async () =>
		{
			finish();
			await pending;
		});
		const answered = workingLine();
		unmount();
		renderSideChat();

		expect(
			{
				reading,
				answered,
				remounted: workingLine(),
			},
		).toStrictEqual(
			{
				reading:
				{
					working: "true",
					status: "Reading config.ts",
				},
				answered:
				{
					working: "false",
					status: "Side chat: Claude finished the response",
				},
				remounted:
				{
					working: "false",
					status: "",
				},
			},
		);
	});

	it("branches an answer into a titled fork, under the name the side chat was given, and navigates to it", async () =>
	{
		const fetchMock = vi
			.fn<(url: string, init: RequestInit) => Promise<Response>>()
			.mockResolvedValueOnce(ndjsonResponse([textDelta("An answer.")]))
			.mockResolvedValueOnce(
				ndjsonResponse([
					{
						type: "system",
						subtype: "init",
						session_id: "session-fork-200",
					},
					textDelta("Forked answer."),
					{
						type: "result",
						is_error: false,
						session_id: "session-fork-200",
					},
				]),
			)
			.mockResolvedValueOnce(
				Response.json(
					{
						customTitle: "btw: Why?",
						title: "btw: Why?",
					},
				),
			);
		vi.stubGlobal("fetch", fetchMock);
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		await act(async () => askSideChat(SESSION_ID, "Why?"));

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Branch to new chat",
				},
			),
		);

		await waitFor(() =>
		{
			expect(navigate).toHaveBeenCalled();
		});
		expect(fetchMock.mock.calls.slice(1).map(([url, init]) => [url, init.method, init.body])).toEqual([
			[
				"/api/chat",
				"POST",
				JSON.stringify(
					{
						sessionId: SESSION_ID,
						prompt: "Why?",
					},
				),
			],
			[
				"/api/sessions/session-fork-200/title",
				"PUT",
				JSON.stringify(
					{
						title: "btw: Why?",
					},
				),
			],
		]);
		expect(navigate.mock.calls).toEqual([
			[
				{
					to: "/session/$id",
					params:
					{
						id: "session-fork-200",
					},
				},
			],
		]);

		fetchMock
			.mockResolvedValueOnce(
				ndjsonResponse([
					{
						type: "result",
						is_error: false,
						session_id: "session-fork-201",
					},
				]),
			)
			.mockResolvedValueOnce(Response.json({}));
		await act(async () =>
		{
			renameSideChat(SESSION_ID, " Naming ");
			await branchSideChatEntry(SESSION_ID, getSideChat(SESSION_ID).entries[0]!.id);
		});
		expect(fetchMock.mock.calls.slice(4).map(([url, init]) => [url, init.body])).toEqual([
			[
				"/api/sessions/session-fork-201/title",
				JSON.stringify(
					{
						title: "Naming",
					},
				),
			],
		]);
	});

	it("offers Undo for a closed side chat only on its own session's page, like upstream", async () =>
	{
		const otherId = "session-side-chat-101";
		const page = (sessionId: string | null) => (
			<ToastProvider>
				{sessionId !== null && <SideChat key={sessionId} sessionId={sessionId} messageCount={12} />}
			</ToastProvider>
		);
		const state = () => (
		{
			toasts: screen.queryAllByText(/^Closed \d+ side chat/).map((title) => title.textContent),
			drafts: [getSideChat(SESSION_ID).draft, getSideChat(otherId).draft],
		});
		const closeWithDraft = (sessionId: string, draft: string) =>
		{
			act(() =>
			{
				openSideChat(sessionId);
				setSideChatDraft(sessionId, draft);
			});
			fireEvent.click(screen.getByLabelText("Close side chat"));
		};
		const undo = async () =>
		{
			await act(async () => undoSessions());
		};
		const {rerender} = render(page(SESSION_ID));

		closeWithDraft(SESSION_ID, "first draft");
		const closed = state();
		rerender(page(null));
		await undo();
		const away = state();
		rerender(page(otherId));
		closeWithDraft(otherId, "second draft");
		const other = state();
		await undo();
		const otherUndone = state();
		rerender(page(SESSION_ID));
		const back = state();
		await undo();

		expect(
			{
				closed,
				away,
				other,
				otherUndone,
				back,
				undone: state(),
			},
		).toStrictEqual(
			{
				closed:
				{
					toasts: ["Closed 1 side chat"],
					drafts: ["", ""],
				},
				away:
				{
					toasts: [],
					drafts: ["", ""],
				},
				other:
				{
					toasts: ["Closed 1 side chat"],
					drafts: ["", ""],
				},
				otherUndone:
				{
					toasts: [],
					drafts: ["", "second draft"],
				},
				back:
				{
					toasts: ["Closed 1 side chat"],
					drafts: ["", "second draft"],
				},
				undone:
				{
					toasts: [],
					drafts: ["first draft", "second draft"],
				},
			},
		);
	});
});

describe("openSideChatWithContext", () =>
{
	it("opens the side chat with an excerpt row in the composer card, focuses the input, and draws the sent question as one folding bubble led by the quote", async () =>
	{
		const fetchMock = vi.fn<typeof fetch>(async () => Promise.resolve(ndjsonResponse([textDelta("Crabs :tada:")])));
		vi.stubGlobal("fetch", fetchMock);
		vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1000);
		renderSideChat();
		const elsewhere = document.createElement("button");
		document.body.append(elsewhere);
		onTestFinished(() =>
		{
			elsewhere.remove();
		});
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		elsewhere.focus();

		act(() =>
		{
			openSideChatWithContext(SESSION_ID, "Hermit crabs\nlive in shells");
		});

		const input = screen.getByRole(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		const card = aside().querySelector("[data-cds=ChatComposer] > [data-composer-card]");
		const sendVariant = () =>
			within(aside())
				.getByRole(
					"button",
					{
						name: "Send",
					},
				)
				.getAttribute("data-cds-variant");
		expect(
			{
				open: aside().hasAttribute("data-open"),
				rows: [...(card?.firstElementChild?.querySelectorAll("[data-variant=row]") ?? [])].map((row) => (
				{
					name: row.querySelector("[data-cds=CardLink]")?.textContent,
					quote: row.querySelector("blockquote")?.textContent,
				})),
				badges: aside().querySelectorAll('[data-cds="Badge"]').length,
				layout: promptLayout(input),
				send: sendVariant(),
				focused: document.activeElement === input,
				placeholder: input.getAttribute("placeholder"),
			},
		).toStrictEqual(
			{
				open: true,
				rows: [
					{
						name: "Excerpt, Hermit crabs",
						quote: "Hermit crabs\nlive in shells",
					},
				],
				badges: 0,
				layout: "buttons below",
				send: "ghost",
				focused: true,
				placeholder: "Ask a quick question…",
			},
		);

		// The same text again keeps one row and asks for focus again; different text adds a row.
		const waiting = () => (
		{
			texts: getSideChat(SESSION_ID).excerpts.map(({text}) => text),
			focused: document.activeElement === input,
		});
		elsewhere.focus();
		act(() =>
		{
			openSideChatWithContext(SESSION_ID, "Hermit crabs\nlive in shells");
		});
		expect(waiting()).toStrictEqual(
			{
				texts: ["Hermit crabs\nlive in shells"],
				focused: true,
			},
		);
		act(() =>
		{
			openSideChatWithContext(SESSION_ID, "Lobsters");
		});
		expect(waiting()).toStrictEqual(
			{
				texts: ["Hermit crabs\nlive in shells", "Lobsters"],
				focused: true,
			},
		);
		fireEvent.click(
			within(aside()).getByRole(
				"button",
				{
					name: "Remove Excerpt, Lobsters",
				},
			),
		);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "What does `molt()` do?",
				},
			},
		);
		expect(sendVariant()).toBe("brand");
		const send = within(aside()).getByRole(
			"button",
			{
				name: "Send",
			},
		);
		act(() =>
		{
			send.focus();
		});
		fireEvent.click(send);
		expect(document.activeElement).toBe(input);
		await screen.findByText("Crabs 🎉");

		const thread = within(aside()).getByRole(
			"group",
			{
				name: "Chat messages",
			},
		);
		expect(
			{
				body: JSON.parse(fetchMock.mock.calls[0]![1]!.body as string) as unknown,
				pendingExcerpts: getSideChat(SESSION_ID).excerpts,
				headings: [...thread.querySelectorAll("h3")].map((heading) => heading.textContent),
				bubbles: [...thread.querySelectorAll('[data-cds="UserMessage"]')].map((message) => (
				{
					excerptLabels: [...message.querySelectorAll('[data-cds="MessageAttachmentsQuote"] > .sr-only')].map(
						(label) => label.textContent,
					),
					quotes: [...message.querySelectorAll(".user-message-bubble blockquote")].map(
						(quote) => quote.textContent,
					),
					code: [...message.querySelectorAll(".user-message-bubble code")].map((code) => code.textContent),
					buttons: [...message.querySelectorAll(".user-message-bubble > button")].map(
						(button) => button.textContent,
					),
				})),
				answers: [...thread.querySelectorAll('[data-cds="AssistantMessage"] article')].map((answer) =>
					answer.textContent.trim(),
				),
				listItems: within(aside()).queryAllByRole("listitem").length,
				tiles: aside().querySelectorAll('[data-cds="MessageAttachments"], [data-cds="Badge"]').length,
			},
		).toStrictEqual(
			{
				body:
				{
					sessionId: SESSION_ID,
					messages: [],
					question: "<!-- attach -->\n> Hermit crabs\n> live in shells\n\nWhat does `molt()` do?",
				},
				pendingExcerpts: [],
				headings: ["You said: What does `molt()` do?", "Claude responded: Crabs :tada:"],
				bubbles: [
					{
						excerptLabels: ["Excerpt, Hermit crabs"],
						quotes: ["Hermit crabs\nlive in shells"],
						code: ["molt()"],
						buttons: ["Show more"],
					},
				],
				answers: ["Crabs 🎉"],
				listItems: 0,
				tiles: 0,
			},
		);
	});

	it.each([
		[
			"its remove button",
			() =>
			{
				fireEvent.click(
					within(aside()).getByRole(
						"button",
						{
							name: "Remove Excerpt, Hermit crabs",
						},
					),
				);
			},
		],
		[
			"Delete on its row",
			() =>
			{
				const link = excerptLink();
				act(() =>
				{
					link.focus();
				});
				fireEvent.keyDown(
					link,
					{
						key: "Delete",
					},
				);
			},
		],
	])("removes a pending excerpt with %s, and focuses the prompt", (_name, remove) =>
	{
		renderSideChat();
		act(() =>
		{
			openSideChatWithContext(SESSION_ID, "Hermit crabs");
		});

		remove();

		expect(
			{
				excerpts: getSideChat(SESSION_ID).excerpts,
				focused: document.activeElement?.getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				excerpts: [],
				focused: "Side chat prompt",
			},
		);
	});

	it("shows a pending excerpt's full text in the preview dialog, which Escape closes without closing the side chat", async () =>
	{
		renderSideChat();
		act(() =>
		{
			openSideChatWithContext(SESSION_ID, "Hermit crabs\nlive in shells");
		});

		fireEvent.click(excerptLink());
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Excerpt",
			},
		);
		const quote = dialog.querySelector("blockquote")?.textContent;
		fireEvent.keyDown(
			dialog,
			{
				key: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		expect(
			{
				quote,
				open: getSideChat(SESSION_ID).open,
				excerpts: getSideChat(SESSION_ID).excerpts.length,
			},
		).toStrictEqual(
			{
				quote: "Hermit crabs\nlive in shells",
				open: true,
				excerpts: 1,
			},
		);
	});

	it("moves the buttons under text that wraps, and keeps them there until the box is empty", () =>
	{
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		const input = screen.getByRole(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		// jsdom lays nothing out: a 21px line in the box's 8px of padding, on one line or two.
		input.style.lineHeight = "21px";
		const scrollHeight = vi.spyOn(input, "scrollHeight", "get");
		const type = (value: string, lines: number) =>
		{
			scrollHeight.mockReturnValue(8 + 21 * lines);
			fireEvent.change(
				input,
				{
					target:
					{
						value,
					},
				},
			);
			return promptLayout(input);
		};

		expect([
			type("One line", 1),
			type("Two lines", 2),
			type("One again", 1),
			type("", 1),
			type("New", 1),
		]).toStrictEqual(["buttons beside", "buttons below", "buttons below", "buttons beside", "buttons beside"]);
	});

	it("focuses the prompt on a click in the card outside a button", () =>
	{
		renderSideChat();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		const input = screen.getByRole(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		act(() =>
		{
			input.blur();
		});
		fireEvent.click(input.closest("[data-composer-card]")!);
		expect(document.activeElement).toBe(input);
	});
});

describe("closeSideChat", () =>
{
	// Most of these tests render no side chat, which is what shows its session's offers.
	beforeEach(() => showUndoPlace(SESSION_ID));

	it("discards the thread and pending excerpts but keeps the mode, and Undo brings them back, like upstream", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Promise.resolve(ndjsonResponse([textDelta("An answer.")]))),
		);
		openSideChat(SESSION_ID);
		setSideChatMode(SESSION_ID, "docked");
		await askSideChat(SESSION_ID, "What does load() do?");
		openSideChatWithContext(SESSION_ID, "x");
		setSideChatDraft(SESSION_ID, "And what does");
		renameSideChat(SESSION_ID, "Naming");
		const before = getSideChat(SESSION_ID);

		closeSideChat(SESSION_ID);

		expect(getSideChat(SESSION_ID)).toEqual(
			{
				open: false,
				mode: "docked",
				covered: false,
				focusAsked: false,
				entries: [],
				excerpts: [],
				queue: [],
				draft: "",
				error: null,
			},
		);
		expect(sessionUndoNotice()).toStrictEqual(
			{
				kind: "close_side_chat",
				count: 1,
			},
		);

		await undoSessions();
		expect(getSideChat(SESSION_ID)).toStrictEqual(
			{
				...before,
				focusAsked: true,
			},
		);
		expect(sessionUndoNotice()).toBeNull();
	});

	it("joins every closed side chat with the one started since, oldest first", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Promise.resolve(ndjsonResponse([textDelta("An answer.")]))),
		);
		const fill = async (label: string, name: string) =>
		{
			await askSideChat(SESSION_ID, `${label} question`);
			openSideChatWithContext(SESSION_ID, "shared excerpt");
			openSideChatWithContext(SESSION_ID, `${label} excerpt`);
			setSideChatDraft(SESSION_ID, `${label} draft`);
			renameSideChat(SESSION_ID, name);
		};
		await fill("first", "First");
		closeSideChat(SESSION_ID);
		await fill("second", "Second");
		closeSideChat(SESSION_ID);
		const notice = sessionUndoNotice();
		await fill("third", "");

		await undoSessions();

		const {entries, excerpts, draft, name} = getSideChat(SESSION_ID);
		expect(
			{
				notice,
				questions: entries.map(({question}) => question),
				excerpts: excerpts.map(({text}) => text),
				draft,
				name,
			},
		).toStrictEqual(
			{
				notice:
				{
					kind: "close_side_chat",
					count: 2,
				},
				questions: ["first question", "second question", "third question"],
				excerpts: ["first excerpt", "second excerpt", "shared excerpt", "third excerpt"],
				draft: "first draft\n\nsecond draft\n\nthird draft",
				name: "Second",
			},
		);
	});

	it("offers no Undo for an empty side chat, a lone excerpt, a blank draft, or /clear", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Promise.resolve(ndjsonResponse([textDelta("An answer.")]))),
		);
		openSideChat(SESSION_ID);
		closeSideChat(SESSION_ID);
		const empty = sessionUndoNotice();
		openSideChatWithContext(SESSION_ID, "x");
		setSideChatDraft(SESSION_ID, "  ");
		closeSideChat(SESSION_ID);
		const excerptOnly = sessionUndoNotice();
		await askSideChat(SESSION_ID, "What does load() do?");
		clearSideChat(SESSION_ID);
		const cleared = sessionUndoNotice();

		expect([empty, excerptOnly, cleared]).toStrictEqual([null, null, null]);
	});

	it("keeps the Undo toast up until Undo, which refills and focuses the box, or Dismiss", async () =>
	{
		vi.useFakeTimers();
		onTestFinished(() =>
		{
			vi.useRealTimers();
		});
		renderSideChat();
		const prompt = () =>
			screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Side chat prompt",
				},
			);
		const press = async (button: HTMLElement) =>
		{
			await act(async () =>
			{
				fireEvent.click(button);
				await Promise.resolve();
			});
		};
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		fireEvent.change(
			prompt(),
			{
				target:
				{
					value: "And what does",
				},
			},
		);

		await press(screen.getByLabelText("Close side chat"));
		act(() =>
		{
			vi.advanceTimersByTime(25_000);
		});
		const shown = screen.queryByText("Closed 1 side chat") !== null;
		await press(screen.getByText("Undo"));
		const undone =
		{
			open: aside().hasAttribute("data-open"),
			draft: prompt().value,
			focused: document.activeElement === prompt(),
			toast: screen.queryByText("Closed 1 side chat"),
		};

		await press(screen.getByLabelText("Close side chat"));
		await press(screen.getByLabelText("Dismiss"));
		act(() =>
		{
			openSideChat(SESSION_ID);
		});

		expect(
			{
				shown,
				undone,
				draftAfterDismiss: prompt().value,
				notice: sessionUndoNotice(),
			},
		).toStrictEqual(
			{
				shown: true,
				undone:
				{
					open: true,
					draft: "And what does",
					focused: true,
					toast: null,
				},
				draftAfterDismiss: "",
				notice: null,
			},
		);
	});

	it("aborts an in-flight answer and sends none of its queue, which Undo brings back as stopped and as the draft", async () =>
	{
		const requests = holdAnswers();
		openSideChat(SESSION_ID);
		const pending = askSideChat(SESSION_ID, "Where is config?");
		openSideChatWithContext(SESSION_ID, "queued excerpt");
		sendSideChat(SESSION_ID, "one");
		sendSideChat(SESSION_ID, "two");
		openSideChatWithContext(SESSION_ID, "waiting excerpt");
		setSideChatDraft(SESSION_ID, "my draft");

		closeSideChat(SESSION_ID);
		await pending;

		expect(
			{
				requests: requests.map(({question, signal}) => [question, signal.aborted]),
				session: getSideChat(SESSION_ID),
			},
		).toStrictEqual(
			{
				requests: [["Where is config?", true]],
				session:
				{
					open: false,
					mode: "docked",
					covered: false,
					focusAsked: false,
					entries: [],
					excerpts: [],
					queue: [],
					draft: "",
					error: null,
				},
			},
		);

		await undoSessions();
		const {entries, excerpts, queue, draft} = getSideChat(SESSION_ID);
		expect(
			{
				entries,
				excerpts: excerpts.map(({text}) => text),
				queue,
				draft,
				requests: requests.length,
			},
		).toStrictEqual(
			{
				entries: [
					{
						id: expect.any(Number),
						question: "Where is config?",
						answer: "",
						status: "stopped",
						startedAt: expect.any(Number),
						interrupted: true,
					},
				],
				excerpts: ["queued excerpt", "waiting excerpt"],
				queue: [],
				draft: "one\n\ntwo\n\nmy draft",
				requests: 1,
			},
		);
	});
});

describe("sendSideChat", () =>
{
	const questions = () => getSideChat(SESSION_ID).entries.map(({question, status}) => [question, status]);
	const queued = () => getSideChat(SESSION_ID).queue.map(({text, excerpts}) => [text, excerpts]);

	it("queues questions while Claude answers and sends them as one when the answer ends or is stopped, but not when it fails", async () =>
	{
		const requests = holdAnswers();
		sendSideChat(SESSION_ID, "Where is config?");
		openSideChatWithContext(SESSION_ID, "first excerpt");
		sendSideChat(SESSION_ID, " one ");
		openSideChatWithContext(SESSION_ID, "second excerpt");
		sendSideChat(SESSION_ID, "two");
		sendSideChat(SESSION_ID, "  ");
		setSideChatDraft(SESSION_ID, "my draft");
		const held =
		{
			questions: questions(),
			queued: queued(),
			waiting: getSideChat(SESSION_ID).excerpts,
		};

		requests[0]!.respond(ndjsonResponse([textDelta("In config.ts.")]));
		await vi.waitFor(() =>
		{
			expect(requests).toHaveLength(2);
		});
		const answered =
		{
			questions: questions(),
			excerpts: getSideChat(SESSION_ID).entries[1]!.excerpts,
			queued: queued(),
			draft: getSideChat(SESSION_ID).draft,
		};

		sendSideChat(SESSION_ID, "three");
		await stopEntry(SESSION_ID, getSideChat(SESSION_ID).entries[1]!.id);
		await vi.waitFor(() =>
		{
			expect(requests).toHaveLength(3);
		});
		const stopped =
		{
			questions: questions(),
			queued: queued(),
		};

		sendSideChat(SESSION_ID, "four");
		requests[2]!.respond(
			Response.json(
				{
					error: "Session not found",
				},
				{
					status: 404,
				},
			),
		);
		await vi.waitFor(() =>
		{
			expect(getSideChat(SESSION_ID).error).toBe("Session not found");
		});
		const failed =
		{
			requests: requests.length,
			queued: queued(),
		};

		sendSideChat(SESSION_ID, "five");
		const resent =
		{
			question: requests[3]!.question,
			queued: queued(),
			error: getSideChat(SESSION_ID).error,
		};

		sendSideChat(SESSION_ID, "six");
		requests[3]!.respond(
			ndjsonResponse([
				{
					type: "result",
					is_error: true,
					result: "API Error: Overloaded",
				},
			]),
		);
		await vi.waitFor(() =>
		{
			expect(getSideChat(SESSION_ID).entries.at(-1)!.status).toBe("error");
		});
		const apiError =
		{
			requests: requests.length,
			queued: queued(),
		};
		flushSideChatQueue(SESSION_ID);

		expect(
			{
				held,
				answered,
				stopped,
				failed,
				resent,
				apiError,
				flushed: requests[4]!.question,
			},
		).toStrictEqual(
			{
				held:
				{
					questions: [["Where is config?", "pending"]],
					queued: [
						["one", ["first excerpt"]],
						["two", ["second excerpt"]],
					],
					waiting: [],
				},
				answered:
				{
					questions: [
						["Where is config?", "done"],
						["one\n\ntwo", "pending"],
					],
					excerpts: ["first excerpt", "second excerpt"],
					queued: [],
					draft: "my draft",
				},
				stopped:
				{
					questions: [
						["Where is config?", "done"],
						["one\n\ntwo", "stopped"],
						["three", "pending"],
					],
					queued: [],
				},
				failed:
				{
					requests: 3,
					queued: [["four", []]],
				},
				resent:
				{
					question: "four\n\nfive",
					queued: [],
					error: null,
				},
				apiError:
				{
					requests: 4,
					queued: [["six", []]],
				},
				flushed: "six",
			},
		);
	});

	it("edits a queued question above the draft, removes one, and drops them all on Clear", async () =>
	{
		const requests = holdAnswers();
		const pending = askSideChat(SESSION_ID, "Where is config?");
		openSideChatWithContext(SESSION_ID, "shared excerpt");
		openSideChatWithContext(SESSION_ID, "queued excerpt");
		for (const question of ["one", "two", "three", "four"]) sendSideChat(SESSION_ID, question);
		openSideChatWithContext(SESSION_ID, "shared excerpt");
		setSideChatDraft(SESSION_ID, "my draft");
		const [one, two, three] = getSideChat(SESSION_ID).queue;

		editQueued(SESSION_ID, one!.id);
		const {draft, excerpts} = getSideChat(SESSION_ID);
		removeQueued(SESSION_ID, two!.id);
		const removed = queued();
		setSideChatDraft(SESSION_ID, "  ");
		editQueued(SESSION_ID, three!.id);
		const overBlank = getSideChat(SESSION_ID).draft;
		clearQueue(SESSION_ID);
		const cleared = queued();
		sendSideChat(SESSION_ID, "five");
		clearSideChat(SESSION_ID);
		await pending;

		expect(
			{
				draft,
				excerpts: excerpts.map(({text}) => text),
				removed,
				overBlank,
				cleared,
				afterClear: [questions(), queued()],
				requests: requests.map(({question, signal}) => [question, signal.aborted]),
			},
		).toStrictEqual(
			{
				draft: "one\n\nmy draft",
				excerpts: ["queued excerpt", "shared excerpt"],
				removed: [
					["three", []],
					["four", []],
				],
				overBlank: "three",
				cleared: [],
				afterClear: [[], []],
				requests: [["Where is config?", true]],
			},
		);
	});
});

describe("useSideChatShortcut", () =>
{
	it("toggles the side chat on the session page", () =>
	{
		renderShortcutProbe(true);
		screen
			.getByRole(
				"button",
				{
					name: "Main chat",
				},
			)
			.focus();
		const event = pressToggle();
		expect([event.defaultPrevented, getSideChat(SESSION_ID).open]).toEqual([true, true]);
		// The side panel showing the side chat is no secondary pane.
		screen
			.getByRole(
				"button",
				{
					name: "Side panel control",
				},
			)
			.focus();
		pressToggle();
		expect(getSideChat(SESSION_ID).open).toBe(false);
	});

	it("declines the key when the session is not found", () =>
	{
		renderShortcutProbe(false);
		const event = pressToggle();
		expect([event.defaultPrevented, getSideChat(SESSION_ID).open]).toEqual([false, false]);
	});

	it("refuses with a toast when focus is in a secondary pane", async () =>
	{
		renderShortcutProbe(true);
		screen
			.getByRole(
				"button",
				{
					name: "Pane control",
				},
			)
			.focus();

		let event: KeyboardEvent | undefined;
		act(() =>
		{
			event = pressToggle();
		});

		expect([event?.defaultPrevented, getSideChat(SESSION_ID).open]).toEqual([true, false]);
		expect((await screen.findByText("Side chat is only available in the primary pane.")).textContent).toBe(
			"Side chat is only available in the primary pane.",
		);
	});
});

describe("handleBtwPrompt", () =>
{
	it("passes ordinary prompts through", () =>
	{
		const toast = vi.fn<(options: ToastOptions) => void>();
		expect(
			handleBtwPrompt(
				"fix the build",
				{
					sessionId: SESSION_ID,
					messageCount: 3,
					toast,
				},
			),
		).toBe(false);
		expect([getSideChat(SESSION_ID).open, toast.mock.calls]).toEqual([false, []]);
	});

	it("opens the side chat for a bare /btw", () =>
	{
		const toast = vi.fn<(options: ToastOptions) => void>();
		expect(
			handleBtwPrompt(
				"/btw",
				{
					sessionId: SESSION_ID,
					messageCount: 3,
					toast,
				},
			),
		).toBe(true);
		expect([getSideChat(SESSION_ID), toast.mock.calls]).toEqual([
			{
				open: true,
				mode: "docked",
				covered: false,
				focusAsked: true,
				entries: [],
				excerpts: [],
				queue: [],
				draft: "",
				error: null,
			},
			[],
		]);
	});

	it("opens the side chat and asks the question, or queues it while Claude answers", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Promise.resolve(ndjsonResponse([textDelta("Yes.")]))),
		);
		for (const prompt of ["/btw is it cached?", "/btw where?"])
			handleBtwPrompt(
				prompt,
				{
					sessionId: SESSION_ID,
					messageCount: 3,
					toast: vi.fn<(options: ToastOptions) => void>(),
				},
			);
		const asked = getSideChat(SESSION_ID).entries.length;
		await waitFor(() =>
		{
			expect(getSideChat(SESSION_ID).entries[1]?.status).toBe("done");
		});
		expect(asked).toBe(1);
		expect(
			getSideChat(SESSION_ID).entries.map(({question, answer}) => (
			{
				question,
				answer,
			})),
		).toEqual([
			{
				question: "is it cached?",
				answer: "Yes.",
			},
			{
				question: "where?",
				answer: "Yes.",
			},
		]);
		expect(getSideChat(SESSION_ID).open).toBe(true);
	});

	it("refuses before the session's first message", () =>
	{
		const toast = vi.fn<(options: ToastOptions) => void>();
		expect(
			handleBtwPrompt(
				"/btw hi",
				{
					sessionId: SESSION_ID,
					messageCount: 0,
					toast,
				},
			),
		).toBe(true);
		expect([getSideChat(SESSION_ID).open, toast.mock.calls]).toEqual([
			false,
			[
				[
					{
						kind: "error",
						message:
							"Side chat is available once this session starts. Send your first message to start it.",
					},
				],
			],
		]);
	});
});
