// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {readFileSync} from "node:fs";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {SessionTitlebar} from "../src/components/session-titlebar";
import {sessionTitlePending} from "../src/lib/session-stand-in-title";
import {ToastProvider} from "../src/components/toast";
import
{
	sessionLiftedHeaderClass,
	sessionStickyHeaderClass,
	TITLEBAR_ICON_BUTTON_CLASS,
} from "../src/components/titlebar-classes";
import {useTitlebarHiddenCount} from "../src/components/titlebar-fold-context";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {SettingsProvider} from "../src/components/settings-provider";
import {DensityProvider} from "../src/components/ui/density";
import {SessionPaneControls} from "../src/components/view-options-menu";
import {FIZZY_LAKE_PARTS, FizzyLakeContext, type FizzyLakePart} from "../src/lib/fizzy-lake";
import {foldBudget, splitPanes} from "../src/lib/titlebar-fold";
import {topLeftClearance} from "../src/lib/top-left-clearance";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import {sessionOpenInQueryOptions, type SessionDetailData} from "../src/lib/api/sessions";
import {__unreadStoreTesting} from "../src/lib/unread-store";
import {ruleDeclarations} from "./markdown-css";
import {hoverTooltip} from "./helpers/tooltip-hover";

const SESSION_ID = "8f0c2c7e-1111-4222-8333-944445555666";
const PARENT_ID = "0a1b2c3d-1111-4222-8333-944445555666";
const FORKED_FROM_ID = "fedcba98-1111-4222-8333-944445555666";
const TITLE = "Sync fork with upstream";
const PROJECT_PATH = "/Users/alice/projects/avalonlogs";

const baseDetail: SessionDetailData =
{
	title: TITLE,
	projectName: "avalonlogs",
	projectId: "-Users-alice-projects-avalonlogs",
	homeRoot: "/Users/alice",
	imageRoots: [],
	archived: false,
	summary: null,
	projectPath: PROJECT_PATH,
	gitBranch: "alice/sync-upstream",
	cwd: PROJECT_PATH,
	gitSha: null,
	gitClean: null,
	messageCount: 4,
	pendingTaskCount: 0,
	viewedState:
	{
		currentMessageIndex: 3,
		lastViewedMessageIndex: 3,
		reviewTargetMessageIndex: 3,
		newMessageCount: 0,
		viewedInCcp: true,
		viewedInHerdr: false,
		viewedAnywhere: true,
	},
};

const fullDetail: SessionDetailData =
{
	...baseDetail,
	parentSessionId: PARENT_ID,
	attributionAgent: "code-reviewer",
	model: "claude-haiku-4-5-20251001",
	entrypoint: "sdk-ts",
	sessionKind: "background",
	teamNames: ["platform"],
	forkedFromSessionId: FORKED_FROM_ID,
	pr:
	{
		number: 42,
		url: "https://github.com/alice/avalonlogs/pull/42",
		repository: "alice/avalonlogs",
	},
};

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
const writeText = vi.fn<(text: string) => Promise<void>>();
const openMock = vi.fn<typeof window.open>();

type ResizeCallback = () => void;
const resizeCallbacks: ResizeCallback[] = [];

class TestResizeObserver
{
	constructor(callback: ResizeCallback)
	{
		resizeCallbacks.push(callback);
	}
	observe(): void
	{
	}
	unobserve(): void
	{
	}
	disconnect(): void
	{
	}
}

/**
 * A flex-row model of the titlebar for jsdom, which has no layout: the trail
 * is its 24px padding plus 30px per button, the lead is a 40px spacer and
 * chevron, a 300px title and the pills (80px, or 20px compact), and the title
 * truncates to whatever the trail leaves.
 */
const TITLE_NATURAL_PX = 300;
const LEAD_FIXED_PX = 40;
const STEP_PX = 30;
let rowPx = 1200;

function rowGeometry(root: Element)
{
	const compact = root.querySelector("[data-titlebar-lead]")?.hasAttribute("data-pills-compact") ?? false;
	const pillsPx = compact ? 20 : 80;
	const trailPx =
		24 + STEP_PX * (root.querySelector("[data-titlebar-trail]")?.querySelectorAll("button").length ?? 0);
	const leadPx = Math.max(
		LEAD_FIXED_PX + pillsPx,
		Math.min(LEAD_FIXED_PX + TITLE_NATURAL_PX + pillsPx, rowPx - trailPx),
	);
	return {
		leadPx,
		trailPx,
		titlePx: leadPx - LEAD_FIXED_PX - pillsPx,
	};
}

function modelRect(element: Element): DOMRect | null
{
	const root = element.closest("[data-testid=session-titlebar]");
	if (root === null) return null;
	const {leadPx, trailPx, titlePx} = rowGeometry(root);
	if (element === root)
		return DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: rowPx,
				height: 32,
			},
		);
	if (element.hasAttribute("data-titlebar-lead"))
		return DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: leadPx,
				height: 32,
			},
		);
	if (element.hasAttribute("data-titlebar-trail"))
		return DOMRect.fromRect(
			{
				x: rowPx - trailPx,
				y: 0,
				width: trailPx,
				height: 32,
			},
		);
	if (element.hasAttribute("data-titlebar-title"))
		return DOMRect.fromRect(
			{
				x: 7,
				y: 0,
				width: titlePx,
				height: 24,
			},
		);
	return null;
}

const geometryOverrides: Array<[string, PropertyDescriptor | undefined]> = [];

/** Shadows an Element geometry getter on HTMLElement.prototype, falling back to jsdom's for elements the model doesn't cover. */
function overrideGetter(
	key: "clientWidth" | "scrollWidth" | "offsetWidth",
	get: (element: HTMLElement) => number | null,
)
{
	const inherited =
		Object.getOwnPropertyDescriptor(HTMLElement.prototype, key) ??
		Object.getOwnPropertyDescriptor(Element.prototype, key);
	geometryOverrides.push([key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)]);
	Object.defineProperty(
		HTMLElement.prototype,
		key,
		{
			configurable: true,
			get(this: HTMLElement)
			{
				return get(this) ?? inherited?.get?.call(this);
			},
		},
	);
}

function installRowModel()
{
	rowPx = 1200;
	const originalRect = Element.prototype.getBoundingClientRect;
	geometryOverrides.push([
		"getBoundingClientRect",
		Object.getOwnPropertyDescriptor(HTMLElement.prototype, "getBoundingClientRect"),
	]);
	Object.defineProperty(
		HTMLElement.prototype,
		"getBoundingClientRect",
		{
			configurable: true,
			writable: true,
			value(this: HTMLElement)
			{
				return modelRect(this) ?? originalRect.call(this);
			},
		},
	);
	overrideGetter("clientWidth", (element) =>
	{
		if (element.hasAttribute("data-titlebar-title")) return modelRect(element)?.width ?? 0;
		return element.matches("[data-testid=session-titlebar]") ? rowPx : null;
	});
	overrideGetter("scrollWidth", (element) => (element.hasAttribute("data-titlebar-title") ? TITLE_NATURAL_PX : null));
	overrideGetter("offsetWidth", (element) =>
		element.parentElement?.hasAttribute("data-titlebar-toggles") ? STEP_PX : null,
	);
}

