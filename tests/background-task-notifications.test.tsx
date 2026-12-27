// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	type BackgroundTasksOpener,
	BackgroundTasksOpenerProvider,
} from "../src/components/background-tasks-opener-context";
import {SessionChat} from "../src/components/session-chat";
import {TURN_STATUS_ROW_GEOMETRY} from "../src/components/turn-status-row-geometry";
import {backgroundNoticeSummary} from "../src/lib/background-notice-summary";
import {noticeKind, parseTaskNotification} from "../src/lib/background-tasks";
import {summarizeToolCallStats} from "../src/lib/session-utils";
import type {Subagent} from "../src/lib/subagents";
import type {TranscriptMode} from "../src/lib/transcript-mode";
import {processTranscript} from "../src/lib/transcript";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubSettings(
	{
		codeThemeDark: "github-dark",
	},
);
stubClaudeEvents();

class FakeResizeObserver
{
	observe()
	{
	}
	unobserve()
	{
	}
	disconnect()
	{
	}
	takeRecords()
	{
		return [];
	}
}

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal("requestAnimationFrame", () => 0);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollIntoView",
		{
			configurable: true,
			value: vi.fn<HTMLElement["scrollIntoView"]>(),
		},
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

function notification(status: string, summary: string): string
{
	return [
		"<task-notification>",
		"<task-id>b1x2y3</task-id>",
		"<tool-use-id>toolu_bash</tool-use-id>",
		"<output-file>/private/tmp/tasks/b1x2y3.output</output-file>",
		`<status>${status}</status>`,
		`<summary>${summary}</summary>`,
		"</task-notification>",
	].join("\n");
}

const COMPLETED = notification("completed", 'Background command "Run the test suite" completed (exit code 0)');

function records(notificationText: string): unknown[]
{
	return [
		{
			type: "user",
			uuid: "u-1",
			message:
			{
				role: "user",
				content: "run the tests in the background",
			},
		},
		{
			type: "assistant",
			uuid: "a-1",
			parentUuid: "u-1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "toolu_bash",
						name: "Bash",
						input:
						{
							command: "pnpm test",
							description: "Run the test suite",
							run_in_background: true,
						},
					},
				],
			},
		},
		{
			type: "user",
			uuid: "r-1",
			parentUuid: "a-1",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "toolu_bash",
						content: "Command running in background",
					},
				],
			},
		},
		{
			type: "user",
			uuid: "n-1",
			parentUuid: "r-1",
			promptSource: "system",
			turnOrigin: "task_notification",
			message:
			{
				role: "user",
				content: notificationText,
			},
		},
		{
			type: "assistant",
			uuid: "a-2",
			parentUuid: "n-1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "The tests passed.",
					},
				],
			},
		},
	];
}

/**
 * The launch settles in its own turn and the notification opens a later one,
 * where the assistant runs another command before replying.
 */
function laterRecords(notificationText: string, launchTurnTail: unknown[] = []): unknown[]
{
	const [prompt, launch, launchResult] = records(notificationText) as [unknown, unknown, unknown];
	return [
		prompt,
		launch,
		launchResult,
		...launchTurnTail,
		{
			type: "assistant",
			uuid: "a-1b",
			parentUuid: "r-1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "Running in the background.",
					},
				],
			},
		},
		{
			type: "user",
			uuid: "n-1",
			parentUuid: "a-1b",
			promptSource: "system",
			turnOrigin: "task_notification",
			message:
			{
				role: "user",
				content: notificationText,
			},
		},
		{
			type: "assistant",
			uuid: "a-2",
			parentUuid: "n-1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "toolu_check",
						name: "Bash",
						input:
						{
							command: "curl localhost",
							description: "Check the server",
						},
					},
				],
			},
		},
		{
			type: "user",
			uuid: "r-2",
			parentUuid: "a-2",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "toolu_check",
						content: "000",
					},
				],
			},
		},
		{
			type: "assistant",
			uuid: "a-3",
			parentUuid: "r-2",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "The server is down.",
					},
				],
			},
		},
	];
}

function renderLines(
	input: unknown[],
	transcriptMode: TranscriptMode = "normal",
	subagents: Subagent[] = [],
	opener: BackgroundTasksOpener | null = null,
): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(input);
	const chat = (
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			shouldScrollToEnd={false}
			transcriptMode={transcriptMode}
			subagents={subagents}
		/>
	);
	return render(
		opener === null ? chat : <BackgroundTasksOpenerProvider value={opener}>{chat}</BackgroundTasksOpenerProvider>,
	).container;
}

function summaryButton(container: HTMLElement, label: string): HTMLElement
{
	const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
	if (button === undefined) throw new Error(`No summary button reads "${label}"`);
	return button;
}

const NOTICE_KIND = "shrink-0 text-secondary";
const NOTICE_DESCRIPTION = "truncate min-w-0 text-primary";

/** The text of each row in the expanded group card, in order. */
function groupRowTexts(container: HTMLElement): (string | null)[]
{
	const card = container.querySelector("[data-turn-status-panel] > div");
	if (card === null) throw new Error("No expanded group card");
	return Array.from(card.children, (row) => row.textContent);
}

/** Text and class of each span in the one background notice sub-row. */
function noticeChildren(container: HTMLElement):
{
	text: string | null;
	className: string;
}[]
{
	const notice = container.querySelector("[data-background-notice]");
	if (notice === null) throw new Error("No background notice row");
	return Array.from(notice.children, (child) => (
	{
		text: child.textContent,
		className: child.className,
	}));
}

function userTurnCount(container: HTMLElement): number
{
	return container.querySelectorAll("[data-transcript-row] > [data-user-scope]").length;
}

