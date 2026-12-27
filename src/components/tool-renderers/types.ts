import type {ToolResultInfo} from "../../lib/sessions";
import type {ToolUseBlock} from "../../lib/schemas";
import type {ToolResultMeta} from "../../lib/tool-labels";
import type {BashOutputView} from "../../lib/bash-output";
import type {ToolOutputShape} from "../../lib/tool-output-shape";
import {isArtifactCardCall, type ParsedArtifact} from "../../lib/artifact-output";
import type {ArtifactListEntry} from "../../lib/artifact-schemas";
import type {McpCallNotReadOnly, PermissionDecision} from "../../lib/permission-decision";
import type {ToolResultImage} from "../../lib/session-utils";
import type {Subagent} from "../../lib/subagents";
import type {SlowCommand} from "../../lib/slow-commands";
import {getAgentTypeOrNull, getTaskCreateDisplaySubject, inputFilePath, inputString} from "../../lib/tool-utils";
import {buildSubagentTree} from "../../lib/subagent-tree";
import type {ParallelSubagentGroup, SubagentTreeEntry, SubagentTreeNode} from "../../lib/subagent-tree";
import {nonEmpty} from "../../lib/non-empty";

type ToolInput = Record<string, unknown>;

/**
 * Inline subagent decoration attached to an `Agent` tool call. Resolved from
 * the session's flat `Subagent[]` list so the chat view can show the spawned
 * agent's type/status, link straight to its session, and flag parallel batches.
 */
export interface SubagentInlineInfo
{
	agentId: string;
	agentType: string | null;
	slug: string | null;
	description: string | null;
	/** Raw model id the agent ran on, e.g. `claude-haiku-4-5-20251001`. */
	model: string | null;
	startedAt: string | null;
	finishedAt: string | null;
	status: "running" | "done" | "error";
	parallelGroupKey?: string | undefined;
	parallelGroupSize?: number | undefined;
	/** The slow foreground commands the agent ran, which upstream tracks as tasks; see `SLOW_COMMAND_MS`. */
	slowCommands?: readonly SlowCommand[] | undefined;
	/** How many tool calls the agent has made; absent before its first. */
	toolCallCount?: number | undefined;
	/** The name of the agent's newest tool call; absent before its first. */
	latestToolName?: string | undefined;
}

/**
 * ClientToolCall is the flattened shape passed to individual tool renderers.
 * Built at render time from raw JSONL block + decorations + tool result info.
 */
export interface ClientToolCall
{
	id: string;
	name: string;
	input: ToolInput;
	param: string;
	result?: string | undefined;
	isError?: boolean | undefined;
	/** The failure was the user rejecting or interrupting the call; see `ToolResultInfo.stopped`. */
	stopped?: boolean | undefined;
	/** The user rejected the call with a typed reply; see `ToolResultInfo.denied`. */
	denied?: boolean | undefined;
	/** See `ToolResultInfo.deniedReply`. */
	deniedReply?: string | undefined;
	/** The auto-mode classifier refused the call; see `ToolResultInfo.blocked`. */
	blocked?: boolean | undefined;
	/** See `ToolResultInfo.neverRan`. */
	neverRan?: boolean | undefined;
	/** See `ToolResultInfo.interrupted`. */
	interrupted?: boolean | undefined;
	/** See `ToolResultInfo.blockedReason`. */
	blockedReason?: string | undefined;
	/** See `ToolResultInfo.blockedNoVerdict`. */
	blockedNoVerdict?: "unanswered" | undefined;
	/** An open question whose CLI died; see `ToolResultInfo.orphaned`. */
	orphaned?: boolean | undefined;
	duration?: number | undefined;
	sourceUuid: string;
	resultUuid?: string | undefined;
	subagentInfo?: SubagentInlineInfo | undefined;
	resultMeta?: ToolResultMeta | undefined;
	artifact?: ParsedArtifact | undefined;
	artifactList?: ArtifactListEntry[] | undefined;
	/** How the call was permitted or denied; see `ToolResultInfo.permission`. */
	permission?: PermissionDecision | undefined;
	/** Whether the Bash call ran inside the sandbox; see `ToolResultInfo.sandboxed`. */
	sandboxed?: boolean | undefined;
	/** Why Claude Code did not treat an MCP call as read-only; see `ToolResultInfo.mcpCallNotReadOnly`. */
	mcpCallNotReadOnly?: McpCallNotReadOnly | undefined;
	/** The images the result returned; see `ToolResultInfo.images`. */
	outputImages?: readonly ToolResultImage[] | undefined;
	/** See `ToolResultInfo.bashOutput`. */
	bashOutput?: BashOutputView | undefined;
	/** See `ToolResultInfo.outputShape`. */
	outputShape?: ToolOutputShape | undefined;
	/** See `ToolResultInfo.resultJson`. */
	resultJson?: string | undefined;
	/** The input failed the tool's schema, so the call renders raw under a generic label. */
	invalidInput?: true | undefined;
	/** When the assistant record that made the call was written, for an in-flight row's elapsed time. */
	startedAt?: string | undefined;
}

