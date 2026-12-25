// @vitest-environment jsdom

import {FitAddon, Ghostty, Terminal} from "ghostty-web";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {CodeThemeDarkSchema, CodeThemeLightSchema, loadCodeTheme} from "../src/lib/code-themes";
import
{
	contrastRatio,
	ensureContrastRatio,
	installContrastFloor,
	installMinimumContrast,
	installTerminalContrast,
	minimumContrastRatio,
	parseHexColor,
	type ContrastCell,
	type Rgb,
} from "../src/lib/terminal-contrast";
import {installTerminalCursorBlink} from "../src/lib/terminal-cursor-blink";
import {installTerminalFit} from "../src/lib/terminal-fit";
import {installTerminalScrollbar} from "../src/lib/terminal-scrollbar";
import {terminalBaseFromCodeTheme, terminalThemeFromCodeTheme} from "../src/lib/terminal-theme";

const CREAM: Rgb = [0xfa, 0xf9, 0xf5];
const CHARCOAL: Rgb = [0x1f, 0x1e, 0x1d];

const PALETTE_FIELDS = [
	"black",
	"red",
	"green",
	"yellow",
	"blue",
	"magenta",
	"cyan",
	"white",
	"brightBlack",
	"brightRed",
	"brightGreen",
	"brightYellow",
	"brightBlue",
	"brightMagenta",
	"brightCyan",
	"brightWhite",
	"foreground",
] as const;

/** A cell; a black `bg` stands for the default background, which ghostty-web leaves to the theme. */
function cell(fg: Rgb, bg: Rgb = [0, 0, 0], flags = 0): ContrastCell
{
	return {
		fg_r: fg[0],
		fg_g: fg[1],
		fg_b: fg[2],
		bg_r: bg[0],
		bg_g: bg[1],
		bg_b: bg[2],
		bg_use_theme: bg.every((channel) => channel === 0),
		flags,
		codepoint: 0x41,
	};
}

/** Gives ghostty-web a 2D context jsdom lacks, recording the colour of every `fillText` and `fillRect`. */
function stubCanvas(
	texts:
	{
		text: string;
		color: string;
	}[],
	fills: unknown[][],
): void
{
	const state: Record<string, unknown> =
	{
		fillStyle: "",
		measureText: () => (
		{
			width: 8,
			actualBoundingBoxAscent: 10,
			actualBoundingBoxDescent: 3,
			actualBoundingBoxLeft: 0,
			actualBoundingBoxRight: 8,
			fontBoundingBoxAscent: 12,
			fontBoundingBoxDescent: 4,
		}),
		getImageData: (_x: number, _y: number, width: number, height: number) => (
		{
			data: new Uint8ClampedArray(width * height * 4),
		}),
		fillText: (text: string) =>
			texts.push(
				{
					text,
					color: String(state["fillStyle"]),
				},
			),
		fillRect: (...rect: number[]) => fills.push([state["fillStyle"], ...rect]),
	};
	const context = new Proxy(
		state,
		{
			get: (target, key) => Reflect.get(target, key) ?? (() => undefined),
		},
	);
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as null);
}

function lastColor(
	texts:
	{
		text: string;
		color: string;
	}[],
	text: string,
): string | undefined
{
	return texts.findLast((each) => each.text === text)?.color;
}

afterEach(() =>
{
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(window, "matchMedia");
});

describe("minimumContrastRatio", () =>
{
	it("is upstream's WCAG AA 4.5, raised to 7 under prefers-contrast: more", () =>
	{
		expect([minimumContrastRatio(false), minimumContrastRatio(true)]).toStrictEqual([4.5, 7]);
	});
});

describe("ensureContrastRatio", () =>
{
	it("leaves a foreground that already meets the ratio alone", () =>
	{
		expect(ensureContrastRatio(CREAM, CHARCOAL, 4.5)).toBeUndefined();
	});

	it("darkens the CLI's pale lavender on the cream light background to at least 4.5", () =>
	{
		const lavender: Rgb = [0xb1, 0xb9, 0xf9];
		const adjusted = ensureContrastRatio(CREAM, lavender, 4.5);
		expect(adjusted).toBeDefined();
		expect(contrastRatio(CREAM, adjusted ?? lavender)).toBeGreaterThanOrEqual(4.5);
	});

	it("lightens a near-black foreground on a dark background", () =>
	{
		const nearBlack: Rgb = [0x30, 0x30, 0x30];
		const adjusted = ensureContrastRatio(CHARCOAL, nearBlack, 4.5);
		expect(contrastRatio(CHARCOAL, adjusted ?? nearBlack)).toBeGreaterThanOrEqual(4.5);
	});
});

