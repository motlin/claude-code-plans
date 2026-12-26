import {useEffect, useRef, useState} from "react";

const MINUTE_MS = 60_000;
/** Upstream's `Y_`: how long a session rests before coming back to it counts. */
const REST_MS = 60 * MINUTE_MS;
/** Upstream's `X_`: a shorter look away isn't coming back. */
const AWAY_MS = 5 * MINUTE_MS;

/**
 * Upstream's `Z_` (c73f45bc3): the person opened the session, or came back to its window after 5 minutes, once an hour
 * had passed since both its last activity and the page's last responding moment. Lasts until newer activity.
 */
export function useIdleOnReturn(lastActivityMs: number | null, responding: boolean): boolean
{
	const [returnedTo, setReturnedTo] = useState<number | null>(null);
	if (responding && returnedTo !== null) setReturnedTo(null);
	const respondedAt = useRef(0);
	useEffect(() =>
	{
		if (!responding) return undefined;
		respondedAt.current = Date.now();
		return () =>
		{
			respondedAt.current = Date.now();
		};
	}, [responding]);
	useEffect(() =>
	{
		if (lastActivityMs === null) return undefined;
		const check = () =>
		{
			if (Date.now() - Math.max(lastActivityMs, respondedAt.current) >= REST_MS) setReturnedTo(lastActivityMs);
		};
		check();
		let leftAt: number | null = null;
		const leave = () =>
		{
			leftAt = Date.now();
		};
		const comeBack = () =>
		{
			if (leftAt === null || Date.now() - leftAt >= AWAY_MS) check();
		};
		const onVisibility = () =>
		{
			if (document.visibilityState === "visible") comeBack();
			else leave();
		};
		window.addEventListener("blur", leave);
		window.addEventListener("focus", comeBack);
		document.addEventListener("visibilitychange", onVisibility);
		return () =>
		{
			window.removeEventListener("blur", leave);
			window.removeEventListener("focus", comeBack);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, [lastActivityMs]);
	return lastActivityMs !== null && returnedTo === lastActivityMs;
}
