import
{
	CDS_BUTTON_DISABLED,
	CDS_BUTTON_DISABLED_FILL,
	CDS_BUTTON_DISABLED_OPEN_FILL,
	CDS_ICON_ONLY_DISABLED,
} from "./cds-button-disabled";

/* Upstream's cds Button base (`kl`): a self-painting local copy with the shared disabled look. */
const CDS_BUTTON_BASE = `relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--upstream-radius)] whitespace-nowrap select-none hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus ${CDS_BUTTON_DISABLED}`;

/**
 * A cds ghost Button's hover: the 5% ghost hover, or under fizzy colour (upstream `CL`) the stronger button ghost
 * hover. For hand-copied ghost buttons that paint themselves.
 */
export const CDS_GHOST_HOVER = "hover:bg-fill-ghost-hover stacks:hover:bg-fill-button-ghost-hover";

/*
 * The primary paints like upstream `d9`: fill-primary at rest, fill-primary-hover on hover and while its menu is open,
 * in upstream `kl`'s on-primary ink.
 * Each variant keeps its pre-fizzy hover and adds upstream's fizzy-colour paints (`sT` hover/open, `Ct` press), moved
 * from the paint span's `group-…/btn:` onto the self-painted button.
 *
 * Selectors are spelled literally (never interpolated) so Tailwind's source scanner sees every class:
 * - `[:root:not([data-cds-fizzy-lake~=color])_&]` is upstream's `stacks:shadow-none`: the secondary's drop shadow and
 *   inset ring only paint outside fizzy colour.
 * - `[&[aria-haspopup][aria-expanded=true]]` is upstream's open-menu state, on the button itself.
 * - `[&:disabled:not([aria-busy])]` is upstream's non-busy disabled state.
 *
 * A pressed (`aria-pressed`) secondary or ghost takes upstream's accent paint in every colour mode and, on hover under
 * fizzy colour only, one accent-layer gradient; the disabled fills still win. Like upstream, its open-menu paints (`d9`'s and `sT`'s) beat the
 * pressed accent, and a pressed button drops the fizzy press-down paints (`Ct` is only added when not pressed).
 */
const CDS_BUTTON_VARIANTS =
{
	secondary: `bg-fill-secondary font-control-regular [:root:not([data-cds-fizzy-lake~=color])_&]:shadow-field-drop after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] [:root:not([data-cds-fizzy-lake~=color])_&]:after:shadow-[inset_0_0_0_1px_var(--color-fill-secondary-ring)] text-primary aria-pressed:text-upstream-accent hover:bg-fill-secondary-hover [&[aria-haspopup][aria-expanded=true]]:bg-fill-secondary-hover stacks:hover:bg-fill-secondary stacks:[&[aria-haspopup][aria-expanded=true]]:bg-fill-secondary stacks:hover:layers-1-fill-button-layer stacks:[&[aria-haspopup][aria-expanded=true]]:layers-2-fill-button-layer stacks:hover:[&[aria-haspopup][aria-expanded=true]]:layers-3-fill-button-layer stacks:active:not-aria-pressed:layers-2-fill-button-layer aria-pressed:bg-upstream-accent-pressed hover:aria-pressed:bg-upstream-accent-pressed stacks:hover:aria-pressed:layers-1-upstream-accent-layer ${CDS_BUTTON_DISABLED_FILL} ${CDS_BUTTON_DISABLED_OPEN_FILL}`,
	ghost: `font-control-regular text-primary aria-pressed:text-upstream-accent ${CDS_GHOST_HOVER} [&[aria-haspopup][aria-expanded=true]]:bg-fill-ghost-hover stacks:[&[aria-haspopup][aria-expanded=true]]:bg-fill-button-ghost-hover stacks:hover:[&[aria-haspopup][aria-expanded=true]]:layers-1-fill-button-layer stacks:active:not-aria-pressed:bg-fill-button-ghost-hover stacks:active:not-aria-pressed:layers-1-fill-button-layer aria-pressed:bg-upstream-accent-pressed hover:aria-pressed:bg-upstream-accent-pressed stacks:hover:aria-pressed:layers-1-upstream-accent-layer stacks:[&:disabled:not([aria-busy])]:bg-transparent stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-transparent`,
	/** The local destructive confirm: the danger menu fill on the primary's geometry and weight. */
	danger: `bg-[var(--menu-danger-fill)] font-control text-[var(--menu-on-danger)] [--shortcut-cap-ink:currentColor] hover:opacity-90 ${CDS_BUTTON_DISABLED_FILL}`,
	primary: `bg-fill-primary font-control text-on-primary [--shortcut-cap-ink:currentColor] hover:bg-fill-primary-hover [&[aria-haspopup][aria-expanded=true]]:bg-fill-primary-hover stacks:active:bg-fill-primary-hover stacks:active:layers-1-fill-primary-layer stacks:[&[aria-haspopup][aria-expanded=true]]:bg-none ${CDS_BUTTON_DISABLED_FILL} ${CDS_BUTTON_DISABLED_OPEN_FILL}`,
	/** Pressing a brand button adds no paint. An icon-only one swaps in its own rest fill. */
	brand: `bg-fill-brand data-cds-icon-only:[--upstream-fill-brand:var(--upstream-fill-brand-icon-only)] font-control text-on-brand [--shortcut-cap-ink:currentColor] hover:bg-fill-brand-hover [&[aria-haspopup][aria-expanded=true]]:bg-fill-brand-hover ${CDS_BUTTON_DISABLED_FILL} ${CDS_BUTTON_DISABLED_OPEN_FILL}`,
} as const;

