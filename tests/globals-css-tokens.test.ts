import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {ruleStart} from "./css-rule";

const styles = readFileSync("src/styles/globals.css", "utf8");

function block(selector: string): string
{
	const start = ruleStart(styles, selector);
	if (start === -1) return "";
	return styles.slice(start, styles.indexOf("\n}", start));
}

function tokens(source: string, names: readonly string[]): Record<string, string | null>
{
	return Object.fromEntries(
		names.map((name) => [
			name,
			source.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.replaceAll(/\s+/g, " ") ?? null,
		]),
	);
}

const THEME_TOKENS = [
	"--color-fill-secondary",
	"--color-fill-secondary-hover",
	"--color-fill-secondary-ring",
	"--color-fill-danger",
	"--color-fill-danger-hover",
	"--color-on-danger",
	"--shadow-field-drop",
] as const;

const UPSTREAM_TOKENS = [
	"--upstream-fill-secondary",
	"--upstream-fill-secondary-hover",
	"--upstream-fill-secondary-ring",
	"--upstream-fill-danger",
	"--upstream-fill-danger-hover",
	"--upstream-border-strong",
] as const;

describe("split-button colour tokens (upstream cds SplitDropdownButton)", () =>
{
	it("maps the theme utilities onto the upstream variables", () =>
	{
		expect(tokens(block("@theme inline"), THEME_TOKENS)).toStrictEqual(
			{
				"--color-fill-secondary": "var(--upstream-fill-secondary)",
				"--color-fill-secondary-hover": "var(--upstream-fill-secondary-hover)",
				"--color-fill-secondary-ring": "var(--upstream-fill-secondary-ring)",
				"--color-fill-danger": "var(--upstream-fill-danger)",
				"--color-fill-danger-hover": "var(--upstream-fill-danger-hover)",
				"--color-on-danger": "#fff",
				"--shadow-field-drop": "0 1px 2px rgb(0 0 0 / 0.05)",
			},
		);
	});

	it("defines the light values", () =>
	{
		expect(tokens(block(":root"), UPSTREAM_TOKENS)).toStrictEqual(
			{
				"--upstream-fill-secondary": "#0000000d",
				"--upstream-fill-secondary-hover": "#00000013",
				"--upstream-fill-secondary-ring": "var(--upstream-alpha-2)",
				"--upstream-fill-danger": "#c83839",
				"--upstream-fill-danger-hover": "#b62e30",
				"--upstream-border-strong": "rgb(11 11 11 / 0.2)",
			},
		);
	});

	it("defines the dark values", () =>
	{
		expect(tokens(block(".dark"), UPSTREAM_TOKENS)).toStrictEqual(
			{
				"--upstream-fill-secondary": "#ffffff26",
				"--upstream-fill-secondary-hover": "#ffffff37",
				"--upstream-fill-secondary-ring": "transparent",
				"--upstream-fill-danger": "#dc3c3d",
				"--upstream-fill-danger-hover": "#c83839",
				"--upstream-border-strong": "hsl(0 0% 100% / 0.2)",
			},
		);
	});
});

describe("alpha-3 token (upstream --cds-alpha-3, neutral-900 at 20%)", () =>
{
	it("defines the light and dark values", () =>
	{
		expect(
			{
				light: tokens(block(":root"), ["--upstream-alpha-3"]),
				dark: tokens(block(".dark"), ["--upstream-alpha-3"]),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-alpha-3": "rgb(11 11 11 / 0.2)",
				},
				dark:
				{
					"--upstream-alpha-3": "rgb(255 255 255 / 0.2)",
				},
			},
		);
	});
});

