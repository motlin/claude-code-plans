// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {BashRenderer} from "../src/components/tool-renderers/bash-renderer";
import {Context7Renderer} from "../src/components/tool-renderers/context7-renderer";
import {EditRenderer} from "../src/components/tool-renderers/edit-renderer";
import {KeyValueCard} from "../src/components/tool-renderers/shared";
import {ReadRenderer} from "../src/components/tool-renderers/read-renderer";
import {WriteRenderer} from "../src/components/tool-renderers/write-renderer";
import type {ClientToolCall} from "../src/components/tool-renderers/types";

/** The code tile's lazily loaded pierre File, as a bare `diffs-container` holding its code. */
vi.mock("../src/components/code-tile-file", async () =>
{
	const {createElement} = await import("react");
	return {
		CodeTileFile: ({code}: {code: string}) => createElement("diffs-container", null, code),
	};
});

vi.mock("../src/components/tool-renderers/inline-diff", () => (
{
	InlineDiff: () => <div data-testid="diff-view" />,
	InlineDiffBody: () => <div data-testid="diff-view" />,
}));

/** Fixed code themes, so a tile's ground doesn't wait for them to load. */
vi.mock("../src/hooks/use-code-theme-background", () => (
{
	CODE_CARD_BG_FALLBACK: undefined,
	useCodeThemeBackground: () => "light-dark(#fff, #000)",
	useCodeThemeVars: () => undefined,
}));

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
	getHighlighterSync: () => null,
	getHighlighterVersion: () => 0,
	subscribeHighlighter: () => () =>
	{
	},
}));

/** Upstream caps every expanded tool body at 400px inside the masked labelled region (`X`), with its 10-spacing scroll fade. */
const MASKED_CAP =
	"max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0";
/** Upstream's 'Tool call input' region: the same mask under its max-h-40 clamp, at the default fade size. */
const MASKED_INPUT_CAP =
	"max-h-40 overflow-y-auto scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0";
/** Upstream `ct`'s code tile: capped like the others, but unmasked, on its own ring and ground. */
const CODE_TILE =
{
	classNames: [
		"max-h-[400px] overflow-y-auto scroll-fade-size-10 active:scroll-py-0 epitaxy-diff epitaxy-code-card rounded-lg overflow-clip isolate scroll-pb-10",
	],
	maskImage: "",
	background: "var(--code-fence-bg, light-dark(#fff, #000))",
	stripColor: "var(--code-fence-bg, light-dark(#fff, #000))",
	lastChild: '<div aria-hidden="true" class="scroll-fade-strip-bottom scroll-fade-size-10 print:hidden"></div>',
	header:
	{
		className: "flex items-center gap-1 pb-xs",
		findOmitted: "",
	},
};
const MASK = "if(style(--scroll-fade-y-active: 0): none; else: revert-layer)";

function toolCall(name: string, input: Record<string, unknown>, result?: string): ClientToolCall
{
	return {
		id: "tool-call-400",
		name,
		input,
		param: "",
		result,
		sourceUuid: "source-400",
	};
}

function cappedElements(container: HTMLElement): HTMLElement[]
{
	return [...container.querySelectorAll<HTMLElement>('[class*="max-h-["]')];
}

function cappedClassNames(container: HTMLElement): string[]
{
	return cappedElements(container).map((element) => element.className);
}

function codeTile(container: HTMLElement)
{
	const [tile] = cappedElements(container);
	const header = tile?.previousElementSibling;
	return {
		classNames: cappedClassNames(container),
		maskImage: tile?.style.maskImage,
		background: tile?.style.background,
		stripColor: tile?.style.getPropertyValue("--scroll-fade-strip-color"),
		lastChild: tile?.lastElementChild?.outerHTML,
		header:
		{
			className: header?.className,
			findOmitted: header?.getAttribute("data-find-omitted"),
		},
	};
}

afterEach(cleanup);

