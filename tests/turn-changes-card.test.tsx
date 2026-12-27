// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {preloadFileTypeIcons} from "../src/components/file-type-icons-loader";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {SessionChat} from "../src/components/session-chat";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastContext, type ToastOptions} from "../src/components/toast-context";
import {TurnChangesCard} from "../src/components/turn-changes-card";
import {TurnUndoSendContext} from "../src/components/turn-undo-send-context";
import {fileViewerPath} from "../src/lib/api/file";
import {CHANGES_SCOPE_REQUEST_EVENT} from "../src/lib/changes-scope-request";
import {loadChangesScope} from "../src/lib/pane-layout";
import {processTranscript} from "../src/lib/transcript";
import
{
	aggregateTurnEdits,
	collectTurnChanges,
	isScratchpadPath,
	turnChangesKind,
	type TurnChanges,
	type TurnFileChange,
} from "../src/lib/turn-changes";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {installLocalStorage} from "./fake-storage";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubClaudeEvents();

class FakeObserver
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

beforeAll(async () =>
{
	await preloadFileTypeIcons();
});

beforeEach(() =>
{
	installLocalStorage();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.stubGlobal("IntersectionObserver", FakeObserver);
	vi.stubGlobal("requestAnimationFrame", () => 0);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollIntoView",
		{
			configurable: true,
			value: vi.fn<() => void>(),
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

describe("aggregateTurnEdits", () =>
{
	it("sums each file's stats across calls in first-edit order, skipping failed and non-edit calls", () =>
	{
		const summary = aggregateTurnEdits([
			{
				name: "Edit",
				input:
				{
					file_path: "/repo/src/b.ts",
					old_string: "one\ntwo",
					new_string: "one\n2",
				},
			},
			{
				name: "Write",
				input:
				{
					file_path: "/repo/src/a.ts",
					content: "x\ny\nz",
				},
			},
			{
				name: "Read",
				input:
				{
					file_path: "/repo/src/c.ts",
				},
			},
			{
				name: "Edit",
				input:
				{
					file_path: "/repo/src/b.ts",
					old_string: "three",
					new_string: "3\n4",
				},
			},
			{
				name: "Edit",
				input:
				{
					file_path: "/repo/src/d.ts",
					old_string: "a",
					new_string: "b",
				},
				isError: true,
			},
			{
				name: "MultiEdit",
				input:
				{
					file_path: "/repo/src/a.ts",
					edits: [
						{
							old_string: "x",
							new_string: "X",
						},
						{
							old_string: "y\nz",
							new_string: "",
						},
					],
				},
			},
			{
				name: "NotebookEdit",
				input:
				{
					notebook_path: "/repo/nb.ipynb",
					new_source: "print(1)\nprint(2)",
				},
			},
		]);

		expect(summary).toStrictEqual(
			{
				files: [
					{
						path: "/repo/src/b.ts",
						added: 3,
						removed: 2,
						created: false,
					},
					{
						path: "/repo/src/a.ts",
						added: 4,
						removed: 3,
						created: false,
					},
					{
						path: "/repo/nb.ipynb",
						added: 2,
						removed: 0,
						created: false,
					},
				],
				added: 9,
				removed: 5,
			},
		);
	});

	it("sums a Write and a Write update that both carry result patches (Hello2 shape)", () =>
	{
		const summary = aggregateTurnEdits([
			{
				name: "Write",
				input:
				{
					file_path: "/repo/plan.md",
					content: "x",
				},
				hasResult: true,
				resultMeta:
				{
					writeType: "create",
					patchStats:
					{
						added: 10,
						removed: 0,
					},
				},
			},
			{
				name: "Write",
				input:
				{
					file_path: "/repo/plan.md",
					content: "y",
				},
				hasResult: true,
				resultMeta:
				{
					writeType: "update",
					patchStats:
					{
						added: 3,
						removed: 3,
					},
				},
			},
		]);
		expect(summary).toStrictEqual(
			{
				files: [
					{
						path: "/repo/plan.md",
						added: 13,
						removed: 3,
						created: true,
					},
				],
				added: 13,
				removed: 3,
			},
		);
	});

	it("adds an Edit's stats after a Write of the same file", () =>
	{
		const summary = aggregateTurnEdits([
			{
				name: "Write",
				input:
				{
					file_path: "/repo/x.md",
					content: "1\n2\n3\n4\n5",
				},
				hasResult: true,
			},
			{
				name: "Edit",
				input:
				{
					file_path: "/repo/x.md",
					old_string: "1\n2",
					new_string: "one",
				},
				hasResult: true,
			},
		]);
		expect(summary).toStrictEqual(
			{
				files: [
					{
						path: "/repo/x.md",
						added: 6,
						removed: 2,
						created: false,
					},
				],
				added: 6,
				removed: 2,
			},
		);
	});

	it("skips a pending call that has no result yet", () =>
	{
		const summary = aggregateTurnEdits([
			{
				name: "Edit",
				input:
				{
					file_path: "/repo/x.md",
					old_string: "a",
					new_string: "b",
				},
				hasResult: false,
			},
		]);
		expect(summary).toStrictEqual(
			{
				files: [],
				added: 0,
				removed: 0,
			},
		);
	});

	it("skips edits in the Claude Code scratchpad", () =>
	{
		const summary = aggregateTurnEdits([
			{
				name: "Write",
				input:
				{
					file_path: "/private/tmp/claude-501/-Users-x/0d1e2f3a-4b5c-6d7e-8f90-a1b2c3d4e5f6/scratchpad/a.txt",
					content: "hi",
				},
				hasResult: true,
			},
			{
				name: "Write",
				input:
				{
					file_path: "/tmp/claude-501/-Users-x/0d1e2f3a-4b5c-6d7e-8f90-a1b2c3d4e5f6/scratchpad",
					content: "hi",
				},
				hasResult: true,
			},
		]);
		expect(summary).toStrictEqual(
			{
				files: [],
				added: 0,
				removed: 0,
			},
		);
	});

	it("skips edits in a project memory dir", () =>
	{
		const summary = aggregateTurnEdits([
			{
				name: "Write",
				input:
				{
					file_path: "/Users/x/.claude/projects/p/memory/m.md",
					content: "hi",
				},
				hasResult: true,
			},
		]);
		expect(summary).toStrictEqual(
			{
				files: [],
				added: 0,
				removed: 0,
			},
		);
	});

	it("counts a scratchpad-looking path with dot segments", () =>
	{
		const path = "/private/tmp/claude-501/x/../scratchpad/a";
		const summary = aggregateTurnEdits([
			{
				name: "Write",
				input:
				{
					file_path: path,
					content: "hi",
				},
				hasResult: true,
			},
		]);
		expect(summary).toStrictEqual(
			{
				files: [
					{
						path,
						added: 1,
						removed: 0,
						created: false,
					},
				],
				added: 1,
				removed: 0,
			},
		);
	});
});

describe("isScratchpadPath", () =>
{
	it("matches upstream $M on POSIX and Windows scratchpads and rejects dot segments", () =>
	{
		const uuid = "0d1e2f3a-4b5c-6d7e-8f90-a1b2c3d4e5f6";
		expect(
			[
				`/private/tmp/claude-501/-Users-x/${uuid}/scratchpad/a.txt`,
				`/tmp/claude-501/-Users-x/${uuid}/scratchpad`,
				`/tmp/claude-501/-Users-x/${uuid}/scratchpadx`,
				`/tmp/claude-501/-Users-x/not-a-uuid/scratchpad/a`,
				`/tmp/claude-501/-Users-x/${uuid}/scratchpad/../a`,
				`C:\\Users\\me\\AppData\\Local\\Temp\\claude\\C--repo\\${uuid}\\scratchpad\\a.txt`,
			].map(isScratchpadPath),
		).toStrictEqual([true, true, false, false, false, true]);
	});
});

const EDIT_RECORDS = [
	{
		type: "user",
		uuid: "u-1",
		message:
		{
			role: "user",
			content: "Fabricated request",
		},
	},
	{
		type: "assistant",
		uuid: "a-1",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id: "tool-1",
					name: "Edit",
					input:
					{
						file_path: "/repo/src/cache.ts",
						old_string: "old",
						new_string: "new\nline",
					},
				},
			],
		},
	},
	{
		type: "user",
		uuid: "r-1",
		sourceToolAssistantUUID: "a-1",
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: "tool-1",
					content: "ok",
				},
			],
		},
	},
	{
		type: "assistant",
		uuid: "a-2",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id: "tool-2",
					name: "Write",
					input:
					{
						file_path: "/repo/src/index.ts",
						content: "export {};",
					},
				},
			],
		},
	},
	{
		type: "user",
		uuid: "r-2",
		sourceToolAssistantUUID: "a-2",
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: "tool-2",
					content: "ok",
				},
			],
		},
	},
	{
		type: "assistant",
		uuid: "a-3",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text: "Fabricated final answer",
				},
			],
		},
	},
	{
		type: "user",
		uuid: "u-2",
		message:
		{
			role: "user",
			content: "Fabricated follow-up",
		},
	},
	{
		type: "assistant",
		uuid: "a-4",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text: "Fabricated reply",
				},
			],
		},
	},
];

type TurnStep =
	|
	  {
			text: string;
	  }
	|
	  {
			tool: string;
			id: string;
			input: Record<string, unknown>;
			result?: string;
			toolUseResult?: unknown;
	  };

/** One prompt-to-prompt turn: each step is its own assistant line, each tool answered with its result. */
function turnRecords(steps: TurnStep[], prefix = "t"): unknown[]
{
	const records: unknown[] = [
		{
			type: "user",
			uuid: `${prefix}-u`,
			message:
			{
				role: "user",
				content: "Fabricated request",
			},
		},
	];
	for (const [index, step] of steps.entries())
	{
		const uuid = `${prefix}-a${index}`;
		if ("text" in step)
		{
			records.push(
				{
					type: "assistant",
					uuid,
					message:
					{
						role: "assistant",
						content: [
							{
								type: "text",
								text: step.text,
							},
						],
					},
				},
			);
			continue;
		}
		records.push(
			{
				type: "assistant",
				uuid,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: step.id,
							name: step.tool,
							input: step.input,
						},
					],
				},
			},
			{
				type: "user",
				uuid: `${prefix}-r${index}`,
				sourceToolAssistantUUID: uuid,
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: step.id,
							content: step.result ?? "ok",
						},
					],
				},
				...(step.toolUseResult === undefined
					? {}
					:
						{
							toolUseResult: step.toolUseResult,
						}),
			},
		);
	}
	return records;
}

