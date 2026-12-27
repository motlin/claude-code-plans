import
{
	cloneElement,
	type CSSProperties,
	type FocusEvent,
	Fragment,
	type PointerEvent,
	type ReactElement,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useContext,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import {useLazyShrinkwrap} from "../../hooks/use-lazy-shrinkwrap";
import
{
	isHandedBackFocus,
	isVisibleFocus,
	lastInputSeams,
	trackLastInput,
	watchKeyboardModality,
} from "../../lib/last-input";
import {loadShrinkwrapEngine} from "../../lib/shrinkwrap-loader";
import {viewOf} from "../../lib/view-of";

import {ViewportPortal} from "../viewport-portal";
import {Shortcut} from "./shortcut";
import
{
	ACTION_ROWS_TOOLTIP_CLASS,
	MULTILINE_TOOLTIP_CLASS,
	OPEN_DELAY_MS,
	REASON_TOOLTIP_CLASS,
	SIDE_CLASS,
	STACKED_DETAIL_TOOLTIP_CLASS,
	STACKED_TOOLTIP_CLASS,
	START_SIDE_CLASS,
	TOOLTIP_CLASS,
} from "./tooltip-classes";
import {placeTooltip, type TooltipAlign, type TooltipPlacement} from "./tooltip-placement";
import {TooltipGroupContext, type TooltipGroupValue} from "./tooltip-group-context";
import {TooltipPortalContext} from "./tooltip-portal-context";
import {mergeRefs, mergeTriggerProps, type TooltipTriggerProps} from "./tooltip-trigger-props";
import {useLayerClass} from "./layer-depth";

/** The side classes' 4px gap widened to upstream's `sideOffset 8` (the @ mention row path tip). */
function widenOffset(sideClass: string): string
{
	return sideClass.replace(/\b(m[lrtb])-1\b/, "$1-2");
}

/** How far inside the viewport's top and bottom a cursor-tracking tooltip stays. */
const TRACK_CURSOR_INSET_PX = 8;

/** The label row of the `description` box. */
const DESCRIBED_ROW_CLASS = "inline-flex items-center gap-2";

/** Pointer moves the innermost tooltip anchor already took, so an enclosing anchor knows the pointer is over a nested trigger. */
const claimedMoves = new WeakSet<Event>();

/** An unprefixed Tailwind display utility, optionally `!`-important, that should replace the anchor's default `inline-flex`. */
const DISPLAY_CLASS =
	/^!?(?:block|inline-block|inline|flex|inline-flex|grid|inline-grid|contents|flow-root|table|hidden)!?$/;

/** The anchor's classes: `relative inline-flex` plus the caller's, dropping `inline-flex` when the caller sets its own display. */
function anchorClass(className: string | undefined): string
{
	if (!className) return "relative inline-flex";
	const ownDisplay = className.split(/\s+/).some((token) => DISPLAY_CLASS.test(token));
	return ownDisplay ? `relative ${className}` : `relative inline-flex ${className}`;
}

/** The fixed box a portalled tip is placed against, matching the element's viewport rect. */
function boxOver(element: Element): CSSProperties
{
	const {left, top, width, height} = element.getBoundingClientRect();
	return {
		left,
		top,
		width,
		height,
	};
}

/**
 * Keeps at most one tooltip under it open, as Base UI's delay group does: a nested trigger's tip (a StackedMeter
 * segment) replaces its parent's (the whole meter) instead of drawing over it.
 */
export function TooltipGroup({closeDelay = 0, children}: {closeDelay?: number; children: ReactNode})
{
	const [value] = useState<TooltipGroupValue>(() =>
	{
		let current: (() => void) | null = null;
		return {
			claim: (hide) =>
			{
				if (current !== null && current !== hide) current();
				current = hide;
			},
			release: (hide) =>
			{
				if (current === hide) current = null;
			},
			closeDelay,
		};
	});
	return <TooltipGroupContext.Provider value={value}>{children}</TooltipGroupContext.Provider>;
}

/** One action row of a multi-action tooltip: its label and keyboard shortcut. */
interface TooltipRow
{
	content: string;
	shortcut: string;
}

/**
 * Whether the trigger's own menu or popover is open (`aria-expanded="true"`). A child trigger is the anchor itself, so
 * a disclosure nested in it doesn't count. In an anchor span, Base UI puts focus guards beside an open popup's
 * trigger, so this looks for the expanded child rather than the first one.
 */
function popupOpen(anchor: HTMLElement): boolean
{
	const expanded = '[aria-expanded="true"]';
	return anchor.hasAttribute("data-base-ui-tooltip-trigger")
		? anchor.matches(expanded)
		: anchor.querySelector(`:scope > ${expanded}`) !== null;
}

/**
 * Minimal claude.ai/code tooltip: always dark, side top (titlebar controls use
 * bottom), offset 4, 300ms hover delay (visible focus opens at once, marked `data-instant="focus"`), with an optional text-variant shortcut
 * after the label. Once open it is measured and, when it would leave the viewport, flipped to the opposite side
 * and shifted to stay 8px inside the edges.
 */
export function Tooltip({
	content,
	shortcut,
	secondary,
	description,
	detail,
	openWhen,
	side = "top",
	align = "center",
	stacked = false,
	multiline = false,
	variant,
	closeOnClick = true,
	openOnClick = false,
	forceOpen = false,
	closed = false,
	markOpen = false,
	describeAnchor = true,
	trackCursor,
	suppressAfterPopup = false,
	portal: portalProp,
	placeOver,
	delay = OPEN_DELAY_MS,
	sideOffset = 4,
	maxWidth,
	keepLines = false,
	lineClamp = false,
	className,
	children,
	triggerIsChild = className === undefined && children.type !== Fragment,
}: {
	/** The tip's text; a node (memoized by the caller, since it re-places the tip) for rich text such as `<bdi>` parts. */
	content: ReactNode;
	shortcut?: string;
	/**
	 * More actions on the same control, each stacked on its own row, e.g. Send ⏎ over Queue for later ⌘⏎ and
	 * Fork with this prompt ⌥⌘⏎.
	 */
	secondary?: TooltipRow | readonly TooltipRow[] | undefined;
	/** A muted second line under the label row, e.g. Hide sidebar ⌘B / Drag to resize. */
	description?: string | undefined;
	/** A muted 11px line under the label, e.g. a tab's folder under its file name. */
	detail?: string | undefined;
	/** Opens only when this holds for the anchor at hover time, e.g. only when a truncated name overflows. */
	openWhen?: ((anchor: HTMLElement) => boolean) | undefined;
	side?: keyof typeof SIDE_CLASS;
	/** `start` lines the tip up with the anchor's start edge (upstream's Home next-step rows); default centred. */
	align?: TooltipAlign;
	/** Let a tip with a `detail` grow to 480px, as upstream's Home next-step row tooltip does. */
	stacked?: boolean;
	/** Use upstream's 6px-padded 240px box for wrapping content. Newlines collapse unless `keepLines` is set. */
	multiline?: boolean;
	/** Break the content at its newlines (upstream callers' own `whitespace-pre-line`), e.g. a StackedMeter's rows. */
	keepLines?: boolean;
	/** Clamp the content to three lines, keeping its whitespace, as upstream's settled workflow status tip does. */
	lineClamp?: boolean;
	/**
	 * `reason`: upstream's disabled-reason tooltip. The balanced 240px box, and the anchored child is left undescribed because the reason already
	 * describes it.
	 */
	variant?: "reason" | undefined;
	/** Upstream keeps a disabled reason open when its control is clicked (`closeOnClick: false`). */
	closeOnClick?: boolean;
	/**
	 * A click opens the tip at once, or keeps it open, without toggling it (upstream's receipt mark: `onClick`
	 * sets `open`, with `closeOnClick: false`). Pointer leave still closes it, as upstream's `hoverable: false`.
	 */
	openOnClick?: boolean;
	/** Hold the tip open regardless of hover and focus, e.g. upstream's Move grip during a keyboard split preview. */
	forceOpen?: boolean;
	/** Hold the tip shut (upstream's `open: false`), e.g. while the anchored link's context menu is open. */
	closed?: boolean;
	/** Mark the anchored child `data-popup-open` while the tip is open, as Base UI's tooltip trigger does. */
	markOpen?: boolean;
	/**
	 * Append the tip's id to the anchored child's `aria-describedby` while open. False leaves the child's own description
	 * alone, as Base UI's tooltip trigger does (upstream's Next steps rows, described only by a hidden title span).
	 */
	describeAnchor?: boolean;
	/**
	 * `y`: follow the pointer's Y along the anchor, centring the tip on it 8px inside the viewport (upstream's
	 * sidebar resize edge, `trackCursorAxis="y"`). Until the pointer moves it sits at the side's default.
	 */
	trackCursor?: "y" | undefined;
	/**
	 * Keep the tip closed from the moment the anchored trigger's menu opens until the next `pointerleave` or
	 * `blur` after it has closed, so focus returning from the menu doesn't reopen it (upstream's Add and Mode
	 * triggers).
	 */
	suppressAfterPopup?: boolean;
	/**
	 * Render the tip in its window's `document.body` over a fixed box matching the anchor, for anchors inside a clipping
	 * scroller such as a menu row (upstream's Max effort row tooltip, side right). Defaults to the nearest
	 * TooltipPortalContext, which the transcript scroller sets.
	 */
	portal?: boolean;
	/**
	 * The element the tip is placed against instead of the anchor, e.g. a row's Card for a `display: contents`
	 * anchor that has no box of its own. Implies `portal`; pass a stable function, since it re-places the tip.
	 */
	placeOver?: ((anchor: HTMLElement) => Element | null) | undefined;
	/** The hover open delay; upstream's @ mention rows use 200ms. */
	delay?: number;
	/** The gap from the anchor; 8 for upstream's @ mention row tip. */
	sideOffset?: 4 | 8;
	/** Overrides the box's max width, e.g. `max-w-[360px]` for a multiline @ mention path. */
	maxWidth?: string | undefined;
	/**
	 * Make the child itself the trigger, as upstream does for any element but a Fragment: no anchor span, the hover and
	 * focus handlers and `data-base-ui-tooltip-trigger` go on the child, which must forward its ref, and the tip is
	 * portalled. On by default unless `className` needs an anchor span to style or the child is a Fragment.
	 */
	triggerIsChild?: boolean;
	/** Layout classes for the anchor span, which setting this keeps around the child. */
	className?: string;
	children: ReactElement<TooltipTriggerProps>;
})
{
	const layer = useLayerClass("tooltip");
	const secondaryRows: readonly TooltipRow[] =
		secondary === undefined ? [] : "content" in secondary ? [secondary] : secondary;
	const secondaryKey = secondaryRows.map((row) => `${row.content}\u0000${row.shortcut}`).join("\u0001");
	const inheritedPortal = useContext(TooltipPortalContext);
	const group = useContext(TooltipGroupContext);
	/** A stable closer for the group to call, since `hide` is redefined each render. */
	const hideRef = useRef<() => void>(() => {});
	/** The pointer is over the anchor, between its pointerenter and pointerleave. */
	const pointerInside = useRef(false);
	/** Another tip in the group took over while the pointer stayed on this anchor, e.g. a StackedMeter segment's. */
	const displaced = useRef(false);
	const [groupHide] = useState(() => () =>
	{
		displaced.current = true;
		hideRef.current();
	});
	const portal = triggerIsChild || placeOver !== undefined || (portalProp ?? inheritedPortal);
	const id = useId();
	const [hovered, setHovered] = useState(false);
	const open = hovered || forceOpen;
	/** Upstream's `data-instant="focus"`: the tip opened at once because keyboard focus arrived. */
	const [openedByFocus, setOpenedByFocus] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const anchorRef = useRef<HTMLElement>(null);
	const ownRef = children.props.ref;
	/** Stable across renders, so a Base UI trigger child doesn't detach and re-register each time the tip opens. */
	const childRef = useMemo(() => mergeRefs(ownRef, anchorRef), [ownRef]);
	const tipRef = useRef<HTMLSpanElement>(null);
	/** Upstream's `an({immediate: true})`: hug the wrapped text before placement measures the tip. */
	const fitTip = useLazyShrinkwrap(
		{
			immediate: true,
		},
	);
	const tipCallbackRef = useCallback(
		(el: HTMLSpanElement | null) =>
		{
			tipRef.current = el;
			fitTip(el);
		},
		[fitTip],
	);
	const [placement, setPlacement] = useState<TooltipPlacement | undefined>(undefined);
	const [anchorBox, setAnchorBox] = useState<CSSProperties | undefined>(undefined);
	const [cursorY, setCursorY] = useState<number | undefined>(undefined);
	const [trackedTop, setTrackedTop] = useState<number | undefined>(undefined);
	const suppressed = useRef(false);
	/** Base UI's Mac Safari modality: the last press was a key. */
	const keyboardModality = useRef(true);

	useEffect(() =>
	{
		const view = viewOf(anchorRef.current);
		trackLastInput(view.document);
		return lastInputSeams.isMacSafari() ? watchKeyboardModality(view, keyboardModality) : undefined;
	}, []);

	useEffect(
		() => () =>
		{
			clearTimeout(timer.current);
		},
		[],
	);

	useLayoutEffect(() =>
	{
		if (import.meta.env.DEV && triggerIsChild && anchorRef.current === null)
		{
			throw new Error("Tooltip trigger child must forward its ref and trigger props");
		}
	}, [triggerIsChild]);

	// A forced-open tip skips `show`, which measures the anchor for a hovered one.
	useLayoutEffect(() =>
	{
		const anchor = anchorRef.current;
		if (forceOpen && portal && anchor !== null) setAnchorBox(boxOver(placeOver?.(anchor) ?? anchor));
	}, [forceOpen, portal, placeOver]);

	useLayoutEffect(() =>
	{
		const anchor = anchorRef.current;
		const tip = tipRef.current;
		if (!open || anchor === null || tip === null)
		{
			setPlacement(undefined);
			return;
		}
		const size =
		{
			width: tip.offsetWidth,
			height: tip.offsetHeight,
		};
		// Unlaid-out tooltips (no layout engine) keep their requested side.
		if (size.width === 0 && size.height === 0) return;
		const viewport = anchor.ownerDocument.documentElement;
		setPlacement(
			placeTooltip(
				(placeOver?.(anchor) ?? anchor).getBoundingClientRect(),
				size,
				{
					width: viewport.clientWidth,
					height: viewport.clientHeight,
				},
				side,
				align,
			),
		);
	}, [open, side, align, content, description, secondaryKey, placeOver]);

	useLayoutEffect(() =>
	{
		const anchor = anchorRef.current;
		const tip = tipRef.current;
		if (!open || cursorY === undefined || anchor === null || tip === null)
		{
			setTrackedTop(undefined);
			return;
		}
		const height = tip.offsetHeight;
		const viewportTop = Math.max(
			TRACK_CURSOR_INSET_PX,
			Math.min(cursorY - height / 2, viewOf(anchor).innerHeight - height - TRACK_CURSOR_INSET_PX),
		);
		setTrackedTop(viewportTop - anchor.getBoundingClientRect().top);
	}, [open, cursorY]);

	useEffect(() =>
	{
		if (closed) hideRef.current();
	}, [closed]);

	// Upstream suppresses a trigger's tooltip while its popup is open, so it never draws beside the open menu.
	useEffect(() =>
	{
		const anchor = anchorRef.current;
		if ((!open && !suppressAfterPopup) || anchor === null) return undefined;
		const observer = new MutationObserver(() =>
		{
			if (!popupOpen(anchor)) return;
			if (suppressAfterPopup) suppressed.current = true;
			hideRef.current();
		});
		observer.observe(
			anchor,
			{
				attributes: true,
				attributeFilter: ["aria-expanded"],
				subtree: true,
			},
		);
		return () =>
		{
			observer.disconnect();
		};
	}, [open, suppressAfterPopup]);

	const placedSide = placement?.side ?? side;
	const baseSideClass = (align === "start" || trackedTop !== undefined ? START_SIDE_CLASS : SIDE_CLASS)[placedSide];
	const sideClass = sideOffset === 8 ? widenOffset(baseSideClass) : baseSideClass;

	function show(openDelay = delay, byFocus = false)
	{
		clearTimeout(timer.current);
		// Usually loaded at idle already; otherwise the hover delay covers the download before the tip fits.
		loadShrinkwrapEngine().catch(() => {});
		const anchor = anchorRef.current;
		if (suppressed.current || closed) return;
		if (anchor !== null && popupOpen(anchor)) return;
		if (openWhen !== undefined && (anchor === null || !openWhen(anchor))) return;
		const reveal = () =>
		{
			if (anchor !== null && popupOpen(anchor)) return;
			if (portal && anchor !== null) setAnchorBox(boxOver(placeOver?.(anchor) ?? anchor));
			if (byFocus) setOpenedByFocus(true);
			group?.claim(groupHide);
			setHovered(true);
		};
		if (openDelay === 0) reveal();
		else timer.current = setTimeout(reveal, openDelay);
	}

	function trackPointer(event: PointerEvent<HTMLElement>)
	{
		setCursorY(event.clientY);
	}

	/**
	 * Reopens a displaced tip once the pointer moves over the anchor outside any nested trigger, as Base UI's group
	 * does when the pointer leaves a meter segment for the track.
	 */
	function pointerMove(event: PointerEvent<HTMLElement>)
	{
		if (trackCursor === "y") trackPointer(event);
		if (claimedMoves.has(event.nativeEvent)) return;
		claimedMoves.add(event.nativeEvent);
		if (!pointerInside.current || !displaced.current || hovered) return;
		displaced.current = false;
		show();
	}

	function hide()
	{
		clearTimeout(timer.current);
		group?.release(groupHide);
		setHovered(false);
		setOpenedByFocus(false);
	}

	hideRef.current = hide;

	/** Leaving the anchor lifts the suppression, unless the popup is still open, and closes after the group's delay. */
	function leave()
	{
		const anchor = anchorRef.current;
		suppressed.current = suppressAfterPopup && anchor !== null && popupOpen(anchor);
		const closeDelay = group?.closeDelay ?? 0;
		if (closeDelay === 0 || !open)
		{
			hide();
			return;
		}
		clearTimeout(timer.current);
		timer.current = setTimeout(hide, closeDelay);
	}

	const stackedDetail = stacked && detail !== undefined;
	const variantClass =
		variant === "reason"
			? REASON_TOOLTIP_CLASS
			: stackedDetail
				? STACKED_DETAIL_TOOLTIP_CLASS
				: description === undefined
					? secondaryRows.length === 0
						? multiline || detail !== undefined
							? MULTILINE_TOOLTIP_CLASS
							: TOOLTIP_CLASS
						: ACTION_ROWS_TOOLTIP_CLASS
					: STACKED_TOOLTIP_CLASS;
	/** Upstream's one-line box: its label breaks long words, and its shortcut stays on a wrapped label's first line. */
	const singleLine = variantClass === TOOLTIP_CLASS;
	const text = lineClamp ? <span className="line-clamp-3 whitespace-pre-wrap">{content}</span> : content;
	const cappedClass = maxWidth === undefined ? variantClass : variantClass.replace(/max-w-\[[^\]]+\]/, maxWidth);
	const tooltipClass = keepLines ? cappedClass.replace("whitespace-normal", "whitespace-pre-line") : cappedClass;
	/** Upstream balances every tip without a primary shortcut (`!a && gp`); the shrinkwrap then hugs the shorter lines. */
	const balanceClass = shortcut === undefined ? " text-balance" : "";

	const tipElement = (
		<span
			ref={tipCallbackRef}
			role="tooltip"
			id={id}
			data-side={placedSide}
			data-align={align}
			data-instant={openedByFocus ? "focus" : undefined}
			className={`${tooltipClass}${balanceClass} ${sideClass}`}
			style={trackedTop === undefined ? shiftStyle(placement) : trackedStyle(trackedTop, placement)}
		>
			{/* Upstream's `div.cds-dark-scope.contents`; a span here because the tip can sit inside a paragraph. */}
			<span className="contents" data-dark-scope="">
				{singleLine ? (
					<TooltipLabel content={text} shortcut={shortcut} shortcutClass="self-start" />
				) : description === undefined ? (
					<>
						<TooltipLine content={text} shortcut={shortcut} />
						{secondaryRows.map((row) => (
							<TooltipLine key={row.content} content={row.content} shortcut={row.shortcut} />
						))}
						{detail !== undefined && (
							<span
								data-tooltip-detail
								className="break-words text-[11px]/[14px] text-[var(--tooltip-description-ink)]"
							>
								{detail}
							</span>
						)}
					</>
				) : (
					<>
						<span className={DESCRIBED_ROW_CLASS}>
							{text}
							{shortcut !== undefined && <TooltipShortcut keys={shortcut} />}
						</span>
						<span className="text-[11px]/[14px] text-[var(--tooltip-description-ink)]">{description}</span>
					</>
				)}
			</span>
		</span>
	);

	const handlers =
	{
		onPointerEnter: (event: PointerEvent<HTMLElement>) =>
		{
			// Upstream's cds Tooltip never starts its open timer for a touch pointer.
			if (event.pointerType === "touch") return;
			pointerInside.current = true;
			if (trackCursor === "y") trackPointer(event);
			show();
		},
		onPointerMove: pointerMove,
		onPointerLeave: () =>
		{
			pointerInside.current = false;
			displaced.current = false;
			leave();
		},
		onFocus: (event: FocusEvent<HTMLElement>) =>
		{
			// Upstream's Base UI gate: focus from a mouse click, here or moved from elsewhere, leaves the tip to the hover delay.
			if (!isVisibleFocus(event.nativeEvent, keyboardModality)) return;
			// Upstream's `openOnHandedBackFocus`: a closing menu or dialog handing focus back opens only a disabled reason.
			if (variant !== "reason" && isHandedBackFocus(event.nativeEvent)) return;
			show(0, true);
		},
		onBlur: leave,
		onClick: closeOnClick
			? hide
			: openOnClick
				? () =>
					{
						show(0);
					}
				: undefined,
	};
	const describe = open && describeAnchor && variant !== "reason";
	const childProps: Partial<TooltipTriggerProps> =
	{
		...(describe
			?
				{
					"aria-describedby": [children.props["aria-describedby"], id].filter(Boolean).join(" "),
				}
			: {}),
		...(open && markOpen
			?
				{
					"data-popup-open": "",
				}
			: {}),
	};
	const tip =
		open &&
		(portal ? (
			<ViewportPortal>
				<span className={`pointer-events-none fixed ${layer}`} style={anchorBox}>
					{tipElement}
				</span>
			</ViewportPortal>
		) : (
			tipElement
		));

	if (triggerIsChild)
	{
		return (
			<>
				{cloneElement(
					children,
					{
						...mergeTriggerProps(
							children.props,
							{
								...childProps,
								...handlers,
							},
						),
						"data-base-ui-tooltip-trigger": "",
						ref: childRef,
					},
				)}
				{tip}
			</>
		);
	}

	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- closes the tooltip on click; focus and blur already open and close it from the keyboard
		<span ref={anchorRef} className={anchorClass(className)} {...handlers}>
			{describe || (open && markOpen) ? cloneElement(children, childProps) : children}
			{tip}
		</span>
	);
}

