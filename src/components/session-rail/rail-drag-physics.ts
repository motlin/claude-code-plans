import type {Modifier} from "@dnd-kit/core";

import {isMotionReduced} from "../../lib/reduced-motion";

/** Upstream's rail drag modifier: sections only move up and down. */
export const lockRailDragToVerticalAxis: Modifier = ({transform}) => (
{
	...transform,
	x: 0,
});

/**
 * Upstream's guard for the click that ends a pointer drag: the next click does nothing. A new pointer press,
 * Enter or Space before it disarms the guard, as the click that follows is then a real one.
 */
export function swallowNextClick(view: Window): void
{
	const listeners = new AbortController();
	const options =
	{
		capture: true,
		signal: listeners.signal,
	};
	const disarm = () =>
	{
		listeners.abort();
	};
	view.addEventListener(
		"click",
		(event) =>
		{
			event.preventDefault();
			event.stopPropagation();
			disarm();
		},
		options,
	);
	view.addEventListener("pointerdown", disarm, options);
	view.addEventListener(
		"keydown",
		(event) =>
		{
			if (event.key === "Enter" || event.key === " ") disarm();
		},
		options,
	);
}

/** Upstream's drop animation: slide the moved section from where it was let go into its new slot. */
export function animateRailDrop(element: HTMLElement, dropTop: number): void
{
	if (isMotionReduced()) return;
	const delta = dropTop - element.getBoundingClientRect().top;
	if (Math.abs(delta) < 1) return;
	element.animate(
		[
			{
				transform: `translate3d(0,${delta}px,0)`,
			},
			{
				transform: "translate3d(0,0,0)",
			},
		],
		{
			duration: 200,
			easing: "ease",
		},
	);
}
