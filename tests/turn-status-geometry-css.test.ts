import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {describe, expect, it} from "vite-plus/test";
import {ruleDeclarations} from "./markdown-css";

const globalsCss = readFileSync(resolve(__dirname, "..", "src", "styles", "globals.css"), "utf8");
const flatten = (css: string) => css.replace(/\s+/g, " ").replaceAll("( ", "(").replaceAll(" )", ")");

const CARD_RESET_SELECTOR =
	'[data-cds="AssistantMessage"] :is([data-cds="Card"], [data-cds="Surface"], [data-cds="Panel"], [data-cds="Banner"], [data-cds="Aside"], [data-cds="Accordion"], [data-cds="PreviewCard"], [data-cds="Table"], [data-cds="DataTable"], [data-cds="AskUserQuestion"], [data-cds="CommentCard"], [data-cds="ChartContainer"], [data-cds="PointChartContainer"], [data-cds="CellChartContainer"], [data-cds="FileDiff"], [data-cds="UserMessage"])';

describe("TurnStatus row geometry tokens (c6a992d55 AssistantMessage)", () =>
{
	it("defines upstream's assistant text inset/stop on AssistantMessage, the card reset and the w-stretch utility", () =>
	{
		const css = flatten(globalsCss);

		expect(
			{
				tokens: ruleDeclarations(css, '[data-cds="AssistantMessage"]'),
				reset: ruleDeclarations(css, CARD_RESET_SELECTOR),
				stretch: ruleDeclarations(css, "@utility w-stretch"),
			},
		).toStrictEqual(
			{
				tokens:
				{
					"--cds-assistant-message-text-inset": "4px",
					"--cds-assistant-message-text-stop": "clamp(0px, (100% - 384px) * 0.175, 56px)",
				},
				reset:
				{
					"--cds-assistant-message-text-inset": "0px",
					"--cds-assistant-message-text-stop": "0px",
				},
				stretch:
				{
					width: "stretch",
				},
			},
		);
	});

	it("lays a TurnStatus row out with upstream's .cds-row-line rule", () =>
	{
		expect(ruleDeclarations(flatten(globalsCss), ".cds-row-line")).toStrictEqual(
			{
				"--cds-outset-x": "var(--cds-pad-xs)",
				"padding-block": "calc((var(--cds-h-control) - 1lh) / 2)",
				"margin-inline-start": "calc(var(--cds-assistant-message-text-inset, 0px) - var(--cds-outset-x))",
				"margin-inline-end": "calc(var(--cds-assistant-message-text-stop, 0px) - var(--cds-outset-x))",
			},
		);
	});

	it("lists every w-stretch fallback in upstream's order", () =>
	{
		const body = /@utility w-stretch \{([^}]*)\}/.exec(flatten(globalsCss))?.[1]?.trim();

		expect(body).toBe("width: -webkit-fill-available; width: -moz-available; width: stretch;");
	});

	it("sizes the error/hook notice markers like upstream's epitaxy-notice-row / epitaxy-reply-size-line", () =>
	{
		const css = flatten(globalsCss);

		expect(
			{
				row: ruleDeclarations(
					css,
					'.epitaxy-transcript-typography [data-cds="AssistantMessage"] .epitaxy-notice-row',
				),
				line: ruleDeclarations(
					css,
					'.epitaxy-transcript-typography [data-cds="AssistantMessage"] .epitaxy-reply-size-line',
				),
			},
		).toStrictEqual(
			{
				row:
				{
					"--notice-line": "var(--upstream-leading-prose)",
					"margin-block":
						"calc((var(--cds-h-control) - var(--notice-line, var(--upstream-leading-body))) / 2 - var(--cds-pad-xs))",
				},
				line:
				{
					"--upstream-text-body": "var(--upstream-text-prose)",
					"--upstream-leading-body": "var(--upstream-leading-prose)",
				},
			},
		);
	});
});
