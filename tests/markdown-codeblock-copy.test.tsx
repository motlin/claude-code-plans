// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {cleanup, fireEvent, render} from "@testing-library/react";
import {MarkdownArticle} from "../src/components/markdown-article";
import {renderMarkdownToHtml} from "../src/lib/client-markdown";
import {EYE_ICON_SVG} from "../src/lib/icon-paths";
import {markdownCss, ruleDeclarations} from "./markdown-css";

const FENCE = "```js\nconst x = 1;\n```";

describe("fenced code block copy button markup", () =>
{
	it("wraps every fence in a codeblock wrapper carrying one Copy code button with a tooltip", () =>
	{
		const html = renderMarkdownToHtml(`${FENCE}\n\n\`\`\`\nplain\n\`\`\``);

		expect(
			{
				wrappers: html.match(/class="markdown-codeblock epitaxy-codeblock"/g)?.length ?? 0,
				rails: html.match(/class="markdown-code-copy-rail"/g)?.length ?? 0,
				strips: html.match(/class="markdown-code-copy"/g)?.length ?? 0,
				buttons:
					html.match(/<button type="button" data-copy-code aria-label="Copy code" data-tooltip="Copy code">/g)
						?.length ?? 0,
				railFollowsPre: html.includes(
					'</code></pre><div class="markdown-code-copy-rail"><div class="markdown-code-copy">',
				),
				statusesAfterButton:
					html.match(
						/<\/button><span role="status" data-find-omitted="" class="sr-only select-none"><\/span><\/div><\/div>/g,
					)?.length ?? 0,
			},
		).toStrictEqual(
			{
				wrappers: 2,
				rails: 2,
				strips: 2,
				buttons: 2,
				railFollowsPre: true,
				statusesAfterButton: 2,
			},
		);
	});

	it("carries each fence's text, without its trailing newline, in data-code-text", () =>
	{
		const html = renderMarkdownToHtml(`${FENCE}\n\n\`\`\`\nalpha\nbeta\n\`\`\`\n\n\`\`\`\na<b && c="d"\n\`\`\``);
		const doc = new DOMParser().parseFromString(html, "text/html");

		expect(
			[...doc.querySelectorAll(".markdown-codeblock")].map((block) => block.getAttribute("data-code-text")),
		).toStrictEqual(["const x = 1;", "alpha\nbeta", 'a<b && c="d"']);
	});

	it("marks a fence of one line, however long, past any trailing blank lines", () =>
	{
		const fence = (text: string) => `\`\`\`\n${text}\n\`\`\``;
		const sources =
		{
			oneLine: "alpha",
			wrappingLine: "alpha ".repeat(100),
			trailingBlankLine: "alpha\n",
			oneSecretLine: "AKIAEXAMPLEFAKE12345",
			twoLines: "alpha\nbeta",
			leadingBlankLine: "\nalpha",
			twoLinesWithSecret: "alpha\nAKIAEXAMPLEFAKE12345",
		};

		expect(
			Object.fromEntries(
				Object.entries(sources).map(([name, text]) => [
					name,
					new DOMParser()
						.parseFromString(renderMarkdownToHtml(fence(text)), "text/html")
						.querySelector(".markdown-codeblock")!
						.hasAttribute("data-one-line"),
				]),
			),
		).toStrictEqual(
			{
				oneLine: true,
				wrappingLine: true,
				trailingBlankLine: true,
				oneSecretLine: true,
				twoLines: false,
				leadingBlankLine: false,
				twoLinesWithSecret: false,
			},
		);
	});

	it("leaves inline code and prose unwrapped", () =>
	{
		expect(renderMarkdownToHtml("a `snippet` in prose")).toBe("<p>a <code>snippet</code> in prose</p>\n");
	});

	it("draws fences as upstream's white 12/17 card at least 318px wide, ringed like epitaxy-fence, following Settings ▸ Code font size", () =>
	{
		expect(
			{
				wrapper: ruleDeclarations(markdownCss, ".markdown :global(.markdown-codeblock)"),
				pre: ruleDeclarations(markdownCss, ".markdown :global(.markdown-codeblock) > pre"),
				twoControls: ruleDeclarations(
					markdownCss,
					".markdown :global(.markdown-codeblock):has(> :global(.markdown-code-copy-rail) :global([data-reveal-secrets]))",
				),
				ring: ruleDeclarations(markdownCss, ".markdown :global(.markdown-codeblock) > pre::after"),
				darkPre: ruleDeclarations(markdownCss, ":global(.dark) .markdown :global(.markdown-codeblock) > pre"),
				code: ruleDeclarations(markdownCss, ".markdown :global(.markdown-codeblock) > pre code"),
			},
		).toStrictEqual(
			{
				wrapper:
				{
					position: "relative",
					width: "fit-content",
					"min-width": "min(100%, 318px)",
					"max-width": "100%",
					"--code-controls": "1",
				},
				twoControls:
				{
					"--code-controls": "2",
				},
				pre:
				{
					position: "relative",
					margin: "0",
					width: "auto",
					"font-size": "var(--code-size, 12px)",
					"line-height": "var(--code-leading, 17px)",
					background: "var(--color-surface-1)",
					border: "0",
					"border-radius": "8px",
					padding:
						"var(--cds-pad-md) calc( var(--cds-h-control) * var(--code-controls) + 3px * (var(--code-controls) - 1) + var(--cds-pad-xs) * 3 + 2px + 1ch ) var(--cds-pad-md) calc(10px + 1ch)",
				},
				ring:
				{
					content: '""',
					position: "absolute",
					inset: "0",
					"border-radius": "inherit",
					"box-shadow":
						"inset 0 0 0 1px var(--color-border), inset 0 0 0 1px var(--epitaxy-transcript-surface, var(--color-surface-1))",
					"pointer-events": "none",
				},
				darkPre:
				{
					background: "var(--color-surface-1)",
				},
				code:
				{
					"line-height": "var(--code-leading, 17px)",
				},
			},
		);
	});

	it("pins an always-visible strip to the card's top-right corner while a tall block scrolls, centred on a one-line card's line", () =>
	{
		expect(
			{
				rail: ruleDeclarations(markdownCss, ".markdown :global(.markdown-code-copy-rail)"),
				strip: ruleDeclarations(markdownCss, ".markdown :global(.markdown-code-copy)"),
				oneLineStrip: ruleDeclarations(
					markdownCss,
					".markdown :global(.markdown-codeblock[data-one-line] .markdown-code-copy)",
				),
				hidesStrip: /markdown-code-copy[^{]*\{[^}]*opacity:\s*0/.test(markdownCss),
			},
		).toStrictEqual(
			{
				rail:
				{
					position: "absolute",
					top: "0",
					right: "7px",
					bottom: "0",
					"pointer-events": "none",
				},
				strip:
				{
					position: "sticky",
					top: "calc(max(var(--epitaxy-top-fade-height, 0px), var(--fade-top, 0px)) + 5px)",
					"margin-top": "5px",
					display: "flex",
					gap: "3px",
					"pointer-events": "auto",
				},
				oneLineStrip:
				{
					"margin-top": "calc(var(--cds-pad-md) + var(--code-leading, 17px) / 2 - var(--cds-h-control) / 2)",
				},
				hidesStrip: false,
			},
		);
	});

	it("sizes the button like upstream: a square at the shared control height and radius, 20px icon in every size scope", () =>
	{
		expect(
			{
				button: ruleDeclarations(markdownCss, ".markdown :global(.markdown-code-copy) button"),
				icon: ruleDeclarations(markdownCss, ".markdown :global(.markdown-code-copy) button svg"),
			},
		).toStrictEqual(
			{
				button:
				{
					position: "relative",
					display: "inline-flex",
					"align-items": "center",
					"justify-content": "center",
					width: "var(--cds-h-control)",
					height: "var(--cds-h-control)",
					padding: "0",
					border: "0",
					"border-radius": "var(--upstream-radius)",
					background: "transparent",
					color: "var(--color-primary)",
					cursor: "pointer",
				},
				icon:
				{
					width: "1.25rem",
					height: "1.25rem",
				},
			},
		);
	});

	it("shows a dark tooltip matching ui/tooltip.tsx after the 300ms open delay", () =>
	{
		const tooltip = ".markdown :global(.markdown-code-copy) button[data-tooltip]::after";
		const shown =
			".markdown :global(.markdown-code-copy) button[data-tooltip]:hover::after,\n.markdown :global(.markdown-code-copy) button[data-tooltip]:focus-visible::after";

		expect(
			{
				tooltip: ruleDeclarations(markdownCss, tooltip),
				shown: ruleDeclarations(markdownCss, shown),
			},
		).toStrictEqual(
			{
				tooltip:
				{
					content: "attr(data-tooltip)",
					position: "absolute",
					bottom: "calc(100% + 4px)",
					left: "50%",
					translate: "-50% 0",
					"z-index": "50",
					display: "inline-flex",
					"align-items": "center",
					"min-height": "24px",
					padding: "3px 8px",
					"border-radius": "var(--radius-r5)",
					background: "var(--tooltip-bg)",
					color: "var(--tooltip-fg)",
					"font-family": "var(--font-sans)",
					"font-size": "13px",
					"line-height": "18px",
					"white-space": "nowrap",
					"box-shadow": "0 1px 2px 0 rgb(0 0 0 / 0.05)",
					"pointer-events": "none",
					visibility: "hidden",
				},
				shown:
				{
					visibility: "visible",
					"transition-delay": "300ms",
				},
			},
		);
	});
});

describe("fenced code block copy button behaviour", () =>
{
	afterEach(cleanup);

	function renderWithClipboard(markdown: string)
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());
		Object.defineProperty(
			navigator,
			"clipboard",
			{
				value:
				{
					writeText,
				},
				configurable: true,
			},
		);
		return {
			writeText,
			container: render(<MarkdownArticle markdown={markdown} />).container,
		};
	}

	it("copies the code block's text when its button is clicked", () =>
	{
		const {writeText, container} = renderWithClipboard(FENCE);

		fireEvent.click(container.querySelector("[data-copy-code]")!);

		expect(writeText.mock.calls).toStrictEqual([["const x = 1;"]]);
	});

	it("announces Copied in the block's find-omitted status, clearing it with the check glyph", async () =>
	{
		vi.useFakeTimers();
		try
		{
			const {container} = renderWithClipboard(FENCE);
			const status = () => container.querySelector('.markdown-code-copy [role="status"]')?.textContent;
			const before = status();

			fireEvent.click(container.querySelector("[data-copy-code]")!);
			await vi.advanceTimersByTimeAsync(0);
			const copied = status();
			await vi.advanceTimersByTimeAsync(1500);

			expect([before, copied, status()]).toStrictEqual(["", "Copied", ""]);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("copies the code of the block whose button was clicked", () =>
	{
		const {writeText, container} = renderWithClipboard("```\nfirst\n```\n\n```\nsecond\n```");

		fireEvent.click(container.querySelectorAll("[data-copy-code]")[1]!);

		expect(writeText.mock.calls).toStrictEqual([["second"]]);
	});

	it("ignores clicks on the code itself", () =>
	{
		const {writeText, container} = renderWithClipboard(FENCE);

		fireEvent.click(container.querySelector("pre")!);

		expect(writeText.mock.calls).toStrictEqual([]);
	});
});

describe("fenced code block secret masking", () =>
{
	afterEach(cleanup);

	const FAKE_GH = `ghp_${"A".repeat(36)}`;
	const MASKED_GH = `ghp_AAAA${"•".repeat(32)}`;
	const FAKE_AWS = "AKIAEXAMPLEFAKE12345";
	const SECRET_FENCE = `\`\`\`\nexport GH=${FAKE_GH}\n\`\`\``;

	function renderWithClipboard(markdown: string, doc: Document = document)
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());
		Object.defineProperty(
			navigator,
			"clipboard",
			{
				value:
				{
					writeText,
				},
				configurable: true,
			},
		);
		return {
			writeText,
			container: render(
				<MarkdownArticle markdown={markdown} />,
				{
					container: doc.body.appendChild(doc.createElement("div")),
				},
			).container,
		};
	}

	function revealState(container: HTMLElement)
	{
		const button = container.querySelector("[data-reveal-secrets]")!;
		return {
			pre: container.querySelector(".markdown-codeblock > pre")!.textContent,
			pressed: button.getAttribute("aria-pressed"),
			label: button.getAttribute("aria-label"),
			tooltip: button.getAttribute("data-tooltip"),
			iconPaths: button.querySelectorAll("svg path").length,
		};
	}

	it("masks the fence text and puts a Reveal button before Copy", () =>
	{
		const html = renderMarkdownToHtml(SECRET_FENCE);
		expect(
			{
				strip: html.includes(
					`<div class="markdown-code-copy"><button type="button" data-reveal-secrets aria-pressed="false" aria-label="Reveal secret" data-tooltip="Reveal secret">${EYE_ICON_SVG}</button><button type="button" data-copy-code`,
				),
				maskedPre: html.includes(`<pre><code>export GH=${MASKED_GH}\n</code></pre>`),
				rawOnlyInTemplate: html.split(FAKE_GH).length - 1,
				template: html.includes(
					`<template data-secret-raw><pre><code>export GH=${FAKE_GH}\n</code></pre></template>`,
				),
			},
		).toStrictEqual(
			{
				strip: true,
				maskedPre: true,
				rawOnlyInTemplate: 1,
				template: true,
			},
		);
	});

	it("pluralizes the label by secret count", () =>
	{
		expect(renderMarkdownToHtml(`\`\`\`\n${FAKE_GH} ${FAKE_AWS}\n\`\`\``)).toContain('aria-label="Reveal secrets"');
	});

	it("draws no Reveal button for a fence without secrets", () =>
	{
		expect(renderMarkdownToHtml(FENCE).includes("data-reveal-secrets")).toBe(false);
	});

	it("reveals and hides the raw text on click", () =>
	{
		const {container} = renderWithClipboard(SECRET_FENCE);
		const masked = revealState(container);
		fireEvent.click(container.querySelector("[data-reveal-secrets]")!);
		const revealed = revealState(container);
		fireEvent.click(container.querySelector("[data-reveal-secrets]")!);
		expect(
			{
				masked,
				revealed,
				again: revealState(container),
			},
		).toStrictEqual(
			{
				masked:
				{
					pre: `export GH=${MASKED_GH}\n`,
					pressed: "false",
					label: "Reveal secret",
					tooltip: "Reveal secret",
					iconPaths: 1,
				},
				revealed:
				{
					pre: `export GH=${FAKE_GH}\n`,
					pressed: "true",
					label: "Hide secret",
					tooltip: "Hide secret",
					iconPaths: 4,
				},
				again: masked,
			},
		);
	});

	it.each(["the page", "a pop-out window"])(
		"copies masked text while masked and raw text once revealed in %s",
		(place) =>
		{
			const frame = document.createElement("iframe");
			document.body.append(frame);
			const popup = frame.contentDocument;
			if (popup === null) throw new Error("iframe has no document");
			const {writeText, container} = renderWithClipboard(SECRET_FENCE, place === "the page" ? document : popup);
			fireEvent.click(container.querySelector("[data-copy-code]")!);
			fireEvent.click(container.querySelector("[data-reveal-secrets]")!);
			fireEvent.click(container.querySelector("[data-copy-code]")!);
			expect(writeText.mock.calls).toStrictEqual([[`export GH=${MASKED_GH}`], [`export GH=${FAKE_GH}`]]);
			frame.remove();
		},
	);

	it("gives the revealed toggle the pressed fill", () =>
	{
		expect(
			ruleDeclarations(markdownCss, '.markdown :global(.markdown-code-copy) button[aria-pressed="true"]'),
		).toStrictEqual(
			{
				background: "var(--color-fill-control)",
				color: "var(--color-primary)",
			},
		);
	});
});

