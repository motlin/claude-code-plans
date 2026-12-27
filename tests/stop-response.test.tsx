// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {LABEL_HOLD_DEFAULT_MS} from "../src/hooks/use-held-label";
import {TURN_STATUS_SETTLE_MS} from "../src/lib/turn-status-hold";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {Composer} from "../src/components/composer";
import {WorkingMarker} from "../src/components/working-marker";
import {useWorkingMarkerState} from "../src/components/use-working-marker-state";
import {canStopResponse, STOP_FORCE_WINDOW_MS, useStopResponse} from "../src/hooks/use-stop-response";
import {sendHerdrInterrupt} from "../src/lib/api/herdr";
import {getShortcut} from "../src/lib/shortcuts/registry";
import {openTooltip} from "./helpers/tooltip-hover";

afterEach(() =>
{
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
});

type Interrupt = (sessionId: string, force: boolean) => Promise<void>;

const noop = (): void =>
{
};

function Harness({
	enabled,
	interrupt,
	onInterrupt = noop,
	now,
	withDialog = false,
}: {
	enabled: boolean;
	interrupt: Interrupt;
	onInterrupt?: (at: number) => void;
	now: () => number;
	withDialog?: boolean;
})
{
	const stop = useStopResponse(
		{
			sessionId: "session-alice",
			enabled,
			interrupt,
			onInterrupt,
			onError: () =>
			{
			},
			now,
		},
	);
	return (
		<div>
			<button type="button" onClick={stop}>
				Stop
			</button>
			{withDialog && (
				<div role="dialog">
					<button type="button">Inside dialog</button>
				</div>
			)}
		</div>
	);
}

function pressEscape(target: Element = document.body)
{
	fireEvent.keyDown(
		target,
		{
			key: "Escape",
			code: "Escape",
		},
	);
}

describe("canStopResponse", () =>
{
	it("is only available with a live pane, writes enabled and a working session", () =>
	{
		expect([
			canStopResponse(
				{
					hasLivePane: true,
					writesEnabled: true,
					working: true,
				},
			),
			canStopResponse(
				{
					hasLivePane: false,
					writesEnabled: true,
					working: true,
				},
			),
			canStopResponse(
				{
					hasLivePane: true,
					writesEnabled: false,
					working: true,
				},
			),
			canStopResponse(
				{
					hasLivePane: true,
					writesEnabled: true,
					working: false,
				},
			),
		]).toStrictEqual([true, false, false, false]);
	});
});

describe("Composer stop slot", () =>
{
	it("turns the send slot into Stop when onStop is given, and clicking it stops", () =>
	{
		const onStop = vi.fn<() => void>();
		render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
				onStop={onStop}
			/>,
		);
		const before = screen.queryByRole(
			"button",
			{
				name: "Send",
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Stop",
				},
			),
		);

		expect(
			{
				before,
				calls: onStop.mock.calls.length,
				editorDisabled: screen.getByRole<HTMLTextAreaElement>(
					"textbox",
					{
						name: "Prompt",
					},
				).disabled,
			},
		).toStrictEqual(
			{
				before: null,
				calls: 1,
				editorDisabled: false,
			},
		);
	});

	it("keeps Send without onStop", () =>
	{
		render(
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
					value: "Continue Alice's test",
				},
			},
		);
		expect(
			{
				send:
					screen.queryByRole(
						"button",
						{
							name: "Send",
						},
					) !== null,
				stop: screen.queryByRole(
					"button",
					{
						name: "Stop",
						hidden: true,
					},
				),
			},
		).toStrictEqual(
			{
				send: true,
				stop: null,
			},
		);
	});

	it("draws Send as upstream's filled brand button with an ArrowUp Icon at the scope's auto size", () =>
	{
		render(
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
					value: "Continue Alice's test",
				},
			},
		);
		const button = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);
		const icon = button.querySelector("svg");
		expect(
			{
				button: cdsButtonAnatomy(button),
				iconOnly: button.getAttribute("data-cds-icon-only"),
				variant: button.getAttribute("data-cds-variant"),
				glyph: icon?.classList.contains("lucide-arrow-up"),
				cds: icon?.getAttribute("data-cds"),
				mirror: icon?.getAttribute("data-cds-mirror"),
				stroke: icon?.getAttribute("stroke-width"),
				fontSize: icon?.style.fontSize,
			},
		).toStrictEqual(
			{
				button: restingCdsButton("brand", "", "default", "[--cds-h-control:var(--cds-h-control--sm)]", true),
				iconOnly: "",
				variant: "brand",
				glyph: true,
				cds: "Icon",
				mirror: null,
				stroke: "1.5",
				fontSize: "calc(1.25rem * var(--cds-rem-scale, 1))",
			},
		);
	});
});

