import
{
	closestCenter,
	DndContext,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
	type DragEndEvent,
	type DragStartEvent,
} from "@dnd-kit/core";
import
{
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {CSS} from "@dnd-kit/utilities";
import {ChevronRight} from "lucide-react";
import
{
	useCallback,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	type MouseEvent,
	type ReactNode,
} from "react";

import {RailAsideClassContext} from "./rail-aside-class";
import {animateRailDrop, lockRailDragToVerticalAxis, swallowNextClick} from "./rail-drag-physics";
import {RAIL_CARD_CLASS, RAIL_SLOT_CLASS} from "./rail-row";
import {railSectionAccessibility, railSectionMessages} from "./rail-section-accessibility";
import {usageFillClass} from "./usage-fill";

import {usePressToLift} from "../../hooks/use-press-to-lift";
import {announce} from "../../lib/live-announcer";
import
{
	FIRST_CARD_RECORD_DEBOUNCE_MS,
	HIDEABLE_RAIL_SECTIONS,
	isRailSectionOpen,
	isRailSectionsPristine,
	orderRailSections,
	railFirstCardKey,
	RailSectionIdSchema,
	readRailSectionsState,
	recordRailFirstCardHeight,
	reorderRailSections,
	resetRailSections,
	toggleRailSectionHidden,
	RAIL_SECTION_TITLES,
	setRailSectionsOpen,
	toggleRailSection,
	useRailSectionsState,
	type RailSectionId,
	type RailSectionsState,
} from "../../lib/session-rail-store";
import {Icon} from "../ui/icon";
import {TooltipPortalContext} from "../ui/tooltip-portal-context";
import
{
	ContextMenu,
	ContextMenuTrigger,
	MenuCheckboxItem,
	MenuContent,
	MenuItem,
	MenuLabel,
	MenuSeparator,
} from "../ui/menu";

/** One card with content; a section with nothing to show passes no card at all. */
export interface RailCard
{
	id: RailSectionId;
	/** Right-aligned header text, e.g. `1 of 3`. */
	summary?: string | undefined;
	/** Upstream's percentage rollup: `N%` plus a 24x10 mini meter, in place of `summary`. */
	rollupPct?: number | undefined;
	/** Upstream's warning rollup: `summary` in the warning colour plus a Warning icon with this alt, in place of the percentage. */
	rollupWarning?: string | undefined;
	body: ReactNode;
	/** Upstream's leaving card: its content went away, so it fades out and then calls `onLeft` to drop it. */
	leaving?: boolean | undefined;
	onLeft?: (() => void) | undefined;
}

const RAIL_DRAG_MODIFIERS = [lockRailDragToVerticalAxis];

/** Upstream's `R0`: an open card's caret shows only while its header is hovered, focused within or touched. */
const OPEN_CARET_CLASS =
	"opacity-0 group-hover/railtop:opacity-100 group-focus-within/railtop:opacity-100 touch:opacity-100";

/** Upstream's look for a card picked up with a click, waiting for the click that places it. */
const LIFTED_SLOT_CLASS = "bg-alpha-2 outline-1 -outline-offset-1 outline-fill-accent";

/** Upstream's announcer slot for cards moved by clicks. */
const RAIL_MOVE_ANNOUNCE_KEY = "rail-section-move";

const HEAD_CLASS =
	"group/railhead relative flex min-h-6 w-full min-w-0 cursor-pointer items-center gap-1 rounded-r5 px-2 text-left text-[12px]/[16px] font-medium text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";

/** Upstream's header menu: a Show checkbox per hideable section, then Reset to defaults. */
function RailHeaderMenu({sessionId, sections}: {sessionId: string; sections: RailSectionsState})
{
	return (
		<MenuContent>
			<MenuLabel>Show</MenuLabel>
			{HIDEABLE_RAIL_SECTIONS.map((id) => (
				<MenuCheckboxItem
					key={id}
					checked={!sections.hidden.includes(id)}
					onCheckedChange={() =>
					{
						toggleRailSectionHidden(id);
					}}
				>
					{RAIL_SECTION_TITLES[id]}
				</MenuCheckboxItem>
			))}
			<MenuSeparator />
			<MenuItem
				disabled={isRailSectionsPristine(sections, sessionId)}
				onSelect={() =>
				{
					resetRailSections(sessionId);
				}}
			>
				Reset to defaults
			</MenuItem>
		</MenuContent>
	);
}

/**
 * Upstream's `_e` (cdbb20c70): the header rollup's children inside the summary shell — the text (the rounded
 * percent, or the summary in warning ink), the Warning icon when warned, then the 24x10 pill meter, which
 * is always rendered and hidden when no percentage is drawn.
 */
function RailSummaryContent({card}: {card: RailCard})
{
	const warning = card.rollupWarning;
	const pct =
		warning === undefined && card.rollupPct !== undefined ? Math.max(0, Math.min(100, card.rollupPct)) : null;
	return (
		<>
			<span
				{...(pct === null
					? {}
					:
						{
							"data-percent": "",
						})}
				className={`min-w-0 truncate data-percent:shrink-0 data-percent:tabular-nums${warning === undefined ? "" : " text-warning"}`}
			>
				{pct === null ? card.summary : `${pct}%`}
			</span>
			{warning !== undefined && (
				<Icon name="Warning" size="xs" className="shrink-0 text-fill-warning" alt={warning} />
			)}
			<span
				aria-hidden
				data-testid="rail-meter"
				hidden={pct === null}
				className="flex h-2.5 w-6 shrink-0 rounded-full bg-alpha-2 p-0.5 forced-colors:outline forced-colors:outline-[color:CanvasText]"
			>
				{pct !== null && (
					<span
						className={`h-full min-w-1.5 rounded-full ${usageFillClass(pct)}`}
						style={
						{
							width: `${pct}%`,
						}}
					/>
				)}
			</span>
		</>
	);
}

/**
 * Upstream's grip: a 2x3 dot grid at 75% inside a 24px frame that takes the
 * focus ring, and takes the pointer only while the header is hovered.
 */
function GripDots()
{
	return (
		<span
			aria-hidden
			className="flex size-6 cursor-grab touch-none items-center justify-center rounded active:cursor-grabbing group-focus-visible/railgrip:shadow-focus group-hover/railtop:pointer-events-auto"
		>
			<span className="grid grid-cols-2 gap-[3px] scale-75">
				{Array.from(
					{
						length: 6,
					},
					(_, index) => (
						<i key={index} className="size-0.5 rounded-full bg-current" />
					),
				)}
			</span>
		</span>
	);
}

/**
 * Upstream's `aF` with `recordHeight`: while the card slot resizes, its height is recorded once it
 * has held still for 1000ms, keyed by the rail config at that moment. Upstream also waits for the
 * session details to answer; local mounts the rail only once the session has loaded.
 */
function useRecordFirstCardHeight(sessionId: string, enabled: boolean): (node: HTMLElement | null) => void
{
	const [node, setNode] = useState<HTMLElement | null>(null);
	useEffect(() =>
	{
		if (!enabled || node === null || typeof ResizeObserver === "undefined") return undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const observer = new ResizeObserver(() =>
		{
			clearTimeout(timer);
			timer = setTimeout(() =>
			{
				recordRailFirstCardHeight(
					sessionId,
					railFirstCardKey(readRailSectionsState(), sessionId),
					node.getBoundingClientRect().height,
				);
			}, FIRST_CARD_RECORD_DEBOUNCE_MS);
		});
		observer.observe(node);
		return () =>
		{
			clearTimeout(timer);
			observer.disconnect();
		};
	}, [sessionId, enabled, node]);
	return setNode;
}

/**
 * Upstream `uv`: while `leaving`, the slot goes inert, focus inside it moves to the rail's scroller, and it fades
 * out over 200ms before `onLeft` drops it (at once where WAAPI is missing).
 */
function useLeaveAnimation(slot: HTMLElement | null, leaving: boolean, onLeft: (() => void) | undefined): void
{
	const onLeftRef = useRef(onLeft);
	onLeftRef.current = onLeft;
	useEffect(() =>
	{
		if (!leaving || slot === null) return undefined;
		slot.setAttribute("inert", "");
		if (slot.contains(document.activeElement)) slot.closest<HTMLElement>("[tabindex='-1']")?.focus();
		if (typeof slot.animate !== "function")
		{
			onLeftRef.current?.();
			return () =>
			{
				slot.removeAttribute("inert");
			};
		}
		const animation = slot.animate(
			[
				{
					opacity: 0,
				},
			],
			{
				duration: 200,
				easing: "ease-out",
				fill: "forwards",
			},
		);
		let done = false;
		animation.finished.then(
			() =>
			{
				if (!done) onLeftRef.current?.();
			},
			() =>
			{
				// Cancelled: the card came back or unmounted.
			},
		);
		return () =>
		{
			done = true;
			animation.cancel();
			slot.removeAttribute("inert");
		};
	}, [slot, leaving]);
}

function RailSection({
	sessionId,
	card,
	open,
	sections,
	recordHeight,
	lifted,
	onLift,
	onToggle,
}: {
	sessionId: string;
	card: RailCard;
	open: boolean;
	sections: RailSectionsState;
	/** Upstream's first visible card remembers its height for the next load's skeleton. */
	recordHeight: boolean;
	/** Picked up with a click on the grip. */
	lifted: boolean;
	onLift: () => void;
	onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
})
{
	const recordRef = useRecordFirstCardHeight(sessionId, recordHeight);
	const headingId = useId();
	const {attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging, isSorting} =
		useSortable(
			{
				id: card.id,
				attributes:
				{
					roleDescription: "Draggable section",
				},
			},
		);
	const title = RAIL_SECTION_TITLES[card.id];
	const [slot, setSlot] = useState<HTMLDivElement | null>(null);
	useLeaveAnimation(slot, card.leaving === true, card.onLeft);
	const slotRef = useCallback(
		(node: HTMLDivElement | null) =>
		{
			setNodeRef(node);
			recordRef(node);
			setSlot(node);
		},
		[setNodeRef, recordRef],
	);
	// dnd-kit's `attributes` give the grip its button role, and its `listeners` the key handler beside this click.
	const gripListeners =
	{
		...listeners,
		onClick: () =>
		{
			if (!isSorting) onLift();
		},
	};
	return (
		// Upstream's `Nj` slot: the sortable node, lifted above its siblings while dragging.
		<div
			ref={slotRef}
			data-rail-card={card.id}
			style={
			{
				transform: CSS.Translate.toString(transform),
				transition,
				zIndex: isDragging ? 1 : undefined,
			}}
			{...(isDragging
				?
					{
						"data-dragging": "",
					}
				: {})}
			className={`${RAIL_SLOT_CLASS}${isDragging ? " bg-page" : ""}${lifted ? ` ${LIFTED_SLOT_CLASS}` : ""}`}
		>
			<ContextMenu>
				<section
					data-rail-section={card.id}
					{...(open
						?
							{
								"data-open": "",
							}
						: {})}
					aria-labelledby={headingId}
					className={RAIL_CARD_CLASS}
				>
					<ContextMenuTrigger className="group/railtop relative flex min-h-6 min-w-0 items-center gap-1.5 px-1.5">
						<div
							id={headingId}
							className="flex min-w-0 flex-1 rounded group-data-[popup-open]/railtop:bg-alpha-1"
						>
							<button
								type="button"
								aria-expanded={open}
								onClick={onToggle}
								onPointerDown={(event) =>
								{
									// Upstream's grab zone sits inside the trigger: a press there can start a drag, and a click still toggles.
									if (event.target instanceof Element && event.target.closest("[data-rail-grab]"))
									{
										listeners?.["onPointerDown"]?.(event);
									}
								}}
								className={HEAD_CLASS}
							>
								<span className="shrink-0">{RAIL_SECTION_TITLES[card.id]}</span>
								<ChevronRight
									aria-hidden
									className={`size-3 shrink-0 text-ink-muted transition-transform motion-reduce:transition-none ${open ? `rotate-90 ${OPEN_CARET_CLASS}` : ""}`}
								/>
								{(card.summary !== undefined || card.rollupPct !== undefined) && (
									<span
										data-rail-summary=""
										{...(open
											?
												{
													"aria-hidden": true,
												}
											: {})}
										className={`ms-auto min-w-0 truncate ps-sm text-footnote font-normal text-muted-as-secondary group-hover/railtop:opacity-0 group-has-[[data-rail-grip]:focus-visible]/railtop:opacity-0 group-has-[[data-rail-grip][aria-pressed=true]]/railtop:opacity-0 flex items-center justify-end gap-1.5${open ? " invisible" : ""}`}
									>
										<RailSummaryContent card={card} />
									</span>
								)}
								<span
									aria-hidden
									data-rail-grab=""
									className="absolute inset-y-0 end-0 w-20 cursor-grab touch-none active:cursor-grabbing"
								/>
							</button>
						</div>
						<div
							ref={setActivatorNodeRef}
							data-rail-grip=""
							{...attributes}
							{...gripListeners}
							{...(lifted
								?
									{
										"aria-pressed": true,
									}
								: {})}
							aria-label={`Reorder ${title}`}
							className="group/railgrip pointer-events-none absolute inset-y-0 end-0 flex w-20 items-center justify-end pe-2 text-secondary opacity-0 group-hover/railtop:opacity-100 focus-visible:opacity-100 aria-pressed:opacity-100 outline-hidden"
						>
							<GripDots />
						</div>
					</ContextMenuTrigger>
					{open && (
						// Upstream's body is `px-sm` (8px) with `[--rail-row-pad:--spacing(2)] [&_.px-xs]:px-[var(--rail-row-pad)]`:
						// every px-xs row inside a rail card gets 8px, so row content sits 16px from the card edge.
						<div data-rail-body="" className="flex flex-col px-2 pt-1 [&_.px-xs]:px-2">
							{card.body}
						</div>
					)}
				</section>
				<RailHeaderMenu sessionId={sessionId} sections={sections} />
			</ContextMenu>
		</div>
	);
}

/**
 * Upstream's session rail: `<aside aria-label="Session details">` holding
 * collapsible cards, each folded per session. Alt-click on a header sets every
 * card to that card's new state; a header's grip drags it to a new place
 * (after 6px, or with the keyboard), saved for every session. A click on the
 * grip picks the card up instead, and the next click on a card places it there.
 */
export function SessionRail({sessionId, cards}: {sessionId: string; cards: readonly RailCard[]})
{
	const sections = useRailSectionsState();
	const sizeClass = useContext(RailAsideClassContext);
	const byId = new Map(cards.map((card) => [card.id, card]));
	const shownIds = orderRailSections(
		cards.filter((card) => !sections.hidden.includes(card.id)).map((card) => card.id),
		sections.order,
	);
	const shown = shownIds.flatMap((id) => byId.get(id) ?? []);
	const messages = railSectionMessages(shownIds);
	const {lifted, lift} = usePressToLift(
		{
			ids: shownIds,
			attribute: "data-rail-card",
			onLift: (id) =>
			{
				announce(messages.pickedUp(id), RAIL_MOVE_ANNOUNCE_KEY);
			},
			onDrop: (id, target) =>
			{
				reorderRailSections(id, target);
				announce(messages.dropped(id, target), RAIL_MOVE_ANNOUNCE_KEY);
			},
			onCancel: (id) =>
			{
				announce(messages.canceled(id), RAIL_MOVE_ANNOUNCE_KEY);
			},
		},
	);
	const sensors = useSensors(
		useSensor(
			PointerSensor,
			{
				activationConstraint:
				{
					distance: 6,
				},
			},
		),
		useSensor(
			KeyboardSensor,
			{
				coordinateGetter: sortableKeyboardCoordinates,
			},
		),
	);
	const listRef = useRef<HTMLDivElement>(null);
	const [drop, setDrop] = useState<
	{
		id: RailSectionId;
		top: number;
	} | null>(null);
	useLayoutEffect(() =>
	{
		if (drop === null) return;
		const element = listRef.current?.querySelector<HTMLElement>(`[data-rail-card="${drop.id}"]`);
		if (element) animateRailDrop(element, drop.top);
	}, [drop]);
	const onDragStart = ({activatorEvent}: DragStartEvent) =>
	{
		// A keyboard drag ends without a click, so there is none to swallow.
		if (!(activatorEvent instanceof KeyboardEvent)) swallowNextClick(window);
	};
	const onDragEnd = ({active, over}: DragEndEvent) =>
	{
		const from = RailSectionIdSchema.safeParse(active.id);
		const to = RailSectionIdSchema.safeParse(over?.id);
		if (!from.success) return;
		if (to.success) reorderRailSections(from.data, to.data);
		const dropTop = active.rect.current.translated?.top;
		if (dropTop !== undefined)
			setDrop(
				{
					id: from.data,
					top: dropTop,
				},
			);
	};
	return (
		<aside
			aria-label="Session details"
			tabIndex={-1}
			data-focus-region="session-details"
			className={`relative flex min-h-0 flex-col font-sans outline-none ${sizeClass}`}
		>
			<div
				ref={listRef}
				className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain p-px [scrollbar-width:none] [[data-session-rail-flat]_&]:gap-0 [[data-session-rail-flat]_&]:p-0"
			>
				{/* The list's overflow clips at the rail's edges, so its tooltips portal over the viewport. */}
				<TooltipPortalContext.Provider value>
					<DndContext
						sensors={sensors}
						collisionDetection={closestCenter}
						modifiers={RAIL_DRAG_MODIFIERS}
						autoScroll={false}
						onDragStart={onDragStart}
						onDragEnd={onDragEnd}
						accessibility={railSectionAccessibility(shownIds)}
					>
						<SortableContext items={shownIds} strategy={verticalListSortingStrategy}>
							{shown.map((card) =>
							{
								const open = isRailSectionOpen(sections, sessionId, card.id);
								return (
									<RailSection
										key={card.id}
										sessionId={sessionId}
										card={card}
										open={open}
										sections={sections}
										recordHeight={card.id === shown[0]?.id}
										lifted={card.id === lifted}
										onLift={() =>
										{
											lift(card.id);
										}}
										onToggle={(event) =>
										{
											if (event.altKey)
											{
												setRailSectionsOpen(
													sessionId,
													shown.map((each) => each.id),
													!open,
												);
											}
											else
											{
												toggleRailSection(sessionId, card.id);
											}
										}}
									/>
								);
							})}
						</SortableContext>
					</DndContext>
				</TooltipPortalContext.Provider>
			</div>
		</aside>
	);
}
