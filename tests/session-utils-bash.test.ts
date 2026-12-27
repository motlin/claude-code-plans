import {describe, expect, it} from "vite-plus/test";
import {parseBashInput, parseBashOutput} from "../src/lib/session-utils";

describe("parseBashInput", () =>
{
	it("trims the command and keeps its entities as typed", () =>
	{
		expect(
			["<bash-input> ls -la </bash-input>", "<bash-input>a &amp; b</bash-input>", "ls -la"].map(parseBashInput),
		).toStrictEqual([
			{
				command: "ls -la",
			},
			{
				command: "a &amp; b",
			},
			null,
		]);
	});
});

describe("parseBashOutput", () =>
{
	it.each([
		["decodes entities", "a &lt;b&gt; &amp;&amp; c", "a <b> && c"],
		["decodes an escaped entity once", "&amp;lt;", "&lt;"],
		["drops blank edges but keeps the first line's indent", "\n\n  two\nthree\n\n", "  two\nthree"],
		["unwraps saved output without decoding it", "<persisted-output>\nkept &lt;\n</persisted-output>", "kept &lt;"],
		["empties blank output", " \n\t\n ", ""],
	])("%s", (_name, tagged, cleaned) =>
	{
		expect([
			parseBashOutput(`<bash-stdout>${tagged}</bash-stdout><bash-stderr></bash-stderr>`),
			parseBashOutput(`<bash-stdout></bash-stdout><bash-stderr>${tagged}</bash-stderr>`),
		]).toStrictEqual([
			{
				stdout: cleaned,
				stderr: "",
			},
			{
				stdout: "",
				stderr: cleaned,
			},
		]);
	});
});
