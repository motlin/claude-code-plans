import {useEffect} from "react";

import type {Subagent} from "../../lib/subagents";
import {registerPane} from "./pane-registry";
import {SubagentPane} from "./subagent-pane";

interface SubagentPaneRegistration
{
	sessionId: string;
	subagents: readonly Subagent[];
	/** Each subagent's prompt, from the parent transcript window's `Agent` calls. */
	prompts: ReadonlyMap<string, string>;
}

/** Registers the `subagents` pane kind (Side panel ▸ Subagents) while mounted. */
export function useRegisterSubagentPane({sessionId, subagents, prompts}: SubagentPaneRegistration): void
{
	useEffect(
		() =>
			registerPane(
				"subagents",
				{
					title: "Subagents",
					resetKey: sessionId,
					header: "custom",
					render: (chrome) => (
						<SubagentPane sessionId={sessionId} subagents={subagents} prompts={prompts} chrome={chrome} />
					),
				},
			),
		[sessionId, subagents, prompts],
	);
}