function isArtifactResult(record: unknown): boolean
{
	return JSON.stringify(record).includes('"tool_use_id":"art"');
}

/** Marks a turnRecords tool-result line as an error. */
function withErrorResult(record: unknown): unknown
{
	const line = record as
	{
		message:
		{
			content: Record<string, unknown>[];
		};
	};
	return {
		...line,
		message:
		{
			...line.message,
			content: line.message.content.map((block) => (
			{
				...block,
				is_error: true,
			})),
		},
	};
}

/** A background command's completion notification, which upstream folds into the run before it. */
const TASK_NOTICE =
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
			"<tool-use-id>bg</tool-use-id>",
			"<output-file>/fabricated/tasks/fab123.output</output-file>",
			"<status>completed</status>",
			'<summary>Background command "Fabricated one" completed (exit code 0)</summary>',
			"</task-notification>",
		].join("\n"),
	},
};

/** The same notification queued while the turn ran, which the CLI writes as a queued_command attachment. */
const QUEUED_TASK_NOTICE =
{
	type: "attachment",
	uuid: "n-queued",
	attachment:
	{
		type: "queued_command",
		prompt: TASK_NOTICE.message.content,
		commandMode: "task-notification",
	},
};

/** A background Agent's completion notification, which upstream draws as its own completion row, not folded. */
const AGENT_COMPLETION_NOTICE =
{
	type: "user",
	uuid: "n-agent",
	promptSource: "system",
	turnOrigin: "task_notification",
	message:
	{
		role: "user",
		content: [
			"<task-notification>",
			"<task-id>fabagent1</task-id>",
			"<tool-use-id>fab-launch</tool-use-id>",
			"<status>completed</status>",
			'<summary>Agent "Fabricated review" completed</summary>',
			"</task-notification>",
		].join("\n"),
	},
};

/** Hello2's last turn (session_01KwfEs1RD2zvBHuES114CNb): the plan file rewritten, then a stopped ExitPlanMode. */
const HELLO2_LAST_TURN: TurnStep[] = [
	{
		tool: "Write",
		id: "plan-write",
		input:
		{
			file_path: "/Users/x/.claude/plans/this-is-a-test-glistening-pike.md",
			content: "# Plan\n\nOne\nTwo\nThree\nFour",
		},
		toolUseResult:
		{
			type: "update",
			filePath: "/Users/x/.claude/plans/this-is-a-test-glistening-pike.md",
			content: "# Plan\n\nOne\nTwo\nThree\nFour",
			originalFile: "# Plan\n\nA\nB\nC\nD",
			structuredPatch: [
				{
					oldStart: 3,
					oldLines: 4,
					newStart: 3,
					newLines: 4,
					lines: ["-A", "-B", "-C", "-D", "+One", "+Two", "+Three", "+Four"],
				},
			],
		},
	},
	{
		tool: "ExitPlanMode",
		id: "plan-exit",
		input:
		{
			plan: "# Plan",
		},
		result: "Fabricated plan stopped",
	},
];

