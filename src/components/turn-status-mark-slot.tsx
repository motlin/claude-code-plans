import {useEffect, useEffectEvent, useRef, type ReactNode} from "react";
import {isMotionReduced} from "../lib/reduced-motion";

/** Upstream `gW`: the mark slot's leave easing. */
const MARK_LEAVE_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Upstream `kI`: mark plus gap is always 20 + 12px, so the margin takes up what gap-xs leaves. */
const MARK_SLOT_CLASS =
	"relative flex h-[1lh] shrink-0 items-center justify-center w-[20px] me-[calc(12px_-_var(--cds-gap-xs))]";

const MARK_CENTER_CLASS =
	"absolute top-1/2 left-1/2 flex size-icon -translate-x-1/2 -translate-y-1/2 items-center justify-center motion-reduce:transition-none opacity-100";

/** Upstream `zG`'s motion: `leaving` slides the slot out, then `onLeft` unmounts it. */
export type MarkSlotMotion = "busy" | "leaving";

/**
 * Upstream shared-frame `zG`: a TurnStatus row's leading 20px mark slot. When the row stops being
 * marked the slot drops out of flow at once (a negative end margin cancels its width and the row gap),
 * then FLIPs: the mark slides and scales out while the row's other children slide back from where they
 * stood, over 400ms; under reduced motion it leaves at once.
 */
export function TurnStatusMarkSlot({
	motion,
	onLeft,
	children,
}: Readonly<
{
	motion: MarkSlotMotion;
	onLeft?: () => void;
	children: ReactNode;
}>)
{
	const ref = useRef<HTMLSpanElement>(null);
	const left = useEffectEvent(() => onLeft?.());
	const leaving = motion === "leaving";
	useEffect(() =>
	{
		const el = ref.current;
		if (!leaving || el === null || typeof el.animate !== "function" || isMotionReduced(el.ownerDocument))
		{
			if (leaving) left();
			return undefined;
		}
		const view = el.ownerDocument.defaultView ?? window;
		const row = el.parentElement;
		const rowStyle = row ? view.getComputedStyle(row) : undefined;
		const gap = Number.parseFloat(rowStyle?.columnGap ?? "") || 0;
		const end = Number.parseFloat(view.getComputedStyle(el).marginInlineEnd) || 0;
		const width = el.getBoundingClientRect().width;
		const sign = rowStyle?.direction === "rtl" ? -1 : 1;
		const shift = (width + end + gap) * sign;
		const siblings = row
			? [...row.children].filter(
					(child): child is HTMLElement =>
						child !== el && child instanceof view.HTMLElement && !child.classList.contains("sr-only"),
				)
			: [];
		const animations: Animation[] = [];
		let cancelled = false;
		queueMicrotask(() =>
		{
			if (cancelled) return;
			el.style.marginInlineEnd = `${-(width + gap)}px`;
			const slide = el.animate(
				[
					{
						offset: 0,
						opacity: 1,
						transform: "translateX(0px) scale(1)",
					},
					{
						offset: 0.6,
						opacity: 1,
					},
					{
						offset: 1,
						opacity: 0,
						transform: `translateX(${-10 * sign}px) scale(0)`,
					},
				],
				{
					duration: 400,
					easing: MARK_LEAVE_EASING,
					fill: "forwards",
				},
			);
			animations.push(slide);
			for (const sibling of siblings)
			{
				animations.push(
					sibling.animate(
						[
							{
								transform: `translateX(${shift}px)`,
							},
							{
								transform: "translateX(0px)",
							},
						],
						{
							duration: 400,
							easing: MARK_LEAVE_EASING,
						},
					),
				);
			}
			slide.finished.then(
				() => left(),
				() => {},
			);
		});
		return () =>
		{
			cancelled = true;
			for (const animation of animations) animation.cancel();
			el.style.marginInlineEnd = "";
		};
	}, [leaving]);
	return (
		<span ref={ref} aria-hidden="true" data-cds-row-mark="" className={MARK_SLOT_CLASS}>
			<span className={MARK_CENTER_CLASS}>{children}</span>
		</span>
	);
}
