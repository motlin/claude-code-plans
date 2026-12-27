import type {NoticeKind} from "./background-notice-summary";
import type {HookBackgroundTaskPayload} from "./hook-events";
import {asRecord} from "./narrow";
import {isRunningBackgroundTask} from "./session-state";
import {isShellTool} from "./shell-tools";
import type {ActiveSubagent} from "./subagents";
import {workflowCallName} from "./workflow-name";
import {formatPaddedElapsed} from "./elapsed-format";
import {decodeXmlEntities} from "./xml-entities";

export type BackgroundTaskKind = "bash" | "agent" | "monitor" | "workflow" | "task";
export type BackgroundTaskStatus = "running" | "completed" | "failed" | "stopped";

/** The tool that stops a background task, and the CLI's old names for it. */
export const TASK_STOPPERS: ReadonlySet<string> = new Set(["TaskStop", "KillShell", "KillBash"]);

/** One row of the Background tasks pane. */
export interface BackgroundTask
{
	/** The harness task id when known, otherwise the launching tool_use id. */
	id: string;
	/** The task id of the agent whose transcript launched it; null for the main transcript's own launches. */
	parentTaskId: string | null;
	toolUseId: string | null;
	kind: BackgroundTaskKind;
	description: string;
	command: string | null;
	/** The shell the command is written for, when it is not Bash. */
	shell?: "powershell" | undefined;
	status: BackgroundTaskStatus;
	/** TaskOutput/BashOutput output, Monitor events, or an agent's result. */
	output: string | null;
	/** The latest task-notification summary line. */
	summary: string | null;
	/**
	 * The CLI's `tasks/<id>.output` file the command writes to, from its launch
	 * result or notification. Never set for agents, whose file is their JSONL transcript.
	 */
	outputFile: string | null;
	/** When the launching tool_use was written, for the rail's elapsed time; null when unknown. */
	startedAt: string | null;
	/** When a Monitor's time limit ends it, in epoch ms; null for a task without one. */
	stopsAt: number | null;
	/** When the record that settled the task (its notification, or the stop call's result) was written. */
	completedAt: string | null;
	/** How long the task ran, from its notification's `<duration_ms>`. */
	durationMs: number | null;
}

export interface BackgroundTaskGroups
{
	running: BackgroundTask[];
	finished: BackgroundTask[];
}

/** How a tool call's background task is going. */
export type LaunchedBackgroundTask = Pick<BackgroundTask, "id" | "status">;

/** Each task's launching tool_use id, mapped to the task; tasks without a known launching call are left out. */
export function launchedBackgroundTasks(groups: BackgroundTaskGroups): ReadonlyMap<string, LaunchedBackgroundTask>
{
	return new Map(
		[...groups.running, ...groups.finished].flatMap(({toolUseId, id, status}) =>
			toolUseId === null
				? []
				: [
						[
							toolUseId,
							{
								id,
								status,
							},
						] as const,
					],
		),
	);
}

/** Live state the transcript window cannot show. */
export interface BackgroundTaskLiveState
{
	/** Without a live session, transcript tasks that never finished are shown stopped. */
	sessionActive: boolean;
	/** The latest Stop hook's `background_tasks`. */
	hookTasks?: readonly HookBackgroundTaskPayload[];
	runningSubagents?: readonly ActiveSubagent[];
	/** When the session's current CLI process started (its registry entry); in-process teammates spawned before it are gone. */
	processStartedAt?: number | null;
	/** The tasks the session's subagents launched, which their own transcripts record. */
	sidechainTasks?: readonly BackgroundTask[];
	/**
	 * The session's indexed subagents, whose in-process teammates may have been spawned outside the loaded transcript,
	 * and whose ends settle the tasks an agent the pane doesn't list left behind.
	 */
	teammates?: readonly TeammateCandidate[];
}

