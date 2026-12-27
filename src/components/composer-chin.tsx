import {useQuery} from "@tanstack/react-query";
import {ArrowRight, SquareSlash} from "lucide-react";
import
{
	lazy,
	memo,
	type ReactNode,
	type Ref,
	type RefObject,
	Suspense,
	useCallback,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
} from "react";

import
{
	type ComposerState,
	type ComposerUsage,
	contextRingPercent,
	FIVE_HOUR_LABEL,
	formatResetLabel,
	formatUsageAriaLabel,
	formatUsageTooltipRows,
	USAGE_RING_CIRCUMFERENCE,
	usageRingDashoffset,
	usageRingMode,
	usageRingPercent,
	usageRingSeverity,
	type RateLimitWindow,
	WEEKLY_LABEL,
} from "../lib/composer-state";
import type {UsageSeverity} from "../lib/usage";
import {scopedEmptyCaption} from "../lib/usage-family";
import
{
	type EffortLevel,
	EffortLevelSchema,
	effortOptionsFor,
	type BypassUnavailable,
	fastModeSupported,
	type LaunchOptions,
	type LaunchPermissionMode,
	LaunchPermissionModeSchema,
	MODE_LABELS,
	catalogMenuValue,
	modeTriggerLabel,
	modelLabel,
	modelMenuValue,
	withModel,
	modeChip,
	type ModeBadgeSettings,
	offeredModes,
} from "../lib/launch-options";
import {clampToAvailable} from "../lib/folder-permission-mode";
import {settingsModelMenu} from "../lib/retry-model-items";
import {useShortcutKeys} from "../hooks/use-shortcut";
import {effortLevelLabels} from "../lib/schema-choices";
import {ConnectorsLoadingItem} from "./composer-connectors-loading";
import
{
	type ChinMenu,
	type ChinSurface,
	ModeMenu,
	ModeMenuRows,
	ModelMenu,
	type ModelMenuFlyout,
} from "./composer-launch-menus";
import {ComposerModeChip} from "./composer-mode-chip";
import {type TryAutoCoachOffer, tryAutoCoachEligible} from "../lib/try-auto-coach";
import
{
	ADD_BUTTON_CLASS,
	CHIN_CHIP_PAIR_CLASS,
	CHIN_CHIP_PAIR_MODEL_CLASS,
	CHIN_ICON_INK_CLASS,
	CHIN_LEADING_SPACER_CLASS,
	CHIN_PICKERS_CLASS,
	ENVIRONMENT_CHIP_CLASS,
	ENVIRONMENT_PICKERS_CLASS,
	ENVIRONMENT_SLOT_CLASS,
	TUCKED_MODE_CLASS,
	USAGE_RING_CLASS,
	USAGE_RING_WRAPPER_CLASS,
} from "./composer-tokens";
import {localAccountQueryOptions} from "../lib/api/local-account";
import {announce} from "../lib/live-announcer";
import {settingsHash} from "../lib/settings-hash";
import {ConfirmDialog} from "./confirm-dialog";
import {Icon} from "./ui/icon";
import {ComposerChinFrame} from "./composer-chin-frame";
import
{
	Menu,
	MenuContent,
	MenuItem,
	MenuRadioGroup,
	MenuSub,
	MenuSubContent,
	MenuSubTrigger,
	MenuTrigger,
} from "./ui/menu";
import {POPOVER_SCROLL_BODY_CLASS, PopoverRoot, PopoverTitle, PopoverTrigger, PopoverContent} from "./ui/popover";
import {Tooltip} from "./ui/tooltip";
import {UsagePopoverLimitRow} from "./usage-limit-row";
import type {UsageRingContext, UsagePopoverContextSection} from "./usage-popover-context";
import {loadedUsagePopoverContext, preloadUsagePopoverContext} from "./usage-popover-context-loader";
import {usePermissionModeGuard} from "./use-permission-mode-guard";
import {useRenameAfterMenuClose} from "./use-rename-after-menu-close";
import {USAGE_BARS_CROSSFADE} from "../lib/usage-bars-grow";
import {UsageBars} from "./usage-bars";

