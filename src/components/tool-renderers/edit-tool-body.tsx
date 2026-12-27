import {CODE_CARD_BG_FALLBACK, useCodeThemeBackground} from "../../hooks/use-code-theme-background";
import type {ClientToolCall} from "./types";
import {CodeStepBody} from "./code-step-body";
import {InlineDiff} from "./inline-diff";
import {PolicyDenialReason, ToolBodyCopyButton, TruncatedFilePathHeader} from "./shared";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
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
	const tileGround = useCodeThemeBackground(CODE_CARD_BG_FALLBACK);
	const errorScroll = useToolOutputScroll("error-details");

	if (toolCall.blocked === true && empty)
	{
		return <PolicyDenialReason call={toolCall} />;
	}
	if (empty)
	{
		return (
			<pre
				{...TOOL_OUTPUT_REGION}
				{...errorScroll}
				className={`${TOOL_OUTPUT_CLAMP} text-code font-mono whitespace-pre-wrap break-all ${isError ? "text-danger-ink" : "text-secondary"}`}
				style={TOOL_OUTPUT_MASK}
			>
				{result}
			</pre>
		);
	}

	return (
		<>
			<CodeStepBody
				header={
					<>
						<TruncatedFilePathHeader filePath={filePath} />
						<ToolBodyCopyButton text={newStr || oldStr} />
					</>
				}
			>
				<InlineDiff
					filePath={filePath}
					oldStr={oldStr}
					newStr={newStr}
					patch={toolCall.resultMeta?.patch}
					language={language}
					tileGround={tileGround}
				/>
			</CodeStepBody>

			{toolCall.blocked === true && (
				<div className="pt-xs">
					<PolicyDenialReason call={toolCall} />
				</div>
			)}
			{/* Error result text (shown below the diffs when the edit failed) */}
			{isError && result && toolCall.blocked !== true && (
				<div className="pt-xs">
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
