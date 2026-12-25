/** Upstream `fo`: each overlay layer starts this far above the one it opens in. */
const LAYER_BASE_STEP = 100;

/** Upstream `Uo`: where each overlay kind sits within its layer. */
const OVERLAY_BANDS =
{
	modal: 40,
	tooltip: 30,
	contextmenu: 30,
	popover: 20,
	menu: 20,
	combobox: 20,
	coachmark: 10,
} as const;

export type OverlayKind = keyof typeof OVERLAY_BANDS;

/** Upstream `hZ`: the drop scrim, palette drop zone and find bar escape the bands to paint above every overlay. */
export const ESCAPE_Z = 9000;

/** The z-index of an overlay opened inside `depth` other overlays. */
export function layerZ(kind: OverlayKind, depth = 0): number
{
	return (depth + 1) * LAYER_BASE_STEP + OVERLAY_BANDS[kind];
}

/** Top-level `layerZ` values as literal classes, because Tailwind cannot see computed names. */
export const LAYER_CLASS =
{
	modal: "z-[140]",
	tooltip: "z-[130]",
	contextmenu: "z-[130]",
	popover: "z-[120]",
	menu: "z-[120]",
	combobox: "z-[120]",
	coachmark: "z-[110]",
} as const satisfies Record<OverlayKind, string>;
