import {describe, it, expect} from "vite-plus/test";
import {processTranscript, processNewRecords} from "../src/lib/transcript";
import {trailingAwayRecap} from "../src/lib/away-recap";
import rowSpecimens from "./fixtures/transcript-row-specimens.json";
import {buildClientToolCall} from "../src/components/tool-renderers/types";
import
{
	extractToolResultContent,
	extractToolResultImages,
	stripResultTags,
	truncateResult,
	stripCommandTags,
	stripHarnessTags,
} from "../src/lib/session-utils";
import {extractSessionTitle} from "../src/lib/prompt-title";
import {toolLabel} from "../src/lib/tool-labels";

// ---------------------------------------------------------------------------
// Helper: build a minimal JSONL record
// ---------------------------------------------------------------------------

function userRecord(content: unknown, extra: Record<string, unknown> = {}): Record<string, unknown>
{
	return {
		type: "user",
		message:
		{
			role: "user",
			content,
		},
		...extra,
	};
}

function assistantRecord(content: unknown, extra: Record<string, unknown> = {}): Record<string, unknown>
{
	return {
		type: "assistant",
		message:
		{
			role: "assistant",
			content,
		},
		...extra,
	};
}

// ---------------------------------------------------------------------------
// processTranscript
// ---------------------------------------------------------------------------

