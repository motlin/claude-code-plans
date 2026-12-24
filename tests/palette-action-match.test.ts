import {describe, expect, it} from "vite-plus/test";
import {matchPaletteActions} from "../src/lib/palette-action-match";
import {createPaletteSearch} from "../src/lib/palette-matcher";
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

	it("keeps every action for a blank query and folds case, diacritics and curly apostrophes", () =>
	{
		const actions = [
			...ACTIONS,
			{
				label: "Don\u2019t ask again",
			},
		];
		expect(
			{
				blank: labels("  ").length,
				folded: labels("APPÉARANCE"),
				apostrophe: matchPaletteActions(actions, "don't").map((action) => action.label),
			},
		).toStrictEqual(
			{
				blank: ACTIONS.length,
				folded: ["Settings → Appearance"],
				apostrophe: ["Don\u2019t ask again"],
			},
		);
	});

	it("lists rows whose label starts with a short query first, like upstream's c2b74c150 lead partition", () =>
	{
		const actions = [
			...ACTIONS,
			{
				label: "Toggle sidebar",
			},
			{
				label: "New session",
			},
			{
				label: "Search sessions",
			},
		];
		const order = (query: string): string[] => matchPaletteActions(actions, query).map((action) => action.label);
		expect(
			{
				to: order("to").slice(0, 2),
				se: order("se").filter((label) => label.endsWith("session") || label.endsWith("sessions")),
			},
		).toStrictEqual(
			{
				to: ["Toggle sidebar", "Plugins"],
				se: ["Search sessions", "New session"],
			},
		);
	});

	it("applies upstream's qe rules: digit runs must appear, Hangul composes, long prompts match by substring", () =>
	{
		const prompt = "please rename the current session and open its settings afterwards";
		const pullRequest = "https://github.com/example-owner/example-repository/pull/12";
		const actions = [
			"Rename session 2",
			"Rename session",
			"한국어 설정",
			"가방",
			"과일",
			`Prompt: ${prompt}`,
			pullRequest,
		].map((label) => (
		{
			label,
		}));
		const queries =
		{
			digit: "rename 2",
			finalConsonantPending: "한구",
			initialJamo: "ㅎ",
			lastTokenPending: "한국어 서",
			earlierTokenPending: "하 설정",
			consonantMovesToNextSyllable: "갑",
			vowelExtends: "고",
			longSubstringTokens: "settings open session current rename please afterwards its",
			longTypo: prompt.replace("session", "sesion"),
			longPullRequestTypo: pullRequest.replace("repository", "repositry"),
		};
		expect(
			Object.fromEntries(
				Object.entries(queries).map(([name, query]) => [
					name,
					matchPaletteActions(actions, query).map((action) => action.label),
				]),
			),
		).toStrictEqual(
			{
				digit: ["Rename session 2"],
				finalConsonantPending: ["한국어 설정"],
				initialJamo: ["한국어 설정"],
				lastTokenPending: ["한국어 설정"],
				earlierTokenPending: [],
				consonantMovesToNextSyllable: ["가방"],
				vowelExtends: ["과일"],
				longSubstringTokens: [`Prompt: ${prompt}`],
				longTypo: [],
				longPullRequestTypo: [pullRequest],
			},
		);
	});
});

describe("createPaletteSearch (upstream c2b74c150 bitap scorer)", () =>
{
	const one = (text: string, query: string, threshold?: number) =>
		createPaletteSearch(
			[
				{
					d: text,
				},
			],
			["d"],
			threshold === undefined
				? {}
				:
					{
						threshold,
					},
		).search(query);

	it("scores exact, equal, fuzzy, too-short and windowed queries like the port, with merged match ranges", () =>
	{
		const long = "abcdefghijklmnopqrstuvwxyz0123456789abcd";
		/* Exact substring .001, raised to the two-word shortness round(1000/sqrt(2))/1000. */
		const twoWordExact = 0.001 ** (Math.round(1000 / Math.sqrt(2)) / 1000);
		expect(
			{
				exact: one("Toggle sidebar", "sidebar"),
				equal: one("general", "general"),
				fuzzy: one("general", "geneal"),
				shortTypo: one("cat", "cax"),
				looseTypo: one("cat", "cax", 0.35),
				windowed: one(`xx ${long}`, long.toUpperCase()),
				blank: one("general", "  "),
			},
		).toStrictEqual(
			{
				exact: [
					{
						item:
						{
							d: "Toggle sidebar",
						},
						score: twoWordExact,
						matches:
						{
							d: [
								{
									start: 7,
									end: 14,
								},
							],
						},
					},
				],
				equal: [
					{
						item:
						{
							d: "general",
						},
						score: 2 ** -52,
						matches:
						{
							d: [
								{
									start: 0,
									end: 7,
								},
							],
						},
					},
				],
				fuzzy: [
					{
						item:
						{
							d: "general",
						},
						score: 1 / 6,
						matches:
						{
							d: [
								{
									start: 0,
									end: 4,
								},
								{
									start: 5,
									end: 7,
								},
							],
						},
					},
				],
				shortTypo: [],
				looseTypo: [
					{
						item:
						{
							d: "cat",
						},
						score: 1 / 3,
						matches:
						{
							d: [
								{
									start: 0,
									end: 2,
								},
							],
						},
					},
				],
				windowed: [
					{
						item:
						{
							d: `xx ${long}`,
						},
						score: twoWordExact,
						matches:
						{
							d: [
								{
									start: 3,
									end: 43,
								},
							],
						},
					},
				],
				blank: [
					{
						item:
						{
							d: "general",
						},
						score: 0,
					},
				],
			},
		);
	});

	it("folds values and query like upstream's uY: one character for one, Latin/Greek/Cyrillic marks only", () =>
	{
		const ranges = (text: string, query: string) => one(text, query)[0]?.matches?.["d"] ?? null;
		const whole = (end: number) => [
			{
				start: 0,
				end,
			},
		];
		expect(
			{
				lodz: ranges("Łódź", "lodz"),
				daNang: ranges("Đà Nẵng", "da nang"),
				soren: ranges("Søren", "soren"),
				apostrophe: ranges("Don\u2019t", "don't"),
				kanaKeepsDakuten: ranges("が", "か"),
				hangulStaysComposed: ranges("한국어", "한국"),
				devanagariKeepsVowelSign: ranges("कुछ", "कुछ"),
				latin: ranges("APPÉARANCE", "appearance"),
				dottedI: ranges("İstanbul", "istanbul"),
			},
		).toStrictEqual(
			{
				lodz: whole(4),
				daNang: whole(7),
				soren: whole(5),
				apostrophe: whole(5),
				kanaKeepsDakuten: null,
				hangulStaysComposed: whole(2),
				devanagariKeepsVowelSign: whole(3),
				latin: whole(10),
				dottedI: whole(8),
			},
		);
	});
});
