import {useEffect} from "react";
import {useClaudeEvents, useEventStreamStatus} from "../hooks/use-claude-events";
import {buildSha, UNKNOWN_BUILD_SHA} from "../lib/build-sha";
import {browserStaleChunkDeps} from "../lib/stale-chunk-reload";
import {usePinnedNotice} from "./toast-context";

/** How long the event stream may be down, reopen attempts included, before the notice shows. */
const LOST_CONNECTION_MS = 10_000;

/**
 * Pins what this tab can tell about its own health: live updates stopped, or the server runs a newer build. A local
 * stand-in for upstream's `client_health` source, whose claude.ai notices don't exist here.
 */
export function ClientHealthSource(): null
{
	// One slot source each, so the slot's variant ranking shows the warning over the new build.
	const setLostConnection = usePinnedNotice();
	const setNewBuild = usePinnedNotice();

	const streamDown = useEventStreamStatus() !== null;
	useEffect(() =>
	{
		if (!streamDown) return undefined;
		const timer = setTimeout(() =>
		{
			setLostConnection(
				{
					id: "lost-connection",
					message: "Lost connection to the local server. Live updates are paused.",
					variant: "warning",
					dismissible: false,
				},
			);
		}, LOST_CONNECTION_MS);
		return () =>
		{
			clearTimeout(timer);
			setLostConnection(null);
		};
	}, [streamDown, setLostConnection]);

	const {serverBuildSha} = useClaudeEvents();
	useEffect(() =>
	{
		const tabBuildSha = buildSha();
		if (serverBuildSha === null || serverBuildSha === tabBuildSha) return undefined;
		if (serverBuildSha === UNKNOWN_BUILD_SHA || tabBuildSha === UNKNOWN_BUILD_SHA) return undefined;
		setNewBuild(
			{
				// Names the build, so dismissing one build's notice doesn't hide the next one's.
				id: `new-build:${serverBuildSha}`,
				message: "A new version of Claude Code Browser is available.",
				variant: "neutral",
				dismissible: true,
				action:
				{
					label: "Reload",
					onAction: () =>
					{
						browserStaleChunkDeps.reload();
					},
				},
			},
		);
		return () =>
		{
			setNewBuild(null);
		};
	}, [serverBuildSha, setNewBuild]);

	return null;
}