describe("collectTurnChanges", () =>
{
	it("anchors each editing turn on its last assistant text and skips turns without edits", () =>
	{
		const {lines, toolResultMap} = processTranscript(EDIT_RECORDS, 0);
		const changes = collectTurnChanges(lines, toolResultMap);

		expect([...changes.entries()]).toStrictEqual([
			[
				5,
				{
					turnUuid: "u-1",
					anchorLineIndex: 5,
					files: [
						{
							path: "/repo/src/cache.ts",
							added: 2,
							removed: 1,
							created: false,
						},
						{
							path: "/repo/src/index.ts",
							added: 1,
							removed: 0,
							created: false,
						},
					],
					added: 3,
					removed: 1,
					soleVisibleEditToolRow: false,
				},
			],
		]);
	});

	const editA = (id: string): TurnStep => (
	{
		tool: "Edit",
		id,
		input:
		{
			file_path: "/repo/a.ts",
			old_string: "old",
			new_string: "new",
		},
	});
	const anchors = (steps: TurnStep[], options?: Parameters<typeof collectTurnChanges>[2]) =>
	{
		const {lines, toolResultMap} = processTranscript(turnRecords(steps), 0);
		return [...collectTurnChanges(lines, toolResultMap, options).values()].map((change) => (
		{
			files: change.files.map((file) => file.path),
			sole: change.soleVisibleEditToolRow,
		}));
	};

	describe("header kind (upstream rX: the file's first call is a Write create)", () =>
	{
		const write = (id: string, path: string, type: "create" | "update"): TurnStep => (
		{
			tool: "Write",
			id,
			input:
			{
				file_path: path,
				content: "x",
			},
			toolUseResult:
			{
				type,
				filePath: path,
				content: "x",
				structuredPatch: [],
			},
		});
		const edit = (id: string, path: string): TurnStep => (
		{
			tool: "Edit",
			id,
			input:
			{
				file_path: path,
				old_string: "old",
				new_string: "new",
			},
		});
		const kinds = (steps: TurnStep[]) =>
		{
			const {lines, toolResultMap} = processTranscript(turnRecords(steps), 0);
			return [...collectTurnChanges(lines, toolResultMap).values()].map((change) => (
			{
				created: change.files.map((file) => [file.path, file.created]),
				kind: turnChangesKind(change.files),
			}));
		};

		it("reads two Write creates as created, a create and an Edit as changed, and two Edits as edited", () =>
		{
			expect(
				{
					created: kinds([write("w1", "/repo/a.ts", "create"), write("w2", "/repo/b.ts", "create")]),
					changed: kinds([write("w1", "/repo/a.ts", "create"), edit("e1", "/repo/b.ts")]),
					edited: kinds([edit("e1", "/repo/a.ts"), edit("e2", "/repo/b.ts")]),
					firstCallOnly: kinds([
						edit("e1", "/repo/a.ts"),
						write("w1", "/repo/a.ts", "create"),
						write("w2", "/repo/b.ts", "update"),
					]),
				},
			).toStrictEqual(
				{
					created: [
						{
							created: [
								["/repo/a.ts", true],
								["/repo/b.ts", true],
							],
							kind: "created",
						},
					],
					changed: [
						{
							created: [
								["/repo/a.ts", true],
								["/repo/b.ts", false],
							],
							kind: "changed",
						},
					],
					edited: [
						{
							created: [
								["/repo/a.ts", false],
								["/repo/b.ts", false],
							],
							kind: "edited",
						},
					],
					firstCallOnly: [
						{
							created: [
								["/repo/a.ts", false],
								["/repo/b.ts", false],
							],
							kind: "edited",
						},
					],
				},
			);
		});
	});

	it("leaves out a turn whose only edit is one completed Write", () =>
	{
		expect(
			anchors([
				{
					tool: "Write",
					id: "w",
					input:
					{
						file_path: "/repo/a.ts",
						content: "x",
					},
				},
			]),
		).toStrictEqual([]);
	});

	it("leaves out Hello2's last turn: a plan Write and a standalone ExitPlanMode", () =>
	{
		expect(anchors(HELLO2_LAST_TURN)).toStrictEqual([]);
	});

	it("leaves out two same-file Edits in one run, which upstream draws as one bare row", () =>
	{
		expect(anchors([editA("e1"), editA("e2")])).toStrictEqual([]);

		const withThinking = (...thoughts: string[]) =>
		{
			const records = turnRecords([editA("e1"), editA("e2")]);
			const thinking = thoughts.map((thought, index) => (
			{
				type: "assistant",
				uuid: `t-thinking${index}`,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "thinking",
							thinking: thought,
							signature: "fabricated",
						},
					],
				},
			}));
			const {lines, toolResultMap} = processTranscript(
				[...records.slice(0, 3), ...thinking, ...records.slice(3)],
				0,
			);
			const changes = collectTurnChanges(
				lines,
				toolResultMap,
				{
					showThinking: true,
				},
			);
			return [...changes.keys()];
		};
		expect(
			{
				empty: withThinking(""),
				shown: withThinking("Fabricated pondering"),
				shownThenEmpty: withThinking("Fabricated pondering", ""),
			},
		).toStrictEqual(
			{
				empty: [],
				shown: [4],
				shownThenEmpty: [5],
			},
		);
	});

	it("keeps the card for one file edited in two runs split by prose", () =>
	{
		expect(
			anchors([
				editA("e1"),
				{
					text: "Fabricated progress note",
				},
				editA("e2"),
			]),
		).toStrictEqual([
			{
				files: ["/repo/a.ts"],
				sole: false,
			},
		]);
	});

	it("keeps the card when the edit's run is not bare", () =>
	{
		expect([
			anchors([
				{
					tool: "Read",
					id: "r",
					input:
					{
						file_path: "/repo/a.ts",
					},
				},
				editA("e1"),
			]),
			anchors([
				editA("e1"),
				{
					tool: "Bash",
					id: "b",
					input:
					{
						command: "ls",
					},
				},
			]),
		]).toStrictEqual([
			[
				{
					files: ["/repo/a.ts"],
					sole: false,
				},
			],
			[
				{
					files: ["/repo/a.ts"],
					sole: false,
				},
			],
		]);
	});

	it("keeps the card for two files", () =>
	{
		expect(
			anchors([
				editA("e1"),
				{
					tool: "Write",
					id: "w",
					input:
					{
						file_path: "/repo/b.ts",
						content: "x",
					},
				},
			]),
		).toStrictEqual([
			{
				files: ["/repo/a.ts", "/repo/b.ts"],
				sole: false,
			},
		]);
	});

	it("keeps a sole bare edit's card with tools hidden, where no row carries the edit", () =>
	{
		expect(
			anchors(
				[
					{
						tool: "Write",
						id: "w",
						input:
						{
							file_path: "/repo/a.ts",
							content: "x",
						},
					},
				],
				{
					showTools: false,
				},
			),
		).toStrictEqual([
			{
				files: ["/repo/a.ts"],
				sole: true,
			},
		]);
	});

	describe("a turn that published an artifact (upstream oX artifactPage)", () =>
	{
		const writeA: TurnStep =
		{
			tool: "Write",
			id: "w",
			input:
			{
				file_path: "/repo/a.md",
				content: "x",
			},
		};
		const ARTIFACT_URL = "https://claude.ai/code/artifact/0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d";
		const OTHER_URL = "https://claude.ai/code/artifact/1c6d2e3f-4051-4b6c-9d7e-8f9a0b1c2d3e";
		const artifact = (input: Record<string, unknown>, result?: string, id = "art"): TurnStep => (
		{
			tool: "Artifact",
			id,
			input,
			result: result ?? `Published ${ARTIFACT_URL}`,
		});
		const pages = (steps: TurnStep[]) =>
		{
			const {lines, toolResultMap} = processTranscript(turnRecords(steps), 0);
			return [...collectTurnChanges(lines, toolResultMap).values()].map((change) => change.artifactPage);
		};
		const writeB: TurnStep =
		{
			tool: "Write",
			id: "w2",
			input:
			{
				file_path: "/repo/b.md",
				content: "y",
			},
		};

		describe("artifactPage (upstream L: the last completed publish that didn't open)", () =>
		{
			it("labels the page with the published path's basename without its extension", () =>
			{
				expect(
					pages([
						writeA,
						artifact(
							{
								file_path: "/repo/a.html",
							},
							`Published /repo/research-line.html at ${ARTIFACT_URL}`,
						),
					]),
				).toStrictEqual([
					{
						url: ARTIFACT_URL,
						label: "research-line",
					},
				]);
			});

			it("leaves the label undefined when the output names no path", () =>
			{
				expect(
					pages([
						writeA,
						artifact(
							{
								file_path: "/repo/a.html",
							},
						),
					]),
				).toStrictEqual([
					{
						url: ARTIFACT_URL,
						label: undefined,
					},
				]);
			});

			it("takes the last of two publishes", () =>
			{
				expect(
					pages([
						writeA,
						artifact(
							{
								file_path: "/repo/a.html",
							},
							undefined,
							"art1",
						),
						artifact(
							{
								file_path: "/repo/b.html",
							},
							`Published ${OTHER_URL}`,
							"art2",
						),
					]),
				).toStrictEqual([
					{
						url: OTHER_URL,
						label: undefined,
					},
				]);
			});

			it("ignores a later open of another page", () =>
			{
				expect(
					pages([
						writeA,
						artifact(
							{
								file_path: "/repo/a.html",
							},
							undefined,
							"art1",
						),
						artifact(
							{
								action: "open",
								url: OTHER_URL,
							},
							`Opened the Artifact at ${OTHER_URL}`,
							"art2",
						),
					]),
				).toStrictEqual([
					{
						url: ARTIFACT_URL,
						label: undefined,
					},
				]);
			});

			it("skips a publish whose output says it opened the page, dropping a sole bare edit's card", () =>
			{
				expect(
					pages([
						writeA,
						artifact(
							{
								file_path: "/repo/a.html",
							},
							`Opened the Artifact at ${ARTIFACT_URL}`,
						),
					]),
				).toStrictEqual([]);
			});

			it("is undefined for a turn that published nothing", () =>
			{
				expect(pages([writeA, writeB])).toStrictEqual([undefined]);
			});
		});

		it("keeps a sole bare edit's card", () =>
		{
			expect(
				anchors([
					writeA,
					artifact(
						{
							file_path: "/repo/a.html",
						},
					),
				]),
			).toStrictEqual([
				{
					files: ["/repo/a.md"],
					sole: true,
				},
			]);
		});

		it("drops the card when the artifact was only opened", () =>
		{
			expect(
				anchors([
					writeA,
					artifact(
						{
							action: "open",
							url: "https://claude.ai/code/artifact/0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d",
						},
					),
				]),
			).toStrictEqual([]);
		});

		it("drops the card when the publish failed", () =>
		{
			const {lines, toolResultMap} = processTranscript(
				turnRecords([
					writeA,
					artifact(
						{
							file_path: "/repo/a.html",
						},
					),
				]).map((record) => (isArtifactResult(record) ? withErrorResult(record) : record)),
				0,
			);
			expect([...collectTurnChanges(lines, toolResultMap).values()]).toStrictEqual([]);
		});

		it("drops the card when the output names no artifact", () =>
		{
			expect(
				anchors([
					writeA,
					artifact(
						{
							file_path: "/repo/a.html",
						},
						"Fabricated output",
					),
				]),
			).toStrictEqual([]);
		});
	});

	describe("a sole edit run with a folded notice (upstream gN taskEvents/events)", () =>
	{
		it("keeps the card when a task notification folds into the edit's run", () =>
		{
			const {lines, toolResultMap} = processTranscript(
				[
					...turnRecords([editA("e1")]),
					TASK_NOTICE,
					...turnRecords(
						[
							{
								text: "ok",
							},
						],
						"n",
					).slice(1),
				],
				0,
			);
			expect(
				[...collectTurnChanges(lines, toolResultMap).values()].map((change) => (
				{
					turn: change.turnUuid,
					files: change.files.map((file) => file.path),
					sole: change.soleVisibleEditToolRow,
				})),
			).toStrictEqual([
				{
					turn: "t-u",
					files: ["/repo/a.ts"],
					sole: false,
				},
			]);
		});

		it("keeps the card when the notification arrives as a queued_command attachment", () =>
		{
			const {lines, toolResultMap} = processTranscript(
				[
					...turnRecords([editA("e1")]),
					QUEUED_TASK_NOTICE,
					...turnRecords(
						[
							{
								text: "ok",
							},
						],
						"n",
					).slice(1),
				],
				0,
			);
			expect(
				[...collectTurnChanges(lines, toolResultMap).values()].map((change) => (
				{
					turn: change.turnUuid,
					files: change.files.map((file) => file.path),
					sole: change.soleVisibleEditToolRow,
				})),
			).toStrictEqual([
				{
					turn: "t-u",
					files: ["/repo/a.ts"],
					sole: false,
				},
			]);
		});

		it("drops the card in Verbose, which draws the notification as its own row and the edit bare", () =>
		{
			const {lines, toolResultMap} = processTranscript(
				[
					...turnRecords([editA("e1")]),
					TASK_NOTICE,
					QUEUED_TASK_NOTICE,
					...turnRecords(
						[
							{
								text: "ok",
							},
						],
						"n",
					).slice(1),
				],
				0,
			);
			expect([
				...collectTurnChanges(
					lines,
					toolResultMap,
					{
						verbose: true,
					},
				).values(),
			]).toStrictEqual([]);
		});

		it("drops the card when an agent-completion notification follows the sole edit, which draws its own row", () =>
		{
			const {lines, toolResultMap} = processTranscript(
				[
					...turnRecords([editA("e1")]),
					AGENT_COMPLETION_NOTICE,
					...turnRecords(
						[
							{
								text: "ok",
							},
						],
						"n",
					).slice(1),
				],
				0,
			);
			expect([...collectTurnChanges(lines, toolResultMap).values()]).toStrictEqual([]);
		});

		it("still drops the card when prose comes between the edit and the notification", () =>
		{
			const {lines, toolResultMap} = processTranscript(
				[
					...turnRecords([
						editA("e1"),
						{
							text: "Fabricated progress note",
						},
					]),
					TASK_NOTICE,
					...turnRecords(
						[
							{
								text: "ok",
							},
						],
						"n",
					).slice(1),
				],
				0,
			);
			expect([...collectTurnChanges(lines, toolResultMap).values()]).toStrictEqual([]);
		});
	});

	it("leaves out a turn that is still in progress, but not earlier finished turns", () =>
	{
		const steps: TurnStep[] = [
			editA("e1"),
			{
				tool: "Bash",
				id: "b",
				input:
				{
					command: "ls",
				},
			},
		];
		const {lines, toolResultMap} = processTranscript([...turnRecords(steps, "t1"), ...turnRecords(steps, "t2")], 0);
		const turns = (turnInProgress: boolean) =>
			[
				...collectTurnChanges(
					lines,
					toolResultMap,
					{
						turnInProgress,
					},
				).values(),
			].map((change) => change.turnUuid);
		expect(
			{
				finished: turns(false),
				inProgress: turns(true),
			},
		).toStrictEqual(
			{
				finished: ["t1-u", "t2-u"],
				inProgress: ["t1-u"],
			},
		);
	});
});

