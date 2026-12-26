// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {act, cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {MARKDOWN_ROOT_CLASS} from "../src/components/markdown-article";
import {MarkdownEditor} from "../src/components/markdown-editor";
import {compileAll} from "./helpers/tailwind-design-system";
import {markdownCss} from "./markdown-css";

const MARKDOWN = `# Heading

Text with \`code\` and a [link](https://example.com).

- Item

* [ ] Task

> Quote

| Right | Center |
| ----: | :----: |
| 1     | 2      |
`;

/** The editor's own stylesheet, the article's, and the utilities on the content element, in one sheet jsdom can cascade. */
async function addStyles(content: Element): Promise<HTMLStyleElement>
{
	const article = markdownCss
		.replaceAll(/:global\(((?:[^()]|\([^()]*\))*)\)/g, "$1")
		.replaceAll(".markdown", `.${MARKDOWN_ROOT_CLASS.split(" ")[0]}`);
	const utilities = Object.values(await compileAll([...content.classList])).filter((rule) => rule !== null);
	const style = document.createElement("style");
	style.textContent = [
		":root { --spacing: 0.25rem; }",
		readFileSync("node_modules/@mdxeditor/editor/dist/style.css", "utf8"),
		article,
		...utilities,
	].join("\n");
	document.head.append(style);
	return style;
}

let style: HTMLStyleElement | undefined;

afterEach(() =>
{
	cleanup();
	style?.remove();
});

describe("markdown editor", () =>
{
	it("draws its content as the preview's markdown article, leaving the toolbar, check boxes and table controls alone", async () =>
	{
		const {container} = render(<MarkdownEditor markdown={MARKDOWN} onChange={() => undefined} />);
		// Table cells mount their own editors in an effect.
		await act(async () => Promise.resolve());
		style = await addStyles(container.querySelector("[contenteditable]")!);
		const computed = (selector: string, ...properties: string[]) =>
		{
			const styles = getComputedStyle(container.querySelector(selector)!);
			return properties.map((property) => styles.getPropertyValue(property));
		};

		expect(
			{
				content: computed("[contenteditable]", "display", "gap", "padding-left"),
				heading: computed("h1", "font-size", "line-height", "font-weight"),
				paragraph: computed("p", "margin-top", "white-space"),
				link: computed("a", "text-decoration-line", "text-underline-offset"),
				code: computed("code", "font-size", "padding-left"),
				codeInner: computed("code > span", "font-size", "padding-left"),
				list: computed("ul", "list-style-type", "padding-inline-start"),
				item: computed("li:not([role])", "padding-inline-start"),
				checkItem: computed("li[role=checkbox]", "padding-inline-start", "list-style-type"),
				quote: computed("blockquote", "padding-left", "margin-left"),
				rightCell: computed("tbody th:nth-child(2)", "text-align", "font-size"),
				centerCell: computed("tbody td:nth-child(3)", "text-align", "font-size"),
				tableControl: computed("thead th:nth-child(2)", "padding-left", "border-bottom-width"),
				toolbar: computed("[role=toolbar]", "display", "gap", "font-size"),
			},
		).toStrictEqual(
			{
				content: ["flex", "7px", "12px"],
				heading: ["18px", "24px", "600"],
				paragraph: ["0px", "pre-wrap"],
				link: ["underline", "3px"],
				code: ["12.6px", "3.15px"],
				codeInner: ["12.6px", "0px"],
				list: ["disc", "28px"],
				item: ["7px"],
				checkItem: ["24px", "none"],
				quote: ["14px", "7px"],
				rightCell: ["right", "14px"],
				centerCell: ["center", "14px"],
				tableControl: ["0px", "0px"],
				toolbar: ["flex", "4px", "16px"],
			},
		);
	});
});
