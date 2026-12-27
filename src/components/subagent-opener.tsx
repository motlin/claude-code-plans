import {type ReactNode, useCallback, useMemo, useRef} from "react";

import {pushTaskAgent, requestBackgroundTaskFocus, setFinishedExpanded} from "../lib/background-task-focus";
import type {LaunchedBackgroundTask} from "../lib/background-tasks";
import {requestSubagentFocus} from "../lib/subagent-focus-requests";
import {usePaneHost} from "./panes/pane-host-context";
import {SubagentOpenerProvider} from "./subagent-opener-context";
import {type BackgroundTasksFocus, BackgroundTasksOpenerProvider} from "./background-tasks-opener-context";

/** Lets a session page's Agent rows open the `subagents` pane focused on their agent. */
export function SessionSubagentOpener({sessionId, children}: {sessionId: string; children: ReactNode})
{
	const {openPane} = usePaneHost();
	const open = useCallback(
		(agentId: string) =>
		{
			requestSubagentFocus(sessionId, agentId);
			openPane("subagents");
		},
		[sessionId, openPane],
	);
	return <SubagentOpenerProvider value={open}>{children}</SubagentOpenerProvider>;
}

/**
 * Lets a session page's background task rows open the `background-tasks` pane,
 * like upstream's `openTask`: expand Finished, then open the pane at an agent's
 * transcript, else at the task, else on its list.
 */
export function SessionBackgroundTasksOpener({
	sessionId,
	running,
	launched,
	children,
}: {
	sessionId: string;
	running: ReadonlyMap<string, string>;
	launched: ReadonlyMap<string, LaunchedBackgroundTask>;
	children: ReactNode;
})
{
	// Read through a ref so the value stays put while the layout changes, sparing its consumers re-renders.
	const {openPane: latestOpenPane} = usePaneHost();
	const openPaneRef = useRef(latestOpenPane);
	openPaneRef.current = latestOpenPane;
	const value = useMemo(
		() => (
		{
			open: (focus?: BackgroundTasksFocus) =>
			{
				const openPane = openPaneRef.current;
				const finished = focus?.finished === true;
				if (finished) setFinishedExpanded(sessionId, true);
				if (focus?.agent === undefined && focus?.taskId !== undefined)
				{
					requestBackgroundTaskFocus(
						sessionId,
						{
							taskId: focus.taskId,
							finished,
						},
					);
				}
				openPane("background-tasks");
				// Last, since opening the pane drops the transcript it held.
				if (focus?.agent !== undefined) pushTaskAgent(sessionId, focus.agent);
			},
			running,
			launched,
		}),
		[sessionId, running, launched],
	);
	return <BackgroundTasksOpenerProvider value={value}>{children}</BackgroundTasksOpenerProvider>;
}
