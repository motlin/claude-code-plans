import {z} from "zod";

import {formatModelName} from "./model-name";
import {launchPermissionModeLabels} from "./schema-choices";

/**
 * The composer's mode / model / effort / fast / worktree choices for the next fork or launch,
 * passed to the `claude` CLI as `--permission-mode`, `--model`, `--effort`, `--settings` and `--worktree`.
 */

/** Upstream mode registry order for a local CLI session; `default` is the CLI's name for Manual. */
export const LaunchPermissionModeSchema = z.enum(["auto", "default", "acceptEdits", "plan", "bypassPermissions"]);
export type LaunchPermissionMode = z.infer<typeof LaunchPermissionModeSchema>;

export const EffortLevelSchema = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type EffortLevel = z.infer<typeof EffortLevelSchema>;

export const EFFORT_LEVELS = EffortLevelSchema.options;

/** Same shape `validateClaudeLaunchArgs` accepts for `--model`. */
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._[\]-]*$/;
const ModelIdSchema = z.string().regex(MODEL_ID_PATTERN);

export const LaunchOptionsSchema = z.strictObject(
	{
		permissionMode: LaunchPermissionModeSchema.optional(),
		model: ModelIdSchema.optional(),
		effort: EffortLevelSchema.optional(),
		fastMode: z.boolean().optional(),
		/**
		 * Upstream's Ultracode switch: a thinking mode that combines with any effort. The CLI arms it per session through its
		 * `ultracode` settings key (`--settings`, or `/effort ultracode on|off` live).
		 */
		ultracode: z.boolean().optional(),
		/** The CLI's `-w, --worktree [name]`: start in a new git worktree with a generated name. */
		worktree: z.literal(true).optional(),
	},
);
export type LaunchOptions = z.infer<typeof LaunchOptionsSchema>;

/** CLI flags for the chosen options, one argv entry per word; never joined into a shell string. */
export function buildLaunchFlags({
	permissionMode,
	model,
	effort,
	fastMode,
	ultracode,
	worktree,
}: LaunchOptions): string[]
{
	const flags: string[] = [];
	if (permissionMode !== undefined) flags.push("--permission-mode", permissionMode);
	if (model !== undefined) flags.push("--model", model);
	if (effort !== undefined) flags.push("--effort", effort);
	const settings = launchSettings(fastMode === true, ultracode === true);
	if (settings !== null) flags.push("--settings", settings);
	// Last, so the flag's optional name can never take the next flag's value.
	if (worktree === true) flags.push("--worktree");
	return flags;
}

/**
 * The `--settings` JSON for a fast and/or Ultracode start, or null for neither. Flag settings win over
 * `fastModePerSessionOptIn`, so the session starts fast.
 */
function launchSettings(fastMode: boolean, ultracode: boolean): string | null
{
	if (!fastMode && !ultracode) return null;
	return JSON.stringify(
		{
			...(fastMode
				?
					{
						fastMode: true,
					}
				: {}),
			...(ultracode
				?
					{
						ultracode: true,
					}
				: {}),
		},
	);
}

/** Every `--settings` JSON a launch may pass: only fast mode and Ultracode, never arbitrary settings. */
export const LAUNCH_SETTINGS_VALUES: ReadonlySet<string> = new Set(
	[launchSettings(true, false), launchSettings(false, true), launchSettings(true, true)].filter(
		(value) => value !== null,
	),
);

export interface ModeMenuItem
{
	id: LaunchPermissionMode;
	label: string;
	description: string;
	warning: boolean;
	/** Upstream's inline mode badge: the settings default (`ar`) or the Recommended Auto row (`or`). */
	badge?: "default" | "recommended";
	/**
	 * A row on show but not on offer (upstream's `{disabled: true, tooltip}` permission item). The classic menu renders
	 * a disabled item's tooltip as its description line, so the why lives in `description`.
	 */
	disabled?: true;
}

