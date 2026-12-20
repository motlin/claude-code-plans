import {describe, expect, it} from "vite-plus/test";
import {chainSkeleton, computeAbandoned} from "../src/lib/transcript-chain";
import {transcriptChainVersion} from "../src/lib/structured-transcript";

/**
 * Tests for `computeAbandoned` in `src/lib/transcript-chain.ts`.
 *
 * The CLI keeps abandoned branches (a prompt pulled back and resent, or an
 * interrupted reply followed by a re-parented prompt) in the JSONL. Its resume
 * loader walks `parentUuid` from the leaf, so those rows are off the active
 * chain. These fixtures copy the real record shapes from local sessions
 * (649c3fab, 2dda9ba6, 19713d22, 7e8c9305; see
 * .llm/upstream-sync/features/transcript-active-chain-paging.md) and pin the
 * narrow rule: hide only the subtrees of user-prompt siblings that share a
 * parent with an on-chain prompt, and nothing else.
 */

type Rec = Record<string, unknown>;

const SESSION = "649c3fab-5700-45e7-924b-d2a1377079b0";

function base(type: string, uuid: string, parentUuid: string | null, timestamp: string): Rec
{
	return {
		type,
		uuid,
		parentUuid,
		isSidechain: false,
		sessionId: SESSION,
		timestamp,
	};
}

function prompt(uuid: string, parentUuid: string | null, text: string, timestamp: string): Rec
{
	return {
		...base("user", uuid, parentUuid, timestamp),
		message:
		{
			role: "user",
			content: text,
		},
	};
}

function attachment(uuid: string, parentUuid: string, timestamp: string): Rec
{
	return {
		...base("attachment", uuid, parentUuid, timestamp),
		attachment:
		{
			type: "total_tokens_reminder",
			text: "<total_tokens>15000000 tokens left</total_tokens>",
		},
	};
}

function assistantText(uuid: string, parentUuid: string, text: string, timestamp: string, id = `msg_${uuid}`): Rec
{
	return {
		...base("assistant", uuid, parentUuid, timestamp),
		message:
		{
			id,
			role: "assistant",
			content: [
				{
					type: "text",
					text,
				},
			],
		},
	};
}

function assistantToolUse(uuid: string, parentUuid: string, toolUseId: string, timestamp: string, id: string): Rec
{
	return {
		...base("assistant", uuid, parentUuid, timestamp),
		message:
		{
			id,
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id: toolUseId,
					name: "Read",
					input:
					{
						file_path: "/tmp/x",
					},
				},
			],
		},
	};
}

function toolResult(uuid: string, parentUuid: string, toolUseId: string, timestamp: string): Rec
{
	return {
		...base("user", uuid, parentUuid, timestamp),
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: toolUseId,
					content: "ok",
				},
			],
		},
	};
}

function system(uuid: string, parentUuid: string | null, timestamp: string): Rec
{
	return {
		...base("system", uuid, parentUuid, timestamp),
		subtype: "turn_duration",
		durationMs: 1000,
	};
}

/** The head of the 649c3fab session: a reply and the system rows that close its turn. */
function chapterOneHead(): Rec[]
{
	return [
		prompt("p1", null, "do chapter 1", "2026-09-30T13:00:00.000Z"),
		assistantText("a1", "p1", "Chapter 1 is ready.", "2026-09-30T13:08:53.592Z"),
		system("s1", "a1", "2026-09-30T13:08:54.044Z"),
		system("s2", "s1", "2026-09-30T13:08:54.051Z"),
		system("s3", "s2", "2026-09-30T13:11:56.909Z"),
	];
}

