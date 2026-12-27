import {writeFileSync, readFileSync, appendFileSync, mkdirSync, rmSync, utimesSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import
{
	extractSessionTitle,
	summarizeToolCalls,
	summarizeToolCallsStructured,
	formatToolName,
	listSessions,
	readSession,
	readSessionRawWindow,
	resolveSessionFilePath,
	readNewJsonlLines,
	parseCommandBlock,
	readSessionTitleSources,
	resolveSessionTitle,
} from "../src/lib/sessions";
import {secondaryAiTitle} from "../src/lib/ai-title";
import {resetBridgePushedTitles, setBridgePushedTitle} from "../src/lib/bridge-pushed-title-store";
import {isInformativePrompt} from "../src/lib/prompt-title";

const testDir = join(tmpdir(), "claude-sessions-test-" + process.pid);

beforeEach(() =>
{
	mkdirSync(
		testDir,
		{
			recursive: true,
		},
	);
});

afterEach(() =>
{
	rmSync(
		testDir,
		{
			recursive: true,
			force: true,
		},
	);
	resetBridgePushedTitles();
});

function jsonl(...lines: Record<string, unknown>[]): string
{
	return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

function userMessage(text: string, extra: Record<string, unknown> = {}): Record<string, unknown>
{
	return {
		type: "user",
		message:
		{
			role: "user",
			content: text,
		},
		...extra,
	};
}

function userMessageArray(blocks: Record<string, unknown>[]): Record<string, unknown>
{
	return {
		type: "user",
		message:
		{
			role: "user",
			content: blocks,
		},
	};
}

function assistantMessage(
	blocks: Record<string, unknown>[],
	extra: Record<string, unknown> = {},
): Record<string, unknown>
{
	return {
		type: "assistant",
		message:
		{
			role: "assistant",
			content: blocks,
		},
		...extra,
	};
}

describe("extractSessionTitle", () =>
{
	it("returns plain text as-is when short", () =>
	{
		expect(extractSessionTitle("Fix the bug")).toBe("Fix the bug");
	});

	it("titles a pasted prompt by its text, without the pasted_content wrapper", () =>
	{
		expect(
			extractSessionTitle(
				'\n\n<pasted_content id="5216">\nYes go ahead and commit the .gitignore change. Yes go ahead and rebase.\n</pasted_content id="5216">\n',
			),
		).toBe("Yes go ahead and commit the .gitignore change. Yes go ahead and rebase.");
	});

	it.each([
		[
			"the words after its files",
			'@"src/lib/deep/alice.ts" @"docs/" @"README"\nHere are some files to look at',
			"Here are some files to look at",
		],
		[
			"its file names when it has no words",
			'@"src/lib/deep/alice.ts" @"docs/" @"README"',
			"alice.ts, docs, README",
		],
		[
			"its words with an unquoted mention",
			'@"docs/" Compare @src/alice.ts with it',
			"Compare @src/alice.ts with it",
		],
		[
			"the words around its attach and reply markers",
			"<!-- reply -->\n> quoted reply\n\n<!-- attach: Terminal -->\n> example output\n\nExplain this output",
			"Explain this output",
		],
		["an attached snippet's label", "<!-- attach: Terminal -->\n> example output\n", "Terminal"],
		["the quote it replies to", "<!-- reply -->\n> quoted reply\n", "quoted reply"],
		[
			"its diff comment's body",
			"In `src/alice.ts` at line 5:\n```ts\nconst example = 1;\n```\nRename this",
			"Rename this",
		],
	])("titles a sent prompt by %s", (_source, prompt, title) =>
	{
		expect(extractSessionTitle(prompt)).toBe(title);
	});

	it("strips XML command tags", () =>
	{
		expect(extractSessionTitle("<command-message><command-name>/commit</command-name></command-message>")).toBe(
			"/commit",
		);
	});

	it("removes command-name content to avoid slash command duplication", () =>
	{
		expect(
			extractSessionTitle("<command-message>/init</command-message><command-name>slash:init</command-name>"),
		).toBe("/init");
	});

	it("removes command-args content", () =>
	{
		expect(
			extractSessionTitle(
				"<command-message>/plan</command-message><command-name>slash:plan</command-name><command-args>my plan</command-args>",
			),
		).toBe("/plan");
	});

	it("strips local-command-caveat tags", () =>
	{
		expect(extractSessionTitle("<local-command-caveat>note</local-command-caveat> do stuff")).toBe("note do stuff");
	});

	it("returns fallback when empty", () =>
	{
		expect(extractSessionTitle("", "abc-123")).toBe("abc-123");
	});

	it("returns default fallback when no fallback provided", () =>
	{
		expect(extractSessionTitle("")).toBe("Untitled Session");
	});

	it("truncates at word boundary with ellipsis", () =>
	{
		const long =
			"This is a very long title that exceeds the eighty character limit and should be truncated at a word boundary";
		const result = extractSessionTitle(long);
		expect(result.length).toBeLessThanOrEqual(83); // 80 + '...'
		expect(result.endsWith("...")).toBe(true);
		expect(result).not.toContain("boundary");
	});

	it("collapses multi-line prompts onto a single line", () =>
	{
		expect(extractSessionTitle("Fix the bug\n\nIt crashes on startup")).toBe("Fix the bug It crashes on startup");
	});

	it("does not spend the length budget on runs of whitespace", () =>
	{
		expect(extractSessionTitle("Fix" + "\n".repeat(90) + "the login bug")).toBe("Fix the login bug");
	});

	it("uses the argument block of an expanded slash command", () =>
	{
		const text = [
			"Add a task to the project task list.",
			"",
			"<description>",
			"cherry pick all the upstream commits",
			"</description>",
			"",
			"If no description was provided, ask the user for one.",
		].join("\n");
		expect(
			extractSessionTitle(
				text,
				undefined,
				{
					isMeta: true,
				},
			),
		).toBe("cherry pick all the upstream commits");
	});

	it("falls back to the command's first line when the argument block is empty", () =>
	{
		const text = [
			"Process all tasks automatically.",
			"",
			"Repeatedly work through incomplete tasks from the project task list.",
			"",
			"If the user provided additional instructions, they will appear here:",
			"",
			"<instructions>",
			"",
			"</instructions>",
		].join("\n");
		expect(
			extractSessionTitle(
				text,
				undefined,
				{
					isMeta: true,
				},
			),
		).toBe("Process all tasks automatically.");
	});

	it.each([
		["/Users/alice/.claude/plugins/cache/example-market/git/1.2.3/skills/conflicts", "/git:conflicts"],
		["/Users/alice/projects/demo/.claude/skills/schema-sync", "/schema-sync"],
	])("titles a skill launch body under %s by its slash command", (dir, title) =>
	{
		const text = `Base directory for this skill: ${dir}\n\n# Conflicts\n\nFix all merge conflicts and continue.`;
		expect(
			extractSessionTitle(
				text,
				undefined,
				{
					isMeta: true,
				},
			),
		).toBe(title);
	});

	it("titles a skill launch body by the arguments the user passed", () =>
	{
		const text = [
			"Base directory for this skill: /Users/alice/.claude/plugins/cache/example-market/build/1.0.0/skills/dev-server",
			"",
			"# Dev Server",
			"",
			"Start the dev server.",
			"",
			"ARGUMENTS: port 7526",
		].join("\n");
		expect(
			extractSessionTitle(
				text,
				undefined,
				{
					isMeta: true,
				},
			),
		).toBe("port 7526");
	});

	it("keeps the trailing prompt when an empty argument block opens the text", () =>
	{
		expect(
			extractSessionTitle(
				"<instructions>\n\n</instructions>\nship the release",
				undefined,
				{
					isMeta: true,
				},
			),
		).toBe("ship the release");
	});

	it("drops a stray argument tag that has no closing partner", () =>
	{
		expect(
			extractSessionTitle(
				"Review this <description> the login flow",
				undefined,
				{
					isMeta: true,
				},
			),
		).toBe("Review this the login flow");
	});

	it("keeps an argument-like element the user typed instead of reducing the title to it", () =>
	{
		const text = "Why does <description>the payload</description> break the parser?";
		expect(extractSessionTitle(text)).toBe(text);
	});

	it("keeps a pasted multi-line element the user typed", () =>
	{
		const text = ["Explain this config", "", "<description>", "internal notes", "</description>"].join("\n");
		expect(extractSessionTitle(text)).toBe("Explain this config <description> internal notes </description>");
	});
});

describe("isInformativePrompt", () =>
{
	it.each(["yes", "Yes.", "x", "resume", "I", "ok, go ahead", "sure, do it", "keep going", '@"docs/" yes'])(
		"rejects the bare continuation %j",
		(text) =>
		{
			expect(isInformativePrompt(text)).toBe(false);
		},
	);

	it.each(["Fix the login bug", "resume the failed deploy", "why?", "修复登录错误"])("accepts %j", (text) =>
	{
		expect(isInformativePrompt(text)).toBe(true);
	});

	it("judges a slash command by the arguments the user passed", () =>
	{
		const text = "<description>\nRebuild the search index\n</description>\nBoilerplate follows.";
		expect(
			isInformativePrompt(
				text,
				{
					isMeta: true,
				},
			),
		).toBe(true);
	});
});

describe("parseCommandBlock", () =>
{
	it("returns null for plain text", () =>
	{
		expect(parseCommandBlock("Hello world")).toBe(null);
	});

	it("extracts command name", () =>
	{
		const text = "<command-message>git:commit</command-message>\n<command-name>/git:commit</command-name>";
		expect(parseCommandBlock(text)).toStrictEqual(
			{
				name: "/git:commit",
			},
		);
	});

	it("extracts command name and args", () =>
	{
		const text =
			"<command-message>git:commit</command-message>\n<command-name>/git:commit</command-name>\n<command-args>--amend</command-args>";
		expect(parseCommandBlock(text)).toStrictEqual(
			{
				name: "/git:commit",
				args: "--amend",
			},
		);
	});

	it("trims whitespace from args", () =>
	{
		const text = "<command-name>/test</command-name>\n<command-args>  some args  </command-args>";
		expect(parseCommandBlock(text)).toStrictEqual(
			{
				name: "/test",
				args: "some args",
			},
		);
	});

	it("returns undefined args when args tag is empty", () =>
	{
		const text = "<command-name>/test</command-name>\n<command-args></command-args>";
		expect(parseCommandBlock(text)).toStrictEqual(
			{
				name: "/test",
			},
		);
	});
});

describe("summarizeToolCalls", () =>
{
	it("returns empty string for no calls", () =>
	{
		expect(summarizeToolCalls([])).toBe("");
	});

	it("single Read shows filename", () =>
	{
		expect(
			summarizeToolCalls([
				{
					name: "Read",
					input:
					{
						file_path: "/src/lib/foo.ts",
					},
				},
			]),
		).toBe("read foo.ts");
	});

	it("single Read without file_path falls back to generic", () =>
	{
		expect(
			summarizeToolCalls([
				{
					name: "Read",
					input: {},
				},
			]),
		).toBe("read a file");
	});

	it("multiple Reads", () =>
	{
		expect(
			summarizeToolCalls([
				{
					name: "Read",
					input:
					{
						file_path: "/a",
					},
				},
				{
					name: "Read",
					input:
					{
						file_path: "/b",
					},
				},
			]),
		).toBe("read 2 files");
	});

	it("mixed tools", () =>
	{
		const calls = [
			{
				name: "Edit",
				input: {},
			},
			{
				name: "Edit",
				input: {},
			},
			{
				name: "Edit",
				input: {},
			},
			{
				name: "Read",
				input: {},
			},
			{
				name: "Bash",
				input: {},
			},
			{
				name: "Bash",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("edited 3 files, read a file, ran 2 commands");
	});

	it("mixed tools follow the order the tools were first called", () =>
	{
		const calls = [
			{
				name: "Bash",
				input: {},
			},
			{
				name: "Read",
				input: {},
			},
			{
				name: "Edit",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("ran a command, read a file, edited a file");
	});

	it("keeps Edit and Write in separate segments with their own stats", () =>
	{
		const calls = [
			{
				name: "Edit",
				input:
				{
					old_string: "a",
					new_string: "b",
				},
			},
			{
				name: "Write",
				input:
				{
					file_path: "/some/code.ts",
					content: "one\ntwo",
				},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("edited a file, created a file +3 -1");
	});

	it("single Edit shows filename with diff stats", () =>
	{
		const calls = [
			{
				name: "Edit",
				input:
				{
					file_path: "/src/session-chat.tsx",
					old_string: "a",
					new_string: "b\nc",
				},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("edited session-chat.tsx +2 -1");
	});

	it("single Write shows filename", () =>
	{
		const calls = [
			{
				name: "Write",
				input:
				{
					file_path: "/src/new-file.ts",
					content: "line1\nline2\nline3",
				},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("created new-file.ts +3 -0");
	});

	it("single Grep", () =>
	{
		expect(
			summarizeToolCalls([
				{
					name: "Grep",
					input: {},
				},
			]),
		).toBe("searched code");
	});

	it("multiple Greps", () =>
	{
		const calls = [
			{
				name: "Grep",
				input: {},
			},
			{
				name: "Grep",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("searched code");
	});

	it("agents", () =>
	{
		const calls = [
			{
				name: "Agent",
				input: {},
			},
			{
				name: "Agent",
				input: {},
			},
			{
				name: "Agent",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("ran 3 agents");
	});

	it("names a single unknown tool by its group words", () =>
	{
		expect(
			summarizeToolCalls([
				{
					name: "CustomTool",
					input: {},
				},
			]),
		).toBe("used custom tool");
	});

	it("counts the calls of a repeated unknown tool in its words", () =>
	{
		const calls = [
			{
				name: "CustomRepeat",
				input: {},
			},
			{
				name: "CustomRepeat",
				input: {},
			},
			{
				name: "CustomRepeat",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("used custom repeat 3 times");
	});

	it("names each distinct unknown tool in its own part", () =>
	{
		const calls = [
			{
				name: "CustomTool",
				input: {},
			},
			{
				name: "AnotherTool",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("used custom tool, used another tool");
	});

	it("names Skill calls ran skill", () =>
	{
		expect(
			summarizeToolCalls([
				{
					name: "Skill",
					input: {},
				},
			]),
		).toBe("ran skill");
		const calls = [
			{
				name: "Skill",
				input: {},
			},
			{
				name: "Skill",
				input: {},
			},
			{
				name: "Skill",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("ran skill 3 times");
	});

	it("names MCP tools by their server", () =>
	{
		const calls = [
			{
				name: "mcp__plugin_github_github__list_issues",
				input: {},
			},
			{
				name: "mcp__plugin_github_github__list_issues",
				input: {},
			},
			{
				name: "mcp__chrome-devtools__click",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("used github 2 times, used chrome-devtools");
	});

	it("names MCP tools alongside non-MCP unknowns", () =>
	{
		const calls = [
			{
				name: "mcp__plugin_github_github__list_issues",
				input: {},
			},
			{
				name: "CustomTool",
				input: {},
			},
			{
				name: "mcp__plugin_github_github__list_issues",
				input: {},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("used github 2 times, used custom tool");
	});

	it("Edit calls include +N -N diff stats summed across calls", () =>
	{
		const calls = [
			{
				name: "Edit",
				input:
				{
					file_path: "/a.ts",
					old_string: "one\ntwo\nthree",
					new_string: "ONE\nTWO\nthree\nfour",
				},
			},
			{
				name: "Edit",
				input:
				{
					file_path: "/b.ts",
					old_string: "x",
					new_string: "y\nz",
				},
			},
		];
		// Edit 1: removed 2, added 3 (one,two -> ONE,TWO,four). Edit 2: removed 1, added 2.
		expect(summarizeToolCalls(calls)).toBe("edited 2 files +5 -3");
	});

	it("single ToolSearch", () =>
	{
		expect(
			summarizeToolCalls([
				{
					name: "ToolSearch",
					input:
					{
						query: "select:Read",
					},
				},
			]),
		).toBe("loaded tools");
	});

	it("multiple ToolSearch calls", () =>
	{
		const calls = [
			{
				name: "ToolSearch",
				input:
				{
					query: "select:Read",
				},
			},
			{
				name: "ToolSearch",
				input:
				{
					query: "select:Edit",
				},
			},
			{
				name: "ToolSearch",
				input:
				{
					query: "select:Bash",
				},
			},
		];
		expect(summarizeToolCalls(calls)).toBe("loaded tools 3 times");
	});

	it("rich mixed summary matching Claude Code format", () =>
	{
		const calls = [
			// 9 edits with diff stats
			...Array.from(
				{
					length: 9,
				},
				(_, i) => (
				{
					name: "Edit",
					input:
					{
						file_path: `/f${i}.ts`,
						old_string: "a\nb\nc",
						new_string: "A\nB\nC\nD\nE",
					},
				}),
			),
			// 6 greps
			...Array.from(
				{
					length: 6,
				},
				() => (
				{
					name: "Grep",
					input: {},
				}),
			),
			// 8 reads
			...Array.from(
				{
					length: 8,
				},
				(_, i) => (
				{
					name: "Read",
					input:
					{
						file_path: `/some/file${i}.ts`,
					},
				}),
			),
			// 1 unknown tool
			{
				name: "CustomTool",
				input: {},
			},
			// 4 bash
			...Array.from(
				{
					length: 4,
				},
				() => (
				{
					name: "Bash",
					input: {},
				}),
			),
			// 1 more read
			{
				name: "Read",
				input:
				{
					file_path: "/Users/craig/.claude/memory/MEMORY.md",
				},
			},
			// 4 writes
			...Array.from(
				{
					length: 4,
				},
				(_, i) => (
				{
					name: "Write",
					input:
					{
						file_path: `/Users/craig/.claude/projects/-foo/memory/m${i}.md`,
						content: "hi\n",
					},
				}),
			),
		];
		// Edits: 9 files; per edit removed 3 added 5 -> +45 -27, plus one line per write.
		expect(summarizeToolCalls(calls)).toBe(
			"edited 9 files, searched code, read 9 files, and 9 more actions +49 -27",
		);
	});
});

describe("summarizeToolCallsStructured", () =>
{
	it("returns empty array for no calls", () =>
	{
		expect(summarizeToolCallsStructured([])).toEqual([]);
	});

	it("single Read returns one segment with filename", () =>
	{
		expect(
			summarizeToolCallsStructured([
				{
					name: "Read",
					input:
					{
						file_path: "/src/lib/foo.ts",
					},
				},
			]),
		).toEqual([
			{
				verb: "Read",
				rest: "foo.ts",
				file:
				{
					path: "/src/lib/foo.ts",
					preferDiff: false,
				},
			},
		]);
	});

	it("single Read without file_path falls back to generic", () =>
	{
		expect(
			summarizeToolCallsStructured([
				{
					name: "Read",
					input: {},
				},
			]),
		).toEqual([
			{
				verb: "Read",
				rest: "a file",
			},
		]);
	});

	// Upstream Normal labels both "Updated todos, read 3 files" and "Read
	// index.ts, updated todos" (.llm/ui-sync/upstream/code-rich-normal.tree.json,
	// class 41), so segments follow the order the tools were first called and
	// only the leading verb keeps its capital.
	it("orders segments by first call, Read before TodoWrite", () =>
	{
		const calls = [
			{
				name: "Read",
				input: {},
			},
			{
				name: "TodoWrite",
				input:
				{
					todos: [],
				},
			},
			{
				name: "Read",
				input: {},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Read",
				rest: "2 files",
			},
			{
				verb: "updated",
				rest: "todos",
			},
		]);
	});

	it("orders segments by first call, TodoWrite before Read", () =>
	{
		const calls = [
			{
				name: "TodoWrite",
				input:
				{
					todos: [],
				},
			},
			{
				name: "Read",
				input: {},
			},
			{
				name: "Read",
				input: {},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Updated",
				rest: "todos",
			},
			{
				verb: "read",
				rest: "2 files",
			},
		]);
	});

	it("mixed tools return segments in first-call order with lowercase later verbs", () =>
	{
		const calls = [
			{
				name: "Edit",
				input: {},
			},
			{
				name: "Read",
				input: {},
			},
			{
				name: "Bash",
				input: {},
			},
			{
				name: "Bash",
				input: {},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Edited",
				rest: "a file",
			},
			{
				verb: "read",
				rest: "a file",
			},
			{
				verb: "ran",
				rest: "2 commands",
			},
		]);
	});

	// Upstream Normal collapses a read and a write of the SAME file into one
	// segment with a compound verb naming both actions in the order they
	// happened: "Read and edited cache.ts", "Edited and read cache.ts"
	// (.llm/ui-sync/upstream/code-rich-normal.tree.json, class 41).
	it("collapses Read then Edit of the same file into one compound segment", () =>
	{
		const calls = [
			{
				name: "Read",
				input:
				{
					file_path: "/src/lib/cache.ts",
				},
			},
			{
				name: "Edit",
				input:
				{
					file_path: "/src/lib/cache.ts",
					old_string: "a",
					new_string: "b",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Read and edited",
				rest: "cache.ts",
				file:
				{
					path: "/src/lib/cache.ts",
					preferDiff: true,
				},
			},
		]);
	});

	it("collapses Edit then Read of the same file into one compound segment", () =>
	{
		const calls = [
			{
				name: "Edit",
				input:
				{
					file_path: "/src/lib/cache.ts",
					old_string: "a",
					new_string: "b",
				},
			},
			{
				name: "Read",
				input:
				{
					file_path: "/src/lib/cache.ts",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Edited and read",
				rest: "cache.ts",
				file:
				{
					path: "/src/lib/cache.ts",
					preferDiff: true,
				},
			},
		]);
	});

	it("counts a read and an edit of different files rather than naming either", () =>
	{
		const calls = [
			{
				name: "Read",
				input:
				{
					file_path: "/src/lib/cache.ts",
				},
			},
			{
				name: "Edit",
				input:
				{
					file_path: "/src/lib/index.ts",
					old_string: "a",
					new_string: "b",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Read",
				rest: "a file",
			},
			{
				verb: "edited",
				rest: "a file",
			},
		]);
	});

	it("lowercases a compound read-and-created verb that is not the leading segment", () =>
	{
		const calls = [
			{
				name: "Bash",
				input:
				{
					command: "ls",
				},
			},
			{
				name: "Read",
				input:
				{
					file_path: "/src/lib/cache.ts",
				},
			},
			{
				name: "Write",
				input:
				{
					file_path: "/src/lib/cache.ts",
					content: "one\ntwo",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Ran",
				rest: "a command",
			},
			{
				verb: "read and created",
				rest: "cache.ts",
				file:
				{
					path: "/src/lib/cache.ts",
					preferDiff: true,
				},
			},
		]);
	});

	// Upstream Normal says "Created <file>" for a Write and reserves "Edited" for
	// Edit/MultiEdit, so the compound form follows suit: "Read and created
	// index.ts" (.llm/ui-sync/upstream/code-rich-normal.tree.json, class 41).
	it("gives a lone Write its own Created segment", () =>
	{
		const calls = [
			{
				name: "Write",
				input:
				{
					file_path: "/src/lib/cache.ts",
					content: "a\nb",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Created",
				rest: "cache.ts",
				file:
				{
					path: "/src/lib/cache.ts",
					preferDiff: true,
				},
			},
		]);
	});

	it("keeps a Write and an Edit in separate segments with their own stats", () =>
	{
		const calls = [
			{
				name: "Write",
				input:
				{
					file_path: "/src/lib/cache.ts",
					content: "a\nb",
				},
			},
			{
				name: "Edit",
				input:
				{
					file_path: "/src/lib/index.ts",
					old_string: "a",
					new_string: "b",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Created",
				rest: "a file",
			},
			{
				verb: "edited",
				rest: "a file",
			},
		]);
	});

	it("collapses Read then Write of the same file into one compound segment", () =>
	{
		const calls = [
			{
				name: "Read",
				input:
				{
					file_path: "/src/lib/index.ts",
				},
			},
			{
				name: "Write",
				input:
				{
					file_path: "/src/lib/index.ts",
					content: "a\nb",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Read and created",
				rest: "index.ts",
				file:
				{
					path: "/src/lib/index.ts",
					preferDiff: true,
				},
			},
		]);
	});

	it("collapses Write then Read of the same file into one compound segment", () =>
	{
		const calls = [
			{
				name: "Write",
				input:
				{
					file_path: "/src/lib/index.ts",
					content: "a\nb",
				},
			},
			{
				name: "Read",
				input:
				{
					file_path: "/src/lib/index.ts",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Created and read",
				rest: "index.ts",
				file:
				{
					path: "/src/lib/index.ts",
					preferDiff: true,
				},
			},
		]);
	});

	it("names every verb when a Read, an Edit, and a Write all touched the file", () =>
	{
		const calls = [
			{
				name: "Read",
				input:
				{
					file_path: "/src/lib/index.ts",
				},
			},
			{
				name: "Edit",
				input:
				{
					file_path: "/src/lib/index.ts",
					old_string: "a",
					new_string: "b",
				},
			},
			{
				name: "Write",
				input:
				{
					file_path: "/src/lib/index.ts",
					content: "a\nb",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Read, edited, and created",
				rest: "index.ts",
				file:
				{
					path: "/src/lib/index.ts",
					preferDiff: true,
				},
			},
		]);
	});

	it("names unknown and MCP tools by upstream's group words", () =>
	{
		expect(
			{
				repeated: summarizeToolCallsStructured([
					{
						name: "CustomTool",
						input: {},
					},
					{
						name: "CustomTool",
						input: {},
					},
				]),
				mcp: summarizeToolCallsStructured([
					{
						name: "Read",
						input:
						{
							file_path: "/a/b.ts",
						},
					},
					{
						name: "mcp__sentry__search_issues",
						input:
						{
							query: "x",
						},
					},
				]),
			},
		).toStrictEqual(
			{
				repeated: [
					{
						verb: "Used custom tool 2 times",
						rest: "",
					},
				],
				mcp: [
					{
						verb: "Read",
						rest: "b.ts",
						file:
						{
							path: "/a/b.ts",
							preferDiff: false,
						},
					},
					{
						verb: "used sentry",
						rest: "",
					},
				],
			},
		);
	});

	it("names a ToolSearch call loaded tools", () =>
	{
		expect(
			summarizeToolCallsStructured([
				{
					name: "ToolSearch",
					input:
					{
						query: "select:Read",
					},
				},
			]),
		).toEqual([
			{
				verb: "Loaded tools",
				rest: "",
			},
		]);
	});

	it("counts each ToolSearch call in its words", () =>
	{
		const calls = [
			{
				name: "ToolSearch",
				input:
				{
					query: "select:Read",
				},
			},
			{
				name: "ToolSearch",
				input:
				{
					query: "select:Edit",
				},
			},
		];
		expect(summarizeToolCallsStructured(calls)).toEqual([
			{
				verb: "Loaded tools 2 times",
				rest: "",
			},
		]);
	});

	it("gives TodoWrite and ExitPlanMode their own segments and names the rest by their group words", () =>
	{
		expect(
			{
				todoWrite: summarizeToolCallsStructured([
					{
						name: "TodoWrite",
						input:
						{
							todos: [],
						},
					},
					{
						name: "TodoWrite",
						input:
						{
							todos: [],
						},
					},
				]),
				enterPlanMode: summarizeToolCallsStructured([
					{
						name: "EnterPlanMode",
						input: {},
					},
				]),
				exitPlanMode: summarizeToolCallsStructured([
					{
						name: "ExitPlanMode",
						input:
						{
							plan: "a",
						},
					},
					{
						name: "ExitPlanMode",
						input:
						{
							plan: "b",
						},
					},
				]),
				cronCreate: summarizeToolCallsStructured([
					{
						name: "CronCreate",
						input:
						{
							cron: "0 9 * * 1",
							prompt: "p",
						},
					},
				]),
			},
		).toEqual(
			{
				todoWrite: [
					{
						verb: "Updated",
						rest: "todos",
					},
				],
				enterPlanMode: [
					{
						verb: "Started planning",
						rest: "",
					},
				],
				exitPlanMode: [
					{
						verb: "Proposed",
						rest: "a plan",
					},
				],
				cronCreate: [
					{
						verb: "Started loop",
						rest: "",
					},
				],
			},
		);
	});
});

describe("formatToolName", () =>
{
	it("returns tool name as-is for non-MCP tools", () =>
	{
		expect(formatToolName("Skill")).toBe("Skill");
		expect(formatToolName("SendMessage")).toBe("SendMessage");
		expect(formatToolName("CustomTool")).toBe("CustomTool");
	});

	it("extracts server name from MCP tool", () =>
	{
		expect(formatToolName("mcp__chrome-devtools__click")).toBe("chrome-devtools");
		expect(formatToolName("mcp__sentry-spotlight__search_errors")).toBe("sentry-spotlight");
	});

	it("strips plugin_ prefix and takes last segment", () =>
	{
		expect(formatToolName("mcp__plugin_github_github__list_issues")).toBe("github");
		expect(formatToolName("mcp__plugin_context7_context7__query-docs")).toBe("context7");
		expect(formatToolName("mcp__plugin_playwright_playwright__browser_click")).toBe("playwright");
	});
});

describe("listSessions", () =>
{
	it("returns empty array for empty dir", async () =>
	{
		expect(await listSessions(testDir)).toStrictEqual([]);
	});

	it("returns empty array for non-existent dir", async () =>
	{
		expect(await listSessions(join(testDir, "nonexistent"))).toStrictEqual([]);
	});

	it("lists sessions grouped by project", async () =>
	{
		const projectDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(join(projectDir, "abc-123.jsonl"), jsonl(userMessage("Fix the login bug")));

		const groups = await listSessions(testDir);
		if (groups.length !== 1) throw new Error(`Expected 1 group, got ${groups.length}`);
		expect(groups[0]!.project).toBe("-Users-craig-projects-app");
		expect(groups[0]!.projectName).toBe("app");
		expect(
			groups[0]!.sessions.map(({title, messageCount}) => (
			{
				title,
				messageCount,
			})),
		).toStrictEqual([
			{
				title: "Fix the login bug",
				messageCount: 1,
			},
		]);
	});

	it("derives a missing index message count from the transcript", async () =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		const transcriptPath = join(projectDir, "session-test-100.jsonl");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			transcriptPath,
			jsonl(
				userMessage("Count this prompt"),
				assistantMessage([
					{
						type: "text",
						text: "Count this response",
					},
				]),
				{
					type: "progress",
					subtype: "api_req_started",
				},
			),
		);
		writeFileSync(
			join(projectDir, "sessions-index.json"),
			JSON.stringify(
				{
					version: 1,
					entries: [
						{
							sessionId: "session-test-100",
							fullPath: transcriptPath,
							fileMtime: 946_598_400_000,
							firstPrompt: "Count this prompt",
						},
					],
				},
			),
		);

		const groups = await listSessions(testDir);

		expect(
			groups.flatMap(({sessions}) =>
				sessions.map(({id, messageCount}) => (
				{
					id,
					messageCount,
				})),
			),
		).toStrictEqual([
			{
				id: "session-test-100",
				messageCount: 2,
			},
		]);
	});

	it("sorts by mtime desc", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);

		writeFileSync(join(projDir, "older.jsonl"), jsonl(userMessage("Older")));
		writeFileSync(join(projDir, "newer.jsonl"), jsonl(userMessage("Newer")));

		const pastTime = new Date(Date.now() - 60000);
		utimesSync(join(projDir, "older.jsonl"), pastTime, pastTime);

		const groups = await listSessions(testDir);
		expect(groups[0]!.sessions[0]!.id).toBe("newer");
		expect(groups[0]!.sessions[1]!.id).toBe("older");
	});

	it("ignores non-jsonl files", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(join(projDir, "abc.jsonl"), jsonl(userMessage("Hello")));
		writeFileSync(join(projDir, "readme.md"), "# readme");

		const groups = await listSessions(testDir);
		expect(groups[0]!.sessions.map((s) => s.id)).toStrictEqual(["abc"]);
	});

	it("extracts title from first user message", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "sess.jsonl"),
			jsonl(
				{
					type: "file-history-snapshot",
					snapshot: {},
				},
				{
					type: "progress",
					subtype: "api_req_started",
				},
				userMessage("Implement the login page"),
			),
		);

		const groups = await listSessions(testDir);
		expect(groups[0]!.sessions[0]!.title).toBe("Implement the login page");
	});

	it("skips local command boilerplate when deriving the first prompt", async () =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		const fixture = readFileSync(join(import.meta.dirname, "fixtures", "session-title-caveat.jsonl"), "utf8");
		writeFileSync(join(projectDir, "caveat-session.jsonl"), fixture);

		const groups = await listSessions(testDir);
		expect(
			groups[0]!.sessions.map(({id, title, firstPrompt}) => (
			{
				id,
				title,
				firstPrompt,
			})),
		).toStrictEqual([
			{
				id: "caveat-session",
				title: "Build Alice's example dashboard",
				firstPrompt: "Build Alice's example dashboard",
			},
		]);
	});

	it("uses the session ID when caveat boilerplate is the only user content", async () =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projectDir, "caveat-only.jsonl"),
			jsonl(
				userMessage("<local-command-caveat>Caveat: Fabricated local command context.</local-command-caveat>"),
			),
		);

		const groups = await listSessions(testDir);
		expect(
			groups[0]!.sessions.map(({id, title, firstPrompt}) => (
			{
				id,
				title,
				firstPrompt,
			})),
		).toStrictEqual([
			{
				id: "caveat-only",
				title: "caveat-only",
				firstPrompt: undefined,
			},
		]);
	});

	it("skips an obvious pasted shell output block", async () =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projectDir, "shell-output.jsonl"),
			jsonl(
				userMessage("> example dev\nAlready up to date\nDone in 100ms using pnpm v99.0.0"),
				userMessage("Explain Alice's example failure"),
			),
		);

		const groups = await listSessions(testDir);
		expect(
			groups[0]!.sessions.map(({id, title, firstPrompt}) => (
			{
				id,
				title,
				firstPrompt,
			})),
		).toStrictEqual([
			{
				id: "shell-output",
				title: "Explain Alice's example failure",
				firstPrompt: "Explain Alice's example failure",
			},
		]);
	});

	it.each(["yes", "x", "resume"])("skips the bare continuation %j that opens a resumed session", async (opener) =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projectDir, "resumed.jsonl"),
			jsonl(
				userMessage(opener),
				assistantMessage([
					{
						type: "text",
						text: "Continuing the audit",
					},
				]),
				userMessage("Audit the photo library for duplicates"),
			),
		);

		const groups = await listSessions(testDir);
		expect(
			groups[0]!.sessions.map(({id, title, firstPrompt}) => (
			{
				id,
				title,
				firstPrompt,
			})),
		).toStrictEqual([
			{
				id: "resumed",
				title: "Audit the photo library for duplicates",
				firstPrompt: "Audit the photo library for duplicates",
			},
		]);
	});

	it("skips the marker left by an interrupted request", async () =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projectDir, "interrupted.jsonl"),
			jsonl(
				userMessage("[Request interrupted by user for tool use]"),
				userMessage("Kill the processes draining the battery"),
			),
		);

		const groups = await listSessions(testDir);
		expect(
			groups[0]!.sessions.map(({id, title}) => (
			{
				id,
				title,
			})),
		).toStrictEqual([
			{
				id: "interrupted",
				title: "Kill the processes draining the battery",
			},
		]);
	});

	it("keeps the continuation when the session never asks for anything else", async () =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projectDir, "only-yes.jsonl"),
			jsonl(
				userMessage("yes"),
				assistantMessage([
					{
						type: "text",
						text: "Done",
					},
				]),
				userMessage("ok, thanks"),
			),
		);

		const groups = await listSessions(testDir);
		expect(
			groups[0]!.sessions.map(({id, title}) => (
			{
				id,
				title,
			})),
		).toStrictEqual([
			{
				id: "only-yes",
				title: "yes",
			},
		]);
	});

	it("re-reads the transcript when the indexed first prompt is a bare continuation", async () =>
	{
		const projectDir = join(testDir, "-Users-alice-projects-example");
		const transcriptPath = join(projectDir, "indexed-yes.jsonl");
		mkdirSync(
			projectDir,
			{
				recursive: true,
			},
		);
		writeFileSync(transcriptPath, jsonl(userMessage("yes"), userMessage("Rename the schema-sync branch")));
		writeFileSync(
			join(projectDir, "sessions-index.json"),
			JSON.stringify(
				{
					version: 1,
					entries: [
						{
							sessionId: "indexed-yes",
							fullPath: transcriptPath,
							fileMtime: 946_598_400_000,
							firstPrompt: "yes",
						},
					],
				},
			),
		);

		const groups = await listSessions(testDir);
		expect(
			groups[0]!.sessions.map(({id, title}) => (
			{
				id,
				title,
			})),
		).toStrictEqual([
			{
				id: "indexed-yes",
				title: "Rename the schema-sync branch",
			},
		]);
	});

	it("falls back to session ID when no user message", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "my-session.jsonl"),
			jsonl(
				{
					type: "file-history-snapshot",
					snapshot: {},
				},
			),
		);

		const groups = await listSessions(testDir);
		expect(groups[0]!.sessions[0]!.title).toBe("my-session");
	});
});

