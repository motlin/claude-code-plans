import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {describe, expect, it} from "vite-plus/test";
import {cssDeclarations, parseCssRules, pickDeclarations} from "./helpers/css-rules";

// Upstream: c6a992d55 utilities sheet + shared-styles, decoded in
// .llm/upstream-sync/dumps/fizzy-type-dark-wght-axes-css-rules-2026-11-06.txt.
const globals = parseCssRules(readFileSync("src/styles/globals.css", "utf8"));
const markdown = parseCssRules(readFileSync("src/components/markdown-article.module.css", "utf8"));

const AXIS_TOKENS = /^--cds-(font-wght|font-axis-wght|prose-axis-wght)-/;
const FVS = 'var(--font-opsz-axis,) var(--cds-font-axis-wght,) "GRAD" var(--cds-font-grad, 0)';
const axis = (value: string) => (
{
	"--cds-font-axis-wght": value,
	"font-variation-settings": FVS,
});

describe("dark-mode wght axis tokens (T1)", () =>
{
	it("gives bare b/strong and font-bold upstream's one 600 weight token, in the base layer so font-* utilities win", () =>
	{
		const theme = readFileSync("src/styles/globals.css", "utf8").match(/^@theme\s*\{([^}]*)\}/m)?.[1];
		expect(
			{
				tokens: pickDeclarations(cssDeclarations(globals, ":root"), /^--cds-font-weight-/),
				bold: globals.filter((rule) => rule.selector === ":is(b, strong)"),
				utility: theme?.match(/--font-weight-bold:\s*([^;]+);/)?.[1],
			},
		).toStrictEqual(
			{
				tokens:
				{
					"--cds-font-weight-regular": "400",
					"--cds-font-weight-medium": "500",
					"--cds-font-weight-semibold": "580",
					"--cds-font-weight-bold": "600",
				},
				bold: [
					{
						selector: ":is(b, strong)",
						atRules: ["@layer base"],
						declarations:
						{
							"font-weight": "var(--cds-font-weight-bold)",
						},
					},
				],
				utility: "var(--cds-font-weight-bold)",
			},
		);
	});

	it(":root declares upstream's light defaults: wght normal, empty axes, role tokens initial", () =>
	{
		expect(pickDeclarations(cssDeclarations(globals, ":root"), AXIS_TOKENS)).toStrictEqual(
			{
				"--cds-font-wght-regular": "normal",
				"--cds-font-wght-medium": "normal",
				"--cds-font-wght-semibold": "normal",
				"--cds-font-wght-bold": "normal",
				"--cds-font-wght-body": "initial",
				"--cds-font-wght-control": "initial",
				"--cds-font-wght-header": "initial",
				"--cds-font-wght-badge": "initial",
				"--cds-font-axis-wght-regular": "",
				"--cds-font-axis-wght-medium": "",
				"--cds-font-axis-wght-semibold": "",
				"--cds-font-axis-wght-bold": "",
				"--cds-font-axis-wght-body": "initial",
				"--cds-font-axis-wght-control": "initial",
				"--cds-font-axis-wght-header": "initial",
				"--cds-font-axis-wght-badge": "initial",
			},
		);
	});

	it(".dark and the tooltip's [data-dark-scope] thin regular/medium/semibold/bold to 360/460/540/560 and turn every wght token into a list axis", () =>
	{
		const tokens =
		{
			"--cds-font-wght-regular": '"wght" 360',
			"--cds-font-wght-medium": '"wght" 460',
			"--cds-font-wght-semibold": '"wght" 540',
			"--cds-font-wght-bold": '"wght" 560',
			"--cds-font-axis-wght-regular": "var(--cds-font-wght-regular),",
			"--cds-font-axis-wght-medium": "var(--cds-font-wght-medium),",
			"--cds-font-axis-wght-semibold": "var(--cds-font-wght-semibold),",
			"--cds-font-axis-wght-bold": "var(--cds-font-wght-bold),",
			"--cds-font-axis-wght-body": "var(--cds-font-wght-body),",
			"--cds-font-axis-wght-control": "var(--cds-font-wght-control),",
			"--cds-font-axis-wght-header": "var(--cds-font-wght-header),",
			"--cds-font-axis-wght-badge": "var(--cds-font-wght-badge),",
			"--cds-prose-axis-wght-heading-serif": '"wght" 480,',
		};
		expect(
			{
				dark: pickDeclarations(cssDeclarations(globals, ".dark"), AXIS_TOKENS),
				scope: cssDeclarations(globals, "[data-dark-scope]"),
			},
		).toStrictEqual(
			{
				dark: tokens,
				scope:
				{
					...tokens,
					...axis("var(--cds-font-axis-wght-body, var(--cds-font-axis-wght-regular))"),
				},
			},
		);
	});

	it("fizzy-lake type sets the role axes 360/395/480/480, and 380/420/500/480 with the system interface font", () =>
	{
		expect(
			{
				type: pickDeclarations(cssDeclarations(globals, ':root[data-cds-fizzy-lake~="type"]'), AXIS_TOKENS),
				system: pickDeclarations(
					cssDeclarations(globals, ':root[data-cds-fizzy-lake~="type"][data-system-font]'),
					AXIS_TOKENS,
				),
			},
		).toStrictEqual(
			{
				type:
				{
					"--cds-font-wght-body": '"wght" 360',
					"--cds-font-wght-control": '"wght" 395',
					"--cds-font-wght-header": '"wght" 480',
					"--cds-font-wght-badge": '"wght" 480',
				},
				system:
				{
					"--cds-font-wght-body": '"wght" 380',
					"--cds-font-wght-control": '"wght" 420',
					"--cds-font-wght-header": '"wght" 500',
					"--cds-font-wght-badge": '"wght" 480',
				},
			},
		);
	});

	it("OpenDyslexic resets the role axes like upstream's [data-dyslexic-font], after the type block so it wins", () =>
	{
		const selector = ":root[data-dyslexic-font]";
		const typeIndex = globals.findIndex((rule) => rule.selector === ':root[data-cds-fizzy-lake~="type"]');
		const dyslexicIndex = globals.findIndex((rule) => rule.selector === selector);
		expect(
			{
				declarations: pickDeclarations(cssDeclarations(globals, selector), AXIS_TOKENS),
				afterType: dyslexicIndex > typeIndex,
			},
		).toStrictEqual(
			{
				declarations:
				{
					"--cds-font-wght-body": "initial",
					"--cds-font-wght-control": "initial",
					"--cds-font-wght-header": "initial",
					"--cds-font-wght-badge": "initial",
				},
				afterType: true,
			},
		);
	});
});

