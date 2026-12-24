/** Upstream's "Find in terminal…" bar (c6bf19e8f `co`). See .llm/upstream-sync/features/terminal-find-bar.md. */

import {type KeyboardEvent, type MouseEvent, type RefObject, useEffect, useState} from "react";

import {type FindOptions, findStatusText} from "../lib/find-in-file";
import {sharedFindOptions, toggleFindOption} from "../lib/find-options";
import {matchesShortcut} from "../lib/shortcuts/match";
import
{
	runTerminalFind,
	terminalFindPrefill,
	type TerminalFindMode,
	type TerminalFindTarget,
	terminalMatcher,
} from "../lib/terminal-find";
import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";
import {Field, TextInput} from "./ui/text-input";

export interface FindableTerminal extends TerminalFindTarget
{
	focus(): void;
}

/** A cds Surface at `elevation:"panel"`, placed in the terminal's top right corner. */
const BAR_CLASS =
	"rounded-card bg-surface-2 shadow-panel-sm-cds forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText] absolute top-2 right-5 w-100 max-w-[calc(100%-2.5rem)] p-xs";
const STATUS_CLASS =
	"text-footnote text-secondary tabular-nums flex min-h-control items-center max-w-[calc(100cqw-10rem-3*var(--cds-h-control)-17px)] @max-[23.5rem]:max-w-none @max-[23.5rem]:min-w-0 @max-[23.5rem]:flex-1 @max-[12rem]:order-last @max-[12rem]:min-h-[1lh] @max-[12rem]:basis-full";
/** Upstream's layer inside the terminal pane. */
const BAR_Z_INDEX = 13;

/** Upstream `et` without its regexp button, which the terminal does not offer. */
const OPTION_BUTTONS = [
	{
		option: "matchCase",
		label: "Match case",
		glyph: "Aa",
		className: "text-caption",
	},
	{
		option: "wholeWord",
		label: "Match whole word",
		glyph: "ab",
		className: "text-caption underline",
	},
] as const;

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
	onClose,
}: {
	terminal: FindableTerminal;
	inputRef: RefObject<HTMLInputElement | null>;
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

	const search = (nextQuery: string, nextOptions: FindOptions, mode: TerminalFindMode) =>
	{
		setResult(runTerminalFind(terminal, terminalMatcher(nextQuery, nextOptions), mode));
	};
	const step = (mode: "next" | "previous") =>
	{
		search(query, options, mode);
	};
	const toggle = (option: keyof FindOptions) =>
	{
		const next = toggleFindOption(options, option);
		setOptions(next);
		search(query, next, query === "" ? "none" : "here");
	};

	const handleBarKeyDown = (event: KeyboardEvent) =>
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
					<Field className="min-w-0 grow basis-40 @max-[23.5rem]:basis-full">
						<TextInput
							ref={inputRef}
							aria-label="Find in terminal"
							placeholder="Find in terminal…"
							spellCheck={false}
							autoComplete="off"
							value={query}
							onChange={(event) =>
							{
								setQuery(event.target.value);
								search(event.target.value, options, "newest");
							}}
							onKeyDown={(event) =>
							{
								if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
								event.preventDefault();
								if (query !== "") step(event.shiftKey ? "next" : "previous");
							}}
							slotEnd={
								<span role="group" aria-label="Search options" className="flex items-center gap-xs">
									{OPTION_BUTTONS.map(({option, label, glyph, className}) => (
										<CdsButton
											key={option}
											size="xs"
											variant="ghost"
											iconOnly
											pressed={options[option]}
											aria-label={label}
											icon={
												<span aria-hidden="true" dir="ltr" className={className}>
													{glyph}
												</span>
											}
											onMouseDown={keepFocusInBar}
											onClick={() =>
											{
												toggle(option);
											}}
										/>
									))}
								</span>
							}
						/>
					</Field>
					<span aria-live="polite" className={STATUS_CLASS}>
						{findStatusText(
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
							},
							"en-US",
						)}
					</span>
					<CdsButton
						variant="ghost"
						iconOnly
						aria-label="Previous match"
						icon={<Icon name="ArrowUp" />}
						disabled={query === ""}
						onMouseDown={keepFocusInBar}
						onClick={() =>
						{
							step("previous");
						}}
					/>
					<CdsButton
						variant="ghost"
						iconOnly
						aria-label="Next match"
						icon={<Icon name="ArrowDown" />}
						disabled={query === ""}
						onMouseDown={keepFocusInBar}
						onClick={() =>
						{
							step("next");
						}}
					/>
					<CdsButton
						variant="ghost"
						iconOnly
						aria-label="Close find bar"
						shortcut="esc"
						icon={<Icon name="X" />}
						onMouseDown={keepFocusInBar}
						onClick={onClose}
					/>
				</div>
			</div>
		</div>
	);
}
