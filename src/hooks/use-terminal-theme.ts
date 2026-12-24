import type {ITheme} from "ghostty-web";
import {useEffect, useMemo, useState} from "react";
import {useSettings} from "../components/settings-context";
import {useResolvedTheme} from "../components/theme-context";
import {type CodeFontSize, type CodeThemeId, loadCodeTheme} from "../lib/code-themes";
import {terminalBaseFromCodeTheme, terminalFindingTheme, terminalThemeFromCodeTheme} from "../lib/terminal-theme";

type Mode = "light" | "dark";

export interface TerminalThemeState
{
	/** False until the stored setting and, in code-theme mode, the theme module have loaded. */
	ready: boolean;
	/** The page's resolved light or dark mode, which the scrollbar's colours follow under any theme. */
	mode: Mode;
	/** The code theme's terminal colours, or null to keep the Ghostty config's. */
	theme: ITheme | null;
	/** `theme` while the terminal's find bar has a current match; null whenever `theme` is. */
	finding: ITheme | null;
	/** Settings ▸ Code font size, which replaces the Ghostty font size; null keeps Ghostty's. */
	fontSize: CodeFontSize | null;
}

/** Upstream's `Ee` / `Te`: each mode's Claude theme, the base other themes merge over. */
const CLAUDE_THEMES =
{
	light: "claude-light",
	dark: "claude-dark",
} as const satisfies Record<Mode, CodeThemeId>;

interface MappedTheme
{
	theme: ITheme;
	finding: ITheme;
}

const mappedThemes = new Map<string, Promise<MappedTheme>>();

async function mappedTheme(mode: Mode, id: CodeThemeId): Promise<MappedTheme>
{
	const key = `${mode}:${id}`;
	let pending = mappedThemes.get(key);
	if (pending === undefined)
	{
		pending = Promise.all([loadCodeTheme(CLAUDE_THEMES[mode]), loadCodeTheme(id)]).then(([claude, codeTheme]) =>
		{
			const theme = terminalThemeFromCodeTheme(codeTheme, terminalBaseFromCodeTheme(claude));
			return {
				theme,
				finding: terminalFindingTheme(theme, codeTheme.colors ?? {}, claude.colors ?? {}),
			};
		});
		mappedThemes.set(key, pending);
	}
	return pending;
}

/**
 * The colours terminals are built with. By default they follow the code
 * theme for the page's resolved light/dark mode, like claude.ai/code;
 * Settings ▸ Terminal colors ▸ Ghostty keeps the local Ghostty palette.
 */
export function useTerminalTheme(): TerminalThemeState
{
	const {settings, loaded} = useSettings();
	const mode = useResolvedTheme();
	const id: CodeThemeId = mode === "dark" ? settings.codeThemeDark : settings.codeThemeLight;
	const followCodeTheme = settings.terminalAppearance === "code-theme";
	const [loadedTheme, setLoadedTheme] = useState<
		| (MappedTheme &
		  {
				id: CodeThemeId;
		  })
		| null
	>(null);

	useEffect(() =>
	{
		if (!loaded || !followCodeTheme) return undefined;
		let cancelled = false;
		void mappedTheme(mode, id).then((mapped) =>
		{
			if (!cancelled)
				setLoadedTheme(
					{
						id,
						...mapped,
					},
				);
		});
		return () =>
		{
			cancelled = true;
		};
	}, [mode, id, loaded, followCodeTheme]);

	const fontSize = settings.codeFontSize;
	return useMemo(() =>
	{
		if (!loaded)
			return {
				ready: false,
				mode,
				theme: null,
				finding: null,
				fontSize,
			};
		if (!followCodeTheme)
			return {
				ready: true,
				mode,
				theme: null,
				finding: null,
				fontSize,
			};
		if (loadedTheme?.id !== id)
			return {
				ready: false,
				mode,
				theme: null,
				finding: null,
				fontSize,
			};
		return {
			ready: true,
			mode,
			theme: loadedTheme.theme,
			finding: loadedTheme.finding,
			fontSize,
		};
	}, [loaded, followCodeTheme, loadedTheme, mode, id, fontSize]);
}
