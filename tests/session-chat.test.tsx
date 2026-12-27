// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {join} from "node:path";
import {cleanup, fireEvent, render, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, it, expect, vi} from "vite-plus/test";
import {renderToStaticMarkup} from "react-dom/server";
import {SessionChat} from "../src/components/session-chat";
import {StreamingMessage} from "../src/components/streaming-message";
import {BackgroundTasksOpenerProvider} from "../src/components/background-tasks-opener-context";
import {SubagentOpenerProvider} from "../src/components/subagent-opener-context";
import {TURN_STATUS_ROW_GEOMETRY} from "../src/components/turn-status-row-geometry";
import {processTranscript} from "../src/lib/transcript";
import type {Subagent} from "../src/lib/subagents";
import type {TranscriptMode} from "../src/lib/transcript-mode";
import {ruleStart} from "./css-rule";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubSettings(
	{
		showDebug: true,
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
}

beforeEach(() =>
{
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Fixtures: real JSONL records captured from ~/.claude/projects (see
// tests/fixtures/user-message-shapes.json). Each shape is one user record.
// ---------------------------------------------------------------------------

const FIXTURE_PATH = join(process.cwd(), "tests", "fixtures", "user-message-shapes.json");
const SHAPES = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Record<string, unknown>;
const GLOBAL_STYLES_PATH = join(process.cwd(), "src", "styles", "globals.css");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface RenderOverrides
{
	showCompactSummaries?: boolean;
	showTranscriptOnly?: boolean;
	transcriptMode?: TranscriptMode;
}

function renderRecord(
	record: unknown,
	overrides: RenderOverrides,
	defaults: Required<Omit<RenderOverrides, "transcriptMode">>,
): string
{
	const {lines, toolResultMap} = processTranscript([record]);
	return renderToStaticMarkup(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries={overrides.showCompactSummaries ?? defaults.showCompactSummaries}
			showTranscriptOnly={overrides.showTranscriptOnly ?? defaults.showTranscriptOnly}
			transcriptMode={overrides.transcriptMode ?? "normal"}
		/>,
	);
}

function renderShape(shapeKey: string, overrides: RenderOverrides = {}): string
{
	const record = SHAPES[shapeKey];
	expect(record, `fixture ${shapeKey} missing`).toBeDefined();
	// Shapes test rendering: enable both flags by default so the bubbles appear.
	return renderRecord(
		record,
		overrides,
		{
			showCompactSummaries: true,
			showTranscriptOnly: true,
		},
	);
}

function findClassName(html: string, marker: string): string | null
{
	return html.match(new RegExp(`<div class="([^"]*${marker}[^"]*)"`))?.[1] ?? null;
}

/** Every `rounded*` utility on a class list, in source order. */
function cornerClasses(className: string | null): string[]
{
	return (className ?? "").split(" ").filter((token) => token.startsWith("rounded"));
}

/** The body of a top-level CSS block (`:root`, `.dark`) from globals.css. */
function extractBlock(styles: string, selector: string): string
{
	const start = ruleStart(styles, selector);
	expect(start, `${selector} block missing from globals.css`).toBeGreaterThan(-1);
	return styles.slice(start, styles.indexOf("\n}", start));
}

function readToken(block: string, name: string): string | null
{
	return block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? null;
}

// Labels that should never leak onto user-initiated bubbles (shapes A and F).
// 'Automated' is the legacy badge from the bug, 'Slash command body' the retired
// label for isMeta skill bodies; the rest are LabeledAutomatedEntry's labels.
const AUTOMATED_LABELS = [
	"Automated",
	"Request interrupted",
	"Compact summary",
	"Stop hook feedback",
	"Slash command body",
];

describe("SessionChat body typography", () =>
{
	it("renders transcript and streaming prose with the upstream 14px/20px body token", () =>
	{
		const styles = readFileSync(GLOBAL_STYLES_PATH, "utf8");
		const userHtml = renderRecord(
			{
				type: "user",
				message:
				{
					role: "user",
					content: "Fabricated user message",
				},
			},
			{},
			{
				showCompactSummaries: true,
				showTranscriptOnly: true,
			},
		);
		const assistantHtml = renderRecord(
			{
				type: "assistant",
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
			},
			{},
			{
				showCompactSummaries: true,
				showTranscriptOnly: true,
			},
		);
		const streamingHtml = renderToStaticMarkup(
			<StreamingMessage
				text="Fabricated streaming response"
				isComplete={false}
				sentPrompt="Fabricated streaming prompt"
			/>,
		);

		expect(
			{
				bodyFontSize: styles.match(/--upstream-text-body:\s*([^;]+);/)?.[1] ?? null,
				bodyLineHeight: styles.match(/--upstream-leading-body:\s*([^;]+);/)?.[1] ?? null,
				primaryTextColor: readToken(extractBlock(styles, "@theme inline"), "--color-primary"),
				secondaryTextColor: readToken(extractBlock(styles, "@theme inline"), "--color-secondary"),
				legacyPrimaryTextColor: readToken(extractBlock(styles, "@theme inline"), "--color-assistant-primary"),
				legacySecondaryTextColor: readToken(
					extractBlock(styles, "@theme inline"),
					"--color-assistant-secondary",
				),
				sessionColumnClassName: findClassName(userHtml, "pt-4 pb-4 text-body"),
				userBubbleClassName: findClassName(userHtml, "user-message-bubble"),
				assistantProseClassName: findClassName(assistantHtml, "relative min-w-0 text-body"),
				streamingBubbleClassName: findClassName(streamingHtml, "user-message-bubble"),
				streamingPromptRowClassName: findClassName(streamingHtml, "items-end mb-6"),
				streamingProseClassName: findClassName(streamingHtml, "min-w-0 text-body"),
			},
		).toStrictEqual(
			{
				bodyFontSize: "14px",
				bodyLineHeight: "20px",
				primaryTextColor: "var(--upstream-text-primary)",
				secondaryTextColor: "var(--upstream-text-secondary)",
				legacyPrimaryTextColor: null,
				legacySecondaryTextColor: null,
				sessionColumnClassName: "chat-column chat-list-column pt-4 pb-4 text-body transcript-text",
				userBubbleClassName:
					"user-message-bubble cds-message-bubble group/bubble relative flex min-w-0 flex-col gap-[8px] rounded-card px-4 py-3 text-prose font-normal break-words select-text text-user-msg-text max-w-[85%] bg-user-msg-bg ground-over ground-fill-user-msg *:ground-next",
				assistantProseClassName: "relative min-w-0 text-body text-primary",
				streamingBubbleClassName:
					"user-message-bubble cds-message-bubble group/bubble relative flex min-w-0 flex-col gap-[8px] rounded-card px-4 py-3 text-prose font-normal break-words select-text text-user-msg-text max-w-[85%] bg-user-msg-bg ground-over ground-fill-user-msg *:ground-next",
				streamingPromptRowClassName:
					"group/message-row flex w-full min-w-0 flex-col gap-g6 font-sans [--cds-text-wrap-style:auto] ms-auto items-end mb-6",
				streamingProseClassName: "min-w-0 text-body text-primary",
			},
		);
	});
});

describe("SessionChat user bubble chrome", () =>
{
	it("paints every user bubble with the upstream neutral wash and uniform 12px card corners", () =>
	{
		const styles = readFileSync(GLOBAL_STYLES_PATH, "utf8");
		const streamingHtml = renderToStaticMarkup(
			<StreamingMessage
				text="Fabricated streaming response"
				isComplete={false}
				sentPrompt="Fabricated streaming prompt"
			/>,
		);

		expect(
			{
				lightBg: readToken(extractBlock(styles, ":root"), "--user-msg-bg"),
				lightText: readToken(extractBlock(styles, ":root"), "--user-msg-text"),
				darkBg: readToken(extractBlock(styles, ".dark"), "--user-msg-bg"),
				darkText: readToken(extractBlock(styles, ".dark"), "--user-msg-text"),
				userCorners: cornerClasses(findClassName(renderShape("A"), "user-message-bubble")),
				automatedCorners: cornerClasses(findClassName(renderShape("C"), "user-message-bubble")),
				streamingCorners: cornerClasses(findClassName(streamingHtml, "user-message-bubble")),
			},
		).toStrictEqual(
			{
				lightBg: "var(--upstream-alpha-1)",
				lightText: "var(--upstream-text-primary)",
				darkBg: "var(--upstream-alpha-1)",
				darkText: "var(--upstream-text-primary)",
				userCorners: ["rounded-card"],
				automatedCorners: ["rounded-card"],
				streamingCorners: ["rounded-card"],
			},
		);
	});
});

describe("SessionChat user-message shapes", () =>
{
	it("Shape A — plain text renders the regular user bubble with no automated label", () =>
	{
		const html = renderShape("A");

		// Neutral user-bubble class is present.
		expect(html).toContain("bg-user-msg-bg");
		// Gray automated bubble class is NOT present.
		expect(html).not.toContain("bg-auto-msg-bg");

		// None of the automated labels appear (this is the regression test for
		// the original "Automated" badge bug — every plain user message used to
		// get tagged because userType is always 'external' in real JSONL).
		for (const label of AUTOMATED_LABELS)
		{
			expect(html, `Shape A must not contain label "${label}"`).not.toContain(`>${label}<`);
		}
	});

	it('Shape B — Request interrupted renders gray bubble with the "Request interrupted" label in Verbose', () =>
	{
		const html = renderShape(
			"B",
			{
				transcriptMode: "verbose",
			},
		);

		expect(html).toContain("bg-auto-msg-bg");
		expect(html).toContain(">Request interrupted<");
	});

	it('Shape C — Compact summary renders gray bubble with the "Compact summary" label', () =>
	{
		const html = renderShape("C");

		expect(html).toContain("bg-auto-msg-bg");
		expect(html).toContain(">Compact summary<");
	});

	it('Shape D — Stop hook feedback collapses into the "Hook re-prompted Claude" marker', () =>
	{
		const html = renderShape("D");

		expect(
			{
				hasAutomatedBubble: html.includes("bg-auto-msg-bg"),
				hasLabel: html.includes(">Stop hook feedback<"),
				hasMarker: html.includes(">Hook re-prompted Claude<"),
			},
		).toStrictEqual(
			{
				hasAutomatedBubble: false,
				hasLabel: false,
				hasMarker: true,
			},
		);
	});

	it("Shape E — slash command body renders nothing, like upstream", () =>
	{
		const html = renderShape("E");

		expect(
			{
				hasAutomatedBubble: html.includes("bg-auto-msg-bg"),
				hasLabel: html.includes(">Slash command body<"),
				hasSkillBody: html.includes("Base directory for this skill"),
			},
		).toStrictEqual(
			{
				hasAutomatedBubble: false,
				hasLabel: false,
				hasSkillBody: false,
			},
		);
	});

	it("Shape C — compact summary collapses to a stub when showCompactSummaries=false", () =>
	{
		const html = renderShape(
			"C",
			{
				showCompactSummaries: false,
			},
		);

		// Upstream's collapsed marker row stands in for the summary.
		expect(html).toContain(">Compacted conversation<");
		// Full automated bubble is NOT rendered.
		expect(html).not.toContain("bg-auto-msg-bg");
	});

	it("Shape C — compact summary renders fully when showCompactSummaries=true", () =>
	{
		const html = renderShape(
			"C",
			{
				showCompactSummaries: true,
			},
		);

		// Full automated bubble IS rendered.
		expect(html).toContain("bg-auto-msg-bg");
		expect(html).toContain(">Compact summary<");
		// The collapsed marker row is NOT shown.
		expect(html).not.toContain("Compacted conversation");
	});

	it("Shape F — a document block is a file tile above the bubble, with the message menu and no automated label", () =>
	{
		const shape = SHAPES["F"] as
		{
			message:
			{
				role: string;
				content: unknown[];
			};
		};
		const withText =
		{
			...shape,
			isMeta: false,
			uuid: "test-uuid-with-text",
			message:
			{
				...shape.message,
				content: [
					{
						type: "text",
						text: "Please review",
					},
					...shape.message.content,
				],
			},
		};
		const {lines, toolResultMap} = processTranscript([shape, withText]);
		const {container} = render(
			<SessionChat
				sessionId="test-session"
				lines={lines}
				toolResultMap={toolResultMap}
				showCompactSummaries
				showTranscriptOnly
			/>,
		);
		const tiles = Array.from(
			container.querySelectorAll("[data-cds=MessageAttachments] > [data-cds=MessageAttachmentsFile]"),
		);
		const [, tile] = tiles;
		if (tile === undefined) throw new Error("no file tile beside the text");
		fireEvent.contextMenu(tile);
		const bubbles = Array.from(container.querySelectorAll(".user-message-bubble"));
		const pdfTile =
		{
			spoken: ["PDF"],
			drawn: "PDF",
			badge: "PDF",
			line2: "File",
			sketch: "M6 7h15v3H6zM6 14h26v2H6zM6 19h26v2H6zM6 24h17v2H6z",
			buttons: 0,
		};

		// Document attachments should fall through the user-initiated path, not
		// the labeled automated path — even though the fixture has isMeta=true.
		expect(
			{
				tiles: tiles.map((each) => (
				{
					spoken: Array.from(each.querySelectorAll(".sr-only"), (name) => name.textContent),
					drawn: each.querySelector("[data-file-tile-name]")?.textContent,
					badge: each.querySelector("[data-cds=Badge]")?.textContent,
					line2: each.querySelector("[data-file-tile-caption]")?.textContent,
					sketch: each.querySelectorAll("path")[1]?.getAttribute("d"),
					buttons: each.querySelectorAll("[role=button]").length,
				})),
				tileThenBubble: bubbles.map(
					(bubble) => tile.compareDocumentPosition(bubble) === Node.DOCUMENT_POSITION_FOLLOWING,
				),
				hasOldChip: container.textContent.includes("PDF attached"),
				automatedLabels: AUTOMATED_LABELS.filter((label) => container.innerHTML.includes(`>${label}<`)),
				menuRows: Array.from(
					document.querySelectorAll("[role=menu] [role=menuitem]"),
					(row) => row.textContent,
				),
			},
		).toStrictEqual(
			{
				tiles: [pdfTile, pdfTile],
				tileThenBubble: [true],
				hasOldChip: false,
				automatedLabels: [],
				menuRows: ["Copy message", "Copy message as Markdown", "Attach message as context"],
			},
		);
	});
});

describe("SessionChat turn origin captions", () =>
{
	it("keeps origin and prompt-source captions out of the visible transcript, like upstream", () =>
	{
		const html = renderRecord(
			{
				type: "user",
				message:
				{
					role: "user",
					content: "Background agents were stopped by the user.",
				},
				promptSource: "system",
				queuePriority: "later",
				turnOrigin: "scheduled",
				scheduledTaskId: "e283ee16",
			},
			{},
			{
				showCompactSummaries: true,
				showTranscriptOnly: true,
			},
		);

		expect(
			["System prompt", "queued for later", "Scheduled task"].filter((caption) => html.includes(caption)),
		).toStrictEqual([]);
	});
});

describe("SessionChat source links", () =>
{
	it("uses the parsed snake_case record session identifier", () =>
	{
		const html = renderRecord(
			{
				type: "user",
				uuid: "record-uuid",
				session_id: "record-session",
				message:
				{
					role: "user",
					content: "Session-specific source",
				},
			},
			{},
			{
				showCompactSummaries: true,
				showTranscriptOnly: true,
			},
		);

		expect(html).toContain('href="/session/record-session/source/record-uuid"');
		expect(html).not.toContain('href="/session/test-session/source/record-uuid"');
	});
});

// ---------------------------------------------------------------------------
// Transcript-only suppression: records with isVisibleInTranscriptOnly=true and
// isCompactSummary=false (the broader catch-all category, distinct from compact
// summaries) should be fully suppressed when showTranscriptOnly=false.
// ---------------------------------------------------------------------------

const TRANSCRIPT_ONLY_TEXT = "TRANSCRIPT_ONLY_MARKER_PHRASE_FOR_TEST";

const TRANSCRIPT_ONLY_RECORD =
{
	parentUuid: "00000000-0000-0000-0000-000000000001",
	isSidechain: false,
	type: "user",
	message:
	{
		role: "user",
		content: TRANSCRIPT_ONLY_TEXT,
	},
	isVisibleInTranscriptOnly: true,
	isCompactSummary: false,
	uuid: "00000000-0000-0000-0000-000000000002",
	timestamp: "2026-05-07T00:00:00.000Z",
	userType: "external",
	entrypoint: "cli",
	cwd: "/tmp/test",
	sessionId: "00000000-0000-0000-0000-000000000003",
	version: "2.1.132",
	gitBranch: "main",
	slug: "transcript-only-test",
};

function renderTranscriptOnly(overrides: RenderOverrides): string
{
	// Default both flags to false so isLineVisible can suppress the row.
	return renderRecord(
		TRANSCRIPT_ONLY_RECORD,
		overrides,
		{
			showCompactSummaries: false,
			showTranscriptOnly: false,
		},
	);
}

describe("SessionChat transcript-only suppression", () =>
{
	it("omits the row entirely when isVisibleInTranscriptOnly=true && isCompactSummary=false && showTranscriptOnly=false", () =>
	{
		const html = renderTranscriptOnly(
			{
				showTranscriptOnly: false,
			},
		);

		// The marker text must not appear anywhere in the output: the line is
		// fully filtered out by isLineVisible() before the renderer ever sees it.
		expect(html).not.toContain(TRANSCRIPT_ONLY_TEXT);
		// Neither the labeled automated bubble nor the regular user bubble.
		expect(html).not.toContain("bg-auto-msg-bg");
		expect(html).not.toContain("bg-user-msg-bg");
	});

	it("renders the row fully when isVisibleInTranscriptOnly=true && isCompactSummary=false && showTranscriptOnly=true", () =>
	{
		const html = renderTranscriptOnly(
			{
				showTranscriptOnly: true,
			},
		);

		// The marker text appears.
		expect(html).toContain(TRANSCRIPT_ONLY_TEXT);
		// The compact-summary classifier in classifyUserContent treats
		// isVisibleInTranscriptOnly=true the same as isCompactSummary=true,
		// so it falls through to the LabeledAutomatedEntry "Compact summary"
		// path — the gray automated bubble is shown.
		expect(html).toContain("bg-auto-msg-bg");
	});
});

function renderTranscript(records: unknown[]): string
{
	const {lines, toolResultMap} = processTranscript(records);
	return renderToStaticMarkup(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries
			showTranscriptOnly
		/>,
	);
}

function renderTranscriptElement(records: unknown[], sessionLive: boolean | null = null): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records);
	return render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			sessionLive={sessionLive}
			showCompactSummaries
			showTranscriptOnly
			shouldScrollToEnd={false}
		/>,
	).container;
}

/** Class list of every turn wrapper (`<div data-record-index="N">`), in document order. */
function turnWrapperClassNames(html: string): string[]
{
	return [...html.matchAll(/<div data-record-index="\d+" class="([^"]*)"/g)].map((match) => match[1] ?? "");
}

describe("SessionChat turn spacing", () =>
{
	it("pads every assistant turn wrapper with --chat-turn-gap, leaves the prompt's gap to its reply boundary, and spaces intra-turn blocks with --chat-item-gap", () =>
	{
		const styles = readFileSync(GLOBAL_STYLES_PATH, "utf8");
		const html = renderTranscript([
			{
				type: "user",
				uuid: "u1",
				message:
				{
					role: "user",
					content: "Fabricated user message",
				},
			},
			{
				type: "assistant",
				uuid: "a1",
				parentUuid: "u1",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Fabricated first assistant response",
						},
					],
				},
			},
			{
				type: "assistant",
				uuid: "a2",
				parentUuid: "a1",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Fabricated second assistant response",
						},
					],
				},
			},
		]);

		expect(
			{
				turnGap: styles.match(/--chat-turn-gap:\s*([^;]+);/)?.[1] ?? null,
				itemGap: styles.match(/--chat-item-gap:\s*([^;]+);/)?.[1] ?? null,
				// Every assistant turn is padded, including the second one that follows
				// another assistant turn; the prompt's reply row carries its boundary.
				turnWrappers: turnWrapperClassNames(html),
				itemGapColumns: (html.match(/gap-\[var\(--chat-item-gap\)\]/g) ?? []).length,
			},
		).toStrictEqual(
			{
				turnGap: "15px",
				itemGap: "10px",
				turnWrappers: [
					"group relative",
					"group/msg flex flex-col w-full pb-[var(--chat-turn-gap)] empty:pb-0 [&amp;:has([data-turn-mark-left-empty]):not(:has([data-record-index]~[data-record-index]))]:pb-0",
					"group/msg flex flex-col w-full pb-[var(--chat-turn-gap)] empty:pb-0 [&amp;:has([data-turn-mark-left-empty]):not(:has([data-record-index]~[data-record-index]))]:pb-0",
				],
				itemGapColumns: 2,
			},
		);
	});
});

