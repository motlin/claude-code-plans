import {Link} from "@tanstack/react-router";
import {useQuery} from "@tanstack/react-query";
import
{
	type KeyboardEvent,
	lazy,
	type ReactElement,
	type ReactNode,
	Suspense,
	useEffect,
	useRef,
	useState,
} from "react";
import {ArrowDown, ArrowUp, Monitor, Moon, Plus, Sun, Trash2} from "lucide-react";
import
{
	DEFAULTS,
	matchedVerbosityPreset,
	useSettings,
	type Motion,
	type NotificationSound,
	type Settings,
} from "../settings-context";
import
{
	INTERFACE_FONT_FAMILIES,
	type InterfaceFont,
	InterfaceFontSchema,
	type ResponseFont,
	ResponseFontSchema,
	type TranscriptTextSize,
} from "../../lib/appearance";
import {useFizzyLake} from "../../lib/fizzy-lake";
import type {CapabilityId} from "../../lib/capabilities";
import
{
	CODE_FONT_SIZES,
	CodeThemeDarkSchema,
	CodeThemeLightSchema,
	DEFAULT_CODE_FONT_SIZE,
	isCodeFontSize,
	type CodeThemeDark,
	type CodeThemeLight,
} from "../../lib/code-themes";
import
{
	codeThemeDarkLabels,
	codeThemeLightLabels,
	interfaceFontLabels,
	responseFontLabels,
	terminalAppearanceLabels,
	terminalHostSettingLabels,
	transcriptModeLabels,
} from "../../lib/schema-choices";
import {TerminalHostSettingSchema} from "../../lib/terminal-host-setting";
import {TerminalAppearanceSchema} from "../../lib/terminal-appearance";
import {TRANSCRIPT_MODES} from "../../lib/transcript-mode";
import type {TranscriptWidth} from "../../lib/transcript-width";
import {useDefaultTranscriptView} from "../../hooks/use-session-transcript-mode";
import
{
	NOTIFICATIONS_BLOCKED_COPY,
	NOTIFICATIONS_UNAVAILABLE_COPY,
	type NotificationPermissionState,
	useNotificationPermission,
} from "../../hooks/use-notification-permission";
import {useTheme} from "../theme-context";
import {ExternalTextLink} from "../external-text-link";
import {HookSetup} from "../hook-setup";
import {SegmentedControl} from "./segmented-control";
import {SettingRowChrome} from "./setting-row-chrome";
import
{
	hasRowChrome,
	optionDefaultLabel,
	ROW_CHROME_GATE,
	type SettingRowChromeProps,
} from "./setting-row-chrome-logic";
import {SETTINGS_MERGE_GROUP_CLASS, SettingsRow, SettingsSection} from "./settings-row";
import {Switch} from "./switch";
import {useClaudeCodeSetting} from "./use-claude-code-setting";
import {DisabledReason} from "../ui/disabled-reason";
import type {ClaudeCodeSettingKey, ClaudeCodeSettingsState} from "../../lib/claude-code-settings-schema";
import {ThemedCombobox} from "./themed-combobox";
import {outputStylesQueryOptions} from "../../lib/api/output-styles";
import {DEFAULT_OUTPUT_STYLE, outputStyleOptions} from "../../lib/output-style-options";
import {TextInput} from "../ui/text-input";
import {applicationSettingsQueryOptions, useSaveApplicationSettings} from "../../lib/api/application-settings";
import {autoArchiveQueryOptions, useSaveAutoArchiveDays} from "../../lib/api/auto-archive";
import {autoArchiveDayOptions} from "../../lib/auto-archive-options";

/**
 * The Settings dialog's tab panels, built from the sections the old full-page
 * /settings route rendered. Each tab composes the sections that belong to it.
 */

type BooleanSettingKey = {
	[K in keyof Settings]: Settings[K] extends boolean ? K : never;
}[keyof Settings];
type NumberSettingKey = {
	[K in keyof Settings]: Settings[K] extends number ? K : never;
}[keyof Settings];
type StringSettingKey = {
	[K in keyof Settings]: Settings[K] extends string ? K : never;
}[keyof Settings];

function toSlug(label: string): string
{
	return label
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
}

interface ToggleRowProps
{
	label: string;
	description: string;
	settingKey: BooleanSettingKey;
}

function ToggleRow({label, description, settingKey}: ToggleRowProps)
{
	const {settings, setSetting} = useSettings();
	const checked = settings[settingKey];

	return (
		<SettingsRow slug={toSlug(label)} title={label} description={description}>
			<Switch
				checked={checked}
				onCheckedChange={(next) =>
				{
					setSetting(settingKey, next);
				}}
			/>
		</SettingsRow>
	);
}

function CapabilityToggleRow({
	capabilityId,
	label,
	description,
}: {
	capabilityId: CapabilityId;
	label: string;
	description: string;
})
{
	const {settings, setSetting} = useSettings();
	const checked = settings.capabilities[capabilityId].enabled;

	return (
		<SettingsRow slug={toSlug(label)} title={label} description={description}>
			<Switch
				checked={checked}
				onCheckedChange={(enabled) =>
				{
					setSetting(
						"capabilities",
						{
							...settings.capabilities,
							[capabilityId]:
							{
								...settings.capabilities[capabilityId],
								enabled,
							},
						},
					);
				}}
			/>
		</SettingsRow>
	);
}

const REVIEW_MODE_OPTIONS = [
	{
		value: "offer",
		label: "Offer",
	},
	{
		value: "auto",
		label: "Auto",
	},
] as const;

function WorkingCopyReviewModeRow()
{
	const {settings, setSetting} = useSettings();
	const mode = settings.capabilities.workingCopyReview.config.offerMode;

	return (
		<SettingsRow
			slug="review-behavior"
			title="Review behavior"
			description="Offer a review or start one automatically"
		>
			<SegmentedControl
				value={mode}
				options={REVIEW_MODE_OPTIONS}
				onValueChange={(offerMode) =>
				{
					setSetting(
						"capabilities",
						{
							...settings.capabilities,
							workingCopyReview:
							{
								...settings.capabilities.workingCopyReview,
								config:
								{
									offerMode,
								},
							},
						},
					);
				}}
			/>
		</SettingsRow>
	);
}

interface NotificationRowProps
{
	slug: string;
	title: string;
	description: string;
	settingKey: "notifyCompletions" | "notifyPermissionRequests";
	notificationPermission: NotificationPermissionState;
	footnote?: ReactNode;
}

function NotificationRow({
	slug,
	title,
	description,
	settingKey,
	notificationPermission: {supported, permission, requestPermission},
	footnote,
}: NotificationRowProps)
{
	const {settings, setSetting} = useSettings();
	const granted = supported && permission === "granted";
	const blocked = supported && permission === "denied";

	const handleToggle = async (next: boolean) =>
	{
		if (!supported) return;
		if (next && (await requestPermission()) !== "granted") return;
		setSetting(settingKey, next);
	};

	return (
		<SettingsRow slug={slug} title={title} description={description} footnote={footnote}>
			<Switch
				checked={granted && settings[settingKey]}
				disabled={!supported || blocked}
				onCheckedChange={(next) => void handleToggle(next)}
			/>
		</SettingsRow>
	);
}

