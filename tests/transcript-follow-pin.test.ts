// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	type AnswerItem,
	answerBoundary,
	answerFits,
	isNewBoundary,
	restDecision,
	restOffset,
} from "../src/lib/focus-answer-rest";
import
{
	armStillClickRepin,
	focusEntersPinnedTranscript,
	FOLLOW_REPIN_DELAY_MS,
	isRunningRowToggle,
	keyReleasesPin,
	keyScrollsUp,
	pressOrKeyReleasesPin,
	pressReleasesPin,
	secondaryPressKeepsFollow,
	watchTabFocus,
} from "../src/lib/transcript-follow-pin";

function element(html: string, selector: string): Element
{
	const host = document.createElement("div");
	host.innerHTML = html;
	document.body.append(host);
	const found = host.querySelector(selector);
	if (found === null) throw new Error(`No ${selector} in ${html}`);
	return found;
}

afterEach(() =>
{
	document.body.replaceChildren();
});

describe("keyReleasesPin (upstream ske keydown)", () =>
{
	it("releases on Enter or Space on a plain control only", () =>
	{
		const button = element("<button>Toggle</button>", "button");
		expect(
			{
				enter: keyReleasesPin(
					{
						key: "Enter",
						target: button,
					},
				),
				space: keyReleasesPin(
					{
						key: " ",
						target: button,
					},
				),
				letter: keyReleasesPin(
					{
						key: "a",
						target: button,
					},
				),
				textarea: keyReleasesPin(
					{
						key: "Enter",
						target: element("<textarea></textarea>", "textarea"),
					},
				),
				plaintextOnly: keyReleasesPin(
					{
						key: "Enter",
						target: element('<div contenteditable="plaintext-only">x</div>', "div"),
					},
				),
				keepsPin: keyReleasesPin(
					{
						key: "Enter",
						target: element("<div data-transcript-keeps-pin><span>Agent</span></div>", "span"),
					},
				),
			},
		).toStrictEqual(
			{
				enter: true,
				space: true,
				letter: false,
				textarea: false,
				plaintextOnly: false,
				keepsPin: false,
			},
		);
	});
});

describe("keyScrollsUp (upstream sg)", () =>
{
	it("counts the keys that scroll up, and only ArrowUp and Home with a modifier held", () =>
	{
		const scroller = element("<div><p>Reply</p><textarea></textarea></div>", "div");
		const text = scroller.querySelector("p")!;
		const textarea = scroller.querySelector("textarea")!;
		const outside = element("<button>Elsewhere</button>", "button");
		const scrollsUp = (key: string, modifiers: KeyboardEventInit = {}, target: Element = text) =>
		{
			const event = new KeyboardEvent(
				"keydown",
				{
					key,
					...modifiers,
				},
			);
			target.dispatchEvent(event);
			return keyScrollsUp(event, scroller);
		};
		const shift =
		{
			shiftKey: true,
		};
		const control =
		{
			ctrlKey: true,
		};
		const alt =
		{
			altKey: true,
		};
		const meta =
		{
			metaKey: true,
		};
		expect(
			{
				arrowUp: scrollsUp("ArrowUp"),
				pageUp: scrollsUp("PageUp"),
				home: scrollsUp("Home"),
				shiftSpace: scrollsUp(" ", shift),
				shiftTab: scrollsUp("Tab", shift),
				shiftTabInTextarea: scrollsUp("Tab", shift, textarea),
				controlArrowUp: scrollsUp("ArrowUp", control),
				altArrowUp: scrollsUp("ArrowUp", alt),
				metaHome: scrollsUp("Home", meta),
				arrowUpOnBody: scrollsUp("ArrowUp", {}, document.body),
				tab: scrollsUp("Tab"),
				controlShiftTab: scrollsUp(
					"Tab",
					{
						...control,
						...shift,
					},
				),
				controlPageUp: scrollsUp("PageUp", control),
				altPageUp: scrollsUp("PageUp", alt),
				space: scrollsUp(" "),
				arrowDown: scrollsUp("ArrowDown"),
				arrowUpInTextarea: scrollsUp("ArrowUp", {}, textarea),
				arrowUpOutside: scrollsUp("ArrowUp", {}, outside),
			},
		).toStrictEqual(
			{
				arrowUp: true,
				pageUp: true,
				home: true,
				shiftSpace: true,
				shiftTab: true,
				shiftTabInTextarea: true,
				controlArrowUp: true,
				altArrowUp: true,
				metaHome: true,
				arrowUpOnBody: true,
				tab: false,
				controlShiftTab: false,
				controlPageUp: false,
				altPageUp: false,
				space: false,
				arrowDown: false,
				arrowUpInTextarea: false,
				arrowUpOutside: false,
			},
		);
	});
});

