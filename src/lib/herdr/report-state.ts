import {isDeepStrictEqual} from "node:util";
import type {ActiveSessionEntry} from "../active-session-store";
import {isSubagentScopedEvent, type HookEvent} from "../hook-events";
import type {HerdrResult} from "./client";
import {herdrRequest} from "./client";
import {herdrWritesEnabled, resolveHerdrPromptTarget} from "./prompt";
import type {HerdrRequester, HerdrWirePane} from "./panes";
import {HerdrPaneInfoResultSchema} from "./schema";
import {nonEmpty} from "../non-empty";

export type HerdrReportedState = "idle" | "working" | "blocked" | "unknown";

export interface HerdrHookState
{
	state: HerdrReportedState;
	message: string;
}

export interface HerdrReportObservation
{
	outcome: "verified" | "superseded" | "metadata-fallback" | "request-error" | "verification-error";
	method: "pane.report_agent" | "pane.report_metadata" | "pane.clear_agent_authority";
	paneId: string | null;
	message: string;
}

interface HerdrSequence
{
	timestamp: number;
	ordinal: number;
	value: number;
}

interface SentReport
{
	sessionId: string;
	sequence: number;
}

export interface HerdrHookStateDependencies
{
	writesEnabled: () => boolean;
	resolveTarget: typeof resolveHerdrPromptTarget;
	request: HerdrRequester;
	nextSequence: () => HerdrSequence;
	observe: (observation: HerdrReportObservation) => void;
	/** The last state reported per session, in hook arrival order. */
	reportedStates: Map<string, HerdrReportedState>;
	/** The newest report sent per pane: a readback sees that a later write overtook it, and SessionEnd whose labels it shows. */
	sentReports: Map<string, SentReport>;
	/** When a transient failure was last observed per pane, to log at most once a minute. */
	transientFailureLoggedAt: Map<string, number>;
	now: () => number;
}

const SOURCE = "ccp";
const AGENT = "claude";
const DISPLAY_AGENT = "Claude (ccp)";
const STATE_LABELS: Record<HerdrReportedState, string> =
{
	idle: "idle (ccp)",
	working: "working (ccp)",
	blocked: "blocked (ccp)",
	unknown: "unknown (ccp)",
};
/** herdr caps a metadata title at this many characters before storing it. */
const TITLE_MAX_CHARACTERS = 80;
const TRANSIENT_LOG_INTERVAL_MS = 60_000;

/** Build source-global sequence numbers that remain increasing across clock stalls and rewinds. */
export function createHerdrSequence(clock: () => number = Date.now): () => HerdrSequence
{
	let lastValue = -1;

	return () =>
	{
		const timestamp = clock();
		const baseValue = timestamp * 1000;
		const ordinal = Math.max(0, lastValue - baseValue + 1);
		const value = baseValue + ordinal;
		lastValue = value;
		return {
			timestamp,
			ordinal,
			value,
		};
	};
}

/** Map hook lifecycle edges to the four states accepted by herdr's reporting API. */
export function stateForHerdrHookEvent(event: HookEvent): HerdrHookState | null
{
	// Subagent activity says nothing about whether the root pane is working.
	if (isSubagentScopedEvent(event)) return null;
	switch (event.hook_event_name)
	{
		case "UserPromptSubmit":
			return {
				state: "working",
				message: "responding to prompt",
			};
		case "PreToolUse":
			if (event.tool_name === "AskUserQuestion" || event.tool_name === "ExitPlanMode")
			{
				return {
					state: "blocked",
					message: `waiting for ${event.tool_name}`,
				};
			}
			return {
				state: "working",
				message: `using ${event.tool_name}`,
			};
		case "PostToolUse":
			return {
				state: "working",
				message: `finished ${event.tool_name}`,
			};
		case "PostToolUseFailure":
			return {
				state: "working",
				message: `${event.tool_name} failed`,
			};
		case "MessageDisplay":
			return {
				state: "working",
				message: "writing response",
			};
		case "PreCompact":
			return event.trigger === "manual"
				?
					{
						state: "working",
						message: "compacting context",
					}
				: null;
		case "PostCompact":
			return event.trigger === "manual"
				?
					{
						state: "idle",
						message: "manual compaction complete",
					}
				: null;
		case "Stop":
			return {
				state: "idle",
				message: "ready",
			};
		case "StopFailure":
			return {
				state: "idle",
				message: `turn failed: ${event.error}`,
			};
		case "Notification":
			// Claude Code sends idle_prompt after the prompt sits idle, which heals a lost Stop.
			return event.notification_type === "idle_prompt"
				?
					{
						state: "idle",
						message: "waiting for input",
					}
				: null;
		case "Elicitation":
			return {
				state: "blocked",
				message: `waiting for ${event.mcp_server_name} input`,
			};
		case "ElicitationResult":
			return {
				state: "working",
				message: `answered ${event.mcp_server_name} input`,
			};
		default:
			return null;
	}
}

