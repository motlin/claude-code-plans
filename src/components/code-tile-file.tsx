import type {FileOptions} from "@pierre/diffs/react";
import {File} from "@pierre/diffs/react";
import {type ReactNode, useMemo, useState} from "react";

// Registers the code themes pierre highlights with: without them the tile stays blank.
import "./changes/diffs-config";
import {useCodeThemes} from "../hooks/use-code-themes";
import {CODE_TILE_CSS, FENCE_TILE_CSS, normalizeTileCode} from "../lib/code-tile";
import {tileLanguage} from "../lib/code-tile-language";
import {useResolvedTheme} from "./theme-context";

/** Each tile's injected CSS and highlight cache key prefix. */
const LOOKS =
{
	card:
	{
		css: CODE_TILE_CSS,
		cacheKeyPrefix: "bashtool",
	},
	fence:
	{
		css: FENCE_TILE_CSS,
		cacheKeyPrefix: "bashrun",
	},
} as const;

/**
 * The code tile's pierre `File` (upstream `el`'s `Qa`), loaded lazily by `CodeTile`. File mounts an empty
 * diffs-container shadow root and fills it only once highlighted, so the `held` text stays before it until File
 * first reports a render; otherwise find (and anything reading the page's text) sees nothing in between.
 */
export function CodeTileFile({
	code,
	lang,
	held,
	look,
}: {
	code: string;
	lang: string;
	held: ReactNode;
	look: keyof typeof LOOKS;
})
{
	const [rendered, setRendered] = useState(false);
	const themeType = useResolvedTheme();
	const theme = useCodeThemes();
	const language = tileLanguage(lang);
	const {css, cacheKeyPrefix} = LOOKS[look];
	const file = useMemo(
		() => (
		{
			name: "cmd",
			contents: normalizeTileCode(code),
			lang: language,
			cacheKey: `${cacheKeyPrefix}:${language}:${code}`,
		}),
		[code, language, cacheKeyPrefix],
	);
	const options = useMemo<FileOptions<undefined, undefined>>(
		() => (
		{
			theme,
			themeType,
			disableFileHeader: true,
			disableLineNumbers: true,
			overflow: "wrap",
			unsafeCSS: css,
			onPostRender: (_node, _instance, phase) =>
			{
				if (phase !== "unmount") setRendered(true);
			},
		}),
		[theme, themeType, css],
	);
	return (
		<>
			{rendered ? null : held}
			<File file={file} options={options} disableWorkerPool />
		</>
	);
}
