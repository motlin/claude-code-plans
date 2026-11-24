import {MERMAID_FENCE_ATTR, MERMAID_SOURCE_ATTR} from "./client-markdown";

export interface MermaidIsland
{
	element: HTMLElement;
	code: string;
	codeBlockHtml: string;
}

/**
 * Where a taken-over placeholder keeps the code block HTML it held. It lives on the element under a registry symbol,
 * not in module state, so a hot-reloaded copy of this module re-running over the same DOM still finds it.
 */
const CODE_BLOCK_KEY = Symbol.for("claude-code-browser.mermaidCodeBlock");

type Placeholder = HTMLElement &
{
	[CODE_BLOCK_KEY]?: string;
};

/**
 * The mermaid fence placeholders under `root`, each emptied for a React island to draw the diagram fence (and its
 * code block) into through a portal. Idempotent: an element already taken over keeps the island React drew in it.
 */
export function takeOverMermaidPlaceholders(root: ParentNode): MermaidIsland[]
{
	return [...root.querySelectorAll<Placeholder>(`[${MERMAID_FENCE_ATTR}]`)].map((element) =>
	{
		let codeBlockHtml = element[CODE_BLOCK_KEY];
		if (codeBlockHtml === undefined)
		{
			codeBlockHtml = element.innerHTML;
			element[CODE_BLOCK_KEY] = codeBlockHtml;
			element.replaceChildren();
		}
		return {
			element,
			code: element.getAttribute(MERMAID_SOURCE_ATTR) ?? "",
			codeBlockHtml,
		};
	});
}
