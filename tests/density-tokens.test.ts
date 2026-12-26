import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";

import
{
	ADD_BUTTON_CLASS,
	CHIN_TRIGGER_CLASS,
	COMPOSER_CARD_CLASS,
	COMPOSER_EDITOR_ROW_CLASS,
	ENVIRONMENT_BAR_CLASS,
	ENVIRONMENT_BAR_ROW_CLASS,
	PLACE_CHIP_CLASS,
} from "../src/components/composer-tokens";
import {SESSION_DOCK_COLUMN_CLASS} from "../src/components/dock-tokens";
import {FIZZY_LAKE_PANELS_FINE_POINTER_QUERY} from "../src/lib/fizzy-lake";
import {blockEnd, ruleStart, withoutComments} from "./css-rule";

const styles = readFileSync("src/styles/globals.css", "utf8");

function block(selector: string): string
{
	const start = ruleStart(styles, selector);
	if (start === -1) return "";
	return styles.slice(start, blockEnd(styles, start));
}

function token(source: string, name: string): string | null
{
	return source.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? null;
}

describe("base scale", () =>
{
	it("declares upstream's one scale on the document, with no density scope in either stylesheet", () =>
	{
		const base = Object.fromEntries(
			[...withoutComments(block("@theme") + block(":root")).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(
				([, name, value]) => [name ?? "", value ?? ""],
			),
		);
		const scale =
		{
			"--cds-h-control": "calc(2rem * var(--cds-rem-scale, 1))",
			"--cds-h-control-nested": "calc(1.375rem * var(--cds-rem-scale, 1))",
			"--cds-h-control--xs": "calc(1.5rem * var(--cds-rem-scale, 1))",
			"--cds-h-control--sm": "calc(1.75rem * var(--cds-rem-scale, 1))",
			"--cds-radius--xs": "calc(0.375rem * var(--cds-rem-scale, 1))",
			"--cds-h-control-nested--xs": "calc(1.125rem * var(--cds-rem-scale, 1))",
			"--cds-icon--xs": "calc(1rem * var(--cds-rem-scale, 1))",
			"--cds-switch-h--xs": "calc(1rem * var(--cds-rem-scale, 1))",
			"--upstream-text-caption--xs": "calc(0.6875rem * var(--cds-rem-scale, 1))",
			"--upstream-text-body--xs": "calc(0.8125rem * var(--cds-rem-scale, 1))",
			"--upstream-text-prose--xs": "0.875rem",
			"--upstream-leading-body--xs": "calc(1.1875rem * var(--cds-rem-scale, 1))",
			"--upstream-leading-prose--xs": "1.25rem",
			"--cds-switch-h": "calc(1.25rem * var(--cds-rem-scale, 1))",
			"--cds-icon": "calc(1.25rem * var(--cds-rem-scale, 1))",
			"--upstream-radius": "calc(0.5rem * var(--cds-rem-scale, 1))",
			"--cds-radius": "var(--upstream-radius)",
			"--upstream-radius-composer": "calc(0.875rem * var(--cds-rem-scale, 1))",
			"--upstream-text-body": "14px",
			"--upstream-leading-body": "20px",
			"--control-text-body": "14px",
			"--control-leading-body": "20px",
			"--upstream-text-prose": "0.9375rem",
			"--upstream-leading-prose": "1.3125rem",
			"--upstream-text-heading": "15px",
			"--upstream-leading-heading": "20px",
			"--upstream-text-footnote": "13px",
			"--upstream-leading-footnote": "17px",
			"--upstream-text-code": "13px",
			"--upstream-leading-code": "19px",
			"--upstream-text-caption": "12px",
			"--upstream-leading-caption": "17px",
			"--cds-checkbox": "calc(1.25rem * var(--cds-rem-scale, 1))",
			"--cds-checkbox-radius": "calc(0.3125rem * var(--cds-rem-scale, 1))",
			"--cds-gap-xs": "calc(0.5rem * var(--cds-rem-scale, 1))",
			"--cds-gap-sm": "calc(0.75rem * var(--cds-rem-scale, 1))",
			"--cds-gap-md": "calc(1rem * var(--cds-rem-scale, 1))",
			"--cds-gap-lg": "calc(1.75rem * var(--cds-rem-scale, 1))",
			"--cds-gap-xl": "calc(2.5rem * var(--cds-rem-scale, 1))",
			"--cds-pad-xs": "calc(0.375rem * var(--cds-rem-scale, 1))",
			"--cds-pad-sm": "calc(0.5rem * var(--cds-rem-scale, 1))",
			"--cds-pad-md": "calc(0.75rem * var(--cds-rem-scale, 1))",
			"--cds-pad-lg": "calc(1rem * var(--cds-rem-scale, 1))",
			"--cds-pad-xl": "calc(1.5rem * var(--cds-rem-scale, 1))",
			"--cds-pad-xs--xs": "calc(0.25rem * var(--cds-rem-scale, 1))",
			"--cds-pad-xs--sm": "calc(0.375rem * var(--cds-rem-scale, 1))",
			"--cds-pad-xs--lg": "calc(0.5rem * var(--cds-rem-scale, 1))",
			"--cds-pad-sm--xs": "calc(0.375rem * var(--cds-rem-scale, 1))",
			"--cds-pad-sm--sm": "calc(0.5rem * var(--cds-rem-scale, 1))",
			"--cds-pad-sm--lg": "calc(0.75rem * var(--cds-rem-scale, 1))",
			"--cds-pad-md--xs": "calc(0.5rem * var(--cds-rem-scale, 1))",
			"--cds-pad-md--sm": "calc(0.625rem * var(--cds-rem-scale, 1))",
			"--cds-pad-md--lg": "calc(0.75rem * var(--cds-rem-scale, 1))",
			"--cds-pad-lg--xs": "calc(0.75rem * var(--cds-rem-scale, 1))",
			"--cds-pad-lg--sm": "calc(0.875rem * var(--cds-rem-scale, 1))",
			"--cds-pad-lg--lg": "calc(1.25rem * var(--cds-rem-scale, 1))",
			"--cds-pad-xl--xs": "calc(1.25rem * var(--cds-rem-scale, 1))",
			"--cds-pad-xl--sm": "calc(1.375rem * var(--cds-rem-scale, 1))",
			"--cds-pad-xl--lg": "calc(1.75rem * var(--cds-rem-scale, 1))",
		};
		const theme = block("@theme inline");

		expect(
			{
				densityScopes: [styles, readFileSync("src/components/markdown-article.module.css", "utf8")].map((css) =>
					css.includes("data-density"),
				),
				scale: Object.fromEntries(Object.keys(scale).map((name) => [name, base[name]])),
				caption: token(theme, "--text-caption"),
				captionLeading: token(theme, "--text-caption--line-height"),
			},
		).toStrictEqual(
			{
				densityScopes: [false, false],
				scale,
				caption: "var(--upstream-text-caption)",
				captionLeading: "var(--upstream-leading-caption)",
			},
		);
	});
});

describe("control height token", () =>
{
	it("copies upstream's --cds-h-control: 32px on :root, 28px under panels on a fine pointer, where cds Buttons cap their pad at 9px", () =>
	{
		const mediaStart = styles.indexOf(
			`@media ${FIZZY_LAKE_PANELS_FINE_POINTER_QUERY}\n{\n\t:root[data-cds-fizzy-lake~="panels"]\n\t{\n\t\t--cds-h-control`,
		);
		const panels =
			mediaStart === -1 ? "" : styles.slice(mediaStart, blockEnd(styles, styles.indexOf("{", mediaStart) + 1));

		expect(
			{
				root: token(block(":root"), "--cds-h-control"),
				panelsRoot: panels.slice(panels.indexOf("{\n\t") + 3),
			},
		).toStrictEqual(
			{
				root: "calc(2rem * var(--cds-rem-scale, 1))",
				panelsRoot:
					':root[data-cds-fizzy-lake~="panels"]\n\t{\n\t\t--cds-h-control: calc(1.75rem * var(--cds-rem-scale, 1));\n\t\t--cds-button-pad-max: calc(0.5625rem * var(--cds-rem-scale, 1));\n\t',
			},
		);
	});
});

describe("xs control tokens", () =>
{
	it("copies upstream's --xs control, type and pad tokens and maps the whole scale in every [data-size=xs] subtree", () =>
	{
		const PAD_SIZES = ["xs", "sm", "md", "lg", "xl"] as const;
		const pads = (source: string) =>
			Object.fromEntries(PAD_SIZES.map((size) => [size, token(source, `--cds-pad-${size}--xs`)]));
		const scale = (source: string) => (
		{
			height: token(source, "--cds-h-control--xs"),
			radius: token(source, "--cds-radius--xs"),
			nested: token(source, "--cds-h-control-nested--xs"),
			icon: token(source, "--cds-icon--xs"),
			switch: token(source, "--cds-switch-h--xs"),
			caption: token(source, "--upstream-text-caption--xs"),
			body: token(source, "--upstream-text-body--xs"),
			prose: token(source, "--upstream-text-prose--xs"),
			bodyLeading: token(source, "--upstream-leading-body--xs"),
			proseLeading: token(source, "--upstream-leading-prose--xs"),
		});
		const xsScale =
		{
			height: "calc(1.5rem * var(--cds-rem-scale, 1))",
			radius: "calc(0.375rem * var(--cds-rem-scale, 1))",
			nested: "calc(1.125rem * var(--cds-rem-scale, 1))",
			icon: "calc(1rem * var(--cds-rem-scale, 1))",
			switch: "calc(1rem * var(--cds-rem-scale, 1))",
			caption: "calc(0.6875rem * var(--cds-rem-scale, 1))",
			body: "calc(0.8125rem * var(--cds-rem-scale, 1))",
			prose: "0.875rem",
			bodyLeading: "calc(1.1875rem * var(--cds-rem-scale, 1))",
			proseLeading: "1.25rem",
		};
		const declarations = (source: string) =>
			[...source.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]);
		// Upstream's fine-pointer .cds-root [data-size=xs] has no fizzy-lake panels qualifier.
		const fineXsStart = styles.indexOf(`@media ${FIZZY_LAKE_PANELS_FINE_POINTER_QUERY}\n{\n\t[data-size="xs"]\n`);
		const fineXs = fineXsStart === -1 ? "" : styles.slice(fineXsStart, blockEnd(styles, fineXsStart));

		expect(
			{
				root: scale(block(":root")),
				pads: pads(block(":root")),
				xs: declarations(block('[data-size="xs"]')),
				fineXs: declarations(fineXs),
				scopedRules: [
					'[data-cds="MessageActions"][data-size="xs"]',
					'[data-view-tab-bar] [data-size="xs"]',
					'[data-cds="MessageAttachmentsQuote"][data-variant="row"] [data-size="xs"]',
				].filter((selector) => ruleStart(styles, selector) !== -1),
			},
		).toStrictEqual(
			{
				root: xsScale,
				// Upstream .cds-root --cds-pad-*--xs: an xs Card's p-lg is 12px and its pt-sm 6px.
				pads:
				{
					xs: "calc(0.25rem * var(--cds-rem-scale, 1))",
					sm: "calc(0.375rem * var(--cds-rem-scale, 1))",
					md: "calc(0.5rem * var(--cds-rem-scale, 1))",
					lg: "calc(0.75rem * var(--cds-rem-scale, 1))",
					xl: "calc(1.25rem * var(--cds-rem-scale, 1))",
				},
				xs: [
					["--upstream-radius", "var(--cds-radius--xs)"],
					["--cds-radius", "var(--upstream-radius)"],
					["--cds-h-control", "var(--cds-h-control--xs)"],
					["--cds-h-control-nested", "var(--cds-h-control-nested--xs)"],
					["--cds-icon", "var(--cds-icon--xs)"],
					["--cds-pad-xs", "var(--cds-pad-xs--xs)"],
					["--cds-pad-sm", "var(--cds-pad-sm--xs)"],
					["--cds-pad-md", "var(--cds-pad-md--xs)"],
					["--cds-pad-lg", "var(--cds-pad-lg--xs)"],
					["--cds-pad-xl", "var(--cds-pad-xl--xs)"],
					["--upstream-text-caption", "var(--upstream-text-caption--xs)"],
					["--upstream-text-body", "var(--upstream-text-body--xs)"],
					["--upstream-text-prose", "var(--upstream-text-prose--xs)"],
					["--upstream-leading-body", "var(--upstream-leading-body--xs)"],
					["--upstream-leading-prose", "var(--upstream-leading-prose--xs)"],
					["--cds-checkbox", "calc(1rem * var(--cds-rem-scale, 1))"],
					["--cds-checkbox-glyph", "calc(0.75rem * var(--cds-rem-scale, 1))"],
					["--cds-checkbox-glyph-wght", "700"],
					["--cds-checkbox-radius", "calc(0.25rem * var(--cds-rem-scale, 1))"],
					["--cds-switch-h", "var(--cds-switch-h--xs)"],
				],
				fineXs: [
					["--cds-h-control", "var(--cds-h-control--xs)"],
					["--cds-button-pad-max", "calc(0.5rem * var(--cds-rem-scale, 1))"],
				],
				scopedRules: [],
			},
		);
	});
});