describe("pressReleasesPin (upstream ske pointerdown + O7)", () =>
{
	it("keeps the pin for navigating steps, not-rows parts and presses below the bottom overlay", () =>
	{
		const span = element("<p><span>text</span></p>", "span");
		expect(
			{
				plain: pressReleasesPin(
					{
						target: span,
						clientY: 100,
					},
				),
				stepNavigates: pressReleasesPin(
					{
						target: element("<button data-transcript-step-navigates><span>x</span></button>", "span"),
					},
				),
				notRows: pressReleasesPin(
					{
						target: element("<div data-transcript-not-rows><i>x</i></div>", "i"),
					},
				),
				failedSendLink: pressReleasesPin(
					{
						target: element(
							'<div data-failed-send-row><span data-cds="TextLink" role="button"><b>Retry</b></span></div>',
							"b",
						),
					},
				),
				keepsPinFalse: pressReleasesPin(
					{
						target: element('<div data-transcript-keeps-pin="false"><i>x</i></div>', "i"),
					},
				),
				belowOverlay: pressReleasesPin(
					{
						target: span,
						clientY: 900,
					},
					800,
				),
				aboveOverlay: pressReleasesPin(
					{
						target: span,
						clientY: 700,
					},
					800,
				),
			},
		).toStrictEqual(
			{
				plain: true,
				stepNavigates: false,
				notRows: false,
				failedSendLink: false,
				keepsPinFalse: true,
				belowOverlay: false,
				aboveOverlay: true,
			},
		);
	});
});

describe("pressOrKeyReleasesPin (upstream _9)", () =>
{
	it("releases on any press and on Enter/Space outside fields, never on a keep target", () =>
	{
		const span = element("<span>row</span>", "span");
		const press = (target: Element) =>
		{
			const event = new Event("pointerdown");
			Object.defineProperty(
				event,
				"target",
				{
					value: target,
				},
			);
			return pressOrKeyReleasesPin(event);
		};
		const key = (target: Element, name: string) =>
		{
			const event = new KeyboardEvent(
				"keydown",
				{
					key: name,
				},
			);
			Object.defineProperty(
				event,
				"target",
				{
					value: target,
				},
			);
			return pressOrKeyReleasesPin(event);
		};
		expect(
			{
				press: press(span),
				pressKeep: press(element("<div data-transcript-keeps-pin><b>x</b></div>", "b")),
				enter: key(span, "Enter"),
				letter: key(span, "a"),
				enterInTextarea: key(element("<textarea></textarea>", "textarea"), "Enter"),
			},
		).toStrictEqual(
			{
				press: true,
				pressKeep: false,
				enter: true,
				letter: false,
				enterInTextarea: false,
			},
		);
	});
});

describe("secondaryPressKeepsFollow (upstream wU)", () =>
{
	it("keeps following on plain text and card panels, releases on an interactive control", () =>
	{
		const host = document.createElement("div");
		host.innerHTML =
			'<div data-feed><p><b data-id="text">x</b></p><button><span data-id="button">x</span></button><div data-card-panel><button><span data-id="panel-button">x</span></button><span data-id="panel">x</span></div><div data-transcript-step-navigates><span data-id="navigates">x</span></div><span data-unmodified-lines><i data-id="unmodified">x</i></span><div data-text-editor><i data-id="editor">x</i></div><div data-text-editor data-read-only><i data-id="read-only-editor">x</i></div></div>';
		document.body.append(host);
		const feed = host.querySelector("[data-feed]")!;
		const keeps = (id: string) =>
		{
			const target = host.querySelector(`[data-id="${id}"]`)!;
			const path: EventTarget[] = [];
			for (let node: Element | null = target; node !== null; node = node.parentElement) path.push(node);
			path.push(document, window);
			return secondaryPressKeepsFollow(
				{
					target,
					currentTarget: feed,
					composedPath: () => path,
				},
			);
		};
		expect(
			{
				text: keeps("text"),
				button: keeps("button"),
				panel: keeps("panel"),
				panelButton: keeps("panel-button"),
				navigates: keeps("navigates"),
				unmodified: keeps("unmodified"),
				editor: keeps("editor"),
				readOnlyEditor: keeps("read-only-editor"),
			},
		).toStrictEqual(
			{
				text: true,
				button: false,
				panel: true,
				panelButton: false,
				navigates: true,
				unmodified: false,
				editor: false,
				readOnlyEditor: true,
			},
		);
	});
});

