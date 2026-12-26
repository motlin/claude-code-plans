// @vitest-environment jsdom

import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {renderToString} from "react-dom/server";
import {actAndSettle} from "./act-and-settle";
import type {ReactNode} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import
{
	AssistantMessageActions,
	QuoteCopyAction,
	SideChatAnswerActions,
	StepActions,
	UserMessageActions,
	WaitingMessageActions,
} from "../src/components/message-actions";
import {CDS_BUTTON_DISABLED, CDS_ICON_ONLY_DISABLED} from "../src/components/ui/cds-button-disabled";
import {type TranscriptActions, TranscriptActionsContext} from "../src/components/transcript-actions-context";
import {toggleUserChapterAt} from "../src/lib/chapter-store";
import {writeClipboardText} from "../src/lib/clipboard";
import {PanelsOff} from "./fizzy-lake-off";

vi.mock("../src/lib/clipboard", () => (
{
	writeClipboardText: vi.fn<typeof import("../src/lib/clipboard").writeClipboardText>(async () =>
		Promise.resolve(true),
	),
}));

const MESSAGE =
{
	sessionId: "session-alice",
	uuid: "message-1",
};
const TIMESTAMP = "2026-09-30T08:00:00.000Z";

beforeEach(() =>
{
	vi.useFakeTimers(
		{
			toFake: ["setTimeout", "clearTimeout", "Date"],
		},
	);
	vi.setSystemTime(new Date("2026-09-30T18:00:00.000Z"));
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

function withActions(actions: TranscriptActions, children: ReactNode)
{
	return <TranscriptActionsContext.Provider value={actions}>{children}</TranscriptActionsContext.Provider>;
}

/** The bar's controls in document order: each button's aria-label, and the `<time>` as "time". */
function controlOrder(container: HTMLElement): string[]
{
	return Array.from(bar(container).querySelectorAll("button, time")).map((element) =>
		element.tagName === "TIME" ? "time" : (element.getAttribute("aria-label") ?? ""),
	);
}

function bar(container: HTMLElement): HTMLElement
{
	return container.querySelector<HTMLElement>("[data-message-actions]")!;
}

function button(container: HTMLElement, label: string): HTMLButtonElement
{
	return container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
}

function showActions(container: HTMLElement): HTMLButtonElement | null
{
	return container.querySelector<HTMLButtonElement>('button[aria-label^="Show message actions for "]');
}

function tooltipText(container: HTMLElement): string | null
{
	fireEvent.pointerEnter(container.querySelector("time")!);
	act(() =>
	{
		vi.advanceTimersByTime(300);
	});
	return document.querySelector('[role="tooltip"]')?.textContent ?? null;
}

describe("AssistantMessageActions", () =>
{
	it("lists Copy, Fork from here, Pin as chapter and Read aloud, then the time, left-aligned", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);

		expect(
			{
				order: controlOrder(container),
				justify: bar(container).className.includes("justify-end"),
				time: container.querySelector("time")?.getAttribute("dateTime"),
			},
		).toStrictEqual(
			{
				order: ["Copy", "Fork from here", "Pin as chapter", "Read aloud", "time"],
				justify: false,
				time: TIMESTAMP,
			},
		);
	});

	it("offers Ask in side chat before the time only on a finished answer with text, and hands it the text Copy writes", () =>
	{
		const askInSideChat = vi.fn<NonNullable<TranscriptActions["askInSideChat"]>>();
		const barWith = (props: {text: string; replyText?: string; live?: boolean}) =>
		{
			const {container} = render(
				withActions(
					{
						askInSideChat,
					},
					<AssistantMessageActions message={MESSAGE} timestamp={TIMESTAMP} details={[]} {...props} />,
				),
			);
			return container;
		};
		const finished = barWith(
			{
				text: "\n Hello \n",
			},
		);
		const focusReply = barWith(
			{
				text: "Working on it. Hello",
				replyText: " Hello reply ",
			},
		);
		const blank = barWith(
			{
				text: " \n",
			},
		);
		const live = barWith(
			{
				text: "Hello",
				live: true,
			},
		);
		fireEvent.click(button(finished, "Ask in side chat"));
		fireEvent.click(button(focusReply, "Ask in side chat"));

		expect(
			{
				finished: controlOrder(finished),
				blank: controlOrder(blank),
				live: controlOrder(live),
				asked: askInSideChat.mock.calls,
			},
		).toStrictEqual(
			{
				finished: ["Copy", "Fork from here", "Pin as chapter", "Read aloud", "Ask in side chat", "time"],
				blank: [
					"Copy: This message has no text to copy.",
					"Fork from here",
					"Pin as chapter",
					"Read aloud",
					"time",
				],
				live: ["Copy", "Fork from here", "Pin as chapter", "Read aloud", "time"],
				asked: [["Hello"], ["Hello reply"]],
			},
		);
	});

	it("leaves the unportaled bar, its reveal button, time and copy status findable, as upstream marks only the tail slot", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);

		expect(
			{
				bar: bar(container).closest("[data-find-omitted]") !== null,
				reveal: showActions(container)!.closest("[data-find-omitted]") !== null,
				time: container.querySelector("time")?.closest("[data-find-omitted]") !== null,
				status: container.querySelector('[role="status"]')?.outerHTML,
			},
		).toStrictEqual(
			{
				bar: false,
				reveal: false,
				time: false,
				status: '<span role="status" class="sr-only"></span>',
			},
		);
	});

	it("shows on hover and focus-within with muted buttons that turn primary on hover", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const classes = bar(container).className.split(" ");
		const copyClasses = button(container, "Copy").className.split(" ");

		expect(
			{
				bar: ["opacity-0", "group-hover/msg:opacity-100", "focus-within:opacity-100"].every((c) =>
					classes.includes(c),
				),
				button: ["text-plain-secondary", "text-ink-muted", "hover:text-primary"].map((c) =>
					copyClasses.includes(c),
				),
				barHover: classes.includes("[&_button:hover:not([aria-pressed=true]):not(:disabled)]:text-primary"),
			},
		).toStrictEqual(
			{
				bar: true,
				button: [true, false, false],
				barHover: true,
			},
		);
	});

	it("sizes every bar on upstream's xs control scale (20px, 24px comfortable, 32px touch) and wraps the touch bar onto a 24px row", () =>
	{
		const sizing = (element: Element | null | undefined) =>
			(element?.getAttribute("class") ?? "")
				.split(" ")
				.filter((name) => /^(?:touch:|h-|w-|size-|min-h-|rounded(?:-|$))/.test(name));
		const assistant = render(
			withActions(
				{
					pinChapter: vi.fn<NonNullable<TranscriptActions["pinChapter"]>>(),
				},
				<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
			),
		).container;
		const user = render(
			<UserMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} readByClaude />,
		).container;
		const waiting = render(<WaitingMessageActions text="Hi" stacked hostHasIt />).container;
		const step = render(
			<StepActions label="Thinking actions">
				<QuoteCopyAction quote="q" onCopied={() => undefined} />
			</StepActions>,
		).container;
		const touchBar = [
			"touch:flex-wrap",
			"touch:[--cds-h-control--xs:calc(2rem*var(--cds-rem-scale,1))]",
			"touch:h-auto",
			"touch:min-h-[calc(1.5rem*var(--cds-rem-scale,1))]",
			"touch:gap-y-[calc(0.5rem*var(--cds-rem-scale,1))]",
			"touch:*:-my-[calc(0.25rem*var(--cds-rem-scale,1))]",
		];
		const stepTouchBar = [
			"touch:[--cds-h-control--xs:calc(2rem*var(--cds-rem-scale,1))]",
			"touch:h-[calc(1.5rem*var(--cds-rem-scale,1))]",
		];
		const xsButton = ["h-control", "w-control", "rounded"];

		expect(
			{
				assistantBar: sizing(bar(assistant)),
				userBar: sizing(user.querySelector("[data-testid=user-message-actions]")),
				waitingBar: sizing(waiting.querySelector("[role=toolbar]")),
				stepBar: sizing(step.querySelector("[role=toolbar]")),
				copy: sizing(button(assistant, "Copy")),
				fork: sizing(button(assistant, "Fork from here")),
				rewind: sizing(button(waiting, "Rewind to here")),
				receipt: sizing(button(user, "Read by Claude")),
				quote: sizing(step.querySelector("button")),
				icon: sizing(button(assistant, "Copy").querySelector("svg")),
				assistantTime: sizing(assistant.querySelector("time")),
				userTime: sizing(user.querySelector("time")),
				separator: sizing(user.querySelector("[data-testid=epitaxy-row-words-end]")),
				delivered: sizing(waiting.querySelector("[data-testid=epitaxy-receipt-on-hover]")),
				deliveredSeparator: sizing(waiting.querySelector("[data-testid=epitaxy-row-words-end]")),
			},
		).toStrictEqual(
			{
				assistantBar: touchBar,
				userBar: touchBar,
				waitingBar: touchBar,
				stepBar: stepTouchBar,
				copy: xsButton,
				fork: xsButton,
				rewind: xsButton,
				receipt: xsButton,
				quote: xsButton,
				icon: ["size-4"],
				assistantTime: ["h-control"],
				userTime: ["h-control"],
				separator: ["min-h-control"],
				delivered: ["min-h-control"],
				deliveredSeparator: ["min-h-control"],
			},
		);
	});

	it("paints a pinned Pin as Unpin chapter with upstream's pressed accent ink, fill and a filled pin", () =>
	{
		toggleUserChapterAt(MESSAGE.sessionId, MESSAGE.uuid, "Hello", 0);
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const pin = button(container, "Unpin chapter");
		const classes = pin.className.split(" ");
		fireEvent.pointerEnter(pin);
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});
		const tooltip = document.querySelector('[role="tooltip"]')?.textContent ?? null;
		fireEvent.pointerLeave(pin);
		const pinnedPaint =
		{
			pressed: pin.getAttribute("aria-pressed"),
			iconFill: pin.querySelector("svg")?.getAttribute("fill") ?? null,
			tooltip,
			pinAsChapter: container.querySelector('button[aria-label="Pin as chapter"]') !== null,
		};
		act(() =>
		{
			toggleUserChapterAt(MESSAGE.sessionId, MESSAGE.uuid, "Hello", 0);
		});
		const unpinned = button(container, "Pin as chapter");

		expect(
			{
				pinned: pinnedPaint,
				unpinned:
				{
					pressed: unpinned.getAttribute("aria-pressed"),
					iconFill: unpinned.querySelector("svg")?.getAttribute("fill") ?? null,
				},
				ink: classes.includes("aria-pressed:text-upstream-accent"),
				fill: classes.includes("aria-pressed:bg-upstream-accent-pressed"),
				focusRing: ["focus-visible:shadow-focus", "focus-visible:bg-fill-ghost-hover"].map((c) =>
					classes.includes(c),
				),
			},
		).toStrictEqual(
			{
				pinned:
				{
					pressed: "true",
					iconFill: "currentColor",
					tooltip: "Unpin chapter",
					pinAsChapter: false,
				},
				unpinned:
				{
					pressed: "false",
					iconFill: "none",
				},
				ink: true,
				fill: true,
				focusRing: [true, false],
			},
		);
	});

	it("keeps token, model and effort stats out of the visible text and in the time tooltip", () =>
	{
		const {container} = render(
			<AssistantMessageActions
				message={MESSAGE}
				text="Hello"
				timestamp={TIMESTAMP}
				details={["595.8k in / 595 out", "high effort", "advisor Fable 5.1"]}
			/>,
		);

		const visible = bar(container).textContent;
		const tooltip = tooltipText(container);

		expect(
			{
				visibleHasStats: /595|effort|advisor/.test(visible),
				tooltipHasStats: ["595.8k in / 595 out", "high effort", "advisor Fable 5.1"].every((part) =>
					(tooltip ?? "").includes(part),
				),
			},
		).toStrictEqual(
			{
				visibleHasStats: false,
				tooltipHasStats: true,
			},
		);
	});

	it("disables Fork and Pin until the transcript provides them, then hands them the message", () =>
	{
		const forkFrom = vi.fn<NonNullable<TranscriptActions["forkFrom"]>>();
		const pinChapter = vi.fn<NonNullable<TranscriptActions["pinChapter"]>>();
		const disabled = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		).container;
		const disabledState = [
			button(disabled, "Fork from here").disabled,
			button(disabled, "Pin as chapter").disabled,
		];
		const disabledLook = button(disabled, "Fork from here")
			.className.split(" ")
			.filter((name) => name.includes("disabled"));
		cleanup();

		const {container} = render(
			withActions(
				{
					forkFrom,
					pinChapter,
				},
				<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
			),
		);
		fireEvent.click(button(container, "Fork from here"));
		fireEvent.click(button(container, "Pin as chapter"));

		expect(
			{
				disabledState,
				disabledLook,
				forkFrom: forkFrom.mock.calls,
				pinChapter: pinChapter.mock.calls,
			},
		).toStrictEqual(
			{
				disabledState: [true, true],
				disabledLook: [...CDS_BUTTON_DISABLED.split(" "), CDS_ICON_ONLY_DISABLED],
				forkFrom: [[MESSAGE]],
				pinChapter: [[MESSAGE]],
			},
		);
	});

	it("copies the message text", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello **world**" timestamp={TIMESTAMP} details={[]} />,
		);
		fireEvent.click(button(container, "Copy"));

		expect(vi.mocked(writeClipboardText).mock.calls).toStrictEqual([["Hello **world**"]]);
	});

	it("copies the trimmed text", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text={"  hi \n"} timestamp={TIMESTAMP} details={[]} />,
		);
		fireEvent.click(button(container, "Copy"));

		expect(vi.mocked(writeClipboardText).mock.calls).toStrictEqual([["hi"]]);
	});

	it("copies the turn's rendered HTML alongside the text when the footer can read it", () =>
	{
		const {container} = render(
			<AssistantMessageActions
				message={MESSAGE}
				text="Hello **world**"
				getHtml={() => "<p>Hello <strong>world</strong></p>"}
				timestamp={TIMESTAMP}
				details={[]}
			/>,
		);
		fireEvent.click(button(container, "Copy"));

		expect(vi.mocked(writeClipboardText).mock.calls).toStrictEqual([
			["Hello **world**", "<p>Hello <strong>world</strong></p>"],
		]);
	});

	it("shows the copied check for upstream's 2000ms", async () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const checked = () => button(container, "Copy").querySelector(".lucide-check") !== null;
		await actAndSettle(() =>
		{
			fireEvent.click(button(container, "Copy"));
		});
		const atStart = checked();
		act(() =>
		{
			vi.advanceTimersByTime(1999);
		});
		const at1999 = checked();
		act(() =>
		{
			vi.advanceTimersByTime(2);
		});

		expect(
			{
				atStart,
				at1999,
				at2001: checked(),
			},
		).toStrictEqual(
			{
				atStart: true,
				at1999: true,
				at2001: false,
			},
		);
	});

	it("disables Copy with upstream's reason when the turn has no text", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text={" \n"} timestamp={TIMESTAMP} details={[]} />,
		);
		const copy = button(container, "Copy: This message has no text to copy.");

		expect(
			{
				disabled: copy.disabled,
				reason: copy.closest("[data-cds-disabled-reason-wrapper]")?.querySelector("[data-cds-disabled-reason]")
					?.textContent,
			},
		).toStrictEqual(
			{
				disabled: true,
				reason: "This message has no text to copy.",
			},
		);
	});

	it("reads the message aloud as plain text, loading until speech starts, then pausing and resuming on later presses", () =>
	{
		const speech = stubSpeech();
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello **world**" timestamp={TIMESTAMP} details={[]} />,
		);
		const states = [readAloudState(container)];
		const press = () =>
		{
			fireEvent.click(bar(container).querySelector<HTMLButtonElement>("[data-read-aloud]")!);
			states.push(readAloudState(container));
		};

		press();
		act(() => speech.start());
		states.push(readAloudState(container));
		press();
		press();
		act(() =>
		{
			speech.finish();
		});
		states.push(readAloudState(container));

		expect(
			{
				spoken: speech.spoken,
				calls: speech.calls,
				states,
			},
		).toStrictEqual(
			{
				spoken: ["Hello world"],
				calls: ["cancel", "speak", "pause", "resume"],
				states: [
					{
						label: "Read aloud",
						icon: "speaker",
						pressed: null,
					},
					{
						label: "Loading\u2026",
						icon: "spinner",
						pressed: null,
					},
					{
						label: "Pause",
						icon: "pause",
						pressed: null,
					},
					{
						label: "Resume",
						icon: "speaker",
						pressed: null,
					},
					{
						label: "Pause",
						icon: "pause",
						pressed: null,
					},
					{
						label: "Read aloud",
						icon: "speaker",
						pressed: null,
					},
				],
			},
		);
	});
	it("speaks with the best installed voice for the document language", () =>
	{
		document.documentElement.lang = "en-US";
		const speech = stubSpeech([SAMANTHA, ZOE_PREMIUM]);
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);

		fireEvent.click(bar(container).querySelector<HTMLButtonElement>("[data-read-aloud]")!);

		expect(speech.voices).toStrictEqual(["Zoe (Premium) en-US"]);
	});

	it("waits for the voice list when the engine has not loaded it yet", () =>
	{
		document.documentElement.lang = "en-US";
		const speech = stubSpeech([]);
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);

		fireEvent.click(bar(container).querySelector<HTMLButtonElement>("[data-read-aloud]")!);
		const whileWaiting =
		{
			voices: [...speech.voices],
			state: readAloudState(container),
		};
		act(() =>
		{
			speech.loadVoices([SAMANTHA, ZOE_PREMIUM]);
		});

		expect(
			{
				whileWaiting,
				voices: speech.voices,
			},
		).toStrictEqual(
			{
				whileWaiting:
				{
					voices: [],
					state:
					{
						label: "Loading\u2026",
						icon: "spinner",
						pressed: null,
					},
				},
				voices: ["Zoe (Premium) en-US"],
			},
		);
	});

	it("speaks with the engine default after a short wait when no voice list ever arrives", () =>
	{
		const speech = stubSpeech([]);
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);

		fireEvent.click(bar(container).querySelector<HTMLButtonElement>("[data-read-aloud]")!);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});

		expect(speech.voices).toStrictEqual([null]);
	});

	it("speaks the whole message as one utterance, code and links included", () =>
	{
		const speech = stubSpeech();
		const {container} = render(
			<AssistantMessageActions
				message={MESSAGE}
				text={"Hello there. See `src/a.ts`:\n\n```ts\nconst a = 1;\n```"}
				timestamp={TIMESTAMP}
				details={[]}
			/>,
		);

		fireEvent.click(bar(container).querySelector<HTMLButtonElement>("[data-read-aloud]")!);

		expect(speech.spoken).toStrictEqual(["Hello there. See src/a.ts:\n\n (code block)"]);
	});

	it("stops when pressed again before speech starts", () =>
	{
		const speech = stubSpeech();
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const control = () => bar(container).querySelector<HTMLButtonElement>("[data-read-aloud]")!;

		fireEvent.click(control());
		fireEvent.click(control());

		expect(
			{
				calls: speech.calls,
				state: readAloudState(container),
			},
		).toStrictEqual(
			{
				calls: ["cancel", "speak", "cancel"],
				state:
				{
					label: "Read aloud",
					icon: "speaker",
					pressed: null,
				},
			},
		);
	});
});

