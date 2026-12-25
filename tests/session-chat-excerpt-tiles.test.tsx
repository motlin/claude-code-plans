// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {FileRefsProvider} from "../src/components/file-refs-context";
import {PendingPromptBody} from "../src/components/message-excerpt-tiles";
import {SessionChat} from "../src/components/session-chat";
import {ToastProvider} from "../src/components/toast";
import type {FileRef} from "../src/lib/file-refs";
import {processTranscript} from "../src/lib/transcript";
import {LIVE_PROMPT, LONG_BODY} from "./diff-annotation-fixtures";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";
import {brText} from "./helpers/br-text";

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

function renderRecords(records: unknown[]): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records);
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

function prompt(content: unknown): unknown
{
	return {
		type: "user",
		uuid: "user-plain-1",
		message:
		{
			role: "user",
			content,
		},
	};
}

const UPSTREAM_EXAMPLE =
	"<!-- attach -->\n> Even so, they’re ful\n\n<!-- attach -->\n> Hermit crabs\n\n<!-- attach -->\n> Tide pools form in rocky hollo\n\n[upstream-sync test] In one sentence, what is a tide pool?";

describe("SessionChat user bubble Excerpt tiles", () =>
{
	it("renders upstream's attach blocks as Excerpt tiles before a bubble holding only the prompt", () =>
	{
		const container = renderRecords([prompt(UPSTREAM_EXAMPLE)]);
		const row = container.querySelector("[data-cds=MessageAttachments]");
		const bubble = container.querySelector(".user-message-bubble");

		expect(
			{
				fit: row?.getAttribute("data-fit"),
				className: row?.className,
				beforeBubble:
					row !== null && bubble !== null
						? (row.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
						: false,
				tiles: Array.from(row?.querySelectorAll("[data-cds=MessageAttachmentsQuote]") ?? []).map((tile) => (
				{
					className: tile.className,
					quote: tile.querySelector("blockquote")?.textContent,
					badge: tile.querySelector("[data-cds=Badge]")?.textContent,
					remove: tile.querySelector("[data-cds-attachment-remove]") !== null,
				})),
				bubble: bubble?.textContent,
			},
		).toStrictEqual(
			{
				fit: "natural",
				className: "flex w-full flex-wrap justify-end gap-xs items-end empty:hidden",
				beforeBubble: true,
				tiles: ["Even so, they’re ful", "Hermit crabs", "Tide pools form in rocky hollo"].map((quote) => (
				{
					className:
						"group/tile relative isolate size-[7.5rem] shrink-0 rounded-card outline-none focus-visible:shadow-focus self-end select-text",
					quote,
					badge: "Excerpt",
					remove: false,
				})),
				bubble: "[upstream-sync test] In one sentence, what is a tide pool?",
			},
		);
	});

	it("parses attach blocks in a text content block too and omits the bubble when nothing follows", () =>
	{
		const container = renderRecords([
			prompt([
				{
					type: "text",
					text: "<!-- attach -->\n> Hermit crabs",
				},
			]),
		]);

		expect(
			{
				quotes: Array.from(container.querySelectorAll("[data-cds=MessageAttachmentsQuote] blockquote")).map(
					(quote) => quote.textContent,
				),
				bubble: container.querySelector(".user-message-bubble"),
			},
		).toStrictEqual(
			{
				quotes: ["Hermit crabs"],
				bubble: null,
			},
		);
	});
});

const REPLY_QUOTE_CLASS =
	"cds-attachment-passage min-w-0 border-s-2 border-strong ps-sm text-body text-muted-as-secondary whitespace-pre-wrap [overflow-wrap:anywhere]";

function bubbleParts(container: HTMLElement)
{
	return Array.from(container.querySelectorAll(".user-message-bubble blockquote, .user-message-bubble p")).map(
		(node) =>
			node.tagName === "BLOCKQUOTE"
				?
					{
						quote: node.textContent,
						className: node.className,
						findOmitted: node.getAttribute("data-find-omitted"),
						replyBlock: node.getAttribute("data-reply-quote-block"),
						dir: node.getAttribute("dir"),
					}
				:
					{
						text: node.textContent,
					},
	);
}

describe("SessionChat user bubble reply quotes", () =>
{
	it("draws upstream's reply lead as a quote above the body and hides the marker", () =>
	{
		const container = renderRecords([prompt("<!-- reply -->\n> a\n> b\n\nhello")]);

		expect(
			{
				parts: bubbleParts(container),
				bubble: container.querySelector(".user-message-bubble")?.textContent,
			},
		).toStrictEqual(
			{
				parts: [
					{
						quote: "a\nb",
						className: REPLY_QUOTE_CLASS,
						findOmitted: "",
						replyBlock: "",
						dir: "auto",
					},
					{
						text: "hello",
					},
				],
				bubble: "a\nbhello",
			},
		);
	});

	it("draws a numbered lead's later blocks as quotes between their bodies, with attach blocks as tiles", () =>
	{
		const container = renderRecords([
			prompt([
				{
					type: "text",
					text: "<!-- reply 2 -->\n> q1\n\nc1\n\n<!-- reply -->\n> q2\n\nc2\n\n\n<!-- attach -->\n> crab\n\nprompt &lt;!-- reply -->",
				},
			]),
		]);

		expect(
			{
				parts: bubbleParts(container).map((part) => ("quote" in part ? part.quote : part.text)),
				tiles: Array.from(container.querySelectorAll("[data-cds=MessageAttachmentsQuote] blockquote")).map(
					(quote) => quote.textContent,
				),
			},
		).toStrictEqual(
			{
				parts: ["q1", "c1", "q2", "c2", "prompt &lt;!-- reply -->"],
				tiles: ["crab"],
			},
		);
	});

	it("folds the whole bubble once, sent or still sending, with the leading quote inside the fold", () =>
	{
		vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
		const folds = (container: HTMLElement) =>
		{
			const bubble = container.querySelector(".user-message-bubble");
			return {
				folds: Array.from(bubble?.querySelectorAll(".cds-message-foldable") ?? [], (fold) => (
				{
					className: fold.className,
					cutsQuotes: fold.hasAttribute("data-cds-folded"),
					children: Array.from(fold.children, (child) => (
					{
						cds: child.getAttribute("data-cds"),
						className: child.className,
						parts: Array.from(child.querySelectorAll("blockquote, p"), (part) => part.textContent),
					})),
				})),
				toggles: Array.from(bubble?.querySelectorAll("button") ?? [], (button) => button.textContent),
			};
		};
		const FOLDED = "cds-message-foldable cds-message-folded overflow-hidden";
		const quotes = (text: string) => (
		{
			cds: "UserMessageQuotes",
			className: "flex flex-col gap-1.25 cds-message-quotes",
			parts: [text],
		});
		const body = (className: string, parts: string[]) => (
		{
			cds: null,
			className,
			parts,
		});
		const cases = [
			{
				content: "<!-- reply -->\n> q1\n\na long body",
				fold:
				{
					className: `ground-next flex flex-col gap-1.25 ${FOLDED}`,
					cutsQuotes: true,
					children: [quotes("q1"), body("cds-user-message-body", ["a long body"])],
				},
			},
			{
				content: "<!-- reply 2 -->\n> q1\n\nc1\n\n<!-- reply -->\n> q2\n\nc2",
				fold:
				{
					className: `ground-next flex flex-col gap-1.25 ${FOLDED}`,
					cutsQuotes: true,
					children: [quotes("q1"), body("cds-user-message-body", ["c1", "q2", "c2"])],
				},
			},
			{
				content: "<!-- reply -->\n> q1",
				fold:
				{
					className: `ground-next flex flex-col gap-1.25 ${FOLDED}`,
					cutsQuotes: false,
					children: [quotes("q1"), body("cds-user-message-body hidden", [])],
				},
			},
		];

		expect(
			cases.map(({content}) => [
				folds(renderRecords([prompt(content)])),
				folds(render(<PendingPromptBody prompt={content} pending />).container),
			]),
		).toStrictEqual(
			cases.map(({fold}) =>
			{
				const row =
				{
					folds: [fold],
					toggles: ["Show more"],
				};
				return [row, row];
			}),
		);
	});

	it("folds a prompt's separate text blocks together", () =>
	{
		vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
		const container = renderRecords([
			prompt(
				["first", "second"].map((text) => (
				{
					type: "text",
					text,
				})),
			),
		]);

		expect(
			Array.from(container.querySelectorAll(".cds-message-foldable"), (fold) =>
				Array.from(fold.querySelectorAll("p"), (part) => part.textContent),
			),
		).toStrictEqual([["first", "second"]]);
	});
});

function tileSummary(tile: Element)
{
	const badge = tile.querySelector("[data-cds=Badge]");
	const hintId = badge?.getAttribute("aria-describedby")?.split(" ")[0];
	const hint = hintId === undefined ? null : tile.ownerDocument.getElementById(hintId);
	return {
		tabIndex: tile.getAttribute("tabindex"),
		name: tile.querySelector(".sr-only")?.textContent,
		quote: tile.querySelector("blockquote")?.textContent,
		quoteClass: tile.querySelector("blockquote")?.className,
		badge:
		{
			role: badge?.getAttribute("role") ?? null,
			label: badge?.getAttribute("aria-label") ?? null,
			tabIndex: badge?.getAttribute("tabindex") ?? null,
			text: badge?.textContent,
			className: badge?.className,
			textClass: badge?.firstElementChild?.className ?? null,
		},
		hint:
			hint === null
				? null
				:
					{
						text: hint.textContent,
						hidden: hint.hidden,
					},
	};
}

/** Upstream's xs Badge in an xs Card, with its outline-badge paint: 9px radius, 1px badge-line border, transparent fill, 5px pad, 14px leading. */
const TILE_BADGE_CLASS =
	"inline-flex h-control-nested min-w-0 max-w-full shrink-0 items-center gap-1 self-start whitespace-nowrap rounded-badge-outline border border-solid border-badge-line bg-transparent px-[calc(var(--cds-pad-sm)-1px)] align-middle font-sans text-caption font-medium font-badge leading-[round(1.25em,1px)] text-secondary";
const HINTED_TILE_BADGE_CLASS = `${TILE_BADGE_CLASS} pointer-events-auto outline-none focus-visible:shadow-focus pointer-coarse:pointer-events-none`;
const BADGE_TEXT_CLASS = "min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap";

const QUOTE_CLASS =
	"min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-caption font-normal leading-tight text-secondary line-clamp-5";

describe("SessionChat user row diff comment tiles", () =>
{
	it("renders upstream's sent diff comments as Comment on {where} quote tiles and keeps only the prompt in the bubble", () =>
	{
		const container = renderRecords([prompt(LIVE_PROMPT)]);
		const row = container.querySelector("[data-cds=MessageAttachments]");
		const bubble = container.querySelector(".user-message-bubble");
		const comment = (name: string, quote: string, where: string) => (
		{
			tabIndex: "-1",
			name,
			quote,
			quoteClass: QUOTE_CLASS,
			badge:
			{
				role: "img",
				label: "Comment",
				tabIndex: "0",
				text: "Comment",
				className: HINTED_TILE_BADGE_CLASS,
				textClass: BADGE_TEXT_CLASS,
			},
			hint:
			{
				text: where,
				hidden: true,
			},
		});

		expect(
			{
				findOmitted: row?.getAttribute("data-find-omitted"),
				tiles: Array.from(row?.querySelectorAll("[data-cds=MessageAttachmentsQuote]") ?? []).map(tileSummary),
				missingCardClasses: [
					"rounded-card-xs",
					"[--ring-inner:var(--sb-field-hairline)]",
					"[--ring-outer:0px]",
				].filter(
					(name) => row?.querySelector("[data-cds=Card][data-size=xs]")?.classList.contains(name) !== true,
				),
				bubbleHasComments: bubble?.textContent.includes("In `"),
				bubbleText: brText(bubble),
			},
		).toStrictEqual(
			{
				findOmitted: "",
				tiles: [
					comment("Comment on demo.ts:3", "Rename this constant to something clearer", "demo.ts:3"),
					comment("Comment on demo.ts:5-7 (before changes)", LONG_BODY, "demo.ts:5-7 (before changes)"),
					comment(
						"Comment on component-file-name.tsx:120",
						'<div className="x" />',
						"component-file-name.tsx:120",
					),
				],
				missingCardClasses: [],
				bubbleHasComments: false,
				bubbleText:
					"[upstream-sync test] Reply with only the word ok. Do nothing else: no tools, no files, no commands.\n\nThanks",
			},
		);
	});

	it("renders only the tiles row, with no bubble, for a prompt of comments alone", () =>
	{
		const container = renderRecords([prompt("In `a/b.ts` at line 4:\n```ts\nx();\n```\nWhy?")]);

		expect(
			{
				names: Array.from(container.querySelectorAll("[data-cds=MessageAttachmentsQuote] .sr-only")).map(
					(name) => name.textContent,
				),
				bubble: container.querySelector(".user-message-bubble"),
			},
		).toStrictEqual(
			{
				names: ["Comment on b.ts:4"],
				bubble: null,
			},
		);
	});

	it("puts excerpt tiles before comment tiles in one row", () =>
	{
		const container = renderRecords([
			prompt("<!-- attach -->\n> Hermit crabs\n\nIn `a.ts` at line 1:\n```\nx\n```\nFix\n\n\nGo"),
		]);

		expect(
			Array.from(container.querySelectorAll("[data-cds=MessageAttachments]")).map((row) =>
				Array.from(row.querySelectorAll("[data-cds=MessageAttachmentsQuote] .sr-only")).map(
					(name) => name.textContent,
				),
			),
		).toStrictEqual([["Hermit crabs", "Comment on a.ts:1"]]);
	});

	it("shows the comment's where in a tooltip when its badge takes keyboard focus", async () =>
	{
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(callback, 0));
		renderRecords([prompt(LIVE_PROMPT)]);
		const [badge] = screen.getAllByRole(
			"img",
			{
				name: "Comment",
			},
		);
		if (badge === undefined) throw new Error("no badge");
		await act(async () =>
		{
			badge.focus();
			await Promise.resolve();
		});

		expect(screen.getByRole("tooltip").textContent).toBe("demo.ts:3");
	});
});

