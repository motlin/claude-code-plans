// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";

vi.mock("@tanstack/react-router", () => (
{
	useNavigate: () => vi.fn<() => Promise<void>>(),
}));

import {TileHost} from "../src/components/panes/tile-host";
import {SideChat} from "../src/components/side-chat";
import {preloadSideChatPanel} from "../src/components/side-chat-panel-module";
import {ToastProvider} from "../src/components/toast";
import {lastInputSeams} from "../src/lib/last-input";
import
{
	askSideChat,
	clearSideChat,
	closeSideChat,
	getSideChat,
	openSideChat,
	resetSideChatStore,
	setSideChatMode,
	type SideChatMode,
} from "../src/lib/side-chat-store";
import {viewOf} from "../src/lib/view-of";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {installWidthObservers} from "./helpers/width-observer";

// The deferred chunks these tests render, loaded up front as the page warms them before first use.
beforeAll(async () =>
{
	await preloadSideChatPanel();
});

const SESSION_ID = "session-side-chat-variants";

class FakeStorage implements Storage
{
	readonly values = new Map<string, string>();

	get length(): number
	{
		return this.values.size;
	}

	clear(): void
	{
		this.values.clear();
	}

	getItem(key: string): string | null
	{
		return this.values.get(key) ?? null;
	}

	key(index: number): string | null
	{
		return [...this.values.keys()][index] ?? null;
	}

	removeItem(key: string): void
	{
		this.values.delete(key);
	}

	setItem(key: string, value: string): void
	{
		this.values.set(key, value);
	}
}

function ndjsonResponse(text: string): Response
{
	const events = [
		{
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
		},
	];
	return new Response(
		events.map((event) => `${JSON.stringify(event)}\n`).join(""),
		{
			status: 200,
			headers:
			{
				"Content-Type": "application/x-ndjson",
				"X-Process-Id": "proc-1",
			},
		},
	);
}

function renderInHost(controls?: ReactNode)
{
	return render(
		<ToastProvider>
			<TileHost sessionId={SESSION_ID}>
				<p>Main chat</p>
				{controls}
				<SideChat sessionId={SESSION_ID} messageCount={7} />
			</TileHost>
		</ToastProvider>,
	);
}

function floatingCard(): HTMLElement | null
{
	return document.querySelector<HTMLElement>('aside[aria-label="Side chat"][data-open]');
}

function dockedPane(): HTMLElement | null
{
	return document.querySelector<HTMLElement>('[data-pane-root][data-pane-kind="side-chat"]');
}

function button(name: string): HTMLElement
{
	return screen.getByRole(
		"button",
		{
			name,
		},
	);
}

/** The label or text of the control that has focus, or `BODY`. */
function focused(): string | null | undefined
{
	if (document.activeElement === document.body) return document.body.tagName;
	return document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
}

function focus(element: HTMLElement | null | undefined): void
{
	if (element === null || element === undefined) throw new Error("Nothing to focus");
	act(() =>
	{
		element.focus();
	});
}

/** Focuses Opener, opens the side chat in `mode`, runs `before`, and closes it: what has focus at each step. */
function focusAroundClose(mode: SideChatMode, before: () => void = () => undefined)
{
	focus(button("Opener"));
	act(() =>
	{
		openSideChat(SESSION_ID);
		setSideChatMode(SESSION_ID, mode);
	});
	const opened = focused();
	act(before);
	const beforeClose = focused();
	const surface = floatingCard() ?? dockedPane();
	fireEvent.click(surface?.querySelector('button[aria-label="Close side chat"]') ?? document.body);
	return [opened, beforeClose, focused()];
}

function sideChatTab(): HTMLElement
{
	const tab = dockedPane()?.querySelector<HTMLElement>('[role="tab"]');
	if (tab === null || tab === undefined) throw new Error("No side chat tab");
	return tab;
}

function sideChatTabBox(): HTMLElement
{
	const box = dockedPane()?.querySelector<HTMLElement>("[data-vtb-id]");
	if (box === null || box === undefined) throw new Error("No side chat tab box");
	return box;
}

function openDocked()
{
	renderInHost();
	act(() =>
	{
		openSideChat(SESSION_ID);
		setSideChatMode(SESSION_ID, "docked");
	});
}

function menuOutline(menu: HTMLElement): (string | null)[]
{
	return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((node) =>
		node.getAttribute("role") === "separator" ? "---" : node.textContent,
	);
}

/** The label of the control ArrowRight focuses from the toolbar button `label`, in any window's document. */
function arrowRightFrom(doc: Document, label: string): string | null | undefined
{
	const button = doc.querySelector<HTMLElement>(`[role="toolbar"] button[aria-label="${label}"]`);
	if (button === null) throw new Error(`No ${label} button`);
	act(() =>
	{
		button.focus();
	});
	fireEvent.keyDown(
		button,
		{
			key: "ArrowRight",
		},
	);
	return doc.activeElement?.getAttribute("aria-label");
}

