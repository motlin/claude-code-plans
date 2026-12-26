import {Check, CheckCheck, Copy, Loader2, Pause, Pin, RotateCcw, Split, Volume2, X} from "lucide-react";
import {createContext, type FocusEvent, type MouseEvent, type ReactNode, useContext, useRef, useState} from "react";

import {useSessionChapters} from "../lib/chapter-store";
import {writeClipboardText} from "../lib/clipboard";
import {useFizzyLake} from "../lib/fizzy-lake";
import {assistantHeading, userHeading} from "../lib/transcript-action-targets";
import {type ReadAloudStatus, useReadAloud} from "../hooks/use-read-aloud";
import {TOUCH_QUERY, TOUCH_REVEAL} from "../lib/touch-reveal";
import {useMediaQuery} from "../lib/use-phone-sheet";
import {useRovingToolbar} from "../lib/use-roving-toolbar";
import {viewOf} from "../lib/view-of";
import {formatMessageTime, formatRelativeTimestamp, formatTimestamp} from "../lib/timestamp-format";
import {type TranscriptMessageRef, TranscriptActionsContext} from "./transcript-actions-context";
import {CDS_BUTTON_DISABLED, CDS_ICON_ONLY_DISABLED} from "./ui/cds-button-disabled";
import {DisabledReason} from "./ui/disabled-reason";
import {Icon} from "./ui/icon";
import {InfoTip} from "./ui/info-tip";
import {Spinner} from "./ui/spinner";
import {MESSAGE_ACTIONS_RING, XS_BAR_SIZE_NOWRAP} from "./ui/toolbar-focus-ring";
import {Tooltip} from "./ui/tooltip";
import {useTimedFlag} from "../hooks/use-timed-flag";

/*
 * claude.ai/code's hover toolbars under a transcript turn. Assistant turns get
 * [Copy][Fork from here][Pin as chapter][Read aloud][Ask in side chat] then the
 * time, left-aligned; user turns get the time then [Copy][Rewind to here][Fork
 * from here], right-aligned. Fork, Pin and Rewind share their handlers with the
 * right-click menu through TranscriptActionsContext, and stay disabled without
 * one; Ask in side chat is left out instead. Per-turn stats and origin captions live in the time's tooltip, never inline.
 *
 * The bar fades in on hover or focus-within. It is upstream's roving toolbar: one
 * tab stop (Copy, then the last focused item) that stays in the tab order while
 * the bar is hidden, as upstream's opacity-only hiding does. A per-turn sr-only
 * "Show message actions" button (empty, labelled by aria-label) reveals the bar
 * as soon as it gets focus, as upstream's does, and moves focus to the bar's
 * root; the bar hides again once focus leaves. The button is gone for good once
 * focus or the pointer has reached the bar, so Shift+Tab can leave it.
 */

export interface MessageActionsProps
{
	/** The message the actions act on; absent for records without a uuid. */
	message: TranscriptMessageRef | undefined;
	/** The message's text as written, which Copy copies. */
	text: string;
	/** In the Focus view, the reply alone: what Copy, Read aloud and the pin title use instead of `text`. */
	replyText?: string | undefined;
	/** Context shown by the turn heading when it differs from the authored copy text. */
	contextText?: string;
	timestamp?: string | undefined;
	/** Extra tooltip lines after the absolute time: token usage, effort, origin and the like. */
	details: readonly string[];
	/** The pointer is over another mounted contribution in this assistant display span. */
	hovered?: boolean | undefined;
	/** Focus is in another mounted contribution in this assistant display span, which reveals the bar at once. */
	focused?: boolean | undefined;
	/** The CLI took this prompt into a turn, so the user row shows upstream's "Read by Claude" receipt. */
	readByClaude?: boolean;
	/** The user row just replaced a waiting row Claude read, so its time fades in (upstream `settling`). */
	settling?: boolean;
	/** Claude is still writing this answer, so it can't be asked about in the side chat yet. */
	live?: boolean | undefined;
	/** Reads the turn's rendered prose as HTML for Copy's text/html flavour; absent or undefined copies text only. */
	getHtml?: (() => string | undefined) | undefined;
}

/**
 * Upstream's MessageActions bar sizing. A `data-size="xs"` bar sets no height of its own: globals.css maps its
 * --cds-h-control onto --cds-h-control--xs (20px, 24px comfortable), and every item is `h-control` tall. On touch
 * the bar raises that token to 32px and wraps, and its items overlap 4px above and below so the row stays 24px.
 */
