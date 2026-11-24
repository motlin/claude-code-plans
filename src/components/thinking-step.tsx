import {Collapsible as BaseCollapsible} from "@base-ui/react/collapsible";
import {type ReactNode, useId} from "react";

import {useOpenTextRow} from "../hooks/use-open-text-row";
import {useStepCollapseFocusReturn} from "../hooks/use-step-collapse-focus-return";
import {useRestInk} from "../lib/fizzy-lake";
import {dropTrailingFullStop, thinkingStepLabel, thinkingSummary} from "../lib/thinking-summary";
import {turnStatusSwapKey} from "../lib/working-marker";
import {ProseMarkdown} from "./file-refs";
import {StepActions} from "./message-actions";
import {ShimmerText} from "./shimmer-text";
import {TURN_STATUS_ROW_GEOMETRY, TURN_STATUS_ROW_PAD_Y, TURN_STATUS_ROW_STYLE} from "./turn-status-row-geometry";
import {DisclosureCaret} from "./ui/disclosure-caret";
import {MorphSlot} from "./ui/morph-slot";

/*
 * Upstream's thinking step on the Code engine path: shared-80 `Tw` props on the shared-9 TurnStatusStep `wr`.
 * Local spellings: `duration-[60ms]` is upstream's `duration-fast` and the panel ease its `ease-out`. The panel
 * class is upstream's tailwind-merged `kT.Panel` (`Ma` + `wr`'s overrides), so the height animation is gone.
 */

export const ROW_CLASS = `group/step flex min-w-0 gap-xs text-start font-sans text-body font-normal ${TURN_STATUS_ROW_PAD_Y} ${TURN_STATUS_ROW_GEOMETRY}`;

export const LABEL_CLIP = "min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap py-[0.125em] -my-[0.125em]";

const LABEL_HOVER_INK =
	"group-hover/step:text-secondary group-has-[:focus-visible]/step:text-secondary group-focus-visible/step:text-secondary";

/** Upstream's label alignment: inherit the row's alignment rather than the default `start`. */
const LABEL_ALIGN = "[text-align:-webkit-match-parent] supports-[text-align:match-parent]:[text-align:match-parent]";

const CARET_HOVER_INK = "group-hover/step:text-secondary group-has-[:focus-visible]/step:text-secondary";

const TOGGLE_BASE =
	"cds-reset -ms-1 inline-flex h-[1lh] shrink-0 items-center self-start border-0 bg-transparent p-0 outline-none focus-visible:outline-hidden";

/**
 * Upstream `Gd` with `stretch`: the toggle's `::after` covers the `relative isolate rounded` row as the
 * hit area; the focus ring is drawn on `::before`, anchor-clipped to end at the chevron.
 */
export const TOGGLE_STRETCHED = `${TOGGLE_BASE} static justify-center after:absolute after:inset-0 after:content-[''] focus-visible:[anchor-name:--cds-row-control] focus-visible:before:absolute focus-visible:before:inset-0 focus-visible:before:content-[''] focus-visible:before:rounded-[var(--cds-row-radius,var(--cds-radius))] focus-visible:before:[box-shadow:inset_0_0_0_var(--cds-ring-focus-width,1px)_var(--cds-fill-accent)] supports-[anchor-name:--a]:focus-visible:before:[inset-inline-end:max(0px,anchor(--cds-row-control_end,0px)_-_var(--cds-pad-xs))]`;

export const TOGGLE_UNSTRETCHED = `${TOGGLE_BASE} min-w-[1lh] justify-end rounded transition-shadow duration-[60ms] focus-visible:shadow-focus`;

const PANEL_CLASS =
	"break-words ease-[cubic-bezier(0.165,0.84,0.44,1)] motion-reduce:transition-none data-[starting-style]:[clip-path:inset(-8px_-100vw_0_-100vw)] data-[ending-style]:[clip-path:inset(-8px_-100vw_0_-100vw)] data-[animating]:[clip-path:inset(-8px_-100vw_0_-100vw)] data-[starting-style]:contain-layout data-[ending-style]:contain-layout data-[animating]:contain-layout [--cds-disclosure-panel-height:var(--collapsible-panel-height)] h-auto overflow-visible transition-none duration-0 data-[ending-style]:h-auto data-[starting-style]:h-auto";

/** Upstream `HS`'s body scope; spacing "line" (in place) adds nothing, "row" (below) adds `pt-xs`. */
const SCOPE_BASE = "flex min-w-0 items-start gap-xs font-sans text-body font-normal text-secondary not-italic";
const SCOPE_RESET = "[--cds-assistant-message-text-inset:0px] [--cds-assistant-message-text-stop:0px]";

export interface ThinkingStepProps
{
	text: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** The block is still streaming: the row is busy and opens below, never in place. */
	live?: boolean;
	/** The row's tooltip (local: how long the model thought). */
	title?: string | undefined;
	/** The "Thinking actions" toolbar's buttons; without them the body has no actions scope (upstream `HS`). */
	actions?: ReactNode;
}

/**
 * A thinking block as upstream claude.ai/code draws it in the Thinking and Verbose views: one step row labelled
 * with the thinking's summary line. A settled block with a summary opens in place, its markdown body replacing
 * the label inside the row; a live block, or one with no content line ("Thinking…"), opens below its row.
 */
