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

describe("tail overhang (upstream e8h5q _actionsShown / _lineOverhang)", () =>
{
	it("sets --tail-actions under shown actions and pulls the idle line up by upstream's calc", () =>
	{
		expect(
			{
				safari: atRule("@supports (font: -apple-system-body)"),
				other: atRule("@supports not (font: -apple-system-body)"),
				line: ruleDeclarations(css, ".epitaxy-tail-line-overhang"),
				short: atRule(
					"@media (hover: hover) and (pointer: fine), (hover: hover) and (pointer: none) { :where(body[data-vh-max-420]) .epitaxy-tail-line-overhang",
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
				short: "@media (hover: hover) and (pointer: fine), (hover: hover) and (pointer: none) { :where(body[data-vh-max-420]) .epitaxy-tail-line-overhang { margin-bottom: 0px; } }",
			},
		);
	});
});