describe("computeAbandoned", () =>
{
	it("hides a prompt pulled back and resent, with its attachments (649c3fab L465/468)", () =>
	{
		const records = [
			...chapterOneHead(),
			prompt("ch2", "s3", "do chapter 2", "2026-09-30T13:52:07.635Z"),
			attachment("ch2-att1", "ch2", "2026-09-30T13:52:07.635Z"),
			attachment("ch2-att2", "ch2-att1", "2026-09-30T13:52:07.635Z"),
			prompt("ch3", "s3", "do chapter 3", "2026-09-30T13:52:15.980Z"),
			attachment("ch3-att1", "ch3", "2026-09-30T13:52:15.980Z"),
			assistantText("a3", "ch3-att1", "Chapter 3 is ready.", "2026-09-30T14:00:00.000Z"),
		];

		const result = computeAbandoned(records);

		expect(result).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(["ch2", "ch2-att1", "ch2-att2"]),
				cuts: [
					{
						parentUuid: "s3",
						replacementUuid: "ch3",
						abandonedUuid: "ch2",
						at: "2026-09-30T13:52:07.635Z",
						count: 3,
					},
				],
			},
		);
	});

	it("hides an interrupted branch whose replacement prompt was re-parented (2dda9ba6 L1928-1938)", () =>
	{
		const records = [
			...chapterOneHead(),
			prompt("ab", "s3", "refactor the loader", "2026-10-01T09:00:00.000Z"),
			attachment("ab-att1", "ab", "2026-10-01T09:00:00.000Z"),
			attachment("ab-att2", "ab-att1", "2026-10-01T09:00:00.000Z"),
			attachment("ab-att3", "ab-att2", "2026-10-01T09:00:00.000Z"),
			attachment("ab-att4", "ab-att3", "2026-10-01T09:00:00.000Z"),
			attachment("ab-att5", "ab-att4", "2026-10-01T09:00:00.000Z"),
			attachment("ab-att6", "ab-att5", "2026-10-01T09:00:00.000Z"),
			assistantText("ab-a1", "ab-att6", "Let me look.", "2026-10-01T09:00:05.000Z", "msg_ab"),
			assistantText("ab-a2", "ab-a1", "Reading the loader.", "2026-10-01T09:00:06.000Z", "msg_ab"),
			assistantToolUse("ab-a3", "ab-a2", "toolu_dangling", "2026-10-01T09:00:07.000Z", "msg_ab"),
			prompt("re", "s3", "actually, refactor the writer", "2026-10-01T09:00:20.000Z"),
			assistantText("re-a1", "re", "On it.", "2026-10-01T09:00:25.000Z"),
		];

		const result = computeAbandoned(records);

		expect(result).toStrictEqual(
			{
				retracted: [],
				hidden: new Set([
					"ab",
					"ab-att1",
					"ab-att2",
					"ab-att3",
					"ab-att4",
					"ab-att5",
					"ab-att6",
					"ab-a1",
					"ab-a2",
					"ab-a3",
				]),
				cuts: [
					{
						parentUuid: "s3",
						replacementUuid: "re",
						abandonedUuid: "ab",
						at: "2026-10-01T09:00:00.000Z",
						count: 10,
					},
				],
			},
		);
	});

	it("keeps parallel tool results, which are chain siblings by design (19713d22 L77-80)", () =>
	{
		const records = [
			prompt("p1", null, "read three files", "2026-10-02T10:00:00.000Z"),
			assistantToolUse("t1", "p1", "toolu_1", "2026-10-02T10:00:01.000Z", "msg_par"),
			assistantToolUse("t2", "t1", "toolu_2", "2026-10-02T10:00:01.100Z", "msg_par"),
			assistantToolUse("t3", "t2", "toolu_3", "2026-10-02T10:00:01.200Z", "msg_par"),
			toolResult("r1", "t1", "toolu_1", "2026-10-02T10:00:02.000Z"),
			toolResult("r2", "t2", "toolu_2", "2026-10-02T10:00:02.100Z"),
			toolResult("r3", "t3", "toolu_3", "2026-10-02T10:00:02.200Z"),
			assistantText("a2", "r3", "All three read.", "2026-10-02T10:00:03.000Z"),
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(),
				cuts: [],
			},
		);
	});

	it("keeps a compact boundary's preserved segment and does not loop on logicalParentUuid (7e8c9305 L5408)", () =>
	{
		const records = [
			prompt("p1", null, "start", "2026-10-03T08:00:00.000Z"),
			assistantText("a1", "p1", "Started.", "2026-10-03T08:00:01.000Z"),
			prompt("p2", "a1", "continue", "2026-10-03T08:10:00.000Z"),
			assistantText("a2", "p2", "Continued.", "2026-10-03T08:10:01.000Z"),
			{
				...system("cb", null, "2026-10-03T08:20:00.000Z"),
				subtype: "compact_boundary",
				logicalParentUuid: "a2",
				compactMetadata:
				{
					trigger: "auto",
					preTokens: 160000,
				},
			},
			{
				...prompt(
					"sum",
					"cb",
					"This session is being continued from a previous conversation.",
					"2026-10-03T08:20:01.000Z",
				),
				isCompactSummary: true,
			},
			prompt("p3", "sum", "keep going", "2026-10-03T08:30:00.000Z"),
			assistantText("a3", "p3", "Kept going.", "2026-10-03T08:30:01.000Z"),
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(),
				cuts: [],
			},
		);
	});

	it("terminates on a parentUuid cycle and hides nothing", () =>
	{
		const records = [
			prompt("p1", "a2", "loop start", "2026-10-04T08:00:00.000Z"),
			assistantText("a1", "p1", "One.", "2026-10-04T08:00:01.000Z"),
			prompt("p2", "a1", "loop again", "2026-10-04T08:00:02.000Z"),
			assistantText("a2", "p2", "Two.", "2026-10-04T08:00:03.000Z"),
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(),
				cuts: [],
			},
		);
	});

	it("hides nothing in a linear session", () =>
	{
		const records = [
			...chapterOneHead(),
			prompt("p2", "s3", "do chapter 2", "2026-09-30T13:52:07.635Z"),
			attachment("p2-att1", "p2", "2026-09-30T13:52:07.635Z"),
			assistantText("a2", "p2-att1", "Chapter 2 is ready.", "2026-09-30T14:00:00.000Z"),
			{
				type: "last-prompt",
				lastPrompt: "do chapter 2",
				leafUuid: "a2",
				sessionId: SESSION,
			},
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(),
				cuts: [],
			},
		);
	});

	it("follows a last-prompt leafUuid naming the older branch, hiding the newer one", () =>
	{
		const records = [
			...chapterOneHead(),
			prompt("ch2", "s3", "do chapter 2", "2026-09-30T13:52:07.635Z"),
			attachment("ch2-att1", "ch2", "2026-09-30T13:52:07.635Z"),
			prompt("ch3", "s3", "do chapter 3", "2026-09-30T13:52:15.980Z"),
			attachment("ch3-att1", "ch3", "2026-09-30T13:52:15.980Z"),
			assistantText("a3", "ch3-att1", "Chapter 3 is ready.", "2026-09-30T14:00:00.000Z"),
			{
				type: "last-prompt",
				lastPrompt: "do chapter 3",
				leafUuid: "a3",
				sessionId: SESSION,
			},
			{
				type: "last-prompt",
				lastPrompt: "do chapter 2",
				leafUuid: "ch2-att1",
				sessionId: SESSION,
			},
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(["ch3", "ch3-att1", "a3"]),
				cuts: [
					{
						parentUuid: "s3",
						replacementUuid: "ch2",
						abandonedUuid: "ch3",
						at: "2026-09-30T13:52:15.980Z",
						count: 3,
					},
				],
			},
		);
	});

	it("ignores a last-prompt leafUuid that names no record", () =>
	{
		const records = [
			...chapterOneHead(),
			prompt("ch2", "s3", "do chapter 2", "2026-09-30T13:52:07.635Z"),
			prompt("ch3", "s3", "do chapter 3", "2026-09-30T13:52:15.980Z"),
			{
				type: "last-prompt",
				lastPrompt: "gone",
				leafUuid: "missing",
				sessionId: SESSION,
			},
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(["ch2"]),
				cuts: [
					{
						parentUuid: "s3",
						replacementUuid: "ch3",
						abandonedUuid: "ch2",
						at: "2026-09-30T13:52:07.635Z",
						count: 1,
					},
				],
			},
		);
	});

	it("does not treat meta, tool-result, or task-notification siblings as prompts", () =>
	{
		const records = [
			...chapterOneHead(),
			{
				...prompt("meta", "s3", "Caveat: local command output", "2026-09-30T13:50:00.000Z"),
				isMeta: true,
			},
			prompt("notif", "s3", "<task-notification>done</task-notification>", "2026-09-30T13:51:00.000Z"),
			prompt("ch2", "s3", "do chapter 2", "2026-09-30T13:52:07.635Z"),
			assistantText("a2", "ch2", "Chapter 2 is ready.", "2026-09-30T14:00:00.000Z"),
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(),
				cuts: [],
			},
		);
	});

	it("never hides sidechain rows or the leaf when the last record is a sidechain", () =>
	{
		const records = [
			...chapterOneHead(),
			prompt("ch2", "s3", "do chapter 2", "2026-09-30T13:52:07.635Z"),
			prompt("ch3", "s3", "do chapter 3", "2026-09-30T13:52:15.980Z"),
			{
				...prompt("side", "ch3", "subagent prompt", "2026-09-30T13:52:20.000Z"),
				isSidechain: true,
			},
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(["ch2"]),
				cuts: [
					{
						parentUuid: "s3",
						replacementUuid: "ch3",
						abandonedUuid: "ch2",
						at: "2026-09-30T13:52:07.635Z",
						count: 1,
					},
				],
			},
		);
	});
});