const XS_BAR_SIZE = [
	"touch:flex-wrap",
	"touch:[--cds-h-control--xs:calc(2rem*var(--cds-rem-scale,1))]",
	"touch:h-auto",
	"touch:min-h-[calc(1.5rem*var(--cds-rem-scale,1))]",
	"touch:gap-y-[calc(0.5rem*var(--cds-rem-scale,1))]",
	"touch:*:-my-[calc(0.25rem*var(--cds-rem-scale,1))]",
].join(" ");

const BAR_CLASS = [
	`flex items-center gap-0 select-none ${XS_BAR_SIZE} ${MESSAGE_ACTIONS_RING}`,
	// Upstream's toolbar turns a hovered button's icon primary, except a pressed one, which keeps its accent ink.
	"[&_button:hover:not([aria-pressed=true]):not(:disabled)]:text-primary",
	"opacity-0 pointer-events-none",
	"group-hover/msg:opacity-100 group-hover/msg:pointer-events-auto",
	"focus-within:opacity-100 focus-within:pointer-events-auto",
	"data-revealed:opacity-100 data-revealed:pointer-events-auto",
	"data-hovered:opacity-100 data-hovered:pointer-events-auto",
	// Upstream's `.group/message-row:focus-within` reveal: focus anywhere in the row (or the span) shows the bar.
	"group-focus-within/msg:opacity-100 group-focus-within/msg:pointer-events-auto",
	"data-focused:opacity-100 data-focused:pointer-events-auto",
	"data-always-visible:opacity-100 data-always-visible:pointer-events-auto",
	// An open popover inside the bar (the read receipt's) keeps it shown, as upstream's :has([data-popup-open]) rule does.
	"has-[[data-popup-open]]:opacity-100 has-[[data-popup-open]]:pointer-events-auto",
	// Upstream reveals by opacity only (no scale): out in 60ms with no delay, hover in over 120ms after
	// 100ms (hover-capable devices only; Tailwind's group-hover is already hover:hover-gated), focus in at once.
	"motion-safe:transition-opacity motion-safe:duration-[60ms] motion-safe:ease-[cubic-bezier(.32,.72,0,1)]",
	"motion-safe:group-hover/msg:duration-[120ms] motion-safe:group-hover/msg:delay-100",
	"motion-safe:[@media(hover:hover)]:data-hovered:duration-[120ms] motion-safe:[@media(hover:hover)]:data-hovered:delay-100",
	"motion-safe:focus-within:duration-[120ms] motion-safe:focus-within:delay-0",
	"motion-safe:group-focus-within/msg:duration-[120ms] motion-safe:group-focus-within/msg:delay-0",
	"motion-safe:data-focused:duration-[120ms] motion-safe:data-focused:delay-0",
	"motion-safe:data-revealed:duration-[120ms] motion-safe:data-revealed:delay-0",
	"motion-safe:has-[[data-popup-open]]:duration-[120ms] motion-safe:has-[[data-popup-open]]:delay-0",
	// Touch devices never hover, so the bar is always shown there, as upstream's data-reveal rule does.
	TOUCH_REVEAL,
	"motion-safe:pointer-coarse:transition-none",
].join(" ");

/*
 * Upstream's toolbar controls are icon-only ghost cds `size="xs"` Buttons: `h-control w-control` on the bar's xs
 * scale, at --cds-radius--xs. A disabled one takes the icon-only disabled look.
 */
const BUTTON_CLASS = `flex h-control w-control cursor-pointer items-center justify-center rounded text-plain-secondary outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus transition-colors hover:bg-fill-ghost-hover aria-pressed:bg-upstream-accent-pressed aria-pressed:text-upstream-accent ${CDS_BUTTON_DISABLED} ${CDS_ICON_ONLY_DISABLED}`;

/* Upstream's Icon is an inline 1rem glyph at every density and on touch. */
const ICON_CLASS = "size-4";

const COPIED_MS = 2000;

const NOTHING_TO_COPY = "This message has no text to copy.";

/**
 * Inside a roving bar: items render the tab index the roving hook would elect at rest (the first item 0, the rest
 * -1), so the hook has nothing to rewrite after mount. Outside one they keep the native tab order.
 */
const RovingBarContext = createContext(false);

function useRovingTabIndex(first: boolean): number | undefined
{
	if (!useContext(RovingBarContext)) return undefined;
	return first ? 0 : -1;
}

function preventFocusSteal(event: MouseEvent)
{
	event.preventDefault();
}

