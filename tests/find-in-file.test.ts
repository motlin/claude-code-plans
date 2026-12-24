import {describe, expect, it} from "vite-plus/test";

import
{
	type FindStatus,
	fileFindMatcher,
	findMatches,
	findStatusText,
	firstMatchFromLine,
	foldCase,
	lineOfMatch,
	lineMatchOffsets,
	scanFileFind,
	scanPlainFind,
	stepFileFind,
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

describe("scanFileFind", () =>
{
	const matchCase =
	{
		matchCase: true,
		wholeWord: false,
		regexp: false,
	};
	const regexp =
	{
		matchCase: false,
		wholeWord: false,
		regexp: true,
	};

	function matcherFor(query: string, options: typeof regexp)
	{
		const matcher = fileFindMatcher(query, options);
		if (matcher === null) throw new Error(`No matcher for ${query}`);
		return matcher;
	}

	/** A clock that reads each of `times` in turn, and throws once they run out. */
	function clock(...times: number[])
	{
		return () =>
		{
			const time = times.shift();
			if (time === undefined) throw new Error("The scan read the clock too often");
			return time;
		};
	}

	it.each([
		["strips a carriage return", "a$", regexp, "a\r\nba\na", [1, 2, 3], false],
		["lists a line once per match", "a", matchCase, "aa\nb\na\n", [1, 1, 3], false],
		["skips and flags a long line", "a", regexp, `a\n${"a".repeat(1001)}\na`, [1, 3], true],
		["does not count a carriage return as length", "a$", regexp, `${"a".repeat(1000)}\r\n`, [1], false],
		["searches long lines without regexp", "b", matchCase, `${"a".repeat(1001)}b`, [1], false],
	])("%s", (_name, query, options, content, lines, longLines) =>
	{
		expect(scanFileFind(content, matcherFor(query, options))).toStrictEqual(
			{
				lines,
				longLines,
				waiting: [],
				resume: null,
			},
		);
	});

	it("pauses a regexp scan after 250 ms and finishes from the resume point", () =>
	{
		const content = "a\r\nba\na";
		const matcher = matcherFor("a", regexp);
		const paused = scanFileFind(
			content,
			matcher,
			{
				now: clock(1000, 1000, 1249, 1250),
			},
		);
		expect(paused).toStrictEqual(
			{
				lines: [1, 2],
				longLines: false,
				waiting: [],
				resume:
				{
					from: 6,
					line: 3,
				},
			},
		);
		const finished = scanFileFind(
			content,
			matcher,
			{
				previous: paused,
				now: clock(2000, 2000),
			},
		);
		expect(
			{
				paused: paused.lines,
				finished,
			},
		).toStrictEqual(
			{
				paused: [1, 2],
				finished:
				{
					lines: [1, 2, 3],
					longLines: false,
					waiting: [],
					resume: null,
				},
			},
		);
	});

	it("has no budget without regexp", () =>
	{
		expect(
			scanFileFind(
				"a\na",
				matcherFor("a", matchCase),
				{
					now: clock(),
				},
			),
		).toStrictEqual(
			{
				lines: [1, 2],
				longLines: false,
				waiting: [],
				resume: null,
			},
		);
	});

	it("lists each line the matcher still awaits, and carries the list past a pause", () =>
	{
		const answered = matcherFor("a", regexp);
		const matcher = Object.assign(
			(line: string) => answered(line),
			answered,
			{
				awaits: (line: string) => line.startsWith("b"),
			},
		);
		const paused = scanFileFind(
			"b\na\nb2",
			matcher,
			{
				now: clock(1000, 1000, 1000, 1250),
			},
		);
		const finished = scanFileFind(
			"b\na\nb2",
			matcher,
			{
				previous: paused,
				now: clock(2000, 2000),
			},
		);
		expect(
			{
				paused,
				finished,
			},
		).toStrictEqual(
			{
				paused:
				{
					lines: [2],
					longLines: false,
					waiting: [1],
					resume:
					{
						from: 4,
						line: 3,
					},
				},
				finished:
				{
					lines: [2],
					longLines: false,
					waiting: [1, 3],
					resume: null,
				},
			},
		);
	});

	it("stops at the match limit", () =>
	{
		expect(
			scanFileFind(
				"a\naaa\na",
				matcherFor("a", regexp),
				{
					limit: 3,
				},
			),
		).toStrictEqual(
			{
				lines: [1, 2, 2],
				longLines: false,
				waiting: [],
				resume: null,
			},
		);
	});
});

describe("scanPlainFind", () =>
{
	it.each([
		["ignores case", "Foo\n\nfoo FOO\r\nbar", "fOO", undefined, [1, 3, 3]],
		["stops at the match limit", "aa\na\na", "a", 3, [1, 1, 2]],
		["an empty query matches nothing", "a", "", undefined, []],
		["a multi-line query matches nothing", "a\nb", "a\nb", undefined, []],
	])("%s", (_name, content, query, limit, expected) =>
	{
		expect(scanPlainFind(foldCase(content), query, limit)).toStrictEqual(expected);
	});
});

describe("stepFileFind", () =>
{
	it.each([
		["next", 0, 3, false, false, 1, 1, false],
		["next wraps at the last match", 2, 3, false, false, 1, 0, false],
		["previous wraps at the first match", 0, 3, false, false, -1, 2, false],
		["next with no current match", -1, 3, false, false, 1, 0, false],
		["previous with no current match", -1, 3, false, false, -1, 2, false],
		["no matches", -1, 0, false, false, 1, -1, false],
		["next while paused before the last match", 1, 3, true, false, 1, 2, false],
		["next while paused at the last match resumes", 2, 3, true, false, 1, 2, true],
		["next while paused with no matches resumes", -1, 0, true, false, 1, -1, true],
		["previous while paused never resumes", 2, 3, true, false, -1, 1, false],
		["next while waiting before the last match", 1, 3, false, true, 1, 2, false],
		["next while waiting at the last match stays put", 2, 3, false, true, 1, 2, false],
		["next while waiting with no matches stays put", -1, 0, false, true, 1, -1, false],
		["next while paused and waiting at the last match resumes", 2, 3, true, true, 1, 2, true],
		["previous while waiting wraps at the first match", 0, 3, false, true, -1, 2, false],
	])("%s", (_name, index, count, partial, waiting, direction, expectedIndex, resume) =>
	{
		expect(
			stepFileFind(
				{
					index,
					count,
					partial,
					waiting,
				},
				direction as 1 | -1,
			),
		).toStrictEqual(
			{
				index: expectedIndex,
				resume,
			},
		);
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

describe("findStatusText", () =>
{
	const thirdOfTwelve: FindStatus =
	{
		query: "needle",
		invalid: false,
		refused: false,
		index: 2,
		count: 12,
		partial: false,
		waiting: false,
		longLines: false,
		leftOut: null,
	};
	const noMatches: Partial<FindStatus> =
	{
		index: -1,
		count: 0,
	};
	const everyFlag: Partial<FindStatus> =
	{
		partial: true,
		waiting: true,
		longLines: true,
		leftOut: "Some matches left out",
	};

	it.each<[string, Partial<FindStatus>, string]>([
		[
			"an empty query wins over everything",
			{
				...everyFlag,
				query: "",
				invalid: true,
				refused: true,
			},
			"",
		],
		[
			"an invalid pattern wins over a refused one and over matches",
			{
				...everyFlag,
				invalid: true,
				refused: true,
			},
			"Invalid regular expression",
		],
		[
			"a refused pattern wins over matches",
			{
				...everyFlag,
				refused: true,
			},
			"Search took too long. Try a simpler pattern.",
		],
		["a current match", {}, "3 of 12"],
		[
			"no current match",
			{
				index: -1,
			},
			"0 of 12",
		],
		[
			"grouped digits",
			{
				index: 1233,
				count: 5678,
			},
			"1,234 of 5,678",
		],
		[
			"a paused scan",
			{
				partial: true,
			},
			"3 of 12+",
		],
		[
			"lines still waiting",
			{
				waiting: true,
			},
			"3 of 12+",
		],
		[
			"skipped long lines",
			{
				longLines: true,
			},
			"3 of 12+",
		],
		[
			"matches left out",
			{
				leftOut: "Some matches left out",
			},
			"3 of 12+",
		],
		[
			"one match below the limit",
			{
				count: 999_999,
			},
			"3 of 999,999",
		],
		[
			"the match limit",
			{
				count: 1_000_000,
			},
			"3 of 1,000,000+",
		],
		[
			"no matches while waiting",
			{
				...everyFlag,
				...noMatches,
			},
			"",
		],
		[
			"no matches in a paused scan",
			{
				...everyFlag,
				...noMatches,
				waiting: false,
			},
			"Search paused. Select Next match to continue.",
		],
		[
			"no matches outside long lines",
			{
				...everyFlag,
				...noMatches,
				waiting: false,
				partial: false,
			},
			"Long lines not searched",
		],
		[
			"no matches with some left out",
			{
				...noMatches,
				leftOut: "Some matches left out",
			},
			"Some matches left out",
		],
		["no matches", noMatches, "No results"],
	])("%s", (_name, status, expected) =>
	{
		expect(
			findStatusText(
				{
					...thirdOfTwelve,
					...status,
				},
				"en-US",
			),
		).toBe(expected);
	});

	it("groups digits for the locale", () =>
	{
		expect(
			findStatusText(
				{
					...thirdOfTwelve,
					count: 1_000_000,
				},
				"de-DE",
			),
		).toBe("3 of 1.000.000+");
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