/** Whether the bar its hidden button revealed stays revealed as focus moves from the bar to Copy inside it. */
function barRevealedInside(doc: Document): boolean
{
	const reveal = doc.querySelector<HTMLElement>('button[aria-label^="Show message actions"]');
	const copy = doc.querySelector<HTMLElement>('[role="toolbar"] button[aria-label="Copy"]');
	if (reveal === null || copy === null) throw new Error("No message actions");
	act(() =>
	{
		reveal.focus();
	});
	act(() =>
	{
		copy.focus();
	});
	return doc.querySelector('[role="toolbar"]')?.hasAttribute("data-revealed") === true;
}

/** What the pop-out's key capture does with Space on a button, typed letters, and Escape in an open menu. */
function popoutKeys(doc: Document)
{
	const copy = doc.querySelector<HTMLElement>('[role="toolbar"] button[aria-label="Copy"]');
	const input = doc.querySelector<HTMLTextAreaElement>('textarea[aria-label="Side chat prompt"]');
	const messages = doc.querySelector<HTMLElement>('[role="group"][aria-label="Chat messages"]');
	if (copy === null || input === null || messages === null) throw new Error("The pop-out is missing a control");
	const menu = doc.createElement("div");
	menu.setAttribute("role", "menu");
	menu.tabIndex = -1;
	const press = (target: HTMLElement, key: string) =>
	{
		act(() =>
		{
			target.focus();
		});
		const allowed = fireEvent.keyDown(
			target,
			{
				key,
			},
		);
		return {
			allowed,
			focused: doc.activeElement?.getAttribute("aria-label") ?? doc.activeElement?.getAttribute("role"),
			draft: input.value,
		};
	};
	const spaceOnCopy = press(copy, " ");
	const letterInInput = press(input, "a");
	const letterOnMessages = press(messages, "b");
	messages.append(menu);
	const escapeInMenu =
	{
		...press(menu, "Escape"),
		open: getSideChat(SESSION_ID).open,
	};
	menu.remove();
	return {
		spaceOnCopy,
		letterInInput,
		letterOnMessages,
		escapeInMenu,
	};
}

/** Gives `popup` a 420x640 viewport where every element is a 100x24 box at its right edge, so a tip has to shift left. */
function layOutPopup(popup: Window & typeof globalThis): void
{
	const root = popup.document.documentElement;
	vi.spyOn(root, "clientWidth", "get").mockReturnValue(420);
	vi.spyOn(root, "clientHeight", "get").mockReturnValue(640);
	vi.spyOn(popup.HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
	vi.spyOn(popup.HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(24);
	vi.spyOn(popup.HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				x: 320,
				y: 300,
				width: 100,
				height: 24,
			},
		),
	);
}

/** The tips open in the main window and in the pop-out as focus reaches its Copy button after each kind of press. */
function popoutTooltips(popup: Window)
{
	const doc = popup.document;
	const copy = doc.querySelector<HTMLElement>('[role="toolbar"] button[aria-label="Copy"]');
	if (copy === null) throw new Error("The pop-out has no Copy button");
	const tipsAfterFocus = () =>
	{
		act(() =>
		{
			copy.focus();
		});
		const tips = [document, doc].map((each) =>
			[...each.querySelectorAll<HTMLElement>('[role="tooltip"]')].map((tip) => (
			{
				text: tip.textContent,
				transform: tip.style.transform,
			})),
		);
		act(() =>
		{
			copy.blur();
		});
		return {
			main: tips[0],
			popup: tips[1],
		};
	};
	fireEvent.keyDown(
		doc.body,
		{
			key: "Tab",
		},
	);
	const keyboard = tipsAfterFocus();
	fireEvent.keyDown(
		doc.body,
		{
			key: "Escape",
		},
	);
	const handedBack = tipsAfterFocus();
	fireEvent.pointerDown(doc.body);
	// Forgets the press as a handed-back one, which leaves only Mac Safari's keyboard modality to keep the tip shut.
	popup.dispatchEvent(new Event("blur"));
	const pointer = tipsAfterFocus();
	return {
		keyboard,
		handedBack,
		pointer,
	};
}

/** The text of each question and answer row under `surface`. */
function historyRows(surface: HTMLElement): string[]
{
	return [...surface.querySelectorAll("[data-entry-key]")].map((row) => row.textContent);
}

/** Where the Q/A history is visible: floating card, docked pane, or neither. */
function snapshot()
{
	const floating = floatingCard();
	const docked = dockedPane();
	const surface = floating ?? docked;
	return {
		mode: getSideChat(SESSION_ID).mode,
		floating: floating !== null,
		docked: docked !== null,
		history: surface === null ? [] : historyRows(surface),
	};
}

