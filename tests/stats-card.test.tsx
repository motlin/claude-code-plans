// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {LiveStatsCard, StatsCard} from "../src/components/stats-card";
import type {CodeStats, ModelUsage} from "../src/lib/api/code-stats";

const NOW = new Date(2026, 10, 18, 12);
const OPUS = "claude-opus-4-1";
const USAGE: ModelUsage =
{
	inputTokens: 100,
	outputTokens: 50,
	cacheReadInputTokens: 1000,
	cacheCreationInputTokens: 10,
};

const STATS: CodeStats =
{
	totalSessions: 1,
	totalMessages: 3,
	activeDays: 1,
	firstSessionDate: "2026-11-17",
	lastSessionDate: "2026-11-17",
	peakActivityHour: 9,
	streaks:
	{
		currentStreak: 1,
		longestStreak: 1,
	},
	dailyActivity: [
		{
			date: "2026-11-17",
			messageCount: 3,
			sessionCount: 1,
			toolCallCount: 1,
		},
	],
	dailyModelTokens: [
		{
			date: "2026-11-17",
			tokensByModel:
			{
				[OPUS]: 1160,
			},
		},
	],
	modelUsage:
	{
		[OPUS]: USAGE,
	},
	detail:
	{
		longestSessionMs: 1_800_000,
		fromDate: "2026-10-20",
		days: [
			{
				date: "2026-11-17",
				usageByModel:
				{
					[OPUS]: USAGE,
				},
				longestSessionMs: 1_800_000,
			},
		],
	},
};

/** Seven models, `model-0` the largest, so the Models view folds one of them. */
const SEVEN_MODELS = Object.fromEntries(
	Array.from(
		{
			length: 7,
		},
		(_, index) => [
			`model-${index}`,
			{
				inputTokens: 700 - index * 100,
				outputTokens: 0,
				cacheReadInputTokens: 0,
				cacheCreationInputTokens: 0,
			},
		],
	),
);

let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

beforeEach(() =>
{
	vi.useFakeTimers(
		{
			toFake: ["Date", "setTimeout", "clearTimeout"],
		},
	);
	vi.setSystemTime(NOW);
	writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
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
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function settle(): Promise<void>
{
	await act(async () =>
	{
		await vi.advanceTimersByTimeAsync(0);
	});
}

async function pick(trigger: string, item: string): Promise<void>
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: trigger,
			},
		),
	);
	await settle();
	fireEvent.click(
		within(screen.getByRole("menu")).getByRole(
			"menuitemradio",
			{
				name: item,
			},
		),
	);
	await settle();
}

const card = () =>
	screen.getByRole(
		"group",
		{
			name: "Stats",
		},
	);

/** Each definition-list row as `[label, value]`. */
const rows = () =>
	[...card().querySelectorAll("dl > div")].map((row) => [...row.children].map((cell) => cell.textContent));

/** The Tokens grid's visible text. */
const tokensGrid = () =>
	[...(screen.queryByText("Tokens")?.parentElement?.children ?? [])]
		.map((cell) => cell.textContent)
		.filter((text) => text !== "");

const fact = () => card().querySelector(":scope > span.text-footnote")?.textContent;

const modelRows = () =>
	screen.getAllByTestId("stats-model-row").map((row) => (
	{
		text: [...row.querySelectorAll("span")]
			.filter((span) => span.childElementCount === 0 && span.textContent !== "")
			.map((span) => span.textContent),
		swatch: row.querySelector<HTMLElement>("[aria-hidden]")?.style.backgroundColor,
		meter: within(row).getByRole("meter").getAttribute("aria-valuetext"),
	}));

