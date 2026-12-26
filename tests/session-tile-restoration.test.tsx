// @vitest-environment jsdom
import
{
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
	useParams,
} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, expect, it as vitestIt, vi} from "vite-plus/test";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {StrictMode, useRef} from "react";
import {SessionDock} from "../src/components/session-dock";
import {SessionRouteIdentity} from "../src/components/session-route-identity";
import {sessionIdentityQueryOptions} from "../src/lib/api/session-identity";
import * as measurements from "../src/lib/transcript-measurements";
import {SessionChat} from "../src/components/session-chat";
import {AppFrame} from "../src/components/app-frame";
import {usePaneHost} from "../src/components/panes/pane-host-context";
import {TileHost} from "../src/components/panes/tile-host";
import {registerPane} from "../src/components/panes/pane-registry";
import {SessionTileFrame} from "../src/components/session-tile-frame";
import type {SessionLine} from "../src/lib/sessions";
import {ancestorWith, entryIndex, transcriptLayout, transcriptRows, transcriptSpacerHeight} from "./dom-walk";
import {fakeSettings} from "./helpers/fake-settings";

vi.mock("../src/components/sidebar/index", () => (
{
	Sidebar: () => null,
}));
vi.mock("../src/components/settings-context", () => (
{
	useSettings: () =>
		fakeSettings(
			{
				codeThemeDark: "github-dark",
			},
		),
}));
vi.mock("../src/lib/hmr-persist", () => (
{
	hmrPersist: <T,>(_key: string, initialize: () => T): T => initialize(),
}));
vi.mock("../src/hooks/use-claude-events", () => (
{
	useClaudeEvents: () => (
	{
		failedTools: new Map(),
	}),
}));

const LOCAL_ID = "00000000-0000-4000-8000-000000000100";
const ALIAS = "session_alice_100";
const clients: QueryClient[] = [];

const lines: SessionLine[] = Array.from(
	{
		length: 80,
	},
	(_, index) => (
	{
		type: index % 2 === 0 ? "user" : "assistant",
		uuid: `example-message-${index}`,
		lineIndex: index,
		message:
		{
			role: index % 2 === 0 ? "user" : "assistant",
			content: `Fabricated message ${index}${"\nFabricated line".repeat(19)}`,
		},
	}),
);

// Simulate browser geometry, not the virtualizer's estimated height calculations.
let footerExtent = 0;
const nativeScrollTo = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTo");
const nativeScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
let widthDependentRows = false;
const rowHeight = (index: number, host: Element) =>
	[200, 500, 150, 400][index % 4]! + (widthDependentRows && hostWidths.get(host) === 640 ? 100 : 0);
const viewportHeight = 600;
let listWidth = 800;
let hostWidths = new WeakMap<Element, number>();
let chatSource: object = lines;
let chatLines = lines;
let chatLayout = "example-layout";
let freshVisit = false;
let phase = "initial";
let positions = new WeakMap<Element, number>();
const writes: Array<
{
	host: Element;
	phase: string;
	requested: number;
	applied: number;
	estimatedBefore: number;
	actualBefore: number;
}> = [];
let unregister = () =>
{
};
const nativeScrollTop = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!;
// Captured before any test spies on it: spying on a method that is still spied reuses that spy, so wrapping
// the current window.getComputedStyle after a skipped teardown made the spy call itself until the stack overflowed.
const nativeGetComputedStyle = window.getComputedStyle.bind(window);

function mountedRows(host: Element): HTMLElement[]
{
	return transcriptRows(host);
}
function spacerHeight(host: Element, position: "before" | "after"): number
{
	return transcriptSpacerHeight(host, position);
}
function contentHeight(host: Element, layout = transcriptLayout(host)): number
{
	if (ancestorWith(host, "hidden")) return 0;
	return (
		layout.before +
		layout.rows.reduce((sum, row) => sum + rowHeight(entryIndex(row), host), 0) +
		layout.after +
		footerExtent
	);
}
function clampedPosition(host: Element, layout = transcriptLayout(host)): number
{
	return Math.min(positions.get(host) ?? 0, Math.max(0, contentHeight(host, layout) - viewportHeight));
}
function rowTop(row: HTMLElement): number
{
	const host = ancestorWith(row, "data-session-scrollport")!;
	const layout = transcriptLayout(host);
	let top = layout.before;
	for (const current of layout.rows)
	{
		if (current === row) return top - clampedPosition(host, layout);
		top += rowHeight(entryIndex(current), host);
	}
	throw new Error("Expected a mounted transcript row.");
}
function visibleAnchor(host: Element)
{
	const row = mountedRows(host).find((candidate) => rowTop(candidate) + rowHeight(entryIndex(candidate), host) > 0);
	if (!row) throw new Error("Expected a visible transcript row.");
	return {
		record: row.dataset["perfLine"],
		top: rowTop(row),
	};
}

class ControlledResizeObserver
{
	static active = new Set<ControlledResizeObserver>();
	readonly elements = new Set<Element>();
	constructor(readonly callback: ResizeObserverCallback)
	{
		ControlledResizeObserver.active.add(this);
	}
	observe(element: Element)
	{
		this.elements.add(element);
	}
	unobserve(element: Element)
	{
		this.elements.delete(element);
	}
	disconnect()
	{
		ControlledResizeObserver.active.delete(this);
	}
}

