import {createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore} from "react";
import {useQuery, useQueryClient, type QueryClient} from "@tanstack/react-query";
import {useRouter} from "@tanstack/react-router";
import {z} from "zod";
import {DOMAIN_EVENTS, SSE_EVENTS} from "../lib/event-names";
import type
{
	HookSchemaDriftPayload,
	MemorySummaryPayload,
	NotificationPayload,
	NotificationEntryPayload,
	NotificationClearedPayload,
	PendingApprovalPayload,
	PlanSummaryPayload,
	SessionLinesAppendedPayload,
	SessionHookContextPayload,
	SessionSummaryPayload,
	SessionsChangedPayload,
	SessionToolPendingPayload,
	SessionToolFailedPayload,
	SubagentStartedPayload,
} from "../lib/hook-events";
import
{
	reconcileLiveSubagents,
	recordLiveSubagentStop,
	sweepLiveSubagents,
	type LiveSubagentNode,
} from "../lib/live-subagent-store";
import
{
	fetchTranscriptTail,
	mergeTranscriptData,
	type ActiveSessionListItem,
	type ProjectSessionGroup,
	type SessionListItem,
	cachedRecentSessions,
	recentSessionsInfiniteQueryOptions,
	replaceTranscriptData,
	sessionDetailQueryOptions,
	sessionOpenInQueryOptions,
	sessionQueryKeys,
	transcriptEndIndex,
	type TranscriptData,
} from "../lib/api/sessions";
import
{
	HookBackgroundTaskPayloadSchema,
	HookSessionCronPayloadSchema,
	LiveSubagentNodeSchema,
	ServerBuildPayloadSchema,
} from "../lib/runtime-domain-event-payload-schemas";
import {toMdSlug} from "../lib/md-slug";
import {outsideProvider} from "../lib/outside-provider";
import {appendClaudeChapters} from "../lib/session-chapters";
import {appendGoalStatusRows} from "../lib/session-goal";
import {isPrompt, retractedUuids} from "../lib/transcript-chain";
import {getSubagentLifecycleKey, toSubagentSessionId} from "../lib/subagents";
import {isLiveSessionState, type ActivityState} from "../lib/session-state";
import {composerServerStateQueryOptions} from "../lib/api/composer-server-state";
import type {Statusline} from "../lib/api/statusline";
import type {StreamDrop} from "../lib/stream-drop";
import type {ComposerServerState} from "../lib/composer-state";
import type {Notification, NotificationsData} from "../lib/api/notifications";
import {invalidateSessionIdentities} from "../lib/api/session-identity";
import {routinesQueryOptions, sessionLoopsQueryOptions} from "../lib/api/routines";

// ---------------------------------------------------------------------------
// State types
// ---------------------------------------------------------------------------

export interface ActiveSessionInfo
{
	sessionId: string;
	cwd: string;
	model: string;
	startedAt: number;
	lastActivity: number;
}