describe("SessionChat excerpt quote tile shell", () =>
{
	it("names an unlabelled excerpt by its first line and collapses its text to 240 graphemes", () =>
	{
		const text = `${"a".repeat(100)}\n${"b".repeat(100)}\n${"c".repeat(100)}`;
		const container = renderRecords([
			prompt(
				`<!-- attach -->\n${text
					.split("\n")
					.map((line) => `> ${line}`)
					.join("\n")}`,
			),
		]);
		const [tile] = Array.from(container.querySelectorAll("[data-cds=MessageAttachmentsQuote]"));
		if (tile === undefined) throw new Error("no tile");

		expect(tileSummary(tile)).toStrictEqual(
			{
				tabIndex: "-1",
				name: `${"a".repeat(59)}…`,
				quote: `${"a".repeat(100)} ${"b".repeat(100)} ${"c".repeat(37)}…`,
				quoteClass: QUOTE_CLASS,
				badge:
				{
					role: null,
					label: null,
					tabIndex: null,
					text: "Excerpt",
					className: TILE_BADGE_CLASS,
					textClass: null,
				},
				hint: null,
			},
		);
	});

	it("labels a labelled excerpt by its label, keeps the Excerpt badge and hints the label", () =>
	{
		const container = renderRecords([prompt("<!-- attach: Terminal -->\n> npm test")]);
		const [tile] = Array.from(container.querySelectorAll("[data-cds=MessageAttachmentsQuote]"));
		if (tile === undefined) throw new Error("no tile");

		expect(tileSummary(tile)).toStrictEqual(
			{
				tabIndex: "-1",
				name: "Terminal",
				quote: "npm test",
				quoteClass: QUOTE_CLASS,
				badge:
				{
					role: "img",
					label: "Excerpt",
					tabIndex: "0",
					text: "Excerpt",
					className: HINTED_TILE_BADGE_CLASS,
					textClass: BADGE_TEXT_CLASS,
				},
				hint:
				{
					text: "Terminal",
					hidden: true,
				},
			},
		);
	});
});