describe("StatsCard overview", () =>
{
	it("draws the root, All time rows, tokens grid and heatmap, and re-ranges them to the last 7 days", async () =>
	{
		render(<StatsCard stats={STATS} />);
		const root = card();
		const heatmap = screen.getByRole("img");
		const [, months, weekdays, weeks] = heatmap.children;
		const cells = [...(weeks?.children ?? [])].map((week) => [...week.children].map((cell) => cell as HTMLElement));

		expect(
			{
				root: [root.dataset["testid"], root.className],
				rows: rows(),
				tokens: tokensGrid(),
				fact: fact(),
				heatmap:
				{
					label: heatmap.getAttribute("aria-label"),
					months: [...(months?.children ?? [])]
						.map((month) => month.textContent)
						.filter((text) => text !== ""),
					weekdays: [...(weekdays?.children ?? [])].map((day) => day.textContent),
					size: [cells.length, ...new Set(cells.map((week) => week.length))],
					painted: cells
						.flat()
						.filter((cell) => cell.style.backgroundColor !== "")
						.map((cell) => cell.style.backgroundColor),
					lastWeek: cells.at(-1)?.map((cell) => cell.className),
				},
			},
		).toStrictEqual(
			{
				root: [
					"epitaxy-stats-card",
					"flex flex-col gap-[24px] p-[16px] pt-lg rounded-lg w-[480px] max-w-full card-ring",
				],
				rows: [
					["Favorite model", "Opus 4.1"],
					["Total tokens", "1.2K"],
					["Sessions", "1"],
					["Longest session", "30m"],
					["Active days", "1/1"],
					["Most active day", "Nov 17"],
				],
				tokens: [
					"Tokens",
					"All time",
					"Input",
					"100",
					"Output",
					"50",
					"Cache read",
					"1K",
					"Cache write",
					"10",
					"Total",
					"1.2K",
				],
				fact: undefined,
				heatmap:
				{
					label: "Daily activity over the last 26 weeks: 1 active day, most active on Nov 17",
					months: ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"],
					weekdays: ["", "Mon", "", "Wed", "", "Fri", ""],
					size: [26, 7],
					painted: ["var(--chart-sequential-6)"],
					lastWeek: [
						...Array.from(
							{
								length: 4,
							},
							() => "aspect-square rounded-xs bg-alpha-2",
						),
						...Array.from(
							{
								length: 3,
							},
							() => "aspect-square rounded-xs",
						),
					],
				},
			},
		);

		await pick("Date range: All time", "Last 7 days");
		expect([rows()[4], tokensGrid()[1], screen.getByRole("img").getAttribute("aria-label")]).toStrictEqual([
			["Active days", "1/7"],
			"Last 7 days",
			"Daily activity over the last 26 weeks: 1 active day, most active on Nov 17",
		]);
	});

	it("arms the day tooltips when a mouse, not a finger, enters the heatmap", async () =>
	{
		render(<StatsCard stats={STATS} />);
		const heatmap = screen.getByRole("img");
		const armed = () => heatmap.querySelectorAll("[data-base-ui-tooltip-trigger]").length;
		fireEvent.pointerEnter(
			heatmap,
			{
				pointerType: "touch",
			},
		);
		const afterTouch = armed();
		fireEvent.pointerEnter(
			heatmap,
			{
				pointerType: "mouse",
			},
		);
		const afterMouse = armed();
		const active = [...heatmap.querySelectorAll<HTMLElement>(".aspect-square")].find(
			(cell) => cell.style.backgroundColor !== "",
		);
		if (active === undefined) throw new Error("no active cell");
		fireEvent.pointerEnter(
			active,
			{
				pointerType: "mouse",
			},
		);
		fireEvent.pointerMove(
			active,
			{
				pointerType: "mouse",
			},
		);
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(1000);
		});

		expect([afterTouch, afterMouse, screen.getByRole("tooltip").textContent]).toStrictEqual([0, 179, "Nov 17 — 3"]);
	});

	it("widens to 52 weeks for older activity and reads an empty history", () =>
	{
		const {rerender} = render(
			<StatsCard
				stats={
				{
					...STATS,
					activeDays: 2,
					dailyActivity: [
						{
							date: "2026-05-23",
							messageCount: 9,
							sessionCount: 1,
							toolCallCount: 0,
						},
						...STATS.dailyActivity,
					],
				}}
			/>,
		);
		const wide = [screen.getByRole("img").getAttribute("aria-label"), rows()[4]];
		rerender(
			<StatsCard
				stats={
				{
					...STATS,
					totalSessions: 0,
					activeDays: 0,
					dailyActivity: [],
					dailyModelTokens: [],
					modelUsage: {},
					detail:
					{
						longestSessionMs: null,
						fromDate: "2026-10-20",
						days: [],
					},
				}}
			/>,
		);

		expect([...wide, screen.getByRole("img").getAttribute("aria-label"), rows(), tokensGrid()]).toStrictEqual([
			"Daily activity over the last 52 weeks: 2 active days, most active on May 23",
			["Active days", "2/179"],
			"Daily activity over the last 26 weeks: no active days",
			[
				["Favorite model", "—"],
				["Total tokens", "0"],
				["Sessions", "0"],
				["Active days", "0"],
			],
			[],
		]);
	});

	it.each([
		[22_000, 0, "Your input and output are about as many tokens as The Little Prince."],
		[44_000, 0, "Your input and output are ~2× the tokens in The Little Prince."],
		[0, 40, "Your longest session is ~2× longer than a TED talk."],
	])("compares %i tokens and a %i-minute session to something familiar", (inputTokens, minutes, expected) =>
	{
		vi.spyOn(Math, "random").mockReturnValue(0);
		render(
			<StatsCard
				stats={
				{
					...STATS,
					modelUsage:
					{
						[OPUS]:
						{
							inputTokens,
							outputTokens: 0,
							cacheReadInputTokens: 0,
							cacheCreationInputTokens: 0,
						},
					},
					detail:
					{
						longestSessionMs: minutes * 60_000,
						fromDate: "2026-10-20",
						days: [],
					},
				}}
			/>,
		);

		expect(fact()).toBe(expected);
	});
});

