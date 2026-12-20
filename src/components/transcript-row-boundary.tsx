import {type ReactNode, useCallback, useEffect, useId, useRef, useState} from "react";

import {isStaleChunkError} from "../lib/stale-chunk-reload";
import {ApprovalActionButton} from "./approval-action-button";
import {NoticeBanner} from "./notice-banner";
import {RenderErrorBoundary} from "./render-error-boundary";
import {PART_CRASHED_COPY} from "./tool-card-boundary";

/** Upstream TranscriptRow's `kind`: an assistant reply, or any other row. */
export type TranscriptRowCrashKind = "reply" | "row";

/** Upstream `WH` messages. */
const ROW_CRASH_COPY =
{
	row: PART_CRASHED_COPY,
	reply: "This response didn’t load.",
	needsReload: "Couldn’t load this. Reload the page to continue.",
	retry: "Try again",
	reload: "Reload",
} as const;

/* Upstream `f2`: a retry stays marked this long, and past it only while the row is still crashed. */
const RETRY_WINDOW_MS = 10_000;

function reloadPage()
{
	window.location.reload();
}

/** Upstream `AG`: a hash of the first seven stack lines. */
function stackHash(error: Error): string
{
	let hash = 5381;
	for (const line of (error.stack ?? "").split("\n").slice(0, 7))
		for (let i = 0; i < line.length; i += 1) hash = (Math.imul(hash, 33) + line.charCodeAt(i)) | 0;
	return (hash >>> 0).toString(36);
}

/* Upstream `Rw`: a crash already logged from any row isn't logged again. */
const reportedCrashes = new Set<string>();

function reportRowCrash(error: unknown)
{
	if (error instanceof Error)
	{
		const key = `${error.name}:${stackHash(error)}`;
		if (reportedCrashes.has(key)) return;
		reportedCrashes.add(key);
	}
	console.error("[transcript-row]", error);
}

/**
 * Upstream `f2`'s `retried`: set by Try again, kept past 10 s only while the row is still crashed,
 * and cleared when new row data (`resetOn`) arrives. A retried crash asks for a page reload.
 */
function useRetried(resetOn: unknown)
{
	const [retried, setRetried] = useState(false);
	const [shownFor, setShownFor] = useState(resetOn);
	const crashed = useRef(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	if (shownFor !== resetOn)
	{
		setShownFor(resetOn);
		setRetried(false);
	}
	useEffect(() =>
	{
		crashed.current = false;
		return () =>
		{
			clearTimeout(timer.current);
		};
	}, [resetOn]);
	const onError = useCallback(() =>
	{
		crashed.current = true;
	}, []);
	const noteRetry = useCallback(() =>
	{
		crashed.current = false;
		setRetried(true);
		clearTimeout(timer.current);
		timer.current = setTimeout(() =>
		{
			if (!crashed.current) setRetried(false);
		}, RETRY_WINDOW_MS);
	}, []);
	return {
		retried,
		onError,
		noteRetry,
	};
}

/** Upstream `Lp`: after a retry, focus falls back to the row article that held it. */
function withFocusReturn(onRetry: () => void): () => void
{
	return () =>
	{
		const view = document.defaultView;
		const article = document.activeElement
			?.closest("[data-transcript-row-crashed]")
			?.parentElement?.closest<HTMLElement>("[tabindex]");
		onRetry();
		view?.requestAnimationFrame(() =>
		{
			const active = document.activeElement;
			if (active === null || active === document.body)
				article?.focus(
					{
						preventScroll: true,
					},
				);
		});
	};
}

/**
 * Upstream `Tb`: the crashed row's one-line warning banner; a retried crash offers Reload instead.
 * Like `Tb`'s `role: announce ? undefined : "none"`, only an announcing banner is a status region.
 */
function TranscriptRowCrashed({
	kind,
	announce,
	needsReload,
	onRetry,
	onReload,
}: {
	kind: TranscriptRowCrashKind;
	announce: boolean;
	needsReload: boolean;
	onRetry: () => void;
	onReload: () => void;
})
{
	const messageId = useId();
	const reloadOnClick = () =>
	{
		onReload();
	};
	return (
		<div
			data-transcript-row-crashed={kind}
			data-transcript-row-stage={needsReload ? "reload" : undefined}
			className="py-sm"
		>
			<NoticeBanner
				keyline={null}
				role={announce ? "status" : "none"}
				variant="warning"
				action={
					<ApprovalActionButton
						variant="secondary"
						aria-describedby={messageId}
						onClick={needsReload ? reloadOnClick : withFocusReturn(onRetry)}
					>
						{needsReload ? ROW_CRASH_COPY.reload : ROW_CRASH_COPY.retry}
					</ApprovalActionButton>
				}
			>
				<span id={messageId}>{needsReload ? ROW_CRASH_COPY.needsReload : ROW_CRASH_COPY[kind]}</span>
			</NoticeBanner>
		</div>
	);
}

/**
 * Upstream's TranscriptRow boundary (`mH` over `N8`): a render crash replaces only its row with a
 * banner; a stale-chunk error escalates to the route's reload. New row data (`resetOn`) redraws it.
 */
export function TranscriptRowBoundary({
	kind,
	announce = false,
	resetOn,
	reload = reloadPage,
	children,
}: {
	kind: TranscriptRowCrashKind;
	/** Upstream's `announce`: the classic row list sets it; shared feed rows leave the banner role-less. */
	announce?: boolean;
	resetOn: unknown;
	/** The Reload stage's page reload; tests inject one. */
	reload?: () => void;
	children: ReactNode;
})
{
	const {retried, onError, noteRetry} = useRetried(resetOn);
	return (
		<RenderErrorBoundary
			resetOn={resetOn}
			report={reportRowCrash}
			reportEveryCatch
			onError={onError}
			fallback={(error, redraw) =>
			{
				if (isStaleChunkError(error)) throw error;
				return (
					<TranscriptRowCrashed
						kind={kind}
						announce={announce}
						needsReload={retried}
						onReload={reload}
						onRetry={() =>
						{
							noteRetry();
							redraw();
						}}
					/>
				);
			}}
		>
			{children}
		</RenderErrorBoundary>
	);
}
