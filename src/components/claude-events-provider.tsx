import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {DOMAIN_EVENTS, HERDR_EVENTS, SSE_EVENTS} from "../lib/event-names";
import type {JsonValue, SessionSummaryPayload} from "../lib/hook-events";
import
{
	MemorySummaryPayloadSchema,
	NotificationEntryPayloadSchema,
	PendingApprovalPayloadSchema,
	PlanSummaryPayloadSchema,
	SessionSummaryPayloadSchema,
	SessionsChangedPayloadSchema,
	SessionTranscriptTailsPayloadSchema,
} from "../lib/runtime-domain-event-payload-schemas";
import {rereadOpenFiles} from "../lib/api/file";
import {editedPath, noteDiffLines} from "../lib/diff-auto-refresh";
import {toLenient} from "../lib/lenient-schema";
import {asRecord} from "../lib/narrow";
import {herdrConnectionQueryOptions} from "../lib/api/herdr-connection";
import {PendingQuestionResponse, applyPendingQuestionChanged} from "../lib/api/pending-question";
import {PendingPlanResponse, applyPendingPlanChanged} from "../lib/api/pending-plan";
import {PendingElicitationsResponse, applyPendingElicitationsChanged} from "../lib/api/pending-elicitations";
import {groupedSessionsQueryOptions, recentSessionsInfiniteQueryOptions, sessionQueryKeys} from "../lib/api/sessions";
import {noteAnsweredPending, noteAnsweredSummary} from "../lib/answered-sessions";
import {syncUnseenFromSummaries} from "../lib/unread-store";
import {syncUnseenFromQueryCache} from "../lib/unseen-query-sync";
import {isLiveSessionState, type ActivityState} from "../lib/session-state";
import {openSharedEventSource} from "../lib/shared-event-source";
import {reloadOnStreamConnect} from "../lib/stale-chunk-reload";
import {nextStreamDrop} from "../lib/stream-drop";
import {startLiveAppendJourneys} from "../lib/perf/field-journeys";
import {isFailedMcpSnapshot} from "../lib/session-mcp-status";
import {UNTITLED_SESSION_TITLE} from "../lib/session-stand-in-title";
import
{
	ClaudeEventsContext,
	EventStreamStatusContext,
	createStreamDropStore,
	applyApprovalChanged,
	applyApprovalResolved,
	applyMemoryChanged,
	applyMemoryRemoved,
	applyNotificationAdded,
	applyNotificationCleared,
	applyPlanChanged,
	applyPlanRemoved,
	applyReconnected,
	refetchFailedQueries,
	applySessionActivity,
	applySessionAdded,
	applySessionLinesAppended,
	applySessionRemoved,
	applySessionTranscriptRewritten,
	applySessionTranscriptTail,
	applySessionUpdated,
	applySessionsChanged,
	applyTaskChanged,
	claudeEventsReducer,
	invalidateActiveSessions,
	invalidatePrDetails,
	invalidateTerminalPlacements,
	toSessionStateObservation,
	type ClaudeEventsAction,
	type ClaudeEventsContextValue,
	type SessionStateObservation,
	emptyClaudeEventsState,
	invalidateSessionLoops,
} from "../hooks/use-claude-events";

// ---------------------------------------------------------------------------
// SSE event types we subscribe to
// ---------------------------------------------------------------------------

/** The events only the reducer reads. */
const REDUCER_EVENT_TYPES = [SSE_EVENTS.SESSION_START, SSE_EVENTS.SESSION_END, SSE_EVENTS.SERVER_BUILD] as const;
// The connection event carries its own state, so it updates that query instead of refetching the pane read models.
const HERDR_EVENT_TYPES = Object.values(HERDR_EVENTS).filter((type) => type !== HERDR_EVENTS.CONNECTION_CHANGED);

