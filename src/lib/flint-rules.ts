import type {PullRequestState} from "./session-state";
import {stripHiddenChars} from "./hidden-chars";

/**
 * Upstream's "flint" next-action rules (cd4f82e77): which chips the "Suggested next actions" row offers once a turn
 * settles, when an ignored chip retires, and each chip's copy.
 *
 * Left out because their inputs are cloud-only: `abundant_waffle`, auto-fix watching, an armed auto-merge, and
 * create_pr's base-branch and pushed checks, which upstream skips for a local session.
 */

/** Upstream's `Ne`: the order fired rules are offered in. */
export const FLINT_RULE_ORDER = [
	"correct_slash_command",
	"resolve_conflicts",
	"fix_ci",
	"address_comments",
	"merge",
	"reconnect_connector",
	"create_pr",
	"commit",
	"verify",
	"archive",
	"new_session",
] as const;
export type FlintRuleId = (typeof FLINT_RULE_ORDER)[number];

/** Upstream's `j` with `M`: the rules that retire, and after how many ignored turns. */
const RETIRE_AFTER =
{
	commit: 3,
	create_pr: 3,
	verify: 3,
	resolve_conflicts: 1,
	fix_ci: 1,
	address_comments: 1,
	merge: 1,
} as const;
export type RetiringRuleId = keyof typeof RETIRE_AFTER;

const RETIRING_RULES = [
	"commit",
	"create_pr",
	"verify",
	"resolve_conflicts",
	"fix_ci",
	"address_comments",
	"merge",
] as const satisfies readonly RetiringRuleId[];

/** Upstream's `N` and `Se`: the streaks a new commit and a new PR head reset. */
const RESET_BY_COMMIT: readonly RetiringRuleId[] = ["commit", "create_pr", "verify", "merge"];
const RESET_BY_PR_HEAD: readonly RetiringRuleId[] = ["fix_ci", "merge"];

type IgnoredTurns = Record<RetiringRuleId, number>;

/** `none` means the branch has no PR; `unknown` means it hasn't been looked up. */
type FlintPrState = PullRequestState | "none" | "unknown";

/** What the rules read. `undefined` means not known yet, which never fires a rule. */
export interface FlintSignals
{
	isResponding: boolean;
	/** The command rules whose runner is available. */
	commands: ReadonlySet<FlintRuleId>;
	ignoredTurns: IgnoredTurns;
	/** The command a mistyped slash command in the last prompt was close to. */
	slashCorrection: string | undefined;
	/** How many broken connectors of the user's own the last turn touched. */
	connectorsTouchedLastTurn: number;
	prState: FlintPrState;
	prOnGithub: boolean;
	conflicting: boolean | undefined;
	ciFailed: boolean | undefined;
	ciGreen: boolean | undefined;
	reviewDecision: string | undefined;
	hasChanges: boolean | undefined;
	changesConfirmed: boolean | undefined;
	treeDirty: boolean | undefined;
	treeIsWrittenRepo: boolean;
	hasRemote: boolean;
	shipsElsewhere: boolean;
	lastTurnWroteFiles: boolean | undefined;
	lastTurnCommitted: boolean | undefined;
	lastTurnVerified: boolean | undefined;
	lastTurnCheckFailed: boolean | undefined;
	/** The last turn answered a pressed Verify chip. */
	lastTurnFollowedVerify: boolean;
	verifiedSinceLastWrite: boolean | undefined;
	idleOnReturn: boolean;
	archiveHeldBack: boolean;
}

export interface FlintChip
{
	key: string;
	ruleId: FlintRuleId;
	kind: "command" | "send";
}

interface FlintRule
{
	/** `command-or-send` sends its prompt when the command has no runner (upstream's `sendFallback`). */
	kind: "send" | "command" | "command-or-send";
	fires: (signals: FlintSignals) => boolean;
}

const prIsOpen = (prState: FlintPrState): boolean => prState === "open" || prState === "draft";

const returnedToShippedWork = (signals: FlintSignals): boolean =>
	(prIsOpen(signals.prState) || signals.prState === "merged") && signals.idleOnReturn && !signals.archiveHeldBack;

