import {useQuery} from "@tanstack/react-query";
import {ChevronLeft} from "lucide-react";
import {useCallback, useEffect, useMemo, useState} from "react";

import {transcriptQueryOptions} from "../../lib/api/sessions";
import {unprefixedAgentId} from "../../lib/background-tasks";
import {formatModelName} from "../../lib/model-name";
import {loadSubagentPaneAgent, saveSubagentPaneAgent} from "../../lib/pane-layout";
import {onSubagentFocusRequest, takePendingSubagentFocus} from "../../lib/subagent-focus-requests";
import type {Subagent} from "../../lib/subagents";
import {processTranscript} from "../../lib/transcript";
import {SessionChat} from "../session-chat";
import {Tooltip} from "../ui/tooltip";
import type {PaneChrome} from "./pane-registry";
import {PANE_PLAIN_TITLE_CLASS, PaneHeaderRow} from "./pane-header-row";

const GHOST_ICON_BUTTON =
	"flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-r5 text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary";

const SUBAGENT_HEADER =
{
	"data-subagent-header": "",
} as const;

/** Upstream clamps the prompt bubble at 16rem and fades its last 3rem. */
const PROMPT_CLAMP_CLASSES = "max-h-[16rem] [mask-image:linear-gradient(to_bottom,#000_calc(100%-3rem),transparent)]";

function SubagentPrompt({prompt}: {prompt: string})
{
	const [overflowing, setOverflowing] = useState(false);
	const [expanded, setExpanded] = useState(false);
	const measureRef = useCallback((node: HTMLDivElement | null) =>
	{
		if (node !== null) setOverflowing(node.scrollHeight > node.clientHeight);
	}, []);
	const clamped = overflowing && !expanded;

	return (
		<div className="flex flex-col items-start gap-1">
			<div
				ref={measureRef}
				data-subagent-prompt
				data-clamped={String(clamped)}
				className={`w-full overflow-hidden rounded-r7 bg-user-msg-bg px-3 py-2 text-body break-words whitespace-pre-wrap text-user-msg-text select-text ${expanded ? "" : PROMPT_CLAMP_CLASSES}`}
			>
				{prompt}
			</div>
			{clamped && (
				<button
					type="button"
					aria-expanded={false}
					onClick={() =>
					{
						setExpanded(true);
					}}
					className="h-5 cursor-pointer rounded-r5 px-1.5 text-xs text-primary transition-colors hover:bg-fill-ghost-hover"
				>
					Show more
				</button>
			)}
		</div>
	);
}

function SubagentActivity({
	agentId,
	hasPrompt,
	sessionLive,
}: {
	agentId: string;
	hasPrompt: boolean;
	sessionLive: boolean | null;
})
{
	const transcript = useQuery(transcriptQueryOptions(agentId)).data;
	const processed = useMemo(
		() => (transcript === undefined ? undefined : processTranscript(transcript.records, transcript.startIndex)),
		[transcript],
	);
	if (processed === undefined)
	{
		return (
			<p role="status" className="text-xs text-t6">
				Loading…
			</p>
		);
	}
	// The agent JSONL opens with the prompt the bubble above already shows.
	const [first, ...rest] = processed.lines;
	const lines = hasPrompt && first?.type === "user" ? rest : processed.lines;
	if (lines.length === 0) return <p className="text-xs text-t6">No activity yet</p>;
	return (
		<SessionChat
			sessionId={agentId}
			lines={lines}
			toolResultMap={processed.toolResultMap}
			sessionLive={sessionLive}
			shouldScrollToEnd={false}
			followPress="secondary"
		/>
	);
}

