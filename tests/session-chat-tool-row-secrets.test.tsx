// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
import {fakeSettings} from "./helpers/fake-settings";

vi.mock("../src/components/settings-context", () => (
{
	useSettings: () =>
		fakeSettings(
			{
				codeThemeDark: "github-dark",
			},
		),
}));
vi.mock("../src/lib/hmr-persist", () => (
{
	hmrPersist: <T,>(_key: string, initialize: () => T): T => initialize(),
}));
vi.mock("../src/hooks/use-claude-events", () => (
{
	useClaudeEvents: () => (
	{
		failedTools: new Map(),
	}),
}));

class FakeResizeObserver
{
	observe()
	{
	}
	unobserve()
	{
	}
	disconnect()
	{
	}
}

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal("innerHeight", 4000);
	vi.stubGlobal("requestAnimationFrame", () => 0);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const prompt =
{
	type: "user",
	uuid: "u-prompt",
	message:
	{
		role: "user",
		content: "Fabricated request",
	},
};

interface Call
{
	id: string;
	name: string;
	input: Record<string, unknown>;
	result?: string;
	isError?: boolean;
	/** No result yet: the call is still running. */
	pending?: true;
}

/** One assistant message making every call, then each call's result. */
function turn(calls: Call[]): unknown[]
{
	return [
		prompt,
		{
			type: "assistant",
			uuid: "a1",
			message:
			{
				id: "msg-1",
				role: "assistant",
				content: calls.map(({id, name, input}) => (
				{
					type: "tool_use",
					id,
					name,
					input,
				})),
			},
		},
		...calls
			.filter((call) => call.pending !== true)
			.map(({id, result, isError}) => (
			{
				type: "user",
				uuid: `r-${id}`,
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: id,
							content: result ?? "ok",
							...(isError === true
								?
									{
										is_error: true,
									}
								: {}),
						},
					],
				},
			})),
	];
}

function draw(calls: Call[]): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(turn(calls));
	return render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			transcriptMode="normal"
			showTools
			showThinking={false}
			shouldScrollToEnd={false}
		/>,
	).container;
}

function headers(container: HTMLElement): (string | null)[]
{
	return [...container.querySelectorAll('[data-tool-row] > [role="button"], [data-tool-row] > button')].map(
		(row) => row.textContent,
	);
}

/** Obviously fake: a GitHub-token-shaped run of A's. */
const FAKE_GH = `ghp_${"A".repeat(36)}`;
/** A right-to-left override and a zero-width space, which upstream's Iv strips from tool labels. */
const CONTROLS = "\u202E\u200B";

describe("tool row labels mask secrets (upstream Iv)", () =>
{
	it("masks a Bash command preview and strips its display controls", () =>
	{
		const container = draw([
			{
				id: "b1",
				name: "Bash",
				input:
				{
					command: `git push https://${FAKE_GH}@example.invalid/r${CONTROLS}.git`,
				},
			},
		]);
		expect(headers(container)).toStrictEqual([
			"git push https://ghp_AAAA••••••••••••••••••••••••••••••••@example.invalid/r.git",
		]);
	});

	it("masks a tool's meta param", () =>
	{
		const container = draw([
			{
				id: "g1",
				name: "Grep",
				input:
				{
					pattern: `token=${FAKE_GH}${CONTROLS}`,
				},
			},
		]);
		expect(headers(container)).toStrictEqual(["Searchedtoken=ghp_AAAA••••••••••••••••••••••••••••••••"]);
	});

	it("masks a pending call's running label", () =>
	{
		const container = draw([
			{
				id: "b1",
				name: "Bash",
				input:
				{
					command: "true",
					description: `Check ${FAKE_GH}${CONTROLS}`,
				},
				pending: true,
			},
		]);
		expect(headers(container)).toStrictEqual(["Checking ghp_AAAA••••••••••••••••••••••••••••••••running"]);
	});

	it("masks the group header's running label", () =>
	{
		const container = draw([
			{
				id: "r1",
				name: "Read",
				input:
				{
					file_path: "/repo/a.ts",
				},
				result: "1\tx",
			},
			{
				id: "b1",
				name: "Bash",
				input:
				{
					command: "true",
					description: `Check ${FAKE_GH}${CONTROLS}`,
				},
				pending: true,
			},
		]);
		const summary = container.querySelector("[data-cds-row-toggle]")?.textContent ?? null;
		expect(summary).toBe("Checking ghp_AAAA••••••••••••••••••••••••••••••••running");
	});
});

