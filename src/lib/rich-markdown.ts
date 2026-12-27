import
{
	$isGenericHTMLNode,
	$isTableNode,
	codeBlockEditorDescriptors$,
	codeBlockPlugin,
	codeMirrorPlugin,
	corePlugin,
	defaultCodeBlockLanguage$,
	directiveDescriptors$,
	exportLexicalTreeToMdast,
	exportMarkdownFromLexical,
	exportVisitors$,
	headingsPlugin,
	importMdastTreeToLexical,
	importVisitors$,
	jsxComponentDescriptors$,
	jsxIsAvailable$,
	lexical,
	linkPlugin,
	listsPlugin,
	markdownProcessingError$,
	quotePlugin,
	Realm,
	type RealmPlugin,
	rootEditor$,
	type TableNode,
	tablePlugin,
	thematicBreakPlugin,
	toMarkdownExtensions$,
	toMarkdownOptions$,
} from "@mdxeditor/editor";
import type {Extension} from "@codemirror/state";
import type Token from "markdown-it/lib/token.mjs";

import {previewTokens} from "./client-markdown";
import {defined} from "./defined";
import {bracketsPlugin} from "./rich-markdown-brackets";

/** The plugins that decide which markdown the rich text editor can hold; `codeMirrorExtensions` go to its code blocks. */
export function contentPlugins(codeMirrorExtensions: Extension[] = []): RealmPlugin[]
{
	return [
		bracketsPlugin(),
		headingsPlugin(),
		listsPlugin(),
		quotePlugin(),
		thematicBreakPlugin(),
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
				codeMirrorExtensions,
			},
		),
	];
}

function descendants(node: lexical.LexicalNode): lexical.LexicalNode[]
{
	return [node, ...(lexical.$isElementNode(node) ? node.getChildren().flatMap(descendants) : [])];
}

/** An element the editor draws without its tag, so that a closed `<details>`, say, hides its text. */
function $hidesHtml(): boolean
{
	return descendants(lexical.$getRoot()).some($isGenericHTMLNode);
}

/** A table keeps its cells as they were parsed until each one opens in an editor of its own; does that here. */
function $openCells(realm: Realm, table: TableNode): boolean
{
	const root = lexical.$getRoot();
	return table.getMdastNode().children.every((row) =>
		row.children.every((cell) =>
		{
			importMdastTreeToLexical(
				{
					root: root.clear(),
					mdastRoot:
					{
						type: "root",
						children: [
							{
								type: "paragraph",
								children: cell.children,
							},
						],
					},
					visitors: realm.getValue(importVisitors$),
					jsxComponentDescriptors: realm.getValue(jsxComponentDescriptors$),
					directiveDescriptors: realm.getValue(directiveDescriptors$),
					codeBlockEditorDescriptors: realm.getValue(codeBlockEditorDescriptors$),
					defaultCodeBlockLanguage: realm.getValue(defaultCodeBlockLanguage$),
				},
			);
			if ($hidesHtml()) return false;
			const [paragraph] = exportLexicalTreeToMdast(
				{
					root,
					visitors: realm.getValue(exportVisitors$),
					jsxComponentDescriptors: realm.getValue(jsxComponentDescriptors$),
					jsxIsAvailable: realm.getValue(jsxIsAvailable$),
					addImportStatements: false,
				},
			).children;
			if (paragraph?.type !== "paragraph") return false;
			cell.children = paragraph.children;
			return true;
		}),
	);
}

/** `markdown` as the editor writes it back, or null when it cannot show all of it. */
function roundTrip(markdown: string): string | null
{
	const realm = new Realm();
	const plugins = [
		corePlugin(
			{
				initialMarkdown: markdown,
				toMarkdownOptions:
				{
					listItemIndent: "one",
				},
				trim: true,
				onChange: () => undefined,
			},
		),
		...contentPlugins(),
	];
	for (const plugin of plugins) plugin.init?.(realm);
	for (const plugin of plugins) plugin.postInit?.(realm);
	if (realm.getValue(markdownProcessingError$) !== null) return null;

	let written: string | null = null;
	// Reading the state would not see the parsed text, which stays pending until an update commits it.
	defined(realm.getValue(rootEditor$), "rich text editor").update(
		() =>
		{
			if ($hidesHtml()) return;
			const root = lexical.$getRoot();
			const blocks = root.getChildren();
			const tables = blocks.flatMap(descendants).filter($isTableNode);
			if (!tables.every((table) => $openCells(realm, table))) return;
			written = exportMarkdownFromLexical(
				{
					root: root.clear().append(...blocks),
					visitors: realm.getValue(exportVisitors$),
					toMarkdownExtensions: realm.getValue(toMarkdownExtensions$),
					toMarkdownOptions: realm.getValue(toMarkdownOptions$),
					jsxComponentDescriptors: realm.getValue(jsxComponentDescriptors$),
					jsxIsAvailable: realm.getValue(jsxIsAvailable$),
				},
			);
		},
		{
			discrete: true,
		},
	);
	return written;
}

/** Text runs and other leaves, each with the marks around it in one order: `**[a](b)**` means `[**a**](b)`. */
function inlineMeaning(tokens: readonly Token[]): string[]
{
	const marks: string[] = [];
	const leaves:
	{
		kind: string;
		content: string;
	}[] = [];
	for (const {type, tag, nesting, attrs, content} of tokens)
	{
		if (nesting === 1) marks.push(JSON.stringify([tag, attrs]));
		else if (nesting === -1) marks.pop();
		else if (type !== "text" || content !== "")
		{
			const kind = JSON.stringify([type, attrs, marks.toSorted()]);
			const last = leaves.at(-1);
			if (type === "text" && last?.kind === kind) last.content += content;
			else
				leaves.push(
					{
						kind,
						content,
					},
				);
		}
	}
	return leaves.map((leaf) => JSON.stringify(leaf));
}

/** What the preview draws for `markdown`, leaving out how it is written and whether its lists are spaced out. */
function meaning(markdown: string): string[]
{
	return previewTokens(markdown).flatMap(({type, tag, attrs, info, content, children}) =>
	{
		if (type === "inline") return inlineMeaning(children ?? []);
		if (type === "fence" || type === "code_block") return JSON.stringify(["code", info.trim(), content]);
		return JSON.stringify([type, tag, attrs, content]);
	});
}

/**
 * Whether the rich text editor shows everything in `markdown` and writes it back meaning the same. `markdown` is what
 * the editor gets, so without frontmatter.
 */
export function holdsMarkdown(markdown: string): boolean
{
	let written: string | null;
	try
	{
		written = roundTrip(markdown);
	}
	catch
	{
		// What opens the document, or a table cell in it, would throw in the editor too.
		return false;
	}
	return written !== null && meaning(markdown).join("\n") === meaning(written).join("\n");
}