describe("checkbox tokens", () =>
{
	it("copies upstream's --cds-checkbox and --cds-checkbox-radius: 20px / 5px on the base, 16px / 4px under [data-size=xs]", () =>
	{
		const pair = (source: string) => (
		{
			size: token(source, "--cds-checkbox"),
			radius: token(source, "--cds-checkbox-radius"),
			glyph: token(source, "--cds-checkbox-glyph"),
			glyphWeight: token(source, "--cds-checkbox-glyph-wght"),
			xs: token(source, "--cds-checkbox--xs"),
			xsGlyph: token(source, "--cds-checkbox-glyph--xs"),
		});

		expect(
			{
				base: pair(block("@theme")),
				xsScope: pair(block('[data-size="xs"]')),
			},
		).toStrictEqual(
			{
				base:
				{
					size: "calc(1.25rem * var(--cds-rem-scale, 1))",
					radius: "calc(0.3125rem * var(--cds-rem-scale, 1))",
					glyph: "calc(1rem * var(--cds-rem-scale, 1))",
					glyphWeight: null,
					xs: null,
					xsGlyph: null,
				},
				xsScope:
				{
					size: "calc(1rem * var(--cds-rem-scale, 1))",
					radius: "calc(0.25rem * var(--cds-rem-scale, 1))",
					glyph: "calc(0.75rem * var(--cds-rem-scale, 1))",
					glyphWeight: "700",
					xs: null,
					xsGlyph: null,
				},
			},
		);
	});
});