describe("root consumer and per-weight axis re-declaration (T2)", () =>
{
	it(":root applies the body axis to every text node", () =>
	{
		expect(cssDeclarations(globals, ":root", [])).toMatchObject(
			axis("var(--cds-font-axis-wght-body, var(--cds-font-axis-wght-regular,))"),
		);
	});

	it("dark weight utilities re-declare their axis, through the role override that font-control and font-badge set", () =>
	{
		const rules =
		{
			normal: ":where(.dark, [data-dark-scope]) :is(.font-normal, .font-control-regular)",
			medium: ":where(.dark, [data-dark-scope]) :is(.font-medium, .font-control)",
			semibold: ":where(.dark, [data-dark-scope]) :is(.font-semibold, .text-body-semibold)",
			bold: ":where(.dark, [data-dark-scope]) .font-bold",
			bInWeight:
				":where(.dark, [data-dark-scope]) :is(.font-normal, .font-medium, .font-semibold) :is(b, strong)",
			bareB: ':where(.dark, [data-dark-scope]) :is(b, strong):where(:not([class*="font"]))',
			classedB: ':where(.dark, [data-dark-scope]) :is(b, strong):where([class*="font"])',
			role: ".font-control-regular",
			badgeRole: ".font-badge",
		};
		expect(
			Object.fromEntries(
				Object.entries(rules).map(([key, selector]) => [key, cssDeclarations(globals, selector)]),
			),
		).toStrictEqual(
			{
				normal: axis(
					"var(--_cds-font-axis-wght-role, var(--cds-font-axis-wght-body, var(--cds-font-axis-wght-regular)))",
				),
				medium: axis(
					"var(--_cds-font-axis-wght-role, var(--cds-font-axis-wght-control, var(--cds-font-axis-wght-medium)))",
				),
				semibold: axis(
					"var(--_cds-font-axis-wght-role, var(--cds-font-axis-wght-header, var(--cds-font-axis-wght-semibold)))",
				),
				bold: axis("var(--_cds-font-axis-wght-role, var(--cds-font-axis-wght-bold))"),
				bInWeight: axis("var(--cds-font-axis-wght-bold)"),
				bareB: axis("var(--cds-font-axis-wght-bold)"),
				classedB: axis("initial"),
				role:
				{
					"--_cds-font-axis-wght-role": "var(--cds-font-axis-wght-control)",
				},
				badgeRole:
				{
					"--_cds-font-axis-wght-role": "var(--cds-font-axis-wght-badge)",
				},
			},
		);
	});

	it("elements with a weight from elsewhere reset the axis so their own font-weight shows; code stays normal", () =>
	{
		const rules =
		{
			th: ":where(:root) th",
			arbitrary: '[class*="font-["]',
			inlineStyle:
				'[style*="font-weight"]:where(:not([style*="font-weight: 400"], [style*="font-weight:400"], [style*="font-weight: normal"], [style*="font-weight:normal"]))',
			mono: "pre",
		};
		expect(
			Object.fromEntries(
				Object.entries(rules).map(([key, selector]) => [key, cssDeclarations(globals, selector)]),
			),
		).toStrictEqual(
			{
				th: axis("initial"),
				arbitrary: axis("initial"),
				inlineStyle: axis("initial"),
				mono:
				{
					"font-feature-settings": '"liga" 0, "calt" 0',
					"font-variant-ligatures": "none",
					"font-variation-settings": "var(--default-mono-font-variation-settings, normal)",
				},
			},
		);
	});

	it("registers the role override as non-inherited, like upstream's Tailwind @property", () =>
	{
		expect(
			readFileSync("src/styles/globals.css", "utf8")
				.match(/@property --_cds-font-axis-wght-role\s*\{[^}]*\}/)?.[0]
				.replaceAll(/\s+/g, " "),
		).toStrictEqual('@property --_cds-font-axis-wght-role { syntax: "*"; inherits: false; }');
	});

	it("every font-* class in src is a weight with an axis rule or a known family/feature utility", () =>
	{
		const known = new Set([
			"font-normal",
			"font-medium",
			"font-semibold",
			"font-bold",
			"font-control",
			"font-control-regular",
			"font-badge",
			"font-mono",
			"font-mono-ui",
			"font-sans",
			"font-voice",
			"font-size",
			"font-family",
			"font-feature-settings",
			"font-weight",
			// The CSP directive mermaid-render.ts injects into its sandbox frame.
			"font-src",
			// The CSS property and SVG attribute the mermaid drawing audit refuses.
			"font-variant",
		]);
		const files = readdirSync(
			"src",
			{
				recursive: true,
				encoding: "utf8",
			},
		).filter((file) => /\.tsx?$/.test(file));
		const unknown = new Set<string>();
		for (const file of files)
		{
			for (const match of readFileSync(join("src", file), "utf8").matchAll(
				/(?:^|["'`\s:])(font-[a-z0-9[\]_-]+)/gm,
			))
			{
				const name = match[1] ?? "";
				if (!known.has(name) && !/^font-\[\d+\]$/.test(name)) unknown.add(`${file}: ${name}`);
			}
		}
		expect([...unknown]).toStrictEqual([]);
	});
});

describe("markdown prose axes (T3)", () =>
{
	it("gives prose body, headings, bold and table headers upstream's axes; bold holds the semibold axis", () =>
	{
		const bare = (tag: string) => `${tag}:where(:not([class*="font"]))`;
		const rules =
		{
			root: ".markdown",
			headings: ".markdown :is(h1, h2, h3, h4, h5, h6)",
			headingBold: `.markdown :is(h1, h2, h3, h4, h5, h6) :is(${bare("strong")}, ${bare("b")})`,
			held: `.markdown :is(th, ${bare("strong")}, ${bare("b")})`,
			label: ".markdown :is(th, tbody > tr > td:first-child > strong)",
			bold: `.markdown :is(${bare("strong")}, ${bare("b")}, dt, summary)`,
			listBold: `.markdown :where(dt, summary) :is(${bare("strong")}, ${bare("b")})`,
			th: ".markdown th",
			code: ".markdown :is(pre, code)",
			inlineCode: ".markdown :is(code:not(pre code), kbd)",
		};
		expect(
			Object.fromEntries(
				Object.entries(rules).map(([key, selector]) => [
					key,
					pickDeclarations(
						cssDeclarations(markdown, selector),
						/^(--cds-font-axis-wght(-bold)?|--_prose-.*|font-variation-settings|font-weight)$/,
					),
				]),
			),
		).toStrictEqual(
			{
				root:
				{
					"--cds-font-axis-wght": "var(--cds-font-axis-wght-body, var(--cds-font-axis-wght-regular,))",
					"--_prose-bold-axis": "var(--cds-font-axis-wght-bold,)",
					"font-variation-settings": FVS,
					"font-weight": "400",
				},
				headings: axis("var(--_prose-heading-axis-wght, var(--cds-font-axis-wght-semibold,))"),
				headingBold:
				{
					"font-weight": "inherit",
					"--cds-font-axis-wght": "inherit",
					"font-variation-settings": "inherit",
				},
				held:
				{
					"--_prose-bold-held":
						'var(--cds-prose-quiet) "wght" var(--cds-font-weight-semibold, 580), var(--cds-font-axis-wght-semibold,)',
					"--cds-font-axis-wght-bold": "var(--_prose-bold-held, var(--_prose-bold-axis))",
					"--_prose-code-axes": 'var(--_prose-bold-held) "GRAD" 0',
				},
				label:
				{
					"--_prose-label-weight": "var(--cds-prose-quiet) var(--cds-font-weight-bold, 600)",
					"--_prose-label-axis": "var(--cds-prose-quiet) var(--cds-font-axis-wght-bold,)",
				},
				bold:
				{
					"font-weight": "var(--cds-font-weight-bold, 600)",
					...axis("var(--cds-font-axis-wght-bold,)"),
				},
				listBold:
				{
					"--cds-font-axis-wght-bold": "var(--_prose-bold-axis)",
					"--_prose-code-axes": "initial",
				},
				th:
				{
					"font-weight": "var(--_prose-label-weight, 500)",
					...axis("var(--_prose-label-axis, var(--cds-font-axis-wght-medium,))"),
				},
				code:
				{
					"font-variation-settings": "normal",
				},
				inlineCode:
				{
					"font-variation-settings": "var(--_prose-code-axes, normal)",
				},
			},
		);
	});

	it("weighs bold in two rules only, body 600 then heading inherit, so no stronger rule outranks the heading's weight", () =>
	{
		const bold = ':is(strong:where(:not([class*="font"])), b:where(:not([class*="font"]))';
		expect(
			markdown
				.filter((rule) => /\bstrong\b/.test(rule.selector) && !/\bcode\b/.test(rule.selector))
				.filter((rule) => rule.declarations["font-weight"] !== undefined)
				.map((rule) => [rule.selector, rule.declarations["font-weight"]]),
		).toStrictEqual([
			[`.markdown ${bold}, dt, summary)`, "var(--cds-font-weight-bold, 600)"],
			[`.markdown :is(h1, h2, h3, h4, h5, h6) ${bold})`, "inherit"],
		]);
	});

	it("resets the held axis after the rule that sets it, so dt and summary bold keep the plain bold axis", () =>
	{
		const index = (pattern: RegExp) => markdown.findIndex((rule) => pattern.test(rule.selector));
		expect(index(/:where\(dt, summary\)/) > index(/^\.markdown :is\(th, strong/)).toStrictEqual(true);
	});

	it("switches prose table headers to the bold axis under forced colors", () =>
	{
		expect(cssDeclarations(markdown, ".markdown th", ["@media (forced-colors: active)"])).toStrictEqual(
			axis("var(--cds-font-axis-wght-bold,)"),
		);
	});

	it("quiets the prose held weights until fizzy-lake type empties --cds-prose-quiet", () =>
	{
		expect(
			{
				root: cssDeclarations(globals, ":root")?.["--cds-prose-quiet"],
				type: cssDeclarations(globals, ':root[data-cds-fizzy-lake~="type"]')?.["--cds-prose-quiet"],
			},
		).toStrictEqual(
			{
				root: "initial",
				type: "",
			},
		);
	});
});
