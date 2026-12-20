// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {Context7Renderer} from "../src/components/tool-renderers/context7-renderer";
import {GrepRenderer} from "../src/components/tool-renderers/grep-renderer";
import {GlobRenderer} from "../src/components/tool-renderers/glob-renderer";
import {McpRenderer} from "../src/components/tool-renderers/mcp-renderer";
import {ToolAwaitingResultContext} from "../src/components/tool-renderers/tool-awaiting-result-context";
import type {ClientToolCall} from "../src/components/tool-renderers/types";

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
	getHighlighterSync: () => null,
	getHighlighterVersion: () => 0,
	subscribeHighlighter: () => () =>
	{
	},
}));

const writeText = vi.fn<(text: string) => Promise<void>>(async () => Promise.resolve());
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

afterEach(() =>
{
	cleanup();
	writeText.mockClear();
});

const TOLD =
	"Error: result (75,442 characters across 1,903 lines) exceeds maximum allowed tokens. Output has been saved to /x/tool-results/mcp-1.txt.\nFormat: Plain text";

function call(name: string, input: Record<string, unknown>, extra: Partial<ClientToolCall> = {}): ClientToolCall
{
	return {
		id: "tool-call-1",
		name,
		input,
		param: "",
		sourceUuid: "source-1",
		...extra,
	};
}

function copiedText(): string | undefined
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Copy",
			},
		),
	);
	return writeText.mock.calls[0]?.[0];
}

