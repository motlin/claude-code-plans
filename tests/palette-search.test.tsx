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
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {CommandPalette, PALETTE_RECENT_LIMIT, PALETTE_SEARCH_DEBOUNCE_MS} from "../src/components/command-palette";
import {ToastProvider} from "../src/components/toast";
import {encodeFilePath} from "../src/lib/api/file";
import {useCommandPalette} from "../src/hooks/use-command-palette";
import type {UnifiedSearchItem} from "../src/lib/api/search";
import {recentSessionsQueryOptions} from "../src/lib/api/sessions";
import {skipDebounce} from "./skip-debounce";

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
const YEAR_MS = 365 * 24 * 60 * 60_000;
/** One instant for every fixture row: rows sort newest first, so a clock tick between two rows would reorder them. */
const NOW = new Date();

function recentSession(
	id: string,
	title: string,
	bucket: "blocked" | "working" | "done" = "done",
	overrides: Partial<
	{
		unseen: boolean;
		unseenError: true;
		archived: boolean;
		mtime: string;
		gitBranch: string;
		recap: string;
		pr:
		{
			number: number;
			url: string;
			repository: string;
		};
	}> = {},
)
{
	return {
		id,
		title,
		summary: undefined,
		mtime: NOW.toISOString(),
		created: new Date(0).toISOString(),
		project: "/users/dev/project-a",
		projectName: "project-a",
		messageCount: 1,
		gitBranch: undefined,
		archived: false,
		state: "unknown" as const,
		bucket,
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
		...overrides,
	};
}

function serverSession(id: string, title: string, overrides: Partial<UnifiedSearchItem> = {}): UnifiedSearchItem
{
	return {
		kind: "session",
		id,
		title,
		titleMatches: [],
		projectId: "-users-dev-project-a",
		projectName: "project-a",
		mtime: NOW.toISOString(),
		...overrides,
	};
}

interface PendingSearch
{
	url: string;
	resolve: (items: UnifiedSearchItem[]) => void;
	reject: () => void;
}

let pending: PendingSearch[] = [];

async function fetchMock(url: string): Promise<unknown>
{
	return new Promise((resolveFetch, rejectFetch) =>
	{
		pending.push(
			{
				url,
				resolve: (items) =>
				{
					resolveFetch(
						{
							ok: true,
							status: 200,
							json: async () =>
								Promise.resolve(
									{
										items,
									},
								),
						},
					);
				},
				reject: () =>
				{
					rejectFetch(new TypeError("Failed to fetch"));
				},
			},
		);
	});
}

function Harness()
{
	const palette = useCommandPalette();
	return (
		<>
			<textarea aria-label="Composer" />
			<CommandPalette {...palette} />
		</>
	);
}

async function openPalette(sessions = [recentSession("sess-1", "Refactor auth module")])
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
	queryClient.setQueryData(
		recentSessionsQueryOptions(PALETTE_RECENT_LIMIT).queryKey,
		{
			sessions,
			nextCursor: null,
		},
	);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ToastProvider>
						<Harness />
						<Outlet />
					</ToastProvider>
				</QueryClientProvider>
			),
		},
	);
	const indexRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/",
			component: () => null,
		},
	);
	const searchRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "search",
			validateSearch: (search: Record<string, unknown>) => search,
			component: () => null,
		},
	);
	const sessionRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "session/$id",
			component: () => null,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([indexRoute, searchRoute, sessionRoute]),
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
	const composer = await screen.findByRole(
		"textbox",
		{
			name: "Composer",
		},
	);
	composer.focus();
	fireEvent.keyDown(
		composer,
		{
			key: "k",
			code: "KeyK",
			metaKey: true,
		},
	);
	const dialog = await screen.findByRole(
		"dialog",
		{
			name: "Search",
		},
	);
	return {
		dialog,
		router,
	};
}

function type(dialog: HTMLElement, value: string)
{
	fireEvent.change(
		within(dialog).getByRole("combobox"),
		{
			target:
			{
				value,
			},
		},
	);
}

function resultsGroup(dialog: HTMLElement): HTMLElement
{
	return within(dialog).getByRole(
		"group",
		{
			name: "Search results",
		},
	);
}

function optionLabels(dialog: HTMLElement): string[]
{
	return [...resultsGroup(dialog).querySelectorAll("[cmdk-item]")].map(
		(item) => item.querySelector("[data-palette-label]")?.textContent ?? "",
	);
}

function option(dialog: HTMLElement, label: string): HTMLElement
{
	const match = [...resultsGroup(dialog).querySelectorAll<HTMLElement>("[cmdk-item]")].find(
		(item) => item.querySelector("[data-palette-label]")?.textContent === label,
	);
	if (match === undefined) throw new Error(`No option labelled ${label}`);
	return match;
}

function boldRuns(element: Element): string[]
{
	return [...element.querySelectorAll(".font-semibold.text-primary")].map((run) => run.textContent);
}

async function awaitRequest(): Promise<PendingSearch>
{
	await waitFor(() =>
	{
		expect(pending.length).toBe(1);
	});
	const [request] = pending;
	if (request === undefined) throw new Error("no request");
	return request;
}

const ACCENT_DOT = "background: var(--cds-fill-accent); box-shadow: 0 0 0 0.5px var(--cds-ground, var(--cds-page-bg));";
const BRAND_DOT = "background: var(--cds-fill-brand); box-shadow: 0 0 0 0.5px var(--cds-ground, var(--cds-page-bg));";

