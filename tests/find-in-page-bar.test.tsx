// @vitest-environment jsdom

import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {createRef} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {FindInPage} from "../src/components/find-in-page-bar";
import {type FindableTerminal, TerminalFindBar} from "../src/components/terminal-find-bar";
import {cdsButtonClass} from "../src/components/ui/cds-button";
import {CDS_ICON_ONLY_DISABLED} from "../src/components/ui/cds-button-disabled";
import {registerTruncatingLabel} from "../src/lib/find-in-page/label-shift";
import {endFind, registerFindProvider} from "../src/lib/find-in-page/store";
import type {TerminalFindStep} from "../src/lib/terminal-find";
import {fakeTerminal} from "./helpers/fake-terminal";

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";

const BAR_CLASS =
	"rounded-card bg-surface-2 shadow-panel-sm-cds forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText] fixed end-4 top-14 flex max-w-[calc(100%-var(--spacing)*8)] items-center gap-1 py-1 ps-2 pe-1";
const INPUT_CLASS =
	"w-48 min-w-0 border-0 bg-transparent outline-none text-body text-primary placeholder:text-ink-muted hide-focus-ring";
const STATUS_CLASS = "whitespace-nowrap text-footnote text-muted-as-secondary tabular-nums";
const BUTTON_CLASS = `${cdsButtonClass("ghost")} aspect-square w-control !px-0 ${CDS_ICON_ONLY_DISABLED}`;

/** A page with three "e"s outside the bar, and a provider so the bar is on offer. */
function setup():
{
	opener: HTMLButtonElement;
	off: () => void;
}
{
	document.body.innerHTML = '<main><button id="opener">open</button><p>one</p><p>three</p></main>';
	const off = registerFindProvider(
		{
			surface: "test",
			count: () => 0,
			show: () => undefined,
			clear: () => undefined,
			getScopeEl: () => null,
		},
	);
	render(<FindInPage />);
	const opener = document.getElementById("opener") as HTMLButtonElement;
	opener.focus();
	return {
		opener,
		off,
	};
}

function pressFind(init: KeyboardEventInit = {}): KeyboardEvent
{
	const event = new KeyboardEvent(
		"keydown",
		{
			key: "f",
			metaKey: true,
			bubbles: true,
			cancelable: true,
			...init,
		},
	);
	act(() =>
	{
		window.dispatchEvent(event);
	});
	return event;
}

function bar(): HTMLElement | null
{
	return document.querySelector("[data-find-in-page-bar]");
}

function input(): HTMLInputElement
{
	const element = document.querySelector<HTMLInputElement>("[data-find-in-page-bar] input");
	if (element === null) throw new Error("the find bar is closed");
	return element;
}

function status(): string
{
	return document.querySelector('[data-find-in-page-bar] [role="status"]')?.textContent ?? "missing";
}

function buttons(): Record<string, boolean>
{
	return Object.fromEntries(
		[...document.querySelectorAll<HTMLButtonElement>("[data-find-in-page-bar] button")].map((button) => [
			button.getAttribute("aria-label"),
			button.disabled,
		]),
	);
}

function type(value: string): void
{
	fireEvent.change(
		input(),
		{
			target:
			{
				value,
			},
		},
	);
	act(() =>
	{
		vi.advanceTimersByTime(120);
	});
}

function key(target: EventTarget, init: KeyboardEventInit): void
{
	act(() =>
	{
		target.dispatchEvent(
			new KeyboardEvent(
				"keydown",
				{
					bubbles: true,
					cancelable: true,
					...init,
				},
			),
		);
	});
}

