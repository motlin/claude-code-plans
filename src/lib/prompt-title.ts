import {cleanPromptParts} from "./prompt-parts";
import {stripCommandTags} from "./session-utils";

const ARG_BLOCK_RE = /<(description|instructions|arguments|args|user-request)>([\s\S]*?)<\/\1>/;
const ARG_TAG_RE = /<\/?(?:description|instructions|arguments|args|user-request)>/g;

/**
 * Reduce an expanded slash-command prompt to the user's own words. Command
 * bodies wrap `$ARGUMENTS` in a block such as `<description>`, so that block is
 * the intent and everything around it is template boilerplate. When the user
 * passed no arguments the block is empty and the command's own opening line is
 * the best summary available.
 *
 * Only ever applied to `isMeta` prompts. A command body is injected by the CLI
 * rather than typed, and it carries no markers of its own — the `<command-name>`
 * header lands in a separate record — so `isMeta` is the only signal that these
 * tags are template scaffolding and not something the user pasted.
 */
function stripCommandBoilerplate(text: string): string
{
	const match = text.match(ARG_BLOCK_RE);
	const rawArgs = match?.[2];
	if (match && rawArgs !== undefined)
	{
		const args = rawArgs.trim();
		if (args) return args;

		const openingLine = text.slice(0, match.index).trim().split("\n")[0];
		if (openingLine) return openingLine;
	}
	return text.replace(ARG_TAG_RE, "");
}

const SKILL_LAUNCH_RE = /^Base directory for this skill: (\S+)/;
const PLUGIN_SKILL_DIR_RE = /\/plugins\/cache\/[^/]+\/([^/]+)\/[^/]+\/skills\/([^/]+)\/?$/;
const SKILL_ARGUMENTS_RE = /\nARGUMENTS: ([\s\S]*)$/;

/**
 * The words a skill launch body stands for: the arguments the user passed, else
 * the slash command (`/plugin:skill`, `/skill` for a project or user skill).
 * The CLI injects the skill's whole SKILL.md behind its base-directory line, and
 * the slash command record itself carries no title, so this body is all a
 * session started by a bare skill has to be titled by.
 */
function skillLaunchTitle(text: string): string | null
{
	const dir = text.match(SKILL_LAUNCH_RE)?.[1];
	if (dir === undefined) return null;
	const args = text.match(SKILL_ARGUMENTS_RE)?.[1]?.trim();
	if (args) return args;
	const plugin = dir.match(PLUGIN_SKILL_DIR_RE);
	if (plugin) return `/${plugin[1]}:${plugin[2]}`;
	return `/${dir.replace(/\/+$/, "").split("/").pop() ?? ""}`;
}

/**
 * The words that name a typed prompt, as upstream's `ji` picks them: its text without the `@"path"` tokens it starts
 * with, else the names of those files. A prompt whose markers hold everything it says is named by its diff comments,
 * its snippets or the quote it replies to.
 */
function typedPromptTitle(text: string): string
{
	const {replyQuote, snippets, annotations, files, pieces} = cleanPromptParts(text);
	const candidates = [
		pieces
			.filter((piece) => piece.kind === "text")
			.map((piece) => piece.text)
			.join(" "),
		files.map((file) => file.fileName).join(", "),
		annotations
			.map((annotation) => annotation.body)
			.join(" ")
			.trim(),
		snippets.map((snippet) => snippet.label ?? snippet.text).join(", "),
		replyQuote ?? "",
	];
	return candidates.find((candidate) => candidate !== "") ?? stripCommandTags(text);
}

/** The words a body the CLI injected for a slash command or skill stands for. */
function expandedCommandTitle(body: string): string
{
	return skillLaunchTitle(body) ?? stripCommandBoilerplate(body);
}

/** The user's own words, with command scaffolding, sent-prompt markup and line breaks removed. */
function titleText(
	text: string,
	options?:
	{
		isMeta?: boolean;
	},
): string
{
	const words = options?.isMeta === true ? expandedCommandTitle(stripCommandTags(text)) : typedPromptTitle(text);
	return words.replace(/\s+/g, " ").trim();
}

/**
 * Words that name no work of their own: bare affirmations, acknowledgements,
 * and continuations. A prompt built only from these is an answer to something
 * the assistant asked, not a request.
 */
const CONTINUATION_WORDS = new Set([
	"again",
	"ahead",
	"all",
	"and",
	"any",
	"carry",
	"continue",
	"cool",
	"correct",
	"do",
	"done",
	"exactly",
	"fine",
	"go",
	"going",
	"good",
	"great",
	"hm",
	"hmm",
	"indeed",
	"it",
	"k",
	"keep",
	"more",
	"n",
	"nah",
	"next",
	"nice",
	"no",
	"nope",
	"now",
	"of",
	"ok",
	"okay",
	"on",
	"one",
	"perfect",
	"please",
	"proceed",
	"resume",
	"right",
	"sounds",
	"still",
	"sure",
	"thank",
	"thanks",
	"that",
	"the",
	"them",
	"then",
	"these",
	"this",
	"those",
	"thx",
	"to",
	"try",
	"up",
	"x",
	"y",
	"ya",
	"yeah",
	"yep",
	"yes",
	"you",
	"yup",
]);

/** Shorter than this and a prompt cannot say what a session is for. */
const MIN_INFORMATIVE_LENGTH = 3;

/**
 * Whether a user message says anything about the work a session does. A
 * session resumed or continued opens with the user answering an earlier
 * question -- "yes", "x", "resume" -- and a title built from that record names
 * nothing, so the title falls through to the next message that does.
 *
 * Word matching is deliberately ASCII-only: a prompt written in a script this
 * list cannot spell has no continuation words to find and counts as informative
 * on its length alone.
 */
export function isInformativePrompt(
	text: string,
	options?:
	{
		isMeta?: boolean;
	},
): boolean
{
	const cleaned = titleText(text, options);
	if (cleaned.length < MIN_INFORMATIVE_LENGTH) return false;
	const words = cleaned.toLowerCase().match(/[a-z0-9']+/g);
	if (words === null) return true;
	return !words.every((word) => CONTINUATION_WORDS.has(word));
}

export function extractSessionTitle(
	text: string,
	fallback?: string,
	options?:
	{
		isMeta?: boolean;
	},
): string
{
	const cleaned = titleText(text, options);
	if (!cleaned) return fallback ?? "Untitled Session";

	if (cleaned.length <= 80) return cleaned;

	const truncated = cleaned.slice(0, 80);
	const lastSpace = truncated.lastIndexOf(" ");
	if (lastSpace > 40)
	{
		return truncated.slice(0, lastSpace) + "...";
	}
	return truncated + "...";
}
