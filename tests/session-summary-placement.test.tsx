// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
	useNavigate,
	useRouterState,
} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {pendingQuestionQueryOptions} from "../src/lib/api/pending-question";
import {pendingPlanQueryOptions} from "../src/lib/api/pending-plan";
import {clearApprovalAnswered, markApprovalAnswered} from "../src/lib/answered-approvals";
import {clearComposerQueues} from "../src/lib/composer-queue";
import {clearSentQuestionCard} from "../src/lib/question-card-store";
import {releaseAnswered} from "../src/lib/answered-sessions";
import {SessionPage} from "../src/components/session-page";
import {SettingsProvider} from "../src/components/settings-provider";
import {STORAGE_KEYS} from "../src/components/settings-context";
import {ToastProvider} from "../src/components/toast";
import {ClaudeEventsProvider} from "../src/components/claude-events-provider";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import {type PlanDetail, planQueryOptions} from "../src/lib/api/plans";
import
{
	recentSessionsInfiniteQueryOptions,
	sessionDetailQueryOptions,
	sessionOpenInQueryOptions,
	sessionSubagentsQueryOptions,
	transcriptQueryOptions,
	type SessionDetailData,
} from "../src/lib/api/sessions";
import {usageQueryOptions} from "../src/lib/api/usage";
import type {PaneKind} from "../src/lib/pane-layout";
import type {Subagent} from "../src/lib/subagents";
import {__unreadStoreTesting} from "../src/lib/unread-store";
import {preloadSessionPageChunks} from "./session-page-chunks";
import {installLocalStorage} from "./fake-storage";
import {findWaitingCard} from "../src/lib/question-landing";
import {showLazyChunks} from "./helpers/lazy-chunks";

// The deferred chunks these tests render, loaded up front as the page warms them before first use.
beforeAll(async () =>
{
	await preloadSessionPageChunks();
});

vi.mock(import("../src/lib/hmr-persist"), async (importOriginal) => (
{
	...(await importOriginal()),
	hmrPersist: <T,>(_key: string, initialize: () => T): T => initialize(),
}));

const SESSION_ID = "8f0c2c7e-1111-4222-8333-944445555666";
const OTHER_SESSION_ID = "8f0c2c7e-1111-4222-8333-944445555777";
const TITLE = "Sync fork with upstream";
const SUMMARY = "Rebased the fork onto upstream and resolved three conflicts.";
const PROJECT_PATH = "/Users/alice/projects/avalonlogs";

const detail: SessionDetailData =
{
	title: TITLE,
	projectName: "avalonlogs",
	projectId: "-Users-alice-projects-avalonlogs",
	homeRoot: "/Users/alice",
	imageRoots: [],
	archived: false,
	summary: SUMMARY,
	projectPath: PROJECT_PATH,
	gitBranch: "alice/sync-upstream",
	cwd: PROJECT_PATH,
	gitSha: null,
	gitClean: null,
	messageCount: 1,
	pendingTaskCount: 0,
	viewedState:
	{
		currentMessageIndex: 0,
		lastViewedMessageIndex: 0,
		reviewTargetMessageIndex: 0,
		newMessageCount: 0,
		viewedInCcp: true,
		viewedInHerdr: false,
		viewedAnywhere: true,
	},
};

function attributesOf(element: Element | null | undefined): Record<string, string> | null
{
	if (element === null || element === undefined) return null;
	return Object.fromEntries([...element.attributes].map((attribute) => [attribute.name, attribute.value]));
}

function subagent(id: string): Subagent
{
	return {
		id,
		sessionId: SESSION_ID,
		projectId: detail.projectId,
		parentAgentId: null,
		agentType: "Explore",
		attributionAgent: null,
		slug: null,
		description: `Fabricated subagent ${id}`,
		model: null,
		startedAt: null,
		finishedAt: null,
	};
}

class TestResizeObserver
{
	observe(): void
	{
	}
	unobserve(): void
	{
	}
	disconnect(): void
	{
	}
}

class TestEventSource extends EventTarget
{
	readonly close = vi.fn<() => void>();
	onerror: ((event: Event) => void) | null = null;
}

class TestIntersectionObserver
{
	observe(): void
	{
	}
	unobserve(): void
	{
	}
	disconnect(): void
	{
	}
	takeRecords(): IntersectionObserverEntry[]
	{
		return [];
	}
}

async function flush()
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

function newQueryClient(): QueryClient
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
					staleTime: Infinity,
					gcTime: Infinity,
					refetchOnMount: false,
				},
			},
		},
	);
	queryClient.setQueryData(
		herdrPanesQueryOptions.queryKey,
		{
			panes: [],
			writesEnabled: false,
		},
	);
	queryClient.setQueryData(
		sessionOpenInQueryOptions(SESSION_ID).queryKey,
		{
			cwd: PROJECT_PATH,
			bridgeSessionId: null,
			remoteControl: null,
			remoteHistory: null,
			githubUrl: null,
		},
	);
	return queryClient;
}

async function renderInRouter(
	queryClient: QueryClient,
	content: ReactNode | (() => ReactNode),
	initialSessionId: string = SESSION_ID,
)
{
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<SettingsProvider>
						<ClaudeEventsProvider>
							<ToastProvider>{typeof content === "function" ? content() : content}</ToastProvider>
						</ClaudeEventsProvider>
					</SettingsProvider>
				</QueryClientProvider>
			),
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute,
			history: createMemoryHistory(
				{
					initialEntries: [`/session/${initialSessionId}`],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
	await screen.findByTestId("session-titlebar");
	await flush();
}

function seedSession(
	queryClient: QueryClient,
	sessionId: string,
	data: SessionDetailData,
	subagents: Subagent[],
	extraRecords: Record<string, unknown>[] = [],
)
{
	queryClient.setQueryData(
		sessionOpenInQueryOptions(sessionId).queryKey,
		{
			cwd: PROJECT_PATH,
			bridgeSessionId: null,
			remoteControl: null,
			remoteHistory: null,
			githubUrl: null,
		},
	);
	queryClient.setQueryData(sessionDetailQueryOptions(sessionId).queryKey, data);
	queryClient.setQueryData(
		transcriptQueryOptions(sessionId).queryKey,
		{
			records: [
				{
					type: "user",
					uuid: "u1",
					sessionId,
					timestamp: "2026-09-28T10:00:00.000Z",
					message:
					{
						role: "user",
						content: "Fabricated prompt: sync the fork",
					},
				},
				...extraRecords,
			],
			byteOffset: 0,
			startIndex: 0,
			precedingMessageCount: 0,
			hiddenUuids: [],
			cuts: [],
			chainVersion: "v1",
			chapters: [],
			goalRows: [],
		},
	);
	queryClient.setQueryData(sessionSubagentsQueryOptions(sessionId).queryKey, subagents);
}

async function renderSessionPage(
	data: SessionDetailData,
	subagents: Subagent[],
	seed: (queryClient: QueryClient) => void = () =>
	{
	},
	extraRecords: Record<string, unknown>[] = [],
	requestedPane?: PaneKind,
)
{
	const queryClient = newQueryClient();
	seed(queryClient);
	seedSession(queryClient, SESSION_ID, data, subagents, extraRecords);
	await renderInRouter(queryClient, <SessionPage sessionId={SESSION_ID} requestedPane={requestedPane} />);
	return queryClient;
}

/** The session route's shape: one SessionPage instance that follows the URL's id, beside a sidebar row link. */
function RoutedSessionPage({rowSessionId, rowTitle}: {rowSessionId: string; rowTitle: string})
{
	const sessionId = useRouterState(
		{
			select: (state) => state.location.pathname.replace("/session/", ""),
		},
	);
	const navigate = useNavigate();
	return (
		<>
			<nav aria-label="Sessions">
				<a
					href={`/session/${rowSessionId}`}
					onClick={(event) =>
					{
						event.preventDefault();
						void navigate(
							{
								to: `/session/${rowSessionId}` as never,
							},
						);
					}}
				>
					{rowTitle}
				</a>
			</nav>
			<SessionPage sessionId={sessionId} />
		</>
	);
}

beforeEach(() =>
{
	installLocalStorage();
	sessionStorage.clear();
	Element.prototype.scrollIntoView = vi.fn<Element["scrollIntoView"]>();
	vi.stubGlobal("ResizeObserver", TestResizeObserver);
	vi.stubGlobal("EventSource", TestEventSource);
	vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Promise<Response>(() => {})),
	);
	__unreadStoreTesting.reset();
	__unreadStoreTesting.setPersist(async () => Promise.resolve());
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	__unreadStoreTesting.reset();
});

describe("AI summary placement", () =>
{
	it("renders the summary once, as the first transcript row and the title's description", async () =>
	{
		await renderSessionPage(detail, []);

		const rows = screen.getAllByText(SUMMARY);
		const row = rows[0];
		const transcript = row?.parentElement;
		const titleButton = screen.getByRole(
			"button",
			{
				name: `${TITLE}, rename session`,
			},
		);
		const header = screen.getByTestId("session-titlebar").parentElement;

		expect(
			{
				count: rows.length,
				rowIsFirstInTranscript: transcript?.firstElementChild === row,
				rowFollowedByMessages: row?.nextElementSibling?.textContent.includes("sync the fork"),
				inHeader: header?.contains(row ?? null),
				tooltip: titleButton.getAttribute("title"),
				description: titleButton.getAttribute("aria-description"),
			},
		).toStrictEqual(
			{
				count: 1,
				rowIsFirstInTranscript: true,
				rowFollowedByMessages: true,
				inHeader: false,
				tooltip: null,
				description: SUMMARY,
			},
		);
	});

	it("offers Generate AI summary only in the chevron menu", async () =>
	{
		await renderSessionPage(
			{
				...detail,
				summary: null,
			},
			[],
		);

		const headerButton = screen.queryByRole(
			"button",
			{
				name: "Generate AI summary",
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: `More options for ${TITLE}`,
				},
			),
		);
		await flush();

		expect(
			{
				headerButton,
				menuItem: screen.getByRole(
					"menuitem",
					{
						name: "Generate AI summary",
					},
				).textContent,
				summaryRow: screen.queryByTestId("session-summary-row"),
				tooltip: screen
					.getByRole(
						"button",
						{
							name: `${TITLE}, rename session`,
						},
					)
					.getAttribute("title"),
			},
		).toStrictEqual(
			{
				headerButton: null,
				menuItem: "Generate AI summary",
				summaryRow: null,
				tooltip: null,
			},
		);
	});
});

