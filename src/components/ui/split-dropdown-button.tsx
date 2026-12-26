import {ChevronDown, Loader2} from "lucide-react";
import
{
	type CSSProperties,
	Fragment,
	type MouseEvent,
	type ReactElement,
	type ReactNode,
	useRef,
	useState,
} from "react";

import {CDS_BUTTON_PAD} from "./cds-button";
import {CDS_BUTTON_DISABLED, CDS_BUTTON_DISABLED_FILL, CDS_GHOST_PAINT_DISABLED} from "./cds-button-disabled";
import {Menu, MenuContent, type MenuContentProps, MenuItem, MenuSeparator, MenuTrigger} from "./menu";
import {Shortcut} from "./shortcut";
import {Tooltip} from "./tooltip";

/*
 * Upstream's cds SplitDropdownButton (`n4`): a joined primary button and a caret DropdownButton whose menu
 * is anchored to the caret. Clicking the primary while the menu is open only closes the menu, as upstream's
 * click shield does.
 */

export type SplitItem =
	|
	  {
			label: ReactNode;
			/** A muted second line, as on upstream's "Always allow" row with its scope. */
			description?: ReactNode;
			icon?: ReactNode;
			/** A global shortcut hint drawn as keycaps, e.g. "cmd+enter". */
			shortcut?: string;
			onSelect: () => void;
			disabled?: boolean;
			separatorBefore?: boolean;
	  }
	| "separator";

export interface SplitDropdownButtonProps
{
	variant?: "primary" | "brand" | "secondary" | "ghost" | "danger";
	/** `control` is upstream's cds Button scale on the density tokens (h-control, text-body, the button pad). */
	size?: "default" | "sm" | "touch" | "control";
	label?: ReactNode;
	icon?: ReactNode;
	"aria-label"?: string;
	groupLabel?: string;
	menuLabel?: string;
	items: SplitItem[];
	onPrimaryClick: (event: MouseEvent<HTMLButtonElement>) => void;
	shortcut?: string;
	"aria-keyshortcuts"?: string;
	/** Sets the attribute only; the click still fires, so callers guard it (upstream's held Send). */
	"aria-disabled"?: boolean;
	busy?: boolean;
	disabled?: boolean;
	pressed?: boolean;
	side?: "top" | "bottom";
	align?: "start" | "end";
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	/** Where focus lands when the menu closes; the caret by default. */
	finalFocus?: MenuContentProps["finalFocus"];
	/** A trailing slot inside the primary segment that shares its fill and hover, e.g. a count. */
	status?: ReactNode;
	/**
	 * The primary's tooltip: `true` names it after its aria-label (or string label), a string sets the text.
	 * Upstream only tips the icon-only primary; the labeled one takes it locally for the approval scope note.
	 */
	tooltip?: boolean | string;
	tooltipSide?: "top" | "bottom";
	/** The caret's tooltip: `true` shows the menu label, a string sets the text. */
	menuTooltip?: boolean | string;
	className?: string;
}

/* A tooltip anchor stays a shrinkable flex item, so the joined segments keep their layout. */
const TOOLTIP_ANCHOR_CLASS = "flex min-w-0 shrink";

function tooltipText(tooltip: boolean | string | undefined, name: string | undefined): string | undefined
{
	if (typeof tooltip === "string") return tooltip;
	return tooltip === true ? name : undefined;
}

const ROOT_CLASS = "relative inline-flex w-fit shrink-0 items-stretch";
const ROOT_GROUP_CLASS = "group/split";
/* Each segment takes upstream's cds Button disabled look; the solid fills add its disabled paint. */
const BUTTON_CLASS = `cds-reset relative outline-none focus-visible:shadow-focus ${CDS_BUTTON_DISABLED}`;
/* Upstream `Yg`: under fizzy colour the paint stops animating its background, so disabling never fades it. */
const PAINT_TRANSITION =
	"transition-[background-color,box-shadow,color] stacks:transition-[box-shadow,color] duration-[60ms] ease-[cubic-bezier(.165,.84,.44,1)]";
