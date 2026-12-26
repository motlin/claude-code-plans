import {Menu as BaseMenu} from "@base-ui/react/menu";
import
{
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

import
{
	chunkErrorToastHosted,
	PART_OF_PAGE_COPY,
	raiseChunkErrorNotice,
	subscribeChunkErrorNotices,
} from "../lib/chunk-error-notices";
import
{
	type ChunkErrorEntry,
	type ChunkErrorHandlers,
	type ChunkErrorRegionOptions,
	chunkErrorStanding,
	type ChunkErrorStore,
	createChunkErrorStore,
	recoverChunkErrors,
	UNKNOWN_CHUNK_FILE,
} from "../lib/chunk-error-region";
import {type ChunkErrorState, chunkErrorCopy, reloadsPage} from "../lib/chunk-error-state";
import {announce, clearAnnouncement} from "../lib/live-announcer";
import {browserStaleChunkDeps} from "../lib/stale-chunk-reload";
import {ApprovalActionButton} from "./approval-action-button";
import {ChunkErrorEntryContext} from "./chunk-error-entry-context";
import {NoticeBanner} from "./notice-banner";
import type {CdsButtonSize} from "./ui/cds-button";
import {Icon} from "./ui/icon";

/** Upstream ErrorView's size-based form: `$H` for a sized placeholder, `compact` without one. */
export type ChunkErrorForm = "area" | "row" | "control" | "compact";

/** Upstream's `$H`: the form a placeholder box of this size gets. */
function chunkErrorForm(width: number, height: number): ChunkErrorForm
{
	if (width >= 160 && height >= 120) return "area";
	if (width >= 160 && height >= 20) return "row";
	return "control";
}

/**
 * What upstream's ErrorView measures of its root once laid out: the box less its placeholder's vertical margins,
 * those margins, its portal layer, whether it fills a menu, and whether it sits in a transcript.
 */
interface ChunkErrorBox
{
	width: number;
	height: number;
	top: number;
	bottom: number;
	layer: Element | null;
	wholeMenu: boolean;
	inTranscript: boolean;
}

const MENU_ROWS =
	'[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="separator"], [role="group"]';

/** Upstream's `wholeMenu`: the view is the only content of the menu it sits in. */
function fillsMenu(root: HTMLElement): boolean
{
	const menu = root.closest('[role="menu"]');
	return (
		menu !== null &&
		![...menu.querySelectorAll(MENU_ROWS)].some((row) => !root.contains(row) && !row.contains(root))
	);
}

/** Upstream `Mr`: a computed border or shadow colour that is fully transparent. */
const TRANSPARENT = /(a\(.*,|\/) 0\)/;

/**
 * Upstream `Tr`: the view sits in a bordered box (all of top, left and bottom borders, or a ring shadow while not
 * focus-visible) below a dialog, and that box is shorter than max(480px, 75% of the window).
 */
function inBorderedBox(root: HTMLElement): boolean
{
	const view = root.ownerDocument.defaultView;
	for (
		let box = root.parentElement;
		view && box && !box.matches("[data-cds$=Dialog], [aria-modal=true]");
		box = box.parentElement
	)
	{
		const {borderTop, borderLeft, borderBottom, boxShadow} = view.getComputedStyle(box);
		const bordered = [borderTop, borderLeft, borderBottom].every(
			(border) => Number.parseFloat(border) > 0 && !TRANSPARENT.test(border),
		);
		const ringed =
			!box.matches(":focus-visible") &&
			boxShadow
				.split(/px(?: inset)?, /)
				.some((shadow) => / 0px 0px 0px [\d.]*[1-9]/.test(shadow) && !TRANSPARENT.test(shadow));
		if (bordered || ringed) return box.offsetHeight < Math.max(480, view.innerHeight * 0.75);
	}
	return false;
}

/** The placeholder's only child's vertical margin, when it is an in-flow block, flex or grid box (part of upstream `Qe`). */
function flowMargin(style: CSSStyleDeclaration | undefined, margin: "marginTop" | "marginBottom"): number
{
	if (style === undefined || !/^(block|flex|grid)$/.test(style.display) || /^(absolute|fixed)$/.test(style.position))
		return 0;
	return Number.parseFloat(style[margin]) || 0;
}

function measureBox(root: HTMLElement, kept: HTMLElement | null, menu: boolean): ChunkErrorBox
{
	const child = kept?.childElementCount === 1 ? kept.firstElementChild : null;
	const style = child === null || menu ? undefined : root.ownerDocument.defaultView?.getComputedStyle(child);
	const top = flowMargin(style, "marginTop");
	const bottom = flowMargin(style, "marginBottom");
	return {
		width: root.offsetWidth,
		height: root.offsetHeight - top - bottom,
		top,
		bottom,
		layer: root.closest("[data-cds-portal]"),
		wholeMenu: fillsMenu(root),
		inTranscript: root.closest('[role="feed"], [role="article"]') !== null,
	};
}

/** Upstream waits for a view first laid out with no width to reach this width before measuring it again. */
const REMEASURE_WIDTH = 160;

/**
 * Measures the root once like upstream's ErrorView, and whether it sits in a bordered box; a view first laid out
 * with no width (a hidden tab) is measured again once it is 160px wide. Undefined until the first layout measure.
 */
function useChunkErrorBox(menu: boolean)
{
	const rootRef = useRef<HTMLDivElement>(null);
	const keptRef = useRef<HTMLDivElement>(null);
	const firstWidth = useRef<number | null>(null);
	const [box, setBox] = useState<ChunkErrorBox | null>(null);
	const [boxed, setBoxed] = useState(false);
	useLayoutEffect(() =>
	{
		const root = rootRef.current;
		if (root === null) return undefined;
		const measure = () =>
		{
			setBoxed(!menu && inBorderedBox(root));
			return measureBox(root, keptRef.current, menu);
		};
		const first = measure();
		firstWidth.current ??= first.width;
		setBox((previous) => previous ?? first);
		if (firstWidth.current > 0) return undefined;
		const Observer = root.ownerDocument.defaultView?.ResizeObserver;
		if (Observer === undefined) return undefined;
		const observer = new Observer(() =>
		{
			if (root.offsetWidth < REMEASURE_WIDTH) return;
			observer.disconnect();
			firstWidth.current = root.offsetWidth;
			setBox(measure());
		});
		observer.observe(root);
		return () =>
		{
			observer.disconnect();
		};
	}, [menu]);
	return {
		rootRef,
		keptRef,
		box,
		boxed,
	};
}

/** Upstream `hc`: end the copy with a sentence terminator before the control's name is read after it. */
function sentence(copy: string): string
{
	return /[\p{Sentence_Terminal}\u2026:]["'\u201D\u2019)\]]*$/u.test(copy) ? copy : `${copy}.`;
}

/**
 * Upstream `cN`: a live view outside a transcript announces its copy and control through the page's announcer a
 * frame after it shows (once per copy and announce count, not while busy, not when hidden or inert, and not the
 * first time when the focused control is already described by it); inside a transcript, or before it is
 * measured, it is a status region instead. Its announcement is withdrawn when it unmounts or its busy flips.
 */
function useChunkErrorAnnouncer({
	rootRef,
	id,
	live,
	copy,
	control,
	busy,
	count,
	inTranscript,
}: {
	rootRef: React.RefObject<HTMLDivElement | null>;
	id: string;
	live: boolean;
	copy: string;
	control: string;
	busy: boolean;
	count: number;
	inTranscript: boolean;
}): "status" | undefined
{
	const said = useRef<string | undefined>(undefined);
	const viaAnnouncer = !inTranscript;
	const speaks = live && viaAnnouncer && !busy;
	const say = useRef(() => {});
	say.current = () =>
	{
		const doc = rootRef.current?.ownerDocument;
		const copyElement = doc?.getElementById(id);
		const key = `${count}${copy}`;
		if (
			doc === undefined ||
			copyElement === null ||
			copyElement === undefined ||
			said.current === key ||
			copyElement.closest('[inert], [aria-hidden="true"]') !== null ||
			// Older engines (and jsdom) lack checkVisibility.
			("checkVisibility" in copyElement &&
				!copyElement.checkVisibility(
					{
						visibilityProperty: true,
					},
				))
		)
			return;
		const focused = doc.activeElement;
		const described =
			said.current === undefined &&
			(focused?.getAttribute("aria-describedby") === id ||
				doc
					.getElementById(focused?.closest("[aria-labelledby]")?.getAttribute("aria-labelledby") ?? "")
					?.contains(copyElement) === true);
		said.current = key;
		if (!described) announce(`${sentence(copy)} ${control}`, id);
	};
	useEffect(() =>
	{
		const view = rootRef.current?.ownerDocument.defaultView;
		if (!speaks || !view) return undefined;
		const frame = view.requestAnimationFrame(() =>
		{
			say.current();
		});
		return () =>
		{
			view.cancelAnimationFrame(frame);
		};
	}, [rootRef, speaks, count, copy]);
	useEffect(
		() => () =>
		{
			clearAnnouncement(id);
		},
		[id, busy],
	);
	return live && !viaAnnouncer ? "status" : undefined;
}

/** Upstream `onShown`: what a view reports once, when it first registers with a form. */
export interface ChunkErrorShown
{
	form: ChunkErrorForm;
	region: boolean;
	role: "speak" | "toast" | "still";
	/** The view had no width or sat in an inert subtree when it first showed. */
	outOfSight: boolean;
}

const ChunkErrorRegionContext = createContext<ChunkErrorStore | null>(null);

/**
 * Upstream's ErrorView region (`MA`): the sized views inside share one store, so views of the same failed file in
 * the same layer speak with one voice. Outside a region every view keeps its own store.
 * Upstream exports its provider (`k$`, exported as `Ue`) but nothing in the live bundle mounts it (checked in the
 * 2026-11-24 crawl and every earlier one), so no local surface mounts this either.
 */
export function ChunkErrorRegion({
	children,
	...options
}: ChunkErrorRegionOptions &
{
	children: ReactNode;
})
{
	const [store] = useState(() => createChunkErrorStore(options));
	return <ChunkErrorRegionContext value={store}>{children}</ChunkErrorRegionContext>;
}

const NO_ENTRIES: readonly ChunkErrorEntry[] = [];

/** Upstream's region `hidden`: the view has no width while its region tracks it. */
function useHiddenInRegion(rootRef: React.RefObject<HTMLDivElement | null>, tracked: boolean)
{
	const [hidden, setHidden] = useState(false);
	useLayoutEffect(() =>
	{
		const root = rootRef.current;
		if (!tracked || root === null) return undefined;
		const check = () =>
		{
			setHidden(root.offsetWidth === 0);
		};
		check();
		const Observer = root.ownerDocument.defaultView?.ResizeObserver;
		if (Observer === undefined) return undefined;
		const observer = new Observer(check);
		observer.observe(root);
		return () =>
		{
			observer.disconnect();
		};
	}, [rootRef, tracked]);
	return tracked && hidden;
}

/** Upstream `K6`: a control-sized voice hands its group's failure to the page's one chunk-failure toast. */
function useChunkErrorNotice(
	show: boolean,
	members: readonly ChunkErrorEntry[],
	failed: string | undefined,
	file: string | symbol,
)
{
	const membersRef = useRef(members);
	membersRef.current = members;
	const canRetry = !members.some((entry) => entry.state !== "retry");
	useEffect(() =>
	{
		if (!show) return undefined;
		const recover = () =>
		{
			recoverChunkErrors(membersRef.current, false);
		};
		return raiseChunkErrorNotice(
			{
				failed,
				retry: canRetry ? recover : undefined,
				reload: recover,
			},
			file,
		);
	}, [show, failed, canRetry, file]);
}

/** Upstream ErrorView's control size: a Banner sizes its own, otherwise it scales with the box height. */
function controlSize(compact: boolean, height: number): CdsButtonSize
{
	if (compact || height >= 32) return "sm";
	return height >= 24 ? "xs" : "xxs";
}

const MUTED = "text-muted-as-secondary";

/**
 * Upstream's recovery-kit ErrorView (`G5`), picked by the placeholder's measured size (`$H`):
 * - `area`, `compact` and a row tall enough for it (56px at 320px wide, or 96px) draw a neutral cds Banner with
 *   the copy and a small secondary Retry or Reload described by it; a row Banner that overflows its box (or, in a
 *   region, leaves more than 8px spare) falls back to an inline card;
 * - a shorter row draws one inline line (copy truncated under 40px, else clamped to two lines) and a Retry
 *   scaled with the height; in a region the line becomes a card with an Info mark, and a short row narrower than
 *   240px keeps only its control;
 * - a `control` fills the box with the button alone (icon-only under 56px wide), its copy screen-reader only and
 *   raised in the page's chunk-failure toast;
 * - `within="menu"` draws the copy and a Retry menu item that keeps the menu open.
 * Inside a `ChunkErrorRegion`, views of the same failed `file` in the same layer group: the first visible one
 * speaks, and with marks (the default) on the page layer the others keep their copy without announcing it, while
 * quiet controls draw a warning mark over the placeholder.
 * In a bordered box shorter than the window, every form but a control or short row draws the inline line in
 * the flow without card chrome. A placeholder whose only child has vertical margins lends them to the view, which
 * then insets its line as a card.
 * A live view outside a transcript announces through the page's announcer; inside one it is a status region.
 * With a `placeholder` (the surface's loading placeholder) it keeps an inert, invisible copy of it under the
 * view so the box keeps the loading size.
 */
export function ChunkErrorView({
	state,
	failed,
	file,
	busy = false,
	placeholder,
	within,
	announce: announces = true,
	line,
	entry,
	onShown,
	onRetry,
	onReload,
}: {
	state: ChunkErrorState;
	/** The surface's own failure copy (upstream's lazy `options.failed`), in place of `Couldn’t load this.` */
	failed?: string | undefined;
	/** The chunk that failed to load; views of the same file share one voice. */
	file?: string | undefined;
	busy?: boolean;
	placeholder?: ReactNode;
	/** Upstream `within`: `menu` draws a menu row whose Retry is a menu item. */
	within?: "menu" | undefined;
	/** Upstream `announce` (default true): false keeps the view's group from announcing unless another view may. */
	announce?: boolean | undefined;
	/** Upstream `line`: the copy in place of `Couldn’t load this.` when the surface names no failure. */
	line?: string | undefined;
	/** Upstream `entry`: the lazy entry this view failed for; matching `ChunkErrorEntryContext` drops side padding. */
	entry?: unknown;
	/** Upstream `onShown`: called once when the view first registers with a form. */
	onShown?: ((shown: ChunkErrorShown) => void) | undefined;
	onRetry: () => void;
	onReload: () => void;
})
{
	const id = useId();
	const menu = within === "menu";
	const hasPlaceholder = placeholder !== undefined;
	const {rootRef, keptRef, box, boxed} = useChunkErrorBox(menu);
	const overlayRef = useRef<HTMLDivElement>(null);
	const copyRef = useRef<HTMLSpanElement>(null);
	const region = useContext(ChunkErrorRegionContext);
	const entryContext = useContext(ChunkErrorEntryContext);
	const entryHost = entry !== undefined && entryContext === entry;
	const [ownStore] = useState(() => createChunkErrorStore());
	// Upstream's announce count: a view re-announces once it stops being busy.
	const [count, setCount] = useState(0);
	const [wasBusy, setWasBusy] = useState(busy);
	if (wasBusy !== busy)
	{
		setWasBusy(busy);
		if (wasBusy) setCount((previous) => previous + 1);
	}
	const width = box?.width ?? 0;
	const height = box?.height ?? 0;
	const top = box?.top ?? 0;
	const bottom = box?.bottom ?? 0;
	const sized = hasPlaceholder && (box === null || (width > 0 && height > 0));
	let form: ChunkErrorForm | undefined;
	if (box !== null) form = sized ? chunkErrorForm(width, height) : "compact";
	const compact = form === "compact";
	const roomy = compact || form === "area";
	const inRegion = region !== null && sized && !menu;
	const store = inRegion ? region : ownStore;
	const hidden = useHiddenInRegion(rootRef, inRegion);
	const [overflowed, setOverflowed] = useState(false);
	const tall = (height >= 56 && width >= 320) || height >= 96;
	const shortRow = form === "row" && !tall;
	const tiny = sized && shortRow && height < 40;
	// Upstream `Q`: in a bordered box the line replaces every form but a control or short row.
	const boxedLine = boxed && (compact || (form !== undefined && form !== "control" && !shortRow));
	const inline =
		!menu &&
		(boxedLine || (sized && form === "row" && (shortRow ? !inRegion || (!tiny && width >= 240) : overflowed)));
	const speaksAlone = roomy || (form === "row" && tall) || menu || inline;
	const layer = box?.layer ?? null;
	const groupFile = file ?? UNKNOWN_CHUNK_FILE;
	const handlers = useRef<ChunkErrorHandlers>(
		{
			onRetry,
			onReload,
		},
	);
	useLayoutEffect(() =>
	{
		handlers.current =
		{
			onRetry,
			onReload,
		};
	});
	useLayoutEffect(() =>
	{
		if (form === undefined) return;
		store.put(
			{
				key: id,
				control: !speaksAlone,
				hidden,
				layer,
				file: groupFile,
				failed,
				state,
				announce: announces,
				latest: handlers,
			},
		);
	}, [store, id, form, speaksAlone, hidden, layer, groupFile, failed, state, announces]);
	useLayoutEffect(
		() => () =>
		{
			store.drop(id);
		},
		[store, id],
	);
	const entries = useSyncExternalStore(store.subscribe, store.snapshot, () => NO_ENTRIES);
	const hosted = useSyncExternalStore(subscribeChunkErrorNotices, chunkErrorToastHosted, () => false);
	const online = typeof navigator === "undefined" || navigator.onLine;
	const standing = chunkErrorStanding(
		{
			store,
			entries,
			key: id,
			layer,
			file: groupFile,
			state,
			failed,
			online,
		},
	);
	const {role} = standing;
	useChunkErrorNotice(role === "toast" && hosted, standing.members, standing.failed, groupFile);
	const shownState = standing.state;
	const reload = reloadsPage(shownState);
	const shownFailed = role === "toast" && hosted ? (standing.failed ?? PART_OF_PAGE_COPY) : standing.failed;
	const copy =
		shownFailed === undefined && (shownState === "retry" || shownState === "reload") && line?.trim()
			? line
			: chunkErrorCopy(shownState, shownFailed);
	const label = reload ? "Reload" : "Retry";
	const speak = role === "speak";
	// Upstream `Qe`: in a region, or with placeholder margins, the line sits inset as a card in the flow.
	const inset = !tiny && (inRegion || top + bottom > 0);
	const card = overflowed || inset || boxedLine;
	const inFlow = speak && inline && (inset || boxedLine);
	const [wraps, setWraps] = useState(false);
	const wrap = wraps || roomy || height >= 88;
	const live = standing.live;
	const status = useChunkErrorAnnouncer(
		{
			rootRef,
			id,
			live: speak || menu ? live : role === "toast" && !hosted,
			copy,
			control: label,
			busy,
			count,
			inTranscript: box?.inTranscript !== false,
		},
	);
	const recover = () =>
	{
		recoverChunkErrors(standing.group, !reload);
	};

	// Upstream `onShown`: reported once, when the view first registers with a form.
	const shownReported = useRef(false);
	const shownForm = form;
	useEffect(() =>
	{
		const root = rootRef.current;
		if (!standing.registered || shownForm === undefined || shownReported.current || root === null) return;
		shownReported.current = true;
		onShown?.(
			{
				form: shownForm,
				region: inRegion,
				role,
				outOfSight: root.offsetWidth === 0 || root.closest("[inert]") !== null,
			},
		);
	}, [rootRef, standing.registered, shownForm, inRegion, role, onShown]);

	// Upstream's overflow fallback: a row Banner that does not fit its box (or, when inset, leaves more than 8px
	// spare) gives way to the inline card, moving focus along when it held it.
	const bannerRow = speak && sized && form === "row" && !menu && !inline;
	useLayoutEffect(() =>
	{
		const overlay = overlayRef.current;
		const banner = overlay?.firstElementChild;
		if (!bannerRow || !overlay || !(banner instanceof HTMLElement)) return undefined;
		const check = () =>
		{
			const spare = height - (banner.offsetHeight || height);
			if (spare < 0 || (inset && spare > 8))
			{
				const focused = banner.contains(banner.ownerDocument.activeElement);
				setOverflowed(true);
				if (focused)
					queueMicrotask(() =>
					{
						overlay.querySelector("button")?.focus(
							{
								preventScroll: true,
							},
						);
					});
			}
		};
		check();
		const Observer = banner.ownerDocument.defaultView?.ResizeObserver;
		if (Observer === undefined) return undefined;
		const observer = new Observer(check);
		observer.observe(banner);
		return () =>
		{
			observer.disconnect();
		};
	}, [bannerRow, inset, height]);

	// Upstream's in-flow card wraps once its copy grows past the box.
	useLayoutEffect(() =>
	{
		const copyLine = copyRef.current;
		if (!inFlow || wrap || copyLine === null) return undefined;
		const check = () =>
		{
			if (copyLine.offsetHeight > Math.max(height - 6, 40)) setWraps(true);
		};
		check();
		const Observer = copyLine.ownerDocument.defaultView?.ResizeObserver;
		if (Observer === undefined) return undefined;
		const observer = new Observer(check);
		observer.observe(copyLine);
		return () =>
		{
			observer.disconnect();
		};
	}, [inFlow, wrap, height]);

	// Upstream `jd`: a menu keeps focus when its Retry item unmounts.
	useEffect(() =>
	{
		const root = rootRef.current;
		if (!menu || root === null) return undefined;
		return () =>
		{
			const item = root.querySelector("button");
			const list = root.closest<HTMLElement>('[role="menu"]');
			if (item !== null && list !== null && root.ownerDocument.activeElement === item) list.focus();
		};
	}, [menu, rootRef]);

	const iconOnly = form === "control" && width < 56;
	const controlClass = form === "control" ? "h-full w-full min-w-0" : "shrink-0";
	const button =
		form === undefined ? null : (
			<ApprovalActionButton
				variant="secondary"
				size={speak && !inline ? "sm" : controlSize(compact, height)}
				busy={busy}
				busyLabel="Loading…"
				aria-describedby={id}
				className={controlClass}
				{...(iconOnly
					?
						{
							iconOnly,
							"aria-label": label,
						}
					: {})}
				onClick={recover}
			>
				{iconOnly ? <Icon name="ArrowClockwise" /> : label}
			</ApprovalActionButton>
		);
	const liveKey = live ? "live" : "quiet";
	let body: ReactNode = null;
	if (form === undefined || role === "still") body = null;
	else if (menu)
		body = (
			<div className="flex min-h-control w-full min-w-0 flex-wrap items-center gap-x-xs px-2.5">
				<span
					id={id}
					role={status}
					className={`min-w-0 flex-auto py-[calc((var(--cds-h-control)-var(--upstream-leading-body))/2)] text-start text-body break-words ${MUTED}`}
				>
					<bdi key={count}>{copy}</bdi>
				</span>
				<BaseMenu.Item
					render={
						<ApprovalActionButton variant="secondary" size="sm" busy={busy} busyLabel="Loading…">
							{label}
						</ApprovalActionButton>
					}
					nativeButton
					closeOnClick={false}
					aria-describedby={id}
					onClick={recover}
				/>
			</div>
		);
	else if (role === "toast")
		body = (
			<>
				{button}
				<span key={hosted ? "quiet" : "live"} id={id} className="sr-only" role={status}>
					<bdi key={count}>{copy}</bdi>
				</span>
			</>
		);
	else if (inline)
	{
		let padding = entryHost ? "" : " px-sm";
		if (form === "area") padding = " px-1";
		else if (card) padding = " self-stretch ps-md pe-sm";
		const lineClass = [
			"flex w-full min-w-0 items-center gap-x-xs",
			roomy ? "" : " @container",
			wrap ? " flex-wrap content-center gap-y-1 py-xs" : "",
			padding,
			card && !boxed ? " rounded-card bg-surface-1 shadow-card-ring" : "",
		].join("");
		let clamp = "line-clamp-2 break-words";
		if (tiny) clamp = "truncate";
		else if (inFlow) clamp = "break-words";
		let iconClass = height >= 56 ? " @max-[19rem]:hidden" : " @max-md:hidden";
		if (boxedLine) iconClass = "";
		body = (
			<span className={lineClass}>
				<span ref={copyRef} className={`flex min-w-0 items-center gap-x-xs ${wrap ? "flex-auto" : "flex-1"}`}>
					{card && (
						<span aria-hidden className={`flex shrink-0 text-secondary${iconClass}`}>
							<Icon name="Info" />
						</span>
					)}
					<span
						key={liveKey}
						id={id}
						role={status}
						{...(inFlow
							? {}
							:
								{
									title: copy,
								})}
						className={`min-w-0 text-start text-body @max-md:text-footnote ${card ? "text-primary" : MUTED} ${clamp}`}
					>
						<bdi key={count}>{copy}</bdi>
					</span>
				</span>
				{button}
			</span>
		);
	}
	else
	{
		body = (
			<NoticeBanner keyline={null} className={form === "row" ? "w-full" : undefined} action={button}>
				<span key={liveKey} id={id} className="min-w-0" role={status}>
					<bdi key={count}>{copy}</bdi>
				</span>
			</NoticeBanner>
		);
	}
	let overlayClass = "absolute inset-0 flex min-w-0 items-center justify-end";
	if (compact) overlayClass = "min-w-0";
	else if (menu)
		overlayClass = `col-start-1 row-start-1 flex w-0 min-w-full self-start${box?.wholeMenu === true ? " py-1" : ""}`;
	else if (form === "area")
	{
		overlayClass = "absolute inset-x-0 top-0 min-w-0 p-md";
		if (entryHost) overlayClass = `absolute inset-x-0 top-0 min-w-0${top > 0 ? "" : " pt-md"}`;
	}
	else if (inFlow) overlayClass = "col-start-1 row-start-1 flex w-0 min-w-full items-center";
	else if (speak) overlayClass = "absolute inset-0 flex min-w-0 items-center";
	else if (form === "row") overlayClass = "absolute inset-0 flex min-w-0 items-center justify-end px-sm";
	const foldPlaceholder = compact || (menu && box?.wholeMenu === true && body !== null);
	// Upstream lends the placeholder's vertical margins to the root, pulling the kept placeholder back by them.
	const margins = (sign: number): React.CSSProperties | undefined =>
		box === null || compact
			? undefined
			:
				{
					marginTop: sign * top || undefined,
					marginBottom: sign * bottom || undefined,
				};
	const kept = hasPlaceholder ? (
		<div
			ref={keptRef}
			aria-hidden
			inert
			className={`col-start-1 row-start-1 min-w-0 invisible${foldPlaceholder ? " h-0 overflow-hidden" : ""}`}
			style={margins(-1)}
		>
			{placeholder}
		</div>
	) : null;
	return (
		<div
			ref={rootRef}
			className={compact ? "min-w-0" : "relative grid min-w-0"}
			style={margins(1)}
			data-chunk-error={state}
			data-chunk-error-form={form}
		>
			{!menu && kept}
			{standing.registered && role === "still" && store.marks && (
				<div aria-hidden className="absolute inset-0 flex items-center justify-center">
					<Icon name="WarningCircle" size="sm" className={MUTED} />
				</div>
			)}
			{body !== null && (
				<div ref={overlayRef} className={overlayClass}>
					{body}
				</div>
			)}
			{menu && kept}
		</div>
	);
}

/** A failed lazy download drawn as upstream's ErrorView, busy once its Reload was pressed. */
export function InlineChunkError({
	state,
	failed,
	file,
	placeholder,
	within,
	onRetry,
}: {
	state: ChunkErrorState;
	failed?: string | undefined;
	file?: string | undefined;
	placeholder: ReactNode;
	within?: "menu" | undefined;
	onRetry: () => void;
})
{
	const [busy, setBusy] = useState(false);
	return (
		<ChunkErrorView
			state={state}
			failed={failed}
			file={file}
			busy={busy}
			placeholder={placeholder}
			within={within}
			onRetry={onRetry}
			onReload={() =>
			{
				setBusy(true);
				browserStaleChunkDeps.reload();
			}}
		/>
	);
}
