import
{
	appendFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import {open} from "node:fs/promises";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";
import {SessionWorkflowRunsResponse} from "../src/lib/api/session-workflow-runs";
import {collectJsonlFiles, scanByteCount, scanTimeoutMilliseconds, selectFilesForScan} from "./jsonl-corpus";
import
{
	WorkflowAgentMetaSchema,
	WorkflowJournalEventSchema,
	WorkflowLaunchResultSchema,
	WorkflowRunFileSchema,
	readLaunchedScriptPath,
	readWorkflowRuns,
	workflowSessionIdForPath,
	type WorkflowRun,
} from "../src/lib/workflow-runs";
import {SIGNATURE_BYTES} from "../src/lib/incremental-jsonl";
import {currentPerfCounters, withPerfScope} from "../src/lib/perf/server-scope";
import {agentState} from "../src/lib/workflow-progress";
import {runSizeCounts} from "../src/lib/workflow-size-warning";

const SESSION = "1ff9ad30-4e13-4af4-8d20-31a37088f09f";
const RUN = "wf_b3195248-105";

let projectsDir: string;
let projectDir: string;
let sessionDir: string;
let transcriptPath: string;

beforeEach(() =>
{
	projectsDir = mkdtempSync(join(tmpdir(), "workflow-runs-"));
	projectDir = join(projectsDir, "-Users-alice-projects-outline");
	sessionDir = join(projectDir, SESSION);
	transcriptPath = join(projectDir, `${SESSION}.jsonl`);
	mkdirSync(
		sessionDir,
		{
			recursive: true,
		},
	);
});

afterEach(() =>
{
	rmSync(
		projectsDir,
		{
			recursive: true,
			force: true,
		},
	);
});

function writeTranscript(records: readonly unknown[]): void
{
	writeFileSync(transcriptPath, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
}

function launch(toolUseId: string, taskId: string, timestamp: string, runId = RUN): Record<string, unknown>
{
	return {
		type: "user",
		timestamp,
		message:
		{
			role: "user",
			content: [
				{
					tool_use_id: toolUseId,
					type: "tool_result",
					content: [
						{
							type: "text",
							text: "Workflow launched",
						},
					],
				},
			],
		},
		toolUseResult:
		{
			status: "async_launched",
			taskId,
			taskType: "local_workflow",
			workflowName: "outline-upstream-sync",
			runId,
			summary: "Feature-by-feature parity investigation",
			transcriptDir: join(sessionDir, "subagents", "workflows", runId),
			scriptPath: join(sessionDir, "workflows", "scripts", `outline-upstream-sync-${runId}.js`),
		},
	};
}

function notificationText(taskId: string, toolUseId: string, status: string, summary: string): string
{
	return [
		"<task-notification>",
		`<task-id>${taskId}</task-id>`,
		`<tool-use-id>${toolUseId}</tool-use-id>`,
		`<output-file>/private/tmp/tasks/${taskId}.output</output-file>`,
		`<status>${status}</status>`,
		`<summary>${summary}</summary>`,
		"<usage><duration_ms>4210</duration_ms></usage>",
		"</task-notification>",
	].join("\n");
}

function queuedNotification(text: string): Record<string, unknown>
{
	return {
		type: "queue-operation",
		operation: "enqueue",
		timestamp: "2026-10-01T12:10:00.000Z",
		content: text,
	};
}

function userNotification(text: string): Record<string, unknown>
{
	return {
		type: "user",
		timestamp: "2026-10-01T12:10:01.000Z",
		message:
		{
			role: "user",
			content: text,
		},
	};
}

function writeRunFile(run: Record<string, unknown>): void
{
	mkdirSync(
		join(sessionDir, "workflows"),
		{
			recursive: true,
		},
	);
	writeFileSync(join(sessionDir, "workflows", `${RUN}.json`), JSON.stringify(run));
}

function writeScript(source: string): void
{
	const scriptsDir = join(sessionDir, "workflows", "scripts");
	mkdirSync(
		scriptsDir,
		{
			recursive: true,
		},
	);
	writeFileSync(join(scriptsDir, `outline-upstream-sync-${RUN}.js`), source);
}

const transcriptDir = (): string => join(sessionDir, "subagents", "workflows", RUN);

function writeJournal(events: readonly unknown[]): void
{
	mkdirSync(
		transcriptDir(),
		{
			recursive: true,
		},
	);
	writeFileSync(
		join(transcriptDir(), "journal.jsonl"),
		events.map((event) => JSON.stringify(event)).join("\n") + "\n",
	);
}

function writeAgent(
	agentId: string,
	meta: Record<string, unknown>,
	startedAtMs: number,
	lastProgressAtMs: number,
	transcript: readonly unknown[] = [{}],
): void
{
	const metaPath = join(transcriptDir(), `agent-${agentId}.meta.json`);
	const jsonlPath = join(transcriptDir(), `agent-${agentId}.jsonl`);
	writeFileSync(metaPath, JSON.stringify(meta));
	writeFileSync(jsonlPath, transcript.map((record) => JSON.stringify(record)).join("\n") + "\n");
	utimesSync(metaPath, startedAtMs / 1000, startedAtMs / 1000);
	utimesSync(jsonlPath, lastProgressAtMs / 1000, lastProgressAtMs / 1000);
}

/** An assistant record; the CLI writes an API error message with an all-zero usage. */
function assistantRecord(text: string, isApiErrorMessage: boolean): Record<string, unknown>
{
	return {
		type: "assistant",
		...(isApiErrorMessage
			?
				{
					isApiErrorMessage,
				}
			: {}),
		message:
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text,
				},
			],
			usage:
			{
				input_tokens: isApiErrorMessage ? 0 : 1,
				cache_read_input_tokens: isApiErrorMessage ? 0 : 2,
				cache_creation_input_tokens: isApiErrorMessage ? 0 : 3,
				output_tokens: isApiErrorMessage ? 0 : 4,
			},
		},
	};
}