const LazyTryAutoCoachMark = lazy(async () =>
	import("./try-auto-coach-mark").then((module) => (
	{
		default: module.TryAutoCoachMark,
	})),
);

// Keeps the Customize API schemas and router hooks out of the composer's cold load.
const loadConnectorsMenu = async () =>
	import("./composer-connectors-menu").then((module) => (
	{
		default: module.ComposerConnectorsMenu,
	}));
const ComposerConnectorsMenu = lazy(loadConnectorsMenu);
const LazyUsagePopoverContextSection = lazy(async () =>
	preloadUsagePopoverContext().then((module) => (
	{
		default: module.UsagePopoverContextSection,
	})),
);

/**
 * The context section, synchronously once its chunk is in hand (a context-mode ring preloads it on mount).
 * The module is read once per mount, so a cold-opened section isn't remounted when the chunk lands mid-life.
 */
function ContextSection(props: Parameters<typeof UsagePopoverContextSection>[0])
{
	const [loaded] = useState(loadedUsagePopoverContext);
	if (loaded !== null) return <loaded.UsagePopoverContextSection {...props} />;
	return (
		<Suspense fallback={null}>
			<LazyUsagePopoverContextSection {...props} />
		</Suspense>
	);
}

/** Upstream's 2026-10-20 usage popover: r10, and up to 640px (or the room left) tall before its own scroll. */
const POPUP_CLASS =
	"w-[360px] max-w-[calc(100vw-2rem)] max-h-[min(var(--available-height),640px)] rounded-r7 bg-[var(--menu-bg)] p-0 text-body text-primary shadow-[var(--menu-shadow)] outline-none";

function UsagePopoverBody({
	usage,
	onNavigate,
	context,
}: {
	usage: ComposerUsage | null;
	onNavigate: () => void;
	context: UsagePopoverContextProps;
})
{
	const {data: account} = useQuery(localAccountQueryOptions);
	const now = Date.now();
	const windowRow = (key: string, label: string, window: RateLimitWindow) => (
	{
		key,
		label,
		usedPercentage: window.usedPercentage,
		severity: undefined,
		caption: formatResetLabel(window.resetsAt, now) ?? "Starts with your first message",
	});
	// Upstream's `Gn`: the session and week, then the cached per-model rows of the model's family.
	const limits = [
		...(usage?.fiveHour ? [windowRow("session", FIVE_HOUR_LABEL, usage.fiveHour)] : []),
		...(usage?.weekly ? [windowRow("weekly_all", WEEKLY_LABEL, usage.weekly)] : []),
		...(usage?.scoped ?? []).map((meter) => (
		{
			key: meter.key,
			label: meter.label,
			usedPercentage: meter.usedPercentage,
			severity: meter.severity,
			// Upstream's `zn`: a passed reset falls back to the not-started copy.
			caption:
				(meter.resetsAt === null ? null : formatResetLabel(meter.resetsAt, now)) ?? scopedEmptyCaption(meter),
		})),
	];
	const planDetail = account?.planDetail;
	return (
		<>
			<PopoverTitle className="sr-only">Usage</PopoverTitle>
			<div className="flex flex-col py-1.5">
				{usage !== null && usageRingMode(usage) === "context" ? (
					<ContextSection usage={usage} {...context} />
				) : (
					<UsageBars surface="popover" enabled={USAGE_BARS_CROSSFADE}>
						<div className="flex flex-col gap-1.5">
							<div
								data-usage-popover-header
								className="flex min-h-5 items-center justify-between gap-2 px-3 py-1"
							>
								<span className="text-[12px]/[15px] text-muted-as-secondary">
									{planDetail === undefined
										? "Plan usage limits"
										: `Plan usage limits · ${planDetail}`}
								</span>
								{/* Upstream's `DT`: a ghost xxs "See all" button, flush end with a pad-sm outset. */}
								<a
									href={`#${settingsHash("usage")}`}
									aria-label="See all usage in Settings"
									onClick={onNavigate}
									className="-me-1 inline-flex h-5 items-center gap-1 rounded-r4 px-1.5 text-[12px]/[15px] text-primary outline-none hover:bg-alpha-1 focus-visible:bg-alpha-1"
								>
									See all
									<ArrowRight aria-hidden="true" className="-me-1 size-3 rtl:-scale-x-100" />
								</a>
							</div>
							{limits.length > 0 && (
								<div role="group" aria-label="Usage limits" className="flex flex-col gap-1.5">
									<div className="flex flex-col gap-2 px-3 pb-1">
										{limits.map((limit) => (
											<UsagePopoverLimitRow
												key={limit.key}
												label={limit.label}
												usedPercentage={limit.usedPercentage}
												severity={limit.severity}
												caption={limit.caption}
											/>
										))}
									</div>
								</div>
							)}
						</div>
					</UsageBars>
				)}
			</div>
		</>
	);
}

