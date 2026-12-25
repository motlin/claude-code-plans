import {expect, it} from "vite-plus/test";
import {LAYER_CLASS, layerZ, type OverlayKind} from "../src/lib/overlay-layers";

it("stacks each overlay kind at upstream's band, one step higher per layer", () =>
{
	expect(
		{
			modal: layerZ("modal"),
			tooltip: layerZ("tooltip"),
			contextmenu: layerZ("contextmenu"),
			popover: layerZ("popover"),
			menu: layerZ("menu"),
			combobox: layerZ("combobox"),
			coachmark: layerZ("coachmark"),
			nestedMenu: layerZ("menu", 1),
			nestedModal: layerZ("modal", 1),
		},
	).toStrictEqual(
		{
			modal: 140,
			tooltip: 130,
			contextmenu: 130,
			popover: 120,
			menu: 120,
			combobox: 120,
			coachmark: 110,
			nestedMenu: 220,
			nestedModal: 240,
		},
	);
});

it("spells each kind's z-index at every depth as a literal Tailwind class", () =>
{
	const literals = (kind: OverlayKind) => [0, 1, 2, 3, 4].map((depth) => `z-[${layerZ(kind, depth)}]`);
	expect(LAYER_CLASS).toStrictEqual(
		{
			modal: literals("modal"),
			tooltip: literals("tooltip"),
			contextmenu: literals("contextmenu"),
			popover: literals("popover"),
			menu: literals("menu"),
			combobox: literals("combobox"),
			coachmark: literals("coachmark"),
		},
	);
});
