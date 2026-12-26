// @vitest-environment jsdom

import {cleanup, render, screen} from "@testing-library/react";
import {readFileSync} from "node:fs";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {ruleStart} from "./css-rule";
import {FINE_POINTER_QUERY} from "./fine-pointer-query";

import
{
	FIZZY_LAKE_ATTRIBUTE,
	FIZZY_LAKE_COLOR,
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

	it("keeps the color and type parts on by default; panels is the base look now, so html no longer names it", () =>
	{
		expect(
			{
				parts: FIZZY_LAKE_PARTS,
				attribute: FIZZY_LAKE_ATTRIBUTE,
				color: FIZZY_LAKE_COLOR,
				type: FIZZY_LAKE_TYPE,
			},
		).toStrictEqual(
			{
				parts: ["color", "type"],
				attribute: "color type",
				color: true,
				type: true,
			},
		);
	});

	it("reads one part from the nearest context, defaulting to the switch", () =>
	{
		function Probe()
		{
			return <span data-testid="parts">{`${useFizzyLake("color")} ${useFizzyLake("type")}`}</span>;
		}
		render(
			<>
				<Probe />
				<FizzyLakeContext.Provider value={TYPE_ONLY}>
					<Probe />
				</FizzyLakeContext.Provider>
			</>,
		);
		expect(screen.getAllByTestId("parts").map((el) => el.textContent)).toStrictEqual(["true true", "false true"]);
	});
});

describe("fine-pointer Tailwind variant", () =>
{
	it("wraps upstream's fine-pointer media query alone, so coarse pointers keep 32px controls", () =>
	{
		const css = readFileSync("src/styles/globals.css", "utf8");
		const start = ruleStart(css, "@custom-variant fine-pointer");
		const body = start === -1 ? "" : css.slice(start, css.indexOf("\n}", start) + 2);

		expect(body.replaceAll(/\s+/g, " ")).toBe(
			`@custom-variant fine-pointer { @media ${FINE_POINTER_QUERY} { @slot; } }`,
		);
	});
});
