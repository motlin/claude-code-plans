import {QueryObserver} from "@tanstack/react-query";
import {afterEach, expect, it, vi} from "vite-plus/test";
import {fileViewQueryOptions} from "../src/lib/api/file";
import {getRouter} from "../src/router";

afterEach(() =>
{
	vi.unstubAllGlobals();
});

it("the app's query client reports a file's 404 and a restarting server's 503 at once, after one request each", async () =>
{
	const requests: string[] = [];
	vi.stubGlobal("fetch", async (input: string) =>
	{
		requests.push(input);
		return Promise.resolve(
			new Response(
				null,
				{
					status: requests.length === 1 ? 404 : 503,
				},
			),
		);
	});
	const queryClient = getRouter().options.context.queryClient;
	const results = [];
	for (const path of ["/home/alice/gone.ts", "/home/alice/restarting.ts"])
	{
		const options = fileViewQueryOptions(path);
		const unsubscribe = new QueryObserver(queryClient, options).subscribe(() => undefined);
		// One turn of the event loop settles the stubbed request; a retry would still be waiting out its delay.
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
		const state = queryClient.getQueryState(options.queryKey);
		results.push(
			{
				status: state?.status,
				error: state?.error?.message,
			},
		);
		unsubscribe();
	}
	queryClient.clear();

	expect(
		{
			requests: requests.length,
			results,
		},
	).toStrictEqual(
		{
			requests: 2,
			results: [
				{
					status: "error",
					error: expect.stringMatching(/ -> 404 $/),
				},
				{
					status: "error",
					error: expect.stringMatching(/ -> 503 $/),
				},
			],
		},
	);
});
