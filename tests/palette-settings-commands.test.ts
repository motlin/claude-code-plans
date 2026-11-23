import {describe, expect, it} from "vite-plus/test";
import {settingsCommandDescription, settingsPaletteCommands} from "../src/lib/palette-settings-commands";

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
