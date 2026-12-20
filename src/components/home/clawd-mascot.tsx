import {useState} from "react";

/** One 250-unit pixel per cell on an 11x7 grid, nudged down to fill upstream's 2750x1850 viewBox. */
const BODY =
	"M250 350h2250v1000H250zM0 850h250v250H0zM2500 850h250v250h-250zM500 1350h250v500H500zM1000 1350h250v500h-250zM1500 1350h250v500h-250zM2000 1350h250v500h-250z";
const EYES = "M750 600h250v250H750zM1750 600h250v250h-250z";

/** One pixel-art z on a 4x5 grid of 3-unit cells (top bar, two diagonal steps, bottom bar). */
function zGlyph(x: number): string
{
	return `M${x} 0h12v3h-12zM${x + 6} 3h6v3h-6zM${x + 3} 6h6v3h-6zM${x} 9h6v3h-6zM${x} 12h12v3h-12z`;
}

/** The sleeping "zz", in half-pixel units: two z's 7.5px tall, the second 11px after the first. */
const ZZ = `${zGlyph(0)}${zGlyph(22)}`;

/**
 * Upstream's resident page Clawd (`data-page-clawd="resident"`): a zero-height strip inset 16px each side right above
 * the home composer, whose pixel-art crab sits on the composer card's top edge at its right end. Only its painted
 * pixels take clicks, and a click plays a short hop (skipped under reduced motion).
 */
export function ClawdMascot()
{
	const [hopping, setHopping] = useState(false);

	return (
		<div
			data-testid="start-card-clawd"
			data-page-clawd="resident"
			className="pointer-events-none relative h-0 mx-4"
			style={
			{
				zIndex: 2,
			}}
		>
			<button
				type="button"
				tabIndex={-1}
				aria-hidden="true"
				data-clawd-mascot
				data-hopping={hopping ? "" : undefined}
				onClick={() =>
				{
					setHopping(true);
				}}
				onAnimationEnd={() =>
				{
					setHopping(false);
				}}
				className="clawd-mascot pointer-events-none absolute right-[-13px] bottom-[calc(var(--cds-ring-outer,0px)-144px/11)] h-[80px] w-[80px] -scale-x-100 cursor-default border-0 bg-transparent p-0 outline-none [&_path]:pointer-events-auto"
			>
				{/* Upstream's art is 49x33 inside the 80px hit box: insets top 34, bottom 13 and (before the
				    mirror) left 22, right 9, so it rests on the card's top edge 9px in from its right. */}
				<svg
					viewBox="0 0 2750 1850"
					width="49"
					height="33"
					shapeRendering="crispEdges"
					className="absolute top-[34px] left-[22px]"
				>
					<path d={BODY} fill="#d97757" />
					<path d={EYES} fill="#141413" />
				</svg>
			</button>
			{/* Upstream's resting Clawd sleeps: a grey "zz" over its head, read off its canvas at 2x and drawn unmirrored
			    in a box like the hit box at upstream's x (35px). Upstream's 1-5px gap over its smaller sleeping sprite
			    becomes 0.5px over this taller art (its top at 40.2px), so the zz sits at 32px. */}
			<div
				data-clawd-zz=""
				className="pointer-events-none absolute right-[-13px] bottom-[calc(var(--cds-ring-outer,0px)-144px/11)] h-[80px] w-[80px]"
			>
				<svg
					viewBox="0 0 34 15"
					width="17"
					height="7.5"
					aria-hidden="true"
					shapeRendering="crispEdges"
					className="absolute top-[32px] left-[35px]"
				>
					<path d={ZZ} fill="#8b8b8b" />
				</svg>
			</div>
		</div>
	);
}
