import {ExternalLink, PanelRight, Trash2, X} from "lucide-react";
import
{
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import {useShortcutKeys} from "../hooks/use-shortcut";
import {useSideChatHistory} from "../hooks/use-side-chat-history";
import {holdsSelection, useSideChatScroll} from "../hooks/use-side-chat-scroll";
import {insertAtCaret} from "../hooks/use-type-to-focus";
import {ICON_GLYPHS} from "../lib/icon-glyphs";
import {isButtonish, isEditableTarget, isInModalLayer} from "../lib/shortcuts/match";
import
{
	answerSideChatFocus,
	askSideChatFocus,
	clearSideChat,
	closeSideChat,
	getSideChat,
	renameSideChat,
	setSideChatMode,
	stopEntry,
	useSideChat,
} from "../lib/side-chat-store";
import {viewOf} from "../lib/view-of";
import {ConfirmDialog} from "./confirm-dialog";
import {PaneHeaderRow} from "./panes/pane-header-row";
import {PanePagesContext, type PublishedPages, usePublishPages} from "./panes/pane-pages-context";
import type {PaneChrome} from "./panes/pane-registry";
import {SideChatComposer} from "./side-chat-composer";
import {SIDE_CHAT_LABEL, SideChatDockItems, type SideChatStatus, SideChatTabStrip} from "./side-chat-tab-strip";
import {SideChatTurn, SideChatWorkingLine} from "./side-chat-turn";
import {Shortcut} from "./ui/shortcut";
import {Tooltip} from "./ui/tooltip";

const ICON_BUTTON_CLASS =
	"flex size-6 shrink-0 items-center justify-center rounded-r5 text-t6 transition-colors hover:bg-fill-ghost-hover hover:text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-40";

export type SideChatVariant = "floating" | "docked" | "popout";

interface PendingClose
{
	onDeclined: () => void;
}

/** Closes the side chat, asking first while an answer is still being written. */
type RequestClose = (onDeclined?: () => void) => void;

/** `dialog` renders the question `requestClose` asks; answering no returns focus to the question box. */
function useGuardedClose(
	sessionId: string,
	variant: SideChatVariant,
	questionBox: () => HTMLElement | true,
):
{
	requestClose: RequestClose;
	dialog: ReactNode;
}
{
	const [pendingClose, setPendingClose] = useState<PendingClose | null>(null);
	const confirmed = useRef(false);
	const requestClose = useCallback<RequestClose>(
		(onDeclined = () => undefined) =>
		{
			if (getSideChat(sessionId).entries.some((entry) => entry.status === "pending"))
				setPendingClose(
					{
						onDeclined,
					},
				);
			else closeSideChat(sessionId);
		},
		[sessionId],
	);
	// Only the docked side chat has a tab to close.
	const docked = variant === "docked";
	const dialog = (
		<ConfirmDialog
			open={pendingClose !== null}
			onOpenChange={(open) =>
			{
				if (open) return;
				if (!confirmed.current) pendingClose?.onDeclined();
				confirmed.current = false;
				setPendingClose(null);
			}}
			title={docked ? "Close 1 tab?" : "Close side chat?"}
			body="This stops a side chat that is still working."
			confirmLabel={docked ? "Close tab" : "Close side chat"}
			variant="danger"
			finalFocus={questionBox}
			onConfirm={() =>
			{
				confirmed.current = true;
				closeSideChat(sessionId);
			}}
		/>
	);
	return {
		requestClose,
		dialog,
	};
}

/**
 * Gives focus back to what held it before the side chat took it, when the side chat closes or is hidden with focus
 * still inside. `inPlace` stays on behind another tab, which gives no focus back. `beforeTakingFocus` runs as the
 * input is about to answer a focus request; only the first request after the side chat comes up counts, since a later
 * one finds focus wherever the user has been since.
 */
function useOpenerFocus(
	rootRef: RefObject<HTMLElement | null>,
	inPlace: boolean,
):
{
	beforeTakingFocus: () => void;
}
{
	const openerRef = useRef<HTMLElement | null>(null);
	const comingUp = useRef(false);
	const focusWithin = useRef(false);

	// The content of a closing or hidden tile can leave the page before the effects below run. Without `moveBefore` that
	// drops focus to the body with no `focusout`, which a blur by the user does send.
	useEffect(() =>
	{
		const root = rootRef.current;
		if (root === null) return undefined;
		const onFocusIn = () =>
		{
			focusWithin.current = true;
		};
		const onFocusOut = () =>
		{
			focusWithin.current = false;
		};
		root.addEventListener("focusin", onFocusIn);
		root.addEventListener("focusout", onFocusOut);
		return () =>
		{
			root.removeEventListener("focusin", onFocusIn);
			root.removeEventListener("focusout", onFocusOut);
		};
	}, [rootRef]);

	const returnFocus = useCallback(() =>
	{
		const root = rootRef.current;
		const opener = openerRef.current;
		openerRef.current = null;
		if (root === null || opener === null) return;
		const {activeElement, body} = root.ownerDocument;
		const inside = root.contains(activeElement) || (focusWithin.current && activeElement === body);
		if (inside && opener.isConnected)
			opener.focus(
				{
					preventScroll: true,
				},
			);
	}, [rootRef]);

	// A closed floating card and a hidden side panel stay mounted. React puts focus back in what is still on the page
	// after cleanups run, so this one can't be a cleanup.
	useLayoutEffect(() =>
	{
		comingUp.current = inPlace;
		if (!inPlace) returnFocus();
	}, [inPlace, returnFocus]);
	// Closing the other variants unmounts them, when only a cleanup still runs.
	useLayoutEffect(() => returnFocus, [returnFocus]);

	const beforeTakingFocus = useCallback(() =>
	{
		const root = rootRef.current;
		if (!comingUp.current || root === null) return;
		comingUp.current = false;
		const {activeElement, body} = root.ownerDocument;
		if (activeElement === body || root.contains(activeElement)) return;
		if (activeElement instanceof viewOf(activeElement).HTMLElement) openerRef.current = activeElement;
	}, [rootRef]);

	return {
		beforeTakingFocus,
	};
}

/**
 * Upstream `Xp`: focus that nothing holds goes to the pane as an answer starts, so that Escape and typing still reach
 * the side chat, and from there or from nowhere to the input as the answer ends, unless thread text is selected.
 * Focus on any other control stays there.
 */
function useAnswerFocus({
	sessionId,
	pendingId,
	shown,
	rootRef,
	scrollerRef,
	inputRef,
}: {
	sessionId: string;
	/** The question being answered. */
	pendingId: number | undefined;
	shown: boolean;
	rootRef: RefObject<HTMLElement | null>;
	scrollerRef: RefObject<HTMLElement | null>;
	inputRef: RefObject<HTMLElement | null>;
}): void
{
	const seen = useRef(
		{
			sessionId,
			pendingId,
		},
	);
	useEffect(() =>
	{
		const last = seen.current;
		seen.current =
		{
			sessionId,
			pendingId,
		};
		const root = rootRef.current;
		if (last.sessionId !== sessionId || last.pendingId === pendingId || !shown || root === null) return;
		const {activeElement, body} = root.ownerDocument;
		// A Stop that is fading out is inert, and the browser is about to take focus from it.
		const nowhere = activeElement === null || activeElement === body || activeElement.closest("[inert]") !== null;
		if (pendingId !== undefined)
		{
			if (nowhere)
				root.focus(
					{
						preventScroll: true,
					},
				);
			return;
		}
		if (scrollerRef.current !== null && holdsSelection(scrollerRef.current)) return;
		if (nowhere || activeElement === root) inputRef.current?.focus();
	}, [sessionId, pendingId, shown, rootRef, scrollerRef, inputRef]);
}

/** The docked side chat as upstream's one session page (`chat:side-chat:<id>`) of the side panel's strip. */
function sideChatPages(
	sessionId: string,
	name: string | undefined,
	status: SideChatStatus | null,
	requestClose: RequestClose,
): PublishedPages
{
	const id = `side-chat:${sessionId}`;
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
		activate: () =>
		{
			askSideChatFocus(sessionId);
		},
		reorder: () => undefined,
		close: () =>
		{
			requestClose();
		},
		closeMany: (ids, _show, onDeclined) =>
		{
			if (ids.includes(id)) requestClose(onDeclined);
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
	/** Visible and interactive. */
	active: boolean;
	canDock: boolean;
	chrome?: PaneChrome;
})
{
	const {entries, focusAsked, mode, name} = useSideChat(sessionId);
	const shortcut = useShortcutKeys("toggle_side_chat");
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const history = useSideChatHistory(sessionId, inputRef);
	const pendingEntry = entries.find((entry) => entry.status === "pending");
	const workingStatus = pendingEntry === undefined ? null : pendingEntry.stopping === true ? "Stopping…" : "Working";
	const lastEntry = entries.at(-1);
	const sidePanel = useContext(PanePagesContext);
	const shown = active && sidePanel?.shown !== false;
	const rootRef = useRef<HTMLDivElement>(null);
	// A docked pane or a pop-out is still mounted for a moment after the side chat moved out of it.
	const movedOut = variant !== "floating" && variant !== mode;
	const {beforeTakingFocus} = useOpenerFocus(rootRef, active && !movedOut && sidePanel?.panelHidden !== true);
	// Behind another tab the question box can't take focus, so it goes back to what held it.
	const {requestClose, dialog} = useGuardedClose(sessionId, variant, () =>
		shown ? (inputRef.current ?? true) : true,
	);
	const pages = useMemo(
		() => sideChatPages(sessionId, name, workingStatus, requestClose),
		[sessionId, name, workingStatus, requestClose],
	);
	usePublishPages("side-chat", pages);

	// A new input holding a kept draft starts with its caret at the front; typing goes on from the end.
	useEffect(() =>
	{
		const input = inputRef.current;
		if (input !== null) input.setSelectionRange(input.value.length, input.value.length);
	}, []);

	// The input takes focus when something asked for the side chat, not when the side panel's toggle shows it again.
	// A mounted panel coming back into sight also takes focus nothing holds, as when the tab in front of it closes.
	const behindTab = active && sidePanel?.shown === false && !sidePanel.panelHidden;
	const wasBehindTab = useRef(behindTab);
	useEffect(() =>
	{
		const reshown = shown && wasBehindTab.current;
		wasBehindTab.current = behindTab;
		const input = inputRef.current;
		if (!shown || movedOut || input === null) return;
		if (focusAsked)
		{
			beforeTakingFocus();
			input.focus();
			answerSideChatFocus(sessionId);
		}
		else if (reshown && input.ownerDocument.activeElement === input.ownerDocument.body) input.focus();
	}, [shown, behindTab, movedOut, focusAsked, sessionId, beforeTakingFocus]);

	const {scrollerRef, awayFromEnd, scrollToBottom} = useSideChatScroll(
		{
			sessionId,
			entries,
			shown,
		},
	);
	useAnswerFocus(
		{
			sessionId,
			pendingId: pendingEntry?.id,
			shown: shown && !movedOut,
			rootRef,
			scrollerRef,
			inputRef,
		},
	);

	/**
	 * Upstream `$M`'s key capture: Escape ends a walk through earlier questions,
	 * else stops a reply that is still working, else closes the side chat; a printable key pressed on a non-editable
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
			if (history.restoreDraft()) return;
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
			variant !== "floating" && <div className="min-h-0 flex-1" />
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
		<SideChatComposer
			sessionId={sessionId}
			docked={variant === "docked"}
			inputRef={inputRef}
			history={history}
			awayFromEnd={awayFromEnd}
			onScrollToBottom={scrollToBottom}
		/>
	);

	if (variant === "docked")
	{
		return (
			<div className="flex min-h-0 flex-1 flex-col">
				{sidePanel === null && (
					<PaneHeaderRow
						label="Side chat"
						title={
							<SideChatTabStrip
								sessionId={sessionId}
								name={name}
								status={workingStatus}
								onClose={() =>
								{
									requestClose();
								}}
							/>
						}
						actions={chrome?.controls}
						moveHandle={chrome?.moveHandle}
					/>
				)}
				<div
					ref={rootRef}
					tabIndex={-1}
					role="group"
					aria-label="Side chat"
					data-side-session-pane=""
					data-escape-owner=""
					className="epitaxy-side-chat flex h-full min-h-0 flex-col pt-md outline-none"
					onKeyDownCapture={onKeyDownCapture}
				>
					{thread}
					{composer}
				</div>
				{dialog}
			</div>
		);
	}

	return (
		<div
			ref={rootRef}
			tabIndex={-1}
			data-side-session-pane=""
			className="flex min-h-0 flex-1 flex-col outline-none"
			onKeyDownCapture={onKeyDownCapture}
		>
			<header className="relative flex items-center gap-1 border-b-[0.5px] border-strong px-3 py-2">
				<h2 className="flex-1 truncate text-body font-medium text-primary">Side chat</h2>
				{variant === "floating" && <Shortcut keys={shortcut.keys} className="mr-1" />}
				{variant === "floating" && entries.length > 0 && (
					<HeaderButton
						label="Clear side chat"
						onClick={() =>
						{
							clearSideChat(sessionId);
							// The pressed button goes with the thread; focus stays in the side chat.
							inputRef.current?.focus();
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
						requestClose();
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
			{dialog}
		</div>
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
