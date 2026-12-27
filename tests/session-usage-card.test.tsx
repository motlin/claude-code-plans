// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {LiveSessionUsageCard, SessionUsageCard, type SessionUsageCardProps} from "../src/components/session-usage-card";
import {formatResetLabel} from "../src/lib/composer-state";
import {TRANSCRIPT_SNAP_TO_END_EVENT} from "../src/lib/jump-to-message";
import
{
	EMPTY_SESSION_USAGE_STATS,
	type PeriodUsage,
	type PeriodUsageWindow,
	type SessionUsageStats,
} from "../src/lib/session-usage-stats";
import type {UsageSummary} from "../src/lib/usage";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

vi.mock("@tanstack/react-router", async (importOriginal) => (
{
	...(await importOriginal<typeof import("@tanstack/react-router")>()),
	useNavigate: () => vi.fn<() => Promise<void>>(),
}));

const NOW = new Date("2026-11-06T12:00:00.000Z");
const NOW_S = NOW.getTime() / 1000;
const OPUS = "claude-opus-5-5";
const HAIKU = "claude-haiku-4-5";

const USAGE: UsageSummary =
{
	fiveHour:
	{
		usedPct: 80,
		resetsAt: NOW_S + 7500,
	},
	sevenDay:
	{
		usedPct: 0,
		resetsAt: NOW_S + 3 * 86_400,
	},
	updatedAt: null,
	scoped: null,
};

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
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function renderCard(props: Partial<SessionUsageCardProps> = {})
{
	const handlers =
	{
		onRetry: vi.fn<() => Promise<boolean>>().mockResolvedValue(false),
		onOpenMcpServers: vi.fn<() => void>(),
	};
	render(
		<SessionUsageCard
			usage={USAGE}
			usageLoading={false}
			usageError={false}
			retrying={false}
			stats={undefined}
			onRetry={handlers.onRetry}
			onOpenMcpServers={handlers.onOpenMcpServers}
			{...props}
		/>,
	);
	return handlers;
}

function card(): HTMLElement
{
	return screen.getByRole(
		"group",
		{
			name: "Usage",
		},
	);
}

function emptyWindow(requestCount: number): PeriodUsageWindow
{
	return {
		requestCount,
		sessionCount: requestCount === 0 ? 0 : 1,
		behaviors: [],
		agents: [],
		skills: [],
		plugins: [],
		mcpServers: [],
		recommendations: [],
		models: [],
	};
}

function stats(overrides: Partial<SessionUsageStats>): SessionUsageStats
{
	return {
		...EMPTY_SESSION_USAGE_STATS,
		...overrides,
	};
}

