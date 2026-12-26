// @vitest-environment jsdom

import {act, render} from "@testing-library/react";
import {useRef} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {type OverflowRule, useOverflows} from "../src/hooks/use-overflows";

const callbacks: ResizeObserverCallback[] = [];
const observed = new Set<Element>();
let disconnects = 0;

class CapturingResizeObserver
{
	constructor(callback: ResizeObserverCallback)
	{
		callbacks.push(callback);
	}
	observe(target: Element)
	{
		observed.add(target);
	}
	unobserve(target: Element)
	{
		observed.delete(target);
	}
	disconnect()
	{
		disconnects += 1;
	}
	takeRecords()
	{
		return [];
	}
}

beforeEach(() =>
{
	callbacks.length = 0;
	observed.clear();
	disconnects = 0;
	vi.stubGlobal("ResizeObserver", CapturingResizeObserver);
});

afterEach(() =>
{
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function Probe({rule}: {rule?: OverflowRule | undefined})
{
	const ref = useRef<HTMLDivElement>(null);
	const overflows = useOverflows(ref, "children", rule);
	return (
		<div ref={ref} data-testid="probe" data-overflows={String(overflows)}>
			<span>first</span>
		</div>
	);
}

describe("useOverflows (upstream cf0704cb0)", () =>
{
	it("follows scrollHeight > clientHeight through resizes and observes each element child as it comes and goes", async () =>
	{
		const view = render(<Probe />);
		const probe = view.getByTestId("probe");
		const first = probe.firstElementChild!;
		const state = () => probe.getAttribute("data-overflows");
		const before = state();
		const observedAtMount = [...observed].map((element) => element === probe || element === first);
		vi.spyOn(probe, "scrollHeight", "get").mockReturnValue(200);
		vi.spyOn(probe, "clientHeight", "get").mockReturnValue(100);
		act(() =>
		{
			for (const callback of callbacks) callback([], {} as ResizeObserver);
		});
		const afterResize = state();
		const added = document.createElement("p");
		probe.append(added);
		await act(async () => Promise.resolve());
		const observedChildren = observed.has(added);
		vi.spyOn(probe, "scrollHeight", "get").mockReturnValue(100);
		added.remove();
		await act(async () => Promise.resolve());
		const afterRemove =
		{
			overflows: state(),
			observed: observed.has(added),
		};
		view.unmount();
		expect(
			{
				before,
				observedAtMount,
				afterResize,
				observedChildren,
				afterRemove,
				disconnects,
			},
		).toStrictEqual(
			{
				before: "false",
				observedAtMount: [true, true],
				afterResize: "true",
				observedChildren: true,
				afterRemove:
				{
					overflows: "false",
					observed: false,
				},
				disconnects: 1,
			},
		);

		const nestedChange = async (rule: OverflowRule | undefined, scrollHeight: number) =>
		{
			const nested = render(<Probe rule={rule} />);
			const element = nested.getByTestId("probe");
			vi.spyOn(element, "scrollHeight", "get").mockReturnValue(scrollHeight);
			vi.spyOn(element, "clientHeight", "get").mockReturnValue(100);
			const grandchild = document.createElement("b");
			element.firstElementChild!.append(grandchild);
			await act(async () => Promise.resolve());
			const afterNested = element.getAttribute("data-overflows");
			act(() =>
			{
				for (const callback of callbacks) callback([], {} as ResizeObserver);
			});
			const result =
			{
				afterNested,
				afterResize: element.getAttribute("data-overflows"),
				observesGrandchild: observed.has(grandchild),
			};
			nested.unmount();
			return result;
		};
		const tolerant: OverflowRule =
		{
			tolerance: 1,
			subtree: true,
		};
		expect(
			{
				exactOnePixel: await nestedChange(undefined, 101),
				tolerantOnePixel: await nestedChange(tolerant, 101),
				tolerantTwoPixels: await nestedChange(tolerant, 102),
			},
		).toStrictEqual(
			{
				exactOnePixel:
				{
					afterNested: "false",
					afterResize: "true",
					observesGrandchild: false,
				},
				tolerantOnePixel:
				{
					afterNested: "false",
					afterResize: "false",
					observesGrandchild: false,
				},
				tolerantTwoPixels:
				{
					afterNested: "true",
					afterResize: "true",
					observesGrandchild: false,
				},
			},
		);
	});
});
