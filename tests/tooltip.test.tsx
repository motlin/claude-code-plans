// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {resolve} from "node:path";

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import type {ReactElement} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {Tooltip, TooltipGroup} from "../src/components/ui/tooltip";
import {useInTooltipGroup} from "../src/components/ui/tooltip-group-context";
import * as tooltipClasses from "../src/components/ui/tooltip-classes";
import {MULTILINE_TOOLTIP_CLASS, REASON_TOOLTIP_CLASS, TOOLTIP_CLASS} from "../src/components/ui/tooltip-classes";
import {lastInputSeams} from "../src/lib/last-input";
import {ruleStart} from "./css-rule";

const globalsCss = readFileSync(resolve(__dirname, "..", "src", "styles", "globals.css"), "utf8");

/** The value `token` is assigned in the first top-level block opened by `blockSelector`. */
function tokenIn(blockSelector: string, token: string): string | undefined
{
	const open = ruleStart(globalsCss, `\n${blockSelector}`);
	if (open === -1) throw new Error(`block not found: ${blockSelector}`);
	const close = globalsCss.indexOf("\n}", open);
	const match = new RegExp(`${token}:\\s*([^;]+);`).exec(globalsCss.slice(open, close));
	return match?.[1]?.trim();
}

function openTooltip(): HTMLElement
{
	fireEvent.pointerEnter(screen.getByRole("button"));
	act(() =>
	{
		vi.advanceTimersByTime(300);
	});
	return screen.getByRole("tooltip");
}

/** The tip's children, which upstream's dark scope wraps in one `display: contents` element. */
function scopes(tooltip: HTMLElement)
{
	return [...tooltip.children].map((child) => (
	{
		tag: child.tagName,
		className: child.className,
		darkScope: child.getAttribute("data-dark-scope"),
	}));
}

/** The scope's children: each row's classes and markup, with a shortcut's keycaps reduced to their text. */
function lines(tooltip: HTMLElement)
{
	return [...tooltip.firstElementChild!.children].map((line) => (
	{
		className: line.className,
		parts: [...line.children].map((part) => [part.className.split(" ").slice(0, 2).join(" "), part.textContent]),
		text: line.textContent,
	}));
}

const ROW_CLASS = "inline-flex min-w-0 items-center gap-2";
const DETAIL_CLASS = "break-words text-[11px]/[14px] text-[var(--tooltip-description-ink)]";

const DARK_SCOPE = [
	{
		tag: "SPAN",
		className: "contents",
		darkScope: "",
	},
];

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("tooltip colours", () =>
{
	it("paints upstream's near-black tooltip with white text, keeping the keycap ink", () =>
	{
		expect(
			{
				bg: tokenIn(":root", "--tooltip-bg"),
				fg: tokenIn(":root", "--tooltip-fg"),
				shortcutInk: tokenIn(":root", "--tooltip-shortcut-ink"),
			},
		).toStrictEqual(
			{
				bg: "rgb(11 11 11)",
				fg: "#fff",
				shortcutInk: "#878787",
			},
		);
	});
});

