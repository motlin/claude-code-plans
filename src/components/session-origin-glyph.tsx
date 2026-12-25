import {useQuery} from "@tanstack/react-query";

import {herdrPanesQueryOptions} from "../lib/api/herdr";
import type {SessionDetailData} from "../lib/api/sessions";
import {sessionEnvironment, terminalHostLabel} from "../lib/session-environment";
import {sessionFolderName, sessionOriginLabel} from "../lib/session-origin";
import {ORIGIN_SLOT_CLASS} from "./titlebar-classes";
import {Icon} from "./ui/icon";
import {Tooltip} from "./ui/tooltip";

/** Upstream's `data-origin-box`: the icon before the session title that names where the session runs. */
export function SessionOriginGlyph({
	sessionId,
	data,
}: {
	sessionId: string;
	data: Pick<SessionDetailData, "projectPath" | "cwd">;
})
{
	const pane = useQuery(herdrPanesQueryOptions).data?.panes.find((candidate) => candidate.sessionId === sessionId);
	const {label: hostLabel} = sessionEnvironment(
		{
			terminalHost: pane === undefined ? null : terminalHostLabel(pane),
			remoteControl: null,
		},
	);
	const label = sessionOriginLabel(
		{
			hostLabel,
			remoteControlOn: false,
			folder: sessionFolderName(data),
		},
	);
	return (
		<span data-origin-box="" className={ORIGIN_SLOT_CLASS}>
			<Tooltip content={label} side="bottom">
				<span role="img" data-slot="origin-glyph" aria-label={label}>
					<Icon name="Laptop" size="md" className="text-primary" />
				</span>
			</Tooltip>
		</span>
	);
}