/** What the Mode menu's badges read: the settings default mode, and whether Auto may be recommended. */
export interface ModeBadgeSettings
{
	/** The `permissions.defaultMode` that earns the Default badge (see `modeBadgeDefault`), or null. */
	defaultMode: string | null;
	/** False when a managed default other than auto hides Recommended (upstream's `vn`). */
	recommendAuto: boolean;
}

const MODE_DESCRIPTIONS =
{
	auto: "Runs what it judges lower-risk, blocks the rest, rarely asks",
	default: "Asks before edits and most commands",
	acceptEdits: "Edits and deletes project files without asking",
	plan: "Explores and presents a plan before editing",
	bypassPermissions: "Runs even dangerous commands without asking",
} satisfies Record<LaunchPermissionMode, string>;

/** Every mode a session can report, by full name: `dontAsk` has no menu row, but a session can start in it. */
export const MODE_LABELS: Readonly<Record<string, string>> =
{
	...launchPermissionModeLabels,
	dontAsk: "Don't ask",
};

/** Chin trigger text; upstream shortens only Bypass permissions. */
export function modeTriggerLabel(mode: LaunchPermissionMode): string
{
	return mode === "bypassPermissions" ? "Bypass" : launchPermissionModeLabels[mode];
}

/** Upstream's `NA` tooltip for a model the generic Auto rule rejects, and the catalog's Haiku 4.5 note. */
const AUTO_REQUIRES_NEWER_MODEL = "Requires Claude 4.6 or newer";

/** Catalog rows marked `auto_permission_mode:"unavailable"` (live 2026-11-10: only Haiku 4.5). */
const AUTO_UNAVAILABLE_MODELS: ReadonlySet<string> = new Set(["claude-haiku-4-5-20251001"]);

/** Upstream's `kw`: Claude 3 and Claude 4 ids before 4.6 (`-4`, `-4-0`…`-4-5`, dated `-4-YYYYMMDD`). */
const PRE_AUTO_CLAUDE_4 = /claude-[a-z]+-4(?:$|-(?:[0-5](?!\d)|\d{8}))/;

/**
 * Why Auto isn't offered for `model` (a menu value, alias or full id), or null when it is: upstream's catalog row note,
 * else its generic `kw` rule. A custom-provider or organization reason has no local data.
 */
export function autoModeLockNote(model: string): string | null
{
	const id = splitLongContext(fullModelId(model)).bare.toLowerCase();
	if (AUTO_UNAVAILABLE_MODELS.has(id) || id.includes("claude-3-") || PRE_AUTO_CLAUDE_4.test(id))
		return AUTO_REQUIRES_NEWER_MODEL;
	return null;
}

/**
 * Mode menu rows for a local session: Auto · Manual · Accept edits · Plan (+ Bypass when allowed). With `badges`, the
 * rows carry upstream's `or(ar(rows, n === r ? -1 : n), r)`: Recommended on Auto when it isn't current, and Default on
 * the settings default mode's row unless that is the Recommended row. Upstream's other Recommended gates (a model
 * that requires auto, a CLI too old to switch modes, the managed mode ceiling) have no local data. With an
 * `autoLockNote` (`autoModeLockNote`), Auto leaves the offered rows and is appended last, disabled, with the note as
 * its description line.
 */
export function modeMenuItems(
	bypassPermissionsAllowed: boolean,
	badges?: Partial<ModeBadgeSettings> &
	{
		current?: string;
	},
	autoLockNote: string | null = null,
): ModeMenuItem[]
{
	const ids = LaunchPermissionModeSchema.options.filter(
		(id) => (id !== "bypassPermissions" || bypassPermissionsAllowed) && (id !== "auto" || autoLockNote === null),
	);
	const recommended =
		badges !== undefined && badges.recommendAuto !== false && badges.current !== "auto" && ids.includes("auto")
			? "auto"
			: undefined;
	const defaultMode = badges?.defaultMode === recommended ? undefined : badges?.defaultMode;
	const rows = ids.map((id) =>
	{
		const item = modeMenuItem(id);
		if (id === recommended) item.badge = "recommended";
		else if (id === defaultMode) item.badge = "default";
		return item;
	});
	if (autoLockNote !== null)
	{
		rows.push(
			{
				...modeMenuItem("auto"),
				description: autoLockNote,
				disabled: true,
			},
		);
	}
	return rows;
}