/**
 * Whether the call renders as an artifact card: a successful publish or open
 * whose output names a claude.ai artifact.
 */
export function isArtifactCard(call: ClientToolCall): boolean
{
	return (
		call.name === "Artifact" && call.artifact !== undefined && isArtifactCardCall(call.input, call.isError === true)
	);
}

export interface ToolRendererProps
{
	toolCall: ClientToolCall;
	/**
	 * True when the row is nested inside a grouped tool card, which already draws
	 * the card chrome and names the tool. Nested renderers drop their own header
	 * and card padding so the group never renders a card inside a card.
	 */
	nested?: boolean | undefined;
	/**
	 * True when the viewer is on the `verbose` verbosity preset. Renderers that
	 * match upstream by hiding detail (TodoWrite's checklist, which upstream
	 * never draws in the transcript) restore it here, so the reviewer can still
	 * read data a live console would have shown elsewhere.
	 */
	verbose?: boolean | undefined;
}

const AGENT_ID_RE = /agentId:\s*(\S+)/;

function isParallelGroup(entry: SubagentTreeEntry): entry is ParallelSubagentGroup
{
	return "type" in entry && entry.type === "parallel";
}

function statusForAgent(agent: {finishedAt: string | null}): "running" | "done" | "error"
{
	if (!agent.finishedAt) return "running";
	return "done";
}

export interface SubagentLookup
{
	byBareId: Map<string, SubagentInlineInfo>;
	byTypeAndDescription: Map<string, SubagentInlineInfo>;
}

function lookupKey(agentType: string | null, description: string | null): string
{
	return `${agentType ?? ""}::${description ?? ""}`;
}

/**
 * Build a lookup over a flat `Subagent[]` list keyed both by bare agent id and
 * by (agentType, description). Siblings started within 2s of each other are
 * clustered into parallel groups (via `buildSubagentTree`) so the chat can flag
 * `parallel ×N` batches. Depth is irrelevant to the inline decoration, so the
 * tree is flattened back out here.
 */
export function buildSubagentLookup(agents: Subagent[]): SubagentLookup
{
	const byBareId = new Map<string, SubagentInlineInfo>();
	const byTypeAndDescription = new Map<string, SubagentInlineInfo>();
	let parallelCounter = 0;

	function addNode(node: SubagentTreeNode, parallelKey?: string, parallelSize?: number): void
	{
		const bareId = node.agent.id.replace(/^agent-/, "");
		const entry: SubagentInlineInfo =
		{
			agentId: node.agent.id,
			agentType: node.agent.agentType,
			slug: node.agent.slug,
			description: node.agent.description,
			model: node.agent.model,
			startedAt: node.agent.startedAt,
			finishedAt: node.agent.finishedAt,
			status: statusForAgent(node.agent),
		};
		if (node.agent.slowCommands !== undefined) entry.slowCommands = node.agent.slowCommands;
		if (node.agent.toolCallCount && node.agent.latestToolName)
		{
			entry.toolCallCount = node.agent.toolCallCount;
			entry.latestToolName = node.agent.latestToolName;
		}
		if (parallelKey !== undefined) entry.parallelGroupKey = parallelKey;
		if (parallelSize !== undefined) entry.parallelGroupSize = parallelSize;
		byBareId.set(bareId, entry);
		if (node.agent.description)
		{
			byTypeAndDescription.set(lookupKey(node.agent.agentType, node.agent.description), entry);
		}
		walk(node.children);
	}

	function walk(entries: SubagentTreeEntry[]): void
	{
		for (const entry of entries)
		{
			if (isParallelGroup(entry))
			{
				const key = `pg-${parallelCounter++}`;
				const size = entry.children.length;
				for (const child of entry.children)
				{
					addNode(child, key, size);
				}
			}
			else if ("type" in entry)
			{
				for (const phase of entry.phases) walk(phase.agents);
			}
			else
			{
				addNode(entry);
			}
		}
	}

	walk(buildSubagentTree(agents));
	return {
		byBareId,
		byTypeAndDescription,
	};
}

