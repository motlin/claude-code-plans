// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";

import {ArchivedComposerNote} from "../src/components/archived-composer-note";
import {NestedSessionsConfirm} from "../src/components/nested-sessions-confirm";
import {SessionActionsMenu} from "../src/components/session-actions-menu";
import {SessionTitleHeading} from "../src/components/session-title-heading";
import {SessionGroups} from "../src/components/sidebar/session-groups";
import {ToastProvider} from "../src/components/toast";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import
{
	RecentSessionsResponse,
	recentSessionsInfiniteQueryOptions,
	type SessionListItem,
} from "../src/lib/api/sessions";
import {PIN_STORAGE_KEY, pin} from "../src/lib/pin-store";
import {DEFAULT_SESSION_LIST_PREFS, type SessionStatusFilter} from "../src/lib/session-groups";
import {__unreadStoreTesting} from "../src/lib/unread-store";
import {registerUnsavedWork} from "../src/lib/unsaved-session-work";
import {rowTitle} from "./sidebar-row-title";

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
const SESSION_ID = "8f0c2c7e-1111-4222-8333-944445555666";
const ARCHIVED_URL = `/api/sessions/${SESSION_ID}/archived`;
// One clock reading for every fixture: per-call Date.now() gives later rows a newer mtime whenever a millisecond ticks between calls, which reorders the activity sort.
const FIXTURE_NOW = Date.now();

function listItem(overrides: Partial<SessionListItem> = {}): SessionListItem
{
	return {
		id: SESSION_ID,
		title: "Fix the flaky test",
		mtime: new Date(FIXTURE_NOW - 60_000).toISOString(),
		created: new Date(FIXTURE_NOW - 120_000).toISOString(),
		project: "-projects-alpha",
		projectName: "alpha",
		messageCount: 4,
		archived: false,
		state: "ended",
		bucket: "done",
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
		...overrides,
	};
}

const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();

function archiveCalls(): Array<
{
	url: string;
	method: string | undefined;
}>
{
	return fetchMock.mock.calls
		.map(([input, init]) => (
		{
			url: input,
			method: init?.method,
		}))
		.filter((call) => call.url === ARCHIVED_URL);
}

async function flush()
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

function newQueryClient(): QueryClient
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
					staleTime: Infinity,
					gcTime: Infinity,
					refetchOnMount: false,
				},
				mutations:
				{
					retry: false,
				},
			},
		},
	);
	queryClient.setQueryData(
		herdrPanesQueryOptions.queryKey,
		{
			panes: [],
			writesEnabled: false,
		},
	);
	return queryClient;
}

async function renderWithRouter(content: ReactNode, queryClient: QueryClient = newQueryClient())
{
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ToastProvider>
						{content}
						<NestedSessionsConfirm />
						<Outlet />
					</ToastProvider>
				</QueryClientProvider>
			),
		},
	);
	const homeRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/",
			component: () => null,
		},
	);
	const sessionRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/session/$id",
			component: () => null,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([homeRoute, sessionRoute]),
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	await router.load();
	const result = render(<RouterProvider router={router} />);
	await flush();
	return result;
}

/** Opens the row menu of `session`, with `listed` as the sidebar's cached session list. */
async function openRowMenu(session: SessionListItem, listed: SessionListItem[] = [session]): Promise<HTMLElement>
{
	const queryClient = newQueryClient();
	queryClient.setQueryData(
		recentSessionsInfiniteQueryOptions().queryKey,
		{
			pages: [
				{
					sessions: listed,
					nextCursor: null,
				},
			],
			pageParams: [null],
		},
	);
	await renderWithRouter(
		<SessionActionsMenu session={session}>
			<a href={`/session/${session.id}`}>Row title</a>
		</SessionActionsMenu>,
		queryClient,
	);
	fireEvent.contextMenu(
		screen.getByText("Row title"),
		{
			clientX: 40,
			clientY: 50,
		},
	);
	await flush();
	return screen.getByRole("menu");
}

