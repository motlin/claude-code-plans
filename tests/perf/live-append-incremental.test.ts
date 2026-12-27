import {appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {sql} from "drizzle-orm";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {openTestDb, type AppDb} from "../../src/lib/db/connection";
import {createJsonlIndexCache, createSubagentIndexCache, indexFile, indexJsonlFile} from "../../src/lib/db/indexer";
import {searchMessageContentDb} from "../../src/lib/db/queries";
import * as sessionMessageIndex from "../../src/lib/db/session-message-index";
import {startStallMonitor, type EventLoopStall} from "../../src/lib/perf/event-loop-stalls";
import {currentPerfCounters, withPerfScope} from "../../src/lib/perf/server-scope";
import {createPendingApprovalScanCache, scanPendingApproval} from "../../src/lib/pending-approvals";
import {PERF_SHAPES, generateTranscript} from "./fixtures/generate-transcript";

/**
 * A live append to a long transcript must cost time proportional to the appended lines: the watcher re-indexes and
 * rescans for a pending approval by resuming from the last offset it parsed, instead of reading the whole file again.
 * The large-long shape needs PERF_LARGE=1; the default run uses the typical shape.
 */

const SHAPE = process.env["PERF_LARGE"] === "1" ? PERF_SHAPES["large-long"] : PERF_SHAPES.typical;
const PROJECT = "-repo";
const SESSION_ID = "5e7a1c2d-3b4f-4a5b-8c6d-7e8f9a0b1c2d";
/** The resumed read re-reads this many bytes before the offset to confirm the file was not rewritten. */
const SIGNATURE_BYTES = 64;
/** The dev server logs any event-loop stall longer than this (src/server.ts). */
const STALL_BUDGET_MS = 500;

let root: string;
let projectsDir: string;
let file: string;
const dbs: AppDb[] = [];

function openDb(): AppDb
{
	const db = openTestDb();
	dbs.push(db);
	return db;
}

beforeEach(async () =>
{
	root = mkdtempSync(join(tmpdir(), "live-append-incremental-"));
	projectsDir = join(root, "projects");
	mkdirSync(
		join(projectsDir, PROJECT),
		{
			recursive: true,
		},
	);
	file = join(projectsDir, PROJECT, `${SESSION_ID}.jsonl`);
	copyFileSync(await generateTranscript(SHAPE), file);
}, 600_000);

afterEach(() =>
{
	vi.restoreAllMocks();
	for (const db of dbs.splice(0)) db.close();
	rmSync(
		root,
		{
			recursive: true,
			force: true,
		},
	);
});

function appendedText(batch: number): string
{
	const records = [
		{
			type: "custom-title",
			sessionId: SESSION_ID,
			customTitle: `Renamed live ${batch}`,
		},
		{
			type: "user",
			sessionId: SESSION_ID,
			uuid: `live-${batch}-u`,
			parentUuid: null,
			cwd: "/repo",
			timestamp: "2000-01-01T00:00:00.000Z",
			message:
			{
				role: "user",
				content: `Live append ${batch}: keep going.`,
			},
		},
		{
			type: "assistant",
			sessionId: SESSION_ID,
			uuid: `live-${batch}-a`,
			parentUuid: `live-${batch}-u`,
			timestamp: "2000-01-01T00:00:01.000Z",
			message:
			{
				id: `msg-live-${batch}`,
				role: "assistant",
				model: "claude-opus-4-1",
				content: [
					{
						type: "text",
						text: `Working on step ${batch}.`,
					},
					{
						type: "tool_use",
						id: `toolu_mcp_${batch}`,
						name: `mcp__live__tool_${batch}`,
						input: {},
					},
					{
						type: "tool_use",
						id: `toolu_ask_${batch}`,
						name: "AskUserQuestion",
						input:
						{
							questions: [
								{
									question: `Proceed with ${batch}?`,
									options: [
										{
											label: "Yes",
										},
										{
											label: "No",
										},
									],
								},
							],
						},
					},
				],
				usage:
				{
					input_tokens: 10,
					output_tokens: 5,
				},
			},
		},
	];
	return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}

/** An Agent call and the result naming the subagent it started. */
function agentCallText(name: string): string
{
	const records = [
		{
			type: "assistant",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: `toolu_agent_${name}`,
						name: "Agent",
						input:
						{
							description: `Run ${name}`,
						},
					},
				],
			},
		},
		{
			type: "user",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: `toolu_agent_${name}`,
						content: `agentId: ${name}`,
					},
				],
			},
		},
	];
	return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}

