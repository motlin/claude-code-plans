// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {ToastProvider} from "../src/components/toast";
import
{
	usePinnedNotice,
	useToast,
	type PinnedNotice,
	type ToastKind,
	type ToastOptions,
} from "../src/components/toast-context";
import {useFocusRegionShortcuts} from "../src/hooks/use-focus-regions";
import {FIZZY_LAKE_PARTS, FizzyLakeContext, type FizzyLakePart} from "../src/lib/fizzy-lake";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

function Trigger({options}: {options: ToastOptions})
{
	const toast = useToast();
	return (
		<button
			type="button"
			onClick={() =>
			{
				toast(options);
			}}
		>
			fire
		</button>
	);
}

function renderWithToast(options: ToastOptions)
{
	render(
		<ToastProvider>
			<Trigger options={options} />
		</ToastProvider>,
	);
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "fire",
			},
		),
	);
}

function notifications(): HTMLElement
{
	return screen.getByRole(
		"region",
		{
			name: "Notifications",
		},
	);
}

/** Dismiss is aria-hidden until the deck is hovered or focused, so it has no accessible name at rest. */
function dismissButton(): HTMLButtonElement
{
	const button = notifications().querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
	if (!button) throw new Error("no Dismiss button");
	return button;
}

/** Toast titles in DOM order (newest first, as upstream's Base UI viewport). */
function toastTexts(): string[]
{
	return Array.from(notifications().querySelectorAll("[data-toast]:not([data-ending-style])")).map(
		(el) => el.querySelector("[data-toast-message]")?.textContent ?? "",
	);
}

beforeEach(() =>
{
	vi.useFakeTimers();
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
});

