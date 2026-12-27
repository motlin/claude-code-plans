// @vitest-environment jsdom

import {useIsFetching, useQuery, useQueryClient} from "@tanstack/react-query";
import {cleanup, fireEvent, screen} from "@testing-library/react";
import {useEffect, useState} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {FakeEventSource, installFakeEventSource} from "./fake-event-source";
import {installFixedResizeObserver} from "./fixed-resize-observer";
import {endAbandonedMeasurement, measureInteraction, useRenderCount} from "./measure-interaction";
import {PerfSubtree} from "./perf-subtree";
import {readSidebarState, recordRecentsRowCount} from "../../../src/lib/sidebar-store";

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

function Loader()
{
	useRenderCount("Loader");
	const [loading, setLoading] = useState(false);
	const [name, setName] = useState("");
	const load = async () =>
	{
		setLoading(true);
		const response = await fetch("/api/thing");
		const body = (await response.json()) as
		{
			name: string;
		};
		setName(body.name);
	};
	return (
		<div>
			<button type="button" onClick={() => void load()}>
				{loading ? "Loaded by" : "Load"}
			</button>
			<p>{name}</p>
		</div>
	);
}

function Static()
{
	useRenderCount("Static");
	return <span>static</span>;
}

function ThingName()
{
	useRenderCount("ThingName");
	const query = useQuery(
		{
			queryKey: ["thing"],
			queryFn: async () =>
				(await (await fetch("/api/thing")).json()) as
				{
					name: string;
				},
		},
	);
	return <p>{query.data?.name ?? "pending"}</p>;
}

/** Mounts its query's component two macrotask turns after the first render, the way the router renders a route. */
function DeferredThingSize()
{
	const [mounted, setMounted] = useState(false);
	useEffect(() =>
	{
		let timer = setTimeout(() =>
		{
			timer = setTimeout(() =>
			{
				setMounted(true);
			}, 0);
		}, 0);
		return () =>
		{
			clearTimeout(timer);
		};
	}, []);
	return mounted ? <ThingSize /> : null;
}

function ThingSize()
{
	useRenderCount("ThingSize");
	const query = useQuery(
		{
			queryKey: ["thing-size"],
			queryFn: async () =>
				(await (await fetch("/api/thing-size")).json()) as
				{
					size: number;
				},
		},
	);
	return <p>{query.data?.size ?? "pending"}</p>;
}

function FetchingBadge()
{
	const fetching = useIsFetching();
	useEffect(() =>
	{
		const source = new EventSource("/api/events");
		source.addEventListener("session:lines-appended", () => {});
		return () =>
		{
			source.close();
		};
	}, []);
	return <span>{fetching}</span>;
}

function Typed()
{
	useRenderCount("Typed");
	const [text, setText] = useState("");
	return (
		<input
			aria-label="typed"
			value={text}
			onChange={(event) =>
			{
				setText(event.target.value);
			}}
		/>
	);
}

function Invalidator()
{
	const queryClient = useQueryClient();
	return (
		<button
			type="button"
			onClick={() =>
				void queryClient.invalidateQueries(
					{
						queryKey: ["thing"],
					},
				)
			}
		>
			Refresh
		</button>
	);
}

/** Commits once two animation frames after mounting, as a transcript scrolls to its end after its first paint. */
function PaintedAfterTwoFrames()
{
	const [painted, setPainted] = useState(false);
	useEffect(() =>
	{
		let frame = requestAnimationFrame(() =>
		{
			frame = requestAnimationFrame(() =>
			{
				setPainted(true);
			});
		});
		return () =>
		{
			cancelAnimationFrame(frame);
		};
	}, []);
	return <p data-testid="painted">{painted ? "painted" : "waiting"}</p>;
}

/** Remembers three Recents rows once mounted, as the sidebar does once its list settles. */
function RecentsOfThree()
{
	useEffect(() =>
	{
		recordRecentsRowCount(3);
	}, []);
	return <p>three rows</p>;
}