/** Upstream's `RZ` arc strokes: --cds-fill-accent, fill-warning and fill-danger. */
const USAGE_RING_STROKES: Record<UsageSeverity, string> =
{
	normal: "var(--color-fill-accent)",
	warning: "var(--color-usage-warning)",
	critical: "var(--color-usage-danger)",
};

type UsagePopoverContextProps = Omit<Parameters<typeof UsagePopoverContextSection>[0], "usage">;

/** Opens the ring's popover with its Context window section expanded (upstream's `openRequest {menu: "context"}`). */
export interface UsageRingHandle
{
	openContext: () => void;
}

export function UsageRing({
	usage,
	context,
	ref,
}: {
	usage: ComposerUsage | null;
	/** The session's breakdown and compact action for the context-mode popover; the home ring has none. */
	context?: UsageRingContext | undefined;
	ref?: Ref<UsageRingHandle> | undefined;
})
{
	const [open, setOpen] = useState(false);
	const [contextExpanded, setContextExpanded] = useState(false);
	const now = Date.now();
	const contextMode = usageRingMode(usage) === "context";
	const percent = contextMode ? (contextRingPercent(usage) ?? 0) : usageRingPercent(usage);
	useEffect(() =>
	{
		if (contextMode) void preloadUsagePopoverContext();
	}, [contextMode]);
	// Upstream's `Le`: closing the popover collapses the section again.
	const onOpenChange = (next: boolean) =>
	{
		setOpen(next);
		if (!next) setContextExpanded(false);
	};
	useImperativeHandle(ref, () => (
	{
		openContext: () =>
		{
			setOpen(true);
			setContextExpanded(true);
		},
	}));
	return (
		<PopoverRoot open={open} onOpenChange={onOpenChange}>
			<Tooltip content={formatUsageTooltipRows(usage, now).join("\n")} multiline keepLines>
				<PopoverTrigger
					data-cds="Button"
					aria-label={formatUsageAriaLabel(usage, now)}
					className={USAGE_RING_CLASS}
				>
					<svg width="14" height="14" viewBox="0 0 14 14" className="-rotate-90" aria-hidden="true">
						<circle
							data-ring-track=""
							cx="7"
							cy="7"
							r="6"
							fill="none"
							strokeWidth="2"
							stroke="var(--color-alpha-3)"
						/>
						<circle
							data-ring-arc=""
							cx="7"
							cy="7"
							r="6"
							fill="none"
							strokeWidth="2"
							strokeLinecap="round"
							stroke={USAGE_RING_STROKES[usageRingSeverity(usage)]}
							strokeDasharray={USAGE_RING_CIRCUMFERENCE}
							strokeDashoffset={usageRingDashoffset(percent)}
							className="transition-[stroke-dashoffset] duration-300"
						/>
					</svg>
				</PopoverTrigger>
			</Tooltip>
			<PopoverContent side="top" align="end" sideOffset={8} className={POPUP_CLASS}>
				<div className={POPOVER_SCROLL_BODY_CLASS}>
					<UsagePopoverBody
						usage={usage}
						onNavigate={() =>
						{
							setOpen(false);
						}}
						context={
						{
							context,
							expanded: contextExpanded,
							onToggle: () =>
							{
								setContextExpanded((value) => !value);
							},
							onCompact: () =>
							{
								onOpenChange(false);
								context?.compact?.onCompact();
							},
						}}
					/>
				</div>
			</PopoverContent>
		</PopoverRoot>
	);
}