describe("<Tooltip> box", () =>
{
	it("wraps within 240px, breaking long words, draws upstream's hairline shadow, and keeps the keycaps on the first line", () =>
	{
		vi.useFakeTimers();
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
		);
		render(
			<Tooltip content="More options for Sync fork with upstream and a long title" shortcut="ctrl+shift+d">
				<button type="button">More</button>
			</Tooltip>,
		);

		const tooltip = openTooltip();

		expect(
			{
				className: tooltip.className,
				scopes: scopes(tooltip),
				content: [...tooltip.firstElementChild!.children].map((child) => (
				{
					className: child.className,
					text: child.textContent,
				})),
			},
		).toStrictEqual(
			{
				className:
					"pointer-events-none absolute z-50 inline-flex min-h-6 w-max max-w-[240px] items-center gap-2 rounded-r5 bg-[var(--tooltip-bg)] px-2 py-[3px] text-[13px]/[18px] text-[var(--tooltip-fg)] shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)] dark:shadow-panel-sm-cds whitespace-normal bottom-full left-1/2 mb-1 -translate-x-1/2",
				scopes: DARK_SCOPE,
				content: [
					{
						className: "min-w-0 break-words",
						text: "More options for Sync fork with upstream and a long title",
					},
					{
						className:
							"inline-flex shrink-0 items-baseline gap-[0.15em] text-caption [&:where(:root[dir=rtl]_:dir(rtl))]:flex-row-reverse text-[12px] whitespace-nowrap [--shortcut-cap-ink:var(--tooltip-shortcut-ink)] self-start",
						text: "⌃Control⇧ShiftD",
					},
				],
			},
		);
	});

	it("stacks a secondary action on its own row with upstream's 6px 8px padding and 2px gap, unbounded width", () =>
	{
		vi.useFakeTimers();
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
		);
		render(
			<Tooltip
				content="Send"
				shortcut="enter"
				secondary={
				{
					content: "Fork with this prompt",
					shortcut: "cmd+alt+enter",
				}}
			>
				<button type="button">Send</button>
			</Tooltip>,
		);

		const tooltip = openTooltip();

		expect(
			{
				className: tooltip.className,
				scopes: scopes(tooltip),
				rows: lines(tooltip),
			},
		).toStrictEqual(
			{
				className:
					"pointer-events-none absolute z-50 flex w-max flex-col items-start gap-0.5 rounded-r5 bg-[var(--tooltip-bg)] px-2 py-1.5 text-[13px]/[18px] text-[var(--tooltip-fg)] shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)] dark:shadow-panel-sm-cds whitespace-normal bottom-full left-1/2 mb-1 -translate-x-1/2",
				scopes: DARK_SCOPE,
				rows: [
					{
						className: ROW_CLASS,
						parts: [
							["min-w-0 break-words", "Send"],
							["inline-flex shrink-0", "⏎Enter"],
						],
						text: "Send⏎Enter",
					},
					{
						className: ROW_CLASS,
						parts: [
							["min-w-0 break-words", "Fork with this prompt"],
							["inline-flex shrink-0", "⌥Option⌘Command⏎Enter"],
						],
						text: "Fork with this prompt⌥Option⌘Command⏎Enter",
					},
				],
			},
		);
	});

	it("breaks long words in the multiline and detail boxes, with the shortcut on the label's row and the detail below it (upstream qg)", () =>
	{
		vi.useFakeTimers();
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
		);
		const button = <button type="button">Go</button>;
		const opened = (element: ReactElement) =>
		{
			render(element);
			const tooltip = openTooltip();
			const result =
			{
				box: tooltip.className
					.split(" ")
					.filter((c) => /^(flex|inline-flex|flex-col|items-|gap-|min-h-|max-w-|whitespace-|py-)/.test(c)),
				lines: lines(tooltip),
				clamped: tooltip.querySelector(".line-clamp-3")?.parentElement?.className ?? null,
			};
			cleanup();
			return result;
		};
		const box = ["flex", "max-w-[240px]", "flex-col", "gap-0.5", "py-1.5", "whitespace-normal"];
		const row = (...parts: [string, string][]) => (
		{
			className: ROW_CLASS,
			parts,
			text: parts.map(([, text]) => text).join(""),
		});

		expect(
			{
				multiline: opened(
					<Tooltip content="A long held reason" multiline shortcut="cmd+h">
						{button}
					</Tooltip>,
				),
				keepLines: opened(
					<Tooltip content={"one\ntwo"} multiline keepLines>
						{button}
					</Tooltip>,
				),
				lineClamp: opened(
					<Tooltip content="A long summary" multiline lineClamp>
						{button}
					</Tooltip>,
				),
				detail: opened(
					<Tooltip content="file.ts" detail="src/a/long/folder">
						{button}
					</Tooltip>,
				),
				detailOnly: opened(
					<Tooltip content={null} detail="A chapter summary">
						{button}
					</Tooltip>,
				),
			},
		).toStrictEqual(
			{
				multiline:
				{
					box,
					lines: [row(["min-w-0 break-words", "A long held reason"], ["inline-flex shrink-0", "⌘CommandH"])],
					clamped: null,
				},
				keepLines:
				{
					box: [...box.slice(0, -1), "whitespace-pre-line"],
					lines: [row(["min-w-0 break-words", "one\ntwo"])],
					clamped: null,
				},
				lineClamp:
				{
					box,
					lines: [row(["min-w-0 break-words", "A long summary"])],
					clamped: "min-w-0 break-words",
				},
				detail:
				{
					box,
					lines: [
						row(["min-w-0 break-words", "file.ts"]),
						{
							className: DETAIL_CLASS,
							parts: [],
							text: "src/a/long/folder",
						},
					],
					clamped: null,
				},
				detailOnly:
				{
					box,
					lines: [
						{
							className: DETAIL_CLASS,
							parts: [],
							text: "A chapter summary",
						},
					],
					clamped: null,
				},
			},
		);
	});
});

