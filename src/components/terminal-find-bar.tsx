/** Upstream's "Find in terminal…" bar (c6bf19e8f `co`). See .llm/upstream-sync/features/terminal-find-bar.md. */

import
{
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent,
	type RefObject,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
} from "react";

import type {FindOptions} from "../lib/find-in-file";
import {sharedFindOptions, toggleFindOption} from "../lib/find-options";
import {matchesShortcut} from "../lib/shortcuts/match";
import
{
	runTerminalFind,
	terminalFindPrefill,
	type TerminalFindMode,
	type TerminalFindStep,
	terminalFindStepMode,
	type TerminalFindTarget,
	terminalMatcher,
} from "../lib/terminal-find";
import {FindField} from "./find-field";

export interface FindableTerminal extends TerminalFindTarget
{
	focus(): void;
}

/** A cds Surface at `elevation:"panel"`, placed in the terminal's top right corner. */
const BAR_CLASS =
	"rounded-card bg-surface-2 shadow-panel-sm-cds forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText] absolute top-2 right-5 w-100 max-w-[calc(100%-2.5rem)] p-xs";
/** Upstream's layer inside the terminal pane. */
const BAR_Z_INDEX = 13;

/** Upstream `so`: a click on a bar button leaves the caret in the input. */
function keepFocusInBar(event: MouseEvent)
{
	const bar = event.currentTarget.closest("[data-terminal-find]");
	if (bar?.contains(document.activeElement) === true) event.preventDefault();
}

/** The bar itself; `useTerminalFindBar` opens and closes it. It opens on the terminal's selection when that can be searched for. */
export function TerminalFindBar({
	terminal,
	inputRef,
	stepRef,
	onCurrentMatchChange,
	onClose,
}: {
	terminal: FindableTerminal;
	inputRef: RefObject<HTMLInputElement | null>;
	/** Holds the bar's step while it is open, for the terminal's own key handler. */
	stepRef: RefObject<TerminalFindStep | null>;
	/** Told whether the last search has a current match, and `false` when the bar goes. */
	onCurrentMatchChange: (hasCurrentMatch: boolean) => void;
	onClose: () => void;
})
{
	const [options, setOptions] = useState(sharedFindOptions);
	const [query, setQuery] = useState(() => terminalFindPrefill(terminal, options));
	// Upstream's first search is in mode `none`: a prefilled query's current match is the one selected.
	const [result, setResult] = useState(() => runTerminalFind(terminal, terminalMatcher(query, options), "none"));

	useEffect(() =>
	{
		inputRef.current?.focus();
		inputRef.current?.select();
	}, [inputRef]);

	const hasCurrentMatch = result.index >= 0;
	useEffect(() =>
	{
		onCurrentMatchChange(hasCurrentMatch);
		return () =>
		{
			onCurrentMatchChange(false);
		};
	}, [onCurrentMatchChange, hasCurrentMatch]);

	const search = (nextQuery: string, nextOptions: FindOptions, mode: TerminalFindMode) =>
	{
		setResult(runTerminalFind(terminal, terminalMatcher(nextQuery, nextOptions), mode));
	};
	const step: TerminalFindStep = (mode) =>
	{
		if (query !== "") search(query, options, mode);
	};
	useImperativeHandle(stepRef, () => step);

	// Upstream `Oe`: the step keys work from anywhere in the terminal's pane, the bar's parent.
	const rootRef = useRef<HTMLDivElement>(null);
	useEffect(() =>
	{
		const pane = rootRef.current?.parentElement;
		const onKeyDown = (event: KeyboardEvent) =>
		{
			if (event.defaultPrevented) return;
			const mode = terminalFindStepMode(event);
			if (mode === null) return;
			event.preventDefault();
			stepRef.current?.(mode);
		};
		pane?.addEventListener("keydown", onKeyDown);
		return () =>
		{
			pane?.removeEventListener("keydown", onKeyDown);
		};
	}, [stepRef]);
	const toggle = (option: keyof FindOptions) =>
	{
		const next = toggleFindOption(options, option);
		setOptions(next);
		search(query, next, query === "" ? "none" : "here");
	};

	const handleBarKeyDown = (event: ReactKeyboardEvent) =>
	{
		if (event.key === "Escape" && !event.nativeEvent.isComposing)
		{
			event.preventDefault();
			event.stopPropagation();
			// oxlint-disable-next-line typescript/no-deprecated -- Safari reports IME keydowns only as keyCode 229, as upstream checks
			if (event.nativeEvent.keyCode !== 229) onClose();
			return;
		}
		if (!matchesShortcut(event.nativeEvent, "find")) return;
		event.preventDefault();
		event.stopPropagation();
		inputRef.current?.focus();
		inputRef.current?.select();
	};

	return (
		<div
			ref={rootRef}
			role="presentation"
			data-terminal-find=""
			data-escape-owner=""
			className="contents"
			onKeyDown={handleBarKeyDown}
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
				<div className="flex gap-1 @container flex-wrap justify-end items-start">
					<FindField
						label="Find in terminal"
						placeholder="Find in terminal…"
						inputRef={inputRef}
						options={options}
						offersRegExp={false}
						status={
						{
							query,
							invalid: false,
							refused: false,
							index: result.index,
							count: result.count,
							partial: false,
							waiting: false,
							longLines: false,
							leftOut: null,
						}}
						canAlwaysStep={query !== ""}
						enterSteps={-1}
						onQueryChange={(next) =>
						{
							setQuery(next);
							search(next, options, "newest");
						}}
						onToggleOption={toggle}
						onStep={(direction) =>
						{
							step(direction === 1 ? "next" : "previous");
						}}
						onClose={onClose}
						onButtonMouseDown={keepFocusInBar}
					/>
				</div>
			</div>
		</div>
	);
}