/** Upstream's cds Button inline pad: pad-md, capped by --cds-button-pad-max (9px under fizzy panels). */
export const CDS_BUTTON_PAD = "px-[min(var(--cds-pad-md),var(--cds-button-pad-max,var(--cds-pad-md)))]";

/** The 20px cds Button size (upstream xxs, or compact sm), for hand-copied buttons that paint themselves. */
export const CDS_BUTTON_SM_SIZE = "h-5 px-1.5 text-[12px]/[17px] [--upstream-radius:0.3125rem]";

/**
 * Upstream's cds Button at the density control height and body text, its 20px button (padding 0 6px, 12/17, radius
 * 5): `size="xxs"` (`data-step="1"`, 5px at every density) or `size="sm"` as compact density draws it
 * (--cds-radius--sm 5px), or its `size="xs"` button, which spells the default classes and takes its height, radius,
 * body and pad from the `[data-size="xs"]` scale in globals.css (pair it with `data-size="xs"`). `size="lg"` is its 40px button
 * (padding 9px 16px, 15/22, radius 10, 20px icon); the pad is spelled out because
 * `[data-size="lg"]` sets pad-md to 12px.
 */
const CDS_BUTTON_SIZES =
{
	default: `h-control ${CDS_BUTTON_PAD} text-body`,
	sm: CDS_BUTTON_SM_SIZE,
	xs: `h-control ${CDS_BUTTON_PAD} text-body`,
	xxs: CDS_BUTTON_SM_SIZE,
	lg: "min-h-10 px-4 py-[9px] text-[15px]/[22px] [--upstream-radius:0.625rem] [&_svg]:size-5",
} as const;

export type CdsButtonVariant = keyof typeof CDS_BUTTON_VARIANTS;
export type CdsButtonSize = keyof typeof CDS_BUTTON_SIZES;

/** Classes for upstream's ghost, filled secondary, black primary or orange brand cds Button (or the red danger confirm), at the control height (or sm/xs). */
export function cdsButtonClass(variant: CdsButtonVariant, size: CdsButtonSize = "default"): string
{
	return `${CDS_BUTTON_BASE} ${CDS_BUTTON_SIZES[size]} ${CDS_BUTTON_VARIANTS[variant]}`;
}

/*
 * Upstream's cds Button component (`tw`), painting through its paint span instead of on the button itself.
 * Its component is `CdsButton` in button.tsx; `cdsButtonClass` stays for triggers that are not that component (Base UI
 * `render` props, hand copies).
 */

/** Upstream `kl` root: the `group/btn` the paint span's `group-…/btn:` selectors read, with no fill of its own. */
const CDS_BUTTON_ROOT = `cds-reset group/btn relative isolate inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--upstream-radius)] whitespace-nowrap select-none aria-disabled:cursor-default outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus ${CDS_BUTTON_DISABLED}`;

