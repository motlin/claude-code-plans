// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {useState} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {ImageViewer} from "../src/components/image-viewer";
import {ToastProvider} from "../src/components/toast";
import {useToast} from "../src/components/toast-context";
import {PALETTE_OVERLAY_SELECTOR} from "../src/lib/palette-close-hold";
import type {AttachedImage} from "../src/components/user-attachments";
import {cdsButtonRootClass} from "../src/components/ui/cds-button";

const IMAGES: readonly AttachedImage[] = [
	{
		key: "a",
		src: "/a.png",
		label: "Alpha",
	},
	{
		key: "b",
		src: "/b.png",
		label: "Beta",
	},
	{
		key: "c",
		src: "/c.png",
		label: "Gamma",
	},
];

const SLIDE = "image-viewer-slide absolute inset-0 m-auto flex flex-col items-center justify-center";
const ACTIVE_SLIDE = `${SLIDE} [&_img]:cursor-zoom-in`;
const ZOOMED_SLIDE = `${SLIDE} [&_img]:cursor-zoom-out`;
const NEIGHBOUR_SLIDE = `${SLIDE} cursor-interactive opacity-40 hover:opacity-70`;
const HIDDEN_SLIDE = `${SLIDE} invisible`;
const PICTURE_BUTTON =
	"rounded-md text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-hidden";
/** `Icon` at its 20px default. */
const ICON_20 = "calc(1.25rem * var(--cds-rem-scale, 1))";
const DARK_SCOPE = "dark contents text-primary";
const HEADER =
	"pointer-events-none absolute inset-x-0 top-0 z-[1] flex items-center justify-end gap-xs p-3 bg-gradient-to-b from-black/80 from-75%";
const FOOTER =
	"absolute inset-x-0 bottom-0 grid min-h-20 items-center gap-x-2 px-6 max-sm:pb-2 sm:grid-cols-[1fr_auto_1fr] from-black/80 from-75% max-sm:bg-black/80 sm:bg-gradient-to-t";
const UNCAPTIONED_FOOTER = `${FOOTER} not-touch:vh-max-420:min-h-11 not-touch:max-sm:vh-max-420:pb-1`;
const CLOSE_BUTTON = cdsButtonRootClass(
	"ghost",
	"default",
	true,
	"[--cds-h-control:1.75rem] touch:[--cds-h-control:2rem] [--upstream-radius:0.5rem] pointer-events-auto",
);
const PAGER_BUTTON = cdsButtonRootClass(
	"ghost",
	"lg",
	true,
	"aria-disabled:pointer-events-none aria-disabled:text-alpha-4",
);
const PICTURE = "block max-h-[var(--slide-h)] max-w-[var(--slide-w)] rounded-md";

function Harness({
	images,
	initial,
	captions,
	onClose,
}: {
	images: readonly AttachedImage[];
	initial: number;
	captions?: readonly (string | undefined)[];
	onClose: () => void;
})
{
	const [index, setIndex] = useState(initial);
	return (
		<ImageViewer
			images={images}
			index={index}
			onIndexChange={setIndex}
			onClose={onClose}
			{...(captions === undefined
				? {}
				:
					{
						captions,
					})}
		/>
	);
}

function open(initial = 0, images: readonly AttachedImage[] = IMAGES, captions?: readonly (string | undefined)[])
{
	const onClose = vi.fn<() => void>();
	render(
		<ToastProvider>
			<Harness
				images={images}
				initial={initial}
				onClose={onClose}
				{...(captions === undefined
					? {}
					:
						{
							captions,
						})}
			/>
		</ToastProvider>,
	);
	const viewer = screen.getByRole(
		"dialog",
		{
			name: "Image preview",
		},
	);
	return {
		viewer,
		onClose,
	};
}

function slides(viewer: HTMLElement)
{
	return [...viewer.querySelectorAll<HTMLElement>("[data-viewer-slide]")];
}

function count(viewer: HTMLElement)
{
	return viewer.querySelector("[aria-live=polite]")?.textContent;
}

/** The dark scopes around the header and footer bands: each scope's band class and its controls. */
function bands(viewer: HTMLElement)
{
	return [...viewer.querySelectorAll<HTMLElement>(":scope > [data-mode=dark]")].map((scope) => (
	{
		scope: scope.getAttribute("class"),
		band: [...scope.children].map((band) => band.getAttribute("class")),
		controls: [...scope.querySelectorAll("button, [aria-live]")].map((control) => (
		{
			name: control.getAttribute("aria-label") ?? control.textContent,
			className: control.getAttribute("class"),
			icon: control.querySelector("svg")?.style.fontSize,
		})),
	}));
}

const HEADER_BAND =
{
	scope: DARK_SCOPE,
	band: [HEADER],
	controls: [
		{
			name: "Close",
			className: CLOSE_BUTTON,
			icon: ICON_20,
		},
	],
};

function pictureButton(slide: HTMLElement)
{
	return slide.querySelector<HTMLElement>("[role=button]")!;
}

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

/** The active image fits at 400x300 centred in a 1000x600 popup; natural width 1600 → max 4x. */
const PICTURE_SIZE =
{
	width: 400,
	height: 300,
};
const POPUP_SIZE =
{
	width: 1000,
	height: 600,
};

function layoutSize(element: HTMLElement)
{
	if (element.tagName === "IMG") return PICTURE_SIZE;
	if (element.getAttribute("role") === "dialog") return POPUP_SIZE;
	return {
		width: 0,
		height: 0,
	};
}

function layOut()
{
	vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement)
	{
		return layoutSize(this).width;
	});
	vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement)
	{
		return layoutSize(this).height;
	});
	vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(1600);
	HTMLElement.prototype.setPointerCapture = () => undefined;
}

function zoomTarget()
{
	return screen.getByRole(
		"button",
		{
			name: "Zoom image: Alpha",
		},
	);
}

function zoomOf(viewer: HTMLElement, index = 0)
{
	const slide = slides(viewer)[index]!;
	const button = pictureButton(slide);
	return {
		pressed: button.getAttribute("aria-pressed"),
		slideClass: slide.getAttribute("class"),
		pan: button.parentElement!.style.transform,
		transform: button.style.transform,
		touchAction: button.style.touchAction,
	};
}

