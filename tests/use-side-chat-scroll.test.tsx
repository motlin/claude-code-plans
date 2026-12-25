// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

vi.mock("@tanstack/react-router", () => (
{
	useNavigate: () => vi.fn<() => void>(),
}));

import {SideChatPanel} from "../src/components/side-chat-panel";
import {ToastProvider} from "../src/components/toast";
import {askSideChat, resetSideChatStore} from "../src/lib/side-chat-store";
import {installWidthObservers} from "./helpers/width-observer";

const SESSION_ID = "session-side-chat-scroll-100";
const CLIENT_HEIGHT = 500;

/** The thread's stubbed layout; the scroller clamps `scrollTop` to it as a browser does. */
const layout =
{
	scrollHeight: 0,
	scrollTop: 0,
	/** The last question's top, from the start of the thread. */
	questionTop: 0,
};

function isScroller(element: Element): boolean
{
	return element.firstElementChild?.getAttribute("aria-label") === "Chat messages";
}

function stubLayout()
{
	Object.assign(
		layout,
		{
			scrollHeight: 0,
			scrollTop: 0,
			questionTop: 0,
		},
	);
	vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element)
	{
		return isScroller(this) ? layout.scrollHeight : 0;
	});
	vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element)
	{
		return isScroller(this) ? CLIENT_HEIGHT : 0;
	});
	vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(function (this: Element)
	{
		return isScroller(this) ? layout.scrollTop : 0;
	});
	vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (this: Element, top: number)
	{
		if (isScroller(this)) layout.scrollTop = Math.max(0, Math.min(top, layout.scrollHeight - CLIENT_HEIGHT));
	});
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
	{
		const top = this.matches(".epitaxy-user-turn") ? layout.questionTop - layout.scrollTop : 0;
		return new DOMRect(0, top, 0, 0);
	});
}

/** Asks a question that makes the thread `scrollHeight` tall; the result streams its answer. */
async function ask(size: {questionTop: number; scrollHeight: number})
{
	let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
	const body = new ReadableStream<Uint8Array>(
		{
			start(streamController)
			{
				controller = streamController;
			},
		},
	);
	vi.stubGlobal(
		"fetch",
		vi.fn<typeof fetch>(async () => Promise.resolve(new Response(body))),
	);
	Object.assign(layout, size);
	await act(async () =>
	{
		void askSideChat(SESSION_ID, "Why crabs?");
		await Promise.resolve();
	});
	return {
		/** Streams more of the answer, which makes the thread `scrollHeight` tall. */
		reply: async (text: string, scrollHeight: number) =>
		{
			layout.scrollHeight = scrollHeight;
			const event =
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
			};
			await act(async () =>
			{
				controller?.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});
			if (!thread().textContent.includes(text)) throw new Error(`The thread never drew "${text}"`);
		},
		end: async () =>
		{
			await act(async () =>
			{
				controller?.close();
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});
		},
	};
}

function thread(): HTMLElement
{
	return screen.getByRole(
		"group",
		{
			name: "Chat messages",
		},
	);
}

function readerScrollsTo(scrollTop: number)
{
	layout.scrollTop = scrollTop;
	const scroller = thread().parentElement;
	if (scroller === null) throw new Error("The thread has no scroller");
	fireEvent.scroll(scroller);
}

function button(): HTMLElement
{
	return screen.getByLabelText(
		"Scroll to bottom",
		{
			selector: "button",
		},
	);
}

function view()
{
	return {
		scrollTop: layout.scrollTop,
		button: !button().hasAttribute("inert"),
	};
}

function renderPanel(active = true)
{
	return (
		<ToastProvider>
			<SideChatPanel
				sessionId={SESSION_ID}
				messageCount={12}
				variant="floating"
				active={active}
				canDock={false}
			/>
		</ToastProvider>
	);
}

beforeEach(() =>
{
	resetSideChatStore();
	installWidthObservers();
	stubLayout();
});

