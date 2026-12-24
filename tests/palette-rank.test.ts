import {describe, expect, it} from "vite-plus/test";
import
{
	capOrganic,
	comparePaletteRows,
	interleaveByRank,
	matchPaletteSession,
	paletteRank,
	paletteTokens,
	paletteWeaker,
} from "../src/lib/palette-rank";
import {matchLooseSessions} from "../src/lib/palette-session-fuzzy";

describe("paletteTokens", () =>
{
	it.each([
		["Fix  Auth-bug", ["fix", "auth", "bug"]],
		["→", ["→"]],
		["   ", []],
		["", []],
	])("tokenizes %j", (query, expected) =>
	{
		expect(paletteTokens(query)).toStrictEqual(expected);
	});
});

describe("paletteRank", () =>
{
	it("ranks prefix 0, all-tokens-substring 1, anything else 2", () =>
	{
		expect([
			paletteRank("Settings → Usage", "usage", ["usage"]),
			paletteRank("Jump to input", "jump", ["jump"]),
			paletteRank("Recents", "usage", ["usage"]),
			paletteRank("Fix bug", "pr 863", ["pr", "863"], 863),
			paletteRank("Fix bug", "863", ["863"], 863),
			paletteRank("Fix bug", "pr 864", ["pr", "864"], 863),
			paletteRank("  Jump to input", " JUMP ", ["jump"]),
		]).toStrictEqual([1, 0, 2, 1, 1, 2, 0]);
	});
});

describe("paletteWeaker", () =>
{
	it("marks inexact prefix labels and matches found only inside a word", () =>
	{
		const weaker = (label: string, query: string, prNumber?: number) =>
		{
			const tokens = paletteTokens(query);
			const rank = paletteRank(label, query, tokens, prNumber);
			return [rank, paletteWeaker(label, query, tokens, rank, prNumber)];
		};
		expect(
			{
				exact: weaker("Shortcuts", "shortcuts"),
				prefix: weaker("Shortcuts cleanup", "shortcuts"),
				wordStart: weaker("Fix shortcuts", "short"),
				insideWord: weaker("Fix keyshortcuts", "short"),
				laterWordStart: weaker("Fix keyshortcuts and shortcuts", "short"),
				camelHump: weaker("fixShortcuts", "short"),
				insideNumber: weaker("Fix 11657", "1657"),
				prNumber: weaker("Fix 11657", "pr 1657", 1657),
				oneTokenInsideWord: weaker("Fix keyshortcuts", "fix short"),
				withoutPr: weaker("Fix isundefined", "undefined"),
				otherMatch: weaker("Fix shortcuts", "klass"),
			},
		).toStrictEqual(
			{
				exact: [0, false],
				prefix: [0, true],
				wordStart: [1, false],
				insideWord: [1, true],
				laterWordStart: [1, false],
				camelHump: [1, false],
				insideNumber: [1, true],
				prNumber: [1, false],
				oneTokenInsideWord: [1, true],
				withoutPr: [1, true],
				otherMatch: [2, false],
			},
		);
	});
});

describe("comparePaletteRows", () =>
{
	it("orders by weaker, then archived, then newest", () =>
	{
		const row = (id: string, weaker: boolean, archived: boolean, time: number) => (
		{
			id,
			weaker,
			archived,
			mtime: new Date(time).toISOString(),
		});
		expect(
			[
				row("weaker archived", true, true, 4000),
				row("weaker", true, false, 3000),
				row("archived", false, true, 2000),
				row("older", false, false, 0),
				row("newer", false, false, 1000),
			]
				.toSorted(comparePaletteRows)
				.map(({id}) => id),
		).toStrictEqual(["newer", "older", "archived", "weaker", "weaker archived"]);
	});
});

