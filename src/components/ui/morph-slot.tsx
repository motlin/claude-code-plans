import
{
	Component,
	type CSSProperties,
	memo,
	type RefObject,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import {useReducedMotion} from "../../lib/reduced-motion";
import {viewOf} from "../../lib/view-of";

/** Upstream's SW: the swap's ease-back and width-glide duration. */
export const MORPH_MS = 180;

/** Upstream's _3 leave: a 60ms fade held for 120ms, so the face is gone well before the glide ends. */
const LEAVE_TIMING =
{
	duration: 60,
	endDelay: 120,
};

/** Upstream's UE (`cubic-bezier(${[.2,0,0,1].join(",")})`): the swap's easing, as WAAPI receives it. */
export const MORPH_EASE = "cubic-bezier(0.2,0,0,1)";

/** Upstream's CO: the entering face's CSS rise (`cds-morph-in` in globals.css). */
export const MORPH_ENTER_CLASS = "motion-safe:animate-[cds-morph-in_0.15s_cubic-bezier(.2,0,0,1)_0.03s_backwards]";

/** Upstream's leaving face hides its ShimmerText clone so the band does not outlive the fade. */
const LEAVE_CLASS = "[&_[data-cds-shimmer-clone]]:!hidden";

/** Upstream's p1: a first frame later than this restarts the leave so a janky mount does not skip it. */
const LATE_FRAME_MS = 20;

/** Upstream's bt: how far above or below the viewport (px) a slot can sit before its swaps go unseen. */
const UNSEEN_ABOVE = 400;
const UNSEEN_BELOW = 2000;

/** Upstream's cds-row-label / cds-row-label-face component classes (rules in globals.css). */
const SLOT_CLASS = "cds-row-label group/morph";
const FACE_CLASS = "cds-row-label-face";

interface Pose
{
	opacity: number;
	y: number;
}

/** Upstream's x7 and yW: a face at rest, and where a leaving face ends. */
const REST: Pose =
{
	opacity: 1,
	y: 0,
};
const LEAVE: Pose =
{
	opacity: 0,
	y: -3,
};

function toFrame(pose: Pose): Keyframe
{
	return {
		opacity: pose.opacity,
		transform: `translateY(${pose.y}px)`,
	};
}

/** Upstream's Xh: a face's current opacity and vertical offset, read from its computed style. */
function readPose(element: HTMLElement): Pose | null
{
	const style = element.ownerDocument.defaultView?.getComputedStyle(element);
	if (!style) return null;
	const y = /,\s*(-?[\d.]+)\)$/.exec(style.transform)?.[1];
	return {
		opacity: style.opacity === "" ? 1 : Number(style.opacity),
		y: y === undefined ? 0 : Number(y),
	};
}

/** Upstream's WZ: how far a running animation has got, 1 once finished, null when idle. */
function progressOf(animation: Animation | undefined): number | null
{
	if (animation?.playState === "finished") return 1;
	if (animation?.playState === "running") return animation.effect?.getComputedTiming().progress ?? null;
	return null;
}

/** Upstream's fS: whether this environment has WAAPI at all. */
function canAnimate(): boolean
{
	return typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.animate === "function";
}

/** Upstream's ry: Element.animate that never throws. */
function safeAnimate(
	element: HTMLElement,
	keyframes: Keyframe[],
	options: KeyframeAnimationOptions,
): Animation | undefined
{
	try
	{
		return element.animate(keyframes, options);
	}
	catch
	{
		return undefined;
	}
}

/** Upstream's ha: a face's computed opacity. */
function opacityOf(element: HTMLElement): number
{
	const opacity = element.ownerDocument.defaultView?.getComputedStyle(element).opacity;
	return opacity === undefined || opacity === "" ? 1 : Number(opacity);
}

/** Upstream's WV: hide an extra leaving face without letting it hold width in the grid cell. */
function collapse(element: HTMLElement, hidden: boolean): void
{
	element.style.visibility = hidden ? "hidden" : "";
	element.style.width = hidden ? "0px" : "";
	element.style.height = hidden ? "0px" : "";
	element.style.overflow = hidden ? "hidden" : "";
}