afterEach(() =>
{
	cleanup();
	resetSideChatStore();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("useSideChatScroll", () =>
{
	it("scrolls a sent question to the end, and stops a long reply 8px above its question", async () =>
	{
		render(renderPanel());
		const first = await ask(
			{
				questionTop: 12,
				scrollHeight: 600,
			},
		);
		const sent = view();
		await first.reply("Short.", 700);
		await first.end();
		const shortReply = view();
		readerScrollsTo(0);
		const second = await ask(
			{
				questionTop: 720,
				scrollHeight: 900,
			},
		);
		const sentFromAbove = view();
		await second.reply("Long.", 1100);
		const growing = view();
		await second.reply("Longer.", 2000);
		const long = view();
		await second.reply("Longest.", 3000);

		expect(
			{
				sent,
				shortReply,
				sentFromAbove,
				growing,
				long,
				longer: view(),
			},
		).toStrictEqual(
			{
				sent:
				{
					scrollTop: 100,
					button: false,
				},
				// The question is already higher than its gap, and a reply never scrolls up.
				shortReply:
				{
					scrollTop: 100,
					button: false,
				},
				sentFromAbove:
				{
					scrollTop: 400,
					button: false,
				},
				growing:
				{
					scrollTop: 600,
					button: false,
				},
				long:
				{
					scrollTop: 712,
					button: true,
				},
				longer:
				{
					scrollTop: 712,
					button: true,
				},
			},
		);
	});

	it("leaves the view alone for a reply while scrolled up or with text selected in the thread", async () =>
	{
		render(renderPanel());
		const scrolledUp = await ask(
			{
				questionTop: 800,
				scrollHeight: 1000,
			},
		);
		readerScrollsTo(495);
		await scrolledUp.reply("Unseen.", 2000);
		const whileScrolledUp = view();
		await scrolledUp.end();

		const selected = await ask(
			{
				questionTop: 2100,
				scrollHeight: 2300,
			},
		);
		document.getSelection()?.selectAllChildren(thread());
		await selected.reply("Unmoved.", 4000);

		expect(
			{
				whileScrolledUp,
				whileSelected: view(),
			},
		).toStrictEqual(
			{
				whileScrolledUp:
				{
					scrollTop: 495,
					button: true,
				},
				whileSelected:
				{
					scrollTop: 1800,
					button: true,
				},
			},
		);
	});

	it("shows Scroll to bottom past 200px from the end, and follows the growing answer once pressed", async () =>
	{
		render(renderPanel());
		const {reply} = await ask(
			{
				questionTop: 12,
				scrollHeight: 600,
			},
		);
		await reply("Crabs.", 1500);
		readerScrollsTo(800);
		const at200 = view();
		readerScrollsTo(799);
		const at201 = view();
		button().focus();
		fireEvent.click(button());
		const pressed =
		{
			...view(),
			messagesFocused: document.activeElement === thread(),
		};
		await reply("More crabs.", 1800);
		const followed = view();
		readerScrollsTo(900);
		await reply("Even more crabs.", 2100);

		expect(
			{
				at200,
				at201,
				pressed,
				followed,
				leftAgain: view(),
			},
		).toStrictEqual(
			{
				at200:
				{
					scrollTop: 800,
					button: false,
				},
				at201:
				{
					scrollTop: 799,
					button: true,
				},
				pressed:
				{
					scrollTop: 1000,
					button: false,
					messagesFocused: true,
				},
				followed:
				{
					scrollTop: 1300,
					button: false,
				},
				leftAgain:
				{
					scrollTop: 900,
					button: true,
				},
			},
		);
	});

	it("places a thread that comes back into sight at its last question, again once its long questions have folded", async () =>
	{
		const observers = installWidthObservers();
		const {rerender} = render(renderPanel());
		const {reply} = await ask(
			{
				questionTop: 1200,
				scrollHeight: 1400,
			},
		);
		await reply("Crabs.", 2400);
		rerender(renderPanel(false));
		layout.scrollTop = 0;
		rerender(renderPanel());
		const shownAgain = view();
		Object.assign(
			layout,
			{
				questionTop: 400,
				scrollHeight: 1600,
			},
		);
		act(() =>
		{
			observers.resize(400);
		});
		const folded = view();
		readerScrollsTo(600);
		act(() =>
		{
			observers.resize(380);
		});

		expect(
			{
				shownAgain,
				folded,
				resizedLater: view(),
			},
		).toStrictEqual(
			{
				shownAgain:
				{
					scrollTop: 1192,
					button: true,
				},
				folded:
				{
					scrollTop: 392,
					button: true,
				},
				resizedLater:
				{
					scrollTop: 600,
					button: true,
				},
			},
		);
	});
});
