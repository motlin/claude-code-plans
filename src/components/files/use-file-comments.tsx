import {type ReactNode, useCallback, useEffect, useMemo, useRef} from "react";

import
{
	clearDiffCommentHighlight,
	discardDiffCommentDraft,
	getDiffCommentEditing,
	getDiffComments,
	isInSourceViewOf,
	openDiffCommentDraft,
	useDiffCommentEditing,
	useDiffComments,
} from "../../lib/diff-comments";
import {LineCommentCard, SavedCommentCard} from "../changes/line-comment-card";
import type {CommentSlot, LineRange} from "./source-editor-extensions";

interface FileComments
{
	slots: readonly CommentSlot[];
	renderComment: (id: string) => ReactNode;
	/** The active multi-line comment's lines, which the editor paints. */
	activeRange: LineRange | null;
	/** Whether a comment tile was clicked to reveal its card in this file. */
	revealed: boolean;
	/** Drops a revealed card's highlight. */
	clearHighlight: () => void;
	/** Opens a draft on the lines, or the comment already there; absent without a session. */
	addComment: ((startLine: number, endLine: number, text: string) => void) | undefined;
}

/**
 * Upstream `ed` (cd2efac6e): the line comments on a file's source view, kept in the Changes pane's comment store and
 * sent with its comments. `path` is relative to the working directory, or absolute outside it.
 */
export function useFileComments(sessionId: string | undefined, path: string, lang: string | null): FileComments
{
	const {drafts, queued} = useDiffComments(sessionId);
	const {activeId, highlightId} = useDiffCommentEditing(sessionId);
	/** The drafts this view opened, whose blank ones it discards when it unmounts. */
	const openedRef = useRef(new Set<string>());

	const comments = useMemo(
		() => [...drafts, ...queued].filter((comment) => isInSourceViewOf(comment, path)),
		[drafts, queued, path],
	);
	const slots = useMemo(
		() =>
			comments
				.map(({id, line, endLine}) => (
				{
					id,
					line: endLine ?? line,
				}))
				.toSorted((a, b) => a.line - b.line),
		[comments],
	);

	const clearHighlight = useCallback(() =>
	{
		if (sessionId !== undefined)
			clearDiffCommentHighlight(
				sessionId,
				{
					path,
					source: "file",
				},
			);
	}, [sessionId, path]);

	useEffect(() =>
	{
		const opened = openedRef.current;
		return () =>
		{
			if (sessionId === undefined) return;
			clearHighlight();
			const {bodies} = getDiffCommentEditing(sessionId);
			for (const {id} of getDiffComments(sessionId).drafts)
			{
				if (opened.has(id) && (bodies[id] ?? "").trim() === "") discardDiffCommentDraft(sessionId, id);
			}
			opened.clear();
		};
	}, [sessionId, clearHighlight]);

	const active = comments.find(({id}) => id === activeId);
	return {
		slots,
		renderComment: (id) =>
		{
			if (sessionId === undefined) return null;
			const draft = drafts.find((candidate) => candidate.id === id);
			if (draft !== undefined) return <LineCommentCard sessionId={sessionId} draft={draft} />;
			const comment = queued.find((candidate) => candidate.id === id);
			return comment === undefined ? null : <SavedCommentCard sessionId={sessionId} comment={comment} />;
		},
		activeRange:
			active?.endLine === undefined
				? null
				:
					{
						line: active.line,
						endLine: active.endLine,
					},
		revealed: comments.some(({id}) => id === highlightId),
		clearHighlight,
		addComment:
			sessionId === undefined
				? undefined
				: (startLine, endLine, text) =>
					{
						const id = openDiffCommentDraft(
							sessionId,
							{
								path,
								source: "file",
								side: "additions",
								line: startLine,
								endLine,
								snippet: text.trimEnd() || undefined,
								lang: lang ?? undefined,
							},
						);
						openedRef.current.add(id);
					},
	};
}
