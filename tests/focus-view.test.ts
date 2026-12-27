import {describe, expect, it} from "vite-plus/test";
import {focusReplies, focusReplyOf, focusTurns, type FocusTurn} from "../src/lib/focus-view";
import type {GitOperation} from "../src/lib/schemas";
import type {ToolResultInfo} from "../src/lib/sessions";
import type {MessageSessionLine, SessionLine} from "../src/lib/transcript";

type Outcome = Partial<ToolResultInfo> | "pending";

const NOTIFICATION =
	'<task-notification><task-id>task-1</task-id><status>completed</status><summary>Agent "Example" completed</summary></task-notification>';

/** A fabricated transcript: each call appends one line at `seconds` into a fixed day, or untimed when null. */
class Transcript
{
	readonly lines: SessionLine[] = [];
	readonly results = new Map<string, ToolResultInfo>();

	private stamp(seconds: number | null):
	{
		lineIndex: number;
		timestamp?: string;
	}
	{
		const lineIndex = this.lines.length;
		return seconds === null
			?
				{
					lineIndex,
				}
			:
				{
					lineIndex,
					timestamp: new Date(Date.UTC(2030, 0, 1) + seconds * 1000).toISOString(),
				};
	}

	user(
		seconds: number | null,
		content: string,
		extra:
		{
			isMeta?: true;
			absorbedPrompt?: true;
		} = {},
	): this
	{
		this.lines.push(
			{
				type: "user",
				message:
				{
					role: "user",
					content,
				},
				...extra,
				...this.stamp(seconds),
			},
		);
		return this;
	}

	text(seconds: number | null, text: string): this
	{
		this.lines.push(
			{
				type: "assistant",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text,
						},
					],
				},
				...this.stamp(seconds),
			},
		);
		return this;
	}

	thinking(seconds: number | null): this
	{
		this.lines.push(
			{
				type: "assistant",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "thinking",
							thinking: "Fabricated reasoning.",
						},
					],
				},
				...this.stamp(seconds),
			},
		);
		return this;
	}

	tool(seconds: number | null, name: string, input: Record<string, unknown>, outcome: Outcome = {}): this
	{
		const id = `tool-${this.lines.length}`;
		this.lines.push(
			{
				type: "assistant",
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
				...this.stamp(seconds),
			},
		);
		if (outcome !== "pending")
			this.results.set(
				id,
				{
					result: "",
					isError: false,
					resultUuid: "",
					...outcome,
				},
			);
		return this;
	}

	bash(seconds: number | null, command: string, outcome?: Outcome): this
	{
		return this.tool(
			seconds,
			"Bash",
			{
				command,
			},
			outcome,
		);
	}

	git(seconds: number, command: string, gitOperation: GitOperation): this
	{
		return this.bash(
			seconds,
			command,
			{
				resultMeta:
				{
					gitOperation,
				},
			},
		);
	}

	system(seconds: number | null, subtype: "turn_duration" | "stop_hook_summary"): this
	{
		this.lines.push(
			{
				type: "system",
				subtype,
				...this.stamp(seconds),
			},
		);
		return this;
	}

	turns(
		options:
		{
			responding?: boolean;
			runningToolUseIds?: ReadonlySet<string>;
		} = {},
	): FocusTurn[]
	{
		return focusTurns(
			this.lines,
			this.results,
			{
				responding: false,
				...options,
			},
		);
	}
}

/** The feature file's reference turn, untimed when `timed` is false. */
function workedTurn(timed: boolean): Transcript
{
	const at = (seconds: number) => (timed ? seconds : null);
	return new Transcript()
		.user(at(0), "Fix the example")
		.thinking(at(1))
		.bash(at(2), "example ok")
		.bash(
			at(3),
			"example broken",
			{
				isError: true,
			},
		)
		.text(at(4), "Let me check.")
		.tool(
			at(5),
			"Edit",
			{
				file_path: "/example/a.ts",
				old_string: "a",
				new_string: "b",
			},
		)
		.text(at(133), "Fixed the example.")
		.system(at(134), "turn_duration");
}

