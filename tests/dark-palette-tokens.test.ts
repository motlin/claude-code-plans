import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {ruleStart} from "./css-rule";

const styles = readFileSync("src/styles/globals.css", "utf8");

/** The body of a top-level block (`@theme inline`, `:root`, `.dark`) of globals.css. */
function block(selector: string): string
{
	const start = ruleStart(styles, `\n${selector}`);
	return styles.slice(start, styles.indexOf("\n}", start));
}

function tokens(selector: string, names: readonly string[]): Record<string, string | null>
{
	const body = block(selector);
	return Object.fromEntries(
		names.map((name) => [name, body.match(new RegExp(`\\s${name}:\\s*([^;]+);`))?.[1] ?? null]),
	);
}

const GIT_STATES = ["opened", "draft", "merged", "closed", "conflicting", "queued"] as const;

describe("dark palette", () =>
{
	it("uses upstream's v2 near-black surfaces and neutral ink", () =>
	{
		expect(
			tokens(".dark", [
				"--upstream-page",
				"--upstream-surface-0",
				"--upstream-surface-1",
				"--upstream-surface-2",
				"--upstream-surface-3",
				"--upstream-surface-popover",
				"--menu-bg",
				"--sb-bg",
				"--sb-hover",
				"--sb-selected",
				"--upstream-text-primary",
				"--upstream-text-muted",
				"--menu-muted",
				"--settings-muted",
				"--upstream-code-ink",
				"--upstream-accent",
				"--upstream-border",
				"--upstream-border-strong",
				"--upstream-fill-primary",
				"--upstream-fill-primary-hover",
				"--upstream-fill-ghost-hover",
			]),
		).toStrictEqual(
			{
				"--upstream-page": "#151515",
				"--upstream-surface-0": "#0b0b0b",
				"--upstream-surface-1": "#151515",
				"--upstream-surface-2": "#1a1a19",
				"--upstream-surface-3": "#20201f",
				"--upstream-surface-popover": "#20201f",
				"--menu-bg": "#20201f",
				"--sb-bg": "#111",
				"--sb-hover": "hsl(0 0% 100% / 0.075)",
				"--sb-selected": "hsl(0 0% 100% / 0.15)",
				"--upstream-text-primary": "#f0efec",
				"--upstream-text-muted": "#898781",
				"--menu-muted": "#898781",
				"--settings-muted": "#898781",
				"--upstream-code-ink": "#ec7e7e",
				"--upstream-accent": "#6aabf1",
				"--upstream-border": "hsl(0 0% 100% / 0.1)",
				"--upstream-border-strong": "hsl(0 0% 100% / 0.2)",
				"--upstream-fill-primary": "#fff",
				"--upstream-fill-primary-hover": "#e0e0e0",
				"--upstream-fill-ghost-hover": "hsl(0 0% 100% / 0.075)",
			},
		);
	});

	it("matches upstream's measured dark shadows, outlines, selection and ink (wave 90), leaving light alone", () =>
	{
		const names = [
			"--composer-shadow-idle",
			"--card-outline",
			"--menu-shadow",
			"--sb-selected",
			"--sb-session-selected",
			"--upstream-on-primary",
			"--upstream-text-secondary",
		];

		expect(
			{
				light: tokens(":root", names),
				dark: tokens(".dark", names),
			},
		).toStrictEqual(
			{
				light:
				{
					"--composer-shadow-idle": "0 4px 20px rgb(0 0 0 / 0.035), 0 0 0 1px rgb(11 11 11 / 0.1)",
					"--card-outline": "rgb(11 11 11 / 0.1)",
					"--menu-shadow":
						"0 0 0 1px rgb(11 11 11 / 0.1), 0 8px 24px rgba(0, 0, 0, 0.12), 0 2px 6px rgba(0, 0, 0, 0.08)",
					"--sb-selected": "var(--upstream-fill-ghost-selected)",
					"--sb-session-selected": "var(--sb-selected)",
					"--upstream-on-primary": "hsl(0 0% 100%)",
					"--upstream-text-secondary": "rgb(82 81 78)",
				},
				dark:
				{
					"--composer-shadow-idle": "0 4px 20px rgb(0 0 0 / 0.035), inset 0 0 0 1px rgb(255 255 255 / 0.1)",
					"--card-outline": "hsl(0 0% 100% / 0.1)",
					"--menu-shadow":
						"inset 0 0 0 1px hsl(0 0% 100% / 0.1), 0 8px 24px rgba(0, 0, 0, 0.32), 0 2px 6px rgba(0, 0, 0, 0.2)",
					"--sb-selected": "hsl(0 0% 100% / 0.15)",
					"--sb-session-selected": "hsl(0 0% 100% / 0.075)",
					"--upstream-on-primary": "#0b0b0b",
					"--upstream-text-secondary": "#c3c2b7",
				},
			},
		);
	});

	it("defines upstream's fill-accent as #257de0 in both modes", () =>
	{
		expect(
			{
				theme: tokens("@theme inline", ["--color-fill-accent"]),
				light: tokens(":root", ["--upstream-fill-accent"]),
				dark: tokens(".dark", ["--upstream-fill-accent"]),
			},
		).toStrictEqual(
			{
				theme:
				{
					"--color-fill-accent": "var(--upstream-fill-accent)",
				},
				light:
				{
					"--upstream-fill-accent": "#257de0",
				},
				dark:
				{
					"--upstream-fill-accent": "#257de0",
				},
			},
		);
	});

	it("defines upstream's fill-brand as #ba5b3c in both modes", () =>
	{
		expect(
			{
				theme: tokens("@theme inline", ["--color-fill-brand"]),
				light: tokens(":root", ["--upstream-fill-brand"]),
				dark: tokens(".dark", ["--upstream-fill-brand"]),
			},
		).toStrictEqual(
			{
				theme:
				{
					"--color-fill-brand": "var(--upstream-fill-brand)",
				},
				light:
				{
					"--upstream-fill-brand": "#ba5b3c",
				},
				dark:
				{
					"--upstream-fill-brand": "#ba5b3c",
				},
			},
		);
	});

	it("rings upstream's question receipt outside its edge, as epitaxy-card-outline does", () =>
	{
		expect(
			/\.card-ring\s*\{\s*background-color: transparent;\s*box-shadow: 0 0 0 1px var\(--card-outline\);/.test(
				styles,
			),
		).toBe(true);
	});

	it("keeps the surface-1 background on a ringed card that asks for it, like upstream's start card", () =>
	{
		expect(/\.card-ring\.bg-surface-1\s*\{\s*background-color: var\(--color-surface-1\);\s*\}/.test(styles)).toBe(
			true,
		);
	});

	it("draws upstream's epitaxy-card-outline-layer ring inside the card on ::after, with no shadow on the card", () =>
	{
		const layerStart = ruleStart(styles, ".card-outline-layer");
		const afterStart = ruleStart(styles, ".card-outline-layer::after");
		const layer = styles.slice(layerStart, afterStart);
		const rule = styles.slice(afterStart, styles.indexOf("\n\t}", afterStart));
		const declares = (body: string, declaration: string) =>
			body.split("\n").some((line) => line.trim() === declaration);

		expect(
			{
				layerShadow: layer.includes("box-shadow"),
				layerPosition: declares(layer, "position: relative;"),
				ring: rule
					.replaceAll(/\s+/g, " ")
					.includes(
						"box-shadow: inset 0 0 0 1px var(--color-border), inset 0 0 0 1px var(--epitaxy-transcript-surface, var(--color-surface-1));",
					),
				inset: declares(rule, "inset: 0;"),
				radius: declares(rule, "border-radius: inherit;"),
				passThrough: declares(rule, "pointer-events: none;"),
				forcedColors: styles
					.slice(afterStart)
					.replaceAll(/\s+/g, " ")
					.includes(
						"@media (forced-colors: active) { .card-outline-layer::after { box-sizing: border-box; border: 1px solid canvastext; } }",
					),
			},
		).toStrictEqual(
			{
				layerShadow: false,
				layerPosition: true,
				ring: true,
				inset: true,
				radius: true,
				passThrough: true,
				forcedColors: true,
			},
		);
	});

	it("routes the git status colors through themed tokens with upstream's dark values", () =>
	{
		const names = GIT_STATES.map((state) => `--git-${state}`);

		expect(
			{
				theme: tokens(
					"@theme inline",
					GIT_STATES.map((state) => `--color-git-${state}`),
				),
				light: tokens(":root", names),
				dark: tokens(".dark", names),
			},
		).toStrictEqual(
			{
				theme:
				{
					"--color-git-opened": "var(--git-opened)",
					"--color-git-draft": "var(--git-draft)",
					"--color-git-merged": "var(--git-merged)",
					"--color-git-closed": "var(--git-closed)",
					"--color-git-conflicting": "var(--git-conflicting)",
					"--color-git-queued": "var(--git-queued)",
				},
				light:
				{
					"--git-opened": "#1e9e3c",
					"--git-draft": "#737373",
					"--git-merged": "#8e6bd9",
					"--git-closed": "#ff3a30",
					"--git-conflicting": "#c5621b",
					"--git-queued": "#98801f",
				},
				dark:
				{
					"--git-opened": "#32d74b",
					"--git-draft": "#a6a6a6",
					"--git-merged": "#b796ff",
					"--git-closed": "#ff6159",
					"--git-conflicting": "#fa832e",
					"--git-queued": "#ffd014",
				},
			},
		);
	});

	it("defines upstream's --cds-black once, in light, for the palette list's scroll shadow", () =>
	{
		expect(
			{
				light: tokens(":root", ["--cds-black"]),
				dark: tokens(".dark", ["--cds-black"]),
			},
		).toStrictEqual(
			{
				light:
				{
					"--cds-black": "#000",
				},
				dark:
				{
					"--cds-black": null,
				},
			},
		);
	});
});
