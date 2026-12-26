import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {ruleStart} from "./css-rule";

const styles = readFileSync("src/styles/globals.css", "utf8");

function block(selector: string): string
{
	const start = ruleStart(styles, `\n${selector}`);
	if (start === -1) return "";
	return styles.slice(start, styles.indexOf("\n}", start));
}

function token(source: string, name: string): string | null
{
	return source.match(new RegExp(`\\s${name}:\\s*([^;]+);`))?.[1]?.trim() ?? null;
}

describe("fizzy-lake type tokens", () =>
{
	it("--font-weight-control and its regular-weight twin are upstream's --cds-font-weight-control, 435", () =>
	{
		expect(
			{
				control: token(block("@theme"), "--font-weight-control"),
				regular: token(block("@theme"), "--font-weight-control-regular"),
			},
		).toStrictEqual(
			{
				control: "435",
				regular: "435",
			},
		);
	});

	it("gives the regular-weight Combobox copy upstream's `font-normal font-control` weight", () =>
	{
		const constant = (file: string, name: string) =>
			readFileSync(file, "utf8")
				.match(new RegExp(`const ${name} =\\s*["\`]([^"\`]+)["\`]`))?.[1]
				?.split(" ") ?? [];
		const weights = (classes: readonly string[]) =>
			classes.filter((name) => /^font-(normal|medium|control|control-regular)$/.test(name));
		expect(
			{
				combobox: weights(constant("src/components/ui/select.tsx", "CONTROL_CLASS")),
			},
		).toStrictEqual(
			{
				combobox: ["font-control-regular"],
			},
		);
	});

	it("--color-fill-button-ghost-hover is upstream's #0000001a / #ffffff13", () =>
	{
		expect(
			{
				theme: token(block("@theme inline"), "--color-fill-button-ghost-hover"),
				color: token(block(":root"), "--upstream-fill-button-ghost-hover"),
				dark: token(block(".dark"), "--upstream-fill-button-ghost-hover"),
			},
		).toStrictEqual(
			{
				theme: "var(--upstream-fill-button-ghost-hover)",
				color: "#0000001a",
				dark: "#ffffff13",
			},
		);
	});

	it("--color-fill-button-layer is upstream's #0000000e / #ffffff13", () =>
	{
		expect(
			{
				theme: token(block("@theme inline"), "--color-fill-button-layer"),
				color: token(block(":root"), "--upstream-fill-button-layer"),
				dark: token(block(".dark"), "--upstream-fill-button-layer"),
			},
		).toStrictEqual(
			{
				theme: "var(--upstream-fill-button-layer)",
				color: "#0000000e",
				dark: "#ffffff13",
			},
		);
	});

	it("--color-fill-primary-layer is upstream's #ffffff26 / #0000001a", () =>
	{
		expect(
			{
				theme: token(block("@theme inline"), "--color-fill-primary-layer"),
				color: token(block(":root"), "--upstream-fill-primary-layer"),
				dark: token(block(".dark"), "--upstream-fill-primary-layer"),
			},
		).toStrictEqual(
			{
				theme: "var(--upstream-fill-primary-layer)",
				color: "#ffffff26",
				dark: "#0000001a",
			},
		);
	});
});
