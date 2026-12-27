// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

const clipboard = vi.hoisted(() => (
{
	writeClipboardText: vi.fn<(text: string) => Promise<boolean>>(),
}));
vi.mock("../src/lib/clipboard", () => clipboard);

import {HookBlockedPromptCard, HookBlockedPromptMarker} from "../src/components/hook-blocked-prompt";

afterEach(() =>
{
	cleanup();
	clipboard.writeClipboardText.mockReset();
});

const buttonNames = () =>
	screen.queryAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);

const HOOK_REASON = '["/test/hook.sh" "x"]: blocked\n\nThis hook comes from the test plugin.';

describe("HookBlockedPromptCard", () =>
{
	it("leads with the hook's words and files the text around them under Hook", async () =>
	{
		clipboard.writeClipboardText.mockResolvedValue(true);
		const {container} = render(
			<HookBlockedPromptCard
				entryKey="k-words"
				reason={HOOK_REASON}
				hookWords=" blocked "
				originalPrompt="orig"
			/>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "View details",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Copy details",
				},
			),
		);
		await Promise.resolve();
		const section = screen.getByRole(
			"group",
			{
				name: "Hook",
			},
		);
		expect(
			{
				hint: container.querySelector("[data-hook-blocked-card]")?.children[1]?.textContent,
				body: container.querySelector("[data-api-error-details] span")?.textContent,
				section: [...section.children].map((child) => [child.getAttribute("dir"), child.textContent]),
				copied: clipboard.writeClipboardText.mock.calls,
			},
		).toStrictEqual(
			{
				hint: "blocked",
				body: "orig",
				section: [
					[null, "Hook"],
					["ltr", '"/test/hook.sh" "x"\nThis hook comes from the test plugin.'],
				],
				copied: [['orig\n\nHook\n"/test/hook.sh" "x"\nThis hook comes from the test plugin.']],
			},
		);
	});

	it("heads a prompt the user didn't type as the marker does, with no Edit prompt", () =>
	{
		const {container} = render(
			<HookBlockedPromptCard
				entryKey="k-not-typed"
				reason="nope"
				originalPrompt="orig"
				promptNotTyped
				onEditPrompt={() => true}
			/>,
		);
		expect(
			{
				headline: container.querySelector("[data-hook-blocked-card]")?.firstElementChild?.textContent,
				buttons: buttonNames(),
			},
		).toStrictEqual(
			{
				headline: "Prompt blocked by a hook",
				buttons: ["View details"],
			},
		);
	});

	it("shows upstream's headline with the reason as the hint", () =>
	{
		const {container} = render(
			<HookBlockedPromptCard entryKey="k-hint" reason=" worker unreachable " originalPrompt="orig" />,
		);
		const card = container.querySelector("[data-hook-blocked-card]");
		expect(
			{
				headline: card?.firstElementChild?.textContent,
				hint: card?.children[1]?.textContent,
			},
		).toStrictEqual(
			{
				headline: "A hook blocked your prompt",
				hint: "worker unreachable",
			},
		);
	});

	it("falls back to upstream's hint when the reason is blank", () =>
	{
		const {container} = render(<HookBlockedPromptCard entryKey="k-blank" reason="  " />);
		expect(container.querySelector("[data-hook-blocked-card]")?.children[1]?.textContent).toStrictEqual(
			"The hook gave no reason. Check your UserPromptSubmit hooks, or ask whoever set them up.",
		);
	});

	it("reveals and copies the original prompt under View details", async () =>
	{
		clipboard.writeClipboardText.mockResolvedValue(true);
		const {container} = render(
			<HookBlockedPromptCard entryKey="k-details" reason="worker unreachable" originalPrompt="what's next?" />,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "View details",
				},
			),
		);
		expect(container.querySelector("[data-api-error-details] span")?.textContent).toStrictEqual("what's next?");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Copy details",
				},
			),
		);
		await Promise.resolve();
		expect(clipboard.writeClipboardText.mock.calls).toStrictEqual([["what's next?"]]);
	});

	it("draws no details row without an original prompt or an Edit prompt action", () =>
	{
		const {container} = render(<HookBlockedPromptCard entryKey="k-none" reason="nope" />);
		expect(
			{
				buttons: buttonNames(),
				children: container.querySelector("[data-hook-blocked-card]")?.children.length,
			},
		).toStrictEqual(
			{
				buttons: [],
				children: 2,
			},
		);
	});

	it("gives no Edit prompt without a handler", () =>
	{
		render(<HookBlockedPromptCard entryKey="k-nohandler" reason="nope" originalPrompt="orig" />);
		expect(buttonNames()).toStrictEqual(["View details"]);
	});

	it("hides Edit prompt after a successful prefill, even across remounts", () =>
	{
		const onEditPrompt = vi.fn<(text: string) => boolean>(() => true);
		const first = render(
			<HookBlockedPromptCard entryKey="k-edit" reason="nope" originalPrompt="orig" onEditPrompt={onEditPrompt} />,
		);
		expect(buttonNames()).toStrictEqual(["View details", "Edit prompt"]);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Edit prompt",
				},
			),
		);
		expect(
			{
				calls: onEditPrompt.mock.calls,
				buttons: buttonNames(),
			},
		).toStrictEqual(
			{
				calls: [["orig"]],
				buttons: ["View details"],
			},
		);
		first.unmount();
		render(
			<HookBlockedPromptCard entryKey="k-edit" reason="nope" originalPrompt="orig" onEditPrompt={onEditPrompt} />,
		);
		expect(buttonNames()).toStrictEqual(["View details"]);
	});

	it("keeps Edit prompt when the prefill is refused", () =>
	{
		const onEditPrompt = vi.fn<(text: string) => boolean>(() => false);
		render(
			<HookBlockedPromptCard
				entryKey="k-refused"
				reason="nope"
				originalPrompt="orig"
				onEditPrompt={onEditPrompt}
			/>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Edit prompt",
				},
			),
		);
		expect(
			{
				calls: onEditPrompt.mock.calls,
				buttons: buttonNames(),
			},
		).toStrictEqual(
			{
				calls: [["orig"]],
				buttons: ["View details", "Edit prompt"],
			},
		);
	});
});

