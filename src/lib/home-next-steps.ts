import {assertNever} from "./assert-never";
import type {FolderGitStatus} from "./api/home-folder-status";
import type {FolderPr} from "./api/home-folder-pr";

/** Upstream's /code start-card "Next steps" candidate ids, in priority order. */
const NEXT_STEP_PRIORITY = [
	"waiting-session",
	"resume-session",
	"worktree-apart",
	"pr-ci-failed",
	"pr-review-comments",
	"suggested-task",
	"continue-branch",
	"connect-github",
	"cli-import",
	"auto-mode",
] as const;
export type NextStepId = (typeof NEXT_STEP_PRIORITY)[number];

/** Shown only when nothing else qualifies. */
const LOW_VALUE: ReadonlySet<NextStepId> = new Set(["connect-github", "cli-import", "auto-mode"]);

const FAMILY: Partial<Record<NextStepId, string>> =
{
	"waiting-session": "blocked-sessions",
	"resume-session": "blocked-sessions",
	"suggested-task": "suggested-tasks",
};

/** Upstream's three visible seats. */
const SEATS = 3;

export interface NextStepCandidate
{
	id: NextStepId;
	/** What the row is about, e.g. the session id. */
	subject: string;
	/** Activity time; a dismissed row returns once this moves past its dismissal. */
	stamp: number;
	title: string;
	detail: string | null;
	/** The hover tooltip's detail line, when it says more than `detail`. */
	tooltip?: string;
	/** A text-only tooltip (no title line) in place of the title-over-detail one. */
	tooltipText?: string;
	/** The dismiss button's label, `Dismiss “{title}”` by default. */
	dismissLabel?: string;
	/**
	 * What a press does: open the subject's session (the default), turn on Worktree, prefill the composer, or set the
	 * draft's mode to Auto.
	 */
	kind?: "open" | "worktree" | "prefill" | "auto-mode";
	/** The row must be acted on before the draft can send (upstream's `blocksSend`); such a row gets no icon. */
	blocksSend?: true;
	/** A pressed Worktree row, shown as the static "Worktree is on" row. */
	taken?: true;
	/** The composer text a `prefill` press fills in. */
	prefill?: string;
}

export type NextStepRow<C extends NextStepCandidate> =
	|
	  {
			type: "row";
			candidate: C;
	  }
	|
	  {
			type: "rest";
			title: string;
			dismissLabel: string;
			rest: C[];
	  };

/** Upstream's cds icon names for the rows whose card copy (`p5`) has one. */
export type NextStepIconName = "Chat" | "Lightning" | "CommandLinePrompt" | "Folder" | "Github";

/**
 * Upstream's leading row icon (`a5` gate over `p5` card copy): none for a row that blocks sending, else `Lightning`
 * for auto-mode, `CommandLinePrompt` for cli-import, `Github` for connect-github and the quiet-start speech bubble
 * (`Chat`) for a waiting or resumable session. Upstream's non-blocking
 * `choose-folder` gets `Folder` once a local producer exists.
 */
export function nextStepIcon(candidate: Pick<NextStepCandidate, "id" | "blocksSend">): NextStepIconName | undefined
{
	if (candidate.blocksSend === true) return undefined;
	switch (candidate.id)
	{
		case "auto-mode":
			return "Lightning";
		case "cli-import":
			return "CommandLinePrompt";
		case "connect-github":
			return "Github";
		case "waiting-session":
		case "resume-session":
			return "Chat";
		case "worktree-apart":
		case "pr-ci-failed":
		case "pr-review-comments":
		case "suggested-task":
		case "continue-branch":
			return undefined;
		default:
			return assertNever(candidate.id);
	}
}

/** A row's hover tooltip and the hidden text that describes its button. */
export interface NextStepTooltip
{
	content: string;
	detail?: string;
	text: string;
}

/**
 * Upstream's row tooltip (`p5` card copy, drawn by `X8`/`Y8`): a waiting row's title over its status, else the row's
 * own text-only tooltip. Rows without one (`choose-folder`, `add-repository`, `connect-github`, `cli-import`,
 * `auto-mode`, and `pr-review-comments` without a PR title) render no tooltip and no `aria-describedby`.
 */
export function nextStepTooltip(candidate: NextStepCandidate): NextStepTooltip | undefined
{
	if (candidate.id === "waiting-session" || candidate.id === "resume-session")
	{
		const detail = candidate.tooltip ?? candidate.detail ?? undefined;
		return detail === undefined
			?
				{
					content: candidate.title,
					text: candidate.title,
				}
			:
				{
					content: candidate.title,
					text: candidate.title,
					detail,
				};
	}
	const text = candidate.tooltipText;
	return text === undefined
		? undefined
		:
			{
				content: text,
				text,
			};
}

