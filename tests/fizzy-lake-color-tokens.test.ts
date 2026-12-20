import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {ruleStart} from "./css-rule";
import {PLACE_CHIP_CLASS} from "../src/components/composer-tokens";
import {compileAll} from "./helpers/tailwind-design-system";

const styles = readFileSync("src/styles/globals.css", "utf8");

/** The declarations of the first top-level rule whose selector is exactly `selector`. */
function block(selector: string): string
{
	const start = ruleStart(styles, `\n${selector}`);
	if (start === -1) return "";
	return styles.slice(start, styles.indexOf("\n}", start));
}

function tokens(source: string, names: readonly string[]): Record<string, string | null>
{
	return Object.fromEntries(
		names.map((name) => [
			name,
			source.match(new RegExp(`\\s${name}:\\s*([^;]+);`))?.[1]?.replaceAll(/\s+/g, " ") ?? null,
		]),
	);
}

/* Upstream `.cds-root:is([data-cds-fizzy-lake~=color], …)` (light) and its `[data-mode=dark]` twin,
   from dumps/upstream-survey-root-vars.css. */
const FIZZY_LIGHT = ':root[data-cds-fizzy-lake~="color"]';
const FIZZY_DARK = ':root.dark[data-cds-fizzy-lake~="color"]';

/* The local twin of upstream's four `@media (prefers-contrast:more)` fizzy token blocks. */
const CONTRAST_START = styles.indexOf("@media (prefers-contrast: more)");
const CONTRAST = styles.slice(CONTRAST_START, styles.indexOf("\n}\n", CONTRAST_START) + 2);

/** The declarations of `selector`'s rule inside the contrast:more block. */
function contrastBlock(selector: string): string
{
	const start = ruleStart(CONTRAST, `\t${selector}`);
	return start === -1 ? "" : CONTRAST.slice(start, CONTRAST.indexOf("\n\t}", start));
}

function contrastTokens(names: readonly string[])
{
	return {
		light: tokens(contrastBlock(FIZZY_LIGHT), names),
		dark: tokens(contrastBlock(FIZZY_DARK), names),
	};
}

