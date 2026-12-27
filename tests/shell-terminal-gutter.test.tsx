// @vitest-environment jsdom

import type {ITheme} from "ghostty-web";
import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {ShellTerminal} from "../src/components/shell-terminal";
import {TerminalCommandMarks} from "../src/components/terminal-command-marks";
import {encodeTerminalText} from "../src/lib/herdr/terminal-protocol";
import type {GhosttyAppearance} from "../src/lib/server-fns";
import
{
	setTerminalCopyOnSelect,
	setTerminalCursorBlink,
	setTerminalCursorStyle,
	setTerminalScrollback,
} from "../src/lib/terminal-prefs";
import {createPromptMarks, type PromptMarkTerminal} from "../src/lib/terminal-prompt-marks";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {installLocalStorage} from "./fake-storage";
import {findKey, findThemes, installFakeFind} from "./helpers/fake-terminal";

const APPEARANCE: GhosttyAppearance =
{
	fontFamily: "monospace",
	fontSize: 13,
	theme:
	{
		background: "#111318",
		foreground: "#e6e6e6",
		red: "#f14c4c",
	},
};

const ghosttyState = vi.hoisted(() => (
{
	pending: false,
	/** The next loads reject. */
	loadFails: false,
	loads: 0,
	mode: "dark",
	theme:
	{
		ready: true,
		theme: null as ITheme | null,
		finding: null as ITheme | null,
		fontSize: null as number | null,
	},
	fontRequests: [] as string[],
	fits: 0,
	/** Each observed element, with the call that reports it resized. */
	observed: [] as Array<
	{
		element: Element;
		resized: () => void;
	}>,
	scrollbarsDisposed: 0,
	terminals: [] as Array<
	{
		scrollToLine: string[];
		keyHandler: ((event: KeyboardEvent) => boolean) | undefined;
		written: string[];
		focused: number;
		/** The terminal itself. */
		terminal: object;
		options: object;
		selection: string;
		selectionListeners: Array<() => void>;
		disposed: number;
	}>,
	sockets: [] as EventTarget[],
	/** Frames sent, and `close` for a close, by any socket. */
	socketCalls: [] as unknown[],
}));

vi.mock("../src/hooks/use-terminal-theme", () => (
{
	useTerminalTheme: () => (
	{
		...ghosttyState.theme,
		mode: ghosttyState.mode,
	}),
}));

vi.mock("../src/components/load-ghostty", () => (
{
	loadTerminalFont: async ({fontSize, fontFamily}: GhosttyAppearance) =>
	{
		ghosttyState.fontRequests.push(`${fontSize}px ${fontFamily}`);
		return Promise.resolve();
	},
	loadGhostty: async () =>
	{
		ghosttyState.loads++;
		if (ghosttyState.loadFails) throw new Error("Example load failure");
		if (ghosttyState.pending) return new Promise(() => {});
		return {
			appearance: APPEARANCE,
			ghostty:
			{
				Terminal: class
				{
					cols = 80;
					rows = 24;
					viewportY = 0;
					options: object;
					renderer =
					{
						charHeight: 17,
					};
					scrollbar =
					{
						dispose()
						{
							ghosttyState.scrollbarsDisposed++;
						},
					};
					cursorY = 0;
					record: (typeof ghosttyState.terminals)[number] =
					{
						scrollToLine: [],
						keyHandler: undefined,
						written: [],
						focused: 0,
						terminal: this,
						options: {},
						selection: "",
						selectionListeners: [],
						disposed: 0,
					};
					buffer =
					{
						active:
						{
							type: "normal",
							length: 0,
							getLine: () => undefined,
							cursorY: 0,
						},
					};
					constructor(options: object)
					{
						this.options =
						{
							...options,
						};
						this.record.options = this.options;
						ghosttyState.terminals.push(this.record);
					}
					focus()
					{
						this.record.focused++;
					}
					clearSelection()
					{
					}
					hasSelection()
					{
						return this.record.selection !== "";
					}
					getSelection()
					{
						return this.record.selection;
					}
					onSelectionChange(listener: () => void)
					{
						this.record.selectionListeners.push(listener);
						return {
							dispose()
							{
							},
						};
					}
					getScrollbackLength()
					{
						return 0;
					}
					scrollToLine(line: number)
					{
						this.record.scrollToLine.push(String(line));
					}
					scrollToBottom()
					{
						this.record.scrollToLine.push("bottom");
					}
					write(data: Uint8Array | string)
					{
						const text = typeof data === "string" ? data : new TextDecoder().decode(data);
						this.record.written.push(text);
						const feeds = text.split("\n").length - 1;
						this.buffer.active.cursorY += feeds;
					}
					reset()
					{
						this.buffer.active.cursorY = 0;
					}
					onData()
					{
						return {
							dispose()
							{
							},
						};
					}
					onRender()
					{
						return {
							dispose()
							{
							},
						};
					}
					onScroll()
					{
						return {
							dispose()
							{
							},
						};
					}
					onResize()
					{
						return {
							dispose()
							{
							},
						};
					}
					attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean)
					{
						this.record.keyHandler = handler;
					}
					loadAddon()
					{
					}
					open()
					{
					}
					dispose()
					{
						this.record.disposed++;
					}
				},
				FitAddon: class
				{
					proposeDimensions()
					{
						return undefined;
					}
					fit()
					{
						ghosttyState.fits++;
					}
				},
			},
		};
	},
}));

