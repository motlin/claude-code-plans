/** Upstream's keyboard click: no press count and no pointer behind it. */
export function isKeyboardClick(event: globalThis.MouseEvent): boolean
{
	const {pointerType} = event as Partial<PointerEvent>;
	return event.detail === 0 && (pointerType === undefined || pointerType === "");
}
