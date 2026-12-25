import {type QueryClient, useQueryClient} from "@tanstack/react-query";
import {useCallback, useState} from "react";

import {useToast} from "../components/toast-context";
import {toGroupRow} from "../components/sidebar/sidebar-session-row";
import {cachedRecentSessions, requestSessionArchived, requestSessionDetached} from "../lib/api/sessions";
import {assertNever} from "../lib/assert-never";
import {detachFailedMessage} from "../lib/nested-archive-copy";
import {askNestedArchive} from "../lib/nested-archive-prompt";
import {resolveFamilies} from "../lib/session-families";
import {confirmSessionName} from "../lib/session-stand-in-title";
import {offerSessionUndo} from "../lib/session-undo";
import {withUnsavedWorkConfirmed} from "../lib/unsaved-session-work";

const ARCHIVE_FAILED_MESSAGE = "Couldn’t archive this session. Try again.";
const UNARCHIVE_FAILED_MESSAGE = "Couldn’t unarchive this session. Try again.";
/** Upstream's `sd` toast for every explicit (non-Undo) unarchive. */
const UNARCHIVED_TOAST =
{
	kind: "success",
	message: "Session unarchived",
	durationMs: 3000,
} as const;

/** Upstream `ud()`'s module-level map: one in-flight unarchive per session, shared by every caller. */
const inflightUnarchive = new Map<string, Promise<void>>();

/**
 * Unarchive with the success/failure toast, reusing the request already running for this session
 * (a double click, or the row menu while the note is pending) so it fires and toasts once.
 */
async function unarchiveOnce(qc: QueryClient, sessionId: string, toast: ReturnType<typeof useToast>): Promise<void>
{
	const existing = inflightUnarchive.get(sessionId);
	if (existing !== undefined) return existing;
	const request = requestSessionArchived(qc, sessionId, false)
		.then(
			() =>
			{
				toast(UNARCHIVED_TOAST);
			},
			() =>
			{
				toast(
					{
						kind: "error",
						message: UNARCHIVE_FAILED_MESSAGE,
					},
				);
			},
		)
		.finally(() =>
		{
			inflightUnarchive.delete(sessionId);
		});
	inflightUnarchive.set(sessionId, request);
	return request;
}

/**
 * Upstream's archived-note Unarchive: `pending` stays true while the request runs, success
 * toasts "Session unarchived" for 3s, and failure toasts the unarchive error.
 */
export function useUnarchiveSession(sessionId: string):
{
	unarchive: () => void;
	pending: boolean;
}
{
	const qc = useQueryClient();
	const toast = useToast();
	const [pending, setPending] = useState(false);

	const unarchive = useCallback(() =>
	{
		setPending(true);
		void unarchiveOnce(qc, sessionId, toast).finally(() =>
		{
			setPending(false);
		});
	}, [qc, sessionId, toast]);

	return {
		unarchive,
		pending,
	};
}

/** The error toast when undoing an archive leaves `count` sessions archived. */
function undoArchiveFailedMessage(count: number): string
{
	return `${count} ${count === 1 ? "session" : "sessions"} couldn’t be unarchived. Try again.`;
}

/** How a bulk archive runs and what its undo toast says. */
export interface ArchiveSessionsOptions
{
	/** At most this many requests in flight at once (upstream `v3(n, 8, …)`); unset runs them all together. */
	concurrency?: number;
	/** The undo entry's label for the archived count; unset shows "Archived N sessions". */
	label?: (count: number) => string;
	/** Runs just before the first request, once any unsaved file edits may go: the place to navigate away. */
	onStart?: () => void;
}

/** One request at a time, so a family's head is archived only after its nested sessions. */
export const ARCHIVE_IN_ORDER: ArchiveSessionsOptions =
{
	concurrency: 1,
};

/** Runs `task` over `items`, `limit` at a time, settling like Promise.allSettled. */
async function settlePooled<Item>(
	items: readonly Item[],
	limit: number,
	task: (item: Item) => Promise<void>,
): Promise<PromiseSettledResult<void>[]>
{
	const results: PromiseSettledResult<void>[] = [];
	// Every worker pulls from one shared iterator, so each item runs exactly once.
	const queue = items.entries();
	const worker = async () =>
	{
		for (const [index, item] of queue)
		{
			results[index] = await task(item).then(
				(): PromiseSettledResult<void> => (
				{
					status: "fulfilled",
					value: undefined,
				}),
				(reason: unknown): PromiseSettledResult<void> => (
				{
					status: "rejected",
					reason,
				}),
			);
		}
	};
	await Promise.all(
		Array.from(
			{
				length: Math.min(limit, items.length),
			},
			worker,
		),
	);
	return results;
}

