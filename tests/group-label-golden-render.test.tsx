// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {join} from "node:path";
import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {FileRefsProvider} from "../src/components/file-refs-context";
import {SessionChat} from "../src/components/session-chat";
import {fileRefStatusQueryOptions} from "../src/lib/api/file-refs";
import type {FileRef} from "../src/lib/file-refs";
import type {Subagent} from "../src/lib/subagents";
import {processTranscript} from "../src/lib/transcript";
import {withTrailingFailedCount} from "./failed-count";
import specimens from "./fixtures/group-label-specimens.json";
import rowSpecimens from "./fixtures/transcript-row-specimens.json";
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
	// A tall viewport, so the virtualized list mounts every row.
	vi.stubGlobal("innerHeight", 10_000);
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

/**
 * Golden specimens that also carry the session's JSONL records behind the
 * group, rendered through processTranscript and SessionChat as the live UI does.
 */
interface RecordedSpecimen
{
	session: string;
	line: number;
	upstream: string;
	records: unknown[];
}

const recorded = (
	specimens as
	{
		records?: unknown[];
	}[]
).filter((specimen): specimen is RecordedSpecimen => specimen.records !== undefined);

/** The session the records came from, as the live UI renders them under it. */
function recordedSessionId(records: unknown[]): string
{
	const withId = records.find(
		(
			record,
		): record is
		{
			sessionId: string;
		} =>
			typeof (
				record as
				{
					sessionId?: unknown;
				}
			).sessionId === "string",
	);
	return withId?.sessionId ?? "test-session";
}

function renderRecords(records: unknown[], subagents: Subagent[] = []): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records);
	return render(
		<SessionChat
			sessionId={recordedSessionId(records)}
			lines={lines}
			toolResultMap={toolResultMap}
			subagents={subagents}
			shouldScrollToEnd={false}
			transcriptMode="normal"
		/>,
	).container;
}

/** The label of every grouped status header in the rendered transcript, without its diff stats. */
/**
 * A group header's words: its label, then the trailing file a meta slot draws
 * beside the toggle ("Ran 2 commands, read" + "settings.json"), read through
 * the toggle's aria-labelledby as upstream's accessible name joins them.
 */
function groupHeaderText(toggle: Element): string | null
{
	const ids = toggle.getAttribute("aria-labelledby")?.split(" ") ?? [];
	if (ids.at(-1)?.endsWith("-meta") !== true)
		return toggle.querySelector(":scope > span:first-child")?.textContent ?? null;
	const root = toggle.closest("[data-turn-status]");
	return ids.map((id) => root?.querySelector(`[id="${id}"]`)?.textContent ?? "").join(" ");
}

function groupLabels(records: unknown[]): (string | null)[]
{
	const container = renderRecords(records);
	return Array.from(container.querySelectorAll("[data-turn-status] button[aria-expanded]"), groupHeaderText);
}

describe("group label golden specimens rendered from JSONL", () =>
{
	it.each(recorded)("$session:$line reads $upstream", (specimen) =>
	{
		expect(groupLabels(specimen.records)).toStrictEqual([withTrailingFailedCount(specimen.upstream)]);
	});
});

/**
 * Specimens whose whole row sequence was read from the upstream DOM: each
 * transcript row as "prose", "user: <bubble>", "message from <sender>" or
 * "status: <label>" per status it draws, "answered: <question> / <answer>" per answered question card, "step: Hook re-prompted Claude" for a standalone hook marker, after any background notice drawn outside a group,
 * and "changes" after the row that draws the turn's changes card when the
 * records reach the turn's real end (`turnEnd`), as a cut-off turn draws its card early.
 */
interface RowSpecimen
{
	session: string;
	line: number;
	/** Upstream's rows as captured, or null for a sequence guard with no upstream capture yet. */
	upstream: string[] | null;
	records: unknown[];
	/** The records run to the turn's real end, so its changes card sits where upstream draws it. */
	turnEnd?: true;
	/** The session's subagents, as the live page loads them beside the transcript. */
	subagents?: Subagent[];
}

