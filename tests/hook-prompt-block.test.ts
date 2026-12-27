import {describe, expect, it} from "vite-plus/test";
import {capDetails, parseHookMessage, splitHookWords} from "../src/lib/hook-prompt-block";

describe("parseHookMessage", () =>
{
	it("splits the CLI's block record into label, reason and original prompt", () =>
	{
		const content =
			"UserPromptSubmit operation blocked by hook:\n[cmd]: worker unreachable\n\n\nOriginal prompt: what's next?";
		expect(parseHookMessage(content)).toStrictEqual(
			{
				kind: "blocked",
				label: "UserPromptSubmit operation blocked by hook",
				reason: "[cmd]: worker unreachable",
				originalPrompt: "what's next?",
			},
		);
	});

	it("keeps the original prompt untrimmed", () =>
	{
		expect(
			parseHookMessage("UserPromptSubmit operation blocked by hook: no\n\nOriginal prompt:  hi \n"),
		).toStrictEqual(
			{
				kind: "blocked",
				label: "UserPromptSubmit operation blocked by hook",
				reason: "no",
				originalPrompt: " hi \n",
			},
		);
	});

	it("gives no originalPrompt key without the separator", () =>
	{
		expect(parseHookMessage("UserPromptSubmit operation blocked by hook:\nnope\n")).toStrictEqual(
			{
				kind: "blocked",
				label: "UserPromptSubmit operation blocked by hook",
				reason: "nope",
			},
		);
	});

	it("gives an empty reason when the hook said nothing", () =>
	{
		expect(parseHookMessage("UserPromptSubmit operation blocked by hook:\n\n\nOriginal prompt: x")).toStrictEqual(
			{
				kind: "blocked",
				label: "UserPromptSubmit operation blocked by hook",
				reason: "",
				originalPrompt: "x",
			},
		);
	});

	it("reads the UserPromptExpansion label", () =>
	{
		expect(parseHookMessage("UserPromptExpansion operation blocked by hook: busy")).toStrictEqual(
			{
				kind: "blocked",
				label: "UserPromptExpansion operation blocked by hook",
				reason: "busy",
			},
		);
	});

	it("reads a stopped message", () =>
	{
		expect(parseHookMessage("Operation stopped by hook: nope")).toStrictEqual(
			{
				kind: "stopped",
				label: "Operation stopped by hook",
				reason: "nope",
			},
		);
	});

	it("splits by the record's offsets, whatever the notice's wording", () =>
	{
		const blocked =
		{
			kind: "blocked",
			event: "UserPromptSubmit",
			reasonAt: 7,
		};
		const quoting = "Label:\nno\n\nOriginal prompt: x\n\nOriginal prompt: hi ";

		expect([
			parseHookMessage(
				quoting,
				{
					...blocked,
					promptAt: 48,
					contentLength: 51,
				},
			),
			parseHookMessage(
				"Label:\n no ",
				{
					...blocked,
					contentLength: 11,
				},
			),
			parseHookMessage(
				"Label:\n no ",
				{
					...blocked,
					kind: "stopped",
					contentLength: 11,
				},
			),
		]).toStrictEqual([
			{
				kind: "blocked",
				label: "Label",
				reason: "no\n\nOriginal prompt: x",
				originalPrompt: "hi ",
			},
			{
				kind: "blocked",
				label: "Label",
				reason: "no",
			},
			{
				kind: "stopped",
				label: "Label",
				reason: "no",
			},
		]);
	});

	it("falls back to the wording when the offsets don't fit the text", () =>
	{
		const content = "UserPromptSubmit operation blocked by hook:\nno\n\nOriginal prompt: hi";
		const fitting =
		{
			kind: "blocked",
			event: "UserPromptSubmit",
			reasonAt: 0,
			contentLength: content.length,
		};

		expect(
			[
				{
					...fitting,
					contentLength: content.length + 1,
				},
				{
					...fitting,
					reasonAt: content.length + 1,
				},
				{
					...fitting,
					promptAt: content.length + 1,
				},
				{
					...fitting,
					promptAt: 5,
				},
				{
					...fitting,
					kind: "test-kind",
				},
			].map((notice) => parseHookMessage(content, notice)),
		).toStrictEqual(
			Array.from(
				{
					length: 5,
				},
				() => (
				{
					kind: "blocked",
					label: "UserPromptSubmit operation blocked by hook",
					reason: "no",
					originalPrompt: "hi",
				}),
			),
		);
	});

	it("gives null for any other text", () =>
	{
		expect(parseHookMessage("hello")).toBeNull();
	});
});

describe("splitHookWords", () =>
{
	it("takes the last occurrence of the hook's words out of the reason", () =>
	{
		expect([
			splitHookWords(" [no]: no way: no \n\nafter ", " no "),
			splitHookWords("[cmd] no", "no"),
			splitHookWords("no", "no"),
			splitHookWords(" whole ", "absent"),
			splitHookWords(" whole ", "  "),
			splitHookWords(" whole ", undefined),
		]).toStrictEqual([
			{
				hint: "no",
				detail: "no]: no way\nafter",
			},
			{
				hint: "no",
				detail: "cmd]",
			},
			{
				hint: "no",
				detail: "",
			},
			{
				hint: "whole",
				detail: "",
			},
			{
				hint: "whole",
				detail: "",
			},
			{
				hint: "whole",
				detail: "",
			},
		]);
	});
});

describe("capDetails", () =>
{
	it("cuts text past 262144 chars and adds an ellipsis", () =>
	{
		const capped = capDetails("a".repeat(262145));
		expect(capped).toStrictEqual(`${"a".repeat(262144)}…`);
	});

	it("leaves text at the cap alone", () =>
	{
		const text = "a".repeat(262144);
		expect(capDetails(text)).toStrictEqual(text);
	});
});
