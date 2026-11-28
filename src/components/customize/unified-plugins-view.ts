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
	/** Upstream's contents summary ("1 agent and 2 skills"), the row's only meta line; null when it holds nothing. */
	contains: string | null;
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

/** The component kinds local rows hold, in upstream's summary order (c698cb777: hook, monitor, agent, command, …, connector, skill). */
const CONTENT_KINDS = [
	["agent", "agents"],
	["command", "commands"],
	["connector", "connectors"],
	["skill", "skills"],
] as const;

type ContentKind = (typeof CONTENT_KINDS)[number][0];

const UNIT_LIST = new Intl.ListFormat(
	"en",
	{
		type: "unit",
		style: "short",
	},
);

/** Upstream's contents phrase: each nonzero kind as "# kind(s)", the last joined with "and". */
function containsSummary(counts: Partial<Record<ContentKind, number>>): string | null
{
	const phrases = CONTENT_KINDS.flatMap(([one, other]) =>
	{
		const count = counts[one] ?? 0;
		return count > 0 ? [`${count} ${count === 1 ? one : other}`] : [];
	});
	const last = phrases.at(-1);
	if (last === undefined) return null;
	return phrases.length === 1 ? last : `${UNIT_LIST.format(phrases.slice(0, -1))} and ${last}`;
}

const ONE_CONNECTOR = containsSummary(
	{
		connector: 1,
	},
);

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
			contains: ONE_CONNECTOR,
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
			contains: ONE_CONNECTOR,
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
				contains: containsSummary(
					{
						skill: 1,
					},
				),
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
			contains: containsSummary(
				{
					command: 1,
				},
			),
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
			contains: containsSummary(
				{
					agent: plugin.agents.length,
					command: plugin.commands.length,
					skill: plugin.skills.length,
				},
			),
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