describe("code theme palettes under the contrast floor", () =>
{
	const ids = [...CodeThemeLightSchema.options, ...CodeThemeDarkSchema.options];
	it.each(ids)("every %s palette colour reads at >= 4.5 against its background", async (id) =>
	{
		const dark = (CodeThemeDarkSchema.options as readonly string[]).includes(id);
		const base = terminalBaseFromCodeTheme(await loadCodeTheme(dark ? "claude-dark" : "claude-light"));
		const theme = terminalThemeFromCodeTheme(await loadCodeTheme(id), base);
		const background = parseHexColor(theme.background ?? "#ffffff");
		const failing = PALETTE_FIELDS.flatMap((field) =>
		{
			const color = theme[field];
			if (color === undefined || background === undefined) return [];
			const rgb = parseHexColor(color);
			if (rgb === undefined) return [];
			const shown = ensureContrastRatio(background, rgb, 4.5) ?? rgb;
			return contrastRatio(background, shown) < 4.5 ? [field] : [];
		});
		expect(failing).toStrictEqual([]);
	});
});

describe("installMinimumContrast", () =>
{
	function fakeRenderer(background: string)
	{
		const drawn: Rgb[] = [];
		const renderer =
		{
			theme:
			{
				background,
			},
			renderCellText(this: unknown, c: ContrastCell, _x: number, _y: number)
			{
				drawn.push([c.fg_r, c.fg_g, c.fg_b]);
			},
		};
		return {
			renderer,
			drawn,
		};
	}

	it("draws a too-light foreground at the floor on the theme background, then restores the cell", () =>
	{
		const {renderer, drawn} = fakeRenderer("#faf9f5");
		installMinimumContrast(renderer, () => 4.5);
		const pale = cell([0xee, 0xee, 0xee]);
		renderer.renderCellText(pale, 0, 0);
		const [shown] = drawn;
		expect(contrastRatio(CREAM, shown ?? [0, 0, 0])).toBeGreaterThanOrEqual(4.5);
		expect([pale.fg_r, pale.fg_g, pale.fg_b]).toStrictEqual([0xee, 0xee, 0xee]);
	});

	it("measures against the cell's own background when it has one", () =>
	{
		const {renderer, drawn} = fakeRenderer("#faf9f5");
		installMinimumContrast(renderer, () => 4.5);
		renderer.renderCellText(cell([0xee, 0xee, 0xee], [0x10, 0x10, 0x10]), 0, 0);
		expect(drawn).toStrictEqual([[0xee, 0xee, 0xee]]);
	});

	it("halves the floor for faint text, like xterm's dim", () =>
	{
		const {renderer, drawn} = fakeRenderer("#ffffff");
		installMinimumContrast(renderer, () => 4.5);
		const grey: Rgb = [0x90, 0x90, 0x90];
		renderer.renderCellText(cell(grey, [0, 0, 0], 128), 0, 0);
		expect(drawn).toStrictEqual([grey]);
	});

	it("passes the renderer's extra arguments and overflow result through, and floors text under the block cursor against the cursor colour", () =>
	{
		const calls: unknown[][] = [];
		const line: ContrastCell[] = [];
		const pale = cell([0xee, 0xee, 0xee]);
		const renderer =
		{
			theme:
			{
				background: "#ffffff",
				selectionBackground: "#0099ff4d",
				selectionForeground: "#1e1e1e",
			},
			frameCursor:
			{
				// How ghostty-web reports a cursor colour the app set (OSC 12).
				fill: "rgb(255, 208, 20)",
			},
			isInSelection: (x: number) => x === 1 || x === 4,
			renderCellText(c: ContrastCell, x: number, y: number, cursorColor?: string, row?: ContrastCell[]): boolean
			{
				calls.push(["text", c.fg_r === 0xee, x, y, cursorColor, row === line]);
				return true;
			},
			renderCellBackground(_c: ContrastCell, x: number, y: number, top: number, bottom: number)
			{
				calls.push(["background", x, y, top, bottom]);
			},
		};
		installMinimumContrast(renderer, () => 4.5);
		const spills = [
			renderer.renderCellText(pale, 0, 2, undefined, line),
			renderer.renderCellText(pale, 1, 2, undefined, line),
			renderer.renderCellText(pale, 2, 2, "#fafafa", line),
			renderer.renderCellText(cell([0, 0, 0]), 3, 2, undefined, line),
			renderer.renderCellText(pale, 4, 2, "#ffffff", line),
		];
		renderer.frameCursor.fill = "#0073e6";
		spills.push(renderer.renderCellText(pale, 2, 2, "#ffffff", line));
		renderer.renderCellBackground(pale, 0, 2, 34, 51);
		renderer.renderCellBackground(pale, 1, 2, 34, 51);
		expect(
			{
				spills,
				calls,
			},
		).toStrictEqual(
			{
				spills: [true, true, true, true, true, true],
				calls: [
					["text", false, 0, 2, undefined, true],
					["text", true, 1, 2, undefined, true],
					["text", true, 2, 2, "rgb(84, 84, 84)", true],
					["text", false, 3, 2, undefined, true],
					// xterm's live WebGL reading for a white accent on #ffd014, selected or not.
					["text", true, 4, 2, "rgb(87, 87, 87)", true],
					["text", true, 2, 2, "#ffffff", true],
					["background", 0, 2, 34, 51],
					["background", 1, 2, 34, 51],
				],
			},
		);
	});

	it("measures against an explicit black background, not the theme's", () =>
	{
		const {renderer, drawn} = fakeRenderer("#ffffff");
		installMinimumContrast(renderer, () => 4.5);
		renderer.renderCellText(
			{
				...cell([0xee, 0xee, 0xee]),
				bg_use_theme: false,
			},
			0,
			0,
		);
		expect(drawn).toStrictEqual([[0xee, 0xee, 0xee]]);
	});

	it("leaves box-drawing glyphs at their own colour", () =>
	{
		const {renderer, drawn} = fakeRenderer("#ffffff");
		installMinimumContrast(renderer, () => 4.5);
		renderer.renderCellText(
			{
				...cell([0xee, 0xee, 0xee]),
				codepoint: 0x2502,
			},
			0,
			0,
		);
		expect(drawn).toStrictEqual([[0xee, 0xee, 0xee]]);
	});

	it("reads the ratio on every draw, so a prefers-contrast change applies on the next render", () =>
	{
		const {renderer, drawn} = fakeRenderer("#ffffff");
		let ratio = 1;
		installMinimumContrast(renderer, () => ratio);
		renderer.renderCellText(cell([0xee, 0xee, 0xee]), 0, 0);
		ratio = 7;
		renderer.renderCellText(cell([0xee, 0xee, 0xee]), 0, 0);
		expect(drawn[0]).toStrictEqual([0xee, 0xee, 0xee]);
		expect(contrastRatio([255, 255, 255], drawn[1] ?? [255, 255, 255])).toBeGreaterThanOrEqual(7);
	});

	it("fills a selected cell with xterm's opaque selection blend, then restores the translucent theme colour", () =>
	{
		const fills: string[] = [];
		let selected = true;
		const renderer =
		{
			theme:
			{
				background: "#191919",
				selectionBackground: "#0099ff4d",
			},
			isInSelection: (_x: number, _y: number) => selected,
			renderCellText(_c: ContrastCell, _x: number, _y: number)
			{
			},
			renderCellBackground(_c: ContrastCell, _x: number, _y: number)
			{
				fills.push(renderer.theme.selectionBackground);
			},
		};
		installMinimumContrast(renderer, () => 4.5);
		renderer.renderCellBackground(cell([0xee, 0xee, 0xee]), 0, 0);
		selected = false;
		renderer.renderCellBackground(cell([0xee, 0xee, 0xee]), 0, 0);
		expect(
			{
				fills,
				after: renderer.theme.selectionBackground,
			},
		).toStrictEqual(
			{
				// #0099ff4d over #191919 is #11405e, xterm's selectionBackgroundOpaque.
				fills: ["rgb(17, 64, 94)", "#0099ff4d"],
				after: "#0099ff4d",
			},
		);
	});

	it("recolours a live ghostty-web terminal in place, floors its text on every draw, and draws its cursor at upstream's size and pace, in the app's style over the preference, while its row is on screen, beside a DOM scrollbar in the 14px its fit leaves free", async () =>
	{
		const texts:
		{
			text: string;
			color: string;
		}[] = [];
		const fills: unknown[][] = [];
		stubCanvas(texts, fills);
		vi.stubGlobal("devicePixelRatio", 2);
		const now = vi.spyOn(performance, "now").mockReturnValue(0);
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
		const drawFrames = (time: number): void =>
		{
			for (const callback of frames.splice(0)) callback(time);
		};
		let contrastMore = false;
		let flip = (): void => undefined;
		Object.defineProperty(
			window,
			"matchMedia",
			{
				configurable: true,
				value: () => (
				{
					get matches()
					{
						return contrastMore;
					},
					addEventListener: (_type: string, listener: () => void) =>
					{
						flip = listener;
					},
					removeEventListener: () => undefined,
				}),
			},
		);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		const theme =
		{
			background: "#ffffff",
			foreground: "#111111",
			red: "#aa0000",
			cursor: "#ffd014",
			cursorAccent: "#ffffff",
		};
		const element = document.createElement("div");
		document.body.append(element);
		const terminal = new Terminal(
			{
				ghostty: await Ghostty.load(),
				cols: 10,
				rows: 2,
				theme,
				cursorBlink: true,
			},
		);
		terminal.open(element);
		Object.defineProperties(
			element,
			{
				clientWidth:
				{
					value: 334,
				},
				clientHeight:
				{
					value: 100,
				},
			},
		);
		const fitAddon = new FitAddon();
		terminal.loadAddon(fitAddon);
		const ghosttyFit = fitAddon.proposeDimensions();
		installTerminalFit(terminal, fitAddon);
		const removeScrollbar = installTerminalScrollbar(terminal, element);
		const removeContrast = installTerminalContrast(terminal);
		const removeBlink = installTerminalCursorBlink(terminal);
		terminal.write("\u001B[31mR");
		texts.length = 0;
		terminal.options.theme =
		{
			...theme,
			red: "#00ff00",
		};
		const swapped = lastColor(texts, "R");
		contrastMore = true;
		flip();
		const more = lastColor(texts, "R");
		const [red] = terminal.wasmTerm?.getLine(0) ?? [];
		terminal.focus();
		terminal.write("\b");
		flip();
		const underCursor = lastColor(texts, "R");
		const cursorFill = "rgb(255, 208, 20)";
		const drawCursor = (time: number): unknown[][] =>
		{
			now.mockReturnValue(time);
			fills.length = 0;
			flip();
			return fills.filter(([color]) => color === cursorFill);
		};
		const nextBlink = (): unknown => Reflect.get(terminal.renderer ?? {}, "nextCursorBlink");
		const focused = [0, 599, 600, 1199, 1200, 1800].map(drawCursor);
		const nextBlinks = [nextBlink()];
		drawFrames(1800);
		now.mockReturnValue(1900);
		fills.length = 0;
		terminal.input("x", true);
		drawFrames(1900);
		const onInput = fills.filter(([color]) => color === cursorFill);
		const typed = [2499, 2500].map(drawCursor);
		nextBlinks.push(nextBlink());
		// What reduced motion sets.
		terminal.options.cursorBlink = false;
		const still = [2500, 3100].map(drawCursor);
		// Onto a wide character in the third column, then back to the R.
		terminal.write("\u001B[3G漢\u001B[2D");
		terminal.options.cursorStyle = "bar";
		const bar = drawCursor(3100);
		terminal.options.cursorStyle = "underline";
		const wideUnderline = drawCursor(3100);
		terminal.write("\r");
		const underline = drawCursor(3100);
		// The app asks for a blinking bar (DECSCUSR), which outlasts a preference change until it lets go.
		terminal.write("\u001B[5 q");
		const appBar = [3100, 3699, 3700, 4300].map(drawCursor);
		terminal.options.cursorStyle = "block";
		const appBarOverPreference = drawCursor(4300);
		terminal.write("\u001B[0 q");
		const preferenceAgain = [4300, 4900].map(drawCursor);
		terminal.options.cursorBlink = true;
		terminal.write("\u001B[4 q");
		const appSteadyUnderline = [4900, 5500].map(drawCursor);
		terminal.blur();
		const unfocused = [5500, 6100].map(drawCursor);
		const besideOutline = lastColor(texts, "R");
		terminal.focus();
		// Two rows into the scrollback, then the cursor on the top row of the two-row screen.
		terminal.write("\r\n\n\n\u001B[H");
		const scrolledBack = [0, 1, 2, 1].map((rows) =>
		{
			terminal.scrollToLine(rows);
			return drawCursor(6100);
		});
		const slider = element.querySelector<HTMLElement>(".scrollbar > .slider");
		const sliderAt = [0, 1, 2].map((rows) =>
		{
			terminal.scrollToLine(rows);
			return [slider?.style.top, slider?.style.height];
		});
		// Long enough after the scroll for ghostty's own scrollbar to have faded in.
		drawCursor(6400);
		const ghosttyScrollbar = fills.filter(([color]) => String(color).startsWith("rgba(128, 128, 128"));
		terminal.scrollToLine(0);
		terminal.write("\u001B[2;1H\n\n");
		drawFrames(6400);
		await Promise.resolve();
		const sliderAfterOutput = slider?.style.height;
		const fits = [fitAddon.proposeDimensions()];
		terminal.options.scrollback = 0;
		fits.push(fitAddon.proposeDimensions());
		removeScrollbar();
		const lanesLeft = element.querySelectorAll(".scrollbar").length;
		removeBlink();
		removeContrast();
		terminal.dispose();
		element.remove();
		// 1 CSS px is 2 device px here, on the edges of an 8x16 cell.
		const outline = [
			[cursorFill, 0, 0, 8, 2],
			[cursorFill, 0, 2, 2, 12],
			[cursorFill, 6, 2, 2, 12],
			[cursorFill, 0, 14, 8, 2],
		];
		const block = [[cursorFill, 0, 0, 8, 16]];
		const leftBar = [[cursorFill, 0, 0, 2, 16]];
		const green: Rgb = [0, 255, 0];
		const css = (ratio: number): string =>
			`rgb(${(ensureContrastRatio([255, 255, 255], green, ratio) ?? green).join(", ")})`;
		expect(
			{
				cell: red && [red.fg_r, red.fg_g, red.fg_b],
				warnings: warn.mock.calls,
				swapped,
				more,
				underCursor,
				focused,
				nextBlinks,
				onInput,
				typed,
				still,
				bar,
				wideUnderline,
				underline,
				appBar,
				appBarOverPreference,
				preferenceAgain,
				appSteadyUnderline,
				unfocused,
				besideOutline,
				scrolledBack,
				sliderAt,
				ghosttyScrollbar,
				sliderAfterOutput,
				lanesLeft,
				ghosttyFit,
				fits,
			},
		).toStrictEqual(
			{
				cell: green,
				warnings: [],
				swapped: css(4.5),
				more: css(7),
				underCursor: `rgb(${(ensureContrastRatio([0xff, 0xd0, 0x14], [255, 255, 255], 7) ?? []).join(", ")})`,
				focused: [block, block, [], [], block, []],
				nextBlinks: [2400, 3100],
				onInput: block,
				typed: [block, []],
				still: [block, block],
				bar: [[cursorFill, 16, 0, 2, 16]],
				wideUnderline: [[cursorFill, 16, 14, 16, 2]],
				underline: [[cursorFill, 0, 14, 8, 2]],
				appBar: [leftBar, leftBar, [], leftBar],
				appBarOverPreference: leftBar,
				preferenceAgain: [block, block],
				appSteadyUnderline: [[[cursorFill, 0, 14, 8, 2]], [[cursorFill, 0, 14, 8, 2]]],
				unfocused: [outline, outline],
				besideOutline: css(7),
				scrolledBack: [
					[[cursorFill, 0, 14, 8, 2]],
					[[cursorFill, 0, 30, 8, 2]],
					[],
					[[cursorFill, 0, 30, 8, 2]],
				],
				sliderAt: [
					["50px", "50px"],
					["25px", "50px"],
					["0px", "50px"],
				],
				ghosttyScrollbar: [],
				sliderAfterOutput: "33px",
				lanesLeft: 0,
				ghosttyFit:
				{
					cols: 79,
					rows: 12,
				},
				// 14px for the scrollbar, and nothing without scrollback.
				fits: [
					{
						cols: 80,
						rows: 12,
					},
					{
						cols: 83,
						rows: 12,
					},
				],
			},
		);
	});

	it("shows the scrollbar lane under the pointer and for 500 ms after a scroll or output that grows the scrollback, and scrolls by dragging the slider or pressing the lane, like upstream", () =>
	{
		vi.useFakeTimers();
		const element = document.createElement("div");
		document.body.append(element);
		Object.defineProperty(
			element,
			"clientHeight",
			{
				value: 400,
			},
		);
		const captured: number[] = [];
		Object.defineProperty(
			HTMLElement.prototype,
			"setPointerCapture",
			{
				configurable: true,
				value: (pointerId: number) => captured.push(pointerId),
			},
		);
		const nothing = () => (
		{
			dispose: () => undefined,
		});
		let scrollback = 0;
		let scrolled = (): void => undefined;
		let rendered = (): void => undefined;
		const terminal =
		{
			viewportY: 0,
			rows: 20,
			getScrollbackLength: () => scrollback,
			scrollToLine: (line: number) =>
			{
				terminal.viewportY = line;
				scrolled();
			},
			onScroll: (listener: () => void) =>
			{
				scrolled = listener;
				return nothing();
			},
			onResize: nothing,
			onRender: (listener: () => void) =>
			{
				rendered = listener;
				return nothing();
			},
		};
		const removeScrollbar = installTerminalScrollbar(terminal as unknown as Terminal, element);
		const lane = element.querySelector<HTMLElement>(".scrollbar")!;
		const slider = lane.querySelector<HTMLElement>(".slider")!;
		const mouse = (type: string): string =>
		{
			element.dispatchEvent(
				new MouseEvent(
					type,
					{
						bubbles: true,
					},
				),
			);
			return lane.className;
		};
		const pointer = (target: HTMLElement, type: string, clientY: number, button = 0) =>
		{
			const event = new PointerEvent(
				type,
				{
					bubbles: true,
					cancelable: true,
					pointerId: 7,
					button,
					clientY,
				},
			);
			target.dispatchEvent(event);
			return [lane.className, slider.className, terminal.viewportY, event.defaultPrevented];
		};
		const after = (milliseconds: number): string =>
		{
			vi.advanceTimersByTime(milliseconds);
			return lane.className;
		};
		const clicks = vi.fn<() => void>();
		element.addEventListener("click", clicks);

		const withoutScrollback = [mouse("mouseover"), mouse("mouseleave")];
		scrollback = 760;
		rendered();
		const output = [lane.className, after(499), after(1)];
		// A render that leaves the scrollback alone.
		rendered();
		output.push(lane.className);
		const hover = [mouse("mouseover"), after(5000), mouse("mouseleave")];
		terminal.scrollToLine(100);
		const scroll = [lane.className, after(400)];
		terminal.scrollToLine(0);
		scroll.push(after(499), after(1));
		// The slider is 20px of the 400px lane, so each pixel is two rows. The pointer leaves in the middle of the drag.
		mouse("mouseover");
		const drag = [
			pointer(slider, "pointerdown", 390, 2),
			pointer(slider, "pointerdown", 390),
			pointer(lane, "pointermove", 380),
		];
		mouse("mouseleave");
		after(5000);
		drag.push(
			pointer(lane, "pointermove", 340),
			pointer(lane, "pointerup", 340),
			pointer(lane, "pointermove", 300),
		);
		// A press centres the slider on the pointer, then drags it. Other buttons only jump.
		mouse("mouseover");
		const press = [
			pointer(lane, "pointerdown", 200, 2),
			pointer(lane, "pointermove", 210),
			pointer(lane, "pointerdown", 100),
			pointer(lane, "pointermove", 110),
			pointer(lane, "pointercancel", 110),
		];
		lane.click();
		mouse("mouseleave");
		terminal.scrollToLine(0);
		removeScrollbar();
		const timersLeft = vi.getTimerCount();
		mouse("mouseleave");
		vi.useRealTimers();
		Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
		element.remove();
		const shown = "scrollbar vertical visible";
		const hidden = "scrollbar vertical invisible fade";
		expect(
			{
				withoutScrollback,
				output,
				hover,
				scroll,
				drag,
				press,
				captured,
				clicks: clicks.mock.calls,
				timersLeft,
				afterRemoval: lane.className,
			},
		).toStrictEqual(
			{
				withoutScrollback: [hidden, hidden],
				output: [shown, shown, hidden, hidden],
				hover: [shown, shown, hidden],
				scroll: [shown, shown, shown, hidden],
				drag: [
					[shown, "slider", 0, false],
					[shown, "slider active", 0, true],
					[shown, "slider active", 20, false],
					[shown, "slider active", 100, false],
					[hidden, "slider", 100, false],
					[hidden, "slider", 100, false],
				],
				press: [
					[shown, "slider", 380, false],
					[shown, "slider", 380, false],
					[shown, "slider active", 580, true],
					[shown, "slider active", 560, false],
					[shown, "slider", 560, false],
				],
				captured: [7, 7],
				clicks: [],
				timersLeft: 0,
				afterRemoval: shown,
			},
		);
	});

	it("reads a second same-size terminal's colours correctly in one wasm instance", async () =>
	{
		const ghostty = await Ghostty.load();
		const colors = [1, 2].map(() =>
		{
			const terminal = ghostty.createTerminal(17, 1);
			terminal.write("\u001B[31mR\u001B[32mG");
			const line = (terminal.getLine(0) ?? []).slice(0, 2).map((each) => [each.fg_r, each.fg_g, each.fg_b]);
			terminal.free();
			return line;
		});
		const line = [
			[0xcc, 0x66, 0x66],
			[0xb5, 0xbd, 0x68],
		];
		expect(colors).toStrictEqual([line, line]);
	});
});

