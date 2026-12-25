import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {QueryClient, QueryObserver} from "@tanstack/react-query";
import
{
	applySessionLinesAppended,
	applySessionTranscriptRewritten,
	applySessionTranscriptTail,
} from "../src/hooks/use-claude-events";
import
{
	sessionQueryKeys,
	transcriptEndIndex,
	transcriptQueryOptions,
	type TranscriptData,
} from "../src/lib/api/sessions";
import type {JsonValue} from "../src/lib/hook-events";

/**
 * The CLI removed or rewrote lines the client already holds (a retracted
 * streaming attempt, a compaction). Upstream's desktop host re-snapshots the
 * transcript by uuid; locally the server broadcasts
 * `session:transcript-rewritten` and the client replaces its cached window with
 * a fresh tail instead of merging by index.
 */

afterEach(() =>
{
	vi.restoreAllMocks();
});

const SESSION = "sess-rewritten";

type TranscriptRecord =
{
	[key: string]: JsonValue;
};

function row(index: number): TranscriptRecord
{
	return {
		type: "user",
		uuid: `u-${index}`,
		message:
		{
			role: "user",
			content: `turn ${index}`,
		},
	};
}

function rows(...indices: number[]): TranscriptRecord[]
{
	return indices.map(row);
}

function transcript(records: TranscriptRecord[], startIndex: number): TranscriptData
{
	return {
		records,
		byteOffset: 1000 + startIndex + records.length,
		startIndex,
		precedingMessageCount: startIndex,
		hiddenUuids: [],
		cuts: [],
		chainVersion: "v-1",
		chapters: [],
		goalRows: [],
	};
}

function jsonResponse(body: unknown): Response
{
	return new Response(
		JSON.stringify(body),
		{
			status: 200,
			headers:
			{
				"Content-Type": "application/json",
			},
		},
	);
}

/** A client with the transcript cached and observed, as the session page holds it. */
function observedClient(data: TranscriptData):
{
	queryClient: QueryClient;
	unsubscribe: () => void;
}
{
	const queryClient = new QueryClient();
	queryClient.setQueryData(sessionQueryKeys.transcript(SESSION), data);
	const observer = new QueryObserver(queryClient, transcriptQueryOptions(SESSION));
	const unsubscribe = observer.subscribe(() => undefined);
	return {
		queryClient,
		unsubscribe,
	};
}

describe("applySessionTranscriptRewritten", () =>
{
	it("replaces the cached window with the fetched tail, dropping the retracted row", async () =>
	{
		const fresh = transcript(rows(0, 1, 2, 4, 5, 6), 0);
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async () => Promise.resolve(jsonResponse(fresh)));
		const {queryClient, unsubscribe} = observedClient(transcript(rows(0, 1, 2, 3, 4, 5), 0));

		await applySessionTranscriptRewritten(queryClient, SESSION);

		const cached = queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript(SESSION));
		expect(fetchSpy.mock.calls.map((call) => new URL(String(call[0]), "http://localhost").pathname)).toStrictEqual([
			`/api/sessions/${SESSION}/transcript`,
		]);
		expect(cached).toStrictEqual(fresh);
		expect(transcriptEndIndex(cached!)).toBe(6);
		unsubscribe();
	});

	it("drops earlier pages, keeping only the fetched tail", async () =>
	{
		const fresh = transcript(rows(399, 400, 401), 399);
		vi.spyOn(globalThis, "fetch").mockImplementation(async () => Promise.resolve(jsonResponse(fresh)));
		const earlierAndTail = transcript(
			Array.from(
				{
					length: 400,
				},
				(_, index) => row(index),
			),
			0,
		);
		const {queryClient, unsubscribe} = observedClient(earlierAndTail);

		await applySessionTranscriptRewritten(queryClient, SESSION);

		expect(queryClient.getQueryData(sessionQueryKeys.transcript(SESSION))).toStrictEqual(fresh);
		unsubscribe();
	});

	it("does not merge appended lines into the old window while the replacement is in flight", async () =>
	{
		const fresh = transcript(rows(0, 1, 2, 4, 5, 6), 0);
		let respond: (response: Response) => void = () => undefined;
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
			async () =>
				new Promise<Response>((resolve) =>
				{
					respond = resolve;
				}),
		);
		const old = transcript(rows(0, 1, 2, 3, 4, 5), 0);
		const {queryClient, unsubscribe} = observedClient(old);

		const replacing = applySessionTranscriptRewritten(queryClient, SESSION);
		const firstLine = applySessionLinesAppended(
			queryClient,
			SESSION,
			{
				sessionId: SESSION,
				startByteOffset: 1005,
				nextByteOffset: 1006,
				lines: [row(6)],
			},
		);

		expect(firstLine).toBeNull();
		expect(queryClient.getQueryData(sessionQueryKeys.transcript(SESSION))).toStrictEqual(old);
		await vi.waitFor(
			() =>
			{
				expect(fetchSpy).toHaveBeenCalledTimes(1);
			},
			{
				interval: 1,
			},
		);
		respond(jsonResponse(fresh));
		await replacing;
		expect(queryClient.getQueryData(sessionQueryKeys.transcript(SESSION))).toStrictEqual(fresh);
		expect(
			applySessionLinesAppended(
				queryClient,
				SESSION,
				{
					sessionId: SESSION,
					startByteOffset: 1006,
					nextByteOffset: 1007,
					lines: [row(7)],
				},
			),
		).toBe(6);
		unsubscribe();
	});

	it("fetches nothing when no transcript is cached", async () =>
	{
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const queryClient = new QueryClient();

		await applySessionTranscriptRewritten(queryClient, SESSION);

		expect(
			{
				calls: fetchSpy.mock.calls.length,
				cached: queryClient.getQueryData(sessionQueryKeys.transcript(SESSION)),
			},
		).toStrictEqual(
			{
				calls: 0,
				cached: undefined,
			},
		);
	});
});

