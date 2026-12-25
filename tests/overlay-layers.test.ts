import {expect, it} from "vite-plus/test";
import {LAYER_CLASS, layerZ} from "../src/lib/overlay-layers";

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

it("spells each kind's top-level z-index as a literal Tailwind class", () =>
{
	expect(LAYER_CLASS).toStrictEqual(
		{
			modal: `z-[${layerZ("modal")}]`,
			tooltip: `z-[${layerZ("tooltip")}]`,
			contextmenu: `z-[${layerZ("contextmenu")}]`,
			popover: `z-[${layerZ("popover")}]`,
			menu: `z-[${layerZ("menu")}]`,
			combobox: `z-[${layerZ("combobox")}]`,
			coachmark: `z-[${layerZ("coachmark")}]`,
		},
	);
});
