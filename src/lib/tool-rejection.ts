/**
 * Claude Code writes the same `tool_result` boilerplate whenever the user
 * rejects a tool call, whichever tool it was, optionally followed by the words
 * the user typed instead. Shared by the renderers that collapse that text to a
 * status line.
 */
import {MEMORY_NOTE} from "./tool-interruption";

export interface ToolRejection
{
	/** The user's own words, when they rejected the call with feedback. */
	feedback?: string;
}

const REJECTION_PREFIX = "The user doesn't want to proceed with this tool use.";
const USER_FEEDBACK_RE = /To tell you how to proceed, the user said:\s*([\s\S]*)$/;

/** Returns null when the text is not a rejection result. */
export function parseToolRejection(text: string): ToolRejection | null
{
	if (!text.startsWith(REJECTION_PREFIX)) return null;
	// The CLI may append its memory note after the person's words; it is not theirs.
	const said = USER_FEEDBACK_RE.exec(text)?.[1];
	const feedback = (said?.endsWith(MEMORY_NOTE) ? said.slice(0, -MEMORY_NOTE.length) : said)?.trim();
	return feedback
		?
			{
				feedback,
			}
		: {};
}

/** Upstream `Kc`'s stand-in comment for a refusal the person gave no words for. */
const NO_COMMENT = "Denied by user";

/**
 * The words the person typed when they denied a call (upstream `Kc`): the record's `userFeedback`
 * when the result text carries it, else the reply after a refusal notice in records that predate
 * `userFeedback`. The CLI's "Denied by user" stand-in is no reply.
 */
export function deniedReply(text: string, userFeedback: string | undefined): string | undefined
{
	const comment = userFeedback === undefined ? parseToolRejection(text)?.feedback : userFeedback.trim();
	if (!comment || comment === NO_COMMENT || !text.includes(comment)) return undefined;
	return comment;
}
