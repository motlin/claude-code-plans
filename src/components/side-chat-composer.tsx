import {type ComponentProps, type RefObject, Suspense, useLayoutEffect, useState} from "react";

import type {SideChatHistory} from "../hooks/use-side-chat-history";
import {useTapGuard} from "../hooks/use-tap-guard";
import {isRemoveKey} from "../lib/remove-key";
import {excerptRowName} from "../lib/reply-tile-name";
import {isButtonish} from "../lib/shortcuts/match";
import
{
	clearQueue,
	clearSideChat,
	dismissSideChatError,
	flushSideChatQueue,
	removeQueued,
	removeSideChatExcerpt,
	sendSideChat,
	setSideChatDraft,
	stopEntry,
	useSideChat,
} from "../lib/side-chat-store";
import {viewOf} from "../lib/view-of";
import {QuoteRow} from "./composer-quote-row";
import {COMPOSER_CARD_CLASS, PROMPT_TEXT_CLASS} from "./composer-tokens";
import {LazyTextPreviewDialog} from "./lazy-text-preview-dialog";
import {QueuedMessageBar} from "./queued-message-bar";
import {ScrollToBottomButton} from "./scroll-to-bottom-button";
import {SendCrossfade} from "./send-crossfade";
import {SideChatRequestError} from "./side-chat-turn";
import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";
import {Tooltip} from "./ui/tooltip";

/** Upstream `$M`'s reset commands: typed as the question, they clear the thread instead of asking. */
const RESET_COMMAND = /^\/(?:clear|reset|new)(?:\s|$)/i;

/** The composer's 28px control, as its Send and Stop are. */
const CONTROL_CLASS = "[--cds-h-control:var(--cds-h-control--sm)]";

/** Whether the text runs past one line; the box's 8px of padding never adds up to a second one. */
function wraps(input: HTMLTextAreaElement): boolean
{
	return input.scrollHeight >= 2 * parseFloat(viewOf(input).getComputedStyle(input).lineHeight);
}

/**
 * The side chat's input as upstream's composer card: the waiting excerpts as quote rows, the prompt, and Send or Stop
 * at its bottom right, under the questions queued while Claude answers. It isn't the main `Composer`, which registers itself as the session's one composer.
 */
