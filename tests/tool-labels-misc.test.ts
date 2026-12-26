// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {createElement} from "react";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {getToolRenderer} from "../src/components/tool-renderers";
import {FallbackRenderer} from "../src/components/tool-renderers/fallback-renderer";
import type {ClientToolCall} from "../src/components/tool-renderers/types";
import {toolInputSchemas} from "../src/lib/tool-input-schemas";
import {runningToolLabel, toolLabel, type ToolLabel} from "../src/lib/tool-labels";

afterEach(cleanup);

function label(name: string, input: Record<string, unknown>): ToolLabel
{
	return toolLabel(
		{
			name,
			input,
		},
	);
}

const WAKEUP_INPUT =
{
	delaySeconds: 1800,
	noop: false,
	reason: "Check the PR again",
	prompt: "/loop Check PR 19",
};

const SEND_USER_FILE_INPUT =
{
	files: ["/tmp/scratch/before.png"],
	caption: "Before the fix",
	status: "normal",
	display: "render",
};

describe("worktree, scheduling, notification and workflow labels", () =>
{
	it("labels worktree rows by whether a worktree was created, entered or removed", () =>
	{
		expect(
			{
				create: label(
					"EnterWorktree",
					{
						name: "blog-draft",
					},
				),
				createUnnamed: label("EnterWorktree", {}),
				enter: label(
					"EnterWorktree",
					{
						path: "/Users/me/projects/app-feature",
					},
				),
				exitKeep: label(
					"ExitWorktree",
					{
						action: "keep",
					},
				),
				exitRemove: label(
					"ExitWorktree",
					{
						action: "remove",
						discard_changes: true,
					},
				),
			},
		).toStrictEqual(
			{
				create:
				{
					verb: "Created a worktree",
					meta: "blog-draft",
				},
				createUnnamed:
				{
					verb: "Created a worktree",
				},
				enter:
				{
					verb: "Entered a worktree",
					meta: "app-feature",
				},
				exitKeep:
				{
					verb: "Left the worktree",
				},
				exitRemove:
				{
					verb: "Left the worktree",
				},
			},
		);
	});

	it("labels wakeups and cron prompts as check-ins, loops and scheduled prompts", () =>
	{
		expect(
			{
				wakeup: label("ScheduleWakeup", WAKEUP_INPUT),
				wakeupNoReason: label(
					"ScheduleWakeup",
					{
						delaySeconds: 60,
						prompt: "go",
					},
				),
				stopLoop: label(
					"ScheduleWakeup",
					{
						stop: true,
					},
				),
				oneShot: label(
					"CronCreate",
					{
						cron: "0 9 * * *",
						prompt: "Check CI",
						recurring: false,
					},
				),
				loop: label(
					"CronCreate",
					{
						cron: "*/5 * * * *",
						prompt: "Poll the PR",
						recurring: true,
					},
				),
				loopDefault: label(
					"CronCreate",
					{
						cron: "*/5 * * * *",
						prompt: "Poll the PR",
					},
				),
				loopSentinel: label(
					"CronCreate",
					{
						cron: "*/5 * * * *",
						prompt: "<<autonomous-loop>>",
					},
				),
				cronList: label("CronList", {}),
				cronDelete: label(
					"CronDelete",
					{
						id: "4e4825bd",
					},
				),
			},
		).toStrictEqual(
			{
				wakeup:
				{
					verb: "Scheduled check-in",
					meta: "Check the PR again",
				},
				wakeupNoReason:
				{
					verb: "Scheduled check-in",
				},
				stopLoop:
				{
					verb: "Stopped loop",
				},
				oneShot:
				{
					verb: "Scheduled prompt",
					meta: "Check CI",
				},
				loop:
				{
					verb: "Started loop",
					meta: "Poll the PR",
				},
				loopDefault:
				{
					verb: "Started loop",
					meta: "Poll the PR",
				},
				loopSentinel:
				{
					verb: "Started loop",
				},
				cronList:
				{
					verb: "Listed scheduled prompts",
				},
				cronDelete:
				{
					verb: "Stopped scheduled prompt",
				},
			},
		);
	});

	it("labels routine triggers by action", () =>
	{
		expect(
			{
				list: label(
					"RemoteTrigger",
					{
						action: "list",
					},
				),
				get: label(
					"RemoteTrigger",
					{
						action: "get",
						trigger_id: "t1",
					},
				),
				create: label(
					"RemoteTrigger",
					{
						action: "create",
						body:
						{
							name: "Reminder",
						},
					},
				),
				update: label(
					"RemoteTrigger",
					{
						action: "update",
						trigger_id: "t1",
						body: {},
					},
				),
				run: label(
					"RemoteTrigger",
					{
						action: "run",
						trigger_id: "t1",
					},
				),
			},
		).toStrictEqual(
			{
				list:
				{
					verb: "Listed routines",
				},
				get:
				{
					verb: "Read routine",
				},
				create:
				{
					verb: "Created routine",
				},
				update:
				{
					verb: "Updated routine",
				},
				run:
				{
					verb: "Ran routine",
				},
			},
		);
	});

	it("labels messages, files, notifications, workflows, LSP and MCP resources", () =>
	{
		expect(
			{
				sendUserMessage: label(
					"SendUserMessage",
					{
						message: "Done",
					},
				),
				sendUserFile: label("SendUserFile", SEND_USER_FILE_INPUT),
				push: label(
					"PushNotification",
					{
						message: "PR is green",
						status: "proactive",
					},
				),
				workflow: label(
					"Workflow",
					{
						scriptPath: "/x/wf.js",
					},
				),
				workflowArgs: label(
					"Workflow",
					{
						scriptPath: "/x/wf.js",
						args:
						{
							max: 60,
						},
					},
				),
				workflowScript: label(
					"Workflow",
					{
						script: "export const meta = {name: 'deep-research', phases: []}",
					},
				),
				workflowNamed: label(
					"Workflow",
					{
						name: "triage",
						scriptPath: "/x/wf.js",
					},
				),
				workflowNameless: label(
					"Workflow",
					{
						script: "run()",
					},
				),
				workflowFailed: toolLabel(
					{
						name: "Workflow",
						input:
						{
							scriptPath: "/x/wf.js",
						},
						isError: true,
					},
				),
				workflowStopped: toolLabel(
					{
						name: "Workflow",
						input:
						{
							scriptPath: "/x/wf.js",
						},
						isError: true,
						stopped: true,
					},
				),
				workflowDenied: toolLabel(
					{
						name: "Workflow",
						input:
						{
							scriptPath: "/x/wf.js",
						},
						isError: true,
						denied: true,
					},
				),
				lsp: label(
					"LSP",
					{
						file_path: "src/a.ts",
						line: 1,
						character: 2,
					},
				),
				listResources: label(
					"ListMcpResourcesTool",
					{
						server: "github",
					},
				),
				readResource: label(
					"ReadMcpResourceTool",
					{
						server: "s",
						uri: "u",
					},
				),
				readResourceUrl: label(
					"ReadMcpResourceTool",
					{
						uri: "https://h.example/a/b?token=x#f",
					},
				),
				readResourceRoot: label(
					"ReadMcpResourceTool",
					{
						uri: "https://h.example/",
					},
				),
				readResourceCustomScheme: label(
					"ReadMcpResourceTool",
					{
						uri: "docs://guides/intro?draft=1",
					},
				),
				readResourceUnparsable: label(
					"ReadMcpResourceTool",
					{
						uri: "https://",
					},
				),
				readResourceSecret: label(
					"ReadMcpResourceTool",
					{
						uri: `ghp_${"a1B2".repeat(9)}`,
					},
				),
				readResourcePrivatePath: [
					"file:///home/alice/.claude/projects/example/session.jsonl",
					String.raw`C:\Users\alice\.CLAUDE\projects\example`,
					"~/.claude/agent-memory/notes.md",
					"file:///home/alice/.claude/skills/../projects/example",
					"docs://guides/intro?from=/home/alice/.claude/agent-memory",
					"/mnt/memory/notes.md",
					"/mnt/skills/../memory/notes.md",
					"file:///mnt/.auto-memory/notes.md",
					"C:/Users/ALICE~1/notes.md",
				].map((uri) =>
					label(
						"ReadMcpResourceTool",
						{
							uri,
						},
					),
				),
				readResourcePublicPath: label(
					"ReadMcpResourceTool",
					{
						uri: "file:///home/alice/.claude/skills/example.md",
					},
				),
				readResourceLong: label(
					"ReadMcpResourceTool",
					{
						uri: "a".repeat(201),
					},
				),
				readResourceDir: label("ReadMcpResourceDirTool", {}),
				listResourcesAlias: label(
					"ListMcpResources",
					{
						server: "github",
					},
				),
				readResourceAlias: label(
					"ReadMcpResource",
					{
						uri: "u",
					},
				),
				readResourceDirAlias: label("ReadMcpResourceDir", {}),
			},
		).toStrictEqual(
			{
				sendUserMessage:
				{
					verb: "Sent",
				},
				sendUserFile:
				{
					verb: "Sent",
				},
				push:
				{
					verb: "Sent notification",
				},
				workflow:
				{
					verb: "Ran workflow",
					meta: "wf",
				},
				workflowArgs:
				{
					verb: "Ran workflow",
					meta: "wf",
				},
				workflowScript:
				{
					verb: "Ran workflow",
					meta: "deep-research",
				},
				workflowNamed:
				{
					verb: "Ran workflow",
					meta: "triage",
				},
				workflowNameless:
				{
					verb: "Ran workflow",
				},
				workflowFailed:
				{
					verb: "Ran workflow",
					meta: "wf",
					failedVerb: "Failed to run workflow",
				},
				workflowStopped:
				{
					verb: "Ran workflow",
					meta: "wf",
					failedVerb: "Failed to run workflow",
				},
				workflowDenied:
				{
					verb: "Ran workflow",
					meta: "wf",
					failedVerb: "Failed to run workflow",
				},
				lsp:
				{
					verb: "Inspected code",
				},
				listResources:
				{
					verb: "Listed resources",
					meta: "github",
					metaIsCode: true,
				},
				readResource:
				{
					verb: "Read resource",
					meta: "u",
					metaIsCode: true,
				},
				readResourceUrl:
				{
					verb: "Read resource",
					meta: "https://h.example/a/b",
					metaIsCode: true,
				},
				readResourceRoot:
				{
					verb: "Read resource",
					meta: "https://h.example",
					metaIsCode: true,
				},
				readResourceCustomScheme:
				{
					verb: "Read resource",
					meta: "docs://guides/intro",
					metaIsCode: true,
				},
				readResourceUnparsable:
				{
					verb: "Read resource",
				},
				readResourceSecret:
				{
					verb: "Read resource",
				},
				readResourcePrivatePath: Array.from(
					{
						length: 9,
					},
					() => (
					{
						verb: "Read resource",
					}),
				),
				readResourcePublicPath:
				{
					verb: "Read resource",
					meta: "file:///home/alice/.claude/skills/example.md",
					metaIsCode: true,
				},
				readResourceLong:
				{
					verb: "Read resource",
				},
				readResourceDir:
				{
					verb: "Listed resource folder",
				},
				listResourcesAlias:
				{
					verb: "Listed resources",
					meta: "github",
					metaIsCode: true,
				},
				readResourceAlias:
				{
					verb: "Read resource",
					meta: "u",
					metaIsCode: true,
				},
				readResourceDirAlias:
				{
					verb: "Listed resource folder",
				},
			},
		);
	});
});

