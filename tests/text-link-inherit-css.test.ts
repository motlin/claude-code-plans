import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {blockEnd, ruleStart} from "./css-rule";

const css = readFileSync("src/styles/globals.css", "utf8");

/** The `@layer` name whose block encloses `index` in `css`, or null when `index` is unlayered. */
function enclosingLayer(index: number): string | null
{
	const pattern = /@layer\s+([\w-]+)\s*\{/g;
	let layer: string | null = null;
	for (let match = pattern.exec(css); match !== null && match.index < index; match = pattern.exec(css))
	{
		if (blockEnd(css, match.index) > index) layer = match[1] ?? null;
	}
	return layer;
}

describe(".text-link-inherit", () =>
{
	// Upstream's TextLink tailwind-merges the caller's className, so the peer row's `text-primary` beats `text-inherit`.
	// Locally that only holds when the `color: inherit` rule sits below the utilities layer.
	it("sets color: inherit inside @layer components so a caller's text-* utility wins", () =>
	{
		const start = ruleStart(css, ".text-link-inherit");
		const rule = css.slice(start, blockEnd(css, start) + 1);

		expect(
			{
				setsInherit: rule.includes("color: inherit;"),
				layer: enclosingLayer(start),
			},
		).toEqual(
			{
				setsInherit: true,
				layer: "components",
			},
		);
	});
});