function NotificationsSection()
{
	const notificationPermission = useNotificationPermission();
	const {supported, permission} = notificationPermission;

	return (
		<SettingsSection title="Notifications">
			<NotificationRow
				slug="response-completions"
				title="Response completions"
				description="Get notified when Claude has finished a response. Useful for long-running tasks."
				settingKey="notifyCompletions"
				notificationPermission={notificationPermission}
				footnote={
					supported ? (
						permission === "denied" ? (
							<div className="text-body text-amber-600">{NOTIFICATIONS_BLOCKED_COPY}</div>
						) : null
					) : (
						<div className="text-body text-amber-600">{NOTIFICATIONS_UNAVAILABLE_COPY}</div>
					)
				}
			/>
			<NotificationRow
				slug="code-permission-requests"
				title="Code permission requests"
				description="Get a desktop notification when Claude needs your approval to run a command in a Code session."
				settingKey="notifyPermissionRequests"
				notificationPermission={notificationPermission}
			/>
			<NotificationSoundRow />
		</SettingsSection>
	);
}

/** Upstream's desktop Notification sound select; here it sets the browser notification's `silent`. */
function NotificationSoundRow()
{
	const {settings, setSetting} = useSettings();

	return (
		<SettingsRow
			slug="notification-sound"
			title="Notification sound"
			description="Plays when a notification appears."
		>
			<div className="w-[160px]">
				<ThemedCombobox
					aria-label="Notification sound"
					value={settings.notificationSound}
					options={NOTIFICATION_SOUND_OPTIONS}
					onValueChange={(next) =>
					{
						setSetting("notificationSound", next);
					}}
					className="w-full"
				/>
			</div>
		</SettingsRow>
	);
}

const NOTIFICATION_SOUND_OPTIONS: Array<
{
	value: NotificationSound;
	label: string;
}> = [
	{
		value: "system",
		label: "System sound",
	},
	{
		value: "none",
		label: "None",
	},
];

interface SelectRowProps
{
	label: string;
	description: string;
	settingKey: StringSettingKey;
	options: Array<
	{
		value: Settings[StringSettingKey];
		label: string;
	}>;
}

function SelectRow({label, description, settingKey, options}: SelectRowProps)
{
	const {settings, setSetting} = useSettings();

	return (
		<SettingsRow slug={toSlug(label)} title={label} description={description}>
			<ThemedCombobox
				aria-label={label}
				value={settings[settingKey]}
				options={options}
				onValueChange={(next) =>
				{
					setSetting(settingKey, next);
				}}
			/>
		</SettingsRow>
	);
}

interface NumberRowProps
{
	label: string;
	description: string;
	settingKey: NumberSettingKey;
	min?: number;
	max?: number;
}

function NumberRow({label, description, settingKey, min, max}: NumberRowProps)
{
	const {settings, setSetting} = useSettings();
	const current = settings[settingKey];

	return (
		<SettingsRow slug={toSlug(label)} title={label} description={description}>
			<input
				type="number"
				aria-label={label}
				value={current}
				min={min}
				max={max}
				onChange={(e) =>
				{
					const parsed = Number(e.target.value);
					if (Number.isFinite(parsed))
					{
						setSetting(settingKey, parsed);
					}
				}}
				className="h-8 w-24 rounded-r6 border border-border bg-[var(--settings-field-bg)] px-3 text-body text-primary outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus"
			/>
		</SettingsRow>
	);
}

const TRANSCRIPT_VIEW_OPTIONS = TRANSCRIPT_MODES.map((value) => (
{
	value,
	label: transcriptModeLabels[value],
}));

const INTERFACE_FONT_OPTIONS = InterfaceFontSchema.options.map((value) => (
{
	value,
	label: interfaceFontLabels[value],
}));

const TRANSCRIPT_TEXT_SIZE_OPTIONS: Array<
{
	value: TranscriptTextSize;
	label: string;
}> = [
	{
		value: "sm",
		label: "Small",
	},
	{
		value: "md",
		label: "Medium",
	},
	{
		value: "lg",
		label: "Large",
	},
];

const TRANSCRIPT_WIDTH_OPTIONS: Array<
{
	value: TranscriptWidth;
	label: string;
}> = [
	{
		value: "narrow",
		label: "Narrow",
	},
	{
		value: "medium",
		label: "Medium",
	},
	{
		value: "wide",
		label: "Wide",
	},
];

/*
 * Upstream's fizzy `type` Interface font options (c0db37792 `dn`): "Default · {font}" and then each font, every
 * label set in its own family. Upstream stores Default apart from its named font; locally Sans is the
 * default, so both write `sans` and the trigger reads "Default · Sans" for it.
 */
const INTERFACE_FONT_DEFAULT = "default";
const INTERFACE_FONT_COMBOBOX_OPTIONS: Array<
{
	value: typeof INTERFACE_FONT_DEFAULT | InterfaceFont;
	label: string;
	labelStyle:
	{
		fontFamily: string;
	};
}> = [
	{
		value: INTERFACE_FONT_DEFAULT,
		label: `Default · ${interfaceFontLabels[DEFAULTS.interfaceFont]}`,
		labelStyle:
		{
			fontFamily: INTERFACE_FONT_FAMILIES[DEFAULTS.interfaceFont],
		},
	},
	...InterfaceFontSchema.options.map((value) => (
	{
		value,
		label: interfaceFontLabels[value],
		labelStyle:
		{
			fontFamily: INTERFACE_FONT_FAMILIES[value],
		},
	})),
];

const INTERFACE_FONT_DESCRIPTION = "Font for the whole interface — menus, sidebars, and panels.";

/** General ▸ Appearance ▸ Interface font, after Theme (moved from Claude Code in upstream's 2026-11 build). */
function InterfaceFontRow()
{
	const {settings, setSetting} = useSettings();
	const typeLed = useFizzyLake("type");

	// Upstream's fizzy `type` registry hides this description (sr-only, plain text, no Font licenses link);
	// the link stays on the pre-rollout visible description. Type-led, upstream c0db37792 `ln` → `Ht` also lets
	// the control give way: `controlGivesWay` with a shrinkable ghost Combobox and its wide popup.
	return (
		<SettingsRow
			slug="interface-font"
			title="Interface font"
			{...(typeLed
				?
					{
						description: INTERFACE_FONT_DESCRIPTION,
						descriptionHidden: true,
						controlGivesWay: true,
					}
				:
					{
						description: (
							<>
								{INTERFACE_FONT_DESCRIPTION}{" "}
								<ExternalTextLink href="/third-party-notices.txt" rel="noopener">
									Font licenses
								</ExternalTextLink>
							</>
						),
					})}
		>
			{typeLed ? (
				<ThemedCombobox
					aria-label="Interface font"
					variant="ghost"
					filterable={false}
					className="min-w-0 shrink"
					popupClassName="w-max max-w-[min(32rem,calc(100vw-2rem))] min-w-56"
					value={
						settings.interfaceFont === DEFAULTS.interfaceFont
							? INTERFACE_FONT_DEFAULT
							: settings.interfaceFont
					}
					options={INTERFACE_FONT_COMBOBOX_OPTIONS}
					onValueChange={(next) =>
					{
						setSetting("interfaceFont", next === INTERFACE_FONT_DEFAULT ? DEFAULTS.interfaceFont : next);
					}}
				/>
			) : (
				<SegmentedControl
					value={settings.interfaceFont}
					options={INTERFACE_FONT_OPTIONS}
					onValueChange={(next) =>
					{
						setSetting("interfaceFont", next);
					}}
				/>
			)}
		</SettingsRow>
	);
}

