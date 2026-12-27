import type {ReactNode, Ref} from "react";
import {WIDE_TITLE_ROW} from "../lib/wide-title-row";
import {CHAT_LIST_COLUMN_CLASS} from "../lib/transcript-width";
import {SESSION_TILE_CLASS} from "./dock-tokens";
import {ORIGIN_SLOT_CLASS, SESSION_LIFTED_HEADER_CLASS, TITLE_PREVIEW_CLASS} from "./titlebar-classes";
import {Icon} from "./ui/icon";

const BAR_CLASS = "motion-safe:animate-pulse bg-fill-ghost-hover";

/**
 * The loaded titlebar's insets and control height, so its icon and title do not move when the session loads. From sm
 * the titlebar is lifted into the wide title row, whose px-2 the side margins stand in for. The negative end margin
 * keeps the flow height at 24px, so the transcript bars' offset does not depend on the density.
 */
const HEADER_CLASS = `flex items-center sm:mx-2 pt-[var(--cds-toolbar-pad-block,0.25rem)] mb-[calc(1.5rem-var(--cds-h-control)-var(--cds-toolbar-pad-block,0.25rem))] ${SESSION_LIFTED_HEADER_CLASS} pe-[var(--session-header-end)]`;

/** Upstream's paragraph bars, as widths of the column's 760px text area: three groups on a 20px pitch. */
const PARAGRAPH_WIDTHS = [
	["w-[95%]", "w-[99%]", "w-[91%]", "w-[57%]"],
	["w-[99%]", "w-[93%]", "w-[41%]"],
	["w-[96%]", "w-[89%]", "w-[65%]"],
];

/** Upstream's `Lp` status: the loading frame's only announcement. */
export function LoadingStatus()
{
	return (
		<span role="status" className="sr-only">
			Loading
		</span>
	);
}

/**
 * Fills the session route's tile shell with the loaded page's own boxes: the tiles viewport, which takes the shell's
 * inset away, then the chat slot with the line shell's 8px foot, then the chat tile. `footer` docks under the skeleton.
 *
 * Upstream's pending session on an in-app switch: an 18px dot and title bar in
 * the header slot, then a right-aligned user bubble and three paragraphs of 8px
 * bars in the transcript list column (upstream `wD` wraps them in `jw`), inset
 * by the same scrollbar gutters and 1rem list inset as the transcript that
 * replaces it. A title the session list already knows takes the bar's place, and
 * the device glyph the dot's, where the loaded titlebar draws both.
 * `rail` docks over the transcript's end below the title row, where the loaded rail does, and the bars re-centre beside it.
 * The skeleton, not the footer, is hidden from assistive tech, as upstream's frame is; a status before it says "Loading".
 */
export function SessionSkeleton({
	title,
	footer,
	rail = null,
	tileRef,
	tiles,
}: {
	title?: string | undefined;
	footer?: ReactNode;
	/** The docked session rail's column, or null while it doesn't dock. */
	rail?: ReactNode;
	/** The tile root, which the session rail measures to decide whether it fits. */
	tileRef?: Ref<HTMLDivElement>;
	/** Lays the chat slot out among the session's saved panes; without it the chat fills the viewport. */
	tiles?: (chat: ReactNode) => ReactNode;
})
{
	const chat = (
		<div data-tile-slot="chat" className="@container/tile-slot h-full sm:bg-page sm:pb-2">
			<div
				ref={tileRef}
				data-session-tile=""
				className={`${SESSION_TILE_CLASS} relative`}
				{...(rail === null
					? {}
					:
						{
							"data-session-rail-docked": "",
						})}
			>
				<div className="min-h-0 flex-1 overflow-hidden">
					<LoadingStatus />
					{/* Upstream's whole loading frame (`Lp`) is aria-hidden, its ghost header a role-less Toolbar under it. */}
					<div data-testid="session-skeleton" aria-hidden="true">
						<div data-skeleton-header="" className={HEADER_CLASS}>
							<span className={ORIGIN_SLOT_CLASS}>
								{title === undefined ? (
									<span className={`size-[18px] rounded-full ${BAR_CLASS}`} />
								) : (
									<Icon name="Laptop" size="md" className="text-primary" />
								)}
							</span>
							{title === undefined ? (
								<div className="h-[18px] w-[190px] motion-safe:animate-pulse rounded bg-fill-ghost-hover" />
							) : (
								<span data-skeleton-title="" className={`${TITLE_PREVIEW_CLASS} min-w-0`}>
									{title}
								</span>
							)}
						</div>
						<div className="overflow-y-auto [scrollbar-gutter:stable_both-edges]">
							<div className={`${CHAT_LIST_COLUMN_CLASS} mt-[65px] flex flex-col`}>
								<div
									data-skeleton-bubble=""
									className={`h-8 w-[288px] max-w-full self-end rounded-r7 ${BAR_CLASS}`}
								/>
								<div className="mt-[47px] flex flex-col gap-[22px] px-2">
									{PARAGRAPH_WIDTHS.map((widths, group) => (
										<div key={group} data-skeleton-paragraph="" className="flex flex-col gap-3">
											{widths.map((width) => (
												<div key={width} className={`h-2 ${width} rounded ${BAR_CLASS}`} />
											))}
										</div>
									))}
								</div>
							</div>
						</div>
					</div>
				</div>
				{footer}
				{rail !== null && (
					// The loaded transcript region's box: below the wide title row, over the chat slot's 8px foot.
					<div
						data-under-wide-title-row={WIDE_TITLE_ROW}
						className="absolute inset-x-0 top-[var(--wide-title-row-h,0px)] bottom-0 sm:[--tiles-padding:8px]"
					>
						{rail}
					</div>
				)}
			</div>
		</div>
	);
	return (
		<div
			data-tiles-viewport=""
			data-page-loading=""
			data-route-skeleton=""
			data-variant="session"
			className="h-full"
		>
			{tiles === undefined ? chat : tiles(chat)}
		</div>
	);
}
