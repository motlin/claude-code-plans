// @vitest-environment jsdom

import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SecretRevealButton, ToolBodyCopyButton} from "../src/components/tool-renderers/shared";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {compileAll} from "./helpers/tailwind-design-system";

const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());

beforeEach(() =>
{
	vi.useFakeTimers();
	writeText.mockReset();
	writeText.mockImplementation(async () => Promise.resolve());
	Object.defineProperty(
		navigator,
		"clipboard",
		{
			value:
			{
				writeText,
			},
			configurable: true,
		},
	);
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
});

/** Upstream `he` (`ge`'s hover-reveal wrapper); `duration-snap` and `ease-snap` are local @utility ports. */
const REVEAL =
	"flex opacity-0 group-hover/body:opacity-100 focus-within:opacity-100 touch:opacity-100 transition-opacity duration-fast ease-snap group-hover/body:duration-snap group-hover/body:delay-100 group-has-[:focus-visible]/body:duration-snap focus-within:duration-snap starting:opacity-0 motion-reduce:transition-none pointer-coarse:transition-none [@media(hover:none)]:transition-none";

function shape(container: HTMLElement)
{
	const wrapper = container.firstElementChild!;
	const button = wrapper.querySelector("button")!;
	return {
		wrapper: wrapper.className,
		attrs:
		{
			iconOnly: button.getAttribute("data-cds-icon-only"),
			ghost: button.getAttribute("data-cds-ghost"),
			size: button.getAttribute("data-size"),
			label: button.getAttribute("aria-label"),
		},
		anatomy: cdsButtonAnatomy(button),
	};
}

async function settle()
{
	await act(async () =>
	{
		await Promise.resolve();
	});
}

describe("ToolBodyCopyButton (upstream `ge`)", () =>
{
	it("is a hover-revealed ghost xs icon-only cds Button", () =>
	{
		const {container} = render(<ToolBodyCopyButton compact text={() => "$ ls"} />);
		expect(shape(container)).toStrictEqual(
			{
				wrapper: REVEAL,
				attrs:
				{
					iconOnly: "",
					ghost: "",
					size: "xs",
					label: "Copy",
				},
				anatomy: restingCdsButton("ghost", "", "xs", undefined, true),
			},
		);
	});

	it("is always visible in a flex shrink-0 wrapper, at the base size without compact", () =>
	{
		const {container} = render(<ToolBodyCopyButton alwaysVisible text="a" />);
		const {wrapper, attrs, anatomy} = shape(container);
		expect([wrapper, attrs.size, anatomy]).toStrictEqual([
			"flex shrink-0",
			null,
			restingCdsButton("ghost", "", "default", undefined, true),
		]);
	});

	it("copies the lazy text, shows Copied for 1200ms, then Copy again", async () =>
	{
		const {container} = render(<ToolBodyCopyButton compact text={() => "$ ls"} />);
		const button = container.querySelector("button")!;
		fireEvent.click(button);
		await settle();
		const copied = button.getAttribute("aria-label");
		act(() =>
		{
			vi.advanceTimersByTime(1199);
		});
		const held = button.getAttribute("aria-label");
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(
			{
				copied,
				held,
				reset: button.getAttribute("aria-label"),
				writes: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				copied: "Copied",
				held: "Copied",
				reset: "Copy",
				writes: [["$ ls"]],
			},
		);
	});

	it("rests on a given label, shows Copied for 1200ms, then the label again", async () =>
	{
		const {container} = render(<ToolBodyCopyButton compact label="Copy command" text="x" />);
		const button = container.querySelector("button")!;
		const rest = button.getAttribute("aria-label");
		fireEvent.click(button);
		await settle();
		const copied = button.getAttribute("aria-label");
		act(() =>
		{
			vi.advanceTimersByTime(1200);
		});
		expect([rest, copied, button.getAttribute("aria-label")]).toStrictEqual([
			"Copy command",
			"Copied",
			"Copy command",
		]);
	});

	it("says Couldn’t copy when the clipboard rejects", async () =>
	{
		writeText.mockImplementation(async () => Promise.reject(new Error("denied")));
		const {container} = render(<ToolBodyCopyButton compact text="x" />);
		const button = container.querySelector("button")!;
		fireEvent.click(button);
		await settle();
		expect(button.getAttribute("aria-label")).toBe("Couldn’t copy");
	});

	it("keeps focus where it was on mouse down", () =>
	{
		const {container} = render(<ToolBodyCopyButton compact text="x" />);
		const event = new MouseEvent(
			"mousedown",
			{
				bubbles: true,
				cancelable: true,
			},
		);
		container.querySelector("button")!.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
	});
});

describe("SecretRevealButton (upstream cb557955f `j`)", () =>
{
	it.each(["xs", undefined] as const)(
		"is a secondary-ink ghost icon-only toggle whose accent is the control fill while revealed (size %s)",
		(size) =>
		{
			const state = (revealed: boolean) =>
			{
				const {container} = render(
					<SecretRevealButton
						count={1}
						revealed={revealed}
						onToggle={() => undefined}
						{...(size === undefined
							? {}
							:
								{
									size,
								})}
					/>,
				);
				const button = container.querySelector("button[data-reveal-secrets]")!;
				return {
					pressed: button.getAttribute("aria-pressed"),
					size: button.getAttribute("data-size"),
					style: button.getAttribute("style"),
					anatomy: cdsButtonAnatomy(button),
				};
			};
			const anatomy = (pressed: boolean) =>
				restingCdsButton("ghost", "", size ?? "default", "text-secondary", true, pressed);
			expect([state(false), state(true)]).toStrictEqual([
				{
					pressed: "false",
					size: size ?? null,
					style: null,
					anatomy: anatomy(false),
				},
				{
					pressed: "true",
					size: size ?? null,
					style: "--upstream-accent-pressed: var(--upstream-fill-control); --upstream-accent: var(--upstream-text-primary);",
					anatomy: anatomy(true),
				},
			]);
		},
	);

	it("inks and paints a pressed button through the variables the revealed style sets", async () =>
	{
		expect(
			await compileAll([
				"aria-pressed:text-upstream-accent",
				"group-aria-pressed/btn:bg-upstream-accent-pressed",
			]),
		).toStrictEqual(
			{
				"aria-pressed:text-upstream-accent": String.raw`.aria-pressed\:text-upstream-accent[aria-pressed="true"] { color: var(--upstream-accent); }`,
				"group-aria-pressed/btn:bg-upstream-accent-pressed": String.raw`:is(:where(.group\/btn)[aria-pressed="true"] .group-aria-pressed\/btn\:bg-upstream-accent-pressed) { background-color: var(--upstream-accent-pressed); }`,
			},
		);
	});
});