/** An indexed subagent, as `/api/sessions/$id/subagents` reports it. */
export interface TeammateCandidate
{
	id: string;
	name?: string | null | undefined;
	description: string | null;
	startedAt: string | null;
	taskKind?: string | null | undefined;
	stopped?: true | undefined;
	/** When the agent ended, if it left a background task that never reported its own end. */
	endedAt?: string | undefined;
	/** The description of the teammate's foreground Bash call still waiting on its result. */
	pendingCommand?: string | null | undefined;
	/** The teammate's last turn ended and nothing has woken it since, so it is not a running task. */
	idle?: boolean | undefined;
}

const IN_PROCESS_TEAMMATE = "in_process_teammate";

function spawnedSince(startedAt: string | null, processStartedAt: number | null | undefined): boolean
{
	if (processStartedAt == null || startedAt === null) return false;
	return Date.parse(startedAt) >= processStartedAt;
}

/** When an indexed subagent ended, or null while it may still run; a teammate ends with the process that spawned it. */
function subagentEnd(agent: TeammateCandidate, processStartedAt: number | null | undefined): string | null
{
	if (agent.endedAt !== undefined) return agent.endedAt;
	if (agent.taskKind !== IN_PROCESS_TEAMMATE || processStartedAt == null || agent.startedAt === null) return null;
	return spawnedSince(agent.startedAt, processStartedAt) ? null : new Date(processStartedAt).toISOString();
}

/** A row's trailing status column: upstream's `text-danger` "Failed", "Stopped", or a duration hidden when narrow. */
export interface BackgroundTaskStatusText
{
	tone: "danger" | "plain";
	text: string;
	/** A duration, which upstream hides below a 296px container. */
	hideNarrow: boolean;
}

function duration(ms: number): BackgroundTaskStatusText
{
	return {
		tone: "plain",
		text: formatPaddedElapsed(Math.max(0, Math.round(ms / 1000))),
		hideNarrow: true,
	};
}

/**
 * Upstream's status column (`gw`/`re`): Failed, Stopped, a running task's live elapsed clock, else the
 * notification's duration, else a finished command or monitor's start-to-completion span; null otherwise.
 */
export function backgroundTaskStatus(task: BackgroundTask, now: number): BackgroundTaskStatusText | null
{
	if (task.status === "failed")
	{
		return {
			tone: "danger",
			text: "Failed",
			hideNarrow: false,
		};
	}
	if (task.status === "stopped")
	{
		return {
			tone: "plain",
			text: "Stopped",
			hideNarrow: false,
		};
	}
	const started = epoch(task.startedAt);
	if (task.status === "running") return started === null ? null : duration(now - started);
	if (task.durationMs !== null) return duration(task.durationMs);
	const completed = epoch(task.completedAt);
	if ((task.kind === "bash" || task.kind === "monitor") && started !== null && completed !== null)
		return duration(completed - started);
	return null;
}

/** When a Monitor stops, as upstream derives it (`c62da1b56` `monitorLimitByTaskId`); null without a positive limit. */
function monitorDeadline(timeoutMs: unknown, startedAt: number | null): number | null
{
	return typeof timeoutMs === "number" && timeoutMs > 0 && startedAt !== null ? startedAt + timeoutMs : null;
}

/** A timestamp's epoch ms, or null when it is missing or unreadable. */
export function epoch(timestamp: string | null): number | null
{
	if (timestamp === null) return null;
	const ms = Date.parse(timestamp);
	return Number.isNaN(ms) ? null : ms;
}

/** Orders by `key` (ascending, or descending with `sign` -1), unknown keys last, ties kept in input order. */
export function byTime<Item>(sign: 1 | -1, key: (item: Item) => number | null)
{
	return (a: Item, b: Item): number =>
	{
		const left = key(a);
		const right = key(b);
		if (left === null || right === null) return (left === null ? 1 : 0) - (right === null ? 1 : 0);
		return sign * (left - right);
	};
}

/**
 * Upstream's pane order (`rw`): running tasks by start, oldest first; finished ones by completion,
 * newest first, ties newest settled first. Unknown times sort last.
 */
