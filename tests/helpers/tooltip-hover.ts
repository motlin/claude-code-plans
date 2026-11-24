import {act, fireEvent, screen} from "@testing-library/react";
import {vi} from "vite-plus/test";
import {OPEN_DELAY_MS} from "../../src/components/ui/tooltip-classes";

/**
 * Hovers `anchor` and lets `delay` pass on a fake clock, returning the tooltip that opened or null. The hover delay
 * is real behavior worth keeping, but waiting it out on the wall clock cost each hover ~350ms; only setTimeout is
 * faked, and only for the hover, so findBy/waitFor around it keep their real timers.
 */
export function hoverTooltip(anchor: Element, delay = OPEN_DELAY_MS): HTMLElement | null
{
	vi.useFakeTimers(
		{
			toFake: ["setTimeout", "clearTimeout"],
		},
	);
	try
	{
		fireEvent.pointerEnter(anchor);
		act(() =>
		{
			vi.advanceTimersByTime(delay);
		});
	}
	finally
	{
		vi.useRealTimers();
	}
	return screen.queryByRole("tooltip");
}

/** {@link hoverTooltip} for a hover that must open a tooltip. */
export function openTooltip(anchor: Element, delay = OPEN_DELAY_MS): HTMLElement
{
	const tooltip = hoverTooltip(anchor, delay);
	if (tooltip === null) throw new Error("hovering opened no tooltip");
	return tooltip;
}
