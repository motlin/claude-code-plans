// @vitest-environment jsdom

import {act, fireEvent, render} from "@testing-library/react";
import {ClawdMascot} from "../src/components/home/clawd-mascot";
import {loadClawdScene} from "../src/components/home/clawd/scenes";

/** Records what the scene canvas paints: each fillRect with its colour, since the last clearRect. */
function stubCanvas()
{
	const painted: string[] = [];
	const context =
	{
		canvas:
		{
			width: 160,
			height: 160,
		},
		fillStyle: "",
		resetTransform()
		{
		},
		setTransform()
		{
		},
		save()
		{
		},
		restore()
		{
		},
		beginPath()
		{
		},
		rect()
		{
		},
		clip()
		{
		},
		clearRect()
		{
			painted.length = 0;
		},
		fillRect(this: {fillStyle: string})
		{
			painted.push(this.fillStyle);
		},
	};
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement)
	{
		context.canvas = this;
		return context as unknown as CanvasRenderingContext2D;
	});
	return painted;
}

function zz(painted: string[]): number
{
	return painted.filter((color) => color === "rgb(139,139,139)").length;
}

async function idle(ms: number)
{
	await act(async () =>
	{
		await vi.advanceTimersByTimeAsync(ms);
	});
}

function snapshot()
{
	const canvas = document.querySelector("[data-page-clawd] canvas");
	return {
		canvas: canvas?.getAttribute("class") ?? null,
		size: canvas === null ? null : [(canvas as HTMLCanvasElement).width, (canvas as HTMLCanvasElement).height],
		mascotHidden: document.querySelector("[data-clawd-mascot]")?.classList.contains("invisible"),
	};
}

const BOX = "absolute right-[-13px] bottom-[calc(var(--cds-ring-outer,0px)-144px/11)] h-[80px] w-[80px]";

describe("ClawdMascot resting scenes", () =>
{
	// Load the scenes up front, so the component's lazy loads settle in a microtask within fake time.
	beforeAll(async () =>
	{
		await Promise.all([loadClawdScene("snooze"), loadClawdScene("stretch")]);
	});

	beforeEach(() =>
	{
		vi.useFakeTimers();
		vi.spyOn(document, "hasFocus").mockReturnValue(true);
		vi.stubGlobal("devicePixelRatio", 2);
		Object.defineProperty(
			HTMLElement.prototype,
			"clientWidth",
			{
				configurable: true,
				get: () => 80,
			},
		);
		Object.defineProperty(
			HTMLElement.prototype,
			"clientHeight",
			{
				configurable: true,
				get: () => 80,
			},
		);
	});

	afterEach(() =>
	{
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
		Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
		document.documentElement.removeAttribute("data-reduce-motion");
	});

	it("falls asleep after a focused idle minute, snoozes with a zz, and stretches awake on a press", async () =>
	{
		const painted = stubCanvas();
		render(<ClawdMascot />);

		const awake = snapshot();
		await idle(59_000);
		fireEvent.pointerDown(window);
		await idle(59_000);
		const stillAwake = snapshot();
		await idle(1000);
		const asleep = snapshot();
		const settlingZz = zz(painted);
		// Frame 10 (the loop's start) is the first with a z; the others follow 5 frames apart.
		await idle(1000);
		const firstZ = zz(painted);
		await idle(500);
		const secondZ = zz(painted);

		fireEvent.pointerDown(window);
		await idle(0);
		const stretching = snapshot();
		const stretchZz = zz(painted);
		await idle(6500);

		expect(
			{
				awake,
				stillAwake,
				asleep,
				settlingZz,
				firstZ,
				secondZ,
				stretching,
				stretchZz,
				after: snapshot(),
			},
		).toStrictEqual(
			{
				awake:
				{
					canvas: null,
					size: null,
					mascotHidden: false,
				},
				stillAwake:
				{
					canvas: null,
					size: null,
					mascotHidden: false,
				},
				asleep:
				{
					canvas: BOX,
					size: [160, 160],
					mascotHidden: true,
				},
				settlingZz: 0,
				firstZ: 5,
				secondZ: 10,
				stretching:
				{
					canvas: BOX,
					size: [160, 160],
					mascotHidden: true,
				},
				stretchZz: 0,
				after:
				{
					canvas: null,
					size: null,
					mascotHidden: false,
				},
			},
		);
	});

	it("stays awake under reduced motion", async () =>
	{
		stubCanvas();
		document.documentElement.setAttribute("data-reduce-motion", "true");
		render(<ClawdMascot />);

		await idle(120_000);

		expect(snapshot()).toStrictEqual(
			{
				canvas: null,
				size: null,
				mascotHidden: false,
			},
		);
	});

	it("never dozes off while the window is unfocused", async () =>
	{
		stubCanvas();
		vi.spyOn(document, "hasFocus").mockReturnValue(false);
		render(<ClawdMascot />);

		await idle(120_000);

		expect(snapshot().canvas).toBeNull();
	});
});