describe("FindInPage", () =>
{
	const offs: (() => void)[] = [];

	beforeEach(() =>
	{
		vi.useFakeTimers();
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		// jsdom lays nothing out and has no Range rects; this file's ranges all count as laid out.
		Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 10, 10);
	});

	afterEach(() =>
	{
		Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
		cleanup();
		for (const off of offs.splice(0)) off();
		endFind();
		vi.useRealTimers();
		vi.restoreAllMocks();
		document.body.innerHTML = "";
	});

	it("renders upstream's markup, focused, with an empty status and only Close enabled", () =>
	{
		offs.push(setup().off);
		const event = pressFind();
		const root = bar();
		expect(
			{
				prevented: event.defaultPrevented,
				role: root?.getAttribute("role"),
				tabIndex: root?.getAttribute("tabindex"),
				scope: root?.getAttribute("data-find-provider-scope"),
				cds: root?.getAttribute("data-cds"),
				surface: root?.getAttribute("data-surface"),
				overlay: root?.getAttribute("data-find-overlay"),
				escapeOwner: root?.getAttribute("data-escape-owner"),
				ownsBareDigits: root?.getAttribute("data-owns-bare-digits"),
				className: root?.className,
				zIndex: root?.style.zIndex,
				pageBg: root?.style.getPropertyValue("--cds-page-bg"),
				portaled: root?.parentElement?.parentElement === document.body,
				input:
				{
					className: input().className,
					label: input().getAttribute("aria-label"),
					placeholder: input().placeholder,
					spellcheck: input().getAttribute("spellcheck"),
					autocomplete: input().getAttribute("autocomplete"),
					focused: document.activeElement === input(),
				},
				status:
				{
					text: status(),
					className: document.querySelector('[role="status"]')?.className,
					atomic: document.querySelector('[role="status"]')?.getAttribute("aria-atomic"),
				},
				buttonClasses: [...document.querySelectorAll("[data-find-in-page-bar] button")].map((b) => b.className),
				buttonCds: [...document.querySelectorAll("[data-find-in-page-bar] button")].map((b) => [
					b.getAttribute("data-cds"),
					b.getAttribute("data-cds-icon-only"),
					b.getAttribute("data-cds-ghost"),
					b.querySelector<SVGElement>("[data-cds=Icon]")?.style.fontSize,
				]),
				buttons: buttons(),
			},
		).toStrictEqual(
			{
				prevented: true,
				role: "search",
				tabIndex: "-1",
				scope: "",
				cds: "Surface",
				surface: "panel",
				overlay: "",
				escapeOwner: "",
				ownsBareDigits: "",
				className: BAR_CLASS,
				zIndex: "9000",
				pageBg: "var(--color-surface-2)",
				portaled: true,
				input:
				{
					className: INPUT_CLASS,
					label: "Find",
					placeholder: "Find…",
					spellcheck: "false",
					autocomplete: "off",
					focused: true,
				},
				status:
				{
					text: "",
					className: STATUS_CLASS,
					atomic: "true",
				},
				buttonClasses: [BUTTON_CLASS, BUTTON_CLASS, BUTTON_CLASS],
				buttonCds: [
					["Button", "", "", "calc(1.25rem * var(--cds-rem-scale, 1))"],
					["Button", "", "", "calc(1.25rem * var(--cds-rem-scale, 1))"],
					["Button", "", "", "calc(1.25rem * var(--cds-rem-scale, 1))"],
				],
				buttons:
				{
					"Go to previous match": true,
					"Go to next match": true,
					"Close find bar": false,
				},
			},
		);
	});

	it("searches 120ms after typing, steps with wrap and reports 0/0 with no matches", () =>
	{
		offs.push(setup().off);
		pressFind();
		fireEvent.compositionStart(input());
		fireEvent.change(
			input(),
			{
				target:
				{
					value: "o",
				},
			},
		);
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});
		const composing = status();
		fireEvent.compositionEnd(input());
		fireEvent.change(
			input(),
			{
				target:
				{
					value: "e",
				},
			},
		);
		const beforeDebounce = status();
		act(() =>
		{
			vi.advanceTimersByTime(120);
		});
		const found = status();
		key(
			input(),
			{
				key: "Enter",
			},
		);
		const next = status();
		key(
			input(),
			{
				key: "Enter",
			},
		);
		key(
			input(),
			{
				key: "Enter",
			},
		);
		const wrapped = status();
		key(
			input(),
			{
				key: "Enter",
				shiftKey: true,
			},
		);
		const back = status();
		key(
			document.body,
			{
				key: "g",
				metaKey: true,
			},
		);
		const commandG = status();
		key(
			document.body,
			{
				key: "F3",
				shiftKey: true,
			},
		);
		const shiftF3 = status();
		const foundButtons = buttons();
		type("zzqxq");
		expect(
			{
				composing,
				beforeDebounce,
				found,
				next,
				wrapped,
				back,
				commandG,
				shiftF3,
				foundButtons,
				missing: status(),
				missingButtons: buttons(),
			},
		).toStrictEqual(
			{
				// "one" and "three" twice: "open" sits inside the opener button and counts too.
				composing: "",
				beforeDebounce: "",
				found: "1/4",
				next: "2/4",
				wrapped: "4/4",
				back: "3/4",
				commandG: "4/4",
				shiftF3: "3/4",
				foundButtons:
				{
					"Go to previous match": false,
					"Go to next match": false,
					"Close find bar": false,
				},
				missing: "0/0",
				missingButtons:
				{
					"Go to previous match": true,
					"Go to next match": true,
					"Close find bar": false,
				},
			},
		);
	});

	it("closes on Escape and returns focus to the opener; reopens empty", () =>
	{
		const {opener, off} = setup();
		offs.push(off);
		pressFind();
		type("e");
		key(
			input(),
			{
				key: "Escape",
			},
		);
		const closed = bar() === null;
		const refocused = document.activeElement === opener;
		pressFind();
		expect(
			{
				closed,
				refocused,
				reopenedQuery: input().value,
				reopenedStatus: status(),
			},
		).toStrictEqual(
			{
				closed: true,
				refocused: true,
				reopenedQuery: "",
				reopenedStatus: "",
			},
		);
	});

	it("refocuses and selects the input on ⌘F while open", () =>
	{
		const {opener, off} = setup();
		offs.push(off);
		pressFind();
		type("one");
		opener.focus();
		pressFind();
		expect(
			{
				focused: document.activeElement === input(),
				selection: [input().selectionStart, input().selectionEnd],
			},
		).toStrictEqual(
			{
				focused: true,
				selection: [0, 3],
			},
		);
	});

	it("closes without moving focus when a modal dialog opens", async () =>
	{
		const {off} = setup();
		offs.push(off);
		pressFind();
		const dialog = document.createElement("div");
		dialog.setAttribute("role", "dialog");
		dialog.setAttribute("aria-modal", "true");
		dialog.tabIndex = -1;
		// The overlay observer reports in a microtask.
		await act(async () =>
		{
			document.body.append(dialog);
			dialog.focus();
			await Promise.resolve();
		});
		expect(
			{
				closed: bar() === null,
				focusInDialog: document.activeElement === dialog,
			},
		).toStrictEqual(
			{
				closed: true,
				focusInDialog: true,
			},
		);
	});

	it("stays closed without a provider, after an earlier handler took ⌘F, or under a modal dialog", () =>
	{
		document.body.innerHTML = "<p>text</p>";
		render(<FindInPage />);
		const noProvider = pressFind();
		const noProviderOpened = bar() !== null;
		offs.push(
			registerFindProvider(
				{
					surface: "test",
					count: () => 0,
					show: () => undefined,
					clear: () => undefined,
					getScopeEl: () => null,
				},
			),
		);
		const takeFind = (event: KeyboardEvent) =>
		{
			event.preventDefault();
		};
		window.addEventListener(
			"keydown",
			takeFind,
			{
				capture: true,
			},
		);
		pressFind();
		const takenOpened = bar() !== null;
		window.removeEventListener(
			"keydown",
			takeFind,
			{
				capture: true,
			},
		);
		const dialog = document.createElement("div");
		dialog.setAttribute("role", "dialog");
		dialog.setAttribute("aria-modal", "true");
		document.body.append(dialog);
		const underDialog = pressFind();
		const dialogOpened = bar() !== null;
		dialog.remove();
		const ctrlOnMac = pressFind(
			{
				metaKey: false,
				ctrlKey: true,
			},
		);
		expect(
			{
				noProvider: [noProvider.defaultPrevented, noProviderOpened],
				takenOpened,
				underDialog: [underDialog.defaultPrevented, dialogOpened],
				ctrlOnMac: [ctrlOnMac.defaultPrevented, bar() !== null],
			},
		).toStrictEqual(
			{
				noProvider: [false, false],
				takenOpened: false,
				underDialog: [false, false],
				ctrlOnMac: [false, false],
			},
		);
	});

	it("shifts a clipped label so its active match shows, resets it when the match moves on or find closes, and scrolls the label box", () =>
	{
		offs.push(setup().off);
		document.body.insertAdjacentHTML(
			"afterbegin",
			'<nav><span id="box"><span id="text">A long title ending in needle</span></span></nav><p>needle in prose</p>',
		);
		const box = document.getElementById("box")!;
		const text = document.getElementById("text")!;
		box.getBoundingClientRect = () => new DOMRect(0, 0, 200, 20);
		// The label's match sits under its end fade; every other range is laid out at the origin.
		Range.prototype.getBoundingClientRect = function (this: Range)
		{
			return text.contains(this.startContainer) ? new DOMRect(190, 0, 20, 20) : new DOMRect(0, 0, 10, 10);
		};
		offs.push(
			registerTruncatingLabel(
				{
					box,
					text,
					endBandPx: () => 24,
				},
			),
		);
		const scrolled: Element[] = [];
		Object.defineProperty(
			HTMLElement.prototype,
			"scrollIntoView",
			{
				configurable: true,
				value(this: HTMLElement)
				{
					scrolled.push(this);
				},
			},
		);
		offs.push(() =>
		{
			Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
		});
		pressFind();
		type("needle");
		const onLabel = text.style.transform;
		key(
			input(),
			{
				key: "Enter",
			},
		);
		const onProse = text.style.transform;
		key(
			input(),
			{
				key: "Enter",
			},
		);
		const backOnLabel = text.style.transform;
		key(
			input(),
			{
				key: "Escape",
			},
		);
		expect(
			{
				onLabel,
				onProse,
				backOnLabel,
				closed: text.style.transform,
				firstScroll: scrolled[0]?.id,
			},
		).toStrictEqual(
			{
				onLabel: "translateX(-162px)",
				onProse: "",
				backOnLabel: "translateX(-162px)",
				closed: "",
				firstScroll: "box",
			},
		);
	});
});

