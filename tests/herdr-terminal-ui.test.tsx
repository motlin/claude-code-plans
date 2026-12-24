// @vitest-environment jsdom

import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {HerdrTerminal} from "../src/components/herdr-terminal";
import type {GhosttyAppearance} from "../src/lib/server-fns";
import {setTerminalCopyOnSelect} from "../src/lib/terminal-prefs";
import {installLocalStorage} from "./fake-storage";
import {findKey, findThemes, installFakeFind} from "./helpers/fake-terminal";

const DEFAULT_APPEARANCE: GhosttyAppearance =
{
	fontFamily: '"MesloLGS Nerd Font Mono", "MesloLGS NF Web", "JetBrains Mono", monospace',
	fontSize: 13,
	theme:
	{
		background: "#111318",
		foreground: "#e6e6e6",
	},
};

const GHOSTTY_APPEARANCE: GhosttyAppearance =
{
	fontFamily: '"Alice Mono", "MesloLGS Nerd Font Mono", "MesloLGS NF Web", "JetBrains Mono", monospace',
	fontSize: 16,
	theme:
	{
		background: "#1d1f21",
		foreground: "#c5c8c6",
		cursor: "#dddddd",
		black: "#000000",
		red: "#cc6666",
		brightBlue: "#81a2be",
		brightWhite: "#ffffff",
	},
};

const terminalState = vi.hoisted(() => (
{
	constructorOptions: [] as unknown[],
	/** Each terminal's current options, and whether it was disposed. */
	terminals: [] as Array<
	{
		options: object;
		disposed: boolean;
	}>,
	closeCalls: [] as unknown[][],
	sentMessages: [] as string[],
	socketUrls: [] as string[],
	webSockets: [] as EventTarget[],
	dataListeners: [] as Array<(data: string) => void>,
	selectionListeners: [] as Array<() => void>,
	keyHandlers: [] as Array<(event: KeyboardEvent) => boolean>,
	fitSize: null as
	{
		cols: number;
		rows: number;
	} | null,
	resizeCallbacks: [] as Array<() => void>,
}));

const shortcutState = vi.hoisted(() => (
{
	dispatched: [] as string[],
}));

vi.mock("../src/hooks/use-shortcut", () => (
{
	dispatchShortcutEvent: (event: KeyboardEvent) =>
	{
		shortcutState.dispatched.push(event.code);
	},
}));

const appearanceState = vi.hoisted(
	():
	{
		appearance: GhosttyAppearance;
	} => (
	{
		appearance:
		{
			fontFamily: "",
			fontSize: 0,
			theme:
			{
				background: "",
				foreground: "",
			},
		},
	}),
);

const terminalThemeState = vi.hoisted(() => (
{
	value:
	{
		ready: true,
		theme: null,
		finding: null,
		fontSize: null,
	} as
	{
		ready: boolean;
		theme: Record<string, string> | null;
		finding: Record<string, string> | null;
		fontSize: number | null;
	},
}));

vi.mock("../src/hooks/use-terminal-theme", () => (
{
	useTerminalTheme: () => terminalThemeState.value,
}));

vi.mock("../src/lib/server-fns", () => (
{
	getGhosttyAppearance: vi.fn<() => Promise<GhosttyAppearance>>(async () =>
		Promise.resolve(appearanceState.appearance),
	),
}));

