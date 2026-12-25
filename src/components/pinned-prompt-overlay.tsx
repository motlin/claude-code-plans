import {useQueryClient} from "@tanstack/react-query";
import
{
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
	type MouseEvent as ReactMouseEvent,
	type ReactNode,
	type RefObject,
	type WheelEvent as ReactWheelEvent,
} from "react";
import {fetchEarlierTranscript} from "../lib/api/sessions";
import {isFindActive, subscribeFindActive} from "../lib/find-in-page/store";
import {firstPastLine} from "../lib/first-past-line";
import {forwardWheel} from "../lib/forward-wheel";
import
{
	PINNED_PROMPT_PAD,
	pinnedCopyVisible,
	pinnedPromptRoom,
	pinnedTurnPrompt,
	type PinnedPromptContent,
} from "../lib/pinned-prompt";
import {TOUCH_QUERY} from "../lib/touch-reveal";
import {CHAT_LIST_COLUMN_CLASS} from "../lib/transcript-width";
import {CARD_BODY_CLASS, CARD_CLASS} from "./attachment-tile-classes";
import {MessageReplyQuote} from "./message-reply-quote";
import styles from "./pinned-prompt.module.css";
import {UserPromptText} from "./slash-command-chip";
import {USER_BUBBLE_CLASS, USER_MESSAGE_CLASS} from "./user-bubble";

/** A user prompt in the transcript, which the Focus view may pin while its turn is read. */
export interface PinnedPromptCandidate
{
	key: string;
	index: number;
	/** What the copy shows, or null for a blank prompt, whose turn pins nothing. */
	content: PinnedPromptContent | null;
	/** False for a prompt that joined a turn already under way: the prompt that opened it stays pinned. */
	opensTurn: boolean;
}

/** Where the last detection found things, for the copy to place itself by. */
interface Placement
{
	key: string | undefined;
	top: number;
	isFree: boolean;
	/** Keyboard focus moved more recently than the reader scrolled. */
	focusLanded: boolean;
	/** The bottom of the pinned prompt's own bubble, which the copy waits for. */
	bubbleEnd: number;
	nextTop: number;
}

type Place = (placement: Placement) => void;

const ROOM_ATTR = "data-pinned-prompt-room";
const END_PROPERTY = "--epitaxy-sticky-prompt-end";
/** Upstream `Ee`, narrowed to the cards drawn here: what the reader must act on is never covered. */
const BLOCKING_CARDS = "[data-approval-card-root], [data-approval-prompt]:not(.contents)";
/** A prompt still waiting in the queue, which pushes the copy up like the next prompt does. */
const WAITING_PROMPT = "[data-take-back-entry]:not([data-row-gap])";
const EDITABLE =
	'input, textarea, select, :is([contenteditable], [data-text-editor]):not([contenteditable="false"], [data-text-editor][data-read-only])';
const SCROLL_KEYS = /^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/;
/** A scroll this soon after a key, wheel or touch is the reader's own. */
const READER_SCROLL_MS = 300;
/** Upstream `Wa`: how long the turn's prompt stays missing before the page above is asked for. */
const EARLIER_PAGE_DELAY_MS = 120;
/** Upstream `Wa`: the most pages one search for a turn's prompt loads. */
const MAX_EARLIER_PAGES = 10;
/** Upstream `Ua`: the pages each session has loaded in search of the prompt of the turn being read. */
const earlierPagesLoaded = new Map<string, number>();

/** Upstream `Na`: the element overlaps the band between two viewport heights. */
function overlapsBand(element: Element, top: number, bottom: number): boolean
{
	const box = element.getBoundingClientRect();
	return box.top < bottom && box.bottom > top;
}

function rowIndex(row: Element): number
{
	return Number(row.getAttribute("data-transcript-entry-index"));
}