/** Upstream's `Je`: what a local session's last turn must have done before Create PR is offered. */
const lastTurnReadyToShip = (signals: FlintSignals): boolean =>
	signals.lastTurnWroteFiles === true ||
	signals.lastTurnCommitted === true ||
	(signals.lastTurnVerified === true && signals.verifiedSinceLastWrite === true) ||
	(signals.lastTurnFollowedVerify && signals.lastTurnCheckFailed !== true);

/** Upstream's `K`. Every session here is upstream's `localSession`, so create_pr and verify use those stricter gates. */
const RULES: Record<FlintRuleId, FlintRule> =
{
	correct_slash_command:
	{
		kind: "command",
		fires: (signals) => signals.slashCorrection !== undefined,
	},
	resolve_conflicts:
	{
		kind: "send",
		fires: (signals) => prIsOpen(signals.prState) && signals.conflicting === true,
	},
	fix_ci:
	{
		kind: "send",
		fires: (signals) => prIsOpen(signals.prState) && signals.ciFailed === true,
	},
	address_comments:
	{
		kind: "send",
		fires: (signals) => prIsOpen(signals.prState) && signals.reviewDecision === "CHANGES_REQUESTED",
	},
	merge:
	{
		kind: "send",
		fires: (signals) =>
			signals.prState === "open" &&
			signals.prOnGithub &&
			signals.reviewDecision === "APPROVED" &&
			signals.ciGreen === true &&
			signals.conflicting === false,
	},
	reconnect_connector:
	{
		kind: "command",
		fires: (signals) => signals.connectorsTouchedLastTurn >= 1,
	},
	create_pr:
	{
		kind: "command-or-send",
		fires: (signals) =>
			signals.prState === "none" &&
			signals.hasChanges === true &&
			signals.hasRemote &&
			!signals.shipsElsewhere &&
			lastTurnReadyToShip(signals),
	},
	commit:
	{
		kind: "send",
		fires: (signals) =>
			signals.treeDirty === true &&
			!signals.treeIsWrittenRepo &&
			signals.lastTurnWroteFiles === true &&
			signals.lastTurnCommitted === false,
	},
	verify:
	{
		kind: "send",
		fires: (signals) =>
			(signals.changesConfirmed === true || signals.treeDirty === true) &&
			(signals.prState === "none" || signals.prState === "draft") &&
			signals.verifiedSinceLastWrite === false &&
			signals.lastTurnWroteFiles === true,
	},
	archive:
	{
		kind: "command",
		fires: returnedToShippedWork,
	},
	new_session:
	{
		kind: "command",
		fires: returnedToShippedWork,
	},
};

export const isRetiring = (ruleId: FlintRuleId): ruleId is RetiringRuleId => ruleId in RETIRE_AFTER;

const isRetired = (ruleId: FlintRuleId, ignored: IgnoredTurns): boolean =>
	isRetiring(ruleId) && ignored[ruleId] >= RETIRE_AFTER[ruleId];

function chipKind(ruleId: FlintRuleId, commands: ReadonlySet<FlintRuleId>): FlintChip["kind"] | null
{
	const {kind} = RULES[ruleId];
	if (kind === "send") return "send";
	if (commands.has(ruleId)) return "command";
	return kind === "command-or-send" ? "send" : null;
}

const NO_CHIPS: readonly FlintChip[] = Object.freeze([]);

/** Upstream's `rt`: every chip the signals call for, in rule order. `holdChips` caps what the row shows. */
export function firedRules(signals: FlintSignals): readonly FlintChip[]
{
	if (signals.isResponding) return NO_CHIPS;
	return FLINT_RULE_ORDER.flatMap((ruleId) =>
	{
		if (!RULES[ruleId].fires(signals) || isRetired(ruleId, signals.ignoredTurns)) return [];
		const kind = chipKind(ruleId, signals.commands);
		return kind === null
			? []
			: [
					{
						key: `rule:${ruleId}`,
						ruleId,
						kind,
					},
				];
	});
}

interface Streak
{
	/** The chip was on screen during the current turn. */
	shown: boolean;
	ignored: number;
	/** The turn the chip was pressed in. */
	usedAt: string | null | undefined;
}

