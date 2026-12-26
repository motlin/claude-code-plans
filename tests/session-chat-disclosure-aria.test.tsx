// @vitest-environment jsdom

import {cleanup, fireEvent, render, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubSettings();
stubClaudeEvents();

class NoopResizeObserver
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
	takeRecords(): ResizeObserverEntry[]
	{
		return [];
	}
}

globalThis.ResizeObserver = NoopResizeObserver;

afterEach(cleanup);

/** `count` tool calls in one assistant turn, each with its own result. */
function toolCallRecords(count: number): unknown[]
{
	const ids = Array.from(
		{
			length: count,
		},
		(_, index) => `t${index + 1}`,
	);
	return [
		{
			type: "assistant",
			uuid: "a1",
			message:
			{
				role: "assistant",
				content: ids.map((id) => (
				{
					type: "tool_use",
					id,
					name: "Grep",
					input:
					{
						pattern: `pattern-${id}`,
					},
				})),
			},
		},
		...ids.map((id) => (
		{
			type: "user",
			uuid: `r-${id}`,
			parentUuid: "a1",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: id,
						content: "1 match",
					},
				],
			},
		})),
	];
}

function renderTranscript(records: unknown[]): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records);
	return render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries
			showTranscriptOnly
			showThinking
			shouldScrollToEnd={false}
		/>,
	).container;
}

interface DisclosureState
{
	ariaExpanded: string | null;
	controls: string | null;
	controlsBody: boolean;
	bodyClassName: string | null;
	bodyText: string | null;
}

/** The disclosure state a screen reader would read off `element`. */
function disclosureState(element: Element | null): DisclosureState
{
	const controls = element?.getAttribute("aria-controls") ?? null;
	const body = controls === null ? null : document.getElementById(controls);
	return {
		ariaExpanded: element?.getAttribute("aria-expanded") ?? null,
		controls,
		controlsBody: body !== null,
		bodyClassName: body?.className ?? null,
		bodyText: body?.textContent ?? null,
	};
}

/** The id of the panel mounted right after `toggle`, found without reading aria-controls. */
function panelId(toggle: Element | null): string
{
	const panel = toggle?.nextElementSibling;
	if (!panel?.id) throw new Error("Expected a panel with an id after the toggle");
	return panel.id;
}

describe("SessionChat disclosure accessibility", () =>
{
	it("mounts a single tool row body only while its disclosure is expanded", async () =>
	{
		const container = renderTranscript(toolCallRecords(1));
		const control = container.querySelector('[role="button"]');
		const collapsed = disclosureState(control);

		fireEvent.click(control!);

		await waitFor(() =>
		{
			expect(disclosureState(control)).toStrictEqual(
				{
					ariaExpanded: "true",
					controls: panelId(control),
					controlsBody: true,
					bodyClassName: "flow-root",
					bodyText: "Inputpattern: pattern-t1Output1 match",
				},
			);
		});

		const expanded = disclosureState(control);
		const expandedPanelId = panelId(control);
		fireEvent.click(control!);

		expect(
			{
				collapsed,
				expanded,
				collapsedAgain: disclosureState(control),
			},
		).toStrictEqual(
			{
				collapsed:
				{
					ariaExpanded: "false",
					controls: null,
					controlsBody: false,
					bodyClassName: null,
					bodyText: null,
				},
				expanded:
				{
					ariaExpanded: "true",
					controls: expandedPanelId,
					controlsBody: true,
					bodyClassName: "flow-root",
					bodyText: "Inputpattern: pattern-t1Output1 match",
				},
				collapsedAgain:
				{
					ariaExpanded: "false",
					controls: null,
					controlsBody: false,
					bodyClassName: null,
					bodyText: null,
				},
			},
		);
	});

	it("exposes aria-expanded and aria-controls on the grouped tool summary button, toggling on click", () =>
	{
		const container = renderTranscript(toolCallRecords(2));
		const control = container.querySelector("button");
		const collapsed = disclosureState(control);

		fireEvent.click(control as Element);

		expect(
			{
				collapsed,
				expanded: disclosureState(control),
			},
		).toStrictEqual(
			{
				collapsed:
				{
					ariaExpanded: "false",
					controls: null,
					controlsBody: false,
					bodyClassName: null,
					bodyText: null,
				},
				expanded:
				{
					ariaExpanded: "true",
					controls: panelId(control),
					controlsBody: true,
					bodyClassName: "flow-root",
					bodyText: "Searched pattern-t1Searched pattern-t2",
				},
			},
		);
	});
});