describe("StatsCard models view", () =>
{
	it("lists each model's share over the daily chart, folding past six models", async () =>
	{
		render(<StatsCard stats={STATS} />);
		await pick("Stats view: Overview", "Models");
		const chart = screen.getByRole(
			"img",
			{
				name: "Daily tokens by model",
			},
		);
		const single =
		{
			heading: screen.getByText("Share of tokens · All time").className,
			models: modelRows(),
			rows: rows(),
			ticks: [...(chart.children[0]?.children ?? [])].map((tick) => tick.textContent),
			bars: screen
				.getAllByTestId("token-chart-day")
				.map((day) => [...day.children].map((bar) => (bar as HTMLElement).style.height)),
			days: [...(chart.children[2]?.children ?? [])].slice(1).map((day) => day.textContent),
		};
		cleanup();
		render(
			<StatsCard
				stats={
				{
					...STATS,
					modelUsage: SEVEN_MODELS,
				}}
			/>,
		);
		await pick("Stats view: Overview", "Models");
		const folded = modelRows().length;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show 1 more",
				},
			),
		);

		expect(
			{
				single,
				folded,
				expanded: modelRows().length,
				toggle: screen.getByText("Show less").closest("button")?.getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				single:
				{
					heading: "min-w-0 truncate text-footnote text-muted-as-secondary",
					models: [
						{
							text: [
								"Opus 4.1",
								"1.2K tokens",
								"100.0%",
								"100 in · 50 out · 1K cache read · 10 cache write",
							],
							swatch: "rgb(73, 130, 223)",
							meter: "100.0%",
						},
					],
					rows: [
						["Favorite model", "Opus 4.1"],
						["Total tokens", "1.2K"],
					],
					ticks: ["0", "200", "400", "600", "800", "1K", "1.2K"],
					bars: [["96.6667%"]],
					days: ["Nov 17"],
				},
				folded: 6,
				expanded: 7,
				toggle: "true",
			},
		);
	});

	it("says when the range has no model usage", async () =>
	{
		render(
			<StatsCard
				stats={
				{
					...STATS,
					modelUsage: {},
					dailyModelTokens: [],
				}}
			/>,
		);
		await pick("Stats view: Overview", "Models");

		expect([screen.getByText("No model usage in this range").className, screen.queryByRole("img")]).toStrictEqual([
			"text-footnote text-muted-as-secondary",
			null,
		]);
	});
});