/**
 * The launch options' own mode, or undefined before one is picked. Upstream's derived demotion: the stored pick keeps
 * Auto, so a model that runs Auto brings it back.
 */
function pickedMode({
	launchOptions: {permissionMode},
	autoLockNote = null,
	bypassPermissionsAllowed,
}: ChinLaunchControls): LaunchPermissionMode | undefined
{
	return permissionMode === undefined || autoLockNote === null
		? permissionMode
		: clampToAvailable(permissionMode, offeredModes(bypassPermissionsAllowed, autoLockNote));
}

/** The mode the composer is in, or null while the session's isn't known. */
function currentMode(state: ComposerState, launch: ChinLaunchControls): string | null
{
	return pickedMode(launch) ?? state.mode?.id ?? null;
}

/** A mode pick that passed the consent guard, from any of the composer's mode controls. */
function applyMode(launch: ChinLaunchControls, permissionMode: LaunchPermissionMode): void
{
	launch.onPermissionModePick?.(permissionMode);
	launch.onLaunchOptionsChange(
		{
			...launch.launchOptions,
			permissionMode,
		},
	);
}

/**
 * Upstream's + menu at the composer card's left edge: Add files or photos (⌘U), Slash commands,
 * the connectors submenu and the Permission mode submenu.
 */
export const ComposerAddMenu = memo(function ComposerAddMenu({
	onInsertSlash,
	onAddFiles,
	active,
	cwd,
	sessionId,
	chin,
	launch,
}: {
	onInsertSlash: () => void;
	/** The composer's chin; without one there is no Permission mode row. */
	chin: ComposerState | undefined;
	launch: ChinLaunchControls;
	/** The composer's folder: the Connectors submenu lists only this project's servers. */
	cwd?: string | undefined;
	/** A session composer's session: the Connectors submenu marks the servers that failed to connect in it. */
	sessionId?: string | undefined;
	/** Upstream's `isPanelActive`: only the active pane's row shows the ⌘U keycap. */
	active: boolean;
	/** ⌘U "Add files or photos": opens the composer's file picker. */
	onAddFiles: () => void;
})
{
	const addFilesKeys = useShortcutKeys("add_files").keys;
	// The closing menu would hand focus back to Add, so the "/" goes in once it has closed.
	const slashAfterClose = useRenameAfterMenuClose(onInsertSlash);
	// Held here, not in the submenu, whose unmount would take the consent dialog with it.
	const {guard, gate} = usePermissionModeGuard(launch.permissionWorkspace);
	const modePicked = useRef(false);
	const mode = chin === undefined ? null : currentMode(chin, launch);
	const menu = (
		<Menu
			onOpenChange={(open) =>
			{
				if (open) modePicked.current = false;
			}}
			onOpenChangeComplete={slashAfterClose.onOpenChangeComplete}
		>
			<Tooltip content="Add" side="top" suppressAfterPopup>
				<MenuTrigger aria-label="Add" className={ADD_BUTTON_CLASS}>
					<Icon name="Add" size="auto" className={CHIN_ICON_INK_CLASS} />
				</MenuTrigger>
			</Tooltip>
			<MenuContent
				side="top"
				sideOffset={6}
				finalFocus={() => (modePicked.current ? launch.composerRef.current : slashAfterClose.finalFocus())}
			>
				<MenuItem
					icon={<Icon name="Attachment" size="auto" />}
					onSelect={onAddFiles}
					{...(active
						?
							{
								shortcut: addFilesKeys,
							}
						: {})}
				>
					Add files or photos
				</MenuItem>
				<MenuItem icon={<SquareSlash />} onSelect={slashAfterClose.requestRename}>
					Slash commands
				</MenuItem>
				<Suspense fallback={<ConnectorsLoadingItem />}>
					<ComposerConnectorsMenu cwd={cwd} sessionId={sessionId} />
				</Suspense>
				{chin !== undefined && (
					<MenuSub>
						<MenuSubTrigger
							icon={<Icon name="LockShield" size="auto" />}
							value={mode === null ? undefined : (MODE_LABELS[mode] ?? mode)}
							data-testid="tucked-mode-trigger"
						>
							Permission mode
						</MenuSubTrigger>
						<MenuSubContent maxWidthClass="max-w-96" className="break-words">
							<MenuRadioGroup
								value={mode ?? ""}
								onValueChange={(value: string) =>
								{
									const picked = LaunchPermissionModeSchema.parse(value);
									modePicked.current = true;
									guard(picked, () =>
									{
										applyMode(launch, picked);
									});
								}}
							>
								<ModeMenuRows
									numbered={false}
									current={mode ?? ""}
									bypassPermissionsAllowed={launch.bypassPermissionsAllowed}
									badges={launch.modeBadges}
									autoLockNote={launch.autoLockNote}
									bypassUnavailable={launch.bypassUnavailable}
								/>
							</MenuRadioGroup>
						</MenuSubContent>
					</MenuSub>
				)}
			</MenuContent>
		</Menu>
	);
	return (
		<>
			{menu}
			{gate}
		</>
	);
});

