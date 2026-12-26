/**
 * A session's workflow runs, read from what the CLI writes to disk: each
 * `Workflow` launch result (`toolUseResult` with `taskType: "local_workflow"`),
 * its `<task-notification>`, the `workflows/<runId>.json` run file once the run
 * ends, and while it runs `subagents/workflows/<runId>/journal.jsonl` plus each
 * agent's `agent-*.meta.json` and transcript mtime.
 */
import {closeSync, fstatSync, openSync, readFileSync, readSync, statSync} from "node:fs";
import {join, relative, sep} from "node:path";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import {z} from "zod";
import {notificationStatus} from "./background-tasks";
import {toLenient} from "./lenient-schema";
import {foldJsonl, IncrementalJsonlCache, type JsonlFold} from "./incremental-jsonl";
import {asRecord, errnoCode} from "./narrow";
import {trackedReadFileSync} from "./perf/tracked-fs";
import type * as schema from "./db/schema";
import {JsonValueSchema} from "./json-value-schema";
import {transcriptFilePath} from "./structured-transcript";
import
{
	RuntimeWorkflowProgressEntrySchema,
	type WorkflowAgentEntry,
	type WorkflowProgressEntry,
	type WorkflowRunStatus,
} from "./workflow-progress";
import {numberPhases, scriptPhaseTitles} from "./workflow-script-meta";

type IndexDb = BetterSQLite3Database<typeof schema>;

export const WorkflowLaunchStatusSchema = z.enum(["async_launched", "remote_launched"]);
export const WorkflowLaunchTaskTypeSchema = z.enum(["local_workflow", "remote_agent"]);

/**
 * The `toolUseResult` of a `Workflow` call that launched a run: the CLI's
 * output schema (2.1.318 `en`). Only `status` and `taskId` are always present;
 * `taskType`/`runId` are absent on transcripts written before those fields
 * existed, `runId` is absent for `remote_launched`, and a compile failure
 * carries `error` with no `transcriptDir`/`scriptPath`.
 */
export const WorkflowLaunchResultSchema = z.strictObject(
	{
		status: WorkflowLaunchStatusSchema,
		taskId: z.string(),
		taskType: WorkflowLaunchTaskTypeSchema.optional(),
		workflowName: z.string().optional(),
		runId: z.string().optional(),
		summary: z.string().optional(),
		transcriptDir: z.string().optional(),
		scriptPath: z.string().optional(),
		/** CCR session URL, only for `remote_launched`. */
		sessionUrl: z.string().optional(),
		/** Non-blocking heads-up for a remote launch. */
		warning: z.string().optional(),
		/** Set when the script failed its syntax check and nothing launched. */
		error: z.string().optional(),
	},
);

export const WorkflowRunFileStatusSchema = z.enum(["completed", "failed", "killed"]);

/** `<session>/workflows/<runId>.json`, written when a run ends. */
export const WorkflowRunFileSchema = z.strictObject(
	{
		runId: z.string(),
		timestamp: z.string(),
		taskId: z.string(),
		script: z.string(),
		scriptPath: z.string(),
		args: JsonValueSchema.optional(),
		result: JsonValueSchema,
		error: z.string().optional(),
		agentCount: z.number(),
		logs: z.array(JsonValueSchema),
		durationMs: z.number(),
		summary: z.string(),
		workflowName: z.string(),
		status: WorkflowRunFileStatusSchema,
		startTime: z.number(),
		phases: z.array(JsonValueSchema),
		defaultModel: z.string(),
		workflowProgress: z.array(JsonValueSchema),
		totalTokens: z.number(),
		totalToolCalls: z.number(),
	},
);

/** One line of `subagents/workflows/<runId>/journal.jsonl`. */
export const WorkflowJournalEventSchema = z.discriminatedUnion("type", [
	z.strictObject(
		{
			type: z.literal("launched"),
			/** Hex SHA-256 of the workflow's input, written by newer CLIs. */
			inputSha256: z.string().optional(),
		},
	),
	z.strictObject(
		{
			type: z.literal("started"),
			key: z.string(),
			agentId: z.string(),
			label: z.string().optional(),
			phase: z.string().optional(),
		},
	),
	z.strictObject(
		{
			type: z.literal("result"),
			key: z.string(),
			agentId: z.string(),
			result: JsonValueSchema,
			// Whether the agent's result reported on a Remote Control device.
			remoteControlDeviceReport: z.boolean().optional(),
			// Whether the agent's result carried content read from another person's artifact.
			foreignArtifactContent: z.boolean().optional(),
			toolsUsed: z.array(z.string()).optional(),
			// The parent session the agent ran under.
			sessionId: z.string().optional(),
		},
	),
	z.strictObject(
		{
			type: z.literal("failed"),
			key: z.string(),
			agentId: z.string(),
		},
	),
]);

