// @vitest-environment jsdom

import type {HighlighterCore} from "@shikijs/core";
import {act, cleanup, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

const shikiMocks = vi.hoisted(() =>
{
	const state:
	{
		highlighter: HighlighterCore | null;
		loadedLanguages: string[];
		subscriber: (() => void) | null;
		version: number;
	} =
	{
		highlighter: null,
		loadedLanguages: [],
		subscriber: null,
		version: 0,
	};
	const codeToHtml = vi.fn<() => string>(() => '<pre class="shiki"><code>highlighted</code></pre>');
	const highlighter =
	{
		getLoadedLanguages: () => state.loadedLanguages,
		codeToHtml,
	} as unknown as HighlighterCore;
	const getHighlighterSync = vi.fn<typeof import("../src/hooks/use-shiki").getHighlighterSync>(
		() => state.highlighter,
	);
	const getHighlighterVersion = vi.fn<typeof import("../src/hooks/use-shiki").getHighlighterVersion>(
		() => state.version,
	);
	const requestLanguage = vi.fn<typeof import("../src/hooks/use-shiki").requestLanguage>(async () =>
		Promise.resolve(),
	);
	const subscribeHighlighter = vi.fn<typeof import("../src/hooks/use-shiki").subscribeHighlighter>(
		(subscriber: () => void) =>
		{
			state.subscriber = subscriber;
			return () =>
			{
				if (state.subscriber === subscriber) state.subscriber = null;
			};
		},
	);

	return {
		codeToHtml,
		getHighlighterSync,
		getHighlighterVersion,
		highlighter,
		requestLanguage,
		state,
		subscribeHighlighter,
	};
});

vi.mock("../src/hooks/use-shiki", () => (
{
	getHighlighterSync: shikiMocks.getHighlighterSync,
	getHighlighterVersion: shikiMocks.getHighlighterVersion,
	requestLanguage: shikiMocks.requestLanguage,
	subscribeHighlighter: shikiMocks.subscribeHighlighter,
}));

import {MarkdownInline, MarkdownView} from "../src/components/markdown-view";

beforeEach(() =>
{
	shikiMocks.state.highlighter = null;
	shikiMocks.state.loadedLanguages.length = 0;
	shikiMocks.state.subscriber = null;
	shikiMocks.state.version = 0;
	shikiMocks.codeToHtml.mockClear();
	shikiMocks.getHighlighterSync.mockClear();
	shikiMocks.getHighlighterVersion.mockClear();
	shikiMocks.requestLanguage.mockClear();
	shikiMocks.subscribeHighlighter.mockClear();
});

afterEach(cleanup);

describe("MarkdownView", () =>
{
	it("renders synchronously without a Suspense ancestor", () =>
	{
		const {container} = render(<MarkdownView markdown="# Hi" />);

		expect(container.querySelector("article")?.innerHTML).toBe("<h1>Hi</h1>\n");
	});

	// Upstream's markdown document view (`.epitaxy-document-prose`) keeps code at the default size.
	it("marks only a document with upstream's epitaxy-document-prose code size exemption", () =>
	{
		const document = render(<MarkdownView markdown="# Hi" document />).container;
		const chat = render(<MarkdownView markdown="# Hi" />).container;

		expect(
			{
				document: document.querySelector("article")?.classList.contains("epitaxy-document-prose"),
				chat: chat.querySelector("article")?.classList.contains("epitaxy-document-prose"),
			},
		).toStrictEqual(
			{
				document: true,
				chat: false,
			},
		);
	});

	it("preserves typographer output and leaves a file's :shortcodes: as written", () =>
	{
		const {container} = render(<MarkdownView markdown={'He said "hi" -- ok :rocket:'} />);

		expect(container.querySelector("article")?.innerHTML).toBe("<p>He said “hi” – ok :rocket:</p>\n");
	});

	it("rewrites relative .md links against the supplied base but leaves external ones", () =>
	{
		const {container} = render(
			<MarkdownView markdown="[a](notes.md) [b](https://example.com/notes.md)" mdLinkBase="/memory/proj" />,
		);

		expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toStrictEqual([
			"/memory/proj/notes",
			"https://example.com/notes.md",
		]);
	});

	it("requests an unloaded fence language", () =>
	{
		shikiMocks.state.highlighter = shikiMocks.highlighter;

		render(<MarkdownView markdown={"```typescript\nconst alice = 100;\n```"} />);

		expect(shikiMocks.requestLanguage.mock.calls).toStrictEqual([["typescript"]]);
	});

	it("upgrades a plain fence when its grammar arrives", () =>
	{
		const {container} = render(<MarkdownView markdown={"```typescript\nconst alice = 100;\n```"} />);

		expect(container.querySelector("pre")?.outerHTML).toBe(
			'<pre><code class="language-typescript">const alice = 100;\n</code></pre>',
		);

		shikiMocks.state.highlighter = shikiMocks.highlighter;
		shikiMocks.state.loadedLanguages.push("typescript");
		shikiMocks.state.version++;
		act(() => shikiMocks.state.subscriber?.());

		expect(container.querySelector("pre")?.outerHTML).toBe('<pre class="shiki"><code>highlighted</code></pre>');
	});
});

describe("MarkdownInline", () =>
{
	it("renders synchronously without paragraph wrapping or a highlighter subscription", () =>
	{
		const {container} = render(<MarkdownInline markdown="**a** b" />);

		expect(
			{
				html: container.firstElementChild?.innerHTML,
				subscriptionCalls: shikiMocks.subscribeHighlighter.mock.calls,
				tagName: container.firstElementChild?.tagName,
			},
		).toStrictEqual(
			{
				html: "<strong>a</strong> b",
				subscriptionCalls: [],
				tagName: "SPAN",
			},
		);
	});
});
