// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, createEvent, fireEvent, render, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import {createPortal} from "react-dom";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {FileRefsProvider} from "../src/components/file-refs-context";
import {SessionChat} from "../src/components/session-chat";
import {ToastProvider} from "../src/components/toast";
import {TranscriptMessageMenu} from "../src/components/transcript-context-menu";
import {CompactScope} from "./fizzy-lake-off";
import {type TranscriptActions, TranscriptActionsContext} from "../src/components/transcript-actions-context";
import {toggleUserChapterAt} from "../src/lib/chapter-store";
import {writeClipboardText} from "../src/lib/clipboard";
import type {FileRef} from "../src/lib/file-refs";
import {type ComposerHandle, getContextChips, registerComposer, takeContextChips} from "../src/lib/context-attach";
import {processTranscript} from "../src/lib/transcript";
import {fakeSettings} from "./helpers/fake-settings";

vi.mock("../src/components/settings-context", () => (
{
	useSettings: () =>
		fakeSettings(
			{
				codeThemeDark: "github-dark",
			},
		),
}));
vi.mock("../src/lib/hmr-persist", () => (
{
	hmrPersist: <T,>(_key: string, initialize: () => T): T => initialize(),
}));
vi.mock("../src/hooks/use-claude-events", () => (
{
	useClaudeEvents: () => (
	{
		failedTools: new Map(),
	}),
}));
vi.mock("../src/lib/clipboard", () => (
{
	writeClipboardText: vi.fn<typeof import("../src/lib/clipboard").writeClipboardText>(async () =>
		Promise.resolve(true),
	),
}));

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
	takeContextChips("test-session");
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

const ASSISTANT_MARKDOWN = "Run `npm test` then read [the docs](https://example.com/docs) for **details**.";

const RECORDS: unknown[] = [
	{
		type: "user",
		uuid: "user-1",
		message:
		{
			role: "user",
			content: "Please run the tests",
		},
	},
	{
		type: "assistant",
		uuid: "assistant-1",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text: ASSISTANT_MARKDOWN,
				},
			],
		},
	},
	{
		type: "assistant",
		uuid: "assistant-2",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id: "toolu_1",
					name: "Bash",
					input:
					{
						command: "npm test",
					},
				},
			],
		},
	},
	{
		type: "user",
		uuid: "user-2",
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: "toolu_1",
					content: "ok",
				},
			],
		},
	},
];

/** A prompt of only a PDF: no text, so its menu is the tool menu. */
const PDF_ONLY_RECORDS: unknown[] = [
	{
		type: "user",
		uuid: "user-1",
		message:
		{
			role: "user",
			content: [
				{
					type: "document",
					source:
					{
						type: "base64",
						media_type: "application/pdf",
						data: "AA==",
					},
				},
			],
		},
	},
];

function renderChat(wrapper?: (children: ReactNode) => ReactNode, records: unknown[] = RECORDS): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records);
	const chat = (
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries={true}
			showTranscriptOnly={true}
			shouldScrollToEnd={false}
			transcriptMode="normal"
		/>
	);
	// The transcript sits in the compact main column, under an idle session's actions unless the wrapper overrides them.
	return render(
		<CompactScope>
			<TranscriptActionsContext.Provider value={IDLE_ACTIONS}>
				{wrapper ? wrapper(chat) : chat}
			</TranscriptActionsContext.Provider>
		</CompactScope>,
	).container;
}

function openMenuOn(element: Element): HTMLElement
{
	fireEvent.contextMenu(
		element,
		{
			clientX: 10,
			clientY: 10,
		},
	);
	const menu = screen.getAllByRole("menu").at(-1);
	if (menu === undefined) throw new Error("no menu open");
	return menu;
}

/** A long press that sends touch events only, as iOS Safari's does. Needs fake timers. */
function longPress(element: Element): void
{
	fireEvent.touchStart(
		element,
		{
			touches: [
				{
					clientX: 5,
					clientY: 5,
				},
			],
		},
	);
	act(() =>
	{
		vi.advanceTimersByTime(600);
	});
}

/** The menu's rows top to bottom; "---" for separators, "title / description" for two-line items. */
function menuRows(menu: HTMLElement): string[]
{
	return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
	{
		if (row.getAttribute("role") === "separator") return "---";
		// Submenu triggers carry their label as plain text.
		const title = row.querySelector("[data-menu-item-title]")?.textContent ?? row.textContent;
		const description = row.querySelector("[data-menu-item-description]")?.textContent;
		return description === undefined ? title : `${title} / ${description}`;
	});
}

function clickItem(menu: HTMLElement, title: string): void
{
	const item = [...menu.querySelectorAll('[role="menuitem"]')].find(
		(row) => row.querySelector("[data-menu-item-title]")?.textContent === title,
	);
	if (item === undefined) throw new Error(`no item ${title}`);
	fireEvent.click(item);
}

function find(container: HTMLElement, selector: string, text?: string): Element
{
	const found = [...container.querySelectorAll(selector)].find(
		(element) => text === undefined || element.textContent === text,
	);
	if (found === undefined) throw new Error(`no ${selector} ${text ?? ""}`);
	return found;
}

const ASSISTANT_ROWS = [
	"Copy message",
	"Copy message as Markdown",
	"---",
	"Attach message as context",
	"Pin as chapter",
	"---",
	"Fork from here / Starts a new session, keeps this one",
];

function recordingActions(calls: string[]): TranscriptActions
{
	return {
		pinChapter: ({uuid}) => calls.push(`pin ${uuid}`),
		forkFrom: ({uuid}) => calls.push(`fork ${uuid}`),
		rewindTo: ({uuid}) => calls.push(`rewind ${uuid}`),
	};
}

function workingPaneActions(calls: string[]): TranscriptActions
{
	return {
		...recordingActions(calls),
		rewindDisabledReason: "Rewind is unavailable while Claude is working",
	};
}

const IDLE_ACTIONS = recordingActions([]);
const NO_ACTIONS: TranscriptActions = {};
const UNFORKABLE_ACTIONS: TranscriptActions =
{
	forkDisabledReason: "Session directory is unknown",
};
const ARCHIVED_ACTIONS: TranscriptActions =
{
	...recordingActions([]),
	rewindHidden: true,
};

