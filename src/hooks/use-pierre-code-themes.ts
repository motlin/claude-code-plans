import {registerCustomTheme} from "@pierre/diffs";
import {claudeDark} from "../lib/claude-dark-theme";
import {claudeLight} from "../lib/claude-light-theme";
import {CodeThemeDarkSchema, CodeThemeLightSchema, type CodeThemePair, loadCodeTheme} from "../lib/code-themes";
import {useCodeThemes} from "./use-code-themes";

// Register our claude.ai code themes with the library's shared highlighter so
// every @pierre/diffs view (Changes pane, inline tool diffs, code tiles) highlights
// with the same Shiki themes as the transcript. Every other theme loads on first
// use, completed as code blocks have it; the library's own catalog would serve the
// bare Shiki theme.
registerCustomTheme("claude-light", async () => Promise.resolve(claudeLight));
registerCustomTheme("claude-dark", async () => Promise.resolve(claudeDark));
for (const id of [...CodeThemeLightSchema.options, ...CodeThemeDarkSchema.options])
{
	if (id !== "claude-light" && id !== "claude-dark")
	{
		registerCustomTheme(id, async () => loadCodeTheme(id));
	}
}

/**
 * `useCodeThemes` for a @pierre/diffs view. Pierre resolves a theme by its registered name and leaves the view
 * blank for one it does not know, so those views take the pair from here, where the names are registered.
 */
export function usePierreCodeThemes(): CodeThemePair
{
	return useCodeThemes();
}