export interface ClaudeEventsState
{
	activeSessions: Map<string, ActiveSessionInfo>;
	/** Most recent turn settings and Stop-reported paused work for each session. */
	hookContexts: Map<string, SessionHookContextPayload>;
	/**
	 * Schema-drift notifications keyed by `hookEventName`. The latest payload
	 * for each event name wins; older drifts for the same event are replaced
	 * so the banner shows the freshest unknown-field set rather than stacking.
	 */
	hookSchemaDrifts: Map<string, HookSchemaDriftPayload>;
	/** Set of event names the user has dismissed from the banner. */
	dismissedDrifts: Set<string>;
	/**
	 * Pending tool calls keyed by `sessionId` — the most recent `PreToolUse`
	 * for each session. Cleared when the corresponding `PostToolUse`-driven
	 * `SESSION_LINES_APPENDED` arrives (or on `SESSION_ENDED`). Used by the
	 * session view to render an "in-flight" indicator before the response body
	 * lands in the JSONL.
	 */
	pendingTools: Map<string, SessionToolPendingPayload>;
	/**
	 * Failed tool calls keyed by `${sessionId}:${toolUseId}`. Populated by
	 * `PostToolUseFailure` so the session view can mark a specific tool call as
	 * errored before the JSONL watcher (~2s) picks up the failure. The Map is
	 * keyed by `toolUseId` rather than `sessionId` because multiple tool calls
	 * can fail across a session's history.
	 */
	failedTools: Map<string, SessionToolFailedPayload>;
	/**
	 * Set of session ids currently mid-compaction. Populated by `PreCompact`
	 * and cleared on the next `SESSION_LINES_APPENDED` for that session (the
	 * compacted transcript is the first new line after compaction completes).
	 */
	compactingSessions: Set<string>;
	/**
	 * The most recent `Notification` payload for each session. The session
	 * view / sidebar indicator surfaces this so the user sees Claude Code's
	 * idle / awaiting-input notifications without having to poll.
	 */
	notifications: Map<string, NotificationPayload>;
	/**
	 * In-flight subagents keyed by `${sessionId}:${agentId}` (falling back to
	 * `${sessionId}:${agentType}` when Claude Code didn't supply an agent id).
	 * Populated by `SubagentStart` and cleared by `SubagentStop` or the parent
	 * session ending.
	 */
	runningSubagents: Map<string, SubagentStartedPayload>;
	/** Live and recently-ended nodes received from the server's HMR store. */
	liveSubagents: Map<string, LiveSubagentNode>;
	/** The commit the connected server was built from, null until the stream says. */
	serverBuildSha: string | null;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type ClaudeEventsAction =
	|
	  {
			type: "SSE_EVENT";
			eventType: string;
			data: Record<string, unknown>;
			timestamp: number;
	  }
	|
	  {
			type: "DISMISS_DRIFT";
			hookEventName: string;
	  }
	|
	  {
			type: "CLEAR_DRIFTS";
	  }
	|
	  {
			type: "SWEEP_LIVE_SUBAGENTS";
			timestamp: number;
	  }
	|
	  {
			type: "RESET";
	  };

// ---------------------------------------------------------------------------
// Reducer (exported for testing)
//
// After the TanStack Query migration the reducer only tracks the activeSessions
// Map — everything else (session lists, plans, memories, tasks) is managed by
// the Query cache and patched directly from the SSE listener.
// ---------------------------------------------------------------------------

/** A fresh state with every map and set empty: the provider's initial state and what RESET returns. */
export function emptyClaudeEventsState(): ClaudeEventsState
{
	return {
		activeSessions: new Map(),
		hookContexts: new Map(),
		hookSchemaDrifts: new Map(),
		dismissedDrifts: new Set(),
		pendingTools: new Map(),
		failedTools: new Map(),
		compactingSessions: new Set(),
		notifications: new Map(),
		runningSubagents: new Map(),
		liveSubagents: new Map(),
		serverBuildSha: null,
	};
}

export function claudeEventsReducer(state: ClaudeEventsState, action: ClaudeEventsAction): ClaudeEventsState
{
	if (action.type === "RESET") return emptyClaudeEventsState();

	if (action.type === "SWEEP_LIVE_SUBAGENTS")
	{
		const liveSubagents = new Map(state.liveSubagents);
		sweepLiveSubagents(liveSubagents, action.timestamp);
		return liveSubagents.size === state.liveSubagents.size
			? state
			:
				{
					...state,
					liveSubagents,
				};
	}

	if (action.type === "DISMISS_DRIFT")
	{
		const dismissedDrifts = new Set(state.dismissedDrifts);
		dismissedDrifts.add(action.hookEventName);
		return {
			...state,
			dismissedDrifts,
		};
	}

	if (action.type === "CLEAR_DRIFTS")
	{
		if (state.hookSchemaDrifts.size === 0) return state;
		return {
			...state,
			hookSchemaDrifts: new Map(),
			dismissedDrifts: new Set(),
		};
	}

	if (action.eventType === DOMAIN_EVENTS.HOOK_SCHEMA_DRIFT)
	{
		const hookEventName =
			typeof action.data["hookEventName"] === "string" ? action.data["hookEventName"] : undefined;
		const count = typeof action.data["count"] === "number" ? action.data["count"] : 1;
		const missingFields = Array.isArray(action.data["missingFields"])
			? (action.data["missingFields"] as unknown[]).filter((v): v is string => typeof v === "string")
			: [];
		const unknownFields = Array.isArray(action.data["unknownFields"])
			? (action.data["unknownFields"] as unknown[]).filter((v): v is string => typeof v === "string")
			: [];
		if (!hookEventName) return state;
		const hookSchemaDrifts = new Map(state.hookSchemaDrifts);
		hookSchemaDrifts.set(
			hookEventName,
			{
				hookEventName,
				missingFields,
				unknownFields,
				count,
			},
		);
		// A fresh drift re-surfaces the banner — clear the dismissal so the
		// user sees the new unknown-field set.
		const dismissedDrifts = new Set(state.dismissedDrifts);
		dismissedDrifts.delete(hookEventName);
		return {
			...state,
			hookSchemaDrifts,
			dismissedDrifts,
		};
	}

	if (action.eventType === SSE_EVENTS.SERVER_BUILD)
	{
		const serverBuildSha = ServerBuildPayloadSchema.safeParse(action.data).data?.buildSha;
		if (serverBuildSha === undefined || serverBuildSha === state.serverBuildSha) return state;
		return {
			...state,
			serverBuildSha,
		};
	}

	if (action.eventType === DOMAIN_EVENTS.SUBAGENTS_SNAPSHOT)
	{
		const nodes = action.data["subagents"];
		if (!Array.isArray(nodes)) return state;
		const liveSubagents = new Map<string, LiveSubagentNode>();
		const runningSubagents = new Map<string, SubagentStartedPayload>();
		for (const value of nodes)
		{
			const node = LiveSubagentNodeSchema.safeParse(value).data;
			if (node === undefined) continue;
			liveSubagents.set(node.agentId, node);
			if (node.endedAt === null)
			{
				runningSubagents.set(getSubagentLifecycleKey(node.sessionId, node.agentId, node.agentType), node);
			}
		}
		return {
			...state,
			liveSubagents,
			runningSubagents,
		};
	}

	const sessionId = typeof action.data["sessionId"] === "string" ? action.data["sessionId"] : undefined;

	switch (action.eventType)
	{
		case SSE_EVENTS.SESSION_START:
		{
			if (!sessionId) return state;
			const activeSessions = new Map(state.activeSessions);
			activeSessions.set(
				sessionId,
				{
					sessionId,
					cwd: typeof action.data["cwd"] === "string" ? action.data["cwd"] : "",
					model: typeof action.data["model"] === "string" ? action.data["model"] : "",
					startedAt: action.timestamp,
					lastActivity: action.timestamp,
				},
			);
			return {
				...state,
				activeSessions,
			};
		}
		case SSE_EVENTS.SESSION_END:
		{
			if (!sessionId) return state;
			const hadActive = state.activeSessions.has(sessionId);
			const hadHookContext = state.hookContexts.has(sessionId);
			const hadPending = state.pendingTools.has(sessionId);
			const hadCompacting = state.compactingSessions.has(sessionId);
			const hadNotification = state.notifications.has(sessionId);
			const hadFailed = [...state.failedTools.values()].some((f) => f.sessionId === sessionId);
			const hadRunningSubagent = [...state.runningSubagents.values()].some((s) => s.sessionId === sessionId);
			if (
				!hadActive &&
				!hadHookContext &&
				!hadPending &&
				!hadCompacting &&
				!hadNotification &&
				!hadFailed &&
				!hadRunningSubagent
			)
				return state;
			const activeSessions = new Map(state.activeSessions);
			activeSessions.delete(sessionId);
			const hookContexts = new Map(state.hookContexts);
			hookContexts.delete(sessionId);
			const pendingTools = new Map(state.pendingTools);
			pendingTools.delete(sessionId);
			const compactingSessions = new Set(state.compactingSessions);
			compactingSessions.delete(sessionId);
			const notifications = new Map(state.notifications);
			notifications.delete(sessionId);
			const failedTools = new Map(state.failedTools);
			for (const [key, failed] of failedTools)
			{
				if (failed.sessionId === sessionId) failedTools.delete(key);
			}
			const runningSubagents = new Map(state.runningSubagents);
			for (const [key, sub] of runningSubagents)
			{
				if (sub.sessionId === sessionId) runningSubagents.delete(key);
			}
			const liveSubagents = new Map(state.liveSubagents);
			reconcileLiveSubagents(liveSubagents, sessionId, action.timestamp);
			return {
				...state,
				activeSessions,
				hookContexts,
				pendingTools,
				failedTools,
				compactingSessions,
				notifications,
				runningSubagents,
				liveSubagents,
			};
		}
		case DOMAIN_EVENTS.SESSION_UPDATED:
		{
			// Domain SESSION_UPDATED carries the full session summary; only the id
			// is needed here to keep the active indicator alive.
			const session = action.data["session"];
			// Narrowed inline (not via asRecord) to keep this per-event hot path free of helper calls.
			const sessionIdField =
				typeof session === "object" && session !== null && "id" in session ? session.id : undefined;
			const id = (typeof sessionIdField === "string" ? sessionIdField : undefined) ?? sessionId;
			if (!id) return state;
			const existing = state.activeSessions.get(id);
			if (!existing) return state;
			const activeSessions = new Map(state.activeSessions);
			activeSessions.set(
				id,
				{
					...existing,
					lastActivity: action.timestamp,
				},
			);
			return {
				...state,
				activeSessions,
			};
		}
		case DOMAIN_EVENTS.SESSION_HOOK_CONTEXT_CHANGED:
		{
			if (!sessionId) return state;
			const current = state.hookContexts.get(sessionId) ??
			{
				sessionId,
			};
			const next: SessionHookContextPayload =
			{
				...current,
			};
			if (typeof action.data["sessionTitle"] === "string")
			{
				next.sessionTitle = action.data["sessionTitle"];
			}
			if (typeof action.data["promptId"] === "string") next.promptId = action.data["promptId"];
			if (typeof action.data["permissionMode"] === "string")
			{
				next.permissionMode = action.data["permissionMode"];
			}
			if (typeof action.data["effortLevel"] === "string")
			{
				next.effortLevel = action.data["effortLevel"];
			}
			if (typeof action.data["model"] === "string") next.model = action.data["model"];
			const contextWindowSize = action.data["contextWindowSize"];
			if (typeof contextWindowSize === "number" || contextWindowSize === null)
			{
				next.contextWindowSize = contextWindowSize;
			}
			const backgroundTasks = z.array(HookBackgroundTaskPayloadSchema).safeParse(action.data["backgroundTasks"]);
			if (backgroundTasks.success) next.backgroundTasks = backgroundTasks.data;
			const sessionCrons = z.array(HookSessionCronPayloadSchema).safeParse(action.data["sessionCrons"]);
			if (sessionCrons.success) next.sessionCrons = sessionCrons.data;
			const hookContexts = new Map(state.hookContexts);
			hookContexts.set(sessionId, next);
			return {
				...state,
				hookContexts,
			};
		}
		case DOMAIN_EVENTS.SESSION_TOOL_PENDING:
		{
			if (!sessionId) return state;
			const toolName = typeof action.data["toolName"] === "string" ? action.data["toolName"] : "";
			const toolUseId = typeof action.data["toolUseId"] === "string" ? action.data["toolUseId"] : "";
			const pendingTools = new Map(state.pendingTools);
			pendingTools.set(
				sessionId,
				{
					sessionId,
					toolName,
					toolUseId,
				},
			);
			return {
				...state,
				pendingTools,
			};
		}
		case DOMAIN_EVENTS.SESSION_TOOL_FAILED:
		{
			if (!sessionId) return state;
			const toolName = typeof action.data["toolName"] === "string" ? action.data["toolName"] : "";
			const toolUseId = typeof action.data["toolUseId"] === "string" ? action.data["toolUseId"] : "";
			const error = typeof action.data["error"] === "string" ? action.data["error"] : "";
			const failedTools = new Map(state.failedTools);
			const key = `${sessionId}:${toolUseId}`;
			failedTools.set(
				key,
				{
					sessionId,
					toolName,
					toolUseId,
					error,
				},
			);
			// A failed tool also clears any in-flight pending indicator for the
			// same session — the tool is no longer in flight, it's errored.
			const pendingTools = new Map(state.pendingTools);
			const existingPending = pendingTools.get(sessionId);
			if (existingPending?.toolUseId === toolUseId)
			{
				pendingTools.delete(sessionId);
			}
			return {
				...state,
				failedTools,
				pendingTools,
			};
		}
		case DOMAIN_EVENTS.SESSION_LINES_APPENDED:
		{
			// Once new lines land we can clear any pending-tool / compacting state
			// for that session — the JSONL is the source of truth for what's
			// actually been executed.
			if (!sessionId) return state;
			if (!state.pendingTools.has(sessionId) && !state.compactingSessions.has(sessionId)) return state;
			const pendingTools = new Map(state.pendingTools);
			pendingTools.delete(sessionId);
			const compactingSessions = new Set(state.compactingSessions);
			compactingSessions.delete(sessionId);
			return {
				...state,
				pendingTools,
				compactingSessions,
			};
		}
		case DOMAIN_EVENTS.SESSION_COMPACTING:
		{
			if (!sessionId) return state;
			const compactingSessions = new Set(state.compactingSessions);
			compactingSessions.add(sessionId);
			return {
				...state,
				compactingSessions,
			};
		}
		case DOMAIN_EVENTS.SESSION_COMPACTED:
		{
			// Symmetric with SESSION_COMPACTING — Claude Code reports compaction is
			// done, so clear the in-progress indicator without waiting for the next
			// transcript line.
			if (!sessionId) return state;
			if (!state.compactingSessions.has(sessionId)) return state;
			const compactingSessions = new Set(state.compactingSessions);
			compactingSessions.delete(sessionId);
			return {
				...state,
				compactingSessions,
			};
		}
		case DOMAIN_EVENTS.NOTIFICATION:
		{
			if (!sessionId) return state;
			const message = typeof action.data["message"] === "string" ? action.data["message"] : "";
			const title = typeof action.data["title"] === "string" ? action.data["title"] : undefined;
			const notifications = new Map(state.notifications);
			notifications.set(
				sessionId,
				{
					sessionId,
					message,
					title,
				},
			);
			return {
				...state,
				notifications,
			};
		}
		case DOMAIN_EVENTS.SUBAGENT_STARTED:
		{
			if (!sessionId) return state;
			const agentType = typeof action.data["agentType"] === "string" ? action.data["agentType"] : "";
			const rawAgentId = typeof action.data["agentId"] === "string" ? action.data["agentId"] : "";
			const description = typeof action.data["description"] === "string" ? action.data["description"] : "";
			const parentAgentId =
				typeof action.data["parentAgentId"] === "string" ? action.data["parentAgentId"] : null;
			const startedAt =
				typeof action.data["startedAt"] === "string"
					? action.data["startedAt"]
					: new Date(action.timestamp).toISOString();
			if (rawAgentId === "") return state;
			const agentId = toSubagentSessionId(rawAgentId);
			const node: LiveSubagentNode =
			{
				sessionId,
				parentAgentId,
				agentType,
				agentId,
				description,
				startedAt,
				endedAt: null,
			};
			const runningSubagents = new Map(state.runningSubagents);
			const key = getSubagentLifecycleKey(sessionId, agentId, agentType);
			runningSubagents.set(key, node);
			const liveSubagents = new Map(state.liveSubagents);
			liveSubagents.set(agentId, node);
			return {
				...state,
				runningSubagents,
				liveSubagents,
			};
		}
		case DOMAIN_EVENTS.SUBAGENT_STOPPED:
		{
			if (!sessionId) return state;
			const agentType = typeof action.data["agentType"] === "string" ? action.data["agentType"] : "";
			const rawAgentId = typeof action.data["agentId"] === "string" ? action.data["agentId"] : "";
			if (rawAgentId === "") return state;
			const agentId = toSubagentSessionId(rawAgentId);
			const key = getSubagentLifecycleKey(sessionId, agentId, agentType);
			if (!state.runningSubagents.has(key) && !state.liveSubagents.has(agentId)) return state;
			const runningSubagents = new Map(state.runningSubagents);
			runningSubagents.delete(key);
			const liveSubagents = new Map(state.liveSubagents);
			const endedAt =
				typeof action.data["endedAt"] === "string" ? Date.parse(action.data["endedAt"]) : action.timestamp;
			recordLiveSubagentStop(liveSubagents, agentId, endedAt);
			return {
				...state,
				runningSubagents,
				liveSubagents,
			};
		}
		case DOMAIN_EVENTS.SESSION_ENDED:
		{
			// Domain SESSION_ENDED cleans up the same per-session state the
			// legacy SESSION_END case above does, scoped to data not owned by
			// the activeSessions map (which the legacy case already clears).
			if (!sessionId) return state;
			const hasFailedForSession = [...state.failedTools.values()].some((f) => f.sessionId === sessionId);
			const hasRunningSubagentForSession = [...state.runningSubagents.values()].some(
				(s) => s.sessionId === sessionId,
			);
			if (
				!state.hookContexts.has(sessionId) &&
				!state.pendingTools.has(sessionId) &&
				!state.compactingSessions.has(sessionId) &&
				!state.notifications.has(sessionId) &&
				!hasFailedForSession &&
				!hasRunningSubagentForSession
			)
			{
				return state;
			}
			const pendingTools = new Map(state.pendingTools);
			pendingTools.delete(sessionId);
			const hookContexts = new Map(state.hookContexts);
			hookContexts.delete(sessionId);
			const compactingSessions = new Set(state.compactingSessions);
			compactingSessions.delete(sessionId);
			const notifications = new Map(state.notifications);
			notifications.delete(sessionId);
			const failedTools = new Map(state.failedTools);
			for (const [key, failed] of failedTools)
			{
				if (failed.sessionId === sessionId) failedTools.delete(key);
			}
			const runningSubagents = new Map(state.runningSubagents);
			for (const [key, sub] of runningSubagents)
			{
				if (sub.sessionId === sessionId) runningSubagents.delete(key);
			}
			const liveSubagents = new Map(state.liveSubagents);
			reconcileLiveSubagents(liveSubagents, sessionId, action.timestamp);
			return {
				...state,
				hookContexts,
				pendingTools,
				failedTools,
				compactingSessions,
				notifications,
				runningSubagents,
				liveSubagents,
			};
		}
		default:
			return state;
	}
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface ClaudeEventsContextValue
{
	state: ClaudeEventsState;
	subscribeStatusline: (listener: (sessionId: string) => void) => () => void;
	subscribeSessionStates: (listener: (session: SessionStateObservation) => void) => () => void;
	subscribeReviewOffers: (listener: (sessionId: string) => void) => () => void;
	subscribeSessionRemovals: (listener: (sessionId: string) => void) => () => void;
	/** Runs each time the event stream connects, the first time included. */
	subscribeStreamConnects: (listener: () => void) => () => void;
	dismissHookSchemaDrift: (hookEventName: string) => void;
}

export interface SessionStateObservation
{
	sessionId: string;
	label: string;
	state: ActivityState;
	archived: boolean;
}

export function toSessionStateObservation(summary: SessionSummaryPayload): SessionStateObservation | null
{
	if (!isLiveSessionState(summary.state)) return null;
	return {
		sessionId: summary.id,
		label: summary.title.trim() || summary.projectName,
		state: summary.state,
		archived: summary.archived,
	};
}

export const ClaudeEventsContext = createContext<ClaudeEventsContextValue | null>(null);

/** The provider's events, or what a test set for a bare render (lib/outside-provider). */
function useClaudeEventsContext(): ClaudeEventsContextValue | null
{
	return useContext(ClaudeEventsContext) ?? outsideProvider.claudeEvents;
}

/** How the shared `/api/events` stream is recovering from a drop, null while it is up. */
export interface StreamDropStore
{
	get: () => StreamDrop;
	set: (drop: StreamDrop) => void;
	subscribe: (listener: () => void) => () => void;
}

export function createStreamDropStore(initial: StreamDrop = null): StreamDropStore
{
	let drop = initial;
	const listeners = new Set<() => void>();
	return {
		get: () => drop,
		set(next)
		{
			if (next === drop) return;
			drop = next;
			for (const listener of listeners) listener();
		},
		subscribe(listener)
		{
			listeners.add(listener);
			return () =>
			{
				listeners.delete(listener);
			};
		},
	};
}

/**
 * A store rather than a value, apart from ClaudeEventsContext: a status change re-renders neither the provider nor
 * the app, only the components that read it.
 */
export const EventStreamStatusContext = createContext<StreamDropStore>(createStreamDropStore());

export function useEventStreamStatus(): StreamDrop
{
	const store = useContext(EventStreamStatusContext);
	return useSyncExternalStore(store.subscribe, store.get, () => null);
}

/** Whether the stream is down, read only while `active`: an inactive reader never re-renders on a status change. */
export function useEventStreamConnecting(active: boolean): boolean
{
	const store = useContext(EventStreamStatusContext);
	const connecting = () => active && store.get() !== null;
	return useSyncExternalStore(store.subscribe, connecting, () => false);
}

export function useClaudeEvents(): ClaudeEventsState
{
	const ctx = useClaudeEventsContext();
	if (!ctx)
	{
		throw new Error("useClaudeEvents must be used within a ClaudeEventsProvider");
	}
	return ctx.state;
}

export function useSubscribeSessionStates(): ClaudeEventsContextValue["subscribeSessionStates"]
{
	const context = useClaudeEventsContext();
	if (!context)
	{
		throw new Error("useSubscribeSessionStates must be used within a ClaudeEventsProvider");
	}
	return context.subscribeSessionStates;
}

export function useSubscribeReviewOffers(): ClaudeEventsContextValue["subscribeReviewOffers"]
{
	const context = useClaudeEventsContext();
	if (!context)
	{
		throw new Error("useSubscribeReviewOffers must be used within a ClaudeEventsProvider");
	}
	return context.subscribeReviewOffers;
}

/** Notifies the listener with the id of every session the index drops (SSE `session-removed`). */
export function useSubscribeSessionRemovals(): ClaudeEventsContextValue["subscribeSessionRemovals"]
{
	const context = useClaudeEventsContext();
	if (!context)
	{
		throw new Error("useSubscribeSessionRemovals must be used within a ClaudeEventsProvider");
	}
	return context.subscribeSessionRemovals;
}

const NO_ACTIVE_SESSIONS: ReadonlyMap<string, ActiveSessionInfo> = new Map();

/**
 * Load the page again when the event stream connects, if `error` came from a failed query: a page whose loader or
 * suspense query failed has no mounted query left for `refetchFailedQueries` to refetch. A render crash stays.
 */
export function useReloadFailedPage(error: unknown): void
{
	const router = useRouter();
	const queryClient = useQueryClient();
	const subscribe = useClaudeEventsContext()?.subscribeStreamConnects;
	useEffect(
		() =>
			subscribe?.(() =>
			{
				const queries = queryClient.getQueryCache().getAll();
				if (queries.some((query) => query.state.error === error)) void router.invalidate();
			}),
		[subscribe, queryClient, router, error],
	);
}

/** Sessions seen starting over SSE, or none when rendered outside a ClaudeEventsProvider. */
export function useActiveSessionsIfAvailable(): ReadonlyMap<string, ActiveSessionInfo>
{
	return useClaudeEventsContext()?.state.activeSessions ?? NO_ACTIVE_SESSIONS;
}

/**
 * Convenience hook: returns true if the given session ID is in the active sessions map.
 */
export function useIsSessionActive(sessionId: string): boolean
{
	const {activeSessions} = useClaudeEvents();
	return activeSessions.has(sessionId);
}

type SessionListPage =
{
	sessions: SessionSummaryPayload[];
};

/** A cached session list's pages, in any of its shapes: infinite pages, one page, or project groups. */
function cachedListPages(queryClient: QueryClient, queryKey: readonly unknown[]): readonly SessionListPage[]
{
	if (queryKey[1] === "grouped") return queryClient.getQueryData<SessionListPage[]>(queryKey) ?? [];
	if (queryKey[2] === "infinite")
	{
		return (
			queryClient.getQueryData<
			{
				pages: SessionListPage[];
			}>(queryKey)?.pages ?? []
		);
	}
	const page = queryClient.getQueryData<SessionListPage>(queryKey);
	return page === undefined ? [] : [page];
}

/**
 * The session's row in the loaded session list caches, read once without subscribing. The most
 * recently fetched copy wins: a list no view observes keeps the row it held when last fetched,
 * so a page reading it would hold a Needs input the sidebar's own list has since dropped.
 */
export function cachedSessionSummary(queryClient: QueryClient, sessionId: string): SessionSummaryPayload | undefined
{
	const cache = queryClient.getQueryCache();
	let freshest: SessionSummaryPayload | undefined;
	let freshestAt = Number.NEGATIVE_INFINITY;
	for (const query of [
		...cache.findAll(
			{
				queryKey: sessionQueryKeys.recentLists(),
			},
		),
		...cache.findAll(
			{
				queryKey: sessionQueryKeys.groupedLists(),
			},
		),
	])
	{
		if (query.state.dataUpdatedAt <= freshestAt) continue;
		for (const page of cachedListPages(queryClient, query.queryKey))
		{
			const row = page.sessions.find((session) => session.id === sessionId);
			if (row !== undefined)
			{
				freshest = row;
				freshestAt = query.state.dataUpdatedAt;
				break;
			}
		}
	}
	return freshest;
}

/**
 * The session's row from the SSE-patched session list caches, or undefined
 * when no loaded list includes it: one cache subscription for every field.
 */
export function useCachedSessionSummary(sessionId: string): SessionSummaryPayload | undefined
{
	const queryClient = useQueryClient();
	const subscribe = useCallback(
		(onChange: () => void) => queryClient.getQueryCache().subscribe(onChange),
		[queryClient],
	);
	return useSyncExternalStore(
		subscribe,
		() => cachedSessionSummary(queryClient, sessionId),
		() => undefined,
	);
}

/**
 * Hook returning the list of undismissed schema-drift notifications, plus a
 * dismiss callback. Components render a banner over this list and call
 * `dismiss(hookEventName)` to hide it until the next drift arrives.
 */
export function useHookSchemaDrifts():
{
	drifts: HookSchemaDriftPayload[];
	dismiss: (hookEventName: string) => void;
}
{
	const ctx = useClaudeEventsContext();
	if (!ctx)
	{
		throw new Error("useHookSchemaDrifts must be used within a ClaudeEventsProvider");
	}
	const {hookSchemaDrifts, dismissedDrifts} = ctx.state;
	const drifts: HookSchemaDriftPayload[] = [];
	for (const [name, payload] of hookSchemaDrifts)
	{
		if (!dismissedDrifts.has(name)) drifts.push(payload);
	}
	return {
		drifts,
		dismiss: ctx.dismissHookSchemaDrift,
	};
}

// ---------------------------------------------------------------------------
// Cache-refresh helpers (exported for testing)
//
// Each handler invalidates the registered TanStack Query keys affected by a
// domain event. Session lists use multiple response shapes, so refetching
// avoids patching one cache with data that does not match another.
// ---------------------------------------------------------------------------

function invalidateSessionLists(queryClient: QueryClient): void
{
	void queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.groupedLists(),
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.recentLists(),
		},
	);
	// The sidebar's Scheduled section stays mounted, and a session's activity starts, fires or ends its routines.
	void queryClient.invalidateQueries(
		{
			queryKey: routinesQueryOptions.queryKey,
		},
	);
	// Session pages read their summary from the default recent list (it carries every live
	// session), so it refetches even while the sidebar is hidden or shows another Status.
	void queryClient.refetchQueries(
		{
			queryKey: recentSessionsInfiniteQueryOptions().queryKey,
			exact: true,
			type: "inactive",
		},
	);
}

