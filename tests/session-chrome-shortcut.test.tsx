// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {act, cleanup, render, screen, waitFor} from "@testing-library/react";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";
import {ClaudeEventsProvider} from "../src/components/claude-events-provider";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import
{
	sessionDetailQueryOptions,
	sessionSubagentsQueryOptions,
	transcriptQueryOptions,
	type SessionDetailData,
} from "../src/lib/api/sessions";
import {SessionPage} from "../src/components/session-page";
import {ToastProvider} from "../src/components/toast";
import {SettingsProvider} from "../src/components/settings-provider";
import {preloadSessionPageChunks} from "./session-page-chunks";

// The deferred chunks these tests render, loaded up front as the page warms them before first use.
beforeAll(async () =>
{
	await preloadSessionPageChunks();
});

// session-chat pulls in HMR-persisted module state that jsdom cannot evaluate.
vi.mock("../src/components/session-chat", () => (
{
	SessionChat: () => null,
}));

class TestEventSource extends EventTarget
{
	readonly close = vi.fn<() => void>();
	onerror: ((event: Event) => void) | null = null;
}

class FakeStorage implements Storage
{
	readonly values = new Map<string, string>();

	get length(): number
	{
		return this.values.size;
	}

	clear(): void
	{
		this.values.clear();
	}

	getItem(key: string): string | null
	{
		return this.values.get(key) ?? null;
	}

	key(index: number): string | null
	{
		return [...this.values.keys()][index] ?? null;
	}

	removeItem(key: string): void
	{
		this.values.delete(key);
	}

	setItem(key: string, value: string): void
	{
		this.values.set(key, value);
	}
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

const SESSION_ID = "session-test-100";

const detail: SessionDetailData =
{
	title: "Alice's chrome shortcut test",
	projectName: "example",
	projectId: "project-test-100",
	homeRoot: "/home/alice",
	imageRoots: [],
	archived: false,
	summary: null,
	projectPath: null,
	gitBranch: null,
	cwd: null,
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

function seededQueryClient()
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
	queryClient.setQueryData(sessionDetailQueryOptions(SESSION_ID).queryKey, detail);
	queryClient.setQueryData(
		transcriptQueryOptions(SESSION_ID).queryKey,
		{
			records: [
				{
					type: "assistant",
					uuid: "uuid-test-100",
					message:
					{
						role: "assistant",
						content: [
							{
								type: "tool_use",
								id: "tool-use-read-example",
								name: "Read",
								input:
								{
									file_path: "/home/alice/example/read.ts",
								},
							},
						],
					},
				},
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
	queryClient.setQueryData(sessionSubagentsQueryOptions(SESSION_ID).queryKey, []);
	queryClient.setQueryData(
		herdrPanesQueryOptions.queryKey,
		{
			panes: [],
			writesEnabled: false,
		},
	);
	return queryClient;
}

async function renderSession()
{
	const queryClient = seededQueryClient();
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<SettingsProvider>
						<ClaudeEventsProvider>
							<ToastProvider>
								<SessionPage sessionId={SESSION_ID} />
							</ToastProvider>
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
					initialEntries: [`/session/${SESSION_ID}`],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
	await screen.findByTestId("session-titlebar");
}

function press(init: KeyboardEventInit): void
{
	act(() =>
	{
		document.body.dispatchEvent(
			new KeyboardEvent(
				"keydown",
				{
					bubbles: true,
					cancelable: true,
					...init,
				},
			),
		);
	});
}

function chromeState()
{
	return {
		titlebar: screen.queryByTestId("session-titlebar") !== null,
		showChromeButton:
			screen.queryByRole(
				"button",
				{
					name: "Show chrome",
				},
			) !== null,
	};
}

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("session page chrome toggle shortcut", () =>
{
	it("toggles chromeHidden with ⇧⌘\\ and leaves ⌘⇧F free for the Files pane", async () =>
	{
		vi.stubGlobal("EventSource", TestEventSource);
		vi.stubGlobal("localStorage", new FakeStorage());
		vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Promise<Response>(() => {})),
		);
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
		);

		await renderSession();
		const initial = chromeState();
		press(
			{
				key: "f",
				code: "KeyF",
				metaKey: true,
				shiftKey: true,
			},
		);
		const afterCmdShiftF =
		{
			...chromeState(),
			// ⌘⇧F opens Files as a side panel tab, as upstream's toggle does.
			filesPane:
				screen.queryByRole(
					"tabpanel",
					{
						name: "Files",
					},
				) !== null,
		};
		// ⌘⇧F closes the pane only from inside it, so wait for its chunk to load and take focus.
		await waitFor(() =>
		{
			expect(document.activeElement?.getAttribute("aria-label")).toBe("Filter files");
		});
		press(
			{
				key: "f",
				code: "KeyF",
				metaKey: true,
				shiftKey: true,
			},
		);
		press(
			{
				key: "|",
				code: "Backslash",
				metaKey: true,
				shiftKey: true,
			},
		);
		const afterHide = chromeState();
		press(
			{
				key: "|",
				code: "Backslash",
				metaKey: true,
				shiftKey: true,
			},
		);
		const afterShow = chromeState();

		expect(
			{
				initial,
				afterCmdShiftF,
				afterHide,
				afterShow,
			},
		).toStrictEqual(
			{
				initial:
				{
					titlebar: true,
					showChromeButton: false,
				},
				afterCmdShiftF:
				{
					titlebar: true,
					showChromeButton: false,
					filesPane: true,
				},
				afterHide:
				{
					titlebar: false,
					showChromeButton: true,
				},
				afterShow:
				{
					titlebar: true,
					showChromeButton: false,
				},
			},
		);
	});
});