/** Rows keyed by their subject (upstream's `f5`); every other row's key is its bare id. */
const SUBJECT_KEYED_IDS: ReadonlySet<NextStepId> = new Set(["waiting-session", "resume-session", "suggested-task"]);

/**
 * Upstream's row key (`f5`), used for the React key, `data-row-key`, the hold and the slot latch. It differs from the
 * dismissal key (`nextStepKey`): a folder row keeps its key while its subject changes (e.g. continue-branch's file
 * count), so its `li` stays mounted and keeps hover, tooltip and focus.
 */
export function nextStepCandidateKey(candidate: Pick<NextStepCandidate, "id" | "subject">): string
{
	return SUBJECT_KEYED_IDS.has(candidate.id) ? `${candidate.id}:${candidate.subject}` : candidate.id;
}

/** A row's key: its candidate's, or the rest row's family. */
export function nextStepRowKey<C extends NextStepCandidate>(row: NextStepRow<C>): string
{
	return row.type === "row" ? nextStepCandidateKey(row.candidate) : "blocked-sessions";
}

function rowFamily<C extends NextStepCandidate>(row: NextStepRow<C>): string
{
	return row.type === "rest" ? "blocked-sessions" : (FAMILY[row.candidate.id] ?? row.candidate.id);
}

/**
 * Upstream's slot reorder (`Ube`) for a list already drawn in this opening: each latched key takes its row back in
 * place, a slot whose row is gone is filled by the next new ranked row, and the other new rows go after. Families
 * then regroup at their first position, the rest row last within its family. Upstream's `blocksSend` rows lead; no
 * local row blocks sending.
 */
export function latchNextStepSlots<C extends NextStepCandidate>(
	ranked: readonly NextStepRow<C>[],
	keys: readonly string[],
): NextStepRow<C>[]
{
	const remaining = [...ranked];
	const latched = keys.map((key) =>
	{
		const index = remaining.findIndex((row) => nextStepRowKey(row) === key);
		return index === -1 ? undefined : remaining.splice(index, 1)[0];
	});
	const sequence = [...latched.map((row) => row ?? remaining.shift()), ...remaining].filter(
		(row): row is NextStepRow<C> => row !== undefined,
	);
	const families = new Map<string, NextStepRow<C>[]>();
	for (const row of sequence)
	{
		const family = rowFamily(row);
		families.set(family, [...(families.get(family) ?? []), row]);
	}
	return [...families.values()].flatMap((rows) =>
		rows.toSorted((a, b) => Number(a.type === "rest") - Number(b.type === "rest")),
	);
}

/** The dismissal store key for a candidate's {row, subject}; its stamp is compared at read time. */
export function nextStepKey(candidate: Pick<NextStepCandidate, "id" | "subject">): string
{
	return `next-step:${candidate.id}:${candidate.subject}`;
}

/** "Claude is waiting in 2 more sessions", or without "more" when the rest row stands for the whole family. */
export function waitingRestTitle(count: number, whole: boolean): string
{
	return `Claude is waiting in ${count}${whole ? "" : " more"} ${count === 1 ? "session" : "sessions"}`;
}

export function waitingDismissLabel(count: number): string
{
	return `Dismiss ${count} waiting ${count === 1 ? "session" : "sessions"}`;
}

/**
 * The start card's Next steps seats: live (undismissed) candidates by priority, grouped by family, the
 * first three groups seated one each and the leftover seats given to larger families in order. A family
 * with more members than seats shows seats-1 rows and a "rest" row that holds the others.
 */
export function selectNextSteps<C extends NextStepCandidate>({
	candidates,
	dismissed,
}: {
	candidates: readonly C[];
	dismissed: Readonly<Record<string, number>>;
}): NextStepRow<C>[]
{
	const live = candidates.filter((c) =>
	{
		const dismissedAt = dismissed[nextStepKey(c)];
		return dismissedAt === undefined || c.stamp > dismissedAt;
	});
	const valued = live.some((c) => !LOW_VALUE.has(c.id)) ? live.filter((c) => !LOW_VALUE.has(c.id)) : live;
	const ordered = valued.toSorted((a, b) => NEXT_STEP_PRIORITY.indexOf(a.id) - NEXT_STEP_PRIORITY.indexOf(b.id));

	const groups = new Map<string, C[]>();
	for (const c of ordered)
	{
		const key = FAMILY[c.id] ?? c.id;
		groups.set(key, [...(groups.get(key) ?? []), c]);
	}
	const seated = [...groups.values()].slice(0, SEATS).map((members) => (
	{
		members,
		seats: 1,
	}));
	let leftover = SEATS - seated.length;
	for (const group of seated)
	{
		const extra = Math.min(leftover, group.members.length - 1);
		group.seats += extra;
		leftover -= extra;
	}

	return seated.flatMap(({members, seats}): NextStepRow<C>[] =>
	{
		if (members.length <= seats)
			return members.map((candidate) => (
			{
				type: "row",
				candidate,
			}));
		const shown = members.slice(0, seats - 1);
		const rest = members.slice(seats - 1);
		return [
			...shown.map((candidate): NextStepRow<C> => (
			{
				type: "row",
				candidate,
			})),
			{
				type: "rest",
				title: waitingRestTitle(rest.length, shown.length === 0),
				dismissLabel: waitingDismissLabel(rest.length),
				rest,
			},
		];
	});
}

