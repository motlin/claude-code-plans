import {inputString} from "../../lib/tool-utils";
import {Fragment} from "react";
import type {ThemedToken} from "@shikijs/core";
import {extractLineNumbers, detectLanguage} from "../../lib/diff-utils";
import {notebookCells} from "../../lib/notebook-cells";
import {useHighlightedLines} from "../../hooks/use-shiki";
import type {ToolRendererProps} from "./types";
import {NotebookBody} from "./notebook-body";
import {CopyButton, PolicyDenialReason, SecretRevealButton, TruncatedFilePathHeader} from "./shared";
import {useSecretReveal} from "./use-secret-reveal";
import
{
	TOOL_CODE_REGION,
	TOOL_CODE_REGION_CLASSES,
	TOOL_OUTPUT_CLAMP,
	TOOL_OUTPUT_MASK,
	TOOL_OUTPUT_REGION,
} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";

interface ParsedLine
{
	lineNum: string | null;
	content: string;
}

function parseLineNumbers(content: string): ParsedLine[]
{
	const lines = content.split("\n");
	return lines.map((line) =>
	{
		const match = line.match(/^\s*(\d+)[→\t](.*)/);
		if (match)
		{
			return {
				lineNum: match[1] ?? null,
				content: match[2] ?? "",
			};
		}
		return {
			lineNum: null,
			content: line,
		};
	});
}

function HighlightedLine({tokens}: {tokens: ThemedToken[]})
{
	return (
		<>
			{tokens.map((token, index) => (
				<span
					key={index}
					style={
					{
						color: token.color,
					}}
				>
					{token.content}
				</span>
			))}
		</>
	);
}

function PlainLine({content}: {content: string})
{
	return <>{content}</>;
}

export function ReadRenderer({toolCall}: ToolRendererProps)
{
	const filePath = inputString(toolCall.input, "file_path") ?? "";
	const {result, isError} = toolCall;

	const notebook = result && !isError ? notebookCells(filePath, result) : null;
	// A notebook draws its own cells, so its tagged text is not highlighted here.
	const rawCode = result && !isError && notebook === null ? result : "";
	// Masked until revealed, so the highlighter and the copy button only see bullets.
	const secrets = useSecretReveal([rawCode]);
	const code = secrets.show(rawCode);
	const parsedLines = code ? parseLineNumbers(code) : [];

	const {text: cleanCode} = code
		? extractLineNumbers(code)
		:
			{
				text: "",
			};
	const language = detectLanguage(filePath);
	const tokens = useHighlightedLines(cleanCode, language);
	const codeScroll = useToolOutputScroll("code");
	const errorScroll = useToolOutputScroll("error-details");

	// A failed read has no file content to highlight -- upstream just prints the
	// failure message in the error color.
	if (toolCall.blocked === true)
	{
		return (
			<div className="px-p6 py-p5">
				<PolicyDenialReason call={toolCall} />
			</div>
		);
	}
	if (isError)
	{
		return (
			<div className="px-p6 py-p5">
				<pre
					{...TOOL_OUTPUT_REGION}
					{...errorScroll}
					className={`${TOOL_OUTPUT_CLAMP} text-code font-mono whitespace-pre-wrap break-all text-danger-ink`}
					style={TOOL_OUTPUT_MASK}
				>
					{result}
				</pre>
			</div>
		);
	}

	if (notebook !== null) return <NotebookBody filePath={filePath} notebook={notebook} />;

	return (
		<>
			{/* Header: smart-truncated file path + hover copy button */}
			<div className="flex items-center gap-g3 px-p6 py-p5">
				<TruncatedFilePathHeader filePath={filePath} />
				<SecretRevealButton {...secrets} />
				<CopyButton text={result ? code : filePath} />
			</div>

			{/* Body: syntax-highlighted code on the card background, capped at 400px */}
			{result && (
				<pre
					{...TOOL_CODE_REGION}
					{...codeScroll}
					className={`m-0 ${TOOL_OUTPUT_CLAMP} ${TOOL_CODE_REGION_CLASSES} font-mono text-code text-primary`}
					style={TOOL_OUTPUT_MASK}
				>
					<code
						className="grid py-1"
						style={
						{
							gridTemplateColumns: "auto minmax(0, 1fr)",
						}}
					>
						{parsedLines.map((line, index) => (
							<Fragment key={index}>
								<div
									data-gutter=""
									className="min-h-[var(--upstream-leading-code)] select-none text-right text-secondary"
									style={
									{
										padding: "0 0.6em 0 1.2em",
									}}
								>
									{line.lineNum ?? ""}
								</div>
								<div
									data-content=""
									className="min-h-[var(--upstream-leading-code)] min-w-0 whitespace-pre-wrap break-words"
									style={
									{
										padding: "0 0.6em",
									}}
								>
									{tokens?.[index] ? (
										<HighlightedLine tokens={tokens[index]} />
									) : (
										<PlainLine content={line.content} />
									)}
								</div>
							</Fragment>
						))}
					</code>
				</pre>
			)}
		</>
	);
}
