// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {Scanner} from "@tailwindcss/oxide";
import {cleanup, createEvent, fireEvent, render} from "@testing-library/react";
import {createRef} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {ApprovalActionButton} from "../src/components/approval-action-button";
import {CdsButton} from "../src/components/ui/button";
import
{
	CDS_GHOST_HOVER,
	type CdsButtonVariant,
	cdsButtonClass,
	cdsButtonPaintClass,
} from "../src/components/ui/cds-button";
import {compileAll, loadDesignSystem} from "./helpers/tailwind-design-system";

const STACKS =
	':where([data-cds-fizzy-lake~="color"], [data-cds-fizzy-lake~="color"] *):not(:where([data-cds-theme], [data-cds-theme] *))';

/** The candidates sorted into Tailwind's emitted rule order. */
async function ruleOrder(candidates: readonly string[]): Promise<string[]>
{
	const order = (await loadDesignSystem()).getClassOrder([...candidates]);
	return order
		.toSorted(([, a], [, b]) => (a === null || b === null ? 0 : a < b ? -1 : a > b ? 1 : 0))
		.map(([name]) => name);
}

describe("cdsButtonClass fizzy paints (upstream sT, Ct)", () =>
{
	it("pins only the sm/xxs corner (5px, step 1 or compact sm); xs takes its height, radius and body from the [data-size=xs] scale", () =>
	{
		const radii = (["default", "sm", "xs"] as const).map((size) =>
			cdsButtonClass("ghost", size)
				.split(" ")
				.filter((name) => name.startsWith("[--upstream-radius:")),
		);
		expect(
			{
				radii,
				xs: cdsButtonClass("ghost", "xs"),
			},
		).toStrictEqual(
			{
				radii: [[], ["[--upstream-radius:0.3125rem]"], []],
				xs: cdsButtonClass("ghost"),
			},
		);
	});

	it("spells every class literally, so Tailwind's source scanner finds it without help from the tests", () =>
	{
		const scanner = new Scanner({});
		const scanned = new Set(
			["cds-button.ts", "cds-button-disabled.ts"].flatMap((name) =>
				scanner.scanFiles([
					{
						content: readFileSync(`src/components/ui/${name}`, "utf8"),
						extension: "ts",
					},
				]),
			),
		);
		const unscanned = (["secondary", "ghost", "primary", "danger", "brand"] as const).flatMap((variant) =>
			[
				cdsButtonClass(variant),
				cdsButtonPaintClass(variant, false),
				cdsButtonPaintClass(variant, true),
				cdsButtonPaintClass(variant, true, true),
			]
				.join(" ")
				.split(" ")
				.filter((name) => name !== "" && !scanned.has(name)),
		);
		expect(unscanned).toStrictEqual([]);
	});

	it("hovers a fizzy ghost at the button ghost hover, emitted after the pre-fizzy ghost hover", async () =>
	{
		expect(CDS_GHOST_HOVER).toBe("hover:bg-fill-ghost-hover stacks:hover:bg-fill-button-ghost-hover");
		expect(cdsButtonClass("ghost").split(" ")).toEqual(expect.arrayContaining(CDS_GHOST_HOVER.split(" ")));
		expect(await compileAll(CDS_GHOST_HOVER.split(" "))).toStrictEqual(
			{
				"hover:bg-fill-ghost-hover": String.raw`@media (hover: hover) { .hover\:bg-fill-ghost-hover:hover { background-color: var(--upstream-fill-ghost-hover); } }`,
				"stacks:hover:bg-fill-button-ghost-hover": String.raw`@media (forced-colors: none) { @media (hover: hover) { .stacks\:hover\:bg-fill-button-ghost-hover${STACKS}:hover { background-color: var(--upstream-fill-button-ghost-hover); } } }`,
			},
		);
		expect(await ruleOrder(CDS_GHOST_HOVER.split(" ").toReversed())).toStrictEqual(CDS_GHOST_HOVER.split(" "));
	});

	it("compiles the open, press and primary-layer paints onto the button itself", async () =>
	{
		expect(
			await compileAll([
				"stacks:[&[aria-haspopup][aria-expanded=true]]:layers-2-fill-button-layer",
				"stacks:hover:[&[aria-haspopup][aria-expanded=true]]:layers-3-fill-button-layer",
				"stacks:active:layers-1-fill-primary-layer",
				"[&[aria-haspopup][aria-expanded=true]]:bg-fill-primary-hover",
			]),
		).toStrictEqual(
			{
				"[&[aria-haspopup][aria-expanded=true]]:bg-fill-primary-hover": String.raw`.\[\&\[aria-haspopup\]\[aria-expanded\=true\]\]\:bg-fill-primary-hover[aria-haspopup][aria-expanded=true] { background-color: var(--upstream-fill-primary-hover); }`,
				"stacks:[&[aria-haspopup][aria-expanded=true]]:layers-2-fill-button-layer": String.raw`@media (forced-colors: none) { .stacks\:\[\&\[aria-haspopup\]\[aria-expanded\=true\]\]\:layers-2-fill-button-layer${STACKS}[aria-haspopup][aria-expanded=true] { background-image: linear-gradient(var(--color-fill-button-layer) 0 0), linear-gradient(var(--color-fill-button-layer) 0 0); } }`,
				"stacks:hover:[&[aria-haspopup][aria-expanded=true]]:layers-3-fill-button-layer": String.raw`@media (forced-colors: none) { @media (hover: hover) { .stacks\:hover\:\[\&\[aria-haspopup\]\[aria-expanded\=true\]\]\:layers-3-fill-button-layer${STACKS}:hover[aria-haspopup][aria-expanded=true] { background-image: linear-gradient(var(--color-fill-button-layer) 0 0), linear-gradient(var(--color-fill-button-layer) 0 0), linear-gradient(var(--color-fill-button-layer) 0 0); } } }`,
				"stacks:active:layers-1-fill-primary-layer": String.raw`@media (forced-colors: none) { .stacks\:active\:layers-1-fill-primary-layer${STACKS}:active { background-image: linear-gradient(var(--color-fill-primary-layer) 0 0); } }`,
			},
		);
	});

	it("keeps the disabled secondary fill winning over the open paint it ties in specificity", async () =>
	{
		const classes = cdsButtonClass("secondary").split(" ");
		const paints = classes.filter((name) => /^stacks:.*:bg-(fill|none)/.test(name));
		expect(await ruleOrder(paints.toReversed())).toStrictEqual([
			"stacks:hover:bg-fill-secondary",
			"stacks:[&:disabled:not([aria-busy])]:bg-fill-disabled",
			"stacks:[&[aria-haspopup][aria-expanded=true]]:bg-fill-secondary",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-fill-disabled",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-none",
		]);
	});

	it("paints the primary like upstream d9 (fill-primary, fill-primary-hover on hover and open) in upstream kl's on-primary ink, with the disabled fills winning", async () =>
	{
		const classes = cdsButtonClass("primary").split(" ");
		expect(classes.filter((name) => name.startsWith("text-") && name !== "text-body")).toStrictEqual([
			"text-on-primary",
		]);
		const paints = classes.filter((name) => /bg-(fill-primary|primary|none|fill-disabled)/.test(name));
		expect(paints).toStrictEqual([
			"bg-fill-primary",
			"hover:bg-fill-primary-hover",
			"[&[aria-haspopup][aria-expanded=true]]:bg-fill-primary-hover",
			"stacks:active:bg-fill-primary-hover",
			"stacks:[&[aria-haspopup][aria-expanded=true]]:bg-none",
			"stacks:[&:disabled:not([aria-busy])]:bg-fill-disabled",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-fill-disabled",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-none",
		]);
		expect(await ruleOrder(paints.toReversed())).toStrictEqual([
			"bg-fill-primary",
			"hover:bg-fill-primary-hover",
			"stacks:active:bg-fill-primary-hover",
			"stacks:[&:disabled:not([aria-busy])]:bg-fill-disabled",
			"[&[aria-haspopup][aria-expanded=true]]:bg-fill-primary-hover",
			"stacks:[&[aria-haspopup][aria-expanded=true]]:bg-none",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-fill-disabled",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-none",
		]);
	});

	it("drops the fizzy press-down paints from a pressed button, like upstream's Ct, so a held pressed button keeps its accent", async () =>
	{
		// Upstream adds Ct[variant] only when aria-pressed is not true; the gated press-down paints compile to :not([aria-pressed="true"]).
		const pressDown = (["secondary", "ghost", "primary"] as const).map((variant) =>
			cdsButtonClass(variant)
				.split(" ")
				.filter((name) => name.includes("active:")),
		);
		expect(pressDown).toStrictEqual([
			["stacks:active:not-aria-pressed:layers-2-fill-button-layer"],
			[
				"stacks:active:not-aria-pressed:bg-fill-button-ghost-hover",
				"stacks:active:not-aria-pressed:layers-1-fill-button-layer",
			],
			["stacks:active:bg-fill-primary-hover", "stacks:active:layers-1-fill-primary-layer"],
		]);
		expect(await compileAll(["stacks:active:not-aria-pressed:layers-2-fill-button-layer"])).toStrictEqual(
			{
				"stacks:active:not-aria-pressed:layers-2-fill-button-layer": String.raw`@media (forced-colors: none) { .stacks\:active\:not-aria-pressed\:layers-2-fill-button-layer${STACKS}:active:not([aria-pressed="true"]) { background-image: linear-gradient(var(--color-fill-button-layer) 0 0), linear-gradient(var(--color-fill-button-layer) 0 0); } }`,
			},
		);
	});

	it("paints a pressed secondary or ghost with upstream's accent, with the open-menu paints and disabled fills winning", async () =>
	{
		// Tailwind emits aria-pressed: before the stacks: paints, so the pressed hover wins on specificity instead
		// (`:hover[aria-pressed]` outranks `stacks:hover`), and the disabled fills, which tie it, come later.
		// Like upstream's stacks:group-hover/btn:group-aria-pressed/btn:layers-1-accent-layer, the hover accent layer
		// only paints under fizzy colour.
		// Like upstream (its group-aria-pressed accent precedes and is outranked by d9's and sT's open paints), the
		// open-menu paints tie or outrank the pressed paints and come later, so a pressed button with its menu open
		// paints open in both colour modes.
		const pressed = [
			"aria-pressed:bg-upstream-accent-pressed",
			"hover:aria-pressed:bg-upstream-accent-pressed",
			"stacks:hover:aria-pressed:layers-1-upstream-accent-layer",
		];
		for (const variant of ["secondary", "ghost"] as const)
		{
			expect(cdsButtonClass(variant).split(" ")).toEqual(expect.arrayContaining(pressed));
		}
		expect(await compileAll(pressed)).toStrictEqual(
			{
				"aria-pressed:bg-upstream-accent-pressed": String.raw`.aria-pressed\:bg-upstream-accent-pressed[aria-pressed="true"] { background-color: var(--upstream-accent-pressed); }`,
				"hover:aria-pressed:bg-upstream-accent-pressed": String.raw`@media (hover: hover) { .hover\:aria-pressed\:bg-upstream-accent-pressed:hover[aria-pressed="true"] { background-color: var(--upstream-accent-pressed); } }`,
				"stacks:hover:aria-pressed:layers-1-upstream-accent-layer": String.raw`@media (forced-colors: none) { @media (hover: hover) { .stacks\:hover\:aria-pressed\:layers-1-upstream-accent-layer${STACKS}:hover[aria-pressed="true"] { background-image: linear-gradient(var(--color-upstream-accent-layer) 0 0); } } }`,
			},
		);
		const secondary = cdsButtonClass("secondary")
			.split(" ")
			.filter((name) => /(bg|layers-\d)-(fill|none|upstream-accent)/.test(name));
		expect(await ruleOrder(secondary.toReversed())).toStrictEqual([
			"bg-fill-secondary",
			"hover:bg-fill-secondary-hover",
			"aria-pressed:bg-upstream-accent-pressed",
			"hover:aria-pressed:bg-upstream-accent-pressed",
			"stacks:hover:bg-fill-secondary",
			"stacks:hover:layers-1-fill-button-layer",
			"stacks:active:not-aria-pressed:layers-2-fill-button-layer",
			"stacks:hover:aria-pressed:layers-1-upstream-accent-layer",
			"stacks:[&:disabled:not([aria-busy])]:bg-fill-disabled",
			"[&[aria-haspopup][aria-expanded=true]]:bg-fill-secondary-hover",
			"stacks:[&[aria-haspopup][aria-expanded=true]]:bg-fill-secondary",
			"stacks:[&[aria-haspopup][aria-expanded=true]]:layers-2-fill-button-layer",
			"stacks:hover:[&[aria-haspopup][aria-expanded=true]]:layers-3-fill-button-layer",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-fill-disabled",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-none",
		]);
		const ghost = cdsButtonClass("ghost")
			.split(" ")
			.filter((name) => /(bg|layers-\d)-(fill|none|transparent|upstream-accent)/.test(name));
		expect(await ruleOrder(ghost.toReversed())).toStrictEqual([
			"hover:bg-fill-ghost-hover",
			"aria-pressed:bg-upstream-accent-pressed",
			"hover:aria-pressed:bg-upstream-accent-pressed",
			"stacks:hover:bg-fill-button-ghost-hover",
			"stacks:active:not-aria-pressed:bg-fill-button-ghost-hover",
			"stacks:active:not-aria-pressed:layers-1-fill-button-layer",
			"stacks:hover:aria-pressed:layers-1-upstream-accent-layer",
			"stacks:[&:disabled:not([aria-busy])]:bg-transparent",
			"[&[aria-haspopup][aria-expanded=true]]:bg-fill-ghost-hover",
			"stacks:[&[aria-haspopup][aria-expanded=true]]:bg-fill-button-ghost-hover",
			"stacks:hover:[&[aria-haspopup][aria-expanded=true]]:layers-1-fill-button-layer",
			"stacks:[&:disabled:not([aria-busy])]:[&[aria-haspopup][aria-expanded=true]]:bg-transparent",
		]);
	});
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
});