function uninstallRowModel()
{
	for (const [key, descriptor] of geometryOverrides.splice(0).toReversed())
	{
		if (descriptor === undefined) Reflect.deleteProperty(HTMLElement.prototype, key);
		else Object.defineProperty(HTMLElement.prototype, key, descriptor);
	}
}

/**
 * Animation frames run only when a test calls {@link nextFrame}: jsdom's own fire on a wall-clock interval, so a
 * frame the roving toolbar's watchHidden observer schedules would otherwise land before or after an assertion
 * depending on load.
 */
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;

function nextFrame()
{
	const due = [...frames.values()];
	frames.clear();
	act(() =>
	{
		for (const callback of due) callback(performance.now());
	});
}

function resizeTitlebar(width: number)
{
	rowPx = width;
	act(() =>
	{
		for (const callback of resizeCallbacks) callback();
	});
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

async function renderTitlebar(
	data: SessionDetailData,
	slots:
	{
		withSlots?: boolean;
		viewOptions?: ReactNode;
		paneToggles?: ReactNode;
		railToggleFoldable?: boolean;
		fizzyLake?: readonly FizzyLakePart[];
		titlePending?: boolean;
		/** The session runs as one of the app's headless sessions. */
		headless?: boolean;
	} = {},
)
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
			panes:
				slots.headless === true
					? [
							{
								host: "headless",
								paneId: `headless:${SESSION_ID}`,
								terminalId: `headless:${SESSION_ID}`,
								workspaceId: "headless",
								tabId: `headless:${SESSION_ID}`,
								focused: false,
								cwd: data.cwd,
								foregroundCwd: data.cwd,
								agentStatus: "idle",
								agent: "claude",
								terminalTitle: null,
								agentSessionId: SESSION_ID,
								revision: 0,
								sessionId: SESSION_ID,
								via: "env",
								viewedState:
								{
									currentMessageIndex: 0,
									lastViewedMessageIndex: 0,
									reviewTargetMessageIndex: 0,
									newMessageCount: 0,
									viewedInCcp: true,
									viewedInHerdr: false,
									viewedAnywhere: true,
								},
							},
						]
					: [],
			writesEnabled: false,
		},
	);
	queryClient.setQueryData(
		sessionOpenInQueryOptions(SESSION_ID).queryKey,
		{
			cwd: data.cwd,
			bridgeSessionId: null,
			remoteControl: null,
			remoteHistory: null,
			githubUrl: null,
		},
	);
	const content: ReactNode = (
		<SessionTitlebar
			sessionId={SESSION_ID}
			data={data}
			isActive={false}
			{...(slots.withSlots
				?
					{
						paneToggles: (
							<button type="button" aria-label="Changes">
								C
							</button>
						),
						viewOptions: (
							<button type="button" aria-label="View options">
								V
							</button>
						),
					}
				: {})}
			{...(slots.viewOptions === undefined
				? {}
				:
					{
						viewOptions: slots.viewOptions,
					})}
			{...(slots.paneToggles === undefined
				? {}
				:
					{
						paneToggles: slots.paneToggles,
					})}
			{...(slots.railToggleFoldable === undefined
				? {}
				:
					{
						railToggleFoldable: slots.railToggleFoldable,
					})}
			{...(slots.titlePending === undefined
				? {}
				:
					{
						titlePending: slots.titlePending,
					})}
		/>
	);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<FizzyLakeContext.Provider value={slots.fizzyLake ?? FIZZY_LAKE_PARTS}>
						<ToastProvider>{content}</ToastProvider>
					</FizzyLakeContext.Provider>
				</QueryClientProvider>
			),
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute,
			history: createMemoryHistory(
				{
					initialEntries: [`/session/${SESSION_ID}`],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);
	await flush();
	return screen.getByTestId("session-titlebar");
}

function accessibleName(element: Element): string
{
	return element.getAttribute("aria-label") ?? element.textContent;
}

function controlsIn(container: Element): string[]
{
	return [...container.querySelectorAll("button, a")].map(accessibleName);
}

beforeEach(() =>
{
	resizeCallbacks.length = 0;
	installRowModel();
	vi.stubGlobal("ResizeObserver", TestResizeObserver);
	frames.clear();
	vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
	{
		frameId += 1;
		frames.set(frameId, callback);
		return frameId;
	});
	vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) =>
	{
		frames.delete(id);
	});
	vi.stubGlobal("fetch", fetchMock);
	vi.stubGlobal("open", openMock);
	fetchMock.mockReset();
	fetchMock.mockImplementation(async () =>
		Promise.resolve(
			Response.json(
				{
					ok: true,
				},
			),
		),
	);
	writeText.mockReset();
	writeText.mockResolvedValue(undefined);
	openMock.mockReset();
	openMock.mockReturnValue(null);
	Object.defineProperty(
		navigator,
		"clipboard",
		{
			value:
			{
				writeText,
			},
			configurable: true,
		},
	);
	__unreadStoreTesting.reset();
	__unreadStoreTesting.setPersist(async () => Promise.resolve());
});

afterEach(() =>
{
	cleanup();
	uninstallRowModel();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	__unreadStoreTesting.reset();
});