describe("parseTaskNotification", () =>
{
	it("reads the status, tool use, and the quoted description from the summary", () =>
	{
		expect(parseTaskNotification(COMPLETED)).toStrictEqual(
			{
				taskId: "b1x2y3",
				toolUseId: "toolu_bash",
				status: "completed",
				agent: false,
				taskType: "local_bash",
				description: "Run the test suite",
				summary: 'Background command "Run the test suite" completed (exit code 0)',
				durationMs: null,
			},
		);
	});

	it("decodes &lt; &gt; &amp; in the summary before reading the description, &amp; last", () =>
	{
		expect([
			parseTaskNotification(
				notification("completed", 'Background command "make 2&gt;&amp;1 | tail" completed (exit code 0)'),
			),
			parseTaskNotification(
				notification("completed", 'Background command "echo &amp;gt;" completed (exit code 0)'),
			)?.description,
		]).toStrictEqual([
			{
				taskId: "b1x2y3",
				toolUseId: "toolu_bash",
				status: "completed",
				agent: false,
				taskType: "local_bash",
				description: "make 2>&1 | tail",
				summary: 'Background command "make 2>&1 | tail" completed (exit code 0)',
				durationMs: null,
			},
			"echo &gt;",
		]);
	});

	it("treats a killed agent as stopped and as a task, not a command", () =>
	{
		expect(parseTaskNotification(notification("killed", 'Agent "Fetch reminders" was stopped'))).toStrictEqual(
			{
				taskId: "b1x2y3",
				toolUseId: "toolu_bash",
				status: "stopped",
				agent: true,
				taskType: "local_agent",
				description: "Fetch reminders",
				summary: 'Agent "Fetch reminders" was stopped',
				durationMs: null,
			},
		);
	});

	it("reads the run time from the usage block", () =>
	{
		expect(
			parseTaskNotification(
				'<task-notification>\n<tool-use-id>toolu_agent</tool-use-id>\n<status>completed</status>\n<summary>Agent "Commit crank sensitivity change" finished</summary>\n<usage><subagent_tokens>65394</subagent_tokens><tool_uses>4</tool_uses><duration_ms>26738</duration_ms></usage>\n</task-notification>',
			),
		).toStrictEqual(
			{
				taskId: null,
				toolUseId: "toolu_agent",
				status: "completed",
				agent: true,
				taskType: "local_agent",
				description: "Commit crank sensitivity change",
				summary: 'Agent "Commit crank sensitivity change" finished',
				durationMs: 26738,
			},
		);
	});

	it("normalises statuses as upstream: blocked and cancelled fail, running and unknown complete", () =>
	{
		expect(
			["blocked", "cancelled", "running", "weird", "killed"].map(
				(status) => parseTaskNotification(notification(status, 'Background command "Build" completed'))?.status,
			),
		).toStrictEqual(["failed", "failed", "completed", "completed", "stopped"]);
	});

	it("drops a notification with no status, as Monitor events carry none", () =>
	{
		expect(
			parseTaskNotification(
				"<task-notification>\n<task-id>m1</task-id>\n<summary>Monitor event</summary>\n</task-notification>",
			),
		).toBeNull();
	});

	it("takes the noun from the task type tag before the summary prefix", () =>
	{
		const workflow = parseTaskNotification(
			notification("completed", 'Background command "Run the suite" completed').replace(
				"<status>",
				"<task-type>local_workflow</task-type>\n<status>",
			),
		)!;
		expect(
			backgroundNoticeSummary([
				{
					status: workflow.status,
					kind: noticeKind(workflow),
				},
			]),
		).toStrictEqual([
			{
				key: "completed",
				text: "1 background workflow completed",
				danger: false,
			},
		]);
	});

	it("maps upstream's task types and summary prefixes to nouns, anything else to task", () =>
	{
		const kinds = [
			["local_bash", null],
			["local_bash", 'Agent "Run the suite" finished'],
			["local_agent", null],
			["remote_agent", null],
			["in_process_teammate", null],
			["local_workflow", null],
			["monitor_mcp", null],
			["monitor_ws", null],
			["artifact-watch-lifecycle", null],
			[null, 'Monitor "CI" stream ended'],
			[null, 'Remote task "Deploy" completed'],
			[null, 'Dynamic workflow "Sweep" finished'],
			[null, 'Task "Other" completed'],
		].map(([type, summary]) =>
		{
			const text = notification("completed", summary ?? 'Thing "x" completed');
			const parsed = parseTaskNotification(
				type === null ? text : text.replace("<status>", `<task-type>${type}</task-type>\n<status>`),
			)!;
			return noticeKind(parsed);
		});
		expect(kinds).toStrictEqual([
			"shell",
			"shell",
			"agent",
			"agent",
			"agent",
			"workflow",
			"monitor",
			"monitor",
			"task",
			"shell",
			"agent",
			"workflow",
			"task",
		]);
	});

	it("ignores text that does not open with a task notification", () =>
	{
		expect(parseTaskNotification(`hello ${COMPLETED}`)).toBeNull();
	});
});

describe("summarizeToolCallStats with background completions", () =>
{
	it('reads "Ran a command, finished a background command"', () =>
	{
		expect(
			summarizeToolCallStats(
				[
					{
						name: "Bash",
						input:
						{
							command: "pnpm test",
						},
					},
				],
				[
					{
						kind: "shell",
						status: "completed",
					},
				],
			).segments,
		).toStrictEqual([
			{
				verb: "Ran",
				rest: "a command",
			},
			{
				verb: "finished",
				rest: "a background command",
			},
		]);
	});

	it('suffixes stopped tasks: "Used mystery, finished a background task (1 stopped)"', () =>
	{
		expect(
			summarizeToolCallStats(
				[
					{
						name: "Mystery",
						input: {},
					},
				],
				[
					{
						kind: "task",
						status: "stopped",
					},
				],
			).segments,
		).toStrictEqual([
			{
				verb: "Used mystery",
				rest: "",
			},
			{
				verb: "finished",
				rest: "a background task (1 stopped)",
			},
		]);
	});

	it('leads with a failed completion: "Finished a background command, ran a command, 1 failed"', () =>
	{
		const stats = summarizeToolCallStats(
			[
				{
					name: "Bash",
					input:
					{
						command: "dig neighbors.motlin.com",
					},
				},
			],
			[
				{
					kind: "shell",
					status: "failed",
				},
			],
		);

		expect(
			{
				segments: stats.segments,
				failed: stats.failed,
			},
		).toStrictEqual(
			{
				segments: [
					{
						verb: "Finished",
						rest: "a background command",
					},
					{
						verb: "ran",
						rest: "a command",
					},
				],
				failed: 1,
			},
		);
	});

	it('leads with a failed task completion: "Finished a background task, used mystery, 1 failed"', () =>
	{
		expect(
			summarizeToolCallStats(
				[
					{
						name: "Mystery",
						input: {},
					},
				],
				[
					{
						kind: "task",
						status: "failed",
					},
				],
			).segments,
		).toStrictEqual([
			{
				verb: "Finished",
				rest: "a background task",
			},
			{
				verb: "used mystery",
				rest: "",
			},
		]);
	});

	it('fails the launch in its own group instead: "Ran 2 commands, finished a background command, 1 failed"', () =>
	{
		const stats = summarizeToolCallStats(
			[
				{
					id: "toolu_launch",
					name: "Bash",
					input:
					{
						command: "just dev",
						run_in_background: true,
					},
				},
				{
					id: "toolu_probe",
					name: "Bash",
					input:
					{
						command: "curl localhost",
					},
				},
			],
			[
				{
					kind: "shell",
					status: "failed",
					toolUseId: "toolu_launch",
				},
			],
		);

		expect(
			{
				segments: stats.segments,
				failed: stats.failed,
			},
		).toStrictEqual(
			{
				segments: [
					{
						verb: "Ran",
						rest: "2 commands",
					},
					{
						verb: "finished",
						rest: "a background command",
					},
				],
				failed: 1,
			},
		);
	});

	it("fails a launch whose notification arrives in a later group", () =>
	{
		expect(
			summarizeToolCallStats(
				[
					{
						id: "toolu_launch",
						name: "Bash",
						input:
						{
							command: "just dev",
							run_in_background: true,
						},
					},
					{
						id: "toolu_probe",
						name: "Bash",
						input:
						{
							command: "curl localhost",
						},
					},
				],
				[],
				new Set(["toolu_launch"]),
			).segments,
		).toStrictEqual([
			{
				verb: "Ran",
				rest: "2 commands (1 failed)",
			},
		]);
	});

	it("settles one failed completion per failed launch in the group, whichever launch the completion reports", () =>
	{
		expect(
			summarizeToolCallStats(
				[
					{
						id: "toolu_scan",
						name: "Bash",
						input:
						{
							command: "scan shards",
						},
					},
					{
						id: "toolu_count",
						name: "Bash",
						input:
						{
							command: "wc -l shards.tsv",
						},
					},
				],
				[
					{
						kind: "shell",
						status: "failed",
						toolUseId: "toolu_elsewhere",
					},
					{
						kind: "shell",
						status: "failed",
						toolUseId: "toolu_other",
					},
				],
				new Set(["toolu_scan", "toolu_elsewhere", "toolu_other"]),
			).segments,
		).toStrictEqual([
			{
				verb: "Finished",
				rest: "2 background commands",
			},
			{
				verb: "ran",
				rest: "2 commands",
			},
		]);
	});

	it("counts several stopped commands", () =>
	{
		expect(
			summarizeToolCallStats(
				[
					{
						name: "Bash",
						input:
						{
							command: "ls",
						},
					},
				],
				[
					{
						kind: "shell",
						status: "stopped",
					},
					{
						kind: "shell",
						status: "completed",
					},
					{
						kind: "shell",
						status: "stopped",
					},
				],
			).segments,
		).toStrictEqual([
			{
				verb: "Ran",
				rest: "a command",
			},
			{
				verb: "finished",
				rest: "3 background commands (2 stopped)",
			},
		]);
	});
});