const UNZOOMED =
{
	pressed: "false",
	slideClass: ACTIVE_SLIDE,
	pan: "",
	transform: "",
	touchAction: "",
};

function zoomed(x: string, y: string, scale: string)
{
	return {
		pressed: "true",
		slideClass: ZOOMED_SLIDE,
		pan: `translate3d(${x}, ${y}, 1px)`,
		transform: `scale(${scale})`,
		touchAction: "none",
	};
}

describe("ImageViewer zoom and pan", () =>
{
	it("exposes only the active slide as the zoom button, labelled with its alt", () =>
	{
		layOut();
		const {viewer} = open(1, [
			{
				key: "p",
				src: "/p.png",
				label: "Attached image",
			},
			...IMAGES,
		]);
		expect(
			{
				buttons: screen
					.getAllByRole(
						"button",
						{
							name: /^Zoom image: /,
						},
					)
					.map((button) => (
					{
						name: button.getAttribute("aria-label"),
						tabIndex: button.getAttribute("tabindex"),
						pressed: button.getAttribute("aria-pressed"),
					})),
				slides: slides(viewer).map((slide) => (
				{
					role: slide.getAttribute("role"),
					hidden: slide.getAttribute("aria-hidden"),
					buttonTabIndex: pictureButton(slide).getAttribute("tabindex"),
				})),
				closesPalette: viewer.matches(PALETTE_OVERLAY_SELECTOR),
			},
		).toStrictEqual(
			{
				buttons: [
					{
						name: "Zoom image: Alpha",
						tabIndex: "0",
						pressed: "false",
					},
				],
				slides: [
					{
						role: null,
						hidden: "true",
						buttonTabIndex: "-1",
					},
					{
						role: null,
						hidden: "false",
						buttonTabIndex: "0",
					},
					{
						role: null,
						hidden: "true",
						buttonTabIndex: "-1",
					},
					{
						role: null,
						hidden: "true",
						buttonTabIndex: "-1",
					},
				],
				closesPalette: true,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Previous image",
				},
			),
		);
		expect(
			screen
				.getAllByRole(
					"button",
					{
						name: /^Zoom image: /,
					},
				)
				.map((b) => b.getAttribute("aria-label")),
		).toStrictEqual(["Zoom image: Attached image"]);
	});

	it("zooms to the natural-size scale anchored at the click and restores on a second click", () =>
	{
		layOut();
		const {viewer, onClose} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		const before = zoomOf(viewer);
		fireEvent.click(
			img,
			{
				clientX: 310,
				clientY: 160,
				detail: 1,
			},
		);
		const after = zoomOf(viewer);
		fireEvent.click(
			img,
			{
				clientX: 310,
				clientY: 160,
				detail: 1,
			},
		);
		expect(
			{
				before,
				after,
				restored: zoomOf(viewer),
				closed: onClose.mock.calls.length,
			},
		).toStrictEqual(
			{
				before: UNZOOMED,
				after: zoomed("570px", "420px", "4"),
				restored: UNZOOMED,
				closed: 0,
			},
		);
	});

	it("zooms to at least 2x when the image is already shown at natural size", () =>
	{
		layOut();
		vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(400);
		const {viewer} = open(0);
		fireEvent.click(
			slides(viewer)[0]!.querySelector("img")!,
			{
				clientX: 500,
				clientY: 300,
				detail: 1,
			},
		);
		expect(zoomOf(viewer)).toStrictEqual(zoomed("0px", "0px", "2"));
	});

	it("pans a zoomed image by a drag without unzooming", () =>
	{
		layOut();
		const {viewer} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		fireEvent.click(
			img,
			{
				clientX: 500,
				clientY: 300,
				detail: 1,
			},
		);
		fireEvent.pointerDown(
			img,
			{
				pointerId: 1,
				button: 0,
				isPrimary: true,
				clientX: 400,
				clientY: 250,
			},
		);
		fireEvent.pointerMove(
			img,
			{
				pointerId: 1,
				buttons: 1,
				clientX: 440,
				clientY: 270,
			},
		);
		fireEvent.pointerUp(
			img,
			{
				pointerId: 1,
				buttons: 1,
				clientX: 440,
				clientY: 270,
			},
		);
		fireEvent.click(
			img,
			{
				clientX: 440,
				clientY: 270,
				detail: 1,
			},
		);
		expect(zoomOf(viewer)).toStrictEqual(zoomed("40px", "20px", "4"));
	});

	it("still unzooms on the click after a drag of under 4px", () =>
	{
		layOut();
		const {viewer} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		fireEvent.click(
			img,
			{
				clientX: 500,
				clientY: 300,
				detail: 1,
			},
		);
		fireEvent.pointerDown(
			img,
			{
				pointerId: 1,
				button: 0,
				isPrimary: true,
				clientX: 400,
				clientY: 250,
			},
		);
		fireEvent.pointerMove(
			img,
			{
				pointerId: 1,
				buttons: 1,
				clientX: 402,
				clientY: 252,
			},
		);
		fireEvent.pointerUp(
			img,
			{
				pointerId: 1,
				buttons: 1,
				clientX: 402,
				clientY: 252,
			},
		);
		const afterTinyMove = zoomOf(viewer);
		fireEvent.click(
			img,
			{
				clientX: 402,
				clientY: 252,
				detail: 1,
			},
		);
		expect(
			{
				afterTinyMove,
				afterClick: zoomOf(viewer),
			},
		).toStrictEqual(
			{
				afterTinyMove: zoomed("2px", "2px", "4"),
				afterClick: UNZOOMED,
			},
		);
	});

	it("clamps a pan at the pan limit", () =>
	{
		layOut();
		const {viewer} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		fireEvent.click(
			img,
			{
				clientX: 500,
				clientY: 300,
				detail: 1,
			},
		);
		fireEvent.pointerDown(
			img,
			{
				pointerId: 1,
				button: 0,
				isPrimary: true,
				clientX: 400,
				clientY: 250,
			},
		);
		fireEvent.pointerMove(
			img,
			{
				pointerId: 1,
				buttons: 1,
				clientX: 2400,
				clientY: -1750,
			},
		);
		fireEvent.pointerUp(
			img,
			{
				pointerId: 1,
				buttons: 1,
				clientX: 2400,
				clientY: -1750,
			},
		);
		expect(zoomOf(viewer)).toStrictEqual(zoomed("600px", "-480px", "4"));
	});

	it("resets zoom and pan when navigating", () =>
	{
		layOut();
		const {viewer} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		fireEvent.click(
			img,
			{
				clientX: 500,
				clientY: 300,
				detail: 1,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Next image",
				},
			),
		);
		const next = zoomOf(viewer, 1);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Previous image",
				},
			),
		);
		expect(
			{
				next,
				back: zoomOf(viewer, 0),
			},
		).toStrictEqual(
			{
				next: UNZOOMED,
				back: UNZOOMED,
			},
		);
	});

	it("keeps the zoom when the window resizes", () =>
	{
		layOut();
		const {viewer} = open(0);
		fireEvent.click(
			slides(viewer)[0]!.querySelector("img")!,
			{
				clientX: 310,
				clientY: 160,
				detail: 1,
			},
		);
		fireEvent(window, new Event("resize"));
		expect(zoomOf(viewer)).toStrictEqual(zoomed("570px", "420px", "4"));
	});

	it("closes on Escape even while zoomed", () =>
	{
		layOut();
		const {viewer, onClose} = open(0);
		fireEvent.click(
			slides(viewer)[0]!.querySelector("img")!,
			{
				clientX: 500,
				clientY: 300,
				detail: 1,
			},
		);
		fireEvent.keyDown(
			viewer,
			{
				key: "Escape",
			},
		);
		expect(onClose.mock.calls.length).toBe(1);
	});

	it("unzooms instead of closing on a backdrop click, and hides the neighbours while zoomed", () =>
	{
		layOut();
		const {viewer, onClose} = open(0);
		fireEvent.click(
			slides(viewer)[0]!.querySelector("img")!,
			{
				clientX: 500,
				clientY: 300,
				detail: 1,
			},
		);
		const whileZoomed = slides(viewer).map((slide) => slide.getAttribute("class"));
		fireEvent.click(viewer);
		expect(
			{
				whileZoomed,
				zoom: zoomOf(viewer),
				closed: onClose.mock.calls.length,
			},
		).toStrictEqual(
			{
				whileZoomed: [ZOOMED_SLIDE, HIDDEN_SLIDE, HIDDEN_SLIDE],
				zoom: UNZOOMED,
				closed: 0,
			},
		);
	});

	it("toggles a centred zoom with Enter and Space on the slide", () =>
	{
		layOut();
		const {viewer} = open(0);
		const slide = zoomTarget();
		fireEvent.keyDown(
			slide,
			{
				key: "Enter",
			},
		);
		const entered = zoomOf(viewer);
		fireEvent.keyDown(
			slide,
			{
				key: " ",
			},
		);
		const spaced = zoomOf(viewer);
		fireEvent.keyDown(
			slide,
			{
				key: " ",
			},
		);
		expect(
			{
				entered,
				spaced,
				again: zoomOf(viewer),
			},
		).toStrictEqual(
			{
				entered: zoomed("0px", "0px", "4"),
				spaced: UNZOOMED,
				again: zoomed("0px", "0px", "4"),
			},
		);
	});

	it("has no + / - / 0 or double-click zoom bindings", () =>
	{
		layOut();
		const {viewer} = open(0);
		for (const key of ["+", "=", "-", "0"])
			fireEvent.keyDown(
				zoomTarget(),
				{
					key,
				},
			);
		fireEvent.doubleClick(slides(viewer)[0]!.querySelector("img")!);
		expect(zoomOf(viewer)).toStrictEqual(UNZOOMED);
	});

	it("pinch-zooms with ctrl+wheel anchored at the cursor, each step within 0.8x to 1.25x, down to fit", () =>
	{
		layOut();
		const {viewer} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		const steps = [-10, 10, -100, 1, 100].map((deltaY) =>
		{
			fireEvent.wheel(
				img,
				{
					ctrlKey: true,
					deltaY,
					deltaMode: 0,
					clientX: 500,
					clientY: 300,
				},
			);
			return zoomOf(viewer);
		});
		fireEvent.wheel(
			img,
			{
				ctrlKey: true,
				deltaY: -100,
				deltaMode: 0,
				clientX: 460,
				clientY: 320,
			},
		);
		expect(
			{
				steps,
				anchored: zoomOf(viewer),
			},
		).toStrictEqual(
			{
				// jsdom serializes the e-scaled values to six significant digits.
				steps: [
					zoomed("0px", "0px", "1.10517"),
					UNZOOMED,
					zoomed("0px", "0px", "1.25"),
					zoomed("0px", "0px", "1.23756"),
					UNZOOMED,
				],
				anchored: zoomed("10px", "-5px", "1.25"),
			},
		);
	});

	it("toggles zoom at the pointer 120ms after a ctrl+wheel with no movement, unless a pinch just moved", () =>
	{
		vi.useFakeTimers();
		layOut();
		const {viewer} = open(0);
		const wheel = (deltaY: number) =>
			fireEvent.wheel(
				slides(viewer)[0]!.querySelector("img")!,
				{
					ctrlKey: true,
					deltaY,
					deltaMode: 0,
					clientX: 310,
					clientY: 160,
				},
			);
		const wait = (milliseconds: number) =>
		{
			act(() =>
			{
				vi.advanceTimersByTime(milliseconds);
			});
			return zoomOf(viewer);
		};
		wheel(0);
		const early = wait(119);
		const zoomedIn = wait(1);
		wheel(0);
		const zoomedOut = wait(120);
		wheel(100);
		wheel(0);
		expect(
			{
				early,
				zoomedIn,
				zoomedOut,
				afterPinch: wait(120),
			},
		).toStrictEqual(
			{
				early: UNZOOMED,
				zoomedIn: zoomed("570px", "420px", "4"),
				zoomedOut: UNZOOMED,
				afterPinch: UNZOOMED,
			},
		);
	});

	it("pans a zoomed image a tenth of the popup per arrow key, and unzooms on Home", () =>
	{
		layOut();
		const {viewer} = open(0);
		fireEvent.keyDown(
			zoomTarget(),
			{
				key: "Enter",
			},
		);
		const press = (init: {key: string; altKey?: boolean}) =>
		{
			fireEvent.keyDown(viewer, init);
			return zoomOf(viewer);
		};
		expect(
			{
				right: press(
					{
						key: "ArrowRight",
					},
				),
				down: press(
					{
						key: "ArrowDown",
					},
				),
				altLeft: press(
					{
						key: "ArrowLeft",
						altKey: true,
					},
				),
				left: press(
					{
						key: "ArrowLeft",
					},
				),
				up: press(
					{
						key: "ArrowUp",
					},
				),
				count: count(viewer),
				home: press(
					{
						key: "Home",
					},
				),
			},
		).toStrictEqual(
			{
				right: zoomed("-100px", "0px", "4"),
				down: zoomed("-100px", "-60px", "4"),
				altLeft: zoomed("-100px", "-60px", "4"),
				left: zoomed("0px", "-60px", "4"),
				up: zoomed("0px", "0px", "4"),
				count: "1 of 3",
				home: UNZOOMED,
			},
		);
	});

	it("pans with the plain wheel only while zoomed, 16px per line", () =>
	{
		layOut();
		const {viewer} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		fireEvent.wheel(
			img,
			{
				deltaY: 30,
				deltaMode: 0,
			},
		);
		const unzoomed = zoomOf(viewer);
		fireEvent.click(
			img,
			{
				clientX: 500,
				clientY: 300,
				detail: 1,
			},
		);
		fireEvent.wheel(
			img,
			{
				deltaX: -10,
				deltaY: 30,
				deltaMode: 0,
			},
		);
		const pixels = zoomOf(viewer);
		fireEvent.wheel(
			img,
			{
				deltaY: 2,
				deltaMode: 1,
			},
		);
		expect(
			{
				unzoomed,
				pixels,
				lines: zoomOf(viewer),
			},
		).toStrictEqual(
			{
				unzoomed: UNZOOMED,
				pixels: zoomed("10px", "-30px", "4"),
				lines: zoomed("10px", "-62px", "4"),
			},
		);
	});
});

