import
{
	type ClaudeAiConnectorSummary,
	isPluginEnabled,
	type McpServerSummary,
	type SettingsToggleState,
	type SkillSummary,
} from "../../lib/api/customize";
import type {PluginInfoData, UserCommandGroupData} from "../../lib/api/plugins";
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

type UnifiedState = "attention" | "active" | "inactive";

export interface UnifiedPluginGroup
{
	key: UnifiedState;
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
	/** Absent until loaded: every plugin then counts as enabled. */
	toggles: SettingsToggleState | undefined;
}

const GROUPS: readonly
{
	key: UnifiedState;
	title: string;
}[] = [
	{
		key: "attention",
		title: "Needs attention",
	},
	{
		key: "active",
		title: "Active",
	},
	{
		key: "inactive",
		title: "Not active",
	},
];

const KINDS_FOR_TYPE: Record<UnifiedPluginsType, readonly UnifiedPluginKind[]> =
{
	all: ["connector", "skill", "plugin"],
	connectors: ["connector"],
	skills: ["skill"],
};

interface StatedRow
{
	state: UnifiedState;
	row: UnifiedPluginRow;
}

function allRows(data: UnifiedPluginsData): StatedRow[]
{
	const servers = data.servers.map((server): StatedRow => (
	{
		state: server.needsAuth ? "attention" : server.enabled ? "active" : "inactive",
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
	const claudeAi = data.claudeAi.map((connector): StatedRow => (
	{
		state: "active",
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
		.map((skill): StatedRow => (
		{
			state: skill.enabled ? "active" : "inactive",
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
	const commands = commandRows(data.commands, "all", undefined).map((command): StatedRow => (
	{
		state: "active",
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
	const plugins = data.plugins.map((plugin): StatedRow => (
	{
		state: data.toggles === undefined || isPluginEnabled(data.toggles, plugin.id) ? "active" : "inactive",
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

/** The unified page's rows by state (Needs attention, Active, Not active), each by name; empty groups dropped. */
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
			.filter((row) => row.state === group.key)
			.map((row) => row.row)
			.toSorted((a, b) => a.name.localeCompare(b.name)),
	})).filter((group) => group.rows.length > 0);
}