/** Each Response font's face: Sans follows the Interface font, Serif is the local `--font-voice` stack. */
function responseFontFamily(font: ResponseFont, interfaceFont: InterfaceFont): string
{
	return font === "sans" ? INTERFACE_FONT_FAMILIES[interfaceFont] : "var(--font-voice)";
}

/*
 * General ▸ Appearance ▸ Response font (upstream c0db37792 `mn`): no description, `controlGivesWay`, and a ghost
 * Combobox (`Gt`: `className:"min-w-0 shrink"`, `popupClassName:"w-max max-w-[min(32rem,calc(100vw-2rem))]
 * min-w-56"`) whose trigger and options each read in their own face. Upstream's System/Atkinson/OpenDyslexic
 * options appear only for legacy account values, so local lists Sans and Serif. The value stays per browser.
 */
function ResponseFontRow()
{
	const {settings, setSetting} = useSettings();
	return (
		<SettingsRow slug="response-font" title="Response font" controlGivesWay>
			<ThemedCombobox
				aria-label="Response font"
				variant="ghost"
				filterable={false}
				className="min-w-0 shrink"
				popupClassName="w-max max-w-[min(32rem,calc(100vw-2rem))] min-w-56"
				triggerInOwnFace
				value={settings.responseFont}
				options={ResponseFontSchema.options.map((value) => (
				{
					value,
					label: responseFontLabels[value],
					labelStyle:
					{
						fontFamily: responseFontFamily(value, settings.interfaceFont),
					},
				}))}
				onValueChange={(next) =>
				{
					setSetting("responseFont", next);
				}}
			/>
		</SettingsRow>
	);
}

/** Upstream's row chrome, or undefined when there's nothing to show, so `labelAdornment` leaves the title bare. */
function rowChrome(props: SettingRowChromeProps): ReactElement | undefined
{
	return ROW_CHROME_GATE && hasRowChrome(props) ? <SettingRowChrome {...props} /> : undefined;
}

function AppearanceSection()
{
	const [defaultView, setDefaultView] = useDefaultTranscriptView();

	return (
		<SettingsSection title="Appearance">
			<SettingsRow
				slug="default-transcript-view"
				title="Default transcript view"
				description="How much detail new sessions show."
				labelAdornment={rowChrome(
					{
						modified: defaultView !== DEFAULTS.verbosity,
						managed: false,
						defaultLabel: optionDefaultLabel(TRANSCRIPT_VIEW_OPTIONS, DEFAULTS.verbosity),
						labelText: "Default transcript view",
						onReset: () =>
						{
							setDefaultView(DEFAULTS.verbosity);
						},
					},
				)}
			>
				<SegmentedControl
					value={defaultView}
					options={TRANSCRIPT_VIEW_OPTIONS}
					onValueChange={setDefaultView}
				/>
			</SettingsRow>
		</SettingsSection>
	);
}

function CustomTranscriptViewNote()
{
	const {settings} = useSettings();
	if (matchedVerbosityPreset(settings) !== null) return null;

	return (
		<p role="status" className="py-3 text-body text-[var(--settings-muted)]">
			Custom: these toggles differ from the {transcriptModeLabels[settings.verbosity]} default transcript view
			(Code ▸ Appearance).
		</p>
	);
}

const THEME_OPTIONS = [
	{
		value: "system",
		label: "System",
		icon: <Monitor aria-hidden="true" />,
	},
	{
		value: "light",
		label: "Light",
		icon: <Sun aria-hidden="true" />,
	},
	{
		value: "dark",
		label: "Dark",
		icon: <Moon aria-hidden="true" />,
	},
] as const;

const MOTION_OPTIONS: Array<
{
	value: Motion;
	label: string;
}> = [
	{
		value: "system",
		label: "System",
	},
	{
		value: "reduced",
		label: "Reduced",
	},
];

/*
 * Upstream's fizzy `type` rows (c0db37792 `on()` picks the registry rows en/tn/an over the segmented
 * $t/wt/Ct): a ghost Combobox reading the plain option label, with the description kept for screen
 * readers only. Without `type` the segmented control and visible description stay.
 */
function AppearanceChoiceRow<T extends string>({
	slug,
	title,
	description,
	typeLedDescription,
	value,
	options,
	onValueChange,
	defaultValue,
}: {
	slug: string;
	title: string;
	description: string;
	/** Upstream's registry drops some descriptions under `type` (Transcript text size has none). */
	typeLedDescription: boolean;
	value: T;
	options: Array<
	{
		value: T;
		label: string;
	}>;
	onValueChange: (next: T) => void;
	/** Draws upstream's modified dot and Reset against this default (rows bound to a default in upstream's `Z`). */
	defaultValue?: T;
})
{
	const typeLed = useFizzyLake("type");
	const labelAdornment =
		defaultValue === undefined
			? undefined
			: rowChrome(
					{
						modified: value !== defaultValue,
						managed: false,
						defaultLabel: optionDefaultLabel(options, defaultValue),
						labelText: title,
						onReset: () =>
						{
							onValueChange(defaultValue);
						},
					},
				);

	if (!typeLed)
	{
		return (
			<SettingsRow slug={slug} title={title} description={description} labelAdornment={labelAdornment}>
				<SegmentedControl value={value} options={options} onValueChange={onValueChange} />
			</SettingsRow>
		);
	}

	return (
		<SettingsRow
			slug={slug}
			title={title}
			labelAdornment={labelAdornment}
			{...(typeLedDescription
				?
					{
						description,
						descriptionHidden: true,
					}
				: {})}
		>
			<ThemedCombobox
				aria-label={title}
				variant="ghost"
				filterable={false}
				value={value}
				options={options}
				onValueChange={onValueChange}
			/>
		</SettingsRow>
	);
}

