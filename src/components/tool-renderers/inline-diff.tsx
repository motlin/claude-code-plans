import {type FileDiffMetadata, getSingularPatch, setLanguageOverride} from "@pierre/diffs";
import {FileDiff} from "@pierre/diffs/react";
import type {FileDiffOptions} from "@pierre/diffs/react";
import {type CSSProperties, useMemo} from "react";
import {useCodeThemes} from "../../hooks/use-code-themes";
import {codeLeadingPx, DEFAULT_CODE_FONT_SIZE, type CodeThemeId} from "../../lib/code-themes";
import
{
	buildPatchFromHunks,
	buildUnifiedHunk,
	diffReserveRows,
	editTooLarge,
	type PatchHunk,
	reservePx,
	textReserveRows,
} from "../../lib/diff-utils";
import {railsPostRender} from "../changes/diff-rails";
import {DIFFS_HOST_CLASS, INLINE_DIFFS_STYLE_OVERRIDES, diffsInjectedCss} from "../changes/diffs-config";
import {useSettings} from "../settings-context";
import {useResolvedTheme} from "../theme-context";
import {type PureSide, PureSideFile} from "./pure-side-diff";
import {TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

type InlineDiffView =
	|
	  {
			kind: "diff";
			fileDiff: FileDiffMetadata;
			numbered: boolean;
	  }
	|
	  {
			kind: "pure";
			side: PureSide;
			content: string;
	  }
	|
	  {
			kind: "tooLarge";
			removed: string;
			added: string;
	  };

/** Upstream's `h()`: the result's hunks as a parsed diff, or null when parsing fails or loses a hunk. */
function sidecarDiff(patch: readonly PatchHunk[], name: string): FileDiffMetadata | null
{
	const hunks = patch.map((hunk) => (
	{
		...hunk,
		lines: hunk.lines.filter((line) => !line.startsWith("\\")),
	}));
	try
	{
		const fileDiff = getSingularPatch(buildPatchFromHunks(hunks, name).patch);
		return fileDiff.hunks.length === patch.length ? fileDiff : null;
	}
	catch
	{
		return null;
	}
}

/** Upstream's `s()` then line split: a final newline ends the last line rather than starting another. */
function trimFinalNewline(text: string): string
{
	return text.endsWith("\n") ? text.slice(0, -1) : text;
}

/**
 * Upstream's diff meta `S`: the result's real hunks, numbered, when it reports this call's change; else one
 * side alone when the other is empty; else both sides apart when the edit is too large to diff; else the input's
 * old → new diff with the numbers off.
 */
function inlineDiffView(
	name: string,
	oldStr: string,
	newStr: string,
	patch: readonly PatchHunk[] | undefined,
): InlineDiffView
{
	const fileName = name.replace(/^.*[\\/]/, "");
	const sidecar = patch === undefined ? null : sidecarDiff(patch, fileName);
	if (sidecar !== null)
		return {
			kind: "diff",
			fileDiff: sidecar,
			numbered: true,
		};
	if (oldStr === "")
		return {
			kind: "pure",
			side: "additions",
			content: newStr,
		};
	if (newStr === "")
		return {
			kind: "pure",
			side: "deletions",
			content: oldStr,
		};
	if (editTooLarge(oldStr, newStr))
		return {
			kind: "tooLarge",
			removed: oldStr,
			added: newStr,
		};
	return {
		kind: "diff",
		fileDiff: getSingularPatch(buildUnifiedHunk(trimFinalNewline(oldStr), trimFinalNewline(newStr), fileName)),
		numbered: false,
	};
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
export function InlineDiff({
	filePath,
	oldStr,
	newStr,
	patch,
	excerpt = true,
	language,
	tileGround,
}: {
	filePath: string;
	oldStr: string;
	newStr: string;
	patch?: readonly PatchHunk[] | undefined;
	excerpt?: boolean;
	language?: string | undefined;
	tileGround?: string;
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
	const view = useMemo(() =>
	{
		const drawn = inlineDiffView(filePath, oldStr, newStr, patch);
		return drawn.kind === "diff" && language !== undefined
			?
				{
					...drawn,
					fileDiff: setLanguageOverride(drawn.fileDiff, language),
				}
			: drawn;
	}, [filePath, oldStr, newStr, patch, language]);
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

/** One side of a too-large edit, scrolling on its own under upstream's `ay` clamp; its label is only for screen readers. */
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
		<div {...TOOL_OUTPUT_REGION} {...scroll} aria-label={label} className="max-h-[200px] overflow-y-auto">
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
	const settingsThemes = useCodeThemes();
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
