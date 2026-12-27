import {useSyncExternalStore} from "react";
import
{
	loadTranscriptModeOverrides,
	saveTranscriptModeOverrides,
	setSessionMode,
	type TranscriptMode,
	type TranscriptModeOverrides,
} from "./transcript-mode";

const EMPTY: TranscriptModeOverrides = {};
/** Loaded from storage on first use. */
let overrides: TranscriptModeOverrides | undefined;
const listeners = new Set<() => void>();
/** Upstream's `Kr`: the view each session was in when it entered Focus, which `/focus off` returns to. */
export const viewBeforeFocus = new Map<string, TranscriptMode>();
/** Upstream's draft pick: what `/focus` chose on the home composer for the session it launches next. */
let draftInFocus: boolean | undefined;

function getSnapshot(): TranscriptModeOverrides
{
	overrides ??= loadTranscriptModeOverrides();
	return overrides;
}

function getServerSnapshot(): TranscriptModeOverrides
{
	return EMPTY;
}

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useTranscriptModeOverrides(): TranscriptModeOverrides
{
	return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function pickTranscriptMode(sessionId: string, mode: TranscriptMode): void
{
	overrides = setSessionMode(getSnapshot(), sessionId, mode);
	saveTranscriptModeOverrides(overrides);
	for (const listener of listeners) listener();
}

export function getDraftInFocus(): boolean | undefined
{
	return draftInFocus;
}

export function setDraftInFocus(inFocus: boolean | undefined): void
{
	draftInFocus = inFocus;
}

/** Forgets the in-memory picks, as a reload would; stored ones are reread on next use. */
export function resetTranscriptModeStore(): void
{
	overrides = undefined;
	viewBeforeFocus.clear();
	draftInFocus = undefined;
}