describe("fizzy-lake color tokens (upstream data-cds-fizzy-lake~=color)", () =>
{
	it("--upstream-accent-pressed is upstream's fizzy --cds-bg-accent, #257de0 at 12% in both modes", () =>
	{
		const names = ["--upstream-accent-pressed"] as const;
		expect(
			{
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-accent-pressed": "color-mix(in srgb, #257de0 12%, transparent)",
				},
				dark:
				{
					"--upstream-accent-pressed": null,
				},
			},
		);
	});

	it("keeps the pre-rollout --cds-bg-accent in the base blocks", () =>
	{
		const names = ["--upstream-accent-pressed"] as const;
		expect(
			{
				light: tokens(block(":root"), names),
				dark: tokens(block(".dark"), names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-accent-pressed": "rgb(205 226 251)",
				},
				dark:
				{
					"--upstream-accent-pressed": "#032042",
				},
			},
		);
	});

	it("--upstream-fill-ghost-hover is upstream's fizzy --cds-fill-ghost-hover, #0000000d light and #ffffff13 dark", () =>
	{
		const names = ["--upstream-fill-ghost-hover"] as const;
		expect(
			{
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-fill-ghost-hover": "#0000000d",
				},
				dark:
				{
					"--upstream-fill-ghost-hover": "#ffffff13",
				},
			},
		);
	});

	it("the light sidebar hover is upstream's .dframe-sidebar --df-hover (--cds-fill-ghost-hover), translucent like dark", () =>
	{
		const names = ["--sb-hover"] as const;
		expect(
			{
				light: tokens(block(":root"), names),
				dark: tokens(block(".dark"), names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--sb-hover": "var(--upstream-fill-ghost-hover)",
				},
				dark:
				{
					"--sb-hover": "hsl(0 0% 100% / 0.075)",
				},
			},
		);
	});

	it("--upstream-accent-layer is upstream's fizzy --cds-bg-accent-layer, #257de0 at 6% in both modes", () =>
	{
		expect(
			{
				utility: tokens(block("@theme inline"), ["--color-upstream-accent-layer"]),
				light: tokens(block(FIZZY_LIGHT), ["--upstream-accent-layer"]),
				dark: tokens(block(FIZZY_DARK), ["--upstream-accent-layer"]),
			},
		).toStrictEqual(
			{
				utility:
				{
					"--color-upstream-accent-layer": "var(--upstream-accent-layer)",
				},
				light:
				{
					"--upstream-accent-layer": "#257de00f",
				},
				dark:
				{
					"--upstream-accent-layer": null,
				},
			},
		);
	});

	it("--upstream-plain-secondary is the pre-rollout muted ink, and upstream's --cds-fizzy-lake-color-plain-secondary under fizzy-lake color", () =>
	{
		const names = ["--upstream-plain-secondary"] as const;
		expect(
			{
				utility: tokens(block("@theme inline"), ["--color-plain-secondary"]),
				base: tokens(block(":root"), names),
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
				contrastLight: tokens(contrastBlock(FIZZY_LIGHT), names),
				contrastDark: tokens(contrastBlock(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				utility:
				{
					"--color-plain-secondary": "var(--upstream-plain-secondary)",
				},
				base:
				{
					"--upstream-plain-secondary": "var(--upstream-text-muted)",
				},
				light:
				{
					"--upstream-plain-secondary": "#0009",
				},
				dark:
				{
					"--upstream-plain-secondary": "#ffffff91",
				},
				contrastLight:
				{
					"--upstream-plain-secondary": "#000000bf",
				},
				contrastDark:
				{
					"--upstream-plain-secondary": "#ffffffe6",
				},
			},
		);
	});

	it("--upstream-warning is upstream's fizzy --cds-text-warning, #895902 light and #e49c06 dark", () =>
	{
		const names = ["--upstream-warning"] as const;
		expect(
			{
				base: tokens(block(":root"), names),
				baseDark: tokens(block(".dark"), names),
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				base:
				{
					"--upstream-warning": "rgb(115 69 0)",
				},
				baseDark:
				{
					"--upstream-warning": "rgb(219 147 0)",
				},
				light:
				{
					"--upstream-warning": "#895902",
				},
				dark:
				{
					"--upstream-warning": "#e49c06",
				},
			},
		);
	});

	it("--menu-shadow's dark ring is upstream's fizzy --cds-border, #ffffff0a, under fizzy-lake color", () =>
	{
		const names = ["--menu-shadow"] as const;
		expect(
			{
				baseDark: tokens(block(".dark"), names),
				dark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				baseDark:
				{
					"--menu-shadow":
						"inset 0 0 0 1px hsl(0 0% 100% / 0.1), 0 8px 24px rgba(0, 0, 0, 0.32), 0 2px 6px rgba(0, 0, 0, 0.2)",
				},
				dark:
				{
					"--menu-shadow":
						"inset 0 0 0 1px #ffffff0a, 0 8px 24px rgba(0, 0, 0, 0.32), 0 2px 6px rgba(0, 0, 0, 0.2)",
				},
			},
		);
	});

	it("--upstream-tint-blue is upstream's fizzy --cds-bg-tint-blue, #257de01f in both modes", () =>
	{
		const names = ["--upstream-tint-blue"] as const;
		expect(
			{
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-tint-blue": "#257de01f",
				},
				dark:
				{
					"--upstream-tint-blue": null,
				},
			},
		);
	});

	it("maps the rest of upstream's fizzy color block onto the local tokens that play the same role", () =>
	{
		const names = [
			"--upstream-text-primary",
			"--upstream-text-secondary",
			"--upstream-text-muted",
			"--upstream-fill-ghost-selected",
			"--upstream-border",
			"--upstream-surface-1",
			"--upstream-surface-2",
			"--upstream-surface-3",
			"--upstream-surface-popover",
			"--menu-bg",
			"--upstream-fill-primary",
			"--upstream-fill-primary-hover",
			"--upstream-on-primary",
			"--upstream-fill-secondary",
			"--upstream-fill-secondary-hover",
			"--upstream-fill-secondary-ring",
			"--upstream-fill-danger",
			"--upstream-fill-danger-hover",
			"--menu-danger-fill",
			"--upstream-bg-warning",
			"--upstream-border-warning",
			"--upstream-bg-danger",
			"--warning-tint",
			"--pro-tint",
			"--border-pro",
			"--muted-as-secondary",
			"--palette-selected",
			"--tooltip-shortcut-ink",
			"--tooltip-description-ink",
		] as const;
		expect(
			{
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-text-primary": "#000000e6",
					"--upstream-text-secondary": "#0009",
					"--upstream-text-muted": "#0007",
					"--upstream-fill-ghost-selected": "#0000001a",
					"--upstream-border": "#00000014",
					"--upstream-surface-1": "#fff",
					"--upstream-surface-2": "#fff",
					"--upstream-surface-3": "#fff",
					"--upstream-surface-popover": "#fff",
					"--menu-bg": "#fff",
					"--upstream-fill-primary": "#191919",
					"--upstream-fill-primary-hover": "#3c3c3c",
					"--upstream-on-primary": "#fff",
					"--upstream-fill-secondary": "#0000000d",
					"--upstream-fill-secondary-hover": "#00000013",
					"--upstream-fill-secondary-ring": "var(--upstream-alpha-2)",
					"--upstream-fill-danger": "#c83839",
					"--upstream-fill-danger-hover": "#b62e30",
					"--menu-danger-fill": "#dc3c3d",
					"--upstream-bg-warning": "#fbb31529",
					"--upstream-border-warning": "#fbb3154a",
					"--upstream-bg-danger": "#dc3c3d1f",
					"--warning-tint": "#fbb31529",
					"--pro-tint": "#785ee81f",
					"--border-pro": "#785ee839",
					"--muted-as-secondary": "var(--upstream-text-secondary)",
					"--palette-selected": "var(--upstream-fill-ghost-selected)",
					"--tooltip-shortcut-ink": "#878787",
					"--tooltip-description-ink": "#c2c2c2",
				},
				dark:
				{
					"--upstream-text-primary": "#ffffffed",
					"--upstream-text-secondary": "#ffffff91",
					"--upstream-text-muted": "#fff6",
					"--upstream-fill-ghost-selected": "#ffffff26",
					"--upstream-border": "#ffffff0a",
					"--upstream-surface-1": "#191919",
					"--upstream-surface-2": "#1f1f1f",
					"--upstream-surface-3": "#1f1f1f",
					"--upstream-surface-popover": "#303030",
					"--menu-bg": "#303030",
					"--upstream-fill-primary": "#efefef",
					"--upstream-fill-primary-hover": "#d7d7d7",
					"--upstream-on-primary": "#191919",
					"--upstream-fill-secondary": "#ffffff26",
					"--upstream-fill-secondary-hover": "#ffffff37",
					"--upstream-fill-secondary-ring": "transparent",
					"--upstream-fill-danger": "#dc3c3d",
					"--upstream-fill-danger-hover": "#c83839",
					"--menu-danger-fill": null,
					"--upstream-bg-warning": "#fbb31514",
					"--upstream-border-warning": "#fbb31527",
					"--upstream-bg-danger": null,
					"--warning-tint": "#fbb31514",
					"--pro-tint": null,
					"--border-pro": null,
					"--muted-as-secondary": null,
					"--palette-selected": null,
					"--tooltip-shortcut-ink": null,
					"--tooltip-description-ink": null,
				},
			},
		);
	});

	it("keeps the pre-rollout values in the base blocks for the newly mapped tokens", () =>
	{
		const names = [
			"--upstream-text-primary",
			"--upstream-text-secondary",
			"--upstream-text-muted",
			"--upstream-fill-ghost-selected",
			"--upstream-border",
			"--upstream-surface-popover",
			"--upstream-fill-danger",
			"--pro-tint",
			"--border-pro",
			"--palette-selected",
		] as const;
		expect(
			{
				light: tokens(block(":root"), names),
				dark: tokens(block(".dark"), names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-text-primary": "rgb(11 11 11)",
					"--upstream-text-secondary": "rgb(82 81 78)",
					"--upstream-text-muted": "#898781",
					"--upstream-fill-ghost-selected": "rgb(11 11 11 / 0.1)",
					"--upstream-border": "rgb(11 11 11 / 0.1)",
					"--upstream-surface-popover": "#fff",
					"--upstream-fill-danger": "#d03b3b",
					"--pro-tint": "#785ee81f",
					"--border-pro": "#785ee839",
					"--palette-selected": "var(--upstream-fill-ghost-hover)",
				},
				dark:
				{
					"--upstream-text-primary": "#f0efec",
					"--upstream-text-secondary": "#c3c2b7",
					"--upstream-text-muted": "#898781",
					"--upstream-fill-ghost-selected": "rgb(255 255 255 / 0.15)",
					"--upstream-border": "hsl(0 0% 100% / 0.1)",
					"--upstream-surface-popover": "#20201f",
					"--upstream-fill-danger": "#d03b3b",
					"--pro-tint": "#785ee833",
					"--border-pro": "#785ee839",
					"--palette-selected": null,
				},
			},
		);
	});

	it("--menu-shadow's light ring is upstream's fizzy --cds-border, #00000014, under fizzy-lake color", () =>
	{
		expect(tokens(block(FIZZY_LIGHT), ["--menu-shadow"])).toStrictEqual(
			{
				"--menu-shadow": "0 0 0 1px #00000014, 0 8px 24px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(0, 0, 0, 0.08)",
			},
		);
	});

	it("exposes the palette's selected-row fill as a utility", () =>
	{
		expect(tokens(block("@theme inline"), ["--color-palette-selected"])).toStrictEqual(
			{
				"--color-palette-selected": "var(--palette-selected)",
			},
		);
	});
	it("sets the Artifacts covers' cds palette steps to upstream's unconditional 2026-11-21 ramp (pure-gray cds-gray), with no fizzy-lake restatement", () =>
	{
		const names = ["gray", "blue", "orange", "violet", "red"].flatMap((hue) =>
			[100, 200, 600, 700].map((step) => `--color-cds-${hue}-${step}`),
		);
		expect(
			{
				base: tokens(block("@theme"), names),
				fizzyLight: tokens(block(FIZZY_LIGHT), names),
				fizzyDark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				base:
				{
					"--color-cds-gray-100": "#e0e0e0",
					"--color-cds-gray-200": "#c2c2c2",
					"--color-cds-gray-600": "#515151",
					"--color-cds-gray-700": "#383838",
					"--color-cds-blue-100": "#cce3fd",
					"--color-cds-blue-200": "#9dc8f7",
					"--color-cds-blue-600": "#1757ac",
					"--color-cds-blue-700": "#0e3d7e",
					"--color-cds-orange-100": "#f7d9ca",
					"--color-cds-orange-200": "#f6b293",
					"--color-cds-orange-600": "#90370f",
					"--color-cds-orange-700": "#632508",
					"--color-cds-violet-100": "#e4deff",
					"--color-cds-violet-200": "#c6bdfa",
					"--color-cds-violet-600": "#5437b8",
					"--color-cds-violet-700": "#3a2684",
					"--color-cds-red-100": "#fbd4d4",
					"--color-cds-red-200": "#f7a7a7",
					"--color-cds-red-600": "#a42528",
					"--color-cds-red-700": "#761a1c",
				},
				fizzyLight: Object.fromEntries(names.map((name) => [name, null])),
				fizzyDark: Object.fromEntries(names.map((name) => [name, null])),
			},
		);
	});
	it("shadow-lg is upstream's cds --cds-shadow-lg: the Artifacts cover's front sheet (read live 2026-11-01/03)", () =>
	{
		expect(
			{
				utility: tokens(block("@theme inline"), ["--shadow-lg"]),
				light: tokens(block(":root"), ["--cds-shadow-lg"]),
				dark: tokens(block(".dark"), ["--cds-shadow-lg"]),
			},
		).toStrictEqual(
			{
				utility:
				{
					"--shadow-lg": "var(--cds-shadow-lg)",
				},
				light:
				{
					"--cds-shadow-lg": "0 4px 8px 0 rgb(11 11 11 / 0.08), 0 12px 28px -2px rgb(11 11 11 / 0.08)",
				},
				dark:
				{
					"--cds-shadow-lg": "0 4px 8px 0 rgb(11 11 11 / 0.08), 0 12px 28px -2px rgb(0 0 0 / 0.24)",
				},
			},
		);
	});

	it("--cds-shadow-sm is upstream's cds shadow-sm (read live 2026-11-06), with no shadow-cds-sm utility since the Docs back sheet dropped its shadow (2026-11-21)", () =>
	{
		expect(
			{
				utility: tokens(block("@theme inline"), ["--shadow-cds-sm"]),
				light: tokens(block(":root"), ["--cds-shadow-sm"]),
				dark: tokens(block(".dark"), ["--cds-shadow-sm"]),
			},
		).toStrictEqual(
			{
				utility:
				{
					"--shadow-cds-sm": null,
				},
				light:
				{
					"--cds-shadow-sm": "0 1px 2px 0 rgb(11 11 11 / 0.06), 0 2px 8px 0 rgb(11 11 11 / 0.08)",
				},
				dark:
				{
					"--cds-shadow-sm": "0 1px 2px 0 rgb(11 11 11 / 0.06), 0 2px 8px 0 rgb(0 0 0 / 0.24)",
				},
			},
		);
	});

	it("--control-ink is upstream's fizzy --cds-fizzy-lake-color-control-ink (text-primary), unset with color off", () =>
	{
		const names = ["--control-ink"] as const;
		expect(
			{
				base: tokens(block(":root"), names),
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				base:
				{
					"--control-ink": null,
				},
				light:
				{
					"--control-ink": "var(--color-primary)",
				},
				dark:
				{
					"--control-ink": null,
				},
			},
		);
	});

	it("text-*-control utilities paint --control-ink with upstream's secondary / muted / currentColor fallbacks", () =>
	{
		expect(
			{
				secondary: tokens(block("@utility text-secondary-control"), ["color"]),
				muted: tokens(block("@utility text-muted-control"), ["color"]),
				current: tokens(block("@utility text-current-control"), ["color"]),
			},
		).toStrictEqual(
			{
				secondary:
				{
					color: "var(--control-ink, var(--color-secondary))",
				},
				muted:
				{
					color: "var(--control-ink, var(--color-ink-muted))",
				},
				current:
				{
					color: "var(--control-ink, currentColor)",
				},
			},
		);
	});

	it("the text-*-control utilities compile, with upstream's hover / enabled:hover / important variants", async () =>
	{
		expect(
			await compileAll([
				"text-secondary-control",
				"hover:text-secondary-control",
				"enabled:hover:text-secondary-control",
				"!text-muted-control",
				"text-current-control",
			]),
		).toStrictEqual(
			{
				"text-secondary-control":
					".text-secondary-control { color: var(--control-ink, var(--color-secondary)); }",
				"hover:text-secondary-control":
					"@media (hover: hover) { .hover\\:text-secondary-control:hover { color: var(--control-ink, var(--color-secondary)); } }",
				"enabled:hover:text-secondary-control":
					"@media (hover: hover) { .enabled\\:hover\\:text-secondary-control:enabled:hover { color: var(--control-ink, var(--color-secondary)); } }",
				"!text-muted-control":
					".\\!text-muted-control { color: var(--control-ink, var(--color-ink-muted)) !important; }",
				"text-current-control": ".text-current-control { color: var(--control-ink, currentColor); }",
			},
		);
	});

	it("the interactive env-bar place chip (upstream Ub/Gb) inks with text-secondary-control", () =>
	{
		expect(PLACE_CHIP_CLASS.split(" ").filter((name) => /^text-(secondary|primary)/.test(name))).toStrictEqual([
			"text-secondary-control",
		]);
	});
});