/** Asks a question that is never answered; `aborted` tells whether its request was, and `answer` ends it. */
function askPendingQuestion()
{
	let signal: AbortSignal | null | undefined;
	let resolve: (response: Response) => void = () => undefined;
	vi.stubGlobal(
		"fetch",
		vi.fn(
			async (_url: string, init: RequestInit) =>
				new Promise<Response>((settle) =>
				{
					signal = init.signal;
					resolve = settle;
				}),
		),
	);
	act(() =>
	{
		void askSideChat(SESSION_ID, "Still thinking?");
	});
	return {
		aborted: () => signal?.aborted,
		answer: async () =>
			act(async () =>
			{
				resolve(ndjsonResponse("Done thinking."));
				await vi.waitFor(() =>
				{
					expect(getSideChat(SESSION_ID).entries[0]?.status).toBe("done");
				});
			}),
	};
}

/** What the close question says in `doc`, and the state of the side chat behind it. */
function closeQuestion(doc: Document = document)
{
	return {
		text: doc.querySelector('[role="alertdialog"]')?.textContent,
		open: getSideChat(SESSION_ID).open,
		entries: getSideChat(SESSION_ID).entries.map(({status}) => status),
	};
}

function answerCloseQuestion(name: string, doc: Document = document): void
{
	const dialog = doc.querySelector<HTMLElement>('[role="alertdialog"]');
	if (dialog === null) throw new Error("No close question");
	fireEvent.click(
		within(dialog).getByRole(
			"button",
			{
				name,
			},
		),
	);
}

async function askOneQuestion()
{
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => Promise.resolve(ndjsonResponse("It loads the config."))),
	);
	await act(async () => askSideChat(SESSION_ID, "What does load() do?"));
}

const HISTORY = [
	"You said: What does load() do?What does load() do?",
	"Claude responded: It loads the config.It loads the config.\n",
];