describe("KeyValueCard Input/Output sections (upstream qx / Xx / tS)", () =>
{
	it("labels a Grep card's Input and Output, rules between them and clamps the input to max-h-40", () =>
	{
		const {container} = render(
			<GrepRenderer
				toolCall={call(
					"Grep",
					{
						pattern: "alice",
					},
					{
						result: "a.ts",
					},
				)}
			/>,
		);
		const labels = [...container.querySelectorAll(".text-body-medium.text-primary[data-find-omitted]")];
		const input = container.querySelector<HTMLElement>('[aria-label="Tool call input"]');
		expect(
			{
				labels: labels.map((label) => label.textContent),
				rules: container.querySelectorAll("[role=separator][data-cds=Separator]").length,
				borderT: container.querySelectorAll(".border-t").length,
				input: [input?.getAttribute("role"), input?.tabIndex, input?.className, input?.textContent],
				stack: input?.parentElement?.parentElement?.className,
				copy: copiedText(),
			},
		).toStrictEqual(
			{
				labels: ["Input", "Output"],
				rules: 1,
				borderT: 0,
				input: [
					"group",
					0,
					"max-h-40 overflow-y-auto scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0",
					"pattern: alice",
				],
				stack: "flex flex-col gap-md",
				copy: "pattern: alice\n\na.ts",
			},
		);
	});

	it("shows a no-param card's output bare, with no label or rule", () =>
	{
		const {container} = render(
			<McpRenderer
				toolCall={call(
					"mcp__x__y",
					{},
					{
						result: "done",
					},
				)}
			/>,
		);
		expect(
			{
				labels: container.querySelectorAll("[data-find-omitted]").length,
				rules: container.querySelectorAll("[role=separator][data-cds=Separator]").length,
				borderT: container.querySelectorAll(".border-t").length,
				output: container.querySelector('[aria-label="Tool output"]')?.textContent,
			},
		).toStrictEqual(
			{
				labels: 0,
				rules: 0,
				borderT: 0,
				output: "done",
			},
		);
	});

	it("draws a saved MCP result as the note and closed fold, and copies the input plus the full told-Claude text", () =>
	{
		const {container} = render(
			<McpRenderer
				toolCall={call(
					"mcp__gmail__search",
					{
						query: "x",
					},
					{
						result: TOLD,
						outputShape:
						{
							note:
							{
								kind: "saved",
								path: "/x/tool-results/mcp-1.txt",
							},
							toldClaude: TOLD,
						},
					},
				)}
			/>,
		);
		const visibleBefore = container.textContent.includes("exceeds maximum allowed tokens");
		const copy = copiedText();
		const trigger = screen.getByRole(
			"button",
			{
				name: "Details for Claude",
			},
		);
		const fold = trigger.closest("[data-cds=Collapsible]");
		const outputSection = container
			.querySelector(".text-footnote[data-find-omitted] > span")
			?.closest(".flex.flex-col.gap-xs");
		const triggerClasses = trigger.className.split(" ");
		fireEvent.click(trigger);
		expect(
			{
				visibleBefore,
				note: container.querySelector(".text-footnote[data-find-omitted] > span")?.textContent,
				visibleAfter: container.textContent.includes("exceeds maximum allowed tokens"),
				copy,
				foldAfterOutput: outputSection?.nextElementSibling === fold,
				foldParents: [fold?.parentElement?.className, fold?.parentElement?.parentElement?.className],
				triggerHas: ["flex", "min-h-control", "w-full", "text-footnote", "text-secondary"].filter((c) =>
					triggerClasses.includes(c),
				),
				triggerLacks: ["inline-flex", "w-fit", "text-muted-as-secondary"].filter((c) =>
					triggerClasses.includes(c),
				),
			},
		).toStrictEqual(
			{
				visibleBefore: false,
				note: "mcp-1.txt",
				visibleAfter: true,
				copy: `query: x\n\n${TOLD}`,
				foldAfterOutput: true,
				foldParents: [
					"flex flex-col gap-md",
					"flex-1 min-w-0 flex flex-col justify-center gap-sm text-body text-secondary whitespace-pre-wrap break-words",
				],
				triggerHas: ["flex", "min-h-control", "w-full", "text-footnote", "text-secondary"],
				triggerLacks: [],
			},
		);
	});

	it("says No output with no copy button for an empty paramless Glob", () =>
	{
		const {container} = render(
			<GlobRenderer
				toolCall={call(
					"Glob",
					{},
					{
						result: "(Glob completed with no output)",
						outputShape:
						{
							status: "empty",
						},
					},
				)}
			/>,
		);
		expect(
			{
				text: container.textContent,
				copy: screen.queryByRole(
					"button",
					{
						name: "Copy",
					},
				),
			},
		).toStrictEqual(
			{
				text: "No output",
				copy: null,
			},
		);
	});

	it("says Waiting for the result under Output for a call awaiting its result, copying just the input", () =>
	{
		const {container} = render(
			<ToolAwaitingResultContext value>
				<GrepRenderer
					toolCall={call(
						"Grep",
						{
							pattern: "p",
						},
					)}
				/>
			</ToolAwaitingResultContext>,
		);
		expect(
			{
				labels: [...container.querySelectorAll(".text-body-medium[data-find-omitted]")].map(
					(l) => l.textContent,
				),
				waiting: container.querySelector("div.text-muted-as-secondary[data-find-omitted]:not(.text-footnote)")
					?.textContent,
				copy: copiedText(),
			},
		).toStrictEqual(
			{
				labels: ["Input", "Output"],
				waiting: "Waiting for the result",
				copy: "pattern: p",
			},
		);
	});

	it("shows no output section for a call without a result that is not awaiting one (upstream xu gate)", () =>
	{
		const {container} = render(
			<GrepRenderer
				toolCall={call(
					"Grep",
					{
						pattern: "p",
					},
				)}
			/>,
		);
		expect(
			{
				text: container.textContent,
				labels: [...container.querySelectorAll(".text-body-medium[data-find-omitted]")].map(
					(l) => l.textContent,
				),
			},
		).toStrictEqual(
			{
				text: "Inputpattern: p",
				labels: ["Input"],
			},
		);
	});

	it("draws nothing for a paramless call awaiting its result (upstream ym)", () =>
	{
		const {container} = render(
			<ToolAwaitingResultContext value>
				<McpRenderer toolCall={call("mcp__x__y", {})} />
			</ToolAwaitingResultContext>,
		);
		expect(container.innerHTML).toBe("");
	});

	it("copies the whole output for a preview, not just the preview body", () =>
	{
		const output =
			"Output too large (74.1KB). Full output saved to: /x/tool-results/a.txt\n\nPreview (first 2KB):\nline1";
		render(
			<GrepRenderer
				toolCall={call(
					"Grep",
					{
						pattern: "p",
					},
					{
						result: output,
						outputShape:
						{
							note:
							{
								kind: "preview",
								path: "/x/tool-results/a.txt",
							},
							body: "line1",
						},
					},
				)}
			/>,
		);
		expect(copiedText()).toBe(`pattern: p\n\n${output}`);
	});
});