const DOMAIN_EVENT_TYPES = [
	DOMAIN_EVENTS.SESSION_ADDED,
	DOMAIN_EVENTS.SESSION_REMOVED,
	DOMAIN_EVENTS.SESSION_UPDATED,
	DOMAIN_EVENTS.SESSIONS_CHANGED,
	DOMAIN_EVENTS.SESSION_STARTED,
	DOMAIN_EVENTS.SESSION_ENDED,
	DOMAIN_EVENTS.SESSION_LINES_APPENDED,
	DOMAIN_EVENTS.SESSION_TRANSCRIPT_REWRITTEN,
	DOMAIN_EVENTS.SESSION_TRANSCRIPT_TAILS,
	DOMAIN_EVENTS.SESSION_PROMPT_SUBMITTED,
	DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED,
	DOMAIN_EVENTS.SESSION_TOOL_PENDING,
	DOMAIN_EVENTS.SESSION_TOOL_FAILED,
	DOMAIN_EVENTS.SESSION_PENDING_QUESTION_CHANGED,
	DOMAIN_EVENTS.SESSION_PENDING_PLAN_CHANGED,
	DOMAIN_EVENTS.SESSION_ELICITATION_CHANGED,
	DOMAIN_EVENTS.SESSION_COMPACTING,
	DOMAIN_EVENTS.SESSION_COMPACTED,
	DOMAIN_EVENTS.SUBAGENT_STARTED,
	DOMAIN_EVENTS.SUBAGENT_STOPPED,
	DOMAIN_EVENTS.SUBAGENTS_SNAPSHOT,
	DOMAIN_EVENTS.SUBAGENTS_CHANGED,
	DOMAIN_EVENTS.WORKFLOWS_CHANGED,
	DOMAIN_EVENTS.SESSION_CONTEXT_BREAKDOWN_CHANGED,
	DOMAIN_EVENTS.SESSION_CWD_CHANGED,
	DOMAIN_EVENTS.MESSAGE_DISPLAYED,
	DOMAIN_EVENTS.NOTIFICATION,
	DOMAIN_EVENTS.NOTIFICATION_ADDED,
	DOMAIN_EVENTS.NOTIFICATION_CLEARED,
	DOMAIN_EVENTS.PLAN_CHANGED,
	DOMAIN_EVENTS.PLAN_REMOVED,
	DOMAIN_EVENTS.MEMORY_CHANGED,
	DOMAIN_EVENTS.MEMORY_REMOVED,
	DOMAIN_EVENTS.TASK_CHANGED,
	DOMAIN_EVENTS.TASK_REMOVED,
	DOMAIN_EVENTS.TASK_CREATED,
	DOMAIN_EVENTS.TASK_COMPLETED,
	DOMAIN_EVENTS.APPROVAL_CHANGED,
	DOMAIN_EVENTS.APPROVAL_RESOLVED,
	DOMAIN_EVENTS.HOOK_SCHEMA_DRIFT,
	DOMAIN_EVENTS.REVIEW_OFFERED,
	DOMAIN_EVENTS.JOBS_CHANGED,
	DOMAIN_EVENTS.PR_CHECKS_CHANGED,
] as const;

// A live event survives a key this page's build does not know, like the ones parsed by the runtime event schemas.
const LivePendingQuestionSchema = toLenient(PendingQuestionResponse);
const LivePendingPlanSchema = toLenient(PendingPlanResponse);
const LivePendingElicitationsSchema = toLenient(PendingElicitationsResponse);

/** The JSON object an SSE event carries, or undefined when its data is missing, not JSON, or not an object. */
function eventJson(e: Event): Record<string, unknown> | undefined
{
	const raw: unknown = e instanceof MessageEvent ? e.data : undefined;
	if (typeof raw !== "string") return undefined;
	try
	{
		const parsed: unknown = JSON.parse(raw);
		return asRecord(parsed);
	}
	catch
	{
		return undefined;
	}
}