describe("transcript context menus", () =>
{
	it("opens the assistant prose menu at upstream's width", () =>
	{
		const container = renderChat();
		const menu = openMenuOn(find(container, "strong", "details"));

		expect(
			{
				rows: menuRows(menu),
				width: [...menu.classList].filter((name) => name.startsWith("w-[")),
			},
		).toStrictEqual(
			{
				rows: ASSISTANT_ROWS,
				width: ["w-[256.2px]"],
			},
		);
	});

	it("keeps the browser menu out of its own open popup, as upstream's `qw`", () =>
	{
		const container = renderChat();
		const menu = openMenuOn(find(container, "strong", "details"));
		const item = screen.getAllByRole("menuitem")[0];
		if (item === undefined) throw new Error("no menu item");
		const event = createEvent.contextMenu(item);
		fireEvent(item, event);

		expect(
			{
				prevented: event.defaultPrevented,
				sameMenu: screen.getAllByRole("menu").at(-1) === menu && menu.isConnected,
				rows: menuRows(menu),
			},
		).toStrictEqual(
			{
				prevented: true,
				sameMenu: true,
				rows: ASSISTANT_ROWS,
			},
		);
	});

	it("adds Copy code on inline code and copies the code text", async () =>
	{
		const container = renderChat();
		const menu = openMenuOn(find(container, "code", "npm test"));
		const rows = menuRows(menu);
		clickItem(menu, "Copy code");
		await vi.waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalled();
		});

		expect(
			{
				rows,
				clipboard: vi.mocked(writeClipboardText).mock.calls,
			},
		).toStrictEqual(
			{
				rows: ["Copy code", "---", ...ASSISTANT_ROWS],
				clipboard: [["npm test"]],
			},
		);
	});

	const FENCE_RECORDS: unknown[] = [
		{
			type: "assistant",
			uuid: "assistant-1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "Run it:\n\n```sh\nnpm test\n```",
					},
				],
			},
		},
	];

	it("adds Copy code block on a fenced block and copies its text without a toast", async () =>
	{
		const container = renderChat((chat) => <ToastProvider>{chat}</ToastProvider>, FENCE_RECORDS);
		const menu = openMenuOn(find(container, ".markdown-codeblock pre code"));
		const rows = menuRows(menu);
		clickItem(menu, "Copy code block");
		await vi.waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalled();
		});

		expect(
			{
				rows,
				clipboard: vi.mocked(writeClipboardText).mock.calls,
				toasts: document.querySelectorAll("[data-toast-message]").length,
			},
		).toStrictEqual(
			{
				rows: ["Copy code block", "---", ...ASSISTANT_ROWS],
				clipboard: [["npm test"]],
				toasts: 0,
			},
		);
	});

	it("leaves the code row off a fenced block's copy chrome", () =>
	{
		const container = renderChat(undefined, FENCE_RECORDS);

		expect(menuRows(openMenuOn(find(container, ".markdown-codeblock [data-copy-code]")))).toStrictEqual(
			ASSISTANT_ROWS,
		);
	});

	it("leads a tool row's menu with Copy code block on a fenced block in its body", async () =>
	{
		const records: unknown[] = [
			{
				type: "assistant",
				uuid: "assistant-2",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_1",
							name: "Skill",
							input:
							{
								skill: "alice-skill",
							},
						},
					],
				},
			},
			{
				type: "user",
				uuid: "user-2",
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "toolu_1",
							content: "```\nok\n```",
						},
					],
				},
			},
		];
		const container = renderChat(undefined, records);
		fireEvent.click(find(container, '[data-tool-row] [role="button"]'));
		await vi.waitFor(() =>
		{
			find(container, "[data-tool-row] .markdown-codeblock pre");
		});

		expect(
			{
				fence: menuRows(openMenuOn(find(container, "[data-tool-row] .markdown-codeblock pre"))),
				row: menuRows(openMenuOn(find(container, "[data-tool-row]"))),
			},
		).toStrictEqual(
			{
				fence: [
					"Copy code block",
					"---",
					"Pin as chapter",
					"---",
					"Fork from here / Starts a new session, keeps this one",
				],
				row: ["Pin as chapter", "---", "Fork from here / Starts a new session, keeps this one"],
			},
		);
	});

	it("adds Open in default browser and Copy link on a link", async () =>
	{
		const container = renderChat();
		const menu = openMenuOn(find(container, "a[href]", "the docs"));
		const rows = menuRows(menu);
		clickItem(menu, "Copy link");
		await vi.waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalled();
		});

		expect(
			{
				rows,
				clipboard: vi.mocked(writeClipboardText).mock.calls,
			},
		).toStrictEqual(
			{
				rows: ["Open in default browser", "Copy link", "---", ...ASSISTANT_ROWS],
				clipboard: [["https://example.com/docs"]],
			},
		);
	});

	it("copies the message as plain text or as Markdown", async () =>
	{
		const container = renderChat();
		clickItem(openMenuOn(find(container, "strong", "details")), "Copy message");
		clickItem(openMenuOn(find(container, "strong", "details")), "Copy message as Markdown");
		await vi.waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalledTimes(2);
		});

		expect(vi.mocked(writeClipboardText).mock.calls).toStrictEqual([
			["Run npm test then read the docs for details."],
			[ASSISTANT_MARKDOWN],
		]);
	});

	it("opens the tool row menu on a tool row", () =>
	{
		const container = renderChat();
		const menu = openMenuOn(find(container, "[data-tool-row]"));

		expect(menuRows(menu)).toStrictEqual([
			"Pin as chapter",
			"---",
			"Fork from here / Starts a new session, keeps this one",
		]);
	});

	it("opens the user message menu at upstream's width", () =>
	{
		const container = renderChat();
		const menu = openMenuOn(find(container, ".user-message-bubble p"));

		const twoLine = [...menu.querySelectorAll('[role="menuitem"]')]
			.filter((row) => row.classList.contains("items-start") && !row.classList.contains("h-6"))
			.map((row) => row.querySelector("[data-menu-item-title]")?.textContent);

		expect(
			{
				rows: menuRows(menu),
				wide: menu.classList.contains("w-[320px]"),
				wraps: menu.querySelector("[data-menu-item-description]")?.classList.contains("break-words"),
				twoLine,
			},
		).toStrictEqual(
			{
				rows: [
					"Copy message",
					"Copy message as Markdown",
					"---",
					"Attach message as context",
					"---",
					"Rewind to here / Takes this and what follows out of the conversation",
					"Fork from here / Starts a new session, keeps this one",
				],
				wide: true,
				wraps: true,
				twoLine: ["Rewind to here", "Fork from here"],
			},
		);
	});

	it("attaches the message to the composer as a context chip", () =>
	{
		const unregister = registerComposer(
			"test-session",
			{
				insertText: vi.fn<ComposerHandle["insertText"]>(),
				focus: vi.fn<ComposerHandle["focus"]>(),
			},
		);
		const container = renderChat();
		clickItem(openMenuOn(find(container, ".user-message-bubble p")), "Attach message as context");
		const chips = getContextChips("test-session").map(({id: _id, ...chip}) => chip);
		unregister();

		expect(chips).toStrictEqual([
			{
				kind: "message",
				text: "Please run the tests",
			},
		]);
	});

	it("routes Pin, Fork and Rewind to the transcript actions with the message uuid", () =>
	{
		const calls: string[] = [];
		const actions = recordingActions(calls);
		const container = renderChat((chat) => (
			<TranscriptActionsContext.Provider value={actions}>{chat}</TranscriptActionsContext.Provider>
		));
		clickItem(openMenuOn(find(container, "strong", "details")), "Pin as chapter");
		clickItem(openMenuOn(find(container, "[data-tool-row]")), "Fork from here");
		clickItem(openMenuOn(find(container, ".user-message-bubble p")), "Rewind to here");

		expect(calls).toStrictEqual(["pin assistant-1", "fork assistant-2", "rewind user-1"]);
	});

	it("reads Unpin chapter on a message or tool row that is already a chapter", () =>
	{
		const calls: string[] = [];
		const actions = recordingActions(calls);
		const renderWithActions = () =>
			renderChat((chat) => (
				<TranscriptActionsContext.Provider value={actions}>{chat}</TranscriptActionsContext.Provider>
			));
		toggleUserChapterAt("test-session", "assistant-1", "x", 1);
		const onlyProse = renderWithActions();
		const prose = menuRows(openMenuOn(find(onlyProse, "strong", "details")));
		cleanup();
		const toolBefore = menuRows(openMenuOn(find(renderWithActions(), "[data-tool-row]")));
		cleanup();
		toggleUserChapterAt("test-session", "assistant-2", "y", 2);
		const toolPinned = openMenuOn(find(renderWithActions(), "[data-tool-row]"));
		const toolAfter = menuRows(toolPinned);
		clickItem(toolPinned, "Unpin chapter");
		cleanup();
		clickItem(openMenuOn(find(renderWithActions(), "strong", "details")), "Unpin chapter");
		toggleUserChapterAt("test-session", "assistant-1", "x", 1);
		toggleUserChapterAt("test-session", "assistant-2", "y", 2);

		expect(
			{
				prose,
				toolBefore,
				toolAfter,
				calls,
			},
		).toStrictEqual(
			{
				prose: ASSISTANT_ROWS.map((row) => (row === "Pin as chapter" ? "Unpin chapter" : row)),
				toolBefore: ["Pin as chapter", "---", "Fork from here / Starts a new session, keeps this one"],
				toolAfter: ["Unpin chapter", "---", "Fork from here / Starts a new session, keeps this one"],
				calls: ["pin assistant-2", "pin assistant-1"],
			},
		);
	});

	it("omits Pin, Fork and Rewind, and their separators, when no transcript actions are provided", () =>
	{
		const bare = (chat: ReactNode) => (
			<TranscriptActionsContext.Provider value={NO_ACTIONS}>{chat}</TranscriptActionsContext.Provider>
		);
		const user = openMenuOn(find(renderChat(bare), ".user-message-bubble p"));
		const userRows = menuRows(user);
		const userWidth = [...user.classList].filter((name) => name.startsWith("w-["));
		cleanup();
		const assistantRows = menuRows(openMenuOn(find(renderChat(bare), "strong", "details")));
		cleanup();

		expect(
			{
				userRows,
				userWidth,
				assistantRows,
			},
		).toStrictEqual(
			{
				userRows: ["Copy message", "Copy message as Markdown", "---", "Attach message as context"],
				userWidth: ["w-[222.9px]"],
				assistantRows: ["Copy message", "Copy message as Markdown", "---", "Attach message as context"],
			},
		);
	});

	it("leaves the right-click and long press to the browser where the tool menu would have no rows", () =>
	{
		const bare = (chat: ReactNode) => (
			<TranscriptActionsContext.Provider value={NO_ACTIONS}>{chat}</TranscriptActionsContext.Provider>
		);
		const press = (element: Element) =>
		{
			const prevented = dispatchPrevented(element, "contextmenu");
			longPress(element);
			return {
				prevented,
				menus: screen.queryAllByRole("menu").length,
			};
		};
		vi.useFakeTimers();
		try
		{
			const toolRow = press(find(renderChat(bare), "[data-tool-row]"));
			cleanup();
			const fileOnlyPrompt = press(find(renderChat(bare, PDF_ONLY_RECORDS), "[data-transcript-message-menu]"));
			cleanup();
			const selectedToolRow = find(renderChat(bare), "[data-tool-row]");
			window.getSelection()?.selectAllChildren(selectedToolRow);
			const selectionRows = menuRows(openMenuOn(selectedToolRow));
			window.getSelection()?.removeAllRanges();
			cleanup();
			const pinnablePrompt = menuRows(
				openMenuOn(find(renderChat(undefined, PDF_ONLY_RECORDS), "[data-transcript-message-menu]")),
			);

			expect(
				{
					toolRow,
					fileOnlyPrompt,
					selectionRows,
					pinnablePrompt,
				},
			).toStrictEqual(
				{
					toolRow:
					{
						prevented: false,
						menus: 0,
					},
					fileOnlyPrompt:
					{
						prevented: false,
						menus: 0,
					},
					selectionRows: ["Copy"],
					pinnablePrompt: ["Pin as chapter", "---", "Fork from here / Starts a new session, keeps this one"],
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("opens the pressed element's rows on a long press that sends no contextmenu event", () =>
	{
		vi.useFakeTimers();
		try
		{
			const longPressRows = (selector: string, text?: string) =>
			{
				longPress(find(renderChat(), selector, text));
				const rows = menuRows(screen.getByRole("menu"));
				cleanup();
				return rows;
			};

			expect(
				{
					toolRow: longPressRows("[data-tool-row]"),
					prose: longPressRows("strong", "details"),
					link: longPressRows("a[href]"),
				},
			).toStrictEqual(
				{
					toolRow: ["Pin as chapter", "---", "Fork from here / Starts a new session, keeps this one"],
					prose: ASSISTANT_ROWS,
					link: ["Open in default browser", "Copy link", "---", ...ASSISTANT_ROWS],
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("hides Rewind while the pane works, leaving Fork enabled at the Fork row's width", () =>
	{
		const calls: string[] = [];
		const actions = workingPaneActions(calls);
		const container = renderChat((chat) => (
			<TranscriptActionsContext.Provider value={actions}>{chat}</TranscriptActionsContext.Provider>
		));
		const menu = openMenuOn(find(container, ".user-message-bubble p"));
		const rows = menuRows(menu);
		const width = [...menu.classList].filter((name) => name.startsWith("w-["));
		clickItem(menu, "Fork from here");

		expect(
			{
				rows,
				width,
				calls,
			},
		).toStrictEqual(
			{
				rows: [
					"Copy message",
					"Copy message as Markdown",
					"---",
					"Attach message as context",
					"---",
					"Fork from here / Starts a new session, keeps this one",
				],
				width: ["w-[256.2px]"],
				calls: ["fork user-1"],
			},
		);
	});

	it("hides Rewind on a prompt absorbed mid-turn, and with only a fork action", () =>
	{
		const userRowsWith = (actions: TranscriptActions) =>
		{
			const rows = menuRows(
				openMenuOn(
					find(
						renderChat((chat) => (
							<TranscriptActionsContext.Provider value={actions}>
								{chat}
							</TranscriptActionsContext.Provider>
						)),
						".user-message-bubble p",
					),
				),
			);
			cleanup();
			return rows;
		};
		const absorbed = userRowsWith(
			{
				...recordingActions([]),
				rewindDisabledReason: "Rewind isn't available for a message sent mid-turn",
			},
		);
		const forkOnly = userRowsWith(
			{
				forkFrom: () => undefined,
				rewindDisabledReason: "x",
			},
		);
		const expected = [
			"Copy message",
			"Copy message as Markdown",
			"---",
			"Attach message as context",
			"---",
			"Fork from here / Starts a new session, keeps this one",
		];

		expect(
			{
				absorbed,
				forkOnly,
			},
		).toStrictEqual(
			{
				absorbed: expected,
				forkOnly: expected,
			},
		);
	});

	it("leaves Rewind out of an archived session's user menu", () =>
	{
		const container = renderChat((chat) => (
			<TranscriptActionsContext.Provider value={ARCHIVED_ACTIONS}>{chat}</TranscriptActionsContext.Provider>
		));
		const menu = openMenuOn(find(container, ".user-message-bubble p"));
		const titles = [...menu.querySelectorAll('[role="menuitem"]')].map(
			(row) => row.querySelector("[data-menu-item-title]")?.textContent,
		);

		expect(titles.slice(-2)).toStrictEqual(["Attach message as context", "Fork from here"]);
	});

	it("disables Fork from here with its reason when the session cannot fork", () =>
	{
		const container = renderChat((chat) => (
			<TranscriptActionsContext.Provider value={UNFORKABLE_ACTIONS}>{chat}</TranscriptActionsContext.Provider>
		));
		const menu = openMenuOn(find(container, ".user-message-bubble p"));
		const fork = [...menu.querySelectorAll('[role="menuitem"]')].find(
			(row) => row.querySelector("[data-menu-item-title]")?.textContent === "Fork from here",
		)!;
		const describedBy = fork.getAttribute("aria-describedby");

		expect(
			{
				disabled: fork.hasAttribute("data-disabled"),
				reason: describedBy === null ? null : menu.ownerDocument.getElementById(describedBy)?.textContent,
			},
		).toStrictEqual(
			{
				disabled: true,
				reason: "Session directory is unknown",
			},
		);
	});
});

const MAC_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";

/** Selects `start`..`end` of the first text node under `element`, as a drag would. */
function selectText(element: Element, start: number, end: number): Selection
{
	const node = element.firstChild;
	if (node === null) throw new Error("no text node");
	const range = document.createRange();
	range.setStart(node, start);
	range.setEnd(node, end);
	const selection = window.getSelection();
	if (selection === null) throw new Error("no selection");
	selection.removeAllRanges();
	selection.addRange(range);
	return selection;
}

function menuItem(menu: HTMLElement, title: string): Element
{
	const item = [...menu.querySelectorAll('[role="menuitem"]')].find(
		(row) => row.querySelector("[data-menu-item-title]")?.textContent === title,
	);
	if (item === undefined) throw new Error(`no item ${title}`);
	return item;
}

describe("transcript context menu with a text selection", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_USER_AGENT);
	});

	afterEach(() =>
	{
		window.getSelection()?.removeAllRanges();
		vi.restoreAllMocks();
	});

	it("leads with Attach selection as context ⇧⌘L in its own group, then Copy ⌘C", () =>
	{
		const container = renderChat();
		const paragraph = find(container, "strong", "details").parentElement;
		if (paragraph === null) throw new Error("no paragraph");
		selectText(paragraph, 0, 3);
		const menu = openMenuOn(find(container, "strong", "details"));
		const keys = (title: string) =>
		{
			const item = menuItem(menu, title);
			return {
				aria: item.getAttribute("aria-keyshortcuts"),
				caps: item.querySelector('[data-cds="Shortcut"]')?.textContent,
			};
		};
		const rows = menuRows(menu);
		cleanup();
		const again = renderChat();
		const bubbleText = find(again, ".user-message-bubble p");
		selectText(bubbleText, 6, 15);
		const userRows = menuRows(openMenuOn(bubbleText));

		expect(
			{
				rows,
				userRows,
				copy: keys("Copy"),
				attach: keys("Attach selection as context"),
			},
		).toStrictEqual(
			{
				rows: [
					"Attach selection as context",
					"---",
					"Copy",
					"---",
					"Copy message",
					"Copy message as Markdown",
					"---",
					"Pin as chapter",
					"---",
					"Fork from here / Starts a new session, keeps this one",
				],
				userRows: [
					"Attach selection as context",
					"---",
					"Copy",
					"---",
					"Copy message",
					"Copy message as Markdown",
					"---",
					"Rewind to here / Takes this and what follows out of the conversation",
					"Fork from here / Starts a new session, keeps this one",
				],
				copy:
				{
					aria: "Meta+c",
					caps: "⌘CommandC",
				},
				attach:
				{
					aria: "Shift+Meta+l",
					caps: "⇧Shift⌘CommandL",
				},
			},
		);
	});

	it("widens the assistant menu to upstream's 242.4px for the Attach selection row only", () =>
	{
		const widthOf = (menu: HTMLElement) => [...menu.classList].filter((name) => name.startsWith("w-["));
		// Without the Fork row, whose description holds the menu at 256.2px.
		const bare = (chat: ReactNode) => (
			<TranscriptActionsContext.Provider value={NO_ACTIONS}>{chat}</TranscriptActionsContext.Provider>
		);
		const container = renderChat(bare);
		const paragraph = find(container, "strong", "details").parentElement;
		if (paragraph === null) throw new Error("no paragraph");
		selectText(paragraph, 0, 3);
		const assistant = widthOf(openMenuOn(find(container, "strong", "details")));
		cleanup();
		const again = renderChat();
		const bubbleText = find(again, ".user-message-bubble p");
		selectText(bubbleText, 6, 15);
		const user = widthOf(openMenuOn(bubbleText));
		cleanup();
		const third = renderChat(bare);
		const short = find(third, "strong", "details").parentElement;
		if (short === null) throw new Error("no paragraph");
		selectText(short, 0, 1);
		const oneCharacter = widthOf(openMenuOn(find(third, "strong", "details")));

		expect(
			{
				assistant,
				user,
				oneCharacter,
			},
		).toStrictEqual(
			{
				assistant: ["w-[242.4px]"],
				user: ["w-[320px]"],
				oneCharacter: ["w-[222.9px]"],
			},
		);
	});

	it("groups Copy with the code and link rows under one separator, after the Attach group", () =>
	{
		const container = renderChat();
		const code = find(container, "code", "npm test");
		selectText(code, 0, 3);
		const codeRows = menuRows(openMenuOn(code));
		cleanup();
		const again = renderChat();
		const link = find(again, "a[href]", "the docs");
		selectText(link, 0, 3);
		const linkRows = menuRows(openMenuOn(link));

		expect(
			{
				code: codeRows.slice(0, 6),
				link: linkRows.slice(0, 7),
			},
		).toStrictEqual(
			{
				code: ["Attach selection as context", "---", "Copy", "Copy code", "---", "Copy message"],
				link: [
					"Attach selection as context",
					"---",
					"Copy",
					"Open in default browser",
					"Copy link",
					"---",
					"Copy message",
				],
			},
		);
	});

	it("copies the raw selection text", async () =>
	{
		const container = renderChat();
		const paragraph = find(container, "strong", "details").parentElement;
		if (paragraph === null) throw new Error("no paragraph");
		selectText(paragraph, 0, 4);
		clickItem(openMenuOn(find(container, "strong", "details")), "Copy");
		await vi.waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalled();
		});

		expect(vi.mocked(writeClipboardText).mock.calls).toStrictEqual([["Run "]]);
	});

	it("attaches the trimmed selection as an Excerpt and clears the selection", () =>
	{
		const unregister = registerComposer(
			"test-session",
			{
				insertText: vi.fn<ComposerHandle["insertText"]>(),
				focus: vi.fn<ComposerHandle["focus"]>(),
			},
		);
		const container = renderChat();
		const bubbleText = find(container, ".user-message-bubble p");
		const selection = selectText(bubbleText, 6, 15);
		clickItem(openMenuOn(bubbleText), "Attach selection as context");
		const chips = getContextChips("test-session").map(({id: _id, ...chip}) => chip);
		unregister();

		expect(
			{
				chips,
				selected: selection.toString(),
			},
		).toStrictEqual(
			{
				chips: [
					{
						kind: "excerpt",
						text: "run the",
					},
				],
				selected: "",
			},
		);
	});

	it("keeps Attach message as context, after Copy, for a selection under two characters", () =>
	{
		const container = renderChat();
		const bubbleText = find(container, ".user-message-bubble p");
		selectText(bubbleText, 6, 8);
		const menu = openMenuOn(bubbleText);

		expect(menuRows(menu).slice(0, 6)).toStrictEqual([
			"Copy",
			"---",
			"Copy message",
			"Copy message as Markdown",
			"---",
			"Attach message as context",
		]);
	});

	it("ignores a blank selection and a selection in another turn", () =>
	{
		const container = renderChat();
		const bubbleText = find(container, ".user-message-bubble p");
		selectText(bubbleText, 6, 15);
		const elsewhere = menuRows(openMenuOn(find(container, "strong", "details")));
		cleanup();
		const again = renderChat();
		const bubble = find(again, ".user-message-bubble p");
		selectText(bubble, 6, 7);
		const blank = menuRows(openMenuOn(bubble));

		expect(
			{
				elsewhere: elsewhere.slice(0, 2),
				blank: blank.slice(0, 2),
			},
		).toStrictEqual(
			{
				elsewhere: ["Copy message", "Copy message as Markdown"],
				blank: ["Copy message", "Copy message as Markdown"],
			},
		);
	});
});

/** Dispatches `type` on `element`, returning whether a handler prevented the default action. */
function dispatchPrevented(element: Element, type: "contextmenu", init: MouseEventInit = {}): boolean
{
	const event = new MouseEvent(
		type,
		{
			bubbles: true,
			cancelable: true,
			button: 2,
			clientX: 5,
			clientY: 5,
			...init,
		},
	);
	act(() =>
	{
		element.dispatchEvent(event);
	});
	return event.defaultPrevented;
}

/** A pointerdown as a right press (or touch) at 5,5 dispatches it. */
function pressAt(
	element: Element,
	init:
	{
		button: number;
		pointerType: string;
	},
): void
{
	const event = new MouseEvent(
		"pointerdown",
		{
			bubbles: true,
			cancelable: true,
			button: init.button,
			clientX: 5,
			clientY: 5,
		},
	);
	Object.defineProperty(
		event,
		"pointerType",
		{
			value: init.pointerType,
		},
	);
	act(() =>
	{
		element.dispatchEvent(event);
	});
}

/** Points jsdom's caret hit test at `node`:`offset`, and lays every range out as one 100×20 box at 0,0. */
function stubCaretAt(node: Node, offset: number): void
{
	Object.defineProperty(
		document,
		"caretRangeFromPoint",
		{
			configurable: true,
			value: () =>
			{
				const range = document.createRange();
				range.setStart(node, offset);
				return range;
			},
		},
	);
	Object.defineProperty(
		Range.prototype,
		"getClientRects",
		{
			configurable: true,
			value: () => [new DOMRect(0, 0, 100, 20)],
		},
	);
}

/** The first text node under `element`. */
function textNodeOf(element: Element): Text
{
	const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const node = walker.nextNode();
	if (!(node instanceof Text)) throw new Error("no text node");
	return node;
}

const TOOL_OUTPUT_RECORDS: unknown[] = [
	{
		type: "user",
		uuid: "user-1",
		message:
		{
			role: "user",
			content: "Please run the tests",
		},
	},
	{
		type: "assistant",
		uuid: "assistant-2",
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id: "toolu_1",
					name: "Bash",
					input:
					{
						command: "npm test",
					},
				},
			],
		},
	},
	{
		type: "user",
		uuid: "user-2",
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: "toolu_1",
					content: "ok",
				},
			],
		},
	},
];

