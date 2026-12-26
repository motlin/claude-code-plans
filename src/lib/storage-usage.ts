import type {Dirent} from "node:fs";
import {lstat, readdir} from "node:fs/promises";
import {homedir} from "node:os";
import {dirname, join} from "node:path";

import type {StorageUsage} from "./api/storage-usage";
import {isSessionTranscriptName} from "./code-stats";
import {getCacheDir} from "./db/connection";
import {mapLimit} from "./map-limit";
import {errnoCode} from "./narrow";
import {defaultClaudeDir} from "./settings-file";

const WALK_CONCURRENCY = 16;
/** Upstream's `zr`: how old a measure gets before it is taken again. */
const FRESH_MS = 600_000;

export interface StorageDirs
{
	/** `~/.claude`. */
	claudeDir: string;
	/** Where the native installer keeps each Claude Code version. */
	versionsDir: string;
	/** This app's own cache. */
	cacheDir: string;
}

interface DirectoryMeasure
{
	/** The top directory's own entries. */
	entries: Dirent[];
	/** Every file below the top directory, by path. */
	fileBytes: Map<string, number>;
	/** Something below couldn't be read. */
	incomplete: boolean;
}

/** Sizes every file below `directory`, which may be missing. Symlinks are neither followed nor counted. */
async function measureDirectory(directory: string): Promise<DirectoryMeasure>
{
	const measure: DirectoryMeasure =
	{
		entries: [],
		fileBytes: new Map(),
		incomplete: false,
	};
	/** What `read` gives, or undefined for a path that is gone or off limits. */
	const readable = async <T>(read: Promise<T>): Promise<T | undefined> =>
	{
		try
		{
			return await read;
		}
		catch (error)
		{
			const code = errnoCode(error);
			if (code === "ENOENT") return undefined;
			if (code !== "EACCES" && code !== "EPERM") throw error;
			measure.incomplete = true;
			return undefined;
		}
	};
	let level = [directory];
	while (level.length > 0)
	{
		const nextLevel: string[] = [];
		await mapLimit(level, WALK_CONCURRENCY, async (current) =>
		{
			const entries = await readable(
				readdir(
					current,
					{
						withFileTypes: true,
					},
				),
			);
			if (entries === undefined) return;
			if (current === directory) measure.entries = entries;
			for (const entry of entries)
			{
				const path = join(current, entry.name);
				if (entry.isDirectory()) nextLevel.push(path);
				if (!entry.isFile()) continue;
				const stats = await readable(lstat(path));
				if (stats !== undefined) measure.fileBytes.set(path, stats.size);
			}
		});
		level = nextLevel;
	}
	return measure;
}

function sumBytes({fileBytes}: DirectoryMeasure, isCounted: (path: string) => boolean = () => true): number
{
	let total = 0;
	for (const [path, bytes] of fileBytes) if (isCounted(path)) total += bytes;
	return total;
}

/** Sizes Claude Code's data, its installed versions and this app's cache. It only reads. */
export async function measureStorage(
	{claudeDir, versionsDir, cacheDir}: StorageDirs,
	nowMs: number,
): Promise<StorageUsage>
{
	const projectsDir = join(claudeDir, "projects");
	// One tree at a time, so a measure never has more than WALK_CONCURRENCY reads in flight.
	const transcripts = await measureDirectory(projectsDir);
	const fileHistory = await measureDirectory(join(claudeDir, "file-history"));
	const todos = await measureDirectory(join(claudeDir, "todos"));
	const shellSnapshots = await measureDirectory(join(claudeDir, "shell-snapshots"));
	const versions = await measureDirectory(versionsDir);
	const cache = await measureDirectory(cacheDir);

	// SQLite keeps `index.db-wal` and `index.db-shm` beside the database.
	const indexBytes = sumBytes(cache, (path) => path.startsWith(join(cacheDir, "index.db")));
	const logsBytes = sumBytes(cache, (path) => dirname(path) === cacheDir && path.endsWith(".log"));
	return {
		code:
		{
			transcriptsBytes: sumBytes(transcripts),
			fileHistoryBytes: sumBytes(fileHistory),
			todosBytes: sumBytes(todos),
			shellSnapshotsBytes: sumBytes(shellSnapshots),
			sessionCount: [...transcripts.fileBytes.keys()].filter(
				(path) => dirname(dirname(path)) === projectsDir && isSessionTranscriptName(path),
			).length,
		},
		runtime:
		{
			claudeCodeBytes: sumBytes(versions),
			// A version is a file, or a symlink into the `bundles` directory beside it.
			claudeCodeVersionCount: versions.entries.filter((entry) => /^\d/.test(entry.name)).length,
		},
		app:
		{
			indexBytes,
			logsBytes,
			otherCachesBytes: sumBytes(cache) - indexBytes - logsBytes,
		},
		incomplete: [transcripts, fileHistory, todos, shellSnapshots, versions, cache].some(
			(measure) => measure.incomplete,
		),
		computedAt: nowMs,
	};
}

/** Keeps the last measure for ten minutes: a walk stats every file Claude Code has written. */
export class StorageUsageReader
{
	private latest: StorageUsage | undefined;
	private running: Promise<StorageUsage> | undefined;

	constructor(private readonly dirs: StorageDirs)
	{
	}

	/** `refresh` measures again however new the last measure is. Calls that arrive during a walk share its result. */
	async read(refresh: boolean, nowMs: number): Promise<StorageUsage>
	{
		if (!refresh && this.latest !== undefined && nowMs - this.latest.computedAt < FRESH_MS) return this.latest;
		this.running ??= measureStorage(this.dirs, nowMs).finally(() =>
		{
			this.running = undefined;
		});
		this.latest = await this.running;
		return this.latest;
	}
}

/** The user's own storage, for as long as the server runs. */
export const storageUsageReader = new StorageUsageReader(
	{
		claudeDir: defaultClaudeDir(),
		versionsDir: join(homedir(), ".local", "share", "claude", "versions"),
		cacheDir: getCacheDir(),
	},
);
