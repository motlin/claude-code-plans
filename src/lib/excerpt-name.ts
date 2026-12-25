const NAME_MAX_CHARS = 60;

/** Upstream `Oi`: an unlabelled excerpt's accessible name, its first non-empty line capped at 60 chars. */
export function excerptName(text: string): string
{
	const line = (text.split("\n").find((each) => each.trim() !== "") ?? text).trim();
	return line.length > NAME_MAX_CHARS ? `${line.slice(0, NAME_MAX_CHARS - 1)}…` : line;
}
