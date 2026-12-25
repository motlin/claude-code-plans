// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import type {ComponentProps} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {PaletteEmptyViewSkeleton} from "../src/components/palette-skeleton";
import {Skeleton, SkeletonGroup} from "../src/components/ui/skeleton";
import {holdForReason} from "../src/components/ui/skeleton-hold";

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
});

/**
 * jsdom has no AnimationEvent, so React listens for the prefixed `webkitAnimation*` events and fireEvent drops
 * `animationName`; build the event by hand.
 */
function fireAnimation(type: "webkitAnimationStart" | "webkitAnimationEnd", target: Element, animationName: string)
{
	const event = new Event(
		type,
		{
			bubbles: true,
		},
	);
	Object.defineProperty(
		event,
		"animationName",
		{
			value: animationName,
		},
	);
	fireEvent(target, event);
}

function animationStart(target: Element, animationName: string)
{
	fireAnimation("webkitAnimationStart", target, animationName);
}

function animationEnd(target: Element, animationName: string)
{
	fireAnimation("webkitAnimationEnd", target, animationName);
}

/** A wrapper child as `title:<width>`, `row:<width>` or `gap`. */
function kind(child: Element): string
{
	const bars = [...child.querySelectorAll<HTMLElement>("[data-skeleton]")];
	if (bars.length === 0) return `gap:${child.className}`;
	const width = bars.at(-1)?.style.width ?? "";
	return `${bars.length === 1 ? "title" : "row"}:${width}:${child.className}`;
}

function snapshot(container: HTMLElement)
{
	const group = container.firstElementChild as HTMLElement;
	const wrapper = group.querySelector(":scope > div");
	return {
		attrs:
		{
			cds: group.getAttribute("data-cds"),
			motion: group.getAttribute("data-motion"),
			role: group.getAttribute("role"),
			hold: group.getAttribute("data-hold"),
			reason: group.getAttribute("data-hold-reason"),
			shown: group.getAttribute("data-shown"),
			ariaHidden: group.getAttribute("aria-hidden"),
			className: group.className,
		},
		label: group.querySelector(":scope > span.sr-only[data-skeleton-label]")?.textContent,
		wrapper: `${wrapper?.getAttribute("aria-hidden")}:${wrapper?.className}`,
		children: [...(wrapper?.children ?? [])].map(kind),
		bars: [...group.querySelectorAll<HTMLElement>("[data-skeleton]")].map(
			(bar) => `${bar.style.width}x${bar.style.height}@${bar.style.getPropertyValue("--skel-i")}`,
		),
	};
}

const TITLE = "box-border flex h-[37px] w-full shrink-0 items-center px-3.5 pt-3 pb-2";
const ROW = "flex shrink-0 items-center gap-2 px-3 py-2 box-border h-9 w-full";
const GAP = "gap:h-1 w-full shrink-0";
const GROUP_CLASS = "flex min-h-0 grow basis-0 flex-col flex-wrap content-start overflow-hidden";

const CHILDREN = [
	`title:88px:${TITLE}`,
	`row:224px:${ROW}`,
	GAP,
	`title:56px:${TITLE}`,
	...[176, 256, 200, 160, 240].map((width) => `row:${width}px:${ROW}`),
	GAP,
	`title:56px:${TITLE}`,
	...[192, 224].map((width) => `row:${width}px:${ROW}`),
];

// Upstream `zh`: XG 88 + 1 row, h-1, XG 56 + 5 rows (offset 1), h-1, XG 56 + 2 rows (offset 6); bars numbered 0..18.
const BARS = [
	"88pxx10px@0",
	"20pxx20px@1",
	"224pxx14px@2",
	"56pxx10px@3",
	...[176, 256, 200, 160, 240].flatMap((width, row) => [
		`20pxx20px@${4 + row * 2}`,
		`${width}pxx14px@${5 + row * 2}`,
	]),
	"56pxx10px@14",
	"20pxx20px@15",
	"192pxx14px@16",
	"20pxx20px@17",
	"224pxx14px@18",
];