describe("armStillClickRepin (upstream k7)", () =>
{
	let scroller: HTMLElement;
	let paragraph: HTMLElement;
	let top: number;
	const repin = vi.fn<() => void>();

	beforeEach(() =>
	{
		vi.useFakeTimers();
		repin.mockReset();
		top = 900;
		scroller = document.createElement("div");
		scroller.innerHTML =
			'<p>Plain text</p><button><span>Toggle</span></button><div role="button">x</div><div data-transcript-click-acts><i>y</i></div><p id="other">Other</p>';
		document.body.append(scroller);
		paragraph = scroller.querySelector("p")!;
	});

	afterEach(() =>
	{
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	function press(target: Element, {button = 0, pinned = true} = {}): void
	{
		armStillClickRepin(
			{
				button,
				target,
				composedPath: () => [target],
			},
			{
				isPinned: () => pinned,
				scroller,
				scrollTop: () => top,
				repin,
			},
		);
	}

	function click(target: Element): void
	{
		target.dispatchEvent(
			new MouseEvent(
				"click",
				{
					bubbles: true,
				},
			),
		);
	}

	it("re-pins 500ms after a still click on plain text, not at 499ms", () =>
	{
		press(paragraph);
		click(paragraph);
		vi.advanceTimersByTime(FOLLOW_REPIN_DELAY_MS - 1);
		const early = repin.mock.calls.length;
		vi.advanceTimersByTime(1);
		expect(
			{
				early,
				late: repin.mock.calls.length,
			},
		).toStrictEqual(
			{
				early: 0,
				late: 1,
			},
		);
	});

	it("keeps the pin released when the scroll moved, a selection was made, or the click landed elsewhere", () =>
	{
		press(paragraph);
		click(paragraph);
		top = 800;
		vi.advanceTimersByTime(FOLLOW_REPIN_DELAY_MS);
		const scrolled = repin.mock.calls.length;

		top = 900;
		vi.spyOn(window, "getSelection").mockReturnValue(
			{
				isCollapsed: false,
			} as Selection,
		);
		press(paragraph);
		click(paragraph);
		vi.advanceTimersByTime(FOLLOW_REPIN_DELAY_MS);
		const selected = repin.mock.calls.length;
		vi.restoreAllMocks();

		press(paragraph);
		click(scroller.querySelector("#other")!);
		vi.advanceTimersByTime(FOLLOW_REPIN_DELAY_MS);

		expect(
			{
				scrolled,
				selected,
				elsewhere: repin.mock.calls.length,
			},
		).toStrictEqual(
			{
				scrolled: 0,
				selected: 0,
				elsewhere: 0,
			},
		);
	});

	it("never arms for a secondary button, an interactive target, or an unpinned list", () =>
	{
		const targets = [
			scroller.querySelector("button span")!,
			scroller.querySelector('[role="button"]')!,
			scroller.querySelector("[data-transcript-click-acts] i")!,
		];
		press(
			paragraph,
			{
				button: 2,
			},
		);
		click(paragraph);
		press(
			paragraph,
			{
				pinned: false,
			},
		);
		click(paragraph);
		for (const target of targets)
		{
			press(target);
			click(target);
		}
		vi.advanceTimersByTime(FOLLOW_REPIN_DELAY_MS);
		expect(repin.mock.calls.length).toBe(0);
	});

	it("drops a pending re-pin when another press lands in the scroller", () =>
	{
		press(paragraph);
		click(paragraph);
		vi.advanceTimersByTime(100);
		paragraph.dispatchEvent(
			new Event(
				"pointerdown",
				{
					bubbles: true,
					composed: true,
				},
			),
		);
		vi.advanceTimersByTime(FOLLOW_REPIN_DELAY_MS);
		expect(repin.mock.calls.length).toBe(0);
	});
});

describe("focusEntersPinnedTranscript (upstream M6)", () =>
{
	const PRESSED_LONG_AGO = Number.NEGATIVE_INFINITY;
	let scroller: HTMLElement;

	/** 300px of view over 900px of content: `scrollTop` 600 is the tail. */
	function transcript(html: string, scrollTop: number): void
	{
		document.body.innerHTML = `<input id="composer"><div id="scroller">${html}</div>`;
		scroller = document.querySelector<HTMLElement>("#scroller")!;
		Object.defineProperties(
			scroller,
			{
				scrollHeight:
				{
					value: 900,
				},
				clientHeight:
				{
					value: 300,
				},
			},
		);
		scroller.scrollTop = scrollTop;
		vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 300));
		for (const placed of scroller.querySelectorAll<HTMLElement>("[data-top]"))
		{
			const top = Number(placed.dataset["top"]) - scrollTop;
			vi.spyOn(placed, "getBoundingClientRect").mockReturnValue(
				new DOMRect(0, top, 100, Number(placed.dataset["height"])),
			);
		}
	}

	const ARTICLES =
		'<div id="first" role="article" tabindex="-1" data-top="0" data-height="300"><button id="early" data-top="10" data-height="20">x</button></div>' +
		'<div id="second" role="article" tabindex="-1" data-top="300" data-height="300"></div>' +
		'<div id="last" role="article" tabindex="0" data-top="600" data-height="300"><button id="late" data-top="700" data-height="20">x</button></div>';

	function focus(
		id: string,
		{
			html = ARTICLES,
			scrollTop = 500,
			tab = true,
			pointerDownAt = PRESSED_LONG_AGO,
			pinned = true,
			from = "composer",
		}:
		{
			html?: string;
			scrollTop?: number;
			tab?: boolean | null;
			pointerDownAt?: number;
			pinned?: boolean;
			from?: string | null;
		} = {},
	)
	{
		transcript(html, scrollTop);
		const target = document.querySelector<HTMLElement>(`#${id}`)!;
		const calls: string[] = [];
		let returned: boolean | undefined;
		target.focus();
		scroller.addEventListener(
			"focusin",
			(event) =>
			{
				if (returned !== undefined) return;
				returned = focusEntersPinnedTranscript(
					event,
					{
						scroller,
						pointerDownAt,
						tabPresses:
							tab === null
								? null
								:
									{
										isTabFocus: () => tab,
									},
						isPinned: () => pinned,
						scrollToTail: () => calls.push("scrollToTail"),
						setPinned: (next) => calls.push(`setPinned ${next}`),
					},
				);
			},
			{
				capture: true,
			},
		);
		target.addEventListener("focusin", () => calls.push("reached target"));
		target.dispatchEvent(
			new FocusEvent(
				"focusin",
				{
					bubbles: true,
					relatedTarget: from === null ? null : document.querySelector(`#${from}`),
				},
			),
		);
		return {
			returned,
			calls,
			focused: document.activeElement?.id,
		};
	}

	afterEach(() =>
	{
		vi.restoreAllMocks();
	});

	it("keeps Tab focus on what the tail shows, and releases follow for any other focus off it", () =>
	{
		const untouched = (focused: string) => (
		{
			returned: false,
			calls: ["reached target"],
			focused,
		});
		const released = (focused: string) => (
		{
			returned: false,
			calls: ["setPinned false", "reached target"],
			focused,
		});
		const noTab =
		{
			tab: false,
		};
		vi.spyOn(performance, "now").mockReturnValue(10_000);
		expect(
			{
				tabOffScreen: focus("early"),
				untrackedOffScreen: focus(
					"early",
					{
						tab: null,
					},
				),
				tabOnScreen: focus("late"),
				tabNoArticle: focus(
					"early",
					{
						html: '<button id="early" data-top="10" data-height="20">x</button><a id="link" href="#x" data-top="620" data-height="20">x</a><button id="disabled" disabled data-top="650" data-height="20">x</button><i id="skipped" tabindex="-1" data-top="680" data-height="20">x</i><button id="cut" data-top="890" data-height="20">x</button>',
					},
				),
				tabNothingVisible: focus(
					"early",
					{
						html: '<button id="early" data-top="10" data-height="20">x</button>',
					},
				),
				tabNearTail: focus(
					"early",
					{
						scrollTop: 598,
					},
				),
				tabJustPastNearTail: focus(
					"early",
					{
						scrollTop: 597,
					},
				),
				otherFirstArticle: focus("first", noTab),
				otherFirstArticleAtTail: focus(
					"first",
					{
						...noTab,
						scrollTop: 600,
					},
				),
				otherLastArticle: focus("last", noTab),
				otherInLastArticle: focus("late", noTab),
				otherCutOffInLastArticle: focus(
					"cut",
					{
						...noTab,
						html: '<div role="article" data-top="600" data-height="300"><button id="cut" data-top="890" data-height="20">x</button></div>',
					},
				),
				otherFocusGuard: focus(
					"guard",
					{
						...noTab,
						html: '<span id="guard" tabindex="0" data-base-ui-focus-guard data-top="0" data-height="1"></span>',
					},
				),
				pressed400msAgo: focus(
					"first",
					{
						...noTab,
						pointerDownAt: 9600,
					},
				),
				pressed500msAgo: focus(
					"first",
					{
						...noTab,
						pointerDownAt: 9500,
					},
				),
				fromInside: focus(
					"first",
					{
						...noTab,
						from: "late",
					},
				),
				fromDock: focus(
					"early",
					{
						html:
							ARTICLES +
							'<div data-session-footer><button id="send" data-top="880" data-height="20">x</button></div>',
						from: "send",
					},
				),
				tabNothingVisibleButDock: focus(
					"early",
					{
						html: '<button id="early" data-top="10" data-height="20">x</button><div data-session-footer><button id="send" data-top="880" data-height="20">x</button></div>',
						from: "send",
					},
				),
				fromScroller: focus(
					"first",
					{
						...noTab,
						from: "scroller",
					},
				),
				fromNowhere: focus(
					"first",
					{
						...noTab,
						from: null,
					},
				),
				notPinned: focus(
					"first",
					{
						...noTab,
						pinned: false,
					},
				),
			},
		).toStrictEqual(
			{
				tabOffScreen:
				{
					returned: true,
					calls: ["scrollToTail"],
					focused: "last",
				},
				untrackedOffScreen:
				{
					returned: true,
					calls: ["scrollToTail"],
					focused: "last",
				},
				tabOnScreen:
				{
					returned: false,
					calls: ["scrollToTail", "reached target"],
					focused: "late",
				},
				tabNoArticle:
				{
					returned: true,
					calls: ["scrollToTail"],
					focused: "link",
				},
				tabNothingVisible: released("early"),
				tabNearTail: untouched("early"),
				tabJustPastNearTail:
				{
					returned: true,
					calls: ["scrollToTail"],
					focused: "last",
				},
				otherFirstArticle: released("first"),
				otherFirstArticleAtTail: released("first"),
				otherLastArticle: untouched("last"),
				otherInLastArticle: untouched("late"),
				otherCutOffInLastArticle: released("cut"),
				otherFocusGuard: untouched("guard"),
				pressed400msAgo: untouched("first"),
				pressed500msAgo: released("first"),
				fromInside: untouched("first"),
				fromDock:
				{
					returned: true,
					calls: ["scrollToTail"],
					focused: "last",
				},
				tabNothingVisibleButDock: released("early"),
				fromScroller: released("first"),
				fromNowhere: untouched("first"),
				notPinned: untouched("first"),
			},
		);
	});
});