describe("measureInteraction", () =>
{
	it("counts the commits, mutations and fetches of a click that makes two state updates and one fetch", async () =>
	{
		const result = await measureInteraction(
			() => (
				<>
					<PerfSubtree id="loader">
						<Loader />
					</PerfSubtree>
					<PerfSubtree id="static">
						<Static />
					</PerfSubtree>
				</>
			),
			() =>
			{
				fireEvent.click(screen.getByRole("button"));
			},
			{
				fixtures:
				{
					"/api/thing":
					{
						name: "widget",
					},
				},
			},
		);

		expect(
			{
				result,
				text: screen.getByRole("paragraph").textContent,
			},
		).toStrictEqual(
			{
				result:
				{
					commits: 2,
					commitsBySubtree:
					{
						loader: 2,
					},
					mutations: 2,
					fetches:
					{
						count: 1,
						bytes: 17,
						urls: ["/api/thing"],
					},
					hiddenReloads: 0,
					rendersByComponent:
					{
						Loader: 2,
					},
					subscriptions:
					{
						queryCacheListeners: 0,
						queryObservers: 0,
						eventSourceListeners: 0,
					},
				},
				text: "widget",
			},
		);
	});

	it("reports a background invalidation as one hidden reload", async () =>
	{
		const result = await measureInteraction(
			() => (
				<>
					<ThingName />
					<Invalidator />
				</>
			),
			() =>
			{
				fireEvent.click(
					screen.getByRole(
						"button",
						{
							name: "Refresh",
						},
					),
				);
			},
			{
				fixtures:
				{
					"/api/thing":
					{
						name: "widget",
					},
				},
			},
		);

		// Tracked props plus structural sharing: the refetch costs a request but no commit, which is what makes it hidden.
		expect(result).toStrictEqual(
			{
				commits: 0,
				commitsBySubtree: {},
				mutations: 0,
				fetches:
				{
					count: 1,
					bytes: 17,
					urls: ["/api/thing"],
				},
				hiddenReloads: 1,
				rendersByComponent: {},
				subscriptions:
				{
					queryCacheListeners: 0,
					queryObservers: 1,
					eventSourceListeners: 0,
				},
			},
		);
	});

	it("subtracts the query fetches an interaction explicitly expects", async () =>
	{
		const result = await measureInteraction(
			() => (
				<>
					<ThingName />
					<Invalidator />
				</>
			),
			() =>
			{
				fireEvent.click(
					screen.getByRole(
						"button",
						{
							name: "Refresh",
						},
					),
				);
			},
			{
				fixtures:
				{
					"/api/thing":
					{
						name: "widget",
					},
				},
				expectedQueryFetches: 1,
			},
		);

		expect(result.hiddenReloads).toBe(0);
	});

	it("counts QueryCache listeners and open EventSource listeners in the subscription census", async () =>
	{
		installFakeEventSource();
		const result = await measureInteraction(
			() => <FetchingBadge />,
			() => {},
			{
				fixtures: {},
			},
		);

		expect(result.subscriptions).toStrictEqual(
			{
				queryCacheListeners: 1,
				queryObservers: 0,
				eventSourceListeners: 1,
			},
		);
	});

	it("runs each step of a multi-step interaction in its own act, so every keystroke commits", async () =>
	{
		const typeInto = (value: string) => () =>
		{
			fireEvent.change(
				screen.getByRole("textbox"),
				{
					target:
					{
						value,
					},
				},
			);
		};
		const result = await measureInteraction(
			() => <Typed />,
			[typeInto("a"), typeInto("ab"), typeInto("abc")],
			{
				fixtures: {},
			},
		);

		expect(
			{
				commits: result.commits,
				renders: result.rendersByComponent,
				value: screen.getByRole<HTMLInputElement>("textbox").value,
			},
		).toStrictEqual(
			{
				commits: 3,
				renders:
				{
					Typed: 3,
				},
				value: "abc",
			},
		);
	});

	it("settles a component that mounts late before measuring, so its fetch lands outside the interaction", async () =>
	{
		const result = await measureInteraction(
			() => <DeferredThingSize />,
			() => {},
			{
				fixtures:
				{
					"/api/thing-size":
					{
						size: 3,
					},
				},
			},
		);

		expect(
			{
				commits: result.commits,
				fetches: result.fetches.count,
				renders: result.rendersByComponent,
				text: screen.getByText("3").textContent,
			},
		).toStrictEqual(
			{
				commits: 0,
				fetches: 0,
				renders: {},
				text: "3",
			},
		);
	});

	it("settles the animation frames a mount queues before measuring, so a frame that commits lands outside the interaction", async () =>
	{
		const result = await measureInteraction(
			() => <PaintedAfterTwoFrames />,
			() => {},
			{
				fixtures: {},
			},
		);

		expect(
			{
				commits: result.commits,
				mutations: result.mutations,
				text: screen.getByTestId("painted").textContent,
			},
		).toStrictEqual(
			{
				commits: 0,
				mutations: 0,
				text: "painted",
			},
		);
	});

	it("fails while the sidebar's Recents row-count write waits on the real 2s clock, which a slow run would measure", async () =>
	{
		await expect(
			measureInteraction(
				() => <RecentsOfThree />,
				() => {},
				{
					fixtures: {},
				},
			),
		).rejects.toThrow(
			"measureInteraction: a Recents row-count write is waiting on the real 2s clock and would commit inside a slow measurement; pass rememberedRecentsRows",
		);
	});

	it("remembers the Recents row count before mounting, so the sidebar schedules no write", async () =>
	{
		const result = await measureInteraction(
			() => <RecentsOfThree />,
			() => {},
			{
				fixtures: {},
				rememberedRecentsRows: 3,
			},
		);

		expect(
			{
				commits: result.commits,
				recentsRowCount: readSidebarState().recentsRowCount,
			},
		).toStrictEqual(
			{
				commits: 0,
				recentsRowCount: 3,
			},
		);
	});

	it("ends a measurement its timed-out test abandoned, so the next test's tree and counts are its own", async () =>
	{
		const steps: string[] = [];
		let markStarted = () =>
		{
		};
		const started = new Promise<void>((resolve) =>
		{
			markStarted = resolve;
		});
		const abandoned = measureInteraction(
			() => <Static />,
			[
				async () =>
				{
					steps.push("first");
					markStarted();
					await new Promise<void>((resolve) =>
					{
						setTimeout(resolve, 20);
					});
				},
				() =>
				{
					steps.push("second");
				},
			],
			{
				fixtures: {},
			},
		);
		const outcome = abandoned.then(
			() => "finished",
			(error: unknown) => (error as Error).message,
		);
		await started;

		await endAbandonedMeasurement();
		cleanup();
		const next = await measureInteraction(
			() => <Loader />,
			() =>
			{
				fireEvent.click(screen.getByRole("button"));
			},
			{
				fixtures:
				{
					"/api/thing":
					{
						name: "Fixture thing",
					},
				},
			},
		);

		expect(
			{
				outcome: await outcome,
				steps,
				renders: next.rendersByComponent,
				text: screen.getByText("Fixture thing").textContent,
			},
		).toStrictEqual(
			{
				outcome: "measureInteraction: abandoned by a test that ended before it",
				steps: ["first"],
				renders:
				{
					Loader: 2,
				},
				text: "Fixture thing",
			},
		);
	});

	it("fails on a fetch with no fixture", async () =>
	{
		await expect(
			measureInteraction(
				() => <Loader />,
				() =>
				{
					fireEvent.click(screen.getByRole("button"));
				},
				{
					fixtures: {},
				},
			),
		).rejects.toThrow("measureInteraction: no fixture for fetch /api/thing");
	});
});

