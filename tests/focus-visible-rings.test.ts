import {readdirSync, readFileSync, statSync} from "node:fs";
import {join} from "node:path";
import {describe, expect, it} from "vite-plus/test";
import {AUTO_BUBBLE_CLASS, USER_BUBBLE_CLASS} from "../src/components/user-bubble";
import {blockEnd, ruleStart, withoutComments} from "./css-rule";

function sources(dir: string): string[]
{
	return readdirSync(dir).flatMap((name) =>
	{
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return sources(path);
		return /\.tsx?$/.test(name) ? [path] : [];
	});
}

describe("focus rings", () =>
{
	it("rings rows and buttons only on keyboard focus, as upstream's focus-visible rings do", () =>
	{
		const offenders = sources("src").filter((path) =>
			/(?<![\w-])focus:ring-focus\b/.test(readFileSync(path, "utf8")),
		);

		expect(
			{
				offenders,
				fileResult: readFileSync("src/components/file-search-results.tsx", "utf8").includes(
					"hover:bg-fill-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus",
				),
			},
		).toStrictEqual(
			{
				offenders: [],
				fileResult: true,
			},
		);
	});
});

const SHADOW_FOCUS = "hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";
const INSET_FOCUS =
	"hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-[inset_0_0_0_1px_var(--upstream-fill-accent),inset_0_0_6px_1px_color-mix(in_srgb,var(--upstream-fill-accent)_20%,transparent)]";
// Upstream's sidebar ring constant (`ee`) draws in --cds-fill-accent (#257de0), not --accent-100.
const ROW_FOCUS =
	"hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-[inset_0_0_0_1px_var(--upstream-fill-accent),0_0_6px_0_color-mix(in_srgb,var(--upstream-fill-accent)_20%,transparent)]";