describe("expanded tool bodies cap at 400px", () =>
{
	it("clamps KeyValueCard input to max-h-40 and its output to 400px, leaving the copy button outside both", () =>
	{
		const {container} = render(
			<KeyValueCard
				params={[
					{
						key: "pattern",
						value: "alice",
					},
				]}
				result="one\ntwo"
			>
				<div data-testid="extra-child" />
			</KeyValueCard>,
		);

		const input = container.querySelector<HTMLElement>('[aria-label="Tool call input"]');
		const scrollers = cappedElements(container);

		expect(
			{
				inputClass: input?.className,
				inputMask: input?.style.maskImage,
				inputText: input?.textContent,
				scrollers: scrollers.map((scroller) => [scroller.className, scroller.textContent]),
				childAfterOutput:
					container.querySelector("[data-testid='extra-child']")?.previousElementSibling?.textContent,
				copyButtonInsideScroller: scrollers.some(
					(scroller) => scroller.querySelector("button[aria-label='Copy']") !== null,
				),
				copyButtonInsideCard: container.querySelector("button[aria-label='Copy']") !== null,
			},
		).toStrictEqual(
			{
				inputClass: MASKED_INPUT_CAP,
				inputMask: MASK,
				inputText: "pattern: alice",
				scrollers: [[MASKED_CAP, "one\\ntwo"]],
				childAfterOutput: "Outputone\\ntwo",
				copyButtonInsideScroller: false,
				copyButtonInsideCard: true,
			},
		);
	});

	it("caps Bash stdout but not the command line", () =>
	{
		const {container} = render(
			<BashRenderer
				toolCall={toolCall(
					"Bash",
					{
						command: "ls -la",
					},
					"$ ls -la\nalice.ts",
				)}
			/>,
		);

		const scrollers = cappedElements(container);

		expect(
			{
				classNames: cappedClassNames(container),
				mask: scrollers[0]?.style.maskImage,
				capsOutput: scrollers[0]?.textContent,
			},
		).toStrictEqual(
			{
				classNames: [
					`${MASKED_CAP} whitespace-pre-wrap break-words [font-variant-ligatures:none] text-secondary`,
				],
				mask: MASK,
				capsOutput: "alice.ts",
			},
		);
	});

	it("caps failed Bash stdout in the error color", () =>
	{
		const {container} = render(
			<BashRenderer
				toolCall={
				{
					...toolCall(
						"Bash",
						{
							command: "ls -la",
						},
						"$ ls -la\nboom",
					),
					isError: true,
				}}
			/>,
		);

		expect(cappedClassNames(container)).toStrictEqual([
			`${MASKED_CAP} whitespace-pre-wrap break-words [font-variant-ligatures:none] text-danger`,
		]);
	});

	it("caps the Read body without hiding lines behind an expand button", () =>
	{
		const {container} = render(
			<ReadRenderer
				toolCall={toolCall(
					"Read",
					{
						file_path: "/test/alice.ts",
					},
					Array.from(
						{
							length: 60,
						},
						(_, index) => `${index + 1}→const alice = ${index};`,
					).join("\n"),
				)}
			/>,
		);

		expect(
			{
				tile: codeTile(container),
				renderedLines: container.querySelectorAll("[data-content]").length,
				expandButtons: container.querySelectorAll("button").length,
			},
		).toStrictEqual(
			{
				tile: CODE_TILE,
				renderedLines: 60,
				expandButtons: 1,
			},
		);
	});

	it("caps the Write diff body", () =>
	{
		const {container} = render(
			<WriteRenderer
				toolCall={toolCall(
					"Write",
					{
						file_path: "/test/alice.ts",
						content: "const alice = 1;",
					},
				)}
			/>,
		);

		expect(codeTile(container)).toStrictEqual(CODE_TILE);
	});

	it("caps the Write error body when the write failed", () =>
	{
		const {container} = render(
			<WriteRenderer
				toolCall={
				{
					...toolCall(
						"Write",
						{
							file_path: "/test/alice.ts",
						},
						"EACCES: permission denied",
					),
					isError: true,
				}}
			/>,
		);

		expect(cappedClassNames(container)).toStrictEqual([
			`${MASKED_CAP} text-danger whitespace-pre-wrap break-words`,
		]);
	});

	it("caps the Edit diff body", () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={toolCall(
					"Edit",
					{
						file_path: "/test/alice.ts",
						old_string: "const alice = 1;",
						new_string: "const alice = 2;",
					},
				)}
			/>,
		);

		expect(codeTile(container)).toStrictEqual(CODE_TILE);
	});

	it("caps the Edit error body when the edit failed", () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={
				{
					...toolCall(
						"Edit",
						{
							file_path: "/test/alice.ts",
						},
						"String to replace not found",
					),
					isError: true,
				}}
			/>,
		);

		expect(cappedClassNames(container)).toStrictEqual([
			`${MASKED_CAP} text-code font-mono whitespace-pre-wrap break-all text-danger-ink`,
		]);
	});

	it("lets the Context7 result ride the KeyValueCard output scroller", () =>
	{
		const {container} = render(
			<Context7Renderer
				toolCall={toolCall(
					"mcp__plugin_context7_context7__query-docs",
					{
						libraryName: "drizzle",
					},
					"# Drizzle\n\n- one\n- two",
				)}
			/>,
		);

		expect(cappedClassNames(container)).toStrictEqual([MASKED_CAP]);
	});
});
