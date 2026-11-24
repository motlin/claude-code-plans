import {describe, expect, it} from "vite-plus/test";
import {type UnifiedPluginsData, unifiedPluginGroups} from "../src/components/customize/unified-plugins-view";
import type {McpServerSummary, SkillSummary} from "../src/lib/api/customize";
import type {PluginInfoData} from "../src/lib/api/plugins";
import {toConnectorSlug} from "../src/lib/customize/mcp-tool-permissions";

function skill(overrides: Partial<SkillSummary> & Pick<SkillSummary, "id" | "name" | "source">): SkillSummary
{
	return {
		description: `${overrides.name} description`,
		sourceLabel: "Personal",
		dir: `/skills/${overrides.name}`,
		mtime: 0,
		enabled: true,
		...overrides,
	};
}

function server(overrides: Partial<McpServerSummary> & Pick<McpServerSummary, "id" | "name">): McpServerSummary
{
	return {
		scope: "user",
		transport: "http",
		urlOrCommand: `https://${overrides.name}.example.com/mcp`,
		enabled: true,
		envKeys: [],
		headerKeys: [],
		needsAuth: false,
		offIn: [],
		...overrides,
	};
}

function plugin(id: string, name: string): PluginInfoData
{
	return {
		id,
		name,
		version: "1.0.0",
		versionKind: "release",
		description: `${name} description`,
		author: "Anthropic",
		marketplace: "claude-plugins-official",
		installPath: `/plugins/${name}`,
		agents: [],
		commands: [],
		skills: [],
	};
}

const DATA: UnifiedPluginsData =
{
	skills: [
		skill(
			{
				id: "personal:alpha",
				name: "alpha",
				source: "personal",
			},
		),
		skill(
			{
				id: "project:beta",
				name: "beta",
				source: "project",
				enabled: false,
			},
		),
		// A plugin's skill is listed under its plugin, not on its own.
		skill(
			{
				id: "plugin:frontend-design@official:design",
				name: "design",
				source: "plugin",
			},
		),
	],
	servers: [
		server(
			{
				id: "user:gmail-mcp",
				name: "gmail-mcp",
			},
		),
		server(
			{
				id: "user:linear",
				name: "linear",
				needsAuth: true,
			},
		),
		server(
			{
				id: "user:old",
				name: "old",
				enabled: false,
			},
		),
	],
	claudeAi: [
		{
			key: "claude.ai Gmail",
			name: "Gmail",
			tools: [],
		},
	],
	plugins: [plugin("frontend-design@official", "frontend-design"), plugin("pr-review@official", "pr-review")],
	// Custom commands list as Skill rows, as the retired dialog Skills list showed them.
	commands: [
		{
			source: "global",
			sourceName: "Global",
			commands: [
				{
					filename: "deploy.md",
					name: "deploy",
					description: "Ship the web app.",
					type: "command",
					frontmatter: {},
				},
			],
		},
	],
	toggles:
	{
		mtimeMs: null,
		skillOverrides: {},
		enabledPlugins:
		{
			"pr-review@official": false,
		},
	},
};

function names(groups: ReturnType<typeof unifiedPluginGroups>)
{
	return groups.map((group) => [group.title, group.rows.map((row) => `${row.kind}:${row.name}`)]);
}

describe("unifiedPluginGroups", () =>
{
	it("mixes connectors, skills and plugins into Needs attention, Active and Not active, each by name", () =>
	{
		expect(
			names(
				unifiedPluginGroups(
					DATA,
					{
						type: "all",
						q: "",
					},
				),
			),
		).toStrictEqual([
			["Needs attention", ["connector:linear"]],
			[
				"Active",
				["skill:/deploy", "skill:alpha", "plugin:frontend-design", "connector:Gmail", "connector:gmail-mcp"],
			],
			["Not active", ["skill:beta", "connector:old", "plugin:pr-review"]],
		]);
	});

	it("narrows to one kind by Type and to matching names or descriptions by the filter text, dropping empty groups", () =>
	{
		expect(
			{
				connectors: names(
					unifiedPluginGroups(
						DATA,
						{
							type: "connectors",
							q: "",
						},
					),
				),
				skills: names(
					unifiedPluginGroups(
						DATA,
						{
							type: "skills",
							q: "",
						},
					),
				),
				text: names(
					unifiedPluginGroups(
						DATA,
						{
							type: "all",
							q: " GMAIL ",
						},
					),
				),
				description: names(
					unifiedPluginGroups(
						DATA,
						{
							type: "all",
							q: "pr-review desc",
						},
					),
				),
				none: names(
					unifiedPluginGroups(
						DATA,
						{
							type: "skills",
							q: "linear",
						},
					),
				),
			},
		).toStrictEqual(
			{
				connectors: [
					["Needs attention", ["connector:linear"]],
					["Active", ["connector:Gmail", "connector:gmail-mcp"]],
					["Not active", ["connector:old"]],
				],
				skills: [
					["Active", ["skill:/deploy", "skill:alpha"]],
					["Not active", ["skill:beta"]],
				],
				text: [["Active", ["connector:Gmail", "connector:gmail-mcp"]]],
				description: [["Not active", ["plugin:pr-review"]]],
				none: [],
			},
		);
	});

	it("opens each row's own detail, and claude.ai connectors, which have none locally, nowhere", () =>
	{
		const rows = unifiedPluginGroups(
			DATA,
			{
				type: "all",
				q: "",
			},
		).flatMap((group) => group.rows);

		expect(rows.map((row) => [row.key, row.description, row.target])).toStrictEqual([
			[
				"connector:user:linear",
				"linear.example.com",
				{
					kind: "connector",
					slug: toConnectorSlug("user:linear"),
				},
			],
			[
				"command:global:deploy.md",
				"Ship the web app.",
				{
					kind: "command",
					source: "global",
					filename: "deploy.md",
				},
			],
			[
				"skill:personal:alpha",
				"alpha description",
				{
					kind: "skill",
					id: "personal:alpha",
					tab: "overview",
				},
			],
			[
				"plugin:frontend-design@official",
				"frontend-design description",
				{
					kind: "plugin",
					id: "frontend-design@official",
					tab: "overview",
				},
			],
			["claude-ai:claude.ai Gmail", "claude.ai connector", null],
			[
				"connector:user:gmail-mcp",
				"gmail-mcp.example.com",
				{
					kind: "connector",
					slug: toConnectorSlug("user:gmail-mcp"),
				},
			],
			[
				"skill:project:beta",
				"beta description",
				{
					kind: "skill",
					id: "project:beta",
					tab: "overview",
				},
			],
			[
				"connector:user:old",
				"old.example.com",
				{
					kind: "connector",
					slug: toConnectorSlug("user:old"),
				},
			],
			[
				"plugin:pr-review@official",
				"pr-review description",
				{
					kind: "plugin",
					id: "pr-review@official",
					tab: "overview",
				},
			],
		]);
	});
});
