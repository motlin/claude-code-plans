import {expect, it} from "vite-plus/test";

import {sessionFolderName, sessionOriginLabel, sessionOriginRows} from "../src/lib/session-origin";

it("names a session's original folder, not the worktree it runs in", () =>
{
	const cases =
	{
		plain:
		{
			projectPath: "/tmp/test/example",
			cwd: "/tmp/test/example",
		},
		subfolder:
		{
			projectPath: "/tmp/test/example",
			cwd: "/tmp/test/example/src",
		},
		claudeWorktree:
		{
			projectPath: "/tmp/test/example",
			cwd: "/tmp/test/example/.claude/worktrees/topic",
		},
		projectIsClaudeWorktree:
		{
			projectPath: "/tmp/test/example/.claude/worktrees/topic",
			cwd: "/tmp/test/example/.claude/worktrees/topic",
		},
		insideClaudeWorktree:
		{
			projectPath: null,
			cwd: "/tmp/test/example/.claude/worktrees/topic/src",
		},
		worktreeElsewhere:
		{
			projectPath: "/tmp/test/example",
			cwd: "/tmp/test/example-worktrees/topic",
		},
		root:
		{
			projectPath: "/",
			cwd: "/",
		},
		unknown:
		{
			projectPath: null,
			cwd: null,
		},
	};
	expect(
		Object.fromEntries(Object.entries(cases).map(([name, input]) => [name, sessionFolderName(input)])),
	).toStrictEqual(
		{
			plain: "example",
			subfolder: "example",
			claudeWorktree: "example",
			projectIsClaudeWorktree: "example",
			insideClaudeWorktree: "example",
			worktreeElsewhere: "example",
			root: "/",
			unknown: null,
		},
	);
});

it("joins the host, Remote Control and folder it knows", () =>
{
	const host =
	{
		hostLabel: "Local",
		remoteControlOn: false,
		folder: null,
	};
	const cases =
	{
		host,
		hostAndFolder:
		{
			...host,
			folder: "example",
		},
		all:
		{
			hostLabel: "herdr",
			remoteControlOn: true,
			folder: "example",
		},
	};
	expect(
		Object.fromEntries(Object.entries(cases).map(([name, input]) => [name, sessionOriginLabel(input)])),
	).toStrictEqual(
		{
			host: "Local",
			hostAndFolder: "Local · example",
			all: "herdr · Remote Control · example",
		},
	);
});

it("lists a row per known fact: the original folder before its worktree, then the repository and branch", () =>
{
	const plain =
	{
		cwd: "/tmp/test/example",
		projectPath: "/tmp/test/example",
		repositoryUrl: "https://github.com/alice/example",
		gitBranch: "alice/topic",
	};
	const cases =
	{
		plain,
		worktree:
		{
			...plain,
			cwd: "/tmp/test/example/.claude/worktrees/topic",
		},
		insideWorktree:
		{
			...plain,
			cwd: "/tmp/test/example/.claude/worktrees/topic/src",
			repositoryUrl: null,
			gitBranch: null,
		},
		projectPathOnly:
		{
			...plain,
			cwd: null,
		},
		noRepository:
		{
			...plain,
			repositoryUrl: null,
		},
		detachedHead:
		{
			...plain,
			gitBranch: "HEAD",
		},
		nothing:
		{
			cwd: null,
			projectPath: null,
			repositoryUrl: null,
			gitBranch: null,
		},
	};
	const folder =
	{
		kind: "folder",
		name: "example",
		hint: "Folder",
		action: "Open in Finder",
		value: "/tmp/test/example",
	};
	const originalFolder =
	{
		...folder,
		action: "Copy path",
	};
	const worktree =
	{
		kind: "worktree",
		name: "topic",
		hint: "Worktree",
		action: "Open in Finder",
		value: "/tmp/test/example/.claude/worktrees/topic",
	};
	const repository =
	{
		kind: "repository",
		name: "alice/example",
		hint: "Repository",
		action: "Open repository on GitHub",
		value: "https://github.com/alice/example",
	};
	const branch =
	{
		kind: "branch",
		name: "alice/topic",
		hint: "Branch",
		action: "Copy branch name",
		value: "alice/topic",
	};
	expect(
		Object.fromEntries(Object.entries(cases).map(([name, input]) => [name, sessionOriginRows(input)])),
	).toStrictEqual(
		{
			plain: [folder, repository, branch],
			worktree: [originalFolder, worktree, repository, branch],
			insideWorktree: [
				originalFolder,
				{
					...worktree,
					value: "/tmp/test/example/.claude/worktrees/topic/src",
				},
			],
			projectPathOnly: [folder, repository, branch],
			noRepository: [folder, branch],
			detachedHead: [folder, repository],
			nothing: [],
		},
	);
});
