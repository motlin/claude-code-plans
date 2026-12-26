import {describe, expect, it, vi, beforeEach, afterEach} from "vite-plus/test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";
import {SIGNATURE_BYTES} from "../src/lib/incremental-jsonl";
import {jsonlRecordFixtures} from "./fixtures/jsonl-records";

/**
 * Tests for `/api/sessions/$id/api-requests/$requestId`: the messages one API
 * request appended (its `tail`), read lazily by hash when the Request
 * disclosure's Messages section opens.
 */

type ApiHandler = (context: {
	params:
	{
		id: string;
		requestId: string;
	};
}) => Response | Promise<Response>;

let tempDir: string;
let db: AppDb;

beforeEach(() =>
{
	tempDir = mkdtempSync(join(tmpdir(), "api-session-api-request-messages-test-"));
	db = openTestDb();
});

afterEach(() =>
{
	db.close();
	rmSync(
		tempDir,
		{
			recursive: true,
			force: true,
		},
	);
	vi.doUnmock("../src/lib/db");
	vi.resetModules();
});

async function getMessages(sessionId: string, requestId: string): Promise<unknown>
{
	vi.doMock("../src/lib/db", () => (
	{
		getDb: () => db,
	}));
	const {Route} = await import("../src/routes/api/sessions.$id.api-requests.$requestId");
	const handlers = (
		Route as unknown as
		{
			options:
			{
				server:
				{
					handlers: Record<string, ApiHandler>;
				};
			};
		}
	).options.server.handlers;
	return (
		await handlers["GET"]!(
			{
				params:
				{
					id: sessionId,
					requestId,
				},
			},
		)
	).json();
}

/** Reads the session's request log, as the Request disclosure does before its Messages section can open. */
async function readRequestLog(sessionId: string): Promise<void>
{
	const {readSessionApiRequestLog} = await import("../src/lib/session-api-requests");
	await readSessionApiRequestLog(db.index, sessionId);
}

/** The served messages and the transcript bytes read from disk to find them. */
async function readingMessages(sessionId: string, requestId: string)
{
	// Imported here because each test resets the module registry, and the route must report into this same scope.
	const {currentPerfCounters, withPerfScope} = await import("../src/lib/perf/server-scope");
	return withPerfScope("api-request-messages", async () =>
	{
		const messages = await getMessages(sessionId, requestId);
		return {
			messages,
			bytesRead: currentPerfCounters()!.jsonl.bytesRead,
		};
	});
}

/** The bytes read to open a request once the log is cached: the cache's signature check, then only these records. */
function bytesOf(...records: unknown[]): number
{
	return records.reduce<number>(
		(total, record) => total + Buffer.byteLength(JSON.stringify(record)),
		SIGNATURE_BYTES,
	);
}

function transcriptPath(sessionId: string): string
{
	return join(tempDir, `${sessionId}.jsonl`);
}

function writeTranscript(sessionId: string, records: unknown[]): void
{
	writeFileSync(transcriptPath(sessionId), records.map((record) => JSON.stringify(record)).join("\n") + "\n");
}

function seedSession(sessionId: string, records: unknown[]): void
{
	writeTranscript(sessionId, records);
	indexSession(sessionId);
}

function indexSession(sessionId: string): void
{
	db.index
		.insert(schema.sessions)
		.values(
			{
				id: sessionId,
				projectId: "test-project",
				title: sessionId,
				createdAt: 0,
				mtimeMs: 0,
				filePath: transcriptPath(sessionId),
			},
		)
		.run();
}

function blob(hash: string, message: unknown)
{
	return {
		type: "api-request-blob",
		sessionId: "session-alice-100",
		hash,
		message,
	};
}

const request = jsonlRecordFixtures["api-request"];

