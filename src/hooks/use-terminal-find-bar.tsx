import {type ReactNode, useCallback, useRef, useState} from "react";

import {type FindableTerminal, TerminalFindBar} from "../components/terminal-find-bar";

/**
 * One terminal's find bar. `openFind` stays stable so the terminal's key handler can hold it; while the bar is
 * open it focuses and selects the input again. `terminal` is null until there is one to search, and going back
 * to null (its tab hid, or it failed) closes the bar for good.
 */
export function useTerminalFindBar(terminal: FindableTerminal | null):
{
	openFind: () => void;
	findBar: ReactNode;
}
{
	const [open, setOpen] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	if (open && terminal === null) setOpen(false);

	const openFind = useCallback(() =>
	{
		setOpen(true);
		inputRef.current?.focus();
		inputRef.current?.select();
	}, []);

	return {
		openFind,
		findBar:
			open && terminal !== null ? (
				<TerminalFindBar
					terminal={terminal}
					inputRef={inputRef}
					onClose={() =>
					{
						setOpen(false);
						terminal.focus();
					}}
				/>
			) : null,
	};
}