describe("settled group header masks the file subject (upstream live 2026-11-23)", () =>
{
	function settled(path: string): HTMLElement
	{
		return draw([
			{
				id: "b1",
				name: "Bash",
				input:
				{
					command: "true",
				},
			},
			{
				id: "r1",
				name: "Read",
				input:
				{
					file_path: path,
				},
				result: "1\tx",
			},
		]);
	}
	function texts(container: HTMLElement)
	{
		return {
			row: container.querySelector("[data-turn-status] [data-cds-row]")?.textContent ?? null,
			label: container.querySelector("[data-cds-row-toggle]")?.textContent ?? null,
			announcement: container.querySelector('[data-turn-status] [role="status"]')?.textContent ?? null,
			titles: [...container.querySelectorAll("[data-turn-status] [title]")].map((el) => el.getAttribute("title")),
		};
	}
	const MASKED_GH = `ghp_AAAA${"\u2022".repeat(32)}`;

	it("masks a secret in the linked file's name and hover path", () =>
	{
		const container = settled(`/tmp/t/${FAKE_GH}.txt`);
		expect(texts(container)).toStrictEqual(
			{
				row: `Ran a command, read${MASKED_GH}.txt`,
				label: "",
				announcement: `Ran a command, read ${MASKED_GH}.txt`,
				titles: [`/tmp/t/${MASKED_GH}.txt`, `/tmp/t/${MASKED_GH}.txt`],
			},
		);
	});

	it("masks a secret in an unlinked file's phrase and drops the link only for the path's display controls", () =>
	{
		const name = `${FAKE_GH}${CONTROLS}.txt`;
		const masked = `${MASKED_GH}${CONTROLS}.txt`;
		const container = settled(`/repo/${name}`);
		expect(texts(container)).toStrictEqual(
			{
				row: `Ran a command, read ${masked}`,
				label: `Ran a command, read ${masked}`,
				announcement: `Ran a command, read ${masked}`,
				titles: [],
			},
		);
	});

	it("keeps the file link and masks the hover path when a secret sits in the file's directory", () =>
	{
		const container = settled(`/repo/${FAKE_GH}/a.ts`);
		expect(texts(container)).toStrictEqual(
			{
				row: "Ran a command, reada.ts",
				label: "",
				announcement: "Ran a command, read a.ts",
				titles: [`/repo/${MASKED_GH}/a.ts`, `/repo/${MASKED_GH}/a.ts`],
			},
		);
	});

	it("keeps a clean trailing file as a linked meta", () =>
	{
		const container = settled("/repo/a.ts");
		expect(texts(container)).toStrictEqual(
			{
				row: "Ran a command, reada.ts",
				label: "",
				announcement: "Ran a command, read a.ts",
				titles: ["/repo/a.ts", "/repo/a.ts"],
			},
		);
	});
});

describe("lone tool row masks the hover path", () =>
{
	it("masks a secret in a lone Read row's folder name but keeps the file name", () =>
	{
		const container = draw([
			{
				id: "r1",
				name: "Read",
				input:
				{
					file_path: `/repo/${FAKE_GH}/a.ts`,
				},
				result: "1\tx",
			},
		]);
		expect(
			[...container.querySelectorAll("[data-tool-row] [title]")].map((el) => el.getAttribute("title")),
		).toStrictEqual([`/repo/ghp_AAAA${"•".repeat(32)}/a.ts`]);
	});
});