describe("processTranscript", () =>
{
	it("returns empty results for empty input", () =>
	{
		const result = processTranscript([]);
		expect(result.lines).toStrictEqual([]);
		expect(result.toolResultMap.size).toBe(0);
		expect(result.uuidToLine.size).toBe(0);
		expect(result.title).toBe("");
		expect(result.customTitle).toBeUndefined();
	});

	it("includes user and assistant lines with lineIndex", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
					timestamp: "1999-12-31T00:00:00Z",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "Hi",
					},
				],
				{
					uuid: "a-1",
					timestamp: "1999-12-31T00:01:00Z",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(2);
		expect(result.lines[0]!.type).toBe("user");
		expect(result.lines[0]!.lineIndex).toBe(0);
		expect(result.lines[1]!.type).toBe("assistant");
		expect(result.lines[1]!.lineIndex).toBe(1);
	});

	it("normalizes snake_case session identifiers for rendered lines", () =>
	{
		const result = processTranscript([
			userRecord(
				"Hello",
				{
					uuid: "u-1",
					session_id: "record-session",
				},
			),
		]);

		expect(result.lines).toStrictEqual([
			{
				type: "user",
				uuid: "u-1",
				sessionId: "record-session",
				message:
				{
					role: "user",
					content: "Hello",
				},
				lineIndex: 0,
			},
		]);
	});

	it("filters out non-rendering record types", () =>
	{
		const records = [
			{
				type: "system",
				uuid: "sys-1",
				timestamp: "1999-12-31T00:00:00Z",
			},
			{
				type: "progress",
				uuid: "prog-1",
			},
			{
				type: "file-history-snapshot",
				snapshot:
				{
					trackedFileBackups: {},
				},
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toStrictEqual([]);
	});

	it("extracts title from first user text", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Fix the login page",
					},
				],
				{
					uuid: "u-1",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "Done",
					},
				],
				{
					uuid: "a-1",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.title).toBe("Fix the login page");
	});

	it("extracts customTitle from custom-title records", () =>
	{
		const records = [
			{
				type: "custom-title",
				customTitle: "My Custom Title",
				sessionId: "s-1",
			},
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.customTitle).toBe("My Custom Title");
	});

	it("consumes session-owner records as metadata instead of rendering them", () =>
	{
		const records = [
			{
				type: "session-owner",
				accountUuid: "acct-1",
				organizationUuid: "org-1",
				sessionId: "s-1",
			},
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
			{
				type: "session-owner",
				accountUuid: "acct-2",
				organizationUuid: "org-2",
				sessionId: "s-1",
			},
		];
		const result = processTranscript(records);
		expect(result.lines.map((line) => line.type)).toStrictEqual(["user"]);
		expect(result.sessionOwner).toStrictEqual(
			{
				accountUuid: "acct-2",
				organizationUuid: "org-2",
			},
		);
	});

	it("builds uuidToLine mapping", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "Hi",
					},
				],
				{
					uuid: "a-1",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.uuidToLine.get("u-1")).toBe(0);
		expect(result.uuidToLine.get("a-1")).toBe(1);
	});

	it("pairs tool_use with tool_result and computes duration", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					uuid: "a-1",
					timestamp: "1999-12-31T00:00:00.000Z",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: "file1.txt\nfile2.txt",
					},
				],
				{
					uuid: "u-1",
					timestamp: "1999-12-31T00:00:05.000Z",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.toolResultMap.size).toBe(1);
		const toolResult = result.toolResultMap.get("tool-1");
		expect(toolResult).toStrictEqual(
			{
				result: "file1.txt\nfile2.txt",
				isError: false,
				resultUuid: "u-1",
				duration: 5000,
			},
		);
	});

	it("carries the permission decision onto the tool result", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					uuid: "a-1",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: "ok",
					},
				],
				{
					uuid: "u-1",
					permissionDecision:
					{
						decision: "accept",
						source: "config",
						reasonType: "classifier",
					},
				},
			),
		];
		expect(processTranscript(records).toolResultMap.get("tool-1")).toStrictEqual(
			{
				result: "ok",
				isError: false,
				resultUuid: "u-1",
				permission:
				{
					decision: "accept",
					source: "config",
					reasonType: "classifier",
				},
			},
		);
	});

	it("carries upstream's output shape for saved, previewed and empty results, and full pretty JSON past the line cap", () =>
	{
		const saved =
			"Error: result (75,442 characters across 1,903 lines) exceeds maximum allowed tokens. Output has been saved to /x/tool-results/mcp-1.txt.\nFormat: Plain text";
		const preview =
			"<persisted-output>\nOutput too large (74.1KB). Full output saved to: /x/tool-results/a.txt\n\nPreview (first 2KB):\nline1\nline2\n...\n</persisted-output>";
		const bigJson = JSON.stringify(
			Array.from(
				{
					length: 300,
				},
				(_, i) => i,
			),
		);
		const listing = [
			"Peer sessions (200):",
			...Array.from(
				{
					length: 200,
				},
				(_, i) => `  fake-${i + 1} [aaaaaa]  ·  interactive  ·  idle`,
			),
		].join("\n");
		const call = (id: string, name: string) => (
		{
			type: "tool_use",
			id,
			name,
			input: {},
		});
		const records = [
			assistantRecord(
				[
					call("t-saved", "mcp__gmail__search"),
					call("t-preview", "Grep"),
					call("t-empty", "Glob"),
					call("t-plain", "Grep"),
					call("t-json", "mcp__db__query"),
					call("t-error", "mcp__gmail__search"),
					call("t-agents", "ListAgents"),
				],
				{
					uuid: "a-1",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "t-saved",
						content: saved,
					},
				],
				{
					uuid: "u-1",
					toolUseResult: saved,
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "t-preview",
						content: preview,
					},
				],
				{
					uuid: "u-2",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "t-empty",
						content: "(Glob completed with no output)",
					},
				],
				{
					uuid: "u-3",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "t-plain",
						content: "a.ts",
					},
				],
				{
					uuid: "u-4",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "t-json",
						content: bigJson.replaceAll(",", ",\n"),
					},
				],
				{
					uuid: "u-5",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "t-error",
						content: saved,
						is_error: true,
					},
				],
				{
					uuid: "u-6",
					toolUseResult: saved,
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "t-agents",
						content: listing,
					},
				],
				{
					uuid: "u-7",
				},
			),
		];
		const map = processTranscript(records).toolResultMap;
		const json = map.get("t-json");
		expect(
			{
				saved: map.get("t-saved")?.outputShape,
				preview: map.get("t-preview")?.outputShape,
				empty: map.get("t-empty")?.outputShape,
				plainKeys: Object.keys(map.get("t-plain") ?? {}),
				jsonHead: json?.resultJson?.slice(0, 4),
				jsonLines: json?.resultJson?.split("\n").length,
				jsonResultTail: json?.result.split("\n").at(-1),
				errorShape: map.get("t-error")?.outputShape,
				agents: map.get("t-agents")?.result,
				agentsLabel: toolLabel(
					{
						name: "ListAgents",
						input: {},
						result: map.get("t-agents")!.result,
					},
				),
			},
		).toStrictEqual(
			{
				saved:
				{
					note:
					{
						kind: "saved",
						path: "/x/tool-results/mcp-1.txt",
					},
					toldClaude: saved,
				},
				preview:
				{
					note:
					{
						kind: "preview",
						path: "/x/tool-results/a.txt",
					},
					body: "line1\nline2",
				},
				empty:
				{
					status: "empty",
				},
				plainKeys: ["result", "isError", "resultUuid"],
				jsonHead: "[\n  ",
				jsonLines: 302,
				jsonResultTail: "... (150 more lines)",
				errorShape: undefined,
				agents: listing,
				agentsLabel:
				{
					verb: "Listed 200 agents",
				},
			},
		);
	});

	it("carries a Bash output view only when it differs from the plain result, made before the line cap", () =>
	{
		const longOutput = Array.from(
			{
				length: 150,
			},
			(_, index) => `line ${index}`,
		).join("\n");
		const results = [
			{
				id: "t-exit",
				name: "Bash",
				content: `Exit code 3\n${longOutput}`,
				isError: true,
				toolUseResult: `Error: Exit code 3\n${longOutput}`,
			},
			{
				id: "t-powershell",
				name: "PowerShell",
				content: "Exit code 3\nbefore",
				isError: true,
				toolUseResult: "Error: Exit code 3\nbefore",
			},
			{
				id: "t-hint",
				name: "Bash",
				content: `${longOutput}\nlast\nHINT`,
				isError: false,
				toolUseResult:
				{
					stdout: `${longOutput}\nlast`,
					stderr: "",
					staleReadFileStateHint: "HINT",
				},
			},
			{
				id: "t-plain",
				name: "Bash",
				content: "before",
				isError: false,
				toolUseResult:
				{
					stdout: "before",
					stderr: "",
				},
			},
			{
				id: "t-other-tool",
				name: "Grep",
				content: "Exit code 3\nbefore",
				isError: true,
				toolUseResult: "Error: Exit code 3\nbefore",
			},
			{
				id: "t-killed",
				name: "Bash",
				content: "Exit code 137\nbefore",
				isError: true,
				toolUseResult: "User rejected tool use",
			},
			{
				id: "t-background",
				name: "Bash",
				content: "Command running in background with ID: bg1. Output is being written to: /x/bg1.output",
				isError: false,
				toolUseResult: undefined,
				runInBackground: true,
			},
			{
				id: "t-saved",
				name: "Bash",
				content: `<persisted-output>\nOutput too large (106.3KB). Full output saved to: /x/tool-results/a.txt\n\nPreview (first 2KB):\n${longOutput}\nlast\n...\n</persisted-output>`,
				isError: false,
				toolUseResult:
				{
					stdout: "before",
					stderr: "",
					persistedOutputPath: "/x/tool-results/a.txt",
				},
			},
		];
		const records = [
			assistantRecord(
				results.map(({id, name, runInBackground}) => (
				{
					type: "tool_use",
					id,
					name,
					input:
						name === "Grep"
							?
								{
									pattern: "x",
								}
							:
								{
									command: "x",
									...(runInBackground === true
										?
											{
												run_in_background: true,
											}
										: {}),
								},
				})),
				{
					uuid: "a-1",
				},
			),
			...results.map(({id, content, isError, toolUseResult}) =>
				userRecord(
					[
						{
							type: "tool_result",
							tool_use_id: id,
							content,
							is_error: isError,
						},
					],
					{
						uuid: `u-${id}`,
						toolUseResult,
					},
				),
			),
		];
		const map = processTranscript(records).toolResultMap;
		expect(
			results.map(({id}) => (
			{
				result: map.get(id)?.result,
				bashOutput: map.get(id)?.bashOutput,
			})),
		).toStrictEqual([
			{
				result: `Exit code 3\n${longOutput.replace(/\nline 149$/, "")}\n... (1 more lines)`,
				bashOutput:
				{
					text: longOutput,
					exitCode: 3,
				},
			},
			{
				result: "Exit code 3\nbefore",
				bashOutput:
				{
					text: "before",
					exitCode: 3,
				},
			},
			{
				result: `${longOutput}\n... (2 more lines)`,
				bashOutput:
				{
					text: `${longOutput}\n... (1 more lines)`,
				},
			},
			{
				result: "before",
				bashOutput: undefined,
			},
			{
				result: "Exit code 3\nbefore",
				bashOutput: undefined,
			},
			{
				result: "Exit code 137\nbefore",
				bashOutput:
				{
					text: "before",
					state: "stoppedRunning",
				},
			},
			{
				result: "Command running in background with ID: bg1. Output is being written to: /x/bg1.output",
				bashOutput:
				{
					text: "",
					state: "background",
					background:
					{
						taskId: "bg1",
						path: "/x/bg1.output",
					},
				},
			},
			{
				result: `Output too large (106.3KB). Full output saved to: /x/tool-results/a.txt\n\nPreview (first 2KB):\n${longOutput.split("\n").slice(0, 147).join("\n")}\n... (5 more lines)`,
				// The size line says how much shows, so the CLI's preview is not cut again.
				bashOutput:
				{
					text: `${longOutput}\nlast\n...`,
					saved:
					{
						total: "106.3KB",
						shown: "2KB",
						path: "/x/tool-results/a.txt",
					},
				},
			},
		]);
	});

	it("carries the sandboxed flag onto the tool result", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					uuid: "a-1",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: "ok",
					},
				],
				{
					uuid: "u-1",
					sandboxed: false,
				},
			),
		];
		expect(processTranscript(records).toolResultMap.get("tool-1")).toStrictEqual(
			{
				result: "ok",
				isError: false,
				resultUuid: "u-1",
				sandboxed: false,
			},
		);
	});

	it("marks error tool results", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "fail",
						},
					},
				],
				{
					uuid: "a-1",
					timestamp: "1999-12-31T00:00:00Z",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: "error msg",
						is_error: true,
					},
				],
				{
					uuid: "u-1",
					timestamp: "1999-12-31T00:00:01Z",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.toolResultMap.get("tool-1")!.isError).toBe(true);
	});

	it("strips system-reminder tags from tool results", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "echo hi",
						},
					},
				],
				{
					uuid: "a-1",
					timestamp: "1999-12-31T00:00:00Z",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: "output<system-reminder>hidden</system-reminder>",
					},
				],
				{
					uuid: "u-1",
					timestamp: "1999-12-31T00:00:01Z",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.toolResultMap.get("tool-1")!.result).toBe("output");
	});

	it("truncates long tool results", () =>
	{
		const longContent = Array.from(
			{
				length: 200,
			},
			(_, i) => `line ${i}`,
		).join("\n");
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "cat big",
						},
					},
				],
				{
					uuid: "a-1",
					timestamp: "1999-12-31T00:00:00Z",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: longContent,
					},
				],
				{
					uuid: "u-1",
					timestamp: "1999-12-31T00:00:01Z",
				},
			),
		];
		const result = processTranscript(records);
		const resultText = result.toolResultMap.get("tool-1")!.result;
		const resultLines = resultText.split("\n");
		expect(resultLines.length).toBeLessThanOrEqual(151);
		expect(resultLines[resultLines.length - 1]).toMatch(/\d+ more lines/);
	});

	it("handles tool_result with array content blocks", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Read",
						input:
						{
							file_path: "/tmp/f",
						},
					},
				],
				{
					uuid: "a-1",
					timestamp: "1999-12-31T00:00:00Z",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: [
							{
								type: "text",
								text: "line1",
							},
							{
								type: "text",
								text: "line2",
							},
						],
					},
				],
				{
					uuid: "u-1",
					timestamp: "1999-12-31T00:00:01Z",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.toolResultMap.get("tool-1")!.result).toBe("line1\nline2");
	});

	it("includes agent-name lines", () =>
	{
		const records = [
			{
				type: "agent-name",
				agentName: "test-agent",
				sessionId: "s-1",
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(1);
		expect(result.lines[0]).toStrictEqual(
			{
				type: "agent-name",
				agentName: "test-agent",
				lineIndex: 0,
			},
		);
	});

	it("includes agent-color lines", () =>
	{
		const records = [
			{
				type: "agent-color",
				agentColor: "#ff0000",
				sessionId: "s-1",
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(1);
		expect(result.lines[0]).toStrictEqual(
			{
				type: "agent-color",
				agentColor: "#ff0000",
				lineIndex: 0,
			},
		);
	});

	it("includes permission-mode lines", () =>
	{
		const records = [
			{
				type: "permission-mode",
				permissionMode: "auto-accept",
				sessionId: "s-1",
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(1);
		expect(result.lines[0]).toStrictEqual(
			{
				type: "permission-mode",
				permissionMode: "auto-accept",
				lineIndex: 0,
			},
		);
	});

	it("skips pr-link records, which the index surfaces instead of the transcript", () =>
	{
		const records = [
			{
				type: "pr-link",
				prUrl: "https://github.com/org/repo/pull/42",
				prNumber: 42,
				prRepository: "org/repo",
				sessionId: "s-1",
				timestamp: "1999-12-31T00:00:00Z",
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toStrictEqual([]);
	});

	it("includes attachment lines", () =>
	{
		const records = [
			{
				type: "attachment",
				uuid: "att-1",
				timestamp: "1999-12-31T00:00:00Z",
				attachment:
				{
					type: "plan_mode",
					planFilePath: "/tmp/plan.md",
				},
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(1);
		const line = result.lines[0]!;
		expect(line.type).toBe("attachment");
		if (line.type === "attachment")
		{
			expect(JSON.parse(line.attachmentJson)).toStrictEqual(
				{
					type: "plan_mode",
					planFilePath: "/tmp/plan.md",
				},
			);
			expect(line.uuid).toBe("att-1");
			expect(line.timestamp).toBe("1999-12-31T00:00:00Z");
		}
	});

	it("carries rendered attachment context onto attachment lines", () =>
	{
		const records = [
			{
				type: "attachment",
				uuid: "att-2",
				timestamp: "1999-12-31T00:00:00Z",
				sessionId: "s-1",
				attachment:
				{
					type: "silent_turn_reminder",
				},
				rendered: [
					{
						content: "<system-reminder>quiet</system-reminder>",
					},
					{
						content: [
							{
								type: "text",
								text: "<system-reminder>first</system-reminder>",
							},
							{
								type: "text",
								text: "<system-reminder>second</system-reminder>",
							},
						],
					},
				],
				renderedInHumanTurn: [
					{
						content: "quiet",
					},
				],
				renderedRole: "user",
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toStrictEqual([
			{
				type: "attachment",
				attachmentJson: JSON.stringify(
					{
						type: "silent_turn_reminder",
					},
				),
				rendered: [
					"<system-reminder>quiet</system-reminder>",
					"<system-reminder>first</system-reminder>\n<system-reminder>second</system-reminder>",
				],
				renderedInHumanTurn: ["quiet"],
				renderedRole: "user",
				uuid: "att-2",
				timestamp: "1999-12-31T00:00:00Z",
				sessionId: "s-1",
				lineIndex: 0,
			},
		]);
	});

	describe("sameAs-surfaced deferred tool definitions", () =>
	{
		const firstUuid = "398d17b2-379f-4a8c-9d42-6180faf07536";
		const first =
		{
			type: "attachment",
			uuid: firstUuid,
			attachment:
			{
				type: "deferred_tools_delta",
				surfacedDefinitions: [
					{
						name: "mcp__docs__guide",
						listing: "aaa",
						definition:
						{
							name: "mcp__docs__guide",
							description: "Docs guides.\nMore detail.",
						},
					},
					{
						name: "mcp__docs__batch",
						listing: "bbb",
						definition:
						{
							name: "mcp__docs__batch",
						},
					},
				],
			},
		};
		const second =
		{
			type: "attachment",
			uuid: "att-2",
			attachment:
			{
				type: "deferred_tools_delta",
				surfacedDefinitions: [
					{
						name: "mcp__docs__guide",
						listing: "aaa",
						sameAs: firstUuid,
					},
					{
						name: "mcp__docs__batch",
						listing: "bbb",
						sameAs: firstUuid,
					},
				],
			},
		};
		const third =
		{
			type: "attachment",
			uuid: "att-3",
			attachment:
			{
				type: "deferred_tools_delta",
				surfacedDefinitions: [
					{
						name: "mcp__docs__guide",
						listing: "aaa",
						sameAs: "att-2",
					},
				],
			},
		};

		it("resolves sameAs references, including chained ones, to the earlier definition's description", () =>
		{
			expect(processTranscript([first, second, third]).lines).toStrictEqual([
				{
					type: "attachment",
					attachmentJson: JSON.stringify(first.attachment),
					uuid: firstUuid,
					lineIndex: 0,
				},
				{
					type: "attachment",
					attachmentJson: JSON.stringify(second.attachment),
					sameAsDescriptions:
					{
						mcp__docs__guide: "Docs guides.\nMore detail.",
					},
					uuid: "att-2",
					lineIndex: 1,
				},
				{
					type: "attachment",
					attachmentJson: JSON.stringify(third.attachment),
					sameAsDescriptions:
					{
						mcp__docs__guide: "Docs guides.\nMore detail.",
					},
					uuid: "att-3",
					lineIndex: 2,
				},
			]);
		});

		it("leaves sameAs references to unseen records unresolved", () =>
		{
			expect(processTranscript([second]).lines).toStrictEqual([
				{
					type: "attachment",
					attachmentJson: JSON.stringify(second.attachment),
					uuid: "att-2",
					lineIndex: 0,
				},
			]);
		});
	});

	describe("priority-aware queue replay", () =>
	{
		const queueOp = (operation: string, timestamp: string, content?: string) => (
		{
			type: "queue-operation",
			operation,
			timestamp,
			sessionId: "s-1",
			...(content === undefined
				? {}
				:
					{
						content,
					}),
		});
		const notificationA = "<task-notification>A</task-notification>";
		const notificationB = "<task-notification>B</task-notification>";

		it("dequeues a waiting prompt before an earlier task notification", () =>
		{
			const records = [
				queueOp("enqueue", "1999-12-31T00:00:01Z", notificationA),
				queueOp("enqueue", "1999-12-31T00:00:02Z", "hi"),
				queueOp("dequeue", "1999-12-31T00:00:03Z"),
			];
			expect(processTranscript(records).lines).toStrictEqual([
				{
					type: "queued-task-notification",
					content: notificationA,
					timestamp: "1999-12-31T00:00:01Z",
					lineIndex: 0,
				},
			]);
		});

		it("dequeues task notifications of equal priority in order", () =>
		{
			const records = [
				queueOp("enqueue", "1999-12-31T00:00:01Z", notificationA),
				queueOp("enqueue", "1999-12-31T00:00:02Z", notificationB),
				queueOp("dequeue", "1999-12-31T00:00:03Z"),
			];
			expect(processTranscript(records).lines).toStrictEqual([
				{
					type: "queued-task-notification",
					content: notificationB,
					timestamp: "1999-12-31T00:00:02Z",
					lineIndex: 1,
				},
			]);
			expect(processTranscript([...records, queueOp("dequeue", "1999-12-31T00:00:04Z")]).lines).toStrictEqual([]);
		});
	});

	describe("queued commands absorbed mid-turn", () =>
	{
		const absorbedRemove =
		{
			type: "queue-operation",
			operation: "remove",
			timestamp: "1999-12-31T00:00:01Z",
			sessionId: "s-1",
			content: "also check the tests",
			reason: "absorbed_mid_turn",
			commandUuid: "cmd-1",
		};
		const queuedAttachment =
		{
			type: "attachment",
			uuid: "att-q",
			timestamp: "1999-12-31T00:00:02Z",
			sessionId: "s-1",
			attachment:
			{
				type: "queued_command",
				prompt: "also check the tests",
				source_uuid: "cmd-1",
			},
		};
		const expectedLine = (lineIndex: number) => (
		{
			type: "attachment",
			attachmentJson: JSON.stringify(queuedAttachment.attachment),
			absorbedMidTurn: true,
			uuid: "att-q",
			timestamp: "1999-12-31T00:00:02Z",
			sessionId: "s-1",
			lineIndex,
		});

		it("marks the queued command an earlier absorbed removal points at", () =>
		{
			expect(processTranscript([absorbedRemove, queuedAttachment]).lines).toStrictEqual([expectedLine(1)]);
		});

		it("marks the queued command when the absorbed removal is written after it", () =>
		{
			expect(processTranscript([queuedAttachment, absorbedRemove]).lines).toStrictEqual([expectedLine(0)]);
		});

		it("leaves queued commands unmarked for other removals or other commands", () =>
		{
			const records = [
				{
					...absorbedRemove,
					reason: "cancelled",
				},
				{
					...absorbedRemove,
					commandUuid: "cmd-other",
				},
				queuedAttachment,
			];
			expect(processTranscript(records).lines).toStrictEqual([
				{
					type: "attachment",
					attachmentJson: JSON.stringify(queuedAttachment.attachment),
					uuid: "att-q",
					timestamp: "1999-12-31T00:00:02Z",
					sessionId: "s-1",
					lineIndex: 2,
				},
			]);
		});

		describe("paired by delivery id when the command uuid is absent", () =>
		{
			const {commandUuid: _removedCommandUuid, ...removeWithoutCommandUuid} = absorbedRemove;
			const deliveredRemove =
			{
				...removeWithoutCommandUuid,
				deliveryId: "dlv-1",
			};
			const deliveredAttachment =
			{
				...queuedAttachment,
				attachment:
				{
					type: "queued_command",
					prompt: "also check the tests",
					delivery_id: "dlv-1",
				},
			};
			const expectedDeliveredLine = (lineIndex: number) => (
			{
				...expectedLine(lineIndex),
				attachmentJson: JSON.stringify(deliveredAttachment.attachment),
			});

			it("marks the queued command an earlier absorbed removal delivered", () =>
			{
				expect(processTranscript([deliveredRemove, deliveredAttachment]).lines).toStrictEqual([
					expectedDeliveredLine(1),
				]);
			});

			it("marks the queued command when the absorbed removal is written after it", () =>
			{
				expect(processTranscript([deliveredAttachment, deliveredRemove]).lines).toStrictEqual([
					expectedDeliveredLine(0),
				]);
			});

			it("marks the queued command when only one side carries a command uuid", () =>
			{
				const remove =
				{
					...absorbedRemove,
					deliveryId: "dlv-1",
				};
				expect(processTranscript([remove, deliveredAttachment]).lines).toStrictEqual([
					expectedDeliveredLine(1),
				]);
			});

			it("leaves the queued command unmarked for a different delivery", () =>
			{
				expect(
					processTranscript([
						{
							...deliveredRemove,
							deliveryId: "dlv-other",
						},
						deliveredAttachment,
					]).lines,
				).toStrictEqual([
					{
						type: "attachment",
						attachmentJson: JSON.stringify(deliveredAttachment.attachment),
						uuid: "att-q",
						timestamp: "1999-12-31T00:00:02Z",
						sessionId: "s-1",
						lineIndex: 1,
					},
				]);
			});
		});
	});

	it("preserves parentUuid on message lines", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "text",
						text: "response",
					},
				],
				{
					uuid: "a-1",
					parentUuid: "u-0",
				},
			),
		];
		const result = processTranscript(records);
		const line = result.lines[0]!;
		if (line.type === "assistant")
		{
			expect(line.parentUuid).toBe("u-0");
		}
	});

	it("preserves userType on message lines", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "automated prompt",
					},
				],
				{
					uuid: "u-1",
					userType: "external",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "response",
					},
				],
				{
					uuid: "a-1",
				},
			),
		];
		const result = processTranscript(records);
		const userLine = result.lines[0]!;
		expect(userLine.type).toBe("user");
		if (userLine.type === "user")
		{
			expect(userLine.userType).toBe("external");
		}
		const assistantLine = result.lines[1]!;
		expect(assistantLine.type).toBe("assistant");
		if (assistantLine.type === "assistant")
		{
			expect(assistantLine.userType).toBeUndefined();
		}
	});

	it("omits userType when not present on record", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		const result = processTranscript(records);
		const line = result.lines[0]!;
		if (line.type === "user")
		{
			expect(line.userType).toBeUndefined();
		}
	});

	it("preserves isMeta on user message lines when true", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Stop hook feedback: ...",
					},
				],
				{
					uuid: "u-1",
					isMeta: true,
				},
			),
		];
		const result = processTranscript(records);
		const line = result.lines[0]!;
		expect(line.type).toBe("user");
		if (line.type === "user")
		{
			expect(line.isMeta).toBe(true);
		}
	});

	it("omits isMeta when not present on record", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		const result = processTranscript(records);
		const line = result.lines[0]!;
		if (line.type === "user")
		{
			expect(line.isMeta).toBeUndefined();
		}
	});

	it("preserves isCompactSummary on user message lines when true", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "This session is being continued from a previous conversation...",
					},
				],
				{
					uuid: "u-1",
					isCompactSummary: true,
				},
			),
		];
		const result = processTranscript(records);
		const line = result.lines[0]!;
		expect(line.type).toBe("user");
		if (line.type === "user")
		{
			expect(line.isCompactSummary).toBe(true);
		}
	});

	it("omits isCompactSummary when not present on record", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		const result = processTranscript(records);
		const line = result.lines[0]!;
		if (line.type === "user")
		{
			expect(line.isCompactSummary).toBeUndefined();
		}
	});

	it("preserves isVisibleInTranscriptOnly on user message lines when true", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Hidden message",
					},
				],
				{
					uuid: "u-1",
					isVisibleInTranscriptOnly: true,
				},
			),
		];
		const result = processTranscript(records);
		const line = result.lines[0]!;
		expect(line.type).toBe("user");
		if (line.type === "user")
		{
			expect(line.isVisibleInTranscriptOnly).toBe(true);
		}
	});

	it("omits isVisibleInTranscriptOnly when not present on record", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		const result = processTranscript(records);
		const line = result.lines[0]!;
		if (line.type === "user")
		{
			expect(line.isVisibleInTranscriptOnly).toBeUndefined();
		}
	});

	it("handles user records with string content", () =>
	{
		const records = [
			userRecord(
				"simple text",
				{
					uuid: "u-1",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(1);
		expect(result.title).toBe("simple text");
	});

	it("surfaces malformed records without dropping the records around them", () =>
	{
		const records = [
			{
				type: "unknown-type-42",
			},
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines.map((line) => line.type)).toStrictEqual(["unparsed", "user"]);
	});

	it("parses subagent records that contain agentId field", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "subagent prompt",
					},
				],
				{
					uuid: "u-1",
					agentId: "agent-abc123",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "subagent response",
					},
				],
				{
					uuid: "a-1",
					agentId: "agent-abc123",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(2);
		expect(result.title).toBe("subagent prompt");
	});

	it("parses tool_use blocks with unknown tool names", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					uuid: "a-1",
					timestamp: "1999-12-31T00:00:00Z",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: "output",
					},
				],
				{
					uuid: "u-1",
					timestamp: "1999-12-31T00:00:01Z",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(2);
		expect(result.toolResultMap.size).toBe(1);
	});

	it("deduplicates consecutive identical slash command messages", () =>
	{
		const commandContent =
			"<command-name>/chrome</command-name>\n<command-message>chrome</command-message>\n<command-args></command-args>";
		const caveatContent =
			"<local-command-caveat>Caveat: The messages below were generated by the user while running local commands.</local-command-caveat>";
		const stdoutContent = "<local-command-stdout>(no content)</local-command-stdout>";
		const records = [
			userRecord(caveatContent),
			userRecord(
				commandContent,
				{
					uuid: "cmd-1",
				},
			),
			userRecord(stdoutContent),
			userRecord(caveatContent),
			userRecord(
				commandContent,
				{
					uuid: "cmd-2",
				},
			),
			userRecord(stdoutContent),
		];
		const result = processTranscript(records);
		// Only one command group should appear: caveat + command + stdout
		const commandLines = result.lines.filter(
			(l) =>
				l.type === "user" &&
				"message" in l &&
				typeof l.message?.content === "string" &&
				l.message.content.includes("<command-name>"),
		);
		expect(commandLines).toHaveLength(1);
	});

	it("keeps non-consecutive identical slash commands", () =>
	{
		const commandContent =
			"<command-name>/chrome</command-name>\n<command-message>chrome</command-message>\n<command-args></command-args>";
		const records = [
			userRecord(
				commandContent,
				{
					uuid: "cmd-1",
				},
			),
			userRecord(
				[
					{
						type: "text",
						text: "regular user message",
					},
				],
				{
					uuid: "u-1",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "response",
					},
				],
				{
					uuid: "a-1",
				},
			),
			userRecord(
				commandContent,
				{
					uuid: "cmd-2",
				},
			),
		];
		const result = processTranscript(records);
		const commandLines = result.lines.filter(
			(l) =>
				l.type === "user" &&
				"message" in l &&
				typeof l.message?.content === "string" &&
				l.message.content.includes("<command-name>"),
		);
		expect(commandLines).toHaveLength(2);
	});

	it("keeps consecutive different slash commands", () =>
	{
		const chromeCommand =
			"<command-name>/chrome</command-name>\n<command-message>chrome</command-message>\n<command-args></command-args>";
		const compactCommand =
			"<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>";
		const records = [
			userRecord(
				chromeCommand,
				{
					uuid: "cmd-1",
				},
			),
			userRecord(
				compactCommand,
				{
					uuid: "cmd-2",
				},
			),
		];
		const result = processTranscript(records);
		const commandLines = result.lines.filter(
			(l) =>
				l.type === "user" &&
				"message" in l &&
				typeof l.message?.content === "string" &&
				l.message.content.includes("<command-name>"),
		);
		expect(commandLines).toHaveLength(2);
	});

	it("deduplicates command groups separated by a blank assistant message", () =>
	{
		const commandContent =
			"<command-name>/chrome</command-name>\n<command-message>chrome</command-message>\n<command-args></command-args>";
		const caveatContent =
			"<local-command-caveat>Caveat: The messages below were generated by the user while running local commands.</local-command-caveat>";
		const stdoutContent = "<local-command-stdout>(no content)</local-command-stdout>";
		const records = [
			userRecord(caveatContent),
			userRecord(
				commandContent,
				{
					uuid: "cmd-1",
				},
			),
			userRecord(stdoutContent),
			assistantRecord(
				[],
				{
					uuid: "a-blank",
				},
			),
			userRecord(caveatContent),
			userRecord(
				commandContent,
				{
					uuid: "cmd-2",
				},
			),
			userRecord(stdoutContent),
		];
		const result = processTranscript(records);
		const commandLines = result.lines.filter(
			(l) =>
				l.type === "user" &&
				"message" in l &&
				typeof l.message?.content === "string" &&
				l.message.content.includes("<command-name>"),
		);
		expect(commandLines).toHaveLength(1);
		// The blank assistant message should also be removed
		const assistantLines = result.lines.filter((l) => l.type === "assistant");
		expect(assistantLines).toHaveLength(0);
	});

	it("deduplicates command groups separated by an empty-string assistant message", () =>
	{
		const commandContent =
			"<command-name>/chrome</command-name>\n<command-message>chrome</command-message>\n<command-args></command-args>";
		const records = [
			userRecord(
				commandContent,
				{
					uuid: "cmd-1",
				},
			),
			assistantRecord(
				"",
				{
					uuid: "a-blank",
				},
			),
			userRecord(
				commandContent,
				{
					uuid: "cmd-2",
				},
			),
		];
		const result = processTranscript(records);
		const commandLines = result.lines.filter(
			(l) =>
				l.type === "user" &&
				"message" in l &&
				typeof l.message?.content === "string" &&
				l.message.content.includes("<command-name>"),
		);
		expect(commandLines).toHaveLength(1);
	});

	it("keeps commands separated by a non-blank assistant message", () =>
	{
		const commandContent =
			"<command-name>/chrome</command-name>\n<command-message>chrome</command-message>\n<command-args></command-args>";
		const records = [
			userRecord(
				commandContent,
				{
					uuid: "cmd-1",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "Connecting to Chrome...",
					},
				],
				{
					uuid: "a-1",
				},
			),
			userRecord(
				commandContent,
				{
					uuid: "cmd-2",
				},
			),
		];
		const result = processTranscript(records);
		const commandLines = result.lines.filter(
			(l) =>
				l.type === "user" &&
				"message" in l &&
				typeof l.message?.content === "string" &&
				l.message.content.includes("<command-name>"),
		);
		expect(commandLines).toHaveLength(2);
	});

	it("deduplicates command group including caveat and stdout lines", () =>
	{
		const commandContent =
			"<command-name>/chrome</command-name>\n<command-message>chrome</command-message>\n<command-args></command-args>";
		const caveatContent =
			"<local-command-caveat>Caveat: The messages below were generated by the user while running local commands.</local-command-caveat>";
		const stdoutContent = "<local-command-stdout>(no content)</local-command-stdout>";
		const records = [
			userRecord(caveatContent),
			userRecord(
				commandContent,
				{
					uuid: "cmd-1",
				},
			),
			userRecord(stdoutContent),
			userRecord(caveatContent),
			userRecord(
				commandContent,
				{
					uuid: "cmd-2",
				},
			),
			userRecord(stdoutContent),
			userRecord(
				[
					{
						type: "text",
						text: "is it connected?",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		const result = processTranscript(records);
		// Should have: caveat + command + stdout + "is it connected?" = 4 lines
		// The duplicate caveat + command + stdout group (3 lines) should be removed
		const userLines = result.lines.filter((l) => l.type === "user");
		expect(userLines).toHaveLength(4);
	});
});

// ---------------------------------------------------------------------------
// processNewRecords
// ---------------------------------------------------------------------------

describe("processNewRecords", () =>
{
	it("returns empty results for empty input", () =>
	{
		const result = processNewRecords([], 0);
		expect(result.newSessionLines).toStrictEqual([]);
		expect(result.newToolResults.size).toBe(0);
	});

	it("applies startIndex offset to lineIndex", () =>
	{
		const records = [
			userRecord(
				[
					{
						type: "text",
						text: "Hello",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		const result = processNewRecords(records, 5);
		expect(result.newSessionLines[0]!.lineIndex).toBe(5);
	});

	it("pairs tool_use with tool_result in incremental batch", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					uuid: "a-1",
					timestamp: "1999-12-31T00:00:00.000Z",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: "output",
					},
				],
				{
					uuid: "u-1",
					timestamp: "1999-12-31T00:00:03.000Z",
				},
			),
		];
		const result = processNewRecords(records, 10);
		expect(result.newToolResults.size).toBe(1);
		expect(result.newToolResults.get("tool-1")!.duration).toBe(3000);
	});

	it("filters non-rendering record types", () =>
	{
		const records = [
			{
				type: "system",
				uuid: "sys-1",
			},
			{
				type: "progress",
				uuid: "prog-1",
			},
		];
		const result = processNewRecords(records, 0);
		expect(result.newSessionLines).toStrictEqual([]);
	});
});

// ---------------------------------------------------------------------------
// Shared helpers (moved from session-utils.ts)
// ---------------------------------------------------------------------------

describe("extractToolResultContent", () =>
{
	it("returns string content directly", () =>
	{
		expect(extractToolResultContent("hello")).toBe("hello");
	});

	it("concatenates text blocks from array content", () =>
	{
		const content = [
			{
				type: "text",
				text: "a",
			},
			{
				type: "text",
				text: "b",
			},
		];
		expect(extractToolResultContent(content)).toBe("a\nb");
	});

	it("returns undefined for non-text array", () =>
	{
		expect(
			extractToolResultContent([
				{
					type: "image",
				},
			]),
		).toBeUndefined();
	});

	it("returns undefined for undefined", () =>
	{
		expect(extractToolResultContent(undefined)).toBeUndefined();
	});
});

describe("extractToolResultImages", () =>
{
	const image = (mediaType: string, data: string, sourceType = "base64") => (
	{
		type: "image",
		source:
		{
			type: sourceType,
			media_type: mediaType,
			data,
		},
	});

	it("keeps a Read result's base64 image", () =>
	{
		expect(extractToolResultImages([image("image/png", "AAA")])).toStrictEqual([
			{
				mimeType: "image/png",
				data: "AAA",
			},
		]);
	});

	it("keeps images in order alongside text", () =>
	{
		const content = [
			{
				type: "text",
				text: "Successfully captured screenshot",
			},
			image("image/jpeg", "J1"),
			{
				type: "text",
				text: "between",
			},
			image("image/webp", "W2"),
		];
		expect(extractToolResultImages(content)).toStrictEqual([
			{
				mimeType: "image/jpeg",
				data: "J1",
			},
			{
				mimeType: "image/webp",
				data: "W2",
			},
		]);
	});

	it("keeps gif and drops svg and non-base64 sources", () =>
	{
		const content = [
			image("image/svg+xml", "SVG"),
			image("image/png", "https://example.com/a.png", "url"),
			image("image/gif", "G"),
			{
				type: "image",
			},
		];
		expect(extractToolResultImages(content)).toStrictEqual([
			{
				mimeType: "image/gif",
				data: "G",
			},
		]);
	});

	it("returns no images for string or missing content", () =>
	{
		expect(extractToolResultImages("hello")).toStrictEqual([]);
		expect(extractToolResultImages(undefined)).toStrictEqual([]);
	});
});

describe("tool-result images", () =>
{
	const records = [
		assistantRecord(
			[
				{
					type: "tool_use",
					id: "tool-1",
					name: "Read",
					input:
					{
						file_path: "/tmp/input-debug.png",
					},
				},
			],
			{
				uuid: "a-1",
			},
		),
		userRecord(
			[
				{
					type: "tool_result",
					tool_use_id: "tool-1",
					content: [
						{
							type: "image",
							source:
							{
								type: "base64",
								media_type: "image/png",
								data: "AAA",
							},
						},
					],
				},
			],
			{
				uuid: "u-1",
			},
		),
	];

	it("pairs a Read image result's images onto the tool result", () =>
	{
		expect(processTranscript(records).toolResultMap.get("tool-1")).toStrictEqual(
			{
				result: "",
				isError: false,
				resultUuid: "u-1",
				images: [
					{
						mimeType: "image/png",
						data: "AAA",
					},
				],
			},
		);
	});

	it("copies the images onto the client tool call as outputImages", () =>
	{
		const {toolResultMap} = processTranscript(records);
		const call = buildClientToolCall(
			{
				type: "tool_use",
				id: "tool-1",
				name: "Read",
				input:
				{
					file_path: "/tmp/input-debug.png",
				},
			},
			"a-1",
			toolResultMap,
		);
		expect(call.outputImages).toStrictEqual([
			{
				mimeType: "image/png",
				data: "AAA",
			},
		]);
	});

	it("leaves text-only results without images", () =>
	{
		const textRecords = [
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					uuid: "a-1",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: "ok",
					},
				],
				{
					uuid: "u-1",
				},
			),
		];
		expect(processTranscript(textRecords).toolResultMap.get("tool-1")).toStrictEqual(
			{
				result: "ok",
				isError: false,
				resultUuid: "u-1",
			},
		);
	});
});

