import {type ReactNode, useContext} from "react";

import {FocusRunningRowContext} from "./focus-running-row-context";

/**
 * Upstream wraps each status disclosure in a TurnStatus with a static -4px
 * vertical outset (-my-pad-xs) in every state. The frame pads that outset back
 * so it stays inside the transcript row's measured box. A status that opens a
 * reply keeps its top outset, rising into the reply boundary to sit 2px under
 * the prompt as upstream's does.
 */
export function TurnStatusFrame({leading, children}: {leading: boolean; children: ReactNode})
{
	const runs = useContext(FocusRunningRowContext);
	return (
		<div data-turn-status-frame="" className={`flex flex-col w-full ${leading ? "pb-1.5" : "py-1.5"}`}>
			{children}
			{runs && (
				// Upstream's arrivals block marks the running row even while the turn has nothing to list.
				<div data-focus-after-running-row="" className="hidden" />
			)}
		</div>
	);
}