function TranscriptTextSizeRow()
{
	const {settings, setSetting} = useSettings();

	return (
		<AppearanceChoiceRow
			slug="transcript-text-size"
			title="Transcript text size"
			description="Size of the conversation transcript text."
			typeLedDescription={false}
			value={settings.transcriptTextSize}
			options={TRANSCRIPT_TEXT_SIZE_OPTIONS}
			defaultValue={DEFAULTS.transcriptTextSize}
			onValueChange={(next) =>
			{
				setSetting("transcriptTextSize", next);
			}}
		/>
	);
}

function TranscriptWidthRow()
{
	const {settings, setSetting} = useSettings();

	return (
		<AppearanceChoiceRow
			slug="transcript-width"
			title="Transcript width"
			description="How wide the conversation and message box can get."
			typeLedDescription
			value={settings.transcriptWidth}
			options={TRANSCRIPT_WIDTH_OPTIONS}
			defaultValue={DEFAULTS.transcriptWidth}
			onValueChange={(next) =>
			{
				setSetting("transcriptWidth", next);
			}}
		/>
	);
}

function MotionRow()
{
	const {settings, setSetting} = useSettings();

	return (
		<AppearanceChoiceRow
			slug="motion"
			title="Motion"
			description="Reduce animation in streaming responses and other interface elements."
			typeLedDescription
			value={settings.motion}
			options={MOTION_OPTIONS}
			onValueChange={(next) =>
			{
				setSetting("motion", next);
			}}
		/>
	);
}

function ThemeRow()
{
	const {theme, setTheme} = useTheme();

	return (
		<SettingsRow slug="theme" title="Theme" className="[&_[role=radio]_svg]:size-5">
			<SegmentedControl iconOnly value={theme} options={THEME_OPTIONS} onValueChange={setTheme} />
		</SettingsRow>
	);
}

export function LinkCategoryRulesSection()
{
	const {settings, setSetting} = useSettings();
	const rules = settings.linkCategoryRules;

	function replaceRule(index: number, nextRule: Settings["linkCategoryRules"][number]): void
	{
		setSetting(
			"linkCategoryRules",
			rules.map((rule, ruleIndex) => (ruleIndex === index ? nextRule : rule)),
		);
	}

	function moveRule(index: number, destinationIndex: number): void
	{
		if (destinationIndex < 0 || destinationIndex >= rules.length) return;

		const reordered = [...rules];
		const selected = reordered[index];
		const destination = reordered[destinationIndex];
		if (selected === undefined || destination === undefined) return;
		reordered[index] = destination;
		reordered[destinationIndex] = selected;
		setSetting("linkCategoryRules", reordered);
	}

	return (
		<SettingsSection title="Link categories">
			<div className="py-3">
				<p className="text-body text-[var(--settings-muted)]">
					Match hostnames to custom categories in the order shown. Patterns can include globs such as
					<code className="mx-1 rounded bg-surface-0 px-1 py-0.5">*.example.com</code>
					or exact hosts such as
					<code className="ml-1 rounded bg-surface-0 px-1 py-0.5">internal-wiki</code>.
				</p>

				<div className="mt-3 space-y-2">
					{rules.map((rule, index) => (
						<div
							key={index}
							role="group"
							aria-label={`Link category rule ${index + 1}`}
							className="grid grid-cols-1 gap-2 rounded-md border border-border bg-surface-1 p-2 sm:grid-cols-[1fr_1fr_auto]"
						>
							<label className="text-xs text-t6">
								Label for rule {index + 1}
								<input
									type="text"
									value={rule.label}
									onChange={(event) =>
									{
										replaceRule(
											index,
											{
												...rule,
												label: event.target.value,
											},
										);
									}}
									className="mt-1 block w-full rounded-md border border-border bg-surface-1 px-2 py-1.5 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
								/>
							</label>
							<label className="text-xs text-t6">
								Host pattern for rule {index + 1}
								<input
									type="text"
									value={rule.hostPattern}
									placeholder="*.example.com"
									onChange={(event) =>
									{
										replaceRule(
											index,
											{
												...rule,
												hostPattern: event.target.value,
											},
										);
									}}
									className="mt-1 block w-full rounded-md border border-border bg-surface-1 px-2 py-1.5 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
								/>
							</label>
							<div className="flex items-end gap-1">
								<button
									type="button"
									aria-label={`Move rule ${index + 1} up`}
									title="Move up"
									disabled={index === 0}
									onClick={() =>
									{
										moveRule(index, index - 1);
									}}
									className="rounded-md border border-border p-1.5 text-secondary transition-colors hover:bg-fill-ghost-hover disabled:cursor-not-allowed disabled:opacity-40"
								>
									<ArrowUp className="h-4 w-4" />
								</button>
								<button
									type="button"
									aria-label={`Move rule ${index + 1} down`}
									title="Move down"
									disabled={index === rules.length - 1}
									onClick={() =>
									{
										moveRule(index, index + 1);
									}}
									className="rounded-md border border-border p-1.5 text-secondary transition-colors hover:bg-fill-ghost-hover disabled:cursor-not-allowed disabled:opacity-40"
								>
									<ArrowDown className="h-4 w-4" />
								</button>
								<button
									type="button"
									aria-label={`Delete rule ${index + 1}`}
									title="Delete rule"
									onClick={() =>
									{
										setSetting(
											"linkCategoryRules",
											rules.filter((_, ruleIndex) => ruleIndex !== index),
										);
									}}
									className="rounded-md border border-border p-1.5 text-red-600 transition-colors hover:bg-red-600/10"
								>
									<Trash2 className="h-4 w-4" />
								</button>
							</div>
						</div>
					))}
				</div>

				<button
					type="button"
					onClick={() =>
					{
						setSetting("linkCategoryRules", [
							...rules,
							{
								label: "",
								hostPattern: "",
							},
						]);
					}}
					className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-secondary transition-colors hover:bg-fill-ghost-hover"
				>
					<Plus className="h-4 w-4" />
					Add rule
				</button>
			</div>
		</SettingsSection>
	);
}