describe("stripResultTags", () =>
{
	it("strips system-reminder tags", () =>
	{
		expect(stripResultTags("output<system-reminder>hidden</system-reminder>")).toBe("output");
	});

	it("strips tool_use_error tags", () =>
	{
		expect(stripResultTags("<tool_use_error>error</tool_use_error>")).toBe("error");
	});

	it("strips persisted-output tags", () =>
	{
		expect(stripResultTags("<persisted-output>data</persisted-output>")).toBe("data");
	});

	it("returns unchanged text when no tags present", () =>
	{
		expect(stripResultTags("no tags here")).toBe("no tags here");
	});
});

describe("truncateResult", () =>
{
	it("returns short text unchanged", () =>
	{
		expect(truncateResult("short", 10)).toBe("short");
	});

	it("truncates long text with line count", () =>
	{
		const text = Array.from(
			{
				length: 20,
			},
			(_, i) => `line ${i}`,
		).join("\n");
		const result = truncateResult(text, 5);
		const lines = result.split("\n");
		expect(lines).toHaveLength(6);
		expect(lines[5]).toMatch(/15 more lines/);
	});
});

describe("stripCommandTags", () =>
{
	it("strips command tags from text", () =>
	{
		expect(stripCommandTags("<command-message>hello</command-message>")).toBe("hello");
	});

	it("returns plain text unchanged", () =>
	{
		expect(stripCommandTags("plain text")).toBe("plain text");
	});

	it("unwraps every pasted_content block to its text, as upstream shows a paste", () =>
	{
		expect(
			stripCommandTags(
				'in .pre-commit-config.yaml, there\'s \n\n<pasted_content id="5216">\n  7┊      - id: check-json\n</pasted_content id="5216">\n\n, aren\'t jsonc files excluded? Also\n\n<pasted_content id="df57">\nsecond paste\n</pasted_content id="df57">\n',
			),
		).toBe(
			"in .pre-commit-config.yaml, there's \n\n  7┊      - id: check-json\n\n, aren't jsonc files excluded? Also\n\nsecond paste",
		);
	});

	it("keeps a pasted_content tag that is quoted mid-line rather than wrapping a paste", () =>
	{
		const text = 'bubbles show literal `<pasted_content id="5216">` … `</pasted_content id="5216">` tag lines';
		expect(stripCommandTags(text)).toBe(text);
	});
});

