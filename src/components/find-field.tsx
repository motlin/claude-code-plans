/** Upstream's shared find field (c5cf26fff `rt` and `et`). See .llm/upstream-sync/features/find-bar-search-options-and-refused.md. */

import type {KeyboardEvent, MouseEvent, ReactElement, RefObject} from "react";

import {type FindOptions, type FindStatus, findStatusText} from "../lib/find-in-file";
import {CdsButton} from "./ui/button";
import {DisabledReason} from "./ui/disabled-reason";
import {Icon} from "./ui/icon";
import {Field, TextInput} from "./ui/text-input";

const STATUS_CLASS =
	"text-footnote text-secondary tabular-nums flex min-h-control items-center max-w-[calc(100cqw-10rem-3*var(--cds-h-control)-17px)] @max-[23.5rem]:max-w-none @max-[23.5rem]:min-w-0 @max-[23.5rem]:flex-1 @max-[12rem]:order-last @max-[12rem]:min-h-[1lh] @max-[12rem]:basis-full";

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
	{
		option: "regexp",
		label: "Use regular expression",
		glyph: ".*",
		className: "text-caption",
	},
] as const;

/** The input with its search options, the status, and the step and close buttons; the caller lays them out in a row. */
export function FindField({
	label,
	placeholder,
	inputRef,
	options,
	offersRegExp = true,
	status,
	canAlwaysStep = false,
	enterSteps = 1,
	givesReasons = false,
	onQueryChange,
	onToggleOption,
	onStep,
	onClose,
	onButtonMouseDown,
}: {
	label: string;
	placeholder: string;
	inputRef: RefObject<HTMLInputElement | null>;
	options: FindOptions;
	offersRegExp?: boolean;
	status: FindStatus;
	/** The step buttons stay enabled with no matches. */
	canAlwaysStep?: boolean;
	/** Where Enter steps; ⇧Enter steps the other way. */
	enterSteps?: 1 | -1;
	/** Disabled step buttons say why, as they do on a toolbar. */
	givesReasons?: boolean;
	onQueryChange: (query: string) => void;
	onToggleOption: (option: keyof FindOptions) => void;
	onStep: (direction: 1 | -1) => void;
	onClose: () => void;
	/** Keeps the caret in the input when a button is pressed. */
	onButtonMouseDown: (event: MouseEvent) => void;
})
{
	const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) =>
	{
		// oxlint-disable-next-line typescript/no-deprecated -- Safari reports IME keydowns only as keyCode 229, as upstream checks
		if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
		event.preventDefault();
		onStep(event.shiftKey ? (enterSteps === 1 ? -1 : 1) : enterSteps);
	};
	const cannotStep = status.count === 0 && !canAlwaysStep;
	const withReason = (disabled: boolean, button: ReactElement) =>
		givesReasons ? (
			<DisabledReason
				reason={disabled ? (status.query === "" ? "Type to find" : "No matches to go to") : null}
				tabIndex={-1}
			>
				{button}
			</DisabledReason>
		) : (
			button
		);
	const nextDisabled = cannotStep && !status.partial;
	return (
		<>
			<Field invalid={status.invalid} className="min-w-0 grow basis-40 @max-[23.5rem]:basis-full">
				<TextInput
					ref={inputRef}
					aria-label={label}
					placeholder={placeholder}
					spellCheck={false}
					autoComplete="off"
					value={status.query}
					onChange={(event) =>
					{
						onQueryChange(event.target.value);
					}}
					onKeyDown={handleKeyDown}
					slotEnd={
						<span role="group" aria-label="Search options" className="flex items-center gap-xs">
							{OPTION_BUTTONS.filter(({option}) => offersRegExp || option !== "regexp").map(
								({option, label: optionLabel, glyph, className}) => (
									<CdsButton
										key={option}
										size="xs"
										variant="ghost"
										iconOnly
										pressed={options[option]}
										aria-label={optionLabel}
										icon={
											<span aria-hidden="true" dir="ltr" className={className}>
												{glyph}
											</span>
										}
										onMouseDown={onButtonMouseDown}
										onClick={() =>
										{
											onToggleOption(option);
										}}
									/>
								),
							)}
						</span>
					}
				/>
			</Field>
			<span aria-live="polite" className={STATUS_CLASS}>
				{findStatusText(status, "en-US")}
			</span>
			{withReason(
				cannotStep,
				<CdsButton
					variant="ghost"
					iconOnly
					aria-label="Previous match"
					icon={<Icon name="ArrowUp" />}
					disabled={cannotStep}
					onMouseDown={onButtonMouseDown}
					onClick={() =>
					{
						onStep(-1);
					}}
				/>,
			)}
			{withReason(
				nextDisabled,
				<CdsButton
					variant="ghost"
					iconOnly
					aria-label="Next match"
					icon={<Icon name="ArrowDown" />}
					disabled={nextDisabled}
					onMouseDown={onButtonMouseDown}
					onClick={() =>
					{
						onStep(1);
					}}
				/>,
			)}
			<CdsButton
				variant="ghost"
				iconOnly
				aria-label="Close find bar"
				shortcut="esc"
				icon={<Icon name="X" />}
				onMouseDown={onButtonMouseDown}
				onClick={onClose}
			/>
		</>
	);
}