/** `subagents/workflows/<runId>/agent-<agentId>.meta.json`. */
export const WorkflowAgentMetaSchema = z.strictObject(
	{
		agentType: z.string(),
		isBuiltIn: z.boolean().optional(),
		description: z.string().optional(),
		workflowPhase: z.string().optional(),
		/** Absent from meta files that hold only `agentType`. */
		spawnDepth: z.number().optional(),
		worktreePath: z.string().optional(),
		spawnedWithWorktree: z.boolean().optional(),
		requestShape: z.string().optional(),
		requestNonInteractive: z.boolean().optional(),
		model: z.string().optional(),
		pickedEffortModel: z.string().optional(),
		inWorkflowRun: z.boolean().optional(),
		/** Observed only as true: the agent was launched without naming a model. */
		modelNotNamed: z.boolean().optional(),
	},
);

const RuntimeLaunchResultSchema = /* @__PURE__ */ toLenient(WorkflowLaunchResultSchema);
const RuntimeRunFileSchema = /* @__PURE__ */ toLenient(WorkflowRunFileSchema);
const RuntimeJournalEventSchema = /* @__PURE__ */ toLenient(WorkflowJournalEventSchema);
type JournalEvent = z.infer<typeof RuntimeJournalEventSchema>;
const RuntimeAgentMetaSchema = /* @__PURE__ */ toLenient(WorkflowAgentMetaSchema);

export interface WorkflowRun
{
	runId: string;
	/** The latest launch's background task id. */
	taskId: string;
	/** The latest launch's `Workflow` tool_use id. */
	toolUseId: string;
	/** Every launch of this run in transcript order; a resumed run is launched again under the same runId. */
	toolUseIds: string[];
	workflowName: string;
	scriptPath: string;
	transcriptDir: string;
	description: string;
	status: WorkflowRunStatus;
	/** The latest launch's `<task-notification>` summary, else the run file's `error`. */
	summary: string | null;
	/** Epoch ms. */
	startedAt: number | null;
	durationMs: number | null;
	totalTokens: number | null;
	progress: WorkflowProgressEntry[];
}

interface Launch
{
	toolUseId: string;
	timestamp: string | null;
	runId: string;
	result: z.infer<typeof RuntimeLaunchResultSchema>;
}

interface Notification
{
	taskId: string | null;
	toolUseId: string | null;
	status: Exclude<WorkflowRunStatus, "running">;
	summary: string | null;
	durationMs: number | null;
}

function asString(value: unknown): string | null
{
	return typeof value === "string" ? value : null;
}

function tag(text: string, name: string): string | null
{
	const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
	return match?.[1] === undefined ? null : match[1].trim();
}

function parseNotification(text: string): Notification | null
{
	if (!text.trimStart().startsWith("<task-notification>")) return null;
	const status = notificationStatus(tag(text, "status"));
	if (status === null) return null;
	const duration = tag(text, "duration_ms");
	return {
		taskId: tag(text, "task-id"),
		toolUseId: tag(text, "tool-use-id"),
		status,
		summary: tag(text, "summary"),
		durationMs: duration !== null && /^\d+$/.test(duration) ? Number(duration) : null,
	};
}

/** The text of each `text` block in a message's `content` array. */
function textBlocks(content: unknown): string[]
{
	if (!Array.isArray(content)) return [];
	return content.flatMap((block) =>
	{
		const text = asRecord(block)?.["type"] === "text" ? asString(asRecord(block)?.["text"]) : null;
		return text === null ? [] : [text];
	});
}

/** Every text a record could carry a `<task-notification>` in: a user turn, a queued_command attachment, a queue enqueue. */
function notificationTexts(record: Readonly<Record<string, unknown>>): string[]
{
	if (record["type"] === "queue-operation" && record["operation"] === "enqueue")
	{
		const content = asString(record["content"]);
		return content === null ? [] : [content];
	}
	if (record["type"] === "attachment")
	{
		const attachment = asRecord(record["attachment"]);
		const prompt = attachment?.["type"] === "queued_command" ? asString(attachment["prompt"]) : null;
		return prompt === null ? [] : [prompt];
	}
	if (record["type"] !== "user") return [];
	const content = asRecord(record["message"])?.["content"];
	return typeof content === "string" ? [content] : textBlocks(content);
}

