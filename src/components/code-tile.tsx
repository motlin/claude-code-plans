import {type CSSProperties, lazy, type ReactNode, Suspense} from "react";
import {CODE_CARD_BG_FALLBACK, useCodeThemeBackground, useCodeThemeVars} from "../hooks/use-code-theme-background";
import {normalizeTileCode} from "../lib/code-tile";
import {hasRtlText, pageIsRtl} from "../lib/page-direction";
import {useToolOutputScroll} from "./tool-renderers/tool-output-scroll";

const CodeTileFile = lazy(async () =>
	import("./code-tile-file").then((module) => (
	{
		default: module.CodeTileFile,
	})),
);

/** Read by CODE_TILE_CSS: each line takes its direction from its own text. */
const PLAINTEXT_LINES =
{
	"--epitaxy-file-line-bidi": "plaintext",
} as CSSProperties;

/**
 * Upstream c2479da9f `O`: on a right-to-left page, a prose File stays left-to-right, unless it is markdown holding
 * right-to-left text, whose lines each take their own direction. A leading byte order mark is not such text.
 */
function ProseDirection({code, lang, children}: {code: string; lang: string; children: ReactNode})
{
	if (!pageIsRtl()) return <>{children}</>;
	const markdown = lang === "markdown" || lang === "mdx";
	return markdown && hasRtlText(code.replace(/^\uFEFF/u, "")) ? (
		<div style={PLAINTEXT_LINES}>{children}</div>
	) : (
		<div dir="ltr">{children}</div>
	);
}

/**
 * Upstream `el`: a headerless, unnumbered, wrapping pierre `File` on the code theme's background, with an
 * optional `leading` element before it and an `action` after it. Always left-to-right unless `prose`.
 * Until pierre loads and File first renders, the plain normalized text holds the File's place (upstream `held`).
 */
export function CodeTile({
	code,
	lang,
	leading,
	action,
	codeFrame,
	prose = false,
}: {
	code: string;
	lang: string;
	leading?: ReactNode;
	action?: ReactNode;
	/** Wraps the File column's contents, as upstream's `codeFrame` (the Bash card's long-command scroller). */
	codeFrame?: ((file: ReactNode) => ReactNode) | undefined;
	prose?: boolean;
})
{
	const background = useCodeThemeBackground(CODE_CARD_BG_FALLBACK);
	const themeVars = useCodeThemeVars();
	const held = <span className="whitespace-pre-wrap break-words">{normalizeTileCode(code)}</span>;
	const tile = (
		<Suspense fallback={held}>
			<CodeTileFile code={code} lang={lang} held={held} look="card" />
		</Suspense>
	);
	const file = prose ? (
		<ProseDirection code={code} lang={lang}>
			{tile}
		</ProseDirection>
	) : (
		tile
	);
	return (
		<div
			dir={prose ? undefined : "ltr"}
			className="epitaxy-diff epitaxy-code-card rounded-lg flex overflow-clip px-md py-xs text-code"
			style={
			{
				...themeVars,
				// Upstream c76aec83a `x`: a code fence ground's --code-fence-bg overrides the theme background.
				background: `var(--code-fence-bg, ${background})`,
			}}
		>
			{leading}
			<div className="min-w-0 flex-1">{codeFrame ? codeFrame(file) : file}</div>
			{action ? <div className="flex h-[1lh] shrink-0 items-center gap-1">{action}</div> : null}
		</div>
	);
}

/**
 * Upstream c3fef5c6f `mG`'s command tile: a headerless, unnumbered, wrapping pierre `File` in a fence, with no prompt.
 * The held text takes the File's own padding (block pad-md + pad-xs, inline pad-lg + 1ch), so the swap moves nothing.
 * `action` is a local extra, positioned over the tile.
 */
export function FenceTile({code, lang, action}: {code: string; lang: string; action?: ReactNode})
{
	const background = useCodeThemeBackground(CODE_CARD_BG_FALLBACK);
	const themeVars = useCodeThemeVars();
	const held = (
		<div className="text-code whitespace-pre-wrap break-words px-[calc(var(--cds-pad-lg)+1ch)] py-[calc(var(--cds-pad-md)+var(--cds-pad-xs))]">
			{normalizeTileCode(code)}
		</div>
	);
	return (
		<div
			dir="ltr"
			className="relative epitaxy-diff epitaxy-fence rounded-lg overflow-clip"
			style={
			{
				...themeVars,
				background: `var(--code-fence-bg, ${background})`,
			}}
		>
			<Suspense fallback={held}>
				<CodeTileFile code={code} lang={lang} held={held} look="fence" />
			</Suspense>
			{action}
		</div>
	);
}

/** Upstream `_v`'s scroll region: a keyboard-focusable "Command" group. */
const COMMAND_FRAME_REGION =
{
	tabIndex: 0,
	role: "group",
	"aria-label": "Command",
} as const;

/**
 * Upstream `_v` (`Z slot="bash-command"`): a keyboard-focusable "Command" group that scrolls a long command
 * inside 10.5 code lines (upstream `max-h-[calc(var(--cds-leading-code)*10.5)]`, on CODE_TILE_CSS's leading).
 */
export function CommandFrame({children}: {children: ReactNode})
{
	const scroll = useToolOutputScroll("bash-command");
	return (
		<div
			{...COMMAND_FRAME_REGION}
			{...scroll}
			className="max-h-[calc(var(--code-leading,var(--upstream-leading-code))*10.5)] overflow-y-auto"
		>
			{children}
		</div>
	);
}

/** Upstream `tl`: a command in the code tile behind a `$ ` prompt gutter (`> ` for PowerShell). */
export function CommandCodeTile({
	command,
	lang = "bash",
	action,
	codeFrame,
}: {
	command: string;
	lang?: string;
	action?: ReactNode;
	codeFrame?: ((file: ReactNode) => ReactNode) | undefined;
})
{
	const leading = (
		<span aria-hidden="true" data-find-omitted="" className="select-none text-secondary">
			{lang === "powershell" ? ">" : "$"}
			{" "}
		</span>
	);
	return <CodeTile code={command} lang={lang} leading={leading} action={action} codeFrame={codeFrame} />;
}
