// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {AutoModeSetupBand, ReinviteTip} from "../src/components/auto-mode-setup-band";
import {ReinviteTipProvider} from "../src/components/reinvite-tip-provider";
import {preloadSessionDockExtras} from "../src/components/session-dock-extras-entry";
import {SessionChat} from "../src/components/session-chat";
import type {AutoSetupBandInput, ReinviteTipInput} from "../src/lib/auto-mode-setup-band";
import {processTranscript} from "../src/lib/transcript";
import {stubClaudeEvents} from "./helpers/fake-claude-events";
import {stubSettings} from "./helpers/fake-settings";

stubSettings({});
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

const NOW = 1_800_000_000_000;
const ELIGIBLE: AutoSetupBandInput =
{
	setup:
	{
		offered: true,
		setupComplete: false,
		denials: 5,
		dismissed: false,
		snoozedUntil: 0,
	},
	autoModeIsDefault: true,
	paneWritable: true,
	effectiveMode: "auto",
	sessionHistoryCount: 3,
	bandSeen: false,
	coachSeenAt: 0,
	now: NOW,
};
const MESSAGE = "Auto mode works better when it knows your environment. Takes about a minute.";

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function childAt(parent: Element, index: number): Element
{
	const child = parent.children.item(index);
	if (child === null) throw new Error(`No child ${index} under ${parent.outerHTML}`);
	return child;
}

function renderBand(input: AutoSetupBandInput | null = ELIGIBLE)
{
	const sendLive = vi.fn<(prompt: string) => void>();
	const markSeen = vi.fn<() => void>();
	const view = render(<AutoModeSetupBand input={input} sendLive={sendLive} markSeen={markSeen} />);
	return {
		...view,
		sendLive,
		markSeen,
	};
}

describe("AutoModeSetupBand", () =>
{
	it("draws upstream's neutral cds Banner card with the Trust icon, a secondary Start and a Dismiss", () =>
	{
		const {container} = renderBand();
		const root = childAt(container, 0);
		const card = childAt(root, 0);
		const [iconSlot, body, dismissSlot] = [childAt(card, 0), childAt(card, 1), childAt(card, 2)];
		const [words, actions] = [childAt(body, 0), childAt(body, 1)];
		const wordsRow = childAt(words, 0);
		const start = childAt(actions, 0);
		expect(
			{
				root: [root.getAttribute("role"), root.getAttribute("aria-live"), root.className, root.children.length],
				card: [
					card.getAttribute("data-cds"),
					card.getAttribute("data-banner-variant"),
					card.getAttribute("data-composer-keyline"),
					card.getAttribute("role"),
				],
				icon: [iconSlot.className, childAt(iconSlot, 0).getAttribute("class")],
				words: [wordsRow.className, childAt(wordsRow, 0).className, words.textContent],
				start: [
					start.getAttribute("data-cds"),
					start.getAttribute("aria-label"),
					start.textContent,
					actions.children.length,
				],
				dismiss: childAt(dismissSlot, 0).getAttribute("aria-label"),
				oldShell: container.querySelectorAll(".bg-alpha-1").length,
			},
		).toStrictEqual(
			{
				root: ["status", "polite", "w-full band-enter", 1],
				card: ["Banner", "neutral", "glyph", null],
				icon: [
					"flex min-h-[1lh] shrink-0 items-center ms-[4px] -me-[4px] text-secondary",
					"lucide lucide-shield-check",
				],
				words: ["flex flex-wrap items-baseline gap-x-2.5 gap-y-0.75", "min-w-0", MESSAGE],
				start: ["Button", null, "Start", 1],
				dismiss: "Dismiss",
				oldShell: 0,
			},
		);
	});

	it("marks itself seen once when it first shows, and stays up for this mount", () =>
	{
		const {rerender, markSeen, sendLive} = renderBand();
		rerender(
			<AutoModeSetupBand
				input={
				{
					...ELIGIBLE,
					bandSeen: true,
				}}
				sendLive={sendLive}
				markSeen={markSeen}
			/>,
		);
		expect([markSeen.mock.calls.length, screen.queryByText(MESSAGE)?.tagName]).toStrictEqual([1, "SPAN"]);
	});

	it("renders nothing on a later mount once seen", () =>
	{
		const {container, markSeen} = renderBand(
			{
				...ELIGIBLE,
				bandSeen: true,
			},
		);
		expect([container.innerHTML, markSeen.mock.calls.length]).toStrictEqual(["", 0]);
	});

	it("types /auto-mode-setup into the pane on Start, then hides", () =>
	{
		const {container, sendLive} = renderBand();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Start",
				},
			),
		);
		expect([sendLive.mock.calls, container.innerHTML]).toStrictEqual([[["/auto-mode-setup"]], ""]);
	});

	it("hides on Dismiss without typing anything", () =>
	{
		const {container, sendLive} = renderBand();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Dismiss",
				},
			),
		);
		expect([sendLive.mock.calls, container.innerHTML]).toStrictEqual([[], ""]);
	});

	it("renders nothing once setup is complete, or before its state loads", () =>
	{
		const complete = renderBand(
			{
				...ELIGIBLE,
				setup:
				{
					...ELIGIBLE.setup,
					setupComplete: true,
				},
			},
		);
		const html = complete.container.innerHTML;
		const calls = complete.markSeen.mock.calls.length;
		complete.unmount();
		const loading = renderBand(null);
		expect([html, calls, loading.container.innerHTML]).toStrictEqual(["", 0, ""]);
	});
});