/** Refresh what a batch of session changes affects, invalidating the session lists once for all of them. */
export function applySessionsChanged(queryClient: QueryClient, {added, updated, removed}: SessionsChangedPayload): void
{
	void invalidateSessionIdentities(queryClient);
	invalidateSessionLists(queryClient);
	if (added.length > 0 || removed.length > 0)
	{
		// Project session counts changed.
		void queryClient.invalidateQueries(
			{
				queryKey: ["projects"],
			},
		);
	}
	for (const projectId of new Set([
		...added.map((session) => session.project),
		...removed.map(({projectDir}) => projectDir),
	]))
	{
		void queryClient.invalidateQueries(
			{
				queryKey: ["project", projectId],
			},
		);
	}
	if (added.length > 0)
	{
		// Plan links are derived from session JSONL content — a new session may
		// reference a plan, so invalidate all plan link queries.
		void queryClient.invalidateQueries(
			{
				predicate: (query) => query.queryKey[0] === "plans" && query.queryKey[2] === "links",
			},
		);
	}
	for (const {sessionId} of removed)
	{
		// Invalidate (don't remove) the session sub-caches so that any mounted
		// useSuspenseQuery keeps showing cached data while refetching in the
		// background. Removing queries would cause useSuspenseQuery to re-suspend,
		// which triggers the route loader. If the session is transiently missing
		// (e.g. during a DB rebuild) this can create a suspend/refetch loop.
		void queryClient.invalidateQueries(
			{
				queryKey: sessionQueryKeys.detail(sessionId),
			},
		);
	}
	for (const session of updated) invalidateSessionDetail(queryClient, session);
	for (const session of [...added, ...updated]) invalidateForkParent(queryClient, session);
}

