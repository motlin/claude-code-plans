import
{
	MDXEditor,
	markdownShortcutPlugin,
	toolbarPlugin,
	BoldItalicUnderlineToggles,
	BlockTypeSelect,
	CreateLink,
	linkDialogPlugin,
	ListsToggle,
	InsertTable,
	InsertThematicBreak,
	CodeToggle,
} from "@mdxeditor/editor";
import "@mdxeditor/editor/style.css";
import "./markdown-editor.css";
import {useRef, useState} from "react";
import {splitFrontmatter, withFormatOf} from "../lib/line-endings";
import {contentPlugins, holdsMarkdown} from "../lib/rich-markdown";
import {LazySourceEditor} from "./files/lazy-source-editor";
import type {SourceEditorHandle} from "./files/source-editor";
import {MARKDOWN_ROOT_CLASS} from "./markdown-article";
import {useCodeBlockTheme} from "./markdown-code-theme";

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
 * Edits `markdown` as rich text, or as source when the rich text editor would hide, drop or change something in it. That
 * is settled when the editor opens, so a file never switches under what was typed.
 */
export function MarkdownEditor({markdown, onChange}: Props)
{
	const [rich, setRich] = useState(() => holdsMarkdown(splitFrontmatter(markdown).body));
	if (!rich) return <MarkdownSourceEditor markdown={markdown} onChange={onChange} />;
	return (
		<RichMarkdownEditor
			markdown={markdown}
			onChange={onChange}
			onError={() =>
			{
				setRich(false);
				onChange(markdown);
			}}
		/>
	);
}

/** The whole file, frontmatter included, in the Files viewer's editor. */
function MarkdownSourceEditor({markdown, onChange}: Props)
{
	const editorRef = useRef<SourceEditorHandle>(null);
	return (
		<div className="bg-surface-2 text-code">
			<LazySourceEditor
				ref={editorRef}
				value={markdown}
				language="markdown"
				onChange={(dirty) =>
				{
					// Undefined while it unmounts, which reports a clean document but is not an edit.
					const text = editorRef.current?.getValue();
					if (text !== undefined) onChange(dirty ? text : markdown);
				}}
			/>
		</div>
	);
}

/**
 * MDXEditor writes LF, no byte order mark and no last line break, and takes a frontmatter block for a rule and a
 * heading. It gets only the text after the block; `onChange` gets the whole text, with those of `markdown` put back.
 */
function RichMarkdownEditor({
	markdown,
	onChange,
	onError,
}: Props &
{
	onError: () => void;
})
{
	const codeBlockTheme = useCodeBlockTheme();
	return (
		<div className="mdx-editor-wrapper [&_.mdxeditor]:bg-surface-2">
			<MDXEditor
				contentEditableClassName={`${MARKDOWN_ROOT_CLASS} ${EDITOR_MARKS_CLASS}`}
				markdown={splitFrontmatter(markdown).body}
				onChange={(next, initialMarkdownNormalize) =>
				{
					if (!initialMarkdownNormalize) onChange(withFormatOf(markdown, next));
				}}
				onError={onError}
				plugins={[
					...contentPlugins(codeBlockTheme),
					linkDialogPlugin(),
					markdownShortcutPlugin(),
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