export function groupBackgroundTasks(tasks: readonly BackgroundTask[]): BackgroundTaskGroups
{
	return {
		running: tasks.filter((task) => task.status === "running").toSorted(byTime(1, (task) => epoch(task.startedAt))),
		finished: tasks
			.filter((task) => task.status !== "running")
			.toReversed()
			.toSorted(byTime(-1, (task) => epoch(task.completedAt))),
	};
}

/**
 * Upstream `qL`'s filter: the groups without the tasks "Clear finished tasks" dismissed. Local ids carry no run id, so a
 * dismissed id hides whatever its status (upstream's `CI` without `runId`); the prune below un-dismisses running ones.
 */
export function withoutDismissed(groups: BackgroundTaskGroups, dismissed: ReadonlySet<string>): BackgroundTaskGroups
{
	if (dismissed.size === 0) return groups;
	return {
		running: groups.running.filter((task) => !dismissed.has(task.id)),
		finished: groups.finished.filter((task) => !dismissed.has(task.id)),
	};
}

/** Upstream `XL`'s prune: dismissed ids whose task is running again, to un-dismiss. */
export function runningDismissedIds(groups: BackgroundTaskGroups, dismissed: ReadonlySet<string>): string[]
{
	return groups.running.filter((task) => dismissed.has(task.id)).map((task) => task.id);
}

/**
 * Side panel launcher facts for the pane: `total` counts what the pane lists (task
 * and loop rows, plus the session's subagents, which the pane links to).
 */
export function backgroundTasksFacts(
	groups: BackgroundTaskGroups,
	subagentCount: number,
	loopCount: number,
):
{
	total: number;
	running: number;
}
{
	return {
		total: groups.running.length + groups.finished.length + subagentCount + loopCount,
		running: groups.running.length + loopCount,
	};
}

function asString(value: unknown): string | null
{
	return typeof value === "string" ? value : null;
}

function textOf(content: unknown): string
{
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((block) => asString(asRecord(block)?.["text"]) ?? "")
		.filter((text) => text !== "")
		.join("\n");
}

function tag(text: string, name: string): string | null
{
	const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
	return match?.[1] === undefined ? null : match[1].trim();
}

/** A tag's text with the CLI's XML escaping undone, as upstream reads summaries, results and output files. */
function decodedTag(text: string, name: string): string | null
{
	const value = tag(text, name);
	return value === null ? null : decodeXmlEntities(value);
}

function allTags(text: string, name: string): string[]
{
	return [...text.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map((match) =>
		(match[1] ?? "").trim(),
	);
}

/**
 * Upstream's status normalisation: a notification's running reads as completed, killed as
 * stopped, blocked and cancelled as failed, and anything else as completed. A missing status
 * (Monitor events) is no finished task.
 */
export function notificationStatus(status: string | null): Exclude<BackgroundTaskStatus, "running"> | null
{
	switch (status)
	{
		case null:
			return null;
		case "failed":
		case "blocked":
		case "cancelled":
			return "failed";
		case "killed":
		case "stopped":
			return "stopped";
		default:
			return "completed";
	}
}

/** The task type upstream reads from a notification summary's leading noun. */
const SUMMARY_TASK_TYPES: Readonly<Record<string, string>> =
{
	Agent: "local_agent",
	"Background agent": "local_agent",
	"Background workflow": "local_workflow",
	Workflow: "local_workflow",
	"Dynamic workflow": "local_workflow",
	"Background command": "local_bash",
	Monitor: "local_bash",
	"Remote task": "remote_agent",
};

const SUMMARY_NOUN =
	/^(Agent|Background agent|Dynamic workflow|Background workflow|Workflow|Background command|Monitor|Remote task|Task) "((?:(?!" (?:(?:failed|was stopped|is blocked):|from the previous session|was checkpointed) ).)+)" (?:completed|finished|failed|was|stopped|stream|script|appears|ended|is blocked|(?:\(run [^\s)"]+\) )?didn't finish before|from the previous session)/;

function summaryTaskType(summary: string): string | null
{
	const noun = SUMMARY_NOUN.exec(summary)?.[1];
	return noun === undefined ? null : (SUMMARY_TASK_TYPES[noun] ?? null);
}