describe("ToastProvider", () =>
{
	it("is a notifications F6 stop only while it holds a toast", () =>
	{
		render(
			<ToastProvider>
				<Trigger
					options={
					{
						message: "Link copied to clipboard.",
						kind: "success",
					}}
				/>
			</ToastProvider>,
		);
		const stops = () => document.querySelectorAll('[data-focus-region="notifications"]').length;
		const before = stops();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "fire",
				},
			),
		);

		expect(
			{
				before,
				after: stops(),
			},
		).toStrictEqual(
			{
				before: 0,
				after: 1,
			},
		);
	});

	it("keeps the F6 landing ring's data-cds=Toast on the viewport around every toast", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);

		const toasts = Array.from(notifications().querySelectorAll("[data-toast]"));
		expect(
			toasts.map((el) => (
			{
				own: el.getAttribute("data-cds"),
				viewport: el.closest("[data-cds]")?.getAttribute("data-cds"),
			})),
		).toStrictEqual([
			{
				own: null,
				viewport: "Toast",
			},
		]);
	});

	it("renders success toasts in the one polite Notifications region", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);

		expect(
			{
				live: notifications().getAttribute("aria-live"),
				texts: toastTexts(),
			},
		).toStrictEqual(
			{
				live: "polite",
				texts: ["Link copied to clipboard."],
			},
		);
	});

	it("renders error toasts in the same polite region, with no assertive region", () =>
	{
		renderWithToast(
			{
				message: "Couldn’t save the new name. Try again.",
				kind: "error",
			},
		);

		expect(
			{
				texts: toastTexts(),
				alert: screen.queryByRole("alert"),
				assertive: document.querySelector('[aria-live="assertive"]'),
			},
		).toStrictEqual(
			{
				texts: ["Couldn’t save the new name. Try again."],
				alert: null,
				assertive: null,
			},
		);
	});

	it("auto-dismisses after the default 6.5 seconds", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);

		act(() =>
		{
			vi.advanceTimersByTime(6499);
		});
		expect(toastTexts()).toEqual(["Link copied to clipboard."]);

		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(toastTexts()).toEqual([]);
	});

	it("keeps a toast with no duration up until its signal aborts, like upstream's timeout Infinity", () =>
	{
		const controller = new AbortController();
		renderWithToast(
			{
				message: "Rewinding…",
				kind: "success",
				durationMs: null,
				signal: controller.signal,
			},
		);

		act(() =>
		{
			vi.advanceTimersByTime(60_000);
		});
		const held = toastTexts();
		act(() =>
		{
			controller.abort();
		});

		expect(
			{
				held,
				after: toastTexts(),
			},
		).toStrictEqual(
			{
				held: ["Rewinding…"],
				after: [],
			},
		);
	});

	it("drops a toast whose signal already aborted", () =>
	{
		renderWithToast(
			{
				message: "Rewinding…",
				kind: "success",
				signal: AbortSignal.abort(),
			},
		);

		expect(toastTexts()).toStrictEqual([]);
	});

	it("honors a custom duration", () =>
	{
		renderWithToast(
			{
				message: "Archived 3 sessions",
				kind: "success",
				durationMs: 3000,
			},
		);

		act(() =>
		{
			vi.advanceTimersByTime(2999);
		});
		expect(toastTexts()).toEqual(["Archived 3 sessions"]);

		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(toastTexts()).toEqual([]);
	});

	it("pauses the timer while hovered and resumes with the remaining time", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);
		act(() =>
		{
			vi.advanceTimersByTime(3000);
		});

		const toastEl = notifications().querySelector("[data-toast]");
		if (!toastEl) throw new Error("toast not rendered");
		fireEvent.mouseEnter(toastEl);
		act(() =>
		{
			vi.advanceTimersByTime(10_000);
		});
		expect(toastTexts()).toEqual(["Link copied to clipboard."]);

		fireEvent.mouseLeave(toastEl);
		act(() =>
		{
			vi.advanceTimersByTime(3499);
		});
		expect(toastTexts()).toEqual(["Link copied to clipboard."]);
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(toastTexts()).toEqual([]);
	});

	it("pauses the timer while focus is inside the toast", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);

		const dismiss = dismissButton();
		fireEvent.focus(dismiss);
		act(() =>
		{
			vi.advanceTimersByTime(10_000);
		});
		expect(toastTexts()).toEqual(["Link copied to clipboard."]);

		fireEvent.blur(dismiss);
		act(() =>
		{
			vi.advanceTimersByTime(6500);
		});
		expect(toastTexts()).toEqual([]);
	});

	it("runs the action once and closes the toast", () =>
	{
		const onAction = vi.fn<() => void>();
		renderWithToast(
			{
				message: "Archived 1 session",
				kind: "success",
				action:
				{
					label: "Undo",
					onAction,
				},
			},
		);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Undo",
				},
			),
		);

		expect(onAction).toHaveBeenCalledTimes(1);
		expect(toastTexts()).toEqual([]);
		expect(
			screen.queryByRole(
				"button",
				{
					name: "Undo",
				},
			),
		).toBeNull();
	});

	it("closes the toast from the dismiss button without running the action", () =>
	{
		const onAction = vi.fn<() => void>();
		renderWithToast(
			{
				message: "Unpinned Fix login",
				kind: "success",
				action:
				{
					label: "Undo",
					onAction,
				},
			},
		);

		fireEvent.click(dismissButton());

		expect(onAction).not.toHaveBeenCalled();
		expect(toastTexts()).toEqual([]);
	});

	it("renders the action as upstream's cds sm secondary Button in a row under the title", () =>
	{
		render(<input />);
		renderWithToast(
			{
				message: "Couldn’t start compacting.",
				kind: "warning",
				action:
				{
					label: "Try again",
					shortcut: "cmd+z",
					onAction: vi.fn<() => void>(),
				},
			},
		);

		const button = screen.getByRole(
			"button",
			{
				name: "Try again",
			},
		);
		const row = button.parentElement;
		const title = notifications().querySelector("[data-toast-message]");
		const atRest = cdsButtonAnatomy(button);
		const shortcutAtRest = button.getAttribute("aria-keyshortcuts");
		act(() =>
		{
			screen.getByRole("textbox").focus();
		});
		expect(
			{
				button: atRest,
				size: button.dataset["size"],
				label: button.querySelector("[data-toast-action-label]")?.textContent,
				shortcut: shortcutAtRest,
				typing:
				{
					button: cdsButtonAnatomy(button),
					shortcut: button.getAttribute("aria-keyshortcuts"),
				},
				row: row?.className,
				rowFollowsTitle: title?.nextElementSibling === row,
				inTextColumn: title?.parentElement === row?.parentElement,
			},
		).toStrictEqual(
			{
				button: restingCdsButton("secondary", "Try againCtrl\u00a0Z"),
				size: "sm",
				label: "Try again",
				shortcut: "Control+z",
				// The shortcut goes away while focus is in an editable, where the key does not reach the toast.
				typing:
				{
					button: restingCdsButton("secondary", "Try again"),
					shortcut: null,
				},
				row: "mt-3 empty:hidden",
				rowFollowsTitle: true,
				inTextColumn: true,
			},
		);
	});

	it("runs the newest action when a repeat folds into the open toast", () =>
	{
		const a = vi.fn<() => void>();
		const b = vi.fn<() => void>();
		const fire = renderTriggers([
			{
				message: "Couldn’t start compacting.",
				kind: "warning",
				action:
				{
					label: "Try again",
					onAction: a,
				},
			},
			{
				message: "Couldn’t start compacting.",
				kind: "warning",
				action:
				{
					label: "Try again",
					onAction: b,
				},
			},
		]);
		fire(0);
		fire(1);
		expect(toastTexts()).toStrictEqual(["Couldn’t start compacting. (×2)"]);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Try again",
				},
			),
		);

		expect(
			{
				a: a.mock.calls.length,
				b: b.mock.calls.length,
				texts: toastTexts(),
			},
		).toStrictEqual(
			{
				a: 0,
				b: 1,
				texts: [],
			},
		);
	});

	it("lists distinct toasts newest first, as upstream's Base UI viewport", () =>
	{
		const fire = renderTriggers([
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
			{
				message: "Archived 1 session",
				kind: "success",
			},
		]);
		fire(0);
		fire(1);

		expect(toastTexts()).toEqual(["Archived 1 session", "Link copied to clipboard."]);
	});

	it.each([
		{
			name: "brings a repeat behind the front toast to the front",
			repeatAt: 5000,
			focusInside: false,
			atRepeat: ["A (×2)", "B"],
			closesAt: 15_000,
		},
		{
			name: "keeps the order while focus is inside the deck",
			repeatAt: 5000,
			focusInside: true,
			atRepeat: ["B", "A (×2)"],
			closesAt: 15_000,
		},
		{
			name: "keeps the order on a silent fold",
			repeatAt: 25_000,
			focusInside: false,
			atRepeat: ["B", "A"],
			closesAt: 30_000,
		},
		{
			name: "gives a toast moved after its fold window at least 6 more seconds",
			repeatAt: 31_000,
			focusInside: false,
			atRepeat: ["A (×2)", "B"],
			closesAt: 37_000,
		},
	])("$name", ({repeatAt, focusInside, atRepeat, closesAt}) =>
	{
		const fire = renderTriggers([
			{
				message: "A",
				kind: "error",
			},
			{
				message: "B",
				kind: "error",
			},
		]);
		const advance = (ms: number) =>
		{
			act(() =>
			{
				vi.advanceTimersByTime(ms);
			});
		};
		fire(0);
		fire(1);
		const hoverAt = Math.min(repeatAt, 5000);
		advance(hoverAt);
		fireEvent.mouseEnter(notifications());
		advance(repeatAt - hoverAt);
		const [front] = notifications().querySelectorAll<HTMLElement>("[data-toast]");
		if (!front) throw new Error("no toast");
		if (focusInside)
		{
			act(() =>
			{
				front.focus();
			});
		}
		fire(0);
		const order = toastTexts();
		act(() =>
		{
			front.blur();
		});
		fireEvent.mouseLeave(notifications());
		advance(closesAt - repeatAt - 1);
		const beforeClose = toastTexts().filter((text) => text.startsWith("A"));
		advance(1);
		expect(
			{
				order,
				beforeClose,
				atClose: toastTexts().filter((text) => text.startsWith("A")),
			},
		).toStrictEqual(
			{
				order: atRepeat,
				beforeClose: atRepeat.filter((text) => text.startsWith("A")),
				atClose: [],
			},
		);
	});

	it("plays each toast's entrance only once, so a repeat that reorders the deck does not replay it", () =>
	{
		const fire = renderTriggers([
			{
				message: "A",
				kind: "error",
			},
			{
				message: "B",
				kind: "error",
			},
		]);
		const entrances = () =>
			Array.from(notifications().querySelectorAll("[data-toast]")).map((el) => el.className.includes("toast-in"));
		fire(0);
		fire(1);
		const entering = entrances();
		for (const root of notifications().querySelectorAll("[data-toast]"))
		{
			// jsdom has no AnimationEvent, so React listens for the prefixed name instead of `animationend`.
			fireEvent(
				root,
				new Event(
					"webkitAnimationEnd",
					{
						bubbles: true,
					},
				),
			);
		}
		fire(0);
		expect(
			{
				entering,
				moved: entrances(),
			},
		).toStrictEqual(
			{
				entering: [true, true],
				moved: [false, false],
			},
		);
	});

	it("anchors the viewport bottom-right", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);

		expect(notifications().closest("[data-position]")?.getAttribute("data-position")).toBe("bottom-right");
	});

	it("renders an info icon before the message on a borderless card", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);

		const toastEl = notifications().querySelector("[data-toast]");
		if (!toastEl) throw new Error("toast not rendered");
		const icon = toastEl.querySelector("[data-toast-icon]");
		const message = toastEl.querySelector("[data-toast-message]");
		if (!icon || !message) throw new Error("toast icon or message missing");
		expect(
			{
				icon: icon.getAttribute("data-toast-icon"),
				iconBeforeMessage: Boolean(icon.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING),
				borderClasses: toastEl.className.split(/\s+/).filter((c) => /^border(-|$)/.test(c)),
			},
		).toEqual(
			{
				icon: "info",
				iconBeforeMessage: true,
				borderClasses: [],
			},
		);
	});

	it("renders error toasts as upstream addError's warning variant", () =>
	{
		renderWithToast(
			{
				message: "Couldn’t archive this session. Try again.",
				kind: "error",
			},
		);

		const el = notifications().querySelector("[data-toast]");
		expect(
			{
				kind: el?.getAttribute("data-kind"),
				type: el?.getAttribute("data-type"),
				icon: el?.querySelector("[data-toast-icon]")?.getAttribute("data-toast-icon"),
			},
		).toStrictEqual(
			{
				kind: "error",
				type: "warning",
				icon: "warning",
			},
		);
	});

	it("renders addDanger twins as the danger variant", () =>
	{
		renderWithToast(
			{
				message: "Failed to send response. You can try again.",
				kind: "danger",
			},
		);

		const el = notifications().querySelector("[data-toast]");
		expect(
			{
				kind: el?.getAttribute("data-kind"),
				type: el?.getAttribute("data-type"),
				icon: el?.querySelector("[data-toast-icon]")?.getAttribute("data-toast-icon"),
			},
		).toStrictEqual(
			{
				kind: "danger",
				type: "danger",
				icon: "danger",
			},
		);
	});

	it("marks success toasts neutral and warning toasts warning, as upstream's data-type", () =>
	{
		const fire = renderTriggers([
			{
				message: "Copied",
				kind: "success",
			},
			{
				message: "Careful",
				kind: "warning",
			},
		]);
		fire(0);
		fire(1);
		const typeOf = (message: string) =>
			screen.getByText(message).closest("[data-toast]")?.getAttribute("data-type");

		expect(
			{
				success: typeOf("Copied"),
				warning: typeOf("Careful"),
			},
		).toStrictEqual(
			{
				success: "neutral",
				warning: "warning",
			},
		);
	});

	it("folds an error and a warning with the same text, as upstream's toastType identity", () =>
	{
		const fire = renderTriggers([
			{
				message: "Careful",
				kind: "error",
			},
			{
				message: "Careful",
				kind: "warning",
			},
		]);
		fire(0);
		fire(1);

		expect(toastTexts()).toStrictEqual(["Careful (×2)"]);
	});

	it("keeps a danger and an error with the same text as two toasts", () =>
	{
		const fire = renderTriggers([
			{
				message: "Broke",
				kind: "danger",
			},
			{
				message: "Broke",
				kind: "error",
			},
		]);
		fire(0);
		fire(1);

		expect(toastTexts()).toStrictEqual(["Broke", "Broke"]);
	});

	it("throws when useToast is called outside a provider", () =>
	{
		vi.spyOn(console, "error").mockImplementation(() => {});
		expect(() =>
			render(
				<Trigger
					options={
					{
						message: "x",
						kind: "success",
					}}
				/>,
			),
		).toThrow("useToast must be used within a ToastProvider");
	});
});