describe("ImageViewer", () =>
{
	it("renders the slides within two of the active one, each a picture button in upstream's nesting", () =>
	{
		const {viewer} = open(0, [
			...IMAGES,
			{
				key: "d",
				src: "/d.png",
				label: "Delta",
			},
			{
				key: "e",
				src: "/e.png",
				label: "Epsilon",
			},
		]);
		const strip = viewer.querySelector("[data-viewer-strip]")!;
		expect(
			{
				popup: viewer.getAttribute("class"),
				portal: viewer.closest("[data-base-ui-portal]")?.getAttribute("class"),
				strip: strip.getAttribute("class"),
				slides: slides(viewer).map((slide) =>
				{
					const img = slide.querySelector("img")!;
					return {
						inStrip: slide.parentElement === strip,
						active: slide.getAttribute("aria-hidden") === "false",
						className: slide.getAttribute("class"),
						button: slide.querySelector(":scope > div > [role=button]")?.getAttribute("class"),
						label: pictureButton(slide).getAttribute("aria-label"),
						inButton: img.parentElement === pictureButton(slide),
						img: img.getAttribute("class"),
						alt: img.getAttribute("alt"),
						decoding: img.getAttribute("decoding"),
						draggable: img.getAttribute("draggable"),
						referrerPolicy: img.getAttribute("referrerpolicy"),
					};
				}),
			},
		).toStrictEqual(
			{
				popup: "fixed inset-0 overflow-clip outline-none bg-black/80 image-viewer image-viewer-carousel image-viewer-with-footer",
				portal: "relative z-[140]",
				strip: "absolute inset-0 select-none motion-safe:transition-transform motion-safe:duration-sheet",
				slides: [
					["Alpha", true, ACTIVE_SLIDE, "sync"],
					["Beta", false, NEIGHBOUR_SLIDE, "async"],
					["Gamma", false, NEIGHBOUR_SLIDE, "sync"],
				].map(([alt, active, className, decoding]) => (
				{
					inStrip: true,
					active,
					className,
					button: PICTURE_BUTTON,
					label: `Zoom image: ${alt}`,
					inButton: true,
					img: PICTURE,
					alt,
					decoding,
					draggable: "false",
					referrerPolicy: "no-referrer",
				})),
			},
		);
	});

	it("offsets each slide from the active one by its own width plus 2rem, switching with no slide transition", () =>
	{
		const {viewer} = open(0);
		const layout = () =>
			slides(viewer).map((slide) => (
			{
				translate: slide.style.translate,
				className: slide.getAttribute("class"),
			}));
		const first = layout();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Next image",
				},
			),
		);
		expect(
			{
				first,
				second: layout(),
			},
		).toStrictEqual(
			{
				// jsdom, like Chrome, simplifies `calc(N * (100% + 2rem))`.
				first: [
					{
						translate: "calc(0% + 0rem)",
						className: ACTIVE_SLIDE,
					},
					{
						translate: "calc(100% + 2rem)",
						className: NEIGHBOUR_SLIDE,
					},
					{
						translate: "calc(200% + 4rem)",
						className: NEIGHBOUR_SLIDE,
					},
				],
				second: [
					{
						translate: "calc(-100% - 2rem)",
						className: NEIGHBOUR_SLIDE,
					},
					{
						translate: "calc(0% + 0rem)",
						className: ACTIVE_SLIDE,
					},
					{
						translate: "calc(100% + 2rem)",
						className: NEIGHBOUR_SLIDE,
					},
				],
			},
		);
	});

	it("swipes between several unzoomed images on touch, animating only the slides a swipe moves", () =>
	{
		layOut();
		const {viewer} = open(0);
		const swipeLeft = () =>
		{
			const strip = viewer.querySelector("[data-viewer-strip]")!;
			const touch = (clientX: number) => (
			{
				pointerId: 1,
				pointerType: "touch",
				isPrimary: true,
				clientX,
				clientY: 300,
			});
			fireEvent.pointerDown(strip, touch(500));
			fireEvent.pointerMove(strip, touch(440));
			fireEvent.pointerUp(strip, touch(440));
		};
		const state = () => (
		{
			count: count(viewer),
			touchAction: viewer.style.touchAction,
			slides: slides(viewer).map((slide) => slide.getAttribute("class")),
		});
		const click = () =>
			fireEvent.click(
				slides(viewer)[0]!.querySelector("img")!,
				{
					detail: 1,
				},
			);
		click();
		swipeLeft();
		const whileZoomed = state();
		click();
		fireEvent.contextMenu(zoomTarget());
		swipeLeft();
		const underMenu = count(viewer);
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		swipeLeft();
		const swiped = state();
		fireEvent.keyDown(
			viewer,
			{
				key: "ArrowRight",
			},
		);
		const animated = (className: string) =>
			className.replace(SLIDE, `${SLIDE} motion-safe:transition motion-safe:duration-sheet`);
		expect(
			{
				whileZoomed,
				underMenu,
				swiped,
				afterKey: state(),
			},
		).toStrictEqual(
			{
				whileZoomed:
				{
					count: "1 of 3",
					touchAction: "",
					slides: [ZOOMED_SLIDE, HIDDEN_SLIDE, HIDDEN_SLIDE],
				},
				underMenu: "1 of 3",
				swiped:
				{
					count: "2 of 3",
					touchAction: "pan-y pinch-zoom",
					slides: [NEIGHBOUR_SLIDE, ACTIVE_SLIDE, NEIGHBOUR_SLIDE].map(animated),
				},
				afterKey:
				{
					count: "3 of 3",
					touchAction: "pan-y pinch-zoom",
					slides: [NEIGHBOUR_SLIDE, NEIGHBOUR_SLIDE, ACTIVE_SLIDE],
				},
			},
		);
	});

	it("selects a neighbour when it is clicked, without closing", () =>
	{
		const {viewer, onClose} = open(0);
		const before = count(viewer);
		fireEvent.click(
			slides(viewer)[1]!,
			{
				clientX: 500,
				clientY: 300,
			},
		);
		expect(
			{
				before,
				after: count(viewer),
				closed: onClose.mock.calls.length,
			},
		).toStrictEqual(
			{
				before: "1 of 3",
				after: "2 of 3",
				closed: 0,
			},
		);
	});

	it("stops at the ends instead of wrapping, with the end button inert and both bands drawn in a dark scope", () =>
	{
		const {viewer} = open(0);
		const previous = screen.getByRole(
			"button",
			{
				name: "Previous image",
			},
		);
		const next = screen.getByRole(
			"button",
			{
				name: "Next image",
			},
		);
		fireEvent.click(previous);
		const atStart =
		{
			count: count(viewer),
			previous: previous.getAttribute("aria-disabled"),
			next: next.getAttribute("aria-disabled"),
		};
		fireEvent.click(next);
		fireEvent.click(next);
		fireEvent.click(next);
		const atEnd =
		{
			count: count(viewer),
			previous: previous.getAttribute("aria-disabled"),
			next: next.getAttribute("aria-disabled"),
		};
		expect(
			{
				atStart,
				atEnd,
				bands: bands(viewer),
			},
		).toStrictEqual(
			{
				atStart:
				{
					count: "1 of 3",
					previous: "true",
					next: "false",
				},
				atEnd:
				{
					count: "3 of 3",
					previous: "false",
					next: "true",
				},
				bands: [
					HEADER_BAND,
					{
						scope: DARK_SCOPE,
						band: [UNCAPTIONED_FOOTER],
						controls: [
							{
								name: "Previous image",
								className: PAGER_BUTTON,
								icon: ICON_20,
							},
							{
								name: "3 of 3",
								className: "px-2 text-body text-white/80 tabular-nums select-none",
								icon: undefined,
							},
							{
								name: "Next image",
								className: PAGER_BUTTON,
								icon: ICON_20,
							},
						],
					},
				],
			},
		);
	});

	it("announces the position politely and atomically", () =>
	{
		const {viewer} = open(1);
		const label = viewer.querySelector("[aria-live]")!;
		expect(
			{
				text: label.textContent,
				live: label.getAttribute("aria-live"),
				atomic: label.getAttribute("aria-atomic"),
			},
		).toStrictEqual(
			{
				text: "2 of 3",
				live: "polite",
				atomic: "true",
			},
		);
	});

	it("moves right with ArrowRight", () =>
	{
		const {viewer} = open(0);
		fireEvent.keyDown(
			viewer,
			{
				key: "ArrowRight",
			},
		);
		expect(count(viewer)).toBe("2 of 3");
	});

	it("moves left with ArrowLeft and stops at the first image", () =>
	{
		const {viewer} = open(1);
		fireEvent.keyDown(
			viewer,
			{
				key: "ArrowLeft",
			},
		);
		fireEvent.keyDown(
			viewer,
			{
				key: "ArrowLeft",
			},
		);
		expect(count(viewer)).toBe("1 of 3");
	});

	it("jumps to the last image with End", () =>
	{
		const {viewer} = open(0);
		fireEvent.keyDown(
			viewer,
			{
				key: "End",
			},
		);
		expect(count(viewer)).toBe("3 of 3");
	});

	it("jumps to the first image with Home", () =>
	{
		const {viewer} = open(2);
		fireEvent.keyDown(
			viewer,
			{
				key: "Home",
			},
		);
		expect(count(viewer)).toBe("1 of 3");
	});

	it("closes on Escape", () =>
	{
		const {viewer, onClose} = open(0);
		fireEvent.keyDown(
			viewer,
			{
				key: "Escape",
			},
		);
		expect(onClose.mock.calls.length).toBe(1);
	});

	it("closes on a backdrop click but not on the active image, the pager or the rest of the footer band", () =>
	{
		const {viewer, onClose} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		// Zooms, then fits again: while zoomed the backdrop would only unzoom.
		fireEvent.click(img);
		fireEvent.click(img);
		const pager = viewer.querySelector("[aria-live]")!.parentElement!;
		fireEvent.click(pager);
		fireEvent.click(pager.parentElement!);
		const beforeBackdrop = onClose.mock.calls.length;
		fireEvent.click(viewer);
		expect(
			{
				beforeBackdrop,
				after: onClose.mock.calls.length,
			},
		).toStrictEqual(
			{
				beforeBackdrop: 0,
				after: 1,
			},
		);
	});

	it("shows a toast above the viewer, whose card and buttons can be pressed without closing it", async () =>
	{
		const onClose = vi.fn<() => void>();
		const onAction = vi.fn<() => void>();
		let showToast: ReturnType<typeof useToast> | undefined;
		function ToastHandle()
		{
			showToast = useToast();
			return null;
		}
		render(
			<ToastProvider>
				<ToastHandle />
				<Harness images={IMAGES} initial={0} onClose={onClose} />
			</ToastProvider>,
		);
		const picture = zoomTarget();
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				requestAnimationFrame(resolve);
			});
		});
		picture.focus();
		const show = (message: string) =>
		{
			act(() =>
			{
				showToast!(
					{
						message,
						kind: "success",
						action:
						{
							label: "Undo",
							onAction,
						},
					},
				);
			});
			return document.querySelector<HTMLElement>("[data-toast]")!;
		};
		const press = (element: HTMLElement) =>
		{
			fireEvent.pointerDown(
				element,
				{
					button: 0,
					pointerType: "mouse",
				},
			);
			fireEvent.mouseDown(element);
			act(() =>
			{
				element.focus();
			});
			fireEvent.pointerUp(element);
			fireEvent.mouseUp(element);
			fireEvent.click(
				element,
				{
					detail: 1,
				},
			);
		};
		const first = show("First toast");
		const viewport = first.closest<HTMLElement>("[data-cds=Toast]")!;
		const layers =
		{
			toast: viewport.style.zIndex,
			hidden: first.closest("[inert], [aria-hidden=true]"),
		};
		press(first);
		const cardKeepsFocus = document.activeElement === first;
		press(first.querySelector<HTMLElement>("[data-cds=Button]")!);
		const afterAction =
		{
			actions: onAction.mock.calls.length,
			toasts: document.querySelectorAll("[data-toast]").length,
			focusBack: document.activeElement === picture,
		};
		press(show("Second toast").querySelector<HTMLElement>("button[aria-label=Dismiss]")!);
		expect(
			{
				layers,
				cardKeepsFocus,
				afterAction,
				afterDismiss:
				{
					actions: onAction.mock.calls.length,
					toasts: document.querySelectorAll("[data-toast]").length,
					focusBack: document.activeElement === picture,
				},
				closes: onClose.mock.calls.length,
			},
		).toStrictEqual(
			{
				layers:
				{
					toast: "9000",
					hidden: null,
				},
				cardKeepsFocus: true,
				afterAction:
				{
					actions: 1,
					toasts: 0,
					focusBack: true,
				},
				afterDismiss:
				{
					actions: 1,
					toasts: 0,
					focusBack: true,
				},
				closes: 0,
			},
		);
	});

	it("draws no footer, pager or bottom gradient, and takes no swipes, for a single uncaptioned image", () =>
	{
		const {viewer} = open(0, IMAGES.slice(0, 1));
		expect(
			{
				children: [...viewer.children].map((child) => child.tagName),
				bands: bands(viewer),
				popup: viewer.getAttribute("class"),
				touchAction: viewer.style.touchAction,
			},
		).toStrictEqual(
			{
				popup: "fixed inset-0 overflow-clip outline-none bg-black/80 image-viewer",
				touchAction: "",
				children: ["H2", "DIV", "DIV"],
				bands: [HEADER_BAND],
			},
		);
	});
});

