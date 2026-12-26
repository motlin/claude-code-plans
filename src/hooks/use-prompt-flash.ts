import {createContext, useCallback, useEffect, useRef, useState} from "react";

/** Upstream clears the flash once its 1.2s animation has run (cbb2d9547 `Sr`). */
const FLASH_MS = 1200;

export interface PromptFlash
{
	entryKey: string;
	/** Goes up with each jump, so a second jump to the same prompt restarts the flash. */
	nonce: number;
}

/** The nonce of the prompt jump that landed on this transcript row, while its bubble flashes. */
export const PromptFlashContext = createContext<number | undefined>(undefined);

/** The transcript row a prompt jump landed on, for as long as it flashes, and the call that flashes one. */
export function usePromptFlash(): [flash: PromptFlash | null, flashEntry: (entryKey: string) => void]
{
	const [flash, setFlash] = useState<PromptFlash | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(
		() => () =>
		{
			clearTimeout(timer.current);
		},
		[],
	);
	const flashEntry = useCallback((entryKey: string) =>
	{
		clearTimeout(timer.current);
		setFlash((current) => (
		{
			entryKey,
			nonce: (current?.nonce ?? 0) + 1,
		}));
		timer.current = setTimeout(() =>
		{
			setFlash(null);
		}, FLASH_MS);
	}, []);
	return [flash, flashEntry];
}
