import {type ReactNode, useId, useLayoutEffect, useRef, useState} from "react";

import {type ChunkErrorState, chunkErrorCopy, reloadsPage} from "../lib/chunk-error-state";
import {browserStaleChunkDeps} from "../lib/stale-chunk-reload";
import {ApprovalActionButton} from "./approval-action-button";
import {NoticeBanner} from "./notice-banner";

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
	};
}

/* Upstream ErrorView's banner wrapper per form; `undefined` (not yet measured) keeps the overlay like `row`. */
function overlayClass(form: ChunkErrorForm | undefined): string
{
	if (form === "compact") return "min-w-0";
	if (form === "area") return "absolute inset-x-0 top-0 min-w-0 p-md";
	return "absolute inset-0 flex min-w-0 items-center";
}

/**
 * Upstream's recovery-kit ErrorView (`G5`): a neutral cds Banner holding the copy and a small secondary Retry
 * or Reload described by it. With a `placeholder` (the surface's loading placeholder) it keeps an inert,
 * invisible copy of it under the banner so the box keeps the loading size, and picks its form from that size.
 */
export function ChunkErrorView({
	state,
	failed,
	busy = false,
	placeholder,
	onRetry,
	onReload,
}: {
	state: ChunkErrorState;
	/** The surface's own failure copy (upstream's lazy `options.failed`), in place of `Couldn’t load this.` */
	failed?: string | undefined;
	busy?: boolean;
	placeholder?: ReactNode;
	onRetry: () => void;
	onReload: () => void;
})
{
	const id = useId();
	const reload = reloadsPage(state);
	const {rootRef, form} = useChunkErrorForm(placeholder !== undefined);
	const compact = form === "compact";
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
			<div className={overlayClass(form)}>
				<NoticeBanner
					keyline={null}
					action={
						<ApprovalActionButton
							variant="secondary"
							size="sm"
							busy={busy}
							busyLabel="Loading…"
							aria-describedby={id}
							onClick={reload ? onReload : onRetry}
						>
							{reload ? "Reload" : "Retry"}
						</ApprovalActionButton>
					}
				>
					<span id={id} className="min-w-0" role="status">
						{chunkErrorCopy(state, failed)}
					</span>
				</NoticeBanner>
			</div>
		</div>
	);
}

/** A failed lazy download drawn as upstream's ErrorView, busy once its Reload was pressed. */
export function InlineChunkError({
	state,
	failed,
	placeholder,
	onRetry,
}: {
	state: ChunkErrorState;
	failed?: string | undefined;
	placeholder: ReactNode;
	onRetry: () => void;
})
{
	const [busy, setBusy] = useState(false);
	return (
		<ChunkErrorView
			state={state}
			failed={failed}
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
