import {useSyncExternalStore} from "react";

import {scrollToDiffLine} from "./diff-scroll-target";
import type {DiffTileId} from "./pane-layout";

/**
 * Comments on Changes pane diff lines, per session. An open comment card is a draft; Save comment queues it, and
 * the session's composer sends the queued comments with its next prompt. Saved comments persist per browser in
 * `localStorage["diff-annotations"]`, as upstream's zustand `persist`; drafts and edit text stay in memory.
 */

export type DiffSide = "additions" | "deletions";

export interface DiffCommentTarget
{
	/** The path in the cwd's diff; absolute for a file of another repository, which Claude could not find by less. */
	path: string;
	/** Another repository's Changes tile, when the comment was made there. */
	tileId?: DiffTileId | undefined;
	/** "file" when the comment was made in the Files pane's source view, which keeps it out of the diffs. */
	source?: "file" | undefined;
	side: DiffSide;
	/** First commented line; the card sits under `endLine ?? line`. */
	line: number;
	endLine?: number | undefined;
	/** The commented lines' text, sent as the comment's fenced snippet. */
	snippet?: string | undefined;
	/** The snippet's fence language. */
	lang?: string | undefined;
}

export interface DiffCommentDraft extends DiffCommentTarget
{
	id: string;
}

/** A saved comment; it serializes as a ReviewComment. */
export interface QueuedDiffComment extends DiffCommentDraft
{
	text: string;
}

export interface DiffComments
{
	drafts: readonly DiffCommentDraft[];
	queued: readonly QueuedDiffComment[];
}

/**
 * The in-memory editing state beside the comments, as upstream's `bodiesBySession`, `editBodiesBySession`
 * and `activeBySession`: draft and edit text survive their card unmounting, and the active card draws the
 * accent border (a saved comment is open for editing while it is active).
 */
export interface DiffCommentEditing
{
	bodies: Readonly<Record<string, string>>;
	editBodies: Readonly<Record<string, string>>;
	activeId: string | null;
	/** Upstream's `setActive({highlightOnly: true})`: a saved card drawn active while it stays in read mode. */
	highlightId: string | null;
}

function basename(path: string): string
{
	return path.slice(path.lastIndexOf("/") + 1) || path;
}

/**
 * Upstream `ma`/`Ei`: a comment's file name and line or range, as "demo.ts:3" or "demo.ts:5-7", marked
 * " (before changes)" when it is on the old side.
 */
export function diffCommentWhere(path: string, line: number, endLine: number | undefined, oldSide: boolean): string
{
	const where = `${basename(path)}:${endLine !== undefined && endLine !== line ? `${line}-${endLine}` : line}`;
	return oldSide ? `${where} (before changes)` : where;
}

const EMPTY: DiffComments =
{
	drafts: [],
	queued: [],
};
const NO_EDITING: DiffCommentEditing =
{
	bodies: {},
	editBodies: {},
	activeId: null,
	highlightId: null,
};

/** Upstream's persist key; the stored shape is `{version: 0, state: {commentsBySession}}`. */
const DIFF_COMMENTS_STORAGE_KEY = "diff-annotations";

const ID_PREFIX = "diff-comment-";

