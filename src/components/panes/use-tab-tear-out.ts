import {type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";
import {flushSync} from "react-dom";

import type {PaneKind, StackNode} from "../../lib/pane-layout";
import {resolveTileDrop, type TileDropTarget} from "../../lib/tile-drop";
import {findStripDrop, isHeldAtCollapse, markStripDrop, type StripDrop} from "./strip-drop";
import {measureRects, type Point} from "./use-tile-drag";

interface TearOutHost
{
	root: StackNode;
	/** Collapses the expanded pane; null when none is expanded. */
	collapse: (() => void) | null;
	/** The layout `tab` leaves behind, and the name its old tile has there. */
	without: (tab: PaneKind) =>
	{
		root: StackNode;
		renamed: PaneKind | null;
	};
	/** The strip `tab` is in now, by its front. */
	stripOf: (tab: PaneKind) => string;
	/** Gives `tab` a tile of its own at `target`. */
	place: (tab: PaneKind, target: TileDropTarget) => void;
	join: (tab: PaneKind, drop: StripDrop) => void;
}

export interface TornTab
{
	pane: PaneKind;
	label: string;
	/** Where the press on the tab began, in client space. */
	start: Point;
}

export interface TabTearOut
{
	/** Where the torn tab would go, as the layout on screen names its tiles. */
	target: TileDropTarget | null;
	/** The torn tab follows the pointer to `point`, showing where a release would put it. */
	move: (tab: TornTab, point: Point) => void;
	/** Ends the tear-out; `commit` puts the tab where it was shown to go. */
	end: (commit: boolean) => void;
}

interface Torn
{
	tab: TornTab;
	ghost: HTMLElement;
	target: TileDropTarget | null;
	drop: StripDrop | null;
	/** Where the tab was when it collapsed the expanded pane, until it is well past there. */
	collapsedAt: Point | null;
}

/** The label that follows the pointer while its tab is off the strip (upstream's `hold`). */
function createGhost(doc: Document, label: string): HTMLElement
{
	const ghost = doc.createElement("div");
	ghost.dataset["tabGhost"] = "";
	ghost.setAttribute("aria-hidden", "true");
	ghost.className =
		"pointer-events-none fixed top-0 left-0 z-50 max-w-40 truncate rounded-[var(--upstream-radius)] bg-surface-1 px-2 py-1 text-body text-primary shadow-sm";
	ghost.textContent = label;
	doc.body.append(ghost);
	return ghost;
}

/**
 * Upstream's tab tear-out (c3afa59a6): a tab dragged off its strip joins another strip when released over it, and gets a
 * tile of its own when released beside a tile. The tab stays in its strip until the release. An expanded pane collapses
 * first, so there are tiles to go beside.
 */
export function useTabTearOut(
	rootRef: RefObject<HTMLDivElement | null>,
	stackElements: ReadonlyMap<string, HTMLElement>,
	host: TearOutHost,
): TabTearOut
{
	const [target, setTarget] = useState<TileDropTarget | null>(null);
	const latest = useRef(host);
	useLayoutEffect(() =>
	{
		latest.current = host;
	});
	const tornRef = useRef<Torn | null>(null);

	const end = useCallback(
		(commit: boolean) =>
		{
			const torn = tornRef.current;
			if (torn === null) return;
			tornRef.current = null;
			torn.ghost.remove();
			setTarget(null);
			if (rootRef.current !== null) markStripDrop(rootRef.current, null);
			if (!commit) return;
			if (torn.drop !== null) latest.current.join(torn.tab.pane, torn.drop);
			else if (torn.target !== null) latest.current.place(torn.tab.pane, torn.target);
		},
		[rootRef],
	);
	useEffect(
		() => () =>
		{
			tornRef.current?.ghost.remove();
			tornRef.current = null;
		},
		[],
	);

	const move = useCallback(
		(tab: TornTab, point: Point) =>
		{
			const root = rootRef.current;
			if (root === null) return;
			tornRef.current ??=
			{
				tab,
				ghost: createGhost(root.ownerDocument, tab.label),
				target: null,
				drop: null,
				collapsedAt: null,
			};
			const torn = tornRef.current;
			torn.ghost.style.transform = `translate(${point.x + 12}px, ${point.y + 12}px)`;
			const over = findStripDrop(root, point, torn.drop?.at ?? null, null);
			const {collapse, stripOf} = latest.current;
			if (collapse !== null && over?.at !== stripOf(tab.pane))
			{
				torn.collapsedAt = point;
				flushSync(collapse);
			}
			if (isHeldAtCollapse(torn.collapsedAt, point)) return;
			torn.collapsedAt = null;
			torn.drop = over !== null && over.at !== stripOf(tab.pane) ? over : null;
			markStripDrop(root, torn.drop);
			torn.target = null;
			let shown: TileDropTarget | null = null;
			if (over === null)
			{
				const container = root.getBoundingClientRect();
				const rects = measureRects(root, stackElements, latest.current.root, null);
				const {root: rest, renamed} = latest.current.without(tab.pane);
				const own = rects.get(tab.pane);
				if (own !== undefined && renamed !== null)
				{
					rects.delete(tab.pane);
					rects.set(renamed, own);
				}
				const inContainer = ({x, y}: Point) => (
				{
					x: x - container.left,
					y: y - container.top,
				});
				const resolution = resolveTileDrop(rest, tab.pane, rects, inContainer(point), inContainer(tab.start));
				torn.target = resolution.kind === "drop" ? resolution.target : null;
				shown =
					torn.target?.kind === "wrap" && torn.target.tileId === renamed
						?
							{
								...torn.target,
								tileId: tab.pane,
							}
						: torn.target;
			}
			setTarget((previous) => (JSON.stringify(previous) === JSON.stringify(shown) ? previous : shown));
		},
		[rootRef, stackElements],
	);

	return {
		target,
		move,
		end,
	};
}