// The shell's frames run on jsdom's timer queue. flushFrame waits on that queue directly rather than on the
// global requestAnimationFrame, which afterEach restores to jsdom's own: that one never fires, so a frame
// requested after teardown would hold its act() scope open forever and queue every later test's renders
// where nothing flushes them.
function requestShellFrame(callback: FrameRequestCallback): number
{
	return window.setTimeout(() =>
	{
		callback(performance.now());
	}, 0);
}

// Vitest stops awaiting a test that overruns its timeout but does not stop the test. Under heavy load one
// overrun kept running after afterEach had unmounted its shell and restored the stubs, then wrote shared
// geometry and requested frames under the next test, failing every test after it in this file. Every test
// here registers its body so afterEach waits for an overrun to finish before tearing down. The wait is bounded
// well inside the 10s hook timeout: a hook that times out skips teardown, leaving this test's shell mounted
// under the next one, so after the grace afterEach abandons the overrun and tears down anyway.
const runningBodies = new Set<Promise<void>>();
const OVERRUN_GRACE_MS = 5000;
let overrunGraceMs = OVERRUN_GRACE_MS;
function owned<Args extends unknown[]>(body: (...args: Args) => Promise<void>)
{
	return async (...args: Args) =>
	{
		const run = body(...args);
		runningBodies.add(run);
		try
		{
			await run;
		}
		finally
		{
			runningBodies.delete(run);
		}
	};
}
const it = Object.assign(
	(name: string, body: () => Promise<void>) =>
	{
		vitestIt(name, owned(body));
	},
	{
		each:
			<Case,>(cases: readonly Case[]) =>
			(name: string, body: (testCase: Case) => Promise<void>) =>
			{
				vitestIt.each(cases)(name, owned(body));
			},
	},
);

function installGeometry()
{
	footerExtent = 0;
	widthDependentRows = false;
	listWidth = 800;
	hostWidths = new WeakMap();
	chatSource = lines;
	chatLayout = "example-layout";
	phase = "initial";
	positions = new WeakMap();
	writes.length = 0;
	vi.stubGlobal("ResizeObserver", ControlledResizeObserver);
	vi.stubGlobal("scrollTo", vi.fn());
	Object.defineProperty(
		Element.prototype,
		"scrollTo",
		{
			configurable: true,
			value: function (this: HTMLElement, options: ScrollToOptions)
			{
				this.scrollTop = options.top ?? 0;
				fireEvent.scroll(this);
			},
		},
	);
	Object.defineProperty(
		Element.prototype,
		"scrollTop",
		{
			configurable: true,
			get()
			{
				return ancestorWith(this, "hidden") ? 0 : clampedPosition(this);
			},
			set(value: number)
			{
				const applied = Math.min(Math.max(0, value), Math.max(0, contentHeight(this) - viewportHeight));
				positions.set(this, applied);
				writes.push(
					{
						host: this,

						phase,
						requested: value,
						applied,
						estimatedBefore:
							Number(mountedRows(this)[0]?.getAttribute("data-transcript-entry-index") ?? 0) * 315,
						actualBefore: spacerHeight(this, "before"),
					},
				);
			},
		},
	);
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
	{
		if (ancestorWith(this, "hidden")) return new DOMRect();
		const host = ancestorWith(this, "data-session-scrollport") ?? this;
		if (!hostWidths.has(host)) hostWidths.set(host, listWidth);
		if (this.localName === "main" || this.hasAttribute("data-session-scrollport"))
			return new DOMRect(0, 0, 800, viewportHeight);
		if (this.getAttribute("data-testid") === "virtualized-transcript")
			return new DOMRect(0, -clampedPosition(host), hostWidths.get(host), contentHeight(host));
		if (this instanceof HTMLElement && this.hasAttribute("data-transcript-entry-index"))
		{
			return new DOMRect(0, rowTop(this), hostWidths.get(host), rowHeight(entryIndex(this), host));
		}
		return new DOMRect();
	});
}

function settleMeasurements(main: HTMLElement)
{
	// Browser scroll and resize callbacks arrive after the router's rendered pass.
	for (let batch = 0; batch < 20; batch++)
	{
		const before = JSON.stringify(
			{
				height: contentHeight(main),
				top: main.scrollTop,
				rows: mountedRows(main).map((row) => row.getAttribute("data-transcript-entry-index")),
			},
		);
		act(() =>
		{
			fireEvent.scroll(main);
			const observers = [...ControlledResizeObserver.active];
			for (const observer of observers)
			{
				const observations = [...observer.elements]
					.filter((element) => element.isConnected)
					.map((target) => (
					{
						target,
						contentRect: target.getBoundingClientRect(),
						borderBoxSize: [
							{
								blockSize: target.getBoundingClientRect().height,
								inlineSize: 800,
							},
						],
						contentBoxSize: [],
						devicePixelContentBoxSize: [],
					}));
				observer.callback(observations, observer);
			}
		});
		const after = JSON.stringify(
			{
				height: contentHeight(main),
				top: main.scrollTop,
				rows: mountedRows(main).map((row) => row.getAttribute("data-transcript-entry-index")),
			},
		);
		if (before === after) return;
	}
	throw new Error("Transcript measurement did not settle within 20 observer batches.");
}