describe("<Tooltip> over a popup trigger", () =>
{
	it.each([false, true])(
		"stays closed on hover and focus while its trigger's popup is open, triggerIsChild %s",
		(triggerIsChild) =>
		{
			vi.useFakeTimers();
			render(
				<Tooltip content="Usage" triggerIsChild={triggerIsChild}>
					<button type="button" aria-expanded="true">
						Ring
					</button>
				</Tooltip>,
			);
			const button = screen.getByRole("button");

			fireEvent.pointerEnter(button);
			act(() =>
			{
				button.focus();
			});
			act(() =>
			{
				vi.advanceTimersByTime(300);
			});

			expect(
				{
					tips: screen.queryAllByRole("tooltip").length,
				},
			).toStrictEqual(
				{
					tips: 0,
				},
			);
		},
	);

	it("opens over a child trigger that holds an expanded disclosure, e.g. a session family's caret", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Hide nested sessions">
				<span>
					<button type="button" aria-expanded="true">
						Caret
					</button>
				</span>
			</Tooltip>,
		);

		expect(openTooltip().textContent).toBe("Hide nested sessions");
	});

	it("closes when its trigger's popup opens while it is showing", async () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Usage">
				<button type="button" aria-expanded="false">
					Ring
				</button>
			</Tooltip>,
		);
		openTooltip();

		await act(async () =>
		{
			screen.getByRole("button").setAttribute("aria-expanded", "true");
			await Promise.resolve();
		});

		expect(screen.queryByRole("tooltip")).toBeNull();
	});
});

describe("<Tooltip> click behaviour", () =>
{
	it("closes on click by default", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Copy">
				<button type="button">Copy</button>
			</Tooltip>,
		);
		openTooltip();

		fireEvent.click(screen.getByRole("button"));

		expect(screen.queryByRole("tooltip")).toBeNull();
	});

	it("stays open on click with closeOnClick={false}, as upstream keeps a disabled reason open", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Choose an option or skip this question" closeOnClick={false}>
				<button type="button">Next</button>
			</Tooltip>,
		);
		openTooltip();

		fireEvent.click(screen.getByRole("button"));

		expect(screen.getByRole("tooltip").textContent).toBe("Choose an option or skip this question");
	});
});

