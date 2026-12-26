import {type ChangeEvent, createElement} from "react";

/**
 * Stand-in for `@mdxeditor/editor`: a textarea that, like the real editor, reports edits with LF line breaks and no
 * byte order mark, whatever the markdown it was given had.
 */
export function MDXEditor({
	markdown,
	onChange,
}: {
	markdown: string;
	onChange: (markdown: string, initialMarkdownNormalize: boolean) => void;
})
{
	return createElement(
		"textarea",
		{
			"aria-label": "Markdown editor",
			defaultValue: markdown.replace(/^\uFEFF/, ""),
			onChange: (event: ChangeEvent<HTMLTextAreaElement>) =>
			{
				onChange(event.target.value, false);
			},
		},
	);
}

export const codeBlockPlugin = () => ({});
export const codeMirrorPlugin = () => ({});
export const headingsPlugin = () => ({});
export const linkPlugin = () => ({});
export const listsPlugin = () => ({});
export const markdownShortcutPlugin = () => ({});
export const quotePlugin = () => ({});
export const tablePlugin = () => ({});
export const thematicBreakPlugin = () => ({});
export const toolbarPlugin = () => ({});

export const BlockTypeSelect = () => null;
export const BoldItalicUnderlineToggles = () => null;
export const CodeToggle = () => null;
export const CreateLink = () => null;
export const InsertTable = () => null;
export const InsertThematicBreak = () => null;
export const ListsToggle = () => null;
