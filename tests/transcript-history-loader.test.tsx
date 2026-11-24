// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {render, screen, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {TranscriptHistoryLoader} from "../src/components/transcript-history-loader";
import {findScrollContainer, toObserverRoot} from "../src/components/scroll-container";
import {sessionQueryKeys, type TranscriptData} from "../src/lib/api/sessions";

/**
 * Tests for the head of a windowed transcript. The endpoint serves the tail of
 * a long session, so this component is the only way back to the older records:
 * an IntersectionObserver pulls the previous page when the reader scrolls to
 * the top, showing upstream's spinner while the page is in flight.
 */

let intersect: (...states: boolean[]) => void = () => undefined;
/**
 * A real observer reports the sentinel's state once when it starts watching,
 * then only on a change. This delivers that opening report to every observer
 * that has not reported yet; one that already has stays silent, as it would
 * for a page that lands without moving the sentinel.
 */
let deliverOpeningState: (isIntersecting: boolean) => void = () => undefined;
const silentObservers = new Set<TestIntersectionObserver>();

class TestIntersectionObserver
{
	constructor(private readonly callback: IntersectionObserverCallback)
	{
		silentObservers.add(this);
		intersect = (...states: boolean[]) =>
		{
			silentObservers.delete(this);
			this.callback(
				states.map(
					(isIntersecting) =>
						(
						{
							isIntersecting,
						}) as IntersectionObserverEntry,
				),
				this as unknown as IntersectionObserver,
			);
		};
	}
	static
	{
		deliverOpeningState = (isIntersecting: boolean) =>
		{
			for (const observer of [...silentObservers])
			{
				silentObservers.delete(observer);
				observer.callback(
					[
						{
							isIntersecting,
						} as IntersectionObserverEntry,
					],
					observer as unknown as IntersectionObserver,
				);
			}
		};
	}
	observe()
	{
	}
	disconnect()
	{
		silentObservers.delete(this);
	}
}

vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);

afterEach(() =>
{
	vi.restoreAllMocks();
});

function record(index: number): Record<string, unknown>
{
	return {
		type: "user",
		uuid: `u-${index}`,
		message:
		{
			role: "user",
			content: `m${index}`,
		},
	};
}

function renderLoader(cached: TranscriptData)
{
	const queryClient = new QueryClient();
	queryClient.setQueryData(sessionQueryKeys.transcript("sess-1"), cached);
	const view = render(
		<QueryClientProvider client={queryClient}>
			<TranscriptHistoryLoader
				sessionId="sess-1"
				startIndex={cached.startIndex}
				chainVersion={cached.chainVersion}
			/>
		</QueryClientProvider>,
	);
	const rerenderWithWindow = (startIndex: number, chainVersion = cached.chainVersion) =>
	{
		view.rerender(
			<QueryClientProvider client={queryClient}>
				<TranscriptHistoryLoader sessionId="sess-1" startIndex={startIndex} chainVersion={chainVersion} />
			</QueryClientProvider>,
		);
	};
	return {
		queryClient,
		rerenderWithStartIndex: rerenderWithWindow,
		rerenderWithWindow,
	};
}

function mockEarlierPage(page: TranscriptData)
{
	return vi.spyOn(globalThis, "fetch").mockResolvedValue(
		new Response(
			JSON.stringify(page),
			{
				status: 200,
				headers:
				{
					"Content-Type": "application/json",
				},
			},
		),
	);
}

/** Serves the two records before whatever `?beforeUuid=u-<index>` the client asks for. */
function mockPagedHistory()
{
	return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
	{
		const before = Number(
			new URL(String(input), "http://localhost").searchParams.get("beforeUuid")?.slice("u-".length),
		);
		const startIndex = Math.max(0, before - 2);
		const page: TranscriptData =
		{
			records: Array.from(
				{
					length: before - startIndex,
				},
				(_, i) => record(startIndex + i),
			),
			byteOffset: 900,
			startIndex,
			precedingMessageCount: startIndex,
			hiddenUuids: [],
			cuts: [],
			chainVersion: "v1",
			chapters: [],
			goalRows: [],
		};
		return Promise.resolve(
			new Response(
				JSON.stringify(page),
				{
					status: 200,
					headers:
					{
						"Content-Type": "application/json",
					},
				},
			),
		);
	});
}

const TAIL: TranscriptData =
{
	records: [record(2), record(3)],
	byteOffset: 900,
	startIndex: 2,
	precedingMessageCount: 2,
	hiddenUuids: [],
	cuts: [],
	chainVersion: "v1",
	chapters: [],
	goalRows: [],
};
const EARLIER_PAGE: TranscriptData =
{
	records: [record(0), record(1)],
	byteOffset: 900,
	startIndex: 0,
	precedingMessageCount: 0,
	hiddenUuids: [],
	cuts: [],
	chainVersion: "v1",
	chapters: [],
	goalRows: [],
};

