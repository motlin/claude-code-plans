// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {TranscriptHistoryLoader} from "../src/components/transcript-history-loader";
import {findScrollContainer, toObserverRoot} from "../src/components/scroll-container";
import {ToastContext, type ToastOptions} from "../src/components/toast-context";
import {sessionQueryKeys, type TranscriptData} from "../src/lib/api/sessions";

/**
 * Tests for the head of a windowed transcript. The endpoint serves the tail of
 * a long session, so this component is the only way back to the older records:
 * like upstream's near-top load, it pulls the previous page whenever the view is
 * not following the newest message and sits within 1200px of the top, showing
 * upstream's spinner while the page is in flight.
 */

/** Fires the scrollport resize observers the loader keeps, as a real ResizeObserver would after a height change. */
const resizeCallbacks = new Set<() => void>();

class TestResizeObserver
{
	private readonly report: () => void;

	constructor(callback: ResizeObserverCallback)
	{
		this.report = () =>
		{
			callback([], this as unknown as ResizeObserver);
		};
	}
	observe()
	{
		resizeCallbacks.add(this.report);
	}
	disconnect()
	{
		resizeCallbacks.delete(this.report);
	}
}

vi.stubGlobal("ResizeObserver", TestResizeObserver);

/** The document scroller's live layout; tests move it and then announce the change the way the browser would. */
const layout =
{
	clientHeight: 900,
	scrollHeight: 4000,
	scrollTop: 0,
};

function layOutScroller(next: Partial<typeof layout>)
{
	Object.assign(layout, next);
	const scroller = document.documentElement;
	vi.spyOn(scroller, "clientHeight", "get").mockImplementation(() => layout.clientHeight);
	vi.spyOn(scroller, "scrollHeight", "get").mockImplementation(() => layout.scrollHeight);
	vi.spyOn(scroller, "scrollTop", "get").mockImplementation(() => layout.scrollTop);
}

function scrollTo(scrollTop: number)
{
	layout.scrollTop = scrollTop;
	window.dispatchEvent(new Event("scroll"));
}

function resizeTo(clientHeight: number)
{
	layout.clientHeight = clientHeight;
	for (const report of resizeCallbacks) report();
}

/** What the transcript beside the loader publishes: whether it follows the newest message. */
function setFollowing(following: boolean)
{
	document.querySelector("[data-transcript-following]")?.setAttribute("data-transcript-following", String(following));
}

/** Lets the MutationObserver deliver a follow change. */
async function settle()
{
	await new Promise((resolve) =>
	{
		setTimeout(resolve, 0);
	});
}

