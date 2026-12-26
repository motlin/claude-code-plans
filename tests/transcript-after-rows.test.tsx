// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {resolve} from "node:path";

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {TranscriptAfterRows} from "../src/components/transcript-after-rows";
import {createTailActionsOutlet} from "../src/lib/tail-actions-outlet";
import {ruleDeclarations} from "./markdown-css";

afterEach(() =>
{
	cleanup();
	localStorage.clear();
});

const STICKY_TOP = "top-[calc(max(var(--epitaxy-top-fade-height,0px),var(--fade-top,0px))+5px)]";

const SHOWN_ACTIONS_RULE = "[[data-transcript-tail-turn]:has(>[data-transcript-last-row-controls]:not(:empty))+&]";
const chromeClass = `chat-column chat-list-column flex w-full flex-col gap-[var(--chat-turn-gap)] pt-[var(--chat-turn-gap)] ${SHOWN_ACTIONS_RULE}:pt-0 ${SHOWN_ACTIONS_RULE}:mt-xs empty:hidden epitaxy-tail-strip`;

const CONTINUES =
{
	"data-find-omitted": "",
	"data-transcript-continues-turn": "",
	role: "presentation",
};

function attributes(element: Element | null | undefined): Record<string, string> | null
{
	if (element === null || element === undefined) return null;
	return Object.fromEntries([...element.attributes].map((attribute) => [attribute.name, attribute.value]));
}