const SEAM_BASE_CLASS = "w-px shrink-0 self-stretch";
/* The seam line fades while either neighbour segment is hovered or holds the open menu. */
const SEAM_FADE_CLASS =
	"[[data-cds-segment]:hover+&>[data-seam-line]]:opacity-0 [&:has(+[data-cds-segment]:hover)>[data-seam-line]]:opacity-0 [[data-cds-segment]:has([aria-expanded=true])+&>[data-seam-line]]:opacity-0 [&:has(+[data-cds-segment]_[aria-expanded=true])>[data-seam-line]]:opacity-0";
/* Upstream's `CY`: solid seams take the disabled look with their segments when both neighbours are disabled. */
const SOLID_SEAM_DISABLED_CLASS =
	"[[data-cds-segment]:has(:disabled:not([aria-busy]))+&:has(+[data-cds-segment]_:disabled:not([aria-busy]))]:opacity-disabled stacks:[[data-cds-segment]:has(:disabled:not([aria-busy]))+&:has(+[data-cds-segment]_:disabled:not([aria-busy]))]:opacity-100 stacks:[[data-cds-segment]:has(:disabled:not([aria-busy]))+&:has(+[data-cds-segment]_:disabled:not([aria-busy]))]:bg-fill-disabled";

/*
 * Upstream's cds secondary frame: an inset 1px `fill-secondary-ring` drawn on `::after` over the fill. Under fizzy
 * colour the group drops both the ring and its drop shadow (`sO`).
 */
const SECONDARY_RING_CLASS =
	"after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_var(--color-fill-secondary-ring)] stacks:shadow-none stacks:after:shadow-none";

type JoinedVariant = "primary" | "brand" | "secondary" | "danger";

/* Upstream's `ho` seam: a 1px strip in the segment fill with a half-height line. */
const JOINED_LOOKS: Record<
	JoinedVariant,
	{
		root: string;
		fill: string;
		seam: string;
		line: string;
	}
> =
{
	primary:
	{
		root: "",
		fill: `bg-fill-primary text-on-primary font-control hover:bg-fill-primary-hover aria-expanded:bg-fill-primary-hover ${CDS_BUTTON_DISABLED_FILL}`,
		seam: `relative ${SEAM_BASE_CLASS} bg-fill-primary ${SEAM_FADE_CLASS} ${SOLID_SEAM_DISABLED_CLASS}`,
		line: "absolute inset-x-0 inset-y-1/4 bg-on-primary opacity-25",
	},
	brand:
	{
		root: "",
		fill: `bg-fill-brand text-on-brand font-control hover:bg-fill-brand-hover aria-expanded:bg-fill-brand-hover ${CDS_BUTTON_DISABLED_FILL}`,
		seam: `relative ${SEAM_BASE_CLASS} bg-fill-brand ${SEAM_FADE_CLASS} ${SOLID_SEAM_DISABLED_CLASS}`,
		line: "absolute inset-x-0 inset-y-1/4 bg-on-brand opacity-25",
	},
	secondary:
	{
		root: `shadow-field-drop ${SECONDARY_RING_CLASS}`,
		fill: `bg-fill-secondary text-primary font-control-regular hover:bg-fill-secondary-hover aria-expanded:bg-fill-secondary-hover ${CDS_BUTTON_DISABLED_FILL}`,
		seam: `relative ${SEAM_BASE_CLASS} bg-fill-secondary ${SEAM_FADE_CLASS} ${SOLID_SEAM_DISABLED_CLASS}`,
		line: "absolute inset-x-0 inset-y-1/4 bg-border",
	},
	danger:
	{
		root: "",
		fill: `bg-fill-danger text-on-danger font-control hover:bg-fill-danger-hover aria-expanded:bg-fill-danger-hover ${CDS_BUTTON_DISABLED_FILL}`,
		seam: `relative ${SEAM_BASE_CLASS} bg-fill-danger ${SEAM_FADE_CLASS} ${SOLID_SEAM_DISABLED_CLASS}`,
		line: "absolute inset-x-0 inset-y-1/4 bg-on-danger opacity-25",
	},
};

/* With no label both joined halves are squares, as upstream's icon-only cds Buttons are. */
const JOINED_ICON_PRIMARY_CLASS = "size-[var(--split-h)] justify-center";
const JOINED_ICON_CARET_WIDTH_CLASS = "w-[var(--split-h)]";

