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
import {browserStaleChunkDeps} from "../lib/stale-chunk-reload";
import {ApprovalActionButton, type ApprovalActionSize} from "./approval-action-button";
import {NoticeBanner} from "./notice-banner";
import {Icon} from "./ui/icon";

/** Upstream ErrorView's size-based form: `$H` for a sized placeholder, `compact` without one. */
type ChunkErrorForm = "area" | "row" | "control" | "compact";

/** Upstream's `$H`: the form a placeholder box of this size gets. */
function chunkErrorForm(width: number, height: number): ChunkErrorForm
{
	if (width >= 160 && height >= 120) return "area";
	if (width >= 160 && height >= 20) return "row";
	return "control";
}

/** What upstream's ErrorView measures of its root: the box, its portal layer, and whether it fills a menu. */
interface ChunkErrorBox
{
	width: number;
	height: number;
	layer: Element | null;
	wholeMenu: boolean;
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

function measureBox(root: HTMLElement): ChunkErrorBox
{
	return {
		width: root.offsetWidth,
		height: root.offsetHeight,
		layer: root.closest("[data-cds-portal]"),
		wholeMenu: fillsMenu(root),
	};
}

function sameBox(a: ChunkErrorBox | null, b: ChunkErrorBox): boolean
{
	return a?.width === b.width && a.height === b.height && a.layer === b.layer && a.wholeMenu === b.wholeMenu;
}

/** Measures the root like upstream's ErrorView; undefined until the first layout measure. */
function useChunkErrorBox()
{
	const rootRef = useRef<HTMLDivElement>(null);
	const [box, setBox] = useState<ChunkErrorBox | null>(null);
	useLayoutEffect(() =>
	{
		const root = rootRef.current;
		if (root === null) return undefined;
		const measure = () =>
		{
			const next = measureBox(root);
			setBox((previous) => (sameBox(previous, next) ? previous : next));
		};
		measure();
		const Observer = root.ownerDocument.defaultView?.ResizeObserver;
		if (Observer === undefined) return undefined;
		const observer = new Observer(measure);
		observer.observe(root);
		return () =>
		{
			observer.disconnect();
		};
	}, []);
	return {
		rootRef,
		box,
	};
}

const ChunkErrorRegionContext = createContext<ChunkErrorStore | null>(null);

/**
 * Upstream's ErrorView region (`MA`): the sized views inside share one store, so views of the same failed file in
 * the same layer speak with one voice. Outside a region every view keeps its own store.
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
function controlSize(compact: boolean, height: number): ApprovalActionSize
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
	onRetry: () => void;
	onReload: () => void;
})
{
	const id = useId();
	const menu = within === "menu";
	const hasPlaceholder = placeholder !== undefined;
	const {rootRef, box} = useChunkErrorBox();
	const overlayRef = useRef<HTMLDivElement>(null);
	const copyRef = useRef<HTMLSpanElement>(null);
	const region = useContext(ChunkErrorRegionContext);
	const [ownStore] = useState(() => createChunkErrorStore());
	const width = box?.width ?? 0;
	const height = box?.height ?? 0;
	const sized = hasPlaceholder && (box === null || (width > 0 && height > 0));
	let form: ChunkErrorForm | undefined;
	if (box !== null) form = sized ? chunkErrorForm(width, height) : "compact";
	const compact = form === "compact";
	const inRegion = region !== null && sized && !menu;
	const store = inRegion ? region : ownStore;
	const hidden = useHiddenInRegion(rootRef, inRegion);
	const [overflowed, setOverflowed] = useState(false);
	const tall = (height >= 56 && width >= 320) || height >= 96;
	const shortRow = form === "row" && !tall;
	const tiny = sized && shortRow && height < 40;
	const inline = !menu && sized && form === "row" && (shortRow ? !inRegion || (!tiny && width >= 240) : overflowed);
	const speaksAlone = compact || form === "area" || (form === "row" && tall) || menu || inline;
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
				latest: handlers,
			},
		);
	}, [store, id, form, speaksAlone, hidden, layer, groupFile, failed, state]);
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
	const copy = chunkErrorCopy(shownState, shownFailed);
	const label = reload ? "Reload" : "Retry";
	const speak = role === "speak";
	// Upstream `Qe`: in a region the line sits inset as a card, and in the flow so it can grow.
	const inset = !tiny && inRegion;
	const card = overflowed || inset;
	const inFlow = speak && inline && inset;
	const [wraps, setWraps] = useState(false);
	const wrap = wraps || compact || form === "area" || height >= 88;
	const live = standing.live;
	const recover = () =>
	{
		recoverChunkErrors(standing.group, !reload);
	};

	// Upstream's overflow fallback: a row Banner that does not fit its box (or, in a region, leaves more than 8px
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
		const line = copyRef.current;
		if (!inFlow || wrap || line === null) return undefined;
		const check = () =>
		{
			if (line.offsetHeight > Math.max(height - 6, 40)) setWraps(true);
		};
		check();
		const Observer = line.ownerDocument.defaultView?.ResizeObserver;
		if (Observer === undefined) return undefined;
		const observer = new Observer(check);
		observer.observe(line);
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
	const controlClass = form === "control" ? `h-full w-full min-w-0${iconOnly ? " px-0" : ""}` : "shrink-0";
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
							"aria-label": label,
						}
					: {})}
				onClick={recover}
			>
				{iconOnly ? <Icon name="ArrowClockwise" /> : label}
			</ApprovalActionButton>
		);
	const status = live ? "status" : undefined;
	let body: ReactNode = null;
	if (form === undefined || role === "still") body = null;
	else if (menu)
		body = (
			<div className="flex min-h-control w-full min-w-0 flex-wrap items-center gap-x-xs px-2.5">
				<span
					id={id}
					role={status}
					className={`min-w-0 flex-auto py-[calc((var(--cds-h-control)-var(--cds-leading-body))/2)] text-start text-body break-words ${MUTED}`}
				>
					<bdi>{copy}</bdi>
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
				<span id={id} className="sr-only" role={hosted ? undefined : "status"}>
					{copy}
				</span>
			</>
		);
	else if (inline)
	{
		const lineClass = [
			"flex w-full min-w-0 items-center gap-x-xs @container",
			wrap ? " flex-wrap content-center gap-y-1 py-xs" : "",
			card ? " self-stretch ps-md pe-sm rounded-card bg-surface-1 shadow-card-ring" : " px-sm",
		].join("");
		let clamp = "line-clamp-2 break-words";
		if (tiny) clamp = "truncate";
		else if (inFlow) clamp = "break-words";
		body = (
			<span className={lineClass}>
				<span ref={copyRef} className={`flex min-w-0 items-center gap-x-xs ${wrap ? "flex-auto" : "flex-1"}`}>
					{card && (
						<span
							aria-hidden
							className={`flex shrink-0 text-secondary ${height >= 56 ? "@max-[19rem]:hidden" : "@max-md:hidden"}`}
						>
							<Icon name="Info" />
						</span>
					)}
					<span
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
						<bdi>{copy}</bdi>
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
				<span id={id} className="min-w-0" role={status}>
					{copy}
				</span>
			</NoticeBanner>
		);
	}
	let overlayClass = "absolute inset-0 flex min-w-0 items-center justify-end";
	if (compact) overlayClass = "min-w-0";
	else if (menu)
		overlayClass = `col-start-1 row-start-1 flex w-0 min-w-full self-start${box?.wholeMenu === true ? " py-1" : ""}`;
	else if (form === "area") overlayClass = "absolute inset-x-0 top-0 min-w-0 p-md";
	else if (inFlow) overlayClass = "col-start-1 row-start-1 flex w-0 min-w-full items-center";
	else if (speak) overlayClass = "absolute inset-0 flex min-w-0 items-center";
	else if (form === "row") overlayClass = "absolute inset-0 flex min-w-0 items-center justify-end px-sm";
	const foldPlaceholder = compact || (menu && box?.wholeMenu === true && body !== null);
	const kept = hasPlaceholder ? (
		<div
			aria-hidden
			inert
			className={`col-start-1 row-start-1 min-w-0 invisible${foldPlaceholder ? " h-0 overflow-hidden" : ""}`}
		>
			{placeholder}
		</div>
	) : null;
	return (
		<div
			ref={rootRef}
			className={compact ? "min-w-0" : "relative grid min-w-0"}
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