function lifecycleItems(menu: HTMLElement): string[]
{
	return [...menu.querySelectorAll('[role="menuitem"]')]
		.filter((node) => node.getAttribute("aria-keyshortcuts") === "a")
		.map((node) => node.textContent);
}

/** Each toast's message, then its action's label, without the action's shortcut keycaps. */
function toastTexts(): string[]
{
	return [...document.querySelectorAll("[data-toast]")].map((toast) =>
		Array.from(
			toast.querySelectorAll("[data-toast-message], [data-toast-action-label]"),
			(part) => part.textContent,
		).join(""),
	);
}

function undoButton(): HTMLElement
{
	return screen.getByRole(
		"button",
		{
			name: "Undo",
		},
	);
}

beforeEach(() =>
{
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
	fetchMock.mockReset();
	fetchMock.mockImplementation(async (_input, init) =>
		Promise.resolve(
			Response.json(
				{
					archived: init?.method === "PUT",
				},
			),
		),
	);
	vi.stubGlobal("fetch", fetchMock);
	__unreadStoreTesting.reset();
	__unreadStoreTesting.setPersist(async () => Promise.resolve());
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	__unreadStoreTesting.reset();
	localStorage.removeItem(PIN_STORAGE_KEY);
});

describe("archive in the session row menu", () =>
{
	it("offers Archive A for an active session", async () =>
	{
		const menu = await openRowMenu(listItem());

		expect(lifecycleItems(menu)).toEqual(["ArchiveA"]);
	});

	it("offers Unarchive for an archived session", async () =>
	{
		const menu = await openRowMenu(
			listItem(
				{
					archived: true,
				},
			),
		);

		expect(lifecycleItems(menu)).toEqual(["UnarchiveA"]);
	});

	it.each([
		{
			way: "Undo",
			undo: () => fireEvent.click(undoButton()),
		},
		{
			way: "⌘Z",
			undo: () =>
				fireEvent.keyDown(
					document.body,
					{
						key: "z",
						metaKey: true,
					},
				),
		},
	])("archives on a, toasts with Undo, and $way unarchives", async ({undo}) =>
	{
		const menu = await openRowMenu(listItem());

		fireEvent.keyDown(
			menu,
			{
				key: "a",
			},
		);
		await waitFor(() =>
		{
			expect(toastTexts()).toEqual(["Archived 1 sessionUndo"]);
		});
		expect(screen.queryByRole("alertdialog")).toBe(null);
		expect(archiveCalls()).toEqual([
			{
				url: ARCHIVED_URL,
				method: "PUT",
			},
		]);

		expect(undoButton().getAttribute("aria-keyshortcuts")).toBe("Meta+z");
		undo();
		await waitFor(() =>
		{
			expect(archiveCalls()).toEqual([
				{
					url: ARCHIVED_URL,
					method: "PUT",
				},
				{
					url: ARCHIVED_URL,
					method: "DELETE",
				},
			]);
		});
		await waitFor(() =>
		{
			expect(toastTexts()).toEqual([]);
		});
	});

	describe("on a family head", () =>
	{
		const HEAD = listItem(
			{
				id: "h1",
				title: "Head one",
			},
		);
		const fork = (id: string, overrides: Partial<SessionListItem> = {}) =>
			listItem(
				{
					id,
					title: `Fork ${id}`,
					forkedFromSessionId: "h1",
					...overrides,
				},
			);

		function archivedIds(): string[]
		{
			return fetchMock.mock.calls
				.filter(([url, init]) => url.endsWith("/archived") && init?.method === "PUT")
				.map(([url]) => url.split("/")[3] ?? "");
		}

		/** Every PUT so far, in order, as "id/route". */
		function puts(): string[]
		{
			return fetchMock.mock.calls
				.filter(([, init]) => init?.method === "PUT")
				.map(([url]) => url.replace("/api/sessions/", ""));
		}

		/** Answers archive and detach requests, failing the detach of every session in `failing`. */
		function serveDetach(failing: readonly string[]): void
		{
			fetchMock.mockImplementation(async (url) =>
			{
				const [, , , id = "", action = ""] = url.split("/");
				return Promise.resolve(
					action === "detached" && failing.includes(id)
						? Response.json(
								{
									error: "boom",
								},
								{
									status: 500,
								},
							)
						: Response.json(
								{
									[action]: true,
								},
							),
				);
			});
		}

		/** Archives `session` from its row menu and reads the dialog this opens, or null. */
		async function archiveFromMenu(session: SessionListItem, listed: SessionListItem[])
		{
			const menu = await openRowMenu(session, listed);
			fireEvent.keyDown(
				menu,
				{
					key: "a",
				},
			);
			await flush();
			await flush();
			const dialog = screen.queryByRole("alertdialog");
			if (dialog === null) return null;
			// Base UI moves focus into the dialog on an animation frame, after both flushes.
			await waitFor(() =>
			{
				expect(dialog.querySelector("button:focus")).not.toBe(null);
			});
			const describedBy = dialog.getAttribute("aria-describedby") ?? "";
			const labelledBy = dialog.getAttribute("aria-labelledby") ?? "";
			return {
				title: document.getElementById(labelledBy)?.textContent,
				description: document.getElementById(describedBy)?.textContent,
				buttons: [...dialog.querySelectorAll("button")].map((button) => button.textContent),
				focused: document.activeElement?.textContent,
				archived: archivedIds(),
			};
		}

		async function choose(name: string): Promise<string[]>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name,
					},
				),
			);
			await flush();
			await waitFor(() =>
			{
				expect(screen.queryByRole("alertdialog")).toBe(null);
			});
			return archivedIds();
		}

		it("asks about two nested sessions, and Archive all archives them before the head", async () =>
		{
			const dialog = await archiveFromMenu(HEAD, [HEAD, fork("c1"), fork("c2")]);
			const archived = await choose("Archive all 3 sessions");

			expect(
				{
					dialog,
					archived,
					toasts: toastTexts(),
				},
			).toStrictEqual(
				{
					dialog:
					{
						title: "Archive session?",
						description:
							"“Head one” has 2 nested sessions. Archive only this session and the nested ones move to the top level.",
						buttons: ["Cancel", "Archive all 3 sessions", "Archive this session"],
						focused: "Archive this session",
						archived: [],
					},
					archived: ["c1", "c2", "h1"],
					toasts: ["Archived 3 sessionsUndo"],
				},
			);
		});

		it("asks about one working nested session of an untitled head, and Archive this session detaches it, then archives only the head", async () =>
		{
			serveDetach([]);
			const head: SessionListItem =
			{
				...HEAD,
				title: "Untitled",
				titleIsStandIn: true,
			};
			const dialog = await archiveFromMenu(head, [
				head,
				fork(
					"c1",
					{
						state: "working",
						bucket: "working",
					},
				),
				fork(
					"c2",
					{
						archived: true,
					},
				),
			]);
			await choose("Archive this session");

			expect(
				{
					dialog,
					puts: puts(),
					toasts: toastTexts(),
				},
			).toStrictEqual(
				{
					dialog:
					{
						title: "Archive session?",
						description:
							"This session has a nested session. Archive only this session and the nested one moves to the top level. A nested session is still working and stops if you archive it too.",
						buttons: ["Cancel", "Archive 2 sessions", "Archive this session"],
						focused: "Archive this session",
						archived: [],
					},
					puts: ["c1/detached", "h1/archived"],
					toasts: ["Archived 1 sessionUndo"],
				},
			);
		});

		it.each([
			{
				failing: ["c2"],
				toast: "Couldn’t move a nested session to the top level, so the session wasn’t archived. Try again.",
			},
			{
				failing: ["c1", "c2"],
				toast: "Couldn’t move 2 nested sessions to the top level, so the session wasn’t archived. Try again.",
			},
		])("keeps the head when detaching $failing fails", async ({failing, toast}) =>
		{
			serveDetach(failing);
			await archiveFromMenu(HEAD, [HEAD, fork("c1"), fork("c2")]);
			await choose("Archive this session");

			expect(
				{
					puts: puts(),
					toasts: toastTexts(),
				},
			).toStrictEqual(
				{
					puts: ["c1/detached", "c2/detached"],
					toasts: [toast],
				},
			);
		});

		it("archives nothing on Cancel", async () =>
		{
			await archiveFromMenu(HEAD, [HEAD, fork("c1")]);

			expect(await choose("Cancel")).toStrictEqual([]);
		});

		it("does not ask for a nested row, or a head whose forks are archived or detached", async () =>
		{
			const nested = fork("c1");
			const nestedDialog = await archiveFromMenu(nested, [HEAD, nested]);
			cleanup();
			const headDialog = await archiveFromMenu(HEAD, [
				HEAD,
				fork(
					"c2",
					{
						archived: true,
					},
				),
				fork(
					"c3",
					{
						detachedFromParentAt: "2000-01-01T00:00:00.000Z",
					},
				),
			]);

			expect(
				{
					nestedDialog,
					headDialog,
					archived: archivedIds(),
				},
			).toStrictEqual(
				{
					nestedDialog: null,
					headDialog: null,
					archived: ["c1", "h1"],
				},
			);
		});
	});

	it("unarchives on a and toasts Session unarchived without an Undo", async () =>
	{
		const menu = await openRowMenu(
			listItem(
				{
					archived: true,
				},
			),
		);

		fireEvent.keyDown(
			menu,
			{
				key: "a",
			},
		);
		await waitFor(() =>
		{
			expect(toastTexts()).toEqual(["Session unarchived"]);
		});
		expect(archiveCalls()).toEqual([
			{
				url: ARCHIVED_URL,
				method: "DELETE",
			},
		]);
	});

	it("shares one in-flight unarchive between the archived note and the row menu", async () =>
	{
		let resolve: (response: Response) => void = () => undefined;
		fetchMock.mockImplementation(async (input) =>
			input === ARCHIVED_URL
				? new Promise<Response>((r) =>
					{
						resolve = r;
					})
				: new Promise<Response>(() => {}),
		);
		const session = listItem(
			{
				archived: true,
			},
		);
		await renderWithRouter(
			<>
				<ArchivedComposerNote sessionId={session.id} />
				<SessionActionsMenu session={session}>
					<a href={`/session/${session.id}`}>Row title</a>
				</SessionActionsMenu>
			</>,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Unarchive",
				},
			),
		);
		fireEvent.contextMenu(
			screen.getByText("Row title"),
			{
				clientX: 40,
				clientY: 50,
			},
		);
		await flush();
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "a",
			},
		);
		await flush();

		expect(archiveCalls()).toEqual([
			{
				url: ARCHIVED_URL,
				method: "DELETE",
			},
		]);

		act(() =>
		{
			resolve(
				Response.json(
					{
						archived: false,
					},
				),
			);
		});
		await waitFor(() =>
		{
			expect(toastTexts()).toEqual(["Session unarchived"]);
		});
		await flush();
		expect(
			{
				calls: archiveCalls(),
				toasts: toastTexts(),
			},
		).toEqual(
			{
				calls: [
					{
						url: ARCHIVED_URL,
						method: "DELETE",
					},
				],
				toasts: ["Session unarchived"],
			},
		);
	});

	it("toasts upstream's error when the unarchive request fails", async () =>
	{
		fetchMock.mockResolvedValue(
			Response.json(
				{
					error: "boom",
				},
				{
					status: 500,
				},
			),
		);
		const menu = await openRowMenu(
			listItem(
				{
					archived: true,
				},
			),
		);

		fireEvent.keyDown(
			menu,
			{
				key: "a",
			},
		);

		await waitFor(() =>
		{
			expect(toastTexts()).toEqual(["Couldn’t unarchive this session. Try again."]);
		});
	});

	it("toasts an error when the archive request fails", async () =>
	{
		fetchMock.mockResolvedValue(
			Response.json(
				{
					error: "boom",
				},
				{
					status: 500,
				},
			),
		);
		const menu = await openRowMenu(listItem());

		fireEvent.keyDown(
			menu,
			{
				key: "a",
			},
		);

		await waitFor(() =>
		{
			expect(toastTexts()).toEqual(["Couldn’t archive this session. Try again."]);
		});
	});
});

