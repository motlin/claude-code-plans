import {describe, expect, it} from "vite-plus/test";

import {firstStrongDir, isPureLtrText} from "../src/lib/text-direction";

describe("firstStrongDir (upstream shared-33 Gz)", () =>
{
	it("returns the first strong direction within the limit", () =>
	{
		expect([
			firstStrongDir("123 abc"),
			firstStrongDir("١٢٣"),
			firstStrongDir("..."),
			firstStrongDir("12 ש a"),
			firstStrongDir("1234a", 4),
			firstStrongDir("‏"),
			firstStrongDir("‎"),
		]).toStrictEqual(["ltr", "rtl", undefined, "rtl", undefined, "rtl", "ltr"]);
	});
});

describe("isPureLtrText (upstream shared bq)", () =>
{
	it("needs a letter and nothing right-to-left", () =>
	{
		const texts = [
			"review",
			"",
			"404",
			"\u05E9\u05DC\u05D5\u05DD",
			"deploy-\u05E9\u05DC\u05D5\u05DD",
			"a\u200Fb",
			"a\u061Cb",
			"\u202Ereview",
		];
		expect(texts.filter(isPureLtrText)).toStrictEqual(["review"]);
	});
});