/**
 * Weak hook signals that must not override a settled state. A MessageDisplay can
 * arrive after the Stop or AskUserQuestion PreToolUse that ended its stream, and
 * the idle prompt can fire while a dialog is still open.
 */
function overridesReportedState(event: HookEvent, previous: HerdrReportedState | undefined): boolean
{
	if (event.hook_event_name === "MessageDisplay") return previous === undefined || previous === "working";
	if (event.hook_event_name === "Notification") return previous !== "blocked";
	return true;
}

/** A session running outside herdr (plain terminal, scratch agent) has no pane to report to. */
function isUnattachedSession(observation: HerdrReportObservation): boolean
{
	return (
		observation.outcome === "request-error" &&
		observation.paneId === null &&
		observation.message.startsWith("session-not-found:")
	);
}

/** A pane can close between target resolution and the report; that race is expected, not a failure. */
function isClosedPane(observation: HerdrReportObservation): boolean
{
	return observation.outcome === "request-error" && observation.message.startsWith("pane_not_found:");
}

export function logHerdrReportObservation(observation: HerdrReportObservation): void
{
	if (observation.outcome !== "request-error" && observation.outcome !== "verification-error") return;
	if (isUnattachedSession(observation)) return;
	if (isClosedPane(observation)) return;
	console.error("herdr hook-state report failed", observation);
}

const defaultDependencies: HerdrHookStateDependencies =
{
	writesEnabled: herdrWritesEnabled,
	resolveTarget: resolveHerdrPromptTarget,
	request: herdrRequest,
	nextSequence: createHerdrSequence(),
	observe: logHerdrReportObservation,
	reportedStates: new Map(),
	sentReports: new Map(),
	transientFailureLoggedAt: new Map(),
	now: Date.now,
};

/**
 * A request that broke in transport rather than one herdr rejected. herdr drops a connection whose request
 * line is slow to arrive, so a stall of this process shows up as a broken socket as well as a timeout.
 */
function isTransientFailure(observation: HerdrReportObservation): boolean
{
	if (observation.outcome !== "request-error") return false;
	if (observation.message.startsWith("timeout:")) return true;
	return observation.message.startsWith("connect-failed:") && /\b(EPIPE|ECONNRESET)\b/.test(observation.message);
}

function observeRequestError(
	dependencies: HerdrHookStateDependencies,
	method: HerdrReportObservation["method"],
	paneId: string | null,
	result: Extract<
		HerdrResult<unknown>,
		{
			ok: false;
		}
	>,
): void
{
	dependencies.observe(
		{
			outcome: "request-error",
			method,
			paneId,
			message: `${result.code}: ${result.message}`,
		},
	);
}

function metadataTitle(report: HerdrHookState): string
{
	return Array.from(report.message).slice(0, TITLE_MAX_CHARACTERS).join("");
}