function MultiTrigger({batches}: {batches: ToastOptions[]})
{
	const toast = useToast();
	return (
		<>
			{batches.map((options, index) => (
				<button
					key={index}
					type="button"
					onClick={() =>
					{
						toast(options);
					}}
				>
					{`fire ${index}`}
				</button>
			))}
		</>
	);
}

function renderTriggers(batches: ToastOptions[])
{
	render(
		<ToastProvider>
			<MultiTrigger batches={batches} />
		</ToastProvider>,
	);
	return (index: number) =>
	{
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: `fire ${index}`,
				},
			),
		);
	};
}

function deck()
{
	return [...document.querySelectorAll<HTMLElement>("[data-toast]")]
		.map((element) => (
		{
			message: element.querySelector("[data-toast-message]")?.textContent,
			transform: element.style.transform,
			behind: element.hasAttribute("data-behind"),
			limited: element.hasAttribute("data-limited"),
			inert: element.hasAttribute("inert"),
			fadesWhenLimited: element.classList.contains("data-[limited]:opacity-0"),
		}))
		.toSorted((a, b) => Number(a.behind) - Number(b.behind));
}

describe("ToastProvider deck", () =>
{
	it("stacks toasts as upstream's deck, each older one 14px up and 4% smaller, and limits it to the newest three", () =>
	{
		const fire = renderTriggers(
			["A", "B", "C", "D"].map((message) => (
			{
				message,
				kind: "success",
			})),
		);
		const advance = (ms: number) =>
		{
			act(() =>
			{
				vi.advanceTimersByTime(ms);
			});
		};
		const cards = () =>
			deck().map(({message, limited, inert}) => (
			{
				message,
				limited,
				inert,
			}));
		const shown = (message: string) => (
		{
			message,
			limited: false,
			inert: false,
		});
		const hidden = (message: string) => (
		{
			message,
			limited: true,
			inert: true,
		});
		fire(0);
		advance(1000);
		fire(1);
		advance(1000);
		fire(2);
		fire(3);

		expect(deck()).toStrictEqual([
			{
				message: "D",
				transform: "translateY(0px) scale(1)",
				behind: false,
				limited: false,
				inert: false,
				fadesWhenLimited: true,
			},
			{
				message: "C",
				transform: "translateY(-14px) scale(0.96)",
				behind: true,
				limited: false,
				inert: false,
				fadesWhenLimited: true,
			},
			{
				message: "B",
				transform: "translateY(-28px) scale(0.92)",
				behind: true,
				limited: false,
				inert: false,
				fadesWhenLimited: true,
			},
			{
				message: "A",
				transform: "translateY(-42px) scale(0.88)",
				behind: true,
				limited: true,
				inert: true,
				fadesWhenLimited: true,
			},
		]);

		fireEvent.click(dismissButton());
		const dismissed = cards();
		fire(3);
		fire(0);
		const repeated = cards();
		advance(5499);
		const beforeTimeout = cards();
		advance(1);
		expect(
			{
				dismissed,
				repeated,
				beforeTimeout,
				atTimeout: cards(),
			},
		).toStrictEqual(
			{
				dismissed: [shown("C"), shown("B"), shown("A")],
				repeated: [shown("A (×2)"), shown("D"), shown("C"), hidden("B")],
				beforeTimeout: [shown("A (×2)"), shown("D"), shown("C"), hidden("B")],
				atTimeout: [shown("A (×2)"), shown("D"), shown("C")],
			},
		);
	});

	it("gives error and warning toasts upstream's warning icon on an untinted fizzy card", () =>
	{
		const fire = renderTriggers([
			{
				message: "Broke",
				kind: "error",
			},
			{
				message: "Careful",
				kind: "warning",
			},
		]);
		fire(0);
		fire(1);
		const variant = (message: string) =>
		{
			const toast = screen.getByText(message).closest<HTMLElement>("[data-toast]");
			return {
				kind: toast?.getAttribute("data-kind"),
				icon: toast?.querySelector("[data-toast-icon]")?.getAttribute("data-toast-icon"),
				tinted: toast?.className.includes("color-mix") ?? false,
			};
		};
		expect([variant("Broke"), variant("Careful")]).toStrictEqual([
			{
				kind: "error",
				icon: "warning",
				tinted: false,
			},
			{
				kind: "warning",
				icon: "warning",
				tinted: false,
			},
		]);
	});

	it("keeps error and warning toasts for 10 seconds", () =>
	{
		renderWithToast(
			{
				message: "Couldn’t save.",
				kind: "error",
			},
		);
		act(() =>
		{
			vi.advanceTimersByTime(9999);
		});
		expect(toastTexts()).toEqual(["Couldn’t save."]);
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(toastTexts()).toEqual([]);
	});

	it("keeps a toast with an action until it is used or dismissed", () =>
	{
		renderWithToast(
			{
				message: "Archived 1 session",
				kind: "success",
				action:
				{
					label: "Undo",
					onAction: () =>
					{
					},
				},
			},
		);
		act(() =>
		{
			vi.advanceTimersByTime(60_000);
		});
		expect(toastTexts()).toEqual(["Archived 1 session"]);
	});

	it("folds a repeat into the open toast as (×2), restarting its timer", () =>
	{
		const fire = renderTriggers([
			{
				message: "Link copied",
				kind: "success",
			},
		]);
		fire(0);
		act(() =>
		{
			vi.advanceTimersByTime(3500);
		});
		fire(0);

		expect(toastTexts()).toEqual(["Link copied (×2)"]);
		act(() =>
		{
			vi.advanceTimersByTime(6499);
		});
		expect(toastTexts()).toEqual(["Link copied (×2)"]);
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(toastTexts()).toEqual([]);
	});

	it.each([
		{
			name: "caps the timer at 30s from the first toast",
			repeatAt: 20_000,
			text: "Couldn’t load (×2)",
			closesAt: 30_000,
		},
		{
			name: "folds silently in the window's last 6s, leaving the timer alone",
			repeatAt: 25_000,
			text: "Couldn’t load",
			closesAt: 26_000,
		},
		{
			name: "restarts the full timer once the window is over",
			repeatAt: 31_000,
			text: "Couldn’t load (×2)",
			closesAt: 41_000,
		},
	])("folds a repeat at $repeatAt ms: $name", ({repeatAt, text, closesAt}) =>
	{
		const fire = renderTriggers([
			{
				message: "Couldn’t load",
				kind: "error",
			},
		]);
		const advance = (ms: number) =>
		{
			act(() =>
			{
				vi.advanceTimersByTime(ms);
			});
		};
		fire(0);
		advance(9000);
		fireEvent.mouseEnter(notifications());
		advance(repeatAt - 9000);
		fire(0);
		fireEvent.mouseLeave(notifications());

		const atRepeat = toastTexts();
		advance(closesAt - repeatAt - 1);
		const beforeClose = toastTexts();
		advance(1);
		expect(
			{
				atRepeat,
				beforeClose,
				atClose: toastTexts(),
			},
		).toStrictEqual(
			{
				atRepeat: [text],
				beforeClose: [text],
				atClose: [],
			},
		);
	});

	const ALERT: ToastOptions =
	{
		message: "Couldn’t load",
		kind: "error",
	};
	const pressDismiss = () =>
	{
		fireEvent.click(dismissButton());
	};
	const pressEscape = () =>
	{
		const toast = notifications().querySelector<HTMLElement>("[data-toast]");
		if (!toast) throw new Error("no toast");
		act(() =>
		{
			toast.focus();
		});
		fireEvent.keyDown(
			toast,
			{
				key: "Escape",
			},
		);
	};

	it.each<
	{
		name: string;
		first?: Partial<ToastOptions>;
		/** When the repeat fires; past 9 s the deck is hovered until then. Null fires no repeat. */
		repeatAt: number | null;
		/** Closes the toast by hand; a number waits that long for its timer instead. */
		close: number | (() => void);
		next?: Partial<ToastOptions>;
		muted: boolean;
	}>([
		{
			name: "mutes after Dismiss",
			repeatAt: 0,
			close: pressDismiss,
			muted: true,
		},
		{
			name: "mutes after Escape",
			repeatAt: 0,
			close: pressEscape,
			muted: true,
		},
		{
			name: "mutes a warning with the error's text, which shares its identity",
			repeatAt: 0,
			close: pressDismiss,
			next:
			{
				kind: "warning",
			},
			muted: true,
		},
		{
			name: "mutes after a capped toast times out",
			repeatAt: 22_000,
			close: 8000,
			muted: true,
		},
		{
			name: "mutes after a silently folded toast times out",
			repeatAt: 25_000,
			close: 1000,
			muted: true,
		},
		{
			name: "shows after an uncapped toast times out",
			repeatAt: 3500,
			close: 10_000,
			muted: false,
		},
		{
			name: "shows after a toast that never folded is dismissed",
			repeatAt: null,
			close: pressDismiss,
			muted: false,
		},
		{
			name: "shows after the action closes the toast",
			first:
			{
				durationMs: 10_000,
				action:
				{
					label: "Reload",
					onAction: () =>
					{
					},
				},
			},
			repeatAt: 0,
			close: () =>
			{
				fireEvent.click(within(notifications()).getByText("Reload"));
			},
			muted: false,
		},
		{
			name: "never mutes a success toast",
			first:
			{
				kind: "success",
			},
			repeatAt: 0,
			close: pressDismiss,
			next:
			{
				kind: "success",
			},
			muted: false,
		},
		{
			name: "never mutes after a toast with no duration",
			first:
			{
				durationMs: null,
			},
			repeatAt: 0,
			close: pressDismiss,
			muted: false,
		},
		{
			name: "never mutes a keyed toast",
			repeatAt: 0,
			close: pressDismiss,
			next:
			{
				uniqueKey: "fake-key",
			},
			muted: false,
		},
		{
			name: "never mutes a toast with no duration",
			repeatAt: 0,
			close: pressDismiss,
			next:
			{
				durationMs: null,
			},
			muted: false,
		},
		{
			name: "never mutes after a toast with an action, even with a duration",
			first:
			{
				durationMs: 10_000,
				action:
				{
					label: "Reload",
					onAction: () =>
					{
					},
				},
			},
			repeatAt: 0,
			close: pressDismiss,
			muted: false,
		},
		{
			name: "never mutes a toast with an action, even with a duration",
			repeatAt: 0,
			close: pressDismiss,
			next:
			{
				durationMs: 10_000,
				action:
				{
					label: "Reload",
					onAction: () =>
					{
					},
				},
			},
			muted: false,
		},
		{
			name: "never mutes a toast that answers a press",
			repeatAt: 0,
			close: pressDismiss,
			next:
			{
				answersPress: true,
			},
			muted: false,
		},
	])("quiets a repeated alert for 30s once closed: $name", ({first, repeatAt, close, next, muted}) =>
	{
		const fire = renderTriggers([
			{
				...ALERT,
				...first,
			},
			{
				...ALERT,
				...next,
			},
			ALERT,
		]);
		const advance = (ms: number) =>
		{
			act(() =>
			{
				vi.advanceTimersByTime(ms);
			});
		};
		fire(0);
		if (repeatAt !== null)
		{
			const hoverAt = Math.min(repeatAt, 9000);
			advance(hoverAt);
			fireEvent.mouseEnter(notifications());
			advance(repeatAt - hoverAt);
			fire(0);
			fireEvent.mouseLeave(notifications());
		}
		if (typeof close === "number") advance(close);
		else close();

		const atClose = toastTexts();
		advance(1000);
		fire(1);
		const secondLater = toastTexts();
		if (secondLater.length > 0) pressDismiss();
		advance(28_999);
		if (muted) fire(1);
		const beforeEnd = toastTexts();
		advance(1);
		fire(2);
		expect(
			{
				atClose,
				secondLater,
				beforeEnd,
				atEnd: toastTexts(),
			},
		).toStrictEqual(
			{
				atClose: [],
				secondLater: muted ? [] : ["Couldn’t load"],
				beforeEnd: [],
				atEnd: ["Couldn’t load"],
			},
		);
	});

	it("does not quiet a repeated alert whose signal closed it", () =>
	{
		const controller = new AbortController();
		const fire = renderTriggers([
			{
				...ALERT,
				signal: controller.signal,
			},
			ALERT,
		]);
		fire(0);
		fire(0);
		act(() =>
		{
			controller.abort();
		});
		const atClose = toastTexts();
		fire(1);
		expect([atClose, toastTexts()]).toStrictEqual([[], ["Couldn’t load"]]);
	});
});

