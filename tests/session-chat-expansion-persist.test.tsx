// @vitest-environment jsdom

import {cleanup, fireEvent, render, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubSettings();
stubClaudeEvents();

class NoopResizeObserver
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
	takeRecords(): ResizeObserverEntry[]
	{
		return [];
	}
}

globalThis.ResizeObserver = NoopResizeObserver;

afterEach(cleanup);

const USER_PROMPT =
{
	type: "user",
	uuid: "u0",
	message:
	{
		role: "user",
		content: "Search please",
	},
};

/** `count` tool calls in one assistant turn, each with its own result. */
function toolCallRecords(count: number): unknown[]
{
	const ids = Array.from(
		{
			length: count,
		},
		(_, index) => `t${index + 1}`,
	);
	return [
		{
			type: "assistant",
			uuid: "a1",
			parentUuid: "u0",
			message:
			{
				role: "assistant",
				content: ids.map((id) => (
				{
					type: "tool_use",
					id,
					name: "Grep",
					input:
					{
						pattern: `pattern-${id}`,
					},
				})),
			},
		},
		...ids.map((id) => (
		{
			type: "user",
			uuid: `r-${id}`,
			parentUuid: "a1",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: id,
						content: "1 match",
					},
				],
			},
		})),
	];
}

/** One added line, as a file's reported hunk. */
const ADDED_HUNK =
{
	oldStart: 0,
	oldLines: 0,
	newStart: 1,
	newLines: 1,
	lines: ["+example line"],
};

/** One Bash call long enough for the command frame, with its output and the two files it changed. */
function bashCallRecords(): unknown[]
{
	return [
		{
			type: "assistant",
			uuid: "a1",
			parentUuid: "u0",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t1",
						name: "Bash",
						input:
						{
							command: Array(11).fill("example-command").join("\n"),
						},
					},
				],
			},
		},
		{
			type: "user",
			uuid: "r-t1",
			parentUuid: "a1",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "t1",
						content: "example output",
					},
				],
			},
			toolUseResult:
			{
				stdout: "example output",
				stderr: "",
				interrupted: false,
				bashEditDiff:
				{
					files: ["/example/a.txt", "/example/b.txt"].map((filePath) => (
					{
						filePath,
						hunks: [ADDED_HUNK],
						created: true,
					})),
					moreFiles: 0,
				},
			},
		},
	];
}

/** One `!command` entry and the entry holding its output. */
function shellCommandRecords(uuid: string): unknown[]
{
	return [
		{
			type: "user",
			uuid,
			message:
			{
				role: "user",
				content: "<bash-input>example-command</bash-input>",
			},
		},
		{
			type: "user",
			uuid: `${uuid}-output`,
			parentUuid: uuid,
			message:
			{
				role: "user",
				content: "<bash-stdout>example output</bash-stdout><bash-stderr>example error</bash-stderr>",
			},
		},
	];
}

function chat(sessionId: string, records: unknown[])
{
	const {lines, toolResultMap} = processTranscript(records);
	return (
		<SessionChat
			sessionId={sessionId}
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries
			showTranscriptOnly
			showThinking
			shouldScrollToEnd={false}
		/>
	);
}

/** Expand the control, unmount its row by dropping the tool turn, then bring it back. */
function expandUnmountRemount(
	count: number,
	selector: string,
):
{
	before: string | null;
	after: string | null;
}
{
	const tools = [USER_PROMPT, ...toolCallRecords(count)];
	const {container, rerender} = render(chat("s1", tools));
	fireEvent.click(container.querySelector(selector)!);
	const before = container.querySelector(selector)?.getAttribute("aria-expanded") ?? null;
	rerender(chat("s1", [USER_PROMPT]));
	const unmounted = container.querySelector(selector);
	if (unmounted !== null) throw new Error("Expected the tool row to unmount.");
	rerender(chat("s1", tools));
	return {
		before,
		after: container.querySelector(selector)?.getAttribute("aria-expanded") ?? null,
	};
}

describe("SessionChat tool row expansion across remounts", () =>
{
	it("keeps a single tool row expanded after its row unmounts and remounts", () =>
	{
		expect(expandUnmountRemount(1, '[role="button"][aria-expanded]')).toStrictEqual(
			{
				before: "true",
				after: "true",
			},
		);
	});

	it("keeps a grouped tool summary expanded after its row unmounts and remounts", () =>
	{
		expect(expandUnmountRemount(2, "button[aria-expanded]:not([data-info-tip])")).toStrictEqual(
			{
				before: "true",
				after: "true",
			},
		);
	});

	it("does not carry expansion into a different session", () =>
	{
		const tools = [USER_PROMPT, ...toolCallRecords(1)];
		const {container, rerender} = render(chat("s1", tools));
		fireEvent.click(container.querySelector('[role="button"][aria-expanded]')!);
		rerender(chat("s2", tools));
		expect(container.querySelector('[role="button"][aria-expanded]')?.getAttribute("aria-expanded")).toBe("false");
	});

	it("keeps a Bash body's scroll positions after its row unmounts and remounts, within its session", async () =>
	{
		const tools = [USER_PROMPT, ...bashCallRecords()];
		const {container, rerender} = render(chat("s1", tools));
		const toggle = () => container.querySelector('[role="button"][aria-expanded]')!;
		const regions = () => [
			...container.querySelectorAll(
				'[aria-label="Command"], [data-bash-output], [data-bash-edit-file] > :last-child',
			),
		];
		const offsets = () => regions().map((region) => region.scrollTop);
		fireEvent.click(toggle());
		// The Bash renderer is a lazy chunk.
		await waitFor(() =>
		{
			expect(regions()).toHaveLength(4);
		});
		regions().forEach((region, index) =>
		{
			region.scrollTop = 120 + index;
			fireEvent.scroll(region);
		});
		rerender(chat("s1", [USER_PROMPT]));
		const unmounted = offsets();
		rerender(chat("s1", tools));
		const remounted = offsets();
		fireEvent.click(toggle());
		const collapsed = offsets();
		fireEvent.click(toggle());
		const reopened = offsets();
		rerender(chat("s2", tools));
		fireEvent.click(toggle());
		expect(
			{
				unmounted,
				remounted,
				collapsed,
				reopened,
				otherSession: offsets(),
			},
		).toStrictEqual(
			{
				unmounted: [],
				remounted: [120, 121, 122, 123],
				collapsed: [],
				reopened: [120, 121, 122, 123],
				otherSession: [0, 0, 0, 0],
			},
		);
	});

	it("keeps a !command's stdout and stderr scroll positions apart, per entry, after its row remounts", () =>
	{
		const commands = [USER_PROMPT, ...["b1", "b2"].flatMap(shellCommandRecords)];
		const {container, rerender} = render(chat("s1", commands));
		const regions = () => [...container.querySelectorAll("pre")];
		const offsets = () => regions().map((region) => region.scrollTop);
		[120, 60].forEach((top, index) =>
		{
			const region = regions()[index]!;
			region.scrollTop = top;
			fireEvent.scroll(region);
		});
		rerender(chat("s1", [USER_PROMPT]));
		const unmounted = offsets();
		rerender(chat("s1", commands));
		expect(
			{
				unmounted,
				remounted: offsets(),
			},
		).toStrictEqual(
			{
				unmounted: [],
				remounted: [120, 60, 0, 0],
			},
		);
	});
});
