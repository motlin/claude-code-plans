import
{
	type ClipboardEvent,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {createPortal} from "react-dom";

import {px, stickyFooterOf} from "../lib/approval-conversation-cap";
import {findTextRange} from "../lib/find-text-range";
import {bandRects, mergeBandRects} from "../lib/selection-band";
import {CommentEditor} from "./comment-editor";
import {findScrollContainer} from "./scroll-container";
import {FORCED_COLORS_BORDER_CLASS} from "./ui/popover-surface";

const CARD_WIDTH = 320;
const GAP = 8;
const MARGIN = 8;
/** Upstream `K`'s room over the composer dock: the 36px scroll-to-bottom pill and its 20px gap. */
const DOCK_CLEARANCE = 56;
/** Upstream's wait between two searches for lost text. */
const REANCHOR_WAIT_MS = 250;
/** Panes that are mounted but not shown. */
const HIDDEN_PANE_SELECTOR = "[hidden], [data-tile-slot][inert], [data-tile-host-pen]";

const CARD_CLASS = `fixed left-0 top-0 isolate z-[90] w-[320px] break-words draggable-none rounded-r7 bg-surface-3 text-body text-primary outline-none shadow-[0_0_0_1px_rgb(11_11_11/0.1),0_8px_24px_rgb(0_0_0/0.12),0_2px_6px_rgb(0_0_0/0.08)] dark:shadow-[0_0_0_1px_var(--color-border),0_8px_24px_rgb(0_0_0/0.12),0_2px_6px_rgb(0_0_0/0.08)] ${FORCED_COLORS_BORDER_CLASS} [will-change:transform]`;

/** Upstream's reply card quote label (`showQuote`): the selected text, clamped to two lines. */
const QUOTE_CLASS =
	"line-clamp-2 border-s-2 border-strong ps-sm font-normal text-muted-as-secondary [overflow-wrap:anywhere]";

type Side = "above" | "below";

interface Position
{
	x: number;
	y: number;
}

function highlightRegistry(): HighlightRegistry | undefined
{
	return typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : undefined;
}

/** The scroller whose content the band is painted behind. */
function bandHostOf(boundary: HTMLElement): HTMLElement
{
	return boundary.closest<HTMLElement>("[data-session-scrollport], [data-plan-scroll]") ?? boundary;
}

/** Draws one strip per line behind a range, in a layer below the host's content. */
class SelectionBand
{
	readonly #host: HTMLElement;
	#layer: HTMLElement | null = null;
	#drawn: string[] = [];
	#failed = false;

	constructor(host: HTMLElement)
	{
		this.#host = host;
	}

	/** False when a band can't show behind this text, which turns it off for good. A null range has no strips. */
	paint(range: Range | null): boolean
	{
		if (this.#failed) return false;
		// Containment makes the host a stacking context, so the layer lands above its background and below its content.
		const contained =
			this.#layer !== null || /strict|content|layout|paint/.test(getComputedStyle(this.#host).contain);
		const rects = contained ? (range === null ? [] : bandRects(range, this.#host)) : null;
		if (rects === null)
		{
			this.#failed = true;
			this.remove();
			return false;
		}
		this.#layer ??= this.#createLayer();
		const origin = this.#layer.getBoundingClientRect();
		const strips = mergeBandRects(rects).map(
			({left, top, width, height}) =>
				`left:${(left - origin.left).toFixed(2)}px;top:${(top - origin.top).toFixed(2)}px;width:${width.toFixed(2)}px;height:${height.toFixed(2)}px`,
		);
		if (strips.join() === this.#drawn.join()) return true;
		this.#drawn = strips;
		while (this.#layer.children.length > strips.length) this.#layer.lastElementChild?.remove();
		for (const [index, style] of strips.entries())
		{
			const strip = this.#layer.children[index] ?? this.#layer.appendChild(document.createElement("div"));
			strip.setAttribute("style", style);
		}
		return true;
	}

	remove(): void
	{
		this.#layer?.remove();
		this.#layer = null;
		this.#drawn = [];
	}

	#createLayer(): HTMLElement
	{
		const layer = document.createElement("div");
		layer.className = "epitaxy-selection-band-layer";
		layer.setAttribute("aria-hidden", "true");
		layer.setAttribute("style", "contain: layout;");
		this.#host.append(layer);
		return layer;
	}
}

/**
 * Keeps the commented range painted after the window selection is cleared, as upstream does: a band behind the text
 * with a highlight for the text colour alone, or a highlight with its own background where no band can show.
 */
class SelectionPainter
{
	readonly #boundary: HTMLElement;
	readonly #highlightName: string;
	readonly #band: SelectionBand;
	#highlighted:
	{
		name: string;
		range: Range;
	} | null = null;

	constructor(boundary: HTMLElement, highlightName: string)
	{
		this.#boundary = boundary;
		this.#highlightName = highlightName;
		this.#band = new SelectionBand(bandHostOf(boundary));
	}

	paint(range: Range): void
	{
		const registry = highlightRegistry();
		if (registry === undefined || typeof Highlight === "undefined") return;
		// A hidden pane's text computes to `visibility: hidden`, which would turn the band off for good.
		if (this.#boundary.closest(HIDDEN_PANE_SELECTOR) !== null) return;
		const banded = this.#band.paint(isLost(range) ? null : range);
		const name = banded ? `${this.#highlightName}-text` : this.#highlightName;
		if (this.#highlighted?.name === name && this.#highlighted.range === range) return;
		this.#removeHighlight();
		registry.set(name, new Highlight(range));
		this.#highlighted =
		{
			name,
			range,
		};
	}

	remove(): void
	{
		this.#band.remove();
		this.#removeHighlight();
	}

	#removeHighlight(): void
	{
		if (this.#highlighted !== null) highlightRegistry()?.delete(this.#highlighted.name);
		this.#highlighted = null;
	}
}

function lineRects(range: Range): DOMRect[] | null
{
	if (typeof range.getClientRects !== "function") return null;
	const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 || rect.height > 0);
	return rects.length === 0 ? null : rects;
}

/** Removing a range's nodes collapses it onto the surviving parent, and it never grows back. */
function isLost(range: Range): boolean
{
	return range.collapsed || !range.startContainer.isConnected;
}

function clampX(centre: number, bounds: DOMRect): number
{
	const half = CARD_WIDTH / 2;
	const minX = Math.max(bounds.left, 0) + half + MARGIN;
	const maxX = Math.min(bounds.right, window.innerWidth) - half - MARGIN;
	return minX > maxX ? (minX + maxX) / 2 : Math.min(Math.max(centre, minX), maxX);
}

/** The card's vertical limits, already inset by the margin. */
interface VerticalLimits
{
	top: number;
	bottom: number;
}

/** The element whose box shows the pane: the boundary when it scrolls itself, else the scroller around it. */
function paneScroller(boundary: HTMLElement): Element
{
	const {overflowY} = getComputedStyle(boundary);
	return overflowY === "auto" || overflowY === "scroll" ? boundary : findScrollContainer(boundary);
}

/**
 * Upstream `T`: the part of the pane nothing covers. The local title bar sits above the scroller, so the scroller's top
 * already clears it. The composer dock is a sticky footer inside the scroller, and a message box floating over a pane
 * is the scroller's bottom scroll padding.
 */
function verticalLimits(boundary: HTMLElement): VerticalLimits
{
	const scroller = paneScroller(boundary);
	if (scroller === document.scrollingElement || scroller === document.documentElement)
		return {
			top: MARGIN,
			bottom: window.innerHeight - MARGIN,
		};
	const {top, bottom} = scroller.getBoundingClientRect();
	const {scrollPaddingTop, scrollPaddingBottom} = getComputedStyle(scroller);
	const dock = stickyFooterOf(scroller, window);
	const docked = dock === null ? 0 : dock.getBoundingClientRect().height + DOCK_CLEARANCE;
	return {
		top: Math.max(top + px(scrollPaddingTop), 0) + MARGIN,
		bottom: Math.min(bottom - px(scrollPaddingBottom) - docked, window.innerHeight) - MARGIN,
	};
}

/** In a pane too short for the card the bottom limit wins, but the card's top edge never leaves the window. */
function clampY(y: number, height: number, limits: VerticalLimits): number
{
	return Math.max(Math.min(Math.max(y, limits.top), limits.bottom - height), MARGIN);
}

/** Without text to sit beside: centred between the pane's visible edges, at the height the card last had. */
function placeWithoutText(bounds: DOMRect, limits: VerticalLimits, height: number, lastY: number): Position
{
	return {
		x: (Math.max(bounds.left, 0) + Math.min(bounds.right, window.innerWidth)) / 2,
		y: clampY(lastY, height, limits),
	};
}

/**
 * The plan popover's placement: centred 8px under the selection's last line, flipped above its first line
 * when there is no room below, clamped to the pane's visible part.
 */
function placeBelow(range: Range, bounds: DOMRect, limits: VerticalLimits, height: number): Position | null
{
	const rects = lineRects(range);
	const first = rects?.[0];
	const last = rects?.at(-1);
	if (first === undefined || last === undefined) return null;
	const below = last.bottom + GAP;
	const y = below + height <= limits.bottom ? below : first.top - GAP - height;
	return {
		x: clampX((last.left + last.right) / 2, bounds),
		y: clampY(y, height, limits),
	};
}

/**
 * Upstream `Rg` with `side:"above"` (the reply card): above the first line when it clears the visible top
 * by 8px, or when there is no room below either; else under the last line. The side is chosen once and held.
 */
function placeAbove(
	range: Range,
	bounds: DOMRect,
	limits: VerticalLimits,
	height: number,
	held: Side | null,
):
{
	position: Position;
	side: Side;
} | null
{
	const rects = lineRects(range);
	const first = rects?.[0];
	const last = rects?.at(-1);
	if (first === undefined || last === undefined) return null;
	let side = held;
	if (side === null)
	{
		const aboveFits = first.top - GAP - height >= limits.top;
		const belowFits = last.bottom + GAP + height <= limits.bottom;
		side = aboveFits || !belowFits ? "above" : "below";
	}
	const anchor = side === "above" ? first : last;
	return {
		position:
		{
			x: clampX(anchor.left + anchor.width / 2, bounds),
			y: clampY(side === "above" ? anchor.top - GAP - height : anchor.bottom + GAP, height, limits),
		},
		side,
	};
}

export interface SelectionCommentCardProps
{
	/** What the card sits beside: the selection, or the mark being edited. */
	range: Range;
	/** The text the comment is on, copied by a copy with a bare caret. */
	selectedText: string;
	/** Finds the text again once `range` is lost; by default the first match inside the range's common ancestor. */
	reanchor?: ((selectedText: string) => Range | null) | undefined;
	/** The pane root: its rect clamps the card horizontally, its scroller's visible part vertically. */
	boundary: HTMLElement;
	/** The comment's text when opened; an outside press closes the card while the draft still matches it. */
	initialValue?: string;
	value: string;
	onChange: (value: string) => void;
	/** False when the save was refused, which keeps focus in the card. */
	onSave: (comment: string) => unknown;
	/** Editing an existing comment: shows Delete, and leaves the range unpainted as upstream does. */
	onDelete?: (() => void) | undefined;
	onClose: () => void;
	/** Upstream `side`: the plan popover prefers below, the reply card above. */
	side?: Side;
	/** The CSS highlight the range is painted with. */
	highlightName?: string;
	/** Upstream `showQuote`: the selected text shown over the editor. */
	quote?: string | undefined;
	inputLabel?: string;
	placeholder?: string;
	saveLabel?: string;
	/** Upstream `submitWhenEmpty`: Save and Enter work on a blank draft. */
	submitWhenEmpty?: boolean;
	/** Upstream `onChordSubmit`: ⌘/Ctrl+Enter, with the trimmed draft. */
	onChordSubmit?: ((text: string) => void) | undefined;
	/** Upstream `chordHint`: the chord's row under Save's tooltip. */
	chordHint?:
		|
		  {
				content: string;
				shortcut: string;
		  }
		| undefined;
	/** A send in flight: the draft is read-only and the actions are inert. */
	busy?: boolean;
	/** Upstream `restoreFocus`: focus goes back to where it was when the card closes. */
	restoreFocus?: boolean;
	/** Upstream `focusAfterSubmit`: where focus goes after a submit, instead of restoring it. */
	focusAfterSubmit?: (() => void) | undefined;
}

/**
 * Upstream's "Comment on selection" card (`Eu`/`Rg`): a fixed 320px card portalled to the body, holding the
 * shared comment editor in its floating variant. The plan pane uses it for plan comments, the transcript for
 * the inline reply card. It clears the window selection on open but keeps a new comment's range painted,
 * follows scroll and resize, looks for its text again when a re-render or an unmounted row loses the range
 * (staying put, centred, until it is found), closes on an outside press only while the draft is blank or unchanged, and
 * keeps Tab inside itself.
 */
export function SelectionCommentCard({
	range,
	selectedText,
	reanchor,
	boundary,
	initialValue = "",
	value,
	onChange,
	onSave,
	onDelete,
	onClose,
	side = "below",
	highlightName = "plan-selection",
	quote,
	inputLabel = "Comment",
	placeholder,
	saveLabel,
	submitWhenEmpty = false,
	onChordSubmit,
	chordHint,
	busy = false,
	restoreFocus = false,
	focusAfterSubmit,
}: SelectionCommentCardProps)
{
	const dialogRef = useRef<HTMLDivElement>(null);
	// Unplaced, it stays focusable but invisible (not `visibility: hidden`, which would drop the autofocus).
	const [position, setPosition] = useState<Position | null>(null);
	const heldSide = useRef<Side | null>(null);
	const lastY = useRef(-Infinity);
	const reanchorRef = useRef(reanchor);
	reanchorRef.current = reanchor;
	const [reanchored, setReanchored] = useState<
	{
		from: Range;
		to: Range;
	} | null>(null);
	// Where the text is now: what a search found for this `range`, else `range` itself.
	const current = reanchored?.from === range ? reanchored.to : range;
	// Read during the first render, before the editor's autofocus moves focus into the card.
	const [focusedBefore] = useState(() => (restoreFocus ? document.activeElement : null));
	const submitted = useRef(false);

	const editing = onDelete !== undefined;
	useLayoutEffect(() =>
	{
		document.getSelection()?.removeAllRanges();
	}, [range]);

	const painter = useMemo(
		() => (editing ? null : new SelectionPainter(boundary, highlightName)),
		[boundary, editing, highlightName],
	);
	useLayoutEffect(
		() => () =>
		{
			painter?.remove();
		},
		[painter],
	);

	useEffect(
		() => () =>
		{
			if (submitted.current || !(focusedBefore instanceof HTMLElement) || !focusedBefore.isConnected) return;
			focusedBefore.focus();
		},
		[focusedBefore],
	);

	const reposition = useCallback(() =>
	{
		const height = dialogRef.current?.offsetHeight ?? 0;
		const bounds = boundary.getBoundingClientRect();
		const limits = verticalLimits(boundary);
		let placed: Position | null = null;
		if (!isLost(current))
		{
			if (side === "below") placed = placeBelow(current, bounds, limits, height);
			else
			{
				const above = placeAbove(current, bounds, limits, height, heldSide.current);
				if (above !== null) heldSide.current = above.side;
				placed = above?.position ?? null;
			}
		}
		if (placed !== null)
		{
			lastY.current = placed.y;
			setPosition(placed);
			return;
		}
		const paneHidden = boundary.closest(HIDDEN_PANE_SELECTOR) !== null;
		setPosition(paneHidden ? null : placeWithoutText(bounds, limits, height, lastY.current));
	}, [current, boundary, side]);

	useLayoutEffect(() =>
	{
		let frame = 0;
		let failedAt = -Infinity;
		let searchTimer: ReturnType<typeof setTimeout> | undefined;
		let textObserver: MutationObserver | null = null;

		const search = () =>
		{
			const ancestor = current.commonAncestorContainer;
			const find =
				reanchorRef.current ??
				((text: string) => (ancestor.isConnected ? findTextRange(ancestor, text, "text") : null));
			const found = find(selectedText);
			if (found !== null)
			{
				setReanchored(
					{
						from: range,
						to: found,
					},
				);
				return;
			}
			failedAt = performance.now();
			// A row mounted again at the same height fires no scroll or resize.
			if (textObserver !== null) return;
			textObserver = new MutationObserver(schedule);
			textObserver.observe(
				boundary,
				{
					childList: true,
					characterData: true,
					subtree: true,
				},
			);
		};

		const update = () =>
		{
			reposition();
			painter?.paint(current);
			if (!isLost(current) || searchTimer !== undefined) return;
			const remaining = failedAt + REANCHOR_WAIT_MS - performance.now();
			if (remaining <= 0)
			{
				search();
				return;
			}
			searchTimer = setTimeout(() =>
			{
				searchTimer = undefined;
				search();
			}, remaining);
		};

		function schedule()
		{
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(update);
		}

		update();
		window.addEventListener("scroll", schedule, true);
		window.addEventListener("resize", schedule);
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
		const scroller = paneScroller(boundary);
		const host = bandHostOf(boundary);
		// The host's own size stays the same when content above the text reflows, so its children are observed too.
		for (const element of [
			boundary,
			scroller,
			stickyFooterOf(scroller, window),
			dialogRef.current,
			host,
			...host.children,
		])
			if (element !== null) observer?.observe(element);
		return () =>
		{
			cancelAnimationFrame(frame);
			clearTimeout(searchTimer);
			textObserver?.disconnect();
			window.removeEventListener("scroll", schedule, true);
			window.removeEventListener("resize", schedule);
			observer?.disconnect();
		};
	}, [reposition, painter, boundary, range, current, selectedText]);

	const unchanged = value.trim() === "" || value === initialValue;
	useEffect(() =>
	{
		const onPointerDown = (event: PointerEvent) =>
		{
			if (event.target instanceof Node && dialogRef.current?.contains(event.target) === true) return;
			if (unchanged) onClose();
		};
		document.addEventListener("pointerdown", onPointerDown, true);
		return () =>
		{
			document.removeEventListener("pointerdown", onPointerDown, true);
		};
	}, [unchanged, onClose]);

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
	{
		if (event.key !== "Tab") return;
		const focusable = Array.from(
			event.currentTarget.querySelectorAll<HTMLElement>("textarea, button:not([disabled])"),
		);
		if (focusable.length === 0) return;
		event.preventDefault();
		const index = focusable.findIndex((element) => element === document.activeElement);
		const step = event.shiftKey ? -1 : 1;
		focusable[(index + step + focusable.length) % focusable.length]?.focus();
	};

	/** Copy or cut with a bare caret in the draft copies the selected text, as upstream does. */
	const onCopy = (event: ClipboardEvent<HTMLDivElement>) =>
	{
		const target = event.target;
		if (!(target instanceof HTMLTextAreaElement) || target.selectionStart !== target.selectionEnd) return;
		event.preventDefault();
		event.clipboardData.setData("text/plain", selectedText);
	};

	const afterSubmit = () =>
	{
		if (focusAfterSubmit === undefined) return;
		submitted.current = true;
		focusAfterSubmit();
	};

	return createPortal(
		// oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a dialog traps Tab and copies the selection for the editor inside it
		<div
			ref={dialogRef}
			role="dialog"
			tabIndex={-1}
			aria-label="Comment on selection"
			data-surface="popover"
			className={CARD_CLASS}
			style={
				position === null
					?
						{
							opacity: 0,
							pointerEvents: "none",
						}
					:
						{
							transform: `translate(${position.x}px, ${position.y}px) translateX(-50%)`,
						}
			}
			onKeyDown={onKeyDown}
			onCopy={onCopy}
			onCut={onCopy}
		>
			<CommentEditor
				variant="floating"
				inputLabel={inputLabel}
				isEditing
				autoFocus
				value={value}
				onChange={onChange}
				inputReadOnly={busy}
				saveWhenEmpty={submitWhenEmpty}
				onSave={(text) =>
				{
					if (busy || onSave(text) === false) return;
					afterSubmit();
				}}
				{...(onChordSubmit === undefined
					? {}
					:
						{
							onChordEnter: (text: string) =>
							{
								if (busy || text === "") return;
								onChordSubmit(text);
								afterSubmit();
							},
						})}
				onCancel={onClose}
				onDelete={onDelete}
				{...(quote === undefined
					? {}
					:
						{
							label: <blockquote className={QUOTE_CLASS}>{quote}</blockquote>,
						})}
				{...(placeholder === undefined
					? {}
					:
						{
							placeholder,
						})}
				{...(saveLabel === undefined
					? {}
					:
						{
							saveLabel,
						})}
				{...(chordHint === undefined
					? {}
					:
						{
							saveSecondaryHint: chordHint,
						})}
				{...(value.trim() === "" && !submitWhenEmpty
					? {}
					:
						{
							saveShortcut: "enter",
						})}
			/>
		</div>,
		document.body,
	);
}