/** Upstream `Ga`'s detection: the prompt to pin, the room for it, and what surrounds the band. */
function detect(
	scroller: HTMLElement,
	candidates: readonly PinnedPromptCandidate[],
	findActive: boolean,
): Omit<Placement, "focusLanded"> &
{
	room: number;
	/** The prompt that opened the turn being read is loaded, whether or not it has anything to pin. */
	foundPrompt: boolean;
	/** There is room for the turn's prompt, but it lies before the loaded records. */
	missesPrompt: boolean;
}
{
	// The session header sits above the scroller, so nothing covers its top edge.
	const {top} = scroller.getBoundingClientRect();
	const line = top + PINNED_PROMPT_PAD;
	const rows = [...scroller.querySelectorAll("[data-transcript-entry-index]")];
	const anchor = firstPastLine(rows, line);
	const anchorIndex = anchor === undefined ? -1 : rowIndex(anchor);
	const byIndex = new Map(candidates.map((candidate) => [candidate.index, candidate]));
	const bubble =
		anchor !== undefined && byIndex.has(anchorIndex)
			? (
					anchor.querySelector(".cds-user-message-body")?.closest('[data-cds="UserMessage"] > div') ?? anchor
				).getBoundingClientRect()
			: null;
	const {pinned, next} = pinnedTurnPrompt(
		{
			prompts: candidates.map(({index}) => index),
			anchorIndex,
			anchorBubblePartlyAbove: bubble !== null && bubble.top < line - 1,
			opensTurn: (index) => byIndex.get(index)?.opensTurn === true,
		},
	);
	const pinnedPrompt = pinned === undefined ? undefined : byIndex.get(pinned);
	const room = pinnedPromptRoom(
		{
			lineHeight: Number.parseFloat(getComputedStyle(scroller).lineHeight),
			usableHeight: scroller.clientHeight,
			coarse: window.matchMedia(TOUCH_QUERY).matches,
		},
	);
	const lastPrompt = candidates.at(-1)?.index ?? -1;
	const nextRow = rows.find((row) =>
		next === undefined
			? rowIndex(row) > lastPrompt && row.querySelector(WAITING_PROMPT) !== null
			: rowIndex(row) === next,
	);
	return {
		key: pinnedPrompt?.content == null ? undefined : pinnedPrompt.key,
		top,
		room,
		foundPrompt: pinned !== undefined,
		missesPrompt: room > 0 && pinned === undefined && anchorIndex >= 0 && next !== anchorIndex,
		isFree:
			room > 0 &&
			!findActive &&
			![...scroller.querySelectorAll(BLOCKING_CARDS)].some((card) => overlapsBand(card, top, line + room)),
		bubbleEnd:
			bubble === null || next === anchorIndex
				? Number.NEGATIVE_INFINITY
				: pinned === anchorIndex
					? bubble.bottom
					: Number.POSITIVE_INFINITY,
		nextTop: nextRow?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY,
	};
}

/** Whether the copy would hide the element the keyboard is on: an editor always, anything else until the reader scrolls. */
function coversFocus(scroller: HTMLElement, top: number, bottom: number, focusLanded: boolean): boolean
{
	const focused = scroller.ownerDocument.activeElement;
	if (focused === null || focused === scroller || !scroller.contains(focused)) return false;
	if (!focused.matches(":focus-visible") || !overlapsBand(focused, top, bottom)) return false;
	if (focused.matches(EDITABLE)) return true;
	const box = focused.getBoundingClientRect();
	return focusLanded && (box.top >= top - 1 || box.bottom <= bottom);
}

/** Upstream `Ia`: a press on the copy leaves focus where it is, unless another tile holds it. */
function keepFocus(event: ReactMouseEvent<HTMLElement>): void
{
	const tile = event.currentTarget.closest("[data-session-tile]");
	const focusedTile = event.currentTarget.ownerDocument.activeElement?.closest("[data-session-tile]");
	if (focusedTile != null && focusedTile !== tile) return;
	event.preventDefault();
}

