import {spawn, spawnSync, type ChildProcess} from "node:child_process";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {sql} from "drizzle-orm";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {replaceArtifactEvents} from "../../src/lib/db/artifact-index";
import {openAppDb, type AppDb} from "../../src/lib/db/connection";
import {scanFileContentRoots} from "../../src/lib/db/indexer";
import {createHerdrViewedStateDbDependencies} from "../../src/lib/herdr/subscribe";
import {createHerdrViewedStateTracker} from "../../src/lib/herdr/viewed-state";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

// A second process (standing in for the previous dev-server instance that is
// still mid-scan) takes the write lock, holds it for `holdMs`, then commits.
const HOLD_LOCK_SCRIPT = `
const Database = require("better-sqlite3");
const db = new Database(process.argv[1]);
db.exec("BEGIN IMMEDIATE");
db.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES ('lock_holder', 'other-process')").run();
process.stdout.write("locked\\n");
setTimeout(() => {
	db.exec("COMMIT");
	db.close();
}, Number(process.argv[2]));
`;

async function holdWriteLock(dbPath: string, holdMs: number): Promise<ChildProcess>
{
	const child = spawn(
		process.execPath,
		["-e", HOLD_LOCK_SCRIPT, dbPath, String(holdMs)],
		{
			cwd: REPO_ROOT,
			stdio: ["ignore", "pipe", "inherit"],
		},
	);
	return new Promise((resolve, reject) =>
	{
		child.once("error", reject);
		child.once("exit", (code) =>
		{
			reject(new Error(`lock holder exited early with ${code}`));
		});
		child.stdout.on("data", (chunk: Buffer) =>
		{
			if (chunk.toString().includes("locked")) resolve(child);
		});
	});
}

// Another process trying the cache-directory claim openAppDb takes, and holding it until its stdin closes. Plain
// node and better-sqlite3 rather than tsx importing openAppDb: under load, transpiling the DB layer in a child took
// longer than the test timeout.
const CLAIM_OWNER_LOCK_SCRIPT = `
const Database = require("better-sqlite3");
const lock = new Database(process.argv[1], {timeout: 0});
try {
	lock.exec("BEGIN EXCLUSIVE");
	process.stdout.write("claimed\\n");
} catch (err) {
	process.stdout.write(err.code + "\\n");
}
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
`;

function claimOwnerLockArgs(cacheDir: string): string[]
{
	return ["-e", CLAIM_OWNER_LOCK_SCRIPT, join(cacheDir, "owner.lock")];
}

/** Tries the claim in another process that lets it go at once. */
function claimOwnerLockInAnotherProcess(cacheDir: string): string
{
	return spawnSync(
		process.execPath,
		claimOwnerLockArgs(cacheDir),
		{
			cwd: REPO_ROOT,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "inherit"],
		},
	).stdout.trim();
}

/** Takes the claim in another process, which holds it until its stdin is closed. */
async function holdOwnerLockInAnotherProcess(cacheDir: string): Promise<ChildProcess>
{
	const child = spawn(
		process.execPath,
		claimOwnerLockArgs(cacheDir),
		{
			cwd: REPO_ROOT,
			stdio: ["pipe", "pipe", "inherit"],
		},
	);
	return new Promise((resolve, reject) =>
	{
		child.once("error", reject);
		child.stdout.on("data", (chunk: Buffer) =>
		{
			const line = chunk.toString().trim();
			if (line === "claimed") resolve(child);
			else reject(new Error(`claim failed with ${line}`));
		});
	});
}

function openAppDbOutcome(cacheDir: string): string
{
	try
	{
		openAppDb(
			{
				cacheDir,
			},
		).close();
		return "opened";
	}
	catch (err)
	{
		return err instanceof Error ? err.message : String(err);
	}
}

/** The SQLite error codes along an error's cause chain; drizzle wraps the SqliteError as the cause. */
function errorCodes(err: unknown): string[]
{
	const codes: string[] = [];
	for (let current = err; current instanceof Error; current = current.cause)
	{
		const code: unknown = Reflect.get(current, "code");
		if (typeof code === "string") codes.push(code);
	}
	return codes;
}

async function exited(child: ChildProcess): Promise<void>
{
	if (child.exitCode !== null) return Promise.resolve();
	return new Promise((resolve) =>
	{
		child.once("exit", () =>
		{
			resolve();
		});
	});
}