function ActionButton({
	label,
	description,
	onClick,
	pressed,
	readAloud,
	disabledReason,
	first = false,
	testId,
	children,
}: {
	label: string;
	/** Upstream's `data-testid` on the control itself. */
	testId?: string | undefined;
	/** The bar's first item, its tab stop at rest. */
	first?: boolean;
	/**
	 * Mounts upstream's disabled-reason span around the control; while it holds a reason the control is disabled
	 * and the span, focusable and described by the reason, shows it in place of the label's tooltip.
	 */
	disabledReason?: string | null;
	/** A muted second line under the label in the tooltip, as upstream's toolbar shows for Rewind and Fork. */
	description?: string;
	onClick: (() => void) | undefined;
	pressed?: boolean;
	/** Marks the Read aloud control, whose label changes with its state. */
	readAloud?: boolean;
	children: ReactNode;
})
{
	const tabIndex = useRovingTabIndex(first);
	const blocked = disabledReason !== undefined && disabledReason !== null;
	const control = (
		<Tooltip content={label} description={description} openWhen={() => !blocked}>
			<button
				type="button"
				aria-label={label}
				// Upstream's toolbar drops the detail while disabled; the reason wrapper's description stands alone.
				{...(blocked || description === undefined
					? {}
					:
						{
							"aria-description": description,
						})}
				{...(pressed === undefined
					? {}
					:
						{
							"aria-pressed": pressed,
						})}
				{...(readAloud
					?
						{
							"data-read-aloud": "",
						}
					: {})}
				{...(testId === undefined
					? {}
					:
						{
							"data-testid": testId,
						})}
				{...(tabIndex === undefined
					? {}
					:
						{
							tabIndex,
						})}
				disabled={onClick === undefined || blocked}
				onClick={blocked ? undefined : onClick}
				className={BUTTON_CLASS}
			>
				{children}
			</button>
		</Tooltip>
	);
	if (disabledReason === undefined) return control;
	return (
		// A roving bar's first item may be the disabled-reason wrapper (Copy on a turn with no text), which the
		// roving hook then elects as the tab stop; render that index up front so the hook has nothing to rewrite.
		<DisabledReason reason={disabledReason} tabIndex={tabIndex === 0 ? 0 : -1}>
			{control}
		</DisabledReason>
	);
}

/**
 * Upstream's Copy: writes the trimmed text (plus the turn's rendered HTML when `getHtml` reads it), swaps to a
 * check for 2000ms, and is disabled with a reason when the turn has no text.
 */
/** Upstream's user Copy button test id (shared-80 `eb`); the assistant's Copy button has none. */
const USER_COPY_TEST_ID = "user-message-copy";

function CopyAction({
	text,
	getHtml,
	first = false,
	testId,
}: {
	text: string;
	getHtml?: (() => string | undefined) | undefined;
	first?: boolean;
	/** Upstream (shared-80 `eb`) tags only a user turn's Copy button, `user-message-copy`. */
	testId?: string;
})
{
	const [copied, showCopied] = useTimedFlag(COPIED_MS);
	const trimmed = text.trim();
	const empty = trimmed === "";

	return (
		<>
			<ActionButton
				label={empty ? `Copy: ${NOTHING_TO_COPY}` : "Copy"}
				first={first}
				testId={testId}
				{...(empty
					?
						{
							disabledReason: NOTHING_TO_COPY,
						}
					: {})}
				onClick={() =>
				{
					const html = getHtml?.();
					const write = html === undefined ? writeClipboardText(trimmed) : writeClipboardText(trimmed, html);
					void write.then((ok) =>
					{
						if (!ok) return;
						showCopied();
					});
				}}
			>
				{copied ? (
					<Check aria-hidden="true" className={ICON_CLASS} />
				) : (
					<Copy aria-hidden="true" className={ICON_CLASS} />
				)}
			</ActionButton>
			<span role="status" className="sr-only">
				{copied ? "Copied" : ""}
			</span>
		</>
	);
}

/** Bind a transcript action to this message, or leave it unbound (disabled). */
function bound(
	action: ((message: TranscriptMessageRef) => void) | undefined,
	message: TranscriptMessageRef | undefined,
): (() => void) | undefined
{
	if (action === undefined || message === undefined) return undefined;
	return () =>
	{
		action(message);
	};
}

function ForkAction({message}: {message: TranscriptMessageRef | undefined})
{
	const {forkFrom, forkDisabledReason} = useContext(TranscriptActionsContext);
	return (
		<ActionButton
			label="Fork from here"
			description="Starts a new session from this point. This one stays as it is."
			disabledReason={forkDisabledReason ?? null}
			onClick={bound(forkFrom, message)}
		>
			{/* Upstream's ArrowSplitRight: lucide's upward split, turned to point right. */}
			<Split aria-hidden="true" className={`${ICON_CLASS} rotate-90`} />
		</ActionButton>
	);
}