/* Upstream c6a992d55 base `.cds-root` `@media (prefers-contrast:more)` blocks and their dark twin
   (dumps/fizzy-contrast-more-tokens-live-2026-11-21.txt; the rest from the 2026-11-06 fizzy decode). alpha-N is
   neutral-900 at N%: #0b0b0b light, #fff dark under fizzy. */
describe("fizzy-lake color tokens under prefers-contrast: more", () =>
{
	it("strengthens the text inks; the fizzy secondary and muted-as-secondary follow --upstream-text-secondary", () =>
	{
		expect(
			contrastTokens([
				"--upstream-plain-secondary",
				"--upstream-text-primary",
				"--upstream-text-secondary",
				"--upstream-text-muted",
				"--fizzy-lake-color-secondary",
				"--muted-as-secondary",
			]),
		).toStrictEqual(
			{
				light:
				{
					"--upstream-plain-secondary": "#000000bf",
					"--upstream-text-primary": "#000",
					"--upstream-text-secondary": "#000000bf",
					"--upstream-text-muted": "#0009",
					"--fizzy-lake-color-secondary": null,
					"--muted-as-secondary": null,
				},
				dark:
				{
					"--upstream-plain-secondary": "#ffffffe6",
					"--upstream-text-primary": "#fff",
					"--upstream-text-secondary": "#ffffffe6",
					"--upstream-text-muted": "#ffffffad",
					"--fizzy-lake-color-secondary": null,
					"--muted-as-secondary": null,
				},
			},
		);
	});

	it("raises the field ring and hover ring to alpha-5 / alpha-6, leaving the base rings alone", () =>
	{
		const names = ["--field-ring-shadow", "--field-hover-shadow"] as const;
		expect(
			{
				...contrastTokens(names),
				base: tokens(block(":root"), names),
				baseDark: tokens(block(".dark"), names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--field-ring-shadow": "inset 0 0 0 1px #0b0b0b80",
					"--field-hover-shadow": "inset 0 0 0 1px #0b0b0b99",
				},
				dark:
				{
					"--field-ring-shadow": "inset 0 0 0 1px #ffffff80",
					"--field-hover-shadow": "inset 0 0 0 1px #ffffff99",
				},
				base:
				{
					"--field-ring-shadow": "inset 0 0 0 1px rgb(11 11 11 / 0.1)",
					"--field-hover-shadow": "inset 0 0 0 1px rgb(11 11 11 / 0.2)",
				},
				baseDark:
				{
					"--field-ring-shadow": "inset 0 0 0 1px hsl(0 0% 100% / 0.1)",
					"--field-hover-shadow": "inset 0 0 0 1px hsl(0 0% 100% / 0.2)",
				},
			},
		);
	});

	it("raises the settings and menu switch tracks", () =>
	{
		expect(
			contrastTokens([
				"--settings-switch-track",
				"--settings-switch-track-hover",
				"--menu-switch-track",
				"--menu-switch-track-hover",
			]),
		).toStrictEqual(
			{
				light:
				{
					"--settings-switch-track": "#0b0b0b80",
					"--settings-switch-track-hover": "#0b0b0b99",
					"--menu-switch-track": "#0b0b0b80",
					"--menu-switch-track-hover": "#0b0b0b99",
				},
				dark:
				{
					"--settings-switch-track": "#ffffff80",
					"--settings-switch-track-hover": "#ffffff99",
					"--menu-switch-track": "#ffffff80",
					"--menu-switch-track-hover": "#ffffff99",
				},
			},
		);
	});

	it("adds the checkbox edge tokens: border-strong fallbacks at rest, alpha-5 / alpha-6 under contrast", () =>
	{
		const names = ["--checkbox-edge", "--checkbox-edge-hover"] as const;
		expect(
			{
				utility: tokens(block("@theme inline"), ["--color-checkbox-edge", "--color-checkbox-edge-hover"]),
				base: tokens(block(":root"), names),
				baseDark: tokens(block(".dark"), names),
				fizzy: tokens(block(FIZZY_LIGHT), names),
				fizzyDark: tokens(block(FIZZY_DARK), names),
				...contrastTokens(names),
			},
		).toStrictEqual(
			{
				utility:
				{
					"--color-checkbox-edge": "var(--checkbox-edge, var(--upstream-border-strong))",
					"--color-checkbox-edge-hover": "var(--checkbox-edge-hover, var(--upstream-border-strong))",
				},
				base:
				{
					"--checkbox-edge": null,
					"--checkbox-edge-hover": null,
				},
				baseDark:
				{
					"--checkbox-edge": null,
					"--checkbox-edge-hover": null,
				},
				fizzy:
				{
					"--checkbox-edge": null,
					"--checkbox-edge-hover": null,
				},
				fizzyDark:
				{
					"--checkbox-edge": null,
					"--checkbox-edge-hover": null,
				},
				light:
				{
					"--checkbox-edge": "#0b0b0b80",
					"--checkbox-edge-hover": "#0b0b0b99",
				},
				dark:
				{
					"--checkbox-edge": "#ffffff80",
					"--checkbox-edge-hover": "#ffffff99",
				},
			},
		);
	});

	it("strengthens the composer ring; the placeholder follows the strengthened --upstream-text-muted", () =>
	{
		expect(contrastTokens(["--composer-ring", "--upstream-placeholder"])).toStrictEqual(
			{
				light:
				{
					"--composer-ring": "#00000080",
					"--upstream-placeholder": null,
				},
				dark:
				{
					"--composer-ring": "#ffffff80",
					"--upstream-placeholder": null,
				},
			},
		);
	});
});

