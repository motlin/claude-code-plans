import {resolveTheme} from "@pierre/diffs";
import {describe, expect, it} from "vite-plus/test";
import {DEFAULTS, settingStorageKey} from "../src/components/settings-context";
import
{
	CODE_FONT_SIZES,
	CodeThemeDarkSchema,
	CodeThemeLightSchema,
	codeFontFamily,
	codeLeadingPx,
	codeRowLeadingPx,
	loadCodeTheme,
	type CodeThemeId,
} from "../src/lib/code-themes";
import pierreDark from "@pierre/theme/pierre-dark";
import pierreLight from "@pierre/theme/pierre-light";
import {bundledThemes, type ThemeRegistrationRaw} from "shiki";
import {claudeDark} from "../src/lib/claude-dark-theme";
import {claudeLight} from "../src/lib/claude-light-theme";
import {codeThemeDarkLabels, codeThemeLightLabels} from "../src/lib/schema-choices";

describe("code theme settings", () =>
{
	it("offers upstream's light and dark Shiki themes as strict enums", () =>
	{
		expect(
			{
				light: CodeThemeLightSchema.options,
				dark: CodeThemeDarkSchema.options,
				lightLabels: Object.values(codeThemeLightLabels),
				darkLabels: Object.values(codeThemeDarkLabels),
			},
		).toStrictEqual(
			{
				light: [
					"claude-light",
					"github-light",
					"pierre-light",
					"vscode-light",
					"one-light",
					"catppuccin-latte",
					"solarized-light",
					"vitesse-light",
					"min-light",
					"rose-pine-dawn",
					"slack-ochin",
				],
				dark: [
					"claude-dark",
					"github-dark",
					"github-dark-dimmed",
					"pierre-dark",
					"vscode-dark",
					"one-dark-pro",
					"dracula",
					"dracula-soft",
					"catppuccin-mocha",
					"nord",
					"solarized-dark",
					"vitesse-dark",
					"min-dark",
					"monokai",
					"tokyo-night",
					"night-owl",
					"rose-pine",
					"ayu-dark",
					"slack-dark",
				],
				lightLabels: [
					"Claude Light",
					"GitHub Light",
					"Pierre Light",
					"VS Code Light",
					"One Light",
					"Catppuccin Latte",
					"Solarized Light",
					"Vitesse Light",
					"Min Light",
					"Rosé Pine Dawn",
					"Slack Ochin",
				],
				darkLabels: [
					"Claude Dark",
					"GitHub Dark",
					"GitHub Dark Dimmed",
					"Pierre Dark",
					"VS Code Dark",
					"One Dark Pro",
					"Dracula",
					"Dracula Soft",
					"Catppuccin Mocha",
					"Nord",
					"Solarized Dark",
					"Vitesse Dark",
					"Min Dark",
					"Monokai",
					"Tokyo Night",
					"Night Owl",
					"Rosé Pine",
					"Ayu Dark",
					"Slack Dark",
				],
			},
		);
	});

	it("rejects ids from the other mode and unknown themes", () =>
	{
		expect(
			{
				darkAsLight: CodeThemeLightSchema.safeParse("nord").success,
				lightAsDark: CodeThemeDarkSchema.safeParse("claude-light").success,
				darkAsDark: CodeThemeDarkSchema.safeParse("claude-dark").success,
				unknown: CodeThemeLightSchema.safeParse("solarized").success,
			},
		).toStrictEqual(
			{
				darkAsLight: false,
				lightAsDark: false,
				darkAsDark: true,
				unknown: false,
			},
		);
	});

	it("defaults to Claude Light, Claude Dark and the built-in code font", () =>
	{
		expect(
			{
				codeThemeLight: DEFAULTS.codeThemeLight,
				codeThemeDark: DEFAULTS.codeThemeDark,
				codeFont: DEFAULTS.codeFont,
				keys: [
					settingStorageKey("codeThemeLight"),
					settingStorageKey("codeThemeDark"),
					settingStorageKey("codeFont"),
				],
			},
		).toStrictEqual(
			{
				codeThemeLight: "claude-light",
				codeThemeDark: "claude-dark",
				codeFont: "",
				keys: ["ccp-code-theme-light", "ccp-code-theme-dark", "ccp-code-font"],
			},
		);
	});

	it("puts a custom code font ahead of the built-in monospace stack", () =>
	{
		expect([
			codeFontFamily(""),
			codeFontFamily("   "),
			codeFontFamily("Fira Code"),
			codeFontFamily(' "Berkeley Mono";} '),
		]).toStrictEqual([
			null,
			null,
			'"Fira Code", "SF Mono", ui-monospace, Menlo, Consolas, monospace',
			'"Berkeley Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace',
		]);
	});

	it("ports upstream's Claude Dark colours exactly", async () =>
	{
		const theme = await loadCodeTheme("claude-dark");
		const foreground = (scope: string) =>
			theme.settings?.find((rule) => [rule.scope].flat().includes(scope))?.settings.foreground;
		expect(
			{
				type: theme.type,
				fg: theme.fg,
				bg: theme.bg,
				editor: [theme.colors?.["editor.background"], theme.colors?.["editor.foreground"]],
				rules: theme.settings?.length,
				scopes: Object.fromEntries(
					[
						"comment",
						"punctuation",
						"keyword",
						"keyword.operator",
						"string",
						"string.regexp",
						"constant.numeric",
						"entity.name.tag",
						"entity.other.attribute-name",
						"entity.name.function",
						"variable.parameter",
						"entity.name.type",
						"variable.other.property",
					].map((scope) => [scope, foreground(scope)]),
				),
			},
		).toStrictEqual(
			{
				type: "dark",
				fg: "#eaecf0",
				bg: "#191919",
				editor: ["#191919", "#eaecf0"],
				rules: 36,
				scopes:
				{
					comment: "#818898",
					punctuation: "#d3d7de",
					keyword: "#cc7bf4",
					"keyword.operator": "#eaecf0",
					string: "#9be963",
					"string.regexp": "#96e35f",
					"constant.numeric": "#5eeded",
					"entity.name.tag": "#f47b85",
					"entity.other.attribute-name": "#f0757f",
					"entity.name.function": "#70b8ff",
					"variable.parameter": "#f7ab5f",
					"entity.name.type": "#fbad60",
					"variable.other.property": "#eaecf0",
				},
			},
		);
	});

	it("keeps Claude Light's rule list in step with Claude Dark's, as upstream builds both with one N()", () =>
	{
		const shape = (theme: ThemeRegistrationRaw) =>
			theme.settings.map((rule) => (
			{
				scope: [rule.scope].flat().join(","),
				fontStyle: rule.settings.fontStyle,
			}));
		expect(
			{
				rules: claudeLight.settings.length,
				shape: shape(claudeLight),
			},
		).toStrictEqual(
			{
				rules: 36,
				shape: shape(claudeDark),
			},
		);
	});

	it("ports upstream's Claude Light colours exactly", async () =>
	{
		const theme = await loadCodeTheme("claude-light");
		const rule = (scope: string) => theme.settings?.find((r) => [r.scope].flat().includes(scope))?.settings;
		expect(
			{
				type: theme.type,
				fg: theme.fg,
				bg: theme.bg,
				editor: [theme.colors?.["editor.background"], theme.colors?.["editor.foreground"]],
				rules: theme.settings?.length,
				scopes: Object.fromEntries(
					[
						"comment",
						"punctuation",
						"keyword",
						"keyword.operator",
						"string",
						"string.regexp",
						"constant.numeric",
						"entity.name.tag",
						"entity.other.attribute-name",
						"entity.name.function",
						"variable.parameter",
						"entity.name.type",
						"variable.other.property",
					].map((scope) => [scope, rule(scope)?.foreground]),
				),
				commentStyle: rule("comment")?.fontStyle,
			},
		).toStrictEqual(
			{
				type: "light",
				fg: "#14181f",
				bg: "#ffffff",
				editor: ["#ffffff", "#14181f"],
				rules: 36,
				scopes:
				{
					comment: "#6e7687",
					punctuation: "#2b303b",
					keyword: "#8100c2",
					"keyword.operator": "#14181f",
					string: "#008000",
					"string.regexp": "#078307",
					"constant.numeric": "#008080",
					"entity.name.tag": "#b80a18",
					"entity.other.attribute-name": "#bd0f1e",
					"entity.name.function": "#0051c2",
					"variable.parameter": "#b84f05",
					"entity.name.type": "#b34a00",
					"variable.other.property": "#14181f",
				},
				commentStyle: undefined,
			},
		);
	});

	it.each([
		{
			id: "vscode-light",
			type: "light",
			fg: "#202020",
			bg: "#FFFFFF",
			selection: ["#0069cc2e", "#0069CC15"],
			brackets: ["#0431FA", "#319331", "#7B3814"],
			rules: 118,
			scopes:
			{
				comment: "#008000",
				keyword: "#0000ff",
				string: "#a31515",
				"string.regexp": "#811f3f",
				"constant.numeric": "#098658",
				"entity.name.tag": "#800000",
				"entity.other.attribute-name": "#e50000",
				"entity.name.function": "#795E26",
				variable: "#001080",
				"entity.name.type": "#267f99",
			},
		},
		{
			id: "vscode-dark",
			type: "dark",
			fg: "#BBBEBF",
			bg: "#121314",
			selection: ["#3fc8ff38", "#27678240"],
			brackets: ["#FFD700", "#DA70D6", "#179FFF"],
			rules: 119,
			scopes:
			{
				comment: "#6A9955",
				keyword: "#569cd6",
				string: "#ce9178",
				"string.regexp": "#d16969",
				"constant.numeric": "#b5cea8",
				"entity.name.tag": "#569cd6",
				"entity.other.attribute-name": "#9cdcfe",
				"entity.name.function": "#DCDCAA",
				variable: "#9CDCFE",
				"entity.name.type": "#4EC9B0",
			},
		},
	] as const)("ports upstream's $id colours exactly", async (expected) =>
	{
		const theme = await loadCodeTheme(expected.id);
		const foreground = (scope: string) =>
			theme.settings?.find((rule) => [rule.scope].flat().includes(scope))?.settings.foreground;
		expect(
			{
				id: expected.id,
				type: theme.type,
				fg: theme.fg,
				bg: theme.bg,
				selection: [
					theme.colors?.["editor.selectionBackground"],
					theme.colors?.["editor.selectionHighlightBackground"],
				],
				brackets: [1, 2, 3].map((n) => theme.colors?.[`editorBracketHighlight.foreground${n}`]),
				rules: theme.settings?.length,
				scopes: Object.fromEntries(Object.keys(expected.scopes).map((scope) => [scope, foreground(scope)])),
			},
		).toStrictEqual(expected);
	});

	it("completes themes with upstream completeCodeTheme's colours and token rules", async () =>
	{
		const colors = async (id: CodeThemeId, keys: readonly string[]) =>
		{
			const theme = await loadCodeTheme(id);
			return Object.fromEntries(keys.map((key) => [key, theme.colors?.[key]]));
		};
		expect(
			{
				"one-light": await colors("one-light", [
					"terminal.ansiWhite",
					"terminal.ansiBrightBlack",
					"terminal.selectionBackground",
				]),
				"min-light": await colors("min-light", ["terminal.ansiBlue"]),
				"min-dark": await colors("min-dark", ["editor.foreground", "terminal.ansiBrightWhite"]),
				"slack-dark": await colors("slack-dark", ["terminal.ansiBlack"]),
				"catppuccin-latte": await colors("catppuccin-latte", [
					"terminalCursor.foreground",
					"editor.findMatchBackground",
					"editor.findMatchForeground",
					"terminal.findMatchForeground",
				]),
				"rose-pine-dawn": await colors("rose-pine-dawn", [
					"terminalCursor.background",
					"editor.findMatchBorder",
				]),
				"github-dark-dimmed": await colors("github-dark-dimmed", [
					"editor.background",
					"editor.selectionBackground",
					"editor.findMatchHighlightBackground",
					"terminal.ansiBlack",
				]),
				"slack-ochin": await colors("slack-ochin", ["editorBracketHighlight.foreground1"]),
				"vscode-dark": await colors("vscode-dark", ["editorBracketHighlight.foreground1"]),
			},
		).toStrictEqual(
			{
				"one-light":
				{
					"terminal.ansiWhite": "#696c77",
					"terminal.ansiBrightBlack": "#626772",
					"terminal.selectionBackground": "#07071227",
				},
				"min-light":
				{
					"terminal.ansiBlue": "#1976d2",
				},
				"min-dark":
				{
					"editor.foreground": "#bbbbbb",
					"terminal.ansiBrightWhite": "#fafbfc",
				},
				"slack-dark":
				{
					"terminal.ansiBlack": "#000000",
				},
				"catppuccin-latte":
				{
					"terminalCursor.foreground": "#4c4f69",
					"editor.findMatchBackground": "#8839ef",
					"editor.findMatchForeground": "#eff1f5",
					"terminal.findMatchForeground": "#4c4f69",
				},
				"rose-pine-dawn":
				{
					"terminalCursor.background": "#faf4ed",
					"editor.findMatchBorder": "#575279",
				},
				"github-dark-dimmed":
				{
					"editor.background": "#212830",
					"editor.selectionBackground": "#4184e466",
					"editor.findMatchHighlightBackground": "#eac55f33",
					"terminal.ansiBlack": "#656c76",
				},
				"slack-ochin":
				{
					"editorBracketHighlight.foreground1": "#924205",
				},
				"vscode-dark":
				{
					"editorBracketHighlight.foreground1": "#FFD700",
				},
			},
		);

		const dimmedFindHighlight = "editor.findMatchHighlightForeground";
		const {default: dimmedBase} = await bundledThemes["github-dark-dimmed"]();
		expect(await colors("github-dark-dimmed", [dimmedFindHighlight])).toStrictEqual(
			{
				[dimmedFindHighlight]: dimmedBase.colors?.[dimmedFindHighlight],
			},
		);

		const appended = async (id: CodeThemeId & keyof typeof bundledThemes) =>
		{
			const {default: base} = await bundledThemes[id]();
			const theme = await loadCodeTheme(id);
			return theme.tokenColors?.slice(base.tokenColors?.length);
		};
		const embedded = [
			"punctuation.section.embedded.begin.tsx",
			"punctuation.section.embedded.begin.js",
			"punctuation.section.embedded.end.tsx",
			"punctuation.section.embedded.end.js",
		];
		const rule = (foreground: string, ...scope: string[]) => (
		{
			scope,
			settings:
			{
				foreground,
			},
		});
		const markup = (fontStyle: string) => (
		{
			scope: `markup.${fontStyle}`,
			settings:
			{
				fontStyle,
			},
		});
		const {bg, fg} = await loadCodeTheme("ayu-dark");
		expect(
			{
				ayuDark:
				{
					bg,
					fg,
				},
				"github-light": await appended("github-light"),
				"ayu-dark": await appended("ayu-dark"),
				"min-light": await appended("min-light"),
				monokai: await appended("monokai"),
				"one-dark-pro": await appended("one-dark-pro"),
			},
		).toStrictEqual(
			{
				ayuDark:
				{
					bg: "#10141c",
					fg: "#bfbdb6",
				},
				"github-light": [rule("#d73a49", ...embedded)],
				"ayu-dark": [rule("#d2a6ff", "meta.diff", "meta.diff.header"), markup("strikethrough")],
				"min-light": [
					markup("strikethrough"),
					rule("#757575", "comment", "string.quoted.docstring.multi"),
					rule("#22863a", "markup.inserted.diff"),
					rule(
						"#d32f2f",
						"markup.deleted.diff",
						"constant.other.reference.link.markdown",
						...embedded,
						"source.json invalid.illegal",
					),
					rule("#6f42c1", "punctuation.definition.list.begin.markdown"),
					rule(
						"#1976d2",
						"variable.language.self",
						"variable.language.special.self",
						"variable.other.enummember",
						"constant.other.caps",
						"constant.character.entity",
						"constant.other.color",
					),
				],
				monokai: [],
				"one-dark-pro": [
					rule("#c678dd", "keyword.operator.wordlike", "keyword.operator.wordlike keyword.operator"),
					rule("#e5c07b", "markup.changed.git-commit"),
					rule("#98c379", "markup.inserted.git-commit"),
					rule(
						"#e06c75",
						"markup.deleted.git-commit",
						"invalid.deprecated.line-too-long.git-commit",
						"invalid.illegal.line-too-long.git-commit",
					),
					markup("strikethrough"),
					markup("bold"),
					rule("#56b6c2", "support.type.exception"),
					rule(
						"#e5c07b",
						"support.type.graphql",
						"support.type.builtin.graphql",
						"support.type.enum.graphql",
					),
					rule("#d19a66", "support.constant.color"),
				],
			},
		);

		// Pierre's fill (cfe021943 `h()`) goes under the theme: its own colours win and its rules come last.
		const filled = async (id: "pierre-light" | "pierre-dark") =>
		{
			const {colors: themeColors, tokenColors} = await loadCodeTheme(id);
			return {
				colors: themeColors,
				tokenColors,
			};
		};
		expect(
			{
				"pierre-light": await filled("pierre-light"),
				"pierre-dark": await filled("pierre-dark"),
			},
		).toStrictEqual(
			{
				"pierre-light":
				{
					colors:
					{
						"editorBracketHighlight.foreground1": "#90720f",
						"editorBracketHighlight.foreground2": "#d32a61",
						"editorBracketHighlight.foreground3": "#0a80a1",
						"editorBracketMatch.background": "#18a46c40",
						"editorBracketMatch.border": "#18a46c",
						"editor.selectionHighlightBackground": "#18a46c40",
						"editor.findMatchBackground": "#97c4ff",
						"editor.findMatchForeground": "#0a0a0a",
						"editor.findMatchHighlightBackground": "#ffde80",
						"editor.findMatchHighlightForeground": "#0a0a0a",
						...pierreLight.colors,
					},
					tokenColors: [markup("bold"), markup("strikethrough"), ...pierreLight.tokenColors],
				},
				"pierre-dark":
				{
					colors:
					{
						"editorBracketHighlight.foreground1": "#ffd452",
						"editorBracketHighlight.foreground2": "#ff678d",
						"editorBracketHighlight.foreground3": "#08c0ef",
						"editorBracketMatch.background": "#07c48040",
						"editorBracketMatch.border": "#07c48099",
						"editor.selectionHighlightBackground": "#07c48040",
						"editor.findMatchBackground": "#97c4ff",
						"editor.findMatchForeground": "#0a0a0a",
						"editor.findMatchHighlightBackground": "#ffde8040",
						"terminal.findMatchBackground": "#97c4ff80",
						"terminal.findMatchForeground": "#fafafa",
						...pierreDark.colors,
					},
					tokenColors: [markup("bold"), markup("strikethrough"), ...pierreDark.tokenColors],
				},
			},
		);
	});

	it("lazily loads every offered theme under its own id", async () =>
	{
		const ids = [...CodeThemeLightSchema.options, ...CodeThemeDarkSchema.options];
		const loaded = await Promise.all(
			ids.map(async (id) =>
			{
				const theme = await loadCodeTheme(id);
				return {
					id,
					name: theme.name,
				};
			}),
		);
		expect(loaded).toStrictEqual(
			ids.map((id) => (
			{
				id,
				name: id,
			})),
		);
	});

	it("registers the upstream-only and completed themes with @pierre/diffs", async () =>
	{
		// Importing the config module performs the registrations.
		await import("../src/components/changes/diffs-config");
		const ids = [
			"claude-light",
			"claude-dark",
			"vscode-light",
			"vscode-dark",
			"one-dark-pro",
			"github-dark-dimmed",
		] as const;
		const resolved = await Promise.all(
			ids.map(async (id) =>
			{
				const theme = await resolveTheme(id);
				return {
					id,
					type: theme.type,
					bg: theme.bg,
				};
			}),
		);
		expect(resolved).toStrictEqual([
			{
				id: "claude-light",
				type: "light",
				bg: "#ffffff",
			},
			{
				id: "claude-dark",
				type: "dark",
				bg: "#191919",
			},
			{
				id: "vscode-light",
				type: "light",
				bg: "#FFFFFF",
			},
			{
				id: "vscode-dark",
				type: "dark",
				bg: "#121314",
			},
			{
				id: "one-dark-pro",
				type: "dark",
				bg: "#282c34",
			},
			{
				id: "github-dark-dimmed",
				type: "dark",
				bg: "#212830",
			},
		]);
		expect((await resolveTheme("one-dark-pro")).textmate?.settings).toContainEqual(
			{
				scope: ["keyword.operator.wordlike", "keyword.operator.wordlike keyword.operator"],
				settings:
				{
					foreground: "#c678dd",
				},
			},
		);
	});
});

describe("code font size metrics", () =>
{
	it("leads code at upstream vm's ×1.45 and file/Changes rows at c82eca2bd c()'s ×1.5, Default (null) as 13px", () =>
	{
		expect(
			{
				leading: [11, 13, 16, 20].map((size) => codeLeadingPx(size)),
				rows: [null, ...CODE_FONT_SIZES].map((size) => codeRowLeadingPx(size)),
			},
		).toStrictEqual(
			{
				leading: [16, 19, 23, 29],
				rows: [20, 17, 18, 20, 21, 23, 24, 27, 30],
			},
		);
	});
});
