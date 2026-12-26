// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";

import {HomeLanding} from "../src/components/home/home-landing";
import
{
	HOME_RECENT_LIMIT,
	useHomeLaunchFolder,
	useHomeLaunchOptions,
	useHomeWorktree,
} from "../src/components/home/launch-folder";
import {approvalsQueryOptions} from "../src/lib/api/approvals";
import {autoModeSetupQueryOptions} from "../src/lib/api/auto-mode-setup";
import {composerDefaultsQueryOptions, composerFolderDefaultsQueryOptions} from "../src/lib/api/composer-defaults";
import {FOLDER_PERMISSION_MODE_STORAGE_KEY} from "../src/lib/folder-permission-mode";
import {homeDismissalsQueryOptions} from "../src/lib/api/home-dismissals";
import {type FolderPr, homeFolderPrQueryOptions} from "../src/lib/api/home-folder-pr";
import {homeFolderStatusQueryOptions} from "../src/lib/api/home-folder-status";
import {localAccountQueryOptions} from "../src/lib/api/local-account";
import {projectsQueryOptions} from "../src/lib/api/projects";
import
{
	recentSessionsInfiniteQueryOptions,
	recentSessionsQueryOptions,
	type SessionListItem,
} from "../src/lib/api/sessions";
import {onHomeComposerPrefillRequest} from "../src/lib/home-composer-focus";

const MINUTE = 60 * 1000;

function listItem(id: string, overrides: Partial<SessionListItem> = {}): SessionListItem
{
	return {
		id,
		title: `Title ${id}`,
		mtime: new Date(Date.now() - 5 * MINUTE).toISOString(),
		created: new Date(Date.now() - 60 * MINUTE).toISOString(),
		project: "-projects-alpha",
		projectName: "alpha",
		messageCount: 4,
		archived: false,
		state: "waiting",
		bucket: "blocked",
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
		...overrides,
	};
}

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

async function renderLanding(queryClient: QueryClient, dock?: ReactNode): Promise<void>
{
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<Outlet />
				</QueryClientProvider>
			),
		},
	);
	const homeRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/",
			component: () => <HomeLanding dock={dock} />,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([homeRoute]),
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
}