export interface ChinLaunchControls
{
	launchOptions: LaunchOptions;
	onLaunchOptionsChange: (next: LaunchOptions) => void;
	openMenu: ChinMenu | null;
	onOpenMenuChange: (menu: ChinMenu | null) => void;
	bypassPermissionsAllowed: boolean;
	/** Why Bypass permissions isn't offered, or null when it is or while that loads. */
	bypassUnavailable: BypassUnavailable | null;
	/** What the Mode menu's Default / Recommended badges read. */
	modeBadges?: ModeBadgeSettings | undefined;
	/** The home draft's Auto lock for its picked model (`autoModeLockNote`); a pick of Auto shows clamped while set. */
	autoLockNote?: string | null | undefined;
	/** The folder the Bypass ack is kept for (`consentWorkspaceKey`), or "" before one is known. */
	permissionWorkspace: string;
	/** The prompt editor, which takes focus after a mode pick. */
	composerRef: RefObject<HTMLElement | null>;
	/** A Mode menu pick that passed the consent guard, for the folder's remembered mode. */
	onPermissionModePick?: ((mode: LaunchPermissionMode) => void) | undefined;
	/** A live session is cached at its effort, so changing it asks first. */
	confirmEffortChange?: boolean;
	/** The home draft's try-auto coach mark offer; the mark shows once the Mode pick is an explicit Manual. */
	tryAutoCoach?: TryAutoCoachOffer | undefined;
	/** The grouped "/" menu's Model row: the model menu opens beside it instead of above its own trigger. */
	modelFlyout?: ModelMenuFlyout | null | undefined;
}

/** A `/effort <level>`, `/model <id>` or `/fast` sent from the composer, applied the way a menu pick is. */
export type ChinPick =
	|
	  {
			effort: EffortLevel;
	  }
	|
	  {
			model: string;
	  }
	|
	  {
			fastMode: boolean;
	  };

export interface ChinPickHandle
{
	pick: (pick: ChinPick) => void;
	/** The chin's fast state; `canToggle` is false when the current model has no Fast mode section or it is blocked. */
	fastState: () =>
	{
		on: boolean;
		canToggle: boolean;
	};
	/** Opens the usage ring's popover with its Context window section expanded. */
	openContext: () => void;
}