describe("SessionTitlebar layout", () =>
{
	it("moves the trail's end in by an unprompted pane overlay's reserve (upstream sU)", async () =>
	{
		const titlebar = await renderTitlebar(
			fullDetail,
			{
				withSlots: true,
			},
		);

		expect(
			titlebar
				.querySelector("[data-titlebar-trail]")
				?.className.split(" ")
				.filter((token) => token.includes("data-pane-overlay")),
		).toStrictEqual(["[[data-pane-overlay]_&]:me-[calc(-1*var(--epitaxy-overlay-titlebar-shift,0px))]"]);
	});

	it("orders the lead (parent, title, chevron, origin pills) before the trail slots", async () =>
	{
		const titlebar = await renderTitlebar(
			fullDetail,
			{
				withSlots: true,
			},
		);
		const lead = titlebar.querySelector("[data-titlebar-lead]");
		const trail = titlebar.querySelector("[data-titlebar-trail]");
		if (lead === null || trail === null) throw new Error("titlebar lead/trail missing");

		expect(
			{
				lead: controlsIn(lead),
				pills: [...lead.querySelectorAll("[data-origin-pill]")].map(
					(pill) => `${pill.getAttribute("data-origin-pill")}:${pill.textContent}`,
				),
				trail: controlsIn(trail),
				trailChildren: [...trail.children].map((child) => child.getAttribute("aria-label")),
				trailFollowsLead: Boolean(lead.compareDocumentPosition(trail) & Node.DOCUMENT_POSITION_FOLLOWING),
			},
		).toStrictEqual(
			{
				lead: [
					"Parent session",
					`${TITLE}, rename session`,
					`More options for ${TITLE}`,
					"Repository alice/avalonlogs",
					`Forked from ${FORKED_FROM_ID.slice(0, 8)}`,
				],
				pills: [
					"repository:avalonlogs",
					"model:Haiku 4.5",
					"entrypoint:sdk-ts",
					"kind:background",
					"agent:code-reviewer",
					"team:platform",
					`forked-from:Forked from ${FORKED_FROM_ID.slice(0, 8)}`,
				],
				trail: ["Changes", "View options"],
				trailChildren: ["Changes", "View options"],
				trailFollowsLead: true,
			},
		);
	});

	it("draws no environment glyph, as upstream's titlebar shows one only on a new-session draft", async () =>
	{
		await renderTitlebar(baseDetail);

		expect(
			screen.queryByRole(
				"button",
				{
					name: "Environment",
				},
			),
		).toBeNull();
	});

	it("leaves out the back pill and optional badges for a plain CLI session", async () =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				entrypoint: "cli",
			},
		);
		const lead = titlebar.querySelector("[data-titlebar-lead]");
		if (lead === null) throw new Error("titlebar lead missing");

		expect(
			{
				lead: controlsIn(lead),
				pills: [...lead.querySelectorAll("[data-origin-pill]")].map((pill) =>
					pill.getAttribute("data-origin-pill"),
				),
				allSessions: screen.queryByText("All Sessions"),
			},
		).toStrictEqual(
			{
				lead: [`${TITLE}, rename session`, `More options for ${TITLE}`],
				pills: [],
				allSessions: null,
			},
		);
	});

	it("opens the header menu from the chevron", async () =>
	{
		await renderTitlebar(baseDetail);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: `More options for ${TITLE}`,
				},
			),
		);
		await flush();

		expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toStrictEqual([
			"Open in",
			"RenameR",
			"ForkF",
			"Copy linkC",
			"Output style",
			"ArchiveA",
		]);
	});
});

describe("SessionTitlebar chrome", () =>
{
	it("keeps the borderless sticky header and omits a repository pill without known PR metadata", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail);
		const title = screen.getByRole(
			"button",
			{
				name: `${TITLE}, rename session`,
			},
		);
		const headerClasses = sessionStickyHeaderClass(false).split(" ");
		const endPadding = (classes: string) =>
			classes.split(" ").filter((name) => /^(sm:)?(pe-|\[--session-header-end:)/.test(name));

		expect(
			{
				titleType: ["text-body", "font-medium"].every((name) => title.classList.contains(name)),
				repositoryPill: titlebar.querySelector("[data-origin-pill='repository']"),
				headerBorder: headerClasses.filter((name) => /^border(-|$)/.test(name)),
				headerBottomPadding: headerClasses.filter((name) => /^(pb|py|p)-/.test(name)),
				headerEndPadding: endPadding(sessionStickyHeaderClass(false)),
				liftedEndPadding: endPadding(sessionLiftedHeaderClass(false)),
				// Under panels the titlebar's trail takes the end clearance, so the toolbar and its hairline reach the column edge.
				panelsHeaderEndPadding: endPadding(sessionStickyHeaderClass(true)),
				panelsLiftedEndPadding: endPadding(sessionLiftedHeaderClass(true)),
				// Upstream's title row pe in line mode is --rail-row-end, the transcript's per-edge scrollbar lane.
				lineGutterEndPadding: ruleDeclarations(
					readFileSync("src/styles/globals.css", "utf8").replace(/\s+/g, " "),
					"[data-tiles-viewport] [data-session-tile]:is([data-chat-gutter-start], [data-chat-gutter-end]) [data-transcript-sticky-header]",
				),
			},
		).toStrictEqual(
			{
				titleType: true,
				repositoryPill: null,
				headerBorder: [],
				headerBottomPadding: [],
				headerEndPadding: [
					"[--session-header-end:1rem]",
					"sm:[--session-header-end:0.75rem]",
					"pe-[var(--session-header-end)]",
				],
				liftedEndPadding: [
					"[--session-header-end:1rem]",
					"sm:[--session-header-end:0.75rem]",
					"pe-[var(--session-header-end)]",
				],
				panelsHeaderEndPadding: ["[--session-header-end:1rem]", "sm:[--session-header-end:0.75rem]"],
				panelsLiftedEndPadding: ["[--session-header-end:1rem]", "sm:[--session-header-end:0.75rem]"],
				lineGutterEndPadding:
				{
					"--session-header-end": "var(--rail-row-lane, 0px)",
				},
			},
		);
	});
});

