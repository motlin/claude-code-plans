import {useCallback, useSyncExternalStore} from "react";
import {z} from "zod";

/**
 * Upstream's durable pending-message store (`session-pending-messages`, zustand persist) cut down to the
 * part a local send needs: the sends the pane refused or that wait for one, per session, kept in localStorage
 * so a "Not delivered" row survives a reload until it is retried or discarded.
 */
export interface FailedSend
{
	id: string;
	prompt: string;
	/** ISO time of the first attempt; a retry that fails again keeps it, like upstream's pending timestamp. */
	sentAt: string;
	/** The claim of the send that holds this row for a pane; its page shows the held row instead. */
	heldBy?: string | undefined;
}

const FailedSendsSchema = z.array(
	z.object(
		{
			id: z.string(),
			prompt: z.string(),
			sentAt: z.string(),
			heldBy: z.string().optional(),
		},
	),
);

const STORAGE_PREFIX = "ccp-failed-sends:";
const EMPTY: readonly FailedSend[] = [];
const cache = new Map<string, readonly FailedSend[]>();
const listeners = new Set<() => void>();
/** Sessions whose last write storage refused, so this page's copy is the only one. */
const unstored = new Set<string>();

function storage(): Storage | null
{
	if (typeof window === "undefined") return null;
	try
	{
		return window.localStorage;
	}
	catch
	{
		return null;
	}
}

/** The session's undelivered sends, oldest first. */
export function readFailedSends(sessionId: string): readonly FailedSend[]
{
	const cached = cache.get(sessionId);
	if (cached !== undefined) return cached;
	let sends: readonly FailedSend[] = EMPTY;
	try
	{
		const raw = storage()?.getItem(`${STORAGE_PREFIX}${sessionId}`);
		const parsed = raw == null ? null : FailedSendsSchema.safeParse(JSON.parse(raw));
		if (parsed?.success === true && parsed.data.length > 0) sends = parsed.data;
	}
	catch
	{
		sends = EMPTY;
	}
	cache.set(sessionId, sends);
	return sends;
}

/** Reads past this page's copy, which another tab may have changed. */
function readStoredFailedSends(sessionId: string): readonly FailedSend[]
{
	if (!unstored.has(sessionId)) cache.delete(sessionId);
	return readFailedSends(sessionId);
}

function writeFailedSends(sessionId: string, sends: readonly FailedSend[]): void
{
	cache.set(sessionId, sends.length === 0 ? EMPTY : sends);
	try
	{
		const key = `${STORAGE_PREFIX}${sessionId}`;
		const store = storage();
		if (sends.length === 0) store?.removeItem(key);
		else store?.setItem(key, JSON.stringify(sends));
		if (store === null) unstored.add(sessionId);
		else unstored.delete(sessionId);
	}
	catch
	{
		// Quota or blocked storage: the row still shows for this page.
		unstored.add(sessionId);
	}
	for (const listener of listeners) listener();
}

/** `crypto.randomUUID` is missing on a plain-http page. */
export function randomSendId(): string
{
	return crypto.getRandomValues(new Uint32Array(4)).join("-");
}

/** A send's Not delivered row, stamped at its first attempt. */
export function newFailedSend(prompt: string): FailedSend
{
	return {
		id: `failed-${randomSendId()}`,
		prompt,
		sentAt: new Date().toISOString(),
	};
}

/** Upstream `markPendingFailed`: the send stays as a "Not delivered" row; a retried id keeps its place. */
export function addFailedSend(sessionId: string, send: FailedSend): void
{
	const sends = readStoredFailedSends(sessionId);
	if (sends.some((existing) => existing.id === send.id)) return;
	writeFailedSends(
		sessionId,
		[...sends, send].toSorted((a, b) => a.sentAt.localeCompare(b.sentAt)),
	);
}

/** Upstream `discardFailedSend`: the row goes. */
export function removeFailedSend(sessionId: string, id: string): void
{
	writeFailedSends(
		sessionId,
		readStoredFailedSends(sessionId).filter((send) => send.id !== id),
	);
}

/**
 * Takes the row out to send it, or null when it is gone because another tab took it first. With `heldBy`,
 * a row that another tab has since taken and held again is not this one's to take either.
 */
export function takeFailedSend(sessionId: string, id: string, heldBy?: string): FailedSend | null
{
	const row = readStoredFailedSends(sessionId).find((send) => send.id === id);
	if (row === undefined || (heldBy !== undefined && row.heldBy !== heldBy)) return null;
	removeFailedSend(sessionId, id);
	return {
		id: row.id,
		prompt: row.prompt,
		sentAt: row.sentAt,
	};
}

function onStorage(event: StorageEvent): void
{
	if (event.key !== null && !event.key.startsWith(STORAGE_PREFIX)) return;
	for (const sessionId of [...cache.keys()])
		if (event.key === null || event.key === `${STORAGE_PREFIX}${sessionId}`) readStoredFailedSends(sessionId);
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void
{
	if (listeners.size === 0)
	{
		// Nothing heard other tabs until now; React reads the rows again once subscribed.
		for (const sessionId of [...cache.keys()]) if (!unstored.has(sessionId)) cache.delete(sessionId);
		window.addEventListener("storage", onStorage);
	}
	listeners.add(listener);
	return () =>
	{
		listeners.delete(listener);
		if (listeners.size === 0) window.removeEventListener("storage", onStorage);
	};
}

/** Forgets the in-memory copy, so the next read comes from storage (tests). */
export function resetFailedSendCache(): void
{
	cache.clear();
	unstored.clear();
}

export function useFailedSends(sessionId: string): readonly FailedSend[]
{
	const getSnapshot = useCallback(() => readFailedSends(sessionId), [sessionId]);
	return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
}
