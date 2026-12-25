import {createContext} from "react";

export interface MessageFold
{
	/** The message is taller than the fold allows. */
	overflows: boolean;
	/** The reader opened it. */
	expanded: boolean;
}

/** Upstream forgets the oldest fold past this many. */
const MAX_FOLDS = 5000;

/**
 * Every transcript's message folds for the life of the page, so a row the virtualizer unmounts, or a session the reader
 * leaves, comes back as they left it. Keyed by session as well as message, since a fork copies its parent's uuids.
 */
const folds = new Map<string, MessageFold>();

function storeKey(sessionId: string, foldKey: string): string
{
	return `${sessionId}\0${foldKey}`;
}

export function rememberedMessageFold(sessionId: string, foldKey: string): MessageFold | undefined
{
	return folds.get(storeKey(sessionId, foldKey));
}

export function rememberMessageFold(sessionId: string, foldKey: string, fold: MessageFold): void
{
	folds.set(storeKey(sessionId, foldKey), fold);
	if (folds.size <= MAX_FOLDS) return;
	for (const oldest of folds.keys())
	{
		folds.delete(oldest);
		break;
	}
}

/** Test hook: forget every fold, as a fresh page starts without any. */
export function resetMessageFolds(): void
{
	folds.clear();
}

/** The session whose transcript is drawn. Null outside a transcript, where a fold lasts as long as its row. */
export const MessageFoldSessionContext = createContext<string | null>(null);