function plural(count: number, one: string, other: string): string
{
	return `${count} ${count === 1 ? one : other}`;
}

/** Upstream's `pr-review-comments` title. */
export function reviewCommentsTitle(count: number): string
{
	return `Answer ${plural(count, "review comment", "review comments")}`;
}

/**
 * The branch upstream's folder PR query (`yce`) looks up: the git folder's checked-out branch, unless it is
 * detached, the default branch, or Worktree is on (the draft won't run on that checkout). Null turns it off.
 */
export function folderPrBranch(git: FolderGitStatus | undefined, worktreeOn: boolean): string | null
{
	if (git?.isGitRepo !== true || worktreeOn) return null;
	const {headBranch, defaultBranch} = git;
	return headBranch === null || headBranch === defaultBranch ? null : headBranch;
}

/** The launch folder's branch PR, as upstream's PR rows (`Oce`) read it. */
export interface FolderPrNextStepSource
{
	git: FolderGitStatus | undefined;
	/** The folder branch's PR lookup, undefined while loading or off. */
	pr: FolderPr | undefined;
	worktreeOn: boolean;
	/** The keys of the `prefill` rows already pressed for this draft. */
	used: ReadonlySet<string>;
	launching: boolean;
}

/**
 * Upstream's folder-scoped PR rows, each prefilling the composer: "Fix the failing checks" for the launch
 * folder branch's PR with a failing check, and "Answer N review comments" for its unresolved review threads.
 * Each subject carries upstream's stamp (failure stamp, newest comment id), so a dismissed or pressed row
 * returns once it changes.
 */
export function folderPrNextStepCandidates({
	git,
	pr: lookup,
	worktreeOn,
	used,
	launching,
}: FolderPrNextStepSource): NextStepCandidate[]
{
	const branch = folderPrBranch(git, worktreeOn);
	const pr = lookup?.status === "found" ? lookup.pr : undefined;
	if (launching || branch === null || pr === undefined || pr.branch !== branch) return [];
	const ref = `${pr.repo}#${pr.number}`;
	const candidates: NextStepCandidate[] = [];
	if (pr.failing)
	{
		const check = pr.failingCheckName;
		candidates.push(
			{
				id: "pr-ci-failed",
				kind: "prefill",
				subject: `${ref}\0${pr.failureStamp}`,
				stamp: 0,
				title: "Fix the failing checks",
				detail: check ?? null,
				tooltipText:
					check === undefined ? `Checks are failing on ${branch}.` : `${check} is failing on ${branch}.`,
				dismissLabel: "Dismiss the failing checks",
				prefill: `Fix the failing CI checks on ${branch}: find out why they fail and fix them.`,
			},
		);
	}
	if (pr.unansweredReviewComments > 0)
	{
		const review: NextStepCandidate =
		{
			id: "pr-review-comments",
			kind: "prefill",
			subject: `${ref}\0${pr.newestReviewCommentId}`,
			stamp: 0,
			title: reviewCommentsTitle(pr.unansweredReviewComments),
			detail: pr.title === "" ? null : pr.title,
			dismissLabel: "Dismiss the review comments",
			prefill: `Read the unresolved review comments on ${ref} and address each one: make the change, or reply with why not.`,
		};
		if (pr.title !== "") review.tooltipText = pr.title;
		candidates.push(review);
	}
	return candidates.filter((candidate) => !used.has(nextStepKey(candidate)));
}

/**
 * Upstream's `runningHere`: a session runs in exactly the launch folder (its project, not a subfolder's).
 * Upstream reads a desktop `isRunning` flag; locally any live CLI counts, since two CLIs editing one
 * checkout is the hazard the Worktree row warns about.
 */
export function sessionRunningIn(
	sessions: readonly
	{
		project: string;
		state: string;
		archived: boolean;
	}[],
	projectId: string | undefined,
): boolean
{
	return (
		projectId !== undefined &&
		sessions.some((session) => session.project === projectId && session.state !== "ended" && !session.archived)
	);
}

