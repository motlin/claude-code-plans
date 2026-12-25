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

export interface HerdrHookStateDependencies
{
	writesEnabled: () => boolean;
	resolveTarget: typeof resolveHerdrPromptTarget;
	request: HerdrRequester;
	nextSequence: () => HerdrSequence;
	observe: (observation: HerdrReportObservation) => void;
	/** The last state reported per session, in hook arrival order. */
	reportedStates: Map<string, HerdrReportedState>;
	/** Bumped per session for each report started, so a stale retry can see it was superseded. */
	reportGenerations: Map<string, number>;
	/** The newest sequence sent per pane, so a readback can see that a later write overtook it. */
	sentSequences: Map<string, number>;
	/** When a transient failure was last observed per pane, to log at most once a minute. */
	transientFailureLoggedAt: Map<string, number>;
	sleep: (ms: number) => Promise<void>;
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
const RETRY_DELAY_MS = 250;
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
	return (
		observation.outcome === "request-error" &&
		(observation.method === "pane.report_agent" || observation.method === "pane.clear_agent_authority") &&
		observation.message.startsWith("pane_not_found:")
	);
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
	reportGenerations: new Map(),
	sentSequences: new Map(),
	transientFailureLoggedAt: new Map(),
	sleep: async (ms) =>
		new Promise((resolve) =>
		{
			setTimeout(resolve, ms);
		}),
	now: Date.now,
};

/**
 * A request that lost a race with host load rather than one herdr rejected. Each
 * herdrRequest opens a fresh connection, so retrying never reuses the dead socket.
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

/** Record a write just before it goes out. Reports can leave out of order, and herdr keeps the highest sequence. */
function recordSentSequence(paneId: string, sequence: HerdrSequence, dependencies: HerdrHookStateDependencies): void
{
	const newest = dependencies.sentSequences.get(paneId) ?? sequence.value;
	dependencies.sentSequences.set(paneId, Math.max(newest, sequence.value));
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
		const superseded = (dependencies.sentSequences.get(paneId) ?? sequence.value) > sequence.value;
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

	const requestId = `ccp:${sequence.timestamp}:${sequence.ordinal}`;
	recordSentSequence(paneId, sequence, dependencies);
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

/**
 * Send one report, retrying once on a fresh connection after a transient failure.
 * A retry is dropped when a newer report for the session started meanwhile, and a
 * failed retry is logged at most once per pane per minute.
 */
async function sendHookStateWithRetry(
	event: HookEvent,
	entry: ActiveSessionEntry | null,
	dependencies: HerdrHookStateDependencies,
	generation: number,
): Promise<void>
{
	/** Run one attempt, forwarding settled observations and returning a transient failure. */
	const attempt = async (): Promise<HerdrReportObservation | null> =>
	{
		let transient: HerdrReportObservation | null = null;
		await sendHookState(
			event,
			entry,
			{
				...dependencies,
				observe: (observation) =>
				{
					if (isTransientFailure(observation)) transient = observation;
					else dependencies.observe(observation);
				},
			},
		);
		return transient;
	};

	if ((await attempt()) === null) return;
	await dependencies.sleep(RETRY_DELAY_MS);
	if (dependencies.reportGenerations.get(event.session_id) !== generation) return;
	const failure = await attempt();
	if (failure === null) return;

	const key = failure.paneId ?? event.session_id;
	const now = dependencies.now();
	const lastLogged = dependencies.transientFailureLoggedAt.get(key);
	if (lastLogged !== undefined && now - lastLogged < TRANSIENT_LOG_INTERVAL_MS) return;
	for (const [loggedKey, loggedAt] of dependencies.transientFailureLoggedAt)
	{
		if (now - loggedAt >= TRANSIENT_LOG_INTERVAL_MS) dependencies.transientFailureLoggedAt.delete(loggedKey);
	}
	dependencies.transientFailureLoggedAt.set(key, now);
	dependencies.observe(failure);
}

/** Start a detached state report; transport failures are observed without rejecting the hook. */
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
	const generation = (dependencies.reportGenerations.get(event.session_id) ?? 0) + 1;
	dependencies.reportGenerations.set(event.session_id, generation);
	void sendHookStateWithRetry(event, entry, dependencies, generation).catch((error: unknown) =>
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
