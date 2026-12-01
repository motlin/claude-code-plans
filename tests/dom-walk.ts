// Geometry stubs that run on every scrollTop, scrollHeight and rect read spent most of their time in jsdom's selector
// engine. These plain walks return what querySelectorAll and closest return for a single attribute, in the same order.

/**
 * The elements under `root`, in document order, that `accept` takes; stops after `limit` of them. A transcript row's
 * subtree is skipped: rows hold message content, never rows or spacers, and walking every row's content on each
 * geometry read made these stubs most of a test's time.
 */
function descendants(root: Node, accept: (element: HTMLElement) => boolean, limit = Infinity): HTMLElement[]
{
	const found: HTMLElement[] = [];
	let node = firstElementChild(root);
	while (node && found.length < limit)
	{
		if (node instanceof HTMLElement && accept(node)) found.push(node);
		node = nextElement(node, root, !node.hasAttribute("data-transcript-entry-index"));
	}
	return found;
}

function firstElementChild(node: Node): Element | null
{
	return node instanceof Element || node instanceof Document || node instanceof DocumentFragment
		? node.firstElementChild
		: null;
}

/** The element after `node` in document order within `root`, entering `node`'s children only when `descend`. */
function nextElement(node: Element, root: Node, descend: boolean): Element | null
{
	if (descend && node.firstElementChild) return node.firstElementChild;
	for (let current: Element | null = node; current && current !== root; current = current.parentElement)
	{
		if (current.nextElementSibling) return current.nextElementSibling;
	}
	return null;
}

/** `element.closest(`[${attribute}]`)`. */
export function ancestorWith(element: Element, attribute: string): Element | null
{
	for (let current: Element | null = element; current; current = current.parentElement)
	{
		if (current.hasAttribute(attribute)) return current;
	}
	return null;
}

/** The transcript rows mounted under `root`: `root.querySelectorAll("[data-transcript-entry-index]")`. */
export function transcriptRows(root: Node): HTMLElement[]
{
	return descendants(root, (element) => element.hasAttribute("data-transcript-entry-index"));
}

/** The row's `data-transcript-entry-index`. */
export function entryIndex(row: Element): number
{
	return Number(row.getAttribute("data-transcript-entry-index"));
}

/** The pixel height of the virtualizer's spacer on `position`'s side under `root`, or 0 without one. */
export function transcriptSpacerHeight(root: Node, position: "before" | "after"): number
{
	const [spacer] = descendants(root, (element) => element.getAttribute("data-transcript-spacer") === position, 1);
	return Number.parseFloat(spacer?.style.height ?? "0");
}

/** The transcript rows under `root` and its spacers' heights, from one walk rather than one per part. */
export function transcriptLayout(root: Node):
{
	rows: HTMLElement[];
	before: number;
	after: number;
}
{
	const rows: HTMLElement[] = [];
	const spacers: Partial<Record<string, number>> = {};
	for (const element of descendants(
		root,
		(candidate) =>
			candidate.hasAttribute("data-transcript-entry-index") || candidate.hasAttribute("data-transcript-spacer"),
	))
	{
		const position = element.getAttribute("data-transcript-spacer");
		if (position === null) rows.push(element);
		else spacers[position] ??= Number.parseFloat(element.style.height || "0");
	}
	return {
		rows,
		before: spacers["before"] ?? 0,
		after: spacers["after"] ?? 0,
	};
}
