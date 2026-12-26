import {eq} from "drizzle-orm";
import {execFile} from "node:child_process";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import {realpath, stat} from "node:fs/promises";
import {basename, dirname, isAbsolute, join, relative} from "node:path";
import
{
	formatDiffScope,
	parseDiffScope,
	SessionDiffErrorResponseSchema,
	SessionDiffFileImagesResponseSchema,
	SessionDiffFileLinesResponseSchema,
	SessionDiffFileResponseSchema,
	SessionDiffResponseSchema,
	SessionDiffScopesResponseSchema,
	type SessionDiffFile,
	type SessionDiffResponse,
	type SessionDiffScope,
	type SessionRepo,
} from "./api/session-diff";
import {getDb} from "./db";
import * as schema from "./db/schema";
import {imageContentType} from "./file-preview";
import {parseJsonlRecord, type JsonlRecord} from "./schemas";
import
{
	buildScopeDiff,
	listScopes,
	readDiffFileImages,
	readDiffFileSides,
	type DiffFile,
	type DiffFileImages,
	type DiffFileSides,
	type DiffScope,
	type DiffScopes,
	type NoGit,
	type ScopeDiff,
	type ScopeDiffOptions,
} from "./session-diff";
import {aggregateSessionEdits, findTurnUuids} from "./session-edits-diff";
import {readEditedFilePaths} from "./session-provenance";
import {coalescePerKey, forEachTranscriptLine} from "./transcript-stream";

type IndexDb = BetterSQLite3Database<typeof schema>;

/** Patches longer than this are left out of the list response and fetched per file. */
const INLINE_PATCH_LINE_LIMIT = 2000;

const PRIVATE_NO_CACHE = "private, max-age=0, must-revalidate";

export interface SessionDiffHandlerDependencies
{
	index: IndexDb;
	resolveDirectory(cwd: string): Promise<string | null>;
	listScopes(cwd: string): Promise<DiffScopes | NoGit>;
	buildScopeDiff(cwd: string, scope: DiffScope, options: ScopeDiffOptions): Promise<ScopeDiff | NoGit>;
	readRecords(filePath: string): Promise<JsonlRecord[]>;
	/** The path of every file the transcript's edits touched, without reading the whole transcript each time. */
	readEditedFilePaths(filePath: string): Promise<string[]>;
	/** The realpath of the repository toplevel containing `directory`, or null outside a repository. */
	resolveRepoRoot(directory: string): Promise<string | null>;
	/** Both sides of one diff file, read from the checkout; null when its path would leave the checkout. */
	readDiffFileSides(
		root: string,
		scope: DiffScope,
		file: Pick<DiffFile, "path" | "oldPath" | "status">,
	): Promise<DiffFileSides | null>;
	/** Both sides of one image file as bytes; null when its path would leave the checkout. */
	readDiffFileImages(
		root: string,
		scope: DiffScope,
		file: Pick<DiffFile, "path" | "oldPath" | "status">,
	): Promise<DiffFileImages | null>;
}

function defaultDependencies(): SessionDiffHandlerDependencies
{
	return {
		index: getDb().index,
		resolveDirectory,
		listScopes: async (cwd) => listScopes(cwd),
		buildScopeDiff: async (cwd, scope, options) => buildScopeDiff(cwd, scope, options),
		readRecords,
		readEditedFilePaths,
		resolveRepoRoot,
		readDiffFileSides: async (root, scope, file) => readDiffFileSides(root, scope, file),
		readDiffFileImages: async (root, scope, file) => readDiffFileImages(root, scope, file),
	};
}

export async function resolveRepoRoot(directory: string): Promise<string | null>
{
	const toplevel = await new Promise<string | null>((resolve) =>
	{
		execFile(
			"git",
			["rev-parse", "--show-toplevel"],
			{
				cwd: directory,
				encoding: "utf8",
			},
			(error, stdout) =>
			{
				resolve(error ? null : stdout.trim());
			},
		);
	});
	if (toplevel === null || toplevel === "") return null;
	try
	{
		return await realpath(toplevel);
	}
	catch
	{
		return null;
	}
}

/**
 * The repositories a session touched: the one holding its cwd first, as primary, then each other one it edited files
 * in, such as a peer worktree or an added directory.
 */
export async function sessionRepos(
	editedPaths: readonly string[],
	cwd: string,
	{resolveRepoRoot: resolveRoot}: Pick<SessionDiffHandlerDependencies, "resolveRepoRoot">,
): Promise<SessionRepo[]>
{
	const directories = new Set(editedPaths.map((path) => dirname(path)));
	const roots = await Promise.all([cwd, ...directories].map(async (directory) => resolveRoot(directory)));
	return [...new Set(roots)]
		.filter((root) => root !== null)
		.map((root) => (
		{
			root,
			primary: root === roots[0],
		}));
}

