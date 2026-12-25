// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {Composer} from "../src/components/composer";
import {preloadComposerSurfaces} from "../src/components/composer-surfaces-entry";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastContext, type ToastOptions} from "../src/components/toast-context";
import {useTranscriptModeShortcut} from "../src/hooks/use-session-transcript-mode";
import {announce} from "../src/lib/live-announcer";
import {bindingsFor} from "../src/lib/shortcuts/match";
import {SHORTCUTS} from "../src/lib/shortcuts/registry";
import {TRANSCRIPT_MODES, type TranscriptMode} from "../src/lib/transcript-mode";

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
function FocusProbe({onSend, toast}: {onSend: (prompt: string) => void; toast: (options: ToastOptions) => void})
{
	const {mode, focusView} = useTranscriptModeShortcut("session-focus-command");
	return (
		<ToastContext.Provider value={toast}>
			<output aria-label="transcript mode">{mode}</output>
			<Composer variant="session" draftKey="session-focus-command" onSend={onSend} focusView={focusView} />
		</ToastContext.Provider>
	);
}

function renderProbe(sessionId: string, hasThinking = true)
{
	return render(
		<SettingsProvider>
			<Probe sessionId={sessionId} hasThinking={hasThinking} />
		</SettingsProvider>,
	);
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

	it("starts in Focus and cycles back through it while Focus is the stored default, announcing each view", () =>
	{
		localStorage.setItem("ccp-default-view-is-focus", "true");
		renderProbe("session-focus-default");
		const modes = [currentMode()];
		for (let i = 0; i < 4; i++)
		{
			pressCtrlO();
			modes.push(currentMode());
		}
		expect(
			{
				modes,
				announcements: vi.mocked(announce).mock.calls,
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

	it("changes only the current session, so a second session keeps its own mode", () =>
	{
		const first = renderProbe("session-own-a");
		pressCtrlO();
		const firstAfter = currentMode();
		first.unmount();

		const second = renderProbe("session-own-b");
		const secondInitial = currentMode();
		pressCtrlO();
		pressCtrlO();
		const secondAfter = currentMode();
		second.unmount();

		renderProbe("session-own-a");
		const firstRevisited = currentMode();

		expect(
			{
				firstAfter,
				secondInitial,
				secondAfter,
				firstRevisited,
			},
		).toStrictEqual(
			{
				firstAfter: "thinking",
				secondInitial: "normal",
				secondAfter: "verbose",
				firstRevisited: "thinking",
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
			<SettingsProvider>
				<Probe sessionId="session-composer" hasThinking />
				<textarea aria-label="composer" />
			</SettingsProvider>,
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
		const toast = vi.fn<(options: ToastOptions) => void>();
		render(
			<SettingsProvider>
				<FocusProbe onSend={onSend} toast={toast} />
			</SettingsProvider>,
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
