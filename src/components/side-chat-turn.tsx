import {useNavigate} from "@tanstack/react-router";
import {type RefObject, useRef} from "react";

import {attachContext, useHasComposer} from "../lib/context-attach";
import {excerptName} from "../lib/excerpt-name";
import {branchSideChatEntry, type SideChatEntry} from "../lib/side-chat-store";
import {MarkdownArticle} from "./markdown-article";
import {SideChatAnswerActions} from "./message-actions";
import {UserPromptText} from "./slash-command-chip";
import {useToast} from "./toast-context";
import {TruncatedContent} from "./truncated-content";
import {TurnHeading} from "./turn-heading";
import {USER_MESSAGE_CLASS} from "./user-bubble";
import {UserBubbleBox} from "./user-bubble-box";

function pendingLabel(entry: SideChatEntry): string
{
	if (entry.stopping === true) return "Stopping…";
	return entry.activity ?? "Thinking…";
}

/** Upstream's MessageAttachments.Quote block variant: an excerpt sent with the question, quoted inside its bubble. */
function QuestionExcerpt({text}: {text: string})
{
	return (
		<div
			data-cds="MessageAttachmentsQuote"
			data-variant="block"
			data-find-omitted=""
			tabIndex={-1}
			dir="auto"
			className="relative min-w-0 font-normal text-secondary outline-none focus-visible:shadow-focus border-s-2 border-strong ps-sm text-prose"
		>
			<span dir="auto" className="sr-only select-none">
				Excerpt, {excerptName(text)}
			</span>
			<blockquote className="cds-attachment-passage whitespace-pre-wrap [overflow-wrap:anywhere]">
				{text}
			</blockquote>
		</div>
	);
}

/** Upstream's user turn: the excerpts lead the question inside the one bubble, and fold with it. */
function SideChatQuestion({entry}: {entry: SideChatEntry})
{
	const excerpts = entry.excerpts ?? [];
	return (
		<>
			<TurnHeading speaker="user" text={entry.question} />
			<div data-cds="UserMessage" className={USER_MESSAGE_CLASS}>
				<UserBubbleBox>
					<TruncatedContent
						quotes={
							excerpts.length === 0
								? null
								: excerpts.map((text, index) => (
										// oxlint-disable-next-line react/no-array-index-key -- excerpts have no identity beyond their order in the question
										<QuestionExcerpt key={index} text={text} />
									))
						}
					>
						<UserPromptText text={entry.question} leading derived={false} nonInteractive />
					</TruncatedContent>
				</UserBubbleBox>
			</div>
		</>
	);
}

/** A settled answer's toolbar, bound to the side chat store and the session's composer. */
function AnswerActions({
	sessionId,
	entry,
	last,
	proseRef,
}: {
	sessionId: string;
	entry: SideChatEntry;
	last: boolean;
	proseRef: RefObject<HTMLDivElement | null>;
})
{
	const navigate = useNavigate();
	const toast = useToast();
	const composerMounted = useHasComposer(sessionId);

	async function branch()
	{
		try
		{
			const forkedId = await branchSideChatEntry(sessionId, entry.id);
			if (forkedId === null)
			{
				toast(
					{
						kind: "error",
						message: "Couldn’t branch to a new chat.",
					},
				);
				return;
			}
			void navigate(
				{
					to: "/session/$id",
					params:
					{
						id: forkedId,
					},
				},
			);
		}
		catch (err)
		{
			toast(
				{
					kind: "error",
					message: "Couldn’t branch to a new chat.",
					description: err instanceof Error ? err.message : String(err),
				},
			);
		}
	}

	function addToPrompt()
	{
		const attached = attachContext(
			sessionId,
			{
				kind: "excerpt",
				text: entry.answer,
			},
		);
		if (!attached) return;
		toast(
			{
				kind: "success",
				message: "Attached as context.",
			},
		);
	}

	return (
		<SideChatAnswerActions
			text={entry.answer}
			// The article's own wrapper carries only a CSS-module class, which means nothing pasted elsewhere.
			getHtml={() => proseRef.current?.querySelector("article")?.innerHTML.trim()}
			alwaysVisible={last}
			branching={entry.branching === true}
			onAddToPrompt={composerMounted ? addToPrompt : undefined}
			onBranch={() => void branch()}
		/>
	);
}

/** One question and its answer, as upstream's user and assistant turns of the side chat's message column. */
export function SideChatTurn({
	sessionId,
	entry,
	last,
}: {
	sessionId: string;
	entry: SideChatEntry;
	/** The thread's last turn, whose answer toolbar always shows. */
	last: boolean;
})
{
	const proseRef = useRef<HTMLDivElement>(null);
	const entryKey = `${sessionId}:${entry.id}`;
	return (
		<>
			<div
				data-entry-key={`${entryKey}:q`}
				className="epitaxy-user-turn flex w-full flex-col min-w-0 ms-auto items-end gap-sm relative"
			>
				<SideChatQuestion entry={entry} />
			</div>
			{entry.answer !== "" && (
				<div data-entry-key={`${entryKey}:a`} className="select-text">
					<div
						data-cds="AssistantMessage"
						className="group/msg group/message-row relative flex w-full min-w-0 flex-col gap-xs break-words select-text"
					>
						<TurnHeading speaker="assistant" text={entry.answer} />
						<div className="flex min-w-0 flex-col gap-5">
							<div
								ref={proseRef}
								className="[--cds-assistant-message-text-inset:0px] [--cds-assistant-message-text-stop:0px] [overflow-wrap:anywhere]"
							>
								<MarkdownArticle markdown={entry.answer} typographer reply />
							</div>
						</div>
						{entry.status === "done" && (
							<AnswerActions sessionId={sessionId} entry={entry} last={last} proseRef={proseRef} />
						)}
					</div>
				</div>
			)}
			{entry.status === "pending" && (
				<div className="flex items-center gap-2 text-caption text-t6">
					<span
						className="inline-block size-1.5 animate-pulse rounded-full bg-accent-100"
						aria-hidden="true"
					/>
					{pendingLabel(entry)}
				</div>
			)}
			{entry.status === "error" && entry.error !== undefined && (
				<p role="alert" className="text-caption text-danger-000">
					{entry.error}
				</p>
			)}
		</>
	);
}
