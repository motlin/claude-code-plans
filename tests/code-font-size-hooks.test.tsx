// @vitest-environment jsdom

import {cleanup, render, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {InlineDiff} from "../src/components/tool-renderers/inline-diff";
import {DEFAULTS, SettingsContext} from "../src/components/settings-context";

class FakeResizeObserver
{
	observe()
	{
	}
	unobserve()
	{
	}
	disconnect()
	{
	}
	takeRecords()
	{
		return [];
	}
}

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

const TWENTY_PX_CODE =
{
	settings:
	{
		...DEFAULTS,
		codeFontSize: 20 as const,
	},
	loaded: true,
	setSetting: () => undefined,
	setVerbosity: () => undefined,
	resetAll: () => undefined,
};

/** The epitaxy-diff hook element around each rendered pierre host: its class list and reserved height. */
function hostWrappers(container: HTMLElement)
{
	return [...container.querySelectorAll("diffs-container")].map((host) =>
	{
		const wrapper = host.closest<HTMLElement>(".epitaxy-diff");
		return {
			className: wrapper?.className,
			minHeight: wrapper?.style.minHeight,
		};
	});
}

// Upstream's Code font size reaches pierre only inside an `epitaxy-diff` hook class.
describe("Code font size hook classes on pierre views", () =>
{
	it("wraps an inline tool diff in div.epitaxy-diff, reserving its rows at the code font size's leading", async () =>
	{
		const {container} = render(
			<SettingsContext.Provider value={TWENTY_PX_CODE}>
				<InlineDiff filePath="/test/alice.ts" oldStr="const a = 1;" newStr="const a = 2;" />
			</SettingsContext.Provider>,
		);

		await waitFor(() =>
		{
			expect(hostWrappers(container)).toStrictEqual([
				{
					className: "epitaxy-diff",
					// 2 rows × round(20 × 1.45).
					minHeight: "58px",
				},
			]);
		});
	});
});
