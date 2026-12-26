import {type QueryClient, queryOptions} from "@tanstack/react-query";
import {z} from "zod";
import {apiFetch} from "./client";

// The pane layout parses persisted scopes on the cold load; the rest of this API loads with the Changes pane.
export {formatDiffScope, parseDiffScope, type SessionDiffScope} from "../diff-scope";

const SessionDiffFileSchema = z
	.object(
		{
			path: z.string(),
			oldPath: z.string().optional(),
			status: z.enum(["added", "deleted", "modified", "renamed"]),
			additions: z.number().int().nonnegative(),
			deletions: z.number().int().nonnegative(),
			binary: z.boolean(),
			/** `old mode` → `new mode` from the patch header (upstream `$i`). */
			modeChange: z
				.object(
					{
						previous: z.string(),
						next: z.string(),
					},
				)
				.strict()
				.optional(),
			/** Hide whitespace folded every hunk away; additions/deletions stay unfolded. */
			whitespaceOnly: z.boolean().optional(),
			patchLineCount: z.number().int().nonnegative(),
			/** Null when the patch is too large to inline; fetch it with `&file=<path>`. */
			patch: z.string().nullable(),
		},
	)
	.strict();

export type SessionDiffFile = z.infer<typeof SessionDiffFileSchema>;

export const SessionDiffResponseSchema = z
	.object(
		{
			/** The scope actually served; `session` when a git scope fell back because the repo is gone. */
			scope: z.string(),
			source: z.enum(["git", "session-edits"]),
			/** What relative file paths are relative to: the repository toplevel for git, the session cwd for session edits. */
			root: z.string(),
			stats: z
				.object(
					{
						files: z.number().int().nonnegative(),
						additions: z.number().int().nonnegative(),
						deletions: z.number().int().nonnegative(),
					},
				)
				.strict(),
			files: z.array(SessionDiffFileSchema),
		},
	)
	.strict();

export type SessionDiffResponse = z.infer<typeof SessionDiffResponseSchema>;

export const SessionDiffFileResponseSchema = z
	.object(
		{
			scope: z.string(),
			root: z.string(),
			file: SessionDiffFileSchema,
		},
	)
	.strict();

export type SessionDiffFileResponse = z.infer<typeof SessionDiffFileResponseSchema>;

/** Both sides of one diff file (`&lines=1`); a side is null when it couldn't be read. */
export const SessionDiffFileLinesResponseSchema = z
	.object(
		{
			scope: z.string(),
			oldText: z.string().nullable(),
			newText: z.string().nullable(),
		},
	)
	.strict();

type SessionDiffFileLinesResponse = z.infer<typeof SessionDiffFileLinesResponseSchema>;

/** An image file's bytes on both sides of its diff, as `data:` URLs; a side is null when it has none to show. */
export const SessionDiffFileImagesResponseSchema = z
	.object(
		{
			before: z.string().nullable(),
			after: z.string().nullable(),
		},
	)
	.strict();

/** A diff path made absolute against the response's `root`; absolute paths (outside-cwd session edits) pass through. */
export function resolveAbsoluteDiffPath(root: string, path: string): string
{
	if (path.startsWith("/")) return path;
	return `${root.replace(/\/+$/, "")}/${path}`;
}

const SessionDiffCommitSchema = z
	.object(
		{
			sha: z.string(),
			shortSha: z.string(),
			subject: z.string(),
			author: z.string(),
			date: z.string(),
		},
	)
	.strict();

/** A repository the session touched; the primary one holds the session's cwd. */
const SessionRepoSchema = z
	.object(
		{
			root: z.string(),
			primary: z.boolean(),
		},
	)
	.strict();

export type SessionRepo = z.infer<typeof SessionRepoSchema>;

export const SessionDiffScopesResponseSchema = z.discriminatedUnion("kind", [
	z
		.object(
			{
				kind: z.literal("git"),
				base: z.string(),
				baseRef: z.string(),
				mergeBase: z.string(),
				head: z.string().nullable(),
				uncommittedAvailable: z.boolean(),
				commits: z.array(SessionDiffCommitSchema),
				totalCommits: z.number().int().nonnegative(),
				repos: z.array(SessionRepoSchema),
			},
		)
		.strict(),
	z
		.object(
			{
				kind: z.literal("no-git"),
				repos: z.array(SessionRepoSchema),
			},
		)
		.strict(),
]);