/** Upstream `kl` variant ink; the secondary also draws its inset 1px ring outside fizzy colour. */
const CDS_BUTTON_INK =
{
	secondary:
		"font-control-regular text-primary aria-pressed:text-upstream-accent after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] [:root:not([data-cds-fizzy-lake~=color])_&]:after:shadow-[inset_0_0_0_1px_var(--color-fill-secondary-ring)]",
	ghost: "font-control-regular text-primary aria-pressed:text-upstream-accent",
	danger: "font-control text-[var(--menu-on-danger)] [--shortcut-cap-ink:currentColor] hover:opacity-90",
	primary: "font-control text-on-primary [--shortcut-cap-ink:currentColor]",
	brand: "font-control text-on-brand [--shortcut-cap-ink:currentColor]",
} as const satisfies Record<CdsButtonVariant, string>;

/** Upstream `iconOnly`: a square at the control height with no inline pad. */
const CDS_BUTTON_ICON_ONLY = `aspect-square !px-0 ${CDS_ICON_ONLY_DISABLED}`;

/** Upstream `Yg`: the paint span's box, its 60ms paint transition (no background fade under fizzy colour) and focus inset. */
const CDS_PAINT_BASE =
	"absolute inset-0 rounded-[inherit] transition-[background-color,box-shadow,color] stacks:transition-[box-shadow,color] duration-[60ms] ease-[cubic-bezier(.165,.84,.44,1)] group-focus-visible/btn:shadow-[inset_0_0_0_1px_var(--cds-page-bg)]";

/** Upstream `wL`: a pressed button's accent paint. */
const CDS_PAINT_PRESSED =
	"group-aria-pressed/btn:bg-upstream-accent-pressed group-hover/btn:group-aria-pressed/btn:bg-upstream-accent-pressed";

/**
 * Upstream `wy`: a pressed `pressedVariant="selected"` ghost's grey paint, under fizzy colour only. Outside it upstream
 * keeps the accent paint, which these outrank.
 */
const CDS_PAINT_SELECTED =
	"stacks:group-aria-pressed/btn:bg-fill-button-ghost-hover stacks:group-hover/btn:group-aria-pressed/btn:bg-fill-button-ghost-hover stacks:group-[[aria-haspopup][aria-expanded=true]]/btn:group-aria-pressed/btn:bg-fill-button-ghost-hover stacks:group-hover/btn:group-aria-pressed/btn:layers-1-fill-button-layer";

/** Upstream `Y7`: that button's ink. */
const CDS_INK_SELECTED = "stacks:aria-pressed:text-primary";

/**
 * Per variant: upstream `d9` (rest, hover and open fills), `VZ` (the secondary's drop shadow), `sT` (fizzy hover,
 * open and disabled paints), `BN` (the fizzy pressed hover layer) and `pH` (no secondary shadow under fizzy colour),
 * in upstream's order around the pressed paint.
 */
const CDS_PAINT_VARIANTS =
{
	secondary:
	{
		d9: "bg-fill-secondary group-hover/btn:bg-fill-secondary-hover group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-secondary-hover",
		after: "shadow-field-drop stacks:group-hover/btn:bg-fill-secondary stacks:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-secondary stacks:group-hover/btn:layers-1-fill-button-layer stacks:group-[[aria-haspopup][aria-expanded=true]]/btn:layers-2-fill-button-layer stacks:group-hover/btn:group-[[aria-haspopup][aria-expanded=true]]/btn:layers-3-fill-button-layer stacks:group-[:disabled:not([aria-busy])]/btn:bg-fill-disabled stacks:group-[:disabled:not([aria-busy])]/btn:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-disabled stacks:group-[:disabled:not([aria-busy])]/btn:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-none",
		pressDown:
			"stacks:group-active/btn:layers-2-fill-button-layer stacks:group-has-[:active]/btn:layers-2-fill-button-layer",
		tail: "stacks:group-hover/btn:group-aria-pressed/btn:layers-1-upstream-accent-layer stacks:shadow-none stacks:group-aria-pressed/btn:shadow-none",
	},
	ghost:
	{
		d9: "bg-transparent group-hover/btn:bg-fill-ghost-hover group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-ghost-hover",
		after: "stacks:group-hover/btn:bg-fill-button-ghost-hover stacks:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-button-ghost-hover stacks:group-hover/btn:group-[[aria-haspopup][aria-expanded=true]]/btn:layers-1-fill-button-layer stacks:group-[:disabled:not([aria-busy])]/btn:bg-transparent stacks:group-[:disabled:not([aria-busy])]/btn:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-transparent",
		pressDown:
			"stacks:group-active/btn:bg-fill-button-ghost-hover stacks:group-has-[:active]/btn:bg-fill-button-ghost-hover stacks:group-active/btn:layers-1-fill-button-layer stacks:group-has-[:active]/btn:layers-1-fill-button-layer",
		tail: "stacks:group-hover/btn:group-aria-pressed/btn:layers-1-upstream-accent-layer",
	},
	/** The local destructive confirm keeps the danger menu fill. */
	danger:
	{
		d9: "bg-[var(--menu-danger-fill)]",
		after: "stacks:group-[:disabled:not([aria-busy])]/btn:bg-fill-disabled",
		pressDown: "",
		tail: "",
	},
	primary:
	{
		d9: "bg-fill-primary group-hover/btn:bg-fill-primary-hover group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-primary-hover",
		after: "stacks:group-[:disabled:not([aria-busy])]/btn:bg-fill-disabled",
		pressDown:
			"stacks:group-active/btn:bg-fill-primary-hover stacks:group-has-[:active]/btn:bg-fill-primary-hover stacks:group-active/btn:layers-1-fill-primary-layer stacks:group-has-[:active]/btn:layers-1-fill-primary-layer stacks:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-none",
		tail: "",
	},
	/** Pressing adds nothing; an icon-only button swaps the rest fill's variable, so the hover fill still wins. */
	brand:
	{
		d9: "bg-fill-brand group-data-cds-icon-only/btn:[--upstream-fill-brand:var(--upstream-fill-brand-icon-only)] group-hover/btn:bg-fill-brand-hover group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-brand-hover",
		after: "stacks:group-[:disabled:not([aria-busy])]/btn:bg-fill-disabled",
		pressDown: "",
		tail: "",
	},
} as const satisfies Record<
	CdsButtonVariant,
	{
		d9: string;
		after: string;
		pressDown: string;
		tail: string;
	}
