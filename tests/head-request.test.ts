import {readFileSync} from "node:fs";
import {connect} from "node:net";
import {resolve} from "node:path";
import {createServerEntry} from "@tanstack/react-start/server";
import {H3, serve} from "nitro/h3";
import {describe, expect, it, vi} from "vite-plus/test";
import {withClientHangUpLog} from "../src/lib/client-hang-up";
import {withHeadBodyCancel} from "../src/lib/head-request";
import {sseClientCount} from "../src/lib/sse-broadcast";
import {Route as EventsRoute} from "../src/routes/api/events";

type ApiHandler = (context: {request: Request}) => Response | Promise<Response>;

function resolveHeadHandler(route: unknown): ApiHandler
{
	const handlers = (
		route as
		{
			options:
			{
				server:
				{
					handlers: Record<string, ApiHandler | undefined>;
				};
			};
		}
	).options.server.handlers;
	const handler = handlers["HEAD"] ?? handlers["GET"] ?? handlers["ANY"];
	if (!handler) throw new Error("Route declares no handler reachable from HEAD");
	return handler;
}

/**
 * Stands in for a body that is only torn down when the consumer pulls it to
 * completion or cancels it — the shape of TanStack's SSR transform stream and
 * of the `/api/events` SSE stream.
 */
function neverEndingStream(onCancel: () => void): ReadableStream<Uint8Array>
{
	return new ReadableStream(
		{
			async pull()
			{
				return new Promise<void>(() => {});
			},
			cancel()
			{
				onCancel();
			},
		},
	);
}

describe("withHeadBodyCancel", () =>
{
	it("cancels a streaming HEAD body instead of leaving it open", async () =>
	{
		let cancelled = false;
		const fetchImpl = (): Response =>
			new Response(
				neverEndingStream(() =>
				{
					cancelled = true;
				}),
				{
					status: 200,
					headers:
					{
						"Content-Type": "text/html",
					},
				},
			);

		const response = await withHeadBodyCancel(fetchImpl)(
			new Request(
				"http://localhost/",
				{
					method: "HEAD",
				},
			),
		);

		expect(
			{
				body: response.body,
				cancelled,
				contentType: response.headers.get("Content-Type"),
				status: response.status,
			},
		).toStrictEqual(
			{
				body: null,
				cancelled: true,
				contentType: "text/html",
				status: 200,
			},
		);
	});

	it("passes GET responses through untouched", async () =>
	{
		const original = new Response(
			"<html></html>",
			{
				status: 200,
			},
		);

		const response = await withHeadBodyCancel(() => original)(
			new Request(
				"http://localhost/",
				{
					method: "GET",
				},
			),
		);

		expect(response).toBe(original);
		expect(await response.text()).toBe("<html></html>");
	});

	it("passes a bodiless HEAD response through untouched", async () =>
	{
		const original = new Response(
			null,
			{
				status: 405,
				headers:
				{
					Allow: "POST",
				},
			},
		);

		const response = await withHeadBodyCancel(() => original)(
			new Request(
				"http://localhost/api/capabilities",
				{
					method: "HEAD",
				},
			),
		);

		expect(response).toBe(original);
	});

	it("swallows a body whose cancel() rejects", async () =>
	{
		const fetchImpl = (): Response =>
			new Response(
				new ReadableStream(
					{
						async pull()
						{
							return new Promise<void>(() => {});
						},
						cancel()
						{
							throw new Error("cancel exploded");
						},
					},
				),
				{
					status: 200,
				},
			);

		const response = await withHeadBodyCancel(fetchImpl)(
			new Request(
				"http://localhost/",
				{
					method: "HEAD",
				},
			),
		);

		expect(
			{
				body: response.body,
				status: response.status,
			},
		).toStrictEqual(
			{
				body: null,
				status: 200,
			},
		);
	});
});

describe("HEAD /api/events", () =>
{
	it("does not leak an SSE client or its keepalive interval", async () =>
	{
		const handler = resolveHeadHandler(EventsRoute);
		const before = sseClientCount();

		const response = await withHeadBodyCancel(async (request) =>
			handler(
				{
					request,
				},
			),
		)(
			new Request(
				"http://localhost/api/events",
				{
					method: "HEAD",
				},
			),
		);

		expect(
			{
				body: response.body,
				clients: sseClientCount(),
			},
		).toStrictEqual(
			{
				body: null,
				clients: before,
			},
		);
	});
});