describe("hand-rolled focus rings", () =>
{
	it("draws every keyboard ring with upstream's shadow-focus instead of hand-rolled outlines and rings", () =>
	{
		const banned =
			/focus-visible:(?:shadow-\[0_0_0_2px_var\(--(?:color-)?accent-100\)\]|ring-[12](?![\w/[-])|ring-accent-100|ring-\[var\(--accent-100\)\]|outline-2|outline-offset-2|outline-accent-100|ring-inset)/;
		// Upstream's approval card root draws its own 1px fill-accent outline, offset 2px.
		const approvalCardRoot =
			"focus-visible:outline-1 focus-visible:outline-fill-accent focus-visible:outline-offset-2";
		// Upstream's screenshot thumbnails (shared-13 `Q8`) draw a 2px fill-accent ring, measured rgb(42,120,214).
		const screenshotThumb = "focus-visible:ring-2 focus-visible:ring-fill-accent";
		// Upstream's overflowing workspace folder region (c2d1aeb56) draws an inset 2px fill-accent ring, verified live.
		const workspaceRegion = "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent";
		// Upstream's image viewer picture (shared-25 `Tl`) draws a 2px white 70% ring over the dark backdrop, verified live.
		const viewerPicture = "focus-visible:ring-2 focus-visible:ring-white/70";
		const offenders = sources("src").filter((path) =>
			banned.test(
				readFileSync(path, "utf8")
					.replaceAll(approvalCardRoot, "")
					.replaceAll(workspaceRegion, "")
					.replaceAll(screenshotThumb, "")
					.replaceAll(viewerPicture, ""),
			),
		);
		expect(offenders).toStrictEqual([]);
	});

	it("hides focus outlines with outline-hidden so forced-colors mode keeps a transparent ring", () =>
	{
		const offenders = sources("src").filter((path) =>
			readFileSync(path, "utf8").includes("focus-visible:outline-none"),
		);
		expect(offenders).toStrictEqual([]);
	});

	it("gives the overlapping feature controls upstream's ring recipes", () =>
	{
		const has = (path: string, needle: string) => readFileSync(path, "utf8").includes(needle);
		expect(
			{
				titlebar: has(
					"src/components/session-titlebar.tsx",
					`text-primary select-none hover:bg-fill-ghost-hover ${SHADOW_FOCUS}`,
				),
				chevron: has(
					"src/components/session-titlebar.tsx",
					`"} transition-colors hover:bg-fill-ghost-hover ${SHADOW_FOCUS} data-[popup-open]`,
				),
				segmented: has(
					"src/components/settings/segmented-control.tsx",
					`transition-shadow duration-[60ms] hover:text-primary ${SHADOW_FOCUS}`,
				),
				switch: has("src/components/settings/switch.tsx", `data-[disabled]:opacity-40 ${SHADOW_FOCUS}`),
				messageActions: has(
					"src/components/message-actions.tsx",
					`text-plain-secondary outline-none ${SHADOW_FOCUS} transition-colors`,
				),
				customizeView: has(
					"src/components/customize/list-row.tsx",
					`absolute inset-0 rounded-card ${SHADOW_FOCUS}`,
				),
				skillKebab: has(
					"src/components/customize/skill-row-actions.tsx",
					`hover:bg-fill-ghost-hover ${SHADOW_FOCUS}`,
				),
				pluginKebab: has(
					"src/components/customize/plugin-row-actions.tsx",
					`hover:bg-fill-ghost-hover ${SHADOW_FOCUS}`,
				),
				shortcutsScroller: has("src/components/keyboard-shortcuts-dialog.tsx", `px-4 pb-4 ${INSET_FOCUS}`),
				terminalPane: has(
					"src/components/panes/terminal-pane.tsx",
					`rounded-b-[inherit] outline-none ${INSET_FOCUS}`,
				),
				groupLabel: has("src/components/sidebar/session-group-section.tsx", `text-left ${ROW_FOCUS}`),
				sessionRow: has(
					"src/components/sidebar/session-group-section.tsx",
					`\${rowClass} text-secondary ${ROW_FOCUS} data-[selected=focused]:text-primary`,
				),
				overflowRow: has(
					"src/components/sidebar/session-group-section.tsx",
					`\${ROW_CLASS} text-ink-muted ${ROW_FOCUS} hover:bg-[var(--sb-hover)]`,
				),
				turnStatusRow: has(
					"src/components/turn-status-row-geometry.ts",
					"focus-visible:before:[box-shadow:inset_0_0_0_1px_var(--cds-fill-accent)]",
				),
				// The ring ends pad-xs past the focused row's chevron, as upstream's stretched toggle `::before` does.
				turnStatusRingInset: has(
					"src/components/turn-status-row-geometry.ts",
					"supports-[anchor-name:--a]:focus-visible:before:[inset-inline-end:max(0px,anchor(--cds-row-control_end,0px)_-_var(--cds-pad-xs))]",
				),
				turnStatusChevronAnchor: has(
					"src/components/turn-status-row-geometry.ts",
					"in-focus-visible:[anchor-name:--cds-row-control]",
				),
				toolCallRowChevron: has(
					"src/components/session-chat.tsx",
					"shrink-0 -ms-1 ${ink} ${TURN_STATUS_ROW_CHEVRON_ANCHOR}",
				),
				// The outer ring + glow recipe must not come back on a TurnStatus row.
				oldTurnStatusRing: sources("src/components").filter((path) =>
					readFileSync(path, "utf8")
						.split("\n")
						.some(
							(line) =>
								/group\/(?:tool|step)\b/.test(line) &&
								line.includes("focus-visible:ring-focus rounded-r3"),
						),
				),
			},
		).toStrictEqual(
			{
				titlebar: true,
				chevron: true,
				segmented: true,
				switch: true,
				messageActions: true,
				customizeView: true,
				skillKebab: true,
				pluginKebab: true,
				shortcutsScroller: true,
				terminalPane: true,
				groupLabel: true,
				sessionRow: true,
				overflowRow: true,
				turnStatusRow: true,
				turnStatusRingInset: true,
				turnStatusChevronAnchor: true,
				toolCallRowChevron: true,
				oldTurnStatusRing: [],
			},
		);
	});
});

describe("sidebar nav row focus ring", () =>
{
	/* Upstream's nav rows (`Xx` variant nav, 2026-11-01) also tint keyboard focus with the hover background; the account trigger doesn't. */
	it("rings nav rows and the account trigger with upstream's inset row ring, tinting only the nav rows with the hover background", () =>
	{
		const css = readFileSync("src/styles/globals.css", "utf8");
		const has = (path: string, needle: string) => readFileSync(path, "utf8").includes(needle);
		expect(
			{
				cssBackgroundRule: /\.df-nav-row:focus-visible\s*\{/.test(css),
				navLink: has("src/components/sidebar/Sidebar.tsx", `rounded-[var(--sb-radius)] ${ROW_FOCUS}"`),
				newRow: has(
					"src/components/sidebar/new-session-row.tsx",
					`rounded-[var(--sb-radius)] flex-1 ${ROW_FOCUS} `,
				),
				moreRow: has("src/components/sidebar/more-menu.tsx", `rounded-[var(--sb-radius)] flex-1 ${ROW_FOCUS} `),
				fallbackRow: has(
					"src/components/app-shell-fallback.tsx",
					`rounded-[var(--sb-radius)] flex-1 ${ROW_FOCUS}"`,
				),
				accountMenu: has(
					"src/components/sidebar/account-menu.tsx",
					`ps-0.5 pe-3 align-top text-left ${ROW_FOCUS}"`,
				),
				accountMenuBackground: has("src/components/sidebar/account-menu.tsx", "focus-visible:bg-"),
				accent100Rings: sources("src").filter((path) =>
					readFileSync(path, "utf8").includes(
						"focus-visible:shadow-[inset_0_0_0_1px_var(--color-accent-100)",
					),
				),
			},
		).toStrictEqual(
			{
				cssBackgroundRule: true,
				navLink: true,
				newRow: true,
				moreRow: true,
				fallbackRow: true,
				accountMenu: true,
				accountMenuBackground: false,
				accent100Rings: [],
			},
		);
	});
});

describe("upstream base focus ring", () =>
{
	const css = readFileSync("src/styles/globals.css", "utf8");

	it("keeps hide-focus-ring as a pure opt-out marker with no rules of its own", () =>
	{
		expect(/\.hide-focus-ring\s*[{,]/.test(css)).toBe(false);
	});

	it("rings bare links, buttons and fields on focus-visible unless they opt out", () =>
	{
		const base = css.slice(ruleStart(css, "@layer base"));
		const match = base.match(
			/(a:not\(\[role="menuitem"\]\):not\(\.hide-focus-ring\):focus-visible,\s*button:not\(\[role="menuitem"\]\):not\(\.hide-focus-ring\):focus-visible,\s*input:not\(\.hide-focus-ring\):not\(\.cds-input\):focus-visible,\s*textarea:not\(\.hide-focus-ring\):not\(\.cds-input\):focus-visible,\s*\.can-focus:focus-visible,\s*\.can-focus-within:focus-within)\s*\{([^}]*)\}/,
		);
		expect(
			match?.[2]
				?.split(";")
				.map((d) => d.trim())
				.filter(Boolean),
		).toStrictEqual([
			"outline: 2px solid var(--focus-outline-color)",
			"outline-offset: 2px",
			"transition: outline 0.2s !important",
		]);
	});

	it("points the cursor at buttons and interactive roles, as upstream's cds base rule does", () =>
	{
		// The formatter breaks the long selector list over lines, so match it with whitespace collapsed.
		const base = css
			.slice(ruleStart(css, "@layer base"))
			.replace(/\(\s+/g, "(")
			.replace(/,\s+/g, ", ")
			.replace(/\s+\)/g, ")");
		const selector =
			':where(button, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"])';
		const start = ruleStart(base, selector);
		expect(
			start === -1
				? undefined
				: withoutComments(base.slice(base.indexOf("{", start) + 1, blockEnd(base, start))).trim(),
		).toBe("cursor: pointer;");
	});

	it("colours the base ring with upstream --accent-100 in light and dark", () =>
	{
		expect([...css.matchAll(/--focus-outline-color:\s*([^;]+);/g)].map((m) => m[1])).toStrictEqual([
			"hsl(212.824 70.8333% 47.0588%)",
			"hsl(211.154 81.25% 62.3529%)",
		]);
	});

	it("rests links, buttons and fields on a transparent accent outline so the ring fades in at constant width and offset", () =>
	{
		const base = css.slice(ruleStart(css, "@layer base"));
		const declarations = (body: string | undefined) =>
			body
				?.split(";")
				.map((d) => d.trim())
				.filter(Boolean);
		const restingMatch = base.match(/\n\t\.can-focus,\s*a,\s*button,\s*input,\s*textarea\s*\{([^}]*)\}/);
		const resting = restingMatch?.[1];
		const noneSelector =
			/\.can-focus:not\(:where\(input, textarea, :focus-visible\)\),\s*a:not\(:where\(:focus-visible\)\),\s*button:not\(:where\(:focus-visible\)\)\s*\{([^}]*)\}/g;
		// The forced-colors block that follows the resting rule in the same layer, not an earlier component's.
		const forced =
			base.slice(restingMatch?.index ?? 0).match(/@media \(forced-colors: active\)\s*\{([\s\S]*?)\n\t\}/)?.[1] ??
			"";
		expect(
			{
				resting: declarations(resting),
				none: [...base.matchAll(noneSelector)].map((m) => declarations(m[1])),
				forced: [...forced.matchAll(noneSelector)].length,
			},
		).toStrictEqual(
			{
				resting: ["outline: 2px solid hsl(from var(--focus-outline-color) h s l / 0%)", "outline-offset: 2px"],
				none: [["outline-style: none"], ["outline-style: none"]],
				forced: 1,
			},
		);
	});

	it("draws ring-focus as upstream's shadow-focus box-shadow", () =>
	{
		const body = css.match(/@utility ring-focus\s*\{([^}]*)\}/)?.[1];
		expect(
			body
				?.split(";")
				.map((d) => d.trim())
				.filter(Boolean),
		).toStrictEqual(["box-shadow: var(--focus-shadow)", "outline-style: none"]);
	});
});

