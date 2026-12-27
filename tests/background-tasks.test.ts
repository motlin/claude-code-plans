import {describe, expect, it} from "vite-plus/test";

import
{
	backgroundTaskStatus,
	backgroundTasksFacts,
	extractBackgroundTasks,
	groupBackgroundTasks,
	launchedBackgroundTasks,
	runningDismissedIds,
	withoutDismissed,
	type BackgroundTask,
	type TeammateCandidate,
} from "../src/lib/background-tasks";
import type {JsonValue} from "../src/lib/hook-events";
import {mergeSidechainTasks, SidechainTasksSchema} from "../src/lib/sidechain-tasks";

type TranscriptRecord = Record<string, JsonValue>;

const SESSION = "5e5510a0-0000-4000-8000-00000000fab1";

function toolUse(id: string, name: string, input: Record<string, JsonValue>, timestamp: string): TranscriptRecord
{
	return {
		type: "assistant",
		sessionId: SESSION,
		timestamp,
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id,
					name,
					input,
				},
			],
		},
	};
}

function toolResult(toolUseId: string, content: string, toolUseResult: JsonValue, timestamp: string): TranscriptRecord
{
	return {
		type: "user",
		sessionId: SESSION,
		timestamp,
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: toolUseId,
					content,
					is_error: false,
				},
			],
		},
		toolUseResult,
	};
}

function notification(body: string, timestamp: string): TranscriptRecord
{
	return {
		type: "user",
		sessionId: SESSION,
		timestamp,
		origin:
		{
			kind: "task-notification",
		},
		message:
		{
			role: "user",
			content: `<task-notification>\n${body}\n</task-notification>`,
		},
	};
}

/** A background build, its completion notice and a TaskOutput read of it. */
const BASH_RECORDS: TranscriptRecord[] = [
	toolUse(
		"toolu_bash_build",
		"Bash",
		{
			command: "pnpm build",
			description: "Build the fabricated app",
			run_in_background: true,
		},
		"2026-09-28T10:00:00.000Z",
	),
	toolResult(
		"toolu_bash_build",
		"Command running in background with ID: bfab1build. Output is being written to: /tmp/fab/bfab1build.output.",
		{
			stdout: "",
			stderr: "",
			interrupted: false,
			backgroundTaskId: "bfab1build",
		},
		"2026-09-28T10:00:01.000Z",
	),
	toolUse(
		"toolu_read_build",
		"TaskOutput",
		{
			task_id: "bfab1build",
		},
		"2026-09-28T10:00:30.000Z",
	),
	toolResult(
		"toolu_read_build",
		"<retrieval_status>success</retrieval_status>\n\n<task_id>bfab1build</task_id>\n\n<task_type>local_bash</task_type>\n\n<status>completed</status>\n\n<exit_code>0</exit_code>\n\n<output>\nvite v8 building for production...\nbuilt in 1.2s\n</output>",
		null,
		"2026-09-28T10:00:31.000Z",
	),
	notification(
		[
			"<task-id>bfab1build</task-id>",
			"<tool-use-id>toolu_bash_build</tool-use-id>",
			"<output-file>/tmp/fab/bfab1build.output</output-file>",
			"<status>completed</status>",
			'<summary>Background command "Build the fabricated app" completed (exit code 0)</summary>',
		].join("\n"),
		"2026-09-28T10:00:32.000Z",
	),
];

/** A Monitor watch that has streamed one event and not yet ended. */
const MONITOR_RECORDS: TranscriptRecord[] = [
	toolUse(
		"toolu_monitor_ci",
		"Monitor",
		{
			command: "gh pr checks 42 --watch",
			description: "Fabricated PR #42 CI checks",
		},
		"2026-09-28T10:01:00.000Z",
	),
	toolResult(
		"toolu_monitor_ci",
		"Monitor started (task bfab1watch, expires in 30m unless the source ends first).",
		{
			taskId: "bfab1watch",
			timeoutMs: 1800000,
			persistent: false,
		},
		"2026-09-28T10:01:01.000Z",
	),
	notification(
		[
			"<task-id>bfab1watch</task-id>",
			'<summary>Monitor event: "Fabricated PR #42 CI checks"</summary>',
			"<event>lint pass</event>",
		].join("\n"),
		"2026-09-28T10:01:30.000Z",
	),
];

/** A background agent that was launched and has not notified yet. */
const AGENT_RECORDS: TranscriptRecord[] = [
	toolUse(
		"toolu_agent_review",
		"Agent",
		{
			description: "Review the fabricated diff",
			prompt: "Review it",
			subagent_type: "general-purpose",
			run_in_background: true,
		},
		"2026-09-28T10:02:00.000Z",
	),
	toolResult(
		"toolu_agent_review",
		"Async agent launched successfully.\nagentId: afab1review (internal ID)",
		{
			isAsync: true,
			status: "async_launched",
			agentId: "afab1review",
		},
		"2026-09-28T10:02:01.000Z",
	),
];

function task(overrides: Partial<BackgroundTask> & Pick<BackgroundTask, "id">): BackgroundTask
{
	return {
		parentTaskId: null,
		toolUseId: null,
		kind: "bash",
		description: "",
		command: null,
		status: "running",
		output: null,
		summary: null,
		outputFile: null,
		startedAt: null,
		stopsAt: null,
		completedAt: null,
		durationMs: null,
		...overrides,
	};
}

const BUILD_TASK = task(
	{
		id: "bfab1build",
		toolUseId: "toolu_bash_build",
		description: "Build the fabricated app",
		command: "pnpm build",
		status: "completed",
		output: "vite v8 building for production...\nbuilt in 1.2s",
		summary: 'Background command "Build the fabricated app" completed (exit code 0)',
		outputFile: "/tmp/fab/bfab1build.output",
		startedAt: "2026-09-28T10:00:00.000Z",
		completedAt: "2026-09-28T10:00:32.000Z",
	},
);

