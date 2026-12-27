// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {MARKDOWN_ROOT_CLASS} from "../src/components/markdown-article";
import {MarkdownEditor} from "../src/components/markdown-editor";
import {blockEnd, ruleStart} from "./css-rule";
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

const globalsCss = readFileSync("src/styles/globals.css", "utf8");

/** The app's color tokens: the first top-level rule of `selector` in globals.css. */
function tokens(selector: string): string
{
	const start = ruleStart(globalsCss, `\n${selector}`);
	return globalsCss.slice(start, blockEnd(globalsCss, start) + 1);
}

/**
 * The app's tokens, the article's stylesheet, the editor's, which load after it with the lazy editor, and the content
 * element's utilities, in one sheet jsdom can cascade.
 */
async function addStyles(content: Element): Promise<HTMLStyleElement>
{
	const article = markdownCss
		.replaceAll(/:global\(((?:[^()]|\([^()]*\))*)\)/g, "$1")
		.replaceAll(".markdown", `.${MARKDOWN_ROOT_CLASS.split(" ")[0]}`);
	const utilities = Object.values(await compileAll([...content.classList])).filter((rule) => rule !== null);
	const style = document.createElement("style");
	style.textContent = [
		":root { --spacing: 0.25rem; }",
		tokens(":root"),
		tokens(".dark"),
		article,
		readFileSync("node_modules/@mdxeditor/editor/dist/style.css", "utf8"),
		readFileSync("src/components/markdown-editor.css", "utf8"),
		...utilities,
	].join("\n");
	document.head.append(style);
	return style;
}

interface LexicalEditor
{
	getEditorState: () =>
	{
		toJSON: () =>
		{
			root:
			{
				children:
				{
					type: string;
					version: number;
					children?: object[];
				}[];
			};
		};
	};
	parseEditorState: (state: object) => object;
	setEditorState: (state: object) => void;
}

/** What the editor shows of `markdown`, and the text `onChange` gets once `Z` is typed in a last paragraph. */
async function addParagraph(markdown: string): Promise<
{
	shown: string[];
	saved: string[];
}>
{
	const saved: string[] = [];
	const {container, unmount} = render(<MarkdownEditor markdown={markdown} onChange={(next) => saved.push(next)} />);
	await act(async () => Promise.resolve());
	const content = container.querySelector("[contenteditable]") as Element &
	{
		__lexicalEditor: LexicalEditor;
	};
	const shown = [...content.children].map((block) => `${block.tagName} ${block.textContent}`);
	const editor = content.__lexicalEditor;
	const state = editor.getEditorState().toJSON();
	const blocks = state.root.children;
	const last = blocks.at(-1);
	if (last?.type === "paragraph" && last.children?.length === 0) blocks.pop();
	blocks.push(
		{
			type: "paragraph",
			version: 1,
			children: [
				{
					type: "text",
					version: 1,
					text: "Z",
					format: 0,
					style: "",
					mode: "normal",
					detail: 0,
				},
			],
		},
	);
	act(() =>
	{
		editor.setEditorState(editor.parseEditorState(state));
	});
	unmount();
	return {
		shown,
		saved,
	};
}

let style: HTMLStyleElement | undefined;

