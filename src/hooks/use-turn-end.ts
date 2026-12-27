import {useEffect, useRef} from "react";

/** Run `onTurnEnd` when the session stops responding. Another session's turn is never taken for this one's. */
export function useTurnEnd(sessionId: string | undefined, responding: boolean, onTurnEnd: () => void): void
{
	const respondingSession = useRef<string | null>(null);
	useEffect(() =>
	{
		const ended = !responding && sessionId !== undefined && respondingSession.current === sessionId;
		respondingSession.current = responding && sessionId !== undefined ? sessionId : null;
		if (ended) onTurnEnd();
	}, [sessionId, responding, onTurnEnd]);
}
