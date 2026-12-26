// @vitest-environment jsdom

import {act, cleanup, render, waitFor} from "@testing-library/react";
import type {ReactElement} from "react";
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

import
{
	useHomeLaunchFolder,
	useHomeLaunchOptions,
	type HomeLaunchFolder,
	type HomeLaunchOptions,
} from "../src/components/home/launch-folder";
import {HomeLaunchFolderProvider} from "../src/components/home/launch-folder-provider";
import {useHomeNextSteps} from "../src/components/home/use-home-next-steps";
import {approvalsQueryOptions} from "../src/lib/api/approvals";
import {autoModeSetupQueryOptions} from "../src/lib/api/auto-mode-setup";
import {composerDefaultsQueryOptions, composerFolderDefaultsQueryOptions} from "../src/lib/api/composer-defaults";
import {homeDismissalsQueryOptions} from "../src/lib/api/home-dismissals";
import {homeFolderStatusQueryOptions} from "../src/lib/api/home-folder-status";
import {projectsQueryOptions} from "../src/lib/api/projects";
import {recentSessionsInfiniteQueryOptions, type SessionListItem} from "../src/lib/api/sessions";
import type {NextStepCandidate} from "../src/lib/home-next-steps";
import {holdAnswered, releaseAnswered} from "../src/lib/answered-sessions";
import {__awaitingAckTesting, ack} from "../src/lib/awaiting-ack-store";

const MINUTE = 60 * 1000;

function listItem(id: string): SessionListItem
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
	};
}

const APPROVALS =
{
	approvals: [
		{
			sessionId: "waiting",
			projectId: "-projects-alpha",
			projectName: "alpha",
			toolName: "ExitPlanMode" as const,
			toolUseId: "toolu_1",
			blockedSince: new Date(Date.now() - 5 * MINUTE).toISOString(),
			planFilename: null,
			questionPreview: null,
			questionOptions: [],
		},
	],
};

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

/** Renders the hook and records, per render, undefined or each row's detail. */
async function renderHook(
	queryClient: QueryClient,
	describeRow: (candidate: NextStepCandidate) => string | null = (candidate) => candidate.detail,
	wrap: (probe: ReactElement) => ReactElement = (probe) => probe,
): Promise<((string | null)[] | undefined)[]>
{
	const frames: ((string | null)[] | undefined)[] = [];
	function Probe()
	{
		const nextSteps = useHomeNextSteps();
		frames.push(nextSteps?.rows.map((row) => (row.type === "row" ? describeRow(row.candidate) : row.type)));
		return null;
	}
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
			component: () => wrap(<Probe />),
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
	return frames;
}

function seededClient(): QueryClient
{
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
					sessions: [listItem("waiting")],
					nextCursor: null,
				},
			],
			pageParams: [null],
		},
	);
	queryClient.setQueryData(
		homeDismissalsQueryOptions.queryKey,
		{
			dismissals: {},
		},
	);
	return queryClient;
}

