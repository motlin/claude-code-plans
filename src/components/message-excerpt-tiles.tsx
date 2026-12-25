import type {AttachSnippet} from "../lib/attach-markers";
import type {DiffAnnotation} from "../lib/diff-annotation-markers";
import {diffCommentWhere} from "../lib/diff-comments";
import {cleanPromptParts} from "../lib/prompt-parts";
import {CARD_CLASS, CARD_FILL_CLASS} from "./attachment-tile-classes";
import {ExcerptQuote, HintBadge} from "./excerpt-quote";
import {MessageReplyQuote} from "./message-reply-quote";
import {UserBubbleBox} from "./user-bubble-box";
import {UserPromptText} from "./slash-command-chip";
import {TruncatedContent} from "./truncated-content";

/**
 * Upstream's sent MessageAttachments.Quote tile root: not activatable (no CardLink, no remove button), yet
 * reachable by script focus, and its text stays selectable.
 */
const SENT_TILE_CLASS =
	"group/tile relative isolate size-[7.5rem] shrink-0 rounded-card outline-none focus-visible:shadow-focus self-end select-text";

/** Upstream's cds Card body at its default `p-lg`, which the xs card size scales. */
const SENT_CARD_BODY_CLASS =
	"cds-card-body flex min-h-0 flex-1 flex-col self-stretch [gap:inherit] [align-items:inherit] [justify-content:inherit] rounded-[inherit] p-lg";

const NO_ANNOTATIONS: readonly DiffAnnotation[] = [];

/**
 * Upstream shared-091 `B8`'s pending strip: it pulses while the row's delivery is pending and no tile is still
 * uploading (local tiles never upload once sent).
 */
const PENDING_PULSE_CLASS =
	"animate-pulse motion-reduce:animate-none motion-reduce:opacity-60 motion-reduce:contrast-more:opacity-80";

const NAME_MAX_CHARS = 60;

/** Upstream `Oi`: an unlabelled excerpt's accessible name, its first non-empty line capped at 60 chars. */
function excerptName(text: string): string
{
	const line = (text.split("\n").find((each) => each.trim() !== "") ?? text).trim();
	return line.length > NAME_MAX_CHARS ? `${line.slice(0, NAME_MAX_CHARS - 1)}…` : line;
}

/** Upstream's MessageAttachments.Quote as a sent tile: an sr-only name over the quote and its badge. */
function QuoteTile({name, text, badge, hint}: {name: string; text: string; badge: string; hint: string | undefined})
{
	return (
		<div tabIndex={-1} data-cds="MessageAttachmentsQuote" data-cds-attachment="" className={SENT_TILE_CLASS}>
			<div data-cds="Card" data-size="xs" className={CARD_CLASS}>
				<span aria-hidden="true" className={CARD_FILL_CLASS} />
				<div data-cds-card-body="" className={SENT_CARD_BODY_CLASS}>
					<span className="sr-only">{name}</span>
					<ExcerptQuote
						text={text}
						label={badge}
						badge={hint === undefined ? undefined : <HintBadge badge={badge} hint={hint} />}
					/>
				</div>
			</div>
		</div>
	);
}

/**
 * Upstream's sent-message cds MessageAttachments row (`$i`): one Excerpt tile per `<!-- attach -->` snippet,
 * then one "Comment on {where}" tile per diff comment, right-aligned above the bubble.
 */
export function MessageQuoteTiles({
	snippets,
	annotations = NO_ANNOTATIONS,
	pending = false,
}: {
	snippets: readonly AttachSnippet[];
	annotations?: readonly DiffAnnotation[];
	/** The row's send is still in flight, so the strip pulses. */
	pending?: boolean;
})
{
	if (snippets.length === 0 && annotations.length === 0) return null;
	return (
		<div
			data-cds="MessageAttachments"
			data-fit="natural"
			data-find-omitted=""
			className={`flex w-full flex-wrap justify-end gap-xs items-end empty:hidden${pending ? ` ${PENDING_PULSE_CLASS}` : ""}`}
		>
			{snippets.map((snippet, index) => (
				<QuoteTile
					// oxlint-disable-next-line react/no-array-index-key -- snippets have no identity beyond their order in the prompt
					key={`snippet-${index}`}
					name={snippet.label ?? excerptName(snippet.text)}
					text={snippet.text}
					badge="Excerpt"
					hint={snippet.label}
				/>
			))}
			{annotations.map((annotation, index) =>
			{
				const where = diffCommentWhere(
					annotation.filePath,
					annotation.startLine,
					annotation.endLine,
					annotation.oldSide,
				);
				return (
					<QuoteTile
						// oxlint-disable-next-line react/no-array-index-key -- comments have no identity beyond their order in the prompt
						key={`comment-${index}`}
						name={`Comment on ${where}`}
						text={annotation.body.trim() || annotation.code.trim() || where}
						badge="Comment"
						hint={where}
					/>
				);
			})}
		</div>
	);
}

/**
 * A not-yet-transcribed prompt as the settled row will draw it, through the same prompt cleanup: the composed
 * `<!-- attach -->` snippets and diff comments as the MessageAttachments strip, then a bubble led by any reply
 * quote, with later reply quotes inline between the text runs (no bubble when nothing remains).
 */
export function PendingPromptBody({prompt, pending}: {prompt: string; pending: boolean})
{
	const {replyQuote, snippets, annotations, piecesWithFileTokens} = cleanPromptParts(prompt);
	return (
		<>
			<MessageQuoteTiles snippets={snippets} annotations={annotations} pending={pending} />
			{(replyQuote !== null || piecesWithFileTokens.length > 0) && (
				<UserBubbleBox>
					{replyQuote !== null && <MessageReplyQuote text={replyQuote} />}
					{piecesWithFileTokens.map((piece, index) =>
						piece.kind === "quote" ? (
							// oxlint-disable-next-line react/no-array-index-key -- pieces have no identity beyond their order in the prompt
							<MessageReplyQuote key={index} text={piece.text} />
						) : (
							// oxlint-disable-next-line react/no-array-index-key -- pieces have no identity beyond their order in the prompt
							<TruncatedContent key={index}>
								<UserPromptText
									text={piece.text}
									leading={index === 0}
									derived={false}
									nonInteractive
								/>
							</TruncatedContent>
						),
					)}
				</UserBubbleBox>
			)}
		</>
	);
}

/** The excerpt-only row, for callers that carry no diff comments. */
export const MessageExcerptTiles = MessageQuoteTiles;
