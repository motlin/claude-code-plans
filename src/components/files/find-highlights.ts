import {type FindMatcher, type FindRange, REGEXP_SCAN_BUDGET_MS, skipsLine} from "../../lib/find-in-file";

/**
 * Text is searched per block so a match never spans two source rows or two
 * markdown paragraphs; token spans inside one block still join up.
 */
const FIND_BLOCK_SELECTOR = '[role="row"], p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, dt, dd, figcaption';

/** Text find leaves out; upstream skips a document's rail and its screen-reader-only headings. */
const FIND_IGNORE_SELECTOR =
	'[data-find-ignore], .epitaxy-document-rail, :is(h1, h2, h3, h4, h5, h6).sr-only:not([class*="not-sr-only"])';

const DOCUMENT_MATCH_LIMIT = 10_000;

/** The matches a scan of a rendered document has found so far. */
export interface DocumentFindScan
{
	/** In document order. */
	ranges: Range[];
	/** A regexp scan skipped a block that is too long. */
	longLines: boolean;
	/** The matcher still `awaits` some blocks. */
	waiting: boolean;
	/** The scan stopped at `DOCUMENT_MATCH_LIMIT`. */
	capped: boolean;
	/** The block where a paused scan continues, or `null` once the scan has finished. */
	resume: number | null;
}

const UNSTARTED_DOCUMENT_SCAN: DocumentFindScan =
{
	ranges: [],
	longLines: false,
	waiting: false,
	capped: false,
	resume: 0,
};

/** The searchable text under `root`, grouped by block in document order. */
function findBlocks(root: Element): [Text, ...Text[]][]
{
	const walker = root.ownerDocument.createTreeWalker(
		root,
		NodeFilter.SHOW_TEXT,
		{
			acceptNode: (node) =>
				node.parentElement?.closest(FIND_IGNORE_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
		},
	);
	const blocks: [Text, ...Text[]][] = [];
	let lastBlock: Element | null = null;
	for (let text = walker.nextNode(); text !== null; text = walker.nextNode())
	{
		if (!(text instanceof Text)) continue;
		const block = text.parentElement?.closest(FIND_BLOCK_SELECTOR) ?? root;
		if (block === lastBlock) blocks.at(-1)?.push(text);
		else blocks.push([text]);
		lastBlock = block;
	}
	return blocks;
}

/**
 * Find every match in the rendered document under `root` (upstream shared-945 `fx`).
 * Like `scanFileFind`, a regexp scan pauses once its time budget runs out; pass the
 * paused scan back as `previous` to continue it.
 */
export function scanDocumentFind(
	root: Element,
	matcher: FindMatcher,
	previous: DocumentFindScan = UNSTARTED_DOCUMENT_SCAN,
): DocumentFindScan
{
	if (previous.resume === null) return previous;
	const ranges = [...previous.ranges];
	let {longLines, waiting} = previous;
	const deadline = matcher.isRegExp ? performance.now() + REGEXP_SCAN_BUDGET_MS : null;
	for (const [index, nodes] of findBlocks(root).entries())
	{
		if (index < previous.resume) continue;
		if (deadline !== null && performance.now() >= deadline)
		{
			return {
				ranges,
				longLines,
				waiting,
				capped: false,
				resume: index,
			};
		}
		const found = textRanges(nodes, (joined) =>
		{
			longLines ||= skipsLine(matcher.isRegExp, joined);
			waiting ||= matcher.awaits(joined);
			return matcher(joined)
				.slice(0, DOCUMENT_MATCH_LIMIT - ranges.length)
				.map(([start, end]) => (
				{
					start,
					end,
				}));
		});
		for (const range of found) ranges.push(range);
		if (ranges.length >= DOCUMENT_MATCH_LIMIT)
		{
			return {
				ranges,
				longLines,
				waiting,
				capped: true,
				resume: null,
			};
		}
	}
	return {
		ranges,
		longLines,
		waiting,
		capped: false,
		resume: null,
	};
}

/** Center a match, opening every closed `<details>` that hides it (upstream shared-945 `at`). */
export function revealFindRange(range: Range): void
{
	let child: Node = range.startContainer;
	for (let parent = child.parentElement; parent !== null; parent = parent.parentElement)
	{
		if (parent instanceof HTMLDetailsElement && !(child instanceof Element && child.localName === "summary"))
			parent.open = true;
		child = parent;
	}
	range.startContainer.parentElement?.scrollIntoView(
		{
			block: "center",
			inline: "nearest",
		},
	);
}

/**
 * DOM ranges for matches in `nodes`' text joined as one string, so a match may span
 * adjacent token spans. `match` returns UTF-16 offsets into the joined text.
 */
export function textRanges(nodes: readonly [Text, ...Text[]], match: (joined: string) => readonly FindRange[]): Range[]
{
	const starts: number[] = [];
	let joined = "";
	for (const node of nodes)
	{
		starts.push(joined.length);
		joined += node.data;
	}
	const locate = (offset: number, isEnd: boolean): [Text, number] =>
	{
		const threshold = offset - (isEnd ? 1 : 0);
		let located: [Text, number] = [nodes[0], offset];
		for (const [index, node] of nodes.entries())
		{
			const start = starts[index] ?? 0;
			if (index > 0 && start > threshold) break;
			located = [node, offset - start];
		}
		return located;
	};
	const doc = nodes[0].ownerDocument;
	return match(joined).map(({start, end}) =>
	{
		const range = doc.createRange();
		range.setStart(...locate(start, false));
		range.setEnd(...locate(end, true));
		return range;
	});
}

const MATCH_HIGHLIGHT = "file-find";
const ACTIVE_HIGHLIGHT = "file-find-active";

function highlightRegistry(): HighlightRegistry | undefined
{
	return typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : undefined;
}

/** Paint matches with the CSS Custom Highlight API, where the browser has it. */
export function paintFindHighlights(ranges: readonly Range[], active: Range | null): void
{
	const registry = highlightRegistry();
	if (registry === undefined || typeof Highlight === "undefined") return;
	registry.set(MATCH_HIGHLIGHT, new Highlight(...ranges));
	registry.set(ACTIVE_HIGHLIGHT, active === null ? new Highlight() : new Highlight(active));
}

export function clearFindHighlights(): void
{
	const registry = highlightRegistry();
	registry?.delete(MATCH_HIGHLIGHT);
	registry?.delete(ACTIVE_HIGHLIGHT);
}
