/** Upstream's "Find in terminal…" bar (c6bf19e8f `co`). See .llm/upstream-sync/features/terminal-find-bar.md. */

import {type RefObject, useEffect} from "react";

import {runTerminalFind, type TerminalFindTarget, terminalMatcher} from "../lib/terminal-find";

export interface FindableTerminal extends TerminalFindTarget
{
	focus(): void;
}

/** A cds Surface at `elevation:"panel"`, placed in the terminal's top right corner. */
const BAR_CLASS =
	"rounded-card bg-surface-2 shadow-panel-sm-cds forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText] absolute top-2 right-5 w-100 max-w-[calc(100%-2.5rem)] p-xs";
const INPUT_CLASS =
	"w-full border-0 bg-transparent outline-none text-body text-primary placeholder:text-ink-muted hide-focus-ring";
/** Upstream's layer inside the terminal pane. */
const BAR_Z_INDEX = 13;

/** The bar itself; `useTerminalFindBar` opens and closes it. */
export function TerminalFindBar({
	terminal,
	inputRef,
	onClose,
}: {
	terminal: FindableTerminal;
	inputRef: RefObject<HTMLInputElement | null>;
	onClose: () => void;
})
{
	useEffect(() =>
	{
		inputRef.current?.focus();
	}, [inputRef]);

	return (
		<div
			role="presentation"
			data-terminal-find=""
			data-escape-owner=""
			className="contents"
			onKeyDown={(event) =>
			{
				if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
				event.preventDefault();
				event.stopPropagation();
				onClose();
			}}
		>
			<div
				data-cds="Surface"
				data-surface="panel"
				role="search"
				className={BAR_CLASS}
				style={
				{
					"--cds-page-bg": "var(--color-surface-2)",
					zIndex: BAR_Z_INDEX,
				}}
			>
				<input
					ref={inputRef}
					aria-label="Find in terminal"
					placeholder="Find in terminal…"
					spellCheck={false}
					autoComplete="off"
					className={INPUT_CLASS}
					onChange={(event) =>
					{
						const matcher = terminalMatcher(
							event.target.value,
							{
								matchCase: false,
								wholeWord: false,
							},
						);
						runTerminalFind(terminal, matcher, "newest");
					}}
				/>
			</div>
		</div>
	);
}
