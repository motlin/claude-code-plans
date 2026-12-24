import type {ThemeRegistration} from "@shikijs/core";
import type {CodeThemeId} from "./code-themes";

/*
 * Upstream's `completeCodeTheme` (c9668703f): colours and token rules merged
 * over a theme as it loads. Two layers, in order: base fixes that bring older
 * bundled Shiki themes up to their newer releases, then completions for keys
 * the themes leave out. Upstream's entries for themes the local picker does
 * not offer (GitHub high contrast, Rosé Pine Moon) are left out.
 */

type TokenRule = NonNullable<ThemeRegistration["tokenColors"]>[number];

interface CodeThemeCompletion
{
	bg?: string;
	fg?: string;
	colors?: Record<string, string>;
	tokenColors?: TokenRule[];
}

const ANSI_NAMES = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"] as const;

/** Upstream's `n`: the 16 `terminal.ansi*` keys from two space-separated lists of eight. */
function ansi(normal: string, bright: string): Record<string, string>
{
	return Object.fromEntries(
		[normal, bright].flatMap((list, index) =>
			list.split(" ").map((color, i) => [`terminal.ansi${index === 0 ? "" : "Bright"}${ANSI_NAMES[i]}`, color]),
		),
	);
}

/** Upstream's `r`. */
function terminalSelection(color: string): Record<string, string>
{
	return {
		"terminal.selectionBackground": color,
	};
}

/** Upstream's `i`. */
function terminalFind(background: string, foreground: string): Record<string, string>
{
	return {
		"terminal.findMatchBackground": background,
		"terminal.findMatchForeground": foreground,
	};
}

/** Upstream's `e`: `editorBracketHighlight.foreground1`, `2`, … in nesting order. */
function brackets(...colors: string[]): Record<string, string>
{
	return Object.fromEntries(colors.map((color, index) => [`editorBracketHighlight.foreground${index + 1}`, color]));
}

/** Upstream's `a`. */
function rule(foreground: string, ...scope: string[]): TokenRule
{
	return {
		scope,
		settings:
		{
			foreground,
		},
	};
}

/** Upstream's `o`: the Markdown scope named after the font style it draws. */
function markupStyle(fontStyle: "bold" | "strikethrough"): TokenRule
{
	return {
		scope: `markup.${fontStyle}`,
		settings:
		{
			fontStyle,
		},
	};
}

/** Upstream's `x`: the token rules of GitHub's newer Primer themes. */
function githubRefresh(
	foreground: string,
	comment: string,
	supportFunction: string,
	log:
	{
		debug: string;
		warning: string;
		error: string;
	},
): TokenRule[]
{
	return [
		rule(comment, "comment", "punctuation.definition.comment", "string.comment"),
		rule(
			foreground,
			"entity.name.constant",
			"meta.export.default",
			"variable.parameter.function",
			"meta.jsx.children",
			"meta.block",
			"meta.tag.attributes",
			"meta.object.member",
			"meta.embedded.expression",
			"storage.modifier.package",
			"storage.modifier.import",
			"storage.type.java",
			"variable.other",
			"markup.italic",
			"markup.bold",
			"support.constant.property-value.css",
			"constant.other.color",
			"support.constant.color",
			"log.info",
		),
		rule(supportFunction, "support.function"),
		rule(log.debug, "entity.name.tag.wildcard", "log.debug"),
		rule(log.warning, "log.warning"),
		rule(log.error, "log.error"),
	];
}

const VSCODE_DARK_BRACKETS = brackets("#FFD700", "#DA70D6", "#179FFF");
const VSCODE_LIGHT_BRACKETS = brackets("#0431FA", "#319331", "#7B3814");

