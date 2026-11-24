import {describe, expect, it} from "vite-plus/test";
import {renderToStaticMarkup} from "react-dom/server";
import {SystemBanner} from "../src/components/system-banner";
import type {ProcessedLine} from "../src/lib/transcript";

type SystemLine = Extract<
	ProcessedLine,
	{
		type: "system";
	}
>;

function renderBanner(line: SystemLine): string
{
	return renderToStaticMarkup(<SystemBanner line={line} />);
}

/** The class list of the banner's outermost element. */
function rootClassName(html: string): string | null
{
	return /^<[a-z]+ class="([^"]*)"/.exec(html)?.[1] ?? null;
}

const STATUS_CLASS = "flex items-center gap-1.5 min-w-0 text-footnote text-t6 select-none";

describe("SystemBanner", () =>
{
	it("renders compact_boundary with token stats", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "compact_boundary",
				content: "Conversation compacted",
				compactMetadata:
				{
					trigger: "auto",
					preTokens: 261187,
					postTokens: 10827,
					durationMs: 48788,
					preCompactOrganizations: [
						"ebd7baee-3a2c-46e1-af14-6a59738c0e21",
						"0f6b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d",
					],
					preCompactOrganizationsCoverStart: false,
				},
				lineIndex: 0,
			},
		);
		expect(html).toContain("2 organizations (not since start)");
		expect(html).toContain("Compacted session · saved 250.4K tokens");
		expect(html).not.toContain("Conversation compacted");
		expect(html).toContain("auto");
		expect(html).toContain("261.2k");
		expect(html).toContain("10.8k");
		expect(html).toContain("48.8s");
	});

	it("renders compact_boundary preserved segment and message counts", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "compact_boundary",
				content: "Conversation compacted",
				compactMetadata:
				{
					trigger: "manual",
					preTokens: 180000,
					postTokens: 9000,
					preCompactOrganizations: ["ebd7baee-3a2c-46e1-af14-6a59738c0e21"],
					preCompactOrganizationsCoverStart: true,
					preservedSegment:
					{
						headUuid: "11111111-aaaa-4bbb-8ccc-dddddddddddd",
						anchorUuid: "22222222-eeee-4fff-8000-111111111111",
						tailUuid: "33333333-2222-4333-8444-555555555555",
					},
					preservedMessages:
					{
						anchorUuid: "22222222-eeee-4fff-8000-111111111111",
						uuids: ["22222222-eeee-4fff-8000-111111111111", "33333333-2222-4333-8444-555555555555"],
						allUuids: [
							"00000000-0000-4000-8000-000000000000",
							"11111111-aaaa-4bbb-8ccc-dddddddddddd",
							"22222222-eeee-4fff-8000-111111111111",
							"33333333-2222-4333-8444-555555555555",
						],
					},
				},
				lineIndex: 0,
			},
		);
		expect(html).toContain("2/4 messages preserved · 1 organization since start");
		expect(html).toContain("head 11111111");
		expect(html).toContain("anchor 22222222");
		expect(html).toContain("tail 33333333");
	});

	it("renders stop_hook_summary with error and blocked chips", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "stop_hook_summary",
				hookCount: 7,
				hookErrors: ["boom"],
				preventedContinuation: true,
				lineIndex: 0,
			},
		);
		expect(html).toContain("7 stop hooks ran");
		expect(html).toContain("1 error");
		expect(html).toContain("blocked continuation");
		expect(html).not.toContain("failed");
	});

	it("marks which stop_hook_summary errors came from failed hooks", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "stop_hook_summary",
				hookCount: 4,
				hookErrors: ["blocked", "crashed", "timed out"],
				failedHookErrorIndexes: [1, 2],
				lineIndex: 0,
			},
		);
		expect(html).toContain("3 errors");
		expect(html).toContain("2 from failed hooks");
	});

	it("renders clean stop_hook_summary without error chips", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "stop_hook_summary",
				hookCount: 3,
				hookErrors: [],
				lineIndex: 0,
			},
		);
		expect(html).toContain("3 stop hooks ran");
		expect(html).not.toContain("error");
		expect(html).not.toContain("blocked continuation");
	});

	it("renders api_error with formatted headline and retry chips", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "api_error",
				error:
				{
					message: "Connection error.",
					formatted: "Unable to connect to API (ConnectionRefused)",
				},
				retryAttempt: 2,
				retryInMs: 4000,
				maxRetries: 10,
				lineIndex: 0,
			},
		);
		expect(html).toContain("Unable to connect to API (ConnectionRefused)");
		expect(html).toContain("retry 2/10");
		expect(html).toContain("in 4.0s");
	});

	it("renders turn_duration with pending background agents", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "turn_duration",
				durationMs: 46391,
				pendingBackgroundAgentCount: 2,
				lineIndex: 0,
			},
		);
		expect(html).toContain("Turn took 46.4s");
		expect(html).toContain("2 background agents pending");
	});
});

