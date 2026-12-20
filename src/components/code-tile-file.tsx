import type {FileOptions} from "@pierre/diffs/react";
import {File} from "@pierre/diffs/react";
import {type ReactNode, useMemo, useState} from "react";

import {useCodeThemes} from "../hooks/use-code-themes";
import {CODE_TILE_CSS, normalizeTileCode} from "../lib/code-tile";
import {tileLanguage} from "../lib/code-tile-language";
import {useResolvedTheme} from "./theme-context";

/**
 * The code tile's pierre `File` (upstream `el`'s `Qa`), loaded lazily by `CodeTile`. File mounts an empty
 * diffs-container shadow root and fills it only once highlighted, so the `held` text stays before it until File
 * first reports a render; otherwise find (and anything reading the page's text) sees nothing in between.
 */
export function CodeTileFile({code, lang, held}: {code: string; lang: string; held: ReactNode})
{
	const [rendered, setRendered] = useState(false);
	const themeType = useResolvedTheme();
	const theme = useCodeThemes();
	const language = tileLanguage(lang);
	const file = useMemo(
		() => (
		{
			name: "cmd",
			contents: normalizeTileCode(code),
			lang: language,
			cacheKey: `bashtool:${language}:${code}`,
		}),
		[code, language],
	);
	const options = useMemo<FileOptions<undefined, undefined>>(
		() => (
		{
			theme,
			themeType,
			disableFileHeader: true,
			disableLineNumbers: true,
			overflow: "wrap",
			unsafeCSS: CODE_TILE_CSS,
			onPostRender: (_node, _instance, phase) =>
			{
				if (phase !== "unmount") setRendered(true);
			},
		}),
		[theme, themeType],
	);
	return (
		<>
			{rendered ? null : held}
			<File file={file} options={options} disableWorkerPool />
		</>
	);
}
