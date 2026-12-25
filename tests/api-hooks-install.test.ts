import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {generateHooksConfig} from "../src/lib/hook-config";
import {Route as HooksRoute} from "../src/routes/api/hooks";
import {Route as HooksStatusRoute} from "../src/routes/api/hooks.status";

type ApiHandler = (context: {request: Request}) => Promise<Response>;

const HERDR =
{
	hooks: [
		{
			type: "command",
			command: "bash '/Users/test/.claude/hooks/herdr-agent-state.sh' session",
		},
	],
};
const CURRENT = generateHooksConfig().hooks;
const OLDER =
{
	hooks: [
		{
			type: "command",
			command: "jq -c . | curl -sX POST http://localhost:7000/api/hook || true",
		},
	],
};

let directory: string;

function settingsPath(): string
{
	return join(directory, ".claude", "settings.json");
}

async function send(
	route:
	{
		options: unknown;
	},
	method: "GET" | "POST" | "DELETE",
): Promise<
{
	status: number;
	body: unknown;
}>
{
	const {handlers} = (
		route.options as
		{
			server:
			{
				handlers: Record<string, ApiHandler>;
			};
		}
	).server;
	const response = await handlers[method]!(
		{
			request: new Request(
				"http://localhost/api/hooks",
				method === "GET"
					? {}
					:
						{
							method,
							body: "{}",
							headers:
							{
								"Content-Type": "application/json",
							},
						},
			),
		},
	);
	return {
		status: response.status,
		body: (await response.json()) as unknown,
	};
}

async function call(
	method: "POST" | "DELETE",
	raw: string,
): Promise<
{
	body: unknown;
	written: unknown;
	backup: string;
}>
{
	writeFileSync(settingsPath(), raw);
	const {status, body} = await send(HooksRoute, method);
	expect(status).toBe(200);
	return {
		body,
		written: JSON.parse(readFileSync(settingsPath(), "utf-8")) as unknown,
		backup: readFileSync(`${settingsPath()}.bak`, "utf-8"),
	};
}

beforeEach(() =>
{
	directory = mkdtempSync(join(tmpdir(), "api-hooks-install-test-"));
	mkdirSync(join(directory, ".claude"));
	vi.stubEnv("HOME", directory);
});

afterEach(() =>
{
	vi.unstubAllEnvs();
	rmSync(
		directory,
		{
			recursive: true,
			force: true,
		},
	);
});

describe("POST /api/hooks", () =>
{
	it("keeps herdr's SessionStart hook, replaces an older forwarder, removes stray worktree hooks, and backs up the file", async () =>
	{
		const raw = JSON.stringify(
			{
				model: "opus",
				hooks:
				{
					SessionStart: [HERDR],
					Stop: [OLDER],
					WorktreeCreate: [OLDER],
					WorktreeRemove: [OLDER, HERDR],
				},
			},
		);
		const result = await call("POST", raw);
		expect(result).toStrictEqual(
			{
				body:
				{
					ok: true,
					settingsPath: settingsPath(),
					backupPath: `${settingsPath()}.bak`,
				},
				written:
				{
					model: "opus",
					hooks:
					{
						...CURRENT,
						SessionStart: [HERDR, ...CURRENT["SessionStart"]!],
						WorktreeRemove: [HERDR],
					},
				},
				backup: raw,
			},
		);
	});
});

describe("DELETE /api/hooks", () =>
{
	it("also strips forwarders left under never-installed events and backs up the file", async () =>
	{
		const raw = JSON.stringify(
			{
				hooks:
				{
					WorktreeCreate: [OLDER],
					SessionStart: [HERDR, ...CURRENT["SessionStart"]!],
				},
			},
		);
		const result = await call("DELETE", raw);
		expect(result).toStrictEqual(
			{
				body:
				{
					ok: true,
					settingsPath: settingsPath(),
					backupPath: `${settingsPath()}.bak`,
				},
				written:
				{
					hooks:
					{
						SessionStart: [HERDR],
					},
				},
				backup: raw,
			},
		);
	});
});

describe("a settings.json with a byte order mark or that is not a JSON object", () =>
{
	it("installs and removes keeping the byte order mark, CRLF and other keys", async () =>
	{
		const original = '\uFEFF{\r\n  "model": "opus"\r\n}\r\n';
		writeFileSync(settingsPath(), original);
		const installed = await send(HooksRoute, "POST");
		const installedText = readFileSync(settingsPath(), "utf-8");
		const status = await send(HooksStatusRoute, "GET");
		const removed = await send(HooksRoute, "DELETE");
		expect(
			{
				installed: installed.status,
				installedText,
				status: (
					status.body as
					{
						installed: boolean;
					}
				).installed,
				removed: removed.status,
				removedText: readFileSync(settingsPath(), "utf-8"),
			},
		).toStrictEqual(
			{
				installed: 200,
				installedText: `\uFEFF${JSON.stringify(
					{
						model: "opus",
						hooks: CURRENT,
					},
					null,
					2,
				).replaceAll("\n", "\r\n")}\r\n`,
				status: true,
				removed: 200,
				removedText: original,
			},
		);
	});

	it.each([
		["{not json", "settings.json is not valid JSON"],
		["[]", "settings.json is not a JSON object"],
	])("answers 422 for %s, and writes nothing", async (raw, error) =>
	{
		writeFileSync(settingsPath(), raw);
		const refused =
		{
			status: 422,
			body:
			{
				error,
			},
		};
		expect(
			{
				install: await send(HooksRoute, "POST"),
				remove: await send(HooksRoute, "DELETE"),
				status: await send(HooksStatusRoute, "GET"),
				text: readFileSync(settingsPath(), "utf-8"),
				files: readdirSync(join(directory, ".claude")),
			},
		).toStrictEqual(
			{
				install: refused,
				remove: refused,
				status: refused,
				text: raw,
				files: ["settings.json"],
			},
		);
	});
});
