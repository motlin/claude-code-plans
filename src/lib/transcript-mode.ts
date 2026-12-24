import {z} from "zod";
import {objectKeys} from "./narrow";

/**
 * Per-session transcript view (Normal / Focus / Thinking / Verbose), the model behind upstream
 * claude.ai/code's `transcriptModeBySession`. A session with no entry follows the default
 * (Focus, or the global verbosity preset), so it tracks later changes to that default. Listed in menu order.
 */
export const TRANSCRIPT_MODES = ["normal", "focus", "thinking", "verbose"] as const;
export const TranscriptModeSchema = z.enum(TRANSCRIPT_MODES);
export type TranscriptMode = z.infer<typeof TranscriptModeSchema>;

/** The order ⌃O steps through the views, which differs from the menu's. */
export const TRANSCRIPT_CYCLE_ORDER = [
	"focus",
	"normal",
	"thinking",
	"verbose",
] as const satisfies readonly TranscriptMode[];

export const TRANSCRIPT_MODE_STORAGE_KEY = "ccp-transcript-mode-by-session";
export const TRANSCRIPT_MODE_MAX_OVERRIDES = 100;

/** Session id → mode, least recently set first. */
export type TranscriptModeOverrides = Readonly<Record<string, TranscriptMode>>;

// Upstream removed its "summary" view; stored summary entries fall back to the default.
const StoredOverridesSchema = z.record(z.string().min(1), z.union([TranscriptModeSchema, z.literal("summary")]));

interface ViewAvailability
{
	hasThinking: boolean;
	focusAvailable: boolean;
}

/** A view the session does not offer falls back to Normal. */
function coerce(mode: TranscriptMode, {hasThinking, focusAvailable}: ViewAvailability): TranscriptMode
{
	if (mode === "thinking" && !hasThinking) return "normal";
	if (mode === "focus" && !focusAvailable) return "normal";
	return mode;
}

export function resolveTranscriptMode({
	sessionId,
	overrides,
	defaultMode,
	hasThinking,
}: {
	sessionId: string;
	overrides: TranscriptModeOverrides;
	defaultMode: TranscriptMode;
	hasThinking: boolean;
}): TranscriptMode
{
	return coerce(
		overrides[sessionId] ?? defaultMode,
		{
			hasThinking,
			focusAvailable: true,
		},
	);
}

/** The view ⌃O moves to. Focus is a stop only when it is the default or the current view, as upstream does. */
export function nextTranscriptMode(
	current: TranscriptMode,
	{
		hasThinking,
		defaultIsFocus,
	}:
	{
		hasThinking: boolean;
		defaultIsFocus: boolean;
	},
): TranscriptMode
{
	const availability: ViewAvailability =
	{
		hasThinking,
		focusAvailable: defaultIsFocus || current === "focus",
	};
	const stops = TRANSCRIPT_CYCLE_ORDER.filter((mode) => coerce(mode, availability) === mode);
	const index = stops.findIndex((mode) => mode === coerce(current, availability));
	return stops[(index + 1) % stops.length] ?? "normal";
}

function capOverrides(entries: Array<[string, TranscriptMode]>): TranscriptModeOverrides
{
	return Object.fromEntries(entries.slice(-TRANSCRIPT_MODE_MAX_OVERRIDES));
}

/** Moves the session to the most-recent end, or drops it when `mode` is the default. */
export function setSessionMode(
	overrides: TranscriptModeOverrides,
	sessionId: string,
	mode: TranscriptMode,
	defaultMode: TranscriptMode,
): TranscriptModeOverrides
{
	const entries = Object.entries(overrides).filter(([id]) => id !== sessionId);
	if (mode !== defaultMode) entries.push([sessionId, mode]);
	return capOverrides(entries);
}

function browserLocalStorage(): Storage | null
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

export function loadTranscriptModeOverrides(storage: Storage | null = browserLocalStorage()): TranscriptModeOverrides
{
	if (!storage) return {};
	try
	{
		const raw = storage.getItem(TRANSCRIPT_MODE_STORAGE_KEY);
		if (raw === null) return {};
		const parsed = StoredOverridesSchema.safeParse(JSON.parse(raw));
		if (!parsed.success) return {};
		const entries: Array<[string, TranscriptMode]> = [];
		for (const [id, mode] of Object.entries(parsed.data))
		{
			if (mode !== "summary") entries.push([id, mode]);
		}
		return capOverrides(entries);
	}
	catch
	{
		// localStorage can be denied or hold corrupt JSON; per-session modes are best-effort.
		return {};
	}
}