/*
 * Upstream's ghost split: a transparent pair whose group ring lights on hover, while open or while pressed
 * (outside fizzy colour; under it the segments paint instead, GHOST_FIZZY_*).
 * Each segment paints through an inset content-box layer, and the icon-only caret tucks under the primary
 * with a pointer target that reaches past its end.
 */
const GHOST_ROOT_CLASS =
	"shadow-[inset_0_0_0_1px_var(--split-ring,transparent)] transition-[box-shadow] duration-[60ms] ease-[cubic-bezier(.165,.84,.44,1)] [&:not([data-disabled])]:hover:[--split-ring:var(--color-border)] data-[popup-open]:[--split-ring:var(--color-border)] [&:not([data-disabled])]:has-[[aria-pressed=true]]:[--split-ring:var(--color-border)]";
/* Upstream `cn`: under fizzy colour the ghost group drops its ring and each segment paint fills its segment. */
const GHOST_FIZZY_ROOT_CLASS = "stacks:shadow-none stacks:[&_[data-cds-part=paint]]:p-0";
/*
 * Upstream `eF`: under fizzy colour hovering the enabled group, or holding its menu open, paints both segments with
 * the button ghost hover, and the hovered segment lays fill-button-layer over it. Pressed segments keep their look.
 */
const GHOST_FIZZY_HOVER_CLASS =
	"stacks:group-[:not([data-disabled])]/split:group-hover/split:not-aria-pressed:[&_[data-cds-part=paint]]:bg-fill-button-ghost-hover stacks:group-data-[popup-open]/split:not-aria-pressed:[&_[data-cds-part=paint]]:bg-fill-button-ghost-hover stacks:hover:not-aria-pressed:[&_[data-cds-part=paint]]:layers-1-fill-button-layer";
const GHOST_LABELED_ROOT_CLASS =
	"[&>[data-cds-segment]:first-child_[data-cds-part=paint]]:pe-0 [&>[data-cds-segment]:last-child_[data-cds-part=paint]]:ps-0";
const GHOST_BUTTON_CLASS = "group/btn isolate inline-flex items-center";
const GHOST_PAINT_CLASS = `absolute inset-0 -z-[1] rounded-[inherit] p-[var(--split-inset)] bg-clip-content group-hover/btn:bg-fill-ghost-hover group-aria-expanded/btn:bg-fill-ghost-hover group-aria-pressed/btn:bg-accent-100/15 ${CDS_GHOST_PAINT_DISABLED} ${PAINT_TRANSITION}`;
const GHOST_ICON_PRIMARY_CLASS =
	"justify-center aria-pressed:text-accent-100 size-[var(--split-h)] group-data-[popup-open]/split:pointer-events-none";
const GHOST_ICON_CARET_CLASS =
	"justify-center h-[var(--split-h)] w-auto px-1 -ms-[var(--split-tuck)] pointer-events-none after:absolute after:inset-y-0 after:content-[''] after:pointer-events-auto after:start-[calc(var(--split-tuck)-1px)] after:-end-[calc(3px+var(--split-tuck))]";
const GHOST_LABELED_PRIMARY_CLASS = "aria-pressed:text-accent-100 h-[var(--split-h)] min-w-0 shrink";
const GHOST_LABELED_PRIMARY_PAD_CLASS = "ps-2 pe-[5px]";
const GHOST_LABELED_CARET_CLASS =
	"justify-center h-[var(--split-h)] w-auto ps-0 pe-1 after:absolute after:inset-y-0 after:start-0 after:-end-2 after:content-['']";
/*
 * Upstream's status slot: a trailing span that paints with the primary and follows its hover and disabled state
 * (`rM`; the solid fills add `NM`, SLOT_DISABLED_FILL).
 */
const STATUS_SLOT_CLASS =
	"flex shrink-0 items-center self-stretch pe-3 transition-colors duration-[60ms] ease-out peer-[:disabled:not([aria-busy])]/slot:opacity-disabled stacks:peer-[:disabled:not([aria-busy])]/slot:opacity-100 stacks:peer-[:disabled:not([aria-busy])]/slot:text-button-disabled";
