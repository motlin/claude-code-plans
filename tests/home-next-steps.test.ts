import {describe, expect, it} from "vite-plus/test";

import type {FolderPr} from "../src/lib/api/home-folder-pr";

import
{
	autoModeNextStepCandidates,
	type AutoModeNextStepSource,
	waitingDismissLabel,
	waitingRestTitle,
	folderNextStepCandidates,
	folderPrBranch,
	folderPrNextStepCandidates,
	latchNextStepSlots,
	nextStepIcon,
	nextStepRowKey,
	nextStepTooltip,
	type FolderNextStepSource,
	type FolderPrNextStepSource,
	nextStepKey,
	reviewCommentsTitle,
	selectNextSteps,
	sessionRunningIn,
	type NextStepCandidate,
	type NextStepId,
} from "../src/lib/home-next-steps";

function candidate(id: NextStepId, subject: string, stamp = 100): NextStepCandidate
{
	return {
		id,
		subject,
		stamp,
		title: subject,
		detail: null,
	};
}

function blocked(n: number): NextStepCandidate[]
{
	return Array.from(
		{
			length: n,
		},
		(_, index) => candidate("waiting-session", `s${index + 1}`),
	);
}

/** Each visible seat as row subjects, or the rest row's title and remaining subjects. */
function seats(candidates: NextStepCandidate[], dismissed: Record<string, number> = {})
{
	return selectNextSteps(
		{
			candidates,
			dismissed,
		},
	).map((row) =>
		row.type === "row"
			? row.candidate.subject
			:
				{
					title: row.title,
					dismissLabel: row.dismissLabel,
					rest: row.rest.map((c) => c.subject),
				},
	);
}

describe("selectNextSteps", () =>
{
	it("orders candidates by upstream priority and keeps three seats", () =>
	{
		expect(
			seats([
				candidate("continue-branch", "branch"),
				candidate("pr-ci-failed", "pr"),
				candidate("worktree-apart", "folder"),
				candidate("waiting-session", "s1"),
			]),
		).toStrictEqual(["s1", "folder", "pr"]);
	});

	it("shows low-value rows only when nothing else qualifies", () =>
	{
		expect(seats([candidate("cli-import", "cli"), candidate("waiting-session", "s1")])).toStrictEqual(["s1"]);
		expect(seats([candidate("cli-import", "cli")])).toStrictEqual(["cli"]);
	});

	it("shows up to three waiting sessions as rows", () =>
	{
		expect(seats(blocked(3))).toStrictEqual(["s1", "s2", "s3"]);
	});

	it("folds a family past its seats into two rows and a plural 'more' row", () =>
	{
		expect(seats(blocked(6))).toStrictEqual([
			"s1",
			"s2",
			{
				title: "Claude is waiting in 4 more sessions",
				dismissLabel: "Dismiss 4 waiting sessions",
				rest: ["s3", "s4", "s5", "s6"],
			},
		]);
	});

	it("gives a family the leftover seat, else one whole-family row", () =>
	{
		expect(seats([...blocked(3), candidate("pr-ci-failed", "pr")])).toStrictEqual([
			"s1",
			{
				title: "Claude is waiting in 2 more sessions",
				dismissLabel: "Dismiss 2 waiting sessions",
				rest: ["s2", "s3"],
			},
			"pr",
		]);
		expect(seats([...blocked(2), candidate("pr-ci-failed", "pr"), candidate("worktree-apart", "f")])).toStrictEqual(
			[
				{
					title: "Claude is waiting in 2 sessions",
					dismissLabel: "Dismiss 2 waiting sessions",
					rest: ["s1", "s2"],
				},
				"f",
				"pr",
			],
		);
	});

	it("titles the rest row in the singular and plural", () =>
	{
		expect(
			[1, 4].flatMap((n) => [waitingRestTitle(n, false), waitingRestTitle(n, true), waitingDismissLabel(n)]),
		).toStrictEqual([
			"Claude is waiting in 1 more session",
			"Claude is waiting in 1 session",
			"Dismiss 1 waiting session",
			"Claude is waiting in 4 more sessions",
			"Claude is waiting in 4 sessions",
			"Dismiss 4 waiting sessions",
		]);
	});

	it("hides a dismissed row until its stamp moves past the dismissal", () =>
	{
		const s1 = candidate("waiting-session", "s1", 100);
		const dismissed =
		{
			[nextStepKey(s1)]: 150,
		};
		expect(seats([s1, candidate("waiting-session", "s2")], dismissed)).toStrictEqual(["s2"]);
		expect(
			seats(
				[
					{
						...s1,
						stamp: 200,
					},
					candidate("waiting-session", "s2"),
				],
				dismissed,
			),
		).toStrictEqual(["s1", "s2"]);
	});

	it("keys dismissals by row and subject", () =>
	{
		expect(nextStepKey(candidate("waiting-session", "abc"))).toBe("next-step:waiting-session:abc");
	});
});

