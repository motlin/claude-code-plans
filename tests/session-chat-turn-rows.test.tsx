// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
import type {TranscriptMode} from "../src/lib/transcript-mode";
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

/**
 * A four-record session. The transcript endpoint serves only the tail of a long
 * session's JSONL, so the same records are rendered both as the whole file and
 * as a window that starts partway in.
 */
const RECORDS = [
	{
		type: "user",
		uuid: "u-1",
		message:
		{
			role: "user",
			content: "Fabricated first question",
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
					type: "text",
					text: "Fabricated first answer",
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
			content: "Fabricated second question",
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
					type: "text",
					text: "Fabricated second answer",
				},
			],
		},
	},
];

function renderWindow(records: unknown[], recordStartIndex: number): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records, recordStartIndex);
	return render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showTranscriptOnly={true}
			shouldScrollToEnd={false}
		/>,
	).container;
}

function recordIndices(container: HTMLElement): (string | null)[]
{
	return Array.from(container.querySelectorAll("[data-record-index]")).map((element) =>
		element.getAttribute("data-record-index"),
	);
}

describe("SessionChat turn rows", () =>
{
	it("carries each turn's session-absolute record index, so a jump lands on the right row whichever window is loaded", () =>
	{
		const wholeFile = recordIndices(renderWindow(RECORDS, 0));
		cleanup();

		expect(
			{
				wholeFile,
				tailWindow: recordIndices(renderWindow(RECORDS.slice(2), 2)),
			},
		).toStrictEqual(
			{
				wholeFile: ["0", "1", "2", "3"],
				tailWindow: ["2", "3"],
			},
		);
	});

	it("gives no turn a URL of its own, matching upstream claude.ai/code, which addresses a session and nothing finer", () =>
	{
		const container = renderWindow(RECORDS, 0);

		expect(
			{
				messageAnchors: container.querySelectorAll("[id^='msg-']").length,
				copyLinkButtons: container.querySelectorAll("button[aria-label='Copy link']").length,
				copyMessageButtons: container.querySelectorAll("[data-message-actions] button[aria-label='Copy']")
					.length,
			},
		).toStrictEqual(
			{
				messageAnchors: 0,
				copyLinkButtons: 0,
				copyMessageButtons: 4,
			},
		);
	});

	it("marks each transcript row with upstream's per-type data-perf-row value", () =>
	{
		const records = [
			{
				type: "agent-name",
				agentName: "Alice",
				sessionId: "test-session",
			},
			{
				type: "user",
				uuid: "u-1",
				message:
				{
					role: "user",
					content: "Fabricated question",
				},
			},
			{
				type: "assistant",
				uuid: "a-tool",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_fabricated",
							name: "Bash",
							input:
							{
								command: "ls",
							},
						},
					],
				},
			},
			{
				type: "user",
				uuid: "u-result",
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "toolu_fabricated",
							content: "fabricated.txt",
						},
					],
				},
			},
			{
				type: "assistant",
				uuid: "a-think",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "thinking",
							thinking: "Fabricated pondering",
							signature: "",
						},
					],
				},
			},
			{
				type: "assistant",
				uuid: "a-text",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Fabricated answer",
						},
					],
				},
			},
		];
		vi.stubGlobal("innerHeight", 4000);
		const {lines, toolResultMap} = processTranscript(records, 0);
		const {container} = render(
			<SessionChat
				sessionId="test-session"
				lines={lines}
				toolResultMap={toolResultMap}
				showSystemBanners
				showThinking
				showTools
				shouldScrollToEnd={false}
			/>,
		);

		expect(
			Array.from(container.querySelectorAll("[data-transcript-entry-index]")).map((row) => (
			{
				testId: row.getAttribute("data-testid"),
				perfRow: row.getAttribute("data-perf-row"),
			})),
		).toStrictEqual([
			{
				testId: "transcript-row",
				perfRow: "marker",
			},
			{
				testId: "transcript-row",
				perfRow: "human",
			},
			{
				testId: "transcript-row",
				perfRow: "assistant_tool",
			},
			{
				testId: "transcript-row",
				perfRow: "assistant_thinking",
			},
			{
				testId: "transcript-row",
				perfRow: "assistant_text",
			},
		]);
	});

	it("lists what a turn left in git in Focus, under a live turn's last row and then under the finished turn's one work row", () =>
	{
		vi.stubGlobal("innerHeight", 4000);
		vi.stubGlobal("matchMedia", () => (
		{
			matches: false,
			addEventListener: () =>
			{
			},
			removeEventListener: () =>
			{
			},
		}));
		const at = (seconds: number) => new Date(Date.UTC(2030, 0, 1) + seconds * 1000).toISOString();
		const assistant = (seconds: number, block: Record<string, unknown>) => (
		{
			type: "assistant",
			uuid: `a-${seconds}`,
			timestamp: at(seconds),
			message:
			{
				role: "assistant",
				content: [block],
			},
		});
		const bash = (seconds: number, command: string, result: Record<string, unknown>, toolUseResult?: object) => [
			assistant(
				seconds,
				{
					type: "tool_use",
					id: `toolu-${seconds}`,
					name: "Bash",
					input:
					{
						command,
					},
				},
			),
			{
				type: "user",
				uuid: `r-${seconds}`,
				timestamp: at(seconds),
				...(toolUseResult === undefined
					? {}
					:
						{
							toolUseResult,
						}),
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: `toolu-${seconds}`,
							...result,
						},
					],
				},
			},
		];
		const {lines, toolResultMap} = processTranscript(
			[
				{
					type: "user",
					uuid: "u-focus",
					timestamp: at(0),
					message:
					{
						role: "user",
						content: "Fabricated focus question",
					},
				},
				...bash(
					2,
					"fabricated-broken",
					{
						content: "fabricated failure",
						is_error: true,
					},
				),
				assistant(
					4,
					{
						type: "text",
						text: "Fabricated narration",
					},
				),
				...bash(
					5,
					"git commit",
					{
						content: "fabricated commit",
					},
					{
						stdout: "",
						stderr: "",
						interrupted: false,
						gitOperation:
						{
							commit:
							{
								sha: "a1b2c3d4e5f6",
								kind: "committed",
							},
							pr:
							{
								number: 123,
								action: "created",
								url: "https://example.com/pull/123",
							},
						},
					},
				),
				assistant(
					6,
					{
						type: "text",
						text: "Fabricated second narration",
					},
				),
				...bash(
					7,
					"gh pr reopen 124",
					{
						content: "fabricated reopen",
					},
					{
						stdout: "",
						stderr: "",
						interrupted: false,
						gitOperation:
						{
							pr:
							{
								number: 124,
								action: "reopened",
							},
						},
					},
				),
				assistant(
					133,
					{
						type: "text",
						text: "Fabricated focus answer",
					},
				),
			],
			0,
		);
		const chat = (transcriptMode: TranscriptMode, shownLines = lines, turnInProgress = false) => (
			<SessionChat
				sessionId="test-session"
				lines={shownLines}
				toolResultMap={toolResultMap}
				transcriptMode={transcriptMode}
				turnInProgress={turnInProgress}
				shouldScrollToEnd={false}
			/>
		);
		const rows = () =>
			screen.getAllByTestId("transcript-row").map((row) =>
			{
				const shown = row.cloneNode(true);
				if (!(shown instanceof HTMLElement)) throw new Error("Expected a transcript row element.");
				for (const hidden of shown.querySelectorAll(".sr-only, [data-message-actions]")) hidden.remove();
				return shown.textContent.trim();
			});
		const workLines = lines.slice(0, -1);
		const {container, rerender} = render(chat("focus", workLines, true));
		const live = rows();
		rerender(chat("focus"));
		const collapsed = rows();
		const arrivals = container.querySelector("[data-focus-arrivals]");
		const arrivalLink = screen.getByRole(
			"link",
			{
				name: /#123/,
			},
		);
		const foldButton = screen.getByRole(
			"button",
			{
				name: /^Worked for 2m 13s/,
			},
		);
		const foldSpacing = [foldButton, foldButton.lastElementChild].map((element) =>
			[...(element?.classList ?? [])].filter((name) => /^(?:gap-|-ms-)/.test(name)),
		);
		fireEvent.click(foldButton);
		const expanded = rows();
		rerender(chat("normal"));

		expect(
			{
				live,
				collapsed,
				arrivalClass: arrivals?.className,
				arrivalHref: arrivalLink.getAttribute("href"),
				foldSpacing,
				expanded,
				normal: rows(),
			},
		).toStrictEqual(
			{
				live: [
					"Fabricated focus question",
					"Runningfabricated-brokenFailed",
					"Fabricated narration",
					"Created PR#123",
					"Fabricated second narration",
					"Reopened PR#124Committed a1b2c3dCreated PR #123Reopened PR #124",
				],
				collapsed: [
					"Fabricated focus question",
					"Worked for 2m 13s · 1 failedCommitted a1b2c3dCreated PR #123Reopened PR #124",
					"Fabricated focus answer",
				],
				arrivalClass:
					"flex min-w-0 flex-col gap-xs text-body text-secondary empty:hidden -mt-2.5 -mb-0.5 ps-[var(--cds-assistant-message-text-inset,0px)]",
				arrivalHref: "https://example.com/pull/123",
				foldSpacing: [["gap-xs"], ["-ms-1"]],
				expanded: [
					"Fabricated focus question",
					"Worked for 2m 13s · 1 failedRunningfabricated-brokenFailedFabricated narration\nCreated PR#123Fabricated second narration\nReopened PR#124Committed a1b2c3dCreated PR #123Reopened PR #124",
					"Fabricated focus answer",
				],
				normal: [
					"Fabricated focus question",
					"Runningfabricated-brokenFailed",
					"Fabricated narration",
					"Created PR#123",
					"Fabricated second narration",
					"Reopened PR#124",
					"Fabricated focus answer",
				],
			},
		);
	});

	describe("ordinary prompt reply boundary", () =>
	{
		const BOUNDARY_RECORDS = [
			{
				type: "user",
				uuid: "u-prose",
				message:
				{
					role: "user",
					content: "Fabricated prose question",
				},
			},
			{
				type: "assistant",
				uuid: "a-prose",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Fabricated prose answer",
						},
					],
				},
			},
			{
				type: "user",
				uuid: "u-tool",
				message:
				{
					role: "user",
					content: "Fabricated tool question",
				},
			},
			{
				type: "assistant",
				uuid: "a-tool",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_boundary",
							name: "Bash",
							input:
							{
								command: "ls",
							},
						},
					],
				},
			},
			{
				type: "user",
				uuid: "u-result",
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "toolu_boundary",
							content: "fabricated.txt",
						},
					],
				},
			},
			{
				type: "user",
				uuid: "u-command",
				message:
				{
					role: "user",
					content: "<command-name>/fabricated</command-name>",
				},
			},
			{
				type: "assistant",
				uuid: "a-command",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Fabricated command answer",
						},
					],
				},
			},
			{
				type: "user",
				uuid: "u-other-source",
				sessionId: "test-session",
				message:
				{
					role: "user",
					content: "Fabricated delegated question",
				},
			},
			{
				type: "assistant",
				uuid: "a-other-source",
				sessionId: "other-session",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Fabricated delegated answer",
						},
					],
				},
			},
			{
				type: "user",
				uuid: "u-last",
				message:
				{
					role: "user",
					content: "Fabricated unanswered question",
				},
			},
		];

		function boundaryRows(transcriptMode: "normal" | "thinking" | "verbose")
		{
			vi.stubGlobal("innerHeight", 4000);
			const {lines, toolResultMap} = processTranscript(BOUNDARY_RECORDS, 0);
			const {container} = render(
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					showThinking={transcriptMode !== "normal"}
					showTools
					transcriptMode={transcriptMode}
					shouldScrollToEnd={false}
				/>,
			);
			const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-transcript-entry-index]")).map(
				(row) => (
				{
					line: row.dataset["perfLine"],
					perfRow: row.dataset["perfRow"],
					replyBoundary: row.dataset["replyBoundary"],
					className: row.getAttribute("class"),
					turnGap: row
						.querySelector(":scope > [data-record-index]")
						?.classList.contains("pb-[var(--chat-turn-gap)]"),
				}),
			);
			cleanup();
			return rows;
		}

		it("closes an ordinary or slash-command prompt onto its same-source first reply with upstream's gap-xs boundary (8px comfortable, 6px compact) even before a tool row, whose leading TurnStatus outset lifts it to 2px, in Normal and Thinking, leaving Verbose on the turn gap", () =>
		{
			const unchanged = (line: string, perfRow: string, turnGap: boolean | undefined) => (
			{
				line,
				perfRow,
				replyBoundary: undefined,
				className: null,
				turnGap,
			});
			const boundary = (line: string, perfRow: string, turnGap: boolean | undefined) => (
			{
				line,
				perfRow,
				replyBoundary: "",
				className: "pt-[var(--cds-gap-xs)]",
				turnGap,
			});
			const collapsed = [
				unchanged("0", "human", false),
				boundary("1", "assistant_text", true),
				unchanged("2", "human", false),
				boundary("3", "assistant_tool", true),
				unchanged("5", "human", false),
				boundary("6", "assistant_text", true),
				unchanged("7", "human", true),
				unchanged("8", "assistant_text", true),
				unchanged("9", "human", true),
			];

			expect(
				{
					normal: boundaryRows("normal"),
					thinking: boundaryRows("thinking"),
					verbose: boundaryRows("verbose"),
				},
			).toStrictEqual(
				{
					normal: collapsed,
					thinking: collapsed,
					verbose: [
						unchanged("0", "human", true),
						unchanged("1", "assistant_text", true),
						unchanged("2", "human", true),
						unchanged("3", "assistant_tool", true),
						unchanged("5", "human", true),
						unchanged("6", "assistant_text", true),
						unchanged("7", "human", true),
						unchanged("8", "assistant_text", true),
						unchanged("9", "human", true),
					],
				},
			);
		});
	});

	describe("tool status outset", () =>
	{
		const toolUse = (uuid: string, id: string, name: string, input: Record<string, unknown>) => (
		{
			type: "assistant",
			uuid,
			message:
			{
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
		});
		const toolResult = (uuid: string, id: string, isError = false) => (
		{
			type: "user",
			uuid,
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: id,
						content: "fabricated output",
						is_error: isError,
					},
				],
			},
		});
		const prompt = (uuid: string, content: string) => (
		{
			type: "user",
			uuid,
			message:
			{
				role: "user",
				content,
			},
		});
		const STATUS_RECORDS = [
			prompt("u-single", "Fabricated single tool question"),
			toolUse(
				"a-single",
				"toolu_single",
				"Bash",
				{
					command: "ls",
					description: "List fabricated files",
				},
			),
			toolResult("r-single", "toolu_single"),
			{
				type: "assistant",
				uuid: "a-interlude",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Fabricated interlude",
						},
					],
				},
			},
			toolUse(
				"a-failed",
				"toolu_failed",
				"Bash",
				{
					command: "false",
					description: "Fail fabricated check",
				},
			),
			toolResult("r-failed", "toolu_failed", true),
			prompt("u-group", "Fabricated grouped question"),
			toolUse(
				"a-group-1",
				"toolu_group_1",
				"Bash",
				{
					command: "pwd",
					description: "Print fabricated directory",
				},
			),
			toolResult("r-group-1", "toolu_group_1"),
			toolUse(
				"a-group-2",
				"toolu_group_2",
				"Read",
				{
					file_path: "/fabricated/notes.txt",
				},
			),
			toolResult("r-group-2", "toolu_group_2"),
			prompt("u-todo", "Fabricated todo question"),
			toolUse(
				"a-todo",
				"toolu_todo",
				"TodoWrite",
				{
					todos: [
						{
							content: "Fabricated todo",
							status: "pending",
							activeForm: "Doing fabricated todo",
						},
					],
				},
			),
			toolResult("r-todo", "toolu_todo"),
			prompt("u-pending", "Fabricated pending question"),
			toolUse(
				"a-pending",
				"toolu_pending",
				"Bash",
				{
					command: "sleep 1",
					description: "Wait for fabricated job",
				},
			),
		];

		it("gives every standalone status disclosure and group summary upstream's -6px outset, padded back inside its row except where it rises into a reply boundary", () =>
		{
			vi.stubGlobal("innerHeight", 4000);
			const {lines, toolResultMap} = processTranscript(STATUS_RECORDS, 0);
			const {container} = render(
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					showTools
					shouldScrollToEnd={false}
				/>,
			);

			expect(
				Array.from(container.querySelectorAll<HTMLElement>("[data-tool-row]")).map((row) => (
				{
					line: row.closest<HTMLElement>("[data-transcript-entry-index]")?.dataset["perfLine"],
					replyBoundary: row.closest<HTMLElement>("[data-transcript-entry-index]")?.dataset["replyBoundary"],
					turnStatus: row.dataset["turnStatus"],
					outset: row.classList.contains("-my-1.5"),
					frame: row.parentElement?.closest<HTMLElement>("[data-turn-status-frame]")?.className,
				})),
			).toStrictEqual([
				{
					line: "1",
					replyBoundary: "",
					turnStatus: "",
					outset: true,
					frame: "flex flex-col w-full pb-1.5",
				},
				{
					line: "4",
					replyBoundary: undefined,
					turnStatus: "",
					outset: true,
					frame: "flex flex-col w-full py-1.5",
				},
				{
					line: "7",
					replyBoundary: "",
					turnStatus: "",
					outset: true,
					frame: "flex flex-col w-full pb-1.5",
				},
				{
					line: "12",
					replyBoundary: "",
					turnStatus: "",
					outset: true,
					frame: "flex flex-col w-full pb-1.5",
				},
				{
					line: "15",
					replyBoundary: "",
					turnStatus: "",
					outset: true,
					frame: "flex flex-col w-full pb-1.5",
				},
			]);
		});
	});
});
