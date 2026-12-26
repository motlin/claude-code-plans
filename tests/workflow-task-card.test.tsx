// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {BackgroundTasksList} from "../src/components/panes/background-tasks-pane";
import {WorkflowTaskCard} from "../src/components/panes/workflow-task-card";
import type {SessionWorkflowRun} from "../src/lib/api/session-workflow-runs";
import type {BackgroundTask} from "../src/lib/background-tasks";
import type {WorkflowAgentEntry, WorkflowProgressEntry} from "../src/lib/workflow-progress";

const NOW = Date.parse("2026-10-19T12:00:07.000Z");
const STARTED_AT = Date.parse("2026-10-19T12:00:00.000Z");

beforeEach(() =>
{
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
});

function task(overrides: Partial<BackgroundTask> & Pick<BackgroundTask, "id">): BackgroundTask
{
	return {
		parentTaskId: null,
		toolUseId: null,
		kind: "workflow",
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

function run(overrides: Partial<SessionWorkflowRun> & Pick<SessionWorkflowRun, "taskId">): SessionWorkflowRun
{
	return {
		runId: `wf_${overrides.taskId}`,
		toolUseId: `toolu_${overrides.taskId}`,
		toolUseIds: [`toolu_${overrides.taskId}`],
		workflowName: "",
		scriptPath: "/fab/wf.js",
		transcriptDir: "/fab/transcripts",
		description: "",
		status: "running",
		summary: null,
		startedAt: STARTED_AT,
		durationMs: null,
		totalTokens: null,
		progress: [],
		...overrides,
	};
}

function done(index: number, label: string, phaseIndex: number, phaseTitle: string): WorkflowAgentEntry
{
	return {
		type: "workflow_agent",
		index,
		label,
		agentId: `a${index}`,
		state: "done",
		phaseIndex,
		phaseTitle,
		model: "claude-opus-5-5",
		startedAt: STARTED_AT,
		tokens: 49_700,
		durationMs: 6000,
	};
}

/** Upstream run 1 `upstream-sync-wf-test`: 3 Draft poems, then a Review, 198.8K tokens in 35s. */
const COMPLETED_RUN = run(
	{
		taskId: "waq2jn20y",
		workflowName: "upstream-sync-wf-test",
		description: "Tiny test: 3 parallel sea poems, then a one-word review",
		status: "completed",
		durationMs: 35_000,
		totalTokens: 198_800,
		progress: [
			{
				type: "workflow_phase",
				index: 0,
				title: "Draft",
			},
			{
				type: "workflow_phase",
				index: 1,
				title: "Review",
			},
			done(1, "poem-1", 0, "Draft"),
			done(2, "poem-2", 0, "Draft"),
			done(3, "poem-3", 0, "Draft"),
			done(4, "review", 1, "Review"),
		],
	},
);

/** One of `RUNNING_RUN`'s agents, writing in phase "Slow". */
function slow(index: number, label: string, overrides: Partial<WorkflowAgentEntry>): WorkflowAgentEntry
{
	return {
		type: "workflow_agent",
		index,
		label,
		agentId: `a${index}`,
		state: "progress",
		phaseIndex: 0,
		phaseTitle: "Slow",
		model: "claude-opus-5-5",
		startedAt: STARTED_AT,
		lastProgressAt: NOW,
		...overrides,
	};
}

/** One agent writing in phase "Slow", 7s in. */
const SLOW_PROGRESS: WorkflowProgressEntry[] = [
	{
		type: "workflow_phase",
		index: 0,
		title: "Slow",
	},
	slow(1, "story", {}),
];

const RUNNING_RUN = run(
	{
		taskId: "wn2xo9rjo",
		workflowName: "upstream-sync-wf-stop",
		description: "Test: one agent writes a 600-word lighthouse keeper story",
		progress: SLOW_PROGRESS,
	},
);

/** The failed agents under a running run's collapsed phase. */
const FAILED_LIST =
{
	name: "Failed agents",
};

function phaseLabels(): (string | null)[]
{
	return screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));
}

/** A running run's agent rows: the element holding each row's three cells. */
function runningRows(): HTMLElement[]
{
	return screen
		.getAllByRole("listitem")
		.filter((item) => item.className === "col-span-full grid grid-cols-subgrid")
		.map((item) => item.firstElementChild as HTMLElement);
}

