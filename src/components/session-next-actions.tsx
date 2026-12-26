/*
 * The session's suggested next actions (upstream's flint state `Q_`, c73f45bc3): reads the PR, the folder's git status
 * and the last turn's edits, and draws the chips flint-rules.ts fires for them. Only a session whose live pane can take
 * a prompt gets any.
 */
import {useQuery} from "@tanstack/react-query";
import {useCallback, useEffect, useMemo, useState} from "react";

import {type FolderGitStatus, sessionFolderStatusQueryOptions} from "../lib/api/home-folder-status";
import
{
	advanceStreaks,
	chipPrompt,
	firedRules,
	type FlintChip,
	type FlintRuleId,
	type FlintSignals,
	goneRules,
	holdChips,
	ignoredTurns,
	isRetiring,
	markShown,
	markUsed,
	markVerifySent,
	NO_CHIP_MEMORY,
	recallStreaks,
	rememberStreaks,
	settleRetiredChips,
	type StreakState,
} from "../lib/flint-rules";
import {type FlintTurnFacts, flintTurnFacts} from "../lib/flint-turn-facts";
import type {ToolResultInfo} from "../lib/sessions";
import type {SessionLine} from "../lib/transcript";
import {type BranchStripSession, pullRequestSummary} from "./branch-strip-model";
import {NextActionChips} from "./next-action-chips";

/** No command chip has a runner here yet, so Create PR sends its prompt and the command-only rules draw nothing. */
const NO_COMMANDS: ReadonlySet<FlintRuleId> = new Set();

type PrSignals = Pick<
	FlintSignals,
	"prState" | "prOnGithub" | "conflicting" | "ciFailed" | "ciGreen" | "reviewDecision"
>;

/** `PrStatus` has no mergeable state, so `conflicting` stays unknown and its rule and Merge it never fire. */
function prSignals(session: BranchStripSession): PrSignals
{
	const pr = pullRequestSummary(session);
	const status = pr?.status;
	const checks = status?.checks;
	const failingChecks = status?.failingChecks;
	return {
		prState: pr === null ? (session.ghStatus === "ok" ? "none" : "unknown") : (status?.state ?? "unknown"),
		prOnGithub: pr?.url?.startsWith("https://github.com/") === true,
		conflicting: undefined,
		ciFailed:
			checks === undefined && failingChecks === undefined
				? undefined
				: (checks?.failed ?? 0) > 0 || (failingChecks?.length ?? 0) > 0,
		ciGreen: checks === undefined ? undefined : checks.failed === 0 && checks.pending === 0 && checks.passed > 0,
		reviewDecision: status?.review ?? undefined,
	};
}

type TreeSignals = Pick<
	FlintSignals,
	"hasChanges" | "changesConfirmed" | "treeDirty" | "hasRemote" | "onBaseBranch" | "branchNotPushed"
>;

/** Without an `origin/HEAD` to name the base branch, `main` and `master` count as one. */
function isBaseBranch({headBranch, defaultBranch}: FolderGitStatus): boolean
{
	return defaultBranch === null ? headBranch === "main" || headBranch === "master" : headBranch === defaultBranch;
}

function treeSignals(git: FolderGitStatus | undefined, facts: FlintTurnFacts): TreeSignals
{
	const known = git?.isGitRepo === true ? git : undefined;
	const treeDirty = known === undefined ? undefined : known.uncommittedFiles > 0;
	return {
		treeDirty,
		hasChanges:
			treeDirty === undefined
				? undefined
				: treeDirty || facts.lastWriteKey !== null || facts.lastCommitKey !== null,
		changesConfirmed: facts.lastCommitKey !== null,
		hasRemote: known?.hasRemote === true,
		onBaseBranch: known !== undefined && isBaseBranch(known),
		branchNotPushed: known?.pushed !== true,
	};
}

/** Upstream's transcript half of the signals, with what the streaks remember about a pressed Verify. */
function turnSignals(facts: FlintTurnFacts, streaks: StreakState)
{
	const {lastWriteKey, turnKey} = facts;
	return {
		lastTurnWroteFiles: facts.wroteFiles,
		lastTurnCommitted: facts.committed,
		lastTurnVerified: facts.verified,
		lastTurnCheckFailed: facts.checkFailed,
		lastTurnFollowedVerify: turnKey !== null && streaks.verifyTurnKey === turnKey,
		verifiedSinceLastWrite:
			lastWriteKey === null ? undefined : facts.verifiedSinceLastWrite || streaks.verifySentAt === lastWriteKey,
	};
}