describe("upstream focus shadow tokens", () =>
{
	const css = readFileSync("src/styles/globals.css", "utf8");
	const values = (name: string) =>
		[...css.matchAll(new RegExp(`${name}:\\s*([^;]+);`, "g"))].map((m) => m[1]?.replace(/\s+/g, " "));

	it("defines --focus-shadow and --focus-shadow-danger as upstream's inner ground ring over the --ring halves, in light and dark", () =>
	{
		expect(
			{
				focus: values("--focus-shadow"),
				ring: values("--focus-shadow-ring"),
				danger: values("--focus-shadow-danger"),
				dangerRing: values("--focus-shadow-danger-ring"),
				utility: values("--shadow-focus-danger"),
			},
		).toStrictEqual(
			{
				focus: [
					"inset 0 0 0 1px var(--upstream-page), var(--focus-shadow-ring)",
					"inset 0 0 0 1px var(--upstream-page), var(--focus-shadow-ring)",
					// The field-fill utility's ring-less light override.
					"var(--field-fill-focus-shadow)",
					// Upstream .ground-next: inside a tinted surface the inset ring takes that surface's ground.
					"inset 0 0 0 1px var(--ground), var(--focus-shadow-ring)",
				],
				ring: [
					"0 0 0 1px #257de0, 0 0 6px 1px color-mix(in srgb, #257de0 12%, transparent)",
					"0 0 0 1px #257de0, 0 0 6px 1px rgb(23 87 172 / 0.6)",
				],
				danger: [
					"inset 0 0 0 1px var(--upstream-page), var(--focus-shadow-danger-ring)",
					"inset 0 0 0 1px var(--upstream-page), var(--focus-shadow-danger-ring)",
					"var(--field-fill-focus-shadow-danger)",
					"inset 0 0 0 1px var(--ground), var(--focus-shadow-danger-ring)",
				],
				dangerRing: [
					"0 0 0 1px #dc3c3d, 0 0 6px 1px color-mix(in srgb, #dc3c3d 12%, transparent)",
					"0 0 0 1px #dc3c3d, 0 0 6px 1px rgb(164 37 40 / 0.6)",
				],
				utility: ["var(--focus-shadow-danger)"],
			},
		);
	});

	it("insets the ring in each tinted bubble's own ground: the page mixed with its 5% user or 8% auto fill", () =>
	{
		const flat = css.replace(/\s+/g, " ");
		const body = (selector: string) =>
		{
			const start = ruleStart(flat, selector);
			return start === -1
				? null
				: withoutComments(flat.slice(flat.indexOf("{", start) + 1, blockEnd(flat, start)))
						.split(";")
						.map((d) => d.trim())
						.filter(Boolean);
		};
		expect(
			{
				over: body("@utility ground-over"),
				next: body("@utility ground-next"),
				userFill: body("@utility ground-fill-user-msg"),
				autoFill: body("@utility ground-fill-auto-msg"),
				userMix: values("--user-msg-bg--mix"),
				autoMix: values("--auto-msg-bg--mix"),
				userBg: values("--user-msg-bg"),
				autoBg: values("--auto-msg-bg"),
				userBubble: USER_BUBBLE_CLASS.split(" ").filter((c) => c.includes("ground")),
				autoBubble: AUTO_BUBBLE_CLASS.split(" ").filter((c) => c.includes("ground")),
			},
		).toStrictEqual(
			{
				over: ["--ground-next: color-mix(in srgb, var(--ground, var(--upstream-page)), var(--ground-fill))"],
				next: [
					"--ground: var(--ground-next, var(--upstream-page))",
					"--focus-shadow: inset 0 0 0 1px var(--ground), var(--focus-shadow-ring)",
					"--focus-shadow-danger: inset 0 0 0 1px var(--ground), var(--focus-shadow-danger-ring)",
				],
				userFill: ["--ground-fill: var(--user-msg-bg--mix)"],
				autoFill: ["--ground-fill: var(--auto-msg-bg--mix)"],
				// The mix halves of the bubble fills below: alpha-1's 5% ink, and the automated rows' 8% gray / white.
				userMix: ["#0b0b0b 5%", "#fff 5%"],
				autoMix: ["hsl(0 0% 50%) 8%", "#fff 8%"],
				userBg: ["var(--upstream-alpha-1)", "var(--upstream-alpha-1)"],
				autoBg: ["hsl(0 0% 50% / 0.08)", "hsl(0 0% 100% / 0.08)"],
				userBubble: ["ground-over", "ground-fill-user-msg", "*:ground-next"],
				autoBubble: ["ground-over", "ground-fill-auto-msg", "*:ground-next"],
			},
		);
	});
});

