import {inputString} from "../../lib/tool-utils";
import {useContext} from "react";
import type {ReactNode} from "react";
import type {ThemedToken} from "@shikijs/core";
import {useElapsedSeconds} from "../../hooks/use-elapsed-seconds";
import {useHighlightedLines} from "../../hooks/use-shiki";
import type {ToolRendererProps} from "./types";
import {stripAnsi} from "../../lib/ansi-codes";
import type {BashBackgroundLaunch, BashSavedOutput} from "../../lib/bash-output";
import {useBackgroundTasksOpener} from "../background-tasks-opener-context";
import {FileRefTarget} from "../file-refs";
import {Tooltip} from "../ui/tooltip";
import {revealControlChars, revealSpoofing, visibleMultiline} from "../../lib/visible-text";
import {commandNeedsFrame} from "../../lib/code-tile";
import {formatElapsed} from "../../lib/elapsed-format";
import {CommandCodeTile, CommandFrame} from "../code-tile";
import {TurnWorkingContext} from "../turn-working-context";
import {ToolAwaitingResultContext} from "./tool-awaiting-result-context";
import
{
	CloakedAnsiText,
	PolicyDenialReason,
	SecretRevealButton,
	ToolBodyCopyButton,
	TruncatedFilePathHeader,
} from "./shared";
import {InlineDiff} from "./inline-diff";
import type {BashEditDiff, BashEditFile} from "../../lib/tool-labels";
import {parseToolRejection} from "../../lib/tool-rejection";
import {isInterruptedToolResult, isStoppedWhileRunningNotice} from "../../lib/tool-interruption";
import {nonEmpty} from "../../lib/non-empty";
import {maskSecrets} from "../../lib/secret-mask";
import {useSecretReveal} from "./use-secret-reveal";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";
import {SavedFileLink} from "./tool-output-section";
import {getMcpRenderer} from "./mcp-registry";
import {FallbackRenderer} from "./fallback-renderer";

const MCP_CLI_RE = /^mcp-cli\s+call\s+(\S+)\s+(\S+)/;

function stripCommandPrefix(content: string, command: string): string
{
	const prefix = `$ ${command}\n`;
	if (content.startsWith(prefix))
	{
		return content.slice(prefix.length);
	}
	return content;
}

function McpCliBashRenderer({
	toolCall,
	server,
	tool,
}: {
	toolCall: ToolRendererProps["toolCall"];
	server: string;
	tool: string;
})
{
	const syntheticName = `mcp__${server}__${tool}`;
	const Renderer = getMcpRenderer(server);

	return (
		<Renderer
			toolCall={
			{
				...toolCall,
				name: syntheticName,
			}}
		/>
	);
}

// The prompt is a select-none gutter beside the command column, so copying the
// rendered text yields the bare command and wrapped lines stay left-aligned
// under the command rather than under the `$`.
/** Upstream `Rd`: the prompt glyph, `>` for powershell and `$` otherwise, hidden from screen readers and in-app Find. */
function CommandRow({children, language}: {children: ReactNode; language: string})
{
	return (
		<div className="flex">
			<span aria-hidden="true" data-find-omitted="" className="select-none text-secondary">
				{language === "powershell" ? ">" : "$"}&nbsp;
			</span>
			<div className="min-w-0 flex-1 whitespace-pre-wrap">{children}</div>
		</div>
	);
}

/** A command's shell-highlighted text, without the prompt (plain text until the highlighter loads). */
export function CommandTokens({command, language = "shellscript"}: {command: string; language?: string})
{
	const tokens = useHighlightedLines(command, language);

	if (!tokens) return command;

	return tokens.map((lineTokens: ThemedToken[], lineIndex: number) => (
		<span key={lineIndex}>
			{lineIndex > 0 && "\n"}
			{lineTokens.map((token: ThemedToken, tokenIndex: number) => (
				<span
					key={tokenIndex}
					style={
					{
						color: token.color,
					}}
				>
					{token.content}
				</span>
			))}
		</span>
	));
}

export function HighlightedCommand({command, language = "shellscript"}: {command: string; language?: string})
{
	return (
		<CommandRow language={language}>
			<CommandTokens command={command} language={language} />
		</CommandRow>
	);
}

/**
 * Upstream `My`: under a command, the output column beside a hover-revealed "Copy output" on its first line;
 * without a command or output (`copyText` undefined) its children sit in the parent column untouched.
 */
