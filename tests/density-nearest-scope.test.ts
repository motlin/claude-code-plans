// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";

const styles = readFileSync("src/styles/globals.css", "utf8");

function variantSelector(name: "compact" | "comfortable"): string
{
	const body = styles.match(new RegExp(`^@custom-variant ${name} \\((.+)\\);$`, "m"))?.[1];
	if (body === undefined) throw new Error(`no @custom-variant ${name}`);
	return body.replaceAll("&", ".subject");
}

const C = "comfortable";
const K = "compact";

/** Nests the subject in each density scope, outermost first. */
function resolve(scopes: readonly string[]):
{
	compact: boolean;
	comfortable: boolean;
}
{
	const open = scopes.map((density) => `<div data-density="${density}">`).join("");
	const close = "</div>".repeat(scopes.length);
	document.body.innerHTML = `${open}<div class="subject"></div>${close}`;
	const subject = document.querySelector(".subject");
	if (subject === null) throw new Error("no subject");
	return {
		compact: subject.matches(variantSelector("compact")),
		comfortable: subject.matches(variantSelector("comfortable")),
	};
}

describe("density selectors follow the nearest [data-density] scope", () =>
{
	it("resolves compact: and comfortable: to the closest scope, up to four nested scopes", () =>
	{
		const cases = [[], [C], [K], [C, K], [K, C], [C, K, C], [K, C, K], [C, K, C, K], [K, C, K, C]] as const;

		expect(
			Object.fromEntries(cases.map((scopes) => [scopes.join(" > ") || "none", resolve(scopes)])),
		).toStrictEqual(
			{
				none:
				{
					compact: false,
					comfortable: false,
				},
				comfortable:
				{
					compact: false,
					comfortable: true,
				},
				compact:
				{
					compact: true,
					comfortable: false,
				},
				"comfortable > compact":
				{
					compact: true,
					comfortable: false,
				},
				"compact > comfortable":
				{
					compact: false,
					comfortable: true,
				},
				"comfortable > compact > comfortable":
				{
					compact: false,
					comfortable: true,
				},
				"compact > comfortable > compact":
				{
					compact: true,
					comfortable: false,
				},
				"comfortable > compact > comfortable > compact":
				{
					compact: true,
					comfortable: false,
				},
				"compact > comfortable > compact > comfortable":
				{
					compact: false,
					comfortable: true,
				},
			},
		);
	});
});
