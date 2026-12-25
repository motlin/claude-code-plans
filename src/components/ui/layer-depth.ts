import {createContext, useContext} from "react";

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
