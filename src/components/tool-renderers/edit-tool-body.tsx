import {CODE_CARD_BG_FALLBACK, useCodeThemeBackground} from "../../hooks/use-code-theme-background";
import type {ClientToolCall} from "./types";
import {CodeStepBody} from "./code-step-body";
import {InlineDiffBody} from "./inline-diff";
import {useInlineDiffView} from "./inline-diff-view";
import {PolicyDenialReason, ToolBodyCopyButton, TruncatedFilePathHeader} from "./shared";
import {FailedEditNotice} from "./tool-outcome";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

/**
 * An edit call's body: its path over a tile holding why it was blocked or failed, then the diff of its two sides. A
 * call with neither side shows only its result. `language` highlights the code in that language, not the file name's.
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
	const view = useInlineDiffView(
		{
			filePath,
			oldStr,
			newStr,
			patch: toolCall.resultMeta?.patch,
			language,
		},
	);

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
		<CodeStepBody
			selfClamped={view.kind === "tooLarge"}
			header={
				<>
					<TruncatedFilePathHeader filePath={filePath} />
					<ToolBodyCopyButton text={newStr || oldStr} />
				</>
			}
		>
			<FailedEditNotice toolCall={toolCall} />
			<InlineDiffBody view={view} filePath={filePath} language={language} tileGround={tileGround} />
		</CodeStepBody>
	);
}
