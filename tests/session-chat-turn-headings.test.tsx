// @vitest-environment jsdom

import {cleanup, fireEvent, render, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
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
			value: vi.fn<HTMLElement["scrollIntoView"]>(),
		},
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

function renderRecords(records: unknown[], showCompactSummaries = true): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records);
	return render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries={showCompactSummaries}
			showTranscriptOnly={true}
			shouldScrollToEnd={false}
		/>,
	).container;
}

/**
 * The screen-reader heading opening every `group/msg` turn wrapper, as its `outerHTML`. A keyed user row's `[data-user-scope]` wrapper takes its
 * heading from the enclosing `[data-transcript-row]`, as upstream's does. A wrapper whose
 * first element child is not a heading contributes `null`, so a missing heading fails loudly.
 */
function turnHeadings(container: HTMLElement): (string | null)[]
{
	return Array.from(container.querySelectorAll("[class*='group/msg']")).map((wrapper) =>
	{
		const first = (wrapper.hasAttribute("data-user-scope") ? wrapper.parentElement : wrapper)?.firstElementChild;
		if (!(first instanceof HTMLHeadingElement)) return null;
		return first.outerHTML;
	});
}

/** Upstream Code's turn heading: an h3 (`turnHeadingLevel: 3`), find-omitted, the same shape for both speakers (`data-transcript-words` lives on the roving region, never the heading). */
function heading(text: string): string
{
	return `<h3 data-find-omitted="" class="sr-only select-none">${text}</h3>`;
}

const USER_TEXT =
{
	type: "user",
	uuid: "user-1",
	message:
	{
		role: "user",
		content: "Fabricated user message",
	},
};

const ASSISTANT_TEXT =
{
	type: "assistant",
	uuid: "assistant-1",
	message:
	{
		role: "assistant",
		content: [
			{
				type: "text",
				text: "Fabricated assistant response",
			},
		],
	},
};

const TOOL_CALL =
{
	type: "assistant",
	uuid: "assistant-tool-1",
	message:
	{
		role: "assistant",
		content: [
			{
				type: "tool_use",
				id: "t1",
				name: "Read",
				input:
				{
					file_path: "/a.ts",
				},
			},
		],
	},
};

const STOP_HOOK_FEEDBACK =
{
	type: "user",
	uuid: "user-meta-1",
	isMeta: true,
	message:
	{
		role: "user",
		content: "Stop hook feedback: fabricated",
	},
};

const COMMAND_INVOCATION =
{
	type: "user",
	uuid: "user-command-1",
	message:
	{
		role: "user",
		content: "<command-name>/fabricated</command-name><command-args>--dry-run</command-args>",
	},
};

const COMPACT_SUMMARY =
{
	type: "user",
	uuid: "user-compact-1",
	isCompactSummary: true,
	message:
	{
		role: "user",
		content: "Fabricated compact summary",
	},
};

