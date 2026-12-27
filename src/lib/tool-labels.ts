import type {z} from "zod";
import type {GitOperation} from "./schemas";
import {BashEditDiffSchema, FileEditToolUseResultSchema, GitOperationSchema} from "./runtime-schemas";
import
{
	exitWorktreeActionFailedVerbs,
	exitWorktreeActionLabels,
	gitBranchActionLabels,
	gitCommitKindLabels,
	gitPrActionLabels,
	remoteTriggerActionFailedVerbs,
	remoteTriggerActionLabels,
} from "./schema-choices";
import {planHeadingMeta, planText} from "./exit-plan-mode";
import type {PatchHunk} from "./diff-utils";
import {isRecord} from "./narrow";
import {hasPrivatePath} from "./private-path";
import {maskSecrets} from "./secret-mask";
import {describeVerbForms, infinitive, pastTense} from "./past-tense";
import type {ReadFileLines} from "./tool-runs";
import {AskUserQuestionResultSchema, ExitWorktreeActionSchema, RemoteTriggerActionSchema} from "./tool-input-schemas";
import {workflowCallName} from "./workflow-name";
import {toLenient} from "./lenient-schema";
import {mcpToolLabel, toolPhrase, toolTitleList} from "./tool-titles";
import {inputFilePath} from "./tool-utils";

/** The runtime twin: a newer CLI's extra result key must not drop the answers. */
const LenientAskUserQuestionResultSchema = /* @__PURE__ */ toLenient(AskUserQuestionResultSchema);

/** Why a Read or Write that succeeded has no text to show, for the one line upstream draws in place of its code. */
export type FileNote =
	|
	  {
			kind: "unchanged" | "empty" | "past-end" | "created-empty";
	  }
	|
	  {
			kind: "pdf";
			bytes?: number;
			pages?: number;
	  };

/**
 * What a tool row needs from the call's `toolUseResult`, pulled out through
 * strict schemas when the transcript is read so the label can depend on the
 * outcome (a Write that created vs. updated a file, a Bash that committed).
 */
export interface ToolResultMeta
{
	writeType?: "create" | "update";
	/**
	 * The lines a file edit added and removed, counted from the result's
	 * `structuredPatch` when the result reports the call's own change.
	 */
	patchStats?:
	{
		added: number;
		removed: number;
	};
	/**
	 * The result's `structuredPatch` hunks, when the result reports the call's own
	 * change and every hunk passes upstream's validation: the transcript diff draws
	 * them with the file's real line numbers.
	 */
	patch?: readonly PatchHunk[];
	/** The cell's source before a NotebookEdit, when the result reports the call's own change. */
	notebookOldSource?: string;
	/** The notebook's language, when a NotebookEdit result names it. */
	notebookLanguage?: string;
	gitOperation?: GitOperation;
	/** The files a Bash command changed on disk, when its result reports any. */
	bashEditDiff?: BashEditDiff;
	/** The subagent an Agent call launched, which a later SendMessage can address. */
	agentId?: string;
	/** The name a teammate was spawned under, which a later SendMessage addresses as `to`. */
	agentName?: string;
	/** An AskUserQuestion call's answers keyed by question text, with any notes the user typed. */
	answers?: Readonly<
		Record<
			string,
			{
				answer: string;
				notes: string | null;
			}
		>
	>;
	/** An AskUserQuestion call the CLI's idle timeout settled (`afkTimeoutMs`): its unanswered questions timed out. */
	timedOut?: true;
	/** The lines a Read result reports it returned, for upstream's range suffix. */
	readFile?: ReadFileLines;
	/** Why a Read or Write of the call's own file has no text to show. */
	fileNote?: FileNote;
	/** The tools a ToolSearch result's `matches` loaded. */
	loadedTools?: readonly string[];
	/**
	 * A TaskGet that found no task or a TaskUpdate that reported `success: false`:
	 * upstream names the call failed though its result is not an error.
	 */
	taskFailed?: true;
}

/** One file a Bash command changed: its hunks when they pass upstream's patch validation. */
export interface BashEditFile
{
	filePath: string;
	patch?: readonly PatchHunk[];
	created?: true;
	deleted?: true;
}

/** A Bash result's `bashEditDiff`, cut to what the transcript draws. */
export interface BashEditDiff
{
	files: readonly BashEditFile[];
	/** How many more files changed than `files` lists. */
	moreFiles: number;
}

export interface ToolLabelCall
{
	name: string;
	input: Record<string, unknown>;
	resultMeta?: ToolResultMeta | undefined;
	/** The input failed the tool's schema: label from the name alone. */
	invalidInput?: true | undefined;
	/** A SendMessage recipient's subagent description, when this session launched it. */
	recipientDescription?: string | null | undefined;
	/**
	 * The call is a request queued behind the head approval (upstream status
	 * `awaiting_approval`), so its running label is the description as written.
	 */
	awaitingApproval?: true | undefined;
	/** The call's result text, once it has one. */
	result?: string | undefined;
	isError?: boolean | undefined;
	/** The user interrupted the call. */
	stopped?: boolean | undefined;
	/** The user rejected the call. */
	denied?: boolean | undefined;
	/** The auto-mode classifier refused the call or gave no verdict. */
	blocked?: boolean | undefined;
}

/**
 * Upstream claude.ai/code's label for a tool row: the verb, an optional meta
 * beside it. `doneLabel` is a whole
 * phrase that names a successful row on its own (a Bash call's past-tensed
 * description, a subagent's description) in place of verb + meta.
 */
export interface ToolLabel
{
	verb: string;
	meta?: string;
	metaIsCode?: true;
	metaHref?: string;
	doneLabel?: string;
	/**
	 * Upstream's `failedVerb`, set on errored calls only: what the call is named once
	 * it failed ("Failed to read"), and the done label of a benign error.
	 */
	failedVerb?: string;
	/** Upstream's `failedLabel` for an errored Bash or subagent call: "Failed to {infinitive(description)}". */
	failedLabel?: string;
	/** Upstream's `errorIsBenign`: the call errored, but the row settles done under its `failedVerb`. */
	errorIsBenign?: true;
}

type FileEditToolUseResult = z.infer<typeof FileEditToolUseResultSchema>;

/** The tool_use a result answers, for checking the result reports that call's change. */
export interface ToolResultCall
{
	name: string;
	input: Record<string, unknown>;
}