describe('<Tooltip variant="reason">', () =>
{
	it("draws upstream's balanced 240px reason box with 6px 8px padding", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Choose an option or skip this question" variant="reason">
				<button type="button">Next</button>
			</Tooltip>,
		);

		const tooltip = openTooltip();

		expect(
			{
				className: tooltip.className,
				scopes: scopes(tooltip),
				lines: lines(tooltip),
			},
		).toStrictEqual(
			{
				className:
					"pointer-events-none absolute z-50 flex w-max max-w-[240px] flex-col gap-0.5 rounded-r5 bg-[var(--tooltip-bg)] px-2 py-1.5 text-[13px]/[18px] text-[var(--tooltip-fg)] shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)] dark:shadow-panel-sm-cds whitespace-normal text-balance bottom-full left-1/2 mb-1 -translate-x-1/2",
				scopes: DARK_SCOPE,
				lines: [
					{
						className: ROW_CLASS,
						parts: [["min-w-0 break-words", "Choose an option or skip this question"]],
						text: "Choose an option or skip this question",
					},
				],
			},
		);
	});

	it("opens synchronously when focus arrives (upstream data-instant=focus)", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Choose an option or skip this question" variant="reason">
				<button type="button">Next</button>
			</Tooltip>,
		);

		act(() =>
		{
			screen.getByRole("button").focus();
		});

		expect(screen.getByRole("tooltip").textContent).toBe("Choose an option or skip this question");
	});

	it("opens every variant at once on keyboard focus, marked data-instant=focus as upstream", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Copy">
				<button type="button">Copy</button>
			</Tooltip>,
		);

		fireEvent.keyDown(
			document.body,
			{
				key: "Tab",
			},
		);
		act(() =>
		{
			screen.getByRole("button").focus();
		});

		const tooltip = screen.getByRole("tooltip");
		expect(
			{
				text: tooltip.textContent,
				instant: tooltip.dataset["instant"],
			},
		).toEqual(
			{
				text: "Copy",
				instant: "focus",
			},
		);
	});

	it("leaves data-instant off a tip opened by hover", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Copy">
				<button type="button">Copy</button>
			</Tooltip>,
		);

		expect(openTooltip().dataset["instant"]).toBeUndefined();
	});

	it("opens on focus only when the focus is visible, as upstream's focus-visible gate", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Copy">
				<button type="button">Copy</button>
			</Tooltip>,
		);
		const button = screen.getByRole("button");
		const tips = () => screen.queryAllByRole("tooltip").map((tip) => tip.textContent);

		// jsdom matches `:focus-visible` on any focus; focus a mouse click moves here from elsewhere does not.
		const matches = vi.spyOn(button, "matches").mockReturnValue(false);
		act(() =>
		{
			button.focus();
			vi.advanceTimersByTime(300);
		});
		const movedByMouse = tips();
		matches.mockRestore();
		act(() =>
		{
			button.blur();
			button.focus();
		});

		expect(
			{
				movedByMouse,
				movedByKeyboard: tips(),
			},
		).toStrictEqual(
			{
				movedByMouse: [],
				movedByKeyboard: ["Copy"],
			},
		);
	});

	it("stays shut when a pointer press, Escape, Enter or Space hands focus back, except a disabled reason (upstream openOnHandedBackFocus)", () =>
	{
		vi.spyOn(lastInputSeams, "isTrusted").mockReturnValue(true);
		render(
			<>
				<button type="button">Elsewhere</button>
				<Tooltip content="Copy">
					<button type="button">Copy</button>
				</Tooltip>
				<Tooltip content="Not now" variant="reason">
					<button type="button">Reason</button>
				</Tooltip>
			</>,
		);
		const press = (key: string) => () =>
		{
			fireEvent.keyDown(
				document.body,
				{
					key,
				},
			);
		};
		/** The tips open after `input` and then focus on the named button, from `from` or from nowhere. */
		const tipsAfter = (input: () => void, name = "Copy", from?: string) =>
		{
			act(() =>
			{
				if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
				if (from !== undefined)
					screen
						.getByRole(
							"button",
							{
								name: from,
							},
						)
						.focus();
			});
			input();
			act(() =>
			{
				screen
					.getByRole(
						"button",
						{
							name,
						},
					)
					.focus();
			});
			return screen.queryAllByRole("tooltip").map((tip) => tip.textContent);
		};
		const pointer = () =>
		{
			fireEvent.pointerDown(document.body);
		};

		expect(
			{
				pointer: tipsAfter(pointer),
				escape: tipsAfter(press("Escape")),
				enter: tipsAfter(press("Enter")),
				space: tipsAfter(press(" ")),
				tab: tipsAfter(press("Tab")),
				escapeFromAnotherElement: tipsAfter(press("Escape"), "Copy", "Elsewhere"),
				reason: tipsAfter(press("Escape"), "Reason"),
				afterWindowBlur: tipsAfter(() =>
				{
					press("Escape")();
					fireEvent.blur(window);
				}),
			},
		).toStrictEqual(
			{
				pointer: [],
				escape: [],
				enter: [],
				space: [],
				tab: ["Copy"],
				escapeFromAnotherElement: ["Copy"],
				reason: ["Not now"],
				afterWindowBlur: ["Copy"],
			},
		);
	});

	it("judges focus from outside by the last key or pointer press in Mac Safari, as Base UI does", () =>
	{
		vi.spyOn(lastInputSeams, "isMacSafari").mockReturnValue(true);
		render(
			<>
				<button type="button">Elsewhere</button>
				<Tooltip content="Copy">
					<button type="button">Copy</button>
				</Tooltip>
				<Tooltip content="Name">
					<input aria-label="Name" />
				</Tooltip>
			</>,
		);
		const copy = screen.getByRole(
			"button",
			{
				name: "Copy",
			},
		);
		/** The tips open once focus lands on `target`, from `from` or from nowhere, with `:focus-visible` as given. */
		const tipsOnFocus = (target: HTMLElement, focusVisible: boolean, from?: HTMLElement) =>
		{
			act(() =>
			{
				if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
				from?.focus();
			});
			const matches = target.matches.bind(target);
			const spy = vi
				.spyOn(target, "matches")
				.mockImplementation((selector) => (selector === ":focus-visible" ? focusVisible : matches(selector)));
			act(() =>
			{
				target.focus();
			});
			spy.mockRestore();
			return screen.queryAllByRole("tooltip").map((tip) => tip.textContent);
		};

		const beforeAnyPress = tipsOnFocus(copy, false);
		fireEvent.pointerDown(document.body);
		const afterPointer = tipsOnFocus(copy, true);
		const fieldAfterPointer = tipsOnFocus(screen.getByRole("textbox"), false);
		const fromElementAfterPointer = tipsOnFocus(copy, true, screen.getByText("Elsewhere"));
		fireEvent.keyDown(
			document.body,
			{
				key: "Tab",
			},
		);

		expect(
			{
				beforeAnyPress,
				afterPointer,
				fieldAfterPointer,
				fromElementAfterPointer,
				afterKey: tipsOnFocus(copy, false),
			},
		).toStrictEqual(
			{
				beforeAnyPress: ["Copy"],
				afterPointer: [],
				fieldAfterPointer: ["Name"],
				fromElementAfterPointer: ["Copy"],
				afterKey: ["Copy"],
			},
		);
	});

	it("keeps the 300ms delay on pointer hover after a pointer press", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Copy">
				<button type="button">Copy</button>
			</Tooltip>,
		);
		const button = screen.getByRole("button");

		fireEvent.pointerDown(button);
		fireEvent.focus(button);
		fireEvent.pointerEnter(button);
		act(() =>
		{
			vi.advanceTimersByTime(299);
		});
		const early = screen.queryByRole("tooltip");
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});

		expect(
			{
				early,
				late: screen.getByRole("tooltip").textContent,
			},
		).toEqual(
			{
				early: null,
				late: "Copy",
			},
		);
	});
});

