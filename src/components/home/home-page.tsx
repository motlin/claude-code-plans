import {type ReactNode, useLayoutEffect, useRef} from "react";
import {QUIET_START_COLUMN} from "./home-column";

/**
 * Upstream's bare /code `epitaxy-titlebar`: a toolbar-tall row (h-control plus the toolbar's block pad and hairline,
 * 45px comfortable) padded 8px at the start, whose "New session" h1 (the draft title in shared-41 `Eu`, less the
 * desktop-only `draggable`) sits min(pad-md, 9px) further in, after the sidebar toggle's clearance on a phone or
 * collapsed desktop.
 */
function HomeTitlebar()
{
	return (
		<header className="flex shrink-0 items-center min-h-[calc(var(--cds-h-control)+2*var(--cds-toolbar-pad-block,0.25rem)+var(--cds-toolbar-line,0px))] pb-[var(--cds-toolbar-line,0px)] ps-[calc(var(--tile-title-start,0px)+0.5rem)] pe-12">
			<h1 className="truncate ps-[min(var(--cds-pad-md),9px)] text-body font-control-regular text-muted-as-secondary">
				New session
			</h1>
		</header>
	);
}

/**
 * Upstream's quiet-start head: its flex basis puts the composer's top about 28–32vh down (less on a short window), it
 * shrinks first when room runs out, and it never drops under 1.75rem.
 */
const QUIET_START_HEAD_CLASS =
	"relative flex min-h-7 shrink basis-(--quiet-start-head) flex-col [--quiet-start-top:max(clamp(28vh,(100vh-899px)*999,32vh)+0.56875rem,min(12rem,100vh-17rem))] [--quiet-start-head:calc(min(var(--quiet-start-top),max(3rem,100svh-25.5rem))+2.25rem+clamp(1.5rem,1.15rem+1vw,2rem)*1.2)]";

/** Upstream's quiet-start foot: takes the room left under the composer and clips its rows, except on a short window. */
const QUIET_START_FOOT_CLASS =
	"relative min-h-0 w-full grow basis-0 overflow-y-clip [container:code-foot_/_size] vh-max-420:overflow-y-visible vh-max-420:[container:none]";

/**
 * Upstream's bare /code quiet start: the "New session" titlebar over one scroller holding the head (the greeting,
 * bottom-aligned), the composer, then the foot (the quiet-start rows, 28px under the composer's env row), each in the
 * 41rem quiet-start column.
 */
export function HomePage({
	greeting,
	dock,
	children,
	testId,
}: Readonly<
{
	greeting?: ReactNode;
	dock?: ReactNode;
	children?: ReactNode;
	testId?: string;
}>)
{
	const bodyRef = useRef<HTMLDivElement>(null);
	useLandingOverflows(bodyRef);
	return (
		<div data-testid={testId} className="@container/tile-slot flex h-full min-h-0 flex-col">
			<HomeTitlebar />
			<div
				ref={bodyRef}
				data-home-body
				data-scroll-restoration-id="main"
				className="relative flex min-h-0 flex-1 flex-col pb-0.75 md:-mb-0.75 overflow-x-hidden overflow-y-auto u-hidden-scrollbar data-[landing-overflows]:scroll-fade-y"
			>
				<div data-quiet-start-head="" className={QUIET_START_HEAD_CLASS}>
					<div className={`min-h-0 flex-1 ${QUIET_START_COLUMN}`}>{greeting}</div>
				</div>
				{dock === undefined ? null : <div className={`shrink-0 ${QUIET_START_COLUMN}`}>{dock}</div>}
				<div data-quiet-start-foot="" className={QUIET_START_FOOT_CLASS}>
					<div className={QUIET_START_COLUMN}>
						<div className="flex flex-col pt-7 vh-max-420:py-1">{children}</div>
					</div>
				</div>
			</div>
		</div>
	);
}

/**
 * Upstream's quiet-start greeting seat (`data-quiet-greeting`): centred and bottom-aligned in the head 24px over the
 * composer, in the voice face, hidden once the head is 6.4rem tall or less.
 */
export function QuietGreetingFrame({
	children,
}: Readonly<
{
	children: ReactNode;
}>)
{
	return (
		<div data-quiet-greeting="" className="h-full [container:code-head_/_size]">
			<div className="flex h-full flex-col justify-end pb-[max(1.5rem,1.4*var(--bar-line-height,0px))] [@container_code-head_(max-height:6.4rem)]:hidden">
				<div className="flex min-h-0 flex-wrap content-start justify-center gap-y-9">
					<div className="mx-24 max-w-full shrink-0">
						<div data-greeting-seat="" className="flex w-full items-end justify-center">
							<div
								data-greeting-line=""
								className="text-primary text-balance text-center wrap-anywhere font-voice font-[360] text-[clamp(1.5rem,1.15rem+1vw,2rem)] leading-[1.2] dark:[font-variation-settings:'wght'_320]"
							>
								{children}
							</div>
						</div>
					</div>
				</div>
			</div>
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
		for (const child of element.children) observer.observe(child);
		return () =>
		{
			observer.disconnect();
		};
	}, [ref]);
}