interface StubVoice
{
	name: string;
	lang: string;
	voiceURI: string;
	localService: boolean;
	default: boolean;
}

interface StubUtterance
{
	text: string;
	voice: StubVoice | null;
	lang: string;
	onstart: (() => void) | null;
	onend: (() => void) | null;
	onerror: (() => void) | null;
}

const SAMANTHA: StubVoice =
{
	name: "Samantha",
	lang: "en-US",
	voiceURI: "com.apple.voice.compact.en-US.Samantha",
	localService: true,
	default: true,
};
const ZOE_PREMIUM: StubVoice =
{
	name: "Zoe (Premium)",
	lang: "en-US",
	voiceURI: "com.apple.voice.premium.en-US.Zoe",
	localService: true,
	default: false,
};

/**
 * A fake speech service recording what it was asked to do; `finish` ends every queued utterance in order, and
 * `loadVoices` installs voices and fires `voiceschanged`, as Chrome does once its list arrives.
 */
function stubSpeech(initialVoices: StubVoice[] = [SAMANTHA])
{
	const queue: StubUtterance[] = [];
	const record =
	{
		spoken: [] as string[],
		calls: [] as string[],
		voices: [] as (string | null)[],
	};
	let voices = initialVoices;
	const listeners = new Set<() => void>();
	vi.stubGlobal(
		"speechSynthesis",
		{
			speak: (utterance: StubUtterance) =>
			{
				record.calls.push("speak");
				record.spoken.push(utterance.text);
				record.voices.push(utterance.voice === null ? null : `${utterance.voice.name} ${utterance.lang}`);
				queue.push(utterance);
			},
			pause: () => record.calls.push("pause"),
			resume: () => record.calls.push("resume"),
			cancel: () =>
			{
				record.calls.push("cancel");
				queue.splice(0).forEach((utterance) => utterance.onerror?.());
			},
			getVoices: () => voices,
			addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
			removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
		},
	);
	vi.stubGlobal(
		"SpeechSynthesisUtterance",
		class implements StubUtterance
		{
			text: string;
			voice: StubVoice | null = null;
			lang = "";
			onstart: (() => void) | null = null;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(text: string)
			{
				this.text = text;
			}
		},
	);
	return {
		...record,
		loadVoices: (next: StubVoice[]) =>
		{
			voices = next;
			listeners.forEach((listener) =>
			{
				listener();
			});
		},
		start: () => queue[0]?.onstart?.(),
		finish: () =>
		{
			while (queue.length > 0)
			{
				const utterance = queue.shift()!;
				utterance.onstart?.();
				utterance.onend?.();
			}
		},
	};
}