describe("⌥⌘A on the session page", () =>
{
	function pressArchiveChord(): void
	{
		fireEvent.keyDown(
			document.body,
			{
				key: "å",
				code: "KeyA",
				metaKey: true,
				altKey: true,
			},
		);
	}

	it("asks about unsaved edits, then archives the session and toasts with Undo", async () =>
	{
		const ask = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		onTestFinished(
			registerUnsavedWork(
				{
					sessionId: SESSION_ID,
					ask,
				},
			),
		);
		await renderWithRouter(
			<SessionTitleHeading sessionId={SESSION_ID} title="Fix the flaky test" archived={false} />,
		);

		pressArchiveChord();
		await flush();
		expect(
			{
				asked: ask.mock.calls.length,
				calls: archiveCalls(),
				toasts: toastTexts(),
			},
		).toStrictEqual(
			{
				asked: 1,
				calls: [],
				toasts: [],
			},
		);

		pressArchiveChord();

		await waitFor(() =>
		{
			expect(toastTexts()).toEqual(["Archived 1 sessionUndo"]);
		});
		expect(archiveCalls()).toEqual([
			{
				url: ARCHIVED_URL,
				method: "PUT",
			},
		]);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Undo",
				},
			),
		);
		await waitFor(() =>
		{
			expect(archiveCalls()).toEqual([
				{
					url: ARCHIVED_URL,
					method: "PUT",
				},
				{
					url: ARCHIVED_URL,
					method: "DELETE",
				},
			]);
		});
	});

	it("leaves an archived session archived, as upstream's chord never unarchives", async () =>
	{
		await renderWithRouter(<SessionTitleHeading sessionId={SESSION_ID} title="Fix the flaky test" archived />);

		pressArchiveChord();
		await flush();

		expect(
			{
				calls: archiveCalls(),
				badge: screen.getByText("Archived").hasAttribute("data-archived-badge"),
			},
		).toStrictEqual(
			{
				calls: [],
				badge: true,
			},
		);
	});

	it("does nothing on a pinned session", async () =>
	{
		pin(SESSION_ID);
		await renderWithRouter(
			<SessionTitleHeading sessionId={SESSION_ID} title="Fix the flaky test" archived={false} />,
		);

		pressArchiveChord();
		await flush();

		expect(
			{
				calls: archiveCalls(),
				toasts: toastTexts(),
			},
		).toStrictEqual(
			{
				calls: [],
				toasts: [],
			},
		);
	});
});

