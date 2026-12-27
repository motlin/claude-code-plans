import {fileRefusal} from "../../lib/file-refusal";
import {nonEmpty} from "../../lib/non-empty";
import {isInterruptedToolResult, isStoppedWhileRunningNotice} from "../../lib/tool-interruption";
import {parseToolRejection} from "../../lib/tool-rejection";
import type {ClientToolCall} from "./types";

/** Upstream `py`'s outcomes: what a refused or cut-short call's outcome row says. */
export const OUTCOME_LABEL =
{
	denied: "Denied",
	stoppedRunning: "Stopped while running. Some or all of it may have taken effect.",
	neverBegan: "Stopped before it started",
	interrupted: "Stopped",
} as const;

type ToolOutcome = keyof typeof OUTCOME_LABEL;

/** Upstream `Kc`: the reply the user typed when they denied the call. */
export function typedReply(call: ClientToolCall): string | undefined
{
	return call.denied === true ? call.deniedReply : undefined;
}

/**
 * Upstream `Ju`: an errored result that is one of Claude Code's own refusal or interruption notices reads as an
 * outcome rather than an error. A refusal is "Denied" unless it cut a running call short; a refusal the user
 * answered with a reply is not a bare notice, so its reply shows instead. A cut-short call with output of its own
 * is no notice either.
 */
export function noticeOutcome(call: ClientToolCall): ToolOutcome | undefined
{
	const {result} = call;
	if (call.isError !== true || !result || typedReply(call) !== undefined) return undefined;
	const refused = call.denied === true || parseToolRejection(result) !== null;
	if (
		!refused &&
		!isInterruptedToolResult(
			{
				text: result,
			},
		)
	)
		return undefined;
	if (call.interrupted !== true && (call.stopped === true || refused)) return "denied";
	if (isStoppedWhileRunningNotice(result)) return "stoppedRunning";
	return call.neverRan === true ? "neverBegan" : "interrupted";
}

/**
 * A failed call's own error text, unless how it ended is already told by a named file problem, an outcome, a typed
 * reply or a block reason.
 */
export function rawError(call: ClientToolCall): string | undefined
{
	if (call.isError !== true || call.blocked === true) return undefined;
	if (fileRefusal(call.name, call.result) !== undefined) return undefined;
	return noticeOutcome(call) === undefined && typedReply(call) === undefined ? nonEmpty(call.result) : undefined;
}
