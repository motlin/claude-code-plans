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

function plugin(id: string, name: string, marketplace = "claude-plugins-official"): PluginInfoData
{
	return {
		id,
		name,
		version: "1.0.0",
		versionKind: "release",
		description: `${name} description`,
		author: "Anthropic",
		marketplace,
		installPath: `/plugins/${name}`,
		agents: [],
		commands: [],
		skills: [],
	};
}

function pluginFile(name: string, type: "agent" | "command" | "skill"): PluginInfoData["agents"][number]
{
	return {
		filename: `${name}.md`,
		name,
		description: "",
		type,
		frontmatter: {},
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
				id: "project:old",
				name: "old",
				scope: "project",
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
	plugins: [
		plugin("frontend-design@official", "frontend-design"),
		{
			...plugin("pr-review@motlin", "pr-review", "motlin-plugins"),
			agents: [pluginFile("reviewer", "agent")],
			commands: [pluginFile("review", "command"), pluginFile("triage", "command")],
			skills: ["lint", "style", "tests"].map((name) => (
			{
				dirname: name,
				name,
				description: "",
				skillFile: pluginFile(name, "skill"),
				references: [],
				examples: [],
			})),
		},
	],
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
};

function names(groups: ReturnType<typeof unifiedPluginGroups>)
{
	return groups.map((group) => [group.title, group.rows.map((row) => `${row.kind}:${row.name}`)]);
}

describe("unifiedPluginGroups", () =>
{
	it("mixes connectors, skills and plugins into Needs attention and source sections, disabled rows included, each by name", () =>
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
			["In this project", ["skill:beta", "connector:old"]],
			["Created by you", ["skill:/deploy", "skill:alpha", "connector:gmail-mcp"]],
			["From Anthropic & Partners", ["plugin:frontend-design", "connector:Gmail"]],
			["From marketplaces you added", ["plugin:pr-review"]],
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
					["In this project", ["connector:old"]],
					["Created by you", ["connector:gmail-mcp"]],
					["From Anthropic & Partners", ["connector:Gmail"]],
				],
				skills: [
					["In this project", ["skill:beta"]],
					["Created by you", ["skill:/deploy", "skill:alpha"]],
				],
				text: [
					["Created by you", ["connector:gmail-mcp"]],
					["From Anthropic & Partners", ["connector:Gmail"]],
				],
				description: [["From marketplaces you added", ["plugin:pr-review"]]],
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

		expect(rows.map((row) => [row.key, row.description, row.contains, row.target])).toStrictEqual([
			[
				"connector:user:linear",
				"linear.example.com",
				"1 connector",
				{
					kind: "connector",
					slug: toConnectorSlug("user:linear"),
				},
			],
			[
				"skill:project:beta",
				"beta description",
				"1 skill",
				{
					kind: "skill",
					id: "project:beta",
					tab: "overview",
				},
			],
			[
				"connector:project:old",
				"old.example.com",
				"1 connector",
				{
					kind: "connector",
					slug: toConnectorSlug("project:old"),
				},
			],
			[
				"command:global:deploy.md",
				"Ship the web app.",
				"1 command",
				{
					kind: "command",
					source: "global",
					filename: "deploy.md",
				},
			],
			[
				"skill:personal:alpha",
				"alpha description",
				"1 skill",
				{
					kind: "skill",
					id: "personal:alpha",
					tab: "overview",
				},
			],
			[
				"connector:user:gmail-mcp",
				"gmail-mcp.example.com",
				"1 connector",
				{
					kind: "connector",
					slug: toConnectorSlug("user:gmail-mcp"),
				},
			],
			[
				"plugin:frontend-design@official",
				"frontend-design description",
				null,
				{
					kind: "plugin",
					id: "frontend-design@official",
					tab: "overview",
				},
			],
			["claude-ai:claude.ai Gmail", "claude.ai connector", "1 connector", null],
			[
				"plugin:pr-review@motlin",
				"pr-review description",
				"1 agent, 2 commands and 3 skills",
				{
					kind: "plugin",
					id: "pr-review@motlin",
					tab: "overview",
				},
			],
		]);
	});
});