afterEach(async () =>
{
	let grace: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([
		Promise.allSettled(runningBodies),
		new Promise((resolve) =>
		{
			grace = setTimeout(resolve, overrunGraceMs);
		}),
	]);
	clearTimeout(grace);
	runningBodies.clear();
	overrunGraceMs = OVERRUN_GRACE_MS;
	cleanup();
	for (const client of clients.splice(0)) client.clear();
	Object.defineProperty(Element.prototype, "scrollTop", nativeScrollTop);
	unregister();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	ControlledResizeObserver.active.clear();
	if (nativeScrollTo) Object.defineProperty(Element.prototype, "scrollTo", nativeScrollTo);
	else Reflect.deleteProperty(Element.prototype, "scrollTo");
	if (nativeScrollIntoView) Object.defineProperty(Element.prototype, "scrollIntoView", nativeScrollIntoView);
	else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

function PaneOpenButton()
{
	const host = usePaneHost();
	return (
		<button
			onClick={() =>
			{
				host.openPane("plan");
			}}
		>
			Open fabricated pane
		</button>
	);
}
const EMPTY_RESULTS = new Map();
function ShellVisit({
	sessionId,
	scrollKey,
	restoredScrollY,
}: {
	sessionId: string;
	scrollKey: string;
	restoredScrollY: number | undefined;
})
{
	const anchorRef = useRef<HTMLDivElement>(null);
	return (
		<AppFrame collapsed={false} tileShell>
			<TileHost sessionId={sessionId}>
				<SessionTileFrame
					sessionId={sessionId}
					header={<PaneOpenButton />}
					anchorRef={anchorRef}
					visitKey={scrollKey}
					restoredScrollY={restoredScrollY}
					footer={
						<SessionDock anchorRef={anchorRef}>
							<textarea aria-label="Fabricated draft" defaultValue="Alice's draft" />
						</SessionDock>
					}
				>
					<ShellChat sessionId={sessionId} scrollKey={scrollKey} anchorRef={anchorRef} />
				</SessionTileFrame>
			</TileHost>
		</AppFrame>
	);
}
function ShellChat({
	sessionId,
	scrollKey,
	anchorRef,
}: {
	sessionId: string;
	scrollKey: string;
	anchorRef: React.RefObject<HTMLDivElement | null>;
})
{
	return (
		<SessionChat
			sessionId={sessionId}
			initialScrollKey={scrollKey}
			shouldScrollToEnd={freshVisit}
			scrollContentRef={anchorRef}
			lines={chatLines}
			measurementSource={chatSource}
			measurementLayout={chatLayout}
			toolResultMap={EMPTY_RESULTS}
		/>
	);
}
function ShellTranscriptRoute()
{
	const {id} = useParams(
		{
			strict: false,
		},
	);
	if (!id) throw new Error("Expected fabricated session route");
	return (
		<SessionRouteIdentity routeId={id} captureScrollRestoration>
			{(sessionId, _routeId, scrollKey, snapshot) => (
				<ShellVisit sessionId={sessionId} scrollKey={scrollKey} restoredScrollY={snapshot?.entry?.scrollY} />
			)}
		</SessionRouteIdentity>
	);
}
function actualScrollport()
{
	const owners = [...document.querySelectorAll<HTMLElement>('[data-scroll-restoration-id="main"]')];
	expect(
		owners.map((node) => (
		{
			tag: node.tagName,
			chat: node.hasAttribute("data-session-scrollport"),
		})),
	).toStrictEqual([
		{
			tag: "DIV",
			chat: true,
		},
	]);
	return owners[0]!;
}
/** The plan pane's Move grip, named "Move down" and so on while a split preview waits for Enter. */
function paneMove()
{
	return within(document.querySelector<HTMLElement>('[data-tile-slot="plan"]')!).getByRole(
		"button",
		{
			name: /^Move (Fabricated pane|left|right|up|down)$/,
		},
	);
}
function state(host: HTMLElement)
{
	return {
		top: host.scrollTop,
		anchor: visibleAnchor(host),
	};
}
async function renderShell(strict: boolean, routeId = LOCAL_ID, fresh = false, records = lines)
{
	installGeometry();
	chatLines = records;
	chatSource = records;
	freshVisit = fresh;
	vi.stubGlobal(
		"localStorage",
		{
			getItem: () => null,
			setItem: () =>
			{
			},
			removeItem: () =>
			{
			},
		},
	);
	vi.spyOn(window, "getComputedStyle").mockImplementation((element) =>
	{
		const result = nativeGetComputedStyle(element);
		if (element.classList.contains("overflow-y-auto"))
			Object.defineProperty(
				result,
				"overflowY",
				{
					value: "auto",
				},
			);
		return result;
	});
	vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element)
	{
		return this.hasAttribute("data-session-scrollport") && !ancestorWith(this, "hidden") ? viewportHeight : 0;
	});
	vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element)
	{
		return contentHeight(this);
	});
	vi.stubGlobal("requestAnimationFrame", requestShellFrame);
	vi.stubGlobal("cancelAnimationFrame", window.clearTimeout.bind(window));
	unregister = registerPane(
		"plan",
		{
			title: "Fabricated pane",
			render: () => <p>Alice pane</p>,
		},
	);
	const root = createRootRoute(
		{
			component: Outlet,
		},
	);
	const transcript = createRoute(
		{
			getParentRoute: () => root,
			path: "/session/$id",
			component: ShellTranscriptRoute,
		},
	);
	const ordinary = createRoute(
		{
			getParentRoute: () => root,
			path: "/plans",
			component: () => (
				<AppFrame collapsed={false}>
					<p>Plans</p>
				</AppFrame>
			),
		},
	);
	const router = createRouter(
		{
			routeTree: root.addChildren([transcript, ordinary]),
			history: createMemoryHistory(
				{
					initialEntries: [`/session/${routeId}`],
				},
			),
			scrollRestoration: true,
		},
	);
	await router.load();
	const client = new QueryClient(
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
	clients.push(client);
	client.setQueryData(
		sessionIdentityQueryOptions(ALIAS).queryKey,
		{
			sessionId: LOCAL_ID,
		},
	);
	const page = (
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>
	);
	render(strict ? <StrictMode>{page}</StrictMode> : page);
	await screen.findByRole(
		"button",
		{
			name: "Open fabricated pane",
		},
	);
	return router;
}
// A hook that overruns its timeout skips the rest of afterEach, so the next test's renderShell runs over the
// spies this one installed. Rendering again without that teardown is the same ordering.
it("renders again over the stubs a skipped teardown left installed", async () =>
{
	await renderShell(false);
	cleanup();
	await renderShell(false);
	expect(
		screen.getAllByRole(
			"button",
			{
				name: "Open fabricated pane",
			},
		),
	).toHaveLength(1);
});
// An overrun that never settles must not hold afterEach past its hook timeout, which would skip teardown and
// leave this shell mounted under the next test.
it("tears down after an overrun that never settles", async () =>
{
	await renderShell(false);
	overrunGraceMs = 0;
	runningBodies.add(new Promise<void>(() => {}));
});
it("renders one scrollport after an abandoned overrun", async () =>
{
	await renderShell(false);
	expect(document.querySelectorAll("[data-session-scrollport]")).toHaveLength(1);
});

