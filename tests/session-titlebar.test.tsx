// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {readFileSync} from "node:fs";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {type ReactNode, useState} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {SessionTitlebar} from "../src/components/session-titlebar";
import {confirmSessionName, sessionTitlePending} from "../src/lib/session-stand-in-title";
import {ToastProvider} from "../src/components/toast";
import
{
	sessionLiftedHeaderClass,
	sessionStickyHeaderClass,
	TITLEBAR_ICON_BUTTON_CLASS,
} from "../src/components/titlebar-classes";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {SettingsProvider} from "../src/components/settings-provider";
import {SessionPaneControls} from "../src/components/session-pane-controls";
import {FIZZY_LAKE_PARTS, FizzyLakeContext, type FizzyLakePart} from "../src/lib/fizzy-lake";
import {topLeftClearance} from "../src/lib/top-left-clearance";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import {sessionOpenInQueryOptions, type SessionDetailData} from "../src/lib/api/sessions";
import type {RemoteControl} from "../src/lib/session-environment";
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

/** The path the last {@link renderTitlebar}'s router is at. */
let currentPathname: () => string;

/** Sets the Remote Control state the last {@link renderTitlebar}'s session reports. */
let reportRemoteControl: (remoteControl: RemoteControl) => void;

async function renderTitlebar(
	data: SessionDetailData,
	slots:
	{
		withSlots?: boolean;
		paneToggles?: ReactNode;
		fizzyLake?: readonly FizzyLakePart[];
		titlePending?: boolean;
		/** The host of the session's live pane; none without it. */
		paneHost?: "herdr" | "headless";
		githubUrl?: string;
		remoteControl?: RemoteControl;
		canToggleRemoteControl?: boolean;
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
				slots.paneHost === undefined
					? []
					: [
							{
								host: slots.paneHost,
								paneId: `${slots.paneHost}:${SESSION_ID}`,
								terminalId: `${slots.paneHost}:${SESSION_ID}`,
								workspaceId: slots.paneHost,
								tabId: `${slots.paneHost}:${SESSION_ID}`,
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
						],
			writesEnabled: false,
		},
	);
	queryClient.setQueryData(
		sessionOpenInQueryOptions(SESSION_ID).queryKey,
		{
			cwd: data.cwd,
			bridgeSessionId: null,
			remoteControl: slots.remoteControl ?? null,
			remoteHistory: null,
			githubUrl: slots.githubUrl ?? null,
		},
	);
	reportRemoteControl = (remoteControl) =>
	{
		queryClient.setQueryData(sessionOpenInQueryOptions(SESSION_ID).queryKey, (openIn) =>
			openIn === undefined
				? undefined
				:
					{
						...openIn,
						remoteControl,
					},
		);
	};
	const content: ReactNode = (
		<SessionTitlebar
			sessionId={SESSION_ID}
			data={data}
			isActive={false}
			canToggleRemoteControl={slots.canToggleRemoteControl ?? false}
			{...(slots.withSlots
				?
					{
						paneToggles: (
							<>
								<button type="button" aria-label="Activity panel">
									A
								</button>
								<button type="button" aria-label="Side panel">
									S
								</button>
							</>
						),
					}
				: {})}
			{...(slots.paneToggles === undefined
				? {}
				:
					{
						paneToggles: slots.paneToggles,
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
	currentPathname = () => router.state.location.pathname;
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
	__unreadStoreTesting.reset();
	__unreadStoreTesting.setPersist(async () => Promise.resolve());
});

afterEach(() =>
{
	cleanup();
	uninstallRowModel();
	Reflect.deleteProperty(navigator, "clipboard");
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	__unreadStoreTesting.reset();
});

describe("SessionTitlebar layout", () =>
{
	it("gives the trail upstream's class tokens, code-clear-of-overlay moving its end in by a pane overlay's reserve", async () =>
	{
		// Upstream shared-62 trail class (titlebar-trailing-buttons-2026-12-19-live.txt), in its order.
		const UPSTREAM_TRAIL_TOKENS = [
			"relative",
			"z-[1]",
			"epitaxy-titlebar-end",
			"ms-auto",
			"flex",
			"shrink-0",
			"items-center",
			"gap-1",
			"ps-[24px]",
			"code-clear-of-overlay",
			"@max-[12rem]/lifted-start-row:ps-0",
			"draggable-none",
		];
		const titlebar = await renderTitlebar(
			fullDetail,
			{
				withSlots: true,
			},
		);

		const tokens = titlebar.querySelector("[data-titlebar-trail]")?.className.split(" ") ?? [];

		expect(
			{
				upstream: UPSTREAM_TRAIL_TOKENS.filter((token) => tokens.includes(token)),
				legacy: tokens.filter(
					(token) => token.includes("data-pane-overlay") || token === "ml-auto" || token === "pl-6",
				),
			},
		).toStrictEqual(
			{
				upstream: UPSTREAM_TRAIL_TOKENS,
				legacy: [],
			},
		);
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
					"Local · avalonlogs",
					"Parent session",
					`${TITLE}, rename session`,
					`More options for ${TITLE}`,
					`Forked from ${FORKED_FROM_ID.slice(0, 8)}`,
				],
				pills: [
					"model:Haiku 4.5",
					"entrypoint:sdk-ts",
					"kind:background",
					"agent:code-reviewer",
					"team:platform",
					`forked-from:Forked from ${FORKED_FROM_ID.slice(0, 8)}`,
				],
				trail: ["Activity panel", "Side panel"],
				trailChildren: ["Activity panel", "Side panel"],
				trailFollowsLead: true,
			},
		);
	});

	it("names where the session runs before the title, with the name as its tooltip", async () =>
	{
		const cases: Array<[SessionDetailData, Parameters<typeof renderTitlebar>[1]]> = [
			[baseDetail, {}],
			[
				baseDetail,
				{
					paneHost: "herdr",
				},
			],
			[
				{
					...baseDetail,
					cwd: `${PROJECT_PATH}/.claude/worktrees/topic`,
				},
				{},
			],
			[
				{
					...baseDetail,
					projectPath: null,
					cwd: null,
				},
				{},
			],
			[
				baseDetail,
				{
					titlePending: true,
				},
			],
		];
		const read = [];
		for (const [data, slots] of cases)
		{
			const titlebar = await renderTitlebar(data, slots);
			const glyph = titlebar.querySelector("[data-origin-box]")?.firstElementChild ?? null;
			const title = titlebar.querySelector("h2");
			if (glyph === null || title === null) throw new Error("titlebar icon or title missing");
			read.push(
				{
					name: glyph.getAttribute("aria-label"),
					tooltip: hoverTooltip(glyph)?.textContent,
					beforeTitle: Boolean(glyph.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING),
					slot: glyph.closest("[data-origin-box]")?.className,
				},
			);
			cleanup();
		}

		const named = (name: string) => (
		{
			name,
			tooltip: name,
			beforeTitle: true,
			slot: "flex size-[var(--cds-h-control)] shrink-0 items-center justify-center me-1.5",
		});
		expect(read).toStrictEqual([
			named("Local · avalonlogs"),
			named("herdr · avalonlogs"),
			named("Local · avalonlogs"),
			named("Local"),
			named("Local · avalonlogs"),
		]);
	});

	it("opens the folder, repository, branch and terminal menu from the icon by click and by right-click, one action a row", async () =>
	{
		const worktreeDetail: SessionDetailData =
		{
			...baseDetail,
			cwd: `${PROJECT_PATH}/.claude/worktrees/topic`,
		};
		const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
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
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		const rows = () =>
			screen
				.queryAllByRole("menuitem")
				.map((row) => [
					row.querySelector("[data-menu-item-title]")?.textContent,
					row.querySelector("[data-menu-hint]")?.textContent,
				]);
		const icon = () => screen.getByTestId("session-origin-gutter");
		const openMenu = async (how: "click" | "contextMenu") =>
		{
			fireEvent[how](icon());
			await flush();
			return rows();
		};

		await renderTitlebar(fullDetail);
		const fromPullRequest = await openMenu("click");
		cleanup();
		await renderTitlebar(
			worktreeDetail,
			{
				paneHost: "headless",
			},
		);
		const withoutHerdr = await openMenu("click");
		cleanup();

		await renderTitlebar(
			worktreeDetail,
			{
				paneHost: "herdr",
				githubUrl: "https://github.com/alice/avalonlogs",
			},
		);
		const withHerdr = await openMenu("contextMenu");
		const picks = [];
		for (let index = 0; index < withHerdr.length; index++)
		{
			if (index > 0) await openMenu("click");
			const row = screen.getAllByRole("menuitem")[index];
			if (row === undefined) throw new Error("menu row missing");
			const tip = hoverTooltip(row.parentElement!);
			const tooltip = [...(tip?.firstElementChild?.children ?? [])].map((line) => line.textContent);
			fetchMock.mockClear();
			writeText.mockClear();
			open.mockClear();
			fireEvent.click(row);
			await flush();
			picks.push(
				{
					tooltip,
					requests: fetchMock.mock.calls.map(([url, init]) => [url, init?.body]),
					copied: writeText.mock.calls,
					opened: open.mock.calls,
					pathname: currentPathname(),
					menuOpen: screen.queryByRole("menu") !== null,
				},
			);
		}

		const picked =
		{
			requests: [],
			copied: [],
			opened: [],
			pathname: `/session/${SESSION_ID}`,
			menuOpen: false,
		};
		expect(
			{
				fromPullRequest,
				withoutHerdr,
				withHerdr,
				picks,
			},
		).toStrictEqual(
			{
				fromPullRequest: [
					["avalonlogs", "Folder"],
					["alice/avalonlogs", "Repository"],
					["alice/sync-upstream", "Branch"],
				],
				withoutHerdr: [
					["avalonlogs", "Folder"],
					["topic", "Worktree"],
					["alice/sync-upstream", "Branch"],
				],
				withHerdr: [
					["avalonlogs", "Folder"],
					["topic", "Worktree"],
					["alice/avalonlogs", "Repository"],
					["alice/sync-upstream", "Branch"],
					["Open in terminal pane", undefined],
				],
				picks: [
					{
						...picked,
						tooltip: ["Copy path", PROJECT_PATH],
						copied: [[PROJECT_PATH]],
					},
					{
						...picked,
						tooltip: ["Open in Finder", `${PROJECT_PATH}/.claude/worktrees/topic`],
						requests: [
							[
								"/api/open-in-finder",
								JSON.stringify(
									{
										sessionId: SESSION_ID,
									},
								),
							],
						],
					},
					{
						...picked,
						tooltip: ["Open repository on GitHub", "alice/avalonlogs"],
						opened: [["https://github.com/alice/avalonlogs", "_blank", "noopener,noreferrer"]],
					},
					{
						...picked,
						tooltip: ["Copy branch name", "alice/sync-upstream"],
						copied: [["alice/sync-upstream"]],
					},
					{
						...picked,
						tooltip: [],
						pathname: `/terminals/${SESSION_ID}`,
					},
				],
			},
		);
	});

	it("shows Remote Control on the icon while it is on, and switches it from the menu's last group", async () =>
	{
		const url = "https://claude.ai/code/session_test";
		const on: RemoteControl =
		{
			state: "on",
			url,
		};
		const off: RemoteControl =
		{
			state: "off",
			url: null,
		};
		const icon = () => screen.getByTestId("session-origin-gutter");
		const read = () =>
		{
			const toggle = screen.queryByRole("menuitemcheckbox");
			const button = icon();
			return {
				name: button.getAttribute("aria-label"),
				pressed: button.getAttribute("aria-pressed"),
				accent: ["bg-upstream-accent-pressed", "text-upstream-accent"].map((token) =>
					button.classList.contains(token),
				),
				group: [
					...(screen
						.queryByRole("menu")
						?.querySelectorAll(
							'[role="separator"], [role="separator"] ~ [role^="menuitem"], [role="separator"] ~ * [role^="menuitem"]',
						) ?? []),
				].map((row) =>
					row.getAttribute("role") === "separator"
						? "---"
						: row.querySelector("[data-menu-item-title]")?.textContent,
				),
				toggle:
					toggle === null
						? null
						:
							{
								checked: toggle.getAttribute("aria-checked"),
								disabled: toggle.getAttribute("aria-disabled") === "true",
							},
			};
		};
		const openWith = async (remoteControl: RemoteControl | undefined, canToggleRemoteControl: boolean) =>
		{
			cleanup();
			await renderTitlebar(
				baseDetail,
				{
					canToggleRemoteControl,
					...(remoteControl === undefined
						? {}
						:
							{
								remoteControl,
							}),
				},
			);
			fireEvent.click(icon());
			await flush();
			return read();
		};
		const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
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
		const open = vi.spyOn(window, "open").mockReturnValue(null);

		const unknown = await openWith(undefined, true);
		const locked = await openWith(off, false);
		await openWith(on, true);
		fireEvent.click(screen.getByText("Open in claude.ai"));
		await flush();
		const whileOn = await openWith(on, true);
		fireEvent.click(screen.getByText("Copy link"));
		await flush();
		const whileOff = await openWith(off, true);
		fetchMock.mockClear();
		fireEvent.click(screen.getByRole("menuitemcheckbox"));
		await flush();
		fireEvent.click(screen.getByRole("menuitemcheckbox"));
		await flush();
		const connecting = read();
		act(() =>
		{
			reportRemoteControl(on);
		});
		await flush();
		const connected = read();

		const offIcon =
		{
			name: "Local · avalonlogs",
			pressed: null,
			accent: [false, false],
		};
		const shownOn =
		{
			name: "Local · Remote Control · avalonlogs",
			pressed: "true",
			accent: [true, true],
			group: ["---", "Remote Control", "Open in claude.ai", "Copy link"],
			toggle:
			{
				checked: "true",
				disabled: false,
			},
		};
		expect(
			{
				unknown,
				locked,
				whileOn,
				whileOff,
				connecting,
				connected,
				requests: fetchMock.mock.calls.map(([input, init]) => [input, init?.body]),
				opened: open.mock.calls,
				copied: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				unknown:
				{
					...offIcon,
					group: [],
					toggle: null,
				},
				locked:
				{
					...offIcon,
					group: ["---", "Remote Control"],
					toggle:
					{
						checked: "false",
						disabled: true,
					},
				},
				whileOn: shownOn,
				whileOff:
				{
					...offIcon,
					group: ["---", "Remote Control"],
					toggle:
					{
						checked: "false",
						disabled: false,
					},
				},
				connecting:
				{
					...offIcon,
					group: ["---", "Remote Control"],
					toggle:
					{
						checked: "true",
						disabled: true,
					},
				},
				connected: shownOn,
				requests: [
					[
						"/api/herdr/remote-control",
						JSON.stringify(
							{
								sessionId: SESSION_ID,
								on: true,
							},
						),
					],
				],
				opened: [[url, "_blank", "noopener,noreferrer"]],
				copied: [[url]],
			},
		);
	});

	it("keeps a plain environment icon, with no menu, when no folder, repository or branch is known", async () =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				projectPath: null,
				cwd: null,
				gitBranch: null,
			},
		);
		const glyph = titlebar.querySelector("[data-origin-box]")?.firstElementChild;

		expect(
			{
				role: glyph?.getAttribute("role"),
				name: glyph?.getAttribute("aria-label"),
				button: screen.queryByTestId("session-origin-gutter"),
			},
		).toStrictEqual(
			{
				role: "img",
				name: "Local",
				button: null,
			},
		);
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
				lead: ["Local · avalonlogs", `${TITLE}, rename session`, `More options for ${TITLE}`],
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
	it("keeps the borderless sticky header", async () =>
	{
		await renderTitlebar(baseDetail);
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
				// Upstream's title is cds `font-normal font-control`: the regular control weight, not font-medium.
				titleType: ["text-body", "font-control-regular", "font-medium"].map((name) =>
					title.classList.contains(name),
				),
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
					"[data-tiles-viewport] [data-session-tile] [data-transcript-sticky-header]",
				),
			},
		).toStrictEqual(
			{
				titleType: [true, true, false],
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
					background: "transparent",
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

	it("sizes the title and chevron as upstream's flush 28px controls, the title padded and bled by 5px so its fill clears the environment icon", async () =>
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
				title: ["-mx-[5px]", "h-[var(--cds-h-control)]", "rounded-r6", "px-[5px]"],
				chevron: ["size-7", "rounded-r6", "text-primary"],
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
					"cc-lined-title-group flex items-center gap-1.5 min-w-[66px] group-data-[pills-compact]/lead:min-w-[42px]",
				groupHoldsChevron: true,
				leadIsGroup: true,
			},
		);

		// Upstream `Y$` → `Wi`: the button itself is the title ContextMenu's trigger and carries `data-title-menu-trigger`.
		act(() =>
		{
			title.focus();
		});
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
		const button = screen.getByRole(
			"button",
			{
				name: `${TITLE}, rename session`,
			},
		);
		const atRest =
		{
			wrapper: button.parentElement?.tagName,
			wrapperClass: button.parentElement?.className,
			titleClass: button.className,
		};
		fireEvent.click(button);
		await flush();
		const input = screen.getByRole("combobox");

		expect(
			{
				atRest,
				editing:
				{
					wrapper: input.parentElement?.tagName,
					wrapperClass: input.parentElement?.className,
					inputClass: input.className,
				},
				heading: screen.queryByRole(
					"heading",
					{
						level: 2,
					},
				),
				inGroup: input.closest(".cc-lined-title-group") !== null,
				menuTrigger: document.querySelector("[data-title-menu-trigger]"),
			},
		).toStrictEqual(
			{
				atRest:
				{
					wrapper: "H2",
					wrapperClass: "flex min-w-[32px] items-center group-data-[pills-compact]/lead:min-w-[8px]",
					titleClass:
						"-mx-[5px] h-[var(--cds-h-control)] min-w-0 cursor-text truncate rounded-r6 border-0 bg-transparent px-[5px] text-left text-body font-control-regular text-primary select-none hover:bg-fill-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus",
				},
				// The wrapper shrinks to its content, so the input sizes itself to the title.
				editing:
				{
					wrapper: "SPAN",
					wrapperClass: "flex min-w-[32px] items-center group-data-[pills-compact]/lead:min-w-[8px]",
					inputClass:
						"hide-focus-ring min-w-0 w-full flex-1 border-none bg-transparent p-0 text-primary outline-none [font:inherit] [field-sizing:content]",
				},
				heading: null,
				inGroup: true,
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

		expect(screen.getByRole<HTMLInputElement>("combobox").value).toBe("");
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
					'<span data-slot="title-preview" data-pane-title="" class="truncate text-body font-control-regular text-primary select-none">Untitled</span>',
				headingName: null,
				headingClass: "flex min-w-[32px] items-center group-data-[pills-compact]/lead:min-w-[8px]",
				rename: null,
				chevron: null,
			},
		);
	});

	it("names a session in a confirmation by its title or folder stand-in, never Untitled", () =>
	{
		expect([
			confirmSessionName(
				{
					title: "Fix login",
				},
			),
			confirmSessionName(
				{
					title: "example-repo",
					titleIsStandIn: true,
				},
			),
			confirmSessionName(
				{
					title: "Untitled",
					titleIsStandIn: true,
				},
			),
			confirmSessionName(
				{
					title: "   ",
				},
			),
		]).toStrictEqual(["Fix login", "example-repo", null, null]);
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

	it("leads with the environment icon's 28px slot, landing the title text at x=75 and its fill clear of the icon at 390", async () =>
	{
		const titlebar = await renderTitlebar(baseDetail);
		const slot = titlebar.querySelector("[data-titlebar-lead]")?.firstElementChild;
		const icon = slot?.querySelector("svg");
		const title = screen.getByRole(
			"button",
			{
				name: `${TITLE}, rename session`,
			},
		);
		const rowStart = topLeftClearance("phone")?.start ?? 0;
		const controlHeight = 28;
		const slotGap = slot?.classList.contains("me-1.5") ? 6 : 0;
		const buttonX = rowStart + controlHeight + slotGap + (title.classList.contains("-mx-[5px]") ? -5 : 0);

		expect(
			{
				slot:
				{
					tag: slot?.tagName,
					originBox: slot?.getAttribute("data-origin-box"),
					className: slot?.className,
				},
				icon:
				{
					className: icon?.getAttribute("class"),
					fontSize: icon?.style.fontSize,
				},
				rowStart,
				buttonX,
				textX: buttonX + (title.classList.contains("px-[5px]") ? 5 : 0),
			},
		).toStrictEqual(
			{
				slot:
				{
					tag: "SPAN",
					originBox: "",
					className: "flex size-[var(--cds-h-control)] shrink-0 items-center justify-center me-1.5",
				},
				icon:
				{
					className: "lucide lucide-laptop",
					fontSize: "calc(1.25rem * var(--cds-rem-scale, 1))",
				},
				rowStart: 41,
				buttonX: 70,
				textX: 75,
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

describe("SessionTitlebar trail (nothing folds, upstream bcb2865eb1)", () =>
{
	it("keeps Activity panel and Side panel at every width while only the pills compact", async () =>
	{
		const titlebar = await renderTitlebar(
			baseDetail,
			{
				withSlots: true,
			},
		);
		const trail = titlebar.querySelector("[data-titlebar-trail]");
		if (trail === null) throw new Error("titlebar trail missing");
		const at = (width: number) =>
		{
			resizeTitlebar(width);
			return {
				compact: titlebar.querySelector("[data-titlebar-lead]")?.hasAttribute("data-pills-compact"),
				trail: controlsIn(trail),
			};
		};

		expect([at(1200), at(300), at(100)]).toStrictEqual([
			{
				compact: false,
				trail: ["Activity panel", "Side panel"],
			},
			{
				compact: true,
				trail: ["Activity panel", "Side panel"],
			},
			{
				compact: true,
				trail: ["Activity panel", "Side panel"],
			},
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
			"stacks:[--btn-squish-paint:box-shadow_60ms_cubic-bezier(0.165,0.84,0.44,1)]",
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

	it("ends the trail with Activity panel then Side panel, upstream bcb2865eb1's set, drawn as 20px md cds Icons", () =>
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
						<div data-testid="trail">
							<SessionPaneControls facts={{}} railAvailable />
						</div>
					</TileHost>
				</SettingsProvider>,
			);
			const trail = screen.getByTestId("trail");
			const toggle = screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			);
			const glyphs = ["Activity panel", "Side panel"].map((name) =>
			{
				const svg = within(trail)
					.getByRole(
						"button",
						{
							name,
						},
					)
					.querySelector("svg");
				return [name, svg?.getAttribute("data-cds"), svg?.style.fontSize, svg?.getAttribute("stroke-width")];
			});
			const closed =
			{
				buttons: within(trail)
					.getAllByRole("button")
					.map((button) => button.getAttribute("aria-label")),
				toggle: [
					toggle.getAttribute("aria-expanded"),
					toggle.getAttribute("data-testid"),
					toggle.hasAttribute("data-side-panel-toggle"),
					toggle.parentElement?.className,
				],
			};
			fireEvent.click(toggle);
			const launcher = screen.getByRole(
				"list",
				{
					name: "Open in the side panel",
				},
			);

			expect(
				{
					glyphs,
					closed,
					open:
					{
						// The open toggle moves out of the trail into the side panel's own titlebar.
						trail: within(trail)
							.getAllByRole("button")
							.map((button) => button.getAttribute("aria-label")),
						expanded: screen
							.getByRole(
								"button",
								{
									name: "Side panel",
								},
							)
							.getAttribute("aria-expanded"),
					},
					rows: within(launcher)
						.getAllByRole("button")
						.map((row) => row.textContent),
				},
			).toStrictEqual(
				{
					glyphs: [
						["Activity panel", "Icon", "calc(1.25rem * var(--cds-rem-scale, 1))", "1.5"],
						["Side panel", "Icon", "calc(1.25rem * var(--cds-rem-scale, 1))", "1.5"],
					],
					closed:
					{
						buttons: ["Activity panel", "Side panel"],
						toggle: ["false", "side-panel-toggle", true, "flex shrink-0 gap-1"],
					},
					open:
					{
						trail: ["Activity panel"],
						expanded: "true",
					},
					rows: ["ChangesCtrl+Shift+D", "FilesCtrl+Shift+F"],
				},
			);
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
	const ORIGIN_NAME = "Local · avalonlogs";

	function trailSlots()
	{
		return {
			paneToggles: (
				<>
					<button type="button" aria-label="Activity panel" />
					<div className="flex shrink-0 gap-1">
						<button type="button" aria-label="Side panel" />
					</div>
				</>
			),
		};
	}

	function stops(container: Element): string[]
	{
		return [...container.querySelectorAll('[tabindex="0"]')].map(accessibleName);
	}

	it("names the whole row the Session tools toolbar holding the title, chevron, Activity panel and Side panel", async () =>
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
				focusRing: toolbar.classList.contains("cds-rest-ring"),
			},
		).toStrictEqual(
			{
				same: true,
				cds: "Toolbar",
				rootTabIndex: null,
				controls: [ORIGIN_NAME, TITLE_NAME, CHEVRON_NAME, "Activity panel", "Side panel"],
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

	it("is one tab stop, the environment icon (firstUntilFocused), with every other item at -1", async () =>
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
				sidePanel: screen
					.getByRole(
						"button",
						{
							name: "Side panel",
						},
					)
					.getAttribute("tabindex"),
			},
		).toStrictEqual(
			{
				stops: [ORIGIN_NAME],
				chevron: "-1",
				sidePanel: "-1",
			},
		);
	});

	it("keeps the environment icon as the stop before the Parent session link on a subagent transcript", async () =>
	{
		const titlebar = await renderTitlebar(
			{
				...baseDetail,
				parentSessionId: PARENT_ID,
			},
			trailSlots(),
		);

		expect(stops(titlebar)).toStrictEqual([ORIGIN_NAME]);
	});

	it("marks a headless session with a Headless pill before its title", async () =>
	{
		const titlebar = await renderTitlebar(
			baseDetail,
			{
				paneHost: "headless",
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
				afterEnd: "Side panel",
				afterHome: ORIGIN_NAME,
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
		const input = screen.getByRole("combobox");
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

	it("hands the stop on when the stop's button unmounts, then the next frame re-elects the environment icon", async () =>
	{
		function VanishProbe()
		{
			const [shown, setShown] = useState(true);
			return (
				<>
					{shown && <button type="button" aria-label="Activity panel" />}
					<button
						type="button"
						aria-label="Side panel"
						onClick={() =>
						{
							setShown(false);
						}}
					/>
				</>
			);
		}
		const titlebar = await renderTitlebar(
			baseDetail,
			{
				paneToggles: <VanishProbe />,
			},
		);
		const rail = screen.getByRole(
			"button",
			{
				name: "Activity panel",
			},
		);
		act(() =>
		{
			rail.focus();
			rail.blur();
		});
		await flush();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await flush();
		const handedOff = stops(titlebar);
		resizeTitlebar(600);
		nextFrame();

		expect(
			{
				handedOff,
				nextFrame: stops(titlebar),
			},
		).toStrictEqual(
			{
				handedOff: ["Side panel"],
				// The next resize frame (watchHidden) re-elects the first item: focus left the toolbar, so firstUntilFocused holds again.
				nextFrame: [ORIGIN_NAME],
			},
		);
	});
});

describe("SessionTitlebar toolbar geometry (upstream Toolbar dividers and tokens)", () =>
{
	const PANELS = ["cds-toolbar", "cds-toolbar-row", "cds-rest-ring", "cds-toolbar-line"];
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
				panels: has(titlebar, PANELS),
				look: has(titlebar, LOOK),
				divider: titlebar.getAttribute("data-cds-divider"),
				tabsOnLine: titlebar.getAttribute("data-cds-tabs-on-line"),
				flush: titlebar.getAttribute("data-flush"),
				fixedHeight: titlebar.classList.contains("h-8"),
				trailEnd: has(trailOf(titlebar), [TRAIL_END]),
			},
		).toStrictEqual(
			{
				panels: PANELS,
				look: [],
				divider: "",
				tabsOnLine: "",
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
				panels: has(titlebar, PANELS),
				look: has(titlebar, LOOK),
				divider: titlebar.getAttribute("data-cds-divider"),
				flush: titlebar.getAttribute("data-flush"),
				fixedHeight: titlebar.classList.contains("h-8"),
				trailEnd: has(trailOf(titlebar), [TRAIL_END]),
			},
		).toStrictEqual(
			{
				panels: ["cds-rest-ring"],
				look: LOOK,
				divider: null,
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