/** A row label part's text, with a diff stat's counts spaced as they read: "+1 −1". */
function spanText(span: Element): string
{
	const counts = Array.from(span.querySelectorAll("[class*='text-git-']"), (count) => count.textContent);
	return counts.length > 0 ? counts.join(" ") : span.textContent;
}

function statusText(status: Element): string
{
	const groupToggle = status.querySelector(":scope > button, :scope > [data-cds-row] > button[aria-expanded]");
	if (groupToggle !== null) return `status: ${groupHeaderText(groupToggle)}`;
	const marker = status.querySelector(":scope > [data-turn-status-marker]");
	if (marker !== null) return `status: ${marker.textContent}`;
	const rowLabel = status.querySelector(":scope > [role=button]");
	const parts = Array.from(rowLabel?.children ?? [], spanText).filter((text) => text !== "");
	return `status: ${parts.join(" ")}`;
}

function rowContentTexts(row: Element): string[]
{
	const kind = row.getAttribute("data-perf-row");
	if (kind === "assistant_text") return ["prose"];
	const sender = row.querySelector("[data-peer-message-from] bdi");
	if (sender !== null) return [`message from ${sender.textContent}`];
	const bubble = row.querySelector(".user-message-bubble");
	if (bubble !== null) return [`user: ${bubble.textContent}`];
	const answered = Array.from(
		row.querySelectorAll("[data-answered-question]"),
		(card) => `answered: ${Array.from(card.children, (line) => line.textContent).join(" / ")}`,
	);
	if (answered.length > 0) return answered;
	if (row.querySelector(":scope [data-stop-hook-marker]:not([data-turn-status] *)") !== null)
		return ["step: Hook re-prompted Claude"];
	const notices = Array.from(
		row.querySelectorAll(":not([data-turn-status]) > [data-background-notice]"),
		(notice) => `notice: ${notice.textContent}`,
	);
	return [...notices, ...Array.from(row.querySelectorAll("[data-turn-status]"), statusText)];
}

/** A row's texts, then "changes" where it ends its turn with the end-of-turn changes card. */
function rowTexts(row: Element, withCards: boolean): string[]
{
	const cards = withCards ? Array.from(row.querySelectorAll("[data-turn-changes-card]"), () => "changes") : [];
	return [...rowContentTexts(row), ...cards];
}

function transcriptRows({records, turnEnd, subagents}: RowSpecimen): string[]
{
	const container = renderRecords(records, subagents);
	return Array.from(container.querySelectorAll("[data-testid=transcript-row]")).flatMap((row) =>
		rowTexts(row, turnEnd === true),
	);
}

describe("transcript row golden specimens rendered from JSONL", () =>
{
	const captured = (rowSpecimens as RowSpecimen[]).flatMap((specimen) =>
		specimen.upstream === null
			? []
			: [
					{
						...specimen,
						upstream: specimen.upstream,
					},
				],
	);
	it.each(captured)("$session:$line", (specimen) =>
	{
		expect(transcriptRows(specimen)).toStrictEqual(specimen.upstream.map(withTrailingFailedCount));
	});
});

describe("an agent message folded into a tool group", () =>
{
	it("lists the message as the first step of the expanded group, before the tool it led", () =>
	{
		const specimen = recorded.find((candidate) => candidate.session === "54e53f89" && candidate.line === 1079)!;
		const container = renderRecords(specimen.records);
		fireEvent.click(container.querySelector("[data-turn-status] > button")!);
		const steps = container.querySelectorAll("[data-turn-status] [data-turn-status-panel] > div > *");
		expect(
			Array.from(steps, (step) =>
				step.matches("[data-peer-message-from]")
					? `message from ${step.querySelector("bdi")?.textContent}`
					: `tool: ${step.querySelector("[role=button]")?.firstElementChild?.textContent}`,
			),
		).toStrictEqual(["message from subagent", "tool: Verified task commit, gate HEAD, get next task"]);
	});
});