describe("SessionChat end-of-turn card", () =>
{
	it("leads the last turn's card with its published artifact and offers no Undo", () =>
	{
		const {lines, toolResultMap} = processTranscript(
			turnRecords([
				{
					tool: "Write",
					id: "w",
					input:
					{
						file_path: "/repo/a.md",
						content: "x",
					},
				},
				{
					tool: "Artifact",
					id: "art",
					input:
					{
						file_path: "/repo/a.html",
					},
					result: "Published /repo/a.html at https://claude.ai/code/artifact/0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d",
				},
				{
					text: "done",
				},
			]),
			0,
		);
		const {container} = render(
			<SettingsProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					shouldScrollToEnd={false}
				/>
			</SettingsProvider>,
		);
		const cards = [...container.querySelectorAll<HTMLElement>("[data-turn-changes-card]")];
		expect(
			cards.map((card) => (
			{
				lead: card.querySelector("li")?.textContent,
				undo: within(card).queryAllByRole(
					"button",
					{
						name: "Undo",
					},
				).length,
			})),
		).toStrictEqual([
			{
				lead: "aArtifactOpen",
				undo: 0,
			},
		]);
	});

	it("draws no card for a turn whose only tools are two Edits of one file, drawn as one row with the summed stats", () =>
	{
		const {lines, toolResultMap} = processTranscript(
			turnRecords([
				{
					tool: "Edit",
					id: "e1",
					input:
					{
						file_path: "/repo/a.ts",
						old_string: "a",
						new_string: "b\nc",
					},
				},
				{
					tool: "Edit",
					id: "e2",
					input:
					{
						file_path: "/repo/a.ts",
						old_string: "d",
						new_string: "e\nf\ng",
					},
				},
				{
					text: "done",
				},
			]),
			0,
		);
		const {container} = render(
			<SettingsProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					shouldScrollToEnd={false}
				/>
			</SettingsProvider>,
		);
		expect(
			{
				cards: container.querySelectorAll("[data-turn-changes-card]").length,
				rows: [
					...container.querySelectorAll('[data-tool-row] > [role="button"], [data-tool-row] > button'),
				].map((row) => row.textContent),
			},
		).toStrictEqual(
			{
				cards: 0,
				rows: ["Editeda.ts+5−25 added, 2 removed"],
			},
		);
	});

	it("draws no card for Hello2's last turn, whose plan Write is a sole bare edit row", () =>
	{
		const {lines, toolResultMap} = processTranscript(turnRecords(HELLO2_LAST_TURN), 0);
		const {container} = render(
			<SettingsProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					shouldScrollToEnd={false}
				/>
			</SettingsProvider>,
		);
		expect(container.querySelectorAll("[data-turn-changes-card]").length).toBe(0);
	});

	it("draws one card when a task notification folds into a sole edit's run, which then is a summary row", () =>
	{
		const {lines, toolResultMap} = processTranscript(
			[
				...turnRecords([
					{
						tool: "Edit",
						id: "e1",
						input:
						{
							file_path: "/repo/a.ts",
							old_string: "old",
							new_string: "new",
						},
					},
				]),
				TASK_NOTICE,
				...turnRecords(
					[
						{
							text: "ok",
						},
					],
					"n",
				).slice(1),
			],
			0,
		);
		const {container} = render(
			<SettingsProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					shouldScrollToEnd={false}
				/>
			</SettingsProvider>,
		);
		expect(
			{
				cards: container.querySelectorAll("[data-turn-changes-card]").length,
				rows: [
					...container.querySelectorAll('[data-tool-row] > [role="button"], [data-tool-row] > button'),
				].map((row) => row.textContent),
			},
		).toStrictEqual(
			{
				cards: 1,
				rows: ["Edited a.ts, finished a background command+1−11 added, 1 removed"],
			},
		);
	});

	it("draws no card when an agent-completion notification follows the sole edit, which stays a bare row", () =>
	{
		const {lines, toolResultMap} = processTranscript(
			[
				...turnRecords([
					{
						tool: "Edit",
						id: "e1",
						input:
						{
							file_path: "/repo/a.ts",
							old_string: "old",
							new_string: "new",
						},
					},
				]),
				AGENT_COMPLETION_NOTICE,
				...turnRecords(
					[
						{
							text: "ok",
						},
					],
					"n",
				).slice(1),
			],
			0,
		);
		const {container} = render(
			<SettingsProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					shouldScrollToEnd={false}
				/>
			</SettingsProvider>,
		);
		expect(
			{
				cards: container.querySelectorAll("[data-turn-changes-card]").length,
				rows: [
					...container.querySelectorAll('[data-tool-row] > [role="button"], [data-tool-row] > button'),
				].map((row) => row.textContent),
			},
		).toStrictEqual(
			{
				cards: 0,
				rows: ["Editeda.ts+1−11 added, 1 removed"],
			},
		);
	});

	it("draws no card in Verbose, where the notification is its own row and the sole edit stays bare", () =>
	{
		const {lines, toolResultMap} = processTranscript(
			[
				...turnRecords([
					{
						tool: "Edit",
						id: "e1",
						input:
						{
							file_path: "/repo/a.ts",
							old_string: "old",
							new_string: "new",
						},
					},
				]),
				TASK_NOTICE,
				...turnRecords(
					[
						{
							text: "ok",
						},
					],
					"n",
				).slice(1),
			],
			0,
		);
		const {container} = render(
			<SettingsProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					shouldScrollToEnd={false}
					transcriptMode="verbose"
				/>
			</SettingsProvider>,
		);
		expect(container.querySelectorAll("[data-turn-changes-card]").length).toBe(0);
	});

	it("still shows Hello2's +4 −4 on the turn's row after the card is dropped", () =>
	{
		const {lines, toolResultMap} = processTranscript(turnRecords(HELLO2_LAST_TURN), 0);
		const {container} = render(
			<SettingsProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					shouldScrollToEnd={false}
				/>
			</SettingsProvider>,
		);
		expect(
			[...container.querySelectorAll('[data-cds="DiffIndicator"]')].map((stat) => stat.textContent),
		).toStrictEqual(["+4−44 added, 4 removed"]);
	});

	it("offers Undo only on the last turn's card, and on none when the session is archived", () =>
	{
		const turn = (prefix: string): unknown[] =>
			turnRecords(
				[
					{
						tool: "Edit",
						id: `${prefix}-e1`,
						input:
						{
							file_path: "/repo/a.ts",
							old_string: "a",
							new_string: "b",
						},
					},
					{
						tool: "Edit",
						id: `${prefix}-e2`,
						input:
						{
							file_path: "/repo/b.ts",
							old_string: "a",
							new_string: "b",
						},
					},
				],
				prefix,
			);
		const {lines, toolResultMap} = processTranscript([...turn("t1"), ...turn("t2")], 0);
		const undoByCard = (archived: boolean) =>
		{
			const {container, unmount} = render(
				<SettingsProvider>
					<SessionChat
						sessionId="test-session"
						lines={lines}
						toolResultMap={toolResultMap}
						shouldScrollToEnd={false}
						archived={archived}
					/>
				</SettingsProvider>,
			);
			const result = [...container.querySelectorAll<HTMLElement>("[data-turn-changes-card]")].map(
				(card) =>
					within(card).queryByRole(
						"button",
						{
							name: "Undo",
						},
					) !== null,
			);
			unmount();
			return result;
		};
		expect(
			{
				live: undoByCard(false),
				archived: undoByCard(true),
			},
		).toStrictEqual(
			{
				live: [false, true],
				archived: [false, false],
			},
		);
	});

	it("renders the card inside the turn's final text entry", () =>
	{
		const {lines, toolResultMap} = processTranscript(EDIT_RECORDS, 0);
		const {container} = render(
			<SettingsProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					shouldScrollToEnd={false}
				/>
			</SettingsProvider>,
		);

		const cards = [...container.querySelectorAll("[data-turn-changes-card]")].map((card) => (
		{
			entry: card.closest("[data-record-index]")?.getAttribute("data-record-index"),
			text: card.textContent,
		}));
		expect(cards).toStrictEqual([
			{
				entry: "5",
				text: "Edited 2 filescache.ts2 additions, 1 deletion+2−1index.ts1 addition, 0 deletions+1Total3 additions, 1 deletion+3−1",
			},
		]);
	});
});

function changesWith(fileCount: number): TurnChanges
{
	const files = Array.from(
		{
			length: fileCount,
		},
		(_, index) => (
		{
			path: `/repo/src/file-${index + 1}.ts`,
			added: index + 1,
			removed: 1,
			created: false,
		}),
	);
	return {
		turnUuid: "u-1",
		anchorLineIndex: 5,
		files,
		added: files.reduce((sum, file) => sum + file.added, 0),
		removed: fileCount,
		soleVisibleEditToolRow: false,
	};
}

function fileRowNames(): string[]
{
	return screen.getAllByRole("link").map((link) => link.textContent);
}

function fileRowTexts(): string[]
{
	return screen.getAllByRole("link").map((link) => link.closest("li")?.textContent ?? "");
}