describe("HookBlockedPromptMarker", () =>
{
	it("shows the label and the reason in its details panel", () =>
	{
		const {container} = render(<HookBlockedPromptMarker reason=" worker unreachable " />);
		const marker = container.querySelector("[data-hook-blocked-marker]");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "View details",
				},
			),
		);
		expect(
			{
				root: marker?.className,
				row: marker?.firstElementChild?.className,
				label: marker?.firstElementChild?.textContent,
				icon: marker?.querySelector("svg")?.getAttribute("class"),
				body: container.querySelector("[data-api-error-details] span")?.textContent,
			},
		).toStrictEqual(
			{
				root: "epitaxy-notice-row flex w-full max-w-[480px] flex-col items-start gap-1 self-start ps-[var(--cds-assistant-message-text-inset,0px)]",
				row: "epitaxy-reply-size-line flex max-w-full min-w-0 items-center gap-1.25 select-text",
				label: "Prompt blocked by a hook",
				icon: "lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert shrink-0 text-danger",
				body: "worker unreachable",
			},
		);
	});

	it("puts the hook's words before the text around them", () =>
	{
		const {container} = render(<HookBlockedPromptMarker reason={HOOK_REASON} hookWords="blocked" />);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "View details",
				},
			),
		);
		expect(container.querySelector("[data-api-error-details] span")?.textContent).toStrictEqual(
			'blocked\n\n"/test/hook.sh" "x"\nThis hook comes from the test plugin.',
		);
	});

	it("gives no View details for an empty reason", () =>
	{
		render(<HookBlockedPromptMarker reason="  " />);
		expect(buttonNames()).toStrictEqual([]);
	});
});
