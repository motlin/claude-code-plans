import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {blockEnd} from "./css-rule";

const styles = readFileSync("src/styles/globals.css", "utf8");

/** The body of the `@media query` block that mentions `rule`, or null. */
function media(query: string, rule = ".epitaxy-sticky-prompt-"): string | null
{
	const heading = `\n@media ${query}\n{`;
	for (let start = styles.indexOf(heading); start !== -1; start = styles.indexOf(heading, start + 1))
	{
		const open = styles.indexOf("{", start);
		const body = styles.slice(open, blockEnd(styles, open) + 1);
		if (body.includes(rule)) return body;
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

describe("pinned prompt CSS (upstream inline styles c2f8fcbf8 and c6a70fa98)", () =>
{
	const solid = [
		"--epitaxy-pinned-prompt-band: var(--epitaxy-pinned-prompt-surface)",
		"--epitaxy-pinned-prompt-ground: none",
		"--epitaxy-pinned-prompt-solid: initial",
	];

	it("frosts the band under the copy, and turns it solid when transparency is unwanted", () =>
	{
		expect(
			{
				root: declarations("[data-pinned-prompt]"),
				ground: declarations("[data-pinned-prompt-ground]"),
				fill: declarations("[data-pinned-prompt-fill]"),
				osSolid: declarations(
					"[data-pinned-prompt]",
					media(
						"(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)",
						"[data-pinned-prompt]",
					),
					"\t",
				),
				rootSolid: declarations(
					':is([data-cds-opaque-toolbars], [data-cds-contrast="more"], [data-engine-backdrop-on], [data-engine-glass])\n\t[data-pinned-prompt]',
				),
				fadeGround: declarations("[data-pinned-prompt] .page-fade-t-soft"),
				fade: declarations("@utility page-fade-t-soft"),
			},
		).toStrictEqual(
			{
				root: [
					"--epitaxy-pinned-prompt-surface: var(--epitaxy-transcript-surface, var(--color-surface-1))",
					"--epitaxy-pinned-prompt-band: transparent",
					"--epitaxy-pinned-prompt-ground: block",
					"--epitaxy-pinned-prompt-solid: hidden",
				],
				ground: [
					"-webkit-backdrop-filter: blur(8px)",
					"backdrop-filter: blur(8px)",
					"mask-image: linear-gradient(0deg, #0000, #0000000d 5px, #0000003b 10px, #0000009c 15px, #000 20px)",
				],
				fill: [
					"background-color: var(--epitaxy-pinned-prompt-surface)",
					"opacity: 0.7",
					"will-change: opacity",
					"mask-image: linear-gradient(0deg, #0000, #00000029 5px, #00000080 10px, #000000d6 15px, #000 20px)",
				],
				osSolid: solid,
				rootSolid: solid,
				fadeGround: ["--cds-ground: var(--epitaxy-pinned-prompt-surface)"],
				fade: [
					"background-image: linear-gradient(\n\t\tto bottom,\n\t\tvar(--cds-ground, var(--color-page)),\n\t\tcolor-mix(in srgb, var(--cds-ground, var(--color-page)) 84%, transparent) 25%,\n\t\tcolor-mix(in srgb, var(--cds-ground, var(--color-page)) 50%, transparent) 50%,\n\t\tcolor-mix(in srgb, var(--cds-ground, var(--color-page)) 16%, transparent) 75%,\n\t\ttransparent\n\t)",
					"pointer-events: none",
				],
			},
		);
	});

	it("lands articles below the copy while it has room, and hands its end to the feed but not to nested scrollers", () =>
	{
		const room = "[data-epitaxy-transcript-region] [data-pinned-prompt-room]";
		const nested = ["", "-x", "-y"]
			.flatMap((axis) => ["auto", "hidden", "scroll"].map((value) => `.overflow${axis}-${value}`))
			.map((scroller) => `${room} ${scroller}`)
			.join(",\n");
		expect(
			{
				article: declarations(
					'[data-epitaxy-transcript-region] [data-pinned-prompt-room]:not([data-pinned-prompt-room="0"]) [role="article"]',
				),
				end: declarations(room),
				nestedEnd: declarations(nested),
			},
		).toStrictEqual(
			{
				article: ["scroll-margin-top: calc(3lh + 2 * var(--cds-pad-md) + 48px)"],
				end: ["--epitaxy-pinned-prompt-end: var(--epitaxy-sticky-prompt-end, 0px)"],
				nestedEnd: ["--epitaxy-pinned-prompt-end: 0px"],
			},
		);
	});

	it("paints the copy's parts from the band's properties, and fades a folded prompt's last line", () =>
	{
		const copy = `\n${readFileSync(new URL("../src/components/pinned-prompt.module.css", import.meta.url), "utf8")}`;
		const part = (name: string) => declarations(`.${name}`, copy);
		expect(
			{
				whileSolid: part("whileSolid"),
				ground: part("ground"),
				band: part("band"),
				bubbleBacking: part("bubbleBacking"),
				clip: part("clip"),
				image: part("image"),
				foldedWords: copy.includes(
					'\n@media not (forced-colors: active)\n{\n\t.words[data-folded="true"]\n\t{\n\t\tmask-image: linear-gradient(#000 calc(100% - 1lh), #0000 calc(100% + 0.4lh));\n\t}\n}',
				),
				forcedFade: copy.includes(
					"\n@media (forced-colors: active)\n{\n\t.fade\n\t{\n\t\tbackground: canvas;\n\t}\n}",
				),
			},
		).toStrictEqual(
			{
				whileSolid: ["visibility: var(--epitaxy-pinned-prompt-solid)"],
				ground: ["display: var(--epitaxy-pinned-prompt-ground)"],
				band: ["background-color: var(--epitaxy-pinned-prompt-band)"],
				bubbleBacking: ["background-color: var(--epitaxy-pinned-prompt-surface)"],
				clip: ["clip-path: inset(0 calc(var(--spacing) * 3))"],
				image: ["min-width: 2lh", "max-width: 6lh"],
				foldedWords: true,
				forcedFade: true,
			},
		);
	});
});
