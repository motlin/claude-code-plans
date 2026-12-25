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

const plugin = () => ({});

export
{
	plugin as codeBlockPlugin,
	plugin as codeMirrorPlugin,
	plugin as headingsPlugin,
	plugin as linkPlugin,
	plugin as listsPlugin,
	plugin as markdownShortcutPlugin,
	plugin as quotePlugin,
	plugin as tablePlugin,
	plugin as thematicBreakPlugin,
	plugin as toolbarPlugin,
};

const Control = () => null;

export
{
	Control as BlockTypeSelect,
	Control as BoldItalicUnderlineToggles,
	Control as CodeToggle,
	Control as CreateLink,
	Control as InsertTable,
	Control as InsertThematicBreak,
	Control as ListsToggle,
};
