import {X} from "lucide-react";
import {useCallback, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode} from "react";
import {isCoarsePointer} from "../lib/editor-refocus-guard";
import {CHAT_LIST_COLUMN_CLASS} from "../lib/transcript-width";
import {useRovingToolbar} from "../lib/use-roving-toolbar";
import {shimmerPhaseDelay} from "../lib/shimmer";
import {ShimmerText} from "./shimmer-text";
import {Icon} from "./ui/icon";
import {MESSAGE_ACTIONS_RING, XS_BAR_SIZE_NOWRAP} from "./ui/toolbar-focus-ring";
import {PendingPromptBody} from "./message-excerpt-tiles";
import {USER_MESSAGE_CLASS} from "./user-bubble";

/**
 * The prompt whose POST to the live pane is still in flight, drawn like upstream's user row with
 * `deliveryStatus:"sending"`: dimmed, no toolbar, and a "Sending…" status under the bubble.
 */
export function SendingUserRow({prompt}: {prompt: string})
{
	return (
		<PendingUserRowShell
			prompt={prompt}
			rowClass="opacity-60 contrast-more:opacity-80 transition-opacity duration-200 ease-[cubic-bezier(.4,0,.2,1)] motion-reduce:transition-none"
			deliveryStatus="sending"
		>
			<div className="-mt-[8px] flex items-center gap-[3px]">
				<span
					role="status"
					className="flex items-center gap-[3px] text-[12px] leading-none text-secondary comfortable:text-[13px]"
				>
					Sending…
				</span>
			</div>
		</PendingUserRowShell>
	);
}

/**
 * A prompt the session had no live pane to take, drawn like upstream's `heldForHost` user row:
 * "Waiting to deliver to {host}…" under the bubble, with an X that withdraws it into the composer.
 */
export function HeldUserRow({
	prompt,
	reconnecting,
	onWithdraw,
}: {
	prompt: string;
	reconnecting: boolean;
	onWithdraw: () => void;
})
{
	const {ref, onFocus, onKeyDown} = useRovingToolbar();
	return (
		<PendingUserRowShell prompt={prompt} rowClass="" deliveryStatus="held">
			{/* Upstream's `tE`: an always-visible MessageActions toolbar whose X sits at the end under a right-hand bubble. */}
			<div
				ref={ref}
				onFocus={onFocus}
				onKeyDown={onKeyDown}
				data-cds="MessageActions"
				data-reveal="fade"
				data-always-visible=""
				data-size="xs"
				role="toolbar"
				aria-label="Message actions"
				tabIndex={-1}
				className={`flex items-center select-none ${MESSAGE_ACTIONS_RING} ${XS_BAR_SIZE_NOWRAP}`}
			>
				<span
					data-testid="epitaxy-held-for-host"
					className="flex min-h-[20px] items-center text-[12px] leading-[15px] text-secondary pe-[4px] comfortable:min-h-[24px] comfortable:text-[13px] comfortable:leading-[17px] comfortable:pe-[6px]"
				>
					<HeldShimmer key={String(reconnecting)} sweeps={reconnecting}>
						{reconnecting
							? "Waiting for the terminal to reconnect…"
							: "Waiting to deliver to the terminal…"}
					</HeldShimmer>
				</span>
				<button
					type="button"
					aria-label="Withdraw message"
					className="inline-flex size-5 comfortable:size-6 touch:size-8 shrink-0 items-center justify-center rounded-r4 comfortable:rounded-r5 text-secondary hover:text-primary"
					onMouseDown={(event) =>
					{
						// Upstream `xi`: the click leaves focus where it was.
						event.preventDefault();
					}}
					onClick={onWithdraw}
				>
					<X size={12} aria-hidden="true" />
				</button>
			</div>
		</PendingUserRowShell>
	);
}

/**
 * A durable send the pane refused, drawn like upstream's `failedSend` user row: the bubble stays with a
 * danger "Not delivered · {time}" footer and ghost Retry / Discard buttons, and no message toolbar.
 */
