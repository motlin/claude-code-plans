// @vitest-environment jsdom

import {act, cleanup, render, waitFor} from "@testing-library/react";
import {readFileSync} from "node:fs";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {MORPH_EASE, MORPH_ENTER_CLASS, MORPH_MS, MorphSlot} from "../src/components/ui/morph-slot";
import {blockEnd, ruleStart, withoutComments} from "./css-rule";

interface FakeAnimation
{
	element: Element;
	keyframes: Keyframe[];
	options: KeyframeAnimationOptions;
	finish: () => void;
	cancel: () => void;
	cancelled: boolean;
	finished: Promise<FakeAnimation>;
	playState: string;
	startTime: number | null;
	effect:
	{
		getComputedTiming: () =>
		{
			progress: number | null;
		};
	};
}

const FACE_CLASS = "cds-row-label-face";
const SLOT_CLASS = "cds-row-label group/morph";

let animations: FakeAnimation[] = [];
const widths = new Map<string, number>();
let slotTop = 0;
/** The sibling's rect as a function of the slot's inline width (its old or new layout). */
let siblingRect = (slotWidth: number) => (
{
	left: slotWidth,
	width: 30,
});

function installAnimate(): void
{
	animations = [];
	HTMLElement.prototype.animate = function animate(
		this: HTMLElement,
		keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
		options?: number | KeyframeAnimationOptions,
	): Animation
	{
		let resolve: (value: FakeAnimation) => void = () =>
		{
		};
		const finished = new Promise<FakeAnimation>((done) =>
		{
			resolve = done;
		});
		const fake: FakeAnimation =
		{
			element: this,
			keyframes: keyframes as Keyframe[],
			options: options as KeyframeAnimationOptions,
			finished,
			cancelled: false,
			playState: "running",
			startTime: null,
			effect:
			{
				getComputedTiming: () => (
				{
					progress: 0,
				}),
			},
			finish: () =>
			{
				fake.playState = "finished";
				resolve(fake);
			},
			cancel: () =>
			{
				fake.cancelled = true;
				fake.playState = "idle";
			},
		};
		animations.push(fake);
		return fake as unknown as Animation;
	};
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(this: HTMLElement)
	{
		const slot = document.querySelector<HTMLElement>("#row-label");
		const slotWidth = Number.parseFloat(slot?.style.width ?? "") || 0;
		const {left, width} =
			this.id === "sibling"
				? siblingRect(slotWidth)
				:
					{
						left: 0,
						width:
							this.id === "row-label"
								? slotWidth
								: (widths.get(this.getAttribute("data-morph-key") ?? "") ?? 0),
					};
		const top = this.id === "row-label" ? slotTop : 0;
		return {
			width,
			height: 20,
			x: left,
			y: top,
			top,
			left,
			right: left + width,
			bottom: top + 20,
			toJSON: () => ({}),
		};
	});
}

function faces(container: HTMLElement): HTMLElement[]
{
	return [...container.querySelectorAll<HTMLElement>("[data-morph-key]")];
}

function slotOf(container: HTMLElement): HTMLElement
{
	const slot = container.querySelector<HTMLElement>("#row-label");
	if (slot === null) throw new Error("no slot");
	return slot;
}

function summary(container: HTMLElement):
{
	key: string | null;
	hidden: string | null;
	text: string | null;
}[]
{
	return faces(container).map((face) => (
	{
		key: face.getAttribute("data-morph-key"),
		hidden: face.getAttribute("aria-hidden"),
		text: face.textContent,
	}));
}

function Row({
	swapKey,
	text,
}: Readonly<
{
	swapKey: string;
	text: string;
}>)
{
	return (
		<MorphSlot swapKey={swapKey} id="row-label" className="max-w-full">
			<span>{text}</span>
		</MorphSlot>
	);
}

function SiblingRow({
	swapKey,
	text,
}: Readonly<
{
	swapKey: string;
	text: string;
}>)
{
	return (
		<span>
			<Row swapKey={swapKey} text={text} />
			<span id="sibling">meta</span>
		</span>
	);
}

