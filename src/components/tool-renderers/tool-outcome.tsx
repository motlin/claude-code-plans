import type {ReactNode} from "react";
import {nonEmpty} from "../../lib/non-empty";
import {PlainText} from "./plain-text";
import {PolicyDenialReason} from "./shared";
import {noticeOutcome, OUTCOME_LABEL, typedReply} from "./tool-outcome-kind";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";
import type {ToolRendererProps} from "./types";

/** Upstream `Ne`: a status line in the output column, in body text rather than the output's mono, and red for a failure. */
export function BashStatusLine({danger = false, children}: {danger?: boolean; children: ReactNode})
{
	return (
		<div data-find-omitted="" className={`font-sans text-body ${danger ? "text-danger" : "text-secondary"}`}>
			{children}
		</div>
	);
}

/** How a refused or cut-short Bash, Monitor or file edit call ended: the user's typed reply, or an outcome row. */
export function ToolOutcomeRows({toolCall}: {toolCall: ToolRendererProps["toolCall"]})
{
	const scroll = useToolOutputScroll("denied-comment");
	const reply = typedReply(toolCall);
	const state = toolCall.bashOutput?.state;
	const cutShort = state === "stoppedRunning" || state === "interrupted" ? state : undefined;
	const outcome = noticeOutcome(toolCall) ?? cutShort;
	return (
		<>
			{reply !== undefined && (
				<div
					{...TOOL_OUTPUT_REGION}
					{...scroll}
					aria-label="Tool call details"
					className={TOOL_OUTPUT_CLAMP}
					style={TOOL_OUTPUT_MASK}
				>
					<BashStatusLine>
						Denied:{" "}
						<bdi data-find-included="" className="whitespace-pre-wrap break-words select-text">
							{reply}
						</bdi>
					</BashStatusLine>
				</div>
			)}
			{outcome !== undefined && <BashStatusLine>{OUTCOME_LABEL[outcome]}</BashStatusLine>}
		</>
	);
}

/**
 * Upstream `gl`: why a failed or blocked edit did not land, drawn inside its code tile above the diff. "Not applied"
 * is left off a call that never began or was cut short: the outcome already covers the first, and the second may have
 * landed. Draws nothing for any other call.
 */
export function FailedEditNotice({toolCall}: ToolRendererProps)
{
	const blocked = toolCall.blocked === true;
	if (toolCall.isError !== true && !blocked) return null;
	const outcome = noticeOutcome(toolCall);
	const error =
		outcome === undefined && !blocked && typedReply(toolCall) === undefined ? nonEmpty(toolCall.result) : undefined;
	const notApplied =
		outcome !== "neverBegan" &&
		outcome !== "stoppedRunning" &&
		outcome !== "interrupted" &&
		toolCall.interrupted !== true;
	return (
		<div data-testid="failed-edit-notice" className="flex flex-col gap-xs px-md py-xs font-sans text-body">
			<ToolOutcomeRows toolCall={toolCall} />
			{error !== undefined && (
				<div className="text-danger whitespace-pre-wrap break-words">
					<PlainText>{error}</PlainText>
				</div>
			)}
			{blocked && <PolicyDenialReason call={toolCall} />}
			{notApplied && (
				<p data-find-omitted="" className="text-secondary">
					Not applied
				</p>
			)}
		</div>
	);
}
