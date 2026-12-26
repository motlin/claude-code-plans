// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	findCardActions,
	jumpControlShown,
	observeTranscriptEnd,
	type TranscriptEndState,
} from "../src/lib/transcript-end-observer";

class FakeIntersectionObserver
{
	static instances: FakeIntersectionObserver[] = [];

	readonly callback: IntersectionObserverCallback;
	readonly rootMargin: string;
	readonly root: Element | Document | null;
	disconnected = false;

	constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit)
	{
		this.callback = callback;
		this.rootMargin = options.rootMargin ?? "";
		this.root = options.root ?? null;
		FakeIntersectionObserver.instances.push(this);
	}

	observe()
	{
	}
	disconnect()
	{
		this.disconnected = true;
	}

	report(isIntersecting: boolean)
	{
		this.callback(
			[
				{
					isIntersecting,
				} as IntersectionObserverEntry,
			],
			this as unknown as IntersectionObserver,
		);
	}
}

class FakeResizeObserver
{
	static instances: FakeResizeObserver[] = [];

	readonly callback: ResizeObserverCallback;

	constructor(callback: ResizeObserverCallback)
	{
		this.callback = callback;
		FakeResizeObserver.instances.push(this);
	}

	observe()
	{
	}
	disconnect()
	{
	}

	resize()
	{
		this.callback([], this as unknown as ResizeObserver);
	}
}

function overlayOfHeight(height: () => number): HTMLElement
{
	const overlay = document.createElement("div");
	overlay.getBoundingClientRect = () =>
		(
		{
			height: height(),
		}) as DOMRect;
	return overlay;
}

const live = () => FakeIntersectionObserver.instances.filter((observer) => !observer.disconnected);

