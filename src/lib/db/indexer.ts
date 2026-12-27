import {lstat, readdir, readFile, realpath, stat} from "node:fs/promises";
import {createReadStream, existsSync, readdirSync, realpathSync, type Stats} from "node:fs";
import {join, basename, dirname, extname, isAbsolute, relative, resolve, sep} from "node:path";
import {canonicalPath} from "../canonical-path";
import {yieldToEventLoop} from "../cooperative-queue";
import {createLineReader} from "../line-reader";
import {eq, isNotNull, ne, notInArray, type SQL, sql} from "drizzle-orm";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import
{
	SessionsIndexSchema,
	FileHistorySnapshotSchema,
	AttachmentRecordSchema,
	PrLinkRecordSchema,
	ForkedFromSchema,
	TaskFileSchema,
} from "../runtime-schemas";
import {encodeProjectPath, resolveProjectPath} from "../memory";
import {ActiveChainMessageCounter} from "../message-count";
import {deriveProjectDisplayName, lastEncodedSegment} from "../project-display-name";
import {normalizeGitBranch} from "../git-branch";
import {SYNTHETIC_MODEL} from "../model-name";
import
{
	FirstUserMessageCollector,
	isTitleSourceLine,
	resolveFirstPrompt,
	resolveSessionTitle,
	TitleRecordCollector,
} from "../sessions";
import {currentJsonlState, foldJsonl, IncrementalJsonlCache} from "../incremental-jsonl";
import {bridgePushedTitle} from "../bridge-pushed-title-store";
import {extractTitleFromContent} from "../markdown-utils.server";
import {listTrackedFiles} from "../git-tracked";
import {trackActivity, trackActivitySync} from "../perf/event-loop-stalls";
import {announceTranscriptIndexed} from "../awaited-transcripts";
import * as schema from "./schema";
import {ArtifactEventCollector, deleteArtifactEventsForSessions, replaceArtifactEvents} from "./artifact-index";
import {TASK_STOPPERS, unprefixedAgentId} from "../background-tasks";
import {SidechainTaskCollector} from "../sidechain-tasks";
import {isShellTool} from "../shell-tools";
import {SlowCommandCollector} from "../slow-commands";
import {readWorkflowAgentInfo} from "./workflow-agent-info";
import {deleteRoutinesForSessions, replaceRoutines} from "./routine-index";
import {RoutineCollector} from "../routines";
import {UsageCollector} from "../home-stats";
import {mapLimit} from "../map-limit";
import {unwrapPastedContent} from "../session-utils";
import {deleteUsageDailyForSessions, replaceUsageDaily} from "./usage-index";
import
{
	BridgeSessionCollector,
	backfillSessionBridgeAliases,
	deleteSessionBridgeAliases,
	replaceSessionBridgeAliases,
	sessionBridgeMetadataKey,
	sessionRemoteControlColumn,
} from "./bridge-session-index";
import
{
	deleteSessionMessages,
	hasExactlyMessageRows,
	writeSessionMessages,
	type IndexedMessage,
} from "./session-message-index";
import {isOriginlessTeammateMessage, peerOriginOf} from "../agent-message";
import {defined} from "../defined";
import {KeyedMutex} from "../keyed-mutex";
import {nonEmpty} from "../non-empty";
import {asRecord, isRecord} from "../narrow";
import {recapText} from "../recap-text";
import {typedRecordPromptText} from "../typed-record-prompt";

type IndexDb = BetterSQLite3Database<typeof schema>;

const PLAN_PATH_RE = /\.claude\/plans\/([^/]+\.md)$/;
/** System records the CLI writes once a turn has ended. */
const TURN_END_SUBTYPES: ReadonlySet<unknown> = new Set(["turn_duration", "stop_hook_summary", "away_summary"]);
const FILE_CONTENT_CACHE_PREFIX = "file-content:";
const FILE_CONTENT_CLEANUP_BATCH_SIZE = 100;
const FILE_CONTENT_STALE_CHECK_BATCH_SIZE = 1000;
export const FILE_CONTENT_SIZE_CAP_BYTES = 5 * 1024 * 1024;
const resolvedProjectsDirectories = new Map<string, string>();

interface NormalizedProjectFile
{
	project: string;
	relativeParts: string[];
}

const NON_SEARCHABLE_FILE_EXTENSIONS = new Set([
	".7z",
	".a",
	".avi",
	".avif",
	".bin",
	".bmp",
	".bz2",
	".class",
	".db",
	".dll",
	".dmg",
	".doc",
	".docx",
	".eot",
	".exe",
	".flac",
	".gif",
	".gz",
	".ico",
	".icns",
	".jar",
	".jpeg",
	".jpg",
	".m4a",
	".map",
	".mkv",
	".mov",
	".mp3",
	".mp4",
	".o",
	".ogg",
	".otf",
	".pdf",
	".png",
	".rar",
	".so",
	".sqlite",
	".sqlite3",
	".tar",
	".tiff",
	".ttf",
	".wav",
	".webm",
	".webp",
	".woff",
	".woff2",
	".xls",
	".xlsx",
	".xz",
	".zip",
]);

