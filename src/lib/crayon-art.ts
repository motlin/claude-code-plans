/** A crayon stroke: one path, drawn at `width` with an optional own transform. */
export interface CrayonStroke
{
	d: string;
	width: number;
	transform?: string;
}

/** A kind's crayon art (upstream `Y` in cb2e35da5): where it sits, its grain seed and warp, and its strokes. */
export interface CrayonArt
{
	transform: string;
	noiseSeed: number;
	warp: number;
	strokes: CrayonStroke[];
}

type Point = readonly [x: number, y: number];
type Unplace = (point: Point) => Point;

/** Upstream's art canvas (`l` × `u`), the placement slots (`y`) and the art scale (`b`). */
const CANVAS_WIDTH = 115;
const CANVAS_HEIGHT = 80;
const SLOTS: readonly Point[] = [
	[0.32, 0.3],
	[-0.3, 0.28],
	[0.3, -0.26],
	[-0.28, -0.28],
	[0, 0.36],
];
const ART_SCALE = 1.15;

/** Upstream's 136 × 96 large tile, which `fromTile` (`T`) maps onto the art canvas at scale `w`. */
const TILE_WIDTH = 136;
const TILE_HEIGHT = 96;
const TILE_SCALE = Math.max(TILE_WIDTH / CANVAS_WIDTH, TILE_HEIGHT / CANVAS_HEIGHT);

/** Upstream's Docs stroke width (`E`), copy offset (`D`) and line scale (`O`). */
const LINE_WIDTH = 1.4;
const LINE_SHIFT = 1.2;
const LINE_SCALE = 2.6;

/** Upstream `d`: a string-hashed LCG yielding values in [0, 1). */
function seededRandom(seed: string): () => number
{
	let state = 0;
	for (let index = 0; index < seed.length; index++)
	{
		state = (state * 31 + seed.charCodeAt(index)) >>> 0;
	}
	return () =>
	{
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 4294967296;
	};
}

/** Upstream `f`: an `M`/`L` path through the points at one decimal. */
function pathD(points: readonly Point[]): string
{
	return points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
}

/** Upstream `p`: the stroke, then a thinner copy `shift` lower, so the line reads as crayon. */
function pair(points: readonly Point[], width: number, shift = 1.5): CrayonStroke[]
{
	return [
		{
			d: pathD(points),
			width,
		},
		{
			d: pathD(points.map(([x, y]) => [x, y + shift])),
			width: Math.max(1, width - 2),
		},
	];
}

/** Upstream `m`. */
function radians(degrees: number): number
{
	return (degrees * Math.PI) / 180;
}

