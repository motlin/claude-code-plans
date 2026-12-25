import {useEffect, useRef, type ReactNode} from "react";

import {currentChunkErrorState} from "../../lib/chunk-error-state";
import {browserStaleChunkDeps} from "../../lib/stale-chunk-reload";
import {InlineChunkError} from "../chunk-error-view";
import {DeferredPaneStatus, PaneChromeHeader} from "./deferred-pane-status";
import type {PaneChrome} from "./pane-registry";

function reloadPage()
{
	browserStaleChunkDeps.reload();
}

/** A failed pane download: upstream's inline ErrorView over the loading status, or the pane's unrecoverable fallback. */
export function DeferredChunkFailure({
	title,
	chrome,
	retried,
	unrecoverable,
	failed,
	file,
	onRetry,
}: {
	title: string;
	chrome: PaneChrome | undefined;
	retried: boolean;
	unrecoverable: ((reload: () => void) => ReactNode) | undefined;
	failed: string | undefined;
	/** The chunk that failed to load. */
	file: string | undefined;
	onRetry: () => void;
})
{
	const state = currentChunkErrorState(retried);
	if (state === "reload" && unrecoverable !== undefined)
		return (
			<>
				{chrome !== undefined && <PaneChromeHeader title={title} chrome={chrome} />}
				<div className="relative min-h-0 flex-1">{unrecoverable(reloadPage)}</div>
			</>
		);
	return (
		<DeferredPaneStatus title={title} chrome={chrome}>
			<InlineChunkError
				state={state}
				failed={failed}
				file={file}
				placeholder={<DeferredPaneLoading title={title} />}
				onRetry={onRetry}
			/>
		</DeferredPaneStatus>
	);
}

/**
 * A deferred pane's loading line, also kept invisibly under its ErrorView so the box keeps its size. While mounted it
 * reports each pointer press in its own document that lands outside its pane.
 */
export function DeferredPaneLoading({
	title,
	onPressElsewhere,
}: {
	title: string;
	onPressElsewhere?: (() => void) | undefined;
})
{
	const loadingRef = useRef<HTMLParagraphElement>(null);
	useEffect(() =>
	{
		const loading = loadingRef.current;
		if (loading === null || onPressElsewhere === undefined) return undefined;
		const {ownerDocument} = loading;
		const onPointerDown = (event: PointerEvent) =>
		{
			const pane = loading.closest("[data-pane-root]");
			if (pane === null || !event.composedPath().includes(pane)) onPressElsewhere();
		};
		ownerDocument.addEventListener("pointerdown", onPointerDown, true);
		return () =>
		{
			ownerDocument.removeEventListener("pointerdown", onPointerDown, true);
		};
	}, [onPressElsewhere]);
	return (
		<p ref={loadingRef} role="status">
			Loading {title.toLowerCase()}…
		</p>
	);
}
