import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {ruleStart} from "./css-rule";

const styles = readFileSync("src/styles/globals.css", "utf8");

/** The body of a top-level block (`:root`, `.dark`) of globals.css. */
function block(selector: string): string
{
	const start = ruleStart(styles, `\n${selector}`);
	return styles.slice(start, styles.indexOf("\n}", start));
}

const CHART_TOKENS = [
	"--chart-reference",
	"--chart-muted",
	"--chart-reference-tint",
	"--chart-categorical-1",
	"--chart-categorical-2",
	"--chart-categorical-3",
	"--chart-categorical-4",
	"--chart-categorical-5",
	"--chart-categorical-6",
	"--chart-categorical-7",
	"--chart-categorical-8",
	"--chart-sequential-2",
	"--chart-sequential-3",
	"--chart-sequential-4",
	"--chart-sequential-6",
	"--chart-status-good",
	"--chart-status-warning",
	"--chart-status-serious",
	"--chart-status-critical",
] as const;

/* fizzy-lake status ramp (green-400/yellow-200/orange-300/red-450), the same in both themes. */
const STATUS =
{
	"--chart-status-good": "#0aac23",
	"--chart-status-warning": "#fbb315",
	"--chart-status-serious": "#f18a59",
	"--chart-status-critical": "#dc3c3d",
} as const;

function categorical(hexes: readonly string[]): Record<string, string>
{
	return Object.fromEntries(hexes.map((hex, i) => [`--chart-categorical-${i + 1}`, hex]));
}

/* Light .cds-root (live read 2026-11-23): blue-450, orange-350, aqua-350, yellow-250, magenta-300, green-500,
   violet-500, red-400. */
const LIGHT_CATEGORICAL = categorical([
	"#257de0",
	"#f47230",
	"#00b894",
	"#f2a600",
	"#ee7fac",
	"#008a17",
	"#6a4ce2",
	"#ec4647",
]);

/* Dark .cds-root: blue-400, orange-400, aqua-400, yellow-350, magenta-400, green-400, violet-350, red-350. */
const DARK_CATEGORICAL = categorical([
	"#338ced",
	"#e76624",
	"#00a888",
	"#d28e05",
	"#e24d8b",
	"#0aac23",
	"#9887ef",
	"#eb6263",
]);

/* The /stats heatmap's levels: blue-200/300/400/600, reversed in dark. */
const LIGHT_SEQUENTIAL =
{
	"--chart-sequential-2": "#9dc8f7",
	"--chart-sequential-3": "#6aabf1",
	"--chart-sequential-4": "#338ced",
	"--chart-sequential-6": "#1757ac",
} as const;
const DARK_SEQUENTIAL =
{
	"--chart-sequential-2": "#1757ac",
	"--chart-sequential-3": "#2370cd",
	"--chart-sequential-4": "#338ced",
	"--chart-sequential-6": "#9dc8f7",
} as const;

function tokens(selector: string): Record<string, string | null>
{
	const body = block(selector);
	return Object.fromEntries(
		CHART_TOKENS.map((name) => [name, body.match(new RegExp(`\\s${name}:\\s*([^;]+);`))?.[1] ?? null]),
	);
}

describe("chart tokens", () =>
{
	it("defines upstream's light --cds-chart-* values (categorical read live 2026-11-23)", () =>
	{
		expect(tokens(":root")).toStrictEqual(
			{
				"--chart-reference": "#878787",
				"--chart-muted": "#c2c2c2",
				"--chart-reference-tint": "hsl(from var(--chart-reference) h s l / 15%)",
				...LIGHT_CATEGORICAL,
				...LIGHT_SEQUENTIAL,
				...STATUS,
			},
		);
	});

	it("defines upstream's dark --cds-chart-* values", () =>
	{
		expect(tokens(".dark")).toStrictEqual(
			{
				"--chart-reference": "#959595",
				"--chart-muted": "#5e5e5e",
				"--chart-reference-tint": "hsl(from var(--chart-reference) h s l / 15%)",
				...DARK_CATEGORICAL,
				...DARK_SEQUENTIAL,
				...STATUS,
			},
		);
	});
});