describe("resolveSessionTitle", () =>
{
	const firstPrompt =
	{
		text: "Fix the login bug",
		isMeta: false,
	};

	it("prefers customTitle over every other source", () =>
	{
		expect(
			resolveSessionTitle(
				{
					customTitle: "Custom",
					aiTitle: "AI",
					summary: "Summary",
					firstPrompt,
					sessionId: "session-test-1",
				},
			),
		).toBe("Custom");
	});

	it("prefers aiTitle over summary and first prompt", () =>
	{
		expect(
			resolveSessionTitle(
				{
					aiTitle: "AI",
					summary: "Summary",
					firstPrompt,
					sessionId: "session-test-1",
				},
			),
		).toBe("AI");
	});

	it("prefers the aiTitle over the customTitle for a session bridged to claude.ai/code", () =>
	{
		const bridged =
		{
			customTitle: "claude.ai",
			aiTitle: "Parallel do-task workstreams",
			bridged: true,
		};
		const title = resolveSessionTitle(
			{
				...bridged,
				summary: "Summary",
				firstPrompt,
				sessionId: "session-test-1",
			},
		);
		expect(
			{
				title,
				secondLine: secondaryAiTitle(title, bridged.aiTitle),
			},
		).toStrictEqual(
			{
				title: "Parallel do-task workstreams",
				secondLine: null,
			},
		);
	});

	it("keeps the customTitle for a bridged session without an aiTitle", () =>
	{
		expect(
			resolveSessionTitle(
				{
					customTitle: "Custom",
					bridged: true,
					sessionId: "session-test-1",
				},
			),
		).toBe("Custom");
	});

	it("prefers a generated title over a bridged session's pane-name customTitle", () =>
	{
		const generated =
		{
			generatedTitle: "Klass pull request 910",
			sessionId: "session-test-1",
		};
		expect([
			resolveSessionTitle(
				{
					bridged: true,
					customTitle: "klass",
					cwdBasename: "klass",
					...generated,
				},
			),
			resolveSessionTitle(
				{
					bridged: true,
					customTitle: "do-all",
					agentName: "do-all",
					cwdBasename: "w",
					...generated,
				},
			),
			resolveSessionTitle(
				{
					bridged: true,
					customTitle: "wip",
					agentName: "wip",
					aiTitle: "Dev logs",
					...generated,
				},
			),
		]).toStrictEqual(["Klass pull request 910", "Klass pull request 910", "Klass pull request 910"]);
	});

	it("ignores an empty or blank generated title", () =>
	{
		const paneNamed =
		{
			bridged: true,
			customTitle: "do-all",
			agentName: "do-all",
			aiTitle: "Dev logs",
		};
		expect([
			resolveSessionTitle(
				{
					...paneNamed,
					generatedTitle: "",
					sessionId: "session-test-1",
				},
			),
			resolveSessionTitle(
				{
					...paneNamed,
					generatedTitle: "  ",
					sessionId: "session-test-1",
				},
			),
		]).toStrictEqual(["Dev logs", "Dev logs"]);
	});

	it("keeps a deliberate /rename title over a generated title", () =>
	{
		expect(
			resolveSessionTitle(
				{
					bridged: true,
					customTitle: "Release checklist",
					agentName: "klass",
					cwdBasename: "klass",
					generatedTitle: "Klass pull request 910",
					sessionId: "session-test-1",
				},
			),
		).toBe("Release checklist");
	});

	it("ignores a generated title for a session that is not bridged", () =>
	{
		expect(
			resolveSessionTitle(
				{
					customTitle: "klass",
					cwdBasename: "klass",
					generatedTitle: "Klass pull request 910",
					sessionId: "session-test-1",
				},
			),
		).toBe("klass");
	});

	it("falls back to summary, then first prompt, then session id", () =>
	{
		expect(
			resolveSessionTitle(
				{
					summary: "Summary",
					firstPrompt,
					sessionId: "session-test-1",
				},
			),
		).toBe("Summary");
		expect(
			resolveSessionTitle(
				{
					firstPrompt,
					sessionId: "session-test-1",
				},
			),
		).toBe("Fix the login bug");
		expect(
			resolveSessionTitle(
				{
					sessionId: "session-test-1",
				},
			),
		).toBe("session-test-1");
	});
});