const FILE_OUTLINE = "M5.5.5h27a5 5 0 0 1 5 5v37a5 5 0 0 1-5 5h-27a5 5 0 0 1-5-5v-37a5 5 0 0 1 5-5Z";
const FOLDER_OUTLINE =
	"M5.5 8.5h7.1c1.2 0 1.9.5 2.6 1.4l.9 1.2c.7.9 1.4 1.4 2.6 1.4h13.8a5 5 0 0 1 5 5v17a5 5 0 0 1-5 5h-27a5 5 0 0 1-5-5v-21a5 5 0 0 1 5-5Z";
const TEXT_SKETCH = "M6 7h26v2H6zM6 12h21v2H6zM6 17h25v2H6zM6 22h16v2H6zM6 27h23v2H6z";
const CODE_SKETCH = "M6 7h13v2H6zM10 12h17v2H10zM10 17h11v2H10zM14 22h14v2H14zM14 27h9v2H14z";

function fileTiles(container: HTMLElement)
{
	return Array.from(
		container.querySelectorAll(
			"[data-cds=MessageAttachments] > [data-cds=MessageAttachmentsFile][data-variant=compact]",
		),
		(tile) =>
		{
			const badge = tile.querySelector("[data-cds=Badge]");
			return {
				spoken: Array.from(tile.querySelectorAll(".sr-only"), (name) => name.textContent),
				drawn: tile.querySelector("[data-file-tile-name]")?.textContent,
				badge: badge?.textContent ?? null,
				badgeHidden: badge?.className.includes("[&>span]:opacity-0") ?? null,
				line2: tile.querySelector("[data-file-tile-caption]")?.textContent,
				paths: Array.from(tile.querySelectorAll("path"), (path) => path.getAttribute("d")),
				buttons: tile.querySelectorAll("[role=button]").length,
			};
		},
	);
}

