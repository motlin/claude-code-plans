// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {EditorView} from "@codemirror/view";
import {lexical} from "@mdxeditor/editor";
import {act, cleanup, fireEvent, render, waitFor, within} from "@testing-library/react";
import {Suspense} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {MARKDOWN_ROOT_CLASS} from "../src/components/markdown-article";
import {MarkdownEditor} from "../src/components/markdown-editor";
import {DEFAULTS, SettingsContext, type SettingsContextValue} from "../src/components/settings-context";
import type {CodeThemeDark} from "../src/lib/code-themes";
import {withFormatOf} from "../src/lib/line-endings";
import * as richMarkdown from "../src/lib/rich-markdown";
import {blockEnd, ruleStart} from "./css-rule";
import {compileAll} from "./helpers/tailwind-design-system";
import {markdownCss} from "./markdown-css";

vi.mock(
	import("../src/lib/rich-markdown"),
	{
		spy: true,
	},
);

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
	const content = container.querySelector<
		Element &
		{
			__lexicalEditor: LexicalEditor;
		}
	>("[contenteditable]")!;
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

/** The text `onChange` last gets once `typed` is typed, a character at a time, right after the first `after`. */
async function typeAfter(markdown: string, after: string, typed: string): Promise<string | undefined>
{
	const saved: string[] = [];
	const {container, unmount} = render(<MarkdownEditor markdown={markdown} onChange={(next) => saved.push(next)} />);
	await act(async () => Promise.resolve());
	const editor = container.querySelector<
		Element &
		{
			__lexicalEditor: lexical.LexicalEditor;
		}
	>("[contenteditable]")!.__lexicalEditor;
	const update = (change: () => void) =>
	{
		act(() =>
		{
			editor.update(
				change,
				{
					discrete: true,
				},
			);
		});
	};
	update(() =>
	{
		let end = lexical.$getRoot().getTextContent().indexOf(after) + after.length;
		for (const node of lexical.$getRoot().getAllTextNodes())
		{
			const size = node.getTextContentSize();
			if (end <= size)
			{
				node.select(end, end);
				return;
			}
			end -= size;
		}
	});
	for (const character of typed)
	{
		update(() =>
		{
			editor.dispatchCommand(lexical.CONTROLLED_TEXT_INSERTION_COMMAND, character);
		});
	}
	unmount();
	return saved.at(-1);
}

/** Opens `markdown` as source, and gives its text and every text `onChange` gets as `Z` is typed at its end and undone. */
async function typeInSource(markdown: string): Promise<
{
	shown: string;
	richEditors: number;
	saved: string[];
}>
{
	const saved: string[] = [];
	const {container, findByRole, unmount} = render(
		<Suspense>
			<MarkdownEditor markdown={markdown} onChange={(next) => saved.push(next)} />
		</Suspense>,
	);
	const content = await findByRole(
		"textbox",
		{
			name: "File contents",
		},
	);
	const view = EditorView.findFromDOM(content)!;
	const shown = view.state.sliceDoc();
	const {length} = view.state.doc;
	saved.length = 0;
	act(() =>
	{
		view.dispatch(
			{
				changes:
				{
					from: length,
					insert: "Z",
				},
			},
		);
		view.dispatch(
			{
				changes:
				{
					from: length,
					to: length + 1,
				},
			},
		);
	});
	const richEditors = container.querySelectorAll(".mdxeditor").length;
	unmount();
	return {
		shown,
		richEditors,
		saved,
	};
}

function darkCodeTheme(codeThemeDark: CodeThemeDark): SettingsContextValue
{
	return {
		settings:
		{
			...DEFAULTS,
			codeThemeDark,
		},
		loaded: true,
		setSetting: () => undefined,
		setVerbosity: () => undefined,
		resetAll: () => undefined,
	};
}

/** The text and background colors of `element`. */
function colorsOf(element: Element): string[]
{
	const {color, backgroundColor} = getComputedStyle(element);
	return [color, backgroundColor];
}

let style: HTMLStyleElement | undefined;