/** The parent's transcript marks its forks from its detail, which is stale until it lists this one at its fork point. */
function invalidateForkParent(
	queryClient: QueryClient,
	{id, forkedFromSessionId, forkedFromMessageUuid}: SessionSummaryPayload,
): void
{
	if (forkedFromSessionId === undefined || forkedFromMessageUuid === undefined) return;
	const {queryKey} = sessionDetailQueryOptions(forkedFromSessionId);
	const forks = queryClient.getQueryData(queryKey)?.forks ?? [];
	if (forks.some((fork) => fork.sessionId === id && fork.messageUuid === forkedFromMessageUuid)) return;
	void queryClient.invalidateQueries(
		{
			queryKey,
			exact: true,
		},
	);
}

/** A session's loops come from its indexed transcript and its latest Stop hook, so either changing makes them stale. */
export function invalidateSessionLoops(queryClient: QueryClient, sessionId: string): void
{
	void queryClient.invalidateQueries(
		{
			queryKey: sessionLoopsQueryOptions(sessionId).queryKey,
		},
	);
}

function invalidateSessionDetail(queryClient: QueryClient, session: SessionSummaryPayload): void
{
	// Invalidate session detail metadata like messageCount, gitBranch, and summary.
	// The transcript is NOT invalidated here because SESSION_LINES_APPENDED handles
	// incremental transcript updates. Invalidating the transcript would cause a
	// redundant full refetch that races with the incremental patch, potentially
	// triggering render loops when combined with useSuspenseQuery.
	void queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.detail(session.id),
			exact: true,
		},
	);
	invalidateSessionLoops(queryClient, session.id);
	// The rail's Remote Control row reads the open-in data; refetch it only when
	// the registry's bridge state moved (a `/remote-control` typed in the terminal).
	const {queryKey: openInKey} = sessionOpenInQueryOptions(session.id);
	const openIn = queryClient.getQueryData(openInKey);
	if (openIn !== undefined && openIn.remoteControl?.state !== session.remoteControlState)
	{
		void queryClient.invalidateQueries(
			{
				queryKey: openInKey,
				exact: true,
			},
		);
	}
}