/** Reject known binary files and generated source maps before opening them. */
export function isFileContentIndexable(filePath: string): boolean
{
	return !NON_SEARCHABLE_FILE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

function persistProject(db: IndexDb, project: string, projectPath: string | null, updatedAt: number): void
{
	const existingProject = db
		.select(
			{
				name: schema.projects.name,
			},
		)
		.from(schema.projects)
		.where(eq(schema.projects.id, project))
		.get();
	const knownProjects = db
		.select(
			{
				id: schema.projects.id,
				name: schema.projects.name,
				projectPath: schema.projects.projectPath,
			},
		)
		.from(schema.projects)
		.where(ne(schema.projects.id, project))
		.all();
	const derivedName = deriveProjectDisplayName(project, projectPath, knownProjects);
	// Without a path the derivation is lossy, so keep an existing name that
	// carries more information than the encoded id (e.g. one resolved from a
	// since-deleted directory). Names we derived ourselves ("/" separators or
	// the legacy final token) are always safe to recompute.
	const projectName =
		projectPath ||
		!existingProject ||
		existingProject.name === lastEncodedSegment(project) ||
		existingProject.name.includes("/")
			? derivedName
			: existingProject.name;

	db.insert(schema.projects)
		.values(
			{
				id: project,
				name: projectName,
				projectPath,
				updatedAt,
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.projects.id,
				set:
				{
					name: projectName,
					projectPath,
					updatedAt,
				},
			},
		)
		.run();
}

function repairProjectDisplayNames(db: IndexDb): void
{
	const projects = db
		.select(
			{
				id: schema.projects.id,
				projectPath: schema.projects.projectPath,
				updatedAt: schema.projects.updatedAt,
			},
		)
		.from(schema.projects)
		.all();

	// Shortest ids first, so a parent project's name is repaired before the
	// worktrees and nested checkouts that derive their names from it.
	projects.sort((a, b) => a.id.length - b.id.length);
	for (const project of projects)
	{
		persistProject(db, project.id, project.projectPath, project.updatedAt);
	}
}

function fileContentCachePath(filePath: string): string
{
	// `indexed_files.path` is also consumed by transcript, plan, task, and
	// memory indexers. A namespaced key gives file content its own exact
	// ownership without letting one consumer short-circuit or delete another.
	return `${FILE_CONTENT_CACHE_PREFIX}${filePath}`;
}

export function isPathInsideFileContentRoots(filePath: string, roots: readonly string[]): boolean
{
	const normalizedPath = resolve(filePath);
	return roots.some((root) =>
	{
		const relativePath = relative(root, normalizedPath);
		return (
			relativePath === "" ||
			(relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
		);
	});
}

/**
 * The root holding `path`, found by walking its ancestors so the cost tracks depth, not root count. `roots` must hold
 * resolved paths.
 */
export function fileContentRootForPath(path: string, roots: ReadonlySet<string>): string | undefined
{
	for (let current = resolve(path); ; current = dirname(current))
	{
		if (roots.has(current)) return current;
		if (dirname(current) === current) return undefined;
	}
}

/** Resolve and cache the canonical projects root for the lifetime of the process. */
export function resolveProjectsDirectory(projectsDir: string): string
{
	const unresolvedProjectsDir = resolve(projectsDir);
	const cachedProjectsDir = resolvedProjectsDirectories.get(unresolvedProjectsDir);
	if (cachedProjectsDir) return cachedProjectsDir;

	const resolvedProjectsDir = realpathSync(unresolvedProjectsDir);
	resolvedProjectsDirectories.set(unresolvedProjectsDir, resolvedProjectsDir);
	return resolvedProjectsDir;
}

function normalizeProjectFile(filePath: string, projectsDir: string): NormalizedProjectFile | null
{
	const unresolvedProjectsDir = resolve(projectsDir);
	const resolvedProjectsDir = resolveProjectsDirectory(unresolvedProjectsDir);
	const unresolvedFilePath = resolve(filePath);
	if (!isPathInsideFileContentRoots(unresolvedFilePath, [unresolvedProjectsDir, resolvedProjectsDir]))
	{
		return null;
	}

	const resolvedFilePath = realpathSync(unresolvedFilePath);
	if (!isPathInsideFileContentRoots(resolvedFilePath, [resolvedProjectsDir])) return null;

	const relativeParts = relative(resolvedProjectsDir, resolvedFilePath).split(sep);
	const project = relativeParts[0];
	if (!project || project === ".") return null;
	return {
		project,
		relativeParts,
	};
}

function deleteFileContentRows(db: IndexDb, filePath: string): void
{
	db.transaction((transaction) =>
	{
		transaction.run(sql`DELETE FROM file_content WHERE path = ${filePath}`);
		transaction
			.delete(schema.indexedFiles)
			.where(eq(schema.indexedFiles.path, fileContentCachePath(filePath)))
			.run();
	});
}

/** Remove content-search data owned by one exact filesystem path. */
export function deleteFileContent(db: IndexDb, filePath: string): void
{
	deleteFileContentRows(db, resolve(filePath));
}

/** Index one regular text file after enforcing containment in configured roots. */
export async function indexFileContent(
	db: IndexDb,
	filePath: string,
	roots: readonly string[],
): Promise<
{
	changed: boolean;
}>
{
	const normalizedPath = resolve(filePath);
	if (!isPathInsideFileContentRoots(normalizedPath, roots))
		return {
			changed: false,
		};
	if (!isFileContentIndexable(normalizedPath))
		return {
			changed: false,
		};

	let resolvedPath: string;
	let fileStat: Awaited<ReturnType<typeof stat>>;
	try
	{
		// Do not follow symlinked entries. A link under an allowed root could
		// otherwise make the content index read a target outside that root.
		if (!(await lstat(normalizedPath)).isFile())
			return {
				changed: false,
			};
		resolvedPath = await realpath(normalizedPath);
		if (!isPathInsideFileContentRoots(resolvedPath, roots))
			return {
				changed: false,
			};
		fileStat = await stat(resolvedPath);
	}
	catch
	{
		return {
			changed: false,
		};
	}

	const cachePath = fileContentCachePath(resolvedPath);
	const existing = db.select().from(schema.indexedFiles).where(eq(schema.indexedFiles.path, cachePath)).get();
	if (existing && existing.mtimeMs === fileStat.mtimeMs && existing.sizeBytes === fileStat.size)
	{
		return {
			changed: false,
		};
	}

	if (fileStat.size > FILE_CONTENT_SIZE_CAP_BYTES)
	{
		deleteFileContentRows(db, resolvedPath);
		return {
			changed: true,
		};
	}

	let contents: Buffer;
	try
	{
		contents = await readFile(resolvedPath);
	}
	catch
	{
		return {
			changed: false,
		};
	}
	if (contents.byteLength > FILE_CONTENT_SIZE_CAP_BYTES || contents.subarray(0, 512).includes(0))
	{
		deleteFileContentRows(db, resolvedPath);
		return {
			changed: true,
		};
	}

	const indexedAt = Date.now();
	db.transaction((transaction) =>
	{
		transaction.run(sql`DELETE FROM file_content WHERE path = ${resolvedPath}`);
		transaction.run(
			sql`INSERT INTO file_content(path, content) VALUES (${resolvedPath}, ${contents.toString("utf8")})`,
		);
		transaction
			.insert(schema.indexedFiles)
			.values(
				{
					path: cachePath,
					mtimeMs: fileStat.mtimeMs,
					sizeBytes: fileStat.size,
					indexedAt,
				},
			)
			.onConflictDoUpdate(
				{
					target: schema.indexedFiles.path,
					set:
					{
						mtimeMs: fileStat.mtimeMs,
						sizeBytes: fileStat.size,
						indexedAt,
					},
				},
			)
			.run();
	});

	return {
		changed: true,
	};
}

function pathContainsIgnoredDirectory(path: string, ignoredDirNames: ReadonlySet<string>): boolean
{
	return path.split(sep).some((segment) => ignoredDirNames.has(segment));
}

/**
 * The indexed paths that no root holds any more, or that `isCurrent` rejects. The index holds tens of thousands of
 * paths, so they are checked in chunks with an event-loop turn between them.
 */
export async function findStaleFileContentPaths(
	indexedPaths: readonly string[],
	roots: ReadonlySet<string>,
	isCurrent: (path: string) => boolean,
	signal?: AbortSignal,
): Promise<string[]>
{
	const stalePaths: string[] = [];
	for (let offset = 0; offset < indexedPaths.length; offset += FILE_CONTENT_STALE_CHECK_BATCH_SIZE)
	{
		signal?.throwIfAborted();
		const batch = indexedPaths.slice(offset, offset + FILE_CONTENT_STALE_CHECK_BATCH_SIZE);
		trackActivitySync("file-content stale paths", () =>
		{
			for (const path of batch)
			{
				if (fileContentRootForPath(path, roots) === undefined || !isCurrent(path)) stalePaths.push(path);
			}
		});
		await yieldToEventLoop();
	}
	return stalePaths;
}

/** Index the tracked files under `roots`, leaving every other row alone, and report which files were found. */
export async function indexFileContentRoots(
	db: IndexDb,
	roots: readonly string[],
	ignoredDirNames: ReadonlySet<string>,
	signal?: AbortSignal,
): Promise<
{
	discoveredPaths: Set<string>;
	/** False when a root's tracked files could not be listed. */
	scanComplete: boolean;
}>
{
	const discoveredPaths = new Set<string>();
	let scanComplete = true;
	const cachedFiles = db.all<
	{
		path: string;
		mtime_ms: number;
		size_bytes: number;
	}>(sql`SELECT path, mtime_ms, size_bytes FROM indexed_files WHERE path LIKE ${`${FILE_CONTENT_CACHE_PREFIX}%`}`);
	const cachedMetadataByPath = new Map(
		cachedFiles.map((file) => [
			file.path.slice(FILE_CONTENT_CACHE_PREFIX.length),
			{
				mtimeMs: file.mtime_ms,
				sizeBytes: file.size_bytes,
			},
		]),
	);

	for (const root of roots)
	{
		if (pathContainsIgnoredDirectory(root, ignoredDirNames)) continue;

		let trackedPaths: string[];
		try
		{
			trackedPaths = await listTrackedFiles(root);
		}
		catch
		{
			scanComplete = false;
			continue;
		}

		for (const trackedPath of trackedPaths)
		{
			signal?.throwIfAborted();
			if (
				pathContainsIgnoredDirectory(relative(root, trackedPath), ignoredDirNames) ||
				!isFileContentIndexable(trackedPath)
			)
			{
				continue;
			}

			const resolvedPath = resolve(trackedPath);
			try
			{
				const fileStat = await stat(trackedPath);
				discoveredPaths.add(resolvedPath);
				const cachedMetadata = cachedMetadataByPath.get(resolvedPath);
				if (cachedMetadata?.mtimeMs === fileStat.mtimeMs && cachedMetadata.sizeBytes === fileStat.size)
				{
					continue;
				}
			}
			catch
			{
				continue;
			}
			await trackActivity(`file-content scan ${trackedPath}`, async () =>
				indexFileContent(db, trackedPath, roots),
			);
		}
	}

	return {
		discoveredPaths,
		scanComplete,
	};
}

/** Discover configured roots once at startup and reconcile their FTS rows. */
export async function scanFileContentRoots(
	db: IndexDb,
	roots: readonly string[],
	ignoredDirNames: ReadonlySet<string>,
	signal?: AbortSignal,
): Promise<void>
{
	const {discoveredPaths, scanComplete} = await indexFileContentRoots(db, roots, ignoredDirNames, signal);
	const indexedPaths = trackActivitySync("file-content indexed paths", () =>
		db
			.all<
			{
				path: string;
			}>(sql`SELECT path FROM file_content`)
			.map((indexedPath) => indexedPath.path),
	);
	const stalePaths = await findStaleFileContentPaths(
		indexedPaths,
		new Set(roots.map((root) => resolve(root))),
		(path) => !scanComplete || discoveredPaths.has(path),
		signal,
	);
	for (let offset = 0; offset < stalePaths.length; offset += FILE_CONTENT_CLEANUP_BATCH_SIZE)
	{
		signal?.throwIfAborted();
		const batch = stalePaths.slice(offset, offset + FILE_CONTENT_CLEANUP_BATCH_SIZE);
		db.transaction((transaction) =>
		{
			for (const stalePath of batch)
			{
				transaction.run(sql`DELETE FROM file_content WHERE path = ${stalePath}`);
				transaction
					.delete(schema.indexedFiles)
					.where(eq(schema.indexedFiles.path, fileContentCachePath(stalePath)))
					.run();
			}
		});
		await yieldToEventLoop();
	}
}

/** The primary transcripts on disk across every project folder. */
interface TranscriptsOnDisk
{
	paths: Set<string>;
	sessionIds: Set<string>;
}

/** Lists each project folder once. Null when a folder can't be read, as then no transcript is known to be gone. */
async function listTranscriptsOnDisk(
	projectsDir: string,
	readDirectory: ReadDirectory = readdir,
): Promise<TranscriptsOnDisk | null>
{
	const paths = new Set<string>();
	try
	{
		for (const project of await readDirectory(projectsDir))
		{
			const projectPath = join(projectsDir, project);
			if (!(await stat(projectPath)).isDirectory()) continue;
			for (const file of await readDirectory(projectPath))
			{
				if (file.endsWith(".jsonl")) paths.add(join(projectPath, file));
			}
		}
	}
	catch
	{
		return null;
	}
	return {
		paths,
		sessionIds: new Set(Array.from(paths, (path) => basename(path, ".jsonl"))),
	};
}

/**
 * Index the sessions a project's sessions-index.json names. Claude Code leaves entries there for transcripts it has
 * deleted; skip those by the rule pruneDeletedSessions deletes by, or they would be listed until a full scan ends.
 */
export async function indexSessionsIndex(
	db: IndexDb,
	projectDir: string,
	project: string,
	getTranscriptsOnDisk = async () => listTranscriptsOnDisk(dirname(projectDir)),
): Promise<void>
{
	const indexPath = join(projectDir, "sessions-index.json");
	let fileStat: Awaited<ReturnType<typeof stat>>;
	try
	{
		fileStat = await stat(indexPath);
	}
	catch
	{
		return;
	}

	const existing = db.select().from(schema.indexedFiles).where(eq(schema.indexedFiles.path, indexPath)).get();
	if (existing && existing.mtimeMs === fileStat.mtimeMs) return;

	let raw: string;
	try
	{
		raw = await readFile(indexPath, "utf-8");
	}
	catch
	{
		return;
	}

	let parsed: unknown;
	try
	{
		parsed = JSON.parse(raw);
	}
	catch
	{
		return;
	}

	const result = SessionsIndexSchema.safeParse(parsed);
	if (!result.success) return;

	// A session started in a subdirectory can be listed first; prefer the cwd that encodes to this project's id.
	const entryPaths = result.data.entries.flatMap((entry) => (entry.projectPath ? [entry.projectPath] : []));
	const projectPath =
		entryPaths.find((entryPath) => encodeProjectPath(entryPath) === project) ?? entryPaths[0] ?? null;

	persistProject(db, project, projectPath, fileStat.mtimeMs);

	const onDisk = await getTranscriptsOnDisk();

	// Upsert sessions
	for (const entry of result.data.entries)
	{
		if (onDisk && !onDisk.paths.has(entry.fullPath) && !onDisk.sessionIds.has(entry.sessionId)) continue;

		const fp = await resolveFirstPrompt(entry.firstPrompt, entry.fullPath);
		const summ = entry.summary;
		const branch = normalizeGitBranch(entry.gitBranch);
		const entryProjectPath = entry.projectPath;
		const sidechain = entry.isSidechain;
		// Transcript-derived titles (custom, then ai) outrank anything
		// sessions-index.json knows; the coalesce below keeps them on rewrite.
		const title = resolveSessionTitle(
			{
				summary: summ,
				firstPrompt: fp ?? undefined,
				sessionId: entry.sessionId,
			},
		);
		const createdAt = entry.created ? new Date(entry.created).getTime() : entry.fileMtime;

		db.insert(schema.sessions)
			.values(
				{
					id: entry.sessionId,
					projectId: project,
					title,
					firstPrompt: fp?.text ?? null,
					summary: summ ?? null,
					customTitle: null,
					aiTitle: null,
					// sessions-index.json counts messages with Claude Code's own
					// definition, which disagrees with ours (see message-count.ts).
					// indexJsonlFile owns message_count; a fresh row starts at 0 until
					// the transcript itself is indexed.
					messageCount: 0,
					gitBranch: branch,
					cwd: entryProjectPath ?? null,
					isSidechain: sidechain ? 1 : 0,
					createdAt,
					mtimeMs: entry.fileMtime,
					filePath: entry.fullPath,
				},
			)
			.onConflictDoUpdate(
				{
					target: schema.sessions.id,
					set:
					{
						// Mirrors resolveSessionTitle, with the transcript's indexed bridge record standing in for `bridged`
						// and a custom title pushed to claude.ai/code lifting it, as in TitleRecordCollector.finish.
						title: sql<string>`CASE WHEN ${sessionRemoteControlColumn}
						AND ${schema.sessions.customTitle} IS NOT ${bridgePushedTitle(entry.sessionId)}
						THEN coalesce(${schema.sessions.aiTitle}, ${schema.sessions.customTitle}, ${title})
						ELSE coalesce(${schema.sessions.customTitle}, ${schema.sessions.aiTitle}, ${title}) END`,
						firstPrompt: fp?.text ?? null,
						summary: summ ?? null,
						gitBranch: branch,
						cwd: entryProjectPath ?? null,
						isSidechain: sidechain ? 1 : 0,
						// indexJsonlFile owns mtime_ms once the row exists, dating it by the transcript's last record.
					},
				},
			)
			.run();
		// The row names the transcript's file, so it can be read from here on; its length isn't known yet.
		announceTranscriptIndexed(entry.sessionId, 0);
	}

	// Update indexed_files
	db.insert(schema.indexedFiles)
		.values(
			{
				path: indexPath,
				mtimeMs: fileStat.mtimeMs,
				sizeBytes: fileStat.size,
				indexedAt: Date.now(),
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.indexedFiles.path,
				set:
				{
					mtimeMs: fileStat.mtimeMs,
					sizeBytes: fileStat.size,
					indexedAt: Date.now(),
				},
			},
		)
		.run();
}

/** Agent → subagent links found in a transcript, applied to the subagents table by applySubagentLinks. */
interface SubagentLink
{
	agentId: string;
	description: string | null;
}

/** Pairs each Agent tool_use with the tool_result that names the subagent it started. */
class SubagentLinkCollector
{
	private readonly toolCallDescriptions = new Map<string, string>();
	readonly links: SubagentLink[] = [];

	add(record: unknown): void
	{
		const content = asRecord(asRecord(record)?.["message"])?.["content"];
		if (!Array.isArray(content)) return;

		for (const block of content)
		{
			if (!isRecord(block)) continue;
			const id = stringField(block, "id");
			const toolUseId = stringField(block, "tool_use_id");

			// Track Agent tool_use calls by their id + description
			if (block["type"] === "tool_use" && block["name"] === "Agent" && id)
			{
				this.toolCallDescriptions.set(id, stringField(block["input"], "description") ?? "");
			}

			// Extract agentId from tool_result
			if (block["type"] === "tool_result" && toolUseId && this.toolCallDescriptions.has(toolUseId))
			{
				let resultText = "";
				const resultContent = block["content"];
				if (typeof resultContent === "string")
				{
					resultText = resultContent;
				}
				else if (Array.isArray(resultContent))
				{
					resultText = resultContent
						.flatMap((b: unknown) =>
							isRecord(b) && b["type"] === "text" ? (stringField(b, "text") ?? []) : [],
						)
						.join(" ");
				}
				const match = AGENT_ID_RE.exec(resultText);
				if (match?.[1])
				{
					this.links.push(
						{
							agentId: `agent-${match[1]}`,
							description: nonEmpty(this.toolCallDescriptions.get(toolUseId)) ?? null,
						},
					);
				}
			}
		}
	}
}

function applySubagentLinks(db: IndexDb, links: readonly SubagentLink[], parentAgentId: string | null): void
{
	if (links.length === 0) return;
	const descriptions = new Map<string, string | null>();
	for (const {agentId, description} of links)
	{
		descriptions.set(agentId, description ?? descriptions.get(agentId) ?? null);
	}
	// One statement for all links, writing only the rows that differ: every append to a transcript passes every link in
	// it, thousands in a long session, and a subagent indexed since the last pass may still lack its own.
	// COALESCE keeps existing parentAgentId so the root-session
	// pass doesn't overwrite nested parent links.
	db.run(sql`
		UPDATE subagents
		SET parent_agent_id = COALESCE(parent_agent_id, ${parentAgentId}),
			description = COALESCE(link.description, subagents.description)
		FROM (
			SELECT value ->> 0 AS agent_id, value ->> 1 AS description
			FROM json_each(${JSON.stringify([...descriptions])})
		) AS link
		WHERE subagents.id = link.agent_id
			AND (
				(parent_agent_id IS NULL AND ${parentAgentId} IS NOT NULL)
				OR (link.description IS NOT NULL AND link.description IS NOT subagents.description)
			)
	`);
}

/** Upstream `dT`'s cap on a described row's message, in UTF-16 units. */
const RECAP_MAX = 500;

/**
 * An away summary as a described row's message: drops the CLI's "(disable recaps in /config)" nudge, collapses
 * whitespace (upstream `cL`), and caps at 500 units plus "…" without splitting a surrogate pair (upstream `dT`).
 */
function normalizeRecap(text: string): string | null
{
	const collapsed = text
		.replace(/\s*\(disable recaps in \/config\)\s*$/, "")
		.replace(/[\u2028\u2029]/g, "\n")
		.replace(/\s+/g, " ")
		.trim();
	if (collapsed === "") return null;
	if (collapsed.length <= RECAP_MAX) return collapsed;
	const cut = (collapsed.charCodeAt(RECAP_MAX - 1) & 0xfc00) === 0xd800 ? RECAP_MAX - 1 : RECAP_MAX;
	return collapsed.slice(0, cut) + "…";
}

/** Everything indexJsonlFile derives from a session transcript, folded one line at a time. */
class SessionIndexState
{
	readonly bridgeSessions = new BridgeSessionCollector();
	readonly planFilenames = new Set<string>();
	readonly titleRecords = new TitleRecordCollector();
	latestPrLink:
	{
		prNumber: number;
		prUrl: string;
		prRepository: string;
	} | null = null;
	forkedFromSessionId: string | null = null;
	/** The parent's message the fork was made at: the last one copied from it. */
	forkedFromMessageUuid: string | null = null;
	lastSessionCwd: string | undefined;
	anchoredSessionCwd: string | undefined;
	sessionGitBranch: string | null = null;
	/** The newest record `timestamp`: the CLI touches a waiting session's file without appending, so mtime overstates activity. */
	lastRecordAt: number | null = null;
	/** The newest record that ends a turn: turn_duration, a stop-hook summary or an away summary. */
	lastTurnEndAt: number | null = null;
	/** When the main thread's newest non-meta user or assistant record is an API error message (upstream's row error), else null. */
	erroredAt: number | null = null;
	/** Task ids (or teammate names) each pending `TASK_STOPPERS` call targets, by tool_use id. */
	readonly pendingStops = new Map<string, string>();
	/** Task ids and teammate names a successful `TASK_STOPPERS` call stopped. */
	readonly stoppedTaskIds = new Set<string>();
	readonly mcpToolNames = new Set<string>();
	readonly artifactEvents = new ArtifactEventCollector();
	readonly routines = new RoutineCollector();
	readonly usage = new UsageCollector();
	readonly firstPrompt = new FirstUserMessageCollector();
	/** The newest prompt the user typed, on one line and capped at 500 characters plus an ellipsis (`recapText`). */
	lastUserMessage: string | null = null;
	/** The CLI's newest away summary written after the last typed prompt (upstream's postTurnSummary stand-in), normalised; null once a newer prompt arrives. */
	recap: string | null = null;
	readonly subagentLinks = new SubagentLinkCollector();
	readonly indexedMessages: IndexedMessage[] = [];
	/** Messages on the active chain: an append can abandon an earlier branch, so this resolves at persist time. */
	readonly messages = new ActiveChainMessageCounter();
	/** How many of `indexedMessages` the last persist left in session_messages. */
	persistedMessages = 0;
	/** How many message_content rows the last persist left for this session. */
	persistedContentRows = 0;

	constructor(
		readonly sessionId: string,
		readonly project: string,
	)
	{
	}

	/** Track `TASK_STOPPERS` calls, keeping the targets of the ones that succeeded. */
	private collectStops(obj: Record<string, unknown>): void
	{
		const content = asRecord(obj["message"])?.["content"];
		if (!Array.isArray(content)) return;
		for (const block of content)
		{
			if (!isRecord(block)) continue;
			const name = stringField(block, "name");
			if (block["type"] === "tool_use" && name !== null && TASK_STOPPERS.has(name))
			{
				const input = asRecord(block["input"]);
				const target = stringField(input, "task_id") ?? stringField(input, "shell_id");
				const id = stringField(block, "id");
				if (target !== null && id !== null) this.pendingStops.set(id, target);
			}
			else if (block["type"] === "tool_result")
			{
				const id = stringField(block, "tool_use_id");
				const target = id === null ? undefined : this.pendingStops.get(id);
				if (id === null || target === undefined) continue;
				this.pendingStops.delete(id);
				if (block["is_error"] !== true) this.stoppedTaskIds.add(target);
			}
		}
	}

	add(line: string): void
	{
		this.firstPrompt.add(line);

		if (line.includes("file-history-snapshot"))
		{
			try
			{
				const parsed: unknown = JSON.parse(line);
				const result = FileHistorySnapshotSchema.safeParse(parsed);
				if (result.success)
				{
					for (const key of Object.keys(result.data.snapshot.trackedFileBackups))
					{
						const match = PLAN_PATH_RE.exec(key);
						if (match?.[1]) this.planFilenames.add(match[1]);
					}
				}
			}
			catch
			{
				// skip
			}
		}

		// plan_mode attachments link a session to its plan file even before
		// the plan is edited (file-history-snapshot only fires after edits).
		if (line.includes('"plan_mode"'))
		{
			try
			{
				const parsed: unknown = JSON.parse(line);
				const result = AttachmentRecordSchema.safeParse(parsed);
				if (result.success && result.data.attachment.type === "plan_mode")
				{
					const planPath = result.data.attachment.planFilePath;
					if (planPath)
					{
						const match = PLAN_PATH_RE.exec(planPath);
						if (match?.[1]) this.planFilenames.add(match[1]);
					}
				}
			}
			catch
			{
				// skip
			}
		}

		if (line.includes('"cwd"'))
		{
			try
			{
				const cwd = stringField(JSON.parse(line), "cwd");
				if (cwd !== null)
				{
					this.lastSessionCwd = cwd;
					if (encodeProjectPath(cwd) === this.project)
					{
						this.anchoredSessionCwd = cwd;
					}
				}
			}
			catch
			{
				// skip
			}
		}

		// Extract gitBranch from early lines. Detached-HEAD lines normalize to
		// null, so keep scanning until a real branch name appears (if any).
		if (!this.sessionGitBranch && line.includes('"gitBranch"'))
		{
			try
			{
				const gitBranch = stringField(JSON.parse(line), "gitBranch");
				if (gitBranch !== null)
				{
					this.sessionGitBranch = normalizeGitBranch(gitBranch);
				}
			}
			catch
			{
				// skip
			}
		}

		// Latest wins: a session that opened a second PR links to the newer one.
		if (line.includes('"pr-link"'))
		{
			try
			{
				const result = PrLinkRecordSchema.safeParse(JSON.parse(line));
				if (result.success) this.latestPrLink = result.data;
			}
			catch
			{
				// skip
			}
		}

		// Every record copied from the parent names it and its own uuid there, so the first record gives the parent
		// and the parent's last one gives the fork point.
		if (line.includes('"forkedFrom"'))
		{
			try
			{
				const result = ForkedFromSchema.safeParse(asRecord(JSON.parse(line))?.["forkedFrom"]);
				if (result.success)
				{
					const parentId = typeof result.data === "string" ? result.data : result.data.sessionId;
					this.forkedFromSessionId ??= parentId;
					if (
						parentId === this.forkedFromSessionId &&
						typeof result.data !== "string" &&
						result.data.messageUuid !== undefined
					)
					{
						this.forkedFromMessageUuid = result.data.messageUuid;
					}
				}
			}
			catch
			{
				// skip
			}
		}

		if (isTitleSourceLine(line))
		{
			try
			{
				this.titleRecords.add(JSON.parse(line));
			}
			catch
			{
				// skip
			}
		}

		let obj: unknown;
		try
		{
			obj = JSON.parse(line);
		}
		catch
		{
			return; // skip malformed lines
		}
		if (!isRecord(obj)) return;
		const type = obj["type"];
		if (type === "bridge-session") this.bridgeSessions.add(obj, this.sessionId);
		const timestamp = obj["timestamp"];
		if ((type === "user" || type === "assistant") && obj["isSidechain"] !== true && obj["isMeta"] !== true)
		{
			this.erroredAt =
				type === "assistant" && obj["isApiErrorMessage"] === true && typeof timestamp === "string"
					? Date.parse(timestamp)
					: null;
		}
		if (typeof timestamp === "string")
		{
			const recordAt = Date.parse(timestamp);
			if (recordAt > (this.lastRecordAt ?? -Infinity)) this.lastRecordAt = recordAt;
			if (
				type === "system" &&
				TURN_END_SUBTYPES.has(obj["subtype"]) &&
				recordAt > (this.lastTurnEndAt ?? -Infinity)
			)
			{
				this.lastTurnEndAt = recordAt;
			}
		}

		try
		{
			this.subagentLinks.add(obj);
		}
		catch
		{
			// malformed content blocks
		}
		this.collectStops(obj);

		// Extract text content for FTS indexing
		try
		{
			this.messages.add(obj);
			this.artifactEvents.add(obj);
			this.routines.add(obj);
			this.usage.add(obj);
			if (
				type === "system" &&
				obj["subtype"] === "away_summary" &&
				obj["isSidechain"] !== true &&
				typeof obj["content"] === "string"
			)
			{
				this.recap = normalizeRecap(obj["content"]);
			}
			if (type === "user" || type === "assistant")
			{
				const content = asRecord(obj["message"])?.["content"];
				const messageText: string[] = [];
				const userText = (text: string) => (type === "user" ? unwrapPastedContent(text) : text);
				if (typeof content === "string")
				{
					messageText.push(userText(content));
				}
				else if (Array.isArray(content))
				{
					for (const block of content)
					{
						if (!isRecord(block)) continue;
						const text = stringField(block, "text");
						const name = stringField(block, "name");
						if (block["type"] === "text" && text !== null)
						{
							messageText.push(userText(text));
						}
						else if (block["type"] === "tool_use" && name?.startsWith("mcp__"))
						{
							this.mcpToolNames.add(name);
						}
					}
				}
				const substantiveText = messageText.join("\n").trim();
				const prompt = typedRecordPromptText(obj);
				if (prompt !== null)
				{
					// An origin-less teammate message starts a turn, so it ends the recap, but the user didn't send it.
					if (
						!isOriginlessTeammateMessage(
							substantiveText,
							{
								peerOrigin: peerOriginOf(obj["origin"]),
								humanOrigin: asRecord(obj["origin"])?.["kind"] === "human",
							},
						)
					)
						this.lastUserMessage = recapText(prompt) ?? null;
					this.recap = null;
				}
				this.indexedMessages.push(
					{
						sessionId: this.sessionId,
						messageIndex: this.indexedMessages.length,
						role: type,
						text: substantiveText === "" ? null : substantiveText,
					},
				);
			}
		}
		catch
		{
			// skip malformed lines
		}
	}
}

/** Per-file parse state the watcher keeps for live transcripts, so an append re-reads only the new lines. */
export type JsonlIndexCache = IncrementalJsonlCache<SessionIndexState>;

/** Each entry holds a whole transcript's parse state; a handful covers the sessions being written right now. */
const JSONL_INDEX_CACHE_ENTRIES = 8;

export function createJsonlIndexCache(): JsonlIndexCache
{
	return new IncrementalJsonlCache(JSONL_INDEX_CACHE_ENTRIES);
}

/** The cache the watcher and the hook dispatcher share for the transcripts being written right now. */
export const liveJsonlIndexCache = createJsonlIndexCache();

export interface IndexJsonlOptions
{
	/** Resume from, and keep, the file's parse state here instead of reading the whole transcript. */
	cache?: JsonlIndexCache;
}

export async function indexJsonlFile(
	db: IndexDb,
	filePath: string,
	project: string,
	options: IndexJsonlOptions = {},
): Promise<
{
	linkedPlans: string[];
}>
{
	const {linkedPlans} = await indexJsonlFileWithLinks(db, filePath, project, options);
	return {
		linkedPlans,
	};
}

/** indexJsonlFile, plus the subagent links of the transcript when they are known without another read. */
async function indexJsonlFileWithLinks(
	db: IndexDb,
	reportedFilePath: string,
	project: string,
	{cache}: IndexJsonlOptions,
): Promise<
{
	linkedPlans: string[];
	subagentLinks?: readonly SubagentLink[];
}>
{
	// One transcript keeps one indexed_files row, cache entry and sessions.filePath
	// whether it was reached through a symlinked ~/.claude or its real path.
	const filePath = canonicalPath(reportedFilePath);
	let fileStat: Stats;
	try
	{
		fileStat = await stat(filePath);
	}
	catch
	{
		return {
			linkedPlans: [],
		};
	}

	const sessionId = basename(filePath, ".jsonl");
	const existing = db.select().from(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).get();
	if (existing && existing.mtimeMs === fileStat.mtimeMs)
	{
		// Only trust the mtime skip when the session row actually exists; a
		// stale indexed_files row must not leave a re-inserted session at
		// messageCount 0 forever.
		const sessionRow = db
			.select(
				{
					id: schema.sessions.id,
					filePath: schema.sessions.filePath,
					bridgeMetadataKey: schema.metadata.key,
				},
			)
			.from(schema.sessions)
			.leftJoin(schema.metadata, eq(schema.metadata.key, sessionBridgeMetadataKey(sessionId)))
			.where(eq(schema.sessions.id, sessionId))
			.get();
		if (sessionRow)
		{
			if (sessionRow.filePath === filePath && sessionRow.bridgeMetadataKey === null)
			{
				await backfillSessionBridgeAliases(db, filePath, sessionId);
			}
			const current =
				cache === undefined ? undefined : await currentJsonlState(cache, filePath).catch(() => undefined);
			return current?.project === project
				?
					{
						linkedPlans: [],
						subagentLinks: current.subagentLinks.links,
					}
				:
					{
						linkedPlans: [],
					};
		}
	}

	const parseAndPersist = async () =>
	{
		if (cache !== undefined && cache.get(filePath)?.state.project !== project) cache.delete(filePath);
		const state = await foldJsonl(
			filePath,
			{
				create: () => new SessionIndexState(sessionId, project),
				add: (folded, line) =>
				{
					folded.add(line);
				},
			},
			cache,
		);
		const linkedPlans = await sessionPersists.run(sessionId, async () =>
			persistSessionIndexState(db, filePath, project, fileStat, state),
		);
		return {
			linkedPlans,
			subagentLinks: state.subagentLinks.links,
		};
	};
	return cache === undefined ? parseAndPersist() : cache.exclusive(filePath, parseAndPersist);
}

/**
 * One persist per session at a time: it yields between message batches, and the scan, the watcher and the hook
 * dispatcher can all index a session at once. Keyed by session id, not path, because a session that moved project has
 * two paths and one set of rows.
 */
const sessionPersists = new KeyedMutex();

async function persistSessionIndexState(
	db: IndexDb,
	filePath: string,
	project: string,
	fileStat: Stats,
	state: SessionIndexState,
): Promise<string[]>
{
	const {sessionId} = state;
	const {customTitle, aiTitle, bridged} = await state.titleRecords.finish(filePath);
	const sessionCwd = state.anchoredSessionCwd ?? state.lastSessionCwd;
	const {latestPrLink, forkedFromSessionId, forkedFromMessageUuid, sessionGitBranch} = state;
	const messageCount = await state.messages.count();
	// sessions.mtime_ms is the activity time every list sorts and stamps by.
	const activityAt = state.lastRecordAt ?? fileStat.mtimeMs;
	// The directory encoding is lossy (dots become dashes), so a recorded cwd that
	// encodes to this project is the exact path; probing the filesystem is a fallback.
	const projectPath = state.anchoredSessionCwd ?? (await resolveProjectPath(project));

	// Structured message rows and their per-message search rows. Role and order are retained here so
	// consumers never need to tail the JSONL to recover the latest substantive assistant response.
	// A resumed state starts after the rows it already wrote, as long as nothing else replaced them.
	const {indexedMessages, persistedMessages} = state;
	const resumed =
		persistedMessages > 0 &&
		hasExactlyMessageRows(
			db,
			sessionId,
			{
				messages: persistedMessages,
				content: state.persistedContentRows,
			},
		);
	const finishMessages = await writeSessionMessages(
		db,
		sessionId,
		indexedMessages,
		resumed ? persistedMessages : null,
	);

	// Nothing below awaits, so readers see the session's row, its last messages and its indexed_files row change together.
	finishMessages();
	state.persistedMessages = indexedMessages.length;
	state.persistedContentRows = indexedMessages.filter((message) => message.text !== null).length;

	// Upsert plan links, keeping the ones this pass added: a re-parse after an append must not re-announce old links.
	const newlyLinkedPlans: string[] = [];
	for (const planFilename of state.planFilenames)
	{
		const {changes} = db
			.insert(schema.planSessions)
			.values(
				{
					planFilename,
					sessionId,
					projectId: project,
				},
			)
			.onConflictDoNothing()
			.run();
		if (changes > 0) newlyLinkedPlans.push(planFilename);
	}

	const existingSession = db.select().from(schema.sessions).where(eq(schema.sessions.id, sessionId)).get();
	const firstPrompt = state.firstPrompt.result();
	persistProject(db, project, projectPath, fileStat.mtimeMs);
	if (existingSession)
	{
		const updates: Record<string, unknown> =
		{
			mtimeMs: activityAt,
			messageCount,
			turnEndedAt: state.lastTurnEndAt,
			erroredAt: state.erroredAt,
			stoppedTaskIdsJson: JSON.stringify([...state.stoppedTaskIds]),
		};
		updates["filePath"] = filePath;
		updates["projectId"] = project;
		updates["firstPrompt"] = firstPrompt?.text ?? null;
		updates["lastUserMessage"] = state.lastUserMessage;
		updates["recap"] = state.recap;
		updates["customTitle"] = customTitle ?? null;
		updates["aiTitle"] = aiTitle ?? null;
		updates["prNumber"] = latestPrLink?.prNumber ?? null;
		updates["prUrl"] = latestPrLink?.prUrl ?? null;
		updates["prRepository"] = latestPrLink?.prRepository ?? null;
		updates["forkedFromSessionId"] = forkedFromSessionId;
		updates["forkedFromMessageUuid"] = forkedFromMessageUuid;
		updates["title"] = resolveSessionTitle(
			{
				customTitle,
				aiTitle,
				bridged,
				summary: existingSession.summary ?? undefined,
				firstPrompt: firstPrompt ?? undefined,
				sessionId,
			},
		);
		if (sessionCwd)
		{
			updates["cwd"] = sessionCwd;
		}
		if (sessionGitBranch)
		{
			updates["gitBranch"] = sessionGitBranch;
		}
		db.update(schema.sessions).set(updates).where(eq(schema.sessions.id, sessionId)).run();
	}
	else
	{
		const title = resolveSessionTitle(
			{
				customTitle,
				aiTitle,
				bridged,
				firstPrompt: firstPrompt ?? undefined,
				sessionId,
			},
		);

		db.insert(schema.sessions)
			.values(
				{
					id: sessionId,
					projectId: project,
					title,
					firstPrompt: firstPrompt?.text ?? null,
					lastUserMessage: state.lastUserMessage,
					recap: state.recap,
					summary: null,
					customTitle: customTitle ?? null,
					aiTitle: aiTitle ?? null,
					prNumber: latestPrLink?.prNumber ?? null,
					prUrl: latestPrLink?.prUrl ?? null,
					prRepository: latestPrLink?.prRepository ?? null,
					forkedFromSessionId,
					forkedFromMessageUuid,
					messageCount,
					gitBranch: sessionGitBranch,
					cwd: sessionCwd ?? null,
					isSidechain: 0,
					createdAt: fileStat.birthtimeMs,
					mtimeMs: activityAt,
					filePath,
					turnEndedAt: state.lastTurnEndAt,
					erroredAt: state.erroredAt,
					stoppedTaskIdsJson: JSON.stringify([...state.stoppedTaskIds]),
				},
			)
			.run();
	}

	db.transaction((transaction) =>
	{
		transaction.delete(schema.sessionMcpTools).where(eq(schema.sessionMcpTools.sessionId, sessionId)).run();
		if (state.mcpToolNames.size > 0)
		{
			transaction
				.insert(schema.sessionMcpTools)
				.values(
					Array.from(state.mcpToolNames, (toolName) => (
					{
						sessionId,
						toolName,
					})),
				)
				.run();
		}
	});

	replaceArtifactEvents(
		db,
		{
			filePath,
			sessionId,
			projectId: project,
			isSubagent: false,
		},
		state.artifactEvents.events(),
	);
	replaceRoutines(
		db,
		{
			filePath,
			sessionId,
			projectId: project,
		},
		state.routines.routines(),
	);
	replaceUsageDaily(
		db,
		{
			filePath,
			sessionId,
		},
		state.usage.rows(),
	);
	replaceSessionBridgeAliases(db, sessionId, state.bridgeSessions);

	// Update indexed_files
	db.insert(schema.indexedFiles)
		.values(
			{
				path: filePath,
				mtimeMs: fileStat.mtimeMs,
				sizeBytes: fileStat.size,
				indexedAt: Date.now(),
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.indexedFiles.path,
				set:
				{
					mtimeMs: fileStat.mtimeMs,
					sizeBytes: fileStat.size,
					indexedAt: Date.now(),
				},
			},
		)
		.run();
	announceTranscriptIndexed(sessionId, fileStat.size);
	return newlyLinkedPlans;
}

/** Foreground shell calls still waiting on their result, newest last. */
class PendingCommandCollector
{
	private readonly pending = new Map<string, string>();

	add(obj: unknown): void
	{
		const content = asRecord(asRecord(obj)?.["message"])?.["content"];
		if (!Array.isArray(content)) return;
		for (const block of content)
		{
			if (!isRecord(block)) continue;
			const id = stringField(block, "id");
			const name = stringField(block, "name");
			if (block["type"] === "tool_use" && name !== null && isShellTool(name) && id !== null)
			{
				const input = asRecord(block["input"]);
				if (input?.["run_in_background"] === true) continue;
				this.pending.set(id, stringField(input, "description") ?? stringField(input, "command") ?? name);
			}
			else if (block["type"] === "tool_result")
			{
				const toolUseId = stringField(block, "tool_use_id");
				if (toolUseId !== null) this.pending.delete(toolUseId);
			}
		}
	}

	latest(): string | null
	{
		return [...this.pending.values()].at(-1) ?? null;
	}
}

/** Whether an agent's transcript ends idle: its last message is an end_turn reply that no later user record woke. */
class IdleCollector
{
	private last:
	{
		type: string;
		stopReason: string | null;
	} | null = null;

	add(obj: unknown): void
	{
		const type = stringField(obj, "type");
		if (type !== "user" && type !== "assistant") return;
		this.last =
		{
			type,
			stopReason: stringField(asRecord(obj)?.["message"], "stop_reason"),
		};
	}

	idle(): boolean
	{
		return this.last?.type === "assistant" && this.last.stopReason === "end_turn";
	}
}

const CONTAINER_TOOL_RE = /^mcp__container__(Bash|Read|Edit|Write|Grep|Glob|NotebookEdit|PowerShell)$/;

/** How many tool calls an agent has made and the newest one's name, which a running Agent row shows. */
class ToolActivityCollector
{
	toolCallCount = 0;
	latestToolName: string | null = null;

	add(obj: unknown): void
	{
		if (stringField(obj, "type") !== "assistant") return;
		const content = asRecord(asRecord(obj)?.["message"])?.["content"];
		if (!Array.isArray(content)) return;
		for (const block of content)
		{
			const name = stringField(block, "name");
			if (stringField(block, "type") !== "tool_use" || name === null) continue;
			this.toolCallCount += 1;
			this.latestToolName = CONTAINER_TOOL_RE.exec(name)?.[1] ?? name;
		}
	}
}

/** Everything indexSubagentFile derives from a subagent transcript, folded one line at a time. */
class SubagentIndexState
{
	slug: string | null = null;
	attributionAgent: string | null = null;
	resolvedModel: string | null = null;
	startedAt: string | null = null;
	finishedAt: string | null = null;
	readonly artifactEvents = new ArtifactEventCollector();
	readonly slowCommands = new SlowCommandCollector();
	readonly sidechainTasks = new SidechainTaskCollector();
	readonly pendingCommands = new PendingCommandCollector();
	readonly idleness = new IdleCollector();
	readonly toolActivity = new ToolActivityCollector();
	readonly subagentLinks = new SubagentLinkCollector();

	add(line: string): void
	{
		let obj: unknown;
		try
		{
			obj = JSON.parse(line);
		}
		catch
		{
			return;
		}
		const recordAttributionAgent = stringField(obj, "attributionAgent");
		if (recordAttributionAgent && !this.attributionAgent) this.attributionAgent = recordAttributionAgent;
		const recordSlug = stringField(obj, "slug");
		if (recordSlug && !this.slug) this.slug = recordSlug;
		const recordModel = stringField(asRecord(obj)?.["message"], "model");
		if (recordModel && recordModel !== SYNTHETIC_MODEL && !this.resolvedModel) this.resolvedModel = recordModel;
		const timestamp = stringField(obj, "timestamp");
		if (timestamp)
		{
			this.startedAt ??= timestamp;
			this.finishedAt = timestamp;
		}
		this.artifactEvents.add(obj);
		this.slowCommands.add(obj);
		this.sidechainTasks.add(obj);
		this.pendingCommands.add(obj);
		this.idleness.add(obj);
		this.toolActivity.add(obj);
		this.subagentLinks.add(obj);
	}
}

/** Per-file parse state the watcher keeps for live subagent transcripts, so an append re-reads only the new lines. */
export type SubagentIndexCache = IncrementalJsonlCache<SubagentIndexState>;

/** Subagent states are small next to a session's message rows, and a busy session runs many subagents at once. */
const SUBAGENT_INDEX_CACHE_ENTRIES = 32;

export function createSubagentIndexCache(): SubagentIndexCache
{
	return new IncrementalJsonlCache(SUBAGENT_INDEX_CACHE_ENTRIES);
}

/** The cache the watcher keeps for the subagent transcripts being written right now. */
export const liveSubagentIndexCache = createSubagentIndexCache();

/** Index one subagent transcript; true when its background tasks, pending command, idleness or tool activity changed, which open tabs show. */
export async function indexSubagentFile(
	db: IndexDb,
	filePath: string,
	sessionId: string,
	project: string,
	cache?: SubagentIndexCache,
): Promise<boolean>
{
	return (await indexSubagentFileWithLinks(db, filePath, sessionId, project, cache)).changed;
}

/** indexSubagentFile, plus the transcript's own subagent links when they are known without another read. */
async function indexSubagentFileWithLinks(
	db: IndexDb,
	filePath: string,
	sessionId: string,
	project: string,
	cache: SubagentIndexCache | undefined,
): Promise<
{
	changed: boolean;
	subagentLinks?: readonly SubagentLink[];
}>
{
	let fileStat: Awaited<ReturnType<typeof stat>>;
	try
	{
		fileStat = await stat(filePath);
	}
	catch
	{
		return {
			changed: false,
		};
	}

	const existing = db.select().from(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).get();
	if (existing && existing.mtimeMs === fileStat.mtimeMs)
	{
		const current =
			cache === undefined ? undefined : await currentJsonlState(cache, filePath).catch(() => undefined);
		return current === undefined
			?
				{
					changed: false,
				}
			:
				{
					changed: false,
					subagentLinks: current.subagentLinks.links,
				};
	}

	const parseAndPersist = async () =>
	{
		const state = await foldJsonl(
			filePath,
			{
				create: () => new SubagentIndexState(),
				add: (folded, line) =>
				{
					folded.add(line);
				},
			},
			cache,
		);
		const changed = await persistSubagentIndexState(db, filePath, sessionId, project, fileStat, state);
		return {
			changed,
			subagentLinks: state.subagentLinks.links,
		};
	};
	return cache === undefined ? parseAndPersist() : cache.exclusive(filePath, parseAndPersist);
}

async function persistSubagentIndexState(
	db: IndexDb,
	filePath: string,
	sessionId: string,
	project: string,
	fileStat: Stats,
	state: SubagentIndexState,
): Promise<boolean>
{
	const agentFilename = basename(filePath, ".jsonl");
	const metaPath = filePath.replace(/\.jsonl$/, ".meta.json");
	let agentType: string | null = null;
	let metaDescription: string | null = null;
	let requestedModel: string | null = null;
	let taskKind: string | null = null;
	let teammateName: string | null = null;
	let metaWorkflowPhase: string | null = null;
	try
	{
		const meta: unknown = JSON.parse(await readFile(metaPath, "utf-8"));
		agentType = stringField(meta, "agentType");
		metaDescription = stringField(meta, "description");
		requestedModel = stringField(meta, "model");
		taskKind = stringField(meta, "taskKind");
		teammateName = stringField(meta, "name");
		metaWorkflowPhase = stringField(meta, "workflowPhase");
	}
	catch
	{
		// no meta file
	}
	const workflow = await readWorkflowAgentInfo(
		filePath,
		{
			phase: metaWorkflowPhase,
			description: metaDescription,
		},
	);
	const description = workflow?.label ?? metaDescription;
	const workflowRunId = workflow?.runId ?? null;
	const workflowPhase = workflow?.phase ?? null;
	const workflowPhaseIndex = workflow?.phaseIndex ?? null;
	const workflowIsolation = workflow?.isolation ?? null;

	const {slug, attributionAgent, resolvedModel, startedAt, finishedAt} = state;
	const slowCommands: SlowCommandCollector = state.slowCommands;
	const slowCommandsJson = JSON.stringify(slowCommands.commands());
	const sidechainTasks: SidechainTaskCollector = state.sidechainTasks;
	const backgroundTasksJson = JSON.stringify(sidechainTasks.tasks(unprefixedAgentId(agentFilename)));
	const pendingCommand = state.pendingCommands.latest();
	const idle = state.idleness.idle();
	const {toolCallCount, latestToolName} = state.toolActivity;
	const previous = db
		.select(
			{
				backgroundTasksJson: schema.subagents.backgroundTasksJson,
				pendingCommand: schema.subagents.pendingCommand,
				idle: schema.subagents.idle,
				toolCallCount: schema.subagents.toolCallCount,
				latestToolName: schema.subagents.latestToolName,
			},
		)
		.from(schema.subagents)
		.where(eq(schema.subagents.id, agentFilename))
		.get();

	db.insert(schema.subagents)
		.values(
			{
				id: agentFilename,
				sessionId,
				projectId: project,
				agentType: agentType ?? attributionAgent,
				attributionAgent,
				slug,
				description,
				model: resolvedModel ?? requestedModel,
				startedAt,
				finishedAt,
				slowCommandsJson,
				backgroundTasksJson,
				taskKind,
				name: teammateName,
				pendingCommand,
				idle,
				toolCallCount,
				latestToolName,
				workflowRunId,
				workflowPhase,
				workflowPhaseIndex,
				workflowIsolation,
				filePath,
				mtimeMs: fileStat.mtimeMs,
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.subagents.id,
				set:
				{
					taskKind,
					name: teammateName,
					pendingCommand,
					idle,
					toolCallCount,
					latestToolName,
					projectId: project,
					agentType: agentType ?? attributionAgent,
					attributionAgent,
					slug,
					description,
					model: resolvedModel ?? requestedModel,
					startedAt,
					finishedAt,
					slowCommandsJson,
					backgroundTasksJson,
					workflowRunId,
					workflowPhase,
					workflowPhaseIndex,
					workflowIsolation,
					filePath,
					mtimeMs: fileStat.mtimeMs,
				},
			},
		)
		.run();

	const artifactEvents: ArtifactEventCollector = state.artifactEvents;
	replaceArtifactEvents(
		db,
		{
			filePath,
			sessionId,
			projectId: project,
			isSubagent: true,
		},
		artifactEvents.events(),
	);

	db.insert(schema.indexedFiles)
		.values(
			{
				path: filePath,
				mtimeMs: fileStat.mtimeMs,
				sizeBytes: fileStat.size,
				indexedAt: Date.now(),
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.indexedFiles.path,
				set:
				{
					mtimeMs: fileStat.mtimeMs,
					sizeBytes: fileStat.size,
					indexedAt: Date.now(),
				},
			},
		)
		.run();
	announceTranscriptIndexed(agentFilename, fileStat.size);
	return (
		(previous?.backgroundTasksJson ?? "[]") !== backgroundTasksJson ||
		(previous?.pendingCommand ?? null) !== pendingCommand ||
		(previous?.idle ?? false) !== idle ||
		(previous?.toolCallCount ?? 0) !== toolCallCount ||
		(previous?.latestToolName ?? null) !== latestToolName
	);
}

const AGENT_ID_RE = /agentId:\s*(\S+)/;

/** `value[key]` when `value` is an object whose `key` holds a string. */
function stringField(value: unknown, key: string): string | null
{
	const field = isRecord(value) ? value[key] : undefined;
	return typeof field === "string" ? field : null;
}

export async function linkSubagentParents(db: IndexDb, jsonlPath: string, parentAgentId: string | null): Promise<void>
{
	const rl = createLineReader(
		createReadStream(
			jsonlPath,
			{
				encoding: "utf-8",
			},
		),
	);
	const collector = new SubagentLinkCollector();
	let applied = 0;
	try
	{
		for await (const line of rl)
		{
			if (!line.trim()) continue;
			try
			{
				collector.add(JSON.parse(line));
			}
			catch
			{
				// skip malformed lines
			}
			applySubagentLinks(db, collector.links.slice(applied), parentAgentId);
			applied = collector.links.length;
		}
	}
	finally
	{
		await rl.close();
	}
}

/** Delete a task file's `tasks` row and its `indexed_files` cache entry. Idempotent. */
export function deleteTaskFile(db: IndexDb, filePath: string): void
{
	db.delete(schema.tasks).where(eq(schema.tasks.filePath, filePath)).run();
	db.delete(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).run();
}

export async function indexTaskFile(db: IndexDb, filePath: string, projectDir: string): Promise<void>
{
	let fileStat: Awaited<ReturnType<typeof stat>>;
	try
	{
		fileStat = await stat(filePath);
	}
	catch
	{
		deleteTaskFile(db, filePath);
		return;
	}

	const existing = db.select().from(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).get();
	if (existing && existing.mtimeMs === fileStat.mtimeMs)
	{
		const taskRow = db.select().from(schema.tasks).where(eq(schema.tasks.filePath, filePath)).get();
		if (taskRow) return;
	}

	let raw: string;
	try
	{
		raw = await readFile(filePath, "utf-8");
	}
	catch
	{
		return;
	}

	let parsed: unknown;
	try
	{
		parsed = JSON.parse(raw);
	}
	catch
	{
		return;
	}

	const result = TaskFileSchema.safeParse(parsed);
	if (!result.success) return;

	const task = result.data;

	db.insert(schema.tasks)
		.values(
			{
				filePath,
				taskId: task.id,
				projectDir,
				subject: task.subject,
				description: task.description,
				status: task.status,
				activeForm: task.activeForm ?? null,
				owner: task.owner ?? null,
				blocksJson: JSON.stringify(task.blocks),
				blockedByJson: JSON.stringify(task.blockedBy),
				metadataJson: JSON.stringify(task.metadata ?? {}),
				mtimeMs: fileStat.mtimeMs,
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.tasks.filePath,
				set:
				{
					taskId: task.id,
					subject: task.subject,
					description: task.description,
					status: task.status,
					activeForm: task.activeForm ?? null,
					owner: task.owner ?? null,
					blocksJson: JSON.stringify(task.blocks),
					blockedByJson: JSON.stringify(task.blockedBy),
					metadataJson: JSON.stringify(task.metadata ?? {}),
					mtimeMs: fileStat.mtimeMs,
				},
			},
		)
		.run();

	db.insert(schema.indexedFiles)
		.values(
			{
				path: filePath,
				mtimeMs: fileStat.mtimeMs,
				sizeBytes: fileStat.size,
				indexedAt: Date.now(),
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.indexedFiles.path,
				set:
				{
					mtimeMs: fileStat.mtimeMs,
					sizeBytes: fileStat.size,
					indexedAt: Date.now(),
				},
			},
		)
		.run();
}

export async function scanTasksDir(db: IndexDb, tasksDir: string): Promise<void>
{
	let projectDirs: string[];
	try
	{
		projectDirs = await readdir(tasksDir);
	}
	catch
	{
		return;
	}

	const indexedPaths = new Set<string>();

	for (const projectDir of projectDirs)
	{
		const projectPath = join(tasksDir, projectDir);
		try
		{
			const dirStat = await stat(projectPath);
			if (!dirStat.isDirectory()) continue;
		}
		catch
		{
			continue;
		}

		let files: string[];
		try
		{
			files = await readdir(projectPath);
		}
		catch
		{
			continue;
		}

		for (const file of files)
		{
			if (!file.endsWith(".json")) continue;
			const filePath = join(projectPath, file);
			indexedPaths.add(filePath);
			await indexTaskFile(db, filePath, projectDir);
		}
	}

	// Clean up deleted files
	const allTasks = db
		.select(
			{
				filePath: schema.tasks.filePath,
			},
		)
		.from(schema.tasks)
		.all();
	for (const row of allTasks)
	{
		if (!indexedPaths.has(row.filePath)) deleteTaskFile(db, row.filePath);
	}
}

type DocKind = "plan" | "memory";

interface DocContent
{
	path: string;
	kind: DocKind;
	projectId: string;
	mtimeMs: number;
	title: string;
	content: string;
}

/**
 * Replace the `docs_content` row (and, via triggers, the `docs_fts` row) for
 * one plan or memory file. Deletes seek the unique `path` index, and the
 * trigger removes the FTS row by rowid, so no statement scans `docs_fts`.
 */
function replaceDocContent(db: IndexDb, doc: DocContent): void
{
	db.transaction((transaction) =>
	{
		transaction.run(sql`DELETE FROM docs_content WHERE path = ${doc.path}`);
		transaction.run(
			sql`INSERT INTO docs_content(path, kind, project_id, mtime_ms, title, content)
				VALUES (${doc.path}, ${doc.kind}, ${doc.projectId}, ${doc.mtimeMs}, ${doc.title}, ${doc.content})`,
		);
	});
}

function deleteDocContent(db: IndexDb, path: string): void
{
	db.run(sql`DELETE FROM docs_content WHERE path = ${path}`);
}

/** Remove every index row owned by one memory markdown file. Idempotent. */
export function deleteMemoryFile(db: IndexDb, filePath: string): void
{
	db.delete(schema.memories).where(eq(schema.memories.filePath, filePath)).run();
	db.delete(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).run();
	deleteDocContent(db, filePath);
}

export async function indexMemoryFile(db: IndexDb, filePath: string, projectId: string): Promise<void>
{
	let fileStat: Awaited<ReturnType<typeof stat>>;
	try
	{
		fileStat = await stat(filePath);
	}
	catch
	{
		deleteMemoryFile(db, filePath);
		return;
	}

	const existing = db.select().from(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).get();
	if (existing && existing.mtimeMs === fileStat.mtimeMs)
	{
		const memoryRow = db.select().from(schema.memories).where(eq(schema.memories.filePath, filePath)).get();
		if (memoryRow) return;
	}

	let content: string;
	try
	{
		content = await readFile(filePath, "utf-8");
	}
	catch
	{
		deleteMemoryFile(db, filePath);
		return;
	}

	const filename = basename(filePath);
	const title = extractTitleFromContent(content, filename);

	db.insert(schema.memories)
		.values(
			{
				filePath,
				projectId,
				filename,
				title,
				mtimeMs: fileStat.mtimeMs,
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.memories.filePath,
				set:
				{
					projectId,
					filename,
					title,
					mtimeMs: fileStat.mtimeMs,
				},
			},
		)
		.run();

	replaceDocContent(
		db,
		{
			path: filePath,
			kind: "memory",
			projectId,
			mtimeMs: fileStat.mtimeMs,
			title,
			content,
		},
	);

	db.insert(schema.indexedFiles)
		.values(
			{
				path: filePath,
				mtimeMs: fileStat.mtimeMs,
				sizeBytes: fileStat.size,
				indexedAt: Date.now(),
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.indexedFiles.path,
				set:
				{
					mtimeMs: fileStat.mtimeMs,
					sizeBytes: fileStat.size,
					indexedAt: Date.now(),
				},
			},
		)
		.run();
}

export async function scanMemoriesForProject(db: IndexDb, projectsDir: string, projectId: string): Promise<void>
{
	const memoryDir = join(projectsDir, projectId, "memory");
	let files: string[];
	try
	{
		files = await readdir(memoryDir);
	}
	catch
	{
		// memory dir missing — prune any stale rows for this project and return
		const stale = db
			.select(
				{
					filePath: schema.memories.filePath,
				},
			)
			.from(schema.memories)
			.where(eq(schema.memories.projectId, projectId))
			.all();
		for (const row of stale)
		{
			deleteMemoryFile(db, row.filePath);
		}
		return;
	}

	const indexedPaths = new Set<string>();
	for (const file of files)
	{
		if (!file.endsWith(".md")) continue;
		const filePath = join(memoryDir, file);
		indexedPaths.add(filePath);
		await indexMemoryFile(db, filePath, projectId);
	}

	// Prune memory rows for this project whose filePath is missing on disk
	const existingRows = db
		.select(
			{
				filePath: schema.memories.filePath,
			},
		)
		.from(schema.memories)
		.where(eq(schema.memories.projectId, projectId))
		.all();
	for (const row of existingRows)
	{
		if (!indexedPaths.has(row.filePath))
		{
			deleteMemoryFile(db, row.filePath);
		}
	}
}

/**
 * Remove plan_sessions rows whose plan file no longer exists on disk. Returns
 * the number of rows deleted. Leaves the table untouched when the plans
 * directory itself is unreadable — we never want a transient fs hiccup to wipe
 * the entire linkage table.
 */
export async function pruneStalePlanLinks(db: IndexDb, plansDir: string): Promise<number>
{
	let entries: string[];
	try
	{
		entries = await readdir(plansDir);
	}
	catch
	{
		return 0;
	}

	const existingPlans = entries.filter((f) => f.endsWith(".md"));

	// notInArray with an empty list is a no-op SQL-wise, so short-circuit.
	if (existingPlans.length === 0)
	{
		const result = db.delete(schema.planSessions).run();
		return result.changes;
	}

	const result = db
		.delete(schema.planSessions)
		.where(notInArray(schema.planSessions.planFilename, existingPlans))
		.run();
	return result.changes;
}

/**
 * Delete the row for `filename` from the `plans` table, along with its
 * matching `indexed_files` cache entry. Idempotent — running twice is fine.
 */
export function deletePlan(db: IndexDb, plansDir: string, filename: string): void
{
	const filePath = join(plansDir, filename);
	db.delete(schema.plans).where(eq(schema.plans.filename, filename)).run();
	db.delete(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).run();
	deleteDocContent(db, filePath);
}

/**
 * Per-file indexer for a single plan markdown file. Mirrors `indexTaskFile`.
 *
 * - If the file is missing on disk, delete the `plans` row and return.
 * - If the `indexed_files` cache shows the same mtime, short-circuit.
 * - Otherwise read content, compute a display title, upsert the `plans` row
 *   keyed on `filename`, and upsert the `indexed_files` row.
 */
export async function indexPlanFile(
	db: IndexDb,
	plansDir: string,
	filename: string,
): Promise<
{
	changed: boolean;
}>
{
	const filePath = join(plansDir, filename);
	let fileStat: Awaited<ReturnType<typeof stat>>;
	try
	{
		fileStat = await stat(filePath);
	}
	catch
	{
		deletePlan(db, plansDir, filename);
		return {
			changed: true,
		};
	}

	const existing = db.select().from(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).get();
	if (existing && existing.mtimeMs === fileStat.mtimeMs)
	{
		return {
			changed: false,
		};
	}

	let content: string;
	try
	{
		content = await readFile(filePath, "utf-8");
	}
	catch
	{
		deletePlan(db, plansDir, filename);
		return {
			changed: true,
		};
	}

	const title = extractTitleFromContent(content, filename);

	db.insert(schema.plans)
		.values(
			{
				filename,
				title,
				mtimeMs: fileStat.mtimeMs,
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.plans.filename,
				set:
				{
					title,
					mtimeMs: fileStat.mtimeMs,
				},
			},
		)
		.run();

	replaceDocContent(
		db,
		{
			path: filePath,
			kind: "plan",
			projectId: "",
			mtimeMs: fileStat.mtimeMs,
			title,
			content,
		},
	);

	db.insert(schema.indexedFiles)
		.values(
			{
				path: filePath,
				mtimeMs: fileStat.mtimeMs,
				sizeBytes: fileStat.size,
				indexedAt: Date.now(),
			},
		)
		.onConflictDoUpdate(
			{
				target: schema.indexedFiles.path,
				set:
				{
					mtimeMs: fileStat.mtimeMs,
					sizeBytes: fileStat.size,
					indexedAt: Date.now(),
				},
			},
		)
		.run();

	return {
		changed: true,
	};
}

/**
 * Scan the plans directory, indexing each `.md` file via `indexPlanFile` and
 * pruning `plans` rows (plus their `indexed_files` cache entries) whose
 * filename is no longer on disk. Mirrors `scanTasksDir`.
 *
 * The `indexed_files` mtime short-circuit inside `indexPlanFile` makes repeat
 * passes cheap — only changed files do real work.
 */
export async function scanPlansDir(db: IndexDb, plansDir: string): Promise<void>
{
	let entries: string[];
	try
	{
		entries = await readdir(plansDir);
	}
	catch
	{
		return;
	}

	const indexedFilenames = new Set<string>();
	for (const entry of entries)
	{
		if (!entry.endsWith(".md")) continue;
		indexedFilenames.add(entry);
		await indexPlanFile(db, plansDir, entry);
	}

	// Prune plans rows whose filename is missing on disk.
	const existingPlans = db
		.select(
			{
				filename: schema.plans.filename,
			},
		)
		.from(schema.plans)
		.all();
	for (const row of existingPlans)
	{
		if (!indexedFilenames.has(row.filename))
		{
			deletePlan(db, plansDir, row.filename);
		}
	}
}

let indexingInProgress = false;
let initialBuildInProgress = false;
export function isCurrentlyIndexing(): boolean
{
	return indexingInProgress;
}

/**
 * `isInitialBuild` is true only while a scan fills an index that started with
 * no indexed files (first run or schema rebuild), when search results are
 * actually incomplete; the routine incremental startup scan reports false.
 */
export function getIndexingStatus():
{
	isIndexing: boolean;
	isInitialBuild: boolean;
}
{
	return {
		isIndexing: indexingInProgress,
		isInitialBuild: indexingInProgress && initialBuildInProgress,
	};
}

/** Max concurrent session files indexed during a full scan. */
const SCAN_CONCURRENCY = 8;

/** Snapshot of indexed_files mtimes, so the scan can detect changes in memory. */
function loadIndexedFileMtimes(db: IndexDb): Map<string, number>
{
	const rows = db
		.select(
			{
				path: schema.indexedFiles.path,
				mtimeMs: schema.indexedFiles.mtimeMs,
			},
		)
		.from(schema.indexedFiles)
		.all();
	return new Map(rows.map((r) => [r.path, r.mtimeMs]));
}

const isAgentTranscript = (name: string) => name.startsWith("agent-") && name.endsWith(".jsonl");

/**
 * What a file's path below the projects directory makes it: a session's transcript sits directly in its project
 * directory, a subagent's is an `agent-*.jsonl` under a session's `subagents` directory. Any other `.jsonl`, such as
 * a workflow run's `journal.jsonl`, is no transcript.
 */
function transcriptKind(relativeParts: readonly string[]): "session" | "subagent" | null
{
	const name = relativeParts.at(-1);
	if (name === undefined || relativeParts[0] === "..") return null;
	if (relativeParts.length === 2) return name.endsWith(".jsonl") ? "session" : null;
	return relativeParts.indexOf("subagents") >= 2 && isAgentTranscript(name) ? "subagent" : null;
}

/** Whether a path is a session's or a subagent's transcript under the projects directory. */
export function isTranscriptPath(projectsDir: string, filePath: string): boolean
{
	return transcriptKind(relative(projectsDir, filePath).split(sep)) !== null;
}

function isPrimaryTranscriptPath(projectsDir: string, filePath: string): boolean
{
	return transcriptKind(relative(projectsDir, filePath).split(sep)) === "session";
}

/** Delete every indexed row belonging to one session, including its subagents' file cache rows. */
function deleteSessionRows(indexDb: IndexDb, summariesDb: IndexDb, sessionId: string): void
{
	const subagentPaths = indexDb
		.select(
			{
				filePath: schema.subagents.filePath,
			},
		)
		.from(schema.subagents)
		.where(eq(schema.subagents.sessionId, sessionId))
		.all();
	for (const subagent of subagentPaths)
	{
		indexDb.delete(schema.indexedFiles).where(eq(schema.indexedFiles.path, subagent.filePath)).run();
	}

	indexDb.delete(schema.subagents).where(eq(schema.subagents.sessionId, sessionId)).run();
	indexDb.delete(schema.planSessions).where(eq(schema.planSessions.sessionId, sessionId)).run();
	summariesDb.delete(schema.summaries).where(eq(schema.summaries.sessionId, sessionId)).run();
	summariesDb.delete(schema.turnVerdicts).where(eq(schema.turnVerdicts.sessionId, sessionId)).run();
	summariesDb.delete(schema.generatedTitles).where(eq(schema.generatedTitles.sessionId, sessionId)).run();
	deleteSessionMessages(indexDb, sessionId);
	indexDb.delete(schema.sessions).where(eq(schema.sessions.id, sessionId)).run();
	indexDb.delete(schema.sessionMcpTools).where(eq(schema.sessionMcpTools.sessionId, sessionId)).run();
	deleteArtifactEventsForSessions(indexDb, [sessionId]);
	deleteRoutinesForSessions(indexDb, [sessionId]);
	deleteUsageDailyForSessions(indexDb, [sessionId]);
	deleteSessionBridgeAliases(indexDb, sessionId);
}

/** True when `<sessionId>.jsonl` exists as a primary transcript in any project directory. */
function sessionTranscriptExistsElsewhere(projectsDir: string, sessionId: string): boolean
{
	let projects: string[];
	try
	{
		projects = readdirSync(projectsDir);
	}
	catch
	{
		// An unreadable projects directory cannot prove the session is gone.
		return true;
	}
	return projects.some((project) => existsSync(join(projectsDir, project, `${sessionId}.jsonl`)));
}

/**
 * Prune one primary transcript the watcher saw deleted, the live counterpart of
 * the full-scan prune. A transcript that reappeared, or a session whose ID still
 * has a transcript under another project (a move), keeps its session rows.
 */
export function pruneDeletedTranscript(
	indexDb: IndexDb,
	summariesDb: IndexDb,
	projectsDir: string,
	filePath: string,
): void
{
	if (!isPrimaryTranscriptPath(projectsDir, filePath) || existsSync(filePath)) return;
	indexDb.transaction(() =>
	{
		indexDb.delete(schema.indexedFiles).where(eq(schema.indexedFiles.path, filePath)).run();
		indexDb.delete(schema.usageDaily).where(eq(schema.usageDaily.filePath, filePath)).run();
		const session = indexDb
			.select(
				{
					id: schema.sessions.id,
				},
			)
			.from(schema.sessions)
			.where(eq(schema.sessions.filePath, filePath))
			.get();
		if (!session || sessionTranscriptExistsElsewhere(projectsDir, session.id)) return;
		deleteSessionRows(indexDb, summariesDb, session.id);
	});
}

/**
 * Prune sessions whose primary transcripts disappeared during a complete scan.
 * A session ID still present under another project is a moved session, so only
 * its stale path cache is removed and all session metadata is preserved.
 */
function pruneDeletedSessions(
	indexDb: IndexDb,
	summariesDb: IndexDb,
	projectsDir: string,
	discoveredPaths: Set<string>,
): void
{
	const onDiskPaths = new Set(
		Array.from(discoveredPaths).filter((path) => isPrimaryTranscriptPath(projectsDir, path)),
	);
	const existingSessions = indexDb
		.select(
			{
				id: schema.sessions.id,
				filePath: schema.sessions.filePath,
			},
		)
		.from(schema.sessions)
		.all();
	// A transcript created after the scan listed its directory can already be
	// indexed (on demand by the session page), so it is on disk though undiscovered.
	for (const session of existingSessions)
	{
		if (
			!onDiskPaths.has(session.filePath) &&
			isPrimaryTranscriptPath(projectsDir, session.filePath) &&
			existsSync(session.filePath)
		)
		{
			onDiskPaths.add(session.filePath);
		}
	}
	const onDiskIds = new Set(Array.from(onDiskPaths, (path) => basename(path, ".jsonl")));

	for (const session of existingSessions)
	{
		if (onDiskPaths.has(session.filePath)) continue;

		indexDb.delete(schema.indexedFiles).where(eq(schema.indexedFiles.path, session.filePath)).run();
		if (onDiskIds.has(session.id)) continue;

		deleteSessionRows(indexDb, summariesDb, session.id);
	}

	// Re-indexing a moved session updates sessions.filePath before pruning runs,
	// so remove stale primary transcript cache rows independently of session rows.
	const indexedPaths = indexDb
		.select(
			{
				path: schema.indexedFiles.path,
			},
		)
		.from(schema.indexedFiles)
		.all();
	for (const indexedFile of indexedPaths)
	{
		if (isPrimaryTranscriptPath(projectsDir, indexedFile.path) && !onDiskPaths.has(indexedFile.path))
		{
			indexDb.delete(schema.indexedFiles).where(eq(schema.indexedFiles.path, indexedFile.path)).run();
			indexDb.delete(schema.usageDaily).where(eq(schema.usageDaily.filePath, indexedFile.path)).run();
		}
	}
}

/**
 * Stamped once bridged sessions are re-indexed under the bridged-title rule (ai-title over a local custom title).
 * Bumping SCHEMA_VERSION would also wipe the user-state tables, so this index-only marker rebuilds just those rows.
 */
export const BRIDGED_TITLE_REINDEX_KEY = "bridged_title_reindex";
const BRIDGED_TITLE_REINDEX_VERSION = "1";

/**
 * Stamped once sessions titled by a skill launch body ("Base directory for this skill: ...") are re-indexed under the
 * rule that titles them by their arguments or slash command instead (prompt-title.ts skillLaunchTitle).
 */
export const SKILL_LAUNCH_TITLE_REINDEX_KEY = "skill_launch_title_reindex";
const SKILL_LAUNCH_TITLE_REINDEX_VERSION = "1";

/**
 * Stamped once sessions titled by a sent prompt's raw markup (`@"path"` tokens, attach and reply markers, diff
 * comments) are re-indexed under the rule that titles them by its words instead (prompt-title.ts typedPromptTitle).
 */
export const SENT_PROMPT_TITLE_REINDEX_KEY = "sent_prompt_title_reindex";
const SENT_PROMPT_TITLE_REINDEX_VERSION = "1";

/**
 * Stamped once sessions with a last user message are re-indexed under the rule that keeps the whole prompt on one line
 * (recap-text.ts recapText) instead of its first line, and skips origin-less teammate messages. A stored first line
 * doesn't tell whether more followed, so every such session is re-read.
 */
export const LAST_USER_MESSAGE_REINDEX_KEY = "last_user_message_reindex";
const LAST_USER_MESSAGE_REINDEX_VERSION = "1";

/**
 * Forget the indexed mtimes of the transcripts whose sessions match once per marker version, so the scan re-indexes
 * them and recomputes their rows.
 */
function invalidateSessionsOnce(db: IndexDb, key: string, version: string, matchingSessions: SQL): void
{
	db.transaction(() =>
	{
		const marker = db
			.select(
				{
					value: schema.metadata.value,
				},
			)
			.from(schema.metadata)
			.where(eq(schema.metadata.key, key))
			.get();
		if (marker?.value === version) return;
		db.delete(schema.indexedFiles)
			.where(
				sql`${schema.indexedFiles.path} IN (
					SELECT ${schema.sessions.filePath} FROM ${schema.sessions} WHERE ${matchingSessions}
				)`,
			)
			.run();
		db.insert(schema.metadata)
			.values(
				{
					key,
					value: version,
				},
			)
			.onConflictDoUpdate(
				{
					target: schema.metadata.key,
					set:
					{
						value: version,
					},
				},
			)
			.run();
	});
}

type ReadDirectory = (path: string) => Promise<string[]>;

/** Slack for coarse filesystem mtimes, so a transcript written as the scan began still counts as written during it. */
const SCAN_START_MTIME_SLACK_MS = 2000;

/**
 * Index the primary transcripts written since `sinceMs`. The scan lists each
 * directory once, and on a cold cache that takes minutes, so a session created
 * after its directory was listed would otherwise stay unindexed until it next
 * changes. Only stats files; unchanged ones are skipped by their mtime.
 */
async function indexTranscriptsWrittenSince(
	projectsDir: string,
	sinceMs: number,
	readDirectory: ReadDirectory,
	indexTranscript: (path: string, project: string) => Promise<void>,
	signal?: AbortSignal,
): Promise<void>
{
	let projectDirs: string[];
	try
	{
		projectDirs = await readDirectory(projectsDir);
	}
	catch
	{
		return;
	}
	for (const project of projectDirs)
	{
		signal?.throwIfAborted();
		const projectPath = join(projectsDir, project);
		let files: string[];
		try
		{
			if (!(await stat(projectPath)).isDirectory()) continue;
			files = await readDirectory(projectPath);
		}
		catch
		{
			continue;
		}
		for (const file of files)
		{
			if (!file.endsWith(".jsonl")) continue;
			const path = join(projectPath, file);
			let mtimeMs: number;
			try
			{
				mtimeMs = (await stat(path)).mtimeMs;
			}
			catch
			{
				continue;
			}
			if (mtimeMs >= sinceMs) await indexTranscript(path, project);
		}
	}
}

/**
 * The agent transcripts under a session's `subagents` dir: its own `agent-*.jsonl`
 * files, then each workflow run's under `workflows/<runId>/`. A session without
 * workflows simply has no `workflows` dir.
 */
async function listSubagentTranscripts(
	subagentsDir: string,
	subFiles: readonly string[],
	readDirectory: ReadDirectory,
): Promise<
	{
		path: string;
		workflow: boolean;
	}[]
>
{
	const paths = subFiles.filter(isAgentTranscript).map((name) => (
	{
		path: join(subagentsDir, name),
		workflow: false,
	}));
	if (!subFiles.includes("workflows")) return paths;
	const workflowsDir = join(subagentsDir, "workflows");
	let runDirs: string[];
	try
	{
		runDirs = await readDirectory(workflowsDir);
	}
	catch
	{
		return paths;
	}
	for (const runId of runDirs)
	{
		const runDir = join(workflowsDir, runId);
		let runFiles: string[];
		try
		{
			runFiles = await readDirectory(runDir);
		}
		catch
		{
			continue;
		}
		paths.push(
			...runFiles.filter(isAgentTranscript).map((name) => (
			{
				path: join(runDir, name),
				workflow: true,
			})),
		);
	}
	return paths;
}

export async function fullScan(
	indexDb: IndexDb,
	summariesDb: IndexDb,
	configuredProjectsDir: string,
	tasksDir?: string,
	plansDir?: string,
	readDirectory: ReadDirectory = readdir,
	signal?: AbortSignal,
): Promise<void>
{
	// Scan under the real path the watcher and hooks key transcripts by, so
	// discovered paths match indexed_files and pruning compares like with like.
	const projectsDir = canonicalPath(configuredProjectsDir);
	// Each step names itself for the dev event-loop stall monitor and runs once.
	// It stops the scan first once aborted: a session can hold thousands of
	// subagent files, and a restarting server waits for this scan to stop
	// before the next instance may open the databases.
	const step = async <T>(label: string, run: () => T | Promise<T>): Promise<T> =>
	{
		signal?.throwIfAborted();
		return trackActivity(`scan ${label}`, async () => run());
	};

	indexingInProgress = true;
	initialBuildInProgress =
		indexDb
			.select(
				{
					path: schema.indexedFiles.path,
				},
			)
			.from(schema.indexedFiles)
			.limit(1)
			.get() === undefined;
	const scanStartMs = Date.now() - SCAN_START_MTIME_SLACK_MS;
	try
	{
		await step("project names", () =>
		{
			repairProjectDisplayNames(indexDb);
		});
		await step("bridged titles", () =>
		{
			invalidateSessionsOnce(
				indexDb,
				BRIDGED_TITLE_REINDEX_KEY,
				BRIDGED_TITLE_REINDEX_VERSION,
				sessionRemoteControlColumn,
			);
		});
		await step("skill launch titles", () =>
		{
			invalidateSessionsOnce(
				indexDb,
				SKILL_LAUNCH_TITLE_REINDEX_KEY,
				SKILL_LAUNCH_TITLE_REINDEX_VERSION,
				sql`${schema.sessions.title} LIKE 'Base directory for this skill:%'`,
			);
		});
		await step("sent prompt titles", () =>
		{
			invalidateSessionsOnce(
				indexDb,
				SENT_PROMPT_TITLE_REINDEX_KEY,
				SENT_PROMPT_TITLE_REINDEX_VERSION,
				sql`${schema.sessions.title} LIKE '@"%'
					OR ${schema.sessions.title} LIKE '%<!-- attach%'
					OR ${schema.sessions.title} LIKE '%<!-- reply%'
					OR ${schema.sessions.title} LIKE '%In \`%\` at line%'`,
			);
		});
		await step("last user messages", () =>
		{
			invalidateSessionsOnce(
				indexDb,
				LAST_USER_MESSAGE_REINDEX_KEY,
				LAST_USER_MESSAGE_REINDEX_VERSION,
				isNotNull(schema.sessions.lastUserMessage),
			);
		});

		let projectDirs: string[];
		try
		{
			projectDirs = await readDirectory(projectsDir);
		}
		catch
		{
			// The root was not enumerable, so this pass cannot prove anything was deleted.
			return;
		}

		// Validate project dirs and capture a recency signal, so the most-recently
		// active projects are indexed first and fresh sessions surface within
		// seconds rather than after the whole scan completes.
		let scanComplete = true;
		const projects:
		{
			project: string;
			projectPath: string;
			recency: number;
		}[] = [];
		for (const project of projectDirs)
		{
			const projectPath = join(projectsDir, project);
			let recency: number;
			try
			{
				const dirStat = await stat(projectPath);
				if (!dirStat.isDirectory()) continue;
				recency = dirStat.mtimeMs;
			}
			catch
			{
				scanComplete = false;
				continue;
			}
			// sessions-index.json is rewritten as a project's sessions change, so it
			// is a better recency signal than the dir mtime on filesystems that don't
			// bump the dir when an existing file is appended to.
			try
			{
				const idxStat = await stat(join(projectPath, "sessions-index.json"));
				recency = Math.max(recency, idxStat.mtimeMs);
			}
			catch
			{
				// no sessions-index.json
			}
			projects.push(
				{
					project,
					projectPath,
					recency,
				},
			);
		}
		projects.sort((a, b) => b.recency - a.recency);

		// One bulk read of indexed_files so per-session change detection (used to
		// skip the expensive subagent re-link) is an in-memory lookup.
		const knownMtimes = loadIndexedFileMtimes(indexDb);
		const onDiskPaths = new Set<string>();
		// Listed at most once per scan, and only when some sessions-index.json changed.
		let transcriptsOnDisk: Promise<TranscriptsOnDisk | null> | undefined;
		const getTranscriptsOnDisk = async () =>
			(transcriptsOnDisk ??= listTranscriptsOnDisk(projectsDir, readDirectory));

		for (const {project, projectPath} of projects)
		{
			signal?.throwIfAborted();
			// Index sessions-index.json
			await step(`sessions-index ${projectPath}`, async () =>
				indexSessionsIndex(indexDb, projectPath, project, getTranscriptsOnDisk),
			);

			// Discover session JSONL files with their mtimes, newest first.
			let files: string[];
			try
			{
				files = await readDirectory(projectPath);
			}
			catch
			{
				scanComplete = false;
				continue;
			}
			const sessionFiles = await Promise.all(
				files
					.filter((f) => f.endsWith(".jsonl"))
					.map(async (f) =>
					{
						const path = join(projectPath, f);
						let mtimeMs = 0;
						try
						{
							mtimeMs = (await stat(path)).mtimeMs;
						}
						catch
						{
							// unreadable; indexJsonlFile will skip it too
						}
						return {
							sessionId: f.replace(/\.jsonl$/, ""),
							path,
							mtimeMs,
						};
					}),
			);
			for (const sessionFile of sessionFiles)
			{
				onDiskPaths.add(sessionFile.path);
			}
			sessionFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);

			// Index JSONL files with bounded concurrency.
			await mapLimit(sessionFiles, SCAN_CONCURRENCY, async ({path}) =>
			{
				signal?.throwIfAborted();
				await step(`jsonl ${path}`, async () => indexJsonlFile(indexDb, path, project));
			});

			// Index subagents and (re)link parent-child relationships. Linking
			// re-streams whole JSONL files, so only do it for sessions whose root or
			// subagent files actually changed since the last scan.
			for (const {sessionId, path: sessionJsonlPath, mtimeMs: sessionMtime} of sessionFiles)
			{
				const subagentsDir = join(projectPath, sessionId, "subagents");
				let subFiles: string[];
				try
				{
					subFiles = await readDirectory(subagentsDir);
				}
				catch
				{
					continue;
				}

				let changed = knownMtimes.get(sessionJsonlPath) !== sessionMtime;
				let hasTranscripts = false;
				const linkPaths: string[] = [];
				for (const {path: sfPath, workflow} of await listSubagentTranscripts(
					subagentsDir,
					subFiles,
					readDirectory,
				))
				{
					let sfMtime = 0;
					try
					{
						sfMtime = (await stat(sfPath)).mtimeMs;
					}
					catch
					{
						continue;
					}
					const fileChanged = knownMtimes.get(sfPath) !== sfMtime;
					if (fileChanged) changed = true;
					await step(`subagent ${sfPath}`, async () =>
						indexSubagentFile(indexDb, sfPath, sessionId, project),
					);
					// A session can hold thousands of workflow agents (one measured at
					// 2,193 files, 1.2 GB); re-streaming them all whenever anything in
					// the session changed cost seconds per startup scan. Their links
					// only come from their own content, so re-link just the changed ones.
					hasTranscripts = true;
					if (!workflow || fileChanged) linkPaths.push(sfPath);
				}

				if (changed && hasTranscripts)
				{
					for (const saPath of linkPaths)
					{
						await step(`subagent links ${saPath}`, async () =>
							linkSubagentParents(indexDb, saPath, basename(saPath, ".jsonl")),
						);
					}
					await step(`subagent links ${sessionJsonlPath}`, async () =>
						linkSubagentParents(indexDb, sessionJsonlPath, null),
					);
				}
			}

			// Index memory markdown files for this project
			await step(`memories ${projectPath}`, async () => scanMemoriesForProject(indexDb, projectsDir, project));
		}

		// Pruning is only safe after every project directory was enumerated. A
		// transient permission or mount failure must leave the existing index intact.
		if (scanComplete)
		{
			await step("prune deleted sessions", () =>
			{
				pruneDeletedSessions(indexDb, summariesDb, projectsDir, onDiskPaths);
			});
		}

		await indexTranscriptsWrittenSince(
			projectsDir,
			scanStartMs,
			readDirectory,
			async (path, project) =>
			{
				await step(`late jsonl ${path}`, async () => indexJsonlFile(indexDb, path, project));
			},
			signal,
		);

		if (tasksDir)
		{
			await step(`tasks ${tasksDir}`, async () => scanTasksDir(indexDb, tasksDir));
		}

		if (plansDir)
		{
			await step(`plans ${plansDir}`, async () => scanPlansDir(indexDb, plansDir));
			await step("prune plan links", async () => pruneStalePlanLinks(indexDb, plansDir));
		}

		// The scan visits projects in recency order, so a worktree can be
		// persisted before the parent project it derives its display name from.
		// A final pass renames it once every parent is present.
		await step("project names", () =>
		{
			repairProjectDisplayNames(indexDb);
		});
	}
	finally
	{
		indexingInProgress = false;
		initialBuildInProgress = false;
	}
}

export async function indexFile(
	db: IndexDb,
	filePath: string,
	projectsDir: string,
	plansDir?: string,
	options:
	{
		jsonlCache?: JsonlIndexCache;
		subagentCache?: SubagentIndexCache;
	} = {},
): Promise<
{
	linkedPlans: string[];
	subagentsChangedFor?: string;
}>
{
	// Task file: ~/.claude/tasks/{projectDir}/{id}.json
	if (filePath.includes("/tasks/") && filePath.endsWith(".json"))
	{
		const parts = filePath.split("/");
		const tasksIdx = parts.lastIndexOf("tasks");
		const projectDir = parts[tasksIdx + 1];
		if (projectDir)
		{
			await indexTaskFile(db, filePath, projectDir);
		}
		return {
			linkedPlans: [],
		};
	}

	// Plan markdown file: ~/.claude/plans/{filename}.md
	if (filePath.endsWith(".md") && plansDir && filePath.startsWith(plansDir))
	{
		const filename = basename(filePath);
		await indexPlanFile(db, plansDir, filename);
		return {
			linkedPlans: [],
		};
	}

	const normalizedProjectFile = normalizeProjectFile(filePath, projectsDir);
	if (!normalizedProjectFile)
		return {
			linkedPlans: [],
		};

	// Memory markdown file: {projectsDir}/{project}/memory/{filename}.md
	if (filePath.endsWith(".md"))
	{
		if (normalizedProjectFile.relativeParts.length === 3 && normalizedProjectFile.relativeParts[1] === "memory")
		{
			await indexMemoryFile(db, filePath, normalizedProjectFile.project);
			return {
				linkedPlans: [],
			};
		}
	}

	// Determine what kind of file changed and index accordingly
	if (filePath.endsWith("sessions-index.json"))
	{
		const projectDir = join(projectsDir, normalizedProjectFile.project);
		await indexSessionsIndex(db, projectDir, normalizedProjectFile.project);
		return {
			linkedPlans: [],
		};
	}

	const kind = transcriptKind(normalizedProjectFile.relativeParts);
	if (kind === "subagent")
	{
		const subagentsIdx = normalizedProjectFile.relativeParts.indexOf("subagents");
		const sessionId = defined(
			normalizedProjectFile.relativeParts[subagentsIdx - 1],
			"A subagent transcript's subagents directory has a session directory before it",
		);
		const {changed: commandChanged, subagentLinks} = await indexSubagentFileWithLinks(
			db,
			filePath,
			sessionId,
			normalizedProjectFile.project,
			options.subagentCache,
		);
		// Link nested parent-child relationships from this subagent's JSONL
		const agentFilename = basename(filePath, ".jsonl");
		if (subagentLinks === undefined) await linkSubagentParents(db, filePath, agentFilename);
		else applySubagentLinks(db, subagentLinks, agentFilename);
		if (commandChanged)
			return {
				linkedPlans: [],
				subagentsChangedFor: sessionId,
			};
		return {
			linkedPlans: [],
		};
	}

	if (kind === "session")
	{
		const {linkedPlans, subagentLinks} = await indexJsonlFileWithLinks(
			db,
			filePath,
			normalizedProjectFile.project,
			options.jsonlCache === undefined
				? {}
				:
					{
						cache: options.jsonlCache,
					},
		);
		// Link parent-child relationships from root session JSONL
		if (subagentLinks === undefined) await linkSubagentParents(db, filePath, null);
		else applySubagentLinks(db, subagentLinks, null);
		return {
			linkedPlans,
		};
	}

	return {
		linkedPlans: [],
	};
}
