import {type ButtonHTMLAttributes, type MouseEvent, type ReactNode, type Ref, useMemo, useRef} from "react";

import {useIsMac} from "../../hooks/use-is-mac";
import {toAriaKeyShortcuts} from "../../lib/shortcuts/format";
import {BusyLabelRegion} from "./busy-label-region";
import
{
	CDS_BUTTON_SHORTCUT_CLASS,
	type CdsButtonSize,
	type CdsButtonVariant,
	cdsButtonPaintClass,
	cdsButtonPaintLayerClass,
	cdsButtonRootClass,
} from "./cds-button";
import {Shortcut} from "./shortcut";
import {Spinner} from "./spinner";
import {mergeRefs} from "./tooltip-trigger-props";

export interface CdsButtonProps extends Omit<
	ButtonHTMLAttributes<HTMLButtonElement>,
	"className" | "type" | "aria-busy" | "aria-pressed"
>
{
	variant?: CdsButtonVariant;
	/** `xxs` is upstream's `data-step="1"`; `lg`, `sm` and `xs` set `data-size`. */
	size?: CdsButtonSize;
	/** Drawn before the label, or alone when `iconOnly` (name the button with `aria-label`). */
	icon?: ReactNode;
	iconOnly?: boolean;
	/** A "shift+cmd+k"-style keys string, drawn as keycaps and announced through `aria-keyshortcuts`. */
	shortcut?: string;
	/** Upstream's busy button: focusable (`aria-busy` + `aria-disabled`), clicks swallowed, label hidden under a spinner. */
	busy?: boolean;
	/** Announced from a live region while busy (upstream's "Sending…"); the button keeps its name. */
	busyLabel?: string;
	/** A toggle's state, as `aria-pressed`, with upstream's accent paint. */
	pressed?: boolean;
	/** `selected` draws a pressed ghost grey in primary ink instead of the accent, under fizzy colour. Other variants ignore it. */
	pressedVariant?: "accent" | "selected";
	type?: "button" | "submit" | "reset";
	/** Classes after the cds Button's own, like upstream Button's `className`. */
	className?: string | undefined;
	ref?: Ref<HTMLButtonElement> | undefined;
}

/** Upstream `qQ`: a busy button's click submits no form and never reaches the row behind it. */
function swallowClick(event: MouseEvent): void
{
	event.preventDefault();
	event.stopPropagation();
}

/**
 * Upstream's cds Button (`tw`): `button[data-cds=Button]` with its aria-hidden paint layer and
 * `span[data-cds-part=paint]`, the label span, and while busy a spinner overlay. Like upstream, a held Enter or
 * Space never re-activates it.
 */
export function CdsButton({
	variant = "secondary",
	size = "default",
	icon,
	iconOnly = false,
	shortcut,
	busy = false,
	busyLabel,
	pressed,
	pressedVariant = "accent",
	type = "button",
	className,
	children,
	onClick,
	onKeyDown,
	ref,
	...props
}: CdsButtonProps)
{
	const isMac = useIsMac();
	const selected = variant === "ghost" && pressedVariant === "selected";
	const anchorRef = useRef<HTMLButtonElement>(null);
	const buttonRef = useMemo(() => mergeRefs(ref, anchorRef), [ref]);
	return (
		<button
			type={type}
			data-cds="Button"
			{...(iconOnly
				?
					{
						"data-cds-icon-only": "",
					}
				: {})}
			{...(variant === "ghost"
				?
					{
						"data-cds-ghost": "",
					}
				: {})}
			{...(size === "default"
				? {}
				: size === "xxs"
					?
						{
							"data-step": "1",
						}
					:
						{
							"data-size": size,
						})}
			{...(pressed === undefined
				? {}
				:
					{
						"aria-pressed": pressed,
					})}
			{...(selected
				?
					{
						"data-cds-pressed-variant": "selected",
					}
				: {})}
			{...(shortcut === undefined
				? {}
				:
					{
						"aria-keyshortcuts": toAriaKeyShortcuts(shortcut, isMac),
					})}
			{...props}
			ref={buttonRef}
			{...(busy
				?
					{
						"aria-busy": true,
						"aria-disabled": true,
					}
				: {})}
			className={cdsButtonRootClass(variant, size, iconOnly, className, selected)}
			onClick={busy ? swallowClick : onClick}
			onKeyDown={(event) =>
			{
				if (event.repeat && (event.key === "Enter" || event.key === " "))
				{
					event.preventDefault();
					event.stopPropagation();
					return;
				}
				onKeyDown?.(event);
			}}
		>
			<span aria-hidden="true" className={cdsButtonPaintLayerClass(variant)}>
				<span data-cds-part="paint" className={cdsButtonPaintClass(variant, pressed === true, selected)} />
			</span>
			<span
				className={
					busy ? "inline-flex min-w-0 items-center gap-1 opacity-0" : "inline-flex min-w-0 items-center gap-1"
				}
			>
				{iconOnly ? (
					(icon ?? children)
				) : (
					<>
						{icon !== undefined && <span className="-ms-1 inline-flex">{icon}</span>}
						{children}
						{shortcut !== undefined && (
							<Shortcut keys={shortcut} hidden className={CDS_BUTTON_SHORTCUT_CLASS} />
						)}
					</>
				)}
			</span>
			{busy && (
				<span aria-hidden="true" className="absolute inset-0 grid place-items-center leading-[0]">
					<Spinner size="sm" tone="current" />
				</span>
			)}
			{busy && busyLabel !== undefined && <BusyLabelRegion label={busyLabel} anchor={anchorRef} />}
		</button>
	);
}