export function applySessionAdded(queryClient: QueryClient, session: SessionSummaryPayload): void
{
	applySessionsChanged(
		queryClient,
		{
			added: [session],
			updated: [],
			removed: [],
		},
	);
}

export function applySessionRemoved(queryClient: QueryClient, sessionId: string, projectDir: string): void
{
	applySessionsChanged(
		queryClient,
		{
			added: [],
			updated: [],
			removed: [
				{
					sessionId,
					projectDir,
				},
			],
		},
	);
}

export function applySessionUpdated(queryClient: QueryClient, session: SessionSummaryPayload): void
{
	applySessionsChanged(
		queryClient,
		{
			added: [],
			updated: [session],
			removed: [],
		},
	);
}

export function applyPlanChanged(queryClient: QueryClient, plan: PlanSummaryPayload): void
{
	// The flat plans list now carries projects[] per item which the SSE event
	// does not — invalidate to refetch instead of patching a partial shape.
	void queryClient.invalidateQueries(
		{
			queryKey: ["plans"],
		},
	);
	// Plan detail and links queries must also be invalidated so the detail/edit
	// pages reflect external edits without waiting for staleTime expiry. Those
	// queries are keyed by the URL slug (no `.md`); the source viewer keeps the
	// on-disk filename.
	const slug = toMdSlug(plan.filename);
	void queryClient.invalidateQueries(
		{
			queryKey: ["plans", slug],
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: ["plans", slug, "links"],
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: ["source", "plan", plan.filename],
		},
	);
}

