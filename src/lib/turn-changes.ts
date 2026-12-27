import {parsePeerMessage} from "./agent-message";
import {isPublishAction, parseArtifactOutput} from "./artifact-output";
import type {ToolResultInfo} from "./sessions";
import {diffStatsForCall, type ToolCallLike} from "./session-utils";
import {defined} from "./defined";
import {foldedTaskNotificationOf, userText} from "./task-notification-lines";
import {rendersBare, splitRuns, type RunCall} from "./tool-runs";
import type {SessionLine} from "./transcript";

/** One file's summed diff stats across a turn's edit calls. */
export interface TurnFileChange
{
	path: string;
	added: number;
	removed: number;
	/** Upstream `rX`: the file's first counted call is a Write whose result type is "create". */
	created: boolean;
}

/** Upstream `rX`: the header verb, "Created" when every file was created, "Changed" when some were. */
export function turnChangesKind(files: readonly TurnFileChange[]): "created" | "changed" | "edited"
{
	const created = files.filter((file) => file.created).length;
	if (created === 0) return "edited";
	return created === files.length ? "created" : "changed";
}

export interface TurnChangesSummary
{
	/** In the order the turn first touched each file. */
	files: TurnFileChange[];
	added: number;
	removed: number;
}

/** A turn's edits, plus where the transcript shows its end-of-turn card. */
export interface TurnChanges extends TurnChangesSummary
{
	/** A uuid inside the turn, for the Changes pane's `turn:<uuid>` scope. */
	turnUuid: string;
	/** The line the card follows: the turn's last visible assistant row, else its last assistant line. */
	anchorLineIndex: number;
	/**
	 * Upstream `V1`: one file, edited in exactly one run, and that run draws as a bare row, which
	 * already shows the edit, so upstream `B1` drops the card. Local rows don't draw such runs bare
	 * yet (tool-run-standalone-buckets, tool-run-same-target-bare), so the sole edit may sit in a
	 * summary group, whose pill still shows its stats.
	 */
	soleVisibleEditToolRow: boolean;
	/** Upstream `artifactPage`: the page the turn published, which leads the card. */
	artifactPage?: TurnArtifactPage | undefined;
}

/** Upstream `L`'s `{url, label}`: label is the published path's basename without its extension. */
export interface TurnArtifactPage
{
	url: string;
	label: string | undefined;
}

/** A turn call, which counts only once its result is in (`hasResult` false skips it). */
export interface TurnEditCall extends ToolCallLike
{
	hasResult?: boolean | undefined;
}

const SCRATCHPAD_TAIL = String.raw`[A-Za-z0-9-]+/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/scratchpad(?:/|$)`;
const POSIX_SCRATCHPAD = new RegExp(String.raw`^(?:/private)?/tmp/claude-\d+/` + SCRATCHPAD_TAIL);
const WINDOWS_SCRATCHPAD = new RegExp(
	String.raw`^[A-Z]:/Users/[^/]+/AppData/Local/Temp/claude/` + SCRATCHPAD_TAIL,
	"i",
);
const MEMORY_PATH = /\/\.claude\/projects\/[^/]+\/memory\//;

function hasDotSegment(path: string): boolean
{
	return path.split("/").some((segment) => segment === "." || segment === "..");
}

/** Upstream `$M`: a path inside a Claude Code session scratchpad. Paths with `.`/`..` segments never match. */
export function isScratchpadPath(path: string): boolean
{
	const normalized = path.replaceAll("\\", "/");
	if (hasDotSegment(normalized)) return false;
	return POSIX_SCRATCHPAD.test(normalized) || WINDOWS_SCRATCHPAD.test(normalized);
}

function isMemoryPath(path: string): boolean
{
	return MEMORY_PATH.test(path.replaceAll("\\", "/"));
}

function lineCount(text: string): number
{
	return text === "" ? 0 : text.split("\n").length;
}

function editedFile(call: ToolCallLike): string | null
{
	const key =
		call.name === "NotebookEdit"
			? "notebook_path"
			: call.name === "Edit" || call.name === "MultiEdit" || call.name === "Write"
				? "file_path"
				: null;
	if (key === null) return null;
	const path = call.input[key];
	return typeof path === "string" && path !== "" ? path : null;
}

function callStats(call: ToolCallLike):
{
	added: number;
	removed: number;
}
{
	if (call.name !== "NotebookEdit") return diffStatsForCall(call);
	if (call.input["edit_mode"] === "delete")
		return {
			added: 0,
			removed: 0,
		};
	const source = call.input["new_source"];
	return {
		added: typeof source === "string" ? lineCount(source) : 0,
		removed: 0,
	};
}

