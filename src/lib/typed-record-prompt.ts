import {z} from "zod";
import {isRecord} from "./narrow";
import {cleanPromptText, isRequestInterrupted, parseBashInput, parseBashOutput} from "./session-utils";
import {isCaveatLine, isCommandLine, isStdoutLine} from "./transcript";

/**
 * The fields of a user/assistant `message` the session readers use. Loose, not
 * the strict JsonlRecordSchema: a record that drifts from the strict schema
 * should still render here.
 */
export const RawMessageSchema = z.looseObject(
	{
		role: z.string().optional(),
		content: z
			.union([
				z.string(),
				z.array(
					z.looseObject(
						{
							type: z.string(),
							text: z.string().optional(),
							thinking: z.string().optional(),
							name: z.string().optional(),
							id: z.string().optional(),
							input: z.looseObject({}).optional(),
							tool_use_id: z.string().optional(),
							content: z.unknown().optional(),
							is_error: z.boolean().optional(),
							source: z
								.looseObject(
									{
										type: z.string(),
										media_type: z.string(),
										data: z.string(),
									},
								)
								.optional(),
						},
					),
				),
			])
			.optional(),
	},
);

const SHELL_COMPLETION_RE = /^(?:Already up to date|Done in \d+(?:\.\d+)?(?:ms|s)(?: using \S+)?)/;

function isPastedShellOutput(text: string): boolean
{
	const lines = text
		.trim()
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	const [first, ...rest] = lines;
	return (
		lines.length >= 3 &&
		first !== undefined &&
		/^>\s+\S/.test(first) &&
		rest.some((line) => SHELL_COMPLETION_RE.test(line))
	);
}

export function isSessionTitlePrompt(text: string): boolean
{
	if (!text.trim() || isPastedShellOutput(text) || isRequestInterrupted(text)) return false;
	const line =
	{
		type: "user" as const,
		message:
		{
			content: text,
		},
		lineIndex: 0,
	};
	return !isCaveatLine(line) && !isCommandLine(line) && !isStdoutLine(line);
}

/**
 * The text a user record's bubble shows, or null when the user typed none of it:
 * meta and compact-summary records, tool results, slash commands with their
 * caveat and stdout, bash-mode records, interruptions, and anything left empty
 * once the harness tags the bubble hides (`<task-notification>`,
 * `<system-reminder>`, ...) are stripped.
 */
export function typedRecordPromptText(obj: unknown): string | null
{
	if (!isRecord(obj) || obj["type"] !== "user") return null;
	if (obj["isMeta"] === true || obj["isCompactSummary"] === true || obj["isVisibleInTranscriptOnly"] === true)
	{
		return null;
	}
	const message = RawMessageSchema.safeParse(obj["message"]);
	const content = message.success ? message.data.content : undefined;
	if (content === undefined) return null;
	const texts =
		typeof content === "string"
			? [content]
			: content.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : []));
	for (const text of texts)
	{
		if (!isSessionTitlePrompt(text) || parseBashInput(text) !== null || parseBashOutput(text) !== null) continue;
		const cleaned = cleanPromptText(text);
		if (cleaned !== "") return cleaned;
	}
	return null;
}
