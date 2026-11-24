import
{
	type ReactNode,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

import {type ChunkErrorState, chunkErrorCopy, reloadsPage} from "../lib/chunk-error-state";
import {browserStaleChunkDeps} from "../lib/stale-chunk-reload";
import {ApprovalActionButton, type ApprovalActionSize} from "./approval-action-button";
import {NoticeBanner} from "./notice-banner";
import {ToastContext} from "./toast-context";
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

/**
 * Measures the root like upstream's ErrorView: no placeholder, or a placeholder with no size, is `compact`;
 * otherwise `$H` of the root's offset box. Undefined until the first layout measure.
 */
function useChunkErrorForm(hasPlaceholder: boolean)
{
	const rootRef = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState<
	{
		width: number;
		height: number;
	} | null>(null);
	useLayoutEffect(() =>
	{
		const root = rootRef.current;
		if (!hasPlaceholder || root === null) return undefined;
		const measure = () =>
		{
			const width = root.offsetWidth;
			const height = root.offsetHeight;
			setSize((previous) =>
				previous?.width === width && previous.height === height
					? previous
					:
						{
							width,
							height,
						},
			);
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
	}, [hasPlaceholder]);
	let form: ChunkErrorForm | undefined;
	if (!hasPlaceholder) form = "compact";
	else if (size !== null)
		form = size.width > 0 && size.height > 0 ? chunkErrorForm(size.width, size.height) : "compact";
	return {
		rootRef,
		form,
		width: size?.width ?? 0,
		height: size?.height ?? 0,
	};
}

/**
 * Upstream ErrorView's region store, without regions or layers: every mounted view of a failed file in mount order.
 * Only the latest view of a file speaks (or, as a control, raises the toast); earlier ones stay still.
 */
interface ChunkErrorEntry
{
	key: string;
	file: string | undefined;
	control: boolean;
}

let chunkErrorEntries: readonly ChunkErrorEntry[] = [];
const chunkErrorListeners = new Set<() => void>();
const NO_ENTRIES: readonly ChunkErrorEntry[] = [];

function setChunkErrorEntries(next: readonly ChunkErrorEntry[])
{
	chunkErrorEntries = next;
	for (const listener of chunkErrorListeners) listener();
}

function putChunkErrorEntry(entry: ChunkErrorEntry)
{
	const index = chunkErrorEntries.findIndex(({key}) => key === entry.key);
	const current = chunkErrorEntries[index];
	if (current !== undefined && current.file === entry.file && current.control === entry.control) return;
	setChunkErrorEntries(index < 0 ? [...chunkErrorEntries, entry] : chunkErrorEntries.with(index, entry));
}

function dropChunkErrorEntry(key: string)
{
	if (chunkErrorEntries.some((entry) => entry.key === key))
		setChunkErrorEntries(chunkErrorEntries.filter((entry) => entry.key !== key));
}

function subscribeChunkErrors(listener: () => void)
{
	chunkErrorListeners.add(listener);
	return () =>
	{
		chunkErrorListeners.delete(listener);
	};
}

/** Upstream's role: `speak` draws the copy, `toast` only the control (the copy goes to a toast), `still` nothing. */
type ChunkErrorRole = "speak" | "toast" | "still";

function chunkErrorRole(entries: readonly ChunkErrorEntry[], key: string): ChunkErrorRole
{
	const entry = entries.find((candidate) => candidate.key === key);
	if (entry === undefined) return "still";
	const latest = entry.file === undefined ? entry : entries.findLast((candidate) => candidate.file === entry.file);
	if (latest !== entry) return "still";
	return entry.control ? "toast" : "speak";
}

/** Registers the measured view in the store and returns its role; unmeasured views are still. */
function useChunkErrorRole(key: string, file: string | undefined, form: ChunkErrorForm | undefined): ChunkErrorRole
{
	const entries = useSyncExternalStore(
		subscribeChunkErrors,
		() => chunkErrorEntries,
		() => NO_ENTRIES,
	);
	useLayoutEffect(() =>
	{
		if (form === undefined) return;
		putChunkErrorEntry(
			{
				key,
				file,
				control: form === "control",
			},
		);
	}, [key, file, form]);
	useLayoutEffect(
		() => () =>
		{
			dropChunkErrorEntry(key);
		},
		[key],
	);
	return chunkErrorRole(entries, key);
}

/** Upstream `K6`: a control-sized view hands its copy to a page toast while it shows. */
function useChunkErrorToast(show: boolean, copy: string, uniqueKey: string)
{
	const toast = useContext(ToastContext);
	useEffect(() =>
	{
		if (!show || toast === null) return undefined;
		const controller = new AbortController();
		toast(
			{
				message: copy,
				kind: "warning",
				durationMs: null,
				signal: controller.signal,
				uniqueKey,
			},
		);
		return () =>
		{
			controller.abort();
		};
	}, [show, copy, uniqueKey, toast]);
}

/** Upstream ErrorView's control size: a Banner sizes its own, otherwise it scales with the box height. */
function controlSize(form: ChunkErrorForm, banner: boolean, height: number): ApprovalActionSize
{
	if (banner || form === "compact" || height >= 32) return "sm";
	return height >= 24 ? "xs" : "xxs";
}

/* Upstream ErrorView's wrapper per form and role. */
function overlayClass(form: ChunkErrorForm, role: ChunkErrorRole): string
{
	if (form === "compact") return "min-w-0";
	if (form === "area") return "absolute inset-x-0 top-0 min-w-0 p-md";
	if (role === "speak") return "absolute inset-0 flex min-w-0 items-center";
	return `absolute inset-0 flex min-w-0 items-center justify-end${form === "row" ? " px-sm" : ""}`;
}

/**
 * Upstream's recovery-kit ErrorView (`G5`), picked by the placeholder's measured size (`$H`):
 * - `area`, `compact` and a row tall enough for it (56px at 320px wide, or 96px) draw a neutral cds Banner with
 *   the copy and a small secondary Retry or Reload described by it;
 * - a shorter row draws one inline line (copy truncated under 40px, else clamped to two lines) and a Retry
 *   scaled with the height (sm from 32px, xs from 24px, else xxs);
 * - a `control` fills the box with the button alone (icon-only under 56px wide), its copy screen-reader only and
 *   raised as a toast.
 * Of several views of the same failed `file`, only the latest one speaks; the others keep just the placeholder.
 * With a `placeholder` (the surface's loading placeholder) it keeps an inert, invisible copy of it under the
 * view so the box keeps the loading size.
 */
export function ChunkErrorView({
	state,
	failed,
	file,
	busy = false,
	placeholder,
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
	onRetry: () => void;
	onReload: () => void;
})
{
	const id = useId();
	const reload = reloadsPage(state);
	const {rootRef, form, width, height} = useChunkErrorForm(placeholder !== undefined);
	const role = useChunkErrorRole(id, file, form);
	const copy = chunkErrorCopy(state, failed);
	useChunkErrorToast(role === "toast", copy, `chunk-error:${file ?? id}`);
	const compact = form === "compact";
	const label = reload ? "Reload" : "Retry";
	const tall = (height >= 56 && width >= 320) || height >= 96;
	const banner = form === "area" || form === "compact" || (form === "row" && tall);
	const iconOnly = form === "control" && width < 56;
	const controlClass = form === "control" ? `h-full w-full min-w-0${iconOnly ? " px-0" : ""}` : "shrink-0";
	const button =
		form === undefined ? null : (
			<ApprovalActionButton
				variant="secondary"
				size={controlSize(form, banner, height)}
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
				onClick={reload ? onReload : onRetry}
			>
				{iconOnly ? <Icon name="ArrowClockwise" /> : label}
			</ApprovalActionButton>
		);
	let body: ReactNode = null;
	if (form !== undefined && role === "toast")
		body = (
			<>
				{button}
				<span id={id} className="sr-only" role="status">
					{copy}
				</span>
			</>
		);
	else if (form !== undefined && role === "speak" && banner)
		body = (
			<NoticeBanner keyline={null} className={form === "row" ? "w-full" : undefined} action={button}>
				<span id={id} className="min-w-0" role="status">
					{copy}
				</span>
			</NoticeBanner>
		);
	else if (form !== undefined && role === "speak")
		body = (
			<span
				className={`flex w-full min-w-0 items-center gap-x-xs @container${height >= 88 ? " flex-wrap content-center gap-y-1 py-xs" : ""} px-sm`}
			>
				<span className={`flex min-w-0 items-center gap-x-xs ${height >= 88 ? "flex-auto" : "flex-1"}`}>
					<span
						id={id}
						role="status"
						title={copy}
						className={`min-w-0 text-start text-body @max-md:text-footnote text-muted-as-secondary ${height < 40 ? "truncate" : "line-clamp-2 break-words"}`}
					>
						<bdi>{copy}</bdi>
					</span>
				</span>
				{button}
			</span>
		);
	return (
		<div
			ref={rootRef}
			className={compact ? "min-w-0" : "relative grid min-w-0"}
			data-chunk-error={state}
			data-chunk-error-form={form}
		>
			{placeholder !== undefined && (
				<div
					aria-hidden
					inert
					className={`col-start-1 row-start-1 min-w-0 invisible${compact ? " h-0 overflow-hidden" : ""}`}
				>
					{placeholder}
				</div>
			)}
			{form !== undefined && body !== null && <div className={overlayClass(form, role)}>{body}</div>}
		</div>
	);
}

/** A failed lazy download drawn as upstream's ErrorView, busy once its Reload was pressed. */
export function InlineChunkError({
	state,
	failed,
	file,
	placeholder,
	onRetry,
}: {
	state: ChunkErrorState;
	failed?: string | undefined;
	file?: string | undefined;
	placeholder: ReactNode;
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
			onRetry={onRetry}
			onReload={() =>
			{
				setBusy(true);
				browserStaleChunkDeps.reload();
			}}
		/>
	);
}
