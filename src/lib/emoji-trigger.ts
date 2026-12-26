/** `:shortcode` typing: the composer popup's trigger and placement (upstream's emoji-suggestion `allow`/`M` and `G`), and closed-token conversion. */

import {SHORTCODE_RUN, shortcodeEmoji} from "./emoji-search";

export interface EmojiTrigger
{
	/** Index of the `:`. */
	start: number;
	/** The token typed after the `:`, up to the caret. */
	query: string;
}

/**
 * The open `:` token before `caret`: a `:` at the line start or after whitespace, followed by no whitespace or `:`.
 * Like upstream's `M`, it only counts while the caret sits at the end of the line or before whitespace.
 */
export function emojiTrigger(text: string, caret: number): EmojiTrigger | null
{
	const after = text.charAt(caret);
	if (after !== "" && after.trim() !== "") return null;
	const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
	const match = /(?:^|\s):([^\s:]*)$/.exec(text.slice(lineStart, caret));
	if (match === null) return null;
	const query = match[1] ?? "";
	return {
		start: caret - query.length - 1,
		query,
	};
}

/** An open token of two or more characters; before its `:` may come whole `:name:` tokens, but no word or colon. */
const OPEN_SHORTCODE = /(?<![\w:])(?::[\w+-]+:(?!\w))*:([\w+-]{2,})$/;

/** Upstream `pc` as the name fields call it: the open `:query` that ends at `caret`, at the end of a word. */
export function openShortcode(text: string, caret: number): EmojiTrigger | null
{
	if (/\S/.test(text.charAt(caret))) return null;
	const query = OPEN_SHORTCODE.exec(text.slice(0, caret))?.[1];
	return query === undefined
		? null
		:
			{
				start: caret - query.length - 1,
				query,
			};
}

export interface ShortcodeConversion
{
	value: string;
	/** Just after the inserted emoji. */
	caret: number;
}

/** Upstream `fc`: replace the known `:name:` token that ends at `caret` with its emoji. */
export function shortcodeBeforeCaret(text: string, caret: number): ShortcodeConversion | null
{
	if (/\w/.test(text.charAt(caret))) return null;
	const run = Array.from(text.slice(0, caret).matchAll(SHORTCODE_RUN)).at(-1);
	if (run === undefined || run.index + run[0].length !== caret) return null;
	const name = run[0].slice(run[0].lastIndexOf(":", run[0].length - 2) + 1, -1);
	const emoji = shortcodeEmoji(name, true);
	if (emoji === undefined) return null;
	const start = caret - name.length - 2;
	return {
		value: text.slice(0, start) + emoji + text.slice(caret),
		caret: start + emoji.length,
	};
}

/** Upstream `I`/`L`: the popup's width and maximum height. */
export const EMOJI_MENU_WIDTH = 280;
const EMOJI_MENU_MAX_HEIGHT = 280;
/** Upstream `R`: the collision padding. */
const EMOJI_MENU_PADDING = 16;
/** Upstream `z`: the vertical offset from the caret's top. */
const EMOJI_MENU_OFFSET = 24;

/** What the popup points at, in viewport coordinates. */
export interface EmojiMenuAnchor
{
	top: number;
	left: number;
	right: number;
}

export interface EmojiMenuPosition
{
	top: number;
	left: number;
	maxHeight: number;
	transform: string;
}

/**
 * Upstream `G`: viewport coordinates for the fixed popup. It opens above the `:` token when there is at least as much
 * room above as below, otherwise below, 24px off the token's top; its height is capped at that room, and it shifts
 * left to stay 16px inside the viewport (right-aligned to the token in RTL).
 */
export function emojiMenuPosition({
	caret,
	viewport,
	rtl,
}: {
	caret: EmojiMenuAnchor;
	viewport:
	{
		width: number;
		height: number;
	};
	rtl: boolean;
}): EmojiMenuPosition
{
	const overflow = caret.left + EMOJI_MENU_WIDTH + EMOJI_MENU_PADDING - viewport.width;
	const left = rtl
		? Math.max(EMOJI_MENU_PADDING, caret.right - EMOJI_MENU_WIDTH)
		: overflow <= 0
			? caret.left
			: Math.max(EMOJI_MENU_PADDING, caret.left - overflow);
	const above = caret.top - EMOJI_MENU_OFFSET - EMOJI_MENU_PADDING;
	const below = viewport.height - caret.top - EMOJI_MENU_OFFSET - EMOJI_MENU_PADDING;
	const opensAbove = above >= below;
	return {
		top: opensAbove ? caret.top - EMOJI_MENU_OFFSET : caret.top + EMOJI_MENU_OFFSET,
		left,
		maxHeight: Math.min(EMOJI_MENU_MAX_HEIGHT, opensAbove ? above : below),
		transform: opensAbove ? "translateY(-100%)" : "",
	};
}
