// @vitest-environment jsdom

import {lazy, type ReactNode} from "react";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	createBrowserHistory,
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {RAIL_ROW_ACTION_CLASS} from "../src/components/session-rail/rail-row";
import {railSectionAccessibility} from "../src/components/session-rail/rail-section-accessibility";
import {SessionRail, type RailCard} from "../src/components/session-rail/session-rail";
import {SessionRailSlot} from "../src/components/session-rail/session-rail-slot";
import {railFit, railFits} from "../src/components/session-rail/rail-fit";
import
{
	SessionRailFitContext,
	useSessionRailDocked,
	useSessionRailFitState,
} from "../src/components/session-rail/use-session-rail-docked";
import {useStopResponse} from "../src/hooks/use-stop-response";
import {SettingsProvider} from "../src/components/settings-provider";
import {SessionPage} from "../src/components/session-page";
import {SessionPaneControls} from "../src/components/session-pane-controls";
import {ToastProvider} from "../src/components/toast";
import
{
	defaultPaneLayout,
	expandPane,
	openPane,
	type PaneKind,
	type PaneLayoutState,
	savePaneLayout,
} from "../src/lib/pane-layout";
import {trackHardLoadLocation} from "../src/lib/hard-load-location";
import {PHONE_SCREENS_QUERY, PHONE_SHEET_QUERY} from "../src/lib/use-phone-sheet";
import
{
	RAIL_SECTIONS_STORAGE_KEY,
	railFirstCardKey,
	readRailBandHeights,
	readRailSectionsState,
	recordRailFirstCardHeight,
	readSessionRailShown,
	requestRailContextCard,
	setSessionRailShown,
} from "../src/lib/session-rail-store";
import {installLocalStorage} from "./fake-storage";

// session-chat pulls in HMR-persisted module state that jsdom cannot evaluate; a pending session never renders it.
vi.mock("../src/components/session-chat", () => (
{
	SessionChat: () => null,
}));

class FakeObserver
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
	takeRecords()
	{
		return [];
	}
}

const unregisters: Array<() => void> = [];

/** Upstream's `uw`: the docked column, shared by the loaded rail and the loading frame. */
const DOCKED_COLUMN_CLASS =
	"absolute top-0 -bottom-[var(--tiles-padding,0px)] md:-bottom-[calc(var(--tiles-padding,0px)-var(--spacing)*0.75)] flex w-[var(--session-rail-w,17.5rem)] flex-col end-[var(--session-rail-end)] border-s border-seam bg-surface-2 [&>*]:w-full";

/** The loading frame's chat shell: at least 320px wide, pinned to its outer edge, at every viewport width. */
const PENDING_CHAT_SHELL_CLASS = "absolute inset-y-0 w-full min-w-[320px] left-0";

/** The loading frame's tiles for a session saved with one narrow pane: chat 2 : pane 1. */
const SEATS_BESIDE_PANE = [
	["chat", "2 1 0px", "100px"],
	["links", "1 1 0px", "280px"],
];

/** Matches only the phone's media queries, until afterEach unstubs them. */
function stubPhoneViewport()
{
	vi.stubGlobal(
		"matchMedia",
		vi.fn((query: string) => (
		{
			matches: query === PHONE_SHEET_QUERY || query === PHONE_SCREENS_QUERY,
			media: query,
			onchange: null,
			addEventListener: () => undefined,
			removeEventListener: () => undefined,
			addListener: () => undefined,
			removeListener: () => undefined,
			dispatchEvent: () => false,
		})),
	);
}

/** Upstream's `uo` card, with local's explicit border color. */
const OVERLAY_CARD_CLASS =
	"flex min-h-0 flex-1 flex-col overflow-hidden rounded-card border border-border bg-surface-1 shadow-panel-md transition-opacity duration-200 ease-[cubic-bezier(0.165,0.84,0.44,1)] motion-reduce:transition-none starting:opacity-0";

function registerKinds(...kinds: PaneKind[]): void
{
	for (const kind of kinds)
	{
		unregisters.push(
			registerPane(
				kind,
				{
					title: kind,
					render: () => <p>{`${kind} pane body`}</p>,
				},
			),
		);
	}
}

async function settle()
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

beforeEach(() =>
{
	installLocalStorage();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: 1200,
				height: 800,
			},
		),
	);
});