describe('<Tooltip align="start" stacked>', () =>
{
	it("stacks upstream's row title over its 11px detail in the 480px balanced box, start-aligned above the anchor", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="daily" detail="Asked a question" stacked align="start">
				<button type="button">daily</button>
			</Tooltip>,
		);

		const tooltip = openTooltip();

		expect(
			{
				align: tooltip.dataset["align"],
				className: tooltip.className,
				scopes: scopes(tooltip),
				children: [...tooltip.firstElementChild!.children].map((child) => (
				{
					className: child.className,
					text: child.textContent,
				})),
				title: tooltip.firstElementChild!.firstElementChild?.innerHTML,
			},
		).toStrictEqual(
			{
				align: "start",
				className:
					"pointer-events-none absolute z-50 flex w-max max-w-[min(480px,calc(100vw-16px))] flex-col gap-0.5 rounded-r5 bg-[var(--tooltip-bg)] px-2 py-1.5 text-[13px]/[18px] text-[var(--tooltip-fg)] shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)] dark:shadow-panel-sm-cds whitespace-normal text-balance bottom-full left-0 mb-1",
				scopes: DARK_SCOPE,
				children: [
					{
						className: "inline-flex min-w-0 items-center gap-2",
						text: "daily",
					},
					{
						className: "break-words text-[11px]/[14px] text-[var(--tooltip-description-ink)]",
						text: "Asked a question",
					},
				],
				title: '<span class="min-w-0 break-words">daily</span>',
			},
		);
	});

	it("keeps the centred default and data-align=center, e.g. upstream's Dismiss tooltip", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Dismiss">
				<button type="button">X</button>
			</Tooltip>,
		);

		const tooltip = openTooltip();

		expect(
			{
				align: tooltip.dataset["align"],
				className: tooltip.className.endsWith("bottom-full left-1/2 mb-1 -translate-x-1/2"),
			},
		).toStrictEqual(
			{
				align: "center",
				className: true,
			},
		);
	});

	it("aligns a bottom tip to the anchor's start edge", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="daily" side="bottom" align="start">
				<button type="button">daily</button>
			</Tooltip>,
		);

		expect(openTooltip().className.endsWith(" top-full left-0 mt-1")).toBe(true);
	});
});

