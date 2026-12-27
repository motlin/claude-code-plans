import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, render} from "@testing-library/react";
import {Profiler, type ReactNode} from "react";
import {afterEach, vi} from "vite-plus/test";
import {openEventSourceListeners} from "./fake-event-source";
import {hasPendingRecentsRowCount, readSidebarState, writeSidebarState} from "../../../src/lib/sidebar-store";

/**
 * Client lab harness (measurement plan §4.3). It renders a tree, lets it settle, then counts what one interaction
 * costs: React commits, DOM mutations, fetches, hidden query reloads, component renders and live subscriptions. It
 * counts and never times.
 */
export interface InteractionMeasurement
{
	commits: number;
	commitsBySubtree: Record<string, number>;
	mutations: number;
	fetches:
	{
		count: number;
		bytes: number;
		urls: Array<string>;
	};
	hiddenReloads: number;
	rendersByComponent: Record<string, number>;
	subscriptions:
	{
		queryCacheListeners: number;
		queryObservers: number;
		eventSourceListeners: number;
	};
}

export interface MeasureOptions
{
	/** Response bodies keyed by request URL (or its path and query); each is served as JSON. */
	fixtures: Record<string, unknown>;
	queryClient?: QueryClient;
	/** Query fetches the interaction is supposed to make; only the rest count as hidden reloads. */
	expectedQueryFetches?: number;
	/**
	 * How many Recents rows the sidebar shows once settled, stored before mounting as a tab that has had the page open a
	 * while remembers it. Without it, a mounted sidebar queues the write of that count on the real 2s clock (upstream
	 * `Fg`), and a run slowed past 2s by a loaded machine commits the write inside the measured interaction.
	 */
	rememberedRecentsRows?: number;
}

export interface InteractionContext
{
	queryClient: QueryClient;
}

export type Interaction = (context: InteractionContext) => void | Promise<void>;

interface Recorder
{
	measuring: boolean;
	commits: number;
	commitsBySubtree: Map<string, number>;
	renders: Map<string, number>;
}

let activeRecorder: Recorder | undefined;

function increment(map: Map<string, number>, key: string): void
{
	map.set(key, (map.get(key) ?? 0) + 1);
}