describe("HomeLanding", () =>
{
	it("renders upstream's quiet start: the greeting over the composer, the Next steps rows under it, and no start card, Recent folders or stats sections", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Promise.resolve(
					new Response(
						"{}",
						{
							status: 404,
						},
					),
				),
			),
		);
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
						staleTime: Infinity,
					},
				},
			},
		);
		queryClient.setQueryData(
			recentSessionsInfiniteQueryOptions().queryKey,
			{
				pages: [
					{
						sessions: [
							listItem("waiting"),
							listItem(
								"finished",
								{
									bucket: "review",
									state: "ended",
									unseen: true,
								},
							),
							listItem(
								"pr",
								{
									bucket: "working",
									state: "working",
									prStatus:
									{
										number: 12,
										state: "open",
										url: "https://github.com/alice/widgets/pull/12",
										title: "Add widgets",
										checks:
										{
											passed: 0,
											failed: 2,
											pending: 0,
										},
										review: null,
									},
								},
							),
						],
						nextCursor: null,
					},
				],
				pageParams: [null],
			},
		);
		queryClient.setQueryData(
			approvalsQueryOptions().queryKey,
			{
				approvals: [],
			},
		);
		queryClient.setQueryData(
			homeDismissalsQueryOptions.queryKey,
			{
				dismissals: {},
			},
		);
		queryClient.setQueryData(projectsQueryOptions().queryKey, []);
		queryClient.setQueryData(
			recentSessionsQueryOptions(HOME_RECENT_LIMIT).queryKey,
			{
				sessions: [],
				nextCursor: null,
			},
		);
		queryClient.setQueryData(
			localAccountQueryOptions.queryKey,
			{
				name: "Craig Motlin",
				firstName: "Craig",
				initial: "C",
			},
		);
		// The composer editor stands in as the dock (upstream's draft composer, a chat tile focus target).
		await renderLanding(queryClient, <textarea aria-label="Prompt" data-tile-focus-target="" />);

		const nextSteps = await screen.findByRole(
			"list",
			{
				name: "Next steps",
			},
		);
		const body = document.querySelector("[data-home-body]");
		const viewports = document.querySelectorAll("[data-tiles-viewport]");
		const chatHost = viewports[0]?.querySelector(
			'.tiles-shell[data-tile-overflow-anchor] > [data-tile-host="chat"][style="display:contents"]',
		);
		expect(
			{
				// Upstream's bare /code: the draft composer is the lone chat tile of the same tiles host as a session.
				viewports: viewports.length,
				tileHosts: [...document.querySelectorAll("[data-tile-host]")].map((host) =>
					host.getAttribute("data-tile-host"),
				),
				// Upstream's bare /code chat shell measures padding 0 0 8px: bottom only, none of the session chat's line-mode inset.
				shellPadding: chatHost?.parentElement?.style.padding,
				promptInChatTile: chatHost?.contains(
					screen.getByRole(
						"textbox",
						{
							name: "Prompt",
						},
					),
				),
				headingInChatTile: chatHost?.contains(
					screen.getByRole(
						"heading",
						{
							level: 1,
						},
					),
				),
				title: screen.getByRole(
					"heading",
					{
						level: 1,
					},
				).textContent,
				nextSteps: within(nextSteps).getAllByRole("listitem").length,
				greeting: body?.querySelector("[data-quiet-start-head] [data-new-page-greeting-text]")?.textContent,
				greetingLine: body?.querySelector("[data-greeting-line]")?.className,
				// Head, composer, foot: the prompt sits between the greeting and the rows.
				promptSection: [...(body?.children ?? [])].findIndex((section) =>
					section.contains(
						screen.getByRole(
							"textbox",
							{
								name: "Prompt",
							},
						),
					),
				),
				quietRows: nextSteps.closest("[data-quiet-start-foot] [data-testid='quiet-start-rows']")?.className,
				startCard: document.querySelector("[data-start-card], [data-testid='epitaxy-start-card']") !== null,
				recentFolders: screen.queryByRole(
					"list",
					{
						name: "Recent folders",
					},
				),
				h2s: screen
					.queryAllByRole(
						"heading",
						{
							level: 2,
						},
					)
					.map((heading) => heading.textContent),
				regions: screen.queryAllByRole("region").map((region) => region.getAttribute("aria-label")),
			},
		).toStrictEqual(
			{
				viewports: 1,
				tileHosts: ["chat"],
				shellPadding: "0px 0px 8px",
				promptInChatTile: true,
				headingInChatTile: true,
				title: "New session",
				// Only the waiting session: a session's PR no longer makes a row (PR rows come from the launch folder).
				nextSteps: 1,
				greeting: "What’s up next, Craig Motlin?",
				greetingLine:
					"text-primary text-balance text-center wrap-anywhere font-voice font-[360] text-[clamp(1.5rem,1.15rem+1vw,2rem)] leading-[1.2] dark:[font-variation-settings:'wght'_320]",
				promptSection: 1,
				quietRows: "transition-opacity duration-base motion-reduce:transition-none",
				startCard: false,
				recentFolders: null,
				h2s: [],
				regions: [],
			},
		);
	});

	it("shares the launch folder's Worktree state with Next steps, so pressing Turn on Worktree reads Worktree is on", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Promise.resolve(
					new Response(
						"{}",
						{
							status: 404,
						},
					),
				),
			),
		);
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
						staleTime: Infinity,
					},
				},
			},
		);
		queryClient.setQueryData(
			recentSessionsInfiniteQueryOptions().queryKey,
			{
				pages: [
					{
						sessions: [
							listItem(
								"live",
								{
									bucket: "done",
									state: "idle",
								},
							),
						],
						nextCursor: null,
					},
				],
				pageParams: [null],
			},
		);
		queryClient.setQueryData(
			approvalsQueryOptions().queryKey,
			{
				approvals: [],
			},
		);
		queryClient.setQueryData(
			homeDismissalsQueryOptions.queryKey,
			{
				dismissals: {},
			},
		);
		queryClient.setQueryData(projectsQueryOptions().queryKey, [
			{
				id: "-projects-alpha",
				name: "alpha",
				projectPath: "/projects/alpha",
				sessionCount: 1,
				memoryCount: 0,
				planCount: 0,
				taskCount: 0,
				activeCount: 1,
				lastSessionCreatedAt: 0,
				lastActivity: new Date().toISOString(),
			},
		]);
		queryClient.setQueryData(
			recentSessionsQueryOptions(HOME_RECENT_LIMIT).queryKey,
			{
				sessions: [],
				nextCursor: null,
			},
		);
		queryClient.setQueryData(
			homeFolderStatusQueryOptions("/projects/alpha").queryKey,
			{
				exists: true,
				isGitRepo: true,
				headBranch: "main",
				defaultBranch: "main",
				uncommittedFiles: 0,
				hasRemote: true,
			},
		);
		await renderLanding(queryClient);

		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: /Turn on Worktree/,
				},
			),
		);

		const taken = await screen.findByTestId("start-card-worktree-apart");
		expect(
			{
				tag: taken.tagName,
				text: taken.textContent,
			},
		).toStrictEqual(
			{
				tag: "DIV",
				text: "Worktree is on",
			},
		);
	});

	it("turns the draft's mode to Auto from a pressed Turn on auto mode row and remembers it for the folder", async () =>
	{
		localStorage.clear();
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Promise.resolve(
					new Response(
						"{}",
						{
							status: 404,
						},
					),
				),
			),
		);
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
						staleTime: Infinity,
					},
				},
			},
		);
		queryClient.setQueryData(
			recentSessionsInfiniteQueryOptions().queryKey,
			{
				pages: [
					{
						sessions: [],
						nextCursor: null,
					},
				],
				pageParams: [null],
			},
		);
		queryClient.setQueryData(
			approvalsQueryOptions().queryKey,
			{
				approvals: [],
			},
		);
		queryClient.setQueryData(
			homeDismissalsQueryOptions.queryKey,
			{
				dismissals: {},
			},
		);
		queryClient.setQueryData(projectsQueryOptions().queryKey, [
			{
				id: "-projects-alpha",
				name: "alpha",
				projectPath: "/projects/alpha",
				sessionCount: 1,
				memoryCount: 0,
				planCount: 0,
				taskCount: 0,
				activeCount: 0,
				lastSessionCreatedAt: 0,
				lastActivity: new Date().toISOString(),
			},
		]);
		queryClient.setQueryData(
			recentSessionsQueryOptions(HOME_RECENT_LIMIT).queryKey,
			{
				sessions: [],
				nextCursor: null,
			},
		);
		queryClient.setQueryData(
			homeFolderStatusQueryOptions("/projects/alpha").queryKey,
			{
				exists: true,
				isGitRepo: false,
				headBranch: null,
				defaultBranch: null,
				uncommittedFiles: 0,
				hasRemote: true,
			},
		);
		const defaults =
		{
			model: null,
			effortLevel: null,
			defaultMode: "default",
			defaultModeManaged: false,
			repoDefaultMode: null,
			modelManaged: false,
			availableModels: null,
			bypassPermissionsAllowed: false,
			bypassUnavailable: "settings" as const,
			fastMode: false,
			fastModeBlocked: null,
			cliFallbackMode: "default" as const,
		};
		queryClient.setQueryData(composerDefaultsQueryOptions.queryKey, defaults);
		queryClient.setQueryData(composerFolderDefaultsQueryOptions("/projects/alpha").queryKey, defaults);
		queryClient.setQueryData(
			autoModeSetupQueryOptions("/projects/alpha").queryKey,
			{
				offered: true,
				setupComplete: false,
				denials: 0,
				dismissed: false,
				snoozedUntil: 0,
				autoModeIsDefault: true,
				sessionHistoryCount: 0,
			},
		);
		function DraftMode()
		{
			const {selected} = useHomeLaunchFolder();
			const {options} = useHomeLaunchOptions(selected?.projectPath);
			return <output aria-label="Draft mode">{options.permissionMode ?? "unset"}</output>;
		}
		await renderLanding(queryClient, <DraftMode />);

		fireEvent.click(await screen.findByTestId("start-card-auto-mode"));

		expect(
			{
				mode: screen.getByLabelText("Draft mode").textContent,
				row: screen.queryByTestId("start-card-auto-mode"),
				stored: JSON.parse(localStorage.getItem(FOLDER_PERMISSION_MODE_STORAGE_KEY) ?? "null"),
			},
		).toStrictEqual(
			{
				mode: "auto",
				row: null,
				stored:
				{
					"/projects/alpha": "auto",
				},
			},
		);
	});

	it("prefills the composer from a pressed Continue uncommitted work row, which stays hidden until the draft ends", async () =>
	{
		// An earlier Turn on Worktree press persisted Worktree on, which hides the row.
		localStorage.clear();
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Promise.resolve(
					new Response(
						"{}",
						{
							status: 404,
						},
					),
				),
			),
		);
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
						staleTime: Infinity,
					},
				},
			},
		);
		queryClient.setQueryData(
			recentSessionsInfiniteQueryOptions().queryKey,
			{
				pages: [
					{
						sessions: [
							listItem(
								"ended",
								{
									bucket: "done",
									state: "ended",
								},
							),
						],
						nextCursor: null,
					},
				],
				pageParams: [null],
			},
		);
		queryClient.setQueryData(
			approvalsQueryOptions().queryKey,
			{
				approvals: [],
			},
		);
		queryClient.setQueryData(
			homeDismissalsQueryOptions.queryKey,
			{
				dismissals: {},
			},
		);
		queryClient.setQueryData(projectsQueryOptions().queryKey, [
			{
				id: "-projects-alpha",
				name: "alpha",
				projectPath: "/projects/alpha",
				sessionCount: 1,
				memoryCount: 0,
				planCount: 0,
				taskCount: 0,
				activeCount: 0,
				lastSessionCreatedAt: 0,
				lastActivity: new Date().toISOString(),
			},
		]);
		queryClient.setQueryData(
			recentSessionsQueryOptions(HOME_RECENT_LIMIT).queryKey,
			{
				sessions: [],
				nextCursor: null,
			},
		);
		queryClient.setQueryData(
			homeFolderStatusQueryOptions("/projects/alpha").queryKey,
			{
				exists: true,
				isGitRepo: true,
				headBranch: "feat/x",
				defaultBranch: "main",
				uncommittedFiles: 3,
				hasRemote: true,
			},
		);
		const prefills: string[] = [];
		const unsubscribe = onHomeComposerPrefillRequest((text) => prefills.push(text));
		function EndDraft()
		{
			const {endDraft} = useHomeWorktree();
			return (
				<button type="button" onClick={endDraft}>
					End draft
				</button>
			);
		}
		try
		{
			await renderLanding(queryClient, <EndDraft />);

			fireEvent.click(
				await screen.findByRole(
					"button",
					{
						name: /Continue uncommitted work/,
					},
				),
			);

			expect(
				{
					prefills,
					row: screen.queryByRole(
						"button",
						{
							name: /Continue uncommitted work/,
						},
					),
				},
			).toStrictEqual(
				{
					prefills: [
						"Continue the work in progress on feat/x: look at the uncommitted changes, tell me what state they\u2019re in, and finish what\u2019s started.",
					],
					row: null,
				},
			);

			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "End draft",
					},
				),
			);

			expect(
				await screen.findByRole(
					"button",
					{
						name: /Continue uncommitted work/,
					},
				),
			).toBeTruthy();
		}
		finally
		{
			unsubscribe();
		}
	});

	it("prefills upstream's fix prompt from a pressed Fix the failing checks row, hidden until a new failure or a new draft", async () =>
	{
		localStorage.clear();
		const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () =>
			Promise.resolve(
				new Response(
					"{}",
					{
						status: 404,
					},
				),
			),
		);
		vi.stubGlobal("fetch", fetchMock);
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						retry: false,
						staleTime: Infinity,
					},
				},
			},
		);
		queryClient.setQueryData(
			recentSessionsInfiniteQueryOptions().queryKey,
			{
				pages: [
					{
						sessions: [
							listItem(
								"ended",
								{
									bucket: "done",
									state: "ended",
								},
							),
						],
						nextCursor: null,
					},
				],
				pageParams: [null],
			},
		);
		queryClient.setQueryData(
			approvalsQueryOptions().queryKey,
			{
				approvals: [],
			},
		);
		queryClient.setQueryData(
			homeDismissalsQueryOptions.queryKey,
			{
				dismissals: {},
			},
		);
		queryClient.setQueryData(projectsQueryOptions().queryKey, [
			{
				id: "-projects-alpha",
				name: "alpha",
				projectPath: "/projects/alpha",
				sessionCount: 1,
				memoryCount: 0,
				planCount: 0,
				taskCount: 0,
				activeCount: 0,
				lastSessionCreatedAt: 0,
				lastActivity: new Date().toISOString(),
			},
		]);
		queryClient.setQueryData(
			recentSessionsQueryOptions(HOME_RECENT_LIMIT).queryKey,
			{
				sessions: [],
				nextCursor: null,
			},
		);
		queryClient.setQueryData(
			homeFolderStatusQueryOptions("/projects/alpha").queryKey,
			{
				exists: true,
				isGitRepo: true,
				headBranch: "feat/x",
				defaultBranch: "main",
				uncommittedFiles: 0,
				hasRemote: true,
			},
		);
		const pr: NonNullable<FolderPr["pr"]> =
		{
			repo: "owner/repo",
			number: 7,
			title: "Add the thing",
			branch: "feat/x",
			failing: true,
			failingCheckName: "lint",
			failureStamp: "s1\nlint",
			unansweredReviewComments: 0,
			newestReviewCommentId: 0,
		};
		const prKey = homeFolderPrQueryOptions("/projects/alpha", "feat/x").queryKey;
		queryClient.setQueryData(
			prKey,
			{
				status: "found",
				pr,
			},
		);
		const prefills: string[] = [];
		const unsubscribe = onHomeComposerPrefillRequest((text) => prefills.push(text));
		function EndDraft()
		{
			const {endDraft} = useHomeWorktree();
			return (
				<button type="button" onClick={endDraft}>
					End draft
				</button>
			);
		}
		const ciRow = () =>
			screen.queryByRole(
				"button",
				{
					name: /^Fix the failing checks/,
				},
			);
		try
		{
			await renderLanding(queryClient, <EndDraft />);

			fireEvent.click(
				await screen.findByRole(
					"button",
					{
						name: /^Fix the failing checks/,
					},
				),
			);

			expect(
				{
					prefills,
					row: ciRow(),
				},
			).toStrictEqual(
				{
					prefills: ["Fix the failing CI checks on feat/x: find out why they fail and fix them."],
					row: null,
				},
			);

			act(() =>
			{
				queryClient.setQueryData(
					prKey,
					{
						status: "found",
						pr:
						{
							...pr,
							failureStamp: "s2\nlint",
						},
					},
				);
			});
			fireEvent.click(
				await screen.findByRole(
					"button",
					{
						name: /^Fix the failing checks/,
					},
				),
			);
			expect(ciRow()).toBeNull();

			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "End draft",
					},
				),
			);

			expect(
				await screen.findByRole(
					"button",
					{
						name: /^Fix the failing checks/,
					},
				),
			).toBeTruthy();
			expect(
				{
					prefills: prefills.length,
					folderPrFetches: fetchMock.mock.calls.filter(([url]) => String(url).includes("folder-pr")).length,
				},
			).toStrictEqual(
				{
					prefills: 2,
					folderPrFetches: 0,
				},
			);
		}
		finally
		{
			unsubscribe();
		}
	});
});