describe("TurnChangesCard", () =>
{
	it("shows three rows, then a See all toggle that opens the Changes pane and expands, and Show less collapses", () =>
	{
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
			DOMRect.fromRect(
				{
					x: 0,
					y: 0,
					width: 1200,
					height: 800,
				},
			),
		);
		const unregister = registerPane(
			"changes",
			{
				title: "Changes",
				render: () => <div data-testid="changes-pane">Changes pane</div>,
			},
		);
		const requests: unknown[] = [];
		const listener = (event: Event) => requests.push((event as CustomEvent).detail);
		window.addEventListener(CHANGES_SCOPE_REQUEST_EVENT, listener);
		const changes =
		{
			...changesWith(5),
			turnUuid: "u-toggle",
		};
		const tree = (
			<SettingsProvider>
				<TileHost
					sessionId="toggle-session"
					onExpandWithoutPane={() =>
					{
					}}
				>
					<TurnChangesCard sessionId="toggle-session" changes={changes} undoable />
				</TileHost>
			</SettingsProvider>
		);
		try
		{
			const {unmount} = render(tree);
			const items = () =>
				within(
					screen.getByRole(
						"list",
						{
							name: "Edited 5 files",
						},
					),
				)
					.getAllByRole("listitem")
					.map((item) => item.textContent);
			const toggle = () =>
				screen.getByRole(
					"button",
					{
						name: /^(See all|Show less)/,
					},
				);
			const before =
			{
				items: items(),
				expanded: toggle().getAttribute("aria-expanded"),
			};
			act(() =>
			{
				fireEvent.click(toggle());
			});
			const afterOpen =
			{
				items: items(),
				expanded: toggle().getAttribute("aria-expanded"),
				opened: screen.queryByTestId("changes-pane")?.textContent,
				requests: [...requests],
			};
			unmount();
			render(tree);
			const remounted = items();
			act(() =>
			{
				fireEvent.click(toggle());
			});

			expect(
				{
					before,
					afterOpen,
					remounted,
					afterCollapse:
					{
						items: items(),
						expanded: toggle().getAttribute("aria-expanded"),
						requests,
					},
				},
			).toStrictEqual(
				{
					before:
					{
						items: [
							"file-1.ts1 addition, 1 deletion+1\u22121",
							"file-2.ts2 additions, 1 deletion+2\u22121",
							"file-3.ts3 additions, 1 deletion+3\u22121",
							"See all15 additions, 5 deletions+15\u22125",
						],
						expanded: "false",
					},
					afterOpen:
					{
						items: [
							"file-1.ts1 addition, 1 deletion+1\u22121",
							"file-2.ts2 additions, 1 deletion+2\u22121",
							"file-3.ts3 additions, 1 deletion+3\u22121",
							"file-4.ts4 additions, 1 deletion+4\u22121",
							"file-5.ts5 additions, 1 deletion+5\u22121",
							"Show less15 additions, 5 deletions+15\u22125",
						],
						expanded: "true",
						opened: "Changes pane",
						requests: [
							{
								sessionId: "toggle-session",
								scope: "turn:u-toggle",
							},
						],
					},
					remounted: [
						"file-1.ts1 addition, 1 deletion+1\u22121",
						"file-2.ts2 additions, 1 deletion+2\u22121",
						"file-3.ts3 additions, 1 deletion+3\u22121",
						"file-4.ts4 additions, 1 deletion+4\u22121",
						"file-5.ts5 additions, 1 deletion+5\u22121",
						"Show less15 additions, 5 deletions+15\u22125",
					],
					afterCollapse:
					{
						items: [
							"file-1.ts1 addition, 1 deletion+1\u22121",
							"file-2.ts2 additions, 1 deletion+2\u22121",
							"file-3.ts3 additions, 1 deletion+3\u22121",
							"See all15 additions, 5 deletions+15\u22125",
						],
						expanded: "false",
						requests: [
							{
								sessionId: "toggle-session",
								scope: "turn:u-toggle",
							},
						],
					},
				},
			);
		}
		finally
		{
			window.removeEventListener(CHANGES_SCOPE_REQUEST_EVENT, listener);
			unregister();
		}
	});

	it("labels the closing row Total, with no button, at three files when no pane can open", () =>
	{
		render(<TurnChangesCard sessionId="test-session" changes={changesWith(3)} undoable />);
		const closing = screen.getAllByRole("listitem").at(-1)!;

		expect(
			{
				rows: fileRowTexts(),
				toggles: screen.queryAllByRole(
					"button",
					{
						expanded: false,
					},
				).length,
				closing: closing.textContent,
				closingButton: within(closing).queryByRole("button"),
			},
		).toStrictEqual(
			{
				rows: [
					"file-1.ts1 addition, 1 deletion+1\u22121",
					"file-2.ts2 additions, 1 deletion+2\u22121",
					"file-3.ts3 additions, 1 deletion+3\u22121",
				],
				toggles: 0,
				closing: "Total6 additions, 3 deletions+6\u22123",
				closingButton: null,
			},
		);
	});

	it("draws a single file as upstream's outlined card with no header: the row, then Undo and the stats", () =>
	{
		render(<TurnChangesCard sessionId="test-session" changes={changesWith(1)} undoable />);
		expect(
			{
				header: screen.queryByText(/^Edited/),
				list: screen.getByRole("list").getAttribute("aria-label"),
				rows: screen.getAllByRole("listitem").map((item) => item.textContent),
				links: fileRowNames(),
				more: screen.queryByRole(
					"button",
					{
						name: /Show \d+ more/,
					},
				),
				icons: Array.from(screen.getByRole("listitem").querySelectorAll("svg"), (icon) =>
					icon.getAttribute("class"),
				),
			},
		).toStrictEqual(
			{
				header: null,
				list: "Edited a file",
				rows: ["file-1.tsUndo1 addition, 1 deletion+1\u22121"],
				links: ["file-1.ts"],
				more: null,
				icons: ["lucide lucide-code-xml lucide-code-2 shrink-0"],
			},
		);
	});

	it("builds both card forms from upstream's shell, row and trailing classes", () =>
	{
		const CARD = [
			"mt-1",
			"flex",
			"w-full",
			"select-text",
			"flex-col",
			"gap-1",
			"rounded-r7",
			"px-2",
			"py-1",
			"text-body",
			"shadow-[inset_0_0_0_1px_var(--color-border)]",
		];
		const ITEM = ["relative", "-mx-1", "flex", "min-w-0", "items-center", "gap-2", "px-2"];
		const CONTROL = [
			"flex",
			"min-h-7",
			"min-w-0",
			"grow",
			"items-center",
			"before:absolute",
			"before:inset-0",
			"before:rounded-r5",
			"before:content-['']",
			"text-start",
			"hover:before:bg-fill-ghost-hover",
			"focus-visible:before:shadow-focus",
			"focus-visible:outline-hidden",
		];
		const TRAILING = ["pointer-events-none", "relative", "flex", "shrink-0", "items-center", "gap-1"];
		const shape = (files: number) =>
		{
			const {container, unmount} = render(
				<TurnChangesCard sessionId="test-session" changes={changesWith(files)} undoable />,
			);
			const card = container.querySelector<HTMLElement>("[data-turn-changes-card]")!;
			const [item] = within(card).getAllByRole("listitem");
			const control = within(item!).getByRole("link");
			const trailing = item!.lastElementChild!;
			const result =
			{
				card: card.className.split(" "),
				item: item!.className.split(" "),
				control: control.className.split(" "),
				trailing: trailing.className.split(" "),
				trailingParts: Array.from(trailing.children, (child) => [child.className, child.textContent]),
				chevrons: card.querySelectorAll(".lucide-chevron-right, [data-chevron]").length,
				stats: trailing.querySelector(".tabular-nums")?.className,
			};
			unmount();
			return result;
		};

		expect(
			{
				single: shape(1),
				multi: shape(2),
			},
		).toStrictEqual(
			{
				single:
				{
					card: CARD,
					item: ITEM,
					control: CONTROL,
					trailing: TRAILING,
					trailingParts: [
						["pointer-events-auto flex items-center gap-1", "Undo"],
						["flex items-center gap-2.5", "1 addition, 1 deletion+1\u22121"],
					],
					chevrons: 0,
					stats: "tabular-nums [font-feature-settings:'case'] flex shrink-0 items-center gap-0.5",
				},
				multi:
				{
					card: CARD,
					item: ITEM,
					control: CONTROL,
					trailing: TRAILING,
					trailingParts: [["flex items-center gap-2.5", "1 addition, 1 deletion+1\u22121"]],
					chevrons: 0,
					stats: "tabular-nums [font-feature-settings:'case'] flex shrink-0 items-center gap-0.5 text-body",
				},
			},
		);
	});

	it('tooltips the single-file row "View this turn\'s changes" inside a pane host, as upstream', () =>
	{
		vi.useFakeTimers();
		try
		{
			render(
				<SettingsProvider>
					<TileHost
						sessionId="turn-card-tooltip"
						onExpandWithoutPane={() =>
						{
						}}
					>
						<TurnChangesCard sessionId="turn-card-tooltip" changes={changesWith(1)} undoable />
					</TileHost>
				</SettingsProvider>,
			);
			const row = screen.getByRole(
				"button",
				{
					name: /^file-1\.ts/,
				},
			);
			fireEvent.pointerEnter(row.parentElement!);
			act(() =>
			{
				vi.advanceTimersByTime(400);
			});
			expect(
				{
					tooltip: screen.queryByRole("tooltip")?.textContent,
					title: row.getAttribute("title"),
				},
			).toStrictEqual(
				{
					tooltip: "View this turn's changes",
					title: null,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("uses upstream's U+2212 minus in the row stats and the closing Total row", () =>
	{
		const {container} = render(<TurnChangesCard sessionId="test-session" changes={changesWith(2)} undoable />);
		expect(container.querySelector("[data-turn-changes-card]")?.textContent).toBe(
			"Edited 2 filesUndofile-1.ts1 addition, 1 deletion+1\u22121file-2.ts2 additions, 1 deletion+2\u22121Total3 additions, 2 deletions+3\u22122",
		);
	});

	it("groups only the sr counts, leaving the stat digits ungrouped (upstream useGrouping:false)", () =>
	{
		const {container} = render(
			<TurnChangesCard
				sessionId="test-session"
				changes={changesOf([
					{
						path: "/repo/a.ts",
						added: 1234,
						removed: 5,
					},
					{
						path: "/repo/b.ts",
						added: 1,
						removed: 0,
					},
				])}
				undoable={false}
			/>,
		);
		expect(container.querySelector("[data-turn-changes-card]")?.textContent).toBe(
			"Edited 2 filesa.ts1,234 additions, 5 deletions+1234\u22125b.ts1 addition, 0 deletions+1Total1,235 additions, 5 deletions+1235\u22125",
		);
	});

	it("draws upstream's summary card: 13/19 text on the card, 16px icons and body-size git stats", () =>
	{
		const {container} = render(<TurnChangesCard sessionId="test-session" changes={changesWith(2)} undoable />);
		const card = container.querySelector<HTMLElement>("[data-turn-changes-card]")!;
		const [item] = screen.getAllByRole("listitem");

		expect(
			{
				card: card.classList.contains("text-body"),
				title: screen.getByText("Edited 2 files").className,
				icon: item?.querySelector("svg")?.getAttribute("class"),
				iconSize: [item?.querySelector("svg")?.style.width, item?.querySelector("svg")?.style.height],
				name: within(item!).getByText("file-1.ts").className,
				stats: within(item!).getByText("+1").parentElement?.parentElement?.className,
				statColors: Array.from(
					within(item!).getByText("+1").parentElement!.children,
					(glyph) => glyph.className,
				),
				total: within(card).getByText("Total").className,
				totalStats: within(card).getByText("+3").parentElement?.parentElement?.className,
			},
		).toStrictEqual(
			{
				card: true,
				title: "min-w-0 truncate text-primary",
				icon: "lucide lucide-code-xml lucide-code-2 shrink-0",
				iconSize: ["16px", "16px"],
				name: "min-w-0 truncate text-primary",
				stats: "tabular-nums [font-feature-settings:'case'] flex shrink-0 items-center gap-0.5 text-body",
				statColors: ["text-git-added", "text-git-removed"],
				total: "min-w-0 truncate text-primary",
				totalStats: "tabular-nums [font-feature-settings:'case'] flex shrink-0 items-center gap-0.5",
			},
		);
	});

	it("draws each multi-file row's own 16px monochrome glyph, never a coloured icon or the generic FileText", () =>
	{
		localStorage.setItem("ccp-code-theme-light", "github-light");
		const changes = changesWith(2);
		changes.files = [
			{
				path: "/repo/package.json",
				added: 1,
				removed: 1,
				created: false,
			},
			{
				path: "/repo/README.md",
				added: 2,
				removed: 1,
				created: false,
			},
		];
		const {container} = render(<TurnChangesCard sessionId="test-session" changes={changes} undoable />);
		expect(
			{
				rows: screen.getAllByRole("link").map((link) =>
				{
					const icon = link.querySelector<SVGSVGElement>("svg");
					return {
						width: icon?.style.width,
						className: icon?.getAttribute("class"),
					};
				}),
				coloured: container.querySelectorAll("[data-file-type-icon]").length,
				fileText: container.querySelectorAll(".lucide-file-text").length,
			},
		).toStrictEqual(
			{
				rows: [
					{
						width: "16px",
						className: "lucide lucide-code-xml lucide-code-2 shrink-0",
					},
					{
						width: "16px",
						className: "lucide lucide-sticky-note shrink-0",
					},
				],
				coloured: 0,
				fileText: 0,
			},
		);
	});

	it("links each file row to the file viewer", () =>
	{
		render(<TurnChangesCard sessionId="test-session" changes={changesWith(2)} undoable />);
		expect(
			screen.getAllByRole("link").map((link) => (
			{
				href: link.getAttribute("href"),
				title: link.getAttribute("title"),
				navigates: link.getAttribute("data-transcript-step-navigates"),
			})),
		).toStrictEqual([
			{
				href: fileViewerPath("/repo/src/file-1.ts"),
				title: "/repo/src/file-1.ts",
				navigates: "",
			},
			{
				href: fileViewerPath("/repo/src/file-2.ts"),
				title: "/repo/src/file-2.ts",
				navigates: "",
			},
		]);
	});

	it("opens the Changes pane scoped to the turn from the See all row", () =>
	{
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
			DOMRect.fromRect(
				{
					x: 0,
					y: 0,
					width: 1200,
					height: 800,
				},
			),
		);
		const unregister = registerPane(
			"changes",
			{
				title: "Changes",
				render: () => <div data-testid="changes-pane">Changes pane</div>,
			},
		);
		const requests: unknown[] = [];
		const listener = (event: Event) => requests.push((event as CustomEvent).detail);
		window.addEventListener(CHANGES_SCOPE_REQUEST_EVENT, listener);
		try
		{
			render(
				<SettingsProvider>
					<TileHost
						sessionId="turn-card-session"
						onExpandWithoutPane={() =>
						{
						}}
					>
						<TurnChangesCard sessionId="turn-card-session" changes={changesWith(2)} undoable />
					</TileHost>
				</SettingsProvider>,
			);
			const before = screen.queryByTestId("changes-pane");
			const card = screen.getByRole(
				"list",
				{
					name: "Edited 2 files",
				},
			).parentElement!;
			const seeAll = within(card).getByRole(
				"button",
				{
					name: /^See all/,
				},
			);
			act(() =>
			{
				fireEvent.click(seeAll);
			});

			expect(
				{
					navigates: seeAll.getAttribute("data-transcript-step-navigates"),
					before,
					opened: screen.queryByTestId("changes-pane")?.textContent,
					scope: loadChangesScope("turn-card-session", "changes"),
					requests,
				},
			).toStrictEqual(
				{
					navigates: "",
					before: null,
					opened: "Changes pane",
					scope: "turn:u-1",
					requests: [
						{
							sessionId: "turn-card-session",
							scope: "turn:u-1",
						},
					],
				},
			);
		}
		finally
		{
			window.removeEventListener(CHANGES_SCOPE_REQUEST_EVENT, listener);
			unregister();
		}
	});

	it("opens the Changes pane scoped to the turn from a single-file row", () =>
	{
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
			DOMRect.fromRect(
				{
					x: 0,
					y: 0,
					width: 1200,
					height: 800,
				},
			),
		);
		const unregister = registerPane(
			"changes",
			{
				title: "Changes",
				render: () => <div data-testid="changes-pane">Changes pane</div>,
			},
		);
		try
		{
			render(
				<SettingsProvider>
					<TileHost
						sessionId="turn-card-single"
						onExpandWithoutPane={() =>
						{
						}}
					>
						<TurnChangesCard sessionId="turn-card-single" changes={changesWith(1)} undoable />
					</TileHost>
				</SettingsProvider>,
			);
			const row = screen.getByRole(
				"button",
				{
					name: /^file-1\.ts/,
				},
			);
			act(() =>
			{
				fireEvent.click(row);
			});
			expect(
				{
					navigates: row.getAttribute("data-transcript-step-navigates"),
					opened: screen.queryByTestId("changes-pane")?.textContent,
					scope: loadChangesScope("turn-card-single", "changes"),
				},
			).toStrictEqual(
				{
					navigates: "",
					opened: "Changes pane",
					scope: "turn:u-1",
				},
			);
		}
		finally
		{
			unregister();
		}
	});

	it("draws upstream's static multi-file header, a 1px divider, and See all as the list's last row", () =>
	{
		render(
			<SettingsProvider>
				<TileHost
					sessionId="turn-card-header"
					onExpandWithoutPane={() =>
					{
					}}
				>
					<TurnChangesCard sessionId="turn-card-header" changes={changesWith(2)} undoable />
				</TileHost>
			</SettingsProvider>,
		);
		const list = screen.getByRole(
			"list",
			{
				name: "Edited 2 files",
			},
		);
		const card = list.parentElement!;
		const [header, divider] = Array.from(card.children) as HTMLElement[];
		const items = within(list).getAllByRole("listitem");
		const seeAllItem = items.at(-1)!;

		expect(
			{
				header: header!.className,
				headerTag: header!.tagName,
				headerButtons: within(header!)
					.getAllByRole("button")
					.map((button) => button.textContent),
				title: within(header!).getByText("Edited 2 files").className,
				divider: [divider!.className, divider!.getAttribute("aria-hidden"), divider!.childNodes.length],
				items: items.map((item) => item.textContent),
				seeAllLabel: within(seeAllItem).getByText("See all").className,
				seeAllButton: within(seeAllItem).getByRole("button").textContent,
				buttonsOutsideList: within(card)
					.getAllByRole("button")
					.filter((button) => !list.contains(button))
					.map((button) => button.textContent),
			},
		).toStrictEqual(
			{
				header: "flex h-control min-w-0 items-center justify-between gap-2 px-1",
				headerTag: "DIV",
				headerButtons: ["Undo"],
				title: "min-w-0 truncate text-primary",
				divider: ["-mx-[7px] h-px shrink-0 bg-alpha-2", "true", 0],
				items: [
					"file-1.ts1 addition, 1 deletion+1\u22121",
					"file-2.ts2 additions, 1 deletion+2\u22121",
					"See all3 additions, 2 deletions+3\u22122",
				],
				seeAllLabel: "min-w-0 truncate text-primary",
				seeAllButton: "See all3 additions, 2 deletions+3\u22122",
				buttonsOutsideList: ["Undo"],
			},
		);
	});

	it("renders a static header outside a pane host", () =>
	{
		render(<TurnChangesCard sessionId="test-session" changes={changesWith(2)} undoable />);
		expect(
			screen.queryByRole(
				"button",
				{
					name: /^Edited/,
				},
			),
		).toBeNull();
	});
});

function jsonResponse(body: unknown, status = 200): Response
{
	return new Response(
		JSON.stringify(body),
		{
			status,
			headers:
			{
				"Content-Type": "application/json",
			},
		},
	);
}

interface FetchCall
{
	url: string;
	method: string;
	body: unknown;
}

function stubFetch(responses: Response[]): FetchCall[]
{
	const calls: FetchCall[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) =>
		{
			calls.push(
				{
					url,
					method: init?.method ?? "GET",
					body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
				},
			);
			const next = responses.shift();
			if (next === undefined) return Promise.reject(new Error(`Unexpected fetch ${url}`));
			return Promise.resolve(next);
		}),
	);
	return calls;
}