describe("Composer send slot while working", () =>
{
	function renderWorking(onStop: () => void = noop)
	{
		render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={noop}
				onStop={onStop}
				onQueueForLater={noop}
			/>,
		);
		return screen.getByRole<HTMLTextAreaElement>(
			"textbox",
			{
				name: "Prompt",
			},
		);
	}

	it("shows upstream's Stop with an empty draft: Escape keyshortcut, code-prompt-stop, a ghost icon-only cds Button with StopFilled 20px", () =>
	{
		renderWorking();
		const stop = screen.getByRole(
			"button",
			{
				name: "Stop",
			},
		);
		const icon = stop.querySelector("svg");

		expect(
			{
				keys: stop.getAttribute("aria-keyshortcuts"),
				testId: stop.dataset["testid"],
				anatomy: cdsButtonAnatomy(stop),
				icon:
				{
					cds: icon?.getAttribute("data-cds"),
					fontSize: icon?.style.fontSize,
				},
				face: stop.closest("[data-send-face]")?.className,
				cell: stop.closest("[data-send-face]")?.parentElement?.className,
				send: screen.queryByRole(
					"button",
					{
						name: "Send",
						hidden: true,
					},
				),
			},
		).toStrictEqual(
			{
				keys: "Escape",
				testId: "code-prompt-stop",
				anatomy: restingCdsButton("ghost", "", "default", undefined, true),
				icon:
				{
					cds: "Icon",
					fontSize: "calc(1.25rem * var(--cds-rem-scale, 1))",
				},
				face: "col-start-1 row-start-1 flex cursor-default items-center justify-end",
				cell: "grid items-center justify-items-end",
				send: null,
			},
		);
	});

	it("shows Stop with the Esc keycap in its tooltip", () =>
	{
		renderWorking();
		const tooltip = openTooltip(
			screen.getByRole(
				"button",
				{
					name: "Stop",
				},
			),
		);

		expect(tooltip.textContent).toBe("StopEsc");
	});

	it("cross-fades Stop to Send once a draft exists, leaving the Stop face inert until its visibility transition ends", () =>
	{
		const onStop = vi.fn<() => void>();
		const textarea = renderWorking(onStop);
		fireEvent.change(
			textarea,
			{
				target:
				{
					value: "Alice's steer",
				},
			},
		);
		const send = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);
		const stop = screen.getByRole(
			"button",
			{
				name: "Stop",
				hidden: true,
			},
		);
		const stopFace = stop.closest<HTMLElement>("[data-send-face]");
		const before =
		{
			sendTestId: send.dataset["testid"],
			sendFace: send.closest("[data-send-face]")?.className,
			stopFace: stopFace?.className,
			inert: stopFace?.hasAttribute("inert"),
			ariaHidden: stopFace?.getAttribute("aria-hidden"),
		};
		if (stopFace === null) throw new Error("no stop face");
		const opacityEnd = new Event(
			"transitionend",
			{
				bubbles: true,
			},
		);
		Object.assign(
			opacityEnd,
			{
				propertyName: "opacity",
			},
		);
		fireEvent(stopFace, opacityEnd);
		const afterOpacity =
			screen.queryByRole(
				"button",
				{
					name: "Stop",
					hidden: true,
				},
			) !== null;
		const visibilityEnd = new Event(
			"transitionend",
			{
				bubbles: true,
			},
		);
		Object.assign(
			visibilityEnd,
			{
				propertyName: "visibility",
			},
		);
		fireEvent(stopFace, visibilityEnd);

		expect(
			{
				...before,
				afterOpacity,
				afterVisibility: screen.queryByRole(
					"button",
					{
						name: "Stop",
						hidden: true,
					},
				),
			},
		).toStrictEqual(
			{
				sendTestId: "code-prompt-send",
				sendFace:
					"col-start-1 row-start-1 flex cursor-default items-center justify-end motion-safe:animate-[cds-fade-in_0.12s_ease-out_0.08s_backwards]",
				stopFace:
					"col-start-1 row-start-1 flex cursor-default items-center justify-end pointer-events-none invisible opacity-0 [transition:visibility_0s_linear_80ms] motion-safe:[transition:opacity_80ms_ease-out,visibility_0s_linear_80ms]",
				inert: true,
				ariaHidden: "true",
				afterOpacity: true,
				afterVisibility: null,
			},
		);
	});

	it("lists Send ⏎ and Queue for later (Ctrl+Enter off Mac) in the Send tooltip while working", () =>
	{
		const textarea = renderWorking();
		fireEvent.change(
			textarea,
			{
				target:
				{
					value: "Alice's steer",
				},
			},
		);
		const tooltip = openTooltip(
			screen.getByRole(
				"button",
				{
					name: "Send",
				},
			),
		);

		expect([...tooltip.firstElementChild!.children].map((row) => row.textContent)).toStrictEqual([
			"SendEnter",
			"Queue for laterCtrl+Enter",
		]);
	});
});