export function applyPlanRemoved(queryClient: QueryClient, filename: string): void
{
	void queryClient.invalidateQueries(
		{
			queryKey: ["plans"],
		},
	);
	const slug = toMdSlug(filename);
	queryClient.removeQueries(
		{
			queryKey: ["plans", slug, "links"],
		},
	);
	queryClient.removeQueries(
		{
			queryKey: ["plans", slug],
		},
	);
	queryClient.removeQueries(
		{
			queryKey: ["source", "plan", filename],
		},
	);
}

export function applyMemoryChanged(queryClient: QueryClient, memory: MemorySummaryPayload): void
{
	// Per-project memory list and detail are now keyed by project id. The detail
	// query is keyed by the URL slug (no `.md`), so strip the extension to match.
	void queryClient.invalidateQueries(
		{
			queryKey: ["projects", memory.project, "memories"],
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: ["projects", memory.project, "memories", toMdSlug(memory.filename)],
		},
	);
}

export function applyMemoryRemoved(queryClient: QueryClient, project: string, filename: string): void
{
	void queryClient.invalidateQueries(
		{
			queryKey: ["projects", project, "memories"],
		},
	);
	queryClient.removeQueries(
		{
			queryKey: ["projects", project, "memories", toMdSlug(filename)],
		},
	);
}

export function applyTaskChanged(queryClient: QueryClient, projectDir: string): void
{
	// SSE deltas only carry the changed task id — invalidate the affected
	// queries so they refetch with up-to-date payloads rather than splicing
	// partial data into the cache.
	void queryClient.invalidateQueries(
		{
			queryKey: ["tasks"],
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: ["tasks", "project", projectDir],
		},
	);
}

type ApprovalsData =
{
	approvals: PendingApprovalPayload[];
};

function upsertApproval(
	approvals: PendingApprovalPayload[],
	approval: PendingApprovalPayload,
): PendingApprovalPayload[]
{
	const existingIndex = approvals.findIndex((a) => a.sessionId === approval.sessionId);
	const next =
		existingIndex >= 0 ? approvals.map((a, i) => (i === existingIndex ? approval : a)) : [...approvals, approval];
	// Sort oldest-waiting first (ascending by blockedSince) to match the API.
	return next.toSorted((a, b) => (a.blockedSince < b.blockedSince ? -1 : a.blockedSince > b.blockedSince ? 1 : 0));
}

export function applyApprovalChanged(queryClient: QueryClient, approval: PendingApprovalPayload): void
{
	queryClient.setQueryData<ApprovalsData>(["approvals"], (old) =>
	{
		if (!old) return old;
		return {
			approvals: upsertApproval(old.approvals, approval),
		};
	});
	queryClient.setQueryData<ApprovalsData>(["approvals", approval.projectId], (old) =>
	{
		if (!old) return old;
		return {
			approvals: upsertApproval(old.approvals, approval),
		};
	});
}

export function applyApprovalResolved(queryClient: QueryClient, sessionId: string): void
{
	// The project-scoped cache is keyed by projectId, which the APPROVAL_RESOLVED
	// payload does not carry. getQueriesData matches every cache whose key starts
	// with ['approvals'] — both the global list and every per-project slice — so
	// filter each in one pass.
	for (const [key, data] of queryClient.getQueriesData<ApprovalsData>(
		{
			queryKey: ["approvals"],
		},
	))
	{
		if (!data) continue;
		queryClient.setQueryData<ApprovalsData>(
			key,
			{
				approvals: data.approvals.filter((a) => a.sessionId !== sessionId),
			},
		);
	}
}

function upsertNotification(notifications: Notification[], notification: NotificationEntryPayload): Notification[]
{
	// Newest-first: drop any existing entry with the same id, then prepend the
	// fresh one so the list matches the store's newest-first ordering.
	const rest = notifications.filter((n) => n.id !== notification.id);
	return [
		{
			...notification,
			unread: true,
		},
		...rest,
	];
}

export function applyNotificationAdded(queryClient: QueryClient, notification: NotificationEntryPayload): void
{
	queryClient.setQueryData<NotificationsData>(["notifications"], (old) =>
	{
		if (!old) return old;
		return {
			notifications: upsertNotification(old.notifications, notification),
		};
	});
	queryClient.setQueryData<NotificationsData>(["notifications", notification.projectId], (old) =>
	{
		if (!old) return old;
		return {
			notifications: upsertNotification(old.notifications, notification),
		};
	});
}

export function applyNotificationCleared(queryClient: QueryClient, payload: NotificationClearedPayload): void
{
	// The project-scoped cache is keyed by projectId, which the NOTIFICATION_CLEARED
	// payload does not carry. getQueriesData matches every cache whose key starts
	// with ['notifications'] — both the global list and every per-project slice —
	// so filter/empty each in one pass. `all` empties every slice; otherwise the
	// single `id` is removed.
	for (const [key, data] of queryClient.getQueriesData<NotificationsData>(
		{
			queryKey: ["notifications"],
		},
	))
	{
		if (!data) continue;
		queryClient.setQueryData<NotificationsData>(
			key,
			{
				notifications: payload.all ? [] : data.notifications.filter((n) => n.id !== payload.id),
			},
		);
	}
}

/**
 * Whether appending `lines` after `cached` forks the chain: some prompt among
 * them (transcript-chain.ts rule) is not parented on the newest non-sidechain
 * record before it, or some record retracts earlier rows. Tool results and attachments never count, so parallel
 * tool results hanging off an earlier assistant split merge as usual. The test
 * is deliberately loose (the CLI sometimes writes a prompt's parent a line or
 * two after it): a false positive costs one tail refetch, and the server's
 * `chainVersion` decides whether the cached pages are actually stale.
 */
function appendForksChain(cached: TranscriptData, lines: readonly Record<string, unknown>[]): boolean
{
	const mainUuid = (record: Record<string, unknown>) =>
		record["isSidechain"] === true || typeof record["uuid"] !== "string" ? undefined : record["uuid"];
	let newest = cached.records.findLast((record) => mainUuid(record) !== undefined)?.["uuid"];
	for (const record of lines)
	{
		// A retraction hides a row the cache may already hold, possibly on an earlier page.
		if (retractedUuids(record).length > 0) return true;
		const uuid = mainUuid(record);
		if (uuid === undefined) continue;
		const parentUuid = record["parentUuid"];
		if (newest !== undefined && typeof parentUuid === "string" && parentUuid !== newest && isPrompt(record))
		{
			return true;
		}
		newest = uuid;
	}
	return false;
}

