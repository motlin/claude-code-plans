import {useQueryClient} from "@tanstack/react-query";
import {Loader2} from "lucide-react";
import {useCallback, useEffect, useRef, useState} from "react";
import {fetchEarlierTranscript, useHasEarlierTranscript} from "../lib/api/sessions";
import {CHAT_LIST_COLUMN_CLASS} from "../lib/transcript-width";
import {findScrollContainer, toObserverRoot} from "./scroll-container";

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
 * this pulls the previous page when the reader scrolls back to it. Like
 * claude.ai/code it loads silently, showing only a spinner while a page is in
 * flight.
 */
export function TranscriptHistoryLoader({sessionId, startIndex, chainVersion}: TranscriptHistoryLoaderProps)
{
	const queryClient = useQueryClient();
	const hasEarlier = useHasEarlierTranscript(
		sessionId,
		{
			startIndex,
			chainVersion,
		},
	);
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState("");
	/**
	 * Counts pages that landed. A page can land without moving `startIndex` as
	 * this view sees it -- a few metadata records render nothing -- and the
	 * sentinel then never leaves view, so a standing observer says nothing more.
	 * Bumping this rebuilds the observer, whose opening delivery asks again.
	 * Failures don't count: rebuilding on them would turn an error into a loop.
	 */
	const [landedPages, setLandedPages] = useState(0);
	const inFlightRef = useRef(false);
	const sentinelRef = useRef<HTMLDivElement>(null);
	/**
	 * Whether seeing the sentinel counts as the reader asking for history. The
	 * session view opens scrolled to the newest message, but it renders at the
	 * top first -- auto-loading on that opening frame would fetch history nobody
	 * asked for, on every visit. So wait until the sentinel has been out of view
	 * once; from then on, seeing it means the reader scrolled to it. This
	 * outlives the observer below, which is rebuilt around every landed page.
	 */
	const armedRef = useRef(false);

	const loadEarlier = useCallback(async () =>
	{
		if (inFlightRef.current) return;
		inFlightRef.current = true;
		setIsLoading(true);
		try
		{
			const outcome = await fetchEarlierTranscript(queryClient, sessionId);
			setError("");
			if (outcome === "merged" || outcome === "nothing_above" || outcome === "cursor_recovered")
			{
				setLandedPages((count) => count + 1);
			}
		}
		catch (cause)
		{
			setError(cause instanceof Error ? cause.message : "Failed to load earlier messages");
		}
		finally
		{
			inFlightRef.current = false;
			setIsLoading(false);
		}
	}, [queryClient, sessionId]);

	/**
	 * Watch the top of the transcript. Re-running on every landed page is what
	 * keeps paging going when the page that landed was too short to push the
	 * sentinel back out of view: nothing about the intersection changed, so a
	 * standing observer would say nothing, while a fresh one opens by
	 * re-delivering the current state -- and that state is "still at the top,
	 * still wanting more". Arming has to survive that rebuild for the
	 * re-delivery to read as an ask rather than as another opening frame.
	 */
	useEffect(() =>
	{
		const sentinel = sentinelRef.current;
		if (!sentinel) return undefined;
		const scroller = findScrollContainer(sentinel);
		let intersecting = false;
		let frame = 0;
		/**
		 * A transcript shorter than the scroller plus the lookahead margin can never
		 * take the sentinel out of view, so it would never arm. Once the opening
		 * frames have laid out and scrolled, a view that sits at its newest message
		 * with the sentinel still in view has nowhere further to scroll: load, as if
		 * the reader had scrolled to it.
		 */
		const loadIfStuckInView = () =>
		{
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() =>
			{
				frame = requestAnimationFrame(() =>
				{
					const {clientHeight, scrollHeight, scrollTop} = scroller;
					const atNewest = clientHeight > 0 && scrollTop >= scrollHeight - clientHeight - 1;
					if (intersecting && !armedRef.current && atNewest) void loadEarlier();
				});
			});
		};
		const observer = new IntersectionObserver(
			(entries) =>
			{
				// A fast scroll down and back up arrives as one callback carrying both
				// transitions, so walk the whole batch in order rather than reading
				// only the first entry and throwing the arrival away.
				for (const entry of entries)
				{
					intersecting = entry.isIntersecting;
					if (!entry.isIntersecting)
					{
						armedRef.current = true;
						continue;
					}
					if (armedRef.current) void loadEarlier();
					else loadIfStuckInView();
				}
			},
			{
				root: toObserverRoot(scroller),
				// Start the fetch a screenful early so the older messages are usually
				// already in place by the time the reader scrolls onto them.
				rootMargin: "600px 0px 0px 0px",
			},
		);
		observer.observe(sentinel);
		return () =>
		{
			cancelAnimationFrame(frame);
			observer.disconnect();
		};
	}, [loadEarlier, startIndex, hasEarlier, landedPages]);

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
			{error && <span className="text-danger-000">{error}</span>}
		</div>
	);
}
