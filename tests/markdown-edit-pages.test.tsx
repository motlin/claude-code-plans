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
import {EditorView} from "@codemirror/view";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {ToastProvider} from "../src/components/toast";
import {fileViewerPath} from "../src/lib/api/file";
import {mtimeEtag} from "../src/lib/file-edit";
import {Route as FileRoute} from "../src/routes/file.$";
import {Route as MemoryEditRoute} from "../src/routes/memory.$project.$filename_.edit";
import {Route as PlanEditRoute} from "../src/routes/plan.$filename_.edit";
import {showLazyChunks} from "./helpers/lazy-chunks";
import {traverseHistory} from "./helpers/traverse-history";

vi.mock("@mdxeditor/editor", async () => import("./helpers/fake-mdx-editor"));

const holdsMarkdown = vi.hoisted(() => vi.fn<(markdown: string) => boolean>(() => true));
vi.mock("../src/lib/rich-markdown", () => (
{
	contentPlugins: () => [],
	holdsMarkdown,
}));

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

const OPENED_AT = "2026-01-01T00:00:00.000Z";
const CHANGED_AT = "2026-01-01T00:01:00.000Z";
const SAVED_AT = "2026-01-01T00:02:00.000Z";
const [OPENED_ETAG, CHANGED_ETAG, SAVED_ETAG] = [OPENED_AT, CHANGED_AT, SAVED_AT].map((at) => mtimeEtag(new Date(at)));

let history: RouterHistory;

beforeEach(() =>
{
	queryClient = new QueryClient();
	disk =
	{
		markdown: DISK,
		mtime: OPENED_AT,
	};
	window.history.replaceState(null, "", "/");
	history = createBrowserHistory();
});

afterEach(() =>
{
	cleanup();
	holdsMarkdown.mockReset();
	history.destroy();
	vi.unstubAllGlobals();
});

/** The file on disk; null once deleted. */
let disk:
{
	markdown: string;
	mtime: string;
} | null;
let queryClient: QueryClient;

/** Someone else writes the file, or deletes it, and the page hears of it. */
async function changeOnDisk(next: typeof disk): Promise<void>
{
	disk = next;
	await act(async () => queryClient.invalidateQueries());
	await settle();
}