it.each([false, true])(
	"retains the visible record through a same-commit nested tile move, strict=%s",
	async (strict) =>
	{
		await renderShell(strict);
		const initial = actualScrollport();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open fabricated pane",
				},
			),
		);
		expect(actualScrollport()).toBe(initial);
		settleMeasurements(initial);
		act(() =>
		{
			initial.scrollTop = 8000;
			fireEvent.scroll(initial);
		});
		settleMeasurements(initial);
		const before = state(initial);
		expect(before.top > 0).toBe(true);
		fireEvent.keyDown(
			paneMove(),
			{
				key: "ArrowDown",
			},
		);
		expect(actualScrollport()).toBe(initial);
		phase = "move";
		fireEvent.keyDown(
			paneMove(),
			{
				key: "Enter",
			},
		);
		// Upstream's persistent content host: the move re-parents the chat's host, never remounting the transcript.
		const moved = actualScrollport();
		expect(moved === initial).toBe(true);
		settleMeasurements(moved);
		expect(
			{
				after: state(moved),
				clamped: writes
					.filter((w) => w.phase === "move" && w.requested !== w.applied)
					.map(({requested, applied}) => (
					{
						requested,
						applied,
					})),
				oldMain: writes.filter((w) => w.phase === "move" && w.host.tagName === "MAIN").length,
			},
		).toStrictEqual(
			{
				after: before,
				clamped: [],
				oldMain: 0,
			},
		);
		act(() =>
		{
			moved.scrollTop -= 100;
			fireEvent.scroll(moved);
		});
		settleMeasurements(moved);
		const user = state(moved);
		settleMeasurements(moved);
		expect(state(moved)).toStrictEqual(user);
	},
);

it.each([
	{
		strict: false,
		initialWidth: 800,
	},
	{
		strict: true,
		initialWidth: 800,
	},
	{
		strict: false,
		initialWidth: 640,
	},
])(
	"retains a clipped record through successive width-changing moves, strict=$strict, initialWidth=$initialWidth",
	async ({strict, initialWidth}) =>
	{
		await renderShell(strict);
		widthDependentRows = true;
		const routerHost = actualScrollport();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open fabricated pane",
				},
			),
		);
		hostWidths.set(routerHost, initialWidth);
		settleMeasurements(routerHost);
		act(() =>
		{
			routerHost.scrollTop = 8050;
			fireEvent.scroll(routerHost);
		});
		settleMeasurements(routerHost);
		const before = visibleAnchor(routerHost);
		const snapshots = [];
		for (const [width, direction] of [
			[initialWidth === 800 ? 640 : 800, "ArrowDown"],
			[initialWidth, "ArrowRight"],
			[initialWidth === 800 ? 640 : 800, "ArrowDown"],
		] as const)
		{
			listWidth = width;
			fireEvent.keyDown(
				paneMove(),
				{
					key: direction,
				},
			);
			fireEvent.keyDown(
				paneMove(),
				{
					key: "Enter",
				},
			);
			const moved = actualScrollport();
			const immediate = visibleAnchor(moved);
			settleMeasurements(moved);
			snapshots.push(
				{
					immediate,
					settled: visibleAnchor(moved),
				},
			);
		}
		expect(
			{
				before,
				snapshots,
			},
		).toStrictEqual(
			{
				before,
				snapshots: Array.from(
					{
						length: 3,
					},
					() => (
					{
						immediate: before,
						settled: before,
					}),
				),
			},
		);
	},
);

