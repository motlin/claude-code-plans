import {beforeEach, describe, expect, it} from "vite-plus/test";

import
{
	advanceStreaks,
	chipLabel,
	chipPrompt,
	clearStreakMemory,
	firedRules,
	firstSendable,
	FLINT_RULE_ORDER,
	goneRules,
	holdChips,
	ignoredTurns,
	initialStreaks,
	markShown,
	markSlashCorrectionUsed,
	markUsed,
	markVerifySent,
	NO_CHIP_MEMORY,
	recallStreaks,
	reconnectLabel,
	rememberStreaks,
	settleRetiredChips,
	type FlintChip,
	type FlintRuleId,
	type FlintSignals,
	type StreakState,
	type StreakUpdate,
} from "../src/lib/flint-rules";

const NONE_IGNORED =
{
	commit: 0,
	create_pr: 0,
	verify: 0,
	resolve_conflicts: 0,
	fix_ci: 0,
	address_comments: 0,
	merge: 0,
};

/** Signals under which no rule fires. */
const QUIET: FlintSignals =
{
	isResponding: false,
	commands: new Set(["correct_slash_command", "reconnect_connector", "create_pr", "archive", "new_session"]),
	ignoredTurns: NONE_IGNORED,
	slashCorrection: undefined,
	connectorsTouchedLastTurn: 0,
	prState: "none",
	prOnGithub: false,
	conflicting: undefined,
	ciFailed: undefined,
	ciGreen: undefined,
	reviewDecision: undefined,
	hasChanges: false,
	changesConfirmed: false,
	treeDirty: false,
	treeIsWrittenRepo: false,
	hasRemote: false,
	shipsElsewhere: false,
	lastTurnWroteFiles: false,
	lastTurnCommitted: false,
	lastTurnVerified: false,
	lastTurnCheckFailed: false,
	lastTurnFollowedVerify: false,
	verifiedSinceLastWrite: undefined,
	idleOnReturn: false,
	archiveHeldBack: false,
};

const FIRING: Record<FlintRuleId, Partial<FlintSignals>> =
{
	correct_slash_command:
	{
		slashCorrection: "review",
	},
	resolve_conflicts:
	{
		prState: "open",
		conflicting: true,
	},
	fix_ci:
	{
		prState: "draft",
		ciFailed: true,
	},
	address_comments:
	{
		prState: "open",
		reviewDecision: "CHANGES_REQUESTED",
	},
	merge:
	{
		prState: "open",
		prOnGithub: true,
		reviewDecision: "APPROVED",
		ciGreen: true,
		conflicting: false,
	},
	reconnect_connector:
	{
		connectorsTouchedLastTurn: 1,
	},
	create_pr:
	{
		hasChanges: true,
		hasRemote: true,
		lastTurnCommitted: true,
	},
	commit:
	{
		treeDirty: true,
		lastTurnWroteFiles: true,
	},
	verify:
	{
		changesConfirmed: true,
		lastTurnWroteFiles: true,
		verifiedSinceLastWrite: false,
	},
	archive:
	{
		prState: "merged",
		idleOnReturn: true,
	},
	new_session:
	{
		prState: "merged",
		idleOnReturn: true,
	},
};

const fired = (signals: Partial<FlintSignals>): FlintRuleId[] =>
	firedRules(
		{
			...QUIET,
			...signals,
		},
	).map((chip) => chip.ruleId);

const send = (ruleId: FlintRuleId): FlintChip => (
{
	key: `rule:${ruleId}`,
	ruleId,
	kind: "send",
});
const command = (ruleId: FlintRuleId): FlintChip => (
{
	key: `rule:${ruleId}`,
	ruleId,
	kind: "command",
});

