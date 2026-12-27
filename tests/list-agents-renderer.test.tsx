// @vitest-environment jsdom

import {readFileSync} from "node:fs";

import {cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {AgentNameContext} from "../src/components/agent-name-context";
import {FallbackRenderer} from "../src/components/tool-renderers/fallback-renderer";
import {ListAgentsRenderer} from "../src/components/tool-renderers/list-agents-renderer";
import type {ClientToolCall} from "../src/components/tool-renderers/types";
import {parseCssRules} from "./helpers/css-rules";

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
	getHighlighterSync: () => null,
	getHighlighterVersion: () => 0,
	subscribeHighlighter: () => () =>
	{
	},
}));

afterEach(cleanup);

const LISTING = [
	"Subagents (1):\n  fake-id-1  ·  general-purpose  ·  completed",
	"Teammates (1):\n  fake-mate  ·  failed",
	"Peer sessions (3):\n  fake-peer [session_fake1]  ·  interactive  ·  waiting\n  (fake note)",
].join("\n\n");

function call(extra: Partial<ClientToolCall>): ClientToolCall
{
	return {
		id: "t1",
		name: "ListAgents",
		param: "",
		sourceUuid: "u1",
		input: {},
		...extra,
	};
}

const nameOf = (id: string) => (id === "fake-id-1" ? "Fake description" : null);

function draw(result: string, verbose = false): HTMLElement
{
	return render(
		<AgentNameContext.Provider value={nameOf}>
			<ListAgentsRenderer
				toolCall={call(
					{
						result,
					},
				)}
				verbose={verbose}
			/>
		</AgentNameContext.Provider>,
	).container;
}

const texts = (container: HTMLElement, selector: string) =>
	[...container.querySelectorAll(selector)].map((element) => element.textContent);

const NOTE = "text-footnote text-secondary whitespace-pre-wrap break-words";

describe("ListAgentsRenderer (upstream Ci / CC)", () =>
{
	it("draws one Agents table with a heading row per section and its notes below", () =>
	{
		const container = draw(LISTING);
		const cell = "cds-table-cell h-auto truncate align-top @md:align-middle";
		const head = "h-control truncate px-md text-footnote font-medium text-secondary";
		const table = container.querySelector("table");
		const waiting = container.querySelector('[data-tone="warning"]');
		expect(
			{
				region: container.querySelector('[role="group"]')?.getAttribute("aria-label"),
				table: [table?.getAttribute("aria-label"), table?.parentElement?.className, table?.className],
				heads: [...container.querySelectorAll("thead th")].map((th) => [th.textContent, th.className]),
				headAlignment: parseCssRules(readFileSync("src/styles/globals.css", "utf8")).filter(
					(rule) => rule.selector.startsWith(".cds-table-head") && "text-align" in rule.declarations,
				),
				headings: [...container.querySelectorAll('th[scope="rowgroup"]')].map((th) => [
					th.textContent,
					th.className,
					th.getAttribute("colspan"),
				]),
				bodies: container.querySelectorAll("tbody.cds-table-body.cds-table-lines").length,
				rows: [...container.querySelectorAll("tr.cds-table-row")].map((row) =>
					[...row.children].map((td) => [td.className, td.getAttribute("title"), td.textContent]),
				),
				secondLine: container.querySelector("td > div")?.className,
				tones: [...container.querySelectorAll("[data-tone]")].map((element) => [
					element.getAttribute("data-tone"),
					element.className,
					element.querySelectorAll("svg").length,
				]),
				waiting: waiting?.lastElementChild?.outerHTML,
				notes: [...container.querySelectorAll("p")].map((p) => [p.className, p.textContent]),
			},
		).toStrictEqual(
			{
				region: "Tool output",
				table: [
					"Agents",
					"@container",
					"w-full border-separate border-spacing-0 whitespace-nowrap font-sans text-body font-normal text-primary table-fixed",
				],
				heads: [
					["Name", head],
					["Status", `${head} w-48`],
					["Type", `${head} w-36 hidden @md:table-cell`],
				],
				headAlignment: [
					{
						selector: ".cds-table-head",
						atRules: ["@layer components"],
						declarations:
						{
							"text-align": "left",
						},
					},
					{
						selector: ".cds-table-head:where(:dir(rtl))",
						atRules: ["@layer components"],
						declarations:
						{
							"text-align": "right",
						},
					},
				],
				headings: [
					["Subagents 1", `${head} text-start`, "2"],
					["Teammates 1", `${head} text-start`, "2"],
					["Other sessions 3", `${head} text-start`, "2"],
				],
				bodies: 3,
				rows: [
					[
						[cell, "Fake description", "Fake descriptiongeneral-purpose"],
						[cell, null, "completed"],
						[`${cell} hidden @md:table-cell`, "general-purpose", "general-purpose"],
					],
					[
						[cell, "fake-mate", "fake-mate"],
						[cell, null, "failed"],
						[`${cell} hidden @md:table-cell`, null, ""],
					],
					[
						[cell, "fake-peer", "fake-peerinteractive"],
						[cell, null, "waiting"],
						[`${cell} hidden @md:table-cell`, "interactive", "interactive"],
					],
				],
				secondLine: "whitespace-normal break-words text-footnote text-secondary @md:hidden",
				tones: [
					["danger", "flex min-w-0 items-center gap-xs text-danger", 1],
					["warning", "flex min-w-0 items-center gap-xs text-warning", 1],
				],
				waiting: '<span class="block overflow-hidden text-ellipsis" title="waiting">waiting</span>',
				notes: [[`${NOTE} px-md`, "(fake note)"]],
			},
		);
	});

	it("leaves out a column no row fills, and the table when nothing has a section", () =>
	{
		const untyped = draw("Subagents (1):\n  fake-a  ·  idle");
		const notesOnly = draw("(fake note)\n\nNo reachable agents (fake detail).");
		expect(
			{
				untypedHeads: texts(untyped, "thead th"),
				untypedCells: [...untyped.querySelectorAll("td")].map((td) => td.className),
				tables: notesOnly.querySelectorAll("table").length,
				notes: [...notesOnly.querySelectorAll("p")].map((p) => [p.className, p.textContent]),
			},
		).toStrictEqual(
			{
				untypedHeads: ["Name", "Status"],
				untypedCells: ["cds-table-cell h-auto truncate", "cds-table-cell h-auto truncate"],
				tables: 0,
				notes: [
					[NOTE, "(fake note)"],
					[NOTE, "No reachable agents."],
				],
			},
		);
	});

	it("adds the raw output below the table in the verbose view", () =>
	{
		const rawOutput = (container: HTMLElement) =>
			[...container.querySelectorAll('[data-cds="Separator"] + div')].map((section) =>
				[...section.children].map((child) => child.textContent),
			);
		expect([rawOutput(draw(LISTING)), rawOutput(draw(LISTING, true))]).toStrictEqual([[], [["Output", LISTING]]]);
	});

	it.each([
		[
			"an error",
			{
				result: LISTING,
				isError: true,
			},
		],
		["a running call", {}],
		[
			"unreadable output",
			{
				result: "Subagents (1):\nfake-a",
			},
		],
	])("draws %s as the generic body", (_label, extra) =>
	{
		const toolCall = call(extra);
		const expected = render(<FallbackRenderer toolCall={toolCall} />).container.innerHTML;
		expect(render(<ListAgentsRenderer toolCall={toolCall} />).container.innerHTML).toBe(expected);
	});
});