describe("sidebar geometry", () =>
{
	// Upstream `Us()` defaults the web sidebar to comfortable; the 26px compact rows are the desktop app's default only.
	it("locks the web sidebar geometry tokens on :root at upstream's comfortable values", () =>
	{
		const root = block(":root");
		const names = [
			"--sb-row-h",
			"--sb-row-font",
			"--sb-group-font",
			"--sb-icon",
			"--sb-leading-slot",
			"--sb-row-ctl",
			"--sb-row-gap",
			"--sb-group-pt",
			"--sb-radius",
		];

		expect(Object.fromEntries(names.map((name) => [name, token(root, name)]))).toStrictEqual(
			{
				"--sb-row-h": "32px",
				"--sb-row-font": "14px",
				"--sb-group-font": "13px",
				"--sb-icon": "20px",
				"--sb-leading-slot": "28px",
				"--sb-row-ctl": "24px",
				"--sb-row-gap": "4px",
				"--sb-group-pt": "0px",
				"--sb-radius": "8px",
			},
		);
	});

	/* Upstream `.dframe-root[data-variant="web"] .dframe-sidebar-body [data-row] { margin-bottom: var(--df-row-stack-gap) }`: a 34px nav pitch. */
	it("spaces every sidebar-body row by one 2px stack gap, leaving the nav row class without its own margin", () =>
	{
		expect(
			{
				rows: token(block("\n[data-nav-block] [data-row]:not(.df-search-field)"), "margin-bottom"),
				navRow: token(block("\n\t.df-nav-row"), "margin-bottom"),
			},
		).toStrictEqual(
			{
				rows: "var(--sb-row-stack-gap)",
				navRow: null,
			},
		);
	});

	it("bands desktop group labels with upstream's df-session-list tokens: 18px web band margin + row-height band, 2px stack, 8px iconless pad", () =>
	{
		const root = block(":root");
		const names = [
			"--sb-row-stack-gap",
			"--sb-group-band-mt",
			"--sb-group-band-h",
			"--sb-group-pt",
			"--sb-group-label-pb",
			"--sb-group-pb",
			"--sb-iconless-pad",
		];

		expect(Object.fromEntries(names.map((name) => [name, token(root, name)]))).toStrictEqual(
			{
				"--sb-row-stack-gap": "2px",
				"--sb-group-band-mt": "calc(var(--sb-group-pt-token) + 4px - var(--sb-row-stack-gap))",
				"--sb-group-band-h": "var(--sb-row-h)",
				"--sb-group-pt": "0px",
				"--sb-group-label-pb": "0px",
				"--sb-group-pb": "var(--sb-row-stack-gap)",
				"--sb-iconless-pad": "8px",
			},
		);
	});

	it("insets group labels by the row padding plus upstream's iconless pad (10px), as .df-label-inset", () =>
	{
		expect(token(block("\n.df-label-inset").replaceAll(/\s+/g, " "), "padding-left")).toBe(
			"calc(var(--sb-row-px) + var(--sb-iconless-pad, calc((var(--sb-leading-slot) - var(--sb-icon)) / 2)))",
		);
	});
});