/** Keys are `undefined` until known; a `null` turn or commit key means there is none. */
export interface StreakState
{
	id: string;
	turnKey: string | null | undefined;
	promptKey: string | null | undefined;
	commitKey: string | null | undefined;
	prHead: string | undefined;
	streaks: Record<RetiringRuleId, Streak>;
	/** The last write a pressed Verify chip covers. */
	verifySentAt: string | null;
	/** The turn Verify was pressed in, and the turn that answered it. */
	verifySentTurn: string | null | undefined;
	verifyTurnKey: string | null | undefined;
	/** The prompt whose slash correction was already pressed. */
	slashCorrectionUsedAt: string | null;
}

interface OpenTurn
{
	turnKey: string | null | undefined;
	promptKey: string | null | undefined;
	committed: boolean;
}

export interface StreakUpdate extends OpenTurn
{
	id: string;
	commitKey: string | null | undefined;
	prHead: string | undefined;
	/** Rules whose reason is gone, from `goneRules`. */
	gone: readonly RetiringRuleId[];
}

function forEachRetiring<T>(value: (ruleId: RetiringRuleId) => T): Record<RetiringRuleId, T>
{
	return {
		commit: value("commit"),
		create_pr: value("create_pr"),
		verify: value("verify"),
		resolve_conflicts: value("resolve_conflicts"),
		fix_ci: value("fix_ci"),
		address_comments: value("address_comments"),
		merge: value("merge"),
	};
}

/** Upstream's `F`. */
export function initialStreaks(id: string): StreakState
{
	return {
		id,
		turnKey: undefined,
		promptKey: undefined,
		commitKey: undefined,
		prHead: undefined,
		streaks: forEachRetiring(() => (
		{
			shown: false,
			ignored: 0,
			usedAt: undefined,
		})),
		verifySentAt: null,
		verifySentTurn: undefined,
		verifyTurnKey: undefined,
		slashCorrectionUsedAt: null,
	};
}

/**
 * Upstream's `R`: turns each chip has been ignored for, counting `openTurn` when it is a new prompt sent without
 * pressing any chip.
 */
export function ignoredTurns(state: StreakState, openTurn?: OpenTurn): IgnoredTurns
{
	const counts =
		openTurn !== undefined &&
		state.turnKey !== null &&
		openTurn.turnKey !== null &&
		(openTurn.promptKey === undefined || openTurn.promptKey !== state.promptKey) &&
		!RETIRING_RULES.some((ruleId) => state.streaks[ruleId].usedAt === state.turnKey);
	return forEachRetiring((ruleId) =>
	{
		if (openTurn?.committed === true && RESET_BY_COMMIT.includes(ruleId)) return 0;
		const {ignored, shown} = state.streaks[ruleId];
		return ignored + (shown && counts ? 1 : 0);
	});
}

const withStreak = (state: StreakState, ruleId: RetiringRuleId, streak: Streak): StreakState => (
{
	...state,
	streaks:
	{
		...state.streaks,
		[ruleId]: streak,
	},
});

/** Upstream's `Oe`: forgets the ignored turns but not that the chip is on screen. */
function resetIgnored(state: StreakState, ruleId: RetiringRuleId): StreakState
{
	const streak = state.streaks[ruleId];
	return streak.ignored > 0
		? withStreak(
				state,
				ruleId,
				{
					...streak,
					ignored: 0,
				},
			)
		: state;
}

/** Upstream's `B`. */
function resetStreak(state: StreakState, ruleId: RetiringRuleId): StreakState
{
	const streak = state.streaks[ruleId];
	return streak.shown || streak.ignored > 0
		? withStreak(
				state,
				ruleId,
				{
					...streak,
					shown: false,
					ignored: 0,
				},
			)
		: state;
}

function startTurn(state: StreakState, update: StreakUpdate): StreakState
{
	const {turnKey, promptKey} = update;
	if (state.turnKey === undefined)
		return {
			...state,
			turnKey,
			promptKey,
		};
	const ignored = ignoredTurns(state, update);
	const answersVerify = state.verifySentTurn !== undefined && state.verifySentTurn === state.turnKey;
	return {
		...state,
		turnKey,
		promptKey,
		streaks: forEachRetiring((ruleId) => (
		{
			...state.streaks[ruleId],
			shown: false,
			ignored: ignored[ruleId],
		})),
		verifyTurnKey: answersVerify ? turnKey : state.verifyTurnKey,
	};
}

