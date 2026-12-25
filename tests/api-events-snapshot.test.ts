import {describe, expect, it, onTestFinished, vi} from "vite-plus/test";
import {sharedJsonlOffsets} from "../src/lib/jsonl-append-reader";
import {sseClientCount} from "../src/lib/sse-broadcast";
import {Route as EventsRoute} from "../src/routes/api/events";

type ApiHandler = (context: {request: Request}) => Response | Promise<Response>;

const handler = (
	EventsRoute as unknown as
	{
		options:
		{
			server:
			{
				handlers: Record<string, ApiHandler>;
			};
		};
	}
).options.server.handlers["GET"]!;

describe("GET /api/events?snapshot", () =>
{
	it("answers with the events a fresh stream sends on connect, as JSON, without joining the stream", async () =>
	{
		const before = sseClientCount();
		vi.stubGlobal("__CCB_BUILD_SHA__", "abc1234");
		sharedJsonlOffsets.set("/Users/alice/.claude/projects/-app/session-100.jsonl", 100);
		onTestFinished(() =>
		{
			sharedJsonlOffsets.clear();
		});

		const response = await handler(
			{
				request: new Request("http://localhost/api/events?snapshot"),
			},
		);

		expect(
			{
				contentType: response.headers.get("Content-Type"),
				body: await response.json(),
				clients: sseClientCount(),
			},
		).toStrictEqual(
			{
				contentType: "application/json",
				body: [
					{
						type: "server:build",
						data: '{"buildSha":"abc1234"}',
					},
					{
						type: "subagents:snapshot",
						data: '{"subagents":[]}',
					},
					{
						type: "session:transcript-tails",
						data: '{"tails":[{"sessionId":"session-100","byteOffset":100}]}',
					},
				],
				clients: before,
			},
		);
	});
});