describe("folder PR next steps", () =>
{
	const GIT =
	{
		exists: true,
		isGitRepo: true,
		headBranch: "feat",
		defaultBranch: "main",
		uncommittedFiles: 0,
		hasRemote: true,
		pushed: true,
	};
	const PR: NonNullable<FolderPr["pr"]> =
	{
		repo: "owner/repo",
		number: 7,
		title: "Add the thing",
		branch: "feat",
		failing: true,
		failingCheckName: "lint",
		failureStamp: "s\nlint",
		unansweredReviewComments: 0,
		newestReviewCommentId: 0,
	};
	const CI: NextStepCandidate =
	{
		id: "pr-ci-failed",
		kind: "prefill",
		subject: "owner/repo#7\u0000s\nlint",
		stamp: 0,
		title: "Fix the failing checks",
		detail: "lint",
		tooltipText: "lint is failing on feat.",
		dismissLabel: "Dismiss the failing checks",
		prefill: "Fix the failing CI checks on feat: find out why they fail and fix them.",
	};
	const REVIEW: NextStepCandidate =
	{
		id: "pr-review-comments",
		kind: "prefill",
		subject: "owner/repo#7\u000012",
		stamp: 0,
		title: "Answer 2 review comments",
		detail: "Add the thing",
		tooltipText: "Add the thing",
		dismissLabel: "Dismiss the review comments",
		prefill:
			"Read the unresolved review comments on owner/repo#7 and address each one: make the change, or reply with why not.",
	};

	function prRows(overrides: Partial<FolderPrNextStepSource> = {}): NextStepCandidate[]
	{
		return folderPrNextStepCandidates(
			{
				git: GIT,
				pr:
				{
					status: "found",
					pr: PR,
				},
				worktreeOn: false,
				used: new Set(),
				launching: false,
				...overrides,
			},
		);
	}

	it("looks up the PR only for a git folder on a non-default branch with Worktree off", () =>
	{
		expect([
			folderPrBranch(GIT, false),
			folderPrBranch(
				{
					...GIT,
					headBranch: "main",
				},
				false,
			),
			folderPrBranch(
				{
					...GIT,
					headBranch: null,
				},
				false,
			),
			folderPrBranch(GIT, true),
			folderPrBranch(
				{
					...GIT,
					exists: true,
					isGitRepo: false,
				},
				false,
			),
			folderPrBranch(undefined, false),
		]).toStrictEqual(["feat", null, null, null, null, null]);
	});

	it("offers to fix a named failing check, prefilling upstream's prompt", () =>
	{
		expect(prRows()).toStrictEqual([CI]);
	});

	it("has no detail and a generic tooltip when no failing check is named", () =>
	{
		const {failingCheckName: _, ...unnamed} = PR;
		expect(
			prRows(
				{
					pr:
					{
						status: "found",
						pr: unnamed,
					},
				},
			),
		).toStrictEqual([
			{
				...CI,
				detail: null,
				tooltipText: "Checks are failing on feat.",
			},
		]);
	});

	it("offers to answer unresolved review comments, in the singular and plural", () =>
	{
		const review =
		{
			...PR,
			failing: false,
			unansweredReviewComments: 2,
			newestReviewCommentId: 12,
		};
		expect(
			prRows(
				{
					pr:
					{
						status: "found",
						pr: review,
					},
				},
			),
		).toStrictEqual([REVIEW]);
		expect(
			prRows(
				{
					pr:
					{
						status: "found",
						pr:
						{
							...review,
							unansweredReviewComments: 1,
						},
					},
				},
			).map((c) => c.title),
		).toStrictEqual(["Answer 1 review comment"]);
		expect([1, 4].map(reviewCommentsTitle)).toStrictEqual(["Answer 1 review comment", "Answer 4 review comments"]);
	});

	it("leaves out the review row's detail and tooltip for an empty PR title", () =>
	{
		const review =
		{
			...PR,
			title: "",
			failing: false,
			unansweredReviewComments: 2,
			newestReviewCommentId: 12,
		};
		const {tooltipText: _, ...untitled} = REVIEW;
		expect(
			prRows(
				{
					pr:
					{
						status: "found",
						pr: review,
					},
				},
			),
		).toStrictEqual([
			{
				...untitled,
				detail: null,
			},
		]);
	});

	it("seats the CI row before the review row, after waiting sessions", () =>
	{
		const both = prRows(
			{
				pr:
				{
					status: "found",
					pr:
					{
						...PR,
						unansweredReviewComments: 2,
						newestReviewCommentId: 12,
					},
				},
			},
		);
		expect(seats([...both.toReversed(), ...blocked(1)])).toStrictEqual(["s1", CI.subject, REVIEW.subject]);
	});

	it("has no rows on the default branch, detached, with Worktree on, while launching, or without a found PR", () =>
	{
		expect(
			[
				prRows(
					{
						git:
						{
							...GIT,
							headBranch: "main",
						},
					},
				),
				prRows(
					{
						git:
						{
							...GIT,
							headBranch: null,
						},
					},
				),
				prRows(
					{
						git: undefined,
					},
				),
				prRows(
					{
						worktreeOn: true,
					},
				),
				prRows(
					{
						launching: true,
					},
				),
				prRows(
					{
						pr:
						{
							status: "none",
						},
					},
				),
				prRows(
					{
						pr:
						{
							status: "off",
						},
					},
				),
				prRows(
					{
						pr: undefined,
					},
				),
				prRows(
					{
						pr:
						{
							status: "found",
							pr:
							{
								...PR,
								branch: "other",
							},
						},
					},
				),
				prRows(
					{
						used: new Set([nextStepKey(CI)]),
					},
				),
			].map((candidates) => candidates.length),
		).toStrictEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	});

	it("brings a dismissed CI row back on a new failure and a review row back on a newer comment", () =>
	{
		const dismissed =
		{
			[nextStepKey(CI)]: 1_000,
			[nextStepKey(REVIEW)]: 1_000,
		};
		const review =
		{
			...PR,
			unansweredReviewComments: 2,
			newestReviewCommentId: 12,
		};
		expect(
			seats(
				prRows(
					{
						pr:
						{
							status: "found",
							pr: review,
						},
					},
				),
				dismissed,
			),
		).toStrictEqual([]);
		expect(
			seats(
				prRows(
					{
						pr:
						{
							status: "found",
							pr:
							{
								...review,
								failureStamp: "t\nlint",
								newestReviewCommentId: 13,
							},
						},
					},
				),
				dismissed,
			),
		).toStrictEqual(["owner/repo#7\u0000t\nlint", "owner/repo#7\u000013"]);
	});
});

