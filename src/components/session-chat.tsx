import {SessionTileGeometryReadyContext} from "./session-tile-geometry-context";
import {EMPTY_QUEUED_IDS, isQueuedBehindHead} from "../lib/approval-queue";
import React,
{
	Suspense,
	createContext,
	memo,
	useCallback,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type Context,
	type ReactNode,
	type RefCallback,
	type RefObject,
} from "react";
import {createPortal, flushSync} from "react-dom";
import {Bot, FileWarning, GitBranch, Lock, Palette, Plug, Zap} from "lucide-react";
import {assertNever} from "../lib/assert-never";
import {useRowCut} from "../lib/use-row-cut";
import {Phrases} from "./ui/phrases";
import {firstStrongDir} from "../lib/text-direction";
import {formatModelName} from "../lib/model-name";
import {useClientRows, type ClientRow} from "../lib/client-rows-store";
import {useAutoModeSpawnNotice} from "../lib/auto-mode-spawn-notice";
import {artifactWatchNoticeLeads, contextRefreshReasonLabel, contextRefreshSubjectLabels} from "../lib/schema-choices";
import {useAskUserQuestionContext} from "./ask-user-question-context";
import {orphansOpenQuestions} from "../lib/question-answer-route";
import {INTERRUPTED_CALL_TEXT} from "../lib/tool-interruption";
import {isWithdrawnQuestion, OUTCOME_LABEL, questionOutcomeNote, type AskedCall} from "../lib/ask-user-question";
import {PLAN_NOT_APPROVED} from "../lib/exit-plan-mode";
import {parseToolRejection} from "../lib/tool-rejection";
import type {AttachSnippet} from "../lib/attach-markers";
import {cleanPromptParts, type PromptPiece, type SentFile} from "../lib/prompt-parts";
import {MessageFoldSessionContext} from "./message-fold-store";
import {PromptBubbleBody} from "./prompt-bubble-body";
import type {DiffAnnotation} from "../lib/diff-annotation-markers";
import
{
	ApiErrorCard,
	ApiErrorMarker,
	type ApiErrorRecovery,
	SignedInAgainMarker,
	StopWarningCard,
	UsageLimitErrorCard,
} from "./api-error-card";
import {HookBlockedPromptCard, HookBlockedPromptMarker} from "./hook-blocked-prompt";
import {apiErrorCategory} from "../lib/api-error-category";
import {collapsesToSignedInAgain, loginSucceededAt} from "../lib/relogin";
import {HookNoticeLine, HookNoticeRow} from "./hook-notice-row";
import * as Collapsible from "./ui/collapsible";
import {formatThinkingQuote, prefillComposer, requestComposerInsert, useHasComposer} from "../lib/context-attach";
import {hasFindingOutcomes} from "../lib/report-findings";
import {ExternalTextLink} from "./external-text-link";
import {ShimmerText} from "./shimmer-text";
import {Icon} from "./ui/icon";
import {ThinkingStep, TOGGLE_STRETCHED, TOGGLE_UNSTRETCHED} from "./thinking-step";
import {FileRefTarget, ProseMarkdown} from "./file-refs";
import {FileRefsContext} from "./file-refs-context";
import {MarkdownArticle} from "./markdown-article";
import {TruncatedContent} from "./truncated-content";
import {PeerFallbackCard, PeerMessageRow} from "./agent-message-row";
import {AgentNameContext, type AgentNameResolver} from "./agent-name-context";
import {isOriginlessTeammateMessage, parsePeerMessage, type PeerMessage} from "../lib/agent-message";
import {backgroundNoticeSummary, backgroundTaskClause} from "../lib/background-notice-summary";
import
{
	noticeKind,
	parseTaskNotification,
	stoppedAgentDescription,
	type TaskNotification,
} from "../lib/background-tasks";
import {SlashCommandText, UserPromptText} from "./slash-command-chip";
import {SlashCommandsContext} from "./slash-commands-context";
import {AUTO_BUBBLE_CLASS, USER_BUBBLE_CLASS, USER_MESSAGE_CLASS} from "./user-bubble";
import {UserBubbleBox} from "./user-bubble-box";
import {USER_PARAGRAPH_CLASS} from "./user-plain-text";
import {taskChecklist} from "../lib/task-checklist";
import {splitLeadingSlashCommand, type SlashCommand} from "../lib/slash-commands";
import {getCallRenderer} from "./tool-renderers";
import type {PendingToolUse} from "../lib/approval-dock";
import
{
	buildClientToolCall,
	buildSubagentLookup,
	launchedAgentDescription,
	getToolDescription,
	getToolParam,
	isArtifactCard,
} from "./tool-renderers/types";
import type {ClientToolCall} from "./tool-renderers";
import type {LiveToolFailure, SubagentLookup} from "./tool-renderers/types";
import type {Subagent} from "../lib/subagents";
import type {SlowCommand} from "../lib/slow-commands";
import {useSubagentOpener} from "./subagent-opener-context";
import {useBackgroundTasksOpener} from "./background-tasks-opener-context";
import {useClaudeEvents} from "../hooks/use-claude-events";
import {BlockedCallContext} from "./tool-renderers/blocked-call-context";
import {TASK_CARD_ICON_CLASS, TaskCardShell} from "./tool-renderers/task-card-shell";
import {ToolAwaitingResultContext} from "./tool-renderers/tool-awaiting-result-context";
import {ToolCallIdContext, ToolOutputScrollStoreContext} from "./tool-renderers/tool-output-scroll";
import {ChevronIcon, TerminalOutput} from "./tool-renderers/shared";
import {SystemBanner, type CompactMetadata} from "./system-banner";
import {compactBoundaryLabel, localCommandOutput} from "./system-banner-text";
import {ArtifactLinkBanner, ArtifactWatchBanner} from "./artifact-banner";
import {ContinuedInBanner, DerivedFromBanner} from "./continued-in-banner";
import {BackgroundLaunchBanner} from "./background-launch-banner";
import {mcpCallNotReadOnlyTitle, permissionDecisionLabel, permissionDecisionTitle} from "../lib/permission-decision";
import {DebugLink} from "./debug-link";
import {ToolCardBoundary} from "./tool-card-boundary";
import {TranscriptRowBoundary} from "./transcript-row-boundary";
import {TranscriptMessageMenu} from "./transcript-context-menu";
import {TranscriptSelectionBar} from "./transcript-selection-bar";
import {TranscriptActionsContext, type TranscriptMessageRef} from "./transcript-actions-context";
import
{
	AssistantMessageActions,
	CopyOnlyUserMessageActions,
	QuoteCopyAction,
	UserMessageActions,
} from "./message-actions";
import
{
	LONE_CODE_CELL_CLASS,
	LONE_CODE_SCOPE_CLASS,
	STEP_CARD_SCOPE_CLASS,
	TURN_STATUS_CELLS_CLASS,
	TURN_STATUS_CLASS,
	TURN_STATUS_ROW_CHEVRON_ANCHOR,
	TURN_STATUS_ROW_FOCUS_RING,
	TURN_STATUS_ROW_GEOMETRY,
	TURN_STATUS_ROW_LAYOUT,
	TURN_STATUS_STEP_ROW_FOCUS,
} from "./turn-status-row-geometry";
import {FocusRunningRowContext} from "./focus-running-row-context";
import {TurnStatusFrame} from "./turn-status-frame";
import {TurnStatusBodyPanel} from "./turn-status-body-panel";
import {TurnStatusMarkSlot} from "./turn-status-mark-slot";
import {useTurnStatusPanelLeaving} from "./use-turn-status-panel-leaving";
import {MessageQuoteTiles} from "./message-excerpt-tiles";
import {defined} from "../lib/defined";
import {narrationProse} from "../lib/thinking-narration";
import {thoughtDuration} from "../lib/thinking-summary";
import {messageSearchText, messageText} from "../lib/transcript-action-targets";
import {rowUnderPrompt, type RowUnderPrompt} from "../lib/turn-mark-outlet";
import {WaitingPickupStatus, WaitingUserTurn} from "./waiting-user-turn";
import {usePickupSettling} from "../lib/pickup-settling";
import {assistantTurnDetails, userTurnDetails} from "../lib/turn-metadata";
import {TurnChangesCard} from "./turn-changes-card";
import {TurnMarkCarrier} from "./turn-mark-outlet";
import {useMarkClaim, useSayWords} from "./turn-mark-context";
import {AutoArchiveHoldLine} from "./auto-archive-hold-line";
import type {AutoArchiveHold} from "../lib/auto-archive-hold";
import type {SessionTaskStop} from "../hooks/use-background-task-stop";
import {SessionNoticeLine, type SessionNotice} from "./session-notice-line";
import {StaleCompactBand, type StaleCompactBandProps} from "./stale-compact-band";
import {lastAssistantReplyEntry} from "../lib/stale-compact";
import {collectTurnChanges, lastTurnChangesAnchor, type TurnChanges} from "../lib/turn-changes";
import {plainSegmentsText, stepDescriptionSegments, taskDescriptionSegments} from "../lib/task-description-segments";
import {agentCompletionOf, foldedTaskNotificationOf, taskNotificationOf} from "../lib/task-notification-lines";
import {ToastContext} from "./toast-context";
import {TurnUndoSendContext} from "./turn-undo-send-context";
import {HardBlockHostContext} from "./hard-block-host";
import {useOptionalPaneHost} from "./panes/pane-host-context";
import type {TranscriptMode} from "../lib/transcript-mode";
import
{
	focusReplies,
	focusReplyOf,
	focusTurns,
	type FocusArrival,
	type FocusReply,
	type FocusTurn,
} from "../lib/focus-view";
import {FocusArrivals} from "./focus-arrivals";
import {TranscriptModeContext} from "./transcript-mode-context";
import {TurnHeading} from "./turn-heading";
import {hmrPersist} from "../lib/hmr-persist";
import {foldsIntoToolRun} from "../lib/hook-notice-copy";
import type {MessageSessionLine, SessionLine, SessionContentBlock, ToolResultInfo} from "../lib/sessions";
import type {SessionWorkflowRun, TranscriptCut} from "../lib/api/sessions";
import {ForkedFromRow, ForkMarkerRow} from "./fork-marker-row";
import {workflowCallName, workflowSummary} from "../lib/workflow-name";
import {rewindLayout, type RewindMarkerPlacement} from "../lib/rewind-layout";
import type {ContextUsageTwin, ToolUseBlock} from "../lib/schemas";
import
{
	coalesceSameTarget,
	runSuffix,
	sameTarget,
	streakWroteFile,
	targetKey,
	toolBucket,
	type ToolBucket,
	writeStreakType,
} from "../lib/tool-runs";
import {chapterDisposition, isChapterTool, type ChapterDisposition} from "../lib/chapter-tool";
import {ChapterHeading, ClaudeChapterHeading} from "./chapter-heading";
import {columnsForWidth, createRowEstimator} from "../lib/transcript-row-estimate";
import {renameChapter, useSessionChapters, type UserChapter} from "../lib/chapter-store";
import {toolCardStage, toolGroupStage} from "../lib/tool-card-stage";
import {AttachmentBanner, Banner} from "./attachment-banner";
import
{
	stripCommandTags,
	cleanPromptText,
	parseCommandBlock,
	parseBashInput,
	parseBashOutput,
	hasDiffStats,
	summarizeToolCallStats,
	countedLabelText,
	type CountedTrailing,
	splitTrailingFile,
	diffStatsForCall,
	isRequestInterrupted,
	type BackgroundCompletionLike,
	type SummarySegment,
} from "../lib/session-utils";
import {pastTense} from "../lib/past-tense";
import {groupRunningText, heartbeatToolName, runningToolLabel, toolLabel} from "../lib/tool-labels";
import {maskSecrets, stripControlsAndMask} from "../lib/secret-mask";
import {formatElapsed} from "../lib/elapsed-format";
import {taskFailureReason} from "../lib/task-failure-reason";
import {ELAPSED_MIN_SECONDS, type TurnStatusState, turnStatusSwapKey} from "../lib/working-marker";
import {MorphSlot} from "./ui/morph-slot";
import {LABEL_HOLD_DEFAULT_MS, useHeldLabel} from "../hooks/use-held-label";
import {busyLineKey, stepHoldMinMs, turnStatusHoldOptions} from "../lib/turn-status-hold";
import {NoticeParts, TaskDescriptionLinks, type TaskEvent, TaskEventRun} from "./task-event-run-row";
import {usageLimitCard} from "../lib/usage-limit-notice";
import {liveEntry, toggleAutoResume} from "../lib/limit-auto-resume";
import {useAutoResumeEntry} from "../hooks/use-limit-auto-resume";
import {useElapsedSeconds} from "../hooks/use-elapsed-seconds";
import {inlinePathImages} from "./inline-path-images";
import {type AttachedImage, UserAttachments} from "./user-attachments";
import {findScrollContainer} from "./scroll-container";
import {PromptFlashContext, usePromptFlash} from "../hooks/use-prompt-flash";
import {PROMPT_JUMP_SLACK, PROMPT_LANDING_OFFSET, usePromptJump} from "../hooks/use-prompt-jump";
import
{
	isCardDrawn,
	REST_DRIFT_PIXELS,
	useFocusAnswerRest,
	type DrawnAnswerItem,
	type FollowPin,
} from "../hooks/use-focus-answer-rest";
import {useStepCollapseFocusReturn} from "../hooks/use-step-collapse-focus-return";
import {useLabelUnclip} from "../hooks/use-label-unclip";
import {useOpenTextRow} from "../hooks/use-open-text-row";
import {useTranscriptSelectionAttach} from "../hooks/use-transcript-selection-attach";
import {CHAT_LIST_COLUMN_CLASS, TRANSCRIPT_WIDTH_PX} from "../lib/transcript-width";
import {useSettings} from "./settings-context";
import {glideScrollTo, shiftScrollWithContent} from "../lib/glide-scroll";
import {isMotionReduced} from "../lib/reduced-motion";
import {stickyPromptText} from "../lib/sticky-prompt";
import {pinnedPromptContent, pinnedPromptText, type PinnedPromptContent} from "../lib/pinned-prompt";
import {PinnedPromptOverlay, type PinnedPromptCandidate} from "./pinned-prompt-overlay";
import {StickyPromptOverlay, type StickyPromptCandidate} from "./sticky-prompt-overlay";
import {TranscriptOverlayHostContext} from "./transcript-overlay-host-context";
import {TranscriptTailContext} from "./transcript-tail-context";
import {TurnWorkingContext} from "./turn-working-context";
import {TailActionsPortal} from "./tail-actions-portal";
import {TranscriptLastRowContext} from "./tail-actions-context";
import
{
	readTranscriptMeasurements,
	discardTranscriptMeasurements,
	rememberTranscriptMeasurements,
} from "../lib/transcript-measurements";
import {registerScrollSetter} from "../lib/scroll-setter";
import
{
	armStillClickRepin,
	focusEntersPinnedTranscript,
	keyReleasesPin,
	keyScrollsUp,
	pressReleasesPin,
	secondaryPressKeepsFollow,
	FOCUS_FOLLOWS_END_ATTR,
	followRunningRowPresses,
	watchTabFocus,
} from "../lib/transcript-follow-pin";
import {JUMP_NEAR_END_ATTR, TRANSCRIPT_FOLLOWING_ATTR} from "../lib/transcript-end-observer";
import
{
	jumpToMessage,
	releaseEndFollow,
	TRANSCRIPT_JUMP_REQUEST_EVENT,
	TRANSCRIPT_RELEASE_END_FOLLOW_EVENT,
	TRANSCRIPT_SNAP_TO_END_EVENT,
} from "../lib/jump-to-message";
import {useFindListProvider} from "../lib/find-in-page/list-provider";
import
{
	createMermaidSourceStore,
	FindEnabledContext,
	mermaidBlockId,
	MermaidBlockIdContext,
	MermaidSourceStoreContext,
} from "../lib/mermaid-find";
import {asRecord, isKeyOf} from "../lib/narrow";
import {breakdownFromTwin} from "../lib/context-breakdown";
import type {McpServerSummary} from "../lib/api/customize";
import {toolMarkActivity} from "../lib/working-mark-activity";
import
{
	CODE_RESERVES_ACTIONS_GAP,
	RESERVES_ACTIONS_GAP_ATTR,
	USER_TRAILING_AFTER_FRAME_CLASS,
	USER_TRAILING_CLASS,
	USER_TRAILING_SIDE_CLASS,
	reservesUserActionsGap,
} from "../lib/user-trailing";
import {WorkingMark} from "./working-mark";
import {DeferredApiRequestDisclosure} from "./api-request-disclosure-entry";
import {MessageBlockedCard} from "./message-blocked-card";
import {ReinviteTipSlot} from "./reinvite-tip-provider";
import {DeferredAutoModeDefaultNotice} from "./session-dock-extras-entry";
import {StepScreenshotStrip, StepScreenshots} from "./step-screenshot-strip";
import {StepDiffStat} from "./step-diff-stat";
import {Tooltip} from "./ui/tooltip";

function getSourceSessionId(line: SessionLine, fallbackSessionId: string): string
{
	return "sessionId" in line && line.sessionId !== undefined ? line.sessionId : fallbackSessionId;
}

export interface SessionChatProps
{
	sessionId: string;
	lines: SessionLine[];
	toolResultMap: Map<string, ToolResultInfo>;
	allowedImageRoots?: readonly string[];
	/** The home directory memory paths are read under; without it a context card's memory files are not links. */
	homeRoot?: string;
	subagents?: Subagent[];
	showThinking?: boolean;
	showTools?: boolean;
	showPassedHooks?: boolean;
	showHookWarnings?: boolean;
	showHookErrors?: boolean;
	showSystemBanners?: boolean;
	showCompactSummaries?: boolean;
	showTranscriptOnly?: boolean;
	/** This session's transcript view; Verbose pre-expands every tool group and row. */
	transcriptMode?: TranscriptMode;
	/** The live session's recovery handlers for the last API error card, when it is the transcript's last entry. */
	errorRecovery?: ApiErrorRecovery;
	/** The stale-session compact line, shown under the last assistant reply when that reply is the last entry. */
	staleCompact?: StaleCompactBandProps | undefined;
	/** What keeps this due session from auto-archiving, shown under the last assistant reply or, when something follows it, below the transcript. */
	autoArchiveHold?: AutoArchiveHold | undefined;
	/** An urgent notice about the session, drawn where `autoArchiveHold` would be and instead of any other closing line. */
	sessionNotice?: SessionNotice | undefined;
	/** Stops the session's background tasks from the auto-archive line; null when no live pane can. */
	taskStop?: SessionTaskStop | null;
	initialScrollKey?: string;
	/** Stable raw transcript payload identity; changed content makes retained geometry unsafe. */
	measurementSource?: object;
	/** Selected font and layout settings from the main session view. */
	measurementLayout?: string;
	shouldScrollToEnd?: boolean;
	/**
	 * How a press in the feed releases following the end: "main" releases on any press and re-pins after a still
	 * click (upstream ske/k7); "secondary" (the subagent pane) releases only on an interactive control (upstream jwe).
	 */
	followPress?: "main" | "secondary";
	/** The full scroll content, including asynchronously sized composer/footer siblings. */
	scrollContentRef?: React.RefObject<HTMLElement | null>;
	/** The AI summary, shown once as a muted subtitle before the first message. */
	summary?: string | null;
	/** Commands known for this project, so a slash-command chip can show its description. */
	slashCommands?: readonly SlashCommand[];
	/** The tool call the session's permission prompt waits on, whose row keeps its description as written. */
	permissionWaitToolUseId?: string | null;
	/** The tool_use ids queued behind the head approval while the card cluster lists them (upstream `queuedLoneCallIds`). */
	queuedCallIds?: ReadonlySet<string>;
	/**
	 * Whether the session's CLI still runs, so the prompts waiting in its queue can still be read; null or omitted
	 * while unknown. Once it is known to have stopped, its unanswered calls and unfinished workflows draw stopped.
	 */
	sessionLive?: boolean | null;
	/** The transcript's trailing turn hasn't ended yet, so it draws no end-of-turn card. */
	turnInProgress?: boolean;
	/** The launching calls of background tasks still running, counted on the Focus view's work rows. */
	runningToolUseIds?: ReadonlySet<string>;
	/** Records before `lines` are still on the server. */
	hasEarlier?: boolean;
	/** The session this one was forked from, named in the transcript's first row. */
	forkedFromSessionId?: string | undefined;
	/** The sessions forked from this one, by the index of the record each was forked at. */
	forkPoints?: ReadonlyMap<number, readonly string[]>;
	/** An archived session, whose end-of-turn cards offer no Undo, as upstream. */
	archived?: boolean;
	/** Interrupts Claude so it reads the head waiting prompt next: the head row's Send now, busy until it settles. */
	onSendNow?: (() => Promise<void> | void) | undefined;
	/** Focuses the session composer, where a mouse click on Send now leaves focus. */
	onFocusComposer?: (() => void) | undefined;
	/** The session page hosts a side chat, so the selection bar offers "Start a side chat". */
	sideChatAvailable?: boolean;
	/** The served rewind cuts, keyed by the prompt that replaced each abandoned branch. */
	rewindCuts?: ReadonlyMap<string, readonly TranscriptCut[]>;
	/** Uuids of the records on abandoned branches; only Verbose's raw view still receives them. */
	rewoundUuids?: ReadonlySet<string>;
	/** The session's workflow runs, whose starting or running launches draw as workflow cards. */
	workflowRuns?: readonly SessionWorkflowRun[];
	/**
	 * Draws the card of a host-intercepted `/status` or `/usage` (see client-rows-store) on every render,
	 * so the card stays live rather than a snapshot. Without it only the command's user row is drawn.
	 */
	renderClientRowCard?: ((row: ClientRow) => React.ReactNode) | undefined;
	/** Hears where the last row sits against the prompt (upstream `sm`), for the tail's under-prompt rules. */
	onLastRowUnderPrompt?: ((under: RowUnderPrompt | undefined) => void) | undefined;
}

const NO_FORK_POINTS: ReadonlyMap<number, readonly string[]> = new Map();
const NO_REWIND_CUTS: ReadonlyMap<string, readonly TranscriptCut[]> = new Map();
const NO_REWOUND_UUIDS: ReadonlySet<string> = new Set();
const NO_RUNNING_CALLS: ReadonlySet<string> = new Set();
const NO_MCP_SERVERS: readonly McpServerSummary[] = [];
const NO_WORKFLOW_RUNS: readonly SessionWorkflowRun[] = [];

/** Workflow runs are rare, so the card and its progress model load only when a transcript draws one. */
const WorkflowCard = React.lazy(async () =>
{
	const {WorkflowCard: Card} = await import("./tool-renderers/workflow-card");
	return {
		default: Card,
	};
});

/** Code review cards draw only for settled `/code-review` results, so the card loads when a transcript has one. */
const ReportFindingsCard = React.lazy(async () =>
{
	const {ReportFindingsCard: Card} = await import("./report-findings-card");
	return {
		default: Card,
	};
});

/** `/context` results are rare too, so the breakdown card loads when a transcript has one. */
const ContextWindowCard = React.lazy(async () =>
{
	const {ContextWindowCard: Card} = await import("./session-rail/context-breakdown");
	return {
		default: Card,
	};
});

interface ReviewCards
{
	/** Upstream `_j`: settled, non-fix-report ReportFindings call ids in transcript order. */
	settledIds: readonly string[];
	/** The session is mid-turn (upstream `gs`), which holds Re-run review. */
	responding: boolean;
}

const NO_REVIEW_IDS: readonly string[] = [];
const ReviewCardsContext = createContext<ReviewCards>(
	{
		settledIds: NO_REVIEW_IDS,
		responding: false,
	},
);

/** Each workflow run keyed by its latest launch's tool_use id; earlier launches of a resumed run have settled. */
const WorkflowRunsContext = createContext<ReadonlyMap<string, SessionWorkflowRun>>(new Map());

interface SendNowHandlers
{
	sendNow: ((entryId: string) => Promise<void>) | undefined;
	/** The waiting row whose Send now already interrupted and waits for the CLI to take its prompt. */
	pendingEntryId: string | null;
	focusComposer: (() => void) | undefined;
}
const SendNowContext = createContext<SendNowHandlers>(
	{
		sendNow: undefined,
		pendingEntryId: null,
		focusComposer: undefined,
	},
);

/** How long a CLI-queue Send now stays busy waiting for the CLI to take its prompt. */
const SEND_NOW_PICKUP_TIMEOUT_MS = 3000;

/**
 * Send now for prompts waiting in the CLI's own queue. Esc with prompts queued interrupts the turn
 * and the CLI dequeues and sends every queued prompt itself (checked against CLI 2.1.312), so the
 * interrupt alone sends them. The row stays busy until its prompt leaves the queue or
 * {@link SEND_NOW_PICKUP_TIMEOUT_MS} passes; the state lives above the virtualized list so a
 * remounted row keeps it.
 */
function useQueuedSendNow(
	interrupt: (() => Promise<void> | void) | undefined,
	waitingIds: readonly string[],
): Pick<SendNowHandlers, "sendNow" | "pendingEntryId">
{
	const [pendingEntryId, setPendingEntryId] = useState<string | null>(null);
	const pendingRef = useRef<string | null>(null);
	if (pendingEntryId !== null && !waitingIds.includes(pendingEntryId))
	{
		pendingRef.current = null;
		setPendingEntryId(null);
	}
	useEffect(() =>
	{
		if (pendingEntryId === null) return undefined;
		const timer = setTimeout(() =>
		{
			pendingRef.current = null;
			setPendingEntryId(null);
		}, SEND_NOW_PICKUP_TIMEOUT_MS);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [pendingEntryId]);
	const sendNow = useMemo(() =>
	{
		if (interrupt === undefined) return undefined;
		return async (entryId: string) =>
		{
			if (pendingRef.current !== null) return;
			pendingRef.current = entryId;
			setPendingEntryId(entryId);
			await interrupt();
		};
	}, [interrupt]);
	return {
		sendNow,
		pendingEntryId,
	};
}

/** A prompt waiting in the CLI's queue, whose head row's Send now interrupts the running turn. */
function QueuedWaitingTurn({entryId, text, head}: {entryId: string; text: string; head: boolean})
{
	const {sendNow, pendingEntryId, focusComposer} = useContext(SendNowContext);
	return (
		<WaitingUserTurn
			entryId={entryId}
			text={text}
			head={head}
			hostHasIt
			onSendNow={sendNow === undefined ? undefined : async () => sendNow(entryId)}
			sendNowBusy={pendingEntryId === entryId}
			onFocusComposer={focusComposer}
		/>
	);
}

interface ExpansionToggle
{
	mode: TranscriptMode;
	expanded: boolean;
}

/**
 * The session's disclosure toggles keyed by tool_use id, so a row the virtualizer unmounts
 * comes back in the state the user left it.
 */
const ExpansionStoreContext = createContext<Map<string, ExpansionToggle> | null>(null);

/** Reads a context this module always provides above its consumers, failing loudly when rendered outside it. */
function useProvidedContext<T>(context: Context<T | null>, name: string): T
{
	const value = useContext(context);
	if (value === null) throw new Error(`${name} must be rendered inside its provider`);
	return value;
}

/**
 * A disclosure that starts expanded in Verbose and collapsed otherwise, like upstream. A user
 * toggle holds until the transcript mode changes, which resets it to the new mode's default.
 */
function useModeExpansion(key: string): [boolean, () => void]
{
	const mode = useContext(TranscriptModeContext);
	const store = useContext(ExpansionStoreContext);
	const [toggle, setToggle] = useState<ExpansionToggle | null>(() => store?.get(key) ?? null);
	const expanded = toggle?.mode === mode ? toggle.expanded : mode === "verbose";
	const flip = useCallback(() =>
	{
		const next =
		{
			mode,
			expanded: !expanded,
		};
		store?.set(key, next);
		setToggle(next);
	}, [mode, expanded, store, key]);
	return [expanded, flip];
}

/**
 * A thinking step's disclosure, as upstream Code's transcript open store keys it: closed by default, and Verbose
 * forces every step open while ignoring the toggle. The user's choice is stored once for every view, so it
 * survives a Verbose round trip that never wrote it.
 */
function useThinkingExpansion(key: string): [boolean, (open: boolean) => void]
{
	const verbose = useContext(TranscriptModeContext) === "verbose";
	const store = useContext(ExpansionStoreContext);
	const [stored, setStored] = useState<boolean>(() => store?.get(key)?.expanded ?? false);
	const set = useCallback(
		(open: boolean) =>
		{
			if (verbose) return;
			store?.set(
				key,
				{
					mode: "thinking",
					expanded: open,
				},
			);
			setStored(open);
		},
		[verbose, store, key],
	);
	return [verbose || stored, set];
}

const autoScrolledLocations = hmrPersist("autoScrolledLocations", () => new Set<string>());
const EMPTY_IMAGE_ROOTS: readonly string[] = [];
const NO_SUBAGENTS: Subagent[] = [];
const EMPTY_SLASH_COMMANDS: readonly SlashCommand[] = [];
/** Upstream `Re` re-pins only when a downward scroll ends this close to the end. */
const END_FOLLOW_THRESHOLD_PIXELS = 1;
/** Upstream `Re` lets go only when a scroll leaves the transcript further than this from the end. */
const END_RELEASE_THRESHOLD_PIXELS = 2;
/** Upstream `VQ`: how long after a key an upward scroll still counts as that key's. */
const KEY_SCROLL_INTENT_MS = 1_000;
const TRANSCRIPT_FEED_SELECTOR = "[data-testid='virtualized-transcript']";

/**
 * Whether the transcript sits in a tile hidden while another pane is expanded: its content host under an inert,
 * visibility-hidden wrap (upstream rt) or in the inert off-screen pen, or under an older `[hidden]` wrapper. Its
 * rectangles are not row measurements.
 */
function inHiddenTile(el: Element): boolean
{
	return el.closest("[hidden], [data-tile-slot][inert], [data-tile-host-pen]") !== null;
}

function isDocumentScrollContainer(scroller: Element): boolean
{
	return scroller === document.documentElement || scroller === document.scrollingElement;
}

function scrollMetrics(scroller: Element):
{
	scrollTop: number;
	scrollHeight: number;
	clientHeight: number;
}
{
	if (isDocumentScrollContainer(scroller))
	{
		return {
			scrollTop: window.scrollY,
			scrollHeight: document.documentElement.scrollHeight,
			clientHeight: window.innerHeight,
		};
	}
	return scroller;
}

function messageRef(line: MessageSessionLine, fallbackSessionId: string): TranscriptMessageRef | undefined
{
	if (line.uuid === undefined) return undefined;
	return {
		sessionId: getSourceSessionId(line, fallbackSessionId),
		uuid: line.uuid,
	};
}

function AssistantTurnActions({line, sessionId, live}: {line: MessageSessionLine; sessionId: string; live: boolean})
{
	const verbose = useContext(TranscriptModeContext) === "verbose";
	const {rowsRef} = useProvidedContext(AssistantSpanInteractionContext, "AssistantSpanInteractionContext");
	return (
		<TailActionsPortal>
			<AssistantMessageActions
				message={messageRef(line, sessionId)}
				text={messageText(line)}
				timestamp={line.timestamp}
				details={assistantTurnDetails(
					line,
					{
						verbose,
					},
				)}
				live={live}
				getHtml={() => recordProseHtml(rowsRef.current, line.lineIndex)}
			/>
		</TailActionsPortal>
	);
}

interface AssistantDisplaySpan
{
	key: string;
	sourceSessionId: string;
	endpoint: MessageSessionLine;
	anchorLineIndex: number;
	text: string;
	/** In the Focus view, the finished turns' replies, which the footer's actions use instead of `text`. */
	reply?: FocusReply;
	/** The copy text ends with a chapter title's newline, so the next item joins it without a blank line. */
	endsWithChapter?: boolean;
	/** No prompt has followed the span, so Claude may still be adding to it. */
	open?: boolean;
}

/** Whether the line asks an AskUserQuestion that has no answer yet. */
function asksPendingQuestion(line: SessionLine, toolResultMap: ReadonlyMap<string, ToolResultInfo>): boolean
{
	const content = line.type === "assistant" ? line.message?.content : undefined;
	return (
		Array.isArray(content) &&
		content.some(
			(block) => block.type === "tool_use" && block.name === "AskUserQuestion" && !toolResultMap.has(block.id),
		)
	);
}

/** An open question nothing can answer: upstream's interrupted call whose note reads "Not answered". */
const ORPHANED_QUESTION: ToolResultInfo =
{
	result: "",
	isError: true,
	stopped: true,
	orphaned: true,
	resultUuid: "",
};

/** Upstream's settle (c5da7eb42 `Rv`) for a call still running when its session no longer is. */
const INTERRUPTED_CALL: ToolResultInfo =
{
	result: INTERRUPTED_CALL_TEXT,
	isError: true,
	stopped: true,
	interrupted: true,
	resultUuid: "",
};

/**
 * The result map with the unanswered calls nothing will settle drawn stopped: open questions when
 * `orphansQuestions`, and every other call when `sessionEnded`.
 */
function withUnansweredSettled(
	lines: readonly SessionLine[],
	toolResultMap: Map<string, ToolResultInfo>,
	{
		orphansQuestions,
		sessionEnded,
	}:
	{
		orphansQuestions: boolean;
		sessionEnded: boolean;
	},
): Map<string, ToolResultInfo>
{
	if (!orphansQuestions && !sessionEnded) return toolResultMap;
	let settled: Map<string, ToolResultInfo> | null = null;
	for (const line of lines)
	{
		const content = line.type === "assistant" ? line.message?.content : undefined;
		if (!Array.isArray(content)) continue;
		for (const block of content)
		{
			if (block.type !== "tool_use" || toolResultMap.has(block.id)) continue;
			const isQuestion = block.name === "AskUserQuestion";
			if (!(isQuestion ? orphansQuestions : sessionEnded)) continue;
			settled ??= new Map(toolResultMap);
			settled.set(block.id, isQuestion ? ORPHANED_QUESTION : INTERRUPTED_CALL);
		}
	}
	return settled ?? toolResultMap;
}

/** Injected notifications may look like plain user prompts, but do not start a new span. */
function isInjectedNotice(lines: readonly SessionLine[], index: number, subagentLookup: SubagentLookup): boolean
{
	return (
		taskNotificationOf(defined(lines[index], "session line index is in range")) !== null ||
		foldablePeerMessage(lines, index, subagentLookup) !== null
	);
}

/** Rendered assistant contributions, not API request/usage boundaries. */
function collectAssistantDisplaySpans(
	lines: readonly SessionLine[],
	renderProps: LineRenderProps,
	skipSet: ReadonlySet<number>,
	compactionStatuses: ReadonlySet<number>,
	/** In the Focus view, the finished turns' replies; null in every other view. */
	replies: ReadonlySet<SessionLine> | null,
): Map<number, AssistantDisplaySpan>
{
	const byLine = new Map<number, AssistantDisplaySpan>();
	const spanLines = new Map<AssistantDisplaySpan, MessageSessionLine[]>();
	let current: AssistantDisplaySpan | undefined;
	for (const [index, line] of lines.entries())
	{
		const sourceSessionId = getSourceSessionId(line, renderProps.sessionId);
		if (current !== undefined && sourceSessionId !== current.sourceSessionId) current = undefined;
		if (skipSet.has(index) || !isLineVisible(line, renderProps, false)) continue;
		if (isInjectedNotice(lines, index, renderProps.subagentLookup))
		{
			if (current !== undefined)
			{
				current.anchorLineIndex = line.lineIndex;
				byLine.set(line.lineIndex, current);
			}
			continue;
		}
		if (isPromptLine(line))
		{
			// Upstream ends the span a stopped background agent's notice follows with its status row.
			if (current !== undefined && stoppedAgentNoticeOf(line) !== null)
			{
				current.anchorLineIndex = stoppedStatusIndex(line);
				byLine.set(current.anchorLineIndex, current);
			}
			current = undefined;
			continue;
		}
		// Upstream sends a hook's message as a synthetic assistant text between a call and its result,
		// and draws a compaction's status row inside the span it follows, the span's actions after it.
		// A hook_notice is an item pushed into the open assistant entry, so the actions follow it too.
		// So is a `/context` card.
		if (
			isHookSystemMessageLine(line) ||
			line.type === "hook-notice" ||
			contextUsageOf(line) !== null ||
			compactionStatuses.has(line.lineIndex)
		)
		{
			if (current !== undefined)
			{
				current.anchorLineIndex = line.lineIndex;
				byLine.set(line.lineIndex, current);
			}
			continue;
		}
		if (line.type !== "assistant") continue;
		// Upstream's turn copy writes a chapter as its title and one newline (`b8` `case"chapter"`:
		// `title + "\n"`), so whatever follows it starts on the next line, not after a blank one.
		const chapter = chapterLineDisposition(line, renderProps.toolResultMap);
		const text = chapter?.kind === "heading" ? `${chapter.chapter.title}\n` : messageText(line);
		if (current === undefined)
		{
			current =
			{
				key: `assistant-span-${line.lineIndex}`,
				sourceSessionId,
				endpoint: line,
				anchorLineIndex: line.lineIndex,
				text,
			};
			spanLines.set(current, [line]);
		}
		else
		{
			spanLines.get(current)?.push(line);
			current.endpoint = line;
			current.anchorLineIndex = line.lineIndex;
			if (text !== "") current.text = joinSpanText(current.text, text, current.endsWithChapter === true);
		}
		if (text !== "") current.endsWithChapter = chapter?.kind === "heading";
		byLine.set(line.lineIndex, current);
	}
	if (current !== undefined) current.open = true;
	if (replies !== null)
	{
		for (const [span, members] of spanLines)
		{
			const reply = focusReplyOf(members, replies);
			if (reply !== undefined) span.reply = reply;
		}
	}
	return byLine;
}

/** A span's copy text with the next item's appended: after a blank line, or straight on after a chapter's own newline. */
function joinSpanText(spanText: string, text: string, endsWithChapter: boolean): string
{
	if (spanText === "" || endsWithChapter) return `${spanText}${text}`;
	return `${spanText}\n\n${text}`;
}

interface HeldAssistantFooter
{
	entryKey: string;
	startRecordIndex: number;
	endRecordIndex: number;
	span: AssistantDisplaySpan;
}

interface AssistantFooterFocus
{
	held: HeldAssistantFooter | null;
	setHeld: React.Dispatch<React.SetStateAction<HeldAssistantFooter | null>>;
}

interface AssistantSpanInteraction extends AssistantFooterFocus
{
	hoveredKey: string | null;
	focusedKey: string | null;
	/** The element around the transcript's rows; a footer drawn in the tail outlet lies outside it. */
	rowsRef: RefObject<HTMLElement | null>;
}

const AssistantSpanInteractionContext = createContext<AssistantSpanInteraction | null>(null);
const AssistantSpanEntryContext = createContext<SessionListEntry | null>(null);

/** The display span whose row or footer holds the target; the last footer is drawn outside its row. */
function assistantSpanAt(target: EventTarget | null): string | null
{
	if (!(target instanceof Element)) return null;
	const owner = target.closest<HTMLElement>("[data-assistant-span-footer], [data-assistant-span]");
	return owner?.dataset["assistantSpanFooter"] ?? owner?.dataset["assistantSpan"] ?? null;
}

/** Pointer/focus highlighting stays below the linear transcript-entry builder. */
function AssistantSpanInteractions({
	children,
	held,
	setHeld,
}: AssistantFooterFocus &
{
	children: React.ReactNode;
})
{
	const [hoveredKey, setHoveredKey] = useState<string | null>(null);
	const [focusedKey, setFocusedKey] = useState<string | null>(null);
	const rowsRef = useRef<HTMLDivElement>(null);
	const value = useMemo(
		() => (
		{
			hoveredKey,
			focusedKey,
			rowsRef,
			held,
			setHeld,
		}),
		[hoveredKey, focusedKey, held, setHeld],
	);
	return (
		<AssistantSpanInteractionContext.Provider value={value}>
			<div
				ref={rowsRef}
				className="contents"
				onPointerOver={(event) =>
				{
					setHoveredKey(assistantSpanAt(event.target));
				}}
				onPointerOut={(event) =>
				{
					setHoveredKey(assistantSpanAt(event.relatedTarget));
				}}
				onFocusCapture={(event) =>
				{
					setFocusedKey(assistantSpanAt(event.target));
				}}
				onBlurCapture={(event) =>
				{
					setFocusedKey(assistantSpanAt(event.relatedTarget));
				}}
			>
				{children}
			</div>
		</AssistantSpanInteractionContext.Provider>
	);
}

/**
 * The rendered prose of a display span's members, for Copy's text/html flavour: the transcript's rows that
 * belong to the span and start at or before its (possibly held) endpoint, read at click time. Undefined when no
 * prose is mounted, so Copy writes text only. In the Focus view only the reply's prose counts, and a reply still
 * folded away also means text only.
 */
function spanProseHtml(transcript: HTMLElement | null, span: AssistantDisplaySpan): string | undefined
{
	if (transcript === null) return undefined;
	const rows = transcript.querySelectorAll<HTMLElement>(`[data-assistant-span="${CSS.escape(span.key)}"]`);
	const mounted = Array.from(rows)
		.filter((row) => Number(row.dataset["perfLine"]) <= span.anchorLineIndex)
		.flatMap((row) => Array.from(row.querySelectorAll("[data-transcript-prose]")));
	const {reply} = span;
	const recordIndexOf = (element: Element) =>
		Number(element.closest<HTMLElement>("[data-record-index]")?.dataset["recordIndex"]);
	const prose =
		reply === undefined ? mounted : mounted.filter((element) => reply.lineIndices.has(recordIndexOf(element)));
	if (reply !== undefined && new Set(prose.map(recordIndexOf)).size < reply.lineIndices.size) return undefined;
	return joinedProseHtml(prose);
}

/** The rendered prose of one record, for the Copy in its own Verbose bar, read at click time. */
function recordProseHtml(transcript: HTMLElement | null, lineIndex: number): string | undefined
{
	if (transcript === null) return undefined;
	return joinedProseHtml(
		Array.from(transcript.querySelectorAll(`[data-record-index="${lineIndex}"] [data-transcript-prose]`)),
	);
}

/** The prose elements' HTML in order, or undefined when there are none, so Copy writes text only. */
function joinedProseHtml(prose: readonly Element[]): string | undefined
{
	if (prose.length === 0) return undefined;
	return prose
		.map((element) =>
		{
			// The markdown article wrapper carries only a CSS-module class, which means nothing pasted elsewhere.
			const only = element.childElementCount === 1 ? element.firstElementChild : null;
			return (only?.tagName === "ARTICLE" ? only : element).innerHTML.trim();
		})
		.join("\n");
}

/** Every member has a slot, so a focused footer can remain at its former endpoint. */
function AssistantDisplaySpanFooter({span, turnInProgress}: {span: AssistantDisplaySpan; turnInProgress: boolean})
{
	const interaction = useProvidedContext(AssistantSpanInteractionContext, "AssistantSpanInteractionContext");
	const entry = useProvidedContext(AssistantSpanEntryContext, "AssistantSpanEntryContext");
	const {setHeld} = interaction;
	useEffect(
		() => () =>
		{
			setHeld((held) => (held?.entryKey === entry.key && held.span.key === span.key ? null : held));
		},
		[setHeld, entry.key, span.key],
	);
	const held = interaction.held?.span.key === span.key ? interaction.held : null;
	const isEndpoint = span.anchorLineIndex >= entry.startRecordIndex && span.anchorLineIndex <= entry.endRecordIndex;
	if (held === null ? !isEndpoint : held.entryKey !== entry.key) return null;
	const displayed = held?.span ?? span;
	return (
		<TailActionsPortal>
			<div
				data-assistant-span-footer={span.key}
				onFocusCapture={() =>
				{
					if (interaction.held?.entryKey === entry.key && interaction.held.span.key === span.key) return;
					setHeld(
						{
							entryKey: entry.key,
							startRecordIndex: entry.startRecordIndex,
							endRecordIndex: entry.endRecordIndex,
							span:
							{
								...displayed,
							},
						},
					);
				}}
				onBlurCapture={(event) =>
				{
					if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
						return;
					setHeld((current) =>
						current?.entryKey === entry.key && current.span.key === span.key ? null : current,
					);
				}}
			>
				<AssistantMessageActions
					message={messageRef(displayed.endpoint, displayed.sourceSessionId)}
					text={displayed.text}
					replyText={displayed.reply?.text}
					timestamp={displayed.endpoint.timestamp}
					details={assistantTurnDetails(
						displayed.endpoint,
						{
							verbose: false,
						},
					)}
					hovered={interaction.hoveredKey === span.key}
					focused={interaction.focusedKey === span.key}
					live={turnInProgress && span.open === true}
					getHtml={() => spanProseHtml(interaction.rowsRef.current, displayed)}
				/>
			</div>
		</TailActionsPortal>
	);
}

function UserTurnActions({
	line,
	sessionId,
	contextText,
	readByClaude = false,
}: {
	line: MessageSessionLine;
	sessionId: string;
	contextText?: string;
	/** A human prompt in the JSONL was taken into a turn by the CLI, so it reads "Read by Claude". */
	readByClaude?: boolean;
})
{
	const settling = usePickupSettling(messageText(line));
	return (
		<UserMessageActions
			{...(contextText === undefined
				? {}
				:
					{
						contextText,
					})}
			readByClaude={readByClaude}
			settling={settling}
			message={messageRef(line, sessionId)}
			text={messageText(line)}
			timestamp={line.timestamp}
			details={userTurnDetails(line)}
		/>
	);
}

export const SessionChat = React.memo(function SessionChat({
	sessionId,
	lines,
	toolResultMap: recordedResults,
	allowedImageRoots = EMPTY_IMAGE_ROOTS,
	homeRoot = "",
	subagents = NO_SUBAGENTS,
	showThinking = false,
	showTools = true,
	showPassedHooks = false,
	showHookWarnings = false,
	showHookErrors = false,
	showSystemBanners = false,
	showCompactSummaries = false,
	showTranscriptOnly = false,
	transcriptMode = "normal",
	initialScrollKey = sessionId,
	measurementSource,
	measurementLayout = "",
	shouldScrollToEnd = true,
	followPress = "main",
	scrollContentRef,
	summary = null,
	slashCommands = EMPTY_SLASH_COMMANDS,
	permissionWaitToolUseId = null,
	queuedCallIds = EMPTY_QUEUED_IDS,
	sessionLive = null,
	turnInProgress = false,
	runningToolUseIds = NO_RUNNING_CALLS,
	hasEarlier = false,
	forkedFromSessionId,
	forkPoints = NO_FORK_POINTS,
	archived = false,
	onSendNow,
	onFocusComposer,
	errorRecovery,
	staleCompact,
	autoArchiveHold,
	sessionNotice,
	taskStop = null,
	sideChatAvailable = false,
	rewindCuts = NO_REWIND_CUTS,
	rewoundUuids = NO_REWOUND_UUIDS,
	workflowRuns = NO_WORKFLOW_RUNS,
	renderClientRowCard,
	onLastRowUnderPrompt,
}: SessionChatProps)
{
	const measurementKey = JSON.stringify([
		sessionId,
		initialScrollKey,
		transcriptMode,
		showThinking,
		showTools,
		showPassedHooks,
		showHookWarnings,
		showHookErrors,
		showSystemBanners,
		showCompactSummaries,
		showTranscriptOnly,
		measurementLayout,
	]);
	const containerRef = useRef<HTMLDivElement>(null);
	const questionCtx = useAskUserQuestionContext();
	const orphansQuestions =
		questionCtx !== null && orphansOpenQuestions(questionCtx.answerRoute, questionCtx.sessionLive);
	const sessionEnded = sessionLive === false;
	const toolResultMap = useMemo(
		() =>
			withUnansweredSettled(
				lines,
				recordedResults,
				{
					orphansQuestions,
					sessionEnded,
				},
			),
		[orphansQuestions, sessionEnded, lines, recordedResults],
	);
	const isSubagentSession = sessionId.startsWith("agent-");
	const subagentLookup = useMemo(() => buildSubagentLookup(subagents), [subagents]);
	const launchedAgents = useMemo(() => launchedAgentDescriptions(lines, toolResultMap), [lines, toolResultMap]);
	const resolveAgentName = useCallback<AgentNameResolver>(
		(agentId) => launchedAgents.get(agentId) ?? subagentLookup.byBareId.get(agentId)?.description ?? null,
		[launchedAgents, subagentLookup],
	);
	const workflowRunsByLaunch = useMemo(
		() => new Map(workflowRuns.map((run) => [run.toolUseId, run] as const)),
		[workflowRuns],
	);
	const backgroundOutcomes = useMemo(
		() => backgroundLaunchOutcomes(lines, toolResultMap, sessionEnded ? workflowRunsByLaunch : null),
		[lines, toolResultMap, sessionEnded, workflowRunsByLaunch],
	);
	const settledReviews = useMemo(() => settledReviewIds(lines, toolResultMap), [lines, toolResultMap]);
	const reviewCards = useMemo(
		() => (
		{
			settledIds: settledReviews,
			responding: turnInProgress,
		}),
		[settledReviews, turnInProgress],
	);
	const compactBoundaries = useMemo(() => compactBoundariesBySummary(lines), [lines]);
	const fullErrorLine = useMemo(() => lastErrorLine(lines), [lines]);
	const blockedLine = useMemo(() => lastEntryPromptBlocked(lines), [lines]);
	const reloginAt = useMemo(() => loginSucceededAt(lines), [lines]);
	const lastError = useMemo(
		() => (
		{
			line: fullErrorLine,
			recovery: errorRecovery,
			blockedLine,
			reloginAt,
		}),
		[fullErrorLine, errorRecovery, blockedLine, reloginAt],
	);
	const closingEntry = useMemo(() => lastAssistantReplyEntry(lines), [lines]);
	// The closing lines that move below the transcript when its last entry isn't an assistant reply.
	const movableClosingLine = useMemo(() =>
	{
		if (sessionNotice !== undefined) return <SessionNoticeLine {...sessionNotice} />;
		if (autoArchiveHold === undefined) return null;
		return <AutoArchiveHoldLine sessionId={sessionId} hold={autoArchiveHold} taskStop={taskStop} />;
	}, [sessionNotice, autoArchiveHold, sessionId, taskStop]);
	const closingTail = useMemo(
		() => (
		{
			line: closingEntry,
			content: movableClosingLine ?? (staleCompact === undefined ? null : <StaleCompactBand {...staleCompact} />),
		}),
		[closingEntry, movableClosingLine, staleCompact],
	);
	const listedLines = useMemo(() => withQueuedPromptsAtTail(lines, sessionLive === true), [lines, sessionLive]);
	const waitingIds = useMemo(() => queuedEntryIds(listedLines), [listedLines]);
	const waitingEntries = useMemo(() => queuedEntries(listedLines), [listedLines]);
	const {sendNow, pendingEntryId} = useQueuedSendNow(onSendNow, waitingIds);
	const sendNowHandlers = useMemo(
		() => (
		{
			sendNow,
			pendingEntryId,
			focusComposer: onFocusComposer,
		}),
		[sendNow, pendingEntryId, onFocusComposer],
	);
	useTranscriptSelectionAttach(sessionId, containerRef);
	const clientRows = useClientRows(sessionId);
	const followPinRef = useRef<FollowPin | undefined>(undefined);
	const markFocusFollowsEndRef = useRef<((followsEnd: boolean) => void) | undefined>(undefined);

	useEffect(() =>
	{
		const container = containerRef.current;
		if (!container) throw new Error("Expected the session chat container to be mounted.");
		const scroller = findScrollContainer(container);
		const scrollEventTarget = isDocumentScrollContainer(scroller) ? window : scroller;
		let pendingLayoutFollow = false;
		const previousMetrics = scrollMetrics(scroller);
		// A rerun (a new visit key on the mounted transcript) reattaches follow at the
		// scrollport's current position without repeating the fresh-visit jump.
		let followsEnd = false;
		/** Where the Focus view parked itself at an answer, which is no reader's return to the end. */
		let restedTop: number | undefined;
		/** Upstream `getLastHoldAt`: the last press or key on a row that released follow. */
		let lastHoldAt = Number.NEGATIVE_INFINITY;
		/** When Shift+Tab was last pressed: only the scroll its focus move causes releases follow, not the key. */
		let lastShiftTabAt = Number.NEGATIVE_INFINITY;
		// The jump control outside the transcript reads this to stay hidden while the transcript follows the end.
		const setFollowsEnd = (value: boolean) =>
		{
			followsEnd = value;
			if (value)
			{
				restedTop = undefined;
				container.removeAttribute(JUMP_NEAR_END_ATTR);
			}
			const state = String(value);
			if (container.getAttribute(TRANSCRIPT_FOLLOWING_ATTR) !== state)
				container.setAttribute(TRANSCRIPT_FOLLOWING_ATTR, state);
			markFocusFollowsEndRef.current?.(value);
		};
		const jumpsToEnd = shouldScrollToEnd && !autoScrolledLocations.has(initialScrollKey);
		// A fresh visit follows the newest message from mount (upstream's pin starts pinned), not from the jump two
		// frames later, so the history loader never reads the unscrolled opening frame as a reader at the top.
		setFollowsEnd(
			jumpsToEnd ||
				(previousMetrics.clientHeight > 0 &&
					previousMetrics.scrollHeight - previousMetrics.scrollTop - previousMetrics.clientHeight <=
						END_FOLLOW_THRESHOLD_PIXELS),
		);
		// Element metrics are live getters; retain values, not the element itself.
		let previousHeight = previousMetrics.scrollHeight;
		let previousClientHeight = previousMetrics.clientHeight;
		let previousTop = previousMetrics.scrollTop;
		let initialFrame: number | undefined;
		let paintedFrame: number | undefined;
		let resizeFrame: number | undefined;
		let touchY: number | undefined;

		const scrollToEnd = () =>
		{
			const {scrollHeight, clientHeight} = scrollMetrics(scroller);
			if (clientHeight === 0) return;
			previousHeight = scrollHeight;
			previousClientHeight = clientHeight;
			if (isDocumentScrollContainer(scroller))
				window.scrollTo(
					{
						top: scrollHeight,
					},
				);
			else
				scroller.scrollTo(
					{
						top: scrollHeight,
					},
				);
		};
		const queueLayoutFollow = () =>
		{
			if (!followsEnd || resizeFrame !== undefined) return;
			pendingLayoutFollow = true;
			resizeFrame = requestAnimationFrame(() =>
			{
				resizeFrame = undefined;
				if (followsEnd) scrollToEnd();
				pendingLayoutFollow = false;
			});
		};
		const updateFollowsEnd = () =>
		{
			const {scrollHeight, scrollTop, clientHeight} = scrollMetrics(scroller);
			if (clientHeight === 0) return;
			const movedDown = scrollTop > previousTop;
			const movedUp = scrollTop < previousTop;
			previousTop = scrollTop;
			if (restedTop !== undefined && Math.abs(scrollTop - restedTop) < REST_DRIFT_PIXELS)
			{
				previousHeight = scrollHeight;
				previousClientHeight = clientHeight;
				return;
			}
			restedTop = undefined;
			const extentChanged = scrollHeight !== previousHeight || clientHeight !== previousClientHeight;
			const distanceToEnd = scrollHeight - scrollTop - clientHeight;
			const keepsEnd = distanceToEnd <= END_RELEASE_THRESHOLD_PIXELS;
			if (movedUp && !keepsEnd && performance.now() - lastShiftTabAt < KEY_SCROLL_INTENT_MS) cancelLayoutFollow();
			// Only a downward scroll re-arms a released follow, so a small in-place expansion stays released.
			// A row shrink and footer growth can move the browser away from the new end
			// without reader input. Retain follow through its subsequent measurement scrolls.
			setFollowsEnd(
				followsEnd
					? keepsEnd || extentChanged || pendingLayoutFollow
					: movedDown && distanceToEnd <= END_FOLLOW_THRESHOLD_PIXELS,
			);
			previousHeight = scrollHeight;
			previousClientHeight = clientHeight;
			if (followsEnd && extentChanged) queueLayoutFollow();
		};
		const cancelLayoutFollow = () =>
		{
			setFollowsEnd(false);
			pendingLayoutFollow = false;
			if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
			resizeFrame = undefined;
		};
		const holdLayoutFollow = () =>
		{
			lastHoldAt = performance.now();
			if (container.hasAttribute(JUMP_NEAR_END_ATTR)) container.setAttribute(JUMP_NEAR_END_ATTR, "");
			cancelLayoutFollow();
		};
		const followEnd = () =>
		{
			setFollowsEnd(true);
			scrollToEnd();
		};
		const markJumpNearEnd = () =>
		{
			container.setAttribute(JUMP_NEAR_END_ATTR, String(scrollMetrics(scroller).scrollTop));
		};
		followPinRef.current =
		{
			scroller,
			scrollEventTarget,
			isPinned: () => followsEnd,
			lastHoldAt: () => lastHoldAt,
			followEnd,
			markJumpNearEnd,
			measure: () =>
			{
				const {scrollTop, scrollHeight, clientHeight} = scrollMetrics(scroller);
				return {
					top: scrollerViewport(scroller).top,
					scrollTop,
					scrollHeight,
					distanceToEnd: scrollHeight - clientHeight - scrollTop,
				};
			},
			restAt: (scrollTop) =>
			{
				cancelLayoutFollow();
				scroller.scrollTop = scrollTop;
				restedTop = scrollMetrics(scroller).scrollTop;
				markJumpNearEnd();
			},
		};
		const scrollReachesOwner = (target: EventTarget | null) =>
		{
			// Nested tool output and composer fields consume upward input before it reaches the transcript.
			for (
				let element = target instanceof Element ? target : null;
				element && element !== scroller;
				element = element.parentElement
			)
			{
				const style = getComputedStyle(element);
				if (
					(style.overflowY === "auto" || style.overflowY === "scroll") &&
					(element.scrollTop > 0 ||
						style.overscrollBehaviorY === "contain" ||
						style.overscrollBehaviorY === "none")
				)
					return false;
			}
			return true;
		};
		const onWheel = (event: Event) =>
		{
			if (event instanceof WheelEvent && event.deltaY < 0 && scrollReachesOwner(event.target))
				cancelLayoutFollow();
		};
		const onKeyDown = (event: Event) =>
		{
			if (!(event instanceof KeyboardEvent)) return;
			if (!keyScrollsUp(event, scroller) || !scrollReachesOwner(event.target)) return;
			if (event.key === "Tab") lastShiftTabAt = performance.now();
			else cancelLayoutFollow();
		};
		const onTouchStart = (event: Event) =>
		{
			if (event instanceof TouchEvent) touchY = event.touches[0]?.clientY;
		};
		const onTouchMove = (event: Event) =>
		{
			if (!(event instanceof TouchEvent)) return;
			const nextY = event.touches[0]?.clientY;
			if (touchY !== undefined && nextY !== undefined && nextY > touchY && scrollReachesOwner(event.target))
				cancelLayoutFollow();
			touchY = nextY;
		};
		// Upstream ske's feed hold props: a press or Enter/Space on a transcript row releases follow, so a toggle
		// expands in place instead of being scrolled away; a still click on plain text re-pins after 500ms (k7).
		let abortRepin: (() => void) | undefined;
		const feedTarget = (target: EventTarget | null) =>
			target instanceof Element && target.closest(TRANSCRIPT_FEED_SELECTOR) !== null;
		let pointerDownAt = Number.NEGATIVE_INFINITY;
		const onFeedPointerDown = (event: Event) =>
		{
			pointerDownAt = performance.now();
			if (!(event instanceof MouseEvent) || !feedTarget(event.target)) return;
			if (followPress === "secondary")
			{
				if (!secondaryPressKeepsFollow(event)) holdLayoutFollow();
				return;
			}
			if (!pressReleasesPin(event)) return;
			abortRepin = armStillClickRepin(
				event,
				{
					isPinned: () => followsEnd,
					scroller,
					scrollTop: () => scrollMetrics(scroller).scrollTop,
					repin: followEnd,
				},
			);
			holdLayoutFollow();
		};
		const onFeedKeyDown = (event: Event) =>
		{
			if (event instanceof KeyboardEvent && feedTarget(event.target) && keyReleasesPin(event)) holdLayoutFollow();
		};
		const tabPresses = watchTabFocus(container.ownerDocument);
		const onFocusIn = (event: FocusEvent) =>
		{
			focusEntersPinnedTranscript(
				event,
				{
					scroller,
					pointerDownAt,
					tabPresses,
					isPinned: () => followsEnd,
					scrollToTail: () =>
					{
						// This undoes the scroll that Shift+Tab caused, so a later one is not the key's.
						lastShiftTabAt = Number.NEGATIVE_INFINITY;
						scrollToEnd();
					},
					setPinned: (pinned) =>
					{
						if (!pinned) cancelLayoutFollow();
					},
				},
			);
		};
		container.addEventListener("focusin", onFocusIn, true);
		container.addEventListener("pointerdown", onFeedPointerDown, true);
		container.addEventListener("keydown", onFeedKeyDown, true);
		const resizeObserver = new ResizeObserver(queueLayoutFollow);
		resizeObserver.observe(container);
		if (scrollContentRef?.current && scrollContentRef.current !== container)
			resizeObserver.observe(scrollContentRef.current);
		scrollEventTarget.addEventListener(
			"scroll",
			updateFollowsEnd,
			{
				passive: true,
			},
		);
		scrollEventTarget.addEventListener(TRANSCRIPT_RELEASE_END_FOLLOW_EVENT, cancelLayoutFollow);
		scrollEventTarget.addEventListener(TRANSCRIPT_SNAP_TO_END_EVENT, followEnd);
		// Upstream's transcript registers its gT setter, so a tile move's scroll restore updates follow at once.
		const unregisterScrollSetter = registerScrollSetter(scroller, (top) =>
		{
			scroller.scrollTop = top;
			updateFollowsEnd();
		});
		const inputs = [
			["wheel", onWheel],
			["keydown", onKeyDown],
			["touchstart", onTouchStart],
			["touchmove", onTouchMove],
		] as const;
		for (const [type, handler] of inputs)
			scrollEventTarget.addEventListener(
				type,
				handler,
				{
					passive: true,
					capture: true,
				},
			);

		if (jumpsToEnd)
		{
			initialFrame = requestAnimationFrame(() =>
			{
				paintedFrame = requestAnimationFrame(() =>
				{
					autoScrolledLocations.add(initialScrollKey);
					scrollToEnd();
					setFollowsEnd(true);
				});
			});
		}
		return () =>
		{
			followPinRef.current = undefined;
			container.removeAttribute(JUMP_NEAR_END_ATTR);
			abortRepin?.();
			tabPresses.stop();
			container.removeEventListener("focusin", onFocusIn, true);
			container.removeEventListener("pointerdown", onFeedPointerDown, true);
			container.removeEventListener("keydown", onFeedKeyDown, true);
			resizeObserver.disconnect();
			unregisterScrollSetter();
			scrollEventTarget.removeEventListener("scroll", updateFollowsEnd);
			scrollEventTarget.removeEventListener(TRANSCRIPT_RELEASE_END_FOLLOW_EVENT, cancelLayoutFollow);
			scrollEventTarget.removeEventListener(TRANSCRIPT_SNAP_TO_END_EVENT, followEnd);
			for (const [type, handler] of inputs) scrollEventTarget.removeEventListener(type, handler, true);
			if (initialFrame !== undefined) cancelAnimationFrame(initialFrame);
			if (paintedFrame !== undefined) cancelAnimationFrame(paintedFrame);
			if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
		};
	}, [initialScrollKey, shouldScrollToEnd, scrollContentRef, followPress]);

	const respondingSessionRef = useRef<string | undefined>(undefined);
	useEffect(() =>
	{
		const finished = !turnInProgress && respondingSessionRef.current === sessionId;
		respondingSessionRef.current = turnInProgress ? sessionId : undefined;
		const pin = followPinRef.current;
		if (finished && pin?.isPinned() === false) pin.markJumpNearEnd();
	}, [turnInProgress, sessionId]);

	// Apart from the follow effect, so entering or leaving the Focus view never re-derives follow from a scroll position
	// its relayout just moved.
	const focusView = transcriptMode === "focus";
	useEffect(() =>
	{
		if (!focusView) return undefined;
		const container = containerRef.current;
		if (!container) throw new Error("Expected the session chat container to be mounted.");
		const scroller = findScrollContainer(container);
		const markFollowsEnd = (followsEnd: boolean) =>
		{
			scroller.toggleAttribute(FOCUS_FOLLOWS_END_ATTR, followsEnd);
		};
		markFollowsEnd(container.getAttribute(TRANSCRIPT_FOLLOWING_ATTR) === "true");
		markFocusFollowsEndRef.current = markFollowsEnd;
		const stopRunningRowPresses = followRunningRowPresses(
			{
				scroller,
				isPinned: () => followPinRef.current?.isPinned() === true,
				isCardDrawn: () => isCardDrawn(scroller),
				followEnd: () => followPinRef.current?.followEnd(),
			},
		);
		return () =>
		{
			stopRunningRowPresses();
			markFocusFollowsEndRef.current = undefined;
			scroller.removeAttribute(FOCUS_FOLLOWS_END_ATTR);
		};
	}, [focusView]);

	return (
		<TranscriptModeContext.Provider value={transcriptMode}>
			<SendNowContext.Provider value={sendNowHandlers}>
				<SlashCommandsContext.Provider value={slashCommands}>
					<PermissionWaitContext.Provider value={permissionWaitToolUseId}>
						<QueuedCallIdsContext.Provider value={queuedCallIds}>
							<AgentNameContext.Provider value={resolveAgentName}>
								<BackgroundOutcomeContext.Provider value={backgroundOutcomes}>
									<WorkflowRunsContext.Provider value={workflowRunsByLaunch}>
										<ReviewCardsContext.Provider value={reviewCards}>
											<CompactBoundaryContext.Provider value={compactBoundaries}>
												<LastErrorLineContext.Provider value={lastError}>
													<ClosingLineContext.Provider value={closingTail}>
														<div
															ref={containerRef}
															className={`${CHAT_LIST_COLUMN_CLASS} pt-4 pb-4 text-body transcript-text`}
														>
															{summary !== null && summary !== "" && (
																<p
																	data-testid="session-summary-row"
																	title={summary}
																	className="mb-4 truncate text-sm text-t6"
																>
																	{summary}
																</p>
															)}
															<SessionLineList
																key={sessionId}
																lines={listedLines}
																sessionId={sessionId}
																toolResultMap={toolResultMap}
																allowedImageRoots={allowedImageRoots}
																homeRoot={homeRoot}
																subagentLookup={subagentLookup}
																isSubagentSession={isSubagentSession}
																showThinking={showThinking}
																showTools={showTools}
																showPassedHooks={showPassedHooks}
																showHookWarnings={showHookWarnings}
																showHookErrors={showHookErrors}
																showSystemBanners={showSystemBanners}
																showCompactSummaries={showCompactSummaries}
																showTranscriptOnly={showTranscriptOnly}
																shouldScrollToEnd={shouldScrollToEnd}
																measurementKey={measurementKey}
																measurementSource={measurementSource}
																turnInProgress={turnInProgress}
																runningToolUseIds={runningToolUseIds}
																hasEarlier={hasEarlier}
																forkedFromSessionId={forkedFromSessionId}
																forkPoints={forkPoints}
																archived={archived}
																rewindCuts={rewindCuts}
																rewoundUuids={rewoundUuids}
																clientRows={clientRows}
																renderClientRowCard={renderClientRowCard}
																onLastRowUnderPrompt={onLastRowUnderPrompt}
																followPinRef={followPinRef}
															/>
															{closingEntry === null && movableClosingLine}
															{sessionLive && (
																<WaitingPickupStatus
																	key={`pickup-${sessionId}`}
																	waiting={waitingEntries}
																/>
															)}
															<TranscriptSelectionBar
																sessionId={sessionId}
																containerRef={containerRef}
																sideChatAvailable={sideChatAvailable}
															/>
														</div>
													</ClosingLineContext.Provider>
												</LastErrorLineContext.Provider>
											</CompactBoundaryContext.Provider>
										</ReviewCardsContext.Provider>
									</WorkflowRunsContext.Provider>
								</BackgroundOutcomeContext.Provider>
							</AgentNameContext.Provider>
						</QueuedCallIdsContext.Provider>
					</PermissionWaitContext.Provider>
				</SlashCommandsContext.Provider>
			</SendNowContext.Provider>
		</TranscriptModeContext.Provider>
	);
});

/**
 * Build a set of line indices that should be skipped because they've been
 * coalesced into a preceding line (e.g., bash-output following bash-input).
 */
function buildSkipSet(lines: SessionLine[]): Set<number>
{
	const skip = new Set<number>();
	for (const [i, line] of lines.entries())
	{
		const next = lines[i + 1];
		if (next === undefined) break;
		if (line.type === "user" && next.type === "user" && hasBashInput(line) && hasBashOutput(next))
		{
			skip.add(i + 1);
		}
	}
	return skip;
}

/**
 * A local command the CLI ran itself ("/model", "/mcp") and its output: the
 * command line a local-command caveat opens, and every local-command stdout.
 * Upstream draws none of these, so only Verbose keeps them.
 */
function localCommandIndices(lines: readonly SessionLine[]): number[]
{
	const stringContent = (line: SessionLine | undefined): string | null =>
		line?.type === "user" && typeof line.message?.content === "string" ? line.message.content : null;
	return lines.flatMap((line, index) =>
	{
		const content = stringContent(line);
		if (content === null) return [];
		if (content.startsWith("<local-command-stdout>")) return [index];
		const local =
			content.includes("<command-name>") &&
			stringContent(lines[index - 1])?.startsWith("<local-command-caveat>") === true;
		return local ? [index] : [];
	});
}

interface LineRenderProps
{
	sessionId: string;
	toolResultMap: Map<string, ToolResultInfo>;
	allowedImageRoots: readonly string[];
	homeRoot: string;
	subagentLookup: SubagentLookup;
	isSubagentSession: boolean;
	showThinking: boolean;
	showTools: boolean;
	showPassedHooks: boolean;
	showHookWarnings: boolean;
	showHookErrors: boolean;
	showSystemBanners: boolean;
	showCompactSummaries: boolean;
	showTranscriptOnly: boolean;
}

/**
 * Upstream claude.ai/code pads every turn wrapper by --chat-turn-gap and
 * collapses that padding when the turn renders nothing.
 */
// Upstream's list rule `[&>[data-transcript-row]:has(…[data-turn-mark-left-empty])]:!mt-0`: a row whose only record was
// carried out to the turn-mark outlet keeps no turn gap.
const TURN_GAP_CLASS =
	"pb-[var(--chat-turn-gap)] empty:pb-0 [&:has([data-turn-mark-left-empty]):not(:has([data-record-index]~[data-record-index]))]:pb-0";

/** Upstream's 20px row margin between consecutive user rows, such as prompts queued mid-turn. */
const USER_ROW_GAP_CLASS = "pb-[var(--chat-user-row-gap)] empty:pb-0";

/**
 * The row wrapper every user-side entry shares, heading included, so a new
 * entry variant cannot render a user turn without naming the speaker; only the
 * rows upstream leaves unnamed go without: the peer-message row, which omits
 * `text`, and a message without words.
 */
function UserTurn({
	text,
	turnKey,
	children,
	trailing,
	frameHasContent = false,
}: {
	/** The sr-only heading's text; omitted, the row mounts no heading (upstream p8 skips it when undefined, as on peer rows). */
	text?: string | undefined;
	turnKey?: string | undefined;
	children?: React.ReactNode;
	/** A carded turn's card, drawn in upstream's trailing strip as the row's last child (keyed shape only). */
	trailing?: React.ReactNode;
	/**
	 * The frame above renders tiles, a bubble, a failed footer or actions, so the strip gets its top margin
	 * (upstream p8 `qe`). Code's carded turns never have one; see user-carded-turn-copy-actions.
	 */
	frameHasContent?: boolean;
})
{
	if (turnKey === undefined)
	{
		return (
			<div className="group/msg flex justify-end w-full">
				{text !== undefined && <TurnHeading speaker="user" text={text} />}
				{children}
			</div>
		);
	}
	// Upstream's keyed human row: [data-take-back-entry][data-row-gap] > [data-transcript-row] > h2 +
	// [data-user-scope] > [data-cds=UserMessage][data-turn-key] (see UserMessageColumn). A user row's
	// shared-row gap is always "none", whose class cancels the transcript row's own mt-6.
	return (
		<div data-take-back-entry={turnKey} data-row-gap="none" className="[&>[data-transcript-row]]:!mt-0">
			<div data-transcript-row="" className={TRANSCRIPT_ROW_CLASS}>
				{text !== undefined && <TurnHeading speaker="user" text={text} />}
				{children !== undefined && (
					<div data-user-scope="" className="group/msg group/message-row min-w-0">
						{children}
					</div>
				)}
				{trailing !== undefined && (
					// Upstream p8's trailing strip. Code has no author layout, so no data-side and the end side class.
					// Local rows are one per turn ("only"), never stacked or inside a reply scope.
					<div
						data-user-trailing=""
						{...(reservesUserActionsGap(
							{
								reservesActionsGap: CODE_RESERVES_ACTIONS_GAP,
								position: "only",
								awaiting: undefined,
								insideReply: false,
								trailingCount: 1,
							},
						)
							?
								{
									[RESERVES_ACTIONS_GAP_ATTR]: "",
								}
							: {})}
						className={[
							USER_TRAILING_CLASS,
							USER_TRAILING_SIDE_CLASS.end,
							...(frameHasContent ? [USER_TRAILING_AFTER_FRAME_CLASS] : []),
						].join(" ")}
					>
						{trailing}
					</div>
				)}
			</div>
		</div>
	);
}

/** Upstream's `[data-transcript-row]` class, copied verbatim. */
const TRANSCRIPT_ROW_CLASS =
	"mt-6 [&>[data-turn-key]]:!my-0 [&>[data-reply-scope]>[data-turn-key]]:!my-0 [&:has(>[data-reserves-actions-gap]:not(:empty)):has(>[data-reserves-actions-gap]:not(:empty),>[data-reserves-actions-gap]>*)]:pb-md [&:has(>[data-reply-scope]>[data-reserves-actions-gap]:not(:empty)):has(>[data-reply-scope]>[data-reserves-actions-gap]:not(:empty),>[data-reply-scope]>[data-reserves-actions-gap]>*)]:pb-md";

/**
 * Upstream's `[data-cds=UserMessage]` column, keyed like its row.
 */
function UserMessageColumn({
	turnKey,
	...props
}: React.ComponentProps<"div"> &
{
	turnKey: string | undefined;
})
{
	if (turnKey === undefined) return <div {...props} />;
	return <div data-cds="UserMessage" data-turn-key={turnKey} {...props} />;
}

function LineEntry({
	line,
	nextLine,
	className,
	turnChanges,
	undoable = false,
	footer,
	live = false,
	precedesReply = false,
	precedesStatus = null,
	precedesPrompt = false,
	...renderProps
}: LineRenderProps &
{
	line: SessionLine;
	nextLine: SessionLine | undefined;
	className?: string;
	/** An ordinary prompt whose reply row carries the boundary, so this row adds no turn gap. */
	precedesReply?: boolean;
	/** Prose or a question card whose own span continues into a row that opens with a status or a plain marker. */
	precedesStatus?: OpeningStatus | null;
	/** A prompt followed by another prompt row, which upstream spaces by its user row gap. */
	precedesPrompt?: boolean;
	/** The end-of-turn changes card this line closes, shown after its content. */
	turnChanges?: TurnChanges | undefined;
	/** Whether that card offers Undo: the session's last turn, unarchived. */
	undoable?: boolean;
	/** Undefined preserves Verbose record actions; null suppresses a non-endpoint footer. */
	footer?: React.ReactNode;
	/** The record belongs to the answer Claude is still writing, which Verbose's record actions need to know. */
	live?: boolean;
})
{
	const content = renderSessionMessage(
		{
			line,
			...renderProps,
			nextLine,
		},
	);
	const closingTail = useContext(ClosingLineContext);

	const isAssistant = line.type === "assistant";
	const wrapperClassName = [
		isAssistant ? "group/msg flex flex-col w-full" : "group relative",
		precedesReply ? undefined : precedesPrompt ? USER_ROW_GAP_CLASS : TURN_GAP_CLASS,
		className,
	]
		.filter(Boolean)
		.join(" ");
	const wrapper = (
		<div
			key={`line-${line.lineIndex}`}
			data-record-index={line.lineIndex}
			data-precedes-turn-status={
				precedesStatus === null ? undefined : precedesStatus === "marker" ? "marker" : ""
			}
			className={wrapperClassName}
		/>
	);
	const children = (
		<>
			{line.type === "assistant" && <TurnHeading speaker="assistant" text={messageText(line)} />}
			{content}
			{turnChanges && (
				<TurnChangesCard sessionId={renderProps.sessionId} changes={turnChanges} undoable={undoable} />
			)}
			{closingTail.line === line && closingTail.content}
			{isAssistant &&
				(footer === undefined ? (
					<AssistantTurnActions line={line} sessionId={renderProps.sessionId} live={live} />
				) : (
					footer
				))}
			{(isHookSystemMessageLine(line) ||
				line.type === "hook-notice" ||
				(line.type === "user" && line.isCompactSummary === true)) &&
				footer}
		</>
	);
	if (line.type !== "assistant") return React.cloneElement(wrapper, undefined, children);
	return (
		<TranscriptMessageMenu
			speaker="assistant"
			sessionId={getSourceSessionId(line, renderProps.sessionId)}
			uuid={line.uuid}
			markdown={messageText(line)}
			render={wrapper}
		>
			{children}
		</TranscriptMessageMenu>
	);
}

/**
 * Hook returning a map of `tool_use_id` -> live failure info derived from
 * `PostToolUseFailure` SSE events for the given session. Empty when the
 * session has no in-flight failures or the JSONL has already caught up.
 */
function useLiveToolFailures(sessionId: string): Map<string, LiveToolFailure>
{
	const {failedTools} = useClaudeEvents();
	return useMemo(() =>
	{
		const map = new Map<string, LiveToolFailure>();
		for (const failed of failedTools.values())
		{
			if (failed.sessionId !== sessionId) continue;
			if (!failed.toolUseId) continue;
			map.set(
				failed.toolUseId,
				{
					toolUseId: failed.toolUseId,
					error: failed.error,
				},
			);
		}
		return map;
	}, [failedTools, sessionId]);
}

/** The tool_use blocks of one message line, built into renderable calls. */
function buildLineToolCalls(
	line: MessageSessionLine,
	toolResultMap: Map<string, ToolResultInfo>,
	liveFailures: Map<string, LiveToolFailure>,
	subagentLookup: SubagentLookup,
): ClientToolCall[]
{
	const content = line.message?.content;
	if (!Array.isArray(content)) return [];
	const invalid = new Set(line.invalidToolInputIds);
	return content
		.filter((b): b is ToolUseBlock => b.type === "tool_use")
		.map((block) =>
		{
			const call = buildClientToolCall(
				block,
				line.uuid ?? "",
				toolResultMap,
				liveFailures,
				subagentLookup,
				invalid.has(block.id),
			);
			return line.timestamp === undefined
				? call
				:
					{
						...call,
						startedAt: line.timestamp,
					};
		});
}

/** A run of tool calls sharing one source session, ready to summarize. */
interface ToolCallBatch
{
	/** The run's first line: the row is anchored on it and carries its record index. */
	head: MessageSessionLine;
	sourceSessionId: string;
	calls: ClientToolCall[];
	/** Each call's record index, so folded notices take their chronological place among the calls. */
	callLines: Map<string, number>;
}

/**
 * A run of consecutive tool-only assistant messages, drawn as one turn so the
 * rows sit an item gap apart rather than a turn gap.
 *
 * The whole run collapses into one summary row, spanning tool types the way
 * upstream claude.ai/code Normal does: its group labels read "Ran 2 commands,
 * read cache.ts" and "Updated todos, read 3 files", merging calls issued across
 * several API messages (.llm/ui-sync/upstream/code-rich-normal.tree.json). No
 * information is lost -- every call keeps its own row inside the collapsed body.
 *
 * The one boundary that still splits a run is a change of source session: an
 * inlined subagent's rows carry their own session id, and a row's debug links
 * are resolved against the single session id passed down with it.
 */
function GroupedToolCallEntry({
	entries,
	notices,
	footer,
	turnChanges,
	undoable = false,
	sessionId,
	toolResultMap,
	subagentLookup,
}: {
	entries: SessionLine[];
	/** Background-task completions and agent messages folded into the run, shown with its last batch. */
	notices: readonly FoldedNotice[];
	footer?: React.ReactNode;
	turnChanges?: TurnChanges | undefined;
	/** Whether the card offers Undo: the session's last turn, unarchived. */
	undoable?: boolean;
	sessionId: string;
	toolResultMap: Map<string, ToolResultInfo>;
	subagentLookup: SubagentLookup;
})
{
	const liveFailures = useLiveToolFailures(sessionId);
	const opensReply = useContext(AssistantSpanEntryContext)?.opensReply === true;
	const verbose = useContext(TranscriptModeContext) === "verbose";
	const batches = useMemo(() =>
	{
		const result: ToolCallBatch[] = [];
		let openBatch: ToolCallBatch | undefined;
		for (const line of entries)
		{
			if (line.type !== "assistant") continue;
			const calls = buildLineToolCalls(line, toolResultMap, liveFailures, subagentLookup);
			if (calls.length === 0) continue;
			const sourceSessionId = getSourceSessionId(line, sessionId);
			if (openBatch?.sourceSessionId === sourceSessionId)
			{
				openBatch.calls.push(...calls);
				for (const call of calls) openBatch.callLines.set(call.id, line.lineIndex);
				continue;
			}
			openBatch =
			{
				head: line,
				sourceSessionId,
				calls,
				callLines: new Map(calls.map((call) => [call.id, line.lineIndex])),
			};
			result.push(openBatch);
		}
		return result;
	}, [entries, sessionId, toolResultMap, liveFailures, subagentLookup]);

	const lastBatch = batches.at(-1);
	if (lastBatch === undefined)
		return notices.length === 0 ? null : <BackgroundNoticeRows notices={notices} footer={footer} />;

	// Upstream's gap below a group is the turn gap less its TurnStatus pad-xs outset. A lone Agent row has no
	// outset, so a group ending with one keeps its turn gap.
	const lastCalls = lastBatch.calls;
	const endsWithStatus = lastCalls.length !== 1 || notices.length > 0 || lastCalls[0]?.name !== "Agent";

	return (
		<div
			data-grouped-tool-row={turnChanges === undefined && endsWithStatus ? "" : undefined}
			className={`group/msg flex flex-col w-full ${TURN_GAP_CLASS}`}
		>
			<div className={`flex flex-col gap-[var(--chat-item-gap)] ${turnChanges ? TURN_GAP_CLASS : ""}`}>
				<TurnHeading speaker="assistant" text="" />
				{batches.map((batch, index) => (
					<TranscriptMessageMenu
						key={batch.head.lineIndex}
						speaker="assistant"
						sessionId={batch.sourceSessionId}
						uuid={batch.head.uuid}
						markdown=""
						render={<div data-record-index={batch.head.lineIndex} className="flex flex-col w-full" />}
					>
						<ToolCallSection
							calls={batch.calls}
							sessionId={batch.sourceSessionId}
							notices={index === batches.length - 1 ? notices : NO_NOTICES}
							callLines={batch.callLines}
							leading={opensReply && index === 0}
						/>
					</TranscriptMessageMenu>
				))}
			</div>
			{verbose &&
				entries.map(
					(line) =>
						line.type === "assistant" &&
						line.requestRef !== undefined && (
							<DeferredApiRequestDisclosure
								key={line.lineIndex}
								sessionId={getSourceSessionId(line, sessionId)}
								requestRef={line.requestRef}
							/>
						),
				)}
			{turnChanges && <TurnChangesCard sessionId={sessionId} changes={turnChanges} undoable={undoable} />}
			<div>{footer}</div>
		</div>
	);
}

/** A `<task-notification>` user turn folded into the tool group beside it. */
interface BackgroundNotice
{
	kind: "task";
	lineIndex: number;
	notification: TaskNotification;
}

/** An agent message folded into the tool group it arrived before or among. */
interface PeerNotice
{
	kind: "peer";
	lineIndex: number;
	message: PeerMessage;
	/** When the line arrived, for resolving the sender's session. */
	sentAt: string | undefined;
	/** It arrived before the group's first tool call. */
	leads: boolean;
}

/** Stop-hook feedback that re-prompted Claude straight into the tool group after it. */
interface HookNotice
{
	kind: "hook";
	lineIndex: number;
	line: MessageSessionLine;
}

/**
 * A notice-level "Claude Code notice" line rolled up into the tool run before it (upstream `Yl`,
 * rule notice-without-warning-or-recap). Each of its notices draws its own step.
 */
interface ClaudeCodeNotice
{
	kind: "claude-notice";
	lineIndex: number;
	notices: Extract<
		SessionLine,
		{
			type: "hook-notice";
		}
	>["notices"];
}

type FoldedNotice = BackgroundNotice | PeerNotice | HookNotice | ClaudeCodeNotice;

const NO_NOTICES: readonly FoldedNotice[] = [];

/**
 * The agent message a meta user line delivers. One the turn absorbed as a
 * queued_command attachment never reaches upstream, so it is Verbose-only.
 */
function agentMessageOf(line: SessionLine): PeerMessage | null
{
	if (line.type !== "user" || classifyUserContent(line) !== "peer-message") return null;
	return parsePeerMessage(getUserContentText(line), line.peerOrigin);
}

function lineTimestamp(line: SessionLine): string | undefined
{
	return "timestamp" in line ? line.timestamp : undefined;
}

/**
 * Whether the sender finished a slow foreground command after the parent's
 * last assistant record and before its message arrived. Upstream tracks such a
 * command as a task, and its events keep the hand-back out of the next tool run.
 */
function heldBySlowCommand(
	lines: readonly SessionLine[],
	index: number,
	sender: string,
	subagentLookup: SubagentLookup,
): boolean
{
	const ends = subagentLookup.byBareId.get(sender)?.slowCommands;
	const arrived = lineTimestamp(defined(lines[index], "heldBySlowCommand index is in range"));
	if (ends === undefined || arrived === undefined) return false;
	let previous = index - 1;
	while (previous >= 0 && lines[previous]?.type !== "assistant") previous--;
	const parent = lines[previous];
	const parentSpoke = parent === undefined ? undefined : lineTimestamp(parent);
	const after = parentSpoke === undefined ? -Infinity : Date.parse(parentSpoke);
	const until = Date.parse(arrived);
	return ends.some(({finishedAt}) =>
	{
		const at = Date.parse(finishedAt);
		return at > after && at <= until;
	});
}

/**
 * The agent message at `index` when upstream folds it into the tool run it
 * reaches: only when the next assistant record opens with a tool call. One
 * that opens with thinking, even empty, keeps the message as its own row, as
 * does one whose sender's slow command finished since the parent last spoke.
 */
function foldablePeerMessage(
	lines: readonly SessionLine[],
	index: number,
	subagentLookup: SubagentLookup,
): PeerMessage | null
{
	const message = agentMessageOf(defined(lines[index], "foldablePeerMessage index is in range"));
	if (message === null || heldBySlowCommand(lines, index, message.from, subagentLookup)) return null;
	for (let next = index + 1; next < lines.length; next++)
	{
		const line = lines[next];
		if (line?.type !== "assistant") continue;
		const content = line.message?.content;
		return Array.isArray(content) && content[0]?.type === "tool_use" ? message : null;
	}
	return null;
}

/** Each subagent an Agent call in this transcript launched, by agent id and by any name it was spawned under, to its description. */
function launchedAgentDescriptions(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): ReadonlyMap<string, string>
{
	const descriptions = new Map<string, string>();
	for (const line of lines)
	{
		if (line.type !== "assistant" || !Array.isArray(line.message?.content)) continue;
		for (const block of line.message.content)
		{
			if (block.type !== "tool_use" || (block.name !== "Agent" && block.name !== "Task")) continue;
			const description: unknown = block.input["description"];
			if (typeof description !== "string" || description === "") continue;
			const meta = toolResultMap.get(block.id)?.resultMeta;
			if (meta?.agentId !== undefined) descriptions.set(meta.agentId, description);
			const inputName: unknown = block.input["name"];
			const name = meta?.agentName ?? (typeof inputName === "string" && inputName !== "" ? inputName : undefined);
			if (name !== undefined) descriptions.set(name, description);
		}
	}
	return descriptions;
}

/** Upstream `mj`: completed, non-error ReportFindings calls that are reviews rather than fix reports, in order. */
function settledReviewIds(lines: readonly SessionLine[], toolResultMap: ReadonlyMap<string, ToolResultInfo>): string[]
{
	const ids: string[] = [];
	for (const line of lines)
	{
		if (line.type !== "assistant" || !Array.isArray(line.message?.content)) continue;
		for (const block of line.message.content)
		{
			if (block.type !== "tool_use" || block.name !== "ReportFindings") continue;
			const result = toolResultMap.get(block.id);
			if (result !== undefined && !result.isError && !hasFindingOutcomes(block.input)) ids.push(block.id);
		}
	}
	return ids;
}

function transcriptToolUseIds(lines: readonly SessionLine[]): Set<string>
{
	const ids = new Set<string>();
	for (const line of lines)
	{
		if (line.type !== "assistant" || !Array.isArray(line.message?.content)) continue;
		for (const block of line.message.content) if (block.type === "tool_use") ids.add(block.id);
	}
	return ids;
}

/**
 * Completed notifications upstream never draws, all queued mid-turn: a
 * background Agent settles on its own "Ran agent" row, and a task launched in
 * this transcript was already dropped when it started beside its own launch.
 * One that opens a turn as a user record still draws (an agent's as its
 * completion row).
 */
function settledCompletionIndices(lines: readonly SessionLine[]): number[]
{
	let launches: Set<string> | null = null;
	return lines.flatMap((line, index) =>
	{
		const notification = taskNotificationOf(line);
		if (notification?.status !== "completed" || line.type !== "attachment") return [];
		if (notification.agent) return [index];
		if (notification.toolUseId === null) return [];
		launches ??= transcriptToolUseIds(lines);
		return launches.has(notification.toolUseId) ? [index] : [];
	});
}

/**
 * Completed background Agents upstream draws above their own launch, keyed by
 * the launching line's index: a user-record completion whose agent sent no
 * hand-back between its launch and the notification (79a0ad58:153). Upstream
 * shows the task as started there and completes that row in place; after a
 * hand-back (5f402159:2172) it drops the started row and draws the completion
 * where the notification arrived.
 */
function hoistedAgentCompletions(lines: readonly SessionLine[]): Map<
	number,
	{
		index: number;
		completion: TaskNotification;
	}
>
{
	const hoisted = new Map<
		number,
		{
			index: number;
			completion: TaskNotification;
		}
	>();
	let launches: Map<string, number> | null = null;
	for (const [index, line] of lines.entries())
	{
		const completion = agentCompletionOf(line);
		if (completion?.toolUseId == null) continue;
		launches ??= new Map(
			lines.flatMap((candidate, candidateIndex) =>
				candidate.type === "assistant" && Array.isArray(candidate.message?.content)
					? candidate.message.content.flatMap((block) =>
							block.type === "tool_use" ? [[block.id, candidateIndex] as const] : [],
						)
					: [],
			),
		);
		const launch = launches.get(completion.toolUseId);
		if (launch === undefined || launch > index) continue;
		const handedBack = lines
			.slice(launch + 1, index)
			.some((between) => agentMessageOf(between)?.from === completion.taskId);
		if (!handedBack)
			hoisted.set(
				launch,
				{
					index,
					completion,
				},
			);
	}
	return hoisted;
}

/** The description a user line's plain-text "Background agent ... was stopped" notice names. */
function stoppedAgentNoticeOf(line: SessionLine): string | null
{
	return line.type === "user" ? stoppedAgentDescription(getUserContentText(line)) : null;
}

/**
 * The record index of the status row a stopped-agent notice draws just before
 * its own bubble, between the two so each keeps its own transcript row.
 */
function stoppedStatusIndex(line: SessionLine): number
{
	return line.lineIndex - 0.5;
}

/** How a background launch ended when it did not complete, keyed by the launching tool_use id. */
type BackgroundOutcome = "failed" | "stopped";

interface BackgroundOutcomes
{
	byLaunch: ReadonlyMap<string, BackgroundOutcome>;
	/** The notification that settled each launch, whose summary a Workflow row's status tooltip shows. */
	notificationByLaunch: ReadonlyMap<string, TaskNotification>;
	/** The launch each successful TaskStop ended, keyed by the TaskStop's tool_use id. */
	stoppedBy: ReadonlyMap<string, StoppedLaunch>;
}

/** A background launch that a TaskStop ended before any notification settled it. */
interface StoppedLaunch
{
	/** The launching call's tool_use id. */
	launchId: string;
	taskId: string;
	/** The launching call's description, which upstream's stopped step shows. */
	description: string;
}

const BackgroundOutcomeContext = createContext<BackgroundOutcomes>(
	{
		byLaunch: new Map(),
		notificationByLaunch: new Map(),
		stoppedBy: new Map(),
	},
);

/** The tool_use id the session's permission prompt waits on, if any. */
const PermissionWaitContext = createContext<string | null>(null);
/** The calls queued behind the head approval, drawn in the cluster's "Also waiting" list instead of their own rows. */
const QueuedCallIdsContext = createContext<ReadonlySet<string>>(EMPTY_QUEUED_IDS);
/**
 * The live turn's trailing tool call, which may still join a group, so a lone row keeps its
 * screenshots in the row rather than hoisting them into a card that would move (upstream `holdImages`).
 */
const HeldImagesCallContext = createContext<string | null>(null);

const BACKGROUND_LAUNCH_ID = /running in background with ID: (\S+?)\.?(?:\s|$)/;
/** A Workflow launch result names its task: `Workflow launched in background. Task ID: w1x6xh5i3`. */
const WORKFLOW_LAUNCH_ID = /^Workflow launched in background\. Task ID: (\S+)/;
const TASK_STOPPERS = new Set(["TaskStop", "KillShell"]);

/** The background task id a `run_in_background` Bash call's or a Workflow call's result reports. */
function backgroundLaunchTaskId(block: ToolUseBlock, toolResultMap: ReadonlyMap<string, ToolResultInfo>): string | null
{
	const pattern =
		block.name === "Workflow"
			? WORKFLOW_LAUNCH_ID
			: block.name === "Bash" && block.input["run_in_background"] === true
				? BACKGROUND_LAUNCH_ID
				: null;
	if (pattern === null) return null;
	const info = toolResultMap.get(block.id);
	if (info === undefined || info.isError) return null;
	return pattern.exec(info.result)?.[1] ?? null;
}

/** The task id a successful TaskStop (or older KillShell) call stopped. */
function stoppedTaskId(block: ToolUseBlock, toolResultMap: ReadonlyMap<string, ToolResultInfo>): string | null
{
	if (!TASK_STOPPERS.has(block.name)) return null;
	const info = toolResultMap.get(block.id);
	if (info === undefined || info.isError) return null;
	const taskId = block.input["task_id"] ?? block.input["shell_id"];
	return typeof taskId === "string" ? taskId : null;
}

/** Upstream `we`: a workflow notification's summary less its `Workflow "…" failed:` prefix, capitalized. */
function workflowNotificationSummary(notification: TaskNotification | undefined): string | undefined
{
	return notification === undefined ? undefined : workflowSummary(notification.summary, notification.description);
}

/**
 * The failed or stopped outcome each `<task-notification>` reports for the call
 * that launched it, so upstream's launch row can carry the status. A launch no
 * notification settles is stopped by the TaskStop that ended it, which upstream
 * also folds into that TaskStop's group as a stopped background task. `endedRuns` holds the workflow
 * runs of a session no longer running, whose unfinished ones are stopped as the Background tasks pane shows them.
 */
function backgroundLaunchOutcomes(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
	endedRuns: ReadonlyMap<string, SessionWorkflowRun> | null,
): BackgroundOutcomes
{
	const byLaunch = new Map<string, BackgroundOutcome>();
	const notificationByLaunch = new Map<string, TaskNotification>();
	const notified = new Set<string>();
	const workflowLaunches: string[] = [];
	const launchByTaskId = new Map<
		string,
		{
			id: string;
			description: string;
		}
	>();
	const stops:
	{
		stopId: string;
		taskId: string;
	}[] = [];
	for (const line of lines)
	{
		const notification = taskNotificationOf(line);
		if (notification !== null && notification.toolUseId !== null)
		{
			notified.add(notification.toolUseId);
			notificationByLaunch.set(notification.toolUseId, notification);
			if (notification.status !== "completed") byLaunch.set(notification.toolUseId, notification.status);
		}
		const content = line.type === "assistant" ? line.message?.content : undefined;
		if (!Array.isArray(content)) continue;
		for (const block of content)
		{
			if (block.type !== "tool_use") continue;
			const launched = backgroundLaunchTaskId(block, toolResultMap);
			if (launched !== null)
			{
				if (block.name === "Workflow") workflowLaunches.push(block.id);
				const description = block.input["description"];
				launchByTaskId.set(
					launched,
					{
						id: block.id,
						description: typeof description === "string" ? description : "",
					},
				);
			}
			const stopped = stoppedTaskId(block, toolResultMap);
			if (stopped !== null)
				stops.push(
					{
						stopId: block.id,
						taskId: stopped,
					},
				);
		}
	}
	const stoppedBy = new Map<string, StoppedLaunch>();
	for (const {stopId, taskId} of stops)
	{
		const launch = launchByTaskId.get(taskId);
		if (launch === undefined || notified.has(launch.id)) continue;
		byLaunch.set(launch.id, "stopped");
		stoppedBy.set(
			stopId,
			{
				launchId: launch.id,
				taskId,
				description: launch.description,
			},
		);
	}
	if (endedRuns !== null)
	{
		for (const id of workflowLaunches)
		{
			if (!notified.has(id) && (endedRuns.get(id)?.status ?? "running") === "running")
				byLaunch.set(id, "stopped");
		}
	}
	return {
		byLaunch,
		notificationByLaunch,
		stoppedBy,
	};
}

function failedLaunchIds({byLaunch}: BackgroundOutcomes): ReadonlySet<string>
{
	const ids = new Set<string>();
	for (const [id, outcome] of byLaunch) if (outcome === "failed") ids.add(id);
	return ids;
}

/**
 * The stopped background tasks the group's TaskStop calls ended, as upstream folds them in: with no
 * task type, so even a stopped Bash launch reads "finished a background task (1 stopped)".
 */
function stopCompletions(calls: readonly ClientToolCall[], {stoppedBy}: BackgroundOutcomes): BackgroundCompletionLike[]
{
	return calls.flatMap((call) =>
	{
		const launch = stoppedBy.get(call.id);
		return launch === undefined
			? []
			: [
					{
						kind: "task",
						status: "stopped",
						toolUseId: launch.launchId,
					},
				];
	});
}

/**
 * Upstream's stopped task step after the TaskStop that ended an unnotified launch: an event with
 * no task type, so it reads "Background task · {description}" then "Stopped".
 */
function StoppedLaunchStep({launch}: {launch: StoppedLaunch})
{
	return (
		<BackgroundNoticeRow
			notice={
			{
				notification:
				{
					taskId: launch.taskId,
					toolUseId: launch.launchId,
					status: "stopped",
					agent: false,
					taskType: null,
					description: launch.description,
					summary: launch.description,
					durationMs: null,
				},
			}}
		/>
	);
}

/**
 * Upstream's lone in-group task step (`sF` → `EH`): the "Background {noun} {status}" clause in
 * secondary ink, the description (plus a failed task's `": {reason}"`) in primary, "took
 * {elapsed}" when the duration is known, then a danger "Failed" or secondary "Stopped". A summary
 * that quoted no description reads as one "{clause} · {summary}" label. Where Background tasks
 * can open and no artifact link is drawn, the step is a button that opens the pane on its task.
 */
function BackgroundNoticeRow({
	notice,
}: {
	notice: Pick<BackgroundNotice, "notification"> &
	{
		lineIndex?: number;
	};
})
{
	const {notification} = notice;
	const {status, description, summary, taskType, taskId, durationMs} = notification;
	const opener = useBackgroundTasksOpener();
	const segments = taskDescriptionSegments(description, taskType);
	const clause = backgroundTaskClause(noticeKind(notification), status);
	const summaryOnly = description === summary;
	const reason =
		segments === undefined
			? taskFailureReason(
					{
						status,
						summary,
						description,
					},
				)
			: undefined;
	const detail =
		segments === undefined
			? reason === undefined
				? description
				: `${description}: ${reason}`
			: plainSegmentsText(segments);
	// Upstream's `Pme` refuses links on a step whose text holds invisible characters; it then draws the plain text.
	const links = stepDescriptionSegments(description, taskType);
	const navigates = opener !== null && links === undefined;
	const underline = navigates ? ` ${AGENT_META_UNDERLINE}` : "";
	const label = `${clause} · ${summary}`;
	// Upstream's row title stands in for a native tooltip: the subject when the meta is cut, else the whole label.
	const rowTitle =
	{
		"data-cds-row-title": summaryOnly ? label : detail,
		"data-cds-row-title-when-cut": summaryOnly ? "label" : "subject",
	};
	const rowCut = useRowCut(true, summaryOnly ? label : detail);
	const children = (
		<>
			{summaryOnly ? (
				<span ref={rowCut} dir="auto" className={`min-w-0 truncate text-secondary${underline}`}>
					{label}
				</span>
			) : (
				<>
					<span dir="auto" className="shrink-0 text-secondary">
						{clause}
					</span>
					{description !== "" && (
						<span
							ref={rowCut}
							data-cds-row-subject=""
							className={`truncate min-w-0 text-primary${underline}`}
						>
							{links === undefined ? (
								<bdi>{detail}</bdi>
							) : (
								// Upstream's `Ime` subject slot: the artifact link segments in an untitled bdi.
								<bdi>
									<TaskDescriptionLinks segments={links} />
								</bdi>
							)}
						</span>
					)}
				</>
			)}
			{durationMs !== null && (
				<span className="inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-secondary tabular-nums">
					took {formatElapsed(Math.round(durationMs / 1000))}
				</span>
			)}
			{status === "failed" && <span className="shrink-0 text-danger">Failed</span>}
			{status === "stopped" && <span className="shrink-0 text-secondary">Stopped</span>}
		</>
	);
	const state = status === "completed" ? "done" : status;
	// Upstream's TurnStatusStep: the step fills the cell and its row is an inset w-stretch button in the row radius.
	if (navigates)
	{
		return (
			<div
				data-cds="TurnStatusStep"
				data-transcript-step-navigates=""
				data-state={state}
				className="flex w-full min-w-0 flex-col"
			>
				<button
					type="button"
					data-record-index={notice.lineIndex}
					data-background-notice=""
					{...rowTitle}
					className={`group/tool flex min-w-0 items-center gap-1.5 text-body text-start cursor-pointer ${TURN_STATUS_ROW_GEOMETRY} py-0 ${TURN_STATUS_STEP_ROW_FOCUS}`}
					onClick={() =>
					{
						opener.open(
							taskId === null
								?
									{
										finished: true,
									}
								:
									{
										taskId,
										finished: true,
									},
						);
					}}
				>
					{children}
				</button>
			</div>
		);
	}
	return (
		<div data-cds="TurnStatusStep" data-state={state} className="flex w-full min-w-0 flex-col">
			<div
				data-record-index={notice.lineIndex}
				data-background-notice=""
				{...rowTitle}
				className="flex min-w-0 items-center gap-1.5 text-body"
			>
				{children}
			</div>
		</div>
	);
}

/**
 * Upstream's `nz` group step for two or more task notices at one position: one sub-row whose
 * `bdi` label reads "1 background command completed, 1 failed", failed parts in danger ink.
 */
function BackgroundNoticeStep({notices}: {notices: readonly BackgroundNotice[]})
{
	const parts = backgroundNoticeSummary(notices.map((notice) => taskEvent(notice.notification)));
	return (
		<div
			data-record-index={notices[0]?.lineIndex}
			data-background-notice=""
			className="flex min-w-0 items-center gap-1.5 text-body"
		>
			<bdi title={parts.map((part) => part.text).join(", ")} className="min-w-0 truncate text-ink-muted">
				<NoticeParts parts={parts} />
			</bdi>
		</div>
	);
}

const NO_CALL_LINES: ReadonlyMap<string, number> = new Map();
const NO_TASK_NOTICES: readonly BackgroundNotice[] = [];

/**
 * Splits notices into `steps.length + 1` runs: run `i` draws before step `i` (the notices recorded before it and
 * after the step before), the last after every step. A step with no known record index takes none.
 */
function noticesByStep(
	notices: readonly BackgroundNotice[],
	stepLines: readonly (number | undefined)[],
): BackgroundNotice[][]
{
	const runs: BackgroundNotice[][] = stepLines.map(() => []);
	const tail: BackgroundNotice[] = [];
	for (const notice of notices)
	{
		const step = stepLines.findIndex((line) => line !== undefined && notice.lineIndex < line);
		(step === -1 ? tail : defined(runs[step], "step index is in range")).push(notice);
	}
	return [...runs, tail];
}

/** A lone notice keeps its own sub-row; a run of them draws one combined step. */
function BackgroundNoticeRun({notices}: {notices: readonly BackgroundNotice[]})
{
	const [first] = notices;
	if (first === undefined) return null;
	return notices.length === 1 ? <BackgroundNoticeRow notice={first} /> : <BackgroundNoticeStep notices={notices} />;
}

function splitNotices(notices: readonly FoldedNotice[]):
{
	taskNotices: BackgroundNotice[];
	leadingPeers: PeerNotice[];
	trailingPeers: PeerNotice[];
	hooks: HookNotice[];
	claudeNotices: ClaudeCodeNotice[];
}
{
	const taskNotices: BackgroundNotice[] = [];
	const leadingPeers: PeerNotice[] = [];
	const trailingPeers: PeerNotice[] = [];
	const hooks: HookNotice[] = [];
	const claudeNotices: ClaudeCodeNotice[] = [];
	for (const notice of notices)
	{
		if (notice.kind === "task") taskNotices.push(notice);
		else if (notice.kind === "hook") hooks.push(notice);
		else if (notice.kind === "claude-notice") claudeNotices.push(notice);
		else (notice.leads ? leadingPeers : trailingPeers).push(notice);
	}
	return {
		taskNotices,
		leadingPeers,
		trailingPeers,
		hooks,
		claudeNotices,
	};
}

function FoldedNoticeRow({notice}: {notice: FoldedNotice})
{
	switch (notice.kind)
	{
		case "task":
			return <BackgroundNoticeRow notice={notice} />;
		case "peer":
			return <PeerMessageRow message={notice.message} sentAt={notice.sentAt} />;
		case "hook":
			return <StopHookMarker line={notice.line} />;
		case "claude-notice":
			return <ClaudeCodeNoticeSteps notice={notice} />;
		default:
			return assertNever(notice);
	}
}

/**
 * Upstream's task-event row: a plain 20px status line in secondary ink with
 * no disclosure, "Background task stopped · <description>", an agent's
 * "<done description> · took 27s", or one "N background commands completed" summary.
 */
function TaskEventRunRow({
	events,
	footer,
	recordIndex,
}: {
	events: readonly TaskEvent[];
	footer: React.ReactNode;
	/** The transcript line the row draws, when it draws delivered notifications. */
	recordIndex?: number;
})
{
	return (
		<div
			data-task-event-row=""
			data-record-index={recordIndex}
			className="group/msg flex flex-col w-full pb-[var(--chat-turn-gap)] [&>[data-assistant-span-footer]]:mt-[5px]"
		>
			<TaskEventRunStatus events={events} />
			{footer}
		</div>
	);
}

/**
 * The muted system line an Artifact watch's end, or its failure to arm, draws in place of its raw
 * `<task-notification>`, named by the record's `queueOrigin.displayName` (which arrives already quoted).
 */
function ArtifactWatchNoticeRow({
	notice: {displayName, state},
	footer,
	recordIndex,
}: {
	notice: NonNullable<MessageSessionLine["artifactWatchNotice"]>;
	footer: React.ReactNode;
	recordIndex: number;
})
{
	return (
		<div
			data-record-index={recordIndex}
			className="group/msg flex flex-col w-full pb-[var(--chat-turn-gap)] [&>[data-assistant-span-footer]]:mt-[5px]"
		>
			<TurnStatusFrame leading={false}>
				<div data-turn-status="" data-find-omitted="" className={TURN_STATUS_CLASS}>
					<span data-artifact-watch-notice={state} className="text-body text-secondary min-w-0 truncate">
						{artifactWatchNoticeLeads[state]} {displayName}
					</span>
				</div>
			</TurnStatusFrame>
			{footer}
		</div>
	);
}

type ContextRefresh = NonNullable<
	Extract<
		SessionLine,
		{
			type: "attachment";
		}
	>["contextRefresh"]
>;

/** "Instructions re-read after the conversation was compacted", or without the reason when it is unknown. */
function contextRefreshText({subject, reason}: ContextRefresh): string
{
	const lead = contextRefreshSubjectLabels[subject];
	const phrase = reason === undefined ? undefined : contextRefreshReasonLabel(reason);
	return phrase === undefined ? lead : `${lead} ${phrase}`;
}

/** The muted meta line a re-announced instructions / session_context attachment draws outside Verbose. */
function ContextRefreshRow({
	refresh,
	footer,
	recordIndex,
}: {
	refresh: ContextRefresh;
	footer: React.ReactNode;
	recordIndex: number;
})
{
	return (
		<div
			data-record-index={recordIndex}
			className="group/msg flex flex-col w-full pb-[var(--chat-turn-gap)] [&>[data-assistant-span-footer]]:mt-[5px]"
		>
			<TurnStatusFrame leading={false}>
				<div data-turn-status="" data-find-omitted="" className={TURN_STATUS_CLASS}>
					<span data-context-refresh="" className="text-body text-secondary min-w-0 truncate">
						{contextRefreshText(refresh)}
					</span>
				</div>
			</TurnStatusFrame>
			{footer}
		</div>
	);
}

function TaskEventRunStatus({events}: {events: readonly TaskEvent[]})
{
	return (
		<TurnStatusFrame leading={false}>
			<div data-turn-status="" data-find-omitted="" className={TURN_STATUS_CLASS}>
				<TaskEventRun events={events} />
			</div>
		</TurnStatusFrame>
	);
}

/**
 * The task events each slot of undelivered `<task-notification>`s draws, keyed by the slot's
 * first index in `lines`. Upstream draws one alone as its own row and two or more in a row as one
 * summary row; only a line that renders ends the run. A task launched in this transcript already
 * settles on its own launch row.
 */
function undeliveredTaskRows(
	lines: readonly SessionLine[],
	renders: (index: number) => boolean,
): Map<number, TaskEvent[]>
{
	const rows = new Map<number, TaskEvent[]>();
	let launches: Set<string> | null = null;
	let slot: Array<
	{
		index: number;
		notification: TaskNotification;
	}> = [];
	const flush = () =>
	{
		const [first] = slot;
		if (first !== undefined)
		{
			rows.set(
				first.index,
				slot.map(({notification}) => taskEvent(notification)),
			);
		}
		slot = [];
	};
	for (const [index, line] of lines.entries())
	{
		if (line.type !== "queued-task-notification")
		{
			if (renders(index)) flush();
			continue;
		}
		const notification = parseTaskNotification(line.content);
		if (notification === null) continue;
		launches ??= transcriptToolUseIds(lines);
		if (notification.toolUseId !== null && launches.has(notification.toolUseId)) continue;
		slot.push(
			{
				index,
				notification,
			},
		);
	}
	flush();
	return rows;
}

function taskEvent(notification: TaskNotification): TaskEvent
{
	const event: TaskEvent =
	{
		taskId: notification.taskId,
		status: notification.status,
		kind: noticeKind(notification),
		description: notification.description,
		durationMs: notification.durationMs,
		taskType: notification.taskType,
	};
	if (notification.summary !== "") event.summary = notification.summary;
	return event;
}

/** A completed background Agent's "<done description> · took Ns" task-event row. */
function AgentCompletionRow({completion, footer}: {completion: TaskNotification; footer: React.ReactNode})
{
	return (
		<TaskEventRunRow
			events={[
				{
					...taskEvent(completion),
					phrase: pastTense(completion.description),
				},
			]}
			footer={footer}
		/>
	);
}

type NoticeSegment =
	|
	  {
			kind: "run";
			lineIndex: number;
			events: TaskEvent[];
	  }
	|
	  {
			kind: "notice";
			lineIndex: number;
			notice: PeerNotice | HookNotice | ClaudeCodeNotice;
	  };

/** Each maximal run of consecutive task notices becomes one segment; peer and hook notices keep their own. */
function noticeSegments(notices: readonly FoldedNotice[]): NoticeSegment[]
{
	const segments: NoticeSegment[] = [];
	for (const notice of notices)
	{
		const last = segments.at(-1);
		if (notice.kind !== "task")
			segments.push(
				{
					kind: "notice",
					lineIndex: notice.lineIndex,
					notice,
				},
			);
		else if (last?.kind === "run") last.events.push(taskEvent(notice.notification));
		else
			segments.push(
				{
					kind: "run",
					lineIndex: notice.lineIndex,
					events: [taskEvent(notice.notification)],
				},
			);
	}
	return segments;
}

/**
 * Notifications with no tool group to join. As upstream draws a top-level run of task events,
 * each run of task notices is one task-event row: a single row, or one summary row.
 */
function BackgroundNoticeRows({notices, footer}: {notices: readonly FoldedNotice[]; footer?: React.ReactNode})
{
	const segments = noticeSegments(notices);
	const [only] = segments;
	if (segments.length === 1 && only?.kind === "run")
		return <TaskEventRunRow events={only.events} footer={footer} recordIndex={only.lineIndex} />;
	return (
		<div className={`flex flex-col w-full gap-[var(--chat-item-gap)] ${TURN_GAP_CLASS}`}>
			{segments.map((segment) =>
				segment.kind === "run" ? (
					<div key={segment.lineIndex} data-task-event-row="" data-record-index={segment.lineIndex}>
						<TaskEventRunStatus events={segment.events} />
					</div>
				) : (
					<FoldedNoticeRow key={segment.lineIndex} notice={segment.notice} />
				),
			)}
			{footer}
		</div>
	);
}

/**
 * The session metadata upstream claude.ai/code folds into one collapsed
 * "Initialized session" disclosure at the head of a transcript. Only the
 * leading run folds -- a worktree switch mid-session is news, not setup.
 */
const SESSION_INIT_LINE_TYPES = new Set(["agent-name", "agent-color", "permission-mode", "worktree"]);

/**
 * Upstream's collapsed transcript marker row: a bare disclosure button with a
 * truncating primary label and a secondary chevron.
 */
function MarkerDisclosureButton({
	label,
	expanded,
	bodyId,
	onToggle,
}: {
	label: string;
	expanded: boolean;
	bodyId: string;
	onToggle: () => void;
})
{
	return (
		<button
			type="button"
			aria-expanded={expanded}
			aria-controls={expanded ? bodyId : undefined}
			onClick={onToggle}
			className="flex self-start max-w-full items-center gap-g2 text-left outline-none hide-focus-ring focus-visible:ring-focus rounded-r3"
		>
			<span className="text-body min-w-0 truncate text-primary">{label}</span>
			<span className="shrink-0 text-secondary">
				<ChevronIcon expanded={expanded} size={14} />
			</span>
		</button>
	);
}

/**
 * A transcript whose first records carry another session's id was carried
 * over from an earlier session, which upstream heads "Resumed session".
 */
function isResumedTranscript(lines: SessionLine[], renderProps: LineRenderProps): boolean
{
	if (renderProps.isSubagentSession) return false;
	const first = lines.find((line) => "sessionId" in line && line.sessionId !== undefined);
	return first !== undefined && "sessionId" in first && first.sessionId !== renderProps.sessionId;
}

/** Upstream's session head marker, holding the individual metadata banners as its body. */
function SessionInitEntry({
	lines,
	indices,
	resumed,
	...renderProps
}: LineRenderProps &
{
	lines: SessionLine[];
	indices: number[];
	resumed: boolean;
})
{
	const [expanded, setExpanded] = useState(false);
	const bodyId = useId();

	return (
		<div className={`flex flex-col w-full ${TURN_GAP_CLASS}`}>
			<MarkerDisclosureButton
				label={resumed ? "Resumed session" : "Initialized session"}
				expanded={expanded}
				bodyId={bodyId}
				onToggle={() =>
				{
					setExpanded(!expanded);
				}}
			/>
			{expanded && (
				<div id={bodyId} className="flow-root">
					<div className="flex flex-col pt-p6">
						{indices.map((index) => (
							<LineEntry
								key={`line-${index}`}
								line={defined(lines[index], "initialization group index is in range")}
								nextLine={lines[index + 1]}
								{...renderProps}
							/>
						))}
					</div>
				</div>
			)}
		</div>
	);
}

const BANNER_LINE_TYPES = new Set([
	"agent-name",
	"agent-color",
	"permission-mode",
	"artifact-link",
	"artifact-watch",
	"continued-in",
	"derived-from",
	"background-launch",
	"attachment",
	"system",
	"worktree",
]);

/**
 * Text, or narration (Claude Code's user-facing prose in a thinking block), that
 * draws as assistant prose. Upstream closes a tool run at either.
 */
function isAssistantProseBlock(block: SessionContentBlock): boolean
{
	if (block.type === "text") return typeof block.text === "string" && block.text.trim() !== "";
	return narrationProse(block) !== null;
}

/**
 * How a line holding a lone chapter tool call draws (see `chapterDisposition`), else null. CLI
 * JSONL writes one content block per record, so a chapter call sharing a line with other blocks
 * keeps the ordinary tool row.
 */
function chapterLineDisposition(
	line: SessionLine,
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): ChapterDisposition | null
{
	if (line.type !== "assistant") return null;
	const content = line.message?.content;
	if (!Array.isArray(content) || content.length !== 1) return null;
	const [block] = content;
	if (block?.type !== "tool_use" || !isChapterTool(block.name)) return null;
	return chapterDisposition(block, toolResultMap.get(block.id));
}

function toolBucketOf(block: ToolUseBlock, toolResultMap: ReadonlyMap<string, ToolResultInfo>): ToolBucket
{
	const info = toolResultMap.get(block.id);
	return toolBucket(
		{
			name: block.name,
			input: block.input,
			result: info?.result,
			isError: info?.isError,
			pending: info === undefined,
		},
	);
}

/**
 * A tool-only line that may join a tool run. A standalone call (upstream's `toolBucket`) is
 * always its own run, so its line never groups and draws as a lone row or card.
 */
function isGroupableToolOnlyAssistantLine(
	line: SessionLine,
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): boolean
{
	const buckets = toolOnlyBuckets(line, toolResultMap);
	return buckets?.every((bucket) => bucket === "default") === true;
}

/** A tool-only line holding a standalone call, which draws as its own row and never joins a run. */
function isStandaloneToolOnlyAssistantLine(
	line: SessionLine,
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): boolean
{
	return toolOnlyBuckets(line, toolResultMap)?.includes("standalone") === true;
}

/** The bucket of each call on a line of only tool calls and hidden blocks (empty thinking among them), else null. */
function toolOnlyBuckets(line: SessionLine, toolResultMap: ReadonlyMap<string, ToolResultInfo>): ToolBucket[] | null
{
	if (line.type !== "assistant" || line.stopReason === "refusal" || line.stopReason === "prompt_injection_risk")
	{
		return null;
	}
	const content = line.message?.content;
	if (!Array.isArray(content) || content.length === 0) return null;
	// Upstream lifts a chapter out of its run (`g=null`), and a failed one draws as a lone row.
	const chapter = chapterLineDisposition(line, toolResultMap);
	if (chapter !== null) return chapter.kind === "failedTool" ? ["standalone"] : null;
	const buckets: ToolBucket[] = [];
	for (const b of content)
	{
		if (b.type === "tool_use") buckets.push(toolBucketOf(b, toolResultMap));
		else if (
			!((b.type === "text" && !isAssistantProseBlock(b)) || (b.type === "thinking" && b.thinking.trim() === ""))
		)
			return null;
	}
	return buckets;
}

/** An assistant line drawn as prose alone: visible text and no tool calls. */
function isProseOnlyAssistantLine(line: SessionLine): boolean
{
	if (line.type !== "assistant" || transcriptRowKind(line) !== "assistant_text") return false;
	const content = line.message?.content;
	return !Array.isArray(content) || content.every((b) => b.type !== "tool_use");
}

/** An assistant line drawn as prominent cards alone (an AskUserQuestion card or receipt): no prose, no rows. */
function isProminentOnlyAssistantLine(line: SessionLine, toolResultMap: ReadonlyMap<string, ToolResultInfo>): boolean
{
	return (
		line.type === "assistant" &&
		transcriptRowKind(line) === "assistant_tool" &&
		backgroundToolNames([line], toolResultMap).length === 0
	);
}

/** The names of the calls ToolCallSection draws as rows rather than prominent cards. */
function backgroundToolNames(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): string[]
{
	return lines.flatMap((line) =>
	{
		const content = line.type === "assistant" ? line.message?.content : undefined;
		if (!Array.isArray(content)) return [];
		return content.flatMap((b) =>
			b.type === "tool_use" &&
			!isProminentCall(
				{
					...toolResultMap.get(b.id),
					name: b.name,
					input: b.input,
				},
			)
				? [b.name]
				: [],
		);
	});
}

/** Whether ToolCallSection, given its row calls and notices, draws a TurnStatus first. */
function toolSectionOpensWithStatus(background: readonly string[], noticeCount: number): boolean
{
	if (background.length === 0 && noticeCount === 0) return false;
	// A lone Agent row navigates rather than disclosing a status.
	if (background.length === 1 && noticeCount === 0) return background[0] !== "Agent";
	return true;
}

function isToolResultOnlyUserLine(line: SessionLine): boolean
{
	if (line.type !== "user") return false;
	const content = line.message?.content;
	if (!Array.isArray(content) || content.length === 0) return false;
	return content.every((b) => b.type === "tool_result");
}

/** Upstream claude.ai/code's `data-perf-row` value on each `[data-testid=transcript-row]`. */
type TranscriptRowKind =
	| "human"
	| "assistant_text"
	| "assistant_tool"
	| "assistant_thinking"
	| "assistant_other"
	| "assistant"
	| "marker";

/** The upstream row type for a single line drawn as its own transcript row. */
function transcriptRowKind(line: SessionLine): TranscriptRowKind
{
	if (line.type === "user") return "human";
	if (isHookSystemMessageLine(line)) return "assistant_text";
	if (line.type !== "assistant") return "marker";
	const content = line.message?.content;
	if (!Array.isArray(content))
		return typeof content === "string" && content.trim() !== "" ? "assistant_text" : "assistant";
	if (content.some(isAssistantProseBlock)) return "assistant_text";
	if (content.some((b) => b.type === "tool_use")) return "assistant_tool";
	if (content.some((b) => b.type === "thinking")) return "assistant_thinking";
	return "assistant";
}

interface SessionListEntry
{
	key: string;
	startRecordIndex: number;
	endRecordIndex: number;
	/** A user prompt, a stop for ⌥⌘↑ / ⌥⌘↓. */
	isPrompt: boolean;
	/** A bash-mode prompt (`!cmd`): a stop, but no prompt to upstream `sm` (its `em` leaves bash out). */
	bashPrompt?: true;
	/** A typed prompt's tail-clipped, masked text for the sticky prompt bubble (upstream `qw`/`Jw`). */
	stickyText?: string;
	/** A prompt of the user's own, which the Focus view can pin while its turn is read. */
	pinnedPrompt?: PinnedPrompt;
	kind: TranscriptRowKind;
	assistantSpan?: AssistantDisplaySpan | undefined;
	/**
	 * The first rendered row of the reply to an ordinary prompt. Upstream opens
	 * that reply 6px below the prompt's action row with a margin inside the
	 * reply's own transcript row, in place of the prompt's turn gap.
	 */
	opensReply: boolean;
	/** A Focus work row's folded entries, by key. In-app Find passes over their prose like any tool body. */
	focusFold?: readonly string[];
	/** What the turn this row ends has left in git so far, in the Focus view, while its work has no work row. */
	focusArrivals?: readonly FocusArrival[];
	/** A prompt waiting in the CLI's queue, which no turn has read yet. */
	queued?: true;
	/** A prompt's or reply's own words, which size the row until it is measured. */
	text?: string;
	element: React.ReactNode;
}

interface PinnedPrompt
{
	/** What the pinned copy shows; null when the prompt is blank. Read only in Focus, so no other view pays for it. */
	readContent: () => PinnedPromptContent | null;
	/** A `!` command opens a turn once it has output, if Claude had finished; a prompt sent mid-turn never does. */
	opensTurn: "always" | "afterReply" | "never";
}

/** A row under construction, before its rendered neighbours are known. */
interface PendingSessionListEntry extends Omit<SessionListEntry, "endRecordIndex" | "opensReply">
{
	/** The assistant line a reply row starts with. */
	replyHead?: SessionLine;
	/** An ordinary prompt row, rendered once it is known whether its reply follows it. */
	prompt?:
	{
		line: SessionLine;
		render: (
			precedesReply: boolean,
			precedesStatus?: OpeningStatus | null,
			precedesPrompt?: boolean,
		) => React.ReactNode;
	};
	/** A prose or question-card row, rendered once it is known whether a status in its span follows it. */
	leadsStatus?:
	{
		render: (precedesStatus: OpeningStatus) => React.ReactNode;
	};
	/** A row whose first drawn block is a TurnStatus disclosure, or a plain status marker. */
	opensWithStatus?: OpeningStatus;
}

/**
 * What a row opens with: a tool status, which upstream outsets 4px into the
 * prose gap above it, or a plain marker (a compaction, a task event), which it
 * does not.
 */
type OpeningStatus = "status" | "marker";

const PROMPT_KINDS: ReadonlySet<UserContentKind> = new Set(["text", "command", "bash"]);

function isPromptLine(line: SessionLine): boolean
{
	return line.type === "user" && PROMPT_KINDS.has(classifyUserContent(line));
}

const ORDINARY_PROMPT_KINDS: ReadonlySet<UserContentKind> = new Set(["text", "command"]);

/** A typed prompt or slash command drawn as the user's own bubble, not a bash, label or subagent row. */
function isOrdinaryPromptLine(line: SessionLine, renderProps: LineRenderProps): boolean
{
	return (
		line.type === "user" &&
		!renderProps.isSubagentSession &&
		line.isCompactSummary !== true &&
		ORDINARY_PROMPT_KINDS.has(classifyUserContent(line))
	);
}

/** The words a prompt or reply row draws; a row without any keeps its kind's flat height estimate. */
function rowTextEntry(line: SessionLine):
{
	text?: string;
}
{
	if (line.type !== "user" && line.type !== "assistant") return {};
	const text = (line.type === "user" ? typedCommandText(line) : null) ?? messageText(line);
	return text === ""
		? {}
		:
			{
				text,
			};
}

/** Upstream `qw`: only the user's own typed prompts with text are sticky prompt candidates, a slash command as typed. */
function stickyTextEntry(
	line: SessionLine,
	renderProps: LineRenderProps,
):
{
	stickyText?: string;
}
{
	if (line.type !== "user" || !isOrdinaryPromptLine(line, renderProps)) return {};
	const text = stickyPromptText(typedCommandText(line) ?? messageText(line));
	return text === null
		? {}
		:
			{
				stickyText: text,
			};
}

/** What the Focus view's pinned copy shows for an ordinary prompt: its words, or else its attachments. */
function pinnedContentOf(line: MessageSessionLine): PinnedPromptContent | null
{
	const command = typedCommandText(line);
	if (command !== null) return typedContent(command);
	const text = getUserContentText(line);
	const words = pinnedPromptContent(text);
	if (words !== null) return words;
	const content = line.message?.content;
	const images = Array.isArray(content)
		? content.flatMap((block) => (block.type === "image" ? [imageBlockSource(block)] : []))
		: [];
	return images.length === 0 && !hasDocumentBlock(line) && cleanPromptParts(text).files.length === 0
		? null
		:
			{
				kind: "attachments",
				images,
			};
}

function typedContent(typed: string): PinnedPromptContent | null
{
	const text = pinnedPromptText(typed);
	return text === null
		? null
		:
			{
				kind: "prose",
				pieces: [
					{
						kind: "text",
						text,
					},
				],
				pastes: null,
			};
}

/** Upstream c0b85942d `xa`/`Da`: the prompts the Focus view's pinned copy considers, and what it shows for each. */
function pinnedPromptEntry(
	line: SessionLine,
	nextLine: SessionLine | undefined,
	renderProps: LineRenderProps,
):
{
	pinnedPrompt?: PinnedPrompt;
}
{
	if (line.type !== "user") return {};
	if (isOrdinaryPromptLine(line, renderProps))
	{
		return {
			pinnedPrompt:
			{
				readContent: () => pinnedContentOf(line),
				opensTurn: line.absorbedPrompt === true ? "never" : "always",
			},
		};
	}
	if (classifyUserContent(line) !== "bash") return {};
	const {command, stdout} = extractBash(
		line,
		nextLine?.type === "user" && hasBashOutput(nextLine) ? nextLine : undefined,
	);
	return command === ""
		? {}
		:
			{
				pinnedPrompt:
				{
					readContent: () => typedContent(`! ${command}`),
					opensTurn: stdout === undefined ? "never" : "afterReply",
				},
			};
}

function pinnedPromptCandidates(entries: readonly SessionListEntry[], hasEarlier: boolean): PinnedPromptCandidate[]
{
	// Before any reply, a `!` command opens the session itself, unless what came before it is not loaded.
	let replied = !hasEarlier;
	return entries.flatMap(({key, kind, pinnedPrompt}, index): PinnedPromptCandidate[] =>
	{
		if (kind.startsWith("assistant")) replied = kind === "assistant_text";
		if (pinnedPrompt === undefined) return [];
		const {readContent, opensTurn} = pinnedPrompt;
		const candidate =
		{
			key,
			index,
			content: readContent(),
			opensTurn: opensTurn === "always" || (opensTurn === "afterReply" && replied),
		};
		if (opensTurn === "always") replied = false;
		return [candidate];
	});
}

/** Height of the sticky session header that covers the top of the scroller. */
function stickyHeaderInset(scroller: Element): number
{
	return scroller.querySelector("[data-transcript-sticky-header]")?.getBoundingClientRect().height ?? 0;
}

interface VirtualRange
{
	startIndex: number;
	endIndex: number;
}

export {ESTIMATED_TURN_HEIGHT_PIXELS} from "../lib/transcript-row-estimate";
export const TRANSCRIPT_OVERSCAN_PIXELS = 320;
export const INITIAL_MOUNTED_TURN_COUNT = 8;

/** The summed height of the entries before `index`; callers stay within 0..entries.length. */
function prefixHeightAt(prefixHeights: readonly number[], index: number): number
{
	return defined(prefixHeights[index], "prefix height index is in range");
}

function entryIndexAtOffset(prefixHeights: readonly number[], offset: number): number
{
	let lower = 0;
	let upper = prefixHeights.length - 1;
	while (lower < upper)
	{
		const middle = Math.floor((lower + upper + 1) / 2);
		if (prefixHeightAt(prefixHeights, middle) <= offset) lower = middle;
		else upper = middle - 1;
	}
	return Math.min(lower, prefixHeights.length - 2);
}

function rangeForViewport(prefixHeights: readonly number[], viewportStart: number, viewportEnd: number): VirtualRange
{
	const lastEntryIndex = prefixHeights.length - 2;
	if (lastEntryIndex < 0)
		return {
			startIndex: 0,
			endIndex: 0,
		};
	const startOffset = Math.max(0, viewportStart - TRANSCRIPT_OVERSCAN_PIXELS);
	const endOffset = viewportEnd + TRANSCRIPT_OVERSCAN_PIXELS;
	return {
		startIndex: entryIndexAtOffset(prefixHeights, startOffset),
		endIndex: Math.min(lastEntryIndex + 1, entryIndexAtOffset(prefixHeights, endOffset) + 1),
	};
}

/**
 * How many rows an earlier page put ahead of the window starting at `startIndex`: the
 * first committed row from there that survives into `next` gives the offset.
 */
function prependedRowCount(
	committed: readonly SessionListEntry[],
	next: readonly SessionListEntry[],
	startIndex: number,
): number
{
	const nextIndex = new Map(next.map((entry, index) => [entry.key, index]));
	for (let index = startIndex; index < committed.length; index++)
	{
		const moved = nextIndex.get(defined(committed[index], "committed index is in range").key);
		if (moved !== undefined) return moved - index;
	}
	return 0;
}

/** The reader's place: a painted row and its offset within the scroller's content. */
interface ScrollAnchor
{
	entryKey: string;
	contentTop: number;
}

/**
 * The feed's mounted rows, in order. They are the list's own children, so walk those rather than
 * selector-matching every descendant of every row: the scroll path asks several times per commit.
 */
function transcriptRows(list: Element): HTMLElement[]
{
	const rows: HTMLElement[] = [];
	for (const child of list.children)
	{
		if (child instanceof HTMLElement && child.hasAttribute("data-transcript-entry-index")) rows.push(child);
	}
	return rows;
}

function mountedRowFor(list: Element, entries: readonly SessionListEntry[], key: string): HTMLElement | undefined
{
	for (const row of transcriptRows(list))
	{
		if (entries[Number(row.dataset["transcriptEntryIndex"])]?.key === key) return row;
	}
	return undefined;
}

function firstPaintedRow(
	list: Element,
	scroller: Element,
	viewport:
	{
		top: number;
		height: number;
	},
	entries: readonly SessionListEntry[],
	survives: (key: string) => boolean = () => true,
): ScrollAnchor | null
{
	const {scrollTop} = scrollMetrics(scroller);
	for (const row of transcriptRows(list))
	{
		const rect = row.getBoundingClientRect();
		if (rect.bottom <= viewport.top) continue;
		if (rect.top >= viewport.top + viewport.height) return null;
		const entry = entries[Number(row.dataset["transcriptEntryIndex"])];
		if (!entry) return null;
		// A page landing above can regroup the record at its seam under a new key.
		if (!survives(entry.key)) continue;
		return {
			entryKey: entry.key,
			contentTop: rect.top - viewport.top + scrollTop,
		};
	}
	return null;
}

function scrollerViewport(scroller: Element):
{
	top: number;
	height: number;
}
{
	if (scroller === document.documentElement || scroller === document.scrollingElement)
	{
		return {
			top: 0,
			height: window.innerHeight,
		};
	}
	const rect = scroller.getBoundingClientRect();
	return {
		top: rect.top,
		height: scroller.clientHeight || rect.height || window.innerHeight,
	};
}

/**
 * Upstream draws a prompt the user queued mid-turn exactly like a typed one, at
 * the point the turn took it in, so it ends the assistant turn there, stamped
 * with the time it was typed. A prompt the CLI later also wrote as a user record
 * keeps only that record.
 */
function withQueuedPrompts(lines: SessionLine[]): SessionLine[]
{
	let result: SessionLine[] | null = null;
	let laterPrompts: Map<string, number> | null = null;
	for (const [index, line] of lines.entries())
	{
		if (line.type !== "attachment" || line.humanPrompt === undefined) continue;
		const {content, timestamp = line.timestamp, sourceUuid, pluginName} = line.humanPrompt;
		const prompt: MessageSessionLine =
		{
			type: "user",
			message:
			{
				role: "user",
				content,
			},
			lineIndex: line.lineIndex,
			absorbedPrompt: true,
			...(pluginName === undefined
				? {}
				:
					{
						pluginName,
					}),
			...(sourceUuid === undefined
				? {}
				:
					{
						turnKey: sourceUuid,
					}),
			...(line.uuid === undefined
				? {}
				:
					{
						uuid: line.uuid,
					}),
			...(timestamp === undefined
				? {}
				:
					{
						timestamp,
					}),
			...(line.sessionId === undefined
				? {}
				:
					{
						sessionId: line.sessionId,
					}),
		};
		laterPrompts ??= new Map(
			lines.flatMap((other, otherIndex) =>
				other.type === "user" ? [[getUserContentText(other), otherIndex] as const] : [],
			),
		);
		if ((laterPrompts.get(getUserContentText(prompt)) ?? -1) > index) continue;
		result ??= [...lines];
		result[index] = prompt;
	}
	return result ?? lines;
}

/** What a `/context` run measured, when its record carries it: outside Verbose the row draws as a card. */
function contextUsageOf(line: SessionLine): ContextUsageTwin | null
{
	return line.type === "system" && line.subtype === "local_command" ? (line.contextUsage ?? null) : null;
}

/** A `/context` result (upstream's `kind: "context"` item): the Context window card in place of the printed table. */
function ContextUsageRow({
	usage,
	homeRoot,
	footer,
	recordIndex,
}: {
	usage: ContextUsageTwin;
	homeRoot: string;
	footer: React.ReactNode;
	recordIndex: number;
})
{
	const fileRefs = useContext(FileRefsContext);
	return (
		<div data-record-index={recordIndex} className={`group/msg flex flex-col w-full ${TURN_GAP_CLASS}`}>
			{/* In-app Find passes over the card, as over any tool body. */}
			<div data-find-omitted="">
				<Suspense fallback={null}>
					<ContextWindowCard
						breakdown={breakdownFromTwin(usage, "")}
						homeRoot={homeRoot}
						cwd={fileRefs?.cwd ?? null}
						mcpServers={NO_MCP_SERVERS}
						onOpenFile={
							fileRefs === null
								? null
								: (path) =>
									{
										fileRefs.open(
											{
												path,
											},
										);
									}
						}
					/>
				</Suspense>
			</div>
			{footer}
		</div>
	);
}

/**
 * Upstream draws a local command's output that the CLI logged as a system
 * record ("Kept model as `Fable 5.1`", "Diff panel shown") as assistant prose
 * in the reply it follows, so outside Verbose each non-empty one reads as an
 * assistant text line; the user-record stdout stays hidden. A `/context`
 * result with its measurements stays as it is, for ContextUsageRow.
 */
function withLocalCommandProse(lines: SessionLine[]): SessionLine[]
{
	let result: SessionLine[] | null = null;
	for (const [index, line] of lines.entries())
	{
		if (line.type !== "system" || line.subtype !== "local_command" || contextUsageOf(line) !== null) continue;
		const output = localCommandOutput(line.content);
		if (output === "") continue;
		result ??= [...lines];
		result[index] =
		{
			type: "assistant",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: output,
					},
				],
			},
			lineIndex: line.lineIndex,
			...(line.uuid === undefined
				? {}
				:
					{
						uuid: line.uuid,
					}),
			...(line.timestamp === undefined
				? {}
				:
					{
						timestamp: line.timestamp,
					}),
			...(line.sessionId === undefined
				? {}
				:
					{
						sessionId: line.sessionId,
					}),
		};
	}
	return result ?? lines;
}

/** The row id of each prompt waiting in the CLI's queue, as the transcript tail draws it. */
function queuedEntryIds(lines: SessionLine[]): string[]
{
	return lines.flatMap((line) => (line.type === "queued-prompt" ? [queuedEntryId(line.lineIndex)] : []));
}

/** The CLI's waiting prompts with their text, which the transcript row each becomes is matched by. */
function queuedEntries(lines: SessionLine[]):
{
	id: string;
	text: string;
}[]
{
	return lines.flatMap((line) =>
		line.type === "queued-prompt"
			? [
					{
						id: queuedEntryId(line.lineIndex),
						text: line.content,
					},
				]
			: [],
	);
}

const queuedEntryId = (lineIndex: number): string => `queued-${lineIndex}`;

/**
 * A prompt waiting in the CLI's queue is read after everything already written, so it sits after
 * the last other line, in enqueue order. Once the CLI is gone nothing will read it, so it is dropped.
 */
function withQueuedPromptsAtTail(lines: SessionLine[], sessionLive: boolean): SessionLine[]
{
	if (!lines.some((line) => line.type === "queued-prompt")) return lines;
	const others = lines.filter((line) => line.type !== "queued-prompt");
	return sessionLive ? [...others, ...lines.filter((line) => line.type === "queued-prompt")] : others;
}

/**
 * The CLI writes a queued `<task-notification>`'s enqueue line before an assistant record it
 * flushes later, so file order would draw the notification above text that came first. Upstream
 * places it by its enqueue time: after the last line timestamped at or before it. Walking from the
 * end keeps a run of notifications in order, since none moves past the next one.
 */
function withNotificationsAtEnqueueTime(lines: SessionLine[]): SessionLine[]
{
	let result: SessionLine[] | null = null;
	for (let index = lines.length - 1; index >= 0; index--)
	{
		const line = defined(lines[index], "session line index is in range");
		if (line.type !== "queued-task-notification" || line.timestamp === undefined) continue;
		const enqueuedAt = Date.parse(line.timestamp);
		const current: SessionLine[] = result ?? lines;
		let target = index;
		for (let next = index + 1; next < current.length; next++)
		{
			const later = defined(current[next], "session line index is in range");
			if (later.type === "queued-task-notification") break;
			const laterAt = lineTimestamp(later);
			if (laterAt === undefined) continue;
			if (Date.parse(laterAt) > enqueuedAt) break;
			target = next;
		}
		if (target === index) continue;
		result ??= [...lines];
		result.splice(index, 1);
		result.splice(target, 0, line);
	}
	return result ?? lines;
}

/**
 * Upstream tracks a subagent's slow foreground command as a task of its own
 * and folds its completion into the tool run open when it finishes, or into
 * the next one when the parent is idle or talking: 6473581f reads "Ran 2
 * commands, finished 8 background commands" for a notification plus the seven
 * slow commands a teammate ran while the parent waited.
 */
class SlowCommandAbsorber
{
	private readonly commands: SlowCommand[];
	private next = 0;

	constructor(subagentLookup: SubagentLookup)
	{
		this.commands = [...subagentLookup.byBareId.values()]
			.flatMap((agent) => agent.slowCommands ?? [])
			.toSorted((a, b) => Date.parse(a.finishedAt) - Date.parse(b.finishedAt));
	}

	/**
	 * The completions of the commands that finished after `since` and by the
	 * group's last record. Any finished earlier stood alone upstream, which
	 * draws nothing for them. Each sits at the last group record at or before
	 * its finish, or at `openerLineIndex` when it finished before them all.
	 */
	absorbInto(groupLines: readonly SessionLine[], since: number, openerLineIndex: number): BackgroundNotice[]
	{
		const timed = groupLines.flatMap((line) =>
		{
			const at = lineTimestamp(line);
			return at === undefined
				? []
				: [
						{
							lineIndex: line.lineIndex,
							at: Date.parse(at),
						},
					];
		});
		const end = Math.max(...timed.map((line) => line.at));
		if (!Number.isFinite(end)) return [];
		return this.take(since, end).map((command) =>
		{
			const finishedAt = Date.parse(command.finishedAt);
			// oxlint-disable-next-line unicorn/prefer-array-find -- findLast is not in the ES2022 lib
			const before = timed.findLast((line) => line.at <= finishedAt);
			return {
				kind: "task",
				lineIndex: before?.lineIndex ?? openerLineIndex,
				notification: slowCommandCompletion(command),
			};
		});
	}

	/**
	 * The commands that finished after `since` and by `until`, consuming every
	 * one finished by `until`: those before `since` finished while the parent
	 * talked, which upstream draws nothing for.
	 */
	take(since: number, until: number): SlowCommand[]
	{
		const taken: SlowCommand[] = [];
		for (let command = this.commands[this.next]; command !== undefined; command = this.commands[this.next])
		{
			const finishedAt = Date.parse(command.finishedAt);
			if (finishedAt > until) break;
			this.next++;
			if (finishedAt > since) taken.push(command);
		}
		return taken;
	}
}

function slowCommandCompletion(command: SlowCommand): TaskNotification
{
	return {
		taskId: null,
		toolUseId: null,
		status: command.status,
		agent: false,
		taskType: "local_bash",
		description: command.description,
		summary: "",
		durationMs: null,
	};
}

/**
 * The row upstream draws for the slow commands a subagent finished while the
 * parent idled between turns: "Background command completed · <description>"
 * for one, "N background commands completed, 1 failed" for several.
 */
function IdleCommandsRow({commands}: {commands: readonly SlowCommand[]})
{
	return (
		<TaskEventRunRow
			events={commands.map(({status, description}) => (
			{
				taskId: null,
				status,
				kind: "shell",
				taskType: "local_bash",
				description,
				durationMs: null,
			}))}
			footer={null}
		/>
	);
}

/** A line that opens a parent turn: a prompt, hand-back or notification rather than a tool result. */
function opensTurn(line: SessionLine): boolean
{
	return (line.type === "user" && !isToolResultOnlyUserLine(line)) || line.type === "queued-task-notification";
}

/**
 * Whether the line is the tool result answering an AskUserQuestion: the parent
 * idled while it waited for the answer, as it does between turns.
 */
function answersQuestion(lines: readonly SessionLine[], index: number): boolean
{
	const line = defined(lines[index], "session line index is in range");
	if (line.type !== "user" || !isToolResultOnlyUserLine(line)) return false;
	const content = line.message?.content;
	const answered = new Set(
		Array.isArray(content)
			? content.flatMap((block) => (block.type === "tool_result" ? [block.tool_use_id] : []))
			: [],
	);
	for (let previous = index - 1; previous >= 0; previous--)
	{
		const asked = defined(lines[previous], "session line index is in range");
		const blocks = asked.type === "assistant" ? asked.message?.content : undefined;
		if (!Array.isArray(blocks) || !blocks.some((block) => block.type === "tool_use")) continue;
		return blocks.some(
			(block) => block.type === "tool_use" && block.name === "AskUserQuestion" && answered.has(block.id),
		);
	}
	return false;
}

/** Whether an assistant line calls a tool, so the parent is still mid-turn after it. */
function callsTool(line: SessionLine): boolean
{
	const content = line.type === "assistant" ? line.message?.content : undefined;
	return Array.isArray(content) && content.some((block) => block.type === "tool_use");
}

/** The time of the parent's last record before `index`, when it last spoke or ran a tool. */
function lastParentRecordAt(lines: readonly SessionLine[], index: number): number
{
	for (let previous = index - 1; previous >= 0; previous--)
	{
		const line = defined(lines[previous], "session line index is in range");
		const at = lineTimestamp(line);
		if ((line.type === "assistant" || line.type === "user") && at !== undefined) return Date.parse(at);
	}
	return Number.NEGATIVE_INFINITY;
}

/**
 * Upstream Normal folds background-task completions into the tool group beside
 * them ("Ran a command, finished a background command") rather than drawing a
 * user turn per `<task-notification>`; Verbose keeps the raw notification turns.
 */
function buildSessionListEntries(
	recordLines: SessionLine[],
	renderProps: LineRenderProps,
	verbose: boolean,
	held: HeldAssistantFooter | null,
	turnInProgress: boolean,
	/** In the Focus view, the launching calls of background tasks still running; null in every other view. */
	focusRunning: ReadonlySet<string> | null,
	archived: boolean,
	/** The session this one was forked from; undefined for any other session, and until its first record is loaded. */
	forkedFromSessionId: string | undefined,
	forkPoints: ReadonlyMap<number, readonly string[]>,
	rewindMarkers:
	{
		anchors: readonly number[];
		render: (anchor: number) => React.ReactNode;
	},
): SessionListEntry[]
{
	const waitingPrompts = recordLines.filter(
		(
			line,
		): line is Extract<
			SessionLine,
			{
				type: "queued-prompt";
			}
		> => line.type === "queued-prompt",
	);
	const transcriptLines =
		waitingPrompts.length === 0 ? recordLines : recordLines.filter((line) => line.type !== "queued-prompt");
	const lines = verbose
		? transcriptLines
		: withLocalCommandProse(withQueuedPrompts(withNotificationsAtEnqueueTime(transcriptLines)));
	const lineAt = (index: number): SessionLine => defined(lines[index], "session line index is in range");
	const foldNotifications = !verbose;
	const noticeOf = (index: number): FoldedNotice | null =>
	{
		if (!foldNotifications) return null;
		const line = lineAt(index);
		const notification = foldedTaskNotificationOf(line);
		if (notification !== null)
			return {
				kind: "task",
				lineIndex: line.lineIndex,
				notification,
			};
		const message = foldablePeerMessage(lines, index, renderProps.subagentLookup);
		if (message !== null)
			return {
				kind: "peer",
				lineIndex: line.lineIndex,
				message,
				sentAt: lineTimestamp(line),
				leads: true,
			};
		return repromptsIntoTools(index) && line.type === "user"
			?
				{
					kind: "hook",
					lineIndex: line.lineIndex,
					line,
				}
			: null;
	};
	/** Stop-hook feedback whose next shown line is a tool-only line, which upstream folds it into. */
	const repromptsIntoTools = (index: number): boolean =>
	{
		const line = lineAt(index);
		if (line.type !== "user" || classifyUserContent(line) !== "stop-hook" || !renderProps.showTools) return false;
		for (let next = index + 1; next < lines.length; next++)
		{
			if (skipSet.has(next) || !isLineVisible(lineAt(next), renderProps, verbose)) continue;
			return isGroupableToolOnlyAssistantLine(lineAt(next), renderProps.toolResultMap);
		}
		return false;
	};
	const skipSet = buildSkipSet(lines);
	const hoistedCompletions = verbose ? new Map<number, never>() : hoistedAgentCompletions(lines);
	if (!verbose)
	{
		for (const index of settledCompletionIndices(lines)) skipSet.add(index);
		for (const index of localCommandIndices(lines)) skipSet.add(index);
		for (const {index} of hoistedCompletions.values()) skipSet.add(index);
	}
	const undeliveredRows = undeliveredTaskRows(
		lines,
		(index) => !skipSet.has(index) && isLineVisible(lineAt(index), renderProps, verbose),
	);
	for (const [index, line] of lines.entries())
	{
		if (line.type === "queued-task-notification" && !undeliveredRows.has(index)) skipSet.add(index);
	}
	const compactionStatuses: ReadonlySet<number> = renderProps.showCompactSummaries
		? new Set()
		: new Set(compactBoundariesBySummary(lines).keys());
	const displaySpans = verbose
		? undefined
		: collectAssistantDisplaySpans(
				lines,
				renderProps,
				skipSet,
				compactionStatuses,
				focusRunning === null ? null : focusReplies(lines, renderProps.toolResultMap, turnInProgress),
			);
	const sameSpan = (first: SessionLine, next: SessionLine) =>
		verbose ||
		(getSourceSessionId(first, renderProps.sessionId) === getSourceSessionId(next, renderProps.sessionId) &&
			displaySpans?.get(first.lineIndex) === displaySpans?.get(next.lineIndex));
	// Focus temporarily pins the existing row boundary. Hover never enters this builder.
	const crossesHeldEntry = (start: number, next: number) =>
		held !== null &&
		((start < held.startRecordIndex && next >= held.startRecordIndex) ||
			(start <= held.endRecordIndex && next > held.endRecordIndex));
	const footerFor = (line: SessionLine) =>
	{
		if (verbose) return undefined;
		const span = displaySpans?.get(line.lineIndex);
		// A turn still waiting on its question has no actions yet upstream.
		if (span === undefined || asksPendingQuestion(line, renderProps.toolResultMap)) return null;
		return <AssistantDisplaySpanFooter span={span} turnInProgress={turnInProgress} />;
	};
	/** In Verbose, which has no spans, the prompt the running answer follows. */
	const livePromptIndex =
		verbose && turnInProgress
			? lines.findLastIndex(
					(line, index) =>
						isPromptLine(line) &&
						!skipSet.has(index) &&
						isLineVisible(line, renderProps, verbose) &&
						!isInjectedNotice(lines, index, renderProps.subagentLookup),
				)
			: lines.length;
	const turnChangesByLine = collectTurnChanges(
		lines,
		renderProps.toolResultMap,
		{
			showTools: renderProps.showTools,
			showThinking: renderProps.showThinking,
			turnInProgress,
			verbose,
		},
	);
	const undoAnchor = archived ? undefined : lastTurnChangesAnchor(lines, turnChangesByLine);
	const entries: PendingSessionListEntry[] = [];
	let prevVisibleType: string | null = null;
	let i = 0;

	if (forkedFromSessionId !== undefined)
	{
		entries.push(
			{
				key: "forked-from",
				// Ahead of every record, so no record's row or Focus fold claims it.
				startRecordIndex: -1,
				isPrompt: false,
				kind: "marker",
				element: (
					<div className={`flex flex-col w-full ${TURN_GAP_CLASS}`}>
						<ForkedFromRow sessionId={renderProps.sessionId} parentSessionId={forkedFromSessionId} />
					</div>
				),
			},
		);
	}

	const initIndices: number[] = [];
	while (i < lines.length)
	{
		const line = lineAt(i);
		if (skipSet.has(i) || !isLineVisible(line, renderProps, verbose))
		{
			i++;
			continue;
		}
		if (!SESSION_INIT_LINE_TYPES.has(line.type)) break;
		initIndices.push(i);
		i++;
	}
	const [firstInitIndex] = initIndices;
	if (firstInitIndex !== undefined)
	{
		entries.push(
			{
				key: "session-init",
				startRecordIndex: lineAt(firstInitIndex).lineIndex,
				isPrompt: false,
				kind: "marker",
				element: (
					<SessionInitEntry
						key="session-init"
						lines={lines}
						indices={initIndices}
						resumed={isResumedTranscript(lines, renderProps)}
						{...renderProps}
					/>
				),
			},
		);
		prevVisibleType = "session-init";
	}

	/** Notifications waiting for the tool group that follows them. */
	let leadingNotices: FoldedNotice[] = [];
	/** The index of the first of `leadingNotices`. */
	let leadingNoticesIndex = 0;
	/** Whether `leadingNotices` sit before a standalone row, so the run they join starts after it. */
	let leadingNoticesDeferred = false;
	/**
	 * The latest tool run drawn and how many standalone rows followed it. Upstream moves a notice
	 * beside a standalone call into the latest default run at or before it, else the next one.
	 */
	let lastDefaultRun:
	{
		entryIndex: number;
		rebuild: (notices: readonly FoldedNotice[]) => PendingSessionListEntry;
		line: SessionLine;
		notices: readonly FoldedNotice[];
		standalonesAfter: number;
	} | null = null;
	/** The latest default run still reachable from a notice at `line`, past only standalone rows. */
	const reachableDefaultRun = (line: SessionLine) =>
		lastDefaultRun !== null &&
		entries.length === lastDefaultRun.entryIndex + 1 + lastDefaultRun.standalonesAfter &&
		sameSpan(lastDefaultRun.line, line) &&
		!crossesHeldEntry(lastDefaultRun.line.lineIndex, line.lineIndex)
			? lastDefaultRun
			: null;
	/** Whether the shown line after `index` past standalone rows opens a tool run in `line`'s span. */
	const nextDefaultRunAfterStandalone = (index: number, line: SessionLine): boolean =>
	{
		let passedStandalone = false;
		for (let next = index; next < lines.length; next++)
		{
			const nextLine = lineAt(next);
			if (
				skipSet.has(next) ||
				!isLineVisible(nextLine, renderProps, verbose) ||
				isToolResultOnlyUserLine(nextLine)
			)
				continue;
			if (!sameSpan(line, nextLine) || crossesHeldEntry(line.lineIndex, nextLine.lineIndex)) return false;
			if (isStandaloneToolOnlyAssistantLine(nextLine, renderProps.toolResultMap))
			{
				passedStandalone = true;
				continue;
			}
			return passedStandalone && isGroupableToolOnlyAssistantLine(nextLine, renderProps.toolResultMap);
		}
		return false;
	};
	const slowCommands = new SlowCommandAbsorber(renderProps.subagentLookup);
	const pushIdleRow = (commands: readonly SlowCommand[], startRecordIndex: number) =>
	{
		if (commands.length === 0) return;
		prevVisibleType = "assistant";
		entries.push(
			{
				key: `idle-commands-${startRecordIndex}`,
				startRecordIndex,
				isPrompt: false,
				kind: "assistant_tool",
				opensWithStatus: "marker",
				element: <IdleCommandsRow commands={commands} />,
			},
		);
	};
	/** Draws the slow commands that finished while the parent idled before the turn line `index` opens. */
	const pushIdleCommands = (index: number) =>
	{
		const line = lineAt(index);
		const at = lineTimestamp(line);
		if (verbose || !opensTurn(line) || at === undefined) return;
		pushIdleRow(slowCommands.take(lastParentRecordAt(lines, index), Date.parse(at)), line.lineIndex - 0.75);
	};

	const forkRecords = [...forkPoints.keys()].toSorted((a, b) => a - b);
	let nextForkRecord = 0;
	/** Draws one marker for the forks made at records before `recordIndex` that no earlier marker holds. */
	const pushForkMarker = (recordIndex: number, startRecordIndex: number, key: string) =>
	{
		const childIds: string[] = [];
		for (
			let record = forkRecords[nextForkRecord];
			record !== undefined && record < recordIndex;
			record = forkRecords[++nextForkRecord]
		)
		{
			childIds.push(...(forkPoints.get(record) ?? []));
		}
		if (childIds.length === 0) return;
		entries.push(
			{
				key,
				startRecordIndex,
				isPrompt: false,
				kind: "marker",
				opensWithStatus: "marker",
				element: (
					<div className={`flex flex-col w-full ${TURN_GAP_CLASS}`}>
						<ForkMarkerRow childIds={childIds} />
					</div>
				),
			},
		);
	};

	let nextRewindMarker = 0;
	while (i < lines.length)
	{
		const line = lineAt(i);

		// A rewind cut's marker row opens the first row at or after its anchor, which Verbose may hold back.
		for (
			let anchor = rewindMarkers.anchors[nextRewindMarker];
			anchor !== undefined && anchor <= line.lineIndex;
			anchor = rewindMarkers.anchors[++nextRewindMarker]
		)
		{
			entries.push(
				{
					key: `rewind-${anchor}`,
					startRecordIndex: anchor - 0.25,
					isPrompt: false,
					kind: "marker",
					opensWithStatus: "marker",
					element: rewindMarkers.render(anchor),
				},
			);
		}

		// The answer to a question draws the slow commands that finished while the parent waited for it.
		const answeredAt = verbose || !answersQuestion(lines, i) ? undefined : lineTimestamp(line);
		if (answeredAt !== undefined)
		{
			pushIdleRow(slowCommands.take(lastParentRecordAt(lines, i), Date.parse(answeredAt)), line.lineIndex - 0.75);
		}

		if (skipSet.has(i) || !isLineVisible(line, renderProps, verbose))
		{
			i++;
			continue;
		}

		const hoisted = hoistedCompletions.get(i);
		if (hoisted !== undefined)
		{
			const statusIndex = line.lineIndex - 0.5;
			entries.push(
				{
					key: `started-${line.lineIndex}`,
					startRecordIndex: statusIndex,
					isPrompt: false,
					kind: "assistant_tool",
					assistantSpan: displaySpans?.get(line.lineIndex),
					replyHead: line,
					opensWithStatus: "marker",
					element: <AgentCompletionRow completion={hoisted.completion} footer={null} />,
				},
			);
		}

		const notice = noticeOf(i);
		if (notice !== null)
		{
			const notices = [notice];
			let j = i + 1;
			while (j < lines.length)
			{
				if (crossesHeldEntry(line.lineIndex, lineAt(j).lineIndex)) break;
				if (skipSet.has(j) || !isLineVisible(lineAt(j), renderProps, verbose))
				{
					j++;
					continue;
				}
				const next = noticeOf(j);
				if (next === null || !sameSpan(line, lineAt(j))) break;
				notices.push(next);
				j++;
			}
			const following = lines[j];
			const leadsRun =
				following !== undefined &&
				isGroupableToolOnlyAssistantLine(following, renderProps.toolResultMap) &&
				renderProps.showTools &&
				// Stop-hook feedback belongs to no assistant span; it leads whichever run it re-prompted.
				(notice.kind === "hook" || sameSpan(line, following)) &&
				!crossesHeldEntry(line.lineIndex, following.lineIndex);
			const besideStandalone =
				!leadsRun &&
				following !== undefined &&
				renderProps.showTools &&
				isStandaloneToolOnlyAssistantLine(following, renderProps.toolResultMap);
			const previousRun = besideStandalone ? reachableDefaultRun(line) : null;
			const deferred = besideStandalone && previousRun === null && nextDefaultRunAfterStandalone(j, line);
			// A task notification opening a run gathers the idle slow commands into it instead.
			if (!(leadsRun && notice.kind === "task")) pushIdleCommands(i);
			if (previousRun !== null)
			{
				previousRun.notices = [...previousRun.notices, ...notices];
				entries[previousRun.entryIndex] = previousRun.rebuild(previousRun.notices);
			}
			else if (leadsRun || deferred)
			{
				leadingNotices = notices;
				leadingNoticesIndex = i;
				leadingNoticesDeferred = deferred;
			}
			else
			{
				prevVisibleType = "assistant";
				entries.push(
					{
						key: `notice-${line.lineIndex}`,
						startRecordIndex: line.lineIndex,
						isPrompt: false,
						kind: "assistant_tool",
						assistantSpan: displaySpans?.get(line.lineIndex),
						element: <BackgroundNoticeRows notices={notices} footer={footerFor(line)} />,
					},
				);
			}
			i = j;
			continue;
		}

		pushIdleCommands(i);
		// A fork branches off at the prompt after its fork point, which may be a record that draws no row.
		if (isPromptLine(line)) pushForkMarker(line.lineIndex, line.lineIndex - 0.125, `fork-${line.lineIndex}`);

		// Group consecutive tool-only assistant lines
		if (isGroupableToolOnlyAssistantLine(line, renderProps.toolResultMap) && renderProps.showTools)
		{
			const groupStart = i;
			const groupIndices: number[] = [i];
			const notices = leadingNotices;
			leadingNotices = [];
			const startRecordIndex = leadingNoticesDeferred
				? line.lineIndex
				: (notices[0]?.lineIndex ?? line.lineIndex);
			leadingNoticesDeferred = false;
			let j = i + 1;
			while (j < lines.length)
			{
				const nextLine = lineAt(j);
				if (skipSet.has(j) || !isLineVisible(nextLine, renderProps, verbose))
				{
					j++;
					continue;
				}
				if (isToolResultOnlyUserLine(nextLine))
				{
					j++;
					continue;
				}
				if (crossesHeldEntry(startRecordIndex, nextLine.lineIndex)) break;
				// Upstream rolls a notice-level "Claude Code notice" into the tool run it follows; a warning or recap stands alone.
				// A notice belongs to no display span (it never moves the turn's footer), so only its session must match.
				if (nextLine.type === "hook-notice")
				{
					if (
						!foldsIntoToolRun(nextLine.notices) ||
						getSourceSessionId(nextLine, renderProps.sessionId) !==
							getSourceSessionId(line, renderProps.sessionId)
					)
						break;
					notices.push(
						{
							kind: "claude-notice",
							lineIndex: nextLine.lineIndex,
							notices: nextLine.notices,
						},
					);
					j++;
					continue;
				}
				const next = noticeOf(j);
				if (next !== null)
				{
					if (next.kind === "hook" || !sameSpan(line, nextLine)) break;
					notices.push(
						next.kind === "peer"
							?
								{
									...next,
									leads: false,
								}
							: next,
					);
					j++;
					continue;
				}
				if (
					isGroupableToolOnlyAssistantLine(nextLine, renderProps.toolResultMap) &&
					sameSpan(line, nextLine) &&
					!hoistedCompletions.has(j)
				)
				{
					groupIndices.push(j);
					j++;
				}
				else
				{
					break;
				}
			}

			if (!verbose)
			{
				const openerIndex = notices.length > 0 ? leadingNoticesIndex : groupStart;
				// A task notification opening the run gathers the slow commands since the last row before it.
				let since = Date.parse(lineTimestamp(lineAt(openerIndex)) ?? "");
				if (notices[0]?.kind === "task")
				{
					since = Number.NEGATIVE_INFINITY;
					for (let previous = openerIndex - 1; previous >= 0; previous--)
					{
						const at = lineTimestamp(lineAt(previous));
						if (
							skipSet.has(previous) ||
							!isLineVisible(lineAt(previous), renderProps, verbose) ||
							at === undefined
						)
							continue;
						since = Date.parse(at);
						break;
					}
				}
				notices.push(...slowCommands.absorbInto(lines.slice(groupStart, j), since, startRecordIndex));
			}

			prevVisibleType = "assistant";

			const buildRun = (runNotices: readonly FoldedNotice[]): PendingSessionListEntry =>
			{
				if (groupIndices.length === 1 && runNotices.length === 0)
				{
					return {
						key: `line-${line.lineIndex}`,
						startRecordIndex: line.lineIndex,
						isPrompt: false,
						kind: "assistant_tool",
						assistantSpan: displaySpans?.get(line.lineIndex),
						replyHead: line,
						...(line.type === "assistant" &&
						!hasAttribution(line, verbose) &&
						toolSectionOpensWithStatus(backgroundToolNames([line], renderProps.toolResultMap), 0)
							?
								{
									opensWithStatus: "status",
								}
							: {}),
						element: (
							<LineEntry
								line={line}
								nextLine={lines[groupStart + 1]}
								turnChanges={turnChangesByLine.get(line.lineIndex)}
								undoable={line.lineIndex === undoAnchor}
								footer={footerFor(line)}
								{...renderProps}
							/>
						),
					};
				}
				else
				{
					const groupLines = groupIndices.map((index) => lineAt(index));
					const groupChanges = groupLines
						.map((groupLine) => turnChangesByLine.get(groupLine.lineIndex))
						.find((changes) => changes !== undefined);
					// GroupedToolCallEntry draws the lines sharing the first one's source session as its first batch.
					const firstBatchEnd = groupLines.findIndex(
						(groupLine) =>
							getSourceSessionId(groupLine, renderProps.sessionId) !==
							getSourceSessionId(line, renderProps.sessionId),
					);
					const firstBatch = firstBatchEnd === -1 ? groupLines : groupLines.slice(0, firstBatchEnd);
					return {
						key: `group-${line.lineIndex}`,
						startRecordIndex,
						isPrompt: false,
						kind: "assistant_tool",
						assistantSpan: displaySpans?.get(line.lineIndex),
						replyHead: line,
						...(toolSectionOpensWithStatus(
							backgroundToolNames(firstBatch, renderProps.toolResultMap),
							firstBatchEnd === -1 ? runNotices.length : 0,
						)
							?
								{
									opensWithStatus: "status",
								}
							: {}),
						element: (
							<GroupedToolCallEntry
								entries={groupLines}
								notices={runNotices}
								turnChanges={groupChanges}
								undoable={groupChanges !== undefined && groupChanges.anchorLineIndex === undoAnchor}
								footer={footerFor(line)}
								{...renderProps}
							/>
						),
					};
				}
			};
			lastDefaultRun =
			{
				entryIndex: entries.length,
				rebuild: buildRun,
				line,
				notices,
				standalonesAfter: 0,
			};
			entries.push(buildRun(notices));
			i = j;
			continue;
		}

		const chapter = chapterLineDisposition(line, renderProps.toolResultMap);
		if (chapter?.kind === "heading")
		{
			prevVisibleType = "assistant";
			entries.push(
				{
					key: `chapter-${chapter.chapter.id}`,
					startRecordIndex: line.lineIndex,
					isPrompt: false,
					kind: "assistant_other",
					assistantSpan: displaySpans?.get(line.lineIndex),
					replyHead: line,
					// Upstream's chapter sits inside a padded turn, so its pad-md pull-up eats into the turn gap.
					element: (
						<div className={TURN_GAP_CLASS}>
							<ClaudeChapterHeading
								sessionId={renderProps.sessionId}
								id={chapter.chapter.id}
								title={chapter.chapter.title}
							/>
							{footerFor(line)}
						</div>
					),
				},
			);
			i++;
			continue;
		}

		const undelivered = undeliveredRows.get(i);
		if (undelivered !== undefined)
		{
			prevVisibleType = "assistant";
			entries.push(
				{
					key: `line-${line.lineIndex}`,
					startRecordIndex: line.lineIndex,
					isPrompt: false,
					kind: "assistant_tool",
					assistantSpan: displaySpans?.get(line.lineIndex),
					opensWithStatus: "marker",
					element: <TaskEventRunRow events={undelivered} footer={footerFor(line)} />,
				},
			);
			i++;
			continue;
		}

		const agentCompletion = verbose ? null : agentCompletionOf(line);
		if (agentCompletion !== null)
		{
			prevVisibleType = "assistant";
			entries.push(
				{
					key: `line-${line.lineIndex}`,
					startRecordIndex: line.lineIndex,
					isPrompt: false,
					kind: "assistant_tool",
					assistantSpan: displaySpans?.get(line.lineIndex),
					opensWithStatus: "marker",
					element: <AgentCompletionRow completion={agentCompletion} footer={footerFor(line)} />,
				},
			);
			i++;
			continue;
		}

		const watchNotice = verbose || line.type !== "user" ? undefined : line.artifactWatchNotice;
		if (watchNotice !== undefined)
		{
			entries.push(
				{
					key: `line-${line.lineIndex}`,
					startRecordIndex: line.lineIndex,
					isPrompt: false,
					kind: "assistant_tool",
					assistantSpan: displaySpans?.get(line.lineIndex),
					opensWithStatus: "marker",
					element: (
						<ArtifactWatchNoticeRow
							notice={watchNotice}
							footer={footerFor(line)}
							recordIndex={line.lineIndex}
						/>
					),
				},
			);
			i++;
			continue;
		}

		const contextRefresh = verbose || line.type !== "attachment" ? undefined : line.contextRefresh;
		if (contextRefresh !== undefined)
		{
			entries.push(
				{
					key: `line-${line.lineIndex}`,
					startRecordIndex: line.lineIndex,
					isPrompt: false,
					kind: "assistant_tool",
					assistantSpan: displaySpans?.get(line.lineIndex),
					opensWithStatus: "marker",
					element: (
						<ContextRefreshRow
							refresh={contextRefresh}
							footer={footerFor(line)}
							recordIndex={line.lineIndex}
						/>
					),
				},
			);
			i++;
			continue;
		}

		const contextUsage = verbose ? null : contextUsageOf(line);
		if (contextUsage !== null)
		{
			prevVisibleType = "assistant";
			entries.push(
				{
					key: `line-${line.lineIndex}`,
					startRecordIndex: line.lineIndex,
					isPrompt: false,
					kind: "assistant_other",
					assistantSpan: displaySpans?.get(line.lineIndex),
					replyHead: line,
					element: (
						<ContextUsageRow
							usage={contextUsage}
							homeRoot={renderProps.homeRoot}
							footer={footerFor(line)}
							recordIndex={line.lineIndex}
						/>
					),
				},
			);
			i++;
			continue;
		}

		const stoppedAgent = verbose ? null : stoppedAgentNoticeOf(line);
		if (stoppedAgent !== null)
		{
			const statusIndex = stoppedStatusIndex(line);
			const span = displaySpans?.get(statusIndex);
			entries.push(
				{
					key: `stopped-${line.lineIndex}`,
					startRecordIndex: statusIndex,
					isPrompt: false,
					kind: "assistant_tool",
					assistantSpan: span,
					opensWithStatus: "marker",
					element: (
						<TaskEventRunRow
							events={[
								{
									taskId: null,
									status: "stopped",
									kind: "task",
									taskType: null,
									description: stoppedAgent,
									durationMs: null,
								},
							]}
							footer={
								span === undefined ? null : (
									<AssistantDisplaySpanFooter span={span} turnInProgress={turnInProgress} />
								)
							}
						/>
					),
				},
			);
		}

		const isBannerAfterBanner =
			BANNER_LINE_TYPES.has(line.type) && prevVisibleType !== null && BANNER_LINE_TYPES.has(prevVisibleType);

		prevVisibleType = line.type;

		const nextLine = lines[i + 1];
		const live = i > livePromptIndex;
		const renderLine = (
			precedesReply: boolean,
			precedesStatus: OpeningStatus | null = null,
			precedesPrompt = false,
		) => (
			<LineEntry
				line={line}
				nextLine={nextLine}
				turnChanges={turnChangesByLine.get(line.lineIndex)}
				undoable={line.lineIndex === undoAnchor}
				footer={footerFor(line)}
				live={live}
				precedesReply={precedesReply}
				precedesStatus={precedesStatus}
				precedesPrompt={precedesPrompt}
				{...(isBannerAfterBanner
					?
						{
							className: "mt-1",
						}
					: {})}
				{...renderProps}
			/>
		);
		entries.push(
			{
				key: `line-${line.lineIndex}`,
				startRecordIndex: line.lineIndex,
				isPrompt: isPromptLine(line),
				...(line.type === "user" && classifyUserContent(line) === "bash"
					?
						{
							bashPrompt: true,
						}
					: {}),
				kind: transcriptRowKind(line),
				assistantSpan: displaySpans?.get(line.lineIndex),
				...(line.type === "assistant"
					?
						{
							replyHead: line,
						}
					: {}),
				...(compactionStatuses.has(line.lineIndex)
					?
						{
							opensWithStatus: "marker",
						}
					: {}),
				...(!verbose && isOrdinaryPromptLine(line, renderProps)
					?
						{
							prompt:
							{
								line,
								render: renderLine,
							},
						}
					: {}),
				...rowTextEntry(line),
				...stickyTextEntry(line, renderProps),
				...pinnedPromptEntry(line, nextLine, renderProps),
				...(!verbose &&
				(isProseOnlyAssistantLine(line) ||
					isHookSystemMessageLine(line) ||
					isProminentOnlyAssistantLine(line, renderProps.toolResultMap))
					?
						{
							leadsStatus:
							{
								render: (precedesStatus: OpeningStatus) => renderLine(false, precedesStatus),
							},
						}
					: {}),
				element: renderLine(false),
			},
		);
		if (lastDefaultRun !== null && isStandaloneToolOnlyAssistantLine(line, renderProps.toolResultMap))
			lastDefaultRun.standalonesAfter++;
		i++;
	}

	// Commands that finished since the parent ended its last turn, which it still idles in.
	const lastSpoken = lines.findLast((line) => line.type === "assistant" || line.type === "user");
	const lastSpokenAt = lastSpoken === undefined ? undefined : lineTimestamp(lastSpoken);
	if (!verbose && lastSpoken?.type === "assistant" && lastSpokenAt !== undefined && !callsTool(lastSpoken))
	{
		pushIdleRow(slowCommands.take(Date.parse(lastSpokenAt), Number.POSITIVE_INFINITY), lastSpoken.lineIndex + 0.5);
	}

	const lastRecordIndex = lines.at(-1)?.lineIndex ?? 0;
	pushForkMarker(Number.POSITIVE_INFINITY, lastRecordIndex + 0.5, "fork-end");

	// Prompts still waiting in the CLI's queue close the transcript, after every written record.
	for (const [position, line] of waitingPrompts.entries())
	{
		entries.push(
			{
				key: queuedEntryId(line.lineIndex),
				startRecordIndex: lastRecordIndex + (position + 1) / (waitingPrompts.length + 1),
				isPrompt: false,
				queued: true,
				text: line.content,
				kind: "human",
				element: (
					<QueuedWaitingTurn
						entryId={queuedEntryId(line.lineIndex)}
						text={line.content}
						head={position === 0}
					/>
				),
			},
		);
	}

	// Decided on the final rendered sequence, so the boundary never depends on which rows are mounted.
	const opensReply = (index: number): boolean =>
	{
		const prompt = entries[index - 1]?.prompt;
		const replyHead = entries[index]?.replyHead;
		return (
			prompt !== undefined &&
			replyHead !== undefined &&
			getSourceSessionId(prompt.line, renderProps.sessionId) ===
				getSourceSessionId(replyHead, renderProps.sessionId)
		);
	};
	// Upstream leaves the turn gap less the pad-xs outset between prose and a status in the same assistant
	// span (the plain turn gap above a marker), never across a span or a tasks view. A question line is marked
	// too; globals.css narrows it to an answered receipt, whose live card keeps its turn gap.
	const precedesStatus = (index: number): OpeningStatus | null =>
	{
		const span = entries[index]?.assistantSpan;
		const next = entries[index + 1];
		return span !== undefined && next?.assistantSpan?.key === span.key ? (next.opensWithStatus ?? null) : null;
	};
	const finalRecordIndex = lines.at(-1)?.lineIndex ?? 0;
	const listed = entries.map(
		({replyHead: _replyHead, prompt, leadsStatus, opensWithStatus: _opensWithStatus, ...entry}, index) =>
		{
			const followingStatus = leadsStatus === undefined ? null : precedesStatus(index);
			return {
				...entry,
				...(prompt !== undefined && opensReply(index + 1)
					?
						{
							element: prompt.render(true),
						}
					: {}),
				...(prompt !== undefined && entries[index + 1]?.prompt !== undefined
					?
						{
							element: prompt.render(false, null, true),
						}
					: {}),
				...(leadsStatus !== undefined && followingStatus !== null
					?
						{
							element: leadsStatus.render(followingStatus),
						}
					: {}),
				opensReply: opensReply(index),
				// A status row drawn between two records starts at a half index; it still spans itself.
				endRecordIndex: Math.max(
					entry.startRecordIndex,
					Math.ceil(entries[index + 1]?.startRecordIndex ?? finalRecordIndex + 1) - 1,
				),
			};
		},
	);
	if (focusRunning === null) return listed;
	const turns = focusTurns(
		lines,
		renderProps.toolResultMap,
		{
			responding: turnInProgress,
			runningToolUseIds: focusRunning,
		},
	);
	// A tool run is known by its first call, since the notices it gathered may start the row.
	const drawnLines = entries.map(
		({replyHead, startRecordIndex}) => replyHead?.lineIndex ?? Math.ceil(startRecordIndex),
	);
	return withFocusFolds(listed, drawnLines, lines, turns);
}

/**
 * The Focus view's rows: each finished turn's work collapses into one row where the work began, above the reply that
 * closed it. A turn with nothing folded, as while it runs, lists what it left in git under its last row instead.
 * `drawnLines` holds the line each entry stands for.
 */
function withFocusFolds(
	entries: readonly SessionListEntry[],
	drawnLines: readonly number[],
	lines: readonly SessionLine[],
	turns: readonly FocusTurn[],
): SessionListEntry[]
{
	const turnByLine = new Map(
		turns.flatMap((turn) =>
			turn.folded.map((index) => [defined(lines[index], "a folded index is in range").lineIndex, turn] as const),
		),
	);
	const turnOf = (index: number) => turnByLine.get(defined(drawnLines[index], "every entry stands for a line"));
	const arrivalsByEntry = new Map(
		turns.flatMap(({arrivals, arrivalsAfter}) =>
		{
			if (arrivalsAfter === undefined) return [];
			const {lineIndex} = defined(lines[arrivalsAfter], "a turn's last line is in range");
			const last = entries.findLastIndex(
				(entry, index) =>
					entry.queued !== true && defined(drawnLines[index], "every entry stands for a line") <= lineIndex,
			);
			return [[last, arrivals] as const];
		}),
	);
	const foldedEntries = new Map<FocusTurn, SessionListEntry[]>();
	for (const [index, entry] of entries.entries())
	{
		const turn = turnOf(index);
		if (turn !== undefined) foldedEntries.set(turn, [...(foldedEntries.get(turn) ?? []), entry]);
	}
	const rows = entries.flatMap((entry, index): SessionListEntry[] =>
	{
		const turn = turnOf(index);
		if (turn === undefined)
		{
			const arrivals = arrivalsByEntry.get(index);
			return [
				arrivals === undefined
					? entry
					:
						{
							...entry,
							focusArrivals: arrivals,
						},
			];
		}
		const folded = defined(foldedEntries.get(turn), "a folded entry was gathered under its turn");
		if (folded[0] !== entry) return [];
		const key = `focus-${entry.key}`;
		return [
			{
				key,
				startRecordIndex: entry.startRecordIndex,
				endRecordIndex: entry.endRecordIndex,
				isPrompt: false,
				kind: "assistant_tool",
				assistantSpan: entry.assistantSpan,
				opensReply: entry.opensReply,
				focusFold: folded.map((item) => item.key),
				element: (
					<FocusFoldRow
						foldKey={key}
						recordIndex={Math.ceil(entry.startRecordIndex)}
						summary={defined(turn.summary, "a turn with folded work has a summary")}
						arrivals={turn.arrivals}
						entries={folded}
						leading={entry.opensReply}
					/>
				),
			},
		];
	});
	// Each row takes the records folded away after it, so a jump to one lands on the row above it.
	return rows.map((row, index) =>
	{
		const next = rows[index + 1];
		return next === undefined
			? row
			:
				{
					...row,
					endRecordIndex: Math.max(row.startRecordIndex, Math.ceil(next.startRecordIndex) - 1),
				};
	});
}

/** A finished turn's work in the Focus view: "Worked for 2m 13s · 1 failed", opening onto the rows it folded. */
function FocusFoldRow({
	foldKey,
	recordIndex,
	summary,
	arrivals,
	entries,
	leading,
}: {
	foldKey: string;
	recordIndex: number;
	summary: NonNullable<FocusTurn["summary"]>;
	arrivals: readonly FocusArrival[];
	entries: readonly SessionListEntry[];
	leading: boolean;
})
{
	const [expanded, toggleExpanded] = useModeExpansion(foldKey);
	const {rootRef} = useStepCollapseFocusReturn(expanded);
	const ink = "text-secondary";
	return (
		<div
			data-record-index={recordIndex}
			data-grouped-tool-row={arrivals.length === 0 ? "" : undefined}
			className={`flex flex-col w-full gap-[var(--chat-item-gap)] ${TURN_GAP_CLASS}`}
		>
			<TurnHeading speaker="assistant" text="" />
			<TurnStatusFrame leading={leading}>
				<Collapsible.Root
					ref={rootRef}
					open={expanded}
					onOpenChange={toggleExpanded}
					data-tool-row=""
					data-turn-status=""
					data-focus-fold=""
					data-find-omitted=""
					className={TURN_STATUS_CLASS}
				>
					<Collapsible.Trigger
						render={<button type="button" />}
						data-cds-row=""
						data-cds-row-toggle=""
						className={`relative group/tool flex items-center ${TURN_STATUS_ROW_LAYOUT} gap-g1 text-left cursor-pointer ${TURN_STATUS_ROW_FOCUS_RING}`}
					>
						<span className={`inline-flex items-center min-w-0 ${ink}`}>
							<CountedLine
								segments={[
									{
										verb: summary.names,
										rest: "",
									},
								]}
								trailing={
									summary.rest === ""
										? null
										:
											{
												rest: "",
												outcomes: summary.rest,
											}
								}
							/>
						</span>
						<span
							className={`shrink-0 ${ink} ${TURN_STATUS_CHEVRON_SIZE_CLASS} ${TURN_STATUS_ROW_CHEVRON_ANCHOR}`}
						>
							<ChevronIcon expanded={expanded} size={12} />
						</span>
					</Collapsible.Trigger>
					<Collapsible.Panel data-cds-row-panel="" className="flow-root">
						<TurnStatusBodyPanel marked={false} leaving={false} cardClassName={TURN_STATUS_CELLS_CLASS}>
							{entries.map((entry) => (
								// The card's cells space the rows, so each drops the turn gap it carries in the feed.
								<div key={entry.key} className="[--chat-turn-gap:0px]">
									<AssistantSpanEntryContext.Provider value={entry}>
										{entry.element}
									</AssistantSpanEntryContext.Provider>
								</div>
							))}
						</TurnStatusBodyPanel>
					</Collapsible.Panel>
				</Collapsible.Root>
			</TurnStatusFrame>
			{arrivals.length > 0 && <FocusArrivals arrivals={arrivals} />}
		</div>
	);
}

/**
 * A message's prose as plain text, kept per line object across renders. Prose holding a drawable mermaid fence
 * depends on the fence's reported source visibility, so it is kept only per {@link entrySearchText} call.
 */
const proseSearchText = new WeakMap<SessionLine, string>();

/**
 * Upstream `ECe` for local rows: a prompt or reply entry contributes the plain text of its visible
 * messages' prose; markers, notices and tool bodies contribute nothing. A drawn mermaid fence counts
 * only while `mermaidSourceShown` reports its source shown.
 */
function entrySearchText(
	lines: readonly SessionLine[],
	renderProps: LineRenderProps,
	verbose: boolean,
	mermaidSourceShown: (key: string) => boolean,
): (entry: SessionListEntry) => string
{
	const byIndex = new Map(lines.map((line) => [line.lineIndex, line]));
	const withMermaid = new Map<SessionLine, string>();
	const textOf = (line: SessionLine): string =>
	{
		if ((line.type !== "user" && line.type !== "assistant") || !isLineVisible(line, renderProps, verbose))
			return "";
		let text = proseSearchText.get(line) ?? withMermaid.get(line);
		if (text === undefined)
		{
			const probe =
			{
				asked: false,
			};
			text = messageSearchText(line, (key) =>
			{
				probe.asked = true;
				return mermaidSourceShown(key);
			});
			(probe.asked ? withMermaid : proseSearchText).set(line, text);
		}
		return text;
	};
	return (entry) =>
	{
		if (entry.kind === "marker" || entry.focusFold !== undefined) return "";
		const parts: string[] = [];
		for (let index = Math.ceil(entry.startRecordIndex); index <= entry.endRecordIndex; index++)
		{
			const line = byIndex.get(index);
			const text = line === undefined ? "" : textOf(line);
			if (text !== "") parts.push(text);
		}
		return parts.join("\n");
	};
}

/**
 * One feed article. Memoized: each pass of a scroll's same-commit window growth re-renders the feed, and only the
 * rows it newly mounts (or whose position props changed) should render again.
 */
const TranscriptFeedRow = memo(function TranscriptFeedRow({
	entry,
	index,
	setSize,
	isLast,
	runs,
	tail,
	flashNonce,
	onArrowKey,
}: {
	entry: SessionListEntry;
	index: number;
	setSize: number;
	isLast: boolean;
	/** The live turn's last row, in the Focus view. */
	runs: boolean;
	/** The transcript tail draws inside this, the last, row. */
	tail: boolean;
	/** Set while the row flashes after a prompt jump landed on it. */
	flashNonce: number | undefined;
	onArrowKey: (event: React.KeyboardEvent<HTMLDivElement>, index: number) => void;
})
{
	return (
		// oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- ARIA feed articles take focus and move it with the arrow keys
		<div
			role="article"
			aria-label={`Message ${index + 1}`}
			aria-posinset={index + 1}
			aria-setsize={setSize}
			// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- ARIA feed articles are focusable
			tabIndex={isLast ? 0 : -1}
			onKeyDown={(event) =>
			{
				onArrowKey(event, index);
			}}
			data-assistant-span={entry.assistantSpan?.key}
			// Upstream's AssistantMessage carries the text inset/stop tokens every row and prose block
			// beneath it lines up with; a prompt is a UserMessage instead.
			data-cds={entry.isPrompt ? undefined : "AssistantMessage"}
			data-reply-boundary={entry.opensReply ? "" : undefined}
			className={entry.opensReply ? "pt-[var(--cds-gap-xs)]" : undefined}
			data-transcript-entry-index={index}
			data-entry-key={entry.key}
			data-testid="transcript-row"
			data-perf-row={entry.kind}
			data-perf-line={entry.startRecordIndex}
			data-record-end-index={entry.endRecordIndex}
			data-perf-last={isLast ? "" : undefined}
		>
			<AssistantSpanEntryContext.Provider value={entry}>
				<TranscriptLastRowContext.Provider value={isLast}>
					{/* Upstream's TranscriptRow boundary: a crash replaces only this row. Its record range
					    stands in for upstream's row stamp, so new lines joining the row redraw it. */}
					<TranscriptRowBoundary
						kind={entry.kind.startsWith("assistant") ? "reply" : "row"}
						announce
						resetOn={`${entry.startRecordIndex}:${entry.endRecordIndex}`}
					>
						<FocusRunningRowContext.Provider value={runs}>
							<PromptFlashContext value={flashNonce}>{entry.element}</PromptFlashContext>
						</FocusRunningRowContext.Provider>
						{entry.focusArrivals !== undefined && (
							// Outside the element, so the row keeps its state when the first arrival lands. It takes back
							// the turn gap the element ends with, to sit where the finished turn's list does.
							<div className="-mt-[var(--chat-turn-gap)] flex flex-col pt-[var(--chat-item-gap)] pb-[var(--chat-turn-gap)]">
								<FocusArrivals arrivals={entry.focusArrivals} />
							</div>
						)}
					</TranscriptRowBoundary>
				</TranscriptLastRowContext.Provider>
			</AssistantSpanEntryContext.Provider>
			{tail && <TranscriptTail />}
		</div>
	);
});

/** Upstream `ga`'s item list: what the live turn drew after its last prompt, and that prompt's entry. */
function liveTurnItems(entries: readonly SessionListEntry[]):
{
	promptIndex: number;
	items: DrawnAnswerItem[];
}
{
	const promptIndex = entries.findLastIndex((entry) => entry.kind === "human" && entry.queued !== true);
	const items = entries.slice(promptIndex + 1).flatMap((entry, offset): DrawnAnswerItem[] =>
	{
		if (entry.queued === true) return [];
		// A Focus work row is itself an `assistant_tool` row.
		const kind = entry.kind === "assistant_text" ? "words" : entry.kind === "marker" ? "other" : "work";
		// A finished turn folds its work into one row; its parts keep their keys, so the turn still reads as the same.
		return (entry.focusFold ?? [entry.key]).map((key) => (
		{
			key,
			kind,
			entryIndex: promptIndex + 1 + offset,
		}));
	});
	return {
		promptIndex,
		items,
	};
}

/** Upstream's `AnswerRest` slot: mounted only in the Focus view, it draws nothing. */
function FocusAnswerRest({
	entries,
	responding,
	pinRef,
}: {
	entries: readonly SessionListEntry[];
	responding: boolean;
	pinRef: RefObject<FollowPin | undefined>;
})
{
	useFocusAnswerRest(
		{
			...liveTurnItems(entries),
			responding,
			pinRef,
		},
	);
	return null;
}

/** Reads the tail alone, so its per-second ticks re-render only this slot. */
function TranscriptTail(): React.ReactNode
{
	return useContext(TranscriptTailContext);
}

function VirtualizedSessionEntries({
	entries,
	searchTextFor,
	shouldScrollToEnd,
	measurementKey,
	measurementSource,
	scrollKey,
	sessionId,
	focusView,
	turnInProgress,
	followPinRef,
	hasEarlier,
}: {
	entries: SessionListEntry[];
	/** The prose an entry's row shows, for in-app Find over entries the window has not mounted. */
	searchTextFor: (entry: SessionListEntry) => string;
	shouldScrollToEnd: boolean;
	measurementKey: string;
	measurementSource: object | undefined;
	/** Upstream's transcript `scrollKey` (its session's transcript key): a new one re-runs the sticky prompt's detection. */
	scrollKey: string;
	sessionId: string;
	/** The Focus view pins the turn's prompt where the other views show the sticky prompt bubble. */
	focusView: boolean;
	turnInProgress: boolean;
	followPinRef: RefObject<FollowPin | undefined>;
	hasEarlier: boolean;
})
{
	const geometryReady = useContext(SessionTileGeometryReadyContext);
	const managesTileGeometry = geometryReady !== undefined;
	const pendingGeometry = useRef<Map<string, number> | null>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const feedHintId = useId();
	const scrollerRef = useRef<Element | null>(null);
	const expansionStore = useProvidedContext(ExpansionStoreContext, "ExpansionStoreContext");
	const [restoration] = useState(() =>
	{
		const saved =
			measurementSource !== undefined && expansionStore.size === 0
				? readTranscriptMeasurements(measurementKey, measurementSource)
				: undefined;
		return {
			source: measurementSource,
			saved,
			heights: new Map<string, number>(saved?.heights),
		};
	});
	const {settings} = useSettings();
	const columnWidth = TRANSCRIPT_WIDTH_PX[settings.transcriptWidth];
	const [widthChars, setWidthChars] = useState(() =>
		columnsForWidth(Math.min(restoration.saved?.width ?? columnWidth, columnWidth)),
	);
	const estimateHeight = useMemo(() => createRowEstimator(widthChars), [widthChars]);
	/** Estimate at the width the rows really have, once the list is laid out. */
	const estimateAtWidth = useCallback(
		(width: number) =>
		{
			if (width > 0) setWidthChars(columnsForWidth(Math.min(width, columnWidth)));
		},
		[columnWidth],
	);
	useLayoutEffect(() =>
	{
		const list = listRef.current;
		if (list && !inHiddenTile(list)) estimateAtWidth(list.getBoundingClientRect().width);
	}, [estimateAtWidth]);
	const measuredHeightsRef = useRef(restoration.heights);
	const reusableRef = useRef(true);
	const restoringRangeRef = useRef((restoration.saved?.range.startIndex ?? 0) > 0);
	const savedRangeRef = useRef(restoration.saved?.range);
	const measurementWidthRef = useRef(0);
	const scrollAnchorRef = useRef<ScrollAnchor | null>(null);
	const prependAnchorRef = useRef<ScrollAnchor | null>(null);
	const discardedGeometryRef = useRef<Map<string, number> | null>(null);
	const rangeSyncInputsRef = useRef<
	{
		heights?: Map<string, number>;
		update?: () => void;
	}>({});
	const pendingJumpRef = useRef<number | null>(null);
	const pendingFocusIndexRef = useRef<number | null>(null);
	const [measuredHeights, setMeasuredHeights] = useState(measuredHeightsRef.current);
	const [jumpVersion, setJumpVersion] = useState(0);
	const [range, setRange] = useState<VirtualRange>(() =>
	{
		if (restoration.saved) return restoration.saved.range;
		if (typeof window === "undefined" || entries.length <= INITIAL_MOUNTED_TURN_COUNT)
		{
			return {
				startIndex: 0,
				endIndex: entries.length,
			};
		}
		return shouldScrollToEnd
			?
				{
					startIndex: entries.length - INITIAL_MOUNTED_TURN_COUNT,
					endIndex: entries.length,
				}
			:
				{
					startIndex: 0,
					endIndex: INITIAL_MOUNTED_TURN_COUNT,
				};
	});
	useLayoutEffect(() =>
	{
		if (measurementSource !== restoration.source) reusableRef.current = false;
	}, [measurementSource, restoration.source]);
	useLayoutEffect(() =>
	{
		const list = listRef.current;
		const source = restoration.source;
		if (!list || source === undefined) return undefined;
		const hidden = inHiddenTile(list);
		const width = hidden
			? (restoration.saved?.width ?? measurementWidthRef.current)
			: list.getBoundingClientRect().width;
		// Rendering only reads/clones. A committed mount owns the retained generation.
		discardTranscriptMeasurements(measurementKey);
		measurementWidthRef.current = width;
		if (!hidden && restoration.saved && restoration.saved.width !== width)
		{
			restoringRangeRef.current = false;
			measuredHeightsRef.current = new Map();
			if (managesTileGeometry) pendingGeometry.current = measuredHeightsRef.current;
			discardedGeometryRef.current = measuredHeightsRef.current;
			setMeasuredHeights(measuredHeightsRef.current);
		}
		return () =>
		{
			if (pendingGeometry.current) return;
			const savedRange = savedRangeRef.current;
			if (
				savedRange === undefined ||
				!reusableRef.current ||
				expansionStore.size !== 0 ||
				(!inHiddenTile(list) && list.getBoundingClientRect().width !== measurementWidthRef.current)
			)
			{
				discardTranscriptMeasurements(measurementKey);
				return;
			}
			rememberTranscriptMeasurements(
				measurementKey,
				{
					width: measurementWidthRef.current,
					heights: measuredHeightsRef.current,
					range: savedRange,
				},
				source,
			);
		};
	}, [measurementKey, restoration, expansionStore, managesTileGeometry]);

	useLayoutEffect(() =>
	{
		if (!pendingGeometry.current || pendingGeometry.current === measuredHeights) savedRangeRef.current = range;
	}, [range, measuredHeights]);
	useLayoutEffect(() =>
	{
		if (pendingGeometry.current && pendingGeometry.current !== measuredHeights) return;
		pendingGeometry.current = null;
		if (listRef.current !== null && inHiddenTile(listRef.current)) return;
		geometryReady?.();
	}, [geometryReady, measuredHeights, range]);

	// An earlier page landing prepends rows, which moves every window index. Translate the window
	// to the same records in this render and re-read the reader's row from the painted DOM, so the
	// prepend commit mounts the rows the reader sees and holdScrollAnchor puts them back before paint.
	const committedEntriesRef = useRef(entries);
	const [rangeFirstKey, setRangeFirstKey] = useState(entries[0]?.key);
	if (rangeFirstKey !== entries[0]?.key)
	{
		setRangeFirstKey(entries[0]?.key);
		const committed = committedEntriesRef.current;
		const shift = prependedRowCount(committed, entries, range.startIndex);
		if (shift > 0)
		{
			setRange(
				{
					startIndex: Math.min(entries.length, range.startIndex + shift),
					endIndex: Math.min(entries.length, range.endIndex + shift),
				},
			);
		}
		const list = listRef.current;
		const scroller = scrollerRef.current;
		if (list && scroller)
		{
			const nextKeys = new Set(entries.map((entry) => entry.key));
			prependAnchorRef.current = firstPaintedRow(list, scroller, scrollerViewport(scroller), committed, (key) =>
				nextKeys.has(key),
			);
		}
	}
	useLayoutEffect(() =>
	{
		committedEntriesRef.current = entries;
	}, [entries]);
	// A row placed by discarded geometry is no reader's place; the estimated window starts afresh.
	useLayoutEffect(() =>
	{
		if (measuredHeights !== discardedGeometryRef.current) return;
		discardedGeometryRef.current = null;
		scrollAnchorRef.current = null;
	}, [measuredHeights]);

	const prefixHeights = useMemo(() =>
	{
		let total = 0;
		const result = [total];
		for (const entry of entries)
		{
			total += measuredHeights.get(entry.key) ?? estimateHeight(entry);
			result.push(total);
		}
		return result;
	}, [entries, measuredHeights, estimateHeight]);

	/**
	 * Keep the first painted row where the reader saw it. Mounting a row whose real
	 * height differs from its estimate, or a mounted row resizing, moves everything
	 * after it; the transcript scroller opts out of native scroll anchoring, so put
	 * that row back before the browser paints the move. Returns false while a jump,
	 * focus move or pending geometry owns the scroll position.
	 */
	const holdScrollAnchor = useCallback((): boolean =>
	{
		const list = listRef.current;
		const scroller = scrollerRef.current;
		if (
			!list ||
			!scroller ||
			pendingJumpRef.current !== null ||
			pendingFocusIndexRef.current !== null ||
			pendingGeometry.current ||
			inHiddenTile(list)
		)
		{
			// The scroll subscription re-attaches the scroller later in the same commit (whenever the
			// measured heights change), and the reader's row waits for it like a landed page does.
			if (list && scroller)
			{
				scrollAnchorRef.current = null;
				prependAnchorRef.current = null;
			}
			return false;
		}
		const viewport = scrollerViewport(scroller);
		const anchor = prependAnchorRef.current ?? scrollAnchorRef.current;
		prependAnchorRef.current = null;
		const row = anchor ? mountedRowFor(list, entries, anchor.entryKey) : undefined;
		if (anchor && row)
		{
			const {scrollTop} = scrollMetrics(scroller);
			const shift = row.getBoundingClientRect().top - viewport.top + scrollTop - anchor.contentTop;
			if (Math.abs(shift) >= 0.5) shiftScrollWithContent(scroller, shift);
			// Stay on the held row while it is painted. Re-anchoring onto a row that just mounted
			// above it would ride along when that row settles its own height (a prompt's clamp
			// lands a render after it mounts), throwing the reader back down the transcript.
			const rect = row.getBoundingClientRect();
			if (rect.bottom > viewport.top && rect.top < viewport.top + viewport.height)
			{
				scrollAnchorRef.current =
				{
					entryKey: anchor.entryKey,
					contentTop: rect.top - viewport.top + scrollMetrics(scroller).scrollTop,
				};
				return true;
			}
		}
		scrollAnchorRef.current = firstPaintedRow(list, scroller, viewport, entries);
		return true;
	}, [entries]);

	const updateVisibleRange = useCallback(() =>
	{
		const list = listRef.current;
		const scroller = scrollerRef.current;
		if (!list || !scroller || entries.length === 0 || !holdScrollAnchor()) return;
		// The persistent main element is still at the departed page's zero offset
		// until router restoration runs. Keep the saved window through that interval.
		if (restoringRangeRef.current && scroller.scrollTop === 0) return;
		restoringRangeRef.current = false;
		const viewport = scrollerViewport(scroller);
		const listTop = list.getBoundingClientRect().top;
		const viewportStart = Math.max(0, viewport.top - listTop);
		const viewportEnd = Math.max(viewportStart, viewport.top + viewport.height - listTop);
		const nextRange = rangeForViewport(prefixHeights, viewportStart, viewportEnd);
		setRange((current) =>
			current.startIndex === nextRange.startIndex && current.endIndex === nextRange.endIndex
				? current
				: nextRange,
		);
	}, [entries, prefixHeights, holdScrollAnchor]);

	useLayoutEffect(() =>
	{
		// A committed window can mount rows whose estimates were wrong. Hold the reader's
		// row, then measure those rows now so the window grows to cover the viewport
		// before paint rather than a frame later through the resize observer.
		const list = listRef.current;
		if (!list || !holdScrollAnchor()) return;
		let changed = false;
		for (const row of transcriptRows(list))
		{
			const entry = entries[Number(row.dataset["transcriptEntryIndex"])];
			if (!entry) continue;
			const height = row.getBoundingClientRect().height;
			if (height === 0) continue;
			const previousHeight = measuredHeightsRef.current.get(entry.key) ?? estimateHeight(entry);
			if (Math.abs(previousHeight - height) < 0.5) continue;
			measuredHeightsRef.current.set(entry.key, height);
			changed = true;
		}
		if (changed) setMeasuredHeights(new Map(measuredHeightsRef.current));
	}, [entries, range.startIndex, range.endIndex, measuredHeights, holdScrollAnchor, estimateHeight]);

	useLayoutEffect(() =>
	{
		const list = listRef.current;
		if (!list) return undefined;
		const scroller = findScrollContainer(list);
		scrollerRef.current = scroller;
		updateVisibleRange();
		const frame = restoringRangeRef.current ? requestAnimationFrame(updateVisibleRange) : undefined;
		// Commit the window inside the scroll event, ahead of this frame's paint. A
		// scheduled render lands a frame later, after the scrolled-to spacer paints blank.
		const onScroll = () =>
		{
			flushSync(updateVisibleRange);
		};
		scroller.addEventListener(
			"scroll",
			onScroll,
			{
				passive: true,
			},
		);
		window.addEventListener(
			"resize",
			updateVisibleRange,
			{
				passive: true,
			},
		);
		return () =>
		{
			if (frame !== undefined) cancelAnimationFrame(frame);
			scroller.removeEventListener("scroll", onScroll);
			window.removeEventListener("resize", updateVisibleRange);
			scrollerRef.current = null;
		};
	}, [updateVisibleRange]);

	useLayoutEffect(() =>
	{
		const list = listRef.current;
		if (!list || typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver((observations) =>
		{
			// Expanded panes make chat inert and visibility-hidden; its rectangles are not new row measurements.
			if (inHiddenTile(list)) return;
			let changed = false;
			for (const observation of observations)
			{
				if (observation.target === list)
				{
					const {width} = list.getBoundingClientRect();
					estimateAtWidth(width);
					if (width !== measurementWidthRef.current)
					{
						// Keep the settled tile's measured rows; only its offscreen estimates follow the width.
						if (managesTileGeometry) measurementWidthRef.current = width;
						else reusableRef.current = false;
					}
					continue;
				}
				const element = observation.target;
				if (!(element instanceof HTMLElement)) continue;
				const index = Number(element.dataset["transcriptEntryIndex"]);
				const entry = entries[index];
				if (!entry) continue;
				const height = observation.borderBoxSize[0]?.blockSize ?? element.getBoundingClientRect().height;
				const previousHeight = measuredHeightsRef.current.get(entry.key) ?? estimateHeight(entry);
				if (Math.abs(previousHeight - height) < 0.5) continue;
				measuredHeightsRef.current.set(entry.key, height);
				changed = true;
			}
			if (!changed) return;
			holdScrollAnchor();
			setMeasuredHeights(new Map(measuredHeightsRef.current));
		});
		observer.observe(list);
		for (const element of transcriptRows(list))
		{
			observer.observe(element);
		}
		return () =>
		{
			observer.disconnect();
		};
	}, [
		entries,
		range.startIndex,
		range.endIndex,
		managesTileGeometry,
		holdScrollAnchor,
		estimateHeight,
		estimateAtWidth,
	]);

	useLayoutEffect(() =>
	{
		if (
			rangeSyncInputsRef.current.heights === measuredHeights &&
			rangeSyncInputsRef.current.update === updateVisibleRange
		)
		{
			// A plain range commit must not re-derive the range in the same frame: on a cold
			// deep link each mounted tail row clamps the scroller, cascading window swaps
			// before paint that register as layout shift. Scroll events and measurements drive it.
			return;
		}
		rangeSyncInputsRef.current =
		{
			heights: measuredHeights,
			update: updateVisibleRange,
		};
		updateVisibleRange();
	}, [measuredHeights, updateVisibleRange]);

	useEffect(() =>
	{
		function requestJump(event: Event)
		{
			if (!(event instanceof CustomEvent) || typeof event.detail !== "number") return;
			const recordIndex = event.detail;
			const entryIndex = entries.findIndex(
				(entry) => entry.startRecordIndex <= recordIndex && entry.endRecordIndex >= recordIndex,
			);
			if (entryIndex < 0) return;
			pendingJumpRef.current = recordIndex;
			setRange(
				{
					startIndex: Math.max(0, entryIndex - 1),
					endIndex: Math.min(entries.length, entryIndex + 2),
				},
			);
			setJumpVersion((version) => version + 1);
		}
		window.addEventListener(TRANSCRIPT_JUMP_REQUEST_EVENT, requestJump);
		return () =>
		{
			window.removeEventListener(TRANSCRIPT_JUMP_REQUEST_EVENT, requestJump);
		};
	}, [entries]);

	useLayoutEffect(() =>
	{
		const recordIndex = pendingJumpRef.current;
		const list = listRef.current;
		const scroller = scrollerRef.current;
		if (recordIndex === null || !list || !scroller) return undefined;
		const entryIndex = entries.findIndex(
			(entry) => entry.startRecordIndex <= recordIndex && entry.endRecordIndex >= recordIndex,
		);
		if (entryIndex < range.startIndex || entryIndex >= range.endIndex) return undefined;
		const viewport = scrollerViewport(scroller);
		const listOffset = list.getBoundingClientRect().top - viewport.top + scroller.scrollTop;
		scroller.scrollTop = Math.max(0, listOffset + prefixHeightAt(prefixHeights, entryIndex) - viewport.height / 2);
		const frame = requestAnimationFrame(() =>
		{
			pendingJumpRef.current = null;
			jumpToMessage(recordIndex);
			updateVisibleRange();
		});
		return () =>
		{
			cancelAnimationFrame(frame);
		};
	}, [entries, jumpVersion, prefixHeights, range.endIndex, range.startIndex, updateVisibleRange]);

	// Upstream's transcript find provider (`Mre` over `ECe`): counts every entry's prose, mounted or not,
	// and moves the window onto the entry holding the active match.
	useFindListProvider(
		{
			items: entries,
			surface: "transcript",
			getItemKey: (entry) => entry.key,
			getSearchText: searchTextFor,
			getScopeEl: () => listRef.current,
			scrollToIndex: (index) =>
			{
				const list = listRef.current;
				const scroller = scrollerRef.current;
				if (!list || !scroller) return;
				releaseEndFollow(scroller);
				const viewport = scrollerViewport(scroller);
				const listOffset = list.getBoundingClientRect().top - viewport.top + scroller.scrollTop;
				scroller.scrollTop = Math.max(
					0,
					listOffset + prefixHeightAt(prefixHeights, index) - viewport.height / 2,
				);
				updateVisibleRange();
			},
			getMountedRows: () =>
				(listRef.current ? transcriptRows(listRef.current) : []).map(
					(row) => [Number(row.dataset["transcriptEntryIndex"]), row] as const,
				),
		},
	);

	const promptIndices = useMemo(() => entries.flatMap((entry, index) => (entry.isPrompt ? [index] : [])), [entries]);
	const [promptFlash, flashPrompt] = usePromptFlash();
	/**
	 * Upstream c1c1ec7b9 `Fe`, for ⌥⌘↑ / ⌥⌘↓ and the sticky prompt: lands the row's content 20px below the
	 * scroller's top with a glide re-aimed every frame, or at once under reduced motion or when the row isn't mounted.
	 */
	const scrollToEntry = (index: number) =>
	{
		const list = listRef.current;
		const scroller = scrollerRef.current;
		const entryKey = entries[index]?.key;
		if (!list || !scroller || entryKey === undefined) return;
		const viewport = scrollerViewport(scroller);
		const clamp = (top: number) =>
			Math.max(0, Math.min(Math.max(0, scroller.scrollHeight - scroller.clientHeight), top));
		const mountedRow = () => list.querySelector(`[data-transcript-entry-index="${index}"]`);
		/**
		 * Mount the row where the estimated heights put it. Anchoring it first makes the commit that mounts it, and
		 * the ones that measure the rows around it, move the scroller with it to wherever the real heights put it.
		 */
		const mountRow = () =>
		{
			const offset = prefixHeightAt(prefixHeights, index);
			const contentTop = list.getBoundingClientRect().top - viewport.top + scroller.scrollTop + offset;
			scroller.scrollTop = clamp(contentTop - PROMPT_LANDING_OFFSET);
			prependAnchorRef.current = null;
			scrollAnchorRef.current =
			{
				entryKey,
				contentTop,
			};
			flushSync(() =>
			{
				setRange(rangeForViewport(prefixHeights, offset - PROMPT_LANDING_OFFSET, offset + viewport.height));
			});
		};
		const landing = () =>
		{
			if (mountedRow() === null) mountRow();
			const row = mountedRow();
			if (row === null) return null;
			const {scrollTop} = scroller;
			const contentTop = (row.firstElementChild ?? row).getBoundingClientRect().top - viewport.top + scrollTop;
			const top = clamp(contentTop - PROMPT_LANDING_OFFSET);
			// Once landed, hold this row rather than the one above it, whose height may still settle.
			if (Math.abs(top - scrollTop) < 1)
			{
				scrollAnchorRef.current =
				{
					entryKey,
					contentTop: row.getBoundingClientRect().top - viewport.top + scrollTop,
				};
			}
			return top;
		};
		if (scroller instanceof HTMLElement && !isMotionReduced(scroller.ownerDocument))
		{
			glideScrollTo(scroller, landing);
			return;
		}
		const top = landing();
		if (top === null) return;
		scroller.scrollTop = top;
		// Now that it is there, hold the row.
		landing();
		// Mounting the row may have measured new heights, leaving this closure's `updateVisibleRange` with the
		// offsets from before the jump. The last committed one has the offsets the row landed by.
		rangeSyncInputsRef.current.update?.();
	};
	usePromptJump(
		{
			promptIndices,
			entryOffset: (index) => prefixHeightAt(prefixHeights, index),
			viewportOffset: () =>
			{
				const list = listRef.current;
				const scroller = scrollerRef.current;
				if (!list || !scroller) return 0;
				const viewport = scrollerViewport(scroller);
				return viewport.top + stickyHeaderInset(scroller) - list.getBoundingClientRect().top;
			},
			atBottom: () =>
			{
				const scroller = scrollerRef.current;
				if (!scroller) return false;
				const {scrollHeight, scrollTop, clientHeight} = scrollMetrics(scroller);
				return scrollHeight - scrollTop - clientHeight <= PROMPT_JUMP_SLACK;
			},
			scrollToEntry: (index) =>
			{
				const entry = entries[index];
				if (entry === undefined) throw new Error(`No transcript entry at ${index}`);
				flashPrompt(entry.key);
				scrollToEntry(index);
			},
		},
	);
	const overlayHost = useContext(TranscriptOverlayHostContext);
	const stickyCandidates = useMemo(
		(): StickyPromptCandidate[] =>
			entries.flatMap((entry, index) =>
				entry.stickyText === undefined
					? []
					: [
							{
								key: entry.key,
								index,
								text: entry.stickyText,
							},
						],
			),
		[entries],
	);
	const pinnedCandidates = useMemo(
		() => (focusView ? pinnedPromptCandidates(entries, hasEarlier) : []),
		[focusView, entries, hasEarlier],
	);
	const overlayScroller = () => (listRef.current ? findScrollContainer(listRef.current) : null);

	useLayoutEffect(() =>
	{
		const index = pendingFocusIndexRef.current;
		if (index === null || index < range.startIndex || index >= range.endIndex) return;
		pendingFocusIndexRef.current = null;
		listRef.current?.querySelector<HTMLElement>(`[data-transcript-entry-index="${index}"]`)?.focus();
	}, [range.startIndex, range.endIndex]);

	/** Upstream's arrow-key turn navigation: ArrowUp/ArrowDown on a focused article move to its neighbour. */
	const focusNeighbour = useCallback(
		(event: React.KeyboardEvent<HTMLDivElement>, index: number) =>
		{
			if (event.target !== event.currentTarget) return;
			if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))
			{
				const trigger = event.currentTarget.querySelector<HTMLElement>("[data-transcript-message-menu]");
				if (trigger)
				{
					event.preventDefault();
					const rect = trigger.getBoundingClientRect();
					trigger.dispatchEvent(
						new MouseEvent(
							"contextmenu",
							{
								bubbles: true,
								cancelable: true,
								clientX: rect.left,
								clientY: rect.top,
							},
						),
					);
				}
				return;
			}
			const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
			const target = index + step;
			if (step === 0 || target < 0 || target >= entries.length) return;
			event.preventDefault();
			const mounted = listRef.current?.querySelector<HTMLElement>(`[data-transcript-entry-index="${target}"]`);
			if (mounted)
			{
				mounted.focus();
				return;
			}
			pendingFocusIndexRef.current = target;
			setRange(
				{
					startIndex: Math.max(0, target - 1),
					endIndex: Math.min(entries.length, target + 2),
				},
			);
		},
		[entries],
	);

	const startIndex = Math.min(range.startIndex, entries.length);
	const endIndex = Math.max(startIndex, Math.min(range.endIndex, entries.length));
	const totalHeight = prefixHeights.at(-1) ?? 0;
	// The last row holds the tail only while mounted; a human or marker row ends no assistant reply.
	const lastEntry = entries.at(-1);
	const tailInline =
		endIndex === entries.length &&
		lastEntry !== undefined &&
		lastEntry.kind !== "human" &&
		lastEntry.kind !== "marker";

	const runningIndex =
		focusView && turnInProgress ? entries.findLastIndex((entry) => entry.queued !== true) : undefined;

	return (
		<>
			<div
				ref={listRef}
				role="feed"
				aria-label="Chat messages"
				aria-describedby={feedHintId}
				data-testid="virtualized-transcript"
				// Upstream's feedKeyboardNav scroll margins (on its scroller; the feed matches the same articles).
				className="relative [&_[role=article]]:[scroll-margin-top:calc(max(var(--epitaxy-top-fade-height,0px),var(--fade-top,0px))+8px)] [&_[role=article]]:[scroll-margin-bottom:calc(max(var(--epitaxy-bottom-fade-height,0px)-var(--epitaxy-foot-reserve,0px),0px)+8px)]"
				onClickCapture={(event) =>
				{
					if (!(event.target instanceof Element) || !event.target.closest("[aria-expanded],summary")) return;
					reusableRef.current = false;
					// Hold the first row painted after the toggle. The row held before may lie below the toggled one, and
					// putting it back would move the toggle, or repeat the scroll a folding message makes itself.
					scrollAnchorRef.current = null;
				}}
			>
				<p id={feedHintId} className="sr-only select-none">
					Use the up and down arrow keys to move between messages.
				</p>
				<div
					aria-hidden="true"
					data-transcript-spacer="before"
					style={
					{
						height: prefixHeights[startIndex],
					}}
				/>
				{entries.slice(startIndex, endIndex).map((entry, offset) =>
				{
					const index = startIndex + offset;
					const isLast = index === entries.length - 1;
					return (
						<TranscriptFeedRow
							key={entry.key}
							entry={entry}
							index={index}
							setSize={entries.length}
							isLast={isLast}
							runs={index === runningIndex}
							tail={isLast && tailInline}
							flashNonce={promptFlash?.entryKey === entry.key ? promptFlash.nonce : undefined}
							onArrowKey={focusNeighbour}
						/>
					);
				})}
				<div
					aria-hidden="true"
					data-transcript-spacer="after"
					style={
					{
						height: totalHeight - prefixHeightAt(prefixHeights, endIndex),
					}}
				/>
				{/* Upstream XOe: the 1px mark at the bottom of the last row that the jump control measures. The
				    composer dock is laid out below the feed, so no bottom offset is needed. */}
				<div
					aria-hidden="true"
					data-testid="transcript-end-sentinel"
					className="absolute bottom-0 start-0 h-px w-full pointer-events-none"
				/>
			</div>
			{!tailInline && <TranscriptTail />}
			{focusView && <FocusAnswerRest entries={entries} responding={turnInProgress} pinRef={followPinRef} />}
			{overlayHost !== null &&
				createPortal(
					focusView ? (
						<PinnedPromptOverlay
							key={`pinned-${scrollKey}`}
							candidates={pinnedCandidates}
							scroller={overlayScroller}
							scrollKey={scrollKey}
							sessionId={sessionId}
							hasEarlier={hasEarlier}
							oldestKey={entries[0]?.key}
							scrollToEntry={scrollToEntry}
						/>
					) : (
						<StickyPromptOverlay
							candidates={stickyCandidates}
							scroller={overlayScroller}
							scrollKey={scrollKey}
							scrollToEntry={scrollToEntry}
						/>
					),
					overlayHost,
				)}
		</>
	);
}

/**
 * The id of the call that ends a still-running turn: the last visible line's last block, past
 * thinking and blank text, is that call's tool_use. Null once the turn settles or moves on.
 */
function heldImagesCallId(
	lines: readonly SessionLine[],
	renderProps: LineRenderProps,
	verbose: boolean,
	turnInProgress: boolean,
): string | null
{
	if (!turnInProgress) return null;
	const last = lines.findLast((line) => isLineVisible(line, renderProps, verbose));
	if (last?.type !== "assistant") return null;
	const content = last.message?.content;
	if (!Array.isArray(content)) return null;
	const tail = content.findLast(
		(block) => block.type !== "thinking" && !(block.type === "text" && block.text.trim() === ""),
	);
	return tail?.type === "tool_use" ? tail.id : null;
}

/**
 * The expansion key of the thinking block a still-running turn is streaming: the last visible line's last block,
 * past blank text, is thinking. Null once the turn settles or moves on.
 */
function liveThinkingKey(
	lines: readonly SessionLine[],
	renderProps: LineRenderProps,
	verbose: boolean,
	turnInProgress: boolean,
): string | null
{
	if (!turnInProgress) return null;
	const last = lines.findLast((line) => isLineVisible(line, renderProps, verbose));
	if (last?.type !== "assistant") return null;
	const content = last.message?.content;
	if (!Array.isArray(content)) return null;
	const index = content.findLastIndex((block) => !(block.type === "text" && block.text.trim() === ""));
	return content[index]?.type === "thinking" ? `${last.uuid}:thinking:${index}` : null;
}

/** The thinking block the running turn is still streaming, drawn busy (see {@link liveThinkingKey}). */
const LiveThinkingContext = createContext<string | null>(null);

function SessionLineList({
	lines: chainLines,
	shouldScrollToEnd,
	measurementKey,
	measurementSource,
	turnInProgress,
	runningToolUseIds,
	hasEarlier,
	forkedFromSessionId,
	forkPoints,
	archived,
	rewindCuts,
	rewoundUuids,
	clientRows,
	renderClientRowCard,
	onLastRowUnderPrompt,
	followPinRef,
	...renderProps
}: LineRenderProps &
{
	lines: SessionLine[];
	shouldScrollToEnd: boolean;
	measurementKey: string;
	measurementSource: object | undefined;
	turnInProgress: boolean;
	runningToolUseIds: ReadonlySet<string>;
	hasEarlier: boolean;
	forkedFromSessionId: string | undefined;
	forkPoints: ReadonlyMap<number, readonly string[]>;
	archived: boolean;
	rewindCuts: ReadonlyMap<string, readonly TranscriptCut[]>;
	rewoundUuids: ReadonlySet<string>;
	clientRows: readonly ClientRow[];
	renderClientRowCard: ((row: ClientRow) => React.ReactNode) | undefined;
	onLastRowUnderPrompt: ((under: RowUnderPrompt | undefined) => void) | undefined;
	followPinRef: RefObject<FollowPin | undefined>;
})
{
	const mode = useContext(TranscriptModeContext);
	const verbose = mode === "verbose";
	const [held, setHeld] = useState<HeldAssistantFooter | null>(null);
	const [openCuts, setOpenCuts] = useState<ReadonlySet<string>>(() => new Set());
	const rewind = useMemo(
		() => rewindLayout(chainLines, rewindCuts, rewoundUuids, verbose, openCuts),
		[chainLines, rewindCuts, rewoundUuids, verbose, openCuts],
	);
	const toggleCut = useCallback((replacementUuid: string) =>
	{
		setOpenCuts((open) =>
		{
			const next = new Set(open);
			if (!next.delete(replacementUuid)) next.add(replacementUuid);
			return next;
		});
	}, []);
	const {lines} = rewind;
	const pinnedChapters = useSessionChapters(renderProps.sessionId).userChapters;
	const renderRewindMarkers = (anchor: number) =>
		rewind.markersBefore
			.get(anchor)
			?.map((placement) => (
				<RewindMarker
					key={`${placement.cut.parentUuid}-${placement.cut.at}`}
					placement={placement}
					verbose={verbose}
					expanded={openCuts.has(placement.replacementUuid)}
					onToggle={toggleCut}
				/>
			));
	// `entry_warning` draws nothing: upstream's copy for it has not been captured.
	const autoDefaultNotice = useAutoModeSpawnNotice(renderProps.sessionId) === "fallback_notice" && !hasEarlier;
	const listedEntries = withClientRows(
		withRewoundRowsGreyed(
			withPinnedChapterHeadings(
				buildSessionListEntries(
					lines,
					renderProps,
					verbose,
					verbose ? null : held,
					turnInProgress,
					mode === "focus" ? runningToolUseIds : null,
					archived,
					hasEarlier ? undefined : forkedFromSessionId,
					forkPoints,
					{
						anchors: [...rewind.markersBefore.keys()].toSorted((a, b) => a - b),
						render: renderRewindMarkers,
					},
				),
				lines,
				pinnedChapters,
				renderProps.sessionId,
			),
			rewind.greyed,
		),
		lines,
		clientRows,
		renderClientRowCard,
	);
	const entries = autoDefaultNotice ? withAutoDefaultNotice(listedEntries, renderProps.sessionId) : listedEntries;
	const lastRowUnderPrompt = rowUnderPrompt(entries.at(-1));
	useEffect(() =>
	{
		onLastRowUnderPrompt?.(lastRowUnderPrompt);
	}, [onLastRowUnderPrompt, lastRowUnderPrompt]);
	const [mermaidSources] = useState(createMermaidSourceStore);
	const mermaidSourcesVersion = useSyncExternalStore(
		mermaidSources.subscribe,
		() => mermaidSources.getState().version,
		() => 0,
	);
	const searchTextFor = useMemo(() =>
	{
		void mermaidSourcesVersion;
		return entrySearchText(lines, renderProps, verbose, mermaidSources.getState().isMermaidSourceVisible);
	}, [lines, renderProps, verbose, mermaidSources, mermaidSourcesVersion]);
	const heldImagesCall = heldImagesCallId(lines, renderProps, verbose, turnInProgress);
	const liveThinking = liveThinkingKey(lines, renderProps, verbose, turnInProgress);
	const [expansionStore] = useState(() => new Map<string, ExpansionToggle>());
	const [toolOutputScrollStore] = useState(() => new Map<string, number>());
	return (
		<ExpansionStoreContext.Provider value={expansionStore}>
			<ToolOutputScrollStoreContext value={toolOutputScrollStore}>
				<MessageFoldSessionContext value={renderProps.sessionId}>
					<LiveThinkingContext.Provider value={liveThinking}>
						<HeldImagesCallContext.Provider value={heldImagesCall}>
							{/* Upstream c1c1ec7b9 provides `findEnabled` to the transcript, which registers the find provider. */}
							<FindEnabledContext value>
								<MermaidSourceStoreContext value={mermaidSources}>
									<AssistantSpanInteractions held={held} setHeld={setHeld}>
										<VirtualizedSessionEntries
											key={measurementSource === undefined ? undefined : measurementKey}
											entries={entries}
											searchTextFor={searchTextFor}
											shouldScrollToEnd={shouldScrollToEnd}
											measurementKey={measurementKey}
											measurementSource={measurementSource}
											scrollKey={renderProps.sessionId}
											sessionId={renderProps.sessionId}
											focusView={mode === "focus"}
											turnInProgress={turnInProgress}
											followPinRef={followPinRef}
											hasEarlier={hasEarlier}
										/>
									</AssistantSpanInteractions>
								</MermaidSourceStoreContext>
							</FindEnabledContext>
						</HeldImagesCallContext.Provider>
					</LiveThinkingContext.Provider>
				</MessageFoldSessionContext>
			</ToolOutputScrollStoreContext>
		</ExpansionStoreContext.Provider>
	);
}

const HOOK_WARNING_SUBTYPES = new Set(["hook_non_blocking_error"]);
const HOOK_ERROR_SUBTYPES = new Set(["hook_cancelled", "hook_blocking_error"]);
/**
 * Diagnostic rows upstream claude.ai/code never draws in Normal: the agent and
 * skill listings, batching reminders, queued commands, auto-mode markers and
 * hook-injected context. Verbose keeps them.
 */
const VERBOSE_ONLY_SUBTYPES = new Set([
	"agent_listing_delta",
	"skill_listing",
	"batching_reminder_sent",
	"total_tokens_reminder",
	"token_usage",
	"queued_command",
	"auto_mode",
	"auto_mode_exit",
	"auto_mode_rules",
	"tool_offer_record",
	"hook_additional_context",
	"workflow_size_guideline_change",
	// R5-Q5 (a): upstream draws no goal_status row; the rail's Goal card carries the goal.
	"goal_status",
]);
const STOP_HOOK_EVENTS = new Set(["Stop", "SubagentStop"]);
const SYSTEM_BANNER_SUBTYPES = new Set([
	"command_permissions",
	"deferred_tools_delta",
	"mcp_instructions_delta",
	"date_change",
	"task_reminder",
	"companion_intro",
	"ultrathink_effort",
	"invoked_skills",
	"edited_text_file",
	"file",
	"directory",
	"compact_file_reference",
	"selected_lines_in_ide",
	"opened_file_in_ide",
	"bash_output_audience_note",
	"credential_org",
	"date",
	"deferred_tools_record",
	"environment",
	"fork_briefing",
	"hook_permission_decision",
	"instructions",
	"model",
	"output_style",
	"output_style_instructions",
	"prompt_snapshot",
	"remote_session_change",
	"session_context",
	"silent_turn_reminder",
	"critical_system_reminder",
	"plugin_note",
	"thinking_drop",
	"thinking_stripped",
	"skill_mention",
	"inlined_image_paths",
	"session_cron_carry",
]);

interface AttachmentHead
{
	type: string | null;
	hookEvent: string | null;
	prompt: string | null;
}

function getAttachmentHead(json: string): AttachmentHead
{
	try
	{
		const parsed = asRecord(JSON.parse(json)) ?? {};
		const {type, hookEvent, prompt} = parsed;
		return {
			type: typeof type === "string" ? type : null,
			hookEvent: typeof hookEvent === "string" ? hookEvent : null,
			prompt: typeof prompt === "string" ? prompt : null,
		};
	}
	catch
	{
		return {
			type: null,
			hookEvent: null,
			prompt: null,
		};
	}
}

/** A hook's message to the user, which upstream draws as assistant prose ("PreToolUse:Bash says: …"). */
function isHookSystemMessageLine(line: SessionLine): boolean
{
	return line.type === "attachment" && getAttachmentHead(line.attachmentJson).type === "hook_system_message";
}

/**
 * Diagnostic attachments shown only in Verbose, as are subagent hand-backs the
 * turn absorbed, which upstream never receives; queued task notifications fold
 * into the tool group.
 */
function isVerboseOnlyAttachment({type, hookEvent, prompt}: AttachmentHead): boolean
{
	if (type === "queued_command") return prompt === null || parseTaskNotification(prompt) === null;
	if (type === "hook_blocking_error") return hookEvent !== null && STOP_HOOK_EVENTS.has(hookEvent);
	return type !== null && VERBOSE_ONLY_SUBTYPES.has(type);
}

/**
 * Check whether an assistant line has content that will render.
 * Returns false when all content blocks are empty text, hidden thinking,
 * or tool_use blocks with showTools off -- avoiding blank rows.
 */
function hasAssistantVisibleContent(line: SessionLine, showThinking: boolean, showTools: boolean): boolean
{
	if (line.type !== "assistant") return true;
	// Upstream pushes the stop warning whatever the record's content, so it draws even alone.
	if (line.stopReason === "prompt_injection_risk") return true;
	const content = line.message?.content;
	if (!Array.isArray(content) || content.length === 0) return false;
	if (line.stopReason === "refusal") return true;

	const hasText = content.some(isAssistantProseBlock);
	const hasThinking =
		showThinking &&
		content.some((b) => b.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim() !== "");
	const hasMedia = content.some((b) => b.type === "image" || b.type === "document");
	const hasToolUse = showTools && content.some((b) => b.type === "tool_use");

	return hasText || hasThinking || hasMedia || hasToolUse;
}

function isLineVisible(
	line: SessionLine,
	{
		showPassedHooks,
		showHookWarnings,
		showHookErrors,
		showSystemBanners,
		showTranscriptOnly,
		showThinking,
		showTools,
		toolResultMap,
	}: Pick<
		LineRenderProps,
		| "showPassedHooks"
		| "showHookWarnings"
		| "showHookErrors"
		| "showSystemBanners"
		| "showTranscriptOnly"
		| "showThinking"
		| "showTools"
		| "toolResultMap"
	>,
	verbose: boolean,
): boolean
{
	if (line.type === "agent-name" || line.type === "agent-color" || line.type === "permission-mode")
		return showSystemBanners;
	if (line.type === "worktree") return showSystemBanners;
	// Upstream always draws its "Claude Code notice" rows; no banner setting hides them.
	if (line.type === "hook-notice") return true;
	if (line.type === "system")
	{
		if (line.subtype === "stop_hook_summary") return verbose;
		if (!verbose && contextUsageOf(line) !== null) return true;
		return showSystemBanners;
	}
	if (line.type === "attachment")
	{
		if (line.contextRefresh !== undefined) return true;
		const head = getAttachmentHead(line.attachmentJson);
		if (isVerboseOnlyAttachment(head)) return verbose;
		const subtype = head.type;
		if (subtype === "hook_success") return showPassedHooks;
		if (subtype && HOOK_WARNING_SUBTYPES.has(subtype)) return showHookWarnings;
		if (subtype && HOOK_ERROR_SUBTYPES.has(subtype)) return showHookErrors;
		if (subtype && SYSTEM_BANNER_SUBTYPES.has(subtype)) return showSystemBanners;
	}
	if (
		line.type === "user" &&
		line.isVisibleInTranscriptOnly === true &&
		line.isCompactSummary !== true &&
		!showTranscriptOnly
	)
	{
		return false;
	}
	if (line.type === "user")
	{
		const kind = classifyUserContent(line);
		// Upstream draws nothing for an interruption, so outside Verbose it must not break a reply boundary either.
		if (kind === "request-interrupted") return verbose;
		// UserEntry draws nothing for these in any mode, so an entry would only defeat the reply boundary.
		if (kind === "tool-result-only" || kind === "slash-command-body") return false;
	}
	// A chapter heading is transcript content, not a tool, so hiding tools keeps it; a swallowed call never draws.
	const chapter = chapterLineDisposition(line, toolResultMap);
	if (chapter?.kind === "heading") return true;
	if (chapter?.kind === "drop") return false;
	if (!hasAssistantVisibleContent(line, showThinking, showTools)) return false;
	return true;
}

/**
 * Top-level switching function: reads line.type and delegates to
 * per-type entry components. Returns null when there is nothing to render
 * (e.g. tool-only assistant turns with showTools off).
 * Not a React component — no hooks, so it is safe to call as a plain function
 * and inspect the return value before deciding whether to render the wrapper div.
 */
function renderSessionMessage({
	line,
	sessionId,
	toolResultMap,
	subagentLookup,
	isSubagentSession,
	showThinking,
	showTools,
	showCompactSummaries,
	allowedImageRoots,
	nextLine,
}: LineRenderProps &
{
	line: SessionLine;
	nextLine?: SessionLine | undefined;
})
{
	const sourceSessionId = getSourceSessionId(line, sessionId);

	switch (line.type)
	{
		case "user":
			return (
				<UserEntry
					line={line}
					sessionId={sourceSessionId}
					nextLine={nextLine}
					isSubagentSession={isSubagentSession}
					showCompactSummaries={showCompactSummaries}
					allowedImageRoots={allowedImageRoots}
				/>
			);
		case "assistant":
			return (
				<AssistantEntry
					line={line}
					sessionId={sourceSessionId}
					toolResultMap={toolResultMap}
					subagentLookup={subagentLookup}
					showThinking={showThinking}
					showTools={showTools}
				/>
			);
		case "agent-name":
			return <Banner icon={<Bot className="h-3.5 w-3.5" />} label={line.agentName} />;
		case "agent-color":
			return <Banner icon={<Palette className="h-3.5 w-3.5" />} label={`Agent color: ${line.agentColor}`} />;
		case "permission-mode":
			return <Banner icon={<Lock className="h-3.5 w-3.5" />} label={`Permission mode: ${line.permissionMode}`} />;
		case "artifact-link":
			return <ArtifactLinkBanner line={line} />;
		case "artifact-watch":
			return <ArtifactWatchBanner line={line} />;
		case "continued-in":
			return <ContinuedInBanner line={line} />;
		case "derived-from":
			return <DerivedFromBanner line={line} />;
		case "background-launch":
			return <BackgroundLaunchBanner line={line} />;
		case "queued-task-notification":
			// buildSessionListEntries draws the ones upstream shows as task-event rows.
			return null;
		case "queued-prompt":
			// buildSessionListEntries draws waiting rows at the transcript tail.
			return null;
		case "attachment":
			return (
				<AttachmentBanner
					attachmentJson={line.attachmentJson}
					sessionId={sourceSessionId}
					uuid={line.uuid}
					rendered={line.rendered}
					renderedInHumanTurn={line.renderedInHumanTurn}
					renderedRole={line.renderedRole}
					absorbedMidTurn={line.absorbedMidTurn}
					sameAsDescriptions={line.sameAsDescriptions}
				/>
			);
		case "system":
			return <SystemBanner line={line} sessionId={sourceSessionId} />;
		case "prompt-blocked":
			return <PromptBlockedForLine line={line} sessionId={sourceSessionId} />;
		case "hook-notice":
			return <HookNoticeForLine notices={line.notices} />;
		case "worktree":
			return (
				<Banner icon={<GitBranch className="h-3.5 w-3.5" />} label={`Worktree: ${line.worktreeName}`}>
					<span className="font-mono text-t6" title={`main repo: ${line.originalCwd}`}>
						{line.originalBranch !== undefined && line.originalBranch !== line.worktreeBranch
							? `${line.originalBranch} → ${line.worktreeBranch}`
							: line.worktreeBranch}
					</span>
					{line.originalHeadCommit !== undefined && (
						<span className="font-mono text-t6" title={line.originalHeadCommit}>
							{line.originalHeadCommit.slice(0, 7)}
						</span>
					)}
					{line.enteredExisting === true && <span className="text-t6">entered existing</span>}
				</Banner>
			);
		case "unparsed":
			return (
				<Banner
					icon={<FileWarning className="h-3.5 w-3.5" />}
					label={`Unreadable ${line.recordType ?? "record"}`}
				>
					<span className="font-mono text-t6" title={line.issues.join("\n")}>
						{line.issues[0] ?? "did not match the transcript schema"}
					</span>
				</Banner>
			);
		default:
			return assertNever(line);
	}
}

type UserContentKind =
	| "command"
	| "bash"
	| "text"
	| "tool-result-only"
	| "request-interrupted"
	| "compact-summary"
	| "stop-hook"
	| "slash-command-body"
	| "peer-message"
	| "peer-card";

function getUserContentText(line: MessageSessionLine): string
{
	const content = line.message?.content;
	if (!content) return "";
	if (typeof content === "string") return content;
	const parts: string[] = [];
	for (const block of content)
	{
		if (block.type === "text" && typeof block.text === "string")
		{
			parts.push(block.text);
		}
	}
	return parts.join("\n").trim();
}

function imageBlockSource({
	source,
}: Extract<
	SessionContentBlock,
	{
		type: "image";
	}
>): string
{
	return `data:${source.media_type};base64,${source.data}`;
}

function hasDocumentBlock(line: MessageSessionLine): boolean
{
	const content = line.message?.content;
	if (!content || typeof content === "string") return false;
	return content.some((block) => block.type === "document");
}

/**
 * Classify a user line's content: is it a command, bash input/output, or regular text?
 */
function classifyUserContent(line: MessageSessionLine): UserContentKind
{
	const content = line.message?.content;
	if (!content) return "text";

	const text = getUserContentText(line);

	// Compact-summary: explicit flags trump everything.
	if (line.isCompactSummary === true || line.isVisibleInTranscriptOnly === true)
	{
		return "compact-summary";
	}

	// Request-interrupted: detect by content text shape.
	if (text && isRequestInterrupted(text))
	{
		return "request-interrupted";
	}

	// The CLI injects peer messages as meta user lines, so a user quoting the envelope stays text.
	if (line.isMeta === true && parsePeerMessage(text, line.peerOrigin) !== null) return "peer-message";

	if (isOriginlessTeammateMessage(text, line)) return "peer-card";

	// Document attachments are always user-initiated, even when isMeta is set —
	// otherwise an isMeta line is either stop-hook feedback or a slash-command body.
	if (line.isMeta === true && !hasDocumentBlock(line))
	{
		if (text.startsWith("Stop hook feedback:")) return "stop-hook";
		return "slash-command-body";
	}

	// A later command of a stacked prompt ("/a /b"): the stack's first line already shows the typed input.
	if (line.stackedExpansion === true) return "slash-command-body";

	if (typeof content === "string")
	{
		if (parseCommandBlock(content)) return "command";
		if (parseBashInput(content)) return "bash";
		if (parseBashOutput(content)) return "bash";
		return "text";
	}

	// Array content: check for command or bash blocks, or tool_result only
	let hasCommand = false;
	let hasBash = false;
	let hasText = false;
	let hasToolResult = false;
	for (const block of content)
	{
		if (block.type === "text" && typeof block.text === "string")
		{
			if (parseCommandBlock(block.text)) hasCommand = true;
			else if (parseBashInput(block.text)) hasBash = true;
			else if (parseBashOutput(block.text)) hasBash = true;
			else if (block.text.includes("<local-command-caveat>"))
			{
				// skip caveat blocks
			}
			else
			{
				const cleaned = stripCommandTags(block.text);
				if (cleaned) hasText = true;
			}
		}
		else if (block.type === "tool_result")
		{
			hasToolResult = true;
		}
		else if (block.type === "image" || block.type === "document")
		{
			hasText = true;
		}
	}

	if (hasCommand) return "command";
	if (hasBash) return "bash";
	if (hasText) return "text";
	if (hasToolResult) return "tool-result-only";
	return "text";
}

function UserEntry({
	line,
	sessionId,
	nextLine,
	isSubagentSession,
	showCompactSummaries,
	allowedImageRoots,
}: {
	line: MessageSessionLine;
	sessionId: string;
	nextLine?: SessionLine | undefined;
	isSubagentSession: boolean;
	showCompactSummaries: boolean;
	allowedImageRoots: readonly string[];
})
{
	const kind = classifyUserContent(line);

	if (line.isCompactSummary === true && !showCompactSummaries)
	{
		return <CompactSummaryStub line={line} sessionId={sessionId} allowedImageRoots={allowedImageRoots} />;
	}

	if (kind === "command")
	{
		return <CommandEntry line={line} sessionId={sessionId} />;
	}

	// Carded turns (upstream code-core `tbe`/`ebe`): the card lands in the trailing strip, with no frame above.
	// Upstream annotates a carded non-synthetic turn with ["copy"], but p8 drops it (shared-80 `Gq`: none of the
	// turn's items is text, an attachment or a placed card) and its extras/receipt slots skip carded turns, so no
	// Copy toolbar, timestamp or frame mounts and the strip never gets its mt-5 (user-carded-turn-copy-actions).
	if (kind === "bash")
	{
		const coalesceNext = hasBashInput(line) && nextLine?.type === "user" && hasBashOutput(nextLine);
		const outputLine = coalesceNext ? nextLine : undefined;
		const bash = extractBash(line, outputLine);
		if (!bash.command && !bash.stdout && !bash.stderr) return null;
		return (
			<UserTurn
				text={bash.command}
				turnKey={line.turnKey ?? line.uuid}
				trailing={
					<ToolCallIdContext value={line.uuid ?? null}>
						<BashCard bash={bash} line={line} outputUuid={outputLine?.uuid} sessionId={sessionId} />
					</ToolCallIdContext>
				}
			/>
		);
	}

	// Upstream never shows the CLI-injected skill expansion or meta notes; the invoking prompt stands alone.
	if (kind === "tool-result-only" || kind === "slash-command-body")
	{
		return null;
	}

	// Upstream's peer-only user entry (c01e7498d, `code.user.peer`): rows in a gap-1 column, no bubble.
	// Upstream gives this row no heading text, so it mounts no sr-only h3.
	if (kind === "peer-message")
	{
		const message = parsePeerMessage(getUserContentText(line), line.peerOrigin);
		return message === null ? null : (
			<UserTurn
				turnKey={line.turnKey ?? line.uuid}
				trailing={
					<div className="flex flex-col gap-1 w-full">
						<PeerMessageRow message={message} sentAt={line.timestamp} />
					</div>
				}
			/>
		);
	}

	if (kind === "peer-card")
	{
		const text = cleanPromptText(getUserContentText(line)).trim();
		return (
			<UserTurn
				text={text}
				turnKey={line.turnKey ?? line.uuid}
				trailing={<PeerFallbackCard kind="teammate" content={text} />}
			/>
		);
	}

	if (isSubagentSession)
	{
		return <SubagentPromptEntry line={line} sessionId={sessionId} />;
	}

	if (kind === "stop-hook") return <StopHookMarker line={line} />;

	if (isKeyOf(LABEL_BY_KIND, kind))
	{
		const label = LABEL_BY_KIND[kind];
		return (
			<LabeledAutomatedEntry
				line={line}
				sessionId={sessionId}
				label={label}
				allowedImageRoots={allowedImageRoots}
			/>
		);
	}

	const {replyQuote, pieces, images, files, excerpts, annotations} = userContentParts(line, allowedImageRoots);

	const turnKey = line.turnKey ?? line.uuid;
	const row = (
		<UserTurn text={messageText(line)} turnKey={turnKey}>
			<TranscriptMessageMenu
				speaker="user"
				sessionId={sessionId}
				uuid={line.uuid}
				markdown={messageText(line)}
				render={<UserMessageColumn turnKey={turnKey} className={USER_MESSAGE_CLASS} />}
			>
				<UserAttachments images={images} sessionId={sessionId} />
				<MessageQuoteTiles files={files} snippets={excerpts} annotations={annotations} />
				<PromptBubble
					line={line}
					sessionId={sessionId}
					className={USER_BUBBLE_CLASS}
					replyQuote={replyQuote}
					pieces={pieces}
					derived={false}
				/>
				<UserTurnActions line={line} sessionId={sessionId} readByClaude />
			</TranscriptMessageMenu>
		</UserTurn>
	);
	return line.absorbedPrompt === true ? <AbsorbedPromptActions>{row}</AbsorbedPromptActions> : row;
}

const ABSORBED_REWIND_REASON = "Rewind isn't available for a message sent mid-turn";

/**
 * A prompt absorbed mid-turn exists only as a queued_command attachment, which the CLI's rewind picker
 * (`mmo` in 2.1.317: `type==="user"` records only) never lists, so Rewind to here stays visible but disabled.
 */
function AbsorbedPromptActions({children}: {children: ReactNode})
{
	const actions = useContext(TranscriptActionsContext);
	const value = useMemo(
		() => (
		{
			...actions,
			rewindDisabledReason: ABSORBED_REWIND_REASON,
		}),
		[actions],
	);
	return <TranscriptActionsContext.Provider value={value}>{children}</TranscriptActionsContext.Provider>;
}

type LabeledKind = "request-interrupted" | "compact-summary";

const LABEL_BY_KIND: Record<LabeledKind, string> =
{
	"request-interrupted": "Request interrupted",
	"compact-summary": "Compact summary",
};

const STOP_HOOK_PREFIX_RE = /^Stop hook feedback:\s*/;
const STOP_HOOK_LABEL = "Hook re-prompted Claude";

/**
 * Upstream's "Hook re-prompted Claude" marker: a muted 24px disclosure in the
 * assistant column whose body is the hook's feedback without its prefix.
 */
/** Each notice of a rolled-up "Claude Code notice" line as its own event step in the tool run (upstream `NQ`/`afe`). */
function ClaudeCodeNoticeSteps({notice}: {notice: ClaudeCodeNotice})
{
	return notice.notices.map((hookNotice, index) => (
		<ClaudeCodeNoticeStep key={hookNotice.uuid ?? index} notice={hookNotice} />
	));
}

const CLAUDE_CODE_NOTICE_LABEL = "Claude Code notice";

function ClaudeCodeNoticeStep({notice}: {notice: ClaudeCodeNotice["notices"][number]})
{
	const [expanded, setExpanded] = useState(false);
	const rowCut = useRowCut(true, CLAUDE_CODE_NOTICE_LABEL);
	return (
		<Collapsible.Root
			open={expanded}
			onOpenChange={setExpanded}
			data-hook-notice-step=""
			className="flex flex-col w-full min-w-0 py-px"
		>
			<Collapsible.Trigger
				hideCaret
				data-cds-row=""
				className={`group/step flex ${TURN_STATUS_ROW_LAYOUT} items-center gap-g2 text-left ${TURN_STATUS_ROW_FOCUS_RING}`}
			>
				<span ref={rowCut} className="text-body min-w-0 truncate text-secondary">
					{CLAUDE_CODE_NOTICE_LABEL}
				</span>
				<span className={`shrink-0 text-secondary ${TURN_STATUS_ROW_CHEVRON_ANCHOR}`}>
					<ChevronIcon expanded={expanded} size={12} />
				</span>
			</Collapsible.Trigger>
			<Collapsible.Panel>
				<div data-hook-notice-step-body="" className="flex flex-col gap-1 ps-p8">
					<HookNoticeLine notice={notice} markWarning />
				</div>
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

function StopHookMarker({line}: {line: MessageSessionLine})
{
	const [expanded, setExpanded] = useState(false);
	const bodyId = useId();
	const rowCut = useRowCut(true, STOP_HOOK_LABEL);
	const feedback = getUserContentText(line).replace(STOP_HOOK_PREFIX_RE, "");

	return (
		<div data-stop-hook-marker="" className="flex flex-col w-full min-w-0 py-px">
			<button
				type="button"
				aria-expanded={expanded}
				aria-controls={expanded ? bodyId : undefined}
				onClick={() =>
				{
					setExpanded(!expanded);
				}}
				data-cds-row=""
				className={`group/step flex ${TURN_STATUS_ROW_LAYOUT} items-center gap-g2 text-left ${TURN_STATUS_ROW_FOCUS_RING}`}
			>
				<span ref={rowCut} className="text-body min-w-0 truncate text-secondary">
					{STOP_HOOK_LABEL}
				</span>
				<span className={`shrink-0 text-secondary ${TURN_STATUS_ROW_CHEVRON_ANCHOR}`}>
					<ChevronIcon expanded={expanded} size={12} />
				</span>
			</button>
			{expanded && (
				<div id={bodyId} className="break-words ps-1">
					<div className="pt-1">
						<div className="font-mono text-caption text-secondary whitespace-pre-wrap break-all select-text">
							{feedback}
						</div>
					</div>
				</div>
			)}
		</div>
	);
}

/** The compaction a compact summary continues from: its boundary's metadata, keyed by the summary's line. */
/**
 * The one error line drawn as the full card: upstream's `G_e` keeps the card
 * for the last error item of the last entry and collapses every other error
 * to its marker. The last entry ends at the latest prompt, so an error before
 * that prompt has no full card. It carries the live session's recovery
 * handlers for that card.
 */
/** Upstream `Xu`'s closing line and the last entry it closes, null when that entry isn't an assistant reply. */
const ClosingLineContext = createContext<
{
	line: SessionLine | null;
	content: React.ReactNode;
}>(
	{
		line: null,
		content: null,
	},
);

const LastErrorLineContext = createContext<
{
	line: SessionLine | null;
	recovery: ApiErrorRecovery | undefined;
	/** The hook-blocked prompt that is the transcript's last entry, drawn as the full card. */
	blockedLine: SessionLine | null;
	/** When the session's latest successful `/login` finished; older auth errors collapse to "Signed in again". */
	reloginAt: number | null;
}>(
	{
		line: null,
		recovery: undefined,
		blockedLine: null,
		reloginAt: null,
	},
);

function HookNoticeForLine({
	notices,
}: {
	notices: Extract<
		SessionLine,
		{
			type: "hook-notice";
		}
	>["notices"];
})
{
	const verbose = useContext(TranscriptModeContext) === "verbose";
	return <HookNoticeRow notices={notices} verbose={verbose} />;
}

function isErrorLine(line: SessionLine): boolean
{
	return line.type === "assistant" && (line.isApiErrorMessage === true || line.stopReason === "refusal");
}

function lastErrorLine(lines: readonly SessionLine[]): SessionLine | null
{
	for (const line of lines.toReversed())
	{
		if (isErrorLine(line)) return line;
		// A blocked prompt ends the turn like a prompt does (upstream `cd`).
		if (isPromptLine(line) || line.type === "prompt-blocked") return null;
	}
	return null;
}

/**
 * The hook-blocked prompt when it is the transcript's last entry: no later user or
 * assistant entry or block (system and attachment records don't count).
 */
function lastEntryPromptBlocked(lines: readonly SessionLine[]): SessionLine | null
{
	const last = lines.findLast(
		(line) =>
			line.type === "assistant" ||
			line.type === "prompt-blocked" ||
			(line.type === "user" && line.isMeta !== true),
	);
	return last?.type === "prompt-blocked" ? last : null;
}

const CompactBoundaryContext = createContext<
	ReadonlyMap<
		number,
		{
			meta: CompactMetadata;
		}
	>
>(new Map());

/**
 * Pair each compact summary with the `compact_boundary` record written just
 * before it, looking back past other system and attachment records.
 */
function compactBoundariesBySummary(lines: readonly SessionLine[]): ReadonlyMap<
	number,
	{
		meta: CompactMetadata;
	}
>
{
	const bySummary = new Map<
		number,
		{
			meta: CompactMetadata;
		}
	>();
	let boundary:
	{
		meta: CompactMetadata;
	} | null = null;
	for (const line of lines)
	{
		if (line.type === "system" && line.subtype === "compact_boundary")
		{
			boundary =
			{
				meta: line.compactMetadata,
			};
		}
		else if (line.type === "user" && line.isCompactSummary === true)
		{
			if (boundary !== null) bySummary.set(line.lineIndex, boundary);
			boundary = null;
		}
		else if (line.type === "user" || line.type === "assistant")
		{
			boundary = null;
		}
	}
	return bySummary;
}

/**
 * Upstream's compaction status row, "Compacted session · saved 260.8K tokens",
 * a plain marker as upstream draws it; Verbose keeps the compact-summary text
 * behind it as the expandable body.
 */
function CompactedSessionStatus({
	label,
	line,
	sessionId,
	allowedImageRoots,
}: {
	label: string;
	line: MessageSessionLine;
	sessionId: string;
	allowedImageRoots: readonly string[];
})
{
	const [expanded, setExpanded] = useState(false);
	const bodyId = useId();
	const verbose = useContext(TranscriptModeContext) === "verbose";
	const rowCut = useRowCut(true, label);
	if (!verbose)
	{
		return (
			<TurnStatusFrame leading={false}>
				<div data-turn-status="" data-find-omitted="" className={TURN_STATUS_CLASS}>
					<div data-turn-status-marker="" data-cds-row="" className={`flex ${TURN_STATUS_ROW_LAYOUT}`}>
						<span ref={rowCut} className="text-body min-w-0 truncate text-ink-muted">
							{label}
						</span>
					</div>
				</div>
			</TurnStatusFrame>
		);
	}
	return (
		<TurnStatusFrame leading={false}>
			<div data-turn-status="" data-find-omitted="" className={TURN_STATUS_CLASS}>
				<button
					type="button"
					aria-expanded={expanded}
					aria-controls={expanded ? bodyId : undefined}
					onClick={() =>
					{
						setExpanded(!expanded);
					}}
					data-cds-row=""
					className={`group/tool flex ${TURN_STATUS_ROW_LAYOUT} items-center gap-g1 text-left ${TURN_STATUS_ROW_FOCUS_RING}`}
				>
					<span ref={rowCut} className="text-body min-w-0 truncate text-secondary">
						{label}
					</span>
					<span className={`shrink-0 text-secondary ${TURN_STATUS_ROW_CHEVRON_ANCHOR}`}>
						<ChevronIcon expanded={expanded} size={14} />
					</span>
				</button>
				{expanded && (
					<CompactSummaryBody
						id={bodyId}
						line={line}
						sessionId={sessionId}
						allowedImageRoots={allowedImageRoots}
					/>
				)}
			</div>
		</TurnStatusFrame>
	);
}

/**
 * Upstream's read-only "Rewound here" TurnStatus marker at a rewind cut, with no
 * Undo link since the CLI can't undo a rewind from the browser. Verbose makes it
 * a disclosure over the abandoned rows it holds back, drawn greyed when open.
 */
function RewindMarker({
	placement,
	verbose,
	expanded,
	onToggle,
}: {
	placement: RewindMarkerPlacement;
	verbose: boolean;
	expanded: boolean;
	onToggle: (replacementUuid: string) => void;
})
{
	const rowCut = useRowCut(true, placement.label);
	if (!verbose || !placement.hasRows)
	{
		return (
			<TurnStatusFrame leading={false}>
				<div data-turn-status="" data-testid="rewind-marker" data-find-omitted="" className={TURN_STATUS_CLASS}>
					<div data-turn-status-marker="" data-cds-row="" className={`flex ${TURN_STATUS_ROW_LAYOUT}`}>
						<span ref={rowCut} className="text-body min-w-0 truncate text-ink-muted">
							{placement.label}
						</span>
					</div>
				</div>
			</TurnStatusFrame>
		);
	}
	return (
		<TurnStatusFrame leading={false}>
			<div data-turn-status="" data-testid="rewind-marker" data-find-omitted="" className={TURN_STATUS_CLASS}>
				<button
					type="button"
					aria-expanded={expanded}
					onClick={() =>
					{
						onToggle(placement.replacementUuid);
					}}
					data-cds-row=""
					className={`group/tool flex ${TURN_STATUS_ROW_LAYOUT} items-center gap-g1 text-left ${TURN_STATUS_ROW_FOCUS_RING}`}
				>
					<span ref={rowCut} className="text-body min-w-0 truncate text-secondary">
						{placement.label}
					</span>
					<span className={`shrink-0 text-secondary ${TURN_STATUS_ROW_CHEVRON_ANCHOR}`}>
						<ChevronIcon expanded={expanded} size={14} />
					</span>
				</button>
			</div>
		</TurnStatusFrame>
	);
}

/** The user row of a host-intercepted command: the command as sent, in a plain prompt bubble. */
function ClientUserRow({row}: {row: ClientRow})
{
	return (
		<UserTurn text={row.text} turnKey={row.id}>
			<UserMessageColumn turnKey={row.id} className={USER_MESSAGE_CLASS}>
				<UserBubbleBox className={USER_BUBBLE_CLASS}>
					<UserPromptText text={row.text} leading derived />
				</UserBubbleBox>
				<CopyOnlyUserMessageActions text={row.text} />
			</UserMessageColumn>
		</UserTurn>
	);
}

/**
 * Splices each client row pair (user row, then card) in after the row that draws its anchor line, in
 * send order; a row whose anchor is null or no longer drawn goes at the end, as upstream appends to
 * the bucket. Later transcript lines keep drawing below them.
 */
function withClientRows(
	entries: SessionListEntry[],
	lines: readonly SessionLine[],
	clientRows: readonly ClientRow[],
	renderCard: ((row: ClientRow) => React.ReactNode) | undefined,
): SessionListEntry[]
{
	if (clientRows.length === 0) return entries;
	const lineIndexByUuid = new Map<string, number>();
	for (const line of lines)
	{
		if ("uuid" in line && line.uuid !== undefined) lineIndexByUuid.set(line.uuid, line.lineIndex);
	}
	const rowsAfter = new Map<number, ClientRow[]>();
	for (const row of clientRows)
	{
		const anchor = row.afterUuid === null ? undefined : lineIndexByUuid.get(row.afterUuid);
		const after =
			anchor === undefined
				? entries.length - 1
				: entries.findLastIndex((entry) => entry.startRecordIndex <= anchor);
		rowsAfter.set(after, [...(rowsAfter.get(after) ?? []), row]);
	}
	const spliced: SessionListEntry[] = [...clientRowEntries(rowsAfter.get(-1), -1, renderCard)];
	for (const [index, entry] of entries.entries())
	{
		spliced.push(entry, ...clientRowEntries(rowsAfter.get(index), entry.endRecordIndex, renderCard));
	}
	return spliced;
}

/**
 * Upstream `TA`: the Auto default notice right after a new session's first real entry. Ahead of the reply, it is the
 * reply's first row and takes over its opening margin.
 */
function withAutoDefaultNotice(entries: SessionListEntry[], sessionId: string): SessionListEntry[]
{
	const anchorIndex = entries.findIndex((entry) => entry.kind !== "marker" && entry.queued !== true);
	const anchor = entries[anchorIndex];
	if (anchor === undefined) return entries;
	const [next, ...later] = entries.slice(anchorIndex + 1);
	return [
		...entries.slice(0, anchorIndex + 1),
		{
			key: `auto-mode-notice-${sessionId}`,
			startRecordIndex: anchor.endRecordIndex,
			endRecordIndex: anchor.endRecordIndex,
			isPrompt: false,
			kind: "marker",
			opensReply: next?.opensReply ?? false,
			element: (
				<div data-find-omitted="" className={TURN_GAP_CLASS}>
					<DeferredAutoModeDefaultNotice sessionId={sessionId} />
				</div>
			),
		},
		...(next === undefined
			? []
			: [
					{
						...next,
						opensReply: false,
					},
				]),
		...later,
	];
}

function clientRowEntries(
	rows: readonly ClientRow[] | undefined,
	recordIndex: number,
	renderCard: ((row: ClientRow) => React.ReactNode) | undefined,
): SessionListEntry[]
{
	if (rows === undefined) return [];
	return rows.flatMap((row): SessionListEntry[] =>
	{
		const shared =
		{
			startRecordIndex: recordIndex,
			endRecordIndex: recordIndex,
			opensReply: false,
		};
		const prompt: SessionListEntry =
		{
			...shared,
			key: `${row.id}-u`,
			isPrompt: true,
			text: row.text,
			kind: "human",
			element: <ClientUserRow row={row} />,
		};
		if (renderCard === undefined) return [prompt];
		return [
			prompt,
			{
				...shared,
				key: row.id,
				isPrompt: false,
				kind: "marker",
				element: <div className={TURN_GAP_CLASS}>{renderCard(row)}</div>,
			},
		];
	});
}

/** Greys the abandoned rows Verbose draws behind an open rewind marker. */
/**
 * Heads each pinned message's row with its chapter heading, which upstream draws just before the
 * pinned item; inside the row, so the prompt/reply boundaries the rows were built with still hold.
 */
function withPinnedChapterHeadings(
	entries: SessionListEntry[],
	lines: readonly SessionLine[],
	chapters: readonly UserChapter[],
	sessionId: string,
): SessionListEntry[]
{
	if (chapters.length === 0) return entries;
	const lineIndexByUuid = new Map<string, number>();
	for (const line of lines)
	{
		if ("uuid" in line && typeof line.uuid === "string") lineIndexByUuid.set(line.uuid, line.lineIndex);
	}
	const headingsByEntry = new Map<number, UserChapter[]>();
	for (const chapter of chapters)
	{
		const at = lineIndexByUuid.get(chapter.afterId);
		if (at === undefined) continue;
		const entryIndex = entries.findIndex((entry) => entry.startRecordIndex <= at && at <= entry.endRecordIndex);
		if (entryIndex === -1) continue;
		headingsByEntry.set(entryIndex, [...(headingsByEntry.get(entryIndex) ?? []), chapter]);
	}
	if (headingsByEntry.size === 0) return entries;
	return entries.map((entry, index) =>
	{
		const headings = headingsByEntry.get(index);
		if (headings === undefined) return entry;
		return {
			...entry,
			element: (
				<>
					{headings.map((chapter) => (
						<ChapterHeading
							key={chapter.id}
							id={chapter.id}
							title={chapter.title}
							onRename={(title) =>
							{
								renameChapter(sessionId, chapter.id, title);
							}}
						/>
					))}
					{entry.element}
				</>
			),
		};
	});
}

function withRewoundRowsGreyed(entries: SessionListEntry[], greyed: ReadonlySet<number>): SessionListEntry[]
{
	if (greyed.size === 0) return entries;
	return entries.map((entry) =>
		greyed.has(entry.startRecordIndex)
			?
				{
					...entry,
					element: (
						<div data-rewound-away="" className="opacity-60">
							{entry.element}
						</div>
					),
				}
			: entry,
	);
}

/**
 * Upstream's "Compacted conversation" marker row, keeping the local
 * compact-summary text behind it as the expandable body. A summary that follows
 * a compaction boundary reads as upstream's compaction status row instead.
 */
function CompactSummaryStub({
	line,
	sessionId,
	allowedImageRoots,
}: {
	line: MessageSessionLine;
	sessionId: string;
	allowedImageRoots: readonly string[];
})
{
	const [expanded, setExpanded] = useState(false);
	const bodyId = useId();
	const boundary = useContext(CompactBoundaryContext).get(line.lineIndex);

	if (boundary !== undefined)
	{
		return (
			<CompactedSessionStatus
				label={compactBoundaryLabel(boundary.meta)}
				line={line}
				sessionId={sessionId}
				allowedImageRoots={allowedImageRoots}
			/>
		);
	}

	return (
		<UserTurn text="Compacted conversation">
			<div className="flex flex-col w-full min-w-0">
				<MarkerDisclosureButton
					label="Compacted conversation"
					expanded={expanded}
					bodyId={bodyId}
					onToggle={() =>
					{
						setExpanded(!expanded);
					}}
				/>
				{expanded && (
					<CompactSummaryBody
						id={bodyId}
						line={line}
						sessionId={sessionId}
						allowedImageRoots={allowedImageRoots}
					/>
				)}
			</div>
		</UserTurn>
	);
}

function CompactSummaryBody({
	id,
	line,
	sessionId,
	allowedImageRoots,
}: {
	id: string;
	line: MessageSessionLine;
	sessionId: string;
	allowedImageRoots: readonly string[];
})
{
	const {replyQuote, pieces, images, files} = userContentParts(line, allowedImageRoots);

	return (
		<div id={id} className="flex justify-end pt-p6">
			<div className={USER_MESSAGE_CLASS}>
				<UserAttachments images={images} sessionId={sessionId} />
				<MessageQuoteTiles files={files} snippets={[]} />
				<PromptBubble
					line={line}
					sessionId={sessionId}
					className={AUTO_BUBBLE_CLASS}
					replyQuote={replyQuote}
					pieces={pieces}
					derived
				/>
				<UserTurnActions line={line} sessionId={sessionId} contextText="Compacted conversation" />
			</div>
		</div>
	);
}

function LabeledAutomatedEntry({
	line,
	sessionId,
	label,
	allowedImageRoots,
}: {
	line: MessageSessionLine;
	sessionId: string;
	label: string;
	allowedImageRoots: readonly string[];
})
{
	const {replyQuote, pieces, images, files} = userContentParts(line, allowedImageRoots);

	if (replyQuote === null && pieces.length === 0 && images.length === 0 && files.length === 0) return null;

	return (
		<UserTurn text={messageText(line)}>
			<div className={USER_MESSAGE_CLASS}>
				<div className="flex items-center gap-1.5 px-1">
					<span className="text-[10px] font-medium text-t6 bg-surface-0 rounded-full px-2 py-0.5">
						{label}
					</span>
				</div>
				<UserAttachments images={images} sessionId={sessionId} />
				<MessageQuoteTiles files={files} snippets={[]} />
				<PromptBubble
					line={line}
					sessionId={sessionId}
					className={AUTO_BUBBLE_CLASS}
					replyQuote={replyQuote}
					pieces={pieces}
					derived
				/>
				<UserTurnActions line={line} sessionId={sessionId} />
			</div>
		</UserTurn>
	);
}

function SubagentPromptEntry({line, sessionId}: {line: MessageSessionLine; sessionId: string})
{
	const content = line.message?.content;
	if (!content) return null;

	const textBlocks: string[] = [];
	if (typeof content === "string")
	{
		const cleaned = stripCommandTags(content);
		if (cleaned) textBlocks.push(cleaned);
	}
	else if (Array.isArray(content))
	{
		for (const block of content)
		{
			if (block.type === "text" && typeof block.text === "string")
			{
				if (block.text.includes("<local-command-caveat>")) continue;
				const cleaned = stripCommandTags(block.text);
				if (cleaned) textBlocks.push(cleaned);
			}
		}
	}

	if (textBlocks.length === 0) return null;

	return (
		<div className="flex flex-col gap-[var(--chat-item-gap)] min-w-0 select-text">
			<div className="relative border-l-2 border-accent-100 pl-3">
				<div className="flex items-center gap-1.5 mb-1">
					<span className="text-[11px] font-medium text-accent-100 bg-accent-000/10 rounded-full px-2 py-0.5">
						&#x2191; Parent Agent
					</span>
				</div>
				<div className="text-body text-primary">
					<TruncatedContent foldKey={line.uuid}>
						<MarkdownArticle markdown={textBlocks.join("\n\n")} />
					</TruncatedContent>
				</div>
				<DebugLink sessionId={sessionId} uuid={line.uuid} className="absolute top-0 right-0" />
			</div>
		</div>
	);
}

function lineMatchesBash(line: MessageSessionLine, parser: (text: string) => unknown): boolean
{
	const content = line.message?.content;
	if (typeof content === "string") return parser(content) !== null;
	if (Array.isArray(content))
	{
		return content.some((b) => b.type === "text" && typeof b.text === "string" && parser(b.text) !== null);
	}
	return false;
}

function hasBashInput(line: MessageSessionLine): boolean
{
	return lineMatchesBash(line, parseBashInput);
}

function hasBashOutput(line: MessageSessionLine): boolean
{
	return lineMatchesBash(line, parseBashOutput);
}

/** A prompt's bubble, or nothing when its attachments are all it sent. */
function PromptBubble({
	line,
	sessionId,
	className,
	replyQuote,
	pieces,
	derived,
}: {
	line: MessageSessionLine;
	sessionId: string;
	className: string;
	replyQuote: string | null;
	pieces: readonly PromptPiece[];
	derived: boolean;
})
{
	if (replyQuote === null && pieces.length === 0) return null;
	return (
		<UserBubbleBox className={className}>
			<PromptBubbleBody foldKey={line.uuid} replyQuote={replyQuote} pieces={pieces} derived={derived} />
			<DebugLink sessionId={sessionId} uuid={line.uuid} className="absolute top-1 right-1" />
		</UserBubbleBox>
	);
}

interface UserContentParts
{
	/** The reply quotes that lead the prompt's text blocks, as one quote. */
	replyQuote: string | null;
	/** The bubble's text runs and later reply quotes, across every text block. */
	pieces: PromptPiece[];
	/** Pasted and path-referenced images, for the attachments strip above the bubble. */
	images: AttachedImage[];
	/** The files the prompt starts with that no image shows, and its PDFs, as tiles before the excerpts. */
	files: SentFile[];
	/** Upstream's `<!-- attach -->` snippets, shown as Excerpt tiles above the bubble. */
	excerpts: AttachSnippet[];
	/** Upstream's `In \`path\` at line N:` diff comments, shown as Comment tiles after the excerpts. */
	annotations: DiffAnnotation[];
}

function userContentParts(line: MessageSessionLine, allowedImageRoots: readonly string[]): UserContentParts
{
	const content = line.message?.content;
	if (!content)
		return {
			replyQuote: null,
			pieces: [],
			images: [],
			files: [],
			excerpts: [],
			annotations: [],
		};

	const blocks =
		typeof content === "string"
			? [
					{
						type: "text" as const,
						text: content,
					},
				]
			: content;
	const allPieces: PromptPiece[] = [];
	const images: AttachedImage[] = [];
	const excerpts: AttachSnippet[] = [];
	const annotations: DiffAnnotation[] = [];
	const replyQuotes: string[] = [];
	const sentFiles: SentFile[] = [];
	for (const [i, block] of blocks.entries())
	{
		if (block.type === "text" && typeof block.text === "string")
		{
			if (typeof content !== "string" && block.text.includes("<local-command-caveat>")) continue;
			const {replyQuote, snippets, annotations: blockAnnotations, files, pieces} = cleanPromptParts(block.text);
			sentFiles.push(...files);
			excerpts.push(...snippets);
			annotations.push(...blockAnnotations);
			if (replyQuote !== null) replyQuotes.push(replyQuote);
			allPieces.push(...pieces);
		}
		else if (block.type === "image")
		{
			images.push(
				{
					key: `img-${i}`,
					src: imageBlockSource(block),
					label: "Attached image",
				},
			);
		}
		else if (block.type === "document")
		{
			sentFiles.push(
				{
					path: null,
					fileName: "PDF",
					isDirectory: false,
				},
			);
		}
		// tool_result blocks are intentionally skipped in user rendering
	}
	const words = allPieces.filter(({kind}) => kind === "text").map(({text}) => text);
	const pathImages = inlinePathImages(words.join("\n"), sentFiles, allowedImageRoots);
	images.push(...pathImages.images);
	return {
		replyQuote: replyQuotes.length > 0 ? replyQuotes.join("\n\n") : null,
		pieces: allPieces,
		images,
		files: pathImages.undrawnFiles,
		excerpts,
		annotations,
	};
}

/** The slash command a prompt invoked, as it was typed: a stacked prompt ("/a /b") keeps the whole of it as `rest`. */
function typedCommand(line: MessageSessionLine):
{
	name: string;
	rest: string;
}
{
	const typed = line.stackedOriginalInput === undefined ? null : splitLeadingSlashCommand(line.stackedOriginalInput);
	const command = parseCommandBlock(getUserContentText(line));
	return {
		name: (typed?.name ?? command?.name ?? "").replace(/^\//, ""),
		rest: typed?.rest ?? command?.args ?? "",
	};
}

/** A slash command prompt as typed, or null for a prompt that is not one. */
function typedCommandText(line: MessageSessionLine): string | null
{
	const {name, rest} = typedCommand(line);
	if (name === "") return null;
	return rest === "" ? `/${name}` : `/${name} ${rest}`;
}

function CommandEntry({line, sessionId}: {line: MessageSessionLine; sessionId: string})
{
	// A stacked prompt's later commands render nothing of their own.
	const {name, rest} = typedCommand(line);
	const typed = rest === "" ? `/${name}` : `/${name} ${rest}`;

	return (
		<UserTurn text={typed} turnKey={line.uuid}>
			<UserMessageColumn turnKey={line.uuid} className={USER_MESSAGE_CLASS}>
				<UserBubbleBox>
					<TruncatedContent foldKey={line.uuid}>
						<SlashCommandText name={name} rest={rest} />
					</TruncatedContent>
					<DebugLink sessionId={sessionId} uuid={line.uuid} className="absolute top-1 right-1" />
				</UserBubbleBox>
				<UserTurnActions line={line} sessionId={sessionId} contextText={typed} readByClaude />
			</UserMessageColumn>
		</UserTurn>
	);
}

interface BashParts
{
	command: string;
	stdout: string | undefined;
	stderr: string | undefined;
}

/** A `!` command's input and its (possibly coalesced) output, read from the CLI's bash tags. */
function extractBash(line: MessageSessionLine, outputLine: MessageSessionLine | undefined): BashParts
{
	const parts: BashParts =
	{
		command: "",
		stdout: undefined,
		stderr: undefined,
	};

	function read(text: string)
	{
		const bashIn = parseBashInput(text);
		if (bashIn) parts.command = bashIn.command;
		const bashOut = parseBashOutput(text);
		if (bashOut)
		{
			parts.stdout = bashOut.stdout;
			parts.stderr = bashOut.stderr;
		}
	}

	function readContent(content: string | SessionContentBlock[] | undefined)
	{
		if (!content) return;
		if (typeof content === "string")
		{
			read(content);
			return;
		}
		for (const block of content)
		{
			if (block.type === "text" && typeof block.text === "string") read(block.text);
		}
	}

	readContent(line.message?.content);
	if (outputLine) readContent(outputLine.message?.content);
	return parts;
}

function BashCard({
	bash: {command, stdout, stderr},
	line,
	outputUuid,
	sessionId,
}: {
	bash: BashParts;
	line: MessageSessionLine;
	outputUuid: string | undefined;
	sessionId: string;
})
{
	return (
		<div className="relative rounded-lg p-2 bg-surface-1 text-primary max-w-[90%] sm:max-w-[80%] md:max-w-[70%] lg:max-w-[65%] min-w-0">
			{command && (
				<div className="bg-surface-0 rounded px-2 py-1.5 font-mono text-xs flex items-start gap-2">
					<span className="text-t6">! </span>
					<span className="text-success-000 break-all flex-1">{command}</span>
					<DebugLink sessionId={sessionId} uuid={line.uuid} />
				</div>
			)}
			{stdout && (
				<div className="mt-1 relative">
					<TerminalOutput slot="stdout" content={stdout} />
					<DebugLink
						sessionId={sessionId}
						uuid={outputUuid ?? line.uuid}
						className="absolute top-1 right-1"
					/>
				</div>
			)}
			{stderr && (
				<div className="mt-1 border-l-2 border-danger-000 bg-danger-000/10 rounded-r relative">
					<TerminalOutput slot="stderr" content={stderr} />
					{!stdout && (
						<DebugLink
							sessionId={sessionId}
							uuid={outputUuid ?? line.uuid}
							className="absolute top-1 right-1"
						/>
					)}
				</div>
			)}
		</div>
	);
}

/**
 * A thinking block as upstream's thinking step, keyed per block in the session's expansion store like the tool
 * rows: closed by default and forced open in Verbose. Local extras: the duration becomes the row's tooltip and the DebugLink
 * joins the Thinking actions toolbar.
 */
function ThinkingBlock({
	thinking,
	expansionKey,
	live,
	sessionId,
	sourceUuid,
	durationMs,
}: {
	thinking: string;
	expansionKey: string;
	live: boolean;
	sessionId: string;
	sourceUuid: string | undefined;
	durationMs: number | undefined;
})
{
	const [expanded, setExpanded] = useThinkingExpansion(expansionKey);
	// Upstream's $X confirms the copy with a "Copied" toast and relabels the
	// button "Copied" for its copy hook's 2000ms default. Read the context
	// directly so a SessionChat rendered without a ToastProvider still copies.
	const toast = useContext(ToastContext);
	const handleCopied = useCallback(() =>
	{
		toast?.(
			{
				message: "Copied",
				kind: "success",
			},
		);
	}, [toast]);
	return (
		<ThinkingStep
			text={thinking}
			open={expanded}
			onOpenChange={setExpanded}
			live={live}
			title={thinkingDurationTitle(durationMs)}
			actions={
				<>
					<QuoteCopyAction quote={formatThinkingQuote(thinking)} onCopied={handleCopied} />
					<DebugLink sessionId={sessionId} uuid={sourceUuid} />
				</>
			}
		/>
	);
}

/** A thinking step row's tooltip: how long the model thought, when the turn recorded it. */
function thinkingDurationTitle(ms: number | undefined): string | undefined
{
	return ms === undefined ? undefined : thoughtDuration(ms);
}

/**
 * Renders an assistant JSONL line by iterating content blocks in original order.
 */
function AssistantEntry({
	line,
	sessionId,
	toolResultMap,
	subagentLookup,
	showThinking,
	showTools,
}: {
	line: MessageSessionLine;
	sessionId: string;
	toolResultMap: Map<string, ToolResultInfo>;
	subagentLookup: SubagentLookup;
	showThinking: boolean;
	showTools: boolean;
})
{
	const liveFailures = useLiveToolFailures(sessionId);
	const verbose = useContext(TranscriptModeContext) === "verbose";
	const opensReply = useContext(AssistantSpanEntryContext)?.opensReply === true;
	const toolCalls = useMemo(
		() => buildLineToolCalls(line, toolResultMap, liveFailures, subagentLookup),
		[line, toolResultMap, liveFailures, subagentLookup],
	);

	// Upstream appends a standalone stop_warning item after the record's content (or alone); API-error records skip it.
	const stopWarning = line.stopReason === "prompt_injection_risk" && line.isApiErrorMessage !== true;
	const rawContent = line.message?.content;
	const content = Array.isArray(rawContent) ? rawContent : [];
	if (content.length === 0 && !stopWarning)
	{
		return null;
	}

	// Upstream draws a safeguards refusal as the Message flagged card, even when its content is only empty thinking.
	const refused = line.stopReason === "refusal";
	const hasVisibleNonToolContent =
		refused ||
		stopWarning ||
		content.some(
			(b) =>
				isAssistantProseBlock(b) ||
				(b.type === "thinking" && showThinking && typeof b.thinking === "string" && b.thinking.trim() !== "") ||
				b.type === "image" ||
				b.type === "document",
		);
	const hasToolUse = toolCalls.length > 0;

	// No visible content at all -- hide the entry entirely
	if (!hasVisibleNonToolContent && !hasToolUse)
	{
		return null;
	}

	const attributionRow = <AttributionRow line={line} verbose={verbose} />;
	const requestDisclosure = verbose && line.requestRef !== undefined && (
		<DeferredApiRequestDisclosure sessionId={sessionId} requestRef={line.requestRef} />
	);

	// Only tool_use blocks -- render as a tool call section
	if (!hasVisibleNonToolContent && hasToolUse)
	{
		if (!showTools) return null;
		return (
			<>
				{attributionRow}
				<ToolCallSection
					calls={toolCalls}
					sessionId={sessionId}
					leading={opensReply && !hasAttribution(line, verbose)}
				/>
				{requestDisclosure}
			</>
		);
	}

	// Upstream draws an API error as its card alone; the raw text lives in the card's details.
	const errorText = content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
	const limitCard =
		line.isApiErrorMessage === true
			? usageLimitCard(
					line.usageLimit,
					errorText,
					Date.now(),
					line.limitModel === undefined
						? {}
						:
							{
								limitModel: line.limitModel,
							},
				)
			: null;

	// Mixed content: render each block in original order
	return (
		<div className="flex flex-col gap-[var(--chat-item-gap)] min-w-0 select-text">
			{attributionRow}
			{line.isApiErrorMessage === true &&
				(limitCard === null ? (
					<RefusalCardForLine line={line} text={errorText} />
				) : (
					<UsageLimitCardForLine line={line} text={errorText} sessionId={sessionId} />
				))}
			{(line.isApiErrorMessage === true ? content.filter((block) => block.type !== "text") : content).map(
				(block, i) => (
					<ContentBlock
						key={i}
						block={block}
						blockIndex={i}
						line={line}
						sessionId={sessionId}
						showThinking={showThinking}
						showTools={showTools}
						toolCalls={toolCalls}
					/>
				),
			)}
			{refused && line.isApiErrorMessage !== true && <RefusalCardForLine line={line} text="" />}
			{stopWarning && <StopWarningCard stopReason="prompt_injection_risk" />}
			{requestDisclosure}
		</div>
	);
}

/** Upstream draws no skill or MCP attribution, so only Verbose shows it. */
function hasAttribution(line: MessageSessionLine, verbose: boolean): boolean
{
	return verbose && (line.attributionSkill ?? line.attributionPlugin ?? line.attributionMcpServer) !== undefined;
}

/**
 * Pills attributing an assistant turn to the skill or MCP server that drove
 * it. The transcript layer dedupes consecutive identical attribution, so this
 * renders once per skill/MCP block.
 */
function AttributionRow({line, verbose}: {line: MessageSessionLine; verbose: boolean})
{
	if (!hasAttribution(line, verbose)) return null;
	const skillLabel = line.attributionSkill ?? line.attributionPlugin;
	const mcpLabel = line.attributionMcpServer
		? `${line.attributionMcpServer}${line.attributionMcpTool ? ` · ${line.attributionMcpTool}` : ""}`
		: undefined;
	return (
		<div className="flex flex-wrap gap-1.5">
			{skillLabel && (
				<span className="inline-flex items-center gap-1 text-[11px] text-t6 bg-surface-1 rounded-full px-2 py-0.5">
					<Zap className="h-3 w-3" />
					{skillLabel}
				</span>
			)}
			{mcpLabel && (
				<span className="inline-flex items-center gap-1 text-[11px] text-t6 bg-surface-1 rounded-full px-2 py-0.5">
					<Plug className="h-3 w-3" />
					{mcpLabel}
				</span>
			)}
		</div>
	);
}

/**
 * Upstream's usage-limit error card for a line: the live session's recovery when it is the last error, and
 * the session's auto-resume entry when the line is that entry's 5-hour window.
 */
function UsageLimitCardForLine({line, text, sessionId}: {line: MessageSessionLine; text: string; sessionId: string})
{
	const lastError = useContext(LastErrorLineContext);
	const entry = liveEntry(useAutoResumeEntry(sessionId), Date.now());
	const limit = line.usageLimit;
	const recovery = lastError.line === line ? lastError.recovery : undefined;
	const offered =
		recovery !== undefined &&
		limit?.rateLimitType === "five_hour" &&
		entry !== undefined &&
		entry.resetsAt === limit.resetsAt;
	return (
		<UsageLimitErrorCard
			limit={limit}
			limitModel={line.limitModel}
			text={text}
			recovery={recovery}
			autoResume={
				offered
					?
						{
							entry,
							onToggle: (checked) =>
							{
								toggleAutoResume(sessionId, checked, Date.now());
							},
						}
					: undefined
			}
		/>
	);
}

/**
 * A hook-blocked prompt: upstream's card when it is the last entry, else its marker.
 * Edit prompt shows only while the session's composer is mounted.
 */
function PromptBlockedForLine({
	line,
	sessionId,
}: {
	line: Extract<
		SessionLine,
		{
			type: "prompt-blocked";
		}
	>;
	sessionId: string;
})
{
	const {blockedLine} = useContext(LastErrorLineContext);
	const composerMounted = useHasComposer(sessionId);
	if (blockedLine !== line) return <HookBlockedPromptMarker reason={line.reason} hookWords={line.hookWords} />;
	return (
		<HookBlockedPromptCard
			entryKey={`${sessionId}:${line.uuid ?? line.lineIndex}`}
			reason={line.reason}
			hookWords={line.hookWords}
			originalPrompt={line.originalPrompt}
			promptNotTyped={line.promptNotTyped}
			onEditPrompt={composerMounted ? (text) => prefillComposer(sessionId, text) : undefined}
		/>
	);
}

/** Upstream's `Ok` gate for a line: an auth error older than the session's latest successful `/login`. */
function signedInAgain(line: MessageSessionLine, text: string, reloginAt: number | null): boolean
{
	if (reloginAt === null) return false;
	const category = apiErrorCategory(
		{
			text,
			status: line.apiErrorStatus,
			code: line.apiErrorCode,
			errorType: line.apiErrorType,
			stopReason: line.stopReason,
		},
	);
	return collapsesToSignedInAgain(
		{
			category,
			timestamp: line.timestamp,
		},
		reloginAt,
	);
}

/** Upstream `N_`: a refusal row draws the hard-block card while the host is published, else the API error card. */
function RefusalCardForLine({line, text}: {line: MessageSessionLine; text: string})
{
	const host = useContext(HardBlockHostContext);
	const legacy = <ApiErrorCardForLine line={line} text={text} />;
	if (host === null || line.stopReason !== "refusal" || line.uuid === undefined) return legacy;
	return <MessageBlockedCard host={host} uuid={line.uuid} fallback={legacy} />;
}

/** The API error card for an assistant turn flagged as an API error message, or its marker when a later error or prompt supersedes it. */
function ApiErrorCardForLine({line, text}: {line: MessageSessionLine; text: string})
{
	const lastError = useContext(LastErrorLineContext);
	const full = lastError.line === line;
	const Form = full ? ApiErrorCard : ApiErrorMarker;
	const details = line.errorDetails;
	const detailsText =
		details === undefined ? undefined : typeof details === "string" ? details : JSON.stringify(details, null, 2);
	if (signedInAgain(line, text, lastError.reloginAt)) return <SignedInAgainMarker text={detailsText ?? text} />;
	return (
		<Form
			text={text}
			{...(detailsText !== undefined &&
			{
				details: detailsText,
			})}
			{...(line.apiErrorStatus !== undefined &&
			{
				status: line.apiErrorStatus,
			})}
			{...(line.requestId !== undefined &&
			{
				requestId: line.requestId,
			})}
			{...(line.messageId !== undefined &&
			{
				messageId: line.messageId,
			})}
			{...(line.apiErrorCode !== undefined &&
			{
				code: line.apiErrorCode,
			})}
			{...(line.apiErrorType !== undefined &&
			{
				errorType: line.apiErrorType,
			})}
			{...(line.apiErrorDetailCode !== undefined &&
			{
				errorCode: line.apiErrorDetailCode,
			})}
			{...(line.stopReason !== undefined &&
			{
				stopReason: line.stopReason,
			})}
			{...(full &&
				lastError.recovery !== undefined &&
				{
					recovery: lastError.recovery,
				})}
		/>
	);
}

/**
 * Switching component for individual content blocks within an assistant message.
 */
function ContentBlock({
	block,
	blockIndex,
	line,
	sessionId,
	showThinking,
	showTools,
	toolCalls,
}: {
	block: SessionContentBlock;
	blockIndex: number;
	line: MessageSessionLine;
	sessionId: string;
	showThinking: boolean;
	showTools: boolean;
	toolCalls: ClientToolCall[];
})
{
	const liveThinking = useContext(LiveThinkingContext);
	const prose = block.type === "text" ? block.text : narrationProse(block);
	if (typeof prose === "string")
	{
		if (!prose.trim()) return null;
		return (
			<div className="relative min-w-0 text-body text-primary" data-transcript-prose>
				{/* Upstream's Wbe: transcript text items are the "diagram" context, so mermaid fences draw. */}
				<MermaidBlockIdContext value={mermaidBlockId(line.uuid, blockIndex)}>
					<ProseMarkdown markdown={prose} smartQuotes diagrams reply />
				</MermaidBlockIdContext>
				<DebugLink sessionId={sessionId} uuid={line.uuid} className="absolute top-0 right-0" />
			</div>
		);
	}

	if (block.type === "thinking" && typeof block.thinking === "string")
	{
		if (!showThinking) return null;
		// Upstream pushes no item for empty thinking, including the CLI's withheld (`thinkingDisplay: "omitted"`) text.
		if (!block.thinking.trim()) return null;
		const expansionKey = `${line.uuid}:thinking:${blockIndex}`;
		return (
			<ThinkingBlock
				thinking={block.thinking}
				expansionKey={expansionKey}
				live={liveThinking === expansionKey}
				sessionId={sessionId}
				sourceUuid={line.uuid}
				durationMs={line.thinkingDurationMs}
			/>
		);
	}

	if (block.type === "tool_use")
	{
		if (!showTools) return null;
		// Render the full tool call section when we hit the first tool_use block
		// (subsequent tool_use blocks in the same line are rendered as part of this section)
		const content = line.message?.content;
		const firstToolUseIndex = Array.isArray(content) ? content.findIndex((b) => b.type === "tool_use") : -1;
		if (blockIndex !== firstToolUseIndex) return null;
		return <ToolCallSection calls={toolCalls} sessionId={sessionId} />;
	}

	if (block.type === "image")
	{
		return (
			<div className="relative inline-block">
				<img
					src={imageBlockSource(block)}
					alt="Attachment"
					className="max-w-full max-h-96 rounded-lg border border-border shadow-sm"
				/>
				<DebugLink sessionId={sessionId} uuid={line.uuid} className="absolute top-1 right-1" />
			</div>
		);
	}

	if (block.type === "document")
	{
		return (
			<div className="relative rounded-lg px-3 py-2 bg-surface-1 text-primary flex items-center gap-1.5">
				<svg
					width="16"
					height="16"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					className="shrink-0"
				>
					<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
					<polyline points="13 2 13 9 20 9" />
				</svg>
				<span className="text-sm">PDF attached</span>
				<DebugLink sessionId={sessionId} uuid={line.uuid} className="absolute top-1 right-1" />
			</div>
		);
	}

	return null;
}

/** A row's range suffix (upstream `_`): a Read's line ranges, or a notebook run's `×N`. */
function rowRangeLabel(calls: readonly ClientToolCall[]): string | null
{
	return (
		runSuffix(
			calls.map((c) => (
			{
				name: c.name,
				input: c.input,
				readFile: c.resultMeta?.readFile,
			})),
		) ?? null
	);
}

/**
 * Tools drawn in full rather than collapsed into a summary row; `toolBucket` owns run
 * splitting, this set only picks the renderer. Their renderer owns the card shell -- upstream draws a card once per body, so the wrapper
 * here stays a bare positioning context for the DebugLink.
 */
const PROMINENT_TOOLS = new Set(["AskUserQuestion"]);

/** A prominent tool's call, unless the user withdrew the question, which upstream draws as a row. */
function isProminentCall(
	call: AskedCall &
	{
		name: string;
	},
): boolean
{
	return PROMINENT_TOOLS.has(call.name) && !isWithdrawnQuestion(call);
}

/** Upstream `nce`: the live key of a group with no call in flight. */
const SETTLED_LIVE_KEY = "settled";

/** The group's live call, and whether the group was then a sole same-target run. */
interface LiveKey
{
	key: string;
	lone: boolean;
}

/**
 * Upstream `LC(d, 650)`: the shown live key falls back to the previous running call for 650ms
 * before following a change; leaving the settled key follows at once.
 */
const LIVE_KEY_HOLD =
{
	minMs: (shown: LiveKey) => (shown.key === SETTLED_LIVE_KEY ? 0 : LABEL_HOLD_DEFAULT_MS),
	settleMs: LABEL_HOLD_DEFAULT_MS,
};

/** A turn-held key the turn has just stopped holding: it settles at once. */
const LIVE_KEY_RELEASE =
{
	minMs: 0,
	settleMs: 0,
};

function ToolCallSection({
	calls,
	sessionId,
	notices = NO_NOTICES,
	callLines = NO_CALL_LINES,
	leading = false,
}: {
	calls: ClientToolCall[];
	sessionId: string;
	notices?: readonly FoldedNotice[];
	/** Each call's record index; a folded notice draws before the calls recorded after it. */
	callLines?: ReadonlyMap<string, number>;
	/** The section is the first thing drawn in the row that opens a reply. */
	leading?: boolean;
})
{
	const prominentCalls = calls.filter(isProminentCall);
	const backgroundCalls = calls.filter((c) => !isProminentCall(c));
	const [loneBackgroundCall] = backgroundCalls;
	const queuedCallIds = useContext(QueuedCallIdsContext);
	// Upstream `pme`: every call shares one file target, so a lone file call is a run of one.
	const loneTarget =
		notices.length === 0 &&
		loneBackgroundCall !== undefined &&
		targetKey(loneBackgroundCall) !== null &&
		sameTarget(backgroundCalls);
	const sameTargetRun = loneTarget && backgroundCalls.length > 1;
	// oxlint-disable-next-line unicorn/prefer-array-find -- findLast is not in the ES2022 lib
	const liveCall = backgroundCalls.findLast(isPendingToolCall);
	const liveKey = liveCall?.id ?? SETTLED_LIVE_KEY;
	// The group's newest call that ran, which the live key holds on while the turn still works.
	const [lastRan, setLastRan] = useState(liveCall?.id);
	if (liveCall !== undefined && liveCall.id !== lastRan) setLastRan(liveCall.id);
	// Upstream `QS` never releases the held key while the turn is live and its last step is a tool (`V`).
	const turnWorking = useContext(TurnWorkingContext) !== null;
	const lastRow = useContext(TranscriptLastRowContext);
	const turnStepLive = turnWorking && lastRow;
	const turnHeldKey =
		liveCall === undefined && turnStepLive && backgroundCalls.some((c) => c.id === lastRan) ? lastRan : undefined;
	const [wasTurnHeld, setWasTurnHeld] = useState(false);
	if ((turnHeldKey !== undefined) !== wasTurnHeld) setWasTurnHeld(turnHeldKey !== undefined);
	const shownTarget = turnHeldKey ?? liveKey;
	const live = useMemo(
		() => (
		{
			key: shownTarget,
			lone: loneTarget,
		}),
		[shownTarget, loneTarget],
	);
	const held = useHeldLabel(
		live,
		shownTarget,
		wasTurnHeld && shownTarget === SETTLED_LIVE_KEY ? LIVE_KEY_RELEASE : LIVE_KEY_HOLD,
	);
	// The finished call the live key still holds on; upstream keeps its words only while it completed (`cP`).
	const heldCall =
		held.key === liveKey
			? undefined
			: backgroundCalls.find((c) => c.id === held.key && !isPendingToolCall(c) && c.isError !== true);
	// Upstream `relabelStep`: a sole run whose held member finished keeps that member's present tense.
	const heldRunCall = loneTarget && liveCall === undefined ? heldCall : undefined;
	// Upstream `subjectOf`: a group that just stopped being a sole run keeps the run's words and file.
	const handedOffCall = !loneTarget && held.lone ? heldCall : undefined;
	// Upstream holds no notices beside a queued lone row (`u2` false): they draw on their own and the row gives way.
	const queuedLoneCall =
		backgroundCalls.length === 1 &&
		loneBackgroundCall !== undefined &&
		isQueuedBehindHead(queuedCallIds, loneBackgroundCall.id, isPendingToolCall(loneBackgroundCall));
	if (queuedLoneCall && notices.length > 0)
		return (
			<>
				<BackgroundNoticeRows notices={notices} />
				{prominentCalls.map((call, i) => (
					<ToolCardBoundary key={`prominent-${i}`} resetOn={toolCardStage(call)}>
						<ProminentCall call={call} sessionId={sessionId} />
					</ToolCardBoundary>
				))}
			</>
		);
	return (
		<>
			{/* Upstream's ChatToolCard boundary wraps each whole card, keyed by its tool stage (`Vh`), and
			    a multi-call group by every call's stage (`t8`). */}
			{backgroundCalls.length === 1 && notices.length === 0 && loneBackgroundCall !== undefined && (
				<ToolCardBoundary resetOn={toolCardStage(loneBackgroundCall)}>
					<LoneToolCall
						call={loneBackgroundCall}
						heldLive={heldRunCall}
						sessionId={sessionId}
						leading={leading}
					/>
				</ToolCardBoundary>
			)}
			{sameTargetRun && (
				// Upstream draws a run of calls on one target as the group's sole step (`LQ`, `sole`).
				<ToolCardBoundary resetOn={toolGroupStage(backgroundCalls)}>
					<ToolCallRow
						call={runLabelCall(backgroundCalls)}
						run={backgroundCalls}
						heldLive={heldRunCall}
						sessionId={sessionId}
						leading={leading}
					/>
				</ToolCardBoundary>
			)}
			{(backgroundCalls.length > 1 || notices.length > 0) && !sameTargetRun && (
				<ToolCardBoundary resetOn={toolGroupStage(backgroundCalls)}>
					<ToolCallSummary
						calls={backgroundCalls}
						sessionId={sessionId}
						notices={notices}
						callLines={callLines}
						leading={leading}
						handedOff={handedOffCall}
					/>
				</ToolCardBoundary>
			)}
			{prominentCalls.map((call, i) => (
				<ToolCardBoundary key={`prominent-${i}`} resetOn={toolCardStage(call)}>
					<ProminentCall call={call} sessionId={sessionId} />
				</ToolCardBoundary>
			))}
			<ReinviteTipSlot calls={calls} />
		</>
	);
}

/** A prominent call's card: its renderer drawn in full, with the debug link in its corner. */
function ProminentCall({call, sessionId}: {call: ClientToolCall; sessionId: string})
{
	const Renderer = getCallRenderer(call);
	return (
		<div className="relative">
			<Suspense fallback={null}>
				<ToolCallIdContext value={call.id}>
					<Renderer toolCall={call} />
				</ToolCallIdContext>
			</Suspense>
			<DebugLink sessionId={sessionId} uuid={call.sourceUuid} className="absolute top-1 right-1" />
		</div>
	);
}

/**
 * Tools whose param is a file path -- shown as filename-only, in the row's own
 * sans body face but primary rather than secondary, as upstream draws it.
 */
const FILE_PARAM_TOOLS = new Set(["Read", "Edit", "MultiEdit", "NotebookEdit", "Write"]);

/**
 * Tools whose renderer body already displays the param (e.g. URL),
 * so we suppress it from the ToolCallRow header to avoid duplication.
 */
const RENDERER_HANDLES_PARAM = new Set([
	"mcp__claude-in-chrome__navigate",
	"mcp__chrome-devtools__navigate_page",
	"mcp__plugin_playwright_playwright__browser_navigate",
]);

/**
 * Tools whose row shows only their label's meta, never the raw input parameter,
 * inked text-primary as upstream draws ToolSearch's loaded tools.
 */
const META_ONLY_TOOLS = new Set(["ToolSearch"]);

/**
 * Tools whose renderer provides its own card shell (header + body).
 * These open into upstream's `Cd` body panel (`TurnStatusBodyPanel`): a
 * transparent card drawn with a hairline ring, indented past the row's mark
 * while the row is marked.
 *
 * All other tools (KeyValueCard-style) get `group/body relative flex w-full flex-col pt-p3`
 * with no inner wrapper, matching upstream claude.ai/code.
 *
 * A row nested inside a grouped tool card never gets a card either: upstream
 * draws the card once, around the group.
 */
const CARD_STYLE_TOOLS = new Set(["Bash", "Read", "Edit", "MultiEdit", "NotebookEdit", "Write"]);

/**
 * Nested bodies whose renderer emits its copy button as a row sibling of the
 * content, so the body wrapper stays a row (upstream `group/body relative flex
 * w-full pt-p3`). Every other body stacks its children in a column.
 */
const ROW_BODY_TOOLS = new Set(["Bash"]);

/**
 * Card-style tools whose body is source code: a path row over a code tile, both
 * padded by the card's cell. Bash's renderer pads its own body.
 */
const CODE_CARD_TOOLS = new Set(["Read", "Edit", "MultiEdit", "NotebookEdit", "Write"]);

/**
 * Tools upstream claude.ai/code draws as a bare label row: no chevron, no
 * aria-expanded, no disclosure -- clicking one does nothing. Their body (when
 * we still have something worth showing) renders inline, always visible.
 */
const NON_EXPANDING_TOOLS = new Set(["EnterPlanMode"]);

/** Task tools draw upstream's checklist; a call whose list is empty has nothing to disclose. */
const TASK_CHECKLIST_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskGet", "TaskList", "TaskStop"]);

function rendersEmptyBody(call: ClientToolCall): boolean
{
	return TASK_CHECKLIST_TOOLS.has(call.name) && taskChecklist(call.name, call.input).length === 0;
}

/** Tools that show inline diff stats (+N -M) in the clickable row. */
const DIFF_STAT_TOOLS = new Set(["Edit", "MultiEdit", "Write"]);

/**
 * A row's diff stat, counted as the group header counts it. Upstream draws none
 * on a call that failed, since it changed nothing, nor on one that changed no lines.
 */
function useEditDiffStats(calls: readonly ClientToolCall[]):
{
	added: number;
	removed: number;
} | null
{
	return useMemo(() =>
	{
		// Upstream leaves a run's summed diff out while any of its calls is running.
		if (calls.length > 1 && calls.some(isPendingToolCall)) return null;
		let added = 0;
		let removed = 0;
		for (const c of calls)
		{
			if (!DIFF_STAT_TOOLS.has(c.name) || c.isError === true) continue;
			const stats = diffStatsForCall(c);
			added += stats.added;
			removed += stats.removed;
		}
		return added === 0 && removed === 0
			? null
			:
				{
					added,
					removed,
				};
	}, [calls]);
}

/** Upstream `zJ`: a same-target run is named by its last running call, else its last call. */
function runLabelCall(run: readonly ClientToolCall[]): ClientToolCall
{
	// oxlint-disable-next-line unicorn/prefer-array-find -- findLast is not in the ES2022 lib
	const label = run.findLast(isPendingToolCall) ?? run.at(-1);
	if (label === undefined) throw new Error("empty same-target run");
	return label;
}

const NO_RUN: readonly ClientToolCall[] = [];

/** A call whose tool_result has not arrived yet. */
function isPendingToolCall(call: ClientToolCall): boolean
{
	return call.resultUuid === undefined && call.result === undefined && call.isError !== true;
}

/** A call's start as epoch ms for the working line's call clock, or null when unknown. */
function callStartMs(startedAt: string | undefined): number | null
{
	if (startedAt === undefined) return null;
	const ms = Date.parse(startedAt);
	return Number.isNaN(ms) ? null : ms;
}

/**
 * An in-flight row's live elapsed time, in the rest ink after its label. While the row carries the
 * mark it counts the working turn's clock, as upstream `QS` passes `hnS` only to the marked row;
 * otherwise, or with no turn start known, it counts from the call's start.
 */
function RunningElapsed({startedAt, marked}: {startedAt: string | undefined; marked: boolean})
{
	const turnStartedAt = useContext(TurnWorkingContext);
	const seconds = useElapsedSeconds(
		marked && turnStartedAt !== null ? new Date(turnStartedAt).toISOString() : startedAt,
	);
	if (seconds === null || seconds < ELAPSED_MIN_SECONDS) return null;
	return (
		<span data-running-elapsed="" className="shrink-0 text-body text-secondary tabular-nums">
			{formatElapsed(seconds)}
		</span>
	);
}

/**
 * A row label span in `ink`, or upstream's ShimmerText when the ink is null (the
 * label of an in-flight call).
 */
/**
 * Upstream's settled Agent meta (`cds-text-link-underline`): a link underline
 * that is transparent at rest, solid on the step's hover or keyboard focus, and
 * 35% under `(hover:none)`, where hover never comes.
 */
const AGENT_META_UNDERLINE =
	"py-[0.125em] -my-[0.125em] underline decoration-(--_text-link-line) underline-offset-[3px] transition-none [--_text-link-line:transparent] [@media(hover:none)]:[--_text-link-line:color-mix(in_srgb,currentColor,transparent_35%)] group-hover/tool:[--_text-link-line:color-mix(in_srgb,currentColor_100%,transparent)] group-focus-visible/tool:[--_text-link-line:color-mix(in_srgb,currentColor_100%,transparent)]";

/** The same underline keyed to a `group/step` row, as upstream's TurnStatusStep subject draws it. */
const STEP_META_UNDERLINE = AGENT_META_UNDERLINE.replaceAll("/tool:", "/step:");

function InkedLabel({
	className,
	ink,
	id,
	ref,
	children,
}: {
	className: string;
	ink: string | null;
	id?: string;
	ref?: RefCallback<HTMLElement> | undefined;
	children: ReactNode;
})
{
	if (ink === null)
		return (
			<ShimmerText
				ref={ref}
				variant="secondary"
				{...(className === ""
					? {}
					:
						{
							className,
						})}
				{...(id === undefined
					? {}
					:
						{
							id,
						})}
			>
				{children}
			</ShimmerText>
		);
	return (
		<span ref={ref} id={id} className={className === "" ? ink : `${className} ${ink}`}>
			{children}
		</span>
	);
}

/** A meta-split group header: the row rings while its toggle (a direct child) has keyboard focus. */
const SPLIT_ROW_FOCUS =
	"rounded has-[>[data-cds-row-toggle]:focus-visible]:[box-shadow:inset_0_0_0_1px_var(--cds-fill-accent)]";

/** Upstream's status chevron is 16px. */
const TURN_STATUS_CHEVRON_SIZE_CLASS = "[&_svg]:size-4";

/** Upstream's row media slot (`data-cds-row-media`), trailing the row's label and chevron. */
const ROW_MEDIA_CLASS = "order-last ms-auto inline-flex h-[1lh] shrink-0 items-center overflow-visible";

/**
 * A screenshot's caption: the step label its row shows, verb then subject
 * ("Read input-debug.png"), as upstream joins `[title ?? displayName, subject]`
 * (`Ka`). Upstream builds it raw, neither masked nor stripped of controls; only
 * the viewer's hover title is cleaned (`CP`, see `nativeTitle`).
 */
function screenshotCaption(call: ClientToolCall): string
{
	const label = toolLabel(call);
	if (label.doneLabel !== undefined) return label.doneLabel;
	const subject = FILE_PARAM_TOOLS.has(call.name)
		? (call.param.split("/").pop() ?? call.param)
		: (label.meta ?? call.param);
	return [label.verb, subject].filter((part) => part !== "").join(" ");
}

/** Where a step's screenshots sit in its group's strip, so its own strip keeps group-wide numbering. */
interface StepShotsPlacement
{
	from: number;
	total: number;
}

/** The row media slot holding a strip of a step's or group's screenshots. */
function RowMedia({
	calls,
	from = 0,
	total,
	step = false,
	lazy = step,
}: {
	calls: readonly ClientToolCall[];
	from?: number;
	total?: number;
	/** A row's own slot, not a group's: hides when empty. */
	step?: boolean;
	/** Lazy-loads the images, as a step inside an expanded group does. */
	lazy?: boolean;
})
{
	const shots = calls.flatMap((call) => call.outputImages ?? []);
	if (shots.length === 0) return null;
	const captions = calls.flatMap((call) => (call.outputImages ?? []).map(() => screenshotCaption(call)));
	return (
		<span data-cds-row-media="" title="" className={step ? `${ROW_MEDIA_CLASS} empty:hidden` : ROW_MEDIA_CLASS}>
			<StepScreenshotStrip
				shots={shots}
				captions={captions}
				from={from}
				total={total ?? from + shots.length}
				lazy={lazy}
			/>
		</span>
	);
}

/** Whether a key event came from a control nested in the row (a thumbnail), not the row itself. */
function fromNestedControl(event: React.KeyboardEvent): boolean
{
	return event.target !== event.currentTarget;
}

/** The words a user typed when they sent an ExitPlanMode back with Revise, or null. */
function planRejectionFeedback(call: ClientToolCall): string | null
{
	if (call.name !== "ExitPlanMode" || call.result === undefined) return null;
	return parseToolRejection(call.result.trim())?.feedback ?? null;
}

/**
 * Upstream shows a plan's Revise feedback as the user's own message after the
 * plan row; the CLI records it only inside the ExitPlanMode tool_result, so
 * it is drawn here from that text.
 */
function PlanFeedbackBubble({text}: {text: string})
{
	return (
		<UserTurn text={text}>
			<div data-plan-feedback="" className={USER_MESSAGE_CLASS}>
				<UserBubbleBox>
					<p className={USER_PARAGRAPH_CLASS}>{text}</p>
				</UserBubbleBox>
			</div>
		</UserTurn>
	);
}

/**
 * A tool call alone in its row. A Workflow call that is starting (no run
 * record yet, and live at mount or still pending) or whose run is still running, and not stopped, draws upstream's workflow card
 * (`S1` -> `Vme`); every other call, and a settled workflow, is a row.
 */
function LoneToolCall({
	call,
	heldLive,
	sessionId,
	leading,
}: {
	call: ClientToolCall;
	/** The finished call the group's live key still holds on (upstream `relabelStep`). */
	heldLive: ClientToolCall | undefined;
	sessionId: string;
	leading: boolean;
})
{
	const run = useContext(WorkflowRunsContext).get(call.id);
	const outcome = useContext(BackgroundOutcomeContext).byLaunch.get(call.id);
	const permissionWaitId = useContext(PermissionWaitContext);
	const queuedCallIds = useContext(QueuedCallIdsContext);
	const backgroundTasks = useBackgroundTasksOpener();
	// Upstream `Rw` latches at mount whether the call was live: a live call stays a
	// "Starting workflow" card after its launch result lands until its run record
	// arrives, so only a call already settled at mount falls straight to the row.
	const [wasLive] = useState(() => isPendingToolCall(call) || permissionWaitId === call.id);
	// Upstream's `BC`: a call queued behind the head approval shows in the cluster's "Also waiting" list instead.
	if (isQueuedBehindHead(queuedCallIds, call.id, isPendingToolCall(call))) return null;
	const isWorkflow =
		call.name === "Workflow" && call.isError !== true && permissionWaitId !== call.id && outcome !== "stopped";
	const preLaunch = isWorkflow && run === undefined && (wasLive || isPendingToolCall(call));
	if (!preLaunch && !(isWorkflow && run?.status === "running"))
	{
		const feedback = planRejectionFeedback(call);
		const row = <ToolCallRow call={call} heldLive={heldLive} sessionId={sessionId} leading={leading} />;
		if (call.name === "ReportFindings")
			return (
				<div data-tool-anchor={call.id} className="contents">
					<ReviewCardOrRow call={call} sessionId={sessionId} row={row} />
				</div>
			);
		if (feedback === null) return row;
		return (
			<>
				{row}
				<PlanFeedbackBubble text={feedback} />
			</>
		);
	}
	const name = workflowCallName(call.input) ?? run?.workflowName ?? run?.description ?? "";
	const onOpen =
		backgroundTasks === null
			? undefined
			: () =>
				{
					backgroundTasks.open(
						run === undefined
							? undefined
							:
								{
									taskId: run.taskId,
								},
					);
				};
	return (
		<div data-tool-anchor={call.id} className="contents">
			<Suspense fallback={null}>
				<WorkflowCard
					name={name}
					preLaunch={preLaunch}
					startedAt={run?.startedAt ?? undefined}
					progress={run?.progress ?? []}
					onOpen={onOpen}
				/>
			</Suspense>
		</div>
	);
}

/**
 * Upstream's `Ms(tool)` dispatch: a settled `/code-review` ReportFindings call draws the "Code review" card
 * (`iC`); an error, a pending call or a fix report keeps its row.
 */
function ReviewCardOrRow({call, sessionId, row}: {call: ClientToolCall; sessionId: string; row: React.ReactElement})
{
	const {settledIds, responding} = useContext(ReviewCardsContext);
	const host = useOptionalPaneHost();
	// The live-terminal send the turn Undo uses: Apply fixes and Re-run review go the same way.
	const send = useContext(TurnUndoSendContext);
	const toast = useContext(ToastContext);
	const openChanges = useMemo(
		() =>
			host === null
				? null
				: () =>
					{
						host.openPane("changes");
					},
		[host],
	);
	if (!settledIds.includes(call.id)) return row;
	return (
		<Suspense fallback={row}>
			<ReportFindingsCard
				call={call}
				sessionId={sessionId}
				settledIds={settledIds}
				openChanges={openChanges}
				send={send}
				onPrefillComposer={(text) => requestComposerInsert(sessionId, text)}
				responding={responding}
				toast={toast}
				fallback={row}
			/>
		</Suspense>
	);
}

/**
 * A row subject's file name: a file link once the file is confirmed to exist, else a plain bdi
 * (inked primary with `inkPlain`, as upstream's tool row keeps its name primary while unlinked); a path outside
 * the session's folders keeps that bdi inside upstream's disabled-reason wrapper with its hidden reason.
 * `preferDiff` opens a file in the session's diff in the Changes pane.
 */
function RowFileName({
	path,
	name,
	unclipped = false,
	inkPlain = false,
	preferDiff = false,
}: {
	path: string;
	name: string;
	unclipped?: boolean;
	inkPlain?: boolean;
	preferDiff?: boolean;
})
{
	return (
		<FileRefTarget
			path={path}
			wrapBlocked
			preferDiff={preferDiff}
			render={(props) =>
				props === null ? (
					inkPlain ? (
						<span className="text-primary">
							<bdi>{name}</bdi>
						</span>
					) : (
						<bdi>{name}</bdi>
					)
				) : (
					<span
						{...props}
						className={`${unclipped ? "min-w-0 break-all" : "block min-w-0 truncate"} text-primary hover:underline underline-offset-[3px] focus-visible:outline-hidden hide-focus-ring focus-visible:shadow-focus rounded-sm`}
					>
						<bdi>{name}</bdi>
					</span>
				)
			}
		/>
	);
}

/**
 * A call the CLI has not written to the JSONL yet (a hook-only plan), drawn as its in-flight transcript row so the
 * tail reads upstream's busy "Proposing plan <heading>" under the card.
 */
export function PendingCallRow({call, sessionId}: {call: PendingToolUse; sessionId: string})
{
	const client = useMemo(
		(): ClientToolCall => (
		{
			id: call.id,
			name: call.name,
			input: call.input,
			param: getToolParam(call.name, call.input),
			sourceUuid: call.id,
		}),
		[call],
	);
	return <ToolCallRow call={client} sessionId={sessionId} />;
}

/** Upstream's clip for a Read run's range inside the row's trailing slot. */
const RANGE_CLASS =
	"-my-[0.125em] inline-block max-w-48 overflow-x-clip py-[0.125em] text-ellipsis whitespace-nowrap align-bottom";

function ToolCallRow({
	call,
	run = NO_RUN,
	heldLive,
	sessionId,
	nested = false,
	leading = false,
	shots,
}: {
	/** The call that names the row: the call itself, or a run's `runLabelCall`. */
	call: ClientToolCall;
	/** A same-target run drawn as this one row, its bodies stacked in the disclosure. */
	run?: readonly ClientToolCall[];
	/** A finished run member the group's live key still holds on: the row stays busy in its words (upstream `relabelStep`). */
	heldLive?: ClientToolCall | undefined;
	sessionId: string;
	nested?: boolean;
	/** The row is the first thing drawn in the transcript row that opens a reply. */
	leading?: boolean;
	/** A grouped step's place in its group's screenshot strip; omitted outside a group. */
	shots?: StepShotsPlacement | undefined;
})
{
	const members = useMemo(() => (run.length > 0 ? run : [call]), [run, call]);
	const firstMember = members[0] ?? call;
	// Upstream keys a run's open state by its first call (`setOpen(first.key)`).
	const [expanded, toggleExpanded] = useModeExpansion(`row:${firstMember.id}`);
	const focusReturn = useStepCollapseFocusReturn(expanded);
	const bodyId = useId();
	const statusId = useId();
	const verbose = useContext(TranscriptModeContext) === "verbose";
	const openSubagent = useSubagentOpener();
	const isAgent = call.name === "Agent";
	// An Agent row whose subagent resolves opens the Subagent pane on it rather
	// than expanding inline, as upstream does.
	const paneAgentId = isAgent && openSubagent !== null ? call.subagentInfo?.agentId : undefined;
	// Upstream's settled workflow row is a plain label with no body; only Verbose, or a
	// failed call (to show its error and Input), discloses the call.
	const isWorkflow = call.name === "Workflow";
	// Upstream's `GN` always discloses a blocked call, to show why it did not run.
	const hasBody =
		call.blocked === true || (!rendersEmptyBody(call) && !(isWorkflow && !verbose && call.isError !== true));
	// An artifact card stays visible; a lone one replaces the row (below).
	const expandable = hasBody && !NON_EXPANDING_TOOLS.has(call.name) && !isArtifactCard(call);
	const Renderer = getCallRenderer(call);
	const pending = isPendingToolCall(call) || heldLive !== undefined;
	const resolveAgentName = useContext(AgentNameContext);
	// Upstream `k`/`xN`: a settled Write in a same-target streak takes the streak's create/update verb.
	const memberIndex = members.indexOf(call);
	const streakWriteType = pending ? undefined : writeStreakType(members, memberIndex);
	// Upstream `A`/`verbStands`: a failed member keeps the success verb when another member of its streak completed.
	const verbStands = !pending && call.isError === true && streakWroteFile(members, memberIndex);
	const labelCall =
		call.name === "SendMessage" && typeof call.input["to"] === "string"
			?
				{
					...call,
					recipientDescription: resolveAgentName(call.input["to"]),
				}
			: streakWriteType === undefined
				? call
				:
					{
						...call,
						resultMeta:
						{
							...call.resultMeta,
							writeType: streakWriteType,
						},
					};
	const toolRowLabel = toolLabel(labelCall);
	const permissionWaitId = useContext(PermissionWaitContext);
	const heldImagesCall = useContext(HeldImagesCallContext);
	// Upstream offers a running background command's live output; locally that is the Background tasks pane.
	const backgroundTasks = useBackgroundTasksOpener();
	// A background Agent's launch result arrives at once, but upstream keeps its row
	// busy, in the present tense, until the task's completion notification lands.
	const busyAgent = isAgent && (pending || backgroundTasks?.running.has(call.id) === true);
	const busy = pending || busyAgent;
	// Upstream `ct`: a turn parked on this call's permission card is not live, so its row holds no turn mark.
	const parked = permissionWaitId === call.id;
	// Upstream `kt`: a lone launched agent is a card until its first tool call. The card holds no turn mark and says no words.
	const launchedDescription =
		paneAgentId !== undefined && !nested && busyAgent && !parked && call.blocked !== true
			? launchedAgentDescription(call.name, call.input, call.subagentInfo)
			: null;
	const isLaunchCard = launchedDescription !== null;
	const running = busy ? runningToolLabel(heldLive ?? labelCall) : null;
	const isFileParam = FILE_PARAM_TOOLS.has(call.name);
	const diffStats = useEditDiffStats(members);
	const isCardStyle = CARD_STYLE_TOOLS.has(call.name) && !nested;
	const isCodeCard = CODE_CARD_TOOLS.has(call.name);
	// A lone body whose renderer is still loading leaves no padded gap. Every tool body carries upstream's
	// `epitaxy-code-size` hook, so its code text follows Settings ▸ Code font size.
	const bodyClass =
		// Upstream `Q()`: a grouped step's body adds pad-xs to the pad-sm of the scope around it.
		(nested && ROW_BODY_TOOLS.has(call.name)
			? "epitaxy-code-size group/body relative flex w-full pt-xs"
			: `epitaxy-code-size group/body relative flex w-full flex-col ${nested ? "pt-xs" : "pt-p3"}`) +
		" empty:hidden";
	// Upstream draws the row secondary, collapsed or open.
	const ink = "text-secondary";
	// A settled Skill row reads "Ran skill" in secondary ink beside a primary
	// skill name, as upstream draws it.
	const isSkill = call.name === "Skill" && !call.isError && !pending;
	const isFailedSkill = call.name === "Skill" && call.isError === true;
	// Upstream keeps a failed or stopped row's success-shaped label in muted ink and
	// appends a status: a danger "Failed", a secondary "Stopped" when the user
	// rejected or interrupted the call, or a secondary "Denied" when they rejected
	// it with a reply. Upstream's `mD` notes a rejected or interrupted ExitPlanMode "Not approved" instead.
	// A background launch takes the status its later notification reports.
	// Upstream's non-TurnStatus row (`KO` else-branch: a danger "Failed to read" and no
	// status) only draws when the legacy renderer arm is on or after a renderer crash;
	// the local app has no such fallback, so every row takes this TurnStatus shape.
	const backgroundOutcomes = useContext(BackgroundOutcomeContext);
	const backgroundOutcome = backgroundOutcomes.byLaunch.get(call.id);
	// Upstream `yX`: a run is stopped or blocked when any call was, else it settles as its last call.
	const statusCall =
		members.length > 1 && !pending ? (members.find((m) => m.stopped === true || m.blocked === true) ?? call) : call;
	const status =
		statusCall.isError === true
			? statusCall.name === "ExitPlanMode" && (statusCall.stopped === true || statusCall.denied === true)
				? PLAN_NOT_APPROVED
				: statusCall.stopped === true
					? // Upstream notes an orphaned open question "Not answered" in place of "Stopped".
						statusCall.orphaned === true
						? OUTCOME_LABEL.dismissed
						: "Stopped"
					: statusCall.denied === true
						? "Denied"
						: // Upstream settles an auto-mode classifier refusal "Blocked" (`qUJTsT`) in secondary ink.
							statusCall.blocked === true
							? "Blocked"
							: // Upstream settles a benign error (`errorIsBenign`) done, under its failed verb.
								toolRowLabel.errorIsBenign === true
								? null
								: "Failed"
			: statusCall.name === "AskUserQuestion"
				? // A completed question nobody answered notes why, as upstream does.
					(questionOutcomeNote(call) ?? null)
				: backgroundOutcome === "stopped"
					? "Stopped"
					: backgroundOutcome === "failed"
						? "Failed"
						: null;
	// Upstream's `S1` row tooltips a stopped or failed workflow's status with its summary.
	const workflowStatusSummary =
		isWorkflow && status !== null && backgroundOutcome !== undefined
			? workflowNotificationSummary(backgroundOutcomes.notificationByLaunch.get(call.id))
			: undefined;
	// Upstream's `Rw` row: a lone launched workflow sits in a 3px-gap rounded-sm shell with no hover recolour.
	const settledWorkflowRow = isWorkflow && call.isError !== true && !nested && !verbose;
	// Upstream's settled `TurnStatusStep`: where Background tasks can open, the row is a button that opens it at the run.
	const workflowRun = useContext(WorkflowRunsContext).get(call.id);
	const workflowStep = settledWorkflowRow && backgroundTasks !== null;
	// A settled workflow reads in secondary ink, or danger once it failed, as upstream's `S1` draws it.
	const workflowInk = isWorkflow && !call.isError ? (status === "Failed" ? "text-danger" : "text-secondary") : null;
	// A null ink marks an in-flight label, which upstream draws as ShimmerText.
	const liveLabelClass = call.isError
		? ink
		: busy
			? parked
				? ink
				: null
			: isSkill
				? "text-secondary"
				: (workflowInk ?? ink);
	const isCompletedPaneAgent = paneAgentId !== undefined && !call.isError && !busy;
	// Upstream names a running agent's latest tool and call count once it has called one, and its model with them.
	const {toolCallCount = 0, latestToolName} = call.subagentInfo ?? {};
	const heartbeat =
		busyAgent && toolCallCount > 0 && latestToolName !== undefined
			?
				{
					toolName: heartbeatToolName(latestToolName),
					count: toolCallCount,
				}
			: undefined;
	const agentModel =
		isAgent && !call.isError && (!busy || heartbeat !== undefined)
			? formatModelName(call.subagentInfo?.model)
			: null;
	// Expandable rows reach the disclosure below; Agent navigation and nested rows are not statuses.
	// Upstream draws every standalone status row in one 24px padded layout, whether it
	// completed, failed, or is still running.
	const isTurnStatus = !isAgent && !nested;
	const disclosureLayout = isTurnStatus ? TURN_STATUS_ROW_LAYOUT : "max-w-full self-start py-0";
	const paramClass =
		isSkill || isCompletedPaneAgent
			? "text-primary"
			: isFailedSkill || (workflowInk !== null && !busy)
				? "text-secondary"
				: liveLabelClass;
	// A subagent row's chevron sits in the flat `t6` token upstream gives it,
	// rather than the hover-reactive ink every other tool row uses.
	// Upstream's 6px row gap less the chevron's -4px start margin leaves its 12px
	// svg 2px from the status.
	const chevronClass = isAgent
		? `shrink-0 -ms-1 self-center text-t6 ${TURN_STATUS_ROW_CHEVRON_ANCHOR}`
		: `shrink-0 -ms-1 ${ink} ${TURN_STATUS_ROW_CHEVRON_ANCHOR}${isTurnStatus ? ` ${TURN_STATUS_CHEVRON_SIZE_CLASS}` : ""}`;
	// A failed call whose param is its own description keeps that description as
	// written ("Rebase and push X"); upstream past-tenses it only on success.
	// A workflow keeps its name instead, and a Monitor its verb: "Watching <description>".
	const isMonitor = call.name === "Monitor";
	const failedDescription =
		status === null || isWorkflow || isMonitor ? null : getToolDescription(call.name, call.input);
	// Upstream's failed step (`state=failed`) reads the running verb ("Reading a.ts · Failed"),
	// or a Bash or Agent call's description as written.
	const failed = call.isError === true && status === "Failed";
	const benignError = call.isError === true && toolRowLabel.errorIsBenign === true;
	const phrase =
		failedDescription ??
		(failed || (isAgent && (nested || !busy))
			? null
			: running === null
				? (toolRowLabel.doneLabel ?? null)
				: (running.label ?? null));
	// Upstream's `Iv`: a row's label and param are masked and stripped of display controls.
	const liveLabel = stripControlsAndMask(
		phrase ??
			(benignError ? toolRowLabel.failedVerb : undefined) ??
			(failed && !verbStands ? runningToolLabel(labelCall).verb : undefined) ??
			running?.verb ??
			toolRowLabel.verb,
	);
	// A label that is a whole phrase owns the row and truncates; a bare verb
	// keeps its width so the param beside it truncates instead.
	const isPhraseLabel = phrase !== null;
	// Upstream's row state, which keys the label's MorphSlot with its text.
	// Upstream's Code transcript supplies no approvals, so the row a docked card waits on stays busy, never blocked.
	const rowState: TurnStatusState = busy
		? "busy"
		: status === null
			? "done"
			: status === "Failed"
				? "failed"
				: status === "Denied" || status === "Blocked"
					? "denied"
					: "stopped";
	const labelSwapKey = turnStatusSwapKey(rowState, liveLabel);

	const rawParam =
		RENDERER_HANDLES_PARAM.has(call.name) || isPhraseLabel || benignError
			? ""
			: META_ONLY_TOOLS.has(call.name) || isMonitor
				? (toolRowLabel.meta ?? "")
				: isFileParam
					? (call.param.split("/").pop() ?? call.param)
					: (toolRowLabel.meta ?? call.param);
	const liveDisplayParam = stripControlsAndMask(rawParam);
	// A meta link whose text held a secret is not linked.
	const liveParamHref =
		rawParam === toolRowLabel.meta && liveDisplayParam === rawParam ? toolRowLabel.metaHref : undefined;
	const liveParamIsCode = rawParam === toolRowLabel.meta && toolRowLabel.metaIsCode === true && !isFailedSkill;
	const rangeLabel = liveDisplayParam ? rowRangeLabel(members) : null;
	// What allowed or blocked the call is a diagnostic upstream never shows, so only Verbose names it.
	const permissionLabel = verbose && call.permission !== undefined ? permissionDecisionLabel(call.permission) : null;
	// Likewise whether a Bash call ran inside the sandbox.
	const sandboxed = verbose && call.name === "Bash" ? call.sandboxed : undefined;
	// Likewise why an MCP call was not treated as read-only.
	const mcpNotReadOnly = verbose ? call.mcpCallNotReadOnly : undefined;

	// Upstream follows a standalone in-flight row's label with the elapsed time.
	const runningRow = pending && isTurnStatus && !parked;
	// Upstream (`bt`) leads an in-flight top-level row, a pending Agent step too, with its activity WorkingMark while
	// it holds the turn mark; once the working line takes the mark, the row hands its running words to the line.
	const markedRow = useMarkClaim(pending && !nested && !parked && !isLaunchCard);
	// Upstream `zG`: the mark slot outlives the claim by its 400ms leave, then unmounts.
	const [wasMarked, setWasMarked] = useState(markedRow);
	const [markLeaving, setMarkLeaving] = useState(false);
	if (markedRow !== wasMarked)
	{
		setWasMarked(markedRow);
		setMarkLeaving(!markedRow);
	}
	// Upstream `Cd`: the open body slides back with the mark only once the row has settled; a row that stays in flight
	// while handing its mark to the working line snaps.
	const panelLeaving = markLeaving && !pending;
	// Upstream's `runningWords`: the row's own label, as it reads it.
	useSayWords(
		pending && !nested && !parked && !isLaunchCard && !markedRow
			? [liveLabel, liveDisplayParam].filter((part) => part !== "").join(" ")
			: undefined,
		false,
		{
			id: call.id,
			startedAt: callStartMs(call.startedAt),
		},
	);
	const liveTaskId = call.name === "Bash" ? backgroundTasks?.running.get(call.id) : undefined;
	const liveOutput =
		backgroundTasks !== null && liveTaskId !== undefined
			? () =>
				{
					backgroundTasks.open(
						{
							taskId: liveTaskId,
						},
					);
				}
			: null;
	// Upstream inks a failed step's subject text-primary, a command as much as a file.
	const failedSubject = rowState === "failed" && !isWorkflow && !isSkill && !isFailedSkill;
	const liveParamInk =
		isFileParam || META_ONLY_TOOLS.has(call.name)
			? "text-primary"
			: liveParamHref
				? "text-secondary"
				: failedSubject
					? "text-primary"
					: paramClass;
	// Upstream holds a TurnStatus row's label (`Ky`): a step (`wr`) keeps busy 650ms before busy or done,
	// a standalone row (`gR`, a leaf) waits 650ms plus the 250ms settle between busy labels.
	const held = useHeldLabel(
		{
			state: rowState,
			label: liveLabel,
			displayParam: liveDisplayParam,
			labelClass: liveLabelClass,
			paramInk: liveParamInk,
			paramHref: liveParamHref,
			paramIsCode: liveParamIsCode,
		},
		labelSwapKey,
		nested
			?
				{
					minMs: stepHoldMinMs(rowState),
				}
			: turnStatusHoldOptions(rowState, true, undefined),
	);
	const {label, displayParam, labelClass, paramInk, paramHref, paramIsCode} = held;
	const heldSwapKey = turnStatusSwapKey(held.state, label);
	// The sr "running" follows the held state, as upstream's busy flags read the held value.
	const heldBusy = held.state === "busy";
	const paramContent = (
		<>
			{paramHref ? (
				<ExternalTextLink
					href={paramHref}
					rel="noopener noreferrer"
					onClick={(e) =>
					{
						e.stopPropagation();
					}}
					className="underline decoration-[color-mix(in_srgb,currentColor_65%,transparent)] underline-offset-[3px]"
				>
					<bdi>{displayParam}</bdi>
				</ExternalTextLink>
			) : paramIsCode ? (
				<code className="font-mono">{displayParam}</code>
			) : (
				displayParam
			)}
		</>
	);
	const joinedLabel = nested && label !== "" && displayParam !== "";
	// Upstream names a status toggle by its label, its outcome and an sr "running"
	// while busy, and announces the label and outcome in a polite live region.
	const labelledBy = [
		...(joinedLabel || label !== "" ? [`${statusId}-label`] : []),
		...(!joinedLabel && displayParam !== "" ? [`${statusId}-meta`] : []),
		...(status === null ? [] : [`${statusId}-outcome`]),
		...(heldBusy ? [`${statusId}-busy`] : []),
	].join(" ");
	const announcement = [label, displayParam, status ?? ""].filter((part) => part !== "").join(" ");
	// Upstream `_C`: one row-cut ref fades both the label and the meta while either overflows.
	const rowCut = useRowCut(true, `${label}\n${displayParam}`);
	// Upstream `$W`: a settled bodiless row whose label or meta clips grows a text toggle that unclips them in place.
	const unclipMeasured =
		!expandable &&
		!busy &&
		!workflowStep &&
		paneAgentId === undefined &&
		!(members.length === 1 && isArtifactCard(call));
	const unclip = useLabelUnclip(
		{
			measured: unclipMeasured,
			text: `${label}\n${displayParam}`,
		},
	);
	const unclipped = unclip.rowUnclipped;
	const {labelRef: unclipLabelRef, metaRef: unclipMetaRef} = unclip;
	const labelCut = useCallback(
		(node: HTMLElement | null) =>
		{
			rowCut?.(node);
			unclipLabelRef(node);
		},
		[rowCut, unclipLabelRef],
	);
	const metaCut = useCallback(
		(node: HTMLElement | null) =>
		{
			rowCut?.(node);
			unclipMetaRef(node);
		},
		[rowCut, unclipMetaRef],
	);
	const {rowProps: openTextProps} = useOpenTextRow(
		{
			active: unclipped,
			close: unclip.close,
		},
	);
	const labelClip = unclipped ? "min-w-0 whitespace-normal break-words" : "truncate min-w-0";
	const metaClip = unclipped ? "min-w-0 whitespace-normal break-all" : "truncate min-w-0";
	const announcer = isTurnStatus ? (
		<span className="sr-only" role="status" aria-live="polite">
			{announcement}
		</span>
	) : null;
	// A measured row holds its label and meta in one text span, the target its text toggle opens.
	const wrapText = (text: React.ReactElement): React.ReactElement =>
		unclipMeasured ? (
			<span
				id={`${statusId}-text`}
				className={`flex min-w-0 gap-[inherit] ${unclipped ? "items-start flex-wrap" : "items-center"}`}
			>
				{text}
			</span>
		) : (
			text
		);
	const rowLabel = (
		<>
			{(markedRow || markLeaving) && (
				<TurnStatusMarkSlot
					motion={markedRow ? "busy" : "leaving"}
					onLeft={() =>
					{
						setMarkLeaving(false);
					}}
				>
					<WorkingMark activity={toolMarkActivity(call.name, call.input)} />
				</TurnStatusMarkSlot>
			)}
			{wrapText(
				joinedLabel ? (
					// Upstream's grouped row: label and parameter in one <bdi>, joined by a plain space.
					<MorphSlot id={`${statusId}-label`} swapKey={heldSwapKey} className="max-w-full">
						<bdi ref={labelCut} className={`${labelClip} text-body`}>
							<InkedLabel className="" ink={labelClass}>
								{label}
							</InkedLabel>{" "}
							<InkedLabel className="" ink={paramInk}>
								{paramContent}
							</InkedLabel>
						</bdi>
					</MorphSlot>
				) : (
					<>
						{label && (
							<MorphSlot
								id={`${statusId}-label`}
								swapKey={heldSwapKey}
								className={`max-w-full${displayParam ? " shrink-0" : ""}`}
								hasSubject={Boolean(displayParam)}
							>
								<InkedLabel
									{...(isPhraseLabel
										?
											{
												ref: labelCut,
											}
										: {})}
									className={`${isPhraseLabel ? labelClip : "shrink-0"} text-body`}
									ink={labelClass}
								>
									{label}
								</InkedLabel>
							</MorphSlot>
						)}
						{displayParam &&
							(workflowStep ? (
								<span
									ref={metaCut}
									id={`${statusId}-meta`}
									data-cds-row-subject=""
									className={`min-w-0 truncate text-body text-primary ${STEP_META_UNDERLINE}`}
								>
									<bdi>{displayParam}</bdi>
								</span>
							) : isFileParam ? (
								// Upstream's row subject FileLink: the full path as its title, the name a file link.
								<span
									ref={metaCut}
									id={`${statusId}-meta`}
									data-cds-row-subject=""
									title={maskSecrets(call.param)}
									className={`${unclipped ? metaClip : "min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap"} py-[0.125em] -my-[0.125em] text-body text-secondary group-hover/tool:text-primary group-focus-visible/tool:text-primary group-has-[:focus-visible]/tool:text-primary`}
								>
									<RowFileName path={call.param} name={displayParam} unclipped={unclipped} inkPlain />
								</span>
							) : (
								<InkedLabel
									id={`${statusId}-meta`}
									ref={metaCut}
									className={`${metaClip} text-body${isCompletedPaneAgent ? ` ${AGENT_META_UNDERLINE}` : ""}`}
									ink={paramInk}
								>
									{paramContent}
								</InkedLabel>
							))}
					</>
				),
			)}
			{rangeLabel && (
				// Upstream draws a Read run's range in the row's trailing slot, outside the toggle's accessible name.
				<span className="inline-flex h-[1lh] min-w-0 shrink-0 items-center text-secondary tabular-nums">
					{labelClass === null ? (
						<ShimmerText id={`${statusId}-range`} variant="secondary" className={RANGE_CLASS}>
							{rangeLabel}
						</ShimmerText>
					) : (
						<span id={`${statusId}-range`} className={RANGE_CLASS}>
							{rangeLabel}
						</span>
					)}
				</span>
			)}
			{runningRow && <RunningElapsed startedAt={call.startedAt} marked={markedRow} />}
			{heldBusy && (
				<span id={`${statusId}-busy`} className="sr-only">
					running
				</span>
			)}
			{liveOutput !== null && (
				<button
					type="button"
					onClick={(event) =>
					{
						event.stopPropagation();
						liveOutput();
					}}
					className="shrink-0 cursor-pointer rounded-r3 text-body text-primary underline-offset-[3px] hover:underline"
				>
					View live output
				</button>
			)}
			{diffStats && (
				<StepDiffStat
					added={diffStats.added}
					removed={diffStats.removed}
					sessionId={sessionId}
					turnUuid={firstMember.sourceUuid}
					mayLink={!busy && (rowState === "done" || rowState === "failed")}
				/>
			)}
			{agentModel !== null && (
				// Upstream trails an Agent step with the subagent's model.
				<span className="inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-secondary tabular-nums">
					<bdi className="inline-flex max-w-[28ch] align-bottom" title={agentModel}>
						<span className="truncate">{agentModel}</span>
					</bdi>
				</span>
			)}
			{heartbeat !== undefined && (
				<span className="inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-secondary tabular-nums">
					<span className="inline-flex min-w-0 items-baseline">
						<span className="max-w-[24ch] truncate">{heartbeat.toolName}</span>
						<span className="shrink-0 whitespace-pre">{` · ${heartbeat.count}`}</span>
					</span>
				</span>
			)}
			{status !== null &&
				(workflowStatusSummary === undefined ? (
					<span
						id={`${statusId}-outcome`}
						className={`shrink-0 text-body ${status === "Failed" ? "text-danger" : "text-secondary"}`}
					>
						{status}
					</span>
				) : (
					<>
						<Tooltip content={workflowStatusSummary} multiline lineClamp>
							<span
								id={`${statusId}-outcome`}
								// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- upstream's status is a tab stop that reaches its summary tooltip
								tabIndex={0}
								className={`shrink-0 text-body outline-none hide-focus-ring focus-visible:ring-focus rounded-r2 ${status === "Failed" ? "text-danger" : "text-secondary"}`}
							>
								{status}
							</span>
						</Tooltip>
						<span className="hidden [@media(pointer:coarse)]:block text-body text-secondary truncate min-w-0">
							{workflowStatusSummary}
						</span>
					</>
				))}
			{permissionLabel !== null && call.permission !== undefined && (
				<span
					data-permission-decision=""
					title={permissionDecisionTitle(call.permission)}
					className="shrink-0 text-body text-t6"
				>
					{permissionLabel}
				</span>
			)}
			{sandboxed !== undefined && (
				<span
					data-sandboxed={String(sandboxed)}
					title={sandboxed ? "Ran inside the Bash sandbox" : "Ran outside the Bash sandbox"}
					className="shrink-0 text-body text-t6"
				>
					{sandboxed ? "Sandboxed" : "Unsandboxed"}
				</span>
			)}
			{mcpNotReadOnly !== undefined && (
				<span
					data-mcp-not-read-only={mcpNotReadOnly}
					title={mcpCallNotReadOnlyTitle(mcpNotReadOnly)}
					className="shrink-0 text-body text-t6"
				>
					Not read-only
				</span>
			)}
		</>
	);

	// Upstream's open step wraps its body in `div.contents[data-find-included]`, so find
	// reaches the command and output through the row's omitted root; collapsed rows add no mark.
	const findIncluded = expanded
		?
			{
				"data-find-included": "",
			}
		: {};
	// Upstream's `B_` hides a blocked call's raw denial; the renderers show its reason instead.
	const memberBody = (member: ClientToolCall) =>
	{
		const MemberRenderer = member === call ? Renderer : getCallRenderer(member);
		const blockedCall = member.blocked === true ? member : null;
		const rendererCall =
			member.blocked === true
				?
					{
						...member,
						result: undefined,
					}
				: member;
		// Upstream `xu`: in flight and not held by the permission prompt.
		const awaitingResult = isPendingToolCall(member) && permissionWaitId !== member.id;
		const rendered = (
			<div className="contents" data-tool-body="" {...findIncluded}>
				<BlockedCallContext value={blockedCall}>
					<ToolAwaitingResultContext value={awaitingResult}>
						<ToolCallIdContext value={member.id}>
							<MemberRenderer toolCall={rendererCall} nested={nested} verbose={verbose} />
						</ToolCallIdContext>
					</ToolAwaitingResultContext>
				</BlockedCallContext>
			</div>
		);
		// A grouped step's scope holds the Suspense, so its padding waits for the renderer too.
		if (nested) return <div className={bodyClass}>{rendered}</div>;
		return isCardStyle ? (
			<TurnStatusBodyPanel marked={markedRow} leaving={panelLeaving} className="epitaxy-code-size group/body">
				{/* Bash's renderer pads its own header and body, so its one cell adds no padding of its own. */}
				<div className={isCodeCard ? LONE_CODE_CELL_CLASS : "relative flex min-w-0 flex-col"}>
					{isCodeCard ? (
						<div className={LONE_CODE_SCOPE_CLASS}>
							<div className="min-w-0 flex-1">
								<Suspense fallback={null}>{rendered}</Suspense>
							</div>
						</div>
					) : (
						<Suspense fallback={null}>{rendered}</Suspense>
					)}
					<DebugLink sessionId={sessionId} uuid={member.sourceUuid} className="absolute top-1 right-1" />
				</div>
			</TurnStatusBodyPanel>
		) : (
			<div className={bodyClass}>
				<Suspense fallback={null}>{rendered}</Suspense>
			</div>
		);
	};
	// Upstream's run step stacks every call's body, with no header of its own (`sg`).
	const memberBodies = hasBody ? (
		members.length === 1 ? (
			memberBody(call)
		) : (
			<div className="flex min-w-0 flex-col gap-sm">
				{members.map((member) => (
					<div key={member.id} className="min-w-0" data-step-key={member.id}>
						{memberBody(member)}
					</div>
				))}
			</div>
		)
	) : null;
	// Upstream wraps a grouped step's whole body, one call's or a run's stack, in one scope. Local: the scope hides
	// while its renderers draw nothing, so an empty body leaves no padded gap.
	const body =
		nested && hasBody ? (
			<Suspense fallback={null}>
				<div className={`${STEP_CARD_SCOPE_CLASS} not-has-[[data-tool-body]:not(:empty)]:hidden`}>
					<div className="min-w-0 flex-1">{memberBodies}</div>
				</div>
			</Suspense>
		) : (
			memberBodies
		);
	// Upstream's run lists every call it stands for, so find and jump land on the one row.
	const toolAnchor = members.length > 1 ? members.map((member) => member.id).join(" ") : undefined;

	if (paneAgentId !== undefined && openSubagent !== null)
	{
		const open = () =>
		{
			openSubagent(paneAgentId);
		};
		if (launchedDescription !== null)
		{
			return (
				<div data-tool-row="" data-find-omitted="" className="contents">
					<TaskCardShell navigates onOpen={open}>
						<Icon name="AgentsSimple" size="sm" className={TASK_CARD_ICON_CLASS} />
						<ShimmerText className="min-w-0 flex-1 text-body truncate text-primary">
							{stripControlsAndMask(launchedDescription)}
						</ShimmerText>
					</TaskCardShell>
				</div>
			);
		}
		return (
			<div
				data-tool-row=""
				data-completed-agent-row={isCompletedPaneAgent && !nested ? "" : undefined}
				data-find-omitted={nested ? undefined : ""}
				className="flex flex-col w-full"
			>
				<div
					role="button"
					tabIndex={0}
					aria-labelledby={labelledBy}
					data-state={busyAgent ? "busy" : undefined}
					data-cds-row=""
					data-transcript-step-navigates=""
					onClick={open}
					onKeyDown={(e) =>
					{
						if (e.key === "Enter" || e.key === " ")
						{
							e.preventDefault();
							open();
						}
					}}
					className={`relative group/tool flex items-center ${isCompletedPaneAgent && !nested ? `${TURN_STATUS_ROW_LAYOUT} gap-1.5` : "max-w-full self-start py-0 gap-g5"} text-left cursor-pointer ${TURN_STATUS_ROW_FOCUS_RING}`}
				>
					{rowLabel}
				</div>
			</div>
		);
	}

	// A lone row ending a live turn may still join a group, so it keeps its screenshots like a step.
	const holdsImages = !nested && heldImagesCall === call.id;
	// A grouped step shows its own screenshots, numbered group-wide, until it expands to its body.
	const media = expanded ? null : shots === undefined ? (
		holdsImages ? (
			<RowMedia calls={members} step lazy={false} />
		) : null
	) : (
		<RowMedia calls={members} from={shots.from} total={shots.total} step />
	);
	// An expanded grouped step ends its body with the full screenshots; a lone row hoists them
	// into a card after the row, as upstream's `code.tool_images` does.
	const memberImages = members.flatMap((member) => member.outputImages ?? []);
	const images = memberImages.length > 0 ? memberImages : null;
	const imageCaptions = members.flatMap((member) => (member.outputImages ?? []).map(() => screenshotCaption(member)));
	const bodyImages =
		images !== null && (nested || holdsImages) ? (
			<StepScreenshots images={images} captions={imageCaptions} />
		) : null;
	const hoistedImages =
		images !== null && !nested && !holdsImages ? (
			<StepScreenshots images={images} padTop={false} captions={imageCaptions} />
		) : null;
	const withHoistedImages = (row: React.ReactElement) =>
		hoistedImages === null ? (
			row
		) : (
			<>
				{row}
				{hoistedImages}
			</>
		);

	// Upstream `qT`/`NE`: an artifact card replaces the tool row, with no label row
	// above it and no row status to announce.
	if (members.length === 1 && isArtifactCard(call))
	{
		return withHoistedImages(
			<div
				data-tool-row=""
				data-tool-anchor={toolAnchor}
				data-find-omitted={nested ? undefined : ""}
				className="contents"
			>
				<Suspense fallback={null}>
					<ToolCallIdContext value={call.id}>
						<Renderer toolCall={call} nested={nested} />
					</ToolCallIdContext>
				</Suspense>
			</div>,
		);
	}

	if (workflowStep)
	{
		return withHoistedImages(
			<div data-tool-row="" data-tool-anchor={toolAnchor} data-find-omitted="" className="flex flex-col w-full">
				<div data-cds="TurnStatusStep" className="flex w-full min-w-0 flex-col">
					<button
						type="button"
						data-cds-row=""
						data-cds-row-title={displayParam}
						data-cds-row-title-when-cut="subject"
						onClick={() =>
						{
							backgroundTasks.open(
								workflowRun === undefined
									? undefined
									:
										{
											taskId: workflowRun.taskId,
										},
							);
						}}
						className={`group/step flex ${TURN_STATUS_ROW_LAYOUT} items-center gap-xs text-start font-sans text-body font-normal cursor-pointer select-none border-0 bg-transparent ${TURN_STATUS_ROW_FOCUS_RING}`}
					>
						{rowLabel}
					</button>
				</div>
				{announcer}
			</div>,
		);
	}

	if (!expandable)
	{
		const rowAlign = unclipped ? "items-start" : "items-center";
		const rowIsolate = unclip.selfExpands ? " isolate" : "";
		return withHoistedImages(
			<div
				data-tool-row=""
				data-tool-anchor={toolAnchor}
				data-find-omitted={nested ? undefined : ""}
				className="flex flex-col w-full"
			>
				<div
					data-state={busyAgent ? "busy" : undefined}
					data-cds-row=""
					{...openTextProps}
					className={
						settledWorkflowRow
							? `relative flex self-start max-w-full ${rowAlign} py-0 gap-0.75 text-start rounded-sm${rowIsolate}`
							: `relative group/tool flex self-start max-w-full ${rowAlign} py-0 gap-g5 text-left${rowIsolate}`
					}
				>
					{rowLabel}
					{unclip.selfExpands && (
						// Upstream `Gd` with `controls`: it covers the row while the text clips, then steps aside so the
						// open text can be selected and its first line clicked closed.
						<button
							type="button"
							data-cds-row-toggle="text"
							data-cds-row-toggle-stretched={unclipped ? undefined : ""}
							aria-controls={`${statusId}-text`}
							aria-expanded={unclipped}
							aria-labelledby={labelledBy}
							onClick={unclip.toggle}
							className={unclipped ? TOGGLE_UNSTRETCHED : TOGGLE_STRETCHED}
						>
							<span
								aria-hidden="true"
								className={`inline-flex h-[1lh] items-center justify-center ${ink}`}
							>
								<ChevronIcon expanded={unclipped} size={12} />
							</span>
						</button>
					)}
					{media}
				</div>
				{body}
				{announcer}
			</div>,
		);
	}

	// Upstream returns focus to the toggle only from a root-level status (`$2`); nested steps keep no hook.
	const disclosure = (
		<div
			ref={isTurnStatus ? focusReturn.rootRef : undefined}
			data-tool-row=""
			data-tool-anchor={toolAnchor}
			data-turn-status={isTurnStatus ? "" : undefined}
			data-standalone-tool-row={isTurnStatus ? "" : undefined}
			data-find-omitted={nested ? undefined : ""}
			className={isTurnStatus ? TURN_STATUS_CLASS : "flex flex-col w-full"}
		>
			<div
				role="button"
				tabIndex={0}
				aria-expanded={expanded}
				aria-controls={expanded ? bodyId : undefined}
				aria-labelledby={labelledBy}
				data-state={busyAgent ? "busy" : undefined}
				data-cds-row=""
				data-cds-row-toggle={isTurnStatus ? "" : undefined}
				onClick={toggleExpanded}
				onKeyDown={(e) =>
				{
					if (fromNestedControl(e)) return;
					if (e.key === "Enter" || e.key === " ")
					{
						e.preventDefault();
						toggleExpanded();
					}
				}}
				className={`relative group/tool flex items-center ${disclosureLayout} ${isTurnStatus ? "gap-g6" : "gap-g5"} text-left cursor-pointer ${TURN_STATUS_ROW_FOCUS_RING}`}
			>
				{rowLabel}
				<span className={chevronClass}>
					<ChevronIcon expanded={expanded} size={12} />
				</span>
				{media}
			</div>
			{isTurnStatus
				? focusReturn.panelMounted && (
						<div id={bodyId} data-cds-row-panel="" className="flow-root" hidden={!expanded}>
							{body}
							{bodyImages}
						</div>
					)
				: expanded && (
						<div id={bodyId} className="flow-root">
							{body}
							{bodyImages}
						</div>
					)}
			{announcer}
		</div>
	);
	return withHoistedImages(
		isTurnStatus ? (
			// Upstream `St`: a marked row is carried into the turn-mark outlet below a docked card.
			<TurnMarkCarrier holds={runningRow && markedRow} inFlight={pending}>
				<TurnStatusFrame leading={leading}>{disclosure}</TurnStatusFrame>
			</TurnMarkCarrier>
		) : markedRow ? (
			<TurnMarkCarrier holds inFlight>
				{disclosure}
			</TurnMarkCarrier>
		) : (
			disclosure
		),
	);
}

/** The summary's phrases for upstream's Phrases (`MG`): one per segment, separators leading. */
function summaryPhrases(segments: readonly SummarySegment[]): string[]
{
	return segments.map((segment, i) => `${i > 0 ? ", " : ""}${segment.verb}${segment.rest ? ` ${segment.rest}` : ""}`);
}

/** Upstream's TurnStatus label span (`y_`); the ink comes from the hover-aware wrapper. */
const COUNTED_LABEL_CLASS =
	"min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap py-[0.125em] -my-[0.125em] text-body";

/** Upstream shared-31 `h0`: a one-line wrap whose later items drop whole onto a clipped second line. */
const COUNTED_WRAP_CLASS = "-my-[0.5em] flex h-[calc(1lh+1em)] flex-wrap gap-y-[1lh] overflow-clip py-[0.5em]";
/** Upstream `c0`: the names' flexible share, never under 24px nor past their own width. */
const COUNTED_NAMES_CLASS = "min-w-6 max-w-max flex-[1_1_0]";
const COUNTED_TAIL_CLASS = "shrink-0 whitespace-pre";

/** Upstream `Es`: a phrase's leading punctuation, the whitespace after it, then the rest. */
function splitLeadingPunctuation(text: string): [string, string, string]
{
	const [, punctuation = "", space = "", rest = ""] = /^(\p{Po}?)(\s*)(.*)$/su.exec(text) ?? [];
	return [punctuation, space, rest];
}

/**
 * Upstream's group label (c24951e9f `j`): the bare phrases in the label span, until a
 * trailing part exists, when the counted line (shared-31 `S_`) pins the first phrase, wraps
 * the later ones so they drop whole rather than ellipsize the first, and draws the fold
 * (" and 2 more actions") inside that wrap and the outcomes (", 1 failed") after it.
 */
function CountedLine({
	segments,
	trailing,
	beforeMeta = false,
}: {
	segments: SummarySegment[];
	trailing: CountedTrailing | null;
	/** A meta slot follows, so the label keeps its width and the meta truncates first. */
	beforeMeta?: boolean;
})
{
	const phrases = summaryPhrases(segments);
	if (trailing === null)
	{
		return (
			<span className={beforeMeta ? `${COUNTED_LABEL_CLASS} shrink-0` : COUNTED_LABEL_CLASS}>
				<Phrases>{phrases}</Phrases>
			</span>
		);
	}
	const {rest, outcomes} = trailing;
	const [first = "", second, ...later] = phrases;
	const dir = firstStrongDir(first);
	const tail = (part: "count" | "outcomes", text: string) => (
		<bdi className={COUNTED_TAIL_CLASS} data-testid={`counted-line-${part}`}>
			{text}
		</bdi>
	);
	if (second === undefined)
	{
		return (
			<span dir={dir} className="flex min-w-0 text-body">
				<span className="min-w-0" data-testid="counted-line-names">
					<Phrases>{phrases}</Phrases>
				</span>
				{tail("count", `${rest}${outcomes}`)}
			</span>
		);
	}
	const [punctuation, space, secondName] = splitLeadingPunctuation(second);
	const [outcomesPunctuation, ...outcomesRest] = rest === "" ? ["", outcomes] : splitLeadingPunctuation(outcomes);
	return (
		<span dir={dir} className="flex min-w-0 text-body">
			<span className={`${COUNTED_WRAP_CLASS} min-w-0`}>
				<span className="min-w-0" data-testid="counted-line-first-name">
					<Phrases>{[first, punctuation]}</Phrases>
				</span>
				<span className={COUNTED_TAIL_CLASS}>{space}</span>
				<span className={`${COUNTED_WRAP_CLASS} ${COUNTED_NAMES_CLASS}`}>
					<span className={COUNTED_NAMES_CLASS} data-testid="counted-line-names">
						<Phrases>{[secondName, ...later]}</Phrases>
					</span>
					{rest !== "" && tail("count", `${rest}${outcomesPunctuation}`)}
				</span>
			</span>
			{outcomes !== "" && tail("outcomes", outcomesRest.join(""))}
		</span>
	);
}

/** What a group header's label shows: the latest running call's words, or the counted line. */
type GroupHeaderLabel =
	|
	  {
			state: "busy";
			runningText: string;
			pendingCall: ClientToolCall;
			/** A handed-off sole run's file, drawn as the row's meta beside its words (upstream `subjectOf`). */
			subject?: string;
	  }
	|
	  {
			state: "done";
	  };

function ToolCallSummary({
	calls,
	sessionId,
	notices = NO_NOTICES,
	callLines = NO_CALL_LINES,
	leading,
	handedOff,
}: {
	calls: ClientToolCall[];
	sessionId: string;
	notices?: readonly FoldedNotice[];
	callLines?: ReadonlyMap<string, number>;
	leading: boolean;
	/** The finished call of the sole run this group just grew out of, whose words it holds (upstream `subjectOf`). */
	handedOff?: ClientToolCall | undefined;
})
{
	const [expanded, toggleExpanded] = useModeExpansion(`group:${calls[0]?.id ?? `notice-${notices[0]?.lineIndex}`}`);
	const {rootRef, panelMounted} = useStepCollapseFocusReturn(expanded);
	const bodyId = useId();
	const statusId = useId();
	const backgroundOutcomes = useContext(BackgroundOutcomeContext);
	const resolveAgentName = useContext(AgentNameContext);
	const {taskNotices, leadingPeers, trailingPeers, hooks, claudeNotices} = useMemo(
		() => splitNotices(notices),
		[notices],
	);
	const summary = useMemo(
		() =>
			summarizeToolCallStats(
				// As on its row, a send to a subagent this session launched by name reads "messaged agent".
				calls.map((call) =>
					call.name === "SendMessage" && typeof call.input["to"] === "string"
						?
							{
								...call,
								recipientDescription: resolveAgentName(call.input["to"]),
							}
						: call,
				),
				[
					...taskNotices.map(({notification}) => (
					{
						kind: noticeKind(notification),
						status: notification.status,
						toolUseId: notification.toolUseId,
					})),
					...stopCompletions(calls, backgroundOutcomes),
				],
				failedLaunchIds(backgroundOutcomes),
				{
					leading: leadingPeers.length,
					trailing: trailingPeers.length,
					reprompted: hooks.length > 0,
				},
			),
		[calls, resolveAgentName, taskNotices, leadingPeers, trailingPeers, hooks, backgroundOutcomes],
	);
	// While a call is in flight, upstream names the group by that call's
	// progressive label instead of the tally.
	// oxlint-disable-next-line unicorn/prefer-array-find -- findLast is not in the ES2022 lib
	const pendingCall = calls.findLast(isPendingToolCall);
	const runningText = pendingCall === undefined ? null : stripControlsAndMask(groupRunningText(pendingCall));
	// A failed completion leads only when its launch is outside the group; a
	// launch inside it takes the failure, so its notice trails like any other.
	const leadsLabel = (notice: BackgroundNotice) =>
		notice.notification.status === "failed" && !calls.some((call) => call.id === notice.notification.toolUseId);
	const failedNotices = taskNotices.filter(leadsLabel);
	const settledNotices = taskNotices.filter((notice) => !leadsLabel(notice));
	const coalescedCalls = coalesceSameTarget(calls);
	// Upstream lists each settled notice at its chronological place: before the first step recorded after it.
	const noticesBefore = noticesByStep(
		settledNotices,
		coalescedCalls.map((item) => callLines.get(("kind" in item ? item.members[0] : item)?.id ?? "")),
	);
	// Upstream draws the grouped header in one 24px padded row whether it completed, failed, or is still running.
	const summaryLayout = TURN_STATUS_ROW_LAYOUT;
	// Upstream draws the row secondary, collapsed or open.
	const ink = "text-secondary";
	const live: GroupHeaderLabel =
		handedOff === undefined
			? pendingCall !== undefined && runningText !== null
				?
					{
						state: "busy",
						runningText,
						pendingCall,
					}
				:
					{
						state: "done",
					}
			:
				{
					state: "busy",
					runningText: stripControlsAndMask(runningToolLabel(handedOff).verb),
					pendingCall: handedOff,
					subject: stripControlsAndMask(handedOff.param.split("/").pop() ?? handedOff.param),
				};
	// Upstream gR holds the busy label (`Ky`): a new running call waits 2s behind the shown one, or only the
	// 250ms settle on the same busy line; done swaps at once.
	const held = useHeldLabel(
		live,
		live.state === "busy" ? turnStatusSwapKey("busy", live.runningText) : turnStatusSwapKey("done", null),
		turnStatusHoldOptions(live.state, false, busyLineKey(calls.filter(isPendingToolCall).map((call) => call.id))),
	);
	const busy = held.state === "busy";
	const heldSubject = held.state === "busy" ? held.subject : undefined;
	const announcement =
		held.state === "busy"
			? heldSubject === undefined
				? held.runningText
				: `${held.runningText} ${heldSubject}`
			: countedLabelText(summary);
	// Upstream's group TurnStatus holds the mark while busy; once the working line takes it, the group says the
	// in-flight step's words, unspoken, so the line announces them.
	const marked = useMarkClaim(busy);
	// Upstream `Cd`: the open step card slides back over the mark's 400ms leave once the group settles.
	const panelLeaving = useTurnStatusPanelLeaving(busy && marked, busy);
	useSayWords(
		held.state === "busy" && !marked ? announcement : undefined,
		true,
		held.state === "busy"
			?
				{
					id: held.pendingCall.id,
					startedAt: callStartMs(held.pendingCall.startedAt),
				}
			: undefined,
	);
	const busyRowCut = useRowCut(true, held.state === "busy" ? held.runningText : "");

	// Each step's place in the group's screenshot strip, which collapsed groups show at the row's end.
	const shotPlacements = useMemo(() =>
	{
		const total = calls.reduce((sum, call) => sum + (call.outputImages?.length ?? 0), 0);
		let from = 0;
		// Keyed by call id; a coalesced run takes its first call's place and strips every call's shots.
		return new Map(
			calls.map((call) =>
			{
				const placement =
				{
					from,
					total,
				};
				from += call.outputImages?.length ?? 0;
				return [call.id, placement];
			}),
		);
	}, [calls]);
	const hasGroupMedia = !expanded && [...shotPlacements.values()].some((placement) => placement.total > 0);

	// Upstream's settled header moves a trailing sole file into the row's meta slot (c24951e9f `j`):
	// "Ran 2 commands, read" + a link to input-debug.png. A file link can't sit inside the
	// toggle, so the row then holds the label, meta and stat beside a toggle of just the chevron.
	const fileMeta =
		!busy && summary.failed === 0 && summary.trailing === null ? splitTrailingFile(summary.segments) : undefined;
	// Upstream `Hpe`/`Epe`: a settled group's stat is the "View changes" link, which can't sit inside the toggle either.
	const paneHost = useOptionalPaneHost();
	const statMayLink = !busy && pendingCall === undefined;
	const split = fileMeta !== undefined || (statMayLink && paneHost !== null && hasDiffStats(summary));
	// The row is the toggle itself unless a meta slot or the stat link splits them; the row then paints the ring
	// while its toggle has keyboard focus, as upstream's stretched toggle `::after` does.
	const rowFocus = split ? SPLIT_ROW_FOCUS : TURN_STATUS_ROW_FOCUS_RING;
	const rowClass = `relative group/tool flex items-center ${hasGroupMedia ? "max-w-full min-w-0" : summaryLayout} gap-g1 text-left cursor-pointer ${rowFocus}`;
	let labelledBy = `${statusId}-label`;
	if (busy)
		labelledBy =
			heldSubject === undefined
				? `${statusId}-label ${statusId}-busy`
				: `${statusId}-label ${statusId}-meta ${statusId}-busy`;
	else if (fileMeta !== undefined) labelledBy = `${statusId}-label ${statusId}-meta`;

	const labelSpan = (
		<span className={`inline-flex items-center gap-g3 min-w-0 ${ink}`}>
			{held.state === "busy" && marked ? (
				// Upstream leads a busy group header like a busy row: the call's mark, its label, elapsed, sr "running".
				<TurnStatusMarkSlot motion="busy">
					<WorkingMark activity={toolMarkActivity(held.pendingCall.name, held.pendingCall.input)} />
				</TurnStatusMarkSlot>
			) : null}
			{/* One slot for both, so the busy label cross-fades into the counted line (a node label, keyed done|). */}
			<MorphSlot
				id={`${statusId}-label`}
				swapKey={
					held.state === "busy"
						? turnStatusSwapKey("busy", held.runningText)
						: turnStatusSwapKey("done", null)
				}
				className="max-w-full"
				hasSubject={heldSubject !== undefined}
			>
				{held.state === "busy" ? (
					<ShimmerText ref={busyRowCut} variant="secondary" className="text-body truncate min-w-0">
						{held.runningText}
					</ShimmerText>
				) : (
					<CountedLine segments={summary.segments} trailing={summary.trailing} />
				)}
			</MorphSlot>
			{heldSubject !== undefined && (
				<span id={`${statusId}-meta`} className="text-body text-primary truncate min-w-0">
					<bdi>{heldSubject}</bdi>
				</span>
			)}
			{held.state === "busy" ? (
				<>
					<RunningElapsed startedAt={held.pendingCall.startedAt} marked={marked} />
					<span id={`${statusId}-busy`} className="sr-only">
						running
					</span>
				</>
			) : null}
		</span>
	);
	const stat = hasDiffStats(summary) ? (
		<StepDiffStat
			added={summary.added}
			removed={summary.removed}
			sessionId={sessionId}
			turnUuid={calls[0]?.sourceUuid ?? ""}
			mayLink={statMayLink}
		/>
	) : null;
	const toggle = (
		<button
			type="button"
			aria-expanded={expanded}
			aria-controls={expanded ? bodyId : undefined}
			aria-labelledby={labelledBy}
			// In a split row the row's own click toggles, so the button's bubbles up to it.
			onClick={split ? undefined : toggleExpanded}
			data-cds-row={split ? undefined : ""}
			data-cds-row-toggle=""
			className={
				split
					? "flex shrink-0 items-center gap-g1 cursor-pointer outline-none hide-focus-ring focus-visible:outline-hidden"
					: rowClass
			}
		>
			{!split && labelSpan}
			{!split && stat}
			<span className={`shrink-0 ${ink} ${TURN_STATUS_CHEVRON_SIZE_CLASS} ${TURN_STATUS_ROW_CHEVRON_ANCHOR}`}>
				<ChevronIcon expanded={expanded} size={12} />
			</span>
		</button>
	);

	const header = split ? (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the row's click mirrors the toggle button, which keyboard users reach
		<div
			data-cds-row=""
			title={fileMeta === undefined ? undefined : maskSecrets(fileMeta.file.path)}
			onClick={(event) =>
			{
				if (event.target instanceof Element && event.target.closest("[data-file-ref]") !== null) return;
				toggleExpanded();
			}}
			className={rowClass}
		>
			{fileMeta === undefined ? (
				labelSpan
			) : (
				<span id={`${statusId}-text`} className={`flex min-w-0 gap-xs items-center ${ink}`}>
					<MorphSlot
						id={`${statusId}-label`}
						swapKey={turnStatusSwapKey("done", null)}
						className="max-w-full shrink-0"
					>
						<CountedLine segments={fileMeta.segments} trailing={null} beforeMeta />
					</MorphSlot>
					<span
						id={`${statusId}-meta`}
						className="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap py-[0.125em] -my-[0.125em] text-secondary group-hover/tool:text-primary group-has-[:focus-visible]/tool:text-primary"
						title={maskSecrets(fileMeta.file.path)}
					>
						<RowFileName
							path={fileMeta.file.path}
							name={fileMeta.name}
							preferDiff={fileMeta.file.preferDiff}
						/>
					</span>
				</span>
			)}
			{stat}
			{toggle}
		</div>
	) : (
		toggle
	);

	const status = (
		<div ref={rootRef} data-tool-row="" data-turn-status="" data-find-omitted="" className={TURN_STATUS_CLASS}>
			{(calls.length > 0 || notices.length > 0) && (
				<>
					{hasGroupMedia ? (
						// The thumbnails are buttons of their own, so they sit beside the toggle in the row, as upstream's do.
						<div className={`flex items-center gap-g1 ${summaryLayout}`}>
							{header}
							<RowMedia calls={calls} />
						</div>
					) : (
						header
					)}
					{panelMounted && (
						<div id={bodyId} data-cds-row-panel="" className="flow-root" hidden={!expanded}>
							{/* Upstream separates the grouped rows with hairline dividers and
                  per-child padding inside one outlined card, not with gaps
                  between rows floating on a tinted panel. */}
							<TurnStatusBodyPanel
								marked={busy && marked}
								leaving={panelLeaving}
								cardClassName={TURN_STATUS_CELLS_CLASS}
							>
								{/* Upstream lists failed completions first, as the group label leads with them. */}
								<BackgroundNoticeRun notices={failedNotices} />
								{hooks.map((notice) => (
									<StopHookMarker key={`notice-${notice.lineIndex}`} line={notice.line} />
								))}
								{leadingPeers.map((notice) => (
									<PeerMessageRow
										key={`notice-${notice.lineIndex}`}
										message={notice.message}
										sentAt={notice.sentAt}
									/>
								))}
								{coalescedCalls.map((item, itemIndex) => (
									<React.Fragment key={"kind" in item ? item.members[0]?.id : item.id}>
										<BackgroundNoticeRun notices={noticesBefore.at(itemIndex) ?? NO_TASK_NOTICES} />
										{"kind" in item ? (
											<ToolCardBoundary resetOn={toolGroupStage(item.members)}>
												<ToolCallRow
													call={runLabelCall(item.members)}
													run={item.members}
													sessionId={sessionId}
													nested
													shots={shotPlacements.get(item.members[0]?.id ?? "")}
												/>
											</ToolCardBoundary>
										) : (
											<ToolCardBoundary resetOn={toolCardStage(item)}>
												{item.name === "ReportFindings" ? (
													<ReviewCardOrRow
														call={item}
														sessionId={sessionId}
														row={
															<ToolCallRow
																call={item}
																sessionId={sessionId}
																nested
																shots={shotPlacements.get(item.id)}
															/>
														}
													/>
												) : (
													<ToolCallRow
														call={item}
														sessionId={sessionId}
														nested
														shots={shotPlacements.get(item.id)}
													/>
												)}
											</ToolCardBoundary>
										)}
										{("kind" in item ? item.members : [item]).map((member) =>
										{
											const stopped = backgroundOutcomes.stoppedBy.get(member.id);
											return stopped === undefined ? null : (
												<StoppedLaunchStep key={`stopped-${member.id}`} launch={stopped} />
											);
										})}
									</React.Fragment>
								))}
								{trailingPeers.map((notice) => (
									<PeerMessageRow
										key={`notice-${notice.lineIndex}`}
										message={notice.message}
										sentAt={notice.sentAt}
									/>
								))}
								{claudeNotices.map((notice) => (
									<ClaudeCodeNoticeSteps key={`notice-${notice.lineIndex}`} notice={notice} />
								))}
								<BackgroundNoticeRun notices={noticesBefore.at(-1) ?? NO_TASK_NOTICES} />
							</TurnStatusBodyPanel>
						</div>
					)}
					<span className="sr-only" role="status" aria-live="polite">
						{announcement}
					</span>
				</>
			)}
		</div>
	);
	return (
		// Upstream's group TurnStatus carrier: a busy group header goes below a docked card too.
		<TurnMarkCarrier holds={marked}>
			<TurnStatusFrame leading={leading}>{status}</TurnStatusFrame>
		</TurnMarkCarrier>
	);
}