/**
 * Moves the tooltip by its placement shift with `transform`, which composes with the side classes' Tailwind 4
 * `translate` property and leaves their margins (the 4px offset) intact.
 */
function shiftStyle(placement: TooltipPlacement | undefined): CSSProperties | undefined
{
	if (placement === undefined || (placement.shiftX === 0 && placement.shiftY === 0)) return undefined;
	return {
		transform: `translate(${placement.shiftX}px, ${placement.shiftY}px)`,
	};
}

/** A cursor-tracking tip's top, keeping only the horizontal placement shift since the pointer sets its Y. */
function trackedStyle(top: number, placement: TooltipPlacement | undefined): CSSProperties
{
	const shiftX = placement?.shiftX ?? 0;
	return shiftX === 0
		?
			{
				top: `${top}px`,
			}
		:
			{
				top: `${top}px`,
				transform: `translateX(${shiftX}px)`,
			};
}

/** A tip's text, breaking words too long for the box, and its shortcut. */
function TooltipLabel({
	content,
	shortcut,
	shortcutClass,
}: {
	content: ReactNode;
	shortcut: string | undefined;
	shortcutClass?: string;
})
{
	return (
		<>
			{content !== null && <span className="min-w-0 break-words">{content}</span>}
			{shortcut !== undefined && <TooltipShortcut keys={shortcut} className={shortcutClass} />}
		</>
	);
}

/** One row of upstream's `qg` box; left out when it would be empty, so a lone `detail` gets no gap above it. */
export function TooltipLine({content, shortcut}: {content: ReactNode; shortcut?: string | undefined})
{
	if (content === null && shortcut === undefined) return null;
	return (
		<span className="inline-flex min-w-0 items-center gap-2">
			<TooltipLabel content={content} shortcut={shortcut} />
		</span>
	);
}

function TooltipShortcut({keys, className}: {keys: string; className?: string | undefined})
{
	return (
		<Shortcut
			keys={keys}
			variant="text"
			className={`text-[12px] whitespace-nowrap [--shortcut-cap-ink:var(--tooltip-shortcut-ink)]${className === undefined ? "" : ` ${className}`}`}
		/>
	);
}