describe("TranscriptHistoryLoader", () =>
{
	it("renders nothing once the window reaches the first record", () =>
	{
		renderLoader(
			{
				...EARLIER_PAGE,
				records: [record(0), record(1)],
			},
		);

		expect(screen.queryByTestId("transcript-history-loader")).toBeNull();
	});

	it("loads the earlier page when the reader scrolls it into view", async () =>
	{
		mockEarlierPage(EARLIER_PAGE);
		const {queryClient} = renderLoader(TAIL);

		intersect(false);
		intersect(true);

		await waitFor(() =>
		{
			expect(queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))).toStrictEqual(
				{
					records: [record(0), record(1), record(2), record(3)],
					byteOffset: 900,
					startIndex: 0,
					precedingMessageCount: 0,
					hiddenUuids: [],
					cuts: [],
					chainVersion: "v1",
					chapters: [],
					goalRows: [],
				},
			);
		});
	});

	it("offers no button, and shows upstream's Loading... spinner while the earlier page is in flight", async () =>
	{
		let resolveFetch: (response: Response) => void = () => undefined;
		vi.spyOn(globalThis, "fetch").mockReturnValue(
			new Promise<Response>((resolve) =>
			{
				resolveFetch = resolve;
			}),
		);
		renderLoader(TAIL);
		const idle =
		{
			buttons: screen.queryAllByRole("button").length,
			earlierRecordsText: screen.queryByText(/earlier records/) === null,
			status: screen.queryByRole("status"),
			slot: screen.getByTestId("transcript-history-spinner-slot").className,
		};

		intersect(false);
		intersect(true);
		const status = await screen.findByRole("status");
		const loading =
		{
			buttons: screen.queryAllByRole("button").length,
			text: status.textContent,
			srOnly: status.querySelector(".sr-only")?.textContent,
			spinner: status.querySelector("svg.animate-spin") !== null,
			slot: screen.getByTestId("transcript-history-spinner-slot").className,
		};
		resolveFetch(
			new Response(
				JSON.stringify(EARLIER_PAGE),
				{
					status: 200,
					headers:
					{
						"Content-Type": "application/json",
					},
				},
			),
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("status")).toBeNull();
		});

		expect(
			{
				idle,
				loading,
			},
		).toStrictEqual(
			{
				// The spinner's row is reserved either way, so its coming and going never moves the transcript.
				idle:
				{
					buttons: 0,
					earlierRecordsText: true,
					status: null,
					slot: "flex h-4 justify-center",
				},
				loading:
				{
					buttons: 0,
					text: "Loading...",
					srOnly: "Loading...",
					spinner: true,
					slot: "flex h-4 justify-center",
				},
			},
		);
	});

	it("ignores the opening frame, where the view has not yet scrolled to the newest message", async () =>
	{
		const fetchSpy = mockEarlierPage(EARLIER_PAGE);
		renderLoader(TAIL);

		intersect(true);

		await Promise.resolve();
		expect(
			{
				fetches: fetchSpy.mock.calls,
				status: screen.queryByRole("status"),
			},
		).toStrictEqual(
			{
				fetches: [],
				status: null,
			},
		);
	});

	/** Lays the document scroller out at `clientHeight` over `scrollHeight` of content, scrolled to `scrollTop`. */
	function layOutScroller(clientHeight: number, scrollHeight: number, scrollTop: number)
	{
		const scroller = document.documentElement;
		vi.spyOn(scroller, "clientHeight", "get").mockReturnValue(clientHeight);
		vi.spyOn(scroller, "scrollHeight", "get").mockReturnValue(scrollHeight);
		vi.spyOn(scroller, "scrollTop", "get").mockReturnValue(scrollTop);
	}

	async function settleFrames()
	{
		for (let frame = 0; frame < 3; frame++)
		{
			await new Promise((resolve) =>
			{
				requestAnimationFrame(resolve);
			});
		}
	}

	it.each([
		["fits its scroller", 900],
		["overflows by less than the 600px lookahead", 1206],
	])(
		"loads when the transcript %s, so scrolling to the newest message leaves the sentinel in view",
		async (_, scrollHeight) =>
		{
			// Session 76b11aac: its byte-capped tail is one short turn, so the sentinel sat in view forever, unarmed.
			mockEarlierPage(EARLIER_PAGE);
			layOutScroller(900, scrollHeight, scrollHeight - 900);
			const {queryClient} = renderLoader(TAIL);

			intersect(true);

			await waitFor(() =>
			{
				expect(
					queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))?.startIndex,
				).toBe(0);
			});
		},
	);

	it("still ignores the opening frame once layout settles while the view has not reached the newest message", async () =>
	{
		const fetchSpy = mockEarlierPage(EARLIER_PAGE);
		layOutScroller(900, 4000, 0);
		renderLoader(TAIL);

		intersect(true);

		await settleFrames();
		expect(
			{
				fetches: fetchSpy.mock.calls,
				status: screen.queryByRole("status"),
			},
		).toStrictEqual(
			{
				fetches: [],
				status: null,
			},
		);
	});

	it("loads when one callback carries both the exit and the return", async () =>
	{
		// A fast scroll down and back up is delivered as a single batch.
		mockEarlierPage(EARLIER_PAGE);
		const {queryClient} = renderLoader(TAIL);

		intersect(false, true);

		await waitFor(() =>
		{
			expect(queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))?.startIndex).toBe(0);
		});
	});

	it("keeps paging when the landed page is too short to move the sentinel out of view", async () =>
	{
		// A page that renders shorter than the 600px rootMargin leaves the sentinel
		// intersecting, so the observer watching the next page has only its opening
		// delivery to go on -- and that delivery says "still intersecting".
		const fetchSpy = mockPagedHistory();
		const {rerenderWithStartIndex} = renderLoader(
			{
				...TAIL,
				records: [record(6), record(7)],
				startIndex: 6,
			},
		);

		intersect(false);
		intersect(true);
		await waitFor(() =>
		{
			expect(fetchSpy.mock.calls.length).toBe(1);
		});
		rerenderWithStartIndex(4);
		intersect(true);
		await waitFor(() =>
		{
			expect(fetchSpy.mock.calls.length).toBe(2);
		});
		// Session 7d131901: a page of metadata records landed without moving the
		// visible startIndex, the sentinel never left view, and paging stalled.
		// The observer is rebuilt only once the page lands, so keep reporting until it has been.
		await waitFor(() =>
		{
			deliverOpeningState(true);
			expect(fetchSpy.mock.calls.length).toBe(3);
		});
		rerenderWithStartIndex(0);
		deliverOpeningState(true);

		expect(
			{
				fetches: fetchSpy.mock.calls.map(([input]) =>
					new URL(String(input), "http://localhost").searchParams.get("beforeUuid"),
				),
				loader: screen.queryByTestId("transcript-history-loader"),
			},
		).toStrictEqual(
			{
				fetches: ["u-6", "u-4", "u-2"],
				loader: null,
			},
		);
	});

	it("still ignores the opening frame after a page lands without the reader scrolling", async () =>
	{
		// The deep-link path pages backwards on its own. Those landings re-run the
		// observer effect, but the reader never scrolled, so the sentinel sitting
		// in view is still the opening frame and must not fetch.
		const fetchSpy = mockPagedHistory();
		const {rerenderWithStartIndex} = renderLoader(
			{
				...TAIL,
				records: [record(6), record(7)],
				startIndex: 6,
			},
		);

		rerenderWithStartIndex(4);
		intersect(true);

		await Promise.resolve();
		expect(
			{
				fetches: fetchSpy.mock.calls,
				status: screen.queryByRole("status"),
			},
		).toStrictEqual(
			{
				fetches: [],
				status: null,
			},
		);
	});

	it("goes away without an error once the window's cursor is lost, and comes back for a new chain", async () =>
	{
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			Promise.resolve(
				new Response(
					JSON.stringify(
						{
							found: false,
						},
					),
					{
						status: 404,
						headers:
						{
							"Content-Type": "application/json",
						},
					},
				),
			),
		);
		const {rerenderWithWindow} = renderLoader(TAIL);

		intersect(false);
		intersect(true);
		await waitFor(() =>
		{
			expect(screen.queryByTestId("transcript-history-loader")).toBeNull();
		});
		const lost =
		{
			fetches: fetchSpy.mock.calls.length,
			text: document.body.textContent,
		};
		rerenderWithWindow(2, "v2");

		expect(
			{
				lost,
				newChain: screen.queryByTestId("transcript-history-loader") !== null,
			},
		).toStrictEqual(
			{
				// u-2 and u-3 are the only cursor rows held: one request, one retry, then upstream stops quietly.
				lost:
				{
					fetches: 2,
					text: "",
				},
				newChain: true,
			},
		);
	});

	it("surfaces a failure instead of silently leaving the history unreachable", async () =>
	{
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("fabricated network failure"));
		renderLoader(TAIL);

		intersect(false);
		intersect(true);

		await waitFor(() =>
		{
			expect(screen.getByText("fabricated network failure")).toBeDefined();
		});
	});
});

describe("toObserverRoot", () =>
{
	it("measures against the scrolling element the transcript lives in", () =>
	{
		const main = document.createElement("main");
		document.body.append(main);

		expect(toObserverRoot(main)).toBe(main);
	});

	it("measures against the viewport when the document itself scrolls", () =>
	{
		expect(toObserverRoot(document.documentElement)).toBeNull();
	});
});

describe("findScrollContainer", () =>
{
	it("falls back to the document scroller when nothing above scrolls", () =>
	{
		const node = document.createElement("div");
		document.body.append(node);

		expect(findScrollContainer(node)).toBe(document.documentElement);
	});

	it("finds the scrolling ancestor the transcript actually lives in", () =>
	{
		// Mirrors the app shell: <main class="overflow-y-auto"> scrolls, not the
		// window, so anchoring against `window.scrollY` would move nothing.
		const main = document.createElement("main");
		main.style.overflowY = "auto";
		const inner = document.createElement("div");
		const node = document.createElement("div");
		inner.append(node);
		main.append(inner);
		document.body.append(main);

		expect(findScrollContainer(node)).toBe(main);
	});
});
