// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {Composer} from "../src/components/composer";
import {preloadComposerSurfaces} from "../src/components/composer-surfaces-entry";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastContext, type ToastOptions} from "../src/components/toast-context";
import {useTranscriptModeShortcut} from "../src/hooks/use-session-transcript-mode";
import {announce} from "../src/lib/live-announcer";
import {bindingsFor} from "../src/lib/shortcuts/match";
import {SHORTCUTS} from "../src/lib/shortcuts/registry";
import {TRANSCRIPT_MODES, TRANSCRIPT_VIEW_NUDGE_STORAGE_KEY, type TranscriptMode} from "../src/lib/transcript-mode";

vi.mock("../src/lib/live-announcer", () => (
{
	announce: vi.fn<(text: string, key: string) => void>(),
}));

class MemoryStorage implements Storage
{
	readonly values = new Map<string, string>();
	get length(): number
	{
		return this.values.size;
	}
	clear(): void
	{
		this.values.clear();
	}
	getItem(key: string): string | null
	{
		return this.values.get(key) ?? null;
	}
	key(index: number): string | null
	{
		return [...this.values.keys()][index] ?? null;
	}
	removeItem(key: string): void
	{
		this.values.delete(key);
	}
	setItem(key: string, value: string): void
	{
		this.values.set(key, value);
	}
}

function Probe({sessionId, hasThinking}: {sessionId: string; hasThinking: boolean})
{
	const {mode, makeDefault} = useTranscriptModeShortcut(
		sessionId,
		{
			hasThinking,
		},
	);
	return (
		<>
			<output aria-label="transcript mode">{mode}</output>
			{TRANSCRIPT_MODES.map((option) => (
				<button
					key={option}
					type="button"
					onClick={() =>
					{
						makeDefault(option);
					}}
				>
					{`Make ${option} the default`}
				</button>
			))}
		</>
	);
}

/** A session page's view and composer, the two ends of `/focus`. */
function FocusProbe({onSend}: {onSend: (prompt: string) => void})
{
	const {mode, focusView} = useTranscriptModeShortcut("session-focus-command");
	return (
		<>
			<output aria-label="transcript mode">{mode}</output>
			<Composer variant="session" draftKey="session-focus-command" onSend={onSend} focusView={focusView} />
		</>
	);
}

const toast = vi.fn<(options: ToastOptions) => void>();

function Providers({children}: {children: ReactNode})
{
	return (
		<SettingsProvider>
			<ToastContext.Provider value={toast}>{children}</ToastContext.Provider>
		</SettingsProvider>
	);
}

function renderProbe(sessionId: string, hasThinking = true)
{
	return render(
		<Probe sessionId={sessionId} hasThinking={hasThinking} />,
		{
			wrapper: Providers,
		},
	);
}

function restFor(ms: number)
{
	act(() =>
	{
		vi.advanceTimersByTime(ms);
	});
}

/** The titles of the toasts shown so far. */
function toastMessages(): string[]
{
	return toast.mock.calls.map(([{message}]) => message);
}

function currentMode(): string | null
{
	return screen.getByLabelText("transcript mode").textContent;
}

function makeDefaultAndRead(mode: TranscriptMode)
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: `Make ${mode} the default`,
			},
		),
	);
	return {
		mode: currentMode(),
		focus: localStorage.getItem("ccp-default-view-is-focus"),
		verbosity: localStorage.getItem("ccp-verbosity"),
	};
}

function pressCtrlO(init: KeyboardEventInit = {}): KeyboardEvent
{
	const event = new KeyboardEvent(
		"keydown",
		{
			key: "o",
			code: "KeyO",
			ctrlKey: true,
			bubbles: true,
			cancelable: true,
			...init,
		},
	);
	act(() =>
	{
		document.body.dispatchEvent(event);
	});
	return event;
}

beforeAll(async () =>
{
	await preloadComposerSurfaces();
});

beforeEach(() =>
{
	vi.stubGlobal("localStorage", new MemoryStorage());
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.mocked(announce).mockClear();
	vi.useRealTimers();
	toast.mockClear();
});

