import {ArrowUp, ExternalLink, PanelRight, Square, Trash2, X} from "lucide-react";
import {type KeyboardEvent, type ReactNode, useContext, useEffect, useMemo, useRef} from "react";

import {useBandEnter} from "../hooks/use-band-enter";
import {useShortcutKeys} from "../hooks/use-shortcut";
import {useSideChatScroll} from "../hooks/use-side-chat-scroll";
import {insertAtCaret} from "../hooks/use-type-to-focus";
import {ICON_GLYPHS} from "../lib/icon-glyphs";
import {isButtonish, isEditableTarget, isInModalLayer} from "../lib/shortcuts/match";
import
{
	askSideChat,
	clearSideChat,
	closeSideChat,
	dismissSideChatError,
	removeSideChatExcerpt,
	renameSideChat,
	type SideChatExcerpt,
	setSideChatDraft,
	setSideChatMode,
	stopEntry,
	useSideChat,
} from "../lib/side-chat-store";
import {viewOf} from "../lib/view-of";
import {CARD_BODY_CLASS, CARD_CLASS, CARD_FILL_CLASS, TILE_CLASS, TILE_REMOVE_CLASS} from "./attachment-tile-classes";
import {ExcerptQuote} from "./excerpt-quote";
import {NoticeBanner} from "./notice-banner";
import {PaneHeaderRow} from "./panes/pane-header-row";
import {PanePagesContext, type PublishedPages, usePublishPages} from "./panes/pane-pages-context";
import type {PaneChrome} from "./panes/pane-registry";
import {ScrollToBottomButton} from "./scroll-to-bottom-button";
import {SIDE_CHAT_LABEL, SideChatDockItems, type SideChatStatus, SideChatTabStrip} from "./side-chat-tab-strip";
import {SideChatRequestError, SideChatTurn, SideChatWorkingLine} from "./side-chat-turn";
import {Shortcut} from "./ui/shortcut";
import {Tooltip} from "./ui/tooltip";

const ICON_BUTTON_CLASS =
	"flex size-6 shrink-0 items-center justify-center rounded-r5 text-t6 transition-colors hover:bg-fill-ghost-hover hover:text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-40";

export type SideChatVariant = "floating" | "docked" | "popout";

/** Upstream `$M`'s reset commands: typed as the question, they clear the thread instead of asking. */
const RESET_COMMAND = /^\/(?:clear|reset|new)(?:\s|$)/i;

const EMPTY_NOTE = "Claude sees this session. Nothing here is added to it.";

/** The docked side chat as upstream's one session page (`chat:side-chat:<id>`) of the side panel's strip. */
function sideChatPages(sessionId: string, name: string | undefined, status: SideChatStatus | null): PublishedPages
{
	const id = `side-chat:${sessionId}`;
	const close = () =>
	{
		closeSideChat(sessionId);
	};
	return {
		tabs: [
			{
				id,
				label: name ?? SIDE_CHAT_LABEL,
				icon: <ICON_GLYPHS.Chats aria-hidden="true" className="size-4 shrink-0" />,
				detail: undefined,
				preview: false,
				...(name === undefined
					? {}
					:
						{
							name,
						}),
				...(status === null
					? {}
					:
						{
							status,
						}),
			},
		],
		activeId: id,
		showPaneTab: false,
		// The page is always the pane's active one, and the only one, so there is nothing to switch or reorder.
		activate: () => undefined,
		reorder: () => undefined,
		close,
		closeMany: (ids) =>
		{
			if (ids.includes(id)) close();
		},
		rename: (_id, newName) =>
		{
			renameSideChat(sessionId, newName);
		},
		renderTabMenuItems: () => <SideChatDockItems sessionId={sessionId} />,
	};
}