function readAloudState(container: HTMLElement)
{
	const control = bar(container).querySelector<HTMLButtonElement>("[data-read-aloud]")!;
	return {
		label: control.getAttribute("aria-label"),
		icon: control.querySelector("[data-icon]")?.getAttribute("data-icon") ?? null,
		pressed: control.getAttribute("aria-pressed"),
	};
}

describe("SideChatAnswerActions", () =>
{
	it("lists Copy, Add to main prompt and Branch to new chat in a bar only alwaysVisible keeps shown, and swaps Branch for a disabled Forking session… while it runs", () =>
	{
		const onAddToPrompt = vi.fn<() => void>();
		const onBranch = vi.fn<() => void>();
		const actions = (alwaysVisible: boolean, branching: boolean) => (
			<SideChatAnswerActions
				text="Hello"
				getHtml={() => "<p>Hello</p>"}
				alwaysVisible={alwaysVisible}
				branching={branching}
				onAddToPrompt={onAddToPrompt}
				onBranch={onBranch}
			/>
		);
		const describeBar = (container: HTMLElement) =>
		{
			const classes = bar(container).className.split(" ");
			return {
				order: controlOrder(container),
				disabled: [...bar(container).querySelectorAll("button")].map(({disabled}) => disabled),
				alwaysVisible: bar(container).getAttribute("data-always-visible"),
				layout: ["-ms-[6px]", "mt-xs", "opacity-0", "data-always-visible:opacity-100"].filter((name) =>
					classes.includes(name),
				),
			};
		};
		const {container, rerender} = render(actions(false, false));
		const earlier = describeBar(container);
		for (const label of ["Copy", "Add to main prompt", "Branch to new chat"])
			fireEvent.click(button(container, label));
		rerender(actions(true, true));

		expect(
			{
				earlier,
				lastBranching: describeBar(container),
				copied: vi.mocked(writeClipboardText).mock.calls,
				added: onAddToPrompt.mock.calls.length,
				branched: onBranch.mock.calls.length,
			},
		).toStrictEqual(
			{
				earlier:
				{
					order: ["Copy", "Add to main prompt", "Branch to new chat"],
					disabled: [false, false, false],
					alwaysVisible: null,
					layout: ["-ms-[6px]", "opacity-0", "data-always-visible:opacity-100"],
				},
				lastBranching:
				{
					order: ["Copy", "Add to main prompt", "Forking session…"],
					disabled: [false, false, true],
					alwaysVisible: "",
					layout: ["-ms-[6px]", "opacity-0", "data-always-visible:opacity-100"],
				},
				copied: [["Hello", "<p>Hello</p>"]],
				added: 1,
				branched: 1,
			},
		);
	});
});

