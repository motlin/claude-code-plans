/*
 * Upstream's session-undo stack (c39a247c4 `zt`, singleton `X`), gated by GrowthBook `__gb__3095207653` (shared-39
 * `wU`), which is off on the live account as of 2026-11-06. Local turns it on (upstream-sync M6, 11-04 Q2 answer c);
 * set this to false to turn the stack off: Mark as completed then offers no undo, and archiving,
 * drag-unpinning and dragging between custom groups show no toast (session-undo-toast-stack).
 */
export const SESSION_UNDO: boolean = true;

export type SessionUndoKind = "complete" | "archive" | "unpin" | "move" | "close_side_chat";

/** Upstream `Rt`: the toast's auto-dismiss window, restarted by every offer. */
const UNDO_WINDOW_MS = 6000;

/** How long each kind's toast stays up; a closed side chat's has no limit. */
export const SESSION_UNDO_DURATION_MS =
{
	complete: UNDO_WINDOW_MS,
	archive: UNDO_WINDOW_MS,
	unpin: UNDO_WINDOW_MS,
	move: UNDO_WINDOW_MS,
	close_side_chat: null,
} as const satisfies Record<SessionUndoKind, number | null>;

/** How long after another kind's offer ends the closed side chats are offered again. */
const RETURN_DELAY_MS = 500;

export interface SessionUndoEntry
{
	kind: SessionUndoKind;
	sessionIds: readonly string[];
	restore: () => void | Promise<void>;
	/** Replaces the kind's title while this is the only entry. */
	label?: string;
	/** The session whose page alone offers this entry; without one, every page does. */
	place?: string;
}

/** Upstream's `notice`: the entries this page offers. */
export interface SessionUndoNotice
{
	kind: SessionUndoKind;
	/** Distinct sessions across the stack. */
	count: number;
	/** The only entry's label; absent once a second entry joins the stack. */
	label?: string;
}

const listeners = new Set<() => void>();
let entries: SessionUndoEntry[] = [];
/** Closed side chats waiting for another kind's offer to end. */
let setAside: SessionUndoEntry[] = [];
let returnTimer: ReturnType<typeof setTimeout> | undefined;
/** The sessions on screen, whose entries are offered. */
const showing = new Set<string>();
let notice: SessionUndoNotice | null = null;

function isOffered({place}: SessionUndoEntry): boolean
{
	return place === undefined || showing.has(place);
}

function update(): void
{
	clearTimeout(returnTimer);
	if (entries.length === 0 && setAside.length > 0)
	{
		returnTimer = setTimeout(() =>
		{
			entries = setAside;
			setAside = [];
			update();
		}, RETURN_DELAY_MS);
	}
	publish();
}

function publish(): void
{
	const offered = entries.filter(isOffered);
	const first = offered[0];
	notice =
		first === undefined
			? null
			:
				{
					kind: first.kind,
					count: new Set(offered.flatMap((entry) => entry.sessionIds)).size,
					...(offered.length > 1 || first.label === undefined
						? {}
						:
							{
								label: first.label,
							}),
				};
	for (const listener of listeners) listener();
}

/**
 * Upstream `offer`: keeps entries of the same kind whose sessions don't overlap the new one, drops every entry of
 * another kind (closed side chats are set aside instead), and appends the new one.
 */
export function offerSessionUndo(entry: SessionUndoEntry): void
{
	if (!SESSION_UNDO || entry.sessionIds.length === 0) return;
	const ids = new Set(entry.sessionIds);
	const kept = [...setAside, ...entries].filter((other) => !other.sessionIds.some((id) => ids.has(id)));
	setAside = kept.filter((other) => other.kind !== entry.kind && other.kind === "close_side_chat");
	entries = [...kept.filter((other) => other.kind === entry.kind), entry];
	update();
}

/** Offers the place's entries until the returned function takes it back. */
export function showUndoPlace(place: string): () => void
{
	// Any other entry's toast stays as it is: a new notice would restart its time limit.
	const publishPlace = () =>
	{
		if (entries.some((entry) => entry.place === place)) publish();
	};
	showing.add(place);
	publishPlace();
	return () =>
	{
		showing.delete(place);
		publishPlace();
	};
}

/** Takes the offered entries off the stack; those of a place out of sight stay. */
function takeOffered(): SessionUndoEntry[]
{
	const offered = entries.filter(isOffered);
	if (offered.length > 0)
	{
		entries = entries.filter((entry) => !isOffered(entry));
		update();
	}
	return offered;
}

/** Upstream `undo()`: takes the offered entries, then restores each newest first; a throw is logged and skipped. */
export async function undoSessions(): Promise<void>
{
	const stack = takeOffered();
	for (const entry of stack.toReversed())
	{
		try
		{
			await entry.restore();
		}
		catch (error: unknown)
		{
			console.error("session undo: restore threw", error);
		}
	}
}

export function dismissSessionUndo(): void
{
	takeOffered();
}

export function sessionUndoNotice(): SessionUndoNotice | null
{
	return notice;
}

export function subscribeSessionUndo(listener: () => void): () => void
{
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Upstream `Xt`'s copy per kind. */
const KIND_TITLES =
{
	/* id `sxTeyv` */
	complete: (count: number) => `Marked ${count} ${count === 1 ? "session" : "sessions"} as completed`,
	archive: (count: number) => `Archived ${count} ${count === 1 ? "session" : "sessions"}`,
	unpin: (count: number) => `Unpinned ${count} ${count === 1 ? "session" : "sessions"}`,
	move: (count: number) => `Moved ${count} ${count === 1 ? "session" : "sessions"}`,
	/* id `lsCH9J` */
	close_side_chat: (count: number) => `Closed ${count} ${count === 1 ? "side chat" : "side chats"}`,
} as const satisfies Record<SessionUndoKind, (count: number) => string>;

export function sessionUndoTitle(current: SessionUndoNotice): string
{
	return current.label ?? KIND_TITLES[current.kind](current.count);
}

export function resetSessionUndo(): void
{
	clearTimeout(returnTimer);
	entries = [];
	setAside = [];
	showing.clear();
	notice = null;
}