function mergeAppendedLines(
	queryClient: QueryClient,
	queryKey: ReturnType<typeof sessionQueryKeys.transcript>,
	lines: Record<string, unknown>[],
	nextByteOffset: number,
): void
{
	queryClient.setQueryData<TranscriptData>(queryKey, (old) =>
	{
		if (!old) return old;
		// The cached window always runs to the end of the JSONL, so appended
		// lines start exactly where it stops.
		const startIndex = transcriptEndIndex(old);
		const merged = mergeTranscriptData(
			old,
			{
				records: lines,
				byteOffset: nextByteOffset,
				startIndex,
				precedingMessageCount: old.precedingMessageCount,
				// Only the server knows the whole file's chain, so an append hides
				// nothing new until the next fetch recomputes it.
				hiddenUuids: [],
				cuts: [],
				chainVersion: old.chainVersion,
				chapters: [],
				goalRows: [],
			},
		);
		return {
			...merged,
			chapters: appendClaudeChapters(old.chapters, lines, startIndex),
			goalRows: appendGoalStatusRows(old.goalRows, lines),
		};
	});
}

/** Per session, the events waiting for a transcript read in flight, which may or may not hold their lines. */
const heldEvents = new Map<string, (() => void)[]>();

/** Start holding a session's events, taking over those an older read still holds. Returns the token for `releaseEvents`. */
function holdEvents(sessionId: string): (() => void)[]
{
	const held = [...(heldEvents.get(sessionId) ?? [])];
	heldEvents.set(sessionId, held);
	return held;
}

/** Apply the held events in order, unless a newer read took them over. Their offsets drop what the read returned. */
function releaseEvents(sessionId: string, held: (() => void)[]): void
{
	if (heldEvents.get(sessionId) !== held) return;
	heldEvents.delete(sessionId);
	for (const apply of held) apply();
}

/**
 * The cached transcript an event applies to, or undefined when there is none or a read of it is in flight; then `apply`
 * runs once the read lands.
 */
function transcriptForEvent(queryClient: QueryClient, sessionId: string, apply: () => void): TranscriptData | undefined
{
	const held = heldEvents.get(sessionId);
	if (held !== undefined)
	{
		held.push(apply);
		return undefined;
	}
	const queryKey = sessionQueryKeys.transcript(sessionId);
	const cached = queryClient.getQueryData<TranscriptData>(queryKey);
	if (cached === undefined && queryClient.getQueryState(queryKey)?.fetchStatus === "fetching")
	{
		const waiting = holdEvents(sessionId);
		waiting.push(apply);
		const release = (): void =>
		{
			releaseEvents(sessionId, waiting);
		};
		queryClient
			.getQueryCache()
			.find(
				{
					queryKey,
				},
			)
			?.promise?.then(release, release);
	}
	return cached;
}

/**
 * Read the lines the cached window misses, from its end to the file's; `transcriptQueryOptions` merges them on. The read
 * starts now, so it holds everything the event that revealed the gap spoke of; events that arrive meanwhile are held and
 * applied to its result.
 */
async function catchUpTranscript(queryClient: QueryClient, sessionId: string): Promise<void>
{
	const held = holdEvents(sessionId);
	await queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.transcript(sessionId),
		},
	);
	releaseEvents(sessionId, held);
}

/** The whole-session inventories were scanned from the JSONL as it stood, so new lines make them stale. */
function invalidateTranscriptScans(queryClient: QueryClient, sessionId: string): void
{
	void queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.resources(sessionId),
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.apiRequests(sessionId),
		},
	);
}

/** Apply one SESSION_TRANSCRIPT_TAILS entry: the file reaches `byteOffset`, so a window that ends earlier missed lines. */
export function applySessionTranscriptTail(queryClient: QueryClient, sessionId: string, byteOffset: number): void
{
	const cached = transcriptForEvent(queryClient, sessionId, () =>
	{
		applySessionTranscriptTail(queryClient, sessionId, byteOffset);
	});
	if (cached === undefined || (byteOffset <= cached.byteOffset && !cached.unindexed)) return;
	void catchUpTranscript(queryClient, sessionId);
	invalidateTranscriptScans(queryClient, sessionId);
}

/**
 * Apply SESSION_LINES_APPENDED: append raw JSONL records to the transcript
 * cache. The component's useMemo on processTranscript() recomputes
 * automatically when the cache updates. Returns the JSONL index of the first
 * appended record, or null when no transcript is cached to append to.
 *
 * A forking prompt is not merged: only the server knows which rows the new
 * chain hides, including rows on pages the cache never loaded. The tail is
 * refetched instead, and `transcriptQueryOptions` replaces the cached pages
 * when its `chainVersion` changed.
 *
 * Lines are merged only where the cached window ends. An append the window
 * already holds is dropped; one that starts anywhere else means lines in
 * between never arrived (the server's first read after a restart), so the tail
 * is refetched and null returned.
 */
export function applySessionLinesAppended(
	queryClient: QueryClient,
	sessionId: string,
	payload: Pick<SessionLinesAppendedPayload, "sessionId" | "lines" | "startByteOffset" | "nextByteOffset">,
): number | null
{
	const queryKey = sessionQueryKeys.transcript(sessionId);
	const cached = transcriptForEvent(queryClient, sessionId, () =>
	{
		applySessionLinesAppended(queryClient, sessionId, payload);
	});
	if (cached === undefined || payload.nextByteOffset <= cached.byteOffset) return null;
	if (payload.startByteOffset !== cached.byteOffset)
	{
		void catchUpTranscript(queryClient, sessionId);
		invalidateTranscriptScans(queryClient, sessionId);
		return null;
	}
	const firstLine = transcriptEndIndex(cached);

	if (appendForksChain(cached, payload.lines))
	{
		void catchUpTranscript(queryClient, sessionId);
	}
	else
	{
		mergeAppendedLines(queryClient, queryKey, payload.lines, payload.nextByteOffset);
	}

	// The whole-session file and link inventory was scanned from the JSONL as it
	// stood, so appended lines make it stale. An open drawer refetches; a closed
	// one only marks the query stale, so a live session costs nothing until
	// somebody is actually looking at an inventory.
	void queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.resources(sessionId),
		},
	);
	if (payload.lines.some((line) => line["type"] === "api-request" || line["type"] === "api-request-shape"))
	{
		void queryClient.invalidateQueries(
			{
				queryKey: sessionQueryKeys.apiRequests(sessionId),
			},
		);
	}
	return firstLine;
}

/**
 * Apply SESSION_TRANSCRIPT_REWRITTEN: the CLI removed or rewrote JSONL lines
 * below the append offset (a retracted streaming attempt, a compaction), so
 * the cached window may hold rows that are gone and its indices no longer
 * match the file. Like upstream's `transcript_loaded` re-snapshot, fetch the
 * tail and replace the cache with it outright; earlier pages are dropped and
 * scrolling back refetches them. Appends that arrive meanwhile are held and
 * applied to the fetched tail if it ends before them. Nothing is fetched when
 * no transcript is cached.
 */
export async function applySessionTranscriptRewritten(queryClient: QueryClient, sessionId: string): Promise<void>
{
	if (queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript(sessionId)) === undefined) return;
	// Also the token: an overlapping rewrite takes the held events over, and then only that one writes.
	const held = holdEvents(sessionId);
	// A refetch in flight may have read the old file, and its rows would merge back into the replacement.
	void queryClient.cancelQueries(
		{
			queryKey: sessionQueryKeys.transcript(sessionId),
			exact: true,
		},
	);
	try
	{
		const fresh = await fetchTranscriptTail(sessionId);
		if (heldEvents.get(sessionId) === held) replaceTranscriptData(queryClient, sessionId, fresh);
	}
	catch
	{
		// The replacement failed: refetch the usual way rather than keep a window with removed rows.
		if (heldEvents.get(sessionId) === held)
		{
			void queryClient.invalidateQueries(
				{
					queryKey: sessionQueryKeys.transcript(sessionId),
				},
			);
		}
	}
	finally
	{
		releaseEvents(sessionId, held);
	}
	invalidateTranscriptScans(queryClient, sessionId);
}