describe("PaletteEmptyViewSkeleton", () =>
{
	it("renders upstream's announced, delayed three-group skeleton and labels it when the reveal starts", () =>
	{
		const {container} = render(<PaletteEmptyViewSkeleton />);
		const before = snapshot(container);
		const group = container.firstElementChild as HTMLElement;
		animationStart(group, "placeholder-reveal");
		const revealed =
		{
			shown: group.getAttribute("data-shown"),
			label: group.querySelector("[data-skeleton-label]")?.textContent,
		};

		expect(
			{
				before,
				revealed,
			},
		).toStrictEqual(
			{
				before:
				{
					attrs:
					{
						cds: "SkeletonGroup",
						motion: "wave",
						role: "status",
						hold: "delayed",
						reason: null,
						shown: null,
						ariaHidden: null,
						className: GROUP_CLASS,
					},
					label: "",
					wrapper: "true:contents",
					children: CHILDREN,
					bars: BARS,
				},
				revealed:
				{
					shown: "",
					label: "Loading",
				},
			},
		);
	});

	it("ignores a bar's own animation starting before the reveal", () =>
	{
		const {container} = render(<PaletteEmptyViewSkeleton />);
		const group = container.firstElementChild as HTMLElement;
		animationStart(group.querySelector("[data-skeleton]")!, "placeholder-reveal");
		animationStart(group, "skeleton-breathe");

		expect(
			{
				shown: group.getAttribute("data-shown"),
				label: group.querySelector("[data-skeleton-label]")?.textContent,
			},
		).toStrictEqual(
			{
				shown: null,
				label: "",
			},
		);
	});

	it("draws the hand-off variant at once with its Loading label", () =>
	{
		const {container} = render(<PaletteEmptyViewSkeleton handoff />);

		expect(snapshot(container)).toStrictEqual(
			{
				attrs:
				{
					cds: "SkeletonGroup",
					motion: "wave",
					role: "status",
					hold: "none",
					reason: "handoff",
					shown: "",
					ariaHidden: null,
					className: GROUP_CLASS,
				},
				label: "Loading",
				wrapper: "true:contents",
				children: CHILDREN,
				bars: BARS,
			},
		);
	});
});

