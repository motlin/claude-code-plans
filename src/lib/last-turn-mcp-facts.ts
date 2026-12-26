import {cleanPromptText, isRequestInterrupted, parseBashInput, parseBashOutput} from "./session-utils";
import type {ToolResultInfo} from "./sessions";
import type {MessageSessionLine, SessionLine} from "./transcript";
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

/** The prompt the user typed in a line, or undefined for tool results, `!` commands and text the CLI injected. */
function typedPrompt(line: MessageSessionLine): string | undefined
{
	if (line.isCompactSummary === true || !isPrompt(line)) return undefined;
	const text = promptText(line);
	if (text === undefined || isRequestInterrupted(text)) return undefined;
	if (parseBashInput(text) !== null || parseBashOutput(text) !== null) return undefined;
	const cleaned = cleanPromptText(text);
	return cleaned === "" ? undefined : cleaned;
}

/**
 * The last turn's MCP facts, as upstream's `I_`/`P_`/`N_` (c73f45bc3) collect them. Each typed prompt starts a new turn.
 */
export function lastTurnMcpFacts(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): LastTurnMcpFacts
{
	let prompt = "";
	let replyTail = "";
	let failedMcpTools = new Set<string>();
	for (const line of lines)
	{
		if (line.type !== "user" && line.type !== "assistant") continue;
		const typed = typedPrompt(line);
		if (typed !== undefined)
		{
			prompt = typed;
			replyTail = "";
			failedMcpTools = new Set();
			continue;
		}
		const content = line.message?.content;
		if (line.type !== "assistant" || content === undefined) continue;
		const blocks =
			typeof content === "string"
				? [
						{
							type: "text" as const,
							text: content,
						},
					]
				: content;
		const texts = blocks.flatMap((block) => (block.type === "text" ? [block.text] : []));
		if (texts.length > 0) replyTail = texts.join("\n").slice(-REPLY_TAIL_CHARS);
		for (const block of blocks)
		{
			if (block.type !== "tool_use" || !block.name.startsWith("mcp__")) continue;
			if (toolResultMap.get(block.id)?.isError === true) failedMcpTools.add(block.name);
		}
	}
	return {
		prompt,
		replyTail,
		failedMcpTools: [...failedMcpTools],
	};
}