function BashOutputRow({copyText, children}: {copyText: string | undefined; children: ReactNode})
{
	if (copyText === undefined) return <div className="contents">{children}</div>;

	return (
		<div className="flex min-w-0 items-start gap-xs">
			<div className="flex min-w-0 flex-1 flex-col gap-md">{children}</div>
			<div className="flex h-[1lh] shrink-0 items-center pe-md">
				<ToolBodyCopyButton compact label="Copy output" text={() => copyText} />
			</div>
		</div>
	);
}

/** Upstream `Ne`: a status line in the output column, in body text rather than the output's mono, and red for a failure. */
function BashStatusLine({danger = false, children}: {danger?: boolean; children: ReactNode})
{
	return (
		<div data-find-omitted="" className={`font-sans text-body ${danger ? "text-danger" : "text-secondary"}`}>
			{children}
		</div>
	);
}

const STATUS_LINK_CLASS = "cds-reset text-link inline cursor-pointer text-inherit";

/** Upstream `Nn` with a link: a status line and the link after it, on one wrapping row. */
function BashStatusLinkRow({line, link}: {line: ReactNode; link: ReactNode})
{
	return (
		<div className="flex min-w-0 flex-wrap gap-x-1 font-sans text-body text-secondary">
			{line}
			<div data-find-omitted="" className="flex min-w-0">
				{link}
			</div>
		</div>
	);
}

const DURATION_LIST = new Intl.ListFormat("en");

/** A time limit in words, e.g. "1 minute and 30 seconds", without its zero units. */
function longDuration(totalSeconds: number): string
{
	const units = [
		["minute", Math.floor(totalSeconds / 60)],
		["second", totalSeconds % 60],
	] as const;
	return DURATION_LIST.format(
		units
			.filter(([, value]) => value > 0)
			.map(([unit, value]) =>
				new Intl.NumberFormat(
					"en",
					{
						style: "unit",
						unit,
						unitDisplay: "long",
					},
				).format(value),
			),
	);
}

const SETTLED_BACKGROUND_LABEL =
{
	completed: "Finished in background",
	failed: "Failed in background",
	stopped: "Stopped in background",
} as const;

/** Upstream `hh`: a command its time limit moved to the background says so, while it runs or when its task is unknown. */
function unsettledBackgroundLabel(background: BashBackgroundLaunch, running: boolean): string
{
	const seconds = Math.round((background.timedOutAfterMs ?? 0) / 1000);
	if (seconds <= 0) return running ? "Running in background" : "Started in background";
	return background.mainAgentCapApplied === true
		? `Moved to the background after ${longDuration(seconds)}`
		: `Moved to the background after its time limit of ${longDuration(seconds)}`;
}

/**
 * Upstream `Cb`: how a background command is going, and a link to its output. Upstream opens the output file; here
 * the link opens the Background tasks pane at the task, which reads that file, as temporary folders are never file roots.
 */
function BashBackgroundLine({toolUseId, background}: {toolUseId: string; background: BashBackgroundLaunch})
{
	const opener = useBackgroundTasksOpener();
	const task = opener?.launched.get(toolUseId);
	const label =
		task === undefined || task.status === "running"
			? unsettledBackgroundLabel(background, task !== undefined)
			: SETTLED_BACKGROUND_LABEL[task.status];
	const line = <BashStatusLine danger={task?.status === "failed"}>{label}</BashStatusLine>;
	if (opener === null || task === undefined || background.path === undefined) return line;
	return (
		<BashStatusLinkRow
			line={
				<>
					{line}
					<span aria-hidden="true" data-find-omitted="">
						{"· "}
					</span>
				</>
			}
			link={
				<Tooltip content={background.path}>
					<button
						type="button"
						className={STATUS_LINK_CLASS}
						onClick={() =>
						{
							opener.open(
								{
									taskId: task.id,
									finished: task.status !== "running",
								},
							);
						}}
					>
						Open the output
					</button>
				</Tooltip>
			}
		/>
	);
}

/**
 * Upstream `dN`: how much of a cut-off output shows, and a link to the saved file, or its path when it can't open.
 * An output too long even to save whole says so instead.
 */
