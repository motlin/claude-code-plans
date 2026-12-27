// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {createElement} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {WorkflowRenderer} from "../src/components/tool-renderers/workflow-renderer";
import {processTranscript} from "../src/lib/transcript";
import type {TranscriptMode} from "../src/lib/transcript-mode";
import {fakeSettings} from "./helpers/fake-settings";
import type {FileStubOptions} from "./helpers/rendered-file-stub";

vi.mock("../src/components/settings-context", () => (
{
	useSettings: () =>
		fakeSettings(
			{
				codeThemeDark: "github-dark",
			},
		),
}));
/**
 * The tile's pierre `File`, drawn as a bare `diffs-container` holding the code and language it was given, then
 * reported rendered.
 */
vi.mock("@pierre/diffs/react", async (importOriginal) =>
{
	const {useReportRendered} = await import("./helpers/rendered-file-stub");
	return {
		...(await importOriginal<typeof import("@pierre/diffs/react")>()),
		File: ({
			file,
			options,
		}: {
			file:
			{
				contents: string;
				lang: string;
			};
			options?: FileStubOptions;
		}) =>
			createElement(
				"diffs-container",
				{
					ref: useReportRendered(options),
					"data-lang": file.lang,
				},
				file.contents,
			),
	};
});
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

const PLAN_FILE = "/fabricated/plans/fabricated-plan.md";
const REJECTED =
	"The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";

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
	rejected?: boolean;
}

