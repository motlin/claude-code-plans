import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";
import {loadDesignSystem} from "./helpers/tailwind-design-system";
import {ruleStart} from "./css-rule";
import {PALETTE_SESSION_ICON_NOTCH_CLASS} from "../src/components/command-palette";
import {SLOT_ICON_CLASS} from "../src/components/ui/pulse";

const styles = readFileSync("src/styles/globals.css", "utf8");

function rootBlock(): string
{
	const start = ruleStart(styles, "\n:root");
	return styles.slice(start, styles.indexOf("\n}", start));
}

function token(source: string, name: string): string | null
{
	return source.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"))?.[1] ?? null;
}

/** Upstream's --cds-solid-* inks (--cds-gray-900/600/400 light, 50/200 dark), which every Pulse's text remaps read. */
function solidInks()
{
	const block = (selector: string) =>
	{
		const start = ruleStart(styles, `\n${selector}`);
		return styles.slice(start, styles.indexOf("\n}", start));
	};
	const inks = (source: string) => (
	{
		primary: token(source, "--cds-solid-primary"),
		secondary: token(source, "--cds-solid-secondary"),
		muted: token(source, "--cds-solid-muted"),
	});
	return {
		light: inks(block(":root")),
		dark: inks(block(".dark")),
		fizzyLeftovers: styles.includes("--cds-fizzy-lake-color-solid-"),
	};
}

async function compile(candidate: string): Promise<string>
{
	const [rule] = (await loadDesignSystem()).candidatesToCss([candidate]);
	return (rule ?? "").replaceAll(/\s+/g, " ").trim();
}

/** Each candidate of a real class constant compiled to CSS, its escaped class selector shown as `&`. */
async function compileClass(className: string): Promise<string[]>
{
	const designSystem = await loadDesignSystem();
	return className.split(" ").map((candidate) =>
	{
		const [rule] = designSystem.candidatesToCss([candidate]);
		return (rule ?? "")
			.replaceAll(/\s+/g, " ")
			.trim()
			.replace(/\.(?:\\.|[\w-])+/, "&");
	});
}

describe("Pulse / indicator slot CSS", () =>
{
	it("aliases upstream's --cds-* names the Pulse reads onto the local upstream tokens", () =>
	{
		const root = rootBlock();
		expect(
			Object.fromEntries(
				[
					"--cds-page-bg",
					"--cds-fill-accent",
					"--cds-fill-warning",
					"--cds-fill-success",
					"--cds-fill-danger",
					"--cds-fill-brand",
					"--cds-text-muted",
				].map((name) => [name, token(root, name)]),
			),
		).toStrictEqual(
			{
				"--cds-page-bg": "var(--upstream-page)",
				"--cds-fill-accent": "var(--upstream-fill-accent)",
				"--cds-fill-warning": "var(--upstream-fill-warning)",
				"--cds-fill-success": "var(--upstream-fill-success)",
				"--cds-fill-danger": "var(--upstream-fill-danger)",
				"--cds-fill-brand": "var(--upstream-fill-brand)",
				"--cds-text-muted": "var(--upstream-text-muted)",
			},
		);
	});

	it("drops the hand-tuned #fab219 awaiting dot for upstream's --cds-fill-warning", () =>
	{
		expect(
			{
				awaiting: styles.includes("--status-dot-awaiting"),
				awaitingRule: styles.includes('.status-dot[data-kind="awaiting"]'),
				readyRule: styles.includes('.status-dot[data-kind="ready"]'),
			},
		).toStrictEqual(
			{
				awaiting: false,
				awaitingRule: false,
				readyRule: false,
			},
		);
	});

	it("blinks the running Pulse with upstream's df-tab-dot-running and stops it under reduced motion", async () =>
	{
		expect(
			{
				rule: styles.includes(
					".df-tab-dot-running\n{\n\tanimation: dframe-dot-blink 1.2s ease-in-out infinite;\n}",
				),
				keyframes: styles.includes(
					"@keyframes dframe-dot-blink\n{\n\t0%,\n\t100%\n\t{\n\t\topacity: 0.3;\n\t}\n\t50%\n\t{\n\t\topacity: 1;\n\t}\n}",
				),
				osReducedMotion: styles.includes("@media (prefers-reduced-motion: reduce)\n{\n\t.df-tab-dot-running,"),
				legacyRule: styles.includes('.status-dot[data-kind="running"]'),
				solid: solidInks(),
				remap: await compile("[--cds-text-muted:var(--cds-solid-muted)]"),
			},
		).toStrictEqual(
			{
				rule: true,
				keyframes: true,
				osReducedMotion: true,
				legacyRule: false,
				solid:
				{
					light:
					{
						primary: "#0b0b0b",
						secondary: "#515151",
						muted: "#878787",
					},
					dark:
					{
						primary: "#efefef",
						secondary: "#c2c2c2",
						muted: null,
					},
					fizzyLeftovers: false,
				},
				remap: ".\\[--cds-text-muted\\:var\\(--cds-solid-muted\\)\\] { --cds-text-muted: var(--cds-solid-muted); }",
			},
		);
	});

	it("animates only under motion-safe: (which honours data-reduce-motion)", async () =>
	{
		expect(await compile("motion-safe:animate-pulse")).toBe(
			'@media (prefers-reduced-motion: no-preference) { .motion-safe\\:animate-pulse:not(:where([data-reduce-motion="true"], [data-reduce-motion="true"] *)) { animation: var(--animate-pulse); } }',
		);
	});

	it("notches the IndicatorSlot icon only when the indicator holds a Pulse, outside forced colors, mirrored in RTL", async () =>
	{
		expect(await compileClass(SLOT_ICON_CLASS)).toStrictEqual([
			"& { grid-column-start: 1; }",
			"& { grid-row-start: 1; }",
			"& { --btn-dot-r: calc(0.1875rem * var(--cds-rem-scale,1)); }",
			"& { --btn-dot-x: calc(100% - var(--btn-dot-r) + 1px); }",
			"&:dir(rtl) { --btn-dot-x: calc(var(--btn-dot-r) - 1px); }",
			"@media not (forced-colors: active) { &:has( ~ [data-cds-part=indicator] > [data-cds=Pulse]) { mask-image: radial-gradient(circle at var(--btn-dot-x) calc(var(--btn-dot-r) - 1px),transparent calc(var(--btn-dot-r) + 1px),black calc(var(--btn-dot-r) + 1.5px)); } }",
		]);
	});

	it("notches the palette's marked session icon under its mark Pulse, mirrored in RTL", async () =>
	{
		expect(await compileClass(PALETTE_SESSION_ICON_NOTCH_CLASS)).toStrictEqual([
			"& { display: block; }",
			"& { --dot-r: calc(0.1875rem * var(--cds-rem-scale,1)); }",
			"& { mask-image: radial-gradient(circle at calc(100% - var(--dot-r) + 1px) calc(var(--dot-r) - 1px),transparent calc(var(--dot-r) + 1px),black calc(var(--dot-r) + 1.5px)); }",
			"&:where(:root[dir=rtl] :dir(rtl)) { mask-image: radial-gradient(circle at calc(var(--dot-r) - 1px) calc(var(--dot-r) - 1px),transparent calc(var(--dot-r) + 1px),black calc(var(--dot-r) + 1.5px)); }",
		]);
	});
});
