import {excerptHeading} from "./excerpt-heading";
import {cleanPromptParts, type PromptPiece} from "./prompt-parts";
import {findSecrets} from "./secret-mask";
import {pastedContents, stripHarnessTags} from "./session-utils";

/** Upstream `Ga`'s gap above the pinned prompt copy, and the height of the fade below it. */
export const PINNED_PROMPT_PAD = 20;

/** Upstream `de`: the prompt's lines the copy leaves room for, padding included. */
const ROOM_LINES = 4.142857142857142;
/** Upstream `de`: the copy may cover at most this share of the usable height. */
const MAX_COVERED_SHARE = 0.4;

/** Upstream `Da`: the copy holds at most this many characters. */
const MAX_COPY_CHARS = 1200;
/** Upstream `Da`: a prompt without words of its own shows at most this many quotes. */
const MAX_QUOTES = 3;
const LEADING_FENCES = /^(?:```[^\n]*\n[\s\S]*?\n```[^\S\n]*(?:\n\s*|$))+/;

function withoutLeadingFences(text: string): string
{
	return text.trim().replace(LEADING_FENCES, "");
}

function withoutBlankLines(text: string): string
{
	return text.replaceAll(/\n\s*\n/g, "\n");
}

/**
 * Upstream c0b85942d `Da`: a prompt as its pinned copy shows it, from its first prose on and without blank lines, or
 * null when it has no words. A prompt that is all code shows the code.
 */
export function pinnedPromptText(text: string): string | null
{
	const prose = withoutLeadingFences(text) || text.trim();
	return prose === "" ? null : withoutBlankLines(prose).slice(0, MAX_COPY_CHARS);
}

/**
 * Upstream c0b85942d `Da` + `Br`: the same for a prompt whose words have quotes among them. A quote counts as prose, is
 * drawn whole, and leaves the character cap alone.
 */
function pinnedPieces(pieces: readonly PromptPiece[]): PromptPiece[]
{
	const opening = pieces.findIndex(({kind, text}) => kind === "quote" || withoutLeadingFences(text) !== "");
	const shown: PromptPiece[] = [];
	let charsLeft = MAX_COPY_CHARS;
	for (const [index, piece] of pieces.entries())
	{
		if (index < opening) continue;
		if (charsLeft <= 0) break;
		if (piece.kind === "quote")
		{
			shown.push(piece);
			continue;
		}
		const words = index === opening ? withoutLeadingFences(piece.text) : piece.text;
		const text = withoutBlankLines(words).slice(0, charsLeft);
		charsLeft -= text.length;
		shown.push(
			{
				kind: "text",
				text,
			},
		);
	}
	return shown;
}

/** What the pinned copy shows for a prompt. */
export type PinnedPromptContent =
	/**
	 * The prompt's words with a multi-reply prompt's later quotes among them, and the pastes it opened with, which follow
	 * in the secondary ink.
	 */
	|
	  {
			kind: "prose";
			pieces: readonly PromptPiece[];
			pastes: string | null;
	  }
	/** What a prompt without words of its own carried: the reply it answers, its excerpts and its diff comments. */
	|
	  {
			kind: "quotes";
			lines: readonly string[];
	  }
	/** What the person did on a card, in place of the message its button sent. */
	|
	  {
			kind: "answer";
			text: string;
	  }
	/** The image sources of a prompt with nothing but attachments. */
	|
	  {
			kind: "attachments";
			images: readonly string[];
	  };

/**
 * Upstream c953d5854 `j` + c1916c2b8 `u`: the messages a card's button sends, and what the copy says instead. Upstream
 * also knows a few with a name, number or port inside, which are not listed here.
 */
const CARD_ANSWERS: ReadonlyMap<string, string> = new Map([
	["[On the connector card, the user chose: Don't use a connector]", "Answered Claude\u2019s question"],
	["[The user signed in from the card] Retry the step that needed it.", "Signed in"],
	["[The user connected the connector from the card] Use it for this task.", "Connected"],
	[
		"A check-in that you had scheduled in this session didn't run, because the app was closed. Do it now. If it was part of a loop, schedule the next one as before.",
		"Asked Claude to run a missed check-in",
	],
	[
		'Move this session back to the main checkout: call ExitWorktree with action "keep" (leave the worktree and its branch on disk).',
		"Asked Claude to move the session back",
	],
]);

type PromptParts = ReturnType<typeof cleanPromptParts>;

/** The prompt's text without the excerpts and diff comments sent with it, which upstream's `un` filters out. */
function promptWords({piecesWithFileTokens}: PromptParts): string
{
	return piecesWithFileTokens.map(({text}) => text).join("\n");
}

/** Upstream c23c27819 `Ma`: caps a quote without splitting a surrogate pair. */
function capQuote(text: string): string
{
	if (text.length <= MAX_COPY_CHARS) return text;
	const last = text.charCodeAt(MAX_COPY_CHARS - 1);
	const end = last >= 0xd800 && last <= 0xdbff ? MAX_COPY_CHARS - 1 : MAX_COPY_CHARS;
	return `${text.slice(0, end)}…`;
}

/**
 * Upstream c0b85942d `Da`'s fallback over c48e10e72 `y`: the reply quote, then the excerpts, then the comments.
 * An excerpt the app wrote itself shows only its heading or label.
 */