describe("lines the server wrote but never sent", () =>
{
	function appended(startByteOffset: number, ...indices: number[])
	{
		return {
			sessionId: SESSION,
			lines: rows(...indices),
			startByteOffset,
			nextByteOffset: startByteOffset + indices.length,
		};
	}

	/** Fetches answered by hand, each with the transcript the server holds when it responds. */
	function deferredFetches(): ((data: TranscriptData) => void)[]
	{
		const responders: ((data: TranscriptData) => void)[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(
			async () =>
				new Promise<Response>((resolve) =>
				{
					responders.push((data) =>
					{
						resolve(jsonResponse(data));
					});
				}),
		);
		return responders;
	}

	async function requests(responders: readonly unknown[], count: number): Promise<void>
	{
		await vi.waitFor(
			() =>
			{
				expect(responders.length).toBe(count);
			},
			{
				interval: 1,
			},
		);
	}

	it("refetches the tail once for an append past the cached end, then applies the appends that arrived meanwhile", async () =>
	{
		const responders = deferredFetches();
		const {queryClient, unsubscribe} = observedClient(transcript(rows(0, 1), 0));
		const cached = () => queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript(SESSION));

		// Rows 2 and 3 were never sent.
		expect(applySessionLinesAppended(queryClient, SESSION, appended(1004, 4))).toBeNull();
		expect(applySessionLinesAppended(queryClient, SESSION, appended(1005, 5))).toBeNull();
		expect(cached()).toStrictEqual(transcript(rows(0, 1), 0));

		await requests(responders, 1);
		responders[0]!(transcript(rows(0, 1, 2, 3, 4), 0));
		await vi.waitFor(
			() =>
			{
				expect(cached()).toStrictEqual(transcript(rows(0, 1, 2, 3, 4, 5), 0));
			},
			{
				interval: 1,
			},
		);
		expect(applySessionLinesAppended(queryClient, SESSION, appended(1006, 6))).toBe(6);

		// Already held, and an append that starts inside what is held.
		expect(applySessionLinesAppended(queryClient, SESSION, appended(1004, 4))).toBeNull();
		expect(responders.length).toBe(1);
		applySessionLinesAppended(queryClient, SESSION, appended(1006, 6, 7));
		await requests(responders, 2);
		responders[1]!(transcript(rows(0, 1, 2, 3, 4, 5, 6, 7), 0));
		await vi.waitFor(
			() =>
			{
				expect(cached()).toStrictEqual(transcript(rows(0, 1, 2, 3, 4, 5, 6, 7), 0));
			},
			{
				interval: 1,
			},
		);
		unsubscribe();
	});

	it("refetches the tail when the server reports an end past the cached one, and not when it is held", async () =>
	{
		const responders = deferredFetches();
		const {queryClient, unsubscribe} = observedClient(transcript(rows(0, 1), 0));

		applySessionTranscriptTail(queryClient, SESSION, 1002);
		expect(queryClient.isFetching()).toBe(0);
		applySessionTranscriptTail(queryClient, SESSION, 1003);
		await requests(responders, 1);
		responders[0]!(transcript(rows(0, 1, 2), 0));
		await vi.waitFor(
			() =>
			{
				expect(queryClient.getQueryData(sessionQueryKeys.transcript(SESSION))).toStrictEqual(
					transcript(rows(0, 1, 2), 0),
				);
			},
			{
				interval: 1,
			},
		);
		unsubscribe();
	});

	it("refetches a transcript read before its session was indexed, and keeps loaded rows when a rebuild unindexes it", async () =>
	{
		const responders = deferredFetches();
		const unindexed: TranscriptData =
		{
			...transcript([], 0),
			byteOffset: 0,
			unindexed: true,
		};
		const {queryClient, unsubscribe} = observedClient(unindexed);
		const cached = () => queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript(SESSION));

		// The index can know a session before it knows its transcript's length.
		applySessionTranscriptTail(queryClient, SESSION, 0);
		await requests(responders, 1);
		responders[0]!(transcript(rows(0, 1), 0));
		await vi.waitFor(
			() =>
			{
				expect(cached()).toStrictEqual(transcript(rows(0, 1), 0));
			},
			{
				interval: 1,
			},
		);

		const refetched = queryClient.invalidateQueries(
			{
				queryKey: sessionQueryKeys.transcript(SESSION),
			},
		);
		await requests(responders, 2);
		responders[1]!(
			{
				...unindexed,
				chainVersion: "v-none",
			},
		);
		await refetched;
		expect(cached()).toStrictEqual(transcript(rows(0, 1), 0));
		unsubscribe();
	});

	it("fills a gap wider than the tail window page by page, keeping what is loaded, and starts over from the tail when the file no longer holds it", async () =>
	{
		const requested: string[] = [];
		let served: Record<string, TranscriptData> = {};
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
		{
			const {search} = new URL(String(input), "http://localhost");
			requested.push(search);
			return Promise.resolve(jsonResponse(served[search]));
		});
		const {queryClient, unsubscribe} = observedClient(transcript(rows(2, 3, 4, 5), 2));
		const cached = () => queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript(SESSION));

		// Rows 6 to 9 were never sent, and the newest window holds only rows 9 and 10.
		served =
		{
			"": transcript(rows(9, 10), 9),
			"?before=9": transcript(rows(7, 8), 7),
			"?before=7": transcript(rows(5, 6), 5),
		};
		applySessionLinesAppended(queryClient, SESSION, appended(1010, 10));
		await vi.waitFor(
			() =>
			{
				expect(cached()).toStrictEqual(transcript(rows(2, 3, 4, 5, 6, 7, 8, 9, 10), 2));
			},
			{
				interval: 1,
			},
		);
		expect(requested.splice(0)).toStrictEqual(["", "?before=9", "?before=7"]);

		// Row 10 is gone from the file, so nothing says where the loaded rows join it.
		served =
		{
			"": transcript(rows(23, 24), 13),
			"?before=13": transcript(rows(12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22), 2),
		};
		applySessionLinesAppended(queryClient, SESSION, appended(1014, 24));
		await vi.waitFor(
			() =>
			{
				expect(cached()).toStrictEqual(transcript(rows(23, 24), 13));
			},
			{
				interval: 1,
			},
		);
		expect(requested).toStrictEqual(["", "?before=13"]);
		unsubscribe();
	});

	it("drops a tail read still in flight when the file is rewritten, so its old rows cannot come back", async () =>
	{
		const responders = deferredFetches();
		const {queryClient, unsubscribe} = observedClient(transcript(rows(0, 1), 0));

		applySessionTranscriptTail(queryClient, SESSION, 1003);
		await requests(responders, 1);
		const rewritten = applySessionTranscriptRewritten(queryClient, SESSION);
		await requests(responders, 2);
		const fresh = transcript(rows(0, 2), 0);
		responders[1]!(fresh);
		await rewritten;
		responders[0]!(transcript(rows(0, 1, 2), 0));
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});

		expect(queryClient.getQueryData(sessionQueryKeys.transcript(SESSION))).toStrictEqual(fresh);
		unsubscribe();
	});

	it("applies an append that arrives while the first transcript read is in flight", async () =>
	{
		const responders = deferredFetches();
		const queryClient = new QueryClient();
		const unsubscribe = new QueryObserver(queryClient, transcriptQueryOptions(SESSION)).subscribe(() => undefined);
		await requests(responders, 1);

		expect(applySessionLinesAppended(queryClient, SESSION, appended(1002, 2))).toBeNull();
		responders[0]!(transcript(rows(0, 1), 0));

		await vi.waitFor(
			() =>
			{
				expect(queryClient.getQueryData(sessionQueryKeys.transcript(SESSION))).toStrictEqual(
					transcript(rows(0, 1, 2), 0),
				);
			},
			{
				interval: 1,
			},
		);
		expect(responders.length).toBe(1);
		unsubscribe();
	});
});