function resolveSubagentInfo(
	name: string,
	input: Record<string, unknown>,
	result: string | undefined,
	isError: boolean | undefined,
	subagentLookup: SubagentLookup,
): SubagentInlineInfo | undefined
{
	if (name !== "Agent") return undefined;

	let info: SubagentInlineInfo | undefined;
	if (result)
	{
		const match = AGENT_ID_RE.exec(result);
		if (match?.[1])
		{
			info = subagentLookup.byBareId.get(match[1]);
		}
	}
	if (!info)
	{
		const inputAgentType = getAgentTypeOrNull(input);
		const inputDescription = inputString(input, "description") ?? null;
		if (inputDescription)
		{
			info = subagentLookup.byTypeAndDescription.get(lookupKey(inputAgentType, inputDescription));
		}
	}
	if (info)
	{
		return {
			...info,
			status: isError ? "error" : info.status,
		};
	}
	return undefined;
}

/**
 * The description a running `Agent` call's card shows until its subagent's first tool call (upstream `kt`), or null
 * once the subagent has called a tool, or when the call has no description or no resolved subagent.
 */
export function launchedAgentDescription(
	name: string,
	input: Record<string, unknown>,
	subagentInfo: SubagentInlineInfo | undefined,
): string | null
{
	if (name !== "Agent" || subagentInfo === undefined || subagentInfo.toolCallCount !== undefined) return null;
	return nonEmpty(inputString(input, "description")) ?? null;
}

/** {@link launchedAgentDescription} for a call still pending in the transcript. */
export function pendingAgentDescription(
	{
		name,
		input,
	}: Readonly<
	{
		name: string;
		input: Record<string, unknown>;
	}>,
	subagentLookup: SubagentLookup,
): string | null
{
	return launchedAgentDescription(
		name,
		input,
		resolveSubagentInfo(name, input, undefined, undefined, subagentLookup),
	);
}

/**
 * Live failure info derived from a `PostToolUseFailure` hook payload. Keyed
 * by tool_use_id in the caller's map. Lets the session view mark a tool call
 * as errored before the failure shows up in the JSONL (~2s after the hook).
 */
export interface LiveToolFailure
{
	toolUseId: string;
	error: string;
}

/**
 * Build a ClientToolCall from a tool_use content block + sidecar maps.
 * Computes all decorations client-side (diff data, markdown rendering).
 *
 * `liveFailures` is an optional map keyed by `tool_use_id` of failures
 * received over SSE from `PostToolUseFailure` hooks. If the JSONL hasn't
 * caught up yet, the live failure flips `isError` and supplies `result` so
 * the renderer can show the error message immediately.
 *
 * `invalidInput` marks a call whose input failed its tool's schema.
 */