/** A foreground command between a background launch and its stop. */
const CHECK_TURNS: readonly unknown[] = [
	{
		type: "assistant",
		uuid: "a-1b",
		parentUuid: "r-1",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id: "toolu_check",
					name: "Bash",
					input:
					{
						command: "curl localhost",
						description: "Check the server",
					},
				},
			],
		},
	},
	{
		type: "user",
		uuid: "r-1b",
		parentUuid: "a-1b",
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: "toolu_check",
					content: "ok",
				},
			],
		},
	},
];

/** A background server launch and the TaskStop that ends it before any notification, with `beforeStop` between them. */
function stoppedServerRecords(beforeStop: readonly unknown[] = [], launchTool = "Bash"): unknown[]
{
	const toolTurn = (uuid: string, parentUuid: string, block: Record<string, unknown>): unknown => (
	{
		type: "assistant",
		uuid,
		parentUuid,
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					...block,
				},
			],
		},
	});
	const resultTurn = (uuid: string, parentUuid: string, toolUseId: string, content: string): unknown => (
	{
		type: "user",
		uuid,
		parentUuid,
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: toolUseId,
					content,
				},
			],
		},
	});
	return [
		{
			type: "user",
			uuid: "u-1",
			message:
			{
				role: "user",
				content: "serve prod, then stop it",
			},
		},
		toolTurn(
			"a-1",
			"u-1",
			{
				id: "toolu_serve",
				name: launchTool,
				input:
				{
					command: "just start",
					description: "Serve production from prod-wt39",
					run_in_background: true,
				},
			},
		),
		resultTurn(
			"r-1",
			"a-1",
			"toolu_serve",
			launchTool === "Workflow"
				? "Workflow launched in background. Task ID: boc7ga5se"
				: "Command running in background with ID: boc7ga5se. Output is being written to: /tmp/boc7ga5se.output",
		),
		...beforeStop,
		toolTurn(
			"a-2",
			"r-1",
			{
				id: "toolu_stop",
				name: "TaskStop",
				input:
				{
					task_id: "boc7ga5se",
				},
			},
		),
		resultTurn("r-2", "a-2", "toolu_stop", '{"message":"Successfully stopped task: boc7ga5se"}'),
		{
			type: "assistant",
			uuid: "a-3",
			parentUuid: "r-2",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "Stopped.",
					},
				],
			},
		},
	];
}

