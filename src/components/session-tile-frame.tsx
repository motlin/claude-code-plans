import {useRouter} from "@tanstack/react-router";
import {sessionScrollKey} from "../lib/session-route-location";
import {SessionTileGeometryReadyContext} from "./session-tile-geometry-context";
import {dropFileContext, fileContextAccepts} from "../lib/file-context-drag";
import {useScrollGutterVar} from "../hooks/use-scroll-gutter-var";
import {SESSION_TILE_CLASS} from "./dock-tokens";
import {useChatPanelAttributes} from "./panes/pane-host-context";
import {TooltipPortalContext} from "./ui/tooltip-portal-context";
import {ChatFileDropContext, type ChatFileDropHandler} from "./chat-file-drop-context";
import {ChatFileDropZone} from "./chat-file-drop-zone";
import {TranscriptOverlayHostContext} from "./transcript-overlay-host-context";
import {useCallback, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject} from "react";

/** Upstream's rounded chat card; its chrome stays outside the single scroll/restoration owner. */
export function SessionTileFrame({
	sessionId,
	header,
	anchorRef,
	children,
	footer,
	visitKey,
	restoredScrollY,
	rail = null,
	outline,
	railDocked = false,
	tileRef,
}: {
	sessionId: string;
	header: ReactNode;
	anchorRef: Ref<HTMLDivElement>;
	children: ReactNode;
	footer: ReactNode;
	visitKey: string;
	restoredScrollY: number | undefined;
	/** The session rail's column, docked over the scrollport's end below the header. */
	rail?: ReactNode;
	/** The session outline, drawn over the scrollport's start gutter; it reads the scroller it is handed. */
	outline?: ((scrollRef: RefObject<HTMLDivElement | null>) => ReactNode) | undefined;
	/** Re-centres the chat column in the room the docked rail leaves. */
	railDocked?: boolean;
	/** The tile root, which the session rail measures to decide whether it fits. */
	tileRef?: Ref<HTMLDivElement> | undefined;
})
{
	const router = useRouter();
	const panelAttributes = useChatPanelAttributes();
	// The session composer's attach, registered through ChatFileDropContext; none while archived or chrome-hidden.
	const [chatDrop, setChatDrop] = useState<
	{
		handler: ChatFileDropHandler;
	} | null>(null);
	const registerChatDrop = useCallback((handler: ChatFileDropHandler) =>
	{
		const entry =
		{
			handler,
		};
		setChatDrop(entry);
		return () =>
		{
			setChatDrop((current) => (current === entry ? null : current));
		};
	}, []);
	const dropIntoComposer = useCallback(
		(files: readonly File[]) =>
		{
			chatDrop?.handler(files);
		},
		[chatDrop],
	);
	// Overlays pinned to the transcript's top edge (the sticky prompt bubble) portal into the scrollport's wrapper.
	const [overlayHost, setOverlayHost] = useState<HTMLDivElement | null>(null);
	const pendingRendered = useRef<(() => void) | undefined>(undefined);
	const scrollerRef = useRef<HTMLDivElement>(null);
	const tileNodeRef = useRef<HTMLDivElement>(null);
	const setTileNode = useCallback(
		(node: HTMLDivElement | null) =>
		{
			tileNodeRef.current = node;
			if (typeof tileRef === "function") tileRef(node);
			else if (tileRef) tileRef.current = node;
		},
		[tileRef],
	);
	useScrollGutterVar(scrollerRef, tileNodeRef);
	const geometryReady = useRef<string | undefined>(undefined);
	const restoredHost = useRef<
	{
		node: HTMLDivElement;
		visitKey: string;
	} | null>(null);
	const pendingFrame = useRef<number | undefined>(undefined);
	const restoreGeometry = useCallback(() =>
	{
		geometryReady.current = visitKey;
		const scroller = scrollerRef.current;
		if (
			!scroller ||
			pendingFrame.current !== undefined ||
			pendingRendered.current !== undefined ||
			(restoredHost.current?.node === scroller && restoredHost.current.visitKey === visitKey)
		)
			return;
		if (restoredScrollY === undefined)
		{
			restoredHost.current =
			{
				node: scroller,
				visitKey,
			};
		}
		else
		{
			// A pending navigation can change the router location while this departing
			// visit is still painted. Only schedule a cold restore for our own visit.
			const location = router.state.location;
			const locationKey = location.state.__TSR_key ?? location.href;
			if (sessionScrollKey(location, sessionId) !== visitKey) return;
			// Warm routes restore in the router's rendered pass. A cold identity/data
			// mount missed that pass, so apply its captured snapshot once afterward.
			// Geometry can commit while the router still resolves the previous location.
			const scheduleFallback = () =>
			{
				pendingFrame.current = requestAnimationFrame(() =>
				{
					pendingFrame.current = undefined;
					if (
						scrollerRef.current !== scroller ||
						sessionScrollKey(router.state.location, sessionId) !== visitKey
					)
						return;
					if (scroller.scrollTop !== restoredScrollY) scroller.scrollTop = restoredScrollY;
					restoredHost.current =
					{
						node: scroller,
						visitKey,
					};
				});
			};
			const resolved = router.state.resolvedLocation;
			if ((resolved?.state.__TSR_key ?? resolved?.href) === locationKey) scheduleFallback();
			else
				pendingRendered.current = router.subscribe("onRendered", ({toLocation}) =>
				{
					if ((toLocation.state.__TSR_key ?? toLocation.href) !== locationKey) return;
					pendingRendered.current?.();
					pendingRendered.current = undefined;
					if (sessionScrollKey(router.state.location, sessionId) === visitKey) scheduleFallback();
				});
		}
	}, [visitKey, restoredScrollY, router, sessionId]);
	useLayoutEffect(() =>
	{
		if (geometryReady.current === visitKey) restoreGeometry();
		return () =>
		{
			pendingRendered.current?.();
			pendingRendered.current = undefined;
			if (pendingFrame.current !== undefined) cancelAnimationFrame(pendingFrame.current);
			pendingFrame.current = undefined;
		};
	}, [visitKey, restoreGeometry]);
	const cancelPendingRestore = () =>
	{
		if (pendingFrame.current === undefined && pendingRendered.current === undefined) return;
		pendingRendered.current?.();
		pendingRendered.current = undefined;
		if (pendingFrame.current !== undefined) cancelAnimationFrame(pendingFrame.current);
		pendingFrame.current = undefined;
		const node = scrollerRef.current;
		if (node)
			restoredHost.current =
			{
				node,
				visitKey,
			};
	};

	return (
		<div
			ref={setTileNode}
			data-session-tile
			className={SESSION_TILE_CLASS}
			{...panelAttributes}
			{...(railDocked
				?
					{
						"data-session-rail-docked": "",
					}
				: {})}
		>
			<ChatFileDropContext.Provider value={registerChatDrop}>
				{/* Upstream wraps the chat column in its FileDropZone; inside the card so the badge clips to its corners. */}
				<ChatFileDropZone
					onDrop={dropIntoComposer}
					appDrag={
					{
						accepts: (event) => fileContextAccepts(event, sessionId),
						onDrop: dropFileContext,
					}}
					disabled={chatDrop === null}
					// Upstream's rail column: its vh-max-420 one-scroller tokens sit on the non-rail branch (cc43287c9 `_r`).
					className="h-full min-w-0 flex flex-col"
				>
					<div className="shrink-0">{header}</div>
					<div
						ref={setOverlayHost}
						// Upstream's transcript region (`tj`): read gates re-measure when its inline style changes.
						data-epitaxy-transcript-region=""
						className="relative flex min-h-0 flex-1 flex-col"
					>
						<div
							ref={scrollerRef}
							onWheelCapture={cancelPendingRestore}
							onTouchMoveCapture={cancelPendingRestore}
							onPointerDownCapture={cancelPendingRestore}
							onKeyDownCapture={(event) =>
							{
								if (
									["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(
										event.key,
									)
								)
									cancelPendingRestore();
							}}
							data-session-scrollport
							data-scroll-restoration-id="main"
							className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [contain:strict] [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]"
						>
							{/* The scroller clips at its edges, so tooltips inside it portal over the viewport. */}
							<TooltipPortalContext.Provider value>
								<div ref={anchorRef} className="flex min-h-full flex-col">
									<SessionTileGeometryReadyContext.Provider value={restoreGeometry}>
										<TranscriptOverlayHostContext.Provider value={overlayHost}>
											<div className="flex-1">{children}</div>
										</TranscriptOverlayHostContext.Provider>
									</SessionTileGeometryReadyContext.Provider>
									{footer}
								</div>
							</TooltipPortalContext.Provider>
						</div>
						{outline?.(scrollerRef)}
						{rail}
					</div>
				</ChatFileDropZone>
			</ChatFileDropContext.Provider>
		</div>
	);
}