export type SessionDiffScopesResponse = z.infer<typeof SessionDiffScopesResponseSchema>;

export const SessionDiffErrorResponseSchema = z
	.object(
		{
			error: z.string(),
		},
	)
	.strict();

export interface SessionDiffQueryFlags
{
	hideWhitespace?: boolean;
	/** The root of one of the scopes response's `repos`, to diff in place of the session's cwd. */
	repo?: string | undefined;
}

const sessionDiffQueryKeys =
{
	all: (sessionId: string) => ["sessions", sessionId, "diff"] as const,
	/** Null stands for the session's cwd. */
	repo: (sessionId: string, repo: string | undefined) => ["sessions", sessionId, "diff", repo ?? null] as const,
	diff: (sessionId: string, repo: string | undefined, scope: string, hideWhitespace: boolean) =>
		[...sessionDiffQueryKeys.repo(sessionId, repo), scope, hideWhitespace] as const,
	file: (
		sessionId: string,
		repo: string | undefined,
		scope: string,
		hideWhitespace: boolean,
		path: string,
		contentKey: string,
	) => [...sessionDiffQueryKeys.diff(sessionId, repo, scope, hideWhitespace), "file", path, contentKey] as const,
	lines: (sessionId: string, repo: string | undefined, scope: string, path: string, contentKey: string) =>
		[...sessionDiffQueryKeys.repo(sessionId, repo), scope, "lines", path, contentKey] as const,
	images: (sessionId: string, repo: string | undefined, scope: string, path: string) =>
		[...sessionDiffQueryKeys.repo(sessionId, repo), scope, "images", path] as const,
	scopes: (sessionId: string, repo: string | undefined) =>
		[...sessionDiffQueryKeys.repo(sessionId, repo), "scopes"] as const,
};

interface DiffUrlOptions extends SessionDiffQueryFlags
{
	file?: string;
	lines?: boolean;
}

function diffUrl(
	sessionId: string,
	scope: string,
	{hideWhitespace = false, repo, file, lines = false}: DiffUrlOptions,
): string
{
	const parameters = new URLSearchParams(
		{
			scope,
			ws: hideWhitespace ? "1" : "0",
		},
	);
	if (file !== undefined) parameters.set("file", file);
	if (lines) parameters.set("lines", "1");
	if (repo !== undefined) parameters.set("repo", repo);
	return `/api/sessions/${encodeURIComponent(sessionId)}/diff?${parameters.toString()}`;
}

export const sessionDiffQueryOptions = (
	sessionId: string,
	scope: string,
	{hideWhitespace = false, repo}: SessionDiffQueryFlags = {},
) =>
	queryOptions(
		{
			queryKey: sessionDiffQueryKeys.diff(sessionId, repo, scope, hideWhitespace),
			queryFn: async () =>
				apiFetch(
					diffUrl(
						sessionId,
						scope,
						{
							hideWhitespace,
							repo,
						},
					),
					SessionDiffResponseSchema,
				),
		},
	);

export const fetchSessionDiffFile = async (
	sessionId: string,
	scope: string,
	path: string,
	hideWhitespace: boolean,
	repo?: string,
) =>
	apiFetch(
		diffUrl(
			sessionId,
			scope,
			{
				hideWhitespace,
				repo,
				file: path,
			},
		),
		SessionDiffFileResponseSchema,
	);

export const fetchSessionDiffFileLines = async (sessionId: string, scope: string, path: string, repo?: string) =>
	apiFetch(
		diffUrl(
			sessionId,
			scope,
			{
				repo,
				file: path,
				lines: true,
			},
		),
		SessionDiffFileLinesResponseSchema,
	);

/** Upstream `ld`: how long a fetched patch is reused before a remount fetches it again. */
const FILE_PATCH_STALE_TIME = 30_000;

export interface SessionDiffFileFlags extends SessionDiffQueryFlags
{
	/** Upstream `Ca`'s `contentHash`: identifies the file's change, so an unchanged file reuses its fetched patch. */
	contentKey: string;
}

/**
 * One file's full patch, for files whose patch was omitted from the list response. While a changed file's patch
 * loads, its previous patch stands in as placeholder data (upstream `cd`).
 */