/** Upstream `_`: the points rotated `degrees` about `centre`. */
function rotate(points: readonly Point[], degrees: number, [cx, cy]: Point): Point[]
{
	const angle = radians(degrees);
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	return points.map(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
}

/** Upstream `v`: a closed rounded rectangle, each corner a 7-point quarter arc. */
function roundedRect(x: number, y: number, width: number, height: number, radius: number): Point[]
{
	const points: Point[] = [];
	const arc = (cx: number, cy: number, start: number) =>
	{
		for (let step = 0; step <= 6; step++)
		{
			const angle = start + ((step / 6) * Math.PI) / 2;
			points.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
		}
	};
	arc(x + width - radius, y + radius, -Math.PI / 2);
	arc(x + width - radius, y + height - radius, 0);
	arc(x + radius, y + height - radius, Math.PI / 2);
	arc(x + radius, y + radius, Math.PI);
	const [first] = points;
	if (first !== undefined)
	{
		points.push(first);
	}
	return points;
}

/** Upstream `j`: a polyline whose inner corners are rounded by quadratic curves of up to `radius`. */
function roundCorners(points: readonly Point[], radius: number): Point[]
{
	const [first] = points;
	const last = points.at(-1);
	if (first === undefined || last === undefined)
	{
		return [];
	}
	const result: Point[] = [first];
	for (let index = 1; index < points.length - 1; index++)
	{
		const [px, py] = points[index - 1] ?? first;
		const [x, y] = points[index] ?? first;
		const [nx, ny] = points[index + 1] ?? first;
		const before = Math.hypot(x - px, y - py);
		const after = Math.hypot(nx - x, ny - y);
		const cut = Math.min(radius, before / 2, after / 2);
		const start: Point = [x - ((x - px) / before) * cut, y - ((y - py) / before) * cut];
		const end: Point = [x + ((nx - x) / after) * cut, y + ((ny - y) / after) * cut];
		for (let step = 0; step <= 10; step++)
		{
			const t = step / 10;
			result.push([
				(1 - t) ** 2 * start[0] + 2 * (1 - t) * t * x + t * t * end[0],
				(1 - t) ** 2 * start[1] + 2 * (1 - t) * t * y + t * t * end[1],
			]);
		}
	}
	result.push(last);
	return result;
}

/** Upstream `M`: a line from `from` to `to` that waves `amplitude` across itself over 2.2 periods. */
function wavyLine(from: Point, to: Point, amplitude: number, phase: number, steps: number): Point[]
{
	const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
	const normalX = -(to[1] - from[1]) / length;
	const normalY = (to[0] - from[0]) / length;
	const points: Point[] = [];
	for (let step = 0; step <= steps; step++)
	{
		const t = step / steps;
		const offset = amplitude * Math.sin(t * Math.PI * 2.2 + phase);
		points.push([
			from[0] + (to[0] - from[0]) * t + normalX * offset,
			from[1] + (to[1] - from[1]) * t + normalY * offset,
		]);
	}
	return points;
}

/** Upstream `S`: the art's slot on the canvas, scaled about the 115 × 80 art box. */
function slot(place: number): Point
{
	return SLOTS[place % SLOTS.length] ?? [0, 0];
}

function placement(place: number): string
{
	const [dx, dy] = slot(place);
	return `translate(${(CANVAS_WIDTH / 2 + dx * CANVAS_WIDTH).toFixed(1)} ${(CANVAS_HEIGHT / 2 + dy * CANVAS_HEIGHT).toFixed(1)}) scale(${ART_SCALE}) translate(${-CANVAS_WIDTH / 2} -40)`;
}

/** Upstream `C`: undoes `placement`, so art drawn in canvas coordinates lands where it was drawn. */
function unplacement(place: number): Unplace
{
	const [dx, dy] = slot(place);
	return ([x, y]) => [
		(x - CANVAS_WIDTH / 2 - dx * CANVAS_WIDTH) / ART_SCALE + CANVAS_WIDTH / 2,
		(y - CANVAS_HEIGHT / 2 - dy * CANVAS_HEIGHT) / ART_SCALE + CANVAS_HEIGHT / 2,
	];
}

/** Upstream `T`: a point in 136 × 96 tile pixels on the 115 × 80 art canvas. */
function fromTile([x, y]: Point): Point
{
	return [
		(x - (TILE_WIDTH - CANVAS_WIDTH * TILE_SCALE) / 2) / TILE_SCALE,
		(y - (TILE_HEIGHT - CANVAS_HEIGHT * TILE_SCALE) / 2) / TILE_SCALE,
	];
}

/** Upstream `k`: a Docs-weight crayon pair, scaled up by the line scale. */
function crayonLine(points: readonly Point[]): CrayonStroke[]
{
	return pair(points, LINE_WIDTH, LINE_SHIFT * LINE_SCALE).map((stroke) => (
	{
		...stroke,
		width: stroke.width * LINE_SCALE,
	}));
}

/** Upstream `A`: `crayonLine` without its shifted copy. */
function crayonLineSingle(points: readonly Point[]): CrayonStroke[]
{
	return crayonLine(points).slice(0, 1);
}

/** Upstream `L`: an 84 × 54 rounded slide tilted `degrees` about its centre, with its text bars. */
function slideSheet(
	x: number,
	y: number,
	degrees: number,
	bars: readonly (readonly [points: readonly Point[], width: number])[],
): CrayonStroke[]
{
	const centre: Point = [x + 42, y + 27];
	return [
		...pair(rotate(roundedRect(x, y, 84, 54, 7), degrees, centre), 4.5),
		...bars.flatMap(([points, width]) => pair(rotate(points, degrees, centre), width)),
	];
}

/** Upstream `V`: a 14px square selection handle, closed with a short overlap. */
function handle(x: number, y: number): Point[]
{
	return [
		[x - 7, y - 7],
		[x + 7, y - 7],
		[x + 7, y + 7],
		[x - 7, y + 7],
		[x - 7, y - 7],
		[x + 2.8, y - 7],
	];
}

/** Upstream `H`: a pointer cursor's rounded outline and its inner fill scribble. */
function cursor(x: number, y: number): Point[][]
{
	const at = (dx: number, dy: number): Point => [x + (dx * 4) / 3, y + (dy * 4) / 3];
	return [
		roundCorners([at(14, 6), at(0, 0), at(10, 31), at(16, 18.5), at(30, 13), at(0, 0), at(4, 12)], 2),
		[at(5, 5.5), at(10.5, 23), at(12.5, 15), at(21, 12), at(6, 6), at(11.5, 14)],
	];
}

interface ArtSpec
{
	place: number;
	strokes: (random: () => number, unplace: Unplace) => CrayonStroke[];
}

/** Upstream's art table (`G`) for the kinds the Make something new strip draws. */
const ART =
{
	document:
	{
		place: 0,
		// Two zig-zag scribble lines, each a stroke and its shifted copy.
		strokes: () =>
			(
				[
					[60, 4],
					[34, 21],
				] as const
			).flatMap(([length, y]) =>
			{
				const points: Point[] = [];
				for (let x = 0; x <= length; x += 0.5)
				{
					points.push([x, y - 4 + 8 * Math.abs(Math.sin((x / 9) * Math.PI))]);
				}
				return pair(points, LINE_WIDTH, LINE_SHIFT).map((stroke) => (
				{
					...stroke,
					transform: `translate(-14 6) rotate(7) scale(${LINE_SCALE})`,
				}));
			}),
	},
	slides:
	{
		place: 1,
		// A blank slide tilted back, and a front slide with two text bars.
		strokes: () => [
			...slideSheet(24, 16, -9, []),
			...slideSheet(40, 32, -3, [
				[
					[
						[52, 46],
						[88, 46],
					],
					6,
				],
				[
					[
						[52, 60],
						[80, 60],
					],
					3,
				],
			]),
		],
	},
	design:
	{
		place: 2,
		// A wavy selection box with three corner handles and a cursor on the fourth.
		strokes: (_random, unplace) =>
		{
			const [left, top, right, bottom] = [18, 15, 116, 79];
			const edges = [
				wavyLine([left + 11, top], [right - 11, top], 0.7, 1, 20),
				wavyLine([right, top + 11], [right, bottom - 11], 0.7, 3, 16),
				wavyLine([right - 11 - 2, bottom], [left + 11, bottom], 0.7, 5, 20),
				wavyLine([left, bottom - 11], [left, top + 11], 0.7, 7, 16),
			];
			const marks = [
				handle(left, top),
				handle(right, top),
				handle(left, bottom),
				...cursor(right - 3, bottom - 3),
			];
			const toArt = (points: readonly Point[]) => rotate(points, -4, [68, 48]).map(fromTile).map(unplace);
			return [
				...edges.flatMap((points) => crayonLine(toArt(points))),
				...marks.flatMap((points) => crayonLineSingle(toArt(points))),
			];
		},
	},
	chart:
	{
		place: 4,
		// Five rising bars with jittered heights.
		strokes: (random) =>
		{
			const strokes: CrayonStroke[] = [];
			for (let bar = 0; bar < 5; bar++)
			{
				const x = 12 + bar * 23;
				const top = 62 - bar * 11 + (random() - 0.5) * 5;
				strokes.push(
					...pair(
						[
							[x, 78],
							[x + (random() - 0.5), top],
						],
						9,
					),
				);
			}
			return strokes;
		},
	},
} as const satisfies Record<string, ArtSpec>;

export type CrayonKind = keyof typeof ART;

export function crayonArt(kind: CrayonKind): CrayonArt
{
	const {place, strokes} = ART[kind];
	return {
		transform: placement(place),
		noiseSeed: place * 7 + 3,
		warp: kind === "document" ? 1.6 : 2.2,
		strokes: strokes(seededRandom(`${kind}crayon`), unplacement(place)),
	};
}
