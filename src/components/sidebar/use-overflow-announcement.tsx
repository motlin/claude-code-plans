import {type ReactNode, useCallback, useEffect, useRef, useState} from "react";

/**
 * Upstream `DN`'s announcement: each one bumps a nonce whose odd values append U+200B, so a repeated
 * message still changes and is re-announced, and it clears after 4s so the status span unmounts.
 */
export function useOverflowAnnouncement(): [status: ReactNode, announce: (text: string) => void]
{
	const [announcement, setAnnouncement] = useState<
	{
		text: string;
		nonce: number;
	} | null>(null);
	const nonceRef = useRef(0);
	const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(
		() => () =>
		{
			clearTimeout(timerRef.current);
		},
		[],
	);
	const announce = useCallback((text: string) =>
	{
		nonceRef.current += 1;
		setAnnouncement(
			{
				text,
				nonce: nonceRef.current,
			},
		);
		clearTimeout(timerRef.current);
		timerRef.current = setTimeout(() =>
		{
			setAnnouncement(null);
		}, 4000);
	}, []);
	const status = announcement !== null && (
		<span className="sr-only" role="status">
			{announcement.text}
			{announcement.nonce % 2 === 1 ? "\u200B" : ""}
		</span>
	);
	return [status, announce];
}