describe("sent file tiles", () =>
{
	const FILES_PROMPT = '@"src/lib/deep/alice.ts" @"docs/" @"README"\nhi';

	it("draws the files a prompt starts with as tiles above the bubble, sent or still sending", () =>
	{
		const tiles = [
			{
				spoken: ["src/lib/deep/alice.ts"],
				drawn: "alice",
				badge: "TS",
				badgeHidden: false,
				line2: "src/lib/deep",
				paths: [FILE_OUTLINE, CODE_SKETCH],
				buttons: 0,
			},
			{
				spoken: ["docs/"],
				drawn: "docs",
				badge: "Folder",
				badgeHidden: true,
				line2: "Folder",
				paths: [FOLDER_OUTLINE],
				buttons: 0,
			},
			{
				spoken: ["README"],
				drawn: "README",
				badge: null,
				badgeHidden: null,
				line2: "File",
				paths: [FILE_OUTLINE, TEXT_SKETCH],
				buttons: 0,
			},
		];
		const describeRow = (container: HTMLElement) =>
		{
			const row = container.querySelector("[data-cds=MessageAttachments]");
			const bubble = container.querySelector(".user-message-bubble");
			return {
				rows: container.querySelectorAll("[data-cds=MessageAttachments]").length,
				tiles: fileTiles(container),
				pulses: row?.classList.contains("animate-pulse"),
				beforeBubble:
					row !== null && bubble !== null
						? (row.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
						: false,
				bubble: bubble?.textContent,
			};
		};

		expect(
			[
				renderRecords([prompt(FILES_PROMPT)]),
				render(<PendingPromptBody prompt={FILES_PROMPT} pending />).container,
			].map(describeRow),
		).toStrictEqual(
			[false, true].map((pulses) => (
			{
				rows: 1,
				tiles,
				pulses,
				beforeBubble: true,
				bubble: "hi",
			})),
		);
	});

	it("puts files before excerpts, and draws no bubble when no text is left", () =>
	{
		const files = '<!-- attach -->\n> Hermit crabs\n\n@"a.ts"';
		const row =
		{
			kinds: ["MessageAttachmentsFile", "MessageAttachmentsQuote"],
			bubble: null,
		};

		expect(
			[
				renderRecords([prompt(files)]),
				render(<PendingPromptBody prompt={files} pending={false} />).container,
			].map((container) => (
			{
				kinds: Array.from(container.querySelector("[data-cds=MessageAttachments]")?.children ?? [], (tile) =>
					tile.getAttribute("data-cds"),
				),
				bubble: container.querySelector(".user-message-bubble"),
			})),
		).toStrictEqual([row, row]);
	});

	it("labels a file by its path from the session root or home, and an uploaded one by its name", () =>
	{
		const paths = [
			"/tmp/alice/one/two/three/four/a.test.ts",
			"/Users/alice/notes/data.parquet",
			"/Users/alice/.cache/claude-code-plans/attachments/upload.pdf",
			"b.zzz",
			"c.unknown",
			"src/lib/",
		];
		const refs =
		{
			sessionId: "test-session",
			cwd: "/tmp/alice",
			sessionPaths: [],
			open: vi.fn<() => void>(),
		};
		const {container} = render(
			<QueryClientProvider client={new QueryClient()}>
				<FileRefsProvider value={refs}>
					<PendingPromptBody prompt={paths.map((path) => `@"${path}"`).join(" ")} pending={false} />
				</FileRefsProvider>
			</QueryClientProvider>,
		);

		expect(
			fileTiles(container).map(({spoken, drawn, badge, badgeHidden, line2, paths: [, sketch]}) => [
				spoken,
				drawn,
				badge,
				badgeHidden,
				line2,
				sketch,
			]),
		).toStrictEqual([
			[["one/two/three/four/a.test.ts"], "a.test.ts", "TS", false, "…/three/four", CODE_SKETCH],
			[
				["~/notes/data.parquet"],
				"data.parquet",
				"PARQUET",
				true,
				"~/notes",
				"M6 7h26v5H6zM6 17h26v1H6zM6 22h26v1H6zM6 27h26v1H6zM6 7h1v21H6zM15 7h1v21h-1zM23 7h1v21h-1zM31 7h1v21h-1z",
			],
			[
				["upload.pdf", "~/.cache/claude-code-plans/attachments/upload.pdf"],
				"upload",
				"PDF",
				false,
				"File",
				"M6 7h15v3H6zM6 14h26v2H6zM6 19h26v2H6zM6 24h17v2H6z",
			],
			[["b.zzz"], "b", "ZZZ", false, "File", undefined],
			[["c.unknown"], "c.unknown", "UNKNOWN", true, "File", TEXT_SKETCH],
			[["src/lib/"], "lib", "Folder", true, "src", undefined],
		]);
	});

	it("opens a file tile in the Files pane, or with its default app on a ⌘-click inside the cwd, even when it is gone, but no folder", async () =>
	{
		const GONE = "/tmp/alice/src/gone.ts";
		const requests: unknown[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init: RequestInit) =>
			{
				const body = JSON.parse(String(init.body)) as
				{
					path?: string;
					paths?: string[];
				};
				if (url === "/api/file-refs")
					return Promise.resolve(
						Response.json(
							{
								statuses: Object.fromEntries(
									(body.paths ?? []).map((path) => [path, path === GONE ? "missing" : "exists"]),
								),
							},
						),
					);
				requests.push([url, body]);
				if (body.path === GONE)
					return Promise.resolve(
						Response.json(
							{
								error: "File not found",
							},
							{
								status: 404,
							},
						),
					);
				return Promise.resolve(
					Response.json(
						{
							ok: true,
						},
					),
				);
			}),
		);
		const open = vi.fn<(ref: FileRef) => void>();
		const refs =
		{
			sessionId: "test-session",
			cwd: "/tmp/alice",
			sessionPaths: [],
			open,
		};
		const {container} = render(
			<QueryClientProvider client={new QueryClient()}>
				<ToastProvider>
					<FileRefsProvider value={refs}>
						<PendingPromptBody
							prompt={'@"src/a.ts" @"/tmp/bob/b.ts" @"src/gone.ts" @"docs/"'}
							pending={false}
						/>
					</FileRefsProvider>
				</ToastProvider>
			</QueryClientProvider>,
		);
		const links = Array.from(container.querySelectorAll<HTMLElement>("[data-cds=CardLink]"));
		const [inside, outside, gone] = links;
		if (inside === undefined || outside === undefined || gone === undefined)
			throw new Error("no CardLink on the file tiles");

		expect(
			{
				links: links.map((link) => (
				{
					role: link.getAttribute("role"),
					tabIndex: link.tabIndex,
					name: link.querySelector(".sr-only")?.textContent,
					describedBy: document.getElementById(link.getAttribute("aria-describedby") ?? "")?.textContent,
				})),
				hoverFills: Array.from(container.querySelectorAll(".cds-card-fill"), (fill) =>
					fill.classList.contains("group-hover/card:bg-fill-card-hover"),
				),
			},
		).toStrictEqual(
			{
				links: [
					{
						role: "button",
						tabIndex: 0,
						name: "src/a.ts",
						describedBy: "TS",
					},
					{
						role: "button",
						tabIndex: 0,
						name: "/tmp/bob/b.ts",
						describedBy: "TS",
					},
					{
						role: "button",
						tabIndex: 0,
						name: "src/gone.ts",
						describedBy: "TS",
					},
				],
				hoverFills: [true, true, true, false],
			},
		);

		const metaKey =
		{
			metaKey: true,
		};
		const press = (key: string) => () =>
			fireEvent.keyDown(
				inside,
				{
					key,
				},
			);
		const outcomes: unknown[] = [];
		for (const activate of [
			() => fireEvent.click(inside),
			() => fireEvent.click(inside, metaKey),
			() => fireEvent.click(outside, metaKey),
			press("Enter"),
			press(" "),
			() => fireEvent.click(gone),
			() => fireEvent.click(gone, metaKey),
		])
		{
			open.mockClear();
			requests.length = 0;
			activate();
			await waitFor(() =>
			{
				expect(open.mock.calls.length + requests.length).toBe(1);
			});
			outcomes.push(
				{
					opened: open.mock.calls.flat(),
					requests: [...requests],
				},
			);
		}
		const inPane = (path: string) => (
		{
			opened: [
				{
					path,
				},
			],
			requests: [],
		});

		expect(outcomes).toStrictEqual([
			inPane("/tmp/alice/src/a.ts"),
			{
				opened: [],
				requests: [
					[
						"/api/open-file",
						{
							path: "/tmp/alice/src/a.ts",
						},
					],
				],
			},
			inPane("/tmp/bob/b.ts"),
			inPane("/tmp/alice/src/a.ts"),
			inPane("/tmp/alice/src/a.ts"),
			// The Files pane then says "Couldn’t find this file".
			inPane(GONE),
			{
				opened: [],
				requests: [
					[
						"/api/open-file",
						{
							path: GONE,
						},
					],
				],
			},
		]);
		expect((await screen.findByText("Couldn’t open this file with the default app.")).textContent).toBe(
			"Couldn’t open this file with the default app.",
		);
	});

	it("keeps the end of a name that is cut, and shows the whole name above and the whole path below", () =>
	{
		vi.useFakeTimers();
		try
		{
			// Every text box reads as cut: 400px of text in jsdom's 0px box.
			vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(400);
			const {container} = render(
				<PendingPromptBody prompt={'@"one/two/three/four/a-long-name.config.ts"'} pending={false} />,
			);
			const name = container.querySelector("[data-file-tile-name]");
			const tooltipOf = (selector: string) =>
			{
				const trigger = container.querySelector(selector)?.closest("[data-base-ui-tooltip-trigger]");
				if (!trigger) throw new Error(`no tooltip trigger for ${selector}`);
				fireEvent.pointerEnter(trigger);
				act(() =>
				{
					vi.advanceTimersByTime(1000);
				});
				const tip = screen.getByRole("tooltip");
				const shown = [tip.getAttribute("data-side"), tip.textContent];
				fireEvent.pointerLeave(trigger);
				return shown;
			};

			expect(
				{
					fades: name?.hasAttribute("data-cds-fades"),
					end: name?.nextElementSibling?.getAttribute("data-end"),
					name: tooltipOf("[data-file-tile-name]"),
					folder: tooltipOf("[data-file-tile-caption]"),
				},
			).toStrictEqual(
				{
					fades: true,
					end: ".config.ts",
					name: ["top", "a-long-name.config.ts"],
					folder: ["bottom", "one/two/three/four/a-long-name.config.ts"],
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});
});
