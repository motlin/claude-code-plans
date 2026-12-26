import type {Dirent} from "node:fs";
import {readdir} from "node:fs/promises";
import {join} from "node:path";
import type {CodeStats, ModelUsage} from "./api/code-stats";
import {CodeStatsStore, type TranscriptState} from "./code-stats-store";
import {getCacheDir} from "./db/connection";
import {localDateKey} from "./home-stats";
import {currentJsonlState, foldJsonl, IncrementalJsonlCache, type JsonlFold} from "./incremental-jsonl";
import {mapLimit} from "./map-limit";
import {mightBeCountableMessageLine} from "./message-count";
import {SYNTHETIC_MODEL} from "./model-name";
import {asRecord, errnoCode, objectKeys} from "./narrow";
import {defaultClaudeDir} from "./settings-file";

// Server-side port of the desktop app's `/stats` aggregation (heavyWorkWorker.js `Kp`/`Qp`/`Zp`/`rm`). Two things
// differ: nothing is seeded from ~/.claude/stats-cache.json, which goes stale, so every transcript counts however old
// it is; and a transcript is folded once and then only from its last read byte on, so none is skipped for its size.
// What was folded outlives the server in a store of its own.

const DETAIL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Transcripts read at once. */
const READ_CONCURRENCY = 8;
/** Messages merged between two yields to the event loop. */
const MERGE_BATCH = 10_000;

const USAGE_FIELDS =
{
	inputTokens: "input_tokens",
	outputTokens: "output_tokens",
	cacheReadInputTokens: "cache_read_input_tokens",
	cacheCreationInputTokens: "cache_creation_input_tokens",
} as const satisfies Record<keyof ModelUsage, string>;
const USAGE_KEYS = objectKeys(USAGE_FIELDS);

type DetailDay = NonNullable<CodeStats["detail"]>["days"][number];

function emptyUsage(): ModelUsage
{
	return {
		inputTokens: 0,
		outputTokens: 0,
		cacheReadInputTokens: 0,
		cacheCreationInputTokens: 0,
	};
}

function entryOf<K, V>(map: Map<K, V>, key: K, create: () => V): V
{
	let value = map.get(key);
	if (value === undefined)
	{
		value = create();
		map.set(key, value);
	}
	return value;
}

function parseLine(line: string): Record<string, unknown> | undefined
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

function addLine(state: TranscriptState, line: string, isSubagent: boolean): void
{
	// Raw API request bodies are most of a long transcript's bytes and never messages, so they are not worth parsing.
	if (line.startsWith('{"type":"api-request",') || !mightBeCountableMessageLine(line)) return;
	const record = parseLine(line);
	if (record === undefined || (record["type"] !== "user" && record["type"] !== "assistant")) return;
	if (!isSubagent && record["isSidechain"] === true) return;
	const timestamp = record["timestamp"];
	if (typeof timestamp !== "string") return;
	const at = new Date(timestamp);
	if (Number.isNaN(at.getTime())) return;

	state.firstTimestamp ??= timestamp;
	state.lastTimestamp = timestamp;
	const date = localDateKey(at);
	const day = entryOf(state.days, date, () => (
	{
		messageCount: 0,
		toolCallCount: 0,
	}));
	day.messageCount++;
	if (record["type"] !== "assistant") return;

	const message = asRecord(record["message"]);
	const content = message?.["content"];
	if (Array.isArray(content))
		day.toolCallCount += content.filter((block) => asRecord(block)?.["type"] === "tool_use").length;

	const usage = asRecord(message?.["usage"]);
	const model = message?.["model"];
	const id = message?.["id"] ?? record["uuid"];
	if (usage === undefined || typeof model !== "string" || model === SYNTHETIC_MODEL || typeof id !== "string") return;
	const counted = entryOf(state.usage, id, () => (
	{
		day: date,
		model,
		...emptyUsage(),
	}));
	for (const key of USAGE_KEYS)
	{
		const tokens = usage[USAGE_FIELDS[key]];
		if (typeof tokens === "number") counted[key] = Math.max(counted[key], tokens);
	}
}