function launchOf(record: Readonly<Record<string, unknown>>): Launch | null
{
	const parsed = RuntimeLaunchResultSchema.safeParse(record["toolUseResult"]);
	if (!parsed.success) return null;
	// A compile-failed launch (`error`, or an `is_error` tool_result) never started a run, like upstream `Et`.
	if (parsed.data.error !== undefined) return null;
	// Remote launches carry no runId; they are not built into runs until one reaches disk.
	const {runId} = parsed.data;
	if (runId === undefined) return null;
	const content = asRecord(record["message"])?.["content"];
	if (!Array.isArray(content)) return null;
	for (const block of content)
	{
		const toolResult = asRecord(block);
		const toolUseId = asString(toolResult?.["tool_use_id"]);
		if (toolUseId === null) continue;
		if (toolResult?.["is_error"] === true) return null;
		return {
			toolUseId,
			timestamp: asString(record["timestamp"]),
			runId,
			result: parsed.data,
		};
	}
	return null;
}

/**
 * Only these lines can hold a launch result or a notification; skip parsing the rest.
 * Pre-field transcripts whose launch has no `taskType` are deliberately skipped.
 */
function mightMatter(line: string): boolean
{
	return line.includes("local_workflow") || line.includes("<task-notification>");
}

function parseRecord(line: string): Record<string, unknown> | undefined
{
	try
	{
		return asRecord(JSON.parse(line));
	}
	catch
	{
		return undefined;
	}
}

/** What a session transcript says about its workflow runs. */
interface WorkflowTranscriptState
{
	/** Each run's launches in transcript order, the runs ordered by their latest launch. */
	launches: Map<string, Launch[]>;
	notifications: Notification[];
}

const WORKFLOW_FOLD: JsonlFold<WorkflowTranscriptState> =
{
	create: () => (
	{
		launches: new Map(),
		notifications: [],
	}),
	terminatedLinesOnly: true,
	add({launches, notifications}, line)
	{
		if (!mightMatter(line)) return;
		const record = parseRecord(line);
		if (record === undefined) return;
		const launch = launchOf(record);
		if (launch !== null)
		{
			const {runId} = launch;
			// Re-insert so the map orders runs by their latest launch.
			const previous = launches.get(runId) ?? [];
			launches.delete(runId);
			launches.set(runId, [...previous, launch]);
			return;
		}
		for (const content of notificationTexts(record))
		{
			const notification = parseNotification(content);
			if (notification !== null) notifications.push(notification);
		}
	},
};

/** Each entry holds only a session's launches and notifications, not its transcript. */
const WORKFLOW_TRANSCRIPT_CACHE_ENTRIES = 64;

const workflowTranscriptCache = new IncrementalJsonlCache<WorkflowTranscriptState>(WORKFLOW_TRANSCRIPT_CACHE_ENTRIES);

/**
 * `read` applied to what the transcript at `path` says about its workflow runs, or null when there is no transcript.
 * The first call streams the whole file; later ones read only what was appended since. `read` is synchronous because
 * the next call folds new lines into the same state.
 */
async function withWorkflowTranscript<T>(path: string, read: (state: WorkflowTranscriptState) => T): Promise<T | null>
{
	return workflowTranscriptCache.exclusive(path, async () =>
	{
		let state: WorkflowTranscriptState;
		try
		{
			state = await foldJsonl(path, WORKFLOW_FOLD, workflowTranscriptCache);
		}
		catch (error)
		{
			if (errnoCode(error) === "ENOENT") return null;
			throw error;
		}
		return read(state);
	});
}

/** The script the latest launch of `runId` named in a session transcript; null when there is no such launch or script. */
export async function readLaunchedScriptPath(transcriptPath: string, runId: string): Promise<string | null>
{
	return withWorkflowTranscript(
		transcriptPath,
		({launches}) => launches.get(runId)?.at(-1)?.result.scriptPath ?? null,
	);
}

function readJson(path: string): unknown
{
	try
	{
		return JSON.parse(readFileSync(path, "utf8"));
	}
	catch
	{
		return undefined;
	}
}