describe("SessionUsageCard plan section", () =>
{
	it("renders upstream's root and a row per window with severity ink and a labelled meter", () =>
	{
		renderCard();
		const root = card();
		const meters = screen.getAllByRole("meter");
		const fiveHourReset = formatResetLabel(NOW_S + 7500, NOW.getTime());
		const weekReset = formatResetLabel(NOW_S + 3 * 86_400, NOW.getTime());
		const header = root.firstElementChild?.firstElementChild;
		const row = meters[0]?.parentElement?.parentElement;

		expect(
			{
				root:
				{
					className: root.className,
					tabIndex: root.getAttribute("tabindex"),
				},
				header:
				{
					className: header?.className,
					text: header?.textContent,
					copy: (() =>
					{
						const button = screen.getByRole(
							"button",
							{
								name: "Copy report",
							},
						);
						return {
							label: button.getAttribute("aria-label"),
							className: button.className,
							iconSize: button.querySelector("svg")?.style.fontSize,
						};
					})(),
				},
				row:
				{
					className: row?.className,
					top: row?.firstElementChild?.className,
					label: row?.firstElementChild?.firstElementChild?.className,
					readout: row?.firstElementChild?.lastElementChild?.className,
				},
				percents: meters.map((meter) =>
				{
					const percent =
						meter.parentElement?.parentElement?.firstElementChild?.lastElementChild?.lastElementChild;
					return {
						text: percent?.textContent,
						className: percent?.className,
						color: (percent as HTMLElement | null | undefined)?.style.color,
					};
				}),
				meters: meters.map((meter) => (
				{
					label: document.getElementById(meter.getAttribute("aria-labelledby") ?? "")?.textContent,
					valueText: meter.getAttribute("aria-valuetext"),
					variant: meter.dataset["variant"],
					wrapper: [meter.parentElement?.className, meter.parentElement?.dataset["variant"]],
					className: meter.className,
					boxShadow: meter.style.boxShadow,
					fill: [
						meter.firstElementChild?.className,
						(meter.firstElementChild as HTMLElement | null)?.style.transform,
					],
				})),
			},
		).toStrictEqual(
			{
				root:
				{
					className:
						"flex flex-col gap-[24px] p-[16px] pt-lg rounded-lg w-[360px] max-w-full card-ring forced-colors:not-focus-visible:outline-1 forced-colors:not-focus-visible:outline-solid forced-colors:not-focus-visible:outline-[CanvasText] outline-none",
					tabIndex: "-1",
				},
				header:
				{
					className: "flex items-center justify-between text-footnote text-primary pb-xs",
					text: "Usage",
					copy:
					{
						label: "Copy report",
						className:
							"inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-r6 text-primary transition-colors hover:bg-fill-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus",
						iconSize: "calc(1.25rem * var(--cds-rem-scale, 1))",
					},
				},
				row:
				{
					className: "flex flex-col gap-0.75",
					top: "flex flex-wrap items-baseline justify-between gap-x-sm",
					label: "min-w-0 text-footnote text-secondary wrap-anywhere",
					readout: "ms-auto flex items-baseline gap-xs text-footnote text-secondary tabular-nums shrink-0",
				},
				percents: [
					{
						text: "80%",
						className: "text-primary",
						color: "var(--color-warning)",
					},
					{
						text: "0%",
						className: "text-muted-as-secondary",
						color: "",
					},
				],
				meters: [
					{
						label: "5-hour limit",
						valueText: `80% · ${fiveHourReset}`,
						variant: "warning",
						wrapper: ["w-full", "warning"],
						className:
							"w-full overflow-hidden rounded-full forced-color-adjust-none forced-colors:bg-[color:Canvas] forced-colors:outline forced-colors:outline-[color:CanvasText] h-2 bg-usage-track-warning",
						boxShadow: "inset 0 0 0 1px var(--color-alpha-1)",
						fill: [
							"h-full w-full rounded-full bg-usage-warning transition-transform duration-200 ease-[cubic-bezier(.165,.84,.44,1)] motion-reduce:transition-none rtl:[--_meter-dir:1]",
							"translateX(calc(var(--_meter-dir, -1) * (100% - min(100%, max(80.0%, 8px)))))",
						],
					},
					{
						label: "Weekly · all models",
						valueText: `0% · ${weekReset}`,
						variant: "accent",
						wrapper: ["w-full", "accent"],
						className:
							"w-full overflow-hidden rounded-full forced-color-adjust-none forced-colors:bg-[color:Canvas] forced-colors:outline forced-colors:outline-[color:CanvasText] h-2 bg-neutral",
						boxShadow: "inset 0 0 0 1px var(--color-alpha-1)",
						fill: [undefined, undefined],
					},
				],
			},
		);
	});

	it("tints 95% with the danger ink and drops a passed reset from the readout", () =>
	{
		renderCard(
			{
				usage:
				{
					...USAGE,
					fiveHour:
					{
						usedPct: 95,
						resetsAt: NOW_S - 60,
					},
					sevenDay: null,
				},
			},
		);
		const meter = screen.getByRole("meter");
		const percent = meter.parentElement?.parentElement?.firstElementChild?.lastElementChild
			?.lastElementChild as HTMLElement;

		expect([
			percent.style.color,
			meter.dataset["variant"],
			meter.className.split(" ").at(-1),
			meter.firstElementChild?.className.includes("bg-usage-danger"),
			percent.parentElement?.textContent,
			meter.getAttribute("aria-valuetext"),
		]).toStrictEqual(["var(--color-danger)", "danger", "bg-usage-track-danger", true, "95%", "95%"]);
	});

	it("shows Loading usage… with no Copy button while the first fetch runs", () =>
	{
		renderCard(
			{
				usage: undefined,
				usageLoading: true,
			},
		);
		const loading = screen.getByText("Loading usage…");

		expect(
			{
				className: loading.className,
				copy: screen.queryAllByRole("button").length,
			},
		).toStrictEqual(
			{
				className: "text-footnote text-muted-as-secondary",
				copy: 0,
			},
		);
	});

	it("shows the error with a Try again button that is busy while retrying", () =>
	{
		const handlers = renderCard(
			{
				usage: undefined,
				usageError: true,
			},
		);
		const resting = screen.getByRole(
			"button",
			{
				name: "Try again",
			},
		);
		fireEvent.click(resting);
		const restingAnatomy = cdsButtonAnatomy(resting);
		cleanup();
		const busyHandlers = renderCard(
			{
				usage: undefined,
				usageError: true,
				retrying: true,
			},
		);
		const retry = screen.getByRole(
			"button",
			{
				name: "Try again",
			},
		);
		// Upstream's busy Try again stays focusable, swallows clicks and announces "Loading usage limits".
		fireEvent.click(retry);
		act(() =>
		{
			vi.advanceTimersByTime(100);
		});

		expect(
			{
				message: screen.getByText("Couldn’t load usage limits").className,
				retried: handlers.onRetry.mock.calls.length,
				resting: restingAnatomy,
				busy:
				{
					busy: retry.getAttribute("aria-busy"),
					ariaDisabled: retry.getAttribute("aria-disabled"),
					disabled: retry.hasAttribute("disabled"),
					anatomy: cdsButtonAnatomy(retry),
					announced: screen.getByText("Loading usage limits").closest("[role=status]")?.parentElement
						?.tagName,
					retried: busyHandlers.onRetry.mock.calls.length,
				},
			},
		).toStrictEqual(
			{
				message: "text-footnote text-muted-as-secondary",
				retried: 1,
				resting: restingCdsButton("secondary", "Try again", "sm"),
				busy:
				{
					busy: "true",
					ariaDisabled: "true",
					disabled: false,
					anatomy:
					{
						...restingCdsButton("secondary", "Try again", "sm"),
						// The spinner overlay.
						others: 1,
					},
					announced: "BODY",
					retried: 0,
				},
			},
		);
	});

	it("announces a Try again that fails again, and says nothing once one succeeds", async () =>
	{
		let settleUsage: (response: Response) => void = () =>
		{
		};
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>(async (input) =>
				String(input) === "/api/usage"
					? new Promise<Response>((resolve) =>
						{
							settleUsage = resolve;
						})
					: new Promise<Response>(() => {}),
			),
		);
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
				<LiveSessionUsageCard sessionId="session-1" />
			</QueryClientProvider>,
		);
		const flush = async () =>
			act(async () =>
			{
				await vi.advanceTimersByTimeAsync(100);
			});
		const state = () => (
		{
			message: screen.queryByText(
				"Couldn’t load usage limits",
				{
					selector: ".text-footnote",
				},
			)?.tagName,
			busy: screen
				.queryByRole(
					"button",
					{
						name: "Try again",
					},
				)
				?.getAttribute("aria-busy"),
			announced: Array.from(document.querySelectorAll("[role=status]"), (region) => region.textContent),
		});
		const settle = async (response: Response) =>
		{
			settleUsage(response);
			await flush();
			return state();
		};
		const retry = async () =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Try again",
					},
				),
			);
			await flush();
			return state();
		};
		const failure = () =>
			new Response(
				"{}",
				{
					status: 500,
				},
			);
		await flush();

		expect(
			{
				firstFailure: await settle(failure()),
				retrying: await retry(),
				secondFailure: await settle(failure()),
				retryingAgain: await retry(),
				success: await settle(Response.json(USAGE)),
			},
		).toStrictEqual(
			{
				firstFailure:
				{
					message: "SPAN",
					busy: null,
					announced: [""],
				},
				retrying:
				{
					message: "SPAN",
					busy: "true",
					announced: ["", "Loading usage limits"],
				},
				secondFailure:
				{
					message: "SPAN",
					busy: null,
					announced: ["Couldn’t load usage limits"],
				},
				retryingAgain:
				{
					message: "SPAN",
					busy: "true",
					announced: ["Couldn’t load usage limits", "Loading usage limits"],
				},
				success:
				{
					message: undefined,
					busy: undefined,
					announced: [],
				},
			},
		);
	});

	it("copies the report, then shows Copied with a check for 1200ms", async () =>
	{
		renderCard(
			{
				usage:
				{
					...USAGE,
					sevenDay: null,
				},
				stats: stats(
					{
						usage:
						{
							[OPUS]:
							{
								input: 1200,
								output: 3000,
								cacheRead: 12_345,
								cacheWrite: 0,
							},
						},
						result:
						{
							costUSD: 3.456,
							apiMs: 600_000,
							wallMs: 1_800_000,
							perModel: {},
						},
					},
				),
				period:
				{
					day: emptyWindow(12),
					week: emptyWindow(340),
				},
			},
		);
		const button = screen.getByRole(
			"button",
			{
				name: "Copy report",
			},
		);
		await act(async () =>
		{
			fireEvent.click(button);
			await Promise.resolve();
		});
		const copied = button.getAttribute("aria-label");
		act(() =>
		{
			vi.advanceTimersByTime(1200);
		});

		expect(
			{
				copied,
				after: button.getAttribute("aria-label"),
				text: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				copied: "Copied",
				after: "Copy report",
				text: [
					[
						[
							"Claude Code usage report (2026-11-06T12:00:00.000Z)",
							`Client: ${navigator.userAgent}`,
							"",
							"Plan limits:",
							`- five_hour: 80% (resets ${new Date((NOW_S + 7500) * 1000).toISOString()})`,
							"",
							"Session:",
							"- Opus 5.5: 1.2K in / 3K out / 12.3K cache read / 0 cache write",
							"- Cost: $3.46 | API 10m | Wall 30m",
							"",
							"Local activity: 12 requests (24h) | 340 (7d)",
						].join("\n"),
					],
				],
			},
		);
	});

	it("says there is no usage data yet with no limits and no stats", () =>
	{
		renderCard(
			{
				usage:
				{
					fiveHour: null,
					sevenDay: null,
					updatedAt: null,
					scoped: null,
				},
			},
		);

		expect(card().textContent).toBe(
			"No usage data yet — plan usage appears once limits load, and session usage after Claude’s first reply",
		);
	});
});