afterEach(() =>
{
	vi.restoreAllMocks();
	resizeCallbacks.clear();
	Object.assign(
		layout,
		{
			clientHeight: 900,
			scrollHeight: 4000,
			scrollTop: 0,
		},
	);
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

/** Renders the loader above a transcript stand-in that publishes `following`, as the session page lays them out. */
function renderLoader(
	cached: TranscriptData,
	{
		following,
	}:
	{
		following: boolean;
	},
)
{
	layOutScroller({});
	const queryClient = new QueryClient();
	const toast = vi.fn<(options: ToastOptions) => void>();
	queryClient.setQueryData(sessionQueryKeys.transcript("sess-1"), cached);
	const page = (startIndex: number, chainVersion: string) => (
		<QueryClientProvider client={queryClient}>
			<ToastContext.Provider value={toast}>
				<div>
					<TranscriptHistoryLoader sessionId="sess-1" startIndex={startIndex} chainVersion={chainVersion} />
					<div data-transcript-following={String(following)} />
				</div>
			</ToastContext.Provider>
		</QueryClientProvider>
	);
	const view = render(page(cached.startIndex, cached.chainVersion));
	const rerenderWithWindow = (startIndex: number, chainVersion = cached.chainVersion) =>
	{
		view.rerender(page(startIndex, chainVersion));
	};
	return {
		queryClient,
		toast,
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
	function cachedStartIndex(queryClient: QueryClient)
	{
		return queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript("sess-1"))?.startIndex;
	}

	it("renders nothing once the window reaches the first record", () =>
	{
		renderLoader(
			EARLIER_PAGE,
			{
				following: false,
			},
		);

		expect(screen.queryByTestId("transcript-history-loader")).toBeNull();
	});

	it("loads the earlier page once the reader, no longer following, scrolls within 1200px of the top", async () =>
	{
		const fetchSpy = mockEarlierPage(EARLIER_PAGE);
		layOutScroller(
			{
				scrollTop: 3100,
			},
		);
		const {queryClient} = renderLoader(
			TAIL,
			{
				following: true,
			},
		);
		setFollowing(false);
		await settle();
		scrollTo(1200);
		const awayFromTop = fetchSpy.mock.calls.length;

		scrollTo(1199);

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
		expect(awayFromTop).toBe(0);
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
		renderLoader(
			TAIL,
			{
				following: true,
			},
		);
		const idle =
		{
			buttons: screen.queryAllByRole("button").length,
			earlierRecordsText: screen.queryByText(/earlier records/) === null,
			status: screen.queryByRole("status"),
			slot: screen.getByTestId("transcript-history-spinner-slot").className,
		};

		setFollowing(false);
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

	it("makes no load while a slow first paint delays the jump to the newest message", async () =>
	{
		// The transcript follows the newest message from mount; however late the jump lands, the unscrolled
		// opening frame at the top is never read as a reader there.
		const fetchSpy = mockEarlierPage(EARLIER_PAGE);
		renderLoader(
			TAIL,
			{
				following: true,
			},
		);
		await settle();
		scrollTo(0);
		await settle();

		scrollTo(3100);

		await settle();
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

	it("loads once when the view at scrollTop 0 is not following, however many checks arrive while it is in flight", async () =>
	{
		// A returning reader restored to the top, or a transcript shorter than its scroller, never scrolls at all.
		const fetchSpy = mockEarlierPage(EARLIER_PAGE);
		const {queryClient} = renderLoader(
			TAIL,
			{
				following: false,
			},
		);
		scrollTo(0);
		resizeTo(800);

		await waitFor(() =>
		{
			expect(cachedStartIndex(queryClient)).toBe(0);
		});
		expect(fetchSpy.mock.calls.length).toBe(1);
	});

	it("waits for the scrollport to lay out, and re-checks when its height changes", async () =>
	{
		mockEarlierPage(EARLIER_PAGE);
		layOutScroller(
			{
				clientHeight: 0,
			},
		);
		const {queryClient} = renderLoader(
			TAIL,
			{
				following: false,
			},
		);
		const unlaidOut = screen.queryByRole("status");

		resizeTo(900);

		await waitFor(() =>
		{
			expect(cachedStartIndex(queryClient)).toBe(0);
		});
		expect(unlaidOut).toBeNull();
	});

	it("keeps paging while the landed pages leave the view near the top", async () =>
	{
		const fetchSpy = mockPagedHistory();
		const {rerenderWithStartIndex} = renderLoader(
			{
				...TAIL,
				records: [record(6), record(7)],
				startIndex: 6,
			},
			{
				following: false,
			},
		);

		// Every landed page re-checks, even one that moves no visible startIndex (session 7d131901: a page of
		// metadata records landed without changing the scroll position, and paging stalled).
		await waitFor(() =>
		{
			expect(fetchSpy.mock.calls.length).toBe(3);
		});
		rerenderWithStartIndex(0);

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

	it("pages while a followed window overflows by less than upstream's 1200px, one page per landed one", async () =>
	{
		// 649px of rows in a 641px scroller can't leave the end, so following never turned false.
		const fetchSpy = mockPagedHistory();
		layOutScroller(
			{
				clientHeight: 641,
				scrollHeight: 4000,
			},
		);
		const {queryClient, rerenderWithStartIndex} = renderLoader(
			{
				...TAIL,
				records: [record(6), record(7)],
				startIndex: 6,
			},
			{
				following: true,
			},
		);
		await settle();
		const tall = fetchSpy.mock.calls.length;

		// Rows measured shorter than estimated leave the window short without any scroll.
		layout.scrollHeight = 649;
		resizeTo(641);
		await waitFor(() =>
		{
			expect(cachedStartIndex(queryClient)).toBe(4);
		});
		await settle();
		const beforeItRenders = fetchSpy.mock.calls.length;
		layout.scrollHeight = 1840;
		rerenderWithStartIndex(4);
		await waitFor(() =>
		{
			expect(cachedStartIndex(queryClient)).toBe(2);
		});
		layout.scrollHeight = 1841;
		rerenderWithStartIndex(2);
		await settle();

		expect(
			{
				tall,
				beforeItRenders,
				longEnough: fetchSpy.mock.calls.length,
			},
		).toStrictEqual(
			{
				tall: 0,
				beforeItRenders: 1,
				longEnough: 2,
			},
		);
	});

	it("does not ask again for a page that failed in a short window", async () =>
	{
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("fabricated network failure"));
		layOutScroller(
			{
				clientHeight: 641,
				scrollHeight: 649,
			},
		);
		renderLoader(
			TAIL,
			{
				following: true,
			},
		);
		await waitFor(() =>
		{
			expect(screen.getByText("Couldn’t load older messages.")).toBeDefined();
		});

		scrollTo(8);
		layout.scrollHeight = 700;
		resizeTo(600);
		setFollowing(false);
		await settle();
		setFollowing(true);
		await settle();

		expect(fetchSpy.mock.calls.length).toBe(1);
	});

	it("goes away without an error once the window's cursor is lost, and comes back for a new chain", async () =>
	{
		// The file was cut down to nothing: it has neither the window's uuid nor its record index.
		const emptied: TranscriptData =
		{
			records: [],
			byteOffset: 0,
			startIndex: 0,
			precedingMessageCount: 0,
			hiddenUuids: [],
			cuts: [],
			chainVersion: TAIL.chainVersion,
			chapters: [],
			goalRows: [],
		};
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
			Promise.resolve(
				new URL(String(input), "http://localhost").searchParams.has("beforeUuid")
					? Response.json(
							{
								found: false,
							},
							{
								status: 404,
							},
						)
					: Response.json(emptied),
			),
		);
		const {rerenderWithWindow} = renderLoader(
			TAIL,
			{
				following: false,
			},
		);

		await waitFor(() =>
		{
			expect(screen.queryByTestId("transcript-history-loader")).toBeNull();
		});
		const lost =
		{
			fetches: fetchSpy.mock.calls.length,
			text: document.body.textContent,
		};
		layOutScroller(
			{
				scrollTop: 3100,
			},
		);
		rerenderWithWindow(2, "v2");

		expect(
			{
				lost,
				newChain: screen.queryByTestId("transcript-history-loader") !== null,
			},
		).toStrictEqual(
			{
				// One request by uuid, one by record index, then upstream stops quietly.
				lost:
				{
					fetches: 2,
					text: "",
				},
				newChain: true,
			},
		);
	});

	it("shows upstream's failed row and toast, and loads again only on Retry or once the reader leaves the top and comes back", async () =>
	{
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("fabricated network failure"));
		const {queryClient, toast} = renderLoader(
			TAIL,
			{
				following: false,
			},
		);
		const state = () => (
		{
			fetches: fetchSpy.mock.calls.length,
			toasts: toast.mock.calls.length,
			text: screen.getByTestId("transcript-history-loader").textContent,
		});
		const failedText = "Couldn’t load older messages.Retry";

		await screen.findByText("Couldn’t load older messages.");
		scrollTo(10);
		scrollTo(0);
		await settle();
		const atTop = state();
		const messageClass = screen.getByText("Couldn’t load older messages.").className;

		scrollTo(2000);
		scrollTo(0);
		await settle();
		const afterReturning = state();

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Retry",
				},
			),
		);
		const retrying = state();
		await settle();
		const retryFailed = state();

		mockEarlierPage(EARLIER_PAGE);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Retry",
				},
			),
		);
		await waitFor(() =>
		{
			expect(cachedStartIndex(queryClient)).toBe(0);
		});
		await settle();

		expect(
			{
				atTop,
				messageClass,
				afterReturning,
				retrying,
				retryFailed,
				retryLanded: state(),
				toasts: toast.mock.calls,
			},
		).toStrictEqual(
			{
				atTop:
				{
					fetches: 1,
					toasts: 1,
					text: failedText,
				},
				messageClass: "text-footnote text-muted-as-secondary",
				afterReturning:
				{
					fetches: 2,
					toasts: 2,
					text: failedText,
				},
				retrying:
				{
					fetches: 3,
					toasts: 2,
					text: "Loading...",
				},
				retryFailed:
				{
					fetches: 3,
					toasts: 3,
					text: failedText,
				},
				retryLanded:
				{
					fetches: 4,
					toasts: 3,
					text: "",
				},
				toasts: Array.from(
					{
						length: 3,
					},
					() => [
						{
							kind: "error",
							message: "Couldn’t load earlier messages. Try again.",
						},
					],
				),
			},
		);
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
