import {shellCommandKinds} from "./shell-command-kinds";
import type {ToolResultInfo} from "./sessions";
import {shellLanguage} from "./shell-tools";
import type {SessionLine} from "./transcript";
import {countedEditPath, isTurnStartLine} from "./turn-changes";
import {type UnknownCommand, unknownCommandsIn} from "./unknown-command";

/** What the transcript says about the session's last turn (upstream's flint transcript facts `B_`, c73f45bc3). */
export interface FlintTurnFacts
{
	/** The prompt that started the last turn; null when the loaded transcript has none. */
	turnKey: string | null;
	/** The last message's line, which the notices written after a turn don't move. */
	lastMessageIndex: number | undefined;
	wroteFiles: boolean;
	committed: boolean;
	verified: boolean;
	checkFailed: boolean;
	/** The session's last successful write and commit calls. */
	lastWriteKey: string | null;
	lastCommitKey: string | null;
	verifiedSinceLastWrite: boolean;
	/** The mistyped command sent since the last turn, or null. */
	unknownCommand: UnknownCommand | null;
}

/** Only calls whose result is in count, and a failed call counts only as a failed check. */
export function flintTurnFacts(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): FlintTurnFacts
{
	let turn = 0;
	let lastWriteTurn: number | null = null;
	let lastVerifyTurn: number | null = null;
	const facts: FlintTurnFacts =
	{
		turnKey: null,
		lastMessageIndex: undefined,
		wroteFiles: false,
		committed: false,
		verified: false,
		checkFailed: false,
		lastWriteKey: null,
		lastCommitKey: null,
		verifiedSinceLastWrite: false,
		unknownCommand: null,
	};
	for (const line of lines)
	{
		facts.unknownCommand = unknownCommandsIn(line).at(-1) ?? facts.unknownCommand;
		if (line.type !== "user" && line.type !== "assistant") continue;
		facts.lastMessageIndex = line.lineIndex;
		if (isTurnStartLine(line))
		{
			turn += 1;
			facts.turnKey = line.uuid ?? `line:${line.lineIndex}`;
			facts.wroteFiles = false;
			facts.committed = false;
			facts.verified = false;
			facts.checkFailed = false;
			facts.unknownCommand = null;
		}
		const content = line.message?.content;
		if (line.type !== "assistant" || !Array.isArray(content)) continue;
		for (const block of content)
		{
			if (block.type !== "tool_use") continue;
			const result = toolResultMap.get(block.id);
			if (result === undefined) continue;
			if (
				countedEditPath(
					{
						...block,
						isError: result.isError,
					},
				) !== null
			)
			{
				facts.wroteFiles = true;
				facts.lastWriteKey = block.id;
				lastWriteTurn = turn;
			}
			const command = block.input["command"];
			const language = shellLanguage(block.name);
			if (language === undefined || typeof command !== "string") continue;
			const kinds = shellCommandKinds(command, language);
			if (kinds.check)
			{
				facts.verified = !result.isError;
				facts.checkFailed = result.isError;
				if (!result.isError) lastVerifyTurn = turn;
			}
			if (kinds.commit && !result.isError)
			{
				facts.committed = true;
				facts.lastCommitKey = block.id;
			}
		}
	}
	facts.verifiedSinceLastWrite =
		lastVerifyTurn !== null && (lastWriteTurn === null || lastVerifyTurn >= lastWriteTurn);
	return facts;
}