describe("useStopResponse", () =>
{
	it("keeps the same stop function across re-renders with the default interrupt", () =>
	{
		const seen: (() => void)[] = [];
		function Probe({tick}: {tick: number})
		{
			seen.push(
				useStopResponse(
					{
						sessionId: "session-alice",
						enabled: false,
						onInterrupt: noop,
						onError: noop,
					},
				),
			);
			return <span>{tick}</span>;
		}
		const view = render(<Probe tick={1} />);
		view.rerender(<Probe tick={2} />);

		expect(
			{
				renders: seen.length,
				same: seen[0] === seen[1],
			},
		).toStrictEqual(
			{
				renders: 2,
				same: true,
			},
		);
	});

	it("enables the stop_response registry entry", () =>
	{
		expect(getShortcut("stop_response").enabled).toBe(true);
	});

	it("sends a normal interrupt on Esc and records when it was sent", () =>
	{
		const interrupt = vi.fn<Interrupt>(async () => {});
		const onInterrupt = vi.fn<(at: number) => void>();
		render(<Harness enabled interrupt={interrupt} onInterrupt={onInterrupt} now={() => 1000} />);

		pressEscape();

		expect(
			{
				interrupt: interrupt.mock.calls,
				onInterrupt: onInterrupt.mock.calls,
			},
		).toStrictEqual(
			{
				interrupt: [["session-alice", false]],
				onInterrupt: [[1000]],
			},
		);
	});

	it("ignores Esc while disabled", () =>
	{
		const interrupt = vi.fn<Interrupt>(async () => {});
		render(<Harness enabled={false} interrupt={interrupt} now={() => 1000} />);

		pressEscape();

		expect(interrupt.mock.calls).toStrictEqual([]);
	});

	it("ignores Esc while a dialog or menu has focus", () =>
	{
		const interrupt = vi.fn<Interrupt>(async () => {});
		render(<Harness enabled interrupt={interrupt} now={() => 1000} withDialog />);
		const inside = screen.getByRole(
			"button",
			{
				name: "Inside dialog",
			},
		);
		inside.focus();

		pressEscape(inside);

		expect(interrupt.mock.calls).toStrictEqual([]);
	});

	it("sends force (ctrl+c) on a second press within 2s", () =>
	{
		let time = 1000;
		const interrupt = vi.fn<Interrupt>(async () => {});
		render(<Harness enabled interrupt={interrupt} now={() => time} />);

		pressEscape();
		time += STOP_FORCE_WINDOW_MS - 1;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Stop",
				},
			),
		);

		expect(interrupt.mock.calls).toStrictEqual([
			["session-alice", false],
			["session-alice", true],
		]);
	});

	it("sends a normal interrupt on a second press after 2s", () =>
	{
		let time = 1000;
		const interrupt = vi.fn<Interrupt>(async () => {});
		render(<Harness enabled interrupt={interrupt} now={() => time} />);

		pressEscape();
		time += STOP_FORCE_WINDOW_MS + 1;
		pressEscape();

		expect(interrupt.mock.calls).toStrictEqual([
			["session-alice", false],
			["session-alice", false],
		]);
	});
});