/** Describe each display-metadata field where the pane differs from the report. */
function metadataDifferences(pane: HerdrWirePane, report: HerdrHookState): string[]
{
	const fields: Array<[name: string, expected: unknown, actual: unknown]> = [
		["title", metadataTitle(report), pane.title],
		["display_agent", DISPLAY_AGENT, pane.display_agent],
		["state_labels", STATE_LABELS, pane.state_labels],
		["tokens.ccp_state", report.state, pane.tokens?.["ccp_state"]],
	];
	return fields
		.filter(([, expected, actual]) => !isDeepStrictEqual(actual, expected))
		.map(
			([name, expected, actual]) =>
				`${name} expected ${JSON.stringify(expected)}, actual ${JSON.stringify(actual)}`,
		);
}

/** Name each field that still shows what only ccp writes. The title may be another source's, so it proves nothing. */
function remainingMetadata(pane: HerdrWirePane): string[]
{
	const fields: Array<[name: string, remains: boolean]> = [
		["display_agent", pane.display_agent === DISPLAY_AGENT],
		["state_labels", isDeepStrictEqual(pane.state_labels, STATE_LABELS)],
		["tokens.ccp_state", pane.tokens?.["ccp_state"] != null],
	];
	return fields.filter(([, remains]) => remains).map(([name]) => name);
}

/**
 * The session a pane now belongs to, when that is not the one that ended. ccp's newest report says whose labels
 * the pane shows; before ccp has reported to the pane (after a restart), the owner of its agent session does.
 */
function sessionThatTookOver(
	paneId: string,
	pane: HerdrWirePane,
	endedSessionId: string,
	dependencies: HerdrHookStateDependencies,
): string | null
{
	const owner = pane.agent_session?.kind === "id" ? pane.agent_session.value : null;
	const current = dependencies.sentReports.get(paneId)?.sessionId ?? owner;
	return current === endedSessionId ? null : current;
}

/** Record a write just before it goes out. Reports can leave out of order, and herdr keeps the highest sequence. */
function recordSentReport(paneId: string, report: SentReport, dependencies: HerdrHookStateDependencies): void
{
	const newest = dependencies.sentReports.get(paneId);
	if (newest === undefined || report.sequence > newest.sequence) dependencies.sentReports.set(paneId, report);
}

async function verifyPane(
	paneId: string,
	method: HerdrReportObservation["method"],
	expectedState: HerdrHookState | null,
	dependencies: HerdrHookStateDependencies,
	requestId: string,
	sequence: HerdrSequence,
): Promise<void>
{
	const response = await dependencies.request(
		{
			id: `${requestId}:verify`,
			method: "pane.get",
			params:
			{
				pane_id: paneId,
			},
		},
	);
	if (!response.ok)
	{
		observeRequestError(dependencies, method, paneId, response);
		return;
	}

	const parsed = HerdrPaneInfoResultSchema.safeParse(response.value);
	if (!parsed.success)
	{
		dependencies.observe(
			{
				outcome: "verification-error",
				method,
				paneId,
				message: "herdr returned an invalid pane.get response",
			},
		);
		return;
	}

	/** A mismatch means nothing once a newer write went out: that write's own readback checks the pane. */
	const observeMismatch = (message: string): void =>
	{
		const superseded = (dependencies.sentReports.get(paneId)?.sequence ?? sequence.value) > sequence.value;
		dependencies.observe(
			{
				outcome: superseded ? "superseded" : "verification-error",
				method,
				paneId,
				message: superseded ? "a newer report for the pane went out before the readback" : message,
			},
		);
	};

	const pane = parsed.data.pane;
	if (method === "pane.report_agent" && expectedState)
	{
		if (pane.agent_status !== expectedState.state || pane.agent !== AGENT || pane.agent_session != null)
		{
			observeMismatch(`readback did not confirm ${AGENT}/${expectedState.state} without an owner`);
			return;
		}
	}

	if (method === "pane.report_metadata" && expectedState)
	{
		const differences = metadataDifferences(pane, expectedState);
		if (differences.length > 0)
		{
			observeMismatch(`readback did not confirm ccp display metadata: ${differences.join("; ")}`);
			return;
		}
	}

	if (method === "pane.report_metadata" && !expectedState)
	{
		const remaining = remainingMetadata(pane);
		if (remaining.length > 0)
		{
			observeMismatch(`readback still shows ccp display metadata: ${remaining.join(", ")}`);
			return;
		}
	}

	if (method === "pane.clear_agent_authority" && pane.agent_session?.source === SOURCE)
	{
		observeMismatch("readback still shows a ccp-owned agent session");
		return;
	}

	dependencies.observe(
		{
			outcome: "verified",
			method,
			paneId,
			message: "pane.get confirmed write",
		},
	);
}