describe("task notifications in the transcript", () =>
{
	it("folds a completed notification into the tool group instead of a user turn in Normal", () =>
	{
		const container = renderLines(records(COMPLETED));
		const toggle = summaryButton(container, "Ran a command, finished a background command");
		fireEvent.click(toggle);
		expect(
			{
				userTurns: userTurnCount(container),
				rawTag: container.textContent.includes("<task-notification>"),
				expanded: toggle.getAttribute("aria-expanded"),
				groupRows: groupRowTexts(container),
				notice: noticeChildren(container),
			},
		).toStrictEqual(
			{
				userTurns: 1,
				rawTag: false,
				expanded: "true",
				groupRows: ["Ran the test suite", "Background command completedRun the test suite"],
				notice: [
					{
						text: "Background command completed",
						className: NOTICE_KIND,
					},
					{
						text: "Run the test suite",
						className: NOTICE_DESCRIPTION,
					},
				],
			},
		);
	});

	it("draws a lone failed agent notice's artifact word as a link in an untitled bdi, as upstream's Ime subject slot does", () =>
	{
		const description = "Publish artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
		const agentNotice = notification("failed", `Agent "${description}" failed`).replace(
			"toolu_bash",
			"toolu_agent_elsewhere",
		);
		const container = renderLines(laterRecords(agentNotice));
		fireEvent.click(summaryButton(container, "Finished a background agent, ran a command, 1 failed"));
		const notice = container.querySelector("[data-background-notice]");
		expect(
			{
				children: noticeChildren(container),
				title: notice?.querySelector("bdi")?.getAttribute("title"),
				links: Array.from(notice?.querySelectorAll("bdi a") ?? [], (link) => (
				{
					text: link.textContent,
					href: link.getAttribute("href"),
				})),
			},
		).toStrictEqual(
			{
				children: [
					{
						text: "Background agent",
						className: NOTICE_KIND,
					},
					{
						text: "Publish artifact",
						className: NOTICE_DESCRIPTION,
					},
					{
						text: "Failed",
						className: "shrink-0 text-danger",
					},
				],
				title: null,
				links: [
					{
						text: "artifact",
						href: "https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
					},
				],
			},
		);
	});

	it("draws no artifact link in a lone notice whose description holds an invisible character, as upstream's Pme refuses it", () =>
	{
		const description =
			"Publish\u202e artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
		const agentNotice = notification("failed", `Agent "${description}" failed`).replace(
			"toolu_bash",
			"toolu_agent_elsewhere",
		);
		const container = renderLines(laterRecords(agentNotice));
		fireEvent.click(summaryButton(container, "Finished a background agent, ran a command, 1 failed"));
		const notice = container.querySelector("[data-background-notice]");
		expect(
			{
				links: notice?.querySelectorAll("a").length,
				text: noticeChildren(container)[1]?.text,
			},
		).toStrictEqual(
			{
				links: 0,
				text: "Publish\u202e artifact",
			},
		);
	});

	it("names a workflow notice's noun from its task type with upstream's status word", () =>
	{
		const container = renderLines(
			records(COMPLETED.replace("<status>", "<task-type>local_workflow</task-type>\n<status>")),
		);
		fireEvent.click(summaryButton(container, "Ran a command, finished a background workflow"));
		expect(noticeChildren(container)[0]?.text).toBe("Background workflow completed");
	});

	it("appends a failed notice's reason to its titled description, as upstream's step detail", () =>
	{
		const summary = 'Background command "Stream Worker logs to a scratch file" failed with exit code 144';
		const container = renderLines(
			laterRecords(notification("failed", summary).replace("toolu_bash", "toolu_elsewhere")),
		);
		fireEvent.click(summaryButton(container, "Finished a background command, ran a command, 1 failed"));
		const notice = container.querySelector("[data-background-notice]");
		expect(
			{
				children: noticeChildren(container),
				title: notice?.children[1]?.getAttribute("title"),
				subject: notice?.children[1]?.getAttribute("data-cds-row-subject"),
				rowTitle: notice?.getAttribute("data-cds-row-title"),
				whenCut: notice?.getAttribute("data-cds-row-title-when-cut"),
				bdi: notice?.children[1]?.firstElementChild?.tagName,
				dir: notice?.children[0]?.getAttribute("dir"),
			},
		).toStrictEqual(
			{
				children: [
					{
						text: "Background command",
						className: NOTICE_KIND,
					},
					{
						text: "Stream Worker logs to a scratch file: exit code 144",
						className: NOTICE_DESCRIPTION,
					},
					{
						text: "Failed",
						className: "shrink-0 text-danger",
					},
				],
				title: null,
				subject: "",
				rowTitle: "Stream Worker logs to a scratch file: exit code 144",
				whenCut: "subject",
				bdi: "BDI",
				dir: "auto",
			},
		);
	});

	it('draws a summary-only notice as one "{clause} · {summary}" label, as upstream\'s summary-only step', () =>
	{
		const container = renderLines(
			laterRecords(
				notification("stopped", "Serve production from the new worktree").replace(
					"toolu_bash",
					"toolu_elsewhere",
				),
			),
		);
		fireEvent.click(summaryButton(container, "Ran a command, finished a background task (1 stopped)"));
		const notice = container.querySelector("[data-background-notice]");
		expect(
			{
				children: noticeChildren(container),
				rowTitle: notice?.getAttribute("data-cds-row-title"),
				whenCut: notice?.getAttribute("data-cds-row-title-when-cut"),
				subject: notice?.children[0]?.getAttribute("data-cds-row-subject"),
			},
		).toStrictEqual(
			{
				children: [
					{
						text: "Background task · Serve production from the new worktree",
						className: "min-w-0 truncate text-secondary",
					},
					{
						text: "Stopped",
						className: "shrink-0 text-secondary",
					},
				],
				rowTitle: "Background task · Serve production from the new worktree",
				whenCut: "label",
				subject: null,
			},
		);
	});

	it.each([
		["Bash", [], "Ran a command (1 stopped), stopped task", "Background command"],
		["PowerShell", [], "Ran a command (1 stopped), stopped task", "Background command"],
		// A Workflow launch stands outside every group, so another call must group its stop.
		["Workflow", CHECK_TURNS, "Ran a command, stopped task", "Background workflow"],
	])(
		"draws upstream's stopped background-task step right after the TaskStop that ended an unnotified %s launch",
		(launchTool, beforeStop, header, kind) =>
		{
			const container = renderLines(stoppedServerRecords(beforeStop, launchTool));
			fireEvent.click(summaryButton(container, header));
			expect(
				{
					notices: container.querySelectorAll("[data-background-notice]").length,
					afterStop: container
						.querySelector("[data-turn-status-panel] > div")
						?.lastElementChild?.matches("[data-cds=TurnStatusStep]:has(> [data-background-notice])"),
					children: noticeChildren(container),
				},
			).toStrictEqual(
				{
					notices: 1,
					afterStop: true,
					children: [
						{
							text: kind,
							className: NOTICE_KIND,
						},
						{
							text: "Serve production from prod-wt39",
							className: NOTICE_DESCRIPTION,
						},
						{
							text: "Stopped",
							className: "shrink-0 text-secondary",
						},
					],
				},
			);
		},
	);

	it("counts a stopped launch in its own group's header when prose parts it from the stop", () =>
	{
		const container = renderLines(
			stoppedServerRecords([
				...CHECK_TURNS,
				{
					type: "assistant",
					uuid: "a-1c",
					parentUuid: "r-1b",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "text",
								text: "Serving.",
							},
						],
					},
				},
			]),
		);
		expect(
			{
				headers: Array.from(
					container.querySelectorAll("button[aria-expanded]"),
					(button) => button.textContent,
				),
				stopRow: Array.from(container.querySelectorAll("[data-tool-row]"))
					.at(-1)
					?.querySelector("[role=status]")?.textContent,
				notices: container.querySelectorAll("[data-background-notice]").length,
			},
		).toStrictEqual(
			{
				headers: ["Ran 2 commands (1 stopped)"],
				stopRow: "Stopped task boc7ga5se",
				notices: 0,
			},
		);
	});

	it('trails a notice with a duration with upstream\'s "took {elapsed}"', () =>
	{
		const container = renderLines(
			laterRecords(
				notification("completed", 'Background agent "Review the diff" completed')
					.replace("toolu_bash", "toolu_elsewhere")
					.replace(
						"</task-notification>",
						"<usage><duration_ms>27000</duration_ms></usage>\n</task-notification>",
					),
			),
		);
		fireEvent.click(summaryButton(container, "Ran a command, finished a background agent"));
		expect(noticeChildren(container)).toStrictEqual([
			{
				text: "Background agent completed",
				className: NOTICE_KIND,
			},
			{
				text: "Review the diff",
				className: NOTICE_DESCRIPTION,
			},
			{
				text: "took 27s",
				className:
					"inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-secondary tabular-nums",
			},
		]);
	});

	it("draws the notice as a step button that opens Background tasks on its task, as upstream's onOpenTask", () =>
	{
		const open = vi.fn<BackgroundTasksOpener["open"]>();
		const container = renderLines(
			records(COMPLETED),
			"normal",
			[],
			{
				open,
				running: new Map(),
				launched: new Map(),
			},
		);
		fireEvent.click(summaryButton(container, "Ran a command, finished a background command"));
		const notice = container.querySelector("[data-background-notice]");
		const button = container.querySelector<HTMLElement>(
			"[data-transcript-step-navigates] > button[data-background-notice]",
		);
		const description = notice?.children[1];
		const step = button?.parentElement;
		expect(
			{
				step:
				{
					cds: step?.getAttribute("data-cds"),
					navigates: step?.getAttribute("data-transcript-step-navigates"),
					state: step?.getAttribute("data-state"),
					className: step?.className,
					children: step?.children.length,
				},
				geometry: button?.className.includes(TURN_STATUS_ROW_GEOMETRY),
				gap: button?.className.split(" ").filter((name) => name.startsWith("gap-")),
				radius: button?.className.split(" ").includes("rounded-[var(--cds-row-radius,var(--cds-radius))]"),
				style: button?.getAttribute("style"),
				buttonNavigates: button?.getAttribute("data-transcript-step-navigates"),
				recordIndex: button?.hasAttribute("data-record-index"),
				tag: notice?.tagName,
				title: button?.getAttribute("title"),
				rowTitle: button?.getAttribute("data-cds-row-title"),
				whenCut: button?.getAttribute("data-cds-row-title-when-cut"),
				subject: description?.getAttribute("data-cds-row-subject"),
				descriptionTitle: description?.getAttribute("title"),
				state: button?.getAttribute("data-state"),
				underline: description?.className.split(" ").includes("[--_text-link-line:transparent]"),
			},
		).toStrictEqual(
			{
				step:
				{
					cds: "TurnStatusStep",
					navigates: "",
					state: "done",
					className: "flex w-full min-w-0 flex-col",
					children: 1,
				},
				geometry: true,
				gap: ["gap-xs"],
				radius: true,
				style: null,
				buttonNavigates: null,
				recordIndex: true,
				tag: "BUTTON",
				title: null,
				rowTitle: "Run the test suite",
				whenCut: "subject",
				subject: "",
				descriptionTitle: null,
				state: null,
				underline: true,
			},
		);
		fireEvent.click(button!);
		expect(open.mock.calls).toStrictEqual([
			[
				{
					taskId: "b1x2y3",
					finished: true,
				},
			],
		]);
	});

	it("keeps an artifact-link notice a plain div even with an opener, as upstream's interactive chip drops onClick", () =>
	{
		const agentNotice = notification(
			"failed",
			'Agent "Publish artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d" failed',
		).replace("toolu_bash", "toolu_agent_elsewhere");
		const container = renderLines(
			laterRecords(agentNotice),
			"normal",
			[],
			{
				open: vi.fn<BackgroundTasksOpener["open"]>(),
				running: new Map(),
				launched: new Map(),
			},
		);
		fireEvent.click(summaryButton(container, "Finished a background agent, ran a command, 1 failed"));
		expect(
			{
				div: container.querySelectorAll("div[data-background-notice]").length,
				button: container.querySelectorAll("button[data-background-notice]").length,
			},
		).toStrictEqual(
			{
				div: 1,
				button: 0,
			},
		);
	});

	it("keeps the notice a plain div where no pane can host Background tasks", () =>
	{
		const container = renderLines(records(COMPLETED));
		fireEvent.click(summaryButton(container, "Ran a command, finished a background command"));
		const notice = container.querySelector("[data-background-notice]");
		const step = notice?.parentElement;
		expect(
			{
				tag: notice?.tagName,
				cds: step?.getAttribute("data-cds"),
				navigates: step?.hasAttribute("data-transcript-step-navigates"),
				state: step?.getAttribute("data-state"),
				className: step?.className,
			},
		).toStrictEqual(
			{
				tag: "DIV",
				cds: "TurnStatusStep",
				navigates: false,
				state: "done",
				className: "flex w-full min-w-0 flex-col",
			},
		);
	});

	it('appends a secondary "Stopped" to a stopped task\'s sub-row', () =>
	{
		const container = renderLines(
			records(notification("stopped", 'Background command "Run the test suite" was stopped')),
		);
		const toggle = summaryButton(container, "Ran a command (1 stopped)");
		fireEvent.click(toggle);
		expect(noticeChildren(container)).toStrictEqual([
			{
				text: "Background command",
				className: NOTICE_KIND,
			},
			{
				text: "Run the test suite",
				className: NOTICE_DESCRIPTION,
			},
			{
				text: "Stopped",
				className: "shrink-0 text-secondary",
			},
		]);
	});

	it('leads the group label and the expanded rows with a failed background command and its danger "Failed"', () =>
	{
		const container = renderLines(
			laterRecords(notification("failed", 'Background command "Run the test suite" failed with exit code 7')),
		);
		fireEvent.click(summaryButton(container, "Finished a background command, ran a command, 1 failed"));
		expect(
			{
				groupRows: groupRowTexts(container),
				notice: noticeChildren(container),
				oldLabel: container.textContent.includes("Background task failed"),
			},
		).toStrictEqual(
			{
				groupRows: ["Background commandRun the test suite: exit code 7Failed", "Checked the server"],
				notice: [
					{
						text: "Background command",
						className: NOTICE_KIND,
					},
					{
						text: "Run the test suite: exit code 7",
						className: NOTICE_DESCRIPTION,
					},
					{
						text: "Failed",
						className: "shrink-0 text-danger",
					},
				],
				oldLabel: false,
			},
		);
	});

	it("lists a completed notice that opened the run before the run's calls, at its chronological position", () =>
	{
		const container = renderLines(laterRecords(COMPLETED));
		fireEvent.click(summaryButton(container, "Ran a command, finished a background command"));
		expect(groupRowTexts(container)).toStrictEqual([
			"Background command completedRun the test suite",
			"Checked the server",
		]);
	});

	it("lists a failed notice after its own launch, as the launch takes the failure", () =>
	{
		const container = renderLines(
			records(notification("failed", 'Background command "Run the test suite" failed with exit code 7')),
		);
		fireEvent.click(summaryButton(container, "Ran a command, finished a background command, 1 failed"));
		expect(groupRowTexts(container)).toStrictEqual([
			"Run the test suiteFailed",
			"Background commandRun the test suite: exit code 7Failed",
		]);
	});

	it("fails a launch in an earlier group once its later notification reports failure", () =>
	{
		const container = renderLines(
			laterRecords(notification("failed", 'Background command "Run the test suite" failed with exit code 7'), [
				{
					type: "assistant",
					uuid: "a-1a",
					parentUuid: "r-1",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_tail",
								name: "Bash",
								input:
								{
									command: "sleep 1",
								},
							},
						],
					},
				},
				{
					type: "user",
					uuid: "r-1a",
					parentUuid: "a-1a",
					message:
					{
						role: "user",
						content: [
							{
								type: "tool_result",
								tool_use_id: "toolu_tail",
								content: "",
							},
						],
					},
				},
			]),
		);
		expect(summaryButton(container, "Ran 2 commands (1 failed)").textContent).toBe("Ran 2 commands (1 failed)");
	});

	it("keeps the raw notification as its own turn in Verbose", () =>
	{
		const container = renderLines(records(COMPLETED), "verbose");
		expect(userTurnCount(container)).toBe(2);
	});
});