function modeMenuItem(id: LaunchPermissionMode): ModeMenuItem
{
	return {
		id,
		label: launchPermissionModeLabels[id],
		description: MODE_DESCRIPTIONS[id],
		warning: id === "bypassPermissions",
	};
}

/** The modes a draft may start in: the Mode menu's enabled rows (`clampToAvailable`'s `available`). */
export function offeredModes(bypassPermissionsAllowed: boolean, autoLockNote: string | null): LaunchPermissionMode[]
{
	return modeMenuItems(bypassPermissionsAllowed, undefined, autoLockNote)
		.filter((item) => item.disabled !== true)
		.map((item) => item.id);
}

/** The chip naming a mode other than Auto, after the model picker. */
export interface ModeChip
{
	label: string;
	/** Why the mode is drawn in warning ink. */
	warning?: string;
	/** The mode the chip's X returns to; absent when there is no X. */
	resting?:
	{
		mode: LaunchPermissionMode;
		label: string;
	};
}

/**
 * Upstream's `QF`: the chip for the session's `mode`, or null for Auto and for a mode not known yet. Upstream rests on
 * Manual where Auto has no row at all; a local menu always has one, so a locked Auto leaves the chip without an X.
 * Until the badge settings load (upstream's `permissionModesSettled`), the chip is only the name: no warning and no X.
 */
export function modeChip({
	mode,
	bypassPermissionsAllowed,
	badges,
	autoLockNote,
}: {
	mode: string | null;
	bypassPermissionsAllowed: boolean;
	badges: ModeBadgeSettings | undefined;
	autoLockNote: string | null;
}): ModeChip | null
{
	if (mode === null || mode === "auto") return null;
	const auto =
		badges === undefined
			? undefined
			: modeMenuItems(
					bypassPermissionsAllowed,
					{
						...badges,
						current: mode,
					},
					autoLockNote,
				).find((item) => item.id === "auto" && item.disabled !== true);
	const chip: ModeChip =
	{
		label: MODE_LABELS[mode] ?? mode,
	};
	if (mode === "bypassPermissions") chip.warning = "Claude can modify or delete files without asking";
	else if (mode === "default" && auto?.badge === "recommended")
	{
		chip.warning = "Claude asks before making changes. Auto is recommended.";
	}
	if (auto !== undefined)
	{
		chip.resting =
		{
			mode: auto.id,
			label: auto.label,
		};
	}
	return chip;
}

/** Why Bypass permissions isn't offered: settings haven't turned it on, or a policy turns it off. */
export type BypassUnavailable = "settings" | "organization";

interface BypassSettings
{
	permissions?:
		|
		  {
				defaultMode?: string | undefined;
				disableBypassPermissionsMode?: string | undefined;
		  }
		| undefined;
	skipDangerousModePermissionPrompt?: boolean | undefined;
}

/**
 * Null when a launch may use Bypass permissions. It launches without the CLI's own warning prompt only when the user's
 * settings already opt into it, and `disableBypassPermissionsMode` in either settings file beats that.
 */
export function bypassUnavailable(
	user: BypassSettings | null,
	managed: BypassSettings | null,
): BypassUnavailable | null
{
	if ([user, managed].some((settings) => settings?.permissions?.disableBypassPermissionsMode === "disable"))
	{
		return "organization";
	}
	const turnedOn =
		user?.permissions?.defaultMode === "bypassPermissions" || user?.skipDangerousModePermissionPrompt === true;
	return turnedOn ? null : "settings";
}