/** The launch folder's state that upstream's folder-scoped rows (`qoe`) read. */
export interface FolderNextStepSource
{
	folder: string | undefined;
	/** The folder's working tree, undefined until it loads. */
	git: FolderGitStatus | undefined;
	/** A live session is running in exactly this folder. */
	runningHere: boolean;
	worktreeOn: boolean;
	/** Worktree was turned on by pressing the row, for this draft and folder. */
	worktreeTaken: boolean;
	/** The keys of the `prefill` rows already pressed for this draft. */
	used: ReadonlySet<string>;
	/** The newest errored, unseen session in the folder. */
	failed:
	{
		sessionId: string;
		title: string;
		failedAt: number;
	} | null;
	launching: boolean;
}

function worktreeCandidate({folder, git, runningHere, worktreeOn, worktreeTaken}: FolderNextStepSource)
{
	if (folder === undefined || git?.isGitRepo !== true || !runningHere || (worktreeOn && !worktreeTaken)) return [];
	const candidate: NextStepCandidate =
	{
		id: "worktree-apart",
		kind: "worktree",
		// A zero stamp never passes its dismissal, so a dismissed row never returns for this folder.
		subject: folder,
		stamp: 0,
		title: "Turn on Worktree",
		detail: "Session running here",
		tooltipText:
			"Another session is running in this folder. Worktree gives this session its own copy, so their changes stay apart.",
		dismissLabel: "Dismiss the Worktree suggestion",
	};
	return [
		worktreeTaken
			?
				{
					...candidate,
					taken: true as const,
				}
			: candidate,
	];
}

function continueCandidate({folder, git, worktreeOn, used}: FolderNextStepSource): NextStepCandidate[]
{
	if (folder === undefined || git === undefined || worktreeOn) return [];
	const {headBranch: branch, defaultBranch, uncommittedFiles: files} = git;
	if (branch === null || defaultBranch === null || branch === defaultBranch || files === 0) return [];
	const candidate: NextStepCandidate =
	{
		id: "continue-branch",
		kind: "prefill",
		// The file count in the subject makes a changed count a new, undismissed row (upstream's stamp equality).
		subject: `${folder}\0${branch}\0${files}`,
		stamp: 0,
		title: "Continue uncommitted work",
		detail: plural(files, "file", "files"),
		tooltipText: `${plural(files, "uncommitted file", "uncommitted files")} on ${branch}`,
		dismissLabel: "Dismiss the uncommitted work",
		prefill: `Continue the work in progress on ${branch}: look at the uncommitted changes, tell me what state they\u2019re in, and finish what\u2019s started.`,
	};
	return used.has(nextStepKey(candidate)) ? [] : [candidate];
}

/**
 * Upstream's launch-folder rows: "Waiting {title} · Hit an error" for the folder's failed session,
 * "Turn on Worktree" when another session runs in the git folder, and "Continue uncommitted work" for a
 * non-default branch with uncommitted files. None while the draft is launching.
 */
export function folderNextStepCandidates(source: FolderNextStepSource): NextStepCandidate[]
{
	if (source.launching) return [];
	const {failed} = source;
	return [
		...(failed === null
			? []
			: [
					{
						id: "resume-session",
						kind: "open",
						subject: failed.sessionId,
						stamp: failed.failedAt,
						title: failed.title,
						detail: "Hit an error",
						tooltip: "Hit an error",
					} satisfies NextStepCandidate,
				]),
		...worktreeCandidate(source),
		...continueCandidate(source),
	];
}

/** What upstream's auto-mode row gate reads. */
export interface AutoModeNextStepSource
{
	/** The launch folder; undefined when no local pick can run (upstream's `localPickUnrunnable`). */
	folder: string | undefined;
	/** The draft's mode sources have loaded (upstream's `permission.settled`). */
	settled: boolean;
	/** The draft's current mode: the chin's pick, else the folder's remembered mode or the settings default. */
	mode: string;
	/** Upstream's `ccd_auto_default_mode` flag, the consent guard's `autoIsDefault`: an Auto pick owes no consent. */
	autoIsDefault: boolean;
	/** The CLI's `/auto-mode-setup` is done (upstream's `setupComplete`). */
	autoModeSetupComplete: boolean;
	launching: boolean;
}

/**
 * Upstream's "Turn on auto mode" row (`qCe`, gate `D`). The local auto option is always offered, and every local
 * draft is a local environment, so those terms always hold. A zero stamp keeps a dismissal permanent.
 */
export function autoModeNextStepCandidates({
	folder,
	settled,
	mode,
	autoIsDefault,
	autoModeSetupComplete,
	launching,
}: AutoModeNextStepSource): NextStepCandidate[]
{
	if (folder === undefined || !settled || !autoIsDefault || autoModeSetupComplete || mode === "auto" || launching)
		return [];
	return [
		{
			id: "auto-mode",
			kind: "auto-mode",
			subject: "",
			stamp: 0,
			title: "Turn on auto mode",
			detail: null,
			dismissLabel: "Dismiss auto mode",
		},
	];
}