describe("running workflow and MCP resource labels", () =>
{
	it("reads the progressive verb and the done row's meta", () =>
	{
		const running = (name: string, input: Record<string, unknown>) =>
			runningToolLabel(
				{
					name,
					input,
				},
			);
		expect(
			{
				workflow: running(
					"Workflow",
					{
						scriptPath: "/x/wf.js",
					},
				),
				listResources: running(
					"ListMcpResourcesTool",
					{
						server: "github",
					},
				),
				readResource: running(
					"ReadMcpResourceTool",
					{
						uri: "u",
					},
				),
				readResourceDir: running("ReadMcpResourceDirTool", {}),
			},
		).toStrictEqual(
			{
				workflow:
				{
					verb: "Running workflow",
					meta: "wf",
				},
				listResources:
				{
					verb: "Listing resources",
					meta: "github",
					metaIsCode: true,
				},
				readResource:
				{
					verb: "Reading resource",
					meta: "u",
					metaIsCode: true,
				},
				readResourceDir:
				{
					verb: "Listing resource folder",
				},
			},
		);
	});
});

describe("misc tool bodies", () =>
{
	it("renders these tools through the KeyValue fallback body", () =>
	{
		const fallback = getToolRenderer("Frobnicate");
		const names = [
			"EnterWorktree",
			"ExitWorktree",
			"ScheduleWakeup",
			"CronList",
			"CronDelete",
			"RemoteTrigger",
			"SendUserFile",
			"SendUserMessage",
			"PushNotification",
			"LSP",
		];
		expect(names.filter((name) => getToolRenderer(name) !== fallback)).toStrictEqual([]);
	});

	it("shows the wakeup params as key/value pairs", () =>
	{
		const call: ClientToolCall =
		{
			id: "tool-wakeup",
			name: "ScheduleWakeup",
			param: "",
			sourceUuid: "uuid-1",
			input: WAKEUP_INPUT,
		};
		const {container} = render(
			createElement(
				FallbackRenderer,
				{
					toolCall: call,
				},
			),
		);
		expect(container.textContent).toContain("reason: Check the PR again");
		expect(container.textContent).toContain("delaySeconds: 1800");
	});
});