/** Upstream's `De`: carries the streaks to the session's latest turn, commit and PR head. */
export function advanceStreaks(state: StreakState, update: StreakUpdate): StreakState
{
	const {id, turnKey, promptKey, commitKey, prHead, gone} = update;
	if (state.id !== id)
		return {
			...initialStreaks(id),
			turnKey,
			promptKey,
		};
	let next = turnKey !== undefined && turnKey !== state.turnKey ? startTurn(state, update) : state;
	next = gone.reduce(resetStreak, next);
	if (
		commitKey !== undefined &&
		commitKey !== next.commitKey &&
		(commitKey !== null || next.commitKey === undefined)
	)
	{
		const reset = next.commitKey === undefined ? next : RESET_BY_COMMIT.reduce(resetIgnored, next);
		next =
		{
			...reset,
			commitKey,
		};
	}
	if (prHead !== undefined && prHead !== next.prHead)
	{
		const reset = next.prHead === undefined ? next : RESET_BY_PR_HEAD.reduce(resetStreak, next);
		next =
		{
			...reset,
			prHead,
		};
	}
	return next;
}

/** Upstream's `ke`: the chip reached the screen this turn. */
export function markShown(state: StreakState, ruleId: RetiringRuleId): StreakState
{
	const streak = state.streaks[ruleId];
	const usedThisTurn = streak.usedAt !== undefined && streak.usedAt === state.turnKey;
	return streak.shown || usedThisTurn
		? state
		: withStreak(
				state,
				ruleId,
				{
					...streak,
					shown: true,
				},
			);
}

/** Upstream's `Ae`: the chip was pressed this turn. */
export function markUsed(state: StreakState, ruleId: RetiringRuleId): StreakState
{
	const reset = resetStreak(state, ruleId);
	const streak = reset.streaks[ruleId];
	return streak.usedAt === state.turnKey
		? reset
		: withStreak(
				reset,
				ruleId,
				{
					...streak,
					usedAt: state.turnKey,
				},
			);
}

/** Upstream's `je`: Verify was sent for the write `writeKey`, so it stays quiet until the next one. */
export function markVerifySent(state: StreakState, writeKey: string): StreakState
{
	return state.verifySentAt === writeKey
		? state
		:
			{
				...state,
				verifySentAt: writeKey,
				verifySentTurn: state.turnKey,
			};
}

/** Upstream's `Me`: the correction offered for `promptKey` was pressed. */
export function markSlashCorrectionUsed(state: StreakState, promptKey: string): StreakState
{
	return state.slashCorrectionUsedAt === promptKey
		? state
		:
			{
				...state,
				slashCorrectionUsedAt: promptKey,
			};
}

/** Upstream's `tt`: rules whose reason is known to be gone, so their streaks start over. */
export function goneRules(
	facts: Pick<FlintSignals, "prState" | "treeDirty" | "conflicting" | "ciFailed" | "reviewDecision"> &
	{
		noChanges: boolean;
		verified: boolean;
	},
): RetiringRuleId[]
{
	const prGone = facts.prState !== "unknown" && !prIsOpen(facts.prState);
	const reviewed = facts.reviewDecision !== undefined && facts.reviewDecision !== "";
	const gone: Record<RetiringRuleId, boolean> =
	{
		commit: facts.treeDirty === false,
		create_pr: facts.noChanges,
		verify: facts.verified,
		resolve_conflicts: prGone || facts.conflicting === false,
		fix_ci: prGone || facts.ciFailed === false,
		address_comments: prGone || (reviewed && facts.reviewDecision !== "CHANGES_REQUESTED"),
		merge:
			prGone ||
			facts.conflicting === true ||
			facts.ciFailed === true ||
			(reviewed && facts.reviewDecision !== "APPROVED"),
	};
	return RETIRING_RULES.filter((ruleId) => gone[ruleId]);
}

const REMEMBERED_SESSIONS = 100;
type RememberedStreaks = Pick<StreakState, "streaks" | "turnKey" | "promptKey" | "commitKey" | "prHead">;
const streakMemory = new Map<string, RememberedStreaks>();