describe("UserMessageActions", () =>
{
	it("draws Fork from here with an arrow splitting right, as upstream's ArrowSplitRight", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
		);
		const icon = button(container, "Fork from here").querySelector("svg")?.getAttribute("class")?.split(" ") ?? [];

		expect(icon.filter((name) => name.startsWith("lucide-") || name === "rotate-90")).toStrictEqual([
			"lucide-split",
			"rotate-90",
		]);
	});

	it("without panels: dates a week-old message as upstream's user <time> does: 11px caption ink in an xs-control slot, relative before", () =>
	{
		const time = (timestamp: string) =>
		{
			const {container, unmount} = render(
				<PanelsOff>
					<UserMessageActions message={MESSAGE} text="Hi" timestamp={timestamp} details={[]} />
				</PanelsOff>,
			);
			const element = container.querySelector("time");
			const result =
			{
				text: element?.textContent,
				className: element?.className,
			};
			unmount();
			return result;
		};
		const slot = "flex h-control items-center pe-[6px] text-[11px]/[17px] text-ink-muted tabular-nums outline-none";

		expect([
			time("2026-09-26T10:00:00.000Z"),
			time("2026-09-20T10:00:00.000Z"),
			time("2025-09-20T10:00:00.000Z"),
		]).toStrictEqual([
			{
				text: "4 days ago",
				className: slot,
			},
			{
				text: "Sep 20",
				className: slot,
			},
			{
				text: "Sep 20, 2025",
				className: slot,
			},
		]);
	});

	it("puts the time first, then Copy, Rewind to here and Fork from here, right-aligned", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
		);

		expect(
			{
				order: controlOrder(container),
				justify: bar(container).className.includes("justify-end"),
			},
		).toStrictEqual(
			{
				order: ["time", "Copy", "Rewind to here", "Fork from here"],
				justify: true,
			},
		);
	});

	it("puts the Read by Claude receipt between the time and Copy only when the CLI read the prompt", () =>
	{
		const read = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />,
		).container;
		const readOrder = controlOrder(read);
		cleanup();
		const unread = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
		).container;

		expect(
			{
				read: readOrder,
				unread: controlOrder(unread),
			},
		).toStrictEqual(
			{
				read: ["time", "Read by Claude", "Copy", "Rewind to here", "Fork from here"],
				unread: ["time", "Copy", "Rewind to here", "Fork from here"],
			},
		);
	});

	it("draws the receipt on a fine pointer as a toolbar CheckDouble icon button with no ghost fill", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />,
		);
		const receipt = button(container, "Read by Claude");
		const classes = receipt.className.split(" ");
		expect(
			{
				infoTip: receipt.hasAttribute("data-info-tip"),
				hasPopup: receipt.getAttribute("aria-haspopup"),
				icon: receipt.querySelector("svg")?.getAttribute("class")?.split(" ").includes("lucide-check-check"),
				button: ["h-control", "w-control", "hover:bg-transparent"].every((c) => classes.includes(c)),
				infoTipSpacing: ["p-1", "-m-1"].some((c) => classes.includes(c)),
			},
		).toStrictEqual(
			{
				infoTip: false,
				hasPopup: null,
				icon: true,
				button: true,
				infoTipSpacing: false,
			},
		);
	});

	it("without panels: spaces the receipt as a plain xs-control toolbar button in a gapless bar, overlapping nothing", () =>
	{
		const {container} = render(
			<PanelsOff>
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />
			</PanelsOff>,
		);
		const spacing = (element: Element) =>
			(element.getAttribute("class") ?? "")
				.split(" ")
				.filter((c) => /^-?(?:[pm][xyseltrb]?|gap|size|[hw])-/.test(c));
		const items = Array.from(bar(container).querySelectorAll("button, time")).map((element) => [
			element.tagName === "TIME" ? "time" : (element.getAttribute("aria-label") ?? ""),
			spacing(element),
		]);

		expect(
			{
				bar: spacing(bar(container)),
				items,
			},
		).toStrictEqual(
			{
				bar: ["gap-0"],
				items: [
					["time", ["h-control", "pe-[6px]"]],
					["Read by Claude", ["h-control", "w-control"]],
					["Copy", ["h-control", "w-control"]],
					["Rewind to here", ["h-control", "w-control"]],
					["Fork from here", ["h-control", "w-control"]],
				],
			},
		);
	});

	it("keeps the bar shown while a popup inside it is open", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />,
		);
		const classes = bar(container).className.split(" ");
		expect(
			["has-[[data-popup-open]]:opacity-100", "has-[[data-popup-open]]:pointer-events-auto"].filter(
				(c) => !classes.includes(c),
			),
		).toStrictEqual([]);
	});

	it("keeps the receipt as the stop after a keyboard reveal onto the root, ArrowRight landing on it first", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />,
		);
		const hidden = button(container, "Read by Claude").tabIndex;
		fireEvent.click(showActions(container)!);
		const revealed = button(container, "Read by Claude").tabIndex;
		const rootFocused = document.activeElement === bar(container);
		const ring = bar(container).className.split(" ").includes("focus-visible:rounded");
		fireEvent.keyDown(
			bar(container),
			{
				key: "ArrowRight",
			},
		);
		expect(
			{
				hidden,
				revealed,
				rootFocused,
				ring,
				afterArrow: document.activeElement?.getAttribute("aria-label") ?? null,
			},
		).toStrictEqual(
			{
				hidden: 0,
				revealed: 0,
				rootFocused: true,
				ring: true,
				afterArrow: "Read by Claude",
			},
		);
	});

	it("moves the origin caption into the time tooltip", () =>
	{
		const {container} = render(
			<UserMessageActions
				message={MESSAGE}
				text="Hi"
				timestamp={TIMESTAMP}
				details={["Scheduled task ecc5631f · queued for later"]}
			/>,
		);

		const visible = bar(container).textContent;
		const tooltip = tooltipText(container);

		expect(
			{
				visibleHasCaption: visible.includes("Scheduled task"),
				tooltipHasCaption: (tooltip ?? "").includes("Scheduled task ecc5631f · queued for later"),
			},
		).toStrictEqual(
			{
				visibleHasCaption: false,
				tooltipHasCaption: true,
			},
		);
	});

	it("gives Rewind and Fork a label plus a muted description line on hover", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
		);

		function hoverTooltip(label: string): string[]
		{
			fireEvent.pointerEnter(button(container, label));
			act(() =>
			{
				vi.advanceTimersByTime(300);
			});
			const tooltip = document.querySelector('[role="tooltip"]')!;
			const lines = Array.from(tooltip.firstElementChild!.children).map((line) => line.textContent);
			fireEvent.pointerLeave(button(container, label));
			return lines;
		}

		expect(
			{
				rewind: hoverTooltip("Rewind to here"),
				fork: hoverTooltip("Fork from here"),
			},
		).toStrictEqual(
			{
				rewind: ["Rewind to here", "Takes this message and everything after it out of the conversation."],
				fork: ["Fork from here", "Starts a new session from this point. This one stays as it is."],
			},
		);
	});

	it("describes Rewind and Fork with upstream's toolbar detail as aria-description", () =>
	{
		const {container} = render(
			withActions(
				{
					rewindTo: vi.fn<NonNullable<TranscriptActions["rewindTo"]>>(),
					forkFrom: vi.fn<NonNullable<TranscriptActions["forkFrom"]>>(),
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);

		expect(
			{
				copy: button(container, "Copy").getAttribute("aria-description"),
				rewind: button(container, "Rewind to here").getAttribute("aria-description"),
				fork: button(container, "Fork from here").getAttribute("aria-description"),
			},
		).toStrictEqual(
			{
				copy: null,
				rewind: "Takes this message and everything after it out of the conversation.",
				fork: "Starts a new session from this point. This one stays as it is.",
			},
		);
	});

	it("lets a pressed toolbar button take focus and the roving stop, as upstream's onMouseDown does not preventDefault", () =>
	{
		const {container} = render(
			<>
				<textarea aria-label="Composer" />
				{withActions(
					{
						rewindTo: vi.fn<NonNullable<TranscriptActions["rewindTo"]>>(),
						forkFrom: vi.fn<NonNullable<TranscriptActions["forkFrom"]>>(),
					},
					<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
				)}
			</>,
		);
		container.querySelector("textarea")!.focus();

		const prevented = ["Copy", "Rewind to here", "Fork from here"].map(
			(label) => !fireEvent.mouseDown(button(container, label)),
		);

		const assistant = render(
			withActions(
				{
					pinChapter: vi.fn<NonNullable<TranscriptActions["pinChapter"]>>(),
				},
				<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
			),
		).container;
		const pin = button(assistant, "Pin as chapter");
		const pinPrevented = !fireEvent.mouseDown(pin);
		pin.focus();

		expect(
			{
				prevented,
				pinPrevented,
				focused: document.activeElement?.getAttribute("aria-label") ?? null,
				pinTabIndex: pin.tabIndex,
				copyTabIndex: button(assistant, "Copy").tabIndex,
			},
		).toStrictEqual(
			{
				prevented: [false, false, false],
				pinPrevented: false,
				focused: "Pin as chapter",
				pinTabIndex: 0,
				copyTabIndex: -1,
			},
		);
	});

	it("hands Rewind and Fork the message", () =>
	{
		const rewindTo = vi.fn<NonNullable<TranscriptActions["rewindTo"]>>();
		const forkFrom = vi.fn<NonNullable<TranscriptActions["forkFrom"]>>();
		const {container} = render(
			withActions(
				{
					rewindTo,
					forkFrom,
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);
		fireEvent.click(button(container, "Rewind to here"));
		fireEvent.click(button(container, "Fork from here"));

		expect(
			{
				rewindTo: rewindTo.mock.calls,
				forkFrom: forkFrom.mock.calls,
			},
		).toStrictEqual(
			{
				rewindTo: [[MESSAGE]],
				forkFrom: [[MESSAGE]],
			},
		);
	});
});

describe("Rewind while Claude is working", () =>
{
	const REASON = "Rewind is unavailable while Claude is working";

	function rewindState(container: HTMLElement)
	{
		const rewind = button(container, "Rewind to here");
		const wrapper = rewind.closest<HTMLElement>("[data-cds-disabled-reason-wrapper]");
		const describedBy = wrapper?.getAttribute("aria-describedby") ?? null;
		return {
			disabled: rewind.disabled,
			wrapperTabIndex: wrapper?.tabIndex ?? null,
			description: describedBy === null ? null : (document.getElementById(describedBy)?.textContent ?? null),
		};
	}

	it("disables Rewind to here inside upstream's disabled-reason wrapper, described by the working reason", () =>
	{
		const rewindTo = vi.fn<NonNullable<TranscriptActions["rewindTo"]>>();
		const {container} = render(
			withActions(
				{
					rewindTo,
					rewindDisabledReason: REASON,
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);
		fireEvent.click(button(container, "Rewind to here"));

		expect(
			{
				...rewindState(container),
				calls: rewindTo.mock.calls,
			},
		).toStrictEqual(
			{
				disabled: true,
				wrapperTabIndex: -1,
				description: REASON,
				calls: [],
			},
		);
	});

	it("drops the toolbar detail from a blocked Rewind, leaving the wrapper's reason as its only description", () =>
	{
		const {container} = render(
			withActions(
				{
					rewindTo: vi.fn<NonNullable<TranscriptActions["rewindTo"]>>(),
					rewindDisabledReason: REASON,
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);

		expect(
			{
				buttonDescription: button(container, "Rewind to here").getAttribute("aria-description"),
				wrapperDescription: rewindState(container).description,
			},
		).toStrictEqual(
			{
				buttonDescription: null,
				wrapperDescription: REASON,
			},
		);
	});

	it("shows only the working reason on hover, not the Rewind to here label", () =>
	{
		const {container} = render(
			withActions(
				{
					rewindTo: vi.fn<NonNullable<TranscriptActions["rewindTo"]>>(),
					rewindDisabledReason: REASON,
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);
		const wrapper = button(container, "Rewind to here").closest<HTMLElement>("[data-cds-disabled-reason-wrapper]")!;
		fireEvent.pointerEnter(wrapper);
		fireEvent.pointerEnter(button(container, "Rewind to here"));
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});

		expect(Array.from(document.querySelectorAll('[role="tooltip"]')).map((tip) => tip.textContent)).toStrictEqual([
			REASON,
		]);
	});

	it("hands focus to the reason wrapper when a focused Rewind gains a reason, ahead of the roving heir", async () =>
	{
		const rewindTo = vi.fn<NonNullable<TranscriptActions["rewindTo"]>>();
		const view = (reason: string | null) =>
			withActions(
				{
					rewindTo,
					...(reason === null
						? {}
						:
							{
								rewindDisabledReason: reason,
							}),
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			);
		const {container, rerender} = render(view(null));
		button(container, "Rewind to here").focus();
		rerender(view(REASON));
		await act(async () =>
		{
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(
			{
				focusedWrapper: document.activeElement?.hasAttribute("data-cds-disabled-reason-wrapper") ?? false,
				wrapperTabIndex: rewindState(container).wrapperTabIndex,
			},
		).toStrictEqual(
			{
				focusedWrapper: true,
				wrapperTabIndex: 0,
			},
		);
	});

	it("reaches the reason wrapper with ArrowRight from Copy, as a roving toolbar item", () =>
	{
		const {container} = render(
			withActions(
				{
					rewindTo: vi.fn<NonNullable<TranscriptActions["rewindTo"]>>(),
					rewindDisabledReason: REASON,
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);
		const copy = button(container, "Copy");
		copy.focus();
		fireEvent.keyDown(
			copy,
			{
				key: "ArrowRight",
			},
		);

		expect(
			{
				focusedWrapper: document.activeElement?.hasAttribute("data-cds-disabled-reason-wrapper") ?? false,
				wrapperTabIndex: rewindState(container).wrapperTabIndex,
			},
		).toStrictEqual(
			{
				focusedWrapper: true,
				wrapperTabIndex: 0,
			},
		);
	});

	it("skips an undescribed reason wrapper, moving from Copy straight to the enabled Rewind", () =>
	{
		const {container} = render(
			withActions(
				{
					rewindTo: vi.fn<NonNullable<TranscriptActions["rewindTo"]>>(),
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);
		const copy = button(container, "Copy");
		copy.focus();
		fireEvent.keyDown(
			copy,
			{
				key: "ArrowRight",
			},
		);

		expect(document.activeElement?.getAttribute("aria-label") ?? null).toBe("Rewind to here");
	});

	it("leaves Rewind enabled and undescribed while the pane is idle", () =>
	{
		const {container} = render(
			withActions(
				{
					rewindTo: vi.fn<NonNullable<TranscriptActions["rewindTo"]>>(),
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);

		expect(rewindState(container)).toStrictEqual(
			{
				disabled: false,
				wrapperTabIndex: -1,
				description: null,
			},
		);
	});
});

describe("Fork from here's disabled reason", () =>
{
	const REASON = "Session directory is unknown";

	function forkState(container: HTMLElement)
	{
		const fork = button(container, "Fork from here");
		const wrapper = fork.closest<HTMLElement>("[data-cds-disabled-reason-wrapper]");
		const describedBy = wrapper?.getAttribute("aria-describedby") ?? null;
		return {
			disabled: fork.disabled,
			wrapped: wrapper !== null,
			wrapperTabIndex: wrapper?.tabIndex ?? null,
			description: describedBy === null ? null : (document.getElementById(describedBy)?.textContent ?? null),
		};
	}

	it("keeps an enabled Fork inside an undescribed reason wrapper, as upstream's stable DOM", () =>
	{
		const {container} = render(
			withActions(
				{
					forkFrom: vi.fn<NonNullable<TranscriptActions["forkFrom"]>>(),
				},
				<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
			),
		);

		expect(forkState(container)).toStrictEqual(
			{
				disabled: false,
				wrapped: true,
				wrapperTabIndex: -1,
				description: null,
			},
		);
	});

	it("disables Fork described by the reason, and hovering shows only the reason, not the label", () =>
	{
		const {container} = render(
			withActions(
				{
					forkDisabledReason: REASON,
				},
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
			),
		);
		const wrapper = button(container, "Fork from here").closest<HTMLElement>("[data-cds-disabled-reason-wrapper]")!;
		fireEvent.pointerEnter(wrapper);
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});
		const tooltips = Array.from(document.querySelectorAll('[role="tooltip"]')).map((tip) => tip.textContent);

		expect(
			{
				...forkState(container),
				tooltips,
			},
		).toStrictEqual(
			{
				disabled: true,
				wrapped: true,
				wrapperTabIndex: -1,
				description: REASON,
				tooltips: [REASON],
			},
		);
	});
});

describe("message action toolbar sizing and reveal", () =>
{
	it("wraps Copy in a Copy tooltip instead of a native title", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const copy = button(container, "Copy");
		fireEvent.pointerEnter(copy);
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});

		expect(
			{
				title: copy.getAttribute("title"),
				tooltip: document.querySelector('[role="tooltip"]')?.textContent ?? null,
			},
		).toStrictEqual(
			{
				title: null,
				tooltip: "Copy",
			},
		);
	});

	it("sizes buttons on the xs control with the xs radius and 16px icons, the assistant time an xs-control 13px/19px flex box and the user time 11px/17px, each padded on its inner side", () =>
	{
		const assistant = render(
			withActions(
				{
					pinChapter: vi.fn<NonNullable<TranscriptActions["pinChapter"]>>(),
				},
				<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
			),
		).container;
		const copy = button(assistant, "Copy");
		const assistantTime = assistant.querySelector("time")!.className.split(" ");
		cleanup();
		const user = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
		).container;
		const userTime = user.querySelector("time")!.className.split(" ");

		expect(
			{
				button: ["h-control", "w-control", "rounded"].every((c) => copy.className.split(" ").includes(c)),
				icon: copy.querySelector("svg")!.getAttribute("class")!.split(" ").includes("size-4"),
				assistantTime: ["flex", "h-control", "items-center", "text-body", "text-ink-muted", "ps-2"].every((c) =>
					assistantTime.includes(c),
				),
				userTime: ["text-[11px]/[17px]", "h-control", "text-ink-muted", "pe-[6px]"].every((c) =>
					userTime.includes(c),
				),
			},
		).toStrictEqual(
			{
				button: true,
				icon: true,
				assistantTime: true,
				userTime: true,
			},
		);
	});

	it("lays the bar out as upstream's heightless xs toolbar: no inter-button gap, 6px under the prose and 2px left of it on assistant turns", () =>
	{
		const has = (classes: string[], wanted: readonly string[]) => wanted.filter((c) => classes.includes(c));
		const assistant = bar(
			render(<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />)
				.container,
		).className.split(" ");
		cleanup();
		const user = bar(
			render(<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />).container,
		).className.split(" ");
		const wanted = ["gap-0", "h-6", "h-control", "mt-xs", "-ms-[2px]", "gap-g1", "pt-[4px]"] as const;

		expect(
			{
				assistant: has(assistant, wanted),
				user: has(user, wanted),
			},
		).toStrictEqual(
			{
				assistant: ["gap-0", "mt-xs", "-ms-[2px]"],
				user: ["gap-0"],
			},
		);
	});

	it("fades the bar in after 100ms on hover, at once on focus anywhere in the row, and out in 60ms, with no scale", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const classes = bar(container).className.split(" ");

		expect(
			{
				scales: classes.filter((c) => /(?:^|:)-?scale-/.test(c)),
				restDelay: classes.includes("motion-safe:delay-100"),
				missing: [
					"motion-safe:transition-opacity",
					"motion-safe:duration-[60ms]",
					"motion-safe:ease-[cubic-bezier(.32,.72,0,1)]",
					"motion-safe:group-hover/msg:duration-[120ms]",
					"motion-safe:group-hover/msg:delay-100",
					"motion-safe:[@media(hover:hover)]:data-hovered:duration-[120ms]",
					"motion-safe:[@media(hover:hover)]:data-hovered:delay-100",
					"motion-safe:focus-within:duration-[120ms]",
					"motion-safe:focus-within:delay-0",
					"motion-safe:data-revealed:duration-[120ms]",
					"motion-safe:data-revealed:delay-0",
					"group-focus-within/msg:opacity-100",
					"group-focus-within/msg:pointer-events-auto",
					"motion-safe:group-focus-within/msg:duration-[120ms]",
					"motion-safe:group-focus-within/msg:delay-0",
					"data-focused:opacity-100",
					"data-focused:pointer-events-auto",
					"motion-safe:data-focused:duration-[120ms]",
					"motion-safe:data-focused:delay-0",
				].filter((c) => !classes.includes(c)),
			},
		).toStrictEqual(
			{
				scales: [],
				restDelay: false,
				missing: [],
			},
		);
	});

	it("marks a span footer pointed at with data-hovered and one focused elsewhere with data-focused, so focus skips the hover delay", () =>
	{
		const flags = ([hovered, focused]: readonly [boolean, boolean]) =>
		{
			const {container, unmount} = render(
				<AssistantMessageActions
					message={MESSAGE}
					text="Hello"
					timestamp={TIMESTAMP}
					details={[]}
					hovered={hovered}
					focused={focused}
				/>,
			);
			const toolbar = bar(container);
			const result = [toolbar.hasAttribute("data-hovered"), toolbar.hasAttribute("data-focused")];
			unmount();
			return result;
		};

		expect(
			{
				hover: flags([true, false]),
				focus: flags([false, true]),
				both: flags([true, true]),
				neither: flags([false, false]),
			},
		).toStrictEqual(
			{
				hover: [true, false],
				focus: [false, true],
				both: [true, true],
				neither: [false, false],
			},
		);
	});

	it("keeps a step body's toolbar off the message row's reveals: no row hover, span or reveal-button tokens", () =>
	{
		const {container} = render(
			<div className="group/msg">
				<div data-cds-actions-scope="">
					<StepActions label="Thinking actions">
						<button type="button">Copy as quote</button>
					</StepActions>
				</div>
			</div>,
		);
		const toolbar = container.querySelector<HTMLElement>('[role="toolbar"]')!;
		// @ts-expect-error a scoped bar takes no span hover, which would reveal it on row hover
		const hoveredBar = <StepActions label="Thinking actions" hovered />;

		expect(
			{
				typed: hoveredBar.type === StepActions,
				attributes: Object.fromEntries(
					["data-cds", "data-reveal", "role", "aria-label", "tabindex"].map((name) => [
						name,
						toolbar.getAttribute(name),
					]),
				),
				rowTokens: toolbar.className
					.split(" ")
					.filter((c) =>
						/group-hover\/msg|group-focus-within\/msg|data-hovered|data-focused|data-revealed/.test(c),
					),
				revealButtons: container.querySelectorAll("button.sr-only").length,
			},
		).toStrictEqual(
			{
				typed: true,
				attributes:
				{
					"data-cds": "MessageActions",
					"data-reveal": "fade",
					role: "toolbar",
					"aria-label": "Thinking actions",
					tabindex: "-1",
				},
				rowTokens: [],
				revealButtons: 0,
			},
		);
	});

	it("gives the assistant bar upstream's toolbar semantics with Copy as its single tab stop", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const toolbar = bar(container);

		expect(
			{
				role: toolbar.getAttribute("role"),
				label: toolbar.getAttribute("aria-label"),
				tabIndex: toolbar.getAttribute("tabindex"),
				cds: toolbar.getAttribute("data-cds"),
				reveal: toolbar.getAttribute("data-reveal"),
				testId: toolbar.getAttribute("data-testid"),
				stops: Array.from(toolbar.querySelectorAll('[tabindex="0"]')).map((element) =>
					element.getAttribute("aria-label"),
				),
				timeTabIndex: toolbar.querySelector("time")!.getAttribute("tabindex"),
			},
		).toStrictEqual(
			{
				role: "toolbar",
				label: "Message actions",
				tabIndex: "-1",
				cds: "MessageActions",
				reveal: "fade",
				testId: "message-actions",
				stops: ["Copy"],
				timeTabIndex: null,
			},
		);
	});

	it("lets Space on the bar itself through, as upstream's unparked MessageActions root (the transcript scrolls)", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		expect(
			fireEvent.keyDown(
				bar(container),
				{
					key: " ",
				},
			),
		).toBe(true);
	});

	it("gives the user bar toolbar semantics and upstream's user-message-actions test id", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
		);
		const toolbar = bar(container);

		expect(
			{
				role: toolbar.getAttribute("role"),
				label: toolbar.getAttribute("aria-label"),
				cds: toolbar.getAttribute("data-cds"),
				testId: toolbar.getAttribute("data-testid"),
				timeTabIndex: toolbar.querySelector("time")!.getAttribute("tabindex"),
			},
		).toStrictEqual(
			{
				role: "toolbar",
				label: "Message actions",
				cds: "MessageActions",
				testId: "user-message-actions",
				timeTabIndex: null,
			},
		);
	});

	it("roves the assistant bar with the arrows (wrapping), Home and End, and remembers the last focused item", () =>
	{
		stubSpeech();
		const {container} = render(
			withActions(
				{
					forkFrom: vi.fn<NonNullable<TranscriptActions["forkFrom"]>>(),
					pinChapter: vi.fn<NonNullable<TranscriptActions["pinChapter"]>>(),
				},
				<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
			),
		);
		const focused = () => document.activeElement?.getAttribute("aria-label") ?? null;
		const press = (key: string) =>
		{
			fireEvent.keyDown(
				document.activeElement!,
				{
					key,
				},
			);
			return focused();
		};
		button(container, "Copy").focus();
		const right = press("ArrowRight");
		button(container, "Copy").focus();
		const left = press("ArrowLeft");
		const home = press("Home");
		const end = press("End");
		button(container, "Pin as chapter").focus();
		fireEvent.blur(
			button(container, "Pin as chapter"),
			{
				relatedTarget: document.body,
			},
		);

		expect(
			{
				right,
				left,
				home,
				end,
				stops: Array.from(bar(container).querySelectorAll('[tabindex="0"]')).map((element) =>
					element.getAttribute("aria-label"),
				),
			},
		).toStrictEqual(
			{
				right: "Fork from here",
				left: "Read aloud",
				home: "Copy",
				end: "Read aloud",
				stops: ["Pin as chapter"],
			},
		);
	});

	it.each([
		{
			name: "an answer's bar",
			actions: <AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		},
		{
			name: "a side chat answer's bar",
			actions: (
				<SideChatAnswerActions
					text="Hello"
					getHtml={() => undefined}
					alwaysVisible={false}
					branching={false}
					onAddToPrompt={undefined}
					onBranch={vi.fn<() => void>()}
				/>
			),
		},
	])(
		"reveals $name from Show message actions onto its ringed root for good, Copy keeping the stop, and ArrowRight moves to Copy",
		({actions}) =>
		{
			const {container} = render(actions);
			const show = showActions(container)!;
			const showIsSrOnly = show.className.split(" ").includes("sr-only");
			fireEvent.click(show);
			const classes = bar(container).className.split(" ");
			const revealed =
			{
				showIsSrOnly,
				showRendered: showActions(container) !== null,
				barRevealed: bar(container).hasAttribute("data-revealed"),
				rootFocused: document.activeElement === bar(container),
				rootTabIndex: bar(container).tabIndex,
				copyTabIndex: button(container, "Copy").tabIndex,
				ring: [
					"focus-visible:rounded",
					"outline-none",
					"focus-visible:outline-hidden",
					"forced-colors:focus-visible:-outline-offset-2",
					"focus-visible:[box-shadow:inset_0_0_0_var(--cds-ring-focus-width,1px)_var(--cds-fill-accent,Highlight)]",
				].filter((c) => !classes.includes(c)),
			};
			fireEvent.keyDown(
				bar(container),
				{
					key: "ArrowRight",
				},
			);
			const afterArrow = document.activeElement?.getAttribute("aria-label") ?? null;
			act(() =>
			{
				button(container, "Copy").blur();
			});

			expect(
				{
					...revealed,
					afterArrow,
					afterLeaving:
					{
						showRendered: showActions(container) !== null,
						barRevealed: bar(container).hasAttribute("data-revealed"),
					},
				},
			).toStrictEqual(
				{
					showIsSrOnly: true,
					showRendered: false,
					barRevealed: true,
					rootFocused: true,
					rootTabIndex: -1,
					copyTabIndex: 0,
					ring: [],
					afterArrow: "Copy",
					afterLeaving:
					{
						showRendered: false,
						barRevealed: false,
					},
				},
			);
		},
	);

	it("reveals the bar as soon as Tab lands on the empty sr-only button, focusing its root", () =>
	{
		const {container, getByRole} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const show = getByRole(
			"button",
			{
				name: /^Show message actions for /,
			},
		);
		fireEvent.focus(show);

		expect(
			{
				text: show.textContent,
				barRevealed: bar(container).hasAttribute("data-revealed"),
				rootFocused: document.activeElement === bar(container),
				copyTabIndex: button(container, "Copy").tabIndex,
			},
		).toStrictEqual(
			{
				text: "",
				barRevealed: true,
				rootFocused: true,
				copyTabIndex: 0,
			},
		);
	});

	it("drops Show message actions when focus or the pointer reaches the bar another way, and a remounted row starts with it again", () =>
	{
		const actions = withActions(
			{
				pinChapter: vi.fn<NonNullable<TranscriptActions["pinChapter"]>>(),
			},
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const reach = (enter: (container: HTMLElement) => void) =>
		{
			const {container, unmount} = render(actions);
			const before = showActions(container) !== null;
			enter(container);
			const state =
			{
				before,
				after: showActions(container) !== null,
				focused: document.activeElement?.getAttribute("aria-label") ?? null,
				pinTabIndex: button(container, "Pin as chapter").tabIndex,
			};
			unmount();
			return state;
		};

		expect(
			{
				focus: reach((container) =>
				{
					act(() =>
					{
						button(container, "Pin as chapter").focus();
					});
				}),
				pointer: reach((container) =>
				{
					fireEvent.pointerEnter(bar(container));
				}),
			},
		).toStrictEqual(
			{
				focus:
				{
					before: true,
					after: false,
					focused: "Pin as chapter",
					pinTabIndex: 0,
				},
				pointer:
				{
					before: true,
					after: false,
					focused: null,
					pinTabIndex: -1,
				},
			},
		);
	});

	it("always shows the toolbar on coarse-pointer or hover-less devices, without the fade transition", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const classes = bar(container).className.split(" ");

		expect(
			[
				"pointer-coarse:opacity-100",
				"pointer-coarse:pointer-events-auto",
				"[@media(hover:none)]:opacity-100",
				"[@media(hover:none)]:pointer-events-auto",
				"motion-safe:pointer-coarse:transition-none",
			].filter((c) => !classes.includes(c)),
		).toStrictEqual([]);
	});

	it("hides the toolbar again once focus leaves it", () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		fireEvent.click(showActions(container)!);
		fireEvent.blur(
			button(container, "Copy"),
			{
				relatedTarget: document.body,
			},
		);

		expect(
			{
				revealed: bar(container).hasAttribute("data-revealed"),
				copyTabIndex: button(container, "Copy").tabIndex,
			},
		).toStrictEqual(
			{
				revealed: false,
				copyTabIndex: 0,
			},
		);
	});

	it("announces a copy in an sr-only status region instead of a visible bubble", async () =>
	{
		const {container} = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		);
		const status = () => container.querySelector('[role="status"]');
		const before = status()?.textContent ?? null;
		await actAndSettle(() =>
		{
			fireEvent.click(button(container, "Copy"));
		});

		expect(
			{
				before,
				after: status()?.textContent ?? null,
				srOnly: status()?.className.split(" ").includes("sr-only") ?? false,
			},
		).toStrictEqual(
			{
				before: "",
				after: "Copied",
				srOnly: true,
			},
		);
	});
});

describe("message actions states (upstream 2026-11-01)", () =>
{
	const toolbarAttrs = (element: Element | null) =>
		element === null
			? null
			:
				{
					testId: element.getAttribute("data-testid"),
					size: element.getAttribute("data-size"),
				};

	it("tags the user, assistant and waiting toolbars as upstream and marks each data-size xs", () =>
	{
		const user = toolbarAttrs(
			bar(
				render(<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />).container,
			),
		);
		cleanup();
		const assistant = toolbarAttrs(
			bar(
				render(<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />)
					.container,
			),
		);
		cleanup();
		const waiting = toolbarAttrs(
			render(<WaitingMessageActions text="Hi" />).container.querySelector("[role=toolbar]"),
		);

		expect(
			{
				user,
				assistant,
				waiting,
			},
		).toStrictEqual(
			{
				user:
				{
					testId: "user-message-actions",
					size: "xs",
				},
				assistant:
				{
					testId: "message-actions",
					size: "xs",
				},
				waiting:
				{
					testId: "user-message-actions",
					size: "xs",
				},
			},
		);
	});

	function receiptLayout(container: HTMLElement)
	{
		const receipt = button(container, "Read by Claude");
		const separator = bar(container).querySelector("[data-testid=epitaxy-row-words-end]");
		return {
			// The bar's flex items in DOM order, each named by the control it holds.
			children: Array.from(bar(container).children).map((child) =>
			{
				if (child.matches("time")) return "time";
				if (child.getAttribute("role") === "status") return "status";
				const control = child.matches("button") ? child : child.querySelector("button");
				return control?.getAttribute("aria-label") ?? child.getAttribute("data-testid") ?? child.tagName;
			}),
			// The bar's flex item holding the receipt: the button itself, or the tooltip anchor around it.
			receipt: ["order-first", "me-0"].filter((c) =>
				(Array.from(bar(container).children).find((child) => child.contains(receipt))?.className ?? "")
					.split(" ")
					.includes(c),
			),
			separator:
				separator === null
					? null
					:
						{
							ariaHidden: separator.getAttribute("aria-hidden"),
							className: separator.className,
						},
		};
	}

	it("panels: leads the user toolbar with the receipt (order-first me-0) and a · separator shown when something follows the time", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />,
		);

		expect(receiptLayout(container)).toStrictEqual(
			{
				children: [
					"time",
					"Read by Claude",
					"epitaxy-row-words-end",
					"Copy",
					"status",
					"Rewind to here",
					"Fork from here",
				],
				receipt: ["order-first", "me-0"],
				separator:
				{
					ariaHidden: "true",
					className:
						"hidden min-h-control items-center self-center pe-0.5 text-caption text-muted-as-secondary before:content-['·'] [:has(>time)~&:not(:last-child)]:flex",
				},
			},
		);
	});

	it("panels: draws no separator without the receipt", () =>
	{
		const {container} = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
		);
		expect(bar(container).querySelector("[data-testid=epitaxy-row-words-end]")).toBeNull();
	});

	it("without panels: keeps the receipt after the time with no separator", () =>
	{
		const {container} = render(
			<PanelsOff>
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />
			</PanelsOff>,
		);

		expect(receiptLayout(container)).toStrictEqual(
			{
				children: ["time", "Read by Claude", "Copy", "status", "Rewind to here", "Fork from here"],
				receipt: [],
				separator: null,
			},
		);
	});

	it("panels: sentence-cases the user time as a block box, leaving the assistant time alone", () =>
	{
		const user = render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />,
		).container.querySelector("time")!.className;
		cleanup();
		const assistant = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		).container.querySelector("time")!.className;
		cleanup();
		const userOff = render(
			<PanelsOff>
				<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} />
			</PanelsOff>,
		).container.querySelector("time")!.className;

		expect(
			{
				user,
				assistantCased: assistant.split(" ").includes("first-letter:uppercase"),
				userOff,
			},
		).toStrictEqual(
			{
				user: "block h-control content-center pe-[6px] text-[11px]/[17px] text-ink-muted tabular-nums outline-none first-letter:uppercase",
				assistantCased: false,
				userOff:
					"flex h-control items-center pe-[6px] text-[11px]/[17px] text-ink-muted tabular-nums outline-none",
			},
		);
	});

	it("panels: starts the assistant time 12px from the last button (flat-look ms-1 on ps-2)", () =>
	{
		const spacing = (className: string) => className.split(" ").filter((c) => /^[mp]s-/.test(c));
		const on = render(
			<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />,
		).container.querySelector("time")!.className;
		cleanup();
		const off = render(
			<PanelsOff>
				<AssistantMessageActions message={MESSAGE} text="Hello" timestamp={TIMESTAMP} details={[]} />
			</PanelsOff>,
		).container.querySelector("time")!.className;

		expect(
			{
				on: spacing(on),
				off: spacing(off),
			},
		).toStrictEqual(
			{
				on: ["ps-2", "ms-1"],
				off: ["ps-3"],
			},
		);
	});

	it("fades the waiting row's reveal-on-hover group with the bar's timing: out 60ms at once, hover in after 100ms, focus anywhere in the row in at once", () =>
	{
		const {container} = render(<WaitingMessageActions text="Hi" />);
		const group = container.querySelector("[data-cds-reveal-on-hover]");
		const classes = group?.className.split(" ") ?? [];

		expect(
			{
				found: group !== null,
				legacy: container.querySelector("[data-reveal-on-hover]") !== null,
				bareDelay: classes.includes("motion-safe:delay-100"),
				missing: [
					"motion-safe:duration-[60ms]",
					"motion-safe:delay-0",
					"motion-safe:group-hover/msg:duration-[120ms]",
					"motion-safe:group-hover/msg:delay-100",
					"motion-safe:focus-within:duration-[120ms]",
					"motion-safe:focus-within:delay-0",
					"group-focus-within/msg:opacity-100",
					"motion-safe:group-focus-within/msg:duration-[120ms]",
					"motion-safe:group-focus-within/msg:delay-0",
					"motion-safe:pointer-coarse:transition-none",
				].filter((c) => !classes.includes(c)),
			},
		).toStrictEqual(
			{
				found: true,
				legacy: false,
				bareDelay: false,
				missing: [],
			},
		);
	});
});

