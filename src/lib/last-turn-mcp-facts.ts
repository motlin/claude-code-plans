import {asRecord, isRecord} from "./narrow";
import {cleanPromptText, isRequestInterrupted, parseBashInput, parseBashOutput} from "./session-utils";
import {isPrompt, promptText} from "./transcript-chain";

/** What a session's last turn says about its MCP servers. */
export interface LastTurnMcpFacts
{
	/** The turn's prompt as its bubble shows it. */
	prompt: string;
	/** The end of the turn's last assistant text. */
	replyTail: string;
	/** The full names of the MCP tools with a failed call, each once. */
	failedMcpTools: string[];
}

/** How much of the reply upstream's turn walk (`I_` in c73f45bc3) keeps. */
const REPLY_TAIL_CHARS = 600;

/** The prompt the user typed in a record, or undefined for tool results, `!` commands and text the CLI injected. */
function typedPrompt(record: Record<string, unknown>): string | undefined
{
	if (record["isCompactSummary"] === true || !isPrompt(record)) return undefined;
	const text = promptText(record);
	if (text === undefined || isRequestInterrupted(text)) return undefined;
	if (parseBashInput(text) !== null || parseBashOutput(text) !== null) return undefined;
	const cleaned = cleanPromptText(text);
	return cleaned === "" ? undefined : cleaned;
}

/**
 * The last turn's MCP facts from a session's transcript records, oldest first, as upstream's
 * `I_`/`P_`/`N_` (c73f45bc3) collect them. Each typed prompt starts a new turn.
 */
export function lastTurnMcpFacts(records: readonly unknown[]): LastTurnMcpFacts
{
	let prompt = "";
	let replyTail = "";
	let mcpToolsById = new Map<string, string>();
	let failedMcpTools = new Set<string>();
	for (const value of records)
	{
		const record = asRecord(value);
		if (record === undefined || record["isSidechain"] === true) continue;
		const typed = typedPrompt(record);
		if (typed !== undefined)
		{
			prompt = typed;
			replyTail = "";
			mcpToolsById = new Map();
			failedMcpTools = new Set();
			continue;
		}
		const content = asRecord(record["message"])?.["content"];
		const blocks = Array.isArray(content) ? content.filter(isRecord) : [];
		if (record["type"] === "assistant")
		{
			const texts =
				typeof content === "string"
					? [content]
					: blocks.flatMap((block) =>
							block["type"] === "text" && typeof block["text"] === "string" ? [block["text"]] : [],
						);
			if (texts.length > 0) replyTail = texts.join("\n").slice(-REPLY_TAIL_CHARS);
			for (const {type, id, name} of blocks)
			{
				if (type !== "tool_use" || typeof id !== "string" || typeof name !== "string") continue;
				if (name.startsWith("mcp__")) mcpToolsById.set(id, name);
			}
		}
		else if (record["type"] === "user")
		{
			for (const block of blocks)
			{
				const id = block["tool_use_id"];
				if (block["type"] !== "tool_result" || block["is_error"] !== true || typeof id !== "string") continue;
				const name = mcpToolsById.get(id);
				if (name !== undefined) failedMcpTools.add(name);
			}
		}
	}
	return {
		prompt,
		replyTail,
		failedMcpTools: [...failedMcpTools],
	};
}