describe("alpha-1 and alpha-2 tokens (upstream --cds-alpha-1/2, neutral-900 at 5% and 10%)", () =>
{
	it("defines the light and dark values", () =>
	{
		expect(
			{
				light: tokens(block(":root"), ["--upstream-alpha-1", "--upstream-alpha-2"]),
				dark: tokens(block(".dark"), ["--upstream-alpha-1", "--upstream-alpha-2"]),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-alpha-1": "rgb(11 11 11 / 0.05)",
					"--upstream-alpha-2": "rgb(11 11 11 / 0.1)",
				},
				dark:
				{
					"--upstream-alpha-1": "rgb(255 255 255 / 0.05)",
					"--upstream-alpha-2": "rgb(255 255 255 / 0.1)",
				},
			},
		);
	});
});

describe("fill-primary tokens (upstream --cds-fill-primary, -hover)", () =>
{
	it("defines the light and dark values", () =>
	{
		const FILL_PRIMARY_TOKENS = ["--upstream-fill-primary", "--upstream-fill-primary-hover"] as const;
		expect(
			{
				light: tokens(block(":root"), FILL_PRIMARY_TOKENS),
				dark: tokens(block(".dark"), FILL_PRIMARY_TOKENS),
			},
		).toStrictEqual(
			{
				light:
				{
					"--upstream-fill-primary": "#191919",
					"--upstream-fill-primary-hover": "#3c3c3c",
				},
				dark:
				{
					"--upstream-fill-primary": "#efefef",
					"--upstream-fill-primary-hover": "#d7d7d7",
				},
			},
		);
	});
});

describe("brand accent tokens (upstream --brand-100 / --oncolor-100)", () =>
{
	const UPSTREAM_BRAND_TOKENS = ["--upstream-brand-100", "--upstream-oncolor-100"] as const;

	it("maps the theme utilities onto the upstream variables", () =>
	{
		expect(tokens(block("@theme inline"), ["--color-brand-100", "--color-oncolor-100"])).toStrictEqual(
			{
				"--color-brand-100": "var(--upstream-brand-100)",
				"--color-oncolor-100": "var(--upstream-oncolor-100)",
			},
		);
	});

	it("defines the light values (hsl 15 54.2% 51.2%)", () =>
	{
		expect(tokens(block(":root"), UPSTREAM_BRAND_TOKENS)).toStrictEqual(
			{
				"--upstream-brand-100": "rgb(198 97 63)",
				"--upstream-oncolor-100": "rgb(255 255 255)",
			},
		);
	});

	it("defines the dark values (hsl 15 63.1% 59.6%)", () =>
	{
		expect(tokens(block(".dark"), UPSTREAM_BRAND_TOKENS)).toStrictEqual(
			{
				"--upstream-brand-100": "rgb(217 119 87)",
				"--upstream-oncolor-100": "rgb(255 255 255)",
			},
		);
	});
});

describe("compose field paint tokens (upstream --cds-fill-field / shadow-panel-sm)", () =>
{
	const UPSTREAM_FIELD_TOKENS = ["--upstream-fill-field", "--upstream-shadow-panel-sm"] as const;

	it("maps the theme utilities onto the upstream variables", () =>
	{
		expect(tokens(block("@theme inline"), ["--color-fill-field", "--shadow-panel-sm-cds"])).toStrictEqual(
			{
				"--color-fill-field": "var(--upstream-fill-field)",
				"--shadow-panel-sm-cds": "var(--upstream-shadow-panel-sm)",
			},
		);
	});

	it("defines the light values (ring-outer 1px of --cds-border, --cds-shadow-sm with 8% shadow colour)", () =>
	{
		expect(tokens(block(":root"), UPSTREAM_FIELD_TOKENS)).toStrictEqual(
			{
				"--upstream-fill-field": "rgb(255 255 255 / 0.5)",
				"--upstream-shadow-panel-sm":
					"inset 0 0 0 0 #00000014, 0 0 0 1px #00000014, 0 1px 2px rgb(11 11 11 / 0.06), 0 2px 8px rgb(11 11 11 / 0.08)",
			},
		);
	});

	it("defines the dark values (ring-inner 1px of --cds-alpha-2, shadow colour #0000003d)", () =>
	{
		expect(tokens(block(".dark"), UPSTREAM_FIELD_TOKENS)).toStrictEqual(
			{
				"--upstream-fill-field": "var(--upstream-alpha-1)",
				"--upstream-shadow-panel-sm":
					"inset 0 0 0 1px #ffffff0a, 0 0 0 0 #ffffff0a, 0 1px 2px rgb(11 11 11 / 0.06), 0 2px 8px rgb(0 0 0 / 0.24)",
			},
		);
	});
});