describe("native context menu over a text selection (upstream PS/Qx)", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_USER_AGENT);
	});

	afterEach(() =>
	{
		vi.restoreAllMocks();
		window.getSelection()?.removeAllRanges();
		Reflect.deleteProperty(document, "caretRangeFromPoint");
		Reflect.deleteProperty(Range.prototype, "getClientRects");
	});

	function toolRowText(container: HTMLElement): Element
	{
		return find(container, "[data-tool-row] *", "npm test");
	}

	const TOOL_SELECTION_ROWS = [
		"Copy",
		"---",
		"Pin as chapter",
		"---",
		"Fork from here / Starts a new session, keeps this one",
	];

	/** The open menu's rows and its Copy row's aria-keyshortcuts. */
	function openMenu():
	{
		rows: string[];
		copyShortcut: string | null;
	}
	{
		const menu = screen.getAllByRole("menu").at(-1) ?? document.body;
		return {
			rows: menuRows(menu),
			copyShortcut: menuItem(menu, "Copy").getAttribute("aria-keyshortcuts"),
		};
	}

	it("opens the custom menu led by Copy over a tool row selection, as upstream's TurnStatusStep rows, keeping the selection", () =>
	{
		const container = renderChat(undefined, TOOL_OUTPUT_RECORDS);
		const text = toolRowText(container);
		const selection = selectText(textNodeOf(text).parentElement ?? text, 0, 3);
		stubCaretAt(textNodeOf(text), 1);
		pressAt(
			text,
			{
				button: 2,
				pointerType: "mouse",
			},
		);
		const prevented = dispatchPrevented(text, "contextmenu");

		expect(
			{
				prevented,
				...openMenu(),
				selected: selection.toString(),
			},
		).toStrictEqual(
			{
				prevented: true,
				rows: TOOL_SELECTION_ROWS,
				copyShortcut: "Meta+c",
				selected: "npm",
			},
		);
	});

	it("opens the same Copy-led menu for a keyboard contextmenu while a selection touches the tool row", () =>
	{
		const container = renderChat(undefined, TOOL_OUTPUT_RECORDS);
		const text = toolRowText(container);
		const selection = selectText(textNodeOf(text).parentElement ?? text, 0, 3);
		Object.defineProperty(
			MouseEvent.prototype,
			"pointerType",
			{
				configurable: true,
				value: "",
			},
		);
		let prevented: boolean;
		try
		{
			prevented = dispatchPrevented(
				text,
				"contextmenu",
				{
					button: 0,
				},
			);
		}
		finally
		{
			Reflect.deleteProperty(MouseEvent.prototype, "pointerType");
		}

		expect(
			{
				prevented,
				...openMenu(),
				selected: selection.toString(),
			},
		).toStrictEqual(
			{
				prevented: true,
				rows: TOOL_SELECTION_ROWS,
				copyShortcut: "Meta+c",
				selected: "npm",
			},
		);
	});

	it("keeps Copy for a right press off the selection in the tool row, and only Pin and Fork with no selection", () =>
	{
		const container = renderChat(undefined, TOOL_OUTPUT_RECORDS);
		const text = toolRowText(container);
		selectText(textNodeOf(text).parentElement ?? text, 0, 3);
		stubCaretAt(textNodeOf(text), 5);
		pressAt(
			text,
			{
				button: 2,
				pointerType: "mouse",
			},
		);
		const offSelection = dispatchPrevented(text, "contextmenu");
		const offRows = menuRows(screen.getAllByRole("menu").at(-1) ?? document.body);
		cleanup();
		window.getSelection()?.removeAllRanges();
		const again = renderChat(undefined, TOOL_OUTPUT_RECORDS);
		const noSelection = dispatchPrevented(toolRowText(again), "contextmenu");
		const noSelectionRows = menuRows(screen.getAllByRole("menu").at(-1) ?? document.body);

		expect(
			{
				offSelection,
				offRows,
				noSelection,
				noSelectionRows,
			},
		).toStrictEqual(
			{
				offSelection: true,
				offRows: TOOL_SELECTION_ROWS,
				noSelection: true,
				noSelectionRows: ["Pin as chapter", "---", "Fork from here / Starts a new session, keeps this one"],
			},
		);
	});

	it("keeps the custom menu, led by Attach selection, for a right press on prose selection, and leaves the selection alone", () =>
	{
		const container = renderChat();
		const strong = find(container, "strong", "details");
		const paragraph = strong.parentElement;
		if (paragraph === null) throw new Error("no paragraph");
		const selection = selectText(paragraph, 0, 3);
		stubCaretAt(textNodeOf(paragraph), 1);
		pressAt(
			paragraph,
			{
				button: 2,
				pointerType: "mouse",
			},
		);
		const prevented = dispatchPrevented(paragraph, "contextmenu");

		expect(
			{
				prevented,
				first: menuRows(screen.getAllByRole("menu").at(-1) ?? document.body)[0],
				selected: selection.toString(),
			},
		).toStrictEqual(
			{
				prevented: true,
				first: "Attach selection as context",
				selected: "Run",
			},
		);
	});

	it("leaves a touch press on transcript text to the browser (text selection), with no custom menu", () =>
	{
		vi.useFakeTimers();
		try
		{
			const container = renderChat();
			const strong = find(container, "strong", "details");
			stubCaretAt(textNodeOf(strong), 1);
			pressAt(
				strong,
				{
					button: 0,
					pointerType: "touch",
				},
			);
			Object.defineProperty(
				MouseEvent.prototype,
				"pointerType",
				{
					configurable: true,
					value: "touch",
				},
			);
			let prevented: boolean;
			try
			{
				prevented = dispatchPrevented(
					strong,
					"contextmenu",
					{
						button: 0,
					},
				);
			}
			finally
			{
				Reflect.deleteProperty(MouseEvent.prototype, "pointerType");
			}
			longPress(strong);

			expect(
				{
					prevented,
					menus: screen.queryAllByRole("menu").length,
				},
			).toStrictEqual(
				{
					prevented: false,
					menus: 0,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});
});

describe("transcript context menu on a coarse pointer under 640px", () =>
{
	function stubCoarsePhone()
	{
		vi.stubGlobal(
			"matchMedia",
			vi.fn((query: string) => (
			{
				matches: query === "(pointer: coarse)" || query === "(pointer: coarse) and (max-width: 639.98px)",
				media: query,
				onchange: null,
				addEventListener: () => undefined,
				removeEventListener: () => undefined,
				addListener: () => undefined,
				removeListener: () => undefined,
				dispatchEvent: () => false,
			})),
		);
	}

	it("presents the row menu as a ContextMenu bottom sheet with a handle and Close row, ignoring the pointer point", async () =>
	{
		stubCoarsePhone();
		const container = renderChat();
		fireEvent.contextMenu(
			find(container, "strong", "details"),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		// The sheet presentation is its own lazily loaded chunk.
		const menu = (await screen.findAllByRole("menu")).at(-1);
		const rows = menu?.querySelectorAll("[role=menuitem]");
		const positioner = menu?.parentElement;

		expect(
			{
				cds: menu?.getAttribute("data-cds"),
				presentation: menu?.getAttribute("data-presentation"),
				size: menu?.getAttribute("data-size"),
				handle: menu?.firstElementChild?.hasAttribute("data-cds-sheet-handle"),
				lastRow: rows?.item(rows.length - 1).getAttribute("aria-label"),
				scrim: document.querySelector("[data-sheet-scrim]") !== null,
				positioner:
				{
					position: positioner?.style.position,
					inset: positioner?.style.inset,
				},
			},
		).toStrictEqual(
			{
				cds: "ContextMenu",
				presentation: "sheet",
				size: "lg",
				handle: true,
				lastRow: "Close",
				scrim: true,
				positioner:
				{
					position: "fixed",
					inset: "auto 0px 0px",
				},
			},
		);
	});
});

describe("transcript file ref menus", () =>
{
	const FILE_RECORDS: unknown[] = [
		{
			type: "user",
			uuid: "user-1",
			message:
			{
				role: "user",
				content: "Where is the app?",
			},
		},
		{
			type: "assistant",
			uuid: "assistant-1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "text",
						text: "See `src/app.ts:12`, then run `npm test`.",
					},
				],
			},
		},
		{
			type: "assistant",
			uuid: "assistant-2",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "toolu_1",
						name: "Read",
						input:
						{
							file_path: "/repo/src/app.ts",
						},
					},
				],
			},
		},
		{
			type: "user",
			uuid: "user-2",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "toolu_1",
						content: "export {};",
					},
				],
			},
		},
	];

	const FILE_ROWS = ["Attach as context", "Copy", "---", "Open in", "Show in Finder"];

	beforeEach(() =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
			{
				if (String(input) !== "/api/file-refs")
					return Promise.resolve(
						Response.json(
							{
								error: "not found",
							},
							{
								status: 404,
							},
						),
					);
				const {paths} = JSON.parse(String(init?.body)) as
				{
					paths: string[];
				};
				return Promise.resolve(
					Response.json(
						{
							statuses: Object.fromEntries(
								paths.map((path) => [path, path === "/repo/src/app.ts" ? "exists" : "missing"]),
							),
						},
					),
				);
			}),
		);
	});

	function withFileRefs(cwd: string | undefined)
	{
		const client = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
					},
				},
			},
		);
		return (children: ReactNode) => (
			<QueryClientProvider client={client}>
				<ToastProvider>
					<FileRefsProvider
						value={
						{
							sessionId: "test-session",
							cwd,
							sessionPaths: [],
							open: vi.fn<(ref: FileRef) => void>(),
						}}
					>
						{children}
					</FileRefsProvider>
				</ToastProvider>
			</QueryClientProvider>
		);
	}

	async function findFileRef(container: HTMLElement, selector: string): Promise<Element>
	{
		return vi.waitFor(() => find(container, selector));
	}

	/** Right-click a file ref and wait for its menu, which opens once the existence check answers. */
	async function openFileMenuOn(element: Element): Promise<HTMLElement>
	{
		fireEvent.contextMenu(
			element,
			{
				clientX: 10,
				clientY: 10,
			},
		);
		return vi.waitFor(() =>
		{
			const menu = screen.getAllByRole("menu").at(-1);
			if (menu === undefined) throw new Error("no menu open");
			return menu;
		});
	}

	it("opens only the file actions menu on a prose file ref, at the default menu width", async () =>
	{
		const container = renderChat(withFileRefs("/repo"), FILE_RECORDS);
		const ref = await findFileRef(container, ".prose-link[data-file-ref]");
		const menu = await openFileMenuOn(ref);

		expect(
			{
				rows: menuRows(menu),
				path: ref.getAttribute("data-file-path"),
				line: ref.getAttribute("data-file-line"),
				wide: menu.classList.contains("w-[222.9px]"),
			},
		).toStrictEqual(
			{
				rows: FILE_ROWS,
				path: "/repo/src/app.ts",
				line: "12",
				wide: false,
			},
		);
	});

	it("attaches the prose file ref to the composer by its cwd-relative path", async () =>
	{
		const insertMention = vi.fn<NonNullable<ComposerHandle["insertMention"]>>();
		const unregister = registerComposer(
			"test-session",
			{
				insertText: vi.fn<ComposerHandle["insertText"]>(),
				focus: vi.fn<ComposerHandle["focus"]>(),
				insertMention,
			},
		);
		const container = renderChat(withFileRefs("/repo"), FILE_RECORDS);
		const menu = await openFileMenuOn(await findFileRef(container, ".prose-link[data-file-ref]"));
		clickItem(menu, "Attach as context");
		const chips = getContextChips("test-session").map(({id: _id, ...chip}) => chip);
		unregister();

		expect(
			{
				mentions: insertMention.mock.calls,
				chips,
			},
		).toStrictEqual(
			{
				mentions: [["src/app.ts"]],
				chips: [],
			},
		);
	});

	it("opens the file actions menu, not the tool menu, on a tool row's file path", async () =>
	{
		const container = renderChat(withFileRefs("/repo"), FILE_RECORDS);
		fireEvent.click(find(container, "[data-tool-row] [aria-expanded]"));
		const ref = await findFileRef(container, "[data-tool-row] [data-file-ref]");
		const menu = await openFileMenuOn(ref);

		expect(
			{
				rows: menuRows(menu),
				path: ref.getAttribute("data-file-path"),
			},
		).toStrictEqual(
			{
				rows: FILE_ROWS,
				path: "/repo/src/app.ts",
			},
		);
	});

	/** Open a prose ref's Open in ▸, answering `/api/open-file` with `openStatus`, and pick Default app. */
	async function openInDefaultApp(openStatus: number): Promise<
	{
		openInRows: string[];
		opened: unknown[];
	}>
	{
		const fileRefsFetch = vi.mocked(fetch).getMockImplementation();
		const opened: unknown[] = [];
		vi.mocked(fetch).mockImplementation(async (input, init) =>
		{
			if (String(input) !== "/api/open-file") return fileRefsFetch!(input, init);
			opened.push(JSON.parse(String(init?.body)));
			return Promise.resolve(
				Response.json(
					openStatus === 200
						?
							{
								ok: true,
							}
						:
							{
								error: "no",
							},
					{
						status: openStatus,
					},
				),
			);
		});
		const container = renderChat(withFileRefs("/repo"), FILE_RECORDS);
		const menu = await openFileMenuOn(await findFileRef(container, ".prose-link[data-file-ref]"));
		fireEvent.click(find(menu, '[role="menuitem"]', "Open in"));
		const submenu = await vi.waitFor(() =>
		{
			const open = screen.getAllByRole("menu").at(-1);
			if (open === undefined || open === menu) throw new Error("Open in ▸ not open");
			return open;
		});
		const openInRows = menuRows(submenu);
		fireEvent.click(find(submenu, '[role="menuitem"]', "Default app"));
		await vi.waitFor(() =>
		{
			expect(opened).toHaveLength(1);
		});
		return {
			openInRows,
			opened,
		};
	}

	it("opens a prose file ref with its default app from Open in ▸ Default app", async () =>
	{
		const result = await openInDefaultApp(200);

		expect(
			{
				...result,
				toasts: [...document.querySelectorAll("[data-toast-message]")].map((toast) => toast.textContent),
			},
		).toStrictEqual(
			{
				openInRows: ["VS Code", "---", "Default app"],
				opened: [
					{
						path: "/repo/src/app.ts",
					},
				],
				toasts: [],
			},
		);
	});

	it("toasts upstream's error when the default app fails, and stays silent when the server blocks it", async () =>
	{
		await openInDefaultApp(500);
		const failed = await screen.findByText("Couldn’t open this file with the default app.");
		const failedToasts = [...document.querySelectorAll("[data-toast-message]")].map((toast) => toast.textContent);
		cleanup();
		await openInDefaultApp(403);
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});

		expect(
			{
				failed: failed.textContent,
				failedToasts,
				blockedToasts: [...document.querySelectorAll("[data-toast-message]")].map((toast) => toast.textContent),
			},
		).toStrictEqual(
			{
				failed: "Couldn’t open this file with the default app.",
				failedToasts: ["Couldn’t open this file with the default app."],
				blockedToasts: [],
			},
		);
	});

	/** Answer `/api/file-refs` for `/repo/src/app.ts` with `status`, once `answered` settles when given. */
	function answerAppStatus(status: "exists" | "missing", answered?: Promise<unknown>): void
	{
		vi.mocked(fetch).mockImplementation(async (input, init) =>
		{
			if (String(input) !== "/api/file-refs")
				return Promise.resolve(
					Response.json(
						{
							error: "not found",
						},
						{
							status: 404,
						},
					),
				);
			const {paths} = JSON.parse(String(init?.body)) as
			{
				paths: string[];
			};
			await answered;
			return Response.json(
				{
					statuses: Object.fromEntries(
						paths.map((path) => [path, path === "/repo/src/app.ts" ? status : "missing"]),
					),
				},
			);
		});
	}

	it("hides Open in ▸ and Show in Finder for a file ref deleted since it rendered", async () =>
	{
		const container = renderChat(withFileRefs("/repo"), FILE_RECORDS);
		const ref = await findFileRef(container, ".prose-link[data-file-ref]");
		answerAppStatus("missing");
		const menu = await openFileMenuOn(ref);

		expect(menuRows(menu)).toStrictEqual(["Attach as context", "Copy"]);
	});

	it("opens after upstream's 150ms on a slow existence check, then hides the rows once the file proves gone", async () =>
	{
		const container = renderChat(withFileRefs("/repo"), FILE_RECORDS);
		const ref = await findFileRef(container, ".prose-link[data-file-ref]");
		// The check stays pending until the test answers it, so the menu can only open on the 150ms wait.
		let answer = (_value?: unknown): void =>
		{
		};
		answerAppStatus(
			"missing",
			new Promise((resolve) =>
			{
				answer = resolve;
			}),
		);
		// Fake setTimeout so the 150ms wait is measured from the right-click, however slow its render.
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		let closedAt149: boolean;
		let before: string[];
		try
		{
			fireEvent.contextMenu(
				ref,
				{
					clientX: 10,
					clientY: 10,
				},
			);
			await act(async () => vi.advanceTimersByTimeAsync(149));
			closedAt149 = screen.queryAllByRole("menu").length === 0;
			await act(async () => vi.advanceTimersByTimeAsync(1));
			before = menuRows(screen.getByRole("menu"));
		}
		finally
		{
			vi.useRealTimers();
		}
		answer();
		await vi.waitFor(
			() =>
			{
				expect(menuRows(screen.getByRole("menu"))).toStrictEqual(["Attach as context", "Copy"]);
			},
			{
				timeout: 5000,
			},
		);

		expect(
			{
				closedAt149,
				before,
			},
		).toStrictEqual(
			{
				closedAt149: true,
				before: FILE_ROWS,
			},
		);
	});

	it("keeps Copy code on plain inline code beside a file ref", async () =>
	{
		const container = renderChat(withFileRefs("/repo"), FILE_RECORDS);
		await findFileRef(container, ".prose-link[data-file-ref]");
		const menu = openMenuOn(find(container, "code", "npm test"));

		expect(menuRows(menu)).toStrictEqual(["Copy code", "---", ...ASSISTANT_ROWS]);
	});

	it("falls back to the prose menu led by Copy path for a file ref without an absolute path", async () =>
	{
		const container = renderChat(withFileRefs("/repo"), FILE_RECORDS);
		const ref = await findFileRef(container, ".prose-link[data-file-ref]");
		ref.removeAttribute("data-file-path");
		const menu = openMenuOn(ref);
		const rows = menuRows(menu);
		clickItem(menu, "Copy path");
		await vi.waitFor(() =>
		{
			expect(writeClipboardText).toHaveBeenCalled();
		});

		expect(
			{
				rows,
				clipboard: vi.mocked(writeClipboardText).mock.calls,
				toasts: [...document.querySelectorAll("[data-toast-message]")].map((toast) => toast.textContent),
			},
		).toStrictEqual(
			{
				rows: ["Copy path", "---", ...ASSISTANT_ROWS],
				clipboard: [["src/app.ts:12"]],
				toasts: [],
			},
		);
	});
});

