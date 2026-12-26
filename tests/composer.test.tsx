// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import type {ComponentProps, ReactNode} from "react";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {Composer} from "../src/components/composer";
import {COMPOSER_CHIN_FRAME_CLASS, COMPOSER_CHIN_ROW_CLASS} from "../src/components/composer-tokens";
import {ComposerRowFacts} from "../src/components/composer-row-facts";
import {preloadComposerSurfaces} from "../src/components/composer-surfaces-entry";
import {ShownPanesContext} from "../src/components/panes/pane-host-context";
import {customizeMcpServersQueryOptions} from "../src/lib/api/customize";
import {POPOVER_SCROLL_BODY_CLASS} from "../src/components/ui/popover";
import {localAccountQueryOptions} from "../src/lib/api/local-account";
import type {ShownPane} from "../src/lib/panes-in-view";
import type {ComposerState} from "../src/lib/composer-state";
import
{
	attachPendingUpload,
	refillComposer,
	requestComposerTakeBack,
	resolvePendingUpload,
	submitComposer,
} from "../src/lib/context-attach";
import {ruleStart} from "./css-rule";
import {hoverTooltip, openTooltip} from "./helpers/tooltip-hover";

afterEach(() =>
{
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
});

describe("Composer", () =>
{
	it("uses the upstream placeholder for each variant", () =>
	{
		const {unmount} = render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
			/>,
		);
		const session = screen
			.getByRole(
				"textbox",
				{
					name: "Prompt",
				},
			)
			.getAttribute("aria-placeholder");
		unmount();
		render(
			<Composer
				variant="home"
				draftKey="home"
				onSend={() =>
				{
				}}
			/>,
		);
		const home = screen
			.getByRole(
				"textbox",
				{
					name: "Prompt",
				},
			)
			.getAttribute("aria-placeholder");

		expect(
			{
				session,
				home,
			},
		).toStrictEqual(
			{
				session: "Type / for commands",
				home: "Describe a task or ask a question",
			},
		);
	});

	it("draws the placeholder as upstream's clipped overlay so it never sizes the empty editor, inset to the large home composer's editor above its actions row", () =>
	{
		render(
			<Composer
				variant="home"
				draftKey="home"
				onSend={() =>
				{
				}}
			/>,
		);
		const textarea = screen.getByRole(
			"textbox",
			{
				name: "Prompt",
			},
		);
		const overlay = screen.getByTestId("composer-placeholder");
		const classes = overlay.className.split(" ");

		expect(
			{
				// Upstream c2319b8e9 marks the editor as the chat tile's focus target for the tile focus hand-off.
				focusTarget: textarea.getAttribute("data-tile-focus-target"),
				nativePlaceholder: textarea.hasAttribute("placeholder"),
				ariaPlaceholder: textarea.getAttribute("aria-placeholder"),
				text: overlay.textContent,
				ariaHidden: overlay.getAttribute("aria-hidden"),
				layout: [
					"absolute",
					"inset-y-0",
					"top-0",
					"bottom-[30px]",
					"left-1",
					"right-0",
					"left-[32px]",
					"right-[calc(32px+var(--send-beside,0px))]",
					"overflow-hidden",
					"pointer-events-none",
					"text-entry-floored",
				].filter((name) => classes.includes(name)),
			},
		).toStrictEqual(
			{
				focusTarget: "",
				nativePlaceholder: false,
				ariaPlaceholder: "Describe a task or ask a question",
				text: "Describe a task or ask a question",
				ariaHidden: "true",
				layout: [
					"absolute",
					"top-0",
					"bottom-[30px]",
					"left-1",
					"right-0",
					"overflow-hidden",
					"pointer-events-none",
					"text-entry-floored",
				],
			},
		);

		fireEvent.change(
			textarea,
			{
				target:
				{
					value: "hi",
				},
			},
		);
		expect(
			{
				overlay: screen.queryByTestId("composer-placeholder"),
				ariaPlaceholder: textarea.getAttribute("aria-placeholder"),
			},
		).toStrictEqual(
			{
				overlay: null,
				ariaPlaceholder: "Describe a task or ask a question",
			},
		);
	});

	it("gives the composer upstream's sizes: 8px card gap, 8px cluster gaps and 8px button radii", () =>
	{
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
					value: "hi",
				},
			},
		);
		const sizes = (element: Element | null | undefined) =>
			(element?.className ?? "")
				.split(" ")
				.filter((name) => /^(?:pointer-coarse:)?(?:gap-|p[lr]-|rounded-(?!composer))/.test(name));
		const send = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);

		expect(
			{
				card: sizes(container.querySelector("[data-cds=ChatComposer] .rounded-composer")),
				editorRow: sizes(
					screen.getByRole(
						"textbox",
						{
							name: "Prompt",
						},
					).parentElement,
				),
				add: sizes(
					screen.getByRole(
						"button",
						{
							name: "Add",
						},
					),
				),
				send: sizes(send),
				sendSlot: sizes(send.closest(".absolute")),
			},
		).toStrictEqual(
			{
				card: ["gap-y-2"],
				editorRow: ["pr-[calc(32px+var(--send-beside,0px))]", "pl-[32px]"],
				add: ["rounded-r6"],
				send: ["gap-1.5", "rounded-[var(--upstream-radius)]"],
				sendSlot: ["pl-2"],
			},
		);
	});

	it("rings the card faintly while idle and darkens the ring only while focused", () =>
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
		const card = screen
			.getByRole(
				"textbox",
				{
					name: "Prompt",
				},
			)
			.closest("[data-composer-card]")!;
		const shadowClasses = [...card.classList].filter((name) => name.includes("shadow-"));
		const styles = readFileSync("src/styles/globals.css", "utf8");
		const light = styles.slice(ruleStart(styles, ":root"), ruleStart(styles, ".dark"));
		const dark = styles.slice(ruleStart(styles, ".dark"));
		const token = (block: string, name: string) => block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? null;

		expect(
			{
				shadowClasses,
				lightIdle: token(light, "--composer-shadow-idle"),
				lightFocus: token(light, "--composer-shadow-focus"),
				darkIdle: token(dark, "--composer-shadow-idle"),
				darkFocus: token(dark, "--composer-shadow-focus"),
			},
		).toStrictEqual(
			{
				shadowClasses: [
					"shadow-[var(--composer-shadow-idle)]",
					"focus-within:shadow-[var(--composer-shadow-focus)]",
				],
				lightIdle: "0 4px 20px rgb(0 0 0 / 0.035), 0 0 0 1px var(--composer-ring)",
				lightFocus: "0 4px 20px rgb(0 0 0 / 0.075), 0 0 0 1px var(--composer-ring)",
				darkIdle: "0 4px 20px rgb(0 0 0 / 0.035), inset 0 0 0 1px var(--composer-ring)",
				darkFocus: "0 4px 20px rgb(0 0 0 / 0.075), inset 0 0 0 1px var(--composer-ring)",
			},
		);
	});

	it("keeps a disabled Send while the prompt is blank and enables it once text is typed", () =>
	{
		const {container} = render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
			/>,
		);
		const slot = () => (
		{
			send:
				screen.queryByRole<HTMLButtonElement>(
					"button",
					{
						name: "Send",
					},
				)?.disabled ?? null,
			spacer: container.querySelectorAll("[data-send-spacer][aria-hidden=true][inert]").length,
		});
		const before = slot();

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
					value: "   ",
				},
			},
		);
		const whitespace = slot();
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
				before,
				whitespace,
				after: slot(),
			},
		).toStrictEqual(
			{
				before:
				{
					send: true,
					spacer: 1,
				},
				whitespace:
				{
					send: true,
					spacer: 1,
				},
				after:
				{
					send: false,
					spacer: 1,
				},
			},
		);
	});

	it("sends the trimmed prompt on Enter and keeps Shift+Enter for newlines", () =>
	{
		const onSend = vi.fn<(prompt: string) => void>();
		render(<Composer variant="session" draftKey="session-alice" onSend={onSend} />);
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
					value: "  Continue Bob's test  ",
				},
			},
		);
		fireEvent.keyDown(
			textarea,
			{
				key: "Enter",
				shiftKey: true,
			},
		);
		const afterShiftEnter =
		{
			calls: [...onSend.mock.calls],
			value: textarea.value,
		};
		fireEvent.keyDown(
			textarea,
			{
				key: "Enter",
			},
		);

		expect(
			{
				afterShiftEnter,
				afterEnter:
				{
					calls: onSend.mock.calls,
					value: textarea.value,
				},
			},
		).toStrictEqual(
			{
				afterShiftEnter:
				{
					calls: [],
					value: "  Continue Bob's test  ",
				},
				afterEnter:
				{
					calls: [["Continue Bob's test", {}]],
					value: "",
				},
			},
		);
	});

	it("hands on the panes shown at Send with a typed message, and none with a slash command", () =>
	{
		const onSend = vi.fn<(prompt: string) => void>();
		const onQueueForLater = vi.fn<(prompt: string) => void>();
		let shown: ShownPane[] = [
			{
				kind: "files",
				path: "/Users/alice/project/src/alice.ts",
				fullScreen: true,
			},
			{
				kind: "changes",
				path: "/Users/bob/elsewhere/bob.ts",
				diffScope: "branch",
			},
			{
				kind: "plan",
				title: "Plan",
			},
		];
		render(
			<ShownPanesContext value={() => shown}>
				<Composer
					variant="session"
					draftKey="session-alice"
					mentionCwd="/Users/alice/project"
					onSend={onSend}
					onQueueForLater={onQueueForLater}
				/>
			</ShownPanesContext>,
		);
		const textarea = screen.getByRole<HTMLTextAreaElement>(
			"textbox",
			{
				name: "Prompt",
			},
		);
		const submit = (value: string, metaKey = false) =>
		{
			fireEvent.change(
				textarea,
				{
					target:
					{
						value,
					},
				},
			);
			fireEvent.keyDown(
				textarea,
				{
					key: "Enter",
					metaKey,
				},
			);
		};
		submit("Fix this file");
		submit("  /fabricated-command now");
		shown = [
			{
				kind: "plan",
				title: "Plan",
			},
		];
		submit("Then follow the plan", true);
		shown = [];
		submit("Nothing beside the chat");

		expect(
			{
				sent: onSend.mock.calls,
				queued: onQueueForLater.mock.calls,
			},
		).toStrictEqual(
			{
				sent: [
					[
						"Fix this file",
						{},
						{
							panesInView: [
								{
									kind: "files",
									path: "src/alice.ts",
									fullScreen: true,
								},
								{
									kind: "changes",
									path: "/Users/bob/elsewhere/bob.ts",
									diffScope: "branch",
								},
								{
									kind: "plan",
									title: "Plan",
								},
							],
						},
					],
					["/fabricated-command now", {}],
					["Nothing beside the chat", {}],
				],
				queued: [
					[
						"Then follow the plan",
						{
							panesInView: [
								{
									kind: "plan",
									title: "Plan",
								},
							],
						},
					],
				],
			},
		);
	});

	it("does not send while disabled", () =>
	{
		const onSend = vi.fn<(prompt: string) => void>();
		render(<Composer variant="session" draftKey="session-alice" onSend={onSend} disabled />);
		const textarea = screen.getByRole(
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
					value: "Continue Alice's test",
				},
			},
		);
		fireEvent.keyDown(
			textarea,
			{
				key: "Enter",
			},
		);

		expect(onSend.mock.calls).toStrictEqual([]);
	});

	it("grows with content up to the upstream max height", () =>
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
		const textarea = screen.getByRole(
			"textbox",
			{
				name: "Prompt",
			},
		);

		expect(
			{
				maxHeight: textarea.style.maxHeight,
				minHeight: textarea.style.minHeight,
				rows: textarea.getAttribute("rows"),
			},
		).toStrictEqual(
			{
				maxHeight: "min(24rem, var(--box-text-cap, 40svh))",
				minHeight: "28px",
				rows: "1",
			},
		);
	});

	it("exposes the delivery hint as the Send button description", () =>
	{
		render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
				deliveryHint="Sends to the live terminal"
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
		const send = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);
		const describedBy = send.getAttribute("aria-describedby") ?? "";

		expect(
			{
				description: describedBy
					.split(" ")
					.map((id) => document.getElementById(id)?.textContent)
					.join(" "),
			},
		).toStrictEqual(
			{
				description: "Sends to the live terminal",
			},
		);
	});

	it("shows the Send ⏎ tooltip alongside the delivery hint", () =>
	{
		vi.useFakeTimers();
		render(
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={() =>
				{
				}}
				deliveryHint="Starts a forked session"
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
		const send = screen.getByRole(
			"button",
			{
				name: "Send",
			},
		);

		// The tooltip describes its own flex trigger, so the button keeps just the hint.
		fireEvent.pointerEnter(send.closest("[data-base-ui-tooltip-trigger]")!);
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});
		const describedBy = send.getAttribute("aria-describedby") ?? "";

		expect(
			{
				tooltip: screen.getByRole("tooltip").textContent,
				descriptionCount: describedBy.split(" ").length,
				hintKept: describedBy
					.split(" ")
					.some((id) => document.getElementById(id)?.textContent === "Starts a forked session"),
			},
		).toStrictEqual(
			{
				tooltip: "SendEnter",
				descriptionCount: 1,
				hintKept: true,
			},
		);
	});

	it("keeps the editor box 28 tall on coarse pointers, with the overlay aligned", async () =>
	{
		await preloadComposerSurfaces();
		render(
			<Composer
				variant="home"
				draftKey="home"
				onSend={() =>
				{
				}}
				slashCommands={[
					{
						name: "model",
						description: "Set the model",
						source: "builtin",
						argumentHint: "[model]",
					},
				]}
			/>,
		);
		const textarea = screen.getByRole(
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
					value: "/mo",
				},
			},
		);
		fireEvent.keyDown(
			textarea,
			{
				key: "Enter",
			},
		);
		const overlay = screen.getByTestId("slash-argument-hint").parentElement;
		const coarsePadding = (element: Element | null) =>
			(element?.className ?? "").split(" ").filter((token) => token.startsWith("pointer-coarse:py-"));

		// Upstream's coarse 22px line + 3px top and bottom = h28, same as fine 20px + py-1.
		expect(
			{
				textarea: coarsePadding(textarea),
				overlay: coarsePadding(overlay),
			},
		).toStrictEqual(
			{
				textarea: ["pointer-coarse:py-[3px]"],
				overlay: ["pointer-coarse:py-[3px]"],
			},
		);
	});

	it.each([
		{
			turn: "a streamed turn",
			isStreaming: true,
		},
		{
			turn: "a turn in the live pane",
			isStreaming: false,
		},
	])("swaps Send for Stop in $turn, and ignores Stop for 500ms after a click on Send", ({isStreaming}) =>
	{
		vi.useFakeTimers(
			{
				toFake: ["Date"],
			},
		);
		vi.setSystemTime(10_000);
		const onSend = vi.fn<(prompt: string) => void>();
		const onStop = vi.fn<() => void>();
		const working = isStreaming
			?
				{
					isStreaming,
					onCancel: onStop,
				}
			:
				{
					onStop,
				};
		const element = (props: Partial<ComponentProps<typeof Composer>>) => (
			<Composer
				variant="session"
				draftKey="session-alice"
				onSend={(prompt) =>
				{
					onSend(prompt);
				}}
				{...props}
			/>
		);
		const {rerender} = render(element({}));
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
					value: "Alice's prompt",
				},
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Send",
				},
			),
		);
		rerender(element(working));
		const stop = screen.getByRole(
			"button",
			{
				name: "Stop",
			},
		);
		vi.setSystemTime(10_499);
		fireEvent.click(stop);
		const earlyStops = onStop.mock.calls.length;
		vi.setSystemTime(10_500);
		fireEvent.click(stop);

		expect(
			{
				sent: onSend.mock.calls,
				earlyStops,
				stops: onStop.mock.calls.length,
				send: screen.queryByRole(
					"button",
					{
						name: "Send",
					},
				),
			},
		).toStrictEqual(
			{
				sent: [["Alice's prompt"]],
				earlyStops: 0,
				stops: 1,
				send: null,
			},
		);
	});

	describe("chin readouts", () =>
	{
		const NOW_MS = Date.UTC(2026, 8, 29, 12, 0, 0);
		const CHIN: ComposerState =
		{
			mode:
			{
				id: "acceptEdits",
				label: "Accept edits",
			},
			model: "Opus 5.5",
			modelId: "claude-opus-5-5",
			settingsModelId: "claude-opus-5-5",
			settingsDefault: null,
			availableModels: null,
			fastMode: false,
			fastModeBlocked: null,
			effort:
			{
				id: "xhigh",
				label: "Extra-high",
			},
			usage:
			{
				contextTokens: 190_200,
				contextWindowSize: 1_000_000,
				contextPercent: 19,
				fiveHour:
				{
					usedPercentage: 10,
					resetsAt: NOW_MS / 1000 + 4 * 3600 + 11 * 60,
				},
				weekly:
				{
					usedPercentage: 65,
					resetsAt: NOW_MS / 1000 + 14 * 3600 + 31 * 60,
				},
				updatedAt: new Date(NOW_MS - 3 * 3600 * 1000).toISOString(),
			},
		};

		it("shows the folder, place and branch, the model + effort picker, then the mode chip and the usage ring over the tucked mode trigger, all in upstream's trailing grid", () =>
		{
			vi.useFakeTimers(
				{
					now: NOW_MS,
					toFake: ["Date"],
				},
			);
			const sessionComposer = (madeUp: boolean, menu?: () => ReactNode) => (
				<Composer
					variant="session"
					draftKey="session-alice"
					onSend={() =>
					{
					}}
					chin={CHIN}
					rowFacts={
						<ComposerRowFacts
							facts={
							{
								folder:
								{
									label: "example",
								},
								place:
								{
									label: "Example Terminal",
								},
								branch:
								{
									label: "user/topic",
									madeUp,
								},
							}}
							menus={
							{
								folder: menu,
								place: menu,
								branch: menu,
							}}
						/>
					}
				/>
			);
			const rowFacts = () =>
				Array.from(screen.getByTestId("composer-row-facts").children, (fact) => [
					fact.tagName,
					fact.getAttribute("data-testid"),
					fact.getAttribute("aria-label"),
					fact.getAttribute("title"),
					fact.lastElementChild?.className,
					fact.textContent,
				]);
			const {rerender} = render(sessionComposer(false));
			const chin = document.querySelector('[data-cds="ChatComposerChin"]');
			const labels = Array.from(
				chin?.querySelectorAll("[aria-label], [data-chin-mode], [data-testid=composer-mode-chip]") ?? [],
			).map((element) => element.getAttribute("aria-label") ?? element.textContent);
			const row = chin?.querySelector(":scope > div > div > [data-chin-row]");
			const [leading, facts, chipMarker, trailing] = Array.from(row?.children ?? []);
			const grid = trailing?.firstElementChild;
			const ring = screen.getByRole(
				"button",
				{
					name: /^Usage:/,
				},
			);

			expect(
				{
					labels,
					chin: chin?.className,
					row: [row?.getAttribute("data-size"), row?.getAttribute("data-touch-size"), row?.className],
					leading:
					{
						className: leading?.className,
						children: Array.from(leading?.children ?? [], (child) => child.outerHTML),
					},
					facts: [facts?.getAttribute("data-testid"), facts?.className],
					plainFacts: rowFacts(),
					chipMarker: chipMarker?.outerHTML,
					trailing: trailing?.className,
					controls: Array.from(row?.querySelectorAll("button") ?? [], (button) =>
						button.getAttribute("data-cds"),
					),
					grid: grid?.className,
					gridChildren: Array.from(grid?.children ?? [], (child) => child.className),
					pair: Array.from(grid?.firstElementChild?.children ?? [], (child) => [
						child.className,
						child.firstElementChild?.getAttribute("data-cds") ??
							child.firstElementChild?.getAttribute("data-testid"),
					]),
					mode: document.querySelector("[data-chin-mode]")?.parentElement?.className,
					ringWrapper: ring.closest(".ms-px")?.parentElement === grid,
				},
			).toStrictEqual(
				{
					labels: [
						"Model: Opus 5.5 Extra",
						"Accept editsPermission mode: Accept edits",
						"Accept edits",
						"Usage: Weekly · all models: 65%, Resets Wed 2:31 AM",
					],
					chin: COMPOSER_CHIN_FRAME_CLASS,
					row: ["xs", "", `${COMPOSER_CHIN_ROW_CLASS} justify-between`],
					leading:
					{
						className: "flex items-center self-start",
						children: ['<span aria-hidden="true" class="block h-6 in-data-box-over:hidden"></span>'],
					},
					facts: [
						"composer-row-facts",
						"group/facts flex max-w-max grow-[1000] basis-0 items-center gap-1 @max-[30rem]:has-[~[data-mode-chip]]:gap-0 ms-0.5 touch:ms-1 in-data-box-over:pointer-events-none in-data-box-over:invisible in-data-box-over:absolute in-data-box-over:flex in-data-box-over:w-6",
					],
					plainFacts: [
						[
							"SPAN",
							"composer-row-folder",
							null,
							"example",
							"relative flex max-w-48 overflow-hidden @max-lg:max-w-32 @max-sm:sr-only @max-[30rem]:group-has-[~[data-mode-chip]]/facts:sr-only",
							"example",
						],
						[
							"SPAN",
							"composer-row-environment",
							null,
							"Example Terminal",
							"relative flex max-w-48 overflow-hidden @max-lg:sr-only",
							"Example Terminal",
						],
						[
							"SPAN",
							"composer-row-branch",
							null,
							"user/topic",
							"relative flex max-w-48 overflow-hidden @max-lg:max-w-32 @max-sm:sr-only @max-[30rem]:group-has-[~[data-mode-chip]]/facts:sr-only",
							"user/topic",
						],
					],
					chipMarker: '<span hidden="" data-mode-chip=""></span>',
					trailing:
						"ms-auto flex min-w-0 items-center gap-1 ps-2 [--upstream-text-body:calc(0.8125rem*var(--cds-rem-scale,1))] [--upstream-leading-body:calc(1.25rem*var(--cds-rem-scale,1))] [--cds-pad-md:calc(0.375rem*var(--cds-rem-scale,1))]",
					controls: ["ModelSelector", "Button", "Button"],
					grid: "grid min-w-0 grid-flow-col auto-cols-[minmax(0,max-content)] items-center gap-1",
					gridChildren: ["flex min-w-0 items-center gap-1", "flex shrink-0 ms-px", "sr-only"],
					pair: [
						[
							"flex min-w-14 shrink-[99999] items-center justify-end gap-1 empty:hidden in-data-box-over:min-w-0",
							"ModelSelector",
						],
						["contents", "composer-mode-chip"],
					],
					mode: "pointer-events-none invisible absolute flex w-6",
					ringWrapper: true,
				},
			);

			// With menus each fact is a button; a branch name Claude made up keeps only its icon.
			rerender(sessionComposer(true, () => <span>Menu</span>));
			expect(rowFacts()).toStrictEqual([
				[
					"BUTTON",
					"composer-row-folder",
					"Folder: example",
					null,
					"ms-1.5 flex min-w-0 max-w-48 items-center gap-xs @max-lg:max-w-32 @max-sm:sr-only @max-[30rem]:group-has-[~[data-mode-chip]]/facts:sr-only",
					"example",
				],
				[
					"BUTTON",
					"composer-row-environment",
					"Environment: Example Terminal",
					null,
					"ms-1.5 flex min-w-0 max-w-48 items-center gap-xs @max-[25rem]:sr-only @max-lg:group-has-[~[data-mode-chip]]/facts:sr-only",
					"Example Terminal",
				],
				[
					"BUTTON",
					"composer-row-branch",
					"Branch: user/topic",
					null,
					"ms-1.5 flex min-w-0 max-w-48 items-center gap-xs sr-only!",
					"user/topic",
				],
			]);

			// The full name shows on hover only once its words are cut short.
			const folder = screen.getByTestId("composer-row-folder");
			const whole = hoverTooltip(folder);
			fireEvent.pointerLeave(folder);
			vi.spyOn(folder.lastElementChild!, "scrollWidth", "get").mockReturnValue(200);
			expect([whole, openTooltip(folder).textContent]).toStrictEqual([null, "example"]);
		});

		it("lays the home bar's pickers out as upstream's: model, mode chip, tucked permissions, ring", () =>
		{
			render(
				<Composer
					variant="home"
					draftKey="home-alice"
					onSend={() =>
					{
					}}
					chin={CHIN}
					environment={<span>Alice's project</span>}
				/>,
			);
			const row = screen.getByTestId("environment-bar-row");
			const pickers = row.lastElementChild;
			const model = screen.getByRole(
				"button",
				{
					name: /^Model:/,
				},
			);
			const name = model.firstElementChild?.firstElementChild;
			const SLOT = "flex empty:hidden rounded bg-[var(--epitaxy-transcript-surface,var(--color-surface-1))]";

			expect(
				{
					pickers: pickers?.className,
					order: Array.from(
						pickers?.children ?? [],
						(child) => child.getAttribute("data-testid") ?? child.className,
					),
					modelSlot: screen.getByTestId("environment-bar-model").className,
					modelGroup: Array.from(
						screen.getByTestId("environment-bar-model").children,
						(child) => child.className,
					),
					modelWrapper: model.parentElement?.closest(`[class="${SLOT}"]`) !== null,
					chip: [
						screen.getByTestId("environment-bar-mode-chip").className,
						screen.getByTestId("composer-mode-chip").parentElement ===
							screen.getByTestId("environment-bar-mode-chip"),
					],
					mode: [
						screen.getByTestId("environment-bar-mode").className,
						document.querySelector("[data-chin-mode]")?.parentElement?.className,
					],
					ringSlot: screen
						.getByRole(
							"button",
							{
								name: /^Usage:/,
							},
						)
						.closest(".ms-px")?.parentElement?.className,
					label: model.firstElementChild?.className,
					name: name?.className,
					effort: name?.nextElementSibling?.className,
					collapse: model.getAttribute("data-collapse"),
				},
			).toStrictEqual(
				{
					pickers: "flex grow items-center justify-end gap-x-1",
					order: ["environment-bar-model", "environment-bar-mode-chip", "environment-bar-mode", SLOT],
					modelSlot: "flex items-center gap-1 empty:hidden",
					modelGroup: [SLOT, "flex empty:hidden"],
					modelWrapper: true,
					chip: ["grid grid-cols-[minmax(3.5rem,max-content)]", true],
					mode: [`${SLOT} shrink-0`, "pointer-events-none invisible absolute flex w-6"],
					ringSlot: SLOT,
					label: "flex min-w-0 items-center gap-1",
					name: "text-start whitespace-nowrap supports-[min-width:calc-size(auto,size)]:line-clamp-1 supports-[min-width:calc-size(auto,size)]:break-all supports-[min-width:calc-size(auto,size)]:whitespace-normal supports-[min-width:calc-size(auto,size)]:min-w-[calc-size(max-content,min(size,10ch))]",
					effort: "shrink-0 whitespace-pre text-muted-as-secondary",
					collapse: null,
				},
			);
		});

		it("puts + inside the 44px composer card at its left edge, as upstream does", () =>
		{
			render(
				<Composer
					variant="session"
					draftKey="session-alice"
					onSend={() =>
					{
					}}
					chin={CHIN}
				/>,
			);
			const card = document.querySelector("[data-composer-card]");
			const add = screen.getByRole(
				"button",
				{
					name: "Add",
				},
			);
			expect(
				{
					inCard: card?.contains(add),
					inChin: document.querySelector('[data-cds="ChatComposerChin"]')?.contains(add),
					slot: add
						.closest("[data-composer-add]")
						?.className.split(" ")
						.filter((name) => ["absolute", "left-0"].includes(name)),
					padding: card?.className.split(" ").includes("p-2"),
					part: card?.getAttribute("data-cds-part"),
				},
			).toStrictEqual(
				{
					inCard: true,
					inChin: false,
					slot: ["absolute", "left-0"],
					padding: true,
					part: "composer-card",
				},
			);
		});

		it("inks the Add glyph with upstream's chin icon recipe under a group/btn trigger", () =>
		{
			render(
				<Composer
					variant="session"
					draftKey="session-alice"
					onSend={() =>
					{
					}}
					chin={CHIN}
				/>,
			);
			const add = screen.getByRole(
				"button",
				{
					name: "Add",
				},
			);

			expect(
				{
					lead: add.className.split(" ").slice(0, 2),
					icon: add.querySelector("svg")?.getAttribute("class"),
					box: [
						add.querySelector("svg")?.getAttribute("data-cds"),
						add.querySelector("svg")?.style.fontSize,
						add.querySelector("svg")?.getAttribute("stroke-width"),
					],
				},
			).toStrictEqual(
				{
					lead: ["cds-reset", "group/btn"],
					icon: "lucide lucide-plus text-secondary-control group-hover/btn:text-primary group-aria-pressed/btn:text-upstream-accent group-hover/btn:group-aria-pressed/btn:text-upstream-accent",
					box: ["Icon", "calc(1.25rem * var(--cds-rem-scale, 1))", "1.5"],
				},
			);
		});

		it("uses upstream's card and chin tokens: r14 p8 card, 28px Add and Send, 24px 13/20 chin controls", () =>
		{
			render(
				<Composer
					variant="session"
					draftKey="session-alice"
					onSend={() =>
					{
					}}
					chin={CHIN}
				/>,
			);
			const classes = (element: Element | null | undefined) => element?.getAttribute("class")?.split(" ") ?? [];
			const pick = (element: Element | null | undefined, tokens: readonly string[]) =>
				tokens.filter((name) => classes(element).includes(name));
			const card = document.querySelector("[data-composer-card]");
			const add = screen.getByRole(
				"button",
				{
					name: "Add",
				},
			);
			const textarea = screen.getByRole(
				"textbox",
				{
					name: "Prompt",
				},
			);
			const chin = document.querySelector('[data-cds="ChatComposerChin"] [data-chin-row]');
			const model = screen.getByRole(
				"button",
				{
					name: /^Model:/,
				},
			);
			const ring = screen.getByRole(
				"button",
				{
					name: /^Usage:/,
				},
			);
			const ringSvg = ring.querySelector("svg");

			expect(
				{
					card: pick(card, ["rounded-composer", "p-2", "rounded-card", "p-2.5"]),
					add: pick(add, ["size-7", "h-[var(--cmp-chin-control-h,1.5rem)]", "w-6"]),
					addSlot: pick(add.closest("[data-composer-add]"), ["min-h-7"]),
					send: pick(screen.getByTestId("code-prompt-send"), [
						"[--cds-h-control:var(--cds-h-control--sm)]",
						"size-7",
					]),
					editor:
					{
						padding: pick(textarea, ["py-1", "pl-1"]),
						minHeight: textarea.style.minHeight,
					},
					chin: pick(chin, ["mt-2", "min-h-6", "text-footnote", "text-secondary"]),
					mode: pick(document.querySelector("[data-chin-mode]"), [
						"h-[var(--cmp-chin-control-h,1.5rem)]",
						"px-[var(--cmp-chin-control-px,0.375rem)]",
						"text-secondary-control",
					]),
					model:
					{
						height: pick(model, ["h-[var(--cmp-chin-control-h,1.5rem)]"]),
						parts: Array.from(model.firstElementChild?.children ?? [], (part) => (
						{
							text: part.textContent,
							classes: classes(part),
						})),
					},
					ring:
					{
						height: pick(ring, ["h-[var(--cmp-chin-control-h,1.5rem)]", "aspect-square"]),
						svg: [ringSvg?.getAttribute("width"), ringSvg?.getAttribute("height")],
					},
				},
			).toStrictEqual(
				{
					card: ["rounded-composer", "p-2"],
					add: ["size-7"],
					addSlot: ["min-h-7"],
					send: ["[--cds-h-control:var(--cds-h-control--sm)]"],
					editor:
					{
						padding: ["py-1", "pl-1"],
						minHeight: "28px",
					},
					chin: ["mt-2", "min-h-6", "text-footnote", "text-secondary"],
					mode: [
						"h-[var(--cmp-chin-control-h,1.5rem)]",
						"px-[var(--cmp-chin-control-px,0.375rem)]",
						"text-secondary-control",
					],
					model:
					{
						height: ["h-[var(--cmp-chin-control-h,1.5rem)]"],
						parts: [
							{
								text: "Opus 5.5",
								classes: ["min-w-6", "truncate"],
							},
							{
								text: " Extra",
								classes: ["shrink-0", "whitespace-pre", "text-ink-muted", "ms-1"],
							},
						],
					},
					ring:
					{
						height: ["h-[var(--cmp-chin-control-h,1.5rem)]", "aspect-square"],
						svg: ["14", "14"],
					},
				},
			);
		});

		it("draws the ring arc from the most-used plan limit on upstream's 14/r6 geometry", () =>
		{
			render(
				<Composer
					variant="session"
					draftKey="session-alice"
					onSend={() =>
					{
					}}
					chin={CHIN}
				/>,
			);
			const svg = screen
				.getByRole(
					"button",
					{
						name: /^Usage:/,
					},
				)
				.querySelector("svg");
			const [track, arc] = Array.from(svg?.querySelectorAll("circle") ?? []);

			expect(
				{
					viewBox: svg?.getAttribute("viewBox"),
					track: [
						track?.getAttribute("r"),
						track?.getAttribute("stroke"),
						track?.hasAttribute("data-ring-track"),
					],
					arcMarked: arc?.hasAttribute("data-ring-arc"),
					arc:
					{
						r: arc?.getAttribute("r"),
						stroke: arc?.getAttribute("stroke"),
						dasharray: arc?.getAttribute("stroke-dasharray"),
						dashoffset: Number(arc?.getAttribute("stroke-dashoffset")).toFixed(4),
						transition: arc?.getAttribute("class"),
					},
				},
			).toStrictEqual(
				{
					viewBox: "0 0 14 14",
					track: ["6", "var(--color-alpha-3)", true],
					arcMarked: true,
					arc:
					{
						r: "6",
						stroke: "var(--color-fill-accent)",
						dasharray: "37.699",
						dashoffset: (0.35 * 37.699).toFixed(4),
						transition: "transition-[stroke-dashoffset] duration-300",
					},
				},
			);
		});

		it.each([
			{
				limit: "the week at 74%",
				limits:
				{
					weekly:
					{
						...CHIN.usage!.weekly!,
						usedPercentage: 74,
					},
				},
				stroke: "var(--color-fill-accent)",
			},
			{
				limit: "the week at 75%",
				limits:
				{
					weekly:
					{
						...CHIN.usage!.weekly!,
						usedPercentage: 75,
					},
				},
				stroke: "var(--color-usage-warning)",
			},
			{
				limit: "the week at 90%",
				limits:
				{
					weekly:
					{
						...CHIN.usage!.weekly!,
						usedPercentage: 90,
					},
				},
				stroke: "var(--color-usage-danger)",
			},
			{
				limit: "a lone model row at 60% the server calls critical",
				limits:
				{
					fiveHour: null,
					weekly: null,
					scoped: [
						{
							key: "weekly_scoped-1",
							kind: "weekly_scoped",
							label: "Weekly · Fable",
							usedPercentage: 60,
							severity: "critical",
							resetsAt: null,
							modelScope: "Fable",
							surfaceScope: undefined,
						},
					],
				},
				stroke: "var(--color-usage-danger)",
			},
		])("colours the arc $stroke for $limit", ({limits, stroke}) =>
		{
			const usage =
			{
				...CHIN.usage!,
				...limits,
			};
			render(
				<Composer
					variant="session"
					draftKey="session-alice"
					onSend={() =>
					{
					}}
					chin={
					{
						...CHIN,
						usage,
					}}
				/>,
			);
			expect(document.querySelector("[data-ring-arc]")?.getAttribute("stroke")).toBe(stroke);
		});

		it("rings the context window in upstream's context mode when there are no plan windows", () =>
		{
			render(
				<Composer
					variant="session"
					draftKey="session-alice"
					onSend={() =>
					{
					}}
					chin={
					{
						...CHIN,
						usage:
						{
							contextTokens: 800_000,
							contextWindowSize: 1_000_000,
							contextPercent: 80,
							fiveHour: null,
							weekly: null,
							updatedAt: new Date(NOW_MS).toISOString(),
						},
					}}
				/>,
			);
			const arc = document.querySelector("[data-ring-arc]");
			expect(
				{
					name: screen
						.getByRole(
							"button",
							{
								name: /^Usage/,
							},
						)
						.getAttribute("aria-label"),
					stroke: arc?.getAttribute("stroke"),
					dashoffset: Number(arc?.getAttribute("stroke-dashoffset")).toFixed(4),
				},
			).toStrictEqual(
				{
					name: "Usage: Context 800K / 1M (80%)",
					stroke: "var(--color-usage-warning)",
					dashoffset: (0.2 * 37.699).toFixed(4),
				},
			);
		});

		const renderWithAccount = (planDetail?: string) =>
		{
			const queryClient = new QueryClient();
			queryClient.setQueryData(
				localAccountQueryOptions.queryKey,
				{
					name: "Craig",
					firstName: "Craig",
					initial: "C",
					...(planDetail === undefined
						? {}
						:
							{
								planDetail,
							}),
				},
			);
			render(
				<QueryClientProvider client={queryClient}>
					<Composer
						variant="session"
						draftKey="session-alice"
						onSend={() =>
						{
						}}
						chin={CHIN}
					/>
				</QueryClientProvider>,
			);
		};

		it("opens upstream's 2026-10-20 usage popover: plan header, Session limit and weekly meters, no context window", async () =>
		{
			vi.useFakeTimers(
				{
					now: NOW_MS,
					toFake: ["Date"],
				},
			);
			renderWithAccount("Max (20x)");

			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: /^Usage:/,
					},
				),
			);
			const dialog = await screen.findByRole("dialog");
			const group = within(dialog).getByRole(
				"group",
				{
					name: "Usage limits",
				},
			);
			const meters = within(group).getAllByRole("meter");

			expect(
				{
					title: dialog.querySelector("h2.sr-only")?.textContent,
					header: dialog.querySelector("[data-usage-popover-header] > span")?.textContent,
					context: dialog.textContent.includes("Context window"),
					updated: dialog.textContent.includes("Last updated"),
					breakdown: within(dialog).queryByRole(
						"button",
						{
							name: "See detailed breakdown",
						},
					),
					rows: Array.from(group.querySelectorAll("[data-usage-row]"), (row) =>
						[row.children[0], ...Array.from(row.children[1]?.children ?? [])]
							.map((cell) => cell?.textContent)
							.join(" | "),
					),
					percentsHidden: Array.from(
						group.querySelectorAll("[data-usage-row] [aria-hidden=true]"),
						(cell) => cell.textContent,
					),
					meters: meters.map((meter) => (
					{
						now: meter.getAttribute("aria-valuenow"),
						text: meter.getAttribute("aria-valuetext"),
						label: document.getElementById(meter.getAttribute("aria-labelledby") ?? "")?.textContent,
						description: document.getElementById(meter.getAttribute("aria-describedby") ?? "")?.textContent,
						track: meter.classList.contains("bg-upstream-accent-pressed"),
						fill: (meter.firstElementChild as HTMLElement | null)?.style.transform,
					})),
					popup: [...dialog.classList].filter((name) => /^(?:w-|p-|text-\[|text-body$)/.test(name)),
					sideOffset: dialog.parentElement?.getAttribute("data-side-offset"),
					usageBars: [...dialog.querySelectorAll<HTMLElement>("[data-usage-bars]")].map((bars) => (
					{
						surface: bars.dataset["usageBars"],
						className: bars.className,
						parent: bars.parentElement?.className,
						crossfade: bars.hasAttribute("data-usage-bars-crossfade"),
						header: bars.querySelector("[data-usage-popover-header]") !== null,
						group: bars.contains(group),
					})),
				},
			).toStrictEqual(
				{
					title: "Usage",
					header: "Plan usage limits · Max (20x)",
					context: false,
					updated: false,
					breakdown: null,
					rows: ["Session limit | Resets at 4:11 PM | 10%", "Weekly · all models | Resets Wed 2:31 AM | 65%"],
					percentsHidden: ["10%", "65%"],
					meters: [
						{
							now: "10",
							text: "10% used",
							label: "Session limit",
							description: "Resets at 4:11 PM",
							track: true,
							fill: "translateX(calc(var(--_meter-dir, -1) * (100% - min(100%, max(10.0%, 4px)))))",
						},
						{
							now: "65",
							text: "65% used",
							label: "Weekly · all models",
							description: "Resets Wed 2:31 AM",
							track: true,
							fill: "translateX(calc(var(--_meter-dir, -1) * (100% - min(100%, max(65.0%, 4px)))))",
						},
					],
					popup: ["w-[360px]", "p-0", "text-body"],
					sideOffset: "8",
					usageBars: [
						{
							surface: "popover",
							className: "contents",
							parent: "flex flex-col py-1.5",
							crossfade: true,
							header: true,
							group: true,
						},
					],
				},
			);
		});

		it("drops the plan from the usage popover header when the plan is unknown", async () =>
		{
			renderWithAccount();

			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: /^Usage:/,
					},
				),
			);
			const dialog = await screen.findByRole("dialog");

			expect(dialog.querySelector("[data-usage-popover-header] > span")?.textContent).toBe("Plan usage limits");
		});

		it("tints the usage popover's meter tracks and fills by severity with the inset ring", async () =>
		{
			const usage = CHIN.usage &&
			{
				...CHIN.usage,
				fiveHour:
				{
					...CHIN.usage.fiveHour!,
					usedPercentage: 80,
				},
				weekly:
				{
					...CHIN.usage.weekly!,
					usedPercentage: 95,
				},
			};
			render(
				<QueryClientProvider client={new QueryClient()}>
					<Composer
						variant="session"
						draftKey="session-alice"
						onSend={() =>
						{
						}}
						chin={
						{
							...CHIN,
							usage,
						}}
					/>
				</QueryClientProvider>,
			);

			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: /^Usage:/,
					},
				),
			);
			const dialog = await screen.findByRole("dialog");

			expect(
				within(dialog)
					.getAllByRole("meter")
					.map((meter) => (
					{
						variant: meter.getAttribute("data-variant"),
						track: [...meter.classList].filter((name) => name.startsWith("bg-")),
						ring: meter.style.boxShadow,
						fill: [...(meter.firstElementChild?.classList ?? [])].filter((name) => name.startsWith("bg-")),
					})),
			).toStrictEqual([
				{
					variant: "warning",
					track: ["bg-usage-track-warning"],
					ring: "inset 0 0 0 1px var(--color-alpha-1)",
					fill: ["bg-usage-warning"],
				},
				{
					variant: "danger",
					track: ["bg-usage-track-danger"],
					ring: "inset 0 0 0 1px var(--color-alpha-1)",
					fill: ["bg-usage-danger"],
				},
			]);
		});

		it("lists the model family's cached weekly row after the week, captioned while unused and coloured by the server's severity", async () =>
		{
			vi.useFakeTimers(
				{
					now: NOW_MS,
					toFake: ["Date"],
				},
			);
			render(
				<QueryClientProvider client={new QueryClient()}>
					<Composer
						variant="session"
						draftKey="session-alice"
						onSend={() =>
						{
						}}
						chin={
						{
							...CHIN,
							usage: CHIN.usage &&
							{
								...CHIN.usage,
								scoped: [
									{
										key: "weekly_scoped-1",
										kind: "weekly_scoped",
										label: "Weekly · Fable",
										usedPercentage: 0,
										severity: "normal",
										resetsAt: null,
										modelScope: "Fable",
										surfaceScope: undefined,
									},
									{
										key: "weekly_scoped-2",
										kind: "weekly_scoped",
										label: "Weekly · Opus",
										usedPercentage: 60,
										severity: "warning",
										resetsAt: NOW_MS / 1000 - 60,
										modelScope: "Opus",
										surfaceScope: undefined,
									},
								],
							},
						}}
					/>
				</QueryClientProvider>,
			);

			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: /^Usage:/,
					},
				),
			);
			const group = within(await screen.findByRole("dialog")).getByRole(
				"group",
				{
					name: "Usage limits",
				},
			);

			const meters = within(group).getAllByRole("meter");
			expect(
				Array.from(group.querySelectorAll("[data-usage-row]"), (row, index) => (
				{
					row: [row.children[0], ...Array.from(row.children[1]?.children ?? [])]
						.map((cell) => cell?.textContent)
						.join(" | "),
					variant: meters[index]?.getAttribute("data-variant"),
				})),
			).toStrictEqual([
				{
					row: "Session limit | Resets at 4:11 PM | 10%",
					variant: "accent",
				},
				{
					row: "Weekly · all models | Resets Wed 2:31 AM | 65%",
					variant: "accent",
				},
				{
					row: "Weekly · Fable | You haven’t used Fable yet | 0%",
					variant: "accent",
				},
				{
					row: "Weekly · Opus | You haven’t used Opus yet | 60%",
					variant: "warning",
				},
			]);
		});

		it("previews the most-used limit and its reset in a two-row tooltip on the ring", () =>
		{
			vi.useFakeTimers(
				{
					now: NOW_MS,
				},
			);
			render(
				<Composer
					variant="session"
					draftKey="session-alice"
					onSend={() =>
					{
					}}
					chin={CHIN}
				/>,
			);
			fireEvent.pointerEnter(
				screen.getByRole(
					"button",
					{
						name: /^Usage:/,
					},
				),
			);
			act(() =>
			{
				vi.advanceTimersByTime(400);
			});

			expect(screen.getByRole("tooltip").textContent.split("\n")).toStrictEqual([
				"Weekly · all models: 65%",
				"Resets Wed 2:31 AM",
			]);
		});

		it("hides the ring's tooltip while the usage popover is open", () =>
		{
			vi.useFakeTimers(
				{
					now: NOW_MS,
				},
			);
			renderWithAccount();
			const ring = screen.getByRole(
				"button",
				{
					name: /^Usage:/,
				},
			);

			fireEvent.click(ring);
			fireEvent.pointerEnter(ring);
			act(() =>
			{
				ring.focus();
			});
			act(() =>
			{
				vi.advanceTimersByTime(400);
			});

			expect(
				{
					expanded: ring.getAttribute("aria-expanded"),
					tooltip: screen.queryByRole("tooltip"),
				},
			).toStrictEqual(
				{
					expanded: "true",
					tooltip: null,
				},
			);
		});

		it("links the usage popover header's See all button to Settings › Usage", async () =>
		{
			renderWithAccount("Max (20x)");

			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: /^Usage:/,
					},
				),
			);
			const dialog = await screen.findByRole("dialog");
			const link = within(dialog).getByRole(
				"link",
				{
					name: "See all usage in Settings",
				},
			);
			const group = within(dialog).getByRole(
				"group",
				{
					name: "Usage limits",
				},
			);

			expect(
				{
					href: link.getAttribute("href"),
					text: link.textContent,
					link: link.className,
					children: Array.from(link.childNodes, (node) => node.nodeName),
					icon: link.querySelector("svg")?.getAttribute("class"),
					oldLink: within(dialog).queryByRole(
						"link",
						{
							name: "View usage in Settings",
						},
					),
					header: dialog.querySelector("[data-usage-popover-header] > span")?.className,
					resets: Array.from(
						group.querySelectorAll("[data-usage-row] > span:last-child"),
						(span) => span.className,
					),
					group: group.className,
					groupChildren: Array.from(group.children, (child) => child.className),
					rows: group.firstElementChild?.querySelectorAll(":scope > div > [data-usage-row]").length,
					className: dialog.className.match(/rounded-\S+|max-h-\S+|overflow-\S+/g),
					body: dialog.firstElementChild?.className,
				},
			).toStrictEqual(
				{
					href: "#settings/usage",
					text: "See all",
					link: "-me-1 inline-flex h-5 items-center gap-1 rounded-r4 px-1.5 text-[12px]/[15px] text-primary outline-none hover:bg-alpha-1 focus-visible:bg-alpha-1",
					children: ["#text", "svg"],
					icon: "lucide lucide-arrow-right -me-1 size-3 rtl:-scale-x-100",
					oldLink: null,
					header: "text-[12px]/[15px] text-muted-as-secondary",
					resets: [
						"ms-auto flex items-baseline gap-1.5 tabular-nums text-muted-as-secondary",
						"ms-auto flex items-baseline gap-1.5 tabular-nums text-muted-as-secondary",
					],
					group: "flex flex-col gap-1.5",
					groupChildren: ["flex flex-col gap-2 px-3 pb-1"],
					rows: 2,
					className: ["max-h-[min(var(--available-height),640px)]", "rounded-r7"],
					body: POPOVER_SCROLL_BODY_CLASS,
				},
			);

			fireEvent.click(link);
			await waitFor(() =>
			{
				expect(screen.queryByRole("dialog")).toBeNull();
			});
		});

		it("inserts a slash from the Add menu", async () =>
		{
			const queryClient = new QueryClient();
			queryClient.setQueryData(customizeMcpServersQueryOptions.queryKey, []);
			render(
				<QueryClientProvider client={queryClient}>
					<Composer
						variant="session"
						draftKey="session-alice"
						onSend={() =>
						{
						}}
						chin={CHIN}
					/>
				</QueryClientProvider>,
			);

			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Add",
					},
				),
			);
			fireEvent.click(
				await screen.findByRole(
					"menuitem",
					{
						name: "Slash commands",
					},
				),
			);

			expect(
				screen.getByRole<HTMLTextAreaElement>(
					"textbox",
					{
						name: "Prompt",
					},
				).value,
			).toBe("/");
		});

		it("renders an empty chin without chin state", () =>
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
			const row = document.querySelector('[data-cds="ChatComposerChin"] [data-chin-row]');
			expect(
				{
					row: row?.className,
					children: row?.childElementCount,
				},
			).toStrictEqual(
				{
					row: `${COMPOSER_CHIN_ROW_CLASS} @max-[24rem]:px-0 justify-center`,
					children: 0,
				},
			);
		});
	});

	describe("taking a cancelled steer back", () =>
	{
		it("puts the text in an empty composer and focuses it", () =>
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
			const textarea = screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Prompt",
				},
			);
			let delivered = false;
			act(() =>
			{
				delivered = requestComposerTakeBack("session-alice", "Alice's steer");
			});
			expect(
				{
					delivered,
					other: requestComposerTakeBack("session-bob", "Bob's steer"),
					value: textarea.value,
					focused: document.activeElement === textarea,
				},
			).toStrictEqual(
				{
					delivered: true,
					other: false,
					value: "Alice's steer",
					focused: true,
				},
			);
		});

		it("merges the steer ahead of a draft, as upstream's local take-back does", () =>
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
						value: "Carol's draft",
					},
				},
			);
			act(() =>
			{
				requestComposerTakeBack("session-alice", "Alice's steer");
			});
			expect(textarea.value).toBe("Alice's steer\n\nCarol's draft");
		});
	});

	describe("refilling a rejected send", () =>
	{
		it("puts the rejected prompt in an empty composer and focuses it", () =>
		{
			render(
				<Composer
					variant="session"
					draftKey="s1"
					onSend={() =>
					{
					}}
				/>,
			);
			const textarea = screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Prompt",
				},
			);
			let refilled = false;
			act(() =>
			{
				refilled = refillComposer("s1", "hi");
			});
			expect(
				{
					refilled,
					other: refillComposer("session-bob", "Bob's prompt"),
					value: textarea.value,
					focused: document.activeElement === textarea,
				},
			).toStrictEqual(
				{
					refilled: true,
					other: false,
					value: "hi",
					focused: true,
				},
			);
		});

		it("keeps text typed while the send was in flight below the rejected prompt", () =>
		{
			render(
				<Composer
					variant="session"
					draftKey="s1"
					onSend={() =>
					{
					}}
				/>,
			);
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
						value: "new",
					},
				},
			);
			act(() =>
			{
				refillComposer("s1", "hi");
			});
			expect(textarea.value).toBe("hi\n\nnew");
		});
	});

	describe("refocus when the draft empties", () =>
	{
		function mountWithOutside(outside: string, draftKey = "s1")
		{
			const host = document.createElement("div");
			host.innerHTML = outside;
			document.body.append(host);
			const view = render(
				<Composer
					variant="session"
					draftKey={draftKey}
					onSend={() =>
					{
					}}
				/>,
			);
			const textarea = screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Prompt",
				},
			);
			const focusOutside = () =>
			{
				const target = host.querySelector<HTMLElement>("#outside");
				if (target === null) throw new Error("no #outside");
				target.focus();
			};
			return {
				...view,
				host,
				textarea,
				focusOutside,
			};
		}

		function type(textarea: HTMLTextAreaElement, value: string): void
		{
			fireEvent.change(
				textarea,
				{
					target:
					{
						value,
					},
				},
			);
		}

		afterEach(() =>
		{
			document.body.innerHTML = "";
		});

		it("takes focus back from a link when a send clears the draft", () =>
		{
			const {textarea, focusOutside} = mountWithOutside('<a id="outside" href="#x">x</a>');
			type(textarea, "hi");
			focusOutside();
			act(() =>
			{
				submitComposer("s1");
			});
			expect(
				{
					value: textarea.value,
					focused: document.activeElement === textarea,
				},
			).toStrictEqual(
				{
					value: "",
					focused: true,
				},
			);
		});

		it("leaves focus in an open menu", () =>
		{
			const {textarea, focusOutside} = mountWithOutside('<div role="menu"><button id="outside">x</button></div>');
			type(textarea, "hi");
			focusOutside();
			act(() =>
			{
				submitComposer("s1");
			});
			expect(
				{
					focused: document.activeElement === textarea,
				},
			).toStrictEqual(
				{
					focused: false,
				},
			);
		});

		it("leaves focus in another input", () =>
		{
			const {textarea, focusOutside} = mountWithOutside('<input id="outside">');
			type(textarea, "hi");
			focusOutside();
			act(() =>
			{
				submitComposer("s1");
			});
			expect(
				{
					focused: document.activeElement === textarea,
				},
			).toStrictEqual(
				{
					focused: false,
				},
			);
		});

		it("does not move focus when the draft changes but stays non-empty", () =>
		{
			const {textarea, focusOutside} = mountWithOutside('<a id="outside" href="#x">x</a>');
			focusOutside();
			type(textarea, "hi");
			expect(
				{
					focused: document.activeElement === textarea,
				},
			).toStrictEqual(
				{
					focused: false,
				},
			);
		});

		it("takes focus back when a send held for an upload lands after focus moved", async () =>
		{
			const {textarea, focusOutside} = mountWithOutside('<a id="outside" href="#x">x</a>');
			type(textarea, "hi");
			let id: string | undefined;
			act(() =>
			{
				id = attachPendingUpload(
					"s1",
					{
						kind: "image",
						name: "shot.png",
						previewUrl: "blob:shot",
					},
				);
			});
			if (id === undefined) throw new Error("no pending chip");
			const pendingId = id;
			act(() =>
			{
				submitComposer("s1");
			});
			focusOutside();
			await act(async () =>
			{
				resolvePendingUpload(
					"s1",
					pendingId,
					{
						kind: "image",
						path: "/tmp/shot.png",
						name: "shot.png",
					},
				);
				await Promise.resolve();
			});
			await waitFor(() =>
			{
				expect(textarea.value).toBe("");
			});
			expect(
				{
					focused: document.activeElement === textarea,
				},
			).toStrictEqual(
				{
					focused: true,
				},
			);
		});

		function rerenderKey(view: ReturnType<typeof mountWithOutside>, draftKey: string): void
		{
			view.rerender(
				<Composer
					variant="session"
					draftKey={draftKey}
					onSend={() =>
					{
					}}
				/>,
			);
		}

		it("a draft-key switch leaves focus in another input", () =>
		{
			const view = mountWithOutside('<input id="outside">');
			type(view.textarea, "x");
			view.focusOutside();
			rerenderKey(view, "s2");
			expect(
				{
					focusedId: document.activeElement?.id,
				},
			).toStrictEqual(
				{
					focusedId: "outside",
				},
			);
		});

		it("a draft-key switch leaves focus in a listbox", () =>
		{
			const view = mountWithOutside('<div role="listbox"><div id="outside" tabindex="-1">x</div></div>');
			view.focusOutside();
			rerenderKey(view, "s2");
			expect(
				{
					focusedId: document.activeElement?.id,
				},
			).toStrictEqual(
				{
					focusedId: "outside",
				},
			);
		});

		it("a draft-key switch on a touch screen leaves focus alone", () =>
		{
			vi.stubGlobal("matchMedia", (query: string) => (
			{
				matches: query === "(pointer: coarse)",
				media: query,
				onchange: null,
				addEventListener: () =>
				{
				},
				removeEventListener: () =>
				{
				},
				addListener: () =>
				{
				},
				removeListener: () =>
				{
				},
				dispatchEvent: () => false,
			}));
			Object.defineProperty(
				navigator,
				"maxTouchPoints",
				{
					configurable: true,
					value: 1,
				},
			);
			try
			{
				// Leaving a non-empty draft for an empty one is a swap, not an emptying change, so nothing refocuses.
				const view = mountWithOutside('<a id="outside" href="#x">x</a>');
				type(view.textarea, "x");
				view.focusOutside();
				rerenderKey(view, "s2");
				expect(
					{
						focusedId: document.activeElement?.id,
					},
				).toStrictEqual(
					{
						focusedId: "outside",
					},
				);
			}
			finally
			{
				Reflect.deleteProperty(navigator, "maxTouchPoints");
				vi.unstubAllGlobals();
			}
		});

		it("a draft-key switch takes focus from a link", () =>
		{
			const view = mountWithOutside('<a id="outside" href="#x">x</a>');
			view.focusOutside();
			rerenderKey(view, "s2");
			expect(
				{
					focused: document.activeElement === view.textarea,
				},
			).toStrictEqual(
				{
					focused: true,
				},
			);
		});
	});

	describe("send face focus handoff", () =>
	{
		type Props =
		{
			onSend?: (prompt: string) => void;
			onStop?: (() => void) | undefined;
			onCancel?: () => void;
			isStreaming?: boolean;
			disabled?: boolean;
			stopAskedAt?: number | null;
		};

		function ui(props: Props)
		{
			return (
				<div>
					<button type="button" id="outside">
						outside
					</button>
					<Composer
						variant="session"
						draftKey="handoff"
						onSend={
							props.onSend ??
							(() =>
							{
							})
						}
						{...(props.onStop === undefined
							? {}
							:
								{
									onStop: props.onStop,
								})}
						{...(props.onCancel === undefined
							? {}
							:
								{
									onCancel: props.onCancel,
								})}
						isStreaming={props.isStreaming ?? false}
						disabled={props.disabled ?? false}
						stopAskedAt={props.stopAskedAt ?? null}
					/>
				</div>
			);
		}

		function textbox(): HTMLTextAreaElement
		{
			return screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Prompt",
				},
			);
		}

		function type(value: string): void
		{
			fireEvent.change(
				textbox(),
				{
					target:
					{
						value,
					},
				},
			);
		}

		function keyActivate(button: HTMLElement): void
		{
			button.focus();
			fireEvent.keyDown(
				button,
				{
					key: "Enter",
				},
			);
			fireEvent.click(button);
		}

		function pointerActivate(button: HTMLElement): void
		{
			fireEvent.pointerDown(button);
			button.focus();
			fireEvent.click(button);
		}

		function pressEnter(): void
		{
			fireEvent.keyDown(
				textbox(),
				{
					key: "Enter",
				},
			);
		}

		afterEach(() =>
		{
			// Release any Enter guard a handoff left armed on the document.
			fireEvent.keyDown(
				document,
				{
					key: "Escape",
				},
			);
		});

		function sendGoesUnusable(focusSend: (send: HTMLElement) => void)
		{
			const sent: string[] = [];
			const onSend = (prompt: string) =>
			{
				sent.push(prompt);
			};
			const {rerender} = render(
				ui(
					{
						onSend,
					},
				),
			);
			type("hi");
			const send = screen.getByRole(
				"button",
				{
					name: "Send",
				},
			);
			const wrapper = send.parentElement;
			focusSend(send);
			rerender(
				ui(
					{
						onSend,
						disabled: true,
					},
				),
			);
			rerender(
				ui(
					{
						onSend,
					},
				),
			);
			const focused = document.activeElement === textbox();
			pressEnter();
			return {
				wrapper: `${wrapper?.tagName}.${wrapper?.className}`,
				focused,
				sent,
			};
		}

		it("keeps the editor focused on a mouse press of the Send, Stop and nested Stop faces, in tab order, and runs Send and Stop on click", () =>
		{
			const activated: string[] = [];
			function press(testId: string)
			{
				textbox().focus();
				const face = screen.getByTestId(testId);
				const prevented = !fireEvent.mouseDown(face);
				return {
					prevented,
					focused: document.activeElement === textbox(),
					tabIndex: face.tabIndex,
					tooltipTrigger: tooltipTrigger(face),
				};
			}
			/** The tooltip's trigger around a face: upstream's own flex box, which takes the pointer a disabled face lets through. */
			function tooltipTrigger(face: HTMLElement)
			{
				const trigger = face.closest("[data-base-ui-tooltip-trigger]");
				return `${trigger?.tagName}.${trigger?.className}`;
			}
			const onSend = (prompt: string) =>
			{
				activated.push(prompt);
			};
			const {rerender, unmount} = render(
				ui(
					{
						onSend,
					},
				),
			);
			type("hi");
			const sendPress = press("code-prompt-send");
			rerender(
				ui(
					{
						onSend,
						disabled: true,
					},
				),
			);
			const blockedSend = screen.getByTestId("code-prompt-send");
			const blockedTrigger = blockedSend.closest("[data-base-ui-tooltip-trigger]")!;
			const blocked =
			{
				disabled: blockedSend.hasAttribute("disabled"),
				tooltipTrigger: tooltipTrigger(blockedSend),
				tooltip: openTooltip(blockedTrigger).textContent,
			};
			fireEvent.pointerLeave(blockedTrigger);
			rerender(
				ui(
					{
						onSend,
					},
				),
			);
			fireEvent.click(screen.getByTestId("code-prompt-send"));
			unmount();
			const running = render(
				ui(
					{
						onStop: () =>
						{
							activated.push("stop");
						},
					},
				),
			);
			const stopPress = press("code-prompt-stop");
			fireEvent.click(screen.getByTestId("code-prompt-stop"));
			running.unmount();
			render(
				<Composer
					variant="session"
					draftKey="handoff-nested"
					onSend={() =>
					{
					}}
					nestedStop={
					{
						label: "Stop background agents",
						stopping: false,
						stoppingLabel: "Stopping",
						onStop: () =>
						{
						},
					}}
				/>,
			);
			const nestedPress = press("code-prompt-stop-nested");
			const kept =
			{
				prevented: true,
				focused: true,
				tabIndex: 0,
				tooltipTrigger: "DIV.flex",
			};
			expect(
				{
					blocked,
					sendPress,
					stopPress,
					nestedPress,
					activated,
				},
			).toStrictEqual(
				{
					blocked:
					{
						disabled: true,
						tooltipTrigger: "DIV.flex",
						tooltip: "SendEnter",
					},
					sendPress: kept,
					stopPress: kept,
					nestedPress: kept,
					activated: ["hi", "stop"],
				},
			);
		});

		it("hands a keyboard-focused Send that goes unusable to the editor and swallows the Enter that follows", () =>
		{
			expect(
				sendGoesUnusable((send) =>
				{
					send.focus();
				}),
			).toStrictEqual(
				{
					wrapper: "SPAN.contents",
					focused: true,
					sent: [],
				},
			);
		});

		it("leaves a pointer-focused Send alone and arms no Enter guard", () =>
		{
			expect(
				sendGoesUnusable((send) =>
				{
					fireEvent.pointerDown(send);
					send.focus();
				}),
			).toStrictEqual(
				{
					wrapper: "SPAN.contents",
					focused: false,
					sent: ["hi"],
				},
			);
		});

		it("hands a keyboard steer to the editor as Send gives way to Stop", () =>
		{
			const sent: string[] = [];
			render(
				ui(
					{
						onStop: () =>
						{
						},
						onSend: (prompt) =>
						{
							sent.push(prompt);
						},
					},
				),
			);
			type("steer");
			keyActivate(
				screen.getByRole(
					"button",
					{
						name: "Send",
					},
				),
			);
			expect(
				{
					focused: document.activeElement === textbox(),
					sent,
					leavingInert: screen.getByTestId("code-prompt-send").closest("[inert]") !== null,
				},
			).toStrictEqual(
				{
					focused: true,
					sent: ["steer"],
					leavingInert: true,
				},
			);
		});

		it("hands a keyboard-activated Stop to the editor when the turn stops", () =>
		{
			const stops: string[] = [];
			const onStop = () =>
			{
				stops.push("stop");
			};
			const {rerender} = render(
				ui(
					{
						onStop,
					},
				),
			);
			keyActivate(screen.getByTestId("code-prompt-stop"));
			rerender(ui({}));
			expect(
				{
					stops,
					focused: document.activeElement === textbox(),
				},
			).toStrictEqual(
				{
					stops: ["stop"],
					focused: true,
				},
			);
		});

		it("hands off after an Esc ask the host reports", () =>
		{
			const {rerender} = render(
				ui(
					{
						onStop: () =>
						{
						},
					},
				),
			);
			const stop = screen.getByTestId("code-prompt-stop");
			stop.focus();
			fireEvent.keyDown(
				stop,
				{
					key: "Escape",
				},
			);
			rerender(
				ui(
					{
						stopAskedAt: Date.now(),
					},
				),
			);
			expect(
				{
					focused: document.activeElement === textbox(),
				},
			).toStrictEqual(
				{
					focused: true,
				},
			);
		});

		it("keeps focus put when the turn ends on its own", () =>
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
				},
			);
			const {rerender} = render(
				ui(
					{
						onStop: () =>
						{
						},
					},
				),
			);
			const stop = screen.getByTestId("code-prompt-stop");
			stop.focus();
			fireEvent.keyDown(
				stop,
				{
					key: "Tab",
				},
			);
			vi.advanceTimersByTime(2000);
			rerender(ui({}));
			expect(
				{
					focused: document.activeElement === textbox(),
				},
			).toStrictEqual(
				{
					focused: false,
				},
			);
		});

		it("leaves a pointer-activated Stop alone", () =>
		{
			const {rerender} = render(
				ui(
					{
						onStop: () =>
						{
						},
					},
				),
			);
			pointerActivate(screen.getByTestId("code-prompt-stop"));
			rerender(ui({}));
			expect(
				{
					focused: document.activeElement === textbox(),
				},
			).toStrictEqual(
				{
					focused: false,
				},
			);
		});

		it("does not take focus when a streamed turn ends", () =>
		{
			const {rerender} = render(
				ui(
					{
						isStreaming: true,
						onCancel: () =>
						{
						},
					},
				),
			);
			const outside = document.getElementById("outside");
			outside?.focus();
			rerender(ui({}));
			expect(
				{
					focusedId: document.activeElement?.id,
				},
			).toStrictEqual(
				{
					focusedId: "outside",
				},
			);
		});

		function stopWhileDisabled(waitMs: number, between?: () => void): boolean
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
				},
			);
			const {rerender} = render(
				ui(
					{
						onStop: () =>
						{
						},
						disabled: true,
					},
				),
			);
			keyActivate(screen.getByTestId("code-prompt-stop"));
			rerender(
				ui(
					{
						disabled: true,
					},
				),
			);
			act(() =>
			{
				vi.advanceTimersByTime(waitMs);
			});
			between?.();
			rerender(ui({}));
			return document.activeElement === textbox();
		}

		it("lands a handoff once the disabled editor re-enables within a second", () =>
		{
			expect(
				{
					focused: stopWhileDisabled(400),
				},
			).toStrictEqual(
				{
					focused: true,
				},
			);
		});

		it("drops a handoff the editor re-enables too late for", () =>
		{
			expect(
				{
					focused: stopWhileDisabled(1200),
				},
			).toStrictEqual(
				{
					focused: false,
				},
			);
		});

		it("drops a handoff after a pointerdown", () =>
		{
			expect(
				{
					focused: stopWhileDisabled(100, () =>
					{
						fireEvent.pointerDown(document.body);
					}),
				},
			).toStrictEqual(
				{
					focused: false,
				},
			);
		});
	});
});