describe("SessionChat turn headings", () =>
{
	it.each([
		{
			record: USER_TEXT,
			expectedHeading: "You said: Fabricated user message",
			firstAction: "Read by Claude",
		},
		{
			record: ASSISTANT_TEXT,
			expectedHeading: "Claude responded: Fabricated assistant response",
			firstAction: "Copy",
		},
		// A turn with only a tool call has no text, so its first item is the disabled Copy's reason wrapper.
		{
			record: TOOL_CALL,
			expectedHeading: "Claude responded",
			firstAction: "Copy: This message has no text to copy.",
		},
		{
			record: COMMAND_INVOCATION,
			expectedHeading: "You said: /fabricated --dry-run",
			firstAction: "Read by Claude",
		},
		{
			record: COMPACT_SUMMARY,
			expectedHeading: "You said: Compacted conversation",
			firstAction: "Copy",
		},
		{
			record:
			{
				...USER_TEXT,
				message:
				{
					role: "user",
					content: `${"word ".repeat(10)}\n\n${"x".repeat(100)}`,
				},
			},
			expectedHeading: `You said: ${"word ".repeat(10)}${"x".repeat(30)}`,
			firstAction: "Read by Claude",
		},
		{
			record:
			{
				...USER_TEXT,
				message:
				{
					role: "user",
					content: '@"src/alice.ts" @"docs/" Fabricated words about files',
				},
			},
			expectedHeading: "You said: Fabricated words about files",
			firstAction: "Read by Claude",
		},
		{
			record:
			{
				...USER_TEXT,
				message:
				{
					role: "user",
					content:
						"<!-- reply 1 -->\n> Fabricated quote\n\nFabricated answer\n\n<!-- attach -->\n> Fabricated excerpt",
				},
			},
			expectedHeading: "You said: Fabricated answer",
			firstAction: "Read by Claude",
		},
	])(
		"names the action reveal for its heading, focusing the toolbar root with $firstAction as the stop: $expectedHeading",
		({record, expectedHeading, firstAction}) =>
		{
			const container = renderRecords([record], false);
			if (record === COMPACT_SUMMARY)
				fireEvent.click(
					within(container).getByRole(
						"button",
						{
							name: "Compacted conversation",
						},
					),
				);
			const reveal = within(container).getByRole(
				"button",
				{
					name: `Show message actions for ${expectedHeading}`,
				},
			);
			fireEvent.click(reveal);
			expect(
				{
					heading: within(container).getByRole(
						"heading",
						{
							level: 3,
						},
					).textContent,
					name: reveal.getAttribute("aria-label"),
					focused: document.activeElement?.getAttribute("data-cds"),
					stop: ((stop) =>
						stop?.hasAttribute("data-cds-disabled-reason-wrapper") ? stop.querySelector("button") : stop)(
						document.activeElement?.querySelector<HTMLElement>('[tabindex="0"]'),
					)?.getAttribute("aria-label"),
				},
			).toStrictEqual(
				{
					heading: expectedHeading,
					name: `Show message actions for ${expectedHeading}`,
					focused: "MessageActions",
					stop: firstAction,
				},
			);
		},
	);

	it("opens the user and assistant turns with upstream's screen-reader headings", () =>
	{
		expect(turnHeadings(renderRecords([USER_TEXT, ASSISTANT_TEXT]))).toStrictEqual([
			heading("You said: Fabricated user message"),
			heading("Claude responded: Fabricated assistant response"),
		]);
	});

	it("leaves a prompt of files alone unheaded, its action reveal naming no words, as upstream does", () =>
	{
		const container = renderRecords([
			{
				...USER_TEXT,
				message:
				{
					role: "user",
					content: '@"src/alice.ts" @"docs/"',
				},
			},
		]);
		expect(
			{
				headings: container.querySelectorAll("h3").length,
				reveal: container.querySelector("button.sr-only")?.getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				headings: 0,
				reveal: "Show message actions",
			},
		);
	});

	it("labels a tool-only assistant turn as Claude", () =>
	{
		expect(turnHeadings(renderRecords([TOOL_CALL]))).toStrictEqual([heading("Claude responded")]);
	});

	it("quotes only the first 80 characters of the turn, whitespace collapsed", () =>
	{
		const long = `${"word ".repeat(10)}\n\n${"x".repeat(100)}`;
		const record =
		{
			...USER_TEXT,
			message:
			{
				role: "user",
				content: long,
			},
		};
		expect(turnHeadings(renderRecords([record]))).toStrictEqual([
			heading(`You said: ${"word ".repeat(10)}${"x".repeat(30)}`),
		]);
	});

	it("labels every user-side entry variant as You said, leaving the assistant-column stop-hook marker unheaded", () =>
	{
		const collapsedCompact = renderRecords([COMPACT_SUMMARY], false);
		const expandedCompact = renderRecords([COMPACT_SUMMARY], false);
		fireEvent.click(expandedCompact.querySelector("button")!);

		expect(
			{
				stopHookFeedback: turnHeadings(renderRecords([STOP_HOOK_FEEDBACK])),
				command: turnHeadings(renderRecords([COMMAND_INVOCATION])),
				collapsedCompactSummary: turnHeadings(collapsedCompact),
				expandedCompactSummary: turnHeadings(expandedCompact),
			},
		).toStrictEqual(
			{
				stopHookFeedback: [],
				command: [heading("You said: /fabricated --dry-run")],
				collapsedCompactSummary: [heading("You said: Compacted conversation")],
				expandedCompactSummary: [heading("You said: Compacted conversation")],
			},
		);
	});
});