vi.mock("../src/lib/terminal-contrast", () => (
{
	installTerminalContrast: () => () =>
	{
	},
}));

class FakeWebSocket extends EventTarget
{
	static OPEN = 1;
	readyState = 1;
	constructor()
	{
		super();
		ghosttyState.sockets.push(this);
	}
	close()
	{
		ghosttyState.socketCalls.push("close");
	}
	send(data: string)
	{
		ghosttyState.socketCalls.push(JSON.parse(data));
	}
}

class FakeResizeObserver
{
	resized: () => void;
	constructor(resized: () => void)
	{
		this.resized = resized;
	}
	observe(element: Element)
	{
		ghosttyState.observed.push(
			{
				element,
				resized: this.resized,
			},
		);
	}
	disconnect()
	{
	}
}

beforeEach(() =>
{
	ghosttyState.pending = false;
	ghosttyState.loadFails = false;
	ghosttyState.loads = 0;
	ghosttyState.mode = "dark";
	ghosttyState.theme =
	{
		ready: true,
		theme: null,
		finding: null,
		fontSize: null,
	};
	ghosttyState.fontRequests = [];
	ghosttyState.fits = 0;
	ghosttyState.observed = [];
	ghosttyState.scrollbarsDisposed = 0;
	ghosttyState.terminals = [];
	ghosttyState.sockets = [];
	ghosttyState.socketCalls = [];
	vi.stubGlobal("WebSocket", FakeWebSocket);
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function shell(ptyKey = "k", hidden = false)
{
	return (
		<ShellTerminal
			key={ptyKey}
			sessionId="s"
			ptyKey={ptyKey}
			hidden={hidden}
			closeRequested={false}
			onClosed={() =>
			{
			}}
			onRestart={async () =>
			{
			}}
		/>
	);
}

function renderShell()
{
	return render(shell());
}

async function flush(): Promise<void>
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

function receive(frame: object): void
{
	act(() =>
	{
		ghosttyState.sockets.at(-1)?.dispatchEvent(
			new MessageEvent(
				"message",
				{
					data: JSON.stringify(frame),
				},
			),
		);
	});
}

describe("shell terminal gutter geometry", () =>
{
	it("pads the wrapper by pad-md above and below and puts the gutter on the left only, with a hidden scrollbar lane in the mode's colours in place of ghostty's, like upstream", async () =>
	{
		const {container, rerender, unmount} = renderShell();
		await flush();
		const surface = container.querySelector<HTMLElement>("[data-terminal]");
		const wrapper = surface?.parentElement;
		const sliderColours = () =>
			["", "-hover", "-active"].map((state) =>
				wrapper?.style.getPropertyValue(`--terminal-scrollbar-slider${state}`),
			);
		const dark = sliderColours();
		ghosttyState.mode = "light";
		rerender(shell());
		const light = sliderColours();
		const lanes = [...(surface?.children ?? [])].map((lane) => lane.outerHTML);
		const {scrollbarsDisposed} = ghosttyState;
		unmount();
		expect(
			{
				gutter: wrapper?.style.getPropertyValue("--terminal-gutter"),
				wrapperPadding: wrapper?.style.padding,
				surfacePadding: surface?.style.cssText,
				surfaceClasses: surface?.className.split(" "),
				dark,
				light,
				lanes,
				scrollbarsDisposed,
				lanesAfterUnmount: surface?.childElementCount,
			},
		).toStrictEqual(
			{
				gutter: "var(--cds-pad-md)",
				wrapperPadding: "var(--cds-pad-md) 0",
				surfacePadding: "padding-left: var(--terminal-gutter);",
				surfaceClasses: ["relative", "min-h-0", "flex-1", "overflow-hidden", "rounded-b-[inherit]"],
				dark: ["rgba(255, 255, 255, 0.35)", "rgba(255, 255, 255, 0.5)", "rgba(255, 255, 255, 0.6)"],
				light: ["rgba(11, 11, 11, 0.35)", "rgba(11, 11, 11, 0.5)", "rgba(11, 11, 11, 0.6)"],
				lanes: [
					'<div class="scrollbar vertical invisible fade" role="presentation" aria-hidden="true" style="position: absolute; width: 14px; right: 0px; top: 0px; height: 100%;"><div class="slider" style="top: 0px; height: 20px;"></div></div>',
				],
				scrollbarsDisposed: 1,
				lanesAfterUnmount: 0,
			},
		);
	});
});

describe("shell terminal command marks", () =>
{
	const MARKED = "\u001B]133;A\u0007$ \u001B]133;B\u0007ls\r\n\u001B]133;C;\u0007out\r\n\u001B]133;D;1\u0007";

	it("draws a gutter mark for each command the shell marks and scrolls to it on ⌘↓", async () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
		const {container} = renderShell();
		await flush();
		receive(
			{
				type: "opened",
				buffered: encodeTerminalText(`\n\n${MARKED}\n`),
			},
		);
		const marks = [...container.querySelectorAll<HTMLElement>(".xterm-decoration")];
		const terminal = ghosttyState.terminals[0];
		const claimed = terminal?.keyHandler?.(
			new KeyboardEvent(
				"keydown",
				{
					code: "ArrowDown",
					key: "ArrowDown",
					metaKey: true,
				},
			),
		);
		expect(
			{
				marks: marks.map((mark) => [mark.style.top, mark.style.width, mark.style.backgroundColor]),
				claimed,
				scrolled: terminal?.scrollToLine,
				written: terminal?.written.join(""),
			},
		).toStrictEqual(
			{
				marks: [["34px", "3px", "rgb(241, 76, 76)"]],
				claimed: true,
				scrolled: ["-2"],
				written: `\n\n${MARKED}\n`,
			},
		);
	});

	it("rebuilds the marks from the replay when the shell reattaches", async () =>
	{
		const {container} = renderShell();
		await flush();
		receive(
			{
				type: "opened",
				buffered: encodeTerminalText(MARKED),
			},
		);
		receive(
			{
				type: "opened",
				buffered: encodeTerminalText(`\n${MARKED}`),
			},
		);
		expect(
			[...container.querySelectorAll<HTMLElement>(".xterm-decoration")].map((mark) => mark.style.top),
		).toStrictEqual(["17px"]);
	});
});

describe("shell terminal copy on select", () =>
{
	it("copies a dragged selection only while the pref is on", async () =>
	{
		installLocalStorage();
		const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
		vi.stubGlobal(
			"navigator",
			{
				userAgent: "",
				clipboard:
				{
					writeText,
				},
			},
		);
		const {container} = renderShell();
		await flush();
		const terminal = ghosttyState.terminals[0]!;
		const release = () =>
		{
			for (const listener of terminal.selectionListeners) listener();
		};
		const drag = (text: string) =>
		{
			terminal.selection = text;
			document.addEventListener(
				"mouseup",
				release,
				{
					once: true,
				},
			);
			fireEvent.mouseDown(container.querySelector("[data-terminal]")!);
			fireEvent.mouseUp(document.body);
		};
		drag("alice  ");
		setTerminalCopyOnSelect(true);
		drag("bob  ");
		expect(writeText.mock.calls).toStrictEqual([["bob"]]);
	});
});

describe("shell terminal prefs", () =>
{
	it("opens with the stored cursor and scrollback lines, follows changes live in the terminal and its loading caret, and stops blinking while the shell is ended, over an in-flow bar with one secondary cds Button that refits the terminal without resizing the ended shell", async () =>
	{
		installLocalStorage();
		setTerminalCursorStyle("bar");
		setTerminalScrollback(5000);
		const {container, getByRole, unmount} = renderShell();
		await flush();
		const applied = () =>
		{
			const options = ghosttyState.terminals[0]?.options ?? {};
			return ["cursorStyle", "cursorBlink", "scrollback"].map((key) => Reflect.get(options, key));
		};
		const loadingCaret = () => container.querySelector('[data-testid="terminal-pane-placeholder"]')?.innerHTML;
		const opened = applied();
		const openedCaret = loadingCaret();
		act(() =>
		{
			setTerminalCursorStyle("underline");
			setTerminalCursorBlink(false);
			setTerminalScrollback(1000);
		});
		const changed = applied();
		const changedCaret = loadingCaret();
		setTerminalCursorBlink(true);
		receive(
			{
				type: "opened",
				buffered: "",
			},
		);
		receive(
			{
				type: "exit",
				exitCode: 0,
				signal: null,
			},
		);
		const ended = applied();
		const bar = () =>
		{
			const alert = getByRole("alert");
			const buttons = [...alert.querySelectorAll("button")];
			return {
				host: alert.parentElement?.className,
				inTerminalColumn: alert.parentElement?.parentElement === container.firstElementChild,
				cds: alert.getAttribute("data-cds"),
				buttons: buttons.map(cdsButtonAnatomy),
				describedBy: buttons.map(
					(button) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent,
				),
			};
		};
		const exitedBar = bar();
		vi.useFakeTimers();
		const resizeTerminal = () =>
		{
			ghosttyState.fits = 0;
			ghosttyState.socketCalls = [];
			for (const {element, resized} of ghosttyState.observed) if (element.matches("[data-terminal]")) resized();
			vi.advanceTimersByTime(150);
			return {
				fits: ghosttyState.fits,
				sent: [...ghosttyState.socketCalls],
			};
		};
		const resizedWhileEnded = resizeTerminal();
		setTerminalCursorStyle("block");
		const changedWhileEnded = applied();
		receive(
			{
				type: "error",
				message: "Test failure",
			},
		);
		const disconnectedBar = bar();
		fireEvent.click(
			getByRole(
				"button",
				{
					name: "Reconnect",
				},
			),
		);
		const reconnected = applied();
		const resizedWhileReconnected = resizeTerminal();
		unmount();
		setTerminalCursorStyle("bar");
		setTerminalScrollback(10_000);
		expect(
			{
				opened,
				openedCaret,
				changed,
				changedCaret,
				ended,
				exitedBar,
				resizedWhileEnded,
				changedWhileEnded,
				disconnectedBar,
				reconnected,
				resizedWhileReconnected,
				unmounted: applied(),
			},
		).toStrictEqual(
			{
				opened: ["bar", true, 5000],
				openedCaret:
					'<span aria-hidden="true" data-blink="true" data-cursor-style="bar" dir="ltr" class="pointer-events-none flex h-[1lh] w-[1ch] items-end opacity-50" style="line-height: normal; font-family: monospace; font-size: 13px;"><span class="bg-[var(--color-primary)] h-full w-px terminal-caret" style="background-color: rgb(230, 230, 230);"></span></span>',
				changed: ["underline", false, 1000],
				changedCaret:
					'<span aria-hidden="true" data-blink="false" data-cursor-style="underline" dir="ltr" class="pointer-events-none flex h-[1lh] w-[1ch] items-end opacity-50" style="line-height: normal; font-family: monospace; font-size: 13px;"><span class="bg-[var(--color-primary)] h-px w-full" style="background-color: rgb(230, 230, 230);"></span></span>',
				ended: ["underline", false, 1000],
				exitedBar:
				{
					host: "max-h-full shrink-0 overflow-y-auto px-sm pt-xs",
					inTerminalColumn: true,
					cds: "Banner",
					buttons: [restingCdsButton("secondary", "Restart shell")],
					describedBy: ["Shell exited"],
				},
				resizedWhileEnded:
				{
					fits: 1,
					sent: [],
				},
				changedWhileEnded: ["block", false, 1000],
				disconnectedBar:
				{
					host: "max-h-full shrink-0 overflow-y-auto px-sm pt-xs",
					inTerminalColumn: true,
					cds: "Banner",
					buttons: [restingCdsButton("secondary", "Reconnect")],
					describedBy: ["Shell disconnected: Test failure"],
				},
				reconnected: ["block", true, 1000],
				resizedWhileReconnected:
				{
					fits: 1,
					sent: [
						{
							type: "resize",
							cols: 80,
							rows: 24,
						},
					],
				},
				unmounted: ["block", true, 1000],
			},
		);
	});
});

describe("shell terminal without a terminal to show", () =>
{
	it("centres Couldn’t load the terminal over the pane with a focused Try again that loads it once per press, and centres a shell that ended before it showed anything, while a shell that ends later keeps its terminal above the bar", async () =>
	{
		ghosttyState.loadFails = true;
		const {container, getByRole} = renderShell();
		await flush();
		const centred = () =>
		{
			const placeholder = container.querySelector("[data-pane-placeholder]");
			const buttons = [...(placeholder?.querySelectorAll("button") ?? [])];
			return {
				frame: placeholder?.parentElement?.parentElement?.className,
				role: placeholder?.firstElementChild?.getAttribute("role"),
				icons: placeholder?.querySelectorAll("[data-cds=Icon], svg").length,
				copy: [...(placeholder?.querySelectorAll("p") ?? [])].map((line) => line.textContent),
				buttons: buttons.map(cdsButtonAnatomy),
				describedBy: buttons.map(
					(button) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent,
				),
				focused: buttons.map((button) => button === document.activeElement),
				terminalHidden: container.querySelector("[data-terminal]")?.classList.contains("invisible"),
				bar: container.querySelector("[data-cds=Banner]") !== null,
			};
		};
		const press = (name: string) =>
		{
			fireEvent.click(
				getByRole(
					"button",
					{
						name,
					},
				),
			);
		};
		const failed = centred();
		const loadsBeforePress = ghosttyState.loads;
		press("Try again");
		const retrying = container
			.querySelector('[data-testid="terminal-pane-placeholder"]')
			?.getAttribute("aria-label");
		await flush();
		const failedAgain = centred();
		const loadsAfterPress = ghosttyState.loads;
		ghosttyState.loadFails = false;
		press("Try again");
		await flush();
		const loaded =
		{
			...centred(),
			loads: ghosttyState.loads,
			terminals: ghosttyState.terminals.length,
			sockets: ghosttyState.sockets.length,
		};
		receive(
			{
				type: "error",
				message: "Shell not found",
			},
		);
		const endedUnseen = centred();
		receive(
			{
				type: "error",
				message: "Test failure",
			},
		);
		const disconnectedUnseen = centred();
		press("Reconnect");
		receive(
			{
				type: "opened",
				buffered: "",
			},
		);
		receive(
			{
				type: "exit",
				exitCode: 0,
				signal: null,
			},
		);
		const nothingCentred =
		{
			frame: undefined,
			role: undefined,
			icons: undefined,
			copy: [],
			buttons: [],
			describedBy: [],
			focused: [],
			terminalHidden: false,
			bar: false,
		};
		const loadFailure =
		{
			frame: "absolute inset-0",
			role: "alert",
			icons: 0,
			copy: ["Couldn’t load the terminal"],
			buttons: [restingCdsButton("secondary", "Try again", "sm")],
			describedBy: ["Couldn’t load the terminal"],
			focused: [true],
			terminalHidden: true,
			bar: false,
		};
		expect(
			{
				failed,
				loadsBeforePress,
				retrying,
				failedAgain,
				loadsAfterPress,
				loaded,
				endedUnseen,
				disconnectedUnseen,
				endedSeen: centred(),
			},
		).toStrictEqual(
			{
				failed: loadFailure,
				loadsBeforePress: 1,
				retrying: "Loading",
				failedAgain: loadFailure,
				loadsAfterPress: 2,
				loaded:
				{
					...nothingCentred,
					loads: 3,
					terminals: 1,
					sockets: 1,
				},
				endedUnseen:
				{
					...loadFailure,
					role: null,
					copy: ["Shell exited"],
					buttons: [restingCdsButton("secondary", "Restart shell", "sm")],
					describedBy: ["Shell exited"],
				},
				disconnectedUnseen:
				{
					...loadFailure,
					role: null,
					copy: ["Shell disconnected: Test failure"],
					buttons: [restingCdsButton("secondary", "Reconnect", "sm")],
					describedBy: ["Shell disconnected: Test failure"],
				},
				endedSeen:
				{
					...nothingCentred,
					bar: true,
				},
			},
		);
	});
});

describe("shell terminal theme", () =>
{
	it("swaps the theme, and the font size once its font loads, into the open terminal, keeping the shell and the old colours while the next theme loads, and swaps in the finding variant while its find bar has a current match", async () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
		const {container, rerender} = renderShell();
		await flush();
		act(() =>
		{
			ghosttyState.sockets[0]?.dispatchEvent(new Event("open"));
		});
		const snapshot = () => (
		{
			terminals: ghosttyState.terminals.map(({options, disposed}) => (
			{
				theme: Reflect.get(options, "theme"),
				fontSize: Reflect.get(options, "fontSize"),
				disposed,
			})),
			sockets: ghosttyState.sockets.length,
			socketCalls: [...ghosttyState.socketCalls],
			background: container.querySelector<HTMLElement>("[data-terminal]")?.parentElement?.style.backgroundColor,
			fontRequests: [...ghosttyState.fontRequests],
		});
		const show = (theme: typeof ghosttyState.theme) =>
		{
			ghosttyState.theme = theme;
			rerender(shell());
			return snapshot();
		};
		const opened = snapshot();
		const loading = show(
			{
				ready: false,
				theme: null,
				finding: null,
				fontSize: 15,
			},
		);
		const recoloured = show(
			{
				ready: true,
				theme:
				{
					background: "#ffffff",
					red: "#aa0000",
				},
				finding:
				{
					background: "#ffffff",
					red: "#aa0000",
					selectionBackground: "#ff9632",
					selectionForeground: "#000001",
				},
				fontSize: null,
			},
		);
		const fontLoading = show(
			{
				...ghosttyState.theme,
				fontSize: 15,
			},
		);
		await flush();
		const resized = snapshot();

		receive(
			{
				type: "opened",
				buffered: "",
			},
		);
		installFakeFind(ghosttyState.terminals[0]?.terminal, ["alice"]);
		act(() =>
		{
			ghosttyState.terminals[0]?.keyHandler?.(findKey());
		});
		const found = findThemes(container, () => snapshot().terminals[0]?.theme);
		const resize =
		{
			type: "resize",
			cols: 80,
			rows: 24,
		};
		const before =
		{
			terminals: [
				{
					theme: APPEARANCE.theme,
					fontSize: 13,
					disposed: 0,
				},
			],
			sockets: 1,
			socketCalls: [resize],
			background: "rgb(17, 19, 24)",
			fontRequests: [],
		};
		const swapped =
		{
			background: "#ffffff",
			foreground: "#e6e6e6",
			red: "#aa0000",
		};
		const lightened =
		{
			...before,
			terminals: [
				{
					theme: swapped,
					fontSize: 13,
					disposed: 0,
				},
			],
			background: "rgb(255, 255, 255)",
		};
		const enlarged =
		{
			...lightened,
			terminals: [
				{
					theme: swapped,
					fontSize: 15,
					disposed: 0,
				},
			],
			socketCalls: [resize, resize],
			fontRequests: ["15px monospace"],
		};
		const finding =
		{
			...swapped,
			selectionBackground: "#ff9632",
			selectionForeground: "#000001",
		};
		expect(
			{
				opened,
				loading,
				recoloured,
				fontLoading,
				resized,
				found,
				afterFind: snapshot(),
			},
		).toStrictEqual(
			{
				opened: before,
				loading: before,
				recoloured: lightened,
				fontLoading:
				{
					...lightened,
					fontRequests: ["15px monospace"],
				},
				resized: enlarged,
				found:
				{
					empty: swapped,
					match: finding,
					miss: swapped,
					matchAgain: finding,
					closed: swapped,
				},
				afterFind: enlarged,
			},
		);
	});
});

