import type {SessionLine} from "./transcript";

/** A typed command the CLI has no command for. */
export interface UnknownCommand
{
	/** The answer's own id, so each mistyped command counts once. */
	key: string;
	name: string;
	args: string;
	/** The answer's own record index: adjacent notices share a line, whose index is only the first one's. */
	lineIndex: number;
}

const UNKNOWN_COMMAND = /^Unknown command: \/(\S+)$/;
const UNKNOWN_COMMAND_ARGS = /^Args from unknown skill: ([\s\S]*)$/;

/**
 * The unknown commands a notice line answers, in order. The CLI writes no prompt for one, only this notice and, when the
 * command had arguments, a second one right after with them.
 */
export function unknownCommandsIn(line: SessionLine): UnknownCommand[]
{
	if (line.type !== "hook-notice") return [];
	const texts = line.notices.map(({message}) => (typeof message === "string" ? message : ""));
	return line.notices.flatMap(({uuid, lineIndex}, index) =>
	{
		const name = UNKNOWN_COMMAND.exec(texts[index] ?? "")?.[1];
		if (name === undefined) return [];
		return [
			{
				key: uuid ?? `line:${lineIndex}`,
				name,
				args: UNKNOWN_COMMAND_ARGS.exec(texts[index + 1] ?? "")?.[1] ?? "",
				lineIndex,
			},
		];
	});
}
