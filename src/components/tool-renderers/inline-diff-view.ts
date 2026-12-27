import {type FileDiffMetadata, getSingularPatch, setLanguageOverride} from "@pierre/diffs";
import {useMemo} from "react";
import {buildPatchFromHunks, buildUnifiedHunk, editTooLarge, type PatchHunk} from "../../lib/diff-utils";
import type {PureSide} from "./pure-side-diff";

export type InlineDiffView =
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

export interface InlineDiffSource
{
	filePath: string;
	oldStr: string;
	newStr: string;
	patch?: readonly PatchHunk[] | undefined;
	language?: string | undefined;
}

/** How `InlineDiff` draws an edit, for a caller whose own layout depends on it; draw it with `InlineDiffBody`. */
export function useInlineDiffView({filePath, oldStr, newStr, patch, language}: InlineDiffSource): InlineDiffView
{
	return useMemo(() =>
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
}