function transcriptFold(isSubagent: boolean): JsonlFold<TranscriptState>
{
	return {
		create: () => (
		{
			firstTimestamp: undefined,
			lastTimestamp: undefined,
			days: new Map(),
			usage: new Map(),
		}),
		add: (state, line) =>
		{
			addLine(state, line, isSubagent);
		},
	};
}

const SESSION_FOLD = transcriptFold(false);
const SUBAGENT_FOLD = transcriptFold(true);

type TranscriptCache = IncrementalJsonlCache<TranscriptState>;

interface TranscriptFile
{
	path: string;
	isSubagent: boolean;
}

/** A directory's entries, or none when it doesn't exist. */
async function entriesOf(directory: string): Promise<Dirent[]>
{
	try
	{
		return await readdir(
			directory,
			{
				withFileTypes: true,
			},
		);
	}
	catch (error)
	{
		if (errnoCode(error) === "ENOENT") return [];
		throw error;
	}
}

function subdirectories(directory: string, entries: readonly Dirent[]): string[]
{
	return entries.filter((entry) => entry.isDirectory()).map((entry) => join(directory, entry.name));
}

/** Whether a file directly in a project's directory is a session's transcript, not a copy the CLI is replacing. */
export function isSessionTranscriptName(name: string): boolean
{
	return name.endsWith(".jsonl") && !name.includes(".superseded-") && !name.endsWith(".filling.jsonl");
}

/** `<project>/*.jsonl`, and `agent-*.jsonl` in each session's `subagents/` and `subagents/workflows/<run>/`. */
async function listTranscripts(projectsDir: string): Promise<TranscriptFile[]>
{
	const files: TranscriptFile[] = [];
	const addAgents = async (directory: string) =>
	{
		for (const entry of await entriesOf(directory))
			if (entry.isFile() && entry.name.startsWith("agent-") && entry.name.endsWith(".jsonl"))
				files.push(
					{
						path: join(directory, entry.name),
						isSubagent: true,
					},
				);
	};
	await mapLimit(subdirectories(projectsDir, await entriesOf(projectsDir)), READ_CONCURRENCY, async (project) =>
	{
		const entries = await entriesOf(project);
		for (const entry of entries)
			if (entry.isFile() && isSessionTranscriptName(entry.name))
				files.push(
					{
						path: join(project, entry.name),
						isSubagent: false,
					},
				);
		for (const session of subdirectories(project, entries))
		{
			const subagents = join(session, "subagents");
			const workflows = join(subagents, "workflows");
			await addAgents(subagents);
			for (const run of subdirectories(workflows, await entriesOf(workflows))) await addAgents(run);
		}
	});
	// A fixed order, so a message two transcripts share is always credited to the same one.
	return files.toSorted((a, b) => (a.path < b.path ? -1 : 1));
}

/** The transcript's folded state, or undefined when it was deleted since it was listed. */
async function readTranscript(
	{path, isSubagent}: TranscriptFile,
	cache: TranscriptCache,
	store: CodeStatsStore,
): Promise<TranscriptState | undefined>
{
	// A run that failed leaves its other reads going, so the next run can reach a transcript that is still being folded.
	return cache.exclusive(path, async () =>
	{
		if (cache.get(path) === undefined)
		{
			const stored = store.get(path);
			if (stored !== undefined) cache.set(path, stored);
		}
		try
		{
			const current = await currentJsonlState(cache, path);
			if (current !== undefined) return current;
			const state = await foldJsonl(path, isSubagent ? SUBAGENT_FOLD : SESSION_FOLD, cache);
			// Not cached while its last line is unfinished; the row from before that line is still right.
			const folded = cache.get(path);
			if (folded !== undefined) store.set(path, folded);
			return state;
		}
		catch (error)
		{
			if (errnoCode(error) === "ENOENT") return undefined;
			throw error;
		}
	});
}

function addUsage(total: ModelUsage, added: ModelUsage): void
{
	for (const key of USAGE_KEYS) total[key] += added[key];
}