export function clearStreakMemory(): void
{
	streakMemory.clear();
}

/** Upstream's `Te`: a session's streaks as they were when its page was last open. */
export function recallStreaks(id: string): StreakState
{
	return {
		...initialStreaks(id),
		...streakMemory.get(id),
	};
}

/** Upstream's `Ee`: keeps the streaks of the 100 sessions seen last, dropping one with nothing to remember. */
export function rememberStreaks(state: StreakState): void
{
	const {id, streaks, turnKey, promptKey, commitKey, prHead} = state;
	streakMemory.delete(id);
	if (RETIRING_RULES.every((ruleId) => streaks[ruleId].ignored === 0 && !streaks[ruleId].shown)) return;
	streakMemory.set(
		id,
		{
			streaks,
			turnKey,
			promptKey,
			commitKey,
			prHead,
		},
	);
	for (const oldest of streakMemory.keys())
	{
		if (streakMemory.size <= REMEMBERED_SESSIONS) break;
		streakMemory.delete(oldest);
	}
}

const MAX_RULE_CHIPS = 3;

/** The chips a session last showed, so the row keeps its order. */
export interface ChipMemory
{
	id: string | null;
	chips: readonly FlintChip[];
	onScreen: boolean;
	/** The row to settle into once a chip that stopped firing leaves; until then the old row stays. */
	pendingAfterRetirement: readonly FlintChip[] | undefined;
}

export const NO_CHIP_MEMORY: ChipMemory =
{
	id: null,
	chips: NO_CHIPS,
	onScreen: false,
	pendingAfterRetirement: undefined,
};

const hasChip = (chips: readonly FlintChip[], chip: FlintChip): boolean => chips.some(({key}) => key === chip.key);

const sameChips = (left: readonly FlintChip[], right: readonly FlintChip[]): boolean =>
	left.length === right.length && left.every((chip, index) => chip.key === right[index]?.key);

/** Upstream's `it`: the chips still firing keep their places, and new ones fill the row up to 3. */
function joinChips(previous: readonly FlintChip[], fired: readonly FlintChip[]): readonly FlintChip[]
{
	const kept = previous.filter((chip) => hasChip(fired, chip));
	const added = fired.filter((chip) => !hasChip(kept, chip)).slice(0, Math.max(0, MAX_RULE_CHIPS - kept.length));
	const joined = [...kept, ...added];
	return sameChips(joined, previous) ? previous : joined;
}

/** Upstream's `st`: chips the row showed before come first, in the order it showed them. */
function restoreOrder(chips: readonly FlintChip[], previous: readonly FlintChip[]): readonly FlintChip[]
{
	const known = previous.flatMap((old) => chips.filter((chip) => chip.key === old.key));
	const ordered = [...known, ...chips.filter((chip) => !hasChip(previous, chip))];
	return sameChips(ordered, chips) ? chips : ordered;
}

/** Upstream's `ct`: the chips to draw for `fired`. Returns `memory` itself when nothing changed. */
export function holdChips(
	memory: ChipMemory,
	id: string,
	fired: readonly FlintChip[],
):
{
	chips: readonly FlintChip[];
	memory: ChipMemory;
}
{
	const previous = memory.id === id ? memory.chips : NO_CHIPS;
	const onScreen = memory.id === id && memory.onScreen;
	const next = onScreen ? joinChips(previous, fired) : restoreOrder(joinChips(NO_CHIPS, fired), previous);
	const retiring = onScreen && fired.length > 0 && previous.some((chip) => !hasChip(next, chip));
	const chips = retiring ? previous : next;
	const pendingAfterRetirement = retiring ? next : undefined;
	const remembered = chips.length > 0 ? chips : previous;
	const pendingUnchanged =
		pendingAfterRetirement === undefined || memory.pendingAfterRetirement === undefined
			? pendingAfterRetirement === memory.pendingAfterRetirement
			: sameChips(pendingAfterRetirement, memory.pendingAfterRetirement);
	const unchanged =
		memory.id === id && memory.chips === remembered && memory.onScreen === chips.length > 0 && pendingUnchanged;
	return {
		chips,
		memory: unchanged
			? memory
			:
				{
					id,
					chips: remembered,
					onScreen: chips.length > 0,
					pendingAfterRetirement,
				},
	};
}

