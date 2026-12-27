import type {MouseEventHandler, ReactNode, RefCallback} from "react";

import
{
	DISABLED_REASON_ATTR,
	DISABLED_REASON_WRAPPER_ATTR,
	FILE_REF_BLOCK_REASONS,
	type FileRefBlock,
	fileRefReasonId,
} from "../lib/file-refs";
import {BLOCKED_WRAPPER_CLASS} from "./user-code-classes";
import {useReasonTooltip} from "./use-reason-tooltip";

/**
 * Upstream's `Jr` (c856385e2): a blocked file ref's content inside the focusable disabled-reason wrapper, described
 * by its hidden reason and showing it in a tooltip. A missing ref also carries the hidden focus-slot span. With
 * `wholePath`, for content that shortens the path, the reason ends with the path in full.
 */
export function BlockedFileRef({
	path,
	block,
	focusSlot,
	wholePath = false,
	className = BLOCKED_WRAPPER_CLASS,
	onReach,
	onClick,
	children,
}: {
	path: string;
	block: FileRefBlock;
	focusSlot?: RefCallback<HTMLElement> | undefined;
	wholePath?: boolean;
	/** The wrapper's class, merged with the caller's `blockedClassName` (upstream `Fr`). */
	className?: string;
	/** Runs when the pointer or focus reaches the wrapper. */
	onReach?: (() => void) | undefined;
	onClick?: MouseEventHandler<HTMLElement> | undefined;
	children: ReactNode;
})
{
	const reason = wholePath ? (
		<span className="flex flex-col gap-1">
			<span>{FILE_REF_BLOCK_REASONS[block]} </span>
			<span dir="ltr" className="whitespace-pre-wrap wrap-anywhere">
				{path}
			</span>
		</span>
	) : (
		FILE_REF_BLOCK_REASONS[block]
	);
	const reasonTooltip = useReasonTooltip(reason);
	const id = `${fileRefReasonId(path, block)}${wholePath ? "-whole-path" : ""}`;
	return (
		<>
			{/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- keyboard focus runs onReach, which a tap can beat */}
			<span
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- upstream's disabled-reason wrapper is a tab stop that reaches its reason tooltip
				tabIndex={0}
				{...
				{
					[DISABLED_REASON_WRAPPER_ATTR]: "",
				}}
				aria-describedby={id}
				className={className}
				{...reasonTooltip.handlers}
				onPointerEnter={onReach}
				onClick={onClick}
				onFocus={(event) =>
				{
					reasonTooltip.handlers.onFocus(event);
					onReach?.();
				}}
			>
				{children}
				{block === "missing" && <span ref={focusSlot} hidden />}
				<span
					id={id}
					hidden
					{...
					{
						[DISABLED_REASON_ATTR]: "",
					}}
				>
					{reason}
				</span>
			</span>
			{reasonTooltip.tooltip}
		</>
	);
}