export function FailedUserRow({
	prompt,
	sentAt,
	onRetry,
	onDiscard,
	onFocusComposer,
}: {
	prompt: string;
	sentAt: string | undefined;
	onRetry: () => void;
	onDiscard: () => void;
	onFocusComposer?: (() => void) | undefined;
})
{
	const {ref, onKeyDownCapture, onClickCapture} = useKeyboardRemovalFocusReturn(onFocusComposer);
	return (
		<PendingUserRowShell prompt={prompt} rowClass="" deliveryStatus="failed">
			<div ref={ref} data-testid="epitaxy-failed-send" className="flex items-center gap-1 pt-[4px]">
				<span className="flex items-center gap-[3px] text-[12px] leading-[15px] text-danger comfortable:text-[13px] comfortable:leading-[17px]">
					<Icon name="Warning" size="xs" />
					{sentAt === undefined ? "Not delivered" : `Not delivered · ${sentAt}`}
				</span>
				{/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- upstream's capture listeners only note how Retry / Discard were pressed */}
				<span
					className="contents"
					data-transcript-keeps-pin=""
					onKeyDownCapture={onKeyDownCapture}
					onClickCapture={onClickCapture}
				>
					<button type="button" className={FAILED_ACTION_CLASS} onMouseDown={keepFocus} onClick={onRetry}>
						Retry
					</button>
					<button type="button" className={FAILED_ACTION_CLASS} onMouseDown={keepFocus} onClick={onDiscard}>
						Discard
					</button>
				</span>
			</div>
		</PendingUserRowShell>
	);
}

/** Upstream cds Button `variant="ghost" size="xxs"` (data-step 1: 20px high, 5px radius, 12px/17px, 0 6px). */
const FAILED_ACTION_CLASS =
	"relative inline-flex h-5 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-r4 whitespace-nowrap select-none px-1.5 font-control-regular text-[12px] leading-[17px] text-primary hover:bg-fill-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";

type PressIntent = false | "key" | "screen reader";

/**
 * Upstream's `Fe` + `Ie` pair (cc53c8e71): the keeps-pin span's onClickCapture notes a keyboard or
 * screen-reader press, and if the footer then unmounts with focus fallen to the body, focus goes to the
 * composer instead of being stranded. A press that leaves the row in place disarms on the next task.
 */
function useKeyboardRemovalFocusReturn(focusComposer: (() => void) | undefined)
{
	const footerRef = useRef<HTMLDivElement | null>(null);
	const intentRef = useRef<PressIntent>(false);
	const keyedRef = useRef(false);
	const focusComposerRef = useRef(focusComposer);
	focusComposerRef.current = focusComposer;
	const ref = useCallback((footer: HTMLDivElement | null) =>
	{
		const removed = footerRef.current;
		footerRef.current = footer;
		if (footer !== null || removed === null || intentRef.current === false) return;
		const intent = intentRef.current;
		const document = removed.ownerDocument;
		queueMicrotask(() =>
		{
			if (!focusFellToBody(document)) return;
			// Upstream's `m`: a screen-reader press refocuses only where focus won't raise a touch keyboard.
			if (intent !== "key" && isCoarsePointer()) return;
			focusComposerRef.current?.();
		});
	}, []);
	const onKeyDownCapture = useCallback((event: KeyboardEvent) =>
	{
		if (event.key === "Enter" || event.key === " ") keyedRef.current = true;
	}, []);
	const onClickCapture = useCallback((event: MouseEvent) =>
	{
		const pressed = isKeyboardClick(event.nativeEvent) || isScreenReaderClick(event.nativeEvent);
		intentRef.current = pressed && (keyedRef.current ? "key" : "screen reader");
		if (!pressed) return;
		const view = event.currentTarget.ownerDocument.defaultView;
		view?.setTimeout(() =>
		{
			const footer = footerRef.current;
			if (footer === null || focusFellToBody(footer.ownerDocument)) return;
			if (footer.querySelector('[aria-busy="true"]') !== null) return;
			intentRef.current = false;
		});
	}, []);
	return {
		ref,
		onKeyDownCapture,
		onClickCapture,
	};
}

/** Upstream's keyboard click: no press count and no pointer behind it. */
function isKeyboardClick(event: globalThis.MouseEvent): boolean
{
	const {pointerType} = event as Partial<PointerEvent>;
	return event.detail === 0 && (pointerType === undefined || pointerType === "");
}

/** Upstream's screen-reader click: a synthetic primary mouse click with no input device behind it. */
function isScreenReaderClick(event: globalThis.MouseEvent): boolean
{
	return (
		event.type === "click" &&
		event.button === 0 &&
		event.buttons === 1 &&
		"pointerType" in event &&
		event.pointerType === "mouse" &&
		"sourceCapabilities" in event &&
		event.sourceCapabilities === null
	);
}

function focusFellToBody(document: Document): boolean
{
	const active = document.activeElement;
	return active === null || active === document.body;
}

/** Upstream `xi`: the click leaves focus where it was. */
function keepFocus(event: MouseEvent): void
{
	event.preventDefault();
}

/** Upstream's `$T`: the held text in a secondary shimmer that sweeps only while reconnecting, in phase with the rest. */
function HeldShimmer({sweeps, children}: {sweeps: boolean; children: ReactNode})
{
	const [delay] = useState(shimmerPhaseDelay);
	return (
		<ShimmerText variant="secondary" active={sweeps} delay={delay}>
			{children}
		</ShimmerText>
	);
}

function PendingUserRowShell({
	prompt,
	rowClass,
	deliveryStatus,
	children,
}: {
	prompt: string;
	rowClass: string;
	deliveryStatus: "sending" | "held" | "failed";
	children: ReactNode;
})
{
	return (
		<div className={`${CHAT_LIST_COLUMN_CLASS} flex flex-col gap-2 pb-[var(--chat-turn-gap)]`}>
			<div
				className={`group/msg flex w-full justify-end${rowClass === "" ? "" : ` ${rowClass}`}`}
				data-delivery-status={deliveryStatus}
			>
				<div className={USER_MESSAGE_CLASS} data-perf-pending-prompt="">
					<PendingPromptBody prompt={prompt} pending={deliveryStatus === "sending"} />
					{children}
				</div>
			</div>
		</div>
	);
}