describe("GET /api/sessions/$id/api-requests/$requestId", () =>
{
	it("serves the request's tail messages in tail order, summarizing every block type", async () =>
	{
		seedSession("s", [
			blob(
				"h-kept",
				{
					role: "user",
					content: "Kept from the base request.",
				},
			),
			blob(
				"h-assistant",
				{
					role: "assistant",
					output_config:
					{
						effort: "medium",
					},
					content: [
						{
							type: "thinking",
							thinking: "Plan.",
							signature: "sig",
						},
						{
							type: "text",
							text: "Reading.",
						},
						{
							type: "tool_use",
							id: "toolu_1",
							name: "Read",
							input:
							{
								file_path: "/a",
							},
							caller:
							{
								type: "direct",
							},
						},
					],
				},
			),
			blob(
				"h-user",
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "toolu_1",
							content: "ok",
							is_error: false,
						},
						{
							type: "tool_result",
							tool_use_id: "toolu_2",
							content: [
								{
									type: "text",
									text: "Screenshot:",
								},
								{
									type: "image",
									source:
									{
										type: "base64",
										media_type: "image/png",
										data: "AAAA",
									},
								},
							],
							is_error: true,
						},
						{
							type: "tool_addition",
							tool:
							{
								type: "tool_reference",
								name: "mcp__docs__guide",
							},
						},
						{
							type: "tool_addition",
							tool:
							{
								type: "tool_definition",
								definition:
								{
									name: "mcp__docs__update",
									input_schema:
									{
										type: "object",
										properties: {},
									},
								},
							},
						},
						{
							type: "tool_removal",
							tool:
							{
								type: "tool_reference",
								name: "mcp__docs__batch",
							},
						},
						{
							type: "text",
							text: "I got [Image #1]",
						},
						{
							type: "image",
							source:
							{
								type: "base64",
								media_type: "image/jpeg",
								data: "BBBB",
							},
						},
					],
				},
			),
			{
				not: "a blob",
			},
			{
				...request,
				id: "other",
				tail: ["h-kept"],
			},
			{
				...request,
				id: "r1",
				keep: 1,
				tail: ["h-user", "h-assistant", "h-gone"],
			},
		]);
		expect(await getMessages("s", "r1")).toStrictEqual(
			{
				found: true,
				messages: [
					{
						hash: "h-user",
						role: "user",
						blocks: [
							{
								type: "tool_result",
								toolUseId: "toolu_1",
								isError: false,
								text: "ok",
								images: [],
							},
							{
								type: "tool_result",
								toolUseId: "toolu_2",
								isError: true,
								text: "Screenshot:",
								images: [
									{
										mediaType: "image/png",
										data: "AAAA",
									},
								],
							},
							{
								type: "tool_addition",
								name: "mcp__docs__guide",
								definition: false,
							},
							{
								type: "tool_addition",
								name: "mcp__docs__update",
								definition: true,
							},
							{
								type: "tool_removal",
								name: "mcp__docs__batch",
							},
							{
								type: "text",
								text: "I got [Image #1]",
							},
							{
								type: "image",
								mediaType: "image/jpeg",
								data: "BBBB",
							},
						],
					},
					{
						hash: "h-assistant",
						role: "assistant",
						blocks: [
							{
								type: "thinking",
								text: "Plan.",
							},
							{
								type: "text",
								text: "Reading.",
							},
							{
								type: "tool_use",
								id: "toolu_1",
								name: "Read",
								input: '{\n  "file_path": "/a"\n}',
							},
						],
					},
				],
				missing: ["h-gone"],
			},
		);
	});

	it("reads only the records a request needs, and finds them again once the transcript is rewritten", async () =>
	{
		const wanted = blob(
			"h1",
			{
				role: "system",
				content: "Reminder: naïve 🔔.",
			},
		);
		const other = blob(
			"h2",
			{
				role: "system",
				content: "Another, longer reminder that the request does not name.",
			},
		);
		const logged =
		{
			...request,
			id: "r1",
			tail: ["h1"],
		};
		const found =
		{
			found: true,
			messages: [
				{
					hash: "h1",
					role: "system",
					blocks: [
						{
							type: "text",
							text: "Reminder: naïve 🔔.",
						},
					],
				},
			],
			missing: [],
		};
		seedSession("s", [other, wanted, logged]);
		await readRequestLog("s");
		const opened = await readingMessages("s", "r1");
		// The same size and the same last bytes, so only the records themselves show that they moved.
		writeTranscript("s", [wanted, other, logged]);
		const moved = await getMessages("s", "r1");
		writeTranscript("s", [other, logged]);
		const truncated = await getMessages("s", "r1");
		expect(
			{
				opened,
				moved,
				truncated,
			},
		).toStrictEqual(
			{
				opened:
				{
					messages: found,
					bytesRead: bytesOf(logged, wanted),
				},
				moved: found,
				truncated:
				{
					found: true,
					messages: [],
					missing: ["h1"],
				},
			},
		);
	});

	it("resolves tail hashes with no blob to the transcript records the CLI hashed instead", async () =>
	{
		// Records copied from a real 2.1.314 session (only `message.role`/`id`/`content` feed the hash), with the
		// real requests' tails: the CLI writes a blob only for a message whose hash its transcript doesn't already
		// cover, hashing each consecutive run of same-role records (same message id for assistants) as one message.
		const assistantText =
		{
			type: "assistant",
			message:
			{
				role: "assistant",
				id: "msg_011CgWLTJFxhUHDVSW6PunyX",
				content: [
					{
						type: "text",
						text: 'Task completed successfully: 7e6757bf is good. Starting task: "Fix React error #185".',
					},
				],
			},
		};
		const assistantToolUse =
		{
			type: "assistant",
			message:
			{
				role: "assistant",
				id: "msg_011CgWLTJFxhUHDVSW6PunyX",
				content: [
					{
						type: "tool_use",
						id: "toolu_01FWkWZnm4ojFjQ8V2LSJY4M",
						name: "Agent",
						input:
						{
							description: "Do one task: React #185 fix",
							prompt: "Follow the markdown-tasks:do-one-task skill.",
						},
						caller:
						{
							type: "direct",
						},
					},
				],
			},
		};
		const monitorResult =
		{
			type: "user",
			message:
			{
				role: "user",
				content: [
					{
						tool_use_id: "toolu_01828Eas8TULx3v5xB4JhvHD",
						type: "tool_result",
						content:
							"Monitor started (task bv9cxjw8j, expires in 30m unless the source ends first; you get one notice at expiry — re-arm if you still need the watch). You will be notified on each event. Keep working — do not poll or sleep. Events may arrive while you are waiting for the user — an event is not their reply.",
					},
				],
			},
		};
		const curlResult =
		{
			type: "user",
			message:
			{
				role: "user",
				content: [
					{
						tool_use_id: "toolu_01PJEAMo71V6ddTwDEKPAcHN",
						type: "tool_result",
						content: "200",
						is_error: false,
					},
				],
			},
		};
		const assistantHash = "af26fd184cf244206280c2d8e9da8a8319011a3769afa9022fd9f7afe48603fa";
		const userHash = "d9515b0c43cf054dba4438f6dc222b88010a9af1ac91c58777a6e7eec455095f";
		const unlogged = "14be5fd51e3175088905193456cb0e56a7a5c4fed2cb55069984c1a5dca7f112";
		const first =
		{
			...request,
			id: "r1",
			tail: [assistantHash, unlogged],
		};
		const second =
		{
			...request,
			id: "r2",
			tail: [userHash],
		};
		const attachment =
		{
			type: "attachment",
			attachment:
			{
				type: "todo_reminder",
			},
		};
		seedSession("s", [assistantText, attachment, assistantToolUse, monitorResult, curlResult, first, second]);
		await readRequestLog("s");
		expect(await readingMessages("s", "r1")).toStrictEqual(
			{
				messages:
				{
					found: true,
					messages: [
						{
							hash: assistantHash,
							role: "assistant",
							blocks: [
								{
									type: "text",
									text: assistantText.message.content[0]!.text,
								},
								{
									type: "tool_use",
									id: "toolu_01FWkWZnm4ojFjQ8V2LSJY4M",
									name: "Agent",
									input: JSON.stringify(assistantToolUse.message.content[0]!.input, null, 2),
								},
							],
						},
					],
					missing: [unlogged],
				},
				bytesRead: bytesOf(first, assistantText, assistantToolUse),
			},
		);
		expect(await readingMessages("s", "r2")).toStrictEqual(
			{
				messages:
				{
					found: true,
					messages: [
						{
							hash: userHash,
							role: "user",
							blocks: [
								{
									type: "tool_result",
									toolUseId: "toolu_01828Eas8TULx3v5xB4JhvHD",
									isError: false,
									text: monitorResult.message.content[0]!.content,
									images: [],
								},
								{
									type: "tool_result",
									toolUseId: "toolu_01PJEAMo71V6ddTwDEKPAcHN",
									isError: false,
									text: "200",
									images: [],
								},
							],
						},
					],
					missing: [],
				},
				bytesRead: bytesOf(second, monitorResult, curlResult),
			},
		);
		// Swapping the user records keeps the size and the last bytes, but their run no longer has the hash.
		writeTranscript("s", [assistantText, attachment, assistantToolUse, curlResult, monitorResult, first, second]);
		expect(await getMessages("s", "r2")).toStrictEqual(
			{
				found: true,
				messages: [],
				missing: [userHash],
			},
		);
	});

	it("reports an unlogged request as not found", async () =>
	{
		seedSession("s", [
			blob(
				"h1",
				{
					role: "user",
					content: "hi",
				},
			),
			request,
		]);
		expect(await getMessages("s", "nope")).toStrictEqual(
			{
				found: false,
				messages: [],
				missing: [],
			},
		);
	});

	it("reports an unknown session or a deleted transcript as not found", async () =>
	{
		indexSession("deleted");
		expect(await getMessages("deleted", "r1")).toStrictEqual(
			{
				found: false,
				messages: [],
				missing: [],
			},
		);
		expect(await getMessages("missing", "r1")).toStrictEqual(
			{
				found: false,
				messages: [],
				missing: [],
			},
		);
	});

	it("throws a read error other than a missing transcript", async () =>
	{
		mkdirSync(transcriptPath("unreadable"));
		indexSession("unreadable");
		await expect(getMessages("unreadable", "r1")).rejects.toThrow("EISDIR");
	});
});
