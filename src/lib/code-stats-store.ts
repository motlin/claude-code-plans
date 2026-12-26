import Database from "better-sqlite3";
import {once} from "node:events";
import {mkdirSync, rmSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname} from "node:path";
import {Worker} from "node:worker_threads";
import {z} from "zod";
import type {ModelUsage} from "./api/code-stats";
import type {JsonlEntry} from "./incremental-jsonl";

// The code stats' folded transcripts, kept across server restarts in a database of their own: a new index.db schema
// would rebuild the whole index, and this file is only a cache, thrown away whenever it isn't exactly as expected.

/** Raise when the way a transcript is folded or its state is encoded changes, so no older result is reused. */
const STORE_VERSION = 1;

/**
 * How long a folded transcript waits to be written with others. A commit rewrites whole pages, so one per transcript
 * would write several times the store's size during the first read.
 */
const WRITE_DELAY_MS = 250;

const WRITES =
{
	upsert: "INSERT OR REPLACE INTO transcripts (path, ino, offset, signature, state) VALUES (?, ?, ?, ?, ?)",
	remove: "DELETE FROM transcripts WHERE path = ?",
};

interface Write
{
	statement: keyof typeof WRITES;
	parameters: (string | number)[];
}

// Plain source, as in db/wal-checkpointer.ts: the server build bundles no worker entry points.
const WRITER_SOURCE = `
const {parentPort, workerData} = require("node:worker_threads");
const Database = require(workerData.databaseModule);
const database = new Database(workerData.path, {fileMustExist: true});
const statements = {
	upsert: database.prepare(workerData.writes.upsert),
	remove: database.prepare(workerData.writes.remove),
};
let pending = [];
let timer;

const commit = database.transaction((writes) => {
	for (const {statement, parameters} of writes) statements[statement].run(...parameters);
});

function writePending() {
	clearTimeout(timer);
	timer = undefined;
	commit(pending);
	pending = [];
}

parentPort.on("message", (write) => {
	if (write === null) {
		writePending();
		database.close();
		parentPort.close();
		return;
	}
	pending.push(write);
	timer ??= setTimeout(writePending, workerData.delayMs);
});
`;

const TABLES = [
	"CREATE TABLE metadata (version TEXT NOT NULL)",
	`CREATE TABLE transcripts (
  path TEXT PRIMARY KEY,
  ino INTEGER NOT NULL,
  offset INTEGER NOT NULL,
  signature TEXT NOT NULL,
  state TEXT NOT NULL
)`,
];

export interface MessageUsage extends ModelUsage
{
	day: string;
	model: string;
}

/** What one transcript adds to the stats. */
export interface TranscriptState
{
	firstTimestamp: string | undefined;
	lastTimestamp: string | undefined;
	days: Map<
		string,
		{
			messageCount: number;
			toolCallCount: number;
		}
	>;
	/** By `message.id`, else `uuid`: each API response's usage on the day its first line was written. */
	usage: Map<string, MessageUsage>;
}

/** Tuples, since a long transcript has thousands of messages and field names would be most of its row. */
const StoredStateSchema = z.strictObject(
	{
		firstTimestamp: z.string().nullable(),
		lastTimestamp: z.string().nullable(),
		/** Date, messages, tool calls. */
		days: z.array(z.tuple([z.string(), z.number(), z.number()])),
		/** Message id, day, model, input, output, cache read and cache creation tokens. */
		usage: z.array(z.tuple([z.string(), z.string(), z.string(), z.number(), z.number(), z.number(), z.number()])),
	},
);

const RowSchema = z.strictObject(
	{
		ino: z.number(),
		offset: z.number(),
		/** In hex. */
		signature: z.string(),
		state: z.string(),
	},
);

function encodeState(state: TranscriptState): string
{
	const stored: z.infer<typeof StoredStateSchema> =
	{
		firstTimestamp: state.firstTimestamp ?? null,
		lastTimestamp: state.lastTimestamp ?? null,
		days: Array.from(state.days, ([date, day]) => [date, day.messageCount, day.toolCallCount]),
		usage: Array.from(state.usage, ([id, usage]) => [
			id,
			usage.day,
			usage.model,
			usage.inputTokens,
			usage.outputTokens,
			usage.cacheReadInputTokens,
			usage.cacheCreationInputTokens,
		]),
	};
	return JSON.stringify(stored);
}

