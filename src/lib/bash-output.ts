// Port of upstream claude.ai/code's Bash output classifier (c33587643 `T`), dumped in
// .llm/upstream-sync/dumps/bash-body-output-status-lines-bundle-2026-12-26.js.txt.

import {isRecord} from "./narrow";
import {SIZE} from "./tool-output-shape";

/** The background task a command became. */
export interface BashBackgroundLaunch
{
	taskId: string;
	/** The file its output goes to, absent when the result doesn't name it. */
	path?: string;
	/** Set when the command was moved to the background by its time limit. */
	timedOutAfterMs?: number;
	/** That limit was the main agent's cap, not the command's own timeout. */
	mainAgentCapApplied?: true;
}

/** An output too long for the transcript, which the CLI saved to a file and cut to a preview. */
export interface BashSavedOutput
{
	/** The whole output's size, e.g. "106.3KB", absent when only part of it was saved. */
	total?: string;
	/** How much of the start the preview holds, e.g. "2KB", absent when it holds the end too. */
	shown?: string;
	path: string;
}

/** What a Bash body shows for a result: its own status lines, and the output left without them. */
export interface BashOutputView
{
	text: string;
	/** A failed command's exit code, whose "Exit code N" line is no longer in `text`. */
	exitCode?: number;
	/** `stoppedRunning` and `interrupted` are commands cut short, with and without a sign that they had begun. */
	state?: "background" | "no-output" | "stoppedRunning" | "interrupted";
	/** Set with the `background` state. */
	background?: BashBackgroundLaunch;
	/** Set when `text` is the preview of a saved output, without the CLI's header. */
	saved?: BashSavedOutput;
}

export interface BashOutputInput
{
	text: string;
	toolUseResult: unknown;
	isError: boolean;
	/** The call failed because it was cut short; see `isInterruptedToolResult`. */
	interrupted: boolean;
	/** The call asked for `run_in_background`. */
	runInBackground: boolean;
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
/** The line the CLI ends a cut-short command's output with. */
const ABORT_ERROR_RE = /(?:^|\r?\n)<error>[^\n]*<\/error>$/;
/** The exit code of a command killed by SIGKILL, which is how the CLI stops one. */
const KILLED_EXIT_CODE = 137;

/** Upstream `F`: the CLI's line saying that a command runs in the background, with its task id and output file. */
const LAUNCH_RE =
	/^[ \t]*Command (?:(?:running in background|was manually backgrounded by user) with ID: ([^\s.]+)|(?:did not complete within its \d+s timeout and )?was moved to the background \(ID: ([^\s.)]+)\)[^.\n]*)\. Output is being written to: ([^\n]+)/gm;
/** The output file, without the sentence for Claude that can follow it. */
const LAUNCH_PATH_RE = /^(.+?)\.?(?: (?:You will be notified|If it |Its result is delivered|When it finishes).*)?$/;

/** A command that went to the background, or undefined for one that did not. */
function backgroundView(text: string, result: Record<string, unknown> | undefined): BashOutputView | undefined
{
	const knownId = result?.["backgroundTaskId"];
	const launches = [...text.matchAll(LAUNCH_RE)];
	// Without a structured result only a message that opens the text counts, as a command can print one itself.
	const launch =
		result === undefined
			? launches.find((match) => text.slice(0, match.index).trim() === "")
			: launches.findLast((match) => (match[1] ?? match[2]) === knownId);
	const taskId = typeof knownId === "string" ? knownId : (launch?.[1] ?? launch?.[2]);
	if (taskId === undefined) return undefined;
	const background: BashBackgroundLaunch =
	{
		taskId,
	};
	const path = LAUNCH_PATH_RE.exec(launch?.[3] ?? "")?.[1];
	if (path !== undefined) background.path = path;
	if (typeof result?.["timedOutAfterMs"] === "number") background.timedOutAfterMs = result["timedOutAfterMs"];
	if (result?.["mainAgentCapApplied"] === true) background.mainAgentCapApplied = true;
	let output = text;
	if (launch !== undefined)
	{
		output =
			result === undefined
				? text.slice(launch.index + launch[0].length).trimStart()
				: text.slice(0, launch.index).trimEnd();
	}
	return {
		text: output,
		state: "background",
		background,
	};
}

/** The tags around a saved output's message; `stripResultTags` has usually removed them already. */
const PERSISTED_TAGS_RE = /^<persisted-output>\n([\s\S]*?\n)<\/persisted-output>/;
/** Upstream `w`: the header above a saved output's preview. */
const SAVED_RE = new RegExp(
	String.raw`^(?:<remote-control-device-report/>\n)?Output (?:too large \((?<total>${SIZE})\)\. Full output|exceeded the ${SIZE} persist limit; only the first ${SIZE} were) saved to: (?<path>[^\n]+)\n\nPreview \((?:first (?<shown>${SIZE})|[^)\n]+)\):\n`,
);

/** The preview of the output the CLI saved to `path`, or undefined when the text is not the CLI's message about it. */
function savedView(text: string, path: string, holdsOutputEnd: boolean): BashOutputView | undefined
{
	const message = text.replace(PERSISTED_TAGS_RE, "$1");
	const header = SAVED_RE.exec(message);
	const total = header?.groups?.["total"];
	const shown = header?.groups?.["shown"];
	if (header === null || header.groups?.["path"] !== path || (shown === undefined && !holdsOutputEnd))
		return undefined;
	return {
		// Upstream keeps the "..." that ends the CLI's preview.
		text: message.slice(header[0].length).trimEnd(),
		saved:
		{
			...(total !== undefined &&
			{
				total,
			}),
			...(shown !== undefined &&
			{
				shown,
			}),
			path,
		},
	};
}

/** Upstream `Io`: the text without a hint that ends it on its own line, or undefined when it doesn't. */
function withoutTrailingHint(text: string, hint: string): string | undefined
{
	if (text === hint) return "";
	return text.endsWith(`\n${hint}`) ? text.slice(0, -hint.length - 1).trimEnd() : undefined;
}

/** One function, as it runs once per Bash result on the transcript's hot path. */
export function bashOutputView({
	text,
	toolUseResult,
	isError,
	interrupted,
	runInBackground,
}: BashOutputInput): BashOutputView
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

	if (result === undefined ? runInBackground : typeof result["backgroundTaskId"] === "string")
	{
		const view = backgroundView(output, result);
		if (view !== undefined)
		{
			return {
				...view,
				text: [view.text, memoryLimitNote].filter(Boolean).join("\n"),
			};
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
		const exitCode = Number(exitCodeLine[1]);
		const rest = output.slice(exitCodeLine[0].length);
		if (interrupted && exitCode === KILLED_EXIT_CODE)
		{
			return {
				text: rest,
				state: "stoppedRunning",
			};
		}
		return {
			text: rest,
			exitCode,
		};
	}
	const cutShort = result?.["interrupted"] === true;
	if (cutShort) output = output.replace(ABORT_ERROR_RE, "");
	const savedPath = result?.["persistedOutputPath"];
	const preview =
		typeof savedPath === "string"
			? savedView(output, savedPath, result?.["stdoutHoldsOutputEnd"] === true)
			: undefined;
	return {
		...preview,
		text: [preview?.text ?? output, memoryLimitNote].filter(Boolean).join("\n"),
		...(cutShort &&
		{
			state: result["stdout"] ? "stoppedRunning" : "interrupted",
		}),
	};
}
