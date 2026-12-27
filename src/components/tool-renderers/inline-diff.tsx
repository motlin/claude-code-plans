import {type FileDiffMetadata, getSingularPatch} from "@pierre/diffs";
import {FileDiff} from "@pierre/diffs/react";
import type {FileDiffOptions} from "@pierre/diffs/react";
import {type CSSProperties, useMemo} from "react";
import {usePierreCodeThemes} from "../../hooks/use-pierre-code-themes";
import {codeLeadingPx, DEFAULT_CODE_FONT_SIZE, type CodeThemeId} from "../../lib/code-themes";
import {diffReserveRows, reservePx, textReserveRows} from "../../lib/diff-utils";
import {railsPostRender} from "../changes/diff-rails";
import {DIFFS_HOST_CLASS, INLINE_DIFFS_STYLE_OVERRIDES, diffsInjectedCss} from "../changes/diffs-config";
import {useSettings} from "../settings-context";
import {useResolvedTheme} from "../theme-context";
import {type InlineDiffSource, type InlineDiffView, useInlineDiffView} from "./inline-diff-view";
import {type PureSide, PureSideFile} from "./pure-side-diff";
import {TOO_LARGE_SIDE_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

interface InlineDiffLook
{
	excerpt?: boolean | undefined;
	tileGround?: string | undefined;
}

/**
 * A tool call's inline diff, rendered by `@pierre/diffs` like the Changes
 * pane, with upstream's inline options: unified, simple hunk separators,
 * wrapped lines and no file header (the tool card supplies its own).
 *
 * With the result's `patch` it draws the real hunks with the file's line
 * numbers; without one it diffs the input's strings with the numbers off, or
 * shows a lone side as upstream's pure-side view (`excerpt` hides its numbers),
 * or both sides apart when the edit is too large to diff.
 *
 * `language` highlights the code in that language instead of the one the file name implies.
 *
 * `tileGround` is the background of the code tile around it: the tile draws the ring, and the diff only paints that ground.
 *
 * Its rows' height is reserved up front, so the transcript doesn't jump when
 * pierre draws them after the row has been measured.
 */
export function InlineDiff({excerpt, tileGround, ...source}: InlineDiffSource & InlineDiffLook)
{
	const view = useInlineDiffView(source);
	return (
		<InlineDiffBody
			view={view}
			filePath={source.filePath}
			language={source.language}
			excerpt={excerpt}
			tileGround={tileGround}
		/>
	);
}

/** `InlineDiff` for a view its caller already chose. */
export function InlineDiffBody({
	view,
	filePath,
	excerpt = true,
	language,
	tileGround,
}: InlineDiffLook &
	Pick<InlineDiffSource, "filePath" | "language"> &
	{
		view: InlineDiffView;
	})
{
	const hostStyle = useMemo<DiffHostStyle | undefined>(
		() =>
			tileGround === undefined
				? undefined
				:
					{
						"--cds-filediff-bg": tileGround,
					},
		[tileGround],
	);
	if (view.kind === "tooLarge")
	{
		return (
			<TooLargeDiff
				path={filePath}
				removed={view.removed}
				added={view.added}
				language={language}
				hostStyle={hostStyle}
			/>
		);
	}
	if (view.kind === "pure")
	{
		return (
			<ReservedPureSideFile
				path={filePath}
				content={view.content}
				side={view.side}
				excerpt={excerpt}
				language={language}
				hostStyle={hostStyle}
			/>
		);
	}
	return <ReservedFileDiff fileDiff={view.fileDiff} disableLineNumbers={!view.numbered} hostStyle={hostStyle} />;
}

/** The tile's ground, which the diff host paints instead of the transcript's surface. */
interface DiffHostStyle extends CSSProperties
{
	"--cds-filediff-bg": string;
}

/** The code leading in px at the user's code font size, which every reserved row is tall. */
function useCodeLinePx(): number
{
	return codeLeadingPx(useSettings().settings.codeFontSize ?? DEFAULT_CODE_FONT_SIZE);
}

function ReservedFileDiff({
	fileDiff,
	disableLineNumbers,
	hostStyle,
}: {
	fileDiff: FileDiffMetadata;
	disableLineNumbers: boolean;
	hostStyle: DiffHostStyle | undefined;
})
{
	const linePx = useCodeLinePx();
	// Upstream's `epitaxy-diff` hook class carries Settings ▸ Code font size into the diff; the cds FileDiff
	// div (`Va`) inside it carries the host style. In a code tile the tile is the hook, and draws the one ring.
	return (
		<div
			className={hostStyle === undefined ? "epitaxy-diff" : "text-code text-primary font-normal"}
			style={
			{
				minHeight: reservePx(diffReserveRows(fileDiff, linePx), linePx),
			}}
		>
			<InlineFileDiff fileDiff={fileDiff} disableLineNumbers={disableLineNumbers} hostStyle={hostStyle} />
		</div>
	);
}

function ReservedPureSideFile({
	path,
	content,
	side,
	excerpt,
	language,
	hostStyle,
}: {
	path: string;
	content: string;
	side: PureSide;
	excerpt: boolean;
	language: string | undefined;
	hostStyle: DiffHostStyle | undefined;
})
{
	const linePx = useCodeLinePx();
	const reserveStyle = useMemo<CSSProperties>(
		() => (
		{
			...hostStyle,
			minHeight: reservePx(textReserveRows(content, linePx), linePx),
		}),
		[content, linePx, hostStyle],
	);
	return (
		<PureSideFile
			path={path}
			content={content}
			side={side}
			excerpt={excerpt}
			language={language}
			hostStyle={reserveStyle}
		/>
	);
}

/**
 * Upstream's `oy`: an edit past the diff limit, as a note over its removed and its added text. Their scroll slots
 * carry the path, since one Bash call can show several files.
 */
function TooLargeDiff({
	path,
	removed,
	added,
	language,
	hostStyle,
}: {
	path: string;
	removed: string;
	added: string;
	language: string | undefined;
	hostStyle: DiffHostStyle | undefined;
})
{
	return (
		<>
			<p data-find-omitted="" className="px-md py-xs font-sans text-caption text-secondary">
				Too many changes to show as a diff. Showing the removed and added text separately.
			</p>
			<TooLargeSide
				label="Removed text"
				slot={`inline-diff.removed.${path}`}
				path={path}
				content={removed}
				side="deletions"
				language={language}
				hostStyle={hostStyle}
			/>
			<TooLargeSide
				label="Added text"
				slot={`inline-diff.added.${path}`}
				path={path}
				content={added}
				side="additions"
				language={language}
				hostStyle={hostStyle}
			/>
		</>
	);
}

/** One side of a too-large edit, scrolling on its own with a bottom fade; its label is only for screen readers. */
function TooLargeSide({
	label,
	slot,
	path,
	content,
	side,
	language,
	hostStyle,
}: {
	label: string;
	slot: string;
	path: string;
	content: string;
	side: PureSide;
	language: string | undefined;
	hostStyle: DiffHostStyle | undefined;
})
{
	const scroll = useToolOutputScroll(slot);
	return (
		<div
			{...TOOL_OUTPUT_REGION}
			{...scroll}
			aria-label={label}
			className={TOO_LARGE_SIDE_CLAMP}
			style={TOOL_OUTPUT_MASK}
		>
			<ReservedPureSideFile
				path={path}
				content={content}
				side={side}
				excerpt={false}
				language={language}
				hostStyle={hostStyle}
			/>
		</div>
	);
}

/**
 * The cds FileDiff host (`Va`) drawing one git-style patch with the inline options; `disableLineNumbers`
 * keeps only the sign column (upstream's input-only excerpt), `hostStyle` adds to the host's style, and
 * `theme` draws it in that one code theme instead of the Settings pair (the code-theme preview).
 */
export function InlinePatchDiff({
	patch,
	disableLineNumbers = false,
	hostStyle,
	theme,
}: {
	patch: string;
	disableLineNumbers?: boolean;
	hostStyle?: CSSProperties;
	theme?: CodeThemeId;
})
{
	const fileDiff = useMemo(() => getSingularPatch(patch), [patch]);
	return (
		<InlineFileDiff
			fileDiff={fileDiff}
			disableLineNumbers={disableLineNumbers}
			hostStyle={hostStyle}
			theme={theme}
		/>
	);
}

function InlineFileDiff({
	fileDiff,
	disableLineNumbers,
	hostStyle,
	theme,
}: {
	fileDiff: FileDiffMetadata;
	disableLineNumbers: boolean;
	hostStyle?: CSSProperties | undefined;
	theme?: CodeThemeId | undefined;
})
{
	const resolvedTheme = useResolvedTheme();
	const settingsThemes = usePierreCodeThemes();
	const codeThemes = theme ?? settingsThemes;

	const options = useMemo<FileDiffOptions<undefined, undefined>>(
		() => (
		{
			theme: codeThemes,
			themeType: resolvedTheme,
			diffStyle: "unified",
			diffIndicators: "classic",
			overflow: "wrap",
			hunkSeparators: "simple",
			disableFileHeader: true,
			disableLineNumbers,
			// Upstream c81f2e888 ne() = Q(true, false): rails, never the add button.
			onPostRender: railsPostRender(false),
			unsafeCSS: diffsInjectedCss(
				{
					disableFileHeader: true,
					gutterUtility: false,
				},
			),
		}),
		[codeThemes, resolvedTheme, disableLineNumbers],
	);
	const style = useMemo(
		() =>
			hostStyle === undefined
				? INLINE_DIFFS_STYLE_OVERRIDES
				:
					{
						...INLINE_DIFFS_STYLE_OVERRIDES,
						...hostStyle,
					},
		[hostStyle],
	);

	return (
		<div data-cds="FileDiff" dir="ltr" className={DIFFS_HOST_CLASS} style={style}>
			<FileDiff fileDiff={fileDiff} options={options} disableWorkerPool />
		</div>
	);
}
