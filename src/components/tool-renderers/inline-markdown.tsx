import {useMemo, useSyncExternalStore} from "react";
import {renderMarkdownWithHighlighting} from "../../lib/client-markdown";
import {getHighlighterSync, getHighlighterVersion, subscribeHighlighter} from "../../hooks/use-shiki";
import {useCodeThemes} from "../../hooks/use-code-themes";
import {handleCodeCopyClick} from "../../lib/code-copy";
import markdownStyles from "../markdown-article.module.css";

/**
 * Upstream's generic tool body Prose root (live 2026-12-19): sans face, sm headings, flat tables, size sm. The sm
 * size and heading size draw 14/20 prose with 16/23 h1-h2 in markdown-article.module.css.
 */
const SM_PROSE_ATTRIBUTES =
{
	"data-cds": "Prose",
	"data-prose-font": "sans",
	"data-prose-heading-size": "sm",
	"data-prose-tables": "flat",
	"data-size": "sm",
} as const;

/**
 * Markdown for KeyValueCard param values and generic tool bodies, with Shiki-highlighted fences.
 * Memoizes the HTML output to avoid re-rendering on every parent render. `prose` draws it as upstream's cds Prose
 * at size sm, whose heading tags step down one level.
 */
export function InlineMarkdown({
	text,
	headingsUnder,
	prose = false,
}: {
	text: string;
	headingsUnder?: number | undefined;
	prose?: boolean;
})
{
	const highlighterVersion = useSyncExternalStore(subscribeHighlighter, getHighlighterVersion, () => 0);
	const codeThemes = useCodeThemes();
	const html = useMemo(() =>
	{
		void highlighterVersion;
		return renderMarkdownWithHighlighting(
			text,
			getHighlighterSync(),
			{
				codeThemes,
				...(headingsUnder !== undefined &&
				{
					headingsUnder,
				}),
				...(prose &&
				{
					headingSize: "sm",
				}),
			},
		);
	}, [text, codeThemes, highlighterVersion, headingsUnder, prose]);
	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- delegates clicks from the rendered links and copy buttons inside it, which are keyboard-reachable themselves
		<div
			className={markdownStyles["markdown"]}
			{...(prose && SM_PROSE_ATTRIBUTES)}
			onClick={handleCodeCopyClick}
			dangerouslySetInnerHTML={
			{
				__html: html,
			}}
		/>
	);
}