const WATCH_TASK = task(
	{
		id: "bfab1watch",
		toolUseId: "toolu_monitor_ci",
		kind: "monitor",
		description: "Fabricated PR #42 CI checks",
		command: "gh pr checks 42 --watch",
		output: "lint pass",
		summary: 'Monitor event: "Fabricated PR #42 CI checks"',
		startedAt: "2026-09-28T10:01:00.000Z",
		stopsAt: Date.parse("2026-09-28T10:01:01.000Z") + 1800000,
	},
);

const REVIEW_TASK = task(
	{
		id: "afab1review",
		toolUseId: "toolu_agent_review",
		kind: "agent",
		description: "Review the fabricated diff",
		startedAt: "2026-09-28T10:02:00.000Z",
	},
);

describe("extractBackgroundTasks", () =>
{
	it("finishes a background bash from its task-notification and keeps its TaskOutput", () =>
	{
		expect(
			extractBackgroundTasks(
				BASH_RECORDS,
				{
					sessionActive: true,
				},
			),
		).toStrictEqual(
			{
				running: [],
				finished: [BUILD_TASK],
			},
		);
	});

	it("keeps a Monitor watch running and collects its events as output", () =>
	{
		expect(
			extractBackgroundTasks(
				MONITOR_RECORDS,
				{
					sessionActive: true,
				},
			),
		).toStrictEqual(
			{
				running: [WATCH_TASK],
				finished: [],
			},
		);

		const stopsAt = (toolName: string, result: JsonValue, resultTimestamp: string | undefined) =>
			extractBackgroundTasks(
				[
					toolUse(
						"toolu_limit",
						toolName,
						{
							command: "./watch.sh",
							run_in_background: true,
						},
						"2026-09-28T10:01:00.000Z",
					),
					{
						...toolResult("toolu_limit", "Started", result, "2026-09-28T10:01:01.000Z"),
						timestamp: resultTimestamp,
					},
				],
				{
					sessionActive: true,
				},
			).running.map((running) => running.stopsAt);
		const at = "2026-09-28T10:01:01.000Z";
		expect(
			{
				noTimeout: stopsAt(
					"Monitor",
					{
						taskId: "bfab1limit",
					},
					at,
				),
				zeroTimeout: stopsAt(
					"Monitor",
					{
						taskId: "bfab1limit",
						timeoutMs: 0,
					},
					at,
				),
				backgroundBash: stopsAt(
					"Bash",
					{
						backgroundTaskId: "bfab1limit",
						timeoutMs: 1000,
					},
					at,
				),
				undatedResult: stopsAt(
					"Monitor",
					{
						taskId: "bfab1limit",
						timeoutMs: 1000,
					},
					undefined,
				),
			},
		).toStrictEqual(
			{
				noTimeout: [null],
				zeroTimeout: [null],
				backgroundBash: [null],
				undatedResult: [Date.parse("2026-09-28T10:01:01.000Z")],
			},
		);
	});

	it("lists a launched background agent as running until it notifies, and maps each launching call to its task", () =>
	{
		const groups = extractBackgroundTasks(
			[...BASH_RECORDS, ...MONITOR_RECORDS, ...AGENT_RECORDS],
			{
				sessionActive: true,
			},
		);
		expect(
			{
				groups,
				launched: launchedBackgroundTasks(
					{
						...groups,
						finished: [
							...groups.finished,
							{
								...BUILD_TASK,
								id: "no-launching-call",
								toolUseId: null,
							},
						],
					},
				),
			},
		).toStrictEqual(
			{
				groups:
				{
					running: [WATCH_TASK, REVIEW_TASK],
					finished: [BUILD_TASK],
				},
				launched: new Map(
					[WATCH_TASK, REVIEW_TASK, BUILD_TASK].map(({toolUseId, id, status}) => [
						toolUseId,
						{
							id,
							status,
						},
					]),
				),
			},
		);
	});

	it("lists the tasks a background agent launched under that agent, settled by either transcript or by the agent's end, listed or not", () =>
	{
		const launch = (id: string, taskId: string, at: string, tool = "Bash"): TranscriptRecord[] => [
			toolUse(
				id,
				tool,
				{
					command: `./${taskId}.sh`,
					description: `Run ${taskId}`,
					run_in_background: true,
				},
				at,
			),
			toolResult(id, `Command running in background with ID: ${taskId}`, null, at),
		];
		const notice = (taskId: string, toolUseId: string): string =>
			[
				`<task-id>${taskId}</task-id>`,
				`<tool-use-id>${toolUseId}</tool-use-id>`,
				"<status>completed</status>",
				`<summary>Background command "Run ${taskId}" completed (exit code 0)</summary>`,
			].join("\n");
		const child = (id: string, toolUseId: string, startedAt: string): BackgroundTask =>
			task(
				{
					id,
					parentTaskId: "afab1review",
					toolUseId,
					description: `Run ${id}`,
					command: `./${id}.sh`,
					startedAt,
				},
			);
		const enveloped = notification(notice("b1", "toolu_b1"), "2026-09-28T10:03:30.000Z");
		const launchedTasks = mergeSidechainTasks([
			{
				agentTaskId: "afab1review",
				records: [
					...launch("toolu_b1", "b1", "2026-09-28T10:03:00.000Z"),
					...launch("toolu_b2", "b2", "2026-09-28T10:03:01.000Z"),
					...launch("toolu_b3", "b3", "2026-09-28T10:03:02.000Z", "PowerShell"),
					// The CLI wraps a notification that wakes an agent in a notice that it is not user input.
					{
						...enveloped,
						message:
						{
							role: "user",
							content: `[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated background-task event.\n\n<task-notification>\n${notice("b1", "toolu_b1")}\n</task-notification>`,
						},
					},
				],
			},
		]);
		// The index stores them as JSON.
		const sidechainTasks = SidechainTasksSchema.parse(JSON.parse(JSON.stringify(launchedTasks)));
		const settledChild = (
			id: string,
			toolUseId: string,
			startedAt: string,
			completedAt: string,
		): BackgroundTask => (
		{
			...child(id, toolUseId, startedAt),
			status: "completed",
			summary: `Background command "Run ${id}" completed (exit code 0)`,
			completedAt,
		});
		const b1 = settledChild("b1", "toolu_b1", "2026-09-28T10:03:00.000Z", "2026-09-28T10:03:30.000Z");
		const b2 = settledChild("b2", "toolu_b2", "2026-09-28T10:03:01.000Z", "2026-09-28T10:04:00.000Z");
		const b3: BackgroundTask =
		{
			...child("b3", "toolu_b3", "2026-09-28T10:03:02.000Z"),
			shell: "powershell",
		};
		const records = [...AGENT_RECORDS, notification(notice("b2", "toolu_b2"), "2026-09-28T10:04:00.000Z")];
		const live =
		{
			sessionActive: true,
			sidechainTasks,
		};
		const agentEnd = notification(
			"<task-id>afab1review</task-id>\n<status>completed</status>",
			"2026-09-28T10:05:00.000Z",
		);
		// An agent launched before the loaded transcript, or by a workflow, is only in the session's subagents.
		const unlisted = (agent: Partial<TeammateCandidate>, processStartedAt: number | null = null) =>
			extractBackgroundTasks(
				[],
				{
					...live,
					processStartedAt,
					teammates: [
						{
							id: "agent-afab1review",
							description: null,
							startedAt: "2026-09-28T10:02:00.000Z",
							...agent,
						},
					],
				},
			);
		const b2Unsettled = child("b2", "toolu_b2", "2026-09-28T10:03:01.000Z");
		const stoppedAt = (childTask: BackgroundTask, completedAt: string): BackgroundTask => (
		{
			...childTask,
			status: "stopped",
			completedAt,
		});

		expect(
			{
				agentRunning: extractBackgroundTasks(records, live),
				agentEnded: extractBackgroundTasks([...records, agentEnd], live),
				unlistedRunning: unlisted({}),
				unlistedEnded: unlisted(
					{
						endedAt: "2026-09-28T10:05:00.000Z",
					},
				),
				// It launched b3 after a message woke it again.
				unlistedResumed: unlisted(
					{
						endedAt: "2026-09-28T10:03:01.500Z",
					},
				),
				teammateOfEarlierProcess: unlisted(
					{
						taskKind: "in_process_teammate",
					},
					Date.parse("2026-09-28T11:00:00.000Z"),
				),
			},
		).toStrictEqual(
			{
				agentRunning:
				{
					running: [REVIEW_TASK, b3],
					finished: [b2, b1],
				},
				agentEnded:
				{
					running: [],
					finished: [
						{
							...b3,
							status: "stopped",
							completedAt: "2026-09-28T10:05:00.000Z",
						},
						{
							...REVIEW_TASK,
							status: "completed",
							completedAt: "2026-09-28T10:05:00.000Z",
						},
						b2,
						b1,
					],
				},
				unlistedRunning:
				{
					running: [b2Unsettled, b3],
					finished: [b1],
				},
				unlistedEnded:
				{
					running: [],
					finished: [
						stoppedAt(b3, "2026-09-28T10:05:00.000Z"),
						stoppedAt(b2Unsettled, "2026-09-28T10:05:00.000Z"),
						b1,
					],
				},
				unlistedResumed:
				{
					running: [b3],
					finished: [b1, stoppedAt(b2Unsettled, "2026-09-28T10:03:01.500Z")],
				},
				teammateOfEarlierProcess:
				{
					running: [],
					finished: [
						stoppedAt(b3, "2026-09-28T11:00:00.000Z"),
						stoppedAt(b2Unsettled, "2026-09-28T11:00:00.000Z"),
						b1,
					],
				},
			},
		);
	});

	it("finishes an agent from a failed notification with its result as output", () =>
	{
		const failed = notification(
			[
				"<task-id>afab1review</task-id>",
				"<tool-use-id>toolu_agent_review</tool-use-id>",
				"<status>failed</status>",
				'<summary>Agent "Review the fabricated diff" failed: stalled</summary>',
				"<result>Partial review of the fabricated diff.</result>",
			].join("\n"),
			"2026-09-28T10:05:00.000Z",
		);
		expect(
			extractBackgroundTasks(
				[...AGENT_RECORDS, failed],
				{
					sessionActive: true,
				},
			),
		).toStrictEqual(
			{
				running: [],
				finished: [
					{
						...REVIEW_TASK,
						status: "failed",
						output: "Partial review of the fabricated diff.",
						summary: 'Agent "Review the fabricated diff" failed: stalled',
						completedAt: "2026-09-28T10:05:00.000Z",
					},
				],
			},
		);
	});

	it("adds running subagents and hook background tasks the transcript window lacks", () =>
	{
		expect(
			extractBackgroundTasks(
				BASH_RECORDS,
				{
					sessionActive: true,
					runningSubagents: [
						{
							key: "toolu_agent_sync",
							sessionId: SESSION,
							agentType: "Explore",
							agentId: "",
							description: "Explore the fabricated repo",
						},
					],
					hookTasks: [
						{
							id: "bfab1serve",
							type: "local_bash",
							status: "running",
							description: "Serve the fabricated app",
							command: "pnpm dev",
						},
						{
							id: "bfab1build",
							type: "local_bash",
							status: "running",
							description: "Build the fabricated app",
							command: "pnpm build",
						},
					],
				},
			),
		).toStrictEqual(
			{
				running: [
					task(
						{
							id: "toolu_agent_sync",
							toolUseId: "toolu_agent_sync",
							kind: "agent",
							description: "Explore the fabricated repo",
						},
					),
					task(
						{
							id: "bfab1serve",
							description: "Serve the fabricated app",
							command: "pnpm dev",
						},
					),
				],
				finished: [BUILD_TASK],
			},
		);
	});

	it("shows transcript tasks still unfinished in an inactive session as stopped", () =>
	{
		expect(
			extractBackgroundTasks(
				[...MONITOR_RECORDS, ...AGENT_RECORDS],
				{
					sessionActive: false,
				},
			),
		).toStrictEqual(
			{
				running: [],
				finished: [
					{
						...REVIEW_TASK,
						status: "stopped",
					},
					{
						...WATCH_TASK,
						status: "stopped",
					},
				],
			},
		);
	});

	it("records the output file a background command's launch result names while it runs", () =>
	{
		expect(
			extractBackgroundTasks(
				BASH_RECORDS.slice(0, 2),
				{
					sessionActive: true,
				},
			),
		).toStrictEqual(
			{
				running: [
					task(
						{
							id: "bfab1build",
							toolUseId: "toolu_bash_build",
							description: "Build the fabricated app",
							command: "pnpm build",
							outputFile: "/tmp/fab/bfab1build.output",
							startedAt: "2026-09-28T10:00:00.000Z",
						},
					),
				],
				finished: [],
			},
		);
	});

	it("records the notification's output file for a command whose launch result named none", () =>
	{
		const records = [
			BASH_RECORDS[0]!,
			toolResult(
				"toolu_bash_build",
				"Command running in background with ID: bfab1build.",
				{
					backgroundTaskId: "bfab1build",
				},
				"2026-09-28T10:00:01.000Z",
			),
			notification(
				[
					"<task-id>bfab1build</task-id>",
					"<tool-use-id>toolu_bash_build</tool-use-id>",
					"<output-file>/tmp/fab/a&gt;b&amp;c.output</output-file>",
					"<status>completed</status>",
					'<summary>Background command "pnpm build 2&gt;&amp;1 | tail" completed (exit code 0)</summary>',
					"<result>&lt;built&gt; &amp;amp;gt;</result>",
				].join("\n"),
				"2026-09-28T10:00:32.000Z",
			),
		];
		expect(
			extractBackgroundTasks(
				records,
				{
					sessionActive: true,
				},
			),
		).toStrictEqual(
			{
				running: [],
				finished: [
					{
						...BUILD_TASK,
						output: "<built> &amp;gt;",
						summary: 'Background command "pnpm build 2>&1 | tail" completed (exit code 0)',
						outputFile: "/tmp/fab/a>b&c.output",
					},
				],
			},
		);
	});

	it("never records an agent's output file, whose .output is its JSONL transcript, and keeps its result", () =>
	{
		const done = notification(
			[
				"<task-id>afab1review</task-id>",
				"<tool-use-id>toolu_agent_review</tool-use-id>",
				"<output-file>/tmp/fab/afab1review.output</output-file>",
				"<status>completed</status>",
				'<summary>Agent "Review the fabricated diff" finished</summary>',
				"<result>The fabricated diff looks good.</result>",
			].join("\n"),
			"2026-09-28T10:05:00.000Z",
		);
		expect(
			extractBackgroundTasks(
				[...AGENT_RECORDS, done],
				{
					sessionActive: true,
				},
			),
		).toStrictEqual(
			{
				running: [],
				finished: [
					{
						...REVIEW_TASK,
						status: "completed",
						output: "The fabricated diff looks good.",
						summary: 'Agent "Review the fabricated diff" finished',
						completedAt: "2026-09-28T10:05:00.000Z",
					},
				],
			},
		);
	});

	it("lists a Workflow launch as a workflow task under its harness task id, settled by its notification or a TaskStop", () =>
	{
		const launch = (id: string, taskId: string, name: string, at: string): TranscriptRecord[] => [
			toolUse(
				id,
				"Workflow",
				{
					scriptPath: `/fab/${name}.js`,
					description: `Run ${name}`,
				},
				at,
			),
			toolResult(
				id,
				`Workflow launched in background. Task ID: ${taskId}`,
				{
					status: "async_launched",
					taskId,
					taskType: "local_workflow",
					workflowName: name,
					runId: `wf_${taskId}`,
					summary: `Run ${name}`,
					transcriptDir: "/fab/transcripts",
					scriptPath: `/fab/${name}.js`,
				},
				at,
			),
		];
		const records = [
			...launch("toolu_wf_done", "wfab1done", "fab-done", "2026-09-28T10:00:00.000Z"),
			...launch("toolu_wf_live", "wfab1live", "fab-live", "2026-09-28T10:01:00.000Z"),
			...launch("toolu_wf_stop", "wfab1stop", "fab-stop", "2026-09-28T10:02:00.000Z"),
			notification(
				[
					"<task-id>wfab1done</task-id>",
					"<tool-use-id>toolu_wf_done</tool-use-id>",
					"<task-type>local_workflow</task-type>",
					"<status>completed</status>",
					'<summary>Workflow "fab-done" completed</summary>',
				].join("\n"),
				"2026-09-28T10:03:00.000Z",
			),
			toolUse(
				"toolu_stop",
				"TaskStop",
				{
					task_id: "wfab1stop",
				},
				"2026-09-28T10:04:00.000Z",
			),
			toolResult(
				"toolu_stop",
				"Stopped",
				{
					message: "Stopped",
				},
				"2026-09-28T10:04:01.000Z",
			),
		];
		const workflow = (
			id: string,
			toolUseId: string,
			name: string,
			at: string,
			status: BackgroundTask["status"],
			completedAt: string | null = null,
		) => (
		{
			id,
			parentTaskId: null,
			toolUseId,
			kind: "workflow" as const,
			description: name,
			command: null,
			status,
			output: null,
			summary: status === "completed" ? `Workflow "${name}" completed` : null,
			outputFile: null,
			startedAt: at,
			stopsAt: null,
			completedAt,
			durationMs: null,
		});
		expect(
			extractBackgroundTasks(
				records,
				{
					sessionActive: true,
				},
			),
		).toStrictEqual(
			{
				running: [workflow("wfab1live", "toolu_wf_live", "fab-live", "2026-09-28T10:01:00.000Z", "running")],
				finished: [
					workflow(
						"wfab1stop",
						"toolu_wf_stop",
						"fab-stop",
						"2026-09-28T10:02:00.000Z",
						"stopped",
						"2026-09-28T10:04:01.000Z",
					),
					workflow(
						"wfab1done",
						"toolu_wf_done",
						"fab-done",
						"2026-09-28T10:00:00.000Z",
						"completed",
						"2026-09-28T10:03:00.000Z",
					),
				],
			},
		);
	});

	it.each(["KillShell", "KillBash"])(
		"times a settled task, one %s stopped too: the settling record's timestamp and the notification's duration_ms",
		(stopper) =>
		{
			const records: TranscriptRecord[] = [
				toolUse(
					"toolu_bash_test",
					"Bash",
					{
						command: "pnpm test",
						description: "Test the fabricated app",
						run_in_background: true,
					},
					"2026-09-28T10:00:00.000Z",
				),
				toolResult(
					"toolu_bash_test",
					"Command running in background with ID: bfab1test.",
					{
						backgroundTaskId: "bfab1test",
					},
					"2026-09-28T10:00:01.000Z",
				),
				notification(
					[
						"<task-id>bfab1test</task-id>",
						"<tool-use-id>toolu_bash_test</tool-use-id>",
						"<status>completed</status>",
						'<summary>Background command "Test the fabricated app" completed (exit code 0)</summary>',
						"<usage><duration_ms>8123</duration_ms></usage>",
					].join("\n"),
					"2026-09-28T10:00:08.000Z",
				),
				toolUse(
					"toolu_bash_tail",
					"Bash",
					{
						command: "tail -f log",
						description: "Tail the fabricated log",
						run_in_background: true,
					},
					"2026-09-28T10:01:00.000Z",
				),
				toolResult(
					"toolu_bash_tail",
					"Command running in background with ID: bfab1tail.",
					{
						backgroundTaskId: "bfab1tail",
					},
					"2026-09-28T10:01:01.000Z",
				),
				toolUse(
					"toolu_kill_tail",
					stopper,
					{
						shell_id: "bfab1tail",
					},
					"2026-09-28T10:02:00.000Z",
				),
				toolResult("toolu_kill_tail", "Successfully killed shell: bfab1tail", null, "2026-09-28T10:02:01.000Z"),
			];
			expect(
				extractBackgroundTasks(
					records,
					{
						sessionActive: true,
					},
				),
			).toStrictEqual(
				{
					running: [],
					finished: [
						task(
							{
								id: "bfab1tail",
								toolUseId: "toolu_bash_tail",
								description: "Tail the fabricated log",
								command: "tail -f log",
								status: "stopped",
								startedAt: "2026-09-28T10:01:00.000Z",
								completedAt: "2026-09-28T10:02:01.000Z",
							},
						),
						task(
							{
								id: "bfab1test",
								toolUseId: "toolu_bash_test",
								description: "Test the fabricated app",
								command: "pnpm test",
								status: "completed",
								summary: 'Background command "Test the fabricated app" completed (exit code 0)',
								startedAt: "2026-09-28T10:00:00.000Z",
								completedAt: "2026-09-28T10:00:08.000Z",
								durationMs: 8123,
							},
						),
					],
				},
			);
		},
	);

	it("ignores api-request-blob copies of a launch, before or after its notification, so they never fork the task", () =>
	{
		const launch = toolUse(
			"toolu_bash_blob",
			"Bash",
			{
				command: "pnpm test",
				description: "Test the fabricated app",
				run_in_background: true,
			},
			"2026-09-28T10:00:00.000Z",
		);
		const {timestamp: _timestamp, ...untimed} = launch;
		const blob: TranscriptRecord =
		{
			...untimed,
			type: "api-request-blob",
			hash: "fab1blobhash",
		};
		const launched = toolResult(
			"toolu_bash_blob",
			"Command running in background with ID: bfab1blob.",
			{
				backgroundTaskId: "bfab1blob",
			},
			"2026-09-28T10:00:01.000Z",
		);
		const done = notification(
			[
				"<task-id>bfab1blob</task-id>",
				"<tool-use-id>toolu_bash_blob</tool-use-id>",
				"<status>completed</status>",
				'<summary>Background command "Test the fabricated app" completed (exit code 0)</summary>',
			].join("\n"),
			"2026-09-28T10:00:08.000Z",
		);
		const expected =
		{
			running: [],
			finished: [
				task(
					{
						id: "bfab1blob",
						toolUseId: "toolu_bash_blob",
						description: "Test the fabricated app",
						command: "pnpm test",
						status: "completed",
						summary: 'Background command "Test the fabricated app" completed (exit code 0)',
						startedAt: "2026-09-28T10:00:00.000Z",
						completedAt: "2026-09-28T10:00:08.000Z",
					},
				),
			],
		};
		for (const records of [
			[launch, launched, blob, done],
			[launch, launched, done, blob],
		])
		{
			expect(
				extractBackgroundTasks(
					records,
					{
						sessionActive: true,
					},
				),
			).toStrictEqual(expected);
		}
	});

	it.each([
		{
			tool: "Bash",
			shell: {},
		},
		{
			tool: "PowerShell",
			shell:
			{
				shell: "powershell",
			},
		},
	] as const)(
		"lists a $tool command launched in the background, or moved there by its time limit or to deliver a message, until its notice",
		({tool, shell}) =>
		{
			const timedOut = [
				toolUse(
					"toolu_slow",
					tool,
					{
						command: "./slow.sh",
						description: "Run the slow script",
						timeout: 120000,
					},
					"2026-09-28T10:00:00.000Z",
				),
				toolResult(
					"toolu_slow",
					"step 1\nCommand did not complete within its 120s timeout and was moved to the background (ID: bslow1). Output is being written to: /tmp/fab/tasks/bslow1.output. You will be notified when it completes.",
					{
						stdout: "step 1",
						stderr: "",
						interrupted: false,
						backgroundTaskId: "bslow1",
						timedOutAfterMs: 120000,
					},
					"2026-09-28T10:02:00.000Z",
				),
			];
			const forMessage = [
				toolUse(
					"toolu_watch",
					tool,
					{
						command: "./watch.sh",
					},
					"2026-09-28T10:03:00.000Z",
				),
				toolResult(
					"toolu_watch",
					"Command was moved to the background (ID: bwatch1) so that a message that arrived while it was running can reach you; it was not interrupted. Output is being written to: /tmp/fab/tasks/bwatch1.output. You will be notified when it completes.",
					{
						stdout: "",
						stderr: "",
						interrupted: false,
						backgroundTaskId: "bwatch1",
						backgroundOutputPath: "/tmp/fab/tasks/bwatch1.output",
						backgroundedToDeliverMessage: true,
					},
					"2026-09-28T10:03:05.000Z",
				),
			];
			const launched = [
				toolUse(
					"toolu_serve",
					tool,
					{
						command: "./serve.sh",
						description: "Serve the fabricated app",
						run_in_background: true,
					},
					"2026-09-28T10:03:30.000Z",
				),
			];
			const notices = [
				notification(
					"<task-id>bslow1</task-id>\n<tool-use-id>toolu_slow</tool-use-id>\n<status>completed</status>",
					"2026-09-28T10:04:00.000Z",
				),
				notification(
					"<task-id>bwatch1</task-id>\n<tool-use-id>toolu_watch</tool-use-id>\n<status>failed</status>",
					"2026-09-28T10:05:00.000Z",
				),
			];
			const slow = task(
				{
					id: "bslow1",
					toolUseId: "toolu_slow",
					description: "Run the slow script",
					command: "./slow.sh",
					...shell,
					outputFile: "/tmp/fab/tasks/bslow1.output",
					startedAt: "2026-09-28T10:00:00.000Z",
				},
			);
			const watch = task(
				{
					id: "bwatch1",
					toolUseId: "toolu_watch",
					description: "./watch.sh",
					command: "./watch.sh",
					...shell,
					outputFile: "/tmp/fab/tasks/bwatch1.output",
					startedAt: "2026-09-28T10:03:00.000Z",
				},
			);
			const serve = task(
				{
					id: "toolu_serve",
					toolUseId: "toolu_serve",
					description: "Serve the fabricated app",
					command: "./serve.sh",
					...shell,
					startedAt: "2026-09-28T10:03:30.000Z",
				},
			);
			const live =
			{
				sessionActive: true,
			};

			expect(
				{
					moved: extractBackgroundTasks([...timedOut, ...forMessage, ...launched], live),
					ended: extractBackgroundTasks([...timedOut, ...forMessage, ...launched, ...notices], live),
				},
			).toStrictEqual(
				{
					moved:
					{
						running: [slow, watch, serve],
						finished: [],
					},
					ended:
					{
						running: [serve],
						finished: [
							{
								...watch,
								status: "failed",
								completedAt: "2026-09-28T10:05:00.000Z",
							},
							{
								...slow,
								status: "completed",
								completedAt: "2026-09-28T10:04:00.000Z",
							},
						],
					},
				},
			);
		},
	);

	it("ignores foreground bash calls", () =>
	{
		expect(
			extractBackgroundTasks(
				[
					toolUse(
						"toolu_fg",
						"Bash",
						{
							command: "ls",
						},
						"2026-09-28T10:00:00.000Z",
					),
					toolResult(
						"toolu_fg",
						"README.md",
						{
							stdout: "README.md",
						},
						"2026-09-28T10:00:01.000Z",
					),
				],
				{
					sessionActive: true,
				},
			),
		).toStrictEqual(
			{
				running: [],
				finished: [],
			},
		);
	});
});