/** An agent's transcript over a pane's list: a Back button and its title, then its model, prompt and activity. */
export function SubagentView({
	label,
	title,
	agentId,
	model,
	prompt,
	sessionLive,
	chrome,
	onBack,
}: {
	/** The pane's name; the header toolbar is labelled "<label> controls". */
	label: string;
	title: string;
	/** The agent's own session id, `agent-` prefix included. */
	agentId: string;
	/** Null when the agent is not indexed or names none. */
	model: string | null;
	prompt: string | undefined;
	/** Whether the session that launched the agent has a Claude open; null while unknown. */
	sessionLive: boolean | null;
	chrome: PaneChrome;
	onBack: () => void;
})
{
	const modelName = formatModelName(model);
	return (
		<>
			<PaneHeaderRow
				label={label}
				rowAttributes={SUBAGENT_HEADER}
				title={
					<div className="flex min-w-0 flex-1 items-center gap-1">
						<Tooltip content="Back">
							<button type="button" aria-label="Back" onClick={onBack} className={GHOST_ICON_BUTTON}>
								<ChevronLeft aria-hidden="true" className="size-4" />
							</button>
						</Tooltip>
						<h2 data-pane-title className={PANE_PLAIN_TITLE_CLASS}>
							{title}
						</h2>
					</div>
				}
				actions={chrome.controls}
				moveHandle={chrome.moveHandle}
			/>
			<div data-pane-body className="min-h-0 flex-1 overflow-y-auto rounded-b-[inherit]">
				<div className="flex flex-col gap-3 px-3 pt-1 pb-4">
					{modelName !== null && <p className="text-xs text-t6">Model {modelName}</p>}
					{prompt !== undefined && <SubagentPrompt key={agentId} prompt={prompt} />}
					<SubagentActivity agentId={agentId} hasPrompt={prompt !== undefined} sessionLive={sessionLive} />
				</div>
			</div>
		</>
	);
}

interface SubagentPaneProps
{
	sessionId: string;
	subagents: readonly Subagent[];
	prompts: ReadonlyMap<string, string>;
	sessionLive: boolean | null;
	chrome: PaneChrome;
}

export function SubagentPane({sessionId, subagents, prompts, sessionLive, chrome}: SubagentPaneProps)
{
	const [agentId, setAgentId] = useState<string | null>(
		() => takePendingSubagentFocus(sessionId) ?? loadSubagentPaneAgent(sessionId),
	);
	useEffect(() => onSubagentFocusRequest(sessionId, setAgentId), [sessionId]);
	const focus = useCallback(
		(id: string | null) =>
		{
			setAgentId(id);
			saveSubagentPaneAgent(sessionId, id);
		},
		[sessionId],
	);
	// A launched agent's task id lacks the `agent-` prefix its index id has; requests and saved layouts hold either.
	const focusedId = agentId === null ? null : unprefixedAgentId(agentId);
	const agent = subagents.find((candidate) => unprefixedAgentId(candidate.id) === focusedId);
	if (agent !== undefined)
		return (
			<SubagentView
				label="Subagents"
				title={agent.description ?? agent.id}
				agentId={agent.id}
				model={agent.model}
				prompt={prompts.get(agent.id)}
				sessionLive={sessionLive}
				chrome={chrome}
				onBack={() =>
				{
					focus(null);
				}}
			/>
		);

	return (
		<>
			<PaneHeaderRow
				label="Subagents"
				rowAttributes={SUBAGENT_HEADER}
				title={
					<div className="flex min-w-0 flex-1 items-center gap-1">
						<h2 data-pane-title className={PANE_PLAIN_TITLE_CLASS}>
							Subagents
						</h2>
					</div>
				}
				actions={chrome.controls}
				moveHandle={chrome.moveHandle}
			/>
			<div data-pane-body className="min-h-0 flex-1 overflow-y-auto rounded-b-[inherit]">
				{subagents.length === 0 ? (
					<p className="px-4 py-8 text-center text-xs text-t6">No subagents in this session.</p>
				) : (
					<ul className="flex flex-col p-1">
						{subagents.map((candidate) =>
						{
							const label = candidate.description ?? candidate.id;
							return (
								<li key={candidate.id}>
									<button
										type="button"
										aria-label={`Open subagent ${label}`}
										onClick={() =>
										{
											focus(candidate.id);
										}}
										className="w-full cursor-pointer truncate rounded-r5 px-2 py-1.5 text-left text-body text-primary transition-colors hover:bg-fill-ghost-hover"
									>
										{label}
									</button>
								</li>
							);
						})}
					</ul>
				)}
			</div>
		</>
	);
}