function append(batch: number): number
{
	const text = appendedText(batch);
	appendFileSync(file, text);
	return Buffer.byteLength(text);
}

async function jsonlCounters(fn: () => Promise<unknown>): Promise<
{
	bytesRead: number;
	fullScans: number;
}>
{
	return withPerfScope("live-append-incremental", async () =>
	{
		await fn();
		return {
			...currentPerfCounters()!.jsonl,
		};
	});
}

function indexSnapshot(db: AppDb): Record<string, unknown>
{
	const rows = (query: ReturnType<typeof sql>) => db.index.all(query);
	return {
		sessions: rows(sql`SELECT * FROM sessions ORDER BY id`),
		messages: rows(sql`SELECT * FROM session_messages ORDER BY session_id, message_index`),
		content: rows(
			sql`SELECT session_id, message_index, content FROM message_content ORDER BY session_id, message_index`,
		),
		mcpTools: rows(sql`SELECT * FROM session_mcp_tools ORDER BY session_id, tool_name`),
		usage: rows(sql`SELECT * FROM usage_daily ORDER BY day, model`),
		ftsHits: rows(sql`SELECT session_id FROM message_content_fts WHERE message_content_fts MATCH 'Live'`),
	};
}

describe(`live append to a ${SHAPE.name} transcript`, () =>
{
	it("re-indexes only the appended bytes and leaves the same rows as a full re-index", async () =>
	{
		const live = openDb();
		const cache = createJsonlIndexCache();
		await indexJsonlFile(
			live.index,
			file,
			PROJECT,
			{
				cache,
			},
		);

		const counters = [];
		for (const batch of [1, 2])
		{
			const appended = append(batch);
			counters.push(
				{
					appended: await jsonlCounters(async () =>
						indexJsonlFile(
							live.index,
							file,
							PROJECT,
							{
								cache,
							},
						),
					),
					expected:
					{
						bytesRead: appended + SIGNATURE_BYTES,
						fullScans: 0,
					},
				},
			);
		}

		const fresh = openDb();
		await indexJsonlFile(fresh.index, file, PROJECT);
		expect(
			{
				counters: counters.map(({appended}) => appended),
				snapshot: indexSnapshot(live),
			},
		).toStrictEqual(
			{
				counters: counters.map(({expected}) => expected),
				snapshot: indexSnapshot(fresh),
			},
		);
	}, 600_000);

	it("writes only the appended messages to the transcript search index", async () =>
	{
		const live = openDb();
		const cache = createJsonlIndexCache();
		await indexJsonlFile(
			live.index,
			file,
			PROJECT,
			{
				cache,
			},
		);
		live.index.run(sql`CREATE TEMP TABLE message_content_writes(op TEXT NOT NULL, content TEXT NOT NULL)`);
		live.index.run(sql`CREATE TEMP TRIGGER record_message_content_insert AFTER INSERT ON main.message_content BEGIN
			INSERT INTO message_content_writes(op, content) VALUES ('insert', NEW.content);
		END`);
		live.index.run(sql`CREATE TEMP TRIGGER record_message_content_delete AFTER DELETE ON main.message_content BEGIN
			INSERT INTO message_content_writes(op, content) VALUES ('delete', OLD.content);
		END`);

		append(1);
		await indexJsonlFile(
			live.index,
			file,
			PROJECT,
			{
				cache,
			},
		);

		const fresh = openDb();
		await indexJsonlFile(fresh.index, file, PROJECT);
		const queries = ["Live append keep going", "step", "the"];
		expect(
			{
				writes: live.index.all(sql`SELECT op, content FROM message_content_writes ORDER BY rowid`),
				results: queries.map((query) => searchMessageContentDb(live.index, query)),
			},
		).toStrictEqual(
			{
				writes: [
					{
						op: "insert",
						content: "Live append 1: keep going.",
					},
					{
						op: "insert",
						content: "Working on step 1.",
					},
				],
				results: queries.map((query) => searchMessageContentDb(fresh.index, query)),
			},
		);
	}, 600_000);

	it("indexFile links only an append's subagents, from the cached parse without reading the transcript again", async () =>
	{
		const live = openDb();
		const cache = createJsonlIndexCache();
		const subagentsDir = join(projectsDir, PROJECT, SESSION_ID, "subagents");
		mkdirSync(
			subagentsDir,
			{
				recursive: true,
			},
		);
		const indexLive = async (path: string) =>
			indexFile(
				live.index,
				path,
				projectsDir,
				undefined,
				{
					jsonlCache: cache,
				},
			);
		/** Appends an Agent call and its result, and returns how many bytes that took. */
		const startAgent = async (name: string): Promise<number> =>
		{
			const agentFile = join(subagentsDir, `agent-${name}.jsonl`);
			writeFileSync(agentFile, appendedText(1));
			await indexLive(agentFile);
			const text = agentCallText(name);
			appendFileSync(file, text);
			return Buffer.byteLength(text);
		};
		await startAgent("first");
		await startAgent("second");
		await indexLive(file);
		live.index.run(sql`CREATE TEMP TABLE subagent_writes(id TEXT NOT NULL)`);
		live.index.run(sql`CREATE TEMP TRIGGER record_subagent_update AFTER UPDATE ON main.subagents BEGIN
			INSERT INTO subagent_writes(id) VALUES (NEW.id);
		END`);

		const appended = await startAgent("third");
		const counters = await jsonlCounters(async () => indexLive(file));
		expect(
			{
				counters,
				writes: live.index.all(sql`SELECT id FROM subagent_writes ORDER BY rowid`),
				descriptions: live.index.all(sql`SELECT id, description FROM subagents ORDER BY id`),
			},
		).toStrictEqual(
			{
				counters:
				{
					bytesRead: appended + SIGNATURE_BYTES,
					fullScans: 0,
				},
				writes: [
					{
						id: "agent-third",
					},
				],
				descriptions: ["first", "second", "third"].map((name) => (
				{
					id: `agent-${name}`,
					description: `Run ${name}`,
				})),
			},
		);
	}, 600_000);

	it("indexFile re-indexes and links an appended subagent transcript from the cached parse", async () =>
	{
		const agentFile = join(projectsDir, PROJECT, SESSION_ID, "subagents", "agent-live.jsonl");
		mkdirSync(
			join(projectsDir, PROJECT, SESSION_ID, "subagents"),
			{
				recursive: true,
			},
		);
		copyFileSync(file, agentFile);
		const live = openDb();
		const subagentCache = createSubagentIndexCache();
		await indexFile(
			live.index,
			agentFile,
			projectsDir,
			undefined,
			{
				subagentCache,
			},
		);
		const text = appendedText(1);
		appendFileSync(agentFile, text);
		const counters = await jsonlCounters(async () =>
			indexFile(
				live.index,
				agentFile,
				projectsDir,
				undefined,
				{
					subagentCache,
				},
			),
		);

		const fresh = openDb();
		await indexFile(fresh.index, agentFile, projectsDir);
		const subagentRows = (db: AppDb) => db.index.all(sql`SELECT * FROM subagents ORDER BY id`);
		expect(
			{
				counters,
				subagents: subagentRows(live),
			},
		).toStrictEqual(
			{
				counters:
				{
					bytesRead: Buffer.byteLength(text) + SIGNATURE_BYTES,
					fullScans: 0,
				},
				subagents: subagentRows(fresh),
			},
		);
	}, 600_000);

	it("rescans for a pending approval from the last offset with the same result as a full scan", async () =>
	{
		const cache = createPendingApprovalScanCache();
		await scanPendingApproval(file, cache);
		const appended = append(1);
		let resumed: Awaited<ReturnType<typeof scanPendingApproval>> = null;
		const counters = await jsonlCounters(async () =>
		{
			resumed = await scanPendingApproval(file, cache);
		});
		expect(
			{
				counters,
				resumed,
			},
		).toStrictEqual(
			{
				counters:
				{
					bytesRead: appended + SIGNATURE_BYTES,
					fullScans: 0,
				},
				resumed: await scanPendingApproval(file),
			},
		);
	}, 600_000);

	it("applies an append once when re-indexes of the file overlap, and keeps one that overtakes a full re-index", async () =>
	{
		const live = openDb();
		const cache = createJsonlIndexCache();
		await indexJsonlFile(
			live.index,
			file,
			PROJECT,
			{
				cache,
			},
		);
		append(1);
		await Promise.all([
			indexJsonlFile(
				live.index,
				file,
				PROJECT,
				{
					cache,
				},
			),
			indexJsonlFile(
				live.index,
				file,
				PROJECT,
				{
					cache,
				},
			),
		]);
		append(2);
		let overtaking: Promise<unknown> | undefined;
		const {writeSessionMessages} = sessionMessageIndex;
		vi.spyOn(sessionMessageIndex, "writeSessionMessages").mockImplementationOnce(async (...args) =>
		{
			append(3);
			overtaking = indexJsonlFile(
				live.index,
				file,
				PROJECT,
				{
					cache,
				},
			);
			return writeSessionMessages(...args);
		});
		await indexJsonlFile(live.index, file, PROJECT);
		await overtaking;

		const fresh = openDb();
		await indexJsonlFile(fresh.index, file, PROJECT);
		expect(indexSnapshot(live)).toStrictEqual(indexSnapshot(fresh));
	}, 600_000);

	it("falls back to a full re-index when the transcript is rewritten in place", async () =>
	{
		const live = openDb();
		const cache = createJsonlIndexCache();
		await indexJsonlFile(
			live.index,
			file,
			PROJECT,
			{
				cache,
			},
		);
		// Same inode and a larger size, but different bytes before the cached offset.
		copyFileSync(await generateTranscript(SHAPE, 2), file);
		append(1);
		await indexJsonlFile(
			live.index,
			file,
			PROJECT,
			{
				cache,
			},
		);

		const fresh = openDb();
		await indexJsonlFile(fresh.index, file, PROJECT);
		expect(indexSnapshot(live)).toStrictEqual(indexSnapshot(fresh));
	}, 600_000);

	it("never blocks the event loop past the stall budget while re-indexing an append", async () =>
	{
		const live = openDb();
		const cache = createJsonlIndexCache();
		await indexJsonlFile(
			live.index,
			file,
			PROJECT,
			{
				cache,
			},
		);
		append(1);

		const stalls: EventLoopStall[] = [];
		const stopMonitor = startStallMonitor(
			{
				thresholdMs: STALL_BUDGET_MS,
				readWakeTime: () => null,
				onStall: (stall) => stalls.push(stall),
			},
		);
		try
		{
			await indexJsonlFile(
				live.index,
				file,
				PROJECT,
				{
					cache,
				},
			);
			await scanPendingApproval(file, createPendingApprovalScanCache());
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 150);
			});
		}
		finally
		{
			stopMonitor();
		}
		expect(stalls.map((stall) => Math.round(stall.durationMs))).toStrictEqual([]);
	}, 600_000);
});
