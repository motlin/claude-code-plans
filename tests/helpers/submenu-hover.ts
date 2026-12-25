import {act, fireEvent} from "@testing-library/react";
import {vi} from "vite-plus/test";

/** Past the ~100ms a submenu waits on hover before it opens. */
const PAST_SUBMENU_DELAY_MS = 250;

/**
 * Hovers a submenu's trigger row with the mouse and lets its open delay pass on a fake clock. Only setTimeout is faked,
 * and only for the hover, so findBy/waitFor around it keep their real timers.
 */
export function hoverSubmenu(trigger: Element): void
{
	const mouse =
	{
		pointerType: "mouse",
	};
	vi.useFakeTimers(
		{
			toFake: ["setTimeout", "clearTimeout"],
		},
	);
	try
	{
		fireEvent.pointerEnter(trigger, mouse);
		fireEvent.mouseEnter(trigger);
		fireEvent.pointerMove(trigger, mouse);
		fireEvent.mouseMove(trigger);
		act(() =>
		{
			vi.advanceTimersByTime(PAST_SUBMENU_DELAY_MS);
		});
	}
	finally
	{
		vi.useRealTimers();
	}
}
