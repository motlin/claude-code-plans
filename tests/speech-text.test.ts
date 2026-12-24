import {describe, expect, it} from "vite-plus/test";
import {focusReplies} from "../src/lib/focus-view";
import {focusSpokenText, speechText} from "../src/lib/speech-text";
import type {ToolResultInfo} from "../src/lib/sessions";
import type {MessageSessionLine} from "../src/lib/transcript";

function assistantLine(
	lineIndex: number,
	block: Extract<NonNullable<MessageSessionLine["message"]>["content"], unknown[]>[number],
): MessageSessionLine
{
	return {
		type: "assistant",
		lineIndex,
		message:
		{
			role: "assistant",
			content: [block],
		},
	};
}

describe("speechText", () =>
{
	it("prepares markdown as upstream does before reading it aloud", () =>
	{
		const markdown = [
			"# Example **plan** for _the_ `src/a.ts` file",
			"",
			"See [the docs](https://example.com/docs) and ![a diagram](diagram.png).",
			"",
			"```ts",
			"const a = 1;",
			"```",
			"",
			"",
			"",
			"| Name | Value |",
			"|:-----|------:|",
			"| one | 1 |",
			"",
			"Visit https://example.com/a_b or ~/projects/example/src/a.ts, ***now*** __please__ snake_case_name.",
		].join("\n");

		expect(speechText(markdown)).toBe(
			[
				"Example plan for the src/a.ts file",
				"",
				"See the docs and a diagram.",
				"",
				" (code block) ",
				"",
				"  Name   Value  ",
				"",
				"  one   1  ",
				"",
				"Visit https://example.com/a_b or ~/projects/example/src/a.ts, now please snake_case_name.",
			].join("\n"),
		);
	});

	it("speaks only a finished turn's closing reply in Focus, and all of a turn still running", () =>
	{
		const lines = [
			assistantLine(
				0,
				{
					type: "text",
					text: "Fabricated narration.",
				},
			),
			assistantLine(
				1,
				{
					type: "tool_use",
					id: "toolu-1",
					name: "Bash",
					input:
					{
						command: "fabricated-command",
					},
				},
			),
			assistantLine(
				2,
				{
					type: "text",
					text: "Fabricated **answer**.",
				},
			),
		];
		const results = new Map<string, ToolResultInfo>([
			[
				"toolu-1",
				{
					result: "fabricated output",
					isError: false,
					resultUuid: "result-1",
				},
			],
		]);
		const spoken = (responding: boolean) =>
			speechText(focusSpokenText(lines, focusReplies(lines, results, responding), "Fabricated whole turn."));

		expect(
			{
				finished: spoken(false),
				running: spoken(true),
			},
		).toStrictEqual(
			{
				finished: "Fabricated answer.",
				running: "Fabricated whole turn.",
			},
		);
	});

	it("is empty for whitespace-only markdown", () =>
	{
		expect(speechText("\n\n  \n")).toBe("");
	});
});
