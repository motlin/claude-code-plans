import {createContext, useContext, useLayoutEffect, useState} from "react";

import {LAYER_CLASS, type OverlayKind} from "../../lib/overlay-layers";

/** How many dialogs enclose this subtree (upstream's `s6` layer base); every dialog popup provides one more. */
export const LayerDepthContext = createContext(0);

/** The z-index class of an overlay of `kind` opened from here, above every dialog it opens in. */
export function useLayerClass(kind: OverlayKind): string
{
	const depth = useContext(LayerDepthContext);
	const layer = LAYER_CLASS[kind][depth];
	if (layer === undefined) throw new Error(`No ${kind} layer class at depth ${depth}`);
	return layer;
}

/** The layer depth of every mounted dialog popup. */
const openDialogDepths: number[] = [];

/** Counts a dialog popup at `depth` as open for as long as the caller is mounted. */
export function useOpenDialogDepth(depth: number): void
{
	useLayoutEffect(() =>
	{
		openDialogDepths.push(depth);
		return () =>
		{
			openDialogDepths.splice(openDialogDepths.indexOf(depth), 1);
		};
	}, [depth]);
}

/**
 * The depth for an overlay that a shortcut opens from the app root over whatever is showing: the deepest dialog open
 * at that moment. Sharing its band is enough, since the later portal paints on top. It holds until the next open, so
 * the overlay keeps its layer while it closes.
 */
export function useDepthOverOpenDialogs(open: boolean): number
{
	const [opened, setOpened] = useState(
		{
			open: false,
			depth: 0,
		},
	);
	if (opened.open === open) return opened.depth;
	const depth = open ? Math.max(0, ...openDialogDepths) : opened.depth;
	setOpened(
		{
			open,
			depth,
		},
	);
	return depth;
}
