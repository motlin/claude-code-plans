/**
 * A minimum foreground/background contrast for ghostty-web terminals, ported
 * from xterm.js's `minimumContrastRatio` that claude.ai/code's terminal sets
 * (4.5, or 7 while `prefers-contrast: more` matches). CLIs pick truecolor
 * greys for their own, usually dark, theme, so on a light terminal theme
 * those would otherwise draw light-on-light; ghostty-web has no such
 * option, so the renderer's per-cell text pass is wrapped instead.
 */

import type {Terminal} from "ghostty-web";

export type Rgb = readonly [number, number, number];

const BOLD = 1;
const FAINT = 128;
const INVERSE = 16;

/** Upstream's floor: WCAG AA 4.5, or AAA 7 when the OS asks for more contrast. */
export function minimumContrastRatio(contrastMore: boolean): number
{
	return contrastMore ? 7 : 4.5;
}

/** `#rrggbb[aa]` / `#rgb[a]` as RGB, or undefined for anything else. */
export function parseHexColor(color: string): Rgb | undefined
{
	const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color);
	if (match?.[1] === undefined) return undefined;
	const digits = match[1].length <= 4 ? match[1].replace(/./g, (digit) => digit + digit) : match[1];
	return [
		Number.parseInt(digits.slice(0, 2), 16),
		Number.parseInt(digits.slice(2, 4), 16),
		Number.parseInt(digits.slice(4, 6), 16),
	];
}

