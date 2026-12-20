import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {blockEnd} from "./css-rule";

const styles = readFileSync("src/styles/globals.css", "utf8");

/** The body of the `@media query` block that holds sticky prompt rules, or null. */
function media(query: string): string | null
{
	const heading = `\n@media ${query}\n{`;
	for (let start = styles.indexOf(heading); start !== -1; start = styles.indexOf(heading, start + 1))
	{
		const open = styles.indexOf("{", start);
		const body = styles.slice(open, blockEnd(styles, open) + 1);
		if (body.includes(".epitaxy-sticky-prompt-")) return body;
	}
	return null;
}

/** The declarations of the last rule in `css` whose selector list is exactly `selector`, one per entry. */
function declarations(selector: string, css: string | null = styles, indent = ""): string[] | null
{
	if (css === null) return null;
	const start = css.lastIndexOf(`\n${indent}${selector}\n${indent}{`);
	if (start === -1) return null;
	const open = css.indexOf("{", start);
	return css
		.slice(open + 1, blockEnd(css, open))
		.split(";")
		.map((declaration) => declaration.trim())
		.filter((declaration) => declaration !== "");
}

describe("sticky prompt bubble CSS (upstream inline style c499e192a)", () =>
{
	it("peeks one line with the tail at the bottom, and opens to five lines on hover or focus", () =>
	{
		expect(
			{
				clip: declarations(".epitaxy-sticky-prompt-clip"),
				open: declarations(".epitaxy-sticky-prompt-clip:hover,\n.epitaxy-sticky-prompt-clip:focus-visible"),
				focus: declarations(".epitaxy-sticky-prompt-clip:focus-visible"),
			},
		).toStrictEqual(
			{
				clip: [
					"--epitaxy-sticky-line: var(--upstream-leading-body)",
					"--epitaxy-sticky-peek: calc(var(--epitaxy-sticky-line) + var(--cds-pad-md))",
					"max-height: var(--epitaxy-sticky-peek)",
					"text-align: start",
					"border-radius: 0 0 calc(var(--upstream-radius) + 4px) calc(var(--upstream-radius) + 4px)",
					"box-shadow: var(--cds-shadow-md)",
					"outline: none",
					"flex-direction: column",
					"justify-content: flex-end",
					"transition: max-height 0.22s cubic-bezier(0.215, 0.61, 0.355, 1)",
					"display: flex",
					"overflow: hidden",
				],
				open: [
					"max-height: calc(var(--epitaxy-sticky-peek) + var(--epitaxy-sticky-line) * 4 + var(--cds-pad-md))",
				],
				focus: ["outline: 1px solid var(--cds-focus-line, var(--cds-fill-accent))", "outline-offset: 2px"],
			},
		);
	});

	it("paints the bubble as the user-message wash over the transcript surface, entering from above", () =>
	{
		expect(
			{
				bubble: declarations(".epitaxy-sticky-prompt-bubble"),
				enter: styles.includes(
					"@keyframes epitaxy-sticky-prompt-enter\n{\n\t0%\n\t{\n\t\ttransform: translateY(calc(-1 * var(--epitaxy-sticky-peek)));\n\t}\n\tto\n\t{\n\t\ttransform: none;\n\t}\n}",
				),
			},
		).toStrictEqual(
			{
				bubble: [
					"padding: var(--cds-pad-md) var(--cds-pad-lg)",
					"border-radius: 0 0 calc(var(--upstream-radius) + 4px) calc(var(--upstream-radius) + 4px)",
					"background:\n\t\tlinear-gradient(var(--user-msg-bg), var(--user-msg-bg)),\n\t\tvar(--epitaxy-transcript-surface, var(--color-surface-1))",
					"color: var(--upstream-text-primary)",
					"font-family: var(--font-sans)",
					"font-size: var(--upstream-text-body)",
					"line-height: var(--upstream-leading-body)",
					"white-space: pre-wrap",
					"overflow-wrap: anywhere",
					"text-wrap: pretty",
					"animation: 0.22s cubic-bezier(0.215, 0.61, 0.355, 1) epitaxy-sticky-prompt-enter",
					"display: block",
				],
				enter: true,
			},
		);
	});

	it("drops the transition and the enter animation under reduced motion", () =>
	{
		const reducedMotion = media("(prefers-reduced-motion: reduce)");
		expect(
			{
				osClip: declarations(".epitaxy-sticky-prompt-clip", reducedMotion, "\t"),
				osBubble: declarations(".epitaxy-sticky-prompt-bubble", reducedMotion, "\t"),
				rootClip: declarations('[data-reduce-motion="true"] .epitaxy-sticky-prompt-clip'),
				rootBubble: declarations('[data-reduce-motion="true"] .epitaxy-sticky-prompt-bubble'),
				media: styles.includes(
					"@media (prefers-reduced-motion: reduce)\n{\n\t.epitaxy-sticky-prompt-clip\n\t{",
				),
			},
		).toStrictEqual(
			{
				osClip: ["transition: none"],
				osBubble: ["animation: none"],
				rootClip: ["transition: none"],
				rootBubble: ["animation: none"],
				media: true,
			},
		);
	});

	it("outlines the bubble in CanvasText under forced colors, so High Contrast keeps its edge", () =>
	{
		expect(declarations(".epitaxy-sticky-prompt-bubble", media("(forced-colors: active)"), "\t")).toStrictEqual([
			"outline-offset: -1px",
			"outline: 1px solid CanvasText",
		]);
	});
});