describe("stripHarnessTags", () =>
{
	it("drops a teammate-message element with its body and the blank line after it, as upstream does", () =>
	{
		expect(
			stripHarnessTags(
				'Another Claude session sent a message:\n<teammate-message teammate_id="fix-ordered-map-indexed" color="cyan">\n{"type":"idle_notification","from":"fix-ordered-map-indexed"}\n</teammate-message>\n\nThis came from another Claude session — not from your user.',
			),
		).toBe("Another Claude session sent a message:\nThis came from another Claude session — not from your user.");
	});

	it("drops system-reminder and cross-session-message elements, but not a tag that only shares a prefix", () =>
	{
		expect(
			{
				reminder: stripHarnessTags("Fix it.\n<system-reminder>\nThe date changed.\n</system-reminder>\n"),
				crossSession: stripHarnessTags(
					'<cross-session-message from="worker">\nhi\n</cross-session-message>\n\nReply when done.',
				),
				prefix: stripHarnessTags("<cellar>wine</cellar>"),
			},
		).toStrictEqual(
			{
				reminder: "Fix it.\n",
				crossSession: "Reply when done.",
				prefix: "<cellar>wine</cellar>",
			},
		);
	});
});

describe("extractSessionTitle", () =>
{
	it("returns short text directly", () =>
	{
		expect(extractSessionTitle("Fix the bug")).toBe("Fix the bug");
	});

	it("truncates long text with ellipsis", () =>
	{
		const longText = "A".repeat(100);
		const result = extractSessionTitle(longText);
		expect(result.length).toBeLessThan(100);
		expect(result.endsWith("...")).toBe(true);
	});

	it("returns fallback for empty text", () =>
	{
		expect(extractSessionTitle("", "fallback")).toBe("fallback");
	});

	it("returns Untitled Session for empty text with no fallback", () =>
	{
		expect(extractSessionTitle("")).toBe("Untitled Session");
	});
});

// ---------------------------------------------------------------------------
// Message metadata fields (promptSource, API errors, usage, attribution)
// ---------------------------------------------------------------------------

describe("message metadata fields", () =>
{
	it("carries non-human turnOrigin, scheduledTaskId and wakeupSource on user lines", () =>
	{
		const records = [
			userRecord(
				"from a peer",
				{
					turnOrigin: "peer",
				},
			),
			userRecord(
				"/loop check",
				{
					turnOrigin: "scheduled",
					scheduledTaskId: "e283ee16",
					wakeupSource: "loop_wakeup",
				},
			),
			userRecord(
				"typed by a human",
				{
					turnOrigin: "human",
				},
			),
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "user",
				lineIndex: 0,
				turnOrigin: "peer",
				message:
				{
					role: "user",
					content: "from a peer",
				},
			},
			{
				type: "user",
				lineIndex: 1,
				turnOrigin: "scheduled",
				scheduledTaskId: "e283ee16",
				wakeupSource: "loop_wakeup",
				message:
				{
					role: "user",
					content: "/loop check",
				},
			},
			{
				type: "user",
				lineIndex: 2,
				message:
				{
					role: "user",
					content: "typed by a human",
				},
			},
		]);
	});

	it("carries promptSource, queuePriority and textNotTyped on user lines except typed prompt sources", () =>
	{
		const records = [
			userRecord(
				"Background agents were stopped by the user.",
				{
					promptSource: "system",
					queuePriority: "later",
				},
			),
			userRecord(
				"pasted prompt",
				{
					promptSource: "queued",
					textNotTyped: true,
				},
			),
			userRecord(
				"typed prompt",
				{
					promptSource: "typed",
				},
			),
			userRecord("plain prompt"),
			userRecord(
				"The plannotator plugin sent a message:\nAlice's reply\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns.",
				{
					promptRewritten: true,
					pluginPrompt:
					{
						name: "plannotator",
						text: "Alice's reply",
					},
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines).toStrictEqual([
			{
				type: "user",
				lineIndex: 0,
				promptSource: "system",
				queuePriority: "later",
				message:
				{
					role: "user",
					content: "Background agents were stopped by the user.",
				},
			},
			{
				type: "user",
				lineIndex: 1,
				promptSource: "queued",
				textNotTyped: true,
				message:
				{
					role: "user",
					content: "pasted prompt",
				},
			},
			{
				type: "user",
				lineIndex: 2,
				message:
				{
					role: "user",
					content: "typed prompt",
				},
			},
			{
				type: "user",
				lineIndex: 3,
				message:
				{
					role: "user",
					content: "plain prompt",
				},
			},
			{
				type: "user",
				lineIndex: 4,
				pluginName: "plannotator",
				message:
				{
					role: "user",
					content: "Alice's reply",
				},
			},
		]);
	});

	it("carries API error fields on assistant lines", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "text",
						text: "overloaded",
					},
				],
				{
					isApiErrorMessage: true,
					apiErrorStatus: 529,
					errorDetails: '{"error":{"message":"Overloaded"}}',
				},
			),
			assistantRecord([
				{
					type: "text",
					text: "fine",
				},
			]),
		];
		const result = processTranscript(records);
		expect(result.lines[0]).toMatchObject(
			{
				type: "assistant",
				isApiErrorMessage: true,
				apiErrorStatus: 529,
				errorDetails: '{"error":{"message":"Overloaded"}}',
			},
		);
		expect(result.lines[1]!).not.toHaveProperty("isApiErrorMessage");
	});

	it("carries the request id, message id, string error code and API error type on API error lines only", () =>
	{
		const records = [
			{
				...assistantRecord([
					{
						type: "text",
						text: "API Error: 529 Overloaded.",
					},
				]),
				message:
				{
					id: "69f6c760-e79e-4483-bdfe-5fb492ef4838",
					role: "assistant",
					content: [
						{
							type: "text",
							text: "API Error: 529 Overloaded.",
						},
					],
				},
				isApiErrorMessage: true,
				apiErrorStatus: 529,
				requestId: "req_011CfHarGaksRjzuQwv2aEni",
				error: "server_error",
				apiErrorType: "overloaded_error",
			},
			{
				...assistantRecord(
					[
						{
							type: "text",
							text: "fine",
						},
					],
					{
						requestId: "req_ok",
					},
				),
				message:
				{
					id: "msg_ok",
					role: "assistant",
					content: [
						{
							type: "text",
							text: "fine",
						},
					],
				},
			},
		];
		expect(
			processTranscript(records).lines.map((line) =>
				line.type === "assistant"
					?
						{
							requestId: line.requestId,
							messageId: line.messageId,
							apiErrorCode: line.apiErrorCode,
							apiErrorType: line.apiErrorType,
						}
					: null,
			),
		).toStrictEqual([
			{
				requestId: "req_011CfHarGaksRjzuQwv2aEni",
				messageId: "69f6c760-e79e-4483-bdfe-5fb492ef4838",
				apiErrorCode: "server_error",
				apiErrorType: "overloaded_error",
			},
			{
				requestId: undefined,
				messageId: undefined,
				apiErrorCode: undefined,
				apiErrorType: undefined,
			},
		]);
	});

	it("carries the usage-limit window from apiErrorParams, falling back to quotaLimits, and a per-model limit's model", () =>
	{
		const info =
		{
			status: "rejected",
			resetsAt: 1792396800,
			rateLimitType: "seven_day",
			overageStatus: "rejected",
			overageDisabledReason: "org_level_disabled",
			isUsingOverage: false,
		};
		const records = [
			assistantRecord(
				[
					{
						type: "text",
						text: "You've hit your weekly limit",
					},
				],
				{
					isApiErrorMessage: true,
					apiErrorStatus: 429,
					apiError: "usage_limit_reached",
					apiErrorParams:
					{
						rate_limit_info: info,
					},
					quotaLimits:
					{
						...info,
						unifiedRateLimitFallbackAvailable: false,
						upgradePaths: ["overage"],
					},
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "You've hit your 5-hour limit",
					},
				],
				{
					isApiErrorMessage: true,
					apiError: "usage_limit_reached",
					quotaLimits:
					{
						...info,
						rateLimitType: "five_hour",
						unifiedRateLimitFallbackAvailable: false,
						upgradePaths: [],
					},
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "You've hit your Fable limit · resets Dec 22 at 8am (UTC)",
					},
				],
				{
					isApiErrorMessage: true,
					apiErrorStatus: 429,
					apiError: "usage_limit_reached",
					apiErrorParams:
					{
						rate_limit_info: info,
						limit_kind: "model",
						limit_model: "Fable",
						plan_limit_line: "You've hit your Fable limit · resets Dec 22 at 8am (UTC)",
					},
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "overloaded",
					},
				],
				{
					isApiErrorMessage: true,
					apiErrorStatus: 529,
				},
			),
		];
		const expected =
		{
			resetsAt: 1792396800,
			rateLimitType: "seven_day",
			overageStatus: "rejected",
			overageDisabledReason: "org_level_disabled",
			isUsingOverage: false,
		};
		expect(
			processTranscript(records).lines.map((line) => [
				"usageLimit" in line ? line.usageLimit : null,
				"limitModel" in line ? line.limitModel : null,
			]),
		).toStrictEqual([
			[expected, null],
			[
				{
					...expected,
					rateLimitType: "five_hour",
				},
				null,
			],
			[expected, "Fable"],
			[null, null],
		]);
	});

	it("carries stopReason only when max_tokens", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "text",
						text: "cut",
					},
				],
				{
					message:
					{
						role: "assistant",
						content: [
							{
								type: "text",
								text: "cut",
							},
						],
						stop_reason: "max_tokens",
					},
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "done",
					},
				],
				{
					message:
					{
						role: "assistant",
						content: [
							{
								type: "text",
								text: "done",
							},
						],
						stop_reason: "end_turn",
					},
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines[0]).toMatchObject(
			{
				stopReason: "max_tokens",
			},
		);
		expect(result.lines[1]!).not.toHaveProperty("stopReason");
	});

	it("keeps stop_reason refusal on a safeguards-flagged assistant line", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "thinking",
						thinking: "",
						signature: "CAQS",
					},
				],
				{
					requestId: "req_011CgGLji7Z5kBsT1veSwPzU",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "thinking",
								thinking: "",
								signature: "CAQS",
							},
						],
						stop_reason: "refusal",
					},
				},
			),
		];
		const line = processTranscript(records).lines[0];
		expect(line !== undefined && "stopReason" in line ? line.stopReason : null).toBe("refusal");
	});

	it("carries stop_reason prompt_injection_risk but drops the legacy prompt_injection alias", () =>
	{
		const stopped = (stopReason: string) =>
			assistantRecord(
				[
					{
						type: "text",
						text: "Reading the page",
					},
				],
				{
					message:
					{
						role: "assistant",
						content: [
							{
								type: "text",
								text: "Reading the page",
							},
						],
						stop_reason: stopReason,
					},
				},
			);
		const lines = processTranscript([stopped("prompt_injection_risk"), stopped("prompt_injection")]).lines;

		expect(lines.map((line) => ("stopReason" in line ? line.stopReason : undefined))).toStrictEqual([
			"prompt_injection_risk",
			undefined,
		]);
	});

	it("carries usage and attribution fields on assistant lines", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "text",
						text: "hi",
					},
				],
				{
					message:
					{
						role: "assistant",
						content: [
							{
								type: "text",
								text: "hi",
							},
						],
						usage:
						{
							input_tokens: 1000,
							output_tokens: 50,
						},
					},
					attributionSkill: "git:git-workflow",
					attributionPlugin: "git",
					attributionMcpServer: "imcp",
					attributionMcpTool: "weather_current",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines[0]).toMatchObject(
			{
				usage:
				{
					input_tokens: 1000,
					output_tokens: 50,
				},
				attributionSkill: "git:git-workflow",
				attributionPlugin: "git",
				attributionMcpServer: "imcp",
				attributionMcpTool: "weather_current",
			},
		);
	});

	it("carries per-turn effort, advisor model, input transformations, and safeguard results on assistant lines", () =>
	{
		const message =
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text: "Done.",
				},
			],
			input_transformations: [
				{
					type: "thinking_dropped",
					path: "messages.2.content.0",
					reason: "model_binding_mismatch",
				},
			],
			safeguard_results: [
				{
					type: "dangerous_tool_use",
					status:
					{
						type: "available",
						tool_uses:
						{
							toolu_1:
							{
								type: "evaluated",
								outcome: "flagged",
							},
						},
					},
				},
			],
		};
		const records = [
			assistantRecord(
				[],
				{
					message,
					perTurnEffort: "high",
					advisorModel: "claude-opus-5-5",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "plain",
					},
				],
				{
					perTurnEffort: null,
				},
			),
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "assistant",
				lineIndex: 0,
				perTurnEffort: "high",
				advisorModel: "claude-opus-5-5",
				message,
			},
			{
				type: "assistant",
				lineIndex: 1,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "plain",
						},
					],
				},
			},
		]);
	});

	it("records a requested model only when a different model answered", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "text",
						text: "fallback",
					},
				],
				{
					message:
					{
						role: "assistant",
						model: "claude-sonnet-5-5",
						content: [
							{
								type: "text",
								text: "fallback",
							},
						],
					},
					requestedModel: "claude-opus-5-5",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "same",
					},
				],
				{
					message:
					{
						role: "assistant",
						model: "claude-opus-5",
						content: [
							{
								type: "text",
								text: "same",
							},
						],
					},
					requestedModel: "claude-opus-5[1m]",
				},
			),
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "assistant",
				lineIndex: 0,
				modelMismatch:
				{
					requested: "claude-opus-5-5",
					actual: "claude-sonnet-5-5",
				},
				message:
				{
					role: "assistant",
					model: "claude-sonnet-5-5",
					content: [
						{
							type: "text",
							text: "fallback",
						},
					],
				},
			},
			{
				type: "assistant",
				lineIndex: 1,
				message:
				{
					role: "assistant",
					model: "claude-opus-5",
					content: [
						{
							type: "text",
							text: "same",
						},
					],
				},
			},
		]);
	});

	it("carries the thinking duration on assistant lines", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "thinking",
						thinking: "hmm",
						signature: "sig",
					},
				],
				{
					thinkingDurationMs: 2600,
				},
			),
			assistantRecord([
				{
					type: "text",
					text: "plain",
				},
			]),
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "assistant",
				lineIndex: 0,
				thinkingDurationMs: 2600,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "thinking",
							thinking: "hmm",
							signature: "sig",
						},
					],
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
							type: "text",
							text: "plain",
						},
					],
				},
			},
		]);
	});

	it("carries the classifier's live cwd, git branch, and platform on user lines", () =>
	{
		const records = [
			userRecord(
				"hello",
				{
					serverClassifierContext:
					{
						request: "r1",
						context:
						{
							git_state:
							{
								cwd: "/repo",
								root: "/repo",
								branch: "feature",
								default_branch: "main",
							},
							live_cwd: "/repo/sub",
							platform: "macos",
						},
					},
				},
			),
			userRecord(
				"pending",
				{
					serverClassifierContext:
					{
						request: "r2",
						context:
						{
							git_state:
							{
								cwd: "/tmp",
								root: null,
								branch: null,
								error: "pending",
							},
							live_cwd: "/tmp",
						},
					},
				},
			),
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "user",
				lineIndex: 0,
				classifierContext:
				{
					liveCwd: "/repo/sub",
					branch: "feature",
					platform: "macos",
				},
				message:
				{
					role: "user",
					content: "hello",
				},
			},
			{
				type: "user",
				lineIndex: 1,
				classifierContext:
				{
					liveCwd: "/tmp",
				},
				message:
				{
					role: "user",
					content: "pending",
				},
			},
		]);
	});

	it("dedupes consecutive identical attribution onto the first line only", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "text",
						text: "a",
					},
				],
				{
					attributionSkill: "build:fix",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "b",
					},
				],
				{
					attributionSkill: "build:fix",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "c",
					},
				],
				{
					attributionSkill: "other:skill",
				},
			),
			assistantRecord([
				{
					type: "text",
					text: "d",
				},
			]),
			assistantRecord(
				[
					{
						type: "text",
						text: "e",
					},
				],
				{
					attributionSkill: "build:fix",
				},
			),
		];
		const result = processTranscript(records);
		expect(result.lines[0]).toMatchObject(
			{
				attributionSkill: "build:fix",
			},
		);
		expect(result.lines[1]!).not.toHaveProperty("attributionSkill");
		expect(result.lines[2]).toMatchObject(
			{
				attributionSkill: "other:skill",
			},
		);
		expect(result.lines[3]!).not.toHaveProperty("attributionSkill");
		expect(result.lines[4]).toMatchObject(
			{
				attributionSkill: "build:fix",
			},
		);
	});

	it("carries an api request's requestRef onto the first line of its run only", () =>
	{
		const records = [
			assistantRecord(
				[
					{
						type: "thinking",
						thinking: "t",
						signature: "s",
					},
				],
				{
					requestRef: "r1",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "a",
					},
				],
				{
					requestRef: "r1",
				},
			),
			{
				type: "user",
				message:
				{
					role: "user",
					content: "next",
				},
			},
			assistantRecord(
				[
					{
						type: "text",
						text: "b",
					},
				],
				{
					requestRef: "r2",
				},
			),
			assistantRecord([
				{
					type: "text",
					text: "c",
				},
			]),
		];
		const refs = processTranscript(records).lines.map((line) =>
			"requestRef" in line ? line.requestRef : undefined,
		);
		expect(refs).toStrictEqual(["r1", undefined, undefined, "r2", undefined]);
	});

	// Shapes from session 76b11aac (CLI 2.1.312): with thinkingDisplay "updates" a request's first record is an
	// empty thinking block that never renders, so a Request disclosure on it never appeared.
	it("passes a requestRef past a leading empty thinking record to the request's first visible record", () =>
	{
		const emptyThinking = (requestRef: string, extra: Record<string, unknown> = {}) =>
			assistantRecord(
				[
					{
						type: "thinking",
						thinking: "",
						signature: "EqwBCkYIDRgCKkB",
					},
				],
				{
					requestRef,
					thinkingDisplay: "updates",
					thinkingDurationMs: 1204,
					...extra,
				},
			);
		const records = [
			emptyThinking("432f6d37"),
			assistantRecord(
				[
					{
						type: "text",
						text: "Done.",
					},
				],
				{
					requestRef: "432f6d37",
				},
			),
			{
				type: "user",
				message:
				{
					role: "user",
					content: "next",
				},
			},
			emptyThinking("8be78525"),
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "toolu_1",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					requestRef: "8be78525",
				},
			),
			{
				type: "user",
				message:
				{
					role: "user",
					content: "again",
				},
			},
			emptyThinking(
				"dba7639d",
				{
					thinkingDisplay: "omitted",
				},
			),
			assistantRecord(
				[
					{
						type: "text",
						text: "Hidden reasoning.",
					},
				],
				{
					requestRef: "dba7639d",
				},
			),
		];
		const refs = processTranscript(records).lines.map((line) =>
			"requestRef" in line ? line.requestRef : undefined,
		);
		expect(refs).toStrictEqual([
			undefined,
			"432f6d37",
			undefined,
			undefined,
			"8be78525",
			undefined,
			"dba7639d",
			undefined,
		]);
	});
});