describe("groupBackgroundTasks", () =>
{
	it("splits running from finished, newest finished first", () =>
	{
		const first = task(
			{
				id: "a",
				status: "completed",
			},
		);
		const second = task(
			{
				id: "b",
				status: "stopped",
			},
		);
		const live = task(
			{
				id: "c",
			},
		);
		expect(groupBackgroundTasks([first, live, second])).toStrictEqual(
			{
				running: [live],
				finished: [second, first],
			},
		);
	});

	it("lists running tasks by start, oldest first and unknown starts last, and finished ones by completion, newest first", () =>
	{
		const late = task(
			{
				id: "late",
				startedAt: "2026-09-28T10:05:00.000Z",
			},
		);
		const early = task(
			{
				id: "early",
				startedAt: "2026-09-28T10:01:00.000Z",
			},
		);
		const unknown = task(
			{
				id: "unknown",
			},
		);
		const tenOh5 = task(
			{
				id: "ten-oh-five",
				status: "completed",
				completedAt: "2026-09-28T10:05:00.000Z",
			},
		);
		const ten = task(
			{
				id: "ten",
				status: "completed",
				completedAt: "2026-09-28T10:00:00.000Z",
			},
		);
		const untimed = task(
			{
				id: "untimed",
				status: "stopped",
			},
		);
		expect(groupBackgroundTasks([unknown, late, early, untimed, tenOh5, ten])).toStrictEqual(
			{
				running: [early, late, unknown],
				finished: [tenOh5, ten, untimed],
			},
		);
	});
});

