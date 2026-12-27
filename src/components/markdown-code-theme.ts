import {type EditorState, type Extension, RangeSetBuilder, StateEffect} from "@codemirror/state";
import {Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate} from "@codemirror/view";
import type {ThemedToken} from "@shikijs/core";
import {useEffect, useState} from "react";

import {getHighlighterSync, requestLanguage, subscribeHighlighter, themeOrRequest} from "../hooks/use-shiki";
import {useCodeThemes} from "../hooks/use-code-themes";
import {type CodeThemeDark, DEFAULT_CODE_THEMES} from "../lib/code-themes";
import {SHIKI_TOKENIZE_OPTIONS} from "../lib/shiki-tokenize-options";
import {sourceEditorThemeSpec as source} from "./files/source-editor-extensions";

/*
 * MDXEditor gives every code block a light CodeMirror theme. These rules paint the Files viewer's colors over it, from
 * the root's `.dark`, so the light look stays and the theme changes under an open block. The extra class outranks the
 * library's rules, whichever of the two is mounted first.
 */
const darkTheme = EditorView.theme(
	{
		".dark &":
		{
			backgroundColor: source["&"].backgroundColor,
			color: source["&"].color,
		},
		".dark & .cm-gutters":
		{
			backgroundColor: "transparent",
			color: source[".cm-gutters"].color,
		},
		".dark & .cm-activeLineGutter": source[".cm-activeLineGutter"],
		".dark & .cm-content":
		{
			caretColor: source["&"].color,
		},
		".dark &.cm-focused .cm-cursor, .dark & .cm-dropCursor": source["&.cm-focused .cm-cursor"],
		".dark & .cm-selectionBackground, .dark &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground":
			source[".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground"],
		".dark & .cm-selectionMatch": source[".cm-selectionMatch"],
		".dark &.cm-focused .cm-matchingBracket": source["&.cm-focused .cm-matchingBracket"],
		".dark & .cm-foldPlaceholder":
		{
			color: source[".cm-foldPlaceholder"].color,
		},
		// The library's own syntax colors are for a white ground; what Shiki doesn't color is plain text.
		".dark & .cm-line span":
		{
			color: "inherit",
		},
		".dark & .cm-line .cm-codeToken":
		{
			color: "var(--code-token-color)",
			fontStyle: "var(--code-token-style)",
			fontWeight: "var(--code-token-weight)",
			textDecoration: "var(--code-token-line)",
		},
		".dark & .cm-line .cm-searchMatch-selected, .dark & .cm-line .cm-searchMatch-selected .cm-codeToken":
		{
			color: source[".cm-epitaxyFindMatch-active"].color,
		},
		".dark & .cm-searchMatch-selected":
		{
			backgroundColor: source[".cm-epitaxyFindMatch-active"].backgroundColor,
		},
		".dark & .cm-panels":
		{
			backgroundColor: "var(--color-surface-popover)",
			color: "var(--color-primary)",
		},
		".dark & .cm-button":
		{
			backgroundImage: "none",
			backgroundColor: "var(--color-fill-secondary)",
		},
		".dark & .cm-textfield":
		{
			backgroundColor: "var(--color-surface-1)",
		},
		".dark & .cm-tooltip":
		{
			backgroundColor: "var(--color-surface-popover)",
			color: "var(--color-primary)",
		},
		".dark & .cm-tooltip-autocomplete > ul > li[aria-selected]":
		{
			backgroundColor: "var(--color-fill-secondary)",
			color: "var(--color-primary)",
		},
	},
);

/** The token's dark look as variables, which only the dark rules read. Shiki's font styles are bit flags. */
function tokenMark({color = "inherit", fontStyle = 0}: ThemedToken): Decoration
{
	const flags = Math.max(fontStyle, 0);
	const lines = [(flags & 4) !== 0 && "underline", (flags & 8) !== 0 && "line-through"].filter(Boolean);
	return Decoration.mark(
		{
			class: "cm-codeToken",
			attributes:
			{
				style: [
					`--code-token-color: ${color}`,
					`--code-token-style: ${(flags & 1) === 0 ? "normal" : "italic"}`,
					`--code-token-weight: ${(flags & 2) === 0 ? "normal" : "bold"}`,
					`--code-token-line: ${lines.join(" ") || "none"}`,
				].join("; "),
			},
		},
	);
}

/**
 * The name of the language CodeMirror parses the block as, which is also Shiki's. Read from the attribute CodeMirror
 * draws for it: MDXEditor's languages come with their own copy of @codemirror/language, whose facet ours can't see.
 */
function languageName(state: EditorState): string | undefined
{
	return state
		.facet(EditorView.contentAttributes)
		.map((attributes) => (typeof attributes === "function" ? undefined : attributes["data-language"]))
		.find((name) => name !== undefined);
}

/** The block's Shiki marks in `theme`, or none until its grammar has loaded or when Shiki has none for it. */
function tokenMarks({state}: EditorView, theme: CodeThemeDark): DecorationSet
{
	const highlighter = getHighlighterSync();
	const name = languageName(state);
	if (highlighter === null || name === undefined || !highlighter.getLoadedLanguages().includes(name))
		return Decoration.none;
	const {tokens} = highlighter.codeToTokens(
		state.sliceDoc(),
		{
			...SHIKI_TOKENIZE_OPTIONS,
			lang: name,
			theme: themeOrRequest(highlighter, theme, DEFAULT_CODE_THEMES.dark),
		},
	);
	const builder = new RangeSetBuilder<Decoration>();
	for (const token of tokens.flat())
	{
		if (token.content !== "") builder.add(token.offset, token.offset + token.content.length, tokenMark(token));
	}
	return builder.finish();
}

const recolor = StateEffect.define();

interface CodeBlockTheme
{
	/** One array for the editor's life: MDXEditor rebuilds every open block when its extensions change. */
	extensions: Extension[];
	setTheme: (theme: CodeThemeDark) => void;
}

function createCodeBlockTheme(initialTheme: CodeThemeDark): CodeBlockTheme
{
	let theme = initialTheme;
	const recolorViews = new Set<() => void>();
	const syntaxColors = ViewPlugin.define(
		(view) =>
		{
			const recolorView = () =>
			{
				view.dispatch(
					{
						effects: recolor.of(null),
					},
				);
			};
			recolorViews.add(recolorView);
			const unsubscribe = subscribeHighlighter(recolorView);
			const name = languageName(view.state);
			if (name !== undefined) void requestLanguage(name);
			return {
				marks: tokenMarks(view, theme),
				update(update: ViewUpdate)
				{
					const recolored = update.transactions.some(({effects}) =>
						effects.some((effect) => effect.is(recolor)),
					);
					if (update.docChanged || recolored) this.marks = tokenMarks(update.view, theme);
				},
				destroy()
				{
					recolorViews.delete(recolorView);
					unsubscribe();
				},
			};
		},
		{
			decorations: ({marks}) => marks,
		},
	);
	return {
		extensions: [darkTheme, syntaxColors],
		setTheme: (next) =>
		{
			if (next === theme) return;
			theme = next;
			for (const recolorView of recolorViews) recolorView();
		},
	};
}

/** CodeMirror extensions that draw MDXEditor's code blocks in the chosen dark code theme while the app is dark. */
export function useCodeBlockTheme(): Extension[]
{
	const {dark} = useCodeThemes();
	const [{extensions, setTheme}] = useState(() => createCodeBlockTheme(dark));
	useEffect(() =>
	{
		setTheme(dark);
	}, [setTheme, dark]);
	return extensions;
}
