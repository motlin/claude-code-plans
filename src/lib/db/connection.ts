import {drizzle, type BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import {createHash} from "node:crypto";
import {mkdirSync, renameSync, rmSync} from "node:fs";
import {join, resolve} from "node:path";
import {homedir} from "node:os";
import * as schema from "./schema";
import {instrumentDatabase} from "../perf/server-scope";
import {nonEmpty} from "../non-empty";
import {startWalCheckpointer} from "./wal-checkpointer";
import {z} from "zod";

type SchemaDb = BetterSQLite3Database<typeof schema> &
{
	$client: Database.Database;
};

export interface AppDb
{
	index: SchemaDb;
	summaries: SchemaDb;
	close(): void;
}

const CREATE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS indexed_files (
  path TEXT PRIMARY KEY,
  mtime_ms INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  indexed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  project_path TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  first_prompt TEXT,
  last_user_message TEXT,
  recap TEXT,
  summary TEXT,
  custom_title TEXT,
  ai_title TEXT,
  pr_number INTEGER,
  pr_url TEXT,
  pr_repository TEXT,
  forked_from_session_id TEXT,
  forked_from_message_uuid TEXT,
  message_count INTEGER NOT NULL DEFAULT 0,
  git_branch TEXT,
  cwd TEXT,
  is_sidechain INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  turn_ended_at INTEGER,
  errored_at INTEGER,
  stopped_task_ids TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS sessions_project_id_idx ON sessions(project_id);
CREATE INDEX IF NOT EXISTS sessions_mtime_desc_idx ON sessions(mtime_ms);
CREATE INDEX IF NOT EXISTS sessions_git_branch_idx ON sessions(git_branch);

CREATE TABLE IF NOT EXISTS session_messages (
  session_id TEXT NOT NULL,
  message_index INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT,
  PRIMARY KEY (session_id, message_index)
);
CREATE INDEX IF NOT EXISTS session_messages_latest_idx
  ON session_messages(session_id, role, message_index);

CREATE TABLE IF NOT EXISTS session_mcp_tools (
  session_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  PRIMARY KEY (session_id, tool_name)
);
CREATE INDEX IF NOT EXISTS session_mcp_tools_tool_name_idx ON session_mcp_tools(tool_name);

CREATE TABLE IF NOT EXISTS artifact_events (
  tool_use_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  ts INTEGER NOT NULL,
  action TEXT NOT NULL,
  url TEXT NOT NULL,
  is_subagent INTEGER NOT NULL DEFAULT 0,
  title TEXT,
  favicon TEXT,
  description TEXT,
  source_path TEXT,
  version TEXT,
  audience TEXT,
  icon TEXT,
  artifact_uuid TEXT,
  type_url TEXT
);
CREATE INDEX IF NOT EXISTS artifact_events_session_idx ON artifact_events(session_id);
CREATE INDEX IF NOT EXISTS artifact_events_file_path_idx ON artifact_events(file_path);
CREATE INDEX IF NOT EXISTS artifact_events_url_idx ON artifact_events(url);

CREATE TABLE IF NOT EXISTS artifacts (
  url TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  url_kind TEXT NOT NULL,
  title TEXT,
  favicon TEXT,
  description TEXT,
  source_path TEXT,
  version TEXT,
  audience TEXT,
  icon TEXT,
  artifact_uuid TEXT,
  type_url TEXT,
  first_seen_at INTEGER NOT NULL,
  last_published_at INTEGER,
  last_opened_at INTEGER,
  publish_count INTEGER NOT NULL DEFAULT 0,
  last_session_id TEXT NOT NULL,
  project_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS artifacts_last_published_idx ON artifacts(last_published_at);

CREATE TABLE IF NOT EXISTS routines (
  tool_use_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  record_uuid TEXT,
  kind TEXT NOT NULL,
  routine_id TEXT,
  name TEXT,
  schedule TEXT,
  human_schedule TEXT,
  delay_seconds INTEGER,
  run_once_at INTEGER,
  recurring INTEGER NOT NULL,
  durable INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS routines_session_idx ON routines(session_id);
CREATE INDEX IF NOT EXISTS routines_file_path_idx ON routines(file_path);

CREATE TABLE IF NOT EXISTS usage_daily (
  file_path TEXT NOT NULL,
  session_id TEXT NOT NULL,
  day TEXT NOT NULL,
  model TEXT,
  messages INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL,
  cache_creation_tokens INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_daily_file_path_idx ON usage_daily(file_path);
CREATE INDEX IF NOT EXISTS usage_daily_session_idx ON usage_daily(session_id);

CREATE TABLE IF NOT EXISTS plan_sessions (
  plan_filename TEXT NOT NULL,
  session_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  PRIMARY KEY(plan_filename, session_id)
);
CREATE INDEX IF NOT EXISTS plan_sessions_plan_idx ON plan_sessions(plan_filename);
CREATE INDEX IF NOT EXISTS plan_sessions_session_idx ON plan_sessions(session_id);

CREATE TABLE IF NOT EXISTS subagents (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  parent_agent_id TEXT,
  agent_type TEXT,
  attribution_agent TEXT,
  slug TEXT,
  description TEXT,
  model TEXT,
  started_at TEXT,
  finished_at TEXT,
  background_commands TEXT NOT NULL DEFAULT '[]',
  background_tasks TEXT NOT NULL DEFAULT '[]',
  task_kind TEXT,
  name TEXT,
  pending_command TEXT,
  idle INTEGER NOT NULL DEFAULT 0,
  tool_call_count INTEGER NOT NULL DEFAULT 0,
  latest_tool_name TEXT,
  workflow_run_id TEXT,
  workflow_phase TEXT,
  workflow_phase_index INTEGER,
  workflow_isolation TEXT,
  file_path TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS subagents_session_idx ON subagents(session_id);

CREATE TABLE IF NOT EXISTS tasks (
  file_path TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  project_dir TEXT NOT NULL,
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL,
  active_form TEXT,
  owner TEXT,
  blocks_json TEXT NOT NULL DEFAULT '[]',
  blocked_by_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  mtime_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_project_dir_idx ON tasks(project_dir);
CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks(status);
CREATE INDEX IF NOT EXISTS tasks_owner_idx ON tasks(owner);

CREATE TABLE IF NOT EXISTS memories (
  file_path TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  title TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS memories_project_id_idx ON memories(project_id);

CREATE TABLE IF NOT EXISTS plans (
  filename TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS plans_mtime_desc_idx ON plans(mtime_ms);

CREATE TABLE IF NOT EXISTS hook_schema_drift (
  hook_event_name TEXT NOT NULL,
  issue_signature TEXT NOT NULL,
  raw_body TEXT NOT NULL,
  issues_json TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (hook_event_name, issue_signature)
);
CREATE INDEX IF NOT EXISTS hook_schema_drift_last_seen_idx ON hook_schema_drift(last_seen_at);

CREATE TABLE IF NOT EXISTS session_view_states (
  session_id TEXT PRIMARY KEY,
  last_viewed_message_index INTEGER NOT NULL DEFAULT -1,
  review_target_message_index INTEGER NOT NULL DEFAULT -1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS herdr_terminal_view_states (
  terminal_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  viewed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS herdr_terminal_view_states_session_idx
  ON herdr_terminal_view_states(session_id);

CREATE TABLE IF NOT EXISTS session_resource_scans (
  file_path TEXT PRIMARY KEY,
  home_root TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms REAL NOT NULL,
  scan_version INTEGER NOT NULL,
  resources TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
  review_id TEXT PRIMARY KEY,
  bundle TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS archived_sessions (
  session_id TEXT PRIMARY KEY,
  archived_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS unarchived_sessions (
  session_id TEXT PRIMARY KEY,
  unarchived_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS detached_sessions (
  session_id TEXT PRIMARY KEY,
  detached_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS home_dismissals (
  session_id TEXT PRIMARY KEY,
  dismissed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS permission_mode_acks (
  key TEXT PRIMARY KEY,
  acked_at INTEGER NOT NULL
);
`;

// FTS5 tables can only seek by rowid or MATCH, so a `DELETE ... WHERE path = ?`
// on an FTS table scans every row of the (multi-GB) index. Each FTS table is
// therefore external-content over a regular table with an indexed key column;
// deletes go through the content table and its triggers remove FTS rows by rowid.
const CREATE_FTS_SQL = `
CREATE TABLE IF NOT EXISTS sessions_search (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  first_prompt TEXT NOT NULL,
  summary TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS sessions_fts USING fts5(
  session_id UNINDEXED,
  title,
  first_prompt,
  summary,
  content='sessions_search',
  content_rowid='id'
);

CREATE TRIGGER IF NOT EXISTS sessions_search_fts_insert AFTER INSERT ON sessions_search BEGIN
  INSERT INTO sessions_fts(rowid, session_id, title, first_prompt, summary)
  VALUES (NEW.id, NEW.session_id, NEW.title, NEW.first_prompt, NEW.summary);
END;

CREATE TRIGGER IF NOT EXISTS sessions_search_fts_delete AFTER DELETE ON sessions_search BEGIN
  INSERT INTO sessions_fts(sessions_fts, rowid, session_id, title, first_prompt, summary)
  VALUES ('delete', OLD.id, OLD.session_id, OLD.title, OLD.first_prompt, OLD.summary);
END;

CREATE TRIGGER IF NOT EXISTS sessions_fts_insert AFTER INSERT ON sessions BEGIN
  DELETE FROM sessions_search WHERE session_id = NEW.id;
  INSERT INTO sessions_search(session_id, title, first_prompt, summary)
  VALUES (NEW.id, NEW.title, COALESCE(NEW.first_prompt, ''), COALESCE(NEW.summary, ''));
END;

CREATE TRIGGER IF NOT EXISTS sessions_fts_update AFTER UPDATE ON sessions BEGIN
  DELETE FROM sessions_search WHERE session_id = OLD.id;
  DELETE FROM sessions_search WHERE session_id = NEW.id;
  INSERT INTO sessions_search(session_id, title, first_prompt, summary)
  VALUES (NEW.id, NEW.title, COALESCE(NEW.first_prompt, ''), COALESCE(NEW.summary, ''));
END;

CREATE TRIGGER IF NOT EXISTS sessions_fts_delete AFTER DELETE ON sessions BEGIN
  DELETE FROM sessions_search WHERE session_id = OLD.id;
END;

-- One row per transcript message with text, so a live append only tokenizes the new messages.
CREATE TABLE IF NOT EXISTS message_content (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL,
  message_index INTEGER NOT NULL,
  content TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS message_content_session_idx ON message_content(session_id, message_index);

CREATE VIRTUAL TABLE IF NOT EXISTS message_content_fts USING fts5(
  session_id UNINDEXED,
  content,
  content='message_content',
  content_rowid='id',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS message_content_fts_insert AFTER INSERT ON message_content BEGIN
  INSERT INTO message_content_fts(rowid, session_id, content)
  VALUES (NEW.id, NEW.session_id, NEW.content);
END;

CREATE TRIGGER IF NOT EXISTS message_content_fts_delete AFTER DELETE ON message_content BEGIN
  INSERT INTO message_content_fts(message_content_fts, rowid, session_id, content)
  VALUES ('delete', OLD.id, OLD.session_id, OLD.content);
END;

CREATE TABLE IF NOT EXISTS file_content (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  content TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS file_content_fts USING fts5(
  path UNINDEXED,
  content,
  content='file_content',
  content_rowid='id',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS file_content_fts_insert AFTER INSERT ON file_content BEGIN
  INSERT INTO file_content_fts(rowid, path, content) VALUES (NEW.id, NEW.path, NEW.content);
END;

CREATE TRIGGER IF NOT EXISTS file_content_fts_delete AFTER DELETE ON file_content BEGIN
  INSERT INTO file_content_fts(file_content_fts, rowid, path, content)
  VALUES ('delete', OLD.id, OLD.path, OLD.content);
END;

CREATE TABLE IF NOT EXISTS docs_content (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('plan', 'memory')),
  project_id TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS docs_content_project_idx ON docs_content(project_id);

CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
  path UNINDEXED,
  kind UNINDEXED,
  title,
  content,
  content='docs_content',
  content_rowid='id',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS docs_fts_insert AFTER INSERT ON docs_content BEGIN
  INSERT INTO docs_fts(rowid, path, kind, title, content)
  VALUES (NEW.id, NEW.path, NEW.kind, NEW.title, NEW.content);
END;

CREATE TRIGGER IF NOT EXISTS docs_fts_delete AFTER DELETE ON docs_content BEGIN
  INSERT INTO docs_fts(docs_fts, rowid, path, kind, title, content)
  VALUES ('delete', OLD.id, OLD.path, OLD.kind, OLD.title, OLD.content);
END;
`;

const CREATE_SUMMARIES_SQL = `
CREATE TABLE IF NOT EXISTS summaries (
  session_id TEXT PRIMARY KEY,
  last_message_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  generated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS turn_verdicts (
  session_id TEXT PRIMARY KEY,
  turn_uuid TEXT NOT NULL,
  turn_ended_at INTEGER NOT NULL,
  needs_input INTEGER NOT NULL,
  generated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS generated_titles (
  session_id TEXT PRIMARY KEY,
  custom_title TEXT NOT NULL,
  pane_named INTEGER NOT NULL,
  agent_name TEXT,
  cwd_basename TEXT,
  title TEXT,
  message_count INTEGER NOT NULL,
  generated_at INTEGER NOT NULL
);
`;

const TableRowsSchema = z.array(
	z.strictObject(
		{
			name: z.string(),
			sql: z.string(),
		},
	),
);

function normalizeDdl(ddl: string): string
{
	return ddl.replaceAll("IF NOT EXISTS ", "").replaceAll(/\s+/g, " ");
}

/** The user-state tables (see INDEX_DB_TABLES) created by the same definition CREATE_TABLES_SQL has now. */
function currentUserStateTables(sqlite: Database.Database): string[]
{
	const currentDdl = normalizeDdl(CREATE_TABLES_SQL);
	return TableRowsSchema.parse(
		sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all(),
	)
		.filter(
			({name, sql}) =>
				schema.INDEX_DB_TABLES[name] === "user-state" && currentDdl.includes(`${normalizeDdl(sql)};`),
		)
		.map(({name}) => name);
}

/**
 * A hash of the exact DDL initIndexDb runs. Editing the schema in place at the same SCHEMA_VERSION changes it, and a
 * database stamped with any other fingerprint is rebuilt like a version mismatch.
 */
export const INDEX_SCHEMA_FINGERPRINT = createHash("sha256")
	.update(CREATE_TABLES_SQL)
	.update(CREATE_FTS_SQL)
	.digest("hex");

const MetadataValueRowSchema = z.strictObject(
	{
		value: z.string(),
	},
);

function readMetadata(sqlite: Database.Database, key: string): string | null
{
	const metadataExists = sqlite
		.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='metadata'")
		.get();
	if (!metadataExists) return null;

	const row = MetadataValueRowSchema.optional().parse(
		sqlite.prepare("SELECT value FROM metadata WHERE key = ?").get(key),
	);
	return row?.value ?? null;
}

function initIndexDb(sqlite: Database.Database): void
{
	sqlite.pragma("journal_mode = WAL");
	sqlite.pragma("foreign_keys = ON");
	sqlite.exec(CREATE_TABLES_SQL);
	sqlite.exec(CREATE_FTS_SQL);
	const stamp = sqlite.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)");
	stamp.run("schema_version", schema.SCHEMA_VERSION);
	stamp.run("schema_fingerprint", INDEX_SCHEMA_FINGERPRINT);
}

function removeDatabaseFiles(path: string, suffixes: readonly string[]): void
{
	for (const suffix of suffixes)
	{
		rmSync(
			`${path}${suffix}`,
			{
				force: true,
			},
		);
	}
}

/**
 * Replaces the index database with a new file that has the current schema and the old file's user-state tables whose
 * own definition is unchanged. Dropping the old tables in place instead reads every one of their pages to free them:
 * 15 s of waiting for the disk on a 1.9 GB database. The old file stays complete until the rename, so a crash before
 * it only repeats the rebuild.
 */
function rebuildIndexDb(path: string, userStateTables: readonly string[]): void
{
	const rebuildPath = `${path}.rebuild`;
	removeDatabaseFiles(rebuildPath, ["", "-wal", "-shm"]);
	const rebuilt = openSqlite(rebuildPath);
	initIndexDb(rebuilt);
	rebuilt.prepare("ATTACH DATABASE ? AS stale").run(path);
	rebuilt.transaction(() =>
	{
		for (const table of userStateTables)
		{
			rebuilt.exec(`INSERT INTO main."${table}" SELECT * FROM stale."${table}"`);
		}
	})();
	rebuilt.close();
	// Closing removed the old WAL, unless another program has the file open. The new file must never be read with it.
	removeDatabaseFiles(path, ["-wal", "-shm"]);
	renameSync(rebuildPath, path);
}

// A schema version or DDL fingerprint mismatch rebuilds the index database from
// CREATE_TABLES_SQL + CREATE_FTS_SQL, keeping only user state. There is no
// migration chain: DDL edits rebuild by themselves; bump SCHEMA_VERSION for an
// indexed-data change that leaves the DDL alone.
function openIndexSqlite(path: string): Database.Database
{
	let sqlite = openSqlite(path);
	if (
		readMetadata(sqlite, "schema_version") !== schema.SCHEMA_VERSION ||
		readMetadata(sqlite, "schema_fingerprint") !== INDEX_SCHEMA_FINGERPRINT
	)
	{
		const userStateTables = currentUserStateTables(sqlite);
		sqlite.close();
		rebuildIndexDb(path, userStateTables);
		sqlite = openSqlite(path);
	}
	initIndexDb(sqlite);
	return sqlite;
}

function initSummariesDb(sqlite: Database.Database): void
{
	sqlite.pragma("journal_mode = WAL");
	sqlite.exec(CREATE_SUMMARIES_SQL);
}

/**
 * How long a connection blocks waiting for another connection's write lock
 * before failing with SQLITE_BUSY. better-sqlite3 waits by sleeping the
 * thread, so while it waits the server answers nothing: in dev, nitro's proxy
 * then fails every request with "connect ETIMEDOUT". Keep this short. Each
 * process holds one writing connection per database (see claimDatabaseFiles;
 * the checkpoint worker's never takes the write lock) and a
 * restarting server releases its connection before the next instance opens
 * one, and claimCacheDir keeps a second process (another server on another
 * port) out, so another writer is never expected.
 */
const BUSY_TIMEOUT_MS = 250;

/** How often the checkpoint worker copies new WAL content into the databases. */
const CHECKPOINT_INTERVAL_MS = 2_000;

/**
 * The WAL size, in 4 KiB pages (256 MiB), past which a commit checkpoints by itself, blocking the server while the disk
 * catches up. The checkpoint worker keeps the WAL far smaller, except while a long scan writes without a pause.
 */
const COMMIT_CHECKPOINT_PAGES = 65_536;

/**
 * Wraps drizzle so every top-level transaction begins IMMEDIATE. A deferred
 * transaction that reads before it writes must upgrade its read lock, and in
 * WAL mode that upgrade fails with SQLITE_BUSY at once, skipping the busy
 * timeout, whenever another connection holds the write lock. BEGIN IMMEDIATE
 * takes the write lock up front, where the busy timeout applies.
 */
function openDrizzle(sqlite: Database.Database): SchemaDb
{
	const db = drizzle(
		sqlite,
		{
			schema,
		},
	);
	const beginTransaction = db.transaction.bind(db);
	db.transaction = (transaction, config) =>
		beginTransaction(
			transaction,
			{
				behavior: "immediate",
				...config,
			},
		);
	return db;
}

function openSqlite(filename: string): Database.Database
{
	return new Database(
		filename,
		{
			timeout: BUSY_TIMEOUT_MS,
		},
	);
}

export function getCacheDir(): string
{
	const xdg = process.env["XDG_CACHE_HOME"];
	const base = nonEmpty(xdg) ?? join(homedir(), ".cache");
	return join(base, "claude-code-plans");
}

function isUserCacheDir(cacheDir: string): boolean
{
	const candidate = resolve(cacheDir);
	return candidate === resolve(getCacheDir()) || candidate === resolve(homedir(), ".cache", "claude-code-plans");
}

// Worker threads share no globals, so this guards one thread: the restart
// takeover (takeOverServerShutdown) orders connections across threads.
const OPEN_DATABASE_FILES = Symbol.for("claude-code-browser.open-database-files");

/** Database files this thread holds a connection to, shared by every bundled copy of this module. */
function openDatabaseFiles(): Set<string>
{
	const existing: unknown = Reflect.get(globalThis, OPEN_DATABASE_FILES);
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this module writes the slot
	if (existing instanceof Set) return existing as Set<string>;
	const created = new Set<string>();
	Reflect.set(globalThis, OPEN_DATABASE_FILES, created);
	return created;
}

/**
 * Records that this process now holds the only connection to each file, or
 * throws if one is already open. Two connections in one process contend for
 * the write lock, and better-sqlite3 waits for it by sleeping the thread.
 * Returns a function that releases the claim.
 */
function claimDatabaseFiles(paths: readonly string[]): () => void
{
	const open = openDatabaseFiles();
	const taken = paths.find((path) => open.has(path));
	if (taken !== undefined)
	{
		throw new Error(`openAppDb: ${taken} is already open in this process; share it through getDb()`);
	}
	for (const path of paths) open.add(path);
	return () =>
	{
		for (const path of paths) open.delete(path);
	};
}

/**
 * Takes a cross-process lock on the cache directory, or throws if another
 * process holds it. A second server sharing the cache directory (an agent's
 * `vp dev` on another port beside the 7526 server) writes the same index.db,
 * and its scans hold the write lock past the busy timeout, so this server's
 * writes fail with SQLITE_BUSY. The lock is an open EXCLUSIVE transaction on a
 * lock file: the OS drops it when the process dies, and it excludes another
 * thread's connection in this process too. Returns a function that releases it.
 */
function claimCacheDir(cacheDir: string): () => void
{
	const lock = new Database(
		join(cacheDir, "owner.lock"),
		{
			timeout: 0,
		},
	);
	try
	{
		lock.exec("BEGIN EXCLUSIVE");
	}
	catch (err)
	{
		lock.close();
		if (err instanceof Database.SqliteError && err.code === "SQLITE_BUSY")
		{
			throw new Error(
				`openAppDb: another process holds the databases in ${cacheDir}; stop it, or give this server its own XDG_CACHE_HOME`,
				{
					cause: err,
				},
			);
		}
		throw err;
	}
	return () =>
	{
		lock.close();
	};
}

export function openAppDb(opts?: {cacheDir?: string | undefined}): AppDb
{
	// Under vitest, refuse to fall back to the production cache dir. Doing so
	// opens the real index.db and contends for its write lock with a running
	// dev/prod server — a failure that only surfaces when the app happens to
	// be running. Force tests to be explicit (openTestDb or a temp dir).
	const underVitest = Boolean(process.env["VITEST"]);
	if (underVitest && !opts?.cacheDir)
	{
		throw new Error("openAppDb: tests must pass an explicit cacheDir (use openTestDb or a temp dir)");
	}
	if (underVitest && opts?.cacheDir && isUserCacheDir(opts.cacheDir))
	{
		throw new Error(`openAppDb: tests must not open the user cache directory ${opts.cacheDir}`);
	}
	const cacheDir = opts?.cacheDir ?? getCacheDir();
	mkdirSync(
		cacheDir,
		{
			recursive: true,
		},
	);

	const indexPath = resolve(cacheDir, "index.db");
	const summariesPath = resolve(cacheDir, "summaries.db");
	const releaseFiles = claimDatabaseFiles([indexPath, summariesPath]);
	let releaseCacheDir: (() => void) | undefined;
	const release = () =>
	{
		releaseCacheDir?.();
		releaseFiles();
	};
	try
	{
		releaseCacheDir = claimCacheDir(cacheDir);
		const indexSqlite = openIndexSqlite(indexPath);
		instrumentDatabase(indexSqlite);
		const indexDb = openDrizzle(indexSqlite);

		const summariesSqlite = openSqlite(summariesPath);
		initSummariesDb(summariesSqlite);
		instrumentDatabase(summariesSqlite);
		const summariesDb = openDrizzle(summariesSqlite);

		for (const sqlite of [indexSqlite, summariesSqlite])
		{
			sqlite.pragma(`wal_autocheckpoint = ${COMMIT_CHECKPOINT_PAGES}`);
		}
		const checkpointer = startWalCheckpointer([indexPath, summariesPath], CHECKPOINT_INTERVAL_MS);

		return {
			index: indexDb,
			summaries: summariesDb,
			close()
			{
				checkpointer.close();
				indexSqlite.close();
				summariesSqlite.close();
				release();
			},
		};
	}
	catch (err)
	{
		release();
		throw err;
	}
}

export function openTestDb(): AppDb
{
	const indexSqlite = openSqlite(":memory:");
	initIndexDb(indexSqlite);
	instrumentDatabase(indexSqlite);
	const indexDb = openDrizzle(indexSqlite);

	const summariesSqlite = openSqlite(":memory:");
	initSummariesDb(summariesSqlite);
	instrumentDatabase(summariesSqlite);
	const summariesDb = openDrizzle(summariesSqlite);

	return {
		index: indexDb,
		summaries: summariesDb,
		close()
		{
			indexSqlite.close();
			summariesSqlite.close();
		},
	};
}
