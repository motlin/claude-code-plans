// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {DisabledReason} from "../src/components/ui/disabled-reason";

const REASON = "Choose an option or skip this question";

const WRAPPER_CLASS =
	"inline-flex rounded-[var(--upstream-radius)] outline-none hide-focus-ring transition-shadow duration-[60ms] focus-visible:shadow-focus";

afterEach(() =>
{
	cleanup();
});

function wrapperOf(container: HTMLElement): HTMLElement
{
	const wrapper = container.querySelector<HTMLElement>("[data-cds-disabled-reason-wrapper]");
	if (wrapper === null) throw new Error("no disabled-reason wrapper");
	return wrapper;
}

/** The text `aria-describedby` points at, joined like an accessible description. */
function descriptionOf(element: HTMLElement): string
{
	return (element.getAttribute("aria-describedby") ?? "")
		.split(" ")
		.filter(Boolean)
		.map((id) => document.getElementById(id)?.textContent ?? "")
		.join(" ");
}

function control(disabled: boolean)
{
	return (
		<button type="button" disabled={disabled}>
			Next
		</button>
	);
}

describe("<DisabledReason>", () =>
{
	it("makes the wrapper a tab stop described by a hidden reason span", () =>
	{
		const {container} = render(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);

		const wrapper = wrapperOf(container);
		const reason = wrapper.querySelector<HTMLElement>("[data-cds-disabled-reason]");
		expect(
			{
				tabIndex: wrapper.tabIndex,
				className: wrapper.className,
				describedBy: wrapper.getAttribute("aria-describedby"),
				triggerDisabled: wrapper.getAttribute("data-trigger-disabled"),
				reasonId: reason?.id,
				reasonHidden: reason?.hidden,
				reasonText: reason?.textContent,
				lastChild: wrapper.lastElementChild === reason,
			},
		).toStrictEqual(
			{
				tabIndex: 0,
				className: WRAPPER_CLASS,
				describedBy: reason?.id,
				triggerDisabled: null,
				reasonId: reason?.id,
				reasonHidden: true,
				reasonText: REASON,
				lastChild: true,
			},
		);
	});

	it("keeps the same wrapper, marked trigger-disabled with an empty hidden reason span and no tab stop or description, while there is no reason", () =>
	{
		const {container, rerender} = render(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);
		const before = wrapperOf(container);
		const button = screen.getByRole("button");
		const reasonId = before.querySelector("[data-cds-disabled-reason]")?.id;

		rerender(<DisabledReason reason={null}>{control(false)}</DisabledReason>);

		const after = wrapperOf(container);
		expect(
			{
				sameWrapper: after === before,
				sameButton: screen.getByRole("button") === button,
				tabIndex: after.tabIndex,
				describedBy: after.getAttribute("aria-describedby"),
				triggerDisabled: after.getAttribute("data-trigger-disabled"),
				reasonSpan: after.lastElementChild?.outerHTML,
			},
		).toStrictEqual(
			{
				sameWrapper: true,
				sameButton: true,
				tabIndex: -1,
				describedBy: null,
				triggerDisabled: "",
				reasonSpan: `<span id="${reasonId}" hidden="" data-cds-disabled-reason=""></span>`,
			},
		);
	});

	it("opens the reason tooltip at once when the wrapper takes focus", () =>
	{
		const {container} = render(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);

		act(() =>
		{
			wrapperOf(container).focus();
		});

		expect(screen.getByRole("tooltip").textContent).toBe(REASON);
	});

	it("keeps the reason tooltip open when the wrapper is clicked", () =>
	{
		const {container} = render(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);
		const wrapper = wrapperOf(container);
		act(() =>
		{
			wrapper.focus();
		});

		fireEvent.click(wrapper);

		expect(screen.getByRole("tooltip").textContent).toBe(REASON);
	});

	it("uses upstream's balanced 240px reason box", () =>
	{
		const {container} = render(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);
		act(() =>
		{
			wrapperOf(container).focus();
		});

		expect(screen.getByRole("tooltip").className).toBe(
			"pointer-events-none absolute z-50 flex w-max max-w-[240px] flex-col gap-0.5 rounded-r5 bg-[var(--tooltip-bg)] px-2 py-1.5 text-[13px]/[18px] text-[var(--tooltip-fg)] shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)] dark:shadow-panel-sm-cds whitespace-normal text-balance bottom-full left-1/2 mb-1 -translate-x-1/2",
		);
	});

	it("describes the wrapper, not the button, even while the tooltip is open", () =>
	{
		const {container} = render(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);
		const wrapper = wrapperOf(container);
		const closed = descriptionOf(wrapper);
		act(() =>
		{
			wrapper.focus();
		});

		expect(
			{
				closed,
				open: descriptionOf(wrapper),
				buttonDescribedBy: screen.getByRole("button").getAttribute("aria-describedby"),
			},
		).toStrictEqual(
			{
				closed: REASON,
				open: REASON,
				buttonDescribedBy: null,
			},
		);
	});

	it("never opens a tooltip without a reason", () =>
	{
		const {container} = render(<DisabledReason reason={undefined}>{control(false)}</DisabledReason>);

		act(() =>
		{
			wrapperOf(container).focus();
		});

		expect(screen.queryByRole("tooltip")).toBeNull();
	});

	it("hands focus to the wrapper and opens the reason when the focused control becomes disabled", () =>
	{
		const {container, rerender} = render(<DisabledReason reason={null}>{control(false)}</DisabledReason>);
		act(() =>
		{
			screen.getByRole("button").focus();
		});

		rerender(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);

		expect(
			{
				focusedWrapper: document.activeElement === wrapperOf(container),
				tooltip: screen.getByRole("tooltip").textContent,
			},
		).toStrictEqual(
			{
				focusedWrapper: true,
				tooltip: REASON,
			},
		);
	});

	it("hands focus to the wrapper when the disabled control already dropped focus to the body", () =>
	{
		const {container, rerender} = render(<DisabledReason reason={null}>{control(false)}</DisabledReason>);
		act(() =>
		{
			screen.getByRole("button").focus();
		});
		act(() =>
		{
			screen.getByRole("button").blur();
		});

		rerender(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);

		expect(
			{
				focusedWrapper: document.activeElement === wrapperOf(container),
				tooltip: screen.getByRole("tooltip").textContent,
			},
		).toStrictEqual(
			{
				focusedWrapper: true,
				tooltip: REASON,
			},
		);
	});

	it("leaves focus alone when it had moved elsewhere before the control became disabled", () =>
	{
		const {rerender} = render(
			<>
				<DisabledReason reason={null}>{control(false)}</DisabledReason>
				<input aria-label="elsewhere" />
			</>,
		);
		act(() =>
		{
			screen.getByRole("button").focus();
		});
		const elsewhere = screen.getByRole("textbox");
		act(() =>
		{
			elsewhere.focus();
		});

		rerender(
			<>
				<DisabledReason reason={REASON}>{control(true)}</DisabledReason>
				<input aria-label="elsewhere" />
			</>,
		);

		expect(
			{
				focusedElsewhere: document.activeElement === elsewhere,
				tooltip: screen.queryByRole("tooltip"),
			},
		).toStrictEqual(
			{
				focusedElsewhere: true,
				tooltip: null,
			},
		);
	});

	it("hands focus back to the control when the reason clears while the wrapper holds focus", () =>
	{
		const {container, rerender} = render(<DisabledReason reason={REASON}>{control(true)}</DisabledReason>);
		act(() =>
		{
			wrapperOf(container).focus();
		});

		rerender(<DisabledReason reason={null}>{control(false)}</DisabledReason>);

		expect(
			{
				focusedControl: document.activeElement === screen.getByRole("button"),
				wrapperTabIndex: wrapperOf(container).tabIndex,
			},
		).toStrictEqual(
			{
				focusedControl: true,
				wrapperTabIndex: -1,
			},
		);
	});

	it("leaves focus where it was when the reason clears while focus is elsewhere", () =>
	{
		const ui = (reason: string | null) => (
			<>
				<DisabledReason reason={reason}>{control(reason !== null)}</DisabledReason>
				<input aria-label="elsewhere" />
			</>
		);
		const {rerender} = render(ui(REASON));
		const elsewhere = screen.getByRole("textbox");
		act(() =>
		{
			elsewhere.focus();
		});

		rerender(ui(null));

		expect(document.activeElement === elsewhere).toBe(true);
	});

	it("places the reason on the requested side", () =>
	{
		function tooltipClass(side?: "left"): string
		{
			const {container, unmount} = render(
				<DisabledReason
					reason={REASON}
					{...(side === undefined
						? {}
						:
							{
								side,
							})}
				>
					{control(true)}
				</DisabledReason>,
			);
			act(() =>
			{
				wrapperOf(container).focus();
			});
			const className = screen.getByRole("tooltip").className;
			unmount();
			return className.split(" ").slice(-4).join(" ");
		}

		expect(
			{
				left: tooltipClass("left"),
				top: tooltipClass(),
			},
		).toStrictEqual(
			{
				left: "right-full top-1/2 mr-1 -translate-y-1/2",
				top: "bottom-full left-1/2 mb-1 -translate-x-1/2",
			},
		);
	});
});