const SLOT_DISABLED_FILL = "stacks:peer-[:disabled:not([aria-busy])]/slot:bg-fill-disabled";
const STATUS_SLOT_FILLS: Record<NonNullable<SplitDropdownButtonProps["variant"]>, string> =
{
	primary: `bg-fill-primary peer-hover/slot:bg-fill-primary-hover ${SLOT_DISABLED_FILL}`,
	brand: `bg-fill-brand peer-hover/slot:bg-fill-brand-hover ${SLOT_DISABLED_FILL}`,
	secondary: `bg-fill-secondary peer-hover/slot:bg-fill-secondary-hover ${SLOT_DISABLED_FILL}`,
	danger: `bg-fill-danger peer-hover/slot:bg-fill-danger-hover ${SLOT_DISABLED_FILL}`,
	ghost: "peer-hover/slot:bg-fill-ghost-hover",
};
/* With a status slot the primary keeps its start padding and hands the end padding to the slot. */
const STATUS_PRIMARY_CLASS = "peer/slot";

type SplitSize = NonNullable<SplitDropdownButtonProps["size"]>;

/*
 * Upstream's control scale: compact 24px, sm 20px, the coarse-pointer comfortable 28px, and `control`, which follows
 * the density tokens like upstream's cds Button (28px comfortable under fizzy panels, 24px compact). Its caret is the
 * icon-only Button's square (`caretW`); the fixed sizes' carets are already square at w-auto.
 */
const SIZES: Record<
	SplitSize,
	{
		h: string;
		height: string;
		text: string;
		padX: string;
		radius: string;
		icon: string;
		caretW: string;
	}
> =
{
	default:
	{
		h: "24px",
		height: "h-6",
		text: "text-body",
		padX: "px-2",
		radius: "rounded-r5",
		icon: "size-4",
		caretW: "w-auto",
	},
	sm:
	{
		h: "20px",
		height: "h-5",
		text: "text-[12px]/[17px]",
		padX: "px-1.5",
		radius: "rounded-r4",
		icon: "size-3",
		caretW: "w-auto",
	},
	touch:
	{
		h: "28px",
		height: "h-7",
		text: "text-body",
		padX: "px-2",
		radius: "rounded-r6",
		icon: "size-4",
		caretW: "w-auto",
	},
	control:
	{
		h: "var(--cds-h-control)",
		height: "h-control",
		text: "text-body",
		padX: CDS_BUTTON_PAD,
		radius: "rounded-[var(--upstream-radius)]",
		icon: "size-4",
		caretW: "w-[var(--split-h)]",
	},
};

function rootStyle(size: SplitSize, ghost: boolean): CSSProperties
{
	const height: CSSProperties =
	{
		"--split-h": SIZES[size].h,
	};
	if (!ghost) return height;
	return {
		...height,
		"--split-tuck": "calc((var(--split-h) - 20px) / 2)",
		"--split-inset": "min(calc(var(--split-tuck) / 2), 3px)",
	};
}

function GhostPaint()
{
	return <span aria-hidden="true" data-cds-part="paint" className={GHOST_PAINT_CLASS} />;
}

function joinClasses(...classes: (string | undefined | false)[]): string
{
	return classes.filter((value) => typeof value === "string" && value !== "").join(" ");
}

function MenuItems({items}: {items: SplitItem[]})
{
	return items.map((item, index) =>
	{
		const key = String(index);
		if (item === "separator") return <MenuSeparator key={key} />;
		return (
			<Fragment key={key}>
				{item.separatorBefore === true && <MenuSeparator />}
				<MenuItem
					onSelect={item.onSelect}
					{...(item.icon === undefined
						? {}
						:
							{
								icon: item.icon,
							})}
					{...(item.description === undefined
						? {}
						:
							{
								description: item.description,
							})}
					{...(item.shortcut === undefined
						? {}
						:
							{
								shortcut: item.shortcut,
							})}
					{...(item.disabled === undefined
						? {}
						:
							{
								disabled: item.disabled,
							})}
				>
					{item.label}
				</MenuItem>
			</Fragment>
		);
	});
}