/** Text and class of each direct child of the launch row header inside the expanded group. */
function launchRowChildren(container: HTMLElement):
{
	text: string | null;
	className: string;
}[]
{
	const header = container.querySelector("[data-turn-status-panel] > div [data-tool-row] .group\\/tool");
	if (header === null) throw new Error("No launch row in the expanded group");
	// A label's MorphSlot stands in for its current face's content, the label itself.
	const throughMorphSlot = (child: Element) =>
		child.classList.contains("group/morph")
			? (child.querySelector(":scope > [data-morph-key]:not([aria-hidden]) > *") ?? child)
			: child;
	return Array.from(header.children, throughMorphSlot).map((child) => (
	{
		text: child.textContent,
		className: child.className,
	}));
}

describe("background launch row status", () =>
{
	const MUTED_PHRASE = "truncate min-w-0 text-body text-secondary";
	const CHEVRON =
	{
		text: "",
		className: "shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] text-secondary",
	};
	const expandedLaunchRow = (status: string, summary: string, label: string) =>
	{
		const container = renderLines(records(notification(status, summary)));
		fireEvent.click(summaryButton(container, label));
		return launchRowChildren(container);
	};

	it('marks a launch whose notification failed "Failed", failing the command rather than the completion in the group label', () =>
	{
		expect(
			expandedLaunchRow(
				"failed",
				'Background command "Run the test suite" failed with exit code 7',
				"Ran a command, finished a background command, 1 failed",
			),
		).toStrictEqual([
			{
				text: "Run the test suite",
				className: MUTED_PHRASE,
			},
			{
				text: "Failed",
				className: "shrink-0 text-body text-danger",
			},
			CHEVRON,
		]);
	});

	it('marks a killed launch "Stopped" in secondary ink', () =>
	{
		expect(
			expandedLaunchRow(
				"killed",
				'Background command "Run the test suite" was stopped',
				"Ran a command (1 stopped)",
			),
		).toStrictEqual([
			{
				text: "Run the test suite",
				className: MUTED_PHRASE,
			},
			{
				text: "Stopped",
				className: "shrink-0 text-body text-secondary",
			},
			CHEVRON,
		]);
	});

	it("leaves a completed launch on its past-tense label with no status", () =>
	{
		expect(
			expandedLaunchRow(
				"completed",
				'Background command "Run the test suite" completed (exit code 0)',
				"Ran a command, finished a background command",
			),
		).toStrictEqual([
			{
				text: "Ran the test suite",
				className: MUTED_PHRASE,
			},
			CHEVRON,
		]);
	});
});

