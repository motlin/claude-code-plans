import {useQueryClient} from "@tanstack/react-query";
import {useCallback} from "react";

import {useToast} from "../components/toast-context";
import {requestSessionDetached, sessionQueryKeys, setCachedSessionDetached} from "../lib/api/sessions";

const DETACH_FAILED_MESSAGE = "Couldn’t detach the session. Try again.";

/**
 * Upstream `oA`: the row leaves its family at once, and returns to it with an error toast when the request fails.
 * Nothing here depends on the caller staying mounted, so a menu that closes on select can still finish the job.
 */
export function useSessionDetach(sessionId: string): () => void
{
	const qc = useQueryClient();
	const toast = useToast();

	return useCallback(() =>
	{
		setCachedSessionDetached(qc, sessionId, true);
		requestSessionDetached(qc, sessionId).catch(() =>
		{
			setCachedSessionDetached(qc, sessionId, false);
			void qc.invalidateQueries(
				{
					queryKey: sessionQueryKeys.recentLists(),
				},
			);
			toast(
				{
					kind: "error",
					message: DETACH_FAILED_MESSAGE,
				},
			);
		});
	}, [qc, sessionId, toast]);
}
