// @vitest-environment jsdom

import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {createRef} from "react";
import {SessionChat} from "../src/components/session-chat";
import {FOCUS_PLACE_KEPT_EVENT} from "../src/hooks/use-focus-answer-rest";
import {TranscriptAfterRows} from "../src/components/transcript-after-rows";
import {jumpToMessage, releaseEndFollow, snapToEnd} from "../src/lib/jump-to-message";
import {setScrollTop} from "../src/lib/scroll-setter";
import type {SessionLine} from "../src/lib/sessions";
import type {TranscriptMode} from "../src/lib/transcript-mode";
import {SESSION_DOCK_COLUMN_CLASS} from "../src/components/dock-tokens";
import {CHAT_LIST_COLUMN_CLASS} from "../src/lib/transcript-width";
import {fakeSettings} from "./helpers/fake-settings";

vi.mock("../src/components/settings-context", () => (
{
	useSettings: () =>
		fakeSettings(
			{
				codeThemeDark: "github-dark",
			},
		),
}));
// The shrinkwrap engine shares one ResizeObserver over every bubble's ancestors; keep it out of these scroll fakes.
vi.mock("../src/hooks/use-shrinkwrap", () => (
{
	useShrinkwrap: () => () => undefined,
}));
vi.mock("../src/lib/hmr-persist", () => (
{
	hmrPersist: <T,>(_key: string, initialize: () => T): T => initialize(),
}));
vi.mock("../src/hooks/use-claude-events", () => (
{
	useClaudeEvents: () => (
	{
		failedTools: new Map(),
	}),
}));

const animationFrames: Array<FrameRequestCallback> = [];
const scrollIntoView = vi.fn<Element["scrollIntoView"]>();
const scrollTo = vi.fn<(options: ScrollToOptions) => void>();

class FakeResizeObserver
{
	static instances: FakeResizeObserver[] = [];

	readonly callback: ResizeObserverCallback;
	readonly observedElements = new Set<Element>();

	constructor(callback: ResizeObserverCallback)
	{
		this.callback = callback;
		FakeResizeObserver.instances.push(this);
	}

	observe(element: Element)
	{
		this.observedElements.add(element);
	}
	unobserve(element: Element)
	{
		this.observedElements.delete(element);
	}
	disconnect()
	{
	}
	takeRecords()
	{
		return [];
	}

	resize()
	{
		this.callback([], this);
	}
}

/** 20-line prompts, each estimated at 315px. */
function messages(count: number): SessionLine[]
{
	return Array.from(
		{
			length: count,
		},
		(_, index) => (
		{
			type: index % 2 === 0 ? "user" : "assistant",
			uuid: `message-${index}`,
			lineIndex: index,
			message:
			{
				role: index % 2 === 0 ? "user" : "assistant",
				content: `Fabricated message ${index}${"\nFabricated line".repeat(19)}`,
			},
		}),
	);
}

function flushAnimationFrames()
{
	while (animationFrames.length > 0)
	{
		const pendingFrames = animationFrames.splice(0);
		for (const callback of pendingFrames) callback(0);
	}
}

function observerFor(element: Element): FakeResizeObserver
{
	const observer = FakeResizeObserver.instances.find((candidate) => candidate.observedElements.has(element));
	if (!observer) throw new Error("No resize observer watches the session chat container.");
	return observer;
}

function followObserverCount(): number
{
	return FakeResizeObserver.instances.filter((observer) =>
		[...observer.observedElements].some((element) =>
			element.querySelector("[data-testid='virtualized-transcript']"),
		),
	).length;
}