function PinAction({
	message,
	titleText,
}: {
	message: TranscriptMessageRef | undefined;
	/** What the chapter is titled from when that is not the message's own text. */
	titleText: string | undefined;
})
{
	const {pinChapter} = useContext(TranscriptActionsContext);
	const {userChapters} = useSessionChapters(message?.sessionId ?? "");
	const pinned = message !== undefined && userChapters.some((chapter) => chapter.afterId === message.uuid);
	const pin =
		pinChapter === undefined || titleText === undefined
			? pinChapter
			: (target: TranscriptMessageRef) =>
				{
					pinChapter(target, titleText);
				};
	return (
		<ActionButton
			label={pinned ? "Unpin chapter" : "Pin as chapter"}
			pressed={pinned}
			onClick={bound(pin, message)}
		>
			{/* Upstream swaps Pin for PinFilled when pressed: the outline filled with currentColor. */}
			<Pin aria-hidden="true" className={ICON_CLASS} fill={pinned ? "currentColor" : "none"} />
		</ActionButton>
	);
}

function RewindAction({message}: {message: TranscriptMessageRef | undefined})
{
	const {rewindTo, rewindDisabledReason, rewindHidden = false} = useContext(TranscriptActionsContext);
	if (rewindHidden) return null;
	return (
		<ActionButton
			label="Rewind to here"
			description="Takes this message and everything after it out of the conversation."
			disabledReason={rewindDisabledReason ?? null}
			onClick={bound(rewindTo, message)}
		>
			<RotateCcw aria-hidden="true" className={ICON_CLASS} />
		</ActionButton>
	);
}

const READ_ALOUD_LABELS: Record<ReadAloudStatus, string> =
{
	idle: "Read aloud",
	loading: "Loading\u2026",
	playing: "Pause",
	paused: "Resume",
};

/**
 * Read aloud with the browser's speech service. Like upstream, a press starts,
 * pauses or resumes, and the label and icon say what the next press does.
 */
function ReadAloudAction({text}: {text: string})
{
	const {status, toggle} = useReadAloud(text);
	return (
		<ActionButton label={READ_ALOUD_LABELS[status]} onClick={toggle} readAloud>
			{status === "loading" ? (
				<Loader2 aria-hidden="true" data-icon="spinner" className={`${ICON_CLASS} animate-spin`} />
			) : status === "playing" ? (
				<Pause aria-hidden="true" data-icon="pause" className={ICON_CLASS} />
			) : (
				<Volume2 aria-hidden="true" data-icon="speaker" className={ICON_CLASS} />
			)}
		</ActionButton>
	);
}

function timeClass(inner: "left" | "right", panels: boolean): string
{
	if (inner === "left")
	{
		// Panels: upstream's flat-look ps 8 + ms-1 4 = 12px from the last button instead of ps-3.
		const inset = panels ? "ps-2 ms-1" : "ps-3";
		return `flex h-control items-center ${inset} text-body text-ink-muted tabular-nums outline-none`;
	}
	// Upstream's panels + flat-look rule: `display:block; align-content:center` and an uppercase first letter.
	return panels
		? "block h-control content-center pe-[6px] text-[11px]/[17px] text-ink-muted tabular-nums outline-none first-letter:uppercase"
		: "flex h-control items-center pe-[6px] text-[11px]/[17px] text-ink-muted tabular-nums outline-none";
}

/** The relative time, with the absolute time and the turn's details in its tooltip. */
function MessageTime({
	timestamp,
	details,
	inner,
	settling = false,
}: {
	timestamp: string | undefined;
	details: readonly string[];
	/** The side facing the buttons, which gets 8px of padding. */
	inner: "left" | "right";
	/** Upstream's `settling` row state: the time fades in after a waiting row was read. */
	settling?: boolean;
})
{
	// Fizzy-lake panels brings upstream's flat look: the user time sentence-cased in a block box, the
	// assistant time 4px further (`ms-1`) from the last button.
	const panels = useFizzyLake("panels");
	// Upstream's user <time> turns absolute after a week; the assistant's stays relative.
	const relative = inner === "right" ? formatMessageTime(timestamp) : formatRelativeTimestamp(timestamp);
	if (timestamp === undefined || relative === null) return null;
	const absolute = formatTimestamp(timestamp);
	const tooltip = [absolute ?? timestamp, ...details].join("\n");
	return (
		<Tooltip content={tooltip} multiline>
			<time
				// Keyed so the fade replays when the row starts settling.
				key={settling ? "settling" : "rest"}
				dateTime={timestamp}
				className={`${timeClass(inner, panels)}${settling ? " epitaxy-hint-fade-in" : ""}`}
			>
				{relative}
			</time>
		</Tooltip>
	);
}