it.each([false, true])(
	"restores the settled reading anchor on Back after a pane width cycle, strict=%s",
	async (strict) =>
	{
		const router = await renderShell(strict, ALIAS);
		widthDependentRows = true;
		const initial = actualScrollport();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open fabricated pane",
				},
			),
		);
		settleMeasurements(initial);
		act(() =>
		{
			initial.scrollTop = 8050;
			fireEvent.scroll(initial);
		});
		settleMeasurements(initial);
		for (const [width, direction] of [
			[640, "ArrowDown"],
			[800, "ArrowRight"],
			[640, "ArrowDown"],
			[800, "ArrowRight"],
		] as const)
		{
			listWidth = width;
			fireEvent.keyDown(
				paneMove(),
				{
					key: direction,
				},
			);
			fireEvent.keyDown(
				paneMove(),
				{
					key: "Enter",
				},
			);
			settleMeasurements(actualScrollport());
		}
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Close",
				},
			),
		);
		settleMeasurements(actualScrollport());
		const before = state(actualScrollport());
		await act(async () =>
			router.navigate(
				{
					to: "/plans",
				},
			),
		);
		act(() =>
		{
			router.history.back();
		});
		await screen.findByRole(
			"button",
			{
				name: "Open fabricated pane",
			},
		);
		settleMeasurements(actualScrollport());
		expect(state(actualScrollport())).toStrictEqual(before);
	},
);

it("restores the settled reading anchor after a live width round trip without remounting", async () =>
{
	const router = await renderShell(false, ALIAS);
	widthDependentRows = true;
	const initial = actualScrollport();
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = 8050;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	for (const width of [640, 800])
	{
		hostWidths.set(initial, width);
		settleMeasurements(initial);
	}
	const before = state(initial);
	await act(async () =>
		router.navigate(
			{
				to: "/plans",
			},
		),
	);
	act(() =>
	{
		router.history.back();
	});
	await screen.findByRole(
		"button",
		{
			name: "Open fabricated pane",
		},
	);
	settleMeasurements(actualScrollport());
	expect(state(actualScrollport())).toStrictEqual(before);
});

it("rejects a tile width change that has not delivered observations before departure", async () =>
{
	const router = await renderShell(false);
	widthDependentRows = true;
	const initial = actualScrollport();
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = 8050;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	const remember = vi.spyOn(measurements, "rememberTranscriptMeasurements");
	hostWidths.set(initial, 640);
	await act(async () =>
		router.navigate(
			{
				to: "/plans",
			},
		),
	);
	expect(remember.mock.calls).toStrictEqual([]);
});