/** A teammate that finished one slow foreground command at each `finishedAt`. */
function teammate(finishedAt: string[]): Subagent
{
	return {
		id: "agent-ateammate",
		sessionId: "test-session",
		projectId: "proj",
		parentAgentId: null,
		agentType: "general-purpose",
		attributionAgent: null,
		slug: null,
		description: "Address review",
		model: null,
		startedAt: "1999-12-31T00:00:00.000Z",
		finishedAt: "1999-12-31T01:00:00.000Z",
		slowCommands: finishedAt.map((at, index) => (
		{
			finishedAt: at,
			description: `Run tests ${index + 1}`,
			status: "completed",
		})),
	};
}

/**
 * 6473581f: the parent ends a turn, a teammate runs slow foreground commands
 * while it idles, then a task notification opens a turn with two commands.
 */
function idleThenNotifiedRecords(): unknown[]
{
	const at = (seconds: number) => new Date(Date.UTC(1999, 11, 31, 0, 0, seconds)).toISOString();
	const bash = (uuid: string, id: string, seconds: number, description: string) => [
		{
			type: "assistant",
			uuid,
			timestamp: at(seconds),
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id,
						name: "Bash",
						input:
						{
							command: "ls",
							description,
						},
					},
				],
			},
		},
		{
			type: "user",
			uuid: `${uuid}-r`,
			timestamp: at(seconds + 1),
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: id,
						content: "ok",
					},
				],
			},
		},
	];
	const [prompt, launch, launchResult] = records(COMPLETED) as [unknown, unknown, unknown];
	return [
		prompt,
		launch,
		launchResult,
		{
			type: "assistant",
			uuid: "a-idle",
			timestamp: at(10),
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "Waiting on the teammate.",
					},
				],
			},
		},
		{
			type: "user",
			uuid: "n-1",
			timestamp: at(500),
			promptSource: "system",
			turnOrigin: "task_notification",
			message:
			{
				role: "user",
				content: COMPLETED,
			},
		},
		...bash("a-2", "toolu_one", 501, "Check one"),
		...bash("a-3", "toolu_two", 503, "Check two"),
		{
			type: "assistant",
			uuid: "a-4",
			timestamp: at(510),
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "The stack fails at commit 8.",
					},
				],
			},
		},
		...bash("a-5", "toolu_three", 520, "Check three"),
		{
			type: "assistant",
			uuid: "a-6",
			timestamp: at(530),
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "Done.",
					},
				],
			},
		},
	];
}

describe("subagent-owned slow commands in the transcript", () =>
{
	beforeEach(() =>
	{
		// A tall viewport, so the virtualized list mounts every row.
		vi.stubGlobal("innerHeight", 10_000);
	});

	const at = (seconds: number) => new Date(Date.UTC(1999, 11, 31, 0, 0, seconds)).toISOString();

	it("counts the teammate commands that finished while the parent idled in the run a notification opens", () =>
	{
		const idle = [30, 60, 90, 120, 200, 300, 450].map(at);
		const container = renderLines(idleThenNotifiedRecords(), "normal", [teammate(idle)]);
		const labels = [...container.querySelectorAll("button[aria-expanded]:not([data-info-tip])")].map(
			(button) => button.textContent,
		);
		expect(labels).toStrictEqual(["Ran 2 commands, finished 8 background commands"]);
	});

	it("counts a command that finished inside a run in that run", () =>
	{
		const container = renderLines(idleThenNotifiedRecords(), "normal", [teammate([at(521)])]);
		const labels = [...container.querySelectorAll("button[aria-expanded]:not([data-info-tip])")].map(
			(button) => button.textContent,
		);
		expect(labels).toStrictEqual([
			"Ran 2 commands, finished a background command",
			"Ran a command, finished a background command",
		]);
	});

	it("draws nothing for a command that finished while the parent talked, before a run its tool opens", () =>
	{
		const container = renderLines(idleThenNotifiedRecords(), "normal", [teammate([at(515)])]);
		const labels = [...container.querySelectorAll("button[aria-expanded]:not([data-info-tip])")].map(
			(button) => button.textContent,
		);
		expect(
			{
				labels,
				rows: container.querySelectorAll("[data-background-notice]").length,
			},
		).toStrictEqual(
			{
				labels: ["Ran 2 commands, finished a background command"],
				rows: 0,
			},
		);
	});

	it("combines the idle absorbed commands with the opening notification into one step before the calls", () =>
	{
		const container = renderLines(idleThenNotifiedRecords(), "normal", [teammate([at(30)])]);
		fireEvent.click(summaryButton(container, "Ran 2 commands, finished 2 background commands"));
		expect(groupRowTexts(container)).toStrictEqual([
			"2 background commands completed",
			"Checked one",
			"Checked two",
		]);
	});

	it("leaves the counts alone in Verbose", () =>
	{
		const container = renderLines(idleThenNotifiedRecords(), "verbose", [teammate([at(30)])]);
		expect(container.textContent.includes("background commands")).toBe(false);
	});
});

/** A do-all subagent that ran a slow foreground command at each `finishedAt`. */
function doAllWorker(
	bareId: string,
	description: string,
	commands: [string, string, ("completed" | "failed")?][],
): Subagent
{
	return {
		...teammate([]),
		id: `agent-${bareId}`,
		description,
		slowCommands: commands.map(([finishedAt, command, status = "completed"]) => (
		{
			finishedAt,
			description: command,
			status,
		})),
	};
}

/**
 * do-all 23301293:2534-2587: the parent ends its turn, the M1-41 worker runs six slow
 * commands while it idles, then hands back; the M1-42 worker's first slow command
 * finishes after the parent's last turn.
 */
function doAllIdleRecords(): unknown[]
{
	const text = (uuid: string, timestamp: string, body: string) => (
	{
		type: "assistant",
		uuid,
		timestamp,
		message:
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text: body,
				},
			],
		},
	});
	return [
		{
			type: "user",
			uuid: "u-1",
			timestamp: "2026-10-18T01:00:00.000Z",
			message:
			{
				role: "user",
				content: "do all",
			},
		},
		text("a-1", "2026-10-18T01:40:28.000Z", "M1-40 is done. Nothing is pushed."),
		{
			type: "user",
			uuid: "u-handback",
			timestamp: "2026-10-18T01:57:47.547Z",
			isMeta: true,
			promptSource: "system",
			turnOrigin: "peer",
			origin:
			{
				kind: "peer",
				from: "a3bc840d29ae2ae76",
				senderTaskId: "a3bc840d29ae2ae76",
				handback: true,
			},
			message:
			{
				role: "user",
				content:
					'Another Claude session sent a message:\n<agent-message from="a3bc840d29ae2ae76">\n[Subagent hand-back] M1-41 is done.\n</agent-message>',
			},
		},
		{
			type: "assistant",
			uuid: "a-2",
			timestamp: "2026-10-18T01:57:56.000Z",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "toolu_verify",
						name: "Bash",
						input:
						{
							command: "git log",
							description: "Verify M1-41, gate, next task",
						},
					},
				],
			},
		},
		{
			type: "user",
			uuid: "u-2",
			timestamp: "2026-10-18T01:57:56.500Z",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "toolu_verify",
						content: "ok",
					},
				],
			},
		},
		text("a-3", "2026-10-18T01:58:04.000Z", "M1-42 is running now."),
	];
}