interface NextActionsProps
{
	sessionId: string;
	session: BranchStripSession;
	lines: readonly SessionLine[];
	toolResultMap: ReadonlyMap<string, ToolResultInfo>;
	isResponding: boolean;
	onSend: (text: string) => void;
}

function LiveNextActions({sessionId, session, lines, toolResultMap, isResponding, onSend}: NextActionsProps)
{
	const facts = useMemo(() => flintTurnFacts(lines, toolResultMap), [lines, toolResultMap]);
	// Every rule that reads the folder needs the last turn to have done one of these.
	const readsFolder = !isResponding && (facts.wroteFiles || facts.committed || facts.verified);
	const {data: git} = useQuery(
		{
			...sessionFolderStatusQueryOptions(session.cwd ?? session.projectPath ?? undefined, facts.lastMessageIndex),
			enabled: readsFolder && (session.cwd ?? session.projectPath) !== null,
		},
	);
	const pr = prSignals(session);
	const tree = treeSignals(git, facts);

	const [storedStreaks, setStreaks] = useState(() => recallStreaks(sessionId));
	const streaks = advanceStreaks(
		storedStreaks,
		{
			id: sessionId,
			turnKey: facts.turnKey,
			promptKey: facts.turnKey,
			committed: facts.committed,
			commitKey: facts.lastCommitKey,
			prHead: undefined,
			gone: goneRules(
				{
					...pr,
					treeDirty: tree.treeDirty,
					noChanges: tree.hasChanges === false,
					verified: facts.verifiedSinceLastWrite,
				},
			),
		},
	);
	if (streaks !== storedStreaks) setStreaks(streaks);
	useEffect(() =>
	{
		rememberStreaks(streaks);
	}, [streaks]);

	const [chipMemory, setChipMemory] = useState(NO_CHIP_MEMORY);
	const {chips, memory} = holdChips(
		chipMemory,
		sessionId,
		firedRules(
			{
				isResponding,
				commands: NO_COMMANDS,
				ignoredTurns: ignoredTurns(streaks),
				slashCorrection: undefined,
				...pr,
				...tree,
				treeIsWrittenRepo: false,
				shipsElsewhere: false,
				...turnSignals(facts, streaks),
				idleOnReturn: false,
				archiveHeldBack: false,
			},
		),
	);
	if (memory !== chipMemory) setChipMemory(memory);
	const retiring = memory.pendingAfterRetirement !== undefined;
	useEffect(() =>
	{
		if (!retiring) return undefined;
		const frame = requestAnimationFrame(() =>
		{
			setChipMemory(settleRetiredChips);
		});
		return () =>
		{
			cancelAnimationFrame(frame);
		};
	}, [retiring]);

	const noteShown = useCallback((shown: readonly FlintChip[]) =>
	{
		setStreaks((state) =>
			shown.reduce((next, {ruleId}) => (isRetiring(ruleId) ? markShown(next, ruleId) : next), state),
		);
	}, []);
	const {lastWriteKey} = facts;
	const press = ({ruleId}: FlintChip) =>
	{
		if (isRetiring(ruleId))
		{
			setStreaks((state) =>
				markUsed(
					ruleId === "verify" && lastWriteKey !== null ? markVerifySent(state, lastWriteKey) : state,
					ruleId,
				),
			);
		}
		onSend(chipPrompt(ruleId, undefined));
	};
	return chips.length === 0 ? null : <NextActionChips chips={chips} onShown={noteShown} onPress={press} />;
}

export function SessionNextActions({
	onSend,
	...props
}: Omit<NextActionsProps, "onSend"> &
{
	/** Sends a prompt into the live pane; null when there is none, and then no chip shows. */
	onSend: ((text: string) => void) | null;
})
{
	return onSend === null ? null : <LiveNextActions key={props.sessionId} {...props} onSend={onSend} />;
}
