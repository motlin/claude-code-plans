import type {SessionLine} from "./transcript";

/** A typed command the CLI has no command for. */
export interface UnknownCommand
{
	/** The answer's own id, so each mistyped command counts once. */
	key: string;
	name: string;
	args: string;
}

const UNKNOWN_COMMAND = /^Unknown command: \/(\S+)$/;
const UNKNOWN_COMMAND_ARGS = /^Args from unknown skill: ([\s\S]*)$/;

/**
 * The last unknown command a notice line answers. The CLI writes no prompt for one, only this notice and, when the
 * command had arguments, a second one right after with them.
 */
export function unknownCommandIn(line: SessionLine): UnknownCommand | null
{
	if (line.type !== "hook-notice") return null;
	const texts = line.notices.map(({message}) => (typeof message === "string" ? message : ""));
	const index = texts.findLastIndex((text) => UNKNOWN_COMMAND.test(text));
	const name = UNKNOWN_COMMAND.exec(texts[index] ?? "")?.[1];
	if (name === undefined) return null;
	return {
		key: line.notices[index]?.uuid ?? `line:${line.lineIndex}:${index}`,
		name,
		args: UNKNOWN_COMMAND_ARGS.exec(texts[index + 1] ?? "")?.[1] ?? "",
	};
}
