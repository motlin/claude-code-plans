import type {McpScope, McpServerSummary} from "./api/customize";
import type {SessionMcpStatus} from "./api/sessions";
import {configNameForSession} from "./customize/session-mcp-rows";
import type {LastTurnMcpFacts} from "./last-turn-mcp-facts";
import {escapeRegExp} from "./search-text";

/**
 * Upstream's per-row connector states (`ab` in c8b5c2821). Locally, "failed" comes
 * from the session's last full deferred-tools delta and "unavailable" has no source.
 */
export type ConnectorState = "failed" | "needs-auth" | "unavailable" | "off";

export interface ConnectorRow
{
	id: string;
	/** The server's name, which the letter tile takes its first character from. */
	name: string;
	label: string;
	scope: McpScope;
	state: ConnectorState | undefined;
}

export interface ConnectorCounts
{
	count: number;
	needReconnect: number;
	/** Off (and, upstream, unavailable) servers: listed but not connected. */
	unavailable: number;
}

/** Upstream's `bM`: only a lowercase slug is sentence-cased. */
const SLUG = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/;

/** Upstream's `x6`: the two built-in servers shown under their product names. */
const PRODUCT_NAMES: Readonly<Record<string, string>> =
{
	"claude-in-chrome": "Claude in Chrome",
	"computer-use": "Computer use",
};

/** Upstream's `jk`: split camelCase and `-`/`_`/space, lowercase every word, capitalise the first. */
function sentenceCase(name: string): string
{
	const words = name
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.split(/[-_\s]+/)
		.filter(Boolean)
		.map((word) => word.toLowerCase());
	const [first, ...rest] = words;
	if (first === undefined) return name;
	return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
}

/** Upstream's `xM`: sentence-case a slug, leave any other name as written. */
function slugLabel(name: string): string
{
	return SLUG.test(name) ? sentenceCase(name) : name;
}

/** Upstream's `SM` label: `plugin:<plugin>:<server>` reads as its server, other names map through `x6`. */
export function connectorLabel(name: string): string
{
	const pluginServer = /^plugin:[^:]+:(.+)$/.exec(name)?.[1];
	if (pluginServer !== undefined) return slugLabel(pluginServer);
	return slugLabel(PRODUCT_NAMES[name] ?? name);
}

/** Whether the project at `cwd` turns the server off (`disabledMcpServers`). */
export function isOffIn(server: Pick<McpServerSummary, "offIn">, cwd: string | null): boolean
{
	return cwd !== null && server.offIn.includes(cwd);
}

/** One status per server, as upstream: Off wins, then needs-auth, then failed. */
function connectorState(
	server: McpServerSummary,
	cwd: string | null,
	failedNames: ReadonlySet<string>,
): ConnectorState | undefined
{
	if (isOffIn(server, cwd)) return "off";
	if (server.needsAuth) return "needs-auth";
	return failedNames.has(configNameForSession(server)) ? "failed" : undefined;
}

function needsAttention(row: ConnectorRow): boolean
{
	return row.state === "failed" || row.state === "needs-auth";
}

/**
 * The rail Connectors card rows for a session cwd: user-wide servers and the
 * cwd's own, kept when enabled or switched off for this project (upstream lists
 * those with "Off"). `failed` is the session's failed-server snapshot; a name
 * with no config row (a claude.ai connector) is dropped. Rows sort by server
 * name (upstream `T`), then failed and needs-auth rows move first (`ab`).
 */
export function connectorRows(
	servers: readonly McpServerSummary[],
	cwd: string | null,
	failed: SessionMcpStatus["failed"],
): ConnectorRow[]
{
	const failedNames = new Set(failed.map((entry) => entry.name));
	const rows: ConnectorRow[] = [];
	for (const server of servers.toSorted((a, b) => a.name.localeCompare(b.name)))
	{
		if (server.projectPath !== undefined && server.projectPath !== cwd) continue;
		const state = connectorState(server, cwd, failedNames);
		if (!server.enabled && state !== "off") continue;
		rows.push(
			{
				id: server.id,
				name: server.name,
				label: connectorLabel(server.name),
				scope: server.scope,
				state,
			},
		);
	}
	return [...rows.filter(needsAttention), ...rows.filter((row) => !needsAttention(row))];
}

