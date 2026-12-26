import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";

import {homeFolderStatusQueryOptions} from "../src/lib/api/home-folder-status";
import {folderStatusResponse, parseFolderGitStatus, readFolderGitStatus} from "../src/lib/folder-git-status";
import {parseSessionBranches, sessionBranchesResponse} from "../src/lib/session-branches";

const NOT_A_REPO =
{
	exists: true,
	isGitRepo: false,
	headBranch: null,
	defaultBranch: null,
	uncommittedFiles: 0,
	hasRemote: false,
	pushed: false,
};

describe("parseFolderGitStatus", () =>
{
	it("counts one uncommitted file per porcelain line", () =>
	{
		expect(
			parseFolderGitStatus(
				{
					head: "feat/x\n",
					originHead: "origin/main\n",
					porcelain: " M a.ts\n?? b.ts\nA  c.ts\n",
					remotes: "origin\n",
					remoteBranch: "refs/remotes/origin/feat/x\n",
				},
			),
		).toStrictEqual(
			{
				exists: true,
				isGitRepo: true,
				headBranch: "feat/x",
				defaultBranch: "main",
				uncommittedFiles: 3,
				hasRemote: true,
				pushed: true,
			},
		);
	});

	it("reads a detached HEAD as no branch", () =>
	{
		expect(
			parseFolderGitStatus(
				{
					head: "HEAD\n",
					originHead: "origin/main\n",
					porcelain: "",
					remotes: "origin\n",
					remoteBranch: null,
				},
			),
		).toStrictEqual(
			{
				exists: true,
				isGitRepo: true,
				headBranch: null,
				defaultBranch: "main",
				uncommittedFiles: 0,
				hasRemote: true,
				pushed: false,
			},
		);
	});

	it("has no default branch when origin/HEAD is unset", () =>
	{
		expect(
			parseFolderGitStatus(
				{
					head: "main\n",
					originHead: null,
					porcelain: "",
					remotes: "",
					remoteBranch: "",
				},
			),
		).toStrictEqual(
			{
				exists: true,
				isGitRepo: true,
				headBranch: "main",
				defaultBranch: null,
				uncommittedFiles: 0,
				hasRemote: false,
				pushed: false,
			},
		);
	});

	it("is not a git repo when rev-parse failed", () =>
	{
		expect(
			parseFolderGitStatus(
				{
					head: null,
					originHead: null,
					porcelain: null,
					remotes: null,
					remoteBranch: null,
				},
			),
		).toStrictEqual(NOT_A_REPO);
	});
});