const CAPTION_BDI = "block truncate text-body text-white/80 max-sm:mx-auto sm:max-w-[calc(50vw-7rem)]";

/** Each rendered picture button's accessible description: the text of the element its `aria-describedby` names. */
function descriptions(viewer: HTMLElement)
{
	return slides(viewer).map((slide) =>
	{
		const id = pictureButton(slide).getAttribute("aria-describedby");
		return id === null ? null : document.getElementById(id)?.textContent;
	});
}

describe("ImageViewer failed image and menu key", () =>
{
	function pictureOf(viewer: HTMLElement)
	{
		const picture = slides(viewer)[0]!.querySelector<HTMLElement>("[aria-label]")!;
		return {
			role: picture.getAttribute("role"),
			name: picture.getAttribute("aria-label"),
			pressed: picture.getAttribute("aria-pressed"),
			tabIndex: picture.getAttribute("tabindex"),
			image: picture.querySelector("img")?.getAttribute("src"),
			alert: picture.querySelector("[role=alert]")?.textContent,
		};
	}

	it("says Image unavailable in a group named by the alt when the image fails, until its src changes", () =>
	{
		vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
		const viewerOf = (src: string) => (
			<ImageViewer
				images={[
					{
						key: "a",
						src,
						label: "Alpha",
					},
				]}
				index={0}
				onIndexChange={() => undefined}
				onClose={() => undefined}
			/>
		);
		const {rerender} = render(viewerOf("/a.png"));
		const viewer = screen.getByRole("dialog");
		const before = pictureOf(viewer);
		fireEvent.error(slides(viewer)[0]!.querySelector("img")!);
		const failed = pictureOf(viewer);
		rerender(viewerOf("/a2.png"));
		const shown =
		{
			role: "button",
			name: "Zoom image: Alpha",
			pressed: "false",
			tabIndex: "0",
			image: "/a.png",
			alert: undefined,
		};
		expect(
			{
				before,
				failed,
				replaced: pictureOf(viewer),
			},
		).toStrictEqual(
			{
				before: shown,
				failed:
				{
					role: "group",
					name: "Alpha",
					pressed: null,
					tabIndex: "-1",
					image: undefined,
					alert: "Image unavailable",
				},
				replaced:
				{
					...shown,
					image: "/a2.png",
				},
			},
		);
	});

	it("opens the image menu at the image's centre from the menu key on the picture button", () =>
	{
		const {viewer} = open(0);
		const img = slides(viewer)[0]!.querySelector("img")!;
		vi.spyOn(img, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 150, 400, 300));
		const points: [number, number][] = [];
		img.addEventListener("contextmenu", (event) =>
		{
			points.push([event.clientX, event.clientY]);
		});
		const browserMenu = fireEvent.contextMenu(zoomTarget());
		expect(
			{
				browserMenu,
				points,
				rows: screen.getAllByRole("menuitem").map((row) => row.textContent),
			},
		).toStrictEqual(
			{
				browserMenu: false,
				points: [[500, 300]],
				rows: ["Copy image", "Save image"],
			},
		);
	});
});

