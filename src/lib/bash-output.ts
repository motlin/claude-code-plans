// Port of upstream claude.ai/code's Bash output classifier (c33587643 `T`), dumped in
// .llm/upstream-sync/dumps/bash-body-output-status-lines-bundle-2026-12-26.js.txt.

import {isRecord} from "./narrow";

/** What a Bash body shows for a result: its own status lines, and the output left without them. */
export interface BashOutputView
{
	text: string;
	/** A failed command's exit code, whose "Exit code N" line is no longer in `text`. */
	exitCode?: number;
	state?: "no-output";
}

export interface BashOutputInput
{
	text: string;
	toolUseResult: unknown;
	isError: boolean;
}

/** Upstream `U`: the `toolUseResult` fields holding a hint the CLI appended to the output for Claude. */
const HINT_FIELDS = [
	"ghRateLimitHint",
	"staleReadFileStateHint",
	"triggeredNote",
	"memoryLimitNote",
	"tailInputNote",
] as const;

const NO_OUTPUT_RE = /^\(\w+ completed with no output\)$/;
const EXIT_CODE_RE = /^Exit code ([1-9]\d*)(?:\n|$)/;

/** Upstream `Io`: the text without a hint that ends it on its own line, or undefined when it doesn't. */
function withoutTrailingHint(text: string, hint: string): string | undefined
{
	if (text === hint) return "";
	return text.endsWith(`\n${hint}`) ? text.slice(0, -hint.length - 1).trimEnd() : undefined;
}

/** One function, as it runs once per Bash result on the transcript's hot path. */
export function bashOutputView({text, toolUseResult, isError}: BashOutputInput): BashOutputView
{
	const result = isRecord(toolUseResult) ? toolUseResult : undefined;
	let output = text;
	// The memory limit note is for the reader too, so it goes back under the output.
	let memoryLimitNote = "";
	if (result !== undefined)
	{
		for (const field of HINT_FIELDS)
		{
			const hint = result[field];
			if (typeof hint !== "string" || hint === "") continue;
			const stripped = withoutTrailingHint(output, hint);
			if (stripped === undefined) continue;
			output = stripped;
			if (field === "memoryLimitNote") memoryLimitNote = hint;
		}
	}

	const silent = result?.["stdout"] === "" && result["stderr"] === "" && result["isImage"] !== true;
	if (silent && (output === "" || NO_OUTPUT_RE.test(output)))
	{
		return {
			text: memoryLimitNote,
			state: "no-output",
		};
	}
	const exitCodeLine = isError && result === undefined ? EXIT_CODE_RE.exec(output) : null;
	if (exitCodeLine !== null)
	{
		return {
			text: output.slice(exitCodeLine[0].length),
			exitCode: Number(exitCodeLine[1]),
		};
	}
	return {
		text: [output, memoryLimitNote].filter(Boolean).join("\n"),
	};
}
