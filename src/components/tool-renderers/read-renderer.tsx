import {inputString} from "../../lib/tool-utils";
import {Fragment} from "react";
import type {ThemedToken} from "@shikijs/core";
import {extractLineNumbers, detectLanguage} from "../../lib/diff-utils";
import {notebookCells} from "../../lib/notebook-cells";
import {useHighlightedLines} from "../../hooks/use-shiki";
import type {ToolRendererProps} from "./types";
import {CodeStepBody} from "./code-step-body";
import {NotebookBody} from "./notebook-body";
import {PolicyDenialReason, SecretRevealButton, ToolBodyCopyButton, TruncatedFilePathHeader} from "./shared";
import {useSecretReveal} from "./use-secret-reveal";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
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
	const errorScroll = useToolOutputScroll("error-details");

	// A failed read has no file content to highlight -- upstream just prints the
	// failure message in the error color.
	if (toolCall.blocked === true)
	{
		return <PolicyDenialReason call={toolCall} />;
	}
	if (isError)
	{
		return (
			<pre
				{...TOOL_OUTPUT_REGION}
				{...errorScroll}
				className={`${TOOL_OUTPUT_CLAMP} text-code font-mono whitespace-pre-wrap break-all text-danger-ink`}
				style={TOOL_OUTPUT_MASK}
			>
				{result}
			</pre>
		);
	}

	if (notebook !== null) return <NotebookBody filePath={filePath} notebook={notebook} />;

	return (
		<CodeStepBody
			header={
				<>
					<TruncatedFilePathHeader filePath={filePath} />
					<SecretRevealButton {...secrets} />
					<ToolBodyCopyButton text={result ? code : filePath} />
				</>
			}
		>
			{result ? (
				<pre className="m-0 font-mono text-code text-primary">
					<code
						className="grid py-xs"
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
			) : undefined}
		</CodeStepBody>
	);
}