afterEach(() =>
{
	cleanup();
	style?.remove();
	document.documentElement.classList.remove("dark");
	Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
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

	it("draws a code block in the app's dark code theme, following a theme change without losing the open block", async () =>
	{
		const saved: string[] = [];
		const editor = (settings: SettingsContextValue) => (
			<SettingsContext.Provider value={settings}>
				<MarkdownEditor
					markdown={"```ts\nconst a = 1; // note\n```\n\n```nope\nplain\n```\n"}
					onChange={(next) => saved.push(next)}
				/>
			</SettingsContext.Provider>
		);
		const {container, rerender} = render(editor(darkCodeTheme("claude-dark")));
		style = await addStyles(container.querySelector("[contenteditable]")!);
		style.textContent +=
			":root { --color-surface-1: var(--upstream-surface-1); --color-primary: var(--upstream-text-primary); }";
		const blocks = () => [...container.querySelectorAll<HTMLElement>(".cm-editor")];
		/** The innermost element drawing `text` in the first block. */
		const word = (text: string) =>
			[...blocks()[0]!.querySelectorAll(".cm-line *")].findLast((element) => element.textContent === text);
		await waitFor(() =>
		{
			expect([blocks().length, word("const") === undefined]).toStrictEqual([2, false]);
		});
		const colors = () => (
		{
			block: colorsOf(blocks()[0]!),
			gutter: colorsOf(blocks()[0]!.querySelector(".cm-gutters")!),
			keyword: colorsOf(word("const")!)[0],
			comment: colorsOf(word("// note")!)[0],
			unknownLanguage: colorsOf(blocks()[1]!.querySelector(".cm-line")!)[0],
		});

		const opened = blocks();
		// CodeMirror parses for a few milliseconds at a time, so on a busy machine the end of the line is colored later.
		await waitFor(() =>
		{
			expect(colors()).toStrictEqual(
				{
					block: ["rgb(46, 52, 64)", "rgb(255, 255, 255)"],
					gutter: ["rgb(46, 52, 64)", "rgba(0, 0, 0, 0)"],
					keyword: "rgb(119, 0, 136)",
					comment: "rgb(153, 68, 0)",
					unknownLanguage: "rgb(46, 52, 64)",
				},
			);
		});
		act(() =>
		{
			EditorView.findFromDOM(opened[0]!)!.dispatch(
				{
					changes:
					{
						from: 0,
						insert: "let z;\n",
					},
				},
			);
		});
		document.documentElement.classList.add("dark");
		await waitFor(() =>
		{
			expect([colors().keyword, colors().comment]).toStrictEqual(["rgb(204, 123, 244)", "rgb(129, 136, 152)"]);
		});
		const dark = colors();
		rerender(editor(darkCodeTheme("github-dark")));
		await waitFor(() =>
		{
			expect(colors().keyword).toBe("rgb(249, 117, 131)");
		});

		expect(
			{
				dark,
				sameBlocks: blocks().map((block, index) => block === opened[index]),
				text: EditorView.findFromDOM(blocks()[0]!)!.state.sliceDoc(),
				saved: saved.at(-1),
			},
		).toStrictEqual(
			{
				dark:
				{
					block: ["rgba(255, 255, 255, 0.93)", "rgb(25, 25, 25)"],
					gutter: ["rgba(255, 255, 255, 0.57)", "rgba(0, 0, 0, 0)"],
					keyword: "rgb(204, 123, 244)",
					comment: "rgb(129, 136, 152)",
					unknownLanguage: "rgba(255, 255, 255, 0.93)",
				},
				sameBlocks: [true, true],
				text: "let z;\nconst a = 1; // note",
				saved: "```ts\nlet z;\nconst a = 1; // note\n```\n\n```nope\nplain\n```\n",
			},
		);
	});

	it("adds, edits and removes a link in the toolbar's dialog, drawn in the dark theme's colors", async () =>
	{
		// jsdom lays nothing out: the dialog asks where the selection is, and Radix watches its size.
		Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 40, 14);
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		document.documentElement.classList.add("dark");
		const saved: string[] = [];
		const {container} = render(<MarkdownEditor markdown="Read the docs" onChange={(next) => saved.push(next)} />);
		await act(async () => Promise.resolve());
		const content = container.querySelector<HTMLElement>("[contenteditable]")!;
		style = await addStyles(content);
		/** Selects as a click or a drag does: focuses the editor, then selects in the document, which the editor reads. */
		const select = async (text: string, from: number, to: number) =>
		{
			await act(async () =>
			{
				content.focus();
				await Promise.resolve();
			});
			await act(async () =>
			{
				const node = [...content.querySelectorAll("span")].find(
					(span) => span.textContent === text,
				)!.firstChild!;
				getSelection()!.setBaseAndExtent(node, from, node, to);
				await Promise.resolve();
			});
		};
		const popup = () => document.querySelector<HTMLElement>(".mdxeditor-popup-container [role=dialog]");
		const press = (name: string) =>
			fireEvent.click(
				within(popup()!).getByRole(
					"button",
					{
						name,
					},
				),
			);
		const fields = () => Object.fromEntries(new FormData(popup()!.querySelector("form")!));
		const fill = (values: Record<string, string>) =>
		{
			for (const [name, value] of Object.entries(values))
			{
				fireEvent.input(
					popup()!.querySelector(`[name=${name}]`)!,
					{
						target:
						{
							value,
						},
					},
				);
			}
		};
		const colors = (selectors: Record<string, string>) =>
			Object.fromEntries(
				Object.entries(selectors).map(([name, selector]) =>
				{
					const {color, backgroundColor} = getComputedStyle(popup()!.parentElement!.querySelector(selector)!);
					return [name, [color, backgroundColor]];
				}),
			);

		await select("Read the docs", 9, 13);
		fireEvent.click(container.querySelector("[aria-label='Create link']")!);
		await waitFor(() =>
		{
			expect(popup()?.querySelector("form")).toBeTruthy();
		});
		const created = fields();
		const formColors = colors(
			{
				popup: "[role=dialog]",
				label: "label",
				input: "input",
				save: "[type=submit]",
				cancel: "[type=reset]",
			},
		);
		fill(
			{
				url: "https://example.com/a",
			},
		);
		press("Set URL");
		await waitFor(() =>
		{
			expect(content.querySelector("a")).toBeTruthy();
		});

		await select("docs", 2, 2);
		await waitFor(() =>
		{
			expect(popup()?.querySelector("a")).toBeTruthy();
		});
		const previewColors = colors(
			{
				link: "a",
				edit: "[aria-label='Edit link URL']",
				remove: "[aria-label='Remove link']",
			},
		);
		press("Edit link URL");
		await waitFor(() =>
		{
			expect(popup()?.querySelector("form")).toBeTruthy();
		});
		const edited = fields();
		fill(
			{
				url: "https://example.com/b",
				text: "manual",
				title: "Guide",
			},
		);
		press("Set URL");
		await waitFor(() =>
		{
			expect(popup()?.querySelector("a")?.textContent).toBe("https://example.com/b");
		});
		press("Remove link");
		await waitFor(() =>
		{
			expect(content.querySelector("a")).toBeNull();
		});

		expect(
			{
				created,
				edited,
				saved,
				formColors,
				previewColors,
			},
		).toStrictEqual(
			{
				created:
				{
					url: "",
					title: "",
				},
				edited:
				{
					url: "https://example.com/a",
					text: "docs",
					title: "",
				},
				saved: [
					"Read the [docs](https://example.com/a)",
					'Read the [manual](https://example.com/b "Guide")',
					"Read the manual",
				],
				formColors:
				{
					popup: ["rgb(194, 194, 194)", "rgb(48, 48, 48)"],
					label: ["rgb(194, 194, 194)", "rgba(0, 0, 0, 0)"],
					input: ["rgb(194, 194, 194)", "rgb(11, 11, 11)"],
					save: ["rgb(11, 11, 11)", "rgb(116, 171, 226)"],
					cancel: ["rgb(11, 11, 11)", "rgb(194, 194, 194)"],
				},
				previewColors:
				{
					link: ["rgb(106, 171, 241)", "rgba(0, 0, 0, 0)"],
					edit: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
					remove: ["rgba(255, 255, 255, 0.93)", "rgba(0, 0, 0, 0)"],
				},
			},
		);
	});

	it("hides a leading frontmatter block and puts it back byte for byte, with the line breaks the file ended in", async () =>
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
			noLastBreak: "Body",
			severalLastBreaks: "Body\r\n\r\n\r\n",
			empty: "",
		};
		const results: Record<string, unknown> = {};
		for (const [name, markdown] of Object.entries(files)) results[name] = await addParagraph(markdown);

		expect(results).toStrictEqual(
			{
				frontmatter:
				{
					shown: ["P Body"],
					saved: ["---\nname:   x\ndescription: 'a * b'\n---\n\nBody\n\nZ\n"],
				},
				byteOrderMarkAndCrlf:
				{
					shown: ["P Body"],
					saved: ["\uFEFF---\r\nname: x\r\n---\r\n\r\nBody\r\n\r\nZ\r\n"],
				},
				emptyBlock:
				{
					shown: ["P Body"],
					saved: ["---\n---\nBody\n\nZ\n"],
				},
				blankLineInside:
				{
					shown: ["P Body"],
					saved: ["--- \nname: x\n\nother: y\n---\t\nBody\n\nZ\n"],
				},
				mixedLineBreaks:
				{
					shown: ["P Body"],
					saved: ["---\r\nname: x\n---\nBody\n\nZ\n"],
				},
				onlyFrontmatter:
				{
					shown: ["P "],
					saved: ["---\nname: x\n---\nZ\n"],
				},
				onlyFrontmatterUnterminated:
				{
					shown: ["P "],
					saved: ["---\r\nname: x\r\n--- \r\nZ"],
				},
				laterRule:
				{
					shown: ["P Body", "HR ", "P End"],
					saved: ["---\nname: x\n---\nBody\n\n***\n\nEnd\n\nZ\n"],
				},
				unclosed:
				{
					shown: ["HR ", "P name: x"],
					saved: ["***\n\nname: x\n\nZ\n"],
				},
				plainRules:
				{
					shown: ["HR ", "P Body", "HR ", "P "],
					saved: ["***\n\nBody\n\n***\n\nZ\n"],
				},
				none:
				{
					shown: ["P Body"],
					saved: ["Body\n\nZ\n"],
				},
				noLastBreak:
				{
					shown: ["P Body"],
					saved: ["Body\n\nZ"],
				},
				severalLastBreaks:
				{
					shown: ["P Body"],
					saved: ["Body\r\n\r\nZ\r\n\r\n\r\n"],
				},
				empty:
				{
					shown: ["P "],
					saved: ["Z"],
				},
			},
		);

		expect(
			{
				emptied: withFormatOf("Body\n", ""),
				emptiedAfterFrontmatter: withFormatOf("---\nname: x\n---\nBody\n\n", ""),
				undone: withFormatOf("a\r\nb\n\n", "a\nb"),
				ownLastBreaks: withFormatOf("a\n", "b\n\n"),
			},
		).toStrictEqual(
			{
				emptied: "",
				emptiedAfterFrontmatter: "---\nname: x\n---\n",
				undone: "a\r\nb\n\n",
				ownLastBreaks: "b\n",
			},
		);
	});

	it("holds only markdown it shows in full and writes back meaning the same", () =>
	{
		const held =
		{
			empty: "",
			sample: MARKDOWN,
			markers: "Head\n===\n\n+ a\n+ b\n\n1) c\n2) d\n\n__e__ _f_ ***g***\n\n---\n\n~~~ts title=x\nh\n~~~",
			spacedList: "- a\n\n- b\n\n  c\n\n  > d",
			tablePadding: "|a|b|\n|-|:-:|\n|`x\\|y`||",
			markOrder: '**[a](b.md "c")**\n\n| **[d](e)** |\n|--|',
			formats: "<u>a</u> <sup>b</sup> ~~c~~",
			punctuation: "a * b_c {d} [e] ~5 &amp; \\*f\\* https://example.com/a_b",
			lineBreaks: "a\r\nb\r\n\r\n```\r\nc\r\nd\r\n```\r\n",
			memoryLink: "See [[other-memory]].",
		};
		const refused =
		{
			voidElement: "a <br> b",
			placeholder: "a <crab> b",
			autolink: "<https://example.com>",
			image: "![pic](tide.png)",
			imageInCell: "| a |\n|--|\n| ![pic](tide.png) |",
			details: "<details>\n<summary>a</summary>\n\nb\n\n</details>\n\nc",
			elementInCell: "| a |\n|--|\n| <kbd>b</kbd> |",
			comment: "a\n\n<!-- b -->\n\nc",
			commentInText: "a <!-- b --> c",
			commentInCell: "| a |\n|--|\n| b <!-- c --> |",
			footnote: "Text[^1]\n\n[^1]: Note",
			definition: "a\n\n[b]: https://example.com",
			hardBreak: "a  \nb",
			indentedCode: "a\n\n    b",
			mixedTasks: "- [x] a\n- b",
			writtenNumbers: "1. a\n3. b",
			textAfterNestedList: "- a\n  - b\n\n  c",
		};
		const decide = (files: Record<string, string>) =>
			Object.fromEntries(
				Object.entries(files).map(([name, markdown]) => [name, richMarkdown.holdsMarkdown(markdown)]),
			);
		const all = (files: object, value: boolean) =>
			Object.fromEntries(Object.keys(files).map((name) => [name, value]));

		expect(
			{
				held: decide(held),
				refused: decide(refused),
			},
		).toStrictEqual(
			{
				held: all(held, true),
				refused: all(refused, false),
			},
		);
	});

	it("writes memory links and alerts as the file had them, and what was escaped or code as it was", async () =>
	{
		const kept =
		{
			link: "See [[other-memory]] and [[snake_case_name]], [[Big Plan#Part 2|the plan]].",
			linkAtStart: "[[a]]: one [[b]]\\(c) ![[d]]",
			linkInMarks: "# [[a]]\n\n* **[[b]]** and *x [[c]]*",
			linkInCell: "| [[a]] | \\[\\[b]] |\n| ----- | ------- |\n| x     | [[c]]   |",
			escapedLink: "\\[\\[a]] and [[b]] and **\\[\\[c]]**",
			escapedInSpacedItem: "* a\n\n  \\[\\[b]] [[c]]",
			code: "`[[a]]` `\\[\\[b]]`\n\n```\n[[c]] \\[\\[d]]\n> [!NOTE]\n```",
			alert: "> [!NOTE]\n> See [[a]].",
			alertAlone: "> [!WARNING]\n>\n> Body",
			callout: "> [!my-kind]- Title",
			escapedAlert: "> \\[!NOTE]\n> Body",
			alertElsewhere: "\\[!NOTE]\n\n> a\n> \\[!NOTE]\n>\n> \\[!TIP]",
		};
		const saved: Record<string, unknown> = {};
		for (const [name, markdown] of Object.entries(kept)) saved[name] = (await addParagraph(markdown)).saved;

		expect(
			{
				saved,
				typed:
				{
					afterLink: await typeAfter("See [[a]] now", "[[a]]", "s, [[b]]"),
					inLink: await typeAfter("See [[a]] now", "[[a", "-b"),
					newLink: await typeAfter("See", "See", " [[new-link]]"),
					afterEscape: await typeAfter("\\[draft\\]", "[draft]", " [[a]]"),
					beforeEscape: await typeAfter("\\[\\[a]]", "", "[[b]] "),
					newAlert: await typeAfter("> x", "", "[!TIP] "),
				},
			},
		).toStrictEqual(
			{
				saved: Object.fromEntries(Object.entries(kept).map(([name, markdown]) => [name, [`${markdown}\n\nZ`]])),
				typed:
				{
					afterLink: "See [[a]]s, [[b]] now",
					inLink: "See [[a-b]] now",
					newLink: "See [[new-link]]",
					afterEscape: "\\[draft] [[a]]",
					beforeEscape: "[[b]] \\[\\[a]]",
					newAlert: "> [!TIP] x",
				},
			},
		);
	});

	it("edits a file it cannot hold as source, frontmatter and line breaks included", async () =>
	{
		const files =
		{
			unparsable: "a <br> b",
			image: "![pic](tide.png)\n",
			comment: "\uFEFF---\r\nname: x\r\n---\r\n\r\nBody <!-- note -->\r\n",
		};
		const results: Record<string, unknown> = {};
		for (const [name, markdown] of Object.entries(files)) results[name] = await typeInSource(markdown);
		// The check let it through, but the rich text editor reports that it cannot parse it.
		vi.mocked(richMarkdown.holdsMarkdown).mockReturnValueOnce(true);
		results["reported"] = await typeInSource(files.unparsable);

		expect(results).toStrictEqual(
			{
				unparsable:
				{
					shown: "a <br> b",
					richEditors: 0,
					saved: ["a <br> bZ", "a <br> b"],
				},
				image:
				{
					shown: "![pic](tide.png)\n",
					richEditors: 0,
					saved: ["![pic](tide.png)\nZ", "![pic](tide.png)\n"],
				},
				comment:
				{
					shown: "---\r\nname: x\r\n---\r\n\r\nBody <!-- note -->\r\n",
					richEditors: 0,
					saved: [
						"\uFEFF---\r\nname: x\r\n---\r\n\r\nBody <!-- note -->\r\nZ",
						"\uFEFF---\r\nname: x\r\n---\r\n\r\nBody <!-- note -->\r\n",
					],
				},
				reported:
				{
					shown: "a <br> b",
					richEditors: 0,
					saved: ["a <br> bZ", "a <br> b"],
				},
			},
		);
	});
});