export interface ModelChoice
{
	id: string;
	label: string;
}

/**
 * The full id each family alias currently launches: the installed CLI's `latest_per_family` (2.1.321 moved `fable`
 * from `claude-fable-5-1` to `claude-fable-5-2`). A stopgap until the table is read from the installed binary.
 */
const ALIAS_LATEST: Readonly<Record<string, string>> =
{
	opus: "claude-opus-5-5",
	fable: "claude-fable-5-2",
	sonnet: "claude-sonnet-5-5",
	haiku: "claude-haiku-5-5",
};

/** The CLI's family aliases in upstream's menu order, labelled with the version each launches. */
export const PRIMARY_MODELS: readonly ModelChoice[] = Object.entries(ALIAS_LATEST).map(([id, latest]) => (
{
	id,
	label: formatModelName(latest) ?? id,
}));

/** Upstream's "More models" submenu: older full ids the primary aliases no longer launch, in its order. */
export const MORE_MODELS: readonly ModelChoice[] = [
	"claude-fable-5-1",
	"claude-haiku-4-5-20251001",
	"claude-sonnet-5",
	"claude-opus-5",
	"claude-fable-5",
	"claude-opus-4-8",
	"claude-opus-4-7",
	"claude-opus-4-6",
	"claude-sonnet-4-6",
].map((id) => (
{
	id,
	label: formatModelName(id) ?? id,
}));

/** What `claude` launches when settings name no model. */
export const CLI_DEFAULT_MODEL = "claude-opus-5-5";

/** The model `claude` would launch with for a settings.json `model` value, as a full id. */
export function resolveLaunchModel(settingsModel: string | null): string
{
	if (!settingsModel || settingsModel === "default") return CLI_DEFAULT_MODEL;
	return (Object.hasOwn(ALIAS_LATEST, settingsModel) ? ALIAS_LATEST[settingsModel] : undefined) ?? settingsModel;
}

/** The CLI's `[1m]` long-context suffix: the same model with a 1M-token window. */
const LONG_CONTEXT_SUFFIX = "[1m]";

function splitLongContext(id: string):
{
	bare: string;
	twin: boolean;
}
{
	return id.endsWith(LONG_CONTEXT_SUFFIX)
		?
			{
				bare: id.slice(0, -LONG_CONTEXT_SUFFIX.length),
				twin: true,
			}
		:
			{
				bare: id,
				twin: false,
			};
}

/** The full id a Model menu row launches: an alias resolves to its latest model, keeping a `[1m]` suffix. */
export function fullModelId(id: string): string
{
	const {bare, twin} = splitLongContext(id);
	return `${resolveLaunchModel(bare)}${twin ? LONG_CONTEXT_SUFFIX : ""}`;
}

/** The Model menu's rows: the primary aliases and the More models submenu. */
export interface ModelCatalog
{
	primary: readonly ModelChoice[];
	more: readonly ModelChoice[];
}

export const DEFAULT_MODEL_CATALOG: ModelCatalog =
{
	primary: PRIMARY_MODELS,
	more: MORE_MODELS,
};

/**
 * Upstream's `uK` + `Kc`: every settings `model` or `availableModels` entry ending `[1m]` adds that model's
 * long-context twin right after its row, named with the " 1M" suffix (upstream gates this on the
 * `cc_settings_long_context_rows_main` flag).
 */