const MARKDOWN_LIST = "punctuation.definition.list.begin.markdown";
const MARKDOWN_INLINE_CODE = "markup.inline.raw.string.markdown";
const MARKDOWN_REFERENCE_LINK = "constant.other.reference.link.markdown";
const MARKDOWN_LINK = "markup.underline.link.markdown";
const MARKDOWN_QUOTE = "markup.quote.markdown";
const INVALID_JSON = "source.json invalid.illegal";
const DIFF_INSERTED = "markup.inserted.diff";
const DIFF_DELETED = "markup.deleted.diff";
const CSS_VARIABLES = ["variable.css", "variable.argument.css", "variable.scss"];
const SUPPORT_CONSTANTS = [
	"support.constant.property-value",
	"support.constant.color",
	"support.constant.font-name",
	"support.constant.media",
	"constant.other.color",
];
const EMBEDDED_PUNCTUATION = [
	"punctuation.section.embedded.begin.tsx",
	"punctuation.section.embedded.begin.js",
	"punctuation.section.embedded.end.tsx",
	"punctuation.section.embedded.end.js",
];
const LANGUAGE_CONSTANTS = [
	"variable.language.self",
	"variable.language.special.self",
	"variable.other.enummember",
	"constant.other.caps",
	"constant.character.entity",
];

/** Upstream's `S`: Catppuccin's Haskell rules, with each flavour's colour. */
const CATPPUCCIN_HASKELL: ReadonlyArray<
{
	latte: string;
	mocha: string;
	fontStyle?: string;
	scope: string[];
}> = [
	{
		latte: "#1e66f5",
		mocha: "#89b4fa",
		fontStyle: "",
		scope: [
			"constant.other.haskell",
			"constant.language.unit.haskell punctuation",
			"constant.language.unit.unboxed.haskell punctuation",
		],
	},
	{
		latte: "#df8e1d",
		mocha: "#f9e2af",
		fontStyle: "italic",
		scope: ["storage.type.haskell"],
	},
	{
		latte: "#df8e1d",
		mocha: "#f9e2af",
		fontStyle: "",
		scope: [
			"support.constant.unit.haskell punctuation",
			"support.constant.unit.haskell keyword.operator.hash",
			"support.constant.unit.unboxed.haskell punctuation",
			"support.constant.unit.unboxed.haskell keyword.operator.hash",
		],
	},
	{
		latte: "#e64553",
		mocha: "#eba0ac",
		fontStyle: "",
		scope: ["variable.other.generic-type.haskell"],
	},
	{
		latte: "#d20f39",
		mocha: "#f38ba8",
		scope: [
			"keyword.other.default.haskell",
			"keyword.other.role.nominal.haskell",
			"keyword.other.role.representational.haskell",
			"keyword.other.role.phantom.haskell",
			"keyword.other.preprocessor.extension.haskell",
			"keyword.operator.lambda.haskell",
			"keyword.operator.pipe.haskell",
			"keyword.operator.double-dot.haskell",
			"variable.other.member.wildcard.haskell",
		],
	},
	{
		latte: "#dc8a78",
		mocha: "#f5e0dc",
		scope: [
			"keyword.other.preprocessor.haskell",
			"keyword.other.preprocessor.pragma.haskell",
			"source.haskell meta.preprocessor.c",
			"source.haskell meta.preprocessor.c punctuation.definition.preprocessor.c",
		],
	},
	{
		latte: "#7c7f93",
		mocha: "#9399b2",
		scope: ["meta.preprocessor.haskell"],
	},
	{
		latte: "#7287fd",
		mocha: "#b4befe",
		fontStyle: "italic",
		scope: ["variable.other.member.haskell", "variable.other.member.definition.haskell"],
	},
	{
		latte: "#179299",
		mocha: "#94e2d5",
		scope: ["string.quoted.single.haskell", "string.quoted.single.haskell punctuation.definition.string"],
	},
	{
		latte: "#179299",
		mocha: "#94e2d5",
		fontStyle: "",
		scope: [
			"storage.type.operator.haskell",
			"storage.type.operator.infix.haskell",
			"entity.name.function.infix.haskell",
			"punctuation.backtick.haskell",
			"support.constant.tuple.haskell",
			"support.constant.tuple.unboxed.haskell",
		],
	},
	{
		latte: "#7c7f93",
		mocha: "#9399b2",
		fontStyle: "",
		scope: [
			"meta.type-application keyword.operator.prefix.at.haskell",
			"keyword.operator.infix.tight.at.haskell",
			"keyword.operator.prefix.tilde.haskell",
			"keyword.operator.prefix.bang.haskell",
			"keyword.operator.double-colon.haskell",
			"keyword.operator.big-arrow.haskell",
			"meta.function.type-declaration keyword.operator.period.haskell",
			"meta.type-declaration keyword.operator.period.haskell",
			"meta.declaration.type keyword.operator.period.haskell",
		],
	},
	{
		latte: "#ea76cb",
		mocha: "#f5c2e7",
		scope: [
			"keyword.operator.prefix.dollar.haskell",
			"keyword.operator.quasi-quotation.begin.haskell",
			"keyword.operator.quasi-quotation.end.haskell",
		],
	},
	{
		latte: "#fe640b",
		mocha: "#fab387",
		scope: ["keyword.operator.prefix.minus.haskell"],
	},
];