describe("SkeletonGroup", () =>
{
	it("shows a skeleton at once for upstream's predicted-slow reasons and delays it for any other", () =>
	{
		const reasons = ["network", "idb", "loading", "retried", "overlay"];
		const slow =
		{
			none: "predicted-slow",
		};

		expect(reasons.map((reason) => [reason, holdForReason(reason)])).toStrictEqual([
			["network", slow],
			["idb", slow],
			["loading", slow],
			["retried", slow],
			["overlay", "delayed"],
		]);
	});

	function renderGroup(props: Omit<ComponentProps<typeof SkeletonGroup>, "children" | "onShown" | "onHidden">)
	{
		const calls: string[] = [];
		const {container, unmount} = render(
			<SkeletonGroup {...props} onShown={() => calls.push("shown")} onHidden={() => calls.push("hidden")}>
				<Skeleton decorative className="h-4" />
			</SkeletonGroup>,
		);
		const group = container.firstElementChild as HTMLElement;
		const state = () => (
		{
			role: group.getAttribute("role"),
			ariaHidden: group.getAttribute("aria-hidden"),
			label: group.querySelector("[data-skeleton-label]")?.textContent ?? null,
			shown: group.getAttribute("data-shown"),
			settled: group.getAttribute("data-settled"),
			style: group.style.cssText,
			calls: [...calls],
		});
		return {
			group,
			state,
			calls,
			unmount,
		};
	}

	it("labels and marks a delayed status group as its reveal starts, settles it at the end and reports both ends of its life", () =>
	{
		const {group, state, calls, unmount} = renderGroup(
			{
				hold: "delayed",
				status: true,
			},
		);
		const held = state();
		// A bar's own animation, or another animation on the group, is not the reveal.
		const bar = group.querySelector("[data-cds='Skeleton']")!;
		animationStart(bar, "placeholder-reveal");
		animationEnd(bar, "placeholder-reveal");
		animationStart(group, "skeleton-breathe");
		animationEnd(group, "skeleton-breathe");
		const unrelated = state();
		animationStart(group, "placeholder-reveal");
		const shown = state();
		animationEnd(group, "placeholder-reveal");
		const settled = state();
		unmount();

		const base =
		{
			role: "status",
			ariaHidden: null,
			label: "",
			shown: null,
			settled: null,
			style: "",
			calls: [],
		};
		const revealed =
		{
			...base,
			label: "Loading",
			shown: "",
			calls: ["shown"],
		};
		expect(
			{
				held,
				unrelated,
				shown,
				settled,
				calls,
			},
		).toStrictEqual(
			{
				held: base,
				unrelated: base,
				shown: revealed,
				settled:
				{
					...revealed,
					settled: "",
					style: "--cds-skel-settled: 100000ms;",
				},
				calls: ["shown", "hidden"],
			},
		);
	});

	it("shows an unheld group on first render, under its own label or as decoration, and never reports a group hidden before its reveal", () =>
	{
		const status = renderGroup(
			{
				hold:
				{
					none: "overlay",
				},
				status: true,
				label: "Loading files",
			},
		);
		const decorative = renderGroup(
			{
				hold:
				{
					none: "overlay",
				},
			},
		);
		const held = renderGroup(
			{
				hold: "delayed",
			},
		);
		held.unmount();

		const shown =
		{
			shown: "",
			settled: null,
			style: "",
			calls: ["shown"],
		};
		expect(
			{
				status: status.state(),
				decorative: decorative.state(),
				heldCalls: held.calls,
			},
		).toStrictEqual(
			{
				status:
				{
					...shown,
					role: "status",
					ariaHidden: null,
					label: "Loading files",
				},
				decorative:
				{
					...shown,
					role: null,
					ariaHidden: "true",
					label: null,
				},
				heldCalls: [],
			},
		);
	});

	it("shows a nested group with the group around it, without a hold, role or reveal of its own", () =>
	{
		const calls: string[] = [];
		const nested = (hold: ComponentProps<typeof SkeletonGroup>["hold"]) =>
		{
			const {container} = render(
				<SkeletonGroup hold={hold}>
					<SkeletonGroup hold="delayed" status className="inner" onShown={() => calls.push("inner shown")}>
						<Skeleton decorative className="h-4" />
					</SkeletonGroup>
				</SkeletonGroup>,
			);
			const outer = container.firstElementChild!;
			return {
				outer,
				inner: () =>
					Object.fromEntries(
						[...outer.querySelector(".inner")!.attributes].map(({name, value}) => [name, value]),
					),
			};
		};
		const inShown = nested(
			{
				none: "overlay",
			},
		);
		const first =
		{
			inner: inShown.inner(),
			calls: calls.splice(0),
		};
		const inHeld = nested("delayed");
		const held =
		{
			inner: inHeld.inner(),
			calls: calls.splice(0),
		};
		animationStart(inHeld.outer, "placeholder-reveal");

		const waiting =
		{
			"data-cds": "SkeletonGroup",
			class: "inner",
		};
		const shown =
		{
			inner:
			{
				...waiting,
				"data-shown": "",
			},
			calls: ["inner shown"],
		};
		expect(
			{
				first,
				held,
				revealed:
				{
					inner: inHeld.inner(),
					calls,
				},
			},
		).toStrictEqual(
			{
				first: shown,
				held:
				{
					inner: waiting,
					calls: [],
				},
				revealed: shown,
			},
		);
	});

	it("carries the time since its start on a delayed group only, and keeps it once settled", () =>
	{
		vi.spyOn(performance, "now").mockReturnValue(1500);
		const style = (props: Pick<ComponentProps<typeof SkeletonGroup>, "hold" | "startedAt">) =>
			renderGroup(props).state().style;
		const remounted = renderGroup(
			{
				hold: "delayed",
				startedAt: 1200,
			},
		);
		const mounted = remounted.state().style;
		animationEnd(remounted.group, "placeholder-reveal");

		expect(
			{
				mounted,
				settled: remounted.state().style,
				startingNow: style(
					{
						hold: "delayed",
						startedAt: 1500,
					},
				),
				unheld: style(
					{
						hold:
						{
							none: "overlay",
						},
						startedAt: 1200,
					},
				),
			},
		).toStrictEqual(
			{
				mounted: "--cds-skel-elapsed: 300ms;",
				settled: "--cds-skel-elapsed: 300ms; --cds-skel-settled: 100000ms;",
				startingNow: "",
				unheld: "",
			},
		);
	});
});
