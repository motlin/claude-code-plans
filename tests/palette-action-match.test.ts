import {describe, expect, it} from "vite-plus/test";
import {matchPaletteActions} from "../src/lib/palette-action-match";
import {jumpActionKeywords, PALETTE_JUMP_ACTIONS, type PaletteJumpActionId} from "../src/lib/palette-jump-actions";
import {settingsPaletteCommands} from "../src/lib/palette-settings-commands";

const JUMPS: PaletteJumpActionId[] = ["jump_to_navigation", "jump_to_main_content", "jump_to_input"];

const ACTIONS = [
	...JUMPS.map((id) => (
	{
		label: PALETTE_JUMP_ACTIONS[id].label,
		keywords: jumpActionKeywords(id),
	})),
	...settingsPaletteCommands().map((command) => (
	{
		label: command.description,
		keywords: command.searchHints,
	})),
];

function labels(query: string): string[]
{
	return matchPaletteActions(ACTIONS, query).map((action) => action.label);
}

describe("matchPaletteActions (upstream xf over descriptionLower .7 + hintsLower .3)", () =>
{
	it("matches the live 2026-11-21 upstream probes: small per-word typos, no scattered subsequences", () =>
	{
		const queries = ["general", "geneal", "apparance", "sttngs", "usge", "jmc", "page", "mcp", "header"];
		expect(Object.fromEntries(queries.map((query) => [query, labels(query)]))).toStrictEqual(
			{
				general: ["Settings → Appearance"],
				geneal: ["Settings → Appearance"],
				apparance: ["Settings → Appearance"],
				sttngs: [],
				usge: [],
				jmc: [],
				page: ["Jump to main content"],
				mcp: ["Plugins"],
				header: ["Jump to main content"],
			},
		);
	});

	it("keeps every action for a blank query and folds case and diacritics", () =>
	{
		expect(
			{
				blank: labels("  ").length,
				folded: labels("APPÉARANCE"),
			},
		).toStrictEqual(
			{
				blank: ACTIONS.length,
				folded: ["Settings → Appearance"],
			},
		);
	});
});
