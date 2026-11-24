// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {CrayonDoodle} from "../src/components/crayon-doodle";
import {crayonArt} from "../src/lib/crayon-art";
import upstreamArt from "./fixtures/crayon-art-upstream.json";

afterEach(() =>
{
	cleanup();
});

const DOCUMENT_STROKE_TRANSFORM = "translate(-14 6) rotate(7) scale(2.6)";

// dumps/make-something-new-tile-crayon-doodle-bundle-2026-11-18.js.txt §5a: upstream `Y(kind)` evaluated in Node from
// the 11-10 cb2e35da5 chunk, for every kind the Make something new strip draws.
describe("crayonArt", () =>
{
	it.each(["document", "slides", "design", "chart"] as const)("matches upstream's Y(%s) exactly", (kind) =>
	{
		expect(crayonArt(kind)).toStrictEqual(upstreamArt[kind]);
	});
});

describe("CrayonDoodle", () =>
{
	function describeDoodle(span: Element | null)
	{
		const svg = span?.querySelector("svg");
		const filter = svg?.querySelector("defs > filter");
		const group = svg?.querySelector("g");
		return {
			tag: span?.tagName,
			ariaHidden: span?.getAttribute("aria-hidden"),
			className: span?.getAttribute("class"),
			svg: Object.fromEntries([...(svg?.attributes ?? [])].map((attribute) => [attribute.name, attribute.value])),
			filter: [
				filter?.getAttribute("x"),
				filter?.getAttribute("y"),
				filter?.getAttribute("width"),
				filter?.getAttribute("height"),
			],
			primitives: [...(filter?.children ?? [])].map((primitive) =>
				Object.fromEntries([...primitive.attributes].map((attribute) => [attribute.name, attribute.value])),
			),
			group: Object.fromEntries(
				[...(group?.attributes ?? [])]
					.filter((attribute) => attribute.name !== "filter")
					.map((attribute) => [attribute.name, attribute.value]),
			),
			groupFilter: group?.getAttribute("filter") === `url(#${filter?.id})`,
			paths: [...(group?.querySelectorAll("path") ?? [])].map((path) => [
				path.getAttribute("stroke-width"),
				path.getAttribute("transform"),
			]),
		};
	}

	// dumps/artifact-cover-docs-back-sheet-doodle-bundle-doodle-cb2e35da5.js.txt:547-561: svg has only viewBox,
	// preserveAspectRatio and className; aria-hidden sits on the span.
	it("renders upstream's doodle layer (`Q`): a masked 12% span over a grain-filtered stroke group", () =>
	{
		const {container} = render(<CrayonDoodle kind="document" />);
		expect(describeDoodle(container.firstElementChild)).toStrictEqual(
			{
				tag: "SPAN",
				ariaHidden: "true",
				className: "pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] opacity-[0.12]",
				// Upstream's svg carries no aria-hidden or focusable: the wrapping span (and the tile around it) hides it.
				svg:
				{
					viewBox: "0 0 115 80",
					preserveAspectRatio: "xMidYMid slice",
					class: "block h-full w-full",
				},
				filter: ["-5%", "-5%", "110%", "110%"],
				primitives: [
					{
						type: "fractalNoise",
						baseFrequency: "0.9",
						numOctaves: "2",
						seed: "3",
						result: "noise",
					},
					{
						in: "SourceGraphic",
						in2: "noise",
						scale: "1.6",
						result: "warped",
					},
					{
						in: "noise",
						type: "matrix",
						values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.6 1.75",
						result: "grain",
					},
					{
						in: "warped",
						in2: "grain",
						operator: "in",
					},
				],
				group:
				{
					fill: "none",
					stroke: "currentColor",
					"stroke-linecap": "round",
					"stroke-linejoin": "round",
					transform: "translate(94.3 64.0) scale(1.15) translate(-57.5 -40)",
				},
				groupFilter: true,
				paths: [
					["1.4", DOCUMENT_STROKE_TRANSFORM],
					["1", DOCUMENT_STROKE_TRANSFORM],
					["1.4", DOCUMENT_STROKE_TRANSFORM],
					["1", DOCUMENT_STROKE_TRANSFORM],
				],
			},
		);
	});

	it("masks the doodle with upstream's radial gradient, as written (jsdom's CSSOM rewrites it)", () =>
	{
		const markup = renderToStaticMarkup(<CrayonDoodle kind="document" />);
		expect(/^<span [^>]*style="([^"]*)"/.exec(markup)?.[1]).toBe(
			"mask-image:radial-gradient(ellipse 44% 50% at 50% 50%, color-mix(in srgb, black 47%, transparent) 36%, black 100%)",
		);
	});
});
