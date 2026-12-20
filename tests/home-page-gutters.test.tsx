// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {HomePage} from "../src/components/home/home-page";

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

describe("HomePage gutters", () =>
{
	it("lays out upstream's quiet start: greeting head, composer, then the rows foot, each in the 41rem quiet-start column", () =>
	{
		const {container} = render(
			<QueryClientProvider client={new QueryClient()}>
				<HomePage greeting={<div data-test-greeting />} dock={<div data-test-dock />}>
					<div data-test-rows />
				</HomePage>
			</QueryClientProvider>,
		);
		const body = container.querySelector("[data-home-body]");
		const column = "mx-auto w-full max-w-[calc(41rem+150px)] px-[clamp(0.75rem,(100%_-_41rem)/2,75px)]";

		expect(
			{
				tile: container.firstElementChild?.className,
				body: body?.className,
				sections: [...(body?.children ?? [])].map((section) => (
				{
					className: section.className,
					column: section.firstElementChild?.className,
				})),
				greetingInHead: body?.children[0]?.querySelector("[data-test-greeting]") !== null,
				dockInColumn: body?.children[1]?.querySelector(":scope > [data-test-dock]") !== null,
				rowsWrapper: container.querySelector("[data-test-rows]")?.parentElement?.className,
			},
		).toStrictEqual(
			{
				tile: "@container/tile-slot flex h-full min-h-0 flex-col",
				body: "relative flex min-h-0 flex-1 flex-col pb-0.75 md:-mb-0.75 overflow-x-hidden overflow-y-auto u-hidden-scrollbar data-[landing-overflows]:scroll-fade-y",
				sections: [
					{
						className:
							"relative flex min-h-7 shrink basis-(--quiet-start-head) flex-col [--quiet-start-top:max(clamp(28vh,(100vh-899px)*999,32vh)+0.56875rem,min(12rem,100vh-17rem))] [--quiet-start-head:calc(min(var(--quiet-start-top),max(3rem,100svh-25.5rem))+2.25rem+clamp(1.5rem,1.15rem+1vw,2rem)*1.2)]",
						column: `min-h-0 flex-1 ${column}`,
					},
					{
						className: `shrink-0 ${column}`,
						// The dock itself, the test stand-in without a class.
						column: "",
					},
					{
						className:
							"relative min-h-0 w-full grow basis-0 overflow-y-clip [container:code-foot_/_size] vh-max-420:overflow-y-visible vh-max-420:[container:none]",
						column,
					},
				],
				greetingInHead: true,
				dockInColumn: true,
				rowsWrapper: "flex flex-col pt-7 vh-max-420:py-1",
			},
		);
	});

	it("sets the quiet-start scroller's scroll-fade-y only while its content overflows, watching it and each section", () =>
	{
		const callbacks: ResizeObserverCallback[] = [];
		const observed: Element[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				constructor(callback: ResizeObserverCallback)
				{
					callbacks.push(callback);
				}
				observe(element: Element)
				{
					observed.push(element);
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		const {container} = render(
			<QueryClientProvider client={new QueryClient()}>
				<HomePage>
					<div data-test-body />
				</HomePage>
			</QueryClientProvider>,
		);
		const body = container.querySelector<HTMLElement>("[data-home-body]");
		if (body === null) throw new Error("no home body");
		const measure = (scrollHeight: number, clientHeight: number) =>
		{
			Object.defineProperty(
				body,
				"scrollHeight",
				{
					configurable: true,
					value: scrollHeight,
				},
			);
			Object.defineProperty(
				body,
				"clientHeight",
				{
					configurable: true,
					value: clientHeight,
				},
			);
			act(() =>
			{
				for (const callback of callbacks) callback([], {} as ResizeObserver);
			});
			return body.getAttribute("data-landing-overflows");
		};

		expect(
			{
				observed: observed.map((element) =>
					element === body
						? "scroller"
						: (element.getAttributeNames().find((name) => name.startsWith("data-")) ??
							element.className.split(" ")[0]),
				),
				overflowing: measure(900, 600),
				fitting: measure(600, 600),
				withinOnePixel: measure(601, 600),
			},
		).toStrictEqual(
			{
				observed: ["scroller", "data-quiet-start-head", "data-quiet-start-foot"],
				overflowing: "",
				fitting: null,
				withinOnePixel: null,
			},
		);
	});
});