// ---------------------------------------------------------------------------
// System record lines
// ---------------------------------------------------------------------------

describe("system record lines", () =>
{
	it("emits a system line for compact_boundary with typed compactMetadata", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "compact_boundary",
				content: "Conversation compacted",
				compactMetadata:
				{
					trigger: "auto",
					preTokens: 261187,
					postTokens: 10827,
					durationMs: 48788,
					preCompactDiscoveredTools: ["ExitPlanMode"],
				},
				uuid: "s-1",
				timestamp: "1999-12-31T00:00:00Z",
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(1);
		expect(result.lines[0]).toMatchObject(
			{
				type: "system",
				subtype: "compact_boundary",
				content: "Conversation compacted",
				compactMetadata:
				{
					trigger: "auto",
					preTokens: 261187,
					postTokens: 10827,
				},
				uuid: "s-1",
				lineIndex: 0,
			},
		);
	});

	it("skips unrendered system subtypes and local_command echoes without commandRun", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "informational",
				content: "x",
			},
			{
				type: "system",
				subtype: "local_command",
				content: "y",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "hook-notice",
				notices: [
					{
						message: "x",
						level: "notice",
						lineIndex: 0,
					},
				],
				lineIndex: 0,
			},
		]);
	});

	describe("informational records as hook-notice lines", () =>
	{
		const IDLE =
			'Compacted while idle, before the prompt cache expired · turn off with "idleCompaction": false in settings.json';
		const info = (content: unknown, extra: Record<string, unknown> = {}) => (
		{
			type: "system",
			subtype: "informational",
			content,
			isMeta: true,
			...extra,
		});

		it("turns a notice record into one hook-notice line", () =>
		{
			const records = [
				info(
					IDLE,
					{
						level: "notice",
						uuid: "n-1",
						timestamp: "2026-11-05T10:00:00.000Z",
					},
				),
			];
			expect(processTranscript(records).lines).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message: IDLE,
							level: "notice",
							uuid: "n-1",
							lineIndex: 0,
						},
					],
					uuid: "n-1",
					timestamp: "2026-11-05T10:00:00.000Z",
					lineIndex: 0,
				},
			]);
		});

		it("turns a background-launch record into a line naming the agent it started", () =>
		{
			const records = [
				info(
					"Started in the background: summarize the parser tests and list the ga…",
					{
						isMeta: false,
						level: "info",
						launchedAgentId: "asummarize-the-p-1a2b3c4d5e6f7a8b",
						uuid: "bg-1",
						timestamp: "2026-11-09T03:04:08.237Z",
					},
				),
			];
			expect(processTranscript(records).lines).toStrictEqual([
				{
					type: "background-launch",
					description: "summarize the parser tests and list the ga…",
					agentId: "agent-asummarize-the-p-1a2b3c4d5e6f7a8b",
					uuid: "bg-1",
					timestamp: "2026-11-09T03:04:08.237Z",
					lineIndex: 0,
				},
			]);
		});

		it("keeps warning, defaults a missing or unknown level to notice, and skips info", () =>
		{
			const lines = (record: unknown) => processTranscript([record]).lines;
			expect([
				lines(
					info(
						"Remote Control disconnected",
						{
							level: "warning",
						},
					),
				),
				lines(info("old cli")),
				lines(
					info(
						"odd",
						{
							level: "error",
						},
					),
				),
				lines(
					info(
						"Worktree creation took 3s",
						{
							level: "info",
						},
					),
				),
			]).toStrictEqual([
				[
					{
						type: "hook-notice",
						notices: [
							{
								message: "Remote Control disconnected",
								level: "warning",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[
					{
						type: "hook-notice",
						notices: [
							{
								message: "old cli",
								level: "notice",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[
					{
						type: "hook-notice",
						notices: [
							{
								message: "odd",
								level: "notice",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[],
			]);
		});

		it("drops one trailing colon, strips ANSI, and skips empty text", () =>
		{
			const lines = (content: unknown) => processTranscript([info(content)]).lines;
			expect([
				lines("Version 1.2.3:"),
				lines("Version 1:\n· a"),
				lines("\x1b[31mred\x1b[0m"),
				lines("  Saved:  "),
				lines("   "),
				lines(":"),
			]).toStrictEqual([
				[
					{
						type: "hook-notice",
						notices: [
							{
								message: "Version 1.2.3",
								level: "notice",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[
					{
						type: "hook-notice",
						notices: [
							{
								message: "Version 1:\n· a",
								level: "notice",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[
					{
						type: "hook-notice",
						notices: [
							{
								message: "red",
								level: "notice",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[
					{
						type: "hook-notice",
						notices: [
							{
								message: "Saved",
								level: "notice",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[],
				[],
			]);
		});

		it("caps a huge message at 262144 characters plus an ellipsis", () =>
		{
			const [line] = processTranscript([info("a".repeat(262150))]).lines;
			expect(line).toStrictEqual(
				{
					type: "hook-notice",
					notices: [
						{
							message: `${"a".repeat(262144)}…`,
							level: "notice",
							lineIndex: 0,
						},
					],
					lineIndex: 0,
				},
			);
		});

		it("skips sidechain notices", () =>
		{
			expect(
				processTranscript([
					info(
						"in a subagent",
						{
							isSidechain: true,
						},
					),
				]).lines,
			).toStrictEqual([]);
		});

		it("merges adjacent records into one line and splits on a record in between", () =>
		{
			const records = [
				info(
					"first",
					{
						uuid: "a",
					},
				),
				info(
					"second",
					{
						level: "warning",
						uuid: "b",
					},
				),
				{
					type: "user",
					uuid: "u-1",
					message:
					{
						role: "user",
						content: "hi",
					},
				},
				info(
					"third",
					{
						uuid: "c",
					},
				),
			];
			const lines = processTranscript(records).lines;
			expect([lines[0], lines[2]]).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message: "first",
							level: "notice",
							uuid: "a",
							lineIndex: 0,
						},
						{
							message: "second",
							level: "warning",
							uuid: "b",
							lineIndex: 1,
						},
					],
					uuid: "a",
					lineIndex: 0,
				},
				{
					type: "hook-notice",
					notices: [
						{
							message: "third",
							level: "notice",
							uuid: "c",
							lineIndex: 3,
						},
					],
					uuid: "c",
					lineIndex: 3,
				},
			]);
			expect(lines.map((line) => line.type)).toStrictEqual(["hook-notice", "user", "hook-notice"]);
		});

		it("leaves the hook block form to its own rule and words a stop without preventContinuation as a notice", () =>
		{
			const records = [
				info(
					"UserPromptSubmit operation blocked by hook:\n[cmd]: nope",
					{
						level: "warning",
					},
				),
				info("Operation stopped by hook: done"),
			];
			expect(processTranscript(records).lines.map((line) => line.type)).toStrictEqual([
				"prompt-blocked",
				"hook-notice",
			]);
		});
	});

	describe("hook-stopped prompts as prompt_stopped notices", () =>
	{
		const IDLE =
			'Compacted while idle, before the prompt cache expired · turn off with "idleCompaction": false in settings.json';
		const stop = (content: string, extra: Record<string, unknown> = {}) => (
		{
			type: "system",
			subtype: "informational",
			level: "warning",
			preventContinuation: true,
			content,
			isMeta: false,
			...extra,
		});
		const user = (content: unknown, extra: Record<string, unknown> = {}) => (
		{
			type: "user",
			message:
			{
				role: "user",
				content,
			},
			...extra,
		});
		const noticeLines = (records: unknown[]) =>
			processTranscript(records).lines.filter((line) => line.type === "hook-notice");

		it("turns a typed prompt's stop into a warning prompt_stopped notice", () =>
		{
			const records = [
				user(
					"hi",
					{
						uuid: "u1",
					},
				),
				user(
					"Operation stopped by hook: quota",
					{
						uuid: "m1",
						isMeta: true,
					},
				),
				stop(
					"Operation stopped by hook: quota",
					{
						uuid: "s1",
						timestamp: "2026-11-07T10:00:00.000Z",
					},
				),
			];
			expect(noticeLines(records)).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message:
							{
								notice: "prompt_stopped",
								reason: "quota",
							},
							level: "warning",
							uuid: "s1",
							lineIndex: 2,
						},
					],
					uuid: "s1",
					timestamp: "2026-11-07T10:00:00.000Z",
					lineIndex: 2,
				},
			]);
		});

		it("drops the reason key when the stop names none", () =>
		{
			expect([
				noticeLines([stop("Operation stopped by hook")]),
				noticeLines([stop("Operation stopped by hook:   ")]),
			]).toStrictEqual([
				[
					{
						type: "hook-notice",
						notices: [
							{
								message:
								{
									notice: "prompt_stopped",
								},
								level: "warning",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[
					{
						type: "hook-notice",
						notices: [
							{
								message:
								{
									notice: "prompt_stopped",
								},
								level: "warning",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
			]);
		});

		it("suppresses the stop after a visible user bubble with the same text, ANSI or not", () =>
		{
			expect([
				noticeLines([user("Operation stopped by hook: x"), stop("Operation stopped by hook: x")]),
				noticeLines([
					user([
						{
							type: "text",
							text: "\x1b[1mOperation stopped by hook: x\x1b[0m",
						},
					]),
					stop("Operation stopped by hook: x"),
				]),
			]).toStrictEqual([[], []]);
		});

		it("shows the stop after an assistant reply", () =>
		{
			const records = [
				{
					type: "assistant",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "text",
								text: "ok",
							},
						],
					},
				},
				stop("Operation stopped by hook: x"),
			];
			expect(noticeLines(records)).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message:
							{
								notice: "prompt_stopped",
								reason: "x",
							},
							level: "warning",
							lineIndex: 1,
						},
					],
					lineIndex: 1,
				},
			]);
		});

		it("merges the stop into an adjacent notice line", () =>
		{
			const records = [
				{
					type: "system",
					subtype: "informational",
					level: "notice",
					content: IDLE,
					uuid: "n1",
				},
				stop(
					"Operation stopped by hook: x",
					{
						uuid: "s1",
					},
				),
			];
			expect(processTranscript(records).lines).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message: IDLE,
							level: "notice",
							uuid: "n1",
							lineIndex: 0,
						},
						{
							message:
							{
								notice: "prompt_stopped",
								reason: "x",
							},
							level: "warning",
							uuid: "s1",
							lineIndex: 1,
						},
					],
					uuid: "n1",
					lineIndex: 0,
				},
			]);
		});

		it("keeps the stop text a plain notice without preventContinuation, and skips a sidechain stop", () =>
		{
			expect([
				processTranscript([
					stop(
						"Operation stopped by hook: x",
						{
							preventContinuation: false,
						},
					),
				]).lines,
				processTranscript([
					stop(
						"Operation stopped by hook: x",
						{
							isSidechain: true,
						},
					),
				]).lines,
			]).toStrictEqual([
				[
					{
						type: "hook-notice",
						notices: [
							{
								message: "Operation stopped by hook: x",
								level: "warning",
								lineIndex: 0,
							},
						],
						lineIndex: 0,
					},
				],
				[],
			]);
		});
	});

	describe("notice subtypes as hook-notice lines", () =>
	{
		const RECAP =
			"We revived the Mnemonica Playdate game: crashes fixed, screens redesigned, Simon fixed with sounds, and the crank made less sensitive, all committed locally on main. Next: run `just run` and upload the build to your Playdate.";
		const sys = (subtype: string, extra: Record<string, unknown> = {}) => (
		{
			type: "system",
			subtype,
			isMeta: false,
			isSidechain: false,
			...extra,
		});
		const notices = (record: unknown) =>
			processTranscript([record]).lines.map((line) => (line.type === "hook-notice" ? line.notices : line));

		it("turns the away_summary specimen into one recap hook-notice line", () =>
		{
			const record = sys(
				"away_summary",
				{
					content: RECAP,
					uuid: "8cdbfaf5-da11-4377-a2d7-da286fb75930",
					timestamp: "2026-09-23T23:57:25.845Z",
				},
			);
			expect(processTranscript([record]).lines).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message:
							{
								notice: "away_summary",
								recap: RECAP,
							},
							level: "notice",
							uuid: "8cdbfaf5-da11-4377-a2d7-da286fb75930",
							lineIndex: 0,
						},
					],
					uuid: "8cdbfaf5-da11-4377-a2d7-da286fb75930",
					timestamp: "2026-09-23T23:57:25.845Z",
					lineIndex: 0,
				},
			]);
		});

		it("normalises a recap and skips an empty or non-string one", () =>
		{
			expect([
				notices(
					sys(
						"away_summary",
						{
							content: "a\n\n  b",
						},
					),
				),
				notices(
					sys(
						"away_summary",
						{
							content: "\x1b[1mbold\x1b[0m (disable recaps in /config)",
						},
					),
				),
				notices(
					sys(
						"away_summary",
						{
							content: "   ",
						},
					),
				),
				notices(sys("away_summary", {})),
			]).toStrictEqual([
				[
					[
						{
							message:
							{
								notice: "away_summary",
								recap: "a b",
							},
							level: "notice",
							lineIndex: 0,
						},
					],
				],
				[
					[
						{
							message:
							{
								notice: "away_summary",
								recap: "bold (disable recaps in /config)",
							},
							level: "notice",
							lineIndex: 0,
						},
					],
				],
				[],
				[],
			]);
		});

		it("finds the newest away_summary since the last typed prompt for the Recap card", () =>
		{
			const recapAt = Date.parse("2000-01-01T00:00:00.000Z");
			const away = (content: string, second: number, extra: Record<string, unknown> = {}) =>
				sys(
					"away_summary",
					{
						content,
						timestamp: new Date(recapAt + second * 1000).toISOString(),
						...extra,
					},
				);
			const prompt = userRecord("Fix it");
			const abandonedPrompt = userRecord(
				"Abandoned",
				{
					uuid: "hidden-1",
				},
			);
			const toolResult = userRecord([
				{
					type: "tool_result",
					tool_use_id: "toolu_1",
					content: "ok",
				},
			]);
			const none: ReadonlySet<string> = new Set();
			expect(
				{
					newest: trailingAwayRecap(
						[prompt, away("First", 1), away("Second\n recap", 2), toolResult, assistantRecord("Done.")],
						none,
					),
					beforePrompt: trailingAwayRecap([prompt, away("First", 1), prompt], none),
					noRecap: trailingAwayRecap([prompt, assistantRecord("Done.")], none),
					blank: trailingAwayRecap([prompt, away("First", 1), away(" \n", 2)], none),
					sidechain: trailingAwayRecap(
						[
							prompt,
							away("First", 1),
							away(
								"Subagent",
								2,
								{
									isSidechain: true,
								},
							),
						],
						none,
					),
					abandonedBranch: trailingAwayRecap(
						[
							prompt,
							away("First", 1),
							abandonedPrompt,
							away(
								"Abandoned",
								2,
								{
									uuid: "hidden-2",
								},
							),
						],
						new Set(["hidden-1", "hidden-2"]),
					),
				},
			).toStrictEqual(
				{
					newest:
					{
						recap: "Second recap",
						recapAt: recapAt + 2000,
					},
					beforePrompt: undefined,
					noRecap: undefined,
					blank: undefined,
					sidechain:
					{
						recap: "First",
						recapAt: recapAt + 1000,
					},
					abandonedBranch:
					{
						recap: "First",
						recapAt: recapAt + 1000,
					},
				},
			);
		});

		it("caps a 600-character recap at 500 characters plus an ellipsis", () =>
		{
			expect(
				notices(
					sys(
						"away_summary",
						{
							content: "x".repeat(600),
						},
					),
				),
			).toStrictEqual([
				[
					{
						message:
						{
							notice: "away_summary",
							recap: `${"x".repeat(500)}…`,
						},
						level: "notice",
						lineIndex: 0,
					},
				],
			]);
		});

		it("turns agents_killed into a notice and skips it on a sidechain", () =>
		{
			expect([
				notices(
					sys(
						"agents_killed",
						{
							uuid: "k-1",
						},
					),
				),
				notices(
					sys(
						"agents_killed",
						{
							isSidechain: true,
						},
					),
				),
			]).toStrictEqual([
				[
					[
						{
							message:
							{
								notice: "agents_killed",
							},
							level: "notice",
							uuid: "k-1",
							lineIndex: 0,
						},
					],
				],
				[],
			]);
		});

		it("counts memory_saved paths, clamping and flooring the team count", () =>
		{
			expect([
				notices(
					sys(
						"memory_saved",
						{
							writtenPaths: ["a", "b", "c"],
							teamCount: 1,
						},
					),
				),
				notices(
					sys(
						"memory_saved",
						{
							writtenPaths: ["a"],
							teamCount: 5,
						},
					),
				),
				notices(
					sys(
						"memory_saved",
						{
							writtenPaths: ["a", "b"],
							teamCount: 1.7,
						},
					),
				),
				notices(
					sys(
						"memory_saved",
						{
							writtenPaths: ["a", "b"],
							teamCount: -1,
						},
					),
				),
				notices(
					sys(
						"memory_saved",
						{
							writtenPaths: [],
							teamCount: 1,
						},
					),
				),
				notices(sys("memory_saved", {})),
				notices(
					sys(
						"memory_saved",
						{
							writtenPaths: ["a"],
							verb: " Improved ",
						},
					),
				),
				notices(
					sys(
						"memory_saved",
						{
							writtenPaths: ["a"],
							verb: "  ",
						},
					),
				),
			]).toStrictEqual([
				[
					[
						{
							message:
							{
								notice: "memory_saved",
								count: 2,
								teamCount: 1,
							},
							level: "notice",
							lineIndex: 0,
						},
					],
				],
				[
					[
						{
							message:
							{
								notice: "memory_saved",
								count: 0,
								teamCount: 1,
							},
							level: "notice",
							lineIndex: 0,
						},
					],
				],
				[
					[
						{
							message:
							{
								notice: "memory_saved",
								count: 1,
								teamCount: 1,
							},
							level: "notice",
							lineIndex: 0,
						},
					],
				],
				[
					[
						{
							message:
							{
								notice: "memory_saved",
								count: 2,
								teamCount: 0,
							},
							level: "notice",
							lineIndex: 0,
						},
					],
				],
				[],
				[],
				[
					[
						{
							message:
							{
								notice: "memory_saved",
								count: 1,
								teamCount: 0,
								verb: "Improved",
							},
							level: "notice",
							lineIndex: 0,
						},
					],
				],
				[
					[
						{
							message:
							{
								notice: "memory_saved",
								count: 1,
								teamCount: 0,
							},
							level: "notice",
							lineIndex: 0,
						},
					],
				],
			]);
		});

		it("turns model_consent_fallback content into a warning without a colon trim", () =>
		{
			const content =
				"Switched to Opus 4.7 — for this session · Fable 5 requires usage credits · /model to change:";
			expect([
				notices(
					sys(
						"model_consent_fallback",
						{
							content: ` ${content} `,
							level: "warning",
						},
					),
				),
				notices(
					sys(
						"model_consent_fallback",
						{
							content: "  ",
							level: "warning",
						},
					),
				),
			]).toStrictEqual([
				[
					[
						{
							message: content,
							level: "warning",
							lineIndex: 0,
						},
					],
				],
				[],
			]);
		});

		it("merges a recap into the informational notice before it", () =>
		{
			const records = [
				{
					type: "system",
					subtype: "informational",
					content: "plugin says hi",
					isMeta: true,
					uuid: "i-1",
				},
				sys(
					"away_summary",
					{
						content: "x",
						uuid: "r-1",
					},
				),
			];
			expect(processTranscript(records).lines).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message: "plugin says hi",
							level: "notice",
							uuid: "i-1",
							lineIndex: 0,
						},
						{
							message:
							{
								notice: "away_summary",
								recap: "x",
							},
							level: "notice",
							uuid: "r-1",
							lineIndex: 1,
						},
					],
					uuid: "i-1",
					lineIndex: 0,
				},
			]);
		});

		it("merges notices across a turn_duration line, which upstream's event stream never carries as an item", () =>
		{
			const records = [
				{
					type: "system",
					subtype: "informational",
					content: "first",
					isMeta: true,
					uuid: "i-1",
				},
				sys(
					"turn_duration",
					{
						durationMs: 1200,
						uuid: "d-1",
					},
				),
				sys(
					"agents_killed",
					{
						uuid: "k-1",
					},
				),
			];
			expect(processTranscript(records).lines).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message: "first",
							level: "notice",
							uuid: "i-1",
							lineIndex: 0,
						},
						{
							message:
							{
								notice: "agents_killed",
							},
							level: "notice",
							uuid: "k-1",
							lineIndex: 2,
						},
					],
					uuid: "i-1",
					lineIndex: 0,
				},
				{
					type: "system",
					subtype: "turn_duration",
					durationMs: 1200,
					uuid: "d-1",
					lineIndex: 1,
				},
			]);
		});

		it("merges the 9b04df69 recap and agents_killed across the queue-operation records upstream drops", () =>
		{
			const specimen = rowSpecimens.find(
				(candidate) => candidate.session === "9b04df69" && candidate.line === 1794,
			)!;
			expect(processTranscript(specimen.records.slice(0, 4)).lines).toStrictEqual([
				{
					type: "hook-notice",
					notices: [
						{
							message:
							{
								notice: "away_summary",
								recap: "x",
							},
							level: "notice",
							uuid: "9b04-summary",
							lineIndex: 0,
						},
						{
							message:
							{
								notice: "agents_killed",
							},
							level: "notice",
							uuid: "9b04-killed",
							lineIndex: 3,
						},
					],
					uuid: "9b04-summary",
					timestamp: "2026-08-11T22:57:30.000Z",
					lineIndex: 0,
				},
			]);
		});

		it("drops the 6d735487 agents_killed record copied onto a sidechain", () =>
		{
			const specimen = rowSpecimens.find(
				(candidate) => candidate.session === "6d735487" && candidate.line === 1683,
			)!;
			const killed = specimen.records.find(
				(record) => "subtype" in record && record.subtype === "agents_killed",
			)!;
			expect(
				processTranscript([
					{
						...killed,
						isSidechain: true,
					},
				]).lines,
			).toStrictEqual([]);
		});

		it("still splits notices across a line upstream draws", () =>
		{
			const records = [
				{
					type: "system",
					subtype: "informational",
					content: "first",
					isMeta: true,
					uuid: "i-1",
				},
				sys(
					"compact_boundary",
					{
						content: "Conversation compacted",
						uuid: "c-1",
					},
				),
				{
					type: "system",
					subtype: "informational",
					content: "second",
					isMeta: true,
					uuid: "i-2",
				},
			];
			expect(processTranscript(records).lines.map((line) => line.type)).toStrictEqual([
				"hook-notice",
				"system",
				"hook-notice",
			]);
		});
	});

	it("turns a hook-blocked prompt record into one prompt-blocked line", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "informational",
				level: "warning",
				preventContinuation: true,
				content:
					"UserPromptSubmit operation blocked by hook:\n[cmd]: worker unreachable\n\n\nOriginal prompt: what's next?",
				uuid: "blk-1",
				timestamp: "2026-11-03T10:00:00.000Z",
			},
			{
				type: "system",
				subtype: "informational",
				preventContinuation: true,
				content: "Label:\nno\n\nQuoted: hi",
				promptHookNotice:
				{
					kind: "blocked",
					event: "UserPromptSubmit",
					reasonAt: 7,
					reasonEnd: 9,
					promptAt: 19,
					contentLength: 21,
				},
				promptSubmitEnding:
				{
					ending:
					{
						kind: "blocked_by_hook",
						reason: "no",
					},
					promptKept: false,
				},
			},
			{
				type: "system",
				subtype: "informational",
				level: "warning",
				preventContinuation: true,
				content:
					"UserPromptSubmit operation blocked by hook:\nnope\n\nOriginal prompt: <task-notification>\n<task-id>t1</task-id>\n</task-notification>",
				promptSubmitEnding:
				{
					ending:
					{
						kind: "stopped_by_hook",
						reason: "ignored",
					},
					promptKept: false,
				},
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "prompt-blocked",
				reason: "[cmd]: worker unreachable",
				originalPrompt: "what's next?",
				uuid: "blk-1",
				timestamp: "2026-11-03T10:00:00.000Z",
				lineIndex: 0,
			},
			{
				type: "prompt-blocked",
				reason: "no",
				hookWords: "no",
				originalPrompt: "hi",
				lineIndex: 1,
			},
			{
				type: "prompt-blocked",
				reason: "nope",
				originalPrompt: "<task-notification>\n<task-id>t1</task-id>\n</task-notification>",
				promptNotTyped: true,
				lineIndex: 2,
			},
		]);
	});

	it("turns a notice-level hook block or drop into message_blocked notices that merge only with each other", () =>
	{
		const record = (content: string, ending: Record<string, string>, fields: Record<string, unknown> = {}) => (
		{
			type: "system",
			subtype: "informational",
			level: "notice",
			content,
			promptSubmitEnding:
			{
				ending,
				promptKept: false,
			},
			...fields,
		});
		const blockedText = "UserPromptSubmit operation blocked by hook:\n[cmd]: parsed\n\nOriginal prompt: hi";
		const records = [
			{
				type: "system",
				subtype: "informational",
				level: "notice",
				content: "plain",
			},
			record(
				blockedText,
				{
					kind: "blocked_by_hook",
					reason: "told",
				},
				{
					uuid: "mb-1",
					preventContinuation: true,
				},
			),
			record(
				blockedText,
				{
					kind: "dropped_by_hook",
				},
			),
			record(
				"unparsed",
				{
					kind: "dropped_by_hook",
				},
			),
			record(
				blockedText,
				{
					kind: "blocked_by_hook",
					reason: "",
				},
			),
			{
				type: "system",
				subtype: "informational",
				level: "notice",
				content: "after",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "hook-notice",
				notices: [
					{
						message: "plain",
						level: "notice",
						lineIndex: 0,
					},
				],
				lineIndex: 0,
			},
			{
				type: "hook-notice",
				notices: [
					{
						message:
						{
							notice: "message_blocked",
							reason: "told",
						},
						level: "notice",
						uuid: "mb-1",
						lineIndex: 1,
					},
					{
						message:
						{
							notice: "message_blocked",
							reason: "[cmd]: parsed",
						},
						level: "notice",
						lineIndex: 2,
					},
					{
						message:
						{
							notice: "message_blocked",
						},
						level: "notice",
						lineIndex: 3,
					},
					{
						message:
						{
							notice: "message_blocked",
						},
						level: "notice",
						lineIndex: 4,
					},
				],
				uuid: "mb-1",
				lineIndex: 1,
			},
			{
				type: "hook-notice",
				notices: [
					{
						message: "after",
						level: "notice",
						lineIndex: 5,
					},
				],
				lineIndex: 5,
			},
		]);
	});

	it("uses the whole content as the reason when preventContinuation text doesn't parse", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "informational",
				preventContinuation: true,
				content: "custom text",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "prompt-blocked",
				reason: "custom text",
				lineIndex: 0,
			},
		]);
	});

	it("leaves a stopped-by-hook record with preventContinuation to the prompt_stopped notice", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "informational",
				preventContinuation: true,
				content: "Operation stopped by hook: x",
			},
		];
		expect(processTranscript(records).lines.map((line) => line.type)).toStrictEqual(["hook-notice"]);
	});

	it("emits scheduled_task_fire with its task, cron, prompt, and no-op streak", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "scheduled_task_fire",
				content: "Running scheduled task (Sep 14 9:19am)",
				uuid: "fire-1",
				timestamp: "2026-09-14T13:19:28.170Z",
				taskId: "e283ee16",
				cron: "*/1 * * * *",
				prompt: "Check the dev server",
				taskKind: "loop",
				cronKind: "loop",
				noOpStreak: 2,
				streakStartedAt: "2026-09-14T13:00:00.000Z",
				foldedUuids: ["a", "b"],
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "system",
				subtype: "scheduled_task_fire",
				content: "Running scheduled task (Sep 14 9:19am)",
				taskId: "e283ee16",
				cron: "*/1 * * * *",
				prompt: "Check the dev server",
				taskKind: "loop",
				cronKind: "loop",
				noOpStreak: 2,
				uuid: "fire-1",
				timestamp: "2026-09-14T13:19:28.170Z",
				lineIndex: 0,
			},
		]);
	});

	it("emits bridge_status records with their Remote Control url", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "bridge_status",
				content: "/remote-control is active. Code in CLI or at https://claude.ai/code/session_01",
				url: "https://claude.ai/code/session_01",
				uuid: "bridge-1",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "system",
				subtype: "bridge_status",
				content: "/remote-control is active. Code in CLI or at https://claude.ai/code/session_01",
				url: "https://claude.ai/code/session_01",
				uuid: "bridge-1",
				lineIndex: 0,
			},
		]);
	});

	it("emits model_refusal_no_fallback records with their category, explanation and original model", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "model_refusal_no_fallback",
				content: "",
				level: "warning",
				originalModel: "claude-sonnet-5-5",
				requestId: "req_011CgFaXu4vBJjAD4zM5mZ3W",
				apiRefusalCategory: "cyber",
				apiRefusalExplanation: "This request triggered restrictions on violative cyber content.",
				refusedUserMessageUuid: "06ac5d00-1f7a-4e96-a16b-462c368c8aeb",
				uuid: "refusal-1",
			},
			{
				type: "system",
				subtype: "model_refusal_no_fallback",
				content: "",
				originalModel: "claude-opus-5-5",
				requestId: null,
				apiRefusalCategory: null,
				apiRefusalExplanation: null,
				refusedUserMessageUuid: null,
				uuid: "refusal-2",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "system",
				subtype: "model_refusal_no_fallback",
				content: "",
				originalModel: "claude-sonnet-5-5",
				requestId: "req_011CgFaXu4vBJjAD4zM5mZ3W",
				apiRefusalCategory: "cyber",
				apiRefusalExplanation: "This request triggered restrictions on violative cyber content.",
				uuid: "refusal-1",
				lineIndex: 0,
			},
			{
				type: "system",
				subtype: "model_refusal_no_fallback",
				content: "",
				originalModel: "claude-opus-5-5",
				uuid: "refusal-2",
				lineIndex: 1,
			},
		]);
	});

	it("emits retry model_refusal_fallback records as the model-switched card's row and skips the others", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "model_refusal_fallback",
				content: "",
				originalModel: "claude-opus-4-7",
				fallbackModel: "claude-sonnet-4-5",
				trigger: "refusal",
				direction: "retry",
				scope: "session",
				requestId: "req_1",
				apiRefusalCategory: "cyber",
				apiRefusalExplanation: "Flagged for cyber.",
				refusedUserMessageUuid: "u1",
				uuid: "fallback-1",
			},
			{
				type: "system",
				subtype: "model_refusal_fallback",
				content: "",
				originalModel: "claude-sonnet-4-5",
				fallbackModel: "claude-opus-4-7",
				direction: "revert",
				apiRefusalCategory: null,
				apiRefusalExplanation: null,
				uuid: "fallback-2",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "system",
				subtype: "model_refusal_fallback",
				content: "",
				originalModel: "claude-opus-4-7",
				fallbackModel: "claude-sonnet-4-5",
				requestId: "req_1",
				apiRefusalCategory: "cyber",
				apiRefusalExplanation: "Flagged for cyber.",
				uuid: "fallback-1",
				lineIndex: 0,
			},
		]);
	});

	it("emits local_command records that name the slash command they ran", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "local_command",
				content: "<local-command-stdout>Session renamed to: daily</local-command-stdout>",
				uuid: "cmd-1",
				commandRun:
				{
					command: "rename",
					args: "daily",
				},
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "system",
				subtype: "local_command",
				content: "<local-command-stdout>Session renamed to: daily</local-command-stdout>",
				commandRun:
				{
					command: "rename",
					args: "daily",
				},
				uuid: "cmd-1",
				lineIndex: 0,
			},
		]);
	});

	it("emits stop_hook_summary with hook fields", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "stop_hook_summary",
				hookCount: 3,
				hookErrors: ["boom"],
				failedHookErrorIndexes: [0],
				hookInfos: [
					{
						name: "precommit",
					},
				],
				hookAdditionalContext: ["ctx"],
				preventedContinuation: true,
				hasOutput: true,
			},
		];
		const result = processTranscript(records);
		expect(result.lines[0]).toMatchObject(
			{
				type: "system",
				subtype: "stop_hook_summary",
				hookCount: 3,
				hookErrors: ["boom"],
				failedHookErrorIndexes: [0],
				hookInfos: [
					{
						name: "precommit",
					},
				],
				hookAdditionalContext: ["ctx"],
				preventedContinuation: true,
			},
		);
	});

	it("emits api_error with retry fields", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "api_error",
				error:
				{
					message: "Overloaded",
				},
				retryAttempt: 2,
				retryInMs: 4000,
				maxRetries: 10,
			},
		];
		const result = processTranscript(records);
		expect(result.lines[0]).toMatchObject(
			{
				type: "system",
				subtype: "api_error",
				error:
				{
					message: "Overloaded",
				},
				retryAttempt: 2,
				retryInMs: 4000,
				maxRetries: 10,
			},
		);
	});

	it("emits turn_duration with durationMs and pending agents", () =>
	{
		const records = [
			{
				type: "system",
				subtype: "turn_duration",
				durationMs: 12500,
				pendingBackgroundAgentCount: 2,
			},
		];
		const result = processTranscript(records);
		expect(result.lines[0]).toMatchObject(
			{
				type: "system",
				subtype: "turn_duration",
				durationMs: 12500,
				pendingBackgroundAgentCount: 2,
			},
		);
	});
});