describe("subagents placement", () =>
{
	it("moves the subagent count out of the titlebar into the Background tasks pane", async () =>
	{
		await renderSessionPage(detail, [subagent("a1"), subagent("a2")]);

		const pill = screen.getByTestId("session-titlebar").querySelector('[data-origin-pill="subagents"]');
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await flush();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Background tasks",
				},
			),
		);
		await flush();
		await showLazyChunks();
		const link = await screen.findByRole(
			"link",
			{
				name: "2 subagents",
			},
		);

		expect(
			{
				pill,
				href: link.getAttribute("href"),
				activeBox: screen.queryByRole(
					"region",
					{
						name: "Active subagents",
					},
				),
				links: screen.getAllByText(/subagents?$/).length,
			},
		).toStrictEqual(
			{
				pill: null,
				href: `/session/${SESSION_ID}/subagents`,
				activeBox: null,
				links: 1,
			},
		);
	});
});

describe("plan pane", () =>
{
	async function openViewOptions()
	{
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await flush();
	}

	it("offers no Plan row when the session has no plan", async () =>
	{
		await renderSessionPage(detail, []);
		await openViewOptions();

		expect(
			screen.queryByRole(
				"button",
				{
					name: "Plan",
				},
			),
		).toBeNull();
	});

	it("offers Plan without a plan file when the transcript has ExitPlanMode plan text or todos, as upstream", async () =>
	{
		await renderSessionPage(detail, [], () => {}, [
			{
				type: "assistant",
				uuid: "a-plan",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:01.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_plan",
							name: "ExitPlanMode",
							input:
							{
								plan: "Rebase onto upstream first.",
							},
						},
						{
							type: "tool_use",
							id: "toolu_todos",
							name: "TodoWrite",
							input:
							{
								todos: [
									{
										content: "Rebase",
										status: "in_progress",
										activeForm: "Rebasing",
									},
								],
							},
						},
					],
				},
			},
		]);
		await openViewOptions();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Plan",
				},
			),
		);
		await flush();
		const pane = screen.getByTestId("session-plan-pane");

		expect(
			{
				plan: within(pane).getByText("Rebase onto upstream first.").tagName,
				todos: within(pane)
					.getAllByRole("listitem")
					.map((item) => [item.textContent, item.getAttribute("data-todo-status")]),
			},
		).toStrictEqual(
			{
				plan: "P",
				todos: [["in progressRebase", "in_progress"]],
			},
		);
	});

	it("renders the linked plan's markdown verbatim beside the transcript, as upstream renders plan content", async () =>
	{
		const plan: PlanDetail =
		{
			markdown: "# Fabricated sync plan\n\nRebase the fabricated fork onto upstream.",
			mtime: "2026-09-28T10:00:00.000Z",
			title: "Fabricated sync plan",
		};
		await renderSessionPage(
			{
				...detail,
				planFilename: "fabricated-sync-plan.md",
			},
			[],
			(qc) =>
			{
				qc.setQueryData(planQueryOptions("fabricated-sync-plan").queryKey, plan);
			},
		);
		await openViewOptions();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Plan",
				},
			),
		);
		await flush();
		const pane = screen.getByTestId("session-plan-pane");

		expect(
			{
				headings: within(pane)
					.getAllByRole("heading")
					.map((heading) => [heading.tagName, heading.textContent]),
				body: within(pane).getByText("Rebase the fabricated fork onto upstream.").tagName,
				links: within(pane).queryAllByRole("link"),
			},
		).toStrictEqual(
			{
				headings: [["H1", "Fabricated sync plan"]],
				body: "P",
				links: [],
			},
		);
	});

	it("opens the requested Plan pane on a planless session with upstream's header and empty state", async () =>
	{
		await renderSessionPage(detail, [], () => {}, [], "plan");
		const pane = screen.getByRole(
			"region",
			{
				name: "Plan",
			},
		);
		const before =
		{
			title: pane.querySelector("[data-pane-title]")?.textContent,
			buttons: within(pane)
				.getAllByRole("button")
				.map((button) => button.getAttribute("aria-label")),
			empty: within(pane)
				.getAllByRole("paragraph")
				.map((p) => p.textContent),
		};
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		await flush();
		const expanded = within(
			screen.getByRole(
				"region",
				{
					name: "Plan",
				},
			),
		)
			.getAllByRole("button")
			.map((button) => button.getAttribute("aria-label"));

		expect(
			{
				before,
				expanded,
			},
		).toStrictEqual(
			{
				before:
				{
					title: "Plan",
					buttons: ["Expand", "Close", "Move Plan"],
					empty: ["No plan yet", "Claude writes the plan here as it explores. Keep chatting."],
				},
				expanded: ["Show session", "Close"],
			},
		);
	});
});

