import {CODE_CARD_BG_FALLBACK, useCodeThemeBackground} from "../../hooks/use-code-theme-background";
import {inputString} from "../../lib/tool-utils";
import {Link} from "@tanstack/react-router";
import {FileText} from "lucide-react";
import type {ToolRendererProps} from "./types";
import {CodeStepBody} from "./code-step-body";
import {FileNoteBody} from "./file-note-body";
import {InlineDiff} from "./inline-diff";
import {ToolBodyCopyButton, TruncatedFilePathHeader} from "./shared";
import {FailedEditNotice} from "./tool-outcome";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";
import {toMdSlug} from "../../lib/md-slug";

const PLAN_RE = /\.claude\/plans\/([^/]+\.md)$/;

export function WriteRenderer({toolCall}: ToolRendererProps)
{
	const filePath = inputString(toolCall.input, "file_path") ?? "";
	const content = inputString(toolCall.input, "content");
	const {result, isError} = toolCall;
	const planFile = filePath.match(PLAN_RE)?.[1];
	const copyText = content ?? result ?? filePath;
	const tileGround = useCodeThemeBackground(CODE_CARD_BG_FALLBACK);
	const resultScroll = useToolOutputScroll("result");

	if (!content)
	{
		const note = toolCall.resultMeta?.fileNote;
		const untold = !isError && toolCall.blocked !== true && note === undefined;
		return (
			<FileNoteBody toolCall={toolCall} filePath={filePath} note={note}>
				{untold && result && (
					<pre
						{...TOOL_OUTPUT_REGION}
						{...resultScroll}
						className={`${TOOL_OUTPUT_CLAMP} text-code font-mono whitespace-pre-wrap break-all text-secondary`}
						style={TOOL_OUTPUT_MASK}
					>
						{result}
					</pre>
				)}
			</FileNoteBody>
		);
	}

	// The real diff against the old file when the result carries it, else the new file's lines
	return (
		<CodeStepBody
			header={
				<>
					<TruncatedFilePathHeader filePath={filePath} />
					{planFile !== undefined && (
						<Link
							to="/plan/$filename"
							params={
							{
								filename: toMdSlug(planFile),
							}}
							className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 hover:underline shrink-0"
						>
							<FileText size={12} />
							Plan
						</Link>
					)}
					<ToolBodyCopyButton text={copyText} />
				</>
			}
		>
			<FailedEditNotice toolCall={toolCall} />
			<InlineDiff
				filePath={filePath}
				oldStr=""
				newStr={content}
				patch={toolCall.resultMeta?.patch}
				excerpt={false}
				tileGround={tileGround}
			/>
		</CodeStepBody>
	);
}