const NO_FIZZY_PARTS: readonly FizzyLakePart[] = [];

function renderKinds(kinds: readonly ToastKind[], fizzyColor = true)
{
	const batches = kinds.map((kind) => (
	{
		message: `toast ${kind}`,
		kind,
	}));
	render(
		<FizzyLakeContext.Provider value={fizzyColor ? FIZZY_LAKE_PARTS : NO_FIZZY_PARTS}>
			<ToastProvider>
				<MultiTrigger batches={batches} />
			</ToastProvider>
		</FizzyLakeContext.Provider>,
	);
	for (const [index] of batches.entries())
	{
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: `fire ${index}`,
				},
			),
		);
	}
	return (kind: ToastKind) =>
	{
		const toast = within(notifications()).getByText(`toast ${kind}`).closest<HTMLElement>("[data-toast]");
		if (!toast) throw new Error(`no ${kind} toast`);
		const icon = toast.querySelector<SVGElement>("[data-toast-icon]");
		if (!icon) throw new Error(`no ${kind} icon`);
		return {
			toast,
			icon,
			classes: toast.className.split(/\s+/),
		};
	};
}

const ALL_KINDS: readonly ToastKind[] = ["success", "warning", "error", "danger"];

describe("ToastProvider variants", () =>
{
	it("draws every fizzy-color card untinted with shadow-panel-md and primary ink, as upstream's stacks: classes", () =>
	{
		const of = renderKinds(ALL_KINDS);
		const card = (kind: ToastKind) =>
		{
			const {classes} = of(kind);
			return {
				surface: classes.includes("bg-surface-popover"),
				ink: classes.includes("text-primary"),
				shadow: classes.includes("shadow-panel-md"),
				leftovers: classes.filter((c) =>
					/color-mix|shadow-\[|text-(warning|danger)-000|shadow-panel-sm/.test(c),
				),
			};
		};
		const expected =
		{
			surface: true,
			ink: true,
			shadow: true,
			leftovers: [],
		};

		expect(Object.fromEntries(ALL_KINDS.map((kind) => [kind, card(kind)]))).toStrictEqual(
			{
				success: expected,
				warning: expected,
				error: expected,
				danger: expected,
			},
		);
	});

	it("puts the hue only on the icon wrapper: text-fill-warning, text-fill-danger, text-secondary", () =>
	{
		const of = renderKinds(ALL_KINDS);
		const ink = (kind: ToastKind) =>
			(of(kind).icon.parentElement?.getAttribute("class") ?? "")
				.split(/\s+/)
				.filter((c) => c.startsWith("text-"));

		expect(Object.fromEntries(ALL_KINDS.map((kind) => [kind, ink(kind)]))).toStrictEqual(
			{
				success: ["text-secondary"],
				warning: ["text-fill-warning"],
				error: ["text-fill-warning"],
				danger: ["text-fill-danger"],
			},
		);
	});

	it("keeps the pre-fizzy warning and danger tints when color is off", () =>
	{
		const of = renderKinds(["error", "danger"], false);
		const tint = (kind: ToastKind) =>
		{
			const {classes} = of(kind);
			return {
				tint: classes.some((c) => c.includes("color-mix(in_srgb,var(--color-warning-100)_10%")),
				dangerTint: classes.some((c) => c.includes("color-mix(in_srgb,var(--color-danger-100)_10%")),
				ink: classes.filter((c) => /^text-(warning|danger)-000$/.test(c)),
				shadow: classes.filter((c) => c.includes("shadow-panel")),
			};
		};

		expect(
			{
				error: tint("error"),
				danger: tint("danger"),
			},
		).toStrictEqual(
			{
				error:
				{
					tint: true,
					dangerTint: false,
					ink: ["text-warning-000"],
					shadow: [
						"shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-warning-100)_35%,transparent),var(--shadow-panel-md)]",
					],
				},
				danger:
				{
					tint: false,
					dangerTint: true,
					ink: ["text-danger-000"],
					shadow: [
						"shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-danger-100)_35%,transparent),var(--shadow-panel-md)]",
					],
				},
			},
		);
	});

	it("swaps in upstream's filled WarningFilled / WarningCircleFilled glyphs at 20px under fizzy color", () =>
	{
		const of = renderKinds(ALL_KINDS);
		const glyph = (kind: ToastKind) =>
		{
			const {icon} = of(kind);
			const path = icon.querySelector("path");
			return {
				icon: icon.getAttribute("data-toast-icon"),
				filled: icon.hasAttribute("data-filled"),
				width: icon.getAttribute("width"),
				height: icon.getAttribute("height"),
				...(icon.hasAttribute("data-filled")
					?
						{
							fill: path?.getAttribute("fill"),
							stroke: path?.getAttribute("stroke") ?? null,
						}
					: {}),
			};
		};

		expect(Object.fromEntries(ALL_KINDS.map((kind) => [kind, glyph(kind)]))).toStrictEqual(
			{
				success:
				{
					icon: "info",
					filled: false,
					width: "20",
					height: "20",
				},
				warning:
				{
					icon: "warning",
					filled: true,
					width: "20",
					height: "20",
					fill: "currentColor",
					stroke: null,
				},
				error:
				{
					icon: "warning",
					filled: true,
					width: "20",
					height: "20",
					fill: "currentColor",
					stroke: null,
				},
				danger:
				{
					icon: "danger",
					filled: true,
					width: "20",
					height: "20",
					fill: "currentColor",
					stroke: null,
				},
			},
		);
	});

	it("keeps the outline Warning / WarningCircle glyphs when color is off", () =>
	{
		const of = renderKinds(["warning", "danger"], false);
		const glyph = (kind: ToastKind) =>
		{
			const {icon} = of(kind);
			return {
				icon: icon.getAttribute("data-toast-icon"),
				filled: icon.hasAttribute("data-filled"),
				width: icon.getAttribute("width"),
			};
		};

		expect(
			{
				warning: glyph("warning"),
				danger: glyph("danger"),
			},
		).toStrictEqual(
			{
				warning:
				{
					icon: "warning",
					filled: false,
					width: "20",
				},
				danger:
				{
					icon: "danger",
					filled: false,
					width: "20",
				},
			},
		);
	});
});

function viewport(): HTMLElement
{
	const element = document.querySelector<HTMLElement>('[data-cds="Toast"]');
	if (!element) throw new Error("no toast viewport");
	return element;
}

function rootOf(message: string): HTMLElement
{
	const root = within(notifications()).getByText(message).closest<HTMLElement>("[data-toast]");
	if (!root) throw new Error(`no toast ${message}`);
	return root;
}

const LOST_CONNECTION: PinnedNotice =
{
	id: "x",
	message: "Lost connection to the local server.",
	variant: "warning",
	dismissible: true,
};

/** One notice source: a button per notice it can set, and one that clears it. */
function NoticeSource({name, notices}: {name: string; notices: PinnedNotice[]})
{
	const setPinned = usePinnedNotice();
	return (
		<>
			{notices.map((notice, index) => (
				<button
					key={index}
					type="button"
					onClick={() =>
					{
						setPinned(notice);
					}}
				>
					{`${name} pin ${index}`}
				</button>
			))}
			<button
				type="button"
				onClick={() =>
				{
					setPinned(null);
				}}
			>
				{`${name} clear`}
			</button>
		</>
	);
}

function press(name: string)
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name,
			},
		),
	);
}