// ---------------------------------------------------------------------------
// Worktree state lines
// ---------------------------------------------------------------------------

describe("worktree state lines", () =>
{
	const session =
	{
		originalCwd: "/Users/x/proj",
		worktreePath: "/Users/x/proj-wt",
		worktreeName: "fix-bug",
		worktreeBranch: "fix-bug-branch",
		sessionId: "s",
		originalBranch: "main",
		originalHeadCommit: "abc1234def5678",
		enteredExisting: true,
	};

	it("emits a worktree line and dedupes unchanged repeats", () =>
	{
		const records = [
			{
				type: "worktree-state",
				worktreeSession: session,
			},
			{
				type: "worktree-state",
				worktreeSession: session,
			},
		];
		const result = processTranscript(records);
		expect(result.lines).toHaveLength(1);
		expect(result.lines[0]).toMatchObject(
			{
				type: "worktree",
				worktreeName: "fix-bug",
				worktreeBranch: "fix-bug-branch",
				originalBranch: "main",
				originalHeadCommit: "abc1234def5678",
				originalCwd: "/Users/x/proj",
				enteredExisting: true,
			},
		);
	});

	it("emits again when the worktree changes", () =>
	{
		const records = [
			{
				type: "worktree-state",
				worktreeSession: session,
			},
			{
				type: "worktree-state",
				worktreeSession:
				{
					...session,
					worktreeName: "other",
				},
			},
		];
		expect(processTranscript(records).lines).toHaveLength(2);
	});

	it("skips null worktreeSession", () =>
	{
		const records = [
			{
				type: "worktree-state",
				worktreeSession: null,
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([]);
	});

	it("skips hook-based worktree sessions without branch metadata", () =>
	{
		const records = [
			{
				type: "worktree-state",
				worktreeSession:
				{
					originalCwd: "/tmp/test/project",
					preEnterOriginalCwd: "/tmp/test/project",
					worktreePath: "/tmp/test/worktree",
					worktreeName: "alice-worktree",
					sessionId: "session-100",
					hookBased: true,
				},
			},
		];

		expect(processTranscript(records).lines).toStrictEqual([]);
	});
});

describe("schema-rejected records", () =>
{
	it("emits a visible unparsed line instead of silently dropping the record", () =>
	{
		const result = processTranscript([
			userRecord("Hello"),
			{
				type: "assistant",
				uuid: "u-2",
				timestamp: "2026-08-07T00:00:00.000Z",
				unknownKey: 1,
			},
			userRecord("Goodbye"),
		]);

		expect(
			result.lines.map((line) =>
				line.type === "unparsed"
					?
						{
							...line,
							issues: [],
						}
					: line.type,
			),
		).toStrictEqual([
			"user",
			{
				type: "unparsed",
				lineIndex: 1,
				recordType: "assistant",
				uuid: "u-2",
				timestamp: "2026-08-07T00:00:00.000Z",
				issues: [],
			},
			"user",
		]);
	});

	it("reports why the record was rejected", () =>
	{
		const result = processTranscript([
			{
				type: "assistant",
				message:
				{
					role: "assistant",
					content: [],
				},
				uuid: 1,
			},
		]);
		const line = result.lines[0];

		expect(line?.type === "unparsed" ? line.issues : []).toStrictEqual([
			"uuid: Invalid input: expected string, received number",
		]);
	});

	it("keeps records whose type is not rendered out of the transcript", () =>
	{
		const result = processTranscript([
			{
				type: "file-history-snapshot",
				messageId: "m-1",
				snapshot:
				{
					trackedFileBackups: {},
				},
			},
		]);

		expect(result.lines).toStrictEqual([]);
	});
});

describe("continued-in records", () =>
{
	it("emits a continued-in line linking to the session that continued this one", () =>
	{
		const records = [
			{
				type: "continued-in",
				timestamp: "2000-01-01T00:00:00.000Z",
				sessionId: "session-alice-100",
				continuedInSessionId: "session-alice-200",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "continued-in",
				continuedInSessionId: "session-alice-200",
				timestamp: "2000-01-01T00:00:00.000Z",
				lineIndex: 0,
			},
		]);
	});
});

describe("derived-from records", () =>
{
	it("emits a derived-from line for the other sessions this one was derived from, skipping its own id", () =>
	{
		const records = [
			{
				type: "derived-from",
				v: 1,
				sessionId: "session-alice-100",
				sessions: [
					{
						type: "claude_code_session",
						id: "session-alice-100",
						via: "resume",
					},
					{
						type: "claude_code_session",
						id: "session-alice-050",
						via: "compact",
					},
				],
			},
			{
				type: "derived-from",
				v: 1,
				sessionId: "session-alice-100",
				sessions: [
					{
						type: "claude_code_session",
						id: "session-alice-100",
						via: "compact",
					},
				],
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "derived-from",
				sessions: [
					{
						id: "session-alice-050",
						via: "compact",
					},
				],
				lineIndex: 0,
			},
		]);
	});
});

