import {useNavigate} from "@tanstack/react-router";
import {type RefObject, useRef, useState} from "react";

import {useNow} from "../hooks/use-now";
import {attachContext, useHasComposer} from "../lib/context-attach";
import {excerptName} from "../lib/excerpt-name";
import {branchSideChatEntry, type SideChatEntry} from "../lib/side-chat-store";
import type {WorkingMarkerState} from "../lib/working-marker";
import {MARKER_LABEL_ROW_CLASS, MARKER_ROOT_CLASS, MarkerWarningIcon} from "./api-error-card";
import {ErrorCardShell} from "./error-card-shell";
import {ErrorDetails} from "./error-details";
import {MarkdownArticle} from "./markdown-article";
import {SideChatAnswerActions} from "./message-actions";
import {UserPromptText} from "./slash-command-chip";
import {useToast} from "./toast-context";
import {TruncatedContent} from "./truncated-content";
import {TurnHeading} from "./turn-heading";
import {USER_MESSAGE_CLASS} from "./user-bubble";
import {UserBubbleBox} from "./user-bubble-box";
import {WorkingMarker} from "./working-marker";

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

const FAILED_HEADLINE = "Couldn’t get an answer";

/** Upstream's failed turn (`Pp`): a card with its details open while it is the last turn, then a settled row. */
function FailedAnswer({error, last}: {error: string; last: boolean})
{
	const details =
	{
		body: error,
		raw: error,
	};
	if (last)
		return (
			<ErrorCardShell headline={FAILED_HEADLINE} icon="warning">
				<ErrorDetails details={details} inCard defaultOpen />
			</ErrorCardShell>
		);
	return (
		<div data-side-chat-error-marker="" className={MARKER_ROOT_CLASS}>
			<div className={MARKER_LABEL_ROW_CLASS}>
				<MarkerWarningIcon />
				<span className="min-w-0 text-body text-secondary break-words">{FAILED_HEADLINE}</span>
			</div>
			<ErrorDetails details={details} inCard={false} />
		</div>
	);
}

/** Upstream's request error (`Ip`), above the composer: a long or multi-line message moves into the details. */
export function SideChatRequestError({error, onDismiss}: {error: string; onDismiss: () => void})
{
	const inDetails = error.length > 250 || error.includes("\n");
	return (
		<ErrorCardShell
			headline={inDetails ? FAILED_HEADLINE : error}
			icon="warning"
			announce="alert"
			onDismiss={onDismiss}
		>
			{inDetails && (
				<ErrorDetails
					details={
					{
						body: error,
						raw: error,
					}}
					inCard
					scrolls
				/>
			)}
		</ErrorCardShell>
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
								<MarkdownArticle markdown={entry.answer} typographer shortcodes reply />
							</div>
						</div>
						{entry.status === "done" && (
							<AnswerActions sessionId={sessionId} entry={entry} last={last} proseRef={proseRef} />
						)}
					</div>
				</div>
			)}
			{entry.status === "error" && entry.error !== undefined && <FailedAnswer error={entry.error} last={last} />}
		</>
	);
}

function workingLineState(entry: SideChatEntry, now: number): WorkingMarkerState
{
	if (entry.status !== "pending")
		return {
			status: "idle",
		};
	if (entry.stopping === true)
		return {
			status: "stopping",
		};
	return {
		status: "working",
		label: "Working…",
		thinking: false,
		// Upstream's side chat line never says "Waiting for Claude…": it shows only the mark and the clock.
		replied: true,
		turnStartedAt: entry.startedAt,
		elapsedSeconds: Math.max(0, Math.floor((now - entry.startedAt) / 1000)),
	};
}

function workingLineStatus(entry: SideChatEntry): string
{
	if (entry.status === "pending") return entry.stopping === true ? "Stopping…" : (entry.activity ?? "Thinking…");
	if (entry.interrupted === true) return "Side chat: Claude’s response was interrupted.";
	return entry.status === "done" ? "Side chat: Claude finished the response" : "";
}

/**
 * Upstream's side chat working line, the last child of the message column: the shared code working line for the eye,
 * and its words only for a screen reader. How a turn ended is announced only when it was seen pending here.
 */
export function SideChatWorkingLine({entry}: {entry: SideChatEntry})
{
	const pending = entry.status === "pending";
	const now = useNow(pending);
	const [watchedId, setWatchedId] = useState<number | null>(null);
	if (pending && watchedId !== entry.id) setWatchedId(entry.id);
	return (
		<div>
			<span role="status" className="sr-only">
				{pending || watchedId === entry.id ? workingLineStatus(entry) : ""}
			</span>
			<div aria-hidden="true">
				<WorkingMarker bare state={workingLineState(entry, now)} />
			</div>
		</div>
	);
}
