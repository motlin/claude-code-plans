import {inputString} from "../../lib/tool-utils";
import {Link} from "@tanstack/react-router";
import {FileText} from "lucide-react";
import type {ToolRendererProps} from "./types";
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
import {toMdSlug} from "../../lib/md-slug";

const PLAN_RE = /\.claude\/plans\/([^/]+\.md)$/;

export function WriteRenderer({toolCall}: ToolRendererProps)
{
	const filePath = inputString(toolCall.input, "file_path") ?? "";
	const content = inputString(toolCall.input, "content");
	const {result, isError} = toolCall;
	const planFile = filePath.match(PLAN_RE)?.[1];
	const copyText = content ?? result ?? filePath;
	const codeScroll = useToolOutputScroll("code");
	const errorScroll = useToolOutputScroll("error-details");

	if (!content && toolCall.blocked === true)
	{
		return (
			<div className="px-p6 py-p5">
				<PolicyDenialReason call={toolCall} />
			</div>
		);
	}
	if (!content)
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
			{/* Header: smart-truncated file path + hover copy button */}
			<div className="flex items-center gap-g3 px-p6 py-p5">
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
				<CopyButton text={copyText} />
			</div>

			{/* Body: the real diff against the old file when the result carries it, else the new file's lines */}
			<div
				{...TOOL_CODE_REGION}
				{...codeScroll}
				className={`${TOOL_OUTPUT_CLAMP} ${TOOL_CODE_REGION_CLASSES} text-code`}
				style={TOOL_OUTPUT_MASK}
			>
				<InlineDiff
					filePath={filePath}
					oldStr=""
					newStr={content}
					patch={toolCall.resultMeta?.patch}
					excerpt={false}
				/>
			</div>

			{toolCall.blocked === true && (
				<div className="px-p6 pb-p8">
					<PolicyDenialReason call={toolCall} />
				</div>
			)}
			{/* Error result text (shown below diff when write failed) */}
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
