import {describe, expect, it, vi} from "vite-plus/test";
import type {HerdrResult} from "../src/lib/herdr/client";
import {handleHerdrLaunch, type HerdrLaunchDependencies} from "../src/lib/herdr/launch";
import type {HerdrRequester} from "../src/lib/herdr/panes";
import {rejectCrossSite} from "../src/lib/same-origin-guard";
import {strictHerdr} from "./helpers/strict-herdr";

function request(body: unknown, headers?: HeadersInit): Request
{
	const requestHeaders = new Headers(headers);
	requestHeaders.set("Content-Type", "application/json");
	return new Request(
		"http://127.0.0.1:7526/api/herdr/launch",
		{
			method: "POST",
			headers: requestHeaders,
			body: JSON.stringify(body),
		},
	);
}

async function describeResponse(response: Response): Promise<
{
	body: unknown;
	status: number;
}>
{
	return {
		body: await response.json(),
		status: response.status,
	};
}

const layoutApplied =
{
	type: "layout_apply",
	layout:
	{
		workspace_id: "w100",
		tab_id: "w100:t100",
		zoomed: false,
		focused_pane_id: "w100:p100",
		root:
		{
			type: "pane",
			pane_id: "w100:p100",
			cwd: "/Users/alice/project",
		},
	},
};

/** The login shell runs its arguments as one command, then becomes the prompt the user is left at. */
const SHELL_WRAPPER = ["/bin/test-shell", "-lic", 'trap : INT; "$@"; exec "$0" -l', "/bin/test-shell"];

function layoutApply(command: string[], cwd = "/Users/alice/project")
{
	return {
		id: "ccp:launch:test100:layout.apply",
		method: "layout.apply",
		params:
		{
			focus: false,
			root:
			{
				type: "pane",
				cwd,
				command: [...SHELL_WRAPPER, ...command],
			},
		},
	};
}

interface RecordedRequest
{
	request: object;
	socketPath: string | undefined;
}

function fakeHerdr(responses: Record<string, HerdrResult<unknown>>):
{
	requester: HerdrRequester;
	requests: RecordedRequest[];
}
{
	const requests: RecordedRequest[] = [];
	const requester: HerdrRequester = async (requestValue, _timeoutMs, socketPath) =>
	{
		requests.push(
			{
				request: requestValue,
				socketPath,
			},
		);
		const method = (
			requestValue as
			{
				method: string;
			}
		).method;
		return Promise.resolve(
			responses[method] ??
			{
				ok: false,
				code: "unexpected",
				message: method,
			},
		);
	};
	return {
		requester,
		requests,
	};
}

function dependencies(overrides: Partial<HerdrLaunchDependencies> = {}): HerdrLaunchDependencies
{
	return strictHerdr(
		{
			rejectRequest: rejectCrossSite,
			writesEnabled: () => true,
			request: async () =>
				Promise.resolve(
					{
						ok: true,
						value:
						{
							type: "ok",
						},
					},
				),
			createLaunchId: () => "test100",
			createSessionId: () => "session-test-200",
			shell: () => "/bin/test-shell",
			homeDir: () => "/Users/alice",
			isDirectory: async () => Promise.resolve(true),
			launchServer: () => (
			{
				session: null,
				socketPath: "/tmp/test/default/herdr.sock",
			}),
			...overrides,
		},
	);
}

const trickyPrompt = `it's "quoted" $(rm -rf ~) \`id\`\nsecond line`;

