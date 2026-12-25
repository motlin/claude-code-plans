// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {act, cleanup, fireEvent, render, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
import type {TranscriptMode} from "../src/lib/transcript-mode";
import {blockEnd, ruleStart, withoutComments} from "./css-rule";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubSettings(
	{
		codeThemeDark: "github-dark",
	},
);
stubClaudeEvents();

/** The callbacks watching each observed element, run by `resizeBody`. */
const resizeCallbacks = new Map<Element, Set<() => void>>();

class FakeResizeObserver
{
	readonly #callback: () => void;
	constructor(callback: () => void)
	{
		this.#callback = callback;
	}
	observe(target: Element)
	{
		const callbacks = resizeCallbacks.get(target) ?? new Set();
		resizeCallbacks.set(target, callbacks.add(this.#callback));
	}
	unobserve(target: Element)
	{
		resizeCallbacks.get(target)?.delete(this.#callback);
	}
	disconnect()
	{
		for (const callbacks of resizeCallbacks.values()) callbacks.delete(this.#callback);
	}
	takeRecords()
	{
		return [];
	}
}

let scrollHeight = 0;

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal("requestAnimationFrame", () => 0);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollIntoView",
		{
			configurable: true,
			value: vi.fn<() => void>(),
		},
	);
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollHeight",
		{
			configurable: true,
			get: () => scrollHeight,
		},
	);
});

afterEach(() =>
{
	cleanup();
	resizeCallbacks.clear();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
	Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
});

function promptChat(content: string, transcriptMode: TranscriptMode)
{
	const {lines, toolResultMap} = processTranscript([
		{
			type: "user",
			uuid: "user-long-1",
			message:
			{
				role: "user",
				content,
			},
		},
	]);
	return (
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries={true}
			showTranscriptOnly={true}
			shouldScrollToEnd={false}
			transcriptMode={transcriptMode}
		/>
	);
}

function renderPrompt(content: string): HTMLElement
{
	return render(promptChat(content, "normal")).container;
}

/** Give the message body a new height and report it to the observers. */
function resizeBody(container: HTMLElement, height: number): void
{
	scrollHeight = height;
	act(() =>
	{
		for (const callback of resizeCallbacks.get(container.querySelector(".cds-user-message-body")!) ?? [])
			callback();
	});
}

/** The fold, its screen reader note and its toggle, with the generated id reduced to whether the toggle points at it. */
function fold(container: HTMLElement)
{
	const body = container.querySelector<HTMLElement>(".cds-message-foldable")!;
	const bubble = body.parentElement!;
	return {
		body:
		{
			className: body.className,
			folded: body.getAttribute("data-cds-folded"),
			style: body.style.cssText,
		},
		notes: [...bubble.querySelectorAll(":scope > span")].map((note) => (
		{
			text: note.textContent,
			className: note.className,
			findOmitted: note.getAttribute("data-find-omitted"),
		})),
		toggles: within(bubble)
			.queryAllByRole(
				"button",
				{
					name: /^Show (more|less)$/,
				},
			)
			.map((button) => (
			{
				text: button.textContent,
				expanded: button.getAttribute("aria-expanded"),
				controlsFold: button.getAttribute("aria-controls") === body.id,
				cds: button.getAttribute("data-cds"),
				ghost: button.getAttribute("data-cds-ghost"),
				size: button.getAttribute("data-size"),
				testid: button.getAttribute("data-testid"),
				findOmitted: button.getAttribute("data-find-omitted"),
				ownClasses: button.className.split(" ").slice(-3),
			})),
	};
}

function toggle(text: string, expanded: string)
{
	return {
		text,
		expanded,
		controlsFold: true,
		cds: "Button",
		ghost: "",
		size: "xs",
		testid: "user-message-show-more",
		findOmitted: "",
		ownClasses: ["self-start", "-ms-pad-md", "print:hidden"],
	};
}

const FOLDED =
{
	body:
	{
		className: "ground-next cds-message-foldable cds-message-folded overflow-hidden",
		folded: "",
		style: "max-height: 200px; --user-message-clamp: 200px;",
	},
	notes: [
		{
			text: "Message collapsed",
			className: "sr-only select-none",
			findOmitted: "",
		},
	],
	toggles: [toggle("Show more", "false")],
};

