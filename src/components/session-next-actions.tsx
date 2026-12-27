/*
 * The session's suggested next actions (upstream's flint state `Q_`, c73f45bc3): reads the PR, the folder's git status
 * and the last turn's edits, and draws the chips flint-rules.ts fires for them. Only a session whose live pane can take
 * a prompt gets any.
 */
import {useQuery} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {type MouseEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";

import {useIdleOnReturn} from "../hooks/use-idle-on-return";
import {customizeMcpServersQueryOptions} from "../lib/api/customize";
import {type FolderGitStatus, sessionFolderStatusQueryOptions} from "../lib/api/home-folder-status";
import {sessionMcpStatusQueryOptions} from "../lib/api/sessions";
import {correctedCommand} from "../lib/command-suggest";
import {focusComposer, prefillEmptyComposer} from "../lib/context-attach";
import {toConnectorSlug} from "../lib/customize/mcp-tool-permissions";
import
{
	advanceStreaks,
	chipPrompt,
	COMMAND_REFUSAL,
	firedRules,
	type FlintChip,
	type FlintRuleId,
	type FlintSignals,
	goneRules,
	holdChips,
	ignoredTurns,
	isRetiring,
	markShown,
	markSlashCorrectionUsed,
	markUsed,
	markVerifySent,
	NO_CHIP_MEMORY,
	PREFILL_REFUSAL,
	recallStreaks,
	reconnectLabel,
	rememberStreaks,
	settleRetiredChips,
	type StreakState,
} from "../lib/flint-rules";
import {type FlintTurnFacts, flintTurnFacts} from "../lib/flint-turn-facts";
import {isKeyboardClick} from "../lib/keyboard-click";
import {lastTurnMcpFacts} from "../lib/last-turn-mcp-facts";
import {runComposerCommand} from "../lib/run-composer-command";
import {type ConnectorRow, connectorRows, touchedReconnectCandidates} from "../lib/session-rail-connectors";
import {dismissNextStep, type NextStepDismissal, useNextStepDismissed} from "../lib/next-step-dismissal";
import type {ToolResultInfo} from "../lib/sessions";
import {CLI_COMMAND_NAMES, isKnownSlashCommand, type SlashCommand} from "../lib/slash-commands";
import type {SessionLine} from "../lib/transcript";
import type {UnknownCommand} from "../lib/unknown-command";
import {type BranchStripSession, pullRequestSummary} from "./branch-strip-model";
import {NextActionChips} from "./next-action-chips";
import {useToast} from "./toast-context";
import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";

/** Upstream also runs create_pr as a command; there is no runner for it here, so Create PR sends its prompt. */
const COMMANDS: ReadonlySet<FlintRuleId> = new Set([
	"correct_slash_command",
	"reconnect_connector",
	"archive",
	"new_session",
]);

/** Upstream's `ON`: the sentence above the row when one of these chips leads it. */
const EXPLAINERS: Partial<Record<FlintRuleId, string>> =
{
	correct_slash_command: "Your last message isn’t a command here, but it’s close to one.",
	reconnect_connector: "A connector this session uses needs to reconnect.",
};

/** Upstream's ghost `sm` button with `flush="end"`: a 7px corner, and the X itself on the box's end edge. */
const DISMISS_CLASS =
	"text-muted-as-secondary hover:text-primary me-outset [--cds-outset-x:calc((var(--cds-h-control)_-_1rem*var(--cds-rem-scale,1))/2)] [--upstream-radius:0.4375rem]";

/** Upstream's `DN` around `ON`, with its Dismiss X (c59c32499 `Yf`). */
function Explainer({text, onDismiss}: {text: string; onDismiss: (event: MouseEvent) => void})
{
	return (
		<div className="flex min-w-0 items-start gap-sm">
			<div className="min-w-0 flex-1">
				<p dir="auto" className="text-body text-primary select-text break-words">
					{text}
				</p>
			</div>
			<span data-turn-dismiss="" className="flex h-[1lh] shrink-0 items-center">
				<CdsButton
					variant="ghost"
					iconOnly
					icon={<Icon name="X" size="auto-sm" />}
					aria-label="Dismiss"
					className={DISMISS_CLASS}
					onClick={onDismiss}
				/>
			</span>
		</div>
	);
}

/** The pressed control leaves with the row, so focus goes to the composer; a touch press doesn't raise the keyboard. */
function returnFocus(sessionId: string, event: MouseEvent): void
{
	const {pointerType} = event.nativeEvent as Partial<PointerEvent>;
	if (pointerType === "touch" || pointerType === "pen") return;
	focusComposer(
		sessionId,
		{
			ignoreStrayEnter: isKeyboardClick(event.nativeEvent),
		},
	);
}

type PrSignals = Pick<
	FlintSignals,
	"prState" | "prOnGithub" | "conflicting" | "ciFailed" | "ciGreen" | "reviewDecision"
>;

function prSignals(session: BranchStripSession): PrSignals
{
	const pr = pullRequestSummary(session);
	const status = pr?.status;
	const checks = status?.checks;
	const failingChecks = status?.failingChecks;
	return {
		prState: pr === null ? (session.ghStatus === "ok" ? "none" : "unknown") : (status?.state ?? "unknown"),
		// A PR found only by its branch has no URL; it lives where the directory's `origin` does.
		prOnGithub: pr?.url === undefined ? session.githubRemote === true : pr.url.startsWith("https://github.com/"),
		conflicting: status?.conflicting,
		ciFailed:
			checks === undefined && failingChecks === undefined
				? undefined
				: (checks?.failed ?? 0) > 0 || (failingChecks?.length ?? 0) > 0,
		ciGreen: checks === undefined ? undefined : checks.failed === 0 && checks.pending === 0 && checks.passed > 0,
		reviewDecision: status?.review ?? undefined,
	};
}

type TreeSignals = Pick<FlintSignals, "hasChanges" | "changesConfirmed" | "treeDirty" | "hasRemote">;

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
	/** The composer's commands, which a mistyped one is matched against; undefined until loaded. */
	slashCommands: readonly SlashCommand[] | undefined;
	/** When the transcript last grew. */
	lastActivityMs: number | null;
	/** Archiving now would lose or interrupt something. */
	archiveHeldBack: boolean;
	onArchive: () => void;
	onNewSession: () => void;
	onSend: (text: string) => void;
}

