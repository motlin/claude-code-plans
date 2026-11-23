/**
 * Upstream's composer-dock column measure (cc43287c9 `x7`, `S7`, `h7e`): a ResizeObserver marks the chat column with
 * `data-column-overflows` while the dock stops fitting it, and pins the column's scroll so the prompt stays in view as
 * it moves down the dock.
 */

/** The attribute the column carries while the dock overflows it. */
const COLUMN_OVERFLOWS_ATTR = "data-column-overflows";

/** Locally the prompt is the composer's root, which carries upstream's `.epitaxy-prompt` state (`data-bash-mode`). */
const PROMPT_SELECTOR = '[data-cds="ChatComposer"]';

/** Upstream `x7`: the element's top offset inside the ancestor, summed up the offsetParent chain. */
function offsetWithin(ancestor: HTMLElement, element: HTMLElement | null): number
{
	let top = 0;
	for (
		let node = element;
		node !== null && node !== ancestor;
		node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null
	)
		top += node.offsetTop;
	return top;
}

/**
 * Upstream `S7`: toggle the column's overflow mark whenever the column, its children or the target resize, with a 2px
 * tolerance at both edges. Returns the cleanup, which also clears the mark.
 */
function observeColumnOverflow(
	column: HTMLElement | null,
	target: HTMLElement | null,
	onChange?: (overflows: boolean) => void,
): (() => void) | undefined
{
	if (column === null) return undefined;
	const view = column.ownerDocument.defaultView;
	if (view === null || !("ResizeObserver" in view)) return undefined;
	const observer = new view.ResizeObserver(() =>
	{
		const top = offsetWithin(column, target);
		const bottom = top + (target?.offsetHeight ?? 0);
		const overflows = top < -2 || bottom > column.clientHeight + 2;
		column.toggleAttribute(COLUMN_OVERFLOWS_ATTR, overflows);
		onChange?.(overflows);
	});
	for (const element of [column, ...column.children, target]) if (element !== null) observer.observe(element);
	return () =>
	{
		observer.disconnect();
		column.removeAttribute(COLUMN_OVERFLOWS_ATTR);
	};
}

/**
 * Upstream `h7e`: measure the dock against its parent column, and while it overflows, scroll the column to its start
 * (the column is `flex-col-reverse`, so that is the most negative scrollTop) when the prompt moves more than 2px down
 * the dock, or when it is below the dock top and the reader has not scrolled since the last pin. A ref callback.
 */
export function pinPromptInView(dock: HTMLElement | null): (() => void) | undefined
{
	// React detaches a ref callback that returned no cleanup by calling it with null.
	if (dock === null) return undefined;
	const column = dock.parentElement;
	let lastOffset = 0;
	let pinnedScrollTop: number | undefined;
	return observeColumnOverflow(column, dock, (overflows) =>
	{
		const offset = overflows ? offsetWithin(dock, dock.querySelector<HTMLElement>(PROMPT_SELECTOR)) : 0;
		if (column !== null && (offset > lastOffset + 2 || (offset > 0 && column.scrollTop === pinnedScrollTop)))
		{
			column.scrollTop = -column.scrollHeight;
			pinnedScrollTop = column.scrollTop;
		}
		lastOffset = offset;
	});
}