describe("useHomeNextSteps", () =>
{
	it("stays undefined until approvals settle, so the first rendered detail is Needs permission", async () =>
	{
		let resolveApprovals: (response: Response) => void = () =>
		{
		};
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) =>
				url === "/api/approvals"
					? new Promise<Response>((resolve) =>
						{
							resolveApprovals = resolve;
						})
					: new Response(
							"{}",
							{
								status: 404,
							},
						),
			),
		);
		const frames = await renderHook(seededClient());
		await waitFor(() =>
		{
			expect(frames.length).toBeGreaterThan(0);
		});

		expect(frames.every((frame) => frame === undefined)).toBe(true);

		act(() =>
		{
			resolveApprovals(Response.json(APPROVALS));
		});
		await waitFor(() =>
		{
			expect(frames.at(-1)).toStrictEqual(["Needs permission"]);
		});

		expect(frames.filter((frame) => frame !== undefined)).toStrictEqual(
			frames.filter((frame) => frame !== undefined).map(() => ["Needs permission"]),
		);
	});

	it("drops a waiting session's row the moment this tab answers it", async () =>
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
		const queryClient = seededClient();
		queryClient.setQueryData(approvalsQueryOptions().queryKey, APPROVALS);
		const frames = await renderHook(queryClient);
		await waitFor(() =>
		{
			expect(frames.at(-1)).toStrictEqual(["Needs permission"]);
		});
		act(() =>
		{
			holdAnswered("waiting", "toolu_1");
		});
		const answered = frames.at(-1);
		releaseAnswered("waiting");

		expect(answered).toStrictEqual([]);
	});

	it("drops a waiting session's row once this browser marks it completed", async () =>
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
		const queryClient = seededClient();
		queryClient.setQueryData(approvalsQueryOptions().queryKey, APPROVALS);
		const frames = await renderHook(queryClient);
		await waitFor(() =>
		{
			expect(frames.at(-1)).toStrictEqual(["Needs permission"]);
		});
		const recent = queryClient.getQueryData(recentSessionsInfiniteQueryOptions().queryKey);
		const mtime = recent?.pages[0]?.sessions[0]?.mtime ?? "";
		act(() =>
		{
			ack("waiting", Date.parse(mtime));
		});
		const acked = frames.at(-1);
		__awaitingAckTesting.reset();

		expect(acked).toStrictEqual([]);
	});

	it("keeps the list mounted once settled, even when a source resets and refetches", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) =>
				url === "/api/approvals"
					? new Promise<Response>(() => {})
					: new Response(
							"{}",
							{
								status: 404,
							},
						),
			),
		);
		const queryClient = seededClient();
		queryClient.setQueryData(approvalsQueryOptions().queryKey, APPROVALS);
		const frames = await renderHook(queryClient);
		await waitFor(() =>
		{
			expect(frames.at(-1)).toStrictEqual(["Needs permission"]);
		});
		const settledAt = frames.length;

		act(() =>
		{
			void queryClient.resetQueries(
				{
					queryKey: approvalsQueryOptions().queryKey,
				},
			);
			void queryClient.resetQueries(
				{
					queryKey: recentSessionsInfiniteQueryOptions().queryKey,
				},
			);
		});
		await waitFor(() =>
		{
			expect(frames.length).toBeGreaterThan(settledAt);
		});

		expect(frames.slice(settledAt)).toStrictEqual(frames.slice(settledAt).map(() => ["Needs permission"]));
	});

	describe("Session running here", () =>
	{
		function folderClient(state: SessionListItem["state"], project = "-projects-alpha"): QueryClient
		{
			const queryClient = seededClient();
			queryClient.setQueryData(
				recentSessionsInfiniteQueryOptions().queryKey,
				{
					pages: [
						{
							sessions: [
								{
									...listItem("live"),
									project,
									state,
									bucket: "done",
								},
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
			return queryClient;
		}

		it("suggests Turn on Worktree while a live CLI runs in the launch folder", async () =>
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
			const frames = await renderHook(folderClient("idle"));
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual(["Session running here"]);
			});
		});

		it("doesn't for an ended session or one in another folder", async () =>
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
			const ended = await renderHook(folderClient("ended"));
			await waitFor(() =>
			{
				expect(ended.at(-1)).toStrictEqual([]);
			});
			cleanup();
			const elsewhere = await renderHook(folderClient("idle", "-projects-alpha-sub"));
			await waitFor(() =>
			{
				expect(elsewhere.at(-1)).toStrictEqual([]);
			});
		});
	});

	describe("Hit an error", () =>
	{
		function erroredClient(sessions: SessionListItem[]): QueryClient
		{
			const queryClient = seededClient();
			queryClient.setQueryData(
				recentSessionsInfiniteQueryOptions().queryKey,
				{
					pages: [
						{
							sessions,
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
			queryClient.setQueryData(projectsQueryOptions().queryKey, [
				{
					id: "-projects-alpha",
					name: "alpha",
					projectPath: "/projects/alpha",
					sessionCount: sessions.length,
					memoryCount: 0,
					planCount: 0,
					taskCount: 0,
					activeCount: 0,
					lastSessionCreatedAt: 0,
					lastActivity: new Date().toISOString(),
				},
			]);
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
			return queryClient;
		}

		function errored(id: string, erroredAt: string, project = "-projects-alpha"): SessionListItem
		{
			return {
				...listItem(id),
				project,
				state: "ended",
				bucket: "blocked",
				unseenError: true,
				erroredAt,
			};
		}

		const describeRow = (candidate: NextStepCandidate) =>
			`${candidate.id} ${candidate.title} · ${candidate.detail}`;

		it("lists only the launch folder's newest errored session as a resume-session row, never as waiting", async () =>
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
			const frames = await renderHook(
				erroredClient([
					errored("older", "1999-12-31T00:00:01.000Z"),
					errored("newer", "1999-12-31T00:00:02.000Z"),
					errored("elsewhere", "1999-12-31T00:00:03.000Z", "-projects-beta"),
				]),
				describeRow,
			);
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual(["resume-session Title newer · Hit an error"]);
			});
		});

		it("skips an errored session with a blank or stand-in title, like upstream's folder scan", async () =>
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
			const describeWithSubject = (candidate: NextStepCandidate) =>
				`${candidate.id} ${candidate.subject} ${candidate.title} · ${candidate.detail}`;
			const untitled = [
				{
					...errored("blank", "1999-12-31T00:00:02.000Z"),
					title: "  ",
				},
				{
					...errored("folder-stand-in", "1999-12-31T00:00:03.000Z"),
					title: "example-repo",
					titleIsStandIn: true as const,
				},
				{
					...errored("untitled-stand-in", "1999-12-31T00:00:04.000Z"),
					title: "Untitled",
					titleIsStandIn: true as const,
				},
			];
			const frames = await renderHook(
				erroredClient([errored("older", "1999-12-31T00:00:01.000Z"), ...untitled]),
				describeWithSubject,
			);
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual(["resume-session older Title older · Hit an error"]);
			});
			cleanup();
			const untitledOnly = await renderHook(erroredClient(untitled), describeWithSubject);
			await waitFor(() =>
			{
				expect(untitledOnly.at(-1)).toStrictEqual([]);
			});
		});

		it("lists nothing once the error is seen, though the sidebar still draws the row failed", async () =>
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
			const frames = await renderHook(
				erroredClient([
					{
						...listItem("seen"),
						state: "ended",
						bucket: "done",
						failedAt: "1999-12-31T00:00:01.000Z",
					},
				]),
				describeRow,
			);
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([]);
			});
		});
	});

	describe("folder PR", () =>
	{
		const FOLDER_PR_URL = "/api/home/folder-pr?path=%2Fprojects%2Falpha&branch=feat";

		function prClient(headBranch: string): QueryClient
		{
			const queryClient = seededClient();
			queryClient.setQueryData(
				recentSessionsInfiniteQueryOptions().queryKey,
				{
					pages: [
						{
							sessions: [
								{
									...listItem("elsewhere"),
									project: "-projects-beta",
									state: "ended",
									bucket: "done",
									prStatus:
									{
										number: 3,
										state: "open",
										url: "https://github.com/owner/beta/pull/3",
										title: "Other PR",
										checks:
										{
											passed: 0,
											failed: 1,
											pending: 0,
										},
										failingChecks: ["build"],
										unresolvedReviewThreads: 2,
									},
								},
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
			queryClient.setQueryData(projectsQueryOptions().queryKey, [
				{
					id: "-projects-alpha",
					name: "alpha",
					projectPath: "/projects/alpha",
					sessionCount: 0,
					memoryCount: 0,
					planCount: 0,
					taskCount: 0,
					activeCount: 0,
					lastSessionCreatedAt: 0,
					lastActivity: new Date().toISOString(),
				},
			]);
			queryClient.setQueryData(
				homeFolderStatusQueryOptions("/projects/alpha").queryKey,
				{
					exists: true,
					isGitRepo: true,
					headBranch,
					defaultBranch: "main",
					uncommittedFiles: 0,
					hasRemote: true,
				},
			);
			return queryClient;
		}

		const fetchFolderPr = vi.fn<(url: string) => Promise<Response>>(async (url) =>
			Promise.resolve(
				url === FOLDER_PR_URL
					? Response.json(
							{
								status: "found",
								pr:
								{
									repo: "owner/alpha",
									number: 9,
									title: "Alpha PR",
									branch: "feat",
									failing: true,
									failureStamp: "sha",
									unansweredReviewComments: 1,
									newestReviewCommentId: 4,
								},
							},
						)
					: new Response(
							"{}",
							{
								status: 404,
							},
						),
			),
		);

		const describeRow = (candidate: NextStepCandidate) =>
			`${candidate.id} ${candidate.title} · ${candidate.detail}`;

		it("shows only the launch folder branch's PR rows, not other sessions' PRs", async () =>
		{
			fetchFolderPr.mockClear();
			vi.stubGlobal("fetch", fetchFolderPr);
			const frames = await renderHook(prClient("feat"), describeRow);
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([
					"pr-ci-failed Fix the failing checks · null",
					"pr-review-comments Answer 1 review comment · Alpha PR",
				]);
			});
		});

		it("doesn't look up a PR for the default branch", async () =>
		{
			fetchFolderPr.mockClear();
			vi.stubGlobal("fetch", fetchFolderPr);
			const frames = await renderHook(prClient("main"), describeRow);
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([]);
			});
			expect(fetchFolderPr.mock.calls.filter(([url]) => url.startsWith("/api/home/folder-pr"))).toStrictEqual([]);
		});

		it("drops the PR rows while launching and on a folder switch, with no frame of the old folder's rows", async () =>
		{
			fetchFolderPr.mockClear();
			vi.stubGlobal("fetch", fetchFolderPr);
			const queryClient = prClient("feat");
			queryClient.setQueryData(projectsQueryOptions().queryKey, [
				...(queryClient.getQueryData(projectsQueryOptions().queryKey) ?? []),
				{
					id: "-projects-beta",
					name: "beta",
					projectPath: "/projects/beta",
					sessionCount: 0,
					memoryCount: 0,
					planCount: 0,
					taskCount: 0,
					activeCount: 0,
					lastSessionCreatedAt: 0,
					lastActivity: new Date().toISOString(),
				},
			]);
			queryClient.setQueryData(
				homeFolderStatusQueryOptions("/projects/beta").queryKey,
				{
					exists: true,
					isGitRepo: true,
					headBranch: "main",
					defaultBranch: "main",
					uncommittedFiles: 0,
					hasRemote: true,
				},
			);
			let launchFolder: HomeLaunchFolder | undefined;
			function Controls()
			{
				launchFolder = useHomeLaunchFolder();
				return null;
			}
			const frames = await renderHook(queryClient, describeRow, (probe) => (
				<HomeLaunchFolderProvider>
					<Controls />
					{probe}
				</HomeLaunchFolderProvider>
			));
			const prRows = [
				"pr-ci-failed Fix the failing checks · null",
				"pr-review-comments Answer 1 review comment · Alpha PR",
			];
			act(() =>
			{
				launchFolder?.select("-projects-alpha");
			});
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual(prRows);
			});

			act(() =>
			{
				launchFolder?.setLaunching(true);
			});
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([]);
			});
			act(() =>
			{
				launchFolder?.setLaunching(false);
			});
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual(prRows);
			});

			const switchedAt = frames.length;
			act(() =>
			{
				launchFolder?.select("-projects-beta");
			});
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([]);
			});
			expect(
				frames.slice(switchedAt).filter((frame) => frame?.some((row) => row?.startsWith("pr-"))),
			).toStrictEqual([]);
			expect(
				fetchFolderPr.mock.calls.map(([url]) => url).filter((url) => url.startsWith("/api/home/folder-pr")),
			).toStrictEqual([FOLDER_PR_URL]);
		});
	});

	describe("Turn on auto mode", () =>
	{
		function autoClient({
			defaultMode,
			autoModeIsDefault,
		}: {
			defaultMode: string;
			autoModeIsDefault: boolean;
		}): QueryClient
		{
			const queryClient = seededClient();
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
			const defaults =
			{
				model: null,
				effortLevel: null,
				defaultMode,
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
					autoModeIsDefault,
					sessionHistoryCount: 0,
				},
			);
			return queryClient;
		}

		async function renderAutoMode(queryClient: QueryClient)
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
			const controls:
			{
				options?: HomeLaunchOptions;
			} = {};
			function Controls()
			{
				const {selected} = useHomeLaunchFolder();
				controls.options = useHomeLaunchOptions(selected?.projectPath);
				return null;
			}
			const frames = await renderHook(
				queryClient,
				(candidate) => `${candidate.id} ${candidate.title}`,
				(probe) => (
					<HomeLaunchFolderProvider>
						<Controls />
						{probe}
					</HomeLaunchFolderProvider>
				),
			);
			await waitFor(() =>
			{
				expect(frames.at(-1)).toBeDefined();
			});
			return {
				frames,
				setPermissionMode: (mode: Parameters<HomeLaunchOptions["setPermissionMode"]>[0]) =>
				{
					act(() =>
					{
						controls.options?.setPermissionMode(mode);
					});
				},
			};
		}

		it("follows the draft's mode: hidden at Auto, shown after a Manual pick, gone again after Auto", async () =>
		{
			const {frames, setPermissionMode} = await renderAutoMode(
				autoClient(
					{
						defaultMode: "auto",
						autoModeIsDefault: true,
					},
				),
			);
			const atAuto = frames.at(-1);
			setPermissionMode("default");
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual(["auto-mode Turn on auto mode"]);
			});
			setPermissionMode("auto");
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([]);
			});

			expect(atAuto).toStrictEqual([]);
		});

		it("never offers it when an Auto pick would owe the consent dialog", async () =>
		{
			const {frames, setPermissionMode} = await renderAutoMode(
				autoClient(
					{
						defaultMode: "default",
						autoModeIsDefault: false,
					},
				),
			);
			const atRest = frames.at(-1);
			setPermissionMode("default");

			expect([atRest, frames.at(-1)]).toStrictEqual([[], []]);
		});
	});

	describe("lifecycle", () =>
	{
		function project(name: string)
		{
			return {
				id: `-projects-${name}`,
				name,
				projectPath: `/projects/${name}`,
				sessionCount: 1,
				memoryCount: 0,
				planCount: 0,
				taskCount: 0,
				activeCount: 1,
				lastSessionCreatedAt: 0,
				lastActivity: new Date().toISOString(),
			};
		}

		function lifecycleClient(): QueryClient
		{
			const queryClient = seededClient();
			queryClient.setQueryData(
				recentSessionsInfiniteQueryOptions().queryKey,
				{
					pages: [
						{
							sessions: [
								{
									...listItem("live"),
									state: "idle",
									bucket: "done",
								},
								{
									...listItem("failed"),
									state: "ended",
									bucket: "blocked",
									unseenError: true,
									erroredAt: "1999-12-31T00:00:01.000Z",
								},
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
			queryClient.setQueryData(projectsQueryOptions().queryKey, [project("alpha"), project("beta")]);
			queryClient.setQueryData(
				homeFolderStatusQueryOptions("/projects/alpha").queryKey,
				{
					exists: true,
					isGitRepo: true,
					headBranch: "feature",
					defaultBranch: "main",
					uncommittedFiles: 2,
					hasRemote: true,
				},
			);
			queryClient.setQueryData(
				homeFolderStatusQueryOptions("/projects/beta").queryKey,
				{
					exists: true,
					isGitRepo: true,
					headBranch: "main",
					defaultBranch: "main",
					uncommittedFiles: 0,
					hasRemote: true,
				},
			);
			return queryClient;
		}

		it("recomputes the folder rows when the folder changes and drops them all while launching", async () =>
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
			let launchFolder: HomeLaunchFolder | undefined;
			function Controls()
			{
				launchFolder = useHomeLaunchFolder();
				return null;
			}
			const frames = await renderHook(
				lifecycleClient(),
				(candidate) => `${candidate.id} ${candidate.title}`,
				(probe) => (
					<HomeLaunchFolderProvider>
						<Controls />
						{probe}
					</HomeLaunchFolderProvider>
				),
			);
			act(() =>
			{
				launchFolder?.select("-projects-alpha");
			});
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([
					"resume-session Title failed",
					"worktree-apart Turn on Worktree",
					"continue-branch Continue uncommitted work",
				]);
			});

			act(() =>
			{
				launchFolder?.select("-projects-beta");
			});
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([]);
			});

			act(() =>
			{
				launchFolder?.select("-projects-alpha");
			});
			await waitFor(() =>
			{
				expect(frames.at(-1)).toHaveLength(3);
			});
			act(() =>
			{
				launchFolder?.setLaunching(true);
			});
			await waitFor(() =>
			{
				expect(frames.at(-1)).toStrictEqual([]);
			});
		});
	});
});
