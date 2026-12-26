import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";

import {outputStyleItems, outputStyleOptions} from "../src/lib/output-style-options";
import {enabledPlugins, handleOutputStylesGet, listOutputStyles} from "../src/lib/output-styles";

let root: string;

beforeEach(async () =>
{
	root = await mkdtemp(join(tmpdir(), "output-styles-"));
});

afterEach(async () =>
{
	await rm(
		root,
		{
			recursive: true,
			force: true,
		},
	);
});

async function put(path: string, content: string)
{
	await mkdir(
		join(path, ".."),
		{
			recursive: true,
		},
	);
	await writeFile(path, content);
}

describe("listOutputStyles", () =>
{
	it("returns the CLI built-ins, the user dir's styles by plain name and plugin styles as plugin:style", async () =>
	{
		const claudeDir = join(root, "claude");
		await put(
			join(claudeDir, "output-styles", "terse.md"),
			"---\nname: Terse\ndescription: Short\n---\nBe brief.\n",
		);
		await put(join(claudeDir, "output-styles", "plain.md"), "No frontmatter.\n");
		await put(join(claudeDir, "output-styles", "notes.txt"), "not a style\n");
		const pluginDir = join(root, "plugin-a");
		await put(join(pluginDir, "output-styles", "pirate.md"), "---\nname: Pirate\n---\nArr.\n");

		await put(join(pluginDir, "output-styles", "shanty.md"), "No frontmatter.\n");

		expect(
			await listOutputStyles(claudeDir, [
				{
					name: "plugin-a",
					dir: pluginDir,
				},
				{
					name: "no-such-plugin",
					dir: join(root, "no-such-plugin"),
				},
			]),
		).toStrictEqual(
			{
				builtIns: ["Explanatory", "Learning"],
				customs: ["plain", "Terse", "plugin-a:Pirate", "plugin-a:shanty"],
			},
		);
	});

	it("lists a project's .claude/output-styles after the user's and before plugin styles", async () =>
	{
		const claudeDir = join(root, "claude");
		await put(join(claudeDir, "output-styles", "terse.md"), "---\nname: Terse\n---\nBe brief.\n");
		const projectDir = join(root, "project");
		await put(join(projectDir, ".claude", "output-styles", "proj.md"), "---\nname: Proj\n---\nProject.\n");
		const pluginDir = join(root, "plugin-a");
		await put(join(pluginDir, "output-styles", "pirate.md"), "---\nname: Pirate\n---\nArr.\n");

		expect(
			await listOutputStyles(
				claudeDir,
				[
					{
						name: "plugin-a",
						dir: pluginDir,
					},
				],
				projectDir,
			),
		).toStrictEqual(
			{
				builtIns: ["Explanatory", "Learning"],
				customs: ["Terse", "Proj", "plugin-a:Pirate"],
			},
		);
	});

	it("has no customs when no output-styles directories exist", async () =>
	{
		expect(await listOutputStyles(join(root, "missing"), [])).toStrictEqual(
			{
				builtIns: ["Explanatory", "Learning"],
				customs: [],
			},
		);
	});
});

describe("enabledPlugins", () =>
{
	it("returns the plugins settings.json enables, and a session's project settings override it", async () =>
	{
		const claudeDir = join(root, "claude");
		await put(
			join(claudeDir, "plugins", "installed_plugins.json"),
			JSON.stringify(
				{
					version: 2,
					plugins:
					{
						"on@market": [
							{
								installPath: join(root, "on"),
								version: "1.0.0",
							},
						],
						"renamed@market": [
							{
								installPath: join(root, "renamed"),
								version: "1.0.0",
							},
						],
						"off@market": [
							{
								installPath: join(root, "off"),
								version: "1.0.0",
							},
						],
						"unlisted@market": [
							{
								installPath: join(root, "unlisted"),
								version: "1.0.0",
							},
						],
					},
				},
			),
		);
		await put(
			join(claudeDir, "settings.json"),
			JSON.stringify(
				{
					enabledPlugins:
					{
						"on@market": true,
						"renamed@market": true,
						"off@market": false,
					},
				},
			),
		);
		await put(
			join(root, "renamed", ".claude-plugin", "plugin.json"),
			JSON.stringify(
				{
					name: "manifest-name",
				},
			),
		);

		expect(await enabledPlugins(claudeDir)).toStrictEqual([
			{
				name: "on",
				dir: join(root, "on"),
			},
			{
				name: "manifest-name",
				dir: join(root, "renamed"),
			},
		]);

		for (const plugin of ["on", "renamed", "off", "unlisted"])
		{
			await put(join(root, plugin, "output-styles", "example.md"), "Example.\n");
		}
		const projectDir = join(root, "project");
		await put(
			join(projectDir, ".claude", "settings.json"),
			JSON.stringify(
				{
					enabledPlugins:
					{
						"on@market": false,
						"off@market": true,
						"renamed@market": false,
					},
				},
			),
		);
		await put(
			join(projectDir, ".claude", "settings.local.json"),
			JSON.stringify(
				{
					enabledPlugins:
					{
						"renamed@market": true,
					},
				},
			),
		);
		const styles = async (query: string) =>
			(await handleOutputStylesGet(new Request(`http://localhost/api/output-styles${query}`), claudeDir)).json();
		expect([await styles(""), await styles(`?cwd=${encodeURIComponent(projectDir)}`)]).toStrictEqual([
			{
				builtIns: ["Explanatory", "Learning"],
				customs: ["on:example", "manifest-name:example"],
			},
			{
				builtIns: ["Explanatory", "Learning"],
				customs: ["manifest-name:example", "off:example"],
			},
		]);
	});

	it("returns nothing without a plugin registry", async () =>
	{
		expect(await enabledPlugins(join(root, "missing"))).toStrictEqual([]);
	});
});

