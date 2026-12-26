import {Popover} from "@base-ui/react/popover";
import {type ReactNode, useId, useRef} from "react";
import {useLayerClass} from "./layer-depth";

const DEFAULT_DELAY_MS = 300;

const TRIGGER_CLASS =
	"inline-flex shrink-0 items-center justify-center rounded-r5 p-1 -m-1 text-ink-muted outline-none transition-colors duration-150 hover:text-secondary focus-visible:text-secondary focus-visible:shadow-focus data-[popup-open]:text-secondary";

/** The dark popover surface (light shadow-sm, dark shadow-panel-sm, as upstream's Lg), shared with other cds Popovers that use `padding: sm`. */
export const INFO_TIP_POPUP_CLASS =
	"rounded-r5 bg-[var(--tooltip-bg)] text-[var(--tooltip-fg)] shadow-[0_1px_2px_rgb(11_11_11/0.06),0_2px_8px_rgb(11_11_11/0.08)] dark:shadow-panel-sm-cds text-[13px]/[18px] font-normal max-w-[240px] whitespace-normal origin-[var(--transform-origin)] outline-none transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-none data-[starting-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[ending-style]:scale-[0.98] data-[instant]:duration-0";

/**
 * Upstream's cds InfoTip: an icon button that opens a small dark popover on hover (after `delay`) or on click.
 * Unlike Tooltip it is a real dialog, so a click moves focus into it and dismissing it returns focus to the icon.
 */
export function InfoTip({
	content,
	"aria-label": ariaLabel,
	icon,
	delay = DEFAULT_DELAY_MS,
	side = "top",
	className,
	tabIndex,
}: {
	content: ReactNode;
	"aria-label": string;
	icon: ReactNode;
	delay?: number;
	side?: "top" | "bottom" | "left" | "right";
	className?: string;
	tabIndex?: number;
})
{
	const layer = useLayerClass("popover");
	return (
		<Popover.Root>
			<Popover.Trigger
				type="button"
				data-info-tip=""
				aria-label={ariaLabel}
				openOnHover
				delay={delay}
				className={className === undefined ? TRIGGER_CLASS : `${TRIGGER_CLASS} ${className}`}
				{...(tabIndex === undefined
					? {}
					:
						{
							tabIndex,
						})}
			>
				{icon}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner side={side} align="center" sideOffset={6} className={layer}>
					<Popover.Popup aria-label={ariaLabel} className={INFO_TIP_POPUP_CLASS}>
						<span className="block px-2 py-1.5 min-w-0 break-words">{content}</span>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

const TEXT_TRIGGER_CLASS =
	"cds-reset -mb-1 rounded pb-1 text-start outline-none focus-visible:outline-hidden focus-visible:shadow-focus underline decoration-dotted decoration-1 underline-offset-4 [text-decoration-color:color-mix(in_srgb,currentColor,transparent_55%)]";

/** Upstream's cds InfoTipText: an InfoTip opened from text, which also names its dialog. */
export function InfoTipText({
	content,
	children,
	side = "top",
	align = "start",
	className,
	popupClassName = "max-w-[240px]",
	open,
	onOpenChange,
}: {
	content: ReactNode;
	children: ReactNode;
	side?: "top" | "bottom" | "left" | "right";
	align?: "start" | "center" | "end";
	className?: string;
	/** Takes the place of the popup's default width. */
	popupClassName?: string;
	/** Set with `onOpenChange` when the caller decides which tip is open. */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
})
{
	const layer = useLayerClass("popover");
	const triggerId = useId();
	const contentRef = useRef<HTMLSpanElement>(null);
	return (
		<Popover.Root open={open} onOpenChange={onOpenChange}>
			<Popover.Trigger
				type="button"
				id={triggerId}
				data-cds="InfoTipText"
				openOnHover
				delay={DEFAULT_DELAY_MS}
				className={className === undefined ? TEXT_TRIGGER_CLASS : `${TEXT_TRIGGER_CLASS} ${className}`}
			>
				{children}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner side={side} align={align} sideOffset={6} className={layer}>
					<Popover.Popup
						aria-labelledby={triggerId}
						initialFocus={contentRef}
						className={INFO_TIP_POPUP_CLASS.replace("max-w-[240px]", popupClassName)}
					>
						<span
							ref={contentRef}
							tabIndex={-1}
							className="block text-pretty outline-none focus-visible:outline-hidden forced-colors:focus-visible:-outline-offset-2 px-2 py-1.5 min-w-0 break-words"
						>
							{content}
						</span>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