describe("SessionTitlebar title and chevron", () =>
{
	function hoverForTooltip(target: Element):
	{
		text: string | null;
		describedBy: boolean;
	}
	{
		const tooltip = hoverTooltip(target);
		const result =
		{
			text: tooltip?.textContent ?? null,
			describedBy: tooltip !== null && target.getAttribute("aria-describedby") === tooltip.id,
		};
		fireEvent.pointerLeave(target);
		return result;
	}

	it("sizes the title and chevron as upstream's flush 24px controls, the title padded and bled by pad-md", async () =>
	{
		await renderTitlebar(baseDetail);
		const title = screen.getByRole(
			"button",
			{
				name: `${TITLE}, rename session`,
			},
		);
		const chevron = screen.getByRole(
			"button",
			{
				name: `More options for ${TITLE}`,
			},
		);
		const pick = (element: HTMLElement, pattern: RegExp) =>
			[...element.classList].filter((name) => pattern.test(name));

		expect(
			{
				title: pick(title, /^(-?m[xs]?-|p[xs]?-|h-|rounded-)/),
				chevron: pick(chevron, /^(size-|rounded-|text-(primary|secondary))/),
			},
		).toStrictEqual(
			{
				title: ["-mx-2", "h-6", "rounded-r5", "px-2"],
				chevron: ["size-6", "rounded-r5", "text-primary"],
			},
		);
	});

	it("keeps the chevron's text-secondary ink without fizzy-lake panels, as upstream's lu = Hj", async () =>
	{
		await renderTitlebar(
			baseDetail,
			{
				fizzyLake: [],
			},
		);
		const chevron = screen.getByRole(
			"button",
			{
				name: `More options for ${TITLE}`,
			},
		);

		expect([...chevron.classList].filter((name) => /^text-(primary|secondary)$/.test(name))).toStrictEqual([
			"text-secondary",
		]);
	});

	it("wraps the title in upstream's h2 inside the cc-lined-title-group with the chevron", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail);
		const heading = screen.getByRole(
			"heading",
			{
				level: 2,
				name: TITLE,
			},
		);
		const title = screen.getByRole(
			"button",
			{
				name: `${TITLE}, rename session`,
			},
		);
		const group = title.closest(".cc-lined-title-group");
		const lead = titlebar.querySelector("[data-titlebar-lead]");

		expect(
			{
				headingHoldsTitle: heading.contains(title),
				headingClass: heading.className,
				paneTitle: title.hasAttribute("data-pane-title"),
				groupClass: group?.className,
				groupHoldsChevron: group?.contains(
					screen.getByRole(
						"button",
						{
							name: `More options for ${TITLE}`,
						},
					),
				),
				leadIsGroup: lead?.classList.contains("group/lead"),
			},
		).toStrictEqual(
			{
				headingHoldsTitle: true,
				headingClass: "flex min-w-[32px] items-center group-data-[pills-compact]/lead:min-w-[8px]",
				paneTitle: true,
				groupClass:
					"cc-lined-title-group flex items-center gap-0.5 min-w-[58px] group-data-[pills-compact]/lead:min-w-[34px] comfortable:gap-1.5 comfortable:min-w-[66px] comfortable:group-data-[pills-compact]/lead:min-w-[42px]",
				groupHoldsChevron: true,
				leadIsGroup: true,
			},
		);

		// Upstream `Y$` → `Wi`: the button itself is the title ContextMenu's trigger and carries `data-title-menu-trigger`.
		fireEvent.focus(title);
		const renameTip = (await screen.findByRole("tooltip")).textContent;
		fireEvent.blur(title);
		fireEvent.contextMenu(heading);
		const menuFromHeading = screen.queryByRole("menu");
		fireEvent.contextMenu(title);
		expect(
			{
				menuTrigger: title.getAttribute("data-title-menu-trigger"),
				headingIsParent: title.parentElement === heading,
				tooltipTrigger: title.getAttribute("data-base-ui-tooltip-trigger"),
				renameTip,
				markers: document.querySelectorAll("[data-title-menu-trigger]").length,
				menuFromHeading,
				renameFromTitle:
					within(await screen.findByRole("menu")).getByRole(
						"menuitem",
						{
							name: /^Rename/,
						},
					) instanceof HTMLElement,
			},
		).toStrictEqual(
			{
				menuTrigger: "",
				headingIsParent: true,
				tooltipTrigger: "",
				renameTip: "Rename",
				markers: 1,
				menuFromHeading: null,
				renameFromTitle: true,
			},
		);
	});

	it("drops the h2 for a span while the title is being renamed, as upstream's k = D ? span : h2", async () =>
	{
		await renderTitlebar(baseDetail);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: `${TITLE}, rename session`,
				},
			),
		);
		await flush();

		expect(
			{
				heading: screen.queryByRole(
					"heading",
					{
						level: 2,
					},
				),
				input: screen.getByRole("textbox").closest(".cc-lined-title-group") !== null,
				menuTrigger: document.querySelector("[data-title-menu-trigger]"),
			},
		).toStrictEqual(
			{
				heading: null,
				input: true,
				menuTrigger: null,
			},
		);
	});

	it("starts renaming a stand-in title from an empty field, as upstream's ownTitle", async () =>
	{
		await renderTitlebar(
			{
				...baseDetail,
				title: "Untitled",
				titleIsStandIn: true,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Untitled, rename session",
				},
			),
		);
		await flush();

		expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("");
	});

	it("shows upstream's non-interactive title-preview while the first title is pending: no rename, chevron or h2 name", async () =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				title: "Untitled",
				titleIsStandIn: true,
			},
			{
				titlePending: true,
			},
		);
		const preview = titlebar.querySelector("[data-slot=title-preview]");
		const heading = preview?.closest("h2");

		expect(
			{
				preview: preview?.outerHTML,
				headingName: heading?.getAttribute("aria-label") ?? null,
				headingClass: heading?.className,
				rename: screen.queryByRole(
					"button",
					{
						name: /rename session$/,
					},
				),
				chevron: screen.queryByRole(
					"button",
					{
						name: /^More options for/,
					},
				),
			},
		).toStrictEqual(
			{
				preview:
					'<span data-slot="title-preview" data-pane-title="" class="truncate text-body font-medium font-control text-primary select-none">Untitled</span>',
				headingName: null,
				headingClass: "flex min-w-[32px] items-center group-data-[pills-compact]/lead:min-w-[8px]",
				rename: null,
				chevron: null,
			},
		);
	});

	it("treats only a live session with a stand-in title and no message yet as awaiting its first title", () =>
	{
		const standIn =
		{
			...baseDetail,
			title: "Untitled",
			titleIsStandIn: true as const,
			messageCount: 0,
		};

		expect(
			{
				liveEmpty: sessionTitlePending(standIn, true),
				ended: sessionTitlePending(standIn, false),
				hasMessages: sessionTitlePending(
					{
						...standIn,
						messageCount: 1,
					},
					true,
				),
				titled: sessionTitlePending(
					{
						...baseDetail,
						messageCount: 0,
					},
					true,
				),
			},
		).toStrictEqual(
			{
				liveEmpty: true,
				ended: false,
				hasMessages: false,
				titled: false,
			},
		);
	});

	it("grows the title and chevron to upstream's comfortable controls under a comfortable scope", async () =>
	{
		await renderTitlebar(baseDetail);
		const comfortable = (element: HTMLElement) =>
			[...element.classList].filter((name) => name.startsWith("comfortable:"));

		expect(
			{
				title: comfortable(
					screen.getByRole(
						"button",
						{
							name: `${TITLE}, rename session`,
						},
					),
				),
				chevron: comfortable(
					screen.getByRole(
						"button",
						{
							name: `More options for ${TITLE}`,
						},
					),
				),
			},
		).toStrictEqual(
			{
				title: [
					"comfortable:-mx-3",
					"comfortable:h-[var(--cds-h-control)]",
					"comfortable:px-3",
					"comfortable:rounded-r6",
				],
				chevron: ["comfortable:rounded-r6", "comfortable:size-7"],
			},
		);
	});

	it("leads with upstream's 7px spacer at every width so the title text clears the chat card edge, landing at x=48 at 390", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail);
		const lead = titlebar.querySelector("[data-titlebar-lead]");
		const spacer = lead?.firstElementChild;
		if (!(spacer instanceof HTMLElement)) throw new Error("titlebar lead spacer missing");
		const title = screen.getByRole(
			"button",
			{
				name: `${TITLE}, rename session`,
			},
		);
		const clearance = topLeftClearance("phone")?.start ?? 0;
		const cardInset = 9;
		const rowStart = cardInset + (clearance - cardInset);
		const spacerWidth = Number(
			/^w-\[(\d+)px\]$/.exec([...spacer.classList].find((name) => name.startsWith("w-")) ?? "")?.[1],
		);
		const buttonX = rowStart + spacerWidth + (title.classList.contains("-mx-2") ? -8 : 0);

		expect(
			{
				spacer:
				{
					tag: spacer.tagName,
					hidden: spacer.getAttribute("aria-hidden"),
					className: spacer.className,
				},
				rowStart,
				buttonX,
				textX: buttonX + (title.classList.contains("px-2") ? 8 : 0),
			},
		).toStrictEqual(
			{
				spacer:
				{
					tag: "SPAN",
					hidden: "true",
					className: "w-[7px] shrink-0",
				},
				rowStart: 41,
				buttonX: 40,
				textX: 48,
			},
		);
	});

	it("shows a styled Rename tooltip on the title instead of a native title attribute", async () =>
	{
		await renderTitlebar(baseDetail);
		const title = screen.getByRole(
			"button",
			{
				name: `${TITLE}, rename session`,
			},
		);

		expect(
			{
				nativeTitle: title.getAttribute("title"),
				tooltip: hoverForTooltip(title),
			},
		).toStrictEqual(
			{
				nativeTitle: null,
				tooltip:
				{
					text: "Rename",
					describedBy: true,
				},
			},
		);
	});

	it("names the session in the chevron's tooltip", async () =>
	{
		await renderTitlebar(baseDetail);
		const chevron = screen.getByRole(
			"button",
			{
				name: `More options for ${TITLE}`,
			},
		);

		expect(hoverForTooltip(chevron)).toStrictEqual(
			{
				text: `More options for ${TITLE}`,
				describedBy: true,
			},
		);
	});

	it("cuts a chevron tooltip title longer than 80 characters to 79 plus an ellipsis, keeping the full aria-label", async () =>
	{
		const longTitle = `${"a".repeat(78)} bc`;
		await renderTitlebar(
			{
				...baseDetail,
				title: longTitle,
			},
		);
		const chevron = screen.getByRole(
			"button",
			{
				name: `More options for ${longTitle}`,
			},
		);

		expect(
			{
				length: longTitle.length,
				tooltip: hoverForTooltip(chevron),
			},
		).toStrictEqual(
			{
				length: 81,
				tooltip:
				{
					text: `More options for ${"a".repeat(78)}…`,
					describedBy: true,
				},
			},
		);
	});

	it("counts graphemes, not code points, when cutting the chevron tooltip", async () =>
	{
		const family = "👨‍👩‍👧";
		const title = family.repeat(80);
		await renderTitlebar(
			{
				...baseDetail,
				title,
			},
		);
		const chevron = screen.getByRole(
			"button",
			{
				name: `More options for ${title}`,
			},
		);

		expect(hoverForTooltip(chevron)).toStrictEqual(
			{
				text: `More options for ${title}`,
				describedBy: true,
			},
		);
	});

	it("keeps an 80-character title whole in the chevron tooltip", async () =>
	{
		const title = "b".repeat(80);
		await renderTitlebar(
			{
				...baseDetail,
				title,
			},
		);
		const chevron = screen.getByRole(
			"button",
			{
				name: `More options for ${title}`,
			},
		);

		expect(hoverForTooltip(chevron)).toStrictEqual(
			{
				text: `More options for ${title}`,
				describedBy: true,
			},
		);
	});
});