describe("firedRules", () =>
{
	it("fires each rule on its own signals", () =>
	{
		expect(FLINT_RULE_ORDER.map((ruleId) => [ruleId, fired(FIRING[ruleId])])).toStrictEqual([
			["correct_slash_command", ["correct_slash_command"]],
			["resolve_conflicts", ["resolve_conflicts"]],
			["fix_ci", ["fix_ci"]],
			["address_comments", ["address_comments"]],
			["merge", ["merge"]],
			["reconnect_connector", ["reconnect_connector"]],
			["create_pr", ["create_pr"]],
			["commit", ["commit"]],
			["verify", ["verify"]],
			["archive", ["archive", "new_session"]],
			["new_session", ["archive", "new_session"]],
		]);
		expect(fired({})).toStrictEqual([]);
	});

	it("orders the fired rules and marks which run a command", () =>
	{
		expect(
			firedRules(
				{
					...QUIET,
					...FIRING.correct_slash_command,
					...FIRING.commit,
					...FIRING.verify,
					...FIRING.create_pr,
					lastTurnCommitted: false,
				},
			),
		).toStrictEqual([command("correct_slash_command"), command("create_pr"), send("commit"), send("verify")]);
		expect(
			firedRules(
				{
					...QUIET,
					prState: "open",
					conflicting: true,
					ciFailed: true,
					reviewDecision: "CHANGES_REQUESTED",
					idleOnReturn: true,
					connectorsTouchedLastTurn: 2,
				},
			),
		).toStrictEqual([
			send("resolve_conflicts"),
			send("fix_ci"),
			send("address_comments"),
			command("reconnect_connector"),
			command("archive"),
			command("new_session"),
		]);
	});

	it("holds a rule back when any one of its gates is closed", () =>
	{
		const closed: [FlintRuleId, Partial<FlintSignals>][] = [
			[
				"resolve_conflicts",
				{
					prState: "merged",
				},
			],
			[
				"resolve_conflicts",
				{
					conflicting: undefined,
				},
			],
			[
				"fix_ci",
				{
					prState: "closed",
				},
			],
			[
				"fix_ci",
				{
					ciFailed: false,
				},
			],
			[
				"address_comments",
				{
					reviewDecision: "APPROVED",
				},
			],
			[
				"merge",
				{
					prState: "draft",
				},
			],
			[
				"merge",
				{
					prOnGithub: false,
				},
			],
			[
				"merge",
				{
					reviewDecision: undefined,
				},
			],
			[
				"merge",
				{
					ciGreen: false,
				},
			],
			[
				"merge",
				{
					conflicting: undefined,
				},
			],
			[
				"create_pr",
				{
					prState: "unknown",
				},
			],
			[
				"create_pr",
				{
					hasChanges: false,
				},
			],
			[
				"create_pr",
				{
					hasRemote: false,
				},
			],
			[
				"create_pr",
				{
					shipsElsewhere: true,
				},
			],
			[
				"commit",
				{
					treeDirty: false,
				},
			],
			[
				"commit",
				{
					treeIsWrittenRepo: true,
				},
			],
			[
				"commit",
				{
					lastTurnWroteFiles: false,
				},
			],
			[
				"commit",
				{
					lastTurnCommitted: true,
				},
			],
			[
				"verify",
				{
					changesConfirmed: false,
				},
			],
			[
				"verify",
				{
					prState: "open",
				},
			],
			[
				"verify",
				{
					verifiedSinceLastWrite: true,
				},
			],
			[
				"archive",
				{
					prState: "closed",
				},
			],
			[
				"archive",
				{
					idleOnReturn: false,
				},
			],
			[
				"archive",
				{
					archiveHeldBack: true,
				},
			],
		];
		expect(
			closed.map(([ruleId, gate]) => [
				ruleId,
				gate,
				fired(
					{
						...FIRING[ruleId],
						...gate,
					},
				),
			]),
		).toStrictEqual(closed.map(([ruleId, gate]) => [ruleId, gate, []]));
	});

	it("asks more of the last turn before create_pr and verify, as upstream does for a local session", () =>
	{
		const createPr =
		{
			...FIRING.create_pr,
			lastTurnCommitted: false,
		};
		expect(
			{
				createPrIdle: fired(createPr),
				createPrWrote: fired(
					{
						...createPr,
						lastTurnWroteFiles: true,
					},
				),
				createPrVerified: fired(
					{
						...createPr,
						lastTurnVerified: true,
						verifiedSinceLastWrite: true,
					},
				),
				createPrVerifiedThenWrote: fired(
					{
						...createPr,
						lastTurnVerified: true,
					},
				),
				createPrFollowedVerify: fired(
					{
						...createPr,
						lastTurnFollowedVerify: true,
					},
				),
				createPrFollowedFailedVerify: fired(
					{
						...createPr,
						lastTurnFollowedVerify: true,
						lastTurnCheckFailed: true,
					},
				),
				verifyWithoutWrites: fired(
					{
						...FIRING.verify,
						lastTurnWroteFiles: false,
					},
				),
			},
		).toStrictEqual(
			{
				createPrIdle: [],
				createPrWrote: ["create_pr"],
				createPrVerified: ["create_pr"],
				createPrVerifiedThenWrote: [],
				createPrFollowedVerify: ["create_pr"],
				createPrFollowedFailedVerify: [],
				verifyWithoutWrites: [],
			},
		);
	});

	it("fires nothing while responding", () =>
	{
		expect(
			fired(
				{
					...FIRING.commit,
					...FIRING.fix_ci,
					isResponding: true,
				},
			),
		).toStrictEqual([]);
	});

	it("sends create_pr's prompt when its command is unavailable, and drops the other command rules", () =>
	{
		expect(
			firedRules(
				{
					...QUIET,
					...FIRING.create_pr,
					...FIRING.correct_slash_command,
					commands: new Set(),
				},
			),
		).toStrictEqual([send("create_pr")]);
		expect(
			fired(
				{
					...FIRING.archive,
					commands: new Set(),
				},
			),
		).toStrictEqual([]);
	});

	it("retires commit, create_pr and verify after 3 ignored turns and the others after 1", () =>
	{
		const retiredAfter = (ruleId: keyof typeof NONE_IGNORED): number =>
			[0, 1, 2, 3].findIndex(
				(turns) =>
					fired(
						{
							...FIRING[ruleId],
							ignoredTurns:
							{
								...NONE_IGNORED,
								[ruleId]: turns,
							},
						},
					).length === 0,
			);
		expect(
			{
				commit: retiredAfter("commit"),
				create_pr: retiredAfter("create_pr"),
				verify: retiredAfter("verify"),
				resolve_conflicts: retiredAfter("resolve_conflicts"),
				fix_ci: retiredAfter("fix_ci"),
				address_comments: retiredAfter("address_comments"),
				merge: retiredAfter("merge"),
			},
		).toStrictEqual(
			{
				commit: 3,
				create_pr: 3,
				verify: 3,
				resolve_conflicts: 1,
				fix_ci: 1,
				address_comments: 1,
				merge: 1,
			},
		);
	});
});

