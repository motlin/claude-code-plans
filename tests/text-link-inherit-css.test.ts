import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {blockEnd, ruleStart} from "./css-rule";
import {ruleDeclarations} from "./markdown-css";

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
	it("sets color: inherit and a 1px underline inside @layer components so a caller's text-* utility wins", () =>
	{
		const start = ruleStart(css, ".text-link-inherit");
		const declarations = ruleDeclarations(css, ".text-link-inherit");

		expect(
			{
				color: declarations["color"],
				thickness: declarations["text-decoration-thickness"],
				layer: enclosingLayer(start),
			},
		).toEqual(
			{
				color: "inherit",
				thickness: "var(--_text-link-width, 1px)",
				layer: "components",
			},
		);
	});

	// Upstream's stylesheet has an unlayered global `button[aria-busy="true"] { cursor: progress; }`, so a busy disabled
	// TextLink (the stale-compact band while compacting) shows progress even with `cursor-default` on it.
	it("gives busy buttons cursor: progress from an unlayered rule that beats cursor-default", () =>
	{
		const start = ruleStart(css, 'button[aria-busy="true"]');
		const rule = start === -1 ? "" : css.slice(start, blockEnd(css, start) + 1);

		expect(
			{
				setsProgress: rule.includes("cursor: progress;"),
				layer: start === -1 ? "missing" : enclosingLayer(start),
			},
		).toEqual(
			{
				setsProgress: true,
				layer: null,
			},
		);
	});
});