describe("SessionTitlebar pill collapse", () =>
{
	function compactState(titlebar: HTMLElement)
	{
		const lead = titlebar.querySelector("[data-titlebar-lead]");
		if (lead === null) throw new Error("titlebar lead missing");
		return {
			compact: lead.hasAttribute("data-pills-compact"),
			srOnlyLabels: [...lead.querySelectorAll("[data-origin-label]")].map((label) =>
				label.classList.contains("sr-only"),
			),
		};
	}

	it("collapses the origin pills to icons when the titlebar is narrow", async () =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				model: "claude-haiku-4-5-20251001",
			},
		);
		resizeTitlebar(1200);
		const wide = compactState(titlebar);
		resizeTitlebar(420);
		const narrow = compactState(titlebar);

		expect(
			{
				wide,
				narrow,
			},
		).toStrictEqual(
			{
				wide:
				{
					compact: false,
					srOnlyLabels: [false],
				},
				narrow:
				{
					compact: true,
					srOnlyLabels: [true],
				},
			},
		);
	});

	it("compacts once the title truncates with no free space and re-expands only with 96px to spare, as upstream's qt", async () =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				model: "claude-haiku-4-5-20251001",
			},
		);
		resizeTitlebar(444);
		const at444 = compactState(titlebar);
		resizeTitlebar(443);
		const at443 = compactState(titlebar);
		resizeTitlebar(460);
		const at460 = compactState(titlebar);
		resizeTitlebar(500);
		const at500 = compactState(titlebar);

		expect(
			{
				at444,
				at443,
				at460,
				at500,
			},
		).toStrictEqual(
			{
				at444:
				{
					compact: false,
					srOnlyLabels: [false],
				},
				at443:
				{
					compact: true,
					srOnlyLabels: [true],
				},
				at460:
				{
					compact: true,
					srOnlyLabels: [true],
				},
				at500:
				{
					compact: false,
					srOnlyLabels: [false],
				},
			},
		);
	});
});

/** Stands in for SessionPaneControls: Changes and Files, then the rail toggle, fold as the hidden count grows. */
function FoldProbe({rail = true}: {rail?: boolean})
{
	const hiddenCount = useTitlebarHiddenCount();
	const {railToggleFolded, hiddenMainPanes} = foldBudget(
		{
			railToggleFoldable: rail,
			hiddenCount,
		},
	);
	const {inline} = splitPanes(
		[
			{
				label: "Changes",
				active: false,
			},
			{
				label: "Files",
				active: false,
			},
		],
		hiddenMainPanes,
	);
	return (
		<>
			{rail && !railToggleFolded && <button type="button" aria-label="Session rail" />}
			<div data-titlebar-toggles="">
				{inline.map((pane) => (
					<button key={pane.label} type="button" aria-label={pane.label} />
				))}
			</div>
			<button type="button" aria-label="View options" />
			<output data-testid="hidden">{hiddenCount}</output>
		</>
	);
}

describe("SessionTitlebar trail fold", () =>
{
	function foldState(titlebar: HTMLElement)
	{
		const trail = titlebar.querySelector("[data-titlebar-trail]");
		if (trail === null) throw new Error("titlebar trail missing");
		return {
			hidden: Number(screen.getByTestId("hidden").textContent),
			compact: titlebar.querySelector("[data-titlebar-lead]")?.hasAttribute("data-pills-compact"),
			trail: controlsIn(trail),
		};
	}

	it("compacts the pills, then folds Changes and Files under the title's 160px claim and the rail only under its 100px claim", async () =>
	{
		const titlebar = await renderTitlebar(
			baseDetail,
			{
				paneToggles: <FoldProbe />,
				railToggleFoldable: true,
			},
		);
		resizeTitlebar(1200);
		const at1200 = foldState(titlebar);
		resizeTitlebar(500);
		const at500 = foldState(titlebar);
		resizeTitlebar(344);
		const at344 = foldState(titlebar);
		resizeTitlebar(300);
		const at300 = foldState(titlebar);
		resizeTitlebar(200);
		const at200 = foldState(titlebar);
		resizeTitlebar(1200);
		const wideAgain = foldState(titlebar);

		expect(
			{
				at1200,
				at500,
				at344,
				at300,
				at200,
				wideAgain,
			},
		).toStrictEqual(
			{
				at1200:
				{
					hidden: 0,
					compact: false,
					trail: ["Session rail", "Changes", "Files", "View options"],
				},
				at500:
				{
					hidden: 0,
					compact: true,
					trail: ["Session rail", "Changes", "Files", "View options"],
				},
				at344:
				{
					hidden: 1,
					compact: true,
					trail: ["Session rail", "Files", "View options"],
				},
				at300:
				{
					hidden: 6,
					compact: true,
					trail: ["Session rail", "View options"],
				},
				at200:
				{
					hidden: 7,
					compact: true,
					trail: ["View options"],
				},
				wideAgain:
				{
					hidden: 0,
					compact: false,
					trail: ["Session rail", "Changes", "Files", "View options"],
				},
			},
		);
	});

	it("caps the hidden count at 6 when the trail has no rail toggle", async () =>
	{
		await renderTitlebar(
			baseDetail,
			{
				paneToggles: <FoldProbe rail={false} />,
			},
		);
		resizeTitlebar(260);
		resizeTitlebar(200);

		expect(screen.getByTestId("hidden").textContent).toBe("6");
	});
});