function sumTokens(usage: ModelUsage): number
{
	return USAGE_KEYS.reduce((total, key) => total + usage[key], 0);
}

/**
 * Usage per day and model over every transcript. A forked or resumed session's transcript repeats earlier messages, so
 * a message counts once across all of them, at the largest value any copy reports.
 */
async function mergeUsage(states: readonly TranscriptState[]): Promise<Map<string, Map<string, ModelUsage>>>
{
	const byDay = new Map<string, Map<string, ModelUsage>>();
	const counted = new Map<string, ModelUsage>();
	let merged = 0;
	for (const state of states)
		for (const [id, usage] of state.usage)
		{
			const before = counted.get(id);
			const total = entryOf(
				entryOf(byDay, usage.day, () => new Map<string, ModelUsage>()),
				usage.model,
				emptyUsage,
			);
			if (before === undefined)
			{
				addUsage(total, usage);
				counted.set(id, usage);
			}
			else
			{
				const largest = emptyUsage();
				for (const key of USAGE_KEYS)
				{
					largest[key] = Math.max(before[key], usage[key]);
					total[key] += largest[key] - before[key];
				}
				counted.set(id, largest);
			}
			if (++merged % MERGE_BATCH === 0)
				await new Promise<void>((resolve) =>
				{
					setImmediate(resolve);
				});
		}
	return byDay;
}

function byKey<V>(map: ReadonlyMap<string, V>): [string, V][]
{
	return [...map].toSorted(([a], [b]) => (a < b ? -1 : 1));
}

/** The local date `days` before `date`. */
function daysBefore(date: Date, days: number): string
{
	return localDateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - days));
}

function streaksOf(dates: readonly string[], now: Date): CodeStats["streaks"]
{
	const active = new Set(dates);
	let currentStreak = 0;
	while (active.has(daysBefore(now, currentStreak))) currentStreak++;
	let longestStreak = 0;
	let streak = 0;
	let previous: number | undefined;
	for (const date of dates)
	{
		const day = Date.parse(date);
		streak = previous !== undefined && day - previous === DAY_MS ? streak + 1 : 1;
		longestStreak = Math.max(longestStreak, streak);
		previous = day;
	}
	return {
		currentStreak,
		longestStreak,
	};
}