describe("ignore streaks", () =>
{
	const SESSION = "test-session";
	const turn = (number: number, update: Partial<StreakUpdate> = {}): StreakUpdate => (
	{
		id: SESSION,
		turnKey: `turn-${number}`,
		promptKey: `prompt-${number}`,
		committed: false,
		commitKey: "commit-1",
		prHead: "head-1",
		gone: [],
		...update,
	});
	const showAll = (state: StreakState): StreakState =>
		(["commit", "fix_ci", "merge"] as const).reduce(markShown, state);
	/** Every chip ignored for one turn. */
	const ignoredOnce = (): StreakState =>
		advanceStreaks(showAll(advanceStreaks(initialStreaks(SESSION), turn(1))), turn(2));

	beforeEach(clearStreakMemory);

	it("counts a turn against a chip that was shown and not pressed", () =>
	{
		const once = ignoredOnce();
		expect(ignoredTurns(once)).toStrictEqual(
			{
				...NONE_IGNORED,
				commit: 1,
				fix_ci: 1,
				merge: 1,
			},
		);
		expect(ignoredTurns(advanceStreaks(once, turn(3)))).toStrictEqual(
			{
				...NONE_IGNORED,
				commit: 1,
				fix_ci: 1,
				merge: 1,
			},
		);
		expect(ignoredTurns(advanceStreaks(markShown(once, "commit"), turn(3)))).toStrictEqual(
			{
				...NONE_IGNORED,
				commit: 2,
				fix_ci: 1,
				merge: 1,
			},
		);
	});

	it("counts nothing for a turn that continues the same prompt or follows a pressed chip", () =>
	{
		const shown = showAll(advanceStreaks(initialStreaks(SESSION), turn(1)));
		expect(
			ignoredTurns(
				advanceStreaks(
					shown,
					turn(
						2,
						{
							promptKey: "prompt-1",
						},
					),
				),
			),
		).toStrictEqual(NONE_IGNORED);
		expect(ignoredTurns(advanceStreaks(markUsed(shown, "fix_ci"), turn(2)))).toStrictEqual(NONE_IGNORED);
	});

	it("resets on a new commit, a new PR head, a commit in the turn, or a rule whose reason is gone", () =>
	{
		const once = ignoredOnce();
		expect(
			{
				newCommit: ignoredTurns(
					advanceStreaks(
						once,
						turn(
							2,
							{
								commitKey: "commit-2",
							},
						),
					),
				),
				newHead: ignoredTurns(
					advanceStreaks(
						once,
						turn(
							2,
							{
								prHead: "head-2",
							},
						),
					),
				),
				turnCommitted: ignoredTurns(
					advanceStreaks(
						once,
						turn(
							3,
							{
								committed: true,
							},
						),
					),
				),
				gone: ignoredTurns(
					advanceStreaks(
						once,
						turn(
							2,
							{
								gone: ["commit"],
							},
						),
					),
				),
				otherSession: advanceStreaks(
					once,
					turn(
						1,
						{
							id: "other-session",
						},
					),
				),
			},
		).toStrictEqual(
			{
				newCommit:
				{
					...NONE_IGNORED,
					fix_ci: 1,
				},
				newHead:
				{
					...NONE_IGNORED,
					commit: 1,
				},
				turnCommitted:
				{
					...NONE_IGNORED,
					fix_ci: 1,
				},
				gone:
				{
					...NONE_IGNORED,
					fix_ci: 1,
					merge: 1,
				},
				otherSession:
				{
					...initialStreaks("other-session"),
					turnKey: "turn-1",
					promptKey: "prompt-1",
				},
			},
		);
	});

	it("previews the open turn's count before the turn settles", () =>
	{
		const shown = showAll(advanceStreaks(initialStreaks(SESSION), turn(1)));
		expect(
			ignoredTurns(
				shown,
				{
					turnKey: undefined,
					promptKey: "prompt-2",
					committed: true,
				},
			),
		).toStrictEqual(
			{
				...NONE_IGNORED,
				fix_ci: 1,
			},
		);
	});

	it("lists the rules whose reason is gone", () =>
	{
		const facts =
		{
			prState: "open",
			treeDirty: true,
			noChanges: false,
			verified: false,
			conflicting: undefined,
			ciFailed: undefined,
			reviewDecision: undefined,
		} as const;
		expect(
			{
				open: goneRules(facts),
				unknown: goneRules(
					{
						...facts,
						prState: "unknown",
					},
				),
				merged: goneRules(
					{
						...facts,
						prState: "merged",
						treeDirty: false,
						noChanges: true,
						verified: true,
					},
				),
				approved: goneRules(
					{
						...facts,
						reviewDecision: "APPROVED",
						conflicting: false,
						ciFailed: false,
					},
				),
			},
		).toStrictEqual(
			{
				open: [],
				unknown: [],
				merged: ["commit", "create_pr", "verify", "resolve_conflicts", "fix_ci", "address_comments", "merge"],
				approved: ["resolve_conflicts", "fix_ci", "address_comments"],
			},
		);
	});

	it("remembers a sent verify until the turn it started settles, and a used slash correction", () =>
	{
		const first = advanceStreaks(initialStreaks(SESSION), turn(1));
		const sent = markVerifySent(first, "write-1");
		expect(sent).toStrictEqual(
			{
				...first,
				verifySentAt: "write-1",
				verifySentTurn: "turn-1",
			},
		);
		expect(advanceStreaks(sent, turn(2)).verifyTurnKey).toBe("turn-2");
		expect(markSlashCorrectionUsed(first, "prompt-1")).toStrictEqual(
			{
				...first,
				slashCorrectionUsedAt: "prompt-1",
			},
		);
	});

	it("keeps the streaks of the last 100 sessions", () =>
	{
		const once = ignoredOnce();
		rememberStreaks(once);
		expect(recallStreaks(SESSION)).toStrictEqual(once);
		for (let index = 0; index < 100; index++)
			rememberStreaks(
				{
					...once,
					id: `session-${index}`,
				},
			);
		expect(recallStreaks(SESSION)).toStrictEqual(initialStreaks(SESSION));
		expect(recallStreaks("session-0")).toStrictEqual(
			{
				...once,
				id: "session-0",
			},
		);
		rememberStreaks(initialStreaks("session-0"));
		expect(recallStreaks("session-0")).toStrictEqual(initialStreaks("session-0"));
	});
});