describe("installMinimumContrast bold and selection colours", () =>
{
	const PALETTE = [
		"#101010",
		"#aa0000",
		"#00aa00",
		"#aaaa00",
		"#0000aa",
		"#aa00aa",
		"#00aaaa",
		"#aaaaaa",
		"#555555",
		"#ff5555",
		"#55ff55",
		"#ffff55",
		"#5555ff",
		"#ff55ff",
		"#55ffff",
		"#ffffff",
	];
	const BOLD = 1;
	const RED: Rgb = [0xaa, 0, 0];

	function fakeRenderer(selected: boolean)
	{
		const drawn:
		{
			fg: Rgb;
			selectionForeground: string;
		}[] = [];
		const renderer =
		{
			theme:
			{
				background: "#ffffff",
				selectionBackground: "#0073e640",
				selectionForeground: "#1e1e1e",
			},
			palette: PALETTE,
			isInSelection: (_x: number, _y: number) => selected,
			renderCellText(c: ContrastCell, _x: number, _y: number)
			{
				drawn.push(
					{
						fg: [c.fg_r, c.fg_g, c.fg_b],
						selectionForeground: renderer.theme.selectionForeground,
					},
				);
			},
		};
		return {
			renderer,
			drawn,
		};
	}

	it("draws bold text in ANSI 0-7 in the bright colour, as xterm's drawBoldTextInBrightColors does, then restores the cell", () =>
	{
		const {renderer, drawn} = fakeRenderer(false);
		installMinimumContrast(renderer, () => 1);
		const bold = cell(RED, [0, 0, 0], BOLD);
		renderer.renderCellText(bold, 0, 0);
		renderer.renderCellText(cell(RED), 0, 0);
		renderer.renderCellText(cell([1, 2, 3], [0, 0, 0], BOLD), 0, 0);
		renderer.renderCellText(cell([0xff, 0x55, 0x55], [0, 0, 0], BOLD), 0, 0);
		expect(
			{
				drawn: drawn.map(({fg}) => fg),
				restored: [bold.fg_r, bold.fg_g, bold.fg_b],
			},
		).toStrictEqual(
			{
				drawn: [[0xff, 0x55, 0x55], RED, [1, 2, 3], [0xff, 0x55, 0x55]],
				restored: RED,
			},
		);
	});

	it("applies the floor to the bright colour, not the normal one", () =>
	{
		const {renderer, drawn} = fakeRenderer(false);
		installMinimumContrast(renderer, () => 4.5);
		renderer.renderCellText(cell([0xaa, 0xaa, 0], [0, 0, 0], BOLD), 0, 0);
		expect(drawn.map(({fg}) => fg)).toStrictEqual([ensureContrastRatio([255, 255, 255], [0xff, 0xff, 0x55], 4.5)]);
	});

	it("draws selected text in its own colour, floored against the selection over the background, and restores the theme", () =>
	{
		const {renderer, drawn} = fakeRenderer(true);
		installMinimumContrast(renderer, () => 1);
		renderer.renderCellText(cell(RED, [0, 0, 0], BOLD), 0, 0);
		renderer.renderCellText(cell(RED), 0, 0);
		const floored = fakeRenderer(true);
		installMinimumContrast(floored.renderer, () => 4.5);
		renderer.renderCellText(cell([0xee, 0xee, 0xee]), 0, 0);
		floored.renderer.renderCellText(cell([0xee, 0xee, 0xee]), 0, 0);
		// #0073e640 over #ffffff is rgb(191, 220, 249), the opaque selection xterm measures against.
		const pale = ensureContrastRatio([191, 220, 249], [0xee, 0xee, 0xee], 4.5) ?? [0, 0, 0];
		expect(
			{
				selectionForeground: [...drawn, ...floored.drawn].map((draw) => draw.selectionForeground),
				after: [renderer.theme.selectionForeground, floored.renderer.theme.selectionForeground],
			},
		).toStrictEqual(
			{
				selectionForeground: [
					"rgb(255, 85, 85)",
					"rgb(170, 0, 0)",
					"rgb(238, 238, 238)",
					`rgb(${pale.join(", ")})`,
				],
				after: ["#1e1e1e", "#1e1e1e"],
			},
		);
	});

	it("leaves selected text to the theme's selection foreground when the theme names one", () =>
	{
		const {renderer, drawn} = fakeRenderer(true);
		installMinimumContrast(
			renderer,
			() => 1,
			() => true,
		);
		renderer.renderCellText(cell(RED), 0, 0);
		expect(drawn).toStrictEqual([
			{
				fg: RED,
				selectionForeground: "#1e1e1e",
			},
		]);
	});
});

