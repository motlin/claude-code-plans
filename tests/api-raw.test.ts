import {appendFileSync, mkdtempSync, rmSync, writeFileSync, type ReadStream} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";
import {Route} from "../src/routes/api/raw";

type ApiHandler = (context: {request: Request}) => Response | Promise<Response>;

const SESSION_ID = "session-100";

const state = vi.hoisted(
	():
	{
		db: AppDb | null;
		readStreams: ReadStream[];
	} => (
	{
		db: null,
		readStreams: [],
	}),
);

vi.mock("../src/lib/db", () => (
{
	getDb: () => state.db,
}));

vi.mock("node:fs", async (importOriginal) =>
{
	const original = await importOriginal<typeof import("node:fs")>();
	return {
		...original,
		createReadStream: (...parameters: Parameters<typeof original.createReadStream>) =>
		{
			const stream = original.createReadStream(...parameters);
			state.readStreams.push(stream);
			return stream;
		},
	};
});

let fixtureDirectory: string;
let transcriptPath: string;
let db: AppDb;

async function requestRaw(method = "GET"): Promise<Response>
{
	const {handlers} = (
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
	).options.server;
	return handlers["GET"]!(
		{
			request: new Request(
				`http://localhost/api/raw?sessionId=${SESSION_ID}`,
				{
					method,
				},
			),
		},
	);
}

async function describeResponse(response: Response): Promise<
{
	body: Buffer;
	headers: Record<string, string>;
	status: number;
}>
{
	return {
		body: Buffer.from(await response.arrayBuffer()),
		headers: Object.fromEntries(response.headers),
		status: response.status,
	};
}

function downloadHeaders(sizeBytes: number): Record<string, string>
{
	return {
		"content-disposition": `attachment; filename="${SESSION_ID}.jsonl"`,
		"content-length": String(sizeBytes),
		"content-type": "application/jsonl",
	};
}

beforeEach(() =>
{
	fixtureDirectory = mkdtempSync(join(tmpdir(), "api-raw-test-"));
	transcriptPath = join(fixtureDirectory, `${SESSION_ID}.jsonl`);
	db = openTestDb();
	state.db = db;
	state.readStreams.length = 0;
	db.index
		.insert(schema.sessions)
		.values(
			{
				id: SESSION_ID,
				projectId: "test-project",
				title: "Alice's session",
				createdAt: 0,
				mtimeMs: 0,
				filePath: transcriptPath,
			},
		)
		.run();
});

afterEach(() =>
{
	db.close();
	rmSync(
		fixtureDirectory,
		{
			recursive: true,
			force: true,
		},
	);
});

describe("GET /api/raw", () =>
{
	it("streams the transcript byte for byte, up to its size when requested", async () =>
	{
		// The invalid UTF-8 byte proves the body is never decoded; the length spans several read chunks
		const content = Buffer.concat([
			Buffer.from('{"text":"héllo 🎉"}\n'),
			Buffer.from([0xff]),
			Buffer.alloc(200_000, "x"),
		]);
		writeFileSync(transcriptPath, content);

		const response = await requestRaw();
		appendFileSync(transcriptPath, "appended after the request\n");

		expect(await describeResponse(response)).toStrictEqual(
			{
				body: content,
				headers: downloadHeaders(content.length),
				status: 200,
			},
		);
	});

	it("serves an empty transcript", async () =>
	{
		writeFileSync(transcriptPath, "");

		expect(await describeResponse(await requestRaw())).toStrictEqual(
			{
				body: Buffer.alloc(0),
				headers: downloadHeaders(0),
				status: 200,
			},
		);
	});

	it("answers HEAD with the headers without opening the file", async () =>
	{
		writeFileSync(transcriptPath, "{}\n");

		expect(await describeResponse(await requestRaw("HEAD"))).toStrictEqual(
			{
				body: Buffer.alloc(0),
				headers: downloadHeaders(3),
				status: 200,
			},
		);
		expect(state.readStreams).toStrictEqual([]);
	});

	it("closes the file when the client cancels", async () =>
	{
		writeFileSync(transcriptPath, Buffer.alloc(1_000_000, "x"));

		const response = await requestRaw();
		expect(state.readStreams).toHaveLength(1);
		const [readStream] = state.readStreams;
		const closed = new Promise<void>((resolve) =>
		{
			readStream!.once("close", resolve);
		});
		await response.body!.cancel();
		await closed;

		expect(readStream!.closed).toBe(true);
	});

	it("404s a transcript missing on disk", async () =>
	{
		expect(await describeResponse(await requestRaw())).toStrictEqual(
			{
				body: Buffer.from("File not found"),
				headers:
				{
					"content-type": "text/plain;charset=UTF-8",
				},
				status: 404,
			},
		);
	});
});