afterEach(() =>
{
	cleanup();
	style?.remove();
	document.documentElement.classList.remove("dark");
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

	it("follows a theme change while open, in the content, the toolbar, the table controls and the popups", async () =>
	{
		const {container} = render(<MarkdownEditor markdown={MARKDOWN} onChange={() => undefined} />);
		await act(async () => Promise.resolve());
		style = await addStyles(container.querySelector("[contenteditable]")!);
		const content = container.querySelector("[contenteditable]");
		fireEvent.keyDown(
			container.querySelector("[role=combobox]")!,
			{
				key: "Enter",
			},
		);
		fireEvent.focus(document.querySelector("[role=option]")!);
		const colors = () =>
			Object.fromEntries(
				Object.entries(
					{
						content: "[contenteditable]",
						heading: "h1",
						paragraph: "p",
						item: "li:not([role])",
						cell: "tbody td:nth-child(3)",
						tableControl: "[data-tool-cell] button",
						toolbar: "[role=toolbar]",
						toolbarIcon: "[role=toolbar] svg",
						toolbarSelect: "[role=combobox]",
						popup: ".mdxeditor-popup-container [role=listbox]",
						popupItem: ".mdxeditor-popup-container [role=option]",
					},
				).map(([name, selector]) =>
				{
					const {color, backgroundColor} = getComputedStyle(document.querySelector(selector)!);
					return [name, [color, backgroundColor]];
				}),
			);

		const light = colors();
		document.documentElement.classList.add("dark");

		expect(
			{
				light,
				dark: colors(),
				sameContent: container.querySelector("[contenteditable]") === content,
			},
		).toStrictEqual(
			{
				light:
				{
					content: ["rgb(28, 32, 36)", "rgba(0, 0, 0, 0)"],
					heading: ["rgb(28, 32, 36)", "rgba(0, 0, 0, 0)"],
					paragraph: ["rgb(28, 32, 36)", "rgba(0, 0, 0, 0)"],
					item: ["rgb(28, 32, 36)", "rgba(0, 0, 0, 0)"],
					cell: ["rgb(28, 32, 36)", "rgba(0, 0, 0, 0)"],
					tableControl: ["rgb(28, 32, 36)", "rgba(0, 0, 0, 0)"],
					toolbar: ["rgb(96, 100, 108)", "rgb(240, 240, 243)"],
					toolbarIcon: ["rgb(28, 32, 36)", "rgba(0, 0, 0, 0)"],
					toolbarSelect: ["rgb(96, 100, 108)", "rgb(255, 255, 255)"],
					popup: ["rgb(96, 100, 108)", "rgb(255, 255, 255)"],
					popupItem: ["rgb(96, 100, 108)", "rgb(240, 240, 243)"],
				},
				dark:
				{
					content: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
					heading: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
					paragraph: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
					item: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
					cell: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
					tableControl: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
					toolbar: ["rgb(194, 194, 194)", "rgb(48, 48, 48)"],
					toolbarIcon: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
					toolbarSelect: ["rgb(194, 194, 194)", "rgb(31, 31, 31)"],
					popup: ["rgb(194, 194, 194)", "rgb(48, 48, 48)"],
					popupItem: ["rgb(194, 194, 194)", "rgba(255, 255, 255, 0.15)"],
				},
				sameContent: true,
			},
		);
	});

	it("hides a leading frontmatter block and puts it back byte for byte, leaving other files as they were", async () =>
	{
		const files =
		{
			frontmatter: "---\nname:   x\ndescription: 'a * b'\n---\n\nBody\n",
			byteOrderMarkAndCrlf: "\uFEFF---\r\nname: x\r\n---\r\n\r\nBody\r\n",
			emptyBlock: "---\n---\nBody\n",
			blankLineInside: "--- \nname: x\n\nother: y\n---\t\nBody\n",
			mixedLineBreaks: "---\r\nname: x\n---\nBody\n",
			onlyFrontmatter: "---\nname: x\n---\n",
			onlyFrontmatterUnterminated: "---\r\nname: x\r\n--- ",
			laterRule: "---\nname: x\n---\nBody\n\n---\n\nEnd\n",
			unclosed: "---\nname: x\n",
			plainRules: "---\n\nBody\n\n---\n",
			none: "Body\n",
		};
		const results: Record<string, unknown> = {};
		for (const [name, markdown] of Object.entries(files)) results[name] = await addParagraph(markdown);

		expect(results).toStrictEqual(
			{
				frontmatter:
				{
					shown: ["P Body"],
					saved: ["---\nname:   x\ndescription: 'a * b'\n---\n\nBody\n\nZ"],
				},
				byteOrderMarkAndCrlf:
				{
					shown: ["P Body"],
					saved: ["\uFEFF---\r\nname: x\r\n---\r\n\r\nBody\r\n\r\nZ"],
				},
				emptyBlock:
				{
					shown: ["P Body"],
					saved: ["---\n---\nBody\n\nZ"],
				},
				blankLineInside:
				{
					shown: ["P Body"],
					saved: ["--- \nname: x\n\nother: y\n---\t\nBody\n\nZ"],
				},
				mixedLineBreaks:
				{
					shown: ["P Body"],
					saved: ["---\r\nname: x\n---\nBody\n\nZ"],
				},
				onlyFrontmatter:
				{
					shown: ["P "],
					saved: ["---\nname: x\n---\nZ"],
				},
				onlyFrontmatterUnterminated:
				{
					shown: ["P "],
					saved: ["---\r\nname: x\r\n--- \r\nZ"],
				},
				laterRule:
				{
					shown: ["P Body", "HR ", "P End"],
					saved: ["---\nname: x\n---\nBody\n\n***\n\nEnd\n\nZ"],
				},
				unclosed:
				{
					shown: ["HR ", "P name: x"],
					saved: ["***\n\nname: x\n\nZ"],
				},
				plainRules:
				{
					shown: ["HR ", "P Body", "HR ", "P "],
					saved: ["***\n\nBody\n\n***\n\nZ"],
				},
				none:
				{
					shown: ["P Body"],
					saved: ["Body\n\nZ"],
				},
			},
		);
	});
});