/** The bar and, until focus or the pointer first reaches it, the sr-only button that reveals it. */
function ActionBar({
	className,
	children,
	label,
	hovered,
	focused,
	alwaysVisible = false,
	testId,
}: {
	className: string;
	children: ReactNode;
	label: string;
	hovered?: boolean | undefined;
	focused?: boolean | undefined;
	/** Keeps the bar shown at rest, as upstream does under a side chat's last answer. */
	alwaysVisible?: boolean;
	/** Upstream's `message-actions` (assistant) or `user-message-actions` (user). */
	testId: string;
})
{
	const [revealed, setRevealed] = useState(false);
	const {ref: barRef, onFocus, onKeyDown} = useRovingToolbar();
	const barElement = useRef<HTMLDivElement | null>(null);
	const [reached, setReached] = useState(false);

	// Upstream focuses the toolbar root itself (its ring shows), leaving the roving stop where it was. Focus moves
	// before the button unmounts, so it never falls back to the body.
	function reveal()
	{
		setRevealed(true);
		barElement.current?.focus(
			{
				focusVisible: true,
			},
		);
	}

	function hideWhenFocusLeaves(event: FocusEvent<HTMLDivElement>)
	{
		const next = event.relatedTarget;
		if (next instanceof viewOf(next).Node && event.currentTarget.contains(next)) return;
		setRevealed(false);
	}

	return (
		<>
			{!reached && (
				<button type="button" className="sr-only" aria-label={label} onFocus={reveal} onClick={reveal} />
			)}
			<div
				ref={(element) =>
				{
					barElement.current = element;
					barRef(element);
				}}
				data-message-actions
				data-cds="MessageActions"
				data-reveal="fade"
				role="toolbar"
				aria-label="Message actions"
				tabIndex={-1}
				data-testid={testId}
				data-size="xs"
				data-hovered={hovered ? "" : undefined}
				data-focused={focused ? "" : undefined}
				data-always-visible={alwaysVisible ? "" : undefined}
				{...(revealed
					?
						{
							"data-revealed": "",
						}
					: {})}
				className={className}
				onBlur={hideWhenFocusLeaves}
				onFocus={(event) =>
				{
					setReached(true);
					onFocus(event);
				}}
				onPointerEnter={() =>
				{
					setReached(true);
				}}
				onKeyDown={onKeyDown}
			>
				<RovingBarContext.Provider value>{children}</RovingBarContext.Provider>
			</div>
		</>
	);
}

/**
 * A step body's toolbar (upstream's MessageActions in a TurnStatus.Step `actions` slot, e.g. "Thinking actions"):
 * a roving toolbar whose reveal globals.css keys to the body's `[data-cds-actions-scope]`, not to the message row.
 * Upstream's step body never sets `wrap`, so the bar keeps a fixed touch height; its buttons rest muted, which here
 * reads as text-stays-secondary, and turn primary on hover unless pressed.
 */
const STEP_BAR_CLASS = [
	`flex items-center select-none ${MESSAGE_ACTIONS_RING} ${XS_BAR_SIZE_NOWRAP}`,
	"[&_button]:text-muted",
	"[&_button:hover:not([aria-pressed=true])]:text-primary",
	"[&_button]:[--cds-text-muted:var(--cds-text-stays-secondary,var(--cds-text-secondary))]!",
].join(" ");

export function StepActions({label, children}: {label: string; children: ReactNode})
{
	const {ref, onFocus, onKeyDown} = useRovingToolbar();
	return (
		<div
			ref={ref}
			data-cds="MessageActions"
			data-reveal="fade"
			role="toolbar"
			aria-label={label}
			data-size="xs"
			tabIndex={-1}
			className={STEP_BAR_CLASS}
			onFocus={onFocus}
			onKeyDown={onKeyDown}
		>
			<RovingBarContext.Provider value>{children}</RovingBarContext.Provider>
		</div>
	);
}

/**
 * Upstream's thinking Copy as quote (`nj`): copies the quote, then shows a Check labelled "Copied" for 2000ms and
 * reports the copy so the caller can toast it.
 */