describe("⌘K palette live search", () =>
{
	beforeEach(() =>
	{
		pending = [];
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", fetchMock);
		skipDebounce(PALETTE_SEARCH_DEBOUNCE_MS);
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("keeps instant title matches in place when server rows arrive", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "auth");

		// Settling keeps the instant match and appends the skeleton; See all waits for the server.
		expect(optionLabels(dialog)).toStrictEqual(["Refactor auth module"]);

		const request = await awaitRequest();
		expect(request.url).toBe("/api/search?query=auth&palette=true");
		request.resolve([
			serverSession(
				"sess-2",
				"Auth token refresh",
				{
					titleMatches: [
						{
							start: 0,
							end: 4,
						},
					],
				},
			),
			serverSession("sess-1", "Refactor auth module"),
			{
				...serverSession("auth-plan.md", "auth-plan.md"),
				kind: "plan",
				href: "/plan/auth-plan",
			},
		]);

		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toStrictEqual([
				"Refactor auth module",
				"Auth token refresh",
				"auth-plan.md",
				"See all results for “auth”",
			]);
		});
		expect(
			[...resultsGroup(dialog).querySelectorAll("[cmdk-item]")].map((item) =>
				item.getAttribute("data-item-type"),
			),
		).toStrictEqual(["code_session", "code_session", "plan", null]);
		const group = resultsGroup(dialog);
		expect(
			{
				// Upstream's rows are contiguous at a 36px pitch, and code sessions carry the </> Code glyph.
				gap: group.className.split(" ").filter((name) => name.startsWith("gap-")),
				glyph: group
					.querySelector("[data-item-type=code_session] svg")
					?.getAttribute("class")
					?.split(" ")
					.find((name) => name.startsWith("lucide-")),
			},
		).toStrictEqual(
			{
				gap: [],
				glyph: "lucide-code-xml",
			},
		);
	});

	it("renders matched runs in bold for instant and server rows", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "auth");
		(await awaitRequest()).resolve([
			serverSession(
				"sess-2",
				"Auth token refresh",
				{
					titleMatches: [
						{
							start: 0,
							end: 4,
						},
					],
				},
			),
		]);

		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toContain("Auth token refresh");
		});
		expect(
			{
				instant: boldRuns(option(dialog, "Refactor auth module")),
				server: boldRuns(option(dialog, "Auth token refresh")),
			},
		).toStrictEqual(
			{
				instant: ["auth"],
				server: ["Auth"],
			},
		);
	});

	it("highlights only the whole query phrase on session titles, and keeps server matches for plans", async () =>
	{
		const {dialog} = await openPalette([
			recentSession("sess-1", "New session notes"),
			recentSession("sess-2", "Session for new users"),
		]);
		const labelHtml = (label: string) => option(dialog, label).querySelector("[data-palette-label]")?.innerHTML;
		const hit = (text: string) => `<span class="font-semibold text-primary">${text}</span>`;

		type(dialog, "new ses");
		(await awaitRequest()).resolve([
			serverSession(
				"sess-3",
				"Newer sessions",
				{
					titleMatches: [
						{
							start: 0,
							end: 3,
						},
						{
							start: 6,
							end: 9,
						},
					],
				},
			),
			{
				...serverSession(
					"new-plan.md",
					"new plan for ses",
					{
						titleMatches: [
							{
								start: 0,
								end: 3,
							},
						],
					},
				),
				kind: "plan",
				href: "/plan/new-plan",
			},
		]);

		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toContain("new plan for ses");
		});
		expect(
			{
				phrase: labelHtml("New session notes"),
				termsWithoutPhrase: labelHtml("Session for new users"),
				server: labelHtml("Newer sessions"),
				plan: labelHtml("new plan for ses"),
			},
		).toStrictEqual(
			{
				phrase: `${hit("New ses")}<span>sion notes</span>`,
				termsWithoutPhrase: "<span>Session for new users</span>",
				server: "<span>Newer sessions</span>",
				plan: `${hit("new")}<span> plan for ses</span>`,
			},
		);
	});

	it('⌥⏎ on a file hit opens the generic card under "File · <bucket>", opening /file/<token> in a new tab', async () =>
	{
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		const {dialog} = await openPalette([]);

		type(dialog, "hashing");
		(await awaitRequest()).resolve([
			{
				...serverSession("/repo/src/hash.ts", "src/hash.ts"),
				kind: "file",
			},
		]);
		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toContain("src/hash.ts");
		});
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Enter",
				code: "Enter",
				altKey: true,
			},
		);
		const card = await screen.findByRole(
			"menu",
			{
				name: "Actions",
			},
		);
		const summary =
		{
			heading: card.querySelector("[data-palette-card-title]")?.textContent,
			meta: card.querySelector("[data-palette-card-meta]")?.textContent,
		};
		fireEvent.keyDown(
			card,
			{
				key: "2",
				code: "Digit2",
			},
		);

		expect(
			{
				summary,
				calls: open.mock.calls,
			},
		).toStrictEqual(
			{
				summary:
				{
					heading: "src/hash.ts",
					meta: "File · Just now",
				},
				calls: [
					[
						`http://localhost:3000/file/${encodeFilePath("/repo/src/hash.ts")}`,
						"_blank",
						"noopener,noreferrer",
					],
				],
			},
		);
	});

	it("quotes content snippets beside the title, replacing a fuzzy-only instant row", async () =>
	{
		const {dialog} = await openPalette([
			recentSession(
				"sess-3",
				"Cache layer",
				"done",
				{
					recap: "Reworked the hashing notes",
				},
			),
		]);

		type(dialog, "hashing");
		expect(optionLabels(dialog)).toStrictEqual(["Cache layer"]);
		(await awaitRequest()).resolve([
			serverSession(
				"sess-3",
				"Cache layer",
				{
					snippet:
					{
						text: "the HashingStrategy exists",
						matches: [
							{
								start: 4,
								end: 11,
							},
						],
					},
				},
			),
		]);

		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toStrictEqual(["Cache layer", "See all results for “hashing”"]);
		});
		const snippet = option(dialog, "Cache layer").querySelector("[data-palette-snippet]");
		expect(
			{
				text: snippet?.textContent,
				className: snippet?.className,
				bold: snippet === null ? [] : boldRuns(snippet),
			},
		).toStrictEqual(
			{
				text: "“the HashingStrategy exists”",
				className: "text-xs text-ink-muted max-w-[60%] shrink-0 overflow-hidden whitespace-nowrap",
				bold: ["Hashing"],
			},
		);
	});

	it("shows a relative bucket meta and leaves it empty beyond a year", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "cache");
		(await awaitRequest()).resolve([
			serverSession("sess-4", "Cache now"),
			serverSession(
				"sess-5",
				"Cache old",
				{
					mtime: new Date(Date.now() - 2 * YEAR_MS).toISOString(),
				},
			),
		]);

		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toContain("Cache old");
		});
		expect(
			{
				now: option(dialog, "Cache now").querySelector("[data-palette-meta]")?.textContent,
				old: option(dialog, "Cache old").querySelector("[data-palette-meta]")?.textContent,
			},
		).toStrictEqual(
			{
				now: "Just now",
				old: "",
			},
		);
	});

	it("marks typed instant session results and keeps their time meta", async () =>
	{
		const {dialog} = await openPalette([
			recentSession("s-wait", "Waiting 0", "blocked"),
			recentSession(
				"s-run",
				"Waiting run",
				"working",
				{
					mtime: new Date(NOW.getTime() - 1000).toISOString(),
				},
			),
			recentSession(
				"s-branch",
				"Unrelated branch title",
				"done",
				{
					gitBranch: "dup-mod-single-error",
				},
			),
			recentSession(
				"s-pr",
				"Unrelated PR title",
				"done",
				{
					pr:
					{
						number: 1657,
						url: "https://github.com/example/project-a/pull/1657",
						repository: "example/project-a",
					},
				},
			),
			recentSession(
				"s-recap",
				"Unrelated recap title",
				"done",
				{
					recap: "Fixed the waiting indicator",
				},
			),
		]);

		type(dialog, "Waiting");
		const marks = (label: string) =>
		{
			const row = option(dialog, label);
			return {
				sr: row.querySelector(".sr-only")?.textContent,
				dot: (() =>
				{
					const dot = row.querySelector("[data-palette-mark-dot]");
					return {
						cds: dot?.getAttribute("data-cds"),
						class: dot?.className.split(" "),
						style: dot?.getAttribute("style"),
						wrapper: dot?.parentElement?.className,
					};
				})(),
				meta: row.querySelector("[data-palette-meta]")?.textContent,
			};
		};
		expect(
			{
				awaiting: marks("Waiting 0"),
				running: marks("Waiting run"),
			},
		).toStrictEqual(
			{
				awaiting:
				{
					sr: " Awaiting input",
					dot:
					{
						cds: "Pulse",
						class: [
							"block",
							"size-[calc(0.375rem*var(--cds-rem-scale,1))]",
							"rounded-full",
							"[--cds-text-primary:var(--cds-solid-primary)]",
							"[--cds-text-secondary:var(--cds-solid-secondary)]",
							"[--cds-text-muted:var(--cds-solid-muted)]",
							"forced-colors:!bg-[color:CanvasText]",
							"absolute",
							"-top-px",
							"-end-px",
						],
						style: "background: var(--cds-fill-accent); box-shadow: 0 0 0 0.5px var(--cds-ground, var(--cds-page-bg));",
						wrapper: "relative shrink-0 [--cds-page-bg:transparent]",
					},
					meta: "Just now",
				},
				running:
				{
					sr: " Running",
					dot:
					{
						cds: "Pulse",
						class: [
							"block",
							"size-[calc(0.375rem*var(--cds-rem-scale,1))]",
							"rounded-full",
							"[--cds-text-primary:var(--cds-solid-primary)]",
							"[--cds-text-secondary:var(--cds-solid-secondary)]",
							"[--cds-text-muted:var(--cds-solid-muted)]",
							"forced-colors:!bg-[color:CanvasText]",
							"absolute",
							"-top-px",
							"-end-px",
						],
						style: "background: var(--cds-fill-brand); box-shadow: 0 0 0 0.5px var(--cds-ground, var(--cds-page-bg));",
						wrapper: "relative shrink-0 [--cds-page-bg:transparent]",
					},
					meta: "Just now",
				},
			},
		);

		// A branch or PR number finds its session before any server row arrives, and a recap or typo match lists last.
		const labelsFor = (query: string) =>
		{
			type(dialog, query);
			return optionLabels(dialog);
		};
		expect(
			{
				branch: labelsFor("dup-mod"),
				prNumber: labelsFor("#1657"),
				recap: labelsFor("waiting"),
				typo: labelsFor("wating 0"),
			},
		).toStrictEqual(
			{
				branch: ["Unrelated branch title"],
				prNumber: ["Unrelated PR title"],
				recap: ["Waiting 0", "Waiting run", "Unrelated recap title"],
				typo: ["Waiting 0"],
			},
		);
	});

	it("marks sessions awaiting input with a pulse dot", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "deploy");
		(await awaitRequest()).resolve([
			serverSession(
				"sess-6",
				"Deploy waiting",
				{
					state: "waiting",
				},
			),
			serverSession(
				"sess-7",
				"Deploy idle",
				{
					state: "idle",
				},
			),
		]);

		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toContain("Deploy idle");
		});
		expect(
			{
				waiting: option(dialog, "Deploy waiting").querySelector("[data-palette-mark-dot]")?.tagName,
				waitingSr: option(dialog, "Deploy waiting").querySelector(".sr-only")?.textContent,
				idle: option(dialog, "Deploy idle").querySelector("[data-palette-mark-dot]"),
			},
		).toStrictEqual(
			{
				waiting: "SPAN",
				waitingSr: " Awaiting input",
				idle: null,
			},
		);
	});

	it("marks server session hits from the session list or the hit itself, with their PR and archived state", async () =>
	{
		const pr = (number: number) => (
		{
			number,
			url: `https://github.com/o/r/pull/${number}`,
			repository: "o/r",
		});
		const {dialog} = await openPalette([
			recentSession("s1", "Alpha", "working"),
			recentSession(
				"s2",
				"Bravo",
				"done",
				{
					unseen: true,
					pr: pr(863),
				},
			),
			recentSession(
				"s3",
				"Charlie",
				"blocked",
				{
					unseenError: true,
				},
			),
			recentSession(
				"s4",
				"Delta",
				"done",
				{
					archived: true,
					pr: pr(12),
				},
			),
		]);

		type(dialog, "zebra");
		(await awaitRequest()).resolve([
			serverSession("s1", "Alpha"),
			serverSession("s2", "Bravo"),
			serverSession("s3", "Charlie"),
			serverSession("s4", "Delta"),
			serverSession(
				"s5",
				"Echo",
				{
					state: "waiting",
				},
			),
			serverSession(
				"s6",
				"Foxtrot",
				{
					archived: true,
					prNumber: 77,
				},
			),
		]);

		fireEvent.click(await waitFor(() => option(dialog, "Show archived")));
		const row = (label: string) =>
		{
			const element = option(dialog, label);
			return {
				sr: element.querySelector(".sr-only")?.textContent,
				dot: element.querySelector("[data-palette-mark-dot]")?.getAttribute("style"),
				meta: element.querySelector("[data-palette-meta]")?.textContent,
				archived: element.hasAttribute("data-archived"),
			};
		};
		expect(
			{
				s1: row("Alpha"),
				s2: row("Bravo"),
				s3: row("Charlie"),
				s4: row("Delta"),
				s5: row("Echo"),
				s6: row("Foxtrot"),
			},
		).toStrictEqual(
			{
				s1:
				{
					sr: " Running",
					dot: BRAND_DOT,
					meta: "Just now",
					archived: false,
				},
				s2:
				{
					sr: " Unread",
					dot: ACCENT_DOT,
					meta: "PR #863 · Just now",
					archived: false,
				},
				s3:
				{
					sr: " Error",
					dot: ACCENT_DOT,
					meta: "Just now",
					archived: false,
				},
				s4:
				{
					sr: undefined,
					dot: undefined,
					meta: "PR #12 · Just nowArchived",
					archived: true,
				},
				s5:
				{
					sr: " Awaiting input",
					dot: ACCENT_DOT,
					meta: "Just now",
					archived: false,
				},
				s6:
				{
					sr: undefined,
					dot: undefined,
					meta: "PR #77 · Just nowArchived",
					archived: true,
				},
			},
		);
	});

	it("shows the deeper-search spinner and skeletons only while fetching", async () =>
	{
		const {dialog} = await openPalette();

		const slot = () => dialog.querySelector("[data-palette-spinner-slot]");
		const idleSlot = slot()?.className;

		type(dialog, "auth");
		const request = await awaitRequest();

		expect(
			{
				idleSlot,
				skeletons: dialog.querySelectorAll("[data-palette-skeleton]").length > 0,
				busy: resultsGroup(dialog).getAttribute("aria-busy"),
			},
		).toStrictEqual(
			{
				idleSlot: "flex size-4 shrink-0 items-center justify-center",
				skeletons: true,
				busy: "true",
			},
		);
		await waitFor(() =>
		{
			expect(within(slot() as HTMLElement).getByRole("status").textContent).toBe("Searching deeper...");
		});

		request.resolve([serverSession("sess-2", "Auth token refresh")]);

		await waitFor(() =>
		{
			expect(slot()?.childElementCount).toBe(0);
		});
		expect(
			{
				skeletons: dialog.querySelectorAll("[data-palette-skeleton]").length,
				busy: resultsGroup(dialog).getAttribute("aria-busy"),
			},
		).toStrictEqual(
			{
				skeletons: 0,
				busy: null,
			},
		);
	});

	it("keeps the spinner off for a 1-character query, which upstream never sends to the server", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "ǂ");
		const request = await awaitRequest();
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 400);
		});

		expect(
			{
				spinner: dialog.querySelector("[data-palette-spinner-slot]")?.childElementCount,
				skeleton: dialog.querySelector("[data-palette-skeleton]") !== null,
			},
		).toStrictEqual(
			{
				spinner: 0,
				skeleton: true,
			},
		);
		request.resolve([]);
	});

	it("fills the list with upstream's wave SkeletonGroup while settling, with no option rows above it", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "zqxvjkw");
		const request = await awaitRequest();

		const group = dialog.querySelector("[data-palette-skeleton]");
		const wrapper = group?.firstElementChild;
		const rows = Array.from(wrapper?.children ?? []);
		const bars = (row: Element | undefined) =>
			Array.from(row?.querySelectorAll<HTMLElement>("[data-skeleton]") ?? []).map((bar) => (
			{
				width: bar.style.width,
				height: bar.style.height,
				index: bar.style.getPropertyValue("--skel-i"),
			}));
		expect(
			{
				group:
				{
					className: group?.className,
					hidden: group?.getAttribute("aria-hidden"),
					motion: group?.getAttribute("data-motion"),
					cds: group?.getAttribute("data-cds"),
					hold: group?.getAttribute("data-hold"),
					reason: group?.getAttribute("data-hold-reason"),
					shown: group?.getAttribute("data-shown"),
					children: group?.childElementCount,
				},
				wrapper:
				{
					className: wrapper?.className,
					hidden: wrapper?.getAttribute("aria-hidden"),
				},
				rows: rows.length,
				rowClass: rows[0]?.className,
				barClass: rows[0]?.querySelector("[data-skeleton]")?.className,
				barCds: rows[0]?.querySelector("[data-skeleton]")?.getAttribute("data-cds"),
				first: bars(rows[0]),
				titleWidths: rows.map((row) => bars(row)[1]?.width),
				lastIndices: bars(rows[12]).map((bar) => bar.index),
				options: optionLabels(dialog),
			},
		).toStrictEqual(
			{
				group:
				{
					className: "flex min-h-0 grow basis-0 flex-col flex-wrap content-start overflow-hidden",
					hidden: "true",
					motion: "wave",
					cds: "SkeletonGroup",
					hold: "none",
					reason: "predicted-slow",
					shown: "",
					children: 1,
				},
				wrapper:
				{
					className: "contents",
					hidden: "true",
				},
				rows: 13,
				rowClass: "flex shrink-0 items-center gap-2 px-3 py-2 box-border h-9 w-full",
				barClass: "h-[1em] max-w-full rounded bg-[var(--skeleton-base)]",
				barCds: "Skeleton",
				first: [
					{
						width: "20px",
						height: "20px",
						index: "0",
					},
					{
						width: "224px",
						height: "14px",
						index: "1",
					},
				],
				titleWidths: [
					"224px",
					"176px",
					"256px",
					"200px",
					"160px",
					"240px",
					"192px",
					"224px",
					"176px",
					"256px",
					"200px",
					"160px",
					"240px",
				],
				// Upstream's --cds-skel-i counts 0..21 and restarts, so row 12 (bars 24, 25) breathes with row 1.
				lastIndices: ["2", "3"],
				options: [],
			},
		);

		request.resolve([serverSession("sess-2", "Zqxvjkw notes")]);
		await waitFor(() =>
		{
			expect(dialog.querySelector("[data-palette-skeleton]")).toBeNull();
		});
		expect(optionLabels(dialog)).toContain("See all results for “zqxvjkw”");
	});

	it("leads the settling skeleton with a row when only action rows match, like upstream's actionsInResults path", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "settings");
		const actionsOnly = await awaitRequest();
		const wrapper = dialog.querySelector("[data-palette-skeleton] > .contents");
		const rows = wrapper?.querySelectorAll(":scope > .h-9") ?? [];
		const shape =
		{
			options: optionLabels(dialog),
			lead: wrapper?.firstElementChild?.className,
			rows: rows.length,
			firstRowIndex: rows[0]?.querySelector<HTMLElement>("[data-skeleton]")?.style.getPropertyValue("--skel-i"),
		};
		actionsOnly.resolve([]);

		expect(shape).toEqual(
			{
				options: [
					"Settings → Claude Config",
					"Settings → Usage",
					"Settings → Appearance",
					"Settings → Notifications",
					"Settings → Code",
					"Settings → Transcript",
					"Settings → Sessions",
					"Reset settings",
					"Claude Code settings files",
				],
				lead: "flex shrink-0 items-center gap-2 px-3 py-2 box-border h-9 w-full",
				rows: 13,
				firstRowIndex: "0",
			},
		);
	});

	it("announces the result count politely once the search settles", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "auth");
		(await awaitRequest()).resolve([
			serverSession("sess-2", "Auth token refresh"),
			serverSession("sess-8", "Auth docs"),
		]);

		await waitFor(() =>
		{
			expect(dialog.querySelector("[aria-live=polite]")?.textContent).toBe("3 results available");
		});
		expect(dialog.querySelector("[aria-live=polite]")?.getAttribute("aria-atomic")).toBe("true");
	});

	it("caps a typed unfiltered query at upstream's 7 counted items, server rows filling the remainder", async () =>
	{
		const {dialog} = await openPalette([
			recentSession("s-1", "Jump fix 1"),
			recentSession("s-2", "Jump fix 2"),
			recentSession("s-3", "Jump fix 3"),
			recentSession(
				"s-fuzzy",
				"Unrelated recap title",
				"done",
				{
					recap: "Planned the jump",
				},
			),
		]);

		type(dialog, "jump");
		// The fuzzy-only row holds the last slot until server rows need it.
		expect(optionLabels(dialog)).toStrictEqual([
			"Jump to navigation",
			"Jump to input",
			"Jump to main content",
			"Jump fix 1",
			"Jump fix 2",
			"Jump fix 3",
			"Unrelated recap title",
		]);
		(await awaitRequest()).resolve(
			Array.from(
				{
					length: 10,
				},
				(_, index) => serverSession(`hit-${String(index)}`, `Jump hit ${String(index)}`),
			),
		);

		await waitFor(() =>
		{
			expect(
				{
					options: optionLabels(dialog),
					live: dialog.querySelector("[aria-live=polite]")?.textContent,
				},
			).toStrictEqual(
				{
					// Upstream's `B`: rank-0 actions, then rank-0 title rows, then fetched rows up to the cap.
					options: [
						"Jump to navigation",
						"Jump to input",
						"Jump to main content",
						"Jump fix 1",
						"Jump fix 2",
						"Jump fix 3",
						"Jump hit 0",
						"See all results for “jump”",
					],
					live: "7 results available",
				},
			);
		});
	});

	it("holds archived hits behind a Show archived row that reveals them in place until the query empties", async () =>
	{
		const {dialog} = await openPalette([]);
		const active = serverSession("s-active", "Zqxv active");
		const archived = serverSession(
			"s-archived",
			"Zqxv old",
			{
				archived: true,
			},
		);
		const view = () => (
		{
			options: optionLabels(dialog),
			archived: [...dialog.querySelectorAll("[data-archived] [data-palette-label]")].map(
				(label) => label.textContent,
			),
			bold: boldRuns(resultsGroup(dialog)),
			live: dialog.querySelector("[aria-live=polite]")?.textContent,
			empty: within(dialog).queryByText(/^No results/u) !== null,
			inputFocused: document.activeElement === within(dialog).getByRole("combobox"),
		});
		const search = async (query: string, items: UnifiedSearchItem[]) =>
		{
			pending = [];
			type(dialog, query);
			const request = await awaitRequest();
			const waiting = optionLabels(dialog);
			request.resolve(items);
			await waitFor(() =>
			{
				expect(optionLabels(dialog)).toContain(`See all results for “${query}”`);
			});
			return {
				waiting,
				...view(),
			};
		};

		const offered = await search("zqxv", [archived, active]);
		const row = option(dialog, "Show archived");
		const icon = row.querySelector("svg")?.classList.contains("lucide-archive");
		row.focus();
		fireEvent.click(row);
		const revealed =
		{
			...view(),
			selected: dialog.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute("data-value"),
		};
		const edited = await search("zqxv o", [active, archived]);
		type(dialog, "");
		const alone = await search("zqxv ol", [archived]);

		expect(
			{
				offered,
				icon,
				revealed,
				edited,
				alone,
			},
		).toStrictEqual(
			{
				offered:
				{
					waiting: [],
					options: ["Zqxv active", "Show archived", "See all results for “zqxv”"],
					archived: [],
					bold: ["Zqxv"],
					live: "2 results available",
					empty: false,
					inputFocused: true,
				},
				icon: true,
				revealed:
				{
					options: ["Zqxv active", "Zqxv old", "See all results for “zqxv”"],
					archived: ["Zqxv old"],
					bold: ["Zqxv", "Zqxv"],
					live: "2 results available",
					empty: false,
					inputFocused: true,
					selected: "session:s-archived",
				},
				edited:
				{
					waiting: [],
					options: ["Zqxv active", "Zqxv old", "See all results for “zqxv o”"],
					archived: ["Zqxv old"],
					bold: ["Zqxv o"],
					live: "2 results available",
					empty: false,
					inputFocused: true,
				},
				alone:
				{
					waiting: [],
					options: ["Show archived", "See all results for “zqxv ol”"],
					archived: [],
					bold: [],
					live: "1 result available",
					empty: false,
					inputFocused: true,
				},
			},
		);
	});

	it("lists archived hits directly while the Archived chip is on", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "archived: ");
		type(dialog, "zqxv");
		const search = await waitFor(() =>
		{
			const request = pending.find(({url}) => url.startsWith("/api/search?"));
			if (request === undefined) throw new Error("no search request");
			return request;
		});
		search.resolve([
			serverSession(
				"s-archived",
				"Zqxv old",
				{
					archived: true,
				},
			),
		]);

		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toStrictEqual(["Zqxv old", "See all results for “zqxv”"]);
		});
	});

	it("keeps the wider 25 cap on a filtered tab", async () =>
	{
		const {dialog} = await openPalette([]);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Code",
				},
			),
		);
		type(dialog, "jump");
		(await awaitRequest()).resolve(
			Array.from(
				{
					length: 10,
				},
				(_, index) => serverSession(`hit-${String(index)}`, `Jump hit ${String(index)}`),
			),
		);

		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toStrictEqual([
				...Array.from(
					{
						length: 10,
					},
					(_, index) => `Jump hit ${String(index)}`,
				),
				"See all results for “jump”",
			]);
		});
	});

	it("keeps the live region mounted but empty while the search is in flight", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "auth");
		const request = await awaitRequest();

		const live = dialog.querySelector("[aria-live=polite]");
		expect(
			{
				atomic: live?.getAttribute("aria-atomic"),
				className: live?.className,
				text: live?.textContent,
			},
		).toStrictEqual(
			{
				atomic: "true",
				className: "sr-only",
				text: "",
			},
		);
		request.resolve([]);
	});

	it("announces a single result in the singular", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "zzqxvq");
		(await awaitRequest()).resolve([serverSession("sess-2", "Zzqxvq notes")]);

		await waitFor(() =>
		{
			expect(dialog.querySelector("[aria-live=polite]")?.textContent).toBe("1 result available");
		});
	});

	it("keeps the count region mounted for the palette's life, speaking the frozen empty view's count for whitespace", async () =>
	{
		const {dialog} = await openPalette([
			recentSession("sess-1", "Refactor auth module"),
			recentSession("sess-2", "Fix login"),
			recentSession("sess-3", "Blocked one", "blocked"),
		]);
		await within(dialog).findByText("Refactor auth module");
		const countRegions = () => [...dialog.querySelectorAll("[aria-live=polite][aria-atomic=true]:not([role])")];
		const [region] = countRegions();
		const opened =
		{
			regions: countRegions().length,
			text: region?.textContent,
		};
		const labels = () =>
			[...dialog.querySelectorAll("[cmdk-item]")].map(
				(item) => item.querySelector("[data-palette-label]")?.textContent ?? "",
			);
		const openedLabels = labels();

		type(dialog, "   ");
		const whitespace =
		{
			same: countRegions()[0] === region,
			text: region?.textContent,
			labelsUnchanged: JSON.stringify(labels()) === JSON.stringify(openedLabels),
		};

		type(dialog, "");
		const cleared = region?.textContent;

		type(dialog, " ".repeat(51));
		const long = countRegions()[0]?.textContent;

		expect(
			{
				opened,
				openedLabels,
				whitespace,
				cleared,
				long,
			},
		).toStrictEqual(
			{
				opened:
				{
					regions: 1,
					text: "",
				},
				openedLabels: ["Blocked one Awaiting input", "Refactor auth module", "Fix login", "New session"],
				whitespace:
				{
					same: true,
					text: "3 results available",
					labelsUnchanged: true,
				},
				cleared: "",
				long: "",
			},
		);
	});

	it("navigates to the search page with the query and type from the last row", async () =>
	{
		const {dialog, router} = await openPalette();

		type(dialog, "auth");
		(await awaitRequest()).resolve([]);
		fireEvent.click(await waitFor(() => option(dialog, "See all results for “auth”")));

		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		expect(
			{
				pathname: router.state.location.pathname,
				q: router.state.location.search["q" as never],
				type: router.state.location.search["type" as never],
			},
		).toStrictEqual(
			{
				pathname: "/search",
				q: "auth",
				type: "all",
			},
		);
	});
});

