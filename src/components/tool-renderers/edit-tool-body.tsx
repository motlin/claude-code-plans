import type {ClientToolCall} from "./types";
import {InlineDiff} from "./inline-diff";
import {CopyButton, PolicyDenialReason, TruncatedFilePathHeader} from "./shared";
import
{
	TOOL_CODE_REGION,
	TOOL_CODE_REGION_CLASSES,
	TOOL_OUTPUT_CLAMP,
	TOOL_OUTPUT_MASK,
	TOOL_OUTPUT_REGION,
} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

/**
 * An edit call's body: its path over the diff of its two sides, then why it was blocked or failed. A call with
 * neither side shows only its result. `language` highlights the code in that language, not the file name's.
 */
export function EditToolBody({
	toolCall,
	filePath,
	oldStr,
	newStr,
	language,
}: {
	toolCall: ClientToolCall;
	filePath: string;
	oldStr: string;
	newStr: string;
	language?: string;
})
{
	const {result, isError} = toolCall;
	const empty = oldStr === "" && newStr === "";
	const codeScroll = useToolOutputScroll("code");
	const errorScroll = useToolOutputScroll("error-details");

	if (toolCall.blocked === true && empty)
	{
		return (
			<div className="px-p6 py-p5">
				<PolicyDenialReason call={toolCall} />
			</div>
		);
	}
	if (empty)
	{
		return (
			<div className="px-p6 py-p5">
				<pre
					{...TOOL_OUTPUT_REGION}
					{...errorScroll}
					className={`${TOOL_OUTPUT_CLAMP} text-code font-mono whitespace-pre-wrap break-all ${isError ? "text-danger-ink" : "text-secondary"}`}
					style={TOOL_OUTPUT_MASK}
				>
					{result}
				</pre>
			</div>
		);
	}

	return (
		<>
			<div className="flex items-center gap-g3 px-p6 py-p5">
				<TruncatedFilePathHeader filePath={filePath} />
				<CopyButton text={newStr || oldStr} />
			</div>

			<div
				{...TOOL_CODE_REGION}
				{...codeScroll}
				className={`${TOOL_OUTPUT_CLAMP} ${TOOL_CODE_REGION_CLASSES} text-code`}
				style={TOOL_OUTPUT_MASK}
			>
				<InlineDiff
					filePath={filePath}
					oldStr={oldStr}
					newStr={newStr}
					patch={toolCall.resultMeta?.patch}
					language={language}
				/>
			</div>

			{toolCall.blocked === true && (
				<div className="px-p6 pb-p8">
					<PolicyDenialReason call={toolCall} />
				</div>
			)}
			{/* Error result text (shown below the diffs when the edit failed) */}
			{isError && result && toolCall.blocked !== true && (
				<div className="px-p6 pb-p8">
					<pre
						{...TOOL_OUTPUT_REGION}
						{...errorScroll}
						className={`${TOOL_OUTPUT_CLAMP} text-code font-mono whitespace-pre-wrap break-all text-danger-ink`}
						style={TOOL_OUTPUT_MASK}
					>
						{result}
					</pre>
				</div>
			)}
		</>
	);
}