describe('<Tooltip trackCursor="y">', () =>
{
	function renderEdge(trackCursor?: "y")
	{
		vi.useFakeTimers();
		render(
			<Tooltip
				content="Show sidebar"
				description="Drag to resize"
				side="right"
				{...(trackCursor === undefined
					? {}
					:
						{
							trackCursor,
						})}
			>
				<button type="button">Edge</button>
			</Tooltip>,
		);
	}

	function tipStyle():
	{
		top: string;
		className: string;
	}
	{
		const tooltip = openTooltip();
		return {
			top: tooltip.style.top,
			className: tooltip.className,
		};
	}

	it("wraps the stacked description box within upstream's 240px", () =>
	{
		renderEdge();

		expect(
			tipStyle()
				.className.split(" ")
				.filter((name) => name.startsWith("max-w-")),
		).toStrictEqual(["max-w-[240px]"]);
	});

	it("centres the popup on the pointer's Y, flush with the anchor's top instead of its middle", () =>
	{
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(46);
		renderEdge("y");

		const {className} = tipStyle();
		fireEvent.pointerMove(
			screen.getByRole("button"),
			{
				clientY: 400,
			},
		);
		const {top} = screen.getByRole("tooltip").style;
		fireEvent.pointerMove(
			screen.getByRole("button"),
			{
				clientY: 500,
			},
		);

		expect(
			{
				top,
				side: className.endsWith(" left-full top-0 ml-1"),
				moved: screen.getByRole("tooltip").style.top,
			},
		).toStrictEqual(
			{
				top: "377px",
				side: true,
				moved: "477px",
			},
		);
	});

	it("keeps the popup 8px inside the viewport's top and bottom", () =>
	{
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(46);
		renderEdge("y");

		openTooltip();
		fireEvent.pointerMove(
			screen.getByRole("button"),
			{
				clientY: 10,
			},
		);
		const nearTop = screen.getByRole("tooltip").style.top;
		fireEvent.pointerMove(
			screen.getByRole("button"),
			{
				clientY: window.innerHeight - 2,
			},
		);

		expect(
			{
				nearTop,
				nearBottom: screen.getByRole("tooltip").style.top,
			},
		).toStrictEqual(
			{
				nearTop: "8px",
				nearBottom: `${window.innerHeight - 46 - 8}px`,
			},
		);
	});

	it("leaves the popup centred on the anchor without tracking", () =>
	{
		renderEdge();

		fireEvent.pointerMove(
			screen.getByRole("button"),
			{
				clientY: 400,
			},
		);

		expect(tipStyle()).toStrictEqual(
			{
				top: "",
				className: expect.stringMatching(/ left-full top-1\/2 ml-1 -translate-y-1\/2$/),
			},
		);
	});
});

describe("TOOLTIP_CLASS", () =>
{
	it("is upstream's 13px/18px single-line tooltip box, exported for row-anchored consumers", () =>
	{
		expect(TOOLTIP_CLASS).toBe(
			"pointer-events-none absolute z-50 inline-flex min-h-6 w-max max-w-[240px] items-center gap-2 rounded-r5 bg-[var(--tooltip-bg)] px-2 py-[3px] text-[13px]/[18px] text-[var(--tooltip-fg)] shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)] dark:shadow-panel-sm-cds whitespace-normal",
		);
	});
});

describe("<Tooltip> anchor display", () =>
{
	function anchorClasses(className: string): string[]
	{
		const {container} = render(
			<Tooltip content="Tip" className={className}>
				<button type="button">Go</button>
			</Tooltip>,
		);
		return [...(container.firstElementChild?.classList ?? [])];
	}

	it("uses its only element child as the trigger by default, and wraps a Fragment (upstream Ac render={children})", () =>
	{
		vi.useFakeTimers();
		render(
			<>
				<div data-testid="element">
					<Tooltip content="Tip">
						<button type="button">Go</button>
					</Tooltip>
				</div>
				<div data-testid="fragment">
					<Tooltip content="Tip">
						<>Go</>
					</Tooltip>
				</div>
			</>,
		);
		const tip = openTooltip();
		const element = screen.getByTestId("element");
		const children = (host: HTMLElement) =>
			[...host.children].map((child) => (
			{
				tag: child.tagName,
				classes: [...child.classList],
				trigger: child.hasAttribute("data-base-ui-tooltip-trigger"),
			}));

		expect(
			{
				element: children(element),
				tipInHost: element.contains(tip),
				fragment: children(screen.getByTestId("fragment")),
			},
		).toStrictEqual(
			{
				element: [
					{
						tag: "BUTTON",
						classes: [],
						trigger: true,
					},
				],
				tipInHost: false,
				fragment: [
					{
						tag: "SPAN",
						classes: ["relative", "inline-flex"],
						trigger: false,
					},
				],
			},
		);
	});

	it("keeps inline-flex beside a caller's non-display classes", () =>
	{
		expect(anchorClasses("w-full shrink-0")).toStrictEqual(["relative", "inline-flex", "w-full", "shrink-0"]);
	});

	it("lets a caller's display class replace inline-flex", () =>
	{
		expect(anchorClasses("flex w-full")).toStrictEqual(["relative", "flex", "w-full"]);
	});

	it("keeps inline-flex when the caller's display class is only under a variant", () =>
	{
		expect(anchorClasses("md:hidden")).toStrictEqual(["relative", "inline-flex", "md:hidden"]);
	});

	it("throws in dev when a triggerIsChild child drops the ref", () =>
	{
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		function NoRef(props: {"aria-describedby"?: string})
		{
			return <span aria-describedby={props["aria-describedby"]}>x</span>;
		}
		expect(() =>
			render(
				<Tooltip triggerIsChild content="Tip">
					<NoRef />
				</Tooltip>,
			),
		).toThrow(new Error("Tooltip trigger child must forward its ref and trigger props"));
	});
});

