import {nonEmpty} from "./non-empty";

/** The user's login shell, as the server's environment names it. */
export function loginShell(): string
{
	return nonEmpty(process.env["SHELL"]) ?? "/bin/zsh";
}