describe("⌃O transcript mode shortcut", () =>
{
	it("is enabled and bound to ctrl+o on mac and non-mac", () =>
	{
		expect(
			{
				enabled: SHORTCUTS.transcript_view.enabled,
				mac: bindingsFor("transcript_view", true),
				nonMac: bindingsFor("transcript_view", false),
			},
		).toStrictEqual(
			{
				enabled: true,
				mac: [
					{
						key: "o",
						code: "KeyO",
						modifiers: ["ctrl"],
						platform: "mac",
					},
				],
				nonMac: [
					{
						key: "o",
						code: "KeyO",
						modifiers: ["ctrl"],
						platform: "non-mac",
					},
				],
			},
		);
	});

	it("cycles Normal → Thinking → Verbose → Normal and prevents the browser default", () =>
	{
		renderProbe("session-cycle-a");
		const modes = [currentMode()];
		const prevented: boolean[] = [];
		for (let i = 0; i < 3; i++)
		{
			prevented.push(pressCtrlO().defaultPrevented);
			modes.push(currentMode());
		}
		expect(
			{
				modes,
				prevented,
			},
		).toStrictEqual(
			{
				modes: ["normal", "thinking", "verbose", "normal"],
				prevented: [true, true, true],
			},
		);
	});

	it("cycles back through a Focus default, announcing each view, and offers the view it rests on as the default", () =>
	{
		vi.useFakeTimers();
		localStorage.setItem("ccp-default-view-is-focus", "true");
		localStorage.setItem(
			TRANSCRIPT_VIEW_NUDGE_STORAGE_KEY,
			JSON.stringify(
				{
					focus: "session-other",
					normal: "session-other",
				},
			),
		);
		renderProbe("session-focus-default");
		const modes = [currentMode()];
		for (let i = 0; i < 4; i++)
		{
			pressCtrlO();
			modes.push(currentMode());
		}
		const announcements = [...vi.mocked(announce).mock.calls];
		restFor(1500);
		const restingOnDefault = toastMessages();
		pressCtrlO();
		restFor(1500);
		const nudge = toast.mock.calls[0]?.[0];
		act(() => nudge?.action?.onAction());
		expect(
			{
				modes,
				announcements,
				restingOnDefault,
				toasts: toast.mock.calls.map(([options]) => options),
				defaultIsFocus: localStorage.getItem("ccp-default-view-is-focus"),
				nudgeState: JSON.parse(localStorage.getItem(TRANSCRIPT_VIEW_NUDGE_STORAGE_KEY) ?? "null"),
			},
		).toStrictEqual(
			{
				modes: ["focus", "normal", "thinking", "verbose", "focus"],
				announcements: [
					["Transcript view: Normal", "transcript-view"],
					["Transcript view: Thinking", "transcript-view"],
					["Transcript view: Verbose", "transcript-view"],
					["Transcript view: Focus", "transcript-view"],
				],
				restingOnDefault: [],
				toasts: [
					{
						kind: "success",
						message: "Make Normal your default view?",
						description:
							"You’ve picked Normal in more than one session. You can change the default anytime in Settings.",
						action:
						{
							label: "Make default",
							onAction: expect.any(Function),
						},
					},
					{
						kind: "success",
						message: "Normal is now the default view.",
					},
				],
				defaultIsFocus: "false",
				nudgeState:
				{
					focus: "session-other",
					normal: true,
				},
			},
		);
	});

	it("makes Focus the default without losing the verbosity underneath, and clears it for any other view", () =>
	{
		renderProbe("session-make-default");
		expect([
			makeDefaultAndRead("thinking"),
			makeDefaultAndRead("focus"),
			makeDefaultAndRead("verbose"),
		]).toStrictEqual([
			{
				mode: "thinking",
				focus: "false",
				verbosity: "thinking",
			},
			{
				mode: "focus",
				focus: "true",
				verbosity: "thinking",
			},
			{
				mode: "verbose",
				focus: "false",
				verbosity: "verbose",
			},
		]);
	});

	it("changes only the current session, and nudges after resting on a view picked in another one", () =>
	{
		vi.useFakeTimers();
		const probe = renderProbe("session-own-a");
		const steps: unknown[] = [];
		const show = (sessionId: string) =>
		{
			probe.rerender(<Probe sessionId={sessionId} hasThinking />);
			steps.push([sessionId, currentMode()]);
		};
		const pressAndRest = (ms: number) =>
		{
			pressCtrlO();
			restFor(ms);
			steps.push([currentMode(), ms, toastMessages()]);
		};
		pressAndRest(1500);
		show("session-own-b");
		// Another pick within the rest cancels Thinking's nudge.
		pressAndRest(1499);
		pressAndRest(1500);
		// So does leaving the session.
		show("session-own-c");
		pressAndRest(1499);
		show("session-own-a");
		restFor(1500);
		pressAndRest(1499);
		restFor(1);

		expect(
			{
				steps,
				toasts: toastMessages(),
				nudgeState: JSON.parse(localStorage.getItem(TRANSCRIPT_VIEW_NUDGE_STORAGE_KEY) ?? "null"),
			},
		).toStrictEqual(
			{
				steps: [
					["thinking", 1500, []],
					["session-own-b", "normal"],
					["thinking", 1499, []],
					["verbose", 1500, []],
					["session-own-c", "normal"],
					["thinking", 1499, []],
					["session-own-a", "thinking"],
					["verbose", 1499, []],
				],
				toasts: ["Make Verbose your default view?"],
				nudgeState:
				{
					thinking: "session-own-a",
					verbose: true,
				},
			},
		);
	});

	it("keeps a pick that equals the default when the default moves away from it", () =>
	{
		const picked = renderProbe("session-default-pick");
		const pickedModes = [currentMode()];
		for (let i = 0; i < 3; i++)
		{
			pressCtrlO();
			pickedModes.push(currentMode());
		}
		makeDefaultAndRead("normal");
		picked.unmount();

		const untouched = renderProbe("session-no-pick");
		const untouchedModes = [currentMode(), makeDefaultAndRead("verbose").mode];
		untouched.unmount();

		const pickedAgain = renderProbe("session-default-pick");
		pickedModes.push(currentMode());
		pickedAgain.unmount();

		renderProbe("session-no-pick");
		untouchedModes.push(currentMode());

		expect(
			{
				pickedModes,
				untouchedModes,
			},
		).toStrictEqual(
			{
				pickedModes: ["normal", "thinking", "verbose", "normal", "normal"],
				untouchedModes: ["normal", "verbose", "verbose"],
			},
		);
	});

	it("skips Thinking when the session has none", () =>
	{
		renderProbe("session-no-thinking", false);
		const modes = [currentMode()];
		pressCtrlO();
		modes.push(currentMode());
		pressCtrlO();
		modes.push(currentMode());
		expect(modes).toStrictEqual(["normal", "verbose", "normal"]);
	});

	it("ignores the key during IME composition", () =>
	{
		renderProbe("session-ime");
		const event = pressCtrlO(
			{
				isComposing: true,
			},
		);
		expect(
			{
				mode: currentMode(),
				prevented: event.defaultPrevented,
			},
		).toStrictEqual(
			{
				mode: "normal",
				prevented: false,
			},
		);
	});

	it("fires while focus is in the composer", () =>
	{
		render(
			<>
				<Probe sessionId="session-composer" hasThinking />
				<textarea aria-label="composer" />
			</>,
			{
				wrapper: Providers,
			},
		);
		const composer = screen.getByLabelText("composer");
		composer.focus();
		const event = new KeyboardEvent(
			"keydown",
			{
				key: "o",
				code: "KeyO",
				ctrlKey: true,
				bubbles: true,
				cancelable: true,
			},
		);
		act(() =>
		{
			composer.dispatchEvent(event);
		});
		expect(
			{
				mode: currentMode(),
				prevented: event.defaultPrevented,
			},
		).toStrictEqual(
			{
				mode: "thinking",
				prevented: true,
			},
		);
	});
});

