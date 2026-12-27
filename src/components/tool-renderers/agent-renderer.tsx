import type {ToolRendererProps} from "./types";
import type {KeyValueParam} from "./shared";
import {KeyValueCard} from "./shared";
import {getAgentTypeFromInput, inputString} from "../../lib/tool-utils";

const AGENT_ID_RE = /agentId:\s*(\S+)/;

export function AgentRenderer({toolCall}: ToolRendererProps)
{
	const prompt = inputString(toolCall.input, "prompt") ?? "";
	const agentType = getAgentTypeFromInput(toolCall.input);
	const description = inputString(toolCall.input, "description") ?? "";
	const effort = inputString(toolCall.input, "effort") ?? "";
	const parameter = inputString(toolCall.input, "parameter") ?? "";
	const {result, isError, subagentInfo} = toolCall;

	const agentIdMatch = result?.match(AGENT_ID_RE);
	const displayResult =
		result !== undefined && agentIdMatch?.[1] ? result.replace(/agentId:\s*\S+\n?/, "").trim() : result;
	const slug = subagentInfo?.slug ?? "";
	const parallelSize = subagentInfo?.parallelGroupSize;
	const status = subagentInfo?.status;

	const params: KeyValueParam[] = [];
	if (description)
		params.push(
			{
				key: "description",
				value: description,
			},
		);
	if (prompt)
		params.push(
			{
				key: "prompt",
				value: prompt,
			},
		);
	if (agentType)
		params.push(
			{
				key: "agentType",
				value: agentType,
			},
		);
	if (effort)
		params.push(
			{
				key: "effort",
				value: effort,
			},
		);
	if (slug)
		params.push(
			{
				key: "slug",
				value: slug,
			},
		);
	if (parameter)
		params.push(
			{
				key: "parameter",
				value: parameter,
			},
		);

	// Upstream labels no subagent status: a finished agent needs no "done" badge
	// and a failed one already reads pink. A still-running agent is the one state
	// a session reviewer can't infer, so it stays -- as plain body text, not a
	// pill, since upstream has no pill anywhere in a transcript body.
	const notes: string[] = [];
	if (status === "running") notes.push("running");
	if (parallelSize !== undefined && parallelSize > 1) notes.push(`parallel ×${parallelSize}`);

	return (
		<div className="flex w-full min-w-0 flex-col">
			{notes.length > 0 && <div className="mb-1 text-body text-secondary">{notes.join(" · ")}</div>}
			<KeyValueCard
				call={
				{
					name: toolCall.name,
				}}
				isError={isError}
				params={params}
				result={displayResult ?? undefined}
			/>
		</div>
	);
}
