import {describe, expect, it} from "vite-plus/test";
import type {McpServerSummary} from "../src/lib/api/customize";
import type {LastTurnMcpFacts} from "../src/lib/last-turn-mcp-facts";
import
{
	connectorCounts,
	connectorLabel,
	connectorRows,
	connectorsSummary,
	touchedReconnectCandidates,
} from "../src/lib/session-rail-connectors";

const CWD = "/p/klass";

function server(overrides: Partial<McpServerSummary> & Pick<McpServerSummary, "id" | "name">): McpServerSummary
{
	return {
		scope: "user",
		transport: "stdio",
		urlOrCommand: "npx server",
		enabled: true,
		envKeys: [],
		headerKeys: [],
		needsAuth: false,
		offIn: [],
		...overrides,
	};
}

describe("connectorLabel", () =>
{
	it("sentence-cases slug names, strips the plugin prefix and keeps any other name raw", () =>
	{
		expect(
			[
				"sentry",
				"gmail-cmotlin-imap",
				"plugin:context7:context7",
				"1password",
				"claude.ai Gmail",
				"myServer",
				"snake_case_name",
				"claude-in-chrome",
				"computer-use",
			].map(connectorLabel),
		).toStrictEqual([
			"Sentry",
			"Gmail cmotlin imap",
			"Context7",
			"1password",
			"claude.ai Gmail",
			"myServer",
			"Snake case name",
			"Claude in Chrome",
			"Computer use",
		]);
	});
});

describe("connectorRows", () =>
{
	const servers = [
		server(
			{
				id: "user:a",
				name: "a",
			},
		),
		server(
			{
				id: "user:b",
				name: "b",
				needsAuth: true,
			},
		),
		server(
			{
				id: "user:c",
				name: "c",
				needsAuth: true,
				offIn: [CWD],
			},
		),
		server(
			{
				id: "user:d",
				name: "d",
				offIn: ["/p/other"],
			},
		),
		server(
			{
				id: "user:e",
				name: "e",
				needsAuth: true,
			},
		),
		server(
			{
				id: "plugin:x@m:x",
				name: "x",
				scope: "plugin",
				enabled: false,
			},
		),
		server(
			{
				id: "local:/p/elsewhere:y",
				name: "y",
				scope: "local",
				projectPath: "/p/elsewhere",
			},
		),
		server(
			{
				id: `local:${CWD}:z`,
				name: "z",
				scope: "local",
				projectPath: CWD,
				enabled: false,
				offIn: [CWD],
			},
		),
	];

	it("keeps the cwd's servers, marks off and needs-auth, and sorts needs-auth first in source order", () =>
	{
		expect(connectorRows(servers, CWD, [])).toStrictEqual([
			{
				id: "user:b",
				name: "b",
				label: "B",
				scope: "user",
				state: "needs-auth",
			},
			{
				id: "user:e",
				name: "e",
				label: "E",
				scope: "user",
				state: "needs-auth",
			},
			{
				id: "user:a",
				name: "a",
				label: "A",
				scope: "user",
				state: undefined,
			},
			{
				id: "user:c",
				name: "c",
				label: "C",
				scope: "user",
				state: "off",
			},
			{
				id: "user:d",
				name: "d",
				label: "D",
				scope: "user",
				state: undefined,
			},
			{
				id: `local:${CWD}:z`,
				name: "z",
				label: "Z",
				scope: "local",
				state: "off",
			},
		]);
	});

	it("counts every row, the needs-auth ones and the off ones", () =>
	{
		expect(connectorCounts(connectorRows(servers, CWD, []))).toStrictEqual(
			{
				count: 6,
				needReconnect: 2,
				unavailable: 2,
			},
		);
	});
});

describe("connectorsSummary", () =>
{
	it("reads reconnects first, otherwise the servers neither off nor needing auth", () =>
	{
		expect(
			[
				{
					count: 6,
					needReconnect: 2,
					unavailable: 2,
				},
				{
					count: 5,
					needReconnect: 0,
					unavailable: 1,
				},
				{
					count: 2,
					needReconnect: 0,
					unavailable: 2,
				},
			].map(connectorsSummary),
		).toStrictEqual(["2 to reconnect", "4 connected", "0 connected"]);
	});
});