export function saveTranscriptModeOverrides(
	overrides: TranscriptModeOverrides,
	storage: Storage | null = browserLocalStorage(),
): void
{
	if (!storage) return;
	try
	{
		storage.setItem(TRANSCRIPT_MODE_STORAGE_KEY, JSON.stringify(overrides));
	}
	catch
	{
		// localStorage can be denied or full; per-session modes are best-effort.
	}
}

/**
 * The content flags a session renders with. A session on the default mode keeps the
 * global toggles (which may be customised beyond the preset); an override uses its preset.
 * Focus restructures the transcript instead of filtering it, so it always uses Normal's preset.
 */
export function transcriptModeFlags<Flags extends object>({
	mode,
	defaultMode,
	settings,
	presets,
}: {
	mode: TranscriptMode;
	defaultMode: TranscriptMode;
	settings: Flags;
	presets: Readonly<Record<Exclude<TranscriptMode, "focus">, Readonly<Partial<Flags>>>>;
}): Partial<Flags>
{
	const preset = presets[mode === "focus" ? "normal" : mode];
	if (mode === "focus" || mode !== defaultMode)
		return {
			...preset,
		};
	const flags: Partial<Flags> = {};
	for (const key of objectKeys(preset))
	{
		flags[key] = settings[key];
	}
	return flags;
}

export function sessionHasThinking(
	lines: ReadonlyArray<
	{
		type: string;
		message?:
			|
			  {
					content?: unknown;
			  }
			| undefined;
	}>,
): boolean
{
	return lines.some((line) =>
	{
		if (line.type !== "assistant") return false;
		const content = line.message?.content;
		return (
			Array.isArray(content) &&
			content.some(
				(block: unknown) =>
					typeof block === "object" &&
					block !== null &&
					"type" in block &&
					block.type === "thinking" &&
					"thinking" in block &&
					typeof block.thinking === "string" &&
					block.thinking.trim() !== "",
			)
		);
	});
}

export const TRANSCRIPT_VIEW_NUDGE_STORAGE_KEY = "ccp-transcript-view-nudge";

/** Per mode: the session it was first picked in, or `true` once the nudge has shown. */
export type TranscriptViewNudgeState = Readonly<Partial<Record<TranscriptMode, string | true>>>;

const StoredNudgeSchema = z.partialRecord(TranscriptModeSchema, z.union([z.string().min(1), z.literal(true)]));

/**
 * Upstream's "Make {mode} your default view?" nudge: picking the same non-default mode in a
 * second session makes it due, and it shows once per mode.
 */
export function recordTranscriptViewPick(
	state: TranscriptViewNudgeState,
	{
		sessionId,
		mode,
		defaultMode,
	}:
	{
		sessionId: string;
		mode: TranscriptMode;
		defaultMode: TranscriptMode;
	},
):
{
	state: TranscriptViewNudgeState;
	due: boolean;
}
{
	const seen = state[mode];
	if (mode === defaultMode || seen === true || seen === sessionId)
		return {
			state,
			due: false,
		};
	if (seen === undefined)
		return {
			state:
			{
				...state,
				[mode]: sessionId,
			},
			due: false,
		};
	return {
		state:
		{
			...state,
			[mode]: true,
		},
		due: true,
	};
}

export function loadTranscriptViewNudge(storage: Storage | null = browserLocalStorage()): TranscriptViewNudgeState
{
	if (!storage) return {};
	try
	{
		const raw = storage.getItem(TRANSCRIPT_VIEW_NUDGE_STORAGE_KEY);
		if (raw === null) return {};
		const parsed = StoredNudgeSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : {};
	}
	catch
	{
		// localStorage can be denied or hold corrupt JSON; the nudge is best-effort.
		return {};
	}
}

export function saveTranscriptViewNudge(
	state: TranscriptViewNudgeState,
	storage: Storage | null = browserLocalStorage(),
): void
{
	if (!storage) return;
	try
	{
		storage.setItem(TRANSCRIPT_VIEW_NUDGE_STORAGE_KEY, JSON.stringify(state));
	}
	catch
	{
		// localStorage can be denied or full; the nudge is best-effort.
	}
}