function sortedRecord(map: Map<string, number>): Record<string, number>
{
	return Object.fromEntries([...map].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The `<Profiler>` callback behind `PerfSubtree`: counts commits under `commitsBySubtree[id]`. */
export function onSubtreeRender(id: string): void
{
	if (activeRecorder?.measuring === true)
	{
		increment(activeRecorder.commitsBySubtree, id);
	}
}

/** Counts this component's renders under `rendersByComponent[name]` while an interaction is measured. */
export function useRenderCount(name: string): void
{
	if (activeRecorder?.measuring === true)
	{
		increment(activeRecorder.renders, name);
	}
}

function requestUrl(input: RequestInfo | URL): string
{
	if (typeof input === "string")
	{
		return input;
	}
	return input instanceof URL ? input.href : input.url;
}

function fixtureFor(
	fixtures: Record<string, unknown>,
	url: string,
):
{
	found: boolean;
	body: unknown;
}
{
	if (Object.hasOwn(fixtures, url))
	{
		return {
			found: true,
			body: fixtures[url],
		};
	}
	const parsed = new URL(url, "http://localhost");
	const pathAndQuery = `${parsed.pathname}${parsed.search}`;
	if (Object.hasOwn(fixtures, pathAndQuery))
	{
		return {
			found: true,
			body: fixtures[pathAndQuery],
		};
	}
	return {
		found: false,
		body: undefined,
	};
}

const MAX_SETTLE_ROUNDS = 100;

/** Fails while a Recents row-count write waits on the real clock, where how loaded the machine is decides if it lands. */
function assertNoPendingRecentsRowCount(): void
{
	if (!vi.isFakeTimers() && hasPendingRecentsRowCount())
	{
		throw new Error(
			"measureInteraction: a Recents row-count write is waiting on the real 2s clock and would commit inside a slow measurement; pass rememberedRecentsRows",
		);
	}
}

/**
 * Animation frames still queued on real timers, as tests/setup.ts tracks them. jsdom runs frames on a wall-clock
 * interval, so a frame a mount queues (a transcript scrolling to its end after its first paint, say) would otherwise
 * land before or inside the interaction depending on how loaded the machine is.
 */
function pendingAnimationFrames(): number
{
	return vi.isFakeTimers() ? 0 : (window.ccbPendingAnimationFrames?.size ?? 0);
}

/**
 * Drains microtasks and one macrotask turn, which is where TanStack Query's notifyManager delivers updates, or the
 * next animation frame while one is queued.
 */
async function flushRound(): Promise<void>
{
	await act(async () =>
	{
		for (let index = 0; index < 10; index++)
		{
			await Promise.resolve();
		}
		if (vi.isFakeTimers())
		{
			vi.advanceTimersByTime(0);
		}
		else if (pendingAnimationFrames() > 0)
		{
			await new Promise<void>((resolve) =>
			{
				requestAnimationFrame(() =>
				{
					resolve();
				});
			});
		}
		else
		{
			await new Promise<void>((resolve) =>
			{
				setTimeout(resolve, 0);
			});
		}
	});
}

interface MeasurementRun
{
	abandonment: AbortController;
	ended: Promise<unknown>;
}

let latestRun: MeasurementRun | undefined;

/**
 * Stops the measurement a timed-out test left running and waits for it to end. Vitest moves on without stopping the
 * test's body, whose act() and renders would otherwise overlap the next test's: that test then finds an empty tree or
 * counts mutations that are not its own, so one timeout on a loaded machine reads as several unrelated regressions.
 */
export async function endAbandonedMeasurement(): Promise<void>
{
	if (latestRun === undefined) return;
	latestRun.abandonment.abort(new Error("measureInteraction: abandoned by a test that ended before it"));
	await latestRun.ended;
	latestRun = undefined;
}

// Registered when a perf file loads this module, after tests/setup.ts, so it runs before setup's unmount and resets.
afterEach(endAbandonedMeasurement);

export async function measureInteraction(
	renderTree: () => ReactNode,
	interact: Interaction | ReadonlyArray<Interaction>,
	options: MeasureOptions,
): Promise<InteractionMeasurement>
{
	const abandonment = new AbortController();
	const measurement = measure(renderTree, interact, options, abandonment.signal);
	latestRun =
	{
		abandonment,
		ended: Promise.allSettled([measurement]),
	};
	return measurement;
}

async function measure(
	renderTree: () => ReactNode,
	interact: Interaction | ReadonlyArray<Interaction>,
	options: MeasureOptions,
	abandoned: AbortSignal,
): Promise<InteractionMeasurement>
{
	const queryClient =
		options.queryClient ??
		new QueryClient(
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
	const queryCache = queryClient.getQueryCache();
	const recorder: Recorder =
	{
		measuring: false,
		commits: 0,
		commitsBySubtree: new Map(),
		renders: new Map(),
	};
	activeRecorder = recorder;

	const fetched: Array<
	{
		url: string;
		bytes: number;
	}> = [];
	const unmatched: Array<string> = [];
	let inFlight = 0;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) =>
		{
			const url = requestUrl(input);
			const fixture = fixtureFor(options.fixtures, url);
			if (!fixture.found)
			{
				unmatched.push(url);
				return new Promise<Response>(() => {});
			}
			const text = JSON.stringify(fixture.body);
			if (recorder.measuring)
			{
				fetched.push(
					{
						url,
						bytes: Buffer.byteLength(text),
					},
				);
			}
			inFlight++;
			try
			{
				await Promise.resolve();
				return new Response(
					text,
					{
						status: 200,
						headers:
						{
							"content-type": "application/json",
						},
					},
				);
			}
			finally
			{
				inFlight--;
			}
		}),
	);

	let queryFetches = 0;
	queryCache.subscribe((event) =>
	{
		if (recorder.measuring && event.type === "updated" && event.action.type === "fetch")
		{
			queryFetches++;
		}
	});
	let queryCacheListeners = 0;
	const subscribe = queryCache.subscribe.bind(queryCache);
	queryCache.subscribe = (listener) =>
	{
		queryCacheListeners++;
		const unsubscribe = subscribe(listener);
		return () =>
		{
			queryCacheListeners--;
			unsubscribe();
		};
	};

	const idle = () =>
		inFlight === 0 &&
		queryClient.isFetching() === 0 &&
		queryClient.isMutating() === 0 &&
		pendingAnimationFrames() === 0;
	let allCommits = 0;
	// Settled means a whole round that stays idle (no animation frame queued either) and commits nothing: a component
	// that mounts in that round (the router rendering a route, say) can start a fetch of its own, which must land before
	// measuring starts.
	const settle = async () =>
	{
		for (let round = 0; round < MAX_SETTLE_ROUNDS; round++)
		{
			abandoned.throwIfAborted();
			await flushRound();
			if (!idle()) continue;
			const commitsBefore = allCommits;
			await flushRound();
			if (idle() && allCommits === commitsBefore) return;
		}
		throw new Error("measureInteraction: the tree did not settle");
	};

	const onAppRender = () =>
	{
		allCommits++;
		if (recorder.measuring)
		{
			recorder.commits++;
		}
	};

	let mutations = 0;
	const observer = new MutationObserver((records) =>
	{
		if (recorder.measuring)
		{
			mutations += records.length;
		}
	});

	if (options.rememberedRecentsRows !== undefined)
	{
		writeSidebarState(
			{
				...readSidebarState(),
				recentsRowCount: options.rememberedRecentsRows,
			},
		);
	}

	try
	{
		render(
			<Profiler id="app" onRender={onAppRender}>
				<QueryClientProvider client={queryClient}>{renderTree()}</QueryClientProvider>
			</Profiler>,
		);
		await settle();
		assertNoPendingRecentsRowCount();

		observer.observe(
			document.body,
			{
				subtree: true,
				childList: true,
				attributes: true,
				characterData: true,
			},
		);
		recorder.measuring = true;
		// Updates inside one act are batched into one commit, so each step (one keystroke, say) gets its own act.
		for (const step of typeof interact === "function" ? [interact] : interact)
		{
			await act(async () =>
			{
				await step(
					{
						queryClient,
					},
				);
			});
			await settle();
		}
		mutations += observer.takeRecords().length;
		recorder.measuring = false;
		assertNoPendingRecentsRowCount();

		if (unmatched.length > 0)
		{
			throw new Error(`measureInteraction: no fixture for fetch ${unmatched.join(", ")}`);
		}

		return {
			commits: recorder.commits,
			commitsBySubtree: sortedRecord(recorder.commitsBySubtree),
			mutations,
			fetches:
			{
				count: fetched.length,
				bytes: fetched.reduce((sum, entry) => sum + entry.bytes, 0),
				urls: fetched.map((entry) => entry.url),
			},
			hiddenReloads: Math.max(0, queryFetches - (options.expectedQueryFetches ?? 0)),
			rendersByComponent: sortedRecord(recorder.renders),
			subscriptions:
			{
				queryCacheListeners,
				queryObservers: queryCache.getAll().reduce((sum, query) => sum + query.getObserversCount(), 0),
				eventSourceListeners: openEventSourceListeners(),
			},
		};
	}
	finally
	{
		recorder.measuring = false;
		observer.disconnect();
		if (activeRecorder === recorder)
		{
			activeRecorder = undefined;
		}
	}
}