describe("FakeEventSource", () =>
{
	it("opens, delivers named events as JSON MessageEvents, reports errors, and drops listeners on close", () =>
	{
		installFakeEventSource();
		const received: Array<string> = [];
		const source = new EventSource("/api/events");
		const fake = FakeEventSource.last();
		const ignored = () => received.push("removed listener ran");
		fake.addEventListener("open", () => received.push("open"));
		fake.addEventListener("session:lines-appended", (event) => received.push((event as MessageEvent).data));
		fake.addEventListener("session:lines-appended", ignored);
		fake.removeEventListener("session:lines-appended", ignored);
		fake.onerror = () => received.push("error");

		fake.open();
		fake.emit(
			"session:lines-appended",
			{
				sessionId: "s1",
			},
		);
		fake.error();
		const listenersBeforeClose = fake.listenerCount();
		fake.close();
		fake.emit(
			"session:lines-appended",
			{
				sessionId: "s2",
			},
		);

		expect(
			{
				received,
				listenersBeforeClose,
				listenersAfterClose: fake.listenerCount(),
				readyState: source.readyState,
				instances: FakeEventSource.instances.map((instance) => instance.url),
			},
		).toStrictEqual(
			{
				received: ["open", '{"sessionId":"s1"}', "error"],
				listenersBeforeClose: 3,
				listenersAfterClose: 0,
				readyState: 2,
				instances: ["/api/events"],
			},
		);
	});
});

describe("installFixedResizeObserver", () =>
{
	it("reports a fixed size for every observed element", () =>
	{
		installFixedResizeObserver(
			{
				width: 800,
				height: 40,
			},
		);
		const sizes: Array<[number, number, number]> = [];
		const observer = new ResizeObserver((entries) =>
		{
			for (const entry of entries)
			{
				sizes.push([entry.contentRect.width, entry.contentRect.height, entry.borderBoxSize[0]!.blockSize]);
			}
		});
		observer.observe(document.createElement("div"));
		observer.observe(document.createElement("div"));

		expect(sizes).toStrictEqual([
			[800, 40, 40],
			[800, 40, 40],
		]);
	});
});