beforeEach(() =>
{
	resetSideChatStore();
	vi.stubGlobal("localStorage", new FakeStorage());
	installWidthObservers();
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: 1200,
				height: 800,
			},
		),
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("SideChat variants", () =>
{
	it("switches floating → docked → floating while keeping the Q/A history", async () =>
	{
		renderInHost();
		act(() =>
		{
			openSideChat(SESSION_ID);
			setSideChatMode(SESSION_ID, "floating");
		});
		await askOneQuestion();
		const floating = snapshot();
		const dock = screen.getByRole(
			"button",
			{
				name: "Dock side chat",
			},
		);
		const headerButtons = [dock, screen.getByLabelText("Open in new window")].map((button) =>
			cdsButtonAnatomy(button),
		);

		fireEvent.click(dock);
		const docked = snapshot();
		const dockedTitle = dockedPane()?.querySelector("[data-vtb-label]")?.textContent;
		const dockedMarked = dockedPane()?.querySelector('[data-side-session-pane=""]') !== null;

		fireEvent.contextMenu(sideChatTab());
		fireEvent.click(
			await waitFor(() =>
				screen.getByRole(
					"menuitem",
					{
						name: "Undock side chat",
					},
				),
			),
		);
		const refloated = snapshot();
		const floatingMarked = floatingCard()?.querySelector('[data-side-session-pane=""]') !== null;

		expect(
			{
				headerButtons,
				floating,
				docked,
				dockedTitle,
				dockedMarked,
				refloated,
				floatingMarked,
			},
		).toStrictEqual(
			{
				headerButtons: [
					restingCdsButton("ghost", "", "default", undefined, true),
					restingCdsButton("ghost", "", "default", undefined, true),
				],
				floating:
				{
					mode: "floating",
					floating: true,
					docked: false,
					history: HISTORY,
				},
				docked:
				{
					mode: "docked",
					floating: false,
					docked: true,
					history: HISTORY,
				},
				dockedTitle: "Side chat",
				dockedMarked: true,
				refloated:
				{
					mode: "floating",
					floating: true,
					docked: false,
					history: HISTORY,
				},
				floatingMarked: true,
			},
		);
	});

	it("closes the docked pane with Close side chat, discarding its thread, and reopens docked and empty; focus inside goes back to the opener", async () =>
	{
		renderInHost(
			<>
				<button type="button">Elsewhere</button>
				<button type="button">Opener</button>
			</>,
		);
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		await askOneQuestion();

		const closeButton = dockedPane()?.querySelector<HTMLElement>('button[aria-label="Close side chat"]');
		if (closeButton === null || closeButton === undefined) throw new Error("No Close side chat button");
		fireEvent.click(closeButton);
		const closed =
		{
			...snapshot(),
			open: getSideChat(SESSION_ID).open,
		};

		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		const reopened =
		{
			...snapshot(),
			open: getSideChat(SESSION_ID).open,
		};
		act(() =>
		{
			closeSideChat(SESSION_ID);
		});

		const focus =
		{
			docked: focusAroundClose("docked"),
			paneRoot: focusAroundClose("docked", () =>
			{
				dockedPane()?.querySelector<HTMLElement>("[data-side-session-pane]")?.focus();
			}),
			floating: focusAroundClose("floating"),
			floatingAgain: focusAroundClose("floating"),
			movedOut: focusAroundClose("docked", () =>
			{
				button("Elsewhere").focus();
			}),
			floatingMovedOut: focusAroundClose("floating", () =>
			{
				button("Elsewhere").focus();
			}),
			floatingBlurred: focusAroundClose("floating", () =>
			{
				if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			}),
			undocked: focusAroundClose("docked", () =>
			{
				setSideChatMode(SESSION_ID, "floating");
			}),
			openerGone: focusAroundClose("docked", () =>
			{
				button("Opener").remove();
			}),
		};

		expect(
			{
				closed,
				reopened,
				focus,
			},
		).toEqual(
			{
				closed:
				{
					mode: "docked",
					floating: false,
					docked: false,
					history: [],
					open: false,
				},
				reopened:
				{
					mode: "docked",
					floating: false,
					docked: true,
					history: [],
					open: true,
				},
				focus:
				{
					docked: ["Side chat prompt", "Side chat prompt", "Opener"],
					paneRoot: ["Side chat prompt", "Side chat", "Opener"],
					floating: ["Side chat prompt", "Side chat prompt", "Opener"],
					floatingAgain: ["Side chat prompt", "Side chat prompt", "Opener"],
					movedOut: ["Side chat prompt", "Elsewhere", "Elsewhere"],
					floatingMovedOut: ["Side chat prompt", "Elsewhere", "Elsewhere"],
					floatingBlurred: ["Side chat prompt", "BODY", "BODY"],
					undocked: ["Side chat prompt", "Side chat prompt", "Opener"],
					openerGone: ["Side chat prompt", "Side chat prompt", "Elsewhere"],
				},
			},
		);
	});

	it.each<SideChatMode>(["docked", "floating"])(
		"keeps focus in the %s side chat as an answer starts and ends, unless it is elsewhere or thread text is selected",
		async (mode) =>
		{
			renderInHost(<button type="button">Elsewhere</button>);
			act(() =>
			{
				openSideChat(SESSION_ID);
				setSideChatMode(SESSION_ID, mode);
			});
			const surface = () => floatingCard() ?? dockedPane();
			const blur = () =>
			{
				if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			};
			/** What has focus once an answer starts after `beforeStart`, then once it ends after `beforeEnd`, and the text selected by then. */
			const focusAround = async (beforeStart: () => void, beforeEnd: () => void) =>
			{
				act(beforeStart);
				const {answer} = askPendingQuestion();
				const root = surface()?.querySelector("[data-side-session-pane]");
				const started = document.activeElement === root ? "root" : focused();
				act(beforeEnd);
				await answer();
				const result = [started, focused(), document.getSelection()?.toString()];
				act(() =>
				{
					clearSideChat(SESSION_ID);
				});
				return result;
			};
			const stay = () => undefined;
			const focusElsewhere = () =>
			{
				button("Elsewhere").focus();
			};

			const results =
			{
				blurred: await focusAround(blur, blur),
				onRoot: await focusAround(blur, stay),
				inInput: await focusAround(() =>
				{
					surface()?.querySelector("textarea")?.focus();
				}, stay),
				// Stop fades out for a moment after the answer ends, still holding focus.
				onStop: await focusAround(blur, () =>
				{
					surface()?.querySelector<HTMLElement>('button[aria-label="Stop"]')?.focus();
				}),
				elsewhere: await focusAround(focusElsewhere, stay),
				selected: await focusAround(blur, () =>
				{
					blur();
					const question = surface()?.querySelector('[data-cds="UserMessage"]');
					if (question === null || question === undefined) throw new Error("No question");
					document.getSelection()?.selectAllChildren(question);
				}),
			};

			expect(results).toStrictEqual(
				{
					blurred: ["root", "Side chat prompt", ""],
					onRoot: ["root", "Side chat prompt", ""],
					inInput: ["Side chat prompt", "Side chat prompt", ""],
					onStop: ["root", "Side chat prompt", ""],
					elsewhere: ["Elsewhere", "Elsewhere", ""],
					selected: ["root", "BODY", "Still thinking?"],
				},
			);
		},
	);

	it("pops out into a new window and returns docked when that window closes", async () =>
	{
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const popup = frame.contentWindow;
		if (popup === null) throw new Error("iframe has no window");
		const close = vi.spyOn(popup, "close").mockImplementation(() => undefined);
		const open = vi.fn<() => Window>(() => popup);
		vi.stubGlobal("open", open);
		vi.spyOn(lastInputSeams, "isTrusted").mockReturnValue(true);
		vi.spyOn(lastInputSeams, "isMacSafari").mockReturnValue(true);

		renderInHost();
		act(() =>
		{
			openSideChat(SESSION_ID);
			setSideChatMode(SESSION_ID, "floating");
		});
		await askOneQuestion();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open in new window",
				},
			),
		);

		layOutPopup(viewOf(popup.document.body));
		const popped =
		{
			mode: getSideChat(SESSION_ID).mode,
			floating: floatingCard() !== null,
			docked: dockedPane() !== null,
			history: historyRows(popup.document.body),
			focused: popup.document.activeElement?.getAttribute("aria-label"),
			openCalls: open.mock.calls.length,
			marked: popup.document.body.querySelector('[data-side-session-pane=""]') !== null,
			// First, because the hidden button is gone once focus has reached the bar.
			barRevealedInside: barRevealedInside(popup.document),
			arrowRightFromCopy: arrowRightFrom(popup.document, "Copy"),
			keys: popoutKeys(popup.document),
			tooltips: popoutTooltips(popup),
		};

		act(() =>
		{
			popup.dispatchEvent(new Event("pagehide"));
		});
		const returned =
		{
			...snapshot(),
			focused: focused(),
		};

		expect(
			{
				popped,
				returned,
				closed: close.mock.calls.length > 0,
			},
		).toEqual(
			{
				popped:
				{
					mode: "popout",
					floating: false,
					docked: false,
					history: HISTORY,
					focused: "Side chat prompt",
					openCalls: 1,
					marked: true,
					barRevealedInside: true,
					arrowRightFromCopy: "Branch to new chat",
					keys:
					{
						// The key is left to the button, which Space presses.
						spaceOnCopy:
						{
							allowed: true,
							focused: "Copy",
							draft: "",
						},
						// The key is left to the browser, which types it and keeps undo.
						letterInInput:
						{
							allowed: true,
							focused: "Side chat prompt",
							draft: "",
						},
						letterOnMessages:
						{
							allowed: false,
							focused: "Side chat prompt",
							draft: "b",
						},
						escapeInMenu:
						{
							allowed: true,
							focused: "menu",
							draft: "b",
							open: true,
						},
					},
					tooltips:
					{
						keyboard:
						{
							main: [],
							popup: [
								{
									text: "Copy",
									transform: "translate(-8px)",
								},
							],
						},
						handedBack:
						{
							main: [],
							popup: [],
						},
						pointer:
						{
							main: [],
							popup: [],
						},
					},
				},
				returned:
				{
					mode: "docked",
					floating: false,
					docked: true,
					history: HISTORY,
					focused: "Side chat prompt",
				},
				closed: true,
			},
		);
		frame.remove();
	});

	it("stays docked when the browser blocks the pop-out window", async () =>
	{
		vi.stubGlobal(
			"open",
			vi.fn(() => null),
		);
		renderInHost();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		await askOneQuestion();

		fireEvent.contextMenu(sideChatTab());
		fireEvent.click(
			await waitFor(() =>
				screen.getByRole(
					"menuitem",
					{
						name: "Open in new window",
					},
				),
			),
		);

		expect(snapshot()).toEqual(
			{
				mode: "docked",
				floating: false,
				docked: true,
				history: HISTORY,
			},
		);
	});

	it("opens docked by default when a pane host exists", () =>
	{
		renderInHost();
		act(() =>
		{
			openSideChat(SESSION_ID);
		});
		expect(snapshot()).toStrictEqual(
			{
				mode: "docked",
				floating: false,
				docked: true,
				history: [],
			},
		);
	});

	it("gives the docked body upstream's side chat root and a bare empty thread, without a note or the Sees N messages strip", () =>
	{
		openDocked();
		const pane = dockedPane();
		if (pane === null) throw new Error("No docked pane");
		const root = pane.querySelector<HTMLElement>(".epitaxy-side-chat");
		expect(
			{
				root:
				{
					tabIndex: root?.getAttribute("tabindex"),
					role: root?.getAttribute("role"),
					label: root?.getAttribute("aria-label"),
					sidePane: root?.getAttribute("data-side-session-pane"),
					escapeOwner: root?.getAttribute("data-escape-owner"),
					className: root?.className,
					composerClassName: root?.children[1]?.className,
				},
				thread: root?.children[0]?.outerHTML,
				note: within(pane).queryByRole("note"),
				sees: within(pane).queryByText(/Sees \d+ messages from main chat/),
			},
		).toStrictEqual(
			{
				root:
				{
					tabIndex: "-1",
					role: "group",
					label: "Side chat",
					sidePane: "",
					escapeOwner: "",
					className: "epitaxy-side-chat flex h-full min-h-0 flex-col pt-md outline-none",
					composerClassName: "relative shrink-0 px-md pb-10 flex flex-col gap-2",
				},
				thread: '<div class="min-h-0 flex-1"></div>',
				note: null,
				sees: null,
			},
		);
	});

	it("types a printable key pressed on the docked pane into the side chat input, but not Space on a button", async () =>
	{
		openDocked();
		await askOneQuestion();
		const pane = dockedPane();
		if (pane === null) throw new Error("No docked pane");
		const root = pane.querySelector<HTMLElement>(".epitaxy-side-chat");
		if (root === null) throw new Error("No side chat root");
		const input = within(pane).getByRole(
			"textbox",
			{
				name: "Side chat prompt",
			},
		);
		const copy = within(pane).getByRole(
			"button",
			{
				name: "Copy",
			},
		);
		copy.focus();
		const spaceAllowed = fireEvent.keyDown(
			copy,
			{
				key: " ",
			},
		);
		const afterSpace =
		{
			focused: document.activeElement === copy,
			draft: (input as HTMLTextAreaElement).value,
		};
		root.focus();
		const letterAllowed = fireEvent.keyDown(
			root,
			{
				key: "a",
			},
		);
		expect(
			{
				spaceAllowed,
				afterSpace,
				letterAllowed,
				focused: document.activeElement === input,
				draft: (input as HTMLTextAreaElement).value,
			},
		).toStrictEqual(
			{
				spaceAllowed: true,
				afterSpace:
				{
					focused: true,
					draft: "",
				},
				letterAllowed: false,
				focused: true,
				draft: "a",
			},
		);
	});

	it("draws the docked header as upstream's one-tab Side chat strip beside the host's Expand and Close", () =>
	{
		openDocked();
		const pane = dockedPane();
		if (pane === null) throw new Error("No docked pane");
		const tablist = pane.querySelector<HTMLElement>('[role="tablist"]');
		const box = sideChatTabBox();
		const tab = sideChatTab();
		const hintId = tab.getAttribute("aria-describedby");
		const hint = hintId === null ? null : document.getElementById(hintId);
		const close = box.querySelector<HTMLElement>('button[aria-label="Close side chat"]');
		const header = pane.querySelector<HTMLElement>("[data-pane-corner-row]");
		const slack = pane.querySelector<HTMLElement>("[data-vtb-end-slack]");

		expect(
			{
				toolbar: pane.querySelector('[role="toolbar"]')?.getAttribute("aria-label"),
				tablist:
				{
					label: tablist?.getAttribute("aria-label"),
					pillHeight: tablist?.style.getPropertyValue("--vtb-pill-h"),
					pillCorner: tablist?.style.getPropertyValue("--vtb-pill-corner"),
				},
				boxes: pane.querySelectorAll("[data-vtb-id]").length,
				box:
				{
					id: box.getAttribute("data-vtb-id"),
					selected: box.getAttribute("data-selected"),
					solo: box.getAttribute("data-vtb-solo"),
					noIcon: box.getAttribute("data-vtb-no-icon"),
					width: box.style.width,
					flexBasis: box.style.flexBasis,
				},
				endSlack:
				{
					className: slack?.className,
					width: slack?.style.width,
				},
				tab:
				{
					tabIndex: tab.getAttribute("tabindex"),
					selected: tab.getAttribute("aria-selected"),
					posinset: tab.getAttribute("aria-posinset"),
					setsize: tab.getAttribute("aria-setsize"),
					label: tab.querySelector("[data-vtb-label]")?.textContent,
				},
				hint:
				{
					srOnly: hint?.classList.contains("sr-only"),
					text: hint?.textContent,
				},
				close:
				{
					tabIndex: close?.getAttribute("tabindex"),
					hidden: close?.getAttribute("aria-hidden"),
					size: close?.getAttribute("data-size"),
				},
				actions: [...(pane.querySelector("[data-pane-actions]")?.querySelectorAll("button") ?? [])].map(
					(button) => button.getAttribute("aria-label"),
				),
				leftovers:
				{
					heading: header?.querySelector("h2") ?? null,
					shortcut: header?.querySelector('[data-cds="Shortcut"]') ?? null,
					buttons: ["Clear side chat", "Undock side chat", "Open in new window"].filter(
						(label) => header?.querySelector(`button[aria-label="${label}"]`) !== null,
					),
				},
			},
		).toStrictEqual(
			{
				toolbar: "Side chat controls",
				tablist:
				{
					label: "Side chat tabs",
					pillHeight: "var(--cds-h-control)",
					pillCorner: "var(--upstream-radius)",
				},
				boxes: 1,
				box:
				{
					id: `side-chat:${SESSION_ID}`,
					selected: "true",
					solo: null,
					noIcon: null,
					width: "180px",
					flexBasis: "180px",
				},
				endSlack:
				{
					className: "shrink-0 hidden",
					width: "94px",
				},
				tab:
				{
					tabIndex: "0",
					selected: "true",
					posinset: "1",
					setsize: "1",
					label: "Side chat",
				},
				hint:
				{
					srOnly: true,
					text: "Press Delete or Backspace to close the side chat. A working side chat is stopped first.",
				},
				close:
				{
					tabIndex: "-1",
					hidden: "true",
					size: "xs",
				},
				actions: ["Expand", "Close"],
				leftovers:
				{
					heading: null,
					shortcut: null,
					buttons: [],
				},
			},
		);
	});

	it("announces a working side chat inside the tab label", async () =>
	{
		openDocked();
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Promise<Response>(() =>
					{
						// Never answers, so the entry stays pending.
					}),
			),
		);
		act(() =>
		{
			void askSideChat(SESSION_ID, "Still thinking?");
		});
		await waitFor(() =>
		{
			expect(sideChatTab().querySelector("[data-vtb-label]")?.textContent).toBe("Side chat, Working");
		});
		const label = sideChatTab().querySelector("[data-vtb-label]");
		expect(
			{
				status: label?.querySelector(":scope > span.whitespace-nowrap > span.sr-only")?.textContent,
				labelChildren: label?.childElementCount,
			},
		).toStrictEqual(
			{
				status: ", Working",
				labelChildren: 1,
			},
		);
	});

	it("asks before closing a docked side chat that is still working, from the X, a middle click and the tab menu", async () =>
	{
		openDocked();
		const request = askPendingQuestion();
		const pressX = () =>
		{
			fireEvent.click(within(sideChatTabBox()).getByLabelText("Close side chat"));
		};
		const cancel = async () =>
		{
			const asked = closeQuestion();
			answerCloseQuestion("Cancel");
			await waitFor(() =>
			{
				expect(document.activeElement?.getAttribute("aria-label")).toBe("Side chat prompt");
			});
			return {
				asked,
				cancelled: closeQuestion(),
				aborted: request.aborted(),
			};
		};

		pressX();
		const byX = await cancel();
		fireEvent(
			sideChatTabBox(),
			new MouseEvent(
				"auxclick",
				{
					button: 1,
					bubbles: true,
				},
			),
		);
		const byMiddleClick = await cancel();
		fireEvent.contextMenu(sideChatTab());
		fireEvent.click(
			await screen.findByRole(
				"menuitem",
				{
					name: "Close side chat",
				},
			),
		);
		const byMenu = await cancel();
		pressX();
		answerCloseQuestion("Close tab");

		const declined =
		{
			asked:
			{
				text: "Close 1 tab?This stops a side chat that is still working.CancelClose tab",
				open: true,
				entries: ["pending"],
			},
			cancelled:
			{
				text: undefined,
				open: true,
				entries: ["pending"],
			},
			aborted: false,
		};
		expect(
			{
				byX,
				byMiddleClick,
				byMenu,
				confirmed: closeQuestion(),
				aborted: request.aborted(),
			},
		).toStrictEqual(
			{
				byX: declined,
				byMiddleClick: declined,
				byMenu: declined,
				confirmed:
				{
					text: undefined,
					open: false,
					entries: [],
				},
				aborted: true,
			},
		);
	});

	it("asks in the floating card and in the pop-out's own window, and still closes once the answer has ended", async () =>
	{
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const popup = frame.contentWindow;
		if (popup === null) throw new Error("iframe has no window");
		vi.spyOn(popup, "close").mockImplementation(() => undefined);
		vi.stubGlobal(
			"open",
			vi.fn(() => popup),
		);
		renderInHost();
		act(() =>
		{
			openSideChat(SESSION_ID);
			setSideChatMode(SESSION_ID, "popout");
		});
		const request = askPendingQuestion();
		fireEvent.click(within(popup.document.body).getByLabelText("Close side chat"));
		const popout =
		{
			popup: closeQuestion(popup.document),
			main: closeQuestion().text,
		};
		answerCloseQuestion("Cancel", popup.document);
		await waitFor(() =>
		{
			expect(popup.document.activeElement?.getAttribute("aria-label")).toBe("Side chat prompt");
		});

		act(() =>
		{
			setSideChatMode(SESSION_ID, "floating");
		});
		fireEvent.click(screen.getByLabelText("Close side chat"));
		const floating = closeQuestion();
		await request.answer();
		const answered = closeQuestion();
		answerCloseQuestion("Close side chat");

		const text = "Close side chat?This stops a side chat that is still working.CancelClose side chat";
		expect(
			{
				popout,
				floating,
				answered,
				closed: getSideChat(SESSION_ID).open,
			},
		).toStrictEqual(
			{
				popout:
				{
					popup:
					{
						text,
						open: true,
						entries: ["pending"],
					},
					main: undefined,
				},
				floating:
				{
					text,
					open: true,
					entries: ["pending"],
				},
				answered:
				{
					text,
					open: true,
					entries: ["done"],
				},
				closed: false,
			},
		);
		frame.remove();
	});

	it.each(["Delete", "Backspace"])("closes the side chat with %s on the focused tab", (key) =>
	{
		openDocked();
		const event = new KeyboardEvent(
			"keydown",
			{
				key,
				bubbles: true,
				cancelable: true,
			},
		);
		act(() =>
		{
			sideChatTab().dispatchEvent(event);
		});
		expect(
			{
				prevented: event.defaultPrevented,
				open: getSideChat(SESSION_ID).open,
				docked: dockedPane() !== null,
			},
		).toStrictEqual(
			{
				prevented: true,
				open: false,
				docked: false,
			},
		);
	});

	it("ignores an auto-repeated or modified Delete on the tab", () =>
	{
		openDocked();
		fireEvent.keyDown(
			sideChatTab(),
			{
				key: "Delete",
				repeat: true,
			},
		);
		fireEvent.keyDown(
			sideChatTab(),
			{
				key: "Delete",
				metaKey: true,
			},
		);
		fireEvent.keyDown(
			sideChatTab(),
			{
				key: "Backspace",
				ctrlKey: true,
			},
		);
		expect(
			{
				open: getSideChat(SESSION_ID).open,
				docked: dockedPane() !== null,
			},
		).toStrictEqual(
			{
				open: true,
				docked: true,
			},
		);
	});

	it("closes the side chat on a middle click of the tab, preventing its mousedown and a press on its x", () =>
	{
		openDocked();
		const closeTakesFocus = fireEvent.mouseDown(within(sideChatTabBox()).getByLabelText("Close side chat"));
		const mouseDownAllowed = fireEvent.mouseDown(
			sideChatTabBox(),
			{
				button: 1,
			},
		);
		act(() =>
		{
			sideChatTabBox().dispatchEvent(
				new MouseEvent(
					"auxclick",
					{
						button: 1,
						bubbles: true,
					},
				),
			);
		});
		expect(
			{
				closeTakesFocus,
				mouseDownAllowed,
				open: getSideChat(SESSION_ID).open,
				docked: dockedPane() !== null,
			},
		).toStrictEqual(
			{
				closeTakesFocus: false,
				mouseDownAllowed: false,
				open: false,
				docked: false,
			},
		);
	});

	it("opens the tab menu on right-click with the local dock actions above Close", async () =>
	{
		openDocked();
		/* Upstream anchors the menu to the tab box's bottom-start corner, not the pointer. */
		const tabBoxRect = DOMRect.fromRect(
			{
				x: 100,
				y: 4,
				width: 180,
				height: 36,
			},
		);
		sideChatTabBox().getBoundingClientRect = () => tabBoxRect;
		vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1600);
		vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(900);
		fireEvent.contextMenu(
			sideChatTab(),
			{
				clientX: 300,
				clientY: 20,
			},
		);
		const menu = await waitFor(() => screen.getByRole("menu"));
		const positioner = await waitFor(() =>
		{
			const found = menu.closest<HTMLElement>("[data-side-offset]");
			expect(found?.style.transform).not.toBe("");
			return found;
		});
		const opened =
		{
			outline: menuOutline(menu),
			popupOpen: sideChatTabBox().hasAttribute("data-popup-open"),
			pressed: sideChatTabBox().hasAttribute("data-pressed"),
			side: positioner?.getAttribute("data-side"),
			align: positioner?.getAttribute("data-align"),
			transform: positioner?.style.transform,
			anchorWidth: positioner?.style.getPropertyValue("--anchor-width"),
		};

		fireEvent.click(
			within(menu).getByRole(
				"menuitem",
				{
					name: "Close side chat",
				},
			),
		);

		expect(
			{
				opened,
				open: getSideChat(SESSION_ID).open,
				docked: dockedPane() !== null,
			},
		).toStrictEqual(
			{
				opened:
				{
					outline: ["Undock side chat", "Open in new window", "---", "Close side chat"],
					popupOpen: true,
					pressed: true,
					side: "bottom",
					align: "start",
					transform: "translate(100px, 40px)",
					anchorWidth: "180px",
				},
				open: false,
				docked: false,
			},
		);
	});
});
