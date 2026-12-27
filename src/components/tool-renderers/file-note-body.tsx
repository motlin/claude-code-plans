import type {ReactNode} from "react";
import {assertNever} from "../../lib/assert-never";
import {formatDecimalFileSize} from "../../lib/file-preview";
import type {FileRefusal} from "../../lib/file-refusal";
import {maskSecrets} from "../../lib/secret-mask";
import type {FileNote} from "../../lib/tool-labels";
import {PlainText} from "./plain-text";
import {PolicyDenialReason, ToolBodyCopyButton, TruncatedFilePathHeader} from "./shared";
import {rawError, typedReply} from "./tool-outcome-kind";
import {ToolOutcomeRows} from "./tool-outcome";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";
import type {ClientToolCall} from "./types";

/** A `FileNote`, or a call still in flight. */
type FileBodyNote =
	| FileNote
	|
	  {
			kind: "reading";
	  };

/** Upstream `mg`. */
const REFUSAL_LINE: Record<FileRefusal, string> =
{
	missing: "File not found",
	folder: "Can’t read a folder as a file",
	binary: "Can’t read a binary file as text",
};

/** Upstream `mr`. */
function noteLine(note: FileNote): string
{
	switch (note.kind)
	{
		case "empty":
			return "This file is empty";
		case "past-end":
			return "Past the end of the file";
		case "created-empty":
			return "Created an empty file";
		case "unchanged":
			return "File unchanged";
		case "pdf":
			if (note.pages !== undefined) return `${note.pages} ${note.pages === 1 ? "page" : "pages"} of a PDF`;
			return note.bytes === undefined ? "PDF" : `PDF, ${formatDecimalFileSize(note.bytes)}`;
		default:
			return assertNever(note);
	}
}

/**
 * Upstream `B3`: a file call with no text to show, or one that failed, as its path row over one short line, its
 * outcome or its raw error. Copy is offered only for an error, a typed reply or a denial reason. `children` follow
 * the path row, for a result none of those tell.
 */
export function FileNoteBody({
	toolCall,
	filePath,
	note,
	refusal,
	children,
}: {
	toolCall: ClientToolCall;
	filePath: string;
	note?: FileBodyNote | undefined;
	refusal?: FileRefusal | undefined;
	children?: ReactNode;
})
{
	const scroll = useToolOutputScroll("error-details");
	const blocked = toolCall.blocked === true;
	const error = refusal === undefined ? rawError(toolCall) : undefined;
	const copyText = error ?? typedReply(toolCall) ?? (blocked ? toolCall.blockedReason : undefined);
	return (
		<div className="relative flex w-full">
			<div className="flex-1 min-w-0 flex flex-col justify-center gap-xs text-body">
				<div data-find-omitted="" className="flex min-w-0">
					<TruncatedFilePathHeader filePath={filePath} plain={refusal === "missing"} />
				</div>
				{note !== undefined && (
					<div data-find-omitted="" className="text-secondary">
						{note.kind === "reading" ? (
							<div className="animate-placeholder-reveal">Reading…</div>
						) : (
							noteLine(note)
						)}
					</div>
				)}
				{refusal !== undefined && (
					<div data-find-omitted="" className="text-danger">
						{REFUSAL_LINE[refusal]}
					</div>
				)}
				<ToolOutcomeRows toolCall={toolCall} />
				{error !== undefined && (
					<div
						{...TOOL_OUTPUT_REGION}
						{...scroll}
						className={`${TOOL_OUTPUT_CLAMP} text-danger whitespace-pre-wrap break-words`}
						style={TOOL_OUTPUT_MASK}
					>
						<PlainText>{error}</PlainText>
					</div>
				)}
				{blocked && <PolicyDenialReason call={toolCall} />}
				{children}
			</div>
			{copyText !== undefined && <ToolBodyCopyButton text={maskSecrets(copyText)} />}
		</div>
	);
}