export function ApplicationConfigurationSection()
{
	const applicationSettings = useQuery(applicationSettingsQueryOptions);
	const saveSettings = useSaveApplicationSettings();

	if (applicationSettings.isPending)
	{
		return (
			<SettingsSection title="Application">
				<p className="py-2 text-sm text-t6">Loading server settings…</p>
			</SettingsSection>
		);
	}

	if (applicationSettings.isError)
	{
		return (
			<SettingsSection title="Application">
				<p className="py-2 text-sm text-red-600">Could not load server settings.</p>
			</SettingsSection>
		);
	}

	const settings = applicationSettings.data;
	const save = (next: typeof settings) =>
	{
		saveSettings.mutate(
			{
				...next,
				ignoredDirs: next.ignoredDirs.toSorted(),
			},
		);
	};
	const savedIgnoredDirectories = settings.ignoredDirs.toSorted().join("\n");

	return (
		<SettingsSection title="Application">
			<SettingsRow
				slug="terminal-host"
				title="Terminal host"
				description="Which terminal multiplexer runs live sessions. Auto uses herdr when it answers, else tmux."
			>
				<ThemedCombobox
					aria-label="Terminal host"
					value={settings.terminalHost}
					options={TerminalHostSettingSchema.options.map((value) => (
					{
						value,
						label: terminalHostSettingLabels[value],
					}))}
					onValueChange={(terminalHost) =>
					{
						save(
							{
								...settings,
								terminalHost,
							},
						);
					}}
				/>
			</SettingsRow>

			<ApplicationToggleRow
				label="Live terminal input"
				description="Allow prompts, interrupts, and state reports for live terminal panes. Applies immediately without a server restart."
				checked={settings.terminalWritesEnabled}
				disabled={saveSettings.isPending}
				onToggle={() =>
				{
					save(
						{
							...settings,
							terminalWritesEnabled: !settings.terminalWritesEnabled,
						},
					);
				}}
			/>

			<ApplicationToggleRow
				label="Shell tabs"
				description="Open login shells in the session folder from the Terminal pane. Only served to this computer."
				checked={settings.shellPaneEnabled}
				disabled={saveSettings.isPending}
				onToggle={() =>
				{
					save(
						{
							...settings,
							shellPaneEnabled: !settings.shellPaneEnabled,
						},
					);
				}}
			/>

			<IgnoredDirectoriesField
				savedIgnoredDirectories={savedIgnoredDirectories}
				disabled={saveSettings.isPending}
				onSave={(ignoredDirs) =>
				{
					save(
						{
							...settings,
							ignoredDirs,
						},
					);
				}}
			/>

			{saveSettings.isError ? (
				<p className="py-2 text-xs text-red-600">Could not save application settings.</p>
			) : null}
		</SettingsSection>
	);
}

function IgnoredDirectoriesField({
	savedIgnoredDirectories,
	disabled,
	onSave,
}: {
	savedIgnoredDirectories: string;
	disabled: boolean;
	onSave: (ignoredDirs: string[]) => void;
})
{
	const [ignoredDirectories, setIgnoredDirectories] = useState(savedIgnoredDirectories);
	const [renderedSavedIgnoredDirectories, setRenderedSavedIgnoredDirectories] = useState(savedIgnoredDirectories);
	if (renderedSavedIgnoredDirectories !== savedIgnoredDirectories)
	{
		setRenderedSavedIgnoredDirectories(savedIgnoredDirectories);
		setIgnoredDirectories(savedIgnoredDirectories);
	}

	return (
		<div className="py-2">
			<label htmlFor="application-ignored-directories" className="text-body text-primary">
				Ignored watcher directories
			</label>
			<p className="mt-1 text-body text-[var(--settings-muted)]">
				One directory basename per line. Restart the server after saving changes.
			</p>
			<textarea
				id="application-ignored-directories"
				aria-label="Ignored watcher directories"
				value={ignoredDirectories}
				onChange={(event) =>
				{
					setIgnoredDirectories(event.target.value);
				}}
				rows={6}
				className="mt-2 w-full rounded-md border border-border bg-surface-1 px-3 py-2 font-mono text-sm text-primary"
			/>
			<button
				type="button"
				disabled={disabled}
				onClick={() =>
				{
					onSave(
						ignoredDirectories
							.split("\n")
							.map((directory) => directory.trim())
							.filter(Boolean),
					);
				}}
				className="mt-2 rounded-md border border-border px-3 py-1.5 text-sm text-secondary transition-colors hover:bg-fill-ghost-hover disabled:cursor-wait disabled:opacity-50"
			>
				Save ignored directories
			</button>
		</div>
	);
}

function ApplicationToggleRow({
	label,
	description,
	checked,
	disabled,
	onToggle,
}: {
	label: string;
	description: string;
	checked: boolean;
	disabled: boolean;
	onToggle: () => void;
})
{
	return (
		<SettingsRow slug={toSlug(label)} title={label} description={description}>
			<Switch checked={checked} disabled={disabled} onCheckedChange={onToggle} />
		</SettingsRow>
	);
}

const RESET_QUIET_BUTTON =
	"h-8 rounded-r6 px-3 text-body text-primary shadow-[inset_0_0_0_1px_rgb(11_11_11/0.1)] transition-colors hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-hidden dark:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1)]";
const RESET_DANGER_BUTTON =
	"h-8 rounded-r6 bg-[#d03b3b] px-3 text-body font-medium text-white transition-colors hover:bg-[#b93333] focus-visible:shadow-focus focus-visible:outline-hidden";

/** Local-only (upstream has no reset); kept in the shared row anatomy with an inline confirm in the control slot. */
function ResetAllSettings()
{
	const {resetAll} = useSettings();
	const [confirmReset, setConfirmReset] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const cancelRef = useRef<HTMLButtonElement>(null);
	const restoreFocus = useRef(false);

	useEffect(() =>
	{
		if (confirmReset) cancelRef.current?.focus();
		else if (restoreFocus.current) triggerRef.current?.focus();
		restoreFocus.current = false;
	}, [confirmReset]);

	const close = () =>
	{
		restoreFocus.current = true;
		setConfirmReset(false);
	};

	// Escape backs out of the confirm without reaching the dialog, which would close.
	const cancelOnEscape = (event: KeyboardEvent<HTMLButtonElement>) =>
	{
		if (event.key !== "Escape") return;
		event.preventDefault();
		event.stopPropagation();
		close();
	};

	return (
		<SettingsSection>
			<SettingsRow
				slug="reset-settings"
				title="Reset settings"
				description="Restore every Claude Code Browser setting to its default."
			>
				{confirmReset ? (
					<div className="flex items-center gap-2">
						<button
							ref={cancelRef}
							type="button"
							onClick={close}
							onKeyDown={cancelOnEscape}
							className={RESET_QUIET_BUTTON}
						>
							Cancel
						</button>
						<button
							type="button"
							onClick={() =>
							{
								resetAll();
								close();
							}}
							onKeyDown={cancelOnEscape}
							className={RESET_DANGER_BUTTON}
						>
							Reset
						</button>
					</div>
				) : (
					<button
						ref={triggerRef}
						type="button"
						onClick={() =>
						{
							setConfirmReset(true);
						}}
						className={RESET_QUIET_BUTTON}
					>
						Reset all{"\u2026"}
					</button>
				)}
			</SettingsRow>
		</SettingsSection>
	);
}

// Upstream also shows Tasks › Preferred browser (Cowork) and Voice; not applicable locally.
export function GeneralSettings()
{
	return (
		<>
			<SettingsSection title="General">
				<ThemeRow />
				<InterfaceFontRow />
				<ResponseFontRow />
				<TranscriptTextSizeRow />
				<TranscriptWidthRow />
				<MotionRow />
				<ToggleRow
					label="Hide chrome"
					description="Hide the sidebar and header for a focused view"
					settingKey="chromeHidden"
				/>
			</SettingsSection>
			<CodeAppearanceSection />
			<ResetAllSettings />
		</>
	);
}

/** Upstream's grouped Notifications row: its own panel, moved out of General. */
export function NotificationsSettings()
{
	return <NotificationsSection />;
}

