import {z} from "zod";

/**
 * Upstream's resting Clawd scenes (`Clawd-Snooze`, `Clawd-Stretching`) are Lottie files that use only one shape:
 * held-opacity groups of axis-aligned rects on a 2750x1850 canvas, 12fps. Upstream's `jnL` paints them onto a canvas
 * and its `dnK` steps from key to key; this module is the decoder and player half of that port.
 */

const KeyframeSchema = z.object(
	{
		t: z.number(),
		s: z.tuple([z.number()]),
	},
);

const RectSchema = z.object(
	{
		ty: z.literal("rc"),
		p: z.object(
			{
				k: z.tuple([z.number(), z.number()]),
			},
		),
		s: z.object(
			{
				k: z.tuple([z.number(), z.number()]),
			},
		),
	},
);

const FillSchema = z.object(
	{
		ty: z.literal("fl"),
		c: z.object(
			{
				k: z.tuple([z.number(), z.number(), z.number(), z.number()]),
			},
		),
		o: z.object(
			{
				k: z.array(KeyframeSchema),
			},
		),
	},
);

const ItemSchema = z.union([
	RectSchema,
	FillSchema,
	z.object(
		{
			ty: z.literal("tr"),
		},
	),
]);

const SceneJsonSchema = z.object(
	{
		w: z.number(),
		h: z.number(),
		fr: z.number(),
		op: z.number(),
		layers: z.array(
			z.object(
				{
					shapes: z.array(
						z.object(
							{
								it: z.array(ItemSchema),
							},
						),
					),
				},
			),
		),
	},
);

export type ClawdRect = [x: number, y: number, width: number, height: number];

export interface ClawdSceneGroup
{
	color: string;
	rects: ClawdRect[];
	keys:
	{
		t: number;
		on: boolean;
	}[];
}

export interface ClawdScene
{
	w: number;
	h: number;
	fr: number;
	op: number;
	/** Bottom layer first, so painting in order leaves the Lottie's top layer (the eyes) on top. */
	groups: ClawdSceneGroup[];
	/** Every frame where some group turns on or off, ascending. */
	times: number[];
}

function channel(value: number): number
{
	return Math.round(value * 255);
}

/** Decode a Clawd scene Lottie; throws if it uses anything beyond held-opacity rect groups. */
export function decodeClawdScene(json: unknown): ClawdScene
{
	const scene = SceneJsonSchema.parse(json);
	const groups: ClawdSceneGroup[] = [];
	for (const layer of scene.layers.toReversed())
	{
		for (const shape of layer.shapes.toReversed())
		{
			const rects: ClawdRect[] = [];
			let fill: z.infer<typeof FillSchema> | undefined;
			for (const item of shape.it)
			{
				if (item.ty === "rc")
				{
					const [cx, cy] = item.p.k;
					const [width, height] = item.s.k;
					rects.push([cx - width / 2, cy - height / 2, width, height]);
				}
				else if (item.ty === "fl") fill = item;
			}
			if (fill === undefined) throw new Error("Clawd scene group has no fill");
			const [r, g, b] = fill.c.k;
			groups.push(
				{
					color: `rgb(${channel(r)},${channel(g)},${channel(b)})`,
					rects,
					keys: fill.o.k.map(({t, s}) => (
					{
						t,
						on: s[0] > 0,
					})),
				},
			);
		}
	}
	const times = [...new Set(groups.flatMap((group) => group.keys.map(({t}) => t)))].toSorted((a, b) => a - b);
	return {
		w: scene.w,
		h: scene.h,
		fr: scene.fr,
		op: scene.op,
		groups,
		times,
	};
}

/** Whether a group shows at a frame: its last key at or before the frame is on. */
export function groupShownAt(group: ClawdSceneGroup, frame: number): boolean
{
	return group.keys.findLast(({t}) => t <= frame)?.on ?? false;
}

/** The rects painted at a frame, in paint order. */
export function visibleRectsAt(
	scene: ClawdScene,
	frame: number,
):
{
	color: string;
	rect: ClawdRect;
}[]
{
	return scene.groups
		.filter((group) => groupShownAt(group, frame))
		.flatMap(({color, rects}) =>
			rects.map((rect) => (
			{
				color,
				rect,
			})),
		);
}

/**
 * Paint one frame into a canvas the way upstream's `jnL` does: the scene scaled to fit and centred in the canvas,
 * nudged right by `shiftX` scene units, clipped to the scene's bounds.
 */
export function paintClawdFrame(
	context: CanvasRenderingContext2D,
	scene: ClawdScene,
	frame: number,
	shiftX: number,
): void
{
	const {width, height} = context.canvas;
	context.resetTransform();
	context.clearRect(0, 0, width, height);
	const scale = Math.min(width / scene.w, height / scene.h);
	context.setTransform(
		scale,
		0,
		0,
		scale,
		(width - scene.w * scale) / 2 + shiftX * scale,
		(height - scene.h * scale) / 2,
	);
	context.save();
	context.beginPath();
	context.rect(0, 0, scene.w, scene.h);
	context.clip();
	for (const {color, rect} of visibleRectsAt(scene, frame))
	{
		context.fillStyle = color;
		context.fillRect(...rect);
	}
	context.restore();
}

export interface ClawdPlayerWindow extends EventTarget
{
	document:
	{
		hasFocus(): boolean;
	};
	setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
	clearTimeout(id: ReturnType<typeof setTimeout>): void;
}

export interface ClawdPlayer
{
	/** Pick a completed scene back up at `loopFromFrame` (upstream re-arms when `loop` turns true again). */
	restart(): void;
	stop(): void;
}

/**
 * Upstream's `dnK`: show frame 0, then wait until the next key frame and show it. At the scene's end, jump back to
 * `loopFromFrame` while `loop()` holds, else stop on the last frame shown and call `onComplete`. It only advances
 * while the window has focus.
 */
export function playClawdScene(
	win: ClawdPlayerWindow,
	scene: ClawdScene,
	loopFromFrame: number,
	loop: () => boolean,
	onFrame: (frame: number) => void,
	onComplete: () => void,
): ClawdPlayer
{
	let frame = 0;
	let done = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const schedule = () =>
	{
		if (timer !== undefined) win.clearTimeout(timer);
		timer = undefined;
		if (done || !win.document.hasFocus()) return;
		const next = scene.times.find((t) => t > frame) ?? scene.op;
		timer = win.setTimeout(
			() =>
			{
				timer = undefined;
				if (!win.document.hasFocus()) return;
				if (next < scene.op) frame = next;
				else if (loop()) frame = loopFromFrame;
				else
				{
					done = true;
					onComplete();
					return;
				}
				onFrame(frame);
				schedule();
			},
			((next - frame) * 1000) / scene.fr,
		);
	};
	win.addEventListener("focus", schedule);
	win.addEventListener("blur", schedule);
	onFrame(frame);
	schedule();
	return {
		restart()
		{
			if (!done) return;
			done = false;
			frame = loopFromFrame;
			onFrame(frame);
			schedule();
		},
		stop()
		{
			if (timer !== undefined) win.clearTimeout(timer);
			win.removeEventListener("focus", schedule);
			win.removeEventListener("blur", schedule);
		},
	};
}
