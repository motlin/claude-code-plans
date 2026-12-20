import type {CSSProperties} from "react";
import type {PaneKind} from "../../lib/pane-layout";

/** Upstream c03935b01 `vc` ({diff: "editor", file: "editor", terminal: "terminal"}): the tiles drawn on the code theme. */
const CODE_SURFACE_KINDS: ReadonlySet<PaneKind> = new Set<PaneKind>(["files", "changes", "terminal"]);

/** The tile ground before the code themes load: the code theme's background over the tile's `--cds-page-bg`. */
const PANE_GROUND =
	"light-dark(var(--code-theme-light-bg, var(--cds-page-bg)), var(--code-theme-dark-bg, var(--cds-page-bg)))";

/**
 * Upstream pane shell with `codeSurface` (read live 2026-12-19): the tile sits on surface-1 and makes that its
 * `--cds-page-bg`, so focus rings inset in the tile's ground; it paints the code theme's background (falling back to
 * that ground), hands it to the transcript content inside as `--epitaxy-transcript-surface`, so fence rings composite
 * over the editor colour, and fades scrollers into it. Until `--code-theme-bg` is published the variable is invalid
 * and consumers fall back to surface-1, as upstream's do.
 */
const CODE_SURFACE_STYLE =
{
	"--cds-page-bg": "var(--upstream-surface-1)",
	"--focus-shadow": "inset 0 0 0 1px var(--cds-page-bg), var(--focus-shadow-ring)",
	"--focus-shadow-danger": "inset 0 0 0 1px var(--cds-page-bg), var(--focus-shadow-danger-ring)",
	background: PANE_GROUND,
	"--epitaxy-transcript-surface": "var(--code-theme-bg)",
	"--scroll-fade-strip-color": PANE_GROUND,
} as const satisfies CSSProperties & Record<`--${string}`, string>;

/** The pane shell's surface class: upstream's code-surface tiles sit on surface-1, the rest on surface-2. */
export function paneGroundClass(kind: PaneKind): "bg-surface-1" | "bg-surface-2"
{
	return CODE_SURFACE_KINDS.has(kind) ? "bg-surface-1" : "bg-surface-2";
}

/**
 * The code-surface style for `kind`, followed by the loaded code-theme vars (upstream c4db265df's order: the
 * codeSurface pair, then the theme's `--code-theme-*` block), so `--code-theme-bg` resolves on the tile itself.
 * Other kinds stay unstyled.
 */
export function codeSurfaceStyle(
	kind: PaneKind,
	codeThemeVars?: Readonly<Record<string, string>>,
): CSSProperties | undefined
{
	if (!CODE_SURFACE_KINDS.has(kind)) return undefined;
	return codeThemeVars === undefined
		? CODE_SURFACE_STYLE
		:
			{
				...CODE_SURFACE_STYLE,
				...codeThemeVars,
			};
}