function mtimeMs(path: string): number | undefined
{
	try
	{
		return statSync(path).mtimeMs;
	}
	catch
	{
		return undefined;
	}
}

function readRunFile(sessionDir: string, runId: string): z.infer<typeof WorkflowRunFileSchema> | null
{
	const parsed = RuntimeRunFileSchema.safeParse(readJson(join(sessionDir, "workflows", `${runId}.json`)));
	return parsed.success ? parsed.data : null;
}

function runFileStatus(status: string): Exclude<WorkflowRunStatus, "running">
{
	return notificationStatus(status) ?? "completed";
}

function progressEntries(raw: readonly unknown[]): WorkflowProgressEntry[]
{
	return raw.flatMap((entry) =>
	{
		const parsed = RuntimeWorkflowProgressEntrySchema.safeParse(entry);
		return parsed.success ? [parsed.data] : [];
	});
}

function journalEvents(transcriptDir: string): JournalEvent[]
{
	let lines: string[];
	try
	{
		lines = readFileSync(join(transcriptDir, "journal.jsonl"), "utf8").split("\n");
	}
	catch
	{
		return [];
	}
	return lines.flatMap((line) =>
	{
		if (line === "") return [];
		let raw: unknown;
		try
		{
			raw = JSON.parse(line);
		}
		catch
		{
			return [];
		}
		const parsed = RuntimeJournalEventSchema.safeParse(raw);
		return parsed.success ? [parsed.data] : [];
	});
}

/** Each agent's `toolsUsed` from its journal `result` event; the latest result wins. */
function journalToolsUsed(events: readonly JournalEvent[]): Map<string, string[]>
{
	const toolsUsed = new Map<string, string[]>();
	for (const event of events)
	{
		if (event.type === "result" && event.toolsUsed !== undefined) toolsUsed.set(event.agentId, event.toolsUsed);
	}
	return toolsUsed;
}

/** A completed run's file entries, with each agent's `toolsUsed` from the journal. */
function withJournalToolsUsed(entries: WorkflowProgressEntry[], transcriptDir: string): WorkflowProgressEntry[]
{
	const toolsUsed = journalToolsUsed(journalEvents(transcriptDir));
	if (toolsUsed.size === 0) return entries;
	return entries.map((entry) =>
	{
		if (entry.type !== "workflow_agent" || entry.toolsUsed !== undefined || entry.agentId === undefined)
			return entry;
		const tools = toolsUsed.get(entry.agentId);
		return tools === undefined
			? entry
			:
				{
					...entry,
					toolsUsed: tools,
				};
	});
}

interface JournalAgent
{
	/** Empty for an agent that failed before it spawned (journal `failed` with `agentId: ""`). */
	agentId: string;
	label?: string;
	phase?: string;
	state: WorkflowAgentEntry["state"];
}

/** Bytes read from the end of an agent transcript to find its last assistant record. */
const AGENT_TAIL_BYTES = 64 * 1024;

interface AgentTail
{
	/** Input + cache read + cache creation + output (within 0.5% of the CLI's per-agent `tokens`) of the last real response. */
	tokens?: number;
	/** The text of the API error message the transcript ends with: why an agent that failed there did. */
	apiError?: string;
}

/**
 * What the assistant records in the transcript's final 64 KB say about its agent. An API error
 * message's `usage` is all zeros, so the tokens come from the last record that isn't one.
 */
function readAgentTail(transcriptPath: string): AgentTail | undefined
{
	let tail: string;
	try
	{
		const fd = openSync(transcriptPath, "r");
		try
		{
			const {size} = fstatSync(fd);
			const length = Math.min(size, AGENT_TAIL_BYTES);
			const buffer = Buffer.alloc(length);
			readSync(fd, buffer, 0, length, size - length);
			tail = buffer.toString("utf8");
		}
		finally
		{
			closeSync(fd);
		}
	}
	catch
	{
		return undefined;
	}
	const agentTail: AgentTail = {};
	const lines = tail.split("\n");
	for (let i = lines.length - 1; i >= 0; i--)
	{
		const line = lines[i];
		if (line === undefined || !line.includes('"usage"')) continue;
		const record = parseRecord(line);
		if (record?.["type"] !== "assistant") continue;
		const message = asRecord(record["message"]);
		const usage = asRecord(message?.["usage"]);
		if (usage === undefined) continue;
		if (record["isApiErrorMessage"] === true)
		{
			const apiError = textBlocks(message?.["content"]).join("\n");
			if (apiError !== "") agentTail.apiError ??= apiError;
			continue;
		}
		const count = (key: string): number => (typeof usage[key] === "number" ? usage[key] : 0);
		agentTail.tokens =
			count("input_tokens") +
			count("cache_read_input_tokens") +
			count("cache_creation_input_tokens") +
			count("output_tokens");
		break;
	}
	return agentTail;
}