/** The side chat's header, context strip, Q/A thread and input, shared by every variant. */
export function SideChatPanel({
	sessionId,
	messageCount,
	variant,
	active,
	canDock,
	chrome,
}: {
	sessionId: string;
	messageCount: number;
	variant: SideChatVariant;
	/** Visible and interactive; the input takes focus when this turns on. */
	active: boolean;
	canDock: boolean;
	chrome?: PaneChrome;
})
{
	const {entries, excerpts, draft, error, name} = useSideChat(sessionId);
	const shortcut = useShortcutKeys("toggle_side_chat");
	const inputRef = useRef<HTMLTextAreaElement>(null);
	// The empty-state note fades in as upstream's epitaxy-band-enter when /clear brings it back.
	const bandSlot = useBandEnter<HTMLDivElement>();
	const pendingEntry = entries.find((entry) => entry.status === "pending");
	const pending = pendingEntry !== undefined;
	const workingStatus = pendingEntry === undefined ? null : pendingEntry.stopping === true ? "Stopping…" : "Working";
	const lastEntry = entries.at(-1);
	const sidePanel = useContext(PanePagesContext);
	const shown = active && sidePanel?.shown !== false;
	const pages = useMemo(() => sideChatPages(sessionId, name, workingStatus), [sessionId, name, workingStatus]);
	usePublishPages("side-chat", pages);

	// A new input holding a kept draft starts with its caret at the front; typing goes on from the end.
	useEffect(() =>
	{
		const input = inputRef.current;
		if (input !== null) input.setSelectionRange(input.value.length, input.value.length);
	}, []);

	// Opening, and each excerpt the transcript selection bar sends, lands focus in the input.
	useEffect(() =>
	{
		if (shown) inputRef.current?.focus();
	}, [shown, excerpts.length]);

	const {scrollerRef, awayFromEnd, scrollToBottom} = useSideChatScroll(
		{
			sessionId,
			entries,
			shown,
		},
	);

	function send()
	{
		const question = draft.trim();
		if (RESET_COMMAND.test(question))
		{
			setSideChatDraft(sessionId, "");
			clearSideChat(sessionId);
			return;
		}
		if (question === "" || pending) return;
		setSideChatDraft(sessionId, "");
		void askSideChat(sessionId, question);
	}

	/**
	 * Upstream `$M`'s key capture: Escape stops a reply that is still working and
	 * otherwise closes the side chat; a printable key pressed on a non-editable
	 * spot in the pane types into the input.
	 */
	function onKeyDownCapture(event: KeyboardEvent<HTMLDivElement>)
	{
		const target = event.target instanceof viewOf(event.target).Element ? event.target : null;
		if (event.nativeEvent.isComposing || isInModalLayer(target)) return;
		if (event.key === "Escape")
		{
			event.preventDefault();
			event.stopPropagation();
			if (pendingEntry !== undefined && pendingEntry.stopping !== true)
				void stopEntry(sessionId, pendingEntry.id);
			else closeSideChat(sessionId);
			return;
		}
		const input = inputRef.current;
		if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
		if (input === null || isEditableTarget(target)) return;
		if (event.key === " " && isButtonish(target)) return;
		event.preventDefault();
		input.focus();
		insertAtCaret(input, event.key);
	}

	const thread =
		lastEntry === undefined ? (
			variant === "docked" ? (
				<div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-md pb-sm">
					<div role="note" className="w-full band-enter mt-auto shrink-0">
						<NoticeBanner>
							<span aria-atomic="true" className="select-text">
								{EMPTY_NOTE}
							</span>
						</NoticeBanner>
					</div>
				</div>
			) : (
				variant === "popout" && <div className="flex-1" />
			)
		) : (
			<div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
				<div
					role="group"
					aria-label="Chat messages"
					tabIndex={-1}
					className={`flex w-full flex-col gap-[var(--chat-turn-gap)] outline-none pt-md pb-6 ${variant === "docked" ? "px-6" : "px-3"}`}
				>
					{entries.map((entry) => (
						<SideChatTurn key={entry.id} sessionId={sessionId} entry={entry} last={entry === lastEntry} />
					))}
					<SideChatWorkingLine entry={lastEntry} />
				</div>
			</div>
		);

	const composer = (
		<div
			className={
				variant === "docked"
					? "relative shrink-0 px-md pb-md flex flex-col gap-2"
					: "relative flex flex-col gap-2 border-t-[0.5px] border-strong p-2"
			}
		>
			{lastEntry !== undefined && <ScrollToBottomButton visible={awayFromEnd} onClick={scrollToBottom} />}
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
			{excerpts.length > 0 && (
				<ul aria-label="Attached excerpts" className="flex flex-wrap gap-1.5 pt-2 pe-2">
					{excerpts.map((excerpt) => (
						<ExcerptTile key={excerpt.id} sessionId={sessionId} excerpt={excerpt} />
					))}
				</ul>
			)}
			<div className="flex items-end gap-1">
				<textarea
					ref={inputRef}
					aria-label="Side chat question"
					value={draft}
					rows={1}
					placeholder={entries.length > 0 ? "Follow up…" : "Ask a quick question…"}
					onChange={(event) =>
					{
						setSideChatDraft(sessionId, event.target.value);
					}}
					onKeyDown={(event) =>
					{
						if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing)
						{
							event.preventDefault();
							send();
						}
					}}
					className="block max-h-40 min-h-6 w-full resize-none bg-transparent px-1 py-0.5 text-body text-primary [field-sizing:content] placeholder:text-t6 focus:outline-none"
				/>
				{pending ? (
					<Tooltip content="Stop">
						<button
							type="button"
							aria-label="Stop"
							className={ICON_BUTTON_CLASS}
							onClick={() =>
							{
								if (lastEntry !== undefined) void stopEntry(sessionId, lastEntry.id);
							}}
						>
							<Square className="size-3" fill="currentColor" aria-hidden="true" />
						</button>
					</Tooltip>
				) : (
					<Tooltip content="Send" shortcut="enter">
						{/* Upstream's flex trigger, which still gets the pointer over the disabled button. */}
						<div className="flex">
							<button
								type="button"
								aria-label="Send"
								className={ICON_BUTTON_CLASS}
								disabled={draft.trim() === ""}
								onClick={send}
							>
								<ArrowUp className="size-4" aria-hidden="true" />
							</button>
						</div>
					</Tooltip>
				)}
			</div>
		</div>
	);

	if (variant === "docked")
	{
		return (
			<div className="flex min-h-0 flex-1 flex-col">
				{sidePanel === null && (
					<PaneHeaderRow
						label="Side chat"
						title={<SideChatTabStrip sessionId={sessionId} name={name} status={workingStatus} />}
						actions={chrome?.controls}
						moveHandle={chrome?.moveHandle}
					/>
				)}
				<div
					tabIndex={-1}
					role="group"
					aria-label="Side chat"
					data-side-session-pane=""
					data-escape-owner=""
					ref={bandSlot}
					className="epitaxy-side-chat flex h-full min-h-0 flex-col pt-md outline-none"
					onKeyDownCapture={onKeyDownCapture}
				>
					{thread}
					{composer}
				</div>
			</div>
		);
	}

	return (
		<div data-side-session-pane="" className="flex min-h-0 flex-1 flex-col" onKeyDownCapture={onKeyDownCapture}>
			<header className="relative flex items-center gap-1 border-b-[0.5px] border-strong px-3 py-2">
				<h2 className="flex-1 truncate text-body font-medium text-primary">Side chat</h2>
				{variant === "floating" && <Shortcut keys={shortcut.keys} className="mr-1" />}
				{variant === "floating" && entries.length > 0 && (
					<HeaderButton
						label="Clear side chat"
						onClick={() =>
						{
							clearSideChat(sessionId);
						}}
					>
						<Trash2 className="size-3.5" aria-hidden="true" />
					</HeaderButton>
				)}
				{variant === "floating" && canDock && (
					<HeaderButton
						label="Dock side chat"
						onClick={() =>
						{
							setSideChatMode(sessionId, "docked");
						}}
					>
						<PanelRight className="size-3.5" aria-hidden="true" />
					</HeaderButton>
				)}
				{variant === "floating" && (
					<HeaderButton
						label="Open in new window"
						onClick={() =>
						{
							setSideChatMode(sessionId, "popout");
						}}
					>
						<ExternalLink className="size-3.5" aria-hidden="true" />
					</HeaderButton>
				)}
				<HeaderButton
					label="Close side chat"
					ariaKeyShortcuts={variant === "popout" ? undefined : shortcut.ariaKeyShortcuts}
					onClick={() =>
					{
						closeSideChat(sessionId);
					}}
				>
					<X className="size-4" aria-hidden="true" />
				</HeaderButton>
			</header>
			<p className="border-b-[0.5px] border-strong px-3 py-1.5 text-caption text-t6">
				Sees {messageCount} messages from main chat · read-only
			</p>
			{thread}
			{composer}
		</div>
	);
}