export function ThinkingStep({text, open, onOpenChange, live = false, title, actions}: ThinkingStepProps)
{
	const id = useId();
	const restInk = useRestInk();
	const {rootRef} = useStepCollapseFocusReturn(open);
	const label = thinkingStepLabel(text);
	const inPlace = !live && thinkingSummary(text) !== undefined;
	// Upstream drops the stop only for a settled row with a body and no meta: an in-place thinking step.
	const shownLabel = inPlace ? dropTrailingFullStop(label) : label;
	const openInPlace = inPlace && open;
	const labelId = `${id}-label`;
	const busyId = `${id}-busy`;
	const labelledBy = live ? `${labelId} ${busyId}` : labelId;
	const stretched = !openInPlace;
	// Upstream `KH()`: hover/focus ink only when the rest ink is muted; under fizzy color it is already secondary.
	const mutedRest = restInk !== "text-secondary";
	const {rowProps} = useOpenTextRow(
		{
			active: openInPlace,
			close: () =>
			{
				onOpenChange(false);
			},
		},
	);

	const labelText = live ? (
		<ShimmerText variant="secondary" dir="auto" className={LABEL_CLIP}>
			{label}
		</ShimmerText>
	) : (
		<span dir="auto" className={`${LABEL_CLIP} ${restInk}${mutedRest ? ` ${LABEL_HOVER_INK}` : ""} ${LABEL_ALIGN}`}>
			{shownLabel}
		</span>
	);

	const panel = (
		<BaseCollapsible.Panel
			data-cds-row-panel=""
			className={`${PANEL_CLASS} ${inPlace ? "order-first min-w-0 flex-1" : "ps-[var(--cds-assistant-message-text-inset,0px)]"}`}
		>
			<div
				{...(actions === undefined
					? {}
					:
						{
							"data-cds-actions-scope": "",
						})}
				className={`${SCOPE_BASE}${inPlace ? "" : " pt-xs"} ${SCOPE_RESET}`}
			>
				<div className="min-w-0 flex-1" data-prose-size="inherit">
					<ProseMarkdown markdown={text} />
				</div>
				{actions !== undefined && (
					<div className="flex h-[1lh] shrink-0 items-center">
						<StepActions label="Thinking actions">{actions}</StepActions>
					</div>
				)}
			</div>
		</BaseCollapsible.Panel>
	);

	return (
		<BaseCollapsible.Root
			ref={rootRef}
			open={open}
			onOpenChange={onOpenChange}
			data-cds="TurnStatusStep"
			data-state={live ? "busy" : "done"}
			className="flex w-full min-w-0 flex-col [--cds-text-wrap-style:auto]"
		>
			<div
				data-cds-row=""
				{...rowProps}
				{...(openInPlace
					? {}
					:
						{
							"data-cds-row-title": shownLabel,
							"data-cds-row-title-when-cut": "label",
						})}
				{...(title === undefined
					? {}
					:
						{
							title,
						})}
				className={`${ROW_CLASS} ${openInPlace ? "items-start" : "items-center"} relative isolate rounded${openInPlace ? "" : " select-none"}`}
				style={TURN_STATUS_ROW_STYLE}
			>
				<span
					id={`${id}-text`}
					className={openInPlace ? "min-w-0 gap-xs items-start hidden" : "flex min-w-0 gap-xs items-center"}
				>
					<MorphSlot
						id={labelId}
						swapKey={turnStatusSwapKey(live ? "busy" : "done", label)}
						className="min-w-0 max-w-full"
					>
						{labelText}
					</MorphSlot>
				</span>
				{live && (
					<span id={busyId} className="sr-only">
						running
					</span>
				)}
				<BaseCollapsible.Trigger
					data-cds-row-toggle=""
					{...(stretched
						?
							{
								"data-cds-row-toggle-stretched": "",
							}
						: {})}
					aria-owns={labelledBy}
					aria-labelledby={labelledBy}
					className={`${stretched ? TOGGLE_STRETCHED : TOGGLE_UNSTRETCHED}${inPlace ? " order-last" : ""}`}
				>
					<span
						aria-hidden="true"
						className={`inline-flex h-[1lh] items-center justify-center ${open || !mutedRest ? "text-secondary" : `${restInk} ${CARET_HOVER_INK}`}`}
					>
						<DisclosureCaret open={open} customSize={12} />
					</span>
				</BaseCollapsible.Trigger>
				{inPlace && panel}
			</div>
			{!inPlace && panel}
		</BaseCollapsible.Root>
	);
}

/**
 * Local-only: a turn whose thinking the CLI withheld (`thinkingDisplay: "omitted"`). Upstream draws nothing for
 * empty thinking; locally it is a label-only step reading "Thinking hidden", with no toggle and no body, the
 * duration as the row's tooltip like a settled thinking step.
 */
export function OmittedThinkingStep({title}: {title?: string | undefined})
{
	const id = useId();
	const restInk = useRestInk();
	return (
		<div data-cds="TurnStatusStep" data-state="done" className="flex w-full min-w-0 flex-col">
			<div
				data-cds-row=""
				{...(title === undefined
					? {}
					:
						{
							title,
						})}
				className={`${ROW_CLASS} items-center relative isolate rounded select-none`}
				style={TURN_STATUS_ROW_STYLE}
			>
				<span id={`${id}-text`} className="flex min-w-0 gap-xs items-center">
					<span id={`${id}-label`} className="min-w-0 max-w-full">
						<span dir="auto" className={`${LABEL_CLIP} ${restInk}`}>
							Thinking hidden
						</span>
					</span>
				</span>
			</div>
		</div>
	);
}
