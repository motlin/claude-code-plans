import type {KeyboardEvent, ReactNode} from "react";
import {Icon} from "../ui/icon";

/**
 * Upstream's xs cds Card: a CardLink inside paints the fill-card after-layer (3.5% ink), fill-card-hover on hover,
 * neutral-hover while pressed and the focus ring; its card ring is a zero-width flat edge, so none is drawn. Upstream's
 * transcript root zeroes --chat-card-bump, so the wrapper keeps its 6px margin only outside it.
 */
const CARD_CLASS =
	"group/card relative isolate flex flex-col rounded-card-xs after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] has-[[data-cds=CardLink]:focus-visible]:after:shadow-focus has-[[data-cds=CardLink]:active]:after:bg-neutral-hover has-[[data-cds=CardLink]]:after:bg-fill-card has-[[data-cds=CardLink]]:not-has-[[data-cds=CardLink]:active]:hover:after:bg-fill-card-hover self-start min-w-[min(100%,318px)] max-w-[min(100%,318px)] text-start";

const CARD_FILL_CLASS = "cds-card-fill pointer-events-none absolute inset-0 -z-[1] m-0 rounded-[inherit]";

/** Upstream `p-lg`: the xs pad-lg, 12px in the comfortable transcript (10px compact). */
const CARD_BODY_CLASS = "cds-card-body flex min-h-0 flex-1 flex-col self-stretch rounded-[inherit] p-lg";

/** Upstream gets the pointer from cds [role=button] base styles; the local span needs cursor-pointer. */
const CARD_LINK_CLASS =
	"cds-reset outline-none after:absolute after:inset-0 after:rounded-card after:contain-paint after:content-[''] cursor-pointer";

export const TASK_CARD_ICON_CLASS = "shrink-0 self-center text-muted-as-secondary";

/**
 * Upstream's 318px transcript card: an xs Card whose CardLink span (role=button) click, Enter and Space activate, its
 * row ending in a chevron.
 */
export function TaskCardShell({
	ariaLabel,
	navigates = false,
	onOpen,
	children,
	footer,
}: {
	/** The link's name, when its content does not already read as one. */
	ariaLabel?: string | undefined;
	/** The card opens a pane, as a transcript step that navigates does. */
	navigates?: boolean;
	onOpen: () => void;
	/** The row's icon and label, before the chevron. */
	children: ReactNode;
	/** Drawn below the card. */
	footer?: ReactNode;
})
{
	const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) =>
	{
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		onOpen();
	};
	return (
		<div className="flex flex-col w-full my-[var(--chat-card-bump,6px)]">
			<div data-cds="Card" data-size="xs" className={CARD_CLASS}>
				<span aria-hidden="true" className={CARD_FILL_CLASS} />
				<div data-cds-card-body="" className={CARD_BODY_CLASS}>
					<span
						data-cds="CardLink"
						role="button"
						tabIndex={0}
						aria-label={ariaLabel}
						data-transcript-step-navigates={navigates ? "" : undefined}
						onClick={onOpen}
						onKeyDown={onKeyDown}
						className={CARD_LINK_CLASS}
					>
						<span className="flex min-w-0 items-center gap-xs">
							{children}
							<span className={TASK_CARD_ICON_CLASS}>
								<Icon name="CaretRight" size="sm" />
							</span>
						</span>
					</span>
				</div>
			</div>
			{footer}
		</div>
	);
}