describe("ImageViewer captions", () =>
{
	it("renders the caption row for a single captioned image, with no pager", () =>
	{
		const {viewer} = open(0, IMAGES.slice(0, 1), ["Read"]);
		const bdi = viewer.querySelector("bdi");
		const row = bdi?.parentElement?.parentElement;
		expect(
			{
				row: row?.className,
				slot: bdi?.parentElement?.className,
				slots: row?.children.length,
				caption: bdi?.className,
				title: bdi?.title,
				descriptions: descriptions(viewer),
				pager: viewer.querySelector("[aria-live]"),
				popup: viewer.getAttribute("class"),
			},
		).toStrictEqual(
			{
				popup: "fixed inset-0 overflow-clip outline-none bg-black/80 image-viewer image-viewer-with-footer",
				row: FOOTER,
				slot: "flex min-w-0 items-center",
				slots: 1,
				caption: CAPTION_BDI,
				title: "Read",
				descriptions: ["Read"],
				pager: null,
			},
		);
	});

	it("captions the active slide and keeps the pager for several images", () =>
	{
		const {viewer} = open(0, IMAGES, ["Read a.png", "Read b.png", undefined]);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Next image",
				},
			),
		);
		expect(
			{
				caption: viewer.querySelector("bdi")?.textContent,
				descriptions: descriptions(viewer),
				count: count(viewer),
				popup: viewer.getAttribute("class"),
			},
		).toStrictEqual(
			{
				popup: "fixed inset-0 overflow-clip outline-none bg-black/80 image-viewer image-viewer-carousel image-viewer-with-footer image-viewer-with-attribution",
				caption: "Read b.png",
				descriptions: [null, "Read b.png", null],
				count: "2 of 3",
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Next image",
				},
			),
		);
		expect(
			{
				caption: viewer.querySelector("bdi"),
				descriptions: descriptions(viewer),
				count: count(viewer),
			},
		).toStrictEqual(
			{
				caption: null,
				descriptions: [null, null, null],
				count: "3 of 3",
			},
		);
	});

	it("keeps pager clicks inside the caption row from closing the viewer", () =>
	{
		const {viewer, onClose} = open(0, IMAGES.slice(0, 1), ["Read"]);
		fireEvent.click(viewer.querySelector("bdi")!);
		expect(onClose).not.toHaveBeenCalled();
	});
});

