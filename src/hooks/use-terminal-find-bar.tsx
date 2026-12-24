import {type ReactNode, useMemo, useRef, useState} from "react";

import {type FindableTerminal, TerminalFindBar} from "../components/terminal-find-bar";
import type {TerminalFindControls} from "../components/terminal-input";
import type {TerminalFindStep} from "../lib/terminal-find";

/**
 * One terminal's find bar. `find` stays stable so the terminal's key handler can hold it; opening the bar while
 * it is open focuses and selects the input again. `terminal` is null until there is one to search, and going back
 * to null (its tab hid, or it failed) closes the bar for good.
 */
export function useTerminalFindBar(terminal: FindableTerminal | null):
{
	find: TerminalFindControls;
	findBar: ReactNode;
}
{
	const [open, setOpen] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const stepRef = useRef<TerminalFindStep>(null);
	if (open && terminal === null) setOpen(false);

	const find = useMemo<TerminalFindControls>(
		() => (
		{
			open: () =>
			{
				setOpen(true);
				inputRef.current?.focus();
				inputRef.current?.select();
			},
			step: (mode) =>
			{
				if (stepRef.current === null) return false;
				stepRef.current(mode);
				return true;
			},
		}),
		[],
	);

	return {
		find,
		findBar:
			open && terminal !== null ? (
				<TerminalFindBar
					terminal={terminal}
					inputRef={inputRef}
					stepRef={stepRef}
					onClose={() =>
					{
						setOpen(false);
						terminal.focus();
					}}
				/>
			) : null,
	};
}