describe("consecutive user rows", () =>
{
	it("leaves upstream's 20px row gap between the 79a0ad58:91 queued bubbles, keeping the last one's reply boundary", () =>
	{
		const specimen = (rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === "79a0ad58" && candidate.line === 91,
		)!;
		const container = renderRecords(specimen.records);
		const bubbleRows = Array.from(container.querySelectorAll("[data-testid=transcript-row]"))
			.filter((row) => row.querySelector(".user-message-bubble") !== null)
			.map((row) => (
			{
				userRowGap: row
					.querySelector(":scope > [data-record-index]")
					?.classList.contains("pb-[var(--chat-user-row-gap)]"),
				turnGap: row
					.querySelector(":scope > [data-record-index]")
					?.classList.contains("pb-[var(--chat-turn-gap)]"),
			}));
		expect(bubbleRows).toStrictEqual([
			{
				userRowGap: true,
				turnGap: false,
			},
			{
				userRowGap: false,
				turnGap: false,
			},
		]);
	});
});

describe("compaction marker", () =>
{
	const specimen = () =>
		(rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === "01d132c8" && candidate.line === 1249,
		)!;

	it("draws 01d132c8:1261 inside the prose's span as upstream: a plain marker the turn gap under the prose, the span's actions after it", () =>
	{
		const rows = Array.from(renderRecords(specimen().records).querySelectorAll("[data-testid=transcript-row]"));
		expect(
			rows.map((row) => (
			{
				status: row.querySelector("[data-turn-status]")?.textContent ?? null,
				precedesStatus: row.querySelector(":scope > [data-precedes-turn-status]") !== null,
				footer: row.querySelector("[data-assistant-span-footer]") !== null,
				disclosures: row.querySelectorAll("[data-turn-status] [aria-expanded]").length,
			})),
		).toStrictEqual([
			{
				status: null,
				precedesStatus: true,
				footer: false,
				disclosures: 0,
			},
			{
				status: "Compacted session · saved 260.8K tokens",
				precedesStatus: false,
				footer: true,
				disclosures: 0,
			},
			{
				status: null,
				precedesStatus: false,
				footer: false,
				disclosures: 0,
			},
		]);
	});

	it("keeps the summary behind a disclosure in Verbose", () =>
	{
		const {lines, toolResultMap} = processTranscript(specimen().records);
		const container = render(
			<SessionChat
				sessionId="01d132c8-3b39-4d0e-9e77-afe9bea66080"
				lines={lines}
				toolResultMap={toolResultMap}
				shouldScrollToEnd={false}
				transcriptMode="verbose"
			/>,
		).container;
		expect(
			Array.from(container.querySelectorAll("[data-turn-status] [aria-expanded]"), (button) => (
			{
				label: button.textContent,
				// Upstream's TurnStatus row gap, and the margin that pulls its toggle back toward the label.
				spacing: [button, button.lastElementChild].map((element) =>
					[...(element?.classList ?? [])].filter((name) => /^(?:gap-|-ms-)/.test(name)),
				),
			})),
		).toStrictEqual([
			{
				label: "Compacted session · saved 260.8K tokens",
				spacing: [["gap-xs"], ["-ms-1"]],
			},
		]);
	});
});

describe("local command", () =>
{
	it("keeps the 5f402159:2276 /model command and its output as Verbose rows", () =>
	{
		const specimen = (rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === "5f402159" && candidate.line === 2276,
		)!;
		const {lines, toolResultMap} = processTranscript(specimen.records);
		const container = render(
			<SessionChat
				sessionId="5f402159-8a8e-4739-a223-a78c5ab99098"
				lines={lines}
				toolResultMap={toolResultMap}
				shouldScrollToEnd={false}
				transcriptMode="verbose"
			/>,
		).container;
		expect(
			Array.from(
				container.querySelectorAll("[data-testid=transcript-row] h3[data-find-omitted]"),
				(heading) => heading.textContent,
			),
		).toStrictEqual(["You said: /model"]);
	});
});