function call({id, name, input, result, isError, rejected}: Call): unknown[]
{
	const assistant =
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
	};
	if (result === undefined) return [assistant];
	return [
		assistant,
		{
			type: "user",
			uuid: `r-${id}`,
			...(rejected === true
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

const bash = (id: string): Call => (
{
	id,
	name: "Bash",
	input:
	{
		command: "echo fabricated",
		description: `Fabricated ${id}`,
	},
	result: "ok",
});
const exitPlan = (id: string, result?: string): Call => (
{
	id,
	name: "ExitPlanMode",
	input:
	{
		plan: "# Fabricated plan\n\nDo the fabricated thing.",
	},
	...(result === undefined
		? {}
		:
			{
				result,
				isError: true,
				rejected: true,
			}),
});

function rows(records: unknown[], mode: TranscriptMode = "normal", showThinking = false)
{
	const {lines, toolResultMap} = processTranscript(records);
	const {container} = render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			transcriptMode={mode}
			showTools
			showThinking={showThinking}
			shouldScrollToEnd={false}
		/>,
	);
	const observed = Array.from(container.querySelectorAll<HTMLElement>("[data-transcript-entry-index]")).map((row) => (
	{
		perfRow: row.dataset["perfRow"],
		tools: Array.from(
			row.querySelectorAll('[data-tool-row] > [role="button"], [data-tool-row] > button'),
			(element) => element.textContent,
		),
	}));
	cleanup();
	return observed;
}

const human =
{
	perfRow: "human",
	tools: [],
};
const tool = (labels: string[]) => (
{
	perfRow: "assistant_tool",
	tools: labels,
});

function bothModes(records: unknown[])
{
	return {
		normal: rows(records),
		verbose: rows(records, "verbose"),
	};
}

describe("standalone calls end a tool run", () =>
{
	it("draws ExitPlanMode after an Edit as its own row (Hello2 last turn)", () =>
	{
		const records = [
			prompt,
			...call(
				{
					id: "edit",
					name: "Edit",
					input:
					{
						file_path: PLAN_FILE,
						old_string: "old",
						new_string: "new",
					},
					result: "The file has been updated.",
				},
			),
			...call(exitPlan("plan", REJECTED)),
		];
		const observed = bothModes(records);
		const expected = [
			human,
			tool(["Editedfabricated-plan.md+1−11 added, 1 removed"]),
			tool(["Proposed plan Fabricated planNot approved"]),
		];
		expect(observed).toStrictEqual(
			{
				normal: expected,
				verbose: expected,
			},
		);
		expect(JSON.stringify(observed).toLowerCase()).not.toContain("proposed a plan");
	});

	it("splits a non-file tool from the ExitPlanMode after it", () =>
	{
		const records = [
			prompt,
			...call(
				{
					id: "search",
					name: "ToolSearch",
					input:
					{
						query: "select:Fabricated",
					},
					result: "loaded",
				},
			),
			...call(exitPlan("plan", REJECTED)),
		];
		const expected = [human, tool(["Loaded toolsFabricated"]), tool(["Proposed plan Fabricated planNot approved"])];
		expect(bothModes(records)).toStrictEqual(
			{
				normal: expected,
				verbose: expected,
			},
		);
	});

	it("cuts Bash, Workflow, Bash into three rows", () =>
	{
		const records = [
			prompt,
			...call(bash("one")),
			...call(
				{
					id: "flow",
					name: "Workflow",
					input:
					{
						script: "fabricated",
					},
					result: "done",
				},
			),
			...call(bash("two")),
		];
		// Outside Verbose the settled workflow row is a plain label, not a disclosure button.
		expect(bothModes(records)).toStrictEqual(
			{
				normal: [human, tool(["Fabricated one"]), tool([]), tool(["Fabricated two"])],
				verbose: [human, tool(["Fabricated one"]), tool(["Ran workflow"]), tool(["Fabricated two"])],
			},
		);
	});

	it("never joins two standalones", () =>
	{
		const records = [prompt, ...call(exitPlan("first", REJECTED)), ...call(exitPlan("second", REJECTED))];
		const expected = [
			human,
			tool(["Proposed plan Fabricated planNot approved"]),
			tool(["Proposed plan Fabricated planNot approved"]),
		];
		expect(bothModes(records)).toStrictEqual(
			{
				normal: expected,
				verbose: expected,
			},
		);
	});

	it("rolls an Artifact read_db up with its neighbours", () =>
	{
		const records = [
			prompt,
			...call(
				{
					id: "read",
					name: "Read",
					input:
					{
						file_path: "/fabricated/a.ts",
					},
					result: "1\tconst a = 1;",
				},
			),
			...call(
				{
					id: "db",
					name: "Artifact",
					input:
					{
						action: "read_db",
						url: "https://claude.ai/artifact/x",
					},
					result: "[]",
				},
			),
		];
		expect(bothModes(records)).toStrictEqual(
			{
				normal: [human, tool(["Read a.ts, read an artifact"])],
				verbose: [human, tool(["Read a.ts, read an artifact", "Read a.ts", "Used artifact tool read_db"])],
			},
		);
	});

	it("splits an unsent PushNotification but rolls up a sent one", () =>
	{
		const push = (result: string): Call => (
		{
			id: "push",
			name: "PushNotification",
			input:
			{
				message: "Fabricated done",
			},
			result,
		});
		const unsent = [
			prompt,
			...call(bash("one")),
			...call(push("Terminal notification sent. Mobile push not sent (Remote Control inactive).")),
		];
		const sent = [
			prompt,
			...call(bash("one")),
			...call(push("Terminal notification sent. Mobile push requested.")),
		];
		expect(
			{
				unsent: bothModes(unsent),
				sent: bothModes(sent),
			},
		).toStrictEqual(
			{
				unsent:
				{
					normal: [human, tool(["Fabricated one"]), tool(["Sent notification"])],
					verbose: [human, tool(["Fabricated one"]), tool(["Sent notification"])],
				},
				sent:
				{
					normal: [human, tool(["Ran a command, sent a notification"])],
					verbose: [
						human,
						tool(["Ran a command, sent a notification", "Fabricated one", "Sent notification"]),
					],
				},
			},
		);
	});

	it("keeps a pending ExitPlanMode out of the Edit run before it", () =>
	{
		const records = [
			prompt,
			...call(
				{
					id: "edit",
					name: "Edit",
					input:
					{
						file_path: PLAN_FILE,
						old_string: "old",
						new_string: "new",
					},
					result: "The file has been updated.",
				},
			),
			...call(exitPlan("plan")),
		];
		const expected = [
			human,
			tool(["Editedfabricated-plan.md+1−11 added, 1 removed"]),
			tool(["Proposing plan Fabricated planrunning"]),
		];
		expect(bothModes(records)).toStrictEqual(
			{
				normal: expected,
				verbose: expected,
			},
		);
	});
});

describe("notices next to a standalone", () =>
{
	const taskNotice =
	{
		type: "user",
		uuid: "n-task",
		promptSource: "system",
		turnOrigin: "task_notification",
		message:
		{
			role: "user",
			content: [
				"<task-notification>",
				"<task-id>fab123</task-id>",
				"<tool-use-id>one</tool-use-id>",
				"<output-file>/fabricated/tasks/fab123.output</output-file>",
				"<status>completed</status>",
				'<summary>Background command "Fabricated one" completed (exit code 0)</summary>',
				"</task-notification>",
			].join("\n"),
		},
	};

	it("attaches a task notification before a standalone to the default run before it", () =>
	{
		const records = [prompt, ...call(bash("one")), taskNotice, ...call(exitPlan("plan", REJECTED))];
		expect(rows(records)).toStrictEqual([
			human,
			tool(["Ran a command, finished a background command"]),
			tool(["Proposed plan Fabricated planNot approved"]),
		]);
	});

	it("attaches a task notification before a standalone to the next default run when none precedes it", () =>
	{
		const records = [
			prompt,
			...call(exitPlan("first", REJECTED)),
			taskNotice,
			...call(exitPlan("second", REJECTED)),
			...call(bash("two")),
		];
		expect(rows(records)).toStrictEqual([
			human,
			tool(["Proposed plan Fabricated planNot approved"]),
			tool(["Proposed plan Fabricated planNot approved"]),
			tool(["Ran a command, finished a background command"]),
		]);
	});
	it("reaches past a standalone to the latest default run before the notification", () =>
	{
		const records = [
			prompt,
			...call(bash("one")),
			...call(exitPlan("first", REJECTED)),
			taskNotice,
			...call(exitPlan("second", REJECTED)),
		];
		expect(rows(records)).toStrictEqual([
			human,
			tool(["Ran a command, finished a background command"]),
			tool(["Proposed plan Fabricated planNot approved"]),
			tool(["Proposed plan Fabricated planNot approved"]),
		]);
	});

	it("keeps a task notification as its own row when the span has no default run", () =>
	{
		const records = [prompt, taskNotice, ...call(exitPlan("plan", REJECTED))];
		expect(rows(records)).toStrictEqual([human, tool([]), tool(["Proposed plan Fabricated planNot approved"])]);
	});
});

describe("omitted-thinking lines in a tool run", () =>
{
	// A turn whose thinking the CLI withheld, holding the thinking stub beside its tool call.
	const [two, twoResult] = call(bash("two")) as [
		{
			message:
			{
				content: unknown[];
			};
		} & Record<string, unknown>,
		unknown,
	];
	const omittedTwo =
	{
		...two,
		thinkingDisplay: "omitted",
		message:
		{
			...two.message,
			content: [
				{
					type: "thinking",
					thinking: "",
				},
				...two.message.content,
			],
		},
	};
	const records = [prompt, ...call(bash("one")), omittedTwo, twoResult, ...call(bash("three"))];

	// Upstream draws nothing for the empty thinking, so the stub never splits the run.
	it.each([false, true])("keeps the run in one group when showThinking is %s", (showThinking) =>
	{
		expect(rows(records, "normal", showThinking)).toStrictEqual([human, tool(["Ran 3 commands"])]);
	});
});

describe("a clipped label-only row", () =>
{
	it("grows a text toggle that unclips the label in place", () =>
	{
		// Every truncating box reports content wider than itself, so the settled Workflow label clips.
		vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(500);
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
		const {lines, toolResultMap} = processTranscript([
			prompt,
			...call(
				{
					id: "flow",
					name: "Workflow",
					input:
					{
						name: "fabricated-workflow",
						script: "fabricated",
					},
					result: "done",
				},
			),
		]);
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
		const toggle = container.querySelector<HTMLButtonElement>('[data-tool-row] button[data-cds-row-toggle="text"]');
		const state = () =>
		{
			const textId = toggle?.getAttribute("aria-controls");
			const text = textId == null ? null : document.getElementById(textId);
			const row = toggle?.closest("[data-cds-row]");
			return {
				expanded: toggle?.getAttribute("aria-expanded"),
				stretched: toggle?.hasAttribute("data-cds-row-toggle-stretched"),
				rowStart: row?.classList.contains("items-start"),
				openText: row?.hasAttribute("data-cds-open-text"),
				textInRow: text !== null && row?.contains(text) === true,
				wrapped: Array.from(text?.querySelectorAll(".whitespace-normal") ?? [], (el) => (
				{
					text: el.textContent,
					breakAll: el.classList.contains("break-all"),
				})),
			};
		};
		expect(state()).toStrictEqual(
			{
				expanded: "false",
				stretched: true,
				rowStart: false,
				openText: false,
				textInRow: true,
				wrapped: [],
			},
		);
		if (toggle !== null) fireEvent.click(toggle);
		expect(state()).toStrictEqual(
			{
				expanded: "true",
				stretched: false,
				rowStart: true,
				openText: true,
				textInRow: true,
				wrapped: [
					{
						text: "fabricated-workflow",
						breakAll: true,
					},
				],
			},
		);

		// Upstream `dp`: a plain click on the open text's first line re-clips the label.
		const row = toggle?.closest<HTMLElement>("[data-cds-row]");
		const label = container.querySelector('[data-tool-row] [id$="-text"] .whitespace-normal');
		if (row == null || label === null) throw new Error("no unclipped row label");
		vi.spyOn(row, "getBoundingClientRect").mockReturnValue(
			DOMRect.fromRect(
				{
					x: 0,
					y: 100,
					width: 300,
					height: 60,
				},
			),
		);
		fireEvent.pointerDown(
			label,
			{
				clientX: 20,
				clientY: 100,
				pointerType: "mouse",
			},
		);
		fireEvent.click(
			label,
			{
				clientX: 20,
				clientY: 100,
				detail: 1,
			},
		);
		expect(state()).toStrictEqual(
			{
				expanded: "false",
				stretched: true,
				rowStart: false,
				openText: false,
				textInRow: true,
				wrapped: [],
			},
		);
	});
});

describe("an errored Workflow call", () =>
{
	it("discloses its error and Input like upstream's failed TurnStatusStep; a settled one stays label-only", async () =>
	{
		const scriptError = "scriptPath must be a script path this tool returned, fabricated";
		const {lines, toolResultMap} = processTranscript([
			prompt,
			...call(
				{
					id: "flow-failed",
					name: "Workflow",
					input:
					{
						scriptPath: "/fabricated/missing-script.js",
					},
					result: scriptError,
					isError: true,
				},
			),
			...call(
				{
					id: "flow-done",
					name: "Workflow",
					input:
					{
						name: "fabricated-workflow",
						script: "fabricated",
					},
					result: "done",
				},
			),
		]);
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
		const toolRows = Array.from(container.querySelectorAll<HTMLElement>("[data-tool-row]"));
		const state = () =>
			toolRows.map((row) =>
			{
				const toggle = row.querySelector("[data-cds-row-toggle]");
				const bodyId = toggle?.getAttribute("aria-controls");
				return {
					toggle: toggle?.getAttribute("aria-expanded") ?? null,
					danger: Array.from(row.querySelectorAll(".text-danger"), (el) => el.textContent),
					label: row.querySelector("[data-cds-row]")?.textContent,
					body: bodyId == null ? null : (document.getElementById(bodyId)?.textContent ?? null),
				};
			});
		expect(state()).toStrictEqual([
			{
				toggle: "false",
				danger: ["Failed"],
				label: "Running workflow missing-scriptFailed",
				body: null,
			},
			{
				toggle: null,
				danger: [],
				label: "Ran workflowfabricated-workflow",
				body: null,
			},
		]);
		const toggle = toolRows[0]?.querySelector<HTMLElement>("[data-cds-row-toggle]");
		if (toggle == null) throw new Error("no disclosure toggle");
		fireEvent.click(toggle);
		await screen.findByText("Script path");
		expect(state()[0]).toStrictEqual(
			{
				toggle: "true",
				danger: ["Failed"],
				label: "Running workflow missing-scriptFailed",
				body: `${scriptError}InputScript path/fabricated/missing-script.js`,
			},
		);
		// Upstream cb6930dae (2026-11-21) error branch: a ruled `Uy` Input section over `nb`'s grid rows.
		const inputLabel = Array.from(toolRows[0]?.querySelectorAll("div") ?? []).find(
			(el) => el.textContent === "Input",
		);
		const section = inputLabel?.parentElement;
		expect([section?.previousElementSibling?.outerHTML, section?.outerHTML]).toStrictEqual([
			'<div aria-hidden="true" class="border-t"></div>',
			'<div class="flex flex-col gap-xs"><div data-find-omitted="" class="text-body-medium text-primary">Input</div>' +
				'<div class="@container text-secondary"><div class="flex flex-col gap-0.75">' +
				'<div class="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-baseline gap-x-md [@container_(max-width:420px)]:grid-cols-1">' +
				'<div data-find-omitted="" class="min-w-0"><span class="min-w-0 text-footnote select-text break-words text-muted-as-secondary [unicode-bidi:plaintext]">Script path</span></div>' +
				'<span class="min-w-0 break-words">/fabricated/missing-script.js</span></div></div></div></div>',
		]);
	});

	it("tiles an inline script as JavaScript, falling back to a plain code row past 100,000 chars or 2,000 lines", async () =>
	{
		const failed = (id: string, script: string) => (
			<WorkflowRenderer
				toolCall={
				{
					id,
					name: "Workflow",
					input:
					{
						script,
					},
					param: "",
					result: "fabricated failure",
					isError: true,
					sourceUuid: `uuid-${id}`,
				}}
			/>
		);
		const longLines = Array.from(
			{
				length: 2001,
			},
			() => "x",
		).join("\n");
		const {container} = render(
			<>
				{failed("inline", "export default 1;")}
				{failed("chars", "y".repeat(100_001))}
				{failed("lines", longLines)}
			</>,
		);
		await screen.findByText(
			"export default 1;",
			{
				selector: "diffs-container",
			},
		);
		const label = (text: string) =>
			'<div data-find-omitted="" class="min-w-0"><span class="min-w-0 text-footnote select-text break-words ' +
			`text-muted-as-secondary [unicode-bidi:plaintext]">${text}</span></div>`;
		const plainRow = (value: string) =>
			'<div class="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-baseline gap-x-md [@container_(max-width:420px)]:grid-cols-1">' +
			`${label("Script")}<span class="min-w-0 text-code whitespace-pre-wrap break-all">${value}</span></div>`;
		const scriptRows = Array.from(container.querySelectorAll<HTMLElement>(".gap-0\\.75"), (rows) =>
		{
			rows.querySelector(".epitaxy-code-card")?.removeAttribute("style");
			return rows.innerHTML;
		});
		expect(scriptRows).toStrictEqual([
			'<div class="flex flex-col gap-xs">' +
				label("Script") +
				'<div class="p-px"><div dir="ltr" class="epitaxy-diff epitaxy-code-card rounded-lg flex overflow-clip px-md py-xs text-code">' +
				'<div class="min-w-0 flex-1"><diffs-container data-lang="javascript">export default 1;</diffs-container></div></div></div></div>',
			plainRow("y".repeat(100_001)),
			plainRow(longLines),
		]);
	});
});