describe("upstream field-fill paint", () =>
{
	const css = readFileSync("src/styles/globals.css", "utf8");
	const values = (name: string) =>
		[...css.matchAll(new RegExp(`${name}:\\s*([^;]+);`, "g"))].map((m) => m[1]?.replace(/\s+/g, " "));
	// The formatter wraps long selectors inside :not( … ), so match on whitespace-collapsed CSS.
	const flat = css.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\s+/g, " ");
	const body = (selector: string) =>
	{
		const start = ruleStart(flat, selector);
		const open = flat.indexOf("{", start + selector.length);
		return start === -1
			? null
			: withoutComments(flat.slice(open + 1, blockEnd(flat, open)))
					.split(";")
					.map((d) => d.replace(/\s+/g, " ").trim())
					.filter(Boolean);
	};

	it("fills cds fields with 5% ink, a transparent edge and a ring-less light focus, and darkens the fill on hover", () =>
	{
		expect(
			{
				fill: body(
					"@utility field-fill { &.bg-fill-field:is(.shadow-field-ring, .shadow-field-invalid, .shadow-focus, .shadow-focus-danger)",
				),
				hover: body(
					'@utility field-fill-hover { @media (hover: hover) { &.bg-fill-field.shadow-field-ring:hover:not(:focus-visible):not(:has(:focus-visible)):not([data-invalid]):not([aria-invalid~="true"]):not([data-disabled]):not(:disabled):not([aria-haspopup][aria-expanded~="true"]):not(:has(> [aria-haspopup][aria-expanded~="true"])):not(:not([data-cds~="TextInput"]):not([data-cds~="NumberInput"]):has(> * > [aria-haspopup][aria-expanded~="true"]))',
				),
				alpha1: values("--upstream-alpha-1"),
				hoverFill: values("--field-fill-hover"),
				edge: values("--field-edge"),
				edgeHover: values("--field-edge-hover"),
				focus: values("--field-fill-focus-shadow"),
				danger: values("--field-fill-focus-shadow-danger"),
			},
		).toStrictEqual(
			{
				fill: [
					"--upstream-fill-field: var(--upstream-alpha-1)",
					"--field-ring-shadow: inset 0 0 0 1px var(--field-edge)",
					"--field-hover-shadow: inset 0 0 0 1px var(--field-edge-hover)",
					"--focus-shadow: var(--field-fill-focus-shadow)",
					"--focus-shadow-danger: var(--field-fill-focus-shadow-danger)",
				],
				hover: ["--upstream-fill-field: var(--field-fill-hover)"],
				alpha1: ["rgb(11 11 11 / 0.05)", "rgb(255 255 255 / 0.05)"],
				hoverFill: ["#00000013", "#ffffff13"],
				// Upstream --cds-field-edge(-hover): transparent, --cds-alpha-5 / -6 under prefers-contrast: more.
				edge: ["transparent", "#0b0b0b80", "#ffffff80"],
				edgeHover: ["transparent", "#0b0b0b99", "#ffffff99"],
				// Upstream --cds-field-focus-light drops the inset page ring; dark sets it to initial, keeping --cds-focus-shadow.
				focus: [
					"0 0 0 1px #257de0, 0 0 6px 1px color-mix(in srgb, #257de0 12%, transparent)",
					"var(--focus-shadow)",
				],
				danger: [
					"0 0 0 1px #dc3c3d, 0 0 6px 1px color-mix(in srgb, #dc3c3d 12%, transparent)",
					"var(--focus-shadow-danger)",
				],
			},
		);
	});
});

