import {useQuery} from "@tanstack/react-query";
import {useEffect, useMemo, useState} from "react";

import type {BackgroundTaskStop} from "../../hooks/use-background-task-stop";
import type {LoopStop} from "../../hooks/use-loop-stop";
import {sessionLoopsQueryOptions} from "../../lib/api/routines";
import type {SessionWorkflowRun} from "../../lib/api/session-workflow-runs";
import {popTaskAgent, usePushedTaskAgent} from "../../lib/background-task-focus";
import {type BackgroundTaskGroups, runningDismissedIds, withoutDismissed} from "../../lib/background-tasks";
import {undismissTasks, useDismissedTasks} from "../../lib/dismissed-tasks";
import {loopHiddenAt, type SessionLoop} from "../../lib/routines";
import {type Subagent, toSubagentSessionId} from "../../lib/subagents";
import {ClearFinishedTasksButton} from "./background-tasks-header-actions";
import {deferredPane} from "./deferred-pane";
import {registerPane} from "./pane-registry";
import {SubagentView} from "./subagent-pane";

const DeferredBackgroundTasksList = deferredPane("Background tasks", async () =>
	import("./background-tasks-pane").then((module) => module.BackgroundTasksList),
);

/** Downloads the Background tasks pane renderer ahead of its first show. */
export const preloadBackgroundTasksPane = DeferredBackgroundTasksList.preload;

/**
 * Upstream `qL` + `XL`'s prune: the session's task groups without the ones "Clear finished tasks" dismissed, and a
 * dismissed task that runs again un-dismisses itself. Both the pane and the rail read these.
 */
export function useVisibleBackgroundTasks(sessionId: string, groups: BackgroundTaskGroups): BackgroundTaskGroups
{
	const dismissed = useDismissedTasks(sessionId);
	useEffect(() =>
	{
		const rerun = runningDismissedIds(groups, dismissed);
		if (rerun.length > 0) undismissTasks(sessionId, rerun);
	}, [groups, dismissed, sessionId]);
	return useMemo(() => withoutDismissed(groups, dismissed), [groups, dismissed]);
}

const NO_LOOPS: readonly SessionLoop[] = [];
/** The longest delay a browser timer takes. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** The loops without the one-time prompts whose time is over, re-read when the next one's is. */
function useCurrentLoops(loops: readonly SessionLoop[]): readonly SessionLoop[]
{
	const [now, setNow] = useState(() => Date.now());
	const current = useMemo(() => loops.filter((loop) => now < loopHiddenAt(loop)), [loops, now]);
	const nextHiddenAt = Math.min(...current.map(loopHiddenAt));
	useEffect(() =>
	{
		if (nextHiddenAt === Infinity) return undefined;
		const timer = setTimeout(
			() =>
			{
				setNow(Date.now());
			},
			Math.min(nextHiddenAt - Date.now(), MAX_TIMEOUT_MS),
		);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [nextHiddenAt, now]);
	return current;
}

/**
 * The session's running loops and scheduled prompts, which the pane and the rail list with its tasks. They end with the
 * session's process, so nothing is fetched while it isn't running.
 */
export function useSessionLoops(sessionId: string, processLive: boolean): readonly SessionLoop[]
{
	const {data} = useQuery(
		{
			...sessionLoopsQueryOptions(sessionId),
			enabled: processLive,
		},
	);
	return useCurrentLoops(processLive && data !== undefined ? data : NO_LOOPS);
}

/**
 * Registers the `background-tasks` pane kind for this session while mounted. An agent pushed over the task list names
 * the pane and draws its own header, so the list's "Clear finished tasks" goes with the list.
 */
export function useRegisterBackgroundTasksPane(
	sessionId: string,
	groups: BackgroundTaskGroups,
	subagents: readonly Subagent[],
	prompts: ReadonlyMap<string, string>,
	sessionLive: boolean | null,
	workflowRuns?: readonly SessionWorkflowRun[],
	stop: BackgroundTaskStop | null = null,
	loops: readonly SessionLoop[] = NO_LOOPS,
	loopStop: LoopStop | null = null,
): void
{
	const agent = usePushedTaskAgent(sessionId);
	useEffect(() =>
	{
		if (agent !== null) return undefined;
		return registerPane(
			"background-tasks",
			{
				title: "Background tasks",
				resetKey: sessionId,
				ownsScroll: true,
				headerActions: <ClearFinishedTasksButton sessionId={sessionId} groups={groups} />,
				render: () => (
					<DeferredBackgroundTasksList
						key={sessionId}
						resetKey={sessionId}
						props={
						{
							groups,
							loops,
							sessionId,
							stop,
							loopStop,
							subagents:
							{
								sessionId,
								count: subagents.length,
							},
							...(workflowRuns === undefined
								? null
								:
									{
										workflowRuns,
									}),
						}}
					/>
				),
			},
		);
	}, [agent, sessionId, groups, subagents, workflowRuns, stop, loops, loopStop]);
	useEffect(() =>
	{
		if (agent === null) return undefined;
		const agentId = toSubagentSessionId(agent.id);
		return registerPane(
			"background-tasks",
			{
				title: agent.description,
				resetKey: agentId,
				header: "custom",
				render: (chrome) => (
					<SubagentView
						key={agentId}
						label={agent.description}
						title={agent.description}
						agentId={agentId}
						model={subagents.find(({id}) => id === agentId)?.model ?? null}
						prompt={prompts.get(agentId)}
						sessionLive={sessionLive}
						chrome={chrome}
						onBack={() =>
						{
							popTaskAgent(sessionId);
						}}
					/>
				),
			},
		);
	}, [agent, sessionId, subagents, prompts, sessionLive]);
}