describe("pointer-forked receipt mark (user-row-read-receipt T1)", () =>
{
	/** Stubs `matchMedia` so only upstream's touch query `(pointer: coarse), (hover: none)` matches, when `touch`. */
	function stubPointer(touch: boolean)
	{
		vi.stubGlobal("matchMedia", (query: string) => (
		{
			matches: touch && query === "(pointer: coarse), (hover: none)",
			media: query,
			addEventListener: () => undefined,
			removeEventListener: () => undefined,
		}));
	}

	function readByClaude()
	{
		return render(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />,
		).container;
	}

	function tooltips(): string[]
	{
		return Array.from(document.querySelectorAll('[role="tooltip"]')).map((tip) => tip.textContent);
	}

	it("fine pointer: a click opens the Read by Claude tooltip and keeps focus on the button, with no dialog", () =>
	{
		stubPointer(false);
		const container = readByClaude();
		const receipt = button(container, "Read by Claude");
		act(() =>
		{
			receipt.focus();
		});
		fireEvent.click(receipt);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		expect(
			{
				tooltips: tooltips(),
				dialogs: document.querySelectorAll('[role="dialog"]').length,
				focused: document.activeElement === receipt,
			},
		).toStrictEqual(
			{
				tooltips: ["Read by Claude"],
				dialogs: 0,
				focused: true,
			},
		);
	});

	it("fine pointer: the tooltip a click opened closes when the pointer leaves", () =>
	{
		stubPointer(false);
		const container = readByClaude();
		const receipt = button(container, "Read by Claude");
		fireEvent.pointerEnter(receipt);
		fireEvent.click(receipt);
		const opened = tooltips();
		fireEvent.pointerLeave(receipt);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		expect(
			{
				opened,
				left: tooltips(),
			},
		).toStrictEqual(
			{
				opened: ["Read by Claude"],
				left: [],
			},
		);
	});

	it("fine pointer: keyboard focus opens the tooltip", () =>
	{
		stubPointer(false);
		const container = readByClaude();
		act(() =>
		{
			button(container, "Read by Claude").focus();
		});
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});
		expect(tooltips()).toStrictEqual(["Read by Claude"]);
	});

	it("touch / no hover: keeps upstream's InfoTip, whose click opens a Read by Claude dialog", async () =>
	{
		stubPointer(true);
		const container = readByClaude();
		const receipt = button(container, "Read by Claude");
		const attributes =
		{
			hasPopup: receipt.getAttribute("aria-haspopup"),
			infoTip: receipt.hasAttribute("data-info-tip"),
		};
		await actAndSettle(() =>
		{
			fireEvent.click(receipt);
		});
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(50);
		});
		const dialog = document.querySelector('[role="dialog"]');
		expect(
			{
				attributes,
				dialog:
				{
					label: dialog?.getAttribute("aria-label"),
					text: dialog?.textContent,
				},
			},
		).toStrictEqual(
			{
				attributes:
				{
					hasPopup: "dialog",
					infoTip: true,
				},
				dialog:
				{
					label: "Read by Claude",
					text: "Read by Claude",
				},
			},
		);
	});

	it("fine pointer: a stacked waiting row's Unread is a dimmed xs-control button whose click shows its tooltip and marks it popup-open", () =>
	{
		stubPointer(false);
		const {container} = render(
			<PanelsOff>
				<WaitingMessageActions text="two" stacked />
			</PanelsOff>,
		);
		const unread = button(container, "Unread");
		const classes = unread.className.split(" ");
		const at =
		{
			infoTip: unread.hasAttribute("data-info-tip"),
			button: ["h-control", "w-control", "opacity-50", "data-[popup-open]:opacity-100"].every((c) =>
				classes.includes(c),
			),
		};
		fireEvent.click(unread);
		expect(
			{
				at,
				tooltips: tooltips(),
				popupOpen: unread.hasAttribute("data-popup-open"),
			},
		).toStrictEqual(
			{
				at:
				{
					infoTip: false,
					button: true,
				},
				tooltips: ["Unread"],
				popupOpen: true,
			},
		);
	});

	it("server render draws the button form, as upstream's false server snapshot does", () =>
	{
		const html = renderToString(
			<UserMessageActions message={MESSAGE} text="Hi" timestamp={TIMESTAMP} details={[]} readByClaude />,
		);
		expect(
			{
				label: html.includes('aria-label="Read by Claude"'),
				hasPopup: html.includes("aria-haspopup"),
			},
		).toStrictEqual(
			{
				label: true,
				hasPopup: false,
			},
		);
	});
});