/** Class list of every tool card shell, in document order. */
/** Upstream shared-9 `Cd`'s card. */
const TURN_STATUS_CARD_CLASS =
	"[--cds-assistant-message-text-inset:0px] [--cds-assistant-message-text-stop:0px] flex min-w-0 flex-col divide-y overflow-y-clip rounded-card shadow-card-ring forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText]";
/** The group card: `Cd`'s card with upstream `hm`'s cell padding and row radius on each step. */
const GROUP_CARD = `${TURN_STATUS_CARD_CLASS} [&>*]:[--cds-row-radius:calc(var(--upstream-radius)_-_0.125rem)] [&>*]:min-w-0 [&>*]:px-[var(--cds-turn-status-card-pad-x,var(--cds-pad-md))] [&>*]:py-sm [&>*]:[--cds-assistant-message-text-inset:0px] [&>*]:[--cds-assistant-message-text-stop:0px]`;

function toolCardClassNames(container: HTMLElement): string[]
{
	return [...container.querySelectorAll("[data-turn-status-panel] > div")].map((element) => element.className);
}

function disclosureControls(container: HTMLElement): HTMLElement[]
{
	return [...container.querySelectorAll<HTMLElement>('[aria-expanded="false"]')];
}

async function expandSingleToolRow(container: HTMLElement): Promise<void>
{
	const [control] = disclosureControls(container);
	if (!control) throw new Error("Expected one collapsed tool disclosure.");
	fireEvent.click(control);
	await waitFor(() =>
	{
		if (container.querySelector(".group\\/body") === null)
		{
			throw new Error("Expected the expanded renderer body to mount.");
		}
	});
}

function expandGroupSummary(container: HTMLElement): void
{
	const [control] = disclosureControls(container);
	if (!control) throw new Error("Expected one collapsed tool group.");
	fireEvent.click(control);
}

/** The tool_result record answering one call, parented to the record that made it. */
function toolResultRecord(callId: string, parentUuid: string): unknown
{
	return {
		type: "user",
		uuid: `r-${callId}`,
		parentUuid,
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: callId,
					content: "Fabricated tool result",
				},
			],
		},
	};
}

function toolCallRecords(
	calls:
	{
		id: string;
		name: string;
		input: unknown;
	}[],
): unknown[]
{
	return [
		{
			type: "assistant",
			uuid: "a1",
			message:
			{
				role: "assistant",
				content: calls.map((call) => (
				{
					type: "tool_use",
					...call,
				})),
			},
		},
		...calls.map((call) => toolResultRecord(call.id, "a1")),
	];
}

/** A lone step's body scope inside its padded card cell. */
const LONE_CARD_SCOPE =
	"flex min-w-0 items-start gap-xs font-sans text-body font-normal text-secondary not-italic py-[calc(var(--cds-pad-md)_-_var(--cds-pad-sm))] [--cds-assistant-message-text-inset:0px] [--cds-assistant-message-text-stop:0px]";

describe("SessionChat tool card chrome", () =>
{
	it("mounts the correct tool card surface only after its row expands", async () =>
	{
		const styles = readFileSync(GLOBAL_STYLES_PATH, "utf8");
		const bash = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Bash",
					input:
					{
						command: "ls -la",
					},
				},
			]),
		);
		const edit = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t2",
					name: "Edit",
					input:
					{
						file_path: "/repo/src/a.ts",
						old_string: "a",
						new_string: "b",
					},
				},
			]),
		);
		const read = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t3",
					name: "Read",
					input:
					{
						file_path: "/repo/src/a.ts",
					},
				},
			]),
		);
		const notebook = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t4",
					name: "NotebookEdit",
					input:
					{
						notebook_path: "/repo/src/a.ipynb",
						new_source: "b",
					},
				},
			]),
		);
		const collapsedCards =
		{
			bash: toolCardClassNames(bash),
			edit: toolCardClassNames(edit),
			notebook: toolCardClassNames(notebook),
			read: toolCardClassNames(read),
		};

		await Promise.all([bash, edit, notebook, read].map(expandSingleToolRow));

		expect(
			{
				lightOutline: readToken(extractBlock(styles, ":root"), "--card-outline"),
				darkOutline: readToken(extractBlock(styles, ".dark"), "--card-outline"),
				outlineRing: styles.includes("box-shadow: inset 0 0 0 1px var(--card-outline);"),
				collapsedCards,
				bashCard: toolCardClassNames(bash),
				editCard: toolCardClassNames(edit),
				notebookCard: toolCardClassNames(notebook),
				readCard: toolCardClassNames(read),
				cells: [bash, edit, notebook, read].map((container) =>
				{
					const cell = container.querySelector("[data-turn-status-panel] > div > div");
					return [cell?.className, cell?.firstElementChild?.className];
				}),
				fillsAnyCardWithT1: bash.querySelector(".bg-t1") !== null || edit.querySelector(".bg-t1") !== null,
			},
		).toStrictEqual(
			{
				lightOutline: "#00000014",
				darkOutline: "#ffffff0a",
				outlineRing: true,
				collapsedCards:
				{
					bash: [],
					edit: [],
					notebook: [],
					read: [],
				},
				bashCard: [TURN_STATUS_CARD_CLASS],
				editCard: [TURN_STATUS_CARD_CLASS],
				notebookCard: [TURN_STATUS_CARD_CLASS],
				readCard: [TURN_STATUS_CARD_CLASS],
				cells: Array.from(
					{
						length: 4,
					},
					() => ["relative min-w-0 px-md py-sm", LONE_CARD_SCOPE],
				),
				fillsAnyCardWithT1: false,
			},
		);
	});
});

/** A grouped step's body scope, which hides itself while its renderers draw nothing. */
const GROUPED_SCOPE =
	"flex min-w-0 items-start gap-xs font-sans text-body font-normal text-secondary not-italic pt-sm pb-[calc(var(--cds-pad-md)_-_var(--cds-pad-sm))] [--cds-assistant-message-text-inset:0px] [--cds-assistant-message-text-stop:0px] not-has-[[data-tool-body]:not(:empty)]:hidden";

/** Each grouped body's scope class, and whether its renderer drew anything into the element the scope's guard reads. */
function toolBodyScopes(container: HTMLElement)
{
	return [...container.querySelectorAll(".group\\/body")].map((element) => (
	{
		scope: element.parentElement?.parentElement?.className,
		drawn: [...element.querySelectorAll("[data-tool-body]")].map((body) => body.childNodes.length > 0),
	}));
}

/** Class list of every expanding-body wrapper (`group/body ...`), in document order. */
function toolBodyClassNames(container: HTMLElement): string[]
{
	return [...container.querySelectorAll(".group\\/body")].map((element) => element.className);
}

describe("SessionChat nested tool rows", () =>
{
	it("mounts nested bodies without nested card shells after each row expands", async () =>
	{
		const groupedBash = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Bash",
					input:
					{
						command: "git status",
					},
				},
				{
					id: "t2",
					name: "Bash",
					input:
					{
						command: "git log --oneline",
					},
				},
			]),
		);
		const groupedRead = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Read",
					input:
					{
						file_path: "/repo/src/a.ts",
					},
				},
				{
					id: "t2",
					name: "Read",
					input:
					{
						file_path: "/repo/src/b.ts",
					},
				},
			]),
		);
		const singleBash = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Bash",
					input:
					{
						command: "git status",
					},
				},
			]),
		);

		const singlePowerShell = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "PowerShell",
					input:
					{
						command: "Get-ChildItem",
					},
				},
			]),
		);

		const singleGrep = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Grep",
					input:
					{
						pattern: "example",
					},
				},
			]),
		);

		// A call in flight with no input: its renderer draws nothing.
		const groupedEmpty = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Bash",
					input:
					{
						command: "git status",
					},
				},
				{
					id: "t2",
					name: "mcp__example__ping",
					input: {},
				},
			]).slice(0, -1),
		);

		const collapsedBodies =
		{
			groupedBash: toolBodyClassNames(groupedBash),
			groupedRead: toolBodyClassNames(groupedRead),
			singleBash: toolBodyClassNames(singleBash),
		};
		expandGroupSummary(groupedBash);
		expandGroupSummary(groupedRead);
		expandGroupSummary(groupedEmpty);
		for (const control of disclosureControls(groupedEmpty)) fireEvent.click(control);
		for (const control of disclosureControls(groupedBash)) fireEvent.click(control);
		for (const control of disclosureControls(groupedRead)) fireEvent.click(control);
		await expandSingleToolRow(singleBash);
		await expandSingleToolRow(singlePowerShell);
		await expandSingleToolRow(singleGrep);
		const grepCell = singleGrep.querySelector("[data-turn-status-panel] > div > div");
		await waitFor(() =>
		{
			if (
				[groupedBash, groupedRead, groupedEmpty].some((container) => toolBodyClassNames(container).length !== 2)
			)
				throw new Error("Expected each nested renderer body to mount.");
		});

		expect(
			{
				collapsedBodies,
				groupedBashCards: toolCardClassNames(groupedBash),
				groupedBashBodies: toolBodyClassNames(groupedBash),
				groupedBashScopes: toolBodyScopes(groupedBash),
				groupedReadCards: toolCardClassNames(groupedRead),
				groupedReadBodies: toolBodyClassNames(groupedRead),
				groupedReadScopes: toolBodyScopes(groupedRead),
				groupedEmptyScopes: toolBodyScopes(groupedEmpty),
				singleBashCards: toolCardClassNames(singleBash),
				singleBashBodies: toolBodyClassNames(singleBash),
				singlePowerShellCards: toolCardClassNames(singlePowerShell),
				singlePowerShellBodies: toolBodyClassNames(singlePowerShell),
				singleGrepCards: toolCardClassNames(singleGrep),
				singleGrepCell: [grepCell?.className, grepCell?.firstElementChild?.className],
				singleGrepBodies: toolBodyClassNames(singleGrep),
			},
		).toStrictEqual(
			{
				collapsedBodies:
				{
					groupedBash: [],
					groupedRead: [],
					singleBash: [],
				},
				groupedBashCards: [GROUP_CARD],
				groupedBashBodies: [
					"epitaxy-code-size group/body relative flex w-full pt-xs",
					"epitaxy-code-size group/body relative flex w-full pt-xs",
				],
				groupedBashScopes: [
					{
						scope: GROUPED_SCOPE,
						drawn: [true],
					},
					{
						scope: GROUPED_SCOPE,
						drawn: [true],
					},
				],
				groupedReadCards: [GROUP_CARD],
				groupedReadBodies: [
					"epitaxy-code-size group/body flex w-full flex-col pt-xs",
					"epitaxy-code-size group/body flex w-full flex-col pt-xs",
				],
				groupedReadScopes: [
					{
						scope: GROUPED_SCOPE,
						drawn: [true],
					},
					{
						scope: GROUPED_SCOPE,
						drawn: [true],
					},
				],
				groupedEmptyScopes: [
					{
						scope: GROUPED_SCOPE,
						drawn: [true],
					},
					{
						scope: GROUPED_SCOPE,
						drawn: [false],
					},
				],
				singleBashCards: [TURN_STATUS_CARD_CLASS],
				singleBashBodies: ["epitaxy-code-size group/body flex w-full flex-col"],
				singlePowerShellCards: [TURN_STATUS_CARD_CLASS],
				singlePowerShellBodies: ["epitaxy-code-size group/body flex w-full flex-col"],
				singleGrepCards: [TURN_STATUS_CARD_CLASS],
				singleGrepCell: ["relative min-w-0 px-md py-sm", LONE_CARD_SCOPE],
				singleGrepBodies: ["epitaxy-code-size group/body relative flex w-full"],
			},
		);
	});
});

describe("SessionChat task calls", () =>
{
	it("keeps a group of five TaskCreate calls as five ordinary rows, with no tasks view header, as upstream", () =>
	{
		const grouped = renderTranscriptElement(
			toolCallRecords(
				["Alice", "Bob", "Charlie", "Dana", "Eve"].map((name, index) => (
				{
					id: `t${index}`,
					name: "TaskCreate",
					input:
					{
						subject: `Example ${name} task`,
					},
				})),
			),
		);
		const before = grouped.textContent.match(/\d+ tasks/)?.[0] ?? null;
		expandGroupSummary(grouped);

		expect(
			{
				before,
				rows: grouped.querySelectorAll(".divide-y > [data-tool-row]").length,
				headings: grouped.querySelectorAll("h3:not([data-find-omitted])").length,
			},
		).toStrictEqual(
			{
				before: null,
				rows: 5,
				headings: 0,
			},
		);
	});
});