function pinnedCard(): HTMLElement | null
{
	return viewport().querySelector<HTMLElement>("[data-pinned]");
}

function pinnedSlot()
{
	const slot = viewport().querySelector('[role="status"]');
	const card = pinnedCard();
	const title = document.getElementById(card?.getAttribute("aria-labelledby") ?? "");
	return {
		className: slot?.className,
		cards: slot?.childElementCount,
		role: card?.getAttribute("role"),
		tabIndex: card?.getAttribute("tabindex"),
		title: title?.textContent,
		titleClass: title?.className,
		icon: card?.querySelector("[data-toast-icon]")?.getAttribute("data-toast-icon"),
		buttons: [...(card?.querySelectorAll("button") ?? [])].map(
			(button) => button.getAttribute("aria-label") ?? button.textContent,
		),
	};
}

const EMPTY_SLOT =
{
	className: "sr-only",
	cards: 0,
	role: undefined,
	tabIndex: undefined,
	title: undefined,
	titleClass: undefined,
	icon: undefined,
	buttons: [],
};

const LOST_CONNECTION_SLOT =
{
	className: "w-full",
	cards: 1,
	role: "group",
	tabIndex: "-1",
	title: "Lost connection to the local server.",
	titleClass: "font-medium",
	icon: "warning",
	buttons: ["Dismiss"],
};

const DISMISSED_KEY = "ccp-client-health-dismissed";

