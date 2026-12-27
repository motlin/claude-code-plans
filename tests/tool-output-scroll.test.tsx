// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, expect, it} from "vite-plus/test";
import {BashRunEntry} from "../src/components/bash-run-entry";
import {CommandFrame} from "../src/components/code-tile";
import
{
	ToolCallIdContext,
	ToolOutputScrollStoreContext,
	useToolOutputScroll,
} from "../src/components/tool-renderers/tool-output-scroll";

afterEach(cleanup);

function Region({slot}: {slot: string})
{
	return <div data-region="" {...useToolOutputScroll(slot)} />;
}

function mountRegion(store: Map<string, number>, callId: string, slot: string)
{
	const {container, unmount} = render(
		<ToolOutputScrollStoreContext value={store}>
			<ToolCallIdContext value={callId}>
				<Region slot={slot} />
			</ToolCallIdContext>
		</ToolOutputScrollStoreContext>,
	);
	return {
		region: container.querySelector("[data-region]")!,
		unmount,
	};
}

function scrollTo(region: Element, top: number, left: number)
{
	region.scrollTop = top;
	region.scrollLeft = left;
	fireEvent.scroll(region);
}

function offsets(region: Element)
{
	return {
		top: region.scrollTop,
		left: region.scrollLeft,
	};
}

it("remembers a region's scroll offsets per call and slot, and forgets them at the origin", () =>
{
	const store = new Map<string, number>();
	const first = mountRegion(store, "t1", "bash");
	scrollTo(first.region, 120, 8);
	expect(Object.fromEntries(store)).toStrictEqual(
		{
			"t1.bash.top": 120,
			"t1.bash.left": 8,
		},
	);
	first.unmount();

	const remounted = mountRegion(store, "t1", "bash");
	expect(
		{
			remounted: offsets(remounted.region),
			otherSlot: offsets(mountRegion(store, "t1", "code").region),
			otherCall: offsets(mountRegion(store, "t2", "bash").region),
		},
	).toStrictEqual(
		{
			remounted:
			{
				top: 120,
				left: 8,
			},
			otherSlot:
			{
				top: 0,
				left: 0,
			},
			otherCall:
			{
				top: 0,
				left: 0,
			},
		},
	);

	scrollTo(remounted.region, 0, 0);
	expect(Object.fromEntries(store)).toStrictEqual({});
});

it("keeps the command frame and a `!` command's one output box under their own slots", () =>
{
	const store = new Map<string, number>();
	const {container} = render(
		<ToolOutputScrollStoreContext value={store}>
			<ToolCallIdContext value="t1">
				<CommandFrame>example-command</CommandFrame>
				<BashRunEntry command="" output={"example output\nexample error"} />
			</ToolCallIdContext>
		</ToolOutputScrollStoreContext>,
	);
	[...container.querySelectorAll('[role="group"], .epitaxy-card-outline-overlay')].forEach((region, index) =>
	{
		scrollTo(region, 120 + index, 0);
	});
	expect(Object.fromEntries(store)).toStrictEqual(
		{
			"t1.bash-command.top": 120,
			"t1.stdout.top": 121,
		},
	);
});

it("leaves a region outside the transcript alone", () =>
{
	const {container} = render(<Region slot="bash" />);
	const region = container.querySelector("[data-region]")!;
	scrollTo(region, 120, 8);
	expect(offsets(region)).toStrictEqual(
		{
			top: 120,
			left: 8,
		},
	);
});