const NO_PLAN: UsageSummary =
{
	fiveHour: null,
	sevenDay: null,
	updatedAt: null,
	scoped: null,
};

function chipRows(): string[][]
{
	const title = screen.getByText("This session");
	const rows = title.nextElementSibling?.children ?? [];
	return [...rows].map((row) => [...row.children].map((chip) => chip.textContent));
}

/** The grid's tabindex, role and label: upstream makes it a labelled tab stop only while it overflows sideways. */
function scrollStop(grid: HTMLElement): (string | null)[]
{
	return [grid.getAttribute("tabindex"), grid.getAttribute("role"), grid.getAttribute("aria-label")];
}

function breakdown():
{
	columns: string;
	cells: string[];
}
{
	const grid = screen.getByText("Breakdown").parentElement!;
	return {
		columns: grid.style.gridTemplateColumns,
		cells: [...grid.children]
			.filter((cell) => cell.getAttribute("aria-hidden") === null)
			.map((cell) => cell.textContent),
	};
}

describe("SessionUsageCard session section", () =>
{
	it("chips Cost, API, Active, Lines, Web searches, family shares and Cache hit in rows of three", () =>
	{
		renderCard(
			{
				usage: NO_PLAN,
				stats: stats(
					{
						usage:
						{
							[OPUS]:
							{
								input: 100,
								output: 50,
								cacheRead: 300,
								cacheWrite: 100,
							},
						},
						result:
						{
							costUSD: 4,
							apiMs: 65_000,
							wallMs: 3_900_000,
							perModel:
							{
								[OPUS]:
								{
									costUSD: 3,
									webSearch: 2,
								},
								[HAIKU]:
								{
									costUSD: 1,
									webSearch: 0,
								},
							},
						},
						lineChanges:
						{
							added: 12,
							removed: 3,
						},
					},
				),
			},
		);
		const firstRow = screen.getByText("This session").nextElementSibling?.firstElementChild;
		const chip = firstRow?.firstElementChild;

		expect(
			{
				rowClass: firstRow?.className,
				chip: [
					chip?.className,
					chip?.firstElementChild?.className,
					chip?.firstElementChild?.firstElementChild?.className,
					chip?.lastElementChild?.className,
				],
				rows: chipRows(),
				lines: [screen.getByText("+12").className, screen.getByText("−3").className],
			},
		).toStrictEqual(
			{
				rowClass:
					"grid grid-cols-3 max-sm:grid-cols-1 gap-x-2.5 py-0.75 text-footnote first:pt-0 border-b-[0.5px] border-alpha-3",
				chip: [
					"inline-flex min-w-0 items-center gap-0.75 whitespace-nowrap",
					"min-w-0 text-secondary",
					"block min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap",
					"shrink-0 tabular-nums text-muted-as-secondary",
				],
				rows: [
					["Cost$4.00", "API1m 5s", "Active1h 5m"],
					["Lines+12 −3", "Web searches2", "Opus75%"],
					["Haiku25%", "Cache hit60%"],
				],
				lines: ["text-git-added", "text-git-removed"],
			},
		);
	});

	it("gives one model a single Breakdown column with no Total or Cost row", () =>
	{
		renderCard(
			{
				usage: NO_PLAN,
				stats: stats(
					{
						usage:
						{
							[OPUS]:
							{
								input: 1200,
								output: 3000,
								cacheRead: 12_345,
								cacheWrite: 999_999,
							},
						},
					},
				),
			},
		);

		const grid = screen.getByText("Breakdown").parentElement!;
		const modelHeader = screen.getByText("Opus 5.5").parentElement!;

		expect(
			{
				wrapper: grid.parentElement?.className,
				grid: grid.className,
				scrollStop: scrollStop(grid),
				modelHeader: [modelHeader.className, modelHeader.firstElementChild?.className],
			},
		).toStrictEqual(
			{
				wrapper: "rounded has-[>:focus-visible]:shadow-focus has-[>:focus-visible]:outline-hidden",
				grid: "grid items-center overflow-x-auto scroll-fade-x whitespace-nowrap tabular-nums focus-visible:outline-hidden gap-x-xs gap-y-0.75 text-footnote",
				scrollStop: [null, null, null],
				modelHeader: [
					"min-w-11 pb-0.5 text-end text-muted-as-secondary",
					"block min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap",
				],
			},
		);
		expect(breakdown()).toStrictEqual(
			{
				columns: "max-content repeat(1, 1fr)",
				cells: [
					"Breakdown",
					"Opus 5.5",
					"Input",
					"1.2K",
					"Output",
					"3K",
					"Cache read",
					"12.3K",
					"Cache write",
					"1M",
				],
			},
		);
	});

	it("adds a Total column for two models sorted by tokens, and a Cost row with – for a model without cost", () =>
	{
		// Wider than its box by more than upstream's 3px slack, so the grid becomes a labelled tab stop.
		vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(404);
		vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
		renderCard(
			{
				usage: NO_PLAN,
				stats: stats(
					{
						usage:
						{
							[HAIKU]:
							{
								input: 1,
								output: 0,
								cacheRead: 0,
								cacheWrite: 0,
							},
							[OPUS]:
							{
								input: 2000,
								output: 0,
								cacheRead: 0,
								cacheWrite: 0,
							},
						},
						result:
						{
							costUSD: 1.5,
							apiMs: 0,
							wallMs: 0,
							perModel:
							{
								[OPUS]:
								{
									costUSD: 1.5,
									webSearch: 0,
								},
							},
						},
					},
				),
			},
		);

		expect(breakdown()).toStrictEqual(
			{
				columns: "max-content repeat(3, 1fr)",
				cells: [
					"Breakdown",
					"Opus 5.5",
					"Haiku 4.5",
					"Total",
					"Input",
					"2K",
					"1",
					"2K",
					"Output",
					"0",
					"0",
					"0",
					"Cache read",
					"0",
					"0",
					"0",
					"Cache write",
					"0",
					"0",
					"0",
					"Cost",
					"$1.50",
					"–",
					"$1.50",
				],
			},
		);
		expect(scrollStop(screen.getByText("Breakdown").parentElement!)).toStrictEqual([
			"0",
			"group",
			"Table, scrolls sideways",
		]);
	});

	it("notes inaccurate costs when the cost-state saw an unknown model", () =>
	{
		renderCard(
			{
				usage: NO_PLAN,
				stats: stats(
					{
						result:
						{
							costUSD: 0,
							apiMs: 0,
							wallMs: 0,
							perModel: {},
						},
						hasUnknownModelCost: true,
					},
				),
			},
		);

		expect(screen.getByText("Costs may be inaccurate due to usage of unknown models.").className).toBe(
			"text-footnote text-muted-as-secondary",
		);
	});
});