describe("SessionChat grouped tool rows", () =>
{
	it("joins each row's label and parameter with one plain space inside a single <bdi>, as upstream", () =>
	{
		const grouped = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Read",
					input:
					{
						file_path: "/repo/src/a.ts",
					},
				},
				{
					id: "t2",
					name: "Bash",
					input:
					{
						command: "git status",
						description: "Show status",
					},
				},
			]),
		);
		expandGroupSummary(grouped);
		const rows = [
			...grouped.querySelectorAll(".divide-y > [data-tool-row] [role=button], .divide-y > [data-tool-row] > div"),
		];
		const labels = [...new Set(rows)].map((row) =>
		{
			const bdi = row.querySelector(":scope > bdi, :scope > .group\\/morph > [data-morph-key] > bdi");
			return bdi === null
				? null
				:
					{
						text: bdi.textContent,
						spaced: [...bdi.childNodes].some((node) => node.nodeType === 3 && node.textContent === " "),
					};
		});

		expect(labels.filter((label) => label !== null)).toStrictEqual([
			{
				text: "Read a.ts",
				spaced: true,
			},
		]);
	});
});

/** Class of the expanded grouped-tool-call container. */
function groupContainerClassNames(container: HTMLElement): string[]
{
	return [...container.querySelectorAll("[data-turn-status-panel] > div.divide-y")].map(
		(element) => element.className,
	);
}

describe("SessionChat grouped tool card", () =>
{
	it("mounts the outlined, divided group card only after the summary expands", () =>
	{
		const groupedBash = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Bash",
					input:
					{
						command: "git status",
					},
				},
				{
					id: "t2",
					name: "Bash",
					input:
					{
						command: "git log --oneline",
					},
				},
			]),
		);

		const collapsed = groupContainerClassNames(groupedBash);
		expandGroupSummary(groupedBash);

		expect(
			{
				collapsed,
				expanded: groupContainerClassNames(groupedBash),
				fillsWithT1: groupedBash.querySelector(".bg-t1") !== null,
			},
		).toStrictEqual(
			{
				collapsed: [],
				expanded: [GROUP_CARD],
				fillsWithT1: false,
			},
		);
	});
});

// Matches both the disclosure row and the bare non-expanding row, whose class
// list stops before `cursor-pointer` and the row focus ring.
const TOOL_ROW = /group\/tool[^"]*"[^>]*>([\s\S]*?)<\/div>/g;

/** Class of a file tool row's subject span (upstream's row subject FileLink), e.g. the filename on a Read row. */
const ARGUMENT =
	"min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap py-[0.125em] -my-[0.125em] text-body text-secondary group-hover/tool:text-primary group-focus-visible/tool:text-primary group-has-[:focus-visible]/tool:text-primary";

/** [class, text] of every label span in one tool row's markup. */
function labelSpans(row: string): [string, string][]
{
	return [
		...row.matchAll(
			/<span (?:id="[^"]*" )?(?:data-cds-row-subject="" title="[^"]*" )?class="([^"]+)">(?:<span class="text-primary"><bdi>)?([^<]*)<\/(?:bdi|span)>/g,
		),
	]
		.filter((match) => match[1]!.includes("text-body") || match[1]!.includes("text-code"))
		.map((match): [string, string] => [match[1]!, match[2]!]);
}

/** The markup of every tool row, in document order. */
function toolRows(html: string): string[]
{
	return [...html.matchAll(TOOL_ROW)].map((match) => match[1]!);
}

/** [class, text] of every label span in the first tool row, in document order. */
function toolRowLabelSpans(html: string): [string, string][]
{
	return labelSpans(toolRows(html)[0] ?? "");
}

/** [class, text] of every label span in every tool row, in document order. */
function allToolRowLabelSpans(html: string): [string, string][]
{
	return toolRows(html).flatMap((row) => labelSpans(row));
}

/**
 * A run of consecutive tool-only assistant records followed by their
 * tool_results -- the shape Claude Code writes on disk, where every content
 * block is its own JSONL record and the records of one API message repeat that
 * message's `id`.
 */
function batchedToolCallRecords(
	batches:
	{
		messageId: string;
		calls:
		{
			id: string;
			name: string;
			input: unknown;
		}[];
	}[],
): unknown[]
{
	return batches.flatMap((batch) => [
		...batch.calls.map((call) => (
		{
			type: "assistant",
			uuid: `a-${call.id}`,
			message:
			{
				role: "assistant",
				id: batch.messageId,
				content: [
					{
						type: "tool_use",
						...call,
					},
				],
			},
		})),
		...batch.calls.map((call) => toolResultRecord(call.id, `a-${call.id}`)),
	]);
}

/** Text of every collapsed summary label (`Read 3 files`), in document order. */
function summaryLabels(html: string): string[]
{
	const root = document.createElement("div");
	root.innerHTML = html;
	return Array.from(
		root.querySelectorAll("[data-turn-status] button[aria-expanded] [id$=-label]"),
		(label) => label.textContent,
	);
}

/** One tool-only assistant record and its result, with an optional source session id. */
function answeredToolCall(
	call:
	{
		id: string;
		name: string;
		input: unknown;
	},
	sessionId?: string,
	result = "ok",
): unknown[]
{
	const session =
		sessionId === undefined
			? {}
			:
				{
					sessionId,
				};
	return [
		{
			type: "assistant",
			uuid: `a-${call.id}`,
			...session,
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						...call,
					},
				],
			},
		},
		{
			type: "user",
			uuid: `r-${call.id}`,
			parentUuid: `a-${call.id}`,
			...session,
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: call.id,
						content: result,
						is_error: false,
					},
				],
			},
		},
	];
}

describe("SessionChat sequential tool batches", () =>
{
	it("immediately renders answered questions between their surrounding command groups", () =>
	{
		const reminder =
		{
			type: "attachment",
			attachment:
			{
				type: "total_tokens_reminder",
				text: "<total_tokens>1000 tokens left</total_tokens>",
			},
		};
		const container = renderTranscriptElement([
			...answeredToolCall(
				{
					id: "before-question",
					name: "Bash",
					input:
					{
						command: "echo prepared",
						description: "Prepare example files",
					},
				},
			),
			{
				...reminder,
				uuid: "reminder-before-question",
			},
			...answeredToolCall(
				{
					id: "question",
					name: "AskUserQuestion",
					input:
					{
						questions: [
							{
								question: "Continue with the example?",
								header: "Example",
								multiSelect: false,
								options: [
									{
										label: "Continue",
										description: "Run both example commands",
									},
									{
										label: "Stop",
										description: "Leave the example unchanged",
									},
								],
							},
						],
					},
				},
				undefined,
				'Your questions have been answered: "Continue with the example?"="Continue". You can now continue with these answers in mind.',
			),
			{
				...reminder,
				uuid: "reminder-after-question",
			},
			...answeredToolCall(
				{
					id: "after-first",
					name: "Bash",
					input:
					{
						command: "echo first",
					},
				},
			),
			{
				...reminder,
				uuid: "reminder-between-commands",
			},
			...answeredToolCall(
				{
					id: "after-second",
					name: "Bash",
					input:
					{
						command: "echo second",
					},
				},
			),
		]);

		expect(
			[
				...container.querySelectorAll(
					'[data-tool-row] > [role="button"], [data-tool-row] > button, [data-answered-question] > div',
				),
			].map((element) => element.textContent),
		).toStrictEqual(["Prepared example files", "Continue with the example?", "Continue", "Ran 2 commands"]);
	});

	it("groups commands across a hidden token budget reminder", () =>
	{
		const html = renderTranscript([
			...answeredToolCall(
				{
					id: "first-command",
					name: "Bash",
					input:
					{
						command: "echo first",
					},
				},
			),
			{
				type: "attachment",
				uuid: "token-reminder",
				attachment:
				{
					type: "total_tokens_reminder",
					text: "<total_tokens>1000 tokens left</total_tokens>",
				},
			},
			...answeredToolCall(
				{
					id: "second-command",
					name: "Bash",
					input:
					{
						command: "echo second",
					},
				},
			),
		]);

		expect(summaryLabels(html)).toStrictEqual(["Ran 2 commands"]);
	});

	// Upstream claude.ai/code Normal folds a whole run of tool calls into one
	// cross-tool summary row -- "Ran 2 commands, read cache.ts", "Updated todos,
	// read 3 files" (.llm/ui-sync/upstream/code-rich-normal.tree.json, class 41).
	it("merges a run of different tools into one summary row naming every tool", () =>
	{
		const html = renderTranscript(
			batchedToolCallRecords([
				{
					messageId: "msg_read",
					calls: [
						{
							id: "t1",
							name: "Read",
							input:
							{
								file_path: "/repo/src/a.ts",
							},
						},
					],
				},
				{
					messageId: "msg_edit",
					calls: [
						{
							id: "t2",
							name: "Edit",
							input:
							{
								file_path: "/repo/src/b.ts",
								old_string: "a",
								new_string: "b",
							},
						},
					],
				},
				{
					messageId: "msg_grep",
					calls: [
						{
							id: "t3",
							name: "Grep",
							input:
							{
								pattern: "alice",
							},
						},
					],
				},
			]),
		);

		expect(
			{
				labels: summaryLabels(html),
				// Nested rows are not mounted until the summary is expanded.
				rowArguments: allToolRowLabelSpans(html).filter(([className]) => className === ARGUMENT),
			},
		).toStrictEqual(
			{
				labels: ["Read a file, edited a file, searched code"],
				rowArguments: [],
			},
		);
	});

	it("merges parallel batches from separate API messages, anchoring the row at the run's first line", () =>
	{
		const html = renderTranscript(
			batchedToolCallRecords([
				{
					messageId: "msg_read",
					calls: [
						{
							id: "t1",
							name: "Read",
							input:
							{
								file_path: "/repo/src/a.ts",
							},
						},
						{
							id: "t2",
							name: "Read",
							input:
							{
								file_path: "/repo/src/b.ts",
							},
						},
						{
							id: "t3",
							name: "Read",
							input:
							{
								file_path: "/repo/src/c.ts",
							},
						},
					],
				},
				{
					messageId: "msg_bash",
					calls: [
						{
							id: "t4",
							name: "Bash",
							input:
							{
								command: "git status",
							},
						},
						{
							id: "t5",
							name: "Bash",
							input:
							{
								command: "git log --oneline",
							},
						},
					],
				},
			]),
		);

		expect(
			{
				labels: summaryLabels(html),
				// The whole run stays one turn, so the row sits inside a single turn gap.
				turnWrappers: (html.match(/pb-\[var\(--chat-turn-gap\)\]/g) ?? []).length,
				// jumpToMessage() walks back from the record index a swallowed line
				// carries, so the run's first line carries the only jump target.
				jumpTargets: [...html.matchAll(/<div data-record-index="(\d+)"/g)].map((match) => match[1]),
			},
		).toStrictEqual(
			{
				labels: ["Read 3 files, ran 2 commands"],
				turnWrappers: 1,
				jumpTargets: ["0"],
			},
		);
	});

	it("merges records with no message id, since grouping no longer depends on batch identity", () =>
	{
		const html = renderTranscript([
			...answeredToolCall(
				{
					id: "t1",
					name: "Read",
					input:
					{
						file_path: "/a.ts",
					},
				},
			),
			...answeredToolCall(
				{
					id: "t2",
					name: "Read",
					input:
					{
						file_path: "/b.ts",
					},
				},
			),
		]);

		expect(
			{
				labels: summaryLabels(html),
				rowArguments: allToolRowLabelSpans(html).filter(([className]) => className === ARGUMENT),
			},
		).toStrictEqual(
			{
				labels: ["Read 2 files"],
				rowArguments: [],
			},
		);
	});

	it("splits the run where the source session changes, so a row's debug links stay in one session", () =>
	{
		const html = renderTranscript([
			...answeredToolCall(
				{
					id: "t1",
					name: "Read",
					input:
					{
						file_path: "/a.ts",
					},
				},
				"sess-parent",
			),
			...answeredToolCall(
				{
					id: "t2",
					name: "Read",
					input:
					{
						file_path: "/b.ts",
					},
				},
				"sess-parent",
			),
			...answeredToolCall(
				{
					id: "t3",
					name: "Bash",
					input:
					{
						command: "git status",
					},
				},
				"sess-child",
			),
			...answeredToolCall(
				{
					id: "t4",
					name: "Bash",
					input:
					{
						command: "git log",
					},
				},
				"sess-child",
			),
		]);

		expect(summaryLabels(html)).toStrictEqual(["Read 2 files", "Ran 2 commands"]);
	});
});

/** One tool call plus its result, so the row renders with a known isError flag. */
function toolResultRecords(
	call:
	{
		name: string;
		input: unknown;
	},
	content: string,
	isError = false,
	resultFields: Record<string, unknown> = {},
): unknown[]
{
	return [
		{
			type: "assistant",
			uuid: "a1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t1",
						name: call.name,
						input: call.input,
					},
				],
			},
		},
		{
			type: "user",
			uuid: "r-t1",
			parentUuid: "a1",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "t1",
						content,
						is_error: isError,
					},
				],
			},
			...resultFields,
		},
	];
}

function failedToolCallRecords(
	isError: boolean,
	call:
	{
		name: string;
		input: unknown;
	} =
	{
		name: "Grep",
		input:
		{
			pattern: "alice",
		},
	},
): unknown[]
{
	return toolResultRecords(call, "rg exited with code 2", isError);
}

/** Text and class of every direct child of the one tool row header. */
/** A row's label MorphSlot stands in for its current face's content, the label itself. */
function throughMorphSlot(child: Element): Element
{
	if (!child.classList.contains("group/morph")) return child;
	return child.querySelector(":scope > [data-morph-key]:not([aria-hidden]) > *") ?? child;
}

function rowHeaderChildren(
	records: unknown[],
	sessionLive: boolean | null = null,
):
{
	text: string | null;
	className: string;
}[]
{
	const header = renderTranscriptElement(records, sessionLive).querySelector(".group\\/tool")!;
	return Array.from(header.children, throughMorphSlot).map((child) => (
	{
		text: child.textContent,
		className: child.className,
	}));
}

const MUTED_LABEL = "text-body text-secondary";
const FAILED_SUFFIX =
{
	text: "Failed",
	className: "shrink-0 text-body text-danger",
};
const STOPPED_SUFFIX =
{
	text: "Stopped",
	className: "shrink-0 text-body text-secondary",
};
const ROW_CHEVRON =
{
	text: "",
	className: "shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] text-secondary [&_svg]:size-4",
};

describe("SessionChat tool row permission decision", () =>
{
	const records = toolResultRecords(
		{
			name: "Grep",
			input:
			{
				pattern: "alice",
			},
		},
		"found",
		false,
		{
			permissionDecision:
			{
				decision: "accept",
				source: "config",
				reasonType: "classifier",
			},
		},
	);
	const permissionSpans = (transcriptMode: TranscriptMode) =>
	{
		const {lines, toolResultMap} = processTranscript(records);
		const container = render(
			<SessionChat
				sessionId="test-session"
				lines={lines}
				toolResultMap={toolResultMap}
				transcriptMode={transcriptMode}
				shouldScrollToEnd={false}
			/>,
		).container;
		return Array.from(container.querySelectorAll("[data-permission-decision]"), (el) => (
		{
			text: el.textContent,
			title: el.getAttribute("title"),
			className: el.className,
		}));
	};

	it("names what allowed the call in Verbose, with the raw decision as its tooltip", () =>
	{
		expect(permissionSpans("verbose")).toStrictEqual([
			{
				text: "Allowed by auto mode",
				title: "Permission: Accepted · Configuration · Classifier",
				className: "shrink-0 text-body text-t6",
			},
		]);
	});

	it("leaves the permission decision out of Normal, which upstream never shows", () =>
	{
		expect(permissionSpans("normal")).toStrictEqual([]);
	});
});

describe("SessionChat Bash tool row sandbox badge", () =>
{
	const sandboxSpans = (sandboxed: boolean, transcriptMode: TranscriptMode, name = "Bash") =>
	{
		const input =
			name === "Grep"
				?
					{
						pattern: "alice",
					}
				:
					{
						command: "ls",
					};
		const {lines, toolResultMap} = processTranscript(
			toolResultRecords(
				{
					name,
					input,
				},
				"ok",
				false,
				{
					sandboxed,
				},
			),
		);
		const container = render(
			<SessionChat
				sessionId="test-session"
				lines={lines}
				toolResultMap={toolResultMap}
				transcriptMode={transcriptMode}
				shouldScrollToEnd={false}
			/>,
		).container;
		return Array.from(container.querySelectorAll("[data-sandboxed]"), (el) => (
		{
			text: el.textContent,
			sandboxed: el.getAttribute("data-sandboxed"),
			title: el.getAttribute("title"),
			className: el.className,
		}));
	};

	it.each(["Bash", "PowerShell"])("badges a sandboxed %s call in Verbose", (name) =>
	{
		expect(sandboxSpans(true, "verbose", name)).toStrictEqual([
			{
				text: "Sandboxed",
				sandboxed: "true",
				title: "Ran inside the Bash sandbox",
				className: "shrink-0 text-body text-t6",
			},
		]);
	});

	it("badges an unsandboxed Bash call in Verbose", () =>
	{
		expect(sandboxSpans(false, "verbose")).toStrictEqual([
			{
				text: "Unsandboxed",
				sandboxed: "false",
				title: "Ran outside the Bash sandbox",
				className: "shrink-0 text-body text-t6",
			},
		]);
	});

	it("leaves the sandbox badge out of Normal, which upstream never shows", () =>
	{
		expect(sandboxSpans(true, "normal")).toStrictEqual([]);
	});

	it("only badges shell rows", () =>
	{
		expect(sandboxSpans(true, "verbose", "Grep")).toStrictEqual([]);
	});
});