/**
 * Archive several sessions at once, like a group header's "Archive all", and offer one session-undo entry
 * ("Archived N sessions" · Undo ⌘Z) that unarchives them all. Asks first about a session's unsaved file edits;
 * "Keep editing" archives nothing. Resolves once every request has settled.
 */
export function useArchiveSessions(): (
	sessionIds: readonly string[],
	options?: ArchiveSessionsOptions,
) => Promise<void>
{
	const qc = useQueryClient();
	const toast = useToast();

	const archive = useCallback(
		async (sessionIds: readonly string[], options: ArchiveSessionsOptions) =>
		{
			options.onStart?.();
			const results = await settlePooled(sessionIds, options.concurrency ?? sessionIds.length, async (id) =>
				requestSessionArchived(qc, id, true),
			);
			const archived = sessionIds.filter((_, index) => results[index]?.status === "fulfilled");
			if (archived.length < sessionIds.length)
			{
				toast(
					{
						kind: "error",
						message: ARCHIVE_FAILED_MESSAGE,
					},
				);
			}
			if (archived.length === 0) return;
			const restore = async () =>
			{
				const unarchives = await Promise.allSettled(
					archived.map(async (id) => requestSessionArchived(qc, id, false)),
				);
				const failedCount = unarchives.filter(({status}) => status === "rejected").length;
				if (failedCount === 0) return;
				toast(
					{
						kind: "error",
						message: undoArchiveFailedMessage(failedCount),
					},
				);
			};
			offerSessionUndo(
				{
					kind: "archive",
					sessionIds: archived,
					restore,
					...(options.label === undefined
						? {}
						:
							{
								label: options.label(archived.length),
							}),
				},
			);
		},
		[qc, toast],
	);
	return useCallback(
		async (sessionIds: readonly string[], options: ArchiveSessionsOptions = {}) =>
		{
			if (sessionIds.length === 0) return;
			await withUnsavedWorkConfirmed(sessionIds, async () => archive(sessionIds, options));
		},
		[archive],
	);
}

/**
 * The sessions archiving `sessionId` should archive, in order. A family head with unarchived nested sessions asks
 * first: the whole family (nested sessions before the head) or only the head, once every nested session has moved to
 * the top level. Null when there is nothing to archive: the user cancelled, or a nested session couldn't be moved.
 */
export async function chooseSessionsToArchive(
	qc: QueryClient,
	sessionId: string,
	toast: ReturnType<typeof useToast>,
): Promise<readonly string[] | null>
{
	const family = resolveFamilies(cachedRecentSessions(qc).map((session) => toGroupRow(session))).find(
		({head}) => head.sessionId === sessionId,
	);
	const nested = family?.children.filter((row) => !row.archived) ?? [];
	if (family === undefined || nested.length === 0) return [sessionId];
	const choice = await askNestedArchive(
		{
			title: confirmSessionName(family.head.session),
			nestedCount: nested.length,
			workingCount: nested.filter((row) => row.bucket === "working").length,
		},
	);
	switch (choice)
	{
		case "all":
			return [...nested.map((row) => row.sessionId), sessionId];
		case "only":
		{
			const detaches = await Promise.allSettled(
				nested.map(async (row) => requestSessionDetached(qc, row.sessionId)),
			);
			const failedCount = detaches.filter(({status}) => status === "rejected").length;
			if (failedCount === 0) return [sessionId];
			toast(
				{
					kind: "error",
					message: detachFailedMessage(failedCount),
				},
			);
			return null;
		}
		case null:
			return null;
		default:
			return assertNever(choice);
	}
}

/**
 * Archive or unarchive one session. Archiving a family head asks about its nested sessions, then offers
 * "Archived N sessions" to the session-undo stack; unarchiving toasts "Session unarchived" once per in-flight
 * request (the Undo itself stays quiet). Nothing here depends on the caller staying mounted, so a row menu that
 * closes on select can still finish the job.
 */
export function useSessionArchive(sessionId: string): (archived: boolean) => void
{
	const qc = useQueryClient();
	const toast = useToast();
	const archiveSessions = useArchiveSessions();

	return useCallback(
		(archived: boolean) =>
		{
			if (!archived)
			{
				void unarchiveOnce(qc, sessionId, toast);
				return;
			}
			void chooseSessionsToArchive(qc, sessionId, toast).then(async (ids) =>
				ids === null ? undefined : archiveSessions(ids, ARCHIVE_IN_ORDER),
			);
		},
		[qc, sessionId, toast, archiveSessions],
	);
}
