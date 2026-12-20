import type {ReactNode} from "react";
import {maskSecrets} from "../../lib/secret-mask";
import {revealSpoofing} from "../../lib/visible-text";
import {FileRefTarget} from "../file-refs";
import {FILE_LINK_CLASS} from "./file-link-class";
import type {ResolvedToolOutput} from "../../lib/tool-output-resolve";
import type {ToolOutputNote} from "../../lib/tool-output-shape";
import * as Collapsible from "../ui/collapsible";
import {PlainText} from "./plain-text";
import {ToolOutputBody} from "./tool-output-body";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";

/** Upstream `un`'s trigger: a full-width, control-tall footnote row merged over the cds Collapsible trigger. */
const FOLD_TRIGGER_CLASS = "flex min-h-control w-full text-footnote text-secondary";

/** Upstream `NC`'s rule: a horizontal cds Separator, decorative to assistive tech. */
const SEPARATOR_CLASS =
	"shrink-0 bg-border forced-colors:bg-[color:CanvasText] h-px w-stretch in-data-[cds-popup]:bg-[color:var(--cds-border-line-muted,var(--cds-border))]";

/** Upstream `Xx` / `NC`: an optional cds Separator rule, then a 6px (default density) stack led by a body-medium primary label. */
export function LabelledSection({
	label,
	rule = false,
	children,
}: {
	label?: string | undefined;
	rule?: boolean | undefined;
	children: ReactNode;
})
{
	return (
		<>
			{rule && (
				<div
					data-orientation="horizontal"
					role="separator"
					aria-orientation="horizontal"
					aria-hidden="true"
					data-cds="Separator"
					className={SEPARATOR_CLASS}
				/>
			)}
			<div className="flex flex-col gap-xs">
				{label !== undefined && (
					<div data-find-omitted="" className="text-body-medium text-primary">
						{label}
					</div>
				)}
				{children}
			</div>
		</>
	);
}

/** Upstream c40ad8c1e `u` + `break-words` (its accent ink and 3px radius as local tokens): the saved file's inline link (`Rv` > `La`). */
const SAVED_FILE_LINK_CLASS = `${FILE_LINK_CLASS} break-words`;

/** Upstream shared-29 `K7`: a path's last name, by either separator; the path itself when it has none. */
function lastName(path: string): string
{
	return path.split(/[/\\]/).findLast((name) => name !== "") ?? path;
}

/**
 * Upstream `zv` (cb6930dae, 2026-11-10): the saved file named by its last name, masked with spoofing characters
 * revealed (`u9(ME(K7(path)))`), linked through
 * the transcript's file refs to open in the Files pane; plain text when it can't link.
 */
function SavedFileLink({path}: {path: string})
{
	const name = revealSpoofing(maskSecrets(lastName(path)));
	return (
		<FileRefTarget
			path={path}
			render={(refProps) =>
				refProps === null ? (
					<span>{name}</span>
				) : (
					<span {...refProps} className={SAVED_FILE_LINK_CLASS}>
						{name}
					</span>
				)
			}
		/>
	);
}

/** Upstream `iS`: why only part of the result shows, with copy verbatim from upstream. */
function OutputNote({note}: {note: ToolOutputNote})
{
	let copy: ReactNode;
	if (note.kind === "wholeResultShown")
	{
		copy = "Claude received only the start of this result. More of it is in a saved file.";
	}
	else
	{
		const file = <SavedFileLink path={note.path} />;
		copy =
			note.kind === "cappedPreview" ? (
				<>This is the start of a longer result. Only part of the rest is saved, in {file}.</>
			) : note.kind === "preview" ? (
				<>This is the start of a longer result. The rest is saved in {file}.</>
			) : (
				<>This result is too long to show here. It’s saved in {file}.</>
			);
	}
	return (
		<div data-find-omitted="" className="text-footnote text-secondary">
			{copy}
		</div>
	);
}

/** Upstream `un` with `printed`: the closed fold of text Claude saw, under its footnote trigger. */
function DetailsFold({label, printed = false, children}: {label: string; printed?: boolean; children: string})
{
	return (
		<Collapsible.Root data-find-omitted="">
			<Collapsible.Trigger className={FOLD_TRIGGER_CLASS}>{label}</Collapsible.Trigger>
			<Collapsible.Panel>
				{printed ? (
					<div
						{...TOOL_OUTPUT_REGION}
						aria-label={label}
						dir="ltr"
						className={`${TOOL_OUTPUT_CLAMP} whitespace-pre-wrap break-words [font-variant-ligatures:none] epitaxy-code-size text-code`}
						style={TOOL_OUTPUT_MASK}
					>
						{children}
					</div>
				) : (
					<div {...TOOL_OUTPUT_REGION} className={TOOL_OUTPUT_CLAMP} style={TOOL_OUTPUT_MASK}>
						<PlainText>{children}</PlainText>
					</div>
				)}
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/**
 * Upstream `tS` (`N_` + `sL`): a generic tool's output section. "No output" or "Waiting for the result", the
 * note and the body, then (`sL`, the section's next sibling in the caller's stack) the closed fold of what Claude
 * was told: "Raw data" (the split-off JSON, then the told-Claude text) when the result was JSON, else "Details for
 * Claude". The label, note, status line and fold are skipped by in-app Find. A label (only when an Input section
 * sits above) adds the rule; a section whose JSON body moved wholly into Raw data draws no label.
 */
export function ToolOutputSection({output, label}: {output: ResolvedToolOutput; label?: string | undefined})
{
	const {status, note, body, toldClaude, raw} = output;
	if (status === "waiting")
	{
		return (
			<LabelledSection label={label} rule={label !== undefined}>
				<div data-find-omitted="" className="text-muted-as-secondary">
					Waiting for the result
				</div>
			</LabelledSection>
		);
	}
	const shown = status !== undefined || note !== undefined || body !== undefined;
	if (!shown && toldClaude === undefined && raw === undefined) return null;
	const fold =
		raw === undefined ? (
			toldClaude === undefined ? null : (
				<DetailsFold label="Details for Claude">{toldClaude}</DetailsFold>
			)
		) : (
			<DetailsFold label="Raw data" printed>
				{[raw, toldClaude].filter(Boolean).join("\n\n")}
			</DetailsFold>
		);
	if (!shown && raw !== undefined) return fold;
	return (
		<>
			<LabelledSection label={label} rule={label !== undefined}>
				{status === "empty" && (
					<div data-find-omitted="" className="text-secondary">
						No output
					</div>
				)}
				{note !== undefined && <OutputNote note={note} />}
				{body !== undefined && <ToolOutputBody body={body} />}
			</LabelledSection>
			{fold}
		</>
	);
}
