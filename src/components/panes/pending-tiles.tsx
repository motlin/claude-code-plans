import {Fragment, type ReactNode} from "react";

import {type Direction, type LayoutNode, leftEdgeTiles, type PaneLayoutState, tileFloor} from "../../lib/pane-layout";
import {LoadingStatus} from "../session-skeleton";

/**
 * Upstream's `Zc` (shared-20): the loading frame's tiles, laid out like the loaded session's by the saved flexes and
 * row floors, with the skeleton in the chat's tile and every pane an empty seat. An expanded pane is the only tile.
 * On a phone `layout` and `screens` come from `phoneScreens`: a column of full-height screens showing the first one.
 */
export function PendingTiles({layout, screens, chat}: {layout: PaneLayoutState; screens: number; chat: ReactNode})
{
	if (layout.expanded !== null)
	{
		return (
			<div className="flex h-full">
				<LoadingStatus />
				<PendingNode
					node={
					{
						kind: "tile",
						tileId: layout.expanded,
						flex: 1,
					}}
					parentDirection="row"
					chat={null}
				/>
			</div>
		);
	}
	// Upstream's overflow shell: a chat narrower than 320px keeps that width and slides under its neighbour.
	const anchorClass = leftEdgeTiles(layout.root).has("chat") ? "left-0" : "right-0";
	return (
		<div className={`h-full overflow-clip${screens > 1 ? " [&_[data-tile-divider]]:invisible" : ""}`}>
			<div
				className="flex"
				style={
				{
					height: `${screens * 100}%`,
				}}
			>
				<PendingNode
					node={
					{
						...layout.root,
						flex: 1,
					}}
					parentDirection="row"
					chat={<div className={`absolute inset-y-0 w-full min-w-[320px] ${anchorClass}`}>{chat}</div>}
				/>
			</div>
		</div>
	);
}

function PendingNode({node, parentDirection, chat}: {node: LayoutNode; parentDirection: Direction; chat: ReactNode})
{
	const isTile = node.kind === "tile";
	const style =
	{
		flex: `${node.flex} 1 0px`,
		minWidth: `${isTile || parentDirection === "row" ? tileFloor(node, "row") : 0}px`,
	};
	if (isTile)
	{
		const isChat = node.tileId === "chat";
		return (
			<div
				data-pending-tile={node.tileId}
				className={`relative min-h-0 ${isChat ? "z-0" : "z-[1] bg-surface-1"}`}
				style={style}
			>
				{isChat && chat}
			</div>
		);
	}
	const isRow = node.direction === "row";
	return (
		<div className={`flex min-h-0 ${isRow ? "flex-row" : "flex-col"}`} style={style}>
			{node.children.map((child, index) => (
				<Fragment key={index}>
					{index > 0 && (
						<div
							aria-hidden="true"
							data-tile-divider=""
							className={`shrink-0 ${isRow ? "w-px bg-seam" : "h-px bg-border-line"}`}
						/>
					)}
					<PendingNode node={child} parentDirection={node.direction} chat={chat} />
				</Fragment>
			))}
		</div>
	);
}