describe("TranscriptAfterRows", () =>
{
	it("renders nothing when every part is absent", () =>
	{
		const {container} = render(<TranscriptAfterRows />);
		expect(container.innerHTML).toBe("");
	});

	it("draws upstream's w8 parts in order with the sticky cards slot", () =>
	{
		const {container} = render(<TranscriptAfterRows cards={<p>card</p>} />);
		const block = container.firstElementChild;
		expect(
			{
				block: attributes(block),
				children: [...(block?.children ?? [])].map((child) => attributes(child)),
				column: [...(block?.children[1]?.children ?? [])].map((child, index) => [
					attributes(child),
					index === 0
						? child.innerHTML
						: [...child.children].map((part) => attributes(part)?.["data-transcript-tail-turn"]),
				]),
			},
		).toStrictEqual(
			{
				block:
				{
					"data-testid": "transcript-after-rows",
					class: "flow-root",
					style: "position: relative;",
				},
				children: [
					{
						"data-testid": "transcript-before-cards",
						"data-transcript-before-cards": "",
						...CONTINUES,
						class: "chat-column chat-list-column w-full empty:hidden",
					},
					{
						"data-transcript-tail": "",
						class: "epitaxy-tail-actions-shown flex flex-col [reading-flow:source-order]!",
					},
				],
				column: [
					[
						{
							"data-testid": "transcript-trailing-slot",
							"data-find-omitted": "",
							"data-transcript-cards": "",
							"data-transcript-continues-turn": "",
							role: "presentation",
							class: `chat-column chat-list-column w-full sticky epitaxy-transcript-cards ${STICKY_TOP} [container-type:scroll-state] before:absolute before:inset-0 before:-z-1 before:mt-[var(--cds-pad-md)] before:bg-[var(--epitaxy-transcript-surface,var(--color-surface-1))] [@container_scroll-state(stuck:top)]:before:mt-0`,
							style: "z-index: 1;",
						},
						"<p>card</p>",
					],
					[
						{
							class: "epitaxy-transcript-under-cards",
						},
						[""],
					],
				],
			},
		);
	});

	it("orders tool-card and question-card slots after the tail and styles the under-cards wrapper, as upstream's e8h5q", () =>
	{
		const css = readFileSync(resolve(__dirname, "..", "src", "styles", "globals.css"), "utf8").replace(/\s+/g, " ");
		expect(
			{
				order: ruleDeclarations(
					css,
					".epitaxy-transcript-cards:has(.epitaxy-tool-card-in-flow), .epitaxy-transcript-cards:has(.epitaxy-question-card)",
				),
				footer: ruleDeclarations(
					css,
					".epitaxy-transcript-cards:has(.epitaxy-approval-footer) + .epitaxy-transcript-under-cards",
				),
				overToolCard: ruleDeclarations(
					css,
					".epitaxy-transcript-cards:has(.epitaxy-tool-card-in-flow) + .epitaxy-transcript-under-cards",
				),
			},
		).toStrictEqual(
			{
				order:
				{
					"reading-order": "1",
					order: "9999",
				},
				footer:
				{
					isolation: "isolate",
				},
				overToolCard:
				{
					"--over-tool-card": "1",
				},
			},
		);
	});

	it("always draws the tail turn's slot and last-row actions outlet with the block", () =>
	{
		const outlet = createTailActionsOutlet();
		const {container, rerender} = render(
			<TranscriptAfterRows turnBox={<p>box</p>} actionsOutletRef={outlet.set} />,
		);
		const turn = container.querySelector("[data-transcript-tail-turn]");
		expect(
			{
				turn: attributes(turn),
				parts: [...(turn?.children ?? [])].map((child) => [attributes(child), child.innerHTML]),
				outlet: outlet.get() === turn?.children[1],
			},
		).toStrictEqual(
			{
				turn:
				{
					"data-transcript-tail-turn": "",
					class: "group/msg flex w-full flex-col gap-xs",
				},
				parts: [
					[
						{
							"data-testid": "transcript-tail-slot",
							"data-find-omitted": "",
							class: "chat-column chat-list-column w-full empty:hidden",
						},
						// Upstream's tail slot nests the turn box under [data-inline-approval-slot] > div.contents.
						'<div data-inline-approval-slot=""><div class="contents"><p>box</p></div></div>',
					],
					[
						{
							"data-testid": "transcript-tail-actions",
							"data-find-omitted": "",
							"data-transcript-last-row-controls": "",
							class: "chat-column chat-list-column w-full empty:hidden",
						},
						"",
					],
				],
				outlet: true,
			},
		);
		// Upstream's finished turn: no turn box, yet the tail turn stays mounted for the last row's actions, and its
		// slot keeps the approval-slot wrapper, so the slot is never :empty and gap-xs sits above the actions.
		rerender(<TranscriptAfterRows cards={<p>card</p>} actionsOutletRef={outlet.set} />);
		const finished = container.querySelector("[data-transcript-tail-turn]");
		expect([
			[...(finished?.children ?? [])].map((child) => [child.getAttribute("data-testid"), child.innerHTML]),
			outlet.get() === finished?.children[1],
		]).toStrictEqual([
			[
				["transcript-tail-slot", '<div data-inline-approval-slot=""><div class="contents"></div></div>'],
				["transcript-tail-actions", ""],
			],
			true,
		]);
	});

	it("draws the tail chrome whenever chrome is defined, with the pt-0 mt-xs rule under shown actions", () =>
	{
		const {container, rerender} = render(<TranscriptAfterRows turnBox={<p>box</p>} />);
		expect(container.querySelector("[data-testid=transcript-tail-chrome]")).toBeNull();
		rerender(<TranscriptAfterRows turnBox={<p>box</p>} chrome={null} />);
		const chrome = container.querySelector("[data-testid=transcript-tail-chrome]");
		expect(
			{
				chrome: attributes(chrome),
				previous: chrome?.previousElementSibling?.hasAttribute("data-transcript-tail-turn"),
			},
		).toStrictEqual(
			{
				chrome:
				{
					"data-testid": "transcript-tail-chrome",
					...CONTINUES,
					class: chromeClass,
				},
				previous: true,
			},
		);
	});

	it("draws upstream's Recap card above the working line until its recap is dismissed", () =>
	{
		const storageKey = "epitaxy.awayRecapDismissed:session-1";
		const afterRows = (recapAt: number) => (
			<TranscriptAfterRows
				chrome={<p>working line</p>}
				awayRecap={
				{
					sessionId: "session-1",
					recap: "Did X",
					recapAt,
				}}
			/>
		);
		const {container, getByRole, unmount} = render(afterRows(1000));
		const chrome = container.querySelector("[data-testid=transcript-tail-chrome]");
		const card = getByRole("status");
		const [header, body] = card.children;
		const dismiss = getByRole(
			"button",
			{
				name: "Dismiss recap",
			},
		);
		const shown =
		{
			chrome: [...(chrome?.children ?? [])].map((child) => child.tagName),
			card: [card.tagName, attributes(card)],
			header: [header?.tagName, attributes(header)],
			title: header?.firstElementChild?.outerHTML,
			dismissIsLast: header?.lastElementChild === dismiss,
			dismissClasses: ["-me-1.5", "text-secondary", "hover:bg-alpha-2"].filter((name) =>
				dismiss.classList.contains(name),
			),
			body: body?.outerHTML,
			// The press keeps focus where it was.
			mouseDownPrevented: !fireEvent.mouseDown(dismiss),
			stored: localStorage.getItem(storageKey),
		};
		fireEvent.click(dismiss);
		const dismissed = [chrome?.innerHTML, localStorage.getItem(storageKey)];
		unmount();
		const remounted = render(afterRows(1000));
		const afterRemount = remounted.queryByRole("status");
		remounted.rerender(afterRows(2000));
		expect(
			{
				shown,
				dismissed,
				afterRemount,
				newerRecap: remounted.getByRole("status").lastElementChild?.textContent,
			},
		).toStrictEqual(
			{
				shown:
				{
					chrome: ["SECTION", "P"],
					card: [
						"SECTION",
						{
							role: "status",
							class: "overflow-clip rounded-r7 border bg-surface-1 shadow-[0_1px_2px_color-mix(in_srgb,var(--cds-black)_3%,transparent)]",
						},
					],
					header: [
						"HEADER",
						{
							class: "flex items-center justify-between gap-2 border-b px-3 py-1.5",
						},
					],
					title: '<h3 class="text-caption font-medium text-secondary">Recap</h3>',
					dismissIsLast: true,
					dismissClasses: ["-me-1.5", "text-secondary", "hover:bg-alpha-2"],
					body: '<p dir="auto" class="break-words p-3 text-footnote italic text-secondary"><bdi>Did X</bdi></p>',
					mouseDownPrevented: true,
					stored: null,
				},
				dismissed: ["<p>working line</p>", "1000"],
				afterRemount: null,
				newerRecap: "Did X",
			},
		);
	});

	it("marks the tail with upstream's row overhang and under-prompt rules, and draws what follows the chrome", () =>
	{
		const {container, rerender} = render(
			<TranscriptAfterRows
				chrome={null}
				afterChrome={<p>after</p>}
				workingLineIsRow
				rowByCardUnderPrompt="now"
			/>,
		);
		const tail = container.querySelector("[data-transcript-tail]");
		const base = "epitaxy-tail-actions-shown flex flex-col [reading-flow:source-order]!";
		const shown =
		{
			tail: tail?.className,
			// After the tail turn: the chrome, then the after-tail part.
			under: [...(tail?.lastElementChild?.children ?? [])]
				.slice(1)
				.map((child) => [attributes(child), child.innerHTML]),
		};
		rerender(<TranscriptAfterRows chrome={null} rowByCardUnderPrompt="whileRowAway" />);
		const whileRowAway = container.querySelector("[data-transcript-tail]")?.className;
		rerender(<TranscriptAfterRows chrome={null} turnBoxUnderPrompt="now" />);
		const turnBoxNow = container.querySelector("[data-transcript-tail]")?.className;
		rerender(<TranscriptAfterRows chrome={null} turnBoxUnderPrompt="whileRowAway" />);
		expect(
			{
				shown,
				whileRowAway,
				turnBoxNow,
				turnBoxWhileRowAway: container.querySelector("[data-transcript-tail]")?.className,
			},
		).toStrictEqual(
			{
				shown:
				{
					tail: `${base} epitaxy-tail-row-overhang epitaxy-tail-under-prompt`,
					under: [
						[
							{
								"data-testid": "transcript-tail-chrome",
								...CONTINUES,
								class: chromeClass,
							},
							"",
						],
						[
							{
								"data-transcript-after-tail": "",
								...CONTINUES,
								class: "chat-column chat-list-column w-full empty:hidden",
							},
							"<p>after</p>",
						],
					],
				},
				whileRowAway: `${base} epitaxy-tail-under-prompt-while-row-away`,
				turnBoxNow: `${base} epitaxy-tail-turn-box-under-prompt`,
				turnBoxWhileRowAway: `${base} epitaxy-tail-turn-box-while-row-away`,
			},
		);
	});

	it("keeps Home and End inside the after-rows parts from reaching the feed", () =>
	{
		const onKeyDown = vi.fn<(key: string) => void>();
		const {getByText} = render(
			<div
				role="presentation"
				onKeyDown={(event) =>
				{
					onKeyDown(event.key);
				}}
			>
				<TranscriptAfterRows
					beforeCards={<button type="button">before</button>}
					cards={<button type="button">card</button>}
					chrome={<button type="button">chrome</button>}
				/>
			</div>,
		);
		for (const name of ["before", "card", "chrome"])
		{
			for (const key of ["Home", "End", "ArrowDown"])
				fireEvent.keyDown(
					getByText(name),
					{
						key,
					},
				);
		}
		expect(onKeyDown.mock.calls).toStrictEqual([["ArrowDown"], ["ArrowDown"], ["ArrowDown"]]);
	});
});

describe("createTailActionsOutlet", () =>
{
	it("notifies subscribers when the outlet element changes", () =>
	{
		const outlet = createTailActionsOutlet();
		const seen: Array<HTMLElement | null> = [];
		const unsubscribe = outlet.subscribe(() =>
		{
			seen.push(outlet.get());
		});
		const element = document.createElement("div");
		outlet.set(element);
		outlet.set(element);
		outlet.set(null);
		unsubscribe();
		outlet.set(element);
		expect(seen).toStrictEqual([element, null]);
	});
});
