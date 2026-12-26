import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {ruleStart} from "./css-rule";
import {FINE_POINTER_QUERY} from "./fine-pointer-query";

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