describe("local command output", () =>
{
	it.each([
		["5f402159", 2267, ["Kept model as Fable 5.1"]],
		["f83bfc85", 2931, ["Session renamed to: daily"]],
		["543f9fb3", 243, ["Diff panel shown", "Diff panel hidden"]],
	])("draws %s:%i's system-record stdout as upstream's prose, without its tags", (session, line, texts) =>
	{
		const specimen = (rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === session && candidate.line === line,
		)!;
		const container = renderRecords(specimen.records);
		const prose = Array.from(
			container.querySelectorAll("[data-testid=transcript-row][data-perf-row=assistant_text] p"),
			(paragraph) => paragraph.textContent,
		);
		expect(prose.slice(-texts.length)).toStrictEqual(texts);
	});

	const contextUsage =
	{
		model: "claude-test-model",
		total_tokens: 41_200,
		raw_max_tokens: 200_000,
		percentage: 21,
		categories: [
			{
				name: "System prompt",
				tokens: 3_200,
				kind: "used",
			},
			{
				name: "Messages",
				tokens: 38_000,
				kind: "used",
			},
			{
				name: "Skills",
				tokens: 0,
				kind: "used",
			},
			{
				name: "Free space",
				tokens: 158_800,
				kind: "free",
			},
		],
		mcp_tools: [],
		memory_files: [
			{
				path: "/Users/test/.claude/projects/-Users-test-app/memory/notes.md",
				type: "Project",
				tokens: 1_200,
			},
		],
		agents: [],
	};
	const contextRecord = (usage: unknown) => (
	{
		type: "system",
		subtype: "local_command",
		uuid: "00000000-0000-4000-8000-000000000001",
		timestamp: "2000-01-01T00:00:00.000Z",
		content: "<local-command-stdout>Test context table</local-command-stdout>",
		commandRun:
		{
			command: "context",
			args: "",
		},
		contextUsage: usage,
	});
	const proseOf = (container: HTMLElement) =>
		Array.from(
			container.querySelectorAll("[data-testid=transcript-row][data-perf-row=assistant_text] p"),
			(paragraph) => paragraph.textContent,
		);

	it("draws a /context result as upstream's collapsed Context window card, whose header opens the legend", async () =>
	{
		const {lines, toolResultMap} = processTranscript([contextRecord(contextUsage)]);
		const open = vi.fn<(ref: FileRef) => void>();
		const memoryPath = "/Users/test/.claude/projects/-Users-test-app/memory/notes.md";
		const client = new QueryClient();
		client.setQueryData(fileRefStatusQueryOptions(memoryPath).queryKey, "exists");
		const {container, findByRole} = render(
			<QueryClientProvider client={client}>
				<FileRefsProvider
					value={
					{
						sessionId: "test-session",
						cwd: "/Users/test/.claude/projects/-Users-test-app",
						sessionPaths: [],
						open,
					}}
				>
					<SessionChat
						sessionId="test-session"
						lines={lines}
						toolResultMap={toolResultMap}
						homeRoot="/Users/test"
						shouldScrollToEnd={false}
						transcriptMode="normal"
					/>
				</FileRefsProvider>
			</QueryClientProvider>,
		);
		const header = await findByRole(
			"button",
			{
				name: /^Context window/,
			},
		);
		const state = () => (
		{
			cards: Array.from(container.querySelectorAll("[data-context-card]"), (card) => card.className),
			expanded: header.getAttribute("aria-expanded"),
			header: Array.from(header.querySelectorAll("span"), (span) => span.textContent),
			caret: header.querySelector<SVGElement>("svg:last-child")?.style.getPropertyValue("--cds-icon-rotate"),
			rows: Array.from(container.querySelectorAll("[data-context-card-row]"), (row) => row.textContent),
			prose: proseOf(container),
		});
		const collapsed =
		{
			cards: ["flex flex-col gap-xs p-[12px] rounded-lg shadow-[0_0_0_1px_var(--color-border)] max-w-[520px]"],
			expanded: "false",
			header: ["Context window", "41.2K / 200K (21%)"],
			caret: "",
			rows: [],
			prose: [],
		};
		expect(state()).toStrictEqual(collapsed);
		fireEvent.click(header);
		expect(state()).toStrictEqual(
			{
				...collapsed,
				expanded: "true",
				caret: "90deg",
				rows: ["Messages38K19.0%", "System prompt3.2K1.6%", "Free space158.8K79.4%"],
			},
		);
		fireEvent.click(
			await findByRole(
				"button",
				{
					name: /^Memory files/,
				},
			),
		);
		fireEvent.click(
			await findByRole(
				"button",
				{
					name: "memory/notes.md",
				},
			),
		);
		expect(open.mock.calls).toStrictEqual([
			[
				{
					path: memoryPath,
				},
			],
		]);
	});

	it.each([
		[
			"malformed",
			{
				model: 1,
			},
		],
		[
			"windowless",
			{
				...contextUsage,
				raw_max_tokens: 0,
			},
		],
	])("keeps a /context result with %s usage as prose", (_name, usage) =>
	{
		const container = renderRecords([contextRecord(usage)]);
		expect(
			{
				cards: container.querySelectorAll("[data-context-card]").length,
				prose: proseOf(container),
			},
		).toStrictEqual(
			{
				cards: 0,
				prose: ["Test context table"],
			},
		);
	});
});

