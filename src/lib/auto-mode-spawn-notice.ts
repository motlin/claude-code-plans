import {useCallback, useSyncExternalStore} from "react";

/** Upstream's `auto_mode_notice` variants: Auto was picked, or it is what the CLI falls back to. */
export type AutoModeSpawnNotice = "entry_warning" | "fallback_notice";

export interface AutoModeSpawn
{
	/** The permission mode the session starts in. */
	mode: string;
	/** A pick chose the mode: the chin's, or the folder's remembered one (upstream `hasExplicitChoice`). */
	explicitPick: boolean;
	/** Nothing chose the mode, so it is the CLI's own (upstream `isAutoDefaultFallback`). */
	fallback: boolean;
	/** A session nobody picked a mode for starts in Auto (upstream `ccd_auto_default_mode`). */
	autoModeIsDefault: boolean;
	/** The CLI's Auto default notice is still unseen (`AutoDefaultOffer.noticeEligible`). */
	noticeEligible: boolean;
	/** The CLI's `hasSeenAutoModeEntryWarning`. */
	entryWarningSeen: boolean;
}

/** Upstream `j`/`A`: the one-shot notice a new session's transcript owes. The default notice wins over the warning. */
export function autoModeSpawnNotice({
	mode,
	explicitPick,
	fallback,
	autoModeIsDefault,
	noticeEligible,
	entryWarningSeen,
}: AutoModeSpawn): AutoModeSpawnNotice | null
{
	if (mode !== "auto" || !autoModeIsDefault) return null;
	if (fallback && noticeEligible) return "fallback_notice";
	return explicitPick && !entryWarningSeen ? "entry_warning" : null;
}

/** The notice each session this tab launched owes. In memory only, as upstream's spawn marks: a reload drops them. */
const noticeBySession = new Map<string, AutoModeSpawnNotice>();
const listeners = new Set<() => void>();

function notify(): void
{
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () =>
	{
		listeners.delete(listener);
	};
}

export function rememberAutoModeSpawnNotice(sessionId: string, notice: AutoModeSpawnNotice | null): void
{
	if (notice === null) return;
	noticeBySession.set(sessionId, notice);
	notify();
}

export function readAutoModeSpawnNotice(sessionId: string): AutoModeSpawnNotice | null
{
	return noticeBySession.get(sessionId) ?? null;
}

export function useAutoModeSpawnNotice(sessionId: string): AutoModeSpawnNotice | null
{
	const read = useCallback(() => readAutoModeSpawnNotice(sessionId), [sessionId]);
	return useSyncExternalStore(subscribe, read, () => null);
}

/** Drops every session's notice, as a reload does. */
export function clearAutoModeSpawnNotices(): void
{
	noticeBySession.clear();
	notify();
}