describe("described session rows", () =>
{
	function declarations(selector: string): Record<string, string>
	{
		return Object.fromEntries(
			[
				...block(`\n${selector}`)
					.slice(selector.length + 3)
					.matchAll(/([\w-]+):\s*([^;]+);/g),
			].map((match) => [match[1], match[2]?.replaceAll(/\s+/g, " ").replace("( ", "(").replace(" )", ")")]),
		);
	}

	it("adds upstream's described tuck/trim tokens on :root and the 24px described line on the phone sheet", () =>
	{
		const root = block(":root");
		const sheet = block("\n.phone-sheet");
		expect(
			{
				tuck: token(root, "--sb-described-tuck"),
				trim: token(root, "--sb-described-trim"),
				rootLine: token(root, "--sb-described-line"),
				phoneLine: token(sheet, "--sb-described-line"),
			},
		).toStrictEqual(
			{
				tuck: "4px",
				trim: "calc(var(--sb-described-tuck) / 2)",
				rootLine: null,
				phoneLine: "24px",
			},
		);
	});

	it("copies upstream's .df-described-row, .df-row-description and .df-meta-line rules", () =>
	{
		expect(
			{
				row: declarations(".df-described-row"),
				lines: declarations(".df-described-title,\n.df-row-description"),
				description: declarations(".df-row-description"),
				metaLine: declarations(".df-meta-line"),
				metaLineRtl: declarations('.df-meta-line:where(:root[dir="rtl"] :dir(rtl))'),
			},
		).toStrictEqual(
			{
				row:
				{
					"padding-block":
						"calc((var(--sb-row-h) - var(--sb-row-ctl)) / 2 + var(--sb-described-tuck) - var(--sb-described-trim))",
					"row-gap": "2px",
				},
				lines:
				{
					height: "calc(var(--sb-described-line, var(--sb-row-ctl)) - var(--sb-described-tuck))",
				},
				description:
				{
					"font-size": "var(--sb-group-font)",
					"line-height": "16px",
					gap: "6px",
				},
				metaLine:
				{
					overflow: "clip",
					"padding-inline-end": "12px",
					"mask-image": "linear-gradient(90deg, #000 calc(100% - 12px), transparent)",
				},
				metaLineRtl:
				{
					"mask-image": "linear-gradient(270deg, #000 calc(100% - 12px), transparent)",
				},
			},
		);
	});

	it("centres a described row's decoration and kebab on the title line, as upstream's described top", () =>
	{
		expect(declarations("[data-described] :is([data-row-decoration], [data-row-action])")).toStrictEqual(
			{
				top: "calc(var(--sb-row-h) / 2 + var(--sb-described-tuck) / 2 - var(--sb-described-trim))",
			},
		);
	});
});