export function modelRowsFor({
	settingsModel,
	availableModels,
}: {
	settingsModel: string | null;
	availableModels: readonly string[] | undefined;
}): ModelCatalog
{
	const twins = new Set(
		[settingsModel, ...(availableModels ?? [])]
			.map((entry) => entry?.trim() ?? "")
			.filter((entry) => entry.endsWith(LONG_CONTEXT_SUFFIX))
			.map(fullModelId),
	);
	if (twins.size === 0) return DEFAULT_MODEL_CATALOG;
	const withTwins = (rows: readonly ModelChoice[]) =>
		rows.flatMap((row) =>
			twins.has(`${fullModelId(row.id)}${LONG_CONTEXT_SUFFIX}`)
				? [
						row,
						{
							id: `${row.id}${LONG_CONTEXT_SUFFIX}`,
							label: `${row.label} 1M`,
						},
					]
				: [row],
		);
	return {
		primary: withTwins(DEFAULT_MODEL_CATALOG.primary),
		more: withTwins(DEFAULT_MODEL_CATALOG.more),
	};
}

/**
 * The Model menu value a session's model id selects: the full id when "More
 * models" lists it, else its family alias, else null.
 */
export function modelMenuValue(id: string | null): string | null
{
	if (id === null) return null;
	const bare = id.replace(/\[[^\]]*\]$/, "");
	if (MORE_MODELS.some((model) => model.id === bare)) return bare;
	const family = bare.replace(/^claude-/, "").split("-")[0];
	return PRIMARY_MODELS.find((model) => model.id === family)?.id ?? null;
}

/** A value's `[1m]` twin when the rows list it, else the value itself. */
function withTwin(value: string, twin: boolean, rows: readonly ModelChoice[]): string
{
	const twinId = `${value}${LONG_CONTEXT_SUFFIX}`;
	return twin && rows.some((row) => row.id === twinId) ? twinId : value;
}

/** `modelMenuValue`, checking a `[1m]` id's twin row when the catalog lists it. */
export function catalogMenuValue(id: string, catalog: ModelCatalog): string | null
{
	const value = modelMenuValue(id);
	if (value === null) return null;
	return withTwin(value, splitLongContext(id).twin, [...catalog.primary, ...catalog.more]);
}

/** The primary row a menu value checks: an alias, or the full id an alias launches; a `[1m]` value checks its twin. */
export function primaryModelMenuValue(current: string | undefined, catalog = DEFAULT_MODEL_CATALOG): string
{
	if (current === undefined) return "";
	const {bare, twin} = splitLongContext(current);
	const alias = Object.hasOwn(ALIAS_LATEST, bare)
		? bare
		: (Object.entries(ALIAS_LATEST).find(([, latest]) => latest === bare)?.[0] ?? "");
	return alias === "" ? "" : withTwin(alias, twin, catalog.primary);
}

/** The "More models" row a menu value checks: an alias checks the full id it launches. */
export function moreModelsMenuValue(current: string | undefined, catalog = DEFAULT_MODEL_CATALOG): string
{
	if (current === undefined) return "";
	const {bare, twin} = splitLongContext(current);
	return withTwin(resolveLaunchModel(bare), twin, catalog.more);
}

/** Models whose catalog entry offers the Fast mode toggle (upstream `fast_mode:{type:"toggle"}`). */
const FAST_MODE_MODELS: ReadonlySet<string> = new Set([
	"claude-opus-5-5",
	"claude-fable-5-2",
	"claude-opus-5",
	"claude-opus-4-8",
	"claude-opus-4-6",
]);

/** Whether a model id or family alias offers fast mode; a `[1m]` context suffix doesn't matter. */
export function fastModeSupported(model: string): boolean
{
	return FAST_MODE_MODELS.has(resolveLaunchModel(model.replace(/\[[^\]]*\]$/, "")));
}

/** Upstream's Max row tooltip for a model whose Max carries the usage warning badge. */
export const MAX_EFFORT_TOOLTIP =
	"Claude thinks longer with Max effort and can consume 3.5× or more usage than Medium.";
/** Upstream's Max row tooltip on every other model. */
export const MAX_EFFORT_GENERIC_TOOLTIP =
	"May use excessive tokens resulting in long response times and may hit token limits. Use sparingly for the hardest tasks.";