// Lazy so the Settings dialog, which the root mounts, keeps Shiki out of the entry bundle.
const CodeThemePreview = lazy(async () =>
	import("./code-theme-preview").then((module) => (
	{
		default: module.CodeThemePreview,
	})),
);

const CODE_THEME_LIGHT_OPTIONS: Array<
{
	value: CodeThemeLight;
	label: string;
}> = CodeThemeLightSchema.options.map((value) => (
{
	value,
	label: codeThemeLightLabels[value],
}));
const CODE_THEME_DARK_OPTIONS: Array<
{
	value: CodeThemeDark;
	label: string;
}> = CodeThemeDarkSchema.options.map((value) => (
{
	value,
	label: codeThemeDarkLabels[value],
}));

/** Upstream's Code font size options: "Default · 13 px", then each size. */
const CODE_FONT_SIZE_OPTIONS: Array<
{
	value: string;
	label: string;
}> = [
	{
		value: "default",
		label: `Default · ${DEFAULT_CODE_FONT_SIZE} px`,
	},
	...CODE_FONT_SIZES.map((size) => (
	{
		value: String(size),
		label: `${size} px`,
	})),
];

function CodeFontSizeRow()
{
	const {settings, setSetting} = useSettings();

	return (
		<SettingsRow
			slug="code-font-size"
			title="Code font size"
			description="Applies to open files, diffs, code blocks, command output, and the terminal."
			labelAdornment={rowChrome(
				{
					modified: settings.codeFontSize !== DEFAULTS.codeFontSize,
					managed: false,
					// Upstream's `D`: no label when the chosen size is the default's own px value.
					defaultLabel:
						settings.codeFontSize === DEFAULT_CODE_FONT_SIZE ? undefined : `${DEFAULT_CODE_FONT_SIZE} px`,
					labelText: "Code font size",
					onReset: () =>
					{
						setSetting("codeFontSize", DEFAULTS.codeFontSize);
					},
				},
			)}
		>
			<div className="w-56">
				<ThemedCombobox
					aria-label="Code font size"
					value={settings.codeFontSize === null ? "default" : String(settings.codeFontSize)}
					options={CODE_FONT_SIZE_OPTIONS}
					filterable={false}
					onValueChange={(next) =>
					{
						const size = Number(next);
						setSetting("codeFontSize", isCodeFontSize(size) ? size : null);
					}}
					className="w-full"
				/>
			</div>
		</SettingsRow>
	);
}

/** Upstream's GeneralCodeLooks: the "Code" section (`id=code-appearance`) on Appearance, after General. */
function CodeAppearanceSection()
{
	const {settings, setSetting} = useSettings();

	return (
		<SettingsSection id="code-appearance" title="Code">
			<div data-settings-row="code-theme" className="grid grid-cols-2 gap-4 py-3">
				<div className="flex min-w-0 flex-col gap-2">
					<ThemedCombobox
						aria-label="Light code theme"
						value={settings.codeThemeLight}
						options={CODE_THEME_LIGHT_OPTIONS}
						onValueChange={(next) =>
						{
							setSetting("codeThemeLight", next);
						}}
						className="w-full"
					/>
					<Suspense>
						<CodeThemePreview
							theme={settings.codeThemeLight}
							label="Light code theme preview"
							codeFontSize={settings.codeFontSize}
						/>
					</Suspense>
				</div>
				<div className="flex min-w-0 flex-col gap-2">
					<ThemedCombobox
						aria-label="Dark code theme"
						value={settings.codeThemeDark}
						options={CODE_THEME_DARK_OPTIONS}
						onValueChange={(next) =>
						{
							setSetting("codeThemeDark", next);
						}}
						className="w-full"
					/>
					<Suspense>
						<CodeThemePreview
							theme={settings.codeThemeDark}
							label="Dark code theme preview"
							codeFontSize={settings.codeFontSize}
						/>
					</Suspense>
				</div>
			</div>
			<SelectRow
				label="Terminal colors"
				description="Follow the light and dark code theme, or use your Ghostty config."
				settingKey="terminalAppearance"
				options={TerminalAppearanceSchema.options.map((value) => (
				{
					value,
					label: terminalAppearanceLabels[value],
				}))}
			/>
			<SettingsRow
				slug="code-font"
				title="Code font"
				description="Use your own monospace font for code and the terminal."
				labelAdornment={rowChrome(
					{
						modified: settings.codeFont !== DEFAULTS.codeFont,
						managed: false,
						labelText: "Code font",
						onReset: () =>
						{
							setSetting("codeFont", DEFAULTS.codeFont);
						},
					},
				)}
			>
				<TextInput
					aria-label="Code font family"
					placeholder={
						settings.interfaceFont === "dyslexic" ? "e.g. OpenDyslexic Mono" : "e.g. JetBrains Mono"
					}
					value={settings.codeFont}
					onChange={(event) =>
					{
						setSetting("codeFont", event.target.value);
					}}
					className="w-56"
				/>
			</SettingsRow>
			<CodeFontSizeRow />
		</SettingsSection>
	);
}

const WRITE_FAILED_ALERT = (
	<p className="text-footnote text-danger">
		<span role="alert">Couldn’t save this setting.</span>
	</p>
);

/** One settings.json switch row, bound through /api/claude-code-settings. */
function ClaudeCodeSwitchRow({
	slug,
	title,
	description,
	settingKey,
	isOn,
	valueFor,
	disabledReason,
	defaultOn,
	managed,
	indent,
}: {
	slug: string;
	title: string;
	description: ReactNode;
	settingKey: ClaudeCodeSettingKey;
	isOn: (value: string | boolean | undefined) => boolean;
	/** The CLI's own default (the switch with the key absent): the row is modified when it differs. */
	defaultOn: boolean;
	/** A policy locks this setting: upstream's "Managed" badge replaces the dot and Reset. */
	managed?: (state: ClaudeCodeSettingsState) => boolean;
	/** The value to write for each position; undefined deletes the key. */
	valueFor: (on: boolean) => string | boolean | undefined;
	disabledReason?: (state: ClaudeCodeSettingsState) => string | null;
	indent?: boolean;
})
{
	const setting = useClaudeCodeSetting(settingKey);
	const reason = setting.state === undefined ? null : (disabledReason?.(setting.state) ?? null);
	const checked = isOn(setting.value);

	return (
		<SettingsRow
			slug={slug}
			title={title}
			description={setting.loading ? "Loading…" : description}
			below={setting.writeFailed ? WRITE_FAILED_ALERT : undefined}
			indent={indent === true}
			labelAdornment={rowChrome(
				{
					modified: !setting.loading && checked !== defaultOn,
					managed: setting.state !== undefined && (managed?.(setting.state) ?? false),
					defaultLabel: defaultOn ? "On" : "Off",
					labelText: title,
					onReset: () =>
					{
						setting.write(undefined);
					},
				},
			)}
		>
			<DisabledReason reason={reason}>
				<Switch
					checked={checked}
					disabled={setting.loading || setting.unavailable || reason !== null}
					onCheckedChange={(next) =>
					{
						setting.write(valueFor(next));
					}}
				/>
			</DisabledReason>
		</SettingsRow>
	);
}

