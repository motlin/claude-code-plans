import {chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {afterEach, beforeEach, expect, it} from "vite-plus/test";

import {StorageUsageSchema, type StorageUsage} from "../src/lib/api/storage-usage";
import {measureStorage, StorageUsageReader, type StorageDirs} from "../src/lib/storage-usage";
import {handleStorageUsageRequest} from "../src/routes/api/storage-usage";

const NOW = Date.UTC(2000, 0, 1);
const TEN_MINUTES = 600_000;

const EMPTY_USAGE: StorageUsage =
{
	code:
	{
		transcriptsBytes: 0,
		fileHistoryBytes: 0,
		todosBytes: 0,
		shellSnapshotsBytes: 0,
		sessionCount: 0,
	},
	runtime:
	{
		claudeCodeBytes: 0,
		claudeCodeVersionCount: 0,
	},
	app:
	{
		indexBytes: 0,
		logsBytes: 0,
		otherCachesBytes: 0,
	},
	incomplete: false,
	computedAt: NOW,
};

const MEASURED_USAGE: StorageUsage =
{
	...EMPTY_USAGE,
	code:
	{
		...EMPTY_USAGE.code,
		transcriptsBytes: 1000,
		fileHistoryBytes: 200,
		sessionCount: 1,
	},
	runtime:
	{
		claudeCodeBytes: 3000,
		claudeCodeVersionCount: 1,
	},
	app:
	{
		indexBytes: 500,
		logsBytes: 50,
		otherCachesBytes: 0,
	},
};

let root: string;
let dirs: StorageDirs;

function write(path: string, bytes: number): void
{
	const file = join(root, path);
	mkdirSync(
		dirname(file),
		{
			recursive: true,
		},
	);
	writeFileSync(file, "x".repeat(bytes));
}

beforeEach(() =>
{
	root = mkdtempSync(join(tmpdir(), "storage-usage-"));
	dirs =
	{
		claudeDir: join(root, "claude"),
		versionsDir: join(root, "versions"),
		cacheDir: join(root, "cache"),
	};
	write("claude/projects/a/x.jsonl", 1000);
	write("claude/file-history/f", 200);
	write("versions/2.1.1", 3000);
	write("cache/index.db", 500);
	write("cache/server.log", 50);
});

afterEach(() =>
{
	rmSync(
		root,
		{
			recursive: true,
		},
	);
});

it("sizes each area without following symlinks, counting a missing directory as empty", async () =>
{
	expect(await measureStorage(dirs, NOW)).toStrictEqual(MEASURED_USAGE);
	expect(
		await measureStorage(
			{
				claudeDir: join(root, "missing"),
				versionsDir: join(root, "missing"),
				cacheDir: join(root, "missing"),
			},
			NOW,
		),
	).toStrictEqual(EMPTY_USAGE);

	// A session's subagent transcripts add bytes but are not sessions of their own.
	write("claude/projects/a/x/subagents/agent-1.jsonl", 100);
	write("claude/todos/t.json", 20);
	write("claude/shell-snapshots/s.sh", 30);
	// The installer's newer layout: a version is a symlink into `bundles`.
	write("versions/bundles/2.1.2/claude", 4000);
	symlinkSync("bundles/2.1.2/claude", join(root, "versions/2.1.2"));
	symlinkSync(join(root, "versions"), join(root, "claude/projects/linked"));
	write("cache/index.db-wal", 5);
	write("cache/summaries.db", 6);
	write("cache/attachments/index.db", 7);
	expect(await measureStorage(dirs, NOW)).toStrictEqual(
		{
			code:
			{
				transcriptsBytes: 1100,
				fileHistoryBytes: 200,
				todosBytes: 20,
				shellSnapshotsBytes: 30,
				sessionCount: 1,
			},
			runtime:
			{
				claudeCodeBytes: 7000,
				claudeCodeVersionCount: 2,
			},
			app:
			{
				indexBytes: 505,
				logsBytes: 50,
				otherCachesBytes: 13,
			},
			incomplete: false,
			computedAt: NOW,
		},
	);
});

it("marks the measure incomplete when a subdirectory can't be read", async () =>
{
	write("claude/projects/locked/y.jsonl", 100);
	const locked = join(root, "claude/projects/locked");
	chmodSync(locked, 0o000);
	try
	{
		expect(await measureStorage(dirs, NOW)).toStrictEqual(
			{
				...MEASURED_USAGE,
				incomplete: true,
			},
		);
	}
	finally
	{
		chmodSync(locked, 0o700);
	}
});

it("serves one measure for ten minutes unless asked to refresh", async () =>
{
	const reader = new StorageUsageReader(dirs);
	const get = async (query: string, nowMs: number) =>
	{
		const response = await handleStorageUsageRequest(
			new Request(`https://example.com/api/storage-usage${query}`),
			reader,
			nowMs,
		);
		return StorageUsageSchema.parse(await response.json());
	};
	expect(await get("", NOW)).toStrictEqual(MEASURED_USAGE);

	write("cache/server.log", 60);
	const grownAt = (computedAt: number): StorageUsage => (
	{
		...MEASURED_USAGE,
		app:
		{
			...MEASURED_USAGE.app,
			logsBytes: 60,
		},
		computedAt,
	});
	expect(await get("", NOW + TEN_MINUTES - 1)).toStrictEqual(MEASURED_USAGE);
	expect(await get("?refresh=1", NOW + 1)).toStrictEqual(grownAt(NOW + 1));
	expect(await get("", NOW + TEN_MINUTES)).toStrictEqual(grownAt(NOW + 1));
	expect(await get("", NOW + TEN_MINUTES + 1)).toStrictEqual(grownAt(NOW + TEN_MINUTES + 1));
});