describe("matchPaletteSession", () =>
{
	it("matches the title or PR number first, then the folder, then the branch", () =>
	{
		const session =
		{
			title: "Fix shortcuts",
			projectName: "klass",
			gitBranch: "dup-mod-single-error",
			pr:
			{
				number: 1657,
			},
		};
		const match = (query: string) => matchPaletteSession(session, paletteTokens(query));
		expect(
			{
				title: match("fix-shortcuts"),
				prNumber: match("1657"),
				prWord: match("pr 1657"),
				titleAndPr: match("shortcuts #1657"),
				otherPr: match("pr 1658"),
				folder: match("KLASS"),
				branch: match("dup-mod"),
				acrossFields: match("klass dup"),
				nothing: match("nothing"),
				empty: match(""),
				bare: matchPaletteSession(
					{
						title: "Fix shortcuts",
						projectName: "klass",
					},
					["pr"],
				),
			},
		).toStrictEqual(
			{
				title: {},
				prNumber: {},
				prWord: {},
				titleAndPr: {},
				otherPr: null,
				folder:
				{
					foundBy: "klass",
				},
				branch:
				{
					foundBy: "dup-mod-single-error",
				},
				acrossFields: null,
				nothing: null,
				empty: null,
				bare: null,
			},
		);
	});
});

describe("matchLooseSessions", () =>
{
	it("finds typos and recap text, tightens short queries, and requires the query's digits", () =>
	{
		const sessions = [
			{
				id: "title",
				title: "Fix shortcuts",
				projectName: "klass",
			},
			{
				id: "recap",
				title: "Unrelated",
				projectName: "example",
				gitBranch: "dup-mod-single-error",
				recap: "Rewrote the telemetry exporter",
				pr:
				{
					number: 1657,
				},
			},
		];
		const loose = (query: string) => matchLooseSessions(sessions, query).map((session) => session.id);
		expect(
			{
				typo: loose("shortcts"),
				recap: loose("telemetry"),
				branchTypo: loose("dup-mod-singel"),
				shortTypo: loose("fxx"),
				prNumber: loose("1657"),
				otherPrNumber: loose("1658"),
				nothing: loose("zzzzqqqq"),
			},
		).toStrictEqual(
			{
				typo: ["title"],
				recap: ["recap"],
				branchTypo: ["recap"],
				shortTypo: [],
				prNumber: ["recap"],
				otherPrNumber: [],
				nothing: [],
			},
		);
	});
});

describe("interleaveByRank", () =>
{
	it("orders actions before rows within each rank, keeping incoming order", () =>
	{
		expect(
			interleaveByRank(
				[
					{
						id: "a2",
						rank: 2,
					},
					{
						id: "a0",
						rank: 0,
					},
					{
						id: "a1",
						rank: 1,
					},
					{
						id: "a0b",
						rank: 0,
					},
				],
				[
					{
						id: "r3",
						rank: 3,
					},
					{
						id: "r1",
						rank: 1,
					},
					{
						id: "r0",
						rank: 0,
					},
					{
						id: "r2",
						rank: 2,
					},
				],
			).map((item) => item.id),
		).toStrictEqual(["a0", "a0b", "r0", "a1", "r1", "a2", "r2", "r3"]);
	});
});

describe("capOrganic", () =>
{
	const never = () => false;

	it("lets fetched rows fill only the remainder", () =>
	{
		expect(capOrganic(["a1", "a2", "a3"], ["f1", "f2", "f3", "f4", "f5"], 7, never, never)).toStrictEqual(
			{
				kept: ["a1", "a2", "a3"],
				fetched: ["f1", "f2", "f3", "f4"],
			},
		);
	});

	it("stops the ordered walk at the cap and leaves no room for fetched rows", () =>
	{
		const ordered = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9"];
		expect(capOrganic(ordered, ["f1"], 7, never, never)).toStrictEqual(
			{
				kept: ["r1", "r2", "r3", "r4", "r5", "r6", "r7"],
				fetched: [],
			},
		);
	});

	it("fills the cap with yielding items only after fetched rows", () =>
	{
		const yields = (item: string) => item.startsWith("z");
		expect(
			{
				crowded: capOrganic(["a1", "z1", "z2"], ["f1", "f2"], 3, never, yields),
				roomy: capOrganic(["a1", "z1", "z2"], ["f1"], 3, never, yields),
			},
		).toStrictEqual(
			{
				crowded:
				{
					kept: ["a1"],
					fetched: ["f1", "f2"],
				},
				roomy:
				{
					kept: ["a1", "z1"],
					fetched: ["f1"],
				},
			},
		);
	});

	it("keeps uncounted items past the cap", () =>
	{
		const ordered = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "q"];
		expect(capOrganic(ordered, [], 7, (item) => item === "q", never)).toStrictEqual(
			{
				kept: ordered,
				fetched: [],
			},
		);
	});
});