describe("idle-period subagent slow commands", () =>
{
	beforeEach(() =>
	{
		vi.stubGlobal("innerHeight", 10_000);
	});

	const workers = [
		doAllWorker("a3bc840d29ae2ae76", "Do task M1-41", [
			["2026-10-18T01:45:20.789Z", "Update story primitives and run checks"],
			["2026-10-18T01:45:32.810Z", "Fix type error and recheck"],
			["2026-10-18T01:46:08.319Z", "List warning locations and run full tests"],
			["2026-10-18T01:47:35.331Z", "Recheck and retest after CSS fix"],
			["2026-10-18T01:56:27.445Z", "Run precommit on committed HEAD"],
			["2026-10-18T01:57:31.579Z", "Rebase onto configured upstream"],
		]),
		doAllWorker("a7bf00a8bdb7bdc65", "Do task M1-42", [["2026-10-18T02:01:27.582Z", "Fix formatting and recheck"]]),
	];

	it('draws "6 background commands completed" before the hand-back and the lone trailing command after the last turn', () =>
	{
		const container = renderLines(doAllIdleRecords(), "normal", workers);
		const text = container.textContent;
		expect(
			{
				rows: [...container.querySelectorAll("[data-task-event-row]")].map((row) => row.textContent),
				beforeHandBack: /6 background commands completed.*Message from/s.test(text),
			},
		).toStrictEqual(
			{
				rows: ["6 background commands completed", "Background command completed· Fix formatting and recheck"],
				beforeHandBack: true,
			},
		);
	});

	it("draws no idle rows in Verbose", () =>
	{
		const container = renderLines(doAllIdleRecords(), "verbose", workers);
		expect(container.querySelectorAll("[data-task-event-row]").length).toBe(0);
	});
});

/**
 * do-all 23301293:5652-5657: the parent ends its M2-44 turn, the M2-47 worker runs six
 * slow commands while it idles (the 2-minute timeout backgrounds one, whose notification
 * also arrives, and the last, `git fetch`, errors), then hands back.
 */
function doAllFailedIdleRecords(): unknown[]
{
	return [
		{
			type: "user",
			uuid: "u-1",
			timestamp: "2026-10-18T10:00:00.000Z",
			message:
			{
				role: "user",
				content: "do all",
			},
		},
		{
			type: "assistant",
			uuid: "a-1",
			timestamp: "2026-10-18T10:25:30.000Z",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "M2-44 is done.",
					},
				],
			},
		},
		{
			type: "user",
			uuid: "u-handback",
			timestamp: "2026-10-18T10:37:46.104Z",
			isMeta: true,
			promptSource: "system",
			turnOrigin: "peer",
			origin:
			{
				kind: "peer",
				from: "a7da25778818cc058",
				senderTaskId: "a7da25778818cc058",
				handback: true,
			},
			message:
			{
				role: "user",
				content:
					'Another Claude session sent a message:\n<agent-message from="a7da25778818cc058">\n[Subagent hand-back] M2-47 is done.\n</agent-message>',
			},
		},
		{
			type: "assistant",
			uuid: "a-2",
			timestamp: "2026-10-18T10:37:50.000Z",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "M2-47 is done.",
					},
				],
			},
		},
	];
}

describe("idle-period background command failures", () =>
{
	beforeEach(() =>
	{
		vi.stubGlobal("innerHeight", 10_000);
	});

	const worker = doAllWorker("a7da25778818cc058", "Do task M2-47", [
		["2026-10-18T10:26:33.369Z", "Patch editable-text and run checks"],
		["2026-10-18T10:27:08.576Z", "vp test 2>&1 | tail -5; git status --short"],
		["2026-10-18T10:29:32.968Z", 'vp test 2>&1 | grep -E "Test Files|Tests |FAIL" | head'],
		["2026-10-18T10:29:34.449Z", 'vp test 2>&1 | grep -E "Test Files|Tests |FAIL" | head'],
		["2026-10-18T10:32:24.514Z", "git test run HEAD --retest"],
		["2026-10-18T10:36:25.710Z", "git test run HEAD --retest | grep FAIL"],
		["2026-10-18T10:37:33.830Z", "git fetch -q origin && git rev-list --count HEAD..origin/main", "failed"],
	]);

	it('draws "6 background commands completed, 1 failed" with the failed part in danger ink', () =>
	{
		const container = renderLines(doAllFailedIdleRecords(), "normal", [worker]);
		const row = container.querySelector("[data-task-event-row]");
		expect(
			{
				text: row?.textContent,
				danger: [...(row?.querySelectorAll(".text-danger") ?? [])].map((part) => part.textContent),
			},
		).toStrictEqual(
			{
				text: "6 background commands completed, 1 failed",
				danger: ["1 failed"],
			},
		);
	});

	it("opens the row's assistant-column gap to upstream's turn gap token (20px comfortable, 16px compact)", () =>
	{
		const container = renderLines(doAllFailedIdleRecords(), "normal", [worker]);
		const row = container.querySelector("[data-task-event-row]");
		expect((row?.getAttribute("class") ?? "").split(" ").filter((name) => name.startsWith("pb-"))).toStrictEqual([
			"pb-[var(--chat-turn-gap)]",
		]);
	});

	it("labels a lone failed command as failed", () =>
	{
		const lone = doAllWorker("a7da25778818cc058", "Do task M2-47", [
			["2026-10-18T10:37:33.830Z", "git fetch -q origin", "failed"],
		]);
		const container = renderLines(doAllFailedIdleRecords(), "normal", [lone]);
		expect([...container.querySelectorAll("[data-task-event-row]")].map((row) => row.textContent)).toStrictEqual([
			"Background command failed· git fetch -q origin",
		]);
	});
});

/**
 * do-all 23301293:5726-5792: the parent asks an AskUserQuestion and waits an hour and a
 * half for the answer while the flaky-test worker runs its slow commands, then runs three
 * commands. Upstream draws "16 background commands completed" right after the answer and
 * before "Ran 3 commands", the wait for an answer being an idle gap like one between turns.
 */
function doAllAnsweredQuestionRecords(): unknown[]
{
	const bash = (uuid: string, timestamp: string, id: string, description: string) => (
	{
		type: "assistant",
		uuid,
		timestamp,
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id,
					name: "Bash",
					input:
					{
						command: "git status",
						description,
					},
				},
			],
		},
	});
	const result = (uuid: string, timestamp: string, id: string, content: string) => (
	{
		type: "user",
		uuid,
		timestamp,
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: id,
					content,
				},
			],
		},
	});
	return [
		{
			type: "user",
			uuid: "u-1",
			timestamp: "2026-10-18T12:50:00.000Z",
			message:
			{
				role: "user",
				content: "do all",
			},
		},
		{
			type: "assistant",
			uuid: "a-1",
			timestamp: "2026-10-18T12:57:32.000Z",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "The flaky-test fix is running.",
					},
				],
			},
		},
		{
			type: "assistant",
			uuid: "a-2",
			timestamp: "2026-10-18T12:57:40.000Z",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "toolu_ask",
						name: "AskUserQuestion",
						input:
						{
							questions: [
								{
									question: "Push them?",
									header: "Push",
									multiSelect: false,
									options: [
										{
											label: "Not yet",
											description: "Keep them local",
										},
										{
											label: "Push now",
											description: "Push to origin",
										},
									],
								},
							],
						},
					},
				],
			},
		},
		result(
			"u-answer",
			"2026-10-18T14:24:54.989Z",
			"toolu_ask",
			'The user answered: "Push them?"="Not yet". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.',
		),
		bash("a-3", "2026-10-18T14:25:02.000Z", "toolu_b1", "Verify the flake fix"),
		result("u-3", "2026-10-18T14:26:47.000Z", "toolu_b1", "ok"),
		bash("a-4", "2026-10-18T14:26:51.000Z", "toolu_b2", "Inspect the login item"),
		result("u-4", "2026-10-18T14:30:04.000Z", "toolu_b2", "ok"),
		bash("a-5", "2026-10-18T14:30:09.000Z", "toolu_b3", "Add the login refs"),
		result("u-5", "2026-10-18T14:30:10.000Z", "toolu_b3", "ok"),
		{
			type: "assistant",
			uuid: "a-6",
			timestamp: "2026-10-18T14:30:17.000Z",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "Found the login item.",
					},
				],
			},
		},
	];
}