afterEach(() =>
{
	for (const unregister of unregisters.splice(0)) unregister();
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function DockedProbe()
{
	return <output data-testid="docked">{String(useSessionRailDocked())}</output>;
}

function renderSession()
{
	return render(
		<SettingsProvider>
			<TileHost sessionId="rail-session">
				<SessionPaneControls facts={{}} railAvailable />
				<DockedProbe />
				<div data-session-scrollport="">
					<div data-session-footer="">
						<div className="chat-dock-column" />
					</div>
				</div>
				<SessionRailSlot render={() => <p>rail body</p>} />
			</TileHost>
		</SettingsProvider>,
	);
}

/** The titlebar's toggles, pressed or expanded; a pane's own Move, Expand and Close carry neither state. */
function trail(): Array<[string, string | null]>
{
	return screen
		.queryAllByRole("button")
		.filter((button) => button.hasAttribute("aria-pressed") || button.hasAttribute("data-side-panel-toggle"))
		.map((button) => [
			button.getAttribute("aria-label") ?? "",
			button.getAttribute("aria-pressed") ?? button.getAttribute("aria-expanded"),
		]);
}

describe("session rail toggle", () =>
{
	it("leads upstream's trail before Side panel, unpressed while hidden", () =>
	{
		registerKinds("changes", "files");
		renderSession();

		expect(trail()).toStrictEqual([
			["Activity panel", "false"],
			["Side panel", "false"],
		]);
	});

	it("shows the rail, persists the global flag, and hides it again", async () =>
	{
		renderSession();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();
		const shown =
		{
			trail: trail(),
			stored: readSessionRailShown(),
			docked: screen.getByTestId("docked").textContent,
			rail: (await screen.findByText("rail body")).tagName,
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();

		expect(
			{
				shown,
				hidden:
				{
					trail: trail(),
					stored: readSessionRailShown(),
					docked: screen.getByTestId("docked").textContent,
					rail: screen.queryByText("rail body"),
				},
			},
		).toStrictEqual(
			{
				shown:
				{
					trail: [
						["Activity panel", "true"],
						["Side panel", "false"],
					],
					stored: true,
					docked: "true",
					rail: "P",
				},
				hidden:
				{
					trail: [
						["Activity panel", "false"],
						["Side panel", "false"],
					],
					stored: false,
					docked: "false",
					rail: null,
				},
			},
		);
	});

	it("paints the pressed rail toggle ghost-selected with primary ink, not the accent blue", async () =>
	{
		renderSession();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();
		const rail = screen.getByRole(
			"button",
			{
				name: "Activity panel",
			},
		);

		expect(
			{
				pressed: rail.getAttribute("aria-pressed"),
				pressedPaint: rail.className.split(" ").filter((c) => c.startsWith("aria-pressed:")),
			},
		).toStrictEqual(
			{
				pressed: "true",
				pressedPaint: ["aria-pressed:bg-fill-ghost-selected", "aria-pressed:text-primary"],
			},
		);
	});

	it("lays out upstream's trail with no separator: the rail toggle, then the Side panel group", () =>
	{
		registerKinds("terminal", "changes", "files");
		render(
			<SettingsProvider>
				<TileHost sessionId="rail-session">
					<div data-titlebar-trail="">
						<SessionPaneControls facts={{}} railAvailable />
					</div>
				</TileHost>
			</SettingsProvider>,
		);
		const trailElement = document.querySelector("[data-titlebar-trail]");
		if (trailElement === null) throw new Error("trail missing");
		const children = [...trailElement.children].map((child) =>
		{
			const label = child.getAttribute("aria-label") ?? child.getAttribute("role");
			return label === null ? child.tagName : `${child.tagName}:${label}`;
		});
		const group = [...trailElement.children].find((child) => child.tagName === "DIV");

		expect(
			{
				children,
				groupClasses: group?.className,
				group: group === undefined ? [] : [...group.children].map((child) => child.getAttribute("aria-label")),
				separator: trailElement.querySelector("[role=separator]"),
			},
		).toStrictEqual(
			{
				children: ["BUTTON:Activity panel", "DIV"],
				groupClasses: "flex shrink-0 gap-1",
				group: ["Side panel"],
				separator: null,
			},
		);
	});

	it("is absent when the session supplies no rail", () =>
	{
		render(
			<SettingsProvider>
				<TileHost sessionId="rail-session">
					<SessionPaneControls facts={{}} />
				</TileHost>
			</SettingsProvider>,
		);

		expect(
			screen.queryByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		).toBeNull();
	});
});

describe("session rail on a phone", () =>
{
	beforeEach(stubPhoneViewport);

	it("keeps the toggle in the trail and opens the rail as an overlay card over the transcript", async () =>
	{
		// A 400px phone popup: the footer is stuck, its dock column 8px below its top at 612 (max scroll: 602).
		let dockColumnTop = 612;
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement)
		{
			return this.classList.contains("chat-dock-column")
				? DOMRect.fromRect(
						{
							y: dockColumnTop,
							width: 400,
							height: 700 - dockColumnTop,
						},
					)
				: DOMRect.fromRect(
						{
							width: 400,
							height: 700,
						},
					);
		});
		registerKinds("changes", "files");
		renderSession();
		const before = trail();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();
		const overlay = await screen.findByRole(
			"group",
			{
				name: "Session details",
			},
		);
		const shown =
		{
			trail: trail(),
			docked: screen.getByTestId("docked").textContent,
			body: within(overlay).getByText("rail body").tagName,
			className: overlay.className,
			card: overlay.firstElementChild?.className,
			bottom: [overlay.style.bottom],
		};
		dockColumnTop = 602;
		fireEvent.scroll(document.querySelector("[data-session-scrollport]")!);
		shown.bottom.push(overlay.style.bottom);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();

		expect(
			{
				before,
				shown,
				closed: screen.queryByRole(
					"group",
					{
						name: "Session details",
					},
				),
			},
		).toStrictEqual(
			{
				before: [
					["Activity panel", "false"],
					["Side panel", "false"],
				],
				shown:
				{
					trail: [
						["Activity panel", "true"],
						["Side panel", "false"],
					],
					docked: "false",
					body: "P",
					className:
						"absolute inset-y-0 end-[var(--titlebar-end-inset,0.5rem)] flex w-[var(--session-rail-w,17.5rem)] flex-col pt-3 pb-2 outline-none",
					card: OVERLAY_CARD_CLASS,
					// The card ends 8px above the dock column: 700 - 88 - 8 = 604 under 612, then 594 under 602.
					bottom: ["88px", "98px"],
				},
				closed: null,
			},
		);
	});
});

describe("session rail and side panes", () =>
{
	it("swaps out for an open pane and comes back when the pane closes", async () =>
	{
		registerKinds("changes");
		setSessionRailShown(true);
		renderSession();
		await screen.findByText("rail body");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await settle();
		const withPane =
		{
			trail: trail(),
			rail: screen.queryByText("rail body"),
			stored: readSessionRailShown(),
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await settle();

		expect(
			{
				withPane,
				closed: (await screen.findByText("rail body")).tagName,
			},
		).toStrictEqual(
			{
				withPane:
				{
					trail: [
						["Activity panel", "false"],
						["Side panel", "true"],
					],
					rail: null,
					stored: true,
				},
				closed: "P",
			},
		);
	});

	it("closes the open pane when shown from the titlebar", async () =>
	{
		registerKinds("changes");
		renderSession();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await settle();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();

		expect(
			{
				pane: screen.queryByRole(
					"region",
					{
						name: "Side panel",
					},
				),
				rail: (await screen.findByText("rail body")).tagName,
				trail: trail(),
			},
		).toStrictEqual(
			{
				pane: null,
				rail: "P",
				trail: [
					["Activity panel", "true"],
					["Side panel", "false"],
				],
			},
		);
	});
});

describe("session rail fit by chat-panel width", () =>
{
	let tileWidth = 600;
	// The tile ends at 800; the sticky footer (pt-2 above its dock column) is stuck to the scrollport bottom.
	let dockColumnTop = 688;
	const observers: Array<() => void> = [];

	beforeEach(() =>
	{
		tileWidth = 600;
		dockColumnTop = 688;
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				constructor(callback: ResizeObserverCallback)
				{
					observers.push(() =>
					{
						callback([], this);
					});
				}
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
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement)
		{
			if (this.classList.contains("chat-dock-column"))
				return DOMRect.fromRect(
					{
						y: dockColumnTop,
						width: 1200,
						height: 800 - dockColumnTop,
					},
				);
			return DOMRect.fromRect(
				{
					width: this.matches("[data-tile], [data-session-tile]") ? tileWidth : 1200,
					height: 800,
				},
			);
		});
	});

	afterEach(() =>
	{
		observers.splice(0);
	});

	function FitTile({children}: {children: ReactNode})
	{
		const fit = useSessionRailFitState();
		return (
			<SessionRailFitContext.Provider value={fit}>
				<div data-tile="" ref={fit.measureRef}>
					{children}
				</div>
			</SessionRailFitContext.Provider>
		);
	}

	function renderFitSession(rail: () => ReactNode = () => <p>rail body</p>)
	{
		return render(
			<SettingsProvider>
				<TileHost sessionId="rail-session">
					<FitTile>
						<SessionPaneControls facts={{}} railAvailable />
						<DockedProbe />
						<div data-session-scrollport="">
							<p>transcript</p>
							<div data-session-footer="">
								<div className="pt-2">
									<div className="chat-dock-column">
										<textarea aria-label="Prompt" />
									</div>
								</div>
							</div>
						</div>
						<SessionRailSlot sessionId="rail-session" render={rail} />
					</FitTile>
				</TileHost>
			</SettingsProvider>,
		);
	}

	function raisedOverlay(): HTMLElement
	{
		return screen.getByRole(
			"group",
			{
				name: "Session details",
			},
		);
	}

	async function raiseByKeyboard()
	{
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
			{
				detail: 0,
			},
		);
		await settle();
	}

	function resizeTile(width: number)
	{
		tileWidth = width;
		act(() =>
		{
			for (const fire of observers) fire();
		});
	}

	function toggleState()
	{
		const toggle = screen.getByRole(
			"button",
			{
				name: "Activity panel",
			},
		);
		return {
			label: toggle.getAttribute("aria-label"),
			pressed: toggle.getAttribute("aria-pressed"),
			expanded: toggle.getAttribute("aria-expanded"),
			controls: toggle.getAttribute("aria-controls"),
		};
	}

	it("thresholds the fit at upstream's 640px alone and 800px beside a pane", () =>
	{
		expect([610, 639, 640, 771, 799, 800].map((width) => railFit(width))).toStrictEqual([
			"none",
			"none",
			"alone",
			"alone",
			"alone",
			"beside-pane",
		]);
		expect([railFits("alone", false), railFits("alone", true), railFits("beside-pane", true)]).toStrictEqual([
			true,
			false,
			true,
		]);
	});

	it("shows upstream's delayed rail skeleton while the cards chunk loads, docked and raised", async () =>
	{
		const Pending = lazy(
			async () =>
				new Promise<
				{
					default: () => ReactNode;
				}>(() => {}),
		);
		const pending = () => <Pending />;
		const skeleton = (root: Element | null) =>
		{
			const status = root === null ? null : within(root as HTMLElement).queryByRole("status");
			return {
				status: status?.textContent ?? null,
				holds: [...(root?.querySelectorAll("[data-skeleton-group]") ?? [])].map((group) =>
					group.getAttribute("data-hold"),
				),
				reasons: [...(root?.querySelectorAll("[data-skeleton-group]") ?? [])].map((group) =>
					group.getAttribute("data-hold-reason"),
				),
			};
		};
		// Unlabelled until the delayed reveal's fade-in ends.
		const expected =
		{
			status: "",
			holds: ["delayed", "delayed"],
			reasons: [null, null],
		};
		setSessionRailShown(true);
		tileWidth = 1200;
		// The router's history, as the app tracks it; no Navigation API (jsdom, like Safari, has none).
		const history = createBrowserHistory();
		const loadedPath = window.location.pathname;
		trackHardLoadLocation(history);
		// The hard-loaded document's own location hands off from the route frame: shown at once.
		const first = renderFitSession(pending);
		await settle();
		const hardLoad = skeleton(document.querySelector("[data-epitaxy-rail-column]"));
		first.unmount();
		// An SPA navigation away and back to the hard-loaded location, with no render in between, still holds it back.
		history.push("/session/other-session");
		history.push(loadedPath);
		const {unmount} = renderFitSession(pending);
		await settle();
		const docked = skeleton(document.querySelector("[data-epitaxy-rail-column]"));
		unmount();
		setSessionRailShown(false);
		tileWidth = 600;
		renderFitSession(pending);
		await settle();
		await raiseByKeyboard();

		const raised = skeleton(raisedOverlay());
		history.destroy();

		expect(
			{
				hardLoad,
				docked,
				raised,
			},
		).toStrictEqual(
			{
				hardLoad:
				{
					status: "Loading session details",
					holds: ["none", "none"],
					reasons: ["handoff", "handoff"],
				},
				docked: expected,
				raised: expected,
			},
		);
	});

	it("sizes the docked skeleton's first card from the session's remembered height, never the raised overlay's", async () =>
	{
		recordRailFirstCardHeight("rail-session", railFirstCardKey(readRailSectionsState(), "rail-session"), 80);
		const Pending = lazy(
			async () =>
				new Promise<
				{
					default: () => ReactNode;
				}>(() => {}),
		);
		setSessionRailShown(true);
		tileWidth = 1200;
		const {unmount} = renderFitSession(() => <Pending />);
		await settle();
		const column = document.querySelector<HTMLElement>("[data-epitaxy-rail-column]");
		const docked =
		{
			style: column?.style.cssText,
			flat: column?.hasAttribute("data-session-rail-flat"),
			className: column?.className,
		};
		unmount();
		setSessionRailShown(false);
		tileWidth = 600;
		renderFitSession(() => <Pending />);
		await settle();
		await raiseByKeyboard();

		expect(
			{
				docked,
				raised: raisedOverlay().getAttribute("style"),
			},
		).toStrictEqual(
			{
				docked:
				{
					style: "--session-rail-first-card-h: 80px; --session-rail-first-card-rows: none;",
					flat: true,
					className: DOCKED_COLUMN_CLASS,
				},
				raised: "bottom: 112px;",
			},
		);
	});

	it("reserves the docked rail column while the session loads, with a silent skeleton shown at once, as upstream's route frame", async () =>
	{
		recordRailFirstCardHeight("rail-session", railFirstCardKey(readRailSectionsState(), "rail-session"), 120);
		setSessionRailShown(true);
		// A fetch that never resolves keeps the transcript, and every other session query, pending.
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Promise<Response>(() => {})),
		);
		/** The tiles in layout order, each with the flex and floor that size it. */
		const seats = () =>
			[...document.querySelectorAll<HTMLElement>("[data-pending-tile]")].map((seat) => [
				seat.dataset["pendingTile"],
				seat.style.flex,
				seat.style.minWidth,
			]);
		const pendingFrame = async (width: number) =>
		{
			tileWidth = width;
			const rootRoute = createRootRoute(
				{
					component: () => (
						<QueryClientProvider client={new QueryClient()}>
							<ToastProvider>
								<SessionPage sessionId="rail-session" />
							</ToastProvider>
						</QueryClientProvider>
					),
				},
			);
			const router = createRouter(
				{
					routeTree: rootRoute,
					history: createMemoryHistory(
						{
							initialEntries: ["/session/rail-session"],
						},
					),
				},
			);
			await router.load();
			const {unmount} = render(<RouterProvider router={router} />);
			await settle();
			const column = document.querySelector<HTMLElement>("[data-epitaxy-rail-column]");
			const frame =
			{
				seats: seats(),
				chatShell: document.querySelector('[data-pending-tile="chat"] > div')?.className,
				screens:
					document.querySelector<HTMLElement>('[data-pending-tile="chat"]')?.parentElement?.parentElement
						?.style.height,
				skeleton: screen.queryAllByTestId("session-skeleton").length,
				tileDocked: document.querySelector("[data-session-tile]")?.hasAttribute("data-session-rail-docked"),
				column:
					column === null
						? null
						:
							{
								style: column.style.cssText,
								className: column.className,
								statuses: within(column).queryAllByRole("status").length,
								groups: [...column.querySelectorAll("[data-skeleton-group]")].map((group) => [
									group.getAttribute("data-hold"),
									group.getAttribute("data-hold-reason"),
								]),
							},
			};
			unmount();
			return frame;
		};
		registerKinds("links");
		/** Whether the column shows while loading and once loaded, for a session saved with `layout`. */
		const columns = async (layout: PaneLayoutState, width: number) =>
		{
			savePaneLayout("rail-session", layout);
			const loading = await pendingFrame(width);
			const {unmount} = renderFitSession();
			await settle();
			const loaded = document.querySelector("[data-epitaxy-rail-column]") !== null;
			unmount();
			return {
				seats: loading.seats,
				loading: loading.column !== null,
				loaded,
			};
		};
		const withPane = openPane(defaultPaneLayout(), "links");

		/** A phone's loading frame beside a saved pane, with the shell that holds the chat's skeleton. */
		const pendingPhone = async () =>
		{
			stubPhoneViewport();
			savePaneLayout("rail-session", withPane);
			const {seats: tiles, chatShell, screens} = await pendingFrame(390);
			return {
				tiles,
				chatShell,
				screens,
			};
		};
		const pendingExpanded = async () =>
		{
			savePaneLayout("rail-session", expandPane(withPane, "links"));
			const {seats: tiles, skeleton, column} = await pendingFrame(1200);
			return {
				tiles,
				skeleton,
				column,
			};
		};

		expect(
			{
				wide: await pendingFrame(1200),
				narrow: await pendingFrame(600),
				paneUnder800: await columns(withPane, 799),
				paneAt800: await columns(withPane, 800),
				paneExpanded: await pendingExpanded(),
				phone: await pendingPhone(),
			},
		).toStrictEqual(
			{
				wide:
				{
					seats: [["chat", "1 1 0px", "100px"]],
					chatShell: PENDING_CHAT_SHELL_CLASS,
					screens: "100%",
					skeleton: 1,
					tileDocked: true,
					column:
					{
						style: "--session-rail-first-card-h: 120px;",
						className: DOCKED_COLUMN_CLASS,
						statuses: 0,
						groups: [
							["none", "route"],
							["none", "route"],
						],
					},
				},
				narrow:
				{
					seats: [["chat", "1 1 0px", "100px"]],
					chatShell: PENDING_CHAT_SHELL_CLASS,
					screens: "100%",
					skeleton: 1,
					tileDocked: false,
					column: null,
				},
				paneUnder800:
				{
					seats: SEATS_BESIDE_PANE,
					loading: false,
					loaded: false,
				},
				paneAt800:
				{
					seats: SEATS_BESIDE_PANE,
					loading: true,
					loaded: true,
				},
				// The expanded pane covers the chat, so neither its skeleton nor its rail draws.
				paneExpanded:
				{
					tiles: [["links", "1 1 0px", "280px"]],
					skeleton: 0,
					column: null,
				},
				phone:
				{
					tiles: [
						["chat", "1 1 0px", "100px"],
						["links", "1 1 0px", "280px"],
					],
					chatShell: PENDING_CHAT_SHELL_CLASS,
					screens: "200%",
				},
			},
		);
	});

	it("doesn't dock alone at upstream's live 640px viewport (tile 632) but docks at a 640px tile", async () =>
	{
		setSessionRailShown(true);
		tileWidth = 632;
		renderFitSession();
		await settle();
		const narrow =
		{
			column: document.querySelector("[data-epitaxy-rail-column]"),
			toggle: toggleState(),
		};
		resizeTile(640);
		await settle();

		expect(
			{
				narrow,
				wide: document.querySelector("[data-epitaxy-rail-column]") !== null,
			},
		).toStrictEqual(
			{
				narrow:
				{
					column: null,
					toggle:
					{
						label: "Activity panel",
						pressed: "false",
						expanded: "false",
						controls: narrow.toggle.controls,
					},
				},
				wide: true,
			},
		);
	});

	it("doesn't dock below the fit and raises an unpersisted overlay from the toggle, as upstream", async () =>
	{
		setSessionRailShown(true);
		const focus = vi.spyOn(HTMLElement.prototype, "focus");
		renderFitSession(() => <SessionRail sessionId="rail-session" cards={CARDS} />);
		await settle();
		const before =
		{
			column: document.querySelector("[data-epitaxy-rail-column]"),
			docked: screen.getByTestId("docked").textContent,
			toggle: toggleState(),
		};
		await raiseByKeyboard();
		const overlay = raisedOverlay();
		const card = overlay.firstElementChild as HTMLElement;
		const stuckBottom = overlay.style.bottom;
		// At max scroll the footer sits in flow, 8px above the scrollport bottom: the card follows it up.
		dockColumnTop = 680;
		fireEvent.scroll(document.querySelector("[data-session-scrollport]")!);

		expect(
			{
				before,
				toggle: toggleState(),
				overlay:
				{
					id: overlay.id,
					tabIndex: overlay.tabIndex,
					attributes: overlay.getAttributeNames().toSorted(),
					className: overlay.className,
					bottom: [stuckBottom, overlay.style.bottom],
					focused: document.activeElement === overlay,
					focusCalls: focus.mock.calls.filter((_, index) => focus.mock.contexts[index] === overlay),
					card: card.className,
					flat: card.hasAttribute("data-session-rail-flat"),
					aside: within(overlay).getByRole(
						"complementary",
						{
							name: "Session details",
						},
					).className,
				},
				stored: readSessionRailShown(),
			},
		).toStrictEqual(
			{
				before:
				{
					column: null,
					docked: "false",
					toggle:
					{
						label: "Activity panel",
						pressed: "false",
						expanded: "false",
						controls: overlay.id,
					},
				},
				toggle:
				{
					label: "Activity panel",
					pressed: "true",
					expanded: "true",
					controls: overlay.id,
				},
				overlay:
				{
					id: overlay.id,
					tabIndex: -1,
					attributes: ["aria-label", "class", "id", "role", "style", "tabindex"],
					className:
						"absolute inset-y-0 end-[var(--titlebar-end-inset,0.5rem)] flex w-[var(--session-rail-w,17.5rem)] flex-col pt-3 pb-2 outline-none",
					// The overlay's pb-2 ends the card at 800 - 112 - 8 = 680, 8px above the dock column at 688; then 672 above 680.
					bottom: ["112px", "120px"],
					focused: true,
					focusCalls: [
						[
							{
								preventScroll: true,
							},
						],
					],
					card: OVERLAY_CARD_CLASS,
					flat: true,
					aside: "relative flex min-h-0 flex-col font-sans outline-none h-full w-full rounded-[inherit]",
				},
				stored: true,
			},
		);
	});

	it("closes the overlay on an outside pointerdown or Escape, but not on the toggle", async () =>
	{
		renderFitSession();
		await settle();
		const toggle = screen.getByRole(
			"button",
			{
				name: "Activity panel",
			},
		);
		fireEvent.click(toggle);
		await settle();
		fireEvent.pointerDown(toggle);
		const afterToggleDown =
			screen.queryByRole(
				"group",
				{
					name: "Session details",
				},
			) !== null;
		fireEvent.pointerDown(screen.getByText("transcript"));
		await settle();
		const afterOutside = screen.queryByRole(
			"group",
			{
				name: "Session details",
			},
		);
		fireEvent.click(toggle);
		await settle();
		fireEvent.keyDown(
			screen.getByRole(
				"group",
				{
					name: "Session details",
				},
			),
			{
				key: "Escape",
			},
		);
		await settle();

		expect(
			{
				afterToggleDown,
				afterOutside,
				afterEscape: screen.queryByRole(
					"group",
					{
						name: "Session details",
					},
				),
				refocused: document.activeElement === toggle,
				toggle: toggleState(),
				stored: readSessionRailShown(),
			},
		).toStrictEqual(
			{
				afterToggleDown: true,
				afterOutside: null,
				afterEscape: null,
				refocused: true,
				toggle:
				{
					label: "Activity panel",
					pressed: "false",
					expanded: "false",
					controls: toggle.getAttribute("aria-controls"),
				},
				stored: false,
			},
		);
	});

	it("keeps focus on the toggle when a mouse click raises the overlay, as upstream", async () =>
	{
		renderFitSession();
		await settle();
		const toggle = screen.getByRole(
			"button",
			{
				name: "Activity panel",
			},
		);
		toggle.focus();
		fireEvent.click(
			toggle,
			{
				detail: 1,
			},
		);
		await settle();

		expect(
			{
				overlay: raisedOverlay().id,
				focusedToggle: document.activeElement === toggle,
			},
		).toStrictEqual(
			{
				overlay: toggle.getAttribute("aria-controls"),
				focusedToggle: true,
			},
		);
	});

	it("lowers on Escape from the composer, leaving focus there and stopping the key", async () =>
	{
		renderFitSession();
		await settle();
		await raiseByKeyboard();
		const prompt = screen.getByRole(
			"textbox",
			{
				name: "Prompt",
			},
		);
		prompt.focus();
		const bubbled = vi.fn<(event: KeyboardEvent) => void>();
		document.addEventListener("keydown", bubbled);
		const notCancelled = fireEvent.keyDown(
			prompt,
			{
				key: "Escape",
			},
		);
		document.removeEventListener("keydown", bubbled);
		await settle();

		expect(
			{
				overlay: screen.queryByRole(
					"group",
					{
						name: "Session details",
					},
				),
				focusKept: document.activeElement === prompt,
				notCancelled,
				bubbled: bubbled.mock.calls.length,
			},
		).toStrictEqual(
			{
				overlay: null,
				focusKept: true,
				notCancelled: false,
				bubbled: 0,
			},
		);
	});

	it("cancels a lifted card on Escape without lowering the overlay, as the next Escape does", async () =>
	{
		renderFitSession(() => <SessionRail sessionId="rail-session" cards={CARDS} />);
		await settle();
		await raiseByKeyboard();
		const grip = screen.getByRole(
			"button",
			{
				name: "Reorder Context",
			},
		);
		fireEvent.click(grip);
		const state = () => (
		{
			raised:
				screen.queryByRole(
					"group",
					{
						name: "Session details",
					},
				) !== null,
			pressed: grip.getAttribute("aria-pressed"),
		});
		const escape = () =>
		{
			fireEvent.keyDown(
				grip,
				{
					key: "Escape",
				},
			);
			fireEvent.keyUp(
				grip,
				{
					key: "Escape",
				},
			);
			return state();
		};

		expect([state(), escape(), escape()]).toStrictEqual([
			{
				raised: true,
				pressed: "true",
			},
			{
				raised: true,
				pressed: null,
			},
			{
				raised: false,
				pressed: null,
			},
		]);
	});

	it("keeps the overlay for an Escape already handled or focused in another layer, and for a press in another layer", async () =>
	{
		renderFitSession();
		await settle();
		await raiseByKeyboard();
		const layer = document.createElement("div");
		const item = document.createElement("button");
		layer.append(item);
		document.body.append(layer);
		const handled = (event: KeyboardEvent) =>
		{
			event.preventDefault();
		};
		window.addEventListener("keydown", handled, true);
		fireEvent.keyDown(
			raisedOverlay(),
			{
				key: "Escape",
			},
		);
		window.removeEventListener("keydown", handled, true);
		await settle();
		const afterHandled = raisedOverlay().id;
		item.focus();
		fireEvent.keyDown(
			item,
			{
				key: "Escape",
			},
		);
		await settle();
		const afterLayerEscape = raisedOverlay().id;
		fireEvent.pointerDown(item);
		await settle();
		const afterLayerPress = raisedOverlay().id;
		layer.remove();

		expect([afterHandled, afterLayerEscape, afterLayerPress]).toStrictEqual([
			raisedOverlay().id,
			raisedOverlay().id,
			raisedOverlay().id,
		]);
	});

	it("keeps the overlay for a mouse press on a scrollbar, but not for a touch there", async () =>
	{
		renderFitSession();
		await settle();
		await raiseByKeyboard();
		const transcript = screen.getByText("transcript");
		vi.spyOn(transcript, "clientWidth", "get").mockReturnValue(100);
		vi.spyOn(transcript, "clientHeight", "get").mockReturnValue(40);
		const onScrollbar = (pointerType: string) =>
		{
			const event = new MouseEvent(
				"pointerdown",
				{
					bubbles: true,
					cancelable: true,
				},
			);
			Object.defineProperties(
				event,
				{
					pointerType:
					{
						value: pointerType,
					},
					offsetX:
					{
						value: 104,
					},
					offsetY:
					{
						value: 10,
					},
				},
			);
			fireEvent(transcript, event);
		};
		onScrollbar("mouse");
		await settle();
		const afterMouse =
			screen.queryByRole(
				"group",
				{
					name: "Session details",
				},
			) !== null;
		onScrollbar("touch");
		await settle();

		expect(
			{
				afterMouse,
				afterTouch: screen.queryByRole(
					"group",
					{
						name: "Session details",
					},
				),
			},
		).toStrictEqual(
			{
				afterMouse: true,
				afterTouch: null,
			},
		);
	});

	it("forwards vertical wheel input over the card to the transcript, as upstream", async () =>
	{
		renderFitSession(() => (
			<div>
				<p>rail body</p>
				<div
					data-testid="rail-scroller"
					style={
					{
						overflowY: "auto",
					}}
				>
					<p>scrolling card</p>
				</div>
			</div>
		));
		await settle();
		await raiseByKeyboard();
		const scrollport = document.querySelector<HTMLElement>("[data-session-scrollport]");
		if (scrollport === null) throw new Error("no scrollport");
		const scrollBy = vi.fn<(options: ScrollToOptions) => void>();
		Object.defineProperty(
			scrollport,
			"scrollBy",
			{
				value: scrollBy,
			},
		);
		const wheels: Array<[number, number, number]> = [];
		scrollport.addEventListener("wheel", (event) =>
		{
			wheels.push([event.deltaX, event.deltaY, event.deltaMode]);
		});
		const railScroller = screen.getByTestId("rail-scroller");
		vi.spyOn(railScroller, "scrollHeight", "get").mockReturnValue(400);
		vi.spyOn(railScroller, "clientHeight", "get").mockReturnValue(100);
		const body = screen.getByText("rail body");
		fireEvent.wheel(
			body,
			{
				deltaY: 120,
			},
		);
		fireEvent.wheel(
			screen.getByText("scrolling card"),
			{
				deltaY: 120,
			},
		);
		fireEvent.wheel(
			body,
			{
				deltaY: 120,
				ctrlKey: true,
			},
		);
		fireEvent.wheel(
			body,
			{
				deltaY: 10,
				deltaX: 40,
			},
		);
		fireEvent.wheel(
			body,
			{
				deltaY: 3,
				deltaMode: 1,
			},
		);

		expect(
			{
				scrolled: scrollBy.mock.calls,
				wheels,
			},
		).toStrictEqual(
			{
				scrolled: [
					[
						{
							top: 120,
							left: 0,
						},
					],
					[
						{
							top: 48,
							left: 0,
						},
					],
				],
				wheels: [
					[0, 120, 0],
					[0, 3, 1],
				],
			},
		);
	});

	it("docks once the tile widens past the fit, clearing the overlay, and doesn't re-raise when it narrows", async () =>
	{
		setSessionRailShown(true);
		renderFitSession();
		await settle();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();
		resizeTile(700);
		await settle();
		const wide =
		{
			column: document.querySelector("[data-epitaxy-rail-column]") !== null,
			overlay: screen.queryByRole(
				"group",
				{
					name: "Session details",
				},
			),
			docked: screen.getByTestId("docked").textContent,
			toggle: screen
				.getByRole(
					"button",
					{
						name: "Activity panel",
					},
				)
				.getAttribute("aria-expanded"),
		};
		resizeTile(600);
		await settle();

		expect(
			{
				wide,
				narrow:
				{
					column: document.querySelector("[data-epitaxy-rail-column]"),
					overlay: screen.queryByRole(
						"group",
						{
							name: "Session details",
						},
					),
					docked: screen.getByTestId("docked").textContent,
				},
			},
		).toStrictEqual(
			{
				wide:
				{
					column: true,
					overlay: null,
					docked: "true",
					toggle: null,
				},
				narrow:
				{
					column: null,
					overlay: null,
					docked: "false",
				},
			},
		);
	});

	it("docks beside an open pane once the tile is 800px", async () =>
	{
		registerKinds("changes");
		setSessionRailShown(true);
		tileWidth = 800;
		renderFitSession();
		await settle();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await settle();
		const shown =
		{
			column: document.querySelector("[data-epitaxy-rail-column]") !== null,
			docked: screen.getByTestId("docked").textContent,
			pane:
				screen.queryByRole(
					"region",
					{
						name: "Side panel",
					},
				) !== null,
			toggle: toggleState(),
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();
		const hidden =
		{
			column: document.querySelector("[data-epitaxy-rail-column]"),
			pane:
				screen.queryByRole(
					"region",
					{
						name: "Side panel",
					},
				) !== null,
			stored: readSessionRailShown(),
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();

		expect(
			{
				shown,
				hidden,
				reshown:
				{
					column: document.querySelector("[data-epitaxy-rail-column]") !== null,
					pane:
						screen.queryByRole(
							"region",
							{
								name: "Side panel",
							},
						) !== null,
					stored: readSessionRailShown(),
				},
			},
		).toStrictEqual(
			{
				shown:
				{
					column: true,
					docked: "true",
					pane: true,
					toggle:
					{
						label: "Activity panel",
						pressed: "true",
						expanded: null,
						controls: null,
					},
				},
				hidden:
				{
					column: null,
					pane: true,
					stored: false,
				},
				reshown:
				{
					column: true,
					pane: true,
					stored: true,
				},
			},
		);
	});

	it("doesn't dock beside an open pane at a 799px tile", async () =>
	{
		registerKinds("changes");
		setSessionRailShown(true);
		tileWidth = 799;
		renderFitSession();
		await settle();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await settle();
		const toggle = toggleState();

		expect(
			{
				column: document.querySelector("[data-epitaxy-rail-column]"),
				pane:
					screen.queryByRole(
						"region",
						{
							name: "Side panel",
						},
					) !== null,
				toggle,
			},
		).toStrictEqual(
			{
				column: null,
				pane: true,
				toggle:
				{
					label: "Activity panel",
					pressed: "false",
					expanded: "false",
					controls: toggle.controls,
				},
			},
		);
	});

	it("raises the overlay beside a pane below 800px, leaving the pane open", async () =>
	{
		registerKinds("changes");
		setSessionRailShown(true);
		tileWidth = 799;
		renderFitSession();
		await settle();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			),
		);
		await settle();
		const before =
		{
			column: document.querySelector("[data-epitaxy-rail-column]"),
			docked: screen.getByTestId("docked").textContent,
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			),
		);
		await settle();

		expect(
			{
				before,
				overlay: within(
					screen.getByRole(
						"group",
						{
							name: "Session details",
						},
					),
				).getByText("rail body").tagName,
				pane:
					screen.queryByRole(
						"region",
						{
							name: "Side panel",
						},
					) !== null,
				stored: readSessionRailShown(),
			},
		).toStrictEqual(
			{
				before:
				{
					column: null,
					docked: "false",
				},
				overlay: "P",
				pane: true,
				stored: true,
			},
		);
	});

	describe("raised by /autocompact", () =>
	{
		function focusedPrompt(): HTMLTextAreaElement
		{
			const prompt = document.createElement("textarea");
			document.body.append(prompt);
			prompt.focus();
			return prompt;
		}

		async function requestContext()
		{
			act(() =>
			{
				requestRailContextCard("rail-session");
			});
			await settle();
		}

		it("leaves a shown, fitting rail docked and raises nothing", async () =>
		{
			setSessionRailShown(true);
			tileWidth = 1200;
			renderFitSession();
			await settle();
			await requestContext();

			expect(
				{
					overlay: screen.queryByRole(
						"group",
						{
							name: "Session details",
						},
					),
					column: document.querySelector("[data-epitaxy-rail-column]") !== null,
				},
			).toStrictEqual(
				{
					overlay: null,
					column: true,
				},
			);
		});

		it("raises a hidden, fitting rail as an unpersisted overlay without taking focus, and lowers it on an outside pointerdown", async () =>
		{
			tileWidth = 1200;
			renderFitSession();
			await settle();
			const prompt = focusedPrompt();
			await requestContext();
			const overlay = screen.queryByRole(
				"group",
				{
					name: "Session details",
				},
			);
			const raised =
			{
				role: overlay?.getAttribute("role"),
				label: overlay?.getAttribute("aria-label"),
				body: overlay === null ? null : within(overlay).getByText("rail body").tagName,
				focusKept: document.activeElement === prompt,
				stored: readSessionRailShown(),
				toggle: toggleState(),
			};
			fireEvent.pointerDown(document.body);
			await settle();

			expect(
				{
					raised,
					lowered:
					{
						overlay: screen.queryByRole(
							"group",
							{
								name: "Session details",
							},
						),
						stored: readSessionRailShown(),
						pressed: toggleState().pressed,
					},
				},
			).toStrictEqual(
				{
					raised:
					{
						role: "group",
						label: "Session details",
						body: "P",
						focusKept: true,
						stored: false,
						toggle:
						{
							label: "Activity panel",
							pressed: "true",
							expanded: "true",
							controls: overlay?.id,
						},
					},
					lowered:
					{
						overlay: null,
						stored: false,
						pressed: "false",
					},
				},
			);
		});

		it("lowers the command-raised overlay from the toggle without showing the rail", async () =>
		{
			tileWidth = 1200;
			renderFitSession();
			await settle();
			await requestContext();
			const toggle = screen.getByRole(
				"button",
				{
					name: "Activity panel",
				},
			);
			fireEvent.pointerDown(toggle);
			fireEvent.click(toggle);
			await settle();

			expect(
				{
					overlay: screen.queryByRole(
						"group",
						{
							name: "Session details",
						},
					),
					column: document.querySelector("[data-epitaxy-rail-column]"),
					stored: readSessionRailShown(),
				},
			).toStrictEqual(
				{
					overlay: null,
					column: null,
					stored: false,
				},
			);
		});

		it("raises the overlay below the fit without moving focus", async () =>
		{
			renderFitSession();
			await settle();
			const prompt = focusedPrompt();
			await requestContext();

			expect(
				{
					overlay:
						screen.queryByRole(
							"group",
							{
								name: "Session details",
							},
						) !== null,
					focusKept: document.activeElement === prompt,
					toggle: toggleState().expanded,
				},
			).toStrictEqual(
				{
					overlay: true,
					focusKept: true,
					toggle: "true",
				},
			);
		});

		it("ignores another session's request", async () =>
		{
			tileWidth = 1200;
			renderFitSession();
			await settle();
			act(() =>
			{
				requestRailContextCard("other-session");
			});
			await settle();

			expect(
				screen.queryByRole(
					"group",
					{
						name: "Session details",
					},
				),
			).toBe(null);
		});
	});
});

