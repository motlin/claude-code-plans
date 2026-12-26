import
{
	navMemberKey,
	navMemberLabel,
	navRowLabel,
	type SettingsNavMember,
	type SettingsNavMemberKey,
	SETTINGS_NAV_ROWS,
	settingsNavGroups,
} from "./settings-nav";
import type {SettingsTab} from "./settings-hash";
import {SETTINGS_INDEX, SETTINGS_SECTION_KEYWORDS, type SettingsIndexEntry} from "./settings-search";

/** One ⌘K command that opens a Settings section (upstream `Ss()` action, group "settings"). */
export interface SettingsPaletteCommand
{
	key: SettingsNavMemberKey;
	member: SettingsNavMember;
	description: string;
	/** Upstream's `descriptionMuted`: secondary text drawn after the description. */
	descriptionMuted?: string;
	searchHints: readonly string[];
	icon: "settings" | "usage" | "plugins";
}

/** Upstream's unified Plugins command, which replaced the per-member Connectors/Skills/Plugins commands. */
const PLUGINS_COMMAND: SettingsPaletteCommand =
{
	key: "customize-plugins",
	member:
	{
		kind: "customize",
		section: "plugins",
	},
	description: "Plugins",
	descriptionMuted: "Connectors, skills, hooks and extensions",
	searchHints: ["Skills", "Customize", "Connectors", "integrations", "connections", "mcp", "extensions", "hooks"],
	icon: "plugins",
};

/** Upstream's `X/yufV` "Settings → {section}", or `XE3qsI` "Settings → {group} → {section}" for a named group. */
export function settingsCommandDescription(section: string, group?: string): string
{
	return group === undefined ? `Settings → ${section}` : `Settings → ${group} → ${section}`;
}

/**
 * Every Settings tab member as a palette command in nav order, then the one Plugins command for the Customize
 * members. A renamed single-member row (Appearance, Code) is described by its row name and also found by its old
 * label. Local nav groups are unnamed, so descriptions are two-part.
 */
export function settingsPaletteCommands(): SettingsPaletteCommand[]
{
	const sections = settingsNavGroups().flatMap(({rows}) =>
		rows.flatMap((row) =>
			row.members.flatMap((member): SettingsPaletteCommand[] =>
			{
				if (member.kind !== "settings") return [];
				const label = navMemberLabel(member);
				const renamed = row.members.length === 1 ? navRowLabel(row) : label;
				const aliases = renamed === label ? [] : [renamed, label];
				const key = navMemberKey(member);
				return [
					{
						key,
						member,
						description: settingsCommandDescription(renamed),
						searchHints: [
							...new Set(["settings", ...(SETTINGS_SECTION_KEYWORDS[member.tab] ?? []), ...aliases]),
						],
						icon: key === "usage" ? "usage" : "settings",
					},
				];
			}),
		),
	);
	return [...sections, PLUGINS_COMMAND];
}

/**
 * Upstream's per-setting palette rows, gated by GrowthBook `cmdk_composer_main` (`bs()` in c2771e1f6). It was
 * off for the live account on 2026-11-06; locally it ships on (upstream-sync M6, 11-04 Q2 answer c).
 */
const SETTING_ROW_COMMANDS_ENABLED: boolean = true;

/** One ⌘K command that opens Settings at a single row (upstream `js()` part `A`, listed only for a typed query). */
export interface SettingRowPaletteCommand
{
	key: `setting:${SettingsTab}:${string}`;
	tab: SettingsTab;
	rowSlug: string;
	description: string;
	/** The description of the section command the row is filed under. */
	secondaryText: string;
	/** The row's search phrases. Upstream's palette matches only alternate labels, which local rows don't have. */
	searchHints: readonly string[];
}

/**
 * Every settings row as a palette command, in index order. A row titled like a section, by its new or old name,
 * is dropped so it never doubles that section's command. Empty when `SETTING_ROW_COMMANDS_ENABLED` is off.
 */
export function settingRowPaletteCommands(
	index: readonly SettingsIndexEntry[] = SETTINGS_INDEX,
): SettingRowPaletteCommand[]
{
	if (!SETTING_ROW_COMMANDS_ENABLED) return [];
	const sectionDescriptions = new Map(settingsPaletteCommands().map((command) => [command.key, command.description]));
	const sectionLabels = new Set(
		SETTINGS_NAV_ROWS.flatMap((row) => [navRowLabel(row), ...row.members.map(navMemberLabel)]).map((label) =>
			label.toLowerCase(),
		),
	);
	return index
		.filter(({title}) => !sectionLabels.has(title.toLowerCase()))
		.map(({tab, rowSlug, title, searchPhrases = []}) =>
		{
			const secondaryText = sectionDescriptions.get(tab);
			if (secondaryText === undefined) throw new Error(`No settings palette command for ${tab}`);
			return {
				key: `setting:${tab}:${rowSlug}`,
				tab,
				rowSlug,
				description: title,
				secondaryText,
				searchHints: searchPhrases,
			};
		});
}
