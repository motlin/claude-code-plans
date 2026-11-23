// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {useState} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {PopoverRoot, PopoverTrigger, PopoverContent} from "../src/components/ui/popover";

/** Controlled like the composer's Usage ring, so closing re-renders the content. */
function ControlledPopover()
{
	const [open, setOpen] = useState(false);
	return (
		<PopoverRoot open={open} onOpenChange={setOpen}>
			<PopoverTrigger>Usage</PopoverTrigger>
			<PopoverContent>
				<p>Body</p>
			</PopoverContent>
		</PopoverRoot>
	);
}

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(Element.prototype, "getAnimations");
});

describe("Popover sheet chunk", () =>
{
	it("loads the lazy sheet presentation on a cold open, then closes and unmounts that same sheet", async () =>
	{
		/* With getAnimations, Base UI holds the closed popup for its exit instead of unmounting at once. */
		Object.defineProperty(
			Element.prototype,
			"getAnimations",
			{
				configurable: true,
				writable: true,
				value: () => [],
			},
		);
		vi.stubGlobal(
			"matchMedia",
			vi.fn((query: string) => (
			{
				matches: query === "(pointer: coarse)" || query === "(pointer: coarse) and (max-width: 639.98px)",
				media: query,
				onchange: null,
				addEventListener: () => undefined,
				removeEventListener: () => undefined,
				addListener: () => undefined,
				removeListener: () => undefined,
				dispatchEvent: () => false,
			})),
		);
		render(<ControlledPopover />);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Usage",
				},
			),
		);
		const popup = await screen.findByRole("dialog");
		const opened =
		{
			presentation: popup.getAttribute("data-presentation"),
			scrim: document.querySelector("[data-sheet-scrim]") !== null,
			body: popup.querySelector("[data-cds-popover-body]")?.textContent,
		};
		/* A popup remounted mid-exit (lazy wrapper swapped for the loaded module) never unmounts, scrim and all. */
		fireEvent.keyDown(
			popup,
			{
				key: "Escape",
			},
		);
		const closing = document.querySelector('[data-cds="Popover"]');
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 50);
			});
		});
		expect(
			{
				opened,
				sameNodeWhileClosing: closing === popup,
				popup: document.querySelector('[data-cds="Popover"]'),
				scrim: document.querySelector("[data-sheet-scrim]"),
			},
		).toStrictEqual(
			{
				opened:
				{
					presentation: "sheet",
					scrim: true,
					body: "Body",
				},
				sameNodeWhileClosing: true,
				popup: null,
				scrim: null,
			},
		);
	});
});
