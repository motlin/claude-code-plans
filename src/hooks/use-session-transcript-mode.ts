import {useCallback, useEffect, useEffectEvent, useMemo, useState} from "react";
import {useShortcut} from "./use-shortcut";
import {useTranscriptViewNudge} from "./use-transcript-view-nudge";
import {VERBOSITY_PRESETS, type Settings, useSettings} from "../components/settings-context";
import type {ComposerFocusView} from "../lib/focus-command";
import {announce} from "../lib/live-announcer";
import {transcriptModeLabels} from "../lib/schema-choices";
import
{
	type TranscriptMode,
	nextTranscriptMode,
	resolveTranscriptMode,
	transcriptModeFlags,
} from "../lib/transcript-mode";
import
{
	getDraftInFocus,
	pickTranscriptMode,
	setDraftInFocus,
	useTranscriptModeOverrides,
	viewBeforeFocus,
} from "../lib/transcript-mode-store";

/** Upstream's debounce: only a view ⌃O rests on this long counts as picked. */
const SHORTCUT_PICK_REST_MS = 1500;

export type TranscriptFlags = Pick<
	Settings,
	| "showTools"
	| "showThinking"
	| "showPassedHooks"
	| "showHookWarnings"
	| "showHookErrors"
	| "showSystemBanners"
	| "showCompactSummaries"
	| "showTranscriptOnly"
>;

export interface SessionTranscriptMode
{
	mode: TranscriptMode;
	defaultMode: TranscriptMode;
	isDefault: boolean;
	hasThinking: boolean;
	flags: TranscriptFlags;
	setMode: (mode: TranscriptMode) => void;
	/** Makes `mode` the default view, leaving every session's own pick alone. */
	makeDefault: (mode: TranscriptMode) => void;
	/** Moves to the next view in ⌃O order and announces it to screen readers. */
	cycle: () => void;
	/** What the session composer's `/focus` switches. */
	focusView: ComposerFocusView;
}

/**
 * The view sessions without their own pick open in, and its setter. Focus is a flag over the
 * verbosity default, so choosing it keeps the verbosity (and the content toggles) underneath.
 */
export function useDefaultTranscriptView(): readonly [TranscriptMode, (mode: TranscriptMode) => void]
{
	const {settings, setSetting, setVerbosity} = useSettings();
	const setDefaultView = useCallback(
		(mode: TranscriptMode) =>
		{
			if (mode !== "focus") setVerbosity(mode);
			setSetting("defaultViewIsFocus", mode === "focus");
		},
		[setSetting, setVerbosity],
	);
	return [settings.defaultViewIsFocus ? "focus" : settings.verbosity, setDefaultView];
}

/**
 * The transcript view for one session: its own override if it has one, else the global
 * default. `flags` are meant for SessionChat only; other surfaces keep the globals.
 */
function useSessionTranscriptMode(
	sessionId: string,
	{
		hasThinking = true,
	}:
	{
		hasThinking?: boolean;
	} = {},
): SessionTranscriptMode
{
	const {settings} = useSettings();
	const [defaultMode, makeDefault] = useDefaultTranscriptView();
	const current = useTranscriptModeOverrides();
	const mode = resolveTranscriptMode(
		{
			sessionId,
			overrides: current,
			defaultMode,
			hasThinking,
		},
	);

	const flags = useMemo(
		(): TranscriptFlags => (
		{
			showTools: settings.showTools,
			showThinking: settings.showThinking,
			showPassedHooks: settings.showPassedHooks,
			showHookWarnings: settings.showHookWarnings,
			showHookErrors: settings.showHookErrors,
			showSystemBanners: settings.showSystemBanners,
			showCompactSummaries: settings.showCompactSummaries,
			showTranscriptOnly: settings.showTranscriptOnly,
			...transcriptModeFlags(
				{
					mode,
					defaultMode,
					settings,
					presets: VERBOSITY_PRESETS,
				},
			),
		}),
		[mode, defaultMode, settings],
	);

	const [shortcutPick, setShortcutPick] = useState<
	{
		sessionId: string;
		mode: TranscriptMode;
	} | null>(null);
	const {recordPick} = useTranscriptViewNudge(sessionId);
	const recordRestedPick = useEffectEvent((pick: NonNullable<typeof shortcutPick>) =>
	{
		if (pick.sessionId !== sessionId || pick.mode !== mode) return;
		recordPick(
			pick.mode,
			{
				defaultMode,
				makeDefault,
			},
		);
	});
	useEffect(() =>
	{
		if (shortcutPick === null) return undefined;
		const timer = setTimeout(() =>
		{
			recordRestedPick(shortcutPick);
		}, SHORTCUT_PICK_REST_MS);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [shortcutPick]);

	const setMode = useCallback(
		(next: TranscriptMode) =>
		{
			setShortcutPick(null);
			if (next !== "focus") viewBeforeFocus.delete(sessionId);
			else if (mode !== "focus") viewBeforeFocus.set(sessionId, mode);
			pickTranscriptMode(sessionId, next);
		},
		[sessionId, mode],
	);
	const cycle = useCallback(() =>
	{
		const next = nextTranscriptMode(
			mode,
			{
				hasThinking,
				defaultIsFocus: defaultMode === "focus",
			},
		);
		setMode(next);
		setShortcutPick(
			{
				sessionId,
				mode: next,
			},
		);
		announce(`Transcript view: ${transcriptModeLabels[next]}`, "transcript-view");
	}, [sessionId, setMode, mode, hasThinking, defaultMode]);
	const {verbosity} = settings;
	const focusView = useMemo(
		(): ComposerFocusView => (
		{
			inFocus: () => mode === "focus",
			set: (on) =>
			{
				if (on) setMode("focus");
				else if (mode === "focus") setMode(viewBeforeFocus.get(sessionId) ?? verbosity);
			},
		}),
		[mode, setMode, sessionId, verbosity],
	);

	return {
		mode,
		defaultMode,
		isDefault: mode === defaultMode,
		hasThinking,
		flags,
		setMode,
		makeDefault,
		cycle,
		focusView,
	};
}

/**
 * `/focus` on the home composer, where there is no session yet: the pick waits for the next launched session, and
 * `applyTo` hands it over (or, with null, drops it when the launch never named its session).
 */
export function useDraftFocusView():
{
	focusView: ComposerFocusView;
	applyTo: (sessionId: string | null) => void;
}
{
	const {verbosity} = useSettings().settings;
	const [defaultMode] = useDefaultTranscriptView();
	return useMemo(
		() => (
		{
			focusView:
			{
				inFocus: () => getDraftInFocus() ?? defaultMode === "focus",
				set: (on) =>
				{
					setDraftInFocus(on);
				},
			},
			applyTo: (sessionId) =>
			{
				const inFocus = getDraftInFocus();
				setDraftInFocus(undefined);
				if (sessionId === null || inFocus === undefined) return;
				pickTranscriptMode(sessionId, inFocus ? "focus" : verbosity);
			},
		}),
		[defaultMode, verbosity],
	);
}

/**
 * `useSessionTranscriptMode` plus ⌃O, which cycles this session's mode. It fires from the
 * composer too and prevents the default, since Ctrl+O is "open file" on Windows and Linux.
 */
export function useTranscriptModeShortcut(
	sessionId: string,
	options:
	{
		hasThinking?: boolean;
	} = {},
): SessionTranscriptMode
{
	const transcriptMode = useSessionTranscriptMode(sessionId, options);
	useShortcut("transcript_view", (event) =>
	{
		if (event.isComposing) return false;
		transcriptMode.cycle();
		return true;
	});
	return transcriptMode;
}