describe("folder next steps", () =>
{
	const DIRTY =
	{
		exists: true,
		isGitRepo: true,
		headBranch: "feat/x",
		defaultBranch: "main",
		uncommittedFiles: 3,
		hasRemote: true,
		pushed: true,
	};
	const PROMPT =
		"Continue the work in progress on feat/x: look at the uncommitted changes, tell me what state they\u2019re in, and finish what\u2019s started.";
	const WORKTREE: NextStepCandidate =
	{
		id: "worktree-apart",
		kind: "worktree",
		subject: "/p",
		stamp: 0,
		title: "Turn on Worktree",
		detail: "Session running here",
		tooltipText:
			"Another session is running in this folder. Worktree gives this session its own copy, so their changes stay apart.",
		dismissLabel: "Dismiss the Worktree suggestion",
	};
	const CONTINUE: NextStepCandidate =
	{
		id: "continue-branch",
		kind: "prefill",
		subject: "/p\u0000feat/x\u00003",
		stamp: 0,
		title: "Continue uncommitted work",
		detail: "3 files",
		tooltipText: "3 uncommitted files on feat/x",
		dismissLabel: "Dismiss the uncommitted work",
		prefill: PROMPT,
	};

	function folder(overrides: Partial<FolderNextStepSource> = {}): NextStepCandidate[]
	{
		return folderNextStepCandidates(
			{
				folder: "/p",
				git: DIRTY,
				runningHere: false,
				worktreeOn: false,
				worktreeTaken: false,
				used: new Set(),
				failed: null,
				launching: false,
				...overrides,
			},
		);
	}

	it("suggests Worktree only for a git folder with a session running here and Worktree off", () =>
	{
		expect(
			folder(
				{
					git:
					{
						...DIRTY,
						uncommittedFiles: 0,
						hasRemote: true,
						pushed: true,
					},
					runningHere: true,
				},
			),
		).toStrictEqual([WORKTREE]);
		expect(
			folder(
				{
					git:
					{
						...DIRTY,
						uncommittedFiles: 0,
						hasRemote: true,
						pushed: true,
					},
				},
			),
		).toStrictEqual([]);
		expect(
			folder(
				{
					git:
					{
						exists: true,
						isGitRepo: false,
						headBranch: null,
						defaultBranch: null,
						uncommittedFiles: 0,
						hasRemote: true,
						pushed: true,
					},
					runningHere: true,
				},
			),
		).toStrictEqual([]);
		expect(
			folder(
				{
					git: undefined,
					runningHere: true,
				},
			),
		).toStrictEqual([]);
		expect(
			folder(
				{
					folder: undefined,
					runningHere: true,
				},
			),
		).toStrictEqual([]);
	});

	it("keeps a pressed Worktree row as taken, and drops it when Worktree was turned on elsewhere", () =>
	{
		expect(
			folder(
				{
					git:
					{
						...DIRTY,
						uncommittedFiles: 0,
						hasRemote: true,
						pushed: true,
					},
					runningHere: true,
					worktreeOn: true,
					worktreeTaken: true,
				},
			),
		).toStrictEqual([
			{
				...WORKTREE,
				taken: true,
			},
		]);
		expect(
			folder(
				{
					git:
					{
						...DIRTY,
						uncommittedFiles: 0,
						hasRemote: true,
						pushed: true,
					},
					runningHere: true,
					worktreeOn: true,
				},
			),
		).toStrictEqual([]);
	});

	it("offers to continue uncommitted work on a non-default branch, with upstream's copy and plurals", () =>
	{
		expect(folder()).toStrictEqual([CONTINUE]);
		expect(
			folder(
				{
					git:
					{
						...DIRTY,
						uncommittedFiles: 1,
						hasRemote: true,
						pushed: true,
					},
				},
			),
		).toStrictEqual([
			{
				...CONTINUE,
				subject: "/p\u0000feat/x\u00001",
				detail: "1 file",
				tooltipText: "1 uncommitted file on feat/x",
			},
		]);
		expect(
			folder(
				{
					git:
					{
						...DIRTY,
						uncommittedFiles: 2,
						hasRemote: true,
						pushed: true,
					},
				},
			).map((c) => [c.detail, c.tooltipText]),
		).toStrictEqual([["2 files", "2 uncommitted files on feat/x"]]);
	});

	it("doesn't offer to continue on the default branch, without changes, with Worktree on, or without both branches", () =>
	{
		expect(
			[
				folder(
					{
						git:
						{
							...DIRTY,
							headBranch: "main",
						},
					},
				),
				folder(
					{
						git:
						{
							...DIRTY,
							uncommittedFiles: 0,
							hasRemote: true,
							pushed: true,
						},
					},
				),
				folder(
					{
						worktreeOn: true,
					},
				),
				folder(
					{
						git:
						{
							...DIRTY,
							defaultBranch: null,
						},
					},
				),
				folder(
					{
						git:
						{
							...DIRTY,
							headBranch: null,
						},
					},
				),
				folder(
					{
						used: new Set([nextStepKey(CONTINUE)]),
					},
				),
			].map((candidates) => candidates.length),
		).toStrictEqual([0, 0, 0, 0, 0, 0]);
	});

	it("brings a dismissed continue row back once the uncommitted file count changes", () =>
	{
		const dismissed =
		{
			[nextStepKey(CONTINUE)]: 1_000,
		};
		expect(seats(folder(), dismissed)).toStrictEqual([]);
		expect(
			seats(
				folder(
					{
						git:
						{
							...DIRTY,
							uncommittedFiles: 4,
							hasRemote: true,
							pushed: true,
						},
					},
				),
				dismissed,
			),
		).toStrictEqual(["/p\u0000feat/x\u00004"]);
	});

	it("never brings a dismissed Worktree row back for that folder", () =>
	{
		const candidates = folder(
			{
				git:
				{
					...DIRTY,
					uncommittedFiles: 0,
					hasRemote: true,
					pushed: true,
				},
				runningHere: true,
			},
		);
		expect(
			seats(
				candidates,
				{
					[nextStepKey(WORKTREE)]: 0,
				},
			),
		).toStrictEqual([]);
	});

	it("resumes a failed session, which returns after a new error", () =>
	{
		const failed =
		{
			sessionId: "s9",
			title: "Fix bug",
			failedAt: 700,
		};
		const resume: NextStepCandidate =
		{
			id: "resume-session",
			kind: "open",
			subject: "s9",
			stamp: 700,
			title: "Fix bug",
			detail: "Hit an error",
			tooltip: "Hit an error",
		};
		expect(
			folder(
				{
					git:
					{
						...DIRTY,
						uncommittedFiles: 0,
						hasRemote: true,
						pushed: true,
					},
					failed,
				},
			),
		).toStrictEqual([resume]);
		expect(
			seats(
				[resume],
				{
					[nextStepKey(resume)]: 700,
				},
			),
		).toStrictEqual([]);
		expect(
			seats(
				[
					{
						...resume,
						stamp: 900,
					},
				],
				{
					[nextStepKey(resume)]: 700,
				},
			),
		).toStrictEqual(["s9"]);
	});

	it("emits no folder rows while the draft is launching", () =>
	{
		expect(
			folder(
				{
					runningHere: true,
					failed:
					{
						sessionId: "s9",
						title: "Fix bug",
						failedAt: 700,
					},
					launching: true,
				},
			),
		).toStrictEqual([]);
	});

	it("sorts resume-session after waiting sessions in the blocked family and folds it into the rest row", () =>
	{
		const resume = folder(
			{
				git:
				{
					...DIRTY,
					uncommittedFiles: 0,
					hasRemote: true,
					pushed: true,
				},
				failed:
				{
					sessionId: "s9",
					title: "Fix bug",
					failedAt: 700,
				},
			},
		);
		expect(seats([...resume, ...blocked(1)])).toStrictEqual(["s1", "s9"]);
		expect(seats([...resume, ...blocked(3)])).toStrictEqual([
			"s1",
			"s2",
			{
				title: "Claude is waiting in 2 more sessions",
				dismissLabel: "Dismiss 2 waiting sessions",
				rest: ["s3", "s9"],
			},
		]);
	});
});