async function computeCodeStats(
	projectsDir: string,
	now: Date,
	cache: TranscriptCache,
	store: CodeStatsStore,
): Promise<CodeStats>
{
	const files = await listTranscripts(projectsDir);
	for (const deleted of store.keepOnly(new Set(files.map((file) => file.path)))) cache.delete(deleted);
	const stateByPath = new Map<string, TranscriptState>();
	await mapLimit(files, READ_CONCURRENCY, async (file) =>
	{
		const state = await readTranscript(file, cache, store);
		if (state !== undefined) stateByPath.set(file.path, state);
	});

	const activity = new Map<string, CodeStats["dailyActivity"][number]>();
	const activityOn = (date: string) =>
		entryOf(activity, date, () => (
		{
			date,
			messageCount: 0,
			sessionCount: 0,
			toolCallCount: 0,
		}));
	const subagentToolCalls = new Map<string, number>();
	const longestByDay = new Map<string, number>();
	const sessionStarts: string[] = [];
	const hourCounts = Array.from(
		{
			length: 24,
		},
		() => 0,
	);
	const states: TranscriptState[] = [];
	for (const {path, isSubagent} of files)
	{
		const state = stateByPath.get(path);
		if (state?.firstTimestamp === undefined || state.lastTimestamp === undefined) continue;
		states.push(state);
		if (isSubagent)
		{
			for (const [date, day] of state.days)
				subagentToolCalls.set(date, (subagentToolCalls.get(date) ?? 0) + day.toolCallCount);
			continue;
		}
		const start = new Date(state.firstTimestamp);
		const startDate = localDateKey(start);
		sessionStarts.push(state.firstTimestamp);
		activityOn(startDate).sessionCount++;
		hourCounts[start.getHours()] = (hourCounts[start.getHours()] ?? 0) + 1;
		const duration = Math.max(0, Date.parse(state.lastTimestamp) - start.getTime());
		longestByDay.set(startDate, Math.max(longestByDay.get(startDate) ?? 0, duration));
		for (const [date, day] of state.days)
		{
			const total = activityOn(date);
			total.messageCount += day.messageCount;
			total.toolCallCount += day.toolCallCount;
		}
	}
	// As upstream, a day only subagents worked on is not an active day.
	for (const [date, toolCalls] of subagentToolCalls)
	{
		const total = activity.get(date);
		if (total !== undefined) total.toolCallCount += toolCalls;
	}

	const usageByDay = byKey(await mergeUsage(states)).map(([date, usageByModel]) => (
	{
		date,
		models: byKey(usageByModel).filter(([, usage]) => sumTokens(usage) > 0),
	}));
	const modelUsage = new Map<string, ModelUsage>();
	for (const {models} of usageByDay)
		for (const [model, usage] of models) addUsage(entryOf(modelUsage, model, emptyUsage), usage);

	const fromDate = daysBefore(now, DETAIL_DAYS - 1);
	const detailDays = new Map<string, DetailDay>();
	const detailOn = (date: string) =>
		entryOf(detailDays, date, (): DetailDay => (
		{
			date,
			usageByModel: {},
		}));
	for (const {date, models} of usageByDay)
		if (date >= fromDate && models.length > 0) detailOn(date).usageByModel = Object.fromEntries(models);
	for (const [date, longest] of longestByDay) if (date >= fromDate) detailOn(date).longestSessionMs = longest;

	const dailyActivity = byKey(activity).map(([, day]) => day);
	const starts = sessionStarts.toSorted();
	return {
		totalSessions: starts.length,
		totalMessages: dailyActivity.reduce((total, day) => total + day.messageCount, 0),
		activeDays: dailyActivity.length,
		firstSessionDate: starts[0] ?? null,
		lastSessionDate: starts.at(-1) ?? null,
		peakActivityHour: starts.length === 0 ? null : hourCounts.indexOf(Math.max(...hourCounts)),
		streaks: streaksOf(
			dailyActivity.map((day) => day.date),
			now,
		),
		dailyActivity,
		dailyModelTokens: usageByDay
			.filter(({models}) => models.length > 0)
			.map(({date, models}) => (
			{
				date,
				tokensByModel: Object.fromEntries(models.map(([model, usage]) => [model, sumTokens(usage)])),
			})),
		modelUsage: Object.fromEntries(byKey(modelUsage)),
		detail:
		{
			longestSessionMs: longestByDay.size === 0 ? null : Math.max(...longestByDay.values()),
			fromDate,
			days: byKey(detailDays).map(([, day]) => day),
		},
	};
}

/**
 * Reads upstream's `/stats` payload over every transcript in `projectsDir`, subagents included, keeping what each
 * transcript adds in memory and in the store at `storePath`, which the first read opens.
 */
export class CodeStatsReader
{
	/** Unbounded: every read needs every transcript, so evicting one would only make the next read reload it. */
	private readonly cache: TranscriptCache = new IncrementalJsonlCache(Number.POSITIVE_INFINITY);
	private store: CodeStatsStore | undefined;
	private running: Promise<CodeStats> | undefined;

	constructor(
		private readonly projectsDir: string,
		private readonly storePath: string,
	)
	{
	}

	/** Calls that arrive while one runs share its result. */
	async read(now: Date = new Date()): Promise<CodeStats>
	{
		this.store ??= new CodeStatsStore(this.storePath);
		this.running ??= computeCodeStats(this.projectsDir, now, this.cache, this.store).finally(() =>
		{
			this.running = undefined;
		});
		return this.running;
	}

	/** Resolves once the store holds everything that was read. */
	async close(): Promise<void>
	{
		await this.store?.close();
	}
}

/** The user's own stats, open for as long as the server runs. */
export const codeStatsReader = new CodeStatsReader(
	join(defaultClaudeDir(), "projects"),
	join(getCacheDir(), "code-stats.db"),
);
