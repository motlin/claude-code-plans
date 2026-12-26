import type {ReactNode} from "react";

/** Upstream's `gu`: one row's height. */
const ROW_HEIGHT = "max(var(--cds-h-control), var(--cds-leading-body))";

export interface MenuBodySlots
{
	/** Pinned above the scroller in the gutter, so it never scrolls away. */
	header?: ReactNode;
	/** Pinned below the scroller, clear of its edge fade. */
	footer?: ReactNode;
}

interface MenuBodyProps extends MenuBodySlots
{
	children: ReactNode;
	/** The scroller's classes when it is the whole body. */
	plainScrollerClass: string;
	/** The scroller's classes between a pinned header and footer. */
	framedScrollerClass: string;
	maxVisibleItems?: number | undefined;
	fill?: boolean;
}

/**
 * Upstream's `z0`, the menu body both presentations share: a lone scroller, or one framed by a pinned header (`mg`)
 * and footer (`A_`). The footer's negative margin cancels the scroller's bottom gutter, and a header takes over its
 * top one.
 */
export function MenuBody({
	header,
	footer,
	children,
	plainScrollerClass,
	framedScrollerClass,
	maxVisibleItems,
	fill = false,
}: MenuBodyProps)
{
	const hasHeader = header !== undefined;
	const framed = hasHeader || footer !== undefined;
	const gutters = hasHeader ? "var(--cds-menu-gutter, 0.25rem) + 0.25rem" : "2 * var(--cds-menu-gutter, 0.25rem)";
	const fillClass = fill ? " flex-1" : "";
	const scroller = (
		<div
			data-menu-scroller=""
			data-cds-sheet-scroll=""
			className={
				framed ? `${framedScrollerClass}${hasHeader ? " pt-0" : ""}` : `${plainScrollerClass}${fillClass}`
			}
			style={
				maxVisibleItems === undefined
					? undefined
					:
						{
							maxHeight: `calc(${maxVisibleItems} * ${ROW_HEIGHT} + ${gutters})`,
						}
			}
		>
			{children}
		</div>
	);
	if (!framed) return scroller;
	return (
		<div className={`flex min-h-0 flex-col overflow-hidden rounded-[inherit]${fillClass}`}>
			{hasHeader && <div className="shrink-0 px-1 pt-1">{header}</div>}
			{scroller}
			{footer !== undefined && <div className="-mt-1 shrink-0 px-1 pb-1">{footer}</div>}
		</div>
	);
}