async function resolveDirectory(cwd: string): Promise<string | null>
{
	try
	{
		const resolved = await realpath(cwd);
		return (await stat(resolved)).isDirectory() ? resolved : null;
	}
	catch
	{
		return null;
	}
}

/**
 * The transcript's records, without its `api-request` records, which no diff, undo or rewind reads. One read per
 * transcript runs at a time: the changes pane asks for the session diff and each long file's patch at once, and every
 * append refetches them.
 */
export const readRecords: (filePath: string) => Promise<JsonlRecord[]> = coalescePerKey(async (filePath) =>
{
	const records: JsonlRecord[] = [];
	try
	{
		await forEachTranscriptLine(filePath, (line) =>
		{
			const record = parseJsonlRecord(line);
			if (record !== null) records.push(record);
		});
	}
	catch
	{
		return [];
	}
	return records;
});

export function jsonResponse(body: unknown, status = 200): Response
{
	return Response.json(
		body,
		{
			status,
			headers:
			{
				"Cache-Control": PRIVATE_NO_CACHE,
			},
		},
	);
}

export function errorResponse(error: string, status: number): Response
{
	return jsonResponse(
		SessionDiffErrorResponseSchema.parse(
			{
				error,
			},
		),
		status,
	);
}

interface SessionLocation
{
	/** The session's cwd, or the root of the repository a request named in its place. */
	cwd: string;
	filePath: string;
	/** The request named a repository, so session edits outside it are left out. */
	inRepo?: true;
}

export function findSession(
	index: IndexDb,
	sessionId: string,
):
	|
	  {
			location: SessionLocation;
	  }
	|
	  {
			error: Response;
	  }
{
	const session = index
		.select(
			{
				cwd: schema.sessions.cwd,
				filePath: schema.sessions.filePath,
			},
		)
		.from(schema.sessions)
		.where(eq(schema.sessions.id, sessionId))
		.get();
	if (!session)
		return {
			error: errorResponse("Session not found", 404),
		};
	if (!session.cwd)
		return {
			error: errorResponse("Session has no working directory", 422),
		};
	return {
		location:
		{
			cwd: session.cwd,
			filePath: session.filePath,
		},
	};
}

function repoRefusal(repos: readonly SessionRepo[], repo: string | null): Response | null
{
	if (repo === null || repos.some(({root}) => root === repo)) return null;
	return errorResponse("Not one of the session's repositories", 400);
}

async function locationRepos(
	dependencies: SessionDiffHandlerDependencies,
	location: SessionLocation,
): Promise<SessionRepo[]>
{
	return sessionRepos(await dependencies.readEditedFilePaths(location.filePath), location.cwd, dependencies);
}

/** The session, with the repository `repo` names standing in for its cwd. Without `repo`, no repository is looked up. */
async function findSessionInRepo(
	dependencies: SessionDiffHandlerDependencies,
	sessionId: string,
	repo: string | null,
): Promise<ReturnType<typeof findSession>>
{
	const session = findSession(dependencies.index, sessionId);
	if ("error" in session || repo === null) return session;
	const refusal = repoRefusal(await locationRepos(dependencies, session.location), repo);
	if (refusal !== null)
		return {
			error: refusal,
		};
	return {
		location:
		{
			...session.location,
			cwd: repo,
			inRepo: true,
		},
	};
}

/** Upstream reads a transcript's edits per repository: those whose directory belongs to the one at `root`. */
async function editsInRepo<
	Edit extends
	{
		path: string;
	},
>(edits: readonly Edit[], root: string, dependencies: SessionDiffHandlerDependencies): Promise<Edit[]>
{
	const directories = [...new Set(edits.map(({path}) => dirname(path)))];
	const resolved = new Map(
		await Promise.all(
			directories.map(
				async (directory) =>
					[
						directory,
						(await dependencies.resolveRepoRoot(directory)) === root
							? await dependencies.resolveDirectory(directory)
							: null,
					] as const,
			),
		),
	);
	return edits.flatMap((edit) =>
	{
		const directory = resolved.get(dirname(edit.path)) ?? null;
		// The root is a real path, so the edit's directory has to be one for its path to be read from there.
		return directory === null
			? []
			: [
					{
						...edit,
						path: join(directory, basename(edit.path)),
					},
				];
	});
}

function displayPath(path: string, cwd: string): string
{
	const relativePath = relative(cwd, path);
	return relativePath === "" || relativePath.startsWith("..") || isAbsolute(relativePath) ? path : relativePath;
}

function countPatchLines(patch: string): number
{
	if (patch === "") return 0;
	return patch.endsWith("\n") ? patch.split("\n").length - 1 : patch.split("\n").length;
}