describe("main-column sizes", () =>
{
	it("opens the dock column gap to 8px, pads the environment bar by viewport and sizes its row as upstream's lg chin", () =>
	{
		const variables = (classes: string) => classes.split(" ").filter((name) => name.startsWith("[--"));

		expect(
			{
				dock: SESSION_DOCK_COLUMN_CLASS.split(" ").filter((name) => name.startsWith("gap-")),
				bar: ENVIRONMENT_BAR_CLASS,
				rowVariables: variables(ENVIRONMENT_BAR_ROW_CLASS),
				rowHeight: ENVIRONMENT_BAR_ROW_CLASS.split(" ").filter((name) => name.startsWith("min-h-")),
				chinTrigger: CHIN_TRIGGER_CLASS.split(" ").filter((name) => /^(h|px|rounded)-/.test(name)),
				placeChip: PLACE_CHIP_CLASS.split(" ").filter((name) => /^(h|px|rounded|font)-/.test(name)),
			},
		).toStrictEqual(
			{
				dock: ["gap-2"],
				bar: "@container flex w-full min-w-0 flex-col mt-2 pt-0.5 -mb-0.5 md:pt-0 md:mb-0",
				rowVariables: [
					"[--cds-h-control:var(--cds-h-control--sm)]",
					"[--cds-pad-md:calc(0.375rem*var(--cds-rem-scale,1))]",
					"[--upstream-text-body:calc(0.875rem*var(--cds-rem-scale,1))]",
					"[--upstream-leading-body:calc(1.25rem*var(--cds-rem-scale,1))]",
					"[--cmp-chin-control-h:var(--cds-h-control--sm)]",
					"[--cmp-chin-control-px:9px]",
					"[--cmp-chin-control-radius:var(--radius-r6)]",
				],
				rowHeight: ["min-h-7"],
				chinTrigger: [
					"h-[var(--cmp-chin-control-h,1.5rem)]",
					"rounded-[var(--cmp-chin-control-radius,var(--radius-r5))]",
					"px-[var(--cmp-chin-control-px,0.375rem)]",
				],
				placeChip: [
					"h-[var(--cmp-chin-control-h,1.5rem)]",
					"rounded-[var(--cmp-chin-control-radius,var(--radius-r6))]",
					"px-[var(--cmp-chin-control-px,0.375rem)]",
					"font-control-regular",
				],
			},
		);
	});
});