/** Upstream's Aj: the slot's content-box width, where an interrupted glide restarts from. */
function contentWidth(element: HTMLElement): number
{
	const width = element.getBoundingClientRect().width;
	const style = element.ownerDocument.defaultView?.getComputedStyle(element);
	if (style?.boxSizing !== "content-box") return width;
	return [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce(
		(rest, value) => rest - (Number.parseFloat(value) || 0),
		width,
	);
}

/** Upstream's ne: the glide's timing, shared by the slot, its faces and the siblings it slides. */
const GLIDE_TIMING =
{
	duration: MORPH_MS,
	easing: MORPH_EASE,
};

/** Upstream's 14px fade room: a growing slot overshoots by this much and fades its trailing edge. */
const FADE_ROOM = 14;

/** Upstream's wh: an element's following siblings. */
function followingSiblings(element: Element | null): HTMLElement[]
{
	const siblings: HTMLElement[] = [];
	for (let next = element?.nextElementSibling; next; next = next.nextElementSibling)
		if (next instanceof viewOf(next).HTMLElement) siblings.push(next);
	return siblings;
}

/** Upstream's ej: each element's current rect. */
function rectsOf(elements: readonly HTMLElement[]): DOMRect[]
{
	return elements.map((element) => element.getBoundingClientRect());
}

/**
 * Upstream's hV: how far each sibling moved left, or null when a non-empty sibling changed width or
 * wrapped (so sliding it would lie about its layout).
 */
function siblingShifts(siblings: readonly HTMLElement[], before: DOMRect[], after: DOMRect[]): number[] | null
{
	const shifts: number[] = [];
	for (const [index, sibling] of siblings.entries())
	{
		const from = before[index];
		const to = after[index];
		if (!from || !to) return null;
		const sized = sibling.hasChildNodes() && Math.max(from.width, to.width) > 1;
		if (sized && (Math.abs(from.width - to.width) >= 0.5 || Math.abs(from.top - to.top) >= 0.5)) return null;
		shifts.push(sized ? from.left - to.left : 0);
	}
	return shifts;
}

const SLIDES_ATTRIBUTE = "data-cds-row-slides-translate";

/**
 * Upstream's aq (translate mode): slide each moved sibling from its old spot back to rest. A stretched
 * toggle or navigate control slides its children; non-control siblings are marked while they slide.
 * Returns the cleanup, or undefined when an animation could not start.
 */
function slideSiblings(siblings: readonly HTMLElement[], shifts: readonly number[]): (() => void) | undefined
{
	const running: Animation[] = [];
	const marked: HTMLElement[] = [];
	const cleanup = () =>
	{
		for (const animation of running) animation.cancel();
		for (const element of marked) element.removeAttribute(SLIDES_ATTRIBUTE);
	};
	for (const [index, sibling] of siblings.entries())
	{
		const shift = shifts[index] ?? 0;
		if (Math.abs(shift) < 0.5) continue;
		const targets = sibling.matches("[data-cds-row-toggle-stretched], [data-cds-row-navigate]")
			? [...sibling.children]
			: [sibling];
		for (const target of targets)
		{
			if (!(target instanceof viewOf(target).HTMLElement)) continue;
			const animation = safeAnimate(
				target,
				[
					{
						translate: `${shift}px 0px`,
					},
					{
						translate: "0px 0px",
					},
				],
				GLIDE_TIMING,
			);
			if (!animation)
			{
				cleanup();
				return undefined;
			}
			running.push(animation);
		}
		if (!sibling.matches("[data-cds-row-toggle], [data-cds-row-navigate], [data-cds-row-action]"))
		{
			sibling.setAttribute(SLIDES_ATTRIBUTE, "");
			marked.push(sibling);
		}
	}
	return cleanup;
}

interface GlideStart
{
	width: number;
	rects: DOMRect[];
}

interface GlideRun
{
	/** Where an interrupted glide restarts from. */
	width: () => number;
	cleanup: () => void;
}

function isRtl(element: HTMLElement): boolean
{
	return element.ownerDocument.defaultView?.getComputedStyle(element).direction === "rtl";
}

/**
 * Upstream's Pn: glide by translating rather than resizing. The slot jumps to its new width at once,
 * slot and faces counter-translate from the old edge, and following siblings slide from their old
 * spots. A shrink clips the overhang; a grow overshoots by FADE_ROOM and fades the trailing edge.
 * Returns undefined when a sibling would reflow, so the caller falls back to the width animation.
 */
function translateGlide(
	slot: HTMLElement,
	faces: readonly HTMLElement[],
	from: number,
	to: number,
	siblings: readonly HTMLElement[],
	start: GlideStart,
): GlideRun | undefined
{
	const style = slot.style;
	const direction = isRtl(slot) ? -1 : 1;
	const measureAt = (width: number) =>
	{
		if (Math.abs(width - start.width) < 0.5) return start.rects;
		style.width = `${width}px`;
		return rectsOf(siblings);
	};
	const before = measureAt(from);
	const settled = faces[0] !== undefined && Math.abs(faces[0].getBoundingClientRect().width - to) < 0.5;
	const shifts = siblingShifts(siblings, before, measureAt(to));
	const unslide = shifts && slideSiblings(siblings, shifts);
	if (!unslide)
	{
		style.width = "";
		return undefined;
	}
	const room = to > from && settled ? FADE_ROOM : 0;
	style.width = `${to + room}px`;
	const distance = Math.abs(to - from);
	const eased = Math.min(room, distance);
	const stops = [
		{
			x: from - to - room,
			offset: 0,
		},
		{
			x: -eased - room,
			offset: 1 - eased / distance,
		},
		{
			x: 0,
			offset: 1,
		},
	];
	const animations = [slot, ...faces].map((element) =>
		safeAnimate(
			element,
			stops.map(({x, offset}) => (
			{
				translate: `${(element === slot ? x : -x) * direction}px 0px`,
				offset,
			})),
			GLIDE_TIMING,
		),
	);
	slot.setAttribute(SLIDES_ATTRIBUTE, "");
	if (room > 0)
	{
		style.maxWidth = "none";
		style.marginInlineEnd = `${-room}px`;
		const gradient = `linear-gradient(to ${direction === 1 ? "right" : "left"}, #000 calc(100% - ${room}px), transparent)`;
		style.setProperty("-webkit-mask-box-image", `${gradient} 0 fill / 0 / 2em 0`);
		if (!style.getPropertyValue("-webkit-mask-box-image-source")) style.mask = `${gradient} repeat-y no-clip`;
	}
	else
	{
		const overhang = `${-Math.max(0, from - to)}px`;
		style.overflowX = "visible";
		style.clipPath = direction === 1 ? `inset(-2em 0 -2em ${overhang})` : `inset(-2em ${overhang} -2em 0)`;
	}
	const cleanup = () =>
	{
		unslide();
		for (const animation of animations) animation?.cancel();
		slot.removeAttribute(SLIDES_ATTRIBUTE);
		style.width = "";
		style.maxWidth = "";
		style.marginInlineEnd = "";
		style.overflowX = "";
		style.clipPath = "";
		style.mask = "";
		style.removeProperty("-webkit-mask-box-image");
	};
	const [lead] = animations;
	if (animations.includes(undefined) || !lead)
	{
		cleanup();
		return undefined;
	}
	return {
		width: () => from + (to - from) * (lead.effect?.getComputedTiming().progress ?? 1),
		cleanup,
	};
}

/** Upstream's wn: the fallback glide, resizing the slot when its siblings would reflow. */
function widthGlide(slot: HTMLElement, from: number, to: number): GlideRun | undefined
{
	const animation = safeAnimate(
		slot,
		[
			{
				width: `${from}px`,
			},
			{
				width: `${to}px`,
			},
		],
		{
			...GLIDE_TIMING,
			fill: to < from ? "forwards" : "none",
		},
	);
	return (
		animation &&
		{
			width: () => contentWidth(slot),
			cleanup: () =>
			{
				animation.cancel();
			},
		}
	);
}

interface RoomProbeProps
{
	swapKey: string;
	slotRef: RefObject<HTMLSpanElement | null>;
	roomRef: RefObject<number>;
	swapsUnseen: () => boolean;
}

/**
 * Upstream's r2: renders nothing, but before a busy swap it measures the slot's next sibling (the
 * subject) plus the column gap, so a slot whose subject goes away glides from the room they shared.
 */
class RoomProbe extends Component<RoomProbeProps>
{
	override getSnapshotBeforeUpdate(previous: Readonly<RoomProbeProps>): number
	{
		const {swapKey, slotRef, swapsUnseen} = this.props;
		const next = slotRef.current?.nextElementSibling;
		if (previous.swapKey === swapKey || !next || swapsUnseen()) return 0;
		const {width} = next.getBoundingClientRect();
		const gap = next.parentElement
			? (next.ownerDocument.defaultView?.getComputedStyle(next.parentElement).columnGap ?? "")
			: "";
		return width > 0 ? width + (Number.parseFloat(gap) || 0) : 0;
	}

	override componentDidUpdate(_previous: Readonly<RoomProbeProps>, _state: unknown, room: number): void
	{
		this.props.roomRef.current = room;
	}

	override render(): null
	{
		return null;
	}
}

/** Upstream's uU: two frames in, wait for the element's animations to settle, then call back. */
function afterAnimations(element: HTMLElement, settle: () => void): () => void
{
	const view = element.ownerDocument.defaultView;
	if (!view)
		return () =>
		{
		};
	let live = true;
	let second: number | undefined;
	const first = view.requestAnimationFrame(() =>
	{
		second = view.requestAnimationFrame(() =>
		{
			const running = typeof element.getAnimations === "function" ? element.getAnimations() : [];
			void Promise.allSettled(running.map(async (animation) => animation.finished)).then(() =>
			{
				if (live) settle();
			});
		});
	});
	return () =>
	{
		live = false;
		view.cancelAnimationFrame(first);
		if (second !== undefined) view.cancelAnimationFrame(second);
	};
}

function noop(): void
{
}

/** Upstream's j9: a leaving face keeps rendering the children it had when it started to leave. */
const Frozen = memo(
	function Frozen({
		children,
	}: Readonly<
	{
		children: ReactNode;
		frozen: boolean;
	}>): ReactNode
	{
		return children;
	},
	(_previous, next) => next.frozen,
);

interface FaceProps
{
	faceKey: string;
	leaving: boolean;
	initialEnters: boolean;
	easesBack: boolean;
	swapsUnseen: () => boolean;
	onLeft: (key: string) => void;
	children: ReactNode;
}

/** Upstream's H5: one face of the slot, leaving by WAAPI or entering by the `cds-morph-in` class. */
function MorphFace({faceKey, leaving, initialEnters, easesBack, swapsUnseen, onLeft, children}: Readonly<FaceProps>)
{
	const ref = useRef<HTMLSpanElement>(null);
	const onLeftRef = useRef(onLeft);
	onLeftRef.current = onLeft;
	const left = useCallback(() =>
	{
		onLeftRef.current(faceKey);
	}, [faceKey]);
	const interrupted = useRef<Pose | null>(null);
	const enteringNow = useRef(initialEnters);

	useLayoutEffect(() =>
	{
		const element = ref.current;
		const from = interrupted.current;
		interrupted.current = null;
		if (!element || typeof element.animate !== "function" || (leaving && swapsUnseen()))
		{
			if (leaving) left();
			return undefined;
		}
		if (!leaving && (from === null || !easesBack)) return undefined;
		const start = from ?? (leaving && enteringNow.current ? readPose(element) : null) ?? REST;
		const target = leaving ? LEAVE : REST;
		const animation = safeAnimate(
			element,
			[toFrame(start), toFrame(target)],
			leaving
				?
					{
						...LEAVE_TIMING,
						easing: MORPH_EASE,
						fill: "both",
					}
				:
					{
						duration: MORPH_MS,
						easing: MORPH_EASE,
						fill: "backwards",
					},
		);
		if (leaving && typeof animation?.finished.then !== "function")
		{
			animation?.cancel();
			left();
			return undefined;
		}
		let live = true;
		const watch = () =>
		{
			animation?.finished.then(() =>
			{
				if (live && leaving) left();
			}, noop);
		};
		const view = element.ownerDocument.defaultView;
		const startedAt = performance.now();
		let frame: number | undefined;
		if (animation && view)
		{
			animation.startTime = startedAt;
			frame = view.requestAnimationFrame(() =>
			{
				if (!live) return;
				const now = performance.now();
				if (now - startedAt > LATE_FRAME_MS) animation.startTime = now;
				watch();
			});
		}
		else
		{
			watch();
		}
		return () =>
		{
			live = false;
			if (frame !== undefined) view?.cancelAnimationFrame(frame);
			const progress = progressOf(animation);
			if (progress !== null)
			{
				interrupted.current =
				{
					opacity: start.opacity + (target.opacity - start.opacity) * progress,
					y: start.y + (target.y - start.y) * progress,
				};
			}
			animation?.cancel();
		};
	}, [leaving, easesBack, left, swapsUnseen]);

	const [entering, setEntering] = useState(initialEnters);
	useLayoutEffect(() =>
	{
		if (entering && swapsUnseen()) setEntering(false);
	}, [entering, swapsUnseen]);
	useEffect(() =>
	{
		enteringNow.current = entering;
	}, [entering]);
	const [generation, setGeneration] = useState(0);
	const [wasLeaving, setWasLeaving] = useState(leaving);
	if (wasLeaving !== leaving)
	{
		setWasLeaving(leaving);
		if (!leaving) setGeneration(generation + 1);
	}
	useEffect(() =>
	{
		const element = ref.current;
		if (!entering || !element) return undefined;
		return afterAnimations(element, () =>
		{
			setEntering(false);
		});
	}, [entering]);

	const enterClass = entering && generation === 0 ? ` ${MORPH_ENTER_CLASS}` : "";
	const leaveClass = leaving ? ` ${LEAVE_CLASS}` : "";
	return (
		<span
			ref={ref}
			data-morph-key={faceKey}
			aria-hidden={leaving ? true : undefined}
			className={FACE_CLASS + enterClass + leaveClass}
		>
			<Frozen key={generation} frozen={leaving}>
				{children}
			</Frozen>
		</span>
	);
}

/** Upstream's XZ (tailwind-merge) for this slot: a host class repeated from the base moves to the end. */
function slotClass(className: string | undefined): string
{
	if (!className) return SLOT_CLASS;
	const host = new Set(className.split(/\s+/));
	return [...SLOT_CLASS.split(" ").filter((token) => !host.has(token)), className].join(" ");
}

interface GlideOwner
{
	owner: string;
	width: () => number;
	release: () => void;
}

export interface MorphSlotProps
{
	/** Changing this key cross-fades the old face out and the new face in, gliding the slot's width. */
	swapKey: string;
	id?: string;
	className?: string;
	style?: CSSProperties;
	/** The row shows a subject after the label: busy swaps then probe the room it leaves behind. */
	hasSubject?: boolean;
	children?: ReactNode;
}

/**
 * Upstream's cds MorphSlot (`fC`): a one-cell inline grid whose faces swap on `swapKey`. The old face
 * fades up 3px and out (WAAPI, then removed), the new one rises in with `cds-morph-in`, and the slot
 * glides between their widths under `data-gliding`. Reduced motion swaps at once with a single face.
 */
export function MorphSlot({swapKey, id, className, style, hasSubject = false, children}: Readonly<MorphSlotProps>)
{
	const reduced = useReducedMotion();
	const ref = useRef<HTMLSpanElement>(null);
	const [shownKey, setShownKey] = useState(swapKey);
	const [swapped, setSwapped] = useState(false);
	const [leavingKeys, setLeavingKeys] = useState<readonly string[]>([]);
	if (shownKey !== swapKey)
	{
		setShownKey(swapKey);
		setSwapped(true);
		setLeavingKeys(
			reduced || !canAnimate()
				? []
				: [...leavingKeys.filter((key) => key !== swapKey && key !== shownKey), shownKey].slice(-2),
		);
	}
	const [probes, setProbes] = useState(hasSubject);
	if (hasSubject && !probes) setProbes(true);
	const onLeft = useCallback((key: string) =>
	{
		setLeavingKeys((keys) => (keys.includes(key) ? keys.filter((other) => other !== key) : keys));
	}, []);

	const unseen = useRef<boolean | null>(null);
	/** Upstream's swapsUnseen: a hidden tab or a slot far off-screen swaps at once; cached for one swap. */
	const swapsUnseen = useCallback(() =>
	{
		const slot = ref.current;
		if (unseen.current === null && slot !== null)
		{
			const {top, bottom} = slot.getBoundingClientRect();
			const viewport = slot.ownerDocument.defaultView?.innerHeight ?? Number.POSITIVE_INFINITY;
			unseen.current = slot.ownerDocument.hidden || bottom < -UNSEEN_ABOVE || top > viewport + UNSEEN_BELOW;
		}
		return unseen.current ?? false;
	}, []);

	const glide = useRef<GlideOwner | null>(null);
	const latestKey = useRef(swapKey);
	const previousKey = useRef<string | null>(null);
	const room = useRef(0);

	useLayoutEffect(() =>
	{
		if (latestKey.current !== swapKey)
		{
			previousKey.current = latestKey.current;
			latestKey.current = swapKey;
		}
		const slot = ref.current;
		if (!slot) return;
		let entering: HTMLElement | undefined;
		let measured: HTMLElement | undefined;
		const others: HTMLElement[] = [];
		for (const face of slot.children)
		{
			if (!(face instanceof viewOf(face).HTMLElement)) continue;
			if (face.dataset["morphKey"] === swapKey)
			{
				collapse(face, false);
				entering = face;
			}
			else
			{
				others.push(face);
				if (face.dataset["morphKey"] === previousKey.current || !measured) measured = face;
			}
		}
		const offScreen = measured !== undefined && swapsUnseen();
		unseen.current = null;
		if (offScreen)
		{
			glide.current?.release();
			return;
		}
		const glides = !reduced && !!entering && !!measured && typeof slot.animate === "function";
		const running = glides ? glide.current : null;
		const resumed = running?.width();
		running?.release();
		const measuredWidth = measured?.getBoundingClientRect().width ?? 0;
		const to = glides ? (entering?.getBoundingClientRect().width ?? 0) : 0;
		const siblings = glides ? [...followingSiblings(slot), ...followingSiblings(slot.parentElement)] : [];
		const start: GlideStart =
		{
			width: glides ? contentWidth(slot) : 0,
			rects: rectsOf(siblings),
		};
		let kept = measured;
		for (const face of others) if (kept !== undefined && opacityOf(face) > opacityOf(kept)) kept = face;
		const leftRoom = slot.nextElementSibling ? 0 : room.current;
		room.current = 0;
		const from = (resumed ?? measuredWidth) + leftRoom;
		for (const face of others) collapse(face, face !== kept);
		if (!glides || !entering || !measured || Math.abs(from - to) < 0.5) return;
		const data = slot.dataset;
		data["gliding"] = "";
		const run =
			translateGlide(slot, kept ? [entering, kept] : [entering], from, to, siblings, start) ??
			widthGlide(slot, from, to);
		if (!run)
		{
			delete data["gliding"];
			return;
		}
		function release(): void
		{
			run?.cleanup();
			delete data["gliding"];
			if (glide.current?.release === release) glide.current = null;
		}
		const owner = measured.dataset["morphKey"];
		if (owner === undefined)
		{
			release();
			return;
		}
		glide.current =
		{
			owner,
			width: run.width,
			release,
		};
	}, [swapKey, reduced, swapsUnseen]);

	useLayoutEffect(() =>
	{
		const current = glide.current;
		if (current && !leavingKeys.includes(current.owner)) current.release();
	}, [leavingKeys]);

	useLayoutEffect(
		() => () =>
		{
			glide.current?.release();
		},
		[],
	);

	const faces = [...leavingKeys.filter((key) => key !== swapKey), swapKey];
	return (
		<span id={id} ref={ref} style={style} className={slotClass(className)}>
			{faces.map((key) => (
				<MorphFace
					key={key}
					faceKey={key}
					leaving={key !== swapKey}
					initialEnters={swapped && !reduced}
					easesBack={!reduced}
					swapsUnseen={swapsUnseen}
					onLeft={onLeft}
				>
					{key === swapKey ? children : null}
				</MorphFace>
			))}
			{probes && swapKey.startsWith("busy|") && (
				<RoomProbe key="room" swapKey={swapKey} slotRef={ref} roomRef={room} swapsUnseen={swapsUnseen} />
			)}
		</span>
	);
}