function effortText(effort: string): string
{
	const level = EffortLevelSchema.safeParse(effort);
	return level.success ? effortLevelLabels[level.data] : effort;
}

/**
 * The claude.ai/code composer chin: an empty leading slot, the session's folder, place and branch, then the trailing
 * model + effort picker, a chip naming any permission mode but Auto and the 14px usage ring. The new-session bar draws
 * only that trailing group, in the same order. Model and effort open a menu whose choices apply to the live pane or the
 * next fork or launch. The mode menu's trigger is always tucked out of sight: ⌥⌘M and /permissions open it, and the
 * + menu holds the same rows.
 */
export const ComposerChin = memo(function ComposerChin({
	state,
	launch,
	surface,
	pickRef,
	usageContext,
	rowFacts,
	pickersRef,
	modeChipRef,
}: {
	state: ComposerState;
	launch: ChinLaunchControls;
	surface: ChinSurface;
	pickRef?: Ref<ChinPickHandle> | undefined;
	/** The bar's pickers group, measured by the environment bar's icon-only collapse. */
	pickersRef?: RefObject<HTMLDivElement | null> | undefined;
	/** The bar's mode chip slot, whose resizes the collapse also watches. */
	modeChipRef?: RefObject<HTMLDivElement | null> | undefined;
	/** The session's context breakdown and compact action for the usage ring's context-mode popover. */
	usageContext?: UsageRingContext | undefined;
	/** The session chin's folder, place and branch; the bar never draws them. */
	rowFacts?: ReactNode;
})
{
	const ringRef = useRef<UsageRingHandle>(null);
	const [chipSlot, setChipSlot] = useState<HTMLDivElement | null>(null);
	const attachChipSlot = useCallback(
		(el: HTMLDivElement | null) =>
		{
			setChipSlot(el);
			if (modeChipRef !== undefined) modeChipRef.current = el;
		},
		[modeChipRef],
	);
	const {guard, gate} = usePermissionModeGuard(launch.permissionWorkspace);
	const {launchOptions, onLaunchOptionsChange, openMenu, onOpenMenuChange} = launch;
	// Keeps the picked level while the confirm fades out, so its copy doesn't flicker.
	const [effortConfirm, setEffortConfirm] = useState<
	{
		effort: EffortLevel;
		open: boolean;
	}>(
		{
			effort: "high",
			open: false,
		},
	);
	const currentEffort = launchOptions.effort ?? state.effort.id;
	const selectEffort = (effort: EffortLevel) =>
	{
		if (launch.confirmEffortChange !== true)
		{
			onLaunchOptionsChange(
				{
					...launchOptions,
					effort,
				},
			);
		}
		else if (effort !== currentEffort)
		{
			onOpenMenuChange(null);
			setEffortConfirm(
				{
					effort,
					open: true,
				},
			);
		}
	};
	const ultracode = launchOptions.ultracode ?? false;
	const selectUltracode = (on: boolean) =>
	{
		onLaunchOptionsChange(
			{
				...launchOptions,
				ultracode: on,
			},
		);
	};
	const selectModel = (model: string) =>
	{
		onLaunchOptionsChange(withModel(launchOptions, model));
	};
	const {catalog, restrictionFor, defaultModel} = settingsModelMenu(state);
	// A session model neither list has stays the current value: upstream's checked "Unsupported model" row.
	const currentModel = launchOptions.model ?? catalogMenuValue(state.modelId, catalog) ?? state.modelId;
	// Upstream's `fastModeOn = !blocked && value`; a blocked session can't pick it either.
	const fastModeBlocked = state.fastModeBlocked;
	const fastMode = fastModeBlocked === null && (launchOptions.fastMode ?? state.fastMode);
	const selectFastMode = (on: boolean) =>
	{
		if (fastModeBlocked !== null) return;
		onLaunchOptionsChange(
			{
				...launchOptions,
				fastMode: on,
			},
		);
	};
	useImperativeHandle(pickRef, () => (
	{
		pick: (pick) =>
		{
			if ("effort" in pick) selectEffort(pick.effort);
			else if ("model" in pick) selectModel(pick.model);
			else selectFastMode(pick.fastMode);
		},
		fastState: () => (
		{
			on: fastMode,
			canToggle: fastModeBlocked === null && fastModeSupported(currentModel),
		}),
		openContext: () =>
		{
			ringRef.current?.openContext();
		},
	}));
	const menuProps = (menu: ChinMenu) => (
	{
		open: openMenu === menu,
		onOpenChange: (open: boolean) =>
		{
			onOpenMenuChange(open ? menu : null);
		},
	});
	const autoLockNote = launch.autoLockNote ?? null;
	const modePick = pickedMode(launch);
	const mode = currentMode(state, launch);
	const modeLabel = modePick === undefined ? (state.mode?.label ?? "Manual") : modeTriggerLabel(modePick);
	const modelText = launchOptions.model === undefined ? state.model : modelLabel(launchOptions.model);
	// Upstream's environment baseline; locally the settings.json model is what a pick overrides.
	const settingsModel = modelMenuValue(state.settingsModelId) ?? state.settingsModelId;
	const overridden =
		launchOptions.model !== undefined &&
		(modelMenuValue(launchOptions.model) ?? launchOptions.model) !== settingsModel;
	const clearModel = () =>
	{
		const {model: _cleared, ...rest} = launchOptions;
		onLaunchOptionsChange(rest);
	};
	const modelMenu = (
		/* Upstream's one model + effort picker; ⇧⌘E opens it on its Effort submenu in a chin, plain on the bar */
		<ModelMenu
			open={openMenu === "model" || openMenu === "effort"}
			onOpenChange={(open) =>
			{
				onOpenMenuChange(open ? "model" : null);
			}}
			surface={surface}
			effortOpen={openMenu === "effort" && surface === "chin"}
			current={currentModel}
			currentLabel={modelText}
			currentEffort={currentEffort}
			onSelect={selectModel}
			catalog={catalog}
			restrictionFor={restrictionFor}
			defaultModel={defaultModel}
			settingsOverride={
				overridden
					?
						{
							label: modelLabel(settingsModel),
							onUse: clearModel,
						}
					: null
			}
			onSelectEffort={selectEffort}
			effortOptions={effortOptionsFor(currentModel)}
			ultracode={ultracode}
			onUltracodeChange={selectUltracode}
			fastMode={fastMode}
			fastModeBlocked={fastModeBlocked}
			onFastModeChange={selectFastMode}
			flyout={launch.modelFlyout ?? null}
		/>
	);
	const modeMenu = (
		<ModeMenu
			{...menuProps("mode")}
			surface={surface}
			current={mode ?? "default"}
			currentLabel={modeLabel}
			bypassPermissionsAllowed={launch.bypassPermissionsAllowed}
			badges={launch.modeBadges}
			autoLockNote={autoLockNote}
			bypassUnavailable={launch.bypassUnavailable}
			workspace={launch.permissionWorkspace}
			onSelect={(permissionMode) =>
			{
				applyMode(launch, permissionMode);
			}}
			finalFocus={launch.composerRef}
		/>
	);
	const tuckedModeMenu = <div className={TUCKED_MODE_CLASS}>{modeMenu}</div>;
	const chip = modeChip(
		{
			mode,
			bypassPermissionsAllowed: launch.bypassPermissionsAllowed,
			// A held mode's chip is only the name, as before the badge settings load.
			badges: modePick === undefined && state.mode?.held === true ? undefined : launch.modeBadges,
			autoLockNote,
		},
	);
	const chipShown = chip !== null;
	const modeChipElement = chipShown && (
		<ComposerModeChip
			chip={chip}
			onRest={(restingMode) =>
			{
				// The X goes with its chip, so focus moves first; a consent dialog then hands it back here.
				launch.composerRef.current?.focus();
				guard(restingMode, (asked) =>
				{
					applyMode(launch, restingMode);
					if (!asked) announce(`Permission mode: ${MODE_LABELS[restingMode]}`, "code-permission-mode");
				});
			}}
		/>
	);
	const ring = <UsageRing usage={state.usage} context={usageContext} ref={ringRef} />;
	return (
		<>
			{surface === "chin" ? (
				<ComposerChinFrame
					leading={<span aria-hidden="true" className={CHIN_LEADING_SPACER_CLASS} />}
					trailing={
						<div className={CHIN_PICKERS_CLASS}>
							{/* The same boxes with and without a chip, so the model menu keeps its state. */}
							<div className={chipShown ? CHIN_CHIP_PAIR_CLASS : "contents"}>
								<div className={chipShown ? CHIN_CHIP_PAIR_MODEL_CLASS : "contents"}>{modelMenu}</div>
								<div className="contents">{modeChipElement}</div>
							</div>
							{/* The tucked trigger lies over the ring, so its end-aligned menu ends with the row. */}
							<div className={USAGE_RING_WRAPPER_CLASS}>
								{tuckedModeMenu}
								{ring}
							</div>
							{/* Upstream's session chin announces the fast state at rest on every model. */}
							<span data-fast-mode-status="" role="status" aria-live="polite" className="sr-only">
								{fastMode ? "Fast mode on" : "Fast mode off"}
							</span>
						</div>
					}
				>
					{rowFacts}
					{/* Upstream's marker after the facts, which their narrow-row rules read. */}
					{rowFacts !== undefined && chipShown && <span hidden data-mode-chip="" />}
				</ComposerChinFrame>
			) : (
				/* The new-session bar's pickers group; it has no live region. */
				<div ref={pickersRef} className={ENVIRONMENT_PICKERS_CLASS}>
					<div data-testid="environment-bar-model" className="flex items-center gap-1 empty:hidden">
						<div className={ENVIRONMENT_SLOT_CLASS}>{modelMenu}</div>
						{/* Upstream's second model-group slot, empty here. */}
						<div className="flex empty:hidden" />
					</div>
					{/* Always mounted: the coach mark anchors to it and the icon-only collapse watches it. */}
					<div
						ref={attachChipSlot}
						data-testid="environment-bar-mode-chip"
						className={chipShown ? ENVIRONMENT_CHIP_CLASS : "contents"}
					>
						{modeChipElement}
					</div>
					<div data-testid="environment-bar-mode" className={`${ENVIRONMENT_SLOT_CLASS} shrink-0`}>
						{tuckedModeMenu}
					</div>
					<div className={ENVIRONMENT_SLOT_CLASS}>
						<span className={USAGE_RING_WRAPPER_CLASS}>{ring}</span>
					</div>
				</div>
			)}
			{/* Downloaded only once a Manual pick makes the mark eligible; it unmounts when the pick moves on. */}
			{surface === "bar" && tryAutoCoachEligible(modePick, launch.tryAutoCoach) && (
				<Suspense fallback={null}>
					<LazyTryAutoCoachMark eligible anchor={chipSlot} />
				</Suspense>
			)}
			{gate}
			<ConfirmDialog
				open={effortConfirm.open}
				onOpenChange={(open) =>
				{
					setEffortConfirm((prev) => (
					{
						...prev,
						open,
					}));
				}}
				title="Change effort?"
				body={`This session is cached with effort set to ${effortText(currentEffort)}. Changing it to ${effortText(effortConfirm.effort)} means Claude re-reads the whole session on your next message, which uses more of your limit.`}
				confirmLabel="Change effort"
				onConfirm={() =>
				{
					onLaunchOptionsChange(
						{
							...launchOptions,
							effort: effortConfirm.effort,
						},
					);
				}}
			/>
		</>
	);
});
