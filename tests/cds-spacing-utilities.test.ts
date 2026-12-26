import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {FIZZY_LAKE_PANELS_FINE_POINTER_QUERY} from "../src/lib/fizzy-lake";
import {blockEnd, ruleStart} from "./css-rule";
import {compileAll} from "./helpers/tailwind-design-system";

const styles = readFileSync("src/styles/globals.css", "utf8");

/** How a cds rem token is written, so the iOS root font leaves it at its 16px-root size. */
const rem = (size: number) => `calc(${size}rem * var(--cds-rem-scale, 1))`;

const SCALE =
{
	"--cds-gap-xs": rem(0.5),
	"--cds-gap-sm": rem(0.75),
	"--cds-gap-md": rem(1),
	"--cds-gap-lg": rem(1.75),
	"--cds-gap-xl": rem(2.5),
	"--cds-pad-xs": rem(0.375),
	"--cds-pad-sm": rem(0.5),
	"--cds-pad-md": rem(0.75),
	"--cds-pad-lg": rem(1),
	"--cds-pad-xl": rem(1.5),
};

describe("cds spacing utilities", () =>
{
	it("compiles upstream's gap/pad names onto the cds tokens and leaves the stock spacing names alone", async () =>
	{
		expect(
			await compileAll([
				"gap-xs",
				"gap-x-md",
				"gap-y-sm",
				"px-md",
				"py-md",
				"pb-md",
				"pt-sm",
				"pe-sm",
				"ps-xl",
				"p-lg",
				"ms-md",
				"-ms-md",
				"-me-pad-xs",
				"-mx-pad-md",
				"mt-pad-sm",
				"max-w-xs",
				"max-w-md",
				"gap-2",
				"px-3",
				"-mt-2",
				"mx-auto",
				"gap-g5",
				"pt-p4",
			]),
		).toStrictEqual(
			{
				"gap-xs": ".gap-xs { gap: var(--cds-gap-xs); }",
				"gap-x-md": ".gap-x-md { column-gap: var(--cds-gap-md); }",
				"gap-y-sm": ".gap-y-sm { row-gap: var(--cds-gap-sm); }",
				"px-md": ".px-md { padding-inline: var(--cds-pad-md); }",
				"py-md": ".py-md { padding-block: var(--cds-pad-md); }",
				"pb-md": ".pb-md { padding-bottom: var(--cds-pad-md); }",
				"pt-sm": ".pt-sm { padding-top: var(--cds-pad-sm); }",
				"pe-sm": ".pe-sm { padding-inline-end: var(--cds-pad-sm); }",
				"ps-xl": ".ps-xl { padding-inline-start: var(--cds-pad-xl); }",
				"p-lg": ".p-lg { padding: var(--cds-pad-lg); }",
				"ms-md": ".ms-md { margin-inline-start: var(--cds-gap-md); }",
				"-ms-md": ".-ms-md { margin-inline-start: calc(var(--cds-gap-md) * -1); }",
				"-me-pad-xs": ".-me-pad-xs { margin-inline-end: calc(var(--cds-pad-xs) * -1); }",
				"-mx-pad-md": ".-mx-pad-md { margin-inline: calc(var(--cds-pad-md) * -1); }",
				"mt-pad-sm": ".mt-pad-sm { margin-top: var(--cds-pad-sm); }",
				"max-w-xs": ".max-w-xs { max-width: var(--container-xs); }",
				"max-w-md": ".max-w-md { max-width: var(--container-md); }",
				"gap-2": ".gap-2 { gap: calc(var(--spacing) * 2); }",
				"px-3": ".px-3 { padding-inline: calc(var(--spacing) * 3); }",
				"-mt-2": ".-mt-2 { margin-top: calc(var(--spacing) * -2); }",
				"mx-auto": ".mx-auto { margin-inline: auto; }",
				"gap-g5": ".gap-g5 { gap: 6px; }",
				"pt-p4": ".pt-p4 { padding-top: 5px; }",
			},
		);
	});

	it("compiles the transcript row's copied reserves-actions-gap arms to a pb-md band under a non-empty marked child", async () =>
	{
		expect(
			await compileAll([
				"[&:has(>[data-reserves-actions-gap]:not(:empty)):has(>[data-reserves-actions-gap]:not(:empty),>[data-reserves-actions-gap]>*)]:pb-md",
				"[&:has(>[data-reply-scope]>[data-reserves-actions-gap]:not(:empty)):has(>[data-reply-scope]>[data-reserves-actions-gap]:not(:empty),>[data-reply-scope]>[data-reserves-actions-gap]>*)]:pb-md",
			]),
		).toStrictEqual(
			{
				"[&:has(>[data-reserves-actions-gap]:not(:empty)):has(>[data-reserves-actions-gap]:not(:empty),>[data-reserves-actions-gap]>*)]:pb-md":
					".\\[\\&\\:has\\(\\>\\[data-reserves-actions-gap\\]\\:not\\(\\:empty\\)\\)\\:has\\(\\>\\[data-reserves-actions-gap\\]\\:not\\(\\:empty\\)\\,\\>\\[data-reserves-actions-gap\\]\\>\\*\\)\\]\\:pb-md:has( > [data-reserves-actions-gap]:not(:empty)):has( > [data-reserves-actions-gap]:not(:empty), > [data-reserves-actions-gap] > *) { padding-bottom: var(--cds-pad-md); }",
				"[&:has(>[data-reply-scope]>[data-reserves-actions-gap]:not(:empty)):has(>[data-reply-scope]>[data-reserves-actions-gap]:not(:empty),>[data-reply-scope]>[data-reserves-actions-gap]>*)]:pb-md":
					".\\[\\&\\:has\\(\\>\\[data-reply-scope\\]\\>\\[data-reserves-actions-gap\\]\\:not\\(\\:empty\\)\\)\\:has\\(\\>\\[data-reply-scope\\]\\>\\[data-reserves-actions-gap\\]\\:not\\(\\:empty\\)\\,\\>\\[data-reply-scope\\]\\>\\[data-reserves-actions-gap\\]\\>\\*\\)\\]\\:pb-md:has( > [data-reply-scope] > [data-reserves-actions-gap]:not(:empty)):has( > [data-reply-scope] > [data-reserves-actions-gap]:not(:empty), > [data-reply-scope] > [data-reserves-actions-gap] > *) { padding-bottom: var(--cds-pad-md); }",
			},
		);
	});

	it("declares upstream's scale in @theme", () =>
	{
		const theme = styles.slice(styles.indexOf("\n@theme\n{\n"));
		const themeScale = Object.fromEntries(
			[...theme.slice(0, theme.indexOf("\n}")).matchAll(/^\s*(--cds-(?:gap|pad)-[a-z]+):\s*([^;]+);/gm)].map(
				([, name, value]) => [name, value],
			),
		);

		expect(themeScale).toStrictEqual(SCALE);
	});

	it("remaps the pad scale inside data-size xxs/xs/sm/lg/base subtrees onto upstream's per-size pads", () =>
	{
		const sizePads = (selector: string) =>
		{
			const start = styles.indexOf(`\n${selector}\n{\n`);
			if (start === -1) throw new Error(`no ${selector} block`);
			const body = styles.slice(start, styles.indexOf("\n}", start));
			return Object.fromEntries(
				[...body.matchAll(/^\s*(--cds-pad-[a-z]+--[a-z]+):\s*([^;]+);/gm)].map(([, name, value]) => [
					name,
					value,
				]),
			);
		};
		const remap = (size: string) =>
		{
			const selector = `[data-size="${size}"]`;
			const start = styles.indexOf(`\n${selector}\n{\n`);
			if (start === -1) return null;
			const body = styles.slice(start, styles.indexOf("\n}", start));
			return Object.fromEntries(
				[...body.matchAll(/^\s*(--cds-pad-[a-z]+):\s*([^;]+);/gm)].map(([, name, value]) => [name, value]),
			);
		};
		const steps = ["xs", "sm", "md", "lg", "xl"];
		const sizeScale = (values: Record<string, readonly string[]>) =>
			Object.fromEntries(
				steps.flatMap((step, index) =>
					["xs", "sm", "lg"].map((size) => [`--cds-pad-${step}--${size}`, values[size]?.[index] ?? ""]),
				),
			);
		const padScale = sizeScale(
			{
				xs: [rem(0.25), rem(0.375), rem(0.5), rem(0.75), rem(1.25)],
				sm: [rem(0.375), rem(0.5), rem(0.625), rem(0.875), rem(1.375)],
				lg: [rem(0.5), rem(0.75), rem(0.75), rem(1.25), rem(1.75)],
			},
		);
		const xxsScale = [rem(0.125), rem(0.25), rem(0.375), rem(0.625), rem(0.875)];

		expect(
			{
				root: sizePads(":root"),
				xxs: remap("xxs"),
				xs: remap("xs"),
				sm: remap("sm"),
				lg: remap("lg"),
				base: remap("base"),
			},
		).toStrictEqual(
			{
				root:
				{
					...padScale,
					...Object.fromEntries(steps.map((step, index) => [`--cds-pad-${step}--xxs`, xxsScale[index]])),
				},
				base: Object.fromEntries(
					steps.map((step, index) => [
						`--cds-pad-${step}`,
						[rem(0.375), rem(0.5), rem(0.75), rem(1), rem(1.5)][index],
					]),
				),
				...Object.fromEntries(
					["xxs", "xs", "sm", "lg"].map((size) => [
						size,
						Object.fromEntries(
							steps.map((step) => [`--cds-pad-${step}`, `var(--cds-pad-${step}--${size})`]),
						),
					]),
				),
			},
		);
	});

	it("maps the control scale inside data-size sm/lg subtrees, with lg's height and pad cap on a fine pointer only", () =>
	{
		const controls = (start: number) =>
			start === -1
				? null
				: Object.fromEntries(
						[
							...styles
								.slice(start, blockEnd(styles, start))
								.matchAll(/^\s*(--(?!cds-pad-)[\w-]+):\s*([^;]+);/gm),
						].map(([, name, value]) => [name, value]),
					);

		expect(
			{
				sm: controls(ruleStart(styles, '[data-size="sm"]')),
				lg: controls(ruleStart(styles, '[data-size="lg"]')),
				fineLg: controls(
					styles.indexOf(`@media ${FIZZY_LAKE_PANELS_FINE_POINTER_QUERY}\n{\n\t[data-size="lg"]\n`),
				),
			},
		).toStrictEqual(
			{
				sm:
				{
					"--cds-h-control-nested": rem(1.25),
					"--cds-icon": rem(1),
					"--cds-switch-h": rem(1.125),
				},
				lg:
				{
					"--cds-h-control-nested": rem(1.75),
					"--cds-icon": rem(1.5),
					"--cds-switch-h": rem(1.5),
					"--upstream-text-caption": rem(0.8125),
				},
				fineLg:
				{
					"--cds-h-control": rem(2),
					"--cds-button-pad-max": rem(1),
				},
			},
		);
	});
});
