import {scanCssColors} from "../src/lib/css-color-chips";

const noFunctions = (): boolean => false;

describe("scanCssColors", () =>
{
	it("maps each line to its color literals, resolving custom properties", () =>
	{
		const lines = [
			"a { color: #f00; background: tomato; }",
			":root { --x: #00f }",
			"b { border-color: var(--x); font-family: red }",
			'/* #fff */ i { color: #12345; content: "red" } // color: red;',
			"u { background: linear-gradient(red, #0000ff80) !important }",
			":root { --chain: var(--x); --two: red; --two: blue; --many: red; --many: lime; --many: blue }",
			"s { color: var(--chain); fill: var(--two); stroke: var(--many); outline-color: var(--missing) }",
			`p { color: red; ${" ".repeat(1000)} }`,
		];

		expect(scanCssColors(lines, noFunctions)).toStrictEqual(
			new Map([
				[
					1,
					[
						{
							column: 11,
							word: "#f00",
							colors: ["#f00"],
						},
						{
							column: 29,
							word: "tomato",
							colors: ["tomato"],
						},
					],
				],
				[
					2,
					[
						{
							column: 13,
							word: "#00f",
							colors: ["#00f"],
						},
					],
				],
				[
					3,
					[
						{
							column: 18,
							word: "var",
							colors: ["#00f"],
						},
					],
				],
				[
					5,
					[
						{
							column: 32,
							word: "red",
							colors: ["red"],
						},
						{
							column: 37,
							word: "#0000ff80",
							colors: ["#0000ff80"],
						},
					],
				],
				[
					6,
					[
						{
							column: 17,
							word: "var",
							colors: ["#00f"],
						},
						{
							column: 34,
							word: "red",
							colors: ["red"],
						},
						{
							column: 46,
							word: "blue",
							colors: ["blue"],
						},
						{
							column: 60,
							word: "red",
							colors: ["red"],
						},
						{
							column: 73,
							word: "lime",
							colors: ["lime"],
						},
						{
							column: 87,
							word: "blue",
							colors: ["blue"],
						},
					],
				],
				[
					7,
					[
						{
							column: 11,
							word: "var",
							colors: ["#00f"],
						},
						{
							column: 31,
							word: "var",
							colors: ["red", "blue"],
						},
					],
				],
			]),
		);
	});

	it("asks the browser only about color functions made of known keywords", () =>
	{
		const asked = new Set<string>();
		const supports = (property: string, value: string): boolean =>
		{
			asked.add(`${property}: ${value}`);
			return value !== "rgb(1)";
		};

		expect(
			scanCssColors(
				["a { color: rgb(0  0 255); fill: rgb(1); stroke: rgb(banana); outline: calc(1px) solid }"],
				supports,
			),
		).toStrictEqual(
			new Map([
				[
					1,
					[
						{
							column: 11,
							word: "rgb",
							colors: ["rgb(0 0 255)"],
						},
					],
				],
			]),
		);
		expect(asked).toStrictEqual(new Set(["color: rgb(0 0 255)", "color: rgb(1)"]));
	});

	it("skips sources over 200,000 characters", () =>
	{
		const rule = "a { color: red }";
		const hits = new Map([
			[
				1,
				[
					{
						column: 11,
						word: "red",
						colors: ["red"],
					},
				],
			],
		]);

		expect(scanCssColors([rule, " ".repeat(200_000 - rule.length - 1)], noFunctions)).toStrictEqual(hits);
		expect(scanCssColors([rule, " ".repeat(200_000 - rule.length)], noFunctions)).toStrictEqual(new Map());
	});
});
