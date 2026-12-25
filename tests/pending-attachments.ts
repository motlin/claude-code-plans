import {composePrompt} from "../src/lib/context-attach";

/** A prompt the composer folded one excerpt chip into, as the pending rows receive it. */
export const EXCERPT_PROMPT = composePrompt(
	"hi",
	[
		{
			kind: "excerpt",
			text: "const answer = 42;",
		},
	],
	[],
);

export const STRIP_CLASS = "flex w-full flex-wrap justify-end gap-xs items-end empty:hidden";
export const PULSE_CLASS = `${STRIP_CLASS} animate-pulse motion-reduce:animate-none motion-reduce:opacity-60 motion-reduce:contrast-more:opacity-80`;

/** The MessageAttachments strip a pending row draws for {@link EXCERPT_PROMPT}, and where it sits. */
export function excerptStrip(container: Element)
{
	const strips = [...container.querySelectorAll("[data-cds=MessageAttachments]")];
	const bubble = container.querySelector(".user-message-bubble");
	return {
		strips: strips.map((strip) => strip.className),
		tiles: strips.flatMap((strip) =>
			[...strip.querySelectorAll("[data-cds=MessageAttachmentsQuote]")].map((tile) => tile.textContent),
		),
		stripBeforeBubble:
			strips[0] !== undefined &&
			bubble !== null &&
			(strips[0].compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
		bubble: bubble?.textContent,
	};
}

/** A prompt the composer led with one reply chip, as the pending rows receive it. */
export const REPLY_PROMPT = composePrompt(
	"hi",
	[
		{
			kind: "excerpt",
			text: "the quoted line",
			comment: "why?",
		},
	],
	[],
);

/** The bubble a pending row draws for {@link REPLY_PROMPT}: its one fold, its reply quote, then its paragraphs. */
export function replyBubble(container: Element)
{
	const bubble = container.querySelector(".user-message-bubble");
	return {
		folds: bubble?.querySelectorAll(".cds-message-foldable > [data-cds=UserMessageQuotes] + .cds-user-message-body")
			.length,
		replyQuotes: [...(bubble?.querySelectorAll("[data-reply-quote-block]") ?? [])].map(
			(quote) => quote.textContent,
		),
		paragraphs: [...(bubble?.querySelectorAll("p") ?? [])].map((paragraph) => paragraph.textContent),
	};
}
