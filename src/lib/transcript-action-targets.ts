import {markdownToPlainText} from "./markdown-plain-text";
import {mermaidBlockId, mermaidSourceKey} from "./mermaid-find";
import {cleanPromptParts} from "./prompt-parts";
import {stripCommandTags} from "./session-utils";
import {narrationProse} from "./thinking-narration";
import type {MessageSessionLine, SessionLine} from "./transcript";

/** Upstream's pin title length (`tk`). */
const CHAPTER_TITLE_LIMIT = 40;

/** What a "Pin as chapter" adds: the pinned message, the chapter's title and the message's record index. */
export interface ChapterPin
{
	afterId: string;
	title: string;
	recordIndex: number;
}

/** The start of a turn's text on one line, as its heading quotes it. */
function headingPreview(text: string): string
{
	return text.replace(/\s+/g, " ").trim().slice(0, 80);
}

/** The screen-reader heading of a reply. */
export function assistantHeading(text: string): string
{
	const preview = headingPreview(text);
	return preview === "" ? "Claude responded" : `Claude responded: ${preview}`;
}

/**
 * The screen-reader heading of a sent message: upstream's user entry (c01e7498d) quotes only the words, never the
 * files, quotes, excerpts or diff comments drawn beside them, and gives a message without words no heading.
 */
export function userHeading(text: string): string | null
{
	const words = cleanPromptParts(text)
		.pieces.filter((piece) => piece.kind === "text")
		.map((piece) => piece.text)
		.join(" ");
	const preview = headingPreview(words);
	return preview === "" ? null : `You said: ${preview}`;
}

/** A message's text and narration blocks as written, joined by blank lines; empty for tool-only turns. */
export function messageText(line: MessageSessionLine): string
{
	const content = line.message?.content;
	if (!content) return "";
	if (typeof content === "string") return stripCommandTags(content);
	return content
		.flatMap((block) =>
		{
			if (block.type === "text" && typeof block.text === "string") return [block.text];
			const narration = narrationProse(block);
			return narration === null ? [] : [narration];
		})
		.join("\n\n");
}

/**
 * Upstream `ECe`'s text for one message: its prose as plain text. A reply's text and narration blocks are upstream's
 * "diagram" context, so each drawable mermaid fence in one counts only while `mermaidSourceShown` reports its source
 * shown, keyed by {@link mermaidSourceKey} with the block's {@link mermaidBlockId}.
 */
export function messageSearchText(line: MessageSessionLine, mermaidSourceShown: (key: string) => boolean): string
{
	const content = line.message?.content;
	if (line.type !== "assistant" || line.isApiErrorMessage === true || !Array.isArray(content))
		return markdownToPlainText(messageText(line));
	return content
		.flatMap((block, index) =>
		{
			const prose = block.type === "text" && typeof block.text === "string" ? block.text : narrationProse(block);
			if (prose === null || prose.trim() === "") return [];
			const blockId = mermaidBlockId(line.uuid, index);
			return [
				markdownToPlainText(
					prose,
					{
						mermaidSourceShown: (code) => mermaidSourceShown(mermaidSourceKey(blockId, code)),
					},
				),
			];
		})
		.join("\n\n");
}

function findMessage(lines: readonly SessionLine[], uuid: string): MessageSessionLine | undefined
{
	return lines.find(
		(line): line is MessageSessionLine => (line.type === "user" || line.type === "assistant") && line.uuid === uuid,
	);
}

/**
 * The message a "Fork from here" resumes at. An assistant turn keeps itself;
 * a prompt forks from the turn before it, so the fork waits at the prompt
 * instead of replaying it unanswered. A message the page has not loaded, or
 * the session's first prompt, forks at its own uuid.
 */
export function forkPointFor(lines: readonly SessionLine[], uuid: string): string
{
	const line = findMessage(lines, uuid);
	if (line?.type === "user" && line.parentUuid !== undefined) return line.parentUuid;
	return uuid;
}

/** Upstream's pin title (`ik`): the first non-empty line, trimmed and cut at 40 characters, with an ellipsis when it was longer. */
export function chapterTitle(text: string): string
{
	const line = (text.split("\n").find((part) => part.trim().length > 0) ?? text).trim();
	const title = line.slice(0, CHAPTER_TITLE_LIMIT);
	return line.length > CHAPTER_TITLE_LIMIT ? `${title}…` : title;
}

/**
 * The chapter a "Pin as chapter" on this message would add, titled from `titleText` when given instead of the
 * message's own text, or null when the page does not hold it.
 */
export function chapterFor(lines: readonly SessionLine[], uuid: string, titleText?: string): ChapterPin | null
{
	const line = findMessage(lines, uuid);
	if (line === undefined) return null;
	const source = titleText ?? messageText(line);
	const text = line.type === "assistant" ? markdownToPlainText(source) : source;
	const title = chapterTitle(text);
	return {
		afterId: uuid,
		title: title === "" ? "Tool calls" : title,
		recordIndex: line.lineIndex,
	};
}