describe("backgroundTaskStatus", () =>
{
	const NOW = Date.parse("2026-09-28T10:01:05.000Z");

	it("is upstream's status column: Failed, Stopped, a live elapsed clock, or the finished duration", () =>
	{
		expect([
			backgroundTaskStatus(
				task(
					{
						id: "running",
						startedAt: "2026-09-28T10:00:00.000Z",
					},
				),
				NOW,
			),
			backgroundTaskStatus(
				task(
					{
						id: "running-untimed",
					},
				),
				NOW,
			),
			backgroundTaskStatus(
				task(
					{
						id: "failed",
						status: "failed",
						durationMs: 8000,
					},
				),
				NOW,
			),
			backgroundTaskStatus(
				task(
					{
						id: "stopped",
						status: "stopped",
					},
				),
				NOW,
			),
			backgroundTaskStatus(
				task(
					{
						id: "done",
						status: "completed",
						durationMs: 8000,
					},
				),
				NOW,
			),
			backgroundTaskStatus(
				task(
					{
						id: "done-bash",
						status: "completed",
						startedAt: "2026-09-28T10:00:00.000Z",
						completedAt: "2026-09-28T10:00:42.000Z",
					},
				),
				NOW,
			),
			backgroundTaskStatus(
				task(
					{
						id: "done-agent",
						kind: "agent",
						status: "completed",
						startedAt: "2026-09-28T10:00:00.000Z",
						completedAt: "2026-09-28T10:00:42.000Z",
					},
				),
				NOW,
			),
		]).toStrictEqual([
			{
				tone: "plain",
				text: "1m 05s",
				hideNarrow: true,
			},
			null,
			{
				tone: "danger",
				text: "Failed",
				hideNarrow: false,
			},
			{
				tone: "plain",
				text: "Stopped",
				hideNarrow: false,
			},
			{
				tone: "plain",
				text: "8s",
				hideNarrow: true,
			},
			{
				tone: "plain",
				text: "42s",
				hideNarrow: true,
			},
			null,
		]);
	});
});