const TIP_MESSAGE = "Auto mode works better when it knows your environment.";
const TIP_ELIGIBLE: ReinviteTipInput =
{
	setup: ELIGIBLE.setup,
	autoModeIsDefault: true,
	paneWritable: true,
	effectiveMode: "auto",
	bandSeenBeforeMount: true,
	tipSeen: false,
};
const TIP_SEEN: ReinviteTipInput =
{
	...TIP_ELIGIBLE,
	tipSeen: true,
};

describe("ReinviteTip", () =>
{
	it("draws upstream's tip, marks it seen once, stays up, and types /auto-mode-setup on Start", () =>
	{
		const sendLive = vi.fn<(prompt: string) => void>();
		const markSeen = vi.fn<() => void>();
		const tip = (input: ReinviteTipInput, tipKey = "session-1:call-1") => (
			<ReinviteTip input={input} tipKey={tipKey} sendLive={sendLive} markSeen={markSeen} />
		);
		const first = render(tip(TIP_ELIGIBLE));
		first.rerender(tip(TIP_SEEN));
		const root = childAt(first.container, 0);
		const [words, start] = [childAt(root, 0), childAt(root, 1)];
		fireEvent.click(start);
		const drawn =
		{
			root: [root.tagName, root.className, root.children.length],
			words: [words.tagName, words.className, words.textContent],
			start: [
				start.getAttribute("data-cds"),
				start.getAttribute("data-size"),
				start.getAttribute("data-approval-variant"),
				start.textContent,
			],
		};
		// The transcript is virtualized: the same tip scrolled back into view is still up.
		first.unmount();
		const scrolledBack = render(tip(TIP_SEEN));
		const remounted = scrolledBack.container.textContent;
		scrolledBack.unmount();
		const later = render(tip(TIP_SEEN, "session-1:call-2"));
		expect(
			{
				drawn,
				remounted,
				later: later.container.innerHTML,
				sent: sendLive.mock.calls,
				marked: markSeen.mock.calls.length,
			},
		).toStrictEqual(
			{
				drawn:
				{
					root: ["DIV", "flex items-center gap-1.25 rounded-sm bg-surface-1 px-lg py-md", 2],
					words: ["SPAN", "text-body text-secondary min-w-0 flex-1", TIP_MESSAGE],
					start: ["Button", "sm", "secondary", "Start"],
				},
				remounted: `${TIP_MESSAGE}Start`,
				later: "",
				sent: [["/auto-mode-setup"]],
				marked: 1,
			},
		);
	});

	it("waits for a visible document before it counts as seen", () =>
	{
		const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		const markSeen = vi.fn<() => void>();
		render(
			<ReinviteTip
				input={TIP_ELIGIBLE}
				tipKey="session-2:call-1"
				sendLive={vi.fn<(prompt: string) => void>()}
				markSeen={markSeen}
			/>,
		);
		const whileHidden = markSeen.mock.calls.length;
		visibility.mockReturnValue("visible");
		fireEvent(document, new Event("visibilitychange"));
		expect([whileHidden, markSeen.mock.calls.length]).toStrictEqual([0, 1]);
	});
});