it("preserves saved zero through a nested move", async () =>
{
	await renderShell(false);
	const initial = actualScrollport();
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Open fabricated pane",
			},
		),
	);
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = 8000;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = 0;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	const before = state(initial);
	fireEvent.keyDown(
		paneMove(),
		{
			key: "ArrowDown",
		},
	);
	fireEvent.keyDown(
		paneMove(),
		{
			key: "Enter",
		},
	);
	const moved = actualScrollport();
	settleMeasurements(moved);
	expect(
		{
			changedHost: moved !== initial,
			top: moved.scrollTop,
			anchor: visibleAnchor(moved),
		},
	).toStrictEqual(
		{
			changedHost: false,
			top: 0,
			anchor: before.anchor,
		},
	);
});
it.each([LOCAL_ID, ALIAS])("restores chat on Back after an ordinary route owns main: %s", async (routeId) =>
{
	const router = await renderShell(false, routeId);
	const initial = actualScrollport();
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = 8000;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	const before = state(initial);
	await act(async () =>
		router.navigate(
			{
				to: "/plans",
			},
		),
	);
	expect(
		[...document.querySelectorAll('[data-scroll-restoration-id="main"]')].map((node) => (
		{
			tag: node.tagName,
			chat: node.hasAttribute("data-session-scrollport"),
		})),
	).toStrictEqual([
		{
			tag: "MAIN",
			chat: false,
		},
	]);
	act(() =>
	{
		router.history.back();
	});
	await screen.findByRole(
		"button",
		{
			name: "Open fabricated pane",
		},
	);
	const returned = actualScrollport();
	settleMeasurements(returned);
	expect(state(returned)).toStrictEqual(before);
});
it.each([false, true])(
	"binds the moved dock and preserves reading position through hidden Expand/Collapse, strict=%s",
	async (strict) =>
	{
		await renderShell(strict);
		const initial = actualScrollport();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open fabricated pane",
				},
			),
		);
		settleMeasurements(initial);
		act(() =>
		{
			initial.scrollTop = 8000;
			fireEvent.scroll(initial);
		});
		settleMeasurements(initial);
		fireEvent.keyDown(
			paneMove(),
			{
				key: "ArrowDown",
			},
		);
		fireEvent.keyDown(
			paneMove(),
			{
				key: "Enter",
			},
		);
		const moved = actualScrollport();
		settleMeasurements(moved);
		const before = state(moved);
		const draft = screen.getByRole(
			"textbox",
			{
				name: "Fabricated draft",
			},
		);
		fireEvent.change(
			draft,
			{
				target:
				{
					value: "Alice's unsent revised draft",
				},
			},
		);
		const beforeRows = mountedRows(moved);
		phase = "hidden-nested";
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		const hiddenHost = actualScrollport();
		expect(hiddenHost).toBe(moved);
		// Upstream rt keeps the inert tile's box, and content-visibility keeps its rendering state.
		expect(
			{
				hiddenAttr: hiddenHost.closest("[hidden]") !== null,
				inert: hiddenHost.closest("[data-tile-slot][inert]") !== null,
			},
		).toStrictEqual(
			{
				hiddenAttr: false,
				inert: true,
			},
		);
		// The inert wrap sits at inset 0 of its stack, so a forced read sees another width; that is no new measurement.
		const restingWidth = hostWidths.get(hiddenHost);
		widthDependentRows = true;
		hostWidths.set(hiddenHost, 640);
		await settleFresh(hiddenHost);
		widthDependentRows = false;
		if (restingWidth !== undefined) hostWidths.set(hiddenHost, restingWidth);
		expect(mountedRows(hiddenHost)).toStrictEqual(beforeRows);
		expect(
			{
				paneCount: screen.getAllByText("Alice pane").length,
				overlayCount: document.querySelectorAll("[data-pane-expanded]").length,
			},
		).toStrictEqual(
			{
				paneCount: 1,
				overlayCount: 1,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		const collapsed = actualScrollport();
		expect(collapsed).toBe(moved);
		settleMeasurements(collapsed);
		expect(state(collapsed)).toStrictEqual(before);
		expect(
			screen.getByRole(
				"textbox",
				{
					name: "Fabricated draft",
				},
			),
		).toBe(draft);
		expect((draft as HTMLTextAreaElement).value).toBe("Alice's unsent revised draft");
		expect(
			writes
				.filter((write) => write.phase === "hidden-nested")
				.map(({requested, applied}) => (
				{
					requested,
					applied,
				})),
		).toStrictEqual([]);
		const targetHeight = collapsed.scrollHeight;
		phase = "dock";
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Scroll to bottom",
				},
			),
		);
		expect(
			writes
				.filter((w) => w.phase === "dock")
				.map((w) => (
				{
					movedHost: w.host === collapsed,
					// The move kept the transcript's scrollport: upstream's persistent content host never remounts it.
					initialHost: w.host === initial,
					requested: w.requested,
					applied: w.applied,
				})),
		).toStrictEqual([
			{
				movedHost: true,
				initialHost: true,
				requested: targetHeight,
				applied: targetHeight - collapsed.clientHeight,
			},
		]);
	},
);

