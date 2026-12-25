// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vite-plus/test";

import {SessionRowFacts} from "../src/components/session-row-facts";
import {ToastProvider} from "../src/components/toast";
import {sessionOpenInQueryOptions} from "../src/lib/api/sessions";
import {takePendingHomeLaunchFolder} from "../src/lib/home-composer-focus";

const SESSION_ID = "session-test-101";
const PROJECT_ID = "project-test-101";
const PROJECT_PATH = "/tmp/test/example";

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
});

async function renderFacts(githubUrl: string | null, projectPath: string | null = PROJECT_PATH)
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					staleTime: Infinity,
				},
			},
		},
	);
	queryClient.setQueryData(
		sessionOpenInQueryOptions(SESSION_ID).queryKey,
		{
			cwd: PROJECT_PATH,
			bridgeSessionId: null,
			remoteControl: null,
			remoteHistory: null,
			githubUrl,
		},
	);
	const rootRoute = createRootRoute();
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([
				createRoute(
					{
						getParentRoute: () => rootRoute,
						path: "/",
						component: () => null,
					},
				),
				createRoute(
					{
						getParentRoute: () => rootRoute,
						path: "/session/$id",
						component: () => (
							<SessionRowFacts
								sessionId={SESSION_ID}
								session={
								{
									projectId: PROJECT_ID,
									projectName: "example",
									projectPath,
									cwd: PROJECT_PATH,
									gitBranch: "user/topic a",
								}}
								hostLabel="Example Terminal"
							/>
						),
					},
				),
			]),
			history: createMemoryHistory(
				{
					initialEntries: [`/session/${SESSION_ID}`],
				},
			),
		},
	);
	await router.load();
	render(
		<QueryClientProvider client={queryClient}>
			<ToastProvider>
				<RouterProvider router={router} />
			</ToastProvider>
		</QueryClientProvider>,
	);
	await screen.findByTestId("composer-row-facts");
	return router;
}

/** Opens a fact's menu and gives its row names. */
async function openRows(name: string): Promise<(string | null)[]>
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name,
			},
		),
	);
	await screen.findByRole("menu");
	return screen.getAllByRole("menuitem").map((row) => row.textContent);
}

it("opens the folder's and branch's actions, each with its GitHub page only when known", async () =>
{
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	await renderFacts("https://github.com/alice/example");
	const folderWithRepository = await openRows("Folder: example");
	cleanup();
	await renderFacts("https://github.com/alice/example");
	const branchWithRepository = await openRows("Branch: user/topic a");
	fireEvent.click(
		screen.getByRole(
			"menuitem",
			{
				name: "Open branch on GitHub",
			},
		),
	);
	cleanup();
	await renderFacts(null);
	const folderWithoutRepository = await openRows("Folder: example");
	cleanup();
	await renderFacts(null);
	const branchWithoutRepository = await openRows("Branch: user/topic a");

	expect(
		{
			folderWithRepository,
			folderWithoutRepository,
			branchWithRepository,
			branchWithoutRepository,
			opened: open.mock.calls,
		},
	).toStrictEqual(
		{
			folderWithRepository: ["Open in Finder", "Copy path", "Open repository on GitHub"],
			folderWithoutRepository: ["Open in Finder", "Copy path"],
			branchWithRepository: ["Copy branch name", "Open branch on GitHub"],
			branchWithoutRepository: ["Copy branch name"],
			opened: [["https://github.com/alice/example/tree/user/topic%20a", "_blank", "noopener,noreferrer"]],
		},
	);
});

it("starts a new session from the place, at home with this session's folder selected", async () =>
{
	const router = await renderFacts(null);
	const rows = await openRows("Environment: Example Terminal");
	fireEvent.click(screen.getByRole("menuitem"));
	await waitFor(() =>
	{
		expect(router.state.location.pathname).toBe("/");
	});

	expect(
		{
			rows,
			launchFolder: takePendingHomeLaunchFolder(),
		},
	).toStrictEqual(
		{
			rows: ["New session"],
			launchFolder: PROJECT_ID,
		},
	);
});

it("leaves the place as plain text when the session's project folder can't start a session", async () =>
{
	await renderFacts(null, null);

	expect(
		Array.from(screen.getByTestId("composer-row-facts").children, (fact) => [fact.tagName, fact.textContent]),
	).toStrictEqual([
		["BUTTON", "example"],
		["SPAN", "Example Terminal"],
		["BUTTON", "user/topic a"],
	]);
});