describe("SessionChat MCP tool row not-read-only badge", () =>
{
	const notReadOnlySpans = (transcriptMode: TranscriptMode) =>
	{
		const {lines, toolResultMap} = processTranscript(
			toolResultRecords(
				{
					name: "mcp__notes__save",
					input:
					{
						title: "groceries",
					},
				},
				"ok",
				false,
				{
					mcpCallNotReadOnly: "no_hint",
				},
			),
		);
		const container = render(
			<SessionChat
				sessionId="test-session"
				lines={lines}
				toolResultMap={toolResultMap}
				transcriptMode={transcriptMode}
				shouldScrollToEnd={false}
			/>,
		).container;
		return Array.from(container.querySelectorAll("[data-mcp-not-read-only]"), (el) => (
		{
			text: el.textContent,
			reason: el.getAttribute("data-mcp-not-read-only"),
			title: el.getAttribute("title"),
			className: el.className,
		}));
	};

	it("badges an MCP call Claude Code did not treat as read-only in Verbose, with why as its tooltip", () =>
	{
		expect(notReadOnlySpans("verbose")).toStrictEqual([
			{
				text: "Not read-only",
				reason: "no_hint",
				title: "Not treated as read-only: No read-only hint",
				className: "shrink-0 text-body text-t6",
			},
		]);
	});

	it("leaves the not-read-only badge out of Normal, which upstream never shows", () =>
	{
		expect(notReadOnlySpans("normal")).toStrictEqual([]);
	});
});

describe("SessionChat failed tool row label", () =>
{
	const bash = (description: string) => (
	{
		name: "Bash",
		input:
		{
			command: "git push",
			description,
		},
	});
	const denied = (kind: string) =>
		rowHeaderChildren(
			toolResultRecords(
				bash("Rebase and push X"),
				"Denied",
				true,
				{
					toolDenialKind: kind,
				},
			),
		);

	it('keeps a failed Bash row on its raw description in muted ink and appends a danger "Failed", as upstream does', () =>
	{
		expect(rowHeaderChildren(toolResultRecords(bash("Rebase and push X"), "Exit code 1", true))).toStrictEqual([
			{
				text: "Rebase and push X",
				className: `truncate min-w-0 ${MUTED_LABEL}`,
			},
			FAILED_SUFFIX,
			ROW_CHEVRON,
		]);
	});

	const CLASSIFIER_DENIAL =
		"Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Credential Materialization]. If you have other tasks that don't depend on this action, continue working on those. IMPORTANT: You *may* attempt it another way.";
	const BLOCKED_SUFFIX =
	{
		text: "Blocked",
		className: "shrink-0 text-body text-secondary",
	};

	it('appends a secondary "Blocked" to a row the auto-mode classifier refused, with no danger ink', () =>
	{
		const records = toolResultRecords(
			bash("Rebase and push X"),
			CLASSIFIER_DENIAL,
			true,
			{
				toolDenialKind: "automode-blocked",
			},
		);

		expect(
			{
				children: rowHeaderChildren(records),
				danger: renderTranscript(records).includes("text-danger"),
			},
		).toStrictEqual(
			{
				children: [
					{
						text: "Rebase and push X",
						className: `truncate min-w-0 ${MUTED_LABEL}`,
					},
					BLOCKED_SUFFIX,
					ROW_CHEVRON,
				],
				danger: false,
			},
		);
	});

	it('reads "Blocked" when auto mode\'s check gave no verdict', () =>
	{
		expect(denied("automode-unavailable")).toStrictEqual([
			{
				text: "Rebase and push X",
				className: `truncate min-w-0 ${MUTED_LABEL}`,
			},
			BLOCKED_SUFFIX,
			ROW_CHEVRON,
		]);
	});

	it('keeps a permission-rule denial a danger "Failed"', () =>
	{
		expect(denied("permission-rule")).toStrictEqual([
			{
				text: "Rebase and push X",
				className: `truncate min-w-0 ${MUTED_LABEL}`,
			},
			FAILED_SUFFIX,
			ROW_CHEVRON,
		]);
	});

	it('names a blocked AskUserQuestion row in the running tense, "Asking", as upstream\'s neverAsked label does', () =>
	{
		const records = toolResultRecords(
			{
				name: "AskUserQuestion",
				input:
				{
					questions: [
						{
							header: "Change",
							question: "Which change?",
							options: [
								{
									label: "A",
								},
								{
									label: "B",
								},
							],
						},
					],
				},
			},
			CLASSIFIER_DENIAL,
			true,
			{
				toolDenialKind: "automode-blocked",
			},
		);
		expect(rowHeaderChildren(records)).toStrictEqual([
			{
				text: "Asking \u201cChange\u201d",
				className: `truncate min-w-0 ${MUTED_LABEL}`,
			},
			BLOCKED_SUFFIX,
			ROW_CHEVRON,
		]);
	});

	it('appends a secondary "Stopped" to a row the user rejected, with no danger ink', () =>
	{
		const records = toolResultRecords(
			bash("Get first incomplete task"),
			"Rejected",
			true,
			{
				toolDenialKind: "user-rejected",
			},
		);

		expect(
			{
				children: rowHeaderChildren(records),
				danger: renderTranscript(records).includes("text-danger"),
			},
		).toStrictEqual(
			{
				children: [
					{
						text: "Get first incomplete task",
						className: `truncate min-w-0 ${MUTED_LABEL}`,
					},
					STOPPED_SUFFIX,
					ROW_CHEVRON,
				],
				danger: false,
			},
		);
	});

	it('names a stopped multi-question AskUserQuestion row "Asked 2 questions" as one text run, with its chevron 4px after the status', () =>
	{
		const records = toolResultRecords(
			{
				name: "AskUserQuestion",
				input:
				{
					questions: [
						{
							header: "Change",
							question: "Which change?",
							options: [
								{
									label: "A",
								},
								{
									label: "B",
								},
							],
						},
						{
							header: "Scope",
							question: "How wide?",
							options: [
								{
									label: "C",
								},
								{
									label: "D",
								},
							],
						},
					],
				},
			},
			"Rejected",
			true,
			{
				toolDenialKind: "user-rejected",
			},
		);
		const header = renderTranscriptElement(records).querySelector(".group\\/tool")!;
		const chevron = header.lastElementChild?.querySelector("svg");

		expect(
			{
				children: Array.from(header.children, throughMorphSlot).map((child) => (
				{
					text: child.textContent,
					className: child.className,
				})),
				chevron: [chevron?.getAttribute("width"), chevron?.getAttribute("height")],
			},
		).toStrictEqual(
			{
				children: [
					{
						text: "Asked 2 questions",
						className: `truncate min-w-0 ${MUTED_LABEL}`,
					},
					STOPPED_SUFFIX,
					ROW_CHEVRON,
				],
				chevron: ["12", "12"],
			},
		);
	});

	describe("an AskUserQuestion call nobody answered", () =>
	{
		const question = (header: string, text: string) => (
		{
			header,
			question: text,
			options: [
				{
					label: "A",
				},
				{
					label: "B",
				},
			],
		});
		const unanswered = (
			questions:
			{
				header: string;
				question: string;
			}[],
			answers: Record<string, string>,
			content = "User has answered your questions.",
		) =>
			toolResultRecords(
				{
					name: "AskUserQuestion",
					input:
					{
						questions,
					},
				},
				content,
				false,
				{
					toolUseResult:
					{
						questions,
						answers,
					},
				},
			);
		const row = (records: unknown[]) =>
		{
			const container = renderTranscriptElement(records);
			const header = container.querySelector(".group\\/tool");
			return {
				children:
					header === null
						? null
						: Array.from(header.children, throughMorphSlot).map((child) => (
							{
								text: child.textContent,
								className: child.className,
							})),
				receipt: container.querySelector("[data-answered-question]") !== null,
				legacyCard: container.querySelector(".card-outline") !== null,
			};
		};
		const noted = (label: string, note: string) => (
		{
			children: [
				{
					text: label,
					className: `truncate min-w-0 ${MUTED_LABEL}`,
				},
				{
					text: note,
					className: "shrink-0 text-body text-secondary",
				},
				ROW_CHEVRON,
			],
			receipt: false,
			legacyCard: false,
		});
		const dismissedAnswer = "[User dismissed — do not proceed, wait for next instruction]";

		it('draws a single "[No preference]" answer as the row "Asked “Color”" noted "Skipped", not a receipt', () =>
		{
			const color = question("Color", "Which color?");
			expect(
				row(
					unanswered(
						[color],
						{
							"Which color?": "[No preference]",
						},
					),
				),
			).toStrictEqual(noted("Asked “Color”", "Skipped"));
		});

		it('notes a two-question call replied to in chat "Asked 2 questions · Replied in chat"', () =>
		{
			const replied =
				"[User did not answer this question — they sent a message instead. Treat that message as their response; do not re-ask.]";
			expect(
				row(
					unanswered(
						[question("Fruit", "Which fruit?"), question("Size", "How big?")],
						{
							"Which fruit?": replied,
							"How big?": replied,
						},
					),
				),
			).toStrictEqual(noted("Asked 2 questions", "Replied in chat"));
		});

		it('notes a dismissed question "Not answered"', () =>
		{
			expect(
				row(
					unanswered(
						[question("Pet", "Which pet?")],
						{
							"Which pet?": dismissedAnswer,
						},
					),
				),
			).toStrictEqual(noted("Asked “Pet”", "Not answered"));
		});

		it('notes a call whose questions have mixed outcomes "Not answered"', () =>
		{
			expect(
				row(
					unanswered(
						[question("Fruit", "Which fruit?"), question("Size", "How big?")],
						{
							"Which fruit?": "[No preference]",
							"How big?": dismissedAnswer,
						},
					),
				),
			).toStrictEqual(noted("Asked 2 questions", "Not answered"));
		});

		it('draws the CLI terminal skip (answers: {}) as a plain "Asked “G”" row with no note and no legacy card', () =>
		{
			expect(
				row(unanswered([question("G", "Which game?")], {}, "The user did not answer the questions.")),
			).toStrictEqual(
				{
					children: [
						{
							text: "Asked “G”",
							className: `truncate min-w-0 ${MUTED_LABEL}`,
						},
						ROW_CHEVRON,
					],
					receipt: false,
					legacyCard: false,
				},
			);
		});
	});

	it('labels a rejection the user explained "Denied" and a bare rejection "Stopped", both in secondary ink', () =>
	{
		const rejection =
			"The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nNot now";
		const description = "Commit the mise version bumps";
		const label =
		{
			text: description,
			className: `truncate min-w-0 ${MUTED_LABEL}`,
		};

		expect(
			{
				denied: rowHeaderChildren(
					toolResultRecords(
						bash(description),
						rejection,
						true,
						{
							toolDenialKind: "user-rejected",
							toolUseResult: `Error: ${rejection}`,
						},
					),
				),
				stopped: rowHeaderChildren(
					toolResultRecords(
						bash(description),
						rejection,
						true,
						{
							toolDenialKind: "user-rejected",
							toolUseResult: "User rejected tool use",
						},
					),
				),
			},
		).toStrictEqual(
			{
				denied: [
					label,
					{
						text: "Denied",
						className: "shrink-0 text-body text-secondary",
					},
					ROW_CHEVRON,
				],
				stopped: [label, STOPPED_SUFFIX, ROW_CHEVRON],
			},
		);
	});

	it('notes a rejected or interrupted ExitPlanMode "Not approved" after its plan heading, as upstream\'s mD does', () =>
	{
		const rejection =
			"The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nmake it shorter";
		const plan =
		{
			name: "ExitPlanMode",
			input:
			{
				plan: "# Plan: Water a pretend plant\n\n1. Pour",
			},
		};
		const texts = (records: unknown[], sessionLive: boolean | null = null) =>
			rowHeaderChildren(records, sessionLive).map((child) => child.text);
		const unanswered = toolResultRecords(plan, "").slice(0, 1);

		expect(
			{
				denied: texts(
					toolResultRecords(
						plan,
						rejection,
						true,
						{
							toolDenialKind: "user-rejected",
							toolUseResult: `Error: ${rejection}`,
						},
					),
				),
				stopped: texts(
					toolResultRecords(
						plan,
						rejection,
						true,
						{
							toolDenialKind: "user-rejected",
							toolUseResult: "User rejected tool use",
						},
					),
				),
				// Upstream settles a call its session never answered as interrupted once nothing runs it.
				unansweredEnded: texts(unanswered, false),
				unansweredLive: texts(unanswered, true),
				unansweredUnknown: texts(unanswered, null),
			},
		).toStrictEqual(
			{
				denied: ["Proposed plan", "Plan: Water a pretend plant", "Not approved", ""],
				stopped: ["Proposed plan", "Plan: Water a pretend plant", "Not approved", ""],
				unansweredEnded: ["Proposed plan", "Plan: Water a pretend plant", "Not approved", ""],
				unansweredLive: ["", "Proposing plan", "Plan: Water a pretend plant", "running", ""],
				unansweredUnknown: ["", "Proposing plan", "Plan: Water a pretend plant", "running", ""],
			},
		);
	});

	it("shows a Revise feedback after the ExitPlanMode row as a user message bubble, as upstream does", () =>
	{
		const rejection =
			"The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nmake it shorter";
		const plan =
		{
			name: "ExitPlanMode",
			input:
			{
				plan: "# Plan: Water a pretend plant",
			},
		};
		const bubbles = (result: string) =>
			[
				...renderTranscriptElement(
					toolResultRecords(
						plan,
						result,
						true,
						{
							toolDenialKind: "user-rejected",
							toolUseResult: `Error: ${result}`,
						},
					),
				).querySelectorAll("[data-plan-feedback]"),
			].map((bubble) => [
				bubble.querySelector(".user-message-bubble p")?.className,
				bubble.querySelector(".user-message-bubble p")?.textContent,
			]);

		expect(
			{
				feedback: bubbles(rejection),
				bare: bubbles("The user doesn't want to proceed with this tool use. The tool use was rejected."),
			},
		).toStrictEqual(
			{
				feedback: [
					[
						"text-prose whitespace-pre-wrap [overflow-wrap:anywhere] text-pretty [unicode-bidi:plaintext]",
						"make it shorter",
					],
				],
				bare: [],
			},
		);
	});

	it('marks a call whose result reports {success: false} "Failed" without is_error, as upstream does', () =>
	{
		const sendMessage =
		{
			name: "SendMessage",
			input:
			{
				to: "slotter",
				message: "hi",
			},
		};
		const unreachable = "No agent named 'slotter' is reachable.";

		expect(
			rowHeaderChildren(
				toolResultRecords(
					sendMessage,
					JSON.stringify(
						{
							success: false,
							message: unreachable,
						},
					),
					false,
					{
						toolUseResult:
						{
							success: false,
							message: unreachable,
							display: "Not sent",
						},
					},
				),
			),
		).toStrictEqual([
			{
				text: "Messaging @slotter",
				className: `shrink-0 ${MUTED_LABEL}`,
			},
			{
				text: "hi",
				className: "truncate min-w-0 text-body text-primary",
			},
			FAILED_SUFFIX,
			ROW_CHEVRON,
		]);
	});

	it('gives a failed Edit the running verb, with the file name in primary ink, and appends "Failed"', () =>
	{
		const children = rowHeaderChildren(
			toolResultRecords(
				{
					name: "Edit",
					input:
					{
						file_path: "/repo/src/pages.tsx",
						old_string: "a",
						new_string: "b",
					},
				},
				"File has not been read yet",
				true,
			),
		);

		expect(children.filter((child) => child.text !== "" && !/^[+-]\d/.test(child.text ?? ""))).toStrictEqual([
			{
				text: "Editing",
				className: `shrink-0 ${MUTED_LABEL}`,
			},
			{
				text: "pages.tsx",
				className: ARGUMENT,
			},
			FAILED_SUFFIX,
		]);
	});

	it("leaves a successful row without a status suffix", () =>
	{
		expect(rowHeaderChildren(toolResultRecords(bash("Push the branch"), "ok"))).toStrictEqual([
			{
				text: "Pushed the branch",
				className: `truncate min-w-0 ${MUTED_LABEL}`,
			},
			ROW_CHEVRON,
		]);
	});
});