describe("⌘K palette list height", () =>
{
	const reportedHeight = 200;
	const scrollerClass =
		"flex flex-col min-h-0 overflow-y-auto p-2.5 transition-[height,max-height] duration-150 ease-out motion-reduce:transition-none";

	beforeEach(() =>
	{
		pending = [];
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", fetchMock);
		skipDebounce(PALETTE_SEARCH_DEBOUNCE_MS);
		// Every observed element reports a 200px-tall content box, as the measured sizer would.
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				readonly #callback: ResizeObserverCallback;
				constructor(callback: ResizeObserverCallback)
				{
					this.#callback = callback;
				}
				observe(target: Element)
				{
					this.#callback(
						[
							{
								target,
								contentRect:
								{
									height: reportedHeight,
								},
							} as unknown as ResizeObserverEntry,
						],
						this,
					);
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	function list(dialog: HTMLElement)
	{
		const element = dialog.querySelector<HTMLElement>("[cmdk-list]");
		return {
			classes: element?.className.split(" ").filter((name) => !name.startsWith("[&")),
			height: element?.style.height,
			maxHeight: element?.style.maxHeight,
			sizerFills: element?.className.split(" ").includes("[&>[cmdk-list-sizer]]:min-h-full"),
		};
	}

	const maxHeight = "calc(440px + var(--cp-footer-collapsed, 0) * 41px)";

	it("fits settled results to their measured content plus the 20px padding", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "auth");
		(await awaitRequest()).resolve([
			serverSession("sess-2", "Auth token refresh"),
			serverSession("sess-3", "Auth docs"),
			serverSession("sess-4", "Auth flows"),
		]);

		await waitFor(() =>
		{
			expect(dialog.querySelector("[aria-live=polite]")?.textContent).toBe("4 results available");
		});
		expect(list(dialog)).toStrictEqual(
			{
				classes: scrollerClass.split(" "),
				height: "220px",
				maxHeight,
				sizerFills: false,
			},
		);
	});

	it("holds the list at its cap, grown by the collapsed footer's 41px, while settling and when empty", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "zzqxvq");
		const request = await awaitRequest();
		const capped =
		{
			classes: scrollerClass.split(" "),
			height: "481px",
			maxHeight,
			sizerFills: true,
		};
		expect(list(dialog)).toStrictEqual(capped);

		request.resolve([]);
		await within(dialog).findByText(
			"No results for “zzqxvq”",
			{
				selector: "p",
			},
		);
		expect(list(dialog)).toStrictEqual(capped);
	});

	it("fits the Filter by hints to their content", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "/");

		expect(list(dialog)).toStrictEqual(
			{
				classes: scrollerClass.split(" "),
				height: "220px",
				maxHeight,
				sizerFills: false,
			},
		);
	});

	it("keeps the empty-query view at its 440px cap", async () =>
	{
		const {dialog} = await openPalette();

		expect(list(dialog)).toStrictEqual(
			{
				classes: scrollerClass.split(" "),
				height: "440px",
				maxHeight,
				sizerFills: true,
			},
		);
	});
});