function BashSavedLine({saved}: {saved: BashSavedOutput})
{
	const {total, shown, path} = saved;
	if (total === undefined)
	{
		return (
			<BashStatusLine>
				This is the start of a longer result. Only part of the rest is saved, in <SavedFileLink path={path} />.
			</BashStatusLine>
		);
	}
	const extent = shown === undefined ? `the start and end of ${total}` : `the first ${shown} of ${total}`;
	const shownPath = revealSpoofing(maskSecrets(path));
	return (
		<FileRefTarget
			path={path}
			render={(refProps) =>
				refProps === null ? (
					<div className="flex min-w-0 flex-col gap-xs">
						<BashStatusLine>Showing {extent}. The full output is saved.</BashStatusLine>
						<div data-find-omitted="" className="text-footnote text-secondary break-words">
							{shownPath}
						</div>
					</div>
				) : (
					<BashStatusLinkRow
						line={<BashStatusLine>Showing {extent}.</BashStatusLine>}
						link={
							<Tooltip content={shownPath}>
								<span {...refProps} className={STATUS_LINK_CLASS}>
									Open the full output
								</span>
							</Tooltip>
						}
					/>
				)
			}
		/>
	);
}

/** A command as its tile draws it: a policy-blocked one shows its invisible and control characters (upstream `SO`). */
function commandTileText(shown: string, blocked: boolean): string
{
	return blocked ? visibleMultiline(shown) : shown;
}

/**
 * Upstream `bp`: what Copy command writes for the shown (masked or revealed) command. A policy-blocked one copies as
 * its tile draws it; any other has its CRLFs normalised and its control and spoofing characters shown as `[U+XXXX]`.
 */
function commandCopyText(shown: string, blocked: boolean): string
{
	const visible = blocked
		? commandTileText(shown, blocked)
		: revealSpoofing(revealControlChars(shown.replaceAll("\r\n", "\n")));
	return visible.trimEnd();
}

export function BashRenderer({toolCall, nested = false}: ToolRendererProps)
{
	const command = inputString(toolCall.input, "command") ?? "";
	const [, mcpServer, mcpTool] = MCP_CLI_RE.exec(command) ?? [];
	if (mcpServer !== undefined && mcpTool !== undefined && toolCall.blocked !== true && toolCall.result)
	{
		return <McpCliBashRenderer toolCall={toolCall} server={mcpServer} tool={mcpTool} />;
	}
	return <CommandToolBody toolCall={toolCall} nested={nested} />;
}

/** Upstream `py`'s outcomes: what a refused or cut-short call's outcome row says. */
const OUTCOME_LABEL =
{
	denied: "Denied",
	stoppedRunning: "Stopped while running. Some or all of it may have taken effect.",
	neverBegan: "Stopped before it started",
	interrupted: "Stopped",
} as const;

type ToolOutcome = keyof typeof OUTCOME_LABEL;

/** Upstream `Kc`: the reply the user typed when they denied the call. */
function typedReply(call: ToolRendererProps["toolCall"]): string | undefined
{
	return call.denied === true ? call.deniedReply : undefined;
}

/**
 * Upstream `Ju`: an errored result that is one of Claude Code's own refusal or interruption notices reads as an
 * outcome rather than an error. A refusal is "Denied" unless it cut a running call short; a refusal the user
 * answered with a reply is not a bare notice, so its reply shows instead. A cut-short call with output of its own
 * is no notice either.
 */
function noticeOutcome(call: ToolRendererProps["toolCall"]): ToolOutcome | undefined
{
	const {result} = call;
	if (call.isError !== true || !result || typedReply(call) !== undefined) return undefined;
	const refused = call.denied === true || parseToolRejection(result) !== null;
	if (
		!refused &&
		!isInterruptedToolResult(
			{
				text: result,
			},
		)
	)
		return undefined;
	if (call.interrupted !== true && (call.stopped === true || refused)) return "denied";
	if (isStoppedWhileRunningNotice(result)) return "stoppedRunning";
	return call.neverRan === true ? "neverBegan" : "interrupted";
}