describe("brand fill tokens (upstream --cds-fill-brand / -hover / -icon-only and --cds-on-brand, the brand Sends)", () =>
{
	it("maps the theme utilities onto the upstream variables", () =>
	{
		expect(
			tokens(block("@theme inline"), [
				"--color-fill-brand",
				"--color-fill-brand-hover",
				"--color-fill-brand-icon-only",
				"--color-on-brand",
			]),
		).toStrictEqual(
			{
				"--color-fill-brand": "var(--upstream-fill-brand)",
				"--color-fill-brand-hover": "var(--upstream-fill-brand-hover)",
				"--color-fill-brand-icon-only": "var(--upstream-fill-brand-icon-only)",
				"--color-on-brand": "var(--upstream-on-brand)",
			},
		);
	});

	it("uses the same clay values in light and dark", () =>
	{
		const names = [
			"--upstream-fill-brand",
			"--upstream-fill-brand-hover",
			"--upstream-fill-brand-icon-only",
			"--upstream-on-brand",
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
					"--upstream-fill-brand": "#ba5b3c",
					"--upstream-fill-brand-hover": "#d97757",
					"--upstream-fill-brand-icon-only": "#c6613f",
					"--upstream-on-brand": "#fff",
				},
				dark:
				{
					"--upstream-fill-brand": "#ba5b3c",
					"--upstream-fill-brand-hover": "#d97757",
					"--upstream-fill-brand-icon-only": "#c6613f",
					"--upstream-on-brand": "#fff",
				},
			},
		);
	});
});

describe("button press squish (upstream .cds-btn-squish)", () =>
{
	it("uses upstream's --cds-btn-spring curve", () =>
	{
		expect(tokens(block(":root"), ["--btn-spring"])).toStrictEqual(
			{
				"--btn-spring":
					"linear( 0, 0.2459, 0.6526, 0.9468, 1.0764, 1.0915, 1.0585, 1.0219, 0.9993, 0.9914, 0.9921, 0.9957, 0.9988, 1.0004, 1 )",
			},
		);
	});

	// The paint list keeps the hover fade (upstream's 60ms paint-span timing) since `transition` replaces `transition-colors`.
	it("scales to .975 in 60ms ease-out while pressed and springs back over .45s", () =>
	{
		expect(block("@utility btn-squish").replaceAll(/\s+/g, " ")).toBe(
			"@utility btn-squish { --btn-squish-paint: background-color 60ms cubic-bezier(0.165, 0.84, 0.44, 1), color 60ms cubic-bezier(0.165, 0.84, 0.44, 1); transform-origin: 50% center; transition: transform 0.45s var(--btn-spring), var(--btn-squish-paint); &:active:not(:disabled) { transform: scale(0.975); transition: transform 60ms ease-out, var(--btn-squish-paint); }",
		);
	});
});

describe("sidebar group band", () =>
{
	it("uses upstream's web band top margin: the comfortable group padding + 4px, less one stack gap (18px)", () =>
	{
		expect(tokens(block(":root"), ["--sb-group-pt-token", "--sb-group-band-mt"])).toStrictEqual(
			{
				"--sb-group-pt-token": "16px",
				"--sb-group-band-mt": "calc(var(--sb-group-pt-token) + 4px - var(--sb-row-stack-gap))",
			},
		);
	});
});