/** Records each PUT as its URL, `If-Match` and body, and answers every request as the pages' APIs would. */
function stubFetch(): unknown[]
{
	const puts: unknown[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: string, init?: RequestInit) =>
		{
			const etag = disk === null ? null : mtimeEtag(new Date(disk.mtime));
			if (init?.method === "PUT")
			{
				const ifMatch = new Headers(init.headers).get("If-Match");
				puts.push([input, ifMatch, init.body]);
				if (ifMatch !== null && ifMatch !== etag)
					return Promise.resolve(
						Response.json(
							etag === null
								?
									{
										reason: "missing",
									}
								:
									{
										reason: "conflict",
										etag,
									},
							{
								status: 409,
							},
						),
					);
				disk =
				{
					markdown: String(init.body),
					mtime: SAVED_AT,
				};
				return Promise.resolve(
					Response.json(
						{
							ok: true,
							title: "Alpha",
						},
						{
							headers:
							{
								ETag: mtimeEtag(new Date(SAVED_AT)),
							},
						},
					),
				);
			}
			if (disk === null)
				return Promise.resolve(
					input.includes("/api/plans/")
						? new Response(
								"Not Found",
								{
									status: 404,
								},
							)
						: Response.json(null),
				);
			if (input.includes("/api/file/"))
			{
				return Promise.resolve(
					Response.json(
						{
							content: disk.markdown,
							path: "/home/alice/.claude/plans/alpha.md",
						},
					),
				);
			}
			return Promise.resolve(
				Response.json(
					{
						...disk,
						title: "Alpha",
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
	queryClient.setQueryData(
		["plans", "alpha"],
		{
			markdown: DISK,
			mtime: OPENED_AT,
			title: "Alpha",
		},
	);
	queryClient.setQueryData(
		["projects", "alice-project", "memories", "alpha"],
		{
			markdown: DISK,
			mtime: OPENED_AT,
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
					puts: [[url, OPENED_ETAG, "\uFEFF# Alpha\r\n\r\nSecond draft.\r\n"]],
				},
			);
		},
	);

	it.each(PAGES)(
		"$path saves a file it edits as source, and asks before a reload drops unsaved text",
		async ({path, url}) =>
		{
			holdsMarkdown.mockReturnValue(false);
			const puts = stubFetch();
			await renderPage(path);
			const content = await screen.findByRole(
				"textbox",
				{
					name: "File contents",
				},
			);
			const opened = unloadAsks();
			act(() =>
			{
				EditorView.findFromDOM(content)!.dispatch(
					{
						changes:
						{
							from: 0,
							insert: "<br>",
						},
					},
				);
			});
			await settle();
			const edited = unloadAsks();
			await clickSave();

			expect(
				{
					opened,
					edited,
					saved: unloadAsks(),
					asked: holdsMarkdown.mock.lastCall,
					puts,
				},
			).toStrictEqual(
				{
					opened: false,
					edited: true,
					saved: false,
					asked: ["# Alpha\r\n\r\nFirst draft.\r\n"],
					puts: [[url, OPENED_ETAG, "\uFEFF<br># Alpha\r\n\r\nFirst draft.\r\n"]],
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
			await traverseHistory(() =>
			{
				history.back();
			});
			await settle();
			history.push("/");
			await settle();
			const pushed = state();
			await click("Keep editing");
			const pushKept = state();
			await traverseHistory(() =>
			{
				history.back();
			});
			await settle();
			const back = state();
			await traverseHistory(async () => click("Keep editing"));
			await settle();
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
				puts: [[url, OPENED_ETAG, "\uFEFF# Alpha\r\n\r\nSecond draft.\r\n"]],
			},
		);
	});

	it.each(PAGES)(
		"$path keeps unsaved text when the file changes on disk, and never saves over the newer file unasked",
		async ({path, url}) =>
		{
			const theirs =
			{
				markdown: "# Alpha\n\nTheirs.\n",
				mtime: CHANGED_AT,
			};
			const puts = stubFetch();
			await renderPage(path);
			const view = () =>
			{
				const alert = document.querySelector<HTMLElement>("[data-save-error]");
				return {
					text: screen.queryByLabelText<HTMLTextAreaElement>("Markdown editor")?.value ?? null,
					banner:
						alert === null
							? null
							: [
									alert.querySelector("span")?.textContent,
									...[...alert.querySelectorAll("button")].map((button) => button.textContent),
								],
					saveDisabled:
						screen.queryByRole<HTMLButtonElement>(
							"button",
							{
								name: "Save",
							},
						)?.disabled ?? null,
					unloadAsks: unloadAsks(),
				};
			};

			await changeOnDisk(theirs);
			const cleanChanged = view();
			await type("mine");
			await changeOnDisk(
				{
					...theirs,
					mtime: OPENED_AT,
				},
			);
			const sameContents = view();
			await changeOnDisk(
				{
					markdown: DISK,
					mtime: CHANGED_AT,
				},
			);
			const dirtyChanged = view();
			await click("Preview");
			const previewed =
			{
				...view(),
				path: window.location.pathname,
				puts: [...puts],
			};
			await click("Discard");
			const discarded = view();
			await type("mine");
			await changeOnDisk(theirs);
			await click("Override");
			const overridden = view();
			// The page has not heard of this change when it saves.
			disk = theirs;
			await type("mine again");
			await click("Save");
			const refused = view();
			await click("Discard");
			const refusedDiscarded = view();
			await type("mine");
			await changeOnDisk(null);
			const deleted = view();
			await click("Save anyway");
			const recreated = view();
			await changeOnDisk(null);
			const cleanDeleted = view();

			const clean =
			{
				banner: null,
				saveDisabled: false,
				unloadAsks: false,
			};
			const conflict =
			{
				banner: ["This file changed on disk since you started editing.", "Discard", "Override"],
				saveDisabled: true,
				unloadAsks: true,
			};
			expect(
				{
					cleanChanged,
					sameContents,
					dirtyChanged,
					previewed,
					discarded,
					overridden,
					refused,
					refusedDiscarded,
					deleted,
					recreated,
					cleanDeleted,
					puts,
				},
			).toStrictEqual(
				{
					cleanChanged:
					{
						...clean,
						text: theirs.markdown,
					},
					sameContents:
					{
						...clean,
						text: "mine",
						unloadAsks: true,
					},
					dirtyChanged:
					{
						...conflict,
						text: "mine",
					},
					previewed:
					{
						...conflict,
						text: "mine",
						path,
						puts: [],
					},
					discarded:
					{
						...clean,
						text: "# Alpha\n\nFirst draft.\n",
					},
					overridden:
					{
						...clean,
						text: "mine",
					},
					refused:
					{
						...conflict,
						text: "mine again",
					},
					refusedDiscarded:
					{
						...clean,
						text: theirs.markdown,
					},
					deleted:
					{
						text: "mine",
						banner: ["This file was deleted on disk since you started editing.", "Discard", "Save anyway"],
						saveDisabled: true,
						unloadAsks: true,
					},
					recreated:
					{
						...clean,
						text: "mine",
					},
					cleanDeleted:
					{
						text: null,
						banner: null,
						saveDisabled: null,
						unloadAsks: false,
					},
					puts: [
						[url, CHANGED_ETAG, "\uFEFFmine\r\n"],
						[url, SAVED_ETAG, "\uFEFFmine again\r\n"],
						[url, null, "mine\n"],
					],
				},
			);
		},
	);
});