/** Upstream's noun kind for a notification's task type; an unknown or missing type is a task. */
export function noticeKind(notification: Pick<TaskNotification, "taskType">): NoticeKind
{
	switch (notification.taskType)
	{
		case "local_bash":
			return "shell";
		case "local_agent":
		case "remote_agent":
		case "in_process_teammate":
			return "agent";
		case "local_workflow":
			return "workflow";
		case "monitor_mcp":
		case "monitor_ws":
			return "monitor";
		default:
			return "task";
	}
}

/** A finished background task, as its `<task-notification>` reports it. */
export interface TaskNotification
{
	/** The finished task's id, which is also the agent id a background Agent's hand-back names. */
	taskId: string | null;
	toolUseId: string | null;
	status: Exclude<BackgroundTaskStatus, "running">;
	/** A background Agent, whose completion upstream settles on its own "Ran agent" row. */
	agent: boolean;
	/** The `<task-type>` tag, else the type the summary's leading noun implies, as upstream reads it. */
	taskType: string | null;
	description: string;
	/** The `<summary>` with its XML escaping undone, e.g. `Workflow "x" failed: why`. */
	summary: string;
	/** How long the task ran, from the notification's `<usage><duration_ms>`. */
	durationMs: number | null;
}

const STOPPED_AGENT = /^Background agent "(.+)" was stopped by the user\.$/;

/**
 * The description of the background agent a plain-text task notification
 * reports the user stopped ('Background agent "..." was stopped by the user.'),
 * or null for any other text.
 */
export function stoppedAgentDescription(text: string): string | null
{
	return STOPPED_AGENT.exec(text.trim())?.[1] ?? null;
}

function durationOf(text: string | null): number | null
{
	if (text === null || !/^\d+$/.test(text)) return null;
	return Number(text);
}

/**
 * The finished task a user turn announces when it opens with a
 * `<task-notification>` block, or null for any other text and for
 * notifications that carry no terminal status (Monitor events).
 */
export function parseTaskNotification(text: string): TaskNotification | null
{
	const trimmed = text.trimStart();
	if (!trimmed.startsWith("<task-notification>")) return null;
	const status = notificationStatus(tag(trimmed, "status"));
	if (status === null) return null;
	const summary = decodedTag(trimmed, "summary") ?? "";
	return {
		taskId: tag(trimmed, "task-id"),
		toolUseId: tag(trimmed, "tool-use-id"),
		status,
		agent: summary.startsWith("Agent "),
		taskType: tag(trimmed, "task-type") ?? summaryTaskType(summary),
		description: /"([^"]*)"/.exec(summary)?.[1] ?? summary,
		summary,
		durationMs: durationOf(tag(trimmed, "duration_ms")),
	};
}

const NOTIFICATION_ENVELOPE = "[SYSTEM NOTIFICATION - NOT USER INPUT]";

/** A user turn's notification without the notice the CLI opens it with when it wakes an agent. */
function withoutEnvelope(content: string): string
{
	if (!content.startsWith(NOTIFICATION_ENVELOPE)) return content;
	const start = content.indexOf("<task-notification>");
	return start === -1 ? content : content.slice(start);
}

const MONITOR_EXPIRED = "[Monitor expired";

/** The `<task-notification>` a queued_command attachment or a queue enqueue carries, or null. */
function queuedNotification(record: Readonly<Record<string, unknown>>): string | null
{
	if (record["type"] === "attachment")
	{
		const attachment = asRecord(record["attachment"]);
		return attachment?.["type"] === "queued_command" ? asString(attachment["prompt"]) : null;
	}
	if (record["type"] === "queue-operation" && record["operation"] === "enqueue") return asString(record["content"]);
	return null;
}

function hookKind(type: string): BackgroundTaskKind
{
	if (type.includes("bash") || type.includes("shell")) return "bash";
	if (type.includes("agent")) return "agent";
	if (type.includes("monitor")) return "monitor";
	if (type.includes("workflow")) return "workflow";
	return "task";
}