/** How a refused or cut-short Bash or Monitor call ended: the user's typed reply, or an outcome row. */
export function ToolOutcomeRows({toolCall}: {toolCall: ToolRendererProps["toolCall"]})
{
	const scroll = useToolOutputScroll("denied-comment");
	const reply = typedReply(toolCall);
	const state = toolCall.bashOutput?.state;
	const cutShort = state === "stoppedRunning" || state === "interrupted" ? state : undefined;
	const outcome = noticeOutcome(toolCall) ?? cutShort;
	return (
		<>
			{reply !== undefined && (
				<div
					{...TOOL_OUTPUT_REGION}
					{...scroll}
					aria-label="Tool call details"
					className={TOOL_OUTPUT_CLAMP}
					style={TOOL_OUTPUT_MASK}
				>
					<BashStatusLine>
						Denied:{" "}
						<bdi data-find-included="" className="whitespace-pre-wrap break-words select-text">
							{reply}
						</bdi>
					</BashStatusLine>
				</div>
			)}
			{outcome !== undefined && <BashStatusLine>{OUTCOME_LABEL[outcome]}</BashStatusLine>}
		</>
	);
}

/** Upstream `Vh`: a Monitor watches its command when it has a non-blank one, else its websocket's url. */
function monitorSource(input: Record<string, unknown>):
	|
	  {
			command: string;
	  }
	|
	  {
			url: string;
	  }
	| null
{
	const command = inputString(input, "command");
	if (command?.trim())
		return {
			command,
		};
	const {ws} = input;
	if (typeof ws === "object" && ws !== null && "url" in ws && typeof ws.url === "string")
		return {
			url: ws.url,
		};
	return null;
}

/**
 * Upstream `Py`: a Monitor draws the command it watches in the same tile and Copy command as Bash (never pinned
 * visible, never framed), or its websocket url as a code span with the Copy beside the body, inside `Q`, which has
 * no tool header. Under it sit only the error, a denial's reply, the outcome and the policy reason; a running
 * monitor's own output is not shown. A Monitor watching neither keeps the generic body.
 */
export function MonitorRenderer({toolCall, nested = false}: ToolRendererProps)
{
	const source = monitorSource(toolCall.input);
	if (source === null) return <FallbackRenderer toolCall={toolCall} nested={nested} />;
	return <MonitorBody toolCall={toolCall} nested={nested} source={source} />;
}

function MonitorBody({
	toolCall,
	nested,
	source,
}: {
	toolCall: ToolRendererProps["toolCall"];
	nested: boolean;
	source: NonNullable<ReturnType<typeof monitorSource>>;
})
{
	const command = "command" in source ? source.command : undefined;
	const secrets = useSecretReveal(command === undefined ? [] : [command]);
	const outputScroll = useToolOutputScroll("bash");
	const blocked = toolCall.blocked === true;
	const reply = typedReply(toolCall);
	// Upstream `_g`: an error is the raw result only when no outcome, policy reason or reply explains it.
	const error =
		toolCall.isError === true && noticeOutcome(toolCall) === undefined && !blocked && reply === undefined
			? nonEmpty(toolCall.result)
			: undefined;
	// Upstream's copied output: the error, else the reply, else the policy reason, without ANSI codes or secrets.
	const output = error ?? reply ?? (blocked ? toolCall.blockedReason : undefined);
	const outputCopyText = output === undefined ? undefined : stripAnsi(maskSecrets(output));

	const view =
		command === undefined ? (
			<span
				dir="ltr"
				className="text-code text-secondary whitespace-pre-wrap break-all select-text [text-align:-webkit-match-parent] supports-[text-align:match-parent]:[text-align:match-parent]"
			>
				{"url" in source && source.url}
			</span>
		) : (
			<CommandCodeTile
				command={commandTileText(secrets.show(command), blocked)}
				lang="bash"
				action={
					<>
						<SecretRevealButton {...secrets} size="xs" />
						<ToolBodyCopyButton
							compact
							label="Copy command"
							text={() => commandCopyText(secrets.show(command), blocked)}
						/>
					</>
				}
			/>
		);

	const content = (
		<div className="flex-1 min-w-0 flex flex-col justify-center epitaxy-code-size gap-md text-code">
			{view}
			<BashOutputRow copyText={command === undefined ? undefined : outputCopyText}>
				{error !== undefined && (
					<div
						dir="ltr"
						{...TOOL_OUTPUT_REGION}
						{...outputScroll}
						className={`${TOOL_OUTPUT_CLAMP} whitespace-pre-wrap break-words [font-variant-ligatures:none] text-danger`}
						style={TOOL_OUTPUT_MASK}
					>
						<CloakedAnsiText content={error} />
					</div>
				)}
				<ToolOutcomeRows toolCall={toolCall} />
				{blocked && <PolicyDenialReason call={toolCall} />}
			</BashOutputRow>
		</div>
	);
	// Upstream `bg`: a url Monitor's Copy takes the url, then a blank line and the output.
	const copy =
		"url" in source ? (
			<ToolBodyCopyButton text={() => [source.url, outputCopyText].filter(Boolean).join("\n\n")} />
		) : null;

	if (nested)
	{
		return (
			<>
				{content}
				{copy}
			</>
		);
	}
	return (
		<div className="relative flex w-full px-md py-sm">
			{content}
			{copy}
		</div>
	);
}