describe("misc tool input schemas", () =>
{
	it("accepts the input shapes seen on disk", () =>
	{
		expect(
			{
				enterNamed: toolInputSchemas.EnterWorktree.safeParse(
					{
						name: "blog-draft",
					},
				).success,
				enterPath: toolInputSchemas.EnterWorktree.safeParse(
					{
						path: "/x/app",
					},
				).success,
				enterEmpty: toolInputSchemas.EnterWorktree.safeParse({}).success,
				exit: toolInputSchemas.ExitWorktree.safeParse(
					{
						action: "remove",
						discard_changes: true,
					},
				).success,
				wakeup: toolInputSchemas.ScheduleWakeup.safeParse(WAKEUP_INPUT).success,
				wakeupStop: toolInputSchemas.ScheduleWakeup.safeParse(
					{
						stop: true,
					},
				).success,
				cronDurable: toolInputSchemas.CronCreate.safeParse(
					{
						cron: "43 10 * * *",
						prompt: "Daily sweep",
						durable: true,
						recurring: true,
					},
				).success,
				remoteTrigger: toolInputSchemas.RemoteTrigger.safeParse(
					{
						action: "create",
						body:
						{
							name: "Reminder",
							run_once_at: "2026-09-29T10:00:00Z",
						},
					},
				).success,
				sendUserFile: toolInputSchemas.SendUserFile.safeParse(SEND_USER_FILE_INPUT).success,
				push: toolInputSchemas.PushNotification.safeParse(
					{
						message: "PR is green",
						status: "proactive",
					},
				).success,
				workflowArgsObject: toolInputSchemas.Workflow.safeParse(
					{
						scriptPath: "/x/wf.js",
						args:
						{
							max: 60,
						},
					},
				).success,
				workflowScriptArgs: toolInputSchemas.Workflow.safeParse(
					{
						script: "export const meta = {}",
						args:
						{
							dir: "/d",
							upstreamUrl: "https://claude.ai/code",
						},
					},
				).success,
				workflowArgsString: toolInputSchemas.Workflow.safeParse(
					{
						scriptPath: "/x",
						args: "question",
					},
				).success,
				workflowArgsArray: toolInputSchemas.Workflow.safeParse(
					{
						scriptPath: "/x",
						args: ["a"],
					},
				).success,
				workflowNamed: toolInputSchemas.Workflow.safeParse(
					{
						name: "deep-research",
						args: "q",
					},
				).success,
				workflowIgnored: toolInputSchemas.Workflow.safeParse(
					{
						scriptPath: "/x",
						description: "d",
						title: "t",
					},
				).success,
				workflowResume: toolInputSchemas.Workflow.safeParse(
					{
						scriptPath: "/x/wf.js",
						resumeFromRunId: "wf_1",
					},
				).success,
			},
		).toStrictEqual(
			{
				enterNamed: true,
				enterPath: true,
				enterEmpty: true,
				exit: true,
				wakeup: true,
				wakeupStop: true,
				cronDurable: true,
				remoteTrigger: true,
				sendUserFile: true,
				push: true,
				workflowArgsObject: true,
				workflowScriptArgs: true,
				workflowArgsString: true,
				workflowArgsArray: true,
				workflowNamed: true,
				workflowIgnored: true,
				workflowResume: true,
			},
		);
	});

	it("rejects unknown keys and actions", () =>
	{
		expect(
			{
				exitAction: toolInputSchemas.ExitWorktree.safeParse(
					{
						action: "delete",
					},
				).success,
				wakeup: toolInputSchemas.ScheduleWakeup.safeParse(
					{
						...WAKEUP_INPUT,
						extra: 1,
					},
				).success,
				remoteTriggerAction: toolInputSchemas.RemoteTrigger.safeParse(
					{
						action: "delete",
					},
				).success,
				sendUserFile: toolInputSchemas.SendUserFile.safeParse(
					{
						...SEND_USER_FILE_INPUT,
						extra: 1,
					},
				).success,
				push: toolInputSchemas.PushNotification.safeParse(
					{
						message: "x",
						extra: 1,
					},
				).success,
				workflow: toolInputSchemas.Workflow.safeParse(
					{
						scriptPath: "/x",
						extra: 1,
					},
				).success,
				workflowArgsUndefinedFn: toolInputSchemas.Workflow.safeParse(
					{
						scriptPath: "/x",
						args: () => 1,
					},
				).success,
			},
		).toStrictEqual(
			{
				exitAction: false,
				wakeup: false,
				remoteTriggerAction: false,
				sendUserFile: false,
				push: false,
				workflow: false,
				workflowArgsUndefinedFn: false,
			},
		);
	});
});
