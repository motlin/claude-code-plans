// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {ArtifactFramePool} from "../src/lib/artifact-frame-pool";

const PEN_STYLE =
	"position:fixed;top:0;left:-10000px;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict";

/** jsdom has no `moveBefore`; this stand-in moves like `insertBefore`, as Chrome's state-preserving move does. */
function stubMoveBefore()
{
	Object.defineProperty(
		Element.prototype,
		"moveBefore",
		{
			configurable: true,
			value(this: Element, node: Node, child: Node | null)
			{
				this.insertBefore(node, child);
			},
		},
	);
}

function slot(): HTMLDivElement
{
	const element = document.createElement("div");
	document.body.append(element);
	return element;
}

function source(name: string, version = 1)
{
	return {
		key: `${name}:${version}`,
		src: `/source/${name}`,
		title: `Title ${name}`,
	};
}

/** Shows a frame of the given laid-out size (jsdom has no layout), then leaves it. */
function visit(pool: ArtifactFramePool, name: string, version = 1): HTMLIFrameElement
{
	const place = slot();
	const frame = pool.hold(place, source(name, version));
	Object.defineProperties(
		frame,
		{
			offsetWidth:
			{
				configurable: true,
				value: 984,
			},
			offsetHeight:
			{
				configurable: true,
				value: 761,
			},
		},
	);
	pool.release(place);
	place.remove();
	return frame;
}

function pens(): Element[]
{
	return [...document.querySelectorAll("body > [data-persistent-frame-pen]")];
}

function parkedSources(): Array<string | null>
{
	return [...document.querySelectorAll("[data-persistent-frame-pen] > iframe")].map((frame) =>
		frame.getAttribute("src"),
	);
}

beforeEach(() =>
{
	vi.useFakeTimers();
	stubMoveBefore();
});

afterEach(() =>
{
	vi.runAllTimers();
	vi.useRealTimers();
	Reflect.deleteProperty(Element.prototype, "moveBefore");
	document.body.replaceChildren();
});

describe("ArtifactFramePool, as upstream's laid-out frame pen", () =>
{
	it("parks a released frame at its last size and gives the same element back to a new slot", () =>
	{
		const pool = new ArtifactFramePool();
		const frame = visit(pool, "a");
		const parked = pens().map((pen) => pen.outerHTML);
		const again = slot();
		const returned = pool.hold(again, source("a"));

		expect(
			{
				parked,
				sameElement: returned === frame,
				slot: again.innerHTML,
				pens: pens().map((pen) => pen.outerHTML),
			},
		).toStrictEqual(
			{
				parked: [
					`<div data-persistent-frame-pen="laid-out" inert="" style="${PEN_STYLE}"><iframe sandbox="allow-scripts" class="h-full w-full border-0 bg-white select-none" src="/source/a" title="Title a" style="width: 984px; height: 761px;"></iframe></div>`,
				],
				sameElement: true,
				slot: '<iframe sandbox="allow-scripts" class="h-full w-full border-0 bg-white select-none" src="/source/a" title="Title a" style=""></iframe>',
				pens: [`<div data-persistent-frame-pen="laid-out" inert="" style="${PEN_STYLE}"></div>`],
			},
		);
	});

	it("keeps the two frames parked last, and drops a source's old version once a new one is held", () =>
	{
		const pool = new ArtifactFramePool();
		visit(pool, "a");
		const old = visit(pool, "b");
		const two = parkedSources();
		visit(pool, "c");
		const three = parkedSources();
		const place = slot();
		const edited = pool.hold(place, source("b", 2));

		expect(
			{
				two,
				three,
				editedIsNew: edited !== old,
				oldConnected: old.isConnected,
				afterEdit: parkedSources(),
			},
		).toStrictEqual(
			{
				two: ["/source/a", "/source/b"],
				three: ["/source/b", "/source/c"],
				editedIsNew: true,
				oldConnected: false,
				afterEdit: ["/source/c"],
			},
		);
	});

	it("drops a parked frame after five minutes, unless it was held again", () =>
	{
		const pool = new ArtifactFramePool();
		visit(pool, "a");
		const held = visit(pool, "b");
		vi.advanceTimersByTime(299_999);
		const before = parkedSources();
		pool.hold(slot(), source("b"));
		vi.advanceTimersByTime(1);

		expect(
			{
				before,
				after: parkedSources(),
				heldConnected: held.isConnected,
			},
		).toStrictEqual(
			{
				before: ["/source/a", "/source/b"],
				after: [],
				heldConnected: true,
			},
		);
	});

	it("blurs a focused frame as it parks, and drops a parked frame that takes the keyboard", () =>
	{
		const pool = new ArtifactFramePool();
		const place = slot();
		const frame = pool.hold(place, source("a"));
		frame.focus();
		const focusedInSlot = document.activeElement === frame;
		window.dispatchEvent(new Event("blur"));
		const shownKept = frame.parentNode === place;
		pool.release(place);
		const focusedAfterPark = document.activeElement === frame;
		window.dispatchEvent(new Event("blur"));
		const quietKept = parkedSources();
		frame.focus();
		window.dispatchEvent(new Event("blur"));

		expect(
			{
				focusedInSlot,
				shownKept,
				focusedAfterPark,
				quietKept,
				focused: document.activeElement,
				parked: parkedSources(),
			},
		).toStrictEqual(
			{
				focusedInSlot: true,
				shownKept: true,
				focusedAfterPark: false,
				quietKept: ["/source/a"],
				focused: document.body,
				parked: [],
			},
		);
	});

	it("removes a released frame and makes no pen without moveBefore", () =>
	{
		Reflect.deleteProperty(Element.prototype, "moveBefore");
		const frame = visit(new ArtifactFramePool(), "a");

		expect(
			{
				connected: frame.isConnected,
				pens: pens(),
			},
		).toStrictEqual(
			{
				connected: false,
				pens: [],
			},
		);
	});
});