describe("sessionRunningIn", () =>
{
	const live =
	{
		project: "-p",
		state: "idle",
		archived: false,
	} as const;

	it("counts a live, unarchived session in exactly the folder's project", () =>
	{
		expect([
			sessionRunningIn([live], "-p"),
			sessionRunningIn(
				[
					{
						...live,
						state: "working",
					},
				],
				"-p",
			),
			sessionRunningIn(
				[
					{
						...live,
						state: "unknown",
					},
				],
				"-p",
			),
			sessionRunningIn(
				[
					{
						...live,
						state: "ended",
					},
				],
				"-p",
			),
			sessionRunningIn(
				[
					{
						...live,
						archived: true,
					},
				],
				"-p",
			),
			sessionRunningIn(
				[
					{
						...live,
						project: "-p-sub",
					},
				],
				"-p",
			),
			sessionRunningIn([live], undefined),
			sessionRunningIn([], "-p"),
		]).toStrictEqual([true, true, true, false, false, false, false, false]);
	});
});

describe("auto-mode next step", () =>
{
	const ROW: NextStepCandidate =
	{
		id: "auto-mode",
		kind: "auto-mode",
		subject: "",
		stamp: 0,
		title: "Turn on auto mode",
		detail: null,
		dismissLabel: "Dismiss auto mode",
	};
	const QUALIFIES: AutoModeNextStepSource =
	{
		folder: "/p",
		settled: true,
		mode: "default",
		autoIsDefault: true,
		autoModeSetupComplete: false,
		launching: false,
	};

	it("offers the row for every non-Auto mode once the draft qualifies", () =>
	{
		expect(
			["default", "acceptEdits", "plan", "bypassPermissions", "dontAsk"].map((mode) =>
				autoModeNextStepCandidates(
					{
						...QUALIFIES,
						mode,
					},
				),
			),
		).toStrictEqual([[ROW], [ROW], [ROW], [ROW], [ROW]]);
	});

	it("drops the row for each of upstream's gate terms", () =>
	{
		expect(
			[
				{
					mode: "auto",
				},
				{
					settled: false,
				},
				{
					autoIsDefault: false,
				},
				{
					autoModeSetupComplete: true,
				},
				{
					launching: true,
				},
				{
					folder: undefined,
				},
			].map((change) =>
				autoModeNextStepCandidates(
					{
						...QUALIFIES,
						...change,
					},
				),
			),
		).toStrictEqual([[], [], [], [], [], []]);
	});

	it("is low value, keyed by its bare id, and stays dismissed", () =>
	{
		const waiting = candidate("waiting-session", "s1");
		expect([
			selectNextSteps(
				{
					candidates: [ROW],
					dismissed: {},
				},
			),
			selectNextSteps(
				{
					candidates: [waiting, ROW],
					dismissed: {},
				},
			),
			selectNextSteps(
				{
					candidates: [ROW],
					dismissed:
					{
						"next-step:auto-mode:": Date.now(),
					},
				},
			),
			nextStepKey(ROW),
		]).toStrictEqual([
			[
				{
					type: "row",
					candidate: ROW,
				},
			],
			[
				{
					type: "row",
					candidate: waiting,
				},
			],
			[],
			"next-step:auto-mode:",
		]);
	});
});

