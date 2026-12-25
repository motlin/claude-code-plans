interface TextPoint
{
	node: Text;
	offset: number;
}

/** `display: contents` boxes never render themselves, so the nearest ancestor with a box answers for them. */
function hasRenderedBox(element: Element): boolean
{
	let box: Element | null = element;
	while (box !== null && window.getComputedStyle(box).display === "contents") box = box.parentElement;
	// jsdom lacks checkVisibility.
	return box === null || typeof box.checkVisibility !== "function" || box.checkVisibility();
}

function isSelectable(element: Element): boolean
{
	const style = window.getComputedStyle(element);
	if (style.visibility === "hidden" || style.visibility === "collapse") return false;
	if ((style.userSelect || style.getPropertyValue("-webkit-user-select")) === "none") return false;
	return hasRenderedBox(element);
}

/** Tells whether a text node can be part of a selection, asking each parent element only once. */
function createSelectableFilter(): (node: Text) => boolean
{
	const selectableByParent = new Map<Element, boolean>();
	return (node) =>
	{
		const parent = node.parentElement;
		if (parent === null) return true;
		const known = selectableByParent.get(parent);
		if (known !== undefined) return known;
		const selectable = isSelectable(parent);
		selectableByParent.set(parent, selectable);
		return selectable;
	};
}

function findFirstMatch(roots: readonly Node[], text: string, accepts: (node: Text) => boolean): Range | null
{
	const wanted = text.replace(/\s+/g, "");
	if (wanted === "") return null;

	const points: TextPoint[] = [];
	let characters = "";
	for (const root of roots)
	{
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
		{
			if (!(node instanceof Text) || !accepts(node)) continue;
			for (const {0: character, index} of node.data.matchAll(/\S/g))
			{
				characters += character;
				points.push(
					{
						node,
						offset: index,
					},
				);
			}
		}
	}

	const index = characters.indexOf(wanted);
	const start = points[index];
	const end = points[index + wanted.length - 1];
	if (start === undefined || end === undefined) return null;
	const range = document.createRange();
	range.setStart(start.node, start.offset);
	range.setEnd(end.node, end.offset + 1);
	return range;
}

/**
 * Upstream's `fe`: the first place under the roots, read as one text, whose characters equal
 * `text`'s, ignoring all whitespace so line breaks between blocks don't matter. "selection" mode
 * tries only text a selection would include, then all text; "text" mode tries them the other way round.
 */
export function findTextRange(roots: Node | readonly Node[], text: string, mode: "selection" | "text"): Range | null
{
	const rootList = roots instanceof Node ? [roots] : roots;
	const inAllText = () => findFirstMatch(rootList, text, () => true);
	const inSelectableText = () => findFirstMatch(rootList, text, createSelectableFilter());
	return mode === "selection" ? (inSelectableText() ?? inAllText()) : (inAllText() ?? inSelectableText());
}
