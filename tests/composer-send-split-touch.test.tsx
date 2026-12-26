// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {Composer} from "../src/components/composer";

afterEach(() =>
{
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function stubPointer(coarse: boolean)
{
	vi.stubGlobal(
		"matchMedia",
		vi.fn((query: string) => (
		{
			matches: coarse && query === "(pointer: coarse)",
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

async function flush()
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

interface Handlers
{
	onSend: (prompt: string) => void;
	onStop: () => void;
	onQueueForLater: ((prompt: string) => void) | undefined;
}

function renderWorking(coarse: boolean, withQueue = true)
{
	stubPointer(coarse);
	const handlers =
	{
		onSend: vi.fn<(prompt: string) => void>(),
		onStop: vi.fn<() => void>(),
		onQueueForLater: withQueue ? vi.fn<(prompt: string) => void>() : undefined,
	};
	const element = (props: Partial<Handlers> = {}) =>
	{
		const merged =
		{
			...handlers,
			...props,
		};
		return (
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={(prompt) =>
				{
					merged.onSend(prompt);
				}}
				onStop={merged.onStop}
				onQueueForLater={merged.onQueueForLater}
			/>
		);
	};
	const view = render(element());
	const textarea = screen.getByRole<HTMLTextAreaElement>(
		"textbox",
		{
			name: "Prompt",
		},
	);
	fireEvent.change(
		textarea,
		{
			target:
			{
				value: "Alice's note",
			},
		},
	);
	return {
		handlers,
		textarea,
		view,
		element,
	};
}

async function openMenu()
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "More send options",
			},
		),
	);
	await flush();
	return screen.getByRole("menu");
}

function clickStop()
{
	fireEvent.click(screen.getByTestId("code-prompt-stop"));
}

function menuEntries(menu: HTMLElement)
{
	return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')]
		.filter((node) => node.closest("[data-cds-sheet-control]") === null)
		.map((node) => (node.getAttribute("role") === "separator" ? "---" : node.textContent));
}

describe("Composer touch split Send while working", () =>
{
	it("keeps the same Stop button and puts the Send split group to its right with a draft on a coarse pointer", () =>
	{
		const {textarea} = renderWorking(true);
		const type = (value: string) =>
			fireEvent.change(
				textarea,
				{
					target:
					{
						value,
					},
				},
			);
		type("");
		const emptyStop = screen.getByTestId("code-prompt-stop");
		const emptyBeside = screen.getByTestId("code-prompt-send-cell").dataset["sendBeside"];
		type("A");
		const stop = screen.getByTestId("code-prompt-stop");
		const group = screen.getByRole(
			"group",
			{
				name: "Send",
			},
		);
		const send = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);
		const wrapper = group.parentElement;

		expect(stop).toBe(emptyStop);
		expect(
			{
				emptyBeside,
				beside: screen.getByTestId("code-prompt-send-cell").dataset["sendBeside"],
				room: textarea.parentElement?.className.split(" ").filter((name) => name.includes("data-send-beside")),
				wrapper: wrapper?.className,
				order: [...(wrapper?.children ?? [])].map((child) =>
					child.contains(stop) ? "stop" : child === group ? "group" : "other",
				),
				cds: group.getAttribute("data-cds"),
				buttons: [...group.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
				brand: send.classList.contains("bg-fill-brand"),
				arrow: send.querySelector("svg")?.classList.contains("lucide-arrow-up"),
				keyshortcuts: send.getAttribute("aria-keyshortcuts"),
			},
		).toStrictEqual(
			{
				emptyBeside: undefined,
				beside: "split",
				room: [
					"has-[[data-send-beside=split]]:[--send-beside:65px]",
					"has-[[data-send-beside=plain]]:[--send-beside:36px]",
				],
				wrapper: "flex items-center gap-xs",
				order: ["stop", "group"],
				cds: "SplitDropdownButton",
				buttons: ["Send", "More send options"],
				brand: true,
				arrow: true,
				keyshortcuts: "Enter",
			},
		);
	});

	it("sends (steers) from the primary segment, and ignores Stop for 500ms after it", () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["Date"],
			},
		);
		vi.setSystemTime(10_000);
		const {handlers, textarea} = renderWorking(true);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Send",
				},
			),
		);
		vi.setSystemTime(10_499);
		clickStop();
		const earlyStops = handlers.onStop.mock.calls.length;
		vi.setSystemTime(10_500);
		clickStop();

		expect(
			{
				sent: handlers.onSend.mock.calls,
				draft: textarea.value,
				earlyStops,
				stops: handlers.onStop.mock.calls.length,
			},
		).toStrictEqual(
			{
				sent: [["Alice's note"]],
				draft: "",
				earlyStops: 0,
				stops: 1,
			},
		);
	});

	it("lists only Queue for later in the caret menu", async () =>
	{
		renderWorking(true);
		const menu = await openMenu();

		expect(menuEntries(menu)).toStrictEqual(["Queue for later"]);
	});

	it("queues the draft from Queue for later and refocuses the cleared editor", async () =>
	{
		const {handlers, textarea} = renderWorking(true);
		await openMenu();
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Queue for later",
				},
			),
		);
		await flush();

		expect(
			{
				queued: handlers.onQueueForLater?.mock.calls,
				sent: handlers.onSend.mock.calls,
				draft: textarea.value,
				focused: document.activeElement === textarea,
			},
		).toStrictEqual(
			{
				queued: [["Alice's note"]],
				sent: [],
				draft: "",
				focused: true,
			},
		);
	});

	it("swaps the split to the plain Send face right after Stop, keeping the draft", async () =>
	{
		const {handlers, textarea} = renderWorking(true);
		clickStop();
		await flush();

		expect(
			{
				stops: handlers.onStop.mock.calls.length,
				group: screen.queryByRole(
					"group",
					{
						name: "Send",
					},
				),
				send: screen.getByRole(
					"button",
					{
						name: "Send",
					},
				).dataset["testid"],
				draft: textarea.value,
			},
		).toStrictEqual(
			{
				stops: 1,
				group: null,
				send: "code-prompt-send",
				draft: "Alice's note",
			},
		);
	});

	it("ignores a plain Send tap within 500ms of Stop, then sends", async () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["Date"],
			},
		);
		vi.setSystemTime(10_000);
		const {handlers} = renderWorking(true);
		clickStop();
		await flush();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Send",
				},
			),
		);
		const early = [...handlers.onSend.mock.calls];
		vi.setSystemTime(10_500);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Send",
				},
			),
		);

		expect(
			{
				early,
				sent: handlers.onSend.mock.calls,
			},
		).toStrictEqual(
			{
				early: [],
				sent: [["Alice's note"]],
			},
		);
	});

	it("brings the split back when the next turn hands over a new Stop", async () =>
	{
		const {view, element} = renderWorking(true);
		clickStop();
		await flush();
		view.rerender(
			element(
				{
					onStop: vi.fn<() => void>(),
				},
			),
		);

		expect(
			screen
				.getByRole(
					"group",
					{
						name: "Send",
					},
				)
				.getAttribute("data-cds"),
		).toBe("SplitDropdownButton");
	});

	it("brings the split back after the turn ends and a new one starts with the same Stop", async () =>
	{
		const {view, element, handlers} = renderWorking(true);
		clickStop();
		await flush();
		view.rerender(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
				onStop={undefined}
				onQueueForLater={handlers.onQueueForLater}
			/>,
		);
		view.rerender(element());

		expect(
			screen
				.getByRole(
					"group",
					{
						name: "Send",
					},
				)
				.getAttribute("data-cds"),
		).toBe("SplitDropdownButton");
	});

	it.each([
		{
			pointer: "coarse",
			coarse: true,
		},
		{
			pointer: "fine",
			coarse: false,
		},
	])("shows only Stop on a $pointer pointer while sending the draft is disabled", async ({coarse}) =>
	{
		const {handlers, view, textarea} = renderWorking(coarse);
		view.rerender(
			<Composer
				variant="session"
				draftKey="session-alice"
				disabled
				onSend={handlers.onSend}
				onStop={handlers.onStop}
				onQueueForLater={handlers.onQueueForLater}
			/>,
		);
		const shown =
		{
			beside: screen.getByTestId("code-prompt-send-cell").dataset["sendBeside"],
			group: screen.queryByRole(
				"group",
				{
					name: "Send",
				},
			),
			send: screen.queryByRole(
				"button",
				{
					name: "Send",
				},
			),
		};
		clickStop();
		await flush();

		expect(
			{
				...shown,
				sent: handlers.onSend.mock.calls,
				stops: handlers.onStop.mock.calls.length,
				draft: textarea.value,
			},
		).toStrictEqual(
			{
				beside: undefined,
				group: null,
				send: null,
				sent: [],
				stops: 1,
				draft: "Alice's note",
			},
		);
	});

	it("puts a plain Send beside Stop when the session has no queue-for-later lane", () =>
	{
		const {handlers} = renderWorking(true, false);
		const send = screen.getByTestId("code-prompt-send");
		const shown =
		{
			beside: screen.getByTestId("code-prompt-send-cell").dataset["sendBeside"],
			group: screen.queryByRole(
				"group",
				{
					name: "Send",
				},
			),
			stop: screen.getByTestId("code-prompt-stop").getAttribute("aria-label"),
			variant: send.dataset["cdsVariant"],
		};
		fireEvent.click(send);

		expect(
			{
				...shown,
				sent: handlers.onSend.mock.calls,
			},
		).toStrictEqual(
			{
				beside: "plain",
				group: null,
				stop: "Stop",
				variant: "brand",
				sent: [["Alice's note"]],
			},
		);
	});

	it("closes the menu with the split when the turn ends", async () =>
	{
		const {view} = renderWorking(true);
		await openMenu();
		view.rerender(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
				onStop={undefined}
				onQueueForLater={() =>
				{
				}}
			/>,
		);
		await flush();

		expect(
			{
				menu: screen.queryByRole("menu"),
				group: screen.queryByRole(
					"group",
					{
						name: "Send",
					},
				),
				send: screen.getByRole(
					"button",
					{
						name: "Send",
					},
				).dataset["testid"],
			},
		).toStrictEqual(
			{
				menu: null,
				group: null,
				send: "code-prompt-send",
			},
		);
	});

	it("keeps the plain Send / Stop crossfade on a fine pointer", () =>
	{
		renderWorking(false);

		expect(
			{
				group: screen.queryByRole(
					"group",
					{
						name: "Send",
					},
				),
				send: screen.getByRole(
					"button",
					{
						name: "Send",
					},
				).dataset["testid"],
				caret: screen.queryByRole(
					"button",
					{
						name: "More send options",
					},
				),
			},
		).toStrictEqual(
			{
				group: null,
				send: "code-prompt-send",
				caret: null,
			},
		);
	});
});

