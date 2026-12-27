/**
 * The Focus transcript view's fold policy (upstream c0b85942d `Yi`): which rows of each finished turn collapse into
 * one work row, which reply stays below it, and what that row says.
 */

import {defined} from "./defined";
import {formatElapsed} from "./elapsed-format";
import type {ToolResultInfo} from "./sessions";
import {isShellTool} from "./shell-tools";
import {isRequestInterrupted, parseBashOutput} from "./session-utils";
import {parseTaskNotification, stoppedAgentDescription, type TaskNotification} from "./background-tasks";
import {taskNotificationOf, userText} from "./task-notification-lines";
import {isBenignToolError} from "./tool-labels";
import {coalesceSameTarget, targetKey} from "./tool-runs";
import type {MessageSessionLine, SessionLine} from "./transcript";
import {messageText} from "./transcript-action-targets";

/** What a turn left behind in git, listed under its work row. */
export type FocusArrival =
	|
	  {
			kind: "commit";
			sha: string;
			how?: "amended" | "cherry-picked";
	  }
	|
	  {
			kind: "push";
			branch: string;
	  }
	|
	  {
			kind: "created" | "reopened" | "merged";
			number: number;
			href?: string;
	  };

/** One reply's fold. Every index points into the lines given to {@link focusTurns}. */
export interface FocusTurn
{
	/** The prompt the reply answers; absent when the lines start mid-turn. Replies to later task notifications share it. */
	promptIndex?: number;
	/** The rows inside the work row, in order; empty when the turn has none or is still running. */
	folded: number[];
	/** The reply left visible below the work row; absent while the turn runs and when it ended without one. */
	closingIndex?: number;
	/** The work row's label, `names` then `rest`; absent when nothing folds. */
	summary?:
	{
		names: string;
		rest: string;
	};
	arrivals: FocusArrival[];
	/** The turn's last line, which the arrivals follow while nothing has folded. */
	arrivalsAfter?: number;
}

export interface FocusTurnsOptions
{
	/** Claude is working, so a last turn with no recorded end is live. */
	responding: boolean;
	/** The launching calls of background tasks that are still running. */
	runningToolUseIds?: ReadonlySet<string>;
}

type CallOutcome = "pending" | "completed" | "failed" | "denied" | "blocked" | "stopped";

interface TurnCall
{
	id: string;
	name: string;
	input: Record<string, unknown>;
	result: ToolResultInfo | undefined;
	outcome: CallOutcome;
	startedAt: number | undefined;
}

/** A line of a turn's work: an assistant line, or a task event with no calls or prose. */
interface TurnItem
{
	index: number;
	prose: string;
	calls: TurnCall[];
	/** A background task's event rather than something Claude wrote. */
	task: boolean;
	failedTask: boolean;
	/** Whether the line may join the work row. An API error or a question nobody answered stays out. */
	folds: boolean;
	/** Whether the line's prose can close the turn. */
	closes: boolean;
	at: number | undefined;
}

/** A turn being read, or a finished one waiting to see whether a later reply replaces it. */
interface TurnDraft
{
	span: PromptSpan;
	items: TurnItem[];
	startedAt: number | undefined;
	ended: boolean;
	/** A stop hook sent Claude back to work, so the hook summary that follows does not end the turn. */
	reprompted: boolean;
	closing?: TurnItem;
	superseded: boolean;
}

/** Everything between two prompts: the first reply, then any that background tasks woke Claude for. */
interface PromptSpan
{
	promptIndex: number | undefined;
	promptAt: number | undefined;
}

/** A short closing reply that a later one may replace. */
interface ShortUpdate
{
	draft: TurnDraft;
	characters: number;
}