/** One side of a file's hunks, as InlineDiff's fallback text when the patch does not parse. */
function hunkSide(file: BashEditFile, drop: "+" | "-"): string
{
	return (file.patch ?? [])
		.flatMap((hunk) => hunk.lines.filter((line) => !line.startsWith(drop) && !line.startsWith("\\")))
		.map((line) => line.slice(1))
		.join("\n");
}

/** One changed file's diff scroller, whose offsets are kept under its own slot. */
function BashEditDiffRegion({slot, children}: {slot: string; children: ReactNode})
{
	const scroll = useToolOutputScroll(slot);
	return (
		<div {...scroll} className="max-h-[400px] overflow-y-auto text-code">
			{children}
		</div>
	);
}

/**
 * The files a command changed on disk (`bashEditDiff`), a local adaptation since upstream draws none: each file's
 * header, with upstream Changes' "New file" / "Deleted file" note, over the Edit renderer's numbered diff, then a
 * count of the files the result does not list.
 */
function BashEditDiffs({diff}: {diff: BashEditDiff})
{
	return (
		<div data-bash-edit-diff="" className="flex flex-col gap-md">
			{diff.files.map((file) => (
				<div key={file.filePath} data-bash-edit-file="" className="flex flex-col">
					<div className="flex items-center gap-g3">
						<TruncatedFilePathHeader filePath={file.filePath} />
						{(file.created === true || file.deleted === true) && (
							<span
								data-bash-edit-note=""
								className="shrink-0 font-sans text-body text-muted-as-secondary"
							>
								{file.deleted === true ? "Deleted file" : "New file"}
							</span>
						)}
					</div>
					{file.patch !== undefined && (
						<BashEditDiffRegion slot={`bash-edit-diff.${file.filePath}`}>
							<InlineDiff
								filePath={file.filePath}
								oldStr={hunkSide(file, "+")}
								newStr={hunkSide(file, "-")}
								patch={file.patch}
							/>
						</BashEditDiffRegion>
					)}
				</div>
			))}
			{diff.moreFiles > 0 && (
				<div className="font-sans text-body text-muted-as-secondary">
					+{diff.moreFiles} more {diff.moreFiles === 1 ? "file" : "files"}
				</div>
			)}
		</div>
	);
}

/** Upstream's running row shows its clock only from 10s. */
const RUNNING_ROW_CLOCK_MIN_SECONDS = 10;

/** Upstream `hf`: an open body's last line while its command runs, timed from the call's own start. */
function BashRunningRow({startedAt}: {startedAt: string | undefined})
{
	const seconds = useElapsedSeconds(startedAt);
	return (
		<div
			data-find-omitted=""
			className="flex min-h-control flex-wrap items-center gap-x-1.25 font-sans text-body text-secondary"
		>
			<span className="flex items-center gap-1 whitespace-nowrap leading-none">
				<span>Running</span>
				{seconds !== null && seconds >= RUNNING_ROW_CLOCK_MIN_SECONDS && (
					<span className="tabular-nums">{`· ${formatElapsed(seconds)}`}</span>
				)}
			</span>
		</div>
	);
}