describe("/focus in a session", () =>
{
	it("switches the view, returns to the one before it, and keeps a bad argument in the composer", () =>
	{
		const onSend = vi.fn<(prompt: string) => void>();
		render(
			<FocusProbe onSend={onSend} />,
			{
				wrapper: Providers,
			},
		);
		const textarea = screen.getByRole<HTMLTextAreaElement>(
			"textbox",
			{
				name: "Prompt",
			},
		);
		const submit = (text: string) =>
		{
			fireEvent.change(
				textarea,
				{
					target:
					{
						value: text,
					},
				},
			);
			fireEvent.keyDown(
				textarea,
				{
					key: "Enter",
				},
			);
			return [text, currentMode(), textarea.value];
		};
		pressCtrlO();
		const steps = [
			["⌃O", currentMode(), textarea.value],
			submit("/focus"),
			submit("/focus on"),
			submit("/focus off"),
			submit("/focus maybe"),
		];

		const on: ToastOptions =
		{
			kind: "success",
			message: "Focus view is on.",
			uniqueKey: "epitaxy-focus-command-notice",
		};
		expect(
			{
				steps,
				sent: onSend.mock.calls,
				toasts: toast.mock.calls.map(([options]) => options),
			},
		).toStrictEqual(
			{
				steps: [
					["⌃O", "thinking", ""],
					["/focus", "focus", ""],
					["/focus on", "focus", ""],
					["/focus off", "thinking", ""],
					["/focus maybe", "thinking", "/focus maybe"],
				],
				sent: [],
				toasts: [
					on,
					on,
					{
						kind: "success",
						message: "Focus view is off.",
						uniqueKey: "epitaxy-focus-command-notice",
					},
					{
						kind: "error",
						message: "Unknown argument. Use /focus on or /focus off.",
					},
				],
			},
		);
	});
});