async function sendHookState(
	event: HookEvent,
	entry: ActiveSessionEntry | null,
	dependencies: HerdrHookStateDependencies,
): Promise<void>
{
	const report = stateForHerdrHookEvent(event);
	if (!report && event.hook_event_name !== "SessionEnd") return;
	const sequence = dependencies.nextSequence();

	const target = await dependencies.resolveTarget(event.session_id, entry ? [entry] : [], dependencies.request);
	if (!target.ok)
	{
		observeRequestError(
			dependencies,
			event.hook_event_name === "SessionEnd" ? "pane.clear_agent_authority" : "pane.report_agent",
			null,
			target,
		);
		return;
	}

	const paneId = target.value.paneId;
	// report_agent returns ok even when herdr silently rejects an owner conflict.
	// Read the current pane before choosing authority, then read it again after
	// the write so neither branch treats the response envelope as acceptance.
	const paneResponse = await dependencies.request(
		{
			id: "ccp:hook-pane",
			method: "pane.get",
			params:
			{
				pane_id: paneId,
			},
		},
	);
	if (!paneResponse.ok)
	{
		observeRequestError(
			dependencies,
			event.hook_event_name === "SessionEnd" ? "pane.clear_agent_authority" : "pane.report_agent",
			paneId,
			paneResponse,
		);
		return;
	}
	const pane = HerdrPaneInfoResultSchema.safeParse(paneResponse.value);
	if (!pane.success)
	{
		dependencies.observe(
			{
				outcome: "verification-error",
				method: event.hook_event_name === "SessionEnd" ? "pane.clear_agent_authority" : "pane.report_agent",
				paneId,
				message: "herdr returned an invalid pane.get response",
			},
		);
		return;
	}

	if (event.hook_event_name === "SessionEnd")
	{
		const currentSessionId = sessionThatTookOver(paneId, pane.data.pane, event.session_id, dependencies);
		if (currentSessionId !== null)
		{
			dependencies.observe(
				{
					outcome: "superseded",
					method: "pane.clear_agent_authority",
					paneId,
					message: `the pane now belongs to session ${currentSessionId}`,
				},
			);
			return;
		}
	}

	const requestId = `ccp:${sequence.timestamp}:${sequence.ordinal}`;
	recordSentReport(
		paneId,
		{
			sessionId: event.session_id,
			sequence: sequence.value,
		},
		dependencies,
	);
	if (event.hook_event_name === "SessionEnd")
	{
		const response = await dependencies.request(
			{
				id: requestId,
				method: "pane.clear_agent_authority",
				params:
				{
					pane_id: paneId,
					source: SOURCE,
					seq: sequence.value,
				},
			},
		);
		if (!response.ok)
		{
			observeRequestError(dependencies, "pane.clear_agent_authority", paneId, response);
			return;
		}
		await verifyPane(paneId, "pane.clear_agent_authority", null, dependencies, requestId, sequence);

		// Clearing authority leaves display metadata alone. herdr keeps metadata per source, so this
		// uncovers whatever another source set.
		const metadataRequestId = `${requestId}:metadata`;
		const metadataResponse = await dependencies.request(
			{
				id: metadataRequestId,
				method: "pane.report_metadata",
				params:
				{
					pane_id: paneId,
					source: SOURCE,
					clear_title: true,
					clear_display_agent: true,
					clear_state_labels: true,
					tokens:
					{
						ccp_state: null,
					},
					seq: sequence.value,
				},
			},
		);
		if (!metadataResponse.ok)
		{
			observeRequestError(dependencies, "pane.report_metadata", paneId, metadataResponse);
			return;
		}
		await verifyPane(paneId, "pane.report_metadata", null, dependencies, metadataRequestId, sequence);
		return;
	}

	if (!report) return;
	if (pane.data.pane.agent_session != null)
	{
		dependencies.observe(
			{
				outcome: "metadata-fallback",
				method: "pane.report_metadata",
				paneId,
				message: `agent session is owned by ${pane.data.pane.agent_session.source}`,
			},
		);
		const response = await dependencies.request(
			{
				id: requestId,
				method: "pane.report_metadata",
				params:
				{
					pane_id: paneId,
					source: SOURCE,
					title: metadataTitle(report),
					display_agent: DISPLAY_AGENT,
					state_labels: STATE_LABELS,
					tokens:
					{
						ccp_state: report.state,
					},
					seq: sequence.value,
				},
			},
		);
		if (!response.ok)
		{
			observeRequestError(dependencies, "pane.report_metadata", paneId, response);
			return;
		}
		await verifyPane(paneId, "pane.report_metadata", report, dependencies, requestId, sequence);
		return;
	}

	const response = await dependencies.request(
		{
			id: requestId,
			method: "pane.report_agent",
			params:
			{
				pane_id: paneId,
				source: SOURCE,
				agent: AGENT,
				state: report.state,
				message: report.message,
				seq: sequence.value,
			},
		},
	);
	if (!response.ok)
	{
		observeRequestError(dependencies, "pane.report_agent", paneId, response);
		return;
	}
	await verifyPane(paneId, "pane.report_agent", report, dependencies, requestId, sequence);
}