describe("SessionPage dock composition", () =>
{
	function arrivalRegionPlacement()
	{
		const element = document.querySelector("[data-approval-arrival-region]");
		return {
			inClusterColumn: element?.parentElement?.parentElement?.hasAttribute("data-approval-cluster-host") ?? false,
			beforeSlot: element?.nextElementSibling?.hasAttribute("data-approval-slot") ?? false,
			inDock: element?.closest("[data-approval-dock]") != null,
			inInlineSlot: element?.closest("[data-inline-approval-slot]") != null,
		};
	}
	const pr =
	{
		number: 100,
		url: "https://github.com/alice/example-repo/pull/100",
		repository: "alice/example-repo",
	};
	function seedUsage(queryClient: QueryClient)
	{
		const now = Date.UTC(2000, 0, 1);
		queryClient.setQueryData(
			usageQueryOptions.queryKey,
			{
				fiveHour: null,
				sevenDay:
				{
					usedPct: 50,
					resetsAt: now / 1000 + 6 * 24 * 3600,
				},
				updatedAt: new Date(now).toISOString(),
				scoped: null,
			},
			{
				updatedAt: now,
			},
		);
	}
	function dockContents()
	{
		return [
			...document.querySelectorAll(
				"[data-session-footer] [data-branch-strip], [data-session-footer] [role=status]:not([data-skill-arg-hint-sr]):not([data-fast-mode-status]):not([data-approval-arrival-region]), [data-session-footer] [data-composer-card], [data-session-footer] [data-approval-card-root]",
			),
		].map((element) =>
			element.hasAttribute("data-approval-card-root")
				? "permission"
				: element.hasAttribute("data-waiting-input-notice")
					? "waiting"
					: element.hasAttribute("data-pull-request-strip")
						? "pr"
						: element.hasAttribute("data-branch-strip")
							? "branch"
							: element.hasAttribute("data-composer-card")
								? "composer"
								: "usage",
		);
	}
	it.each([
		{
			name: "linked PR",
			fields:
			{
				pr,
			},
			order: ["pr", "usage", "composer"],
		},
		{
			name: "status-only PR",
			fields:
			{
				prStatus:
				{
					number: 100,
					state: "open" as const,
				},
			},
			order: ["pr", "usage", "composer"],
		},
		{
			name: "no PR",
			fields: {},
			order: ["usage", "composer"],
		},
	])("renders $name dock parts exactly once in their actual production order", async ({fields, order}) =>
	{
		await renderSessionPage(
			{
				...detail,
				...fields,
			},
			[],
			seedUsage,
		);
		expect(dockContents()).toStrictEqual(order);
	});
	it("renders the working-copy changes strip above the usage chip when the setting is on", async () =>
	{
		localStorage.setItem(STORAGE_KEYS.showChangesStrip, "true");
		await renderSessionPage(detail, [], seedUsage);
		expect(dockContents()).toStrictEqual(["branch", "usage", "composer"]);
	});
	it.each([
		{
			name: "linked PR",
			fields:
			{
				pr,
			},
			order: ["pr", "usage", "composer"],
		},
		{
			name: "no PR",
			fields: {},
			order: ["usage", "composer"],
		},
	])(
		"says a $name session needs input only on the working line, docking no waiting notice, as upstream does",
		async ({fields, order}) =>
		{
			await renderSessionPage(
				{
					...detail,
					...fields,
				},
				[],
				(queryClient) =>
				{
					seedUsage(queryClient);
					queryClient.setQueryData(
						recentSessionsInfiniteQueryOptions().queryKey,
						{
							pages: [
								{
									sessions: [
										{
											id: SESSION_ID,
											state: "waiting",
										},
									],
									nextCursor: null,
								},
							],
							pageParams: [null],
						} as never,
					);
				},
			);
			expect(
				{
					dock: dockContents(),
					turnStatus: document
						.querySelector('[data-testid="code-working-line"] [data-cds="TurnStatus"]')
						?.getAttribute("title"),
				},
			).toStrictEqual(
				{
					dock: order,
					turnStatus: "Needs your input",
				},
			);
		},
	);
	it("draws no Needs your input line under a transcript question card when the session is not hook-active", async () =>
	{
		await renderSessionPage(
			detail,
			[],
			(queryClient) =>
			{
				seedUsage(queryClient);
				queryClient.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					{
						pages: [
							{
								sessions: [
									{
										id: SESSION_ID,
										state: "waiting",
									},
								],
								nextCursor: null,
							},
						],
						pageParams: [null],
					} as never,
				);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_question",
								name: "AskUserQuestion",
								input:
								{
									questions: [
										{
											question: "Ship it?",
											options: [
												{
													label: "Yes",
												},
												{
													label: "No",
												},
											],
										},
									],
								},
							},
						],
					},
				},
			],
		);
		expect(
			{
				card:
					screen.queryByRole(
						"group",
						{
							name: "Ship it?",
						},
					) !== null,
				blocked: document.querySelector('[data-testid="code-working-line"] [data-state="blocked"]') !== null,
				present: document.querySelector('[data-testid="code-working-line"]') !== null,
			},
		).toStrictEqual(
			{
				card: true,
				blocked: false,
				present: false,
			},
		);
	});
	it("draws upstream's blocked line in the tail chrome below a transcript question card when this page watched the turn reach it", async () =>
	{
		let client: QueryClient | undefined;
		const listed = (state: string) => (
		{
			pages: [
				{
					sessions: [
						{
							id: SESSION_ID,
							state,
						},
					],
					nextCursor: null,
				},
			],
			pageParams: [null],
		});
		await renderSessionPage(
			detail,
			[],
			(queryClient) =>
			{
				client = queryClient;
				seedUsage(queryClient);
				queryClient.setQueryData(recentSessionsInfiniteQueryOptions().queryKey, listed("working") as never);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_question",
								name: "AskUserQuestion",
								input:
								{
									questions: [
										{
											question: "Ship it?",
											options: [
												{
													label: "Yes",
												},
												{
													label: "No",
												},
											],
										},
									],
								},
							},
						],
					},
				},
			],
		);
		act(() =>
		{
			client?.setQueryData(recentSessionsInfiniteQueryOptions().queryKey, listed("waiting") as never);
		});
		await flush();
		const card = screen.getByRole(
			"group",
			{
				name: "Ship it?",
			},
		);
		const lines = document.querySelectorAll('[data-testid="code-working-line"]');
		const line = lines[0];
		expect(
			{
				lines: lines.length,
				blocked:
					line?.querySelector('[data-cds="TurnStatus"][data-state="blocked"]')?.getAttribute("title") ?? null,
				inChrome: line?.closest('[data-testid="transcript-tail-chrome"]') !== null,
				followsCard:
					line !== undefined && (card.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
			},
		).toStrictEqual(
			{
				lines: 1,
				blocked: "Needs your input",
				inChrome: true,
				followsCard: true,
			},
		);
	});
	it("leaves upstream's empty working line in the tail chrome below a transcript plan card when this page watched the turn reach it", async () =>
	{
		let client: QueryClient | undefined;
		const listed = (state: string) => (
		{
			pages: [
				{
					sessions: [
						{
							id: SESSION_ID,
							state,
						},
					],
					nextCursor: null,
				},
			],
			pageParams: [null],
		});
		await renderSessionPage(
			detail,
			[],
			(queryClient) =>
			{
				client = queryClient;
				seedUsage(queryClient);
				queryClient.setQueryData(recentSessionsInfiniteQueryOptions().queryKey, listed("working") as never);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_plan",
								name: "ExitPlanMode",
								input:
								{
									plan: "Rebase onto upstream first.",
								},
							},
						],
					},
				},
			],
		);
		act(() =>
		{
			client?.setQueryData(recentSessionsInfiniteQueryOptions().queryKey, listed("waiting") as never);
		});
		await flush();
		const card = document.querySelector("[data-inline-plan]");
		const line = document.querySelector('[data-testid="code-working-line"]');
		expect(
			{
				present:
					card !== null &&
					line !== null &&
					(card.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
				blocked: line?.querySelector('[data-state="blocked"]') != null,
				children: line?.children.length ?? null,
			},
		).toStrictEqual(
			{
				present: true,
				blocked: false,
				children: 0,
			},
		);
	});
	it("draws upstream's busy Proposing plan row after a hook-only plan card, and drops it once the plan is answered", async () =>
	{
		await renderSessionPage(detail, [], (queryClient) =>
		{
			seedUsage(queryClient);
			seedSessionState(queryClient, "waiting");
			queryClient.setQueryData(
				pendingPlanQueryOptions(SESSION_ID).queryKey,
				{
					pendingPlan:
					{
						toolUseId: "toolu_hook_plan",
						plan: "# Plan: X\n\nbody",
					},
				},
			);
		});
		await flush();
		const proposingRows = () =>
		{
			const card = document.querySelector("[data-inline-plan]");
			return [...document.querySelectorAll("[data-tool-row]")].flatMap((row) =>
			{
				const shimmer = row.querySelector('[data-cds-row] [data-cds="ShimmerText"]');
				if (shimmer === null) return [];
				return [
					{
						text: [...row.querySelectorAll('[data-cds-row] [id$="-label"], [data-cds-row] [id$="-meta"]')]
							.map((part) => part.textContent)
							.join(" "),
						shimmering: shimmer.getAttribute("data-shimmering"),
						afterCard:
							card !== null &&
							(card.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
					},
				];
			});
		};
		const waiting = proposingRows();
		act(() =>
		{
			markApprovalAnswered(SESSION_ID, "toolu_hook_plan");
		});
		await flush();
		const answered = proposingRows();
		clearApprovalAnswered(SESSION_ID, "toolu_hook_plan");
		expect(
			{
				waiting,
				answered,
			},
		).toStrictEqual(
			{
				waiting: [
					{
						text: "Proposing plan Plan: X",
						shimmering: "true",
						afterCard: true,
					},
				],
				answered: [],
			},
		);
	});
	it("draws the permission card inline after the transcript, as upstream's inline approvals, leaving the dock to the PR chip, usage chip and composer", async () =>
	{
		await renderSessionPage(
			{
				...detail,
				pr,
			},
			[],
			(queryClient) =>
			{
				seedUsage(queryClient);
				queryClient.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					{
						pages: [
							{
								sessions: [
									{
										id: SESSION_ID,
										state: "waiting",
										awaitingPermission: true,
									},
								],
								nextCursor: null,
							},
						],
						pageParams: [null],
					} as never,
				);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_waiting",
								name: "Bash",
								input:
								{
									command: "gh pr create --draft",
									description: "Open the draft PR",
								},
							},
						],
					},
				},
			],
		);
		const card = screen.getByRole(
			"group",
			{
				name: "Permission request: run this command",
			},
		);
		expect(
			{
				dock: dockContents(),
				inline: card.closest("[data-inline-permission]") !== null,
				presentation: card.getAttribute("data-approval-presentation"),
				arrivalRegion: arrivalRegionPlacement(),
			},
		).toStrictEqual(
			{
				dock: ["pr", "usage", "composer"],
				inline: true,
				presentation: "card",
				// Upstream's arrival region sits in the cluster column, just before the card slot.
				arrivalRegion:
				{
					inClusterColumn: true,
					beforeSlot: true,
					inDock: false,
					inInlineSlot: true,
				},
			},
		);
	});
	it("draws only the head permission card and lists the CLI's other open ask under it as upstream's Also waiting", async () =>
	{
		await renderSessionPage(
			detail,
			[],
			(queryClient) =>
			{
				seedUsage(queryClient);
				queryClient.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					{
						pages: [
							{
								sessions: [
									{
										id: SESSION_ID,
										state: "waiting",
										awaitingPermission: true,
										pendingPermissionAsks: [
											{
												toolName: "Bash",
												toolInput:
												{
													command: "gh pr create --draft",
													description: "Open the draft PR",
												},
												agentId: null,
												receivedAt: 1,
											},
											{
												toolName: "Bash",
												toolInput:
												{
													command: "ls",
													description: "List files",
												},
												agentId: "agent-x",
												receivedAt: 2,
											},
										],
									},
								],
								nextCursor: null,
							},
						],
						pageParams: [null],
					} as never,
				);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_waiting",
								name: "Bash",
								input:
								{
									command: "gh pr create --draft",
									description: "Open the draft PR",
								},
							},
						],
					},
				},
			],
		);
		const queued = document.querySelector("[data-approval-queued]")?.parentElement?.parentElement;
		expect(
			{
				cards: document.querySelectorAll("[data-approval-card-root]").length,
				ghosts: document.querySelectorAll("[data-approval-card-root] > [aria-hidden=true]:not([data-surface])")
					.length,
				alsoWaiting: [...(queued?.children ?? [])].map((child) => child.textContent),
			},
		).toStrictEqual(
			{
				cards: 1,
				// The inline card never draws ghosts; only the dock does.
				ghosts: 0,
				alsoWaiting: ["Also waiting", "List filesNeeds approval"],
			},
		);
	});

	it("docks an MCP call's permission card above the usage chip and composer, with the plain scroll pill", async () =>
	{
		await renderSessionPage(
			{
				...detail,
				pr,
			},
			[],
			(queryClient) =>
			{
				seedUsage(queryClient);
				queryClient.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					{
						pages: [
							{
								sessions: [
									{
										id: SESSION_ID,
										state: "waiting",
										awaitingPermission: true,
									},
								],
								nextCursor: null,
							},
						],
						pageParams: [null],
					} as never,
				);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_mcp_call_waiting",
								name: "Bash",
								input:
								{
									command: "gh pr create --draft",
									description: "Open the draft PR",
								},
							},
						],
					},
				},
			],
		);
		const card = screen.getByRole(
			"group",
			{
				name: "Permission request: run this command",
			},
		);
		expect(
			{
				dock: dockContents(),
				inline: card.closest("[data-inline-permission]")?.closest("[data-approval-dock]") !== null,
				inlineSlotEmpty: [...document.querySelectorAll("[data-inline-approval-slot]")].every(
					(slot) => slot.querySelector("[data-approval-card-root]") === null,
				),
				presentation: card.getAttribute("data-approval-presentation"),
				arrivalRegion: arrivalRegionPlacement(),
				needsInput: screen.queryByRole(
					"button",
					{
						name: "Needs your input. Scroll to the request",
						hidden: true,
					},
				),
			},
		).toStrictEqual(
			{
				dock: ["pr", "permission", "usage", "composer"],
				inline: true,
				inlineSlotEmpty: true,
				presentation: null,
				// The region moves with the cluster into the dock.
				arrivalRegion:
				{
					inClusterColumn: true,
					beforeSlot: true,
					inDock: true,
					inInlineSlot: false,
				},
				needsInput: null,
			},
		);
	});
	it("previews a pending Edit's change inside the inline permission card", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) =>
				String(input).startsWith("/api/file/")
					? Response.json(
							{
								error: "File not found",
							},
							{
								status: 404,
							},
						)
					: new Promise<Response>(() => {}),
			),
		);
		await renderSessionPage(
			detail,
			[],
			(queryClient) =>
			{
				seedUsage(queryClient);
				queryClient.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					{
						pages: [
							{
								sessions: [
									{
										id: SESSION_ID,
										state: "waiting",
										awaitingPermission: true,
									},
								],
								nextCursor: null,
							},
						],
						pageParams: [null],
					} as never,
				);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_waiting",
								name: "Edit",
								input:
								{
									file_path: "/repo/src/a.ts",
									old_string: "const a = 1;",
									new_string: "const a = 2;",
								},
							},
						],
					},
				},
			],
		);
		const card = screen.getByRole(
			"group",
			{
				name: "Permission request: edit",
			},
		);
		const code = await within(card).findByRole(
			"group",
			{
				name: "Code",
			},
		);
		expect(
			{
				inline: card.closest("[data-inline-permission]") !== null,
				diff: code.querySelector("[data-cds=FileDiff]") !== null,
			},
		).toStrictEqual(
			{
				inline: true,
				diff: true,
			},
		);
	});
	it("moves a finished turn's actions into the always-mounted tail turn and its idle line into the tail chrome", async () =>
	{
		await renderSessionPage(detail, [], seedUsage, [
			{
				type: "assistant",
				uuid: "a1",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:01.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Fabricated reply: rebased cleanly.",
						},
					],
				},
			},
		]);
		const line = document.querySelector('[data-testid="code-working-line"]');
		const lastRow = screen.getAllByTestId("transcript-row").at(-1);
		const tailActions = screen.getByTestId("transcript-tail-actions");
		const copy = document.querySelector("[data-testid=message-actions] button[aria-label=Copy]");
		expect(
			{
				lines: document.querySelectorAll('[data-testid="code-working-line"]').length,
				rowKind: lastRow?.getAttribute("data-perf-row"),
				// Upstream's finished turn: the tail turn is always mounted and the last reply's actions portal into it.
				tailTurn: [...(tailActions.parentElement?.children ?? [])].map((child) => [
					child.getAttribute("data-testid"),
					child.hasAttribute("data-transcript-last-row-controls"),
				]),
				tailTurnMarked: tailActions.parentElement?.hasAttribute("data-transcript-tail-turn"),
				copyInTailActions: tailActions.contains(copy),
				copyInLastArticle: [...document.querySelectorAll("[role=article]")].at(-1)?.contains(copy),
				// The idle line sits in the tail chrome below the tail turn, not in the last row.
				lineInRow: lastRow?.contains(line ?? null),
				lineChrome:
					line?.closest("[data-testid=transcript-tail-chrome]")?.previousElementSibling ===
					tailActions.parentElement,
				// Upstream's AssistantMessage own-row > gap-5 column > inset _lineOverhang wrapper, which pulls the
				// chrome up under shown actions.
				lineWrapper: line?.parentElement?.className,
				lineColumn: line?.parentElement?.parentElement?.className,
				lineRow: attributesOf(line?.parentElement?.parentElement?.parentElement),
				lineRowInChrome:
					line?.parentElement?.parentElement?.parentElement?.parentElement?.getAttribute("data-testid"),
			},
		).toStrictEqual(
			{
				lines: 1,
				rowKind: "assistant_text",
				tailTurn: [
					["transcript-tail-slot", false],
					["transcript-tail-actions", true],
				],
				tailTurnMarked: true,
				copyInTailActions: true,
				copyInLastArticle: false,
				lineInRow: false,
				lineChrome: true,
				lineWrapper: "ps-[var(--cds-assistant-message-text-inset,0px)] epitaxy-tail-line-overhang",
				lineColumn: "flex min-w-0 flex-col gap-5",
				lineRow:
				{
					"data-cds": "AssistantMessage",
					"data-code-own-row": "",
					class: "group/msg relative flex w-full min-w-0 flex-col gap-xs",
				},
				lineRowInChrome: "transcript-tail-chrome",
			},
		);
	});
	it("draws no working line after an inline permission card in a page that did not watch the turn, as upstream's fresh tab", async () =>
	{
		await renderSessionPage(detail, [], seedWaiting(true), waitingBashRecords());
		expect(
			{
				card: document.querySelector("[data-inline-permission]") !== null,
				lines: document.querySelectorAll('[data-testid="code-working-line"]').length,
			},
		).toStrictEqual(
			{
				card: true,
				lines: 0,
			},
		);
	});
	it("keeps the blocked working line after an inline permission card, outside the transcript rows, in a page that watched the turn", async () =>
	{
		let client: QueryClient | undefined;
		const listed = (state: string, awaitingPermission: boolean) => (
		{
			pages: [
				{
					sessions: [
						{
							id: SESSION_ID,
							state,
							awaitingPermission,
						},
					],
					nextCursor: null,
				},
			],
			pageParams: [null],
		});
		await renderSessionPage(
			detail,
			[],
			(queryClient) =>
			{
				client = queryClient;
				seedUsage(queryClient);
				queryClient.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					listed("working", false) as never,
				);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_waiting",
								name: "Bash",
								input:
								{
									command: "gh pr create --draft",
									description: "Open the draft PR",
								},
							},
						],
					},
				},
			],
		);
		act(() =>
		{
			client?.setQueryData(recentSessionsInfiniteQueryOptions().queryKey, listed("waiting", true) as never);
		});
		await flush();
		const line = document.querySelector('[data-testid="code-working-line"]');
		const card = document.querySelector("[data-inline-permission]");
		expect(
			{
				lines: document.querySelectorAll('[data-testid="code-working-line"]').length,
				blocked: line?.querySelector('[data-state="blocked"]') !== null,
				inRow: line?.closest('[data-testid="transcript-row"]') !== null,
				followsCard:
					card !== null &&
					line !== null &&
					(card.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
			},
		).toStrictEqual(
			{
				lines: 1,
				blocked: true,
				inRow: false,
				followsCard: true,
			},
		);
	});
	function waitingBashRecords(): Record<string, unknown>[]
	{
		return [
			{
				type: "assistant",
				uuid: "a1",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:01.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_waiting",
							name: "Bash",
							input:
							{
								command: "gh pr create --draft",
								description: "Open the draft PR",
							},
						},
					],
				},
			},
		];
	}
	function seedWaiting(awaitingPermission: boolean)
	{
		return (queryClient: QueryClient) =>
		{
			seedUsage(queryClient);
			queryClient.setQueryData(
				recentSessionsInfiniteQueryOptions().queryKey,
				{
					pages: [
						{
							sessions: [
								{
									id: SESSION_ID,
									state: "waiting",
									awaitingPermission,
								},
							],
							nextCursor: null,
						},
					],
					pageParams: [null],
				} as never,
			);
		};
	}
	function headRowLook(row: Element | null)
	{
		return {
			mark: row?.querySelector('[data-cds="WorkingMark"]') !== null,
			clock: row?.querySelector("[data-running-elapsed]") !== null,
			shimmer: row?.querySelector('[data-cds="ShimmerText"]') !== null,
			srRunning: row?.querySelector('[id$="-busy"]')?.textContent,
			outcome: row?.querySelector('[id$="-outcome"]') ?? null,
			label: row?.querySelector('[id$="-label"]')?.textContent,
			swapKey: row?.querySelector("[data-morph-key]:not([aria-hidden])")?.getAttribute("data-morph-key"),
		};
	}
	it("keeps the waiting row in the transcript above the permission card, with no outlet, while the session waits on it", async () =>
	{
		await renderSessionPage(detail, [], seedWaiting(true), waitingBashRecords());
		await flush();
		const card = document.querySelector("[data-inline-permission]");
		const row = document.querySelector('[data-testid="transcript-row"] [data-standalone-tool-row]');
		expect(
			{
				// Upstream's `Vt` builds the tail grid and its outlet only while the transcript is responding; a parked
				// turn waiting on the card is not, so the row keeps its place above the card.
				outlets: document.querySelectorAll("[data-turn-mark-outlet]").length,
				homes: document.querySelectorAll("[data-turn-mark-home]").length,
				rowInTranscript: row !== null,
				rowBeforeCard:
					row !== null &&
					card !== null &&
					(row.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
				cardClass: card?.className,
				cardFindOmitted: card?.hasAttribute("data-find-omitted"),
				// A page that did not watch the turn draws no working line under the card.
				lines: document.querySelectorAll('[data-testid="code-working-line"]').length,
				chrome: document.querySelector("[data-testid=transcript-tail-chrome]")?.childElementCount ?? 0,
				cardInStickySlot: card?.closest("[data-testid=transcript-trailing-slot]")?.className.includes("sticky"),
				// Upstream draws the docked head row busy with its gerund label, never "Needs approval"; a parked turn is
				// not live, so the row holds no turn mark, no clock and no shimmer.
				head: headRowLook(row),
			},
		).toStrictEqual(
			{
				head:
				{
					mark: false,
					clock: false,
					shimmer: false,
					srRunning: "running",
					outcome: null,
					label: "Open the draft PR",
					swapKey: "busy|Open the draft PR",
				},
				outlets: 0,
				homes: 0,
				rowInTranscript: true,
				rowBeforeCard: true,
				cardClass: "empty:hidden",
				cardFindOmitted: true,
				lines: 0,
				chrome: 0,
				cardInStickySlot: true,
			},
		);
	});
	it("keeps the running row in the transcript, with no outlet, while no card is docked", async () =>
	{
		await renderSessionPage(detail, [], seedWaiting(false), waitingBashRecords());
		await flush();
		expect(
			{
				outlets: document.querySelectorAll("[data-turn-mark-outlet]").length,
				homes: document.querySelectorAll("[data-turn-mark-home]").length,
				rowInTranscript:
					document.querySelector('[data-testid="transcript-row"] [data-standalone-tool-row]') !== null,
				head: headRowLook(document.querySelector('[data-testid="transcript-row"] [data-standalone-tool-row]')),
			},
		).toStrictEqual(
			{
				outlets: 0,
				homes: 0,
				rowInTranscript: true,
				head:
				{
					mark: true,
					clock: true,
					shimmer: true,
					srRunning: "running",
					outcome: null,
					label: "Open the draft PR",
					swapKey: "busy|Open the draft PR",
				},
			},
		);
	});
	function planTurnRecords(pendingBash: boolean): Record<string, unknown>[]
	{
		return [
			{
				type: "user",
				uuid: "u1",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:00.000Z",
				message:
				{
					role: "user",
					content: "Fabricated prompt: fix the loader.",
				},
			},
			{
				type: "assistant",
				uuid: "a1",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:01.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_plan",
							name: "TodoWrite",
							input:
							{
								todos: [
									{
										content: "Read the loader",
										status: "completed",
										activeForm: "Reading the loader",
									},
									{
										content: "Fix the loader",
										status: "in_progress",
										activeForm: "Fixing the loader",
									},
								],
							},
						},
					],
				},
			},
			{
				type: "user",
				uuid: "r1",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:02.000Z",
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: "toolu_plan",
							content: "Todos have been modified successfully.",
						},
					],
				},
			},
			{
				type: "assistant",
				uuid: "a2",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:03.000Z",
				message:
				{
					role: "assistant",
					content: pendingBash
						? [
								{
									type: "tool_use",
									id: "toolu_running",
									name: "Bash",
									input:
									{
										command: "ls",
										description: "List files",
									},
								},
							]
						: [
								{
									type: "text",
									text: "Fabricated reply: on it.",
								},
							],
				},
			},
		];
	}
	const PLAN_GRID_CLASS =
		"grid grid-cols-[minmax(0,1fr)] gap-y-[var(--chat-turn-gap,15px)] [&>*]:min-w-0 [&>:empty]:invisible [&>:empty]:[grid-area:1/1] [&>[data-quiet]]:[grid-area:1/1] [&>[data-turn-mark-outlet]]:[grid-area:1/1] [&>[data-turn-working=true]:not(.invisible)]:[grid-area:1/1] [&:has(>[data-turn-working=true]:not(.invisible))>[data-turn-mark-outlet]]:invisible";
	it("draws the live todo plan box in the transcript tail and moves the one working line into the grid below it", async () =>
	{
		await renderSessionPage(detail, [], seedWorking, planTurnRecords(false));
		await flush();
		const slot = screen.getByTestId("transcript-tail-slot");
		const lines = document.querySelectorAll('[data-testid="code-working-line"]');
		const grid = lines[0]?.parentElement;
		expect(
			{
				slot: [slot.className, slot.hasAttribute("data-find-omitted")],
				items: [...slot.querySelectorAll("li")].map((item) => item.getAttribute("data-todo-status")),
				spinning: slot.querySelectorAll("[data-spinner]").length,
				lines: lines.length,
				lineInTranscript: lines[0]?.closest('[data-testid="transcript-row"]') !== null,
				gridClass: grid?.className,
				gridAfterSlot:
					grid !== null &&
					grid !== undefined &&
					(slot.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
				outlets: document.querySelectorAll("[data-turn-mark-outlet]").length,
				// Upstream's tail turn: the box's slot, then the last-row actions outlet the reply's toolbar portals into.
				tailTurn: [...(slot.parentElement?.children ?? [])].map((child) => child.getAttribute("data-testid")),
				tailTurnInAfterRows: slot.closest("[data-testid=transcript-after-rows]") !== null,
				// Upstream's sizer ends after-rows, then the aria-hidden spacer that carries the bottom padding.
				afterRowsNext: [
					slot
						.closest("[data-testid=transcript-after-rows]")
						?.nextElementSibling?.getAttribute("data-testid"),
					slot
						.closest("[data-testid=transcript-after-rows]")
						?.nextElementSibling?.getAttribute("aria-hidden"),
					slot.closest("[data-testid=transcript-after-rows]")?.parentElement?.getAttribute("data-testid"),
				],
				toolbars: [...document.querySelectorAll("[role=toolbar][aria-label='Message actions']")].map((bar) => [
					bar.getAttribute("data-testid"),
					bar.closest("[data-testid=transcript-tail-actions]") !== null,
					bar.closest("[data-find-omitted]") !== null,
				]),
				// Upstream's `ig`: the grid sits in its own AssistantMessage row (gap-5 column > inset wrapper) in the chrome.
				gridWrapper: grid?.parentElement?.className,
				gridRow: attributesOf(grid?.parentElement?.parentElement?.parentElement),
				chrome: grid?.parentElement?.parentElement?.parentElement?.parentElement?.getAttribute("data-testid"),
				chromeFollowsTurn:
					grid?.parentElement?.parentElement?.parentElement?.parentElement?.previousElementSibling ===
					slot.parentElement,
			},
		).toStrictEqual(
			{
				slot: ["chat-column chat-list-column w-full empty:hidden", true],
				items: ["completed", "in_progress"],
				spinning: 1,
				lines: 1,
				lineInTranscript: false,
				gridClass: PLAN_GRID_CLASS,
				gridAfterSlot: true,
				outlets: 1,
				tailTurn: ["transcript-tail-slot", "transcript-tail-actions"],
				tailTurnInAfterRows: true,
				afterRowsNext: ["transcript-spacer", "true", "transcript-sizer"],
				toolbars: [
					["user-message-actions", false, false],
					["user-message-actions", false, false],
					["message-actions", true, true],
				],
				gridWrapper: "ps-[var(--cds-assistant-message-text-inset,0px)]",
				gridRow:
				{
					"data-cds": "AssistantMessage",
					"data-code-own-row": "",
					class: "group/msg relative flex w-full min-w-0 flex-col gap-xs",
				},
				chrome: "transcript-tail-chrome",
				chromeFollowsTurn: true,
			},
		);
	});
	it("carries the in-flight row into the outlet below the plan box, as upstream's plan claimer", async () =>
	{
		const queryClient = await renderSessionPage(detail, [], seedWorking, planTurnRecords(true));
		await flush();
		const outlet = document.querySelector("[data-turn-mark-outlet]");
		const home = document.querySelector("[data-turn-mark-home]");
		const tail = outlet?.closest("[data-transcript-tail]");
		const carriedState =
		{
			carried: outlet?.querySelector("[data-turn-mark-box] [data-tool-row] [data-cds=WorkingMark]") !== null,
			lineBesideOutlet:
				document.querySelector('[data-testid="code-working-line"]')?.parentElement === outlet?.parentElement,
			quiet: document.querySelector('[data-testid="code-working-line"]')?.getAttribute("data-quiet"),
			// Upstream's `gp`: the emptied home is marked, its row's turn gap collapses, and the plan box's top gap
			// drops to gap-xs through the tail's rule.
			homeLeftEmpty: home?.hasAttribute("data-turn-mark-left-empty"),
			rowGapCollapses: home?.closest("[data-grouped-tool-row]")?.classList.contains(ROW_LEFT_EMPTY_COLLAPSE),
			tailLeftEmpty: tail?.hasAttribute("data-row-left-empty"),
			tailClass: tail?.className,
			tailAfterBeforeCards: tail?.previousElementSibling?.hasAttribute("data-transcript-before-cards"),
			planBoxMarked:
				screen
					.getByTestId("transcript-tail-slot")
					.querySelector(":scope > [data-inline-approval-slot] > div.contents > [data-turn-box]") !== null,
		};
		act(() =>
		{
			seedSessionState(queryClient, "idle");
		});
		await flush();
		expect(
			{
				carriedState,
				homeAfter:
				{
					leftEmpty: home?.hasAttribute("data-turn-mark-left-empty"),
					tailLeftEmpty: tail?.hasAttribute("data-row-left-empty"),
					rowBackHome: home?.parentElement?.querySelector("[data-turn-mark-box] [data-tool-row]") !== null,
				},
			},
		).toStrictEqual(
			{
				carriedState:
				{
					carried: true,
					lineBesideOutlet: true,
					quiet: "true",
					homeLeftEmpty: true,
					rowGapCollapses: true,
					tailLeftEmpty: true,
					tailClass:
						"epitaxy-tail-actions-shown flex flex-col [reading-flow:source-order]! epitaxy-tail-turn-box-while-row-away",
					tailAfterBeforeCards: true,
					planBoxMarked: true,
				},
				homeAfter:
				{
					leftEmpty: false,
					tailLeftEmpty: false,
					rowBackHome: true,
				},
			},
		);
	});
	const ROW_LEFT_EMPTY_COLLAPSE =
		"[&:has([data-turn-mark-left-empty]):not(:has([data-record-index]~[data-record-index]))]:pb-0";
	function seedSessionState(queryClient: QueryClient, state: "working" | "idle" | "waiting")
	{
		queryClient.setQueryData(
			recentSessionsInfiniteQueryOptions().queryKey,
			{
				pages: [
					{
						sessions: [
							{
								id: SESSION_ID,
								state,
							},
						],
						nextCursor: null,
					},
				],
				pageParams: [null],
			} as never,
		);
	}
	function seedWorking(queryClient: QueryClient)
	{
		seedUsage(queryClient);
		seedSessionState(queryClient, "working");
	}
	function pendingCallRecords(name: string, input: Record<string, unknown>): Record<string, unknown>[]
	{
		return [
			{
				type: "user",
				uuid: "u1",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:00.000Z",
				message:
				{
					role: "user",
					content: "Fabricated prompt: survey the repo.",
				},
			},
			{
				type: "assistant",
				uuid: "a1",
				sessionId: SESSION_ID,
				timestamp: "2026-09-28T10:00:01.000Z",
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "toolu_running",
							name,
							input,
						},
					],
				},
			},
		];
	}
	it.each([
		{
			name: "Bash",
			input:
			{
				command: "ls",
				description: "List files",
			},
		},
		{
			name: "Agent",
			input:
			{
				description: "Survey the repo",
				prompt: "Look around",
				subagent_type: "Explore",
			},
		},
	])(
		"marks a pending top-level $name row and quiets the working line, as upstream's marked step",
		async ({name, input}) =>
		{
			await renderSessionPage(detail, [], seedWorking, pendingCallRecords(name, input));
			await flush();
			const row = [...document.querySelectorAll('[data-testid="transcript-row"] [data-tool-row]')].at(-1);
			const line = document.querySelector('[data-testid="code-working-line"]');
			expect(
				{
					rowMark: row?.querySelector("[data-cds=WorkingMark]") !== null,
					quiet: line?.getAttribute("data-quiet"),
					// Upstream `workingLineIsRow`: the working line is a transcript row, so the tail takes `_rowOverhang`.
					lineInRow: line?.closest('[data-testid="transcript-row"]') !== null,
					tailRowOverhang: document
						.querySelector("[data-transcript-tail]")
						?.classList.contains("epitaxy-tail-row-overhang"),
				},
			).toStrictEqual(
				{
					rowMark: true,
					quiet: "true",
					lineInRow: true,
					tailRowOverhang: true,
				},
			);
		},
	);
	it.each([
		{
			name: "Agent",
			input:
			{
				description: "Survey the repo",
				prompt: "Look around",
				subagent_type: "Explore",
			},
			subagents: [
				{
					id: "agent-survey",
					sessionId: SESSION_ID,
					projectId: "proj-1",
					parentAgentId: null,
					agentType: "Explore",
					attributionAgent: null,
					slug: null,
					description: "Survey the repo",
					model: null,
					startedAt: "2026-09-28T10:00:01.000Z",
					finishedAt: null,
				},
			],
			linkName: "Survey the repo",
			card: "Survey the repo",
		},
		{
			name: "Workflow",
			input:
			{
				name: "survey-repo",
			},
			subagents: [],
			linkName: "View workflow: survey-repo",
			card: "survey-repoStarting workflow",
		},
	])(
		"keeps the working line showing under a just-launched $name's card, which holds no mark, as upstream",
		async ({name, input, subagents, linkName, card}) =>
		{
			await renderSessionPage(detail, subagents, seedWorking, pendingCallRecords(name, input));
			await flush();
			await showLazyChunks();
			const link = await screen.findByRole(
				"button",
				{
					name: linkName,
				},
			);
			const row = link.closest("[data-tool-row], [data-tool-anchor]");
			expect(
				{
					card: row?.querySelector("[data-cds=Card]")?.textContent,
					rowMark: row?.querySelector("[data-cds=WorkingMark]"),
					quiet: document.querySelector('[data-testid="code-working-line"]')?.getAttribute("data-quiet"),
				},
			).toStrictEqual(
				{
					card,
					rowMark: null,
					quiet: null,
				},
			);
		},
	);

	it("draws the stored question once, inline in the transcript, not a permission card, when the registry's permission wait is really a question", async () =>
	{
		await renderSessionPage(
			{
				...detail,
				pr,
			},
			[],
			(queryClient) =>
			{
				seedUsage(queryClient);
				queryClient.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					{
						pages: [
							{
								sessions: [
									{
										id: SESSION_ID,
										state: "waiting",
										awaitingPermission: true,
									},
								],
								nextCursor: null,
							},
						],
						pageParams: [null],
					} as never,
				);
				queryClient.setQueryData(
					pendingQuestionQueryOptions(SESSION_ID).queryKey,
					{
						pendingQuestion:
						{
							toolUseId: "toolu_question",
							questions: [
								{
									question: "Ship it?",
									options: [
										{
											label: "Yes",
										},
										{
											label: "No",
										},
									],
								},
							],
						},
					},
				);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_question",
								name: "AskUserQuestion",
								input:
								{
									questions: [
										{
											question: "Ship it?",
											options: [
												{
													label: "Yes",
												},
												{
													label: "No",
												},
											],
										},
									],
								},
							},
						],
					},
				},
			],
		);
		expect(
			{
				footer: document.querySelectorAll("[data-session-footer] [data-approval-card-root]").length,
				cards: screen.getAllByRole(
					"group",
					{
						name: "Ship it?",
					},
				).length,
				tail: document.querySelector("[data-hook-question]"),
			},
		).toStrictEqual(
			{
				footer: 0,
				cards: 1,
				tail: null,
			},
		);
	});
	describe("answering the stored question", () =>
	{
		const herdrPane =
		{
			host: "herdr" as const,
			paneId: "w100:p100",
			terminalId: "terminal-test-100",
			workspaceId: "w100",
			tabId: "w100:t100",
			focused: false,
			cwd: PROJECT_PATH,
			foregroundCwd: PROJECT_PATH,
			agentStatus: "blocked",
			agent: "claude",
			terminalTitle: null,
			agentSessionId: SESSION_ID,
			revision: 100,
			sessionId: SESSION_ID,
			via: "agent-session" as const,
			viewedState: detail.viewedState,
		};

		afterEach(() =>
		{
			// The sent store is module state: an answer sent in one test must not leave the next one a receipt.
			clearSentQuestionCard("toolu_question");
			clearComposerQueues();
			releaseAnswered(SESSION_ID);
		});

		function seedWaitingQuestion(
			queryClient: QueryClient,
			herdr:
			{
				panes: (typeof herdrPane)[];
				writesEnabled: boolean;
			},
		)
		{
			seedUsage(queryClient);
			queryClient.setQueryData(herdrPanesQueryOptions.queryKey, herdr);
			queryClient.setQueryData(
				recentSessionsInfiniteQueryOptions().queryKey,
				{
					pages: [
						{
							sessions: [
								{
									id: SESSION_ID,
									state: "waiting",
								},
							],
							nextCursor: null,
						},
					],
					pageParams: [null],
				} as never,
			);
			queryClient.setQueryData(
				pendingQuestionQueryOptions(SESSION_ID).queryKey,
				{
					pendingQuestion:
					{
						toolUseId: "toolu_question",
						questions: [
							{
								question: "Ship it?",
								options: [
									{
										label: "Yes",
									},
									{
										label: "No",
									},
								],
							},
						],
					},
				},
			);
		}

		async function renderWaitingQuestion(herdr: {panes: (typeof herdrPane)[]; writesEnabled: boolean})
		{
			await renderSessionPage(
				{
					...detail,
					pr,
				},
				[],
				(queryClient) =>
				{
					seedWaitingQuestion(queryClient, herdr);
				},
			);
			const card = screen.getByRole(
				"group",
				{
					name: "Ship it?",
				},
			);
			expect(card.closest("[data-hook-question]")).not.toBeNull();
			return within(card);
		}

		it("lets a session in a writable live herdr pane answer, posting the choice to the pane's question endpoint", async () =>
		{
			const fetchMock = vi.fn<typeof fetch>(async (input) =>
				String(input) === "/api/herdr/question"
					? Response.json(
							{
								ok: true,
							},
						)
					: new Promise<Response>(() => {}),
			);
			vi.stubGlobal("fetch", fetchMock);
			const card = await renderWaitingQuestion(
				{
					panes: [herdrPane],
					writesEnabled: true,
				},
			);

			fireEvent.click(
				card.getByRole(
					"button",
					{
						name: /^No/,
					},
				),
			);
			fireEvent.click(
				card.getByRole(
					"button",
					{
						name: /^Submit/,
					},
				),
			);
			await flush();

			expect(
				{
					footnote: card.queryByText("Answer in the terminal"),
					receipt: document.querySelector("[data-hook-question] [data-question-receipt]")?.textContent,
					posts: fetchMock.mock.calls
						.filter(([input]) => String(input) === "/api/herdr/question")
						.map(([, init]) => JSON.parse(String(init?.body)) as unknown),
				},
			).toStrictEqual(
				{
					footnote: null,
					receipt: "Ship it?No",
					posts: [
						{
							sessionId: SESSION_ID,
							toolUseId: "toolu_question",
							answers: [
								{
									selected: [1],
								},
							],
						},
					],
				},
			);
		});

		it.each([
			["the page body", () => document.body],
			[
				"the card root",
				() =>
					screen.getByRole(
						"group",
						{
							name: "Ship it?",
						},
					),
			],
			[
				"an answer button",
				() =>
					screen.getByRole(
						"button",
						{
							name: /^No/,
						},
					),
			],
			[
				"the empty composer",
				() =>
					screen.getByRole(
						"textbox",
						{
							name: "Prompt",
						},
					),
			],
		])("sends the picked answer on ⌘⏎ with focus on %s", async (_where, focusTarget) =>
		{
			const fetchMock = vi.fn<typeof fetch>(async (input) =>
				String(input) === "/api/herdr/question"
					? Response.json(
							{
								ok: true,
							},
						)
					: new Promise<Response>(() => {}),
			);
			vi.stubGlobal("fetch", fetchMock);
			const now = vi.spyOn(performance, "now").mockReturnValue(1000);
			const card = await renderWaitingQuestion(
				{
					panes: [herdrPane],
					writesEnabled: true,
				},
			);
			fireEvent.click(
				card.getByRole(
					"button",
					{
						name: /^No/,
					},
				),
			);
			const target = focusTarget();
			if (target === document.body) (document.activeElement as HTMLElement | null)?.blur();
			else target.focus();
			now.mockReturnValue(5000);
			fireEvent.keyDown(
				target,
				{
					key: "Enter",
					metaKey: true,
				},
			);
			await flush();
			now.mockRestore();

			expect(
				fetchMock.mock.calls
					.filter(([input]) => String(input) === "/api/herdr/question")
					.map(([, init]) => JSON.parse(String(init?.body)) as unknown),
			).toStrictEqual([
				{
					sessionId: SESSION_ID,
					toolUseId: "toolu_question",
					answers: [
						{
							selected: [1],
						},
					],
				},
			]);
		});

		it("focuses the opened session's composer when a sidebar row switches to it, so ⌘⏎ answers its waiting card", async () =>
		{
			const fetchMock = vi.fn<typeof fetch>(async (input) =>
				String(input) === "/api/herdr/question"
					? Response.json(
							{
								ok: true,
							},
						)
					: new Promise<Response>(() => {}),
			);
			vi.stubGlobal("fetch", fetchMock);
			const now = vi.spyOn(performance, "now").mockReturnValue(1000);
			const queryClient = newQueryClient();
			seedWaitingQuestion(
				queryClient,
				{
					panes: [herdrPane],
					writesEnabled: true,
				},
			);
			seedSession(
				queryClient,
				SESSION_ID,
				{
					...detail,
					pr,
				},
				[],
			);
			seedSession(
				queryClient,
				OTHER_SESSION_ID,
				{
					...detail,
					title: "Fabricated other session",
				},
				[],
			);
			await renderInRouter(
				queryClient,
				() => <RoutedSessionPage rowSessionId={SESSION_ID} rowTitle={TITLE} />,
				OTHER_SESSION_ID,
			);

			const row = screen.getByRole(
				"link",
				{
					name: TITLE,
				},
			);
			row.focus();
			fireEvent.click(row);
			await flush();
			const card = within(
				await screen.findByRole(
					"group",
					{
						name: "Ship it?",
					},
				),
			);
			await flush();
			const focused = document.activeElement;
			fireEvent.click(
				card.getByRole(
					"button",
					{
						name: /^No/,
					},
				),
			);
			now.mockReturnValue(5000);
			fireEvent.keyDown(
				document.activeElement ?? document.body,
				{
					key: "Enter",
					metaKey: true,
				},
			);
			await flush();
			now.mockRestore();

			expect(
				{
					focused:
						focused ===
						screen.getByRole(
							"textbox",
							{
								name: "Prompt",
							},
						),
					posts: fetchMock.mock.calls
						.filter(([input]) => String(input) === "/api/herdr/question")
						.map(([, init]) => JSON.parse(String(init?.body)) as unknown),
				},
			).toStrictEqual(
				{
					focused: true,
					posts: [
						{
							sessionId: SESSION_ID,
							toolUseId: "toolu_question",
							answers: [
								{
									selected: [1],
								},
							],
						},
					],
				},
			);
		});

		it("stops gating the composer and working line once the answer is sending, holding a typed prompt instead of a second key stream", async () =>
		{
			vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(400);
			const fetchMock = vi.fn<typeof fetch>(async () => new Promise<Response>(() => {}));
			vi.stubGlobal("fetch", fetchMock);
			const card = await renderWaitingQuestion(
				{
					panes: [herdrPane],
					writesEnabled: true,
				},
			);

			fireEvent.click(
				card.getByRole(
					"button",
					{
						name: /^No/,
					},
				),
			);
			fireEvent.click(
				card.getByRole(
					"button",
					{
						name: /^Submit/,
					},
				),
			);
			await flush();
			const textarea = screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Prompt",
				},
			);
			fireEvent.change(
				textarea,
				{
					target:
					{
						value: "hi",
					},
				},
			);
			fireEvent.keyDown(
				textarea,
				{
					key: "Enter",
				},
			);
			await flush();

			// The page's own rows below the transcript follow its view too: Verbose never folds a long one.
			const heldFold = () => screen.getByText("hi").closest("[data-cds-folded]") !== null;
			const foldedInNormal = heldFold();
			fireEvent.keyDown(
				textarea,
				{
					key: "o",
					code: "KeyO",
					ctrlKey: true,
				},
			);
			await flush();
			const foldedInVerbose = heldFold();

			const posts = (path: string) =>
				fetchMock.mock.calls
					.filter(([input]) => String(input) === path)
					.map(([, init]) => JSON.parse(String(init?.body)) as unknown);
			expect(
				{
					questionPosts: posts("/api/herdr/question"),
					promptPosts: posts("/api/herdr/prompt"),
					heldSteer: screen.queryAllByText("hi").length,
					foldedInNormal,
					foldedInVerbose,
					workingLine: document.querySelector(
						'[data-testid="code-working-line"] [data-cds="TurnStatus"][data-state="busy"]',
					)?.textContent,
				},
			).toStrictEqual(
				{
					questionPosts: [
						{
							sessionId: SESSION_ID,
							toolUseId: "toolu_question",
							answers: [
								{
									selected: [1],
								},
							],
						},
					],
					promptPosts: [],
					heldSteer: 1,
					foldedInNormal: true,
					foldedInVerbose: false,
					// The answered session is working again at once; this fixture's turn has no reply yet.
					workingLine: "Waiting for Clauderunning",
				},
			);
		});

		it("draws a hook-only plan inline in the transcript's trailing slot, as upstream's card presentation, not docked", async () =>
		{
			vi.stubGlobal(
				"fetch",
				vi.fn<typeof fetch>(async (input) =>
					String(input).startsWith("/api/herdr/plan")
						? Response.json(
								{
									dialog:
									{
										forwardMode: "auto",
										manual: true,
									},
								},
							)
						: new Promise<Response>(() => {}),
				),
			);
			await renderSessionPage(
				{
					...detail,
					pr,
				},
				[],
				(queryClient) =>
				{
					seedUsage(queryClient);
					queryClient.setQueryData(
						herdrPanesQueryOptions.queryKey,
						{
							panes: [herdrPane],
							writesEnabled: true,
						},
					);
					queryClient.setQueryData(
						recentSessionsInfiniteQueryOptions().queryKey,
						{
							pages: [
								{
									sessions: [
										{
											id: SESSION_ID,
											state: "waiting",
										},
									],
									nextCursor: null,
								},
							],
							pageParams: [null],
						} as never,
					);
					queryClient.setQueryData(
						pendingPlanQueryOptions(SESSION_ID).queryKey,
						{
							pendingPlan:
							{
								toolUseId: "toolu_plan",
								plan: "# Plan: ship it",
							},
						},
					);
				},
			);
			await screen.findByRole(
				"button",
				{
					name: /^Accept and use auto mode/,
				},
			);

			expect(
				{
					inline: document.querySelectorAll("[data-inline-plan] [data-approval-presentation=card]").length,
					docked: document.querySelectorAll("[data-docked-plan]").length,
					inComposerDock:
						document
							.querySelector('[data-focus-region="composer"]')
							?.parentElement?.querySelector("[data-inline-plan]") ?? null,
					waitingCard: findWaitingCard(document)?.closest("[data-inline-plan]") !== null,
				},
			).toStrictEqual(
				{
					inline: 1,
					docked: 0,
					inComposerDock: null,
					waitingCard: true,
				},
			);
		});

		it("drops an answered hook plan's card while the hook still reports it and the session still waits", async () =>
		{
			const fetchMock = vi.fn<typeof fetch>(async (input, init) =>
			{
				if (String(input).startsWith("/api/herdr/plan"))
				{
					return init?.method === "POST"
						? Response.json(
								{
									ok: true,
								},
							)
						: Response.json(
								{
									dialog:
									{
										forwardMode: "auto",
										manual: true,
									},
								},
							);
				}
				return new Promise<Response>(() => {});
			});
			vi.stubGlobal("fetch", fetchMock);
			await renderSessionPage(
				{
					...detail,
					pr,
				},
				[],
				(queryClient) =>
				{
					seedUsage(queryClient);
					queryClient.setQueryData(
						herdrPanesQueryOptions.queryKey,
						{
							panes: [herdrPane],
							writesEnabled: true,
						},
					);
					queryClient.setQueryData(
						recentSessionsInfiniteQueryOptions().queryKey,
						{
							pages: [
								{
									sessions: [
										{
											id: SESSION_ID,
											state: "waiting",
										},
									],
									nextCursor: null,
								},
							],
							pageParams: [null],
						} as never,
					);
					queryClient.setQueryData(
						pendingPlanQueryOptions(SESSION_ID).queryKey,
						{
							pendingPlan:
							{
								toolUseId: "toolu_plan",
								plan: "# Plan: ship it",
							},
						},
					);
				},
			);
			const accept = await screen.findByRole(
				"button",
				{
					name: /^Accept and use auto mode/,
				},
			);
			const before = document.querySelectorAll("[data-inline-plan]").length;
			await act(async () =>
			{
				fireEvent.click(accept);
				return Promise.resolve();
			});
			const after = document.querySelectorAll("[data-inline-plan]").length;
			clearApprovalAnswered(SESSION_ID, "toolu_plan");

			expect(
				{
					before,
					after,
					posts: fetchMock.mock.calls
						.filter(([, init]) => init?.method === "POST")
						.map(([input]) => String(input)),
				},
			).toStrictEqual(
				{
					before: 1,
					after: 0,
					posts: ["/api/herdr/plan"],
				},
			);
		});

		it("flips the working line from Needs your input to Working… at the permission click, before the server says so", async () =>
		{
			vi.stubGlobal(
				"fetch",
				vi.fn<typeof fetch>(async () => new Promise<Response>(() => {})),
			);
			await renderSessionPage(
				{
					...detail,
					pr,
				},
				[],
				(queryClient) =>
				{
					seedUsage(queryClient);
					queryClient.setQueryData(
						herdrPanesQueryOptions.queryKey,
						{
							panes: [herdrPane],
							writesEnabled: true,
						},
					);
					queryClient.setQueryData(
						recentSessionsInfiniteQueryOptions().queryKey,
						{
							pages: [
								{
									sessions: [
										{
											id: SESSION_ID,
											state: "waiting",
											awaitingPermission: true,
										},
									],
									nextCursor: null,
								},
							],
							pageParams: [null],
						} as never,
					);
				},
				[
					{
						type: "assistant",
						uuid: "a1",
						sessionId: SESSION_ID,
						timestamp: "2026-09-28T10:00:01.000Z",
						message:
						{
							role: "assistant",
							content: [
								{
									type: "tool_use",
									id: "toolu_waiting",
									name: "Bash",
									input:
									{
										command: "ls",
									},
								},
							],
						},
					},
				],
			);
			const card = within(
				screen.getByRole(
					"group",
					{
						name: "Permission request: run this command",
					},
				),
			);
			const line = () =>
			{
				const root = document.querySelector('[data-testid="code-working-line"]');
				return {
					working: root?.getAttribute("data-turn-working"),
					status: root?.querySelector("[role=status]")?.textContent,
					blocked: root !== null && root.querySelector('[data-state="blocked"]') !== null,
				};
			};
			const before = line();
			// The card holds its allows until its paint sentinel has seen two frames.
			await act(async () =>
			{
				await new Promise<void>((resolve) =>
				{
					requestAnimationFrame(() =>
					{
						requestAnimationFrame(() =>
						{
							resolve();
						});
					});
				});
			});
			act(() =>
			{
				fireEvent.click(
					card.getByRole(
						"button",
						{
							name: /^Allow/,
						},
					),
				);
			});
			const answered = line();

			// The pending Bash call then draws its own running row, so the line itself goes quiet, as upstream's.
			expect(
				{
					before,
					answered,
				},
			).toStrictEqual(
				{
					before:
					{
						working: undefined,
						status: undefined,
						blocked: false,
					},
					answered:
					{
						working: "true",
						status: "Working…",
						blocked: false,
					},
				},
			);
		});

		it("keeps the hook copy's receipt when the summary flips to working before the record lands", async () =>
		{
			vi.stubGlobal(
				"fetch",
				vi.fn<typeof fetch>(async () => new Promise<Response>(() => {})),
			);
			let client: QueryClient | undefined;
			await renderSessionPage(
				{
					...detail,
					pr,
				},
				[],
				(queryClient) =>
				{
					client = queryClient;
					seedUsage(queryClient);
					queryClient.setQueryData(
						herdrPanesQueryOptions.queryKey,
						{
							panes: [herdrPane],
							writesEnabled: true,
						},
					);
					queryClient.setQueryData(
						recentSessionsInfiniteQueryOptions().queryKey,
						{
							pages: [
								{
									sessions: [
										{
											id: SESSION_ID,
											state: "waiting",
										},
									],
									nextCursor: null,
								},
							],
							pageParams: [null],
						} as never,
					);
					queryClient.setQueryData(
						pendingQuestionQueryOptions(SESSION_ID).queryKey,
						{
							pendingQuestion:
							{
								toolUseId: "toolu_question",
								questions: [
									{
										question: "Ship it?",
										options: [
											{
												label: "Yes",
											},
											{
												label: "No",
											},
										],
									},
								],
							},
						},
					);
				},
			);
			const card = within(
				screen.getByRole(
					"group",
					{
						name: "Ship it?",
					},
				),
			);
			fireEvent.click(
				card.getByRole(
					"button",
					{
						name: /^No/,
					},
				),
			);
			fireEvent.click(
				card.getByRole(
					"button",
					{
						name: /^Submit/,
					},
				),
			);
			await flush();
			act(() =>
			{
				client?.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					{
						pages: [
							{
								sessions: [
									{
										id: SESSION_ID,
										state: "working",
									},
								],
								nextCursor: null,
							},
						],
						pageParams: [null],
					} as never,
				);
			});
			await flush();

			expect(document.querySelector("[data-hook-question] [data-question-receipt]")?.textContent).toBe(
				"Ship it?No",
			);
		});

		it.each([
			{
				name: "herdr writes are off",
				herdr:
				{
					panes: [herdrPane],
					writesEnabled: false,
				},
			},
			{
				name: "the session has no live herdr pane",
				herdr:
				{
					panes: [],
					writesEnabled: true,
				},
			},
		])("keeps the card read-only when $name", async ({herdr}) =>
		{
			const card = await renderWaitingQuestion(herdr);

			expect(
				{
					footnote: card.queryByText("Answer in the terminal") !== null,
					option: card.getByRole<HTMLButtonElement>(
						"button",
						{
							name: /^No/,
						},
					).disabled,
				},
			).toStrictEqual(
				{
					footnote: true,
					option: true,
				},
			);
		});
	});
	it("suppresses PR, usage, and composer when the session has neither a project path nor a cwd", async () =>
	{
		await renderSessionPage(
			{
				...detail,
				pr,
				projectPath: null,
				cwd: null,
			},
			[],
			seedUsage,
		);
		expect(dockContents()).toStrictEqual([]);
	});
	it("hides and restores the PR dock with session chrome", async () =>
	{
		await renderSessionPage(
			{
				...detail,
				pr,
			},
			[],
			seedUsage,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await flush();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Expand chat/,
				},
			),
		);
		await flush();
		expect(dockContents()).toStrictEqual([]);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show chrome",
				},
			),
		);
		await flush();
		expect(dockContents()).toStrictEqual(["pr", "usage", "composer"]);
	});
});