describe("folderStatusResponse", () =>
{
	let tempDir: string;

	beforeEach(() =>
	{
		tempDir = realpathSync(mkdtempSync(join(tmpdir(), "folder-git-status-test-")));
	});

	afterEach(() =>
	{
		rmSync(
			tempDir,
			{
				recursive: true,
				force: true,
			},
		);
	});

	async function get(path: string | null, exec?: Parameters<typeof folderStatusResponse>[1]): Promise<Response>
	{
		const url = new URL("http://localhost/api/home/folder-status");
		if (path !== null) url.searchParams.set("path", path);
		return folderStatusResponse(new Request(url), exec);
	}

	it("returns the strict shape from an injected exec, running only read-only git commands in the folder", async () =>
	{
		const calls:
		{
			args: readonly string[];
			cwd: string;
		}[] = [];
		const response = await get(tempDir, async (_file, args, options) =>
		{
			await Promise.resolve();
			calls.push(
				{
					args,
					cwd: options.cwd,
				},
			);
			if (args.includes("rev-parse")) return "feat/x\n";
			if (args.includes("symbolic-ref")) return "origin/main\n";
			if (args.includes("remote")) return "origin\n";
			if (args.includes("for-each-ref")) return "refs/remotes/origin/feat/x\n";
			return " M a.ts\n";
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toStrictEqual(
			{
				exists: true,
				isGitRepo: true,
				headBranch: "feat/x",
				defaultBranch: "main",
				uncommittedFiles: 1,
				hasRemote: true,
				pushed: true,
			},
		);
		expect(calls.map((c) => c.cwd)).toStrictEqual([tempDir, tempDir, tempDir, tempDir, tempDir]);
		expect(calls.map((c) => c.args.filter((a) => !a.startsWith("core.")).slice(1))).toStrictEqual([
			["rev-parse", "--abbrev-ref", "HEAD"],
			["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
			["status", "--porcelain=v1", "--untracked-files=normal"],
			["remote"],
			["for-each-ref", "--count=1", "refs/remotes/*/feat/x"],
		]);
	});

	it("rejects a relative path with 400", async () =>
	{
		const response = await get("projects/foo");
		expect(response.status).toBe(400);
	});

	it("rejects a missing path with 400", async () =>
	{
		expect((await get(null)).status).toBe(400);
	});

	it("rejects a path with .. segments with 400", async () =>
	{
		expect((await get(`${tempDir}/../${tempDir.split("/").at(-1) ?? ""}`)).status).toBe(400);
	});

	it("rejects a file path with 400 without running git", async () =>
	{
		const file = join(tempDir, "secret.txt");
		writeFileSync(file, "secret");
		let ran = false;
		const response = await get(file, async () =>
		{
			await Promise.resolve();
			ran = true;
			return "";
		});
		expect(response.status).toBe(400);
		expect(ran).toBe(false);
	});

	it("answers 200 exists:false for an absolute folder that no longer exists, without running git", async () =>
	{
		let ran = false;
		const response = await get(join(tempDir, "nope"), async () =>
		{
			await Promise.resolve();
			ran = true;
			return "";
		});
		expect(
			{
				status: response.status,
				body: await response.json(),
				ran,
			},
		).toStrictEqual(
			{
				status: 200,
				body:
				{
					exists: false,
					isGitRepo: false,
					headBranch: null,
					defaultBranch: null,
					uncommittedFiles: 0,
					hasRemote: false,
					pushed: false,
				},
				ran: false,
			},
		);
	});

	it("still rejects a relative path with 400", async () =>
	{
		expect((await get("relative/nope")).status).toBe(400);
	});

	it("reports a plain directory as not a git repo", async () =>
	{
		expect(await readFolderGitStatus(tempDir)).toStrictEqual(NOT_A_REPO);
		expect(await (await sessionBranchesResponse(tempDir)).json()).toStrictEqual(
			{
				branches: [],
				current: null,
			},
		);
	});

	it("reads a real temp git repo: branch, origin default and uncommitted files", async () =>
	{
		const origin = join(tempDir, "origin");
		const work = join(tempDir, "work");
		mkdirSync(origin);
		const git = (cwd: string, ...args: string[]): string =>
			execFileSync(
				"git",
				["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args],
				{
					cwd,
					encoding: "utf-8",
				},
			);
		git(origin, "init", "-q");
		writeFileSync(join(origin, "README"), "hi");
		git(origin, "add", "README");
		git(origin, "commit", "-q", "-m", "init");
		git(tempDir, "clone", "-q", origin, work);
		git(work, "switch", "-q", "-c", "feat/x");
		// A tag sharing a branch's name must not turn the branch into `heads/main`.
		git(work, "tag", "main");
		writeFileSync(join(work, "README"), "changed");
		writeFileSync(join(work, "new-1.txt"), "a");
		writeFileSync(join(work, "new-2.txt"), "b");

		expect(await readFolderGitStatus(work)).toStrictEqual(
			{
				exists: true,
				isGitRepo: true,
				headBranch: "feat/x",
				defaultBranch: "main",
				uncommittedFiles: 3,
				hasRemote: true,
				pushed: false,
			},
		);
		expect(await (await sessionBranchesResponse(work)).json()).toStrictEqual(
			{
				branches: ["feat/x", "main"],
				current: "feat/x",
			},
		);
		git(work, "push", "-q", "origin", "feat/x");
		expect((await readFolderGitStatus(work)).pushed).toBe(true);
		git(work, "switch", "-q", "--detach");
		expect(await (await sessionBranchesResponse(work)).json()).toStrictEqual(
			{
				branches: ["feat/x", "main"],
				current: null,
			},
		);
	});
});

describe("parseSessionBranches", () =>
{
	it("keeps git's order, and reads a detached HEAD as no current branch", () =>
	{
		expect([
			parseSessionBranches("feat/x\nmain\nalpha\n", "main\n"),
			parseSessionBranches("main\n", "\n"),
			parseSessionBranches("", "main\n"),
		]).toStrictEqual([
			{
				branches: ["feat/x", "main", "alpha"],
				current: "main",
			},
			{
				branches: ["main"],
				current: null,
			},
			{
				branches: [],
				current: "main",
			},
		]);
	});
});

describe("sessionBranchesResponse", () =>
{
	const folder = realpathSync(tmpdir());

	async function answer(
		directory: string | null,
		exec: Parameters<typeof sessionBranchesResponse>[1],
	): Promise<
	{
		status: number;
		body: unknown;
	}>
	{
		const response = await sessionBranchesResponse(directory, exec);
		return {
			status: response.status,
			body: await response.json(),
		};
	}

	it("lists the folder's branches with two read-only git commands", async () =>
	{
		const calls: unknown[] = [];
		const result = await answer(folder, async (file, args, options) =>
		{
			await Promise.resolve();
			calls.push(
				{
					file,
					args,
					cwd: options.cwd,
					timeout: options.timeout,
					optionalLocks: options.env?.["GIT_OPTIONAL_LOCKS"],
				},
			);
			return args.includes("for-each-ref") ? "feat/x\nmain\n" : "main\n";
		});
		const shared =
		{
			file: "git",
			cwd: folder,
			timeout: 5000,
			optionalLocks: "0",
		};
		expect(
			{
				result,
				calls,
			},
		).toStrictEqual(
			{
				result:
				{
					status: 200,
					body:
					{
						branches: ["feat/x", "main"],
						current: "main",
					},
				},
				calls: [
					{
						...shared,
						args: [
							"-c",
							"core.fsmonitor=false",
							"for-each-ref",
							"--sort=-committerdate",
							"--format=%(refname:lstrip=2)",
							"refs/heads",
						],
					},
					{
						...shared,
						args: ["-c", "core.fsmonitor=false", "branch", "--show-current"],
					},
				],
			},
		);
	});

	it("answers an empty list without a repository or a folder, and 500 when git fails", async () =>
	{
		const failWith = (message: string) => async (): Promise<string> => Promise.reject(new Error(message));
		const notARepository = failWith(
			"Command failed: git for-each-ref\nfatal: not a git repository (or any of the parent directories): .git\n",
		);
		const empty =
		{
			status: 200,
			body:
			{
				branches: [],
				current: null,
			},
		};
		expect([
			await answer(folder, notARepository),
			await answer(null, failWith("git must not run")),
			await answer(join(folder, "no-such-folder"), failWith("git must not run")),
			await answer(folder, failWith("Command failed: git for-each-ref\nfatal: bad object HEAD\n")),
		]).toStrictEqual([
			empty,
			empty,
			empty,
			{
				status: 500,
				body:
				{
					error: "Couldn't list the folder's branches",
				},
			},
		]);
	});
});

describe("homeFolderStatusQueryOptions", () =>
{
	it("keys by folder, stays fresh for 30s, and waits for a folder", () =>
	{
		const options = homeFolderStatusQueryOptions("/p");
		expect(options.queryKey).toStrictEqual(["home", "folder-status", "/p"]);
		expect(options.staleTime).toBe(30_000);
		expect(options.enabled).toBe(true);
		expect(homeFolderStatusQueryOptions(undefined).enabled).toBe(false);
	});
});