describe("watchTabFocus (upstream ca5deb7fc r, k6)", () =>
{
	it("reports the first focus after a Tab press until the key comes up, and shares one watch per document", () =>
	{
		document.body.innerHTML =
			'<button id="a">x</button><button id="b">x</button><i id="guard" tabindex="0" data-base-ui-focus-guard></i>';
		const a = document.querySelector<HTMLElement>("#a")!;
		const b = document.querySelector<HTMLElement>("#b")!;
		const guard = document.querySelector<HTMLElement>("#guard")!;
		const watch = watchTabFocus(document);
		const other = watchTabFocus(document);
		const key = (type: string, init: KeyboardEventInit = {}) =>
		{
			const event = new KeyboardEvent(
				type,
				{
					key: "Tab",
					bubbles: true,
					cancelable: true,
					...init,
				},
			);
			document.body.dispatchEvent(event);
			return event;
		};
		const focusin = (target: Element) =>
			target.dispatchEvent(
				new FocusEvent(
					"focusin",
					{
						bubbles: true,
					},
				),
			);
		/** Whether `a` is the Tab focus after `press`, a focus on `a`, then `then`. */
		const after = (press: () => void, then: () => void = () => undefined) =>
		{
			press();
			focusin(a);
			then();
			const isTabFocus = watch.isTabFocus(a);
			a.focus();
			key("keyup");
			return isTabFocus;
		};
		const tab = () => key("keydown");

		expect(
			{
				tab: after(tab),
				shiftTab: after(() =>
					key(
						"keydown",
						{
							shiftKey: true,
						},
					),
				),
				noPress: after(() => undefined),
				otherKey: after(() =>
					key(
						"keydown",
						{
							key: "a",
						},
					),
				),
				controlTab: after(() =>
					key(
						"keydown",
						{
							ctrlKey: true,
						},
					),
				),
				metaTab: after(() =>
					key(
						"keydown",
						{
							metaKey: true,
						},
					),
				),
				defaultPrevented: after(() =>
				{
					tab().preventDefault();
				}),
				keyup: after(tab, () => key("keyup")),
				keyupOnGuard: after(tab, () =>
				{
					guard.focus();
					key("keyup");
				}),
				blur: after(tab, () => window.dispatchEvent(new Event("blur"))),
				secondFocus: after(() =>
				{
					tab();
					focusin(b);
				}),
				guardThenFocus: after(() =>
				{
					tab();
					focusin(guard);
				}),
				duringKeydown: after(() =>
				{
					document.body.addEventListener(
						"keydown",
						() => focusin(b),
						{
							once: true,
						},
					);
					tab();
				}),
				nothing: watch.isTabFocus(null),
				// Stopping one handle twice must not end the other's watch.
				otherStoppedTwice: after(() =>
				{
					other.stop();
					other.stop();
					tab();
				}),
				allStopped: after(() =>
				{
					watch.stop();
					tab();
				}),
			},
		).toStrictEqual(
			{
				tab: true,
				shiftTab: true,
				noPress: false,
				otherKey: false,
				controlTab: false,
				metaTab: false,
				defaultPrevented: false,
				keyup: false,
				keyupOnGuard: true,
				blur: false,
				secondFocus: false,
				guardThenFocus: true,
				duringKeydown: true,
				nothing: false,
				otherStoppedTwice: true,
				allStopped: false,
			},
		);
	});
});

