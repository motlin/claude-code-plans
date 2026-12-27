import {copyFileSync, mkdtempSync, readFileSync, rmSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import Database from "better-sqlite3";
import {eq, sql} from "drizzle-orm";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {z} from "zod";
import {INDEX_SCHEMA_FINGERPRINT, openAppDb, openTestDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";
import {startWalCheckpointer} from "../src/lib/db/wal-checkpointer";

describe("openAppDb", () =>
{
	const tempDirs: string[] = [];

	afterEach(() =>
	{
		for (const dir of tempDirs.splice(0))
		{
			rmSync(
				dir,
				{
					recursive: true,
					force: true,
				},
			);
		}
	});

	it("throws under vitest when called without an explicit cacheDir", () =>
	{
		expect(() => openAppDb()).toThrow(/must pass an explicit cacheDir/);
	});

	it("opens the databases so that commits neither checkpoint a small WAL nor lose the crash safety of user state", () =>
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		const db = openAppDb(
			{
				cacheDir,
			},
		);
		const settings = [db.index, db.summaries].map(({$client}) => (
		{
			journalMode: $client.pragma(
				"journal_mode",
				{
					simple: true,
				},
			),
			synchronous: $client.pragma(
				"synchronous",
				{
					simple: true,
				},
			),
			checkpointPages: $client.pragma(
				"wal_autocheckpoint",
				{
					simple: true,
				},
			),
		}));
		db.close();

		const expected =
		{
			journalMode: "wal",
			synchronous: 1,
			checkpointPages: 65_536,
		};
		expect(settings).toStrictEqual([expected, expected]);
	});

	it("moves committed rows from the WAL into the database file from another thread, until closed", async () =>
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		const path = join(cacheDir, "test.db");
		const sqlite = new Database(path);
		sqlite.pragma("journal_mode = WAL");
		sqlite.pragma("wal_autocheckpoint = 0");
		sqlite.exec("CREATE TABLE people (name TEXT NOT NULL); INSERT INTO people VALUES ('Alice');");
		/** The rows in the database file alone, without its WAL. */
		const checkpointedPeople = () =>
		{
			const copy = join(cacheDir, "copy.db");
			copyFileSync(path, copy);
			const copied = new Database(copy);
			try
			{
				return copied.prepare("SELECT name FROM people").pluck().all();
			}
			finally
			{
				copied.close();
			}
		};
		expect(checkpointedPeople).toThrow("no such table: people");

		const checkpointer = startWalCheckpointer([path], 5);
		await vi.waitFor(() =>
		{
			expect(checkpointedPeople()).toStrictEqual(["Alice"]);
		});
		sqlite.exec("INSERT INTO people VALUES ('Bob')");
		await vi.waitFor(() =>
		{
			expect(checkpointedPeople()).toStrictEqual(["Alice", "Bob"]);
		});

		checkpointer.close();
		sqlite.exec("INSERT INTO people VALUES ('Charlie')");
		expect(checkpointedPeople()).toStrictEqual(["Alice", "Bob"]);
		sqlite.close();
	});

	it("refuses a second connection to a database file this process already has open, until the first closes", () =>
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		const first = openAppDb(
			{
				cacheDir,
			},
		);
		expect(() =>
			openAppDb(
				{
					cacheDir,
				},
			),
		).toThrow(`openAppDb: ${join(cacheDir, "index.db")} is already open in this process; share it through getDb()`);
		first.close();
		const reopened = openAppDb(
			{
				cacheDir,
			},
		);
		reopened.close();
	});

	it("has a single squashed schema version", () =>
	{
		expect(schema.SCHEMA_VERSION).toBe("3");
	});

	it("has no durable-table migration chain", () =>
	{
		const source = readFileSync(fileURLToPath(new URL("../src/lib/db/connection.ts", import.meta.url)), "utf8");
		expect(
			{
				durableMigrations: source.includes("DURABLE_MIGRATIONS"),
				migrateDurableTables: source.includes("migrateDurableTables"),
			},
		).toStrictEqual(
			{
				durableMigrations: false,
				migrateDurableTables: false,
			},
		);
	});

	it("keeps every table, durable user state included, across a reopen at the same version", () =>
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		const original = openAppDb(
			{
				cacheDir,
			},
		);
		original.index
			.insert(schema.projects)
			.values(
				{
					id: "project-test-100",
					name: "Alice fixture project",
					updatedAt: 1_000,
				},
			)
			.run();
		original.index
			.insert(schema.sessionViewStates)
			.values(
				{
					sessionId: "session-test-100",
					lastViewedMessageIndex: 10,
					reviewTargetMessageIndex: 20,
					updatedAt: 2_000,
				},
			)
			.run();
		original.close();

		const reopened = openAppDb(
			{
				cacheDir,
			},
		);
		const state =
		{
			projects: reopened.index.select().from(schema.projects).all(),
			sessionViewStates: reopened.index.select().from(schema.sessionViewStates).all(),
		};
		reopened.close();

		expect(state).toStrictEqual(
			{
				projects: [
					{
						id: "project-test-100",
						name: "Alice fixture project",
						projectPath: null,
						updatedAt: 1_000,
					},
				],
				sessionViewStates: [
					{
						sessionId: "session-test-100",
						lastViewedMessageIndex: 10,
						reviewTargetMessageIndex: 20,
						updatedAt: 2_000,
					},
				],
			},
		);
	});

	const USER_STATE_TABLES = [
		"archived_sessions",
		"detached_sessions",
		"herdr_terminal_view_states",
		"home_dismissals",
		"hook_schema_drift",
		"permission_mode_acks",
		"reviews",
		"session_view_states",
		"unarchived_sessions",
	];

	it("sorts every index.db table into rebuilt from files or user state", () =>
	{
		const db = openTestDb();
		const tables = z
			.array(
				z.strictObject(
					{
						name: z.string(),
					},
				),
			)
			.parse(
				db.index.all(
					sql`SELECT name FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite_%'`,
				),
			)
			.map((table) => table.name);
		db.close();

		expect(
			{
				sorted: Object.keys(schema.INDEX_DB_TABLES).toSorted(),
				userState: Object.entries(schema.INDEX_DB_TABLES)
					.filter(([, source]) => source === "user-state")
					.map(([name]) => name)
					.toSorted(),
			},
		).toStrictEqual(
			{
				sorted: tables.toSorted(),
				userState: USER_STATE_TABLES,
			},
		);
	});

	/** One row per user-state table, each column filled from its type, so a new column or table needs no fixture. */
	function fillUserState(sqlite: Database.Database): void
	{
		for (const table of USER_STATE_TABLES)
		{
			sqlite.exec(
				`INSERT INTO ${table} VALUES (${sqlite
					.prepare("SELECT type FROM pragma_table_info(?)")
					.pluck()
					.all(table)
					.map((type) => (type === "INTEGER" ? "100" : "'test-100'"))
					.join(", ")})`,
			);
		}
	}

	function readUserState(sqlite: Database.Database): Record<string, unknown[]>
	{
		return Object.fromEntries(
			USER_STATE_TABLES.map((table) => [table, sqlite.prepare(`SELECT * FROM ${table}`).all()]),
		);
	}

	it.each([
		["schema_version", "38"],
		["schema_version", "0"],
		["schema_fingerprint", "stale-fingerprint"],
	])("rebuilds the index tables and keeps every user-state row when %s is %s", (key, staleValue) =>
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		openAppDb(
			{
				cacheDir,
			},
		).close();
		const stale = new Database(join(cacheDir, "index.db"));
		fillUserState(stale);
		const userState = readUserState(stale);
		stale.exec(`DROP TABLE projects;
			CREATE TABLE projects (id TEXT PRIMARY KEY, old_name TEXT NOT NULL);
			INSERT INTO projects VALUES ('project-test-100', 'Alice fixture project');
			INSERT INTO indexed_files VALUES ('/test/alice.jsonl', 100, 100, 100);
			INSERT INTO metadata VALUES ('test_reindex', '1');
			INSERT INTO message_content(session_id, message_index, content) VALUES ('session-test-100', 0, 'Alice');
			CREATE TABLE starred_sessions (session_id TEXT PRIMARY KEY, starred_at INTEGER NOT NULL);
			INSERT INTO starred_sessions VALUES ('session-test-100', 1000);`);
		stale.prepare("UPDATE metadata SET value = ? WHERE key = ?").run(staleValue, key);
		stale.close();
		const staleInode = statSync(join(cacheDir, "index.db")).ino;

		openAppDb(
			{
				cacheDir,
			},
		).close();
		const reopened = new Database(join(cacheDir, "index.db"));
		const state =
		{
			// Dropping the old tables in place reads every one of their pages, so the rebuild starts a new file.
			sameFile: statSync(join(cacheDir, "index.db")).ino === staleInode,
			userState: readUserState(reopened),
			projectColumns: reopened.prepare("SELECT name FROM pragma_table_info('projects')").pluck().all(),
			projects: reopened.prepare("SELECT * FROM projects").all(),
			indexedFiles: reopened.prepare("SELECT * FROM indexed_files").all(),
			messageMatches: reopened
				.prepare("SELECT * FROM message_content_fts WHERE message_content_fts MATCH 'alice'")
				.all(),
			starredSessionsTable: reopened
				.prepare("SELECT name FROM sqlite_master WHERE name = 'starred_sessions'")
				.all(),
			metadata: reopened.prepare("SELECT key, value FROM metadata ORDER BY key").all(),
		};
		reopened.close();

		expect(state).toStrictEqual(
			{
				sameFile: false,
				userState,
				projectColumns: ["id", "name", "project_path", "updated_at"],
				projects: [],
				indexedFiles: [],
				messageMatches: [],
				starredSessionsTable: [],
				metadata: [
					{
						key: "schema_fingerprint",
						value: INDEX_SCHEMA_FINGERPRINT,
					},
					{
						key: "schema_version",
						value: schema.SCHEMA_VERSION,
					},
				],
			},
		);
	});

	it("drops only the user-state table whose own definition changed, and recreates changed user-state indexes", () =>
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		openAppDb(
			{
				cacheDir,
			},
		).close();
		const stale = new Database(join(cacheDir, "index.db"));
		fillUserState(stale);
		const userState = readUserState(stale);
		stale.exec(`DROP TABLE home_dismissals;
			CREATE TABLE home_dismissals (session_id TEXT PRIMARY KEY, old_dismissed_at INTEGER NOT NULL);
			INSERT INTO home_dismissals VALUES ('session-test-100', 1000);
			DROP INDEX herdr_terminal_view_states_session_idx;
			CREATE INDEX herdr_terminal_view_states_session_idx ON herdr_terminal_view_states(viewed);
			UPDATE metadata SET value = 'stale-fingerprint' WHERE key = 'schema_fingerprint';`);
		stale.close();

		openAppDb(
			{
				cacheDir,
			},
		).close();
		const reopened = new Database(join(cacheDir, "index.db"));
		const state =
		{
			userState: readUserState(reopened),
			homeDismissalColumns: reopened
				.prepare("SELECT name FROM pragma_table_info('home_dismissals')")
				.pluck()
				.all(),
			herdrIndexColumns: reopened
				.prepare("SELECT name FROM pragma_index_info('herdr_terminal_view_states_session_idx')")
				.pluck()
				.all(),
		};
		reopened.close();

		expect(state).toStrictEqual(
			{
				userState:
				{
					...userState,
					home_dismissals: [],
				},
				homeDismissalColumns: ["session_id", "dismissed_at"],
				herdrIndexColumns: ["session_id"],
			},
		);
	});

	function oldShapeIndexDb(fingerprint: string | null): string
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		const sqlite = new Database(join(cacheDir, "index.db"));
		sqlite.exec(`CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
			CREATE TABLE message_content (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, content TEXT NOT NULL);
			CREATE INDEX message_content_session_idx ON message_content(session_id);
			INSERT INTO message_content(session_id, content) VALUES ('session-test-100', 'Alice old blob');`);
		sqlite.prepare("INSERT INTO metadata (key, value) VALUES ('schema_version', ?)").run(schema.SCHEMA_VERSION);
		if (fingerprint !== null)
		{
			sqlite.prepare("INSERT INTO metadata (key, value) VALUES ('schema_fingerprint', ?)").run(fingerprint);
		}
		sqlite.close();
		return cacheDir;
	}

	it.each([null, "stale-fingerprint"])(
		"rebuilds a database at the current version whose schema fingerprint is %s",
		(fingerprint) =>
		{
			const cacheDir = oldShapeIndexDb(fingerprint);

			const reopened = openAppDb(
				{
					cacheDir,
				},
			);
			const state =
			{
				uniqueIndex: reopened.index.all(
					sql`SELECT name FROM pragma_index_list('message_content') WHERE "unique" = 1 AND name = 'message_content_session_idx'`,
				),
				columns: reopened.index.all(sql`SELECT name FROM pragma_table_info('message_content') ORDER BY cid`),
				rows: reopened.index.all(sql`SELECT * FROM message_content`),
				fingerprint: reopened.index
					.select(
						{
							value: schema.metadata.value,
						},
					)
					.from(schema.metadata)
					.where(eq(schema.metadata.key, "schema_fingerprint"))
					.get(),
			};
			reopened.close();

			expect(state).toStrictEqual(
				{
					uniqueIndex: [
						{
							name: "message_content_session_idx",
						},
					],
					columns: [
						{
							name: "id",
						},
						{
							name: "session_id",
						},
						{
							name: "message_index",
						},
						{
							name: "content",
						},
					],
					rows: [],
					fingerprint:
					{
						value: INDEX_SCHEMA_FINGERPRINT,
					},
				},
			);
		},
	);

	it("does not rebuild a database whose schema fingerprint matches", () =>
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		const original = openAppDb(
			{
				cacheDir,
			},
		);
		original.index
			.insert(schema.projects)
			.values(
				{
					id: "project-test-100",
					name: "Alice fixture project",
					updatedAt: 1_000,
				},
			)
			.run();
		original.close();

		const reopened = openAppDb(
			{
				cacheDir,
			},
		);
		const state =
		{
			projects: reopened.index
				.select(
					{
						id: schema.projects.id,
					},
				)
				.from(schema.projects)
				.all(),
			fingerprint: reopened.index
				.select(
					{
						value: schema.metadata.value,
					},
				)
				.from(schema.metadata)
				.where(eq(schema.metadata.key, "schema_fingerprint"))
				.get(),
		};
		reopened.close();

		expect(state).toStrictEqual(
			{
				projects: [
					{
						id: "project-test-100",
					},
				],
				fingerprint:
				{
					value: INDEX_SCHEMA_FINGERPRINT,
				},
			},
		);
	});

	it("never creates starred_sessions in a fresh database", () =>
	{
		const cacheDir = mkdtempSync(join(tmpdir(), "open-app-db-test-"));
		tempDirs.push(cacheDir);
		openAppDb(
			{
				cacheDir,
			},
		).close();
		const sqlite = new Database(join(cacheDir, "index.db"));
		const tables = sqlite
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'starred_sessions'")
			.all();
		sqlite.close();

		expect(tables).toStrictEqual([]);
	});
});