/** Upstream's desktop `Vd` counts over the listed rows. */
export function connectorCounts(rows: readonly ConnectorRow[]): ConnectorCounts
{
	return {
		count: rows.length,
		needReconnect: rows.filter(needsAttention).length,
		unavailable: rows.filter((row) => row.state === "off" || row.state === "unavailable").length,
	};
}

/** Upstream's `uN` summary: "{n} to reconnect", otherwise "{connected} connected". */
export function connectorsSummary({count, needReconnect, unavailable}: ConnectorCounts): string
{
	if (needReconnect > 0) return `${needReconnect} to reconnect`;
	return `${Math.max(0, count - needReconnect - unavailable)} connected`;
}

/** Upstream's `ng` (c73f45bc3): a shorter name is too common to match in prose. */
const MIN_MATCHED_NAME = 3;

/** Upstream's `rg` (c73f45bc3): the words that make a reply about connecting, not just about the server. */
const CONNECT_WORDS =
	/\b(?:mcp|connectors?|o?auth|(?:re-?|un)?authori[sz]\w*|(?:re-?|un)?authenticat\w*|sign(?:ed|ing)?[ -]?in(?:to)?|log(?:ged|ging)?[ -]?in(?:to)?|(?:re-?|dis)?connect\w*)\b/i;

/** Upstream's `ag`: the characters that would continue a word that `edge` starts or ends. */
function wordCharacters(edge: string): string
{
	return /\p{Script=Latin}/u.test(edge) ? String.raw`\p{Script=Latin}\p{N}_` : String.raw`\p{L}\p{N}_`;
}

/** Upstream's `og`: matches a server name as whole words, but not inside a path, a domain or a file name. */
function namePattern(name: string): RegExp | null
{
	const words = name.trim().split(/\s+/).filter(Boolean);
	const joined = words.join(" ");
	if (joined.length < MIN_MATCHED_NAME) return null;
	const before = wordCharacters(joined.charAt(0));
	const after = wordCharacters(joined.charAt(joined.length - 1));
	const pattern = words.map(escapeRegExp).join(String.raw`\s+`);
	return new RegExp(String.raw`(?:^|[^${before}/\\.])${pattern}(?![${after}]|\.[\p{L}\p{N}])`, "iu");
}

/** The prefix of a server's tool names: upstream's `Ho`. */
function toolPrefix(name: string): string
{
	return `mcp__${name.replace(/[^a-zA-Z0-9_-]/g, "_")}__`;
}

/**
 * The user's own servers to offer a reconnect for: broken ones the last turn failed to call, or that its prompt or
 * a reply about connecting names (upstream's `sg` and `cg`). Project and plugin servers aren't the user's own (`fr`).
 */
export function touchedReconnectCandidates(
	rows: readonly ConnectorRow[],
	{prompt, replyTail, failedMcpTools}: LastTurnMcpFacts,
): Array<Pick<ConnectorRow, "id" | "label">>
{
	const texts = CONNECT_WORDS.test(replyTail) ? [prompt, replyTail] : [prompt];
	return rows
		.filter((row) => needsAttention(row) && (row.scope === "user" || row.scope === "local"))
		.filter(({name, label}) =>
		{
			const prefix = toolPrefix(name);
			return (
				failedMcpTools.some((tool) => tool.startsWith(prefix)) ||
				[name, label].some((shown) =>
				{
					const pattern = namePattern(shown);
					return pattern !== null && texts.some((text) => pattern.test(text));
				})
			);
		})
		.map(({id, label}) => (
		{
			id,
			label,
		}));
}