export function buildClientToolCall(
	block: ToolUseBlock,
	sourceUuid: string,
	toolResultMap: Map<string, ToolResultInfo>,
	liveFailures?: Map<string, LiveToolFailure>,
	subagentLookup?: SubagentLookup,
	invalidInput = false,
): ClientToolCall
{
	const id = block.id;
	const name = block.name;
	const input = block.input as ToolInput;

	const call: ClientToolCall =
	{
		id,
		name,
		input,
		param: invalidInput ? "" : getToolParam(name, block.input),
		sourceUuid,
	};
	if (invalidInput) call.invalidInput = true;

	// Attach tool result info from pairing map
	const resultInfo = toolResultMap.get(id);
	if (resultInfo)
	{
		call.result = resultInfo.result;
		if (resultInfo.isError) call.isError = true;
		if (resultInfo.stopped === true) call.stopped = true;
		if (resultInfo.denied === true) call.denied = true;
		if (resultInfo.deniedReply !== undefined) call.deniedReply = resultInfo.deniedReply;
		if (resultInfo.blocked === true) call.blocked = true;
		if (resultInfo.neverRan === true) call.neverRan = true;
		if (resultInfo.interrupted === true) call.interrupted = true;
		if (resultInfo.blockedReason !== undefined) call.blockedReason = resultInfo.blockedReason;
		if (resultInfo.blockedNoVerdict !== undefined) call.blockedNoVerdict = resultInfo.blockedNoVerdict;
		if (resultInfo.orphaned === true) call.orphaned = true;
		call.resultUuid = resultInfo.resultUuid;
		if (resultInfo.duration !== undefined) call.duration = resultInfo.duration;
		if (resultInfo.resultMeta !== undefined) call.resultMeta = resultInfo.resultMeta;
		if (resultInfo.artifact !== undefined) call.artifact = resultInfo.artifact;
		if (resultInfo.artifactList !== undefined) call.artifactList = resultInfo.artifactList;
		if (resultInfo.permission !== undefined) call.permission = resultInfo.permission;
		if (resultInfo.sandboxed !== undefined) call.sandboxed = resultInfo.sandboxed;
		if (resultInfo.mcpCallNotReadOnly !== undefined) call.mcpCallNotReadOnly = resultInfo.mcpCallNotReadOnly;
		if (resultInfo.images !== undefined) call.outputImages = resultInfo.images;
		if (resultInfo.bashOutput !== undefined) call.bashOutput = resultInfo.bashOutput;
		if (resultInfo.outputShape !== undefined) call.outputShape = resultInfo.outputShape;
		if (resultInfo.resultJson !== undefined) call.resultJson = resultInfo.resultJson;
	}

	// Live failure override: if SSE told us this tool_use_id failed but the
	// JSONL hasn't been re-read yet, surface the error immediately.
	const liveFailure = liveFailures?.get(id);
	if (liveFailure && !call.isError)
	{
		call.isError = true;
		call.result = nonEmpty(call.result) ?? liveFailure.error;
	}

	// Resolve inline subagent info client-side from the session's subagent list.
	if (subagentLookup)
	{
		const subagentInfo = resolveSubagentInfo(name, block.input, call.result, call.isError, subagentLookup);
		if (subagentInfo) call.subagentInfo = subagentInfo;
	}

	return call;
}

function truncate(value: string, maxLength = 60): string
{
	return value.length > maxLength ? value.slice(0, maxLength) + "..." : value;
}

/**
 * The call's own free-text description, when that is what the row shows as its
 * param (Bash and friends). Null when the param comes from somewhere else --
 * a file path, a query, a pattern.
 */
export function getToolDescription(name: string, input: Record<string, unknown>): string | null
{
	if (name === "ToolSearch" || name === "TaskCreate") return null;
	if (inputFilePath(input) !== undefined) return null;
	if (typeof input["description"] !== "string") return null;
	return truncate(input["description"]);
}

export function getToolParam(name: string, input: Record<string, unknown>): string
{
	if (name === "ToolSearch") return typeof input["query"] === "string" ? truncate(input["query"]) : "";
	if (name === "TaskCreate") return truncate(getTaskCreateDisplaySubject(input));
	// The schedule, not the prompt, is what "Scheduled ..." reads as upstream.
	if (name === "CronCreate") return typeof input["cron"] === "string" ? input["cron"] : "";
	const filePath = inputFilePath(input);
	if (filePath !== undefined) return filePath;
	const description = getToolDescription(name, input);
	if (description !== null) return description;
	if (typeof input["command"] === "string") return input["command"];
	if (typeof input["pattern"] === "string") return input["pattern"];
	if (typeof input["query"] === "string") return input["query"];
	if (typeof input["url"] === "string") return input["url"];
	if (typeof input["prompt"] === "string") return truncate(input["prompt"]);
	if (typeof input["skill"] === "string") return input["skill"];
	if (typeof input["subject"] === "string") return truncate(input["subject"]);
	if (typeof input["taskId"] === "string") return `#${input["taskId"]}`;
	if (typeof input["task_id"] === "string") return `#${input["task_id"]}`;
	return "";
}
