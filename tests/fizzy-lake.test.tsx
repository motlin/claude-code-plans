// @vitest-environment jsdom

import {cleanup, render, screen} from "@testing-library/react";
import {readFileSync} from "node:fs";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {ruleStart} from "./css-rule";

import
{
	FIZZY_LAKE_ATTRIBUTE,
	FIZZY_LAKE_COLOR,
	FIZZY_LAKE_PANELS,
	FIZZY_LAKE_PANELS_FINE_POINTER_QUERY,
	FIZZY_LAKE_PARTS,
	FIZZY_LAKE_TYPE,
	FizzyLakeContext,
	type FizzyLakePart,
	useFizzyLake,
} from "../src/lib/fizzy-lake";
import * as fizzyLake from "../src/lib/fizzy-lake";

const TYPE_ONLY: readonly FizzyLakePart[] = ["type"];

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

describe("fizzy-lake switch", () =>
{
	// Upstream dropped data-flat-look and every flat-look rule (panels-flag-flat-look live check, 2026-11-21): the flat
	// look is unconditional, so nothing exports the attribute and no stylesheet selector depends on it.
	it("drops upstream's retired data-flat-look: no export and no globals.css selector on it", () =>
	{
		const css = readFileSync("src/styles/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
		expect(
			{
				exports: Object.keys(fizzyLake).filter((name) => /flat.?look/i.test(name)),
				selectors: css.match(/(?<=^|[{}])[^{}]*data-flat-look[^{}]*\{/g) ?? [],
			},
		).toStrictEqual(
			{
				exports: [],
				selectors: [],
			},
		);
	});

	it("adopts all three upstream parts by default, rendered as upstream's html[data-cds-fizzy-lake]", () =>
	{
		expect(
			{
				parts: FIZZY_LAKE_PARTS,
				attribute: FIZZY_LAKE_ATTRIBUTE,
				color: FIZZY_LAKE_COLOR,
				panels: FIZZY_LAKE_PANELS,
				type: FIZZY_LAKE_TYPE,
				fineQuery: FIZZY_LAKE_PANELS_FINE_POINTER_QUERY,
			},
		).toStrictEqual(
			{
				parts: ["color", "panels", "type"],
				attribute: "color panels type",
				color: true,
				panels: true,
				type: true,
				fineQuery: "(hover: hover) and (pointer: fine), (hover: hover) and (pointer: none)",
			},
		);
	});

	it("reads one part from the nearest context, defaulting to the switch", () =>
	{
		function Probe()
		{
			return (
				<span data-testid="parts">{`${useFizzyLake("color")} ${useFizzyLake("panels")} ${useFizzyLake("type")}`}</span>
			);
		}
		render(
			<>
				<Probe />
				<FizzyLakeContext.Provider value={TYPE_ONLY}>
					<Probe />
				</FizzyLakeContext.Provider>
			</>,
		);
		expect(screen.getAllByTestId("parts").map((el) => el.textContent)).toStrictEqual([
			"true true true",
			"false false true",
		]);
	});
});

describe("panels-fine Tailwind variant", () =>
{
	it("wraps upstream's fine-pointer media query around a fizzy-lake panels descendant, so coarse pointers keep 32px controls", () =>
	{
		const css = readFileSync("src/styles/globals.css", "utf8");
		const start = ruleStart(css, "@custom-variant panels-fine");
		const body = start === -1 ? "" : css.slice(start, css.indexOf("\n}", start) + 2);

		expect(body.replaceAll(/\s+/g, " ")).toBe(
			`@custom-variant panels-fine { @media ${FIZZY_LAKE_PANELS_FINE_POINTER_QUERY} { &:where([data-cds-fizzy-lake~="panels"] *) { @slot; } } }`,
		);
	});
});