describe("SessionUsageCard attribution", () =>
{
	const tokens =
	{
		[OPUS]:
		{
			input: 1,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
	};
	const seven = stats(
		{
			usage: tokens,
			attribution:
			{
				skills: [
					{
						name: "review",
						pct: 20,
					},
					{
						name: "plan",
						pct: 3,
					},
				],
				subagents: [
					{
						name: "Explore",
						pct: 15,
					},
					{
						name: "general-purpose",
						pct: 4,
					},
				],
				mcpServers: [
					{
						name: "github",
						pct: 30,
					},
					{
						name: "linear",
						pct: 2,
					},
					{
						name: "slack",
						pct: 1,
					},
				],
			},
		},
	);

	function rows(): string[]
	{
		const header = screen.getByText("What’s contributing (this session)");
		const list = header.nextElementSibling as HTMLElement;
		return [...list.children].map((row) => row.textContent);
	}

	it("lists the first five rows by share, then Show 2 more toggles to Show less", () =>
	{
		renderCard(
			{
				usage: NO_PLAN,
				stats: seven,
			},
		);
		const first = rows();
		const more = screen.getByRole(
			"button",
			{
				name: "Show 2 more",
			},
		);
		const collapsed = [more.getAttribute("aria-expanded"), cdsButtonAnatomy(more)];
		fireEvent.click(more);
		const name = screen.getByText("github");
		const row = name.closest('[class~="gap-1.25"]');
		const label = row?.firstElementChild;
		const trigger = label?.firstElementChild;
		const meter = row?.children[1]?.firstElementChild;
		const header = screen.getByText("What’s contributing (this session)");

		expect(
			{
				first,
				collapsed,
				expanded: rows(),
				expandedToggle: [more.getAttribute("aria-expanded"), cdsButtonAnatomy(more)],
				section: [
					header.parentElement?.parentElement?.className,
					header.parentElement?.className,
					header.className,
				],
				row:
				{
					className: row?.className,
					label: label?.className,
					trigger: [trigger?.tagName, trigger?.className],
					name: [name.className, name.getAttribute("dir")],
					srCategory: [name.nextElementSibling?.className, name.nextElementSibling?.textContent],
					shownCategory: [
						label?.lastElementChild?.className,
						label?.lastElementChild?.getAttribute("aria-hidden"),
						label?.lastElementChild?.textContent,
					],
					meter: [
						meter?.getAttribute("data-size"),
						meter?.parentElement?.className,
						meter?.className.split(" ").at(-1),
						meter?.firstElementChild?.className.split(" ")[3],
						(meter?.firstElementChild as HTMLElement | null | undefined)?.style.transform,
					],
					share: row?.lastElementChild?.className,
				},
			},
		).toStrictEqual(
			{
				first: [
					"githubMCPMCPShare 30%",
					"/reviewSkillSkillShare 20%",
					"ExploreSubagentSubagentShare 15%",
					"general-purposeSubagentSubagentShare 4%",
					"/planSkillSkillShare 3%",
					"Show 2 more",
				],
				collapsed: ["false", restingCdsButton("ghost", "Show 2 more", "sm", "-ms-1.5 self-start")],
				expanded: [
					"githubMCPMCPShare 30%",
					"/reviewSkillSkillShare 20%",
					"ExploreSubagentSubagentShare 15%",
					"general-purposeSubagentSubagentShare 4%",
					"/planSkillSkillShare 3%",
					"linearMCPMCPShare 2%",
					"slackMCPMCPShare 1%",
					"Show less",
				],
				expandedToggle: ["true", restingCdsButton("ghost", "Show less", "sm", "-ms-1.5 self-start")],
				section: ["flex flex-col gap-1.25 text-footnote text-secondary", "flex flex-col gap-md", ""],
				row:
				{
					className: "flex items-center gap-1.25",
					label: "flex items-center gap-x-1 flex-1 min-w-0 max-sm:flex-wrap @max-[320px]:flex-wrap",
					trigger: ["BUTTON", "min-w-0 cursor-help text-start text-primary"],
					name: [
						"-mb-1 block pb-1 truncate max-sm:whitespace-normal max-sm:wrap-anywhere @max-[320px]:whitespace-normal @max-[320px]:wrap-anywhere [text-align:-webkit-match-parent] supports-[text-align:match-parent]:[text-align:match-parent]",
						"auto",
					],
					srCategory: ["sr-only select-none", "MCP"],
					shownCategory: ["shrink-0", "true", "MCP"],
					meter: [
						"sm",
						"w-20 shrink-0",
						"bg-upstream-accent-pressed",
						"bg-fill-accent",
						"translateX(calc(var(--_meter-dir, -1) * (100% - min(100%, max(30.0%, 4px)))))",
					],
					share: "tabular-nums text-end min-w-11 shrink-0 whitespace-nowrap",
				},
			},
		);
	});

	it("tips the top MCP server with Open MCP servers, and a top subagent with no button", () =>
	{
		const handlers = renderCard(
			{
				usage: NO_PLAN,
				stats: seven,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open MCP servers",
				},
			),
		);
		const tipLabel = screen.getByText("Tip");
		const mcpTip = tipLabel.nextElementSibling?.textContent;
		const tipClasses = [
			tipLabel.parentElement?.parentElement?.className,
			tipLabel.parentElement?.className,
			tipLabel.className,
			tipLabel.nextElementSibling?.className,
		];
		cleanup();
		renderCard(
			{
				usage: NO_PLAN,
				stats: stats(
					{
						usage: tokens,
						attribution:
						{
							skills: [],
							subagents: [
								{
									name: "Explore",
									pct: 40,
								},
							],
							mcpServers: [
								{
									name: "github",
									pct: 9,
								},
							],
						},
					},
				),
			},
		);

		expect(
			{
				opened: handlers.onOpenMcpServers.mock.calls.length,
				mcpTip,
				tipClasses,
				subagentTip: screen.getByText("Tip").nextElementSibling?.textContent,
				subagentButton: screen.queryByRole(
					"button",
					{
						name: "Open MCP servers",
					},
				),
			},
		).toStrictEqual(
			{
				opened: 1,
				mcpTip: "MCP tool results stay in context for the rest of the session. Compacting clears them, or you can turn off servers you don’t need.",
				tipClasses: ["flex flex-col gap-sm pt-[12px]", "flex flex-col gap-1.25", "text-primary", ""],
				subagentTip:
					"Each subagent runs its own requests. Consider a cheaper model for simple subagents, or tighten their prompts.",
				subagentButton: null,
			},
		);
	});
	const period: PeriodUsage =
	{
		day:
		{
			requestCount: 10,
			sessionCount: 3,
			behaviors: [
				{
					key: "subagent_heavy",
					pct: 40,
					count: 1,
				},
				{
					key: "cache_miss",
					pct: 12,
					count: 1,
				},
				{
					key: "long_context",
					pct: 5,
					count: 1,
				},
			],
			agents: [
				{
					name: "Explore",
					pct: 30,
				},
			],
			skills: [
				{
					name: "review",
					pct: 20,
				},
			],
			plugins: [
				{
					name: "tools",
					pct: 18,
				},
			],
			mcpServers: [],
			recommendations: [],
			models: [
				{
					name: "claude-opus-5-5",
					pct: 100,
				},
			],
		},
		week: emptyWindow(0),
	};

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
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(0);
		});
		fireEvent.click(
			within(screen.getByRole("menu")).getByRole(
				"menuitemradio",
				{
					name: item,
				},
			),
		);
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(0);
		});
	}

	function section(): string[]
	{
		const body = screen.getByText("What’s using your usage limits?").parentElement?.nextElementSibling;
		return [...(body?.children ?? [])].map((child) => child.textContent);
	}

	function pickers(): (string | null)[]
	{
		return ["Contribution scope", "Filter sources by category"].map(
			(name) =>
				screen.getByRole(
					"button",
					{
						name,
					},
				).textContent,
		);
	}

	it("adds upstream's What's using header with scope and category pickers when period windows exist", async () =>
	{
		renderCard(
			{
				usage: NO_PLAN,
				stats: seven,
				period,
			},
		);
		const header = screen.getByText("What’s using your usage limits?");
		const headerClasses = [
			header.parentElement?.parentElement?.className,
			header.parentElement?.className,
			header.className,
			header.nextElementSibling?.className,
		];
		const session =
		{
			pickers: pickers(),
			section: section(),
		};
		await pick("Filter sources by category", "MCP");
		const mcp =
		{
			pickers: pickers(),
			section: section(),
		};
		await pick("Contribution scope", "24h");
		const behaviour = screen.getByText("40%").parentElement;
		const day =
		{
			pickers: pickers(),
			section: section(),
			behaviour: [
				behaviour?.parentElement?.className,
				behaviour?.className,
				behaviour?.firstElementChild?.className,
			],
		};
		await pick("Filter sources by category", "Plugins");
		const plugins =
		{
			pickers: pickers(),
			section: section(),
		};
		await pick("Contribution scope", "7d");
		const week =
		{
			pickers: pickers(),
			section: section(),
		};

		expect(
			{
				headerClasses,
				session,
				mcp,
				day,
				plugins,
				week,
			},
		).toStrictEqual(
			{
				headerClasses: [
					"flex flex-col gap-1.25 text-footnote text-secondary",
					"flex items-center justify-between gap-1.25",
					"text-primary min-w-0",
					"flex items-center gap-0.75 shrink-0",
				],
				session:
				{
					pickers: ["This session", "All"],
					section: [
						"githubMCPMCPShare 30%/reviewSkillSkillShare 20%ExploreSubagentSubagentShare 15%general-purposeSubagentSubagentShare 4%/planSkillSkillShare 3%Show 2 more",
						"TipMCP tool results stay in context for the rest of the session. Compacting clears them, or you can turn off servers you don’t need.Open MCP servers",
					],
				},
				mcp:
				{
					pickers: ["This session", "MCP"],
					section: [
						"githubShare 30%linearShare 2%slackShare 1%",
						"TipMCP tool results stay in context for the rest of the session. Compacting clears them, or you can turn off servers you don’t need.Open MCP servers",
					],
				},
				day:
				{
					pickers: ["24h", "All"],
					section: [
						"Last 24h · approximate, overlapping measures · this machine only, excludes claude.ai",
						"40%came from subagent-heavy sessions12%hit a >100k-token cache miss",
						"ExploreSubagentSubagentShare 30%/reviewSkillSkillShare 20%toolsPluginPluginShare 18%",
						"TipEach subagent runs its own requests. Be deliberate about spawning them, and consider configuring a cheaper model for simpler subagents.",
					],
					behaviour: [
						"flex flex-col gap-1",
						"flex items-baseline gap-1 w-fit",
						"min-w-11 shrink-0 whitespace-nowrap text-primary tabular-nums",
					],
				},
				plugins:
				{
					pickers: ["24h", "Plugins"],
					section: [
						"Last 24h · approximate, overlapping measures · this machine only, excludes claude.ai",
						"40%came from subagent-heavy sessions12%hit a >100k-token cache miss",
						"toolsShare 18%",
						"TipEach subagent runs its own requests. Be deliberate about spawning them, and consider configuring a cheaper model for simpler subagents.",
					],
				},
				week:
				{
					pickers: ["7d", "All"],
					section: [
						"Last 7d · approximate, overlapping measures · this machine only, excludes claude.ai",
						"No local activity in this window.",
					],
				},
			},
		);
	});

	it("opens on 24h when the session has no attribution, and says when nothing passes 10%", async () =>
	{
		renderCard(
			{
				usage: NO_PLAN,
				stats: stats(
					{
						usage: tokens,
					},
				),
				period:
				{
					...period,
					week:
					{
						...period.week,
						requestCount: 4,
						behaviors: [
							{
								key: "cron",
								pct: 9,
								count: 1,
							},
						],
					},
				},
			},
		);
		const day = pickers();
		await pick("Contribution scope", "7d");
		const week = section();
		await pick("Contribution scope", "This session");

		expect(
			{
				day,
				week,
				session: section(),
			},
		).toStrictEqual(
			{
				day: ["24h", "All"],
				week: [
					"Last 7d · approximate, overlapping measures · this machine only, excludes claude.ai",
					"Nothing over 10% in this period. Try the other window.",
				],
				session: [
					"Nothing attributed in this session yet. Subagent, skill, and MCP activity shows up here as the session runs.",
				],
			},
		);
	});

	it("shows recommendations in place of the heads and Tip, and wires the Tip's compact (after a transcript snap) and new-session actions", async () =>
	{
		const log: string[] = [];
		const onCompact = () => void log.push("compact");
		const onNewSession = () => void log.push("new session");
		const onSnap = () => void log.push("snap");
		document.body.addEventListener(TRANSCRIPT_SNAP_TO_END_EVENT, onSnap);
		renderCard(
			{
				usage: NO_PLAN,
				stats: stats(
					{
						usage: tokens,
					},
				),
				onCompact,
				onNewSession,
				period:
				{
					day:
					{
						...emptyWindow(10),
						behaviors: [
							{
								key: "cache_miss",
								pct: 42,
								count: 1,
							},
						],
						recommendations: [
							{
								key: "cache_miss",
								pct: 42,
								title: "Compact before you step away",
								detail: "run /compact",
							},
							{
								key: "agent",
								pct: 12,
								title: 'Check which model "Explore" subagents use',
							},
						],
						// Upstream draws Fix only when its intl catalog holds 5zdm84, which the live one lacks.
						fix:
						{
							keys: ["agent"],
							prompt: "Fix what /usage flagged.",
						},
					},
					week:
					{
						...emptyWindow(30),
						behaviors: [
							{
								key: "long_context",
								pct: 55,
								count: 1,
							},
							{
								key: "cache_miss",
								pct: 20,
								count: 1,
							},
						],
					},
				},
			},
		);
		const pct = screen.getByText("42%");
		const recommendation = pct.parentElement;
		const day =
		{
			section: section(),
			classes: [
				recommendation?.parentElement?.parentElement?.className,
				recommendation?.parentElement?.className,
				recommendation?.className,
				pct.className,
				pct.nextElementSibling?.className,
				pct.nextElementSibling?.lastElementChild?.className,
				recommendation?.parentElement?.nextElementSibling?.className,
			],
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Compact this session",
				},
			),
		);
		await pick("Contribution scope", "7d");
		const week = section();
		const buttons = screen.getAllByRole("button").filter((button) => button.textContent.endsWith("session"));
		for (const button of buttons) fireEvent.click(button);
		document.body.removeEventListener(TRANSCRIPT_SNAP_TO_END_EVENT, onSnap);

		expect(
			{
				day,
				week,
				buttons: buttons.map(cdsButtonAnatomy),
				log,
			},
		).toStrictEqual(
			{
				day:
				{
					section: [
						"Last 24h · approximate, overlapping measures · this machine only, excludes claude.ai",
						'42%Compact before you step away · run /compact12%Check which model "Explore" subagents useCompact this session',
					],
					classes: [
						"flex flex-col gap-md",
						"flex flex-col gap-sm",
						"flex items-baseline gap-1",
						"w-[36px] shrink-0 text-footnote text-primary tabular-nums",
						"min-w-0 text-footnote text-primary break-words",
						"text-muted-as-secondary",
						"flex gap-1",
					],
				},
				week: [
					"Last 7d · approximate, overlapping measures · this machine only, excludes claude.ai",
					"55%ran above 150k context20%hit a >100k-token cache miss",
					"TipLonger sessions cost more, even when cached. Compact mid-task, and start a new session when you switch tasks.Compact this sessionNew session",
				],
				buttons: [
					restingCdsButton("secondary", "Compact this session", "sm"),
					restingCdsButton("secondary", "New session", "sm"),
				],
				log: ["snap", "compact", "snap", "compact", "new session"],
			},
		);
	});
});