describe("Composer touch send-cell spacer", () =>
{
	function spacerShape(container: HTMLElement)
	{
		const spacer = container.querySelector("[data-send-spacer]");
		return {
			inert: spacer?.hasAttribute("inert") ?? null,
			hidden: spacer?.getAttribute("aria-hidden") ?? null,
			classes: spacer?.className ?? null,
			child: spacer?.firstElementChild?.outerHTML ?? null,
			slot: spacer?.parentElement?.className ?? null,
		};
	}
	const oneControlSpacer =
	{
		inert: true,
		hidden: "true",
		classes: "invisible col-start-1 row-start-1 flex",
		child: '<span class="size-7"></span>',
		slot: "absolute right-0 bottom-0 grid min-h-7 items-center justify-items-end pl-2",
	};
	const DISABLED_SEND =
	{
		testId: "code-prompt-send",
		disabled: true,
		variant: "ghost",
	};
	function sendState()
	{
		const send = screen.getByRole<HTMLButtonElement>(
			"button",
			{
				name: "Send",
			},
		);
		return {
			testId: send.dataset["testid"],
			disabled: send.disabled,
			variant: send.dataset["cdsVariant"],
		};
	}

	it("lays a disabled Send over the one-control spacer on an idle, empty coarse composer", () =>
	{
		stubPointer(true);
		const {container} = render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
			/>,
		);

		expect(
			{
				spacer: spacerShape(container),
				send: sendState(),
				group: screen.queryByRole(
					"group",
					{
						name: "Send",
					},
				),
				coarseInsets: screen
					.getByRole(
						"textbox",
						{
							name: "Prompt",
						},
					)
					.parentElement?.className.includes("pointer-coarse:pr-"),
			},
		).toStrictEqual(
			{
				spacer: oneControlSpacer,
				send: DISABLED_SEND,
				group: null,
				coarseInsets: false,
			},
		);
	});

	it("keeps the one-control spacer under the visible Send on an idle coarse composer with a draft", () =>
	{
		stubPointer(true);
		const {container} = render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
			/>,
		);
		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Prompt",
				},
			),
			{
				target:
				{
					value: "Bob's note",
				},
			},
		);
		const send = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);

		expect(
			{
				spacer: spacerShape(container),
				sendTestId: send.dataset["testid"],
				face: send.closest("[data-send-face-slot]")?.className ?? null,
			},
		).toStrictEqual(
			{
				spacer: oneControlSpacer,
				sendTestId: "code-prompt-send",
				face: "col-start-1 row-start-1 flex",
			},
		);
	});

	it("keeps the one-control spacer while working with a draft on a coarse pointer", () =>
	{
		const {view} = renderWorking(true);

		expect(spacerShape(view.container)).toStrictEqual(oneControlSpacer);
	});

	it("lays a disabled Send over the same spacer on an idle, empty fine-pointer composer", () =>
	{
		stubPointer(false);
		const {container} = render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
			/>,
		);

		expect(
			{
				send: sendState(),
				spacer: spacerShape(container),
			},
		).toStrictEqual(
			{
				send: DISABLED_SEND,
				spacer: oneControlSpacer,
			},
		);
	});
});