const SHORT_UPDATE_LIMIT = 700;
/** A line break, a warning sign, a markdown link or a URL makes an update worth keeping. */
const KEPT_UPDATE = /[\n\u26A0]|\]\(|https?:\/\//;
/** Upstream `hi`: MCP calls that write to a repository. */
const MCP_GIT_WRITE =
	/^mcp__.+__(git_commit|push_files|create_or_update_file|delete_file|enable_pr_auto_merge|set_auto_merge|(create|merge)_pull_request(_with_copilot)?)$/;
const REPORTING_TOOLS: ReadonlySet<string> = new Set(["AskUserQuestion", "SendUserFile", "Artifact"]);
const GIT_PUSH = /\bgit\b[^\n;&|]*\bpush\b/;

function epoch(timestamp: string | undefined): number | undefined
{
	const at = Date.parse(timestamp ?? "");
	return Number.isNaN(at) ? undefined : at;
}

function lineAt(line: SessionLine): number | undefined
{
	return "timestamp" in line ? epoch(line.timestamp) : undefined;
}

function callOutcome(name: string, result: ToolResultInfo | undefined): CallOutcome
{
	if (result === undefined) return "pending";
	if (result.blocked === true) return "blocked";
	if (result.denied === true) return "denied";
	if (result.stopped === true) return "stopped";
	return result.isError &&
		!isBenignToolError(
			{
				name,
				...result,
			},
		)
		? "failed"
		: "completed";
}

function assistantItem(
	line: MessageSessionLine,
	index: number,
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
): TurnItem
{
	const content = line.message?.content;
	const at = lineAt(line);
	const calls = (Array.isArray(content) ? content : []).flatMap((block): TurnCall[] =>
	{
		if (block.type !== "tool_use") return [];
		const {id, name, input} = block;
		const result = toolResultMap.get(id);
		return [
			{
				id,
				name,
				input,
				result,
				outcome: callOutcome(name, result),
				startedAt: at,
			},
		];
	});
	const prose = messageText(line).trim();
	const apiError = line.isApiErrorMessage === true;
	return {
		index,
		prose,
		calls,
		task: false,
		failedTask: false,
		folds: !apiError && !calls.some((call) => call.name === "AskUserQuestion" && call.outcome !== "completed"),
		closes: !apiError && prose !== "",
		at,
	};
}

function taskItem(line: SessionLine, index: number, notification: TaskNotification | null): TurnItem
{
	return {
		index,
		prose: "",
		calls: [],
		task: true,
		failedTask: notification?.status === "failed",
		folds: true,
		closes: false,
		at: lineAt(line),
	};
}

type LineRole =
	| "prompt"
	| "midTurnPrompt"
	| "task"
	| "turnEnd"
	| "hookSummary"
	| "hookFeedback"
	| "assistant"
	| "other";

function userLineRole(line: MessageSessionLine): LineRole
{
	const text = userText(line);
	if (text.startsWith("<task-notification>") || stoppedAgentDescription(text) !== null) return "task";
	if (isRequestInterrupted(text)) return "turnEnd";
	if (line.isMeta === true) return text.startsWith("Stop hook feedback:") ? "hookFeedback" : "other";
	const content = line.message?.content;
	if (
		line.isCompactSummary === true ||
		line.isVisibleInTranscriptOnly === true ||
		line.stackedExpansion === true ||
		text.startsWith("<local-command-stdout>") ||
		parseBashOutput(text) !== null ||
		(Array.isArray(content) && content.some((block) => block.type === "tool_result"))
	)
		return "other";
	return line.absorbedPrompt === true ? "midTurnPrompt" : "prompt";
}

function lineRole(line: SessionLine): LineRole
{
	if (line.type === "assistant") return "assistant";
	if (line.type === "user") return userLineRole(line);
	if (line.type === "queued-task-notification") return "task";
	if (line.type === "attachment") return taskNotificationOf(line) === null ? "other" : "task";
	if (line.type === "hook-notice")
	{
		const recap = line.notices.some(
			({message}) => typeof message !== "string" && message.notice === "away_summary",
		);
		return recap ? "turnEnd" : "other";
	}
	if (line.type !== "system") return "other";
	if (line.subtype === "turn_duration") return "turnEnd";
	return line.subtype === "stop_hook_summary" ? "hookSummary" : "other";
}

/** Upstream `hi`: a call that changed a repository or published something, which its update reports. */
function hasLastingEffect({name, result}: TurnCall): boolean
{
	const git = result?.resultMeta?.gitOperation;
	return (
		REPORTING_TOOLS.has(name) ||
		MCP_GIT_WRITE.test(name) ||
		(result?.images?.length ?? 0) > 0 ||
		git?.commit !== undefined ||
		git?.push !== undefined ||
		git?.pr !== undefined
	);
}

/** Upstream `gi`: nothing in the line would be missed if it folded away. */
function isQuiet({prose, calls, failedTask}: TurnItem): boolean
{
	return (
		!failedTask && prose.length <= SHORT_UPDATE_LIMIT && !KEPT_UPDATE.test(prose) && !calls.some(hasLastingEffect)
	);
}

/**
 * Upstream `yi`: marks the short updates `draft`'s closing replaces, then holds that closing as one a later reply may
 * replace. The first reply to a prompt always stays, as does an update longer than what replaces it.
 */
function supersedeUpdates(
	updates: ShortUpdate[],
	draft: TurnDraft,
	closing: TurnItem,
	firstReply: boolean,
): ShortUpdate[]
{
	const work = draft.items.filter(({index}) => index <= closing.index);
	const firstCall = work.findIndex(({calls}) => calls.length > 0);
	const lastCall = work.findLastIndex(({calls}) => calls.length > 0);
	const replaces = closing.prose.length * (firstCall === -1 ? 1 : 2);
	const waiting = updates.filter((update) =>
	{
		if (update.characters > replaces) return true;
		update.draft.superseded = true;
		return false;
	});
	// Prose between two calls folds into the work anyway, so it says nothing about the update.
	const shown = work.filter((item, at) => at <= firstCall || at >= lastCall || item.prose === "");
	const trailing = draft.items.filter(({index}) => index > closing.index);
	const failedLast = work[lastCall]?.calls.at(-1)?.result?.isError === true;
	if (firstReply || failedLast || ![...shown, ...trailing].every(isQuiet)) return waiting;
	return [
		...waiting,
		{
			draft,
			characters: shown.reduce((sum, {prose}) => sum + prose.length, 0),
		},
	];
}

/** Splits the lines into turns, marking each one's closing reply and the updates later replies replaced. */
function draftTurns(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
	responding: boolean,
): TurnDraft[]
{
	const drafts: TurnDraft[] = [];
	let updates: ShortUpdate[] = [];
	let firstReply = true;
	/** When the previous reply or compaction was written, which a prompt sent before then waited for. */
	let previousAt: number | undefined;

	const openTurn = (span: PromptSpan): TurnDraft => (
	{
		span,
		items: [],
		startedAt: undefined,
		ended: false,
		reprompted: false,
		superseded: false,
	});
	const finish = (draft: TurnDraft): void =>
	{
		if (!draft.items.some(({index}) => lines[index]?.type === "assistant")) return;
		drafts.push(draft);
		const closing = draft.ended ? draft.items.findLast(({closes}) => closes) : undefined;
		if (closing === undefined) return;
		draft.closing = closing;
		updates = supersedeUpdates(updates, draft, closing, firstReply);
		firstReply = false;
	};
	let turn = openTurn(
		{
			promptIndex: undefined,
			promptAt: undefined,
		},
	);
	const add = (item: TurnItem): void =>
	{
		if (turn.ended)
		{
			finish(turn);
			turn = openTurn(turn.span);
		}
		turn.items.push(item);
	};

	for (const [index, line] of lines.entries())
	{
		switch (lineRole(line))
		{
			case "prompt":
				turn.ended = true;
				finish(turn);
				turn = openTurn(
					{
						promptIndex: index,
						promptAt: lineAt(line),
					},
				);
				turn.startedAt = turn.span.promptAt;
				updates = [];
				firstReply = true;
				break;
			case "midTurnPrompt":
				updates = [];
				firstReply = true;
				break;
			case "task":
				// A notification delivered as its own user record woke Claude, so whatever ran before it had ended.
				if (line.type === "user") turn.ended ||= turn.items.length > 0;
				add(
					taskItem(
						line,
						index,
						line.type === "queued-task-notification"
							? parseTaskNotification(line.content)
							: taskNotificationOf(line),
					),
				);
				break;
			case "assistant":
				if (turn.startedAt !== undefined && turn.items.length === 0 && previousAt !== undefined)
					turn.startedAt = Math.max(turn.startedAt, previousAt);
				if (line.type === "assistant") add(assistantItem(line, index, toolResultMap));
				break;
			case "hookFeedback":
				turn.reprompted = true;
				break;
			case "hookSummary":
				turn.ended ||= !turn.reprompted;
				turn.reprompted = false;
				break;
			case "turnEnd":
				turn.ended = true;
				break;
			case "other":
				break;
		}
		if (line.type === "assistant" || (line.type === "system" && line.subtype === "compact_boundary"))
			previousAt = lineAt(line) ?? previousAt;
	}
	turn.ended ||= !responding;
	finish(turn);
	return drafts;
}

/**
 * Upstream `wi`: the closing and the replies written straight before it, with no call between them, such as an answer
 * a stop hook re-prompted past.
 */
function visibleReplies(items: readonly TurnItem[], closing: TurnItem): ReadonlySet<TurnItem>
{
	const visible = new Set([closing]);
	const end = items.indexOf(closing);
	if (items.slice(end).some(({calls}) => calls.length > 0)) return visible;
	for (const item of items.slice(0, end).toReversed())
	{
		if (item.calls.length > 0) break;
		if (item.closes) visible.add(item);
	}
	return visible;
}

/**
 * Upstream `replyItemsOf` (`Ei`): the lines that are finished turns' replies, which is all the footer's actions use in Focus.
 * As upstream, a short update that folded into a later turn still counts.
 */
export function focusReplies(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
	responding: boolean,
): ReadonlySet<SessionLine>
{
	return new Set(
		draftTurns(lines, toolResultMap, responding).flatMap(({items, closing}) =>
			closing === undefined
				? []
				: Array.from(visibleReplies(items, closing), ({index}) =>
						defined(lines[index], "a reply's index is in range"),
					),
		),
	);
}

/** What a display span's Copy, Pin as chapter and Read aloud use in Focus. */
export interface FocusReply
{
	text: string;
	/** The `lineIndex` of each line the text came from. */
	lineIndices: ReadonlySet<number>;
}

/** The finished turns' replies in a display span, or undefined while no turn in it has finished. */
export function focusReplyOf(
	spanLines: readonly MessageSessionLine[],
	replies: ReadonlySet<SessionLine>,
): FocusReply | undefined
{
	const finished = spanLines.filter((line) => replies.has(line));
	if (finished.length === 0) return undefined;
	return {
		text: finished.map((line) => messageText(line)).join("\n\n"),
		lineIndices: new Set(finished.map((line) => line.lineIndex)),
	};
}

/** Upstream `Gi`: what a call tried to do, so a later call that did it makes an earlier failure good. */
function attemptKeys({name, input}: TurnCall): string[]
{
	const {command, old_string: before, new_string: after, edits} = input;
	const target =
		edits === undefined
			? targetKey(
					{
						name,
						input,
					},
				)
			: null;
	if (target === null) return [`${name}${typeof command === "string" ? command.trim() : JSON.stringify(input)}`];
	if (typeof before !== "string") return [target];
	const replacement = typeof after === "string" ? after : "";
	return replacement.trim() === "" ? [`${target} -${before}`] : [`${target} -${before}`, `${target} +${replacement}`];
}

/** The calls whose outcome the row counts: one per run on a file, and no failure a later call made good. */
function countedCalls(calls: readonly TurnCall[]): TurnCall[]
{
	const latest = new Map<string, TurnCall>();
	for (const call of calls)
	{
		if (call.outcome !== "completed" && call.outcome !== "failed") continue;
		for (const key of attemptKeys(call)) latest.set(key, call);
	}
	const byId = new Map(calls.map((call) => [call.id, call]));
	return coalesceSameTarget(
		calls.map(({id, name, input}) => (
		{
			id,
			name,
			input,
		})),
	)
		.map((step) =>
		{
			const members = ("members" in step ? step.members : [step]).map(({id}) =>
				defined(byId.get(id), "a coalesced step keeps its calls' ids"),
			);
			return (
				members.find(({outcome}) => outcome === "stopped") ??
				defined(members.at(-1), "a run holds at least one call")
			);
		})
		.filter((call) => call.outcome !== "failed" || attemptKeys(call).every((key) => latest.get(key) === call));
}

/** How long the calls sat waiting on a question's answer, counting overlapping questions once. */
function questionWait(calls: readonly TurnCall[], endedAt: number): number
{
	let waited = 0;
	let waitedUntil = Number.NEGATIVE_INFINITY;
	for (const [index, {name, startedAt, result}] of calls.entries())
	{
		if (name !== "AskUserQuestion" || startedAt === undefined) continue;
		const answeredAt =
			result?.duration === undefined
				? (calls.slice(index + 1).find((call) => call.startedAt !== undefined)?.startedAt ?? endedAt)
				: startedAt + result.duration;
		waited += Math.max(0, answeredAt - Math.max(startedAt, waitedUntil));
		waitedUntil = Math.max(waitedUntil, answeredAt);
	}
	return waited;
}

/** Upstream `Bi`: the time between a folded update and the call that resumed the work. */
function idleBetween(parts: readonly TurnDraft[]): number
{
	let idle = 0;
	let closedAt: number | undefined;
	for (const {items, closing} of parts)
	{
		const calls = items.flatMap((item) => item.calls);
		const resumedAt = calls[0]?.startedAt;
		if (calls.length === 0) continue;
		if (closedAt !== undefined && resumedAt !== undefined) idle += resumedAt - closedAt;
		closedAt = closing?.at;
	}
	return idle;
}

/** Upstream `qi`: "Worked for 2m 13s", or the step count when either end is unknown, then what went wrong. */
function summarize(
	parts: readonly TurnDraft[],
	folded: readonly TurnItem[],
	endedAt: number | undefined,
	runningToolUseIds: ReadonlySet<string>,
): NonNullable<FocusTurn["summary"]>
{
	const calls = folded.flatMap((item) => item.calls);
	const starts = [parts[0]?.startedAt, ...folded.map(({task, at}) => (task ? undefined : at))].filter(
		(at) => at !== undefined,
	);
	const worked =
		starts.length === 0 || endedAt === undefined
			? -1
			: endedAt - Math.min(...starts) - questionWait(calls, endedAt) - idleBetween(parts);
	const names =
		worked < 0
			? `${calls.length} ${calls.length === 1 ? "step" : "steps"}`
			: `Worked for ${formatElapsed(Math.max(1, Math.round(worked / 1000)))}`;
	const counted = countedCalls(calls);
	const count = (outcome: CallOutcome) => counted.filter((call) => call.outcome === outcome).length;
	const chips: [number, string][] = [
		[calls.filter(({id}) => runningToolUseIds.has(id)).length, "running"],
		[count("failed") + folded.filter(({failedTask}) => failedTask).length, "failed"],
		[count("denied"), "denied"],
		[count("blocked"), "blocked"],
		[count("stopped"), "stopped"],
	];
	return {
		names,
		rest: chips
			.filter(([total]) => total > 0)
			.map(([total, label]) => ` · ${total} ${label}`)
			.join(""),
	};
}

/** Upstream `oo`: what the calls left in git. A later commit makes an earlier push stale, and a closed PR drops out. */
function arrivalsOf(calls: readonly TurnCall[]): FocusArrival[]
{
	const arrivals = new Map<string, FocusArrival>();
	let unpushedCommit = false;
	for (const {name, input, outcome, result} of calls)
	{
		if (!isShellTool(name)) continue;
		if (outcome === "failed" && typeof input["command"] === "string" && GIT_PUSH.test(input["command"]))
			arrivals.delete("push");
		const git = outcome === "completed" ? result?.resultMeta?.gitOperation : undefined;
		if (git?.commit !== undefined)
		{
			const {kind} = git.commit;
			const sha = git.commit.sha.slice(0, 7);
			// Amending a commit the turn just made reads as that commit.
			const plain = kind === "committed" || (kind === "amended" && unpushedCommit);
			arrivals.set(
				"commit",
				plain
					?
						{
							kind: "commit",
							sha,
						}
					:
						{
							kind: "commit",
							sha,
							how: kind,
						},
			);
			arrivals.delete("push");
			unpushedCommit ||= kind !== "amended";
		}
		if (git?.push !== undefined)
		{
			arrivals.set(
				"push",
				{
					kind: "push",
					branch: git.push.branch,
				},
			);
			unpushedCommit = false;
		}
		if (git?.pr !== undefined)
		{
			const {action, number, url} = git.pr;
			if (action === "closed") arrivals.delete(`pr ${number}`);
			if (action === "created" || action === "reopened" || action === "merged")
				arrivals.set(
					`pr ${number}`,
					{
						kind: action,
						number,
						...(url === undefined
							? {}
							:
								{
									href: url,
								}),
					},
				);
		}
	}
	const rank = ({kind}: FocusArrival) => (kind === "commit" ? 0 : kind === "push" ? 1 : 2);
	return [...arrivals.values()].toSorted((a, b) => rank(a) - rank(b));
}

/** One turn from its own draft and the replaced updates before it, whose work runs on into it. */
function focusTurn(parts: readonly TurnDraft[], draft: TurnDraft, runningToolUseIds: ReadonlySet<string>): FocusTurn
{
	const {span, closing} = draft;
	const work = parts.flatMap(({items, closing: partClosing, superseded}) =>
	{
		if (partClosing === undefined) return [];
		if (superseded) return items.filter(({folds}) => folds);
		const visible = visibleReplies(items, partClosing);
		return items.filter((item) => item.folds && item.index < partClosing.index && !visible.has(item));
	});
	// A task event with no work beside it keeps its own row, since it has no steps or time to sum up.
	const folded = work.every(({task}) => task) ? [] : work;
	const arrivals = arrivalsOf(parts.flatMap(({items}) => items.flatMap(({calls}) => calls)));
	return {
		...(span.promptIndex === undefined
			? {}
			:
				{
					promptIndex: span.promptIndex,
				}),
		folded: folded.map(({index}) => index),
		...(closing === undefined
			? {}
			:
				{
					closingIndex: closing.index,
				}),
		...(folded.length === 0
			? {}
			:
				{
					summary: summarize(parts, folded, closing?.at, runningToolUseIds),
				}),
		arrivals,
		...(folded.length > 0 || arrivals.length === 0
			? {}
			:
				{
					arrivalsAfter: defined(draft.items.at(-1), "a turn with arrivals has a call").index,
				}),
	};
}

/**
 * The fold of every turn in the lines `SessionChat` draws. A finished turn keeps its prompt and closing reply and
 * folds the work between them; a live turn folds nothing, and lists its arrivals after its last line. A short update that a later reply replaced folds into that
 * reply's turn, so the two make one work row.
 */
export function focusTurns(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
	{responding, runningToolUseIds = new Set()}: FocusTurnsOptions,
): FocusTurn[]
{
	const turns: FocusTurn[] = [];
	let parts: TurnDraft[] = [];
	for (const draft of draftTurns(lines, toolResultMap, responding))
	{
		parts.push(draft);
		if (draft.superseded) continue;
		turns.push(focusTurn(parts, draft, runningToolUseIds));
		parts = [];
	}
	return turns;
}
