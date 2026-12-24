import {type RefObject, useEffect, useRef} from "react";

import type {FindOptions, FindStatus} from "../../lib/find-in-file";
import {FindField} from "../find-field";
import {PANE_SUBHEADER_CLASS, PANE_TOOLBAR_CLASS} from "./pane-subheader";

/** Focus is in another bar of the pane that closes on Escape itself. */
function escapeOwnedElsewhere(pane: Element, bar: Element): boolean
{
	const owner = document.activeElement?.closest("[data-pane-editor], [data-escape-owner]") ?? null;
	return owner !== null && owner !== bar && pane.contains(owner);
}

/** Upstream's "Find in file" bar (c5cf26fff `it`): a subheader above the file. Escape closes it from anywhere in the pane. */
export function FindBar({
	inputRef,
	options,
	status,
	onQueryChange,
	onToggleOption,
	onStep,
	onClose,
}: {
	inputRef: RefObject<HTMLInputElement | null>;
	options: FindOptions;
	status: FindStatus;
	onQueryChange: (query: string) => void;
	onToggleOption: (option: keyof FindOptions) => void;
	onStep: (direction: 1 | -1) => void;
	onClose: () => void;
})
{
	const barRef = useRef<HTMLDivElement>(null);
	useEffect(() =>
	{
		const bar = barRef.current;
		if (bar === null) return undefined;
		const pane = bar.closest("[data-pane-root]") ?? bar;
		const onKeyDown = (event: Event) =>
		{
			if (!(event instanceof KeyboardEvent) || event.key !== "Escape") return;
			// oxlint-disable-next-line typescript/no-deprecated -- Safari reports IME keydowns only as keyCode 229, as upstream checks
			if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
			if (!(event.target instanceof Node && bar.contains(event.target)) && escapeOwnedElsewhere(pane, bar))
				return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		};
		pane.addEventListener("keydown", onKeyDown);
		return () =>
		{
			pane.removeEventListener("keydown", onKeyDown);
		};
	}, [onClose]);

	return (
		<div ref={barRef} role="search" data-pane-editor="true" className={PANE_SUBHEADER_CLASS}>
			<div role="toolbar" aria-label="Find controls" data-cds="Toolbar" className={PANE_TOOLBAR_CLASS}>
				<div className="flex min-w-0 flex-1 items-center gap-1 self-stretch">
					<div className="flex min-w-0 flex-1 items-center gap-[4px] min-h-control @container flex-wrap justify-end items-start">
						<FindField
							label="Find in file"
							placeholder="Find in file…"
							inputRef={inputRef}
							options={options}
							status={status}
							givesReasons
							onQueryChange={onQueryChange}
							onToggleOption={onToggleOption}
							onStep={onStep}
							onClose={onClose}
							onButtonMouseDown={(event) =>
							{
								event.preventDefault();
							}}
						/>
					</div>
				</div>
			</div>
		</div>
	);
}
