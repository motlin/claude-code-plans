// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {useRegisterSubagentPane} from "../src/components/panes/subagent-pane-entry";
import {TileHost} from "../src/components/panes/tile-host";
import {SettingsProvider} from "../src/components/settings-provider";
import {sessionQueryKeys, type TranscriptData} from "../src/lib/api/sessions";
import
{
	defaultPaneLayout,
	loadSubagentPaneAgent,
	openPane,
	savePaneLayout,
	saveSubagentPaneAgent,
} from "../src/lib/pane-layout";
import {requestSubagentFocus} from "../src/lib/subagent-focus-requests";
import {extractAgentPrompts, type Subagent} from "../src/lib/subagents";
import {installLocalStorage} from "./fake-storage";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubClaudeEvents();

const SESSION_ID = "parent-session";

const PROMPT = "Audit every pane registration and report which kinds have no renderer.";

const SUBAGENTS: Subagent[] = [
	{
		id: "agent-a1",
		sessionId: SESSION_ID,
		projectId: "project",
		parentAgentId: null,
		agentType: "Explore",
		attributionAgent: null,
		slug: null,
		description: "Audit pane registrations",
		model: "claude-fable-5-1",
		startedAt: "2026-09-30T10:00:00.000Z",
		finishedAt: null,
	},
	{
		id: "agent-b2",
		sessionId: SESSION_ID,
		projectId: "project",
		parentAgentId: null,
		agentType: "Plan",
		attributionAgent: null,
		slug: null,
		description: "Plan the follow-up",
		model: null,
		startedAt: "2026-09-30T10:01:00.000Z",
		finishedAt: "2026-09-30T10:02:00.000Z",
	},
];

const PARENT_RECORDS = [
	{
		type: "assistant",
		timestamp: "2026-09-30T10:00:00.000Z",
		sessionId: SESSION_ID,
		message:
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id: "toolu_1",
					name: "Agent",
					input:
					{
						description: "Audit pane registrations",
						prompt: PROMPT,
						subagent_type: "Explore",
					},
				},
			],
		},
	},
	{
		type: "user",
		timestamp: "2026-09-30T10:00:30.000Z",
		sessionId: SESSION_ID,
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: "toolu_1",
					content: "Done.\nagentId: a1 (use SendMessage)",
				},
			],
		},
	},
];

const PROMPTS = extractAgentPrompts(PARENT_RECORDS);

const EMPTY_TRANSCRIPT: TranscriptData =
{
	records: [],
	byteOffset: 0,
	startIndex: 0,
	precedingMessageCount: 0,
	hiddenUuids: [],
	cuts: [],
	chainVersion: "v1",
	chapters: [],
	goalRows: [],
};

class FakeObserver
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

function Harness({sessionLive}: {sessionLive: boolean | null})
{
	useRegisterSubagentPane(
		{
			sessionId: SESSION_ID,
			subagents: SUBAGENTS,
			prompts: PROMPTS,
			sessionLive,
		},
	);
	return null;
}

function renderPane(
	transcripts: ReadonlyMap<string, TranscriptData> = new Map(),
	sessionLive: boolean | null = null,
): void
{
	const queryClient = new QueryClient(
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
	for (const agent of SUBAGENTS)
		queryClient.setQueryData(sessionQueryKeys.transcript(agent.id), transcripts.get(agent.id) ?? EMPTY_TRANSCRIPT);
	render(
		<QueryClientProvider client={queryClient}>
			<SettingsProvider>
				<TileHost
					sessionId={SESSION_ID}
					onExpandWithoutPane={() =>
					{
					}}
				>
					<Harness sessionLive={sessionLive} />
				</TileHost>
			</SettingsProvider>
		</QueryClientProvider>,
	);
}

function pane(): HTMLElement
{
	return screen.getByRole(
		"region",
		{
			name: "Subagents",
		},
	);
}

function header(): HTMLElement
{
	const element = pane().querySelector<HTMLElement>("[data-subagent-header]");
	if (element === null) throw new Error("missing Subagent pane header");
	return element;
}

beforeEach(() =>
{
	installLocalStorage();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.stubGlobal("IntersectionObserver", FakeObserver);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: 1200,
				height: 800,
			},
		),
	);
	// jsdom lays nothing out; report a prompt taller than its 16rem clamp.
	vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(600);
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(256);
	savePaneLayout(SESSION_ID, openPane(defaultPaneLayout(), "subagents"));
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("extractAgentPrompts", () =>
{
	it("maps each finished Agent call's agent id to the prompt it was given", () =>
	{
		expect([...extractAgentPrompts(PARENT_RECORDS)]).toEqual([["agent-a1", PROMPT]]);
	});
});