const launchFields = () => (
{
	runId: RUN,
	workflowName: "outline-upstream-sync",
	scriptPath: join(sessionDir, "workflows", "scripts", `outline-upstream-sync-${RUN}.js`),
	transcriptDir: transcriptDir(),
	description: "Feature-by-feature parity investigation",
});

describe("readWorkflowRuns", () =>
{
	it("reads a completed run's progress, duration and tokens from workflows/<runId>.json", async () =>
	{
		writeTranscript([
			launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z"),
			userNotification(
				notificationText(
					"wxkmbdj52",
					"toolu_A",
					"completed",
					'Dynamic workflow "Feature-by-feature parity investigation" completed',
				),
			),
		]);
		writeRunFile(
			{
				runId: RUN,
				timestamp: "2026-10-01T12:10:00.000Z",
				taskId: "wxkmbdj52",
				script: "export const meta = {name: 'outline-upstream-sync'}",
				scriptPath: join(sessionDir, "workflows", "scripts", `outline-upstream-sync-${RUN}.js`),
				result:
				{
					investigated: 2,
				},
				agentCount: 1,
				logs: ["started"],
				durationMs: 600_000,
				summary: "Feature-by-feature parity investigation",
				workflowName: "outline-upstream-sync",
				status: "completed",
				startTime: 1_790_971_610_323,
				phases: [
					{
						title: "Broad",
						detail: "inventory",
					},
				],
				defaultModel: "claude-opus-5-5",
				workflowProgress: [
					{
						type: "workflow_phase",
						index: 1,
						title: "Broad",
					},
					{
						type: "workflow_agent",
						index: 1,
						label: "local-inventory",
						phaseIndex: 1,
						phaseTitle: "Broad",
						agentId: "ae56daa7cd7cf957b",
						model: "claude-opus-5-5",
						state: "done",
						startedAt: 1_790_971_610_335,
						lastProgressAt: 1_790_971_610_335,
						tokens: 1200,
						durationMs: 5000,
					},
				],
				totalTokens: 198_800,
				totalToolCalls: 12,
			},
		);

		expect(await readWorkflowRuns(transcriptPath)).toStrictEqual<WorkflowRun[]>([
			{
				...launchFields(),
				taskId: "wxkmbdj52",
				toolUseId: "toolu_A",
				toolUseIds: ["toolu_A"],
				status: "completed",
				summary: 'Dynamic workflow "Feature-by-feature parity investigation" completed',
				startedAt: 1_790_971_610_323,
				durationMs: 600_000,
				totalTokens: 198_800,
				progress: [
					{
						type: "workflow_phase",
						index: 1,
						title: "Broad",
					},
					{
						type: "workflow_agent",
						index: 1,
						label: "local-inventory",
						phaseIndex: 1,
						phaseTitle: "Broad",
						agentId: "ae56daa7cd7cf957b",
						model: "claude-opus-5-5",
						state: "done",
						startedAt: 1_790_971_610_335,
						lastProgressAt: 1_790_971_610_335,
						tokens: 1200,
						durationMs: 5000,
					},
				],
			},
		]);
	});

	it("synthesizes a running run's progress from its journal and agent files", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "started",
				key: "v2:aa",
				agentId: "a1",
				label: "ours:sidebar",
				phase: "Inventory",
			},
			{
				type: "started",
				key: "v2:bb",
				agentId: "a2",
			},
			{
				type: "result",
				key: "v2:aa",
				agentId: "a1",
				result:
				{
					file: "/tmp/sidebar.json",
					count: 3,
				},
			},
			{
				type: "started",
				key: "v2:cc",
				agentId: "a3",
				label: "limited",
				phase: "Diff",
			},
			{
				type: "failed",
				key: "v2:cc",
				agentId: "a3",
			},
			{
				type: "started",
				key: "v2:dd",
				agentId: "a4",
				label: "unexplained",
				phase: "Diff",
			},
			{
				type: "failed",
				key: "v2:dd",
				agentId: "a4",
			},
		]);
		writeAgent(
			"a1",
			{
				agentType: "workflow-subagent",
				description: "ours:sidebar",
				workflowPhase: "Inventory",
				spawnDepth: 1,
				requestShape: "foreground",
				requestNonInteractive: false,
				model: "claude-opus-5-5",
			},
			1_790_000_000_000,
			1_790_000_060_000,
		);
		writeAgent(
			"a2",
			{
				agentType: "workflow-subagent",
				description: "upstream:sidebar",
				workflowPhase: "Diff",
				spawnDepth: 1,
				requestShape: "foreground",
				requestNonInteractive: false,
			},
			1_790_000_001_000,
			1_790_000_090_000,
			// Still running, so an API error it may yet get past is not its failure.
			[assistantRecord("API Error: made-up overload", true)],
		);
		writeAgent(
			"a3",
			{
				agentType: "workflow-subagent",
			},
			1_790_000_002_000,
			1_790_000_091_000,
			[
				assistantRecord("Reading the made-up file.", false),
				assistantRecord("You've hit your made-up limit", true),
			],
		);
		writeAgent(
			"a4",
			{
				agentType: "workflow-subagent",
			},
			1_790_000_003_000,
			1_790_000_092_000,
			[
				assistantRecord("API Error: made-up overload", true),
				assistantRecord("Waiting for the made-up gate.", false),
			],
		);

		expect(await readWorkflowRuns(transcriptPath)).toStrictEqual<WorkflowRun[]>([
			{
				...launchFields(),
				taskId: "wxkmbdj52",
				toolUseId: "toolu_A",
				toolUseIds: ["toolu_A"],
				status: "running",
				summary: null,
				startedAt: Date.parse("2026-10-01T12:00:00.000Z"),
				durationMs: null,
				totalTokens: null,
				progress: [
					{
						type: "workflow_phase",
						index: 1,
						title: "Inventory",
					},
					{
						type: "workflow_phase",
						index: 2,
						title: "Diff",
					},
					{
						type: "workflow_agent",
						index: 1,
						label: "ours:sidebar",
						agentId: "a1",
						state: "done",
						phaseIndex: 1,
						phaseTitle: "Inventory",
						startedAt: 1_790_000_000_000,
						lastProgressAt: 1_790_000_060_000,
					},
					{
						type: "workflow_agent",
						index: 2,
						label: "upstream:sidebar",
						agentId: "a2",
						state: "progress",
						phaseIndex: 2,
						phaseTitle: "Diff",
						startedAt: 1_790_000_001_000,
						lastProgressAt: 1_790_000_090_000,
					},
					{
						type: "workflow_agent",
						index: 3,
						label: "limited",
						agentId: "a3",
						state: "error",
						phaseIndex: 2,
						phaseTitle: "Diff",
						startedAt: 1_790_000_002_000,
						lastProgressAt: 1_790_000_091_000,
						tokens: 10,
						error: "You've hit your made-up limit",
					},
					{
						type: "workflow_agent",
						index: 4,
						label: "unexplained",
						agentId: "a4",
						state: "error",
						phaseIndex: 2,
						phaseTitle: "Diff",
						startedAt: 1_790_000_003_000,
						lastProgressAt: 1_790_000_092_000,
						tokens: 10,
					},
				],
			},
		]);
	});

	describe("a running run's phases", () =>
	{
		const phaseEntry = (index: number, title: string) => (
		{
			type: "workflow_phase",
			index,
			title,
		});
		const agentEntry = (index: number, agentId: string, phaseIndex: number, phaseTitle: string) => (
		{
			type: "workflow_agent",
			index,
			label: agentId,
			agentId,
			state: "progress",
			phaseIndex,
			phaseTitle,
		});

		beforeEach(() =>
		{
			writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
			writeJournal([
				{
					type: "launched",
				},
				{
					type: "started",
					key: "v2:aa",
					agentId: "a1",
					label: "a1",
					phase: "Inventory",
				},
				{
					type: "started",
					key: "v2:bb",
					agentId: "a2",
					label: "a2",
					phase: "Extra",
				},
			]);
		});

		it("start with the script's declared phases, then the undeclared ones as they appear", async () =>
		{
			writeScript(`export const meta = { name: 'x', description: 'y', phases: [ { title: 'Plan' }, { title: 'Inventory', detail: 'd' }, { title: 'Land' } ] }
agent('p')
`);

			expect((await readWorkflowRuns(transcriptPath))[0]?.progress).toStrictEqual([
				phaseEntry(1, "Plan"),
				phaseEntry(2, "Inventory"),
				phaseEntry(3, "Land"),
				phaseEntry(4, "Extra"),
				agentEntry(1, "a1", 2, "Inventory"),
				agentEntry(2, "a2", 4, "Extra"),
			]);
		});

		it.each([
			["is missing", null],
			["has no literal phases", "export const meta = make()\n"],
		])("come from the journal alone when the script %s", async (_, script) =>
		{
			if (script !== null) writeScript(script);

			expect((await readWorkflowRuns(transcriptPath))[0]?.progress).toStrictEqual([
				phaseEntry(1, "Inventory"),
				phaseEntry(2, "Extra"),
				agentEntry(1, "a1", 1, "Inventory"),
				agentEntry(2, "a2", 2, "Extra"),
			]);
		});
	});

	it("carries a journal result's toolsUsed onto a running run's agent entry", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "started",
				key: "v2:aa",
				agentId: "a1",
				label: "probe",
				phase: "Inventory",
			},
			{
				type: "result",
				key: "v2:aa",
				agentId: "a1",
				result: null,
				toolsUsed: ["Bash", "StructuredOutput"],
			},
		]);

		expect((await readWorkflowRuns(transcriptPath))[0]?.progress).toStrictEqual([
			{
				type: "workflow_phase",
				index: 1,
				title: "Inventory",
			},
			{
				type: "workflow_agent",
				index: 1,
				label: "probe",
				agentId: "a1",
				state: "done",
				phaseIndex: 1,
				phaseTitle: "Inventory",
				toolsUsed: ["Bash", "StructuredOutput"],
			},
		]);
	});

	it("carries a journal result's toolsUsed onto a completed run's agent entry by agent id", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeRunFile(
			{
				runId: RUN,
				timestamp: "2026-10-01T12:10:00.000Z",
				taskId: "wxkmbdj52",
				script: "",
				scriptPath: join(sessionDir, "workflows", "scripts", `outline-upstream-sync-${RUN}.js`),
				result: null,
				agentCount: 2,
				logs: [],
				durationMs: 600_000,
				summary: "Feature-by-feature parity investigation",
				workflowName: "outline-upstream-sync",
				status: "completed",
				startTime: 1_790_971_610_323,
				phases: [],
				defaultModel: "claude-opus-5-5",
				workflowProgress: [
					{
						type: "workflow_agent",
						index: 1,
						label: "one",
						agentId: "a1",
						state: "done",
					},
					{
						type: "workflow_agent",
						index: 2,
						label: "two",
						agentId: "a2",
						state: "done",
					},
				],
				totalTokens: 0,
				totalToolCalls: 0,
			},
		);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "started",
				key: "v2:aa",
				agentId: "a1",
			},
			{
				type: "result",
				key: "v2:aa",
				agentId: "a1",
				result: null,
				toolsUsed: ["Read"],
			},
			{
				type: "started",
				key: "v2:bb",
				agentId: "a2",
			},
			{
				type: "result",
				key: "v2:bb",
				agentId: "a2",
				result: null,
			},
		]);

		expect((await readWorkflowRuns(transcriptPath))[0]?.progress).toStrictEqual([
			{
				type: "workflow_agent",
				index: 1,
				label: "one",
				agentId: "a1",
				state: "done",
				toolsUsed: ["Read"],
			},
			{
				type: "workflow_agent",
				index: 2,
				label: "two",
				agentId: "a2",
				state: "done",
			},
		]);
	});

	it("marks failed journal agents as errors", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "started",
				key: "v2:aa",
				agentId: "a1",
				label: "probe",
				phase: "Inventory",
			},
			{
				type: "failed",
				key: "v2:aa",
				agentId: "a1",
			},
		]);

		expect((await readWorkflowRuns(transcriptPath))[0]?.progress).toStrictEqual([
			{
				type: "workflow_phase",
				index: 1,
				title: "Inventory",
			},
			{
				type: "workflow_agent",
				index: 1,
				label: "probe",
				agentId: "a1",
				state: "error",
				phaseIndex: 1,
				phaseTitle: "Inventory",
			},
		]);
	});

	it("keeps each agent-less journal failure as its own error entry", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "started",
				key: "K1",
				agentId: "a1",
				label: "one",
				phase: "P",
			},
			{
				type: "failed",
				key: "K2",
				agentId: "",
			},
			{
				type: "failed",
				key: "K3",
				agentId: "",
			},
		]);

		expect((await readWorkflowRuns(transcriptPath))[0]?.progress).toStrictEqual([
			{
				type: "workflow_phase",
				index: 1,
				title: "P",
			},
			{
				type: "workflow_agent",
				index: 1,
				label: "one",
				agentId: "a1",
				state: "progress",
				phaseIndex: 1,
				phaseTitle: "P",
			},
			{
				type: "workflow_agent",
				index: 2,
				label: "Agent",
				agentId: "",
				state: "error",
			},
			{
				type: "workflow_agent",
				index: 3,
				label: "Agent",
				agentId: "",
				state: "error",
			},
		]);
	});

	it("upgrades an agent-less failure to the agent a later start with its key names", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "failed",
				key: "K1",
				agentId: "",
			},
			{
				type: "started",
				key: "K1",
				agentId: "a1",
				label: "retry",
			},
		]);

		expect((await readWorkflowRuns(transcriptPath))[0]?.progress).toStrictEqual([
			{
				type: "workflow_agent",
				index: 1,
				label: "retry",
				agentId: "a1",
				state: "progress",
			},
		]);
	});

	it("counts only started agents on a live run: queued agents are never journaled", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeJournal([
			{
				type: "launched",
			},
			...["a1", "a2", "a3"].map((agentId) => (
			{
				type: "started",
				key: `K-${agentId}`,
				agentId,
				label: agentId,
			})),
		]);

		const agents = ((await readWorkflowRuns(transcriptPath))[0]?.progress ?? []).filter(
			(entry) => entry.type === "workflow_agent",
		);
		expect(agents.map((entry) => [entry.agentId, entry.queuedAt, agentState(entry)])).toStrictEqual([
			["a1", undefined, "running"],
			["a2", undefined, "running"],
			["a3", undefined, "running"],
		]);
	});

	it("reads a running agent's tokens from the last usage in its transcript tail", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "started",
				key: "K1",
				agentId: "a1",
				label: "one",
			},
			{
				type: "started",
				key: "K2",
				agentId: "a2",
				label: "two",
			},
		]);
		const usageLine = (usage: readonly [number, number, number, number]): string =>
			JSON.stringify(
				{
					type: "assistant",
					message:
					{
						role: "assistant",
						usage:
						{
							input_tokens: usage[0],
							cache_read_input_tokens: usage[1],
							cache_creation_input_tokens: usage[2],
							output_tokens: usage[3],
						},
					},
				},
			);
		writeFileSync(
			join(transcriptDir(), "agent-a1.jsonl"),
			[
				usageLine([3, 1000, 200, 50]),
				JSON.stringify(
					{
						type: "user",
						message:
						{
							role: "user",
							content: "next",
						},
					},
				),
				usageLine([5, 2000, 300, 80]),
			].join("\n") + "\n",
		);
		utimesSync(join(transcriptDir(), "agent-a1.jsonl"), 1_790_000_060, 1_790_000_060);

		const [run] = await readWorkflowRuns(transcriptPath);
		expect(run?.progress).toStrictEqual([
			{
				type: "workflow_agent",
				index: 1,
				label: "one",
				agentId: "a1",
				state: "progress",
				lastProgressAt: 1_790_000_060_000,
				tokens: 2385,
			},
			{
				type: "workflow_agent",
				index: 2,
				label: "two",
				agentId: "a2",
				state: "progress",
			},
		]);
		expect(run === undefined ? null : runSizeCounts(run)).toStrictEqual(
			{
				scheduledAgents: 2,
				startedAgents: 2,
				totalTokens: 2385,
			},
		);
	});

	it("reads a stopped run's status and summary from its task-notification", async () =>
	{
		writeTranscript([
			launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z"),
			queuedNotification(
				notificationText("wxkmbdj52", "toolu_A", "killed", 'Workflow "outline-upstream-sync" was killed'),
			),
			userNotification(
				notificationText("wxkmbdj52", "toolu_A", "killed", 'Workflow "outline-upstream-sync" was killed'),
			),
		]);

		expect(await readWorkflowRuns(transcriptPath)).toStrictEqual<WorkflowRun[]>([
			{
				...launchFields(),
				taskId: "wxkmbdj52",
				toolUseId: "toolu_A",
				toolUseIds: ["toolu_A"],
				status: "stopped",
				summary: 'Workflow "outline-upstream-sync" was killed',
				startedAt: Date.parse("2026-10-01T12:00:00.000Z"),
				durationMs: 4210,
				totalTokens: null,
				progress: [],
			},
		]);
	});

	it("reads a failed run's status and error from workflows/<runId>.json when no task-notification arrived", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeRunFile(
			{
				runId: RUN,
				timestamp: "2026-10-01T12:10:00.000Z",
				taskId: "wxkmbdj52",
				script: "export const meta = {name: 'outline-upstream-sync'}",
				scriptPath: join(sessionDir, "workflows", "scripts", `outline-upstream-sync-${RUN}.js`),
				result: null,
				error: "TelemetrySafeError: WorktreeCreate hook failed",
				agentCount: 1,
				logs: [],
				durationMs: 1_709_896,
				summary: "Feature-by-feature parity investigation",
				workflowName: "outline-upstream-sync",
				status: "failed",
				startTime: 1_790_971_610_323,
				phases: [
					{
						title: "Broad",
						detail: "inventory",
					},
				],
				defaultModel: "claude-opus-5-5",
				workflowProgress: [
					{
						type: "workflow_phase",
						index: 1,
						title: "Broad",
					},
				],
				totalTokens: 0,
				totalToolCalls: 0,
			},
		);

		expect(await readWorkflowRuns(transcriptPath)).toStrictEqual<WorkflowRun[]>([
			{
				...launchFields(),
				taskId: "wxkmbdj52",
				toolUseId: "toolu_A",
				toolUseIds: ["toolu_A"],
				status: "failed",
				summary: "TelemetrySafeError: WorktreeCreate hook failed",
				startedAt: 1_790_971_610_323,
				durationMs: 1_709_896,
				totalTokens: 0,
				progress: [
					{
						type: "workflow_phase",
						index: 1,
						title: "Broad",
					},
				],
			},
		]);
	});

	it("keeps one run per runId and lets the latest launch of a resumed run win", async () =>
	{
		writeTranscript([
			launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z"),
			userNotification(notificationText("wxkmbdj52", "toolu_A", "completed", "first")),
			launch("toolu_B", "wzgt6ws2h", "2026-10-01T13:00:00.000Z"),
			userNotification(notificationText("wzgt6ws2h", "toolu_B", "stopped", "second")),
			launch("toolu_C", "wmyxatopy", "2026-10-01T14:00:00.000Z"),
		]);
		// The run file still describes the first launch: it must not settle the third.
		writeRunFile(
			{
				runId: RUN,
				timestamp: "2026-10-01T12:10:00.000Z",
				taskId: "wxkmbdj52",
				script: "",
				scriptPath: "",
				result: null,
				agentCount: 0,
				logs: [],
				durationMs: 600_000,
				summary: "Feature-by-feature parity investigation",
				workflowName: "outline-upstream-sync",
				status: "completed",
				startTime: 1,
				phases: [],
				defaultModel: "claude-opus-5-5",
				workflowProgress: [
					{
						type: "workflow_phase",
						index: 1,
						title: "Old",
					},
				],
				totalTokens: 5,
				totalToolCalls: 0,
			},
		);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "started",
				key: "v2:aa",
				agentId: "a1",
				label: "probe",
			},
		]);

		expect(await readWorkflowRuns(transcriptPath)).toStrictEqual<WorkflowRun[]>([
			{
				...launchFields(),
				taskId: "wmyxatopy",
				toolUseId: "toolu_C",
				toolUseIds: ["toolu_A", "toolu_B", "toolu_C"],
				status: "running",
				summary: null,
				startedAt: Date.parse("2026-10-01T14:00:00.000Z"),
				durationMs: null,
				totalTokens: null,
				progress: [
					{
						type: "workflow_agent",
						index: 1,
						label: "probe",
						agentId: "a1",
						state: "progress",
					},
				],
			},
		]);
	});

	it.each([
		{
			name: "an is_error tool_result",
			isError: true,
		},
		{
			name: "no is_error flag",
			isError: false,
		},
	])("builds no run from a compile-failed launch with $name", async ({isError}) =>
	{
		const failed = launch("toolu_A", "w5", "2026-10-01T12:00:00.000Z");
		const message = failed["message"] as
		{
			content: Record<string, unknown>[];
		};
		const block = message.content[0];
		if (isError && block !== undefined) block["is_error"] = true;
		failed["toolUseResult"] =
		{
			...(failed["toolUseResult"] as Record<string, unknown>),
			error: "SyntaxError: Unexpected token (3:4)",
		};
		writeTranscript([failed]);

		expect(await readWorkflowRuns(transcriptPath)).toStrictEqual([]);
	});

	it("returns runs the API response schema accepts unchanged", async () =>
	{
		writeTranscript([launch("toolu_A", "wxkmbdj52", "2026-10-01T12:00:00.000Z")]);
		writeJournal([
			{
				type: "launched",
			},
			{
				type: "started",
				key: "v2:aa",
				agentId: "a1",
				label: "probe",
				phase: "Inventory",
			},
		]);
		const runs = await readWorkflowRuns(transcriptPath);

		expect(SessionWorkflowRunsResponse.parse(runs)).toStrictEqual(runs);
	});

	it("returns no runs for a missing transcript", async () =>
	{
		expect(await readWorkflowRuns(join(projectDir, "missing.jsonl"))).toStrictEqual([]);
	});

	describe("re-reading a transcript", () =>
	{
		const line = (record: unknown): string => `${JSON.stringify(record)}\n`;
		const firstLaunch = (): string => line(launch("toolu_A", "w1", "2026-10-01T12:00:00.000Z"));
		const resumedLaunch = (): string => line(launch("toolu_B", "w2", "2026-10-01T13:00:00.000Z"));
		const chatter = line(
			{
				type: "user",
				message:
				{
					role: "user",
					content: "keep going ".repeat(100),
				},
			},
		);
		const run = (toolUseIds: string[], taskId: string, startedAt: string): WorkflowRun => (
		{
			...launchFields(),
			taskId,
			toolUseId: toolUseIds.at(-1)!,
			toolUseIds,
			status: "running",
			summary: null,
			startedAt: Date.parse(startedAt),
			durationMs: null,
			totalTokens: null,
			progress: [],
		});
		const launchedOnce = (): WorkflowRun => run(["toolu_A"], "w1", "2026-10-01T12:00:00.000Z");
		const resumedOnly = (): WorkflowRun => run(["toolu_B"], "w2", "2026-10-01T13:00:00.000Z");
		const launchedTwice = (): WorkflowRun => run(["toolu_A", "toolu_B"], "w2", "2026-10-01T13:00:00.000Z");

		/** What `read` returns and the transcript bytes it read from disk. */
		async function reading<T>(read: () => Promise<T>): Promise<
		{
			value: T;
			bytesRead: number;
		}>
		{
			return withPerfScope("workflow-runs", async () =>
			{
				const value = await read();
				return {
					value,
					bytesRead: currentPerfCounters()!.jsonl.bytesRead,
				};
			});
		}
		const readRuns = async () => reading(async () => readWorkflowRuns(transcriptPath));

		it("reads only the appended bytes, sharing them with the launched script path", async () =>
		{
			const before = chatter + firstLaunch();
			writeFileSync(transcriptPath, before);
			const first = await readRuns();
			const appended =
				chatter +
				resumedLaunch() +
				line(userNotification(notificationText("w2", "toolu_B", "completed", "Finished")));
			appendFileSync(transcriptPath, appended);
			const grown = await readRuns();
			const scriptPath = await reading(async () => readLaunchedScriptPath(transcriptPath, RUN));
			// The same bytes under a path nothing has read yet, so it is read in full.
			const copyPath = join(projectDir, "copy.jsonl");
			writeFileSync(copyPath, before + appended);
			const full = await readWorkflowRuns(copyPath);

			const finished: WorkflowRun =
			{
				...launchedTwice(),
				status: "completed",
				summary: "Finished",
				durationMs: 4210,
			};
			expect(
				{
					first,
					grown,
					scriptPath,
					full,
				},
			).toStrictEqual(
				{
					first:
					{
						value: [launchedOnce()],
						bytesRead: Buffer.byteLength(before),
					},
					grown:
					{
						value: [finished],
						bytesRead: SIGNATURE_BYTES + Buffer.byteLength(appended),
					},
					scriptPath:
					{
						value: launchFields().scriptPath,
						bytesRead: SIGNATURE_BYTES,
					},
					full: [finished],
				},
			);
		});

		it("picks up a launch line once its newline is written, without reading the earlier lines again", async () =>
		{
			const launchLine = resumedLaunch();
			const head = launchLine.slice(0, 100);
			const rest = launchLine.slice(100, -1);
			writeFileSync(transcriptPath, firstLaunch());
			await readRuns();
			appendFileSync(transcriptPath, head);
			const split = await readRuns();
			appendFileSync(transcriptPath, rest);
			const withoutNewline = await readRuns();
			appendFileSync(transcriptPath, "\n");
			const complete = await readRuns();
			const settled = await readRuns();

			expect(
				{
					split,
					withoutNewline,
					complete,
					settled,
				},
			).toStrictEqual(
				{
					split:
					{
						value: [launchedOnce()],
						bytesRead: SIGNATURE_BYTES + head.length,
					},
					withoutNewline:
					{
						value: [launchedOnce()],
						bytesRead: SIGNATURE_BYTES + head.length + rest.length,
					},
					complete:
					{
						value: [launchedTwice()],
						bytesRead: SIGNATURE_BYTES + launchLine.length,
					},
					settled:
					{
						value: [launchedTwice()],
						bytesRead: SIGNATURE_BYTES,
					},
				},
			);
		});

		it("reads a truncated or replaced transcript again from the start", async () =>
		{
			writeFileSync(transcriptPath, chatter + firstLaunch());
			await readRuns();
			writeFileSync(transcriptPath, resumedLaunch());
			const truncated = await readRuns();
			const replacement = chatter + chatter + firstLaunch();
			const replacementPath = join(projectDir, "replacement.jsonl");
			writeFileSync(replacementPath, replacement);
			renameSync(replacementPath, transcriptPath);
			const replaced = await readRuns();

			expect(
				{
					truncated,
					replaced,
				},
			).toStrictEqual(
				{
					truncated:
					{
						value: [resumedOnly()],
						bytesRead: resumedLaunch().length,
					},
					replaced:
					{
						value: [launchedOnce()],
						bytesRead: replacement.length,
					},
				},
			);
		});
	});
});

