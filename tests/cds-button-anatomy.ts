import
{
	type CdsButtonSize,
	type CdsButtonVariant,
	cdsButtonPaintClass,
	cdsButtonPaintLayerClass,
	cdsButtonRootClass,
} from "../src/components/ui/cds-button";

/** What a call site's test asserts to show that it draws `CdsButton`: the root, paint layer, paint span and label. */
export function cdsButtonAnatomy(button: Element)
{
	const [layer, label, ...others] = button.children;
	return {
		cds: button.getAttribute("data-cds"),
		type: button.getAttribute("type"),
		root: button.className,
		layer: layer?.className,
		paint: layer?.querySelector(":scope > [data-cds-part=paint]")?.className,
		label: label?.textContent,
		others: others.length,
	};
}

/** The `cdsButtonAnatomy` of a `CdsButton` at rest, disabled or pressed, with a text label, or none when icon-only; `selected` for `pressedVariant="selected"`. */
export function restingCdsButton(
	variant: CdsButtonVariant,
	label: string,
	size: CdsButtonSize = "default",
	className?: string,
	iconOnly = false,
	pressed = false,
	selected = false,
): ReturnType<typeof cdsButtonAnatomy>
{
	return {
		cds: "Button",
		type: "button",
		root: cdsButtonRootClass(variant, size, iconOnly, className, selected),
		layer: cdsButtonPaintLayerClass(variant),
		paint: cdsButtonPaintClass(variant, pressed, selected),
		label,
		others: 0,
	};
}
