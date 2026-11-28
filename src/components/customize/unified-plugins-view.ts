import
{
	type ClaudeAiConnectorSummary,
	type McpScope,
	type McpServerSummary,
	type SkillSummary,
} from "../../lib/api/customize";
import type {PluginInfoData, UserCommandGroupData} from "../../lib/api/plugins";
import {isOfficialMarketplace} from "../../lib/marketplace-labels";
import {toConnectorSlug} from "../../lib/customize/mcp-tool-permissions";
import {hostDescription} from "../../lib/customize/session-mcp-rows";
import type {CustomizeTarget} from "./customize-navigation";
import {matchesQuery} from "./sections";
import {commandRows} from "./skills-view";

/** Upstream's unified Plugins page Type filter. */
export type UnifiedPluginsType = "all" | "connectors" | "skills";

export const UNIFIED_PLUGINS_TYPES: readonly
{
	value: UnifiedPluginsType;
	label: string;
}[] = [
	{
		value: "all",
		label: "All",
	},
	{
		value: "connectors",
		label: "Connectors",
	},
	{
		value: "skills",
		label: "Skills",
	},
];

export type UnifiedPluginKind = "connector" | "skill" | "plugin";

export interface UnifiedPluginRow
{
	key: string;
	kind: UnifiedPluginKind;
	name: string;
	description: string;
	/** The detail the row opens; null for a claude.ai connector, which has no local detail. */
	target: CustomizeTarget | null;
}

/**
 * Upstream's sections: Needs attention, then one per source. Upstream also has From your organization and
 * Shared with you, which have no local data.
 */
type UnifiedSection = "attention" | "project" | "createdByYou" | "anthropic" | "marketplaces";

export interface UnifiedPluginGroup
{
	key: UnifiedSection;
	title: string;
	rows: UnifiedPluginRow[];
}

export interface UnifiedPluginsData
{
	skills: readonly SkillSummary[];
	servers: readonly McpServerSummary[];
	claudeAi: readonly ClaudeAiConnectorSummary[];
	plugins: readonly PluginInfoData[];
	/** Custom commands (~/.claude/commands, project commands), listed as Skill rows. */
	commands: readonly UserCommandGroupData[];
}

const GROUPS: readonly
{
	key: UnifiedSection;
	title: string;
}[] = [
	{
		key: "attention",
		title: "Needs attention",
	},
	{
		key: "project",
		title: "In this project",
	},
	{
		key: "createdByYou",
		title: "Created by you",
	},
	{
		key: "anthropic",
		title: "From Anthropic & Partners",
	},
	{
		key: "marketplaces",
		title: "From marketplaces you added",
	},
];

/** A local-scope server lives in one project's ~/.claude.json entry; a plugin's server came from its marketplace. */
const SERVER_SECTIONS: Record<McpScope, UnifiedSection> =
{
	user: "createdByYou",
	local: "project",
	project: "project",
	plugin: "marketplaces",
};

function marketplaceSection(marketplace: string): UnifiedSection
{
	return isOfficialMarketplace(marketplace) ? "anthropic" : "marketplaces";
}

const KINDS_FOR_TYPE: Record<UnifiedPluginsType, readonly UnifiedPluginKind[]> =
{
	all: ["connector", "skill", "plugin"],
	connectors: ["connector"],
	skills: ["skill"],
};

interface SectionedRow
{
	section: UnifiedSection;
	row: UnifiedPluginRow;
}

function allRows(data: UnifiedPluginsData): SectionedRow[]
{
	const servers = data.servers.map((server): SectionedRow => (
	{
		section: server.needsAuth ? "attention" : SERVER_SECTIONS[server.scope],
		row:
		{
			key: `connector:${server.id}`,
			kind: "connector",
			name: server.name,
			description: hostDescription(server),
			target:
			{
				kind: "connector",
				slug: toConnectorSlug(server.id),
			},
		},
	}));
	const claudeAi = data.claudeAi.map((connector): SectionedRow => (
	{
		section: "anthropic",
		row:
		{
			key: `claude-ai:${connector.key}`,
			kind: "connector",
			name: connector.name,
			description: "claude.ai connector",
			target: null,
		},
	}));
	// A plugin's skills belong to its plugin row, as upstream lists them.
	const skills = data.skills
		.filter((skill) => skill.source !== "plugin")
		.map((skill): SectionedRow => (
		{
			section: skill.source === "project" ? "project" : "createdByYou",
			row:
			{
				key: `skill:${skill.id}`,
				kind: "skill",
				name: skill.name,
				description: skill.description,
				target:
				{
					kind: "skill",
					id: skill.id,
					tab: "overview",
				},
			},
		}));
	const commands = commandRows(data.commands, "all", undefined).map((command): SectionedRow => (
	{
		section: command.source === "global" ? "createdByYou" : "project",
		row:
		{
			key: `command:${command.key}`,
			kind: "skill",
			name: command.invocation,
			description: command.description,
			target:
			{
				kind: "command",
				source: command.source,
				filename: command.filename,
			},
		},
	}));
	const plugins = data.plugins.map((plugin): SectionedRow => (
	{
		section: marketplaceSection(plugin.marketplace),
		row:
		{
			key: `plugin:${plugin.id}`,
			kind: "plugin",
			name: plugin.name,
			description: plugin.description,
			target:
			{
				kind: "plugin",
				id: plugin.id,
				tab: "overview",
			},
		},
	}));
	return [...servers, ...claudeAi, ...skills, ...commands, ...plugins];
}

/**
 * The unified page's rows by section (Needs attention, then by source), each by name; empty groups dropped.
 * A disabled row stays in its source section, as upstream lists it.
 */
export function unifiedPluginGroups(
	data: UnifiedPluginsData,
	filter:
	{
		type: UnifiedPluginsType;
		q: string;
	},
): UnifiedPluginGroup[]
{
	const kinds = KINDS_FOR_TYPE[filter.type];
	const rows = allRows(data).filter(
		({row}) => kinds.includes(row.kind) && matchesQuery(filter.q, row.name, row.description),
	);
	return GROUPS.map((group) => (
	{
		...group,
		rows: rows
			.filter((row) => row.section === group.key)
			.map((row) => row.row)
			.toSorted((a, b) => a.name.localeCompare(b.name)),
	})).filter((group) => group.rows.length > 0);
}
