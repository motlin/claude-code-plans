// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import type {SessionNotice} from "../src/components/session-notice-line";
import type {StaleCompactBandProps} from "../src/components/stale-compact-band";
import {ToastProvider} from "../src/components/toast";
import type {SessionTaskStop} from "../src/hooks/use-background-task-stop";
import type {AutoArchiveHold} from "../src/lib/auto-archive-hold";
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

const user = (uuid: string, text: string, timestamp: string) => (
{
	type: "user",
	uuid,
	timestamp,
	message:
	{
		role: "user",
		content: text,
	},
});
const assistant = (uuid: string, text: string, timestamp: string) => (
{
	type: "assistant",
	uuid,
	timestamp,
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

const BAND: StaleCompactBandProps =
{
	ageMinutes: 80,
	contextTokens: 412_000,
	tokensInLine: true,
	compacting: false,
	onCompact: () =>
	{
	},
	focusComposer: () =>
	{
	},
};

function renderChat(
	records: unknown[],
	staleCompact: StaleCompactBandProps | undefined,
	verbose = false,
	autoArchiveHold?: AutoArchiveHold,
	taskStop: SessionTaskStop | null = null,
	sessionNotice?: SessionNotice,
)
{
	const {lines, toolResultMap} = processTranscript(records);
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<ToastProvider>
				<SessionChat
					sessionId="test-session"
					lines={lines}
					toolResultMap={toolResultMap}
					showTranscriptOnly={true}
					shouldScrollToEnd={false}
					transcriptMode={verbose ? "verbose" : "normal"}
					{...(staleCompact === undefined
						? {}
						:
							{
								staleCompact,
							})}
					{...(autoArchiveHold === undefined
						? {}
						:
							{
								autoArchiveHold,
							})}
					taskStop={taskStop}
					sessionNotice={sessionNotice}
				/>
			</ToastProvider>
		</QueryClientProvider>,
	).container;
}

const bands = (container: HTMLElement) => Array.from(container.querySelectorAll("[data-transcript-keeps-pin]"));

const TWO_TURNS = [
	user("u-1", "First fabricated prompt", "2026-11-09T08:00:00.000Z"),
	assistant("a-1", "First fabricated reply", "2026-11-09T08:00:05.000Z"),
	user("u-2", "Second fabricated prompt", "2026-11-09T08:01:00.000Z"),
	assistant("a-2", "Second fabricated reply", "2026-11-09T08:01:05.000Z"),
];

describe("SessionChat stale-compact line", () =>
{
	it.each([false, true])(
		"renders inside the last assistant reply, just before its actions (verbose %s)",
		(verbose) =>
		{
			const container = renderChat(TWO_TURNS, BAND, verbose);
			const found = bands(container);
			expect(found).toHaveLength(1);
			const band = found[0]!;
			const record = band.closest("[data-record-index]")!;
			const records = Array.from(container.querySelectorAll("[data-record-index]"));
			const actions = record.querySelector("[data-message-actions]")!;
			expect(
				{
					isLastRecord: record === records.at(-1),
					recordText: record.textContent.includes("Second fabricated reply"),
					precedesActions: band.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING,
					followsContent:
						record.querySelector("[data-transcript-prose]")!.compareDocumentPosition(band) &
						Node.DOCUMENT_POSITION_FOLLOWING,
				},
			).toStrictEqual(
				{
					isLastRecord: true,
					recordText: true,
					precedesActions: Node.DOCUMENT_POSITION_FOLLOWING,
					followsContent: Node.DOCUMENT_POSITION_FOLLOWING,
				},
			);
		},
	);

	it("renders nothing when the user's message is the last entry", () =>
	{
		const container = renderChat(
			[...TWO_TURNS, user("u-3", "Third fabricated prompt", "2026-11-09T08:02:00.000Z")],
			BAND,
		);
		expect(bands(container)).toStrictEqual([]);
	});

	it("renders nothing without an advisory", () =>
	{
		expect(bands(renderChat(TWO_TURNS, undefined))).toStrictEqual([]);
	});
});

describe("SessionChat auto-archive hold line", () =>
{
	const holdLines = (container: HTMLElement) =>
		Array.from(container.querySelectorAll("[role=status][aria-live=polite][data-find-omitted]"));

	it.each<[AutoArchiveHold, string]>([
		[
			{
				reason: "running",
			},
			"This session will be archived automatically when Claude finishes working.",
		],
		[
			{
				reason: "pinned",
			},
			"This session is pinned, so it won’t be archived automatically.",
		],
		[
			{
				reason: "losable_work",
				detail: "loop",
			},
			"This session will be archived automatically when its scheduled loop ends.",
		],
		[
			{
				reason: "losable_work",
				detail: "live_pane",
			},
			"This session still has live work, so it isn’t being archived automatically yet.",
		],
		[
			{
				reason: "live_children",
			},
			"This session will be archived automatically once its nested sessions are archived.",
		],
		[
			{
				reason: "live_children",
				detail: "pinned",
			},
			"A nested session is pinned, so this session won’t be archived automatically.",
		],
		[
			{
				reason: "on_screen",
			},
			"This session will be archived automatically after you leave it.",
		],
		[
			{
				reason: "awaiting_input",
			},
			"Claude is waiting for your reply, so automatic archiving is paused.",
		],
	])("draws %o under the last reply", (hold, copy) =>
	{
		const container = renderChat(TWO_TURNS, undefined, false, hold);
		const lines = holdLines(container);
		expect(
			lines.map((line) => (
			{
				tag: line.tagName,
				text: line.textContent,
				className: line.className,
				keepsPin: line.getAttribute("data-transcript-keeps-pin"),
				inLastReply:
					line.closest("[data-record-index]") ===
					Array.from(container.querySelectorAll("[data-record-index]")).at(-1),
			})),
		).toStrictEqual([
			{
				tag: "DIV",
				text: copy,
				className: "max-w-full text-footnote min-w-0 text-secondary",
				keepsPin: null,
				inLastReply: true,
			},
		]);
	});

	const taskHold = (count: number): AutoArchiveHold => (
	{
		reason: "losable_work",
		detail: "background_task",
		count,
	});

	function taskHoldLine(container: HTMLElement)
	{
		const sentence = container.querySelector("[role=status][aria-live=polite][aria-atomic=true]")!;
		const line = sentence.parentElement!;
		const button = line.querySelector("button");
		return {
			className: line.className,
			findOmitted: line.hasAttribute("data-find-omitted"),
			keepsPin: line.getAttribute("data-transcript-keeps-pin"),
			sentence: sentence.textContent,
			statusId: sentence.id,
			button:
				button === null
					? null
					:
						{
							text: button.textContent,
							describedBySentence:
								button.getAttribute("aria-describedby") === sentence.firstElementChild?.id,
							shrinks: !button.classList.contains("shrink-0"),
							disabled: button.disabled,
						},
		};
	}

	it.each([
		[1, "This session will be archived automatically when its background task finishes.", "Stop task and archive"],
		[
			2,
			"This session will be archived automatically when its 2 background tasks finish.",
			"Stop tasks and archive",
		],
	])("offers to stop %i background task(s) and archive only with a live pane", (count, sentence, label) =>
	{
		const line =
		{
			className: "flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5 text-footnote",
			findOmitted: true,
			keepsPin: "",
			sentence,
			statusId: "",
		};
		const control: SessionTaskStop =
		{
			stop: () =>
			{
			},
			stopAll: async () => Promise.resolve(true),
		};
		const live = taskHoldLine(renderChat(TWO_TURNS, undefined, false, taskHold(count), control));
		cleanup();
		const paneless = taskHoldLine(renderChat(TWO_TURNS, undefined, false, taskHold(count)));
		expect(
			{
				live,
				paneless,
			},
		).toStrictEqual(
			{
				live:
				{
					...line,
					button:
					{
						text: label,
						describedBySentence: true,
						shrinks: false,
						disabled: false,
					},
				},
				paneless:
				{
					...line,
					button: null,
				},
			},
		);
	});

	it.each([
		[true, ["stop tasks", "PUT /api/sessions/test-session/archived"]],
		[false, ["stop tasks"]],
	])("archives after the tasks stop, and only then (stopped %s)", async (stopped, expected) =>
	{
		const calls: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async (input, init) =>
			{
				if (input.endsWith("/archived")) calls.push(`${init?.method} ${input}`);
				return Promise.resolve(
					Response.json(
						{
							archived: true,
						},
					),
				);
			}),
		);
		let finish: (stopped: boolean) => void = () =>
		{
		};
		const container = renderChat(
			TWO_TURNS,
			undefined,
			false,
			taskHold(2),
			{
				stop: () =>
				{
				},
				stopAll: async () =>
				{
					calls.push("stop tasks");
					return new Promise<boolean>((resolve) =>
					{
						finish = resolve;
					});
				},
			},
		);
		const button = () => container.querySelector<HTMLButtonElement>("button[aria-describedby]")!;
		fireEvent.click(button());
		const whileStopping =
		{
			calls: [...calls],
			disabled: button().disabled,
		};
		await act(async () =>
		{
			finish(stopped);
			await Promise.resolve();
		});
		expect(
			{
				whileStopping,
				calls,
				disabledAfter: button().disabled,
			},
		).toStrictEqual(
			{
				whileStopping:
				{
					calls: ["stop tasks"],
					disabled: true,
				},
				calls: expected,
				disabledAfter: false,
			},
		);
	});

	it("draws below the transcript when the user's message is the last entry", () =>
	{
		const container = renderChat(
			[...TWO_TURNS, user("u-3", "Third fabricated prompt", "2026-11-09T08:02:00.000Z")],
			undefined,
			false,
			{
				reason: "pinned",
			},
		);
		expect(
			holdLines(container).map((line) => (
			{
				text: line.textContent,
				inRecord: line.closest("[data-record-index]") !== null,
			})),
		).toStrictEqual([
			{
				text: "This session is pinned, so it won’t be archived automatically.",
				inRecord: false,
			},
		]);
	});
});