/**
 * Catch up after the SSE stream reconnects. Only the read models that the
 * missed live events would have refreshed are invalidated: session lists,
 * active sessions, session metadata, transcripts and loops, approvals,
 * notifications and pending questions. Everything else stays cached rather than refetching on
 * every dropped connection. A transcript refetch serves the tail and any lines
 * between it and the cached window, which `transcriptQueryOptions` merges, so
 * lines appended during the gap land without discarding pages already scrolled
 * back through.
 */
export function applyReconnected(queryClient: QueryClient): void
{
	void invalidateSessionIdentities(queryClient);
	invalidateSessionLists(queryClient);
	invalidateActiveSessions(queryClient);
	const [sessionRoot] = sessionQueryKeys.all();
	void queryClient.invalidateQueries(
		{
			predicate: ({queryKey}) =>
				queryKey[0] === sessionRoot &&
				typeof queryKey[1] === "string" &&
				(queryKey.length === 2 ||
					(queryKey.length === 3 && (queryKey[2] === "transcript" || queryKey[2] === "loops"))),
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: ["approvals"],
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: ["notifications"],
		},
	);
	void queryClient.invalidateQueries(
		{
			queryKey: ["pending-question"],
		},
	);
}

/**
 * Failed queries are not retried. Whatever took a request down (a server restart) took the event stream down too, so
 * the stream connecting is when to ask again, whether or not it had ever connected before the failure.
 */
export function refetchFailedQueries(queryClient: QueryClient): void
{
	void queryClient.refetchQueries(
		{
			type: "active",
			predicate: (query) => query.state.status === "error",
		},
		{
			cancelRefetch: false,
		},
	);
}

/** The cached list row for a session from any recent, infinite recent or grouped session list. */
function findCachedSessionListItem(queryClient: QueryClient, sessionId: string): SessionListItem | undefined
{
	const recent = cachedRecentSessions(queryClient).find((session) => session.id === sessionId);
	if (recent) return recent;
	for (const [, groups] of queryClient.getQueriesData<ProjectSessionGroup[]>(
		{
			queryKey: sessionQueryKeys.groupedLists(),
		},
	))
	{
		for (const group of groups ?? [])
		{
			const found = group.sessions.find((session) => session.id === sessionId);
			if (found) return found;
		}
	}
	return undefined;
}

/**
 * New transcript lines mean the session was just active. Patch each cached
 * active-sessions list in place: bump a listed session's activity time, or add
 * a newly active one built from its cached session-list row. Only a session no
 * cached list knows forces that active list to refetch.
 */
export function applySessionActivity(queryClient: QueryClient, sessionId: string): void
{
	const now = Date.now();
	const listItem = findCachedSessionListItem(queryClient, sessionId);
	for (const [queryKey, sessions] of queryClient.getQueriesData<ActiveSessionListItem[]>(
		{
			queryKey: sessionQueryKeys.activeLists(),
		},
	))
	{
		if (sessions === undefined) continue;
		const existing = sessions.find((session) => session.sessionId === sessionId);
		let updated: ActiveSessionListItem;
		if (existing)
		{
			updated =
			{
				...existing,
				lastModified: now,
			};
		}
		else if (listItem)
		{
			updated =
			{
				sessionId,
				projectDir: listItem.project,
				projectName: listItem.projectName,
				title: listItem.title,
				createdAt: Date.parse(listItem.created),
				lastModified: now,
				state: listItem.state === "ended" ? "unknown" : listItem.state,
				unseen: listItem.unseen,
				blockedSince: listItem.blockedSince,
			};
		}
		else
		{
			void queryClient.invalidateQueries(
				{
					queryKey,
					exact: true,
				},
			);
			continue;
		}
		queryClient.setQueryData<ActiveSessionListItem[]>(queryKey, [
			updated,
			...sessions.filter((session) => session.sessionId !== sessionId),
		]);
	}
}

export function invalidateActiveSessions(queryClient: QueryClient): void
{
	// The reducer owns activeSessions state; we only invalidate the query cache
	// here so components using the active-sessions query pick up changes.
	void queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.activeLists(),
		},
	);
}

/** Refetch the details of the sessions showing the PR at `url`, the only queries that carry its check runs. */
export function invalidatePrDetails(queryClient: QueryClient, url: string): void
{
	void queryClient.invalidateQueries(
		{
			queryKey: sessionQueryKeys.all(),
			predicate: ({queryKey}) =>
			{
				const [, sessionId, ...rest] = queryKey;
				if (typeof sessionId !== "string" || rest.length > 0) return false;
				const detail = queryClient.getQueryData(sessionDetailQueryOptions(sessionId).queryKey);
				return detail?.prStatus?.url === url;
			},
		},
	);
}

export function invalidateTerminalPlacements(queryClient: QueryClient): void
{
	// Terminal pane mappings change exactly when session lifecycle events fire
	// (start/end re-panes; a prompt re-stamps the pane after a resume).
	void queryClient.invalidateQueries(
		{
			queryKey: ["terminal", "placements"],
		},
	);
}

// ---------------------------------------------------------------------------
// Statusline hook — fetches statusline JSON and re-fetches on SSE updates
// Uses the shared EventSource from ClaudeEventsProvider instead of creating
// a separate connection (which wastes resources and can cause instability).
// ---------------------------------------------------------------------------

export function useStatusline(sessionId: string): Statusline | null
{
	const ctx = useClaudeEventsContext();
	const [data, setData] = useState<Statusline | null>(null);

	const fetchStatusline = useCallback(async () =>
	{
		try
		{
			const {apiFetch} = await import("../lib/api/client");
			const {StatuslineResponse} = await import("../lib/api/statusline");
			const result = await apiFetch(
				`/api/sessions/${encodeURIComponent(sessionId)}/statusline`,
				StatuslineResponse,
			);
			if (result) setData(result);
		}
		catch
		{
			// statusline not available
		}
	}, [sessionId]);

	// Initial fetch
	useEffect(() =>
	{
		void fetchStatusline();
	}, [fetchStatusline]);

	// Subscribe to statusline updates via the shared provider EventSource
	useEffect(() =>
	{
		if (!ctx) return undefined;
		return ctx.subscribeStatusline((updatedSessionId) =>
		{
			if (updatedSessionId === sessionId)
			{
				void fetchStatusline();
			}
		});
	}, [ctx, sessionId, fetchStatusline]);

	return data;
}

/** Settings defaults + statusline snapshot for the composer chin, refreshed with the statusline. */
export function useComposerServerState(sessionId: string): ComposerServerState | null
{
	const ctx = useClaudeEventsContext();
	const queryClient = useQueryClient();
	// On an error, chin readouts fall back to transcript and hook state.
	const {data} = useQuery(composerServerStateQueryOptions(sessionId));

	useEffect(() =>
	{
		if (!ctx) return undefined;
		return ctx.subscribeStatusline((updatedSessionId) =>
		{
			if (updatedSessionId !== sessionId) return;
			void queryClient.invalidateQueries(
				{
					queryKey: composerServerStateQueryOptions(sessionId).queryKey,
				},
			);
		});
	}, [ctx, sessionId, queryClient]);

	return data ?? null;
}