it("waits for invalid-width geometry to commit before restoring Back", async () =>
{
	const router = await renderShell(false);
	const initial = actualScrollport();
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = 8000;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	await act(async () =>
		router.navigate(
			{
				to: "/plans",
			},
		),
	);
	listWidth = 640;
	phase = "changed-width-back";
	act(() =>
	{
		router.history.back();
	});
	await screen.findByRole(
		"button",
		{
			name: "Open fabricated pane",
		},
	);
	// The cold restore lands a frame after geometry commits; under load the button can appear first.
	await flushFrames();
	const returned = actualScrollport();
	// The only restore sees estimated spacers for the new width, never the old measured spacer.
	expect(
		writes
			.filter((w) => w.phase === "changed-width-back" && w.host === returned)
			.map((w) => (
			{
				expected: w.estimatedBefore,
				actual: w.actualBefore,
				requested: w.requested,
				applied: w.applied,
			})),
	).toStrictEqual([
		{
			expected: 0,
			actual: 0,
			requested: 8000,
			applied: 8000,
		},
	]);
});
async function flushFrame()
{
	await act(async () =>
	{
		await new Promise<void>((resolve) =>
		{
			requestShellFrame(() =>
			{
				resolve();
			});
		});
	});
}
async function flushFrames()
{
	for (let turn = 0; turn < 3; turn++) await flushFrame();
}
async function settleFresh(host: HTMLElement)
{
	for (let turn = 0; turn < 3; turn++)
	{
		await flushFrame();
		settleMeasurements(host);
	}
}
it("does not restart fresh tail scrolling when a reader moves the tile after scrolling away", async () =>
{
	await renderShell(false, LOCAL_ID, true);
	const initial = actualScrollport();
	await settleFresh(initial);
	expect(initial.scrollHeight - initial.clientHeight - initial.scrollTop).toBe(0);
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Open fabricated pane",
			},
		),
	);
	act(() =>
	{
		fireEvent.wheel(
			initial,
			{
				deltaY: -600,
			},
		);
		initial.scrollTop -= 600;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	const before = state(initial);
	fireEvent.keyDown(
		paneMove(),
		{
			key: "ArrowDown",
		},
	);
	fireEvent.keyDown(
		paneMove(),
		{
			key: "Enter",
		},
	);
	const moved = actualScrollport();
	await settleFresh(moved);
	footerExtent = 200;
	await settleFresh(moved);
	expect(state(moved)).toStrictEqual(before);
});
it.each([
	{
		strict: false,
		fresh: true,
	},
	{
		strict: true,
		fresh: true,
	},
	{
		strict: false,
		fresh: false,
	},
	{
		strict: true,
		fresh: false,
	},
])(
	"retains end-follow through width-changing moves and later footer growth, strict=$strict, fresh=$fresh",
	async ({strict, fresh}) =>
	{
		await renderShell(strict, LOCAL_ID, fresh);
		widthDependentRows = true;
		const initial = actualScrollport();
		await settleFresh(initial);
		if (!fresh)
		{
			act(() =>
			{
				initial.scrollTo(
					{
						top: initial.scrollHeight,
					},
				);
			});
			await settleFresh(initial);
		}
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open fabricated pane",
				},
			),
		);
		const distances = [];
		for (const [width, direction] of [
			[640, "ArrowDown"],
			[800, "ArrowRight"],
		] as const)
		{
			listWidth = width;
			fireEvent.keyDown(
				paneMove(),
				{
					key: direction,
				},
			);
			fireEvent.keyDown(
				paneMove(),
				{
					key: "Enter",
				},
			);
			const moved = actualScrollport();
			await settleFresh(moved);
			distances.push(moved.scrollHeight - moved.clientHeight - moved.scrollTop);
			footerExtent += 200;
			await settleFresh(moved);
			distances.push(moved.scrollHeight - moved.clientHeight - moved.scrollTop);
		}
		expect(distances).toStrictEqual([0, 0, 0, 0]);
		const moved = actualScrollport();
		act(() =>
		{
			fireEvent.wheel(
				moved,
				{
					deltaY: -600,
				},
			);
			moved.scrollTop -= 600;
			fireEvent.scroll(moved);
		});
		settleMeasurements(moved);
		const before = state(moved);
		footerExtent += 200;
		await settleFresh(moved);
		expect(state(moved)).toStrictEqual(before);
	},
);

it("follows footer growth through the actual shell content ref until upward input", async () =>
{
	await renderShell(false, LOCAL_ID, true);
	const host = actualScrollport();
	await settleFresh(host);
	const content = host.firstElementChild!;
	expect([...ControlledResizeObserver.active].some((observer) => observer.elements.has(content))).toBe(true);
	footerExtent = 200;
	await settleFresh(host);
	expect(host.scrollHeight - host.clientHeight - host.scrollTop).toBe(0);
	act(() =>
	{
		fireEvent.wheel(
			host,
			{
				deltaY: -600,
			},
		);
		host.scrollTop -= 600;
		fireEvent.scroll(host);
	});
	settleMeasurements(host);
	const before = state(host);
	footerExtent = 400;
	await settleFresh(host);
	expect(state(host)).toStrictEqual(before);
});