describe("Status ▸ Archived in the sidebar", () =>
{
	async function renderSidebar(statusFilter: SessionStatusFilter, sessions: SessionListItem[])
	{
		const queryClient = newQueryClient();
		queryClient.setQueryData(
			recentSessionsInfiniteQueryOptions(undefined, statusFilter).queryKey,
			{
				pages: [
					RecentSessionsResponse.parse(
						{
							sessions,
							nextCursor: null,
						},
					),
				],
				pageParams: [null],
			},
		);
		return renderWithRouter(
			<SessionGroups
				activeItemId={null}
				prefs={
				{
					...DEFAULT_SESSION_LIST_PREFS,
					statusFilter,
				}}
			/>,
			queryClient,
		);
	}

	function rows(container: HTMLElement): string[]
	{
		return [...container.querySelectorAll("a[data-row-main-button]")].map((row) => rowTitle(row));
	}

	it("marks archived rows with a sr-only Archived after the title", async () =>
	{
		const {container} = await renderSidebar("archived", [
			listItem(
				{
					archived: true,
					title: "Old spike",
				},
			),
		]);

		expect(rows(container)).toEqual(["Old spike Archived"]);
	});

	it("marks only the archived rows under All", async () =>
	{
		const {container} = await renderSidebar("all", [
			listItem(
				{
					id: "a1",
					title: "Still going",
				},
			),
			listItem(
				{
					id: "a2",
					archived: true,
					title: "Old spike",
				},
			),
		]);

		expect(rows(container)).toEqual(["Still going", "Old spike Archived"]);
	});
});
