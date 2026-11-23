import {describe, expect, it} from "vite-plus/test";
import {blockEnd} from "./css-rule";

describe("blockEnd", () =>
{
	it("finds the brace closing the block opened at or after `from`, skipping braces in comments, strings and nested blocks", () =>
	{
		const css = [
			"a { color: red; }",
			".b",
			"{",
			"\t/* paints {primary,secondary} */",
			'\tcontent: "}";',
			"\t&:hover { color: blue; }",
			"}",
			".c { unterminated: yes;",
		].join("\n");
		const b = css.indexOf(".b");

		expect(
			{
				a: css.slice(0, blockEnd(css, 0) + 1),
				b: css.slice(b, blockEnd(css, b) + 1),
				unterminated: blockEnd(css, css.indexOf(".c")),
				noBlock: blockEnd("a", 0),
			},
		).toStrictEqual(
			{
				a: "a { color: red; }",
				b: '.b\n{\n\t/* paints {primary,secondary} */\n\tcontent: "}";\n\t&:hover { color: blue; }\n}',
				unterminated: -1,
				noBlock: -1,
			},
		);
	});
});
