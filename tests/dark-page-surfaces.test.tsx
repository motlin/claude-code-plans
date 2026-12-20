// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {cleanup, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {sessionStickyHeaderClass} from "../src/components/titlebar-classes";
import {BashRenderer} from "../src/components/tool-renderers/bash-renderer";
import {UsagePaceBand} from "../src/components/usage-pace-banner";

/** The code tile's lazily loaded pierre File, as a bare `diffs-container` holding its code. */
vi.mock("../src/components/code-tile-file", async () =>
{
	const {createElement} = await import("react");
	return {
		CodeTileFile: ({code}: {code: string}) => createElement("diffs-container", null, code),
	};
});

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
}));

afterEach(cleanup);

const source = (path: string) => readFileSync(path, "utf8");

describe("upstream's measured dark surfaces and inks (wave 90)", () =>
{
	it("paints the titlebar, dock and history fade in one surface for both themes, with no dark-only surface-2 override", () =>
	{
		expect(
			{
				titlebar: [false, true].some((panels) => sessionStickyHeaderClass(panels).includes("dark:")),
				frame: source("src/components/app-frame.tsx").includes("dark:bg-surface-2"),
				dock: source("src/components/session-page.tsx").includes("dark:before:to-surface-2"),
				fade: source("src/components/transcript-history-loader.tsx").includes("dark:from-surface-2"),
			},
		).toStrictEqual(
			{
				titlebar: false,
				frame: false,
				dock: false,
				fade: false,
			},
		);
	});

	it("draws the Bash command on the code tile's theme background, with no dark-only surface override", () =>
	{
		const {container} = render(
			<BashRenderer
				toolCall={
				{
					id: "t",
					name: "Bash",
					input:
					{
						command: "ls",
					},
					param: "ls",
					result: "$ ls\na",
					sourceUuid: "u",
				}}
			/>,
		);

		expect(
			container
				.querySelector(".epitaxy-code-card")
				?.className.split(" ")
				.filter((name) => name.startsWith("dark:")),
		).toStrictEqual([]);
	});

	it("draws the pace band's used and reset detail in muted ink in dark", () =>
	{
		render(
			<UsagePaceBand
				usedPct={59}
				resetText="Resets Fri"
				onDismiss={() =>
				{
				}}
			/>,
		);

		expect(screen.getByText(/59% used/).className).toBe("min-w-0 text-ink-muted");
	});

	// The cds tab recipe draws unselected Customize tabs in muted ink in both modes (fizzy color re-inks them).
	it("draws unselected Customize tabs in muted ink and ordered-list markers in secondary ink in dark", () =>
	{
		expect(
			{
				tabs:
					source("src/components/customize/customize-header.tsx").includes("className={CDS_TAB_CLASS}") &&
					source("src/components/ui/cds-tabs.ts").includes(" text-ink-muted ") &&
					!source("src/components/ui/cds-tabs.ts").includes("text-t6"),
				marker: /:global\(\.dark\) \.markdown ol > li::marker\s*\{\s*color: var\(--color-secondary\);/.test(
					source("src/components/markdown-article.module.css"),
				),
			},
		).toStrictEqual(
			{
				tabs: true,
				marker: true,
			},
		);
	});
});
