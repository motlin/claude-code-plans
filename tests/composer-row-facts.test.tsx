// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeAll, expect, it, onTestFinished, vi} from "vite-plus/test";

import {SessionRowFacts} from "../src/components/session-row-facts";
import {switchBranchMenu} from "../src/components/switch-branch-menu-module";
import {ToastProvider} from "../src/components/toast";
import {sessionOpenInQueryOptions} from "../src/lib/api/sessions";
import {prefillEmptyComposer, registerComposer} from "../src/lib/context-attach";
import {takePendingHomeLaunchFolder} from "../src/lib/home-composer-focus";

vi.mock("../src/lib/context-attach", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/lib/context-attach")>()),
	prefillEmptyComposer: vi.fn<typeof prefillEmptyComposer>(),
}));

const SESSION_ID = "session-test-101";
const PROJECT_ID = "project-test-101";
const PROJECT_PATH = "/tmp/test/example";

beforeAll(async () => switchBranchMenu.preload());

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.mocked(prefillEmptyComposer).mockReset();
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
					retry: false,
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

/** A mounted message box holding `draft`, whose sends are counted. */
function mountComposer(draft = "")
{
	const box = document.createElement("textarea");
	document.body.append(box);
	const submit = vi.fn<() => void>();
	const unregister = registerComposer(
		SESSION_ID,
		{
			insertText: () => undefined,
			focus: () => undefined,
			getText: () => draft,
			submit,
		},
	);
	onTestFinished(() =>
	{
		unregister();
		box.remove();
	});
	return {
		box,
		submit,
	};
}

/** Answers the branches route, and gives the URLs asked for. */
function stubBranches(answer: () => Promise<Response>): string[]
{
	const urls: string[] = [];
	vi.stubGlobal("fetch", async (url: string) =>
	{
		urls.push(url);
		return answer();
	});
	return urls;
}

const listBranches = async (): Promise<Response> =>
	Promise.resolve(
		Response.json(
			{
				branches: ["user/topic a", "main", "feat/x", "bad\u200bname"],
				current: "user/topic a",
			},
		),
	);

const branchRows = () => screen.getAllByRole("menuitemradio");

async function openSwitchBranch(): Promise<void>
{
	await openRows("Branch: user/topic a");
	fireEvent.click(
		screen.getByRole(
			"menuitem",
			{
				name: /^Switch branch/,
			},
		),
	);
	await screen.findByPlaceholderText("Search branches…");
}

async function pickBranch(name: string): Promise<void>
{
	await openSwitchBranch();
	await screen.findAllByRole("menuitemradio");
	fireEvent.click(
		screen.getByRole(
			"menuitemradio",
			{
				name,
			},
		),
	);
	await waitFor(() =>
	{
		expect(screen.queryByRole("menu")).toBeNull();
	});
}

it("lists the folder's branches under Switch branch, searchable, with the current one checked", async () =>
{
	mountComposer();
	const urls = stubBranches(listBranches);
	await renderFacts(null);
	const preload = vi.spyOn(switchBranchMenu, "preload");
	const preloads = ["Folder: example", "Branch: user/topic a"].map((name) =>
	{
		const button = screen.getByRole(
			"button",
			{
				name,
			},
		);
		return [fireEvent.pointerEnter, fireEvent.focus].map((reach) =>
		{
			preload.mockClear();
			reach(button);
			return preload.mock.calls.length;
		});
	});
	const rows = await openRows("Branch: user/topic a");
	const urlsBeforeOpening = [...urls];
	fireEvent.click(
		screen.getByRole(
			"menuitem",
			{
				name: /^Switch branch/,
			},
		),
	);
	const loading = (await screen.findByText("Loading branches…")).textContent;
	await screen.findAllByRole("menuitemradio");
	const all = branchRows().map((row) => [row.textContent, row.getAttribute("aria-checked")]);
	const search = screen.getByPlaceholderText("Search branches…");
	fireEvent.change(
		search,
		{
			target:
			{
				value: "feat",
			},
		},
	);
	await waitFor(() =>
	{
		expect(branchRows()).toHaveLength(1);
	});
	const found = branchRows().map((row) => row.textContent);
	fireEvent.change(
		search,
		{
			target:
			{
				value: "no-such-branch",
			},
		},
	);

	expect(
		{
			preloads,
			rows,
			urlsBeforeOpening,
			loading,
			urls,
			all,
			found,
			none: (await screen.findByText("No branches match")).textContent,
		},
	).toStrictEqual(
		{
			preloads: [
				[0, 0],
				[1, 1],
			],
			rows: ["Switch branchAsks Claude", "Copy branch name"],
			urlsBeforeOpening: [],
			loading: "Loading branches…",
			urls: [`/api/sessions/${SESSION_ID}/branches`],
			all: [
				["user/topic a", "true"],
				["main", "false"],
				["feat/x", "false"],
				["bad\u200bname", "false"],
			],
			found: ["feat/x"],
			none: "No branches match",
		},
	);
});