export function SideChatComposer({
	sessionId,
	docked,
	inputRef,
	history,
	awayFromEnd,
	onScrollToBottom,
}: {
	sessionId: string;
	docked: boolean;
	/** The prompt, which the panel's own keys and focus act on. */
	inputRef: RefObject<HTMLTextAreaElement | null>;
	/** The prompt's ↑ and ↓ recall, whose Escape the panel handles. */
	history: SideChatHistory;
	/** The thread is scrolled up, so the Scroll to bottom button shows. */
	awayFromEnd: boolean;
	onScrollToBottom: ComponentProps<typeof ScrollToBottomButton>["onClick"];
})
{
	const {entries, excerpts, queue, draft, error} = useSideChat(sessionId);
	const pendingEntry = entries.find((entry) => entry.status === "pending");
	const canSend = draft.trim() !== "";
	const sendVariant = canSend ? "brand" : "ghost";
	// Stop takes a clicked Send's place at once, and stays when stopping sends the queue, so a double-click's second
	// click lands on it.
	const stopGuard = useTapGuard();

	// Once the buttons sit under the text they stay there until the box is empty, so typing never flips them back.
	const [stacked, setStacked] = useState(false);
	const hasExcerpts = excerpts.length > 0;
	useLayoutEffect(() =>
	{
		const input = inputRef.current;
		if (draft === "") setStacked(false);
		else if (hasExcerpts || (input !== null && wraps(input))) setStacked(true);
	}, [draft, hasExcerpts, inputRef]);

	const [preview, setPreview] = useState<
	{
		excerptId: number;
		opener: HTMLElement;
	} | null>(null);
	const previewed = excerpts.find((excerpt) => excerpt.id === preview?.excerptId);

	function send()
	{
		const question = draft.trim();
		history.end();
		if (RESET_COMMAND.test(question))
		{
			setSideChatDraft(sessionId, "");
			clearSideChat(sessionId);
			return;
		}
		if (question === "") return;
		setSideChatDraft(sessionId, "");
		sendSideChat(sessionId, question);
		// Stop takes the pressed Send's place; focus stays in the side chat.
		inputRef.current?.focus();
	}

	return (
		<div
			className={
				docked ? "relative shrink-0 px-md pb-10 flex flex-col gap-2" : "relative flex flex-col gap-2 p-2"
			}
		>
			{entries.length > 0 && <ScrollToBottomButton visible={awayFromEnd} onClick={onScrollToBottom} />}
			{error !== null && (
				<SideChatRequestError
					error={error}
					onDismiss={() =>
					{
						dismissSideChatError(sessionId);
						// The pressed button goes with the card; focus stays in the side chat.
						inputRef.current?.focus();
					}}
				/>
			)}
			<p aria-live="polite" aria-atomic="true" data-testid="side-chat-queued-status" className="sr-only">
				{queue.length > 0 ? `${queue.length} ${queue.length === 1 ? "message" : "messages"} queued` : ""}
			</p>
			<QueuedMessageBar
				sessionId={`side-chat:${sessionId}`}
				items={queue}
				onEdit={({id}) =>
				{
					history.editQueuedQuestion(id);
				}}
				// A queue is left with nothing pending only after a failure.
				{...(pendingEntry === undefined
					?
						{
							onSendNow: async () =>
							{
								flushSideChatQueue(sessionId);
								inputRef.current?.focus();
								return Promise.resolve();
							},
						}
					: {})}
				sendNowStartsTurn
				onRemove={(id) =>
				{
					removeQueued(sessionId, id);
					inputRef.current?.focus();
				}}
				onClearAll={() =>
				{
					clearQueue(sessionId);
					inputRef.current?.focus();
				}}
			/>
			<div data-cds="ChatComposer">
				{/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a pointer shortcut that focuses the textarea, which is keyboard-reachable itself */}
				<div
					data-composer-card
					className={COMPOSER_CARD_CLASS}
					onClick={(event) =>
					{
						const target = event.target instanceof viewOf(event.target).Element ? event.target : null;
						// A tooltip's click bubbles here through the React tree; only clicks on the card itself focus.
						if (target === null || !event.currentTarget.contains(target)) return;
						if (!isButtonish(target.closest("button, [role=button]"))) inputRef.current?.focus();
					}}
				>
					{hasExcerpts && (
						<div data-cds="ChatComposerQuotes" className="flex min-w-0 flex-col gap-xs">
							{excerpts.map((excerpt) =>
							{
								const remove = () =>
								{
									removeSideChatExcerpt(sessionId, excerpt.id);
									// The pressed button or link goes with the row; focus stays in the side chat.
									inputRef.current?.focus();
								};
								return (
									<QuoteRow
										key={excerpt.id}
										name={excerptRowName(excerpt.text)}
										text={excerpt.text}
										restored={false}
										style={{}}
										onOpen={(opener) =>
										{
											setPreview(
												{
													excerptId: excerpt.id,
													opener,
												},
											);
										}}
										onLinkKeyDown={(event) =>
										{
											if (!isRemoveKey(event)) return;
											event.preventDefault();
											remove();
										}}
										removeProps={
										{
											onMouseDown: (event) =>
											{
												event.preventDefault();
											},
											onClick: remove,
										}}
									/>
								);
							})}
						</div>
					)}
					<div className={`relative ${stacked || hasExcerpts ? "pb-9" : "pr-9"}`}>
						<textarea
							ref={inputRef}
							aria-label="Side chat prompt"
							value={draft}
							rows={1}
							placeholder={entries.length > 0 ? "Follow up…" : "Ask a quick question…"}
							onChange={(event) =>
							{
								history.end();
								setSideChatDraft(sessionId, event.target.value);
							}}
							onKeyDown={(event) =>
							{
								if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing)
								{
									event.preventDefault();
									send();
								}
								else if (history.handleArrow(event))
								{
									event.preventDefault();
									event.stopPropagation();
								}
							}}
							className={`block max-h-[183px] min-h-7 w-full resize-none overflow-y-auto bg-transparent py-1 pl-[6px] text-primary ${PROMPT_TEXT_CLASS} [field-sizing:content] placeholder:text-placeholder focus:outline-none`}
						/>
						<div className="absolute right-0 bottom-0 flex">
							<SendCrossfade
								face={pendingEntry !== undefined && !canSend ? "stop" : "send"}
								stop={
									<Tooltip content="Stop">
										<CdsButton
											variant="ghost"
											iconOnly
											icon={<Icon name="StopFilled" size="auto" />}
											aria-label="Stop"
											onClick={() =>
											{
												if (pendingEntry !== undefined && !stopGuard.blocks())
												{
													stopGuard.arm();
													void stopEntry(sessionId, pendingEntry.id);
												}
												// Send takes the pressed Stop's place; focus stays in the side chat.
												inputRef.current?.focus();
											}}
											className={CONTROL_CLASS}
										/>
									</Tooltip>
								}
								send={
									<Tooltip content="Send" shortcut="enter">
										{/* Upstream's flex trigger, which still gets the pointer over the disabled button. */}
										<div className="flex">
											<CdsButton
												variant={sendVariant}
												data-cds-variant={sendVariant}
												iconOnly
												icon={<Icon name="ArrowUp" size="auto" />}
												aria-label="Send"
												disabled={!canSend}
												onClick={() =>
												{
													stopGuard.arm();
													send();
												}}
												className={CONTROL_CLASS}
											/>
										</div>
									</Tooltip>
								}
							/>
						</div>
					</div>
				</div>
			</div>
			{preview !== null && previewed !== undefined && (
				<Suspense fallback={null}>
					<LazyTextPreviewDialog
						key={preview.excerptId}
						open
						title="Excerpt"
						text={previewed.text}
						variant="excerpt"
						onClose={() =>
						{
							setPreview(null);
						}}
						finalFocus={() => (preview.opener.isConnected ? preview.opener : true)}
					/>
				</Suspense>
			)}
		</div>
	);
}