function promptRecord(uuid: string): unknown
{
	return {
		type: "user",
		uuid,
		message:
		{
			role: "user",
			content: "Continue",
		},
	};
}

function callRecords(id: string): unknown[]
{
	return [
		{
			type: "assistant",
			uuid: `assistant-${id}`,
			message:
			{
				id: `message-${id}`,
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id,
						name: "Bash",
						input:
						{
							command: "true",
						},
					},
				],
			},
		},
		{
			type: "user",
			uuid: `result-${id}`,
			toolDenialKind: "automode-blocked",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: id,
						content: "Denied",
						is_error: true,
					},
				],
			},
		},
	];
}

describe("ReinviteTipProvider", () =>
{
	it("puts the tip after the group holding the first denial since mount, only when the band was seen by then", async () =>
	{
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
		vi.stubGlobal("innerHeight", 4000);
		// The tip is a lazy chunk, warmed when the session page goes idle.
		await preloadSessionDockExtras();
		const posted: unknown[] = [];
		const dismissals: Record<string, number> = {};
		vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
		{
			if (url.startsWith("/api/auto-mode-setup"))
				return Response.json(
					{
						...ELIGIBLE.setup,
						autoModeIsDefault: true,
						sessionHistoryCount: 3,
					},
				);
			if (init?.method === "POST")
			{
				posted.push(JSON.parse(String(init.body)));
				dismissals["auto-reinvite-first-block:"] = 1;
			}
			return Response.json(
				{
					dismissals,
				},
			);
		});
		const history = callRecords("old");
		const live = [
			...history,
			promptRecord("prompt-2"),
			...callRecords("new"),
			promptRecord("prompt-3"),
			...callRecords("newer"),
		];
		const page = (client: QueryClient, sessionId: string, records: unknown[]) =>
		{
			const {lines, toolResultMap} = processTranscript(records);
			return (
				<QueryClientProvider client={client}>
					<ReinviteTipProvider
						sessionId={sessionId}
						cwd="/tmp/test"
						paneWritable
						effectiveMode="auto"
						lines={lines}
						toolResultMap={toolResultMap}
						sendLive={vi.fn<(prompt: string) => void>()}
					>
						<SessionChat sessionId={sessionId} lines={lines} toolResultMap={toolResultMap} />
					</ReinviteTipProvider>
				</QueryClientProvider>
			);
		};
		// Each tip on the page, by the record index of the transcript row it sits in.
		const shown = () =>
			screen
				.queryAllByText(TIP_MESSAGE)
				.map((tip) => tip.closest("[data-record-index]")?.getAttribute("data-record-index"));
		const visit = async (sessionId: string) =>
		{
			const client = new QueryClient();
			const view = render(page(client, sessionId, history));
			await waitFor(() =>
			{
				expect(client.getQueryData(["home-dismissals"])).toBeDefined();
			});
			// The band burning its one-shot during this mount does not make it seen before the mount.
			client.setQueryData(
				["home-dismissals"],
				{
					dismissals:
					{
						...dismissals,
						"auto-setup-band:": 1,
					},
				},
			);
			view.rerender(page(client, sessionId, live));
			await waitFor(() =>
			{
				expect(client.getQueryData(["auto-mode-setup", "/tmp/test"])).toBeDefined();
			});
			return view;
		};
		const unseen = await visit("session-3");
		const burnedDuringMount = shown();
		unseen.unmount();
		dismissals["auto-setup-band:"] = 1;
		await visit("session-4");
		await waitFor(() =>
		{
			expect(posted).toHaveLength(1);
		});
		expect([burnedDuringMount, shown(), posted]).toStrictEqual([
			[],
			["3"],
			[
				{
					sessionId: "auto-reinvite-first-block:",
				},
			],
		]);
	});
});