const READY_PREVIEW =
{
	files: [
		{
			path: "/repo/src/file-1.ts",
			status: "modified",
			state: "ready",
		},
		{
			path: "/repo/src/file-2.ts",
			status: "added",
			state: "ready",
		},
	],
};

describe("TurnChangesCard Undo", () =>
{
	function undoTooltipOnFocus(files: number, send: ((text: string) => void) | null)
	{
		vi.useFakeTimers();
		try
		{
			render(
				<TurnUndoSendContext.Provider value={send}>
					<TurnChangesCard sessionId="s-look" changes={changesWith(files)} undoable />
				</TurnUndoSendContext.Provider>,
			);
			const undo = screen.getByRole(
				"button",
				{
					name: "Undo",
				},
			);
			const mouseDown = fireEvent.mouseDown(undo);
			act(() =>
			{
				undo.focus();
			});
			act(() =>
			{
				vi.advanceTimersByTime(400);
			});
			return {
				anatomy: cdsButtonAnatomy(undo),
				mouseDownPrevented: !mouseDown,
				tooltip: screen.queryByRole("tooltip")?.textContent,
				wrapped: undo.parentElement?.classList.contains("inline-flex"),
			};
		}
		finally
		{
			vi.useRealTimers();
		}
	}

	it("draws a one-file card's Undo always visible in upstream's ghost look, tooltipped and not taking focus", () =>
	{
		expect(undoTooltipOnFocus(1, () => {})).toStrictEqual(
			{
				anatomy: restingCdsButton("ghost", "Undo", "default", "text-muted-as-secondary hover:text-secondary"),
				mouseDownPrevented: true,
				tooltip: "Ask Claude to undo this turn\u2019s file changes",
				wrapped: false,
			},
		);
	});

	it("pushes a multi-file card's Undo flush to the card edge", () =>
	{
		expect(undoTooltipOnFocus(2, () => {})).toStrictEqual(
			{
				anatomy: restingCdsButton(
					"ghost",
					"Undo",
					"default",
					"me-outset [--cds-outset-x:min(var(--cds-pad-md),var(--cds-button-pad-max,var(--cds-pad-md)))] text-muted-as-secondary hover:text-secondary",
				),
				mouseDownPrevented: true,
				tooltip: "Ask Claude to undo this turn\u2019s file changes",
				wrapped: false,
			},
		);
	});

	it("tooltips the no-live-pane fallback Undo with its own text", () =>
	{
		expect(undoTooltipOnFocus(2, null).tooltip).toStrictEqual("Undo this turn's file changes");
	});

	it("Undo sends the undo prompt when the session has a live pane", () =>
	{
		const calls = stubFetch([]);
		const send = vi.fn<(text: string) => void>();
		render(
			<TurnUndoSendContext.Provider value={send}>
				<TurnChangesCard sessionId="s-1" changes={changesWith(2)} undoable />
			</TurnUndoSendContext.Provider>,
		);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Undo",
				},
			),
		);

		expect(
			{
				sent: send.mock.calls,
				calls,
				dialog: screen.queryByRole("alertdialog"),
				undoDisabled: screen
					.getByRole(
						"button",
						{
							name: "Undo",
						},
					)
					.hasAttribute("disabled"),
			},
		).toStrictEqual(
			{
				sent: [
					[
						[
							"Undo the changes you made to these 2 files in your last turn and restore them to their previous state:",
							"- `/repo/src/file-1.ts`",
							"- `/repo/src/file-2.ts`",
						].join("\n"),
					],
				],
				calls: [],
				dialog: null,
				undoDisabled: false,
			},
		);
	});

	it("Undo on a one-file card sends the one-file prompt", () =>
	{
		const send = vi.fn<(text: string) => void>();
		render(
			<TurnUndoSendContext.Provider value={send}>
				<TurnChangesCard sessionId="s-1" changes={changesWith(1)} undoable />
			</TurnUndoSendContext.Provider>,
		);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Undo",
				},
			),
		);

		expect(send.mock.calls).toStrictEqual([
			[
				"Undo the changes you made to `/repo/src/file-1.ts` in your last turn and restore it to its previous state.",
			],
		]);
	});

	it("lists the files in a confirm dialog and reverts them on confirm", async () =>
	{
		const calls = stubFetch([
			jsonResponse(READY_PREVIEW),
			jsonResponse(
				{
					reverted: ["/repo/src/file-1.ts", "/repo/src/file-2.ts"],
				},
			),
		]);
		const toast = vi.fn<(options: ToastOptions) => void>();
		const {container} = render(
			<ToastContext.Provider value={toast}>
				<TurnChangesCard sessionId="s-1" changes={changesWith(2)} undoable />
			</ToastContext.Provider>,
		);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Undo",
				},
			),
		);
		const dialog = await screen.findByRole("alertdialog");
		const listed = within(dialog)
			.getAllByRole("listitem")
			.map((item) => item.textContent);
		fireEvent.click(
			within(dialog).getByRole(
				"button",
				{
					name: "Undo changes",
				},
			),
		);
		await vi.waitFor(() =>
		{
			expect(toast).toHaveBeenCalled();
		});
		const card = container.querySelector<HTMLElement>("[data-turn-changes-card]")!;

		expect(
			{
				title: within(dialog).getByRole("heading").textContent,
				listed,
				toasts: toast.mock.calls,
				inline: within(card).queryAllByRole("status").concat(within(card).queryAllByRole("alert")),
				calls,
			},
		).toStrictEqual(
			{
				title: "Undo changes from this turn?",
				listed: ["file-1.ts", "file-2.ts"],
				toasts: [
					[
						{
							kind: "success",
							message: "Reverted 2 files",
						},
					],
				],
				inline: [],
				calls: [
					{
						url: "/api/sessions/s-1/turn-undo?turn=u-1",
						method: "GET",
						body: null,
					},
					{
						url: "/api/sessions/s-1/turn-undo",
						method: "POST",
						body:
						{
							turn: "u-1",
							confirm: true,
						},
					},
				],
			},
		);
	});

	it("writes nothing when the dialog is cancelled", async () =>
	{
		const calls = stubFetch([jsonResponse(READY_PREVIEW)]);
		render(<TurnChangesCard sessionId="s-1" changes={changesWith(2)} undoable />);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Undo",
				},
			),
		);
		const dialog = await screen.findByRole("alertdialog");
		fireEvent.click(
			within(dialog).getByRole(
				"button",
				{
					name: "Cancel",
				},
			),
		);

		expect(calls.map((call) => call.method)).toStrictEqual(["GET"]);
	});

	it("refuses without a dialog when files changed since the turn", async () =>
	{
		const calls = stubFetch([
			jsonResponse(
				{
					files: [
						{
							path: "/repo/src/file-1.ts",
							status: "modified",
							state: "conflict",
						},
						{
							path: "/repo/src/file-2.ts",
							status: "added",
							state: "ready",
						},
					],
				},
			),
		]);
		const toast = vi.fn<(options: ToastOptions) => void>();
		const {container} = render(
			<ToastContext.Provider value={toast}>
				<TurnChangesCard sessionId="s-1" changes={changesWith(2)} undoable />
			</ToastContext.Provider>,
		);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Undo",
				},
			),
		);
		await vi.waitFor(() =>
		{
			expect(toast).toHaveBeenCalled();
		});
		const card = container.querySelector<HTMLElement>("[data-turn-changes-card]")!;

		expect(
			{
				toasts: toast.mock.calls,
				inline: within(card).queryAllByRole("status").concat(within(card).queryAllByRole("alert")),
				dialog: screen.queryByRole("alertdialog"),
				methods: calls.map((call) => call.method),
			},
		).toStrictEqual(
			{
				toasts: [
					[
						{
							kind: "error",
							message: "Can't undo: file-1.ts changed since this turn.",
						},
					],
				],
				inline: [],
				dialog: null,
				methods: ["GET"],
			},
		);
	});
});

