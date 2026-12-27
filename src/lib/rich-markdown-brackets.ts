import
{
	addExportVisitor$,
	addImportVisitor$,
	addMdastExtension$,
	addToMarkdownExtension$,
	lexical,
	type LexicalVisitor,
	type MdastExtension,
	type MdastImportVisitor,
	realmPlugin,
	type ToMarkdownExtension,
} from "@mdxeditor/editor";

type MdastNode = Parameters<MdastImportVisitor<never>["visitNode"]>[0]["mdastParent"] | MdastChild;
type MdastChild = Parameters<NonNullable<LexicalVisitor["shouldJoin"]>>[0];
type ToMarkdownHandler = NonNullable<NonNullable<ToMarkdownExtension["handlers"]>["text"]>;
type ToMarkdownState = Parameters<ToMarkdownHandler>[2];

/** Precedes a character the file escapes, in the parsed tree's text only: a Unicode noncharacter no file should hold. */
const ESCAPE_MARK = "\uFDD0";

/** A memory link as the preview reads it, with the `!` that embeds one. */
const MEMORY_LINK = /(?<!\uFDD0)(?:!(?!\uFDD0))?\[\[[^[\]\n\uFDD0]+\]\]/g;

/** The `[!NOTE]` of an alert. Before a colon it would be a link definition. */
const ALERT = /^\[![\w-]+\](?!:)/;

/** Marks the escaped characters that could be part of a memory link or an alert, which parsing would forget. */
const markEscapes: MdastExtension =
{
	exit:
	{
		characterEscape(token)
		{
			const parent = this.stack.at(-1);
			const text = parent !== undefined && "children" in parent ? parent.children.at(-1) : undefined;
			if (text?.type === "text" && /^\\[[\]!]$/.test(this.sliceSerialize(token)))
				text.value = `${text.value.slice(0, -1)}${ESCAPE_MARK}${text.value.slice(-1)}`;
		},
	},
};

/** Makes each marked character a token, which text typed beside it never joins. */
const importEscapes: MdastImportVisitor<never> =
{
	priority: 1,
	testNode: (node) => node.type === "text" && node.value.includes(ESCAPE_MARK),
	visitNode({mdastNode, actions})
	{
		for (const part of (
			mdastNode as
			{
				value: string;
			}
		).value
			.split(/(\uFDD0.)/)
			.filter(Boolean))
		{
			const escaped = part.startsWith(ESCAPE_MARK);
			const node = lexical.$createTextNode(escaped ? part.slice(1) : part);
			node.setFormat(actions.getParentFormatting());
			node.setStyle(actions.getParentStyle());
			if (escaped) node.setMode("token");
			actions.addAndStepInto(node);
		}
	},
};

/** Marks a token's character again, once the editor's own visitor has written it with its formats. */
const exportEscapes: LexicalVisitor =
{
	priority: 1,
	testLexicalNode: (node): node is lexical.TextNode => lexical.$isTextNode(node) && node.isToken(),
	visitLexicalNode({mdastParent, actions})
	{
		actions.nextVisitor();
		let last: MdastNode | undefined = mdastParent;
		while (last && "children" in last) last = last.children.at(-1);
		if (last?.type === "text") last.value = `${last.value.slice(0, -1)}${ESCAPE_MARK}${last.value.slice(-1)}`;
	},
};

/** Whether text that comes first in its parent comes first in a quote, in a paragraph there or in the quote itself. */
function startsQuote({stack, indexStack}: ToMarkdownState): boolean
{
	return (
		stack.at(-1) === "blockquote" ||
		(stack.slice(-3).join(" ") === "blockquote paragraph phrasing" && indexStack.at(-2) === 0)
	);
}

/** Writes text with its memory links and alert as they are, and escapes the rest as usual. */
const writeText: ToMarkdownHandler = (
	node:
	{
		value: string;
	},
	parent,
	state,
	info,
) =>
{
	const {value} = node;
	const kept:
	{
		index: number;
		text: string;
	}[] = [];
	const alert = parent?.children[0] === node && startsQuote(state) ? ALERT.exec(value) : null;
	if (alert)
		kept.push(
			{
				index: 0,
				text: alert[0],
			},
		);
	// Inside a link's text the brackets would end it, or be a link of their own.
	if (!state.stack.includes("label") && !state.stack.includes("autolink"))
	{
		for (const {index, 0: text} of value.matchAll(MEMORY_LINK))
		{
			const label = text.slice(text.indexOf("[[") + 2, -2);
			// A label that needs escapes would not be the same label with them.
			if (
				state.safe(
					label,
					{
						before: "[",
						after: "]",
					},
				) === label
			)
				kept.push(
					{
						index,
						text,
					},
				);
		}
	}

	let written = "";
	let end = 0;
	const escapeUntil = (index: number, after: string) =>
	{
		written += state.safe(
			value.slice(end, index).replaceAll(ESCAPE_MARK, ""),
			{
				...info,
				before: written.slice(-1) || info.before,
				after,
			},
		);
	};
	for (const {index, text} of kept)
	{
		escapeUntil(index, text.slice(0, 1));
		written += text;
		end = index + text.length;
	}
	escapeUntil(value.length, info.after);
	return written;
};

/**
 * Keeps `[[name]]` links, and the `[!NOTE]` that opens a quote, from being escaped when the rich text editor writes
 * markdown, unless the file has them escaped.
 */
export const bracketsPlugin = realmPlugin(
	{
		init(realm)
		{
			realm.pub(addMdastExtension$, markEscapes);
			realm.pub(addImportVisitor$, importEscapes);
			realm.pub(addExportVisitor$, exportEscapes);
			realm.pub(
				addToMarkdownExtension$,
				{
					handlers:
					{
						text: writeText,
					},
				},
			);
		},
	},
);