function toResponseFile(file: DiffFile, inline: boolean): SessionDiffFile
{
	const patchLineCount = countPatchLines(file.patch);
	const patch = inline || patchLineCount <= INLINE_PATCH_LINE_LIMIT ? file.patch : null;
	const base =
	{
		path: file.path,
		status: file.status,
		additions: file.additions,
		deletions: file.deletions,
		binary: file.binary,
		patchLineCount,
		patch,
	};
	const response: SessionDiffFile =
		file.oldPath === undefined
			? base
			:
				{
					...base,
					oldPath: file.oldPath,
				};
	if (file.modeChange !== undefined) response.modeChange = file.modeChange;
	if (file.whitespaceOnly === true) response.whitespaceOnly = true;
	return response;
}

type ResolvedDiff =
	|
	  {
			kind: "ok";
			scope: string;
			source: SessionDiffResponse["source"];
			root: string;
			files: DiffFile[];
			/** The git scope served, when the diff came from the checkout. */
			gitScope?: DiffScope;
	  }
	|
	  {
			kind: "error";
			response: Response;
	  };

async function sessionEditsDiff(
	dependencies: SessionDiffHandlerDependencies,
	location: SessionLocation,
	scope: Extract<
		SessionDiffScope,
		{
			kind: "session" | "turn";
		}
	>,
): Promise<ResolvedDiff>
{
	const records = await dependencies.readRecords(location.filePath);
	let uuids: Set<string> | undefined;
	if (scope.kind === "turn")
	{
		const found = findTurnUuids(records, scope.uuid);
		if (found === null)
			return {
				kind: "error",
				response: errorResponse("Turn not found", 404),
			};
		uuids = found;
	}
	const edits = aggregateSessionEdits(
		records,
		uuids === undefined
			? {}
			:
				{
					turnUuids: uuids,
				},
	);
	const listed = location.inRepo === true ? await editsInRepo(edits, location.cwd, dependencies) : edits;
	const files = listed.map((file): DiffFile => (
	{
		path: displayPath(file.path, location.cwd),
		status: file.status,
		additions: file.additions,
		deletions: file.deletions,
		binary: false,
		patch: file.patch,
	}));
	const root = (await dependencies.resolveDirectory(location.cwd)) ?? location.cwd;
	return {
		kind: "ok",
		scope: formatDiffScope(scope),
		source: "session-edits",
		root,
		files,
	};
}

async function resolveDiff(
	dependencies: SessionDiffHandlerDependencies,
	location: SessionLocation,
	scope: SessionDiffScope,
	hideWhitespace: boolean,
): Promise<ResolvedDiff>
{
	if (scope.kind === "session" || scope.kind === "turn")
	{
		return sessionEditsDiff(dependencies, location, scope);
	}

	const fallback = async () =>
		sessionEditsDiff(
			dependencies,
			location,
			{
				kind: "session",
			},
		);
	const directory = await dependencies.resolveDirectory(location.cwd);
	if (directory === null) return fallback();

	let diff: ScopeDiff | NoGit;
	try
	{
		diff = await dependencies.buildScopeDiff(
			directory,
			scope,
			{
				hideWhitespace,
			},
		);
	}
	catch (error)
	{
		if (scope.kind !== "commit") throw error;
		return {
			kind: "error",
			response: errorResponse("Commit not found", 404),
		};
	}
	if (diff.kind === "no-git") return fallback();
	const root = (await dependencies.resolveRepoRoot(directory)) ?? directory;
	return {
		kind: "ok",
		scope: formatDiffScope(scope),
		source: "git",
		root,
		files: diff.files,
		gitScope: scope,
	};
}

function fileLocation({path, oldPath, status}: DiffFile): Pick<DiffFile, "path" | "oldPath" | "status">
{
	return oldPath === undefined
		?
			{
				path,
				status,
			}
		:
			{
				path,
				oldPath,
				status,
			};
}

