/** How long after a click its second press still makes a double click. */
export const MULTI_CLICK_MS = 500;

let multiClickGuard: AbortController | undefined;

/**
 * Upstream's shared-120 `n4` (now `vO`): for 500ms after a click moves what is under the pointer, swallow the rest of a
 * double click (`detail > 1`) so it doesn't land on whatever is there now. A fresh single press or a window blur ends
 * it early.
 */
export function swallowMultiClicks(element: Element): void
{
	const view = element.ownerDocument.defaultView;
	if (view === null) return;
	multiClickGuard?.abort();
	const controller = new AbortController();
	multiClickGuard = controller;
	let until = performance.now() + MULTI_CLICK_MS;
	const listener = (event: Event) =>
	{
		if (performance.now() >= until)
		{
			controller.abort();
		}
		else if (event instanceof MouseEvent && event.detail > 1)
		{
			event.preventDefault();
			event.stopPropagation();
			if (event.type === "mousedown") until = performance.now() + MULTI_CLICK_MS;
		}
		else if (event.type === "mousedown")
		{
			controller.abort();
		}
	};
	for (const type of ["mousedown", "click", "dblclick"])
	{
		view.addEventListener(
			type,
			listener,
			{
				capture: true,
				signal: controller.signal,
			},
		);
	}
	view.addEventListener(
		"blur",
		() =>
		{
			controller.abort();
		},
		{
			signal: controller.signal,
		},
	);
}

/** End a pending multi-click guard early, as leaving the page would: its listeners sit on the window, not the element. */
export function releaseMultiClickGuard(): void
{
	multiClickGuard?.abort();
	multiClickGuard = undefined;
}
