import {describe, expect, it, vi, beforeEach, afterEach} from "vite-plus/test";
import {appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";
import {SIGNATURE_BYTES} from "../src/lib/incremental-jsonl";
import {jsonlRecordFixtures} from "./fixtures/jsonl-records";

/**
 * Tests for `/api/sessions/$id/api-requests`: the whole session's API request
 * log, which an assistant turn's Request disclosure resolves its requestRef in.
 */

type ApiHandler = (context: {
	params:
	{
		id: string;
	};
}) => Response | Promise<Response>;

let tempDir: string;
let db: AppDb;

beforeEach(() =>
{
	tempDir = mkdtempSync(join(tmpdir(), "api-session-api-requests-test-"));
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

async function getApiRequests(sessionId: string): Promise<unknown>
{
	vi.doMock("../src/lib/db", () => (
	{
		getDb: () => db,
	}));
	const {Route} = await import("../src/routes/api/sessions.$id.api-requests");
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
				},
			},
		)
	).json();
}

/** The served log and the transcript bytes read from disk to build it. */
async function readingApiRequests(sessionId: string)
{
	// Imported here because each test resets the module registry, and the route must report into this same scope.
	const {currentPerfCounters, withPerfScope} = await import("../src/lib/perf/server-scope");
	return withPerfScope("api-requests", async () =>
	{
		const log = await getApiRequests(sessionId);
		return {
			log,
			bytesRead: currentPerfCounters()!.jsonl.bytesRead,
		};
	});
}

function transcriptPath(sessionId: string): string
{
	return join(tempDir, `${sessionId}.jsonl`);
}

function seedSession(sessionId: string, lines: string[]): void
{
	writeFileSync(transcriptPath(sessionId), lines.join("\n") + "\n");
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

describe("GET /api/sessions/$id/api-requests", () =>
{
	const shape = jsonlRecordFixtures["api-request-shape"];
	const request = jsonlRecordFixtures["api-request"];
	const requestSummary =
	{
		id: "request-alice-100",
		timestamp: "2000-01-01T00:00:00.000Z",
		querySource: "repl_main_thread",
		shapeHash: "shape-alice-100",
		model: "test-model",
		betas: ["test-beta"],
		maxTokens: 100,
		thinking:
		{
			type: "adaptive",
			display: "updates",
		},
		effort: "medium",
		permissionMode: "auto",
	};
	const shapeSummary =
	{
		shapeHash: "shape-alice-100",
		system: ["You are a test."],
		tools: ["Read"],
	};

	it("serves the request log of the whole JSONL, reading only the appended bytes once it has grown", async () =>
	{
		const before = [
			JSON.stringify(shape),
			"{not json",
			JSON.stringify(jsonlRecordFixtures["api-request-blob"]),
			JSON.stringify(request),
		];
		const appended = [
			// Logged before its shape, so its tool changes are known only once the next line is read.
			JSON.stringify(
				{
					...request,
					id: "request-alice-200",
					shapeHash: "shape-alice-200",
				},
			),
			JSON.stringify(
				{
					...shape,
					shapeHash: "shape-alice-200",
					shape:
					{
						...shape.shape,
						tools: [
							{
								name: "Write",
								input_schema: {},
							},
						],
					},
				},
			),
		];
		seedSession("s", before);
		const first = await readingApiRequests("s");
		appendFileSync(transcriptPath("s"), `${appended.join("\n")}\n`);
		const grown = await readingApiRequests("s");
		// The same bytes under a path nothing has read yet, so it is read in full.
		seedSession("copy", [...before, ...appended]);
		const full = await readingApiRequests("copy");

		const beforeBytes = Buffer.byteLength(`${before.join("\n")}\n`);
		const appendedBytes = Buffer.byteLength(`${appended.join("\n")}\n`);
		const grownLog =
		{
			requests:
			{
				"request-alice-100": requestSummary,
				"request-alice-200":
				{
					...requestSummary,
					id: "request-alice-200",
					shapeHash: "shape-alice-200",
					toolChanges:
					{
						added: ["Write"],
						removed: ["Read"],
					},
				},
			},
			shapes:
			{
				"shape-alice-100": shapeSummary,
				"shape-alice-200":
				{
					...shapeSummary,
					shapeHash: "shape-alice-200",
					tools: ["Write"],
				},
			},
		};
		expect(
			{
				first,
				grown,
				full,
			},
		).toStrictEqual(
			{
				first:
				{
					log:
					{
						requests:
						{
							"request-alice-100": requestSummary,
						},
						shapes:
						{
							"shape-alice-100": shapeSummary,
						},
					},
					bytesRead: beforeBytes,
				},
				grown:
				{
					log: grownLog,
					bytesRead: SIGNATURE_BYTES + appendedBytes,
				},
				full:
				{
					log: grownLog,
					bytesRead: beforeBytes + appendedBytes,
				},
			},
		);
	});

	it("serves an empty log for a session that logged no requests", async () =>
	{
		seedSession("old", [
			JSON.stringify(
				{
					type: "user",
					message:
					{
						role: "user",
						content: "hi",
					},
				},
			),
		]);
		expect(await getApiRequests("old")).toStrictEqual(
			{
				requests: {},
				shapes: {},
			},
		);
	});

	it("serves an empty log for an unknown session or a deleted transcript", async () =>
	{
		indexSession("deleted");
		expect(await getApiRequests("deleted")).toStrictEqual(
			{
				requests: {},
				shapes: {},
			},
		);
		expect(await getApiRequests("missing")).toStrictEqual(
			{
				requests: {},
				shapes: {},
			},
		);
	});

	it("throws a read error other than a missing transcript", async () =>
	{
		mkdirSync(transcriptPath("unreadable"));
		indexSession("unreadable");
		await expect(getApiRequests("unreadable")).rejects.toThrow("EISDIR");
	});
});
