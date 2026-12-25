// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, renderHook} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {ToastContext, type ToastOptions} from "../src/components/toast-context";
import {useArchiveSessions} from "../src/hooks/use-session-archive";
import {sessionUndoNotice, undoSessions} from "../src/lib/session-undo";

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

/** Stubs the archive endpoint, recording the most requests ever in flight at once and failing unarchives of `failing`. */
function stubArchive(failing: readonly string[] = [])
{
	const seen =
	{
		inFlight: 0,
		peak: 0,
		urls: [] as string[],
	};
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
	{
		seen.urls.push(String(input));
		seen.inFlight++;
		seen.peak = Math.max(seen.peak, seen.inFlight);
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 1);
		});
		seen.inFlight--;
		if (init?.method === "DELETE" && failing.some((id) => String(input) === `/api/sessions/${id}/archived`))
			return new Response(
				null,
				{
					status: 500,
				},
			);
		return new Response(
			JSON.stringify(
				{
					archived: true,
				},
			),
			{
				status: 200,
				headers:
				{
					"Content-Type": "application/json",
				},
			},
		);
	});
	return seen;
}

const toasts: Omit<ToastOptions, "action">[] = [];

function recordToast({action: _action, ...options}: ToastOptions): void
{
	toasts.push(options);
}

function renderArchive()
{
	toasts.length = 0;
	const queryClient = new QueryClient();
	const wrapper = ({children}: {children: ReactNode}) => (
		<QueryClientProvider client={queryClient}>
			<ToastContext.Provider value={recordToast}>{children}</ToastContext.Provider>
		</QueryClientProvider>
	);
	const {result} = renderHook(
		() => useArchiveSessions(),
		{
			wrapper,
		},
	);
	return {
		archive: result.current,
		toasts,
	};
}

describe("useArchiveSessions", () =>
{
	it("caps requests in flight at the given concurrency and labels the undo entry with the caller's copy", async () =>
	{
		const seen = stubArchive();
		const {archive, toasts} = renderArchive();
		const ids = Array.from(
			{
				length: 20,
			},
			(_, index) => `s${index}`,
		);

		await archive(
			ids,
			{
				concurrency: 8,
				label: (count) => `Archived ${count} older sessions`,
			},
		);

		expect(
			{
				peak: seen.peak,
				requests: seen.urls.length,
				notice: sessionUndoNotice(),
				toasts,
			},
		).toStrictEqual(
			{
				peak: 8,
				requests: 20,
				notice:
				{
					kind: "archive",
					count: 20,
					label: "Archived 20 older sessions",
				},
				toasts: [],
			},
		);
	});

	it.each([
		{
			failing: ["b"],
			message: "1 session couldn’t be unarchived. Try again.",
		},
		{
			failing: ["a", "c"],
			message: "2 sessions couldn’t be unarchived. Try again.",
		},
	])(
		"runs every request at once without options, and counts the failed unarchives of $failing",
		async ({failing, message}) =>
		{
			const seen = stubArchive(failing);
			const {archive, toasts} = renderArchive();

			await archive(["a", "b", "c"]);
			const notice = sessionUndoNotice();
			await undoSessions();

			expect(
				{
					peak: seen.peak,
					requests: seen.urls.length,
					notice,
					toasts,
				},
			).toStrictEqual(
				{
					peak: 3,
					requests: 6,
					notice:
					{
						kind: "archive",
						count: 3,
					},
					toasts: [
						{
							kind: "error",
							message,
						},
					],
				},
			);
		},
	);
});