function sameEdits(
	reported: readonly
	{
		old_string: string;
		new_string: string;
	}[],
	requested: unknown,
): boolean
{
	if (!Array.isArray(requested) || reported.length === 0 || reported.length !== requested.length) return false;
	return reported.every((edit, index) =>
	{
		const asked: unknown = requested[index];
		return (
			typeof asked === "object" &&
			asked !== null &&
			"old_string" in asked &&
			"new_string" in asked &&
			edit.old_string === asked.old_string &&
			edit.new_string === asked.new_string
		);
	});
}

/**
 * Whether a file edit's result describes the very change its call asked for, as
 * upstream checks before trusting the result's patch: the same file and, for a
 * Write, the same content (or an update the CLI recorded with empty content).
 */
function reportsCallChange(result: FileEditToolUseResult, call: ToolResultCall): boolean
{
	if (result.filePath !== call.input["file_path"]) return false;
	switch (call.name)
	{
		case "Write":
			return (
				"content" in result &&
				(result.content === call.input["content"] || (result.content === "" && result.type === "update"))
			);
		case "Edit":
			return (
				"oldString" in result &&
				result.oldString === call.input["old_string"] &&
				result.newString === call.input["new_string"]
			);
		case "MultiEdit":
			return "edits" in result && sameEdits(result.edits, call.input["edits"]);
		default:
			return false;
	}
}

/** The patch's added and removed line counts, or null for an empty or marker-only patch. */
function patchLineStats(hunks: FileEditToolUseResult["structuredPatch"]):
{
	added: number;
	removed: number;
} | null
{
	if (hunks === undefined || hunks.length === 0) return null;
	let added = 0;
	let removed = 0;
	for (const {lines} of hunks)
	{
		if (lines.every((line) => line.startsWith("\\"))) return null;
		for (const line of lines)
		{
			if (line.startsWith("+")) added++;
			else if (line.startsWith("-")) removed++;
		}
	}
	return {
		added,
		removed,
	};
}

/** Upstream's `/^[ +\-\\]/`: a patch line is context, an addition, a deletion or a `\ No newline` marker. */
const PATCH_LINE_RE = /^[ +\-\\]/;

function isPatchCount(n: number): boolean
{
	return Number.isSafeInteger(n) && n >= 0;
}

/**
 * Upstream's `f`: a non-empty patch whose every hunk has whole non-negative
 * starts and counts, single-line strings led by a patch prefix, and at least
 * one line that isn't a `\` marker.
 */
function validPatch(hunks: FileEditToolUseResult["structuredPatch"]): hunks is PatchHunk[]
{
	return (
		hunks !== undefined &&
		hunks.length > 0 &&
		hunks.every(
			(hunk) =>
				isPatchCount(hunk.oldStart) &&
				isPatchCount(hunk.oldLines) &&
				isPatchCount(hunk.newStart) &&
				isPatchCount(hunk.newLines) &&
				hunk.lines.every((line) => !line.includes("\n") && PATCH_LINE_RE.test(line)) &&
				hunk.lines.some((line) => !line.startsWith("\\")),
		)
	);
}

function fileEditMeta(result: FileEditToolUseResult, call: ToolResultCall | undefined): ToolResultMeta | undefined
{
	const meta: ToolResultMeta = {};
	if ("type" in result) meta.writeType = result.type;
	const reported = call !== undefined && reportsCallChange(result, call);
	const patchStats = reported ? patchLineStats(result.structuredPatch) : null;
	if (patchStats !== null) meta.patchStats = patchStats;
	if (reported && validPatch(result.structuredPatch)) meta.patch = result.structuredPatch;
	const fileNote = fileNoteFrom(result, call);
	if (fileNote !== undefined) meta.fileNote = fileNote;
	return Object.keys(meta).length > 0 ? meta : undefined;
}

/**
 * A NotebookEdit result's language and old cell source. As upstream, only the old source needs the result to name
 * the notebook, cell and new source its call asked for: an insert's result can name the new cell instead.
 */
function notebookEditMeta(result: Record<string, unknown>, call: ToolResultCall): ToolResultMeta | undefined
{
	const reported = ["notebook_path", "new_source", "cell_id"].every((key) => result[key] === call.input[key]);
	const meta: ToolResultMeta = {};
	if (reported && typeof result["old_source"] === "string") meta.notebookOldSource = result["old_source"];
	if (typeof result["language"] === "string") meta.notebookLanguage = result["language"];
	return Object.keys(meta).length > 0 ? meta : undefined;
}

/** A Read result's `file` block: where the returned lines start and how many there are. */
function readFileLines(file: unknown): ReadFileLines | undefined
{
	if (!isRecord(file)) return undefined;
	const {filePath, startLine, numLines, totalLines, content} = file;
	if (typeof filePath !== "string" || typeof startLine !== "number" || typeof numLines !== "number") return undefined;
	const endsWithNewline = typeof content === "string" && content.endsWith("\n");
	return typeof totalLines === "number"
		?
			{
				filePath,
				startLine,
				numLines,
				totalLines,
				endsWithNewline,
			}
		:
			{
				filePath,
				startLine,
				numLines,
				endsWithNewline,
			};
}

/** The note for a Read result's `file` block, by the result's `type`. */
function readFileNote(type: unknown, file: Record<string, unknown>): FileNote | undefined
{
	switch (type)
	{
		case "file_unchanged":
			return {
				kind: "unchanged",
			};
		case "text":
		{
			if (file["content"] !== "") return undefined;
			const {startLine, totalLines} = file;
			if (typeof startLine === "number" && typeof totalLines === "number")
			{
				if (startLine > totalLines)
					return {
						kind: "past-end",
					};
				if (totalLines > 1) return undefined;
			}
			return {
				kind: "empty",
			};
		}
		case "pdf":
		case "parts":
		{
			const note: FileNote =
			{
				kind: "pdf",
			};
			if (typeof file["originalSize"] === "number") note.bytes = file["originalSize"];
			if (typeof file["count"] === "number") note.pages = file["count"];
			return note;
		}
		default:
			return undefined;
	}
}

/** Upstream's note for a Read or Write with nothing to show, once the result names the file its call asked for. */
function fileNoteFrom(toolUseResult: object, call: ToolResultCall | undefined): FileNote | undefined
{
	if (call === undefined || !isRecord(toolUseResult)) return undefined;
	const requestedPath = call.input["file_path"];
	if (call.name === "Write")
	{
		const {type, content, filePath} = toolUseResult;
		return type === "create" && content === "" && filePath === requestedPath
			?
				{
					kind: "created-empty",
				}
			: undefined;
	}
	if (call.name !== "Read") return undefined;
	const {type, file} = toolUseResult;
	return isRecord(file) && file["filePath"] === requestedPath ? readFileNote(type, file) : undefined;
}