const UNFOLDED_BODY =
{
	className: "ground-next cds-message-foldable",
	folded: null,
	style: "",
};

describe("SessionChat long-bubble Show more toggle", () =>
{
	it("folds content over 300px to 200px behind one ghost toggle that opens and refolds it", () =>
	{
		scrollHeight = 301;
		const container = renderPrompt("a long prompt");
		const collapsed = fold(container);
		const button = within(container).getByTestId("user-message-show-more");
		fireEvent.click(button);
		const expanded = fold(container);
		fireEvent.click(button);

		expect(
			{
				collapsed,
				expanded,
				recollapsed: fold(container),
			},
		).toStrictEqual(
			{
				collapsed: FOLDED,
				expanded:
				{
					body: UNFOLDED_BODY,
					notes: [],
					toggles: [toggle("Show less", "true")],
				},
				recollapsed: FOLDED,
			},
		);
	});

	it("renders no fold or toggle when the content fits within 300px", () =>
	{
		scrollHeight = 300;

		expect(fold(renderPrompt("short"))).toStrictEqual(
			{
				body: UNFOLDED_BODY,
				notes: [],
				toggles: [],
			},
		);
	});

	it("never folds in Verbose, and comes back to the other views as the reader left it", () =>
	{
		scrollHeight = 400;
		const {container, rerender} = render(promptChat("a long prompt", "verbose"));
		const verbose = fold(container);
		rerender(promptChat("a long prompt", "normal"));
		const normal = fold(container);
		fireEvent.click(within(container).getByTestId("user-message-show-more"));
		rerender(promptChat("a long prompt", "verbose"));
		const verboseAgain = fold(container);
		rerender(promptChat("a long prompt", "normal"));

		const unfolded =
		{
			body: UNFOLDED_BODY,
			notes: [],
			toggles: [],
		};
		expect(
			{
				verbose,
				normal,
				verboseAgain,
				normalAgain: fold(container),
			},
		).toStrictEqual(
			{
				verbose: unfolded,
				normal: FOLDED,
				verboseAgain: unfolded,
				normalAgain:
				{
					...unfolded,
					toggles: [toggle("Show less", "true")],
				},
			},
		);
	});

	it("measures again when the body's size changes, with 3px of slack once it overflows", () =>
	{
		scrollHeight = 300;
		const container = renderPrompt("a growing prompt");
		const heights = [301, 298, 0, 297, 298, 301];
		const labels = heights.map((height) =>
		{
			resizeBody(container, height);
			return fold(container).toggles.map(({text}) => text);
		});
		fireEvent.click(within(container).getByTestId("user-message-show-more"));
		const expanded = fold(container).toggles.map(({text}) => text);
		// Fitting again forgets the expansion, so the next overflow folds.
		resizeBody(container, 200);
		resizeBody(container, 400);

		expect(
			{
				labels,
				expanded,
				regrown: fold(container),
			},
		).toStrictEqual(
			{
				labels: [["Show more"], ["Show more"], ["Show more"], [], [], ["Show more"]],
				expanded: ["Show less"],
				regrown: FOLDED,
			},
		);
	});

	it("measures a folded message with its quotes at full length", () =>
	{
		const cutMeasures: boolean[] = [];
		Object.defineProperty(
			HTMLElement.prototype,
			"scrollHeight",
			{
				configurable: true,
				get(this: HTMLElement)
				{
					if (!this.matches(".cds-message-foldable")) return 100;
					const cut = this.hasAttribute("data-cds-folded");
					cutMeasures.push(cut);
					return cut ? 250 : 400;
				},
			},
		);
		const container = renderPrompt("<!-- reply -->\n> a long quote\n\nwhy?");
		const landed = fold(container);
		resizeBody(container, 0);

		const folded =
		{
			...FOLDED,
			body:
			{
				...FOLDED.body,
				className: "ground-next flex flex-col gap-1.25 cds-message-foldable cds-message-folded overflow-hidden",
			},
		};
		expect(
			{
				landed,
				measuredAgain: fold(container),
				cutMeasures: [...new Set(cutMeasures)],
			},
		).toStrictEqual(
			{
				landed: folded,
				measuredAgain: folded,
				cutMeasures: [false],
			},
		);
	});

	it("keeps controls hidden by the fold out of the tab order, and gives each its tabindex back", async () =>
	{
		scrollHeight = 400;
		const container = renderPrompt("see https://example.com/fabricated");
		const link = within(container).getByRole("link");
		const added = document.createElement("div");
		added.tabIndex = 0;
		const alreadyOut = document.createElement("button");
		alreadyOut.tabIndex = -1;
		const tabIndexes = () => [link, added, alreadyOut].map((element) => element.getAttribute("tabindex"));
		const button = within(container).getByTestId("user-message-show-more");
		await act(async () =>
		{
			container.querySelector(".cds-user-message-body")!.append(added, alreadyOut);
			// The MutationObserver reports in a microtask.
			await Promise.resolve();
		});
		const folded = tabIndexes();
		fireEvent.click(button);
		const expanded = tabIndexes();
		fireEvent.click(button);

		expect(
			{
				folded,
				expanded,
				refolded: tabIndexes(),
			},
		).toStrictEqual(
			{
				folded: ["-1", "-1", "-1"],
				expanded: [null, "0", "-1"],
				refolded: ["-1", "-1", "-1"],
			},
		);
	});

	it("opens the fold for visible keyboard focus inside it, and for focus already inside when it lands", () =>
	{
		scrollHeight = 400;
		const container = renderPrompt("see https://example.com/fabricated");
		const link = within(container).getByRole("link");
		const labels = () => fold(container).toggles.map(({text}) => text);
		const focusVisible = vi.spyOn(link, "matches").mockReturnValue(false);
		fireEvent.focus(link);
		const pointerFocus = labels();
		focusVisible.mockImplementation((selector) => selector === ":focus-visible");
		fireEvent.focus(link);
		const keyboardFocus = labels();
		focusVisible.mockRestore();
		resizeBody(container, 200);
		link.focus();
		resizeBody(container, 400);

		expect(
			{
				pointerFocus,
				keyboardFocus,
				focusedBeforeFold: labels(),
				tabIndex: link.getAttribute("tabindex"),
			},
		).toStrictEqual(
			{
				pointerFocus: ["Show more"],
				keyboardFocus: ["Show less"],
				focusedBeforeFold: ["Show less"],
				tabIndex: null,
			},
		);
	});

	it("cuts a folded message's quotes to two lines on screen, unless the message is only quotes", () =>
	{
		const css = withoutComments(readFileSync("src/styles/globals.css", "utf8"));
		const cut = css.lastIndexOf("@media not print", ruleStart(css, "[data-cds-folded] .cds-attachment-passage"));
		const only = ruleStart(css, ".cds-message-quotes:last-child");

		expect(
			[cut, only].map((start) => css.slice(start, blockEnd(css, start) + 1).replaceAll(/\s+/g, " ")),
		).toStrictEqual([
			"@media not print { [data-cds-folded] .cds-attachment-passage { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: var(--cds-quote-cut-lines, 2); max-height: var(--cds-quote-cut-height, 2lh); white-space: var(--cds-quote-cut-breaks, normal); overflow: hidden; } }",
			".cds-message-quotes:last-child { --cds-quote-cut-lines: none; --cds-quote-cut-height: none; --cds-quote-cut-breaks: pre-wrap; }",
		]);
	});

	it("fades the fold's last 3rem, and prints the whole message", () =>
	{
		const css = withoutComments(readFileSync("src/styles/globals.css", "utf8"));
		const start = ruleStart(css, ".cds-message-folded");
		const print = css.indexOf("@media print", start);

		expect(
			[css.slice(start, blockEnd(css, start) + 1), css.slice(print, blockEnd(css, print) + 1)].map((rule) =>
				rule.replaceAll(/\s+/g, " ").replaceAll("( ", "(").replaceAll(" )", ")"),
			),
		).toStrictEqual([
			".cds-message-folded { mask-image: linear-gradient(to bottom, black calc(100% - 3rem + max(0px, var(--user-message-clamp) - 100% - 2px) * 999), transparent calc(100% + max(0px, var(--user-message-clamp) - 100% - 2px) * 999)); }",
			"@media print { .cds-message-folded { mask-image: none; max-height: none !important; overflow: visible !important; } }",
		]);
	});
});
