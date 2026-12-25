import {type MouseEvent, useCallback, useEffect, useId, useRef, useState} from "react";

import type {QueuedPrompt} from "../lib/composer-queue";
import {useFizzyLake} from "../lib/fizzy-lake";
import {recordPickup} from "../lib/pickup-settling";
import {userHeading} from "../lib/transcript-action-targets";
import {CHAT_LIST_COLUMN_CLASS} from "../lib/transcript-width";
import {WaitingMessageActions} from "./message-actions";
import {Spinner} from "./ui/spinner";
import {PendingPromptBody} from "./message-excerpt-tiles";
import {USER_MESSAGE_CLASS} from "./user-bubble";

/** How long upstream's row announces "read" after Claude picks it up (`eD`). */
const READ_ANNOUNCEMENT_MS = 1400;

/** True for {@link READ_ANNOUNCEMENT_MS} after each pickup (`pickup` changes to a truthy value). */
function useReadAnnouncement(pickup: boolean | number): boolean
{
	const [reading, setReading] = useState(false);
	useEffect(() =>
	{
		if (pickup === false || pickup === 0) return undefined;
		setReading(true);
		const timer = setTimeout(() =>
		{
			setReading(false);
		}, READ_ANNOUNCEMENT_MS);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [pickup]);
	return reading;
}

const SEND_NOW_CLASS =
	"relative inline-flex h-5 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-r5 px-2 text-[12px]/[17px] text-ink-muted outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus transition-colors hover:bg-fill-ghost-hover hover:text-primary";

const SEND_NOW_TEST_ID = "awaiting-turn-send-now";
/** Upstream's `gI`: how long a keyboard-focused Send now that unmounted may hand focus to the next one. */
const SEND_NOW_FOCUS_HANDOFF_MS = 1000;
/** When a keyboard-focused Send now last unmounted (upstream's module-level `CO`). */
let sendNowFocusLostAt = Number.NEGATIVE_INFINITY;

/**
 * Upstream's focus handoff: when a keyboard-focused Send now unmounts, the next one mounted within
 * {@link SEND_NOW_FOCUS_HANDOFF_MS} takes focus, if it is the only one and focus fell to the body.
 */
function useSendNowFocusHandoff(): (button: HTMLButtonElement | null) => void
{
	const buttonRef = useRef<HTMLButtonElement | null>(null);
	return useCallback((button: HTMLButtonElement | null) =>
	{
		const previous = buttonRef.current;
		buttonRef.current = button;
		if (button === null)
		{
			if (previous?.matches(":focus-visible") === true) sendNowFocusLostAt = performance.now();
			return;
		}
		if (performance.now() - sendNowFocusLostAt > SEND_NOW_FOCUS_HANDOFF_MS) return;
		sendNowFocusLostAt = Number.NEGATIVE_INFINITY;
		const document = button.ownerDocument;
		const only = document.querySelectorAll(`[data-testid="${SEND_NOW_TEST_ID}"]`).length === 1;
		const active = document.activeElement;
		if (only && (active === null || active === document.body))
			button.focus(
				{
					preventScroll: true,
				},
			);
	}, []);
}

/**
 * Upstream's Send now (`Ab`): a ghost xs button, busy until the interrupt settles. A mouse click
 * hands focus to the composer instead of leaving it on a button that is about to unmount.
 */
function SendNowButton({
	onSendNow,
	onFocusComposer,
	busy,
}: {
	onSendNow: (() => Promise<void> | void) | undefined;
	onFocusComposer: (() => void) | undefined;
	busy: boolean;
})
{
	const descriptionId = useId();
	const [interrupting, setInterrupting] = useState(false);
	const sending = interrupting || busy;
	const pointerTypeRef = useRef("");
	const buttonRef = useSendNowFocusHandoff();
	const onClick = (event: MouseEvent<HTMLButtonElement>) =>
	{
		const button = event.currentTarget;
		const pointerType = pointerTypeRef.current;
		pointerTypeRef.current = "";
		if (sending) return;
		if (pointerType === "mouse" && button.ownerDocument.activeElement === button)
		{
			onFocusComposer?.();
			button.blur();
		}
		if (onSendNow === undefined) return;
		setInterrupting(true);
		void Promise.resolve(onSendNow()).finally(() =>
		{
			setInterrupting(false);
		});
	};
	return (
		<>
			<button
				ref={buttonRef}
				type="button"
				data-testid={SEND_NOW_TEST_ID}
				aria-describedby={descriptionId}
				aria-busy={sending ? true : undefined}
				aria-disabled={sending ? true : undefined}
				className={SEND_NOW_CLASS}
				onPointerDown={(event) =>
				{
					pointerTypeRef.current = event.pointerType;
				}}
				onClick={onClick}
			>
				<span data-send-now-label="" className={sending ? "opacity-0" : ""}>
					Send now
				</span>
				{sending && (
					<span className="absolute inset-0 grid place-items-center leading-[0]">
						<Spinner size="sm" label="Sending…" />
					</span>
				)}
			</button>
			<span id={descriptionId} hidden>
				Stops Claude’s current response.
			</span>
		</>
	);
}

/**
 * A prompt waiting for Claude to read it, drawn like upstream's own-composer steer row: the user
 * bubble in a `data-take-back-entry` row with an sr-only heading and "unread" status, then an
 * always-visible toolbar. Only the head (first) waiting row carries Send now.
 */
export function WaitingUserTurn({
	entryId,
	text,
	head,
	delivered = false,
	hostHasIt = false,
	onSendNow,
	sendNowBusy = false,
	onFocusComposer,
	onCancel,
	lane = "steer",
	attachmentsPending = false,
	...rest
}: {
	entryId: string;
	text: string;
	head: boolean;
	/** Upstream's `waitingLane`: a parked (usage-limit held) row reads "held" and never offers Send now. */
	lane?: "steer" | "parked";
	/** Claude picked the prompt up, so the status reads "read" briefly and then goes quiet. */
	delivered?: boolean;
	/** The CLI has the prompt (a JSONL `enqueue`): upstream's "Delivered", which a browser-held steer is not yet. */
	hostHasIt?: boolean;
	/** Stops Claude's current response so it reads this message next; absent leaves Send now inert. */
	onSendNow?: (() => Promise<void> | void) | undefined;
	/** Keeps Send now busy past its own interrupt, while the CLI has yet to take the prompt. */
	sendNowBusy?: boolean;
	/** Focuses the session composer, where a mouse click on Send now leaves focus. */
	onFocusComposer?: (() => void) | undefined;
	/** Upstream's "Cancel and edit message": only while the browser holds the text, never once the CLI does. */
	onCancel?: (() => Promise<void> | void) | undefined;
	/** The prompt's send to the pane is still in flight, so its attachments strip pulses. */
	attachmentsPending?: boolean;
	"data-perf-pending-prompt"?: string;
})
{
	const heading = userHeading(text);
	const reading = useReadAnnouncement(delivered);
	const panels = useFizzyLake("panels");
	// Upstream `qv`: under panels a stacked row the host acknowledged reads "Delivered".
	let waitingStatus = panels && !head && hostHasIt ? "Delivered" : "unread";
	// Upstream c59c32499 `us`: a parked row is held, not unread.
	if (lane === "parked") waitingStatus = "held";
	return (
		<div className="group/msg flex w-full justify-start items-start gap-1" data-take-back-entry={entryId} {...rest}>
			{heading !== null && <h2 className="sr-only select-none">{heading}</h2>}
			<span role="status" className="sr-only">
				{delivered ? (reading ? "read" : "") : waitingStatus}
			</span>
			<div className={USER_MESSAGE_CLASS}>
				<PendingPromptBody prompt={text} pending={attachmentsPending} />
				<WaitingMessageActions text={text} stacked={!head} hostHasIt={hostHasIt} onCancel={onCancel}>
					{head && lane !== "parked" && (
						<SendNowButton onSendNow={onSendNow} onFocusComposer={onFocusComposer} busy={sendNowBusy} />
					)}
				</WaitingMessageActions>
			</div>
		</div>
	);
}

/**
 * The local waiting row unmounts once the CLI writes the prompt into the transcript, so this
 * live region, mounted for as long as the session runs, carries upstream's brief "read" after a
 * waiting prompt leaves the CLI's queue.
 */
export function WaitingPickupStatus({
	waiting,
}: {
	waiting: readonly
	{
		id: string;
		text: string;
	}[];
})
{
	const previousRef = useRef(waiting);
	const [pickups, setPickups] = useState(0);
	useEffect(() =>
	{
		const previous = previousRef.current;
		previousRef.current = waiting;
		const left = previous.filter((entry) => !waiting.some((next) => next.id === entry.id));
		if (left.length === 0) return;
		// The transcript row each one becomes settles from this pickup.
		for (const entry of left) recordPickup(entry.text);
		setPickups((count) => count + 1);
	}, [waiting]);
	// One span for the session's life: a live region mounted with its text in it may go unannounced.
	const reading = useReadAnnouncement(pickups);
	return (
		<span role="status" className="sr-only" data-waiting-pickup-status="">
			{reading ? "read" : ""}
		</span>
	);
}

/**
 * The prompt just typed into the live pane, bridging the moment before the CLI writes it to the
 * JSONL. It waits like any steer, so it is the head waiting row.
 */
export function OptimisticWaitingTurn({
	prompt,
	onSendNow,
	onFocusComposer,
}: {
	prompt: string;
	onSendNow: (() => Promise<void> | void) | undefined;
	onFocusComposer?: (() => void) | undefined;
})
{
	return (
		<div className={`${CHAT_LIST_COLUMN_CLASS} flex flex-col gap-2 pb-[var(--chat-turn-gap)]`}>
			<WaitingUserTurn
				entryId="optimistic"
				text={prompt}
				head
				attachmentsPending
				onSendNow={onSendNow}
				onFocusComposer={onFocusComposer}
				data-perf-pending-prompt=""
			/>
		</div>
	);
}

/**
 * Steers (Enter while working) the browser still holds, as when a pane dialog keeps them from being
 * typed in: upstream draws steers as waiting rows in the transcript, never in the queue band.
 * `head` is false when an earlier waiting row already carries Send now.
 */
export function HeldSteerTurns({
	items,
	head,
	onSendNow,
	onCancel,
	onFocusComposer,
}: {
	items: readonly QueuedPrompt[];
	head: boolean;
	/** Sends this steer next, interrupting the running turn; settles with the interrupt. */
	onSendNow: (id: string) => Promise<void>;
	/** Takes this steer out of the queue and back into the composer. */
	onCancel: (item: QueuedPrompt) => void;
	onFocusComposer?: (() => void) | undefined;
})
{
	if (items.length === 0) return null;
	return (
		<div className={`${CHAT_LIST_COLUMN_CLASS} flex flex-col gap-2 pb-[var(--chat-turn-gap)]`}>
			{items.map((item, index) => (
				<WaitingUserTurn
					key={item.id}
					entryId={item.id}
					text={item.text}
					head={head && index === 0}
					onSendNow={async () =>
					{
						await onSendNow(item.id);
					}}
					onCancel={() =>
					{
						onCancel(item);
					}}
					onFocusComposer={onFocusComposer}
				/>
			))}
		</div>
	);
}

/**
 * Upstream's transcript variant of the parked lane (`ie` with `inTranscript`): messages held for the usage limit draw
 * as waiting rows on the `parked` lane, after the steers. They read "held", carry no Send now (Send anyway lives in the
 * limit band), and Cancel and edit takes one back into the composer.
 */
export function ParkedWaitingTurns({
	items,
	onCancel,
}: {
	items: readonly QueuedPrompt[];
	onCancel: (item: QueuedPrompt) => void;
})
{
	if (items.length === 0) return null;
	return (
		<div className={`${CHAT_LIST_COLUMN_CLASS} flex flex-col gap-2 pb-[var(--chat-turn-gap)]`}>
			{items.map((item) => (
				<WaitingUserTurn
					key={item.id}
					entryId={item.id}
					text={item.text}
					head={false}
					lane="parked"
					onCancel={() =>
					{
						onCancel(item);
					}}
				/>
			))}
		</div>
	);
}