describe("SessionTitlebar repository pill", () =>
{
	const pr =
	{
		number: 100,
		url: "https://example.com/alice/example-repository/pull/100",
		repository: "alice/example-repository",
	};

	it.each(["example-repository", "example-repository-with-a-long-name-that-stays-accessible"])(
		"keeps the full repository identity accessible at normal and compact widths: %s",
		async (basename) =>
		{
			const repository = `alice/${basename}`;
			await renderTitlebar(
				{
					...baseDetail,
					pr:
					{
						...pr,
						repository,
					},
				},
			);
			const trigger = screen.getByRole(
				"button",
				{
					name: `Repository ${repository}`,
				},
			);
			resizeTitlebar(1200);
			const wide =
			{
				label: trigger.textContent,
				title: trigger.title,
				icons: trigger.querySelectorAll("svg").length,
			};
			resizeTitlebar(420);
			expect(
				{
					wide,
					compact:
					{
						label: trigger.textContent,
						title: trigger.title,
						name: accessibleName(trigger),
						iconHidden: trigger.querySelector("svg")?.getAttribute("aria-hidden"),
					},
				},
			).toStrictEqual(
				{
					wide:
					{
						label: basename,
						title: repository,
						icons: 0,
					},
					compact:
					{
						label: basename,
						title: repository,
						name: `Repository ${repository}`,
						iconHidden: "true",
					},
				},
			);
		},
	);

	it.each(["", "   ", "alice/", "alice/   "])("omits an empty repository basename: %j", async (repository) =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				pr:
				{
					...pr,
					repository,
				},
			},
		);
		expect(titlebar.querySelector("[data-origin-pill='repository']")).toBe(null);
	});

	it("omits a malformed PR URL instead of inferring a repository from cwd", async () =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				pr:
				{
					...pr,
					url: "not-a-url",
				},
			},
		);
		expect(titlebar.querySelector("[data-origin-pill='repository']")).toBe(null);
	});

	it("opens by keyboard without a request and restores focus on Escape", async () =>
	{
		await renderTitlebar(
			{
				...baseDetail,
				pr,
			},
		);
		const trigger = screen.getByRole(
			"button",
			{
				name: "Repository alice/example-repository",
			},
		);
		act(() =>
		{
			trigger.focus();
		});
		fireEvent.keyDown(
			trigger,
			{
				key: "ArrowDown",
			},
		);
		await flush();
		const items = screen.getAllByRole("menuitem").map((item) => item.textContent);
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		await flush();
		expect(
			{
				items,
				requests: fetchMock.mock.calls,
				menu: screen.queryByRole("menu"),
				focused: document.activeElement === trigger,
			},
		).toStrictEqual(
			{
				items: ["Open in Finder", "Copy path", "Copy branch name", "Open repository on GitHub"],
				requests: [],
				menu: null,
				focused: true,
			},
		);
	});

	it("opens its project menu on right-click, anchored to the pill, as upstream's origin chip `Nx`", async () =>
	{
		await renderTitlebar(
			{
				...baseDetail,
				pr,
			},
		);
		const trigger = screen.getByRole(
			"button",
			{
				name: "Repository alice/example-repository",
			},
		);
		const prevented = !fireEvent.contextMenu(trigger);
		await flush();
		const menu = screen.getByRole("menu");
		expect(
			{
				prevented,
				kind: menu.getAttribute("data-cds"),
				expanded: trigger.getAttribute("aria-expanded"),
				items: within(menu)
					.getAllByRole("menuitem")
					.map((item) => item.textContent),
			},
		).toStrictEqual(
			{
				prevented: true,
				kind: "Menu",
				expanded: "true",
				items: ["Open in Finder", "Copy path", "Copy branch name", "Open repository on GitHub"],
			},
		);
	});

	it("preserves repository, branch, path and Finder actions from the existing project menu", async () =>
	{
		await renderTitlebar(
			{
				...baseDetail,
				pr,
			},
		);
		for (const name of ["Open repository on GitHub", "Copy branch name", "Copy path", "Open in Finder"])
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Repository alice/example-repository",
					},
				),
			);
			await flush();
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name,
					},
				),
			);
			await flush();
		}
		expect(
			{
				opened: openMock.mock.calls,
				clipboard: writeText.mock.calls,
				requests: fetchMock.mock.calls,
			},
		).toStrictEqual(
			{
				opened: [["https://example.com/alice/example-repository", "_blank", "noopener,noreferrer"]],
				clipboard: [["alice/sync-upstream"], [PROJECT_PATH]],
				requests: [
					[
						"/api/open-in-finder",
						{
							body: JSON.stringify(
								{
									sessionId: SESSION_ID,
								},
							),
							credentials: "same-origin",
							headers:
							{
								"Content-Type": "application/json",
							},
							method: "POST",
						},
					],
				],
			},
		);
	});

	it("omits local actions when only the remote repository is known", async () =>
	{
		await renderTitlebar(
			{
				...baseDetail,
				projectPath: null,
				cwd: null,
				gitBranch: null,
				pr,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Repository alice/example-repository",
				},
			),
		);
		await flush();
		expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toStrictEqual([
			"Open repository on GitHub",
		]);
	});
});