describe("shell terminal find", () =>
{
	it("opens a bar per terminal on ⌘F, whose ⌘G steps only that bar, and closes it on Escape, when the tab hides, or when the shell fails", async () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
		const terminals = (hidden: boolean) => (
			<>
				{shell("alice", hidden)}
				{shell("bob")}
			</>
		);
		const {container, rerender} = render(terminals(false));
		await flush();
		const send = (frame: object) =>
		{
			for (const socket of ghosttyState.sockets)
			{
				socket.dispatchEvent(
					new MessageEvent(
						"message",
						{
							data: JSON.stringify(frame),
						},
					),
				);
			}
		};
		/** Whether the terminal's key handler claimed ⌘ with `key`. */
		const press = (index: number, key: "f" | "g") =>
		{
			let claimed: boolean | undefined;
			act(() =>
			{
				claimed = ghosttyState.terminals[index]?.keyHandler?.(
					new KeyboardEvent(
						"keydown",
						{
							code: `Key${key.toUpperCase()}`,
							key,
							metaKey: true,
						},
					),
				);
			});
			return claimed;
		};
		const find = (index: number) =>
		{
			press(index, "f");
		};
		/** Whether each terminal's own root holds an open bar. */
		const bars = () =>
			[...container.querySelectorAll("[data-terminal]")].map(
				(surface) => surface.parentElement?.querySelector("[data-terminal-find]") != null,
			);
		const input = () => container.querySelector<HTMLInputElement>("[data-terminal-find] input");

		find(0);
		const connecting = bars();
		act(() =>
		{
			send(
				{
					type: "opened",
					buffered: "",
				},
			);
		});
		const connected = bars();
		const stepClosed = press(0, "g");
		find(0);
		const first = bars();
		const stepOpen = [press(0, "g"), press(1, "g")];
		const focused = document.activeElement === input() && input()?.getAttribute("aria-label");
		input()?.blur();
		find(0);
		const refocused = document.activeElement === input();
		find(1);
		const both = bars();
		rerender(terminals(true));
		const hidden = bars();
		rerender(terminals(false));
		const shownAgain = bars();
		const escaped = !fireEvent.keyDown(
			input()!,
			{
				key: "Escape",
			},
		);
		const afterEscape = bars();
		find(1);
		act(() =>
		{
			send(
				{
					type: "error",
					message: "Shell failed",
				},
			);
		});
		expect(
			{
				connecting,
				connected,
				stepClosed,
				first,
				stepOpen,
				focused,
				refocused,
				both,
				hidden,
				shownAgain,
				escaped,
				afterEscape,
				terminalFocus: ghosttyState.terminals.map((terminal) => terminal.focused),
				afterError: bars(),
			},
		).toStrictEqual(
			{
				connecting: [false, false],
				connected: [false, false],
				stepClosed: false,
				first: [true, false],
				stepOpen: [true, false],
				focused: "Find in terminal",
				refocused: true,
				both: [true, true],
				hidden: [false, true],
				shownAgain: [false, true],
				escaped: true,
				afterEscape: [false, false],
				terminalFocus: [0, 1],
				afterError: [false, false],
			},
		);
	});
});

