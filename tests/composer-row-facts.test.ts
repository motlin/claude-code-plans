import {expect, it} from "vite-plus/test";
import {composerRowFacts} from "../src/lib/composer-row-facts";

it("names the folder, place and branch it knows, and marks a branch name Claude made up", () =>
{
	const known =
	{
		projectName: "example",
		projectPath: "/tmp/test/example",
		cwd: "/tmp/test/example",
		gitBranch: "user/topic",
		hostLabel: "Example Terminal",
	};
	const worktree =
	{
		...known,
		cwd: "/tmp/test/example/.claude/worktrees/topic",
	};
	const folder =
	{
		label: "example",
	};
	const place =
	{
		label: "Example Terminal",
	};
	const cases =
	{
		allKnown: known,
		noFolder:
		{
			...known,
			projectPath: null,
			cwd: null,
			hostLabel: null,
		},
		detachedHead:
		{
			...known,
			gitBranch: "HEAD",
		},
		matchingWorktree: worktree,
		otherWorktreeBranch:
		{
			...worktree,
			gitBranch: "user/other",
		},
		folderNamedAsBranch:
		{
			...known,
			gitBranch: "user/example",
		},
		claudeSuffix:
		{
			...known,
			gitBranch: "claude/fix-a1b2c3",
		},
		claudePlain:
		{
			...known,
			gitBranch: "claude/fix",
		},
		bridgeWorktree:
		{
			...known,
			gitBranch: "worktree-bridge-cse_100",
		},
	};
	expect(
		Object.fromEntries(Object.entries(cases).map(([name, input]) => [name, composerRowFacts(input)])),
	).toStrictEqual(
		{
			allKnown:
			{
				folder,
				place,
				branch:
				{
					label: "user/topic",
					madeUp: false,
				},
			},
			noFolder:
			{
				folder: null,
				place:
				{
					label: "Local",
				},
				branch:
				{
					label: "user/topic",
					madeUp: false,
				},
			},
			detachedHead:
			{
				folder,
				place,
				branch: null,
			},
			matchingWorktree:
			{
				folder,
				place,
				branch:
				{
					label: "user/topic",
					madeUp: true,
				},
			},
			otherWorktreeBranch:
			{
				folder,
				place,
				branch:
				{
					label: "user/other",
					madeUp: false,
				},
			},
			folderNamedAsBranch:
			{
				folder,
				place,
				branch:
				{
					label: "user/example",
					madeUp: false,
				},
			},
			claudeSuffix:
			{
				folder,
				place,
				branch:
				{
					label: "claude/fix-a1b2c3",
					madeUp: true,
				},
			},
			claudePlain:
			{
				folder,
				place,
				branch:
				{
					label: "claude/fix",
					madeUp: false,
				},
			},
			bridgeWorktree:
			{
				folder,
				place,
				branch:
				{
					label: "worktree-bridge-cse_100",
					madeUp: true,
				},
			},
		},
	);
});