it.each([0, 8000])("restores a captured offset when alias resolution mounts the host late: %s", async (offset) =>
{
	const router = await renderShell(false, ALIAS);
	const initial = actualScrollport();
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = offset;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	const before = state(initial);
	await act(async () =>
		router.navigate(
			{
				to: "/plans",
			},
		),
	);
	clients.at(-1)!.removeQueries(
		{
			queryKey: sessionIdentityQueryOptions(ALIAS).queryKey,
		},
	);
	let resolveIdentity: (response: Response) => void = () =>
	{
	};
	vi.stubGlobal(
		"fetch",
		vi.fn(
			async () =>
				new Promise<Response>((resolve) =>
				{
					resolveIdentity = resolve;
				}),
		),
	);
	act(() =>
	{
		router.history.back();
	});
	await screen.findByTestId("session-skeleton");
	expect(document.querySelector("[data-session-scrollport]")).toBeNull();
	phase = "cold-host";
	act(() =>
	{
		resolveIdentity(
			new Response(
				JSON.stringify(
					{
						sessionId: LOCAL_ID,
					},
				),
				{
					headers:
					{
						"Content-Type": "application/json",
					},
				},
			),
		);
	});
	await screen.findByRole(
		"button",
		{
			name: "Open fabricated pane",
		},
	);
	const returned = actualScrollport();
	await settleFresh(returned);
	expect(
		{
			position: state(returned),
			writes: writes
				.filter((write) => write.phase === "cold-host" && write.host === returned)
				.map(({requested, applied}) => (
				{
					requested,
					applied,
				})),
		},
	).toStrictEqual(
		{
			position: before,
			writes:
				offset === 0
					? []
					: [
							{
								requested: before.top,
								applied: before.top,
							},
						],
		},
	);
});
// At load average 100+ the returned transcript once had no visible row yet when the wheel landed ("Expected a
// visible transcript row."): the pane button can render before the transcript's rows mount, so wait for a row.
it("cancels a delayed-host restore when the reader scrolls before its fallback frame", async () =>
{
	const router = await renderShell(false, ALIAS);
	const initial = actualScrollport();
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = 8000;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	await act(async () =>
		router.navigate(
			{
				to: "/plans",
			},
		),
	);
	clients.at(-1)!.removeQueries(
		{
			queryKey: sessionIdentityQueryOptions(ALIAS).queryKey,
		},
	);
	let resolveIdentity: (response: Response) => void = () =>
	{
	};
	vi.stubGlobal(
		"fetch",
		vi.fn(
			async () =>
				new Promise<Response>((resolve) =>
				{
					resolveIdentity = resolve;
				}),
		),
	);
	act(() =>
	{
		router.history.back();
	});
	await screen.findByTestId("session-skeleton");
	const frames = new Map<number, FrameRequestCallback>();
	let nextFrame = 0;
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
	{
		const id = ++nextFrame;
		frames.set(id, callback);
		return id;
	});
	vi.stubGlobal("cancelAnimationFrame", (id: number) =>
	{
		frames.delete(id);
	});
	act(() =>
	{
		resolveIdentity(
			new Response(
				JSON.stringify(
					{
						sessionId: LOCAL_ID,
					},
				),
				{
					headers:
					{
						"Content-Type": "application/json",
					},
				},
			),
		);
	});
	await screen.findByRole(
		"button",
		{
			name: "Open fabricated pane",
		},
	);
	const returned = actualScrollport();
	await waitFor(() =>
	{
		visibleAnchor(returned);
	});
	act(() =>
	{
		fireEvent.wheel(
			returned,
			{
				deltaY: 500,
			},
		);
		returned.scrollTop = 500;
		fireEvent.scroll(returned);
	});
	const before = state(returned);
	phase = "cancelled-fallback";
	act(() =>
	{
		const pending = [...frames];
		for (const [id, callback] of pending)
		{
			frames.delete(id);
			callback(0);
		}
	});
	expect(
		{
			position: state(returned),
			writes: writes
				.filter((write) => write.phase === "cancelled-fallback")
				.map(({requested, applied}) => (
				{
					requested,
					applied,
				})),
		},
	).toStrictEqual(
		{
			position: before,
			writes: [],
		},
	);
});

it.each([false, true])("ignores hidden observations without reparenting the root chat, strict=%s", async (strict) =>
{
	await renderShell(strict);
	const initial = actualScrollport();
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Open fabricated pane",
			},
		),
	);
	settleMeasurements(initial);
	act(() =>
	{
		initial.scrollTop = 8000;
		fireEvent.scroll(initial);
	});
	settleMeasurements(initial);
	const before = state(initial);
	phase = "hidden-root";
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Expand",
			},
		),
	);
	expect(actualScrollport()).toBe(initial);
	await settleFresh(initial);
	expect(
		writes
			.filter((write) => write.phase === "hidden-root")
			.map(({requested, applied}) => (
			{
				requested,
				applied,
			})),
	).toStrictEqual([]);
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Show session",
			},
		),
	);
	settleMeasurements(initial);
	expect(
		{
			sameHost: actualScrollport() === initial,
			position: state(initial),
		},
	).toStrictEqual(
		{
			sameHost: true,
			position: before,
		},
	);
});
it.each(["source", "layout", "width"] as const)(
	"rejects changed %s when a hidden nested chat becomes visible",
	async (change) =>
	{
		const router = await renderShell(false);
		const initial = actualScrollport();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open fabricated pane",
				},
			),
		);
		settleMeasurements(initial);
		act(() =>
		{
			initial.scrollTop = 8000;
			fireEvent.scroll(initial);
		});
		settleMeasurements(initial);
		fireEvent.keyDown(
			paneMove(),
			{
				key: "ArrowDown",
			},
		);
		fireEvent.keyDown(
			paneMove(),
			{
				key: "Enter",
			},
		);
		settleMeasurements(actualScrollport());
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		await settleFresh(actualScrollport());
		if (change === "source") chatSource = {};
		if (change === "layout") chatLayout = "example-larger-font";
		if (change === "width")
		{
			listWidth = 640;
			hostWidths.set(actualScrollport(), listWidth);
		}
		const remember = vi.spyOn(measurements, "rememberTranscriptMeasurements");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		await act(async () =>
			router.navigate(
				{
					to: "/plans",
				},
			),
		);
		// A layout change remounts the chat, which saves only the rows it measured as it committed.
		expect(remember.mock.calls.at(-1)?.[1].heights ?? new Map()).toStrictEqual(
			change === "layout"
				? new Map([
						["line-48", 200],
						["line-50", 500],
						["line-52", 150],
						["line-54", 400],
						["line-56", 200],
					])
				: new Map(),
		);
	},
);