describe("isRunningRowToggle (upstream c0b85942d la)", () =>
{
	it("matches only the own toggle of a status row that the running row's mark follows", () =>
	{
		const row = (sibling: string) =>
			`<div><div data-turn-status><button data-cds-row-toggle><i>x</i></button><div><button data-cds-row-toggle><b>x</b></button><p>x</p></div></div>${sibling}</div>`;
		const mark = "<div data-focus-after-running-row></div>";
		expect(
			{
				running: isRunningRowToggle(element(row(mark), "i")),
				settled: isRunningRowToggle(element(row(""), "i")),
				otherSibling: isRunningRowToggle(element(row(`<div></div>${mark}`), "i")),
				nestedStep: isRunningRowToggle(element(row(mark), "b")),
				body: isRunningRowToggle(element(row(mark), "p")),
				noTarget: isRunningRowToggle(null),
			},
		).toStrictEqual(
			{
				running: true,
				settled: false,
				otherSibling: false,
				nestedStep: false,
				body: false,
				noTarget: false,
			},
		);
	});
});

describe("the Focus view's answer rest (upstream c0b85942d ga)", () =>
{
	it("finds where the work turns into the answer, and rests there when following would hide its first line", () =>
	{
		const items = (...keys: string[]): AnswerItem[] =>
			keys.map((key) => (
			{
				key,
				kind: key.startsWith("work") ? "work" : key.startsWith("words") ? "words" : "other",
			}));
		const working = items("work1", "work2");
		const answering = items("work1", "work2", "words1");
		const held =
		{
			key: "words1",
			text: "First line",
		};

		expect(
			{
				boundary:
				{
					afterWork: answerBoundary(items("work1", "work2", "words1", "words2")),
					betweenSteps: answerBoundary(items("work1", "words1", "work2", "words2")),
					noWork: answerBoundary(items("words1")),
					afterOther: answerBoundary(items("work1", "other1", "words1")),
					stillWorking: answerBoundary(working),
					empty: answerBoundary([]),
				},
				isNew:
				{
					fresh: isNewBoundary(
						{
							previous: working,
							next: answering,
							boundary: 2,
						},
					),
					seenAgain: isNewBoundary(
						{
							previous: answering,
							next: answering,
							boundary: 2,
						},
					),
					noBoundary: isNewBoundary(
						{
							previous: working,
							next: working,
							boundary: -1,
							held,
						},
					),
					workNeverSeen: isNewBoundary(
						{
							previous: items("work1"),
							next: answering,
							boundary: 2,
						},
					),
					wordsReplaced: isNewBoundary(
						{
							previous: answering,
							next: items("work1", "work2", "words2"),
							boundary: 2,
						},
					),
					tailWorkGone: isNewBoundary(
						{
							previous: items("work1", "words1", "work2"),
							next: items("work1", "words2"),
							boundary: 1,
						},
					),
					heldUnchanged: isNewBoundary(
						{
							previous: answering,
							next: answering,
							boundary: 2,
							held,
							currentText: "First line",
						},
					),
					heldGrew: isNewBoundary(
						{
							previous: answering,
							next: answering,
							boundary: 2,
							held,
							currentText: "First line and more",
						},
					),
					heldWithoutText: isNewBoundary(
						{
							previous: answering,
							next: answering,
							boundary: 2,
							held:
							{
								key: "words1",
							},
							currentText: "First line",
						},
					),
					heldElsewhere: isNewBoundary(
						{
							previous: answering,
							next: answering,
							boundary: 2,
							held:
							{
								key: "words9",
							},
						},
					),
				},
				fits:
				{
					wellBelowCopy: answerFits(
						{
							elementTop: 500,
							usableTop: 0,
							distanceToEnd: 300,
							room: 99,
						},
					),
					underCopy: answerFits(
						{
							elementTop: 500,
							usableTop: 0,
							distanceToEnd: 400,
							room: 99,
						},
					),
					justBelowCopy: answerFits(
						{
							elementTop: 468,
							usableTop: 50,
							distanceToEnd: 300,
							room: 99,
						},
					),
					justUnderCopy: answerFits(
						{
							elementTop: 467,
							usableTop: 50,
							distanceToEnd: 300,
							room: 99,
						},
					),
				},
				decision:
				{
					fitsWhileResponding: restDecision(
						{
							fits: true,
							responding: true,
						},
					),
					fitsWhenFinished: restDecision(
						{
							fits: true,
							responding: false,
						},
					),
					hiddenWhileResponding: restDecision(
						{
							fits: false,
							responding: true,
						},
					),
					hiddenWhenFinished: restDecision(
						{
							fits: false,
							responding: false,
						},
					),
				},
				offset:
				{
					nearPrompt: restOffset(
						{
							elementTopInRow: 40,
							room: 99,
							promptDistance: 60,
						},
					),
					farFromPrompt: restOffset(
						{
							elementTopInRow: 40,
							room: 99,
							promptDistance: 500,
						},
					),
					promptNotLoaded: restOffset(
						{
							elementTopInRow: 40,
							room: 99,
						},
					),
				},
			},
		).toStrictEqual(
			{
				boundary:
				{
					afterWork: 2,
					betweenSteps: 3,
					noWork: -1,
					afterOther: -1,
					stillWorking: -1,
					empty: -1,
				},
				isNew:
				{
					fresh: true,
					seenAgain: false,
					noBoundary: false,
					workNeverSeen: false,
					wordsReplaced: false,
					tailWorkGone: true,
					heldUnchanged: true,
					heldGrew: false,
					heldWithoutText: true,
					heldElsewhere: false,
				},
				fits:
				{
					wellBelowCopy: true,
					underCopy: false,
					justBelowCopy: true,
					justUnderCopy: false,
				},
				decision:
				{
					fitsWhileResponding: "hold",
					fitsWhenFinished: "follow",
					hiddenWhileResponding: "rest",
					hiddenWhenFinished: "rest",
				},
				offset:
				{
					nearPrompt: -40,
					farFromPrompt: -79,
					promptNotLoaded: -79,
				},
			},
		);
	});
});
