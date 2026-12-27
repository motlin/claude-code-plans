import {inputString} from "../../lib/tool-utils";
import {Fragment, useContext} from "react";
import type {ThemedToken} from "@shikijs/core";
import {extractLineNumbers, detectLanguage} from "../../lib/diff-utils";
import {fileRefusal} from "../../lib/file-refusal";
import {notebookCells} from "../../lib/notebook-cells";
import {useHighlightedLines} from "../../hooks/use-shiki";
import type {ToolRendererProps} from "./types";
import {CodeStepBody} from "./code-step-body";
import {FileNoteBody} from "./file-note-body";
import {NotebookBody} from "./notebook-body";
import {SecretRevealButton, ToolBodyCopyButton, TruncatedFilePathHeader} from "./shared";
import {useSecretReveal} from "./use-secret-reveal";
import {ToolAwaitingResultContext} from "./tool-awaiting-result-context";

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
	const awaitingResult = useContext(ToolAwaitingResultContext);

	const fileNote = toolCall.resultMeta?.fileNote;
	if (toolCall.blocked === true || isError || fileNote !== undefined || !result)
	{
		const reading = awaitingResult && result === undefined && !isError && toolCall.blocked !== true;
		return (
			<FileNoteBody
				toolCall={toolCall}
				filePath={filePath}
				note={
					reading
						?
							{
								kind: "reading",
							}
						: fileNote
				}
				refusal={isError ? fileRefusal(toolCall.name, result) : undefined}
			/>
		);
	}

	if (notebook !== null) return <NotebookBody filePath={filePath} notebook={notebook} />;

	return (
		<CodeStepBody
			header={
				<>
					<TruncatedFilePathHeader filePath={filePath} />
					<SecretRevealButton {...secrets} />
					<ToolBodyCopyButton text={cleanCode} />
				</>
			}
		>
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
		</CodeStepBody>
	);
}