/** A pending excerpt as upstream's 120px Excerpt quote tile, with its hover remove button. */
function ExcerptTile({sessionId, excerpt}: {sessionId: string; excerpt: SideChatExcerpt})
{
	return (
		<li data-cds="MessageAttachmentsQuote" data-cds-attachment="" className={TILE_CLASS}>
			<div data-cds="Card" data-size="xs" className={CARD_CLASS}>
				<span aria-hidden="true" className={CARD_FILL_CLASS} />
				<div data-cds-card-body="" className={CARD_BODY_CLASS}>
					<ExcerptQuote text={excerpt.text} label="Excerpt" />
				</div>
			</div>
			<button
				type="button"
				aria-label={`Remove ${excerpt.text}`}
				onMouseDown={(event) =>
				{
					event.preventDefault();
				}}
				onClick={() =>
				{
					removeSideChatExcerpt(sessionId, excerpt.id);
				}}
				className={TILE_REMOVE_CLASS}
			>
				<X aria-hidden="true" className="size-3" />
			</button>
		</li>
	);
}

function HeaderButton({
	label,
	ariaKeyShortcuts,
	onClick,
	children,
}: {
	label: string;
	ariaKeyShortcuts?: string | undefined;
	onClick: () => void;
	children: ReactNode;
})
{
	return (
		<Tooltip content={label} side="bottom">
			<button
				type="button"
				aria-label={label}
				aria-keyshortcuts={ariaKeyShortcuts}
				className={ICON_BUTTON_CLASS}
				onClick={onClick}
			>
				{children}
			</button>
		</Tooltip>
	);
}
