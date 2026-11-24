// @vitest-environment jsdom

import {act, cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {UserMessageActions} from "../src/components/message-actions";
import {clearPickups, recordPickup, usePickupSettling} from "../src/lib/pickup-settling";

afterEach(() =>
{
	cleanup();
	clearPickups();
	vi.useRealTimers();
});

function SettlingProbe({text}: {text: string})
{
	return <span data-testid="phase">{String(usePickupSettling(text))}</span>;
}

describe("settling time fade", () =>
{
	it("settles a picked-up prompt from 1400ms to 1800ms after pickup", () =>
	{
		vi.useFakeTimers();
		act(() =>
		{
			recordPickup("ship it");
		});
		const {getByTestId} = render(<SettlingProbe text="ship it" />);
		const phase = () => getByTestId("phase").textContent;
		const read = phase();
		act(() =>
		{
			vi.advanceTimersByTime(1400);
		});
		const settling = phase();
		act(() =>
		{
			vi.advanceTimersByTime(400);
		});
		expect(
			{
				read,
				settling,
				rest: phase(),
			},
		).toStrictEqual(
			{
				read: "false",
				settling: "true",
				rest: "false",
			},
		);
	});

	it("fades a settling user row's time in, and leaves a resting one plain", () =>
	{
		const timestamp = new Date().toISOString();
		const props =
		{
			message: undefined,
			text: "hi",
			timestamp,
			details: [],
		};
		const settling = render(<UserMessageActions {...props} settling />);
		const resting = render(<UserMessageActions {...props} />);
		const fades = (container: HTMLElement) =>
			container.querySelector("time")?.classList.contains("epitaxy-hint-fade-in");
		expect(
			{
				settling: fades(settling.container),
				resting: fades(resting.container),
			},
		).toStrictEqual(
			{
				settling: true,
				resting: false,
			},
		);
	});
});
