import {appendFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {afterEach, beforeEach, expect, it} from "vite-plus/test";

import {CodeStatsSchema, type CodeStats} from "../src/lib/api/code-stats";
import {readCodeStats} from "../src/lib/code-stats";
import {SIGNATURE_BYTES} from "../src/lib/incremental-jsonl";
import {currentPerfCounters, withPerfScope} from "../src/lib/perf/server-scope";

const NOW = new Date(2026, 10, 18, 12);
const SESSION = "00000000-0000-4000-8000-000000000001";
const FORK = "00000000-0000-4000-8000-000000000002";

let projectsDir: string;

beforeEach(() =>
{
	projectsDir = mkdtempSync(join(tmpdir(), "code-stats-"));
});

afterEach(() =>
{
	rmSync(
		projectsDir,
		{
			recursive: true,
		},
	);
});

/** A moment on 2026-11-`day` in local time, as transcripts store it. */
function at(day: number, hour: number, minute = 0): string
{
	return new Date(2026, 10, day, hour, minute).toISOString();
}

function lines(records: readonly object[]): string
{
	return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}

/** Writes a transcript under the test project and returns its path. */
function transcript(name: string, records: readonly object[]): string
{
	const path = join(projectsDir, "-tmp-project", name);
	mkdirSync(
		dirname(path),
		{
			recursive: true,
		},
	);
	writeFileSync(path, lines(records));
	return path;
}

function user(timestamp: string): object
{
	return {
		type: "user",
		timestamp,
		message:
		{
			role: "user",
			content: "Hello",
		},
	};
}

function assistant(
	timestamp: string,
	message:
	{
		id?: string;
		model?: string;
		tokens: [input: number, output: number, cacheRead: number, cacheWrite: number];
		tool?: boolean;
	},
	extra: object = {},
): object
{
	const [input, output, cacheRead, cacheWrite] = message.tokens;
	return {
		type: "assistant",
		timestamp,
		message:
		{
			id: message.id,
			model: message.model ?? "claude-opus-4-1",
			content: [
				message.tool === true
					?
						{
							type: "tool_use",
							id: "toolu_1",
							name: "Bash",
							input: {},
						}
					:
						{
							type: "text",
							text: "Done",
						},
			],
			usage:
			{
				input_tokens: input,
				output_tokens: output,
				cache_read_input_tokens: cacheRead,
				cache_creation_input_tokens: cacheWrite,
			},
		},
		...extra,
	};
}

const FIXTURE = [
	user(at(17, 9)),
	assistant(
		at(17, 9, 30),
		{
			id: "msg_1",
			tokens: [100, 50, 1000, 10],
			tool: true,
		},
	),
	assistant(
		at(17, 9, 30),
		{
			id: "msg_1",
			tokens: [100, 50, 1000, 10],
		},
	),
];

const OPUS_USAGE =
{
	inputTokens: 100,
	outputTokens: 50,
	cacheReadInputTokens: 1000,
	cacheCreationInputTokens: 10,
};

const FIXTURE_STATS: CodeStats =
{
	totalSessions: 1,
	totalMessages: 3,
	activeDays: 1,
	firstSessionDate: at(17, 9),
	lastSessionDate: at(17, 9),
	peakActivityHour: 9,
	streaks:
	{
		currentStreak: 0,
		longestStreak: 1,
	},
	dailyActivity: [
		{
			date: "2026-11-17",
			messageCount: 3,
			sessionCount: 1,
			toolCallCount: 1,
		},
	],
	dailyModelTokens: [
		{
			date: "2026-11-17",
			tokensByModel:
			{
				"claude-opus-4-1": 1160,
			},
		},
	],
	modelUsage:
	{
		"claude-opus-4-1": OPUS_USAGE,
	},
	detail:
	{
		longestSessionMs: 1_800_000,
		fromDate: "2026-10-20",
		days: [
			{
				date: "2026-11-17",
				usageByModel:
				{
					"claude-opus-4-1": OPUS_USAGE,
				},
				longestSessionMs: 1_800_000,
			},
		],
	},
};

it("computes upstream's payload, counting a message split over lines once and synthetic usage never", async () =>
{
	const missing = await readCodeStats(join(projectsDir, "missing"), NOW);
	const path = transcript(`${SESSION}.jsonl`, FIXTURE);
	const stats = await readCodeStats(projectsDir, NOW);
	appendFileSync(
		path,
		lines([
			assistant(
				at(17, 9, 30),
				{
					id: "msg_2",
					model: "<synthetic>",
					tokens: [1, 1, 1, 1],
				},
			),
		]),
	);
	const withSynthetic = await readCodeStats(projectsDir, NOW);

	expect(
		{
			missing,
			stats: CodeStatsSchema.parse(stats),
			withSynthetic,
		},
	).toStrictEqual(
		{
			missing:
			{
				totalSessions: 0,
				totalMessages: 0,
				activeDays: 0,
				firstSessionDate: null,
				lastSessionDate: null,
				peakActivityHour: null,
				streaks:
				{
					currentStreak: 0,
					longestStreak: 0,
				},
				dailyActivity: [],
				dailyModelTokens: [],
				modelUsage: {},
				detail:
				{
					longestSessionMs: null,
					fromDate: "2026-10-20",
					days: [],
				},
			},
			stats: FIXTURE_STATS,
			withSynthetic:
			{
				...FIXTURE_STATS,
				totalMessages: 4,
				dailyActivity: [
					{
						date: "2026-11-17",
						messageCount: 4,
						sessionCount: 1,
						toolCallCount: 1,
					},
				],
			},
		},
	);
});

it("adds subagent usage and tool calls, a fork's copied messages once, and only recent days to detail", async () =>
{
	const sidechain =
	{
		isSidechain: true,
	};
	transcript(`${SESSION}.jsonl`, [
		...FIXTURE,
		// A sidechain line in the session's own file is left to the subagent's file.
		assistant(
			at(17, 10),
			{
				id: "msg_side",
				tokens: [7, 7, 7, 7],
				tool: true,
			},
			sidechain,
		),
	]);
	const subagentRecords = (id: string) => [
		assistant(
			at(17, 9, 10),
			{
				id,
				model: "claude-haiku-4-5",
				tokens: [1, 2, 3, 4],
				tool: true,
			},
			sidechain,
		),
	];
	transcript(join(SESSION, "subagents", "agent-1.jsonl"), subagentRecords("msg_agent_1"));
	transcript(join(SESSION, "subagents", "workflows", "wf_1", "agent-2.jsonl"), subagentRecords("msg_agent_2"));
	transcript(join(SESSION, "subagents", "workflows", "wf_1", "journal.jsonl"), subagentRecords("msg_journal"));
	// The fork repeats the first message with a larger output count, then adds one without an id the next day.
	transcript(`${FORK}.jsonl`, [
		assistant(
			at(17, 9, 30),
			{
				id: "msg_1",
				tokens: [100, 60, 1000, 10],
			},
		),
		assistant(
			at(18, 9),
			{
				tokens: [5, 0, 0, 0],
			},
			{
				uuid: "uuid-1",
			},
		),
	]);
	transcript("00000000-0000-4000-8000-000000000003.jsonl", [
		{
			...user(new Date(2026, 0, 1, 8).toISOString()),
		},
	]);

	const opusOn17 =
	{
		...OPUS_USAGE,
		outputTokens: 60,
	};
	const haiku =
	{
		inputTokens: 2,
		outputTokens: 4,
		cacheReadInputTokens: 6,
		cacheCreationInputTokens: 8,
	};
	expect(await readCodeStats(projectsDir, NOW)).toStrictEqual(
		{
			totalSessions: 3,
			totalMessages: 6,
			activeDays: 3,
			firstSessionDate: new Date(2026, 0, 1, 8).toISOString(),
			lastSessionDate: at(17, 9, 30),
			peakActivityHour: 9,
			streaks:
			{
				currentStreak: 2,
				longestStreak: 2,
			},
			dailyActivity: [
				{
					date: "2026-01-01",
					messageCount: 1,
					sessionCount: 1,
					toolCallCount: 0,
				},
				{
					date: "2026-11-17",
					messageCount: 4,
					sessionCount: 2,
					toolCallCount: 3,
				},
				{
					date: "2026-11-18",
					messageCount: 1,
					sessionCount: 0,
					toolCallCount: 0,
				},
			],
			dailyModelTokens: [
				{
					date: "2026-11-17",
					tokensByModel:
					{
						"claude-haiku-4-5": 20,
						"claude-opus-4-1": 1170,
					},
				},
				{
					date: "2026-11-18",
					tokensByModel:
					{
						"claude-opus-4-1": 5,
					},
				},
			],
			modelUsage:
			{
				"claude-haiku-4-5": haiku,
				"claude-opus-4-1":
				{
					...opusOn17,
					inputTokens: 105,
				},
			},
			detail:
			{
				// The fork runs from its copied first message to the next day.
				longestSessionMs: 23.5 * 60 * 60 * 1000,
				fromDate: "2026-10-20",
				days: [
					{
						date: "2026-11-17",
						usageByModel:
						{
							"claude-haiku-4-5": haiku,
							"claude-opus-4-1": opusOn17,
						},
						longestSessionMs: 23.5 * 60 * 60 * 1000,
					},
					{
						date: "2026-11-18",
						usageByModel:
						{
							"claude-opus-4-1":
							{
								inputTokens: 5,
								outputTokens: 0,
								cacheReadInputTokens: 0,
								cacheCreationInputTokens: 0,
							},
						},
					},
				],
			},
		},
	);
});

it("shares one run between simultaneous requests and later reads only appended bytes", async () =>
{
	const path = transcript(`${SESSION}.jsonl`, FIXTURE);
	const bytesReadBy = async (run: () => Promise<unknown>) =>
		withPerfScope("code-stats", async () =>
		{
			await run();
			return currentPerfCounters()?.jsonl.bytesRead;
		});
	const size = statSync(path).size;
	const simultaneous = await bytesReadBy(async () =>
		Promise.all([readCodeStats(projectsDir, NOW), readCodeStats(projectsDir, NOW)]),
	);
	const unchanged = await bytesReadBy(async () => readCodeStats(projectsDir, NOW));
	const appended = lines([user(at(17, 9, 40))]);
	appendFileSync(path, appended);
	const grown = await bytesReadBy(async () => readCodeStats(projectsDir, NOW));

	expect(
		{
			simultaneous,
			unchanged,
			grown,
		},
	).toStrictEqual(
		{
			simultaneous: size,
			unchanged: 0,
			grown: SIGNATURE_BYTES + Buffer.byteLength(appended),
		},
	);
});