/** Upstream's `flint-prefill-blocked` warning, up until the next press or the row leaves. */
function useRefusalToast():
{
	refuse: (message: string) => void;
	clear: () => void;
}
{
	const toast = useToast();
	const open = useRef<AbortController | null>(null);
	const clear = useCallback(() =>
	{
		open.current?.abort();
		open.current = null;
	}, []);
	useEffect(() => clear, [clear]);
	return {
		clear,
		refuse: (message) =>
		{
			clear();
			open.current = new AbortController();
			toast(
				{
					kind: "warning",
					uniqueKey: "flint-prefill-blocked",
					durationMs: null,
					signal: open.current.signal,
					message,
				},
			);
		},
	};
}

/** The command to offer for `unknown`; one typed with arguments gets none, since the chip would drop them. */
function slashCorrectionFor(
	unknown: UnknownCommand | null,
	slashCommands: readonly SlashCommand[] | undefined,
): string | undefined
{
	if (unknown?.args !== "" || slashCommands === undefined) return undefined;
	if (isKnownSlashCommand(unknown.name, slashCommands)) return undefined;
	return correctedCommand(
		unknown.name,
		slashCommands.flatMap(({name, aliases}) => [name, ...(aliases ?? [])]),
		CLI_COMMAND_NAMES,
	);
}

/** The user's own broken connectors the last turn touched, once the turn settles. */
function useTouchedConnectors({
	sessionId,
	session,
	lines,
	toolResultMap,
	isResponding,
}: Pick<NextActionsProps, "sessionId" | "session" | "lines" | "toolResultMap" | "isResponding">): ReadonlyArray<
	Pick<ConnectorRow, "id" | "label">
>
{
	const folder = session.cwd ?? session.projectPath;
	const {data: servers} = useQuery(
		{
			...customizeMcpServersQueryOptions,
			enabled: !isResponding,
		},
	);
	const {data: status} = useQuery(sessionMcpStatusQueryOptions(sessionId, !isResponding));
	return useMemo(() =>
	{
		if (isResponding || servers === undefined || status === undefined) return [];
		const rows = connectorRows(servers, folder, status.failed);
		return touchedReconnectCandidates(rows, lastTurnMcpFacts(lines, toolResultMap));
	}, [isResponding, servers, status, folder, lines, toolResultMap]);
}

