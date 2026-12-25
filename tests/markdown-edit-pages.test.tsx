// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	type AnyRoute,
	createMemoryHistory,
	createRootRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {Route as MemoryEditRoute} from "../src/routes/memory.$project.$filename_.edit";
import {Route as PlanEditRoute} from "../src/routes/plan.$filename_.edit";
import {showLazyChunks} from "./helpers/lazy-chunks";

vi.mock("@mdxeditor/editor", async () => import("./helpers/fake-mdx-editor"));

const DISK = "\uFEFF# Alpha\r\n\r\nFirst draft.\r\n";
const PAGES = [
	{
		path: "/plan/alpha/edit",
		url: "/api/plans/alpha",
	},
	{
		path: "/memory/alice-project/alpha/edit",
		url: "/api/projects/alice-project/memories/alpha",
	},
];

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

async function renderPage(path: string): Promise<void>
{
	const queryClient = new QueryClient();
	queryClient.setQueryData(
		["plans", "alpha"],
		{
			markdown: DISK,
			mtime: "2026-01-01T00:00:00.000Z",
			title: "Alpha",
		},
	);
	queryClient.setQueryData(
		["projects", "alice-project", "memories", "alpha"],
		{
			markdown: DISK,
			mtime: "2026-01-01T00:00:00.000Z",
			projectName: "alice-project",
		},
	);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<Outlet />
				</QueryClientProvider>
			),
		},
	);
	const routes = [
		PlanEditRoute.update(
			{
				id: "/plan/$filename_/edit",
				path: "/plan/$filename/edit",
				getParentRoute: () => rootRoute,
			} as never,
		),
		MemoryEditRoute.update(
			{
				id: "/memory/$project/$filename_/edit",
				path: "/memory/$project/$filename/edit",
				getParentRoute: () => rootRoute,
			} as never,
		),
	];
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren(routes) as AnyRoute,
			context:
			{
				queryClient,
			},
			history: createMemoryHistory(
				{
					initialEntries: [path],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
	await showLazyChunks();
}

async function clickSave(): Promise<void>
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Save",
			},
		),
	);
	await screen.findByText("Saved");
}

describe("markdown edit pages", () =>
{
	it.each(PAGES)(
		"$path writes nothing without an edit, and keeps the byte order mark and CRLF after one",
		async ({path, url}) =>
		{
			const puts: unknown[] = [];
			vi.stubGlobal(
				"fetch",
				vi.fn(async (input: string, init?: RequestInit) =>
				{
					if (init?.method === "PUT") puts.push([input, init.body]);
					return Promise.resolve(
						Response.json(
							{
								ok: true,
								title: "Alpha",
								markdown: DISK,
								mtime: "2026-01-01T00:00:00.000Z",
								projectName: "alice-project",
							},
						),
					);
				}),
			);
			await renderPage(path);
			await clickSave();
			const untouched = [...puts];
			fireEvent.change(
				screen.getByRole(
					"textbox",
					{
						name: "Markdown editor",
					},
				),
				{
					target:
					{
						value: "# Alpha\n\nSecond draft.\n",
					},
				},
			);
			await clickSave();
			await vi.waitFor(() =>
			{
				expect(puts).not.toStrictEqual(untouched);
			});

			expect(
				{
					untouched,
					puts,
				},
			).toStrictEqual(
				{
					untouched: [],
					puts: [[url, "\uFEFF# Alpha\r\n\r\nSecond draft.\r\n"]],
				},
			);
		},
	);
});