/** The state `text` encodes, or undefined when it has another shape. */
function decodeState(text: string): TranscriptState | undefined
{
	const parsed = StoredStateSchema.safeParse(JSON.parse(text));
	if (!parsed.success) return undefined;
	const {firstTimestamp, lastTimestamp, days, usage} = parsed.data;
	return {
		firstTimestamp: firstTimestamp ?? undefined,
		lastTimestamp: lastTimestamp ?? undefined,
		days: new Map(
			days.map(([date, messageCount, toolCallCount]) => [
				date,
				{
					messageCount,
					toolCallCount,
				},
			]),
		),
		usage: new Map(
			usage.map(([id, day, model, inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens]) => [
				id,
				{
					day,
					model,
					inputTokens,
					outputTokens,
					cacheReadInputTokens,
					cacheCreationInputTokens,
				},
			]),
		),
	};
}

/** The stored days are local dates, so a store is only good in the time zone it was written in. */
function currentVersion(): string
{
	return `${STORE_VERSION} ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
}

function isCurrent(database: Database.Database): boolean
{
	try
	{
		const tables = database
			.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' ORDER BY name")
			.pluck()
			.all();
		return (
			tables.length === TABLES.length &&
			TABLES.every((sql, index) => sql === tables[index]) &&
			database.prepare("SELECT version FROM metadata").pluck().get() === currentVersion()
		);
	}
	catch (error)
	{
		if (
			error instanceof Database.SqliteError &&
			(error.code === "SQLITE_NOTADB" || error.code.startsWith("SQLITE_CORRUPT"))
		)
			return false;
		throw error;
	}
}

function openDatabase(path: string): Database.Database
{
	mkdirSync(
		dirname(path),
		{
			recursive: true,
		},
	);
	const existing = new Database(path);
	if (isCurrent(existing)) return existing;
	existing.close();
	for (const suffix of ["", "-wal", "-shm"])
		rmSync(
			`${path}${suffix}`,
			{
				force: true,
			},
		);
	const created = new Database(path);
	created.pragma("journal_mode = WAL");
	created.transaction(() =>
	{
		for (const sql of TABLES) created.exec(sql);
		created.prepare("INSERT INTO metadata (version) VALUES (?)").run(currentVersion());
	})();
	return created;
}

/**
 * One row per transcript, read one at a time and written a few times a second. So a first read that a restart cuts
 * short keeps nearly everything it had folded. A worker thread writes: a commit waits for the disk, which the first read
 * keeps so busy that a single one took over half a second.
 */
export class CodeStatsStore
{
	private readonly database: Database.Database;
	private readonly selectRow: Database.Statement;
	private readonly writer: Worker;

	constructor(path: string)
	{
		this.database = openDatabase(path);
		this.selectRow = this.database.prepare("SELECT ino, offset, signature, state FROM transcripts WHERE path = ?");
		this.writer = new Worker(
			WRITER_SOURCE,
			{
				eval: true,
				workerData:
				{
					databaseModule: createRequire(import.meta.url).resolve("better-sqlite3"),
					path,
					writes: WRITES,
					delayMs: WRITE_DELAY_MS,
				},
			},
		);
		this.writer.unref();
		// The stats stay right without the store; only the next restart has more to read.
		this.writer.on("error", (error) =>
		{
			console.error("Code stats writer failed:", error);
		});
	}

	get(path: string): JsonlEntry<TranscriptState> | undefined
	{
		const row = this.selectRow.get(path);
		if (row === undefined) return undefined;
		const {ino, offset, signature, state: text} = RowSchema.parse(row);
		const state = decodeState(text);
		return state === undefined
			? undefined
			:
				{
					ino,
					offset,
					signature: Buffer.from(signature, "hex"),
					state,
				};
	}

	set(path: string, {ino, offset, signature, state}: JsonlEntry<TranscriptState>): void
	{
		this.write(
			{
				statement: "upsert",
				parameters: [path, ino, offset, signature.toString("hex"), encodeState(state)],
			},
		);
	}

	/** Drops every transcript that isn't in `paths` and returns the dropped ones. */
	keepOnly(paths: ReadonlySet<string>): string[]
	{
		const dropped = z
			.array(z.string())
			.parse(this.database.prepare("SELECT path FROM transcripts").pluck().all())
			.filter((path) => !paths.has(path));
		for (const path of dropped)
			this.write(
				{
					statement: "remove",
					parameters: [path],
				},
			);
		return dropped;
	}

	private write(write: Write): void
	{
		this.writer.postMessage(write);
	}

	/** Resolves once everything is written. */
	async close(): Promise<void>
	{
		const exited = once(this.writer, "exit");
		this.writer.postMessage(null);
		await exited;
		this.database.close();
	}
}