/** P1 → A1 → P2 → A2: the turn a terminal rewind pulls back to A1. */
function rewindHead(): Rec[]
{
	return [
		prompt("P1", null, "do chapter 1", "2026-11-02T10:00:00.000Z"),
		assistantText("A1", "P1", "Chapter 1 is ready.", "2026-11-02T10:01:00.000Z"),
		prompt("P2", "A1", "do chapter 2", "2026-11-02T10:02:00.000Z"),
		assistantText("A2", "P2", "Chapter 2 is ready.", "2026-11-02T10:03:00.000Z"),
	];
}

/** CLI 2.1.316 `nF`: the explicit leaf checkpoint a terminal rewind persists. */
function rewoundCheckpoint(cutUuid?: string): Rec
{
	return {
		type: "last-prompt",
		leafUuid: "A1",
		explicit: true,
		rewound: true,
		...(cutUuid === undefined
			? {}
			:
				{
					cutUuid,
				}),
		sessionId: SESSION,
	};
}

const REWOUND_CUT =
{
	parentUuid: "A1",
	replacementUuid: "A1",
	abandonedUuid: "P2",
	at: "2026-11-02T10:02:00.000Z",
	count: 2,
};

describe("computeAbandoned with a rewind checkpoint (CLI 2.1.316)", () =>
{
	it("(h) hides the pulled-back turn below the anchor, rooted at cutUuid", () =>
	{
		const records = [...rewindHead(), rewoundCheckpoint("P2")];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(["P2", "A2"]),
				cuts: [REWOUND_CUT],
			},
		);
	});

	it("(i) keeps new work written after the checkpoint visible", () =>
	{
		const records = [
			...rewindHead(),
			rewoundCheckpoint("P2"),
			prompt("P3", "A1", "do chapter 3", "2026-11-02T10:05:00.000Z"),
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(["P2", "A2"]),
				cuts: [REWOUND_CUT],
			},
		);
	});

	it("(i) gives one cut, at the replacement prompt, once a newer checkpoint puts it on the chain", () =>
	{
		const records = [
			...rewindHead(),
			rewoundCheckpoint("P2"),
			prompt("P3", "A1", "do chapter 3", "2026-11-02T10:05:00.000Z"),
			assistantText("A3", "P3", "Chapter 3 is ready.", "2026-11-02T10:06:00.000Z"),
			{
				type: "last-prompt",
				lastPrompt: "do chapter 3",
				leafUuid: "A3",
				sessionId: SESSION,
			},
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(["P2", "A2"]),
				cuts: [
					{
						...REWOUND_CUT,
						replacementUuid: "P3",
					},
				],
			},
		);
	});

	it("(j) without cutUuid, hides every off-chain child of the anchor written before the checkpoint", () =>
	{
		const records = [...rewindHead(), rewoundCheckpoint()];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(["P2", "A2"]),
				cuts: [REWOUND_CUT],
			},
		);
	});

	it("(k) skips a leafUuid:null withdrawal and uses the older checkpoint", () =>
	{
		const records = [
			...rewindHead(),
			{
				type: "last-prompt",
				lastPrompt: "do chapter 2",
				leafUuid: "A2",
				sessionId: SESSION,
			},
			{
				type: "last-prompt",
				leafUuid: null,
				explicit: true,
				sessionId: SESSION,
			},
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				retracted: [],
				hidden: new Set(),
				cuts: [],
			},
		);
	});

	it("(l) changes the chain version when the rewound checkpoint lands", () =>
	{
		const before = [
			...rewindHead(),
			{
				type: "last-prompt",
				lastPrompt: "do chapter 2",
				leafUuid: "A2",
				sessionId: SESSION,
			},
		];
		const after = [...before, rewoundCheckpoint("P2")];

		expect(transcriptChainVersion(computeAbandoned(after).cuts)).not.toBe(
			transcriptChainVersion(computeAbandoned(before).cuts),
		);
	});

	it("gives the same answer over chain skeletons", () =>
	{
		const records = [...rewindHead(), rewoundCheckpoint("P2")];

		expect(computeAbandoned(records.map(chainSkeleton))).toStrictEqual(computeAbandoned(records));
	});
});