describe("SessionTitlebar cost pill", () =>
{
	const costedDetail: SessionDetailData =
	{
		...baseDetail,
		costState:
		{
			totalCostUSD: 3.5,
			linesAdded: 120,
			linesRemoved: 30,
			apiDurationMs: 90_000,
			toolDurationMs: 12_000,
			modelCallCostUSD: 0.37,
			hasUnknownModelCost: true,
			models: [
				{
					model: "claude-opus-5-5[1m]",
					costUSD: 3,
					inputTokens: 1_000,
					outputTokens: 2_000,
					cacheReadInputTokens: 30_000,
					cacheCreationInputTokens: 4_000,
					cacheCreation5mInputTokens: 3_000,
					cacheCreation1hInputTokens: 1_000,
				},
				{
					model: "claude-haiku-4-5-20251001",
					costUSD: 0.5,
					inputTokens: 10,
					outputTokens: 5,
					cacheReadInputTokens: 0,
					cacheCreationInputTokens: 0,
				},
			],
		},
	};

	it("leaves the pill out when the transcript has no cost-state", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail);

		expect(titlebar.querySelector('[data-origin-pill="cost"]')).toBe(null);
	});

	it("shows the total and opens the cost, lines and per-model breakdown", async () =>
	{
		const titlebar = await renderTitlebar(costedDetail);
		const pill = titlebar.querySelector('[data-origin-pill="cost"]');
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Session cost: $3.50",
				},
			),
		);
		await flush();

		expect(
			{
				pill: pill?.textContent,
				rows: [...document.querySelectorAll("[data-cost-row]")].map((row) => [
					row.getAttribute("data-cost-row"),
					[...row.children].map((cell) => cell.textContent),
				]),
				note: document.querySelector("[data-cost-unknown]")?.textContent,
			},
		).toStrictEqual(
			{
				pill: "$3.50",
				rows: [
					["total", ["Total cost", "$3.50"]],
					["lines", ["Lines changed", "+120 −30"]],
					["api", ["API time", "1m 30s"]],
					["tools", ["Tool time", "12.0s"]],
					["mod-calls", ["Mods' model calls", "$0.37 of the total"]],
					["model", ["Opus 5.5", "$3.00", "1K in · 2K out · 30K cache read · 4K cache write (3K 5m, 1K 1h)"]],
					["model", ["Haiku 4.5", "$0.50", "10 in · 5 out"]],
				],
				note: "Some models have no known price, so the total is a floor.",
			},
		);
	});
});

describe("titlebar icon button (upstream ghost icon-only cds Button)", () =>
{
	it("sizes by the control token, inks primary, presses ghost-selected, squishes and draws the focus shadow", () =>
	{
		expect(TITLEBAR_ICON_BUTTON_CLASS.split(" ")).toStrictEqual([
			"flex",
			"size-[var(--cds-h-control)]",
			"shrink-0",
			"cursor-pointer",
			"items-center",
			"justify-center",
			"rounded-[var(--upstream-radius)]",
			"text-primary",
			"btn-squish",
			"stacks:[--btn-squish-paint:color_60ms_cubic-bezier(0.165,0.84,0.44,1)]",
			"hover:bg-fill-ghost-hover",
			"aria-pressed:bg-fill-ghost-selected",
			"aria-pressed:text-primary",
			"stacks:hover:bg-fill-button-ghost-hover",
			"stacks:aria-pressed:bg-fill-button-ghost-hover",
			"hide-focus-ring",
			"focus-visible:outline-hidden",
			"focus-visible:shadow-focus",
		]);
	});

	it("draws the Session rail, Changes and Files glyphs as 20px md cds Icons under the comfortable density", () =>
	{
		const unregister = [
			registerPane(
				"changes",
				{
					title: "Changes",
					render: () => null,
				},
			),
			registerPane(
				"files",
				{
					title: "Files",
					render: () => null,
				},
			),
		];
		try
		{
			render(
				<SettingsProvider>
					<TileHost sessionId="titlebar-icons">
						<DensityProvider density="comfortable">
							<SessionPaneControls facts={{}} railAvailable />
						</DensityProvider>
					</TileHost>
				</SettingsProvider>,
			);

			expect(
				["Session rail", "Changes", "Files"].map((name) =>
				{
					const svg = screen
						.getByRole(
							"button",
							{
								name,
							},
						)
						.querySelector("svg");
					return [
						name,
						svg?.getAttribute("data-cds"),
						svg?.style.fontSize,
						svg?.getAttribute("stroke-width"),
					];
				}),
			).toStrictEqual([
				["Session rail", "Icon", "calc(1.25rem * var(--cds-rem-scale, 1))", "1.5"],
				["Changes", "Icon", "calc(1.25rem * var(--cds-rem-scale, 1))", "1.5"],
				["Files", "Icon", "calc(1.25rem * var(--cds-rem-scale, 1))", "1.5"],
			]);
		}
		finally
		{
			for (const off of unregister) off();
		}
	});
});