/** Pass an observation on, except a transient failure of a pane that already logged one within the last minute. */
function observeRateLimited(
	observation: HerdrReportObservation,
	sessionId: string,
	dependencies: HerdrHookStateDependencies,
): void
{
	if (isTransientFailure(observation))
	{
		const key = observation.paneId ?? sessionId;
		const now = dependencies.now();
		for (const [loggedKey, loggedAt] of dependencies.transientFailureLoggedAt)
		{
			if (now - loggedAt >= TRANSIENT_LOG_INTERVAL_MS) dependencies.transientFailureLoggedAt.delete(loggedKey);
		}
		if (dependencies.transientFailureLoggedAt.has(key)) return;
		dependencies.transientFailureLoggedAt.set(key, now);
	}
	dependencies.observe(observation);
}

/**
 * Start a detached state report; transport failures are observed without rejecting the hook.
 *
 * Each report is sent once. The session's next hook event reports the state again, and after a lost Stop the
 * idle-prompt notification does. Nothing follows a lost SessionEnd: a pane whose agent only ccp reported keeps
 * its last state, and any pane keeps ccp's title, name and labels, until another report for the pane or until it
 * closes.
 */
export function reportHookStateToHerdr(
	event: HookEvent,
	entry: ActiveSessionEntry | null,
	dependencies: HerdrHookStateDependencies = defaultDependencies,
): void
{
	if (!dependencies.writesEnabled()) return;
	if (event.hook_event_name === "SessionEnd")
	{
		dependencies.reportedStates.delete(event.session_id);
	}
	else
	{
		const report = stateForHerdrHookEvent(event);
		if (!report) return;
		if (!overridesReportedState(event, dependencies.reportedStates.get(event.session_id))) return;
		dependencies.reportedStates.set(event.session_id, report.state);
	}
	const observe = (observation: HerdrReportObservation): void =>
	{
		observeRateLimited(observation, event.session_id, dependencies);
	};
	void sendHookState(
		event,
		entry,
		{
			...dependencies,
			observe,
		},
	).catch((error: unknown) =>
	{
		dependencies.observe(
			{
				outcome: "request-error",
				method: event.hook_event_name === "SessionEnd" ? "pane.clear_agent_authority" : "pane.report_agent",
				paneId: nonEmpty(entry?.herdrPane) ?? null,
				message: error instanceof Error ? error.message : String(error),
			},
		);
	});
}