describe("waiting row toolbar roving (upstream n0 MessageActions with RC defaults)", () =>
{
	function stopsIn(root: Element): string[]
	{
		return [...root.querySelectorAll('[tabindex="0"]')].map(
			(element) => element.getAttribute("aria-label") ?? element.textContent,
		);
	}

	function activeLabel(): string | null
	{
		return document.activeElement?.getAttribute("aria-label") ?? null;
	}

	it("makes a stacked non-panels waiting bar one roving stop, the Unread receipt, through Copy to Send now", () =>
	{
		const {container} = render(
			<PanelsOff>
				<WaitingMessageActions text="two" stacked onCancel={() => undefined}>
					<button type="button" aria-label="Send now" />
				</WaitingMessageActions>
			</PanelsOff>,
		);
		const toolbar = container.querySelector<HTMLElement>("[role=toolbar]")!;
		const unread = button(container, "Unread");
		const stops = stopsIn(toolbar);
		act(() =>
		{
			unread.focus();
		});
		fireEvent.keyDown(
			unread,
			{
				key: "ArrowRight",
			},
		);
		const afterRight = activeLabel();
		fireEvent.keyDown(
			document.activeElement!,
			{
				key: "End",
			},
		);
		const afterEnd = activeLabel();

		expect(
			{
				stops,
				afterRight,
				afterEnd,
				cds: toolbar.getAttribute("data-cds"),
				reveal: toolbar.getAttribute("data-reveal"),
				tabIndex: toolbar.getAttribute("tabindex"),
			},
		).toStrictEqual(
			{
				stops: ["Unread"],
				afterRight: "Copy",
				afterEnd: "Send now",
				cds: "MessageActions",
				reveal: "fade",
				tabIndex: "-1",
			},
		);
	});

	it("makes Copy the single stop on the head waiting row", () =>
	{
		const {container} = render(
			<WaitingMessageActions text="one">
				<button type="button" aria-label="Send now" />
			</WaitingMessageActions>,
		);

		expect(stopsIn(container.querySelector("[role=toolbar]")!)).toStrictEqual(["Copy"]);
	});
});