const TILE_RECTS = [
	new DOMRect(10, 20, 100, 50),
	new DOMRect(120, 20, 60, 50),
	// Scrolled out above the window.
	new DOMRect(10, -90, 100, 50),
];
const PICTURE_RECT = new DOMRect(300, 150, 400, 300);

const tiles: HTMLImageElement[] = [];

function TileHarness({onClose}: {onClose: () => void})
{
	const [shown, setShown] = useState(true);
	const [index, setIndex] = useState(0);
	if (!shown) return null;
	return (
		<ImageViewer
			images={IMAGES}
			index={index}
			originEl={(index) => tiles[index] ?? null}
			onIndexChange={setIndex}
			onClose={() =>
			{
				onClose();
				setShown(false);
			}}
		/>
	);
}

/** One focusable tile image per picture, and a laid-out window for the flight to measure. */
function makeTiles()
{
	for (const image of IMAGES)
	{
		const tile = document.createElement("img");
		tile.src = image.src;
		tile.tabIndex = 0;
		tiles.push(tile);
		document.body.append(tile);
	}
	vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
	{
		const tile = tiles.findIndex((candidate) => candidate === this);
		if (tile !== -1) return TILE_RECTS[tile]!;
		return this.closest("[data-viewer-slide]") !== null && this.tagName === "IMG" ? PICTURE_RECT : new DOMRect();
	});
	return tiles;
}