describe("TerminalCommandMarks", () =>
{
	function fakeTerminal()
	{
		const listeners =
		{
			scroll: new Set<(viewportY: number) => void>(),
			resize: new Set<(size: {cols: number; rows: number}) => void>(),
		};
		const subscribe =
			<T,>(set: Set<(value: T) => void>) =>
			(listener: (value: T) => void) =>
			{
				set.add(listener);
				return {
					dispose: () => set.delete(listener),
				};
			};
		const term =
		{
			rows: 24,
			cols: 80,
			viewportY: 0,
			scrollback: 0,
			cursorY: 3,
			type: "normal" as "normal" | "alternate",
			renderer:
			{
				charHeight: 17,
			},
			buffer:
			{
				active:
				{
					get type()
					{
						return term.type;
					},
					get cursorY()
					{
						return term.cursorY;
					},
					getLine: () => undefined,
				},
			},
			getScrollbackLength: () => term.scrollback,
			scrollToLine()
			{
			},
			scrollToBottom()
			{
			},
			write()
			{
			},
			onScroll: subscribe(listeners.scroll),
			onResize: subscribe(listeners.resize),
			listeners,
		};
		return term;
	}

	it("draws, restyles, hides and lets go like upstream's decorations", () =>
	{
		const term = fakeTerminal();
		const marks = createPromptMarks(term satisfies PromptMarkTerminal);
		for (const mark of ["A", "B", "C"]) marks.onMark(mark, "");
		const {container, unmount} = render(
			<TerminalCommandMarks marks={marks} terminal={term} theme={APPEARANCE.theme} />,
		);
		const layer = container.firstElementChild;
		const mark = () => container.querySelector<HTMLElement>(".xterm-decoration");
		const running = mark()?.getAttribute("style");
		act(() =>
		{
			marks.onMark("D", "2");
		});
		const failed = mark()?.getAttribute("style");
		term.scrollback = 30;
		act(() =>
		{
			for (const listener of term.listeners.scroll) listener(0);
		});
		const scrolledAway = mark()?.style.display;
		term.scrollback = 0;
		term.type = "alternate";
		act(() =>
		{
			for (const listener of term.listeners.resize)
			{
				listener(
					{
						cols: 80,
						rows: 24,
					},
				);
			}
		});
		const alternate = mark()?.style.display;
		unmount();
		expect(
			{
				layer: [layer?.className, layer?.getAttribute("aria-hidden")],
				running,
				failed,
				scrolledAway,
				alternate,
				listeners: term.listeners.scroll.size + term.listeners.resize.size,
			},
		).toStrictEqual(
			{
				layer: ["xterm-decoration-container", "true"],
				running:
					"display: block; top: 51px; line-height: 17px; pointer-events: none; box-sizing: border-box; width: 5px; height: 5px; margin-top: 6px; margin-left: calc(var(--terminal-gutter, 0px) / -2 - 2.5px); border-radius: 50%; border: 1px solid rgb(230, 230, 230); opacity: 0.5;",
				failed: "display: block; top: 51px; line-height: 17px; pointer-events: none; box-sizing: border-box; width: 3px; height: 17px; margin-top: 0px; margin-left: calc(var(--terminal-gutter, 0px) / -2 - 1.5px); border-radius: 1px; opacity: 1; background-color: rgb(241, 76, 76);",
				scrolledAway: "none",
				alternate: "none",
				listeners: 0,
			},
		);
	});
});
