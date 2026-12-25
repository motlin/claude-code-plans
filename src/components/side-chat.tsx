import {useContext, useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";

import {showUndoPlace} from "../lib/session-undo";
import {closeSideChat, setSideChatCovered, setSideChatMode, useSideChat} from "../lib/side-chat-store";
import {deferredComponent} from "./deferred-component";
import {PortalDocumentContext} from "./portal-document-context";
import {registerPane} from "./panes/pane-registry";
import {SidePanelContext, useOptionalPaneHost} from "./panes/pane-host-context";
import {sideChatPanel} from "./side-chat-panel-module";
import {useToast} from "./toast-context";
import {ViewportPortal} from "./viewport-portal";

// No upstream lazy counterpart was found in the 11-10 crawl, so a failed download stays fail-open (renders nothing).
const SideChatPanel = deferredComponent(sideChatPanel, "SideChatPanel");

const ASIDE_CLASS =
	"fixed right-4 bottom-4 z-40 flex w-[400px] max-w-[calc(100vw-2rem)] max-h-[min(560px,calc(100vh-2rem))] invisible pointer-events-none origin-bottom-right scale-95 flex-col overflow-hidden rounded-card border-[0.5px] border-strong bg-surface-3 opacity-0 shadow-[0_24px_60px_color-mix(in_srgb,black_18%,transparent),0_4px_16px_color-mix(in_srgb,black_8%,transparent)] transition-[opacity,transform,visibility] motion-reduce:transition-none duration-200 ease-out data-[open]:visible data-[open]:pointer-events-auto data-[open]:scale-100 data-[open]:opacity-100";

const POPOUT_BLOCKED_MESSAGE = "Couldn’t open a new window. Allow pop-ups for this site.";

/**
 * claude.ai/code's side chat for quick questions about this session. Each
 * question runs as an ephemeral fork, so nothing is added to the session
 * itself. It docks as the `side-chat` pane, a side panel tab, when a pane host
 * is present (the default, like upstream Code web), shows as a floating card, or pops out to
 * its own window; the Q/A thread lives
 * in the side chat store, so it survives every switch.
 */
export function SideChat({sessionId, messageCount}: {sessionId: string; messageCount: number})
{
	const {open, mode} = useSideChat(sessionId);
	const host = useOptionalPaneHost();
	const canDock = host !== null;
	const floating = mode === "floating" || (mode === "docked" && !canDock);
	const floatingOpen = open && floating;
	const popoutRoot = usePopoutWindow(sessionId, open && mode === "popout", canDock);
	useDockedSideChat(sessionId, messageCount, open && mode === "docked");
	useEffect(() => showUndoPlace(sessionId), [sessionId]);

	return (
		<>
			<ViewportPortal>
				<aside
					aria-label="Side chat"
					data-focus-region="side-chat"
					data-open={floatingOpen ? "" : undefined}
					aria-hidden={floatingOpen ? undefined : true}
					inert={!floatingOpen}
					className={ASIDE_CLASS}
				>
					{floating && (
						<SideChatPanel
							sessionId={sessionId}
							messageCount={messageCount}
							variant="floating"
							active={floatingOpen}
							canDock={canDock}
						/>
					)}
				</aside>
			</ViewportPortal>
			{popoutRoot !== null &&
				createPortal(
					<PortalDocumentContext.Provider value={popoutRoot.ownerDocument}>
						<SideChatPanel
							sessionId={sessionId}
							messageCount={messageCount}
							variant="popout"
							active
							canDock={false}
						/>
					</PortalDocumentContext.Provider>,
					popoutRoot,
				)}
		</>
	);
}

/**
 * Registers the `side-chat` pane kind while a pane host is present, and keeps
 * the pane open exactly while the side chat is open and docked: docking opens
 * it as a side panel tab (a tile of its own where there is no side panel),
 * undocking or closing the side chat closes it, and closing the pane from the
 * host (⌘\) closes the side chat. Hiding the side panel keeps its tab, so it
 * keeps the side chat; asking for one out of sight brings its tab up.
 */
function useDockedSideChat(sessionId: string, messageCount: number, docked: boolean): void
{
	const host = useOptionalPaneHost();
	const side = useContext(SidePanelContext);
	const {covered} = useSideChat(sessionId);
	const hasHost = host !== null;

	useEffect(() =>
	{
		if (!hasHost) return undefined;
		return registerPane(
			"side-chat",
			{
				title: "Side chat",
				header: "custom",
				publishesPages: true,
				render: (chrome) => (
					<SideChatPanel
						sessionId={sessionId}
						messageCount={messageCount}
						variant="docked"
						active
						canDock
						chrome={chrome}
					/>
				),
			},
		);
	}, [hasHost, sessionId, messageCount]);

	const kept = side?.keeps("side-chat") === true;
	const paneOpen = kept || host?.isOpen("side-chat") === true;
	const outOfSight = kept && side.panel?.active !== "side-chat";
	const loaded = side?.loaded === true;
	const wasPaneOpen = useRef(paneOpen);
	// A close this hook asked for (undock, pop out) is not the host closing the side chat, even when the side
	// chat docks again before the pane reports closed, as a blocked pop-out does.
	const closingPane = useRef(false);
	useEffect(() =>
	{
		if (host === null || !loaded) return;
		const paneClosed = wasPaneOpen.current && !paneOpen;
		const closedByHost = paneClosed && !closingPane.current;
		if (paneClosed) closingPane.current = false;
		wasPaneOpen.current = paneOpen;
		if (closedByHost && docked) closeSideChat(sessionId);
		else if (docked && !paneOpen) host.togglePane("side-chat");
		else if (!docked && paneOpen)
		{
			closingPane.current = true;
			host.closePane("side-chat");
		}
	}, [host, loaded, paneOpen, docked, sessionId]);

	const wasCovered = useRef(covered);
	useEffect(() =>
	{
		if (host === null || !loaded) return;
		const asked = wasCovered.current && !covered;
		wasCovered.current = covered;
		const nowCovered = docked && outOfSight;
		if (asked && nowCovered) host.openPane("side-chat");
		else if (covered !== nowCovered) setSideChatCovered(sessionId, nowCovered);
	}, [host, loaded, covered, docked, outOfSight, sessionId]);
}

/** Copies the page's stylesheets and theme onto a pop-out window's document. */
function adoptPageStyles(target: Document): void
{
	for (const node of document.head.querySelectorAll("style, link[rel='stylesheet']"))
	{
		const clone = node.cloneNode(true);
		if (node instanceof HTMLLinkElement && clone instanceof HTMLLinkElement) clone.href = node.href;
		target.head.append(clone);
	}
	for (const {name, value} of document.documentElement.attributes)
	{
		if (name === "class" || name === "style" || name.startsWith("data-"))
		{
			target.documentElement.setAttribute(name, value);
		}
	}
	target.body.className = "m-0 bg-surface-3 text-primary";
}

/**
 * Opens the side chat's pop-out window while `active` and returns the element
 * to portal into. The window closing on its own drops back to the docked pane
 * (the floating card without a pane host); a blocked pop-up does too, with a toast.
 */
function usePopoutWindow(sessionId: string, active: boolean, canDock: boolean): HTMLElement | null
{
	const toast = useToast();
	const [root, setRoot] = useState<HTMLElement | null>(null);

	useEffect(() =>
	{
		if (!active) return undefined;
		const fallbackMode = canDock ? "docked" : "floating";
		const popup = window.open("", `side-chat-${sessionId}`, "popup,width=420,height=640");
		if (popup === null)
		{
			setSideChatMode(sessionId, fallbackMode);
			toast(
				{
					kind: "error",
					message: POPOUT_BLOCKED_MESSAGE,
				},
			);
			return undefined;
		}
		popup.document.title = "Side chat";
		adoptPageStyles(popup.document);
		const container = popup.document.createElement("div");
		container.className = "flex h-dvh flex-col";
		popup.document.body.append(container);
		const onPageHide = () =>
		{
			setSideChatMode(sessionId, fallbackMode);
		};
		popup.addEventListener("pagehide", onPageHide);
		setRoot(container);
		return () =>
		{
			popup.removeEventListener("pagehide", onPageHide);
			setRoot(null);
			container.remove();
			popup.close();
		};
	}, [active, sessionId, toast, canDock]);

	return root;
}
