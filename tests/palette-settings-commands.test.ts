import {describe, expect, it} from "vite-plus/test";
import
{
	settingRowPaletteCommands,
	settingsCommandDescription,
	settingsPaletteCommands,
} from "../src/lib/palette-settings-commands";
import {SETTINGS_INDEX} from "../src/lib/settings-search";

describe("settingsPaletteCommands (upstream Ss)", () =>
{
	it("lists one Settings → section command per settings member in nav order, then one Plugins command", () =>
	{
		expect(settingsPaletteCommands().map((command) => [command.key, command.description])).toStrictEqual([
			["usage", "Settings → Usage"],
			["general", "Settings → Appearance"],
			["notifications", "Settings → Notifications"],
			["claude-code", "Settings → Code"],
			["transcript", "Settings → Transcript"],
			["sessions", "Settings → Sessions"],
			["application", "Settings → Application"],
			["ai-features", "Settings → AI features"],
			["claude-config", "Settings → Claude Config"],
			["setup", "Settings → Setup"],
			["storage", "Settings → Storage"],
			["customize-plugins", "Plugins"],
		]);
	});

	it("builds de-duplicated search hints: settings, section keywords, the row name, then the old label; Plugins has upstream's own", () =>
	{
		const byKey = Object.fromEntries(
			settingsPaletteCommands().map((command) => [
				command.key,
				{
					hints: command.searchHints,
					icon: command.icon,
					descriptionMuted: command.descriptionMuted,
				},
			]),
		);
		expect(
			{
				general: byKey["general"],
				code: byKey["claude-code"],
				plugins: byKey["customize-plugins"],
				usage: byKey["usage"],
			},
		).toStrictEqual(
			{
				general:
				{
					hints: ["settings", "Appearance", "General"],
					icon: "settings",
					descriptionMuted: undefined,
				},
				code:
				{
					hints: ["settings", "Code", "Claude Code"],
					icon: "settings",
					descriptionMuted: undefined,
				},
				plugins:
				{
					hints: [
						"Skills",
						"Customize",
						"Connectors",
						"integrations",
						"connections",
						"mcp",
						"extensions",
						"hooks",
					],
					icon: "plugins",
					descriptionMuted: "Connectors, skills, hooks and extensions",
				},
				usage:
				{
					hints: ["settings", "overage", "extra usage", "spend limit", "usage credits"],
					icon: "usage",
					descriptionMuted: undefined,
				},
			},
		);
	});

	it("carries each command's nav member", () =>
	{
		expect(
			settingsPaletteCommands()
				.filter((command) => ["general", "customize-plugins"].includes(command.key))
				.map((command) => command.member),
		).toStrictEqual([
			{
				kind: "settings",
				tab: "general",
			},
			{
				kind: "customize",
				section: "plugins",
			},
		]);
	});
});

describe("settingRowPaletteCommands (upstream js() part A)", () =>
{
	it("lists one command per settings row in index order, under its tab's section command, found by its search phrases", () =>
	{
		const commands = settingRowPaletteCommands();
		expect(
			{
				first: commands[0],
				keys: commands.map((command) => command.key),
			},
		).toStrictEqual(
			{
				first:
				{
					key: "setting:general:theme",
					tab: "general",
					rowSlug: "theme",
					description: "Theme",
					secondaryText: "Settings → Appearance",
					searchHints: ["dark mode", "light mode", "dark theme", "light theme"],
				},
				keys: SETTINGS_INDEX.map(({tab, rowSlug}) => `setting:${tab}:${rowSlug}`),
			},
		);
	});

	it("drops a row titled like a section, by its new or old name in any case", () =>
	{
		expect(
			settingRowPaletteCommands([
				{
					tab: "notifications",
					rowSlug: "same-as-section",
					title: "notifications",
				},
				{
					tab: "general",
					rowSlug: "same-as-new-name",
					title: "Appearance",
				},
				{
					tab: "general",
					rowSlug: "same-as-old-name",
					title: "General",
				},
				{
					tab: "claude-code",
					rowSlug: "example-row",
					title: "Example row",
				},
			]),
		).toStrictEqual([
			{
				key: "setting:claude-code:example-row",
				tab: "claude-code",
				rowSlug: "example-row",
				description: "Example row",
				secondaryText: "Settings → Code",
				searchHints: [],
			},
		]);
	});
});

describe("settingsCommandDescription", () =>
{
	it("pins upstream's two- and three-part forms", () =>
	{
		expect([
			settingsCommandDescription("Appearance"),
			settingsCommandDescription("Skills", "Customize"),
		]).toStrictEqual(["Settings → Appearance", "Settings → Customize → Skills"]);
	});
});
