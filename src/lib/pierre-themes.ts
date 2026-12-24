import type {ThemeRegistration} from "@shikijs/core";

type PierreTheme = (typeof import("@pierre/theme/pierre-light"))["default"];

/** The editor and terminal colours upstream's @pierre/theming (cfe021943 `h()`) puts under Pierre Light's own. */
const PIERRE_LIGHT_DEFAULTS: Record<string, string> =
{
	"editorBracketHighlight.foreground1": "#90720f",
	"editorBracketHighlight.foreground2": "#d32a61",
	"editorBracketHighlight.foreground3": "#0a80a1",
	"editorBracketMatch.background": "#18a46c40",
	"editorBracketMatch.border": "#18a46c",
	"editor.selectionHighlightBackground": "#18a46c40",
	"editor.findMatchBackground": "#97c4ff",
	"editor.findMatchForeground": "#0a0a0a",
	"editor.findMatchHighlightBackground": "#ffde80",
	"editor.findMatchHighlightForeground": "#0a0a0a",
};

/** The same for Pierre Dark. */
const PIERRE_DARK_DEFAULTS: Record<string, string> =
{
	"editorBracketHighlight.foreground1": "#ffd452",
	"editorBracketHighlight.foreground2": "#ff678d",
	"editorBracketHighlight.foreground3": "#08c0ef",
	"editorBracketMatch.background": "#07c48040",
	"editorBracketMatch.border": "#07c48099",
	"editor.selectionHighlightBackground": "#07c48040",
	"editor.findMatchBackground": "#97c4ff",
	"editor.findMatchForeground": "#0a0a0a",
	"editor.findMatchHighlightBackground": "#ffde8040",
	"terminal.findMatchBackground": "#97c4ff80",
	"terminal.findMatchForeground": "#fafafa",
};

/**
 * Fills a Pierre theme as upstream does: `defaults` under its colours, and bold and strikethrough markdown
 * rules ahead of its own, so the theme wins both.
 *
 * Pierre's themes are deeply readonly, so Shiki's registration type rejects their `tokenColors`; their
 * `semanticTokenColors` (which Shiki never reads) also nest records where Shiki's type admits only strings.
 */
function pierreTheme(
	{semanticTokenColors: _semanticTokenColors, ...theme}: PierreTheme,
	defaults: Record<string, string>,
): ThemeRegistration
{
	return {
		...theme,
		colors:
		{
			...defaults,
			...theme.colors,
		},
		tokenColors: [
			{
				scope: "markup.bold",
				settings:
				{
					fontStyle: "bold",
				},
			},
			{
				scope: "markup.strikethrough",
				settings:
				{
					fontStyle: "strikethrough",
				},
			},
			...theme.tokenColors,
		],
	};
}

export async function loadPierreLight(): Promise<ThemeRegistration>
{
	const {default: theme} = await import("@pierre/theme/pierre-light");
	return pierreTheme(theme, PIERRE_LIGHT_DEFAULTS);
}

export async function loadPierreDark(): Promise<ThemeRegistration>
{
	const {default: theme} = await import("@pierre/theme/pierre-dark");
	return pierreTheme(theme, PIERRE_DARK_DEFAULTS);
}
