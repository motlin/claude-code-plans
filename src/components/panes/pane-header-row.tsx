import {type ReactNode, type Ref, type RefObject, useContext} from "react";

import {PaneCornersContext} from "./pane-corners-context";
import {UnderTabStripContext} from "./under-tab-strip-context";
import {TITLE_START_CLASS} from "../titlebar-classes";
import {HEADER_CONTROL_TARGETS, suppressesNativeMenu} from "../../lib/native-context-menu";
import {TOOLBAR_ROVING_OPTIONS, useRovingToolbar} from "../../lib/use-roving-toolbar";

/**
 * Upstream's pane frame toolbar (`Hn`'s header, shared-38 `ve`): the cds Toolbar padded by the toolbar tokens, so the
 * row is pad + control + pad + strip tall (45px comfortable on a fine pointer, 33px at the default density).
 */
const PANE_HEADER_TOOLBAR_CLASS =
	"flex shrink-0 items-center gap-xs px-[var(--cds-toolbar-pad-block)] pt-[var(--cds-toolbar-pad-block,0.5rem)] pb-[calc(var(--cds-toolbar-pad-block,0.5rem)+var(--cds-toolbar-strip,0px))] outline-none";

/**
 * Upstream's second header row: a bottom line that stays transparent until the row carries or contains
 * `data-second-header-line`.
 */
const PANE_SECOND_ROW_CLASS =
	"relative shrink-0 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b after:content-[''] after:border-transparent forced-colors:after:border-[color:CanvasText] data-[second-header-line]:after:border-[color:var(--color-border-line-muted)] has-data-[second-header-line]:after:border-[color:var(--color-border-line-muted)]";

/** Upstream's pane Close control hook class (`epitaxy-pane-close-control`), which other upstream rules key off. */
export const PANE_CLOSE_CONTROL_CLASS = "epitaxy-pane-close-control";

/** Upstream `LV`: a plain string title (`plan`, `tasks`, `subagent` and the other kinds that take no name step). */
export const PANE_PLAIN_TITLE_CLASS =
	"block min-w-0 truncate px-1 text-body font-control-regular text-primary select-none";

/**
 * Upstream `sP`: the title row of a button-led pane (`diff`, `artifact`), stepped in 4px unless a ghost button leads it.
 * `--pane-title-step` tells a plain title in the row how much of that step to take back.
 */
export const PANE_BUTTON_TITLE_ROW_CLASS =
	"relative z-[1] flex min-w-0 items-center gap-1 ps-[4px] has-[>[data-cds-ghost]:nth-child(1_of_:not([data-base-ui-focus-guard]))]:ps-0 has-[>[data-cds-ghost]:nth-child(1_of_:not([data-base-ui-focus-guard]))]:[--pane-title-step:0px]";

/**
 * Upstream's name step (`titleTakesNameStep`: `file`, `terminal`, `session`): the cds Toolbar.Title in primary ink,
 * inset by `ms-pad-sm`.
 */
export function PaneNameTitle({children}: {children: ReactNode})
{
	return (
		<div className="min-w-0 ms-pad-sm">
			<span
				data-pane-title
				className="block min-w-0 truncate px-1 text-body font-control text-primary select-none"
			>
				{children}
			</span>
		</div>
	);
}

/** Opens a header row's menu at a point; a ref to it is null while the menu has nothing to offer. */
export interface BlankMenuHandle
{
	openAt: (x: number, y: number) => void;
}

/** One pane frame toolbar: a lead (the title, or row 2's lead) and the `data-pane-actions` cluster. */
function PaneToolbar({label, lead, actions}: {label: string; lead: ReactNode; actions: ReactNode})
{
	const roving = useRovingToolbar(TOOLBAR_ROVING_OPTIONS);
	return (
		// oxlint-disable-next-line jsx-a11y/interactive-supports-focus -- upstream's root has no tabindex; the roving hook keeps one item at 0 and adds 0 to the root only while focus parks on it
		<div
			ref={roving.ref}
			role="toolbar"
			aria-label={`${label} controls`}
			data-cds="Toolbar"
			onFocus={roving.onFocus}
			onKeyDown={roving.onKeyDown}
			className={PANE_HEADER_TOOLBAR_CLASS}
		>
			<div className="flex min-w-0 flex-1 items-center gap-1 self-stretch">
				<div className="flex min-h-[var(--cds-h-control)] min-w-0 flex-1 items-center gap-1">{lead}</div>
			</div>
			<div data-pane-actions="" className="relative z-[2] flex shrink-0 empty:hidden">
				<div className="relative z-[1] flex shrink-0 items-center gap-[calc(0.25rem*var(--cds-rem-scale,1))] draggable-none">
					{actions}
				</div>
			</div>
		</div>
	);
}

