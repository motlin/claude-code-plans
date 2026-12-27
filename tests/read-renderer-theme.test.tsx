// @vitest-environment jsdom

import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {ReadRenderer} from "../src/components/tool-renderers/read-renderer";
import {TOOL_OUTPUT_CLAMP} from "../src/components/tool-renderers/tool-output-region";
import {ToolAwaitingResultContext} from "../src/components/tool-renderers/tool-awaiting-result-context";
import type {ClientToolCall} from "../src/components/tool-renderers/types";

const useHighlightedLines = vi.hoisted(() => vi.fn<(code: string, language: string | null) => null>(() => null));

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines,
}));

const codeTile = vi.hoisted(() => vi.fn<(props: {code: string; lang: string; prose?: boolean}) => null>(() => null));

vi.mock("../src/components/code-tile", () => (
{
	CodeTile: codeTile,
}));

const readToolCall: ClientToolCall =
{
	id: "tool-call-read-theme",
	name: "Read",
	input:
	{
		file_path: "/test/alice.ts",
	},
	param: "/test/alice.ts",
	result: "1→const alice = 100;",
	sourceUuid: "source-read-theme",
};

beforeEach(() =>
{
	useHighlightedLines.mockClear();
	codeTile.mockClear();
});

afterEach(cleanup);

describe("Read body follows the active theme", () =>
{
	it("paints the code slab from theme tokens instead of hardcoded GitHub-dark colors", () =>
	{
		const {container} = render(<ReadRenderer toolCall={readToolCall} />);

		const pre = container.querySelector("pre");
		const gutterRow = container.querySelector<HTMLElement>("[data-gutter]");
		const contentRow = container.querySelector<HTMLElement>("[data-content]");

		expect(
			{
				preClassName: pre?.className,
				preBackgroundColor: pre?.style.backgroundColor,
				preColor: pre?.style.color,
				gutterClassName: gutterRow?.className,
				gutterColor: gutterRow?.style.color,
				contentColor: contentRow?.style.color,
			},
		).toStrictEqual(
			{
				preClassName: "m-0 font-mono text-code text-primary",
				preBackgroundColor: "",
				preColor: "",
				gutterClassName: "min-h-[var(--upstream-leading-code)] select-none text-right text-secondary",
				gutterColor: "",
				contentColor: "",
			},
		);
	});

	it("highlights with the resolved theme rather than forcing dark, and copies, the code without its line numbers", async () =>
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async (_text: string) => {});
		Object.defineProperty(
			navigator,
			"clipboard",
			{
				value:
				{
					writeText,
				},
				configurable: true,
			},
		);
		const {getByRole} = render(
			<ReadRenderer
				toolCall={
				{
					...readToolCall,
					result: "1→const alice = 100;\n2→const bob = 200;",
				}}
			/>,
		);
		const copy = getByRole(
			"button",
			{
				name: "Copy",
			},
		);
		fireEvent.click(copy);
		await act(async () => {});

		const code = "const alice = 100;\nconst bob = 200;";
		expect(
			{
				highlighted: useHighlightedLines.mock.calls,
				copied: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				highlighted: [[code, "typescript"]],
				copied: [[code]],
			},
		);
	});
});

describe("Read body with no text yet", () =>
{
	it("says Reading… only while the call is in flight, and is the path alone for a held call or an image", () =>
	{
		const body = (awaitingResult: boolean, extra: Partial<ClientToolCall>) =>
		{
			const {container} = render(
				<ToolAwaitingResultContext value={awaitingResult}>
					<ReadRenderer
						toolCall={
						{
							...readToolCall,
							result: undefined,
							...extra,
						}}
					/>
				</ToolAwaitingResultContext>,
			);
			const [path, ...lines] = container.firstElementChild?.firstElementChild?.children ?? [];
			const summary =
			{
				path: path?.textContent,
				lines: lines.map((line) => line.outerHTML),
				buttons: container.querySelectorAll("button").length,
			};
			cleanup();
			return summary;
		};
		const pathAlone =
		{
			path: "/test/alice.ts",
			lines: [],
			buttons: 0,
		};

		expect(
			{
				reading: body(true, {}),
				held: body(false, {}),
				image: body(
					false,
					{
						result: "",
						outputImages: [
							{
								mimeType: "image/png",
								data: "ZmFrZQ==",
							},
						],
					},
				),
			},
		).toStrictEqual(
			{
				reading:
				{
					...pathAlone,
					lines: [
						'<div data-find-omitted="" class="text-secondary"><div class="animate-placeholder-reveal">Reading…</div></div>',
					],
				},
				held: pathAlone,
				image: pathAlone,
			},
		);
	});
});

describe("Read body of a notebook", () =>
{
	it("draws each cell as a code tile with its output, and says when the result was cut off", () =>
	{
		const {container, getByRole} = render(
			<ReadRenderer
				toolCall={
				{
					...readToolCall,
					input:
					{
						file_path: "/tmp/fake.ipynb",
					},
					param: "/tmp/fake.ipynb",
					result: '<cell id="a"><cell_type>markdown</cell_type># T</cell id="a">\n<cell id="b">x = 1</cell id="b">\n1\n... (12 more lines)',
				}}
			/>,
		);

		const region = getByRole(
			"group",
			{
				name: "Tool output",
			},
		);
		expect(
			{
				tiles: codeTile.mock.calls.map(([props]) => props),
				region:
				{
					className: region.className,
					tabIndex: region.getAttribute("tabindex"),
				},
				regionHtml: region.innerHTML,
				gutters: container.querySelectorAll("[data-gutter]").length,
				hasCellTag: container.textContent.includes("<cell"),
				bodyClass: container.firstElementChild?.className,
				columnClass: region.parentElement?.className,
				pathRow:
				{
					className: region.previousElementSibling?.className,
					findOmitted: region.previousElementSibling?.getAttribute("data-find-omitted"),
				},
				copyBesideColumn:
					region.parentElement?.nextElementSibling?.querySelector('button[aria-label="Copy"]') instanceof
					HTMLButtonElement,
			},
		).toStrictEqual(
			{
				tiles: [
					{
						code: "# T",
						lang: "markdown",
						prose: true,
					},
					{
						code: "x = 1",
						lang: "python",
						prose: false,
					},
				],
				region:
				{
					className: `${TOOL_OUTPUT_CLAMP} flex flex-col gap-md p-px`,
					tabIndex: "0",
				},
				regionHtml:
					'<div class="flex min-w-0 flex-col gap-xs"></div>' +
					'<div class="flex min-w-0 flex-col gap-xs">' +
					'<div dir="ltr" class="whitespace-pre-wrap break-words [font-variant-ligatures:none] text-secondary">1</div>' +
					"</div>" +
					'<div data-find-omitted="" class="text-secondary">... (12 more lines)</div>',
				gutters: 0,
				hasCellTag: false,
				bodyClass: "flex w-full",
				columnClass: "flex-1 min-w-0 flex flex-col justify-center epitaxy-code-size gap-md text-code",
				pathRow:
				{
					className: "flex min-w-0",
					findOmitted: "",
				},
				copyBesideColumn: true,
			},
		);
	});
});