/** Upstream's `lt`: lets a held row drop its retired chips. */
export function settleRetiredChips(memory: ChipMemory): ChipMemory
{
	const {id, pendingAfterRetirement} = memory;
	if (pendingAfterRetirement === undefined) return memory;
	return {
		id,
		chips: pendingAfterRetirement,
		onScreen: pendingAfterRetirement.length > 0,
		pendingAfterRetirement: undefined,
	};
}

/** Upstream's `Y`, with the shared create-PR labels for create_pr and commit. */
const LABELS: Record<Exclude<FlintRuleId, "correct_slash_command" | "reconnect_connector">, string> =
{
	resolve_conflicts: "Fix merge conflicts",
	fix_ci: "Fix CI",
	address_comments: "Address comments",
	merge: "Merge it",
	create_pr: "Create PR",
	commit: "Commit changes",
	verify: "Verify the changes",
	archive: "Archive session",
	new_session: "New session",
};

/** Upstream's `ut`: what pressing a chip sends. The rules without a prompt only run a command. */
const PROMPTS: Partial<Record<FlintRuleId, string>> =
{
	resolve_conflicts: "Merge the base branch into this branch and resolve the conflicts.",
	fix_ci: "CI is failing on the PR. Find out why, fix it, and push.",
	address_comments: "Address the open review comments on the PR, then push the changes.",
	merge: "The PR is approved and green. Merge it.",
	create_pr: "Create a pull request for these changes.",
	commit: "Commit the working tree changes with a sensible message.",
	verify: "Verify the changes you made actually work.",
};

/** What the chips that name their target are called after. */
export interface ChipNames
{
	/** The command a correct_slash_command chip runs. */
	slashCorrection?: string | undefined;
	/** A reconnect_connector chip's whole label, from `reconnectLabel`. */
	reconnect?: string | undefined;
}

/** Upstream's `yt`: names a lone connector and counts several. */
export function reconnectLabel(connectors: readonly string[]): string
{
	return connectors.length === 1 ? `Reconnect ${connectors[0]}` : `Reconnect ${connectors.length} connectors`;
}

/** Upstream's `vt`. */
export function chipLabel(ruleId: FlintRuleId, {slashCorrection = "", reconnect = ""}: ChipNames): string
{
	if (ruleId === "correct_slash_command") return `Run /${slashCorrection}`;
	return ruleId === "reconnect_connector" ? reconnect : LABELS[ruleId];
}

/** Upstream's `Ct` and `wt`: why a chip left the message box alone. */
export const PREFILL_REFUSAL =
	"Send or clear your draft first, then hold ⌘ or Ctrl and click the chip to load its prompt.";
export const COMMAND_REFUSAL = "The chip won’t replace what’s in the message box. Clear it, then click the chip again.";

/** Upstream's `V`: text the composer would read as a mention, a command or a shell line, or that hides characters. */
function isUnsafeToSend(text: string): boolean
{
	const trimmed = text.normalize("NFC").trim();
	return trimmed.includes("@") || /^[/!]/.test(trimmed) || stripHiddenChars(trimmed) !== trimmed;
}

/** The first text that is safe to send, or "" when none is. */
export function firstSendable(texts: readonly string[]): string
{
	return texts.find((text) => !isUnsafeToSend(text)) ?? "";
}

/** Upstream's `bt`: the prompt a send chip sends, falling back to its label; "" for a rule that only runs a command. */
export function chipPrompt(
	ruleId: FlintRuleId,
	conflictPr:
		|
		  {
				number: number;
				url: string;
		  }
		| undefined,
): string
{
	const prompt = PROMPTS[ruleId];
	if (prompt === undefined) return "";
	const texts = [prompt, chipLabel(ruleId, {})];
	if (ruleId === "resolve_conflicts" && conflictPr !== undefined)
	{
		texts.unshift(
			`PR #${conflictPr.number} (${conflictPr.url}) has merge conflicts with its base branch. Merge the base branch in, resolve the conflicts, and push.`,
		);
	}
	return firstSendable(texts);
}
