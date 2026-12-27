// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubSettings(
	{
		codeThemeDark: "github-dark",
	},
);
stubClaudeEvents();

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
const STOPPED =
	"The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";

interface Call
{
	id: string;
	name: string;
	input: Record<string, unknown>;
	result: string;
	isError?: boolean;
	stopped?: boolean;
}

function call({id, name, input, result, isError, stopped}: Call): unknown[]
{
	return [
		{
			type: "assistant",
			uuid: `a-${id}`,
			message:
			{
				id: `msg-${id}`,
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id,
						name,
						input,
					},
				],
			},
		},
		{
			type: "user",
			uuid: `r-${id}`,
			...(stopped === true
				?
					{
						toolDenialKind: "user-rejected",
						toolUseResult: "User rejected tool use",
					}
				: {}),
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: id,
						content: result,
						...(isError === true
							?
								{
									is_error: true,
								}
							: {}),
					},
				],
			},
		},
	];
}

const failed = (name: string, input: Record<string, unknown>): Call => (
{
	id: "failed",
	name,
	input,
	result: "<tool_use_error>Fabricated failure</tool_use_error>",
	isError: true,
});

const leadingBash: Call =
{
	id: "lead",
	name: "Bash",
	input:
	{
		command: "ls",
	},
	result: "ok",
};

interface RowParts
{
	label: string | undefined;
	meta: string | undefined;
	outcome: string | undefined;
	outcomeClass: string | undefined;
}

function partsOf(row: Element | null | undefined): RowParts
{
	const outcome = row?.querySelector('[id$="-outcome"]');
	return {
		label: row?.querySelector('[id$="-label"]')?.textContent,
		meta: row?.querySelector('[id$="-meta"]')?.textContent,
		outcome: outcome?.textContent,
		outcomeClass: outcome?.className,
	};
}

/** The failed call's row, drawn alone or nested in a group after a successful Bash. */
function failedRow(target: Call, grouped: boolean): RowParts
{
	return readFailedRow(target, grouped, partsOf);
}

/** The ink class on the failed row's meta. */
function failedMetaClass(target: Call, grouped: boolean): string | undefined
{
	return readFailedRow(target, grouped, (row) => row?.querySelector('[id$="-meta"]')?.className);
}

function readFailedRow<T>(target: Call, grouped: boolean, read: (row: Element | null | undefined) => T): T
{
	const records = [prompt, ...(grouped ? call(leadingBash) : []), ...call(target)];
	const {lines, toolResultMap} = processTranscript(records);
	const {container} = render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			transcriptMode="normal"
			showTools
			showThinking={false}
			shouldScrollToEnd={false}
		/>,
	);
	if (grouped)
	{
		const toggle = container.querySelector<HTMLElement>("button[aria-expanded]");
		if (toggle === null) throw new Error("no group toggle");
		fireEvent.click(toggle);
	}
	const rows = container.querySelectorAll("[data-tool-row]");
	const parts = read(rows[rows.length - 1]);
	cleanup();
	return parts;
}

/** The call's row, and what its body shows once its disclosure, if it has one, is clicked. */
function openedRow(target: Call, grouped: boolean)
{
	return readFailedRow(target, grouped, (row) =>
	{
		const toggle = row?.querySelector<HTMLElement>("[aria-expanded]");
		const parts = partsOf(row);
		const closed = toggle?.getAttribute("aria-expanded");
		if (toggle) fireEvent.click(toggle);
		const error = row?.querySelector(".text-danger-ink");
		return {
			...parts,
			closed,
			open: toggle?.getAttribute("aria-expanded"),
			error: error?.textContent,
			input: error?.nextElementSibling?.textContent,
		};
	});
}

const DANGER = "shrink-0 text-body text-danger";