function LiveNextActions({
	sessionId,
	session,
	lines,
	toolResultMap,
	isResponding,
	slashCommands,
	lastActivityMs,
	archiveHeldBack,
	onArchive,
	onNewSession,
	onSend,
}: NextActionsProps)
{
	const navigate = useNavigate();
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

	const {unknownCommand} = facts;
	const correction = useMemo(
		() => slashCorrectionFor(unknownCommand, slashCommands),
		[unknownCommand, slashCommands],
	);
	const slashCorrection = unknownCommand?.key === streaks.slashCorrectionUsedAt ? undefined : correction;
	// A pressed chip stays one more frame, so it keeps the name it had.
	const [shownCorrection, setShownCorrection] = useState(slashCorrection);
	if (slashCorrection !== undefined && slashCorrection !== shownCorrection) setShownCorrection(slashCorrection);
	const connectors = useTouchedConnectors(
		{
			sessionId,
			session,
			lines,
			toolResultMap,
			isResponding,
		},
	);
	const reconnect = connectors.length === 0 ? undefined : reconnectLabel(connectors.map(({label}) => label));
	const [shownReconnect, setShownReconnect] = useState(reconnect);
	if (reconnect !== undefined && reconnect !== shownReconnect) setShownReconnect(reconnect);
	const idleOnReturn = useIdleOnReturn(lastActivityMs, isResponding);

	const [chipMemory, setChipMemory] = useState(NO_CHIP_MEMORY);
	const {chips, memory} = holdChips(
		chipMemory,
		sessionId,
		firedRules(
			{
				isResponding,
				commands: COMMANDS,
				ignoredTurns: ignoredTurns(streaks),
				slashCorrection,
				connectorsTouchedLastTurn: connectors.length,
				...pr,
				...tree,
				treeIsWrittenRepo: false,
				shipsElsewhere: false,
				...turnSignals(facts, streaks),
				idleOnReturn,
				archiveHeldBack,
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
	const {refuse, clear} = useRefusalToast();
	const send = (text: string, event: MouseEvent) =>
	{
		onSend(text);
		returnFocus(sessionId, event);
	};
	const runCorrection = (event: MouseEvent) =>
	{
		if (slashCorrection === undefined || unknownCommand === null) return;
		const result = runComposerCommand(sessionId, slashCorrection, isKeyboardClick(event.nativeEvent));
		if (result === "has_draft") refuse(COMMAND_REFUSAL);
		if (result === "inserted") setStreaks((state) => markSlashCorrectionUsed(state, unknownCommand.key));
	};
	/** Upstream's `xa` opens the desktop app's MCP dialog on the first connector; here that is the connector's page. */
	const openConnector = () =>
	{
		const [connector] = connectors;
		if (connector === undefined) return;
		void navigate(
			{
				to: "/customize/connectors/id/$serverId",
				params:
				{
					serverId: toConnectorSlug(connector.id),
				},
			},
		);
	};
	const linkedPr = pullRequestSummary(session);
	const conflictPr =
		linkedPr?.url === undefined
			? undefined
			:
				{
					number: linkedPr.number,
					url: linkedPr.url,
				};
	const press = ({ruleId}: FlintChip, event: MouseEvent) =>
	{
		clear();
		if (ruleId === "correct_slash_command")
		{
			runCorrection(event);
			return;
		}
		if (ruleId === "reconnect_connector")
		{
			openConnector();
			return;
		}
		if (ruleId === "archive")
		{
			onArchive();
			return;
		}
		if (ruleId === "new_session")
		{
			onNewSession();
			return;
		}
		const prompt = chipPrompt(ruleId, conflictPr);
		if (event.metaKey || event.ctrlKey)
		{
			const result = prefillEmptyComposer(
				sessionId,
				prompt,
				{
					ignoreStrayEnter: isKeyboardClick(event.nativeEvent),
				},
			);
			if (result === "has_draft") refuse(PREFILL_REFUSAL);
			return;
		}
		if (isRetiring(ruleId))
		{
			setStreaks((state) =>
				markUsed(
					ruleId === "verify" && lastWriteKey !== null ? markVerifySent(state, lastWriteKey) : state,
					ruleId,
				),
			);
		}
		send(prompt, event);
	};
	const dismissal: NextStepDismissal =
	{
		// The CLI records no prompt for a mistyped command, so its answer stands in for one.
		promptKey: unknownCommand?.key ?? facts.turnKey,
		correction: chips.some(({ruleId}) => ruleId === "correct_slash_command") ? slashCorrection : undefined,
	};
	const dismissed = useNextStepDismissed(sessionId, dismissal);
	const [lead] = chips;
	if (lead === undefined || dismissed) return null;
	const explainer = EXPLAINERS[lead.ruleId];
	return (
		<div className="flex min-w-0 flex-col gap-md">
			{explainer !== undefined && (
				<Explainer
					text={explainer}
					onDismiss={(event) =>
					{
						dismissNextStep(sessionId, dismissal);
						returnFocus(sessionId, event);
					}}
				/>
			)}
			<NextActionChips
				chips={chips}
				names={
				{
					slashCorrection: shownCorrection,
					reconnect: shownReconnect,
				}}
				onShown={noteShown}
				onPress={press}
			/>
		</div>
	);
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