describe("workflowSessionIdForPath", () =>
{
	it.each([
		["<p>/<s>/workflows/wf_1.json", SESSION],
		["<p>/<s>/subagents/workflows/wf_1/journal.jsonl", SESSION],
		["<p>/<s>/subagents/workflows/wf_1/agent-a1.jsonl", SESSION],
		["<p>/<s>/subagents/workflows/wf_1/agent-a1.meta.json", SESSION],
		["<p>/<s>/workflows/scripts/x.js", null],
		["<p>/<s>/subagents/agent-a1.jsonl", null],
		["<p>/<s>.jsonl", null],
		["/elsewhere/<s>/workflows/wf_1.json", null],
	] as const)("%s → %s", (template, expected) =>
	{
		const path = template
			.replace("<p>", join(projectsDir, "-Users-alice-projects-outline"))
			.replace("<s>", SESSION);
		expect(workflowSessionIdForPath(path, projectsDir)).toBe(expected);
	});
});

describe("workflow schemas", () =>
{
	it.each([
		{
			name: "remote launch",
			result:
			{
				status: "remote_launched",
				taskId: "r9k2",
				taskType: "remote_agent",
				workflowName: "triage",
				summary: "Triage open issues",
				sessionUrl: "https://claude.ai/code/session_01ABC",
				warning: "Local branch is 2 commits ahead of origin",
			},
		},
		{
			name: "compile-failed launch",
			result:
			{
				status: "async_launched",
				taskId: "w5",
				taskType: "local_workflow",
				workflowName: "wf",
				runId: "wf_0a1b2c3d-4e5",
				summary: "s",
				error: "SyntaxError: Unexpected token (3:4)",
			},
		},
		{
			name: "pre-field launch",
			result:
			{
				status: "async_launched",
				taskId: "w6",
			},
		},
	])("accepts a $name toolUseResult", ({result}) =>
	{
		expect(WorkflowLaunchResultSchema.parse(result)).toStrictEqual(result);
	});

	it("rejects an unknown key on a launch toolUseResult", () =>
	{
		const full = launch("toolu_A", "w1", "2026-10-01T12:00:00.000Z")["toolUseResult"] as Record<string, unknown>;
		expect(WorkflowLaunchResultSchema.parse(full)).toStrictEqual(full);
		expect(
			WorkflowLaunchResultSchema.safeParse(
				{
					...full,
					extra: 1,
				},
			).success,
		).toBe(false);
	});

	it("accepts a launched journal event with inputSha256", () =>
	{
		const event =
		{
			type: "launched",
			inputSha256: "0000000000000000000000000000000000000000000000000000000000000000",
		};
		expect(WorkflowJournalEventSchema.parse(event)).toStrictEqual(event);
	});

	it("accepts a result journal event with toolsUsed", () =>
	{
		const event =
		{
			type: "result",
			key: "v2:f1ec",
			agentId: "a9fc1c85cc36d863d",
			result:
			{
				none: false,
				head: "7b529a88",
				clean: true,
			},
			toolsUsed: ["Bash", "StructuredOutput"],
			sessionId: "d15b4a45-86b3-4f9c-b2a7-2d80771fc0d0",
		};
		expect(WorkflowJournalEventSchema.parse(event)).toStrictEqual(event);
	});

	it("accepts an agent meta file with isBuiltIn", () =>
	{
		const meta =
		{
			agentType: "workflow-subagent",
			isBuiltIn: true,
			description: "task-1",
			workflowPhase: "Tasks",
			spawnDepth: 1,
			requestShape: "foreground",
			requestNonInteractive: false,
			model: "sonnet",
			inWorkflowRun: true,
		};
		expect(WorkflowAgentMetaSchema.parse(meta)).toStrictEqual(meta);
	});

	it("accepts an agent meta file with pickedEffortModel", () =>
	{
		const meta =
		{
			agentType: "general-purpose",
			isBuiltIn: true,
			description: "task-1",
			workflowPhase: "Tasks",
			spawnDepth: 1,
			requestShape: "background",
			requestNonInteractive: true,
			pickedEffortModel: "claude-opus-5-5",
		};
		expect(WorkflowAgentMetaSchema.parse(meta)).toStrictEqual(meta);
	});

	it("accepts an agent meta file with only agentType", () =>
	{
		const meta =
		{
			agentType: "workflow-subagent",
		};
		expect(WorkflowAgentMetaSchema.parse(meta)).toStrictEqual(meta);
	});

	it("accepts an agent meta file for an agent spawned in a worktree", () =>
	{
		const meta =
		{
			agentType: "workflow-subagent",
			worktreePath: "/tmp/test/repo/.claude/worktrees/agent-1",
			spawnedWithWorktree: true,
		};
		expect(WorkflowAgentMetaSchema.parse(meta)).toStrictEqual(meta);
	});
});

