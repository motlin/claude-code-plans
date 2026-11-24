// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	type BackgroundTasksOpener,
	BackgroundTasksOpenerProvider,
} from "../src/components/background-tasks-opener-context";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";

vi.mock("../src/components/settings-context", () => (
{
	useSettings: () => (
	{
		settings:
		{
			showDebug: false,
			codeThemeLight: "claude-light",
			codeThemeDark: "github-dark",
		},
	}),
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
	takeRecords()
	{
		return [];
	}
}

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal("requestAnimationFrame", () => 0);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	vi.stubGlobal("innerHeight", 10_000);
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollIntoView",
		{
			configurable: true,
			value: vi.fn<HTMLElement["scrollIntoView"]>(),
		},
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

function renderRecords(records: unknown[], opener: BackgroundTasksOpener | null = null): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records);
	const chat = (
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries={true}
			showTranscriptOnly={true}
			shouldScrollToEnd={false}
			transcriptMode="normal"
		/>
	);
	return render(
		opener === null ? chat : <BackgroundTasksOpenerProvider value={opener}>{chat}</BackgroundTasksOpenerProvider>,
	).container;
}

const reply =
{
	type: "assistant",
	uuid: "assistant-1",
	timestamp: "2026-10-11T14:47:24.000Z",
	message:
	{
		role: "assistant",
		content: [
			{
				type: "text",
				text: "Waiting on the teammate.",
			},
		],
	},
};

function notification(toolUseId: string, status: string, summary: string): string
{
	return `<task-notification>\n<task-id>b5auh1l9v</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<output-file>/tmp/tasks/b5auh1l9v.output</output-file>\n<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>`;
}

function enqueue(content: string): unknown
{
	return {
		type: "queue-operation",
		operation: "enqueue",
		timestamp: "2026-10-11T14:56:15.767Z",
		sessionId: "test-session",
		content,
	};
}

const dequeue =
{
	type: "queue-operation",
	operation: "dequeue",
	timestamp: "2026-10-11T14:56:15.770Z",
	sessionId: "test-session",
};

function taskEventRows(container: HTMLElement): string[]
{
	return Array.from(container.querySelectorAll("[data-task-event-row]"), (row) => row.textContent);
}

