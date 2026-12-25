import type {FocusEvent, MouseEvent, PointerEvent, Ref} from "react";

/**
 * The props Tooltip sets on its trigger child: the description and open mark, the trigger mark, its anchor ref, and
 * the hover, focus and click handlers.
 */
export type TooltipTriggerProps<E extends HTMLElement = HTMLElement> =
{
	"aria-describedby"?: string | undefined;
	"data-popup-open"?: string | undefined;
	"data-base-ui-tooltip-trigger"?: string;
	ref?: Ref<E>;
	onPointerEnter?: (event: PointerEvent<E>) => void;
	onPointerMove?: (event: PointerEvent<E>) => void;
	onPointerLeave?: (event: PointerEvent<E>) => void;
	onPointerDown?: (event: PointerEvent<E>) => void;
	onFocus?: (event: FocusEvent<E>) => void;
	onBlur?: (event: FocusEvent<E>) => void;
	onClick?: ((event: MouseEvent<E>) => void) | undefined;
};

/** One ref that sets both the child's own ref (a StackedMeter root's measuring ref) and the trigger's ref. */
export function mergeRefs(own: Ref<HTMLElement> | undefined, trigger: Ref<HTMLElement> | undefined): Ref<HTMLElement>
{
	if (own === undefined || own === null) return trigger ?? null;
	if (trigger === undefined || trigger === null) return own;
	return (element) =>
	{
		const cleanups = [own, trigger].map((ref) => setRef(ref, element));
		return () =>
		{
			for (const cleanup of cleanups) cleanup();
		};
	};
}

/** Sets a ref and returns what detaches it: a ref callback's own cleanup when it has one, otherwise a null set. */
function setRef(ref: Exclude<Ref<HTMLElement>, null>, element: HTMLElement | null): () => void
{
	if (typeof ref === "function")
	{
		const cleanup = ref(element);
		return typeof cleanup === "function"
			? cleanup
			: () =>
				{
					ref(null);
				};
	}
	ref.current = element;
	return () =>
	{
		ref.current = null;
	};
}

/** Runs the child's own handler, then the trigger's. */
function chain<E>(own: ((event: E) => void) | undefined, trigger: ((event: E) => void) | undefined): (event: E) => void
{
	return (event) =>
	{
		own?.(event);
		trigger?.(event);
	};
}

/** The trigger props to clone onto a child, with the child's own handlers run first instead of replaced. The ref is left to `mergeRefs`. */
export function mergeTriggerProps(
	own: TooltipTriggerProps,
	{ref: _ref, ...trigger}: TooltipTriggerProps,
): TooltipTriggerProps
{
	return {
		...trigger,
		onPointerEnter: chain(own.onPointerEnter, trigger.onPointerEnter),
		onPointerMove: chain(own.onPointerMove, trigger.onPointerMove),
		onPointerLeave: chain(own.onPointerLeave, trigger.onPointerLeave),
		onPointerDown: chain(own.onPointerDown, trigger.onPointerDown),
		onFocus: chain(own.onFocus, trigger.onFocus),
		onBlur: chain(own.onBlur, trigger.onBlur),
		onClick: chain(own.onClick, trigger.onClick),
	};
}