const CARDS: RailCard[] = [
	{
		id: "environment",
		body: <p>env body</p>,
	},
	{
		id: "context",
		summary: "12%",
		body: <p>context body</p>,
	},
	{
		id: "progress",
		summary: "1 of 3",
		body: <p>progress body</p>,
	},
];

function cardStates(): Array<[string, string | null, boolean]>
{
	return within(
		screen.getByRole(
			"complementary",
			{
				name: "Session details",
			},
		),
	)
		.getAllByRole("region")
		.map((section) =>
		{
			const button = section.querySelector("button[aria-expanded]");
			return [
				button?.textContent ?? "",
				button?.getAttribute("aria-expanded") ?? null,
				section.querySelector("[data-rail-body]") !== null,
			];
		});
}

describe("session rail cards", () =>
{
	it("records the first shown card's settled height after upstream's 1000ms debounce, under this config's key", () =>
	{
		vi.useFakeTimers();
		const observed: Array<
		{
			fire: () => void;
			targets: Element[];
		}> = [];
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				readonly entry:
				{
					fire: () => void;
					targets: Element[];
				};
				constructor(callback: ResizeObserverCallback)
				{
					this.entry =
					{
						fire: () =>
						{
							callback([], this);
						},
						targets: [],
					};
					observed.push(this.entry);
				}
				observe(target: Element)
				{
					this.entry.targets.push(target);
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		let height = 129.6;
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
			DOMRect.fromRect(
				{
					width: 280,
					height,
				},
			),
		);
		try
		{
			render(<SessionRail sessionId="s1" cards={CARDS} />);
			const stored = () => readRailBandHeights()["s1"] ?? null;
			const fire = () =>
			{
				for (const each of observed) each.fire();
			};
			fire();
			vi.advanceTimersByTime(600);
			height = 140.2;
			fire();
			vi.advanceTimersByTime(999);
			const early = stored();
			vi.advanceTimersByTime(1);

			expect(
				{
					targets: observed.flatMap((each) =>
						each.targets.map((target) => target.getAttribute("data-rail-card")),
					),
					early,
					settled: stored(),
				},
			).toStrictEqual(
				{
					targets: ["environment"],
					early: null,
					settled:
					{
						"session-rail-first-card:[[],[],{},null]":
						{
							px: 140,
						},
					},
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("renders upstream's titled cards, every one open by default except Context", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);

		expect(cardStates()).toStrictEqual([
			["Environment", "true", true],
			["Context12%", "false", false],
			["Progress1 of 3", "true", true],
		]);
	});

	it("toggles one card from its header, and the toggle becomes the default for other sessions", () =>
	{
		const {unmount} = render(<SessionRail sessionId="s1" cards={CARDS} />);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Context/,
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Environment/,
				},
			),
		);
		const s1 =
		{
			cards: cardStates(),
			folds: readRailSectionsState().foldsBySession,
		};
		unmount();
		render(<SessionRail sessionId="s2" cards={CARDS} />);

		expect(
			{
				s1,
				s2: cardStates(),
			},
		).toStrictEqual(
			{
				s1:
				{
					cards: [
						["Environment", "false", false],
						["Context12%", "true", true],
						["Progress1 of 3", "true", true],
					],
					folds:
					{
						s1:
						{
							collapsed: ["environment"],
							expanded: ["context"],
						},
					},
				},
				s2: [
					["Environment", "false", false],
					["Context12%", "true", true],
					["Progress1 of 3", "true", true],
				],
			},
		);
	});

	it("Alt-click sets every card to the clicked card's new state", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Context/,
				},
			),
			{
				altKey: true,
			},
		);

		expect(cardStates()).toStrictEqual([
			["Environment", "true", true],
			["Context12%", "true", true],
			["Progress1 of 3", "true", true],
		]);
	});
});

