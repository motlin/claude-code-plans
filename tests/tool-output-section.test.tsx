// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {LabelledSection, ToolOutputSection} from "../src/components/tool-renderers/tool-output-section";
import {collectFindRanges} from "../src/lib/find-in-page/match";
import {resolveToolOutput} from "../src/lib/tool-output-resolve";
import type {ToolOutputShape} from "../src/lib/tool-output-shape";

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
	getHighlighterSync: () => null,
	getHighlighterVersion: () => 0,
	subscribeHighlighter: () => () =>
	{
	},
}));

afterEach(cleanup);

const TOLD =
	"Error: result (9 characters) exceeds maximum allowed tokens. Output has been saved to /x/tool-results/a.txt.\nFormat: Plain text";

function draw(shape: ToolOutputShape, label?: string): HTMLElement
{
	const output = resolveToolOutput(
		shape,
		{
			allowMarkdown: true,
		},
	);
	return render(
		<div data-testid="host">
			<ToolOutputSection
				output={output}
				{...(label !== undefined &&
				{
					label,
				})}
			/>
		</div>,
	).getByTestId("host");
}

function noteText(container: HTMLElement): string | null | undefined
{
	return container.querySelector(".text-footnote.text-secondary[data-find-omitted]")?.textContent;
}

/** Upstream `Rv`: the saved file's element, its class and its text (the path's last name, `K7`). */
function noteFile(container: HTMLElement): [string, string | null, string | null] | undefined
{
	const file = container.querySelector(".text-footnote.text-secondary[data-find-omitted] > *");
	return file === null ? undefined : [file.tagName, file.getAttribute("class"), file.textContent];
}