/** Whether every appended line is a JSON object; parsed JSON holds only `JsonValue`s, so its fields are too. */
function isJsonObjectArray(lines: readonly unknown[]): lines is Record<string, JsonValue>[]
{
	return lines.every((line) => asRecord(line) !== undefined);
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function ClaudeEventsProvider({children}: {children: ReactNode})
{
	// useState, not useReducer: React bails out of an update whose reducer returns
	// the same state before rendering only for useState, so an event that changes
	// nothing (lines appended to a session with no pending tool) costs no commit.
	const [state, setState] = useState(emptyClaudeEventsState);
	const dispatch = useCallback((action: ClaudeEventsAction) =>
	{
		setState((current) => claudeEventsReducer(current, action));
	}, []);

	const [streamDropStore] = useState(createStreamDropStore);

	const queryClient = useQueryClient();
	const statuslineListenersRef = useRef(new Set<(sessionId: string) => void>());
	const reviewOfferListenersRef = useRef(new Set<(sessionId: string) => void>());
	const sessionRemovalListenersRef = useRef(new Set<(sessionId: string) => void>());
	const sessionStateListenersRef = useRef(new Set<(session: SessionStateObservation) => void>());
	const sessionStateObservationsRef = useRef(new Map<string, SessionStateObservation>());

	const subscribeStatusline = useCallback((listener: (sessionId: string) => void) =>
	{
		statuslineListenersRef.current.add(listener);
		return () =>
		{
			statuslineListenersRef.current.delete(listener);
		};
	}, []);

	const streamConnectListenersRef = useRef(new Set<() => void>());
	const subscribeStreamConnects = useCallback((listener: () => void) =>
	{
		streamConnectListenersRef.current.add(listener);
		return () =>
		{
			streamConnectListenersRef.current.delete(listener);
		};
	}, []);

	const subscribeReviewOffers = useCallback((listener: (sessionId: string) => void) =>
	{
		reviewOfferListenersRef.current.add(listener);
		return () =>
		{
			reviewOfferListenersRef.current.delete(listener);
		};
	}, []);

	const subscribeSessionRemovals = useCallback((listener: (sessionId: string) => void) =>
	{
		sessionRemovalListenersRef.current.add(listener);
		return () =>
		{
			sessionRemovalListenersRef.current.delete(listener);
		};
	}, []);

	const subscribeSessionStates = useCallback(
		(listener: (session: SessionStateObservation) => void) =>
		{
			const recent = queryClient.getQueryData<
			{
				pages: Array<
				{
					sessions: SessionSummaryPayload[];
				}>;
			}>(recentSessionsInfiniteQueryOptions().queryKey);
			const grouped = queryClient.getQueryData<
				Array<
				{
					sessions: SessionSummaryPayload[];
				}>
			>(groupedSessionsQueryOptions().queryKey);
			const summaries = [
				...(recent?.pages.flatMap((page) => page.sessions) ?? []),
				...(grouped?.flatMap((group) => group.sessions) ?? []),
			];
			const seededSessionIds = new Set<string>();
			for (const summary of summaries)
			{
				if (seededSessionIds.has(summary.id)) continue;
				seededSessionIds.add(summary.id);
				const existing = sessionStateObservationsRef.current.get(summary.id);
				const observation = existing
					?
						{
							...existing,
							label: summary.title.trim() || summary.projectName,
						}
					: toSessionStateObservation(summary);
				if (observation === null) continue;
				sessionStateObservationsRef.current.set(summary.id, observation);
				listener(observation);
			}

			sessionStateListenersRef.current.add(listener);
			return () =>
			{
				sessionStateListenersRef.current.delete(listener);
			};
		},
		[queryClient],
	);

	const dismissHookSchemaDrift = useCallback(
		(hookEventName: string) =>
		{
			dispatch(
				{
					type: "DISMISS_DRIFT",
					hookEventName,
				},
			);
		},
		[dispatch],
	);

	useEffect(() => syncUnseenFromQueryCache(queryClient), [queryClient]);

	useEffect(() =>
	{
		const timer = setInterval(() =>
		{
			dispatch(
				{
					type: "SWEEP_LIVE_SUBAGENTS",
					timestamp: Date.now(),
				},
			);
		}, 60_000);
		return () =>
		{
			clearInterval(timer);
		};
	}, [dispatch]);

	useEffect(() =>
	{
		function publishSessionState(sessionId: string, state: ActivityState, summary?: SessionSummaryPayload): void
		{
			const existing = sessionStateObservationsRef.current.get(sessionId);
			const observation = summary
				? toSessionStateObservation(summary)
				:
					{
						sessionId,
						label: existing?.label ?? UNTITLED_SESSION_TITLE,
						state,
						archived: existing?.archived ?? false,
					};
			if (observation === null) return;
			sessionStateObservationsRef.current.set(sessionId, observation);
			for (const listener of sessionStateListenersRef.current) listener(observation);
		}

		function noteSummaries(sessions: readonly SessionSummaryPayload[]): void
		{
			// Before publishing, so display-state listeners see the server's unseen flag.
			syncUnseenFromSummaries(sessions);
			for (const session of sessions)
			{
				noteAnsweredSummary(session.id, session.state);
				if (isLiveSessionState(session.state)) publishSessionState(session.id, session.state, session);
			}
		}

		function handleReducerEvent(e: Event)
		{
			dispatch(
				{
					type: "SSE_EVENT",
					eventType: e.type,
					// empty or non-JSON data is fine
					data: eventJson(e) ?? {},
					timestamp: Date.now(),
				},
			);
		}

		function handleStatuslineEvent(e: Event)
		{
			const sessionId = eventJson(e)?.["sessionId"];
			if (typeof sessionId === "string")
			{
				for (const listener of statuslineListenersRef.current)
				{
					listener(sessionId);
				}
			}
		}

		function handleDomainEvent(e: Event)
		{
			const data = eventJson(e);
			if (data === undefined) return;

			switch (e.type)
			{
				case DOMAIN_EVENTS.SESSION_ADDED:
				{
					const session = SessionSummaryPayloadSchema.safeParse(data["session"]).data;
					if (session)
					{
						noteSummaries([session]);
						applySessionAdded(queryClient, session);
					}
					break;
				}
				case DOMAIN_EVENTS.SESSION_REMOVED:
				{
					const sessionId = data["sessionId"];
					const projectDir = data["projectDir"];
					if (typeof sessionId === "string" && typeof projectDir === "string")
					{
						applySessionRemoved(queryClient, sessionId, projectDir);
					}
					if (typeof sessionId === "string")
					{
						for (const listener of sessionRemovalListenersRef.current) listener(sessionId);
					}
					break;
				}
				case DOMAIN_EVENTS.SESSION_UPDATED:
				{
					const session = SessionSummaryPayloadSchema.safeParse(data["session"]).data;
					if (session)
					{
						noteSummaries([session]);
						applySessionUpdated(queryClient, session);
					}
					// Also mirror into the activeSessions reducer so the "active" dot
					// stays green while .jsonl / Stop deltas keep arriving.
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSIONS_CHANGED:
				{
					const changes = SessionsChangedPayloadSchema.safeParse(data).data;
					if (changes === undefined) break;
					noteSummaries([...changes.added, ...changes.updated]);
					applySessionsChanged(queryClient, changes);
					for (const {sessionId} of changes.removed)
					{
						for (const listener of sessionRemovalListenersRef.current) listener(sessionId);
					}
					for (const session of changes.updated)
					{
						dispatch(
							{
								type: "SSE_EVENT",
								eventType: DOMAIN_EVENTS.SESSION_UPDATED,
								data:
								{
									session,
								},
								timestamp: Date.now(),
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.SESSION_LINES_APPENDED:
				{
					const sessionId = data["sessionId"];
					const lines = data["lines"];
					const startByteOffset = data["startByteOffset"];
					const nextByteOffset = data["nextByteOffset"];
					if (
						typeof sessionId === "string" &&
						Array.isArray(lines) &&
						isJsonObjectArray(lines) &&
						typeof startByteOffset === "number" &&
						typeof nextByteOffset === "number"
					)
					{
						const appended =
						{
							sessionId,
							lines,
							startByteOffset,
							nextByteOffset,
							...(typeof data["writtenAt"] === "number"
								?
									{
										writtenAt: data["writtenAt"],
									}
								: {}),
						};
						const firstLine = applySessionLinesAppended(queryClient, sessionId, appended);
						if (firstLine !== null) startLiveAppendJourneys(e, appended, firstLine);
						noteDiffLines(sessionId, lines);
						const editedPaths = new Set(lines.map(editedPath).filter((path) => path !== undefined));
						if (editedPaths.size > 0) rereadOpenFiles(queryClient, editedPaths);
						// A full deferred-tools delta is a new failed-MCP-server snapshot for the rail.
						if (lines.some(isFailedMcpSnapshot))
						{
							void queryClient.invalidateQueries(
								{
									queryKey: sessionQueryKeys.mcpStatus(sessionId),
								},
							);
						}
					}
					// An already-running session emits this event as it works; the
					// active-sessions query only refetches on lifecycle events, so
					// patch it here to keep the /active page and sidebar live.
					if (typeof sessionId === "string") applySessionActivity(queryClient, sessionId);
					// Mirror into the reducer so the pending-tool / compacting
					// indicators clear once new transcript lines actually land.
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSION_TRANSCRIPT_REWRITTEN:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string") void applySessionTranscriptRewritten(queryClient, sessionId);
					break;
				}
				case DOMAIN_EVENTS.SESSION_TRANSCRIPT_TAILS:
				{
					const tails = SessionTranscriptTailsPayloadSchema.safeParse(data).data?.tails ?? [];
					for (const {sessionId, byteOffset} of tails)
					{
						applySessionTranscriptTail(queryClient, sessionId, byteOffset);
					}
					break;
				}
				case DOMAIN_EVENTS.SESSION_PROMPT_SUBMITTED:
				{
					// The user's prompt is rendered from this delta before the
					// JSONL flush — invalidate the transcript so the next
					// useSuspenseQuery render picks up the new line. The reducer
					// also stores the prompt so the session view can show it
					// optimistically even before the refetch returns.
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string")
					{
						publishSessionState(sessionId, "working");
						void queryClient.invalidateQueries(
							{
								queryKey: sessionQueryKeys.transcript(sessionId),
							},
						);
					}
					// A prompt re-stamps the session's terminal pane after a resume.
					invalidateTerminalPlacements(queryClient);
					// Surface the session on the /active page the moment a prompt is
					// submitted, before the JSONL flush and lifecycle events land.
					invalidateActiveSessions(queryClient);
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string" && data["sessionCrons"] !== undefined)
					{
						invalidateSessionLoops(queryClient, sessionId);
					}
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSION_TOOL_PENDING:
				{
					const sessionId = data["sessionId"];
					const toolName = data["toolName"];
					if (typeof sessionId === "string")
					{
						publishSessionState(
							sessionId,
							toolName === "AskUserQuestion" || toolName === "ExitPlanMode" ? "waiting" : "working",
						);
					}
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSION_TOOL_FAILED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string") publishSessionState(sessionId, "working");
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSION_COMPACTING:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string" && data["trigger"] === "manual")
					{
						publishSessionState(sessionId, "working");
					}
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSION_COMPACTED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string" && data["trigger"] === "manual")
					{
						publishSessionState(sessionId, "idle");
					}
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.MESSAGE_DISPLAYED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string") publishSessionState(sessionId, "working");
					break;
				}
				case DOMAIN_EVENTS.SUBAGENT_STARTED:
				case DOMAIN_EVENTS.SUBAGENT_STOPPED:
				case DOMAIN_EVENTS.NOTIFICATION:
				{
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					if (e.type === DOMAIN_EVENTS.SUBAGENT_STARTED || e.type === DOMAIN_EVENTS.SUBAGENT_STOPPED)
					{
						const sessionId = data["sessionId"];
						if (typeof sessionId === "string")
						{
							void queryClient.invalidateQueries(
								{
									queryKey: sessionQueryKeys.subagents(sessionId),
								},
							);
							if (e.type === DOMAIN_EVENTS.SUBAGENT_STOPPED)
							{
								void queryClient.invalidateQueries(
									{
										queryKey: sessionQueryKeys.transcript(sessionId),
									},
								);
							}
						}
						void queryClient.invalidateQueries(
							{
								predicate: (query) =>
									query.queryKey[0] === "projects" && query.queryKey[2] === "subagents",
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.SUBAGENTS_CHANGED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string")
					{
						void queryClient.invalidateQueries(
							{
								queryKey: sessionQueryKeys.subagents(sessionId),
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.WORKFLOWS_CHANGED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string")
					{
						void queryClient.invalidateQueries(
							{
								queryKey: sessionQueryKeys.workflows(sessionId),
							},
						);
						// Agent states and superseded attempts come from the same journal and run file.
						void queryClient.invalidateQueries(
							{
								queryKey: sessionQueryKeys.subagents(sessionId),
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.SESSION_CONTEXT_BREAKDOWN_CHANGED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string")
					{
						void queryClient.invalidateQueries(
							{
								queryKey: sessionQueryKeys.contextBreakdown(sessionId),
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.SUBAGENTS_SNAPSHOT:
				{
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSION_STARTED:
				case DOMAIN_EVENTS.SESSION_ENDED:
				{
					if (e.type === DOMAIN_EVENTS.SESSION_ENDED)
					{
						const sessionId = data["sessionId"];
						if (typeof sessionId === "string") publishSessionState(sessionId, "idle");
						void queryClient.invalidateQueries(
							{
								queryKey: sessionQueryKeys.all(),
							},
						);
					}
					invalidateActiveSessions(queryClient);
					invalidateTerminalPlacements(queryClient);
					break;
				}
				case DOMAIN_EVENTS.SESSION_CWD_CHANGED:
				{
					// Sessions are keyed by project (cwd) — when a session moves to a
					// new cwd the active-sessions sidebar query must refetch so the
					// session re-homes under the new project entry. Project lists are
					// also invalidated because a session leaving a project changes
					// that project's "has-active-session" status.
					invalidateActiveSessions(queryClient);
					void queryClient.invalidateQueries(
						{
							queryKey: ["projects"],
						},
					);
					break;
				}
				case DOMAIN_EVENTS.PLAN_CHANGED:
				{
					const plan = PlanSummaryPayloadSchema.safeParse(data["plan"]).data;
					if (plan) applyPlanChanged(queryClient, plan);
					break;
				}
				case DOMAIN_EVENTS.PLAN_REMOVED:
				{
					const filename = data["filename"];
					if (typeof filename === "string") applyPlanRemoved(queryClient, filename);
					break;
				}
				case DOMAIN_EVENTS.MEMORY_CHANGED:
				{
					const memory = MemorySummaryPayloadSchema.safeParse(data["memory"]).data;
					if (memory) applyMemoryChanged(queryClient, memory);
					break;
				}
				case DOMAIN_EVENTS.MEMORY_REMOVED:
				{
					const project = data["project"];
					const filename = data["filename"];
					if (typeof project === "string" && typeof filename === "string")
					{
						applyMemoryRemoved(queryClient, project, filename);
					}
					break;
				}
				case DOMAIN_EVENTS.TASK_REMOVED:
				{
					const projectDir = data["projectDir"];
					if (typeof projectDir === "string")
					{
						applyTaskChanged(queryClient, projectDir);
					}
					else
					{
						void queryClient.invalidateQueries(
							{
								queryKey: ["tasks"],
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.TASK_CHANGED:
				{
					const projectDir = asRecord(data["task"])?.["projectDir"];
					if (typeof projectDir === "string")
					{
						applyTaskChanged(queryClient, projectDir);
					}
					else
					{
						void queryClient.invalidateQueries(
							{
								queryKey: ["tasks"],
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.TASK_CREATED:
				case DOMAIN_EVENTS.TASK_COMPLETED:
				{
					void queryClient.invalidateQueries(
						{
							queryKey: ["tasks"],
						},
					);
					break;
				}
				case DOMAIN_EVENTS.SESSION_PENDING_QUESTION_CHANGED:
				{
					const sessionId = data["sessionId"];
					const parsed = LivePendingQuestionSchema.safeParse(
						{
							pendingQuestion: data["pendingQuestion"],
						},
					);
					if (typeof sessionId === "string" && parsed.success)
					{
						const toolUseId = parsed.data.pendingQuestion?.toolUseId;
						if (toolUseId !== undefined) noteAnsweredPending(sessionId, toolUseId);
						applyPendingQuestionChanged(
							queryClient,
							{
								sessionId,
								...parsed.data,
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.SESSION_PENDING_PLAN_CHANGED:
				{
					const sessionId = data["sessionId"];
					const parsed = LivePendingPlanSchema.safeParse(
						{
							pendingPlan: data["pendingPlan"],
						},
					);
					if (typeof sessionId === "string" && parsed.success)
					{
						const toolUseId = parsed.data.pendingPlan?.toolUseId;
						if (toolUseId !== undefined) noteAnsweredPending(sessionId, toolUseId);
						applyPendingPlanChanged(
							queryClient,
							{
								sessionId,
								...parsed.data,
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.SESSION_ELICITATION_CHANGED:
				{
					const sessionId = data["sessionId"];
					const parsed = LivePendingElicitationsSchema.safeParse(
						{
							pendingElicitations: data["pendingElicitations"],
						},
					);
					if (typeof sessionId === "string" && parsed.success)
					{
						applyPendingElicitationsChanged(
							queryClient,
							{
								sessionId,
								...parsed.data,
							},
						);
					}
					break;
				}
				case DOMAIN_EVENTS.APPROVAL_CHANGED:
				{
					const approval = PendingApprovalPayloadSchema.safeParse(data["approval"]).data;
					if (approval)
					{
						noteAnsweredPending(approval.sessionId, approval.toolUseId);
						publishSessionState(approval.sessionId, "waiting");
						applyApprovalChanged(queryClient, approval);
					}
					break;
				}
				case DOMAIN_EVENTS.APPROVAL_RESOLVED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string")
					{
						publishSessionState(sessionId, "working");
						applyApprovalResolved(queryClient, sessionId);
					}
					break;
				}
				case DOMAIN_EVENTS.NOTIFICATION_ADDED:
				{
					const notification = NotificationEntryPayloadSchema.safeParse(data["notification"]).data;
					if (notification)
					{
						applyNotificationAdded(queryClient, notification);
					}
					break;
				}
				case DOMAIN_EVENTS.NOTIFICATION_CLEARED:
				{
					const id = data["id"];
					const all = data["all"];
					applyNotificationCleared(
						queryClient,
						{
							...(typeof id === "string"
								?
									{
										id,
									}
								: {}),
							...(typeof all === "boolean"
								?
									{
										all,
									}
								: {}),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.HOOK_SCHEMA_DRIFT:
				{
					dispatch(
						{
							type: "SSE_EVENT",
							eventType: e.type,
							data,
							timestamp: Date.now(),
						},
					);
					break;
				}
				case DOMAIN_EVENTS.REVIEW_OFFERED:
				{
					const sessionId = data["sessionId"];
					if (typeof sessionId === "string")
					{
						for (const listener of reviewOfferListenersRef.current) listener(sessionId);
					}
					break;
				}
				case DOMAIN_EVENTS.JOBS_CHANGED:
				{
					void queryClient.invalidateQueries(
						{
							queryKey: ["jobs"],
						},
					);
					break;
				}
				case DOMAIN_EVENTS.PR_CHECKS_CHANGED:
				{
					const url = data["url"];
					if (typeof url === "string") invalidatePrDetails(queryClient, url);
					break;
				}
				default:
					break;
			}
		}

		function handleHerdrEvent()
		{
			void queryClient.invalidateQueries(
				{
					queryKey: ["herdr", "panes"],
				},
			);
			void queryClient.invalidateQueries(
				{
					queryKey: ["herdr", "workspaces"],
				},
			);
			void queryClient.invalidateQueries(
				{
					queryKey: ["herdr", "terminals"],
				},
			);
			void queryClient.invalidateQueries(
				{
					queryKey: ["terminal", "placements"],
				},
			);
			// Only the lists whose rows carry a terminal host label read the pane table; the open session's queries don't.
			for (const queryKey of [
				sessionQueryKeys.recentLists(),
				sessionQueryKeys.groupedLists(),
				sessionQueryKeys.byIdLists(),
			])
			{
				void queryClient.invalidateQueries(
					{
						queryKey,
					},
				);
			}
		}

		function handleHerdrConnectionEvent(e: Event)
		{
			const reconnecting = eventJson(e)?.["reconnecting"];
			if (typeof reconnecting === "boolean")
			{
				queryClient.setQueryData(
					herdrConnectionQueryOptions.queryKey,
					{
						reconnecting,
					},
				);
			}
		}

		// SSE reconnection safety: with staleTime: Infinity, data is never
		// "stale" so refetchOnReconnect won't refetch after a disconnect.
		// On reconnect, catch up on the events missed during the gap. Every tab of the
		// origin shares one stream, which leaves the others of Chrome's six connections free.
		return openSharedEventSource(
			"/api/events",
			{
				attach(es)
				{
					for (const eventType of REDUCER_EVENT_TYPES)
					{
						es.addEventListener(eventType, handleReducerEvent);
					}
					for (const eventType of DOMAIN_EVENT_TYPES)
					{
						es.addEventListener(eventType, handleDomainEvent);
					}
					for (const eventType of HERDR_EVENT_TYPES)
					{
						es.addEventListener(eventType, handleHerdrEvent);
					}
					es.addEventListener(HERDR_EVENTS.CONNECTION_CHANGED, handleHerdrConnectionEvent);
					es.addEventListener(SSE_EVENTS.STATUSLINE_UPDATED, handleStatuslineEvent);
				},
				onReconnected: () =>
				{
					applyReconnected(queryClient);
					// The server may have restarted on a build that accepts the payloads; the next one it rejects shows again.
					dispatch(
						{
							type: "CLEAR_DRIFTS",
						},
					);
				},
				onStatus: (status) =>
				{
					streamDropStore.set(nextStreamDrop(streamDropStore.get(), status));
					if (status !== "connected") return;
					reloadOnStreamConnect();
					refetchFailedQueries(queryClient);
					for (const listener of streamConnectListenersRef.current) listener();
				},
			},
		);
	}, [dispatch, queryClient, streamDropStore]);

	const contextValue: ClaudeEventsContextValue = useMemo(
		() => (
		{
			state,
			subscribeStatusline,
			subscribeSessionStates,
			subscribeReviewOffers,
			subscribeSessionRemovals,
			subscribeStreamConnects,
			dismissHookSchemaDrift,
		}),
		[
			state,
			subscribeStatusline,
			subscribeSessionStates,
			subscribeReviewOffers,
			subscribeSessionRemovals,
			subscribeStreamConnects,
			dismissHookSchemaDrift,
		],
	);

	return (
		<ClaudeEventsContext.Provider value={contextValue}>
			<EventStreamStatusContext.Provider value={streamDropStore}>{children}</EventStreamStatusContext.Provider>
		</ClaudeEventsContext.Provider>
	);
}
