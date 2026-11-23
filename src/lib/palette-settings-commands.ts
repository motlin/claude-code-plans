import
{
	navMemberKey,
	navMemberLabel,
	navRowLabel,
	type SettingsNavMember,
	type SettingsNavMemberKey,
	settingsNavGroups,
} from "./settings-nav";
import {SETTINGS_SECTION_KEYWORDS} from "./settings-search";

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