describe("readSessionTitleSources", () =>
{
	const sessionId = "session-test-1";

	function writeSession(...lines: Record<string, unknown>[]): string
	{
		const filePath = join(testDir, `${sessionId}.jsonl`);
		writeFileSync(filePath, jsonl(userMessage("Fix the login bug"), ...lines));
		return filePath;
	}

	function writeSidecar(customTitle: string): void
	{
		mkdirSync(
			join(testDir, sessionId),
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(testDir, sessionId, "custom-title.json"),
			JSON.stringify(
				{
					customTitle,
				},
			),
		);
	}

	it("reads an ai-title record", async () =>
	{
		const filePath = writeSession(
			{
				type: "ai-title",
				aiTitle: "Fix login",
				sessionId,
			},
		);
		expect(await readSessionTitleSources(filePath)).toStrictEqual(
			{
				customTitle: undefined,
				aiTitle: "Fix login",
				bridged: false,
			},
		);
	});

	it("keeps the custom title alongside a later ai-title", async () =>
	{
		const filePath = writeSession(
			{
				type: "custom-title",
				customTitle: "Alice's title",
				sessionId,
			},
			{
				type: "ai-title",
				aiTitle: "Fix login",
				sessionId,
			},
		);
		expect(await readSessionTitleSources(filePath)).toStrictEqual(
			{
				customTitle: "Alice's title",
				aiTitle: "Fix login",
				bridged: false,
			},
		);
	});

	it("takes the last ai-title record", async () =>
	{
		const filePath = writeSession(
			{
				type: "ai-title",
				aiTitle: "First guess",
				sessionId,
			},
			{
				type: "ai-title",
				aiTitle: "Second guess",
				sessionId,
			},
		);
		expect(await readSessionTitleSources(filePath)).toStrictEqual(
			{
				customTitle: undefined,
				aiTitle: "Second guess",
				bridged: false,
			},
		);
	});

	it("reads the custom-title.json sidecar when the transcript has no custom-title", async () =>
	{
		const filePath = writeSession();
		writeSidecar("From sidecar");
		expect(await readSessionTitleSources(filePath)).toStrictEqual(
			{
				customTitle: "From sidecar",
				aiTitle: undefined,
				bridged: false,
			},
		);
	});

	it("prefers a transcript custom-title over the sidecar", async () =>
	{
		const filePath = writeSession(
			{
				type: "custom-title",
				customTitle: "From JSONL",
				sessionId,
			},
		);
		writeSidecar("From sidecar");
		expect(await readSessionTitleSources(filePath)).toStrictEqual(
			{
				customTitle: "From JSONL",
				aiTitle: undefined,
				bridged: false,
			},
		);
	});

	it("treats an empty custom-title as cleared so the ai title shows", async () =>
	{
		const filePath = writeSession(
			{
				type: "custom-title",
				customTitle: "Old name",
				sessionId,
			},
			{
				type: "ai-title",
				aiTitle: "Fix login",
				sessionId,
			},
			{
				type: "custom-title",
				customTitle: "",
				sessionId,
			},
		);
		expect(await readSessionTitleSources(filePath)).toStrictEqual(
			{
				customTitle: undefined,
				aiTitle: "Fix login",
				bridged: false,
			},
		);
	});

	it("flags a transcript bridged to claude.ai/code", async () =>
	{
		const filePath = writeSession(
			{
				type: "bridge-session",
				sessionId,
				bridgeSessionId: "cse_015KtMUgd6XyrAVv87Zaks48",
			},
			{
				type: "custom-title",
				customTitle: "claude.ai",
				sessionId,
			},
		);
		expect(await readSessionTitleSources(filePath)).toStrictEqual(
			{
				customTitle: "claude.ai",
				aiTitle: undefined,
				bridged: true,
			},
		);
	});

	it("titles a bridged session by the custom title this app pushed to claude.ai/code", async () =>
	{
		setBridgePushedTitle(sessionId, "Pushed name");
		const filePath = writeSession(
			{
				type: "bridge-session",
				sessionId,
				bridgeSessionId: "cse_015KtMUgd6XyrAVv87Zaks48",
			},
			{
				type: "custom-title",
				customTitle: "Pushed name",
				sessionId,
			},
			{
				type: "ai-title",
				aiTitle: "Parallel do-task workstreams",
				sessionId,
			},
		);
		const sources = await readSessionTitleSources(filePath);
		expect(
			{
				sources,
				title: resolveSessionTitle(
					{
						...sources,
						sessionId,
					},
				),
			},
		).toStrictEqual(
			{
				sources:
				{
					customTitle: "Pushed name",
					aiTitle: "Parallel do-task workstreams",
					bridged: false,
				},
				title: "Pushed name",
			},
		);
	});

	it("keeps the ai-title of a bridged session once its custom title moves off the pushed one", async () =>
	{
		setBridgePushedTitle(sessionId, "Pushed name");
		const filePath = writeSession(
			{
				type: "bridge-session",
				sessionId,
				bridgeSessionId: "cse_015KtMUgd6XyrAVv87Zaks48",
			},
			{
				type: "custom-title",
				customTitle: "Pushed name",
				sessionId,
			},
			{
				type: "custom-title",
				customTitle: "Local only",
				sessionId,
			},
			{
				type: "ai-title",
				aiTitle: "Parallel do-task workstreams",
				sessionId,
			},
		);
		expect(await readSessionTitleSources(filePath)).toStrictEqual(
			{
				customTitle: "Local only",
				aiTitle: "Parallel do-task workstreams",
				bridged: true,
			},
		);
	});
});