export function QuoteCopyAction({quote, onCopied}: {quote: string; onCopied: () => void})
{
	const [copied, showCopied] = useTimedFlag(COPIED_MS);
	return (
		<ActionButton
			label={copied ? "Copied" : "Copy as quote"}
			first
			onClick={() =>
			{
				void writeClipboardText(quote).then((ok) =>
				{
					if (!ok) return;
					showCopied();
					onCopied();
				});
			}}
		>
			{copied ? (
				<Check aria-hidden="true" className={ICON_CLASS} />
			) : (
				<Copy aria-hidden="true" className={ICON_CLASS} />
			)}
		</ActionButton>
	);
}

/** Opens the side chat with the whole answer waiting as an excerpt; left out, never disabled, when it can't. */
function AskInSideChatAction({text}: {text: string})
{
	const {askInSideChat} = useContext(TranscriptActionsContext);
	if (askInSideChat === undefined || text === "") return null;
	return (
		<ActionButton
			label="Ask in side chat"
			onClick={() =>
			{
				askInSideChat(text);
			}}
		>
			<Icon name="Chats" size="sm" />
		</ActionButton>
	);
}

export function AssistantMessageActions({
	message,
	text,
	replyText,
	timestamp,
	details,
	hovered,
	focused,
	live = false,
	getHtml,
}: MessageActionsProps)
{
	const actionText = replyText ?? text;
	return (
		<ActionBar
			// Upstream sets the toolbar its column's gap-xs (6px compact, 8px comfortable) under the last prose block, its left edge 2px left of the text.
			className={`${BAR_CLASS} mt-xs -ms-[2px]`}
			label={`Show message actions for ${assistantHeading(text)}`}
			hovered={hovered}
			focused={focused}
			testId="message-actions"
		>
			<CopyAction text={actionText} getHtml={getHtml} first />
			<ForkAction message={message} />
			<PinAction message={message} titleText={replyText} />
			<ReadAloudAction text={actionText} />
			{!live && <AskInSideChatAction text={actionText.trim()} />}
			<MessageTime timestamp={timestamp} details={details} inner="left" />
		</ActionBar>
	);
}

/**
 * The toolbar under a side chat answer: upstream's Copy and Add to main prompt, then the local extra
 * Branch to new chat. The answer column's gap-xs sets it under the prose.
 */
export function SideChatAnswerActions({
	text,
	getHtml,
	alwaysVisible,
	branching,
	onAddToPrompt,
	onBranch,
}: {
	text: string;
	getHtml: () => string | undefined;
	/** The thread's last answer, whose bar shows at rest. */
	alwaysVisible: boolean;
	/** The answer is being forked into a new session. */
	branching: boolean;
	/** Attaches the answer to the main composer; undefined, hiding the button, when the session has none. */
	onAddToPrompt: (() => void) | undefined;
	onBranch: () => void;
})
{
	return (
		<ActionBar
			className={`${BAR_CLASS} -ms-[6px]`}
			label={`Show message actions for ${assistantHeading(text)}`}
			alwaysVisible={alwaysVisible}
			testId="message-actions"
		>
			<CopyAction text={text} getHtml={getHtml} first />
			{onAddToPrompt !== undefined && (
				<ActionButton label="Add to main prompt" onClick={onAddToPrompt}>
					<Icon name="ChatAdd" size="sm" />
				</ActionButton>
			)}
			<ActionButton
				label={branching ? "Forking session…" : "Branch to new chat"}
				onClick={branching ? undefined : onBranch}
			>
				{branching ? <Spinner size="sm" /> : <Icon name="GitBranch" size="sm" />}
			</ActionButton>
		</ActionBar>
	);
}

/**
 * Upstream's receipt mark (`vs`). On a fine pointer it is the toolbar's own icon button, unfilled on hover, in a
 * tooltip that a click opens and keeps open until the pointer leaves; on touch or no-hover devices it is the
 * InfoTip popover. The server renders the button, as upstream's false server snapshot does.
 */
function ReceiptMark({
	label,
	icon,
	className,
	anchorClassName,
	tabIndex,
}: {
	label: string;
	icon: ReactNode;
	/** Classes on the control itself. */
	className?: string;
	/** Classes on the bar's flex item: the InfoTip trigger, or the tooltip anchor around the button. */
	anchorClassName?: string;
	tabIndex: number | undefined;
})
{
	const touch = useMediaQuery(TOUCH_QUERY);
	if (touch)
	{
		const triggerClass = [className, anchorClassName].filter(Boolean).join(" ");
		return (
			<InfoTip
				aria-label={label}
				content={label}
				delay={0}
				icon={icon}
				{...(triggerClass === ""
					? {}
					:
						{
							className: triggerClass,
						})}
				{...(tabIndex === undefined
					? {}
					:
						{
							tabIndex,
						})}
			/>
		);
	}
	return (
		<Tooltip
			content={label}
			closeOnClick={false}
			openOnClick
			markOpen
			{...(anchorClassName === undefined
				? {}
				:
					{
						className: anchorClassName,
					})}
		>
			<button
				type="button"
				aria-label={label}
				{...(tabIndex === undefined
					? {}
					:
						{
							tabIndex,
						})}
				onMouseDown={preventFocusSteal}
				// `hover:bg-transparent` stands in for upstream's `[&_[data-cds-part=paint]]:invisible`.
				className={`${BUTTON_CLASS} hover:bg-transparent${className === undefined ? "" : ` ${className}`}`}
			>
				{icon}
			</button>
		</Tooltip>
	);
}