describe("ToolOutputSection (upstream tS / Xx / iS)", () =>
{
	it("explains a saved result with a note and a closed Details for Claude fold", () =>
	{
		const container = draw(
			{
				note:
				{
					kind: "saved",
					path: "/x/tool-results/a.txt",
				},
				toldClaude: TOLD,
			},
		);
		const trigger = screen.getByRole(
			"button",
			{
				name: "Details for Claude",
			},
		);
		const root = trigger.closest("[data-cds]");
		const triggerClasses = trigger.className.split(" ");
		expect(
			{
				note: noteText(container),
				chip: container.querySelector("code.epitaxy-code-chip"),
				file: noteFile(container),
				expanded: trigger.getAttribute("aria-expanded"),
				classes: ["text-footnote", "text-secondary", "group/clp", "text-body", "text-muted-as-secondary"].map(
					(c) => triggerClasses.includes(c),
				),
				root: [root?.getAttribute("data-cds"), root?.hasAttribute("data-find-omitted")],
				toldInDom: container.textContent.includes("exceeds maximum allowed tokens"),
			},
		).toStrictEqual(
			{
				note: "This result is too long to show here. It’s saved in a.txt.",
				chip: null,
				file: ["SPAN", null, "a.txt"],
				expanded: "false",
				classes: [true, true, true, false, false],
				root: ["Collapsible", true],
				toldInDom: false,
			},
		);

		fireEvent.click(trigger);
		const panelRegion = container.querySelector<HTMLElement>('[role="group"][aria-label="Tool output"]');
		expect(
			{
				expanded: trigger.getAttribute("aria-expanded"),
				region: panelRegion?.className,
				text: panelRegion?.textContent,
			},
		).toStrictEqual(
			{
				expanded: "true",
				region: "max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0",
				text: TOLD,
			},
		);
	});

	it("words the preview, capped and whole-result notes exactly", () =>
	{
		const preview = noteText(
			draw(
				{
					note:
					{
						kind: "preview",
						path: "/x/tool-results/b.txt",
					},
					body: "x",
				},
			),
		);
		cleanup();
		const capped = noteText(
			draw(
				{
					note:
					{
						kind: "cappedPreview",
						path: "/x/tool-results/c.txt",
					},
					body: "x",
				},
			),
		);
		cleanup();
		const whole = noteText(
			draw(
				{
					note:
					{
						kind: "wholeResultShown",
					},
					body: "x",
				},
			),
		);
		expect([preview, capped, whole]).toStrictEqual([
			"This is the start of a longer result. The rest is saved in b.txt.",
			"This is the start of a longer result. Only part of the rest is saved, in c.txt.",
			"Claude received only the start of this result. More of it is in a saved file.",
		]);
	});

	it("names a Windows saved path by its last name too", () =>
	{
		const container = draw(
			{
				note:
				{
					kind: "preview",
					path: "C:\\x\\tool-results\\w.txt",
				},
				body: "x",
			},
		);
		expect(noteFile(container)).toStrictEqual(["SPAN", null, "w.txt"]);
	});

	it("masks the saved file's name and shows its spoofing characters, as upstream's zv draws u9(ME(K7(path)))", () =>
	{
		const rlo = String.fromCodePoint(0x202e);
		const container = draw(
			{
				note:
				{
					kind: "preview",
					path: `/x/tool-results/${rlo}ghp_${"A".repeat(36)}`,
				},
				body: "x",
			},
		);
		expect(noteFile(container)).toStrictEqual(["SPAN", null, `[U+202E]ghp_AAAA${"•".repeat(32)}`]);
	});

	it("draws the told-Claude text plain in the fold: secrets cloaked, URLs not linked (upstream H, no renderPlain)", () =>
	{
		const told = `${TOLD}\nSee https://e.com/x with ghp_${"A".repeat(36)}`;
		const container = draw(
			{
				note:
				{
					kind: "saved",
					path: "/x/tool-results/a.txt",
				},
				toldClaude: told,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Details for Claude",
				},
			),
		);
		const panelRegion = container.querySelector('[role="group"][aria-label="Tool output"]');
		expect(
			{
				links: panelRegion?.querySelectorAll("a").length,
				cloaks: panelRegion?.querySelectorAll("[data-redacted-secret]").length,
			},
		).toStrictEqual(
			{
				links: 0,
				cloaks: 1,
			},
		);
	});

	it("says No output or Waiting for the result in muted body text, find-omitted", () =>
	{
		const empty = draw(
			{
				status: "empty",
			},
		);
		const emptyStack = empty.firstElementChild;
		cleanup();
		const waiting = draw(
			{
				status: "waiting",
			},
		);
		const waitingLine = waiting.firstElementChild?.firstElementChild;
		expect(
			{
				emptyStack: emptyStack?.className,
				emptyChildren: [...(emptyStack?.children ?? [])].map((c) => [
					c.className,
					c.hasAttribute("data-find-omitted"),
					c.textContent,
				]),
				waiting: [
					waitingLine?.className,
					waitingLine?.hasAttribute("data-find-omitted"),
					waitingLine?.textContent,
				],
			},
		).toStrictEqual(
			{
				emptyStack: "flex flex-col gap-xs",
				emptyChildren: [["text-secondary", true, "No output"]],
				waiting: ["text-muted-as-secondary", true, "Waiting for the result"],
			},
		);
	});

	it("rules and labels the section only when given a label", () =>
	{
		const labelled = draw(
			{
				body: "out",
			},
			"Output",
		);
		const rule = labelled.firstElementChild;
		const stack = rule?.nextElementSibling;
		const label = stack?.firstElementChild;
		const shape =
		{
			rule: [
				rule?.className,
				...["role", "aria-orientation", "aria-hidden", "data-orientation", "data-cds"].map((a) =>
					rule?.getAttribute(a),
				),
			],
			borderT: labelled.querySelector(".border-t") !== null,
			stack: stack?.className,
			label: [label?.className, label?.hasAttribute("data-find-omitted"), label?.textContent],
		};
		cleanup();
		const bare = draw(
			{
				body: "out",
			},
		);
		expect(
			{
				...shape,
				bareRule: bare.querySelector("[role=separator]") !== null,
			},
		).toStrictEqual(
			{
				rule: [
					"shrink-0 bg-border forced-colors:bg-[color:CanvasText] h-px w-stretch in-data-[cds-popup]:bg-[color:var(--cds-border-line-muted,var(--cds-border))]",
					"separator",
					"horizontal",
					"true",
					"horizontal",
					"Separator",
				],
				borderT: false,
				stack: "flex flex-col gap-xs",
				label: ["text-body-medium text-primary", true, "Output"],
				bareRule: false,
			},
		);
	});

	it("lets in-app Find skip the label, the note, No output and the fold but match the body", () =>
	{
		const saved = draw(
			{
				note:
				{
					kind: "saved",
					path: "/x/tool-results/a.txt",
				},
				toldClaude: TOLD,
			},
			"Output",
		);
		const savedHits = ["Details for Claude", "Output", "too long"].map((q) => collectFindRanges(saved, q).length);
		cleanup();
		const body = draw(
			{
				note:
				{
					kind: "preview",
					path: "/x/tool-results/b.txt",
				},
				body: "zebra line",
			},
			"Output",
		);
		const bodyHits = ["zebra", "start of a longer"].map((q) => collectFindRanges(body, q).length);
		cleanup();
		const empty = draw(
			{
				status: "empty",
			},
		);
		expect(
			{
				savedHits,
				bodyHits,
				empty: collectFindRanges(empty, "No output").length,
			},
		).toStrictEqual(
			{
				savedHits: [0, 0, 0],
				bodyHits: [1, 0],
				empty: 0,
			},
		);
	});

	it("exports the bare labelled section", () =>
	{
		const {container} = render(
			<LabelledSection label="Input">
				<span>rows</span>
			</LabelledSection>,
		);
		expect(container.innerHTML).toBe(
			'<div class="flex flex-col gap-xs"><div data-find-omitted="" class="text-body-medium text-primary">Input</div><span>rows</span></div>',
		);
	});
});