export const sessionDiffFileQueryOptions = (
	sessionId: string,
	scope: string,
	path: string,
	{hideWhitespace = false, repo, contentKey}: SessionDiffFileFlags,
) =>
	queryOptions(
		{
			queryKey: sessionDiffQueryKeys.file(sessionId, repo, scope, hideWhitespace, path, contentKey),
			queryFn: async () => fetchSessionDiffFile(sessionId, scope, path, hideWhitespace, repo),
			staleTime: (query) => (query.state.data?.file.patch === null ? 0 : FILE_PATCH_STALE_TIME),
			placeholderData: (previous, previousQuery) =>
			{
				if (previousQuery === undefined) return undefined;
				const [, previousSessionId, , previousRepo, , , , previousPath] = previousQuery.queryKey;
				const sameFile =
					previousSessionId === sessionId && previousRepo === (repo ?? null) && previousPath === path;
				return sameFile ? previous : undefined;
			},
		},
	);

/** Upstream `td`'s line cache lifetime: five minutes after the last diff that used it. */
const FILE_LINES_GC_TIME = 300_000;
/** Upstream `id`: how soon to recheck a side that should exist but couldn't be read. */
const MISSING_SIDE_STALE_TIME = 30_000;

export interface SessionDiffFileLinesFlags extends Pick<SessionDiffQueryFlags, "repo">
{
	/** Upstream `ed`: identifies the patch the lines are read for, so a changed file reads them afresh. */
	contentKey: string;
	/** The file's status: an added file has no old side and a deleted one no new side. */
	status?: SessionDiffFile["status"];
}

/** Upstream `id`: keep readable sides forever, recheck a missing expected side after 30s, never trust a null. */
function fileLinesStaleTime(data: SessionDiffFileLinesResponse | null | undefined, status: SessionDiffFile["status"])
{
	if (data === null) return 0;
	if (data === undefined) return Infinity;
	const oldMissing = data.oldText === null && status !== "added";
	const newMissing = data.newText === null && status !== "deleted";
	return oldMissing || newMissing ? MISSING_SIDE_STALE_TIME : Infinity;
}

/** Both sides of one file of a git scope, which `DiffFile` hydrates a patch-only diff with (upstream `td`). */
export const sessionDiffFileLinesQueryOptions = (
	sessionId: string,
	scope: string,
	path: string,
	{contentKey, status = "modified", repo}: SessionDiffFileLinesFlags,
) =>
	queryOptions(
		{
			queryKey: sessionDiffQueryKeys.lines(sessionId, repo, scope, path, contentKey),
			queryFn: async () => fetchSessionDiffFileLines(sessionId, scope, path, repo),
			gcTime: FILE_LINES_GC_TIME,
			staleTime: (query) => fileLinesStaleTime(query.state.data, status),
		},
	);

/** An image file's bytes on both sides of a git scope, dropped once no dialog shows them: they can be large. */
export const sessionDiffFileImagesQueryOptions = (sessionId: string, scope: string, path: string, repo?: string) =>
	queryOptions(
		{
			queryKey: sessionDiffQueryKeys.images(sessionId, repo, scope, path),
			queryFn: async () =>
			{
				const parameters = new URLSearchParams(
					{
						path,
						scope,
					},
				);
				if (repo !== undefined) parameters.set("repo", repo);
				return apiFetch(
					`/api/sessions/${encodeURIComponent(sessionId)}/diff/images?${parameters.toString()}`,
					SessionDiffFileImagesResponseSchema,
				);
			},
			gcTime: 0,
		},
	);

export const sessionDiffScopesQueryOptions = (sessionId: string, repo?: string) =>
	queryOptions(
		{
			queryKey: sessionDiffQueryKeys.scopes(sessionId, repo),
			queryFn: async () =>
			{
				const search =
					repo === undefined
						? ""
						: `?${new URLSearchParams(
								{
									repo,
								},
							).toString()}`;
				return apiFetch(
					`/api/sessions/${encodeURIComponent(sessionId)}/diff/scopes${search}`,
					SessionDiffScopesResponseSchema,
				);
			},
		},
	);

/**
 * Upstream c4e0cfada `Je`: rereads what is on show of the session's diffs (file lists, scopes and lazy patches), and
 * marks the rest stale to be reread when next shown. A lazy patch's key can't tell an edit that keeps the line counts.
 */
export async function refreshSessionDiff(queryClient: QueryClient, sessionId: string): Promise<void>
{
	await queryClient.invalidateQueries(
		{
			queryKey: sessionDiffQueryKeys.all(sessionId),
		},
	);
}
