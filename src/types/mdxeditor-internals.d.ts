import type
{
	ExportMarkdownFromLexicalOptions,
	NodeRef,
	RealmPlugin,
	ToMarkdownExtension,
	ToMarkdownOptions,
} from "@mdxeditor/editor";

/** Exported by the package, but left out of its type declarations. */
declare module "@mdxeditor/editor"
{
	export const corePlugin: (params: {
		initialMarkdown: string;
		toMarkdownOptions: ToMarkdownOptions;
		trim: boolean;
		onChange: (markdown: string) => void;
	}) => RealmPlugin;
	export function exportMarkdownFromLexical(options: ExportMarkdownFromLexicalOptions): string;
	export const toMarkdownExtensions$: NodeRef<ToMarkdownExtension[]>;
	export const toMarkdownOptions$: NodeRef<ToMarkdownOptions>;
}