/** The paths `pick` selects for every ~/.claude/projects/<project>/<session> entry. */
function diskFiles(pick: (sessionDir: string) => string[]): string[]
{
	const root = join(homedir(), ".claude", "projects");
	const list = (dir: string): string[] =>
	{
		try
		{
			return readdirSync(dir);
		}
		catch
		{
			return [];
		}
	};
	return list(root).flatMap((project) =>
		list(join(root, project)).flatMap((session) => pick(join(root, project, session))),
	);
}

function listDir(dir: string, suffix: string): string[]
{
	try
	{
		return readdirSync(dir)
			.filter((file) => file.endsWith(suffix))
			.map((file) => join(dir, file));
	}
	catch
	{
		return [];
	}
}

const runTranscriptDirs = (session: string): string[] =>
	listDir(join(session, "subagents", "workflows"), "").filter((dir) => !dir.endsWith(".jsonl"));

/**
 * Session transcripts that can hold a Workflow launch: the same bounded recent
 * sample as tests/jsonl-validation.test.ts (newest 300 from the last two days,
 * last 4 MiB of each), or every byte with FULL_JSONL_SCAN=1.
 */
const fullScan = process.env["FULL_JSONL_SCAN"] === "1";
const tailBytes = fullScan ? undefined : 4 * 1024 * 1024;
const launchFiles = selectFilesForScan(
	(await collectJsonlFiles(join(homedir(), ".claude", "projects"))).files.filter(
		(file) => !file.relativePath.includes("/subagents/"),
	),
	fullScan,
	Date.now(),
	300,
).files;