/* fizzy-dark-ring-other-tokens: under fizzy color every cds ring is `--cds-border`, #00000014 light and
   #ffffff0a dark (dumps/fizzy-dark-ring-other-tokens-evidence-2026-11-06.txt). */
describe("fizzy-lake color rings (upstream --cds-border = --cds-ring-color)", () =>
{
	const both = (names: readonly string[]) => (
	{
		base: tokens(block(":root"), names),
		baseDark: tokens(block(".dark"), names),
		light: tokens(block(FIZZY_LIGHT), names),
		dark: tokens(block(FIZZY_DARK), names),
	});

	it("the card outline and field ring are the fizzy border, keeping the pre-rollout 10% rings", () =>
	{
		expect(both(["--card-outline", "--field-ring-shadow"])).toStrictEqual(
			{
				base:
				{
					"--card-outline": "rgb(11 11 11 / 0.1)",
					"--field-ring-shadow": "inset 0 0 0 1px rgb(11 11 11 / 0.1)",
				},
				baseDark:
				{
					"--card-outline": "hsl(0 0% 100% / 0.1)",
					"--field-ring-shadow": "inset 0 0 0 1px hsl(0 0% 100% / 0.1)",
				},
				light:
				{
					"--card-outline": "#00000014",
					"--field-ring-shadow": "inset 0 0 0 1px #00000014",
				},
				dark:
				{
					"--card-outline": "#ffffff0a",
					"--field-ring-shadow": "inset 0 0 0 1px #ffffff0a",
				},
			},
		);
	});

	/* Upstream untinted .cds-banner ring: inset 1px --cds-border in light (alpha-2) and --cds-ring-color in
	   dark, probed live on claude.ai/code as 12% white (2026-12-19). */
	it("the untinted Banner ring is alpha-2 in light and 12% white in dark", () =>
	{
		expect(both(["--banner-line"])).toStrictEqual(
			{
				base:
				{
					"--banner-line": "var(--upstream-alpha-2)",
				},
				baseDark:
				{
					"--banner-line": "#ffffff1f",
				},
				light:
				{
					"--banner-line": null,
				},
				dark:
				{
					"--banner-line": null,
				},
			},
		);
	});

	it("the contrast:more field ring still comes after the fizzy blocks, so it wins", () =>
	{
		const beforeContrast = (selector: string) =>
		{
			const start = ruleStart(styles, `\n${selector}`);
			return start !== -1 && start < CONTRAST_START;
		};
		expect(
			{
				fizzyLightBeforeContrast: beforeContrast(FIZZY_LIGHT),
				fizzyDarkBeforeContrast: beforeContrast(FIZZY_DARK),
			},
		).toStrictEqual(
			{
				fizzyLightBeforeContrast: true,
				fizzyDarkBeforeContrast: true,
			},
		);
	});

	it("the approval dock is upstream's bg-surface-panel shadow-panel-sm backdrop", () =>
	{
		expect(both(["--approval-card-shadow"])).toStrictEqual(
			{
				base:
				{
					"--approval-card-shadow":
						"0 0 0 1px rgb(11 11 11 / 0.1), 0 1px 2px rgba(0, 0, 0, 0.06), 0 2px 8px rgba(0, 0, 0, 0.08)",
				},
				baseDark:
				{
					"--approval-card-shadow":
						"0 0 0 1px hsl(0 0% 100% / 0.1), 0 1px 2px rgba(0, 0, 0, 0.3), 0 2px 8px rgba(0, 0, 0, 0.3)",
				},
				light:
				{
					"--approval-card-shadow": "0 0 0 1px #00000014, 0 1px 2px #0b0b0b0f, 0 2px 8px #0b0b0b14",
				},
				dark:
				{
					"--approval-card-shadow": "inset 0 0 0 1px #ffffff0a, 0 1px 2px #0b0b0b0f, 0 2px 8px #0000003d",
				},
			},
		);
	});

	it("the panel shadows ring at the fizzy border, and dark dialogs get upstream's dark shadow-panel-lg", () =>
	{
		expect(both(["--upstream-shadow-panel-sm", "--panel-md-shadow", "--panel-lg-shadow"])).toStrictEqual(
			{
				base:
				{
					"--upstream-shadow-panel-sm":
						"inset 0 0 0 0 rgb(11 11 11 / 0.1), 0 0 0 1px rgb(11 11 11 / 0.1), 0 1px 2px rgb(11 11 11 / 0.06), 0 2px 8px rgb(11 11 11 / 0.08)",
					"--panel-md-shadow":
						"0 0 0 1px rgb(11 11 11 / 0.1), 0 2px 4px 0 rgb(11 11 11 / 0.07), 0 6px 16px 0 rgb(11 11 11 / 0.08)",
					"--panel-lg-shadow":
						"0 0 0 1px rgb(11 11 11 / 0.1), 0 4px 8px 0 rgb(11 11 11 / 0.08), 0 12px 28px -2px rgb(11 11 11 / 0.08)",
				},
				baseDark:
				{
					"--upstream-shadow-panel-sm":
						"inset 0 0 0 1px rgb(255 255 255 / 0.1), 0 0 0 0 rgb(255 255 255 / 0.1), 0 1px 2px rgb(11 11 11 / 0.06), 0 2px 8px rgb(0 0 0 / 0.24)",
					"--panel-md-shadow":
						"inset 0 0 0 1px rgb(255 255 255 / 0.1), 0 2px 4px 0 rgb(11 11 11 / 0.07), 0 6px 16px 0 rgb(0 0 0 / 0.24)",
					"--panel-lg-shadow":
						"inset 0 0 0 1px hsl(0 0% 100% / 0.1), 0 4px 8px 0 rgb(11 11 11 / 0.08), 0 12px 28px -2px rgb(0 0 0 / 0.24)",
				},
				light:
				{
					"--upstream-shadow-panel-sm":
						"inset 0 0 0 0 #00000014, 0 0 0 1px #00000014, 0 1px 2px rgb(11 11 11 / 0.06), 0 2px 8px rgb(11 11 11 / 0.08)",
					"--panel-md-shadow":
						"0 0 0 1px #00000014, 0 2px 4px 0 rgb(11 11 11 / 0.07), 0 6px 16px 0 rgb(11 11 11 / 0.08)",
					"--panel-lg-shadow":
						"0 0 0 1px #00000014, 0 4px 8px 0 rgb(11 11 11 / 0.08), 0 12px 28px -2px rgb(11 11 11 / 0.08)",
				},
				dark:
				{
					"--upstream-shadow-panel-sm":
						"inset 0 0 0 1px #ffffff0a, 0 0 0 0 #ffffff0a, 0 1px 2px rgb(11 11 11 / 0.06), 0 2px 8px rgb(0 0 0 / 0.24)",
					"--panel-md-shadow":
						"inset 0 0 0 1px #ffffff0a, 0 2px 4px 0 rgb(11 11 11 / 0.07), 0 6px 16px 0 rgb(0 0 0 / 0.24)",
					"--panel-lg-shadow":
						"inset 0 0 0 1px #ffffff0a, 0 4px 8px 0 rgb(11 11 11 / 0.08), 0 12px 28px -2px rgb(0 0 0 / 0.24)",
				},
			},
		);
	});

	it("the sidebar Search field rings at the fizzy border and hovers at the fizzy fill-secondary-hover", () =>
	{
		expect(both(["--sb-field-ring", "--sb-field-hover", "--sb-field-hover-ring"])).toStrictEqual(
			{
				base:
				{
					"--sb-field-ring": "rgb(11 11 11 / 0.1)",
					"--sb-field-hover": "rgb(11 11 11 / 0.05)",
					"--sb-field-hover-ring": "rgb(11 11 11 / 0.1)",
				},
				baseDark:
				{
					"--sb-field-ring": "hsl(0 0% 100% / 0.1)",
					"--sb-field-hover": "hsl(0 0% 100% / 0.14)",
					"--sb-field-hover-ring": "transparent",
				},
				light:
				{
					"--sb-field-ring": "#00000014",
					"--sb-field-hover": "#00000013",
					"--sb-field-hover-ring": null,
				},
				dark:
				{
					"--sb-field-ring": "#ffffff0a",
					"--sb-field-hover": "#ffffff37",
					"--sb-field-hover-ring": null,
				},
			},
		);
	});

	it("the sidebar Search hairline is upstream's DPR-scaled --cds-ring-hairline", () =>
	{
		const atResolution = (dppx: number) =>
		{
			const start = ruleStart(styles, `@media (min-resolution: ${dppx}dppx)`);
			return start === -1 ? "" : styles.slice(start, styles.indexOf("\n}", start));
		};
		const names = ["--sb-field-hairline"] as const;
		expect(
			{
				base: tokens(block(":root"), names),
				x2: tokens(atResolution(2), names),
				x3: tokens(atResolution(3), names),
				x4: tokens(atResolution(4), names),
				x2BeforeX3: styles.indexOf("min-resolution: 2dppx") < styles.indexOf("min-resolution: 3dppx"),
				x3BeforeX4: styles.indexOf("min-resolution: 3dppx") < styles.indexOf("min-resolution: 4dppx"),
				rest: tokens(block(".df-search-field:not(:focus-visible)"), ["box-shadow"]),
			},
		).toStrictEqual(
			{
				base:
				{
					"--sb-field-hairline": "1px",
				},
				x2:
				{
					"--sb-field-hairline": "0.5px",
				},
				x3:
				{
					"--sb-field-hairline": "calc(1px / 3)",
				},
				x4:
				{
					"--sb-field-hairline": "calc(1px / 4)",
				},
				x2BeforeX3: true,
				x3BeforeX4: true,
				rest:
				{
					"box-shadow": "inset 0 0 0 var(--sb-field-hairline) var(--sb-field-ring), 0 1px 2px 0 #0000000d",
				},
			},
		);
	});

	it("the outline layer draws upstream's two insets: the border ring over a transcript-surface edge", () =>
	{
		const start = ruleStart(styles, "\t.card-outline-layer::after");
		const rule = styles.slice(start, styles.indexOf("\n\t}", start));
		expect(tokens(rule, ["box-shadow"])).toStrictEqual(
			{
				"box-shadow":
					"inset 0 0 0 1px var(--color-border), inset 0 0 0 1px var(--epitaxy-transcript-surface, var(--color-surface-1))",
			},
		);
	});

	it("shadow-card-ring sits outside the edge in light and inset in dark (upstream --cds-ring-inner/-outer)", () =>
	{
		const names = ["--ring-inner", "--ring-outer"] as const;
		expect(
			{
				utility: tokens(block("@theme inline"), ["--shadow-card-ring"]),
				base: tokens(block(":root"), names),
				baseDark: tokens(block(".dark"), names),
			},
		).toStrictEqual(
			{
				utility:
				{
					"--shadow-card-ring":
						"inset 0 0 0 var(--ring-inner) var(--card-ring-color, var(--card-outline)), 0 0 0 var(--ring-outer) var(--card-ring-color, var(--card-outline))",
				},
				base:
				{
					"--ring-inner": "0px",
					"--ring-outer": "1px",
				},
				baseDark:
				{
					"--ring-inner": "1px",
					"--ring-outer": "0px",
				},
			},
		);
	});

	it("the disabled cds Button tokens are upstream's --cds-fill-disabled, --cds-text-button-disabled and icon-only ink", () =>
	{
		const names = [
			"--upstream-fill-disabled",
			"--upstream-text-button-disabled",
			"--upstream-icon-only-disabled",
			"--upstream-opacity-disabled",
		] as const;
		expect(
			{
				base: tokens(block(":root"), names),
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
			},
		).toStrictEqual(
			{
				base:
				{
					"--upstream-fill-disabled": "var(--upstream-alpha-1)",
					"--upstream-text-button-disabled": null,
					"--upstream-icon-only-disabled": null,
					"--upstream-opacity-disabled": "0.4",
				},
				light:
				{
					"--upstream-fill-disabled": "#00000006",
					"--upstream-text-button-disabled": "#0007",
					"--upstream-icon-only-disabled": "#0006",
					"--upstream-opacity-disabled": null,
				},
				dark:
				{
					"--upstream-fill-disabled": "#ffffff0d",
					"--upstream-text-button-disabled": "#fff6",
					"--upstream-icon-only-disabled": "#fff6",
					"--upstream-opacity-disabled": null,
				},
			},
		);
	});

	it("bg-fill-card is upstream's --cds-fill-card on every .cds-root (wash ink 3.5% light / 3% dark); bg-fill-card-hover is wash ink 6% in light and bg-neutral in dark, with or without fizzy color", async () =>
	{
		const names = ["--upstream-fill-card", "--upstream-fill-card-hover"] as const;
		expect(
			{
				base: tokens(block(":root"), names),
				baseDark: tokens(block(".dark"), names),
				light: tokens(block(FIZZY_LIGHT), names),
				dark: tokens(block(FIZZY_DARK), names),
				utilities: await compileAll(["bg-fill-card", "not-touch:bg-fill-card", "bg-fill-card-hover"]),
			},
		).toStrictEqual(
			{
				base:
				{
					"--upstream-fill-card": "color-mix(in srgb, #000 3.5%, transparent)",
					"--upstream-fill-card-hover": "color-mix(in srgb, #000 6%, transparent)",
				},
				baseDark:
				{
					"--upstream-fill-card": "color-mix(in srgb, #fff 3%, transparent)",
					"--upstream-fill-card-hover": "var(--upstream-bg-neutral)",
				},
				light:
				{
					"--upstream-fill-card": null,
					"--upstream-fill-card-hover": null,
				},
				dark:
				{
					"--upstream-fill-card": null,
					"--upstream-fill-card-hover": null,
				},
				utilities:
				{
					"bg-fill-card": ".bg-fill-card { background-color: var(--upstream-fill-card); }",
					"not-touch:bg-fill-card":
						"@media (hover: hover) and (pointer: fine) { .not-touch\\:bg-fill-card { background-color: var(--upstream-fill-card); } }",
					"bg-fill-card-hover": ".bg-fill-card-hover { background-color: var(--upstream-fill-card-hover); }",
				},
			},
		);
	});

	it("the disabled cds Button utilities compile to upstream's text-button-disabled, bg-fill-disabled and opacity-disabled", async () =>
	{
		expect(await compileAll(["text-button-disabled", "bg-fill-disabled", "opacity-disabled"])).toStrictEqual(
			{
				"text-button-disabled":
					".text-button-disabled { color: var(--upstream-text-button-disabled, var(--upstream-text-disabled, currentColor)); }",
				"bg-fill-disabled": ".bg-fill-disabled { background-color: var(--upstream-fill-disabled); }",
				"opacity-disabled": ".opacity-disabled { opacity: var(--upstream-opacity-disabled, 0.4); }",
			},
		);
	});
});