describe("backgroundTasksFacts", () =>
{
	it("counts the pane's rows, running tasks and loops, with subagents keeping it available", () =>
	{
		const groups =
		{
			running: [WATCH_TASK],
			finished: [BUILD_TASK],
		};
		expect([
			backgroundTasksFacts(groups, 0, 2),
			backgroundTasksFacts(
				{
					running: [],
					finished: [],
				},
				3,
				0,
			),
			backgroundTasksFacts(
				{
					running: [],
					finished: [],
				},
				0,
				0,
			),
		]).toStrictEqual([
			{
				total: 4,
				running: 3,
			},
			{
				total: 3,
				running: 0,
			},
			{
				total: 0,
				running: 0,
			},
		]);
	});
});

describe("extractBackgroundTasks running count, from 01d132c8's real record shapes", () =>
{
	const launch = (id: string, taskId: string, description: string, at: string): TranscriptRecord[] => [
		toolUse(
			id,
			"Bash",
			{
				command: "git test run",
				description,
				run_in_background: true,
			},
			at,
		),
		toolResult(
			id,
			`Command running in background with ID: ${taskId}. Output is being written to: /tmp/fab/${taskId}.output.`,
			{
				stdout: "",
				stderr: "",
				interrupted: false,
				backgroundTaskId: taskId,
			},
			at,
		),
	];
	const finished = (taskId: string, toolUseId: string) =>
		`<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<status>completed</status>\n<summary>Background command "x" completed (exit code 0)</summary>\n</task-notification>`;
	const teammate = (
		id: string,
		agentId: string,
		name: string,
		description: string,
		at: string,
	): TranscriptRecord[] => [
		toolUse(
			id,
			"Agent",
			{
				description,
				name,
				prompt: "p",
				run_in_background: true,
			},
			at,
		),
		toolResult(
			id,
			`Spawned successfully. (This tool result is internal metadata — never quote or paste any part of it, including the ID below, into a user-facing reply.)\nagent_id: ${agentId}\nname: ${name}\nThe agent is now running and will receive instructions via mailbox.`,
			{
				status: "teammate_spawned",
				agent_id: agentId,
				agentId,
				name,
				teammate_id: `${name}@session-1de30364`,
				team_name: "session-1de30364",
			},
			at,
		),
	];
	const records: TranscriptRecord[] = [
		...launch("toolu_queued", "bqueued1", "Poll PR checks until none pending", "2026-10-13T21:00:00.000Z"),
		...launch("toolu_enqueued", "benqueued", "Queue a plain-mvn retest", "2026-10-13T21:01:00.000Z"),
		toolUse(
			"toolu_monitor",
			"Monitor",
			{
				command: "watch-ci",
				description: "CI results for klass PRs #840-846",
			},
			"2026-10-13T21:02:00.000Z",
		),
		toolResult(
			"toolu_monitor",
			"Monitor started (task b8agjsu70, timeout 1800000ms).",
			{
				taskId: "b8agjsu70",
			},
			"2026-10-13T21:02:01.000Z",
		),
		notification(
			'<task-id>b8agjsu70</task-id>\n<summary>Monitor event: "CI results for klass PRs #840-846"</summary>\n<event>[Monitor expired after 30m with 3 events delivered. Re-arm it if you still need the watch.]</event>',
			"2026-10-13T21:32:01.000Z",
		),
		...teammate(
			"toolu_mate1",
			"atemplate-drift-4240",
			"template-drift",
			"Fix shared include drift in templates",
			"2026-10-13T21:36:33.430Z",
		),
		...teammate(
			"toolu_mate2",
			"adrop-audit-script-9ba3",
			"drop-audit-script",
			"Remove audit script from 4 repos",
			"2026-10-13T21:36:42.401Z",
		),
		...teammate(
			"toolu_mate3",
			"apr845-rework-c818",
			"pr845-rework",
			"Rework #845 with array and test",
			"2026-10-13T22:05:50.161Z",
		),
		// Delivered mid-turn as a queued_command attachment, the way the CLI writes most completions.
		{
			type: "attachment",
			sessionId: SESSION,
			timestamp: "2026-10-13T22:44:35.000Z",
			attachment:
			{
				type: "queued_command",
				prompt: finished("bqueued1", "toolu_queued"),
				commandMode: "task-notification",
				origin:
				{
					kind: "task-notification",
					producer: "session-task",
				},
			},
		},
		// Enqueued and never delivered as its own record.
		{
			type: "queue-operation",
			operation: "enqueue",
			timestamp: "2026-10-13T22:59:43.000Z",
			sessionId: SESSION,
			content: finished("benqueued", "toolu_enqueued"),
		},
	];

	it("settles commands from queued and enqueued notifications and expired monitors, and counts live in-process teammates, as upstream reads 3", () =>
	{
		expect(
			extractBackgroundTasks(
				records,
				{
					sessionActive: true,
					processStartedAt: Date.parse("2026-10-11T14:56:48.013Z"),
				},
			).running.map((task) => [task.kind, task.id, task.description]),
		).toStrictEqual([
			["agent", "atemplate-drift-4240", "Fix shared include drift in templates"],
			["agent", "adrop-audit-script-9ba3", "Remove audit script from 4 repos"],
			["agent", "apr845-rework-c818", "Rework #845 with array and test"],
		]);
	});

	it("counts only teammates spawned since the session's process started, as a resumed process has none of the old ones", () =>
	{
		expect(
			extractBackgroundTasks(
				records,
				{
					sessionActive: true,
					processStartedAt: Date.parse("2026-10-13T22:00:00.000Z"),
				},
			).running.map((task) => task.id),
		).toStrictEqual(["apr845-rework-c818"]);
	});

	it("counts live teammates from the session's subagent index when their spawn is outside the loaded transcript window", () =>
	{
		const teammates = [
			{
				id: "agent-atemplate-drift-4240",
				name: "template-drift",
				description: "Fix shared include drift in templates",
				startedAt: "2026-10-13T21:36:42.778Z",
				taskKind: "in_process_teammate",
			},
			{
				id: "agent-adistribute-prep-2",
				name: "distribute-prep",
				description: "Distribute candidates prep",
				startedAt: "2026-10-13T22:07:50.961Z",
				taskKind: "in_process_teammate",
				stopped: true as const,
			},
			{
				id: "agent-aold-prep",
				name: "old-prep",
				description: "Spawned by an earlier process",
				startedAt: "2026-10-10T19:09:40.761Z",
				taskKind: "in_process_teammate",
			},
			{
				id: "agent-a6765e610297a7bfe",
				description: "Sync playdate-maze from template",
				startedAt: "2026-10-13T21:40:00.000Z",
				taskKind: undefined,
			},
		];

		expect(
			extractBackgroundTasks(
				[],
				{
					sessionActive: true,
					processStartedAt: Date.parse("2026-10-11T14:56:48.013Z"),
					teammates,
				},
			).running.map((task) => [task.kind, task.id, task.description]),
		).toStrictEqual([["agent", "atemplate-drift-4240", "Fix shared include drift in templates"]]);
	});

	it("drops a transcript teammate a TaskStop named by its teammate name", () =>
	{
		const stop = [
			toolUse(
				"toolu_stop",
				"TaskStop",
				{
					task_id: "pr845-rework",
				},
				"2026-10-13T22:30:00.000Z",
			),
			toolResult("toolu_stop", "Stopped pr845-rework", {}, "2026-10-13T22:30:01.000Z"),
		];

		expect(
			extractBackgroundTasks(
				[...records, ...stop],
				{
					sessionActive: true,
					processStartedAt: Date.parse("2026-10-11T14:56:48.013Z"),
				},
			).running.map((task) => task.id),
		).toStrictEqual(["atemplate-drift-4240", "adrop-audit-script-9ba3"]);
	});

	it("counts a running teammate's in-flight foreground command as a task of its own, as upstream reads 5", () =>
	{
		const teammates = [
			{
				id: "agent-atemplate-drift-4240",
				name: "template-drift",
				description: "Fix shared include drift in templates",
				startedAt: "2026-10-13T21:36:42.778Z",
				taskKind: "in_process_teammate",
			},
			{
				id: "agent-agrammar-fix-5",
				name: "grammar-fix",
				description: "Grammar fix: primitives not identifiers",
				startedAt: "2026-10-14T00:04:57.000Z",
				taskKind: "in_process_teammate",
				pendingCommand: "Run alternating corpus compile benchmarks",
			},
			{
				id: "agent-astopped-6",
				name: "stopped-one",
				description: "Stopped",
				startedAt: "2026-10-14T00:00:00.000Z",
				taskKind: "in_process_teammate",
				stopped: true as const,
				pendingCommand: "Never counted",
			},
		];

		expect(
			extractBackgroundTasks(
				[],
				{
					sessionActive: true,
					processStartedAt: Date.parse("2026-10-11T14:56:48.013Z"),
					teammates,
				},
			).running.map((task) => [task.kind, task.description]),
		).toStrictEqual([
			["agent", "Fix shared include drift in templates"],
			["agent", "Grammar fix: primitives not identifiers"],
			["bash", "Run alternating corpus compile benchmarks"],
		]);
	});

	it("counts only teammates still mid-turn: one whose last turn ended idle is not a running task, as upstream reads 16 not 30", () =>
	{
		const teammates = [
			{
				id: "agent-atemplate-drift-4240",
				name: "template-drift",
				description: "Fix shared include drift in templates",
				startedAt: "2026-10-13T21:36:42.778Z",
				taskKind: "in_process_teammate",
				idle: true as const,
			},
			{
				id: "agent-adrop-audit-script-9ba3",
				name: "drop-audit-script",
				description: "Remove audit script from 4 repos",
				startedAt: "2026-10-13T21:36:42.401Z",
				taskKind: "in_process_teammate",
				idle: true as const,
				pendingCommand: "Never counted",
			},
			{
				id: "agent-agrammar-fix-5",
				name: "grammar-fix",
				description: "Grammar fix: primitives not identifiers",
				startedAt: "2026-10-14T00:04:57.000Z",
				taskKind: "in_process_teammate",
			},
		];

		expect(
			extractBackgroundTasks(
				records,
				{
					sessionActive: true,
					processStartedAt: Date.parse("2026-10-11T14:56:48.013Z"),
					teammates,
				},
			).running.map((task) => [task.kind, task.id, task.description]),
		).toStrictEqual([
			["agent", "apr845-rework-c818", "Rework #845 with array and test"],
			["agent", "agrammar-fix-5", "Grammar fix: primitives not identifiers"],
		]);
	});
});

describe("dismissed background tasks, as upstream's qL filter and XL prune", () =>
{
	const r1 = task(
		{
			id: "r1",
		},
	);
	const f1 = task(
		{
			id: "f1",
			status: "completed",
		},
	);
	const f2 = task(
		{
			id: "f2",
			status: "failed",
		},
	);

	it("drops dismissed ids from both sections", () =>
	{
		expect(
			withoutDismissed(
				{
					running: [r1],
					finished: [f1, f2],
				},
				new Set(["f1"]),
			),
		).toStrictEqual(
			{
				running: [r1],
				finished: [f2],
			},
		);
	});

	it("returns the same groups when nothing is dismissed", () =>
	{
		const groups =
		{
			running: [r1],
			finished: [f1],
		};

		expect(withoutDismissed(groups, new Set())).toBe(groups);
	});

	it("lists the dismissed ids that are running again", () =>
	{
		expect(
			runningDismissedIds(
				{
					running: [r1],
					finished: [f1],
				},
				new Set(["r1", "f1"]),
			),
		).toStrictEqual(["r1"]);
	});
});