const LAUNCH_ID_PATTERNS = [
	/running in background with ID: (\S+?)\.?(?:\s|$)/,
	/Monitor started \(task (\S+?)[,)]/,
	/agentId:\s*(\S+)/,
];

const LAUNCH_OUTPUT_FILE = /Output is being written to: (\S+?)\.?(?:\s|$)/;

function launchedTaskId(result: Readonly<Record<string, unknown>> | undefined, text: string): string | null
{
	for (const key of ["backgroundTaskId", "taskId", "agentId"])
	{
		const id = asString(result?.[key]);
		if (id !== null) return id;
	}
	for (const pattern of LAUNCH_ID_PATTERNS)
	{
		const id = pattern.exec(text)?.[1];
		if (id !== undefined) return id;
	}
	return null;
}

/** Whether a Bash call's result says its command runs on as a background task. */
export function movedToBackground(result: Readonly<Record<string, unknown>> | undefined): boolean
{
	return typeof result?.["backgroundTaskId"] === "string";
}

interface Tracked
{
	task: BackgroundTask;
	/** Order of the last status change, for newest-finished-first. */
	settledAt: number;
}

export function unprefixedAgentId(id: string): string
{
	return id.startsWith("agent-") ? id.slice("agent-".length) : id;
}

/**
 * Background work in a session: `run_in_background` Bash and Agent calls, Bash
 * calls the CLI moved to the background as they ran, and Monitor watches,
 * settled by their `<task-notification>` records and filled in by
 * TaskOutput/BashOutput reads, plus running subagents and Stop-hook
 * `background_tasks` the transcript window does not show.
 */