describe("session rail card summary", () =>
{
	function summaryOf(name: RegExp)
	{
		const summary = screen
			.getByRole(
				"button",
				{
					name,
				},
			)
			.querySelector<HTMLElement>("[data-rail-summary]");
		return {
			invisible: summary?.classList.contains("invisible"),
			ariaHidden: summary?.getAttribute("aria-hidden"),
		};
	}

	it("hides an open card's summary like upstream, and shows a collapsed one's", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);

		expect(
			{
				open: summaryOf(/^Progress/),
				collapsed: summaryOf(/^Context/),
			},
		).toStrictEqual(
			{
				open:
				{
					invisible: true,
					ariaHidden: "true",
				},
				collapsed:
				{
					invisible: false,
					ariaHidden: null,
				},
			},
		);
	});

	it("renders a rollup percentage with upstream's 24x10 mini meter, filled by severity", () =>
	{
		// Upstream's rail summary shell `Ne` (cdbb20c70), with the grip-hover fade.
		const ROLLUP_SHELL_CLASS =
			"ms-auto min-w-0 truncate ps-sm text-footnote font-normal text-muted-as-secondary group-hover/railtop:opacity-0 group-has-[[data-rail-grip]:focus-visible]/railtop:opacity-0 group-has-[[data-rail-grip][aria-pressed=true]]/railtop:opacity-0 flex items-center justify-end gap-1.5";
		const METER_CLASS =
			"flex h-2.5 w-6 shrink-0 rounded-full bg-alpha-2 p-0.5 forced-colors:outline forced-colors:outline-[color:CanvasText]";
		render(
			<SessionRail
				sessionId="s1"
				cards={[
					{
						id: "context",
						rollupPct: 18,
						body: <p>context body</p>,
					},
					{
						id: "environment",
						rollupPct: 80,
						body: <p>env body</p>,
					},
				]}
			/>,
		);
		const meter = (name: RegExp) =>
		{
			const summary = screen
				.getByRole(
					"button",
					{
						name,
					},
				)
				.querySelector<HTMLElement>("[data-rail-summary]");
			const track = summary?.querySelector<HTMLElement>(".h-2\\.5.w-6");
			const fill = track?.firstElementChild as HTMLElement | null | undefined;
			return {
				text: summary?.textContent,
				summaryClass: summary?.className,
				textClass: summary?.firstElementChild?.className,
				dataPercent: summary?.firstElementChild?.hasAttribute("data-percent"),
				testId: track?.getAttribute("data-testid"),
				track: track?.className,
				trackHidden: track?.getAttribute("aria-hidden"),
				fill: fill?.className,
				width: fill?.style.width,
			};
		};

		expect(
			{
				context: meter(/^Context/),
				environment: meter(/^Environment/),
			},
		).toStrictEqual(
			{
				context:
				{
					text: "18%",
					summaryClass: ROLLUP_SHELL_CLASS,
					textClass: "min-w-0 truncate data-percent:shrink-0 data-percent:tabular-nums",
					dataPercent: true,
					testId: "rail-meter",
					track: METER_CLASS,
					trackHidden: "true",
					fill: "h-full min-w-1.5 rounded-full bg-fill-accent",
					width: "18%",
				},
				environment:
				{
					text: "80%",
					// Environment starts open, so its rollup hides under the open card.
					summaryClass: `${ROLLUP_SHELL_CLASS} invisible`,
					textClass: "min-w-0 truncate data-percent:shrink-0 data-percent:tabular-nums",
					dataPercent: true,
					testId: "rail-meter",
					track: METER_CLASS,
					trackHidden: "true",
					fill: "h-full min-w-1.5 rounded-full bg-usage-warning forced-colors:bg-[color:Highlight]",
					width: "80%",
				},
			},
		);
	});

	it("draws a warning rollup as the warning-coloured summary and a Warning icon instead of the meter (upstream Ve)", () =>
	{
		render(
			<SessionRail
				sessionId="s1"
				cards={[
					{
						id: "context",
						summary: "190.2k / 200k",
						rollupWarning: "Limited until Claude Code updates",
						body: <p>context body</p>,
					},
				]}
			/>,
		);
		const summary = screen
			.getByRole(
				"button",
				{
					name: /^Context/,
				},
			)
			.querySelector<HTMLElement>("[data-rail-summary]");
		const [text, icon, meter] = Array.from(summary?.children ?? []);
		expect(
			{
				text: summary?.textContent,
				childCount: summary?.childElementCount,
				textClass: text?.className,
				dataPercent: text?.hasAttribute("data-percent"),
				iconCds: icon?.getAttribute("data-cds"),
				iconClass: icon?.getAttribute("class"),
				iconAlt: icon?.getAttribute("aria-label"),
				meterTestId: meter?.getAttribute("data-testid"),
				meterHidden: meter?.hasAttribute("hidden"),
			},
		).toStrictEqual(
			{
				text: "190.2k / 200k",
				childCount: 3,
				textClass: "min-w-0 truncate data-percent:shrink-0 data-percent:tabular-nums text-warning",
				dataPercent: false,
				iconCds: "Icon",
				iconClass:
					"lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert shrink-0 text-fill-warning",
				iconAlt: "Limited until Claude Code updates",
				meterTestId: "rail-meter",
				meterHidden: true,
			},
		);
	});
});