function CommandToolBody({toolCall, nested}: {toolCall: ToolRendererProps["toolCall"]; nested: boolean})
{
	const command = inputString(toolCall.input, "command") ?? "";
	const {isError} = toolCall;
	// A blocked call never ran, so upstream shows why in place of its raw denial text.
	const blocked = toolCall.blocked === true;
	const reply = typedReply(toolCall);
	// Upstream `eu`: the CLI's refusal or interruption text is no output either; an outcome row says it instead.
	const explained = blocked || reply !== undefined || noticeOutcome(toolCall) !== undefined;
	const result = explained ? undefined : toolCall.result;
	const resultContent = result ? stripCommandPrefix(result, command) : null;
	// Upstream `ug`: the exit code and "No output" on their own line, above the output left without them.
	const view = explained ? undefined : toolCall.bashOutput;
	const outputText = view === undefined ? resultContent : view.text;
	const exitCode = view?.exitCode;
	const cutShort = view?.state === "stoppedRunning" || view?.state === "interrupted";

	// Upstream's command strip masks the command's secrets until its Reveal toggle is pressed, and Copy command
	// copies what shows; the output cloaks each of its secrets on its own.
	const secrets = useSecretReveal([command]);
	const outputScroll = useToolOutputScroll("bash");

	const shownCommand = commandTileText(secrets.show(command), blocked);
	// The output's Copy (beside the body when there is no command) copies it without ANSI codes.
	// With an exit code it copies the whole result, that line included; a denial copies its reply.
	const copiedOutput = reply ?? (exitCode === undefined ? outputText : resultContent);
	const outputCopyText = copiedOutput ? stripAnsi(maskSecrets(copiedOutput)) : "";
	// Upstream Bash passes `alwaysVisible: tool.status === "running"`: a call whose result has not arrived yet.
	const running = !blocked && toolCall.resultUuid === undefined && toolCall.result === undefined && isError !== true;
	// Upstream `mh`: no Running row while a permission prompt holds the call, or once its turn is no longer live.
	const awaitingResult = useContext(ToolAwaitingResultContext);
	const turnWorking = useContext(TurnWorkingContext) !== null;

	// Upstream `tl`: the command in the shared code tile, with the Copy command (after the local secrets Reveal) in the
	// tile's first-line action column; a long command scrolls in the 10.5-line Command frame.
	const body = (
		<>
			{command && (
				<CommandCodeTile
					command={shownCommand}
					lang="bash"
					action={
						<>
							<SecretRevealButton {...secrets} size="xs" />
							<ToolBodyCopyButton
								compact
								label="Copy command"
								alwaysVisible={running}
								text={() => commandCopyText(secrets.show(command), blocked)}
							/>
						</>
					}
					codeFrame={
						commandNeedsFrame(shownCommand) ? (file) => <CommandFrame>{file}</CommandFrame> : undefined
					}
				/>
			)}
			<BashOutputRow copyText={command && copiedOutput ? outputCopyText : undefined}>
				{exitCode !== undefined && <BashStatusLine danger>Exit code {exitCode}</BashStatusLine>}
				{view?.background !== undefined && (
					<BashBackgroundLine toolUseId={toolCall.id} background={view.background} />
				)}
				{view?.state === "no-output" && <BashStatusLine>No output</BashStatusLine>}
				{view?.saved !== undefined && <BashSavedLine saved={view.saved} />}
				{outputText && (
					<div
						data-bash-output=""
						{...TOOL_OUTPUT_REGION}
						{...outputScroll}
						className={`${TOOL_OUTPUT_CLAMP} whitespace-pre-wrap break-words [font-variant-ligatures:none] ${isError && exitCode === undefined && !cutShort ? "text-danger" : "text-secondary"}`}
						style={TOOL_OUTPUT_MASK}
					>
						<CloakedAnsiText content={outputText} />
					</div>
				)}
				<ToolOutcomeRows toolCall={toolCall} />
				{blocked && <PolicyDenialReason call={toolCall} />}
			</BashOutputRow>
			{toolCall.resultMeta?.bashEditDiff !== undefined && (
				<BashEditDiffs diff={toolCall.resultMeta.bashEditDiff} />
			)}
			{running && awaitingResult && turnWorking && <BashRunningRow startedAt={toolCall.startedAt} />}
		</>
	);

	const column = "flex-1 min-w-0 flex flex-col justify-center epitaxy-code-size gap-md text-code";
	// Nested in a grouped card (upstream `Q`): no card chrome, so the "Bash" header disappears; only an
	// output-only body puts its Copy beside the body, as the tile holds it otherwise.
	if (nested)
	{
		return (
			<>
				<div className={column}>{body}</div>
				{!command && <ToolBodyCopyButton text={outputCopyText} />}
			</>
		);
	}

	return (
		<>
			{/* Header: "Bash" label; the copy button lives in the code tile */}
			<div className="flex items-center px-p6 py-p5">
				<span className="flex-1 text-body text-secondary">Bash</span>
				{!command && <ToolBodyCopyButton text={outputCopyText} />}
			</div>

			<div className="flex flex-col px-md pb-lg epitaxy-code-size gap-md text-code">{body}</div>
		</>
	);
}