describe("holdChips", () =>
{
	const [conflicts, ci, commit, verify] = [send("resolve_conflicts"), send("fix_ci"), send("commit"), send("verify")];

	it("shows at most 3 rule chips", () =>
	{
		const chips = [conflicts, ci, commit];
		expect(holdChips(NO_CHIP_MEMORY, "test-session", [conflicts, ci, commit, verify])).toStrictEqual(
			{
				chips,
				memory:
				{
					id: "test-session",
					chips,
					onScreen: true,
					pendingAfterRetirement: undefined,
				},
			},
		);
	});

	it("keeps the order on screen, adding a new chip at the end", () =>
	{
		const {memory} = holdChips(NO_CHIP_MEMORY, "test-session", [commit, verify]);
		expect(holdChips(memory, "test-session", [ci, commit, verify]).chips).toStrictEqual([commit, verify, ci]);
		expect(holdChips(memory, "other-session", [ci, commit, verify]).chips).toStrictEqual([ci, commit, verify]);
	});

	it("holds a retired chip until the row settles, and clears at once when nothing fires", () =>
	{
		const {memory} = holdChips(NO_CHIP_MEMORY, "test-session", [ci, commit]);
		const held = holdChips(memory, "test-session", [commit]);
		expect(held).toStrictEqual(
			{
				chips: [ci, commit],
				memory:
				{
					id: "test-session",
					chips: [ci, commit],
					onScreen: true,
					pendingAfterRetirement: [commit],
				},
			},
		);
		expect(holdChips(settleRetiredChips(held.memory), "test-session", [commit]).chips).toStrictEqual([commit]);
		expect(holdChips(memory, "test-session", []).chips).toStrictEqual([]);
	});
});