describe("outputStyleOptions", () =>
{
	it("lists Default, then built-ins, then customs, deduplicated case-insensitively", () =>
	{
		expect(
			outputStyleOptions(
				{
					builtIns: ["Explanatory", "Learning"],
					customs: ["default", "learning", "", "Terse"],
				},
				"",
			),
		).toStrictEqual(
			{
				value: "",
				options: [
					{
						value: "",
						label: "Default",
					},
					{
						value: "Explanatory",
						label: "Explanatory",
					},
					{
						value: "Learning",
						label: "Learning",
					},
					{
						value: "Terse",
						label: "Terse",
					},
				],
			},
		);
	});

	it("reads default in any case as Default", () =>
	{
		expect(
			outputStyleOptions(
				{
					builtIns: ["Explanatory"],
					customs: [],
				},
				"DEFAULT",
			),
		).toStrictEqual(
			{
				value: "",
				options: [
					{
						value: "",
						label: "Default",
					},
					{
						value: "Explanatory",
						label: "Explanatory",
					},
				],
			},
		);
	});

	it("appends an uninstalled current value as a disabled item", () =>
	{
		expect(
			outputStyleOptions(
				{
					builtIns: ["Explanatory"],
					customs: [],
				},
				"Gone",
			),
		).toStrictEqual(
			{
				value: "Gone",
				options: [
					{
						value: "",
						label: "Default",
					},
					{
						value: "Explanatory",
						label: "Explanatory",
					},
					{
						value: "Gone",
						label: "Gone",
						disabled: true,
					},
				],
			},
		);
	});

	it("shows the current value before the styles load", () =>
	{
		expect(outputStyleOptions(undefined, "Explanatory")).toStrictEqual(
			{
				value: "Explanatory",
				options: [
					{
						value: "",
						label: "Default",
					},
					{
						value: "Explanatory",
						label: "Explanatory",
						disabled: true,
					},
				],
			},
		);
	});
});

describe("outputStyleItems", () =>
{
	it("lists default, built-ins and customs, checking the current style", () =>
	{
		expect(
			outputStyleItems(
				{
					builtIns: ["Explanatory", "Learning"],
					customs: ["Terse"],
				},
				"Learning",
			),
		).toStrictEqual([
			{
				name: "default",
				label: "Default",
				checked: false,
			},
			{
				name: "Explanatory",
				label: "Explanatory",
				checked: false,
			},
			{
				name: "Learning",
				label: "Learning",
				checked: true,
			},
			{
				name: "Terse",
				label: "Terse",
				checked: false,
			},
		]);
	});

	it("checks default when the current style is unknown, and folds case-insensitive duplicates", () =>
	{
		expect(
			outputStyleItems(
				{
					builtIns: ["Explanatory"],
					customs: ["default", "explanatory"],
				},
				undefined,
			),
		).toStrictEqual([
			{
				name: "default",
				label: "Default",
				checked: true,
			},
			{
				name: "Explanatory",
				label: "Explanatory",
				checked: false,
			},
		]);
	});

	it("matches the current style case-insensitively", () =>
	{
		expect(
			outputStyleItems(
				{
					builtIns: ["Learning"],
					customs: [],
				},
				"learning",
			)?.map((item) => item.checked),
		).toStrictEqual([false, true]);
	});

	it("has no items before the styles load", () =>
	{
		expect(outputStyleItems(undefined, "Learning")).toBeUndefined();
	});
});