describe("readSession", () =>
{
	it("titles the session by its ai-title when no custom title exists", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "ai-titled.jsonl"),
			jsonl(
				userMessage("Hello"),
				{
					type: "ai-title",
					aiTitle: "Greeting",
					sessionId: "ai-titled",
				},
			),
		);

		const detail = await readSession(testDir, "ai-titled");
		expect(detail?.title).toBe("Greeting");
	});

	it("titles a bridged session by its ai-title over its custom title", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "bridged.jsonl"),
			jsonl(
				{
					type: "bridge-session",
					sessionId: "bridged",
					bridgeSessionId: "cse_015KtMUgd6XyrAVv87Zaks48",
				},
				userMessage("Hello"),
				{
					type: "custom-title",
					customTitle: "claude.ai",
					sessionId: "bridged",
				},
				{
					type: "ai-title",
					aiTitle: "Parallel do-task workstreams",
					sessionId: "bridged",
				},
			),
		);

		const detail = await readSession(testDir, "bridged");
		expect(detail?.title).toBe("Parallel do-task workstreams");
	});

	it("returns messages with text and tool calls", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "test-session.jsonl"),
			jsonl(
				userMessage("Hello"),
				assistantMessage([
					{
						type: "text",
						text: "Hi there!",
					},
					{
						type: "tool_use",
						id: "tool1",
						name: "Read",
						input:
						{
							file_path: "/src/index.ts",
						},
					},
				]),
			),
		);

		const detail = await readSession(testDir, "test-session");
		if (!detail) throw new Error("Expected non-null detail");
		expect(detail.title).toBe("Hello");
		expect(detail.projectName).toBe("app");
		expect(detail.projectId).toBe("-Users-craig-projects-app");
		expect(detail.messageCount).toBe(2);
		expect(detail.messages.map((m) => m.role)).toStrictEqual(["user", "assistant"]);

		expect(detail.messages[0]!.textBlocks).toStrictEqual(["Hello"]);

		expect(detail.messages[1]!.textBlocks).toStrictEqual(["Hi there!"]);
		expect(detail.messages[1]!.toolCalls).toStrictEqual([
			{
				id: "tool1",
				name: "Read",
				input:
				{
					file_path: "/src/index.ts",
				},
				sourceUuid: "",
			},
		]);
	});

	it("returns null for non-existent session", async () =>
	{
		expect(await readSession(testDir, "nonexistent")).toBe(null);
	});

	it("returns null for path traversal", async () =>
	{
		expect(await readSession(testDir, "../etc/passwd")).toBe(null);
	});

	it("returns null for invalid ID characters", async () =>
	{
		expect(await readSession(testDir, "foo/bar")).toBe(null);
		expect(await readSession(testDir, "foo bar")).toBe(null);
	});

	it("surfaces session-level provenance fields", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "prov.jsonl"),
			jsonl(
				userMessage(
					"Hello",
					{
						entrypoint: "sdk-cli",
						sessionKind: "bg",
						teamName: "alpha",
						forkedFrom:
						{
							sessionId: "parent-abc",
						},
					},
				),
				assistantMessage(
					[
						{
							type: "text",
							text: "Hi",
						},
					],
					{
						teamName: "beta",
					},
				),
				userMessage(
					"Again",
					{
						entrypoint: "sdk-ts",
						teamName: "alpha",
						forkedFrom: "ignored-second",
					},
				),
			),
		);

		const detail = await readSession(testDir, "prov");
		if (!detail) throw new Error("Expected non-null detail");
		expect(detail.entrypoint).toBe("sdk-cli");
		expect(detail.sessionKind).toBe("bg");
		expect(detail.teamNames).toStrictEqual(["alpha", "beta"]);
		expect(detail.forkedFromSessionId).toBe("parent-abc");
	});

	it("surfaces the latest cost-state record", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "costed.jsonl"),
			jsonl(
				{
					type: "cost-state",
					totalCostUSD: 1,
					totalLinesAdded: 1,
				},
				userMessage("Hello"),
				{
					type: "cost-state",
					totalCostUSD: "malformed",
				},
				{
					type: "cost-state",
					totalCostUSD: 2.5,
					totalLinesAdded: 10,
					totalLinesRemoved: 4,
					modelUsage:
					{
						"claude-opus-5-5":
						{
							costUSD: 2.5,
							inputTokens: 100,
							outputTokens: 50,
						},
					},
				},
				assistantMessage([
					{
						type: "text",
						text: "Hi",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "costed");
		expect(
			{
				costState: detail?.costState,
				messageCount: detail?.messageCount,
			},
		).toStrictEqual(
			{
				costState:
				{
					totalCostUSD: 2.5,
					linesAdded: 10,
					linesRemoved: 4,
					hasUnknownModelCost: false,
					models: [
						{
							model: "claude-opus-5-5",
							costUSD: 2.5,
							inputTokens: 100,
							outputTokens: 50,
							cacheReadInputTokens: 0,
							cacheCreationInputTokens: 0,
						},
					],
				},
				messageCount: 2,
			},
		);
	});

	it("reads forkedFrom as a plain string", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "forkstr.jsonl"),
			jsonl(
				userMessage(
					"Hi",
					{
						forkedFrom: "str-parent",
					},
				),
			),
		);

		const detail = await readSession(testDir, "forkstr");
		expect(detail!.forkedFromSessionId).toBe("str-parent");
	});

	it("omits provenance fields when absent", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(join(projDir, "plain.jsonl"), jsonl(userMessage("Hi")));

		const detail = await readSession(testDir, "plain");
		if (!detail) throw new Error("Expected non-null detail");
		expect(detail.entrypoint).toBeUndefined();
		expect(detail.sessionKind).toBeUndefined();
		expect(detail.teamNames).toBeUndefined();
		expect(detail.forkedFromSessionId).toBeUndefined();
	});

	it("skips progress and file-history-snapshot entries", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "test-sess.jsonl"),
			jsonl(
				{
					type: "file-history-snapshot",
					snapshot: {},
				},
				{
					type: "progress",
					subtype: "api_req_started",
				},
				userMessage("Hello"),
				{
					type: "progress",
					subtype: "bash_progress",
				},
				assistantMessage([
					{
						type: "text",
						text: "World",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "test-sess");
		expect(detail!.messages.map((m) => m.role)).toStrictEqual(["user", "assistant"]);
	});

	it("handles user content as array with text blocks", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "arr-user.jsonl"),
			jsonl(
				userMessageArray([
					{
						type: "text",
						text: "Check this",
					},
					{
						type: "tool_result",
						tool_use_id: "tool1",
						content: "result",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "arr-user");
		expect(detail!.messages[0]!.textBlocks).toStrictEqual(["Check this"]);
	});

	it("extracts image blocks from user content arrays", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		const base64Data =
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		writeFileSync(
			join(projDir, "image-user.jsonl"),
			jsonl(
				userMessageArray([
					{
						type: "text",
						text: "Here is a screenshot",
					},
					{
						type: "image",
						source:
						{
							type: "base64",
							media_type: "image/png",
							data: base64Data,
						},
					},
				]),
			),
		);

		const detail = await readSession(testDir, "image-user");
		expect(detail!.messages[0]!.textBlocks).toStrictEqual(["Here is a screenshot"]);
		expect(detail!.messages[0]!.content).toContainEqual(
			{
				type: "image",
				mediaType: "image/png",
				data: base64Data,
				sourceUuid: expect.any(String),
			},
		);
	});

	it("extracts document blocks from user content arrays", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		const pdfData =
			"JVBERi0xLjQKJeLjz9MNCiXi48zTDQoxIDAgb2JqDTw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+DWVuZG9iDTIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+Pg1lbmRvYg0zIDAgb2JqDTw8L1R5cGUvUGFnZS9QYXJlbnQgMiAwIFIvUmVzb3VyY2VzPDwvRm9udDw8L0YxIDQgMCBSPj4+Pi9NZWRpYUJveFswIDAgNjEyIDc5Ml0vQ29udGVudHMgNSAwIFI+Pg1lbmRvYg0";
		writeFileSync(
			join(projDir, "doc-user.jsonl"),
			jsonl(
				userMessageArray([
					{
						type: "text",
						text: "Please review this PDF",
					},
					{
						type: "document",
						source:
						{
							type: "base64",
							media_type: "application/pdf",
							data: pdfData,
						},
					},
				]),
			),
		);

		const detail = await readSession(testDir, "doc-user");
		expect(detail!.messages[0]!.textBlocks).toStrictEqual(["Please review this PDF"]);
		expect(detail!.messages[0]!.content).toContainEqual(
			{
				type: "document",
				mediaType: "application/pdf",
				data: pdfData,
				sourceUuid: expect.any(String),
			},
		);
	});

	it("skips thinking blocks from assistant", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "thinking.jsonl"),
			jsonl(
				userMessage("Hi"),
				assistantMessage([
					{
						type: "thinking",
						thinking: "Let me think...",
					},
					{
						type: "text",
						text: "Here is my answer",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "thinking");
		expect(detail!.messages[1]!.textBlocks).toStrictEqual(["Here is my answer"]);
	});

	it("coalesces consecutive same-role messages", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "coalesce.jsonl"),
			jsonl(
				userMessage("Part 1"),
				userMessage("Part 2"),
				assistantMessage([
					{
						type: "text",
						text: "Response",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "coalesce");
		expect(detail!.messages.map((m) => m.role)).toStrictEqual(["user", "assistant"]);
		expect(detail!.messages[0]!.textBlocks).toStrictEqual(["Part 1", "Part 2"]);
	});

	it("extracts tool_result and attaches to correct ToolCallInfo by id", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "tool-result.jsonl"),
			jsonl(
				userMessage("Read a file"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_1",
						name: "Read",
						input:
						{
							file_path: "/src/index.ts",
						},
					},
					{
						type: "tool_use",
						id: "tu_2",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_1",
						content: "     1\tconst x = 1;",
					},
					{
						type: "tool_result",
						tool_use_id: "tu_2",
						content: "file1.ts\nfile2.ts",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "tool-result");
		if (!detail) throw new Error("Expected non-null detail");
		const assistantMsg = detail.messages[1]!;
		expect(
			assistantMsg.toolCalls.map((tc) => (
			{
				id: tc.id,
				result: tc.result,
			})),
		).toStrictEqual([
			{
				id: "tu_1",
				result: "     1\tconst x = 1;",
			},
			{
				id: "tu_2",
				result: "file1.ts\nfile2.ts",
			},
		]);
	});

	it("handles array-format tool_result content", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "arr-result.jsonl"),
			jsonl(
				userMessage("Do something"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_a",
						name: "Read",
						input:
						{
							file_path: "/foo",
						},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_a",
						content: [
							{
								type: "text",
								text: "line 1",
							},
							{
								type: "text",
								text: "line 2",
							},
						],
					},
				]),
			),
		);

		const detail = await readSession(testDir, "arr-result");
		const tc = detail!.messages[1]!.toolCalls[0]!;
		expect(tc.result).toBe("line 1\nline 2");
	});

	it("captures is_error from tool_result", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "error-result.jsonl"),
			jsonl(
				userMessage("Try something"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_err",
						name: "Bash",
						input:
						{
							command: "bad-cmd",
						},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_err",
						content: "command not found",
						is_error: true,
					},
				]),
			),
		);

		const detail = await readSession(testDir, "error-result");
		const tc = detail!.messages[1]!.toolCalls[0]!;
		expect(tc.isError).toBe(true);
		expect(tc.result).toBe("command not found");
	});

	it("truncates results over 150 lines, but keeps a whole agent listing", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		const longResult = Array.from(
			{
				length: 200,
			},
			(_, i) => `line ${i + 1}`,
		).join("\n");
		const listing = [
			"Peer sessions (200):",
			...Array.from(
				{
					length: 200,
				},
				(_, i) => `  fake-${i + 1} [aaaaaa]  ·  interactive  ·  idle`,
			),
		].join("\n");
		writeFileSync(
			join(projDir, "long-result.jsonl"),
			jsonl(
				userMessage("Read big file"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_long",
						name: "Read",
						input:
						{
							file_path: "/big",
						},
					},
					{
						type: "tool_use",
						id: "tu_agents",
						name: "ListAgents",
						input: {},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_long",
						content: longResult,
					},
					{
						type: "tool_result",
						tool_use_id: "tu_agents",
						content: listing,
					},
				]),
			),
		);

		const detail = await readSession(testDir, "long-result");
		expect(detail!.messages[1]!.toolCalls.map((toolCall) => toolCall.result)).toStrictEqual([
			[...longResult.split("\n").slice(0, 150), "... (50 more lines)"].join("\n"),
			listing,
		]);
	});

	it("handles empty string tool_result content", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "empty-result.jsonl"),
			jsonl(
				userMessage("Go"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_e",
						name: "Write",
						input:
						{
							file_path: "/f.ts",
						},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_e",
						content: "",
						is_error: false,
					},
				]),
			),
		);

		const detail = await readSession(testDir, "empty-result");
		const tc = detail!.messages[1]!.toolCalls[0]!;
		expect(tc.result).toBe("");
		expect(tc.isError).toBe(undefined);
	});

	it("strips <tool_use_error> tags from error results", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "tool-error-tags.jsonl"),
			jsonl(
				userMessage("Edit"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_te",
						name: "Edit",
						input:
						{
							file_path: "/f.ts",
						},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_te",
						content: "<tool_use_error>Found 2 matches of the string</tool_use_error>",
						is_error: true,
					},
				]),
			),
		);

		const detail = await readSession(testDir, "tool-error-tags");
		const tc = detail!.messages[1]!.toolCalls[0]!;
		expect(tc.result).toBe("Found 2 matches of the string");
		expect(tc.isError).toBe(true);
	});

	it("handles orphan tool_use without matching tool_result", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "orphan.jsonl"),
			jsonl(
				userMessage("Go"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_orphan",
						name: "Read",
						input:
						{
							file_path: "/f",
						},
					},
				]),
			),
		);

		const detail = await readSession(testDir, "orphan");
		const tc = detail!.messages[1]!.toolCalls[0]!;
		expect(tc.result).toBe(undefined);
		expect(tc.isError).toBe(undefined);
	});

	it("renders slash commands as command pills and hides expanded prompt", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "cmd-session.jsonl"),
			jsonl(
				userMessage(
					"<command-message>git:commit</command-message>\n<command-name>/git:commit</command-name>\n<command-args>fix bug</command-args>",
				),
				userMessage("ALWAYS use the `code:cli` skill.\n\n## Context\nThis is the expanded prompt..."),
				assistantMessage([
					{
						type: "text",
						text: "Done!",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "cmd-session");
		if (!detail) throw new Error("Expected non-null detail");
		expect(detail.messages.map((m) => m.role)).toStrictEqual(["user", "assistant"]);
		const cmdMsg = detail.messages[0]!;
		expect(cmdMsg.role).toBe("user");
		expect(cmdMsg.isCommand).toBe(true);
		expect(cmdMsg.textBlocks).toStrictEqual(["/git:commit fix bug"]);
	});

	it("renders slash commands without args", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "cmd-noargs.jsonl"),
			jsonl(
				userMessage("<command-message>git:commit</command-message>\n<command-name>/git:commit</command-name>"),
				userMessage("Expanded prompt text here"),
				assistantMessage([
					{
						type: "text",
						text: "Ok",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "cmd-noargs");
		const cmdMsg = detail!.messages[0]!;
		expect(cmdMsg.isCommand).toBe(true);
		expect(cmdMsg.textBlocks).toStrictEqual(["/git:commit"]);
	});

	it("filters out local-command-caveat blocks", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "caveat.jsonl"),
			jsonl(
				userMessageArray([
					{
						type: "text",
						text: "<command-name>/git:commit</command-name>",
					},
					{
						type: "text",
						text: "<local-command-caveat>This command runs locally</local-command-caveat>",
					},
				]),
				assistantMessage([
					{
						type: "text",
						text: "Ok",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "caveat");
		const cmdMsg = detail!.messages[0]!;
		expect(cmdMsg.isCommand).toBe(true);
		expect(cmdMsg.textBlocks).toStrictEqual(["/git:commit"]);
	});

	it("still processes tool_results when coalescing onto command messages", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "cmd-tools.jsonl"),
			jsonl(
				userMessage("<command-name>/git:commit</command-name>"),
				assistantMessage([
					{
						type: "text",
						text: "Working...",
					},
					{
						type: "tool_use",
						id: "tu_cmd",
						name: "Bash",
						input:
						{
							command: "git commit",
						},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_cmd",
						content: "committed",
					},
					{
						type: "text",
						text: "Expanded prompt follow-up",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "cmd-tools");
		const assistantMsg = detail!.messages[1]!;
		expect(assistantMsg.toolCalls[0]!.result).toBe("committed");
	});

	it("parses bash-input as a bash content block with the command", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "bash-input.jsonl"),
			jsonl(
				userMessage("<bash-input>git status</bash-input>"),
				assistantMessage([
					{
						type: "text",
						text: "Done",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "bash-input");
		expect(detail!.messages.map((m) => m.role)).toStrictEqual(["user", "assistant"]);
		const msg = detail!.messages[0]!;
		expect(msg.content).toStrictEqual([
			{
				type: "bash-input",
				command: "git status",
				sourceUuid: "",
			},
		]);
		expect(msg.textBlocks).toStrictEqual([]);
	});

	it("coalesces bash-input with following bash-stdout/bash-stderr", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "bash-pair.jsonl"),
			jsonl(
				userMessage("<bash-input>ls</bash-input>"),
				userMessage("<bash-stdout>foo\nbar</bash-stdout><bash-stderr></bash-stderr>"),
				assistantMessage([
					{
						type: "text",
						text: "Done",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "bash-pair");
		expect(detail!.messages.map((m) => m.role)).toStrictEqual(["user", "assistant"]);
		const msg = detail!.messages[0]!;
		expect(msg.content).toStrictEqual([
			{
				type: "bash-input",
				command: "ls",
				sourceUuid: "",
			},
			{
				type: "bash-output",
				stdout: "foo\nbar",
				stderr: "",
				sourceUuid: "",
			},
		]);
		expect(msg.textBlocks).toStrictEqual([]);
	});

	it("captures stderr content in bash-output", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "bash-stderr.jsonl"),
			jsonl(
				userMessage("<bash-input>cat missing</bash-input>"),
				userMessage("<bash-stdout></bash-stdout><bash-stderr>cat: missing: No such file</bash-stderr>"),
				assistantMessage([
					{
						type: "text",
						text: "Done",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "bash-stderr");
		const msg = detail!.messages[0]!;
		expect(msg.content).toContainEqual(
			{
				type: "bash-output",
				stdout: "",
				stderr: "cat: missing: No such file",
				sourceUuid: expect.any(String),
			},
		);
	});

	it("regular user messages are not marked as commands", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "regular.jsonl"),
			jsonl(
				userMessage("Fix the bug"),
				assistantMessage([
					{
						type: "text",
						text: "Ok",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "regular");
		expect(detail!.messages[0]!.isCommand).toBe(undefined);
	});

	it("handles <persisted-output> wrapper in tool results", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		const content =
			"<persisted-output>\nOutput too large (180.3KB). Full output saved to: /tmp/result.txt\n\nPreview (first 2KB):\nsome preview content\n</persisted-output>";
		writeFileSync(
			join(projDir, "persisted.jsonl"),
			jsonl(
				userMessage("Run"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_p",
						name: "Bash",
						input:
						{
							command: "cat big.log",
						},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_p",
						content,
					},
				]),
			),
		);

		const detail = await readSession(testDir, "persisted");
		const tc = detail!.messages[1]!.toolCalls[0]!;
		expect(tc.result).toBe(
			"Output too large (180.3KB). Full output saved to: /tmp/result.txt\n\nPreview (first 2KB):\nsome preview content",
		);
	});

	it("tool_result blocks do not leak into user textBlocks", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		mkdirSync(
			projDir,
			{
				recursive: true,
			},
		);
		writeFileSync(
			join(projDir, "no-leak.jsonl"),
			jsonl(
				userMessage("Go"),
				assistantMessage([
					{
						type: "tool_use",
						id: "tu_x",
						name: "Read",
						input:
						{
							file_path: "/x",
						},
					},
				]),
				userMessageArray([
					{
						type: "tool_result",
						tool_use_id: "tu_x",
						content: "file content here",
					},
					{
						type: "text",
						text: "Follow-up question",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "no-leak");
		const userMsg = detail!.messages.find((m) => m.role === "user" && m.textBlocks.includes("Follow-up question"));
		if (!userMsg) throw new Error("Expected user message with follow-up");
		expect(userMsg.textBlocks).toStrictEqual(["Follow-up question"]);
	});

	describe("sourceUuid tracking", () =>
	{
		const U1 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
		const U2 = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
		const U3 = "cccccccc-cccc-cccc-cccc-cccccccccccc";

		it("attaches sourceUuid to text content blocks", async () =>
		{
			const projDir = join(testDir, "-Users-craig-projects-app");
			mkdirSync(
				projDir,
				{
					recursive: true,
				},
			);
			writeFileSync(
				join(projDir, "src-uuid.jsonl"),
				jsonl(
					userMessage(
						"hello",
						{
							uuid: U1,
						},
					),
					assistantMessage(
						[
							{
								type: "text",
								text: "world",
							},
						],
						{
							uuid: U2,
						},
					),
				),
			);
			const detail = await readSession(testDir, "src-uuid");
			expect(detail!.messages[0]!.content[0]).toStrictEqual(
				{
					type: "text",
					text: "hello",
					sourceUuid: U1,
				},
			);
			expect(detail!.messages[1]!.content[0]).toStrictEqual(
				{
					type: "text",
					text: "world",
					sourceUuid: U2,
				},
			);
		});

		it("preserves distinct sourceUuids when same-role messages coalesce", async () =>
		{
			const projDir = join(testDir, "-Users-craig-projects-app");
			mkdirSync(
				projDir,
				{
					recursive: true,
				},
			);
			writeFileSync(
				join(projDir, "coalesce-uuid.jsonl"),
				jsonl(
					userMessage(
						"part 1",
						{
							uuid: U1,
						},
					),
					userMessage(
						"part 2",
						{
							uuid: U2,
						},
					),
				),
			);
			const detail = await readSession(testDir, "coalesce-uuid");
			const blocks = detail!.messages[0]!.content;
			expect(blocks).toStrictEqual([
				{
					type: "text",
					text: "part 1",
					sourceUuid: U1,
				},
				{
					type: "text",
					text: "part 2",
					sourceUuid: U2,
				},
			]);
		});

		it("attaches different uuids to bash-input and bash-output", async () =>
		{
			const projDir = join(testDir, "-Users-craig-projects-app");
			mkdirSync(
				projDir,
				{
					recursive: true,
				},
			);
			writeFileSync(
				join(projDir, "bash-uuid.jsonl"),
				jsonl(
					userMessage(
						"<bash-input>ls</bash-input>",
						{
							uuid: U1,
						},
					),
					userMessage(
						"<bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>",
						{
							uuid: U2,
						},
					),
				),
			);
			const detail = await readSession(testDir, "bash-uuid");
			const blocks = detail!.messages[0]!.content;
			expect(blocks[0]).toStrictEqual(
				{
					type: "bash-input",
					command: "ls",
					sourceUuid: U1,
				},
			);
			expect(blocks[1]).toStrictEqual(
				{
					type: "bash-output",
					stdout: "x",
					stderr: "",
					sourceUuid: U2,
				},
			);
		});

		it("attaches sourceUuid + resultUuid to tool calls", async () =>
		{
			const projDir = join(testDir, "-Users-craig-projects-app");
			mkdirSync(
				projDir,
				{
					recursive: true,
				},
			);
			writeFileSync(
				join(projDir, "tool-uuid.jsonl"),
				jsonl(
					assistantMessage(
						[
							{
								type: "tool_use",
								id: "tu_1",
								name: "Read",
								input:
								{
									file_path: "/x",
								},
							},
						],
						{
							uuid: U1,
						},
					),
					{
						type: "user",
						uuid: U2,
						message:
						{
							role: "user",
							content: [
								{
									type: "tool_result",
									tool_use_id: "tu_1",
									content: "ok",
								},
							],
						},
					},
				),
			);
			const detail = await readSession(testDir, "tool-uuid");
			const tc = detail!.messages[0]!.toolCalls[0]!;
			expect(tc).toStrictEqual(
				{
					id: "tu_1",
					name: "Read",
					input:
					{
						file_path: "/x",
					},
					result: "ok",
					sourceUuid: U1,
					resultUuid: U2,
				},
			);
		});

		it("returns uuidToLine map mapping uuids to file line numbers", async () =>
		{
			const projDir = join(testDir, "-Users-craig-projects-app");
			mkdirSync(
				projDir,
				{
					recursive: true,
				},
			);
			writeFileSync(
				join(projDir, "lines-uuid.jsonl"),
				jsonl(
					userMessage(
						"a",
						{
							uuid: U1,
						},
					),
					userMessage(
						"b",
						{
							uuid: U2,
						},
					),
					assistantMessage(
						[
							{
								type: "text",
								text: "c",
							},
						],
						{
							uuid: U3,
						},
					),
				),
			);
			const detail = await readSession(testDir, "lines-uuid");
			expect(detail!.uuidToLine.get(U1)).toBe(0);
			expect(detail!.uuidToLine.get(U2)).toBe(1);
			expect(detail!.uuidToLine.get(U3)).toBe(2);
		});
	});

	describe("readSessionRawWindow", () =>
	{
		const U = (n: number) => `${String(n).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd`;

		function makeFile(sessionId: string, ...entries: Record<string, unknown>[])
		{
			const projDir = join(testDir, "-Users-craig-projects-app");
			mkdirSync(
				projDir,
				{
					recursive: true,
				},
			);
			writeFileSync(join(projDir, `${sessionId}.jsonl`), jsonl(...entries));
		}

		it("returns the focal entry plus before+after context", async () =>
		{
			makeFile(
				"rw-mid",
				userMessage(
					"a",
					{
						uuid: U(0),
					},
				),
				userMessage(
					"b",
					{
						uuid: U(1),
					},
				),
				userMessage(
					"c",
					{
						uuid: U(2),
					},
				),
				userMessage(
					"d",
					{
						uuid: U(3),
					},
				),
				userMessage(
					"e",
					{
						uuid: U(4),
					},
				),
			);
			const result = await readSessionRawWindow(testDir, "rw-mid", U(2), 1);
			if (!result) throw new Error("Expected non-null result");
			expect(result.focal.lineIndex).toBe(2);
			expect(result.before.map((b) => b.lineIndex)).toStrictEqual([1]);
			expect(result.after.map((a) => a.lineIndex)).toStrictEqual([3]);
		});

		it("returns null when uuid not found", async () =>
		{
			makeFile(
				"rw-miss",
				userMessage(
					"a",
					{
						uuid: U(0),
					},
				),
			);
			const result = await readSessionRawWindow(testDir, "rw-miss", U(99), 5);
			expect(result).toBe(null);
		});

		it("handles focal at start of file with empty before window", async () =>
		{
			makeFile(
				"rw-start",
				userMessage(
					"a",
					{
						uuid: U(0),
					},
				),
				userMessage(
					"b",
					{
						uuid: U(1),
					},
				),
			);
			const result = await readSessionRawWindow(testDir, "rw-start", U(0), 5);
			expect(result!.focal.lineIndex).toBe(0);
			expect(result!.before.map((b) => b.lineIndex)).toStrictEqual([]);
			expect(result!.after.map((a) => a.lineIndex)).toStrictEqual([1]);
		});

		it("handles focal at end of file with empty after window", async () =>
		{
			makeFile(
				"rw-end",
				userMessage(
					"a",
					{
						uuid: U(0),
					},
				),
				userMessage(
					"b",
					{
						uuid: U(1),
					},
				),
			);
			const result = await readSessionRawWindow(testDir, "rw-end", U(1), 5);
			expect(result!.focal.lineIndex).toBe(1);
			expect(result!.before.map((b) => b.lineIndex)).toStrictEqual([0]);
			expect(result!.after.map((a) => a.lineIndex)).toStrictEqual([]);
		});

		it("marks malformed JSON lines as parse errors in context", async () =>
		{
			const projDir = join(testDir, "-Users-craig-projects-app");
			mkdirSync(
				projDir,
				{
					recursive: true,
				},
			);
			const lines = [
				JSON.stringify(
					userMessage(
						"a",
						{
							uuid: U(0),
						},
					),
				),
				"{not valid json",
				JSON.stringify(
					userMessage(
						"c",
						{
							uuid: U(2),
						},
					),
				),
			].join("\n");
			writeFileSync(join(projDir, "rw-bad.jsonl"), lines + "\n");
			const result = await readSessionRawWindow(testDir, "rw-bad", U(2), 2);
			expect(result!.before.some((b) => b.parseError === true)).toBe(true);
		});

		it("returns the focal raw line and uuid", async () =>
		{
			makeFile(
				"rw-parse",
				userMessage(
					"a",
					{
						uuid: U(0),
					},
				),
			);
			const result = await readSessionRawWindow(testDir, "rw-parse", U(0), 0);
			expect(result!.focal.uuid).toBe(U(0));
			expect(JSON.parse(result!.focal.raw)).toStrictEqual(
				{
					type: "user",
					uuid: U(0),
					message:
					{
						role: "user",
						content: "a",
					},
				},
			);
		});
	});

	it("reads subagent JSONL files from nested directory", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		const sessionDir = join(projDir, "parent-session-id");
		const subagentsDir = join(sessionDir, "subagents");
		mkdirSync(
			subagentsDir,
			{
				recursive: true,
			},
		);

		writeFileSync(
			join(subagentsDir, "agent-abc123.jsonl"),
			jsonl(
				userMessage("Start subagent work"),
				assistantMessage([
					{
						type: "text",
						text: "Subagent response",
					},
				]),
			),
		);

		const detail = await readSession(testDir, "agent-abc123");
		if (!detail) throw new Error("Expected non-null detail");
		expect(detail.id).toBe("agent-abc123");
		expect(detail.title).toBe("Start subagent work");
		expect(detail.projectId).toBe("-Users-craig-projects-app");
		expect(detail.messages.map((m) => m.role)).toStrictEqual(["user", "assistant"]);
	});

	it("resolves a workflow agent transcript under subagents/workflows/<runId>/", async () =>
	{
		const projDir = join(testDir, "-Users-craig-projects-app");
		const runDir = join(projDir, "sess-1", "subagents", "workflows", "wf_x-1");
		mkdirSync(
			runDir,
			{
				recursive: true,
			},
		);
		const filePath = join(runDir, "agent-aw1.jsonl");
		writeFileSync(filePath, jsonl(userMessage("Workflow agent work")));

		expect(await resolveSessionFilePath(testDir, "agent-aw1")).toStrictEqual(
			{
				filePath,
				project: "-Users-craig-projects-app",
			},
		);
		expect(await resolveSessionFilePath(testDir, "agent-../wf_x-1/agent-aw1")).toBeNull();
		expect(await resolveSessionFilePath(testDir, "agent-missing")).toBeNull();
	});
});

describe("readNewJsonlLines", () =>
{
	it("reads all lines from byte offset 0", async () =>
	{
		const filePath = join(testDir, "delta.jsonl");
		writeFileSync(
			filePath,
			jsonl(
				userMessage("Hello"),
				assistantMessage([
					{
						type: "text",
						text: "Hi",
					},
				]),
			),
		);

		const result = await readNewJsonlLines(filePath, 0);
		expect(result.lines.map((line) => line["type"])).toStrictEqual(["user", "assistant"]);
		expect(result.nextByteOffset).toBeGreaterThan(0);
	});

	it("reads only new lines from a non-zero byte offset", async () =>
	{
		const filePath = join(testDir, "incremental.jsonl");
		const firstLine = JSON.stringify(userMessage("Hello")) + "\n";
		writeFileSync(filePath, firstLine);

		const firstResult = await readNewJsonlLines(filePath, 0);
		expect(firstResult.lines.map((line) => line["type"])).toStrictEqual(["user"]);

		appendFileSync(
			filePath,
			JSON.stringify(
				assistantMessage([
					{
						type: "text",
						text: "Hi",
					},
				]),
			) + "\n",
		);

		const secondResult = await readNewJsonlLines(filePath, firstResult.nextByteOffset);
		expect(secondResult.lines.map((line) => line["type"])).toStrictEqual(["assistant"]);
		expect(secondResult.nextByteOffset).toBeGreaterThan(firstResult.nextByteOffset);
	});

	it("skips partial/malformed trailing line without advancing offset", async () =>
	{
		const filePath = join(testDir, "partial.jsonl");
		const completeLine = JSON.stringify(userMessage("Hello")) + "\n";
		const partialLine = '{"type":"assistant","message":{"role":"asse';
		writeFileSync(filePath, completeLine + partialLine);

		const result = await readNewJsonlLines(filePath, 0);
		expect(result.lines.map((line) => line["type"])).toStrictEqual(["user"]);
		// Offset should only advance past the complete line, not the partial one
		expect(result.nextByteOffset).toBe(Buffer.byteLength(completeLine, "utf-8"));
	});

	it("skips a malformed newline-terminated mid-file line and advances past it", async () =>
	{
		const filePath = join(testDir, "truncated-then-resumed.jsonl");
		const firstLine = JSON.stringify(userMessage("Hello")) + "\n";
		const truncatedLine = '{"type":"assistant","message":{"role":"asse\n';
		const resumedLine =
			JSON.stringify(
				assistantMessage([
					{
						type: "text",
						text: "Hi",
					},
				]),
			) + "\n";
		writeFileSync(filePath, firstLine + truncatedLine + resumedLine);

		const result = await readNewJsonlLines(filePath, 0);
		expect(result).toStrictEqual(
			{
				lines: [JSON.parse(firstLine), JSON.parse(resumedLine)],
				nextByteOffset: Buffer.byteLength(firstLine + truncatedLine + resumedLine, "utf-8"),
			},
		);
	});

	it("skips a malformed newline-terminated last line and advances past it", async () =>
	{
		const filePath = join(testDir, "terminated-bad-tail.jsonl");
		const firstLine = JSON.stringify(userMessage("Hello")) + "\n";
		const badLine = "not json\n";
		writeFileSync(filePath, firstLine + badLine);

		const result = await readNewJsonlLines(filePath, 0);
		expect(result).toStrictEqual(
			{
				lines: [JSON.parse(firstLine)],
				nextByteOffset: Buffer.byteLength(firstLine + badLine, "utf-8"),
			},
		);
	});

	it("returns empty array when offset is at end of file", async () =>
	{
		const filePath = join(testDir, "at-end.jsonl");
		writeFileSync(filePath, jsonl(userMessage("Hello")));

		const firstResult = await readNewJsonlLines(filePath, 0);
		const secondResult = await readNewJsonlLines(filePath, firstResult.nextByteOffset);
		expect(secondResult.lines).toStrictEqual([]);
		expect(secondResult.nextByteOffset).toBe(firstResult.nextByteOffset);
	});

	it("handles empty lines in the file", async () =>
	{
		const filePath = join(testDir, "blanks.jsonl");
		writeFileSync(
			filePath,
			JSON.stringify(userMessage("Hello")) +
				"\n\n" +
				JSON.stringify(
					assistantMessage([
						{
							type: "text",
							text: "Hi",
						},
					]),
				) +
				"\n",
		);

		const result = await readNewJsonlLines(filePath, 0);
		expect(result.lines.map((line) => line["type"])).toStrictEqual(["user", "assistant"]);
	});
});