describe("SystemBanner scheduled fires and local commands", () =>
{
	it("renders scheduled_task_fire with its cron, kind, no-op streak, and prompt", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "scheduled_task_fire",
				content: "Running scheduled task (Sep 14 9:19am)",
				taskId: "e283ee16",
				cron: "*/1 * * * *",
				prompt: "Check the kalshi web dev server",
				taskKind: "loop",
				cronKind: "loop",
				noOpStreak: 3,
				lineIndex: 0,
			},
		);
		const text = html
			.replace(/<[^>]+>/g, "|")
			.split("|")
			.filter((part) => part.trim() !== "");
		expect(text).toStrictEqual([
			"Running scheduled task (Sep 14 9:19am)",
			"*/1 * * * *",
			"loop",
			"3 quiet fires",
			"Check the kalshi web dev server",
		]);
		expect(html).toContain('title="task e283ee16"');
	});

	it("falls back to a generic label for a bare scheduled_task_fire", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "scheduled_task_fire",
				lineIndex: 0,
			},
		);
		const text = html
			.replace(/<[^>]+>/g, "|")
			.split("|")
			.filter((part) => part.trim() !== "");
		expect(text).toStrictEqual(["Scheduled task fired"]);
	});

	it("renders bridge_status as a Remote Control link to the claude.ai session", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "bridge_status",
				content: "/remote-control is active. Code in CLI or at https://claude.ai/code/session_01",
				url: "https://claude.ai/code/session_01",
				lineIndex: 0,
			},
		);
		expect(html).toContain("Remote Control connected");
		expect(html).toContain('<a href="https://claude.ai/code/session_01" target="_blank" rel="noopener noreferrer"');
		expect(html).toContain(">Open in claude.ai</a>");
	});

	it("renders bridge_status without a url as its content", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "bridge_status",
				content: "Remote Control disconnected",
				lineIndex: 0,
			},
		);
		expect(html).toContain("Remote Control disconnected");
		expect(html).not.toContain("<a ");
	});

	it("renders model_refusal_no_fallback with its category, explanation and original model", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "model_refusal_no_fallback",
				content: "",
				originalModel: "claude-sonnet-5-5",
				requestId: "req_011CgFaXu4vBJjAD4zM5mZ3W",
				apiRefusalCategory: "cyber",
				apiRefusalExplanation: "This request triggered restrictions on violative cyber content.",
				lineIndex: 0,
			},
		);
		const text = html
			.replace(/<[^>]+>/g, "|")
			.split("|")
			.filter((part) => part.trim() !== "");
		expect(text).toStrictEqual([
			"Request refused",
			"cyber",
			"claude-sonnet-5-5",
			"This request triggered restrictions on violative cyber content.",
		]);
		expect(html).toContain('title="req_011CgFaXu4vBJjAD4zM5mZ3W"');
	});

	it("renders model_refusal_no_fallback without a category or explanation as the bare headline", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "model_refusal_no_fallback",
				content: "",
				lineIndex: 0,
			},
		);
		const text = html
			.replace(/<[^>]+>/g, "|")
			.split("|")
			.filter((part) => part.trim() !== "");
		expect(text).toStrictEqual(["Request refused"]);
	});

	it("renders local_command with the slash command and its output", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "local_command",
				content: "<local-command-stdout>Session renamed to: daily</local-command-stdout>",
				commandRun:
				{
					command: "rename",
					args: "daily",
				},
				lineIndex: 0,
			},
		);
		const text = html
			.replace(/<[^>]+>/g, "|")
			.split("|")
			.filter((part) => part.trim() !== "");
		expect(text).toStrictEqual(["/rename daily", "Session renamed to: daily"]);
	});

	it("renders local_command with empty output as just the command", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "local_command",
				content: "<local-command-stdout></local-command-stdout>",
				commandRun:
				{
					command: "remote-control",
					args: "",
				},
				lineIndex: 0,
			},
		);
		const text = html
			.replace(/<[^>]+>/g, "|")
			.split("|")
			.filter((part) => part.trim() !== "");
		expect(text).toStrictEqual(["/remote-control"]);
	});
});

describe("SystemBanner variants", () =>
{
	it("draws single-line informational subtypes as borderless status lines", () =>
	{
		const compact = renderBanner(
			{
				type: "system",
				subtype: "compact_boundary",
				content: "Conversation compacted",
				lineIndex: 0,
			},
		);
		const apiError = renderBanner(
			{
				type: "system",
				subtype: "api_error",
				error: "Overloaded",
				lineIndex: 0,
			},
		);
		const turnDuration = renderBanner(
			{
				type: "system",
				subtype: "turn_duration",
				durationMs: 1000,
				lineIndex: 0,
			},
		);

		expect(
			{
				compactBoundary: rootClassName(compact),
				apiError: rootClassName(apiError),
				turnDuration: rootClassName(turnDuration),
			},
		).toStrictEqual(
			{
				compactBoundary: STATUS_CLASS,
				apiError: STATUS_CLASS,
				turnDuration: STATUS_CLASS,
			},
		);
	});

	it("keeps the bordered pill for the subtype with expandable children", () =>
	{
		const html = renderBanner(
			{
				type: "system",
				subtype: "stop_hook_summary",
				hookCount: 2,
				hookErrors: ["boom"],
				lineIndex: 0,
			},
		);

		expect(rootClassName(html)).toStrictEqual(
			"flex flex-wrap items-center gap-2 py-1.5 px-3 text-xs text-t6 bg-surface-1 rounded-md border border-subtle",
		);
	});

	it("drops the icon from status lines and keeps it on pills", () =>
	{
		const status = renderBanner(
			{
				type: "system",
				subtype: "turn_duration",
				durationMs: 1000,
				lineIndex: 0,
			},
		);
		const pill = renderBanner(
			{
				type: "system",
				subtype: "stop_hook_summary",
				hookCount: 1,
				lineIndex: 0,
			},
		);

		expect(
			{
				status: status.includes("<svg"),
				pill: pill.includes("<svg"),
			},
		).toStrictEqual(
			{
				status: false,
				pill: true,
			},
		);
	});
});