/** Upstream's "Read by Claude" CheckDouble receipt mark; the toolbar's hover rule turns it primary. */
function ReadByClaudeReceipt()
{
	const tabIndex = useRovingTabIndex(true);
	const panels = useFizzyLake("panels");
	return (
		<>
			<ReceiptMark
				label="Read by Claude"
				icon={<CheckCheck aria-hidden className={ICON_CLASS} />}
				// Under panels upstream draws the receipt first, though it stays after the time in the DOM.
				{...(panels
					?
						{
							anchorClassName: "order-first me-0",
						}
					: {})}
				tabIndex={tabIndex}
			/>
			{panels && (
				<span
					aria-hidden="true"
					data-testid="epitaxy-row-words-end"
					// Upstream's `[time~&:not(:last-child)]:flex`; the local <time> sits inside its tooltip anchor.
					className="hidden min-h-control items-center self-center pe-0.5 text-caption text-muted-as-secondary before:content-['·'] [:has(>time)~&:not(:last-child)]:flex"
				/>
			)}
		</>
	);
}

/** The reveal button's name: a message without words has no heading to name, so upstream's plain label stands alone. */
function showUserActionsLabel(text: string): string
{
	const heading = userHeading(text);
	return heading === null ? "Show message actions" : `Show message actions for ${heading}`;
}

export function UserMessageActions({
	message,
	text,
	contextText = text,
	timestamp,
	details,
	readByClaude = false,
	settling = false,
}: MessageActionsProps)
{
	return (
		<ActionBar
			className={`${BAR_CLASS} justify-end self-end`}
			label={showUserActionsLabel(contextText)}
			testId="user-message-actions"
		>
			<MessageTime timestamp={timestamp} details={details} inner="right" settling={settling} />
			{readByClaude && <ReadByClaudeReceipt />}
			<CopyAction text={text} first={!readByClaude} testId={USER_COPY_TEST_ID} />
			<RewindAction message={message} />
			<ForkAction message={message} />
		</ActionBar>
	);
}

/**
 * Upstream's bar under a client-only user row (the injected `/status` or `/usage` prompt): Copy alone, with no
 * time, Rewind or Fork, since the row is no transcript message.
 */
export function CopyOnlyUserMessageActions({text}: {text: string})
{
	return (
		<ActionBar
			className={`${BAR_CLASS} justify-end self-end`}
			label={showUserActionsLabel(text)}
			testId="user-message-actions"
		>
			<CopyAction text={text} first testId={USER_COPY_TEST_ID} />
		</ActionBar>
	);
}

/*
 * Upstream drives an always-visible bar's `[data-cds-reveal-on-hover]` children from the bar's reveal
 * timing: out in 60ms with no delay, hover in over 120ms after 100ms, focus anywhere in the row in over 120ms at once.
 */
const REVEAL_ON_HOVER_CLASS = [
	"flex items-center",
	"opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 group-focus-within/msg:opacity-100",
	"pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100",
	"motion-safe:transition-opacity motion-safe:duration-[60ms] motion-safe:delay-0 motion-safe:ease-[cubic-bezier(.32,.72,0,1)]",
	"motion-safe:group-hover/msg:duration-[120ms] motion-safe:group-hover/msg:delay-100",
	"motion-safe:focus-within:duration-[120ms] motion-safe:focus-within:delay-0",
	"motion-safe:group-focus-within/msg:duration-[120ms] motion-safe:group-focus-within/msg:delay-0",
	"motion-safe:pointer-coarse:transition-none",
].join(" ");

/**
 * Upstream's X on a waiting row the browser still holds: busy ("Removing…") until the take-back
 * settles. The mouse-down keeps focus where it is, so the composer can take it.
 */