describe("installContrastFloor", () =>
{
	function stubContrastMore(initial: boolean)
	{
		const listeners = new Set<() => void>();
		const media =
		{
			matches: initial,
			addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
			removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
		};
		const queries: string[] = [];
		vi.stubGlobal(
			"window",
			{
				matchMedia: (query: string) =>
				{
					queries.push(query);
					return media;
				},
			},
		);
		return {
			queries,
			listeners,
			flip(matches: boolean)
			{
				media.matches = matches;
				for (const listener of listeners) listener();
			},
		};
	}

	it("floors at 4.5, then at 7 with a redraw once prefers-contrast: more matches, until cleaned up", () =>
	{
		const contrast = stubContrastMore(false);
		const drawn: Rgb[] = [];
		const renderer =
		{
			theme:
			{
				background: "#ffffff",
			},
			renderCellText(c: ContrastCell)
			{
				drawn.push([c.fg_r, c.fg_g, c.fg_b]);
			},
		};
		let redraws = 0;
		const cleanup = installContrastFloor(renderer, () =>
		{
			redraws += 1;
		});
		const white: Rgb = [255, 255, 255];
		renderer.renderCellText(cell([0xee, 0xee, 0xee]));
		contrast.flip(true);
		renderer.renderCellText(cell([0xee, 0xee, 0xee]));
		const ratios = drawn.map((rgb) => contrastRatio(white, rgb));
		expect(
			{
				queries: contrast.queries,
				redraws,
				atAa: (ratios[0] ?? 0) >= 4.5 && (ratios[0] ?? 0) < 7,
				atAaa: (ratios[1] ?? 0) >= 7,
			},
		).toStrictEqual(
			{
				queries: ["(prefers-contrast: more)"],
				redraws: 1,
				atAa: true,
				atAaa: true,
			},
		);
		cleanup();
		expect(contrast.listeners.size).toBe(0);
	});

	it("passes a selection foreground through once the theme names one, so selected text follows the theme", () =>
	{
		stubContrastMore(false);
		const drawn: string[] = [];
		const renderer =
		{
			theme:
			{
				background: "#ffffff",
				selectionForeground: "#1e1e1e",
			},
			isInSelection: () => true,
			renderCellText(_c: ContrastCell)
			{
				drawn.push(renderer.theme.selectionForeground);
			},
		};
		let named = false;
		installContrastFloor(
			renderer,
			() => undefined,
			() => named,
		);
		renderer.renderCellText(cell([0xaa, 0, 0]));
		named = true;
		renderer.renderCellText(cell([0xaa, 0, 0]));
		expect(drawn).toStrictEqual(["rgb(170, 0, 0)", "#1e1e1e"]);
	});

	it("leaves a renderer without a text pass alone", () =>
	{
		const contrast = stubContrastMore(false);
		installContrastFloor(
			{
				theme:
				{
					background: "#ffffff",
				},
			},
			() => undefined,
		);
		expect(contrast.listeners.size).toBe(0);
	});
});