describe("chainSkeleton", () =>
{
	it("keeps a prompt's chain fields and text and drops every other message body", () =>
	{
		const promptRecord =
		{
			...prompt("p", "s3", "do it", "2026-09-30T13:52:07.635Z"),
			message:
			{
				role: "user",
				content: [
					{
						type: "text",
						text: "do",
					},
					{
						type: "text",
						text: "it",
					},
				],
			},
		};

		expect(chainSkeleton(promptRecord)).toStrictEqual(
			{
				type: "user",
				uuid: "p",
				parentUuid: "s3",
				isSidechain: false,
				timestamp: "2026-09-30T13:52:07.635Z",
				message:
				{
					content: "do it",
				},
			},
		);
		expect(chainSkeleton(toolResult("t", "a", "tool-1", "2026-09-30T13:00:00.000Z"))).toStrictEqual(
			{
				type: "user",
				uuid: "t",
				parentUuid: "a",
				isSidechain: false,
				timestamp: "2026-09-30T13:00:00.000Z",
			},
		);
		expect(
			chainSkeleton(
				{
					type: "last-prompt",
					leafUuid: "a2",
					sessionId: SESSION,
				},
			),
		).toStrictEqual(
			{
				type: "last-prompt",
				leafUuid: "a2",
			},
		);
	});

	it("gives computeAbandoned the same answer as the full records", () =>
	{
		const records = [
			...chapterOneHead(),
			{
				...prompt("meta", "s3", "Caveat: local command output", "2026-09-30T13:50:00.000Z"),
				isMeta: true,
			},
			prompt("ch2", "s3", "do chapter 2", "2026-09-30T13:52:07.635Z"),
			assistantToolUse("a2", "ch2", "tool-1", "2026-09-30T13:52:08.000Z", "msg_a2"),
			toolResult("t2", "a2", "tool-1", "2026-09-30T13:52:09.000Z"),
			prompt("ch3", "s3", "do chapter 3", "2026-09-30T13:52:15.980Z"),
			assistantText("a3", "ch3", "Chapter 3 is ready.", "2026-09-30T14:00:00.000Z"),
		];

		expect(computeAbandoned(records.map(chainSkeleton))).toStrictEqual(computeAbandoned(records));
		expect(computeAbandoned(records).hidden).toStrictEqual(new Set(["ch2", "a2", "t2"]));
	});
});

