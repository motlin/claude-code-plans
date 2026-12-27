import {useQueryClient} from "@tanstack/react-query";
import {useContext, useEffect, useRef} from "react";

import {PanePagesContext} from "../components/panes/pane-pages-context";
import {TileHiddenContext} from "../components/panes/tile-hidden-context";
import {refreshSessionDiff} from "../lib/api/session-diff";
import {requestDiffRefresh, watchVisibleDiff} from "../lib/diff-auto-refresh";

/**
 * Rereads the session's diffs by itself while this pane is in sight (upstream c9bd7af9c `OT`): after edits and shell
 * results, when a turn ends, and when the pane or the app is shown again. The pane's own queries read them as it opens.
 */
export function useDiffAutoRefresh(sessionId: string, responding: boolean): void
{
	const queryClient = useQueryClient();
	const tileHidden = useContext(TileHiddenContext);
	const shown = (useContext(PanePagesContext)?.shown ?? true) && !tileHidden;

	const wasHidden = useRef(false);
	useEffect(() =>
	{
		if (!shown)
		{
			wasHidden.current = true;
			return undefined;
		}
		let release: (() => void) | null = null;
		const follow = (): void =>
		{
			if (document.visibilityState === "hidden")
			{
				release?.();
				release = null;
			}
			else release ??= watchVisibleDiff(sessionId, async () => refreshSessionDiff(queryClient, sessionId));
		};
		const onVisibilityChange = (): void =>
		{
			follow();
			requestDiffRefresh(sessionId, "app_focus");
		};
		follow();
		if (wasHidden.current) requestDiffRefresh(sessionId, "pane_shown");
		wasHidden.current = false;
		document.addEventListener("visibilitychange", onVisibilityChange);
		return () =>
		{
			document.removeEventListener("visibilitychange", onVisibilityChange);
			release?.();
		};
	}, [queryClient, sessionId, shown]);

	// Null outside a turn, so another session's turn is never taken for this one's.
	const respondingSession = useRef<string | null>(null);
	useEffect(() =>
	{
		if (!responding && respondingSession.current === sessionId) requestDiffRefresh(sessionId, "turn_end");
		respondingSession.current = responding ? sessionId : null;
	}, [sessionId, responding]);
}