beforeEach(() =>
{
	animationFrames.length = 0;
	FakeResizeObserver.instances = [];
	scrollIntoView.mockReset();
	scrollTo.mockReset();

	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
	{
		animationFrames.push(callback);
		return animationFrames.length;
	});
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	vi.stubGlobal("scrollTo", scrollTo);
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollIntoView",
		{
			configurable: true,
			value: scrollIntoView,
		},
	);
	Object.defineProperty(
		document.documentElement,
		"scrollHeight",
		{
			configurable: true,
			value: 10_000,
		},
	);
	Object.defineProperty(
		window,
		"innerHeight",
		{
			configurable: true,
			value: 1_000,
		},
	);
	Object.defineProperty(
		window,
		"scrollY",
		{
			configurable: true,
			value: 9_000,
			writable: true,
		},
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

describe("SessionChat column measure", () =>
{
	it("lays the transcript out on the chat column shared with the composer dock, inset by upstream's chat-list-inset", () =>
	{
		const view = render(
			<SessionChat
				sessionId="session-50"
				shouldScrollToEnd={false}
				lines={messages(2)}
				toolResultMap={new Map()}
			/>,
		);

		expect(
			{
				transcript: view.container.firstElementChild?.className,
				dockHasListInset: SESSION_DOCK_COLUMN_CLASS.split(" ").includes("chat-list-column"),
			},
		).toStrictEqual(
			{
				transcript: "chat-column chat-list-column pt-4 pb-4 text-body transcript-text",
				dockHasListInset: false,
			},
		);
		expect(CHAT_LIST_COLUMN_CLASS).toBe("chat-column chat-list-column");
	});

	it("gives feed articles upstream's 8px keyboard-nav scroll margins, widened by any edge fade", () =>
	{
		const view = render(
			<SessionChat
				sessionId="session-51"
				shouldScrollToEnd={false}
				lines={messages(2)}
				toolResultMap={new Map()}
			/>,
		);
		const feed = view.container.querySelector("[data-testid='virtualized-transcript']");

		expect(
			feed?.className.split(" ").filter((name) => name.startsWith("[&_[role=article]]:[scroll-margin")),
		).toStrictEqual([
			"[&_[role=article]]:[scroll-margin-top:calc(max(var(--epitaxy-top-fade-height,0px),var(--fade-top,0px))+8px)]",
			"[&_[role=article]]:[scroll-margin-bottom:calc(max(var(--epitaxy-bottom-fade-height,0px)-var(--epitaxy-foot-reserve,0px),0px)+8px)]",
		]);
	});

	it("ends the feed with upstream's XOe end sentinel and marks the follow state on the transcript, and on the scroller in the Focus view (upstream ua)", () =>
	{
		const lines = messages(2);
		const toolResultMap = new Map();
		const chat = (transcriptMode: TranscriptMode) => (
			<SessionChat
				sessionId="session-52"
				initialScrollKey="history-entry-sentinel"
				lines={lines}
				toolResultMap={toolResultMap}
				transcriptMode={transcriptMode}
			/>
		);
		const view = render(chat("normal"));
		const container = view.container.firstElementChild!;
		const following = () => container.getAttribute("data-transcript-following");
		// A fresh visit follows from mount, before the jump lands, so nothing reads the opening frame as the top.
		const beforeFirstScroll = following();
		act(flushAnimationFrames);
		const afterFirstScroll = following();
		const scrollUpThenBackToEnd = () =>
		{
			for (const scrollTop of [8_900, 9_000])
			{
				window.scrollY = scrollTop;
				fireEvent.scroll(window);
			}
		};
		const scrollerMark = () => document.documentElement.getAttribute("data-focus-follows-end");
		const markAfter = (step: () => void) =>
		{
			step();
			return scrollerMark();
		};
		const focusFollowsEnd =
		{
			normalView: scrollerMark(),
			enteredFocusView: markAfter(() =>
			{
				view.rerender(chat("focus"));
			}),
			wheeledUp: markAfter(() =>
				fireEvent.wheel(
					container,
					{
						deltaY: -10,
					},
				),
			),
			backAtEnd: markAfter(scrollUpThenBackToEnd),
			leftFocusView: markAfter(() =>
			{
				view.rerender(chat("normal"));
			}),
			reenteredFocusView: markAfter(() =>
			{
				view.rerender(chat("focus"));
			}),
		};
		act(() =>
		{
			releaseEndFollow(document.documentElement);
		});
		const feed = view.container.querySelector<HTMLElement>("[data-testid='virtualized-transcript']")!;
		const sentinel = feed.lastElementChild!;

		expect(
			{
				feedPositioned: feed.classList.contains("relative"),
				sentinel:
				{
					testId: sentinel.getAttribute("data-testid"),
					attributes: sentinel.getAttributeNames(),
					ariaHidden: sentinel.getAttribute("aria-hidden"),
					className: sentinel.getAttribute("class"),
					style: sentinel.getAttribute("style"),
				},
				following: [beforeFirstScroll, afterFirstScroll, following()],
				focusFollowsEnd,
			},
		).toStrictEqual(
			{
				feedPositioned: true,
				sentinel:
				{
					testId: "transcript-end-sentinel",
					attributes: ["aria-hidden", "data-testid", "class"],
					ariaHidden: "true",
					className: "absolute bottom-0 start-0 h-px w-full pointer-events-none",
					style: null,
				},
				following: ["true", "true", "false"],
				focusFollowsEnd:
				{
					normalView: null,
					enteredFocusView: "",
					wheeledUp: null,
					backAtEnd: "",
					leftFocusView: null,
					reenteredFocusView: "",
				},
			},
		);
		scrollUpThenBackToEnd();
		const markBeforeUnmount = scrollerMark();
		view.unmount();
		expect([markBeforeUnmount, scrollerMark()]).toStrictEqual(["", null]);
	});
});

/** A row of `messages`: each prompt shares its row with the reply after it, and the key names the prompt's line. */
function keyedRow(index: number):
{
	index: string;
	key: string;
}
{
	return {
		index: String(index),
		key: `line-${index * 2}`,
	};
}

describe("SessionChat initial scrolling", () =>
{
	it("mounts a viewport-sized turn window and reveals an unmounted jump target", () =>
	{
		const view = render(
			<SessionChat
				sessionId="session-100"
				shouldScrollToEnd={false}
				lines={messages(100)}
				toolResultMap={new Map()}
			/>,
		);
		const spacers = [...view.container.querySelectorAll<HTMLElement>("[data-transcript-spacer]")];
		const initialState =
		{
			mountedTurns: view.container.querySelectorAll(".group\\/msg").length,
			spacerHeights: spacers.map((spacer) => spacer.style.height),
		};

		let jumpRequested = true;
		act(() =>
		{
			jumpRequested = jumpToMessage(90);
		});

		expect(
			{
				initialState,
				mountedJumpWindowTurns: view.container.querySelectorAll(".group\\/msg").length,
				jumpRequested,
				spacerHeights: spacers.map((spacer) => spacer.style.height),
			},
		).toStrictEqual(
			{
				initialState:
				{
					mountedTurns: 5,
					spacerHeights: ["0px", `${45 * 315}px`],
				},
				mountedJumpWindowTurns: 3,
				jumpRequested: false,
				spacerHeights: [`${44 * 315}px`, `${3 * 315}px`],
			},
		);

		act(flushAnimationFrames);

		expect(scrollIntoView.mock.calls).toStrictEqual([
			[
				{
					block: "center",
					behavior: "smooth",
				},
			],
		]);
	});

	it("reveals an unmounted target a few records after a mounted turn instead of flashing that earlier turn", () =>
	{
		const view = render(
			<SessionChat
				sessionId="session-110"
				shouldScrollToEnd={false}
				lines={messages(100)}
				toolResultMap={new Map()}
			/>,
		);

		let jumpRequested = true;
		act(() =>
		{
			jumpRequested = jumpToMessage(30);
		});
		const flashedBeforeReveal = [...view.container.querySelectorAll<HTMLElement>(".message-highlight")].map(
			(element) => element.dataset["recordIndex"],
		);

		act(flushAnimationFrames);

		expect(
			{
				jumpRequested,
				flashedBeforeReveal,
				scrolledTo: scrollIntoView.mock.instances.map((element) =>
					element instanceof HTMLElement ? element.dataset["recordIndex"] : undefined,
				),
			},
		).toStrictEqual(
			{
				jumpRequested: false,
				flashedBeforeReveal: [],
				scrolledTo: ["30"],
			},
		);
	});

	it("derives the mounted window from the scroll event, not again from a range commit's clamped offset, and keys its rows stably", () =>
	{
		const view = render(
			<SessionChat
				sessionId="session-400"
				shouldScrollToEnd={false}
				lines={messages(100)}
				toolResultMap={new Map()}
			/>,
		);
		const feed = view.container.querySelector<HTMLElement>("[data-testid='virtualized-transcript']")!;
		// The first read is the offset the scroll event reports. Every later read is the offset
		// after the newly mounted rows clamp the scroller, which only a later scroll event may follow.
		let reads = 0;
		feed.getBoundingClientRect = () =>
		{
			reads += 1;
			return DOMRect.fromRect(
				{
					x: 0,
					y: reads === 1 ? -9_000 : -6_000,
					width: 768,
					height: 16_000,
				},
			);
		};

		const mountedRows = () => [...view.container.querySelectorAll<HTMLElement>("[data-transcript-entry-index]")];
		const describeRow = (row: HTMLElement) => (
		{
			index: row.dataset["transcriptEntryIndex"],
			key: row.dataset["entryKey"],
		});

		fireEvent.scroll(document.scrollingElement ?? document.documentElement);
		const rows = mountedRows();
		const scrolled = rows.map(describeRow);
		feed.getBoundingClientRect = () => new DOMRect(0, -9_640, 768, 16_000);
		fireEvent.scroll(document.scrollingElement ?? document.documentElement);

		expect(
			{
				scrolled,
				stillMounted: mountedRows()
					.filter((row) => rows.includes(row))
					.map(describeRow),
			},
		).toStrictEqual(
			{
				scrolled: [27, 28, 29, 30, 31, 32].map(keyedRow),
				stillMounted: [29, 30, 31, 32].map(keyedRow),
			},
		);
	});

	it("scrolls a long session to its end once and does not follow an append after the user scrolls up", () =>
	{
		const initialLines = messages(100);
		const view = render(
			<SessionChat
				sessionId="session-100"
				initialScrollKey="history-entry-100"
				lines={initialLines}
				toolResultMap={new Map()}
			/>,
		);

		act(flushAnimationFrames);
		act(() =>
		{
			observerFor(view.container.firstElementChild!).resize();
		});
		act(flushAnimationFrames);

		Object.defineProperty(
			window,
			"scrollY",
			{
				configurable: true,
				value: 100,
				writable: true,
			},
		);
		fireEvent.scroll(window);
		view.rerender(
			<SessionChat
				sessionId="session-100"
				initialScrollKey="history-entry-100"
				lines={messages(101)}
				toolResultMap={new Map()}
			/>,
		);
		act(() =>
		{
			observerFor(view.container.firstElementChild!).resize();
		});
		act(flushAnimationFrames);

		expect(
			{
				scrollIntoViewCalls: scrollIntoView.mock.calls,
				scrollToCalls: scrollTo.mock.calls,
			},
		).toStrictEqual(
			{
				scrollIntoViewCalls: [],
				scrollToCalls: [
					[
						{
							top: 10_000,
						},
					],
					[
						{
							top: 10_000,
						},
					],
				],
			},
		);
	});

	it("stops following the end once a jump releases it, and follows again on a snap request or a downward scroll to within 1px of the end", () =>
	{
		const view = render(
			<SessionChat
				sessionId="session-100"
				initialScrollKey="history-entry-release"
				lines={messages(100)}
				toolResultMap={new Map()}
			/>,
		);
		const resize = () =>
		{
			act(() =>
			{
				observerFor(view.container.firstElementChild!).resize();
			});
			act(flushAnimationFrames);
		};
		act(flushAnimationFrames);
		const initial = scrollTo.mock.calls.length;
		resize();
		const followed = scrollTo.mock.calls.length - initial;
		act(() =>
		{
			releaseEndFollow(document.documentElement);
		});
		resize();
		const afterRelease = scrollTo.mock.calls.length - initial - followed;
		scrollTo.mockClear();
		act(() =>
		{
			snapToEnd(view.container.querySelector("[role=article]")!);
		});
		const snapped = [...scrollTo.mock.calls];
		scrollTo.mockClear();
		resize();
		const afterSnap = [...scrollTo.mock.calls];
		/** How many times an append snaps to the end once the reader has scrolled to `scrollTop`. */
		const followsAt = (scrollTop: number) =>
		{
			window.scrollY = scrollTop;
			fireEvent.scroll(window);
			scrollTo.mockClear();
			resize();
			return scrollTo.mock.calls.length;
		};
		act(() =>
		{
			releaseEndFollow(document.documentElement);
		});
		const end = 9_000;

		expect(
			{
				followed,
				afterRelease,
				snapped,
				afterSnap,
				releasedThenScrolled:
				{
					upToOnePixel: followsAt(end - 1),
					upToHundredPixels: followsAt(end - 100),
					downToTenPixels: followsAt(end - 10),
					downToOnePixel: followsAt(end - 1),
					restingAtOnePixel: followsAt(end - 1),
					upToTwoPixels: followsAt(end - 2),
					upToThreePixels: followsAt(end - 3),
				},
			},
		).toStrictEqual(
			{
				followed: 1,
				afterRelease: 0,
				snapped: [
					[
						{
							top: 10_000,
						},
					],
				],
				afterSnap: [
					[
						{
							top: 10_000,
						},
					],
				],
				releasedThenScrolled:
				{
					upToOnePixel: 0,
					upToHundredPixels: 0,
					downToTenPixels: 0,
					downToOnePixel: 1,
					restingAtOnePixel: 1,
					upToTwoPixels: 1,
					upToThreePixels: 0,
				},
			},
		);
	});

	it("releases following on a press or Enter on a transcript control, but not on a pane-opening row (upstream ske)", () =>
	{
		const followsAfter = (key: string, act_: (feed: HTMLElement) => void) =>
		{
			const view = render(
				<SessionChat
					sessionId={`session-${key}`}
					initialScrollKey={`history-entry-${key}`}
					lines={messages(4)}
					toolResultMap={new Map()}
				/>,
			);
			act(flushAnimationFrames);
			const feed = view.container.querySelector<HTMLElement>("[data-testid='virtualized-transcript']")!;
			const before = scrollTo.mock.calls.length;
			act(() =>
			{
				act_(feed);
			});
			act(() =>
			{
				observerFor(view.container.firstElementChild!).resize();
			});
			act(flushAnimationFrames);
			const followed = scrollTo.mock.calls.length - before;
			view.unmount();
			return followed;
		};
		const appended = (feed: HTMLElement, html: string, selector: string) =>
		{
			const host = document.createElement("div");
			host.innerHTML = html;
			feed.querySelector("[role=article]")!.append(host);
			return host.querySelector(selector)!;
		};

		const pressShiftTab = (feed: HTMLElement) =>
		{
			fireEvent.keyDown(
				feed,
				{
					key: "Tab",
					shiftKey: true,
				},
			);
		};

		expect(
			{
				untouched: followsAfter("untouched", () => undefined),
				pressedToggle: followsAfter("press", (feed) =>
				{
					fireEvent.pointerDown(appended(feed, '<button aria-expanded="false">Run</button>', "button"));
				}),
				enterOnToggle: followsAfter("enter", (feed) =>
				{
					fireEvent.keyDown(
						appended(feed, '<button aria-expanded="false">Run</button>', "button"),
						{
							key: "Enter",
						},
					);
				}),
				letterOnToggle: followsAfter("letter", (feed) =>
				{
					fireEvent.keyDown(
						appended(feed, '<button aria-expanded="false">Run</button>', "button"),
						{
							key: "a",
						},
					);
				}),
				arrowUp: followsAfter("arrow-up", (feed) =>
				{
					fireEvent.keyDown(
						feed,
						{
							key: "ArrowUp",
						},
					);
				}),
				controlPageUp: followsAfter("control-page-up", (feed) =>
				{
					fireEvent.keyDown(
						feed,
						{
							key: "PageUp",
							ctrlKey: true,
						},
					);
				}),
				shiftTabWithoutScroll: followsAfter("shift-tab", pressShiftTab),
				shiftTabThenScrollDuringResize: followsAfter("shift-tab-scroll", (feed) =>
				{
					observerFor(feed.closest("[data-transcript-following]")!).resize();
					pressShiftTab(feed);
					window.scrollY = 8_900;
					fireEvent.scroll(window);
				}),
				pressedPaneRow: followsAfter("keep", (feed) =>
				{
					fireEvent.pointerDown(
						appended(feed, "<div data-transcript-keeps-pin><span>Agent</span></div>", "span"),
					);
				}),
			},
		).toStrictEqual(
			{
				untouched: 1,
				pressedToggle: 0,
				enterOnToggle: 0,
				letterOnToggle: 1,
				arrowUp: 0,
				controlPageUp: 1,
				shiftTabWithoutScroll: 1,
				shiftTabThenScrollDuringResize: 0,
				pressedPaneRow: 1,
			},
		);
	});

	it("keeps following when Tab brings focus into the transcript, moving it to the last visible article, and stops for other focus off screen (upstream M6)", () =>
	{
		/** Focuses a button at the top, which the browser scrolls to before it reports the focus. */
		const focusEarlyButton = (key: string, before: (button: HTMLElement) => void) =>
		{
			const view = render(
				<div
					data-testid="example-scroller"
					style={
					{
						overflowY: "auto",
					}}
				>
					<SessionChat
						sessionId={`session-focus-${key}`}
						initialScrollKey={`history-entry-focus-${key}`}
						lines={messages(4)}
						toolResultMap={new Map()}
					/>
					<div data-session-footer="">
						<input data-testid="example-composer" />
					</div>
				</div>,
			);
			const scroller = view.getByTestId("example-scroller");
			const end = 1_500;
			const scrollerTo = vi.fn<(options: ScrollToOptions) => void>(() =>
			{
				scroller.scrollTop = end;
			});
			Object.defineProperties(
				scroller,
				{
					scrollHeight:
					{
						configurable: true,
						value: 2_000,
					},
					clientHeight:
					{
						configurable: true,
						value: 500,
					},
					scrollTo:
					{
						configurable: true,
						value: scrollerTo,
					},
				},
			);
			act(flushAnimationFrames);
			fireEvent.scroll(scroller);

			const place = (element: Element, top: number, height: number) =>
			{
				vi.spyOn(element, "getBoundingClientRect").mockImplementation(
					() => new DOMRect(0, top - scroller.scrollTop, 100, height),
				);
			};
			const articles = [...scroller.querySelectorAll("[role=article]")];
			for (const [index, article] of articles.entries()) place(article, index * 1_000, 1_000);
			vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 500));
			const button = document.createElement("button");
			articles[0]!.append(button);
			place(button, 10, 20);
			view.getByTestId("example-composer").focus();
			scrollerTo.mockClear();

			act(() =>
			{
				before(button);
				scroller.scrollTop = 0;
				button.focus();
			});
			const scrolledOnFocus = scrollerTo.mock.calls.length;
			const focused = document.activeElement === button ? "button" : articles.indexOf(document.activeElement!);
			// Rows the jump mounts can still settle a few pixels up, which is no Shift+Tab scroll.
			if (scrolledOnFocus > 0) scroller.scrollTop = end - 10;
			act(() =>
			{
				observerFor(scroller.firstElementChild!).resize();
			});
			fireEvent.scroll(scroller);
			scrollerTo.mockClear();
			act(flushAnimationFrames);
			const result =
			{
				articles: articles.length,
				focused,
				scrolledOnFocus,
				followsAppend: scrollerTo.mock.calls.length,
			};
			view.unmount();
			return result;
		};
		const pressTab = (shiftKey: boolean) => () =>
		{
			fireEvent.keyDown(
				document.activeElement!,
				{
					key: "Tab",
					shiftKey,
				},
			);
		};

		expect(
			{
				withoutTab: focusEarlyButton("plain", () => undefined),
				afterPress: focusEarlyButton("press", (button) =>
				{
					button.dataset["transcriptKeepsPin"] = "";
					fireEvent.pointerDown(button);
				}),
				tab: focusEarlyButton("tab", pressTab(false)),
				shiftTab: focusEarlyButton("shift-tab", pressTab(true)),
			},
		).toStrictEqual(
			{
				withoutTab:
				{
					articles: 2,
					focused: "button",
					scrolledOnFocus: 0,
					followsAppend: 0,
				},
				afterPress:
				{
					articles: 2,
					focused: "button",
					scrolledOnFocus: 0,
					followsAppend: 1,
				},
				tab:
				{
					articles: 2,
					focused: 1,
					scrolledOnFocus: 1,
					followsAppend: 1,
				},
				shiftTab:
				{
					articles: 2,
					focused: 1,
					scrolledOnFocus: 1,
					followsAppend: 1,
				},
			},
		);
	});

	it("keeps a secondary transcript following on plain-text presses and releases on a control (upstream jwe)", () =>
	{
		const followsAfter = (key: string, html: string, selector: string) =>
		{
			const view = render(
				<SessionChat
					sessionId={`session-secondary-${key}`}
					initialScrollKey={`history-entry-secondary-${key}`}
					lines={messages(4)}
					toolResultMap={new Map()}
					followPress="secondary"
				/>,
			);
			act(flushAnimationFrames);
			const feed = view.container.querySelector<HTMLElement>("[data-testid='virtualized-transcript']")!;
			const host = document.createElement("div");
			host.innerHTML = html;
			feed.querySelector("[role=article]")!.append(host);
			const before = scrollTo.mock.calls.length;
			act(() =>
			{
				fireEvent.pointerDown(host.querySelector(selector)!);
			});
			act(() =>
			{
				observerFor(view.container.firstElementChild!).resize();
			});
			act(flushAnimationFrames);
			const followed = scrollTo.mock.calls.length - before;
			view.unmount();
			return followed;
		};

		expect(
			{
				pressedText: followsAfter("text", "<p><span>Plain</span></p>", "span"),
				pressedCardPanel: followsAfter("panel", "<div data-card-panel><span>Card</span></div>", "span"),
				pressedToggle: followsAfter("toggle", '<button aria-expanded="false">Run</button>', "button"),
			},
		).toStrictEqual(
			{
				pressedText: 1,
				pressedCardPanel: 1,
				pressedToggle: 0,
			},
		);
	});

	it("resnaps to the end when the after-rows block grows while pinned, not once a press released it (upstream gTe)", () =>
	{
		const growsAfter = (key: string, press: boolean) =>
		{
			const contentRef = createRef<HTMLDivElement>();
			const view = render(
				<div ref={contentRef}>
					<SessionChat
						sessionId={`session-after-rows-${key}`}
						initialScrollKey={`history-entry-after-rows-${key}`}
						lines={messages(4)}
						toolResultMap={new Map()}
						scrollContentRef={contentRef}
					/>
					<TranscriptAfterRows turnBox={<div data-testid="plan-box" />} />
				</div>,
			);
			act(flushAnimationFrames);
			if (press)
				fireEvent.pointerDown(
					view.container.querySelector("[data-testid='virtualized-transcript'] [role=article]")!,
				);
			const before = scrollTo.mock.calls.length;
			act(() =>
			{
				view.getByTestId("plan-box").style.height = "140px";
				observerFor(view.getByTestId("transcript-after-rows").parentElement!).resize();
			});
			act(flushAnimationFrames);
			const followed = scrollTo.mock.calls.length - before;
			view.unmount();
			return followed;
		};

		expect(
			{
				pinned: growsAfter("pinned", false),
				released: growsAfter("released", true),
			},
		).toStrictEqual(
			{
				pinned: 1,
				released: 0,
			},
		);
	});

	it("re-pins and snaps to the end 500ms after a still click on plain transcript text (upstream k7)", () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		try
		{
			const view = render(
				<SessionChat
					sessionId="session-still-click"
					initialScrollKey="history-entry-still-click"
					lines={messages(4)}
					toolResultMap={new Map()}
				/>,
			);
			act(flushAnimationFrames);
			const before = scrollTo.mock.calls.length;
			const text = view.container.querySelector("[data-testid='virtualized-transcript'] [role=article] p")!;
			act(() =>
			{
				fireEvent.pointerDown(
					text,
					{
						button: 0,
					},
				);
				fireEvent.click(text);
			});
			act(() =>
			{
				vi.advanceTimersByTime(499);
			});
			const early = scrollTo.mock.calls.length - before;
			act(() =>
			{
				vi.advanceTimersByTime(1);
			});
			const repinned = scrollTo.mock.calls.length - before;
			act(() =>
			{
				observerFor(view.container.firstElementChild!).resize();
			});
			act(flushAnimationFrames);

			expect(
				{
					early,
					repinned,
					followsGrowth: scrollTo.mock.calls.length - before - repinned,
				},
			).toStrictEqual(
				{
					early: 0,
					repinned: 1,
					followsGrowth: 1,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("resumes following the end when a tile move restores its scroller to the bottom through upstream's gT", () =>
	{
		const view = render(
			<div
				data-testid="example-scroller"
				style={
				{
					overflowY: "auto",
				}}
			>
				<SessionChat
					sessionId="session-100"
					initialScrollKey="history-entry-tile-move"
					shouldScrollToEnd={false}
					lines={messages(100)}
					toolResultMap={new Map()}
				/>
			</div>,
		);
		const scroller = view.getByTestId("example-scroller");
		const scrollerTo = vi.fn<(options: ScrollToOptions) => void>();
		Object.defineProperty(
			scroller,
			"scrollHeight",
			{
				configurable: true,
				value: 5_000,
			},
		);
		Object.defineProperty(
			scroller,
			"clientHeight",
			{
				configurable: true,
				value: 500,
			},
		);
		Object.defineProperty(
			scroller,
			"scrollTo",
			{
				configurable: true,
				value: scrollerTo,
			},
		);
		act(flushAnimationFrames);
		act(() =>
		{
			// The restore writes before the browser's scroll event; a resize may land in between.
			setScrollTop(scroller, 4_500);
			observerFor(view.container.firstElementChild!.firstElementChild!).resize();
		});
		act(flushAnimationFrames);

		expect(scrollerTo.mock.calls).toStrictEqual([
			[
				{
					top: 5_000,
				},
			],
		]);
	});

	it("rests at the answer's first line in the Focus view when following would hide it under the pinned prompt, and marks where the view was left for the jump control (upstream ga, iX)", async () =>
	{
		vi.stubGlobal("matchMedia", () => (
		{
			matches: false,
			addEventListener: () => undefined,
			removeEventListener: () => undefined,
		}));
		const prompt = messages(1);
		const work: SessionLine =
		{
			type: "assistant",
			uuid: "message-1",
			lineIndex: 1,
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "toolu_test100",
						name: "Bash",
						input:
						{
							command: "echo fabricated",
						},
					},
				],
			},
		};
		const answer: SessionLine =
		{
			type: "assistant",
			uuid: "message-2",
			lineIndex: 2,
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "Fabricated answer",
					},
				],
			},
		};
		const working = [...prompt, work];
		const answering = [...working, answer];
		const toolResultMap = new Map();

		/** The scroller is 600px tall; the answer lands 520 below its top, before the view follows. */
		const answerLands = async (
			key: string,
			{
				distanceToEnd,
				promptTop = -400,
				responding = true,
				finishes = false,
				beforeAnswer = () => undefined,
				watching = true,
				afterRest,
				transcriptMode = "focus",
			}:
			{
				distanceToEnd: number;
				promptTop?: number;
				responding?: boolean;
				finishes?: boolean;
				beforeAnswer?: (scroller: HTMLElement) => void;
				watching?: boolean;
				transcriptMode?: TranscriptMode;
				afterRest?: (
					scroller: HTMLElement,
					update: (lines: SessionLine[], turnInProgress: boolean, growth?: number) => Promise<void>,
				) => Promise<void>;
			},
		) =>
		{
			const chat = (lines: SessionLine[], turnInProgress: boolean) => (
				<div
					data-testid="example-scroller"
					data-pinned-prompt-room="99"
					style={
					{
						overflowY: "auto",
					}}
				>
					<SessionChat
						sessionId={`session-${key}`}
						initialScrollKey={`history-entry-${key}`}
						lines={lines}
						toolResultMap={toolResultMap}
						transcriptMode={transcriptMode}
						turnInProgress={turnInProgress}
					/>
				</div>
			);
			const view = render(chat(working, responding));
			const scroller = view.getByTestId("example-scroller");
			let scrollHeight = 1_600;
			Object.defineProperties(
				scroller,
				{
					scrollHeight:
					{
						get: () => scrollHeight,
					},
					clientHeight:
					{
						value: 600,
					},
					scrollTo:
					{
						value: ({top}: {top: number}) =>
						{
							scroller.scrollTop = Math.min(top, scrollHeight - 600);
						},
					},
				},
			);
			vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
			{
				if (!scroller.contains(this) || this === scroller) return new DOMRect(0, 0, 800, 600);
				const top = this.matches("[data-transcript-prose]")
					? 520
					: this.matches('[data-cds="UserMessage"] > div')
						? promptTop
						: 0;
				return new DOMRect(0, 1_000 + top - scroller.scrollTop, 800, 50);
			});
			await act(async () =>
			{
				flushAnimationFrames();
				await Promise.resolve();
			});
			beforeAnswer(scroller);
			scrollHeight += distanceToEnd;
			await act(async () =>
			{
				view.rerender(chat(answering, responding && !finishes));
				await Promise.resolve();
			});
			// The row's growth scrolls a following view to the end, and the browser reports the scroll.
			observerFor(scroller.firstElementChild!).resize();
			flushAnimationFrames();
			fireEvent.scroll(scroller);
			const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(watching);
			await afterRest?.(scroller, async (lines, turnInProgress, growth = 0) =>
			{
				scrollHeight += growth;
				await act(async () =>
				{
					view.rerender(chat(lines, turnInProgress));
					await Promise.resolve();
				});
			});
			hasFocus.mockRestore();
			const outcome =
			{
				follows: scroller.hasAttribute("data-focus-follows-end"),
				jumpMark: scroller.querySelector("[data-jump-near-end]")?.getAttribute("data-jump-near-end"),
				scrollTop: scroller.scrollTop,
			};
			view.unmount();
			vi.mocked(Element.prototype.getBoundingClientRect).mockRestore();
			return outcome;
		};
		const followed = (distanceToEnd: number) => (
		{
			follows: true,
			jumpMark: undefined,
			scrollTop: 1_000 + distanceToEnd,
		});
		const rested =
		{
			follows: false,
			jumpMark: "1401",
			scrollTop: 1_000 + 520 - 119,
		};
		const reading = (jumpMark: string | undefined) => (
		{
			follows: false,
			jumpMark,
			scrollTop: 1_000,
		});
		const scrollBack = (scroller: HTMLElement) =>
		{
			fireEvent.wheel(
				scroller.firstElementChild!,
				{
					deltaY: -1,
				},
			);
		};
		const nextPrompt = messages(5).slice(4);
		/** Rests, does `first`, then sends another prompt. */
		const promptAfter = async (
			key: string,
			watching: boolean,
			first: (scroller: HTMLElement) => void = () => undefined,
		) =>
			answerLands(
				key,
				{
					distanceToEnd: 600,
					watching,
					afterRest: async (scroller, update) =>
					{
						first(scroller);
						await update([...answering, ...nextPrompt], true);
					},
				},
			);

		expect(
			{
				hidden: await answerLands(
					"hidden",
					{
						distanceToEnd: 600,
					},
				),
				readingAsTurnRuns: await answerLands(
					"reading-runs",
					{
						distanceToEnd: 100,
						beforeAnswer: scrollBack,
					},
				),
				readingAsTurnEnds: await answerLands(
					"reading-ends",
					{
						distanceToEnd: 100,
						finishes: true,
						beforeAnswer: scrollBack,
					},
				),
				readingAsTurnEndsNormally: await answerLands(
					"reading-ends-normally",
					{
						distanceToEnd: 100,
						finishes: true,
						beforeAnswer: scrollBack,
						transcriptMode: "normal",
					},
				),
				hiddenAsTurnEnds: await answerLands(
					"ends",
					{
						distanceToEnd: 420,
						finishes: true,
					},
				),
				nearPrompt: await answerLands(
					"near-prompt",
					{
						distanceToEnd: 460,
						promptTop: 460,
					},
				),
				nearEnd: await answerLands(
					"near-end",
					{
						distanceToEnd: 411,
					},
				),
				fits: await answerLands(
					"fits",
					{
						distanceToEnd: 100,
					},
				),
				neverResponding: await answerLands(
					"finished",
					{
						distanceToEnd: 420,
						responding: false,
					},
				),
				workExpanded: await answerLands(
					"expanded",
					{
						distanceToEnd: 420,
						beforeAnswer: (scroller) =>
						{
							scroller
								.querySelector('[data-transcript-entry-index="1"] [data-cds-row-toggle]')!
								.setAttribute("aria-expanded", "true");
						},
					},
				),
				cardDrawn: await answerLands(
					"card",
					{
						distanceToEnd: 420,
						beforeAnswer: (scroller) =>
						{
							scroller.append(document.createElement("div"));
							scroller.lastElementChild!.setAttribute("data-approval-card-root", "");
						},
					},
				),
				awayPrompt: await promptAfter("away-prompt", false),
				watchingPrompt: await promptAfter("watching-prompt", true),
				awayCard: await answerLands(
					"away-card",
					{
						distanceToEnd: 600,
						watching: false,
						afterRest: async (scroller) =>
						{
							await act(async () =>
							{
								const card = document.createElement("div");
								card.setAttribute("data-approval-card-root", "");
								scroller.append(card);
								await Promise.resolve();
							});
						},
					},
				),
				awayGrowth: await answerLands(
					"away-growth",
					{
						distanceToEnd: 600,
						watching: false,
						afterRest: async (_scroller, update) =>
						{
							await update(answering, false);
							await update(answering, true);
							await update(answering, false, 50);
						},
					},
				),
				awayFinished: await answerLands(
					"away-finished",
					{
						distanceToEnd: 600,
						watching: false,
						afterRest: async (_scroller, update) => update(answering, false, 50),
					},
				),
				placeKept: await promptAfter("place-kept", false, (scroller) =>
				{
					scroller.dispatchEvent(new Event(FOCUS_PLACE_KEPT_EVENT));
				}),
				focusMoved: await promptAfter("focus-moved", false, (scroller) =>
				{
					fireEvent.focusIn(scroller.querySelector("[data-transcript-entry-index]")!);
				}),
				pressed: await promptAfter("pressed", false, (scroller) =>
				{
					fireEvent.pointerDown(scroller.querySelector("[data-transcript-prose]")!);
				}),
				selected: await promptAfter("selected", false, (scroller) =>
				{
					getSelection()!.selectAllChildren(scroller.querySelector("[data-transcript-prose]")!);
				}),
				scrolledAway: await promptAfter("scrolled-away", false, (scroller) =>
				{
					scroller.scrollTop = 1_300;
					fireEvent.scroll(scroller);
				}),
			},
		).toStrictEqual(
			{
				hidden: rested,
				readingAsTurnRuns: reading(undefined),
				readingAsTurnEnds: reading("1000"),
				readingAsTurnEndsNormally: reading("1000"),
				hiddenAsTurnEnds: rested,
				nearPrompt:
				{
					follows: false,
					jumpMark: "1440",
					scrollTop: 1_000 + 520 - 80,
				},
				nearEnd: rested,
				fits: followed(100),
				neverResponding: followed(420),
				workExpanded: followed(420),
				cardDrawn: followed(420),
				awayPrompt: followed(600),
				watchingPrompt: rested,
				awayCard: followed(600),
				awayGrowth: followed(650),
				awayFinished: rested,
				placeKept: rested,
				focusMoved: rested,
				pressed:
				{
					...rested,
					jumpMark: "",
				},
				selected: rested,
				scrolledAway:
				{
					follows: false,
					jumpMark: "1401",
					scrollTop: 1_300,
				},
			},
		);
	});

	it("keeps following when the Focus view's running row is toggled, once or twice (upstream ua)", () =>
	{
		const lines: SessionLine[] = [
			...messages(1),
			{
				type: "assistant",
				uuid: "message-1",
				lineIndex: 1,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_test100",
							name: "Bash",
							input:
							{
								command: "echo fabricated",
							},
						},
					],
				},
			},
		];
		const pressed = (
			key: string,
			{
				transcriptMode = "focus",
				turnInProgress = true,
				cardDrawn = false,
				pointerType = "mouse",
				metaKey = false,
				secondPressAt,
			}:
			{
				transcriptMode?: TranscriptMode;
				turnInProgress?: boolean;
				cardDrawn?: boolean;
				pointerType?: string;
				metaKey?: boolean;
				/** Where a second press lands, on whatever the first one's scroll moved under the pointer. */
				secondPressAt?: number;
			} = {},
		) =>
		{
			const view = render(
				<div data-session-tile="">
					<SessionChat
						sessionId={`session-running-${key}`}
						initialScrollKey={`history-entry-running-${key}`}
						lines={lines}
						toolResultMap={new Map()}
						transcriptMode={transcriptMode}
						turnInProgress={turnInProgress}
					/>
					{cardDrawn && <div data-approval-card-root="" />}
				</div>,
			);
			act(flushAnimationFrames);
			const before = scrollTo.mock.calls.length;
			const toggle = view.container.querySelector("[data-cds-row-toggle]")!;
			const prompt = view.container.querySelector('[data-cds="UserMessage"]')!;
			const press = (target: Element, clientX: number, detail: number) =>
			{
				for (const type of ["pointerdown", "pointerup", "click"])
					fireEvent(
						target,
						new PointerEvent(
							type,
							{
								bubbles: true,
								cancelable: true,
								button: 0,
								clientX,
								clientY: 300,
								detail: type === "click" ? detail : 0,
								pointerType,
								metaKey,
							},
						),
					);
				act(flushAnimationFrames);
			};
			press(toggle, 100, 1);
			if (secondPressAt !== undefined)
			{
				press(prompt, secondPressAt, 2);
				press(toggle, 100, 2);
			}
			const outcome =
			{
				expanded: toggle.getAttribute("aria-expanded"),
				follows: view.container
					.querySelector("[data-transcript-following]")!
					.getAttribute("data-transcript-following"),
				scrolls: scrollTo.mock.calls.length - before,
			};
			view.unmount();
			return outcome;
		};
		const released =
		{
			expanded: "true",
			follows: "false",
			scrolls: 0,
		};

		expect(
			{
				click: pressed("click"),
				doublePress: pressed(
					"double",
					{
						secondPressAt: 108,
					},
				),
				secondPressAway: pressed(
					"away",
					{
						secondPressAt: 109,
					},
				),
				touch: pressed(
					"touch",
					{
						pointerType: "touch",
					},
				),
				keyboardClick: pressed(
					"keyboard",
					{
						pointerType: "",
					},
				),
				modified: pressed(
					"modified",
					{
						metaKey: true,
					},
				),
				cardDrawn: pressed(
					"card",
					{
						cardDrawn: true,
					},
				),
				settled: pressed(
					"settled",
					{
						turnInProgress: false,
					},
				),
				normalView: pressed(
					"normal",
					{
						transcriptMode: "normal",
					},
				),
			},
		).toStrictEqual(
			{
				click:
				{
					expanded: "true",
					follows: "true",
					scrolls: 1,
				},
				doublePress:
				{
					expanded: "true",
					follows: "true",
					scrolls: 3,
				},
				secondPressAway:
				{
					expanded: "true",
					follows: "false",
					scrolls: 1,
				},
				touch: released,
				keyboardClick: released,
				modified: released,
				cardDrawn: released,
				settled: released,
				normalView: released,
			},
		);
	});

	it("leaves a restored session entry at its saved scroll position", () =>
	{
		render(
			<SessionChat
				sessionId="session-200"
				initialScrollKey="history-entry-200"
				shouldScrollToEnd={false}
				lines={messages(100)}
				toolResultMap={new Map()}
			/>,
		);

		act(flushAnimationFrames);

		expect(
			{
				followObservers: followObserverCount(),
				scrollIntoViewCalls: scrollIntoView.mock.calls,
				scrollToCalls: scrollTo.mock.calls,
			},
		).toStrictEqual(
			{
				followObservers: 1,
				scrollIntoViewCalls: [],
				scrollToCalls: [],
			},
		);
	});

	it("scrolls the same session again only when it has a fresh history entry", () =>
	{
		const firstView = render(
			<SessionChat
				sessionId="session-300"
				initialScrollKey="history-entry-300"
				lines={messages(100)}
				toolResultMap={new Map()}
			/>,
		);
		act(flushAnimationFrames);
		firstView.unmount();

		const restoredView = render(
			<SessionChat
				sessionId="session-300"
				initialScrollKey="history-entry-300"
				lines={messages(100)}
				toolResultMap={new Map()}
			/>,
		);
		act(flushAnimationFrames);
		restoredView.unmount();

		render(
			<SessionChat
				sessionId="session-300"
				initialScrollKey="history-entry-301"
				lines={messages(100)}
				toolResultMap={new Map()}
			/>,
		);
		act(flushAnimationFrames);

		expect(
			{
				followObservers: followObserverCount(),
				scrollIntoViewCalls: scrollIntoView.mock.calls,
				scrollToCalls: scrollTo.mock.calls,
			},
		).toStrictEqual(
			{
				followObservers: 3,
				scrollIntoViewCalls: [],
				scrollToCalls: [
					[
						{
							top: 10_000,
						},
					],
					[
						{
							top: 10_000,
						},
					],
				],
			},
		);
	});
});