beforeEach(() =>
{
	FakeIntersectionObserver.instances = [];
	FakeResizeObserver.instances = [];
	vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() =>
{
	vi.unstubAllGlobals();
});

describe("observeTranscriptEnd (upstream y0)", () =>
{
	it("watches the sentinel 8px, 200px and 48px below the overlay top, rebuilding when the overlay resizes", () =>
	{
		let height = 0;
		const scroller = document.createElement("div");
		const observer = observeTranscriptEnd(
			{
				scroller,
				sentinel: document.createElement("div"),
				overlay: overlayOfHeight(() => height),
				isFollowing: () => false,
				nearEndHost: () => null,
				onChange: () =>
				{
				},
			},
		);
		const withoutOverlay = live().map((entry) => [entry.rootMargin, entry.root === scroller]);
		height = 329;
		FakeResizeObserver.instances[0]!.resize();
		const withOverlay = live().map((entry) => entry.rootMargin);
		observer.disconnect();

		expect(
			{
				withoutOverlay,
				withOverlay,
				afterDisconnect: live().length,
			},
		).toStrictEqual(
			{
				withoutOverlay: [
					["0px 0px 8px 0px", true],
					["0px 0px 200px 0px", true],
					["0px 0px 48px 0px", true],
				],
				withOverlay: ["0px 0px -321px 0px", "0px 0px -129px 0px", "0px 0px -281px 0px"],
				afterDisconnect: 0,
			},
		);
	});

	it("shows the jump control past 200px and the fade past 8px, neither while following, emitting only changes", () =>
	{
		let following = true;
		const states: TranscriptEndState[] = [];
		const observer = observeTranscriptEnd(
			{
				scroller: document.createElement("div"),
				sentinel: document.createElement("div"),
				overlay: null,
				isFollowing: () => following,
				nearEndHost: () => null,
				onChange: (state) =>
				{
					states.push(state);
				},
			},
		);
		const [fade, jump] = live();
		fade!.report(false);
		jump!.report(false);
		following = false;
		observer.refresh();
		jump!.report(true);

		expect(states).toStrictEqual([
			{
				following: false,
				showJumpControl: true,
				showBottomFade: true,
			},
			{
				following: false,
				showJumpControl: false,
				showBottomFade: true,
			},
		]);
	});

	it("shows the jump control past 48px while the place is marked, until the reader comes near the end or leaves the place (upstream iX's F)", () =>
	{
		const outcome = (
			steps: (parts: {
				near: FakeIntersectionObserver;
				scroller: Element;
				host: Element;
				refresh: () => void;
			}) => void,
		) =>
		{
			FakeIntersectionObserver.instances = [];
			const scroller = document.createElement("div");
			scroller.scrollTop = 1_000;
			const host = document.createElement("div");
			host.setAttribute("data-jump-near-end", "1000");
			const shown: boolean[] = [];
			const {refresh} = observeTranscriptEnd(
				{
					scroller,
					sentinel: document.createElement("div"),
					overlay: null,
					isFollowing: () => false,
					nearEndHost: () => host,
					onChange: (state) =>
					{
						shown.push(state.showJumpControl);
					},
				},
			);
			steps(
				{
					near: live()[2]!,
					scroller,
					host,
					refresh,
				},
			);
			return {
				shown,
				marked: host.hasAttribute("data-jump-near-end"),
			};
		};

		expect(
			{
				farEnough: outcome(({near}) =>
				{
					near.report(false);
				}),
				grows: outcome(({near}) =>
				{
					near.report(true);
					near.report(false);
				}),
				scrollsALittle: outcome(({near, scroller, refresh}) =>
				{
					near.report(false);
					scroller.scrollTop = 990;
					refresh();
				}),
				comesNear: outcome(({near}) =>
				{
					near.report(false);
					near.report(true);
				}),
				scrollsOut: outcome(({near, scroller}) =>
				{
					near.report(true);
					scroller.scrollTop = 900;
					near.report(false);
				}),
				pressesThenGrows: outcome(({near, host}) =>
				{
					near.report(true);
					host.setAttribute("data-jump-near-end", "");
					near.report(false);
				}),
			},
		).toStrictEqual(
			{
				farEnough:
				{
					shown: [true],
					marked: true,
				},
				grows:
				{
					shown: [true],
					marked: true,
				},
				scrollsALittle:
				{
					shown: [true],
					marked: true,
				},
				comesNear:
				{
					shown: [true, false],
					marked: false,
				},
				scrollsOut:
				{
					shown: [],
					marked: false,
				},
				pressesThenGrows:
				{
					shown: [],
					marked: false,
				},
			},
		);
	});
});

describe("jumpControlShown (upstream iX)", () =>
{
	it("follows the end without a card, and needs both the card's actions and the end past 8px with one", () =>
	{
		const state = (showJumpControl: boolean, showBottomFade: boolean): TranscriptEndState => (
		{
			following: false,
			showJumpControl,
			showBottomFade,
		});
		const near = state(false, true);
		const far = state(true, true);
		const inView = state(false, false);

		expect(
			{
				noCardNear: jumpControlShown(
					{
						end: near,
						cardActions: null,
					},
				),
				noCardFar: jumpControlShown(
					{
						end: far,
						cardActions: null,
					},
				),
				actionsInViewEndFar: jumpControlShown(
					{
						end: far,
						cardActions: inView,
					},
				),
				actionsBelowEndNear: jumpControlShown(
					{
						end: near,
						cardActions: near,
					},
				),
				bothInView: jumpControlShown(
					{
						end: inView,
						cardActions: inView,
					},
				),
			},
		).toStrictEqual(
			{
				noCardNear: false,
				noCardFar: true,
				actionsInViewEndFar: false,
				actionsBelowEndNear: true,
				bothInView: false,
			},
		);
	});
});

describe("findCardActions (upstream pLc)", () =>
{
	it("takes the one inline card's last part or answers row, else the slot that holds the card, else nothing", () =>
	{
		const found = (slot: string) =>
		{
			const root = document.createElement("div");
			root.innerHTML = `<div id="slot" data-inline-approval-slot>${slot}</div>`;
			return findCardActions(root)?.id ?? null;
		};
		const approval = (id: string) =>
			`<div data-approval-card-root class="epitaxy-approval-card"><p></p><div id="${id}"></div></div>`;
		const docked = document.createElement("div");
		docked.innerHTML = approval("docked");

		expect(
			{
				oneCard: found(approval("actions")),
				twoCards: found(approval("first") + approval("second")),
				questionAnswers: found(
					'<div data-approval-card-root class="epitaxy-approval-card epitaxy-question-card"><div id="answers" class="epitaxy-question-answers"></div><p></p></div>',
				),
				questionWithoutAnswersRow: found(
					'<div data-approval-card-root class="epitaxy-question-card"><p></p></div>',
				),
				noCard: found('<div class="contents"></div>'),
				outsideTheSlot: findCardActions(docked),
			},
		).toStrictEqual(
			{
				oneCard: "actions",
				twoCards: "slot",
				questionAnswers: "answers",
				questionWithoutAnswersRow: "slot",
				noCard: null,
				outsideTheSlot: null,
			},
		);
	});
});
