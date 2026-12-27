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
import "./markdown-editor.css";
import {splitFrontmatter, withFormatOf} from "../lib/line-endings";
import {MARKDOWN_ROOT_CLASS} from "./markdown-article";

interface Props
{
	markdown: string;
	onChange: (markdown: string) => void;
}

/**
 * MDXEditor's own marks inside the content, which the article's element rules would otherwise restyle: the check
 * item's box needs its indent, a table's row and column controls are cells too, and an aligned column stays aligned.
 * Inline code is the other way round: the article draws the chip, so the editor's inner span drops its own.
 */
const EDITOR_MARKS_CLASS = [
	"[&_li[role=checkbox]]:ps-6!",
	"[&_:is(thead_th,tfoot_th,[data-tool-cell])]:border-0!",
	"[&_:is(thead_th,tfoot_th,[data-tool-cell])]:bg-transparent!",
	"[&_:is(thead_th,tfoot_th,[data-tool-cell])]:p-0!",
	"[&_[class*=centeredCell]]:text-center!",
	"[&_[class*=rightAlignedCell]]:text-right!",
	"[&_code>span]:bg-transparent!",
	"[&_code>span]:p-0!",
	"[&_code>span]:[font-size:inherit]!",
].join(" ");

/**
 * MDXEditor writes LF and no byte order mark, and takes a frontmatter block for a rule and a heading. It gets only the
 * text after the block; `onChange` gets the whole text, with those of `markdown` put back.
 */
export function MarkdownEditor({markdown, onChange}: Props)
{
	return (
		<div className="mdx-editor-wrapper [&_.mdxeditor]:bg-surface-2">
			<MDXEditor
				contentEditableClassName={`${MARKDOWN_ROOT_CLASS} ${EDITOR_MARKS_CLASS}`}
				markdown={splitFrontmatter(markdown).body}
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