describe("ToastProvider region (upstream cds Toast viewport)", () =>
{
	afterEach(() =>
	{
		vi.restoreAllMocks();
		localStorage.removeItem(DISMISSED_KEY);
	});

	it("mounts the viewport with an empty sr-only pinned status slot and the Notifications region", () =>
	{
		render(<ToastProvider>{null}</ToastProvider>);
		const [status, region] = [...viewport().children] as HTMLElement[];

		expect(
			{
				children: [...viewport().children].map((child) => (
				{
					role: child.getAttribute("role"),
					live: child.getAttribute("aria-live"),
					label: child.getAttribute("aria-label"),
				})),
				region:
				{
					tabIndex: region?.getAttribute("tabindex"),
					atomic: region?.getAttribute("aria-atomic"),
					relevant: region?.getAttribute("aria-relevant"),
				},
				status:
				{
					className: status?.className,
					children: status?.childElementCount,
				},
			},
		).toStrictEqual(
			{
				children: [
					{
						role: "status",
						live: "polite",
						label: null,
					},
					{
						role: "region",
						live: "polite",
						label: "Notifications",
					},
				],
				region:
				{
					tabIndex: "-1",
					atomic: "false",
					relevant: "additions text",
				},
				status:
				{
					className: "sr-only",
					children: 0,
				},
			},
		);
	});

	it.each([
		{
			how: "Escape",
			dismiss: () =>
			{
				fireEvent.keyDown(
					document.activeElement ?? document.body,
					{
						key: "Escape",
					},
				);
			},
		},
		{
			how: "Dismiss",
			dismiss: () =>
			{
				press("Dismiss");
			},
		},
	])("pins a notice card in the slot until $how, which remembers its id", ({dismiss}) =>
	{
		const tree = (
			<ToastProvider>
				<NoticeSource name="health" notices={[LOST_CONNECTION]} />
			</ToastProvider>
		);
		const {unmount} = render(tree);
		const opener = screen.getByRole(
			"button",
			{
				name: "health pin 0",
			},
		);
		press("health pin 0");
		const pinned = pinnedSlot();
		act(() =>
		{
			opener.focus();
			pinnedCard()?.focus();
		});
		dismiss();
		const dismissed = pinnedSlot();
		const refocused = document.activeElement === opener;
		const stored = localStorage.getItem(DISMISSED_KEY);
		press("health pin 0");
		const again = pinnedSlot();
		unmount();
		render(tree);
		press("health pin 0");

		expect(
			{
				pinned,
				dismissed,
				refocused,
				stored,
				again,
				nextLoad: pinnedSlot(),
			},
		).toStrictEqual(
			{
				pinned: LOST_CONNECTION_SLOT,
				dismissed: EMPTY_SLOT,
				refocused: true,
				stored: '["x"]',
				again: EMPTY_SLOT,
				nextLoad: EMPTY_SLOT,
			},
		);
	});

	it("pins and dismisses a notice while localStorage throws", () =>
	{
		const blocked = () =>
		{
			throw new Error("storage blocked");
		};
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
		render(
			<ToastProvider>
				<NoticeSource name="health" notices={[LOST_CONNECTION]} />
			</ToastProvider>,
		);
		press("health pin 0");
		const pinned = pinnedSlot();
		press("Dismiss");

		expect(
			{
				pinned,
				dismissed: pinnedSlot(),
			},
		).toStrictEqual(
			{
				pinned: LOST_CONNECTION_SLOT,
				dismissed: EMPTY_SLOT,
			},
		);
	});

	it("keeps a notice that is not dismissible through Escape, with its action and no X, until its source clears it", () =>
	{
		const onAction = vi.fn<() => void>();
		render(
			<ToastProvider>
				<NoticeSource
					name="health"
					notices={[
						{
							...LOST_CONNECTION,
							description: "Live updates are paused.",
							dismissible: false,
							action:
							{
								label: "Reload",
								onAction,
							},
						},
					]}
				/>
			</ToastProvider>,
		);
		press("health pin 0");
		const card = pinnedCard();
		act(() =>
		{
			card?.focus();
		});
		fireEvent.keyDown(
			card ?? document.body,
			{
				key: "Escape",
			},
		);
		const reload = screen.getByRole(
			"button",
			{
				name: "Reload",
			},
		);
		const action =
		{
			button: cdsButtonAnatomy(reload),
			size: reload.dataset["size"],
		};
		press("Reload");
		const pinned = pinnedSlot();
		const description = card?.querySelector(".text-secondary")?.textContent;
		press("health clear");

		expect(
			{
				pinned,
				action,
				description,
				actions: onAction.mock.calls,
				stored: localStorage.getItem(DISMISSED_KEY),
				cleared: pinnedSlot(),
			},
		).toStrictEqual(
			{
				pinned:
				{
					...LOST_CONNECTION_SLOT,
					buttons: ["Reload"],
				},
				action:
				{
					button: restingCdsButton("secondary", "Reload"),
					size: "sm",
				},
				description: "Live updates are paused.",
				actions: [[]],
				stored: null,
				cleared: EMPTY_SLOT,
			},
		);
	});

	it("shows the highest variant of two sources' notices, and the other once that one clears", () =>
	{
		const notice = (variant: PinnedNotice["variant"]): PinnedNotice => (
		{
			id: variant,
			message: variant,
			variant,
			dismissible: false,
		});
		render(
			<ToastProvider>
				<NoticeSource name="first" notices={[notice("warning"), notice("danger")]} />
				<NoticeSource name="second" notices={[notice("neutral"), notice("warning")]} />
			</ToastProvider>,
		);
		const shown = ["first pin 0", "second pin 0", "second pin 1", "first pin 1", "first clear", "second clear"].map(
			(name) =>
			{
				press(name);
				return pinnedCard()?.textContent;
			},
		);

		expect(shown).toStrictEqual(["warning", "warning", "warning", "danger", "warning", undefined]);
	});

	it("puts every kind in the region newest first, with no alert or assertive region", () =>
	{
		const fire = renderTriggers([
			{
				message: "success msg",
				kind: "success",
			},
			{
				message: "warning msg",
				kind: "warning",
			},
			{
				message: "error msg",
				kind: "error",
			},
		]);
		fire(0);
		fire(1);
		fire(2);

		expect(
			{
				texts: toastTexts(),
				alert: screen.queryByRole("alert"),
				assertive: document.querySelector('[aria-live="assertive"]'),
			},
		).toStrictEqual(
			{
				texts: ["error msg", "warning msg", "success msg"],
				alert: null,
				assertive: null,
			},
		);
	});

	it("copies upstream's viewport and region classes", () =>
	{
		render(<ToastProvider>{null}</ToastProvider>);
		const classes = viewport().className.split(/\s+/);
		const expected = [
			"pointer-events-none",
			"fixed",
			"right-4",
			"bottom-4",
			"flex",
			"w-[360px]",
			"max-w-[calc(100vw-2rem)]",
			"flex-col-reverse",
			"gap-md",
			"[&:where(:root[dir=rtl]_:dir(rtl))]:right-auto",
			"[&:where(:root[dir=rtl]_:dir(rtl))]:left-4",
		];

		expect(
			{
				missing: expected.filter((c) => !classes.includes(c)),
				region: notifications().className,
			},
		).toStrictEqual(
			{
				missing: [],
				region: "pointer-events-auto relative outline-none focus-visible:outline-hidden",
			},
		);
	});

	it("is the notifications F6 stop only while a toast or a pinned notice is up, the notice first", () =>
	{
		function Shortcuts()
		{
			useFocusRegionShortcuts();
			return null;
		}
		render(
			<ToastProvider>
				<Shortcuts />
				<Trigger
					options={
					{
						message: "Link copied to clipboard.",
						kind: "success",
					}}
				/>
				<NoticeSource name="health" notices={[LOST_CONNECTION]} />
			</ToastProvider>,
		);
		const stop = () =>
			[...document.querySelectorAll('[data-focus-region="notifications"]')].map((el) => el.getAttribute("role"));
		const f6 = () =>
		{
			fireEvent.keyDown(
				document.activeElement ?? document.body,
				{
					key: "F6",
					code: "F6",
				},
			);
			return document.activeElement?.getAttribute("role");
		};
		const before = stop();
		press("fire");
		const toastOnly = stop();
		press("health pin 0");

		expect(
			{
				before,
				toastOnly,
				both: stop(),
				landings: [f6(), f6()],
			},
		).toStrictEqual(
			{
				before: [],
				toastOnly: ["region"],
				both: ["group", "region"],
				landings: ["group", "region"],
			},
		);
	});
});

describe("ToastProvider toast roots (Base UI Toast.Root)", () =>
{
	it("makes a toast a labelled, described non-modal dialog", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
				description: "Paste it anywhere.",
			},
		);
		const root = screen.getByRole(
			"dialog",
			{
				name: "Link copied to clipboard.",
			},
		);
		const describedBy = root.getAttribute("aria-describedby") ?? "";

		expect(
			{
				tabIndex: root.getAttribute("tabindex"),
				modal: root.getAttribute("aria-modal"),
				type: root.getAttribute("data-type"),
				description: document.getElementById(describedBy)?.textContent,
				descriptionTag: document.getElementById(describedBy)?.tagName,
			},
		).toStrictEqual(
			{
				tabIndex: "0",
				modal: "false",
				type: "neutral",
				description: "Paste it anywhere.",
				descriptionTag: "P",
			},
		);
	});

	it("omits aria-describedby without a description", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);

		expect(
			screen
				.getByRole(
					"dialog",
					{
						name: "Link copied to clipboard.",
					},
				)
				.hasAttribute("aria-describedby"),
		).toBe(false);
	});

	it("makes warning and error toasts dialogs of the warning type", () =>
	{
		const fire = renderTriggers([
			{
				message: "Careful",
				kind: "warning",
			},
			{
				message: "Broke",
				kind: "error",
			},
		]);
		fire(0);
		fire(1);

		expect(
			screen.getAllByRole("dialog").map((root) => (
			{
				name: root.querySelector("[data-toast-message]")?.textContent,
				type: root.getAttribute("data-type"),
			})),
		).toStrictEqual([
			{
				name: "Broke",
				type: "warning",
			},
			{
				name: "Careful",
				type: "warning",
			},
		]);
	});

	it("hides a danger alertdialog and announces it through a visually hidden role=alert until the region is focused", () =>
	{
		renderWithToast(
			{
				message: "Failed to send.",
				kind: "danger",
				description: "Try again.",
			},
		);
		const root = rootOf("Failed to send.");
		const announcer = () =>
		{
			const alert = document.querySelector<HTMLElement>('[role="alert"]');
			if (alert === null) return null;
			const box = alert.parentElement;
			return {
				atomic: alert.getAttribute("aria-atomic"),
				texts: [...alert.children].map((child) => child.textContent),
				afterRegion: box?.previousElementSibling === notifications(),
				hidden:
				{
					position: box?.style.position,
					clipPath: box?.style.clipPath,
					width: box?.style.width,
					height: box?.style.height,
					margin: box?.style.margin,
					overflow: box?.style.overflow,
					whiteSpace: box?.style.whiteSpace,
				},
			};
		};
		const before =
		{
			role: root.getAttribute("role"),
			hidden: root.getAttribute("aria-hidden"),
			announcer: announcer(),
		};
		act(() =>
		{
			notifications().focus();
		});

		expect(
			{
				before,
				after:
				{
					role: root.getAttribute("role"),
					hidden: root.getAttribute("aria-hidden"),
					announcer: announcer(),
				},
			},
		).toStrictEqual(
			{
				before:
				{
					role: "alertdialog",
					hidden: "true",
					announcer:
					{
						atomic: "true",
						texts: ["Failed to send.", "Try again."],
						afterRegion: true,
						hidden:
						{
							position: "fixed",
							clipPath: "inset(50%)",
							width: "1px",
							height: "1px",
							margin: "-1px",
							overflow: "hidden",
							whiteSpace: "nowrap",
						},
					},
				},
				after:
				{
					role: "alertdialog",
					hidden: null,
					announcer: null,
				},
			},
		);
	});
});

