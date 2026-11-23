// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {useState} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {Menu, MenuContent, MenuItem, MenuTrigger} from "../src/components/ui/menu";

/** Controlled like the session header's menus, so closing re-renders the content. */
function ControlledMenu()
{
	const [open, setOpen] = useState(false);
	return (
		<Menu open={open} onOpenChange={setOpen}>
			<MenuTrigger aria-label="More options">...</MenuTrigger>
			<MenuContent>
				<MenuItem>Copy link</MenuItem>
			</MenuContent>
		</Menu>
	);
}

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(Element.prototype, "getAnimations");
});

function stubCoarseNarrow()
{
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
}

describe("Menu sheet chunk", () =>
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
		stubCoarseNarrow();
		render(<ControlledMenu />);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "More options",
				},
			),
		);
		const menu = await screen.findByRole("menu");
		const opened =
		{
			presentation: menu.getAttribute("data-presentation"),
			scrim: document.querySelector("[data-sheet-scrim]") !== null,
			items: screen.getAllByRole("menuitem").map((item) => item.getAttribute("aria-label") ?? item.textContent),
		};
		/* A popup remounted mid-exit (lazy wrapper swapped for the loaded module) never unmounts, scrim and all. */
		fireEvent.keyDown(
			menu,
			{
				key: "Escape",
			},
		);
		const closing = document.querySelector('[role="menu"]');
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
				sameNodeWhileClosing: closing === menu,
				menu: document.querySelector('[role="menu"]'),
				scrim: document.querySelector("[data-sheet-scrim]"),
			},
		).toStrictEqual(
			{
				opened:
				{
					presentation: "sheet",
					scrim: true,
					items: ["Copy link", "Close"],
				},
				sameNodeWhileClosing: true,
				menu: null,
				scrim: null,
			},
		);
	});
});