describe("index DB writes while another connection holds the write lock", () =>
{
	const cleanups: (() => void)[] = [];

	afterEach(() =>
	{
		for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
	});

	function openTempDb():
	{
		db: AppDb;
		dbPath: string;
	}
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "busy-lock-test-"));
		const db = openAppDb(
			{
				cacheDir,
			},
		);
		cleanups.push(() =>
		{
			rmSync(
				cacheDir,
				{
					recursive: true,
					force: true,
				},
			);
		});
		cleanups.push(() =>
		{
			db.close();
		});
		return {
			db,
			dbPath: join(cacheDir, "index.db"),
		};
	}

	it("sets an explicit busy timeout on both databases", () =>
	{
		const {db} = openTempDb();
		expect(
			{
				index: db.index.get(sql`PRAGMA busy_timeout`),
				summaries: db.summaries.get(sql`PRAGMA busy_timeout`),
			},
		).toStrictEqual(
			{
				index:
				{
					timeout: 250,
				},
				summaries:
				{
					timeout: 250,
				},
			},
		);
	});

	it("refuses openAppDb on a cache directory another process holds until that process lets go, and holds it against other processes until closed, so two servers never contend for the write lock", async () =>
	{
		const {db, dbPath} = openTempDb();
		const cacheDir = join(dbPath, "..");

		const otherWhileOpen = claimOwnerLockInAnotherProcess(cacheDir);
		db.close();
		const otherAfterClose = claimOwnerLockInAnotherProcess(cacheDir);
		const holder = await holdOwnerLockInAnotherProcess(cacheDir);
		const whileOtherHolds = openAppDbOutcome(cacheDir);
		holder.stdin?.end();
		await exited(holder);
		const afterOtherExits = openAppDbOutcome(cacheDir);

		expect(
			{
				otherWhileOpen,
				otherAfterClose,
				whileOtherHolds,
				afterOtherExits,
			},
		).toStrictEqual(
			{
				otherWhileOpen: "SQLITE_BUSY",
				otherAfterClose: "claimed",
				whileOtherHolds: `openAppDb: another process holds the databases in ${cacheDir}; stop it, or give this server its own XDG_CACHE_HOME`,
				afterOtherExits: "opened",
			},
		);
	});

	it("replaceArtifactEvents waits for the lock instead of throwing SQLITE_BUSY", async () =>
	{
		const {db, dbPath} = openTempDb();
		const child = await holdWriteLock(dbPath, 100);

		replaceArtifactEvents(
			db.index,
			{
				filePath: "/transcripts/a.jsonl",
				sessionId: "session-a",
				projectId: "project-a",
				isSubagent: false,
			},
			[],
		);

		await exited(child);
		expect(db.index.all(sql`SELECT value FROM metadata WHERE key = 'lock_holder'`)).toStrictEqual([
			{
				value: "other-process",
			},
		]);
	});

	it("the file-content scan's stale-row cleanup waits for the lock instead of throwing SQLITE_BUSY", async () =>
	{
		const {db, dbPath} = openTempDb();
		db.index.run(sql`INSERT INTO file_content(path, content) VALUES ('/gone/file.ts', 'stale')`);
		const child = await holdWriteLock(dbPath, 100);

		await scanFileContentRoots(db.index, [], new Set());

		await exited(child);
		expect(db.index.all(sql`SELECT path FROM file_content`)).toStrictEqual([]);
	});

	it("herdr pane sync makes each viewed-state write once, failing with SQLITE_BUSY when another process holds the lock past the busy timeout", async () =>
	{
		const {db, dbPath} = openTempDb();
		db.index.run(
			sql`INSERT INTO herdr_terminal_view_states(terminal_id, session_id, viewed, updated_at) VALUES ('terminal-closed', 'session-a', 0, 1)`,
		);
		const tracker = createHerdrViewedStateTracker(
			createHerdrViewedStateDbDependencies(
				() => db.index,
				() => false,
			),
		);
		// Longer than the 250 ms busy timeout, so the single attempt fails.
		const child = await holdWriteLock(dbPath, 600);

		const failure: unknown = await tracker
			.syncPanes([
				{
					host: "herdr",
					paneId: "workspace-1:pane-1",
					terminalId: "terminal-open",
					workspaceId: "workspace-1",
					tabId: "workspace-1:tab-1",
					focused: false,
					cwd: "/test/project",
					foregroundCwd: "/test/project",
					agentStatus: "working",
					agent: "claude",
					terminalTitle: "test terminal",
					agentSessionId: "session-a",
					revision: 1,
					sessionId: "session-a",
					via: "both",
				},
			])
			.then(
				() => undefined,
				(err: unknown) => err,
			);

		await exited(child);
		expect(
			{
				codes: errorCodes(failure),
				rows: db.index.all(
					sql`SELECT terminal_id, session_id, viewed FROM herdr_terminal_view_states ORDER BY terminal_id`,
				),
			},
		).toStrictEqual(
			{
				codes: ["SQLITE_BUSY"],
				rows: [
					{
						terminal_id: "terminal-closed",
						session_id: "session-a",
						viewed: 0,
					},
				],
			},
		);
	});
});