function CancelEditAction({onCancel}: {onCancel: () => Promise<void> | void})
{
	const [removing, setRemoving] = useState(false);
	return (
		<span className="epitaxy-hint-fade-in flex items-center gap-[3px]">
			<Tooltip content="Cancel and edit message">
				<button
					type="button"
					aria-label="Cancel and edit message"
					aria-busy={removing ? true : undefined}
					aria-disabled={removing ? true : undefined}
					className={`relative ${BUTTON_CLASS} hover:text-primary`}
					onMouseDown={(event) =>
					{
						event.preventDefault();
					}}
					onClick={() =>
					{
						if (removing) return;
						setRemoving(true);
						void Promise.resolve(onCancel()).finally(() =>
						{
							setRemoving(false);
						});
					}}
				>
					{removing ? (
						<>
							<Spinner size="sm" />
							<span className="sr-only">Removing…</span>
						</>
					) : (
						<X aria-hidden="true" className={ICON_CLASS} />
					)}
				</button>
			</Tooltip>
		</span>
	);
}

/** Upstream `Mv`: the caption words in a waiting row's toolbar. */
const ROW_WORDS_CLASS = "flex min-h-control items-center self-center text-caption text-muted-as-secondary";

/**
 * Upstream's "Delivered" (`Kv`), first in a stacked row's hover group once the host has the
 * message, then the "·" before the actions that follow (Copy always does here).
 */
function DeliveredReceipt()
{
	return (
		<>
			<span aria-hidden data-testid="epitaxy-receipt-on-hover" className={`${ROW_WORDS_CLASS} pe-1.5`}>
				Delivered
			</span>
			<span
				aria-hidden
				data-testid="epitaxy-row-words-end"
				className="flex min-h-control items-center self-center pe-0.5 text-caption text-muted-as-secondary before:content-['·']"
			/>
		</>
	);
}

/**
 * The toolbar under a waiting user row. Copy and a disabled Rewind fade in on hover; `children`
 * (Send now on the head row) sit outside that group, so they show at rest. Under fizzy-lake
 * panels a stacked row's toolbar is hover-only and leads with "Delivered"; without panels it
 * stays visible behind upstream's at-rest "Unread" receipt.
 */
export function WaitingMessageActions({
	text,
	stacked = false,
	hostHasIt = false,
	onCancel,
	children,
}: {
	text: string;
	/** A waiting row after the head one, which carries no Send now. */
	stacked?: boolean;
	/** The CLI has the message (upstream's host acknowledgement), so a stacked row reads "Delivered". */
	hostHasIt?: boolean;
	/** Takes a browser-held steer back into the composer; absent once the CLI owns the text. */
	onCancel?: (() => Promise<void> | void) | undefined;
	children?: ReactNode;
})
{
	const panels = useFizzyLake("panels");
	const hoverOnly = stacked && panels;
	const unreadAtRest = stacked && !panels;
	// Upstream's waiting bar is a roving `n0` MessageActions toolbar too, with `RC`'s empty default options.
	const {ref, onFocus, onKeyDown} = useRovingToolbar();
	return (
		<div
			ref={ref}
			data-message-actions
			data-cds="MessageActions"
			data-reveal="fade"
			{...(hoverOnly
				? {}
				:
					{
						"data-always-visible": "",
					})}
			role="toolbar"
			aria-label="Message actions"
			tabIndex={-1}
			data-testid="user-message-actions"
			data-size="xs"
			className={`flex items-center select-none ${XS_BAR_SIZE} ${MESSAGE_ACTIONS_RING}`}
			onFocus={onFocus}
			onKeyDown={onKeyDown}
		>
			<RovingBarContext.Provider value>
				{unreadAtRest && <UnreadReceipt />}
				<div data-cds-reveal-on-hover className={REVEAL_ON_HOVER_CLASS}>
					{hoverOnly && hostHasIt && <DeliveredReceipt />}
					<CopyAction text={text} first={!unreadAtRest} testId={USER_COPY_TEST_ID} />
					<RewindAction message={undefined} />
					{onCancel !== undefined && <CancelEditAction onCancel={onCancel} />}
				</div>
			</RovingBarContext.Provider>
			{children}
		</div>
	);
}

/** Upstream's at-rest "Unread" receipt on a stacked waiting row without panels: the bar's first item. */
function UnreadReceipt()
{
	const tabIndex = useRovingTabIndex(true);
	return (
		<span
			data-testid="epitaxy-receipt-at-rest"
			className="text-body text-ink-muted tabular-nums flex min-h-control items-center self-center ps-[5px] epitaxy-hint-fade-in"
		>
			<ReceiptMark
				label="Unread"
				icon={<Check aria-hidden className={ICON_CLASS} />}
				className="opacity-50 hover:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100"
				tabIndex={tabIndex}
			/>
		</span>
	);
}