describe("SessionChat Skill row label", () =>
{
	it('draws "Ran skill" in secondary ink and the skill name in primary, as upstream does', () =>
	{
		const html = renderTranscript(
			toolResultRecords(
				{
					name: "Skill",
					input:
					{
						skill: "loop",
					},
				},
				"Launched",
				false,
			),
		);

		expect(
			{
				spans: rowHeaderSpanClasses(html),
				name: html.includes('<code class="font-mono">/loop</code>'),
			},
		).toStrictEqual(
			{
				spans: [
					"shrink-0 text-body text-secondary",
					"truncate min-w-0 text-body text-primary",
					"shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] text-secondary [&amp;_svg]:size-4",
				],
				name: true,
			},
		);
	});

	it('gives a failed Skill row "Running skill /name" and appends a danger "Failed", as upstream does', () =>
	{
		const records = toolResultRecords(
			{
				name: "Skill",
				input:
				{
					skill: "nextdns:report",
				},
			},
			"Unknown skill",
			true,
		);
		const html = renderTranscript(records);
		const header = renderTranscriptElement(records).querySelector(".group\\/tool")!;

		expect(
			{
				text: Array.from(header.children, throughMorphSlot).map((child) => child.textContent),
				spans: rowHeaderSpanClasses(html),
				code: html.includes("<code"),
				oldLabel: html.includes("Failed to run skill"),
			},
		).toStrictEqual(
			{
				text: ["Running skill", "/nextdns:report", "Failed", ""],
				spans: [
					"shrink-0 text-body text-secondary",
					"truncate min-w-0 text-body text-secondary",
					"shrink-0 text-body text-danger",
					"shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] text-secondary [&amp;_svg]:size-4",
				],
				code: false,
				oldLabel: false,
			},
		);
	});

	it("defines the danger ink token from upstream's rgb(142, 38, 38)", () =>
	{
		const styles = readFileSync(GLOBAL_STYLES_PATH, "utf8");

		expect(
			{
				token: styles.includes("--color-danger-ink: var(--upstream-code-ink);"),
				light: styles.includes("--upstream-code-ink: rgb(142 38 38);"),
			},
		).toStrictEqual(
			{
				token: true,
				light: true,
			},
		);
	});
});

describe("SessionChat failed tool row label text", () =>
{
	it('gives a failed row the running verb and appends "Failed", keeping the file path primary', () =>
	{
		const editInput =
		{
			file_path: "/repo/src/cache.ts",
			old_string: "a",
			new_string: "b",
		};

		expect(
			{
				failedEdit: toolRowLabelSpans(
					renderTranscript(
						failedToolCallRecords(
							true,
							{
								name: "Edit",
								input: editInput,
							},
						),
					),
				),
				okEdit: toolRowLabelSpans(
					renderTranscript(
						failedToolCallRecords(
							false,
							{
								name: "Edit",
								input: editInput,
							},
						),
					),
				),
				failedGrep: toolRowLabelSpans(renderTranscript(failedToolCallRecords(true))),
				okGrep: toolRowLabelSpans(renderTranscript(failedToolCallRecords(false))),
			},
		).toStrictEqual(
			{
				failedEdit: [
					["shrink-0 text-body text-secondary", "Editing"],
					[ARGUMENT, "cache.ts"],
					["shrink-0 text-body text-danger", "Failed"],
				],
				okEdit: [
					["shrink-0 text-body text-secondary", "Edited"],
					[ARGUMENT, "cache.ts"],
				],
				failedGrep: [
					["shrink-0 text-body text-secondary", "Searching"],
					["truncate min-w-0 text-body text-primary", "alice"],
					["shrink-0 text-body text-danger", "Failed"],
				],
				okGrep: [
					["shrink-0 text-body text-secondary", "Searched"],
					["truncate min-w-0 text-body text-secondary", "alice"],
				],
			},
		);
	});

	it("keeps a failed call's own description unchanged, as upstream past-tenses it only on success", () =>
	{
		const bashInput =
		{
			command: "pnpm install && pnpm build",
			description: "Install dependencies and build",
		};

		expect(
			{
				failed: toolRowLabelSpans(
					renderTranscript(
						failedToolCallRecords(
							true,
							{
								name: "Bash",
								input: bashInput,
							},
						),
					),
				),
				ok: toolRowLabelSpans(
					renderTranscript(
						failedToolCallRecords(
							false,
							{
								name: "Bash",
								input: bashInput,
							},
						),
					),
				),
			},
		).toStrictEqual(
			{
				failed: [
					["truncate min-w-0 text-body text-secondary", "Install dependencies and build"],
					["shrink-0 text-body text-danger", "Failed"],
				],
				ok: [["truncate min-w-0 text-body text-secondary", "Installed dependencies and built"]],
			},
		);
	});

	it('gives a failed tool with no verb of its own "Using {server: tool name}"', () =>
	{
		const html = renderTranscript(
			failedToolCallRecords(
				true,
				{
					name: "mcp__sentry__search_issues",
					input:
					{
						query: "unhandled",
					},
				},
			),
		);

		expect(toolRowLabelSpans(html)).toStrictEqual([
			["shrink-0 text-body text-secondary", "Using sentry: search issues"],
			["truncate min-w-0 text-body text-primary", "unhandled"],
			["shrink-0 text-body text-danger", "Failed"],
		]);
	});
});

describe("SessionChat file-param tool row argument", () =>
{
	const VERB = "shrink-0 text-body text-secondary";

	it("sets a file argument in the sans body face, matching upstream Read/Edit rows", () =>
	{
		const html = renderTranscript(
			toolCallRecords([
				{
					id: "t1",
					name: "Read",
					input:
					{
						file_path: "/repo/src/cache.ts",
					},
				},
			]),
		);

		expect(toolRowLabelSpans(html)).toStrictEqual([
			[VERB, "Read"],
			[ARGUMENT, "cache.ts"],
		]);
	});

	it("does not mount nested file rows until the group summary is expanded", () =>
	{
		const html = renderTranscript(
			toolCallRecords([
				{
					id: "t1",
					name: "Read",
					input:
					{
						file_path: "/repo/src/cache.ts",
					},
				},
				{
					id: "t2",
					name: "Read",
					input:
					{
						file_path: "/repo/src/schema.ts",
					},
				},
			]),
		);

		expect(allToolRowLabelSpans(html).filter(([className]) => className === ARGUMENT)).toStrictEqual([]);
	});

	// Upstream labels a partial read with the line range beside the filename
	// ("Read archive-completed.ts (220-239)"), in its own secondary span, so a
	// slice is distinguishable from a whole-file read.
	// Upstream draws it in the row's trailing slot, the one a DiffIndicator fills.
	const RANGE_SLOT = "inline-flex h-[1lh] min-w-0 shrink-0 items-center text-secondary tabular-nums";
	const RANGE =
		"-my-[0.125em] inline-block max-w-48 overflow-x-clip py-[0.125em] text-ellipsis whitespace-nowrap align-bottom";

	function readRow(input: unknown): [string, string][]
	{
		const html = renderTranscript(
			toolCallRecords([
				{
					id: "t1",
					name: "Read",
					input,
				},
			]),
		);
		const ranges = [
			...(toolRows(html)[0] ?? "").matchAll(
				/<span class="([^"]+)"><span (?:id="[^"]*" )?class="([^"]+)">([^<]*)<\/span><\/span>/g,
			),
		]
			.filter((match) => match[1] === RANGE_SLOT)
			.map((match): [string, string] => [match[2]!, match[3]!]);
		return [...toolRowLabelSpans(html), ...ranges];
	}

	it("appends the line range of a partial read to the row", () =>
	{
		expect(
			readRow(
				{
					file_path: "/repo/src/cache.ts",
					offset: 220,
					limit: 20,
				},
			),
		).toStrictEqual([
			[VERB, "Read"],
			[ARGUMENT, "cache.ts"],
			[RANGE, "(220–239)"],
		]);
	});

	it("counts a limit with no offset from the first line", () =>
	{
		expect(
			readRow(
				{
					file_path: "/repo/src/cache.ts",
					limit: 50,
				},
			),
		).toStrictEqual([
			[VERB, "Read"],
			[ARGUMENT, "cache.ts"],
			[RANGE, "(1–50)"],
		]);
	});

	it("leaves an offset with no limit open-ended", () =>
	{
		expect(
			readRow(
				{
					file_path: "/repo/src/cache.ts",
					offset: 220,
				},
			),
		).toStrictEqual([
			[VERB, "Read"],
			[ARGUMENT, "cache.ts"],
			[RANGE, "(220–)"],
		]);
	});

	it("names a single-line read as a range, as upstream never collapses one", () =>
	{
		expect(
			readRow(
				{
					file_path: "/repo/src/cache.ts",
					offset: 220,
					limit: 1,
				},
			),
		).toStrictEqual([
			[VERB, "Read"],
			[ARGUMENT, "cache.ts"],
			[RANGE, "(220–220)"],
		]);
	});

	// Claude Code has written `"offset": "55, "` on disk, so the row parses the
	// bounds rather than trusting them to be numbers.
	it("parses string bounds and ignores unparseable ones", () =>
	{
		expect(
			{
				stringy: readRow(
					{
						file_path: "/repo/src/cache.ts",
						offset: "55, ",
						limit: "45",
					},
				),
				junk: readRow(
					{
						file_path: "/repo/src/cache.ts",
						offset: "start",
						limit: 0,
					},
				),
			},
		).toStrictEqual(
			{
				stringy: [
					[VERB, "Read"],
					[ARGUMENT, "cache.ts"],
					[RANGE, "(55–99)"],
				],
				junk: [
					[VERB, "Read"],
					[ARGUMENT, "cache.ts"],
				],
			},
		);
	});

	it("leaves a whole-file read unranged", () =>
	{
		expect(
			readRow(
				{
					file_path: "/repo/src/cache.ts",
				},
			),
		).toStrictEqual([
			[VERB, "Read"],
			[ARGUMENT, "cache.ts"],
		]);
	});
});

describe("SessionChat Agent row label", () =>
{
	const VERB = "shrink-0 text-body text-secondary";
	const DESCRIPTION = "truncate min-w-0 text-body text-secondary";

	const agentRecords = toolCallRecords([
		{
			id: "t1",
			name: "Agent",
			input:
			{
				description: "Implement pending approvals fix",
				prompt: "Fix the pending approvals bug",
				subagent_type: "Code",
			},
		},
	]);

	/** The one subagent `agentRecords` spawns, resolved by (agentType, description). */
	function spawnedAgent(model: string | null): Subagent[]
	{
		return [
			{
				id: "agent-abc123",
				sessionId: "test-session",
				projectId: "proj-1",
				parentAgentId: null,
				agentType: "Code",
				attributionAgent: null,
				slug: null,
				description: "Implement pending approvals fix",
				model,
				startedAt: "2026-01-01T00:00:00.000Z",
				finishedAt: "2026-01-01T00:00:05.000Z",
			},
		];
	}

	function renderWithSubagents(subagents: Subagent[]): string
	{
		const {lines, toolResultMap} = processTranscript(agentRecords);
		return renderToStaticMarkup(
			<SessionChat
				sessionId="test-session"
				lines={lines}
				toolResultMap={toolResultMap}
				subagents={subagents}
				showCompactSummaries
				showTranscriptOnly
			/>,
		);
	}

	it("labels a completed agent row with its verb followed by its description", () =>
	{
		expect(toolRowLabelSpans(renderTranscript(agentRecords))).toStrictEqual([
			[VERB, "Ran agent"],
			[DESCRIPTION, "Implement pending approvals fix"],
		]);
	});

	it("draws the agent row chevron in the flat t6 token upstream uses", () =>
	{
		expect(rowHeaderSpanClasses(renderTranscript(agentRecords))).toStrictEqual([
			VERB,
			DESCRIPTION,
			"shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] self-center text-t6",
		]);
	});

	it("trails the subagent's model in a secondary badge before the chevron", () =>
	{
		expect(rowHeaderSpanClasses(renderWithSubagents(spawnedAgent("claude-haiku-4-5-20251001")))).toStrictEqual([
			VERB,
			DESCRIPTION,
			"inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-secondary tabular-nums",
			"truncate",
			"shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] self-center text-t6",
		]);
	});

	it('keeps a failed agent row on its success label and appends "Failed"', () =>
	{
		expect(
			toolRowLabelSpans(
				renderTranscript(
					failedToolCallRecords(
						true,
						{
							name: "Agent",
							input:
							{
								description: "Implement pending approvals fix",
								prompt: "Fix it",
							},
						},
					),
				),
			),
		).toStrictEqual([
			[DESCRIPTION, "Implement pending approvals fix"],
			["shrink-0 text-body text-danger", "Failed"],
		]);
	});
});