/** What an animation ran on: the dialog, a tile, the picture, or a node the flight added to the body. */
function animatedName(element: Element): string
{
	const tile = tiles.findIndex((candidate) => candidate === element);
	if (tile !== -1) return `tile ${tile}`;
	if (element.getAttribute("role") === "dialog") return "dialog";
	if (element.closest("[data-viewer-slide]") !== null) return "picture";
	return element.tagName === "IMG" ? `clone of ${element.getAttribute("src")}` : "backdrop";
}

function stubMotion(reduce: boolean)
{
	vi.stubGlobal("matchMedia", (query: string) => (
	{
		matches: reduce && query === "(prefers-reduced-motion: reduce)",
		media: query,
		addEventListener: () => undefined,
		removeEventListener: () => undefined,
	}));
	const calls:
	{
		on: string;
		keyframes: unknown;
		options: unknown;
	}[] = [];
	const cancelled: string[] = [];
	const running:
	{
		onfinish: (() => void) | null;
	}[] = [];
	Object.defineProperty(
		Element.prototype,
		"animate",
		{
			configurable: true,
			value(this: Element, keyframes: unknown, options: unknown)
			{
				const on = animatedName(this);
				calls.push(
					{
						on,
						keyframes,
						options,
					},
				);
				const animation =
				{
					onfinish: null,
					cancel: () =>
					{
						cancelled.push(on);
					},
				};
				running.push(animation);
				return animation;
			},
		},
	);
	return {
		calls,
		cancelled,
		finish: () =>
		{
			for (const animation of running.splice(0)) animation.onfinish?.();
		},
	};
}

/** The nodes the flight added to the body. */
function flightNodes()
{
	return [...document.body.querySelectorAll<HTMLElement>(":scope > .fixed")].map((node) => (
	{
		className: node.className,
		hidden: node.getAttribute("aria-hidden"),
		alt: node.getAttribute("alt"),
		zIndex: node.style.zIndex,
	}));
}

async function close()
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Close",
			},
		),
	);
	await act(async () => Promise.resolve());
}

function box(rect: DOMRect)
{
	return {
		left: `${rect.left}px`,
		top: `${rect.top}px`,
		width: `${rect.width}px`,
		height: `${rect.height}px`,
		objectPosition: "50% 50%",
	};
}