describe("failed transcript rows read the running shape", () =>
{
	it("draws a failed Read as Reading + file + Failed, alone and grouped", () =>
	{
		const read = failed(
			"Read",
			{
				file_path: "/nonexistent/upstream-sync.txt",
			},
		);
		expect(
			{
				lone: failedRow(read, false),
				grouped: failedRow(read, true),
			},
		).toStrictEqual(
			{
				lone:
				{
					label: "Reading",
					meta: "upstream-sync.txt",
					outcome: "Failed",
					outcomeClass: DANGER,
				},
				grouped:
				{
					label: "Reading",
					meta: "upstream-sync.txt",
					outcome: "Failed",
					outcomeClass: DANGER,
				},
			},
		);
	});

	it("keeps a failed Bash's description as written, with no meta", () =>
	{
		const bash = failed(
			"Bash",
			{
				command: "npm test",
				description: "Run the tests",
			},
		);
		expect(
			{
				lone: failedRow(bash, false),
				grouped: failedRow(bash, true),
			},
		).toStrictEqual(
			{
				lone:
				{
					label: "Run the tests",
					meta: undefined,
					outcome: "Failed",
					outcomeClass: DANGER,
				},
				grouped:
				{
					label: "Run the tests",
					meta: undefined,
					outcome: "Failed",
					outcomeClass: DANGER,
				},
			},
		);
	});

	it("draws a failed Bash with no description as Running + command", () =>
	{
		const bash = failed(
			"Bash",
			{
				command: "npm test",
			},
		);
		expect(
			{
				lone: failedRow(bash, false),
				grouped: failedRow(bash, true),
			},
		).toStrictEqual(
			{
				lone:
				{
					label: "Running",
					meta: "npm test",
					outcome: "Failed",
					outcomeClass: DANGER,
				},
				grouped:
				{
					label: "Running",
					meta: "npm test",
					outcome: "Failed",
					outcomeClass: DANGER,
				},
			},
		);
		// Upstream inks the failed row's subject text-primary, as it does a file.
		expect(
			{
				lone: failedMetaClass(bash, false),
				grouped: failedMetaClass(bash, true),
			},
		).toStrictEqual(
			{
				lone: "truncate min-w-0 text-body text-primary",
				grouped: "truncate min-w-0 text-body text-primary",
			},
		);
	});

	it("keeps a failed Agent's description as written", () =>
	{
		const agent = failed(
			"Agent",
			{
				description: "Audit the sidebar",
				prompt: "Fabricated prompt",
			},
		);
		expect(failedRow(agent, false)).toStrictEqual(
			{
				label: "Audit the sidebar",
				meta: undefined,
				outcome: "Failed",
				outcomeClass: DANGER,
			},
		);
	});

	it("draws a failed Workflow as Running workflow + name + Failed", () =>
	{
		const workflow = failed(
			"Workflow",
			{
				scriptPath: "/x/wf.js",
			},
		);
		expect(failedRow(workflow, false)).toStrictEqual(
			{
				label: "Running workflow wf",
				meta: undefined,
				outcome: "Failed",
				outcomeClass: DANGER,
			},
		);
	});

	it("names what a Monitor watches, and never its command", () =>
	{
		const described = failed(
			"Monitor",
			{
				command: "echo ok",
				description: "Say ok once",
			},
		);
		const undescribed = failed(
			"Monitor",
			{
				command: "echo ok",
			},
		);
		const settled = (monitor: Call): Call => (
		{
			...monitor,
			result: "Monitor started",
			isError: false,
		});
		const read = (monitor: Call, grouped: boolean) => (
		{
			...failedRow(monitor, grouped),
			metaClass: failedMetaClass(monitor, grouped),
		});
		expect(
			{
				done: read(settled(described), false),
				doneUndescribed: read(settled(undescribed), false),
				failed: read(described, false),
				failedGrouped: read(described, true),
				failedUndescribed: read(undescribed, false),
			},
		).toStrictEqual(
			{
				done:
				{
					label: "Started watching Say ok once",
					meta: undefined,
					outcome: undefined,
					outcomeClass: undefined,
					metaClass: undefined,
				},
				doneUndescribed:
				{
					label: "Started watching",
					meta: undefined,
					outcome: undefined,
					outcomeClass: undefined,
					metaClass: undefined,
				},
				failed:
				{
					label: "Watching Say ok once",
					meta: undefined,
					outcome: "Failed",
					outcomeClass: DANGER,
					metaClass: undefined,
				},
				failedGrouped:
				{
					label: "Watching Say ok once",
					meta: undefined,
					outcome: "Failed",
					outcomeClass: DANGER,
					metaClass: undefined,
				},
				failedUndescribed:
				{
					label: "Watching",
					meta: undefined,
					outcome: "Failed",
					outcomeClass: DANGER,
					metaClass: undefined,
				},
			},
		);
	});

	it("joins a prose subject to a row's verb by a word space, and sets a file, command or pattern a row gap off, alone and grouped", () =>
	{
		const shape = (grouped: boolean) => (name: string, input: Record<string, unknown>) =>
			readFailedRow(
				{
					id: "target",
					name,
					input,
					result: "ok",
				},
				grouped,
				(row) =>
				{
					const face = row?.querySelector("[data-morph-key]");
					return {
						key: face?.getAttribute("data-morph-key"),
						labelClass: face?.firstElementChild?.className,
						meta: row?.querySelector('[id$="-meta"]')?.textContent,
						named: row
							?.querySelector("[aria-labelledby]")
							?.getAttribute("aria-labelledby")
							?.split(" ")
							.map((id) => id.slice(id.lastIndexOf("-"))),
					};
				},
			);
		const joined = (key: string) => (
		{
			key,
			labelClass: "truncate min-w-0 text-body text-secondary",
			meta: undefined,
			named: ["-label"],
		});
		const apart = (key: string, meta: string) => (
		{
			key,
			labelClass: "shrink-0 text-body text-secondary",
			meta,
			named: ["-label", "-meta"],
		});
		const rows = (grouped: boolean) =>
		{
			const row = shape(grouped);
			return [
				row(
					"SendMessage",
					{
						to: "researcher",
						message: "Fabricated message",
					},
				),
				row(
					"ScheduleWakeup",
					{
						reason: "Fabricated reason",
					},
				),
				row(
					"CronCreate",
					{
						cron: "0 0 * * *",
						prompt: "Fabricated prompt",
					},
				),
				row(
					"TaskCreate",
					{
						subject: "Fabricated subject",
					},
				),
				row(
					"Edit",
					{
						file_path: "/fabricated/a.ts",
						old_string: "a",
						new_string: "b",
					},
				),
				row(
					"Grep",
					{
						pattern: "fabricated",
					},
				),
				row(
					"mcp__fabricated__find",
					{
						query: "fabricated",
					},
				),
			];
		};
		const expected = [
			joined("done|Messaged @researcher Fabricated message"),
			joined("done|Scheduled check-in Fabricated reason"),
			joined("done|Started loop Fabricated prompt"),
			joined("done|Added task Fabricated subject"),
			apart("done|Edited", "a.ts"),
			apart("done|Searched", "fabricated"),
			apart("done|Used fabricated: find", "fabricated"),
		];
		expect(
			{
				lone: rows(false),
				grouped: rows(true),
			},
		).toStrictEqual(
			{
				lone: expected,
				grouped: expected,
			},
		);
	});

	it("draws a failed MCP call with Using", () =>
	{
		const mcp = failed(
			"mcp__claude-in-chrome__navigate",
			{
				url: "https://example.invalid",
			},
		);
		expect(failedRow(mcp, false)).toStrictEqual(
			{
				label: "Using claude-in-chrome: navigate",
				meta: undefined,
				outcome: "Failed",
				outcomeClass: DANGER,
			},
		);
	});

	it("opens a failed TaskStop to its error and input, alone and grouped, and a successful one not at all", () =>
	{
		const missing: Call =
		{
			id: "failed",
			name: "TaskStop",
			input:
			{
				task_id: "task-404",
			},
			result: "<tool_use_error>No task found with ID: task-404</tool_use_error>",
			isError: true,
		};
		const stopped: Call =
		{
			...missing,
			result: "Successfully stopped task: task-404",
			isError: false,
		};
		const failedParts =
		{
			outcome: "Failed",
			outcomeClass: DANGER,
			closed: "false",
			open: "true",
			error: "No task found with ID: task-404",
			input: "task_id: task-404",
		};
		expect(
			{
				lone: openedRow(missing, false),
				grouped: openedRow(missing, true),
				successful: openedRow(stopped, false),
			},
		).toStrictEqual(
			{
				lone:
				{
					label: "Stopping task",
					meta: "task-404",
					...failedParts,
				},
				grouped:
				{
					label: "Stopping task",
					meta: "task-404",
					...failedParts,
				},
				successful:
				{
					label: "Stopped task",
					meta: "task-404",
					outcome: undefined,
					outcomeClass: undefined,
					closed: undefined,
					open: undefined,
					error: undefined,
					input: undefined,
				},
			},
		);
	});

	it("keeps a stopped Read's success shape", () =>
	{
		const read: Call =
		{
			id: "stopped",
			name: "Read",
			input:
			{
				file_path: "/repo/a.ts",
			},
			result: STOPPED,
			isError: true,
			stopped: true,
		};
		expect(failedRow(read, false)).toStrictEqual(
			{
				label: "Read",
				meta: "a.ts",
				outcome: "Stopped",
				outcomeClass: "shrink-0 text-body text-secondary",
			},
		);
	});
});

