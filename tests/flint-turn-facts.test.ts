import {describe, expect, it} from "vite-plus/test";
import {flintTurnFacts} from "../src/lib/flint-turn-facts";
import type {SessionLine} from "../src/lib/transcript";

/** What the last turn's facts say after one successful shell call. */
function factsAfter(name: string, command: string)
{
	const lines: SessionLine[] = [
		{
			type: "user",
			uuid: "prompt-example",
			lineIndex: 0,
			message:
			{
				role: "user",
				content: "Example prompt",
			},
		},
		{
			type: "assistant",
			lineIndex: 1,
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "tool-example",
						name,
						input:
						{
							command,
						},
					},
				],
			},
		},
	];
	return flintTurnFacts(
		lines,
		new Map([
			[
				"tool-example",
				{
					result: "",
					isError: false,
					resultUuid: "",
				},
			],
		]),
	);
}

const FACTS =
{
	turnKey: "prompt-example",
	lastMessageIndex: 1,
	wroteFiles: false,
	committed: false,
	verified: false,
	checkFailed: false,
	lastWriteKey: null,
	lastCommitKey: null,
	verifiedSinceLastWrite: false,
	unknownCommand: null,
};

describe("flintTurnFacts", () =>
{
	it("reads checks and commits from both shells, each with its own escape character", () =>
	{
		const verified =
		{
			...FACTS,
			verified: true,
			verifiedSinceLastWrite: true,
		};
		const committed =
		{
			...FACTS,
			committed: true,
			lastCommitKey: "tool-example",
		};
		expect(
			{
				bashCheck: factsAfter("Bash", "pnpm test"),
				powerShellCheck: factsAfter("PowerShell", "pnpm test"),
				// A trailing `\` escapes the space in Bash, so `commit` is the end of the directory's name there.
				bashBackslash: factsAfter("Bash", String.raw`git -C C:\repo\ commit -m x`),
				powerShellBackslash: factsAfter("PowerShell", String.raw`git -C C:\repo\ commit -m x`),
				powerShellBacktick: factsAfter("PowerShell", "git -C C:/my` repo commit -m x"),
				otherTool: factsAfter("Read", "pnpm test"),
			},
		).toStrictEqual(
			{
				bashCheck: verified,
				powerShellCheck: verified,
				bashBackslash: FACTS,
				powerShellBackslash: committed,
				powerShellBacktick: committed,
				otherTool: FACTS,
			},
		);
	});
});