/** Upstream `tye`: the file a completed edit call counts toward, or null when it doesn't count. */
export function countedEditPath(call: TurnEditCall): string | null
{
	if (call.isError === true || call.hasResult === false) return null;
	const path = editedFile(call);
	return path === null || isScratchpadPath(path) || isMemoryPath(path) ? null : path;
}

/**
 * Sum Edit/Write/MultiEdit/NotebookEdit diff stats per file, counting what
 * upstream `tye` counts: failed and still-pending calls are skipped, as are
 * scratchpad and memory-dir paths; every other tool is ignored.
 */
export function aggregateTurnEdits(calls: readonly TurnEditCall[]): TurnChangesSummary
{
	const files = new Map<string, TurnFileChange>();
	for (const call of calls)
	{
		const path = countedEditPath(call);
		if (path === null) continue;
		const stats = callStats(call);
		const file = files.get(path) ??
		{
			path,
			added: 0,
			removed: 0,
			created: call.name === "Write" && call.resultMeta?.writeType === "create",
		};
		file.added += stats.added;
		file.removed += stats.removed;
		files.set(path, file);
	}
	const list = [...files.values()];
	return {
		files: list,
		added: list.reduce((sum, file) => sum + file.added, 0),
		removed: list.reduce((sum, file) => sum + file.removed, 0),
	};
}

/** A user line the person typed, which starts a turn (mirrors the diff handler's rule). */
export function isTurnStartLine(line: SessionLine): boolean
{
	if (line.type !== "user" || line.isMeta === true || line.isCompactSummary === true) return false;
	const content = line.message?.content;
	if (content === undefined || typeof content === "string") return true;
	return !content.some((block) => block.type === "tool_result");
}

/**
 * A line the transcript folds into a neighbouring tool run as a notice: a task notification other
 * than an agent completion (a user line, or a queued_command attachment), stop-hook feedback, or a peer agent's message. Upstream `gN` draws a run carrying one as a
 * summary, never a bare row.
 */
function isFoldedNoticeLine(line: SessionLine): boolean
{
	if (foldedTaskNotificationOf(line) !== null) return true;
	if (line.type !== "user") return false;
	const text = userText(line);
	return (
		line.isMeta === true &&
		(text.startsWith("Stop hook feedback:") || parsePeerMessage(text, line.peerOrigin) !== null)
	);
}

/** An assistant line that draws a row: prose, or a tool call when tools are shown. */
function drawsRow(line: SessionLine, showTools: boolean): boolean
{
	if (line.type !== "assistant") return false;
	const content = line.message?.content;
	if (typeof content === "string") return content.trim() !== "";
	return (content ?? []).some(
		(block) => (block.type === "text" && block.text.trim() !== "") || (showTools && block.type === "tool_use"),
	);
}

type TurnCall = TurnEditCall & RunCall;

interface TurnAccumulator
{
	uuid: string | undefined;
	/** The turn's `tools` items: the tool calls between two prose blocks. */
	items: TurnCall[][];
	lastAssistant: number | undefined;
	lastRow: number | undefined;
}

export interface CollectTurnChangesOptions
{
	showTools?: boolean;
	showThinking?: boolean;
	/** Verbose draws each notice as its own row, so none folds into a tool run. */
	verbose?: boolean;
	/** The transcript's trailing turn hasn't ended, and upstream draws no card until it does. */
	turnInProgress?: boolean;
}

function newTurn(): TurnAccumulator
{
	return {
		uuid: undefined,
		items: [[]],
		lastAssistant: undefined,
		lastRow: undefined,
	};
}

/** Upstream `V1`'s run count: one file, one run holding a counted edit, and that run drawn bare. */
function soleVisibleEditToolRow(items: readonly TurnCall[][], fileCount: number, showThinking: boolean): boolean
{
	let runsWithEdits = 0;
	let lastBare = false;
	for (const item of items)
	{
		for (const run of splitRuns(item))
		{
			if (!run.some((call) => countedEditPath(call) !== null)) continue;
			runsWithEdits += 1;
			lastBare = rendersBare(
				run,
				{
					showThinking,
				},
			);
		}
	}
	return fileCount === 1 && runsWithEdits === 1 && lastBare;
}

/** Upstream `tW`: a path's last segment without its extension. */
function basenameWithoutExt(path: string): string
{
	const segment =
		path
			.replace(/[/\\]+$/, "")
			.split(/[/\\]/)
			.at(-1) ?? "";
	return segment.replace(/\.\w+$/, "") || segment;
}

/**
 * Upstream `L` (artifactPage): the turn's last completed `Artifact` publish whose output names a
 * page it didn't merely open. Upstream keeps the card then and leads it with that page.
 */