describe("nextStepIcon", () =>
{
	it("gives upstream's icon to non-blocking auto-mode, cli-import and connect-github rows and the quiet-start speech bubble to waiting rows", () =>
	{
		const ids: NextStepId[] = [
			"auto-mode",
			"cli-import",
			"connect-github",
			"waiting-session",
			"resume-session",
			"worktree-apart",
			"pr-ci-failed",
			"pr-review-comments",
			"suggested-task",
			"continue-branch",
		];
		expect([
			...ids.map((id) => [
				id,
				nextStepIcon(
					{
						id,
					},
				),
			]),
			[
				"connect-github blocking",
				nextStepIcon(
					{
						id: "connect-github",
						blocksSend: true,
					},
				),
			],
		]).toStrictEqual([
			["auto-mode", "Lightning"],
			["cli-import", "CommandLinePrompt"],
			["connect-github", "Github"],
			["waiting-session", "Chat"],
			["resume-session", "Chat"],
			["worktree-apart", undefined],
			["pr-ci-failed", undefined],
			["pr-review-comments", undefined],
			["suggested-task", undefined],
			["continue-branch", undefined],
			["connect-github blocking", undefined],
		]);
	});
});

describe("nextStepTooltip", () =>
{
	it("follows upstream's card copy: waiting rows stack title over detail, others need their own text", () =>
	{
		const base =
		{
			stamp: 0,
			subject: "s",
		};
		expect([
			nextStepTooltip(
				{
					...base,
					id: "waiting-session",
					title: "Task 1",
					detail: "Asked a question",
				},
			),
			nextStepTooltip(
				{
					...base,
					id: "resume-session",
					title: "Task 2",
					detail: "Hit an error",
					tooltip: "Hit an error",
				},
			),
			nextStepTooltip(
				{
					...base,
					id: "waiting-session",
					title: "Task 3",
					detail: null,
				},
			),
			nextStepTooltip(
				{
					...base,
					id: "worktree-apart",
					title: "Turn on Worktree",
					detail: "Session running here",
					tooltipText: "Another session is running in this folder.",
				},
			),
			nextStepTooltip(
				{
					...base,
					id: "pr-review-comments",
					title: "Answer 2 review comments",
					detail: null,
				},
			),
			nextStepTooltip(
				{
					...base,
					id: "connect-github",
					title: "Connect GitHub",
					detail: null,
				},
			),
			nextStepTooltip(
				{
					...base,
					id: "cli-import",
					title: "Import CLI sessions",
					detail: null,
				},
			),
			nextStepTooltip(
				{
					...base,
					id: "auto-mode",
					title: "Turn on auto mode",
					detail: null,
				},
			),
		]).toStrictEqual([
			{
				content: "Task 1",
				text: "Task 1",
				detail: "Asked a question",
			},
			{
				content: "Task 2",
				text: "Task 2",
				detail: "Hit an error",
			},
			{
				content: "Task 3",
				text: "Task 3",
			},
			{
				content: "Another session is running in this folder.",
				text: "Another session is running in this folder.",
			},
			undefined,
			undefined,
			undefined,
			undefined,
		]);
	});
});

