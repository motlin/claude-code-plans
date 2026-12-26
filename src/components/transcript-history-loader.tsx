import {useQueryClient} from "@tanstack/react-query";
import {Loader2} from "lucide-react";
import {useCallback, useEffect, useRef, useState} from "react";
import
{
	fetchEarlierTranscript,
	sessionQueryKeys,
	useHasEarlierTranscript,
	type TranscriptData,
} from "../lib/api/sessions";
import {CHAT_LIST_COLUMN_CLASS} from "../lib/transcript-width";
import {TRANSCRIPT_FOLLOWING_ATTR} from "../lib/transcript-end-observer";
import {findScrollContainer, toObserverRoot} from "./scroll-container";
import {useToast} from "./toast-context";
import {CdsButton} from "./ui/button";

interface TranscriptHistoryLoaderProps
{
	sessionId: string;
	/** Index of the oldest record the client holds; 0 means nothing is missing. */
	startIndex: number;
	/** The cached window's chain version; a lost cursor stops paging only for the window it was lost from. */
	chainVersion: string;
}

/**
 * Head of a windowed transcript. The endpoint serves the tail of a long
 * session's JSONL, so everything before `startIndex` is still on the server;
 * this pulls the previous page when the reader scrolls back near it. Like
 * claude.ai/code it loads silently, showing only a spinner while a page is in
 * flight, and a Retry row plus a toast when one fails.
 */
/**
 * Upstream `An`'s near-top distance: within this many pixels of the top, an unpinned view loads the previous page. Also
 * its auto-drain distance: a view that scrolls by less than this loads the previous page, pinned or not.
 */
const NEAR_TOP_PX = 1200;

export function TranscriptHistoryLoader({sessionId, startIndex, chainVersion}: TranscriptHistoryLoaderProps)
{
	const queryClient = useQueryClient();
	const toast = useToast();
	const hasEarlier = useHasEarlierTranscript(
		sessionId,
		{
			startIndex,
			chainVersion,
		},
	);
	const [isLoading, setIsLoading] = useState(false);
	const [failed, setFailed] = useState(false);
	/**
	 * Counts pages that landed. A page can land without moving `startIndex` as
	 * this view sees it -- a few metadata records render nothing -- and nothing
	 * about the scroll position changes, so no event asks again. Bumping this
	 * re-runs the near-top check. Failures don't count: re-checking on them
	 * would turn an error into a loop.
	 */
	const [landedPages, setLandedPages] = useState(0);
	const inFlightRef = useRef(false);
	/**
	 * A failed page stops the near-top loads until the reader leaves the top and comes back: re-checking on every
	 * scroll event would otherwise retry a failing fetch as fast as it can fail. Pressing Retry clears it too.
	 */
	const failedRef = useRef(false);
	const sentinelRef = useRef<HTMLDivElement>(null);

	const loadEarlier = useCallback(async () =>
	{
		if (inFlightRef.current) return;
		inFlightRef.current = true;
		setIsLoading(true);
		setFailed(false);
		try
		{
			const outcome = await fetchEarlierTranscript(queryClient, sessionId);
			if (outcome === "merged" || outcome === "nothing_above")
			{
				setLandedPages((count) => count + 1);
			}
		}
		catch
		{
			failedRef.current = true;
			setFailed(true);
			toast(
				{
					kind: "error",
					message: "Couldn’t load earlier messages. Try again.",
				},
			);
		}
		finally
		{
			inFlightRef.current = false;
			setIsLoading(false);
		}
	}, [queryClient, sessionId, toast]);

	/**
	 * Upstream's near-top load (`An`): whenever the laid-out view is not following the newest message and sits within
	 * 1200px of the top, pull the previous page. It re-checks on scroll, when follow changes and when the scrollport's
	 * height changes, and again after every landed page -- a page too short to push the view past 1200px keeps paging.
	 * The opening frame needs no guard: the transcript follows the newest message from mount until the reader leaves it.
	 *
	 * Upstream's auto-drain (`Dn`): a view that can't scroll by 1200px may never leave the newest message, so there it
	 * loads whether or not it follows. It also re-checks when the content's height changes, and asks for the next page
	 * only once the last one has rendered. A failed page stops it, since such a view has no top to leave.
	 */
	useEffect(() =>
	{
		const sentinel = sentinelRef.current;
		const region = sentinel?.parentElement;
		if (!sentinel || !region) return undefined;
		const scroller = findScrollContainer(sentinel);
		const following = () =>
			region.querySelector(`[${TRANSCRIPT_FOLLOWING_ATTR}]`)?.getAttribute(TRANSCRIPT_FOLLOWING_ATTR);
		const isShort = () => scroller.scrollHeight - scroller.clientHeight < NEAR_TOP_PX;
		const check = () =>
		{
			const state = following();
			if (scroller.clientHeight <= 0 || state === undefined || state === null) return;
			if (isShort())
			{
				const held = queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript(sessionId));
				if (!failedRef.current && held?.startIndex === startIndex) void loadEarlier();
				return;
			}
			if (scroller.scrollTop >= NEAR_TOP_PX || state === "true")
			{
				failedRef.current = false;
				return;
			}
			if (!failedRef.current) void loadEarlier();
		};
		check();
		const scrollTarget = toObserverRoot(scroller) ?? window;
		scrollTarget.addEventListener(
			"scroll",
			check,
			{
				passive: true,
			},
		);
		const followChanges = new MutationObserver(check);
		followChanges.observe(
			region,
			{
				subtree: true,
				attributeFilter: [TRANSCRIPT_FOLLOWING_ATTR],
			},
		);
		let height = scroller.clientHeight;
		const resizes =
			typeof ResizeObserver === "undefined"
				? null
				: new ResizeObserver(() =>
					{
						if (scroller.clientHeight === height && !isShort()) return;
						height = scroller.clientHeight;
						check();
					});
		resizes?.observe(scroller);
		resizes?.observe(region);
		return () =>
		{
			scrollTarget.removeEventListener("scroll", check);
			followChanges.disconnect();
			resizes?.disconnect();
		};
	}, [loadEarlier, queryClient, sessionId, startIndex, hasEarlier, landedPages]);

	// Nothing earlier: the window starts at the file's first record, or its cursor was lost (upstream stops quietly).
	if (!hasEarlier) return null;

	return (
		<div
			ref={sentinelRef}
			data-testid="transcript-history-loader"
			className={`${CHAT_LIST_COLUMN_CLASS} flex flex-col items-center gap-1 pt-4 text-xs text-t6`}
		>
			{/* The spinner's row stays reserved while idle: nothing anchors the transcript against it appearing or going. */}
			<div data-testid="transcript-history-spinner-slot" className="flex h-4 justify-center">
				{isLoading && (
					<div role="status" className="flex justify-center">
						<Loader2 aria-hidden="true" className="size-4 animate-spin" />
						<span className="sr-only">Loading...</span>
					</div>
				)}
			</div>
			{failed && (
				<>
					<span className="text-footnote text-muted-as-secondary">Couldn’t load older messages.</span>
					<CdsButton
						variant="ghost"
						size="xxs"
						onClick={() =>
						{
							failedRef.current = false;
							void loadEarlier();
						}}
					>
						Retry
					</CdsButton>
				</>
			)}
		</div>
	);
}