describe("StatsCard report", () =>
{
	it("copies the current range, with the peak hour only for All time", async () =>
	{
		render(<StatsCard stats={STATS} />);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Copy report",
				},
			),
		);
		await settle();
		const copied = screen.getAllByRole(
			"button",
			{
				name: "Copied",
			},
		).length;
		await pick("Date range: All time", "Last 30 days");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Copied",
				},
			),
		);
		await settle();
		const report = (range: string, activeDays: string, peak: string[]) =>
			[
				`Claude Code stats: ${range} (${NOW.toISOString()})`,
				"",
				"Favorite model: Opus 4.1",
				"Total tokens: 1.2K",
				"Sessions: 1",
				"Longest session: 30m",
				`Active days: ${activeDays}`,
				"Most active day: 2026-11-17",
				...peak,
				"Tokens: 100 input / 50 output / 1K cache read / 10 cache write",
				"",
				"Models:",
				"- Opus 4.1: 1.2K (100.0%): 100 in / 50 out / 1K cache read / 10 cache write",
			].join("\n");

		expect(
			{
				copied,
				reports: writeText.mock.calls.map(([text]) => text),
			},
		).toStrictEqual(
			{
				copied: 1,
				reports: [report("All time", "1/1", ["Peak hour: 9:00-10:00"]), report("Last 30 days", "1/30", [])],
			},
		);
	});
});

describe("StatsCard while loading and after a failure", () =>
{
	it("draws a skeleton with inert menus for null stats, and the failure line for failed", () =>
	{
		const {container, rerender} = render(<StatsCard stats={null} />);
		const loading =
		{
			hold: container.querySelector<HTMLElement>("[data-cds=SkeletonGroup]")?.dataset["holdReason"],
			bars: container.querySelectorAll("[data-cds=Skeleton]").length,
			menus: [...container.querySelectorAll("button")].map((button) => [
				button.getAttribute("aria-label"),
				button.disabled,
			]),
			card: screen.queryByTestId("epitaxy-stats-card"),
		};
		rerender(<StatsCard stats={null} failed />);

		expect(
			{
				loading,
				failed: container.textContent,
				buttons: container.querySelectorAll("button").length,
			},
		).toStrictEqual(
			{
				loading:
				{
					hold: "predicted-slow",
					bars: 9,
					menus: [
						["Stats view: Overview", true],
						["Date range: All time", true],
					],
					card: null,
				},
				failed: "Couldn’t load usage stats",
				buttons: 0,
			},
		);
	});

	it("loads /api/code-stats, and refetches it only when Retry is pressed", async () =>
	{
		const fetchStats = vi
			.fn<(url: string) => Promise<Response>>()
			.mockResolvedValueOnce(
				new Response(
					"{}",
					{
						status: 500,
					},
				),
			)
			.mockResolvedValueOnce(Response.json(STATS));
		vi.stubGlobal("fetch", fetchStats);
		render(
			<QueryClientProvider
				client={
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
					)
				}
			>
				<LiveStatsCard />
			</QueryClientProvider>,
		);
		await settle();
		await settle();
		const failed = [document.body.textContent, fetchStats.mock.calls.length];
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Retry",
				},
			),
		);
		await settle();
		await settle();

		expect([failed, fetchStats.mock.calls.map(([url]) => url), rows()[0]]).toStrictEqual([
			["Couldn’t load usage statsRetry", 1],
			["/api/code-stats", "/api/code-stats"],
			["Favorite model", "Opus 4.1"],
		]);
	});
});