const ALL_LEVELS: readonly EffortLevel[] = EFFORT_LEVELS;
const NO_XHIGH: readonly EffortLevel[] = ["low", "medium", "high", "max"];

/**
 * Each model's `thinking.effort_options` from the live claude.ai catalog (mirrored by the CLI's embedded
 * `surfaces.cc`): its levels in catalog order and the one badged Recommended (also the model's default effort).
 * Keyed by full id without a date suffix. Models absent here take Opus 5.5's rows without its Max warning; the
 * Haiku 4.5 family (`thinking.type: "none"`) offers no Effort section.
 */
const EFFORT_CATALOG: Readonly<
	Record<
		string,
		{
			levels: readonly EffortLevel[];
			recommended: EffortLevel;
		}
	>
> =
{
	"claude-opus-5-5":
	{
		levels: ALL_LEVELS,
		recommended: "medium",
	},
	"claude-fable-5-2":
	{
		levels: ALL_LEVELS,
		recommended: "medium",
	},
	"claude-fable-5-1":
	{
		levels: ALL_LEVELS,
		recommended: "high",
	},
	"claude-sonnet-5-5":
	{
		levels: ALL_LEVELS,
		recommended: "medium",
	},
	"claude-haiku-5-5":
	{
		levels: ALL_LEVELS,
		recommended: "medium",
	},
	"claude-sonnet-5":
	{
		levels: ALL_LEVELS,
		recommended: "high",
	},
	"claude-opus-5":
	{
		levels: ALL_LEVELS,
		recommended: "high",
	},
	"claude-fable-5":
	{
		levels: ALL_LEVELS,
		recommended: "high",
	},
	"claude-opus-4-8":
	{
		levels: ALL_LEVELS,
		recommended: "high",
	},
	"claude-opus-4-7":
	{
		levels: ALL_LEVELS,
		recommended: "xhigh",
	},
	"claude-opus-4-6":
	{
		levels: NO_XHIGH,
		recommended: "high",
	},
	"claude-sonnet-4-6":
	{
		levels: NO_XHIGH,
		recommended: "high",
	},
	"claude-haiku-4-5":
	{
		levels: [],
		recommended: "medium",
	},
};
const UNKNOWN_MODEL_EFFORT =
{
	levels: ALL_LEVELS,
	recommended: "medium",
} as const;

/** Only the web catalog badges Opus 5.5's Max "3.5× or more usage"; the CLI's copy gives it the generic tooltip. */
const MAX_WARNING_MODELS: ReadonlySet<string> = new Set(["claude-opus-5-5"]);

/** One Effort submenu row: upstream's catalog option with its Recommended badge, Max warning badge and tooltip. */
export interface EffortOption
{
	id: EffortLevel;
	recommended: boolean;
	/** Upstream's warning badge (`badge.variant === "warning"`): the chip, trigger icon and aria suffix. */
	maxWarning: boolean;
	tooltip?: string;
}

function catalogKey(model: string): string
{
	return resolveLaunchModel(model.replace(/\[[^\]]*\]$/, "")).replace(/-\d{8}$/, "");
}

function catalogEntry(model: string)
{
	const key = catalogKey(model);
	return {
		key,
		entry: Object.hasOwn(EFFORT_CATALOG, key) ? EFFORT_CATALOG[key] : undefined,
	};
}

/** The Effort submenu rows a model id or alias offers, in catalog order; empty when it has no Effort section. */
export function effortOptionsFor(model: string): EffortOption[]
{
	const {key, entry} = catalogEntry(model);
	const {levels, recommended} = entry ?? UNKNOWN_MODEL_EFFORT;
	const warning = MAX_WARNING_MODELS.has(key);
	return levels.map((id) =>
		id === "max"
			?
				{
					id,
					recommended: false,
					maxWarning: warning,
					tooltip: warning ? MAX_EFFORT_TOOLTIP : MAX_EFFORT_GENERIC_TOOLTIP,
				}
			:
				{
					id,
					recommended: id === recommended,
					maxWarning: false,
				},
	);
}