describe("subagent slow commands while the parent waits for an answer", () =>
{
	beforeEach(() =>
	{
		vi.stubGlobal("innerHeight", 10_000);
	});

	/** The sixteen slow commands upstream tracked for the worker during the wait. */
	const worker = doAllWorker(
		"af8969df565542bf7",
		"Fix flaky tests",
		[
			"12:57:59",
			"13:00:17",
			"13:01:22",
			"13:01:37",
			"13:01:53",
			"13:05:32",
			"13:09:28",
			"13:11:21",
			"13:12:11",
			"13:13:00",
			"13:15:18",
			"13:18:34",
			"13:19:45",
			"13:22:13",
			"13:26:00",
			"13:26:32",
		].map((time, index) => [`2026-10-18T${time}.000Z`, `Stress step ${index + 1}`]),
	);

	it('draws "16 background commands completed" after the answer and before the run that follows it', () =>
	{
		const container = renderLines(doAllAnsweredQuestionRecords(), "normal", [worker]);
		const text = container.textContent;
		expect(
			{
				rows: [...container.querySelectorAll("[data-task-event-row]")].map((row) => row.textContent),
				order: /Not yet.*16 background commands completed.*Ran 3 commands/s.test(text),
			},
		).toStrictEqual(
			{
				rows: ["16 background commands completed"],
				order: true,
			},
		);
	});

	it("draws no idle row for the wait in Verbose", () =>
	{
		const container = renderLines(doAllAnsweredQuestionRecords(), "verbose", [worker]);
		expect(container.querySelectorAll("[data-task-event-row]").length).toBe(0);
	});
});

describe("delivered notifications with no tool group after them", () =>
{
	function trailingNotifications(descriptions: string[]): unknown[]
	{
		return [
			{
				type: "user",
				uuid: "u-1",
				message:
				{
					role: "user",
					content: "kick off the jobs",
				},
			},
			{
				type: "assistant",
				uuid: "a-1",
				parentUuid: "u-1",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "They are running.",
						},
					],
				},
			},
			...descriptions.map((description, index) => (
			{
				type: "user",
				uuid: `n-${index}`,
				parentUuid: index === 0 ? "a-1" : `n-${index - 1}`,
				promptSource: "system",
				turnOrigin: "task_notification",
				message:
				{
					role: "user",
					content: [
						"<task-notification>",
						`<task-id>b${index}</task-id>`,
						`<tool-use-id>toolu_elsewhere_${index}</tool-use-id>`,
						"<status>completed</status>",
						`<summary>Background command "${description}" completed (exit code 0)</summary>`,
						"</task-notification>",
					].join("\n"),
				},
			})),
		];
	}

	const rows = (container: HTMLElement) => (
	{
		rows: [...container.querySelectorAll("[data-task-event-row]")].map(
			(row) => row.querySelector("[data-turn-status]")?.textContent,
		),
		notices: container.querySelectorAll("[data-background-notice]").length,
	});

	it('draws three as one "3 background commands completed" row', () =>
	{
		const container = renderLines(trailingNotifications(["Build", "Lint", "Test"]));
		expect(rows(container)).toStrictEqual(
			{
				rows: ["3 background commands completed"],
				notices: 0,
			},
		);
	});

	it('draws one as "Background command completed· <description>"', () =>
	{
		const container = renderLines(trailingNotifications(["Build"]));
		expect(rows(container)).toStrictEqual(
			{
				rows: ["Background command completed· Build"],
				notices: 0,
			},
		);
	});
});

describe("a run of notices inside an expanded group", () =>
{
	function launch(id: string, uuid: string, parentUuid: string, description: string): unknown[]
	{
		return [
			{
				type: "assistant",
				uuid,
				parentUuid,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id,
							name: "Bash",
							input:
							{
								command: "pnpm test",
								description,
								run_in_background: true,
							},
						},
					],
				},
			},
			{
				type: "user",
				uuid: `r-${uuid}`,
				parentUuid: uuid,
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: id,
							content: "Command running in background",
						},
					],
				},
			},
		];
	}

	function delivered(
		uuid: string,
		parentUuid: string,
		taskId: string,
		toolUseId: string,
		status: string,
		summary: string,
	)
	{
		return {
			type: "user",
			uuid,
			parentUuid,
			promptSource: "system",
			turnOrigin: "task_notification",
			message:
			{
				role: "user",
				content: [
					"<task-notification>",
					`<task-id>${taskId}</task-id>`,
					`<tool-use-id>${toolUseId}</tool-use-id>`,
					`<status>${status}</status>`,
					`<summary>${summary}</summary>`,
					"</task-notification>",
				].join("\n"),
			},
		};
	}

	it('combines two folded completions into one "1 background command completed, 1 failed" step', () =>
	{
		const container = renderLines([
			{
				type: "user",
				uuid: "u-1",
				message:
				{
					role: "user",
					content: "run both in the background",
				},
			},
			...launch("toolu_build", "a-1", "u-1", "Build"),
			...launch("toolu_lint", "a-2", "r-a-1", "Lint"),
			delivered(
				"n-1",
				"r-a-2",
				"b1",
				"toolu_build",
				"completed",
				'Background command "Build" completed (exit code 0)',
			),
			delivered("n-2", "n-1", "b2", "toolu_lint", "failed", 'Background command "Lint" failed with exit code 1'),
			{
				type: "assistant",
				uuid: "a-3",
				parentUuid: "n-2",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Lint failed.",
						},
					],
				},
			},
		]);
		fireEvent.click(summaryButton(container, "Ran 2 commands, finished 2 background commands, 1 failed"));
		const notices = [...container.querySelectorAll("[data-background-notice]")];
		expect(
			notices.map((notice) => (
			{
				text: notice.textContent,
				title: notice.querySelector("bdi")?.getAttribute("title"),
				spans: [...(notice.querySelector("bdi")?.children ?? [])].map((span) => (
				{
					text: span.textContent,
					className: span.className,
				})),
			})),
		).toStrictEqual([
			{
				text: "1 background command completed, 1 failed",
				title: "1 background command completed, 1 failed",
				spans: [
					{
						text: "1 background command completed",
						className: "",
					},
					{
						text: ", ",
						className: "",
					},
					{
						text: "1 failed",
						className: "whitespace-nowrap text-danger",
					},
				],
			},
		]);
	});
});