describe("KeyValueCard body kinds (upstream aS / o_)", () =>
{
	it("moves a generic tool's JSON result into a closed Raw data fold, using the transcript's full JSON (upstream Yn / sL)", () =>
	{
		const {container} = render(
			<McpRenderer
				toolCall={call(
					"mcp__x__get",
					{
						x: "1",
					},
					{
						result: '{"a":1}',
					},
				)}
			/>,
		);
		const before =
		{
			output: container.querySelector('[aria-label="Tool output"]'),
			labels: [...container.querySelectorAll(".text-body-medium[data-find-omitted]")].map((l) => l.textContent),
			panel: container.querySelector('[aria-label="Raw data"]'),
		};
		const copy = copiedText();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Raw data",
				},
			),
		);
		const panel = container.querySelector('[role="group"][aria-label="Raw data"][dir="ltr"]');
		const opened =
		{
			text: panel?.textContent,
			codeSize: panel?.className.includes("epitaxy-code-size text-code"),
		};
		cleanup();
		const cut = render(
			<McpRenderer
				toolCall={call(
					"mcp__db__q",
					{},
					{
						result: '{"ok":\n... (1 more lines)',
						resultJson: '{\n  "ok": true\n}',
					},
				)}
			/>,
		).container;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Raw data",
				},
			),
		);
		expect(
			{
				before,
				copy,
				opened,
				cut: cut.querySelector('[aria-label="Raw data"]')?.textContent,
				cutTile: cut.querySelector(".epitaxy-code-card"),
			},
		).toStrictEqual(
			{
				before:
				{
					output: null,
					labels: ["Input"],
					panel: null,
				},
				copy: 'x: 1\n\n{\n  "a": 1\n}',
				opened:
				{
					text: '{\n  "a": 1\n}',
					codeSize: true,
				},
				cut: '{\n  "ok": true\n}',
				cutTile: null,
			},
		);
	});

	it("keeps an error JSON's message as the Output body beside the Raw data fold, which also holds the told-Claude text", () =>
	{
		const {container} = render(
			<McpRenderer
				toolCall={call(
					"mcp__x__get",
					{
						x: "1",
					},
					{
						result: '{"ok":false,"error":"Not allowed here"}',
						outputShape:
						{
							body: '{"ok":false,"error":"Not allowed here"}',
							toldClaude: "told",
						},
					},
				)}
			/>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Raw data",
				},
			),
		);
		expect(
			{
				body: container.querySelector('[aria-label="Tool output"]')?.textContent,
				raw: container.querySelector('[aria-label="Raw data"]')?.textContent,
				details: screen.queryByRole(
					"button",
					{
						name: "Details for Claude",
					},
				),
			},
		).toStrictEqual(
			{
				body: "Not allowed here",
				raw: '{\n  "ok": false,\n  "error": "Not allowed here"\n}\n\ntold',
				details: null,
			},
		);
	});

	it("keeps browser_batch's and upstream o6 read_page's JSON results as code tiles (exempt from the raw split)", () =>
	{
		expect(
			["mcp__claude-in-chrome__browser_batch", "mcp__claude-in-chrome__read_page"].map((name) =>
			{
				const {container, unmount} = render(
					<McpRenderer
						toolCall={call(
							name,
							{},
							{
								result: '{"ok":true}',
							},
						)}
					/>,
				);
				const shown =
				{
					tile: container.querySelector(".epitaxy-code-card")?.textContent,
					raw: screen.queryByRole(
						"button",
						{
							name: "Raw data",
						},
					),
				};
				unmount();
				return shown;
			}),
		).toStrictEqual([
			{
				tile: '{\n  "ok": true\n}',
				raw: null,
			},
			{
				tile: '{\n  "ok": true\n}',
				raw: null,
			},
		]);
	});

	it("never renders Grep output as markdown", () =>
	{
		const {container} = render(
			<GrepRenderer
				toolCall={call(
					"Grep",
					{
						pattern: "x",
					},
					{
						result: "a **x** b",
					},
				)}
			/>,
		);
		expect(container.querySelector("strong")).toBeNull();
	});

	it("renders context7 markdown in the Tool output body, not an ad-hoc text-xs wrapper", () =>
	{
		const {container} = render(
			<Context7Renderer
				toolCall={call(
					"mcp__context7__get-library-docs",
					{
						id: "x",
					},
					{
						result: "## Docs\n- a",
					},
				)}
			/>,
		);
		expect(
			{
				heading: container.querySelector('[aria-label="Tool output"] > div.whitespace-normal h3')?.textContent,
				adHoc: container.querySelector(".text-xs.text-primary"),
			},
		).toStrictEqual(
			{
				heading: "Docs",
				adHoc: null,
			},
		);
	});
});