function changesOf(files: Omit<TurnFileChange, "created">[], created = false): TurnChanges
{
	return {
		turnUuid: "u-hints",
		anchorLineIndex: 5,
		files: files.map((file) => (
		{
			...file,
			created,
		})),
		added: files.reduce((sum, file) => sum + file.added, 0),
		removed: files.reduce((sum, file) => sum + file.removed, 0),
		soleVisibleEditToolRow: false,
	};
}

describe("TurnChangesCard stats a11y and folder hints", () =>
{
	it("reads each stat as upstream's sr-only words and hides the +n −n glyphs", () =>
	{
		render(
			<TurnChangesCard
				sessionId="test-session"
				changes={changesOf([
					{
						path: "/repo/a.ts",
						added: 1,
						removed: 0,
					},
					{
						path: "/repo/b.ts",
						added: 2,
						removed: 1,
					},
				])}
				undoable={false}
			/>,
		);
		const stats = (item: HTMLElement) =>
		{
			const stat = item.querySelector(".tabular-nums")!;
			return Array.from(stat.children, (child) => [
				child.className,
				child.getAttribute("aria-hidden"),
				child.textContent,
			]);
		};
		expect(screen.getAllByRole("listitem").map(stats)).toStrictEqual([
			[
				["sr-only", null, "1 addition, 0 deletions"],
				["contents", "true", "+1"],
			],
			[
				["sr-only", null, "2 additions, 1 deletion"],
				["contents", "true", "+2−1"],
			],
			[
				["sr-only", null, "3 additions, 1 deletion"],
				["contents", "true", "+3−1"],
			],
		]);
	});

	it("appends the shortest distinguishing folder to rows whose basenames collide", () =>
	{
		render(
			<TurnChangesCard
				sessionId="test-session"
				changes={changesOf([
					{
						path: "/repo/src/a/index.ts",
						added: 1,
						removed: 0,
					},
					{
						path: "/repo/src/b/index.ts",
						added: 1,
						removed: 0,
					},
					{
						path: "/repo/x/lib/util.ts",
						added: 1,
						removed: 0,
					},
					{
						path: "/repo/y/lib/util.ts",
						added: 1,
						removed: 0,
					},
					{
						path: "/repo/src/other.ts",
						added: 1,
						removed: 0,
					},
				])}
				undoable={false}
			/>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^See all/,
				},
			),
		);
		const hints = screen.getAllByRole("link").map((link) =>
		{
			const name = link.querySelector(".truncate")!;
			const hint = name.querySelector("span");
			return {
				name: name.textContent,
				hint:
					hint === null
						? null
						: [hint.className, Array.from(hint.childNodes, (node) => [node.nodeName, node.textContent])],
			};
		});
		const HINT = "ms-1 text-muted-as-secondary";
		expect(hints).toStrictEqual([
			{
				name: "index.ts, a",
				hint: [
					HINT,
					[
						["SPAN", ", "],
						["#text", "a"],
					],
				],
			},
			{
				name: "index.ts, b",
				hint: [
					HINT,
					[
						["SPAN", ", "],
						["#text", "b"],
					],
				],
			},
			{
				name: "util.ts, x/lib",
				hint: [
					HINT,
					[
						["SPAN", ", "],
						["#text", "x/lib"],
					],
				],
			},
			{
				name: "util.ts, y/lib",
				hint: [
					HINT,
					[
						["SPAN", ", "],
						["#text", "y/lib"],
					],
				],
			},
			{
				name: "other.ts",
				hint: null,
			},
		]);
	});
});

describe("TurnChangesCard header kind (upstream rX)", () =>
{
	it("heads the card Created or Changed when the turn created files, and names a lone file 'a file'", () =>
	{
		const header = (files: TurnFileChange[]) =>
		{
			const {container, unmount} = render(
				<TurnChangesCard
					sessionId="test-session"
					changes={
					{
						...changesOf([]),
						files,
					}}
					undoable={false}
				/>,
			);
			const result =
			{
				header: container.querySelector("[data-turn-changes-card] > div > span")?.textContent ?? null,
				list: screen.getByRole("list").getAttribute("aria-label"),
			};
			unmount();
			return result;
		};
		const file = (path: string, created: boolean): TurnFileChange => (
		{
			path,
			added: 1,
			removed: 0,
			created,
		});
		expect(
			{
				created: header([file("/repo/a.ts", true), file("/repo/b.ts", true)]),
				changed: header([file("/repo/a.ts", true), file("/repo/b.ts", false)]),
				edited: header([file("/repo/a.ts", false), file("/repo/b.ts", false)]),
				createdOne: header([file("/repo/a.ts", true)]),
				editedOne: header([file("/repo/a.ts", false)]),
			},
		).toStrictEqual(
			{
				created:
				{
					header: "Created 2 files",
					list: "Created 2 files",
				},
				changed:
				{
					header: "Changed 2 files",
					list: "Changed 2 files",
				},
				edited:
				{
					header: "Edited 2 files",
					list: "Edited 2 files",
				},
				createdOne:
				{
					header: null,
					list: "Created a file",
				},
				editedOne:
				{
					header: null,
					list: "Edited a file",
				},
			},
		);
	});
});

describe("TurnChangesCard body-size text and ltr stats (upstream nX with the 'type' token)", () =>
{
	it("drops the 12/15 footnote size from Undo, the stats and the folder hint", () =>
	{
		render(
			<TurnChangesCard
				sessionId="test-session"
				changes={changesOf([
					{
						path: "/repo/a/index.ts",
						added: 1,
						removed: 0,
					},
					{
						path: "/repo/b/index.ts",
						added: 1,
						removed: 0,
					},
				])}
				undoable
			/>,
		);
		const [row] = screen.getAllByRole("listitem");
		const classes = (element: Element | null | undefined) =>
			(element?.getAttribute("class") ?? "").split(" ").filter((name) => /^text-\[\d+px\]/.test(name));
		expect(
			{
				undo: classes(
					screen.getByRole(
						"button",
						{
							name: "Undo",
						},
					),
				),
				stats: classes(row!.querySelector(".tabular-nums")),
				hint: classes(row!.querySelector(".text-muted-as-secondary")),
			},
		).toStrictEqual(
			{
				undo: [],
				stats: [],
				hint: [],
			},
		);
	});

	it("pins every stat's +n −n order left-to-right", () =>
	{
		render(
			<TurnChangesCard
				sessionId="test-session"
				changes={changesOf([
					{
						path: "/repo/a.ts",
						added: 1,
						removed: 0,
					},
					{
						path: "/repo/b.ts",
						added: 2,
						removed: 1,
					},
				])}
				undoable={false}
			/>,
		);
		expect(
			Array.from(document.querySelectorAll(".tabular-nums"), (stat) => stat.getAttribute("dir")),
		).toStrictEqual(["ltr", "ltr", "ltr"]);
	});

	it("draws the sole file's FileTypeIcon, the same glyph a multi-file row draws for it, never lucide Code", () =>
	{
		const iconOf = (count: number) =>
		{
			const files = [
				{
					path: "/repo/notes.md",
					added: 1,
					removed: 0,
				},
				{
					path: "/repo/other.ts",
					added: 1,
					removed: 0,
				},
			].slice(0, count);
			const {container, unmount} = render(
				<TurnChangesCard sessionId="test-session" changes={changesOf(files)} undoable={false} />,
			);
			const icon = screen.getAllByRole("listitem")[0]!.querySelector("svg");
			const result =
			{
				className: icon?.getAttribute("class"),
				size: [icon?.style.width, icon?.style.height],
				code: container.querySelectorAll(".lucide-code").length,
			};
			unmount();
			return result;
		};
		const single = iconOf(1);
		expect(
			{
				single,
				multi: iconOf(2),
			},
		).toStrictEqual(
			{
				single,
				multi: single,
			},
		);
		expect(single.code).toBe(0);
	});
});