/**
 * CLI 2.1.318: when a response fails to produce a valid tool call, the CLI
 * leaves the failed assistant row in the file and appends a meta retry prompt
 * parented on it, whose `retractedMessageUuids` names it (subagent
 * agent-aa2b51d55ecc91a86 L436-437). Upstream evicts retracted messages, so
 * they leave no trace.
 */
function retryPrompt(uuid: string, parentUuid: string, retracted: string[], timestamp: string): Rec
{
	return {
		...base("user", uuid, parentUuid, timestamp),
		isMeta: true,
		turnCompanion: true,
		retractedMessageUuids: retracted,
		message:
		{
			role: "user",
			content: "The previous response failed to produce a valid tool call. Please retry the tool call now.",
		},
	};
}

function retractionRecords(): Rec[]
{
	return [
		...chapterOneHead(),
		prompt("p2", "s3", "do chapter 2", "2026-09-30T13:52:07.635Z"),
		assistantToolUse("failed", "p2", "tool-bad", "2026-09-30T13:52:08.000Z", "msg_failed"),
		toolResult("failed-result", "failed", "tool-bad", "2026-09-30T13:52:08.500Z"),
		retryPrompt("retry", "failed-result", ["failed"], "2026-09-30T13:52:09.000Z"),
		assistantText("a2", "retry", "Chapter 2 is ready.", "2026-09-30T13:52:10.000Z"),
	];
}