function turnArtifactPage(items: readonly TurnCall[][]): TurnArtifactPage | undefined
{
	let page: TurnArtifactPage | undefined;
	for (const call of items.flat())
	{
		if (call.name !== "Artifact" || call.hasResult === false || call.isError === true) continue;
		if (!isPublishAction(call.input["action"])) continue;
		const artifact = parseArtifactOutput(call.result ?? "");
		if (artifact === undefined || artifact.opened === true) continue;
		page =
		{
			url: artifact.url,
			label: artifact.path === undefined ? undefined : basenameWithoutExt(artifact.path),
		};
	}
	return page;
}

/**
 * Split the transcript into prompt-to-prompt turns and summarize each turn's
 * file edits, keyed by the line index its card follows: the turn's last row,
 * as upstream draws the card after a turn's final tool row as readily as after
 * its prose. Turns that edited nothing are left out, as are a turn still in
 * progress and, while tools are shown, a turn whose edit a sole bare row shows,
 * unless the turn also published an artifact.
 */
export function collectTurnChanges(
	lines: readonly SessionLine[],
	toolResultMap: ReadonlyMap<string, ToolResultInfo>,
	{showTools = true, showThinking = false, turnInProgress = false, verbose = false}: CollectTurnChangesOptions = {},
): Map<number, TurnChanges>
{
	const result = new Map<number, TurnChanges>();
	let turn = newTurn();
	let precedingThinking = false;

	const finish = () =>
	{
		const anchor = turn.lastRow ?? turn.lastAssistant;
		if (anchor === undefined || turn.uuid === undefined) return;
		const summary = aggregateTurnEdits(turn.items.flat());
		if (summary.files.length === 0) return;
		const sole = soleVisibleEditToolRow(turn.items, summary.files.length, showThinking);
		// Local adaptation: with tools hidden no bare row carries the edit, so the card stays.
		const artifactPage = turnArtifactPage(turn.items);
		if (sole && showTools && artifactPage === undefined) return;
		const changes: TurnChanges =
		{
			turnUuid: turn.uuid,
			anchorLineIndex: anchor,
			...summary,
			soleVisibleEditToolRow: sole,
		};
		if (artifactPage !== undefined) changes.artifactPage = artifactPage;
		result.set(anchor, changes);
	};

	for (const line of lines)
	{
		// A notice folds into the run its last call sits in, unless prose has since opened a new item.
		if (!verbose && isFoldedNoticeLine(line))
		{
			const last = turn.items.at(-1)?.at(-1);
			if (last !== undefined) last.hasTaskEvents = true;
		}
		if (isTurnStartLine(line))
		{
			finish();
			turn = newTurn();
			precedingThinking = false;
		}
		if (line.type !== "user" && line.type !== "assistant") continue;
		turn.uuid ??= line.uuid;
		if (line.type !== "assistant") continue;
		turn.lastAssistant = line.lineIndex;
		if (drawsRow(line, showTools)) turn.lastRow = line.lineIndex;
		const content = line.message?.content;
		if (!Array.isArray(content)) continue;
		for (const block of content)
		{
			if (block.type === "text" && block.text.trim() !== "")
			{
				if (turn.items.at(-1)?.length !== 0) turn.items.push([]);
				continue;
			}
			if (block.type === "thinking")
			{
				// Withheld thinking is empty and draws nothing, so it leaves the flag as it was.
				if (block.thinking.trim() !== "") precedingThinking = true;
				continue;
			}
			if (block.type !== "tool_use") continue;
			const result = toolResultMap.get(block.id);
			defined(turn.items.at(-1), "a turn always has a tools item").push(
				{
					id: block.id,
					name: block.name,
					input: block.input,
					isError: result?.isError,
					resultMeta: result?.resultMeta,
					hasResult: result !== undefined,
					result: result?.result,
					pending: result === undefined,
					precedingThinking,
				},
			);
			precedingThinking = false;
		}
	}
	if (!turnInProgress) finish();
	return result;
}

/**
 * Upstream passes the card its `sessionRef`, and so its Undo, only while the turn is the
 * session's last entry: the anchor of the final turn's card, or undefined when the final turn
 * drew none (a later prompt started a turn after the last card).
 */
export function lastTurnChangesAnchor(
	lines: readonly SessionLine[],
	changes: ReadonlyMap<number, TurnChanges>,
): number | undefined
{
	if (changes.size === 0) return undefined;
	const last = Math.max(...changes.keys());
	return lines.some((line) => line.lineIndex > last && isTurnStartLine(line)) ? undefined : last;
}