describe("SessionChat Agent row opening the Subagent pane", () =>
{
	const SUBAGENT: Subagent =
	{
		id: "agent-abc123",
		sessionId: "test-session",
		projectId: "proj-1",
		parentAgentId: null,
		agentType: "Code",
		attributionAgent: null,
		slug: null,
		description: "Commit lazy allocation fixup",
		model: "claude-haiku-4-5-20251001",
		startedAt: "2026-01-01T00:00:00.000Z",
		finishedAt: "2026-01-01T00:00:05.000Z",
	};
	const AGENT_CALL =
	{
		id: "t1",
		name: "Agent",
		input:
		{
			description: "Commit lazy allocation fixup",
			prompt: "Commit the fixup",
			subagent_type: "Code",
		},
	};

	function renderWithOpener(
		records: unknown[],
		open: (agentId: string) => void,
		subagent: Subagent = SUBAGENT,
	): HTMLElement
	{
		const {lines, toolResultMap} = processTranscript(records);
		return render(
			<SubagentOpenerProvider value={open}>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					subagents={[subagent]}
					showCompactSummaries
					showTranscriptOnly
					shouldScrollToEnd={false}
				/>
			</SubagentOpenerProvider>,
		).container;
	}

	const MODEL_BADGE_CLASS =
		"inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-secondary tabular-nums";
	// Upstream's settled Agent meta: a link underline, transparent at rest, solid
	// on the step's hover or keyboard focus, and 35% under (hover:none).
	const AGENT_META_UNDERLINE =
		"py-[0.125em] -my-[0.125em] underline decoration-(--_text-link-line) underline-offset-[3px] transition-none [--_text-link-line:transparent] [@media(hover:none)]:[--_text-link-line:color-mix(in_srgb,currentColor,transparent_35%)] group-hover/tool:[--_text-link-line:color-mix(in_srgb,currentColor_100%,transparent)] group-focus-visible/tool:[--_text-link-line:color-mix(in_srgb,currentColor_100%,transparent)]";

	function agentRow(container: HTMLElement): HTMLElement
	{
		const row = container.querySelector<HTMLElement>("[data-transcript-step-navigates]");
		if (row === null) throw new Error("no pane-opening agent row");
		return row;
	}

	it("opens the pane on the agent from click, Enter and Space, and never expands a body inline", () =>
	{
		const opened: string[] = [];
		const container = renderWithOpener(toolCallRecords([AGENT_CALL]), (agentId) => opened.push(agentId));
		const row = agentRow(container);

		fireEvent.click(row);
		fireEvent.keyDown(
			row,
			{
				key: "Enter",
			},
		);
		fireEvent.keyDown(
			row,
			{
				key: " ",
			},
		);

		expect(
			{
				opened,
				role: row.getAttribute("role"),
				marks: [
					row.getAttribute("data-transcript-step-navigates"),
					row.hasAttribute("data-transcript-keeps-pin"),
				],
				tabIndex: row.getAttribute("tabindex"),
				ariaExpanded: row.getAttribute("aria-expanded"),
				gap: [...row.classList].filter((name) => name.startsWith("gap-")),
				spans: [...row.children]
					.map(throughMorphSlot)
					.map((child) => [child.getAttribute("class"), child.textContent]),
				glyph: row.querySelector("svg")?.getAttribute("class"),
				body: container.textContent.includes("Commit the fixup"),
			},
		).toStrictEqual(
			{
				opened: ["agent-abc123", "agent-abc123", "agent-abc123"],
				role: "button",
				marks: ["", false],
				tabIndex: "0",
				ariaExpanded: null,
				gap: ["gap-xs"],
				spans: [
					["shrink-0 text-body text-secondary", "Ran agent"],
					[`truncate min-w-0 text-body ${AGENT_META_UNDERLINE} text-primary`, "Commit lazy allocation fixup"],
					[MODEL_BADGE_CLASS, "Haiku 4.5"],
				],
				glyph: undefined,
				body: false,
			},
		);
	});

	it("follows a settled agent's description with upstream's model badge, its full name in a title", () =>
	{
		const {lines, toolResultMap} = processTranscript(toolCallRecords([AGENT_CALL]));
		const container = render(
			<SubagentOpenerProvider
				value={() =>
				{
				}}
			>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					subagents={[
						{
							...SUBAGENT,
							model: "claude-opus-5-5",
						},
					]}
					showCompactSummaries
					showTranscriptOnly
					shouldScrollToEnd={false}
				/>
			</SubagentOpenerProvider>,
		).container;
		const badge = agentRow(container).lastElementChild;

		expect(
			{
				className: badge?.getAttribute("class"),
				bdi: badge?.querySelector(":scope > bdi, :scope > .group\\/morph > [data-morph-key] > bdi")?.outerHTML,
			},
		).toStrictEqual(
			{
				className: MODEL_BADGE_CLASS,
				bdi: '<bdi class="inline-flex max-w-[28ch] align-bottom" title="Opus 5.5"><span class="truncate">Opus 5.5</span></bdi>',
			},
		);
	});

	it("trails a running agent with its model, latest tool and call count once it has called one", () =>
	{
		function trailing(
			records: unknown[],
			activity: Pick<Subagent, "toolCallCount" | "latestToolName">,
			runningTasks: ReadonlyMap<string, string> = new Map(),
		):
		{
			text: string;
			spans: [string, string][];
		}
		{
			const {lines, toolResultMap} = processTranscript(records);
			const row = agentRow(
				render(
					<BackgroundTasksOpenerProvider
						value={
						{
							open: () =>
							{
							},
							running: runningTasks,
							launched: new Map(),
						}}
					>
						<SubagentOpenerProvider
							value={() =>
							{
							}}
						>
							<SessionChat
								sessionId="test-session"
								lines={lines}
								toolResultMap={toolResultMap}
								subagents={[
									{
										...SUBAGENT,
										model: "claude-opus-4-6",
										...activity,
									},
								]}
								showCompactSummaries
								showTranscriptOnly
								shouldScrollToEnd={false}
							/>
						</SubagentOpenerProvider>
					</BackgroundTasksOpenerProvider>,
				).container,
			);
			return {
				text: row.textContent,
				spans: [...row.querySelectorAll(":scope > span.tabular-nums, :scope > span.tabular-nums span")].map(
					(span) => [span.className, span.textContent],
				),
			};
		}

		const settled = toolCallRecords([AGENT_CALL]);
		const pending = settled.slice(0, 1);
		const failed = toolResultRecords(AGENT_CALL, "Fabricated failure", true);
		const active =
		{
			toolCallCount: 3,
			latestToolName: "Read",
		};
		const idle =
		{
			toolCallCount: 0,
			latestToolName: null,
		};
		const model: [string, string][] = [
			[MODEL_BADGE_CLASS, "Opus 4.6"],
			["truncate", "Opus 4.6"],
		];
		const heartbeat: [string, string][] = [
			[MODEL_BADGE_CLASS, "Read · 3"],
			["inline-flex min-w-0 items-baseline", "Read · 3"],
			["max-w-[24ch] truncate", "Read"],
			["shrink-0 whitespace-pre", " · 3"],
		];

		expect(
			{
				pending: trailing(pending, active),
				background: trailing(settled, active, new Map([["t1", "task-1"]])),
				pendingIdle: trailing(pending, idle),
				settled: trailing(settled, active),
				failed: trailing(failed, active),
			},
		).toStrictEqual(
			{
				pending:
				{
					text: "Committing lazy allocation fixuprunningOpus 4.6Read · 3",
					spans: [...model, ...heartbeat],
				},
				background:
				{
					text: "Committing lazy allocation fixuprunningOpus 4.6Read · 3",
					spans: [...model, ...heartbeat],
				},
				pendingIdle:
				{
					text: "Commit lazy allocation fixup",
					spans: [],
				},
				settled:
				{
					text: "Ran agentCommit lazy allocation fixupOpus 4.6",
					spans: model,
				},
				failed:
				{
					text: "Commit lazy allocation fixupFailed",
					spans: [],
				},
			},
		);
	});

	it("draws a just-launched agent as a card that opens its pane, until its first tool call", () =>
	{
		const opened: string[] = [];
		const pending = toolCallRecords([AGENT_CALL]).slice(0, 1);
		const container = renderWithOpener(pending, (agentId) => opened.push(agentId));
		const link = agentRow(container);
		fireEvent.click(link);
		fireEvent.keyDown(
			link,
			{
				key: "Enter",
			},
		);
		fireEvent.keyDown(
			link,
			{
				key: " ",
			},
		);
		const card = link.closest("[data-cds=Card]");

		expect(
			{
				opened,
				wrapper: card?.parentElement?.className,
				widths: [...(card?.classList ?? [])].filter((name) => name.includes("318px")),
				link: [link.getAttribute("data-cds"), link.getAttribute("role"), link.getAttribute("tabindex")],
				children: [...(link.firstElementChild?.children ?? [])].map((child) => [
					child.tagName,
					child.getAttribute("class"),
					child.textContent,
				]),
				mark: container.querySelector("[data-cds=WorkingMark]"),
			},
		).toStrictEqual(
			{
				opened: ["agent-abc123", "agent-abc123", "agent-abc123"],
				wrapper: "flex flex-col w-full my-[var(--chat-card-bump,6px)]",
				widths: ["min-w-[min(100%,318px)]", "max-w-[min(100%,318px)]"],
				link: ["CardLink", "button", "0"],
				children: [
					["svg", "lucide lucide-bot shrink-0 self-center text-muted-as-secondary", ""],
					["SPAN", "min-w-0 flex-1 text-body truncate text-primary", "Commit lazy allocation fixup"],
					["SPAN", "shrink-0 self-center text-muted-as-secondary", ""],
				],
				mark: null,
			},
		);
	});

	it("keeps the plain row for an agent that is grouped, blocked, awaiting approval, undescribed or already active", () =>
	{
		function cards({
			calls = [AGENT_CALL],
			subagent = SUBAGENT,
			blocked = false,
			permissionWaitToolUseId = null,
		}: {
			calls?: Parameters<typeof toolCallRecords>[0];
			subagent?: Subagent;
			blocked?: boolean;
			permissionWaitToolUseId?: string | null;
		}):
		{
			cards: number;
			agentRows: number;
		}
		{
			const records = toolCallRecords(calls);
			const {lines, toolResultMap} = processTranscript(blocked ? records : records.slice(0, 1));
			if (blocked)
			{
				toolResultMap.set(
					"t1",
					{
						...toolResultMap.get("t1")!,
						blocked: true,
					},
				);
			}
			const {container} = render(
				<BackgroundTasksOpenerProvider
					value={
					{
						open: () =>
						{
						},
						running: new Map([["t1", "task-1"]]),
						launched: new Map(),
					}}
				>
					<SubagentOpenerProvider
						value={() =>
						{
						}}
					>
						<SessionChat
							sessionId="test-session"
							lines={lines}
							toolResultMap={toolResultMap}
							subagents={[subagent]}
							permissionWaitToolUseId={permissionWaitToolUseId}
							showCompactSummaries
							showTranscriptOnly
							shouldScrollToEnd={false}
						/>
					</SubagentOpenerProvider>
				</BackgroundTasksOpenerProvider>,
			);
			if (calls.length > 1) expandGroupSummary(container);
			return {
				cards: container.querySelectorAll("[data-cds=Card]").length,
				agentRows: container.querySelectorAll("[data-tool-row] [role=button]").length,
			};
		}
		const BASH_CALL =
		{
			id: "t0",
			name: "Bash",
			input:
			{
				command: "git status",
			},
		};

		expect(
			{
				lone: cards({}),
				grouped: cards(
					{
						calls: [BASH_CALL, AGENT_CALL],
					},
				).cards,
				blocked: cards(
					{
						blocked: true,
					},
				),
				awaitingApproval: cards(
					{
						permissionWaitToolUseId: "t1",
					},
				),
				undescribed: cards(
					{
						calls: [
							{
								...AGENT_CALL,
								input:
								{
									prompt: "Commit the fixup",
									subagent_type: "Code",
								},
							},
						],
						subagent:
						{
							...SUBAGENT,
							description: null,
						},
					},
				),
				active: cards(
					{
						subagent:
						{
							...SUBAGENT,
							toolCallCount: 1,
							latestToolName: "Read",
						},
					},
				),
			},
		).toStrictEqual(
			{
				lone:
				{
					cards: 1,
					agentRows: 1,
				},
				grouped: 0,
				blocked:
				{
					cards: 0,
					agentRows: 1,
				},
				awaitingApproval:
				{
					cards: 0,
					agentRows: 1,
				},
				undescribed:
				{
					cards: 0,
					agentRows: 1,
				},
				active:
				{
					cards: 0,
					agentRows: 1,
				},
			},
		);
	});

	it.each([
		{
			state: "pending",
			records: toolCallRecords([AGENT_CALL]).slice(0, 1),
			expectedClasses: ["truncate min-w-0 text-body"],
		},
		{
			state: "failed",
			records: toolResultRecords(AGENT_CALL, "Fabricated failure", true),
			expectedClasses: ["truncate min-w-0 text-body text-secondary", "shrink-0 text-body text-danger"],
		},
	])("preserves the $state resolved agent label treatment", ({records, expectedClasses}) =>
	{
		const container = renderWithOpener(
			records,
			() => {},
			{
				...SUBAGENT,
				toolCallCount: 1,
				latestToolName: "Read",
			},
		);
		expect([...agentRow(container).querySelectorAll("span.text-body")].map((span) => span.className)).toStrictEqual(
			expectedClasses,
		);
	});

	it('reads "Ran agent" followed by the description inside a group, joined in one <bdi>', () =>
	{
		const container = renderWithOpener(
			toolCallRecords([
				{
					id: "t0",
					name: "Bash",
					input:
					{
						command: "git status",
					},
				},
				AGENT_CALL,
			]),
			() => {},
		);
		expandGroupSummary(container);
		const bdi = agentRow(container).querySelector(":scope > bdi, :scope > .group\\/morph > [data-morph-key] > bdi");

		expect(
			{
				parts: [...(bdi?.children ?? [])].map((span) => span.textContent),
				// Upstream spaces every step row by the TurnStatus gap.
				stepGaps: [...container.querySelectorAll("[data-turn-status-panel] [data-cds-row]")].map((row) =>
					[...row.classList].filter((name) => name.startsWith("gap-")),
				),
				text: bdi?.textContent,
			},
		).toStrictEqual(
			{
				parts: ["Ran agent", "Commit lazy allocation fixup"],
				stepGaps: [["gap-xs"], ["gap-xs"]],
				text: "Ran agent Commit lazy allocation fixup",
			},
		);
	});

	it("keeps the inline disclosure when no subagent resolves for the call", () =>
	{
		const container = renderWithOpener(
			toolCallRecords([
				{
					...AGENT_CALL,
					input:
					{
						...AGENT_CALL.input,
						description: "Unknown agent",
					},
				},
			]),
			() => {},
		);

		expect(
			{
				pinned: container.querySelector("[data-transcript-keeps-pin]"),
				ariaExpanded: container.querySelector('[role="button"]')?.getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				pinned: null,
				ariaExpanded: "false",
			},
		);
	});
});

describe("SessionChat Bash row label", () =>
{
	const PHRASE = "truncate min-w-0 text-body text-secondary";

	const bashLabel = (input: Record<string, unknown>) =>
		toolRowLabelSpans(
			renderTranscript(
				failedToolCallRecords(
					false,
					{
						name: "Bash",
						input,
					},
				),
			),
		);

	it("renders one label span holding the past-tensed description, with no separate verb span", () =>
	{
		expect(
			bashLabel(
				{
					command: "git status --short",
					description: "Check git status",
				},
			),
		).toStrictEqual([[PHRASE, "Checked git status"]]);
	});

	it("past-tenses irregular leading verbs the way upstream does", () =>
	{
		const label = (description: string) =>
			bashLabel(
				{
					command: "true",
					description,
				},
			).map(([, text]) => text);

		expect(
			{
				run: label("Run tests to verify migration"),
				see: label("See new cache.ts structure"),
				find: label("Find conflict markers in cache.ts"),
				build: label("Build project to check for type errors"),
				show: label("Show changed files summary"),
				write: label("Write release notes"),
			},
		).toStrictEqual(
			{
				run: ["Ran tests to verify migration"],
				see: ["Saw new cache.ts structure"],
				find: ["Found conflict markers in cache.ts"],
				build: ["Built project to check for type errors"],
				show: ["Showed changed files summary"],
				write: ["Wrote release notes"],
			},
		);
	});

	it("suffixes regular verbs and leaves anything already past tense alone", () =>
	{
		const label = (description: string) =>
			bashLabel(
				{
					command: "true",
					description,
				},
			).map(([, text]) => text);

		expect(
			{
				consonant: label("List files in current directory"),
				silentE: label("Create the release branch"),
				consonantY: label("Copy the fixture into place"),
				vowelY: label("Deploy the preview build"),
				alreadyPast: label("Checked git status"),
				nonWord: label("`git status` in the worktree"),
			},
		).toStrictEqual(
			{
				consonant: ["Listed files in current directory"],
				silentE: ["Created the release branch"],
				consonantY: ["Copied the fixture into place"],
				vowelY: ["Deployed the preview build"],
				alreadyPast: ["Checked git status"],
				nonWord: ["`git status` in the worktree"],
			},
		);
	});

	it("falls back to the raw command when the call carries no description", () =>
	{
		expect(
			bashLabel(
				{
					command: "pnpm run build",
				},
			),
		).toStrictEqual([[PHRASE, "pnpm run build"]]);
	});

	it('reads "Running" + the raw command and appends "Failed" when an undescribed call errors', () =>
	{
		expect(
			toolRowLabelSpans(
				renderTranscript(
					failedToolCallRecords(
						true,
						{
							name: "Bash",
							input:
							{
								command: "pnpm run build",
							},
						},
					),
				),
			),
		).toStrictEqual([
			["shrink-0 text-body text-secondary", "Running"],
			["truncate min-w-0 text-body text-primary", "pnpm run build"],
			["shrink-0 text-body text-danger", "Failed"],
		]);
	});
});

describe("SessionChat tool row verbs", () =>
{
	const SECONDARY = "shrink-0 text-body text-secondary";
	const SECONDARY_PARAM = "truncate min-w-0 text-body text-secondary";

	it("labels every row with an upstream verb phrase instead of the raw tool name", () =>
	{
		const label = (call: {name: string; input: unknown}) =>
			toolRowLabelSpans(renderTranscript(failedToolCallRecords(false, call)));

		expect(
			{
				glob: label(
					{
						name: "Glob",
						input:
						{
							pattern: ".github/workflows/*.yml",
						},
					},
				),
				todoWrite: label(
					{
						name: "TodoWrite",
						input:
						{
							todos: [
								{
									content: "ship it",
									status: "pending",
									activeForm: "Shipping it",
								},
							],
						},
					},
				),
				enterPlanMode: label(
					{
						name: "EnterPlanMode",
						input: {},
					},
				),
				exitPlanMode: label(
					{
						name: "ExitPlanMode",
						input:
						{
							plan: "## Plan\n\nDo the thing",
						},
					},
				),
				cronCreate: label(
					{
						name: "CronCreate",
						input:
						{
							cron: "0 9 * * 1",
							prompt: "Review the weekly metrics",
							recurring: true,
						},
					},
				),
				toolSearch: label(
					{
						name: "ToolSearch",
						input:
						{
							query: "select:Read,Edit",
						},
					},
				),
				taskStop: label(
					{
						name: "TaskStop",
						input:
						{
							task_id: "task-100",
						},
					},
				),
				taskStopBare: label(
					{
						name: "TaskStop",
						input:
						{
							task_id: "t".repeat(201),
						},
					},
				),
				killShell: label(
					{
						name: "KillShell",
						input:
						{
							shell_id: "shell-100",
						},
					},
				),
				killBash: label(
					{
						name: "KillBash",
						input:
						{
							shell_id: "shell-100",
						},
					},
				),
			},
		).toStrictEqual(
			{
				glob: [
					[SECONDARY, "Searched"],
					[SECONDARY_PARAM, ".github/workflows/*.yml"],
				],
				todoWrite: [[SECONDARY, "Updated todos"]],
				enterPlanMode: [[SECONDARY, "Started planning"]],
				exitPlanMode: [
					[SECONDARY, "Proposed plan"],
					[SECONDARY_PARAM, "Plan"],
				],
				cronCreate: [
					[SECONDARY, "Started loop"],
					[SECONDARY_PARAM, "Review the weekly metrics"],
				],
				toolSearch: [
					[SECONDARY, "Loaded tools"],
					["truncate min-w-0 text-body text-primary", "Read file, Edit file"],
				],
				taskStop: [
					[SECONDARY, "Stopped task"],
					["truncate min-w-0 text-body text-primary", "task-100"],
				],
				taskStopBare: [[SECONDARY, "Stopped task"]],
				killShell: [
					[SECONDARY, "Stopped task"],
					["truncate min-w-0 text-body text-primary", "shell-100"],
				],
				killBash: [
					[SECONDARY, "Stopped task"],
					["truncate min-w-0 text-body text-primary", "shell-100"],
				],
			},
		);
	});

	it('gives those rows upstream\'s running verbs and appends "Failed" when the call errored', () =>
	{
		const label = (call: {name: string; input: unknown}) =>
			toolRowLabelSpans(renderTranscript(failedToolCallRecords(true, call))).map(([, text]) => text);

		expect(
			{
				glob: label(
					{
						name: "Glob",
						input:
						{
							pattern: "*.yml",
						},
					},
				),
				todoWrite: label(
					{
						name: "TodoWrite",
						input:
						{
							todos: [],
						},
					},
				),
				enterPlanMode: label(
					{
						name: "EnterPlanMode",
						input: {},
					},
				),
				exitPlanMode: label(
					{
						name: "ExitPlanMode",
						input:
						{
							plan: "p",
						},
					},
				),
				cronCreate: label(
					{
						name: "CronCreate",
						input:
						{
							cron: "0 9 * * 1",
							prompt: "p",
						},
					},
				),
				toolSearch: label(
					{
						name: "ToolSearch",
						input:
						{
							query: "select:Read",
						},
					},
				),
			},
		).toStrictEqual(
			{
				glob: ["Searching", "*.yml", "Failed"],
				todoWrite: ["Updating todos", "Failed"],
				enterPlanMode: ["Making a plan", "Failed"],
				exitPlanMode: ["Proposing plan", "Failed"],
				cronCreate: ["Starting loop", "p", "Failed"],
				toolSearch: ["Loading tools", "Read file", "Failed"],
			},
		);
	});
});

