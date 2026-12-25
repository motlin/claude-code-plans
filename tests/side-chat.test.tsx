// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import type {useNavigate} from "@tanstack/react-router";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";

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
	closeSideChat,
	getSideChat,
	openSideChat,
	openSideChatWithContext,
	renameSideChat,
	resetSideChatStore,
	setSideChatDraft,
	setSideChatMode,
} from "../src/lib/side-chat-store";
import {getContextChips, registerComposer, removeContextChip} from "../src/lib/context-attach";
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
	it("matches /btw with and without a question", () =>
	{
		expect([
			parseBtwCommand("/btw"),
			parseBtwCommand("/btw   what does foo do?"),
			parseBtwCommand("/btw line one\nline two"),
			parseBtwCommand("/btwx"),
			parseBtwCommand("ask /btw later"),
			parseBtwCommand(" /btw"),
		]).toEqual([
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
						name: "Side chat question",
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
				tooltip: openTooltip(trigger).firstChild?.textContent,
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
					name: "Side chat question",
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
				name: "Side chat question",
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
				name: "Side chat question",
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
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);

		expect(
			{
				fetches: fetchMock.mock.calls.length,
				entries: getSideChat(SESSION_ID).entries,
				draft: (input as HTMLTextAreaElement).value,
			},
		).toStrictEqual(
			{
				fetches: 1,
				entries: [],
				draft: "",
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
				name: "Side chat question",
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
				name: "Side chat question",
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

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Clear side chat",
				},
			),
		);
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
					focused: "Side chat question",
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
});

describe("openSideChatWithContext", () =>
{
	it("opens the side chat with an Excerpt tile, focuses the input, and draws the sent question as one folding bubble led by the quote", async () =>
	{
		const fetchMock = vi.fn<typeof fetch>(async () => Promise.resolve(ndjsonResponse([textDelta("Crabs.")])));
		vi.stubGlobal("fetch", fetchMock);
		vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1000);
		renderSideChat();

		act(() =>
		{
			openSideChatWithContext(SESSION_ID, "Hermit crabs\nlive in shells");
		});

		const input = screen.getByRole(
			"textbox",
			{
				name: "Side chat question",
			},
		);
		const tiles = within(aside()).getAllByRole(
			"blockquote",
			{
				hidden: true,
			},
		);
		expect(
			{
				open: aside().hasAttribute("data-open"),
				tiles: tiles.map((tile) => tile.textContent),
				badges: [...aside().querySelectorAll('[data-cds="Badge"]')].map((badge) => badge.textContent),
				focused: document.activeElement === input,
				placeholder: input.getAttribute("placeholder"),
			},
		).toStrictEqual(
			{
				open: true,
				tiles: ["Hermit crabs live in shells"],
				badges: ["Excerpt"],
				focused: true,
				placeholder: "Ask a quick question…",
			},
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
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);
		await screen.findByText("Crabs.");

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
				headings: ["You said: What does `molt()` do?", "Claude responded: Crabs."],
				bubbles: [
					{
						excerptLabels: ["Excerpt, Hermit crabs"],
						quotes: ["Hermit crabs\nlive in shells"],
						code: ["molt()"],
						buttons: ["Show more"],
					},
				],
				answers: ["Crabs."],
				listItems: 0,
				tiles: 0,
			},
		);
	});

	it("removes a pending excerpt with its remove button", () =>
	{
		renderSideChat();
		act(() =>
		{
			openSideChatWithContext(SESSION_ID, "Hermit crabs");
		});

		fireEvent.click(
			within(aside()).getByRole(
				"button",
				{
					name: "Remove Hermit crabs",
				},
			),
		);

		expect(getSideChat(SESSION_ID).excerpts).toStrictEqual([]);
	});
});

describe("closeSideChat", () =>
{
	it("discards the thread and pending excerpts but keeps the mode, like upstream", async () =>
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

		closeSideChat(SESSION_ID);

		expect(getSideChat(SESSION_ID)).toEqual(
			{
				open: false,
				mode: "docked",
				covered: false,
				entries: [],
				excerpts: [],
				draft: "",
				error: null,
			},
		);
	});

	it("aborts an in-flight answer", async () =>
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
		openSideChat(SESSION_ID);
		const pending = askSideChat(SESSION_ID, "Where is config?");

		closeSideChat(SESSION_ID);
		await pending;

		expect(
			{
				aborted: signals.map((signal) => signal.aborted),
				session: getSideChat(SESSION_ID),
			},
		).toEqual(
			{
				aborted: [true],
				session:
				{
					open: false,
					mode: "docked",
					covered: false,
					entries: [],
					excerpts: [],
					draft: "",
					error: null,
				},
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
				entries: [],
				excerpts: [],
				draft: "",
				error: null,
			},
			[],
		]);
	});

	it("opens the side chat and asks the question", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Promise.resolve(ndjsonResponse([textDelta("Yes.")]))),
		);
		handleBtwPrompt(
			"/btw is it cached?",
			{
				sessionId: SESSION_ID,
				messageCount: 3,
				toast: vi.fn<(options: ToastOptions) => void>(),
			},
		);
		await waitFor(() =>
		{
			expect(getSideChat(SESSION_ID).entries[0]?.status).toBe("done");
		});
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