describe("session rail header menu", () =>
{
	function menuRows(): Array<[string | null, string, string | null]>
	{
		const menu = screen.getByRole("menu");
		return [...menu.querySelectorAll<HTMLElement>("[role^=menuitem], [data-menu-label]")].map((item) => [
			item.getAttribute("role"),
			item.textContent,
			item.getAttribute("aria-checked") ?? item.getAttribute("aria-disabled"),
		]);
	}

	async function openHeaderMenu(title: RegExp)
	{
		fireEvent.contextMenu(
			screen.getByRole(
				"button",
				{
					name: title,
				},
			),
		);
		await settle();
	}

	function cardIds(): string[]
	{
		return [...document.querySelectorAll<HTMLElement>("[data-rail-section]")].map(
			(section) => section.dataset["railSection"] ?? "",
		);
	}

	it("lists upstream's Show checkboxes and a disabled Reset to defaults on right-click", async () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		await openHeaderMenu(/^Progress/);
		const widthClasses = [...screen.getByRole("menu").classList].filter(
			(name) => name.startsWith("w-") || name.startsWith("min-w-") || name.startsWith("max-w-"),
		);

		expect(widthClasses).toStrictEqual(["min-w-[128px]", "max-w-[320px]"]);
		expect(menuRows()).toStrictEqual([
			[null, "Show", null],
			["menuitemcheckbox", "Goal", "true"],
			["menuitemcheckbox", "Context", "true"],
			["menuitemcheckbox", "Connectors", "true"],
			["menuitemcheckbox", "Outputs", "true"],
			["menuitemcheckbox", "Changes", "true"],
			["menuitemcheckbox", "Servers", "true"],
			["menuitemcheckbox", "Background tasks", "true"],
			["menuitem", "Reset to defaults", "true"],
		]);
	});

	it("hides a section from the Show group, and Reset to defaults brings it back", async () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		await openHeaderMenu(/^Environment/);
		fireEvent.click(
			screen.getByRole(
				"menuitemcheckbox",
				{
					name: "Context",
				},
			),
		);
		await settle();
		const hidden =
		{
			cards: cardIds(),
			stored: readRailSectionsState().hidden,
		};
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "Escape",
			},
		);
		await settle();
		await openHeaderMenu(/^Environment/);
		const reset = screen.getByRole(
			"menuitem",
			{
				name: "Reset to defaults",
			},
		);
		const resetDisabled = reset.getAttribute("aria-disabled");
		fireEvent.click(reset);
		await settle();

		expect(
			{
				hidden,
				resetDisabled,
				restored: cardIds(),
			},
		).toStrictEqual(
			{
				hidden:
				{
					cards: ["environment", "progress"],
					stored: ["context"],
				},
				resetDisabled: null,
				restored: ["environment", "context", "progress"],
			},
		);
	});
});

