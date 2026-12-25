import {describe, expect, it} from "vite-plus/test";
import {composePrompt, type ContextAttachment} from "../src/lib/context-attach";
import {cleanPromptParts} from "../src/lib/prompt-parts";

function text(value: string)
{
	return {
		kind: "text",
		text: value,
	};
}

describe("cleanPromptParts sent files", () =>
{
	it("peels the quoted file tokens a prompt starts with", () =>
	{
		expect(
			['@"src/a b.ts" @"docs/"\nPlease look', '@"README.md"', '@"C:\\alice\\"\n\n@"a.ts" hi'].map(
				cleanPromptParts,
			),
		).toStrictEqual([
			{
				replyQuote: null,
				snippets: [],
				annotations: [],
				files: [
					{
						path: "src/a b.ts",
						fileName: "a b.ts",
						isDirectory: false,
					},
					{
						path: "docs/",
						fileName: "docs",
						isDirectory: true,
					},
				],
				pieces: [text("Please look")],
			},
			{
				replyQuote: null,
				snippets: [],
				annotations: [],
				files: [
					{
						path: "README.md",
						fileName: "README.md",
						isDirectory: false,
					},
				],
				pieces: [],
			},
			{
				replyQuote: null,
				snippets: [],
				annotations: [],
				files: [
					{
						path: "C:\\alice\\",
						fileName: "alice",
						isDirectory: true,
					},
				],
				pieces: [text('@"a.ts" hi')],
			},
		]);
	});

	it("leaves every other mention in the text", () =>
	{
		const prompts = ['see @"a.ts"', "@a.ts hi", '@"a.ts"x'];

		expect(prompts.map(cleanPromptParts)).toStrictEqual(
			prompts.map((prompt) => (
			{
				replyQuote: null,
				snippets: [],
				annotations: [],
				files: [],
				pieces: [text(prompt)],
			})),
		);
	});

	it("reads the tokens once the attach blocks and diff comments are removed, from the first text run only", () =>
	{
		const file =
		{
			path: "a.ts",
			fileName: "a.ts",
			isDirectory: false,
		};

		expect(
			[
				'<!-- attach -->\n> crab\n\n@"a.ts"\nhi',
				'In `src/bob.ts` at line 3:\n```\ncode\n```\nfix this\n\n\n@"a.ts"\nhi',
				'<!-- reply 2 -->\n> q1\n\n@"a.ts" c1\n\n<!-- reply -->\n> q2\n\n@"b.ts" c2',
			].map((prompt) =>
			{
				const {files, pieces, snippets, annotations} = cleanPromptParts(prompt);
				return {
					files,
					pieces,
					snippets: snippets.length,
					annotations: annotations.length,
				};
			}),
		).toStrictEqual([
			{
				files: [file],
				pieces: [text("hi")],
				snippets: 1,
				annotations: 0,
			},
			{
				files: [file],
				pieces: [text("hi")],
				snippets: 0,
				annotations: 1,
			},
			{
				files: [file],
				pieces: [
					text("c1"),
					{
						kind: "quote",
						text: "q2",
					},
					text('@"b.ts" c2'),
				],
				snippets: 0,
				annotations: 0,
			},
		]);
	});

	it("reads the reply lead that follows the file mentions a prompt starts with", () =>
	{
		const reply = (quote: string, comment: string): ContextAttachment => (
		{
			kind: "excerpt",
			text: quote,
			comment,
		});
		const composed = composePrompt(
			"p",
			[
				reply("q1", "c1"),
				{
					kind: "file",
					path: "/tmp/alice/a b.ts",
				},
				{
					kind: "file",
					path: "b.ts",
					range:
					{
						start: 1,
						end: 3,
					},
					text: "x\n\n```\n<!-- reply 1 -->\n> y",
				},
				reply("q2", "c2"),
			],
			[],
		);
		const replyParts = [
			text("c1"),
			{
				kind: "quote",
				text: "q2",
			},
			text("c2"),
			text("p"),
		];

		expect(
			[composed, `@"a.ts" @"docs/"\n${composePrompt("p", [reply("q1", "c1"), reply("q2", "c2")], [])}`].map(
				cleanPromptParts,
			),
		).toStrictEqual([
			{
				replyQuote: "q1",
				snippets: [],
				annotations: [],
				files: [],
				pieces: [
					text("@/tmp/alice/a b.ts\n\n@b.ts#L1-3\n````\nx\n\n```\n<!-- reply 1 -->\n> y\n````"),
					...replyParts,
				],
			},
			{
				replyQuote: "q1",
				snippets: [],
				annotations: [],
				files: [
					{
						path: "a.ts",
						fileName: "a.ts",
						isDirectory: false,
					},
					{
						path: "docs/",
						fileName: "docs",
						isDirectory: true,
					},
				],
				pieces: replyParts,
			},
		]);
	});
});