/** The phases the run's script declares; none when the launch named no script or it can't be read. */
function declaredPhaseTitles(scriptPath: string | undefined): string[]
{
	if (scriptPath === undefined) return [];
	let source: string;
	try
	{
		source = trackedReadFileSync(scriptPath);
	}
	catch
	{
		return [];
	}
	return scriptPhaseTitles(source);
}

/**
 * A running run's `workflowProgress`, synthesized from its journal: agents in
 * first-started order, phases numbered as the CLI does (the script's declared
 * ones, then the others in first-seen order), `started` →
 * `progress`, `result` → `done`, `failed` → `error`. The agent's meta file
 * fills in a missing label or phase; its mtime is the start time,
 * its transcript's mtime the last progress and its transcript's last usage the tokens.
 * The journal never says why an agent failed; the API error its transcript ends with does.
 *
 * Queued agents (CLI progress `state:"start"`, `queuedAt`, no `startedAt`) are streamed only to the
 * SDK/bridge, never journaled, so a live run's total is a lower bound; the anticipate ghost cell
 * stands in for them (upstream counts them as `pending`).
 */
function journalProgress(transcriptDir: string, scriptPath: string | undefined): WorkflowProgressEntry[]
{
	const events = journalEvents(transcriptDir);
	const toolsUsed = journalToolsUsed(events);
	const agents: JournalAgent[] = [];
	// Each agent by its id, and an id-less one by `key:<journal key>` until a start names its id.
	const byId = new Map<string, JournalAgent>();
	for (const event of events)
	{
		if (event.type === "launched") continue;
		const keyed = `key:${event.key}`;
		let agent = byId.get(event.agentId === "" ? keyed : event.agentId);
		if (agent === undefined && event.agentId !== "")
		{
			agent = byId.get(keyed);
			if (agent !== undefined)
			{
				agent.agentId = event.agentId;
				byId.delete(keyed);
			}
		}
		if (agent === undefined)
		{
			agent =
			{
				agentId: event.agentId,
				state: "progress",
			};
			agents.push(agent);
		}
		byId.set(agent.agentId === "" ? keyed : agent.agentId, agent);
		if (event.type === "started")
		{
			if (event.label !== undefined) agent.label = event.label;
			if (event.phase !== undefined) agent.phase = event.phase;
			if (agent.state !== "done") agent.state = "progress";
		}
		else
		{
			agent.state = event.type === "result" ? "done" : "error";
		}
	}

	const entries: WorkflowAgentEntry[] = [];
	for (const agent of agents)
	{
		const {agentId} = agent;
		if (agentId === "")
		{
			// Failed before it spawned: no meta file or transcript to read.
			entries.push(
				{
					type: "workflow_agent",
					index: entries.length + 1,
					label: "Agent",
					agentId,
					state: agent.state,
				},
			);
			continue;
		}
		const metaPath = join(transcriptDir, `agent-${agentId}.meta.json`);
		const meta = RuntimeAgentMetaSchema.safeParse(readJson(metaPath));
		const phaseTitle = agent.phase ?? (meta.success ? meta.data.workflowPhase : undefined);
		const entry: WorkflowAgentEntry =
		{
			type: "workflow_agent",
			index: entries.length + 1,
			label: agent.label ?? (meta.success ? meta.data.description : undefined) ?? agentId,
			agentId,
			state: agent.state,
		};
		if (phaseTitle !== undefined) entry.phaseTitle = phaseTitle;
		const tools = toolsUsed.get(agentId);
		if (tools !== undefined) entry.toolsUsed = tools;
		const startedAt = mtimeMs(metaPath);
		if (startedAt !== undefined) entry.startedAt = startedAt;
		const agentTranscript = join(transcriptDir, `agent-${agentId}.jsonl`);
		const lastProgressAt = mtimeMs(agentTranscript);
		if (lastProgressAt !== undefined) entry.lastProgressAt = lastProgressAt;
		const agentTail = readAgentTail(agentTranscript);
		if (agentTail?.tokens !== undefined) entry.tokens = agentTail.tokens;
		if (agent.state === "error" && agentTail?.apiError !== undefined) entry.error = agentTail.apiError;
		entries.push(entry);
	}
	const phases = numberPhases(
		declaredPhaseTitles(scriptPath),
		entries.flatMap(({phaseTitle}) => (phaseTitle === undefined ? [] : [phaseTitle])),
	);
	for (const entry of entries)
	{
		const phaseIndex = entry.phaseTitle === undefined ? undefined : phases.get(entry.phaseTitle);
		if (phaseIndex !== undefined) entry.phaseIndex = phaseIndex;
	}
	const phaseEntries = [...phases].map(([title, index]): WorkflowProgressEntry => (
	{
		type: "workflow_phase",
		index,
		title,
	}));
	return [...phaseEntries, ...entries];
}