describe("session rail reorder", () =>
{
	it("draws the cards in the saved order", () =>
	{
		localStorage.setItem(
			RAIL_SECTIONS_STORAGE_KEY,
			JSON.stringify(
				{
					state:
					{
						foldsBySession: {},
						startsOpen:
						{
							environment: true,
							context: true,
						},
						hidden: [],
						order: ["progress", "environment"],
					},
					version: 0,
				},
			),
		);
		render(<SessionRail sessionId="s1" cards={CARDS} />);

		// Upstream's merge: the saved ids fill the slots they name, and Context keeps its default slot between them.
		expect(cardStates().map(([title]) => title)).toStrictEqual(["Progress1 of 3", "Context12%", "Environment"]);
	});

	it("gives each header upstream's hover-only Reorder grip, a keyboard-sortable handle", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const grip = screen.getByRole(
			"button",
			{
				name: "Reorder Progress",
			},
		);

		expect(
			{
				grip: grip.hasAttribute("data-rail-grip"),
				roledescription: grip.getAttribute("aria-roledescription"),
				tabIndex: grip.tabIndex,
				pressed: grip.getAttribute("aria-pressed"),
				hoverOnly: grip.className.split(" ").filter((c) => c.includes("opacity")),
				grips: screen
					.getAllByRole(
						"button",
						{
							name: /^Reorder /,
						},
					)
					.map((each) => each.getAttribute("aria-label")),
			},
		).toStrictEqual(
			{
				grip: true,
				roledescription: "Draggable section",
				tabIndex: 0,
				pressed: null,
				hoverOnly: [
					"opacity-0",
					"group-hover/railtop:opacity-100",
					"focus-visible:opacity-100",
					"aria-pressed:opacity-100",
				],
				grips: ["Reorder Environment", "Reorder Context", "Reorder Progress"],
			},
		);
	});

	it("describes each grip with upstream's section pick-up instructions", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const grip = screen.getByRole(
			"button",
			{
				name: "Reorder Context",
			},
		);
		const describedBy = grip.getAttribute("aria-describedby") ?? "";

		expect(document.getElementById(describedBy)?.textContent).toBe(
			"To pick up a section, press Space or Enter. While it is picked up, press the up or down arrow key to move it, Space or Enter to drop it, or Escape to cancel.",
		);
	});

	it("announces a keyboard pick-up, move-over and cancel with upstream's section strings", async () =>
	{
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement)
		{
			const slot = this.closest("[data-rail-card]");
			const index = slot ? [...document.querySelectorAll("[data-rail-card]")].indexOf(slot) : 0;
			return DOMRect.fromRect(
				{
					x: 0,
					y: index * 100,
					width: 280,
					height: 80,
				},
			);
		});
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const grip = screen.getByRole(
			"button",
			{
				name: "Reorder Context",
			},
		);
		const announced: string[] = [];
		const observer = new MutationObserver(() =>
		{
			const text = document.querySelector("[aria-live]")?.textContent ?? "";
			if (text !== "" && announced.at(-1) !== text) announced.push(text);
		});
		observer.observe(
			document.body,
			{
				subtree: true,
				childList: true,
				characterData: true,
			},
		);

		for (const key of [" ", "Escape"])
		{
			await act(async () =>
			{
				fireEvent.keyDown(
					grip,
					{
						code: key === " " ? "Space" : key,
						key,
					},
				);
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});
		}
		observer.disconnect();

		// dnd-kit's move-over on pick-up replaces the pick-up line in the same commit.
		expect(announced).toStrictEqual(["Context is now section 2 of 3.", "Canceled moving Context."]);
	});

	it("words every pick-up, move, drop and cancel announcement with the section's position", () =>
	{
		const {announcements} = railSectionAccessibility(["environment", "context", "progress"]);
		const context =
		{
			id: "context",
		};
		const progress =
		{
			id: "progress",
		};
		const event =
		{
			active: context,
			over: progress,
		} as unknown as Parameters<typeof announcements.onDragOver>[0];

		expect([
			announcements.onDragStart(event),
			announcements.onDragOver(event),
			announcements.onDragOver(
				{
					...event,
					over: null,
				},
			),
			announcements.onDragEnd(event),
			announcements.onDragEnd(
				{
					...event,
					over: null,
				},
			),
			announcements.onDragCancel(event),
		]).toStrictEqual([
			"Picked up Context. It is section 2 of 3.",
			"Context is now section 3 of 3.",
			undefined,
			"Dropped Context at section 3 of 3.",
			"Dropped Context at section 2 of 3.",
			"Canceled moving Context.",
		]);
	});

	it("rings the grip's 24px dot frame on keyboard focus and lets it take the pointer on header hover, like upstream", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const grip = screen.getByRole(
			"button",
			{
				name: "Reorder Context",
			},
		);
		const frame = grip.firstElementChild;

		expect(
			{
				gripOutline: grip.className.split(" ").filter((c) => c.includes("outline")),
				frame: frame?.className,
				dots: frame?.firstElementChild?.className,
				dotClasses: [...(frame?.firstElementChild?.children ?? [])].map(
					(dot) => `${dot.tagName}.${dot.className}`,
				),
			},
		).toStrictEqual(
			{
				gripOutline: ["outline-hidden"],
				frame: "flex size-6 cursor-grab touch-none items-center justify-center rounded active:cursor-grabbing group-focus-visible/railgrip:shadow-focus group-hover/railtop:pointer-events-auto",
				dots: "grid grid-cols-2 gap-[3px] scale-75",
				dotClasses: Array.from(
					{
						length: 6,
					},
					() => "I.size-0.5 rounded-full bg-current",
				),
			},
		);
	});

	it("uses upstream's lined 10px word gap between row slots and gap-xs 6px across the header row", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const railtop = screen
			.getByRole(
				"button",
				{
					name: "Reorder Progress",
				},
			)
			.closest(".group\\/railtop");
		const gaps = (className: string | undefined) => className?.split(" ").filter((c) => c.startsWith("gap-"));

		expect(
			{
				row: gaps(RAIL_ROW_ACTION_CLASS),
				railtop: gaps(railtop?.className),
			},
		).toStrictEqual(
			{
				row: ["gap-2.5"],
				railtop: ["gap-1.5"],
			},
		);
	});
	it("wraps each card in upstream's div[data-rail-card] sortable slot, in card order", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const slots = [...document.querySelectorAll<HTMLElement>("section[data-rail-section]")].map((section) =>
		{
			const parent = section.parentElement;
			return {
				section: section.dataset["railSection"],
				tag: parent?.tagName,
				railCard: parent?.dataset["railCard"],
				className: parent?.className,
			};
		});

		expect(
			{
				slots,
				order: [...document.querySelectorAll<HTMLElement>("[data-rail-card]")].map(
					(each) => each.dataset["railCard"],
				),
			},
		).toStrictEqual(
			{
				slots: ["environment", "context", "progress"].map((id) => (
				{
					section: id,
					tag: "DIV",
					railCard: id,
					className: "relative flex flex-col rounded-r7 [[data-session-rail-flat]_&]:rounded-none",
				})),
				order: ["environment", "context", "progress"],
			},
		);
	});

	it("flattens the list and cards inside a [data-session-rail-flat] ancestor and draws upstream's zy hairline", () =>
	{
		render(
			<div data-session-rail-flat="">
				<SessionRail sessionId="s1" cards={CARDS} />
			</div>,
		);
		const list = document.querySelector("[data-rail-card]")?.parentElement;
		const flatClasses = [
			"relative",
			"before:absolute",
			"before:inset-x-4",
			"before:top-0",
			"before:h-px",
			"[[data-session-rail-flat]_:not(:empty):not([data-rail-slot-off])~[data-rail-card]>&]:before:bg-alpha-1",
			"[[data-session-rail-flat]_&]:rounded-none",
			"[[data-session-rail-flat]_&]:shadow-none",
		];

		expect(
			{
				list: ["[[data-session-rail-flat]_&]:gap-0", "[[data-session-rail-flat]_&]:p-0"].filter((name) =>
					list?.classList.contains(name),
				),
				sections: [...document.querySelectorAll<HTMLElement>("section[data-rail-section]")].map((section) =>
					flatClasses.filter((name) => section.classList.contains(name)),
				),
			},
		).toStrictEqual(
			{
				list: ["[[data-session-rail-flat]_&]:gap-0", "[[data-session-rail-flat]_&]:p-0"],
				sections: [flatClasses, flatClasses, flatClasses],
			},
		);
	});

	it("lifts the slot with bg-page and z-index 1 while a keyboard drag is active, leaving the section untransformed", async () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const grip = screen.getByRole(
			"button",
			{
				name: "Reorder Context",
			},
		);
		await act(async () =>
		{
			fireEvent.keyDown(
				grip,
				{
					code: "Space",
					key: " ",
				},
			);
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		});
		const slot = document.querySelector<HTMLElement>('[data-rail-card="context"]');
		const section = document.querySelector<HTMLElement>('[data-rail-section="context"]');
		expect(
			{
				slotClasses: slot?.className.split(" ").filter((c) => c === "bg-page"),
				zIndex: slot?.style.zIndex,
				slotDragging: slot?.hasAttribute("data-dragging"),
				sectionStyle: section?.getAttribute("style"),
			},
		).toStrictEqual(
			{
				slotClasses: ["bg-page"],
				zIndex: "1",
				slotDragging: true,
				sectionStyle: null,
			},
		);
	});

	describe("press to lift", () =>
	{
		const LIFTED_CLASSES = ["bg-alpha-2", "outline-1", "-outline-offset-1", "outline-fill-accent"];
		const REST =
		{
			cards: [
				["Environment", "true", true],
				["Context12%", "false", false],
				["Progress1 of 3", "true", true],
			],
			lifted: [],
		};
		const LIFTED =
		{
			...REST,
			lifted: [["Reorder Context", "true", LIFTED_CLASSES]],
			announced: "Picked up Context. It is section 2 of 3.",
		};
		const CANCELED =
		{
			...REST,
			announced: "Canceled moving Context.",
		};

		afterEach(() =>
		{
			document.getElementById("live-announcer")?.remove();
		});

		/** Every card in order, each pressed grip with its slot's lifted classes, and the last spoken message. */
		function railState()
		{
			return {
				cards: cardStates(),
				lifted: [...document.querySelectorAll("[data-rail-grip][aria-pressed]")].map((grip) =>
				{
					const slot = grip.closest("[data-rail-card]");
					return [
						grip.getAttribute("aria-label"),
						grip.getAttribute("aria-pressed"),
						LIFTED_CLASSES.filter((each) => slot?.classList.contains(each)),
					];
				}),
				announced: document.getElementById("live-announcer")?.textContent,
			};
		}

		function button(name: string | RegExp): HTMLElement
		{
			return screen.getByRole(
				"button",
				{
					name,
				},
			);
		}

		/** A whole mouse click, as whether each of its events was left to run. */
		function press(target: Element): boolean[]
		{
			return [fireEvent.pointerDown(target), fireEvent.mouseDown(target), fireEvent.click(target)];
		}

		function lift(): void
		{
			fireEvent.click(button("Reorder Context"));
		}

		it("lifts a card from a click on its grip and places it at the next card clicked, without toggling either", () =>
		{
			render(<SessionRail sessionId="s1" cards={CARDS} />);
			lift();
			const lifted = railState();
			const doubleClick = fireEvent.doubleClick(button(/^Progress/));
			const placing = press(button(/^Progress/));

			expect(
				{
					lifted,
					doubleClick,
					placing,
					placed: railState(),
					nextClick: press(button(/^Context/)),
					afterNextClick: cardStates(),
				},
			).toStrictEqual(
				{
					lifted: LIFTED,
					doubleClick: false,
					placing: [false, false, false],
					placed:
					{
						cards: [
							["Environment", "true", true],
							["Progress1 of 3", "true", true],
							["Context12%", "false", false],
						],
						lifted: [],
						announced: "Dropped Context at section 3 of 3.",
					},
					nextClick: [true, true, true],
					afterNextClick: [
						["Environment", "true", true],
						["Progress1 of 3", "true", true],
						["Context12%", "true", true],
					],
				},
			);
		});

		it("drops a lifted card where it was from a click on itself", () =>
		{
			render(<SessionRail sessionId="s1" cards={CARDS} />);
			lift();

			expect([press(button(/^Context/)), railState()]).toStrictEqual([
				[false, false, false],
				{
					...REST,
					announced: "Dropped Context at section 2 of 3.",
				},
			]);
		});

		it("cancels on a click outside the cards or a right-click, leaving both to do their job", () =>
		{
			const onClick = vi.fn<() => void>();
			render(
				<>
					<button type="button" onClick={onClick}>
						Outside
					</button>
					<SessionRail sessionId="s1" cards={CARDS} />
				</>,
			);
			lift();
			const click = [press(button("Outside")), onClick.mock.calls.length, railState()];
			lift();
			const relifted = railState();
			const contextMenu = [fireEvent.contextMenu(button("Outside")), railState()];

			expect(
				{
					click,
					relifted,
					contextMenu,
				},
			).toStrictEqual(
				{
					click: [[true, true, true], 1, CANCELED],
					relifted: LIFTED,
					contextMenu: [true, CANCELED],
				},
			);
		});

		it("cancels on any key but a modifier, and keeps Escape and its repeats from the stop-response shortcut", () =>
		{
			const interrupt = vi.fn<(sessionId: string, force: boolean) => Promise<void>>().mockResolvedValue();
			function StopResponse()
			{
				useStopResponse(
					{
						sessionId: "s1",
						enabled: true,
						onInterrupt: () =>
						{
						},
						onError: () =>
						{
						},
						interrupt,
					},
				);
				return null;
			}
			render(
				<>
					<StopResponse />
					<SessionRail sessionId="s1" cards={CARDS} />
				</>,
			);
			const reached: string[] = [];
			const spy = (event: KeyboardEvent) =>
			{
				reached.push(event.key);
			};
			document.addEventListener("keydown", spy);
			const keyDown = (key: string, repeat = false) =>
				fireEvent.keyDown(
					document.body,
					{
						key,
						repeat,
					},
				);
			lift();
			const modifiers = ["Shift", "Control", "Alt", "Meta", "CapsLock", "Insert"].map((key) => keyDown(key));
			const afterModifiers = railState();
			const letter = keyDown("a");
			const afterLetter = railState();
			lift();
			const beforeEscape = reached.splice(0);
			const heldEscape = [keyDown("Escape"), keyDown("Escape", true), keyDown("Escape", true)];
			const afterEscape =
			{
				rail: railState(),
				reached: [...reached],
				interrupts: interrupt.mock.calls.length,
			};
			fireEvent.keyUp(
				document.body,
				{
					key: "Escape",
				},
			);
			keyDown("Escape");
			document.removeEventListener("keydown", spy);

			expect(
				{
					modifiers,
					afterModifiers,
					letter,
					afterLetter,
					beforeEscape,
					heldEscape,
					afterEscape,
					freshEscape: [reached, interrupt.mock.calls],
				},
			).toStrictEqual(
				{
					modifiers: [true, true, true, true, true, true],
					afterModifiers: LIFTED,
					letter: true,
					afterLetter: CANCELED,
					beforeEscape: ["Shift", "Control", "Alt", "Meta", "CapsLock", "Insert", "a"],
					heldEscape: [false, false, false],
					afterEscape:
					{
						rail: CANCELED,
						reached: [],
						interrupts: 0,
					},
					freshEscape: [["Escape"], [["s1", false]]],
				},
			);
		});

		it("ends the lift without a message when the card goes away, and doesn't resume it when the card returns", () =>
		{
			const {rerender} = render(<SessionRail sessionId="s1" cards={CARDS} />);
			lift();
			rerender(<SessionRail sessionId="s1" cards={CARDS.filter((card) => card.id !== "context")} />);
			const gone =
			{
				state: railState(),
				click: press(button(/^Progress/)),
			};
			fireEvent.click(button(/^Progress/));
			rerender(<SessionRail sessionId="s1" cards={CARDS} />);

			expect(
				{
					gone,
					back: railState(),
				},
			).toStrictEqual(
				{
					gone:
					{
						state:
						{
							cards: [
								["Environment", "true", true],
								["Progress1 of 3", "true", true],
							],
							lifted: [],
							announced: LIFTED.announced,
						},
						click: [true, true, true],
					},
					back:
					{
						...REST,
						announced: LIFTED.announced,
					},
				},
			);
		});

		it("ignores a click on a grip while a keyboard drag is running", async () =>
		{
			render(<SessionRail sessionId="s1" cards={CARDS} />);
			await act(async () =>
			{
				fireEvent.keyDown(
					button("Reorder Context"),
					{
						code: "Space",
						key: " ",
					},
				);
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});
			fireEvent.click(button("Reorder Progress"));

			// The dragged grip is pressed by dnd-kit itself; nothing takes the lifted look.
			expect(railState()).toStrictEqual(
				{
					...REST,
					lifted: [["Reorder Context", "true", []]],
					announced: undefined,
				},
			);
		});
	});

	it.each([
		["the grab zone", "[data-rail-grab]"],
		["the grip's dots", "[data-rail-grip] > span"],
	])("keeps focus through a pointer drag from %s and swallows the click that ends it", (_name, handle) =>
	{
		vi.useFakeTimers();
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const header = screen.getByRole(
			"button",
			{
				name: /^Context/,
			},
		);
		const slot = document.querySelector('[data-rail-card="context"]');
		const start = slot?.querySelector(handle);
		const grab = header.querySelector("[data-rail-grab]");
		if (!start || grab === null) throw new Error("no drag handle");
		header.focus();
		const pointer = (clientY: number) => (
		{
			isPrimary: true,
			button: 0,
			clientX: 0,
			clientY,
		});
		act(() =>
		{
			fireEvent.pointerDown(start, pointer(0));
			fireEvent.pointerMove(document, pointer(20));
		});
		const dragging = slot?.hasAttribute("data-dragging");
		act(() =>
		{
			fireEvent.pointerUp(document, pointer(20));
			// dnd-kit stops clicks for its own 50ms after a drop; past that only the rail's guard is left.
			vi.advanceTimersByTime(50);
		});

		const clickGrab = () => (
		{
			prevented: !fireEvent.click(grab),
			expanded: header.getAttribute("aria-expanded"),
		});
		const before = header.getAttribute("aria-expanded");
		expect(
			{
				dragging,
				focusKept: document.activeElement === header,
				before,
				clicks: [clickGrab(), clickGrab()],
			},
		).toStrictEqual(
			{
				dragging: true,
				focusKept: true,
				before: "false",
				clicks: [
					{
						prevented: true,
						expanded: "false",
					},
					{
						prevented: false,
						expanded: "true",
					},
				],
			},
		);
	});
});

