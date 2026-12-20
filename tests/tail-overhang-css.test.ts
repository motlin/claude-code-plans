import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {describe, expect, it} from "vite-plus/test";
import {blockEnd, ruleStart, withoutComments} from "./css-rule";
import {ruleDeclarations} from "./markdown-css";

const globalsCss = readFileSync(resolve(__dirname, "..", "src", "styles", "globals.css"), "utf8");
const flatten = (css: string) => css.replace(/\s+/g, " ").replaceAll("( ", "(").replaceAll(" )", ")");
const css = flatten(withoutComments(globalsCss));

/** The whole at-rule opened by `prelude`, flattened, from its prelude to its closing brace. */
function atRule(prelude: string): string
{
	const open = ruleStart(css, prelude);
	return open === -1 ? "" : css.slice(open, blockEnd(css, open) + 1);
}

describe("tail overhang (upstream e8h5q _actionsShown / _lineOverhang / _rowOverhang / _underPrompt / _turnBoxUnderPrompt / _strip)", () =>
{
	it("sets --tail-actions under shown actions and pulls the idle line and the working row up by upstream's calcs", () =>
	{
		expect(
			{
				safari: atRule("@supports (font: -apple-system-body)"),
				other: atRule("@supports not (font: -apple-system-body)"),
				line: ruleDeclarations(css, ".epitaxy-tail-line-overhang"),
				row: ruleDeclarations(css, ".epitaxy-tail-row-overhang"),
				short: atRule(
					"@media (hover: hover) and (pointer: fine), (hover: hover) and (pointer: none) { :where(body[data-vh-max-420]) .epitaxy-tail-line-overhang, :where(body[data-vh-max-420]) .epitaxy-tail-row-overhang",
				),
				underPrompt: ruleDeclarations(
					css,
					"[data-transcript-before-cards]:empty + .epitaxy-tail-under-prompt, [data-transcript-before-cards]:empty + .epitaxy-tail-under-prompt-while-row-away[data-row-left-empty]",
				),
				turnBoxUnderPrompt: ruleDeclarations(
					css,
					"[data-transcript-before-cards]:empty + .epitaxy-tail-turn-box-under-prompt [data-turn-box], [data-transcript-before-cards]:empty + .epitaxy-tail-turn-box-while-row-away[data-row-left-empty] [data-turn-box]",
				),
				laterOwnRow: ruleDeclarations(css, ".epitaxy-tail-strip > [data-code-own-row]:not(:first-child)"),
				afterTail: ruleDeclarations(css, ".epitaxy-tail-strip:not(:empty) + [data-transcript-after-tail]"),
				afterTailButton: ruleDeclarations(
					css,
					".epitaxy-tail-strip:not(:empty):has(button) + [data-transcript-after-tail]",
				),
			},
		).toStrictEqual(
			{
				safari: "@supports (font: -apple-system-body) { .epitaxy-tail-actions-shown:has(> * > * > [data-transcript-last-row-controls] > *) { --tail-actions: 1; } }",
				other: "@supports not (font: -apple-system-body) { .epitaxy-tail-actions-shown:has(> * > * > [data-transcript-last-row-controls]:not(:empty)) { --tail-actions: 1; } }",
				line:
				{
					"margin-bottom":
						"max(-40px, var(--tail-actions, 0) * (var(--chat-turn-gap) - var(--cds-pad-xs) - 2 * var(--cds-gap-xs) - 1.5rem * var(--cds-rem-scale, 1)))",
				},
				row:
				{
					"margin-bottom":
						"max(-40px, var(--tail-actions, 0) * -1 * (var(--cds-gap-xs) + 1.5rem * var(--cds-rem-scale, 1)))",
				},
				short: "@media (hover: hover) and (pointer: fine), (hover: hover) and (pointer: none) { :where(body[data-vh-max-420]) .epitaxy-tail-line-overhang, :where(body[data-vh-max-420]) .epitaxy-tail-row-overhang { margin-bottom: 0px; } }",
				underPrompt:
				{
					"--under-prompt": "1",
				},
				turnBoxUnderPrompt:
				{
					"margin-top": "var(--cds-gap-xs) !important",
				},
				laterOwnRow:
				{
					"--under-prompt": "0",
				},
				afterTail:
				{
					"--after-tail-gap": "-5px",
				},
				afterTailButton:
				{
					"--after-tail-gap": "2rem",
				},
			},
		);
	});
});