describe("computeAbandoned with a retracted message (CLI 2.1.318)", () =>
{
	it("hides the retracted row and the tool results it owns, but nothing after them", () =>
	{
		expect(computeAbandoned(retractionRecords())).toStrictEqual(
			{
				hidden: new Set(["failed", "failed-result"]),
				cuts: [],
				retracted: ["failed"],
			},
		);
	});

	it("hides retracted rows in a sidechain-only subagent file", () =>
	{
		const records = retractionRecords().map((record) => (
		{
			...record,
			isSidechain: true,
		}));

		expect(computeAbandoned(records)).toStrictEqual(
			{
				hidden: new Set(["failed", "failed-result"]),
				cuts: [],
				retracted: ["failed"],
			},
		);
	});

	it("changes the chain version when the retraction lands", () =>
	{
		const after = retractionRecords();
		const before = after.slice(0, -2);
		const version = (records: Rec[]) =>
		{
			const {cuts, retracted} = computeAbandoned(records);
			return transcriptChainVersion(cuts, retracted);
		};

		expect(version(after)).not.toBe(version(before));
	});

	it("gives the same answer over chain skeletons", () =>
	{
		const records = retractionRecords();

		expect(computeAbandoned(records.map(chainSkeleton))).toStrictEqual(computeAbandoned(records));
	});

	/**
	 * CLI 2.1.352: a usage-limit refusal stays in the file, the person's next
	 * prompt hangs off it, and the first reply that gets through names it in
	 * `supersedesLimitRefusals` (klass 4ea21b56 L20655, L20658, L20665).
	 */
	it("hides a usage-limit refusal a later reply supersedes, keeping the prompt that hangs off it", () =>
	{
		const records = [
			...chapterOneHead(),
			assistantText(
				"limit",
				"s3",
				"You've hit your Fable limit · resets Dec 22 at 8am (UTC)",
				"2026-09-30T13:52:07.000Z",
			),
			prompt("p2", "limit", "keep going", "2026-09-30T13:52:08.000Z"),
			{
				...assistantText("a2", "p2", "Chapter 2 is ready.", "2026-09-30T13:52:10.000Z"),
				supersedesLimitRefusals: ["limit"],
			},
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				hidden: new Set(["limit"]),
				cuts: [],
				retracted: ["limit"],
			},
		);
		expect(computeAbandoned(records.map(chainSkeleton))).toStrictEqual(computeAbandoned(records));
	});

	/**
	 * After a model_refusal_fallback retry, the reply that gets through names
	 * the refused attempt's assistant rows in `supersedesUuids`
	 * (photo-frame-dashboard 74648bc3 L2190-L2193). The CLI drops those rows
	 * from the file, but a live client may already hold them.
	 */
	it("hides the refused attempt a fallback reply supersedes", () =>
	{
		const records = [
			...chapterOneHead(),
			assistantText("refused", "s3", "Partial answer", "2026-09-30T13:52:07.000Z"),
			{
				...assistantText("a2", "s3", "Chapter 2 is ready.", "2026-09-30T13:52:10.000Z"),
				supersedesUuids: ["refused"],
			},
		];

		expect(computeAbandoned(records)).toStrictEqual(
			{
				hidden: new Set(["refused"]),
				cuts: [],
				retracted: ["refused"],
			},
		);
		expect(computeAbandoned(records.map(chainSkeleton))).toStrictEqual(computeAbandoned(records));
	});
});
