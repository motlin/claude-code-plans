// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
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

// session-chat pulls in HMR-persisted module state that jsdom cannot evaluate.
vi.mock("../src/components/session-chat", () => (
{
	SessionChat: ({shouldScrollToEnd}: {shouldScrollToEnd: boolean}) => (
		<output data-testid="follow-end">{String(shouldScrollToEnd)}</output>
	),
}));

const lateSnapshot = vi.hoisted(() => (
{
	entry: undefined as
		|
		  {
				scrollX: number;
				scrollY: number;
		  }
		| undefined,
}));
vi.mock("../src/hooks/use-main-scroll-restoration", () => (
{
	useMainScrollRestoration: () => lateSnapshot.entry,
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
	title: "Alice's containment test",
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
								type: "text",
								text: "Docs live at https://example.com/docs",
							},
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

async function renderSessionInScroller(props: Partial<Parameters<typeof SessionPage>[0]> = {})
{
	const queryClient = seededQueryClient();
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ClaudeEventsProvider>
						<ToastProvider>
							<main
								data-testid="app-scroller"
								style={
								{
									overflowY: "auto",
								}}
							>
								<SessionPage sessionId={SESSION_ID} {...props} />
							</main>
						</ToastProvider>
					</ClaudeEventsProvider>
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
	return screen.findByTestId("app-scroller");
}

afterEach(() =>
{
	lateSnapshot.entry = undefined;
	cleanup();
	vi.unstubAllGlobals();
});

describe("fixed-position session UI and the contained transcript scroller", () =>
{
	it("keeps fixed UI outside the [contain:strict] scroller and docks the scroll pill in-flow", async () =>
	{
		vi.stubGlobal("EventSource", TestEventSource);
		vi.stubGlobal("localStorage", new FakeStorage());
		vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Promise<Response>(() => {})),
		);

		await renderSessionInScroller();
		const scroller = document.querySelector<HTMLElement>("[data-session-scrollport]")!;
		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await act(async () =>
		{
			fireEvent.click(
				await screen.findByRole(
					"button",
					{
						name: /^Links/,
					},
				),
			);
		});

		const linksPane = screen.getByRole(
			"tabpanel",
			{
				name: "Links",
			},
		);
		const scrollPill = screen.getByLabelText(
			"Scroll to bottom",
			{
				selector: "button",
			},
		);
		const containedElements = [...document.querySelectorAll("*")].filter((element) =>
			element.classList.contains("[contain:strict]"),
		);
		const fixedInsideContained = containedElements.flatMap((element) =>
			[...element.querySelectorAll("*")].filter((descendant) => descendant.classList.contains("fixed")),
		);

		expect(
			{
				containedElements,
				// Side content is a tab of the in-flow side panel tile, not a fixed overlay drawer.
				linksTileKind: linksPane.closest<HTMLElement>("[data-pane-root]")?.dataset["paneKind"],
				linksPaneFixed: linksPane.closest(".fixed") !== null,
				fixedInsideContained,
				scrollPillPositioning: scrollPill.classList.contains("absolute"),
				transcriptWidth: scrollPill
					.closest<HTMLElement>('[style*="--max-content-width"]')
					?.style.getPropertyValue("--max-content-width"),
			},
		).toStrictEqual(
			{
				containedElements: [scroller],
				linksTileKind: "launcher",
				linksPaneFixed: false,
				fixedInsideContained: [],
				scrollPillPositioning: true,
				transcriptWidth: "768px",
			},
		);
	});

	it("pads the sticky composer footer above the phone home-indicator inset, and keeps the chin's overhang out of the scroll range so the message box holds still when the transcript scrolls to its end, and keeps the chin row and its focus rings on screen below md, where the chin hangs 2px lower", async () =>
	{
		vi.stubGlobal("EventSource", TestEventSource);
		vi.stubGlobal("localStorage", new FakeStorage());
		vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Promise<Response>(() => {})),
		);

		const scroller = await renderSessionInScroller();
		const footers = [...scroller.querySelectorAll("[data-session-footer]")];

		expect(
			footers.map((footer) =>
				[...footer.classList].filter(
					(token) =>
						token.startsWith("sticky") ||
						token.startsWith("contain") ||
						token.startsWith("pb-") ||
						token.includes("--session-dock-floor:"),
				),
			),
		).toStrictEqual([
			[
				"sticky",
				"contain-layout",
				"pb-[max(var(--session-dock-bottom,max(env(safe-area-inset-bottom),9px)),var(--session-dock-floor,0px))]",
				"max-md:[--session-dock-floor:2px]",
				"max-sm:[--session-dock-floor:10px]",
			],
		]);
	});

	it("keeps transcript and dock gutters inside the tile without root padding compensation", async () =>
	{
		vi.stubGlobal("EventSource", TestEventSource);
		vi.stubGlobal("localStorage", new FakeStorage());
		vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Promise<Response>(() => {})),
		);

		await renderSessionInScroller();
		const dockColumn = screen.getByLabelText(
			"Scroll to bottom",
			{
				selector: "button",
			},
		).parentElement;
		// The dock column sits in upstream's overflow column, which the dock's wrapper holds.
		const overflowColumn = dockColumn?.parentElement;
		// Upstream bounds its chat column with a min-h-0 flex parent; locally the sticky footer caps at the scrollport.
		const boundTokens = (element: Element | null | undefined) =>
			[...(element?.classList ?? [])].filter((token) =>
				/^(flex|flex-col|min-h-0|max-h-.*|shrink-0|not-has-\[\.epitaxy-approval-card\]:shrink-0)$/.test(token),
			);

		expect(
			{
				topFade: document.querySelector('[data-testid="transcript-top-fade"],[data-transcript-fade-strip]'),
				transcriptBleed: screen.getByTestId("follow-end").parentElement?.className,
				dockWrapper: overflowColumn?.parentElement?.className,
				footerBleed: [...(overflowColumn?.parentElement?.parentElement?.classList ?? [])].filter((token) =>
					/^(sm:)?-mx-/.test(token),
				),
				bound:
				{
					dockColumn: boundTokens(dockColumn),
					overflowColumn: boundTokens(overflowColumn),
					dockWrapper: boundTokens(overflowColumn?.parentElement),
					footer: boundTokens(overflowColumn?.parentElement?.parentElement),
				},
			},
		).toStrictEqual(
			{
				topFade: null,
				transcriptBleed:
					"flex-1 epitaxy-transcript-typography [--chat-card-bump:0px] [--chat-turn-gap:calc(var(--spacing)*5)]!",
				dockWrapper: "flex min-h-0 flex-col",
				footerBleed: [],
				bound:
				{
					dockColumn: ["flex", "flex-col", "min-h-0", "not-has-[.epitaxy-approval-card]:shrink-0"],
					overflowColumn: ["flex", "min-h-0", "flex-col"],
					dockWrapper: ["flex", "min-h-0", "flex-col"],
					footer: ["shrink-0", "flex", "max-h-(--session-scrollport-height)", "flex-col"],
				},
			},
		);
	});

	it("has no status footer and opens Session details from the side panel", async () =>
	{
		vi.stubGlobal("EventSource", TestEventSource);
		vi.stubGlobal("localStorage", new FakeStorage());
		vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) =>
				String(input).endsWith("/statusline")
					? Promise.resolve(
							new Response(
								JSON.stringify(
									{
										version: "1.0.23",
										cost:
										{
											total_cost_usd: 1.47,
										},
									},
								),
								{
									status: 200,
									headers:
									{
										"content-type": "application/json",
									},
								},
							),
						)
					: new Promise<Response>(() => {}),
			),
		);

		const scroller = await renderSessionInScroller();
		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		const item = await screen.findByRole(
			"button",
			{
				name: "Session details",
			},
		);
		const footer = scroller.querySelector<HTMLElement>("[data-session-footer]");
		const footerContent =
		{
			buttons: [...(footer?.querySelectorAll("button") ?? [])].map((button) => button.getAttribute("aria-label")),
			segments: footer?.querySelectorAll("[data-status-segment]").length,
		};
		act(() =>
		{
			fireEvent.click(item);
		});
		const pane = screen.getByRole(
			"tabpanel",
			{
				name: "Session details",
			},
		);

		expect(
			{
				footerContent,
				segments: [...pane.querySelectorAll("[data-status-segment]")].map((segment) => segment.textContent),
			},
		).toStrictEqual(
			{
				footerContent:
				{
					buttons: ["Scroll to bottom"],
					segments: 0,
				},
				segments: ["v1.0.23", "1 msg", "$1.47"],
			},
		);
	});

	it("paints the dock opaque to the viewport bottom with a top fade over the transcript", async () =>
	{
		vi.stubGlobal("EventSource", TestEventSource);
		vi.stubGlobal("localStorage", new FakeStorage());
		vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Promise<Response>(() => {})),
		);

		const scroller = await renderSessionInScroller();
		const footer = scroller.querySelector("[data-session-footer]");

		expect(
			[...(footer?.classList ?? [])].filter((token) => token.startsWith("bg-") || token.startsWith("before:")),
		).toStrictEqual([
			"bg-surface-2",
			"before:pointer-events-none",
			"before:absolute",
			"before:inset-x-0",
			"before:bottom-full",
			"before:h-8",
			"before:bg-linear-to-b",
			"before:from-transparent",
			"before:to-surface-2",
		]);
	});
});

it.each([
	{
		name: "omitted",
		props: {},
		expected: "false",
	},
	{
		name: "captured fresh visit",
		props:
		{
			scrollRestoration:
			{
				entry: undefined,
			},
		},
		expected: "true",
	},
	{
		name: "captured saved visit",
		props:
		{
			scrollRestoration:
			{
				entry:
				{
					scrollX: 0,
					scrollY: 200,
				},
			},
		},
		expected: "false",
	},
])("distinguishes $name from a later copied fallback entry", async ({props, expected}) =>
{
	lateSnapshot.entry =
	{
		scrollX: 0,
		scrollY: 900,
	};
	vi.stubGlobal("EventSource", TestEventSource);
	vi.stubGlobal("localStorage", new FakeStorage());
	vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Promise<Response>(() => {})),
	);
	await renderSessionInScroller(props);
	expect(screen.getByTestId("follow-end").textContent).toStrictEqual(expected);
});
