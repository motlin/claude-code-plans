/** Upstream's shell tools and the language each one's commands are written in. */
const SHELL_LANGUAGES =
{
	Bash: "bash",
	PowerShell: "powershell",
} as const;

type ShellToolName = keyof typeof SHELL_LANGUAGES;
export type ShellLanguage = (typeof SHELL_LANGUAGES)[ShellToolName];

export function isShellTool(name: string): name is ShellToolName
{
	return Object.hasOwn(SHELL_LANGUAGES, name);
}

/** The language a shell tool's command is written in, or undefined for any other tool. */
export function shellLanguage(name: string): ShellLanguage | undefined
{
	return isShellTool(name) ? SHELL_LANGUAGES[name] : undefined;
}