describe("agent completion row placement", () =>
{
	const rows = (session: string, line: number) =>
	{
		const specimen = (rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === session && candidate.line === line,
		)!;
		return Array.from(
			renderRecords(specimen.records).querySelectorAll("[data-testid=transcript-row]"),
			(row) =>
				row.querySelector("[data-task-event-row]")?.textContent ??
				(row.querySelector(".user-message-bubble") === null
					? (row.querySelector("h3[data-find-omitted]")?.textContent.slice(0, 40) ?? "")
					: "user"),
		);
	};

	it("draws 79a0ad58:153's completion above its launch, as upstream does when no hand-back from the agent came first", () =>
	{
		expect(rows("79a0ad58", 153)).toStrictEqual([
			"user",
			"Committed local changes· took 20s",
			"Claude responded",
			"Claude responded: The commit is running ",
			"Claude responded: I committed the change",
		]);
	});

	it("keeps 5f402159:2172's completion where its notification arrived, after the agent's hand-back", () =>
	{
		expect(rows("5f402159", 2172)).toStrictEqual([
			"Claude responded: The crank change is co",
			"Committed crank sensitivity change· took 27s",
			"Claude responded: That notification only",
		]);
	});
});

describe("plain status marker gaps", () =>
{
	const styles = () => readFileSync(join(process.cwd(), "src", "styles", "globals.css"), "utf8");
	const statusRule = () =>
		/\/\* Assistant prose followed by a status[^*]*\*\/\s*([^{]+)\{\s*padding-bottom: calc\(var\(--chat-turn-gap\) - var\(--cds-pad-xs\)\);/
			.exec(styles())?.[1]
			?.trim() ?? "[data-missing-rule]";
	const rowIndex = (container: HTMLElement, element: Element) =>
		Array.from(container.querySelectorAll("[data-testid=transcript-row]")).indexOf(
			element.closest("[data-testid=transcript-row]")!,
		);

	// 5f402159:2267's "Kept model" prose is followed by its agents_killed "Claude Code notice", not the marker.
	it.each([
		["01d132c8", 1249, [0]],
		["5f402159", 2267, []],
		["5f402159", 2172, [0]],
	])(
		"leaves upstream's plain turn gap between %s:%i's prose and its plain marker, not a tool status's outset-reduced gap",
		(session, line, prose) =>
		{
			const specimen = (rowSpecimens as RowSpecimen[]).find(
				(candidate) => candidate.session === session && candidate.line === line,
			)!;
			const container = renderRecords(specimen.records);
			container.classList.add("transcript-text");
			const matched = (selector: string) =>
				Array.from(container.querySelectorAll(selector), (element) => rowIndex(container, element));
			expect(
				{
					marker: matched("[data-precedes-turn-status=marker].pb-\\[var\\(--chat-turn-gap\\)\\]"),
					status: matched(statusRule()),
					markerRule: styles().includes(`[data-precedes-turn-status="marker"]`),
				},
			).toStrictEqual(
				{
					marker: prose,
					status: [],
					markerRule: false,
				},
			);
		},
	);

	it.each([
		["5f402159", 2267, true],
		["5f402159", 2172, false],
	])(
		"draws %s:%i's task-event row 20px tall, the turn gap above the next prose or 5px above the span's actions",
		(session, line, footer) =>
		{
			const specimen = (rowSpecimens as RowSpecimen[]).find(
				(candidate) => candidate.session === session && candidate.line === line,
			)!;
			const row = renderRecords(specimen.records).querySelector("[data-task-event-row]")!;
			expect(
				{
					markerPadding: row
						.querySelector("[data-turn-status-marker]")
						?.classList.contains("py-[calc((var(--cds-h-control)_-_1lh)_/_2)]"),
					classes: row.className
						.split(" ")
						.filter((name) => name.startsWith("pb-") || name.includes(":pb-") || name.includes(":mt-")),
					footer: row.querySelector(":scope > [data-assistant-span-footer]") !== null,
				},
			).toStrictEqual(
				{
					markerPadding: false,
					classes: ["pb-[var(--chat-turn-gap)]", "[&>[data-assistant-span-footer]]:mt-[5px]"],
					footer,
				},
			);
		},
	);
});

describe("user bubble line box", () =>
{
	it("sets the bubble and the prompt paragraph on upstream's text-prose (14px/20px compact)", () =>
	{
		const specimen = (rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === "79a0ad58" && candidate.line === 91,
		)!;
		const bubble = renderRecords(specimen.records).querySelector(".user-message-bubble")!;
		expect(
			{
				bubble: bubble.classList.contains("text-prose") && !bubble.classList.contains("text-heading"),
				paragraph: bubble.querySelector("p")?.classList.contains("text-prose"),
			},
		).toStrictEqual(
			{
				bubble: true,
				paragraph: true,
			},
		);
	});
});

describe("user bubble markdown", () =>
{
	it("spaces the 75f9847c:129 ordered list as upstream: 5px below the paragraph (the block column's gap-1.25), items 6px apart, text 20px in with no item padding", () =>
	{
		const specimen = (rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === "75f9847c" && candidate.line === 129,
		)!;
		const bubble = renderRecords(specimen.records).querySelector(".user-message-bubble")!;
		const list = bubble.querySelector("ol")!;
		const classes = (element: Element, names: string[]) =>
			Object.fromEntries(names.map((name) => [name, element.classList.contains(name)]));
		expect(
			{
				list: classes(list, [
					"mt-[5px]",
					"flex",
					"flex-col",
					"gap-[6px]",
					"ps-5",
					"list-decimal",
					"ps-7",
					"mt-[7px]",
				]),
				itemPadding: list.className.includes("[&>li]:ps-"),
				columnGap:
				{
					inherit: list.parentElement?.classList.contains("gap-[inherit]"),
					column: list.parentElement?.parentElement?.classList.contains("gap-1.25"),
				},
			},
		).toStrictEqual(
			{
				list:
				{
					"mt-[5px]": false,
					flex: true,
					"flex-col": true,
					"gap-[6px]": true,
					"ps-5": true,
					"list-decimal": true,
					"ps-7": false,
					"mt-[7px]": false,
				},
				itemPadding: false,
				columnGap:
				{
					inherit: true,
					column: true,
				},
			},
		);
	});

	it("draws the 75f9847c:129 numbered prompt as upstream's paragraph and ordered list", () =>
	{
		const specimen = (rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === "75f9847c" && candidate.line === 129,
		)!;
		const bubble = renderRecords(specimen.records).querySelector(".user-message-bubble")!;
		const blocks = Array.from(bubble.querySelectorAll("p, ol, ul"), (block) => (
		{
			tag: block.tagName,
			text: block.tagName === "P" ? block.textContent : null,
			items: block.tagName === "P" ? null : Array.from(block.children, (item) => item.textContent),
		}));
		expect(blocks).toStrictEqual([
			{
				tag: "P",
				text: "Two more things for you to try:",
				items: null,
			},
			{
				tag: "OL",
				text: null,
				items: [
					"Find a discount code online and see if they work.",
					"Proceed to checkout to see if there's free shipping on one or the other. That would dramatically change the price.",
				],
			},
		]);
	});
});

describe("background task stopped row", () =>
{
	const specimen = () =>
		(rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === "5f402159" && candidate.line === 2267,
		)!;

	it('draws 5f402159:2267 at the end of the span as upstream, under the "Kept model" prose: a plain secondary row with no disclosure, the span\'s actions after it, then the bubble', () =>
	{
		const rows = Array.from(renderRecords(specimen().records).querySelectorAll("[data-testid=transcript-row]"));
		expect(
			rows.map((row) => (
			{
				status: row.querySelector("[data-turn-status]")?.textContent ?? null,
				secondary: Array.from(
					row.querySelectorAll("[data-turn-status-marker] > * > span > span"),
					(span) => span.classList.contains("text-secondary") && span.classList.contains("text-body"),
				),
				precedesStatus: row.querySelector(":scope > [data-precedes-turn-status]") !== null,
				footer: row.querySelector("[data-assistant-span-footer]") !== null,
				disclosures: row.querySelectorAll("[data-turn-status] [aria-expanded], [data-turn-status] svg").length,
				bubble: row.querySelector(".user-message-bubble") !== null,
				notice: row.querySelector("[data-hook-notice] button[aria-expanded]")?.textContent ?? null,
			})),
		).toStrictEqual([
			{
				status: null,
				secondary: [],
				precedesStatus: false,
				footer: false,
				disclosures: 0,
				bubble: false,
				notice: null,
			},
			// The away_summary recap, then the "Kept model" prose, then the agents_killed notice (bundle order).
			{
				status: null,
				secondary: [],
				precedesStatus: false,
				footer: false,
				disclosures: 0,
				bubble: false,
				notice: "Claude Code notice",
			},
			{
				status: null,
				secondary: [],
				precedesStatus: false,
				footer: false,
				disclosures: 0,
				bubble: false,
				notice: null,
			},
			{
				status: null,
				secondary: [],
				precedesStatus: false,
				footer: false,
				disclosures: 0,
				bubble: false,
				notice: "Claude Code notice",
			},
			{
				status: "Background task stopped· You are doing a behaviour-preserving refactor of a...",
				secondary: [true, true],
				precedesStatus: false,
				footer: true,
				disclosures: 0,
				bubble: false,
				notice: null,
			},
			{
				status: null,
				secondary: [],
				precedesStatus: false,
				footer: false,
				disclosures: 0,
				bubble: true,
				notice: null,
			},
		]);
	});
});

describe("agent completion row", () =>
{
	it("draws 5f402159:2172 inside the reply's span as upstream: a plain secondary row with no bubble or disclosure, the turn gap under the prose, the span's actions after the next prose", () =>
	{
		const specimen = (rowSpecimens as RowSpecimen[]).find(
			(candidate) => candidate.session === "5f402159" && candidate.line === 2172,
		)!;
		const rows = Array.from(renderRecords(specimen.records).querySelectorAll("[data-testid=transcript-row]"));
		expect(
			rows.map((row) => (
			{
				status: row.querySelector("[data-turn-status]")?.textContent ?? null,
				secondary: Array.from(row.querySelectorAll("[data-turn-status-marker] > * > span > span"), (span) =>
					span.classList.contains("text-secondary"),
				),
				precedesStatus: row.querySelector(":scope > [data-precedes-turn-status]") !== null,
				footer: row.querySelector("[data-assistant-span-footer]") !== null,
				disclosures: row.querySelectorAll("[data-turn-status] [aria-expanded], [data-turn-status] svg").length,
				bubble: row.querySelector(".user-message-bubble") !== null,
			})),
		).toStrictEqual([
			{
				status: null,
				secondary: [],
				precedesStatus: true,
				footer: false,
				disclosures: 0,
				bubble: false,
			},
			{
				status: "Committed crank sensitivity change· took 27s",
				secondary: [true, true],
				precedesStatus: false,
				footer: false,
				disclosures: 0,
				bubble: false,
			},
			{
				status: null,
				secondary: [],
				precedesStatus: false,
				footer: true,
				disclosures: 0,
				bubble: false,
			},
		]);
	});
});
