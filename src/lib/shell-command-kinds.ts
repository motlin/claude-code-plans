import type {ShellLanguage} from "./shell-tools";

/**
 * Whether a shell command runs a check or commits (upstream's `flint` command reader `u_`, c73f45bc3), with upstream's
 * tool lists. Only the first word of each simple command counts, so a quoted or searched-for "git commit" doesn't.
 */

/** Upstream's `Tg`: programs that are a check by themselves. */
const CHECK_PROGRAMS: ReadonlySet<string> = new Set([
	"vitest",
	"jest",
	"pytest",
	"unittest",
	"rspec",
	"phpunit",
	"ctest",
	"tsc",
	"tsgo",
	"vue-tsc",
	"mypy",
	"pyright",
	"basedpyright",
	"eslint",
	"oxlint",
	"flake8",
	"pylint",
	"rubocop",
	"phpstan",
	"golangci-lint",
]);

/** Upstream's `Og` and `kg`: task runners, and the task names that make them a check. */
const TASK_RUNNERS: ReadonlySet<string> = new Set([
	"yarn",
	"npm",
	"npx",
	"pnpm",
	"bun",
	"turbo",
	"nx",
	"make",
	"go",
	"cargo",
	"gradle",
	"gradlew",
	"mvn",
	"dotnet",
	"mix",
	"swift",
	"sbt",
	"flutter",
	"deno",
	"rake",
	"bazel",
]);
const CHECK_TASKS: ReadonlySet<string> = new Set(["test", "typecheck", "type-check", "lint"]);

/** Upstream's `Dg`: a check program asked only about itself. */
const INFORMATION_FLAGS: ReadonlySet<string> = new Set(["--version", "--help", "--init", "-h", "-V"]);

/** Upstream's `Ag`, with the wrappers whose own flags are skipped. */
const LEADING_WORDS: ReadonlySet<string> = new Set([
	"if",
	"then",
	"elif",
	"else",
	"while",
	"until",
	"do",
	"{",
	"!",
	"time",
	"nohup",
	"env",
	"nice",
	"caffeinate",
	"timeout",
	"gtimeout",
]);

/** The runners that take a program (upstream's `e_`), with the word that must or may come between. */
const PROGRAM_RUNNERS: ReadonlyMap<string, string | null> = new Map([
	["npx", null],
	["bunx", null],
	["bun", null],
	["pnpm", "exec"],
	["yarn", "exec"],
	["uv", "run"],
	["poetry", "run"],
	["bundle", "exec"],
	["python", "-m"],
	["python3", "-m"],
]);

/** Upstream's `Ng`: the `git` options that take a value. */
const GIT_VALUE_OPTIONS: ReadonlySet<string> = new Set([
	"-C",
	"-c",
	"--git-dir",
	"--work-tree",
	"--namespace",
	"--super-prefix",
	"--config-env",
	"--attr-source",
]);

/** One simple command's end or one word, by shell: `\` escapes in Bash, and the backtick does in PowerShell. */
const TOKENS: Readonly<Record<ShellLanguage, RegExp>> =
{
	bash: /(?<break>[;&|()\n]+)|(?<word>(?:\\[^]|"(?:\\[^]|[^"\\])*"|'[^']*'|[^\s;&|()"'\\])+)/g,
	powershell: /(?<break>[;&|()\n]+)|(?<word>(?:`[^]|"(?:`[^]|[^"`])*"|'[^']*'|[^\s;&|()"'`])+)/g,
};

/** The words of each simple command, quotes removed. */
function simpleCommands(command: string, language: ShellLanguage): string[][]
{
	const commands: string[][] = [[]];
	for (const {groups} of command.matchAll(TOKENS[language]))
	{
		const word = groups?.["word"];
		if (word === undefined) commands.push([]);
		else commands.at(-1)?.push(word.replaceAll(/["']/g, ""));
	}
	return commands;
}

/** Drops assignments, shell keywords and wrappers such as `timeout 60` from the front. */
function withoutPrefix(words: readonly string[]): readonly string[]
{
	let start = 0;
	let wrapped = false;
	for (const word of words)
	{
		const skipped =
			/^[A-Za-z_]\w*=/.test(word) ||
			LEADING_WORDS.has(word) ||
			(wrapped && /^(?:-|\d+(?:\.\d+)?[smhd]?$)/.test(word));
		if (!skipped) break;
		wrapped ||= LEADING_WORDS.has(word);
		start += 1;
	}
	return words.slice(start);
}

const programName = (word: string | undefined): string => word?.slice(word.lastIndexOf("/") + 1) ?? "";

function runsCheckProgram([first, second, third]: readonly string[]): boolean
{
	const program = programName(first);
	if (program === "ruff") return second === "check" && !INFORMATION_FLAGS.has(third ?? "");
	return CHECK_PROGRAMS.has(program) && !INFORMATION_FLAGS.has(second ?? "");
}

function isCheck(words: readonly string[]): boolean
{
	if (runsCheckProgram(words)) return true;
	const program = programName(words[0]);
	const between = PROGRAM_RUNNERS.get(program);
	if (between !== undefined && runsCheckProgram(words.slice(words[1] === between ? 2 : 1))) return true;
	if (program === "go" && words[1] === "vet") return true;
	if (program === "cargo" && (words[1] === "check" || words[1] === "clippy")) return true;
	return (
		TASK_RUNNERS.has(program) &&
		words.slice(1).some((word) => word.split(":").some((part) => CHECK_TASKS.has(part)))
	);
}

function isCommit(words: readonly string[]): boolean
{
	if (programName(words[0]) !== "git") return false;
	let index = 1;
	while (words[index]?.startsWith("-") === true) index += GIT_VALUE_OPTIONS.has(words[index] ?? "") ? 2 : 1;
	return words[index] === "commit";
}

export function shellCommandKinds(
	command: string,
	language: ShellLanguage,
):
{
	check: boolean;
	commit: boolean;
}
{
	const commands = simpleCommands(command, language).map(withoutPrefix);
	return {
		check: commands.some(isCheck),
		commit: commands.some(isCommit),
	};
}