/**
 * Upstream's Output style select: Default, the CLI built-ins and the installed custom styles, written
 * to settings.json `outputStyle` (Default deletes the key).
 */
function OutputStyleRow()
{
	const setting = useClaudeCodeSetting("outputStyle");
	const styles = useQuery(outputStylesQueryOptions);
	const {value, options} = outputStyleOptions(
		styles.data,
		typeof setting.value === "string" ? setting.value : DEFAULT_OUTPUT_STYLE,
	);

	return (
		<SettingsRow
			slug="output-style"
			title="Output style"
			description={setting.loading ? "Loading…" : "How Claude structures its responses in new Code sessions."}
			below={setting.writeFailed ? WRITE_FAILED_ALERT : undefined}
			labelAdornment={rowChrome(
				{
					modified: !setting.loading && value !== DEFAULT_OUTPUT_STYLE,
					managed: false,
					defaultLabel: optionDefaultLabel(options, DEFAULT_OUTPUT_STYLE),
					labelText: "Output style",
					onReset: () =>
					{
						setting.write(undefined);
					},
				},
			)}
		>
			<div className="w-[160px]">
				<ThemedCombobox
					aria-label="Output style"
					value={value}
					options={options}
					disabled={setting.loading || setting.unavailable}
					onValueChange={(next) =>
					{
						if (next === value) return;
						setting.write(next === DEFAULT_OUTPUT_STYLE ? undefined : next);
					}}
					className="w-full"
				/>
			</div>
		</SettingsRow>
	);
}

/**
 * Upstream's Archive inactive sessions select. An app setting (config.json), not settings.json:
 * the server's sweeper archives sessions with no JSONL activity for that many days, never one that
 * is running, waiting, in a live pane, pinned or open.
 */
function ArchiveInactiveSessionsRow()
{
	const setting = useQuery(autoArchiveQueryOptions);
	const save = useSaveAutoArchiveDays();
	const days = setting.data?.days ?? 0;

	return (
		<SettingsRow
			slug="archive-inactive-sessions"
			title="Archive inactive sessions"
			description={
				setting.isPending
					? "Loading…"
					: "Archive sessions after a stretch with no activity. Running sessions are never archived, and uncommitted changes stay for a while."
			}
			below={save.isError ? WRITE_FAILED_ALERT : undefined}
			labelAdornment={rowChrome(
				{
					modified: setting.data !== undefined && days !== 0,
					managed: false,
					defaultLabel: optionDefaultLabel(autoArchiveDayOptions(days), "0"),
					labelText: "Archive inactive sessions",
					onReset: () =>
					{
						save.mutate(0);
					},
				},
			)}
		>
			<div className="w-[160px]">
				<ThemedCombobox
					aria-label="Archive inactive sessions"
					value={String(days)}
					options={autoArchiveDayOptions(days)}
					disabled={setting.data === undefined}
					onValueChange={(next) =>
					{
						const nextDays = Number(next);
						if (nextDays === days) return;
						save.mutate(nextDays);
					}}
					className="w-full"
				/>
			</div>
		</SettingsRow>
	);
}

/**
 * Upstream's desktop Sessions rows (`Dr`), split by part as in its grouped Code page (`xo`): "behavior"
 * renders `#local-sessions-behavior` "Sessions" (header hidden by the merge group under Appearance), and
 * "local" renders `#local-sessions-local` "Local development". The rows write Claude Code's own
 * settings.json; local sessions are Claude Code CLIs on this computer, so they apply here too. Upstream
 * moves Switch models under its Capabilities tab only when that tab exists, which it never does locally,
 * so the row stays in the behavior part as upstream's own fallback.
 */
function LocalSessionsSection({part}: {part: "behavior" | "local"})
{
	if (part === "behavior")
	{
		return (
			<SettingsSection id="local-sessions-behavior" title="Sessions">
				<ClaudeCodeSwitchRow
					slug="dynamic-workflows"
					title="Dynamic workflows"
					description="Let Claude run several agents at once on complex tasks. Uses your limit faster."
					settingKey="enableWorkflows"
					defaultOn
					isOn={(value) => value !== false}
					valueFor={(on) => (on ? undefined : false)}
				/>
				<ClaudeCodeSwitchRow
					slug="switch-models-local"
					title="Switch models in Claude Code on this computer"
					description="When a message is flagged, switch without asking. When off, Claude asks first, or stops if it can’t ask."
					settingKey="switchModelsOnFlag"
					defaultOn
					isOn={(value) => value !== false}
					valueFor={(on) => (on ? undefined : false)}
				/>
				<OutputStyleRow />
			</SettingsSection>
		);
	}

	return (
		<SettingsSection id="local-sessions-local" title="Local development">
			<ClaudeCodeSwitchRow
				slug="allow-bypass-permissions-mode"
				title="Allow bypass permissions mode"
				description={
					<>
						Bypass all permission checks and let Claude work uninterrupted. This works well for workflows
						like fixing lint errors or generating boilerplate code. Letting Claude run arbitrary commands is
						risky and can result in data loss, system corruption, or data exfiltration (e.g., via prompt
						injection attacks).{" "}
						<ExternalTextLink href="https://code.claude.com/docs/en/security" rel="noopener">
							See best practices for safe usage
						</ExternalTextLink>
					</>
				}
				settingKey="skipDangerousModePermissionPrompt"
				isOn={(value) => value === true}
				valueFor={(on) => (on ? true : undefined)}
				disabledReason={(state) =>
					state.bypassPermissionsModeDisabled === true ? "Managed by your organization" : null
				}
				managed={(state) => state.bypassPermissionsModeDisabled === true}
				defaultOn={false}
			/>
			<ArchiveInactiveSessionsRow />
			<ClaudeCodeSwitchRow
				slug="local-sandbox"
				title="Local sandbox"
				description="Runs commands from Claude Code in an isolated sandbox. Applies to new sessions."
				settingKey="sandbox.enabled"
				defaultOn={false}
				isOn={(value) => value === true}
				valueFor={(on) => on}
			/>
			{/* Upstream's desktop row `strict-sandbox-mode` (renderer `Ne`): setStrictSandboxMode(strict) writes
			    sandbox.allowUnsandboxedCommands = !strict, explicitly true when off rather than deleting. */}
			<ClaudeCodeSwitchRow
				slug="strict-sandbox-mode"
				title="Strict sandbox mode"
				indent
				description="Blocks commands that can’t run inside the sandbox (ssh, for example) instead of running them outside it or asking you. Applies to every Claude Code session on this computer, including the terminal, unless a project’s own settings override it."
				settingKey="sandbox.allowUnsandboxedCommands"
				defaultOn={false}
				isOn={(value) => value === false}
				valueFor={(on) => !on}
				disabledReason={(state) =>
					state.values["sandbox.enabled"] === true ? null : "Available when Local sandbox is on"
				}
			/>
		</SettingsSection>
	);
}