describe("SessionTitlebar Session tools toolbar (upstream cds Toolbar with tu roving)", () =>
{
	const TITLE_NAME = `${TITLE}, rename session`;
	const CHEVRON_NAME = `More options for ${TITLE}`;

	function trailSlots()
	{
		return {
			paneToggles: (
				<>
					<button type="button" aria-label="Hide session rail" />
					<div data-titlebar-toggles="">
						<button type="button" aria-label="Changes" />
						<button type="button" aria-label="Files" />
					</div>
				</>
			),
			viewOptions: <button type="button" aria-label="View options" />,
		};
	}

	function stops(container: Element): string[]
	{
		return [...container.querySelectorAll('[tabindex="0"]')].map(accessibleName);
	}

	it("names the whole row the Session tools toolbar holding the title, chevron, rail, Changes, Files and View options", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail, trailSlots());
		const toolbar = screen.getByRole(
			"toolbar",
			{
				name: "Session tools",
			},
		);

		expect(
			{
				same: toolbar === titlebar,
				cds: toolbar.getAttribute("data-cds"),
				rootTabIndex: toolbar.getAttribute("tabindex"),
				controls: controlsIn(toolbar),
				focusRing: [
					"outline-none",
					"focus-visible:outline-hidden",
					"forced-colors:focus-visible:-outline-offset-2",
					"focus-visible:[box-shadow:inset_0_0_0_1px_var(--cds-fill-accent,Highlight)]",
				].every((name) => toolbar.classList.contains(name)),
			},
		).toStrictEqual(
			{
				same: true,
				cds: "Toolbar",
				rootTabIndex: null,
				controls: [TITLE_NAME, CHEVRON_NAME, "Hide session rail", "Changes", "Files", "View options"],
				focusRing: true,
			},
		);
	});

	it("keeps role and label after the plainWhileEmpty microtask and observer pass, since it holds the title", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail, trailSlots());
		await act(async () =>
		{
			await Promise.resolve();
			await Promise.resolve();
		});
		titlebar.setAttribute("aria-hidden", "false");
		await act(async () =>
		{
			await Promise.resolve();
		});

		expect(
			{
				role: titlebar.getAttribute("role"),
				label: titlebar.getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				role: "toolbar",
				label: "Session tools",
			},
		);
	});

	it("is one tab stop, the title (firstUntilFocused), with every other item at -1", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail, trailSlots());

		expect(
			{
				stops: stops(titlebar),
				chevron: screen
					.getByRole(
						"button",
						{
							name: CHEVRON_NAME,
						},
					)
					.getAttribute("tabindex"),
				viewOptions: screen
					.getByRole(
						"button",
						{
							name: "View options",
						},
					)
					.getAttribute("tabindex"),
			},
		).toStrictEqual(
			{
				stops: [TITLE_NAME],
				chevron: "-1",
				viewOptions: "-1",
			},
		);
	});

	it("leads with the Parent session link on a subagent transcript", async () =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				parentSessionId: PARENT_ID,
			},
			trailSlots(),
		);

		expect(stops(titlebar)).toStrictEqual(["Parent session"]);
	});

	it("marks a headless session with a Headless pill before its title", async () =>
	{
		const titlebar = await renderTitlebar(
			baseDetail,
			{
				headless: true,
			},
		);

		expect(
			[...titlebar.querySelectorAll("[data-testid='headless-session-pill'], h2")].map(
				(element) => element.getAttribute("aria-label") ?? element.textContent,
			),
		).toStrictEqual(["Headless", TITLE]);
	});

	it("roves with ArrowRight, End and Home", async () =>
	{
		await renderTitlebar(baseDetail, trailSlots());
		const title = screen.getByRole(
			"button",
			{
				name: TITLE_NAME,
			},
		);
		act(() =>
		{
			title.focus();
		});
		fireEvent.keyDown(
			title,
			{
				key: "ArrowRight",
			},
		);
		const afterRight = accessibleName(document.activeElement ?? document.body);
		fireEvent.keyDown(
			document.activeElement ?? document.body,
			{
				key: "End",
			},
		);
		const afterEnd = accessibleName(document.activeElement ?? document.body);
		fireEvent.keyDown(
			document.activeElement ?? document.body,
			{
				key: "Home",
			},
		);
		const afterHome = accessibleName(document.activeElement ?? document.body);

		expect(
			{
				afterRight,
				afterEnd,
				afterHome,
			},
		).toStrictEqual(
			{
				afterRight: CHEVRON_NAME,
				afterEnd: "View options",
				afterHome: TITLE_NAME,
			},
		);
	});

	it("leaves ArrowLeft to the rename input, keeping focus and the caret there", async () =>
	{
		await renderTitlebar(baseDetail, trailSlots());
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: TITLE_NAME,
				},
			),
		);
		await flush();
		const input = screen.getByRole("textbox");
		act(() =>
		{
			input.focus();
		});
		const notPrevented = fireEvent.keyDown(
			input,
			{
				key: "ArrowLeft",
			},
		);

		expect(
			{
				focused: document.activeElement === input,
				notPrevented,
			},
		).toStrictEqual(
			{
				focused: true,
				notPrevented: true,
			},
		);
	});

	it("hands the stop to Files when Changes folds into View options while it is the stop, then the next frame re-elects the title", async () =>
	{
		const titlebar = await renderTitlebar(
			baseDetail,
			{
				paneToggles: <FoldProbe />,
				railToggleFoldable: true,
			},
		);
		const changes = screen.getByRole(
			"button",
			{
				name: "Changes",
			},
		);
		act(() =>
		{
			changes.focus();
			changes.blur();
		});
		await flush();
		resizeTitlebar(500);
		resizeTitlebar(344);
		await flush();
		const handedOff =
		{
			hidden: screen.getByTestId("hidden").textContent,
			stops: stops(titlebar),
		};
		nextFrame();

		expect(
			{
				handedOff,
				nextFrame: stops(titlebar),
			},
		).toStrictEqual(
			{
				handedOff:
				{
					hidden: "1",
					stops: ["Files"],
				},
				// watchHidden's frame re-elects the first item: focus left the toolbar, so firstUntilFocused holds again.
				nextFrame: [TITLE_NAME],
			},
		);
	});
});

describe("SessionTitlebar toolbar geometry (upstream Toolbar dividers and tokens)", () =>
{
	const PADDED = ["flex", "items-center", "gap-1", "px-[var(--cds-toolbar-pad-inline,0px)]"];
	const INSIDE = [
		"relative",
		"pb-[calc(var(--cds-toolbar-pad-block,0.25rem)_+_var(--cds-toolbar-strip,0px))]",
		"after:pointer-events-none",
		"after:absolute",
		"after:inset-x-0",
		"after:bottom-0",
		"after:border-b-[length:var(--cds-toolbar-line,0px)]",
		"after:border-[color:var(--color-border-line)]",
	];
	const LOOK = [
		"min-h-[min(var(--cds-h-control,0px)_+_2_*_var(--cds-toolbar-pad-block,0.25rem),var(--cds-toolbar-line,0px)_*_1000)]",
		"border-[color:var(--color-border-line)]",
		"border-b-[length:var(--cds-toolbar-line,0px)]",
		"pb-[calc(var(--cds-toolbar-pad-block,0.25rem)_-_var(--cds-toolbar-line,0px))]",
	];

	// The sticky header's end clearance, which the trail takes under panels.
	const TRAIL_END = "pe-[var(--session-header-end,0px)]";

	function has(element: Element, names: readonly string[])
	{
		return names.filter((name) => element.classList.contains(name));
	}

	function trailOf(titlebar: Element): Element
	{
		const trail = titlebar.querySelector("[data-titlebar-trail]");
		if (trail === null) throw new Error("no titlebar trail");
		return trail;
	}

	it("draws the inside divider with padded geometry under panels, without a fixed height", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail);

		expect(
			{
				padded: has(titlebar, PADDED),
				top: has(titlebar, ["pt-[var(--cds-toolbar-pad-block,0.25rem)]"]),
				inside: has(titlebar, INSIDE),
				look: has(titlebar, LOOK),
				flush: titlebar.getAttribute("data-flush"),
				fixedHeight: titlebar.classList.contains("h-8"),
				trailEnd: has(trailOf(titlebar), [TRAIL_END]),
			},
		).toStrictEqual(
			{
				padded: PADDED,
				top: ["pt-[var(--cds-toolbar-pad-block,0.25rem)]"],
				inside: INSIDE,
				look: [],
				flush: null,
				fixedHeight: false,
				trailEnd: [TRAIL_END],
			},
		);
	});

	it("uses the flush look divider without panels", async () =>
	{
		const titlebar = await renderTitlebar(
			baseDetail,
			{
				fizzyLake: ["color", "type"],
			},
		);

		expect(
			{
				padInline: titlebar.classList.contains("px-[var(--cds-toolbar-pad-inline,0px)]"),
				inside: has(titlebar, INSIDE.slice(1)),
				look: has(titlebar, LOOK),
				flush: titlebar.getAttribute("data-flush"),
				fixedHeight: titlebar.classList.contains("h-8"),
				trailEnd: has(trailOf(titlebar), [TRAIL_END]),
			},
		).toStrictEqual(
			{
				padInline: false,
				inside: [],
				look: LOOK,
				flush: "",
				fixedHeight: false,
				trailEnd: [],
			},
		);
	});

	it("gives the row's lead and trail upstream's min-h-control", async () =>
	{
		const titlebar = await renderTitlebar(
			baseDetail,
			{
				withSlots: true,
			},
		);

		expect(
			[...titlebar.children].map((child) => child.classList.contains("min-h-[var(--cds-h-control)]")),
		).toStrictEqual([true, true]);
	});
});