>;

/**
 * The paint span's classes; a pressed button drops upstream's `Ct` press-down paints so it keeps its accent, or its
 * grey when `selected`.
 */
export function cdsButtonPaintClass(variant: CdsButtonVariant, pressed: boolean, selected = false): string
{
	const paint = CDS_PAINT_VARIANTS[variant];
	return [
		CDS_PAINT_BASE,
		paint.d9,
		CDS_PAINT_PRESSED,
		paint.after,
		pressed ? "" : paint.pressDown,
		selected ? CDS_PAINT_SELECTED : paint.tail,
	]
		.filter((part) => part !== "")
		.join(" ");
}

/** Upstream `VX`: the aria-hidden paint layer; a solid fill sits half a pixel in, except under fizzy colour (`CI`). */
export function cdsButtonPaintLayerClass(variant: CdsButtonVariant): string
{
	return variant === "primary" || variant === "danger" || variant === "brand"
		? "absolute -z-[1] rounded-[inherit] inset-[0.5px] stacks:inset-0"
		: "absolute -z-[1] rounded-[inherit] inset-0";
}

/** Upstream's shortcut caps: `ms-1` after the label, centring the last cap in the button's end padding. */
export const CDS_BUTTON_SHORTCUT_CLASS =
	"pointer-coarse:hidden ms-1 me-[calc((var(--cds-h-control)-1em-6px)/2-min(var(--cds-pad-md),var(--cds-button-pad-max,var(--cds-pad-md))))]";

/** The caller inks that take the place of a variant's `text-primary`. */
const OWN_INKS: ReadonlySet<string> = new Set([
	"text-secondary",
	"text-plain-secondary",
	"text-muted",
	"text-muted-as-secondary",
	"text-inherit",
]);

/**
 * The `CdsButton` root: upstream `kl` at a size, in the variant's ink, square when icon-only, then the caller's classes.
 * A caller's own ink (`OWN_INKS`) replaces the variant's `text-primary`, as upstream's tailwind-merged className does.
 */
export function cdsButtonRootClass(
	variant: CdsButtonVariant,
	size: CdsButtonSize,
	iconOnly: boolean,
	className: string | undefined,
	selected = false,
): string
{
	const ink = CDS_BUTTON_INK[variant];
	const ownInk = className?.split(" ").some((name) => OWN_INKS.has(name)) === true;
	return [
		CDS_BUTTON_ROOT,
		CDS_BUTTON_SIZES[size],
		ownInk ? ink.replace("text-primary ", "") : ink,
		selected ? CDS_INK_SELECTED : "",
		iconOnly ? CDS_BUTTON_ICON_ONLY : "",
		className ?? "",
	]
		.filter((part) => part !== "")
		.join(" ");
}