describe("artifact records", () =>
{
	const uuid = "29d89ae8-e33b-4f55-bbbd-874d5d316169";
	const frameUrl = `https://claude.ai/code/artifact/${uuid}`;

	it("emits a published-artifact line for a frame-link that names its artifact", () =>
	{
		const records = [
			{
				type: "frame-link",
				sessionId: "s-1",
				path: "/tmp/test/page.html",
				frameUrl,
				title: "Quarto Oracle",
				artifactCount: 1,
				timestamp: "2000-01-01T00:00:00.000Z",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "artifact-link",
				frameUrl,
				title: "Quarto Oracle",
				path: "/tmp/test/page.html",
				timestamp: "2000-01-01T00:00:00.000Z",
				lineIndex: 0,
			},
		]);
	});

	it("skips count-only frame-link heartbeats and unchanged republishes", () =>
	{
		const published =
		{
			type: "frame-link",
			frameUrl,
			title: "Quarto Oracle",
			artifactCount: 1,
		};
		const records = [
			published,
			{
				type: "frame-link",
				artifactCount: 1,
				sessionId: "s-1",
			},
			published,
			{
				...published,
				title: "Quarto Oracle v2",
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "artifact-link",
				frameUrl,
				title: "Quarto Oracle",
				lineIndex: 0,
			},
			{
				type: "artifact-link",
				frameUrl,
				title: "Quarto Oracle v2",
				lineIndex: 3,
			},
		]);
	});

	it("emits a watch line naming the artifacts the comment monitor watches", () =>
	{
		const records = [
			{
				type: "artifact-comment-monitor",
				v: 1,
				sessionId: "s-1",
				artifacts:
				{
					[uuid]:
					{
						state: "armed",
						writtenAtMs: 1,
						title: "Quarto Oracle",
					},
					"https://claude.ai/artifact/some-slug":
					{
						state: "paused",
					},
				},
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "artifact-watch",
				artifacts: [
					{
						url: frameUrl,
						title: "Quarto Oracle",
						state: "armed",
					},
					{
						url: "https://claude.ai/artifact/some-slug",
						state: "paused",
					},
				],
				lineIndex: 0,
			},
		]);
	});

	it("dedupes unchanged monitor state and folds in ledger comment threads", () =>
	{
		const monitor =
		{
			type: "artifact-comment-monitor",
			v: 1,
			artifacts:
			{
				[uuid]:
				{
					state: "armed",
					writtenAtMs: 1,
					title: "Quarto Oracle",
				},
			},
		};
		const records = [
			monitor,
			{
				...monitor,
				artifacts:
				{
					[uuid]:
					{
						state: "armed",
						writtenAtMs: 2,
						title: "Quarto Oracle",
					},
				},
			},
			{
				type: "artifact-autoreact-ledger",
				v: 1,
				artifacts:
				{
					[uuid]:
					{
						savedAt: 1,
						stampHighWater: null,
						threads: [],
						turnTimestamps: [],
					},
				},
			},
			{
				type: "artifact-autoreact-ledger",
				v: 1,
				artifacts:
				{
					[uuid]:
					{
						savedAt: 2,
						stampHighWater: "x",
						threads: [
							{
								id: "t1",
							},
							{
								id: "t2",
							},
						],
					},
				},
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([
			{
				type: "artifact-watch",
				artifacts: [
					{
						url: frameUrl,
						title: "Quarto Oracle",
						state: "armed",
					},
				],
				lineIndex: 0,
			},
			{
				type: "artifact-watch",
				artifacts: [
					{
						url: frameUrl,
						title: "Quarto Oracle",
						state: "armed",
						commentThreads: 2,
					},
				],
				lineIndex: 3,
			},
		]);
	});

	it("emits nothing for an empty monitor", () =>
	{
		const records = [
			{
				type: "artifact-comment-monitor",
				v: 1,
				artifacts: {},
			},
		];
		expect(processTranscript(records).lines).toStrictEqual([]);
	});
});

