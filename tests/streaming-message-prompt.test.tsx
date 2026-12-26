// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {StreamingMessage} from "../src/components/streaming-message";
import {MARKDOWN_ROOT_CLASS} from "../src/components/markdown-article";
import {brText} from "./helpers/br-text";

afterEach(cleanup);

describe("StreamingMessage", () =>
{
	it("draws the pending prompt as a user bubble does: verbatim text with inline code chips, and the reply in the settled prose root", () =>
	{
		Element.prototype.scrollIntoView = () =>
		{
		};
		const {container} = render(
			<StreamingMessage
				text={"| a | b |\n| - | - |\n| 1 | 2 |"}
				isComplete={false}
				sentPrompt={"From github.com:x\n * branch   main   -> FETCH_HEAD\nrun `just release`"}
			/>,
		);
		const bubble = container.querySelector(".user-message-bubble");

		expect(
			{
				paragraphs: Array.from(bubble?.querySelectorAll("p") ?? [], (paragraph) => brText(paragraph)),
				lists: bubble?.querySelectorAll("ul, ol").length,
				code: Array.from(bubble?.querySelectorAll("code") ?? [], (code) => code.textContent),
				replyTableRoot: container.querySelector(".markdown-table-wrapper")?.closest("article")?.className,
			},
		).toStrictEqual(
			{
				paragraphs: ["From github.com:x\n * branch   main   -> FETCH_HEAD\nrun just release"],
				lists: 0,
				code: ["just release"],
				replyTableRoot: MARKDOWN_ROOT_CLASS,
			},
		);
	});
});