describe("connectorRows with the session's failed servers", () =>
{
	const servers = [
		server(
			{
				id: "user:zeta",
				name: "zeta",
				transport: "http",
			},
		),
		server(
			{
				id: "user:imcp",
				name: "imcp",
			},
		),
		server(
			{
				id: "plugin:1password@1password:1password",
				name: "1password",
				scope: "plugin",
				needsAuth: true,
			},
		),
		server(
			{
				id: "user:alpha",
				name: "alpha",
			},
		),
		server(
			{
				id: "user:beta",
				name: "beta",
				offIn: [CWD],
			},
		),
	];
	const failed = [
		{
			name: "imcp",
			errorCode: "CONNECT_TIMEOUT",
		},
		{
			name: "plugin:1password:1password",
			errorCode: "ENOENT",
		},
		{
			name: "beta",
		},
		{
			name: "claude.ai Cloudflare Developer Platform",
			errorCode: "410",
		},
	];

	it("marks failed servers, lets needs-auth and off win, drops unknown names and sorts each group by name", () =>
	{
		const rows = connectorRows(servers, CWD, failed);
		expect(
			{
				rows: rows.map(({label, state}) => (
				{
					label,
					state,
				})),
				counts: connectorCounts(rows),
				summary: connectorsSummary(connectorCounts(rows)),
				healthy: connectorsSummary(
					connectorCounts(
						connectorRows(
							servers.map((entry) => (
							{
								...entry,
								needsAuth: false,
							})),
							CWD,
							[],
						),
					),
				),
			},
		).toStrictEqual(
			{
				rows: [
					{
						label: "1password",
						state: "needs-auth",
					},
					{
						label: "Imcp",
						state: "failed",
					},
					{
						label: "Alpha",
						state: undefined,
					},
					{
						label: "Beta",
						state: "off",
					},
					{
						label: "Zeta",
						state: undefined,
					},
				],
				counts:
				{
					count: 5,
					needReconnect: 2,
					unavailable: 1,
				},
				summary: "2 to reconnect",
				healthy: "4 connected",
			},
		);
	});

	it("matches a failed plugin server by its CLI name", () =>
	{
		expect(
			connectorRows(
				[
					server(
						{
							id: "plugin:context7@market:context7",
							name: "context7",
							scope: "plugin",
						},
					),
				],
				CWD,
				[
					{
						name: "plugin:context7:context7",
					},
				],
			).map((row) => row.state),
		).toStrictEqual(["failed"]);
	});

	it("offers to reconnect only the user's own broken servers the last turn named or failed to call", () =>
	{
		const rows = connectorRows(
			[
				server(
					{
						id: "user:imcp",
						name: "imcp",
					},
				),
				server(
					{
						id: "local:gmail-cmotlin-imap",
						name: "gmail-cmotlin-imap",
						scope: "local",
						projectPath: CWD,
						needsAuth: true,
					},
				),
				server(
					{
						id: "project:proj",
						name: "proj",
						scope: "project",
						projectPath: CWD,
					},
				),
				server(
					{
						id: "plugin:1password@1password:1password",
						name: "1password",
						scope: "plugin",
					},
				),
				server(
					{
						id: "user:switched",
						name: "switched",
						offIn: [CWD],
					},
				),
				server(
					{
						id: "user:ab",
						name: "ab",
					},
				),
				server(
					{
						id: "user:healthy",
						name: "healthy",
					},
				),
			],
			CWD,
			["imcp", "proj", "plugin:1password:1password", "switched", "ab"].map((name) => (
			{
				name,
			})),
		);
		const touched = (facts: Partial<LastTurnMcpFacts>): ReturnType<typeof touchedReconnectCandidates> =>
			touchedReconnectCandidates(
				rows,
				{
					prompt: "",
					replyTail: "",
					failedMcpTools: [],
					...facts,
				},
			);
		const imcp =
		{
			id: "user:imcp",
			label: "Imcp",
		};
		const gmail =
		{
			id: "local:gmail-cmotlin-imap",
			label: "Gmail cmotlin imap",
		};

		expect(
			{
				failedTool: touched(
					{
						failedMcpTools: ["mcp__imcp__messages_fetch"],
					},
				),
				shortNameFailedTool: touched(
					{
						failedMcpTools: ["mcp__ab__run"],
					},
				),
				otherFailedTools: touched(
					{
						failedMcpTools: ["mcp__imcp2__run", "mcp__proj__run", "mcp__healthy__run"],
					},
				),
				prompts: [
					"Gmail cmotlin imap keeps asking me to sign in",
					"is gmail-cmotlin-imap or IMCP. broken?",
					"ab",
					"/tmp/imcp",
					"imcp.json",
					"imcps",
					"proj, 1password, switched and healthy",
				].map((prompt) =>
					touched(
						{
							prompt,
						},
					),
				),
				replies: ["imcp is down", "imcp needs you to reconnect", "Please sign in to imcp"].map((replyTail) =>
					touched(
						{
							replyTail,
						},
					),
				),
			},
		).toStrictEqual(
			{
				failedTool: [imcp],
				shortNameFailedTool: [
					{
						id: "user:ab",
						label: "Ab",
					},
				],
				otherFailedTools: [],
				prompts: [[gmail], [gmail, imcp], [], [], [], [], []],
				replies: [[], [imcp], [imcp]],
			},
		);
	});
});
