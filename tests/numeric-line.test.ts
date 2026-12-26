import {describe, expect, it} from "vite-plus/test";

import {isNumericLine, splitNumericLines} from "../src/lib/numeric-line";

describe("isNumericLine (upstream shared-41 DT)", () =>
{
	it("accepts a line that is only a number, phone, amount, date or percentage", () =>
	{
		const lines = [
			"1",
			"050-123-4567",
			"  +1 (555) 010-0000  ",
			"25%",
			"$1,000.00",
			"\u20AA50",
			"01/02/2000",
			"12:30",
			"5 -3",
			"1  2",
			"1\t 2",
			"/ 5",
			"1234) 5",
			"(50)",
			"5#",
			"#12345",
			"#1234567",
			"1#123456",
			"\u06F1\u06F2",
			"\uFF11\uFF12",
			"\u22125\u2030",
			"\u06F1\u066B\u06F5\u066A",
			" -1\u066C000 ",
		];
		expect(lines.filter((line) => !isNumericLine(line))).toStrictEqual([]);
	});

	it("rejects words, lists of numbers, sums, gaps, colours, markers and mixed Arabic separators", () =>
	{
		const lines = [
			"",
			"   ",
			"()",
			"10 kg",
			"`42`",
			"\u0661\u0662",
			"5.",
			"5 -",
			"1, 2",
			"3 + 4",
			"1 / 2",
			" / 5",
			"1\t2",
			"1   2",
			"#123456",
			"##123456",
			"5 #123456",
			"- 5",
			"* 5",
			"## 5",
			"1. 5",
			"12) 5",
			"50)",
			"1- 5",
			"1\u066B5 2",
			"$1\u066B5",
			"1.5\u066A",
		];
		expect(lines.filter((line) => isNumericLine(line))).toStrictEqual([]);
	});
});

describe("splitNumericLines (upstream shared-41 Jf)", () =>
{
	it("puts each numeric line, trimmed, in its own segment and keeps every other character between them", () =>
	{
		expect(["", "a\nb", "123", "a\n 12 \n34\n\nb\n56\n"].map((text) => splitNumericLines(text))).toStrictEqual([
			[],
			[
				{
					text: "a\nb",
					numeric: false,
				},
			],
			[
				{
					text: "123",
					numeric: true,
				},
			],
			[
				{
					text: "a\n ",
					numeric: false,
				},
				{
					text: "12",
					numeric: true,
				},
				{
					text: " \n",
					numeric: false,
				},
				{
					text: "34",
					numeric: true,
				},
				{
					text: "\n\nb\n",
					numeric: false,
				},
				{
					text: "56",
					numeric: true,
				},
				{
					text: "\n",
					numeric: false,
				},
			],
		]);
	});
});