/**
 * Upstream c0b85942d `Ga`: in the Focus view, the prompt that opened the turn being read stays pinned over the
 * transcript's top, in place of the sticky prompt bubble. While it is mounted the scroller says how much room the copy
 * takes, which globals.css turns into landing room for keyboard and find jumps.
 */
export function PinnedPromptOverlay({
	candidates,
	scroller: getScroller,
	scrollKey,
	sessionId,
	hasEarlier,
	oldestKey,
	scrollToEntry,
}: {
	candidates: readonly PinnedPromptCandidate[];
	scroller: () => Element | null;
	/** A new key re-runs detection from scratch. */
	scrollKey: string;
	sessionId: string;
	/** Records before the loaded ones are still on the server. */
	hasEarlier: boolean;
	/** The first loaded entry, which changes as an earlier page lands. */
	oldestKey: string | undefined;
	scrollToEntry: (index: number, behavior: ScrollBehavior) => void;
})
{
	const [pinnedKey, setPinnedKey] = useState<string>();
	const [needsEarlier, setNeedsEarlier] = useState(false);
	const findActive = useSyncExternalStore(subscribeFindActive, isFindActive, () => false);
	const latest = useRef(
		{
			candidates,
			findActive,
			getScroller,
			sessionId,
		},
	);
	latest.current =
	{
		candidates,
		findActive,
		getScroller,
		sessionId,
	};
	const placeRef = useRef<Place | null>(null);
	const measureRef = useRef<(() => void) | null>(null);

	useLayoutEffect(() =>
	{
		const scroller = latest.current.getScroller();
		if (!(scroller instanceof HTMLElement)) return undefined;
		const region = scroller.closest<HTMLElement>("[data-epitaxy-transcript-region]") ?? scroller;
		let frame = 0;
		let focusLanded = true;
		let readerInputAt = Number.NEGATIVE_INFINITY;
		let mouseDown = false;

		const measure = () =>
		{
			cancelAnimationFrame(frame);
			frame = 0;
			if (scroller.offsetParent === null)
			{
				setNeedsEarlier(false);
				return;
			}
			const {room, foundPrompt, missesPrompt, ...placement} = detect(
				scroller,
				latest.current.candidates,
				latest.current.findActive,
			);
			placeRef.current?.(
				{
					...placement,
					focusLanded,
				},
			);
			if (scroller.getAttribute(ROOM_ATTR) !== String(room)) scroller.setAttribute(ROOM_ATTR, String(room));
			const end = placement.isFree && placement.key !== undefined ? `${PINNED_PROMPT_PAD + room}px` : "";
			if (region.style.getPropertyValue(END_PROPERTY) !== end) region.style.setProperty(END_PROPERTY, end);
			setPinnedKey(placement.key);
			if (foundPrompt) earlierPagesLoaded.delete(latest.current.sessionId);
			setNeedsEarlier(missesPrompt && !mouseDown && !document.hidden);
		};
		const schedule = () =>
		{
			frame ||= requestAnimationFrame(measure);
		};

		const listeners = new AbortController();
		const passive =
		{
			passive: true,
			signal: listeners.signal,
		};
		const capture =
		{
			...passive,
			capture: true,
		};
		const noteReaderInput = (event: Event) =>
		{
			readerInputAt = event.timeStamp;
		};
		scroller.addEventListener(
			"keydown",
			(event) =>
			{
				if (SCROLL_KEYS.test(event.key)) noteReaderInput(event);
			},
			capture,
		);
		scroller.addEventListener("wheel", noteReaderInput, capture);
		scroller.addEventListener("touchmove", noteReaderInput, capture);
		scroller.addEventListener(
			"focusin",
			() =>
			{
				focusLanded = true;
				readerInputAt = Number.NEGATIVE_INFINITY;
				schedule();
			},
			passive,
		);
		scroller.addEventListener("focusout", schedule, passive);
		scroller.addEventListener(
			"scroll",
			(event) =>
			{
				if (mouseDown || event.timeStamp - readerInputAt < READER_SCROLL_MS) focusLanded = false;
				schedule();
			},
			passive,
		);
		scroller.addEventListener(
			"mousedown",
			() =>
			{
				mouseDown = true;
				schedule();
			},
			capture,
		);
		for (const type of ["mouseup", "dragend", "contextmenu", "blur"])
		{
			window.addEventListener(
				type,
				(event) =>
				{
					// An element's blur passes through the window too; only the window's own ends a drag.
					if (type === "blur" && event.target !== window) return;
					mouseDown = false;
					schedule();
				},
				capture,
			);
		}
		document.addEventListener("visibilitychange", measure, passive);
		const observer = new ResizeObserver(schedule);
		for (const element of [scroller, ...scroller.children]) observer.observe(element);
		measureRef.current = measure;
		measure();
		return () =>
		{
			listeners.abort();
			observer.disconnect();
			cancelAnimationFrame(frame);
			measureRef.current = null;
			scroller.removeAttribute(ROOM_ATTR);
			region.style.removeProperty(END_PROPERTY);
			setPinnedKey(undefined);
			setNeedsEarlier(false);
		};
	}, [scrollKey]);

	const pinned = candidates.find(({key}) => key === pinnedKey);
	const pinnedContent = pinned?.content ?? null;
	const lostPinned = pinnedKey !== undefined && pinnedContent === null;
	useLayoutEffect(() =>
	{
		measureRef.current?.();
	}, [findActive, lostPinned]);

	if (pinned === undefined || pinnedContent === null)
	{
		return needsEarlier && hasEarlier ? <EarlierPromptLoader sessionId={sessionId} oldestKey={oldestKey} /> : null;
	}
	return (
		<PinnedPromptCopy
			key={pinned.key}
			promptKey={pinned.key}
			content={pinnedContent}
			placeRef={placeRef}
			measureRef={measureRef}
			scroller={getScroller}
			onOpen={() =>
			{
				scrollToEntry(pinned.index, "smooth");
			}}
		/>
	);
}