describe("ToastProvider title and description", () =>
{
	it("titles a toast with h2.font-medium[aria-atomic] around a message span", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);
		const title = notifications().querySelector("[data-toast-message]");

		expect(
			{
				tag: title?.tagName,
				className: title?.className,
				atomic: title?.getAttribute("aria-atomic"),
				first:
				{
					tag: title?.firstElementChild?.tagName,
					text: title?.firstElementChild?.textContent,
				},
				wrapper: title?.parentElement?.className,
			},
		).toStrictEqual(
			{
				tag: "H2",
				className: "font-medium",
				atomic: "true",
				first:
				{
					tag: "SPAN",
					text: "Link copied to clipboard.",
				},
				wrapper: "min-w-0 flex-1 text-pretty break-words",
			},
		);
	});

	it("puts the fold count in a data-cds-toast-count span, aria-live off past two", () =>
	{
		const fire = renderTriggers([
			{
				message: "Careful",
				kind: "warning",
			},
		]);
		const count = () =>
		{
			const span = notifications().querySelector("[data-cds-toast-count]");
			return {
				title: notifications().querySelector("[data-toast-message]")?.textContent,
				count: span?.textContent,
				live: span?.getAttribute("aria-live") ?? null,
			};
		};
		fire(0);
		fire(0);
		const twice = count();
		fire(0);

		expect(
			{
				twice,
				thrice: count(),
			},
		).toStrictEqual(
			{
				twice:
				{
					title: "Careful (×2)",
					count: " (×2)",
					live: null,
				},
				thrice:
				{
					title: "Careful (×3)",
					count: " (×3)",
					live: "off",
				},
			},
		);
	});

	it("renders the description as p.text-secondary with an id and no top margin", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
				description: "Paste it anywhere.",
			},
		);
		const description = screen.getByText("Paste it anywhere.");

		expect(
			{
				tag: description.tagName,
				className: description.className,
				hasId: description.id !== "",
			},
		).toStrictEqual(
			{
				tag: "P",
				className: "text-secondary",
				hasId: true,
			},
		);
	});
});

/** Tabbable elements in document order: what Tab walks through. */
function tabOrder(): string[]
{
	return [...notifications().querySelectorAll<HTMLElement>('[tabindex="0"], button')].map((el) =>
		el.tagName === "BUTTON"
			? `dismiss ${el.closest("[data-toast]")?.querySelector("[data-toast-message]")?.textContent}`
			: `root ${el.querySelector("[data-toast-message]")?.textContent}`,
	);
}

function renderDeckWithOutsideButton()
{
	const fire = renderTriggers([
		{
			message: "First",
			kind: "success",
		},
		{
			message: "Second",
			kind: "success",
		},
		{
			message: "Third",
			kind: "success",
		},
		{
			message: "Oldest",
			kind: "success",
		},
	]);
	const outside = screen.getByRole(
		"button",
		{
			name: "fire 0",
		},
	);
	fire(3);
	fire(0);
	fire(1);
	fire(2);
	act(() =>
	{
		outside.focus();
	});
	return outside;
}

function focusedLabel(): string
{
	const active = document.activeElement;
	if (!(active instanceof HTMLElement)) return "none";
	if (active.hasAttribute("data-toast")) return `root ${active.querySelector("[data-toast-message]")?.textContent}`;
	return active.textContent;
}

describe("ToastProvider keyboard (Base UI Toast)", () =>
{
	it("tabs from the region to the newest root, its Dismiss, then the next older root", () =>
	{
		renderDeckWithOutsideButton();

		expect(tabOrder().slice(0, 3)).toStrictEqual(["root Third", "dismiss Third", "root Second"]);
	});

	it("closes the focused toast on Escape and hands focus to the next older unlimited toast, then newer, then the pre-F6 element", () =>
	{
		const outside = renderDeckWithOutsideButton();
		act(() =>
		{
			notifications().focus();
		});
		act(() =>
		{
			rootOf("First").focus();
		});
		const escape = () =>
		{
			fireEvent.keyDown(
				document.activeElement ?? document.body,
				{
					key: "Escape",
				},
			);
		};
		const steps:
		{
			texts: string[];
			focused: string;
		}[] = [];
		for (let i = 0; i < 4; i++)
		{
			escape();
			steps.push(
				{
					texts: toastTexts(),
					focused: focusedLabel(),
				},
			);
		}

		expect(
			{
				steps,
				restored: document.activeElement === outside,
			},
		).toStrictEqual(
			{
				steps: [
					{
						texts: ["Third", "Second", "Oldest"],
						focused: "root Second",
					},
					{
						texts: ["Third", "Oldest"],
						focused: "root Oldest",
					},
					{
						texts: ["Third"],
						focused: "root Third",
					},
					{
						texts: [],
						focused: "fire 0",
					},
				],
				restored: true,
			},
		);
	});

	it("hands focus off when a focused Dismiss is clicked instead of dropping it to the body", () =>
	{
		renderDeckWithOutsideButton();
		act(() =>
		{
			notifications().focus();
		});
		const dismiss = rootOf("Third").querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
		if (!dismiss) throw new Error("no dismiss");
		act(() =>
		{
			dismiss.focus();
		});
		fireEvent.click(dismiss);

		expect(
			{
				texts: toastTexts(),
				focused: focusedLabel(),
			},
		).toStrictEqual(
			{
				texts: ["Second", "First", "Oldest"],
				focused: "root Second",
			},
		);
	});

	it("restores the pre-F6 element on Shift+Tab from the region itself", () =>
	{
		const outside = renderDeckWithOutsideButton();
		act(() =>
		{
			notifications().focus();
		});
		fireEvent.keyDown(
			notifications(),
			{
				key: "Tab",
				shiftKey: true,
			},
		);

		expect(document.activeElement === outside).toBe(true);
	});

	it("hides Dismiss from assistive tech at rest and exposes it while the deck is hovered or focused", () =>
	{
		renderDeckWithOutsideButton();
		const state = () => (
		{
			dismissHidden: [...notifications().querySelectorAll('button[aria-label="Dismiss"]')].map((b) =>
				b.getAttribute("aria-hidden"),
			),
			expanded: [notifications(), ...notifications().querySelectorAll("[data-toast]")].map((el) =>
				el.hasAttribute("data-expanded"),
			),
		});
		const rest = state();
		fireEvent.mouseEnter(notifications());
		const hovered = state();
		fireEvent.mouseLeave(notifications());
		act(() =>
		{
			notifications().focus();
		});
		const focused = state();

		expect(
			{
				rest,
				hovered,
				focused,
			},
		).toStrictEqual(
			{
				rest:
				{
					dismissHidden: ["true", "true", "true", "true"],
					expanded: [false, false, false, false, false],
				},
				hovered:
				{
					dismissHidden: [null, null, null, null],
					expanded: [true, true, true, true, true],
				},
				focused:
				{
					dismissHidden: [null, null, null, null],
					expanded: [true, true, true, true, true],
				},
			},
		);
	});

	it("pauses timers while the window is blurred and resumes on focus", () =>
	{
		renderWithToast(
			{
				message: "Link copied to clipboard.",
				kind: "success",
			},
		);
		fireEvent.blur(window);
		act(() =>
		{
			vi.advanceTimersByTime(5000);
		});
		const held = toastTexts();
		fireEvent.focus(window);
		act(() =>
		{
			vi.advanceTimersByTime(6500);
		});

		expect(
			{
				held,
				after: toastTexts(),
			},
		).toStrictEqual(
			{
				held: ["Link copied to clipboard."],
				after: [],
			},
		);
	});
});

describe("ToastProvider forced colors", () =>
{
	it("borders every card in CanvasText under forced colors, as upstream's popover surface", () =>
	{
		renderKinds(ALL_KINDS);

		expect(
			[...notifications().querySelectorAll("[data-toast]")].map((card) =>
				["forced-colors:border", "forced-colors:border-solid", "forced-colors:border-[color:CanvasText]"].every(
					(c) => card.classList.contains(c),
				),
			),
		).toStrictEqual([true, true, true, true]);
	});
});

/** Each open toast's variant and title, newest first. */
function typedToasts():
{
	type: string | null;
	title: string;
}[]
{
	return Array.from(notifications().querySelectorAll("[data-toast]:not([data-ending-style])")).map((el) => (
	{
		type: el.getAttribute("data-type"),
		title: el.querySelector("[data-toast-message]")?.textContent ?? "",
	}));
}