function promptQuotes({replyQuote, snippets, annotations}: PromptParts): string[]
{
	return [
		replyQuote ?? "",
		...snippets.map(({text}) => excerptHeading(text) ?? text),
		...annotations.map(({body, code, filePath}) => body.trim() || code.trim() || filePath),
	]
		.filter((text) => text.trim() !== "")
		.slice(0, MAX_QUOTES)
		.map(capQuote);
}

function leavesFenceOpen(text: string): boolean
{
	return text.split("```").length % 2 === 0;
}

/**
 * Upstream c0b85942d `Ha`: the words typed around a prompt's pastes, apart from the pastes, or null when the prompt
 * reads best in its own order: nothing typed follows a paste, or a paste is part of a sentence, quote or code block.
 */
function splitPastes(text: string):
{
	typed: string;
	pastes: string;
} | null
{
	const wrappers = pastedContents(text);
	if (wrappers.length === 0) return null;
	const {replyQuote, snippets, annotations, pieces} = cleanPromptParts(text);
	const hasQuotes =
		replyQuote !== null ||
		snippets.length > 0 ||
		annotations.length > 0 ||
		pieces.some(({kind}) => kind === "quote");
	const pastes: string[] = [];
	let typed = "";
	let end = 0;
	let typedBetween = false;
	for (const wrapper of wrappers)
	{
		const before = text.slice(end, wrapper.start).trim();
		const lead = typed + before;
		const belongsToLead =
			lead !== "" &&
			(hasQuotes || leavesFenceOpen(lead) || /[`~"']$/.test(before) || leavesFenceOpen(wrapper.paste));
		if (belongsToLead) continue;
		typedBetween ||= pastes.length > 0 && before !== "";
		if (before !== "") typed += `${before}\n`;
		pastes.push(wrapper.paste);
		end = wrapper.end;
	}
	const after = text.slice(end).trimStart();
	if (pastes.length === 0 || (after === "" && !typedBetween)) return null;
	const split =
	{
		typed: typed + after,
		pastes: pastes.join("\n"),
	};
	const typedProse = promptWords(cleanPromptParts(split.typed))
		.replaceAll(/```[^\n]*\n[\s\S]*?\n```/g, "")
		.trim();
	return typedProse === "" || leavesFenceOpen(split.pastes) || findSecrets(text).length > 0 ? null : split;
}

/** What the pinned copy shows for a prompt's text as the CLI wrote it, or null when it has no words or quotes. */
export function pinnedPromptContent(raw: string): PinnedPromptContent | null
{
	const answer = CARD_ANSWERS.get(raw.trim());
	if (answer !== undefined)
		return {
			kind: "answer",
			text: answer,
		};
	const split = splitPastes(stripHarnessTags(raw).trim());
	const parts = cleanPromptParts(split?.typed ?? raw);
	const pieces = pinnedPieces(parts.piecesWithFileTokens);
	if (pieces.length > 0)
		return {
			kind: "prose",
			pieces,
			pastes: split === null ? null : pinnedPromptText(split.pastes),
		};
	const lines = promptQuotes(parts);
	return lines.length === 0
		? null
		:
			{
				kind: "quotes",
				lines,
			};
}

/**
 * Upstream caf306320 `de`: the height reserved below the top gap for the pinned
 * prompt, or 0 on touch and in panes too short to spare it.
 */
export function pinnedPromptRoom({
	lineHeight,
	usableHeight,
	coarse,
}: {
	lineHeight: number;
	usableHeight: number;
	coarse: boolean;
}): number
{
	if (coarse) return 0;
	const room = Math.ceil(ROOM_LINES * lineHeight + PINNED_PROMPT_PAD);
	return PINNED_PROMPT_PAD + room <= usableHeight * MAX_COVERED_SHARE ? room : 0;
}

/**
 * Upstream c0b85942d `Ga`: the entry index of the prompt that opened the turn being
 * read, and of the prompt that follows it. `prompts` is ascending; the anchor is the
 * first entry reaching below the pinned line, and counts as passed only when its own
 * bubble is partly above that line.
 */
export function pinnedTurnPrompt({
	prompts,
	anchorIndex,
	anchorBubblePartlyAbove,
	opensTurn,
}: {
	prompts: readonly number[];
	anchorIndex: number;
	anchorBubblePartlyAbove: boolean;
	opensTurn: (index: number) => boolean;
}):
{
	pinned?: number;
	next?: number;
}
{
	const isPassed = (index: number) => index < anchorIndex || (anchorBubblePartlyAbove && index === anchorIndex);
	const pinned = prompts.findLast((index) => isPassed(index) && opensTurn(index));
	const next = prompts.find((index) => !isPassed(index));
	return {
		...(pinned !== undefined &&
		{
			pinned,
		}),
		...(next !== undefined &&
		{
			next,
		}),
	};
}

/**
 * Upstream c0b85942d `Ha`: how far the next prompt pushes the pinned copy up, and
 * whether the copy shows. It waits until the real bubble has slid under it, so the
 * hand-off is seamless.
 */
export function pinnedCopyVisible({
	top,
	height,
	nextTop,
	bubbleEnd,
	isFree,
}: {
	top: number;
	height: number;
	nextTop: number;
	bubbleEnd: number;
	isFree: boolean;
}):
{
	visible: boolean;
	shift: number;
}
{
	const bottom = top + height;
	const shift = Math.min(0, nextTop - bottom);
	const visible = isFree && shift > 1 - height + PINNED_PROMPT_PAD && bubbleEnd <= bottom - PINNED_PROMPT_PAD + 1;
	return {
		visible,
		shift,
	};
}