vi.mock("ghostty-web", () => (
{
	init: vi.fn<typeof import("ghostty-web").init>().mockResolvedValue(undefined),
	Terminal: class
	{
		cols = 80;
		rows = 24;
		options: object;
		disposed = false;
		constructor(options: object)
		{
			this.options =
			{
				...options,
			};
			terminalState.constructorOptions.push(options);
			terminalState.terminals.push(this);
		}
		onData(listener: (data: string) => void)
		{
			terminalState.dataListeners.push(listener);
			return {
				dispose()
				{
				},
			};
		}
		hasSelection()
		{
			return true;
		}
		getSelection()
		{
			return "alice  ";
		}
		onSelectionChange(listener: () => void)
		{
			terminalState.selectionListeners.push(listener);
			return {
				dispose()
				{
				},
			};
		}
		attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean)
		{
			terminalState.keyHandlers.push(handler);
		}
		loadAddon(addon: {terminal?: unknown})
		{
			addon.terminal = this;
		}
		open()
		{
		}
		focus()
		{
		}
		reset()
		{
		}
		resize(columns: number, rows: number)
		{
			this.cols = columns;
			this.rows = rows;
		}
		write()
		{
		}
		dispose()
		{
			this.disposed = true;
		}
	},
	FitAddon: class
	{
		terminal:
			|
			  {
					resize: (columns: number, rows: number) => void;
			  }
			| undefined;
		proposeDimensions()
		{
			return undefined;
		}
		fit()
		{
			if (terminalState.fitSize)
			{
				this.terminal?.resize(terminalState.fitSize.cols, terminalState.fitSize.rows);
			}
		}
	},
}));

class FakeResizeObserver
{
	constructor(callback: () => void)
	{
		terminalState.resizeCallbacks.push(callback);
	}
	observe()
	{
	}
	disconnect()
	{
	}
}

class FakeWebSocket extends EventTarget
{
	static OPEN = 1;
	readyState = 1;
	constructor(url: string | URL)
	{
		super();
		terminalState.webSockets.push(this);
		terminalState.socketUrls.push(String(url));
	}
	close(...arguments_: unknown[])
	{
		terminalState.closeCalls.push(arguments_);
	}
	send(message: string)
	{
		terminalState.sentMessages.push(message);
	}
}

/**
 * Ghostty rasterizes glyphs onto a canvas, so the terminal must not be built
 * until the webfont is resident. Tests drive that gate by hand.
 */
let releaseFonts: () => void;
let fontRequests: string[] = [];
let fontLoadResult: () => Promise<unknown> = async () => Promise.resolve([]);

function terminalSurface(): HTMLElement
{
	const surface = screen.getByRole("region").querySelector("[data-terminal]");
	if (!(surface instanceof HTMLElement)) throw new Error("Expected a terminal surface element");
	return surface;
}

function currentWebSocket(): FakeWebSocket
{
	const webSocket = terminalState.webSockets.at(-1);
	if (!(webSocket instanceof FakeWebSocket)) throw new Error("Expected a WebSocket connection");
	return webSocket;
}

/** An empty full frame on the current socket, which makes the terminal live. */
function receiveFrame(): void
{
	currentWebSocket().dispatchEvent(
		new MessageEvent(
			"message",
			{
				data: JSON.stringify(
					{
						type: "terminal.frame",
						seq: 1,
						encoding: "ansi",
						width: 80,
						height: 24,
						full: true,
						bytes: "",
					},
				),
			},
		),
	);
}

async function flushPendingWork(): Promise<void>
{
	await new Promise((resolve) =>
	{
		setTimeout(resolve, 0);
	});
}

