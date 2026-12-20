// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {ToolOutputBody} from "../src/components/tool-renderers/tool-output-body";
import {classifyToolBody} from "../src/lib/tool-body-kind";

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
	getHighlighterSync: () => null,
	getHighlighterVersion: () => 0,
	subscribeHighlighter: () => () =>
	{
	},
}));

/** Props each code tile File received; the stub draws a bare `diffs-container` holding the code. */
const tileFiles = vi.hoisted(
	() =>
		[] as
		{
			code: string;
			lang: string;
		}[],
);

vi.mock("../src/components/code-tile-file", async () =>
{
	const {createElement} = await import("react");
	return {
		CodeTileFile: (props: {code: string; lang: string}) =>
		{
			tileFiles.push(
				{
					code: props.code,
					lang: props.lang,
				},
			);
			return createElement(
				"diffs-container",
				{
					"data-testid": "file",
				},
				props.code,
			);
		},
	};
});

afterEach(() =>
{
	cleanup();
	tileFiles.length = 0;
});

/** An obviously fake GitHub token: the prefix plus 36 repeated letter. */
const FAKE_GH = `ghp_${"A".repeat(36)}`;

function draw(text: string, allowMarkdown = true): HTMLElement
{
	return render(
		<ToolOutputBody
			body={classifyToolBody(
				text,
				{
					allowMarkdown,
				},
			)}
		/>,
	).container;
}

function region(container: HTMLElement): HTMLElement
{
	const found = container.querySelector<HTMLElement>('[role="group"][aria-label="Tool output"]');
	if (found === null) throw new Error("Missing Tool output region");
	return found;
}

describe("ToolOutputBody (upstream aS / oS)", () =>
{
	it("draws JSON pretty-printed in the code tile inside the 400px Tool output scroller", async () =>
	{
		const container = draw('{"a":1}');
		// Upstream $c: the code theme's background (`Zr`), here before either theme has loaded.
		const background = container.querySelector<HTMLElement>(".epitaxy-code-card")?.style.background;
		const file = await screen.findByTestId("file");
		const scroller = region(container);
		const wrap = scroller.firstElementChild;
		const tile = wrap?.firstElementChild;
		expect(
			{
				scroller: [scroller.className, scroller.tabIndex],
				wrap: wrap?.className,
				wrapDir: wrap?.getAttribute("dir"),
				tile: tile?.className,
				tileDir: tile?.getAttribute("dir"),
				background,
				children: tile?.children.length,
				inner: tile?.firstElementChild?.className,
				fileInInner: file.parentElement === tile?.firstElementChild,
				files: tileFiles.at(-1),
			},
		).toStrictEqual(
			{
				scroller: [
					"max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0",
					0,
				],
				wrap: "p-px",
				wrapDir: null,
				tile: "epitaxy-diff epitaxy-code-card rounded-lg flex overflow-clip px-md py-xs text-code",
				tileDir: "ltr",
				background:
					"var(--code-fence-bg, light-dark(var(--code-theme-light-bg, var(--upstream-alpha-1)), var(--code-theme-dark-bg, var(--upstream-alpha-1))))",
				children: 1,
				inner: "min-w-0 flex-1",
				fileInInner: true,
				files:
				{
					code: '{\n  "a": 1\n}',
					lang: "json",
				},
			},
		);
	});

	it("draws markdown in a text-primary block as cds Prose size sm, heading tags one step down and announced under level 3", () =>
	{
		const container = draw("# A\n## B\n- c\n\n| a | b |\n|---|---|\n| 1 | 2 |");
		const block = region(container).firstElementChild;
		const prose = block?.firstElementChild;
		expect(
			{
				block: block?.className,
				prose: ["data-cds", "data-prose-font", "data-prose-heading-size", "data-prose-tables", "data-size"].map(
					(name) => prose?.getAttribute(name),
				),
				table: block?.querySelector("table") !== null,
				headings: [...(block?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [])].map((heading) => [
					heading.tagName,
					heading.getAttribute("aria-level"),
					heading.textContent,
				]),
			},
		).toStrictEqual(
			{
				block: "whitespace-normal text-primary",
				prose: ["Prose", "sans", "sm", "flat", "sm"],
				table: true,
				headings: [
					["H2", "4", "A"],
					["H3", "5", "B"],
				],
			},
		);
	});

	it("keeps markdown plain when the tool disallows it", () =>
	{
		const container = draw("| a | b |\n|---|---|\n| 1 | 2 |", false);
		expect(container.querySelector("table")).toBeNull();
	});

	it("draws columns text and an untiled JSON body in epitaxy-code-size text-code, other text bare, all linkified", () =>
	{
		const columns = region(draw("NAME  X\nfoo   y")).firstElementChild;
		const big = region(
			draw(
				JSON.stringify(
					Array.from(
						{
							length: 2000,
						},
						(_, i) => i,
					),
				),
			),
		).firstElementChild;
		const text = region(draw("see https://e.com/x")).firstElementChild;
		expect(
			{
				columns: columns?.className,
				big: [big?.className, big?.textContent.startsWith("[\n  0,\n")],
				text: [text?.getAttribute("class"), text?.querySelector("a")?.getAttribute("href")],
			},
		).toStrictEqual(
			{
				columns: "epitaxy-code-size text-code",
				big: ["epitaxy-code-size text-code", true],
				text: [null, "https://e.com/x"],
			},
		);
	});

	it("paints ANSI SGR runs in a plain body instead of showing the escape bytes, and links nothing inside them", () =>
	{
		const body = region(draw("\u001b[31mfailed\u001b[0m see https://e.com/x")).firstElementChild;
		const red = body?.querySelector<HTMLElement>("span[style]");
		expect(
			{
				text: body?.textContent,
				red: [red?.textContent, red?.style.color],
				links: body?.querySelectorAll("a").length,
			},
		).toStrictEqual(
			{
				text: "failed see https://e.com/x",
				red: ["failed", "rgb(204, 0, 0)"],
				links: 0,
			},
		);
	});

	it("cloaks a secret in a plain body behind its own reveal button (upstream cb557955f y)", () =>
	{
		const body = region(draw(`token ${FAKE_GH} and https://e.com/x`)).firstElementChild;
		const cloak = body?.querySelector("[data-redacted-secret]");
		const button = cloak?.querySelector("button");
		const shown = () => cloak?.querySelector(".break-all")?.textContent;
		const masked = shown();
		if (button) fireEvent.click(button);
		expect(
			{
				masked: masked?.includes(FAKE_GH),
				label: masked?.startsWith("Redacted GitHub token"),
				revealed: shown(),
				pressed: button?.getAttribute("aria-pressed"),
				buttonLabel: button?.getAttribute("aria-label"),
				link: body?.querySelector("a")?.getAttribute("href"),
			},
		).toStrictEqual(
			{
				masked: false,
				label: true,
				revealed: FAKE_GH,
				pressed: "true",
				buttonLabel: "Reveal GitHub token",
				link: "https://e.com/x",
			},
		);
	});
});