/**
 * Upstream c0b85942d `Wa`: mounted while the prompt of the turn being read is not loaded, it silently pages back until
 * the prompt turns up, a page fails, or it has loaded its fill.
 */
function EarlierPromptLoader({sessionId, oldestKey}: {sessionId: string; oldestKey: string | undefined})
{
	const queryClient = useQueryClient();
	const [isLoading, setIsLoading] = useState(false);

	useEffect(() =>
	{
		if (isLoading) return undefined;
		const timer = setTimeout(() =>
		{
			const loaded = earlierPagesLoaded.get(sessionId) ?? 0;
			if (loaded >= MAX_EARLIER_PAGES) return;
			earlierPagesLoaded.set(sessionId, loaded + 1);
			setIsLoading(true);
			fetchEarlierTranscript(queryClient, sessionId)
				.catch(() =>
				{
					earlierPagesLoaded.set(sessionId, MAX_EARLIER_PAGES);
				})
				.finally(() =>
				{
					setIsLoading(false);
				});
		}, EARLIER_PAGE_DELAY_MS);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [queryClient, sessionId, oldestKey, isLoading]);

	return null;
}

const NAMES_CLASS = "text-prose whitespace-pre-wrap [overflow-wrap:anywhere] text-pretty";
/** Upstream `Ba`: the copy shows at most this many pictures. */
const MAX_IMAGES = 3;
const NAME_LIST = new Intl.ListFormat(
	"en",
	{
		type: "unit",
	},
);

/**
 * Upstream c0b85942d `Ba`: a prompt with only attachments as its first pictures, or as their names once none of them
 * load. The transcript keeps no name for a pasted picture, and nothing at all to call a document by.
 */
function PinnedAttachments({images}: {images: readonly string[]})
{
	const [failed, setFailed] = useState<readonly number[]>([]);
	const shown = [...images.entries()].filter(([index]) => !failed.includes(index)).slice(0, MAX_IMAGES);
	if (shown.length === 0)
	{
		return (
			<p dir="auto" className={NAMES_CLASS}>
				{NAME_LIST.format(images.map(() => "[Image]")) || "…"}
			</p>
		);
	}
	return (
		<div className="flex h-[3lh] gap-sm">
			{shown.map(([index, src]) => (
				<img
					key={index}
					alt=""
					src={src}
					className={`${styles["image"]} h-full w-auto rounded border object-cover`}
					onError={() =>
					{
						setFailed((before) => [...before, index]);
					}}
				/>
			))}
		</div>
	);
}

function PinnedWords({content}: {content: PinnedPromptContent})
{
	if (content.kind === "answer") return <p className={`${NAMES_CLASS} text-secondary`}>{content.text}</p>;
	if (content.kind === "attachments") return <PinnedAttachments images={content.images} />;
	if (content.kind === "quotes")
	{
		return content.lines.map((line, index) => (
			// oxlint-disable-next-line react/no-array-index-key -- quotes have no identity beyond their order in the prompt
			<MessageReplyQuote key={index} text={line} />
		));
	}
	return (
		<>
			{content.pieces.map(({kind, text}, index) =>
				kind === "quote" ? (
					// oxlint-disable-next-line react/no-array-index-key -- pieces have no identity beyond their order in the prompt
					<MessageReplyQuote key={index} text={text} />
				) : (
					// oxlint-disable-next-line react/no-array-index-key -- pieces have no identity beyond their order in the prompt
					<UserPromptText key={index} text={text} leading={index === 0} derived={false} nonInteractive />
				),
			)}
			{content.pastes !== null && (
				<div className="-mt-2 text-secondary">
					<UserPromptText text={content.pastes} leading={false} derived={false} nonInteractive />
				</div>
			)}
		</>
	);
}

/** Upstream `at` and `La`: the user's own bubble, or for a card's answer a small outlined card. */
function PinnedShell({kind, children}: {kind: PinnedPromptContent["kind"]; children: ReactNode})
{
	if (kind === "answer")
	{
		return (
			<div className="mx-px">
				<div data-cds="Card" data-size="xs" className={CARD_CLASS}>
					<span
						aria-hidden="true"
						className="cds-card-fill pointer-events-none absolute inset-0 -z-[1] m-0 rounded-[inherit] bg-surface-1"
					/>
					<div data-cds-card-body="" className={CARD_BODY_CLASS}>
						<div data-size="base" className="flex gap-sm text-primary">
							{children}
						</div>
					</div>
				</div>
			</div>
		);
	}
	return (
		<div data-cds="UserMessage" className={USER_MESSAGE_CLASS}>
			<div className={USER_BUBBLE_CLASS}>
				{children}
				<span className={`${styles["bubbleBacking"]} absolute inset-0 -z-1 rounded-card`} />
			</div>
		</div>
	);
}

function contentWords(content: PinnedPromptContent): string
{
	if (content.kind === "attachments") return "";
	if (content.kind === "quotes") return content.lines.join("\n");
	return content.kind === "prose" ? content.pieces.map(({text}) => text).join("\n") : content.text;
}

/**
 * Upstream c0b85942d `Ha`: the copy, up to three lines of the prompt in its own bubble. Every frame places it straight
 * on the DOM. It is a visual repeat, so the accessibility tree, find, selection and print all pass over it.
 */
function PinnedPromptCopy({
	promptKey,
	content,
	placeRef,
	measureRef,
	scroller: getScroller,
	onOpen,
}: {
	promptKey: string;
	content: PinnedPromptContent;
	placeRef: RefObject<Place | null>;
	measureRef: RefObject<(() => void) | null>;
	scroller: () => Element | null;
	onOpen: () => void;
})
{
	const [folded, setFolded] = useState(false);
	// The transcript rebuilds `content` as it grows, but a prompt's words only change with an edit, its pictures never.
	const words = contentWords(content);
	const rootRef = useRef<HTMLDivElement>(null);
	const groundRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const wordsRef = useRef<HTMLDivElement>(null);
	const getScrollerRef = useRef(getScroller);
	getScrollerRef.current = getScroller;

	useLayoutEffect(() =>
	{
		const [root, ground, placed, box] = [rootRef.current, groundRef.current, contentRef.current, wordsRef.current];
		const scroller = getScrollerRef.current();
		if (!root || !ground || !placed || !box || !(scroller instanceof HTMLElement)) return undefined;
		let height = 0;
		const place: Place = ({key, focusLanded, ...placement}) =>
		{
			if (key !== promptKey) return;
			const {visible, shift} = pinnedCopyVisible(
				{
					...placement,
					height,
				},
			);
			const shown = visible && !coversFocus(scroller, placement.top, placement.top + height, focusLanded);
			ground.style.bottom = `${-shift}px`;
			placed.style.translate = `0 ${shift}px`;
			root.style.visibility = shown ? "visible" : "";
		};
		const resize = () =>
		{
			height = root.offsetHeight;
			setFolded(box.scrollHeight > box.clientHeight + 1);
			measureRef.current?.();
		};
		placeRef.current = place;
		resize();
		const observer = new ResizeObserver(resize);
		for (const element of [root, ...box.children]) observer.observe(element);
		return () =>
		{
			observer.disconnect();
			placeRef.current = null;
		};
	}, [promptKey, words, placeRef, measureRef]);

	const onWheel = (event: ReactWheelEvent<HTMLDivElement>) =>
	{
		const scroller = getScroller();
		if (!scroller || event.ctrlKey) return;
		forwardWheel(scroller, event);
	};

	return (
		<div
			ref={rootRef}
			aria-hidden="true"
			data-find-omitted=""
			data-pinned-prompt=""
			className="pointer-events-none invisible absolute inset-x-0 top-0 select-none print:hidden"
			style={
			{
				zIndex: 10,
			}}
		>
			<div ref={groundRef} className={`${styles["ground"]} absolute inset-x-3 top-0`}>
				<div data-pinned-prompt-ground="" className="absolute inset-0" />
				<div data-pinned-prompt-fill="" className="absolute inset-0" />
			</div>
			{/* Upstream's cover above the band hides the strip under its title bar; the header here is outside the scroller. */}
			<div
				className={`${styles["clip"]} overflow-hidden [scrollbar-gutter:stable_both-edges] [scrollbar-width:thin]`}
			>
				<div ref={contentRef}>
					<div className={`epitaxy-transcript-typography ${CHAT_LIST_COLUMN_CLASS} ${styles["band"]}`}>
						<div
							role="presentation"
							className="pointer-events-auto"
							style={
							{
								paddingTop: PINNED_PROMPT_PAD,
							}}
							onMouseDown={keepFocus}
							onWheel={onWheel}
						>
							<PinnedShell kind={content.kind}>
								<div
									ref={wordsRef}
									inert
									data-folded={folded}
									className={`${styles["words"]} grid max-h-[3lh] min-w-0 grid-cols-1 gap-2 overflow-hidden text-prose`}
								>
									<PinnedWords content={content} />
								</div>
								<span role="presentation" className="absolute inset-0 rounded-card" onClick={onOpen} />
							</PinnedShell>
						</div>
					</div>
					<div
						className={`page-fade-t-soft ${styles["fade"]} ${styles["whileSolid"]}`}
						style={
						{
							height: PINNED_PROMPT_PAD,
						}}
					/>
				</div>
			</div>
		</div>
	);
}
