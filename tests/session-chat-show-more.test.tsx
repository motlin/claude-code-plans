// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {cleanup, fireEvent, render, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
import {blockEnd, ruleStart, withoutComments} from "./css-rule";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubSettings(
	{
		codeThemeDark: "github-dark",
	},
);
stubClaudeEvents();

class FakeResizeObserver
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
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
	Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
});

function renderPrompt(content: string): HTMLElement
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
	return render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries={true}
			showTranscriptOnly={true}
			shouldScrollToEnd={false}
			transcriptMode="normal"
		/>,
	).container;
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
