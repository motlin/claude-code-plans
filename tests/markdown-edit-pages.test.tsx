// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	type AnyRoute,
	createBrowserHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	type RouterHistory,
	RouterProvider,
} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {ToastProvider} from "../src/components/toast";
import {fileViewerPath} from "../src/lib/api/file";
import {Route as FileRoute} from "../src/routes/file.$";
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

const FILE_PAGE = fileViewerPath("/home/alice/.claude/plans/alpha.md");

let history: RouterHistory;

beforeEach(() =>
{
	window.history.replaceState(null, "", "/");
	history = createBrowserHistory();
});

afterEach(() =>
{
	cleanup();
	history.destroy();
	vi.unstubAllGlobals();
});

/** Records each PUT and answers every request as the pages' APIs would. */
function stubFetch(): unknown[]
{
	const puts: unknown[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: string, init?: RequestInit) =>
		{
			if (init?.method === "PUT") puts.push([input, init.body]);
			if (input.includes("/api/file/"))
			{
				return Promise.resolve(
					Response.json(
						{
							content: DISK,
							path: "/home/alice/.claude/plans/alpha.md",
						},
					),
				);
			}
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
	return puts;
}

/** Starts on `/`, then opens the page, so Back leaves it. */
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
					<ToastProvider>
						<Outlet />
					</ToastProvider>
				</QueryClientProvider>
			),
		},
	);
	const routes = [
		createRoute(
			{
				getParentRoute: () => rootRoute,
				path: "/",
				component: () => <div>Home</div>,
			},
		),
		...["/plan/$filename", "/memory/$project/$filename"].map((viewPath) =>
			createRoute(
				{
					getParentRoute: () => rootRoute,
					path: viewPath,
					component: () => <div>Preview page</div>,
				},
			),
		),
		FileRoute.update(
			{
				id: "/file/$",
				path: "/file/$",
				getParentRoute: () => rootRoute,
			} as never,
		),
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
			history,
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
	await settle();
	history.push(path);
	await settle();
	await showLazyChunks();
}

/** Lets blockers, popstate and the dialog's focus settle. */
async function settle(): Promise<void>
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 20);
		});
	});
}

async function click(name: string): Promise<void>
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name,
			},
		),
	);
	await settle();
}

async function type(value: string): Promise<void>
{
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
				value,
			},
		},
	);
	await settle();
}

/** Whether reloading or closing the tab now would ask "Leave site?". */
function unloadAsks(): boolean
{
	const event = new Event(
		"beforeunload",
		{
			cancelable: true,
		},
	);
	window.dispatchEvent(event);
	return event.defaultPrevented;
}

function state()
{
	const editor = screen.queryByLabelText<HTMLTextAreaElement>("Markdown editor");
	return {
		path: window.location.pathname,
		dialog: screen.queryByRole("alertdialog")?.textContent ?? null,
		text: editor?.value ?? null,
		editorFocused: editor !== null && document.activeElement === editor,
		unloadAsks: unloadAsks(),
	};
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
			const puts = stubFetch();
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

	it.each([...PAGES.map(({path}) => path), FILE_PAGE])(
		"%s asks before a push, Back or reload drops unsaved text, and not once the text is back as saved",
		async (path) =>
		{
			const puts = stubFetch();
			await renderPage(path);
			if (path === FILE_PAGE)
			{
				await click("Edit");
				await showLazyChunks();
			}
			const clean = unloadAsks();
			await type("unsaved");
			history.push(`${path}#L2`);
			await settle();
			const samePage = state();
			history.back();
			await settle();
			history.push("/");
			await settle();
			const pushed = state();
			await click("Keep editing");
			const pushKept = state();
			history.back();
			await settle();
			const back = state();
			await click("Keep editing");
			const backKept = state();
			history.push("/");
			await settle();
			await click("Discard");
			const discarded = state();

			history.push(path);
			await settle();
			if (path === FILE_PAGE)
			{
				await click("Edit");
				await showLazyChunks();
			}
			await type("unsaved");
			await type("# Alpha\n\nFirst draft.\n");
			const typedBack = unloadAsks();
			history.push("/");
			await settle();

			const editing =
			{
				path,
				dialog: null,
				text: "unsaved",
				editorFocused: false,
				unloadAsks: true,
			};
			const asking =
			{
				...editing,
				dialog: "Discard unsaved changes?Your edits to alpha.md have not been saved. Leaving this page discards them.Keep editingDiscard",
			};
			const kept =
			{
				...editing,
				editorFocused: true,
			};
			const left =
			{
				path: "/",
				dialog: null,
				text: null,
				editorFocused: false,
				unloadAsks: false,
			};
			expect(
				{
					clean,
					samePage,
					pushed,
					pushKept,
					back,
					backKept,
					discarded,
					typedBack,
					left: state(),
					puts,
				},
			).toStrictEqual(
				{
					clean: false,
					samePage: editing,
					pushed: asking,
					pushKept: kept,
					// The address bar shows the page behind until the answer.
					back:
					{
						...asking,
						path: "/",
					},
					backKept: kept,
					discarded: left,
					typedBack: false,
					left,
					puts: [],
				},
			);
		},
	);

	it.each(PAGES)("$path saves and opens the preview without asking", async ({path, url}) =>
	{
		const puts = stubFetch();
		await renderPage(path);
		await type("# Alpha\n\nSecond draft.\n");
		await click("Preview");
		expect(
			{
				...state(),
				preview: screen.queryByText("Preview page") !== null,
				puts,
			},
		).toStrictEqual(
			{
				path: path.replace("/edit", ""),
				dialog: null,
				text: null,
				editorFocused: false,
				unloadAsks: false,
				preview: true,
				puts: [[url, "\uFEFF# Alpha\r\n\r\nSecond draft.\r\n"]],
			},
		);
	});
});
