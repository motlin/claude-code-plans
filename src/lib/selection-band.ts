/** One text run's box, or one painted strip. */
export interface BandRect
{
	left: number;
	top: number;
	width: number;
	height: number;
}

interface Line
{
	top: number;
	bottom: number;
	rects: BandRect[];
}

/** Upstream's strips: each strip is as tall as its line, and spans gaps of up to half that height. */
export function mergeBandRects(rects: BandRect[]): BandRect[]
{
	const lines: Line[] = [];
	for (const rect of rects)
	{
		if (rect.width <= 0 || rect.height <= 0) continue;
		const bottom = rect.top + rect.height;
		const middle = rect.top + rect.height / 2;
		const line = lines.at(-1);
		const lineMiddle = line === undefined ? NaN : (line.top + line.bottom) / 2;
		if (
			line !== undefined &&
			((middle > line.top && middle < line.bottom) || (lineMiddle > rect.top && lineMiddle < bottom))
		)
		{
			line.top = Math.min(line.top, rect.top);
			line.bottom = Math.max(line.bottom, bottom);
			line.rects.push(rect);
		}
		else
			lines.push(
				{
					top: rect.top,
					bottom,
					rects: [rect],
				},
			);
	}
	return lines.flatMap(lineStrips);
}

function lineStrips({top, bottom, rects}: Line): BandRect[]
{
	const height = bottom - top;
	const strips: BandRect[] = [];
	for (const {left, width} of rects.toSorted((a, b) => a.left - b.left))
	{
		const strip = strips.at(-1);
		if (strip !== undefined && left - (strip.left + strip.width) <= height / 2)
			strip.width = Math.max(strip.width, left + width - strip.left);
		else
			strips.push(
				{
					left,
					top,
					width,
					height,
				},
			);
	}
	return strips;
}

/**
 * The viewport boxes of the range's visible text, or null when something solid between the text and the host would
 * hide a band painted behind the host's content.
 */
export function bandRects(range: Range, host: HTMLElement): BandRect[] | null
{
	if (range.collapsed) return [];
	const scratch = document.createRange();
	const backdrops = new Map<Element, Backdrop>();
	const visible: BandRect[] = [];
	for (const text of textNodesIn(range))
	{
		const parent = text.parentElement;
		if (parent?.closest(".sr-only") !== null) continue;
		scratch.setStart(text, text === range.startContainer ? range.startOffset : 0);
		scratch.setEnd(text, text === range.endContainer ? range.endOffset : text.data.length);
		let rects: BandRect[] = Array.from(scratch.getClientRects());
		if (rects.length === 0) continue;
		for (
			let ancestor: Element | null = parent;
			ancestor !== null && ancestor !== host;
			ancestor = ancestor.parentElement
		)
		{
			let backdrop = backdrops.get(ancestor);
			if (backdrop === undefined)
			{
				backdrop = backdropOf(ancestor);
				backdrops.set(ancestor, backdrop);
			}
			if (backdrop === "solid") return null;
			if (backdrop === "clear") continue;
			const clip = backdrop;
			rects = rects.map((rect) => cropped(rect, clip));
		}
		visible.push(...rects);
	}
	return visible;
}

/** What an element does to a band behind it: hides it, lets it show, or shows it only inside a box. */
type Backdrop = "solid" | "clear" | DOMRect;

function backdropOf(element: Element): Backdrop
{
	const {backgroundColor, backgroundImage, opacity, visibility, overflow} = window.getComputedStyle(element);
	const seeThrough = backgroundColor.startsWith("rgba(") || backgroundColor.includes("/");
	if (!seeThrough || backgroundImage !== "none" || Number.parseFloat(opacity) < 1 || visibility === "hidden")
		return "solid";
	return /hidden|clip|scroll|auto/.test(overflow) ? element.getBoundingClientRect() : "clear";
}

function cropped(rect: BandRect, clip: DOMRect): BandRect
{
	const left = Math.max(rect.left, clip.left);
	const top = Math.max(rect.top, clip.top);
	return {
		left,
		top,
		width: Math.min(rect.left + rect.width, clip.right) - left,
		height: Math.min(rect.top + rect.height, clip.bottom) - top,
	};
}

/** Starts at the range's first text node instead of filtering the common ancestor, which can be the whole transcript. */
function* textNodesIn(range: Range): Generator<Text>
{
	const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);

	/** The first text node at or after a boundary point that is not inside a text node. */
	function textFrom(container: Node, offset: number): Node | null
	{
		const child = container.childNodes[offset];
		if (child instanceof Text) return child;
		let node = child ?? container;
		if (child === undefined) while (node.lastChild !== null) node = node.lastChild;
		walker.currentNode = node;
		return walker.nextNode();
	}

	const end = textFrom(range.endContainer, range.endOffset);
	let node: Node | null =
		range.startContainer instanceof Text ? range.startContainer : textFrom(range.startContainer, range.startOffset);
	walker.currentNode = node ?? walker.root;
	while (node instanceof Text && node !== end)
	{
		yield node;
		node = walker.nextNode();
	}
}