describe("SessionChat tool rows labelled from the tool result", () =>
{
	const SECONDARY = "shrink-0 text-body text-secondary";
	const SECONDARY_PARAM = "truncate min-w-0 text-body text-secondary";

	const withToolUseResult = (
		call:
		{
			name: string;
			input: unknown;
		},
		toolUseResult: unknown,
	) =>
	{
		const records = toolResultRecords(call, "ok");
		return [
			records[0],
			{
				...(records[1] as Record<string, unknown>),
				toolUseResult,
			},
		];
	};

	it("labels Write rows Created or Updated from toolUseResult.type", () =>
	{
		const write = (type: "create" | "update") =>
			toolRowLabelSpans(
				renderTranscript(
					withToolUseResult(
						{
							name: "Write",
							input:
							{
								file_path: "/repo/a.ts",
								content: "x",
							},
						},
						{
							type,
							filePath: "/repo/a.ts",
							content: "x",
							structuredPatch: [],
							originalFile: null,
						},
					),
				),
			)[0];

		expect(
			{
				create: write("create"),
				update: write("update"),
			},
		).toStrictEqual(
			{
				create: [SECONDARY, "Created"],
				update: [SECONDARY, "Updated"],
			},
		);
	});

	it("labels a git Bash row with the operation and links a PR", () =>
	{
		const html = renderTranscript(
			withToolUseResult(
				{
					name: "Bash",
					input:
					{
						command: "gh pr create",
						description: "Open the PR",
					},
				},
				{
					stdout: "https://github.com/o/r/pull/42",
					stderr: "",
					interrupted: false,
					isImage: false,
					gitOperation:
					{
						pr:
						{
							number: 42,
							url: "https://github.com/o/r/pull/42",
							action: "created",
						},
					},
				},
			),
		);

		expect(
			{
				verb: toolRowLabelSpans(html)[0],
				link: html.includes('href="https://github.com/o/r/pull/42"'),
				meta: html.includes("<bdi>#42</bdi>"),
			},
		).toStrictEqual(
			{
				verb: [SECONDARY, "Created PR"],
				link: true,
				meta: true,
			},
		);
	});

	it("draws a linked PR param in secondary ink, always underlined at 65% alpha, and announces the new tab", () =>
	{
		const header = renderTranscriptElement(
			withToolUseResult(
				{
					name: "Bash",
					input:
					{
						command: "gh pr create",
						description: "Open the PR",
					},
				},
				{
					stdout: "https://github.com/o/r/pull/42",
					stderr: "",
					interrupted: false,
					isImage: false,
					gitOperation:
					{
						pr:
						{
							number: 42,
							url: "https://github.com/o/r/pull/42",
							action: "created",
						},
					},
				},
			),
		).querySelector(".group\\/tool")!;
		const link = header.querySelector("a")!;
		const hintId = link.querySelector("span")?.id ?? "";

		expect(
			{
				param: link.parentElement?.className,
				link:
				{
					href: link.getAttribute("href"),
					target: link.getAttribute("target"),
					rel: link.getAttribute("rel"),
					className: link.className,
					html: link.innerHTML.replace(`id="${hintId}"`, 'id="HINT"'),
					describedByHint: hintId !== "" && link.getAttribute("aria-describedby") === hintId,
				},
			},
		).toStrictEqual(
			{
				param: "truncate min-w-0 text-body text-secondary",
				link:
				{
					href: "https://github.com/o/r/pull/42",
					target: "_blank",
					rel: "noopener noreferrer",
					className:
						"underline decoration-[color-mix(in_srgb,currentColor_65%,transparent)] underline-offset-[3px]",
					html: '<bdi>#42</bdi><span id="HINT" hidden="" class="sr-only">(opens in new tab)</span>',
					describedByHint: true,
				},
			},
		);
	});

	it('labels a Skill row "Ran skill" with the /name in code', () =>
	{
		const html = renderTranscript(
			failedToolCallRecords(
				false,
				{
					name: "Skill",
					input:
					{
						skill: "git:commit",
					},
				},
			),
		);

		expect(
			{
				verb: toolRowLabelSpans(html),
				code: html.includes('<code class="font-mono">/git:commit</code>'),
			},
		).toStrictEqual(
			{
				verb: [["shrink-0 text-body text-secondary", "Ran skill"]],
				code: true,
			},
		);
	});

	it("labels a TaskUpdate row by the status it set", () =>
	{
		expect(
			toolRowLabelSpans(
				renderTranscript(
					failedToolCallRecords(
						false,
						{
							name: "TaskUpdate",
							input:
							{
								taskId: "3",
								status: "completed",
							},
						},
					),
				),
			),
		).toStrictEqual([
			[SECONDARY, "Completed task"],
			[SECONDARY_PARAM, "#3"],
		]);
	});
});

/** Class list of every `<span>` in the clickable row header (classless spans -> ""). */
function rowHeaderSpanClasses(html: string): string[]
{
	const start = html.indexOf('class="relative group/tool');
	expect(start, "no tool row header in html").toBeGreaterThan(-1);
	const tagStart = html.lastIndexOf("<", start);
	const endTag = html.startsWith("<button", tagStart) ? "</button>" : "</div>";
	const end = html.indexOf(endTag, start);
	expect(end, "no end tag for tool row header").toBeGreaterThan(-1);
	// A label's MorphSlot and face wrap the label span; list the label's own classes.
	const region = html.slice(start, end).replace(/<span[^>]*(?:group\/morph|data-morph-key)[^>]*>/g, "");
	return [...region.matchAll(/<span(?: id="[^"]*")?(?: class="([^"]*)")?[ >]/g)].map((match) => match[1] ?? "");
}

/** Two tool calls in one assistant turn, so the collapsed group summary renders. */
function groupedToolCallRecords(): unknown[]
{
	return [
		{
			type: "assistant",
			uuid: "a1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t1",
						name: "Grep",
						input:
						{
							pattern: "alice",
						},
					},
					{
						type: "tool_use",
						id: "t2",
						name: "Grep",
						input:
						{
							pattern: "bob",
						},
					},
				],
			},
		},
		...["t1", "t2"].map((id) => (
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

describe("SessionChat tool row hover treatment", () =>
{
	it("mutes a collapsed successful row and lifts its verb, param and chevron to secondary on group hover", () =>
	{
		expect(rowHeaderSpanClasses(renderTranscript(failedToolCallRecords(false)))).toStrictEqual([
			"shrink-0 text-body text-secondary",
			"truncate min-w-0 text-body text-secondary",
			"shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] text-secondary [&amp;_svg]:size-4",
		]);
	});

	it('lifts a failed row\'s label on hover like any row while its "Failed" stays danger red', () =>
	{
		expect(rowHeaderSpanClasses(renderTranscript(failedToolCallRecords(true)))).toStrictEqual([
			"shrink-0 text-body text-secondary",
			"truncate min-w-0 text-body text-primary",
			"shrink-0 text-body text-danger",
			"shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] text-secondary [&amp;_svg]:size-4",
		]);
	});

	it("colors the collapsed group summary muted from its wrapper so the whole label lifts on hover", () =>
	{
		expect(rowHeaderSpanClasses(renderTranscript(groupedToolCallRecords()))).toStrictEqual([
			"inline-flex items-center gap-g3 min-w-0 text-secondary",
			"min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap py-[0.125em] -my-[0.125em] text-body",
			// The Phrases span leads with data-cds-phrases, so the helper reads no class; the next test covers it.
			"",
			"shrink-0 -ms-1 in-focus-visible:[anchor-name:--cds-row-control] text-secondary [&amp;_svg]:size-4",
		]);
	});

	it("draws the settled group label as upstream's bare Phrases (span[data-cds-phrases] > bdi), with no phrases seat", () =>
	{
		const root = document.createElement("div");
		root.innerHTML = renderTranscript(groupedToolCallRecords());
		const label = root.querySelector("[id$=-label]");
		const bdi = label?.querySelector('[data-cds-phrases=""] > bdi');
		expect(
			{
				seats: root.querySelectorAll("[data-cds-phrases-seat]").length,
				phrasesClass: bdi?.parentElement?.className,
				bdiClass: bdi?.className,
				bdiText: bdi?.textContent,
			},
		).toStrictEqual(
			{
				seats: 0,
				phrasesClass: "block min-w-0 max-w-full",
				bdiClass: "block overflow-x-clip text-ellipsis whitespace-nowrap",
				bdiText: "Searched code",
			},
		);
	});
});

/** The chevron svg's viewBox, unique to `ChevronIcon` among the row's markup. */
const CHEVRON_MARKER = 'viewBox="0 0 16 16"';

function toolRowChrome(html: string): Record<string, unknown>
{
	return {
		// Only a non-expanding row puts `class` first; the disclosure row leads
		// with role/tabindex/aria attributes.
		bareHeaderClass: html.match(/<div (?:data-cds-row="" )?class="(relative group\/tool[^"]*)"/)?.[1] ?? null,
		roleButton: html.includes('role="button"'),
		ariaExpanded: html.includes('aria-expanded="'),
		bodyMounted: html.includes('class="flow-root"'),
		chevron: html.includes(CHEVRON_MARKER),
	};
}

describe("SessionChat non-expanding tool rows", () =>
{
	it("discloses a TodoWrite call with todos, as upstream's checklist body", () =>
	{
		const html = renderTranscript(
			failedToolCallRecords(
				false,
				{
					name: "TodoWrite",
					input:
					{
						todos: [
							{
								content: "Fix login bug",
								status: "in_progress",
								activeForm: "Fixing bug",
							},
						],
					},
				},
			),
		);

		expect(
			{
				...toolRowChrome(html),
				label: html.includes(">Updated todos<"),
			},
		).toStrictEqual(
			{
				bareHeaderClass: null,
				roleButton: true,
				ariaExpanded: true,
				bodyMounted: false,
				chevron: true,
				label: true,
			},
		);
	});

	it("draws an EnterPlanMode call as a bare label row with no instruction block", () =>
	{
		const html = renderTranscript(
			toolResultRecords(
				{
					name: "EnterPlanMode",
					input: {},
				},
				"Entered plan mode. You should now focus on exploring the codebase and designing an implementation approach.\n\nRemember: DO NOT write or edit any files yet.",
			),
		);

		expect(
			{
				...toolRowChrome(html),
				label: html.includes(">Started planning<"),
				instructions: html.includes("DO NOT write or edit any files yet"),
			},
		).toStrictEqual(
			{
				bareHeaderClass: "relative group/tool flex self-start max-w-full items-center py-0 gap-xs text-left",
				roleButton: false,
				ariaExpanded: false,
				bodyMounted: false,
				chevron: false,
				label: true,
				instructions: false,
			},
		);
	});

	it("draws a TaskList call that returned nothing as a bare label row", () =>
	{
		const html = renderTranscript(
			toolResultRecords(
				{
					name: "TaskList",
					input: {},
				},
				"",
			),
		);

		expect(
			{
				...toolRowChrome(html),
				label: html.includes(">Listed tasks<"),
			},
		).toStrictEqual(
			{
				bareHeaderClass: "relative group/tool flex self-start max-w-full items-center py-0 gap-xs text-left",
				roleButton: false,
				ariaExpanded: false,
				bodyMounted: false,
				chevron: false,
				label: true,
			},
		);
	});

	it("draws TaskList, TaskGet and a status-only TaskUpdate as bare rows even with results, as their upstream checklists are empty", () =>
	{
		const bare = "relative group/tool flex self-start max-w-full items-center py-0 gap-xs text-left";

		expect(
			[
				toolResultRecords(
					{
						name: "TaskList",
						input: {},
					},
					"#1 Ship it",
				),
				toolResultRecords(
					{
						name: "TaskGet",
						input:
						{
							taskId: "42",
						},
					},
					"Task #42: Ship it",
				),
				toolResultRecords(
					{
						name: "TaskUpdate",
						input:
						{
							taskId: "42",
							status: "completed",
						},
					},
					"Updated task #42",
				),
			].map((records) => toolRowChrome(renderTranscript(records))["bareHeaderClass"]),
		).toStrictEqual([bare, bare, bare]);
	});

	it("keeps the disclosure chrome on every other tool row", () =>
	{
		expect(toolRowChrome(renderTranscript(failedToolCallRecords(false)))).toStrictEqual(
			{
				bareHeaderClass: null,
				roleButton: true,
				ariaExpanded: true,
				bodyMounted: false,
				chevron: true,
			},
		);
	});
});

// ---------------------------------------------------------------------------
// Focus treatment: upstream claude.ai/code rings a TurnStatus row with a 1px inset
// --cds-fill-accent hairline (ROW_FOCUS below); other disclosures keep the
// `outline-none hide-focus-ring focus-visible:ring-focus` trio.
// ---------------------------------------------------------------------------

/** Class list of the one disclosure control in a rendered transcript. */
function disclosureClassName(container: HTMLElement): string | null
{
	const controls = disclosureControls(container);
	if (controls.length !== 1) throw new Error(`Expected one disclosure, found ${controls.length}`);
	return controls[0]!.className;
}

// ---------------------------------------------------------------------------
// Grouped header height: upstream draws a grouped tool summary 24px tall in
// every state. A completed header already carries py-0.5; a failed or running
// one must too, or it collapses to 20px (wave 56 measurement).
// ---------------------------------------------------------------------------

/** Two Bash calls; the second one settles per `second` ("ok", "error", or "pending"). */
function groupedBashRecords(second: "ok" | "error" | "pending"): unknown[]
{
	const resultFor = (id: string, isError: boolean) => (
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
					content: "Fabricated tool result",
					is_error: isError,
				},
			],
		},
	});
	return [
		{
			type: "assistant",
			uuid: "a1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t1",
						name: "Bash",
						input:
						{
							command: "git status",
						},
					},
					{
						type: "tool_use",
						id: "t2",
						name: "Bash",
						input:
						{
							command: "git log --oneline",
						},
					},
				],
			},
		},
		resultFor("t1", false),
		...(second === "pending" ? [] : [resultFor("t2", second === "error")]),
	];
}

const STATUS_ROW_LAYOUT = `min-w-0 ${TURN_STATUS_ROW_GEOMETRY} gap-xs`;
/** Upstream's TurnStatus row ring: a 1px inset --cds-fill-accent hairline in the row's density radius, kept as a transparent outline under forced colors. */
const ROW_FOCUS =
	"rounded relative outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:outline-offset-[-2px] focus-visible:before:pointer-events-none focus-visible:before:absolute focus-visible:before:inset-0 focus-visible:before:content-[''] focus-visible:before:rounded-[inherit] focus-visible:before:[box-shadow:inset_0_0_0_1px_var(--cds-fill-accent)] supports-[anchor-name:--a]:focus-visible:before:[inset-inline-end:max(0px,anchor(--cds-row-control_end,0px)_-_var(--cds-pad-xs))]";

describe("SessionChat grouped header height", () =>
{
	it("gives failed and running grouped headers the completed header's 24px padded row with no start-margin ease, as upstream does", () =>
	{
		expect(
			{
				completed: disclosureClassName(renderTranscriptElement(groupedBashRecords("ok"))),
				failed: disclosureClassName(renderTranscriptElement(groupedBashRecords("error"))),
				running: disclosureClassName(renderTranscriptElement(groupedBashRecords("pending"))),
			},
		).toStrictEqual(
			{
				completed: `relative group/tool flex items-center ${STATUS_ROW_LAYOUT} text-left cursor-pointer ${ROW_FOCUS}`,
				failed: `relative group/tool flex items-center ${STATUS_ROW_LAYOUT} text-left cursor-pointer ${ROW_FOCUS}`,
				running: `relative group/tool flex items-center ${STATUS_ROW_LAYOUT} text-left cursor-pointer ${ROW_FOCUS}`,
			},
		);
	});
});

