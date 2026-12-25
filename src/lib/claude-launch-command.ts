import {EFFORT_LEVELS as LAUNCH_EFFORT_LEVELS, LAUNCH_SETTINGS_VALUES} from "./launch-options";

const EFFORT_LEVELS: ReadonlySet<string> = new Set(LAUNCH_EFFORT_LEVELS);
const PERMISSION_MODES = new Set(["acceptEdits", "auto", "bypassPermissions", "default", "manual", "dontAsk", "plan"]);

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
/** A `~/.claude/agents` agent name: no path separators, no leading dot. */
const AGENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** `--worktree` takes an optional name; only the bare form is accepted. */
const VALUELESS_FLAGS = new Set(["--fork-session", "--worktree"]);

const VALUE_FLAGS: Record<string, (value: string) => boolean> =
{
	"--resume": (value) => ID_PATTERN.test(value),
	"--resume-session-at": (value) => ID_PATTERN.test(value),
	"--model": (value) => /^[A-Za-z0-9][A-Za-z0-9._[\]-]*$/.test(value),
	"--effort": (value) => EFFORT_LEVELS.has(value),
	"--permission-mode": (value) => PERMISSION_MODES.has(value),
	"--agent": (value) => AGENT_PATTERN.test(value),
	// Only fast mode and Ultracode; arbitrary settings JSON could set hooks or an apiKeyHelper.
	"--settings": (value) => LAUNCH_SETTINGS_VALUES.has(value),
};

/** Returns an error message, or null when `args` only uses the supported launch flags. */
export function validateClaudeLaunchArgs(args: readonly string[]): string | null
{
	const seen = new Set<string>();
	const remaining = [...args];
	for (let flag = remaining.shift(); flag !== undefined; flag = remaining.shift())
	{
		if (seen.has(flag)) return "duplicate claude argument";
		seen.add(flag);

		if (VALUELESS_FLAGS.has(flag)) continue;

		const isValid = VALUE_FLAGS[flag];
		if (!isValid) return "unsupported claude argument";

		const value = remaining.shift();
		if (value === undefined) return `${flag} requires a value`;
		if (!isValid(value)) return `invalid value for ${flag}`;
	}

	for (const flag of ["--fork-session", "--resume-session-at"])
	{
		if (seen.has(flag) && !seen.has("--resume")) return `${flag} requires --resume`;
	}
	if (seen.has("--worktree") && seen.has("--resume")) return "--worktree cannot be used with --resume";
	return null;
}

function shellQuote(value: string): string
{
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

function shellWord(value: string): string
{
	return /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : shellQuote(value);
}

export interface ClaudeLaunchCommand
{
	/** Omitted to run in the terminal's current directory. */
	cwd?: string;
	prompt?: string;
	args?: readonly string[];
}

/**
 * `--` before the prompt where the CLI would misread it: a leading dash looks
 * like a flag, and `--worktree` takes the next word as the worktree's name.
 */
function promptSeparator(args: readonly string[], prompt: string): string[]
{
	return prompt.startsWith("-") || args.at(-1) === "--worktree" ? ["--"] : [];
}

/**
 * The CLI runs a prompt equal to one of its subcommands (`update`, `mcp`) as
 * that subcommand, even after `--`. A trailing space keeps any one-word prompt
 * from matching and reads the same to Claude.
 */
function promptArgument(prompt: string): string
{
	return /\s/.test(prompt) ? prompt : `${prompt} `;
}

/** The argv that starts `claude` with the prompt as its positional argument. */
export function buildClaudeArgv({prompt, args = []}: Omit<ClaudeLaunchCommand, "cwd">): string[]
{
	return [
		"claude",
		...args,
		...(prompt === undefined ? [] : [...promptSeparator(args, prompt), promptArgument(prompt)]),
	];
}

/** POSIX shell command that starts the same session herdr would, for copy-to-clipboard fallback. */
export function buildClaudeCopyCommand({cwd, prompt, args = []}: ClaudeLaunchCommand): string
{
	const words = ["claude", ...args.map(shellWord)];
	if (prompt !== undefined) words.push(...promptSeparator(args, prompt), shellQuote(promptArgument(prompt)));
	const command = words.join(" ");
	return cwd === undefined ? command : `cd ${shellQuote(cwd)} && ${command}`;
}
