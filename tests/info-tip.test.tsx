// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {InfoTip, InfoTipText} from "../src/components/ui/info-tip";

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
});

function renderTip(delay?: number)
{
	return render(
		<div>
			<InfoTip
				aria-label="Read by Claude"
				content="Read by Claude"
				icon={<svg data-testid="glyph" />}
				{...(delay === undefined
					? {}
					:
						{
							delay,
						})}
			/>
			<button type="button">outside</button>
		</div>,
	);
}

function trigger(): HTMLElement
{
	return screen.getByRole(
		"button",
		{
			name: "Read by Claude",
		},
	);
}

describe("InfoTip", () =>
{
	it("renders upstream's trigger and icon", () =>
	{
		renderTip();
		const button = trigger();
		expect(
			{
				type: button.getAttribute("type"),
				infoTip: button.getAttribute("data-info-tip"),
				classes: button.className.split(" "),
				icon: button.contains(screen.getByTestId("glyph")),
			},
		).toEqual(
			{
				type: "button",
				infoTip: "",
				classes: [
					"inline-flex",
					"shrink-0",
					"items-center",
					"justify-center",
					"rounded-r5",
					"p-1",
					"-m-1",
					"text-ink-muted",
					"outline-none",
					"transition-colors",
					"duration-150",
					"hover:text-secondary",
					"focus-visible:text-secondary",
					"focus-visible:shadow-focus",
					"data-[popup-open]:text-secondary",
				],
				icon: true,
			},
		);
	});

	it("opens a labelled dialog on click and moves focus into it", async () =>
	{
		renderTip();
		fireEvent.click(trigger());
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Read by Claude",
			},
		);
		const span = dialog.querySelector("span");
		expect(
			{
				text: dialog.textContent,
				expanded: trigger().getAttribute("aria-expanded"),
				popupOpen: trigger().hasAttribute("data-popup-open"),
				popupClasses: dialog.className.split(" ").filter((c) => c.includes("shadow")),
				spanClass: span?.className,
			},
		).toEqual(
			{
				text: "Read by Claude",
				expanded: "true",
				popupOpen: true,
				popupClasses: [
					"shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)]",
					"dark:shadow-panel-sm-cds",
				],
				spanClass: "block px-2 py-1.5 min-w-0 break-words",
			},
		);
		await waitFor(() =>
		{
			expect(dialog.contains(document.activeElement)).toBe(true);
		});
	});

	it("closes on Escape and returns focus to the trigger", async () =>
	{
		renderTip();
		fireEvent.click(trigger());
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Read by Claude",
			},
		);
		await waitFor(() =>
		{
			expect(dialog.contains(document.activeElement)).toBe(true);
		});
		fireEvent.keyDown(
			document.activeElement ?? dialog,
			{
				key: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		expect(document.activeElement).toBe(trigger());
	});

	it("opens on hover without a click when delay is 0", async () =>
	{
		vi.useFakeTimers();
		renderTip(0);
		act(() =>
		{
			fireEvent.pointerEnter(
				trigger(),
				{
					pointerType: "mouse",
				},
			);
			fireEvent.mouseEnter(trigger());
			fireEvent.mouseMove(trigger());
		});
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(50);
		});
		expect(
			screen.getByRole(
				"dialog",
				{
					name: "Read by Claude",
				},
			).textContent,
		).toBe("Read by Claude");
	});

	it("does not open on hover before the default 300ms delay", async () =>
	{
		vi.useFakeTimers();
		renderTip();
		act(() =>
		{
			fireEvent.pointerEnter(
				trigger(),
				{
					pointerType: "mouse",
				},
			);
			fireEvent.mouseEnter(trigger());
			fireEvent.mouseMove(trigger());
		});
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(100);
		});
		expect(screen.queryByRole("dialog")).toBeNull();
	});
});

describe("InfoTipText", () =>
{
	function renderText()
	{
		render(
			<InfoTipText content="Some files are missing." className="min-w-10" popupClassName="max-w-[320px]">
				Partial list
			</InfoTipText>,
		);
		return screen.getByRole(
			"button",
			{
				name: "Partial list",
			},
		);
	}

	it("opens a dialog named by its text on click, sized by the caller, and focuses the content", async () =>
	{
		const button = renderText();
		expect(
			{
				type: button.getAttribute("type"),
				cds: button.getAttribute("data-cds"),
				className: button.className,
			},
		).toStrictEqual(
			{
				type: "button",
				cds: "InfoTipText",
				className:
					"cds-reset -mb-1 rounded pb-1 text-start outline-none focus-visible:outline-hidden focus-visible:shadow-focus underline decoration-dotted decoration-1 underline-offset-4 [text-decoration-color:color-mix(in_srgb,currentColor,transparent_55%)] min-w-10",
			},
		);

		fireEvent.click(button);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Partial list",
			},
		);
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(dialog.querySelector("span[tabindex='-1']"));
		});
		expect(
			{
				widths: dialog.className.split(" ").filter((name) => name.startsWith("max-w-")),
				focusedText: document.activeElement?.textContent,
				focusedClass: document.activeElement?.className,
			},
		).toStrictEqual(
			{
				widths: ["max-w-[320px]"],
				focusedText: "Some files are missing.",
				focusedClass:
					"block text-pretty outline-none focus-visible:outline-hidden forced-colors:focus-visible:-outline-offset-2 px-2 py-1.5 min-w-0 break-words",
			},
		);
	});

	it("opens 300ms after hover and leaves focus where it was", async () =>
	{
		vi.useFakeTimers();
		const button = renderText();
		const openAfter = async (ms: number) =>
		{
			await act(async () =>
			{
				await vi.advanceTimersByTimeAsync(ms);
			});
			return screen.queryByRole("dialog") !== null;
		};
		act(() =>
		{
			fireEvent.pointerEnter(
				button,
				{
					pointerType: "mouse",
				},
			);
			fireEvent.mouseEnter(button);
			fireEvent.mouseMove(button);
		});
		expect(
			{
				early: await openAfter(250),
				late: await openAfter(100),
				focused: document.activeElement,
			},
		).toStrictEqual(
			{
				early: false,
				late: true,
				focused: document.body,
			},
		);
	});
});