const HELD =
{
	opacity: [0, 0],
};
const FLIGHT_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const CLONE =
{
	className: "pointer-events-none fixed max-w-none rounded-md object-cover",
	hidden: "true",
	alt: "",
	zIndex: "2147483000",
};
const BACKDROP =
{
	className: "pointer-events-none fixed inset-0",
	hidden: "true",
	alt: null,
	zIndex: "2147483000",
};
const DIALOG_FADE_IN =
{
	on: "dialog",
	keyframes:
	{
		opacity: [0, 1],
	},
	options:
	{
		duration: 350,
		easing: "ease",
		fill: "backwards",
	},
};
const BACKDROP_FADE_OUT =
{
	on: "backdrop",
	keyframes: [
		{
			opacity: 0,
		},
	],
	options:
	{
		duration: 250,
		easing: "ease",
		fill: "both",
	},
};

function flight(src: string, from: object, to: object, duration: number)
{
	return {
		on: `clone of ${src}`,
		keyframes: [from, to],
		options:
		{
			duration,
			easing: FLIGHT_EASING,
			fill: "both",
		},
	};
}

describe("ImageViewer focus and flight", () =>
{
	afterEach(async () =>
	{
		// Unmounting plays the close, a microtask later: let it use this test's stubs.
		cleanup();
		await act(async () => Promise.resolve());
		vi.unstubAllGlobals();
		Reflect.deleteProperty(Element.prototype, "animate");
		document.documentElement.removeAttribute("data-reduce-motion");
		for (const tile of tiles.splice(0)) tile.remove();
		for (const node of document.body.querySelectorAll(":scope > .fixed")) node.remove();
	});

	it("focuses the active picture button after ArrowRight when focus was on body", () =>
	{
		const {viewer} = open(0);
		(document.activeElement as HTMLElement | null)?.blur();
		fireEvent.keyDown(
			viewer,
			{
				key: "ArrowRight",
			},
		);
		expect(document.activeElement).toBe(pictureButton(slides(viewer)[1]!));
	});

	it("leaves focus on the pager button that changed the index", () =>
	{
		open(0);
		const next = screen.getByRole(
			"button",
			{
				name: "Next image",
			},
		);
		next.focus();
		fireEvent.click(next);
		expect(document.activeElement).toBe(next);
	});

	it.each([
		{
			opened: "by mouse",
			focusVisible: false,
			options:
			{
				preventScroll: true,
				focusVisible: false,
			},
		},
		{
			opened: "from the keyboard",
			focusVisible: true,
			options:
			{
				preventScroll: true,
			},
		},
	])(
		"returns focus to a tile opened $opened, with no ring the opener did not have",
		async ({focusVisible, options}) =>
		{
			const [tile] = makeTiles();
			tile!.focus();
			// jsdom decides :focus-visible from earlier tests' events, so pin it.
			const matches = tile!.matches.bind(tile);
			vi.spyOn(tile!, "matches").mockImplementation((selector) =>
				selector === ":focus-visible" ? focusVisible : matches(selector),
			);
			const focus = vi.spyOn(tile!, "focus");
			const onClose = vi.fn<() => void>();
			render(<TileHarness onClose={onClose} />);
			await close();
			expect(
				{
					closed: onClose.mock.calls.length,
					focused: document.activeElement === tile,
					focusCalls: focus.mock.calls,
				},
			).toStrictEqual(
				{
					closed: 1,
					focused: true,
					focusCalls: [[options]],
				},
			);
		},
	);

	it.each([
		{
			by: "prefers-reduced-motion",
			os: true,
			attribute: "false",
		},
		{
			by: "html[data-reduce-motion=true] with no OS preference",
			os: false,
			attribute: "true",
		},
	])("animates nothing under $by", async ({os, attribute}) =>
	{
		makeTiles();
		const {calls} = stubMotion(os);
		document.documentElement.setAttribute("data-reduce-motion", attribute);
		render(<TileHarness onClose={() => undefined} />);
		await close();
		expect(
			{
				calls,
				nodes: flightNodes(),
			},
		).toStrictEqual(
			{
				calls: [],
				nodes: [],
			},
		);
	});

	it("flies a clone from the tile to the picture on open, and back to the shown image's tile on close", async () =>
	{
		makeTiles();
		const {calls, cancelled, finish} = stubMotion(false);
		render(<TileHarness onClose={() => undefined} />);
		const opening =
		{
			calls: calls.splice(0),
			nodes: flightNodes(),
		};
		finish();
		const landed = flightNodes();
		fireEvent.keyDown(
			screen.getByRole("dialog"),
			{
				key: "ArrowRight",
			},
		);
		const whileOpen = [...cancelled];
		await close();
		const closing =
		{
			calls: calls.splice(0),
			nodes: flightNodes(),
			cancelled,
		};
		finish();
		expect(
			{
				opening,
				landed,
				whileOpen,
				closing,
				closed: flightNodes(),
			},
		).toStrictEqual(
			{
				opening:
				{
					calls: [
						DIALOG_FADE_IN,
						flight("/a.png", box(TILE_RECTS[0]!), box(PICTURE_RECT), 350),
						{
							on: "picture",
							keyframes: HELD,
							options: 350,
						},
						{
							on: "tile 0",
							keyframes: HELD,
							options:
							{
								fill: "both",
							},
						},
					],
					nodes: [CLONE],
				},
				landed: [],
				whileOpen: [],
				closing:
				{
					calls: [
						BACKDROP_FADE_OUT,
						flight("/b.png", box(PICTURE_RECT), box(TILE_RECTS[1]!), 250),
						{
							on: "tile 1",
							keyframes: HELD,
							options: 250,
						},
					],
					nodes: [BACKDROP, CLONE],
					cancelled: ["tile 0"],
				},
				closed: [],
			},
		);
	});

	it("fades the picture in place on close when its tile is out of the window", async () =>
	{
		makeTiles();
		const {calls} = stubMotion(false);
		render(<TileHarness onClose={() => undefined} />);
		fireEvent.keyDown(
			screen.getByRole("dialog"),
			{
				key: "End",
			},
		);
		calls.length = 0;
		await close();
		expect(calls).toStrictEqual([
			BACKDROP_FADE_OUT,
			flight(
				"/c.png",
				box(PICTURE_RECT),
				{
					...box(PICTURE_RECT),
					opacity: 0,
				},
				250,
			),
			{
				on: "tile 2",
				keyframes: HELD,
				options: 250,
			},
		]);
	});

	it("only fades the dialog in when there is no tile", () =>
	{
		const {calls} = stubMotion(false);
		open(0);
		expect(calls).toStrictEqual([DIALOG_FADE_IN]);
	});
});