describe("chip copy", () =>
{
	it("labels each rule and gives the prompt a press sends", () =>
	{
		expect(
			FLINT_RULE_ORDER.map((ruleId) => [
				chipLabel(
					ruleId,
					{
						slashCorrection: "review",
						reconnect: reconnectLabel(["Imcp"]),
					},
				),
				chipPrompt(ruleId, undefined),
			]),
		).toStrictEqual([
			["Run /review", ""],
			["Fix merge conflicts", "Merge the base branch into this branch and resolve the conflicts."],
			["Fix CI", "CI is failing on the PR. Find out why, fix it, and push."],
			["Address comments", "Address the open review comments on the PR, then push the changes."],
			["Merge it", "The PR is approved and green. Merge it."],
			["Reconnect Imcp", ""],
			["Create PR", "Create a pull request for these changes."],
			["Commit changes", "Commit the working tree changes with a sensible message."],
			["Verify the changes", "Verify the changes you made actually work."],
			["Archive session", ""],
			["New session", ""],
		]);
		expect(reconnectLabel(["Imcp", "Test mail"])).toBe("Reconnect 2 connectors");
	});

	it("names a conflicting PR, unless its URL makes the prompt unsafe to send", () =>
	{
		const prompt = (url: string): string =>
			chipPrompt(
				"resolve_conflicts",
				{
					number: 7,
					url,
				},
			);
		expect([
			prompt("https://example.com/pull/7"),
			prompt("https://user@example.com/pull/7"),
			prompt("https://example.com/\u200bpull/7"),
		]).toStrictEqual([
			"PR #7 (https://example.com/pull/7) has merge conflicts with its base branch. Merge the base branch in, resolve the conflicts, and push.",
			"Merge the base branch into this branch and resolve the conflicts.",
			"Merge the base branch into this branch and resolve the conflicts.",
		]);
	});

	it("sends the label when the prompt holds an @, a leading / or !, or a hidden character", () =>
	{
		const label = "Fix CI";
		expect([
			firstSendable(["Ask @test-user to fix CI", label]),
			firstSendable(["/fix-ci", label]),
			firstSendable(["!make", label]),
			firstSendable(["Fix\u200b it", label]),
			firstSendable(["@a", "@b"]),
		]).toStrictEqual([label, label, label, label, ""]);
	});
});