function glideCalls():
{
	target: string;
	keyframes: Keyframe[];
	options: KeyframeAnimationOptions;
}[]
{
	return animations
		.filter((animation) => animation.options.duration === 180)
		.map((animation) => (
		{
			target: animation.element.getAttribute("data-morph-key") ?? animation.element.id,
			keyframes: animation.keyframes,
			options: animation.options,
		}));
}

function slide(target: string, xs: readonly number[], offsets: readonly number[])
{
	return {
		target,
		keyframes: xs.map((x, index) => (
		{
			translate: `${x}px 0px`,
			offset: offsets[index],
		})),
		options:
		{
			duration: 180,
			easing: "cubic-bezier(0.2,0,0,1)",
		},
	};
}

describe("MorphSlot", () =>
{
	const original = HTMLElement.prototype.animate;

	beforeEach(() =>
	{
		widths.clear();
		slotTop = 0;
		siblingRect = (slotWidth) => (
		{
			left: slotWidth,
			width: 30,
		});
		widths.set("busy|Reading", 80);
		widths.set("done|Read", 40);
		widths.set("done|Read again", 60);
		installAnimate();
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		HTMLElement.prototype.animate = original;
		document.documentElement.removeAttribute("data-reduce-motion");
	});

	it("exports upstream's timing constants", () =>
	{
		expect(
			{
				MORPH_MS,
				MORPH_EASE,
				MORPH_ENTER_CLASS,
			},
		).toStrictEqual(
			{
				MORPH_MS: 180,
				MORPH_EASE: "cubic-bezier(0.2,0,0,1)",
				MORPH_ENTER_CLASS: "motion-safe:animate-[cds-morph-in_0.15s_cubic-bezier(.2,0,0,1)_0.03s_backwards]",
			},
		);
	});

	it("styles the slot and faces with upstream's cds-row-label component rules", () =>
	{
		const css = readFileSync("src/styles/globals.css", "utf8");
		const rule = (selector: string): string =>
		{
			const start = ruleStart(css, selector);
			return withoutComments(css.slice(start, blockEnd(css, start) + 1)).replaceAll(/\s+/g, " ");
		};
		expect(
			[
				".cds-row-label",
				".cds-row-label[data-gliding]",
				".cds-row-label-face",
				"[data-gliding] > .cds-row-label-face",
			].map(rule),
		).toStrictEqual([
			".cds-row-label { place-items: center start; min-width: 0; display: inline-grid; }",
			".cds-row-label[data-gliding] { overflow-x: clip; }",
			".cds-row-label-face { grid-row-start: 1; grid-column-start: 1; align-items: center; min-width: 0; max-width: 100%; display: flex; }",
			"[data-gliding] > .cds-row-label-face { max-width: none; }",
		]);
	});

	it("mounts a single face with no animation or glide", () =>
	{
		const {container} = render(<Row swapKey="busy|Reading" text="Reading" />);
		const slot = slotOf(container);
		expect(slot.className).toBe("cds-row-label group/morph max-w-full");
		expect(slot.hasAttribute("data-gliding")).toBe(false);
		expect(summary(container)).toStrictEqual([
			{
				key: "busy|Reading",
				hidden: null,
				text: "Reading",
			},
		]);
		expect(faces(container)[0]?.className).toBe(FACE_CLASS);
		expect(animations).toStrictEqual([]);
	});

	it("cross-fades to a new key and glides the width", () =>
	{
		const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		const slot = slotOf(container);
		expect(summary(container)).toStrictEqual([
			{
				key: "busy|Reading",
				hidden: "true",
				text: "Reading",
			},
			{
				key: "done|Read",
				hidden: null,
				text: "Read",
			},
		]);
		expect(faces(container)[1]?.className).toBe(`${FACE_CLASS} ${MORPH_ENTER_CLASS}`);
		expect(faces(container)[0]?.className).toBe(`${FACE_CLASS} [&_[data-cds-shimmer-clone]]:!hidden`);
		expect(
			animations.map((animation) => (
			{
				target: animation.element.getAttribute("data-morph-key") ?? animation.element.id,
				keyframes: animation.keyframes,
				options: animation.options,
			})),
		).toStrictEqual([
			{
				target: "busy|Reading",
				keyframes: [
					{
						opacity: 1,
						transform: "translateY(0px)",
					},
					{
						opacity: 0,
						transform: "translateY(-3px)",
					},
				],
				options:
				{
					duration: 60,
					endDelay: 120,
					easing: "cubic-bezier(0.2,0,0,1)",
					fill: "both",
				},
			},
			slide("row-label", [40, 0, 0], [0, 1, 1]),
			slide("done|Read", [-40, -0, -0], [0, 1, 1]),
			slide("busy|Reading", [-40, -0, -0], [0, 1, 1]),
		]);
		expect(
			{
				gliding: slot.getAttribute("data-gliding"),
				slides: slot.getAttribute("data-cds-row-slides-translate"),
				style: slot.style.cssText,
			},
		).toStrictEqual(
			{
				gliding: "",
				slides: "",
				style: "width: 40px; overflow-x: visible; clip-path: inset(-2em 0px -2em -40px);",
			},
		);
	});

	it("translates a shrink and slides the following sibling, with no width animation", () =>
	{
		widths.set("busy|Running a command", 146.414);
		widths.set("busy|Printing ok", 81.32);
		const {container, rerender} = render(<SiblingRow swapKey="busy|Running a command" text="Running a command" />);
		rerender(<SiblingRow swapKey="busy|Printing ok" text="Printing ok" />);
		const delta = 146.414 - 81.32;
		expect(glideCalls()).toStrictEqual([
			{
				target: "sibling",
				keyframes: [
					{
						translate: `${delta}px 0px`,
					},
					{
						translate: "0px 0px",
					},
				],
				options:
				{
					duration: 180,
					easing: "cubic-bezier(0.2,0,0,1)",
				},
			},
			slide("row-label", [delta, 0, 0], [0, 1, 1]),
			slide("busy|Printing ok", [-delta, -0, -0], [0, 1, 1]),
			slide("busy|Running a command", [-delta, -0, -0], [0, 1, 1]),
		]);
		const slot = slotOf(container);
		expect(
			{
				slot: slot.getAttribute("data-cds-row-slides-translate"),
				sibling: container.querySelector("#sibling")?.getAttribute("data-cds-row-slides-translate"),
				clipPath: slot.style.clipPath,
				width: slot.style.width,
			},
		).toStrictEqual(
			{
				slot: "",
				sibling: "",
				clipPath: `inset(-2em 0px -2em -${delta}px)`,
				width: "81.32px",
			},
		);
	});

	it("overshoots a grow by 14px with a fading edge, then clears every inline style once the leave finishes", async () =>
	{
		widths.set("busy|Printing ok", 81.32);
		widths.set("busy|Waiting", 256.141);
		const {container, rerender} = render(<SiblingRow swapKey="busy|Printing ok" text="Printing ok" />);
		rerender(<SiblingRow swapKey="busy|Waiting" text="Waiting" />);
		const delta = 256.141 - 81.32;
		const offset = 1 - 14 / delta;
		expect(glideCalls().slice(1)).toStrictEqual([
			slide("row-label", [81.32 - 256.141 - 14, -28, 0], [0, offset, 1]),
			slide("busy|Waiting", [-(81.32 - 256.141 - 14), 28, -0], [0, offset, 1]),
			slide("busy|Printing ok", [-(81.32 - 256.141 - 14), 28, -0], [0, offset, 1]),
		]);
		const slot = slotOf(container);
		expect(slot.style.cssText).toBe(
			"width: 270.141px; max-width: none; margin-inline-end: -14px; mask-border: linear-gradient(to right, rgb(0, 0, 0) calc(100% - 14px), transparent) 0 fill / 0 / 2em 0;",
		);
		const leave = animations[0];
		await new Promise((done) =>
		{
			requestAnimationFrame(done);
		});
		await act(async () =>
		{
			leave?.finish();
			await leave?.finished;
		});
		expect(
			{
				style: slot.style.cssText,
				attributes: slot.getAttributeNames(),
				sibling: container.querySelector("#sibling")?.getAttributeNames(),
				cancelled: animations.slice(1).map((animation) => animation.cancelled),
			},
		).toStrictEqual(
			{
				style: "",
				attributes: ["id", "class", "style"],
				sibling: ["id"],
				cancelled: [true, true, true, true],
			},
		);
	});

	it("falls back to the width animation when a following sibling would change width", () =>
	{
		siblingRect = (slotWidth) => (
		{
			left: slotWidth,
			width: 200 - slotWidth,
		});
		const {container, rerender} = render(<SiblingRow swapKey="busy|Reading" text="Reading" />);
		rerender(<SiblingRow swapKey="done|Read" text="Read" />);
		expect(glideCalls()).toStrictEqual([
			{
				target: "row-label",
				keyframes: [
					{
						width: "80px",
					},
					{
						width: "40px",
					},
				],
				options:
				{
					duration: 180,
					easing: "cubic-bezier(0.2,0,0,1)",
					fill: "forwards",
				},
			},
		]);
		expect(
			{
				style: slotOf(container).style.cssText,
				sibling: container.querySelector("#sibling")?.getAttributeNames(),
			},
		).toStrictEqual(
			{
				style: "",
				sibling: ["id"],
			},
		);
	});

	it("removes the leaving face and the glide once the leave finishes", async () =>
	{
		const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		const [leave, glide] = animations;
		await new Promise((done) =>
		{
			requestAnimationFrame(done);
		});
		await act(async () =>
		{
			leave?.finish();
			await leave?.finished;
		});
		expect(summary(container)).toStrictEqual([
			{
				key: "done|Read",
				hidden: null,
				text: "Read",
			},
		]);
		expect(slotOf(container).hasAttribute("data-gliding")).toBe(false);
		expect(glide?.cancelled).toBe(true);
	});

	it("drops the enter class once the face's animations settle", async () =>
	{
		const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		await waitFor(() =>
		{
			expect(container.querySelector('[data-morph-key="done|Read"]')?.className).toBe(FACE_CLASS);
		});
	});

	it.each(["the page", "a pop-out window"])(
		"keeps at most two leaving faces and collapses all but the most opaque in %s",
		(place) =>
		{
			const frame = document.createElement("iframe");
			document.body.append(frame);
			const popup = frame.contentDocument;
			const popupWindow = frame.contentWindow as (Window & typeof globalThis) | null;
			if (popup === null || popupWindow === null) throw new Error("iframe has no window");
			popupWindow.HTMLElement.prototype.animate = HTMLElement.prototype.animate;
			const doc = place === "the page" ? document : popup;
			const {container, rerender} = render(
				<Row swapKey="busy|Reading" text="Reading" />,
				{
					container: doc.body.appendChild(doc.createElement("div")),
				},
			);
			rerender(<Row swapKey="done|Read" text="Read" />);
			rerender(<Row swapKey="done|Read again" text="Read again" />);
			rerender(<Row swapKey="busy|Writing" text="Writing" />);
			expect(summary(container)).toStrictEqual([
				{
					key: "done|Read",
					hidden: "true",
					text: "Read",
				},
				{
					key: "done|Read again",
					hidden: "true",
					text: "Read again",
				},
				{
					key: "busy|Writing",
					hidden: null,
					text: "Writing",
				},
			]);
			const [first, second] = faces(container);
			expect(first?.style.cssText).toBe("visibility: hidden; width: 0px; height: 0px; overflow: hidden;");
			expect(second?.style.cssText).toBe("");
			frame.remove();
		},
	);

	it("eases a still-leaving face back when the key swaps back to it", () =>
	{
		const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		const leave = animations[0];
		rerender(<Row swapKey="busy|Reading" text="Reading" />);
		expect(leave?.cancelled).toBe(true);
		expect(summary(container)).toStrictEqual([
			{
				key: "done|Read",
				hidden: "true",
				text: "Read",
			},
			{
				key: "busy|Reading",
				hidden: null,
				text: "Reading",
			},
		]);
		const back = animations.find(
			(animation) =>
				animation.element.getAttribute("data-morph-key") === "busy|Reading" &&
				animation !== leave &&
				animation.options.fill === "backwards",
		);
		expect(
			{
				keyframes: back?.keyframes,
				options: back?.options,
			},
		).toStrictEqual(
			{
				keyframes: [
					{
						opacity: 1,
						transform: "translateY(0px)",
					},
					{
						opacity: 1,
						transform: "translateY(0px)",
					},
				],
				options:
				{
					duration: 180,
					easing: "cubic-bezier(0.2,0,0,1)",
					fill: "backwards",
				},
			},
		);
	});

	it("restarts the leave only when its first frame is more than 20ms late", () =>
	{
		let clock = 1000;
		vi.spyOn(performance, "now").mockImplementation(() => clock);
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
		{
			frames.push(callback);
			return frames.length;
		});
		const {rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		const leave = animations[0];
		clock = 1015;
		frames[0]?.(clock);
		expect(leave?.startTime).toBe(1000);
		const queued = frames.length;
		rerender(<Row swapKey="done|Read again" text="Read again" />);
		const second = animations.find(
			(animation) =>
				animation.element.getAttribute("data-morph-key") === "done|Read" && animation.options.duration === 60,
		);
		const started = clock;
		clock += 25;
		frames[queued]?.(clock);
		expect(
			{
				startedAt: started,
				startTime: second?.startTime,
			},
		).toStrictEqual(
			{
				startedAt: 1015,
				startTime: 1040,
			},
		);
	});

	it("swaps at once with no leave or glide when the slot is far below the viewport", () =>
	{
		slotTop = window.innerHeight + 2500;
		const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		expect(animations).toStrictEqual([]);
		expect(summary(container)).toStrictEqual([
			{
				key: "done|Read",
				hidden: null,
				text: "Read",
			},
		]);
		expect(slotOf(container).hasAttribute("data-gliding")).toBe(false);
	});

	it("skips the glide when the widths match", () =>
	{
		widths.set("done|Read", 80);
		const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		expect(animations.map((animation) => animation.element.id)).toStrictEqual([""]);
		expect(slotOf(container).hasAttribute("data-gliding")).toBe(false);
	});

	it("swaps instantly under the root reduce-motion attribute", () =>
	{
		document.documentElement.setAttribute("data-reduce-motion", "true");
		const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		expect(summary(container)).toStrictEqual([
			{
				key: "done|Read",
				hidden: null,
				text: "Read",
			},
		]);
		expect(faces(container)[0]?.className).toBe(FACE_CLASS);
		expect(animations).toStrictEqual([]);
	});

	it("swaps instantly under the OS reduced-motion query", () =>
	{
		vi.stubGlobal(
			"matchMedia",
			(query: string) =>
				(
				{
					matches: query === "(prefers-reduced-motion: reduce)",
					media: query,
					addEventListener: () =>
					{
					},
					removeEventListener: () =>
					{
					},
				}) as unknown as MediaQueryList,
		);
		try
		{
			const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
			rerender(<Row swapKey="done|Read" text="Read" />);
			expect(summary(container)).toStrictEqual([
				{
					key: "done|Read",
					hidden: null,
					text: "Read",
				},
			]);
			expect(animations).toStrictEqual([]);
		}
		finally
		{
			vi.unstubAllGlobals();
		}
	});

	it("keeps the id and slot class across swaps", () =>
	{
		const {container, rerender} = render(<Row swapKey="busy|Reading" text="Reading" />);
		rerender(<Row swapKey="done|Read" text="Read" />);
		expect(slotOf(container).id).toBe("row-label");
		expect(slotOf(container).className.startsWith(SLOT_CLASS)).toBe(true);
	});
});
