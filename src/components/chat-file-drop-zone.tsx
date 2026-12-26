import {useEffect, useRef, useState, type DragEvent, type ReactNode} from "react";
import {splitDroppedItems} from "../lib/drop-items";
import type {ChatFileDropHandler} from "./chat-file-drop-context";
import {useWideTitleRowOverChat} from "./panes/wide-title-row-context";

/**
 * Upstream shared-41 `dZ` plus the badge's own classes (`c4c113f6f` `_`), verbatim. The tile vars and data attributes
 * aren't defined locally yet, so it resolves to an 8px inset inside the chat card. The fade's
 * `var(--cds-dur-base)_var(--cds-ease-out)` is spelled out because local has neither var.
 */
const CHAT_DROP_OVERLAY_CLASS =
	"dframe-drop-overlay-badge inset-0 motion-safe:animate-[cds-fade-in_0.2s_cubic-bezier(0.165,0.84,0.44,1)] start-2 end-2 [[data-pane-overlay]_&]:end-[calc(8px-var(--epitaxy-overlay-titlebar-shift,0px))] -bottom-[var(--tiles-padding,0px)] my-2 rounded-[var(--df-radius-card,8px)] [[data-tile-overflow-anchor=left]_&]:mr-[max(0px,var(--tile-overflow-min,0px)_-_100cqw)] [[data-tile-overflow-anchor=right]_&]:ml-[max(0px,var(--tile-overflow-min,0px)_-_100cqw)]";

/** Upstream `uV`'s `overlayClassName` while the chat sits under the wide title row: the badge starts below the row. */
const CHAT_DROP_OVERLAY_BELOW_ROW_CLASS = `${CHAT_DROP_OVERLAY_CLASS} top-[var(--wide-title-row-h,0px)]`;

/** Upstream's cds FileDropZone file-hint badge: a blurred, accent-ringed cover with a "Drop files here" pill. */
export function ChatDropOverlayBadge()
{
	const overChat = useWideTitleRowOverChat();
	return (
		<div
			aria-hidden="true"
			className={overChat ? CHAT_DROP_OVERLAY_BELOW_ROW_CLASS : CHAT_DROP_OVERLAY_CLASS}
			style={
			{
				zIndex: 40,
			}}
		>
			<span className="dframe-drop-overlay-label">Drop files here</span>
		</div>
	);
}

/** Upstream's cds drop ring (`ca8b34310` `Wy`): what the zone shows for an in-app drag, in place of the badge. */
function ChatDropRing()
{
	return (
		<div
			aria-hidden="true"
			className="pointer-events-none absolute inset-0 rounded shadow-[inset_0_0_0_2px_var(--cds-fill-accent)] motion-safe:animate-[cds-drop-ring-in_0.15s_cubic-bezier(0.215,0.61,0.355,1)]"
		>
			<div className="absolute inset-0 rounded-[inherit] shadow-[inset_0_0_24px_0_color-mix(in_srgb,var(--cds-fill-accent)_20%,transparent)] motion-safe:animate-[cds-fade-in_0.2s_cubic-bezier(0.215,0.61,0.355,1)_0.08s_backwards]" />
		</div>
	);
}

/** Upstream's `appDrag`: drags that start inside the app, which the zone takes alongside OS files. */
export interface ChatAppDrag
{
	accepts: (e: DragEvent) => boolean;
	onDrop: () => void;
}

function hasFiles(e: DragEvent): boolean
{
	return Array.from(e.dataTransfer.types).includes("Files");
}

function droppedFiles(e: DragEvent): File[]
{
	const {items, files} = e.dataTransfer;
	// Like upstream's `zt`, dropped folders are left out.
	return items.length > 0 ? splitDroppedItems(items, files).files : Array.from(files);
}

/**
 * Port of upstream `ca8b34310` `Uy`: React handlers on the zone track the entered nodes, claim Files drags and
 * the app drags `appDrag` accepts with preventDefault + stopPropagation, and while a drag is over the zone a document drop, dragend or pointerdown resets it.
 * A disabled zone still claims and swallows the drop, so the browser never opens the file, but shows nothing.
 */
function useChatFileDragOver({
	disabled,
	onDrop,
	appDrag,
}: {
	disabled: boolean;
	onDrop: ChatFileDropHandler;
	appDrag: ChatAppDrag | undefined;
})
{
	const entered = useRef(new Set<Node>());
	const [over, setOver] = useState<Document | null>(null);
	const [overKind, setOverKind] = useState<"files" | "app">("files");

	useEffect(() =>
	{
		if (over === null) return undefined;
		const reset = () =>
		{
			entered.current.clear();
			setOver(null);
		};
		over.addEventListener("dragend", reset, true);
		over.addEventListener("drop", reset, true);
		over.addEventListener("pointerdown", reset, true);
		return () =>
		{
			over.removeEventListener("dragend", reset, true);
			over.removeEventListener("drop", reset, true);
			over.removeEventListener("pointerdown", reset, true);
		};
	}, [over]);

	const dragKind = (e: DragEvent) =>
	{
		if (hasFiles(e)) return "files";
		return appDrag?.accepts(e) === true ? "app" : null;
	};
	const claim = (e: DragEvent) =>
	{
		e.preventDefault();
		e.stopPropagation();
	};

	return {
		dragOver: over !== null && !disabled ? overKind : null,
		handlers:
		{
			onDragEnter: (e: DragEvent<HTMLDivElement>) =>
			{
				const kind = dragKind(e);
				if (kind === null) return;
				claim(e);
				if (e.target instanceof Node) entered.current.add(e.target);
				setOver(e.currentTarget.ownerDocument);
				setOverKind(kind);
			},
			onDragLeave: (e: DragEvent<HTMLDivElement>) =>
			{
				if (e.target instanceof Node) entered.current.delete(e.target);
				const zone = e.currentTarget;
				for (const node of entered.current) if (!zone.contains(node)) entered.current.delete(node);
				if (entered.current.size === 0) setOver(null);
			},
			onDragOver: (e: DragEvent<HTMLDivElement>) =>
			{
				if (dragKind(e) === null) return;
				claim(e);
				e.dataTransfer.dropEffect = disabled ? "none" : "copy";
			},
			onDrop: (e: DragEvent<HTMLDivElement>) =>
			{
				const kind = dragKind(e);
				if (kind === null) return;
				claim(e);
				entered.current.clear();
				setOver(null);
				if (disabled) return;
				if (kind === "app")
				{
					appDrag?.onDrop();
					return;
				}
				const files = droppedFiles(e);
				if (files.length > 0) onDrop(files);
			},
		},
	};
}

/** Upstream's cds FileDropZone around the chat column (cc43287c9): files dragged over the column show the badge, app drags the ring. */
export function ChatFileDropZone({
	onDrop,
	appDrag,
	disabled,
	className,
	children,
}: {
	onDrop: ChatFileDropHandler;
	appDrag?: ChatAppDrag;
	disabled: boolean;
	className: string;
	children: ReactNode;
})
{
	const {dragOver, handlers} = useChatFileDragOver(
		{
			disabled,
			onDrop,
			appDrag,
		},
	);
	return (
		<div className={`relative ${className}`} {...handlers}>
			{children}
			{dragOver === "files" && <ChatDropOverlayBadge />}
			{dragOver === "app" && <ChatDropRing />}
		</div>
	);
}