function channelLuminance(value: number): number
{
	const scaled = value / 255;
	return scaled <= 0.039_28 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance, from 0 to 1. */
export function relativeLuminance([r, g, b]: Rgb): number
{
	return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

/** WCAG contrast ratio between two colours, from 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number
{
	const la = relativeLuminance(a);
	const lb = relativeLuminance(b);
	return la < lb ? (lb + 0.05) / (la + 0.05) : (la + 0.05) / (lb + 0.05);
}

/** Steps the foreground 10% toward black until it meets the ratio, as xterm does. */
function reduceLuminance(background: Rgb, foreground: Rgb, ratio: number): Rgb
{
	let [r, g, b] = foreground;
	while (contrastRatio([r, g, b], background) < ratio && (r > 0 || g > 0 || b > 0))
	{
		r -= Math.max(0, Math.ceil(r * 0.1));
		g -= Math.max(0, Math.ceil(g * 0.1));
		b -= Math.max(0, Math.ceil(b * 0.1));
	}
	return [r, g, b];
}

/** Steps the foreground 10% toward white until it meets the ratio, as xterm does. */
function increaseLuminance(background: Rgb, foreground: Rgb, ratio: number): Rgb
{
	let [r, g, b] = foreground;
	while (contrastRatio([r, g, b], background) < ratio && (r < 255 || g < 255 || b < 255))
	{
		r = Math.min(255, r + Math.ceil((255 - r) * 0.1));
		g = Math.min(255, g + Math.ceil((255 - g) * 0.1));
		b = Math.min(255, b + Math.ceil((255 - b) * 0.1));
	}
	return [r, g, b];
}

/**
 * The foreground moved just far enough from the background to meet the
 * ratio — darker when it is already the darker of the two, lighter
 * otherwise, falling back to the other direction when that one runs out of
 * room — or undefined when it already meets the ratio. xterm's
 * `color.ensureContrastRatio`.
 */
export function ensureContrastRatio(background: Rgb, foreground: Rgb, ratio: number): Rgb | undefined
{
	if (contrastRatio(background, foreground) >= ratio) return undefined;
	const darker = relativeLuminance(foreground) < relativeLuminance(background);
	const first = darker
		? reduceLuminance(background, foreground, ratio)
		: increaseLuminance(background, foreground, ratio);
	const firstRatio = contrastRatio(background, first);
	if (firstRatio >= ratio) return first;
	const second = darker
		? increaseLuminance(background, foreground, ratio)
		: reduceLuminance(background, foreground, ratio);
	return firstRatio > contrastRatio(background, second) ? first : second;
}

/**
 * Glyphs xterm exempts from the floor because they are drawn as shapes, not
 * text: box drawing and block elements, and the private-use area that
 * Powerline and Nerd Font glyphs live in.
 */
function isExemptGlyph(codepoint: number): boolean
{
	return (codepoint >= 0x25_00 && codepoint <= 0x25_9f) || (codepoint >= 0xe0_00 && codepoint <= 0xf8_ff);
}

/** The ghostty-web cell fields the text pass reads colours and flags from. */
export interface ContrastCell
{
	codepoint: number;
	fg_r: number;
	fg_g: number;
	fg_b: number;
	bg_r: number;
	bg_g: number;
	bg_b: number;
	/** The cell has no background of its own, so the theme's shows. */
	bg_use_theme?: boolean;
	flags: number;
}

/**
 * The slice of ghostty-web's `CanvasRenderer` the floor wraps. `palette`
 * (the theme's 16 ANSI colours), `frameCursor`, `isInSelection` and the
 * cursor pass (`renderCursor`, `ctx`, `cell`, `devicePixelRatio`) are private
 * in ghostty-web's types, so they are optional here: without them bold stays
 * the normal colour, text under the cursor keeps the accent, selected text
 * follows the theme and the cursor keeps ghostty's shape.
 */
export interface ContrastRenderer
{
	theme:
	{
		background: string;
		selectionBackground?: string;
		selectionForeground?: string;
	};
	palette?: readonly string[];
	/** The cursor of the frame being drawn; `fill` is a theme colour, or `rgb(r, g, b)` for one the app set. */
	frameCursor?:
	{
		fill: string;
	} | null;
	devicePixelRatio?: number;
	/** The measured cell, in device pixels. */
	cell?:
	{
		width: number;
	};
	/** Untransformed, so in device pixels, during the cursor pass. */
	ctx?:
	{
		fillStyle: unknown;
		fillRect(x: number, y: number, width: number, height: number): void;
	};
	isInSelection?(x: number, y: number): boolean;
	/** `cursorColor` is set for text under the block cursor. Returns whether the glyph spills into the row below. */
	renderCellText(cell: ContrastCell, x: number, y: number, cursorColor?: string, ...rest: unknown[]): unknown;
	/** `rest` is the row band's device-pixel top and bottom. */
	renderCellBackground?(cell: ContrastCell, x: number, y: number, ...rest: unknown[]): void;
	/** `top` and `bottom` are the row band's, in device pixels. */
	renderCursor?(cursor: FrameCursor, top: number, bottom: number): void;
}

/** The cursor ghostty-web draws in a frame. */
interface FrameCursor
{
	/** The leading cell's column. */
	x: number;
	/** 2 on a wide character. */
	cols: number;
	/** `block_hollow` while the terminal is unfocused, whatever its own cursor style. */
	style: "block" | "block_hollow" | "bar" | "underline";
	fill: string;
}

/**
 * xterm's `drawBoldTextInBrightColors` (on by default): bold text in ANSI
 * 0-7 is drawn in 8-15. ghostty cells carry RGB only, so a colour that
 * equals one of the first eight palette entries counts as that entry.
 */
function brightBold(palette: readonly string[] | undefined, fg: Rgb): Rgb
{
	if (palette === undefined) return fg;
	for (let index = 0; index < 8; index++)
	{
		const normal = parseHexColor(palette[index] ?? "");
		if (normal?.[0] === fg[0] && normal[1] === fg[1] && normal[2] === fg[2])
		{
			return parseHexColor(palette[index + 8] ?? "") ?? fg;
		}
	}
	return fg;
}

/** A cursor colour as RGB: a theme's hex colour, or the `rgb(r, g, b)` ghostty-web writes for the terminal's own. */
function parseCursorColor(color: string): Rgb | undefined
{
	const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
	return match === null ? parseHexColor(color) : [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** The block cursor's text colour, moved to meet the ratio against the cursor's own colour. */
function flooredCursorText(renderer: ContrastRenderer, cursorColor: string, ratio: number): string
{
	const text = parseCursorColor(cursorColor);
	const fill = parseCursorColor(renderer.frameCursor?.fill ?? "");
	if (text === undefined || fill === undefined) return cursorColor;
	const floored = ensureContrastRatio(fill, text, ratio);
	return floored === undefined ? cursorColor : `rgb(${floored[0]}, ${floored[1]}, ${floored[2]})`;
}

/** The alpha of `#rrggbbaa` / `#rgba` from 0 to 255, 255 for any other form. */
function hexAlpha(color: string): number
{
	const digits = /^#[0-9a-f]*$/i.test(color) ? color.slice(1) : "";
	if (digits.length === 4) return Number.parseInt(digits.slice(3).repeat(2), 16);
	if (digits.length === 8) return Number.parseInt(digits.slice(6), 16);
	return 255;
}

/**
 * The selection colour as drawn: ghostty fills a selected cell with the
 * (possibly translucent) selection colour over the row's theme background,
 * which is the opaque colour xterm measures selected text against. The
 * blend rounds like xterm's `color.blend`.
 */
function selectionBehind(theme: ContrastRenderer["theme"]): Rgb | undefined
{
	const background = parseHexColor(theme.background);
	const selection = parseHexColor(theme.selectionBackground ?? "");
	if (background === undefined || selection === undefined) return background;
	const alpha = hexAlpha(theme.selectionBackground ?? "") / 255;
	return [
		background[0] + Math.round((selection[0] - background[0]) * alpha),
		background[1] + Math.round((selection[1] - background[1]) * alpha),
		background[2] + Math.round((selection[2] - background[2]) * alpha),
	];
}

/**
 * Wraps the renderer's per-cell text pass so a foreground below `ratio()`
 * against the cell's background (its own, else the theme background) is
 * drawn adjusted, then restores the pooled cell. The ratio is read on every
 * draw, so a change applies on the next render; 1 turns the floor off, and
 * faint text gets half the floor, like xterm's dim. Bold text in ANSI 0-7
 * is drawn in the bright colour first, as xterm does. Text under the block
 * cursor is the theme's `cursorAccent`, floored against the cursor's colour,
 * selected or not.
 *
 * ghostty paints every selected glyph in `theme.selectionForeground`, while
 * xterm keeps each cell's colours unless the theme names a selection
 * foreground. So unless `namedSelectionForeground()`, a selected cell's text
 * colour (floored against the drawn selection) becomes the theme's
 * selection foreground for that one draw.
 *
 * ghostty also fills a selected cell with the translucent selection colour,
 * which canvas compositing rounds differently from xterm's opaque blend, so
 * the background pass fills it with that blend instead.
 *
 * The bar, underline and unfocused outline cursors are drawn as xterm does.
 */
export function installMinimumContrast(
	renderer: ContrastRenderer,
	ratio: () => number,
	namedSelectionForeground: () => boolean = () => false,
): void
{
	installOpaqueSelectionFill(renderer);
	installThinCursors(renderer);
	const renderCellText = renderer.renderCellText.bind(renderer);
	renderer.renderCellText = (cell, x, y, cursorColor, ...rest) =>
	{
		if (cursorColor !== undefined)
		{
			const shown = isExemptGlyph(cell.codepoint)
				? cursorColor
				: flooredCursorText(renderer, cursorColor, ratio());
			return renderCellText(cell, x, y, shown, ...rest);
		}
		const draw = (): unknown => renderCellText(cell, x, y, undefined, ...rest);
		const inverse = (cell.flags & INVERSE) !== 0;
		const fg: Rgb = [cell.fg_r, cell.fg_g, cell.fg_b];
		const bg: Rgb = [cell.bg_r, cell.bg_g, cell.bg_b];
		const original = inverse ? bg : fg;
		// Under inverse the bold colour fills the background, which ghostty draws in another pass.
		const text = inverse || (cell.flags & BOLD) === 0 ? original : brightBold(renderer.palette, fg);
		const selected = !namedSelectionForeground() && renderer.isInSelection?.(x, y) === true;
		const floor = ratio() / (cell.flags & FAINT ? 2 : 1);
		const behind = selected
			? selectionBehind(renderer.theme)
			: inverse
				? fg
				: cell.bg_use_theme === true
					? parseHexColor(renderer.theme.background)
					: bg;
		const floored =
			floor <= 1 || isExemptGlyph(cell.codepoint) || behind === undefined
				? undefined
				: ensureContrastRatio(behind, text, floor);
		const shown = floored ?? text;

		if (selected)
		{
			const {selectionForeground} = renderer.theme;
			renderer.theme.selectionForeground = `rgb(${shown[0]}, ${shown[1]}, ${shown[2]})`;
			try
			{
				return draw();
			}
			finally
			{
				if (selectionForeground === undefined) delete renderer.theme.selectionForeground;
				else renderer.theme.selectionForeground = selectionForeground;
			}
		}
		if (shown === original) return draw();
		const writeText = (rgb: Rgb): void =>
		{
			if (inverse) [cell.bg_r, cell.bg_g, cell.bg_b] = rgb;
			else [cell.fg_r, cell.fg_g, cell.fg_b] = rgb;
		};
		writeText(shown);
		try
		{
			return draw();
		}
		finally
		{
			writeText(original);
		}
	};
}

/**
 * Draws the bar, underline and unfocused outline cursors 1 CSS pixel thick on the cell's edges, as
 * xterm does. ghostty's are 1 device pixel, its bar straddles the cell's left edge and its underline
 * sits at the font's underline position.
 */
function installThinCursors(renderer: ContrastRenderer): void
{
	const renderCursor = renderer.renderCursor?.bind(renderer);
	if (renderCursor === undefined) return;
	renderer.renderCursor = (cursor, top, bottom) =>
	{
		const {cell, ctx, devicePixelRatio} = renderer;
		if (cursor.style === "block" || cell === undefined || ctx === undefined || devicePixelRatio === undefined)
		{
			renderCursor(cursor, top, bottom);
			return;
		}
		const thickness = Math.max(1, Math.round(devicePixelRatio));
		const left = cursor.x * cell.width;
		const width = cursor.cols * cell.width;
		ctx.fillStyle = cursor.fill;
		if (cursor.style === "bar")
		{
			ctx.fillRect(left, top, thickness, bottom - top);
			return;
		}
		if (cursor.style === "block_hollow")
		{
			// The sides stop short of the corners, which a translucent colour would paint twice.
			const sideHeight = bottom - top - 2 * thickness;
			ctx.fillRect(left, top, width, thickness);
			ctx.fillRect(left, top + thickness, thickness, sideHeight);
			ctx.fillRect(left + width - thickness, top + thickness, thickness, sideHeight);
		}
		ctx.fillRect(left, bottom - thickness, width, thickness);
	};
}

/** Fills selected cells with {@link selectionBehind}, xterm's `selectionBackgroundOpaque`, one draw at a time. */
function installOpaqueSelectionFill(renderer: ContrastRenderer): void
{
	const renderCellBackground = renderer.renderCellBackground?.bind(renderer);
	if (renderCellBackground === undefined) return;
	renderer.renderCellBackground = (cell, x, y, ...rest) =>
	{
		const {selectionBackground} = renderer.theme;
		const opaque =
			parseHexColor(selectionBackground ?? "") !== undefined && renderer.isInSelection?.(x, y) === true
				? selectionBehind(renderer.theme)
				: undefined;
		if (selectionBackground === undefined || opaque === undefined)
		{
			renderCellBackground(cell, x, y, ...rest);
			return;
		}
		renderer.theme.selectionBackground = `rgb(${opaque[0]}, ${opaque[1]}, ${opaque[2]})`;
		try
		{
			renderCellBackground(cell, x, y, ...rest);
		}
		finally
		{
			renderer.theme.selectionBackground = selectionBackground;
		}
	};
}

function isContrastRenderer(value: unknown): value is ContrastRenderer
{
	if (typeof value !== "object" || value === null) return false;
	const theme: unknown = Reflect.get(value, "theme");
	return (
		typeof Reflect.get(value, "renderCellText") === "function" &&
		typeof theme === "object" &&
		theme !== null &&
		typeof Reflect.get(theme, "background") === "string"
	);
}

const CONTRAST_MORE = "(prefers-contrast: more)";

/**
 * Applies upstream's contrast floor to a ghostty-web renderer, following
 * `prefers-contrast: more` live and calling `redraw` when it flips. Returns
 * the media-listener cleanup; a renderer without the expected text pass (a
 * ghostty-web upgrade that renamed it) is left as-is.
 */
export function installContrastFloor(
	renderer: unknown,
	redraw: () => void,
	namedSelectionForeground: () => boolean = () => false,
): () => void
{
	if (!isContrastRenderer(renderer)) return () => undefined;
	const media = window.matchMedia(CONTRAST_MORE);
	installMinimumContrast(renderer, () => minimumContrastRatio(media.matches), namedSelectionForeground);
	media.addEventListener("change", redraw);
	return () =>
	{
		media.removeEventListener("change", redraw);
	};
}

/**
 * {@link installContrastFloor} on an opened terminal, redrawing every row on
 * a change by reassigning the theme, as upstream does. Selected text keeps
 * its colours unless the current theme names a selection foreground.
 */
export function installTerminalContrast(terminal: Terminal): () => void
{
	return installContrastFloor(
		terminal.renderer,
		() =>
		{
			terminal.options.theme =
			{
				...terminal.options.theme,
			};
		},
		() => terminal.options.theme.selectionForeground !== undefined,
	);
}