/** The effort levels a model id or alias offers; empty when it has no Effort section. */
export function effortLevelsFor(model: string): readonly EffortLevel[]
{
	return effortOptionsFor(model).map((option) => option.id);
}

/** The effort a model runs at when nothing picked one (its Recommended level), or null when it has no effort. */
export function defaultEffortFor(model: string): EffortLevel | null
{
	const {entry} = catalogEntry(model);
	const {levels, recommended} = entry ?? UNKNOWN_MODEL_EFFORT;
	return levels.length === 0 ? null : recommended;
}

/**
 * Options with a new model. Fast mode is dropped when that model lacks it, as the CLI turns it off; so is an effort
 * it doesn't offer, so the chin falls back to the session's or the model's own effort, as upstream's per-model memory.
 */
export function withModel(options: LaunchOptions, model: string): LaunchOptions
{
	const {fastMode, effort, ...rest} = options;
	return {
		...rest,
		...(effort !== undefined && effortLevelsFor(model).includes(effort)
			?
				{
					effort,
				}
			: {}),
		...(fastMode !== undefined && fastModeSupported(model)
			?
				{
					fastMode,
				}
			: {}),
		model,
	};
}

export function modelLabel(id: string): string
{
	if (id === "default") return modelLabel(CLI_DEFAULT_MODEL);
	const {bare, twin} = splitLongContext(id);
	if (twin) return `${modelLabel(bare)} 1M`;
	return [...PRIMARY_MODELS, ...MORE_MODELS].find((model) => model.id === id)?.label ?? formatModelName(id) ?? id;
}

/** The CLI's shift+tab permission-mode cycle; modes the session lacks are skipped. */
const PERMISSION_MODE_CYCLE: readonly LaunchPermissionMode[] = [
	"default",
	"acceptEdits",
	"plan",
	"auto",
	"bypassPermissions",
];

/**
 * Shift+tab presses that step a live CLI from `current` to `target`, or null
 * when either mode is outside the session's cycle.
 */
export function shiftTabCount(
	current: string,
	target: LaunchPermissionMode,
	availableModes: readonly LaunchPermissionMode[],
): number | null
{
	const cycle = PERMISSION_MODE_CYCLE.filter((mode) => availableModes.includes(mode));
	const from = cycle.findIndex((mode) => mode === current);
	const to = cycle.indexOf(target);
	if (from === -1 || to === -1) return null;
	return (to - from + cycle.length) % cycle.length;
}

/** Chin picks steer the live pane only while it is idle and accepts writes. */
export function canApplyLive({
	hasLivePane,
	writesEnabled,
	working,
}: {
	hasLivePane: boolean;
	writesEnabled: boolean;
	working: boolean;
}): boolean
{
	return hasLivePane && writesEnabled && !working;
}

/** One chin pick applied to a live pane: a `/model`, `/effort`, `/effort ultracode` or `/fast` prompt, or shift+tab presses. */
export const LiveOptionChangeSchema = z.discriminatedUnion("kind", [
	z.strictObject(
		{
			kind: z.literal("model"),
			model: ModelIdSchema,
		},
	),
	z.strictObject(
		{
			kind: z.literal("effort"),
			effort: EffortLevelSchema,
		},
	),
	z.strictObject(
		{
			kind: z.literal("fast"),
			on: z.boolean(),
		},
	),
	z.strictObject(
		{
			kind: z.literal("ultracode"),
			on: z.boolean(),
		},
	),
	z.strictObject(
		{
			kind: z.literal("mode"),
			presses: z
				.number()
				.int()
				.min(1)
				.max(PERMISSION_MODE_CYCLE.length - 1),
		},
	),
]);
export type LiveOptionChange = z.infer<typeof LiveOptionChangeSchema>;
