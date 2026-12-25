import {mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join, parse} from "node:path";
import {eq, sql} from "drizzle-orm";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {resolveConfiguredFileRoots, resolveFileSearchRoots} from "../../src/lib/config";
import {openAppDb, openTestDb, type AppDb} from "../../src/lib/db/connection";
import
{
	deleteFileContent,
	FILE_CONTENT_SIZE_CAP_BYTES,
	indexFileContent,
	scanFileContentRoots,
} from "../../src/lib/db/indexer";
import * as schema from "../../src/lib/db/schema";
import * as eventLoopStalls from "../../src/lib/perf/event-loop-stalls";
import {__testing as watcherTesting} from "../../src/lib/watcher";
import {runGit} from "../git-fixture";

interface FileContentRow
{
	path: string;
	content: string;
}

const EMPTY_IGNORED_DIR_NAMES = new Set<string>();

describe("file content FTS", () =>
{
	let fixtureDirectory: string;
	let allowedRoot: string;
	let db: AppDb;

	function rows(): FileContentRow[]
	{
		return db.index.all(sql`SELECT path, content FROM file_content_fts ORDER BY path`);
	}

	function indexedPaths(): string[]
	{
		return db.index
			.select(
				{
					path: schema.indexedFiles.path,
				},
			)
			.from(schema.indexedFiles)
			.orderBy(schema.indexedFiles.path)
			.all()
			.map((row) => row.path);
	}

	function advanceMtime(filePath: string, milliseconds = 10_000): void
	{
		const nextTime = new Date(Date.now() + milliseconds);
		utimesSync(filePath, nextTime, nextTime);
	}

	function git(...arguments_: string[]): void
	{
		runGit(allowedRoot, arguments_);
	}

	beforeEach(() =>
	{
		fixtureDirectory = mkdtempSync(join(tmpdir(), "file-content-fts-test-"));
		allowedRoot = join(fixtureDirectory, "allowed");
		mkdirSync(allowedRoot);
		allowedRoot = realpathSync(allowedRoot);
		git("init", "--quiet", "--initial-branch=main");
		db = openTestDb();
	});

	afterEach(() =>
	{
		db.close();
		rmSync(
			fixtureDirectory,
			{
				recursive: true,
				force: true,
			},
		);
	});

	it("creates the FTS table and finds a file by a term in its body", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "A platypus appears in Alice's notes.\n");

		expect(await indexFileContent(db.index, filePath, [allowedRoot])).toStrictEqual(
			{
				changed: true,
			},
		);

		const matches = db.index.all(sql`SELECT path FROM file_content_fts WHERE file_content_fts MATCH ${"platypus"}`);
		expect(
			{
				indexedPaths: indexedPaths(),
				matches,
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [`file-content:${filePath}`],
				matches: [
					{
						path: filePath,
					},
				],
				rows: [
					{
						path: filePath,
						content: "A platypus appears in Alice's notes.\n",
					},
				],
			},
		);
	});

	it("replaces searchable content when a watched file changes", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "The first token is zephyr.\n");
		await watcherTesting.handleFileContentChange(db.index, filePath, [allowedRoot]);

		writeFileSync(filePath, "The replacement token is quartz.\n");
		advanceMtime(filePath);
		await watcherTesting.handleFileContentChange(db.index, filePath, [allowedRoot]);

		expect(
			{
				oldMatches: db.index.all(
					sql`SELECT path FROM file_content_fts WHERE file_content_fts MATCH ${"zephyr"}`,
				),
				newMatches: db.index.all(
					sql`SELECT path FROM file_content_fts WHERE file_content_fts MATCH ${"quartz"}`,
				),
				rows: rows(),
			},
		).toStrictEqual(
			{
				oldMatches: [],
				newMatches: [
					{
						path: filePath,
					},
				],
				rows: [
					{
						path: filePath,
						content: "The replacement token is quartz.\n",
					},
				],
			},
		);
	});

	it("removes FTS and owned metadata rows when a watched file is deleted", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "Delete this searchable text.\n");
		await indexFileContent(db.index, filePath, [allowedRoot]);
		rmSync(filePath);

		watcherTesting.handleFileContentUnlink(db.index, filePath);

		expect(
			{
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [],
				rows: [],
			},
		);
	});

	it("skips binary files and removes a formerly indexed text file without touching another owner", async () =>
	{
		const filePath = join(allowedRoot, "session-alice.jsonl");
		writeFileSync(filePath, "Searchable text before binary conversion.\n");
		db.index
			.insert(schema.indexedFiles)
			.values(
				{
					path: filePath,
					mtimeMs: 1000,
					sizeBytes: 100,
					indexedAt: 1000,
				},
			)
			.run();
		await indexFileContent(db.index, filePath, [allowedRoot]);

		writeFileSync(filePath, Buffer.from([65, 0, 66]));
		advanceMtime(filePath);
		expect(await indexFileContent(db.index, filePath, [allowedRoot])).toStrictEqual(
			{
				changed: true,
			},
		);

		expect(
			{
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [filePath],
				rows: [],
			},
		);
	});

	it("skips oversized files and indexes them after they shrink below the cap", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, Buffer.alloc(FILE_CONTENT_SIZE_CAP_BYTES + 1, 65));

		await indexFileContent(db.index, filePath, [allowedRoot]);
		expect(
			{
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [],
				rows: [],
			},
		);

		writeFileSync(filePath, "Now Alice's file is small enough to index.\n");
		advanceMtime(filePath);
		await indexFileContent(db.index, filePath, [allowedRoot]);

		expect(
			{
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [`file-content:${filePath}`],
				rows: [
					{
						path: filePath,
						content: "Now Alice's file is small enough to index.\n",
					},
				],
			},
		);
	});

	it("skips generated source maps and known binary extensions", async () =>
	{
		const sourceMapPath = join(allowedRoot, "bundle.js.map");
		const imagePath = join(allowedRoot, "diagram.png");
		const sourcePath = join(allowedRoot, "source.ts");
		writeFileSync(
			sourceMapPath,
			JSON.stringify(
				{
					sourcesContent: ["generated duplicate"],
				},
			),
		);
		writeFileSync(imagePath, Buffer.from([137, 80, 78, 71]));
		writeFileSync(sourcePath, "export const source = 'searchable';\n");
		git("add", "--force", "bundle.js.map", "diagram.png", "source.ts");

		expect(
			{
				image: await indexFileContent(db.index, imagePath, [allowedRoot]),
				sourceMap: await indexFileContent(db.index, sourceMapPath, [allowedRoot]),
			},
		).toStrictEqual(
			{
				image:
				{
					changed: false,
				},
				sourceMap:
				{
					changed: false,
				},
			},
		);
		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);

		expect(rows()).toStrictEqual([
			{
				path: sourcePath,
				content: "export const source = 'searchable';\n",
			},
		]);
	});

	it("performs no SQLite write when file metadata is unchanged", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "Stable content for Alice.\n");
		await indexFileContent(db.index, filePath, [allowedRoot]);
		const before = db.index.get(sql`SELECT total_changes() AS changes`);

		const result = await indexFileContent(db.index, filePath, [allowedRoot]);
		const after = db.index.get(sql`SELECT total_changes() AS changes`);

		expect(
			{
				after,
				before,
				result,
			},
		).toStrictEqual(
			{
				after: before,
				before,
				result:
				{
					changed: false,
				},
			},
		);
	});

	it("performs no SQLite write when a startup scan finds unchanged metadata", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "Stable startup content for Alice.\n");
		git("add", "alice.txt");
		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);
		const before = db.index.get(sql`SELECT total_changes() AS changes`);

		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);
		const after = db.index.get(sql`SELECT total_changes() AS changes`);

		expect(
			{
				after,
				before,
				rows: rows(),
			},
		).toStrictEqual(
			{
				after: before,
				before,
				rows: [
					{
						path: filePath,
						content: "Stable startup content for Alice.\n",
					},
				],
			},
		);
	});

	it("initially discovers nested files while excluding ignored and outside directories", async () =>
	{
		const nestedDirectory = join(allowedRoot, "nested");
		const ignoredDirectory = join(allowedRoot, "vendor");
		const agentContextDirectory = join(allowedRoot, ".llm", "cached-repository");
		const outsideDirectory = join(fixtureDirectory, "outside");
		mkdirSync(nestedDirectory);
		mkdirSync(ignoredDirectory);
		mkdirSync(
			agentContextDirectory,
			{
				recursive: true,
			},
		);
		mkdirSync(outsideDirectory);
		const nestedPath = join(nestedDirectory, "alice.ts");
		const ignoredPath = join(ignoredDirectory, "bob.ts");
		const agentContextPath = join(agentContextDirectory, "cached.ts");
		const outsidePath = join(outsideDirectory, "charlie.ts");
		writeFileSync(nestedPath, "export const alice = 'discoverable';\n");
		writeFileSync(ignoredPath, "export const bob = 'ignored';\n");
		writeFileSync(agentContextPath, "export const cached = 'ignored';\n");
		writeFileSync(outsidePath, "export const charlie = 'outside';\n");
		git("add", "--force", "nested/alice.ts", "vendor/bob.ts", ".llm/cached-repository/cached.ts");

		expect(await indexFileContent(db.index, outsidePath, [allowedRoot])).toStrictEqual(
			{
				changed: false,
			},
		);
		await scanFileContentRoots(
			db.index,
			[allowedRoot],
			new Set(["vendor", ...watcherTesting.DEFAULT_IGNORED_DIR_NAMES]),
		);

		expect(rows()).toStrictEqual([
			{
				path: nestedPath,
				content: "export const alice = 'discoverable';\n",
			},
		]);
	});

	it("reconciles files removed while the watcher was stopped", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "Present during the first startup scan.\n");
		git("add", "alice.txt");
		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);
		git("rm", "--force", "--quiet", "alice.txt");

		const trackActivitySync = vi.spyOn(eventLoopStalls, "trackActivitySync");
		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);
		const activities = trackActivitySync.mock.calls.map(([label]) => label);
		trackActivitySync.mockRestore();

		expect(
			{
				activities,
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				activities: ["file-content indexed paths", "file-content stale paths"],
				indexedPaths: [],
				rows: [],
			},
		);
	});

	it("evicts a tracked file deleted while the watcher was stopped", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "Present during the first startup scan.\n");
		git("add", "alice.txt");
		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);
		rmSync(filePath);

		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);

		expect(
			{
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [],
				rows: [],
			},
		);
	});

	it("indexes only Git-tracked files during a startup scan", async () =>
	{
		const trackedPath = join(allowedRoot, "alice.txt");
		const untrackedPath = join(allowedRoot, "bob.txt");
		writeFileSync(trackedPath, "Alice's tracked content.\n");
		writeFileSync(untrackedPath, "Bob's untracked content.\n");
		git("add", "alice.txt");

		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);

		expect(
			{
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [`file-content:${trackedPath}`],
				rows: [
					{
						path: trackedPath,
						content: "Alice's tracked content.\n",
					},
				],
			},
		);
	});

	it("evicts indexed content for a file that becomes untracked", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "Alice's formerly tracked content.\n");
		git("add", "alice.txt");
		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);
		git("rm", "--cached", "--quiet", "alice.txt");

		await scanFileContentRoots(db.index, [allowedRoot], EMPTY_IGNORED_DIR_NAMES);

		expect(
			{
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [],
				rows: [],
			},
		);
	});

	it("does not follow a symlinked file outside an allowed root", async () =>
	{
		const outsidePath = join(fixtureDirectory, "outside.txt");
		const symlinkPath = join(allowedRoot, "alice.txt");
		writeFileSync(outsidePath, "A secret outside the configured root.\n");
		symlinkSync(outsidePath, symlinkPath);

		expect(await indexFileContent(db.index, symlinkPath, [allowedRoot])).toStrictEqual(
			{
				changed: false,
			},
		);
		expect(rows()).toStrictEqual([]);
	});

	it("resolves the file_roots config key and removes overlapping nested roots", async () =>
	{
		const nestedRoot = join(allowedRoot, "nested");
		mkdirSync(nestedRoot);
		const configPath = join(fixtureDirectory, "config.json");
		writeFileSync(
			configPath,
			JSON.stringify(
				{
					image_roots: [allowedRoot],
					file_roots: [nestedRoot, allowedRoot],
				},
			),
		);

		expect(await resolveConfiguredFileRoots(configPath)).toStrictEqual([allowedRoot]);

		writeFileSync(
			configPath,
			JSON.stringify(
				{
					image_roots: [allowedRoot],
				},
			),
		);
		expect(await resolveConfiguredFileRoots(configPath)).toStrictEqual([]);
	});

	it("uses the most specific repository roots and filters non-repositories", async () =>
	{
		const nestedRoot = join(allowedRoot, "nested");
		const nonRepositoryRoot = join(fixtureDirectory, "plain");
		mkdirSync(nestedRoot);
		mkdirSync(join(nestedRoot, ".git"));
		mkdirSync(nonRepositoryRoot);
		const configPath = join(fixtureDirectory, "config.json");
		db.index
			.insert(schema.projects)
			.values([
				{
					id: "allowed",
					name: "Allowed",
					projectPath: allowedRoot,
					updatedAt: 4_000,
				},
				{
					id: "duplicate",
					name: "Duplicate",
					projectPath: allowedRoot,
					updatedAt: 3_000,
				},
				{
					id: "nested",
					name: "Nested",
					projectPath: nestedRoot,
					updatedAt: 2_000,
				},
				{
					id: "plain",
					name: "Plain",
					projectPath: nonRepositoryRoot,
					updatedAt: 1_000,
				},
				{
					id: "unknown",
					name: "Unknown",
					projectPath: null,
					updatedAt: 1_000,
				},
			])
			.run();

		writeFileSync(
			configPath,
			JSON.stringify(
				{
					image_roots: [allowedRoot],
				},
			),
		);
		const defaultRoots = await resolveFileSearchRoots(db.index, configPath);

		writeFileSync(
			configPath,
			JSON.stringify(
				{
					file_roots: [allowedRoot, nonRepositoryRoot],
				},
			),
		);
		const explicitRoots = await resolveFileSearchRoots(db.index, configPath);

		expect(
			{
				defaultRoots,
				explicitRoots,
			},
		).toStrictEqual(
			{
				defaultRoots: [nestedRoot],
				explicitRoots: [allowedRoot],
			},
		);
	});

	it("excludes broad inferred roots and non-repository explicit roots", async () =>
	{
		const configPath = join(fixtureDirectory, "config.json");
		const userHome = realpathSync(homedir());
		const filesystemRoot = parse(userHome).root;
		db.index
			.insert(schema.projects)
			.values([
				{
					id: "allowed",
					name: "Allowed",
					projectPath: allowedRoot,
					updatedAt: 3_000,
				},
				{
					id: "home",
					name: "Home",
					projectPath: userHome,
					updatedAt: 2_000,
				},
				{
					id: "root",
					name: "Root",
					projectPath: filesystemRoot,
					updatedAt: 1_000,
				},
			])
			.run();

		writeFileSync(configPath, JSON.stringify({}));
		const inferredRoots = await resolveFileSearchRoots(db.index, configPath);

		writeFileSync(
			configPath,
			JSON.stringify(
				{
					file_roots: [userHome],
				},
			),
		);
		const explicitRoots = await resolveFileSearchRoots(db.index, configPath);

		expect(
			{
				inferredRoots,
				explicitRoots,
			},
		).toStrictEqual(
			{
				inferredRoots: [allowedRoot],
				explicitRoots: [],
			},
		);
	});

	it("excludes a non-repository system temporary directory", async () =>
	{
		const configPath = join(fixtureDirectory, "config.json");
		const systemTemporaryRoot = realpathSync(tmpdir());
		db.index
			.insert(schema.projects)
			.values(
				{
					id: "temporary",
					name: "Temporary",
					projectPath: systemTemporaryRoot,
					updatedAt: 1_000,
				},
			)
			.run();

		writeFileSync(configPath, JSON.stringify({}));
		const inferredRoots = await resolveFileSearchRoots(db.index, configPath);

		writeFileSync(
			configPath,
			JSON.stringify(
				{
					file_roots: [systemTemporaryRoot],
				},
			),
		);
		const explicitRoots = await resolveFileSearchRoots(db.index, configPath);

		expect(
			{
				explicitRoots,
				inferredRoots,
			},
		).toStrictEqual(
			{
				explicitRoots: [],
				inferredRoots: [],
			},
		);
	});

	it("drops and recreates file_content_fts on a schema-version mismatch", () =>
	{
		const cacheDirectory = join(fixtureDirectory, "cache");
		const persistentDb = openAppDb(
			{
				cacheDir: cacheDirectory,
			},
		);
		persistentDb.index.run(
			sql`INSERT INTO file_content(path, content) VALUES (${"/tmp/test/alice.txt"}, ${"old content"})`,
		);
		persistentDb.index
			.update(schema.metadata)
			.set(
				{
					value: "17",
				},
			)
			.where(eq(schema.metadata.key, "schema_version"))
			.run();
		persistentDb.close();

		const rebuiltDb = openAppDb(
			{
				cacheDir: cacheDirectory,
			},
		);
		const table = rebuiltDb.index.get(
			sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'file_content_fts'`,
		);
		const rebuiltRows = rebuiltDb.index.all(sql`SELECT path, content FROM file_content_fts`);
		const version = rebuiltDb.index
			.select(
				{
					value: schema.metadata.value,
				},
			)
			.from(schema.metadata)
			.where(eq(schema.metadata.key, "schema_version"))
			.get();
		rebuiltDb.close();

		expect(
			{
				rebuiltRows,
				table,
				version,
			},
		).toStrictEqual(
			{
				rebuiltRows: [],
				table:
				{
					name: "file_content_fts",
				},
				version:
				{
					value: schema.SCHEMA_VERSION,
				},
			},
		);
	});

	it("supports direct exact-path deletion", async () =>
	{
		const filePath = join(allowedRoot, "alice.txt");
		writeFileSync(filePath, "Delete Alice directly.\n");
		await indexFileContent(db.index, filePath, [allowedRoot]);

		deleteFileContent(db.index, filePath);

		expect(
			{
				indexedPaths: indexedPaths(),
				rows: rows(),
			},
		).toStrictEqual(
			{
				indexedPaths: [],
				rows: [],
			},
		);
	});
});