/** Upstream's completed-but-failed task call: a TaskGet with `task: null`, a TaskUpdate with `success: false`. */
function reportsTaskFailure(toolUseResult: Record<string, unknown>, call: ToolResultCall | undefined): boolean
{
	if (call?.name === "TaskGet") return "task" in toolUseResult && toolUseResult["task"] === null;
	if (call?.name === "TaskUpdate") return toolUseResult["success"] === false;
	return false;
}

/** The result's `bashEditDiff`, or undefined when it is invalid, `unavailable`, or lists no files. */
function bashEditDiffFrom(value: unknown): BashEditDiff | undefined
{
	const parsed = BashEditDiffSchema.safeParse(value);
	if (!parsed.success || parsed.data.unavailable === true || parsed.data.files.length === 0) return undefined;
	return {
		files: parsed.data.files.map(({filePath, hunks, created, deleted}) =>
		{
			const file: BashEditFile =
			{
				filePath,
			};
			if (validPatch(hunks)) file.patch = hunks;
			if (created === true) file.created = true;
			if (deleted === true) file.deleted = true;
			return file;
		}),
		moreFiles: parsed.data.moreFiles,
	};
}

/** A Bash result's git operation and changed files, either of which may be absent. */
function bashMeta(toolUseResult: object): ToolResultMeta | undefined
{
	const meta: ToolResultMeta = {};
	if ("gitOperation" in toolUseResult)
	{
		const git = GitOperationSchema.safeParse(toolUseResult.gitOperation);
		if (git.success) meta.gitOperation = git.data;
	}
	const diff = "bashEditDiff" in toolUseResult ? bashEditDiffFrom(toolUseResult.bashEditDiff) : undefined;
	if (diff !== undefined) meta.bashEditDiff = diff;
	return Object.keys(meta).length > 0 ? meta : undefined;
}

export function toolResultMetaFrom(toolUseResult: unknown, call?: ToolResultCall): ToolResultMeta | undefined
{
	if (typeof toolUseResult !== "object" || toolUseResult === null) return undefined;
	if (isRecord(toolUseResult) && reportsTaskFailure(toolUseResult, call))
		return {
			taskFailed: true,
		};
	if (call?.name === "NotebookEdit" && isRecord(toolUseResult)) return notebookEditMeta(toolUseResult, call);
	if (call?.name === "ToolSearch" && "matches" in toolUseResult && Array.isArray(toolUseResult.matches))
		return {
			loadedTools: toolUseResult.matches.filter((match): match is string => typeof match === "string"),
		};
	if ("type" in toolUseResult && "file" in toolUseResult)
	{
		const meta: ToolResultMeta = {};
		const readFile = toolUseResult.type === "text" ? readFileLines(toolUseResult.file) : undefined;
		if (readFile !== undefined) meta.readFile = readFile;
		const fileNote = fileNoteFrom(toolUseResult, call);
		if (fileNote !== undefined) meta.fileNote = fileNote;
		return Object.keys(meta).length > 0 ? meta : undefined;
	}
	if ("gitOperation" in toolUseResult || "bashEditDiff" in toolUseResult) return bashMeta(toolUseResult);
	if ("filePath" in toolUseResult)
	{
		const file = FileEditToolUseResultSchema.safeParse(toolUseResult);
		if (file.success) return fileEditMeta(file.data, call);
	}
	if ("agentId" in toolUseResult && typeof toolUseResult.agentId === "string" && toolUseResult.agentId !== "")
	{
		return "name" in toolUseResult && typeof toolUseResult.name === "string" && toolUseResult.name !== ""
			?
				{
					agentId: toolUseResult.agentId,
					agentName: toolUseResult.name,
				}
			:
				{
					agentId: toolUseResult.agentId,
				};
	}
	if ("answers" in toolUseResult)
	{
		const asked = LenientAskUserQuestionResultSchema.safeParse(toolUseResult);
		if (!asked.success) return undefined;
		const answers: Record<
			string,
			{
				answer: string;
				notes: string | null;
			}
		> = {};
		for (const [question, answer] of Object.entries(asked.data.answers))
		{
			answers[question] =
			{
				answer,
				notes: asked.data.annotations?.[question]?.notes ?? null,
			};
		}
		return asked.data.afkTimeoutMs === undefined
			?
				{
					answers,
				}
			:
				{
					answers,
					timedOut: true,
				};
	}
	return undefined;
}