describe("withClientHangUpLog", () =>
{
	it("logs one line for a request whose client is gone and leaves every other error to Start's own log", async () =>
	{
		const connectionReset = (message: string): Error =>
			Object.assign(
				new Error(message),
				{
					code: "ECONNRESET",
				},
			);
		const upstreamReset = connectionReset("upstream reset");
		const bugAfterHangUp = new Error("bug after hang-up");
		let markStarted = (): void =>
		{
		};
		const untilClientLeaves = async (signal: AbortSignal): Promise<void> =>
			new Promise((resolveAborted) =>
			{
				signal.addEventListener("abort", () =>
				{
					resolveAborted();
				});
			});
		const handlers: Record<string, (request: Request) => Promise<Response>> =
		{
			"/half-body": async (request) => new Response(await request.text()),
			"/slow-page": async ({signal}) =>
			{
				await untilClientLeaves(signal);
				throw signal.reason;
			},
			"/bug-after-hang-up": async ({signal}) =>
			{
				await untilClientLeaves(signal);
				throw bugAfterHangUp;
			},
			"/upstream-reset": async () => Promise.reject(upstreamReset),
		};
		const entry = createServerEntry(
			{
				fetch: withClientHangUpLog(async (request) =>
				{
					const handler = handlers[new URL(request.url).pathname];
					if (!handler) throw new Error(`No handler for ${request.url}`);
					const response = handler(request);
					markStarted();
					return response;
				}),
			},
		);
		const logged: unknown[][] = [];
		let markLogged = (): void =>
		{
		};
		const record =
			(level: string) =>
			(...args: unknown[]): void =>
			{
				logged.push([level, ...args]);
				markLogged();
			};
		const warn = vi.spyOn(console, "warn").mockImplementation(record("warn"));
		const error = vi.spyOn(console, "error").mockImplementation(record("error"));
		const server = serve(
			new H3().all("/**", async ({req}) => entry.fetch(req)),
			{
				port: 0,
				hostname: "127.0.0.1",
				silent: true,
				gracefulShutdown: false,
			},
		);
		try
		{
			await server.ready();
			const port = Number(new URL(server.url ?? "").port);
			/** Sends `head` and `body`, hangs up once the handler is running, and waits for the line that logs it. */
			const hangUp = async (head: string, body: string): Promise<void> =>
			{
				const started = new Promise<void>((resolveStarted) =>
				{
					markStarted = resolveStarted;
				});
				const loggedOnce = new Promise<void>((resolveLogged) =>
				{
					markLogged = resolveLogged;
				});
				const socket = connect(port, "127.0.0.1");
				socket.write(`${head}\r\nHost: localhost\r\n\r\n${body}`);
				await started;
				socket.destroy();
				await loggedOnce;
			};

			await hangUp("POST /half-body?token=secret HTTP/1.1\r\nContent-Length: 100", '{"half":');
			await hangUp("GET /slow-page?token=secret HTTP/1.1", "");
			await hangUp("GET /bug-after-hang-up HTTP/1.1", "");
			const live = await fetch(`http://127.0.0.1:${port}/upstream-reset`);

			expect(
				{
					logged,
					liveStatus: live.status,
				},
			).toStrictEqual(
				{
					logged: [
						["warn", "Client hung up before its response: POST /half-body"],
						["warn", "Client hung up before its response: GET /slow-page"],
						["error", bugAfterHangUp],
						["error", upstreamReset],
					],
					liveStatus: 500,
				},
			);
		}
		finally
		{
			await server.close(true);
			warn.mockRestore();
			error.mockRestore();
		}
	});
});

describe("server entry", () =>
{
	it("routes every request through withHeadBodyCancel and withClientHangUpLog", () =>
	{
		const source = readFileSync(resolve(__dirname, "../src/server.ts"), "utf8");

		expect(source).toContain('from "./lib/head-request"');
		expect(source).toContain("withHeadBodyCancel(");
		expect(source).toContain("withClientHangUpLog(createStartHandler(defaultStreamHandler))");
	});
});