/** Drop a final line that is not JSON, as a run killed mid-write leaves one. */
function withoutTruncatedLastLine(lines: readonly string[]): readonly string[]
{
	const last = lines.at(-1);
	if (last === undefined) return lines;
	try
	{
		JSON.parse(last);
		return lines;
	}
	catch
	{
		return lines.slice(0, -1);
	}
}

describe("workflow schemas against disk", () =>
{
	it(
		"validates every Workflow launch toolUseResult",
		async () =>
		{
			const failures: string[] = [];
			for (const file of launchFiles)
			{
				const start = tailBytes === undefined ? 0 : Math.max(0, file.sizeBytes - tailBytes);
				let text: string;
				try
				{
					const handle = await open(file.path, "r");
					try
					{
						const buffer = Buffer.alloc(file.sizeBytes - start);
						await handle.read(buffer, 0, buffer.length, start);
						text = buffer.toString("utf8");
					}
					finally
					{
						await handle.close();
					}
				}
				catch
				{
					continue;
				}
				text.split("\n").forEach((line, i) =>
				{
					if (!line.includes('"local_workflow"') && !line.includes('"remote_launched"')) return;
					let result: unknown;
					try
					{
						result = (
							JSON.parse(line) as
							{
								toolUseResult?: unknown;
							}
						).toolUseResult;
					}
					catch
					{
						return;
					}
					if (typeof result !== "object" || result === null) return;
					if (!("taskId" in result) || "agentId" in result) return;
					const parsed = WorkflowLaunchResultSchema.safeParse(result);
					if (!parsed.success) failures.push(`${file.relativePath}:${i + 1}: ${parsed.error.message}`);
				});
			}
			expect(failures).toStrictEqual([]);
		},
		scanTimeoutMilliseconds(scanByteCount(launchFiles, tailBytes)),
	);

	it("validates every workflows/<runId>.json run file", () =>
	{
		const failures = diskFiles((session) => listDir(join(session, "workflows"), ".json")).flatMap((file) =>
		{
			const result = WorkflowRunFileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
			return result.success ? [] : [`${file}: ${result.error.message}`];
		});
		expect(failures).toStrictEqual([]);
	});

	it("validates every workflow journal event and agent meta file", () =>
	{
		const failures = diskFiles((session) => runTranscriptDirs(session)).flatMap((dir) =>
		{
			const journal = listDir(dir, "journal.jsonl").flatMap((file) =>
				// A run killed mid-write leaves a partial last line; the runtime reader skips it too.
				withoutTruncatedLastLine(
					readFileSync(file, "utf8")
						.split("\n")
						.filter((line) => line !== ""),
				).flatMap((line, i) =>
				{
					const result = WorkflowJournalEventSchema.safeParse(JSON.parse(line));
					return result.success ? [] : [`${file}:${i + 1}: ${result.error.message}`];
				}),
			);
			const metas = listDir(dir, ".meta.json").flatMap((file) =>
			{
				const result = WorkflowAgentMetaSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
				return result.success ? [] : [`${file}: ${result.error.message}`];
			});
			return [...journal, ...metas];
		});
		expect(failures).toStrictEqual([]);
	});
});
