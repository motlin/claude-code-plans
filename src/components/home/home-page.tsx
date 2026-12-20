import {type ReactNode, useLayoutEffect, useRef} from "react";
import {ScrollFade} from "../ui/scroll-fade";
import {HOME_COLUMN} from "./home-column";

/**
 * Upstream's bare /code `epitaxy-titlebar`: a toolbar-tall row (h-control plus the toolbar's block pad and hairline,
 * 45px comfortable) padded 8px at the start, whose "New session" h1 (the draft title in shared-41 `Eu`, less the
 * desktop-only `draggable`) sits min(pad-md, 9px) further in, after the sidebar toggle's clearance on a phone or
 * collapsed desktop.
 */
export function HomeTitlebar()
{
	return (
		<header className="flex shrink-0 items-center min-h-[calc(var(--cds-h-control)+2*var(--cds-toolbar-pad-block,0.25rem)+var(--cds-toolbar-line,0px))] pb-[var(--cds-toolbar-line,0px)] ps-[calc(var(--tile-title-start,0px)+0.5rem)] pe-12">
			<h1 className="truncate ps-[min(var(--cds-pad-md),9px)] text-body font-medium font-control text-muted-as-secondary">
				New session
			</h1>
		</header>
	);
}

/**
 * Upstream's /code landing shell: the "New session" titlebar, then a ScrollFade body and a bottom
 * dock in an 840px centered column with 32px/40px gutters (16px/24px once the tile is ≤560px).
 */
export function HomePage({
	children,
	dock,
}: Readonly<
{
	children?: ReactNode;
	dock?: ReactNode;
}>)
{
	const bodyRef = useRef<HTMLDivElement>(null);
	useLandingOverflows(bodyRef);
	return (
		<div className="@container/tile-slot flex h-full min-h-0 flex-col">
			<HomeTitlebar />
			<div className={`flex min-h-0 flex-1 flex-col ${HOME_COLUMN}`}>
				<ScrollFade
					ref={bodyRef}
					data-home-body
					data-scroll-restoration-id="main"
					className="min-h-0 flex-1 overflow-x-hidden u-hidden-scrollbar scroll-py-(--scroll-fade-size) data-[landing-overflows]:scroll-fade-y"
				>
					{children}
				</ScrollFade>
			</div>
			{dock === undefined ? null : <div className={`shrink-0 ${HOME_COLUMN}`}>{dock}</div>}
		</div>
	);
}

/**
 * Upstream's landing column (`qw`, attribute `oB`): `data-landing-overflows` while the column is taller than
 * its viewport, so `scroll-fade-y` (and its mask) applies only then. The `+ 1` and the ResizeObserver match
 * upstream's code-view setter (`scrollHeight > clientHeight + 1`).
 */
function useLandingOverflows(
	ref: Readonly<
	{
		current: HTMLDivElement | null;
	}>,
)
{
	useLayoutEffect(() =>
	{
		const element = ref.current;
		if (element === null || typeof ResizeObserver === "undefined") return undefined;
		const sync = () =>
		{
			element.toggleAttribute("data-landing-overflows", element.scrollHeight > element.clientHeight + 1);
		};
		sync();
		const observer = new ResizeObserver(sync);
		observer.observe(element);
		// The content sits between ScrollFade's top and bottom strips.
		const content = [...element.children].find((child) => !child.hasAttribute("data-scroll-fade"));
		if (content !== undefined) observer.observe(content);
		return () =>
		{
			observer.disconnect();
		};
	}, [ref]);
}
