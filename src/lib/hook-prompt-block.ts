/**
 * Parser for the CLI's hook-block notices (upstream cc20d4321 `Dc`).
 * A UserPromptSubmit/UserPromptExpansion hook that blocks a prompt leaves a
 * `system/informational` record whose content this splits into the hook's
 * reason and the prompt it stopped.
 */

import type {PromptHookNotice} from "./schemas";
import {maskAndCap} from "./secret-mask";

export type HookMessage =
	|
	  {
			kind: "blocked";
			label: string;
			reason: string;
			originalPrompt?: string;
	  }
	|
	  {
			kind: "stopped";
			label: string;
			reason: string;
	  };

const BLOCKED_PATTERN = /^(?:UserPromptSubmit|UserPromptExpansion) operation blocked by hook:/;
const ORIGINAL_PROMPT_SEPARATOR = "\n\nOriginal prompt: ";
const STOPPED_PREFIX = "Operation stopped by hook";

/** Splits `text` by the record's own offsets; null when they don't fit it, e.g. after ANSI codes were stripped. */
function parseByOffsets(text: string, notice: PromptHookNotice): HookMessage | null
{
	const {kind, reasonAt, promptAt, contentLength} = notice;
	if (contentLength !== text.length || reasonAt > text.length) return null;
	const label = text.slice(0, reasonAt).trimEnd().replace(/:$/, "");
	if (kind !== "stopped" && kind !== "blocked") return null;
	if (kind === "stopped" || promptAt === undefined)
	{
		return {
			kind,
			label,
			reason: text.slice(reasonAt).trim(),
		};
	}
	// The blank line before the prompt's own label ends the reason.
	const beforePrompt = text.slice(reasonAt, promptAt);
	const reasonEnd = beforePrompt.lastIndexOf("\n\n");
	if (reasonEnd === -1 || promptAt > text.length) return null;
	return {
		kind,
		label,
		reason: beforePrompt.slice(0, reasonEnd).trim(),
		originalPrompt: text.slice(promptAt),
	};
}

/** Reads the record's `promptHookNotice` offsets first, then the CLI's wording. */
export function parseHookMessage(text: string, notice?: PromptHookNotice): HookMessage | null
{
	const byOffsets = notice === undefined ? null : parseByOffsets(text, notice);
	if (byOffsets !== null) return byOffsets;
	const match = BLOCKED_PATTERN.exec(text);
	if (match)
	{
		const label = match[0].slice(0, -1);
		const rest = text.slice(match[0].length);
		const separator = rest.indexOf(ORIGINAL_PROMPT_SEPARATOR);
		return separator === -1
			?
				{
					kind: "blocked",
					label,
					reason: rest.trim(),
				}
			:
				{
					kind: "blocked",
					label,
					reason: rest.slice(0, separator).trim(),
					originalPrompt: rest.slice(separator + ORIGINAL_PROMPT_SEPARATOR.length),
				};
	}
	if (text.startsWith(STOPPED_PREFIX))
	{
		return {
			kind: "stopped",
			label: STOPPED_PREFIX,
			reason: text.slice(STOPPED_PREFIX.length).replace(/^:\s*/, "").trim(),
		};
	}
	return null;
}

/**
 * Leads a blocked prompt's reason with the hook's own words (upstream c39f31ec0 `$N`): `hint` is the last
 * occurrence of `hookWords`, and `detail` the text around it without the `[command]:` brackets. Without
 * words, or when the reason doesn't hold them, the hint is the whole reason. Both texts are masked and capped.
 */
export function splitHookWords(
	reason: string,
	hookWords: string | undefined,
):
{
	hint: string;
	detail: string;
}
{
	const whole = capDetails(reason.trim());
	const words = capDetails(hookWords?.trim() ?? "");
	const at = words === "" ? -1 : whole.lastIndexOf(words);
	if (at === -1)
	{
		return {
			hint: whole,
			detail: "",
		};
	}
	const before = whole
		.slice(0, at)
		.trim()
		.replace(/^\[|\]?:$/g, "");
	const after = whole.slice(at + words.length).trim();
	return {
		hint: words,
		detail: `${before}\n${after}`.trim(),
	};
}

/** Upstream `AK` on card and marker details: secrets masked, then capped at 262144 chars plus `…`. */
export function capDetails(text: string): string
{
	return maskAndCap(text);
}