it("says when the branches couldn't be loaded", async () =>
{
	mountComposer();
	stubBranches(async () =>
		Promise.resolve(
			Response.json(
				{
					error: "fake failure",
				},
				{
					status: 500,
				},
			),
		),
	);
	await renderFacts(null);
	await openSwitchBranch();

	expect((await screen.findByText("Couldn’t load branches.")).textContent).toBe("Couldn’t load branches.");
});

it("prefills the message box with the picked branch, replacing its own earlier text, and never sends", async () =>
{
	const {box, submit} = mountComposer();
	stubBranches(listBranches);
	vi.mocked(prefillEmptyComposer).mockImplementation(() =>
	{
		box.focus();
		return "inserted";
	});
	await renderFacts(null);
	await pickBranch("user/topic a");
	const afterCurrent = vi.mocked(prefillEmptyComposer).mock.calls.length;
	await pickBranch("main");
	const focused = document.activeElement === box;
	await pickBranch("feat/x");

	expect(
		{
			afterCurrent,
			calls: vi.mocked(prefillEmptyComposer).mock.calls,
			focused,
			sends: submit.mock.calls,
		},
	).toStrictEqual(
		{
			afterCurrent: 0,
			calls: [
				[
					SESSION_ID,
					"Switch to the branch `main`.",
					{
						replaceable: undefined,
						ignoreStrayEnter: true,
					},
				],
				[
					SESSION_ID,
					"Switch to the branch `feat/x`.",
					{
						replaceable: "Switch to the branch `main`.",
						ignoreStrayEnter: true,
					},
				],
			],
			focused: true,
			sends: [],
		},
	);
});

it("warns instead of switching over a draft, an unready message box or an unsafe name", async () =>
{
	const HAS_DRAFT = "Can’t switch branches while the message box has a draft. You can send or clear it first.";
	const UNAVAILABLE = "Can’t switch branches until the message box is ready. Try again in a moment.";
	const REFUSED = "Couldn’t switch to that branch from here. You can ask Claude in the message box.";
	mountComposer();
	stubBranches(listBranches);
	await renderFacts(null);
	vi.mocked(prefillEmptyComposer).mockReturnValueOnce("has_draft").mockReturnValueOnce("unavailable");
	await pickBranch("main");
	const hasDraft = (await screen.findByText(HAS_DRAFT)).textContent;
	await pickBranch("main");
	const unavailable = (await screen.findByText(UNAVAILABLE)).textContent;
	await pickBranch("bad\u200bname");
	const refused = (await screen.findByText(REFUSED)).textContent;
	const picks = vi.mocked(prefillEmptyComposer).mock.calls.map(([, text]) => text);
	cleanup();

	expect(
		{
			hasDraft,
			unavailable,
			refused,
			picks,
		},
	).toStrictEqual(
		{
			hasDraft: HAS_DRAFT,
			unavailable: UNAVAILABLE,
			refused: REFUSED,
			picks: ["Switch to the branch `main`.", "Switch to the branch `main`."],
		},
	);
});

it("draws Switch branch as a plain row that only warns while the message box holds a draft", async () =>
{
	mountComposer("fake draft");
	const urls = stubBranches(listBranches);
	await renderFacts(null);
	const rows = await openRows("Branch: user/topic a");
	fireEvent.click(
		screen.getByRole(
			"menuitem",
			{
				name: "Switch branch",
			},
		),
	);
	const warning = await screen.findByText(
		"Can’t switch branches while the message box has a draft. You can send or clear it first.",
	);

	expect(
		{
			rows,
			warned: warning.isConnected,
			urls,
			calls: vi.mocked(prefillEmptyComposer).mock.calls,
		},
	).toStrictEqual(
		{
			rows: ["Switch branch", "Copy branch name"],
			warned: true,
			urls: [],
			calls: [],
		},
	);
});