describe("sendHerdrInterrupt", () =>
{
	it("POSTs sessionId and force to /api/herdr/interrupt", async () =>
	{
		const fetcher = vi.fn<typeof fetch>(async () =>
			Promise.resolve(
				Response.json(
					{
						ok: true,
					},
				),
			),
		);

		await sendHerdrInterrupt("session-alice", true, fetcher);

		expect(fetcher.mock.calls).toStrictEqual([
			[
				"/api/herdr/interrupt",
				{
					method: "POST",
					credentials: "same-origin",
					headers:
					{
						"Content-Type": "application/json",
					},
					body: JSON.stringify(
						{
							sessionId: "session-alice",
							force: true,
						},
					),
				},
			],
		]);
	});

	it("throws the server error", async () =>
	{
		const fetcher = vi.fn<typeof fetch>(async () =>
			Promise.resolve(
				Response.json(
					{
						error: "herdr writes are disabled",
					},
					{
						status: 403,
					},
				),
			),
		);

		await expect(sendHerdrInterrupt("session-alice", false, fetcher)).rejects.toThrow("herdr writes are disabled");
	});
});

describe("working marker Stopping", () =>
{
	const PROMPT_AT = Date.parse("2026-09-29T12:00:00.000Z");

	function MarkerHarness({interruptedAt}: {interruptedAt: number | null})
	{
		const state = useWorkingMarkerState(
			{
				records: [
					{
						type: "user",
						timestamp: new Date(PROMPT_AT).toISOString(),
						message:
						{
							role: "user",
							content: "go",
						},
					},
				],
				sessionState: "working",
				isActive: true,
				pendingToolName: "Bash",
				interruptedAt,
			},
		);
		return <WorkingMarker state={state} />;
	}

	it("shows Stopping once an interrupt was sent during the current turn, through the row's label hold", () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["Date", "setTimeout", "clearTimeout", "performance"],
			},
		);
		vi.setSystemTime(PROMPT_AT + 3000);
		vi.stubGlobal("matchMedia", undefined);
		const view = render(<MarkerHarness interruptedAt={null} />);
		const before = view.getByRole("status").textContent;
		act(() =>
		{
			view.rerender(<MarkerHarness interruptedAt={PROMPT_AT + 3000} />);
		});
		// The mounted label is unarmed: Stopping waits only the row's settle.
		act(() =>
		{
			vi.advanceTimersByTime(TURN_STATUS_SETTLE_MS);
		});
		const after = view.getByRole("status").textContent;
		act(() =>
		{
			view.rerender(<MarkerHarness interruptedAt={PROMPT_AT - 60_000} />);
		});
		// Stopping, once shown, holds the leaf row's 650ms.
		act(() =>
		{
			vi.advanceTimersByTime(LABEL_HOLD_DEFAULT_MS);
		});
		const stale = view.getByRole("status").textContent;
		vi.unstubAllGlobals();

		expect(
			{
				before,
				after,
				stale,
			},
		).toStrictEqual(
			{
				before: "Working…",
				after: "Stopping",
				stale: "Working…",
			},
		);
	});
});