describe("portaled content", () =>
{
	function renderTurn(): void
	{
		render(
			<TranscriptMessageMenu
				speaker="user"
				sessionId="test-session"
				uuid="user-1"
				markdown="Please run the tests"
				render={<div data-testid="turn" />}
			>
				<p>Please run the tests</p>
				<button
					type="button"
					data-testid="handled"
					onContextMenu={(event) =>
					{
						event.preventDefault();
					}}
				>
					own menu
				</button>
				{createPortal(<div data-testid="portal">x</div>, document.body)}
			</TranscriptMessageMenu>,
		);
	}

	function rightClick(testId: string):
	{
		defaultPrevented: boolean;
		menus: number;
	}
	{
		const event = createEvent.contextMenu(
			screen.getByTestId(testId),
			{
				clientX: 10,
				clientY: 10,
			},
		);
		fireEvent(screen.getByTestId(testId), event);
		return {
			defaultPrevented: event.defaultPrevented,
			menus: screen.queryAllByRole("menu").length,
		};
	}

	it("leaves a right-click or long press inside a React portal to the browser menu (upstream yw)", () =>
	{
		renderTurn();

		expect(rightClick("portal")).toStrictEqual(
			{
				defaultPrevented: false,
				menus: 0,
			},
		);
		vi.useFakeTimers();
		try
		{
			longPress(screen.getByTestId("portal"));
			expect(screen.queryAllByRole("menu")).toStrictEqual([]);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("opens no transcript menu over a right-click a nested handler already prevented", () =>
	{
		renderTurn();

		expect(rightClick("handled")).toStrictEqual(
			{
				defaultPrevented: true,
				menus: 0,
			},
		);
	});

	it("still opens the user menu on the turn's own text", () =>
	{
		renderTurn();

		expect(
			{
				...rightClick("turn"),
				first: screen.queryAllByRole("menuitem")[0]?.textContent,
			},
		).toStrictEqual(
			{
				defaultPrevented: true,
				menus: 1,
				first: "Copy message",
			},
		);
	});
});

describe("bare image target (upstream Tw imageSrc)", () =>
{
	afterEach(() =>
	{
		vi.restoreAllMocks();
	});

	function renderTurn(image: ReactNode): HTMLElement
	{
		render(
			<ToastProvider>
				<TranscriptMessageMenu
					speaker="assistant"
					sessionId="test-session"
					uuid="assistant-1"
					markdown="Here is the chart"
					render={<div data-testid="turn" />}
				>
					<p>Here is the chart</p>
					{image}
				</TranscriptMessageMenu>
			</ToastProvider>,
		);
		return screen.getByTestId("image");
	}

	it("leads the menu with Copy image and Save image above the message rows", () =>
	{
		const image = renderTurn(<img data-testid="image" src="data:image/png;base64,AA" alt="" />);

		expect(menuRows(openMenuOn(image))).toStrictEqual([
			"Copy image",
			"Save image",
			"---",
			"Copy message",
			"Copy message as Markdown",
			"---",
			"Attach message as context",
		]);
	});

	it("keeps the image rows in the link group for an image inside a link", () =>
	{
		const image = renderTurn(
			<a href="https://example.com/chart">
				<img data-testid="image" src="https://example.com/chart.png" alt="" />
			</a>,
		);

		expect(menuRows(openMenuOn(image)).slice(0, 5)).toStrictEqual([
			"Copy image",
			"Save image",
			"Open in default browser",
			"Copy link",
			"---",
		]);
	});

	it("offers no image rows for an image marked draggable=false or with an unsupported source", () =>
	{
		const image = renderTurn(
			<span>
				<img data-testid="image" draggable={false} src="data:image/png;base64,AA" alt="" />
				<img data-testid="ftp" src="ftp://example.com/chart.png" alt="" />
			</span>,
		);

		expect(
			{
				undraggable: menuRows(openMenuOn(image))[0],
				ftp: menuRows(openMenuOn(screen.getByTestId("ftp")))[0],
			},
		).toStrictEqual(
			{
				undraggable: "Copy message",
				ftp: "Copy message",
			},
		);
	});

	it("saves under data-image-file-name and reads data-image-original-src first", async () =>
	{
		const fetched: string[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
		{
			fetched.push(String(input));
			return Promise.resolve(
				new Response(
					new Blob(
						["x"],
						{
							type: "image/png",
						},
					),
				),
			);
		});
		vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fake");
		vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
		const downloads: string[] = [];
		vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement)
		{
			downloads.push(this.download);
		});
		const image = renderTurn(
			<img
				data-testid="image"
				src="https://example.com/thumb.png"
				data-image-original-src="https://example.com/full.png"
				data-image-file-name="chart.png"
				alt=""
			/>,
		);
		clickItem(openMenuOn(image), "Save image");
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		});

		expect(
			{
				fetched,
				downloads,
			},
		).toStrictEqual(
			{
				fetched: ["https://example.com/full.png"],
				downloads: ["chart.png"],
			},
		);
	});
});
