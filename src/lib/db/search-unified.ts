import {randomUUID} from "node:crypto";
import {basename, relative, sep} from "node:path";
import {sql, type SQL} from "drizzle-orm";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import type {UnifiedSearchDate, UnifiedSearchItem} from "../api/search";
import type {UnifiedSearchParams} from "../api/search-params";
import {toMdSlug} from "../md-slug";
import type {Snippet, TextMatch} from "../search-text";
import {comparePaletteRows, matchPaletteSession, paletteRank, paletteTokens, paletteWeaker} from "../palette-rank";
import {ownRepositoryPr, readOriginRepoName} from "../session-own-pr";
import
{
	listPaletteSessionCandidates,
	searchMessageContentSessions,
	toFtsQuery,
	tokenizeFileSearchQuery,
	type PaletteSessionCandidate,
} from "./queries";
import type * as schema from "./schema";

type IndexDb = BetterSQLite3Database<typeof schema>;

const SNIPPET_TOKENS = 24;
/** Upstream's ⌘K window (c170e20a8 `Y`): folders and branches match only the 50 newest unarchived and 50 newest archived sessions. */
const PALETTE_NAME_WINDOW = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

interface Sentinels
{
	open: string;
	close: string;
}

interface ProjectRow
{
	id: string;
	name: string;
	project_path: string | null;
}

interface TitleHitRow
{
	session_id: string;
	project_id: string;
	mtime_ms: number;
	archived: 0 | 1;
	title_highlight: string;
	prompt_snippet: string;
	summary_snippet: string;
}

interface MessageHitRow
{
	session_id: string;
	project_id: string;
	mtime_ms: number;
	archived: 0 | 1;
	title: string;
	message_snippet: string;
}

interface DocHitRow
{
	path: string;
	kind: "plan" | "memory";
	project_id: string;
	mtime_ms: number;
	title_highlight: string;
	content_snippet: string;
}

interface FileHitRow
{
	path: string;
	file_snippet: string;
	mtime_ms: number;
}

/**
 * Converts FTS5 `highlight()`/`snippet()` output delimited by `sentinels` into
 * plain text plus the matched ranges, as UTF-16 offsets into that text.
 */
function parseHighlighted(highlighted: string, sentinels: Sentinels): Snippet
{
	let text = "";
	const matches: TextMatch[] = [];
	let index = 0;
	while (index < highlighted.length)
	{
		const openIndex = highlighted.indexOf(sentinels.open, index);
		if (openIndex === -1) break;
		const closeIndex = highlighted.indexOf(sentinels.close, openIndex + sentinels.open.length);
		if (closeIndex === -1) break;
		text += highlighted.slice(index, openIndex);
		const start = text.length;
		text += highlighted.slice(openIndex + sentinels.open.length, closeIndex);
		matches.push(
			{
				start,
				end: text.length,
			},
		);
		index = closeIndex + sentinels.close.length;
	}
	text += highlighted.slice(index);
	return {
		text,
		matches,
	};
}