describe("Subagent pane", () =>
{
	it("shows the focused agent with upstream's header, model footnote, clamped prompt and empty activity", () =>
	{
		saveSubagentPaneAgent(SESSION_ID, "agent-a1");
		renderPane();
		const region = within(pane());
		const headerRow = within(header());

		expect(
			{
				controls: headerRow.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
				title: headerRow.getByRole("heading").textContent,
				titleClasses: headerRow.getByRole("heading").className.split(" "),
				footnote: region.getByText(/^Model /).textContent,
				prompt: region.getByText(PROMPT).closest("[data-subagent-prompt]")?.getAttribute("data-clamped"),
				showMore: region
					.getByRole(
						"button",
						{
							name: "Show more",
						},
					)
					.getAttribute("aria-expanded"),
				activity: region.getByText("No activity yet").tagName,
			},
		).toEqual(
			{
				controls: ["Back", "Expand", "Close", "Move Subagents"],
				title: "Audit pane registrations",
				titleClasses: [
					"block",
					"min-w-0",
					"truncate",
					"px-1",
					"text-body",
					"font-control-regular",
					"text-primary",
					"select-none",
				],
				footnote: "Model Fable 5.1",
				prompt: "true",
				showMore: "false",
				activity: "P",
			},
		);
	});

	it("expands the prompt with Show more", () =>
	{
		saveSubagentPaneAgent(SESSION_ID, "agent-a1");
		renderPane();
		fireEvent.click(
			within(pane()).getByRole(
				"button",
				{
					name: "Show more",
				},
			),
		);

		expect(
			{
				clamped: within(pane())
					.getByText(PROMPT)
					.closest("[data-subagent-prompt]")
					?.getAttribute("data-clamped"),
				showMore: within(pane()).queryByRole(
					"button",
					{
						name: "Show more",
					},
				),
			},
		).toEqual(
			{
				clamped: "false",
				showMore: null,
			},
		);
	});

	it("Back returns to the subagents list, and picking a row focuses that agent", () =>
	{
		saveSubagentPaneAgent(SESSION_ID, "agent-a1");
		renderPane();
		fireEvent.click(
			within(pane()).getByRole(
				"button",
				{
					name: "Back",
				},
			),
		);
		const list = within(pane())
			.getAllByRole(
				"button",
				{
					name: /^Open subagent /,
				},
			)
			.map((row) => row.textContent);
		const afterBack = loadSubagentPaneAgent(SESSION_ID);
		fireEvent.click(
			within(pane()).getByRole(
				"button",
				{
					name: "Open subagent Plan the follow-up",
				},
			),
		);

		expect(
			{
				list,
				afterBack,
				afterPick: loadSubagentPaneAgent(SESSION_ID),
				title: within(header()).getByRole("heading").textContent,
				footnote: within(pane()).queryByText(/^Model /),
			},
		).toEqual(
			{
				list: ["Audit pane registrations", "Plan the follow-up"],
				afterBack: null,
				afterPick: "agent-b2",
				title: "Plan the follow-up",
				footnote: null,
			},
		);
	});
	// A launched agent's task id has no `agent-` prefix; its subagent's index id, from the file name, has it.
	it("focuses the agent a Background tasks row requests while the pane is already open", () =>
	{
		renderPane();
		const before = within(header()).getByRole("heading").textContent;
		act(() =>
		{
			requestSubagentFocus(SESSION_ID, "b2");
		});

		expect(
			{
				before,
				after: within(header()).getByRole("heading").textContent,
				activity: within(pane()).queryByText("No activity yet")?.tagName,
				saved: loadSubagentPaneAgent(SESSION_ID),
			},
		).toEqual(
			{
				before: "Subagents",
				after: "Plan the follow-up",
				activity: "P",
				saved: "b2",
			},
		);
	});

	it("opens on the agent requested before the pane mounts, or saved in the layout, whichever form its id has", () =>
	{
		const opened = (focus: typeof requestSubagentFocus, agentId: string) =>
		{
			focus(SESSION_ID, agentId);
			renderPane();
			const facts =
			{
				title: within(header()).getByRole("heading").textContent,
				prompt: within(pane()).queryByText(PROMPT)?.textContent,
				activity: within(pane()).queryByText("No activity yet")?.tagName,
			};
			cleanup();
			return facts;
		};
		const transcript =
		{
			title: "Audit pane registrations",
			prompt: PROMPT,
			activity: "P",
		};

		expect(
			{
				requestedTaskId: opened(requestSubagentFocus, "a1"),
				requestedIndexId: opened(requestSubagentFocus, "agent-a1"),
				savedTaskId: opened(saveSubagentPaneAgent, "a1"),
				savedIndexId: opened(saveSubagentPaneAgent, "agent-a1"),
			},
		).toStrictEqual(
			{
				requestedTaskId: transcript,
				requestedIndexId: transcript,
				savedTaskId: transcript,
				savedIndexId: transcript,
			},
		);
	});

	it("settles the agent's unanswered call only once its session is known to have no Claude open", () =>
	{
		const records = [
			{
				type: "assistant",
				uuid: "agent-read",
				message:
				{
					id: "msg-agent-read",
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_read",
							name: "Read",
							input:
							{
								file_path: "/tmp/test/example.txt",
							},
						},
					],
				},
			},
		];
		const outcome = (sessionLive: boolean | null) =>
		{
			saveSubagentPaneAgent(SESSION_ID, "agent-a1");
			renderPane(
				new Map([
					[
						"agent-a1",
						{
							...EMPTY_TRANSCRIPT,
							records,
						},
					],
				]),
				sessionLive,
			);
			const text = pane()
				.querySelector("[data-tool-row]")
				?.textContent.match(/Stopped|running/)?.[0];
			cleanup();
			return text;
		};

		expect(
			{
				ended: outcome(false),
				live: outcome(true),
				unknown: outcome(null),
			},
		).toStrictEqual(
			{
				ended: "Stopped",
				live: "running",
				unknown: "running",
			},
		);
	});

	// Upstream's agent pane renders the same TurnStatus transcript as the main chat, so a
	// failed row reads "Reading … Failed", never the classic danger "Failed to read".
	it("draws a failed Read in the agent's activity with the transcript's running shape", () =>
	{
		const records = [
			{
				type: "user",
				uuid: "agent-prompt",
				message:
				{
					role: "user",
					content: PROMPT,
				},
			},
			{
				type: "assistant",
				uuid: "agent-read",
				message:
				{
					id: "msg-agent-read",
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_read",
							name: "Read",
							input:
							{
								file_path: "/nonexistent/upstream-sync.txt",
							},
						},
					],
				},
			},
			{
				type: "user",
				uuid: "agent-read-result",
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "toolu_read",
							content: "<tool_use_error>Fabricated failure</tool_use_error>",
							is_error: true,
						},
					],
				},
			},
		];
		saveSubagentPaneAgent(SESSION_ID, "agent-a1");
		renderPane(
			new Map([
				[
					"agent-a1",
					{
						...EMPTY_TRANSCRIPT,
						records,
					},
				],
			]),
		);
		const row = pane().querySelector("[data-tool-row]");
		const label = row?.querySelector('[id$="-label"]');
		const outcome = row?.querySelector('[id$="-outcome"]');

		expect(
			{
				label: label?.textContent,
				labelDanger: [label, ...(label?.querySelectorAll("*") ?? [])].some((element) =>
					(element?.getAttribute("class") ?? "").split(" ").includes("text-danger"),
				),
				meta: row?.querySelector('[id$="-meta"]')?.textContent,
				outcome: outcome?.textContent,
				outcomeClass: outcome?.className,
			},
		).toStrictEqual(
			{
				label: "Reading",
				labelDanger: false,
				meta: "upstream-sync.txt",
				outcome: "Failed",
				outcomeClass: "shrink-0 text-body text-danger",
			},
		);
	});
});