/** `GET /api/sessions/$id/diff?scope=…&ws=0|1[&file=<path>[&lines=1]][&repo=<root>]` */
export async function handleSessionDiffRequest(
	sessionId: string,
	parameters: URLSearchParams,
	dependencies?: SessionDiffHandlerDependencies,
): Promise<Response>
{
	if (!sessionId) return errorResponse("A session id is required", 400);
	const scope = parseDiffScope(parameters.get("scope") ?? "branch");
	if (scope === null) return errorResponse("Invalid diff scope", 400);
	const ws = parameters.get("ws") ?? "0";
	if (ws !== "0" && ws !== "1") return errorResponse("Invalid ws flag", 400);

	const resolvedDependencies = dependencies ?? defaultDependencies();
	const session = await findSessionInRepo(resolvedDependencies, sessionId, parameters.get("repo"));
	if ("error" in session) return session.error;

	const diff = await resolveDiff(resolvedDependencies, session.location, scope, ws === "1");
	if (diff.kind === "error") return diff.response;

	const filePath = parameters.get("file");
	if (filePath !== null)
	{
		const file = diff.files.find((candidate) => candidate.path === filePath);
		if (file === undefined) return errorResponse("File not in diff", 404);
		if (parameters.get("lines") === "1")
		{
			// Upstream desktop `getDiffFileContent(cwd, mergeBase, path, prevPath)`: session edits have no checkout to read.
			if (diff.gitScope === undefined) return errorResponse("No checkout", 404);
			const sides = await resolvedDependencies.readDiffFileSides(diff.root, diff.gitScope, fileLocation(file));
			if (sides === null) return errorResponse("File not in diff", 404);
			return jsonResponse(
				SessionDiffFileLinesResponseSchema.parse(
					{
						scope: diff.scope,
						...sides,
					},
				),
			);
		}
		return jsonResponse(
			SessionDiffFileResponseSchema.parse(
				{
					scope: diff.scope,
					root: diff.root,
					file: toResponseFile(file, true),
				},
			),
		);
	}

	const files = diff.files.map((file) => toResponseFile(file, false));
	return jsonResponse(
		SessionDiffResponseSchema.parse(
			{
				scope: diff.scope,
				source: diff.source,
				root: diff.root,
				stats:
				{
					files: files.length,
					additions: files.reduce((sum, file) => sum + file.additions, 0),
					deletions: files.reduce((sum, file) => sum + file.deletions, 0),
				},
				files,
			},
		),
	);
}

/** `GET /api/sessions/$id/diff/images?path=<path>&scope=…[&repo=<root>]`: a changed image's bytes before and after, as data URLs. */
export async function handleSessionDiffImagesRequest(
	sessionId: string,
	parameters: URLSearchParams,
	dependencies?: SessionDiffHandlerDependencies,
): Promise<Response>
{
	if (!sessionId) return errorResponse("A session id is required", 400);
	const scope = parseDiffScope(parameters.get("scope") ?? "branch");
	if (scope === null) return errorResponse("Invalid diff scope", 400);
	const path = parameters.get("path") ?? "";
	const contentType = imageContentType(path);
	if (contentType === null) return errorResponse("Not an image path", 400);

	const resolvedDependencies = dependencies ?? defaultDependencies();
	const session = await findSessionInRepo(resolvedDependencies, sessionId, parameters.get("repo"));
	if ("error" in session) return session.error;

	const diff = await resolveDiff(resolvedDependencies, session.location, scope, false);
	if (diff.kind === "error") return diff.response;
	const file = diff.files.find((candidate) => candidate.path === path);
	if (file === undefined) return errorResponse("File not in diff", 404);
	if (diff.gitScope === undefined) return errorResponse("No checkout", 404);
	const images = await resolvedDependencies.readDiffFileImages(diff.root, diff.gitScope, fileLocation(file));
	if (images === null) return errorResponse("File not in diff", 404);

	// A rename can change the extension, so each side is typed by its own path.
	const beforeType = imageContentType(file.oldPath ?? path);
	return jsonResponse(
		SessionDiffFileImagesResponseSchema.parse(
			{
				before: beforeType === null ? null : dataUrl(beforeType, images.before),
				after: dataUrl(contentType, images.after),
			},
		),
	);
}

function dataUrl(contentType: string, bytes: Buffer | null): string | null
{
	return bytes === null ? null : `data:${contentType};base64,${bytes.toString("base64")}`;
}

/** `GET /api/sessions/$id/diff/scopes[?repo=<root>]` */
export async function handleSessionDiffScopesRequest(
	sessionId: string,
	parameters: URLSearchParams,
	dependencies?: SessionDiffHandlerDependencies,
): Promise<Response>
{
	if (!sessionId) return errorResponse("A session id is required", 400);
	const resolvedDependencies = dependencies ?? defaultDependencies();
	const session = findSession(resolvedDependencies.index, sessionId);
	if ("error" in session) return session.error;

	const repos = await locationRepos(resolvedDependencies, session.location);
	const repo = parameters.get("repo");
	const refusal = repoRefusal(repos, repo);
	if (refusal !== null) return refusal;

	const directory = await resolvedDependencies.resolveDirectory(repo ?? session.location.cwd);
	const scopes: DiffScopes | NoGit =
		directory === null
			?
				{
					kind: "no-git",
				}
			: await resolvedDependencies.listScopes(directory);
	return jsonResponse(
		SessionDiffScopesResponseSchema.parse(
			{
				...scopes,
				kind: scopes.kind === "no-git" ? "no-git" : "git",
				repos,
			},
		),
	);
}
