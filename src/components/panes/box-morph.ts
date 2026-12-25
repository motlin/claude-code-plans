import {isMotionReduced} from "../../lib/reduced-motion";

interface BoxShape
{
	width: number;
	height: number;
	radius: number;
	/** The slot's width: when it changes too, the pane was resized, not the box. */
	slotWidth: number | undefined;
}

function boxShape(column: HTMLElement): BoxShape
{
	const height = column.offsetHeight;
	return {
		width: column.offsetWidth,
		height,
		radius: Math.min(Number.parseFloat(getComputedStyle(column).borderTopLeftRadius), height / 2),
		slotWidth: column.offsetParent?.clientWidth,
	};
}

/** Upstream's `ht`: grows the column from its old shape to its new one, showing its children once it is 60% there. */
function morph(column: HTMLElement, from: BoxShape, to: BoxShape): Animation[]
{
	if (isMotionReduced(column.ownerDocument)) return [];
	const style = getComputedStyle(column);
	const duration = style.getPropertyValue("--cds-dur-sheet").trim();
	const options =
	{
		// A minifier may write the seconds as milliseconds.
		duration: Number.parseFloat(duration) * (duration.endsWith("ms") ? 1 : 1000),
		easing: style.getPropertyValue("--cds-ease-snap"),
	};
	const scaleX = from.width / to.width;
	const scaleY = from.height / to.height;
	return [
		column.animate(
			{
				scale: [`${scaleX} ${scaleY}`, "1"],
				// Divided by the scale, so the corners start as round as they were.
				borderRadius: [`${from.radius / scaleX}px / ${from.radius / scaleY}px`, `${to.radius}px`],
			},
			options,
		),
		...Array.from(column.children, (child) =>
			child.animate(
				{
					opacity: [0, 0],
					offset: [0, 0.6],
				},
				options,
			),
		),
	];
}

/** Morphs the floating box's column between its pill and its card until the returned cleanup runs. */
export function morphBoxColumn(column: HTMLElement): () => void
{
	let last: BoxShape | null = null;
	let running: Animation[] = [];
	const cancel = () =>
	{
		for (const animation of running) animation.cancel();
	};
	const observer = new ResizeObserver(() =>
	{
		const shape = boxShape(column);
		if (
			last !== null &&
			last.width > 0 &&
			shape.width > 0 &&
			shape.width !== last.width &&
			shape.slotWidth === last.slotWidth
		)
		{
			cancel();
			running = morph(column, last, shape);
		}
		last = shape;
	});
	observer.observe(
		column,
		{
			box: "border-box",
		},
	);
	return () =>
	{
		observer.disconnect();
		cancel();
	};
}