describe("TurnChangesCard artifact lead row (upstream eQ with artifactPage)", () =>
{
	const URL = "https://claude.ai/code/artifact/0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d";
	const withPage = (fileCount: number, label: string | undefined): TurnChanges => (
	{
		...changesWith(fileCount),
		artifactPage:
		{
			url: URL,
			label,
		},
	});
	const cardOf = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-turn-changes-card]")!;
	const shape = (card: HTMLElement) => (
	{
		rows: [...card.querySelectorAll("li")].map((li) => li.textContent),
		undo: within(card).queryAllByRole(
			"button",
			{
				name: "Undo",
			},
		).length,
		header: within(card).queryAllByText(/^Edited /).length,
		divider: card.querySelectorAll(".h-px").length,
	});

	it("leads a one-file turn's list with the artifact row, with no lone-file form, header, divider or Undo", () =>
	{
		const {container} = render(<TurnChangesCard sessionId="s" changes={withPage(1, "research-line")} undoable />);

		expect(shape(cardOf(container))).toStrictEqual(
			{
				rows: ["research-lineArtifactOpen", "file-1.ts1 addition, 1 deletion+1\u22121"],
				undo: 0,
				header: 0,
				divider: 0,
			},
		);
	});

	it("follows a two-file turn's artifact row with an Edited N files header row and no See all row", () =>
	{
		const {container} = render(<TurnChangesCard sessionId="s" changes={withPage(2, "research-line")} undoable />);

		expect(shape(cardOf(container))).toStrictEqual(
			{
				rows: [
					"research-lineArtifactOpen",
					"Edited 2 files3 additions, 2 deletions+3\u22122",
					"file-1.ts1 addition, 1 deletion+1\u22121",
					"file-2.ts2 additions, 1 deletion+2\u22121",
				],
				undo: 0,
				header: 1,
				divider: 0,
			},
		);
	});

	it('lists all four files when there are exactly four, and past that three rows and a "Show {count} more" toggle', () =>
	{
		const rows = (card: HTMLElement) => [...card.querySelectorAll("li")].map((li) => li.textContent);
		const four = render(<TurnChangesCard sessionId="s" changes={withPage(4, "research-line")} undoable />);
		const fourRows = rows(cardOf(four.container));
		four.unmount();
		const {container} = render(
			<TurnChangesCard
				sessionId="s"
				changes={
				{
					...withPage(5, "research-line"),
					turnUuid: "u-artifact-toggle",
				}}
				undoable
			/>,
		);
		const toggle = screen.getByTestId("turn-output-toggle");
		const collapsed =
		{
			rows: rows(cardOf(container)),
			expanded: toggle.getAttribute("aria-expanded"),
			label: toggle.querySelector(".text-secondary")?.className,
			spacer: toggle.querySelector("[aria-hidden]")?.className,
		};
		act(() =>
		{
			fireEvent.click(toggle);
		});

		expect(
			{
				fourRows,
				collapsed,
				expanded: rows(cardOf(container)).at(-1),
			},
		).toStrictEqual(
			{
				fourRows: [
					"research-lineArtifactOpen",
					"Edited 4 files10 additions, 4 deletions+10\u22124",
					"file-1.ts1 addition, 1 deletion+1\u22121",
					"file-2.ts2 additions, 1 deletion+2\u22121",
					"file-3.ts3 additions, 1 deletion+3\u22121",
					"file-4.ts4 additions, 1 deletion+4\u22121",
				],
				collapsed:
				{
					rows: [
						"research-lineArtifactOpen",
						"Edited 5 files15 additions, 5 deletions+15\u22125",
						"file-1.ts1 addition, 1 deletion+1\u22121",
						"file-2.ts2 additions, 1 deletion+2\u22121",
						"file-3.ts3 additions, 1 deletion+3\u22121",
						"Show 2 more",
					],
					expanded: "false",
					label: "min-w-0 truncate text-secondary",
					spacer: "size-4 shrink-0",
				},
				expanded: "Show less",
			},
		);
	});

	it("draws the Edited N files header row as upstream kG: a yG span inside the row button, ChangesPlusMinus first, and a View changes tooltip only when that label is truncated", () =>
	{
		vi.useFakeTimers();
		render(
			<SettingsProvider>
				<TileHost
					sessionId="artifact-header"
					onExpandWithoutPane={() =>
					{
					}}
				>
					<TurnChangesCard sessionId="artifact-header" changes={withPage(2, "research-line")} undoable />
				</TileHost>
			</SettingsProvider>,
		);
		const header = screen.getByText("Edited 2 files").closest("li")!;
		const button = header.querySelector("button")!;
		const inner = button.firstElementChild!;
		const viewChanges = inner.lastElementChild as HTMLElement;
		const tipAfterHover = () =>
		{
			act(() =>
			{
				fireEvent.pointerEnter(button.parentElement!);
				fireEvent.mouseEnter(button.parentElement!);
				vi.advanceTimersByTime(1000);
			});
			const tip = screen.queryByRole("tooltip")?.textContent ?? null;
			act(() =>
			{
				fireEvent.pointerLeave(button.parentElement!);
				fireEvent.mouseLeave(button.parentElement!);
				vi.advanceTimersByTime(1000);
			});
			return tip;
		};
		const fits = tipAfterHover();
		Object.defineProperty(
			viewChanges,
			"scrollWidth",
			{
				configurable: true,
				value: 80,
			},
		);
		Object.defineProperty(
			viewChanges,
			"clientWidth",
			{
				configurable: true,
				value: 20,
			},
		);
		const truncated = tipAfterHover();
		vi.useRealTimers();

		expect(
			{
				li: header.className,
				button:
				{
					testid: button.getAttribute("data-testid"),
					pin: button.getAttribute("data-transcript-keeps-pin"),
					edge: button.className.includes("@max-sm/edits-title:-me-2"),
					children: button.children.length,
				},
				inner: inner.className,
				parts: [...inner.children].map((child) => child.className),
				iconSvg: inner.children[0]!.querySelector("svg") !== null,
				text: header.textContent,
				fits,
				truncated,
			},
		).toStrictEqual(
			{
				li: "relative -mx-1 flex min-w-0 items-center gap-2 px-2 @container/edits-title",
				button:
				{
					testid: "turn-output-row",
					pin: "",
					edge: true,
					children: 1,
				},
				inner: "relative flex min-w-0 items-center gap-1.5",
				parts: [
					"hidden shrink-0 text-secondary @max-md/edits-title:flex",
					"min-w-0 truncate text-primary",
					"shrink-0 @max-2xs/edits-title:sr-only",
					"ms-1 min-w-0 flex-1 truncate text-secondary @max-md/edits-title:sr-only",
				],
				iconSvg: true,
				text: "Edited 2 files3 additions, 2 deletions+3\u22122View changes",
				fits: null,
				truncated: "View changes",
			},
		);
	});

	it("wraps a header row that can't open the Changes pane in upstream kG's xG span around the yG span", () =>
	{
		render(<TurnChangesCard sessionId="s" changes={withPage(2, "research-line")} undoable />);
		const header = screen.getByText("Edited 2 files").closest("li")!;
		const outer = header.firstElementChild!;
		const inner = outer.firstElementChild!;

		expect(
			{
				children: header.children.length,
				outer: `${outer.tagName} ${outer.className}`,
				inner: `${inner.tagName} ${inner.className}`,
				parts: [...inner.children].map((child) => child.className),
			},
		).toStrictEqual(
			{
				children: 1,
				outer: "SPAN flex min-h-7 min-w-0 grow items-center before:absolute before:inset-0 before:rounded-r5 before:content-['']",
				inner: "SPAN relative flex min-w-0 items-center gap-1.5",
				parts: ["min-w-0 truncate text-primary", "shrink-0"],
			},
		);
	});

	it("opens the artifact in a new tab from Open, a cds secondary xxs button", () =>
	{
		const open = vi.fn<(url: string, target: string, features: string) => void>();
		vi.stubGlobal("open", open);
		render(<TurnChangesCard sessionId="s" changes={withPage(1, "research-line")} undoable={false} />);
		const button = screen.getByRole(
			"button",
			{
				name: "Open artifact research-line",
			},
		);
		fireEvent.click(button);

		expect(
			{
				anatomy: cdsButtonAnatomy(button),
				parent: button.parentElement?.className,
				calls: open.mock.calls,
			},
		).toStrictEqual(
			{
				anatomy: restingCdsButton("secondary", "Open", "xxs"),
				parent: "pointer-events-auto flex items-center gap-1",
				calls: [[URL, "_blank", "noopener,noreferrer"]],
			},
		);
	});

	it("marks the artifact row as upstream DG: opens-artifact, keeps-pin, turn-output-row and text-secondary ink", () =>
	{
		const {container} = render(<TurnChangesCard sessionId="s" changes={withPage(1, "research-line")} undoable />);
		const li = cardOf(container).querySelector("li")!;
		const row = li.querySelector("button")!;
		const inner = row.firstElementChild!;

		expect(
			{
				opens: li.getAttribute("data-opens-artifact"),
				pin: li.getAttribute("data-transcript-keeps-pin"),
				testid: row.getAttribute("data-testid"),
				icon: inner.children[0]!.className,
				detail: inner.children[2]!.className,
				trailing: li.lastElementChild!.className,
			},
		).toStrictEqual(
			{
				opens: URL,
				pin: "",
				testid: "turn-output-row",
				icon: "flex shrink-0 text-secondary",
				detail: "shrink-0 whitespace-nowrap text-secondary",
				trailing: "pointer-events-none relative flex shrink-0 select-none items-center gap-1",
			},
		);
	});

	it("reads Untitled artifact when the publish named no path", () =>
	{
		const {container} = render(<TurnChangesCard sessionId="s" changes={withPage(1, undefined)} undoable />);

		expect(cardOf(container).querySelector("li")?.textContent).toBe("Untitled artifactArtifactOpen");
	});
});