// ---------------------------------------------------------------------------
// Auto-mode classifier denials
// ---------------------------------------------------------------------------

describe("auto-mode denials", () =>
{
	const CLASSIFIER = "Permission for this action was denied by the Claude Code auto mode classifier. Reason: ";
	const TAIL =
		". If you have other tasks that don't depend on this action, continue working on those. IMPORTANT: You *may* attempt to accomplish this action using other tools.";
	const resultFor = (kind: string, content: string, extra: Record<string, unknown> = {}) =>
		processTranscript([
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					uuid: "a-1",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content,
						is_error: true,
					},
				],
				{
					uuid: "u-1",
					toolDenialKind: kind,
					...extra,
				},
			),
		]).toolResultMap.get("tool-1");
	const blockedFields = (kind: string, content: string) =>
	{
		const info = resultFor(kind, content)!;
		return {
			blocked: info.blocked,
			blockedReason: info.blockedReason,
			blockedNoVerdict: info.blockedNoVerdict,
			stopped: info.stopped,
			denied: info.denied,
		};
	};

	it("marks an automode-blocked result blocked with the classifier's reason", () =>
	{
		expect(blockedFields("automode-blocked", `${CLASSIFIER}[Credential Materialization]${TAIL}`)).toStrictEqual(
			{
				blocked: true,
				blockedReason: "[Credential Materialization]",
				blockedNoVerdict: undefined,
				stopped: undefined,
				denied: undefined,
			},
		);
	});

	it("drops a placeholder reason like upstream's Fc set", () =>
	{
		expect(blockedFields("automode-blocked", `${CLASSIFIER}Blocked by classifier${TAIL}`)).toStrictEqual(
			{
				blocked: true,
				blockedReason: undefined,
				blockedNoVerdict: undefined,
				stopped: undefined,
				denied: undefined,
			},
		);
	});

	it("collapses whitespace and takes the whole rest when the tail is absent", () =>
	{
		expect(blockedFields("automode-blocked", `${CLASSIFIER}  Deletes\n  the   repo  `).blockedReason).toBe(
			"Deletes the repo",
		);
	});

	it("drops the reason when the text lacks the classifier prefix", () =>
	{
		expect(blockedFields("automode-blocked", "Something else entirely").blockedReason).toBeUndefined();
	});

	it("marks automode-unavailable and automode-parsing-error blocked with no verdict", () =>
	{
		const noVerdict =
		{
			blocked: true,
			blockedReason: undefined,
			blockedNoVerdict: "unanswered",
			stopped: undefined,
			denied: undefined,
		};
		expect([
			blockedFields("automode-unavailable", "The server-side auto mode classifier gave no verdict (error)."),
			blockedFields("automode-parsing-error", "Parse failure"),
		]).toStrictEqual([noVerdict, noVerdict]);
	});

	it("leaves a permission-rule denial a plain failure, even when its toolRefusal says it only names the call", () =>
	{
		const fields = (extra: Record<string, unknown>) =>
		{
			const info = resultFor(
				"permission-rule",
				"Permission to use Bash with command ls has been denied.",
				extra,
			)!;
			return {
				blocked: info.blocked,
				blockedReason: info.blockedReason,
				isError: info.isError,
			};
		};
		const plainFailure =
		{
			blocked: undefined,
			blockedReason: undefined,
			isError: true,
		};
		expect([
			fields({}),
			fields(
				{
					toolRefusal:
					{
						only_names_call: true,
					},
				},
			),
		]).toStrictEqual([plainFailure, plainFailure]);
	});

	it("cuts the reason between the toolRefusal's lead and advice, whatever their wording", () =>
	{
		const lead = "Auto mode refused this. Reason: ";
		const advice = " Keep working on other tasks. If you have other tasks, do them.";
		const info = resultFor(
			"automode-blocked",
			`${lead}Pushes to main. If you have other tasks too.${advice}`,
			{
				toolRefusal:
				{
					lead,
					advice,
				},
			},
		)!;
		expect([info.blocked, info.blockedReason]).toStrictEqual([
			true,
			"Pushes to main. If you have other tasks too.",
		]);
	});

	it("keeps a user-rejected call stopped, never blocked", () =>
	{
		expect(blockedFields("user-rejected", "Rejected")).toStrictEqual(
			{
				blocked: undefined,
				blockedReason: undefined,
				blockedNoVerdict: undefined,
				stopped: true,
				denied: undefined,
			},
		);
	});

	it("counts a recorded 'User rejected tool use' call as run, as upstream checks interrupted before rejected", () =>
	{
		const neverRan = (extra: Record<string, unknown> = {}) =>
			resultFor("user-rejected", "Rejected", extra)!.neverRan;
		expect(
			{
				rejectedAtPrompt: neverRan(),
				recordedUserRejected: neverRan(
					{
						toolUseResult: "User rejected tool use",
					},
				),
			},
		).toStrictEqual(
			{
				rejectedAtPrompt: true,
				recordedUserRejected: undefined,
			},
		);
	});

	it("denies a rejection that holds the person's words, replying with their words (upstream Kc)", () =>
	{
		const REFUSAL =
			"The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n";
		const MEMORY_NOTE =
			"\n\nNote: The user's next message may contain a correction or preference. Pay close attention — if they explain what went wrong or how they'd prefer you to work, consider saving that to memory for future sessions.";
		const denial = (content: string, extra: Record<string, unknown> = {}) =>
		{
			const info = resultFor("user-rejected", content, extra)!;
			return {
				stopped: info.stopped,
				denied: info.denied,
				deniedReply: info.deniedReply,
			};
		};
		expect(
			{
				ownWords: denial(
					"The user did not allow this read outside the working directories: use the staging copy",
					{
						holdsPersonsWords: true,
						userFeedback: "use the staging copy",
					},
				),
				deniedByUser: denial(
					`${REFUSAL}Denied by user${MEMORY_NOTE}`,
					{
						holdsPersonsWords: true,
						userFeedback: "Denied by user",
					},
				),
				legacyReply: denial(`${REFUSAL}watch the other log${MEMORY_NOTE}`),
				noWords: denial("Rejected"),
			},
		).toStrictEqual(
			{
				ownWords:
				{
					stopped: undefined,
					denied: true,
					deniedReply: "use the staging copy",
				},
				deniedByUser:
				{
					stopped: undefined,
					denied: true,
					deniedReply: undefined,
				},
				legacyReply:
				{
					stopped: undefined,
					denied: true,
					deniedReply: "watch the other log",
				},
				noWords:
				{
					stopped: true,
					denied: undefined,
					deniedReply: undefined,
				},
			},
		);
	});

	it("stops a cancelled call like an interrupted one (upstream Ll)", () =>
	{
		expect(blockedFields("cancelled", "Tool execution was interrupted.")).toStrictEqual(
			{
				blocked: undefined,
				blockedReason: undefined,
				blockedNoVerdict: undefined,
				stopped: true,
				denied: undefined,
			},
		);
	});

	it("clips a reason over 1000 chars at a word boundary with an ellipsis", () =>
	{
		const reason = blockedFields("automode-blocked", `${CLASSIFIER}${"word ".repeat(240)}${TAIL}`).blockedReason!;
		expect(
			{
				ends: reason.endsWith("…"),
				length: reason.length,
				text: reason,
			},
		).toStrictEqual(
			{
				ends: true,
				length: 1000,
				text: `${"word ".repeat(199)}word…`,
			},
		);
	});

	it("copies the blocked fields onto the client tool call", () =>
	{
		const {toolResultMap} = processTranscript([
			assistantRecord(
				[
					{
						type: "tool_use",
						id: "tool-1",
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				{
					uuid: "a-1",
				},
			),
			userRecord(
				[
					{
						type: "tool_result",
						tool_use_id: "tool-1",
						content: `${CLASSIFIER}[Auto-Mode Bypass]${TAIL}`,
						is_error: true,
					},
				],
				{
					uuid: "u-1",
					toolDenialKind: "automode-blocked",
				},
			),
		]);
		const call = buildClientToolCall(
			{
				type: "tool_use",
				id: "tool-1",
				name: "Bash",
				input:
				{
					command: "ls",
				},
			},
			"a-1",
			toolResultMap,
		);
		expect([call.blocked, call.blockedReason, call.blockedNoVerdict]).toStrictEqual([
			true,
			"[Auto-Mode Bypass]",
			undefined,
		]);
	});
});