describe("the inline permission card's dialog shape, as upstream's ask flags", () =>
{
	const herdrPane =
	{
		host: "herdr" as const,
		paneId: "w100:p100",
		terminalId: "terminal-test-100",
		workspaceId: "w100",
		tabId: "w100:t100",
		focused: false,
		cwd: PROJECT_PATH,
		foregroundCwd: PROJECT_PATH,
		agentStatus: "blocked",
		agent: "claude",
		terminalTitle: null,
		agentSessionId: SESSION_ID,
		revision: 100,
		sessionId: SESSION_ID,
		via: "agent-session" as const,
		viewedState: detail.viewedState,
	};
	const DIALOG_URL = `/api/herdr/permission?sessionId=${encodeURIComponent(SESSION_ID)}`;

	async function renderWaitingPermission(dialog: (() => Promise<Response>) | null)
	{
		const fetchMock = vi.fn<typeof fetch>(async (input) =>
			String(input) === DIALOG_URL && dialog !== null ? dialog() : new Promise<Response>(() => {}),
		);
		vi.stubGlobal("fetch", fetchMock);
		await renderSessionPage(
			detail,
			[],
			(queryClient) =>
			{
				queryClient.setQueryData(
					herdrPanesQueryOptions.queryKey,
					{
						panes: [herdrPane],
						writesEnabled: true,
					},
				);
				queryClient.setQueryData(
					recentSessionsInfiniteQueryOptions().queryKey,
					{
						pages: [
							{
								sessions: [
									{
										id: SESSION_ID,
										state: "waiting",
										awaitingPermission: true,
									},
								],
								nextCursor: null,
							},
						],
						pageParams: [null],
					} as never,
				);
			},
			[
				{
					type: "assistant",
					uuid: "a1",
					sessionId: SESSION_ID,
					timestamp: "2026-09-28T10:00:01.000Z",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "toolu_waiting",
								name: "Bash",
								input:
								{
									command: "npm run build",
									description: "Build the project",
								},
							},
						],
					},
				},
			],
		);
		await flush();
		const card = within(
			screen.getByRole(
				"group",
				{
					name: "Permission request: run this command",
				},
			),
		);
		return {
			dialogReads: fetchMock.mock.calls.filter(([input]) => String(input) === DIALOG_URL).length,
			primary: card
				.getAllByRole("button")
				.filter((button) => button.matches("[data-approval-primary], :has([data-approval-primary])"))
				.map((button) => button.textContent),
		};
	}

	it("makes Deny the Enter target while the terminal's dialog is being read, as upstream's askFlagsUnknown", async () =>
	{
		expect(await renderWaitingPermission(null)).toStrictEqual(
			{
				dialogReads: 1,
				primary: ["Deny"],
			},
		);
	});

	it("makes Deny the Enter target when the terminal's dialog is deny-first", async () =>
	{
		expect(
			await renderWaitingPermission(async () =>
				Promise.resolve(
					Response.json(
						{
							dialog:
							{
								denyFirst: true,
								allowStaysPrimary: false,
								persistent: false,
								auto: false,
								autoWithheld: false,
								reason: null,
							},
						},
					),
				),
			),
		).toStrictEqual(
			{
				dialogReads: 1,
				primary: ["Deny"],
			},
		);
	});

	it("draws Allow once primary once the terminal's dialog reads as an ordinary ask", async () =>
	{
		expect(
			await renderWaitingPermission(async () =>
				Promise.resolve(
					Response.json(
						{
							dialog:
							{
								denyFirst: false,
								allowStaysPrimary: false,
								persistent: false,
								auto: false,
								autoWithheld: false,
								reason: null,
							},
						},
					),
				),
			),
		).toStrictEqual(
			{
				dialogReads: 1,
				primary: ["Allow onceCtrl\u00a0⏎Enter"],
			},
		);
	});
});