describe("tooltip click-to-open (upstream's receipt Tooltip, closeOnClick false + onClick open)", () =>
{
	it("opens at once on a click with openOnClick, stays open on a second click, marks the trigger popup-open, leaves its own description with describeAnchor false, and closes on pointer leave", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Read by Claude" closeOnClick={false} openOnClick markOpen describeAnchor={false}>
				<button type="button" aria-describedby="own">
					receipt
				</button>
			</Tooltip>,
		);
		const trigger = screen.getByRole("button");
		fireEvent.click(trigger);
		const first =
		{
			tip: screen.queryByRole("tooltip")?.textContent,
			open: trigger.hasAttribute("data-popup-open"),
			describedBy: trigger.getAttribute("aria-describedby"),
		};
		fireEvent.click(trigger);
		const second = screen.queryByRole("tooltip")?.textContent;
		fireEvent.pointerLeave(trigger);
		expect(
			{
				first,
				second,
				left:
				{
					tip: screen.queryByRole("tooltip"),
					open: trigger.hasAttribute("data-popup-open"),
				},
			},
		).toStrictEqual(
			{
				first:
				{
					tip: "Read by Claude",
					open: true,
					describedBy: "own",
				},
				second: "Read by Claude",
				left:
				{
					tip: null,
					open: false,
				},
			},
		);
	});

	it("leaves a click inert without openOnClick and never marks the trigger without markOpen", () =>
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Copy" closeOnClick={false}>
				<button type="button">copy</button>
			</Tooltip>,
		);
		const trigger = screen.getByRole("button");
		fireEvent.click(trigger);
		const clicked = screen.queryByRole("tooltip");
		const hovered = openTooltip().textContent;
		expect(
			{
				clicked,
				hovered,
				open: trigger.hasAttribute("data-popup-open"),
			},
		).toStrictEqual(
			{
				clicked: null,
				hovered: "Copy",
				open: false,
			},
		);
	});
});

describe("tooltip group", () =>
{
	it("keeps one tip open at a time, so a nested trigger's tip replaces its parent's (Base UI's delay group)", () =>
	{
		vi.useFakeTimers();
		render(
			<TooltipGroup>
				<Tooltip content="Whole meter" className="block">
					<button type="button" data-testid="outer">
						<Tooltip content="One segment">
							<span data-testid="inner" />
						</Tooltip>
					</button>
				</Tooltip>
			</TooltipGroup>,
		);

		fireEvent.pointerEnter(screen.getByTestId("inner"));
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});
		const nested = screen.getAllByRole("tooltip").map((tip) => tip.textContent);
		fireEvent.pointerLeave(screen.getByTestId("inner"));
		act(() =>
		{
			screen.getByTestId("outer").focus();
		});
		expect(
			{
				nested,
				focused: screen.getAllByRole("tooltip").map((tip) => tip.textContent),
			},
		).toStrictEqual(
			{
				nested: ["One segment"],
				focused: ["Whole meter"],
			},
		);
	});

	it("closes a tip its close delay after the pointer leaves (upstream's StackedMeter group, closeDelay 200)", () =>
	{
		vi.useFakeTimers();
		render(
			<TooltipGroup closeDelay={200}>
				<Tooltip content="Segment">
					<button type="button">segment</button>
				</Tooltip>
			</TooltipGroup>,
		);
		openTooltip();
		fireEvent.pointerLeave(screen.getByRole("button"));
		const lingering = screen.queryAllByRole("tooltip").length;
		act(() =>
		{
			vi.advanceTimersByTime(200);
		});
		expect(
			{
				lingering,
				closed: screen.queryAllByRole("tooltip").length,
			},
		).toStrictEqual(
			{
				lingering: 1,
				closed: 0,
			},
		);
	});

	it("tells a component whether a group encloses it", () =>
	{
		function Probe()
		{
			return <span data-testid={useInTooltipGroup() ? "in" : "out"} />;
		}
		render(
			<>
				<Probe />
				<TooltipGroup>
					<Probe />
				</TooltipGroup>
			</>,
		);
		expect([screen.getAllByTestId("out").length, screen.getAllByTestId("in").length]).toStrictEqual([1, 1]);
	});
});