describe("undelivered background-task notifications", () =>
{
	it("draws one notification the queue never delivered as its own row, labelled by its kind and status", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(
				notification(
					"toolu_elsewhere2",
					"killed",
					'Background command "Wait for test-branch to finish" was stopped',
				),
			),
		]);

		expect(taskEventRows(container)).toStrictEqual(["Background command stopped· Wait for test-branch to finish"]);
	});

	it("collapses two or more undelivered notifications in one slot into upstream's single summary row", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(
				notification(
					"toolu_elsewhere1",
					"completed",
					'Background command "Wait for test-branch runs to finish" completed (exit code 0)',
				),
			),
			enqueue(
				notification(
					"toolu_elsewhere2",
					"killed",
					'Background command "Wait for test-branch to finish" was stopped',
				),
			),
		]);

		expect(taskEventRows(container)).toStrictEqual(["1 background command completed, 1 stopped"]);
	});

	it("keeps one summary row when only a hidden line sits between two undelivered notifications, as upstream walks rendered items", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(
				notification("toolu_elsewhere1", "completed", 'Background command "First" completed (exit code 0)'),
			),
			{
				type: "user",
				uuid: "meta-1",
				isMeta: true,
				timestamp: "2026-10-11T14:56:16.000Z",
				message:
				{
					role: "user",
					content: "Caveat: hidden meta context",
				},
			},
			enqueue(
				notification("toolu_elsewhere2", "completed", 'Background command "Second" completed (exit code 0)'),
			),
		]);

		expect(
			{
				rows: taskEventRows(container),
				metaShown: container.textContent.includes("hidden meta context"),
			},
		).toStrictEqual(
			{
				rows: ["2 background commands completed"],
				metaShown: false,
			},
		);
	});

	it("places an undelivered notification after assistant text flushed later but timestamped before its enqueue", () =>
	{
		const container = renderRecords([
			{
				type: "queue-operation",
				operation: "enqueue",
				timestamp: "2026-10-11T14:47:39.000Z",
				sessionId: "test-session",
				content: notification(
					"toolu_elsewhere1",
					"completed",
					'Background command "Run git test on every branch commit" completed (exit code 0)',
				),
			},
			reply,
		]);

		const text = container.textContent;
		const order = ["Waiting on the teammate.", "Background command completed"].toSorted(
			(first, second) => text.indexOf(first) - text.indexOf(second),
		);
		expect(
			{
				rows: taskEventRows(container),
				order,
			},
		).toStrictEqual(
			{
				rows: ["Background command completed· Run git test on every branch commit"],
				order: ["Waiting on the teammate.", "Background command completed"],
			},
		);
	});

	it("draws a notification the queue delivered once, as its delivered row", () =>
	{
		const content = notification(
			"toolu_elsewhere1",
			"completed",
			'Background command "Wait for test-branch runs to finish" completed (exit code 0)',
		);
		const container = renderRecords([
			reply,
			enqueue(content),
			dequeue,
			{
				type: "user",
				uuid: "user-2",
				message:
				{
					role: "user",
					content,
				},
			},
		]);

		expect(
			Array.from(
				container.querySelectorAll("[data-task-event-row] [data-turn-status]"),
				(status) => status.textContent,
			),
		).toStrictEqual(["Background command completed· Wait for test-branch runs to finish"]);
	});

	it("draws no status row for a notification the queue removed, or one whose launch is in this transcript", () =>
	{
		const removed = notification(
			"toolu_elsewhere1",
			"completed",
			'Background command "Removed" completed (exit code 0)',
		);
		const container = renderRecords([
			{
				type: "assistant",
				uuid: "assistant-0",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_launched",
							name: "Bash",
							input:
							{
								command: "sleep 1",
								description: "Sleep",
								run_in_background: true,
							},
						},
					],
				},
			},
			reply,
			enqueue(removed),
			{
				...(enqueue(removed) as object),
				operation: "remove",
			},
			enqueue(notification("toolu_launched", "completed", 'Background command "Sleep" completed (exit code 0)')),
		]);

		expect(taskEventRows(container)).toStrictEqual([]);
	});

	it("draws a run with a failed part as upstream's wrapping summary: failed part nowrap in danger ink, label min-w-0 break-words", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(
				notification("toolu_elsewhere1", "completed", 'Background command "First" completed (exit code 0)'),
			),
			enqueue(
				notification("toolu_elsewhere2", "completed", 'Background command "Second" completed (exit code 0)'),
			),
			enqueue(notification("toolu_elsewhere3", "failed", 'Background command "Third" failed with exit code 1')),
		]);

		const row = container.querySelector("[data-task-event-row]")!;
		const label = row.querySelector("[data-turn-status-marker] > * > span > span")!;
		expect(
			{
				rows: taskEventRows(container),
				label: label.className,
				parts: Array.from(label.children, (part) => (
				{
					text: part.textContent,
					className: part.className,
				})),
			},
		).toStrictEqual(
			{
				rows: ["2 background commands completed, 1 failed"],
				label: "text-body text-secondary group-hover/tool:text-primary min-w-0 break-words",
				parts: [
					{
						text: "2 background commands completed",
						className: "",
					},
					{
						text: ", ",
						className: "",
					},
					{
						text: "1 failed",
						className: "whitespace-nowrap text-danger-ink",
					},
				],
			},
		);
	});

	it('draws a single failed command with its label in danger ink and upstream\'s LTR "· {description}: {reason}" span titled with the same text', () =>
	{
		const container = renderRecords([
			reply,
			enqueue(
				notification(
					"toolu_elsewhere1",
					"failed",
					'Background command "Stream Worker logs to a scratch file" failed with exit code 144',
				),
			),
		]);

		const row = container.querySelector("[data-task-event-row]");
		const spans = container.querySelectorAll("[data-turn-status-marker] > * > span > span");
		expect(
			{
				rows: taskEventRows(container),
				spans: Array.from(spans, (span) => (
				{
					text: span.textContent,
					className: span.className,
					title: span.getAttribute("title"),
				})),
				dir: row?.querySelectorAll("[dir]").length,
			},
		).toStrictEqual(
			{
				rows: ["Background command failed· Stream Worker logs to a scratch file: exit code 144"],
				spans: [
					{
						text: "Background command failed",
						className: "text-body shrink-0 text-danger-ink",
						title: null,
					},
					{
						text: "· Stream Worker logs to a scratch file: exit code 144",
						className: "text-body text-secondary group-hover/tool:text-primary min-w-0 truncate",
						title: "Stream Worker logs to a scratch file: exit code 144",
					},
				],
				dir: 0,
			},
		);
	});

	it("appends a failed agent's reason after its description", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(notification("toolu_elsewhere1", "failed", 'Agent "Review the fabricated diff" failed: stalled')),
		]);

		expect(taskEventRows(container)).toStrictEqual([
			"Background agent failed· Review the fabricated diff: stalled",
		]);
	});

	it("ends a single completed command with its duration, as upstream's took span", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(
				notification(
					"toolu_elsewhere1",
					"completed",
					'Background command "Build" completed (exit code 0)',
				).replace(
					"</task-notification>",
					"<usage><duration_ms>12000</duration_ms></usage>\n</task-notification>",
				),
			),
		]);

		const took = container.querySelector("[data-turn-status-marker] > * > span > span:last-child")!;
		expect(
			{
				rows: taskEventRows(container),
				took: took.className,
			},
		).toStrictEqual(
			{
				rows: ["Background command completed· Build· took 12s"],
				took: "text-body text-secondary group-hover/tool:text-primary shrink-0 whitespace-nowrap tabular-nums",
			},
		);
	});

	it("draws a single completed agent notification whose launch is elsewhere", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(notification("toolu_elsewhere1", "completed", 'Agent "Review the diff" completed')),
		]);

		expect(
			{
				rows: taskEventRows(container),
				title: container.querySelector("[data-task-event-row] [title]")?.getAttribute("title"),
			},
		).toStrictEqual(
			{
				rows: ["Background agent completed· Review the diff"],
				title: "Review the diff",
			},
		);
	});

	it("draws the row as upstream's keeps-pin button that opens Background tasks on its first task's Finished entry", () =>
	{
		const open = vi.fn<BackgroundTasksOpener["open"]>();
		const container = renderRecords(
			[
				reply,
				enqueue(
					notification(
						"toolu_elsewhere1",
						"completed",
						'Background command "Run tests" completed (exit code 0)',
					),
				),
				enqueue(notification("toolu_elsewhere2", "killed", 'Background command "Watch logs" was stopped')),
			],
			{
				open,
				running: new Map(),
			},
		);

		const buttons = Array.from(container.querySelectorAll("[data-task-event-row] button"), (button) => (
		{
			type: button.getAttribute("type"),
			keepsPin: button.getAttribute("data-transcript-keeps-pin"),
			className: button.className,
			text: button.textContent,
		}));
		expect(buttons).toStrictEqual([
			{
				type: "button",
				keepsPin: "",
				className:
					"group/tool flex flex-col gap-1 py-0 max-w-full items-start text-start focus-visible:outline-hidden hide-focus-ring focus-visible:shadow-focus rounded-sm",
				text: "1 background command completed, 1 stopped",
			},
		]);

		container.querySelector<HTMLButtonElement>("[data-task-event-row] button")?.click();
		expect(open.mock.calls).toStrictEqual([
			[
				{
					taskId: "b5auh1l9v",
					finished: true,
				},
			],
		]);
	});

	it("draws the row as upstream's plain div with no button where no pane can host Background tasks", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(
				notification("toolu_elsewhere1", "completed", 'Background command "Run tests" completed (exit code 0)'),
			),
		]);

		const row = container.querySelector("[data-task-event-row]");
		expect(
			{
				buttons: row?.querySelectorAll("button").length,
				plain: row?.querySelector("[data-turn-status-marker] > div")?.className,
			},
		).toStrictEqual(
			{
				buttons: 0,
				plain: "flex flex-col gap-1 py-0 max-w-full items-start",
			},
		);
	});

	it("links the word artifact before an artifact URL, drops the URL, and draws the row inert with no button, as upstream's dj/vj do", () =>
	{
		const open = vi.fn<BackgroundTasksOpener["open"]>();
		const container = renderRecords(
			[
				reply,
				enqueue(
					notification(
						"toolu_elsewhere1",
						"completed",
						'Agent "Publish artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d" completed',
					),
				),
			],
			{
				open,
				running: new Map(),
			},
		);

		const row = container.querySelector("[data-task-event-row]");
		expect(
			{
				buttons: row?.querySelectorAll("button").length,
				plain: row?.querySelector("[data-turn-status-marker] > div")?.className,
				links: Array.from(row?.querySelectorAll("a") ?? [], (link) => (
				{
					text: link.textContent,
					href: link.getAttribute("href"),
					artifact: link.getAttribute("data-artifact-link"),
					className: link.className,
				})),
				text: row?.textContent,
				titles: row?.querySelectorAll("[title]").length,
			},
		).toStrictEqual(
			{
				buttons: 0,
				plain: "flex flex-col gap-1 py-0 max-w-full items-start",
				links: [
					{
						text: "artifact",
						href: "https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
						artifact: "",
						className:
							"text-upstream-accent hover:underline underline-offset-[1px] focus-visible:outline-hidden hide-focus-ring focus-visible:shadow-focus rounded-r2",
					},
				],
				text: "Background agent completed· Publish artifact",
				titles: 0,
			},
		);
	});

	it("marks the task-event row's wrapper data-find-omitted, so find-in-page skips it as upstream's Spe does", () =>
	{
		const container = renderRecords([
			reply,
			enqueue(notification("toolu_elsewhere1", "completed", 'Agent "Review the diff" completed')),
		]);

		const marker = container.querySelector("[data-task-event-row] [data-turn-status-marker]");
		expect(marker?.getAttribute("data-find-omitted")).toBe("");
	});
});