describe("latchNextStepSlots", () =>
{
	const waiting = (subject: string) => candidate("waiting-session", subject);
	const ranked = (...candidates: NextStepCandidate[]) =>
		selectNextSteps(
			{
				candidates,
				dismissed: {},
			},
		);
	const slots = (keys: string[], ...candidates: NextStepCandidate[]) =>
		latchNextStepSlots(ranked(...candidates), keys).map(nextStepRowKey);

	it("keeps the latched slots and gives newcomers the freed or trailing slots, like upstream's Ube", () =>
	{
		const prCi = candidate("pr-ci-failed", "pr");
		const cont = candidate("continue-branch", "c");
		const worktree = candidate("worktree-apart", "/p");
		expect([
			slots([], waiting("X"), prCi, cont),
			slots(["pr-ci-failed", "continue-branch"], waiting("X"), prCi, cont),
			slots(["worktree-apart", "pr-ci-failed", "continue-branch"], waiting("X"), worktree, prCi, cont),
			slots(
				["waiting-session:A", "waiting-session:B", "blocked-sessions"],
				waiting("Z"),
				waiting("A"),
				waiting("B"),
				waiting("C"),
				waiting("D"),
			),
			slots(["waiting-session:A", "pr-ci-failed", "continue-branch"], waiting("Z"), prCi, cont),
			slots(["worktree-apart", "pr-ci-failed", "continue-branch"], prCi, cont),
		]).toStrictEqual([
			["waiting-session:X", "pr-ci-failed", "continue-branch"],
			["pr-ci-failed", "continue-branch", "waiting-session:X"],
			["worktree-apart", "pr-ci-failed", "waiting-session:X"],
			["waiting-session:A", "waiting-session:Z", "blocked-sessions"],
			["waiting-session:Z", "pr-ci-failed", "continue-branch"],
			["pr-ci-failed", "continue-branch"],
		]);
	});
});
