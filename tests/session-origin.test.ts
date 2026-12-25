import {expect, it} from "vite-plus/test";

import {sessionFolderName, sessionOriginLabel} from "../src/lib/session-origin";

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