/**
 * Upstream's desktop Remote Control section (`#remote-control`) when Remote Control isn't set up: only
 * the default switch. Locally it writes settings.json `remoteControlAtStartup`; off writes `false`
 * rather than deleting, because the CLI's own default is off.
 */
function RemoteControlSection()
{
	return (
		<SettingsSection id="remote-control" title="Remote Control">
			<ClaudeCodeSwitchRow
				slug="connect-new-sessions-to-remote-control"
				title="Connect new sessions to Remote Control"
				description="Pick up new sessions from other devices."
				settingKey="remoteControlAtStartup"
				defaultOn={false}
				isOn={(value) => value === true}
				valueFor={(on) => on}
			/>
		</SettingsSection>
	);
}

/** Upstream's grouped Code page (`xo`): the settle-code-sections slot, then the -rest slot with Remote Control last. */
export function ClaudeCodeSettings()
{
	return (
		<>
			<div data-testid="settle-code-sections" className="flow-root">
				<div className={SETTINGS_MERGE_GROUP_CLASS}>
					<AppearanceSection />
					<LocalSessionsSection part="behavior" />
				</div>
			</div>
			<div data-testid="settle-code-sections-rest" className="flow-root mt-10 empty:hidden">
				<div className={SETTINGS_MERGE_GROUP_CLASS}>
					<LocalSessionsSection part="local" />
				</div>
				<RemoteControlSection />
			</div>
		</>
	);
}

export function TranscriptSettings()
{
	return (
		<>
			<SettingsSection title="Session Display">
				<CustomTranscriptViewNote />
				<ToggleRow
					label="Thinking"
					description="Show Claude's extended thinking blocks"
					settingKey="showThinking"
				/>
				<ToggleRow label="Tools" description="Show tool calls and results" settingKey="showTools" />
				<ToggleRow
					label="Tool duration"
					description="Show execution time for tool calls"
					settingKey="showToolDuration"
				/>
				<ToggleRow
					label="Debug"
					description="Show debug information and raw JSONL data"
					settingKey="showDebug"
				/>
			</SettingsSection>

			<SettingsSection title="Hooks">
				<ToggleRow
					label="Passed hooks"
					description="Show hooks that passed without issues"
					settingKey="showPassedHooks"
				/>
				<ToggleRow
					label="Hook warnings"
					description="Show non-blocking hook warnings and additional context"
					settingKey="showHookWarnings"
				/>
				<ToggleRow
					label="Hook errors"
					description="Show blocking hook errors and cancellations"
					settingKey="showHookErrors"
				/>
			</SettingsSection>

			<SettingsSection title="System Content">
				<ToggleRow
					label="System banners"
					description="Show system-level banner messages"
					settingKey="showSystemBanners"
				/>
				<ToggleRow
					label="Show compact summaries inline"
					description="Render full /compact recap messages instead of a collapsed stub"
					settingKey="showCompactSummaries"
				/>
				<ToggleRow
					label="Show transcript-only system records"
					description="Render synthesized records that Claude never saw as input"
					settingKey="showTranscriptOnly"
				/>
			</SettingsSection>

			<LinkCategoryRulesSection />
		</>
	);
}

export function SessionsSettings()
{
	return (
		<>
			<SettingsSection title="Active sessions">
				<SelectRow
					label="Active session order"
					description="Prioritize sessions needing attention or keep creation order stable"
					settingKey="sessionSort"
					options={[
						{
							value: "urgency",
							label: "Urgency",
						},
						{
							value: "stable",
							label: "Stable",
						},
					]}
				/>
				<SelectRow
					label="Sessions page grouping"
					description="Group the Sessions page by project or by time"
					settingKey="sessionsGrouping"
					options={[
						{
							value: "project",
							label: "Project",
						},
						{
							value: "time",
							label: "Time",
						},
					]}
				/>
				<NumberRow
					label="Active timeout (seconds)"
					description="Seconds of inactivity before a session is considered idle"
					settingKey="activeTimeoutSec"
					min={10}
					max={600}
				/>
			</SettingsSection>

			<SettingsSection title="Titles">
				<ToggleRow
					label="Show AI titles"
					description="Show the CLI's AI-generated title under a renamed session's title"
					settingKey="showAiTitles"
				/>
			</SettingsSection>

			<SettingsSection title="Composer">
				<ToggleRow
					label="Show working-copy changes strip"
					description="Show the project, branch, and +N −M line counts above the composer when there is no pull request"
					settingKey="showChangesStrip"
				/>
				<ToggleRow
					label="Offer to review uncommitted changes"
					description="Show a banner above the session offering to review the turn's uncommitted changes"
					settingKey="offerWorkingCopyReview"
				/>
			</SettingsSection>

			<SettingsSection title="Sub-agents">
				<SelectRow
					label="Default view"
					description="Initial view mode for sub-agent visualizations"
					settingKey="defaultSubagentView"
					options={[
						{
							value: "tree",
							label: "Tree",
						},
						{
							value: "gantt",
							label: "Gantt",
						},
						{
							value: "sequence",
							label: "Sequence",
						},
					]}
				/>
			</SettingsSection>
		</>
	);
}

export function AiFeaturesSettings()
{
	return (
		<SettingsSection title="AI Features">
			<ToggleRow
				label="Summary button"
				description="Show the Generate Summary button on session detail pages"
				settingKey="showSummaryButton"
			/>
			<CapabilityToggleRow
				capabilityId="workingCopyReview"
				label="Working-copy review"
				description="Offer or run a diff review after a completed turn"
			/>
			<WorkingCopyReviewModeRow />
			<CapabilityToggleRow
				capabilityId="sessionContextBrief"
				label="Session context brief"
				description="Inject indexed project context when Claude starts or resumes"
			/>
			<CapabilityToggleRow
				capabilityId="readOnlyMcpServer"
				label="Read-only MCP server"
				description="Expose the indexed session corpus to an explicitly launched MCP server"
			/>
		</SettingsSection>
	);
}

export function ClaudeConfigSettings()
{
	return (
		<SettingsSection title="Claude Config">
			<SettingsRow
				slug="claude-code-settings-files"
				title="Claude Code settings files"
				description="Edit settings.json, permissions, hooks, and environment for Claude Code"
			>
				<Link
					to="/settings/edit"
					className="inline-flex h-8 shrink-0 items-center rounded-r6 border border-border px-3 text-body text-secondary transition-colors hover:bg-fill-ghost-hover"
				>
					Open editor
				</Link>
			</SettingsRow>
		</SettingsSection>
	);
}

export function SetupSettings()
{
	return (
		<>
			<p className="text-sm text-t6">
				Configure Claude Code to send hook events to this server for live updates.
			</p>
			<HookSetup />
		</>
	);
}