/** The failed call's label ink, drawn alone or nested in a group after a successful Bash. */
function failedLabelClasses(target: Call, grouped: boolean): string[]
{
	const records = [prompt, ...(grouped ? call(leadingBash) : []), ...call(target)];
	const {lines, toolResultMap} = processTranscript(records);
	const {container} = render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			transcriptMode="normal"
			showTools
			showThinking={false}
			shouldScrollToEnd={false}
		/>,
	);
	if (grouped)
	{
		const toggle = container.querySelector<HTMLElement>("button[aria-expanded]");
		if (toggle === null) throw new Error("no group toggle");
		fireEvent.click(toggle);
	}
	const rows = container.querySelectorAll("[data-tool-row]");
	const labels = rows[rows.length - 1]?.querySelectorAll('[id$="-label"]') ?? [];
	const classes = [...labels]
		.flatMap((label) => [label, ...label.querySelectorAll("*")])
		.map((element) => element.getAttribute("class") ?? "");
	cleanup();
	return classes;
}

// Upstream's classic row (`KO` else-branch: danger "Failed to read", no outcome) draws
// only on the legacy renderer arm or after a renderer crash; the local app has neither.
describe("failed rows never take upstream's classic danger-verb shape", () =>
{
	// A Workflow row never joins a group, so it is checked alone.
	const cases: [string, Call, boolean[]][] = [
		[
			"Read",
			failed(
				"Read",
				{
					file_path: "/nonexistent/upstream-sync.txt",
				},
			),
			[false, true],
		],
		[
			"Workflow",
			failed(
				"Workflow",
				{
					scriptPath: "/x/wf.js",
				},
			),
			[false],
		],
	];
	it.each(cases)("keeps a failed %s's label out of the danger ink", (_name, target, groupings) =>
	{
		const classes = groupings.flatMap((grouped) => failedLabelClasses(target, grouped));
		expect(
			{
				labelled: classes.length > 0,
				danger: classes.filter((className) => className.split(" ").includes("text-danger")),
			},
		).toStrictEqual(
			{
				labelled: true,
				danger: [],
			},
		);
	});
});

describe("benign tool errors", () =>
{
	it("settles a no-op ExitWorktree done as No worktree to leave", () =>
	{
		const exit: Call =
		{
			id: "exit",
			name: "ExitWorktree",
			input:
			{
				action: "keep",
			},
			result: "No-op: there is no active EnterWorktree session to exit.",
			isError: true,
		};
		expect(
			{
				lone: failedRow(exit, false),
				grouped: failedRow(exit, true),
			},
		).toStrictEqual(
			{
				lone:
				{
					label: "No worktree to leave",
					meta: undefined,
					outcome: undefined,
					outcomeClass: undefined,
				},
				grouped:
				{
					label: "No worktree to leave",
					meta: undefined,
					outcome: undefined,
					outcomeClass: undefined,
				},
			},
		);
	});
});
