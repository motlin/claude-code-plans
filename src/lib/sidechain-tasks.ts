import {z} from "zod";
import {extractBackgroundTasks, movedToBackground, TASK_STOPPERS, type BackgroundTask} from "./background-tasks";
import {asRecord} from "./narrow";
import {isShellTool} from "./shell-tools";

type TranscriptRecord = Readonly<Record<string, unknown>>;

/** A subagent's transcript, with the task id its launches are attributed to. */
export interface Sidechain
{
	agentTaskId: string;
	records: readonly TranscriptRecord[];
}

/**
 * The background tasks subagents launched, each with its agent as `parentTaskId` (upstream's launch scope). One its
 * agent's transcript never settled stays running: only the main transcript and the live session can say otherwise.
 */
export function mergeSidechainTasks(sidechains: readonly Sidechain[]): BackgroundTask[]
{
	return sidechains.flatMap(({agentTaskId, records}) =>
	{
		const {running, finished} = extractBackgroundTasks(
			records,
			{
				sessionActive: true,
			},
		);
		return [...running, ...finished].map((task) => (
		{
			...task,
			// A task is never its own parent, as upstream guards.
			parentTaskId: task.id === agentTaskId ? null : agentTaskId,
		}));
	});
}

const TASK_TOOLS: ReadonlySet<string> = new Set([
	"Agent",
	"Monitor",
	"Workflow",
	"TaskOutput",
	"BashOutput",
	...TASK_STOPPERS,
]);

/** Keeps only a subagent transcript's records about background tasks, fed one at a time, so a live transcript's index state stays small. */
export class SidechainTaskCollector
{
	private readonly records: TranscriptRecord[] = [];
	private readonly toolUseIds = new Set<string>();
	/** The calls of foreground commands still running, kept only if their result says the CLI moved them to the background. */
	private readonly foregroundCalls = new Map<string, TranscriptRecord>();

	add(value: unknown): void
	{
		const record = asRecord(value);
		if (record !== undefined && this.concernsTask(record)) this.records.push(record);
	}

	tasks(agentTaskId: string): BackgroundTask[]
	{
		return mergeSidechainTasks([
			{
				agentTaskId,
				records: this.records,
			},
		]);
	}

	private concernsTask(record: TranscriptRecord): boolean
	{
		if (record["type"] === "attachment" || record["type"] === "queue-operation") return hasNotification(record);
		const content = asRecord(record["message"])?.["content"];
		if (!Array.isArray(content)) return typeof content === "string" && hasNotification(record);
		let concerns = false;
		for (const raw of content)
		{
			const block = asRecord(raw);
			if (block === undefined) continue;
			const {type, id, name, input, tool_use_id: resultFor} = block;
			if (type === "tool_use" && typeof id === "string" && typeof name === "string")
			{
				if (isShellTool(name) && asRecord(input)?.["run_in_background"] !== true)
				{
					this.foregroundCalls.set(id, record);
					continue;
				}
				if (!isShellTool(name) && !TASK_TOOLS.has(name)) continue;
				this.toolUseIds.add(id);
				concerns = true;
			}
			else if (type === "tool_result" && typeof resultFor === "string")
			{
				const foregroundCall = this.foregroundCalls.get(resultFor);
				this.foregroundCalls.delete(resultFor);
				if (foregroundCall !== undefined && movedToBackground(asRecord(record["toolUseResult"])))
				{
					this.records.push(foregroundCall);
					concerns = true;
				}
				else if (this.toolUseIds.has(resultFor)) concerns = true;
			}
		}
		return concerns;
	}
}

function hasNotification(record: TranscriptRecord): boolean
{
	const text =
		asRecord(record["attachment"])?.["prompt"] ?? record["content"] ?? asRecord(record["message"])?.["content"];
	return typeof text === "string" && text.includes("<task-notification>");
}

/** The wire and index shape of a subagent's background tasks. */
export const SidechainTasksSchema = z.array(
	z.object(
		{
			id: z.string(),
			parentTaskId: z.string().nullable(),
			toolUseId: z.string().nullable(),
			kind: z.enum(["bash", "agent", "monitor", "workflow", "task"]),
			description: z.string(),
			command: z.string().nullable(),
			shell: z.literal("powershell").optional(),
			status: z.enum(["running", "completed", "failed", "stopped"]),
			output: z.string().nullable(),
			summary: z.string().nullable(),
			outputFile: z.string().nullable(),
			startedAt: z.string().nullable(),
			stopsAt: z.number().nullable(),
			completedAt: z.string().nullable(),
			durationMs: z.number().nullable(),
		},
	),
) satisfies z.ZodType<BackgroundTask[]>;