function escapeRegExp(value: string): string
{
	return value.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Case-insensitive, non-overlapping occurrences of any term in `text`. */
function substringMatches(text: string, terms: readonly string[]): TextMatch[]
{
	if (terms.length === 0) return [];
	const pattern = new RegExp(terms.map(escapeRegExp).join("|"), "giu");
	const matches: TextMatch[] = [];
	for (const match of text.matchAll(pattern))
	{
		matches.push(
			{
				start: match.index,
				end: match.index + match[0].length,
			},
		);
	}
	return matches;
}

function dateCutoff(date: UnifiedSearchDate | undefined, now: number): number | null
{
	if (date === undefined) return null;
	if (date === "today")
	{
		const today = new Date(now);
		return new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
	}
	return now - (date === "week" ? 7 : 30) * DAY_MS;
}

function sessionFilters(project: string | undefined, cutoff: number | null, archived: boolean): SQL
{
	const projectFilter = project === undefined ? sql`` : sql` AND s.project_id = ${project}`;
	const dateFilter = cutoff === null ? sql`` : sql` AND s.mtime_ms >= ${cutoff}`;
	const archivedFilter = archived ? sql` AND s.id IN (SELECT session_id FROM archived_sessions)` : sql``;
	return sql`${projectFilter}${dateFilter}${archivedFilter}`;
}

function usableSnippet(highlighted: string, title: string, sentinels: Sentinels): Snippet | null
{
	const snippet = parseHighlighted(highlighted, sentinels);
	if (snippet.matches.length === 0 || snippet.text === title) return null;
	return snippet;
}

function searchSessions(
	db: IndexDb,
	ftsQuery: string,
	terms: readonly string[],
	params: UnifiedSearchParams,
	cutoff: number | null,
	projectNames: Map<string, string>,
	sentinels: Sentinels,
): UnifiedSearchItem[]
{
	const filters = sessionFilters(params.project, cutoff, params.archived === true);
	const {open, close} = sentinels;

	const titleRows = db.all<TitleHitRow>(
		sql`SELECT s.id AS session_id, s.project_id, s.mtime_ms,
				s.id IN (SELECT session_id FROM archived_sessions) AS archived,
				highlight(sessions_fts, 1, ${open}, ${close}) AS title_highlight,
				snippet(sessions_fts, 2, ${open}, ${close}, '...', ${SNIPPET_TOKENS}) AS prompt_snippet,
				snippet(sessions_fts, 3, ${open}, ${close}, '...', ${SNIPPET_TOKENS}) AS summary_snippet
			FROM sessions_fts
			JOIN sessions s ON s.id = sessions_fts.session_id
			WHERE sessions_fts MATCH ${ftsQuery}${filters}
			ORDER BY bm25(sessions_fts), s.mtime_ms DESC
			LIMIT ${params.limit}`,
	);

	const messageHits = searchMessageContentSessions(
		db,
		terms,
		{
			sessionFilters: sql` AND s.id IS NOT NULL${filters}`,
			limit: params.limit + titleRows.length,
			snippet:
			{
				open,
				close,
				tokens: SNIPPET_TOKENS,
			},
		},
	);
	const messageRows: MessageHitRow[] = messageHits.map((hit) => (
	{
		session_id: hit.session_id,
		project_id: hit.project_id ?? "",
		mtime_ms: hit.mtime_ms ?? 0,
		archived: hit.archived,
		title: hit.title ?? hit.session_id,
		message_snippet: hit.snippet,
	}));

	const messageSnippets = new Map<string, Snippet>();
	for (const row of messageRows)
	{
		if (messageSnippets.has(row.session_id)) continue;
		messageSnippets.set(row.session_id, parseHighlighted(row.message_snippet, sentinels));
	}

	const items: UnifiedSearchItem[] = [];
	const seen = new Set<string>();
	const baseItem = (row: TitleHitRow | MessageHitRow) => (
	{
		kind: "session" as const,
		id: row.session_id,
		projectId: row.project_id,
		projectName: projectNames.get(row.project_id) ?? row.project_id,
		mtime: new Date(row.mtime_ms).toISOString(),
		archived: row.archived === 1,
	});

	for (const row of titleRows)
	{
		if (seen.has(row.session_id)) continue;
		seen.add(row.session_id);
		const title = parseHighlighted(row.title_highlight, sentinels);
		const snippet =
			usableSnippet(row.summary_snippet, title.text, sentinels) ??
			usableSnippet(row.prompt_snippet, title.text, sentinels) ??
			messageSnippets.get(row.session_id) ??
			null;
		const item: UnifiedSearchItem =
		{
			...baseItem(row),
			title: title.text,
			titleMatches: title.matches,
		};
		if (snippet !== null) item.snippet = snippet;
		items.push(item);
	}

	for (const row of messageRows)
	{
		if (seen.has(row.session_id)) continue;
		seen.add(row.session_id);
		const snippet = messageSnippets.get(row.session_id);
		const item: UnifiedSearchItem =
		{
			...baseItem(row),
			title: row.title,
			titleMatches: [],
		};
		if (snippet !== undefined) item.snippet = snippet;
		items.push(item);
	}

	return items;
}

/** The session if upstream's literal pass matches it, without a foreign PR; folder and branch count only inside the window. */
function matchCandidate(
	candidate: PaletteSessionCandidate,
	inWindow: boolean,
	tokens: readonly string[],
): PaletteSessionCandidate | null
{
	const match = matchPaletteSession(candidate, tokens);
	if (match === null || (match.foundBy !== undefined && !inWindow)) return null;
	// The origin read touches the disk, so only matched sessions pay for it. A foreign PR is not the session's own.
	const {pr, cwd} = candidate;
	if (pr === undefined || cwd === undefined || ownRepositoryPr(pr, readOriginRepoName(cwd)) !== null)
	{
		return candidate;
	}
	return matchCandidate(
		{
			...candidate,
			pr: undefined,
		},
		inWindow,
		tokens,
	);
}

/** Upstream's literal ⌘K session pass over every session: titles and PR numbers, then folders and branches, in its rank order. */
function searchPaletteSessions(db: IndexDb, params: UnifiedSearchParams, cutoff: number | null): UnifiedSearchItem[]
{
	const {query} = params;
	const tokens = paletteTokens(query);
	const windowCounts =
	{
		active: 0,
		archived: 0,
	};
	return listPaletteSessionCandidates(db)
		.flatMap((session) =>
		{
			const inWindow = ++windowCounts[session.archived ? "archived" : "active"] <= PALETTE_NAME_WINDOW;
			if (params.project !== undefined && session.project !== params.project) return [];
			if (cutoff !== null && session.mtimeMs < cutoff) return [];
			if (params.archived === true && !session.archived) return [];
			const candidate = matchCandidate(session, inWindow, tokens);
			if (candidate === null) return [];
			const rank = paletteRank(candidate.title, query, tokens, candidate.pr?.number);
			return [
				{
					candidate,
					rank,
					weaker: paletteWeaker(candidate.title, query, tokens, rank, candidate.pr?.number),
					archived: candidate.archived,
					mtime: new Date(candidate.mtimeMs).toISOString(),
				},
			];
		})
		.toSorted((left, right) => left.rank - right.rank || comparePaletteRows(left, right))
		.slice(0, params.limit)
		.map(({candidate, mtime}) => (
		{
			kind: "session" as const,
			id: candidate.id,
			title: candidate.title,
			titleMatches: substringMatches(candidate.title, tokens),
			projectId: candidate.project,
			projectName: candidate.projectName,
			mtime,
			archived: candidate.archived,
			...(candidate.pr === undefined
				? {}
				:
					{
						prNumber: candidate.pr.number,
					}),
		}));
}

/** Puts the literal hits first, each with the snippet its full-text hit found. */
function leadWithLiteralHits(
	literal: readonly UnifiedSearchItem[],
	fetched: readonly UnifiedSearchItem[],
): UnifiedSearchItem[]
{
	const fetchedById = new Map(fetched.map((item) => [item.id, item]));
	const literalIds = new Set(literal.map((item) => item.id));
	return [
		...literal.map((item) => (
		{
			...fetchedById.get(item.id),
			...item,
		})),
		...fetched.filter((item) => !literalIds.has(item.id)),
	];
}

function docHref(row: DocHitRow): string
{
	const slug = toMdSlug(basename(row.path));
	return row.kind === "plan" ? `/plan/${slug}` : `/memory/${row.project_id}/${slug}`;
}

function searchDocs(
	db: IndexDb,
	ftsQuery: string,
	kinds: ReadonlyArray<DocHitRow["kind"]>,
	params: UnifiedSearchParams,
	cutoff: number | null,
	projectNames: Map<string, string>,
	sentinels: Sentinels,
): UnifiedSearchItem[]
{
	const {open, close} = sentinels;
	const kindFilter = sql` AND d.kind IN (${sql.join(
		kinds.map((kind) => sql`${kind}`),
		sql`, `,
	)})`;
	const projectFilter = params.project === undefined ? sql`` : sql` AND d.project_id = ${params.project}`;
	const dateFilter = cutoff === null ? sql`` : sql` AND d.mtime_ms >= ${cutoff}`;

	const rows = db.all<DocHitRow>(
		sql`SELECT d.path, d.kind, d.project_id, d.mtime_ms,
				highlight(docs_fts, 2, ${open}, ${close}) AS title_highlight,
				snippet(docs_fts, 3, ${open}, ${close}, '...', ${SNIPPET_TOKENS}) AS content_snippet
			FROM docs_fts
			JOIN docs_content d ON d.id = docs_fts.rowid
			WHERE docs_fts MATCH ${ftsQuery}${kindFilter}${projectFilter}${dateFilter}
			ORDER BY bm25(docs_fts), d.mtime_ms DESC
			LIMIT ${params.limit}`,
	);

	return rows.map((row) =>
	{
		const title = parseHighlighted(row.title_highlight, sentinels);
		const item: UnifiedSearchItem =
		{
			kind: row.kind,
			id: row.path,
			title: title.text,
			titleMatches: title.matches,
			href: docHref(row),
			projectId: row.project_id,
			projectName: row.project_id === "" ? "" : (projectNames.get(row.project_id) ?? row.project_id),
			mtime: new Date(row.mtime_ms).toISOString(),
		};
		const snippet = parseHighlighted(row.content_snippet, sentinels);
		if (snippet.matches.length > 0) item.snippet = snippet;
		return item;
	});
}

function isWithin(path: string, root: string): boolean
{
	return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

function owningProject(path: string, projects: readonly ProjectRow[]): ProjectRow | null
{
	let best: ProjectRow | null = null;
	for (const project of projects)
	{
		if (project.project_path === null || !isWithin(path, project.project_path)) continue;
		if (best === null || project.project_path.length > (best.project_path?.length ?? 0))
		{
			best = project;
		}
	}
	return best;
}

function searchFiles(
	db: IndexDb,
	ftsQuery: string,
	terms: readonly string[],
	params: UnifiedSearchParams,
	cutoff: number | null,
	projects: readonly ProjectRow[],
	sentinels: Sentinels,
): UnifiedSearchItem[]
{
	let scopeFilter = sql``;
	if (params.project !== undefined)
	{
		const root = projects.find((project) => project.id === params.project)?.project_path ?? null;
		if (root === null) return [];
		const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
		scopeFilter = sql` AND (file_content_fts.path = ${root}
				OR substr(file_content_fts.path, 1, ${prefix.length}) = ${prefix})`;
	}
	const dateFilter = cutoff === null ? sql`` : sql` AND COALESCE(indexed_files.mtime_ms, 0) >= ${cutoff}`;

	const rows = db.all<FileHitRow>(
		sql`SELECT file_content_fts.path AS path,
				snippet(file_content_fts, 1, ${sentinels.open}, ${sentinels.close}, '...', ${SNIPPET_TOKENS}) AS file_snippet,
				COALESCE(indexed_files.mtime_ms, 0) AS mtime_ms
			FROM file_content_fts
			LEFT JOIN indexed_files ON indexed_files.path = 'file-content:' || file_content_fts.path
			WHERE file_content_fts MATCH ${ftsQuery}${scopeFilter}${dateFilter}
			ORDER BY bm25(file_content_fts), mtime_ms DESC
			LIMIT ${params.limit}`,
	);

	return rows.map((row) =>
	{
		const project = owningProject(row.path, projects);
		const title = project?.project_path == null ? row.path : relative(project.project_path, row.path);
		const snippet = parseHighlighted(row.file_snippet, sentinels);
		return {
			kind: "file",
			id: row.path,
			title,
			titleMatches: substringMatches(title, terms),
			snippet,
			projectId: project?.id ?? "",
			projectName: project?.name ?? "",
			mtime: new Date(row.mtime_ms).toISOString(),
		};
	});
}

/**
 * Unified search over sessions (title FTS merged with transcript FTS, one item
 * per session with title hits first), plans and memories (`docs_fts`), and
 * indexed files. A palette search leads with upstream's literal session matches.
 */
export function searchUnifiedDb(db: IndexDb, params: UnifiedSearchParams, now: number): UnifiedSearchItem[]
{
	const terms = tokenizeFileSearchQuery(params.query);
	if (terms.length === 0) return [];

	const ftsQuery = toFtsQuery(terms);
	const cutoff = dateCutoff(params.date, now);
	const identifier = randomUUID();
	const sentinels: Sentinels =
	{
		open: `${identifier}-open`,
		close: `${identifier}-close`,
	};
	const projects = db.all<ProjectRow>(sql`SELECT id, name, project_path FROM projects`);
	const projectNames = new Map(projects.map((project) => [project.id, project.name]));

	const items: UnifiedSearchItem[] = [];
	if (params.type === "all" || params.type === "sessions")
	{
		const fetched = searchSessions(db, ftsQuery, terms, params, cutoff, projectNames, sentinels);
		items.push(
			...(params.palette === true
				? leadWithLiteralHits(searchPaletteSessions(db, params, cutoff), fetched)
				: fetched),
		);
	}
	// Archiving applies to sessions only, so the Archived filter leaves no plan, memory or file hits.
	if (params.archived === true) return items.slice(0, params.limit);
	const docKinds: Array<DocHitRow["kind"]> = [];
	if (params.type === "all" || params.type === "plans") docKinds.push("plan");
	if (params.type === "all" || params.type === "memories") docKinds.push("memory");
	if (docKinds.length > 0)
	{
		items.push(...searchDocs(db, ftsQuery, docKinds, params, cutoff, projectNames, sentinels));
	}
	if (params.type === "all" || params.type === "files")
	{
		items.push(...searchFiles(db, ftsQuery, terms, params, cutoff, projects, sentinels));
	}
	return items.slice(0, params.limit);
}