describe("TerminalFindBar", () =>
{
	const LINES = ["foo", "a Foo food"];

	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
	});

	/** The open bar over a fake terminal, whose selection may be set before the bar opens. */
	function open(selection: ReturnType<typeof fakeTerminal>["selection"] = null)
	{
		const fake = fakeTerminal(
			{
				rows: 3,
				lines: LINES,
			},
		);
		fake.selection = selection;
		const terminal: FindableTerminal = Object.assign(
			fake,
			{
				focus: () =>
				{
				},
			},
		);
		const onClose = vi.fn<() => void>();
		const inputRef = createRef<HTMLInputElement>();
		const stepRef = createRef<TerminalFindStep>();
		const {container} = render(
			<TerminalFindBar
				terminal={terminal}
				inputRef={inputRef}
				stepRef={stepRef}
				onCurrentMatchChange={() =>
				{
				}}
				onClose={onClose}
			/>,
		);
		const field = inputRef.current;
		if (field === null) throw new Error("the terminal find bar has no input");
		const button = (label: string): HTMLButtonElement =>
		{
			const element = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
			if (element === null) throw new Error(`no ${label} button`);
			return element;
		};
		return {
			container,
			fake,
			field,
			onClose,
			stepRef,
			button,
			says: () => container.querySelector("[aria-live]")?.textContent,
			query: (value: string) =>
			{
				fireEvent.change(
					field,
					{
						target:
						{
							value,
						},
					},
				);
			},
		};
	}

	it("renders upstream's markup with the input focused, and steps disabled only while the query is empty", () =>
	{
		const {container, field, button, says, query} = open();
		const root = container.firstElementChild;
		const surface = root?.firstElementChild;
		const row = surface?.firstElementChild;
		const options = container.querySelector("[data-cds-end-slot] > [role=group]");
		const describeButton = (element: Element) => (
		{
			label: element.getAttribute("aria-label"),
			cds: element.getAttribute("data-cds"),
			ghost: element.hasAttribute("data-cds-ghost"),
			iconOnly: element.hasAttribute("data-cds-icon-only"),
			size: element.getAttribute("data-size"),
			pressed: element.getAttribute("aria-pressed"),
			keys: element.getAttribute("aria-keyshortcuts"),
			disabled: element.hasAttribute("disabled"),
		});
		const base =
		{
			cds: "Button",
			ghost: true,
			iconOnly: true,
			size: null,
			pressed: null,
			keys: null,
			disabled: false,
		};
		const markup =
		{
			root: [
				root?.getAttribute("role"),
				root?.getAttribute("data-terminal-find"),
				root?.getAttribute("data-escape-owner"),
				root?.className,
			],
			surface: [
				surface?.getAttribute("data-cds"),
				surface?.getAttribute("data-surface"),
				surface?.getAttribute("role"),
				surface?.className,
			],
			row: row?.className,
			rowChildren: [...(row?.children ?? [])].map(
				(child) => child.getAttribute("aria-label") ?? child.getAttribute("data-cds") ?? child.className,
			),
			field: row?.firstElementChild?.className,
			input: [
				field.getAttribute("aria-label"),
				field.placeholder,
				field.getAttribute("spellcheck"),
				field.getAttribute("autocomplete"),
				document.activeElement === field,
			],
			options: [options?.getAttribute("aria-label"), options?.className],
			glyphs: [...(options?.querySelectorAll("[dir=ltr]") ?? [])].map((glyph) => glyph.outerHTML),
			buttons: [...container.querySelectorAll("button")].map(describeButton),
			live: container.querySelector("[aria-live]")?.getAttribute("aria-live"),
			status: says(),
		};
		query("nothing");
		expect(
			{
				...markup,
				miss: [says(), button("Previous match").disabled, button("Next match").disabled],
			},
		).toStrictEqual(
			{
				root: ["presentation", "", "", "contents"],
				surface: [
					"Surface",
					"panel",
					"search",
					"rounded-card bg-surface-2 shadow-panel-sm-cds forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText] absolute top-2 right-5 w-100 max-w-[calc(100%-2.5rem)] p-xs",
				],
				row: "flex gap-1 @container flex-wrap justify-end items-start",
				rowChildren: [
					"Field",
					"text-footnote text-secondary tabular-nums flex min-h-control items-center max-w-[calc(100cqw-10rem-3*var(--cds-h-control)-17px)] @max-[23.5rem]:max-w-none @max-[23.5rem]:min-w-0 @max-[23.5rem]:flex-1 @max-[12rem]:order-last @max-[12rem]:min-h-[1lh] @max-[12rem]:basis-full",
					"Previous match",
					"Next match",
					"Close find bar",
				],
				field: "flex flex-col gap-xs font-sans min-w-0 grow basis-40 @max-[23.5rem]:basis-full",
				input: ["Find in terminal", "Find in terminal…", "false", "off", true],
				options: ["Search options", "flex items-center gap-xs"],
				glyphs: [
					'<span aria-hidden="true" dir="ltr" class="text-caption">Aa</span>',
					'<span aria-hidden="true" dir="ltr" class="text-caption underline">ab</span>',
				],
				buttons: [
					{
						...base,
						label: "Match case",
						size: "xs",
						pressed: "false",
					},
					{
						...base,
						label: "Match whole word",
						size: "xs",
						pressed: "false",
					},
					{
						...base,
						label: "Previous match",
						disabled: true,
					},
					{
						...base,
						label: "Next match",
						disabled: true,
					},
					{
						...base,
						label: "Close find bar",
						keys: "Escape",
					},
				],
				live: "polite",
				status: "",
				miss: ["No results", false, false],
			},
		);
	});

	it("opens on the selected match, steps up on Enter and down on ⇧Enter, and shares its options with the next bar", () =>
	{
		const first = open(
			{
				start:
				{
					x: 2,
					y: 1,
				},
				end:
				{
					x: 4,
					y: 1,
				},
			},
		);
		const prefilled = [
			first.field.value,
			first.says(),
			first.field.selectionStart,
			first.field.selectionEnd,
			first.fake.calls.length,
		];
		const after = (act: () => void) =>
		{
			act();
			return first.says();
		};
		const enter = (init: KeyboardEventInit = {}) =>
			after(() =>
			{
				key(
					first.field,
					{
						key: "Enter",
						...init,
					},
				);
			});
		const click = (label: string) =>
			after(() =>
			{
				fireEvent.click(first.button(label));
			});
		const steps =
		{
			typed: after(() =>
			{
				first.query("foo");
			}),
			enter: enter(),
			composing: enter(
				{
					isComposing: true,
				},
			),
			shiftEnter: enter(
				{
					shiftKey: true,
				},
			),
			next: click("Next match"),
			previous: click("Previous match"),
			up: click("Previous match"),
			wholeWord: click("Match whole word"),
			matchCase: click("Match case"),
			anyCase: click("Match case"),
			noCurrent: after(() =>
			{
				first.query("");
				first.fake.selection = null;
			}),
		};
		cleanup();
		const second = open();
		const shared = second.button("Match whole word").getAttribute("aria-pressed");
		fireEvent.click(second.button("Match whole word"));
		expect(
			{
				prefilled,
				steps,
				shared,
				restored: second.button("Match whole word").getAttribute("aria-pressed"),
				untouched: second.fake.calls,
			},
		).toStrictEqual(
			{
				prefilled: ["Foo", "2 of 3", 0, 3, 0],
				steps:
				{
					typed: "3 of 3",
					enter: "2 of 3",
					composing: "2 of 3",
					shiftEnter: "3 of 3",
					next: "1 of 3",
					previous: "3 of 3",
					up: "2 of 3",
					wholeWord: "2 of 2",
					matchCase: "1 of 1",
					anyCase: "1 of 2",
					noCurrent: "",
				},
				shared: "true",
				restored: "false",
				untouched: [],
			},
		);
	});

	it("steps on ⌘G and ⇧⌘G from anywhere in its pane, before the page's find bar, unless the terminal took the key", () =>
	{
		const {container, field, fake, stepRef, says, query} = open();
		const reachedPage: boolean[] = [];
		const onPageKey = (event: KeyboardEvent) => reachedPage.push(event.defaultPrevented);
		window.addEventListener("keydown", onPageKey);
		const takeKey = (event: Event) =>
		{
			event.preventDefault();
		};
		const press = (target: Element, shiftKey = false) =>
		{
			fireEvent.keyDown(
				target,
				{
					key: "g",
					code: "KeyG",
					metaKey: true,
					shiftKey,
				},
			);
			return says();
		};
		const empty = [press(field), fake.calls.length];
		query("foo");
		const steps =
		{
			typed: says(),
			inBar: press(field),
			inBarShift: press(field, true),
			inPane: press(container),
			outside: press(document.body),
		};
		field.addEventListener("keydown", takeKey);
		const taken = press(field);
		window.removeEventListener("keydown", onPageKey);
		act(() =>
		{
			stepRef.current?.("next");
		});
		const fromTerminal = says();
		cleanup();
		expect(
			{
				empty,
				steps,
				taken,
				fromTerminal,
				reachedPage,
				unmounted: stepRef.current,
			},
		).toStrictEqual(
			{
				empty: ["", 0],
				steps:
				{
					typed: "3 of 3",
					inBar: "1 of 3",
					inBarShift: "3 of 3",
					inPane: "1 of 3",
					outside: "1 of 3",
				},
				taken: "1 of 3",
				fromTerminal: "2 of 3",
				reachedPage: [true, true, true, true, false, true],
				unmounted: null,
			},
		);
	});

	it("keeps Escape and ⌘F to itself, and a click on its buttons leaves the caret in the input", () =>
	{
		const {field, button, onClose, query} = open();
		query("foo");
		const reachedPage: string[] = [];
		const onPageKey = (event: KeyboardEvent) => reachedPage.push(event.key);
		window.addEventListener("keydown", onPageKey);
		const press = (target: Element, init: object) => !fireEvent.keyDown(target, init);
		const mouseDownInside = !fireEvent.mouseDown(button("Match case"));
		button("Next match").focus();
		const find = press(
			button("Next match"),
			{
				key: "f",
				code: "KeyF",
				metaKey: true,
			},
		);
		const refocused = [document.activeElement === field, field.selectionStart, field.selectionEnd];
		const composingEscape = press(
			field,
			{
				key: "Escape",
				isComposing: true,
			},
		);
		const imeEscape = press(
			field,
			{
				key: "Escape",
				keyCode: 229,
			},
		);
		const closedEarly = onClose.mock.calls.length;
		const escape = press(
			field,
			{
				key: "Escape",
			},
		);
		const closedByEscape = onClose.mock.calls.length;
		fireEvent.click(button("Close find bar"));
		field.blur();
		const mouseDownOutside = !fireEvent.mouseDown(button("Match case"));
		window.removeEventListener("keydown", onPageKey);
		expect(
			{
				mouseDownInside,
				mouseDownOutside,
				find,
				refocused,
				composingEscape,
				imeEscape,
				closedEarly,
				escape,
				closedByEscape,
				closedByButton: onClose.mock.calls.length,
				reachedPage,
			},
		).toStrictEqual(
			{
				mouseDownInside: true,
				mouseDownOutside: false,
				find: true,
				refocused: [true, 0, 3],
				composingEscape: false,
				imeEscape: true,
				closedEarly: 0,
				escape: true,
				closedByEscape: 1,
				closedByButton: 2,
				reachedPage: ["Escape"],
			},
		);
	});
});
