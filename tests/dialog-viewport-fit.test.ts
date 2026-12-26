// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {type DialogViewportHost, fitStyle, installDialogViewportFit, viewportFit} from "../src/lib/dialog-viewport-fit";

const TOP_500 = "calc(254px - max(8px, env(safe-area-inset-bottom, 0px)) / 2)";
const MAX_HEIGHT_500 = "calc(492px - max(8px, env(safe-area-inset-bottom, 0px)))";

class FakeVisualViewport extends EventTarget
{
	height = 800;
	offsetTop = 0;
	scale = 1;
}

function makeHost()
{
	const visualViewport = new FakeVisualViewport();
	const frames = new Map<number, () => void>();
	let nextFrame = 1;
	const host: DialogViewportHost =
	{
		visualViewport,
		document,
		requestAnimationFrame: (callback) =>
		{
			frames.set(nextFrame, () =>
			{
				callback(0);
			});
			return nextFrame++;
		},
		cancelAnimationFrame: (frame) =>
		{
			frames.delete(frame);
		},
	};
	return {
		host,
		frames,
		resize: (height: number) =>
		{
			visualViewport.height = height;
			visualViewport.dispatchEvent(new Event("resize"));
			visualViewport.dispatchEvent(new Event("scroll"));
		},
		runFrames: () =>
		{
			const pending = [...frames.values()];
			frames.clear();
			for (const run of pending) run();
			return pending.length;
		},
	};
}

function inlineStyles(popup: HTMLElement)
{
	return Object.fromEntries(
		["top", "max-height", "min-height"].map((name) => [
			name,
			[popup.style.getPropertyValue(name), popup.style.getPropertyPriority(name)],
		]),
	);
}

const FITTED =
{
	top: [TOP_500, "important"],
	"max-height": [MAX_HEIGHT_500, "important"],
	"min-height": ["0px", "important"],
};
const BARE =
{
	top: ["", ""],
	"max-height": ["", ""],
	"min-height": ["", ""],
};

describe("viewportFit and fitStyle (upstream PO/Pf and s_)", () =>
{
	it("measures a keyboard-sized shrink at scale 1 and nothing else", () =>
	{
		const fit = (height: number, scale: number, offsetTop = 0) =>
			viewportFit(
				{
					clientHeight: 800,
					viewport:
					{
						height,
						offsetTop,
						scale,
					},
				},
			);
		expect([fit(500, 1), fit(500, 1, 100), fit(700, 1), fit(680, 1), fit(500, 1.5)]).toStrictEqual([
			{
				inset: 300,
				visible: 500,
				offset: 0,
			},
			{
				inset: 200,
				visible: 500,
				offset: 100,
			},
			null,
			null,
			null,
		]);
	});

	it("centers and caps the popup in the visible area, unless too little is visible", () =>
	{
		const style = (visible: number, offset: number) =>
			fitStyle(
				{
					inset: 0,
					visible,
					offset,
				},
			);
		expect([style(500, 0), style(500, 100), style(200, 0), fitStyle(null)]).toStrictEqual([
			{
				top: TOP_500,
				maxHeight: MAX_HEIGHT_500,
			},
			{
				top: "calc(354px - max(8px, env(safe-area-inset-bottom, 0px)) / 2)",
				maxHeight: MAX_HEIGHT_500,
			},
			undefined,
			undefined,
		]);
	});
});

describe("installDialogViewportFit (upstream l2)", () =>
{
	let popup: HTMLElement;
	let input: HTMLInputElement;
	let button: HTMLButtonElement;
	let uninstall: (() => void) | undefined;

	beforeEach(() =>
	{
		vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
		popup = document.createElement("div");
		input = document.createElement("input");
		button = document.createElement("button");
		popup.append(input, button);
		document.body.append(popup);
	});

	afterEach(() =>
	{
		uninstall?.();
		uninstall = undefined;
		popup.remove();
		vi.restoreAllMocks();
	});

	it("fits after one frame while a field has focus, holds the fit on blur, and restores when the viewport grows back", () =>
	{
		popup.style.setProperty("max-height", "70px");
		const {host, resize, runFrames} = makeHost();
		uninstall = installDialogViewportFit(popup, host);
		const steps: unknown[] = [];
		const record = (frames: number) => steps.push([frames, inlineStyles(popup)]);
		const initial =
		{
			...BARE,
			"max-height": ["70px", ""],
		};

		button.focus();
		resize(500);
		record(runFrames());
		resize(800);
		input.focus();
		resize(500);
		record(0);
		record(runFrames());
		button.focus();
		record(runFrames());
		resize(800);
		record(runFrames());
		resize(500);
		record(runFrames());

		expect(steps).toStrictEqual([
			[0, initial],
			[0, initial],
			[1, FITTED],
			[0, FITTED],
			[1, initial],
			[0, initial],
		]);
	});

	it("fits at once when a field gains focus with the keyboard already up, and cleans up on uninstall", () =>
	{
		const {host, frames, resize} = makeHost();
		resize(500);
		input.focus();
		uninstall = installDialogViewportFit(popup, host);
		const fitted = inlineStyles(popup);
		resize(450);
		const pending = frames.size;
		uninstall();
		uninstall = undefined;
		resize(400);
		expect(
			{
				fitted,
				pending,
				after: inlineStyles(popup),
				frames: frames.size,
			},
		).toStrictEqual(
			{
				fitted: FITTED,
				pending: 1,
				after: BARE,
				frames: 0,
			},
		);
	});

	it("leaves a popup positioned by its own inline transform alone", () =>
	{
		popup.style.setProperty("transform", "translateY(10px)");
		const {host, resize, runFrames} = makeHost();
		uninstall = installDialogViewportFit(popup, host);
		input.focus();
		resize(500);
		runFrames();
		expect([inlineStyles(popup), popup.style.transform]).toStrictEqual([BARE, "translateY(10px)"]);
	});

	it("hands the popup back when other code positions it mid-fit", () =>
	{
		const {host, resize, runFrames} = makeHost();
		uninstall = installDialogViewportFit(popup, host);
		input.focus();
		resize(500);
		runFrames();
		popup.style.setProperty("top", "30px");
		resize(450);
		runFrames();
		expect(inlineStyles(popup)).toStrictEqual(
			{
				...BARE,
				top: ["30px", ""],
			},
		);
	});

	it("scrolls the focused field into its scroller when the cap changes", () =>
	{
		popup.style.overflowY = "auto";
		vi.spyOn(popup, "scrollHeight", "get").mockReturnValue(600);
		vi.spyOn(popup, "clientHeight", "get").mockReturnValue(400);
		vi.spyOn(popup, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 400));
		const field = vi.spyOn(input, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 450, 100, 20));
		const {host, resize, runFrames} = makeHost();
		uninstall = installDialogViewportFit(popup, host);
		input.focus();
		const scrollTops: number[] = [];
		for (const [height, fieldTop] of [
			[500, 450],
			[450, -30],
			[450, 450],
		] as const)
		{
			field.mockReturnValue(new DOMRect(0, fieldTop, 100, 20));
			resize(height);
			runFrames();
			scrollTops.push(popup.scrollTop);
		}
		expect(scrollTops).toStrictEqual([78, 40, 40]);
	});

	it("is a no-op where the browser has no visualViewport", () =>
	{
		const {host} = makeHost();
		uninstall = installDialogViewportFit(
			popup,
			{
				...host,
				visualViewport: null,
			},
		);
		input.focus();
		expect(inlineStyles(popup)).toStrictEqual(BARE);
	});
});