describe("composer sizes", () =>
{
	it("gives the composer upstream's literals: 8px card gap, 32px editor insets, 8px Add and env-pill radii, 6px chin-pill radius and an 8px place-label gap", () =>
	{
		const sizes = (classes: string) =>
			classes.split(" ").filter((name) => /^(?:gap-|p[lr]-|rounded-(?!composer)|\[&_button\]:)/.test(name));

		expect(
			{
				card: sizes(COMPOSER_CARD_CLASS),
				editorRow: sizes(COMPOSER_EDITOR_ROW_CLASS),
				add: sizes(ADD_BUTTON_CLASS),
				chinTrigger: sizes(CHIN_TRIGGER_CLASS),
				envRow: sizes(ENVIRONMENT_BAR_ROW_CLASS),
				placeChip: sizes(PLACE_CHIP_CLASS),
			},
		).toStrictEqual(
			{
				card: ["gap-y-2"],
				editorRow: ["pr-[calc(32px+var(--send-beside,0px))]", "pl-[32px]"],
				add: ["rounded-r6"],
				chinTrigger: ["rounded-[var(--cmp-chin-control-radius,var(--radius-r5))]"],
				envRow: ["gap-x-1", "gap-y-1.5", "[&_button]:rounded-r6"],
				placeChip: ["gap-2", "rounded-[var(--cmp-chin-control-radius,var(--radius-r6))]"],
			},
		);
	});
});