describe("<Tooltip> text-balance (upstream gp when there is no primary shortcut)", () =>
{
	function tipClass(tooltip: ReactElement): string[]
	{
		vi.useFakeTimers();
		render(tooltip);
		const tokens = openTooltip().className.split(" ");
		cleanup();
		return tokens;
	}

	it("balances shortcut-less tips, reason tips included, but not tips with a shortcut", () =>
	{
		const button = <button type="button">Go</button>;
		expect(
			{
				plain: tipClass(<Tooltip content="Copy">{button}</Tooltip>).includes("text-balance"),
				shortcut: tipClass(
					<Tooltip content="Hide sidebar" shortcut="⌘B">
						{button}
					</Tooltip>,
				).includes("text-balance"),
				reason: tipClass(
					<Tooltip content="Not available here" variant="reason">
						{button}
					</Tooltip>,
				).filter((token) => token === "text-balance").length,
			},
		).toStrictEqual(
			{
				plain: true,
				shortcut: false,
				reason: 1,
			},
		);
	});
});

describe("tooltip white-space (upstream's portalled popup always computes normal)", () =>
{
	it("gives every exported box exactly one whitespace utility", () =>
	{
		const boxes = Object.entries(tooltipClasses).filter(
			(entry): entry is [string, string] => entry[0].endsWith("TOOLTIP_CLASS") && typeof entry[1] === "string",
		);
		expect(
			Object.fromEntries(
				boxes.map(([name, value]) => [name, value.split(" ").filter((t) => t.startsWith("whitespace-"))]),
			),
		).toStrictEqual(
			{
				ACTION_ROWS_TOOLTIP_CLASS: ["whitespace-normal"],
				MULTILINE_TOOLTIP_CLASS: ["whitespace-normal"],
				REASON_TOOLTIP_CLASS: ["whitespace-normal"],
				STACKED_DETAIL_TOOLTIP_CLASS: ["whitespace-normal"],
				STACKED_TOOLTIP_CLASS: ["whitespace-normal"],
				TOOLTIP_CLASS: ["whitespace-normal"],
			},
		);
		expect(MULTILINE_TOOLTIP_CLASS).toBe(REASON_TOOLTIP_CLASS);
	});

	it("wraps a tip anchored inside a nowrap ancestor", () =>
	{
		vi.useFakeTimers();
		render(
			<div className="whitespace-nowrap">
				<Tooltip content="Another session is running in this folder">
					<button type="button">Go</button>
				</Tooltip>
			</div>,
		);
		expect(openTooltip().className.split(" ")).toContain("whitespace-normal");
	});
});

describe("<Tooltip> touch pointers (upstream Ac skips pointerType touch)", () =>
{
	function hoverWith(pointerType: string, ms: number): boolean
	{
		vi.useFakeTimers();
		render(
			<Tooltip content="Copy">
				<button type="button">Go</button>
			</Tooltip>,
		);
		fireEvent.pointerEnter(
			screen.getByRole("button"),
			{
				pointerType,
			},
		);
		act(() =>
		{
			vi.advanceTimersByTime(ms);
		});
		const opened = screen.queryByRole("tooltip") !== null;
		cleanup();
		return opened;
	}

	it("never opens on a touch pointerenter, but opens for mouse and pen after the delay", () =>
	{
		expect(
			{
				touch: hoverWith("touch", 1000),
				mouseEarly: hoverWith("mouse", 299),
				mouse: hoverWith("mouse", 300),
				pen: hoverWith("pen", 300),
			},
		).toStrictEqual(
			{
				touch: false,
				mouseEarly: false,
				mouse: true,
				pen: true,
			},
		);
	});
});