function catppuccinHaskell(flavour: "latte" | "mocha"): TokenRule[]
{
	return CATPPUCCIN_HASKELL.map(({[flavour]: foreground, fontStyle, scope}) => (
	{
		scope,
		settings:
		{
			foreground,
			...(fontStyle !== undefined &&
			{
				fontStyle,
			}),
		},
	}));
}

/** Upstream's `C`. */
const CODE_THEME_BASE_FIXES: Partial<Record<CodeThemeId, CodeThemeCompletion>> =
{
	"github-dark-dimmed":
	{
		colors:
		{
			"editor.background": "#212830",
			"editor.findMatchForeground": "#f0f6fc",
			"editor.findMatchHighlightBackground": "#eac55f33",
			"editor.foreground": "#d1d7e0",
			"editor.lineHighlightBackground": "#262c36",
			"editor.selectionBackground": "#4184e466",
			"editor.selectionHighlightBackground": "#57ab5a1a",
			"editorBracketMatch.background": "#57ab5a1a",
			"editorBracketMatch.border": "#57ab5acc",
			"editorIndentGuide.activeBackground": "#d1d7e03d",
			"editorIndentGuide.background": "#d1d7e01f",
			"editorLineNumber.activeForeground": "#d1d7e0",
			"editorLineNumber.foreground": "#9198a1",
			"editorWhitespace.foreground": "#d1d7e066",
			"editorWidget.background": "#2a313c",
			"input.background": "#212830",
			"input.border": "#3d444d",
			"input.foreground": "#d1d7e0",
			"terminal.ansiBlack": "#656c76",
			"terminal.ansiBrightBlack": "#9198a1",
			"terminal.ansiBrightWhite": "#d1d7e0",
			"terminal.ansiWhite": "#b7bdc8",
			"terminal.foreground": "#d1d7e0",
		},
		tokenColors: githubRefresh(
			"#d1d7e0",
			"#9198a1",
			"#dcbdfb",
			{
				debug: "#6cb6ff",
				warning: "#f69d50",
				error: "#ff938a",
			},
		),
	},
	"one-dark-pro":
	{
		tokenColors: [
			rule("#c678dd", "keyword.operator.wordlike", "keyword.operator.wordlike keyword.operator"),
			rule("#e5c07b", "markup.changed.git-commit"),
			rule("#98c379", "markup.inserted.git-commit"),
			rule(
				"#e06c75",
				"markup.deleted.git-commit",
				"invalid.deprecated.line-too-long.git-commit",
				"invalid.illegal.line-too-long.git-commit",
			),
		],
	},
	"catppuccin-latte":
	{
		tokenColors: catppuccinHaskell("latte"),
	},
	"catppuccin-mocha":
	{
		tokenColors: catppuccinHaskell("mocha"),
	},
	"ayu-dark":
	{
		colors:
		{
			"gitDecoration.conflictingResourceForeground": "#d95757",
		},
		tokenColors: [rule("#d2a6ff", "meta.diff", "meta.diff.header")],
	},
};