describe("focusTurns", () =>
{
	it("folds a closed turn's work above its closing reply", () =>
	{
		expect(
			{
				timed: workedTurn(true).turns(),
				untimed: workedTurn(false).turns(),
				live: new Transcript().user(0, "Go").bash(1, "example").text(2, "Checking.").turns(
					{
						responding: true,
					},
				),
				answerOnly: new Transcript()
					.user(0, "Hi")
					.text(5, "Hello.")
					.user(6, NOTIFICATION)
					.text(7, "Noted.")
					.turns(),
				noReply: new Transcript()
					.user(0, "First")
					.bash(1, "example")
					.user(2, "[Request interrupted by user]")
					.turns(),
				bashPromptCloses: new Transcript()
					.user(0, "Go")
					.bash(1, "example")
					.text(3, "Done.")
					.user(9, "<bash-input>example</bash-input>")
					.user(9, "<bash-stdout>out</bash-stdout><bash-stderr></bash-stderr>")
					.turns(
						{
							responding: true,
						},
					),
			},
		).toStrictEqual(
			{
				timed: [
					{
						promptIndex: 0,
						folded: [1, 2, 3, 4, 5],
						closingIndex: 6,
						summary:
						{
							names: "Worked for 2m 13s",
							rest: " · 1 failed",
						},
						arrivals: [],
					},
				],
				untimed: [
					{
						promptIndex: 0,
						folded: [1, 2, 3, 4, 5],
						closingIndex: 6,
						summary:
						{
							names: "3 steps",
							rest: " · 1 failed",
						},
						arrivals: [],
					},
				],
				live: [
					{
						promptIndex: 0,
						folded: [],
						arrivals: [],
					},
				],
				answerOnly: [
					{
						promptIndex: 0,
						folded: [],
						closingIndex: 1,
						arrivals: [],
					},
					{
						promptIndex: 0,
						folded: [],
						closingIndex: 3,
						arrivals: [],
					},
				],
				noReply: [
					{
						promptIndex: 0,
						folded: [],
						arrivals: [],
					},
				],
				bashPromptCloses: [
					{
						promptIndex: 0,
						folded: [1],
						closingIndex: 2,
						summary:
						{
							names: "Worked for 3s",
							rest: "",
						},
						arrivals: [],
					},
				],
			},
		);
	});

	it("counts outcomes in upstream's order, a failure only while no later call made it good", () =>
	{
		const transcript = new Transcript()
			.user(null, "Go")
			.bash(
				null,
				"retried",
				{
					isError: true,
				},
			)
			.bash(null, "retried")
			.bash(
				null,
				"broken",
				{
					isError: true,
				},
			)
			.bash(
				null,
				"denied",
				{
					isError: true,
					denied: true,
				},
			)
			.bash(
				null,
				"blocked",
				{
					isError: true,
					blocked: true,
				},
			)
			.bash(
				null,
				"stopped",
				{
					isError: true,
					stopped: true,
				},
			)
			.tool(
				null,
				"Agent",
				{
					description: "Example",
				},
			)
			.text(null, "Done.");
		expect(
			transcript
				.turns(
					{
						runningToolUseIds: new Set(["tool-7"]),
					},
				)
				.map(({summary}) => summary),
		).toStrictEqual([
			{
				names: "7 steps",
				rest: " · 1 running · 1 failed · 1 denied · 1 blocked · 1 stopped",
			},
		]);
	});

	it("folds an answered question and leaves its wait out of the time, but keeps an unanswered one", () =>
	{
		const ask = (outcome: Outcome) =>
			new Transcript()
				.user(0, "Go")
				.tool(
					10,
					"AskUserQuestion",
					{
						questions: [],
					},
					outcome,
				)
				.text(75, "Done.")
				.turns();
		expect(
			{
				answered: ask(
					{
						duration: 60_000,
					},
				),
				unanswered: ask(
					{
						isError: true,
						stopped: true,
					},
				),
			},
		).toStrictEqual(
			{
				answered: [
					{
						promptIndex: 0,
						folded: [1],
						closingIndex: 2,
						summary:
						{
							names: "Worked for 15s",
							rest: "",
						},
						arrivals: [],
					},
				],
				unanswered: [
					{
						promptIndex: 0,
						folded: [],
						closingIndex: 2,
						arrivals: [],
					},
				],
			},
		);
	});

	it("lists the turn's surviving commit, push and PRs in that order", () =>
	{
		const commit = (sha: string, kind: "committed" | "amended"): GitOperation => (
		{
			commit:
			{
				sha,
				kind,
			},
		});
		const push: GitOperation =
		{
			push:
			{
				branch: "main",
			},
		};
		const pr = (number: number, action: "created" | "closed" | "draft" | "reopened"): GitOperation => (
		{
			pr:
			{
				number,
				action,
			},
		});
		const start = () => new Transcript().user(0, "Ship it");
		const arrivals = (transcript: Transcript) =>
			transcript
				.text(9, "Done.")
				.turns()
				.map((turn) => turn.arrivals);
		expect(
			{
				ordered: arrivals(
					start()
						.git(1, "gh pr create", pr(1, "created"))
						.git(2, "gh pr create", pr(2, "created"))
						.git(3, "gh pr close 1", pr(1, "closed"))
						.git(3, "gh pr ready 2 --undo", pr(2, "draft"))
						.git(3, "gh pr reopen 3", pr(3, "reopened"))
						.git(4, "git commit", commit("a1b2c3d4e5f6", "committed"))
						.git(5, "git push", push),
				),
				laterCommitDropsPush: arrivals(
					start().git(1, "git push", push).git(2, "git commit", commit("a1b2c3d4e5f6", "amended")),
				),
				amendOfOwnCommit: arrivals(
					start()
						.git(1, "git commit", commit("0000000000", "committed"))
						.git(2, "git commit", commit("a1b2c3d4e5f6", "amended")),
				),
				powerShell: arrivals(
					start().tool(
						1,
						"PowerShell",
						{
							command: "git commit",
						},
						{
							resultMeta:
							{
								gitOperation: commit("a1b2c3d4e5f6", "committed"),
							},
						},
					),
				),
				failedPush: arrivals(
					start().git(1, "git push", push).bash(
						2,
						"git push",
						{
							isError: true,
						},
					),
				),
			},
		).toStrictEqual(
			{
				ordered: [
					[
						{
							kind: "commit",
							sha: "a1b2c3d",
						},
						{
							kind: "push",
							branch: "main",
						},
						{
							kind: "created",
							number: 2,
						},
						{
							kind: "reopened",
							number: 3,
						},
					],
				],
				laterCommitDropsPush: [
					[
						{
							kind: "commit",
							sha: "a1b2c3d",
							how: "amended",
						},
					],
				],
				amendOfOwnCommit: [
					[
						{
							kind: "commit",
							sha: "a1b2c3d",
						},
					],
				],
				powerShell: [
					[
						{
							kind: "commit",
							sha: "a1b2c3d",
						},
					],
				],
				failedPush: [[]],
			},
		);
	});

	it("folds a short update into the next turn's work once a later closing replaces it", () =>
	{
		const updates = (update: string, last: string) =>
			new Transcript()
				.user(0, "Go")
				.text(1, "Started.")
				.system(2, "turn_duration")
				.user(10, NOTIFICATION)
				.bash(11, "example one")
				.text(13, update)
				.system(14, "turn_duration")
				.user(100, NOTIFICATION)
				.bash(101, "example two")
				.text(104, last)
				.system(105, "turn_duration")
				.turns();
		const finished = "All of the example work has finished.";
		const first: FocusTurn =
		{
			promptIndex: 0,
			folded: [],
			closingIndex: 1,
			arrivals: [],
		};
		const kept: FocusTurn[] = [
			first,
			{
				promptIndex: 0,
				folded: [3, 4],
				closingIndex: 5,
				summary:
				{
					names: "Worked for 2s",
					rest: "",
				},
				arrivals: [],
			},
			{
				promptIndex: 0,
				folded: [7, 8],
				closingIndex: 9,
				summary:
				{
					names: "Worked for 3s",
					rest: "",
				},
				arrivals: [],
			},
		];
		expect(
			{
				superseded: updates("Still waiting.", finished),
				linked: updates("See https://example.com", finished),
				longerThanItsReplacement: updates("Still waiting.", "Done."),
			},
		).toStrictEqual(
			{
				superseded: [
					first,
					{
						promptIndex: 0,
						folded: [3, 4, 5, 7, 8],
						closingIndex: 9,
						// 11s to 104s, less the 88s idle between the update and the next command.
						summary:
						{
							names: "Worked for 5s",
							rest: "",
						},
						arrivals: [],
					},
				],
				linked: kept,
				longerThanItsReplacement: kept,
			},
		);
	});

	it("keeps a reply a stop hook re-prompted past, and a prompt sent mid-turn, visible in one turn", () =>
	{
		const transcript = new Transcript()
			.user(0, "Go")
			.bash(1, "example")
			.user(
				2,
				"Also this",
				{
					absorbedPrompt: true,
				},
			)
			.bash(3, "example")
			.text(4, "The answer.")
			.user(
				5,
				"Stop hook feedback: example",
				{
					isMeta: true,
				},
			)
			.system(6, "stop_hook_summary")
			.text(7, "Nothing to add.")
			.system(8, "stop_hook_summary");
		expect(
			transcript.turns(
				{
					responding: true,
				},
			),
		).toStrictEqual([
			{
				promptIndex: 0,
				folded: [1, 3],
				closingIndex: 7,
				summary:
				{
					names: "Worked for 7s",
					rest: "",
				},
				arrivals: [],
			},
		]);
	});
});

describe("focusReplyOf", () =>
{
	it("takes only a finished turn's closing reply, and nothing from a turn still running", () =>
	{
		const {lines, results} = new Transcript()
			.text(0, "Example narration.")
			.bash(1, "example")
			.text(2, "Example **answer**.");
		const members = lines.filter((line): line is MessageSessionLine => line.type === "assistant");
		const reply = (responding: boolean) => focusReplyOf(members, focusReplies(lines, results, responding));
		expect(
			{
				finished: reply(false),
				running: reply(true),
			},
		).toStrictEqual(
			{
				finished:
				{
					text: "Example **answer**.",
					lineIndices: new Set([2]),
				},
				running: undefined,
			},
		);
	});
});