describe("ToastProvider uniqueKey", () =>
{
	it("replaces the open toast with the same key, whatever its text", () =>
	{
		const fire = renderTriggers([
			{
				kind: "success",
				message: "Already in plan mode. No plan written yet.",
				uniqueKey: "epitaxy-plan-command-notice",
			},
			{
				kind: "success",
				message: "Already in plan mode.",
				uniqueKey: "epitaxy-plan-command-notice",
			},
		]);
		fire(0);
		fire(1);

		expect(
			{
				texts: toastTexts(),
				count: document.querySelectorAll("[data-toast]:not([data-ending-style])").length,
			},
		).toStrictEqual(
			{
				texts: ["Already in plan mode."],
				count: 1,
			},
		);
	});

	it("keeps the replaced card mounted with data-ending-style for upstream's 200ms exit", () =>
	{
		const fire = renderTriggers([
			{
				kind: "success",
				message: "Fast mode is already on.",
				uniqueKey: "epitaxy-fast-command-notice",
			},
			{
				kind: "success",
				message: "Fast mode is on.",
				uniqueKey: "epitaxy-fast-command-notice",
			},
		]);
		fire(0);
		const old = document.querySelector("[data-toast]");
		fire(1);
		const live = Array.from(document.querySelectorAll("[data-toast]:not([data-ending-style])"));

		expect(
			{
				oldConnected: old?.isConnected,
				oldEnding: old?.hasAttribute("data-ending-style"),
				oldFront: old?.hasAttribute("data-front"),
				oldTransform: old instanceof HTMLElement ? old.style.transform : null,
				live: live.map((el) => (
				{
					text: el.querySelector("[data-toast-message]")?.textContent,
					front: el.hasAttribute("data-front"),
				})),
			},
		).toStrictEqual(
			{
				oldConnected: true,
				oldEnding: true,
				oldFront: false,
				oldTransform: "translateY(-4px) scale(1)",
				live: [
					{
						text: "Fast mode is on.",
						front: true,
					},
				],
			},
		);
		act(() =>
		{
			vi.advanceTimersByTime(200);
		});
		expect(
			{
				oldConnected: old?.isConnected,
				count: document.querySelectorAll("[data-toast]").length,
			},
		).toStrictEqual(
			{
				oldConnected: false,
				count: 1,
			},
		);
	});

	it("removes the replaced card at once under reduced motion", () =>
	{
		vi.stubGlobal("matchMedia", (query: string) => (
		{
			matches: query === "(prefers-reduced-motion: reduce)",
			media: query,
			addEventListener: () => undefined,
			removeEventListener: () => undefined,
		}));
		try
		{
			const fire = renderTriggers([
				{
					kind: "success",
					message: "First",
					uniqueKey: "r",
				},
				{
					kind: "success",
					message: "Second",
					uniqueKey: "r",
				},
			]);
			fire(0);
			const old = document.querySelector("[data-toast]");
			fire(1);

			expect(
				{
					oldConnected: old?.isConnected,
					count: document.querySelectorAll("[data-toast]").length,
				},
			).toStrictEqual(
				{
					oldConnected: false,
					count: 1,
				},
			);
		}
		finally
		{
			vi.unstubAllGlobals();
		}
	});

	it("re-enters a same-key, same-text toast as a new node with a fresh timer and no (×2)", () =>
	{
		const options: ToastOptions =
		{
			kind: "success",
			message: "Fast mode is already on.",
			uniqueKey: "epitaxy-fast-command-notice",
			durationMs: 4000,
		};
		const fire = renderTriggers([options, options]);
		fire(0);
		const first = document.querySelector("[data-toast]");
		act(() =>
		{
			vi.advanceTimersByTime(3000);
		});
		fire(1);
		const second = document.querySelector("[data-toast]");

		expect(
			{
				texts: toastTexts(),
				sameNode: first === second,
			},
		).toStrictEqual(
			{
				texts: ["Fast mode is already on."],
				sameNode: false,
			},
		);
		act(() =>
		{
			vi.advanceTimersByTime(3999);
		});
		expect(toastTexts()).toStrictEqual(["Fast mode is already on."]);
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(toastTexts()).toStrictEqual([]);
	});

	it.each([
		{
			name: "replaced",
			keys: ["fake-key", "fake-key"],
		},
		{
			name: "pushed past the deck limit",
			keys: ["fake-key-1", "fake-key-2", "fake-key-3", "fake-key-4"],
		},
	])(
		"moves focus to the Notifications region when the focused toast is $name, so the deck times out after blur",
		({keys}) =>
		{
			const fire = renderTriggers(
				keys.map((uniqueKey) => (
				{
					kind: "success",
					message: "Fast mode is already on.",
					uniqueKey,
					durationMs: 4000,
				})),
			);
			fire(0);
			act(() =>
			{
				document.querySelector<HTMLElement>("[data-toast]")?.focus();
			});
			for (const index of keys.keys())
			{
				if (index > 0) fire(index);
			}
			const focusedRegion = document.activeElement === notifications();
			act(() =>
			{
				notifications().blur();
			});
			act(() =>
			{
				vi.advanceTimersByTime(4000);
			});

			expect(
				{
					focusedRegion,
					toasts: document.querySelectorAll("[data-toast]").length,
					expanded: notifications().hasAttribute("data-expanded"),
				},
			).toStrictEqual(
				{
					focusedRegion: true,
					toasts: 0,
					expanded: false,
				},
			);
		},
	);

	it("replaces across kinds, taking the new toast's variant", () =>
	{
		const fire = renderTriggers([
			{
				kind: "danger",
				message: "Plan mode isn’t available for this session.",
				uniqueKey: "k",
			},
			{
				kind: "success",
				message: "Already in plan mode.",
				uniqueKey: "k",
			},
		]);
		fire(0);
		fire(1);

		expect(typedToasts()).toStrictEqual([
			{
				type: "neutral",
				title: "Already in plan mode.",
			},
		]);
	});

	it("stacks toasts with different keys", () =>
	{
		const fire = renderTriggers([
			{
				kind: "success",
				message: "First",
				uniqueKey: "a",
			},
			{
				kind: "success",
				message: "Second",
				uniqueKey: "b",
			},
		]);
		fire(0);
		fire(1);

		expect(toastTexts()).toStrictEqual(["Second", "First"]);
	});

	it("keeps a keyed and an unkeyed toast with the same text apart", () =>
	{
		const fire = renderTriggers([
			{
				kind: "success",
				message: "Link copied",
			},
			{
				kind: "success",
				message: "Link copied",
				uniqueKey: "x",
			},
		]);
		fire(0);
		fire(1);

		expect(toastTexts()).toStrictEqual(["Link copied", "Link copied"]);
	});

	it("does not fold a repeated keyed toast into an open unkeyed twin", () =>
	{
		const fire = renderTriggers([
			{
				kind: "success",
				message: "Link copied",
				uniqueKey: "x",
			},
			{
				kind: "success",
				message: "Link copied",
			},
		]);
		fire(0);
		fire(1);

		expect(toastTexts()).toStrictEqual(["Link copied", "Link copied"]);
	});

	it("does not run the replaced toast's action", () =>
	{
		const onAction = vi.fn<() => void>();
		const fire = renderTriggers([
			{
				kind: "success",
				message: "Archived 1 session",
				uniqueKey: "u",
				action:
				{
					label: "Undo",
					onAction,
				},
			},
			{
				kind: "success",
				message: "Restored",
				uniqueKey: "u",
			},
		]);
		fire(0);
		fire(1);

		expect(
			{
				calls: onAction.mock.calls.length,
				undo: Array.from(notifications().querySelectorAll("[data-toast]:not([data-ending-style]) button")).some(
					(b) => b.textContent === "Undo",
				),
				texts: toastTexts(),
			},
		).toStrictEqual(
			{
				calls: 0,
				undo: false,
				texts: ["Restored"],
			},
		);
	});

	it("keeps the successor when the replaced toast's signal aborts", () =>
	{
		const controller = new AbortController();
		const fire = renderTriggers([
			{
				kind: "success",
				message: "Exporting session…",
				uniqueKey: "e",
				durationMs: null,
				signal: controller.signal,
			},
			{
				kind: "success",
				message: "Session exported",
				uniqueKey: "e",
			},
		]);
		fire(0);
		fire(1);
		act(() =>
		{
			controller.abort();
		});

		expect(toastTexts()).toStrictEqual(["Session exported"]);
	});
});