function isRecord(value: unknown): value is Record<string, unknown>
{
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRepoTileId(value: unknown): value is Exclude<DiffTileId, "changes">
{
	return typeof value === "string" && value.startsWith("changes:");
}

/** Reads one stored comment, or undefined when it is malformed (hand-checked to keep zod out of the client bundle). */
function readStoredComment(value: unknown): QueuedDiffComment | undefined
{
	if (!isRecord(value)) return undefined;
	const {id, path, tileId, source, side, line, endLine, snippet, lang, text} = value;
	if (typeof id !== "string" || typeof path !== "string" || typeof text !== "string") return undefined;
	if ((side !== "additions" && side !== "deletions") || typeof line !== "number") return undefined;
	if (tileId !== undefined && !isRepoTileId(tileId)) return undefined;
	if (source !== undefined && source !== "file") return undefined;
	if (endLine !== undefined && typeof endLine !== "number") return undefined;
	if (snippet !== undefined && typeof snippet !== "string") return undefined;
	if (lang !== undefined && typeof lang !== "string") return undefined;
	return {
		id,
		path,
		...(tileId === undefined
			? {}
			:
				{
					tileId,
				}),
		...(source === undefined
			? {}
			:
				{
					source,
				}),
		side,
		line,
		...(endLine === undefined
			? {}
			:
				{
					endLine,
				}),
		...(snippet === undefined
			? {}
			:
				{
					snippet,
				}),
		...(lang === undefined
			? {}
			:
				{
					lang,
				}),
		text,
	};
}

function readStored(value: unknown): Map<string, DiffComments> | undefined
{
	if (!isRecord(value) || value["version"] !== 0 || !isRecord(value["state"])) return undefined;
	const bySession = value["state"]["commentsBySession"];
	if (!isRecord(bySession)) return undefined;
	const restored = new Map<string, DiffComments>();
	for (const [sessionId, stored] of Object.entries(bySession))
	{
		if (!Array.isArray(stored)) return undefined;
		const queued: QueuedDiffComment[] = [];
		for (const item of stored)
		{
			const comment = readStoredComment(item);
			if (comment === undefined) return undefined;
			queued.push(comment);
		}
		if (queued.length > 0)
			restored.set(
				sessionId,
				{
					drafts: [],
					queued,
				},
			);
	}
	return restored;
}

let sessions = new Map<string, DiffComments>();
let editing = new Map<string, DiffCommentEditing>();
const listeners = new Set<() => void>();
let nextId = 1;
let hydrated = false;

function hydrate(): void
{
	if (hydrated) return;
	hydrated = true;
	try
	{
		const raw = localStorage.getItem(DIFF_COMMENTS_STORAGE_KEY);
		if (raw === null) return;
		const restored = readStored(JSON.parse(raw));
		if (restored === undefined) return;
		for (const {queued} of restored.values())
		{
			for (const {id} of queued)
			{
				const n = id.startsWith(ID_PREFIX) ? Number(id.slice(ID_PREFIX.length)) : Number.NaN;
				if (Number.isInteger(n) && n >= nextId) nextId = n + 1;
			}
		}
		sessions = restored;
	}
	catch
	{
		// Unreadable storage or a corrupt value starts empty.
	}
}

function persist(): void
{
	const commentsBySession: Record<string, readonly QueuedDiffComment[]> = {};
	for (const [sessionId, {queued}] of sessions) if (queued.length > 0) commentsBySession[sessionId] = queued;
	try
	{
		localStorage.setItem(
			DIFF_COMMENTS_STORAGE_KEY,
			JSON.stringify(
				{
					version: 0,
					state:
					{
						commentsBySession,
					},
				},
			),
		);
	}
	catch
	{
		// Storage full or blocked: comments stay in memory for this page.
	}
}

function update(sessionId: string, change: (comments: DiffComments) => DiffComments): void
{
	const before = getDiffComments(sessionId);
	const next = change(before);
	sessions = new Map(sessions);
	if (next.drafts.length === 0 && next.queued.length === 0) sessions.delete(sessionId);
	else sessions.set(sessionId, next);
	if (next.queued !== before.queued) persist();
	for (const listener of listeners) listener();
}

function updateEditing(sessionId: string, change: (state: DiffCommentEditing) => DiffCommentEditing): void
{
	const next = change(getDiffCommentEditing(sessionId));
	editing = new Map(editing);
	if (
		Object.keys(next.bodies).length === 0 &&
		Object.keys(next.editBodies).length === 0 &&
		next.activeId === null &&
		next.highlightId === null
	)
		editing.delete(sessionId);
	else editing.set(sessionId, next);
	for (const listener of listeners) listener();
}

/** Drops a draft's text and clears the active card when it was this one. */
function forgetDraft(sessionId: string, id: string): void
{
	updateEditing(sessionId, ({bodies, activeId, ...state}) =>
	{
		const {[id]: _dropped, ...rest} = bodies;
		return {
			...state,
			bodies: rest,
			activeId: activeId === id ? null : activeId,
		};
	});
}

/** Drops a saved comment's edit text and clears the active card when it was this one. */
function forgetEdit(sessionId: string, id: string): void
{
	updateEditing(sessionId, ({editBodies, activeId, highlightId, ...state}) =>
	{
		const {[id]: _dropped, ...rest} = editBodies;
		return {
			...state,
			editBodies: rest,
			activeId: activeId === id ? null : activeId,
			highlightId: highlightId === id ? null : highlightId,
		};
	});
}

/**
 * Upstream `vi(side, endLine)`: a comment's key, the side and last line its card sits under. A Files pane comment and
 * a diff comment on the same line are different comments.
 */
function endsAt(comment: DiffCommentTarget, target: DiffCommentTarget): boolean
{
	return (
		comment.path === target.path &&
		comment.source === target.source &&
		comment.side === target.side &&
		(comment.endLine ?? comment.line) === (target.endLine ?? target.line)
	);
}

/** Whether a comment belongs in `path`'s diff: a Files pane comment shows only in the source view. */
export function isInDiffOf(comment: DiffCommentTarget, path: string): boolean
{
	return comment.path === path && comment.source !== "file";
}

/** Whether a comment belongs in `path`'s Files pane source view. */
export function isInSourceViewOf(comment: DiffCommentTarget, path: string): boolean
{
	return comment.path === path && comment.source === "file";
}

/** Forgets the in-memory comments and edits, as a reload would; saved ones are reread on next use. */
export function resetDiffCommentStore(): void
{
	sessions = new Map();
	editing = new Map();
	nextId = 1;
	hydrated = false;
}

export function getDiffComments(sessionId: string): DiffComments
{
	hydrate();
	return sessions.get(sessionId) ?? EMPTY;
}

export function getDiffCommentEditing(sessionId: string): DiffCommentEditing
{
	return editing.get(sessionId) ?? NO_EDITING;
}

/** Keeps a draft's typed text in the store so it outlives its card. */
export function setDiffCommentDraftBody(sessionId: string, id: string, text: string): void
{
	updateEditing(sessionId, (state) => (
	{
		...state,
		bodies:
		{
			...state.bodies,
			[id]: text,
		},
	}));
}

function setActive(sessionId: string, id: string): void
{
	updateEditing(sessionId, (state) => (
	{
		...state,
		activeId: id,
	}));
}

/**
 * Opens a comment card on the target lines and makes it the active card, as upstream `pd` `openDraft`, whose drafts
 * are keyed by side and last line: a single line focuses the draft already ending there; otherwise a saved comment
 * ending there is opened for editing; otherwise a draft ending there takes the new lines, or a new draft opens.
 */
export function openDiffCommentDraft(sessionId: string, target: DiffCommentTarget): string
{
	const end = target.endLine ?? target.line;
	const {drafts, queued} = getDiffComments(sessionId);
	const existing = drafts.find((draft) => endsAt(draft, target));
	if (existing !== undefined && end === target.line)
	{
		setActive(sessionId, existing.id);
		return existing.id;
	}
	const saved = queued.find((comment) => endsAt(comment, target));
	if (saved !== undefined)
	{
		activateDiffComment(sessionId, saved.id);
		return saved.id;
	}
	const draft: DiffCommentDraft =
	{
		id: existing?.id ?? `${ID_PREFIX}${nextId++}`,
		path: target.path,
		...(target.tileId === undefined
			? {}
			:
				{
					tileId: target.tileId,
				}),
		...(target.source === undefined
			? {}
			:
				{
					source: target.source,
				}),
		side: target.side,
		line: target.line,
		...(target.endLine === undefined || target.endLine === target.line
			? {}
			:
				{
					endLine: target.endLine,
				}),
		...(target.snippet === undefined
			? {}
			:
				{
					snippet: target.snippet,
				}),
		...(target.lang === undefined
			? {}
			:
				{
					lang: target.lang,
				}),
	};
	update(sessionId, (comments) => (
	{
		...comments,
		drafts:
			existing === undefined
				? [...comments.drafts, draft]
				: comments.drafts.map((candidate) => (candidate.id === existing.id ? draft : candidate)),
	}));
	setActive(sessionId, draft.id);
	return draft.id;
}

export function discardDiffCommentDraft(sessionId: string, id: string): void
{
	update(sessionId, (comments) => (
	{
		...comments,
		drafts: comments.drafts.filter((draft) => draft.id !== id),
	}));
	forgetDraft(sessionId, id);
}

/** Moves a draft into the queue with its comment text. */
export function saveDiffComment(sessionId: string, id: string, text: string): void
{
	const draft = getDiffComments(sessionId).drafts.find((candidate) => candidate.id === id);
	if (draft === undefined || text.trim() === "") return;
	update(sessionId, (comments) => (
	{
		drafts: comments.drafts.filter((candidate) => candidate.id !== id),
		queued: [
			...comments.queued,
			{
				...draft,
				text: text.trim(),
			},
		],
	}));
	forgetDraft(sessionId, id);
}

export function removeQueuedDiffComment(sessionId: string, id: string): void
{
	update(sessionId, (comments) => (
	{
		...comments,
		queued: comments.queued.filter((comment) => comment.id !== id),
	}));
	forgetEdit(sessionId, id);
}

/** Opens a saved comment for editing (upstream `setActive`). */
export function activateDiffComment(sessionId: string, id: string): void
{
	updateEditing(sessionId, (state) => (
	{
		...state,
		activeId: id,
		highlightId: null,
	}));
}

/** Upstream `setActive({highlightOnly})`: highlights a saved comment's card without opening it for editing. */
export function highlightDiffComment(sessionId: string, id: string): void
{
	updateEditing(sessionId, (state) => (
	{
		...state,
		highlightId: id,
	}));
}

/**
 * Upstream `onClickAnnotation`'s store half for a diff comment: scrolls the Changes pane to its last line
 * (`scrollToAnnotation`) and highlights its card.
 */
export function revealDiffComment(sessionId: string, comment: QueuedDiffComment): void
{
	scrollToDiffLine(
		sessionId,
		comment.path,
		{
			tileId: comment.tileId,
			anchor:
			{
				side: comment.side,
				line: comment.endLine ?? comment.line,
			},
		},
	);
	highlightDiffComment(sessionId, comment.id);
}

/**
 * Upstream `clearHighlight`: the next interaction in the highlighted comment's file drops its highlight. A press in the
 * file's diff leaves a Files pane comment's alone, and the other way round.
 */
export function clearDiffCommentHighlight(
	sessionId: string,
	{path, source}: Pick<DiffCommentTarget, "path" | "source">,
): void
{
	const {highlightId} = getDiffCommentEditing(sessionId);
	if (highlightId === null) return;
	const highlighted = getDiffComments(sessionId).queued.find((comment) => comment.id === highlightId);
	if (highlighted?.path !== path || highlighted.source !== source) return;
	updateEditing(sessionId, (state) => (
	{
		...state,
		highlightId: null,
	}));
}

/** Keeps a saved comment's in-progress edit text in the store so it outlives its card. */
export function setDiffCommentEditBody(sessionId: string, id: string, text: string): void
{
	updateEditing(sessionId, (state) => (
	{
		...state,
		editBodies:
		{
			...state.editBodies,
			[id]: text,
		},
	}));
}

/** Saves an edit to a queued comment and closes it (upstream `updateAnnotation` + `setActive(null)`). */
export function updateQueuedDiffComment(sessionId: string, id: string, text: string): void
{
	const trimmed = text.trim();
	if (trimmed === "") return;
	update(sessionId, (comments) => (
	{
		...comments,
		queued: comments.queued.map((comment) =>
			comment.id === id
				?
					{
						...comment,
						text: trimmed,
					}
				: comment,
		),
	}));
	forgetEdit(sessionId, id);
}

/** Abandons an edit, reverting to the saved text (upstream `clearEditBody` + `setActive(null)`). */
export function cancelDiffCommentEdit(sessionId: string, id: string): void
{
	forgetEdit(sessionId, id);
}

/**
 * Returns the queued comments and empties the queue, as sending a prompt does. Like upstream `Me`, the
 * active card's unsaved edit text is sent in place of its saved text when it is non-empty and differs.
 */
export function takeQueuedDiffComments(sessionId: string): readonly QueuedDiffComment[]
{
	const {queued} = getDiffComments(sessionId);
	if (queued.length === 0) return queued;
	const {activeId, editBodies} = getDiffCommentEditing(sessionId);
	const edit = activeId === null ? undefined : editBodies[activeId]?.trim();
	const sent =
		edit === undefined || edit === ""
			? queued
			: queued.map((comment) =>
					comment.id === activeId
						?
							{
								...comment,
								text: edit,
							}
						: comment,
				);
	update(sessionId, (comments) => (
	{
		...comments,
		queued: [],
	}));
	for (const comment of queued) forgetEdit(sessionId, comment.id);
	return sent;
}

/**
 * Puts comments a rejected send took back in the queue, ahead of any queued since, skipping ids still
 * queued: upstream removes annotations only once a send lands.
 */
export function restoreQueuedDiffComments(sessionId: string, comments: readonly QueuedDiffComment[]): void
{
	const queuedIds = new Set(getDiffComments(sessionId).queued.map((comment) => comment.id));
	const missing = comments.filter((comment) => !queuedIds.has(comment.id));
	if (missing.length === 0) return;
	update(sessionId, (current) => (
	{
		...current,
		queued: [...missing, ...current.queued],
	}));
}

export function clearDiffComments(sessionId: string): void
{
	hydrate();
	if (sessions.has(sessionId)) update(sessionId, () => EMPTY);
	if (editing.has(sessionId)) updateEditing(sessionId, () => NO_EDITING);
}

/**
 * Upstream `Et`: the active card's lines in `path` to highlight in its diff, or null for a single line or when the
 * active card is elsewhere.
 */
export function activeDiffCommentRange(
	comments: DiffComments,
	activeId: string | null,
	path: string,
):
{
	start: number;
	end: number;
	side: DiffSide;
} | null
{
	if (activeId === null) return null;
	const active =
		comments.drafts.find((draft) => draft.id === activeId) ??
		comments.queued.find((comment) => comment.id === activeId);
	if (active === undefined || !isInDiffOf(active, path)) return null;
	if (active.endLine === undefined || active.endLine === active.line) return null;
	return {
		start: active.line,
		end: active.endLine,
		side: active.side,
	};
}

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useDiffComments(sessionId: string | undefined): DiffComments
{
	return useSyncExternalStore(
		subscribe,
		() => (sessionId === undefined ? EMPTY : getDiffComments(sessionId)),
		() => EMPTY,
	);
}

export function useDiffCommentEditing(sessionId: string | undefined): DiffCommentEditing
{
	return useSyncExternalStore(
		subscribe,
		() => (sessionId === undefined ? NO_EDITING : getDiffCommentEditing(sessionId)),
		() => NO_EDITING,
	);
}