export function extractBackgroundTasks(
	records: readonly Readonly<Record<string, unknown>>[],
	live: BackgroundTaskLiveState,
): BackgroundTaskGroups
{
	const tasks: Tracked[] = [];
	const byToolUseId = new Map<string, Tracked>();
	const byTaskId = new Map<string, Tracked>();
	/** Launch calls awaiting the result that says whether (and as what) they backgrounded. */
	const pendingAgents = new Map<
		string,
		{
			description: string;
			startedAt: string | null;
		}
	>();
	/** Starts the task of a foreground command, should its result say the CLI moved it to the background. */
	const foregroundCommands = new Map<string, () => void>();
	const readers = new Map<string, string>();
	const stoppers = new Map<string, string>();
	let clock = 0;

	const track = (task: BackgroundTask): Tracked =>
	{
		// A re-seen launch is the same task; replacing it would strand the original as running.
		const known = task.toolUseId === null ? undefined : byToolUseId.get(task.toolUseId);
		if (known !== undefined) return known;
		const tracked =
		{
			task,
			settledAt: 0,
		};
		tasks.push(tracked);
		if (task.toolUseId !== null) byToolUseId.set(task.toolUseId, tracked);
		return tracked;
	};
	const find = (taskId: string | null, toolUseId: string | null): Tracked | undefined =>
		(toolUseId === null ? undefined : byToolUseId.get(toolUseId)) ??
		(taskId === null ? undefined : byTaskId.get(taskId));
	const settle = (
		tracked: Tracked,
		status: BackgroundTaskStatus,
		completedAt: string | null = null,
		durationMs: number | null = null,
	): void =>
	{
		tracked.task.status = status;
		tracked.task.completedAt = completedAt;
		tracked.task.durationMs = durationMs;
		tracked.settledAt = ++clock;
	};

	// The CLI writes one notification as a user record, a queued_command attachment or a queue enqueue, often more than one of these.
	const seenNotifications = new Set<string>();
	const applyNotification = (content: string, timestamp: string | null): void =>
	{
		if (!content.startsWith("<task-notification>") || seenNotifications.has(content)) return;
		seenNotifications.add(content);
		{
			const toolUseId = tag(content, "tool-use-id");
			const status = notificationStatus(tag(content, "status"));
			const summary = decodedTag(content, "summary");
			for (const taskId of allTags(content, "task-id"))
			{
				const tracked = find(taskId, toolUseId);
				if (tracked === undefined) continue;
				if (summary !== null) tracked.task.summary = summary;
				const outputFile = decodedTag(content, "output-file");
				if (outputFile !== null && tracked.task.kind !== "agent") tracked.task.outputFile = outputFile;
				const event = tag(content, "event");
				if (event !== null)
				{
					tracked.task.output = tracked.task.output === null ? event : `${tracked.task.output}\n${event}`;
				}
				const result = decodedTag(content, "result");
				if (result !== null) tracked.task.output = result;
				if (status !== null) settle(tracked, status, timestamp, durationOf(tag(content, "duration_ms")));
				// A monitor ends with an expiry event that carries no status.
				else if (event?.startsWith(MONITOR_EXPIRED) === true) settle(tracked, "completed", timestamp);
			}
		}
	};

	// Tracked first, so the main transcript's notifications, reads and stops settle them like its own tasks.
	for (const sidechainTask of live.sidechainTasks ?? [])
	{
		const tracked = track(
			{
				...sidechainTask,
			},
		);
		byTaskId.set(sidechainTask.id, tracked);
	}

	for (const record of records)
	{
		// The CLI's api-request-blob records copy earlier messages without timestamps; the originals already count.
		if (record["type"] === "api-request-blob") continue;
		const timestamp = asString(record["timestamp"]);
		const message = asRecord(record["message"]);
		const content = message?.["content"];

		if (record["type"] === "user" && typeof content === "string")
		{
			applyNotification(withoutEnvelope(content), timestamp);
			continue;
		}
		const queued = queuedNotification(record);
		if (queued !== null)
		{
			applyNotification(queued, timestamp);
			continue;
		}

		if (!Array.isArray(content)) continue;
		for (const raw of content)
		{
			const block = asRecord(raw);
			if (block === undefined) continue;

			if (block["type"] === "tool_use")
			{
				const id = asString(block["id"]);
				const name = asString(block["name"]);
				const input = asRecord(block["input"]) ?? {};
				if (id === null) continue;
				const background = input["run_in_background"] === true;
				const description = asString(input["description"]);
				const command = asString(input["command"]);
				const launch = (kind: BackgroundTaskKind, label: string | null | undefined): void =>
				{
					track(
						{
							id,
							parentTaskId: null,
							toolUseId: id,
							kind,
							description: label ?? "",
							command,
							...(name === "PowerShell" &&
							{
								shell: "powershell",
							}),
							status: "running",
							output: null,
							summary: null,
							outputFile: null,
							startedAt: timestamp,
							stopsAt: null,
							completedAt: null,
							durationMs: null,
						},
					);
				};
				if (name !== null && isShellTool(name))
				{
					const launchCommand = (): void =>
					{
						launch("bash", description ?? command);
					};
					if (background) launchCommand();
					else foregroundCommands.set(id, launchCommand);
				}
				else if (name === "Monitor")
				{
					launch("monitor", description ?? command);
				}
				else if (name === "Workflow")
				{
					// Its launch result names the harness task id; an error result drops it.
					launch("workflow", workflowCallName(input) ?? description);
				}
				else if (name === "Agent")
				{
					pendingAgents.set(
						id,
						{
							description: description ?? "",
							startedAt: timestamp,
						},
					);
				}
				else if (name === "TaskOutput" || name === "BashOutput")
				{
					const taskId = asString(input["task_id"]) ?? asString(input["bash_id"]);
					if (taskId !== null) readers.set(id, taskId);
				}
				else if (name !== null && TASK_STOPPERS.has(name))
				{
					const taskId = asString(input["task_id"]) ?? asString(input["shell_id"]);
					if (taskId !== null) stoppers.set(id, taskId);
				}
				continue;
			}

			if (block["type"] !== "tool_result") continue;
			const toolUseId = asString(block["tool_use_id"]);
			if (toolUseId === null) continue;
			const text = textOf(block["content"]);
			const result = asRecord(record["toolUseResult"]);
			const isError = block["is_error"] === true;

			const agent = pendingAgents.get(toolUseId);
			if (agent !== undefined && result?.["status"] === "teammate_spawned")
			{
				// An in-process teammate lives as long as the process that spawned it; upstream counts it as a task.
				pendingAgents.delete(toolUseId);
				if (!spawnedSince(timestamp, live.processStartedAt)) continue;
				const agentId =
					asString(result["agent_id"]) ?? asString(result["agentId"]) ?? launchedTaskId(result, text);
				const tracked = track(
					{
						id: agentId ?? toolUseId,
						parentTaskId: null,
						toolUseId,
						kind: "agent",
						description: agent.description,
						command: null,
						status: "running",
						output: null,
						summary: null,
						outputFile: null,
						startedAt: agent.startedAt,
						stopsAt: null,
						completedAt: null,
						durationMs: null,
					},
				);
				if (agentId !== null) byTaskId.set(agentId, tracked);
				// TaskStop names a teammate by its name as often as by its id.
				const name = asString(result["name"]);
				if (name !== null) byTaskId.set(name, tracked);
				continue;
			}
			if (agent !== undefined)
			{
				pendingAgents.delete(toolUseId);
				if (result?.["isAsync"] === true || text.startsWith("Async agent launched"))
				{
					const taskId = launchedTaskId(result, text);
					const tracked = track(
						{
							id: taskId ?? toolUseId,
							parentTaskId: null,
							toolUseId,
							kind: "agent",
							description: agent.description,
							command: null,
							status: "running",
							output: null,
							summary: null,
							outputFile: null,
							startedAt: agent.startedAt,
							stopsAt: null,
							completedAt: null,
							durationMs: null,
						},
					);
					if (taskId !== null) byTaskId.set(taskId, tracked);
				}
				continue;
			}

			// Its time limit or an arriving message moves a command to the background, as only its result's task id tells.
			if (movedToBackground(result)) foregroundCommands.get(toolUseId)?.();
			foregroundCommands.delete(toolUseId);

			const launched = byToolUseId.get(toolUseId);
			if (launched !== undefined)
			{
				if (isError)
				{
					tasks.splice(tasks.indexOf(launched), 1);
					byToolUseId.delete(toolUseId);
					continue;
				}
				const taskId = launchedTaskId(result, text);
				if (taskId !== null)
				{
					launched.task.id = taskId;
					byTaskId.set(taskId, launched);
				}
				const outputFile = LAUNCH_OUTPUT_FILE.exec(text)?.[1];
				if (outputFile !== undefined) launched.task.outputFile = outputFile;
				if (launched.task.kind === "monitor")
				{
					launched.task.stopsAt = monitorDeadline(
						result?.["timeoutMs"],
						epoch(timestamp) ?? epoch(launched.task.startedAt),
					);
				}
				continue;
			}

			const readTaskId = readers.get(toolUseId);
			if (readTaskId !== undefined)
			{
				const tracked = byTaskId.get(readTaskId);
				const output = tag(text, "output") ?? tag(text, "stdout");
				if (tracked !== undefined && output !== null) tracked.task.output = output;
				continue;
			}

			const stopTaskId = stoppers.get(toolUseId);
			if (stopTaskId !== undefined && !isError)
			{
				const tracked = byTaskId.get(stopTaskId);
				if (tracked?.task.status === "running") settle(tracked, "stopped", timestamp);
			}
		}
	}

	const subagentEnds = new Map(
		(live.teammates ?? []).map((agent) => [unprefixedAgentId(agent.id), subagentEnd(agent, live.processStartedAt)]),
	);
	/** When the nearest agent above a task that has ended did so, by its listed task or else by its subagent record. */
	const ancestorEnd = (task: BackgroundTask): string | null =>
	{
		if (task.parentTaskId === null) return null;
		const parent = byTaskId.get(task.parentTaskId)?.task;
		if (parent !== undefined && parent.status !== "running") return parent.completedAt;
		return subagentEnds.get(task.parentTaskId) ?? (parent === undefined ? null : ancestorEnd(parent));
	};
	// An agent only notifies once none of its background children are live, so one it launched before then is over.
	for (const tracked of tasks)
	{
		if (tracked.task.status !== "running") continue;
		const completedAt = ancestorEnd(tracked.task);
		const started = epoch(tracked.task.startedAt);
		const ended = epoch(completedAt);
		if (started !== null && ended !== null && started <= ended) settle(tracked, "stopped", completedAt);
	}

	if (!live.sessionActive)
	{
		for (const tracked of tasks)
		{
			if (tracked.task.status === "running") settle(tracked, "stopped");
		}
	}

	const liveTasks: BackgroundTask[] = [];
	for (const subagent of live.runningSubagents ?? [])
	{
		const agentId = unprefixedAgentId(subagent.agentId);
		if (byToolUseId.has(subagent.key) || (agentId !== "" && byTaskId.has(agentId))) continue;
		liveTasks.push(
			{
				id: agentId === "" ? subagent.key : agentId,
				parentTaskId: null,
				toolUseId: agentId === "" ? subagent.key : null,
				kind: "agent",
				description: subagent.description,
				command: null,
				status: "running",
				output: null,
				summary: null,
				outputFile: null,
				completedAt: null,
				durationMs: null,
				startedAt: null,
				stopsAt: null,
			},
		);
	}
	for (const teammate of live.teammates ?? [])
	{
		if (teammate.taskKind !== IN_PROCESS_TEAMMATE) continue;
		const agentId = unprefixedAgentId(teammate.id);
		const known = byTaskId.get(agentId);
		if (teammate.stopped === true)
		{
			if (known?.task.status === "running") settle(known, "stopped");
			continue;
		}
		if (teammate.idle === true)
		{
			if (known?.task.status === "running") settle(known, "completed");
			continue;
		}
		if (!live.sessionActive || known !== undefined || !spawnedSince(teammate.startedAt, live.processStartedAt))
			continue;
		liveTasks.push(
			{
				id: agentId,
				parentTaskId: null,
				toolUseId: null,
				kind: "agent",
				description: teammate.description ?? teammate.name ?? agentId,
				command: null,
				status: "running",
				output: null,
				summary: null,
				outputFile: null,
				completedAt: null,
				durationMs: null,
				startedAt: teammate.startedAt,
				stopsAt: null,
			},
		);
	}
	// A running teammate's in-flight foreground command is a task of its own upstream.
	for (const teammate of live.teammates ?? [])
	{
		if (teammate.taskKind !== IN_PROCESS_TEAMMATE || teammate.pendingCommand == null) continue;
		const agentId = unprefixedAgentId(teammate.id);
		const running =
			byTaskId.get(agentId)?.task.status === "running" || liveTasks.some((task) => task.id === agentId);
		if (!running) continue;
		liveTasks.push(
			{
				id: `${agentId}:command`,
				parentTaskId: null,
				toolUseId: null,
				kind: "bash",
				description: teammate.pendingCommand,
				command: null,
				status: "running",
				output: null,
				summary: null,
				outputFile: null,
				completedAt: null,
				durationMs: null,
				startedAt: null,
				stopsAt: null,
			},
		);
	}
	for (const hookTask of live.hookTasks ?? [])
	{
		if (!isRunningBackgroundTask(hookTask)) continue;
		const id = unprefixedAgentId(hookTask.id);
		if (byTaskId.has(id) || liveTasks.some((task) => task.id === id)) continue;
		liveTasks.push(
			{
				id,
				parentTaskId: null,
				toolUseId: null,
				kind: hookKind(hookTask.type),
				description: hookTask.description,
				command: hookTask.command ?? null,
				status: "running",
				output: null,
				summary: null,
				outputFile: null,
				completedAt: null,
				durationMs: null,
				startedAt: null,
				stopsAt: null,
			},
		);
	}

	const ordered = [
		...tasks.filter((tracked) => tracked.task.status === "running").map((t) => t.task),
		...liveTasks,
		...tasks
			.filter((tracked) => tracked.task.status !== "running")
			.toSorted((a, b) => a.settledAt - b.settledAt)
			.map((tracked) => tracked.task),
	];
	return groupBackgroundTasks(ordered);
}
