import {execFile, execFileSync} from "node:child_process";
import {mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {promisify} from "node:util";
import {withStdinFile} from "./helpers/stdin-file";

const execFileAsync = promisify(execFile);

/**
 * Deletes every GIT_* variable from `environment`. A git hook or a linked worktree
 * exports GIT_DIR, GIT_INDEX_FILE and friends, and a test git command that inherits
 * them targets the developer's repository instead of its temporary fixture.
 */
export function scrubGitEnvironment(environment: NodeJS.ProcessEnv = process.env): void
{
	for (const name of Object.keys(environment))
	{
		if (name.startsWith("GIT_")) Reflect.deleteProperty(environment, name);
	}
}

/**
 * Config pinned onto every git process a test spawns, through git's GIT_CONFIG_COUNT
 * environment protocol so it reaches code under test that inherits process.env.
 * A developer's global core.fsmonitor=true would otherwise start a builtin fsmonitor
 * daemon for each temporary fixture repository, and that daemon outlives the test.
 */
const PINNED_GIT_CONFIG: readonly (readonly [key: string, value: string])[] = [["core.fsmonitor", "false"]];

/** Deletes every GIT_* variable from `environment`, then pins {@link PINNED_GIT_CONFIG} onto it. */
export function isolateGitEnvironment(environment: NodeJS.ProcessEnv = process.env): void
{
	scrubGitEnvironment(environment);
	environment["GIT_CONFIG_COUNT"] = String(PINNED_GIT_CONFIG.length);
	for (const [index, [key, value]] of PINNED_GIT_CONFIG.entries())
	{
		environment[`GIT_CONFIG_KEY_${index}`] = key;
		environment[`GIT_CONFIG_VALUE_${index}`] = value;
	}
}

type RunGitOptions =
{
	readonly env?: Readonly<Record<string, string>>;
	readonly input?: string | Buffer;
};

function gitEnvironment(options: RunGitOptions): NodeJS.ProcessEnv
{
	const env =
	{
		...process.env,
	};
	isolateGitEnvironment(env);
	return {
		...env,
		...options.env,
	};
}

/** Runs git in `cwd` with an isolated environment plus `options.env`, and returns its trimmed stdout. */
export function runGit(cwd: string, arguments_: readonly string[], options: RunGitOptions = {}): string
{
	const run = (stdin: number | "ignore") =>
		execFileSync(
			"git",
			arguments_,
			{
				cwd,
				env: gitEnvironment(options),
				encoding: "utf8",
				stdio: [stdin, "pipe", "pipe"],
			},
		).trim();
	return options.input === undefined ? run("ignore") : withStdinFile(options.input, run);
}

/**
 * Makes `directory` an empty git repository on `branch` without spawning git: the HEAD file and the objects and refs
 * directories are all git needs to find and use a repository. A `git init` in a per-test hook forks a process, which
 * on a loaded machine can alone outlast the hook's timeout.
 */
export function initEmptyRepository(directory: string, branch = "main"): void
{
	const gitDirectory = join(directory, ".git");
	mkdirSync(
		join(gitDirectory, "objects"),
		{
			recursive: true,
		},
	);
	mkdirSync(
		join(gitDirectory, "refs", "heads"),
		{
			recursive: true,
		},
	);
	writeFileSync(join(gitDirectory, "HEAD"), `ref: refs/heads/${branch}\n`);
}

/** One commit for {@link buildRepository}: each file's new content, or null to delete it. */
export interface FixtureCommit
{
	readonly branch: string;
	/** The branch the commit's parent is taken from, when it is not `branch` itself; none makes a root commit. */
	readonly from?: string;
	readonly message: string;
	/** Seconds since the epoch, for both the author and the committer date. */
	readonly timestamp: number;
	readonly files: Readonly<Record<string, string | null>>;
}

function fastImportData(content: string): string
{
	return `data ${Buffer.byteLength(content)}\n${content}\n`;
}

/**
 * Builds a repository at `directory` holding `commits`, with `head` checked out into the working tree and index, in
 * two git processes however long the history: the git directory and Alice's identity are written as files, one
 * fast-import writes every commit, and one read-tree checks out HEAD. Each init, add, commit or switch in a test
 * hook forks a process, and on a loaded machine six of them outlasted the hook's timeout.
 */
export async function buildRepository(
	directory: string,
	commits: readonly FixtureCommit[],
	head: string,
): Promise<void>
{
	initEmptyRepository(directory, head);
	writeFileSync(
		join(directory, ".git", "config"),
		"[core]\n\trepositoryformatversion = 0\n\tbare = false\n[user]\n\tname = Alice\n\temail = alice@example.com\n",
	);
	const stream = commits
		.map(({branch, from, message, timestamp, files}) =>
			[
				`commit refs/heads/${branch}\n`,
				`author Alice <alice@example.com> ${timestamp} +0000\n`,
				`committer Alice <alice@example.com> ${timestamp} +0000\n`,
				fastImportData(`${message}\n`),
				from === undefined ? "" : `from refs/heads/${from}\n`,
				...Object.entries(files).map(([path, content]) =>
					content === null ? `D ${path}\n` : `M 100644 inline ${path}\n${fastImportData(content)}`,
				),
				"\n",
			].join(""),
		)
		.join("");
	const options =
	{
		cwd: directory,
		env: gitEnvironment({}),
		encoding: "utf8",
	} as const;
	const fastImport = execFileAsync("git", ["fast-import", "--quiet"], options);
	fastImport.child.stdin?.end(stream);
	await fastImport;
	await execFileAsync("git", ["read-tree", "--reset", "-u", "HEAD"], options);
}
