import {CircleAlert, Info, TriangleAlert} from "lucide-react";
import
{
	type CSSProperties,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import {z} from "zod";

import {useIsMac} from "../hooks/use-is-mac";
import {useFizzyLake} from "../lib/fizzy-lake";
import {WARNING_FILLED_PATH} from "../lib/icon-glyphs";
import {isMotionReduced} from "../lib/reduced-motion";
import {SESSION_UNDO} from "../lib/session-undo";
import {toAriaKeyShortcuts} from "../lib/shortcuts/format";
import {isEditableTarget} from "../lib/shortcuts/match";
import {SessionUndoHost} from "./session-undo-host";
import {ChunkFailureToast} from "./chunk-failure-toast";
import {Shortcut} from "./ui/shortcut";
import
{
	PinnedNoticeContext,
	ToastContext,
	type PinnedNotice,
	type ToastKind,
	type ToastOptions,
	type ToastVariant,
} from "./toast-context";
import {ESCAPE_Z} from "../lib/overlay-layers";

interface ToastEntry extends ToastOptions
{
	id: number;
	/** How many identical toasts this one stands for; upstream appends " (×N)" past one. */
	count: number;
	/** Bumped on each repeat so the open toast restarts its timer. */
	repeat: number;
	/** When the toast first showed, which starts its fold window. */
	createdAt: number;
	/** Set once a fold found less than a full timer left in the window. */
	capped: boolean;
	/** Repeats folded silently in the window's last seconds, which the visible count leaves out. */
	folds: number;
	/** The timer the latest repeat starts; null keeps the toast up at least REPEAT_MIN_MS instead. */
	resetTo: number | null;
	/** Set once a same-key toast replaced this one: its deck depth, frozen for the exit transition. */
	endingDepth?: number;
}

/** Upstream's Base UI exit: a replaced card fades and lifts 4px over 200ms before it unmounts. */
const EXIT_MS = 200;
const EXIT_LIFT_PX = 4;
const EXIT_STYLE: CSSProperties =
{
	transitionProperty: "transform, opacity",
	transitionDuration: `${EXIT_MS}ms`,
	transitionTimingFunction: "cubic-bezier(0.165, 0.84, 0.44, 1), cubic-bezier(0.1, 1.18, 0, 1)",
};

function isLive(entry: ToastEntry): boolean
{
	return entry.endingDepth === undefined;
}

/** Upstream's ErrorsProvider keeps info and success toasts up 6.5s when the caller passes no timeout. */
const NEUTRAL_DURATION_MS = 6500;
/** Upstream keeps non-info toasts (errors, warnings) up for 10s. */
const ALERT_DURATION_MS = 10_000;
/** A re-shown toast stays up at least this long. */
const REPEAT_MIN_MS = 6000;
/** Upstream `ej`: repeats keep a toast up for at most this long after it first showed. */
const FOLD_WINDOW_MS = 30_000;
/** Upstream `YQ`: a repeated alert stays quiet this long after its folded toast closes. */
const QUIET_MS = 30_000;
/** Upstream's deck: each older toast sits 14px higher and 4% smaller behind the front one. */
const DECK_OFFSET_PX = 14;
const DECK_SCALE_STEP = 0.04;
/** Base UI's default `limit`, which upstream's `O6` leaves alone: older toasts turn transparent and inert. */
const TOAST_LIMIT = 3;

/** Upstream `GY`: addError, addApiError and addWarning all store `toastType: "warning"`. */
const VARIANT_OF =
{
	success: "neutral",
	warning: "warning",
	error: "warning",
	danger: "danger",
} as const satisfies Record<ToastKind, ToastVariant>;

/** Upstream's `stacks:shadow-panel-md stacks:bg-none stacks:text-primary`: fizzy color drops the tint. */
const STACKS_CARD = "bg-surface-popover text-primary shadow-panel-md";

/** Upstream `Zq` + `V9` without fizzy color: the card is tinted, ringed and inked by its variant. */
const PRE_FIZZY_CARD =
{
	neutral: STACKS_CARD,
	warning:
		"bg-[color-mix(in_srgb,var(--color-warning-100)_10%,var(--color-surface-popover))] text-warning-000 shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-warning-100)_35%,transparent),var(--shadow-panel-md)]",
	danger: "bg-[color-mix(in_srgb,var(--color-danger-100)_10%,var(--color-surface-popover))] text-danger-000 shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-danger-100)_35%,transparent),var(--shadow-panel-md)]",
} as const satisfies Record<ToastVariant, string>;

/** Upstream `TQ`: the icon wrap's ink; without fizzy color warning/danger inherit the card ink. */
function iconInk(variant: ToastVariant, fizzyColor: boolean): string
{
	if (variant === "neutral") return "text-secondary";
	if (!fizzyColor) return "";
	return variant === "warning" ? "text-fill-warning" : "text-fill-danger";
}

/** Upstream `yx`'s content identity; null for a keyed toast, which never folds and is never quieted. */
function contentIdentity({kind, message, description, uniqueKey}: ToastOptions): string | null
{
	if (uniqueKey !== undefined) return null;
	return JSON.stringify([VARIANT_OF[kind], message, description]);
}

function durationFor(entry: ToastOptions): number | null
{
	if (entry.durationMs !== undefined) return entry.durationMs;
	if (entry.action !== undefined) return null;
	return VARIANT_OF[entry.kind] === "neutral" ? NEUTRAL_DURATION_MS : ALERT_DURATION_MS;
}

/** Upstream never windows, times out or quiets a toast with an action, whatever its duration. */
function isSticky(options: ToastOptions): boolean
{
	return options.action !== undefined || durationFor(options) === null;
}

/** The open toast after an identical one folds into it, as upstream's bridge `ta`. */
function foldInto(open: ToastEntry, options: ToastOptions, now: number, moves: boolean): ToastEntry
{
	const counted: ToastEntry =
	{
		...open,
		...(options.action !== undefined &&
		{
			action: options.action,
		}),
		count: open.count + 1,
		repeat: open.repeat + 1,
		resetTo: null,
	};
	const duration = durationFor(options);
	if (duration === null || isSticky(counted)) return counted;

	const left = open.createdAt + FOLD_WINDOW_MS - now;
	const full = Math.max(duration, REPEAT_MIN_MS);
	const capped = open.capped || left < full;
	if (left >= 0 && left < REPEAT_MIN_MS)
	{
		return {
			...open,
			capped,
			folds: open.folds + 1,
		};
	}
	const pastWindow = moves ? null : full;
	return {
		...counted,
		capped,
		resetTo: left < 0 ? pastWindow : Math.min(left, full),
	};
}

/** Upstream `_Gw`: a counted repeat behind the front toast moves to the front, unless focus is in the viewport. */
function foldRepeat(
	current: ToastEntry[],
	open: ToastEntry,
	options: ToastOptions,
	now: number,
	focusInside: boolean,
): ToastEntry[]
{
	const moves = !focusInside && current.findLast(isLive) !== open;
	const folded = foldInto(open, options, now, moves);
	const silent = folded.count === open.count;
	if (!moves || silent) return current.map((entry) => (entry === open ? folded : entry));
	return [...current.filter((entry) => entry !== open), folded];
}

/** Upstream `S`: closing an alert that folded at least once, silently or not, quiets its next repeats. */
function quietsRepeats(entry: ToastEntry): boolean
{
	return entry.count + entry.folds > 1 && VARIANT_OF[entry.kind] !== "neutral" && !isSticky(entry);
}

/** Upstream `Vw`: the pinned slot shows the notice with the highest variant. */
const VARIANT_RANK =
{
	neutral: 0,
	warning: 1,
	danger: 2,
} as const satisfies Record<ToastVariant, number>;

/** The JSON array of dismissed notice ids, upstream's `client_health_dismissed`. */
const DISMISSED_NOTICES_KEY = "ccp-client-health-dismissed";
const DismissedNoticesSchema = z.array(z.string());

function readDismissedNotices(): string[]
{
	try
	{
		return DismissedNoticesSchema.parse(JSON.parse(localStorage.getItem(DISMISSED_NOTICES_KEY) ?? "[]"));
	}
	catch
	{
		// Upstream `Mr`: unreadable storage counts as nothing dismissed.
		return [];
	}
}

function writeDismissedNotices(ids: string[]): void
{
	try
	{
		localStorage.setItem(DISMISSED_NOTICES_KEY, JSON.stringify(ids));
	}
	catch
	{
		// Storage unavailable: the notice stays dismissed until the page reloads.
	}
}

/** Upstream `i$`: the notice to pin. The earlier source wins a tie. */
function topNotice(notices: Iterable<PinnedNotice>, dismissed: string[]): PinnedNotice | undefined
{
	return [...notices]
		.filter((notice) => !(notice.dismissible && dismissed.includes(notice.id)))
		.toSorted((a, b) => VARIANT_RANK[b.variant] - VARIANT_RANK[a.variant])[0];
}

/** Base UI's `visuallyHidden` style, which its Toast viewport uses for the danger announcer. */
const VISUALLY_HIDDEN: CSSProperties =
{
	clipPath: "inset(50%)",
	overflow: "hidden",
	whiteSpace: "nowrap",
	border: 0,
	padding: 0,
	width: 1,
	height: 1,
	margin: -1,
	position: "fixed",
	top: 0,
	left: 0,
};

/** Upstream `W_`: the fixed cds Toast viewport, anchored bottom-left under RTL. */
const VIEWPORT_CLASS =
	"pointer-events-none fixed right-4 bottom-4 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col-reverse gap-md [&:where(:root[dir=rtl]_:dir(rtl))]:right-auto [&:where(:root[dir=rtl]_:dir(rtl))]:left-4";

/** Upstream's toast layer: above every portalled menu and dialog, the image viewer included. */

/** Base UI `Toast.Viewport` as upstream styles it. */
const REGION_CLASS = "pointer-events-auto relative outline-none focus-visible:outline-hidden";

/** Upstream `Ut` behind `Zt`: focus sits in an editable, where a toast action hides its shortcut. */
function useFocusInEditable(): boolean
{
	const [typing, setTyping] = useState(false);
	useEffect(() =>
	{
		const update = () =>
		{
			setTyping(isEditableTarget(document.activeElement));
		};
		update();
		document.addEventListener("focusin", update);
		document.addEventListener("focusout", update);
		return () =>
		{
			document.removeEventListener("focusin", update);
			document.removeEventListener("focusout", update);
		};
	}, []);
	return typing;
}

/** Tracks the front toast's height, as Base UI sizes its viewport to the frontmost toast. */
function useFrontHeight(region: RefObject<HTMLElement | null>, frontId: number | undefined): number
{
	const [height, setHeight] = useState(0);
	useLayoutEffect(() =>
	{
		const front = region.current?.querySelector<HTMLElement>("[data-toast]") ?? null;
		if (frontId === undefined || front === null)
		{
			setHeight(0);
			return undefined;
		}
		setHeight(front.offsetHeight);
		if (typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver(() =>
		{
			setHeight(front.offsetHeight);
		});
		observer.observe(front);
		return () =>
		{
			observer.disconnect();
		};
	}, [region, frontId]);
	return height;
}

/** Window blur pauses every toast timer and window focus resumes them, as Base UI's ToastProvider. */
function useWindowFocused(): boolean
{
	const [focused, setFocused] = useState(true);
	useEffect(() =>
	{
		const onBlur = () =>
		{
			setFocused(false);
		};
		const onFocus = () =>
		{
			setFocused(true);
		};
		window.addEventListener("blur", onBlur);
		window.addEventListener("focus", onFocus);
		return () =>
		{
			window.removeEventListener("blur", onBlur);
			window.removeEventListener("focus", onFocus);
		};
	}, []);
	return focused;
}

/**
 * Upstream's toasts: the cds Toast viewport (Base UI Toast) stacked bottom-right, newest first in
 * the DOM and in front, with two older ones peeking 14px above it. Toasts auto-dismiss (paused while
 * the deck is hovered or focused, or the window is blurred) unless they carry an action such as
 * [Undo]. A repeat folds into the open toast as "(×2)" and brings it to the front, and an alert that
 * folded stays quiet for 30s after it closes; a toast with the same uniqueKey replaces it instead.
 * Every toast announces through one polite Notifications region; a danger toast's alertdialog stays
 * aria-hidden and is announced by a visually hidden role=alert until the region takes focus.
 */
export function ToastProvider({
	children,
}: Readonly<
{
	children: ReactNode;
}>)
{
	const [toasts, setToasts] = useState<ToastEntry[]>([]);
	const nextId = useRef(0);
	/** Content identity to the time its repeats may show again. */
	const quietUntil = useRef(new Map<string, number>());
	const fizzyColor = useFizzyLake("color");
	const region = useRef<HTMLDivElement>(null);
	const [hovered, setHovered] = useState(false);
	const [regionFocused, setRegionFocused] = useState(false);
	const windowFocused = useWindowFocused();
	/** Base UI `prevFocusElement`: where focus came from before it entered the pinned notice or the deck. */
	const prevFocus = useRef<HTMLElement | null>(null);
	const [notices, setNotices] = useState<ReadonlyMap<string, PinnedNotice>>(() => new Map());
	const [dismissedNotices, setDismissedNotices] = useState(readDismissedNotices);
	const pinned = topNotice(notices.values(), dismissedNotices);

	const rememberFocusOrigin = useCallback((from: EventTarget | null) =>
	{
		if (from instanceof HTMLElement && from.closest('[data-cds="Toast"]') === null) prevFocus.current = from;
	}, []);
	const restoreFocus = useCallback(() =>
	{
		prevFocus.current?.focus();
	}, []);

	const setNotice = useCallback((source: string, notice: PinnedNotice | null) =>
	{
		setNotices((current) =>
		{
			if (notice === null && !current.has(source)) return current;
			const next = new Map(current);
			if (notice === null) next.delete(source);
			else next.set(source, notice);
			return next;
		});
	}, []);

	const dismissNotice = useCallback(
		(id: string) =>
		{
			const ids = [...dismissedNotices, id];
			setDismissedNotices(ids);
			writeDismissedNotices(ids);
		},
		[dismissedNotices],
	);

	const dismiss = useCallback((id: number) =>
	{
		setToasts((current) => current.filter((t) => t.id !== id));
	}, []);

	const quietRepeats = useCallback((entry: ToastEntry) =>
	{
		const identity = contentIdentity(entry);
		if (identity === null || !quietsRepeats(entry)) return;
		quietUntil.current.set(identity, Date.now() + QUIET_MS);
	}, []);

	/** Base UI `handleFocusManagement`: focus the next older unlimited toast, else the newer one, else the pre-deck element. */
	const close = useCallback(
		(id: number, root: HTMLElement) =>
		{
			const viewportRegion = root.parentElement;
			if (viewportRegion?.contains(document.activeElement) === true)
			{
				const roots = [...viewportRegion.children].filter(
					(el) => el.hasAttribute("data-toast") && !el.hasAttribute("inert"),
				);
				const index = roots.indexOf(root);
				const next = roots[index + 1] ?? roots[index - 1];
				if (next instanceof HTMLElement) next.focus();
				else prevFocus.current?.focus();
			}
			dismiss(id);
		},
		[dismiss],
	);

	const toast = useCallback((options: ToastOptions) =>
	{
		const {signal} = options;
		if (signal?.aborted === true) return;
		const now = Date.now();
		const identity = contentIdentity(options);
		if (identity !== null && options.answersPress !== true && !isSticky(options))
		{
			const until = quietUntil.current.get(identity);
			if (until !== undefined && now < until) return;
		}
		const focusInside = (document.activeElement?.closest('[data-cds="Toast"]') ?? null) !== null;
		setToasts((current) =>
		{
			if (identity === null)
			{
				// Upstream `ta`: close the same-key card (its action never runs) and add a new one at the front.
				// The closed card stays mounted with data-ending-style for its exit unless motion is reduced.
				nextId.current += 1;
				const replaced = (entry: ToastEntry) => isLive(entry) && entry.uniqueKey === options.uniqueKey;
				const liveNewestFirst = current.filter(isLive).toReversed();
				const kept = isMotionReduced()
					? current.filter((entry) => !replaced(entry))
					: current.map((entry) =>
							replaced(entry)
								?
									{
										...entry,
										endingDepth: liveNewestFirst.indexOf(entry),
									}
								: entry,
						);
				return [
					...kept,
					{
						...options,
						id: nextId.current,
						count: 1,
						repeat: 0,
						createdAt: now,
						capped: false,
						folds: 0,
						resetTo: null,
					},
				];
			}
			const open = current.find((entry) => isLive(entry) && contentIdentity(entry) === identity);
			if (open !== undefined)
			{
				return foldRepeat(current, open, options, now, focusInside);
			}
			nextId.current += 1;
			return [
				...current,
				{
					...options,
					id: nextId.current,
					count: 1,
					repeat: 0,
					createdAt: now,
					capped: false,
					folds: 0,
					resetTo: null,
				},
			];
		});
		signal?.addEventListener(
			"abort",
			() =>
			{
				setToasts((current) => current.filter((t) => t.signal !== signal));
			},
			{
				once: true,
			},
		);
	}, []);

	// A focused toast that turned inert (replaced by its key or pushed past the limit) or that an abort removed
	// drops focus without a region blur, leaving the deck stuck expanded and paused; upstream refocuses the region.
	useLayoutEffect(() =>
	{
		const element = region.current;
		if (element === null || !regionFocused) return;
		const active = document.activeElement;
		const lost = active === null || active === document.body || active.closest("[data-toast][inert]") !== null;
		if (lost) element.focus();
	}, [toasts, regionFocused]);

	const newestFirst = toasts.toReversed();
	const live = newestFirst.filter(isLive);
	const frontHeight = useFrontHeight(region, live[0]?.id);
	const expanded = hovered || regionFocused;
	const paused = expanded || !windowFocused;
	const dangers = live.filter((t) => VARIANT_OF[t.kind] === "danger");
	return (
		<PinnedNoticeContext.Provider value={setNotice}>
			<ToastContext.Provider value={toast}>
				{children}
				{SESSION_UNDO && <SessionUndoHost />}
				<ChunkFailureToast />
				<div
					data-cds="Toast"
					data-position="bottom-right"
					style={
					{
						zIndex: ESCAPE_Z,
					}}
					className={VIEWPORT_CLASS}
				>
					{/* Upstream `KS`: the pinned client-health notice slot. */}
					<div role="status" aria-live="polite" className={pinned === undefined ? "sr-only" : "w-full"}>
						{pinned !== undefined && (
							<PinnedNoticeCard
								key={pinned.id}
								notice={pinned}
								fizzyColor={fizzyColor}
								onFocusFrom={rememberFocusOrigin}
								restoreFocus={restoreFocus}
								onDismiss={dismissNotice}
							/>
						)}
					</div>
					{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Base UI Toast.Viewport: hover/focus expand the deck, Shift+Tab on the region restores the pre-F6 element */}
					<div
						ref={region}
						tabIndex={-1}
						role="region"
						aria-live="polite"
						aria-atomic={false}
						aria-relevant="additions text"
						aria-label="Notifications"
						{...(live.length > 0
							?
								{
									"data-focus-region": "notifications",
								}
							: {})}
						data-expanded={expanded ? "" : undefined}
						className={REGION_CLASS}
						style={
						{
							height: frontHeight,
						}}
						onMouseEnter={() =>
						{
							setHovered(true);
						}}
						onMouseLeave={() =>
						{
							setHovered(false);
						}}
						onFocus={(event) =>
						{
							rememberFocusOrigin(event.relatedTarget);
							setRegionFocused(true);
						}}
						onBlur={(event) =>
						{
							const to = event.relatedTarget;
							if (to instanceof Node && event.currentTarget.contains(to)) return;
							setRegionFocused(false);
						}}
						onKeyDown={(event) =>
						{
							if (event.key === "Tab" && event.shiftKey && event.target === event.currentTarget)
							{
								event.preventDefault();
								prevFocus.current?.focus();
							}
						}}
					>
						{newestFirst.map((t) => (
							<ToastItem
								key={t.id}
								entry={t}
								depth={t.endingDepth ?? live.indexOf(t)}
								paused={paused}
								expanded={expanded}
								regionFocused={regionFocused}
								fizzyColor={fizzyColor}
								onDismiss={dismiss}
								onClose={close}
								onQuiet={quietRepeats}
							/>
						))}
					</div>
					{!regionFocused && dangers.length > 0 && (
						<div style={VISUALLY_HIDDEN}>
							{dangers.map((t) => (
								<div key={t.id} role="alert" aria-atomic="true">
									<div>{t.message}</div>
									<div>{t.description}</div>
								</div>
							))}
						</div>
					)}
				</div>
			</ToastContext.Provider>
		</PinnedNoticeContext.Provider>
	);
}

/*
 * Upstream `b_` / `P6`: Info (U+E08F), Warning (U+F082 filled under KH()) and WarningCircle
 * (U+F081 filled under KH()), each a 20px glyph; see dumps/toast-adderror-warning-variant-live-2026-11-07.txt.
 */
function WarningFilledIcon()
{
	return (
		<svg data-toast-icon="warning" data-filled="" aria-hidden="true" width={20} height={20} viewBox="0 0 20 20">
			<path fill="currentColor" fillRule="evenodd" d={WARNING_FILLED_PATH} />
		</svg>
	);
}

function WarningCircleFilledIcon()
{
	return (
		<svg data-toast-icon="danger" data-filled="" aria-hidden="true" width={20} height={20} viewBox="0 0 20 20">
			<path
				fill="currentColor"
				fillRule="evenodd"
				d="M10 2a8 8 0 1 1 0 16 8 8 0 1 1 0-16zM9.25 6.25a.75.75 0 0 1 1.5 0v4.5a.75.75 0 0 1-1.5 0zM10 12.6a.9.9 0 1 1 0 1.8.9.9 0 1 1 0-1.8z"
			/>
		</svg>
	);
}

function ToastGlyph({variant, fizzyColor}: {variant: ToastVariant; fizzyColor: boolean})
{
	switch (variant)
	{
		case "danger":
			return fizzyColor ? (
				<WarningCircleFilledIcon />
			) : (
				<CircleAlert data-toast-icon="danger" aria-hidden="true" size={20} />
			);
		case "warning":
			return fizzyColor ? (
				<WarningFilledIcon />
			) : (
				<TriangleAlert data-toast-icon="warning" aria-hidden="true" size={20} />
			);
		default:
			return <Info data-toast-icon="info" aria-hidden="true" size={20} />;
	}
}

function ToastIcon({variant, fizzyColor}: {variant: ToastVariant; fizzyColor: boolean})
{
	const ink = iconInk(variant, fizzyColor);
	return (
		<span className={ink === "" ? "shrink-0" : `shrink-0 ${ink}`}>
			<ToastGlyph variant={variant} fizzyColor={fizzyColor} />
		</span>
	);
}

/** Upstream `wS("popover")`: the card outlines itself in CanvasText under forced colors. */
const CARD_SURFACE_CLASS =
	"flex w-full items-start gap-2 rounded-card forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText] px-4 py-3 text-body";

const CARD_CLASS =
	"absolute right-0 bottom-0 origin-bottom transition-[transform,opacity] duration-200 ease-out data-[limited]:opacity-0 data-[ending-style]:opacity-0 motion-reduce:transition-none";

const ENTRANCE_CLASS = "motion-safe:animate-[toast-in_150ms_ease-out]";

const ACTION_BUTTON_CLASS =
	"inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-fill-secondary px-[9px] text-body font-normal text-primary shadow-field-drop hover:bg-fill-secondary-hover focus-visible:shadow-focus focus-visible:outline-hidden";

function DismissGlyph()
{
	return (
		<svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none">
			<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
		</svg>
	);
}

/** Upstream `oG`: the pinned notice, a toast card that stays in the flow above the deck and never times out. */
function PinnedNoticeCard({
	notice,
	fizzyColor,
	onFocusFrom,
	restoreFocus,
	onDismiss,
}: {
	notice: PinnedNotice;
	fizzyColor: boolean;
	/** Told where focus came from each time it moves into or within the card. */
	onFocusFrom: (from: EventTarget | null) => void;
	/** Runs when the card unmounts with focus inside. */
	restoreFocus: () => void;
	onDismiss: (id: string) => void;
})
{
	const {id, message, description, variant, dismissible, action} = notice;
	const titleId = useId();
	const descriptionId = useId();
	const cardRef = useRef<HTMLDivElement>(null);

	useEffect(() =>
	{
		const card = cardRef.current;
		if (card === null || !dismissible) return undefined;
		const onKeyDown = (event: KeyboardEvent) =>
		{
			if (event.key === "Escape") onDismiss(id);
		};
		card.addEventListener("keydown", onKeyDown);
		return () =>
		{
			card.removeEventListener("keydown", onKeyDown);
		};
	}, [dismissible, id, onDismiss]);

	// A layout effect's cleanup runs while the card is still in the document, so it can tell whether focus is inside.
	useLayoutEffect(() =>
	{
		const card = cardRef.current;
		if (card === null) return undefined;
		const onFocusIn = (event: FocusEvent) =>
		{
			onFocusFrom(event.relatedTarget);
		};
		card.addEventListener("focusin", onFocusIn);
		return () =>
		{
			card.removeEventListener("focusin", onFocusIn);
			if (card.contains(document.activeElement)) restoreFocus();
		};
	}, [onFocusFrom, restoreFocus]);

	return (
		<div
			ref={cardRef}
			data-pinned=""
			data-focus-region="notifications"
			role="group"
			tabIndex={-1}
			aria-labelledby={titleId}
			aria-describedby={description === undefined ? undefined : descriptionId}
			className={`pointer-events-auto relative outline-none ${CARD_SURFACE_CLASS} ${fizzyColor ? STACKS_CARD : PRE_FIZZY_CARD[variant]}`}
		>
			<ToastIcon variant={variant} fizzyColor={fizzyColor} />
			<div className="min-w-0 flex-1 text-pretty break-words">
				<div id={titleId} className="font-medium">
					{message}
				</div>
				{description !== undefined && (
					<div id={descriptionId} className="text-secondary">
						{description}
					</div>
				)}
				{action !== undefined && (
					<div className="mt-3">
						<button
							type="button"
							data-cds="Button"
							data-size="sm"
							className={ACTION_BUTTON_CLASS}
							onClick={() =>
							{
								action.onAction();
							}}
						>
							{action.label}
						</button>
					</div>
				)}
			</div>
			{dismissible && (
				<button
					type="button"
					aria-label="Dismiss"
					className="flex size-5 shrink-0 items-center justify-center rounded-lg p-1 text-secondary hover:bg-fill-ghost-hover hover:text-primary"
					onClick={() =>
					{
						onDismiss(id);
					}}
				>
					<DismissGlyph />
				</button>
			)}
		</div>
	);
}

function ToastItem({
	entry,
	depth,
	paused,
	expanded,
	regionFocused,
	fizzyColor,
	onDismiss,
	onClose,
	onQuiet,
}: {
	entry: ToastEntry;
	/** 0 for the front toast, 1 for the one behind it, and so on. */
	depth: number;
	/** The deck is hovered or focused, or the window is blurred. */
	paused: boolean;
	/** Base UI `expanded`: the deck is hovered or focused. */
	expanded: boolean;
	/** Focus is inside the Notifications region. */
	regionFocused: boolean;
	/** Upstream `KH()`: fizzy-lake color on, so the card drops its tint and the glyphs fill. */
	fizzyColor: boolean;
	/** Timer expiry: drop the toast without touching focus. */
	onDismiss: (id: number) => void;
	/** A user close (Escape, Dismiss, action): hand focus off, then drop the toast. */
	onClose: (id: number, root: HTMLElement) => void;
	/** Quiets repeats of a closed toast that had folded. */
	onQuiet: (entry: ToastEntry) => void;
})
{
	const {id, message, description, kind, action, count, repeat, resetTo, onClose: onCloseOption} = entry;
	const isMac = useIsMac();
	const typing = useFocusInEditable();
	const titleId = useId();
	const descriptionId = useId();
	const rootRef = useRef<HTMLDivElement>(null);
	const [closeFocused, setCloseFocused] = useState(false);
	/** Cleared after the entrance: reordering the deck re-inserts nodes, which would replay their animation. */
	const [entering, setEntering] = useState(true);
	const duration = durationFor(entry);
	const remaining = useRef(duration);
	const appliedRepeat = useRef(repeat);
	const ending = entry.endingDepth !== undefined;

	useEffect(() =>
	{
		if (!ending) return undefined;
		const timer = setTimeout(() =>
		{
			onDismiss(id);
		}, EXIT_MS);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [ending, id, onDismiss]);

	useEffect(() =>
	{
		if (ending) return undefined;
		// A repeat restarts the timer; the cleanup already took off the elapsed time.
		if (repeat !== appliedRepeat.current)
		{
			appliedRepeat.current = repeat;
			if (remaining.current !== null)
			{
				remaining.current = resetTo ?? Math.max(remaining.current, REPEAT_MIN_MS);
			}
		}
		if (paused || remaining.current === null) return undefined;
		const startedAt = Date.now();
		const timer = setTimeout(() =>
		{
			onDismiss(id);
			if (entry.capped) onQuiet(entry);
			onCloseOption?.();
		}, remaining.current);
		return () =>
		{
			clearTimeout(timer);
			if (remaining.current !== null) remaining.current -= Date.now() - startedAt;
		};
	}, [ending, paused, id, onDismiss, onQuiet, entry, repeat, resetTo, onCloseOption]);

	const close = () =>
	{
		if (rootRef.current !== null) onClose(id, rootRef.current);
	};
	/** A user close (Escape, Dismiss), which tells the opener; the action closes without it. */
	const userClose = () =>
	{
		close();
		onQuiet(entry);
		onCloseOption?.();
	};
	const behind = depth > 0;
	const limited = !ending && depth >= TOAST_LIMIT;
	const variant = VARIANT_OF[kind];
	return (
		// oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- role is dialog or alertdialog (Base UI Toast.Root); Escape closes the toast
		<div
			ref={rootRef}
			data-toast
			data-kind={kind}
			data-type={variant}
			data-behind={behind ? "" : undefined}
			data-front={depth === 0 && !ending ? "" : undefined}
			data-ending-style={ending ? "" : undefined}
			data-limited={limited ? "" : undefined}
			inert={ending || limited}
			data-expanded={expanded ? "" : undefined}
			role={variant === "danger" ? "alertdialog" : "dialog"}
			tabIndex={0}
			aria-modal={false}
			aria-labelledby={titleId}
			aria-describedby={description === undefined ? undefined : descriptionId}
			aria-hidden={ending || (variant === "danger" && !regionFocused) ? true : undefined}
			style={
			{
				...(ending && EXIT_STYLE),
				transform: `translateY(${depth * -DECK_OFFSET_PX - (ending ? EXIT_LIFT_PX : 0)}px) scale(${1 - depth * DECK_SCALE_STEP})`,
				zIndex: 100 - depth,
			}}
			className={`${CARD_SURFACE_CLASS} ${CARD_CLASS} ${entering ? ENTRANCE_CLASS : ""} ${fizzyColor ? STACKS_CARD : PRE_FIZZY_CARD[variant]}`}
			onAnimationEnd={() =>
			{
				setEntering(false);
			}}
			onKeyDown={(event) =>
			{
				if (event.key === "Escape" && event.currentTarget.contains(document.activeElement)) userClose();
			}}
		>
			<div className={`flex min-w-0 flex-1 items-start gap-2 ${behind ? "invisible opacity-0" : ""}`}>
				<ToastIcon variant={variant} fizzyColor={fizzyColor} />
				<div className="min-w-0 flex-1 text-pretty break-words">
					<h2 id={titleId} data-toast-message="" aria-atomic="true" className="font-medium">
						<span>{message}</span>
						{count > 1 && (
							<span data-cds-toast-count="" aria-live={count > 2 ? "off" : undefined}>
								{` (×${count})`}
							</span>
						)}
					</h2>
					{description !== undefined && (
						<p id={descriptionId} className="text-secondary">
							{description}
						</p>
					)}
					<div className="mt-3 empty:hidden">
						{action && (
							<button
								type="button"
								data-cds="Button"
								data-size="sm"
								aria-keyshortcuts={
									action.shortcut === undefined
										? undefined
										: toAriaKeyShortcuts(action.shortcut, isMac)
								}
								className={ACTION_BUTTON_CLASS}
								onClick={(event) =>
								{
									close();
									action.onAction();
									// A click made with the keyboard has no click count.
									if (event.detail === 0) action.onKeyboardAction?.();
								}}
							>
								<span className="inline-flex min-w-0 items-center gap-1">
									<span data-toast-action-label="">{action.label}</span>
									{action.shortcut !== undefined && !typing && (
										<Shortcut keys={action.shortcut} hidden />
									)}
								</span>
							</button>
						)}
					</div>
				</div>
				<button
					type="button"
					aria-label="Dismiss"
					aria-hidden={!expanded && !closeFocused ? true : undefined}
					data-type={variant}
					className="flex size-5 shrink-0 items-center justify-center rounded-lg p-1 text-secondary hover:bg-fill-ghost-hover hover:text-primary"
					onFocus={() =>
					{
						setCloseFocused(true);
					}}
					onBlur={() =>
					{
						setCloseFocused(false);
					}}
					onClick={userClose}
				>
					<DismissGlyph />
				</button>
			</div>
		</div>
	);
}