describe("sidebar rail shift (upstream web .dframe-sidebar --df-rail-shift)", () =>
{
	it("defines the 2px shift on every sidebar root", () =>
	{
		expect(tokens(block("[data-code-list]"), ["--sb-rail-shift"])).toStrictEqual(
			{
				"--sb-rail-shift": "2px",
			},
		);
	});
});

const RTL_ROOT_BDI = ':root[dir="rtl"] .df-meta-slots .df-meta-line > bdi:dir(ltr)\n{';

describe("described row meta line (upstream sidebar-row-metadata-line)", () =>
{
	const squash = (source: string) => source.replaceAll(/\s+/g, " ").trim();

	it("makes the slots a size container and caps the place at upstream's min(14ch, 40cqi) with a 12px fade", () =>
	{
		expect(
			{
				slots: squash(block(".df-meta-slots")),
				place: tokens(block(".df-meta-place"), ["--df-place-cap", "max-inline-size", "mask-image", "overflow"]),
				textless: tokens(block(".df-meta-line:not(:has(> bdi)) + .df-meta-place"), ["--df-place-cap"]),
				rtlPlace: tokens(block(".df-meta-place:dir(rtl)"), ["mask-image"]),
			},
		).toStrictEqual(
			{
				slots: ".df-meta-slots { container-type: inline-size;",
				place:
				{
					"--df-place-cap": "min(14ch, 40cqi)",
					"max-inline-size": "calc(var(--df-place-cap) + 12px)",
					"mask-image":
						"linear-gradient(to right, #000 var(--df-place-cap), transparent calc(var(--df-place-cap) + 12px))",
					overflow: "clip",
				},
				textless:
				{
					"--df-place-cap": "min(70cqi, 100cqi - 92px)",
				},
				rtlPlace:
				{
					"mask-image":
						"linear-gradient(to left, #000 var(--df-place-cap), transparent calc(var(--df-place-cap) + 12px))",
				},
			},
		);
	});

	it("clips opposite-direction message text with a fade at its own end", () =>
	{
		expect(
			{
				ltrRoot: tokens(
					block(
						':root:not([dir="rtl"]) .df-meta-slots .df-meta-line > bdi:dir(rtl),\n:root[dir="rtl"] .df-meta-slots .df-meta-line > bdi:dir(ltr)',
					),
					["flex-shrink", "min-inline-size", "padding-inline-end", "overflow", "mask-image"],
				),
				// The RTL-root override is the selector's last, standalone block.
				rtlRoot: tokens(styles.slice(styles.lastIndexOf(RTL_ROOT_BDI)), ["mask-image"]),
			},
		).toStrictEqual(
			{
				ltrRoot:
				{
					"flex-shrink": "1",
					"min-inline-size": "0",
					"padding-inline-end": "12px",
					overflow: "clip",
					"mask-image": "linear-gradient(270deg, #000 calc(100% - 12px), #0000)",
				},
				rtlRoot:
				{
					"mask-image": "linear-gradient(90deg, #000 calc(100% - 12px), #0000)",
				},
			},
		);
	});

	it("pads a described row from the row control, not the described line (phone row 54px)", () =>
	{
		expect(tokens(block(".df-described-row"), ["padding-block"])).toStrictEqual(
			{
				"padding-block":
					"calc( (var(--sb-row-h) - var(--sb-row-ctl)) / 2 + var(--sb-described-tuck) - var(--sb-described-trim) )",
			},
		);
	});

	it("draws no family guide handle, accent hover or touch-only handle rule (the head row's caret folds)", () =>
	{
		expect(
			{
				slot: block(".df-family > .df-family-handle-slot"),
				hot: block(".df-family[data-branch-hot]::before"),
				hoverNone: [...styles.matchAll(/@media \(hover: none\)\s*\{[^@]*?df-family/g)].length,
				treeInkHook: styles.includes("--df-tree-ink"),
			},
		).toStrictEqual(
			{
				slot: "",
				hot: "",
				hoverNone: 0,
				treeInkHook: false,
			},
		);
	});

	it("draws the fork family guide as upstream's L elbow", () =>
	{
		expect(
			{
				elbow: tokens(block(".df-family::after"), [
					"content",
					"pointer-events",
					"position",
					"top",
					"bottom",
					"border-inline-start",
					"border-bottom",
					"border-end-start-radius",
					"width",
					"inset-inline-start",
					"left",
					"background",
					"transition",
				]),
				oldBar: block(".df-family::before"),
				oldDescribedBar: block(".df-family:has(> [data-family-child]:last-child .df-described-row)::before"),
			},
		).toStrictEqual(
			{
				elbow:
				{
					content: '""',
					"pointer-events": "none",
					position: "absolute",
					top: "4px",
					bottom: "calc(var(--sb-row-h) / 2 + var(--sb-family-row-gap, 0px))",
					"border-inline-start": "1px solid var(--upstream-border-strong)",
					"border-bottom": "1px solid var(--upstream-border-strong)",
					"border-end-start-radius": "6px",
					width: "10px",
					"inset-inline-start": "calc(var(--sb-row-px) + var(--sb-iconless-pad) + 4px)",
					left: null,
					background: null,
					transition: null,
				},
				oldBar: "",
				oldDescribedBar: "",
			},
		);
	});

	it("indents a pinned family past its head's icon slot, moves its elbow to match, and keeps only its elbows during a row drag", () =>
	{
		expect(
			{
				indent: tokens(block("[data-pinned-family] .df-family"), ["--sb-row-indent"]),
				elbow: tokens(block("[data-pinned-family] .df-family::after"), ["width", "inset-inline-start"]),
				draggingElbow: tokens(
					block("[data-session-dragging] .df-family:not([data-pinned-family] :where(.df-family))::after"),
					["visibility"],
				),
			},
		).toStrictEqual(
			{
				indent:
				{
					"--sb-row-indent":
						"calc( var(--sb-rail-shift, 0px) + var(--sb-leading-slot) + var(--sb-row-gap) - var(--sb-iconless-pad) )",
				},
				elbow:
				{
					width: "calc(var(--sb-leading-slot) / 2 + var(--sb-row-gap) - 5.5px)",
					"inset-inline-start":
						"calc(var(--sb-row-px) + var(--sb-rail-shift, 0px) + var(--sb-leading-slot) / 2 - 0.5px)",
				},
				draggingElbow:
				{
					visibility: "hidden",
				},
			},
		);
	});

	// sidebar-code-list-attribute: these are upstream's chat/cowork sidebar rules; the local sidebar is code-list only.
	it("copies none of upstream's chat-sidebar-only spacing rules", () =>
	{
		const selectors = [
			...styles.matchAll(
				/^[^\n{}]*(?::not\(\[data-code-list\]\)|\[data-nav-end-spacer\]|\.df-recents-anchor > )[^\n{}]*$/gm,
			),
		].map((match) => match[0].trim());
		expect(selectors).toStrictEqual([]);
	});

	it("ends the fork guide mid-description when the family's last child is described", () =>
	{
		expect(
			tokens(block(".df-family:has(> [data-family-child]:last-of-type .df-described-row)::after"), ["bottom"]),
		).toStrictEqual(
			{
				bottom: "calc( (var(--sb-row-h) - var(--sb-row-ctl)) / 2 + var(--sb-described-tuck) - var(--sb-described-trim) + 2px + 1.5 * (var(--sb-described-line, var(--sb-row-ctl)) - var(--sb-described-tuck)) + var(--sb-family-row-gap, 0px) )",
			},
		);
	});
});

describe("border-0.5 utility (upstream `.border-0\\.5`)", () =>
{
	it("draws a half-pixel border in the current border style", () =>
	{
		expect(tokens(block("@utility border-0.5"), ["border-style", "border-width"])).toStrictEqual(
			{
				"border-style": "var(--tw-border-style)",
				"border-width": "0.5px",
			},
		);
	});
});

describe("transcript typography tokens (upstream .epitaxy-root .epitaxy-transcript-typography)", () =>
{
	it("sizes the turn and item gaps from the 15px / 1.4 chat body inside the transcript, leaving :root at 15px / 10px", () =>
	{
		const transcript = block(".epitaxy-transcript-typography");
		expect(
			{
				declarations: transcript
					.slice(transcript.indexOf("{") + 1)
					.split(";")
					.map((declaration) => declaration.trim().replaceAll(/\s+/g, " "))
					.filter((declaration) => declaration !== ""),
				root: tokens(block(":root"), ["--chat-turn-gap", "--chat-item-gap"]),
			},
		).toStrictEqual(
			{
				declarations: [
					"--chat-body: calc(0.9375rem * var(--cds-rem-scale, 1))",
					"--chat-leading: 1.4",
					"--chat-turn-gap: calc(var(--chat-body) * var(--chat-leading) * 0.75)",
					"--chat-item-gap: calc(var(--chat-body) * var(--chat-leading) * 0.5)",
				],
				root:
				{
					"--chat-turn-gap": "15px",
					"--chat-item-gap": "10px",
				},
			},
		);
	});
});

describe("font-semibold weight (upstream .font-semibold → --cds-font-weight-header)", () =>
{
	it("resolves the semibold theme weight through the header weight", () =>
	{
		expect(
			{
				theme: tokens(block("@theme"), ["--font-weight-semibold"]),
				type: tokens(block(":root"), ["--font-weight-header"]),
			},
		).toStrictEqual(
			{
				theme:
				{
					"--font-weight-semibold": "var(--font-weight-header)",
				},
				type:
				{
					"--font-weight-header": "520",
				},
			},
		);
	});
});

describe("border-line-muted token (upstream --cds-border-line-muted, wash-ink at 10%)", () =>
{
	it("maps the utility onto the upstream variable and defines the light and dark values", () =>
	{
		expect(
			{
				theme: tokens(block("@theme inline"), ["--color-border-line-muted"]),
				light: tokens(block(":root"), ["--upstream-border-line-muted"]),
				dark: tokens(block(".dark"), ["--upstream-border-line-muted"]),
			},
		).toStrictEqual(
			{
				theme:
				{
					"--color-border-line-muted": "var(--upstream-border-line-muted)",
				},
				light:
				{
					"--upstream-border-line-muted": "#0000001a",
				},
				dark:
				{
					"--upstream-border-line-muted": "#ffffff1a",
				},
			},
		);
	});
});

describe("iOS Dynamic Type root font (upstream c6a992d55)", () =>
{
	it("takes the root size from the text-size setting on iOS only, and writes every cds rem token and radius offset through --cds-rem-scale", () =>
	{
		const rule = block("@supports (font: -apple-system-body) and (-webkit-touch-callout: default)");

		expect(
			{
				root: [...rule.matchAll(/^\t\t([\w-]+): ([^;]+);$/gm)].map(([, name, value]) => [name, value]),
				bareTokens: [...styles.matchAll(/(--cds-[\w-]+):\s*-?[\d.]+rem;/g)].map(([, name]) => name),
				bareRadiusOffsets: [
					...styles.matchAll(
						/^\t(--radius-[\w-]+): calc\([^;]*\drem(?! \* var\(--cds-rem-scale, 1\))[^;]*;/gm,
					),
				].map(([, name]) => name),
			},
		).toStrictEqual(
			{
				root: [
					["font", "-apple-system-body"],
					["font-family", "var(--font-sans)"],
					["--cds-rem-scale", "calc(16 / 17)"],
					["line-height", "1.5"],
				],
				bareTokens: [],
				bareRadiusOffsets: [],
			},
		);
	});
});