describe("herdr launch write handler", () =>
{
	it("returns 403 before parsing when writes are disabled", async () =>
	{
		const sendRequest = vi.fn<HerdrRequester>();

		const response = await handleHerdrLaunch(
			request(
				{
					cwd: "/Users/alice/project",
				},
			),
			dependencies(
				{
					writesEnabled: () => false,
					request: sendRequest,
				},
			),
		);

		expect(
			{
				response: await describeResponse(response),
				calls: sendRequest.mock.calls,
			},
		).toStrictEqual(
			{
				response:
				{
					body:
					{
						error: "herdr writes are disabled",
					},
					status: 403,
				},
				calls: [],
			},
		);
	});

	it("rejects cross-site requests before checking the feature flag", async () =>
	{
		const calls: string[] = [];

		const response = await handleHerdrLaunch(
			request(
				{
					cwd: "/Users/alice/project",
				},
				{
					Origin: "https://attacker.example.com",
					"Sec-Fetch-Site": "cross-site",
				},
			),
			dependencies(
				{
					rejectRequest: (candidate) =>
					{
						calls.push("guard");
						return rejectCrossSite(candidate);
					},
					writesEnabled: () =>
					{
						calls.push("feature");
						return true;
					},
				},
			),
		);

		expect(
			{
				response: await describeResponse(response),
				calls,
			},
		).toStrictEqual(
			{
				response:
				{
					body:
					{
						error: "Forbidden",
					},
					status: 403,
				},
				calls: ["guard"],
			},
		);
	});

	it.each([
		{
			name: "relative cwd",
			body:
			{
				cwd: "project",
			},
		},
		{
			name: "empty prompt",
			body:
			{
				cwd: "/Users/alice/project",
				prompt: "",
			},
		},
		{
			name: "unknown field",
			body:
			{
				cwd: "/Users/alice/project",
				shell: "zsh",
			},
		},
		{
			name: "unsupported claude argument",
			body:
			{
				cwd: "/Users/alice/project",
				args: ["--dangerously-skip-permissions"],
			},
		},
		{
			name: "fork without resume",
			body:
			{
				cwd: "/Users/alice/project",
				args: ["--fork-session"],
			},
		},
	])("returns 400 without contacting herdr for $name", async ({body}) =>
	{
		const sendRequest = vi.fn<HerdrRequester>();

		const response = await handleHerdrLaunch(
			request(body),
			dependencies(
				{
					request: sendRequest,
				},
			),
		);

		expect(
			{
				status: response.status,
				calls: sendRequest.mock.calls,
			},
		).toStrictEqual(
			{
				status: 400,
				calls: [],
			},
		);
	});

	it.each([
		{
			name: "a fork with a multi-line prompt",
			body:
			{
				cwd: "/Users/alice/project",
				prompt: trickyPrompt,
				args: ["--resume", "session-test-100", "--fork-session", "--model", "opus"],
			},
			sessionId: "session-test-200",
			sent: layoutApply([
				"claude",
				"--resume",
				"session-test-100",
				"--fork-session",
				"--model",
				"opus",
				"--session-id",
				"session-test-200",
				trickyPrompt,
			]),
		},
		{
			name: "a plain resume, which keeps its session id",
			body:
			{
				cwd: "/Users/alice/project",
				args: ["--resume", "session-test-100"],
			},
			sessionId: "session-test-100",
			sent: layoutApply(["claude", "--resume", "session-test-100"]),
		},
		{
			name: "a prompt that starts with a dash",
			body:
			{
				cwd: "/Users/alice/project",
				prompt: "- first item",
			},
			sessionId: "session-test-200",
			sent: layoutApply(["claude", "--session-id", "session-test-200", "--", "- first item"]),
		},
		{
			name: "a valueless --worktree",
			body:
			{
				cwd: "/Users/alice/project",
				prompt: "hello",
				args: ["--model", "opus", "--worktree"],
			},
			sessionId: "session-test-200",
			sent: layoutApply([
				"claude",
				"--model",
				"opus",
				"--worktree",
				"--session-id",
				"session-test-200",
				"hello ",
			]),
		},
		{
			name: "no directory, in the home directory",
			body: {},
			sessionId: "session-test-200",
			sent: layoutApply(["claude", "--session-id", "session-test-200"], "/Users/alice"),
		},
	])("runs claude as the new tab's own command in one request: $name", async ({body, sessionId, sent}) =>
	{
		const herdr = fakeHerdr(
			{
				"layout.apply":
				{
					ok: true,
					value: layoutApplied,
				},
			},
		);

		const response = await handleHerdrLaunch(
			request(body),
			dependencies(
				{
					request: herdr.requester,
				},
			),
		);

		expect(
			{
				response: await describeResponse(response),
				requests: herdr.requests,
			},
		).toStrictEqual(
			{
				response:
				{
					body:
					{
						ok: true,
						tabId: "w100:t100",
						paneId: "w100:p100",
						sessionId,
					},
					status: 200,
				},
				requests: [
					{
						request: sent,
						socketPath: "/tmp/test/default/herdr.sock",
					},
				],
			},
		);
	});

	it.each([
		{
			name: "herdr's own failure",
			result:
			{
				ok: false as const,
				code: "layout_apply_failed",
				message: "Fabricated spawn failure",
			},
			body:
			{
				error: "Fabricated spawn failure",
				code: "layout_apply_failed",
			},
		},
		{
			name: "an unrecognized layout.apply result",
			result:
			{
				ok: true as const,
				value:
				{
					type: "ok",
				},
			},
			body:
			{
				error: "herdr returned an invalid layout.apply result",
				code: "bad-response",
			},
		},
	])("returns 502 with the reason and code for $name", async ({result, body}) =>
	{
		const herdr = fakeHerdr(
			{
				"layout.apply": result,
			},
		);

		const response = await handleHerdrLaunch(
			request(
				{
					cwd: "/Users/alice/project",
					prompt: "hello",
				},
			),
			dependencies(
				{
					request: herdr.requester,
				},
			),
		);

		expect(
			{
				response: await describeResponse(response),
				requestCount: herdr.requests.length,
			},
		).toStrictEqual(
			{
				response:
				{
					body,
					status: 502,
				},
				requestCount: 1,
			},
		);
	});

	it.each([
		{
			name: "the requested folder",
			body:
			{
				cwd: "/Users/alice/missing",
			},
			missing: "/Users/alice/missing",
		},
		{
			name: "the home folder",
			body: {},
			missing: "/Users/alice",
		},
	])("returns 400 without contacting herdr when $name does not exist", async ({body, missing}) =>
	{
		const herdr = fakeHerdr({});

		const response = await handleHerdrLaunch(
			request(body),
			dependencies(
				{
					request: herdr.requester,
					isDirectory: async (path) => Promise.resolve(path !== missing),
				},
			),
		);

		expect(
			{
				response: await describeResponse(response),
				requests: herdr.requests,
			},
		).toStrictEqual(
			{
				response:
				{
					body:
					{
						error: `Folder does not exist: ${missing}`,
						code: "folder-not-found",
					},
					status: 400,
				},
				requests: [],
			},
		);
	});

	it("launches into the chosen named herdr server and answers with that server's qualified ids", async () =>
	{
		const herdr = fakeHerdr(
			{
				"layout.apply":
				{
					ok: true,
					value: layoutApplied,
				},
			},
		);

		const response = await handleHerdrLaunch(
			request(
				{
					cwd: "/Users/alice/project",
				},
			),
			dependencies(
				{
					request: herdr.requester,
					launchServer: () => (
					{
						session: "later",
						socketPath: "/tmp/test/later/herdr.sock",
					}),
				},
			),
		);

		expect(
			{
				response: await describeResponse(response),
				socketPaths: herdr.requests.map(({socketPath}) => socketPath),
			},
		).toStrictEqual(
			{
				response:
				{
					body:
					{
						ok: true,
						tabId: "w100:t100@later",
						paneId: "w100:p100@later",
						sessionId: "session-test-200",
					},
					status: 200,
				},
				socketPaths: ["/tmp/test/later/herdr.sock"],
			},
		);
	});
});
