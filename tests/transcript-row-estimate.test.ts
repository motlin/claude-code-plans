import {describe, expect, it} from "vite-plus/test";
import {COMPACT_ROW_PROFILE, estimateEntryHeight, estimateTextHeight} from "../src/lib/transcript-row-estimate";

const FENCE = "```";
const TEN_LINES = Array.from(
	{
		length: 10,
	},
	() => "x",
);
/** 150 characters: two rows of an 80-column fence, three once the Run control narrows it to 70. */
const LONG_CODE_LINE = "x".repeat(150);

function fenced(language: string, lines: string[]): string
{
	return [FENCE + language, ...lines, FENCE].join("\n");
}

function markdownHeight(text: string): number
{
	return estimateTextHeight(
		text,
		{
			charsPerLine: 102,
			linePx: 20,
			markdown: true,
			code:
			{
				charsPerLine: 80,
				shellCharsPerLine: 70,
				linePx: 17,
				padPx: 0,
			},
		},
	);
}

describe("transcript row estimate", () =>
{
	it("counts wrapped lines, fences, blank lines and table rows as upstream's r7 does", () =>
	{
		expect(
			{
				fortyLines: markdownHeight(
					Array.from(
						{
							length: 40,
						},
						() => "a",
					).join("\n"),
				),
				fortyLinesAndTrailingNewline: markdownHeight("a\n".repeat(40)),
				wrappedLine: markdownHeight("x".repeat(300)),
				tenLineFence: markdownHeight(fenced("ts", TEN_LINES)),
				wrappedCode: markdownHeight(fenced("ts", [LONG_CODE_LINE])),
				wrappedShell: markdownHeight(fenced("bash", [LONG_CODE_LINE])),
				wrappedBangCommand: markdownHeight(fenced("", [`!${LONG_CODE_LINE}`])),
				wrappedKnownCommand: markdownHeight(fenced("text", [`git ${LONG_CODE_LINE}`])),
				capped: markdownHeight("x".repeat(102 * 200)),
				blankLine: markdownHeight("a\n\nb"),
				tableRow: markdownHeight("| a |"),
				empty: markdownHeight(""),
			},
		).toStrictEqual(
			{
				fortyLines: 800,
				fortyLinesAndTrailingNewline: 810,
				wrappedLine: 3 * 20,
				tenLineFence: 2 * 10 + 10 * 17,
				wrappedCode: 2 * 10 + 2 * 17,
				wrappedShell: 2 * 10 + 3 * 17,
				wrappedBangCommand: 2 * 10 + 3 * 17,
				wrappedKnownCommand: 2 * 10 + 3 * 17,
				capped: 200 * 20,
				blankLine: 20 + 10 + 20,
				tableRow: 20 + 8,
				empty: 20,
			},
		);
	});

	it("estimates a row from its kind and text at the current width", () =>
	{
		const estimate = (kind: string, text?: string, widthChars = 102): number =>
			estimateEntryHeight(
				text === undefined
					?
						{
							kind,
						}
					:
						{
							kind,
							text,
						},
				widthChars,
				COMPACT_ROW_PROFILE,
			);

		expect(
			{
				chapter: estimate("assistant_other", "Opening moves"),
				tool: estimate("assistant_tool"),
				replyWithoutText: estimate("assistant_text"),
				shortReply: estimate("assistant_text", "a"),
				// 94 characters per line at 102 columns, 32 at 40.
				longReply: estimate("assistant_text", "x".repeat(300)),
				longReplyOnPhone: estimate("assistant_text", "x".repeat(300), 40),
				// The fence brings its 8px padding on each side.
				fencedReply: estimate("assistant_text", fenced("ts", TEN_LINES)),
				// The paragraph gap is one 10.5px em, of which the blank line already counted 10.
				paragraphs: estimate("assistant_text", "a\n\nb"),
				cappedReply: estimate("assistant_text", "x".repeat(100_000)),
				shortPrompt: estimate("human", "a"),
				clampedPrompt: estimate("human", "a\n".repeat(40)),
			},
		).toStrictEqual(
			{
				chapter: 48,
				tool: 320,
				replyWithoutText: 320,
				shortReply: 16 + 20,
				longReply: 16 + 4 * 20,
				longReplyOnPhone: 16 + 10 * 20,
				fencedReply: 16 + 2 * 10 + 2 * 8 + 10 * 17,
				paragraphs: 16 + 50 + 0.5,
				cappedReply: 16 + 4000,
				shortPrompt: 49 + 20 + 10,
				clampedPrompt: 49 + 256 + 10,
			},
		);
	});
});