function capitalizeFirst(text: string): string
{
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Tools whose label is a fixed phrase: upstream's per-tool table plus its
 * generic map.
 */
const FIXED_LABELS: Record<
	string,
	{
		verb: string;
	}
> =
{
	Read:
	{
		verb: "Read",
	},
	Edit:
	{
		verb: "Edited",
	},
	MultiEdit:
	{
		verb: "Edited",
	},
	Grep:
	{
		verb: "Searched",
	},
	Glob:
	{
		verb: "Searched",
	},
	LS:
	{
		verb: "Listed",
	},
	WebFetch:
	{
		verb: "Fetched",
	},
	WebSearch:
	{
		verb: "Searched web",
	},
	TaskGet:
	{
		verb: "Read task",
	},
	TaskList:
	{
		verb: "Listed tasks",
	},
	TaskCreate:
	{
		verb: "Added task",
	},
	EnterPlanMode:
	{
		verb: "Started planning",
	},
	ReportFindings:
	{
		verb: "Reported review findings",
	},
	TaskOutput:
	{
		verb: "Read task output",
	},
	// A subagent's final report to the agent that spawned it.
	SubagentHandback:
	{
		verb: "Reported back",
	},
	CronList:
	{
		verb: "Listed scheduled prompts",
	},
	CronDelete:
	{
		verb: "Stopped scheduled prompt",
	},
	LSP:
	{
		verb: "Inspected code",
	},
	WaitForMcpServers:
	{
		verb: "Loaded connectors",
	},
	RefreshMcpTools:
	{
		verb: "Refreshed tools",
	},
	SendFeedback:
	{
		verb: "Sent feedback",
	},
	SendUserMessage:
	{
		verb: "Sent",
	},
	SendUserFile:
	{
		verb: "Sent",
	},
	PushNotification:
	{
		verb: "Sent notification",
	},
};

const TASK_STATUS_VERBS: Record<string, string> =
{
	completed: "Completed task",
	in_progress: "Started task",
	pending: "Reset task to pending",
	deleted: "Removed task",
};

function stringInput(input: Record<string, unknown>, key: string): string | null
{
	const value = input[key];
	return typeof value === "string" && value !== "" ? value : null;
}

function taskUpdateVerb(input: Record<string, unknown>): string
{
	const status = stringInput(input, "status");
	if (status !== null) return TASK_STATUS_VERBS[status] ?? "Updated task status";
	const changed = Object.keys(input).filter((key) => key !== "taskId" && key !== "task_id");
	if (changed.length === 1 && changed[0] === "subject") return "Renamed task";
	return "Updated task";
}

function askedMeta(input: Record<string, unknown>): string | null
{
	const questions = input["questions"];
	if (!Array.isArray(questions)) return null;
	// Upstream counts several questions, else quotes the first one's trimmed header.
	const count = questions.filter((q) => typeof q === "object" && q !== null).length;
	if (count > 1) return `${count} questions`;
	const first: unknown = questions[0];
	if (typeof first !== "object" || first === null || !("header" in first)) return null;
	const header = typeof first.header === "string" ? first.header.trim() : "";
	return header === "" ? null : `“${header}”`;
}

function withMeta(label: ToolLabel, meta: string | null): ToolLabel
{
	return meta === null
		? label
		:
			{
				...label,
				meta,
			};
}

/**
 * Upstream's meta for an MCP server name, a resource URI or a stopped task's id: nothing for a long or
 * secret-looking value or a private path, and a URL without its credentials, query and hash.
 */
function resourceMeta(value: string | null): string | null
{
	if (value === null || value.length > 200 || maskSecrets(value) !== value || hasPrivatePath(value)) return null;
	if (!/^[a-z][a-z\d+.-]*:\/\//i.test(value)) return value;
	const url = URL.parse(value);
	if (url === null) return null;
	// Not `url.origin`, which is "null" for the custom schemes MCP servers use.
	const reduced = `${url.protocol}//${url.host}${url.pathname === "/" ? "" : url.pathname}`;
	// Parsing resolves `..` segments, which can uncover a private path.
	return hasPrivatePath(reduced) ? null : reduced;
}

function resourceLabel(verb: string, value: string | null): ToolLabel
{
	const meta = resourceMeta(value);
	return meta === null
		?
			{
				verb,
			}
		:
			{
				verb,
				meta,
				metaIsCode: true,
			};
}

/** Upstream's one-line meta: whitespace collapsed, at most 80 characters with an ellipsis. */
function oneLineMeta(text: unknown): string | null
{
	if (typeof text !== "string") return null;
	const line = text.replaceAll(/\s+/g, " ").trim();
	if (line === "") return null;
	if (line.length <= 80) return line;
	// Never split a surrogate pair.
	const end = (line.charCodeAt(78) & 0xfc00) === 0xd800 ? 78 : 79;
	return `${line.slice(0, end).trimEnd()}\u2026`;
}

/** A session address rather than an agent or teammate name. */
const SESSION_ADDRESS = /^(?:did:|uds:|bridge:|\/|local_[0-9a-f-]{8,}$)/;

/** A bare agent id: a short teammate id or `a<16 hex>`, optionally with a name in between. */
const AGENT_ID = /^(?:[a-z0-9]{9}|a(?:[\w-]{1,63}-)?[0-9a-f]{16})$/;

function messageText(message: unknown): string | null
{
	if (typeof message === "string") return message.trim() === "" ? null : message;
	if (!isRecord(message)) return null;
	for (const key of ["feedback", "reason"])
	{
		const value = message[key];
		if (typeof value === "string" && value.trim() !== "") return value;
	}
	return null;
}

function approval(value: unknown): boolean | undefined
{
	if (value === true || value === "true") return true;
	if (value === false || value === "false") return false;
	return undefined;
}

/** The verb a structured plan or shutdown message reads as, or null for a plain message. */
function handshakeVerb(message: Record<string, unknown>, to: string): string | null
{
	const approve = approval(message["approve"]);
	switch (message["type"])
	{
		case "plan_approval_response":
			return approve === undefined ? null : `${approve ? "Approved" : "Rejected"} plan from @${to}`;
		case "shutdown_request":
			return `Asked @${to} to shut down`;
		case "shutdown_response":
			return approve === undefined ? null : `${approve ? "Approved" : "Declined"} shutdown request from @${to}`;
		default:
			return null;
	}
}

/** Upstream's session-address prefixes after trimming (c1128a44c `Qo`) and its local session ids (c28efd0ef `ge`). */
const PEER_ADDRESS = /^(uds:|bridge:|\/)/;
const LOCAL_SESSION_ID = /^local_[0-9a-f-]{8,}$/;

/**
 * The session address a SendMessage call sends to (upstream c24951e9f `ye`),
 * trimmed, or undefined when it addresses an agent or teammate by name.
 */
export function peerSendKey(call: {name: string; input: Record<string, unknown>}): string | undefined
{
	if (call.name !== "SendMessage") return undefined;
	const to = call.input["to"];
	if (typeof to !== "string") return undefined;
	const trimmed = to.trim();
	return to.startsWith("did:") || PEER_ADDRESS.test(trimmed) || LOCAL_SESSION_ID.test(to) ? trimmed : undefined;
}

function sendMessageLabel(call: ToolLabelCall): ToolLabel
{
	const {input} = call;
	const to = stringInput(input, "to");
	if (to === null || SESSION_ADDRESS.test(to))
		return {
			verb: "Messaged another session",
		};
	const message = input["message"];
	const meta = oneLineMeta(messageText(message));
	const description = call.recipientDescription ?? null;
	// Upstream (`au`) reads the handshake verbs only for a recipient it has no description for.
	if (isRecord(message) && description === null)
	{
		const verb = handshakeVerb(message, to);
		if (verb !== null)
			return withMeta(
				{
					verb,
				},
				meta,
			);
	}
	const summaryMeta = oneLineMeta(input["summary"]) ?? meta;
	const kind = input["recipient_kind"];
	if (description !== null || AGENT_ID.test(to) || kind === "agent")
	{
		return withMeta(
			{
				verb: "Messaged agent",
			},
			oneLineMeta(description) ?? summaryMeta,
		);
	}
	if (kind === "session")
		return {
			verb: "Messaged another session",
		};
	return withMeta(
		{
			verb: `Messaged @${to}`,
		},
		summaryMeta,
	);
}

function basename(path: string): string
{
	return path.replace(/\/+$/, "").split("/").pop() ?? path;
}

/** Upstream's NotebookEdit verb, by what the call does to its cell; the row shows the notebook after it. */
function notebookEditLabel(input: Record<string, unknown>): ToolLabel
{
	switch (input["edit_mode"])
	{
		case "insert":
			return {
				verb: "Added a cell to",
			};
		case "delete":
			return {
				verb: "Deleted a cell from",
			};
		default:
			return {
				verb: "Edited",
			};
	}
}

function enterWorktreeLabel(input: Record<string, unknown>): ToolLabel
{
	const path = stringInput(input, "path");
	if (path !== null)
	{
		return {
			verb: "Entered a worktree",
			meta: basename(path),
		};
	}
	return withMeta(
		{
			verb: "Created a worktree",
		},
		stringInput(input, "name"),
	);
}

/** Upstream's ExitWorktree result when no EnterWorktree session was active: a harmless no-op. */
const EXIT_WORKTREE_NO_OP = "No-op: there is no active EnterWorktree session";

/** An errored call whose error upstream treats as harmless (`errorIsBenign`). */
export function isBenignToolError(call: {
	name: string;
	isError?: boolean | undefined;
	result?: string | undefined;
}): boolean
{
	return call.isError === true && call.name === "ExitWorktree" && (call.result ?? "").startsWith(EXIT_WORKTREE_NO_OP);
}

function exitWorktreeLabel(call: ToolLabelCall): ToolLabel
{
	const action = ExitWorktreeActionSchema.safeParse(call.input["action"]);
	const verb = exitWorktreeActionLabels[action.success ? action.data : "keep"];
	return isBenignToolError(call)
		?
			{
				verb,
				failedVerb: "No worktree to leave",
				errorIsBenign: true,
			}
		:
			{
				verb,
			};
}

/** Upstream names what a Monitor watches by its description alone, never its command. */
function monitorLabel(input: Record<string, unknown>): ToolLabel
{
	const description = stringInput(input, "description")?.trim() ?? "";
	return withMeta(
		{
			verb: "Started watching",
		},
		description === "" ? null : description,
	);
}

function scheduleWakeupLabel(input: Record<string, unknown>): ToolLabel
{
	if (input["stop"] === true)
		return {
			verb: "Stopped loop",
		};
	return withMeta(
		{
			verb: "Scheduled check-in",
		},
		stringInput(input, "reason"),
	);
}

/** A `<<...>>` prompt is a loop sentinel, not text worth showing as meta. */
function cronCreateLabel(input: Record<string, unknown>): ToolLabel
{
	const prompt = stringInput(input, "prompt");
	const meta = prompt !== null && /^<<[\s\S]*>>$/.test(prompt) ? null : prompt;
	const label =
	{
		verb: input["recurring"] === false ? "Scheduled prompt" : "Started loop",
	};
	return withMeta(label, meta);
}

function remoteTriggerLabel(input: Record<string, unknown>): ToolLabel
{
	const action = RemoteTriggerActionSchema.safeParse(input["action"]);
	if (!action.success)
		return {
			verb: "Used routines",
		};
	return {
		verb: remoteTriggerActionLabels[action.data],
	};
}

function gitLabel(git: GitOperation): ToolLabel | null
{
	if (git.pr)
	{
		const label =
		{
			verb: gitPrActionLabels[git.pr.action],
			meta: `#${git.pr.number}`,
		};
		return git.pr.url === undefined
			? label
			:
				{
					...label,
					metaHref: git.pr.url,
				};
	}
	if (git.commit)
		return {
			verb: gitCommitKindLabels[git.commit.kind],
			meta: git.commit.sha.slice(0, 7),
		};
	if (git.push)
		return {
			verb: "Pushed",
			meta: git.push.branch,
		};
	if (git.branch)
		return {
			verb: gitBranchActionLabels[git.branch.action],
			meta: git.branch.ref,
		};
	return null;
}

function bashLabel(call: ToolLabelCall): ToolLabel
{
	// Upstream reads no git action from an errored call's result.
	const git = call.isError === true ? undefined : call.resultMeta?.gitOperation;
	const gitVerb = git === undefined ? null : gitLabel(git);
	if (gitVerb !== null) return gitVerb;
	const description = stringInput(call.input, "description");
	const command = stringInput(call.input, "command");
	if (description !== null)
	{
		return {
			verb: "Ran",
			meta: description,
			doneLabel: pastTense(description),
		};
	}
	if (command !== null)
		return {
			verb: "Ran",
			meta: command,
			doneLabel: command,
		};
	return {
		verb: "Ran",
		meta: "a command",
	};
}

/**
 * Upstream's Artifact row: "Published artifact" with the file's basename,
 * "Pinned/Unpinned artifact", "Listed artifacts", and otherwise "Used artifact
 * tool" with the action as meta.
 */
function artifactLabel(input: Record<string, unknown>): ToolLabel
{
	const action = stringInput(input, "action");
	switch (action)
	{
		case null:
		case "publish":
		{
			const filePath = stringInput(input, "file_path");
			const label =
			{
				verb: "Published artifact",
			};
			return filePath === null
				? label
				:
					{
						...label,
						meta: filePath.split("/").at(-1) ?? filePath,
					};
		}
		case "pin":
			return {
				verb: "Pinned artifact",
			};
		case "unpin":
			return {
				verb: "Unpinned artifact",
			};
		case "list":
			return {
				verb: "Listed artifacts",
			};
		default:
			return {
				verb: "Used artifact tool",
				meta: action,
			};
	}
}

/**
 * The label an in-flight tool row shows before its result arrives, as upstream
 * names it with the progressive verb ("Reading", "Running agent"). `label` is a
 * whole phrase in place of verb + meta, like `ToolLabel.doneLabel`.
 */
export interface RunningToolLabel
{
	verb: string;
	meta?: string;
	metaIsCode?: true;
	label?: string;
}

/** Progressive forms of past-tense verbs that don't end in -ed. */
const IRREGULAR_PAST_PROGRESSIVE: Record<string, string> =
{
	built: "building",
	cut: "cutting",
	found: "finding",
	got: "getting",
	kept: "keeping",
	left: "leaving",
	made: "making",
	put: "putting",
	ran: "running",
	read: "reading",
	reran: "rerunning",
	reset: "resetting",
	saw: "seeing",
	sent: "sending",
	set: "setting",
	split: "splitting",
	took: "taking",
	told: "telling",
	wrote: "writing",
};

function replaceLeadingWord(text: string, transform: (lower: string) => string | null): string
{
	const [, word, rest] = /^([A-Za-z]+)([\s\S]*)$/.exec(text) ?? [];
	if (word === undefined || rest === undefined) return text;
	const replaced = transform(word.toLowerCase());
	return replaced === null ? text : capitalizeFirst(replaced) + rest;
}

/** "Ran agent" -> "Running agent", "Searched web" -> "Searching web". */
function progressiveOfPast(verb: string): string
{
	return replaceLeadingWord(verb, (word) =>
	{
		const irregular = IRREGULAR_PAST_PROGRESSIVE[word];
		if (irregular) return irregular;
		if (word.endsWith("ied")) return `${word.slice(0, -3)}ying`;
		if (word.endsWith("ed")) return `${word.slice(0, -2)}ing`;
		return null;
	});
}

/** Upstream `runningVerb`s that are not the done verb's progressive form. */
const RUNNING_VERBS: Readonly<Record<string, string>> =
{
	EnterPlanMode: "Making a plan",
	Monitor: "Watching",
	TodoWrite: "Updating todos",
};

export function runningToolLabel(call: ToolLabelCall): RunningToolLabel
{
	const done = toolLabel(
		{
			name: call.name,
			input: call.input,
			invalidInput: call.invalidInput,
			recipientDescription: call.recipientDescription,
		},
	);
	// A call whose input could not be read is named generically ("Used Monitor"), so it takes that verb's progressive.
	const runningVerb = call.invalidInput === true ? undefined : RUNNING_VERBS[call.name];
	const verb = runningVerb ?? (call.name === "Write" ? "Writing" : progressiveOfPast(done.verb));
	const running: RunningToolLabel =
	{
		verb,
	};
	if (done.doneLabel !== undefined)
	{
		const description = stringInput(call.input, "description");
		// Upstream labels a running call `ro(description).running ?? description`; a queued
		// request (status awaiting_approval) reads its description as written.
		const verbForms =
			call.awaitingApproval === true || description === null ? undefined : describeVerbForms(description);
		running.label = description === null ? done.doneLabel : (verbForms?.running ?? description);
		return running;
	}
	if (done.meta !== undefined) running.meta = done.meta;
	if (done.metaIsCode) running.metaIsCode = true;
	return running;
}

/** A running label as one phrase, for rows that show only the in-flight call. */
export function runningToolLabelText(label: RunningToolLabel): string
{
	return label.label ?? (label.meta === undefined ? label.verb : `${label.verb} ${label.meta}`);
}

/**
 * A busy group header's words: the running label as one phrase, with a file call's basename
 * joined in, as upstream's group TurnStatus says "Reading b.ts" where the lone row says just "Reading".
 */
export function groupRunningText(call: ToolLabelCall): string
{
	const running = runningToolLabel(call);
	if (running.label !== undefined || running.meta !== undefined) return runningToolLabelText(running);
	const path = inputFilePath(call.input);
	return path === undefined || path === "" ? running.verb : `${running.verb} ${basename(path)}`;
}

/**
 * Other names for a tool, which upstream labels like the one it maps to: the CLI's short names for its MCP
 * resource tools (upstream c6f6cf4c2 `Mc`), and the old names of TaskStop.
 */
const TOOL_NAME_ALIASES: Readonly<Record<string, string>> =
{
	ListMcpResources: "ListMcpResourcesTool",
	ReadMcpResource: "ReadMcpResourceTool",
	ReadMcpResourceDir: "ReadMcpResourceDirTool",
	KillShell: "TaskStop",
	KillBash: "TaskStop",
};

/**
 * Upstream's label record for a tool call. An errored call also carries the
 * `failedVerb` (and, for a described Bash or subagent call, the `failedLabel`)
 * upstream names it with once it failed.
 */
export function toolLabel(writtenCall: ToolLabelCall): ToolLabel
{
	const call: ToolLabelCall =
	{
		...writtenCall,
		name: TOOL_NAME_ALIASES[writtenCall.name] ?? writtenCall.name,
	};
	const label = baseToolLabel(call);
	if (call.isError !== true || label.failedVerb !== undefined) return label;
	const failedVerb = failedVerbOf(call, label);
	if (failedVerb === undefined) return label;
	const failedLabel = failedLabelOf(call);
	return failedLabel === undefined
		?
			{
				...label,
				failedVerb,
			}
		:
			{
				...label,
				failedVerb,
				failedLabel,
			};
}

/** Upstream's failed verbs for tools whose failed name does not depend on the input. */
const FIXED_FAILED_VERBS: Readonly<Record<string, string>> =
{
	Bash: "Failed to run",
	PowerShell: "Failed to run",
	Read: "Failed to read",
	Write: "Failed to write",
	Edit: "Failed to edit",
	MultiEdit: "Failed to edit",
	NotebookEdit: "Failed to edit",
	Grep: "Failed to search",
	Glob: "Failed to search files",
	LS: "Failed to list",
	WebFetch: "Failed to fetch",
	WebSearch: "Failed to search web",
	Agent: "Failed to run agent",
	Task: "Failed to run agent",
	Skill: "Failed to run skill",
	TaskGet: "Failed to read task",
	TaskList: "Failed to list tasks",
	TaskCreate: "Failed to add task",
	TaskUpdate: "Failed to update task",
	TaskStop: "Failed to stop task",
	EnterPlanMode: "Failed to start planning",
	ExitPlanMode: "Failed to propose plan",
	SendUserMessage: "Failed to send",
	SendUserFile: "Failed to send",
	PushNotification: "Failed to send notification",
	Monitor: "Failed to start watching",
	Workflow: "Failed to run workflow",
	CronDelete: "Failed to stop scheduled prompt",
	CronList: "Failed to list scheduled prompts",
	ReportFindings: "Failed to report review findings",
	ToolSearch: "Failed to load tools",
	LSP: "Failed to inspect code",
	ListMcpResourcesTool: "Failed to list resources",
	ReadMcpResourceTool: "Failed to read resource",
	ReadMcpResourceDirTool: "Failed to list resource folder",
	TaskOutput: "Failed to read task output",
	WaitForMcpServers: "Failed to load connectors",
	RefreshMcpTools: "Failed to refresh tools",
	SendFeedback: "Failed to send feedback",
	ListAgents: "Failed to list agents",
	ListPeers: "Failed to list agents",
};

function artifactFailedVerb(input: Record<string, unknown>): string
{
	switch (stringInput(input, "action"))
	{
		case null:
		case "publish":
			return "Failed to publish artifact";
		case "pin":
			return "Failed to pin artifact";
		case "unpin":
			return "Failed to unpin artifact";
		case "list":
			return "Failed to list artifacts";
		default:
			return "Failed to run artifact action";
	}
}

function sendMessageFailedVerb(call: ToolLabelCall, verb: string): string
{
	if (verb === "Messaged agent") return "Failed to message agent";
	if (verb === "Messaged another session") return "Failed to message another session";
	return `Failed to message @${stringInput(call.input, "to") ?? ""}`;
}

/** Upstream's failed verb for an errored call, or undefined for a tool upstream gives none. */
function failedVerbOf(call: ToolLabelCall, label: ToolLabel): string | undefined
{
	const {name, input} = call;
	const generic = label.verb.startsWith("Used ") ? `Failed to use ${label.verb.slice("Used ".length)}` : undefined;
	if (call.invalidInput === true) return generic;
	const fixed = FIXED_FAILED_VERBS[name];
	if (fixed !== undefined) return fixed;
	switch (name)
	{
		case "EnterWorktree":
			return stringInput(input, "path") === null ? "Failed to create a worktree" : "Failed to enter the worktree";
		case "ExitWorktree":
		{
			const action = ExitWorktreeActionSchema.safeParse(input["action"]);
			return exitWorktreeActionFailedVerbs[action.success ? action.data : "keep"];
		}
		case "Artifact":
			return artifactFailedVerb(input);
		case "SendMessage":
			return sendMessageFailedVerb(call, label.verb);
		case "ScheduleWakeup":
			return input["stop"] === true ? "Failed to stop loop" : "Failed to schedule check-in";
		case "CronCreate":
			return input["recurring"] === false ? "Failed to schedule prompt" : "Failed to start loop";
		case "RemoteTrigger":
		{
			const action = RemoteTriggerActionSchema.safeParse(input["action"]);
			return action.success ? remoteTriggerActionFailedVerbs[action.data] : generic;
		}
		case "TodoWrite":
		case "AskUserQuestion":
		case "SubagentHandback":
			return undefined;
	}
	return generic;
}

/** "Failed to run the tests" for a Bash or subagent description that opens with a known verb. */
function failedLabelOf(call: ToolLabelCall): string | undefined
{
	if (call.invalidInput === true) return undefined;
	if (!["Bash", "PowerShell", "Agent", "Task"].includes(call.name)) return undefined;
	const description = stringInput(call.input, "description");
	const action = description === null ? undefined : infinitive(description);
	return action === undefined ? undefined : `Failed to ${action}`;
}

/** The tool names a `select:` query asks for, in upstream's split. */
function selectedToolNames(query: string | null): string[] | undefined
{
	const selected = /^select:(.+)$/.exec(query ?? "")?.[1];
	return selected
		?.split(/,\s*/)
		.map((part) => part.trim())
		.filter((part) => part !== "");
}

/**
 * Upstream's ToolSearch label: "Loaded tools" with the titles of the tools its result
 * matched (or, before a result, the ones a `select:` query names) as meta, or "Found no tools"
 * when the result matched none. A keyword query with no result yet reads bare.
 */
function toolSearchLabel(call: ToolLabelCall): ToolLabel
{
	const loaded = call.resultMeta?.loadedTools;
	if (loaded?.length === 0)
		return {
			verb: "Found no tools",
		};
	const names = loaded ?? selectedToolNames(stringInput(call.input, "query"));
	const meta = names && toolTitleList(names);
	return meta === undefined || meta === ""
		?
			{
				verb: "Loaded tools",
			}
		:
			{
				verb: "Loaded tools",
				meta,
			};
}

function baseToolLabel(call: ToolLabelCall): ToolLabel
{
	const {name, input} = call;
	if (call.invalidInput === true) return genericToolLabel(name);
	if (name === "TaskGet" && call.resultMeta?.taskFailed === true)
		return {
			verb: "Failed to read task",
		};
	const fixed = FIXED_LABELS[name];
	if (fixed)
		return {
			...fixed,
		};

	switch (name)
	{
		case "Bash":
		case "PowerShell":
			return bashLabel(call);
		case "ToolSearch":
			return toolSearchLabel(call);
		case "Write":
			return {
				verb: call.resultMeta?.writeType === "update" ? "Updated" : "Created",
			};
		case "NotebookEdit":
			return notebookEditLabel(input);
		case "Agent":
		case "Task":
		{
			const description = stringInput(input, "description");
			if (description === null)
				return {
					verb: "Ran agent",
				};
			return {
				verb: "Ran agent",
				meta: description,
				doneLabel: pastTense(description),
			};
		}
		case "Skill":
		{
			const skill = stringInput(input, "skill");
			if (skill === null)
				return {
					verb: "Ran skill",
				};
			return {
				verb: "Ran skill",
				meta: `/${skill}`,
				metaIsCode: true,
			};
		}
		case "ListMcpResourcesTool":
			return resourceLabel("Listed resources", stringInput(input, "server"));
		case "ReadMcpResourceTool":
			return resourceLabel("Read resource", stringInput(input, "uri"));
		case "ReadMcpResourceDirTool":
			return resourceLabel("Listed resource folder", stringInput(input, "uri"));
		case "TaskStop":
			return withMeta(
				{
					verb: "Stopped task",
				},
				resourceMeta(stringInput(input, "task_id") ?? stringInput(input, "shell_id")),
			);
		case "EnterWorktree":
			return enterWorktreeLabel(input);
		case "ExitWorktree":
			return exitWorktreeLabel(call);
		case "Monitor":
			return monitorLabel(input);
		case "ScheduleWakeup":
			return scheduleWakeupLabel(input);
		case "CronCreate":
			return cronCreateLabel(input);
		case "RemoteTrigger":
			return remoteTriggerLabel(input);
		case "TaskUpdate":
			return {
				verb: call.resultMeta?.taskFailed === true ? "Failed to update task" : taskUpdateVerb(input),
			};
		case "TodoWrite":
		{
			const todos = input["todos"];
			const cleared = Array.isArray(todos) && todos.length === 0;
			return {
				verb: cleared ? "Cleared todos" : "Updated todos",
			};
		}
		case "Artifact":
			return artifactLabel(input);
		case "ListAgents":
		case "ListPeers":
			return {
				verb: listAgentsVerb(call),
			};
		case "Workflow":
		{
			// Upstream's settled row names the run beside the verb.
			return withMeta(
				{
					verb: "Ran workflow",
				},
				workflowCallName(input) ?? null,
			);
		}
		case "SendMessage":
			return sendMessageLabel(call);
		case "ExitPlanMode":
		{
			// Upstream reads a planless call that completed cleanly as "Finished planning".
			const finished = planText(input) === undefined && call.result !== undefined && call.isError !== true;
			return withMeta(
				{
					verb: finished ? "Finished planning" : "Proposed plan",
				},
				planHeadingMeta(planText(input)) ?? null,
			);
		}
		case "AskUserQuestion":
		{
			const meta = askedMeta(input);
			// Upstream draws "Asked “<header>”" / "Asked N questions" as one text run, not a verb and a param.
			// A blocked question was never asked, so upstream's `neverAsked` label keeps the running verb.
			const verb = call.blocked === true ? "Asking" : "Asked";
			return meta === null
				?
					{
						verb,
					}
				:
					{
						verb,
						meta,
						doneLabel: `${verb} ${meta}`,
					};
		}
	}

	return genericToolLabel(name.startsWith("mcp__") ? name : toolPhrase(name));
}

/** A roster section header, "Peer sessions (150):" (upstream `Te`). */
const AGENT_SECTION_HEADER = /^(\S.*) \((\d+)\):$/;
/** The separator between a roster row's fields (upstream `Ee`). */
const AGENT_ROW_SEPARATOR = "  \u00B7  ";
/** A result block saying nobody else is running (upstream `ke`). */
const NOTHING_LISTED = /^No (?:reachable agents|other session appears)\b/;

interface ListedAgents
{
	count: number;
	notes: number;
}

/**
 * Upstream's `la`/`ua` (c62da1b56 `Ne`/`Pe`): the agent total a completed ListAgents
 * result's section headers add up to, and how many parenthesized notes it holds;
 * undefined when the output is not a roster upstream can read.
 */
function listedAgents(call: ToolLabelCall): ListedAgents | undefined
{
	const {result} = call;
	if (result === undefined || result === "" || call.isError === true || call.stopped === true) return undefined;
	let count = 0;
	let sections = 0;
	let notes = 0;
	let nothingListed = false;
	for (const block of result.trim().split(/\n{2,}/))
	{
		const [first = "", ...rest] = block.split("\n");
		const header = AGENT_SECTION_HEADER.exec(first);
		const lines =
			header === null ? (first.trimStart().startsWith("(") ? [`  ${first.trimStart()}`, ...rest] : null) : rest;
		if (lines === null)
		{
			if (NOTHING_LISTED.test(block)) nothingListed = true;
			continue;
		}
		for (const line of lines)
		{
			const trimmed = line.trim();
			if (trimmed === "" || !line.startsWith("  ")) return undefined;
			if (/^\(.*\)$/.test(trimmed) && !trimmed.includes(AGENT_ROW_SEPARATOR)) notes++;
			else if (header === null) return undefined;
		}
		if (header !== null)
		{
			sections++;
			count += Number(header[2]);
		}
	}
	return sections > 0 || notes > 0 || nothingListed
		?
			{
				count,
				notes,
			}
		: undefined;
}

/** Upstream's ListAgents verb: "Listed 168 agents", "Found no other agents", or plain "Listed agents". */
function listAgentsVerb(call: ToolLabelCall): string
{
	const listed = listedAgents(call);
	if (listed === undefined || (listed.count === 0 && listed.notes !== 0)) return "Listed agents";
	if (listed.count === 0) return "Found no other agents";
	return listed.count === 1 ? "Listed 1 agent" : `Listed ${listed.count} agents`;
}

/** "Used set goal", for a tool with no label of its own, or "Used Read", for a call it cannot read. */
function genericToolLabel(name: string): ToolLabel
{
	const label = name.startsWith("mcp__") ? mcpToolLabel(name) : name;
	return {
		verb: `Used ${label}`,
	};
}

/**
 * What a group header calls a tool with no summary category (upstream
 * c52b02f3f `Mc`): the words once it settled, and the words when every call
 * of it failed, stopped, or was blocked.
 */
export interface GroupWords
{
	done: string;
	unfinished: string;
}

/** Upstream `groupWords` overrides, done then running, for tools whose verb alone reads wrong in a list. */
const GROUP_WORD_OVERRIDES: Readonly<Record<string, GroupWords>> =
{
	AskUserQuestion:
	{
		done: "Asked a question",
		unfinished: "Asked a question",
	},
	LS:
	{
		done: "Listed files",
		unfinished: "Listing files",
	},
	SendUserMessage:
	{
		done: "Sent a message",
		unfinished: "Sending a message",
	},
	SendUserFile:
	{
		done: "Sent a message",
		unfinished: "Sending a message",
	},
	SlashCommand:
	{
		done: "Ran a command",
		unfinished: "Running a command",
	},
};

/**
 * The latest tool a running Agent row names (c52b02f3f `Du`): "server: tool" for an MCP or `server:tool` name,
 * any other name as written.
 */
export function heartbeatToolName(name: string): string
{
	if (name.startsWith("mcp__")) return mcpToolLabel(name);
	const colon = name.lastIndexOf(":");
	return colon > 0 ? `${name.slice(0, colon)}: ${toolPhrase(name.slice(colon + 1))}` : name;
}

/** Tools that ask the person (upstream `askedPerson`), whose unfinished words stay the done verb (`jc`). */
const ASKED_PERSON_TOOLS: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"]);

/** A first token with an inner capital ("GitHub"), which upstream's `Nc` leaves as written. */
const INNER_CAPITAL = /^\S+\p{Lu}/u;

/** Upstream `Nc` for English: lowercase the first character unless the first token has an inner capital. */
export function groupWordCase(word: string): string
{
	return INNER_CAPITAL.test(word) ? word : word.charAt(0).toLowerCase() + word.slice(1);
}

function rawGroupWords(call: ToolLabelCall): GroupWords
{
	const override = GROUP_WORD_OVERRIDES[call.name];
	if (override !== undefined) return override;
	if (call.name.startsWith("mcp__"))
	{
		const server = mcpToolLabel(call.name).split(": ")[0] ?? "";
		return {
			done: `Used ${server}`,
			unfinished: `Using ${server}`,
		};
	}
	const done = toolLabel(call).verb;
	return {
		done,
		unfinished: ASKED_PERSON_TOOLS.has(call.name) ? done : runningToolLabel(call).verb,
	};
}

/** The group words for a call, cased the way they read inside a header list. */
export function groupWords(call: ToolLabelCall): GroupWords
{
	const words = rawGroupWords(call);
	return {
		done: groupWordCase(words.done),
		unfinished: groupWordCase(words.unfinished),
	};
}
