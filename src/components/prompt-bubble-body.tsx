import type {PromptPiece} from "../lib/prompt-parts";
import {MessageReplyQuote} from "./message-reply-quote";
import {UserPromptText} from "./slash-command-chip";
import {TruncatedContent} from "./truncated-content";

/**
 * What a prompt's bubble holds, sent or still sending: one fold over the reply quote that leads it and its pieces, with
 * later reply quotes in place between the text runs.
 */
export function PromptBubbleBody({
	foldKey,
	replyQuote,
	pieces,
	derived,
	nonInteractive = false,
}: {
	/** What the page remembers the fold under, within its session; a prompt still sending has none. */
	foldKey?: string | undefined;
	replyQuote: string | null;
	pieces: readonly PromptPiece[];
	derived: boolean;
	nonInteractive?: boolean;
})
{
	const nodes = pieces.map((piece, index) =>
		piece.kind === "quote" ? (
			// oxlint-disable-next-line react/no-array-index-key -- pieces have no identity beyond their order in the prompt
			<MessageReplyQuote key={index} text={piece.text} />
		) : (
			<UserPromptText
				// oxlint-disable-next-line react/no-array-index-key -- pieces have no identity beyond their order in the prompt
				key={index}
				text={piece.text}
				leading={index === 0}
				derived={derived}
				nonInteractive={nonInteractive}
			/>
		),
	);
	return (
		<TruncatedContent
			foldKey={foldKey}
			quotes={replyQuote === null ? null : <MessageReplyQuote text={replyQuote} />}
		>
			{nodes.length > 1 ? <div className="flex flex-col gap-1.25">{nodes}</div> : (nodes[0] ?? null)}
		</TruncatedContent>
	);
}