describe("inline code secret cloak behaviour", () =>
{
	afterEach(cleanup);

	it("reveals the raw value in place and hides it again", () =>
	{
		const fake = "AKIAEXAMPLEFAKE12345";
		const {container} = render(<MarkdownArticle markdown={`\`${fake}\``} />);
		const state = () =>
		{
			const button = container.querySelector("[data-redacted-secret] button")!;
			return {
				text: container.querySelector("[data-redacted-secret] .break-all")!.textContent,
				pressed: button.getAttribute("aria-pressed"),
				label: button.getAttribute("aria-label"),
				iconPaths: button.querySelectorAll("svg path").length,
			};
		};
		const masked = state();
		fireEvent.click(container.querySelector("[data-redacted-secret] button")!);
		const revealed = state();
		fireEvent.click(container.querySelector("[data-redacted-secret] button svg")!);
		expect(
			{
				masked,
				revealed,
				again: state(),
			},
		).toStrictEqual(
			{
				masked:
				{
					text: `Redacted AWS access keyAKIAEXAM${"\u2022".repeat(12)}`,
					pressed: "false",
					label: "Reveal AWS access key",
					iconPaths: 1,
				},
				revealed:
				{
					text: fake,
					pressed: "true",
					label: "Reveal AWS access key",
					iconPaths: 4,
				},
				again: masked,
			},
		);
	});

	it("omits the sr-only label from find and hides the masked value from AT until revealed", () =>
	{
		const fake = `ghp_${"A".repeat(36)}`;
		const {container} = render(<MarkdownArticle markdown={`\`${fake}\``} />);
		const state = () =>
		{
			const value = container.querySelector("[data-redacted-secret] > span.break-all")!;
			const button = container.querySelector("[data-redacted-secret] > button")!;
			const omitted = [...value.querySelectorAll("[data-find-omitted]")];
			const hidden = value.querySelector('[data-find-omitted] + [aria-hidden="true"]');
			return {
				omitted: omitted.map((label) => (
				{
					className: label.className,
					text: label.textContent,
				})),
				ariaHidden: [...value.querySelectorAll("[aria-hidden]")].length,
				hiddenText: hidden?.textContent ?? null,
				text: value.textContent,
				pressed: button.getAttribute("aria-pressed"),
				label: button.getAttribute("aria-label"),
			};
		};
		const masked = state();
		fireEvent.click(container.querySelector("[data-redacted-secret] > button")!);
		expect(
			{
				masked,
				revealed: state(),
			},
		).toStrictEqual(
			{
				masked:
				{
					omitted: [
						{
							className: "sr-only select-none",
							text: "Redacted GitHub token",
						},
					],
					ariaHidden: 1,
					hiddenText: `ghp_AAAA${"•".repeat(32)}`,
					text: `Redacted GitHub tokenghp_AAAA${"•".repeat(32)}`,
					pressed: "false",
					label: "Reveal GitHub token",
				},
				revealed:
				{
					omitted: [],
					ariaHidden: 0,
					hiddenText: null,
					text: fake,
					pressed: "true",
					label: "Reveal GitHub token",
				},
			},
		);
	});
});