function rowCells(row: HTMLElement): string[]
{
	return [...row.children].map((cell) => cell.textContent);
}

describe("WorkflowTaskCard", () =>
{
	it("renders a completed run muted with its duration, counts, tokens and collapsed phases", () =>
	{
		const {container} = render(
			<WorkflowTaskCard
				task={task(
					{
						id: "waq2jn20y",
						status: "completed",
					},
				)}
				run={COMPLETED_RUN}
			/>,
		);
		const card = container.firstElementChild;
		expect(card?.className).toBe("flex flex-col gap-[24px] text-pretty rounded-r6 bg-alpha-1 p-2 pb-3");
		const title = screen.getByText("upstream-sync-wf-test");
		expect(title.className).toBe("flex-1 min-w-0 text-body break-words text-balance text-ink-muted");
		// Upstream keeps a settled step label mounted as an inactive ShimmerText.
		expect(
			{
				tag: title.tagName,
				cds: title.dataset["cds"],
				shimmering: title.dataset["shimmering"],
			},
		).toStrictEqual(
			{
				tag: "SPAN",
				cds: "ShimmerText",
				shimmering: "false",
			},
		);
		expect(title.nextElementSibling?.textContent).toBe("35s");
		expect(title.nextElementSibling?.className).toBe("shrink-0 text-footnote text-ink-muted tabular-nums pe-0.75");
		const metaRows = [...container.querySelectorAll("span.flex.flex-wrap.items-baseline")].map((row) =>
			[...row.children].map((child) => child.textContent),
		);
		expect(metaRows).toStrictEqual([
			["Workflow", "Completed"],
			["4 agents", "198.8K tokens"],
		]);
		expect(screen.getByText("Tiny test: 3 parallel sea poems, then a one-word review").className).toBe(
			"block text-footnote text-ink-muted break-words",
		);
		expect(screen.getByText("Phases").className).toBe("text-footnote font-medium text-ink-muted");
		expect(phaseLabels()).toStrictEqual([
			"Phase: Draft, Done, 3 of 3 agents done",
			"Phase: Review, Done, 1 of 1 agent done",
		]);
		expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-expanded"))).toStrictEqual([
			"false",
			"false",
		]);
		expect(screen.queryByText("Agent")).toBeNull();
	});

	it("expands a finished phase into its agents table with Done checks, tokens and durations", () =>
	{
		render(
			<WorkflowTaskCard
				task={task(
					{
						id: "waq2jn20y",
						status: "completed",
					},
				)}
				run={COMPLETED_RUN}
			/>,
		);
		const draft = screen.getByRole(
			"button",
			{
				name: "Phase: Draft, Done, 3 of 3 agents done",
			},
		);
		fireEvent.click(draft);
		expect(draft.getAttribute("aria-expanded")).toBe("true");
		expect(draft.className).toBe(
			"text-start outline-none hide-focus-ring focus-visible:ring-focus w-full rounded-r3 px-2 pt-1 bg-alpha-1 pb-2",
		);
		expect(draft.parentElement?.className).toBe("flex flex-col gap-2 pb-3");
		const rows = screen.getAllByRole("listitem").filter((row) => row.className.startsWith("contents"));
		const table = rows[0]?.closest(".grid");
		expect(table?.className).toBe(
			"relative grid items-center gap-y-1 text-footnote gap-x-1 grid-cols-[1rem_minmax(0,1fr)_minmax(2.5625rem,max-content)_minmax(3.5rem,max-content)] @max-[22.5rem]/agents:grid-cols-[1rem_minmax(0,1fr)_minmax(3.5rem,max-content)]",
		);
		expect([...(table?.querySelectorAll(":scope > span") ?? [])].map((cell) => cell.textContent)).toStrictEqual([
			"",
			"Agent",
			"Tokens",
			"Time",
		]);
		expect(rows.map(rowCells)).toStrictEqual([
			["", "poem-1", "49.7K", "6s"],
			["", "poem-2", "49.7K", "6s"],
			["", "poem-3", "49.7K", "6s"],
		]);
		expect(rows.map((row) => row.className)).toStrictEqual([
			"contents text-ink-muted",
			"contents text-ink-muted",
			"contents text-ink-muted",
		]);
		expect(
			within(rows[0] ?? document.body).getByRole(
				"img",
				{
					name: "Done",
				},
			),
		).toBeTruthy();
	});

	it("shows an agent's isolation and tools used beside its label, listing the tools in the title", () =>
	{
		const progress: WorkflowProgressEntry[] = [
			{
				type: "workflow_phase",
				index: 0,
				title: "Draft",
			},
			{
				...done(1, "poem-1", 0, "Draft"),
				isolation: "worktree",
				toolsUsed: ["Bash", "StructuredOutput"],
			},
			{
				...done(2, "poem-2", 0, "Draft"),
				toolsUsed: ["Read"],
			},
			done(3, "poem-3", 0, "Draft"),
		];
		render(
			<WorkflowTaskCard
				task={task(
					{
						id: "waq2jn20y",
						status: "completed",
					},
				)}
				run={
				{
					...COMPLETED_RUN,
					progress,
				}}
			/>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Phase: Draft, Done, 3 of 3 agents done",
				},
			),
		);
		const rows = screen.getAllByRole("listitem").filter((row) => row.className.startsWith("contents"));
		expect(rows.map(rowCells)).toStrictEqual([
			["", "poem-1worktree2 tools", "49.7K", "6s"],
			["", "poem-21 tool", "49.7K", "6s"],
			["", "poem-3", "49.7K", "6s"],
		]);
		const chip = screen.getByText("2 tools");
		expect(chip.getAttribute("title")).toBe("Bash, StructuredOutput");
		expect(chip.className).toBe("shrink-0 whitespace-nowrap text-ink-muted");
		const isolation = screen.getByText("worktree");
		expect(
			{
				title: isolation.getAttribute("title"),
				className: isolation.className,
			},
		).toStrictEqual(
			{
				title: "Ran with isolation: worktree",
				className: "shrink-0 whitespace-nowrap text-ink-muted",
			},
		);
	});

	it("opens a running run's phases with each agent's status word, and an upcoming phase as pending", () =>
	{
		const {container} = render(
			<WorkflowTaskCard
				task={task(
					{
						id: "wn2xo9rjo",
					},
				)}
				run={
				{
					...RUNNING_RUN,
					progress: [
						{
							type: "workflow_phase",
							index: 1,
							title: "Land",
						},
						...SLOW_PROGRESS,
					],
				}}
			/>,
		);
		expect(container.querySelector("[data-cds=ShimmerText]")?.className).toBe(
			"flex-1 min-w-0 text-body break-words text-balance text-primary",
		);
		const metaRows = [...container.querySelectorAll("span.flex.flex-wrap.items-baseline")].map((row) =>
			[...row.children].map((child) => child.textContent),
		);
		expect(metaRows).toStrictEqual([["Workflow", "7s"], ["1 agent"]]);
		expect(screen.getByText("Phases").className).toBe("text-footnote font-medium text-primary");
		const slow = screen.getByRole(
			"button",
			{
				name: "Phase: Slow, Running, 0 of 1 agent done",
			},
		);
		expect(slow.getAttribute("aria-expanded")).toBe("true");
		const [row] = runningRows();
		expect(rowCells(row ?? document.body)).toStrictEqual(["", "story", "Running"]);
		expect(row?.className).toBe(
			"col-span-full grid min-h-5 min-w-0 grid-cols-subgrid items-center text-footnote text-muted-as-secondary",
		);
		const word = row?.querySelector<HTMLElement>("[data-cds=ShimmerText]");
		expect(
			{
				text: word?.textContent,
				shimmering: word?.dataset["shimmering"],
				variant: word?.dataset["variant"],
			},
		).toStrictEqual(
			{
				text: "Running",
				shimmering: "true",
				variant: "secondary",
			},
		);
		expect(screen.queryByText("Agent")).toBeNull();
		expect(
			screen.getByRole(
				"img",
				{
					name: "0 of 1 agents done, 1 running, 0 stalled, 0 failed",
				},
			),
		).toBeTruthy();
		const upcoming = screen.getByRole(
			"button",
			{
				name: "Phase: Land, Pending",
			},
		);
		expect(upcoming.getAttribute("aria-expanded")).toBe("false");
		fireEvent.click(upcoming);
		expect(upcoming.closest("li")?.textContent).toBe("LandNo agents have started yet");
	});

	it("words each state of a running run's agents, and opens a failed agent's error, from its row or its collapsed phase", () =>
	{
		const {container} = render(
			<WorkflowTaskCard
				task={task(
					{
						id: "wn2xo9rjo",
					},
				)}
				run={
				{
					...RUNNING_RUN,
					progress: [
						slow(
							1,
							"counted",
							{
								tokens: 49_700,
								isolation: "worktree",
								toolsUsed: ["Read"],
							},
						),
						slow(
							2,
							"stuck",
							{
								lastProgressAt: NOW - 3 * 60_000 - 20_000,
							},
						),
						slow(
							3,
							"broken",
							{
								state: "error",
								error: "Fab agent error",
							},
						),
						slow(
							4,
							"silent",
							{
								state: "error",
							},
						),
						done(5, "finished", 0, "Slow"),
						{
							type: "workflow_agent",
							index: 6,
							label: "waiting",
							state: "start",
							phaseIndex: 0,
						},
						...[7, 8, 9].map((index) =>
							slow(
								index,
								`broken-${index}`,
								{
									state: "error",
									error: `Fab agent error ${index}`,
								},
							),
						),
					],
				}}
			/>,
		);
		const rows = runningRows();
		expect(rows.map(rowCells)).toStrictEqual([
			["", "countedworktree1 tool", "Running49.7K tokens"],
			["", "stuck", "Stalled 3m"],
			["", "broken", "Failed"],
			["", "silent", "Failed"],
			["", "finished", "6s"],
			["", "waiting", "Queued"],
			["", "broken-7", "Failed"],
			["", "broken-8", "Failed"],
			["", "broken-9", "Failed"],
		]);
		expect(rows.map((row) => row.tagName)).toStrictEqual([
			"DIV",
			"DIV",
			"BUTTON",
			"DIV",
			"DIV",
			"DIV",
			"BUTTON",
			"BUTTON",
			"BUTTON",
		]);
		expect(rows.map((row) => row.querySelector("[role=img]")?.getAttribute("aria-label") ?? null)).toStrictEqual([
			null,
			null,
			null,
			null,
			"Done",
			null,
			null,
			null,
			null,
		]);
		expect(container.querySelector(".sr-only")?.textContent).toBe("49.7K tokens");
		expect(screen.getByText("Stalled 3m").className).toBe("text-warning");
		expect(screen.getAllByText("Failed").map((word) => word.className)).toStrictEqual(
			Array.from(
				{
					length: 5,
				},
				() => "text-danger",
			),
		);

		fireEvent.click(rows[2] ?? document.body);
		const popup = screen.getByRole(
			"dialog",
			{
				name: "broken",
			},
		);
		expect([...(popup.querySelector(".gap-sm")?.children ?? [])].map((child) => child.textContent)).toStrictEqual([
			"broken",
			"Fab agent error",
		]);
		expect(screen.queryByRole("list", FAILED_LIST)).toBeNull();

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Phase: Slow/u,
				},
			),
		);
		const failedList = screen.getByRole("list", FAILED_LIST);
		expect(failedList.className).toBe("flex flex-col pb-1.5 text-footnote text-muted-as-secondary");
		expect([...failedList.children].map((item) => item.textContent)).toStrictEqual([
			"broken: Fab agent error",
			"silentFailed",
			"broken-7: Fab agent error 7",
			"and 2 more failed",
		]);
		expect(
			within(failedList)
				.getAllByRole("button")
				.map((button) => button.getAttribute("aria-label")),
		).toStrictEqual(["broken: failed", "broken-7: failed"]);

		fireEvent.click(
			within(failedList).getByRole(
				"button",
				{
					name: "broken-7: failed",
				},
			),
		);
		const listPopup = screen.getByRole(
			"dialog",
			{
				name: "broken-7",
			},
		);
		expect(
			[...(listPopup.querySelector(".gap-sm")?.children ?? [])].map((child) => child.textContent),
		).toStrictEqual(["broken-7", "Fab agent error 7"]);
	});

	it("lists a running phase's first 10 agents, then failed and stalled ones, and pages the rest by 20", () =>
	{
		const failed = [15, 30];
		const stalled = 12;
		const progress = Array.from(
			{
				length: 35,
			},
			(_, index) =>
				slow(
					index,
					`agent-${index}`,
					{
						state: failed.includes(index) ? "error" : "progress",
						lastProgressAt: index === stalled ? NOW - 2 * 60_000 : NOW,
					},
				),
		);
		render(
			<WorkflowTaskCard
				task={task(
					{
						id: "wn2xo9rjo",
					},
				)}
				run={
				{
					...RUNNING_RUN,
					progress,
				}}
			/>,
		);
		const labels = () => runningRows().map((row) => rowCells(row)[1]);
		const pager = () =>
			screen.getByRole(
				"button",
				{
					name: /^Show (more|less)$/u,
				},
			);
		const agents = (indexes: number[]) => indexes.map((index) => `agent-${index}`);
		const promoted = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 15, 30, 12];
		const nextPage = [10, 11, 13, 14, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32];
		expect(labels()).toStrictEqual(agents(promoted));
		expect(pager().textContent).toBe("Show more");
		expect(pager().getAttribute("aria-expanded")).toBe("false");

		fireEvent.click(pager());
		expect(labels()).toStrictEqual(agents([...promoted, ...nextPage]));
		expect(pager().textContent).toBe("Show more");

		fireEvent.click(pager());
		expect(labels()).toStrictEqual(agents([...promoted, ...nextPage, 33, 34]));
		expect(pager().textContent).toBe("Show less");
		expect(pager().getAttribute("aria-expanded")).toBe("true");

		fireEvent.click(pager());
		expect(labels()).toStrictEqual(agents(promoted));
	});

	it("shows a stopped run's stopped phase and its summary region", () =>
	{
		const stopped = run(
			{
				...RUNNING_RUN,
				status: "stopped",
				summary: 'Workflow "upstream-sync-wf-stop" stopped: the user stopped it',
				durationMs: 4000,
			},
		);
		render(
			<WorkflowTaskCard
				task={task(
					{
						id: "wn2xo9rjo",
						status: "stopped",
					},
				)}
				run={stopped}
			/>,
		);
		expect(phaseLabels()).toStrictEqual(["Phase: Slow, Stopped, 0 of 1 agent done"]);
		expect(
			screen.getByRole(
				"region",
				{
					name: "Stopped",
				},
			).textContent,
		).toBe("The user stopped it");
	});

	it("tints a failed run's summary region and marks its status in danger ink", () =>
	{
		const failed = run(
			{
				...COMPLETED_RUN,
				status: "failed",
				summary: 'Workflow "upstream-sync-wf-test" failed: script threw',
			},
		);
		render(
			<WorkflowTaskCard
				task={task(
					{
						id: "waq2jn20y",
						status: "failed",
					},
				)}
				run={failed}
			/>,
		);
		expect(screen.getByText("Failed").className).toBe("text-danger");
		const region = screen.getByRole(
			"region",
			{
				name: "Error",
			},
		);
		expect(region.textContent).toBe("Script threw");
		expect(region.parentElement?.getAttribute("style")).toBe(
			"background: color-mix(in srgb, var(--color-fill-danger) 8%, transparent);",
		);
	});

	it("falls back to the task's own description with no run", () =>
	{
		render(
			<WorkflowTaskCard
				task={task(
					{
						id: "wx",
						description: "fab-flow",
						status: "completed",
					},
				)}
			/>,
		);
		expect(screen.getByText("fab-flow")).toBeTruthy();
		expect(screen.queryByText("Phases")).toBeNull();
	});
});

describe("BackgroundTasksList workflows", () =>
{
	it("draws a workflow task as its workflow card, matched to its run by task id", () =>
	{
		const {container} = render(
			<BackgroundTasksList
				groups={
				{
					running: [
						task(
							{
								id: "wn2xo9rjo",
								description: "upstream-sync-wf-stop",
							},
						),
					],
					finished: [],
				}}
				workflowRuns={[RUNNING_RUN]}
			/>,
		);
		expect(container.querySelector("[data-task-id=wn2xo9rjo]")).not.toBeNull();
		expect(container.querySelector("button[data-background-task]")).toBeNull();
		expect(
			screen.getByRole(
				"button",
				{
					name: "Phase: Slow, Running, 0 of 1 agent done",
				},
			),
		).toBeTruthy();
	});
});