type Shape =
	| string
	|
	  {
			tag: string;
			attrs: Record<string, string>;
			children: Shape[];
	  };

/** The rendered DOM without class attributes: tags, attributes and text, so structure is compared strictly. */
function shape(node: Node): Shape
{
	if (!(node instanceof Element)) return node.textContent ?? "";
	const attrs = Object.fromEntries(
		[...node.attributes].filter((attr) => attr.name !== "class").map((attr) => [attr.name, attr.value]),
	);
	return {
		tag: node.tagName.toLowerCase(),
		attrs,
		children: [...node.childNodes].map((child) => shape(child)),
	};
}

function renderButton(element: React.ReactElement): HTMLButtonElement
{
	const {container} = render(element);
	const button = container.firstElementChild;
	if (!(button instanceof HTMLButtonElement)) throw new Error("CdsButton did not render a button");
	return button;
}

const PAINT_LAYER = (inset: string) => `absolute -z-[1] rounded-[inherit] ${inset}`;

describe("CdsButton (upstream tw)", () =>
{
	const paint = (children: Shape[] = []): Shape => (
	{
		tag: "span",
		attrs:
		{
			"aria-hidden": "true",
		},
		children: [
			{
				tag: "span",
				attrs:
				{
					"data-cds-part": "paint",
				},
				children,
			},
		],
	});
	const label = (children: Shape[]): Shape => (
	{
		tag: "span",
		attrs: {},
		children,
	});

	it("renders upstream's DOM for rest, iconOnly, busy, disabled and pressed", () =>
	{
		const icon = <svg data-testid="icon" />;
		const shapes =
		{
			rest: shape(renderButton(<CdsButton>Save</CdsButton>)),
			sized: shape(renderButton(<CdsButton size="xs">Save</CdsButton>)),
			large: shape(renderButton(<CdsButton size="lg">Save</CdsButton>)),
			step: shape(renderButton(<CdsButton size="xxs">Save</CdsButton>)),
			iconOnly: shape(renderButton(<CdsButton variant="ghost" iconOnly icon={icon} aria-label="Copy" />)),
			withIcon: shape(
				renderButton(
					<CdsButton icon={icon} shortcut="enter">
						Run
					</CdsButton>,
				),
			),
			busy: shape(
				renderButton(
					<CdsButton variant="primary" busy busyLabel="Sending…">
						Send
					</CdsButton>,
				),
			),
			disabled: shape(renderButton(<CdsButton disabled>Save</CdsButton>)),
			pressed: shape(renderButton(<CdsButton pressed>Bold</CdsButton>)),
		};
		const iconShape: Shape =
		{
			tag: "svg",
			attrs:
			{
				"data-testid": "icon",
			},
			children: [],
		};
		expect(shapes.rest).toStrictEqual(
			{
				tag: "button",
				attrs:
				{
					type: "button",
					"data-cds": "Button",
				},
				children: [paint(), label(["Save"])],
			},
		);
		expect(shapes.sized).toStrictEqual(
			{
				tag: "button",
				attrs:
				{
					type: "button",
					"data-cds": "Button",
					"data-size": "xs",
				},
				children: [paint(), label(["Save"])],
			},
		);
		expect(shapes.large).toStrictEqual(
			{
				tag: "button",
				attrs:
				{
					type: "button",
					"data-cds": "Button",
					"data-size": "lg",
				},
				children: [paint(), label(["Save"])],
			},
		);
		expect(renderButton(<CdsButton size="lg">Save</CdsButton>).className.split(" ")).toEqual(
			expect.arrayContaining([
				"min-h-10",
				"px-4",
				"py-[9px]",
				"text-[15px]/[22px]",
				"[--upstream-radius:0.625rem]",
				"[&_svg]:size-5",
			]),
		);
		expect(shapes.step).toStrictEqual(
			{
				tag: "button",
				attrs:
				{
					type: "button",
					"data-cds": "Button",
					"data-step": "1",
				},
				children: [paint(), label(["Save"])],
			},
		);
		expect(shapes.iconOnly).toStrictEqual(
			{
				tag: "button",
				attrs:
				{
					type: "button",
					"data-cds": "Button",
					"data-cds-icon-only": "",
					"data-cds-ghost": "",
					"aria-label": "Copy",
				},
				children: [paint(), label([iconShape])],
			},
		);
		const withIcon = shapes.withIcon as Exclude<Shape, string>;
		expect(withIcon.attrs).toStrictEqual(
			{
				type: "button",
				"data-cds": "Button",
				"aria-keyshortcuts": "Enter",
			},
		);
		expect((withIcon.children[1] as Exclude<Shape, string>).children.slice(0, 2)).toStrictEqual([
			{
				tag: "span",
				attrs: {},
				children: [iconShape],
			},
			"Run",
		]);
		expect(
			((withIcon.children[1] as Exclude<Shape, string>).children[2] as Exclude<Shape, string>).attrs,
		).toStrictEqual(
			{
				"data-cds": "Shortcut",
				"data-variant": "keycap",
				"aria-hidden": "true",
			},
		);
		// Upstream's busy button prevents and stops its click (`qQ`): no handler, no form submit, no click on the row behind it.
		const clicked = vi.fn<() => void>();
		const busySubmit = renderButton(
			<CdsButton busy type="submit" onClick={clicked}>
				Send
			</CdsButton>,
		);
		const click = createEvent.click(busySubmit);
		const stopped = vi.spyOn(click, "stopPropagation");
		fireEvent(busySubmit, click);
		expect(
			{
				prevented: click.defaultPrevented,
				stopped: stopped.mock.calls,
				clicked: clicked.mock.calls,
			},
		).toStrictEqual(
			{
				prevented: true,
				stopped: [[]],
				clicked: [],
			},
		);
		const busy = shapes.busy as Exclude<Shape, string>;
		expect(busy.attrs).toStrictEqual(
			{
				type: "button",
				"data-cds": "Button",
				"aria-busy": "true",
				"aria-disabled": "true",
			},
		);
		expect(busy.children.slice(0, 2)).toStrictEqual([paint(), label(["Send"])]);
		expect((busy.children[2] as Exclude<Shape, string>).attrs).toStrictEqual(
			{
				"aria-hidden": "true",
			},
		);
		expect(busy.children).toHaveLength(3);
		expect(shapes.disabled).toStrictEqual(
			{
				tag: "button",
				attrs:
				{
					type: "button",
					"data-cds": "Button",
					disabled: "",
				},
				children: [paint(), label(["Save"])],
			},
		);
		expect(shapes.pressed).toStrictEqual(
			{
				tag: "button",
				attrs:
				{
					type: "button",
					"data-cds": "Button",
					"aria-pressed": "true",
				},
				children: [paint(), label(["Bold"])],
			},
		);
	});

	it.each([
		["CdsButton", CdsButton],
		["ApprovalActionButton", ApprovalActionButton],
	] as const)(
		"%s announces its busy label in a live region beside it in the dialog, and keeps the caller's ref",
		(_name, Button) =>
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			const ref = createRef<HTMLButtonElement>();
			const ui = (busyLabel: string | null) => (
				<dialog open lang="fr">
					<Button
						ref={ref}
						variant="secondary"
						{...(busyLabel === null
							? {}
							:
								{
									busy: true,
									busyLabel,
								})}
					>
						Send
					</Button>
				</dialog>
			);
			const {container, rerender} = render(ui("Sending…"));
			const regions = () =>
				[...document.querySelectorAll("[role=status]")].map((region) => (
				{
					parent: region.parentElement?.tagName,
					html: region.outerHTML,
				}));
			const region = (text: string) => (
			{
				parent: "DIALOG",
				html: `<span role="status" aria-live="polite" class="sr-only" lang="fr"><span aria-live="polite" aria-atomic="true">${text}</span></span>`,
			});
			const steps = [regions()];
			rerender(ui("Still sending…"));
			steps.push(regions());
			vi.advanceTimersByTime(100);
			steps.push(regions());
			rerender(ui("Almost sent…"));
			steps.push(regions());
			rerender(ui(null));
			steps.push(regions());
			expect(
				{
					steps,
					refIsButton: ref.current !== null && ref.current === container.querySelector("button"),
				},
			).toStrictEqual(
				{
					steps: [[region("")], [region("")], [region("Still sending…")], [region("Almost sent…")], []],
					refIsButton: true,
				},
			);
		},
	);

	it("paints through upstream's paint span: solid layers inset half a pixel, the label hides while busy, a pressed button drops the press-down paints", async () =>
	{
		const layers = (["secondary", "ghost", "primary", "danger", "brand"] as const).map(
			(variant) => renderButton(<CdsButton variant={variant}>Go</CdsButton>).firstElementChild?.className,
		);
		expect(layers).toStrictEqual([
			PAINT_LAYER("inset-0"),
			PAINT_LAYER("inset-0"),
			PAINT_LAYER("inset-[0.5px] stacks:inset-0"),
			PAINT_LAYER("inset-[0.5px] stacks:inset-0"),
			PAINT_LAYER("inset-[0.5px] stacks:inset-0"),
		]);
		const button = renderButton(
			<CdsButton variant="ghost" busy>
				Go
			</CdsButton>,
		);
		expect(button.children[1]?.className).toBe("inline-flex min-w-0 items-center gap-1 opacity-0");
		// The root keeps upstream kl's group/btn and isolate and paints nothing itself: every fill is on the paint span.
		const root = button.className.split(" ");
		expect([root.includes("group/btn"), root.includes("isolate")]).toStrictEqual([true, true]);
		expect(root.filter((name) => /(^|:)(bg|layers-\d)-/.test(name))).toStrictEqual([]);
		// A caller's own ink replaces the variant's text-primary, as upstream's tailwind-merged className does.
		const inkOf = (className: string) =>
			renderButton(
				<CdsButton variant="ghost" className={className}>
					Go
				</CdsButton>,
			)
				.className.split(" ")
				.filter((name) =>
					/^text-(primary|secondary|plain-secondary|muted|muted-as-secondary|inherit)$/.test(name),
				);
		expect(
			["", "text-secondary", "text-plain-secondary", "text-muted", "text-muted-as-secondary", "text-inherit"].map(
				inkOf,
			),
		).toStrictEqual([
			["text-primary"],
			["text-secondary"],
			["text-plain-secondary"],
			["text-muted"],
			["text-muted-as-secondary"],
			["text-inherit"],
		]);
		// A caller's text-footnote is emitted after the xxs size's own text class, so it wins.
		expect(await ruleOrder(["text-footnote", "text-[12px]/[17px]"])).toStrictEqual([
			"text-[12px]/[17px]",
			"text-footnote",
		]);
		// So do the h-full and w-full of the chunk error control that fills its placeholder, at each of its sizes.
		expect(await ruleOrder(["h-full", "w-full", "h-control", "h-5"])).toStrictEqual([
			"h-5",
			"h-control",
			"h-full",
			"w-full",
		]);
		expect(await compileAll(["me-outset"])).toStrictEqual(
			{
				"me-outset": ".me-outset { margin-inline-end: calc(var(--cds-outset-x, 0px) * -1); }",
			},
		);
		const paintOf = (variant: CdsButtonVariant, pressed: boolean) =>
			renderButton(
				<CdsButton variant={variant} pressed={pressed}>
					Go
				</CdsButton>,
			).querySelector("[data-cds-part=paint]")?.className;
		expect(paintOf("ghost", false)).toBe(cdsButtonPaintClass("ghost", false));
		expect(paintOf("ghost", true)).toBe(cdsButtonPaintClass("ghost", true));
		expect(
			cdsButtonPaintClass("ghost", false)
				.split(" ")
				.filter((name) => name.includes("active")),
		).toStrictEqual([
			"stacks:group-active/btn:bg-fill-button-ghost-hover",
			"stacks:group-has-[:active]/btn:bg-fill-button-ghost-hover",
			"stacks:group-active/btn:layers-1-fill-button-layer",
			"stacks:group-has-[:active]/btn:layers-1-fill-button-layer",
		]);
		expect(
			cdsButtonPaintClass("ghost", true)
				.split(" ")
				.filter((name) => name.includes("active")),
		).toStrictEqual([]);
		// Upstream's pressedVariant="selected" (`wy`, `Y7`): a ghost's grey paint and primary ink under fizzy colour
		// only, where it beats the accent; a secondary ignores it.
		const selectedPaint = cdsButtonPaintClass("ghost", true, true).split(" ");
		const accentPaint = cdsButtonPaintClass("ghost", true).split(" ");
		expect(
			{
				added: selectedPaint.filter((name) => !accentPaint.includes(name)),
				dropped: accentPaint.filter((name) => !selectedPaint.includes(name)),
				ink: await ruleOrder(["stacks:aria-pressed:text-primary", "aria-pressed:text-upstream-accent"]),
				paint: await ruleOrder([
					"stacks:group-hover/btn:group-aria-pressed/btn:bg-fill-button-ghost-hover",
					"group-hover/btn:group-aria-pressed/btn:bg-upstream-accent-pressed",
					"stacks:group-aria-pressed/btn:bg-fill-button-ghost-hover",
					"group-aria-pressed/btn:bg-upstream-accent-pressed",
				]),
				uncompiled: Object.entries(await compileAll(selectedPaint)).filter(([, css]) => css === null),
				attributes: (["ghost", "secondary"] as const).map((variant) =>
				{
					const selected = renderButton(
						<CdsButton variant={variant} pressed pressedVariant="selected">
							Go
						</CdsButton>,
					);
					return [
						selected.getAttribute("data-cds-pressed-variant"),
						selected.classList.contains("stacks:aria-pressed:text-primary"),
						selected.querySelector("[data-cds-part=paint]")?.className ===
							cdsButtonPaintClass(variant, true, variant === "ghost"),
					];
				}),
			},
		).toStrictEqual(
			{
				added: [
					"stacks:group-aria-pressed/btn:bg-fill-button-ghost-hover",
					"stacks:group-hover/btn:group-aria-pressed/btn:bg-fill-button-ghost-hover",
					"stacks:group-[[aria-haspopup][aria-expanded=true]]/btn:group-aria-pressed/btn:bg-fill-button-ghost-hover",
					"stacks:group-hover/btn:group-aria-pressed/btn:layers-1-fill-button-layer",
				],
				dropped: ["stacks:group-hover/btn:group-aria-pressed/btn:layers-1-upstream-accent-layer"],
				ink: ["aria-pressed:text-upstream-accent", "stacks:aria-pressed:text-primary"],
				paint: [
					"group-aria-pressed/btn:bg-upstream-accent-pressed",
					"group-hover/btn:group-aria-pressed/btn:bg-upstream-accent-pressed",
					"stacks:group-aria-pressed/btn:bg-fill-button-ghost-hover",
					"stacks:group-hover/btn:group-aria-pressed/btn:bg-fill-button-ghost-hover",
				],
				uncompiled: [],
				attributes: [
					["selected", true, true],
					[null, false, true],
				],
			},
		);
	});

	it("copies upstream's d9 and fizzy sT paints verbatim onto the paint span", async () =>
	{
		const every = [
			...new Set(
				(["secondary", "ghost", "primary", "danger", "brand"] as const).flatMap((variant) =>
					cdsButtonPaintClass(variant, false).split(" "),
				),
			),
		];
		const compiled = await compileAll(every);
		expect(Object.keys(compiled).filter((name) => compiled[name] === null)).toStrictEqual([]);
		// An icon-only brand button swaps the rest fill's variable, so the hover fill still wins.
		expect(cdsButtonPaintClass("brand", false).split(" ").slice(8, 12)).toStrictEqual([
			"bg-fill-brand",
			"group-data-cds-icon-only/btn:[--upstream-fill-brand:var(--upstream-fill-brand-icon-only)]",
			"group-hover/btn:bg-fill-brand-hover",
			"group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-brand-hover",
		]);
		expect(cdsButtonPaintClass("secondary", true).split(" ")).toStrictEqual([
			"absolute",
			"inset-0",
			"rounded-[inherit]",
			"transition-[background-color,box-shadow,color]",
			"stacks:transition-[box-shadow,color]",
			"duration-[60ms]",
			"ease-[cubic-bezier(.165,.84,.44,1)]",
			"group-focus-visible/btn:shadow-[inset_0_0_0_1px_var(--cds-page-bg)]",
			"bg-fill-secondary",
			"group-hover/btn:bg-fill-secondary-hover",
			"group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-secondary-hover",
			"group-aria-pressed/btn:bg-upstream-accent-pressed",
			"group-hover/btn:group-aria-pressed/btn:bg-upstream-accent-pressed",
			"shadow-field-drop",
			"stacks:group-hover/btn:bg-fill-secondary",
			"stacks:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-secondary",
			"stacks:group-hover/btn:layers-1-fill-button-layer",
			"stacks:group-[[aria-haspopup][aria-expanded=true]]/btn:layers-2-fill-button-layer",
			"stacks:group-hover/btn:group-[[aria-haspopup][aria-expanded=true]]/btn:layers-3-fill-button-layer",
			"stacks:group-[:disabled:not([aria-busy])]/btn:bg-fill-disabled",
			"stacks:group-[:disabled:not([aria-busy])]/btn:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-fill-disabled",
			"stacks:group-[:disabled:not([aria-busy])]/btn:group-[[aria-haspopup][aria-expanded=true]]/btn:bg-none",
			"stacks:group-hover/btn:group-aria-pressed/btn:layers-1-upstream-accent-layer",
			"stacks:shadow-none",
			"stacks:group-aria-pressed/btn:shadow-none",
		]);
	});

	it.each([
		["CdsButton", CdsButton],
		["ApprovalActionButton", ApprovalActionButton],
	] as const)("%s prevents and stops a click while busy, like upstream's tw", (_name, Button) =>
	{
		const onClick = vi.fn<() => void>();
		const onRowClick = vi.fn<() => void>();
		const {container} = render(
			// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- stands in for a clickable row behind the button
			<div onClick={onRowClick}>
				<Button variant="secondary" busy onClick={onClick}>
					Go
				</Button>
			</div>,
		);
		const notPrevented = fireEvent.click(container.querySelector("button")!);
		expect(
			{
				notPrevented,
				clicks: onClick.mock.calls,
				rowClicks: onRowClick.mock.calls,
			},
		).toStrictEqual(
			{
				notPrevented: false,
				clicks: [],
				rowClicks: [],
			},
		);
	});

	it("swallows a held Enter or Space, like upstream's tw", () =>
	{
		const onKeyDown = vi.fn<(event: React.KeyboardEvent) => void>();
		const button = renderButton(<CdsButton onKeyDown={onKeyDown}>Go</CdsButton>);
		fireEvent.keyDown(
			button,
			{
				key: "Enter",
				repeat: true,
			},
		);
		fireEvent.keyDown(
			button,
			{
				key: "a",
			},
		);
		expect(onKeyDown.mock.calls.map(([event]) => event.key)).toStrictEqual(["a"]);
	});
});