describe("upstream cds TextInput tokens", () =>
{
	const css = readFileSync("src/styles/globals.css", "utf8");
	const values = (name: string) => [...css.matchAll(new RegExp(`${name}:\\s*([^;]+);`, "g"))].map((m) => m[1]);

	it("defines the nested control height, the invalid field ring and duration-fast", () =>
	{
		expect(
			{
				nested: values("--cds-h-control-nested"),
				invalid: values("--field-invalid-shadow"),
				invalidUtility: values("--shadow-field-invalid"),
				durationFast:
					/@utility duration-fast\s*\{\s*--tw-duration: 60ms;\s*transition-duration: 60ms;\s*\}/.test(css),
				searchCancel:
					/input\.cds-input::-webkit-search-cancel-button\s*\{\s*-webkit-appearance: none;\s*display: none;\s*\}/.test(
						css,
					),
				// Upstream's `.cds-reset` rules, `.cds-root` being local `:root`, in the base layer.
				cdsReset: [
					...css
						.slice(ruleStart(css, "@layer base"))
						.matchAll(/((?::where\(:root\) \.cds-reset:focus(?:-visible)?,?\s*)+)\{([^}]*)\}/g),
				].map((m) => [m[1]?.replace(/\s+/g, " ").trim(), m[2]?.replace(/\s+/g, " ").trim()]),
			},
		).toStrictEqual(
			{
				// :root is a comfortable context (like --cds-h-control), then [data-density=comfortable] and compact,
				// then every [data-size=xs] subtree's xs nested height (18px comfortable, 16px compact).
				nested: [
					"calc(1.375rem * var(--cds-rem-scale, 1))",
					"calc(1.375rem * var(--cds-rem-scale, 1))",
					"calc(1.125rem * var(--cds-rem-scale, 1))",
					"var(--cds-h-control-nested--xs)",
				],
				invalid: ["inset 0 0 0 1px #dc3c3d", "inset 0 0 0 1px #dc3c3d"],
				invalidUtility: ["var(--field-invalid-shadow)"],
				durationFast: true,
				searchCancel: true,
				cdsReset: [
					[":where(:root) .cds-reset:focus, :where(:root) .cds-reset:focus-visible", "outline: none;"],
					[":where(:root) .cds-reset:focus-visible", "outline-offset: 2px; outline: 2px solid #0000;"],
				],
			},
		);
	});
});
