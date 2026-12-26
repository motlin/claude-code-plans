// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {preloadSessionDockExtras} from "../src/components/session-dock-extras-entry";
import {LiveStatsCard} from "../src/components/stats-card";
import {autoDefaultOfferQueryOptions} from "../src/lib/api/auto-default-offer";
import {clearAutoModeSpawnNotices, rememberAutoModeSpawnNotice} from "../src/lib/auto-mode-spawn-notice";
import {appendClientRow, clearClientRows, type ClientRow} from "../src/lib/client-rows-store";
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
const writeClipboardText = vi.hoisted(() => vi.fn<(text: string, html?: string) => Promise<boolean>>());
vi.mock("../src/lib/clipboard", () => (
{
	writeClipboardText,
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
	// Tall enough that the virtualized list mounts every row.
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
	clearClientRows();
	clearAutoModeSpawnNotices();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

const SESSION = "s-1";

const user = (uuid: string, content: string) => (
{
	type: "user",
	uuid,
	timestamp: "2026-11-08T10:00:00.000Z",
	sessionId: SESSION,
	message:
	{
		role: "user",
		content,
	},
});

const assistant = (uuid: string, text: string) => (
{
	type: "assistant",
	uuid,
	timestamp: "2026-11-08T10:00:01.000Z",
	sessionId: SESSION,
	message:
	{
		role: "assistant",
		content: [
			{
				type: "text",
				text,
			},
		],
	},
});

const THREE_LINES = [user("u-1", "First prompt"), assistant("a-1", "First reply"), user("u-2", "Second prompt")];

/** Stand-ins for the T3/T4 cards: the status card reads `model` live, the usage card reads `stats`. */
function cardRenderer(model: string, stats = "no stats")
{
	return function renderCard(row: ClientRow)
	{
		if (row.kind === "stats") return <LiveStatsCard />;
		return row.kind === "status" ? (
			<div data-testid="epitaxy-status-card">{`Session info ${model}`}</div>
		) : (
			<div role="group" aria-label="Usage">{`Usage ${stats}`}</div>
		);
	};
}

function chat(records: unknown[], model = "Opus 4.7", stats?: string)
{
	const {lines, toolResultMap} = processTranscript(records);
	return (
		<SessionChat
			sessionId={SESSION}
			lines={lines}
			toolResultMap={toolResultMap}
			shouldScrollToEnd={false}
			transcriptMode="normal"
			renderClientRowCard={cardRenderer(model, stats)}
		/>
	);
}

/** Each transcript row as the text a reader sees: user bubbles, cards, replies. */
function rowTexts(container: HTMLElement): string[]
{
	return [...container.querySelectorAll('[data-testid="transcript-row"]')].map((row) =>
	{
		const status = row.querySelector('[data-testid="epitaxy-status-card"]');
		if (status !== null) return `card: ${status.textContent}`;
		const usage = row.querySelector('[role="group"][aria-label="Usage"]');
		if (usage !== null) return `card: ${usage.textContent}`;
		const bubble = row.querySelector(".user-message-bubble");
		if (bubble !== null) return `user: ${bubble.textContent}`;
		return `reply: ${row.querySelector("p")?.textContent ?? ""}`;
	});
}

function append(kind: ClientRow["kind"], text: string, afterUuid: string | null)
{
	act(() =>
	{
		appendClientRow(
			SESSION,
			{
				kind,
				text,
				afterUuid,
			},
		);
	});
}

describe("SessionChat client rows (/status and /usage)", () =>
{
	it("draws the /status user row and its card after the line it was sent at", () =>
	{
		const {container} = render(chat(THREE_LINES));
		append("status", "/status", "u-2");

		expect(rowTexts(container)).toEqual([
			"user: First prompt",
			"reply: First reply",
			"user: Second prompt",
			"user: /status",
			"card: Session info Opus 4.7",
		]);
	});

	it("keeps the card above a line that arrives later", () =>
	{
		const {container, rerender} = render(chat(THREE_LINES));
		append("status", "/status", "u-2");
		rerender(chat([...THREE_LINES, assistant("a-2", "Second reply")]));

		expect(rowTexts(container)).toEqual([
			"user: First prompt",
			"reply: First reply",
			"user: Second prompt",
			"user: /status",
			"card: Session info Opus 4.7",
			"reply: Second reply",
		]);
	});

	it("draws one card per send", () =>
	{
		const {container} = render(chat(THREE_LINES));
		append("status", "/status", "u-2");
		append("status", "/status", "u-2");

		expect(rowTexts(container)).toEqual([
			"user: First prompt",
			"reply: First reply",
			"user: Second prompt",
			"user: /status",
			"card: Session info Opus 4.7",
			"user: /status",
			"card: Session info Opus 4.7",
		]);
	});

	it("keeps the cards across a remount, as navigating away and back does", () =>
	{
		const first = render(chat(THREE_LINES));
		append("status", "/status", "u-2");
		first.unmount();

		const {container} = render(chat(THREE_LINES));

		expect(rowTexts(container)).toEqual([
			"user: First prompt",
			"reply: First reply",
			"user: Second prompt",
			"user: /status",
			"card: Session info Opus 4.7",
		]);
	});

	it("draws none once the store is cleared, as a reload does", () =>
	{
		const {container} = render(chat(THREE_LINES));
		append("status", "/status", "u-2");
		append("usage", "/usage", "u-2");
		act(() =>
		{
			clearClientRows();
		});

		expect(rowTexts(container)).toEqual(["user: First prompt", "reply: First reply", "user: Second prompt"]);
	});

	it("re-renders the status card live when the model changes", () =>
	{
		const {container, rerender} = render(chat(THREE_LINES));
		append("status", "/status", "u-2");
		rerender(chat(THREE_LINES, "Sonnet 4.5"));

		expect(rowTexts(container).at(-1)).toEqual("card: Session info Sonnet 4.5");
	});

	it("draws a usage row with the text it was sent as and the Usage card", () =>
	{
		const {container} = render(chat(THREE_LINES));
		append("usage", "/cost", "u-2");

		expect(rowTexts(container).slice(3)).toEqual(["user: /cost", "card: Usage no stats"]);
	});

	it("re-renders the usage card live when its stats change", () =>
	{
		const {container, rerender} = render(chat(THREE_LINES, "Opus 4.7", "3 calls"));
		append("usage", "/usage", "u-2");
		rerender(chat(THREE_LINES, "Opus 4.7", "5 calls"));

		expect(rowTexts(container).at(-1)).toEqual("card: Usage 5 calls");
	});

	it("keeps a mixed status and usage sequence in send order, each at its own line", () =>
	{
		const {container} = render(chat(THREE_LINES));
		append("status", "/status", "a-1");
		append("usage", "/usage", "u-2");
		append("status", "/status", "u-2");

		expect(rowTexts(container)).toEqual([
			"user: First prompt",
			"reply: First reply",
			"user: /status",
			"card: Session info Opus 4.7",
			"user: Second prompt",
			"user: /usage",
			"card: Usage no stats",
			"user: /status",
			"card: Session info Opus 4.7",
		]);
	});

	it("draws a row whose anchor line is gone, or that had none, at the end", () =>
	{
		const {container} = render(chat(THREE_LINES));
		append("status", "/status", "missing-uuid");
		append("usage", "/usage", null);

		expect(rowTexts(container).slice(3)).toEqual([
			"user: /status",
			"card: Session info Opus 4.7",
			"user: /usage",
			"card: Usage no stats",
		]);
	});

	it("draws each client row's command as the slash chip with a Copy-only action bar", () =>
	{
		writeClipboardText.mockResolvedValue(true);
		const {container} = render(chat(THREE_LINES));
		append("status", "/status", "u-2");
		append("usage", "/cost", "u-2");

		const clientRows = [...container.querySelectorAll('[data-testid="transcript-row"]')]
			.slice(3)
			.filter((row) => row.querySelector(".user-message-bubble") !== null);
		const drawn = clientRows.map((row) => (
		{
			chip: row.querySelector("[data-slash-command-chip]")?.textContent,
			reveal: row.querySelector("button.sr-only[aria-label^='Show message actions']")?.getAttribute("aria-label"),
			buttons: [...row.querySelectorAll('[data-testid="user-message-actions"] button')].map((button) => (
			{
				name: button.getAttribute("aria-label"),
				testId: button.getAttribute("data-testid"),
			})),
			time: row.querySelector('[data-testid="user-message-actions"] time'),
		}));
		expect(drawn).toStrictEqual([
			{
				chip: "/status",
				reveal: "Show message actions for You said: /status",
				buttons: [
					{
						name: "Copy",
						testId: "user-message-copy",
					},
				],
				time: null,
			},
			{
				chip: "/cost",
				reveal: "Show message actions for You said: /cost",
				buttons: [
					{
						name: "Copy",
						testId: "user-message-copy",
					},
				],
				time: null,
			},
		]);

		const copy = clientRows[0]?.querySelector<HTMLButtonElement>('[data-testid="user-message-copy"]');
		if (copy === null || copy === undefined) throw new Error("no Copy button");
		fireEvent.click(copy);
		expect(writeClipboardText.mock.calls).toStrictEqual([["/status"]]);
	});

	it("draws each /stats as its command and the Stats card, fetching the stats once for all of them", async () =>
	{
		const fetchStats = vi.fn<(url: string) => Promise<Response>>(async () =>
			Promise.resolve(
				Response.json(
					{
						totalSessions: 0,
						totalMessages: 0,
						activeDays: 0,
						firstSessionDate: null,
						lastSessionDate: null,
						peakActivityHour: null,
						streaks:
						{
							currentStreak: 0,
							longestStreak: 0,
						},
						dailyActivity: [],
						dailyModelTokens: [],
						modelUsage: {},
					},
				),
			),
		);
		vi.stubGlobal("fetch", fetchStats);
		const {container} = render(
			<QueryClientProvider client={new QueryClient()}>{chat(THREE_LINES)}</QueryClientProvider>,
		);
		append("stats", "/stats", "u-2");
		await waitFor(() =>
		{
			expect(container.querySelector('[data-testid="epitaxy-stats-card"] [role="img"]')).not.toBeNull();
		});
		append("stats", "/stats", "u-2");

		expect(
			{
				rows: [...container.querySelectorAll('[data-testid="transcript-row"]')]
					.slice(3)
					.map(
						(row) =>
							row.querySelector(".user-message-bubble")?.textContent ??
							row.querySelector('[data-testid="epitaxy-stats-card"]')?.getAttribute("aria-label"),
					),
				fetched: fetchStats.mock.calls.map(([url]) => url),
			},
		).toStrictEqual(
			{
				rows: ["/stats", "Stats", "/stats", "Stats"],
				fetched: ["/api/code-stats"],
			},
		);
	});

	it("draws another session's rows nowhere but in that session", () =>
	{
		const {container} = render(chat(THREE_LINES));
		act(() =>
		{
			appendClientRow(
				"other-session",
				{
					kind: "status",
					text: "/status",
					afterUuid: "u-2",
				},
			);
		});

		expect(rowTexts(container)).toEqual(["user: First prompt", "reply: First reply", "user: Second prompt"]);
	});
});

describe("SessionChat Auto mode spawn notice", () =>
{
	const NOTICE_TEXT = "Auto mode is now Claude Code's default permission mode.";

	it("draws the default notice after the first entry of a session launched here, and marks it seen once", async () =>
	{
		const posts: unknown[] = [];
		const stored =
		{
			noticeEligible: false,
			nudgeMode: null,
		};
		vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
		{
			posts.push([url, init?.method, JSON.parse(String(init?.body))]);
			return Promise.resolve(Response.json(stored));
		});
		await preloadSessionDockExtras();
		const queryClient = new QueryClient();
		const page = (records: unknown[]) => (
			<QueryClientProvider client={queryClient}>{chat(records)}</QueryClientProvider>
		);
		const rows = (container: HTMLElement) =>
			[...container.querySelectorAll('[data-testid="transcript-row"]')].map((row) => (
			{
				text:
					row.querySelector(".text-body-semibold")?.textContent ??
					row.querySelector(".user-message-bubble, p")?.textContent,
				opensReply: row.hasAttribute("data-reply-boundary"),
			}));

		rememberAutoModeSpawnNotice(SESSION, "fallback_notice");
		const first = render(page([]));
		const empty = rows(first.container);
		first.rerender(page(THREE_LINES.slice(0, 1)));
		const promptOnly = rows(first.container);
		first.rerender(page(THREE_LINES));
		const replied = rows(first.container);
		const notice = first.container.querySelector(".text-body-semibold")?.parentElement;
		const link = notice?.querySelector("a");
		const drawn =
		{
			className: notice?.className,
			children: [...(notice?.children ?? [])].map((child) => [
				child.tagName,
				child.className,
				child.firstChild?.textContent,
			]),
			link: [link?.getAttribute("href"), link?.getAttribute("target"), link?.getAttribute("rel")],
		};
		first.unmount();
		const second = render(page(THREE_LINES));
		const remounted = rows(second.container);
		await waitFor(() =>
		{
			expect(queryClient.getQueryData(autoDefaultOfferQueryOptions.queryKey)).toStrictEqual(stored);
		});
		second.unmount();

		rememberAutoModeSpawnNotice(SESSION, "entry_warning");
		const entryWarning = rows(render(page(THREE_LINES)).container);

		const plain = [
			{
				text: "First prompt",
				opensReply: false,
			},
			{
				text: "First reply",
				opensReply: true,
			},
			{
				text: "Second prompt",
				opensReply: false,
			},
		];
		const noticed = [
			plain[0],
			{
				text: NOTICE_TEXT,
				opensReply: true,
			},
			{
				text: "First reply",
				opensReply: false,
			},
			plain[2],
		];
		expect(
			{
				empty,
				promptOnly,
				replied,
				drawn,
				remounted,
				entryWarning,
				posts,
			},
		).toStrictEqual(
			{
				empty: [],
				promptOnly: [
					plain[0],
					{
						text: NOTICE_TEXT,
						opensReply: false,
					},
				],
				replied: noticed,
				drawn:
				{
					className: "flex flex-col gap-0.5",
					children: [
						["SPAN", "text-body-semibold text-primary", NOTICE_TEXT],
						[
							"SPAN",
							"text-body text-secondary",
							"Auto mode lets Claude handle permission prompts automatically. Claude checks each tool call for risky actions and prompt injection before executing, runs the ones it assesses as lower-risk, and blocks the rest.",
						],
						["A", "text-body text-secondary", "code.claude.com/docs/en/permission-modes"],
					],
					link: ["https://code.claude.com/docs/en/permission-modes", "_blank", "noopener"],
				},
				remounted: noticed,
				entryWarning: plain,
				posts: [
					[
						"/api/auto-default-offer",
						"POST",
						{
							surface: "notice",
						},
					],
				],
			},
		);
	});
});