export function SplitDropdownButton({
	variant = "secondary",
	size = "default",
	label,
	icon,
	"aria-label": ariaLabel,
	groupLabel,
	menuLabel = "More options",
	items,
	onPrimaryClick,
	shortcut,
	"aria-keyshortcuts": ariaKeyShortcuts,
	"aria-disabled": ariaDisabled,
	busy = false,
	disabled = false,
	pressed,
	side = "bottom",
	align = "end",
	open: controlledOpen,
	onOpenChange,
	finalFocus,
	status,
	tooltip,
	tooltipSide = "top",
	menuTooltip,
	className,
}: SplitDropdownButtonProps)
{
	const [internalOpen, setInternalOpen] = useState(false);
	const open = controlledOpen ?? internalOpen;
	/* The outside press closes the menu before the click lands, so remember it was open at pointerdown. */
	const openAtPointerDown = useRef(false);

	const setOpen = (next: boolean) =>
	{
		if (controlledOpen === undefined) setInternalOpen(next);
		onOpenChange?.(next);
	};

	const handlePrimaryClick = (event: MouseEvent<HTMLButtonElement>) =>
	{
		const wasOpen = open || openAtPointerDown.current;
		openAtPointerDown.current = false;
		if (wasOpen)
		{
			if (open) setOpen(false);
			return;
		}
		if (busy) return;
		onPrimaryClick(event);
	};

	const name = groupLabel ?? (typeof label === "string" ? label : (ariaLabel ?? menuLabel));
	const joined = variant === "ghost" ? undefined : JOINED_LOOKS[variant];
	const iconOnly = label === undefined;
	const hasStatus = status !== undefined;
	const scale = SIZES[size];
	const rootBase = joinClasses(ROOT_CLASS, scale.radius, ROOT_GROUP_CLASS);
	const rootClass = joined
		? joinClasses(rootBase, joined.root, className)
		: joinClasses(
				rootBase,
				!hasStatus && GHOST_ROOT_CLASS,
				!hasStatus && GHOST_FIZZY_ROOT_CLASS,
				!hasStatus && !iconOnly && GHOST_LABELED_ROOT_CLASS,
				className,
			);
	const ghostButtonClass = joinClasses(GHOST_BUTTON_CLASS, scale.radius);
	/* Upstream gives the ring (`wD`), flush inner paints (`df`), `cn` and `eF` only to the ghost split without a status slot. */
	const ghostFizzyHover = !hasStatus && GHOST_FIZZY_HOVER_CLASS;
	const primaryClass = joined
		? joinClasses(
				BUTTON_CLASS,
				"inline-flex items-center",
				iconOnly
					? JOINED_ICON_PRIMARY_CLASS
					: joinClasses(scale.height, hasStatus ? `${scale.padX.replace("px-", "ps-")} pe-1` : scale.padX),
				scale.text,
				scale.radius,
				"rounded-e-none min-w-0 shrink",
				joined.fill,
				PAINT_TRANSITION,
				hasStatus && STATUS_PRIMARY_CLASS,
			)
		: joinClasses(
				BUTTON_CLASS,
				ghostButtonClass,
				iconOnly
					? GHOST_ICON_PRIMARY_CLASS
					: joinClasses(
							GHOST_LABELED_PRIMARY_CLASS,
							scale.text,
							hasStatus ? "ps-2" : GHOST_LABELED_PRIMARY_PAD_CLASS,
						),
				hasStatus && "pe-1",
				hasStatus && `${STATUS_PRIMARY_CLASS} rounded-e-none`,
				ghostFizzyHover,
			);
	const statusClass = joinClasses(
		STATUS_SLOT_CLASS,
		STATUS_SLOT_FILLS[variant],
		!joined && scale.radius.replace("rounded-", "rounded-e-"),
	);
	const caretClass = joined
		? joinClasses(
				BUTTON_CLASS,
				"inline-flex items-center justify-center",
				scale.height,
				iconOnly ? JOINED_ICON_CARET_WIDTH_CLASS : scale.caretW,
				"px-1",
				scale.radius,
				"rounded-s-none",
				joined.fill,
				PAINT_TRANSITION,
			)
		: joinClasses(
				BUTTON_CLASS,
				ghostButtonClass,
				iconOnly ? GHOST_ICON_CARET_CLASS : GHOST_LABELED_CARET_CLASS,
				ghostFizzyHover,
			);
	/* Upstream mutes the caret icon only on the enabled secondary/ghost looks. */
	const caretIconClass = joinClasses(
		scale.icon,
		(variant === "secondary" || variant === "ghost") && !disabled && "text-ink-muted",
	);
	const primaryTooltip = tooltipText(tooltip, ariaLabel ?? (typeof label === "string" ? label : undefined));
	const caretTooltip = tooltipText(menuTooltip, menuLabel);
	const labelSpan =
		label === undefined ? null : (
			<span className={`min-w-0 truncate [unicode-bidi:plaintext]${busy ? " opacity-0" : ""}`}>{label}</span>
		);

	return (
		<div
			data-cds="SplitDropdownButton"
			role="group"
			aria-label={name}
			className={rootClass}
			style={rootStyle(size, !joined)}
			{...(open
				?
					{
						"data-popup-open": "",
					}
				: {})}
			{...(disabled
				?
					{
						"data-disabled": "",
					}
				: {})}
		>
			<div data-cds-segment="" className="contents">
				<div className="contents">
					{withTooltip(
						primaryTooltip,
						tooltipSide,
						false,
						<button
							type="button"
							data-cds="Button"
							className={primaryClass}
							disabled={disabled}
							onPointerDown={() =>
							{
								openAtPointerDown.current = open;
							}}
							onClick={handlePrimaryClick}
							{...(label === undefined && ariaLabel !== undefined
								?
									{
										"aria-label": ariaLabel,
									}
								: {})}
							{...(ariaKeyShortcuts === undefined
								? {}
								:
									{
										"aria-keyshortcuts": ariaKeyShortcuts,
									})}
							{...(busy
								?
									{
										"aria-busy": "true",
										"aria-disabled": "true",
									}
								: {})}
							{...(!busy && ariaDisabled !== undefined
								?
									{
										"aria-disabled": ariaDisabled,
									}
								: {})}
							{...(pressed === undefined
								? {}
								:
									{
										"aria-pressed": pressed,
									})}
						>
							{!joined && <GhostPaint />}
							{icon !== undefined && <span className={busy ? "opacity-0" : undefined}>{icon}</span>}
							{labelSpan}
							{shortcut !== undefined && label !== undefined && (
								<span aria-hidden="true" className="ms-1 inline-flex pointer-coarse:hidden">
									<Shortcut keys={shortcut} />
								</span>
							)}
							{busy && (
								<span aria-hidden="true" className="absolute inset-0 grid place-items-center">
									<Loader2 className="size-3 animate-spin" />
								</span>
							)}
						</button>,
					)}
					{hasStatus && <span className={statusClass}>{status}</span>}
				</div>
			</div>
			<span aria-hidden="true" className={joined ? joined.seam : SEAM_BASE_CLASS}>
				{joined && <span data-seam-line="" className={joined.line} />}
			</span>
			<div data-cds-segment="" className="contents">
				<Menu open={open} onOpenChange={setOpen}>
					{withTooltip(
						caretTooltip,
						tooltipSide,
						true,
						<MenuTrigger
							type="button"
							data-cds="Button"
							data-cds-icon-only=""
							aria-label={menuLabel}
							disabled={disabled}
							className={caretClass}
						>
							{!joined && <GhostPaint />}
							<ChevronDown aria-hidden="true" className={caretIconClass} />
						</MenuTrigger>,
					)}
					<MenuContent
						side={side}
						align={align}
						sideOffset={6}
						{...(finalFocus === undefined
							? {}
							:
								{
									finalFocus,
								})}
					>
						<MenuItems items={items} />
					</MenuContent>
				</Menu>
			</div>
		</div>
	);
}

function withTooltip(
	content: string | undefined,
	side: "top" | "bottom",
	suppressAfterPopup: boolean,
	button: ReactElement<
	{
		"aria-describedby"?: string;
	}>,
): ReactElement
{
	if (content === undefined) return button;
	return (
		<Tooltip content={content} side={side} suppressAfterPopup={suppressAfterPopup} className={TOOLTIP_ANCHOR_CLASS}>
			{button}
		</Tooltip>
	);
}
