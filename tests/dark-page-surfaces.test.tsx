// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {cleanup, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {SESSION_FOOTER_CLASS, SESSION_TILE_CLASS} from "../src/components/dock-tokens";
import {SESSION_STICKY_HEADER_CLASS} from "../src/components/titlebar-classes";
import {BashRenderer} from "../src/components/tool-renderers/bash-renderer";
import {ExpandableBlock} from "../src/components/tool-renderers/shared";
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
				titlebar: SESSION_STICKY_HEADER_CLASS.includes("dark:"),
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

	it("grounds the chat panel and everything flush with it on the transcript surface's surface-1 fallback, so no slot shows as a darker box", () =>
	{
		const grounds = (className: string) =>
			className
				.split(" ")
				.filter((name) => name.startsWith("bg-") || name.startsWith("[--epitaxy-transcript-surface"));

		const {container} = render(<ExpandableBlock lineCount={21}>Example output</ExpandableBlock>);

		expect(
			{
				panel: grounds(SESSION_TILE_CLASS),
				titlebar: grounds(SESSION_STICKY_HEADER_CLASS),
				footer: grounds(SESSION_FOOTER_CLASS),
				outputFade: container.querySelector(".bg-gradient-to-t")?.className,
			},
		).toStrictEqual(
			{
				panel: ["bg-surface-1"],
				titlebar: ["bg-surface-1"],
				footer: ["bg-surface-1"],
				outputFade:
					"absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[var(--epitaxy-transcript-surface,var(--color-surface-1))] to-transparent pointer-events-none",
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
	it("draws unselected Customize tabs in muted ink and leaves ordered-list markers in the text color in dark", () =>
	{
		expect(
			{
				tabs:
					source("src/components/customize/customize-header.tsx").includes("className={CDS_TAB_CLASS}") &&
					source("src/components/ui/cds-tabs.ts").includes(" text-ink-muted ") &&
					!source("src/components/ui/cds-tabs.ts").includes("text-t6"),
				marker: source("src/components/markdown-article.module.css").includes("ol > li::marker"),
			},
		).toStrictEqual(
			{
				tabs: true,
				marker: false,
			},
		);
	});
});