function epochMs(timestamp: string | null): number | null
{
	if (timestamp === null) return null;
	const ms = Date.parse(timestamp);
	return Number.isNaN(ms) ? null : ms;
}

/** The workflow runs of the session whose transcript is `transcriptPath`, in launch order of each run's latest launch. */
export async function readWorkflowRuns(transcriptPath: string): Promise<WorkflowRun[]>
{
	const sessionDir = transcriptPath.replace(/\.jsonl$/, "");
	return (await withWorkflowTranscript(transcriptPath, (state) => workflowRuns(state, sessionDir))) ?? [];
}

function workflowRuns({launches, notifications}: WorkflowTranscriptState, sessionDir: string): WorkflowRun[]
{
	return [...launches].flatMap(([runId, runLaunches]): WorkflowRun[] =>
	{
		const latest = runLaunches.at(-1);
		if (latest === undefined) return [];
		const {taskId} = latest.result;
		const notification = notifications.findLast(
			(candidate) => candidate.toolUseId === latest.toolUseId || candidate.taskId === taskId,
		);
		// A resumed run's file can still describe an earlier launch; only the latest launch's file counts.
		const runFile = readRunFile(sessionDir, runId);
		const file = runFile?.taskId === taskId ? runFile : null;
		return [
			{
				runId,
				taskId,
				toolUseId: latest.toolUseId,
				toolUseIds: runLaunches.map((launch) => launch.toolUseId),
				workflowName: latest.result.workflowName ?? "",
				scriptPath: latest.result.scriptPath ?? "",
				transcriptDir: latest.result.transcriptDir ?? "",
				description: file?.summary ?? latest.result.summary ?? "",
				status: notification?.status ?? (file === null ? "running" : runFileStatus(file.status)),
				// A failed run's file carries its error; it stands in when no notification reached the transcript.
				summary: notification?.summary ?? file?.error ?? null,
				startedAt: file?.startTime ?? epochMs(latest.timestamp),
				durationMs: file?.durationMs ?? notification?.durationMs ?? null,
				totalTokens: file?.totalTokens ?? null,
				progress:
					file === null
						? journalProgress(join(sessionDir, "subagents", "workflows", runId), latest.result.scriptPath)
						: withJournalToolsUsed(
								progressEntries(file.workflowProgress),
								join(sessionDir, "subagents", "workflows", runId),
							),
			},
		];
	});
}

/**
 * The session id whose workflow runs a change at `path` affects: a run file
 * (`<session>/workflows/<runId>.json`) or anything in a run's transcript
 * directory (`<session>/subagents/workflows/<runId>/…`). Null for any other path.
 */
export function workflowSessionIdForPath(path: string, projectsDir: string): string | null
{
	const rel = relative(projectsDir, path);
	if (rel.startsWith("..")) return null;
	const parts = rel.split(sep);
	const [, session, first, second, third, fourth] = parts;
	if (session === undefined) return null;
	if (parts.length === 4 && first === "workflows" && second?.endsWith(".json") === true) return session;
	if (
		parts.length === 6 &&
		first === "subagents" &&
		second === "workflows" &&
		third !== undefined &&
		fourth !== undefined
	)
	{
		return session;
	}
	return null;
}

/** The workflow runs of session `id`, or none when the index has no transcript for it. */
export async function readSessionWorkflowRuns(db: IndexDb, id: string): Promise<WorkflowRun[]>
{
	const filePath = transcriptFilePath(db, id);
	return filePath ? readWorkflowRuns(filePath) : [];
}