describe("live herdr terminal UI", () =>
{
	beforeEach(() =>
	{
		installLocalStorage();
		terminalState.constructorOptions = [];
		terminalState.terminals = [];
		terminalState.closeCalls = [];
		terminalState.sentMessages = [];
		terminalState.selectionListeners = [];
		terminalState.socketUrls = [];
		terminalState.webSockets = [];
		terminalState.dataListeners = [];
		terminalState.keyHandlers = [];
		terminalState.fitSize = null;
		terminalState.resizeCallbacks = [];
		shortcutState.dispatched = [];
		appearanceState.appearance = DEFAULT_APPEARANCE;
		terminalThemeState.value =
		{
			ready: true,
			theme: null,
			finding: null,
			fontSize: null,
		};
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
		vi.stubGlobal("WebSocket", FakeWebSocket);
		const ready = new Promise<void>((resolve) =>
		{
			releaseFonts = resolve;
		});
		fontRequests = [];
		fontLoadResult = async () => Promise.resolve([]);
		Object.defineProperty(
			document,
			"fonts",
			{
				configurable: true,
				value:
				{
					ready,
					load: async (font: string) =>
					{
						fontRequests.push(font);
						return fontLoadResult();
					},
				},
			},
		);
	});

	afterEach(() =>
	{
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		Reflect.deleteProperty(document, "fonts");
	});

	it("labels the view as read-only and never exposes an input channel", async () =>
	{
		appearanceState.appearance = GHOSTTY_APPEARANCE;

		const view = render(<HerdrTerminal sessionId="session-test-100" />);
		releaseFonts();

		// Ghostty instantiates its WebAssembly parser before the terminal exists.
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		expect(
			{
				regionName: screen.getByRole("region").getAttribute("aria-label"),
				notice: screen.getByText("Live read-only view").textContent,
				authority: screen.getByText("JSONL transcript remains authoritative for session content.").textContent,
				inputs: screen.queryAllByRole("textbox").length,
				terminalOptions: terminalState.constructorOptions,
				surfaceBackground: terminalSurface().style.backgroundColor,
				socketUrls: terminalState.socketUrls,
			},
		).toStrictEqual(
			{
				regionName: "Live read-only terminal",
				notice: "Live read-only view",
				authority: "JSONL transcript remains authoritative for session content.",
				inputs: 0,
				terminalOptions: [
					{
						convertEol: false,
						cursorBlink: false,
						cursorStyle: "block",
						disableStdin: true,
						fontFamily: GHOSTTY_APPEARANCE.fontFamily,
						fontSize: 16,
						scrollback: 0,
						theme: GHOSTTY_APPEARANCE.theme,
					},
				],
				surfaceBackground: "rgb(29, 31, 33)",
				socketUrls: ["ws://localhost:3000/api/herdr/observe?sessionId=session-test-100&columns=80&rows=24"],
			},
		);

		view.unmount();
		expect(terminalState.closeCalls).toStrictEqual([[1000, "terminal view closed"]]);
	});

	it("falls back to the built-in appearance when Ghostty supplies no configuration", async () =>
	{
		render(<HerdrTerminal sessionId="session-test-100" />);
		releaseFonts();

		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		expect(
			{
				terminalOptions: terminalState.constructorOptions,
				surfaceBackground: terminalSurface().style.backgroundColor,
			},
		).toStrictEqual(
			{
				terminalOptions: [
					{
						convertEol: false,
						cursorBlink: false,
						cursorStyle: "block",
						disableStdin: true,
						fontFamily: DEFAULT_APPEARANCE.fontFamily,
						fontSize: 13,
						scrollback: 0,
						theme:
						{
							background: "#111318",
							foreground: "#e6e6e6",
						},
					},
				],
				surfaceBackground: "rgb(17, 19, 24)",
			},
		);
	});

	it("stops reconnecting when the terminal observer reports an unavailable session", async () =>
	{
		render(<HerdrTerminal sessionId="session-test-100" />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		const webSocket = currentWebSocket();
		act(() =>
		{
			webSocket.dispatchEvent(
				new MessageEvent(
					"message",
					{
						data: JSON.stringify(
							{
								type: "connected",
							},
						),
					},
				),
			);
			webSocket.dispatchEvent(
				new MessageEvent(
					"message",
					{
						data: JSON.stringify(
							{
								type: "observer.error",
								message: "Alice terminal is unavailable",
							},
						),
					},
				),
			);
			webSocket.dispatchEvent(
				new CloseEvent(
					"close",
					{
						code: 1011,
						reason: "terminal observer failed",
					},
				),
			);
		});
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 800);
		});

		expect(
			{
				status: screen.getByText("error").textContent,
				errorMessages: screen
					.getAllByText("Alice terminal is unavailable")
					.map((element) => element.textContent),
				socketUrls: terminalState.socketUrls,
				closeCalls: terminalState.closeCalls,
			},
		).toStrictEqual(
			{
				status: "error",
				errorMessages: ["Alice terminal is unavailable"],
				socketUrls: ["ws://localhost:3000/api/herdr/observe?sessionId=session-test-100&columns=80&rows=24"],
				closeCalls: [],
			},
		);
	});

	it("uses a browser-valid application close code for a malformed observer record", async () =>
	{
		render(<HerdrTerminal sessionId="session-test-100" />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		act(() =>
		{
			currentWebSocket().dispatchEvent(
				new MessageEvent(
					"message",
					{
						data: JSON.stringify(
							{
								type: "alice.malformed",
							},
						),
					},
				),
			);
		});
		await waitFor(() =>
		{
			expect(screen.getByText("error").textContent).toBe("error");
		});

		expect(
			{
				status: screen.getByText("error").textContent,
				closeCalls: terminalState.closeCalls,
				socketUrls: terminalState.socketUrls,
			},
		).toStrictEqual(
			{
				status: "error",
				closeCalls: [[4000, "invalid terminal stream"]],
				socketUrls: ["ws://localhost:3000/api/herdr/observe?sessionId=session-test-100&columns=80&rows=24"],
			},
		);
	});

	it("waits for the Nerd Font webfont before painting the canvas terminal", async () =>
	{
		appearanceState.appearance = GHOSTTY_APPEARANCE;

		render(<HerdrTerminal sessionId="session-test-100" />);
		await flushPendingWork();
		const constructionsBeforeFontsReady = terminalState.constructorOptions.length;

		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		expect(
			{
				constructionsBeforeFontsReady,
				constructionsAfterFontsReady: terminalState.constructorOptions.length,
				fontRequests,
			},
		).toStrictEqual(
			{
				constructionsBeforeFontsReady: 0,
				constructionsAfterFontsReady: 1,
				fontRequests: [`16px ${GHOSTTY_APPEARANCE.fontFamily}`],
			},
		);
	});

	it("still renders the terminal when the Ghostty font stack cannot be loaded", async () =>
	{
		appearanceState.appearance = GHOSTTY_APPEARANCE;
		fontLoadResult = async () => Promise.reject(new SyntaxError("Could not parse the font shorthand"));

		render(<HerdrTerminal sessionId="session-test-100" />);
		releaseFonts();

		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		expect(
			{
				terminals: terminalState.constructorOptions.length,
				errors: screen.queryAllByText("Could not parse the font shorthand").length,
			},
		).toStrictEqual(
			{
				terminals: 1,
				errors: 0,
			},
		);
	});

	it("copies a dragged selection only while Copy on select is on", async () =>
	{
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
		const {container} = render(<HerdrTerminal sessionId="session-test-100" variant="pane" />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.selectionListeners.length).toBe(1);
		});
		const drag = () =>
		{
			document.addEventListener(
				"mouseup",
				() => terminalState.selectionListeners[0]?.(),
				{
					once: true,
				},
			);
			fireEvent.mouseDown(container.querySelector("[data-terminal]")!);
			fireEvent.mouseUp(document.body);
			return writeText.mock.calls.length;
		};
		const off = drag();
		setTerminalCopyOnSelect(true);
		drag();
		expect(
			{
				off,
				copied: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				off: 0,
				copied: [["alice"]],
			},
		);
	});

	it("streams keystrokes and resizes over the control socket when interactive", async () =>
	{
		render(<HerdrTerminal sessionId="session-test-100" variant="pane" interactive />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		// Taking input, it blinks like a shell; the read-only view never does.
		expect(terminalState.constructorOptions[0]).toHaveProperty("cursorBlink", true);

		act(() =>
		{
			for (const listener of terminalState.dataListeners) listener("Alice types\r");
		});
		terminalState.fitSize =
		{
			cols: 100,
			rows: 30,
		};
		act(() =>
		{
			for (const callback of terminalState.resizeCallbacks) callback();
		});
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 200);
		});

		expect(
			{
				disableStdin: (
					terminalState.constructorOptions[0] as
					{
						disableStdin: boolean;
					}
				).disableStdin,
				socketUrls: terminalState.socketUrls,
				sentMessages: terminalState.sentMessages,
				closeCalls: terminalState.closeCalls,
			},
		).toStrictEqual(
			{
				disableStdin: false,
				socketUrls: ["ws://localhost:3000/api/herdr/control?sessionId=session-test-100&columns=80&rows=24"],
				sentMessages: [
					JSON.stringify(
						{
							type: "data",
							data: "Alice types\r",
						},
					),
					JSON.stringify(
						{
							type: "resize",
							cols: 100,
							rows: 30,
						},
					),
				],
				closeCalls: [],
			},
		);
	});

	it("resizes the herdr pane to the view once the control socket attaches, even if the view resized while connecting", async () =>
	{
		render(<HerdrTerminal paneId="w1:p3@later" variant="pane" interactive />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});
		const socket = currentWebSocket();
		socket.readyState = 0;

		terminalState.fitSize =
		{
			cols: 120,
			rows: 40,
		};
		act(() =>
		{
			for (const callback of terminalState.resizeCallbacks) callback();
		});
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 200);
		});
		const whileConnecting = [...terminalState.sentMessages];
		socket.readyState = 1;
		act(() =>
		{
			socket.dispatchEvent(new Event("open"));
		});

		expect(
			{
				socketUrls: terminalState.socketUrls,
				whileConnecting,
				sentMessages: terminalState.sentMessages,
			},
		).toStrictEqual(
			{
				socketUrls: ["ws://localhost:3000/api/herdr/control?paneId=w1%3Ap3%40later&columns=80&rows=24"],
				whileConnecting: [],
				sentMessages: [
					JSON.stringify(
						{
							type: "resize",
							cols: 120,
							rows: 40,
						},
					),
				],
			},
		);
	});

	it("streams any herdr pane by its id, typing into a plain shell over the control socket", async () =>
	{
		render(<HerdrTerminal paneId="w1:p3@later" variant="pane" interactive />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		act(() =>
		{
			for (const listener of terminalState.dataListeners) listener("ls\r");
		});

		expect(
			{
				socketUrls: terminalState.socketUrls,
				sentMessages: terminalState.sentMessages,
			},
		).toStrictEqual(
			{
				socketUrls: ["ws://localhost:3000/api/herdr/control?paneId=w1%3Ap3%40later&columns=80&rows=24"],
				sentMessages: [
					JSON.stringify(
						{
							type: "data",
							data: "ls\r",
						},
					),
				],
			},
		);
	});

	it("never sends data frames from the read-only observer", async () =>
	{
		render(<HerdrTerminal sessionId="session-test-100" variant="pane" />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		act(() =>
		{
			for (const listener of terminalState.dataListeners) listener("Alice types\r");
		});

		expect(
			{
				disableStdin: (
					terminalState.constructorOptions[0] as
					{
						disableStdin: boolean;
					}
				).disableStdin,
				socketUrls: terminalState.socketUrls,
				sentMessages: terminalState.sentMessages,
			},
		).toStrictEqual(
			{
				disableStdin: true,
				socketUrls: ["ws://localhost:3000/api/herdr/observe?sessionId=session-test-100&columns=80&rows=24"],
				sentMessages: [],
			},
		);
	});

	it("hands app shortcuts back to the app instead of the terminal", async () =>
	{
		render(<HerdrTerminal sessionId="session-test-100" variant="pane" interactive />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.keyHandlers.length).toBe(1);
		});
		const handler = terminalState.keyHandlers[0]!;

		const results =
		{
			toggleTerminal: handler(
				new KeyboardEvent(
					"keydown",
					{
						key: "`",
						code: "Backquote",
						ctrlKey: true,
					},
				),
			),
			plainKey: handler(
				new KeyboardEvent(
					"keydown",
					{
						key: "a",
						code: "KeyA",
					},
				),
			),
		};

		expect(
			{
				results,
				dispatched: shortcutState.dispatched,
			},
		).toStrictEqual(
			{
				results:
				{
					toggleTerminal: true,
					plainKey: false,
				},
				dispatched: ["Backquote"],
			},
		);
	});

	it("opens the find bar over its terminal on ⌘F while the tab shows, and claims ⌘G only while it is open", async () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
		const view = render(<HerdrTerminal sessionId="session-test-100" variant="pane" interactive />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.keyHandlers.length).toBe(1);
		});
		act(() =>
		{
			receiveFrame();
			terminalState.keyHandlers[0]!(findKey());
		});
		const bars = () => view.container.querySelectorAll("[data-terminal] ~ [data-terminal-find]").length;
		const step = () =>
			terminalState.keyHandlers[0]!(
				new KeyboardEvent(
					"keydown",
					{
						key: "g",
						code: "KeyG",
						metaKey: true,
					},
				),
			);
		const open = [bars(), step()];
		view.rerender(<HerdrTerminal sessionId="session-test-100" variant="pane" interactive hidden />);
		expect(
			{
				open,
				hidden: [bars(), step()],
			},
		).toStrictEqual(
			{
				open: [1, true],
				hidden: [0, false],
			},
		);
	});

	it("sizes the terminal font from Settings ▸ Code font size over the Ghostty size", async () =>
	{
		appearanceState.appearance = GHOSTTY_APPEARANCE;
		terminalThemeState.value =
		{
			ready: true,
			theme: null,
			finding: null,
			fontSize: 18,
		};

		render(<HerdrTerminal sessionId="session-test-100" />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		expect(terminalState.constructorOptions).toStrictEqual([
			{
				convertEol: false,
				cursorBlink: false,
				cursorStyle: "block",
				disableStdin: true,
				fontFamily: GHOSTTY_APPEARANCE.fontFamily,
				fontSize: 18,
				scrollback: 0,
				theme: GHOSTTY_APPEARANCE.theme,
			},
		]);
	});

	it("paints the code theme's terminal colours over the Ghostty font", async () =>
	{
		appearanceState.appearance = GHOSTTY_APPEARANCE;
		terminalThemeState.value =
		{
			ready: true,
			theme:
			{
				background: "#ffffff",
				foreground: "#24292e",
				red: "#d73a49",
			},
			finding: null,
			fontSize: null,
		};

		render(<HerdrTerminal sessionId="session-test-100" />);
		releaseFonts();
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});

		expect(
			{
				terminalOptions: terminalState.constructorOptions,
				surfaceBackground: terminalSurface().style.backgroundColor,
			},
		).toStrictEqual(
			{
				terminalOptions: [
					{
						convertEol: false,
						cursorBlink: false,
						cursorStyle: "block",
						disableStdin: true,
						fontFamily: GHOSTTY_APPEARANCE.fontFamily,
						fontSize: 16,
						scrollback: 0,
						theme:
						{
							background: "#ffffff",
							foreground: "#24292e",
							red: "#d73a49",
						},
					},
				],
				surfaceBackground: "rgb(255, 255, 255)",
			},
		);
	});

	it("waits for the code theme before building the terminal, then swaps a new theme, or the latest font size once its font loads, into it over the same socket, and the finding variant while its find bar has a current match", async () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
		const pane = () => <HerdrTerminal sessionId="session-test-100" variant="pane" interactive />;
		terminalThemeState.value =
		{
			ready: false,
			theme: null,
			finding: null,
			fontSize: null,
		};
		const view = render(pane());
		releaseFonts();
		await flushPendingWork();
		const snapshot = () => (
		{
			terminals: terminalState.terminals.map(({options, disposed}) => (
			{
				theme: Reflect.get(options, "theme"),
				fontSize: Reflect.get(options, "fontSize"),
				disposed,
			})),
			socketUrls: [...terminalState.socketUrls],
			closeCalls: [...terminalState.closeCalls],
			sentMessages: [...terminalState.sentMessages],
			background: view.container.querySelector<HTMLElement>("[data-terminal]")?.style.backgroundColor,
			fontRequests: [...fontRequests],
		});
		const show = (value: typeof terminalThemeState.value) =>
		{
			terminalThemeState.value = value;
			view.rerender(pane());
			return snapshot();
		};
		const beforeReady = snapshot();

		show(
			{
				ready: true,
				theme:
				{
					background: "#191919",
					foreground: "#eaecf0",
				},
				finding: null,
				fontSize: null,
			},
		);
		await waitFor(() =>
		{
			expect(terminalState.socketUrls.length).toBe(1);
		});
		const built = snapshot();
		const loading = show(
			{
				ready: false,
				theme: null,
				finding: null,
				fontSize: null,
			},
		);
		const light =
		{
			background: "#ffffff",
			foreground: "#14181f",
		};
		const finding =
		{
			...light,
			selectionBackground: "#ff9632",
			selectionForeground: "#000001",
		};
		const recoloured = show(
			{
				ready: true,
				theme: light,
				finding,
				fontSize: null,
			},
		);
		terminalState.fitSize =
		{
			cols: 70,
			rows: 20,
		};
		const fontLoads: Array<() => void> = [];
		fontLoadResult = async () =>
			new Promise<void>((resolve) =>
			{
				fontLoads.push(resolve);
			});
		show(
			{
				ready: true,
				theme: light,
				finding,
				fontSize: 18,
			},
		);
		const fontLoading = show(
			{
				ready: true,
				theme: light,
				finding,
				fontSize: 15,
			},
		);
		// The superseded 18px load finishes last, and must not win.
		for (const finishLoad of fontLoads.toReversed())
		{
			finishLoad();
			await flushPendingWork();
		}
		const resized = snapshot();

		installFakeFind(terminalState.terminals[0], ["alice"]);
		act(() =>
		{
			receiveFrame();
			terminalState.keyHandlers[0]!(findKey());
		});
		const found = findThemes(view.container, () => snapshot().terminals[0]?.theme);

		const dark =
		{
			terminals: [
				{
					theme:
					{
						background: "#191919",
						foreground: "#eaecf0",
					},
					fontSize: 13,
					disposed: false,
				},
			],
			socketUrls: ["ws://localhost:3000/api/herdr/control?sessionId=session-test-100&columns=80&rows=24"],
			closeCalls: [],
			sentMessages: [],
			background: "rgb(25, 25, 25)",
			fontRequests: [`13px ${DEFAULT_APPEARANCE.fontFamily}`],
		};
		const lightened =
		{
			...dark,
			terminals: [
				{
					theme: light,
					fontSize: 13,
					disposed: false,
				},
			],
			background: "rgb(255, 255, 255)",
		};
		const swapFontRequests = [
			`13px ${DEFAULT_APPEARANCE.fontFamily}`,
			`18px ${DEFAULT_APPEARANCE.fontFamily}`,
			`15px ${DEFAULT_APPEARANCE.fontFamily}`,
		];
		const refitted =
		{
			...lightened,
			terminals: [
				{
					theme: light,
					fontSize: 15,
					disposed: false,
				},
			],
			sentMessages: [
				JSON.stringify(
					{
						type: "resize",
						cols: 70,
						rows: 20,
					},
				),
			],
			fontRequests: swapFontRequests,
		};
		expect(
			{
				beforeReady,
				built,
				loading,
				recoloured,
				fontLoading,
				resized,
				found,
				afterFind: snapshot(),
			},
		).toStrictEqual(
			{
				beforeReady:
				{
					terminals: [],
					socketUrls: [],
					closeCalls: [],
					sentMessages: [],
					background: "",
					fontRequests: [],
				},
				built: dark,
				loading: dark,
				recoloured: lightened,
				fontLoading:
				{
					...lightened,
					fontRequests: swapFontRequests,
				},
				resized: refitted,
				found:
				{
					empty: light,
					match: finding,
					miss: light,
					matchAgain: finding,
					closed: light,
				},
				afterFind: refitted,
			},
		);
	});
});