describe("session rail lined layout", () =>
{
	/** The classes of `element` that appear in `wanted`, in `wanted`'s order. */
	function picked(element: Element | null | undefined, wanted: readonly string[]): string[]
	{
		const classes = new Set(element?.getAttribute("class")?.split(" "));
		return wanted.filter((each) => classes.has(each));
	}

	it("lines each card like upstream: a 24px header, 8px row pad, a 4px body top pad and pb 6px while open", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const section = document.querySelector('[data-rail-section="progress"]');
		const button = screen.getByRole(
			"button",
			{
				name: /^Progress/,
			},
		);
		const railtop = button.closest(".group\\/railtop");
		const body = section?.querySelector("[data-rail-body]");

		expect(
			{
				section: picked(section, ["epitaxy-rail-lined", "pt-2", "pb-2", "data-open:pb-1.5"]),
				railtop: picked(railtop, ["min-h-6", "min-h-6.5", "gap-1.5", "px-1.5", "px-2"]),
				button: picked(button, ["relative", "min-h-6", "min-h-6.5", "px-1", "px-2", "text-[12px]/[16px]"]),
				body: picked(body, ["flex", "flex-col", "px-1.5", "px-2", "pt-1", "[&_.px-xs]:px-2"]),
			},
		).toStrictEqual(
			{
				section: ["epitaxy-rail-lined", "pt-2", "pb-2", "data-open:pb-1.5"],
				railtop: ["min-h-6", "gap-1.5", "px-1.5"],
				button: ["relative", "min-h-6", "px-2", "text-[12px]/[16px]"],
				body: ["flex", "flex-col", "px-2", "pt-1", "[&_.px-xs]:px-2"],
			},
		);
	});

	it("gives rows upstream's 32px list-row height, 10px word gap and 8px row pad", () =>
	{
		const row = RAIL_ROW_ACTION_CLASS.split(" ");

		expect(["min-h-8", "min-h-6.5", "gap-2.5", "px-2", "px-1"].filter((each) => row.includes(each))).toStrictEqual([
			"min-h-8",
			"gap-2.5",
			"px-2",
		]);
	});

	it("hides an open card's caret until the header is hovered, focused within or touched", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const caret = (name: RegExp) =>
			screen
				.getByRole(
					"button",
					{
						name,
					},
				)
				.querySelector("svg");
		const fade = [
			"opacity-0",
			"group-hover/railtop:opacity-100",
			"group-focus-within/railtop:opacity-100",
			"touch:opacity-100",
		];

		expect(
			{
				open: picked(caret(/^Progress/), fade),
				collapsed: picked(caret(/^Context/), fade),
			},
		).toStrictEqual(
			{
				open: fade,
				collapsed: [],
			},
		);
	});

	it("toggles a card from a click on the grab zone inside the header button", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const button = screen.getByRole(
			"button",
			{
				name: /^Progress/,
			},
		);
		const grab = button.querySelector<HTMLElement>("[data-rail-grab]");
		if (grab === null) throw new Error("no grab zone");
		fireEvent.pointerDown(
			grab,
			{
				button: 0,
				isPrimary: true,
				clientX: 260,
				clientY: 10,
			},
		);
		fireEvent.pointerUp(
			grab,
			{
				button: 0,
				isPrimary: true,
				clientX: 260,
				clientY: 10,
			},
		);
		fireEvent.click(grab);

		expect(
			{
				grab: [
					grab.getAttribute("aria-hidden"),
					picked(grab, ["absolute", "inset-y-0", "end-0", "w-20", "cursor-grab"]),
				],
				open: document.querySelector('[data-rail-section="progress"]')?.hasAttribute("data-open"),
			},
		).toStrictEqual(
			{
				grab: ["true", ["absolute", "inset-y-0", "end-0", "w-20", "cursor-grab"]],
				open: false,
			},
		);
	});

	it("lets presses beside the grip's dots through to the header and labels each card by a div, like upstream", () =>
	{
		render(<SessionRail sessionId="s1" cards={CARDS} />);
		const section = document.querySelector('[data-rail-section="context"]');
		const labelledBy = section?.getAttribute("aria-labelledby") ?? "";

		expect(
			{
				grip: picked(
					screen.getByRole(
						"button",
						{
							name: "Reorder Context",
						},
					),
					["pointer-events-none"],
				),
				label: document.getElementById(labelledBy)?.tagName,
			},
		).toStrictEqual(
			{
				grip: ["pointer-events-none"],
				label: "DIV",
			},
		);
	});
});
