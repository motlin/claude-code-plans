import {CHAT_LIST_COLUMN_CLASS} from "../lib/transcript-width";
import {ORIGIN_SLOT_CLASS, sessionLiftedHeaderClass, TITLE_PREVIEW_CLASS} from "./titlebar-classes";
import {Icon} from "./ui/icon";

const BAR_CLASS = "animate-pulse bg-fill-ghost-hover";

const PLACEHOLDER_HEADER_CLASS = "flex items-center gap-[7px] px-[7px] pt-[6px]";

/**
 * The loaded titlebar's offset and control height, so its icon and title do not move when the session loads. The
 * negative end margin keeps the flow height at the placeholder header's 24px, so the transcript bars stay put too.
 */
const TITLED_HEADER_CLASS = `flex items-center pt-[var(--cds-toolbar-pad-block,0.25rem)] mb-[calc(1.5rem-var(--cds-h-control)-var(--cds-toolbar-pad-block,0.25rem))] ${sessionLiftedHeaderClass(false)}`;

/** Upstream's paragraph bars, as widths of the column's 760px text area: three groups on a 20px pitch. */
const PARAGRAPH_WIDTHS = [
	["w-[95%]", "w-[99%]", "w-[91%]", "w-[57%]"],
	["w-[99%]", "w-[93%]", "w-[41%]"],
	["w-[96%]", "w-[89%]", "w-[65%]"],
];

/**
 * Upstream's pending session on an in-app switch: an 18px dot and title bar in
 * the header slot, then a right-aligned user bubble and three paragraphs of 8px
 * bars in the transcript list column (upstream `wD` wraps them in `jw`), inset
 * by the same scrollbar gutters and 1rem list inset as the transcript that
 * replaces it. A title the session list already knows takes
 * the bar's place, beside the device glyph, where the loaded titlebar draws both.
 * Hidden from assistive tech, as upstream's frame is.
 */
export function SessionSkeleton({
	title,
}:
{
	title?: string | undefined;
} = {})
{
	return (
		/* Upstream's whole loading frame (`Lp`) is aria-hidden, its ghost header a role-less Toolbar under it. */
		<div data-testid="session-skeleton" aria-hidden="true">
			<div
				data-skeleton-header=""
				className={title === undefined ? PLACEHOLDER_HEADER_CLASS : TITLED_HEADER_CLASS}
			>
				{title === undefined ? (
					<>
						<div className={`size-[18px] shrink-0 rounded-full ${BAR_CLASS}`} />
						<div className="h-[18px] w-[190px] animate-pulse rounded bg-fill-ghost-hover" />
					</>
				) : (
					<>
						<span className={ORIGIN_SLOT_CLASS}>
							<Icon name="Laptop" size="md" className="text-primary" />
						</span>
						<span data-skeleton-title="" className={`${TITLE_PREVIEW_CLASS} min-w-0`}>
							{title}
						</span>
					</>
				)}
			</div>
			<div className="overflow-y-auto [scrollbar-gutter:stable_both-edges]">
				<div className={`${CHAT_LIST_COLUMN_CLASS} mt-[56px] flex flex-col`}>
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
	);
}
