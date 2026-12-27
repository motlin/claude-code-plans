import {mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";

import {openTestDb, type AppDb} from "../src/lib/db/connection";
import {indexJsonlFile, indexSubagentFile} from "../src/lib/db/indexer";
import {getSubagentsForSession} from "../src/lib/db/queries";
import {DOMAIN_EVENTS} from "../src/lib/hook-events";
import {processJsonlAppend} from "../src/lib/watcher";
import {sessionSubagentsWithStops} from "../src/lib/db/subagent-stops";

const testDir = join(tmpdir(), `claude-teammate-index-test-${process.pid}`);
const projectId = "-Users-alice-projects-workflowy";
const sessionId = "session-alice-teams";

let db: AppDb;

beforeEach(() =>
{
	mkdirSync(
		join(testDir, projectId, sessionId, "subagents"),
		{
			recursive: true,
		},
	);
	db = openTestDb();
});

afterEach(() =>
{
	db.close();
	rmSync(
		testDir,
		{
			recursive: true,
			force: true,
		},
	);
});

function jsonl(records: unknown[]): string
{
	return records.map((record) => JSON.stringify(record)).join("\n") + "\n";
}

/** A teammate's transcript and meta.json, shaped as the CLI writes in_process_teammate agents. */
function writeTeammate(agentId: string, name: string, description: string, startedAt: string): string
{
	const dir = join(testDir, projectId, sessionId, "subagents");
	const path = join(dir, `agent-${agentId}.jsonl`);
	writeFileSync(
		path,
		jsonl([
			{
				type: "user",
				uuid: `${agentId}-u1`,
				isSidechain: true,
				agentId,
				sessionId,
				timestamp: startedAt,
				message:
				{
					role: "user",
					content: description,
				},
			},
		]),
	);
	writeFileSync(
		join(dir, `agent-${agentId}.meta.json`),
		JSON.stringify(
			{
				agentType: name,
				description,
				name,
				spawnDepth: 0,
				requestShape: "background",
				taskKind: "in_process_teammate",
				teamName: "session-81702b3f",
			},
		),
	);
	return path;
}

describe("teammate indexing", () =>
{
	it.each(["TaskStop", "KillBash"])(
		"records a teammate's kind and name, and marks the one a successful %s named as stopped",
		async (stopper) =>
		{
			const live = writeTeammate(
				"ameetings-prep-1",
				"meetings-prep",
				"Meetings prep",
				"2026-10-13T21:36:54.870Z",
			);
			const stopped = writeTeammate(
				"adistribute-prep-2",
				"distribute-prep",
				"Distribute candidates prep",
				"2026-10-13T22:07:50.961Z",
			);
			const mainPath = join(testDir, projectId, `${sessionId}.jsonl`);
			writeFileSync(
				mainPath,
				jsonl([
					{
						type: "assistant",
						uuid: "a1",
						sessionId,
						timestamp: "2026-10-13T22:13:10.057Z",
						message:
						{
							role: "assistant",
							content: [
								{
									type: "tool_use",
									id: "toolu_stop",
									name: stopper,
									input:
									{
										task_id: "distribute-prep",
									},
								},
							],
						},
					},
					{
						type: "user",
						uuid: "u2",
						sessionId,
						timestamp: "2026-10-13T22:13:10.500Z",
						message:
						{
							role: "user",
							content: [
								{
									type: "tool_result",
									tool_use_id: "toolu_stop",
									content: "Stopped distribute-prep",
									is_error: false,
								},
							],
						},
					},
				]),
			);
			await indexJsonlFile(db.index, mainPath, projectId);
			await indexSubagentFile(db.index, live, sessionId, projectId);
			await indexSubagentFile(db.index, stopped, sessionId, projectId);

			expect(
				sessionSubagentsWithStops(db.index, sessionId)
					.map(({id, taskKind, name, stopped: isStopped}) => (
					{
						id,
						taskKind,
						name,
						stopped: isStopped,
					}))
					.toSorted((a, b) => a.id.localeCompare(b.id)),
			).toStrictEqual([
				{
					id: "agent-adistribute-prep-2",
					taskKind: "in_process_teammate",
					name: "distribute-prep",
					stopped: true,
				},
				{
					id: "agent-ameetings-prep-1",
					taskKind: "in_process_teammate",
					name: "meetings-prep",
					stopped: undefined,
				},
			]);
			expect(getSubagentsForSession(db.index, sessionId).length).toBe(2);
		},
	);

	it("indexes a teammate's in-flight foreground Bash, its tool activity and its background launches, telling tabs each time either changes", async () =>
	{
		const path = writeTeammate(
			"agrammar-fix-5",
			"grammar-fix",
			"Grammar fix: primitives not identifiers",
			"2026-10-14T00:04:57.000Z",
		);
		const call =
		{
			type: "assistant",
			uuid: "g-a1",
			isSidechain: true,
			agentId: "agrammar-fix-5",
			sessionId,
			timestamp: "2026-10-14T00:08:17.000Z",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "toolu_bench",
						name: "PowerShell",
						input:
						{
							command: "./bench.sh",
							description: "Run alternating corpus compile benchmarks",
						},
					},
				],
			},
		};
		const result =
		{
			type: "user",
			uuid: "g-u2",
			isSidechain: true,
			agentId: "agrammar-fix-5",
			sessionId,
			timestamp: "2026-10-14T00:12:00.000Z",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "toolu_bench",
						content: "done",
						is_error: false,
					},
				],
			},
		};
		const assistantRecord = (uuid: string, content: unknown[]) => (
		{
			type: "assistant",
			uuid,
			isSidechain: true,
			agentId: "agrammar-fix-5",
			sessionId,
			timestamp: "2026-10-14T00:05:00.000Z",
			message:
			{
				role: "assistant",
				content,
			},
		});
		const toolUse = (id: string, name: string) => (
		{
			type: "tool_use",
			id,
			name,
			input: {},
		});
		const textOnly = assistantRecord("g-text", [
			{
				type: "text",
				text: "Looking.",
			},
		]);
		const readAndGrep = assistantRecord("g-read", [toolUse("toolu_read", "Read"), toolUse("toolu_grep", "Grep")]);
		const containerBash = assistantRecord("g-container", [toolUse("toolu_container", "mcp__container__Bash")]);
		const backgroundCall = assistantRecord("g-serve", [
			{
				type: "tool_use",
				id: "toolu_serve",
				name: "PowerShell",
				input:
				{
					command: "./serve.sh",
					run_in_background: true,
				},
			},
		]);
		const movedCall = assistantRecord("g-slow", [
			{
				type: "tool_use",
				id: "toolu_slow",
				name: "Bash",
				input:
				{
					command: "./slow.sh",
				},
			},
		]);
		const movedResult =
		{
			...result,
			uuid: "g-u3",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "toolu_slow",
						content:
							"Command did not complete within its 120s timeout and was moved to the background (ID: bslow1).",
						is_error: false,
					},
				],
			},
			toolUseResult:
			{
				stdout: "",
				stderr: "",
				interrupted: false,
				backgroundTaskId: "bslow1",
				timedOutAfterMs: 120000,
			},
		};
		const launchedTask = (id: string, toolUseId: string, command: string) => (
		{
			id,
			parentTaskId: "agrammar-fix-5",
			toolUseId,
			kind: "bash",
			description: command,
			command,
			status: "running",
			output: null,
			summary: null,
			outputFile: null,
			startedAt: "2026-10-14T00:05:00.000Z",
			stopsAt: null,
			completedAt: null,
			durationMs: null,
		});
		const offsets = new Map<string, number>();
		const broadcasts: string[] = [];
		const append = async (records: unknown[]) =>
		{
			writeFileSync(
				path,
				jsonl([...[JSON.parse(readFileSync(path, "utf8").split("\n")[0]!) as unknown], ...records]),
			);
			await processJsonlAppend(
				db.index,
				path,
				offsets,
				(type, data) =>
				{
					if (type === DOMAIN_EVENTS.SUBAGENTS_CHANGED) broadcasts.push(String(data["sessionId"]));
				},
				{
					projectsDir: testDir,
					plansDir: "",
				},
			);
			const row = getSubagentsForSession(db.index, sessionId)[0]!;
			return {
				pendingCommand: row.pendingCommand,
				toolCallCount: row.toolCallCount,
				latestToolName: row.latestToolName,
				backgroundTasks: sessionSubagentsWithStops(db.index, sessionId)[0]?.backgroundTasks,
				broadcasts: broadcasts.splice(0),
			};
		};

		const serveTask =
		{
			...launchedTask("toolu_serve", "toolu_serve", "./serve.sh"),
			shell: "powershell",
		};

		expect([
			await append([textOnly]),
			await append([textOnly, readAndGrep]),
			await append([textOnly, readAndGrep, containerBash]),
			await append([textOnly, readAndGrep, containerBash, call]),
			await append([textOnly, readAndGrep, containerBash, call, result]),
			await append([textOnly, readAndGrep, containerBash, call, result, backgroundCall]),
			await append([textOnly, readAndGrep, containerBash, call, result, backgroundCall, movedCall, movedResult]),
		]).toStrictEqual([
			{
				pendingCommand: null,
				toolCallCount: 0,
				latestToolName: null,
				backgroundTasks: undefined,
				broadcasts: [],
			},
			{
				pendingCommand: null,
				toolCallCount: 2,
				latestToolName: "Grep",
				backgroundTasks: undefined,
				broadcasts: [sessionId],
			},
			{
				pendingCommand: null,
				toolCallCount: 3,
				latestToolName: "Bash",
				backgroundTasks: undefined,
				broadcasts: [sessionId],
			},
			{
				pendingCommand: "Run alternating corpus compile benchmarks",
				toolCallCount: 4,
				latestToolName: "PowerShell",
				backgroundTasks: undefined,
				broadcasts: [sessionId],
			},
			{
				pendingCommand: null,
				toolCallCount: 4,
				latestToolName: "PowerShell",
				backgroundTasks: undefined,
				broadcasts: [sessionId],
			},
			{
				pendingCommand: null,
				toolCallCount: 5,
				latestToolName: "PowerShell",
				backgroundTasks: [serveTask],
				broadcasts: [sessionId],
			},
			{
				pendingCommand: null,
				toolCallCount: 6,
				latestToolName: "Bash",
				backgroundTasks: [serveTask, launchedTask("bslow1", "toolu_slow", "./slow.sh")],
				broadcasts: [sessionId],
			},
		]);
	});

	it("marks a teammate idle once its last turn ends, and mid-turn again when a message wakes it, telling tabs each time it changes", async () =>
	{
		const path = writeTeammate("auta-a-1", "uta-a", "Upstream task A", "2026-10-13T09:00:00.000Z");
		const handback =
		{
			type: "assistant",
			uuid: "t-a1",
			isSidechain: true,
			agentId: "auta-a-1",
			sessionId,
			timestamp: "2026-10-13T09:58:05.000Z",
			message:
			{
				role: "assistant",
				stop_reason: "end_turn",
				content: [
					{
						type: "text",
						text: "Done.",
					},
				],
			},
		};
		const reminder =
		{
			type: "attachment",
			uuid: "t-at2",
			isSidechain: true,
			agentId: "auta-a-1",
			sessionId,
			timestamp: "2026-10-13T09:58:06.000Z",
			attachment:
			{
				type: "todo_reminder",
				content: [],
				itemCount: 0,
			},
		};
		const wake =
		{
			type: "user",
			uuid: "t-u3",
			isSidechain: true,
			agentId: "auta-a-1",
			sessionId,
			timestamp: "2026-10-13T10:10:00.000Z",
			message:
			{
				role: "user",
				content: "Another Claude session sent a message while you were working:",
			},
		};
		const offsets = new Map<string, number>();
		const broadcasts: string[] = [];
		const append = async (records: unknown[]) =>
		{
			writeFileSync(
				path,
				jsonl([...[JSON.parse(readFileSync(path, "utf8").split("\n")[0]!) as unknown], ...records]),
			);
			await processJsonlAppend(
				db.index,
				path,
				offsets,
				(type, data) =>
				{
					if (type === DOMAIN_EVENTS.SUBAGENTS_CHANGED) broadcasts.push(String(data["sessionId"]));
				},
				{
					projectsDir: testDir,
					plansDir: "",
				},
			);
			return sessionSubagentsWithStops(db.index, sessionId)[0]?.idle;
		};

		const idle = await append([handback, reminder]);
		const woken = await append([handback, reminder, wake]);

		expect(
			{
				idle,
				woken,
				broadcasts,
			},
		).toStrictEqual(
			{
				idle: true,
				woken: undefined,
				broadcasts: [sessionId, sessionId],
			},
		);
	});
});
