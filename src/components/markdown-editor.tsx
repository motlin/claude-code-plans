import
{
	MDXEditor,
	headingsPlugin,
	listsPlugin,
	quotePlugin,
	thematicBreakPlugin,
	markdownShortcutPlugin,
	linkPlugin,
	tablePlugin,
	codeBlockPlugin,
	codeMirrorPlugin,
	toolbarPlugin,
	BoldItalicUnderlineToggles,
	BlockTypeSelect,
	CreateLink,
	ListsToggle,
	InsertTable,
	InsertThematicBreak,
	CodeToggle,
} from "@mdxeditor/editor";
import "@mdxeditor/editor/style.css";
import {withFormatOf} from "../lib/line-endings";

interface Props
{
	markdown: string;
	onChange: (markdown: string) => void;
}

/** MDXEditor writes LF and no byte order mark; `onChange` gets the text with those of `markdown` put back. */
export function MarkdownEditor({markdown, onChange}: Props)
{
	return (
		<div className="mdx-editor-wrapper [&_.mdxeditor]:bg-surface-2 [&_.mdxeditor]:text-primary [&_.mdxeditor-toolbar]:bg-surface-0 [&_.mdxeditor-toolbar]:border-border">
			<MDXEditor
				markdown={markdown}
				onChange={(next, initialMarkdownNormalize) =>
				{
					if (!initialMarkdownNormalize) onChange(withFormatOf(markdown, next));
				}}
				plugins={[
					headingsPlugin(),
					listsPlugin(),
					quotePlugin(),
					thematicBreakPlugin(),
					markdownShortcutPlugin(),
					linkPlugin(),
					tablePlugin(),
					codeBlockPlugin(
						{
							defaultCodeBlockLanguage: "",
						},
					),
					codeMirrorPlugin(
						{
							codeBlockLanguages:
							{
								ts: "TypeScript",
								js: "JavaScript",
								py: "Python",
								sh: "Shell",
								"": "Plain text",
							},
						},
					),
					toolbarPlugin(
						{
							toolbarContents: () => (
								<>
									<BlockTypeSelect />
									<BoldItalicUnderlineToggles />
									<CodeToggle />
									<ListsToggle />
									<CreateLink />
									<InsertTable />
									<InsertThematicBreak />
								</>
							),
						},
					),
				]}
			/>
		</div>
	);
}