/** Upstream's `w`. */
const CODE_THEME_COMPLETIONS: Partial<Record<CodeThemeId, CodeThemeCompletion>> =
{
	"github-light":
	{
		tokenColors: [rule("#d73a49", ...EMBEDDED_PUNCTUATION)],
	},
	"github-dark":
	{
		colors:
		{
			"editor.findMatchBackground": "#ffd33d33",
			"terminal.findMatchBackground": "#ffd33d44",
		},
		tokenColors: [rule("#f97583", ...EMBEDDED_PUNCTUATION)],
	},
	"vscode-light":
	{
		colors:
		{
			...VSCODE_LIGHT_BRACKETS,
			"editor.selectionBackground": "#0069cc2e",
		},
	},
	"vscode-dark":
	{
		colors:
		{
			...VSCODE_DARK_BRACKETS,
			"editor.selectionBackground": "#3fc8ff38",
			"editor.selectionHighlightBackground": "#27678240",
		},
	},
	"one-dark-pro":
	{
		colors:
		{
			"editor.findMatchBackground": "#d19a662d",
			"editor.findMatchForeground": "#d7dae0",
			"editor.findMatchHighlightBackground": "#ffffff15",
			"editor.findMatchHighlightForeground": "#d7dae0",
			"terminal.findMatchBackground": "#d19a6644",
		},
		tokenColors: [
			markupStyle("strikethrough"),
			markupStyle("bold"),
			rule("#56b6c2", "support.type.exception"),
			rule("#e5c07b", "support.type.graphql", "support.type.builtin.graphql", "support.type.enum.graphql"),
			rule("#d19a66", "support.constant.color"),
		],
	},
	"one-light":
	{
		colors:
		{
			...brackets("#986801", "#a626a4", "#0184bc"),
			"editor.selectionBackground": "#07071216",
			...terminalSelection("#07071227"),
			...ansi(
				"#383a42 #e45649 #50a14f #986801 #4078f2 #a626a4 #0184bc #696c77",
				"#626772 #e45649 #50a14f #986801 #4078f2 #a626a4 #0184bc #8f9096",
			),
		},
		tokenColors: [
			markupStyle("strikethrough"),
			rule("#50a14f", MARKDOWN_INLINE_CODE),
			rule("#e45649", MARKDOWN_LIST),
		],
	},
	dracula:
	{
		colors:
		{
			"editor.findMatchBackground": "#ffb86c59",
			"editor.findMatchHighlightBackground": "#ffffff38",
			"terminal.findMatchBackground": "#ffb86c80",
			"editor.lineHighlightBackground": "#44475a4a",
			"editor.selectionBackground": "#c3cbfe2e",
		},
		tokenColors: [markupStyle("strikethrough"), rule("#8be9fd", MARKDOWN_LIST)],
	},
	"dracula-soft":
	{
		colors:
		{
			"editor.findMatchBackground": "#ffb86c59",
			"editor.findMatchHighlightBackground": "#ffffff38",
			"terminal.findMatchBackground": "#ffb86c80",
			"editor.lineHighlightBackground": "#44475a4a",
			"editor.selectionBackground": "#c3cbfe2e",
		},
		tokenColors: [markupStyle("strikethrough"), rule("#97e1f1", MARKDOWN_LIST)],
	},
	"catppuccin-latte":
	{
		colors:
		{
			"editor.findMatchBackground": "#8839ef",
			"editor.findMatchForeground": "#eff1f5",
			...terminalFind("#e6adbd", "#4c4f69"),
			"terminalCursor.foreground": "#4c4f69",
		},
		tokenColors: [
			rule("#d20f39", INVALID_JSON, "variable.language"),
			rule("#fe640b", ...SUPPORT_CONSTANTS, "constant.other.caps"),
		],
	},
	"catppuccin-mocha":
	{
		colors:
		{
			"editor.findMatchBackground": "#cba6f7",
			"editor.findMatchForeground": "#1e1e2e",
			...terminalFind("#5e3f53", "#cdd6f4"),
		},
		tokenColors: [
			rule("#f38ba8", INVALID_JSON, "variable.language"),
			rule("#fab387", ...SUPPORT_CONSTANTS, "constant.other.caps"),
		],
	},
	nord:
	{
		colors:
		{
			"editor.findMatchBackground": "#88c0d030",
			"terminal.findMatchBackground": "#88c0d066",
			"editor.selectionBackground": "#7281a040",
			"editor.selectionHighlightBackground": "#7281a040",
			...terminalSelection("#7281a048"),
		},
		tokenColors: [
			markupStyle("strikethrough"),
			rule("#8fbcbb", "entity.name.type"),
			rule("#88c0d0", ...CSS_VARIABLES),
			rule("#81a1c1", "constant.other.caps"),
		],
	},
	"solarized-dark":
	{
		colors:
		{
			"editor.findMatchHighlightBackground": "#ffd5002e",
			"editor.findMatchHighlightForeground": "#eee8d5",
			"editor.selectionBackground": "#ffdc8427",
		},
		tokenColors: [rule("#268bd2", ...CSS_VARIABLES), rule("#2aa198", MARKDOWN_LINK)],
	},
	"solarized-light":
	{
		colors:
		{
			...brackets("#b58900", "#d33682", "#6c71c4"),
			"editor.findMatchHighlightBackground": "#ffd50040",
			"editor.findMatchHighlightForeground": "#073642",
			"editor.selectionHighlightBackground": "#0073e61a",
			"editor.selectionBackground": "#0e170410",
			...terminalSelection("#0e170429"),
		},
		tokenColors: [rule("#268bd2", ...CSS_VARIABLES), rule("#2aa198", MARKDOWN_LINK)],
	},
	"vitesse-dark":
	{
		colors:
		{
			...terminalSelection("#eeeeee23"),
			"terminal.findMatchBackground": "#e6cc7755",
		},
		tokenColors: [markupStyle("strikethrough"), rule("#4d9375", MARKDOWN_INLINE_CODE)],
	},
	"vitesse-light":
	{
		colors:
		{
			...terminalSelection("#2222222c"),
			"terminal.findMatchBackground": "#e6cc77aa",
		},
		tokenColors: [markupStyle("strikethrough"), rule("#1c6b48", MARKDOWN_INLINE_CODE)],
	},
	"min-dark":
	{
		colors:
		{
			...brackets("#ff9800", "#f97583", "#79b8ff"),
			"editor.findMatchHighlightBackground": "#ffd5001a",
			"editor.selectionHighlightBackground": "#0099ff24",
			...ansi(
				"#444444 #ea4a5a #34d058 #ffea7f #2188ff #b392f0 #39c5cf #d1d5da",
				"#5c5c5c #f97583 #85e89d #ffea7f #79b8ff #b392f0 #56d4dd #fafbfc",
			),
			"editor.foreground": "#bbbbbb",
			"editor.lineHighlightBackground": "#ffffff13",
			"editor.selectionBackground": "#3097fd66",
		},
		tokenColors: [
			markupStyle("strikethrough"),
			rule("#79b8ff", DIFF_INSERTED, MARKDOWN_REFERENCE_LINK, ...LANGUAGE_CONSTANTS),
			rule("#f97583", DIFF_DELETED, ...EMBEDDED_PUNCTUATION, INVALID_JSON),
			rule("#ff7a84", MARKDOWN_LIST),
			rule("#f8f8f8", "constant.other.color"),
		],
	},
	"min-light":
	{
		colors:
		{
			...VSCODE_LIGHT_BRACKETS,
			"editor.lineHighlightBackground": "#0000000d",
			"editor.selectionBackground": "#007fff35",
			"terminal.selectionBackground": "#007fff52",
			"editorIndentGuide.activeBackground": "#33333333",
			"terminal.ansiBlue": "#1976d2",
		},
		tokenColors: [
			markupStyle("strikethrough"),
			rule("#757575", "comment", "string.quoted.docstring.multi"),
			rule("#22863a", DIFF_INSERTED),
			rule("#d32f2f", DIFF_DELETED, MARKDOWN_REFERENCE_LINK, ...EMBEDDED_PUNCTUATION, INVALID_JSON),
			rule("#6f42c1", MARKDOWN_LIST),
			rule("#1976d2", ...LANGUAGE_CONSTANTS, "constant.other.color"),
		],
	},
	monokai:
	{
		colors:
		{
			...brackets("#fd971f", "#ae81ff", "#66d9ef"),
			"editor.selectionBackground": "#878b912f",
			"editor.selectionHighlightBackground": "#575b6128",
			"editorBracketMatch.background": "#575b6180",
			"terminal.selectionBackground": "#878b9180",
		},
	},
	"tokyo-night":
	{
		colors: terminalSelection("#515c7e65"),
		tokenColors: [markupStyle("strikethrough")],
	},
	"night-owl":
	{
		colors:
		{
			...brackets("#f78c6c", "#c792ea", "#7fdbca"),
			"editor.selectionBackground": "#8acbff34",
		},
		tokenColors: [markupStyle("strikethrough"), rule("#ffcb8b", "entity.name.type")],
	},
	"rose-pine":
	{
		colors:
		{
			...brackets("#eb6f92", "#f6c177", "#9ccfd8"),
			...terminalSelection("#6e6a8650"),
		},
		tokenColors: [
			markupStyle("strikethrough"),
			rule("#908caa", MARKDOWN_QUOTE),
			rule("#9ccfd8", MARKDOWN_INLINE_CODE),
			rule("#31748f", MARKDOWN_LINK),
		],
	},
	"rose-pine-dawn":
	{
		colors:
		{
			"editor.findMatchBackground": "#ea9d34",
			"editor.findMatchBorder": "#575279",
			"editor.findMatchForeground": "#191724",
			...terminalFind("#ea9d3470", "#575279"),
			...brackets("#b4637a", "#9e6303", "#417f8a"),
			...terminalSelection("#6e6a8644"),
			"editor.findMatchHighlightForeground": "#575279",
			"terminalCursor.foreground": "#575279",
			"terminalCursor.background": "#faf4ed",
		},
		tokenColors: [
			markupStyle("strikethrough"),
			rule("#797593", MARKDOWN_QUOTE),
			rule("#56949f", MARKDOWN_INLINE_CODE),
			rule("#286983", MARKDOWN_LINK),
		],
	},
	"ayu-dark":
	{
		colors: brackets("#f29668", "#d2a6ff", "#95e6cb"),
		bg: "#10141c",
		fg: "#bfbdb6",
		tokenColors: [markupStyle("strikethrough")],
	},
	"slack-dark":
	{
		colors:
		{
			...VSCODE_DARK_BRACKETS,
			...ansi(
				"#000000 #cd3131 #0dbc79 #e5e510 #2472c8 #bc3fbc #11a8cd #e5e5e5",
				"#666666 #f14c4c #23d18b #f5f543 #3b8eea #d670d6 #29b8db #e5e5e5",
			),
			"editor.selectionBackground": "#2c95fd41",
			"terminal.selectionBackground": "#2c95fd64",
		},
		tokenColors: [
			markupStyle("strikethrough"),
			rule("#6a9955", MARKDOWN_QUOTE),
			rule("#ce9178", MARKDOWN_REFERENCE_LINK),
			rule("#569cd6", "constant.other.caps"),
		],
	},
	"slack-ochin":
	{
		colors:
		{
			...brackets("#924205", "#b02767", "#0460b1"),
			"editor.selectionBackground": "#0078f251",
		},
		tokenColors: [
			markupStyle("strikethrough"),
			rule("#00820f", DIFF_INSERTED),
			rule("#e53935", DIFF_DELETED),
			rule("#7b30d0", ...EMBEDDED_PUNCTUATION),
		],
	},
};

/** Upstream's `T`: the completion's colours over the theme's, its token rules after them, and its other keys on top. */
function merge(theme: ThemeRegistration, completion: CodeThemeCompletion | undefined): ThemeRegistration
{
	if (completion === undefined) return theme;
	const {colors, tokenColors, ...rest} = completion;
	return {
		...theme,
		...rest,
		colors:
		{
			...theme.colors,
			...colors,
		},
		...(tokenColors !== undefined &&
		{
			tokenColors: [...(theme.tokenColors ?? []), ...tokenColors],
		}),
	};
}

/** Upstream's `completeCodeTheme`: the theme with its base fixes, then its completion, merged over. */
export function completeCodeTheme(id: CodeThemeId, theme: ThemeRegistration): ThemeRegistration
{
	return merge(merge(theme, CODE_THEME_BASE_FIXES[id]), CODE_THEME_COMPLETIONS[id]);
}