describe("SessionChat standalone status row layout", () =>
{
	const bash =
	{
		name: "Bash",
		input:
		{
			command: "git push",
			description: "Push the branch",
		},
	};
	const standaloneRow = (container: HTMLElement) =>
	{
		const frame = container.querySelector("[data-turn-status-frame] > [data-tool-row]")!;
		return {
			marker: frame.hasAttribute("data-standalone-tool-row"),
			className: frame.querySelector(".group\\/tool")!.className,
		};
	};
	const rowClass = (focus: string) =>
		`relative group/tool flex items-center ${STATUS_ROW_LAYOUT} text-left cursor-pointer ${focus}`;

	it("draws failed and running standalone rows in the completed row's 24px padded layout with no start-margin ease, as upstream does", () =>
	{
		const pending = toolResultRecords(bash, "").slice(0, 1);

		expect(
			{
				completed: standaloneRow(renderTranscriptElement(toolResultRecords(bash, "ok"))),
				failed: standaloneRow(renderTranscriptElement(toolResultRecords(bash, "Exit code 1", true))),
				running: standaloneRow(renderTranscriptElement(pending)),
			},
		).toStrictEqual(
			{
				completed:
				{
					marker: true,
					className: rowClass(ROW_FOCUS),
				},
				failed:
				{
					marker: true,
					className: rowClass(ROW_FOCUS),
				},
				running:
				{
					marker: true,
					className: rowClass(ROW_FOCUS),
				},
			},
		);
	});

	it("indents a marked row's open body past its mark, as upstream's Cd does, and slides it back once the row settles", async () =>
	{
		const panelOf = (container: HTMLElement) =>
		{
			const panel = container.querySelector("[data-turn-status-panel]");
			return panel === null
				? null
				:
					{
						className: panel.className,
						style: panel.getAttribute("style"),
					};
		};
		const pendingRecords = toolResultRecords(bash, "").slice(0, 1);
		const runningRow = renderTranscriptElement(pendingRecords);
		await expandSingleToolRow(runningRow);
		const runningGrep = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Grep",
					input:
					{
						pattern: "example",
					},
				},
			]).slice(0, 1),
		);
		await expandSingleToolRow(runningGrep);
		const completedRow = renderTranscriptElement(toolResultRecords(bash, "ok"));
		await expandSingleToolRow(completedRow);
		const runningGroup = renderTranscriptElement(groupedBashRecords("pending"));
		expandGroupSummary(runningGroup);
		const completedGroup = renderTranscriptElement(groupedBashRecords("ok"));
		expandGroupSummary(completedGroup);

		// The mark's leave never finishes, so the body stays mid-slide.
		HTMLElement.prototype.animate = function animate(): Animation
		{
			return {
				finished: new Promise<Animation>(() => {}),
				cancel: () =>
				{
				},
			} as unknown as Animation;
		};
		const pending = processTranscript(pendingRecords);
		const settled = processTranscript(toolResultRecords(bash, "ok"));
		const chat = (transcript: typeof pending) => (
			<SessionChat
				sessionId="test-session"
				lines={transcript.lines}
				toolResultMap={transcript.toolResultMap}
				showCompactSummaries
				showTranscriptOnly
				shouldScrollToEnd={false}
			/>
		);
		const settling = render(chat(pending));
		await expandSingleToolRow(settling.container);
		settling.rerender(chat(settled));
		const leaving = panelOf(settling.container);
		// Unmount first: the slot starts its animation from a microtask.
		settling.unmount();
		await Promise.resolve();
		Reflect.deleteProperty(HTMLElement.prototype, "animate");

		const marked = "padding-inline-start: calc(var(--cds-assistant-message-text-inset,0px) + 20px + 12px);";
		expect(
			{
				runningRow: panelOf(runningRow),
				runningGrep: panelOf(runningGrep),
				completedRow: panelOf(completedRow),
				runningGroup: panelOf(runningGroup),
				completedGroup: panelOf(completedGroup),
				leaving,
			},
		).toStrictEqual(
			{
				runningRow:
				{
					className: "not-has-[[data-tool-body]:not(:empty)]:hidden pt-sm pb-xs max-sm:!ps-0",
					style: marked,
				},
				runningGrep:
				{
					className: "not-has-[[data-tool-body]:not(:empty)]:hidden pt-sm pb-xs max-sm:!ps-0",
					style: marked,
				},
				completedRow:
				{
					className: "not-has-[[data-tool-body]:not(:empty)]:hidden pt-sm pb-xs max-sm:!ps-0",
					style: null,
				},
				runningGroup:
				{
					className: "pt-sm pb-xs max-sm:!ps-0",
					style: marked,
				},
				completedGroup:
				{
					className: "pt-sm pb-xs max-sm:!ps-0",
					style: null,
				},
				leaving:
				{
					className:
						"not-has-[[data-tool-body]:not(:empty)]:hidden pt-sm pb-xs max-sm:!ps-0 ps-0 transition-[padding-inline-start] duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
					// React empties the attribute once the marked indent goes.
					style: "",
				},
			},
		);
	});

	it("keeps a failed row nested in an expanded group on the bare self-start row", () =>
	{
		const container = renderTranscriptElement(groupedBashRecords("error"));
		expandGroupSummary(container);

		expect(
			[...container.querySelectorAll<HTMLElement>('[role="button"][aria-expanded]')].map((row) => row.className),
		).toStrictEqual([
			`relative group/tool flex items-center max-w-full self-start py-0 gap-xs text-left cursor-pointer ${ROW_FOCUS}`,
			`relative group/tool flex items-center max-w-full self-start py-0 gap-xs text-left cursor-pointer ${ROW_FOCUS}`,
		]);
	});
});

describe("SessionChat TurnStatus row sizes", () =>
{
	const sizes = (element: Element | null) =>
		(element?.getAttribute("class") ?? "")
			.split(" ")
			.filter((name) => /^(?:p[by]-|-m[sy]-|gap-|\[&_svg\]:)/.test(name));
	const statusRow = (container: HTMLElement) =>
	{
		const frame = container.querySelector("[data-turn-status-frame]");
		const wrapper = frame?.querySelector(":scope > [data-turn-status]") ?? null;
		const control = disclosureControls(container)[0] ?? null;
		return {
			frame: sizes(frame),
			wrapper: sizes(wrapper),
			control: sizes(control),
			chevron: sizes(control?.querySelector("svg")?.parentElement ?? null),
		};
	};

	it("gives grouped and standalone tool rows upstream's 6/6 row with a 16px chevron and a 6px outset", () =>
	{
		const bash =
		{
			name: "Bash",
			input:
			{
				command: "git push",
				description: "Push the branch",
			},
		};

		expect(
			{
				grouped: statusRow(renderTranscriptElement(groupedBashRecords("ok"))),
				standalone: statusRow(renderTranscriptElement(toolResultRecords(bash, "ok"))),
			},
		).toStrictEqual(
			{
				grouped:
				{
					frame: ["py-1.5"],
					wrapper: ["-my-1.5"],
					control: ["gap-xs"],
					chevron: ["-ms-1", "[&_svg]:size-4"],
				},
				standalone:
				{
					frame: ["py-1.5"],
					wrapper: ["-my-1.5"],
					control: ["gap-xs"],
					chevron: ["-ms-1", "[&_svg]:size-4"],
				},
			},
		);
	});
});

describe("SessionChat disclosure focus treatment", () =>
{
	it("gives the single tool row and the group summary upstream's focus-ring classes", () =>
	{
		const singleBash = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Bash",
					input:
					{
						command: "git status",
					},
				},
			]),
		);
		const groupedBash = renderTranscriptElement(
			toolCallRecords([
				{
					id: "t1",
					name: "Bash",
					input:
					{
						command: "git status",
					},
				},
				{
					id: "t2",
					name: "Bash",
					input:
					{
						command: "git log --oneline",
					},
				},
			]),
		);

		expect(
			{
				row: disclosureClassName(singleBash),
				summary: disclosureClassName(groupedBash),
			},
		).toStrictEqual(
			{
				row: `relative group/tool flex items-center ${STATUS_ROW_LAYOUT} text-left cursor-pointer ${ROW_FOCUS}`,
				summary: `relative group/tool flex items-center ${STATUS_ROW_LAYOUT} text-left cursor-pointer ${ROW_FOCUS}`,
			},
		);
	});

	it("opts out of the base outline with hide-focus-ring and rings with ring-focus's shadow", () =>
	{
		const styles = readFileSync(GLOBAL_STYLES_PATH, "utf8");

		expect(
			{
				// A compound selector such as .epitaxy-diff.hide-focus-ring may still draw its own element's ring.
				hideFocusRingHasRules: /(?<![\w-])\.hide-focus-ring\s*[{,:]/.test(styles),
				definesRingFocus: /@utility ring-focus\s*\{\s*box-shadow: var\(--focus-shadow\);/.test(styles),
			},
		).toStrictEqual(
			{
				hideFocusRingHasRules: false,
				definesRingFocus: true,
			},
		);
	});
});

describe("SessionChat skill attribution", () =>
{
	const records = [
		{
			type: "user",
			uuid: "u1",
			message:
			{
				role: "user",
				content: "Do all the tasks",
			},
		},
		{
			type: "assistant",
			uuid: "a1",
			parentUuid: "u1",
			attributionSkill: "markdown-tasks:do-all-tasks",
			attributionPlugin: "markdown-tasks",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t1",
						name: "Bash",
						input:
						{
							command: "just next-task",
							description: "Get first incomplete task",
						},
					},
				],
			},
		},
		{
			type: "user",
			uuid: "r-t1",
			parentUuid: "a1",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "t1",
						content: "ok",
					},
				],
			},
		},
	];
	const renderMode = (transcriptMode: TranscriptMode) =>
	{
		const {lines, toolResultMap} = processTranscript(records);
		const {container} = render(
			<SessionChat
				sessionId="test-session"
				lines={lines}
				toolResultMap={toolResultMap}
				transcriptMode={transcriptMode}
				shouldScrollToEnd={false}
			/>,
		);
		return {
			pill: container.textContent.includes("markdown-tasks"),
			frame: container.querySelector("[data-turn-status-frame]")?.className,
		};
	};

	it("draws no attribution pill in Normal, so the tool row opens the reply as upstream does", () =>
	{
		expect(renderMode("normal")).toStrictEqual(
			{
				pill: false,
				frame: "flex flex-col w-full pb-1.5",
			},
		);
	});

	it("keeps the attribution pill in Verbose", () =>
	{
		expect(renderMode("verbose").pill).toBe(true);
	});
});

describe("SessionChat smart quotes", () =>
{
	it("curls quotes in assistant prose but leaves the user's own words and inline code as typed", () =>
	{
		const element = renderTranscriptElement([
			{
				type: "user",
				uuid: "u1",
				message:
				{
					role: "user",
					content: `I couldn't open "the doc"`,
				},
			},
			{
				type: "assistant",
				uuid: "a1",
				parentUuid: "u1",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: `I couldn't find "kinds of upgrades" in \`it's\`.`,
						},
					],
				},
			},
		]);

		expect(
			{
				user: element.querySelector(".user-message-bubble")?.textContent,
				prose: element.querySelector("[data-transcript-prose] article")?.textContent.trim(),
			},
		).toStrictEqual(
			{
				user: `I couldn't open "the doc"`,
				prose: "I couldn’t find “kinds of upgrades” in it's.",
			},
		);
	});
});

describe("SessionChat usage-limit card", () =>
{
	const usageLimitRecord = (extra: Record<string, unknown>) => (
	{
		type: "assistant",
		message:
		{
			role: "assistant",
			model: "<synthetic>",
			content: [
				{
					type: "text",
					text: "You've hit your weekly limit · resets Oct 20 at 4am (America/New_York)",
				},
			],
		},
		isApiErrorMessage: true,
		apiErrorStatus: 429,
		...extra,
	});
	const defaults =
	{
		showCompactSummaries: true,
		showTranscriptOnly: true,
	};
	const card = (html: string) =>
		new DOMParser().parseFromString(html, "text/html").querySelector("[data-usage-limit-card]");
	/** Whether the raw limit text is drawn as prose (the screen-reader turn heading may still quote it). */
	const showsRawText = (html: string) =>
		[...new DOMParser().parseFromString(html, "text/html").querySelectorAll("p, article")].some((element) =>
			element.textContent.includes("You've hit your weekly limit"),
		);

	it("draws the kalshi specimen as upstream's card, hiding the raw text: danger gauge headline and hint, no actions", () =>
	{
		const html = renderRecord(
			usageLimitRecord(
				{
					apiError: "usage_limit_reached",
					apiErrorParams:
					{
						rate_limit_info:
						{
							status: "rejected",
							resetsAt: 4_102_444_800,
							rateLimitType: "seven_day",
							overageStatus: "rejected",
							overageDisabledReason: "org_level_disabled",
							isUsingOverage: false,
						},
					},
				},
			),
			{},
			defaults,
		);
		const found = card(html);

		expect(
			{
				shell: found?.className,
				header: found?.firstElementChild?.className,
				body: found?.lastElementChild?.className,
				icon: found?.querySelector("svg")?.getAttribute("class"),
				glyph: [...(found?.querySelector("svg")?.querySelectorAll("path") ?? [])].map((path) =>
					path.getAttribute("d"),
				),
				headline: found?.firstElementChild?.textContent,
				hint: found
					?.querySelector("span.text-secondary")
					?.textContent.startsWith(
						"Turn on usage credits to keep working past your plan limit. Your weekly limit resets",
					),
				settings: found?.querySelector("a") ?? null,
				tryAgain: html.includes("Try again"),
				rawText: showsRawText(html),
				apiErrorHeader: html.includes("API Error"),
			},
		).toStrictEqual(
			{
				shell: "card-outline-layer flex w-fit min-w-[min(480px,100%)] max-w-full flex-col py-lg vh-max-420:py-sm overflow-clip rounded-card select-text",
				header: "flex items-start gap-xs px-lg vh-max-420:px-sm text-body contain-inline-size",
				body: "flex flex-col gap-md px-lg vh-max-420:px-sm pt-sm vh-max-420:pt-1 empty:hidden contain-inline-size",
				icon: "shrink-0 text-danger",
				glyph: [
					"M5.94 19.66a8.86 8.86 0 1 1 12.12 0",
					"m12 13.2 3.76 2.17",
					"M13.15 13.2a1.15 1.15 0 1 1-2.3 0 1.15 1.15 0 0 1 2.3 0Z",
				],
				headline: "Weekly limit reached",
				hint: true,
				settings: null,
				tryAgain: false,
				rawText: false,
				apiErrorHeader: false,
			},
		);
	});

	it("names the limit from the message text when the record has no limit fields", () =>
	{
		const html = renderRecord(usageLimitRecord({}), {}, defaults);

		expect(
			{
				headline: card(html)?.firstElementChild?.textContent,
				hint: card(html)?.querySelector("span.text-secondary")?.textContent,
				settings: card(html)?.querySelector("a"),
				rawText: showsRawText(html),
			},
		).toStrictEqual(
			{
				headline: "Weekly limit reached",
				hint: "Send a message after your weekly limit resets.",
				settings: null,
				rawText: false,
			},
		);
	});
});

describe("SessionChat auto-mode blocked specimens (live upstream, 2026-11-05)", () =>
{
	const specimen = (file: string): unknown[] =>
		readFileSync(join(__dirname, "fixtures", file), "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as unknown);

	const settled = async (file: string) =>
	{
		const container = renderTranscriptElement(specimen(file));
		const header = container.querySelector(".group\\/tool")!;
		await expandSingleToolRow(container);
		const body = container.querySelector(".group\\/body")!;
		// The renderer is lazy, so wait for its reason line to mount.
		await waitFor(() =>
		{
			if (body.querySelector("bdi, [data-find-omitted]") === null) throw new Error("reason not mounted");
		});
		return {
			children: Array.from(header.children, throughMorphSlot).map((child) => (
			{
				text: child.textContent,
				className: child.className,
			})),
			reason: body.querySelector("[class*='font-sans text-body text-secondary']")?.textContent,
			rawOutput: body.textContent.includes("IMPORTANT:") || body.textContent.includes("transient failure"),
			danger: container.innerHTML.includes("text-danger"),
		};
	};
	const BLOCKED =
	{
		text: "Blocked",
		className: "shrink-0 text-body text-secondary",
	};

	it('settles cbe014a6\'s classifier-blocked Bash "Blocked" with its reason', async () =>
	{
		expect(await settled("cbe014a6-automode-blocked.jsonl")).toStrictEqual(
			{
				children: [
					{
						text: "Inspect candidate OpenRewrite session transcripts",
						className: "truncate min-w-0 text-body text-secondary",
					},
					BLOCKED,
					ROW_CHEVRON,
				],
				reason: "Blocked by auto mode: [Credential Materialization]",
				rawOutput: false,
				danger: false,
			},
		);
	});

	it("settles 0999816d's no-verdict Bash \"Blocked\" with upstream's sentence", async () =>
	{
		expect(await settled("0999816d-automode-unavailable.jsonl")).toStrictEqual(
			{
				children: [
					{
						// The local row clips a long description; upstream clips it with CSS.
						text: "Verify the worktree, the new commit, the test gate, and the ...",
						className: "truncate min-w-0 text-body text-secondary",
					},
					BLOCKED,
					ROW_CHEVRON,
				],
				reason: "This did not run because auto mode’s check had no usable answer.",
				rawOutput: false,
				danger: false,
			},
		);
	});
});