/**
 * Upstream's pane header line: `div[data-pane-corner-row]` holding the `role=toolbar` "<title> controls" (a title area
 * and the `data-pane-actions` cluster) with the Move handle beside the toolbar.
 *
 * With a `secondRowLead`, upstream's two-row header: the pane's `actions` move to a second
 * `div[role=presentation]` toolbar after that lead, and row 1 keeps only the tile `controls`
 * (upstream `Hn`'s `!(J && u !== void 0) && X`).
 */
export function PaneHeaderRow({
	label,
	title,
	actions,
	controls,
	secondRowLead,
	moveHandle,
	rowRef,
	rowAttributes,
	blankMenuRef,
}: {
	/** The pane's name; the toolbar is labelled "<label> controls". */
	label: string;
	/** Row 1's lead; undefined drops row 1, for a two-row pane whose row 1 is the side panel's strip. */
	title: ReactNode;
	/** The pane's own actions; in row 2 when there is a `secondRowLead`. */
	actions: ReactNode;
	/** The tile controls (Expand, Close), always last in row 1. */
	controls?: ReactNode;
	/** Row 2's lead, inside upstream's lead box: `ms-2.25` under the side panel's tab strip, else `ms-pad-md`. */
	secondRowLead?: ReactNode;
	moveHandle: ReactNode;
	rowRef?: Ref<HTMLDivElement>;
	/** Pane-specific hooks on the corner row, such as `data-files-header`. */
	rowAttributes?: Readonly<Record<`data-${string}`, string>>;
	/** The menu a right-click on the corner row's blank space opens at the pointer. */
	blankMenuRef?: RefObject<BlankMenuHandle | null>;
})
{
	const twoRows = secondRowLead !== undefined;
	const {topLeft, topRight, clearsToggle} = useContext(PaneCornersContext);
	const underTabStrip = useContext(UnderTabStripContext);
	return (
		<>
			{title !== undefined && (
				<div
					ref={rowRef}
					data-pane-corner-row=""
					{...(topLeft
						?
							{
								"data-top-left": "true",
							}
						: {})}
					{...(topRight
						?
							{
								"data-top-right": "true",
							}
						: {})}
					{...rowAttributes}
					onContextMenu={(event) =>
					{
						const menu = blankMenuRef?.current;
						if (!menu || !suppressesNativeMenu(event, event.currentTarget)) return;
						if (event.target instanceof Element && event.target.closest(HEADER_CONTROL_TARGETS) === null)
						{
							event.preventDefault();
							menu.openAt(event.clientX, event.clientY);
						}
					}}
					// Upstream insets the top-left corner row itself (`[data-top-left]`); a header under the strip is below the button.
					className={`relative shrink-0${clearsToggle && !underTabStrip ? ` ${TITLE_START_CLASS}` : ""}`}
				>
					<PaneToolbar
						label={label}
						lead={<div className="z-[1] flex min-w-0 flex-1 items-center draggable-none">{title}</div>}
						actions={
							<>
								{!twoRows && actions}
								{controls}
							</>
						}
					/>
					{moveHandle}
				</div>
			)}
			{twoRows && (
				<div role="presentation" className={PANE_SECOND_ROW_CLASS}>
					<PaneToolbar
						label={label}
						lead={
							<div
								className={`flex min-w-0 flex-1 items-center ${underTabStrip ? "ms-2.25" : "ms-pad-md"}`}
							>
								{secondRowLead}
							</div>
						}
						actions={actions}
					/>
				</div>
			)}
		</>
	);
}