describe("⌘K palette filters", () =>
{
	beforeEach(() =>
	{
		pending = [];
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", fetchMock);
		skipDebounce(PALETTE_SEARCH_DEBOUNCE_MS);
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		// The Tab hint switches to Compose, which the palette persists.
		localStorage.clear();
	});

	function tabs(dialog: HTMLElement)
	{
		return within(
			within(dialog).getByRole(
				"tablist",
				{
					name: "Type",
				},
			),
		)
			.getAllByRole("tab")
			.map((tab) => (
			{
				name: tab.textContent,
				selected: tab.getAttribute("aria-selected"),
			}));
	}

	function filterHints(dialog: HTMLElement): HTMLElement[]
	{
		return [...dialog.querySelectorAll<HTMLElement>('[cmdk-list] [cmdk-item][data-value^="filter:"]')];
	}

	/** Each hint's "Filter by " label followed by its badge text. */
	function filterLabels(dialog: HTMLElement): string[]
	{
		return filterHints(dialog).map((item) =>
		{
			const label = item.querySelector("[data-palette-label]");
			return `${label?.textContent ?? ""}${label?.nextElementSibling?.textContent ?? ""}`;
		});
	}

	it("renders local type tabs with All selected", async () =>
	{
		const {dialog} = await openPalette();

		expect(tabs(dialog)).toStrictEqual([
			{
				name: "All",
				selected: "true",
			},
			{
				name: "Artifacts",
				selected: "false",
			},
			{
				name: "Code",
				selected: "false",
			},
			{
				name: "Projects",
				selected: "false",
			},
			{
				name: "Scheduled",
				selected: "false",
			},
			{
				name: "Plans",
				selected: "false",
			},
			{
				name: "Memories",
				selected: "false",
			},
			{
				name: "Files",
				selected: "false",
			},
		]);
	});

	it("lists the Filter by hints when / is the whole query", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "/");

		expect(filterLabels(dialog)).toStrictEqual([
			"Filter by Date",
			"Filter by Repo",
			"Filter by Project",
			"Filter by Type",
			"Filter by Archived",
			"Filter by Actions",
		]);
		expect(pending).toStrictEqual([]);
	});

	it("narrows the hints as you type", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "/re");

		expect(filterLabels(dialog)).toStrictEqual(["Filter by Date", "Filter by Repo"]);
	});

	it("inserts the filter token when a hint is chosen", async () =>
	{
		const {dialog} = await openPalette();

		type(dialog, "/re");
		const repo = filterHints(dialog).find((item) => item.textContent.includes("Repo"));
		if (repo === undefined) throw new Error("no Repo hint");
		fireEvent.click(repo);

		expect(within(dialog).getByRole("combobox")).toHaveProperty("value", "repo:");
	});

	it("lists recents with bucket meta on the Code tab with an empty query", async () =>
	{
		const {dialog} = await openPalette([
			recentSession("sess-1", "Refactor auth module"),
			recentSession("sess-2", "Fix login"),
		]);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Code",
				},
			),
		);

		expect(
			{
				labels: optionLabels(dialog),
				meta: [...resultsGroup(dialog).querySelectorAll("[data-palette-meta]")].map((meta) => meta.textContent),
				headings: [...dialog.querySelectorAll("[cmdk-group-heading]")].map((heading) => heading.textContent),
			},
		).toStrictEqual(
			{
				labels: ["Refactor auth module", "Fix login"],
				meta: ["Just now", "Just now"],
				headings: [],
			},
		);
	});

	it("keeps the count region silent on the Code tab until something is typed", async () =>
	{
		const {dialog} = await openPalette([
			recentSession("sess-1", "Refactor auth module"),
			recentSession("sess-2", "Fix login"),
		]);
		const countText = () => dialog.querySelector("[aria-live=polite]:not([role])")?.textContent;

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Code",
				},
			),
		);
		await waitFor(() =>
		{
			expect(optionLabels(dialog)).toStrictEqual(["Refactor auth module", "Fix login"]);
		});
		const empty = countText();

		type(dialog, "auth");
		(await awaitRequest()).resolve([]);
		await waitFor(() =>
		{
			expect(countText()).not.toBe("");
		});

		expect(
			{
				empty,
				typed: countText(),
			},
		).toStrictEqual(
			{
				empty: "",
				typed: "1 result available",
			},
		);
	});

	it("maps type:code onto upstream's Code tab, the local sessions type", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "type:code auth");

		expect((await awaitRequest()).url).toBe("/api/search?query=auth&type=sessions&palette=true");
	});

	it("maps tokens onto the search request", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "date:week type:plans auth");

		expect((await awaitRequest()).url).toBe("/api/search?query=auth&type=plans&date=week&palette=true");
	});

	it("centers upstream's No results for the query and announces it when the All search finds nothing", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "zzqxvq");
		(await awaitRequest()).resolve([]);

		const empty = await within(dialog).findByText(
			"No results for “zzqxvq”",
			{
				selector: "p",
			},
		);
		expect(
			{
				tag: empty.tagName,
				block: empty.parentElement?.className
					.split(" ")
					.filter((name) => ["flex-1", "items-center", "justify-center", "text-center"].includes(name)),
				// Upstream's block is a sibling after the results listbox, so flex-1 grows it through the capped list.
				blockParent: empty.parentElement?.parentElement?.hasAttribute("cmdk-list-sizer"),
				afterResults: empty.parentElement?.previousElementSibling === resultsGroup(dialog),
				// Upstream's sticky scroll shadow and its mask still lead the scroller ahead of results and the empty block.
				sizerLead: [...(empty.parentElement?.parentElement?.children ?? [])]
					.slice(0, 2)
					.map((child) =>
						child.className.split(" ").find((name) => ["sticky", "bg-surface-popover"].includes(name)),
					),
				clear: within(dialog).queryByRole(
					"button",
					{
						name: "Clear filters",
					},
				),
				live: dialog.querySelector("[aria-live=polite]")?.textContent,
				// Upstream's empty view has no option rows: the local See all row waits for results.
				options: optionLabels(dialog),
			},
		).toStrictEqual(
			{
				tag: "P",
				block: ["flex-1", "items-center", "justify-center", "text-center"],
				blockParent: true,
				afterResults: true,
				sizerLead: ["sticky", "bg-surface-popover"],
				clear: null,
				live: "No results for “zzqxvq”",
				options: [],
			},
		);
	});

	it("shows and announces upstream's Something went wrong when the server search fails", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "zzqxvq");
		(await awaitRequest()).reject();

		const failed = await within(dialog).findByText(
			"Something went wrong",
			{
				selector: "p",
			},
		);
		expect(
			{
				block: failed.parentElement?.hasAttribute("data-palette-empty"),
				live: dialog.querySelector("[aria-live=polite]")?.textContent,
			},
		).toStrictEqual(
			{
				block: true,
				live: "Something went wrong",
			},
		);
	});

	it("keeps a 1-character no-match silent, announcing No results found to the live region only after 3s", async () =>
	{
		const {dialog} = await openPalette([]);
		const live = () => dialog.querySelector("[aria-live=polite]")?.textContent;
		const advance = async (ms: number) =>
		{
			await act(async () =>
			{
				await vi.advanceTimersByTimeAsync(ms);
			});
		};
		const settle = async (query: string) =>
		{
			type(dialog, query);
			await advance(150);
			const request = pending.at(-1);
			if (request === undefined) throw new Error("no request");
			request.resolve([]);
			await advance(0);
			await advance(0);
		};

		vi.useFakeTimers();
		try
		{
			await settle("ǂ");
			const settled =
			{
				skeleton: dialog.querySelector("[data-palette-skeleton]"),
				empty: dialog.querySelector("[data-palette-empty]"),
				text: [...resultsGroup(dialog).querySelectorAll("p")].map((node) => node.textContent),
				options: optionLabels(dialog),
				live: live(),
			};
			await advance(2999);
			const before = live();
			await advance(1);
			const spoken = live();
			await settle("ǀ");
			const replaced = live();
			await advance(2999);
			const replacedBefore = live();
			await advance(1);
			const replacedSpoken = live();

			expect(
				{
					settled,
					before,
					spoken,
					replaced,
					replacedBefore,
					replacedSpoken,
				},
			).toStrictEqual(
				{
					settled:
					{
						skeleton: null,
						empty: null,
						text: [],
						options: [],
						live: "",
					},
					before: "",
					spoken: "No results found",
					replaced: "",
					replacedBefore: "",
					replacedSpoken: "No results found",
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("offers upstream's Search all when filters emptied the list, clearing chips and type but keeping text and focus", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "date:week zzqxvq");
		(await awaitRequest()).resolve([]);

		const searchAll = await within(dialog).findByRole(
			"button",
			{
				name: "Search all",
			},
		);
		const combobox = within(dialog).getByRole("combobox");
		combobox.focus();
		const mouseDown = fireEvent.mouseDown(searchAll);
		fireEvent.click(searchAll);

		expect(
			{
				defaultPrevented: !mouseDown,
				value: (combobox as HTMLTextAreaElement).value,
				tab: tabs(dialog)[0],
				focused: document.activeElement === combobox,
				clear: within(dialog).queryByRole(
					"button",
					{
						name: "Clear filters",
					},
				),
			},
		).toStrictEqual(
			{
				defaultPrevented: true,
				value: "zzqxvq",
				tab:
				{
					name: "All",
					selected: "true",
				},
				focused: true,
				clear: null,
			},
		);
	});

	it("hints upstream's Tab to compose on an unfiltered empty search, and its keycap switches to Compose", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "zzqxvq");
		(await awaitRequest()).resolve([]);

		const hint = await within(dialog).findByText(
			"to compose",
			{
				exact: false,
				selector: "p",
			},
		);
		const keycap = hint.querySelector("kbd");
		const button = keycap?.closest("button");
		expect(
			{
				hint: hint.textContent,
				hidden: hint.getAttribute("aria-hidden"),
				keycap: keycap?.textContent,
				tabIndex: button?.tabIndex,
			},
		).toStrictEqual(
			{
				hint: "Tab to compose",
				hidden: "true",
				keycap: "Tab",
				tabIndex: -1,
			},
		);

		fireEvent.click(button as HTMLElement);

		expect(
			await screen.findByRole(
				"combobox",
				{
					name: "Write a message…",
				},
			),
		).toBeDefined();
	});

	it("shows the filtered no-results copy on the Code tab and Search all resets the tab", async () =>
	{
		const {dialog} = await openPalette([]);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Code",
				},
			),
		);
		type(dialog, "zzqxvq");
		const request = await awaitRequest();
		expect(request.url).toBe("/api/search?query=zzqxvq&type=sessions&palette=true");
		request.resolve([]);

		await within(dialog).findByText(
			"No results for “zzqxvq” in Code",
			{
				selector: "p",
			},
		);
		fireEvent.click(
			within(dialog).getByRole(
				"button",
				{
					name: "Search all",
				},
			),
		);

		expect(tabs(dialog)[0]).toStrictEqual(
			{
				name: "All",
				selected: "true",
			},
		);
		await waitFor(() =>
		{
			expect(pending.map((search) => search.url)).toContain("/api/search?query=zzqxvq&palette=true");
		});
	});

	it("quotes the no-results query as typed, trimmed only at the ends", async () =>
	{
		const {dialog} = await openPalette([]);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Code",
				},
			),
		);
		type(dialog, "ZqXv  Mixed  ");
		(await awaitRequest()).resolve([]);

		const copy = await within(dialog).findByText(
			"No results for “ZqXv  Mixed” in Code",
			{
				selector: "p",
				normalizer: (text) => text,
			},
		);

		expect(
			{
				copy: copy.textContent,
				live: dialog.querySelector("[aria-live=polite]:not([role])")?.textContent,
			},
		).toStrictEqual(
			{
				copy: "No results for “ZqXv  Mixed” in Code",
				live: "No results for “ZqXv  Mixed” in Code",
			},
		);
	});

	it("sizes Search all at the palette's comfortable density: 28px tall, 9px padding, 8px radius", async () =>
	{
		const {dialog} = await openPalette([]);

		type(dialog, "date:week zzqxvq");
		(await awaitRequest()).resolve([]);

		const classes = (
			await within(dialog).findByRole(
				"button",
				{
					name: "Search all",
				},
			)
		).className.split(" ");
		expect(["h-7", "px-[9px]", "rounded-r6"].map((name) => classes.includes(name))).toStrictEqual([
			true,
			true,
			true,
		]);
	});

	it("turns a filtered search still unsettled after 8s into upstream's Something went wrong", async () =>
	{
		const {dialog} = await openPalette([]);
		const advance = async (ms: number) =>
		{
			await act(async () =>
			{
				await vi.advanceTimersByTimeAsync(ms);
			});
		};
		const state = () => (
		{
			skeleton: dialog.querySelector("[data-palette-skeleton]") !== null,
			copy: dialog.querySelector("[data-palette-empty] p")?.textContent ?? null,
			searchAll:
				within(dialog).queryByRole(
					"button",
					{
						name: "Search all",
					},
				) !== null,
			live: dialog.querySelector("[aria-live=polite]")?.textContent,
		});

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Code",
				},
			),
		);
		vi.useFakeTimers();
		try
		{
			type(dialog, "zzqxvq");
			await advance(150);
			const requested = pending.length;
			await advance(7849);
			const before = state();
			await advance(1);
			const stalled = state();

			expect(
				{
					requested,
					before,
					stalled,
				},
			).toStrictEqual(
				{
					requested: 1,
					before:
					{
						skeleton: true,
						copy: null,
						searchAll: false,
						live: "",
					},
					stalled:
					{
						skeleton: false,
						copy: "Something went wrong",
						searchAll: true,
						live: "Something went wrong",
					},
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});
});