describe("SessionChat session notice line", () =>
{
	const message = "Your computer went to sleep while Claude was working. Claude couldn’t pick up where it left off.";
	const detail =
		"Claude was working on this when your computer went to sleep at 4:01 AM and hasn’t made progress since it woke up.";

	it.each([
		["under the last reply, over the compact line", TWO_TURNS, true],
		[
			"below the transcript when the user's message is the last entry",
			[...TWO_TURNS, user("u-3", "Third fabricated prompt", "2026-11-09T08:02:00.000Z")],
			false,
		],
	])("draws %s, with its detail on demand", async (_, records, inRecord) =>
	{
		const calls: string[] = [];
		const container = renderChat(
			records,
			BAND,
			false,
			undefined,
			null,
			{
				message,
				detail,
				actions: [
					{
						label: "Continuing…",
						onAction: () => calls.push("continue"),
						busy: true,
					},
					{
						label: "Dismiss",
						onAction: () => calls.push("dismiss"),
					},
				],
				focusComposer: () => calls.push("focus composer"),
			},
		);
		const sentence = container.querySelector("[role=status][aria-live=polite][aria-atomic=true]")!;
		const line = sentence.parentElement!;
		const [continuing, dismiss] = line.querySelectorAll<HTMLButtonElement>("[data-cds=TextLink]");
		if (continuing === undefined || dismiss === undefined) throw new Error("expected two actions");
		const summary =
		{
			className: line.className,
			sentence: sentence.textContent,
			inRecord: line.closest("[data-record-index]") !== null,
			compactLines: bands(container).filter((band) => band !== line).length,
			describedBySentence: dismiss.getAttribute("aria-describedby") === sentence.id,
			actions: [continuing, dismiss].map((action) => [
				action.textContent,
				action.disabled,
				action.getAttribute("aria-busy"),
			]),
		};
		await act(async () =>
		{
			fireEvent.click(sentence.querySelector("button")!);
			await Promise.resolve();
		});
		const popup = document.querySelector("[role=dialog]")?.textContent;
		dismiss.focus();
		fireEvent.click(continuing);
		fireEvent.click(dismiss);

		expect(
			{
				summary,
				popup,
				calls,
			},
		).toStrictEqual(
			{
				summary:
				{
					className: "epitaxy-hint-fade-in flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-footnote",
					sentence: message,
					inRecord,
					compactLines: 0,
					describedBySentence: true,
					actions: [
						["Continuing…", true, "true"],
						["Dismiss", false, null],
					],
				},
				popup: detail,
				calls: ["focus composer", "dismiss"],
			},
		);
	});
});
