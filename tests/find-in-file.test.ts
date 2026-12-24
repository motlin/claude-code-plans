import {describe, expect, it} from "vite-plus/test";

import
{
	fileFindMatcher,
	findCounterText,
	findMatches,
	firstMatchFromLine,
	lineOfMatch,
	lineMatchOffsets,
	stepMatch,
} from "../src/lib/find-in-file";

describe("findMatches", () =>
{
	it("returns no ranges for an empty query", () =>
	{
		expect(findMatches("anything", "")).toStrictEqual([]);
	});

	it("returns the exact range of every non-overlapping match", () =>
	{
		expect(findMatches("aaaa needle aaaa", "aa")).toStrictEqual([
			{
				start: 0,
				end: 2,
			},
			{
				start: 2,
				end: 4,
			},
			{
				start: 12,
				end: 14,
			},
			{
				start: 14,
				end: 16,
			},
		]);
	});

	it("ignores case when the query is all lowercase", () =>
	{
		expect(findMatches("Foo foo FOO", "foo")).toStrictEqual([
			{
				start: 0,
				end: 3,
			},
			{
				start: 4,
				end: 7,
			},
			{
				start: 8,
				end: 11,
			},
		]);
	});

	it("ignores case even when the query has an uppercase letter", () =>
	{
		expect(findMatches("a foo FOO", "Foo")).toStrictEqual([
			{
				start: 2,
				end: 5,
			},
			{
				start: 6,
				end: 9,
			},
		]);
	});

	it("treats regex metacharacters literally", () =>
	{
		expect(findMatches("a.b axb (a.b)", "(a.b)")).toStrictEqual([
			{
				start: 8,
				end: 13,
			},
		]);
	});

	it("returns no ranges when nothing matches", () =>
	{
		expect(findMatches("haystack", "needle")).toStrictEqual([]);
	});
});

describe("fileFindMatcher", () =>
{
	const none =
	{
		matchCase: false,
		wholeWord: false,
		regexp: false,
	};
	const matchCase =
	{
		...none,
		matchCase: true,
	};
	const wholeWord =
	{
		...none,
		wholeWord: true,
	};
	const regexp =
	{
		...none,
		regexp: true,
	};

	it.each([
		[
			"plain search ignores case whatever the query",
			"Foo",
			none,
			"a foo FOO",
			[
				[2, 5],
				[6, 9],
			],
		],
		["plain search keeps offsets after a letter whose lowercase is longer", "foo", none, "İ Foo", [[2, 5]]],
		[
			"plain search folds a word-final sigma like any other",
			"ΟΣ",
			none,
			"οσ ΟΣ",
			[
				[0, 2],
				[3, 5],
			],
		],
		["match case is exact", "Foo", matchCase, "a foo Foo", [[6, 9]]],
		["whole word uses Unicode word boundaries", "foo", wholeWord, "food foo éfoo", [[5, 8]]],
		[
			"whole word treats a trailing combining mark as part of the word",
			"foo",
			wholeWord,
			"foo\u0301 foo",
			[[5, 8]],
		],
		["whole word needs no boundary beside a non-word character", "(a", wholeWord, "x(a) (ab", [[1, 3]]],
		["whole word escapes the query", "a.b", wholeWord, "axb a.b", [[4, 7]]],
		[
			"whole word and match case combine",
			"Foo",
			{
				...matchCase,
				wholeWord: true,
			},
			"foo Foo Food",
			[[4, 7]],
		],
		["regexp patterns run as written", "f.o", regexp, "fxo", [[0, 3]]],
		["regexp ignores case without match case", "F.O", regexp, "fxo", [[0, 3]]],
		[
			"regexp with whole word bounds every alternative",
			"a|bc",
			{
				...regexp,
				wholeWord: true,
			},
			"ab bc a",
			[
				[3, 5],
				[6, 7],
			],
		],
		["zero-length regexp matches are skipped", "x*", regexp, "a😀xb", [[3, 4]]],
		["regexp searches a 1000-character line", "a$", regexp, "a".repeat(1000), [[999, 1000]]],
		["regexp skips a line over 1000 characters", "a", regexp, "a".repeat(1001), []],
		["plain search covers a line over 1000 characters", "b", none, `${"a".repeat(1001)}b`, [[1001, 1002]]],
	])("%s", (_name, query, options, line, expected) =>
	{
		const matcher = fileFindMatcher(query, options);
		expect(
			{
				isRegExp: matcher?.isRegExp,
				matches: matcher?.(line),
			},
		).toStrictEqual(
			{
				isRegExp: options.regexp,
				matches: expected,
			},
		);
	});

	it.each([
		["an empty query", "", none],
		["an empty regexp", "", regexp],
		["a multi-line query with regexp off", "a\nb", none],
		["a multi-line whole-word query", "a\nb", wholeWord],
		["an invalid regexp", "(", regexp],
		[
			"an invalid regexp that wrapping would balance",
			"a)(b",
			{
				...regexp,
				wholeWord: true,
			},
		],
	])("has no matcher for %s", (_name, query, options) =>
	{
		expect(fileFindMatcher(query, options)).toBeNull();
	});
});

describe("lineMatchOffsets", () =>
{
	it("gives each line the global index of its first match", () =>
	{
		expect(lineMatchOffsets("foo foo\nbar\nfoo", "foo")).toStrictEqual(
			{
				offsets: [0, 2, 2],
				total: 3,
			},
		);
	});
});

describe("findCounterText", () =>
{
	it.each([
		[0, 0, "No results"],
		[0, 3, "1 of 3"],
		[2, 3, "3 of 3"],
	])("active %i of %i → %j", (active, total, expected) =>
	{
		expect(findCounterText(active, total)).toBe(expected);
	});
});

describe("stepMatch", () =>
{
	it.each([
		[0, 3, 1, 1],
		[2, 3, 1, 0],
		[0, 3, -1, 2],
		[0, 0, 1, 0],
	])("from %i of %i by %i → %i", (active, total, direction, expected) =>
	{
		expect(stepMatch(active, total, direction as 1 | -1)).toBe(expected);
	});
});

describe("lineOfMatch", () =>
{
	it.each([
		[0, 1],
		[1, 1],
		[2, 3],
	])("match %i sits on line %i", (index, expected) =>
	{
		expect(lineOfMatch([0, 2, 2], index)).toBe(expected);
	});
});

describe("firstMatchFromLine", () =>
{
	it.each([
		[1, 0],
		[2, 2],
		[3, 2],
		[4, 0],
		[9, 0],
	])("line %i → match %i", (line, expected) =>
	{
		expect(
			firstMatchFromLine(
				{
					offsets: [0, 2, 2, 3],
					total: 3,
				},
				line,
			),
		).toBe(expected);
	});
});
