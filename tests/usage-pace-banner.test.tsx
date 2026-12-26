// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {ResetCountdown} from "../src/components/reset-countdown";
import {InRegionContext} from "../src/components/composer-notice-context";
import {type HeldNotice, UsageHeldBand, UsageLimitBand, UsagePaceBand} from "../src/components/usage-pace-banner";
import
{
	approachingLimit,
	formatPaceBannerReset,
	limitReached,
	paceState,
	usageBand,
	weeklyAheadOfPace,
	type UsageSummary,
} from "../src/lib/usage";
import {readUsageBandDismissals, writeUsageBandDismissal} from "../src/lib/usage-pace-dismissal";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

afterEach(cleanup);

const HOUR = 3600;
const DAY = 24 * HOUR;
const NOW_MS = Date.UTC(2026, 8, 30, 12, 0);
const NOW_SECONDS = NOW_MS / 1000;

function summary(weekly: [number, number] | null, session: [number, number] | null = null): UsageSummary
{
	const toWindow = (window: [number, number] | null) =>
		window === null
			? null
			:
				{
					usedPct: window[0],
					resetsAt: NOW_SECONDS + window[1],
				};
	return {
		fiveHour: toWindow(session),
		sevenDay: toWindow(weekly),
		updatedAt: new Date(NOW_MS).toISOString(),
		scoped: null,
	};
}

describe("weeklyAheadOfPace", () =>
{
	it.each([
		{
			name: "29% used a day into the week",
			usage: summary([29, 6 * DAY]),
			expected: true,
		},
		{
			name: "10% used halfway through the week",
			usage: summary([10, 3.5 * DAY]),
			expected: false,
		},
		{
			name: "only the session window is ahead",
			usage: summary([10, 3.5 * DAY], [90, HOUR]),
			expected: false,
		},
		{
			name: "the weekly limit is already hit",
			usage: summary([100, 6 * DAY]),
			expected: false,
		},
		{
			name: "no weekly window",
			usage: summary(null, [90, HOUR]),
			expected: false,
		},
		{
			name: "5% used 7.5h into the week (fresh)",
			usage: summary([5, 7 * DAY - 7.5 * HOUR]),
			expected: false,
		},
		{
			name: "9% used 3 days in, running out before the reset (fresh)",
			usage: summary([9, 4 * DAY]),
			expected: false,
		},
		{
			name: "20% used 6h into the week (early)",
			usage: summary([20, 7 * DAY - 6 * HOUR]),
			expected: false,
		},
		{
			name: "40% used 2 days into the week (heads up)",
			usage: summary([40, 5 * DAY]),
			expected: true,
		},
		{
			name: "75% used 3 days in is past the 70% ceiling",
			usage: summary([75, 4 * DAY]),
			expected: false,
		},
	])("$name", ({usage, expected}) =>
	{
		expect(weeklyAheadOfPace(usage, NOW_MS)).toBe(expected);
	});
});

describe("paceState", () =>
{
	const window = (usedPct: number, resetsInSeconds: number) => (
	{
		usedPct,
		resetsAt: NOW_SECONDS + resetsInSeconds,
	});
	const resetsAtMs = NOW_MS + 4 * DAY * 1000;

	it.each([
		{
			name: "limit_hit at 100%",
			usedPct: 100.4,
			expected:
			{
				state: "limit_hit",
				percent: 100,
				resetsAtMs,
			},
		},
		{
			name: "zero at 0%",
			usedPct: 0.2,
			expected:
			{
				state: "zero",
				percent: 0,
				resetsAtMs,
			},
		},
		{
			name: "zero when negative",
			usedPct: -3,
			expected:
			{
				state: "zero",
				percent: 0,
				resetsAtMs,
			},
		},
		{
			name: "fresh below 10%",
			usedPct: 9.4,
			expected:
			{
				state: "fresh",
				percent: 9,
				resetsAtMs,
			},
		},
		{
			name: "on_track when the run-out is after the reset",
			usedPct: 20,
			expected:
			{
				state: "on_track",
				percent: 20,
				resetsAtMs,
			},
		},
		{
			name: "heads_up when the run-out lands before the reset",
			usedPct: 60,
			expected:
			{
				state: "heads_up",
				percent: 60,
				runsOutAtMs: NOW_MS + 2 * DAY * 1000,
				resetsAtMs,
			},
		},
	])("$name", ({usedPct, expected}) =>
	{
		expect(paceState(window(usedPct, 4 * DAY), NOW_MS)).toStrictEqual(expected);
	});

	it("is early before 12h into the window", () =>
	{
		const resetsIn = 7 * DAY - 11 * HOUR;
		expect(paceState(window(50, resetsIn), NOW_MS)).toStrictEqual(
			{
				state: "early",
				percent: 50,
				resetsAtMs: NOW_MS + resetsIn * 1000,
			},
		);
	});

	it("is early when the reset has already passed", () =>
	{
		expect(paceState(window(50, -HOUR), NOW_MS)).toStrictEqual(
			{
				state: "early",
				percent: 50,
				resetsAtMs: null,
			},
		);
	});
});

describe("approachingLimit", () =>
{
	it.each([
		{
			name: "under 70% everywhere",
			usage: summary([69, 4 * DAY], [69, HOUR]),
			expected: null,
		},
		{
			name: "weekly at 72%",
			usage: summary([72, 4 * DAY]),
			expected:
			{
				window: "7d",
				headline: "Approaching weekly usage limit",
				resetsAt: NOW_SECONDS + 4 * DAY,
				threshold: 70,
			},
		},
		{
			name: "weekly at 91% uses the 90 threshold",
			usage: summary([91, 4 * DAY]),
			expected:
			{
				window: "7d",
				headline: "Approaching weekly usage limit",
				resetsAt: NOW_SECONDS + 4 * DAY,
				threshold: 90,
			},
		},
		{
			name: "session at 80% while the weekly window is not approaching",
			usage: summary([40, 4 * DAY], [80, HOUR]),
			expected:
			{
				window: "5h",
				headline: "Approaching session usage limit",
				resetsAt: NOW_SECONDS + HOUR,
				threshold: 70,
			},
		},
		{
			name: "weekly wins over the session",
			usage: summary([75, 4 * DAY], [95, HOUR]),
			expected:
			{
				window: "7d",
				headline: "Approaching weekly usage limit",
				resetsAt: NOW_SECONDS + 4 * DAY,
				threshold: 70,
			},
		},
		{
			name: "a spent window is the reached band's, not this one",
			usage: summary([100, 4 * DAY]),
			expected: null,
		},
		{
			name: "a window whose reset has passed",
			usage: summary([80, -HOUR]),
			expected: null,
		},
	])("$name", ({usage, expected}) =>
	{
		expect(approachingLimit(usage, NOW_MS)).toStrictEqual(expected);
	});
});

describe("usageBand", () =>
{
	const weeklyReset = NOW_SECONDS + 4 * DAY;

	it("shows the on-pace band when ahead of pace and never dismissed", () =>
	{
		expect(usageBand(summary([29, 6 * DAY]), NOW_MS, {})).toStrictEqual(
			{
				kind: "pace",
				window: "7d",
				headline: "On pace to hit your weekly limit early",
				usedPct: 29,
				resetsAt: NOW_SECONDS + 6 * DAY,
				threshold: -1,
			},
		);
	});

	it("shows nothing when behind pace", () =>
	{
		expect(usageBand(summary([10, 3.5 * DAY]), NOW_MS, {})).toBeNull();
	});

	it("shows the approaching band at 72% weekly", () =>
	{
		expect(usageBand(summary([72, 4 * DAY]), NOW_MS, {})).toStrictEqual(
			{
				kind: "approaching",
				window: "7d",
				headline: "Approaching weekly usage limit",
				resetsAt: weeklyReset,
				threshold: 70,
			},
		);
	});

	it("hides a dismissed band until a higher threshold is crossed", () =>
	{
		const dismissed =
		{
			"7d":
			{
				validUntil: weeklyReset,
				threshold: 70,
			},
		};
		expect(
			{
				at72: usageBand(summary([72, 4 * DAY]), NOW_MS, dismissed),
				at91: usageBand(summary([91, 4 * DAY]), NOW_MS, dismissed)?.threshold,
			},
		).toStrictEqual(
			{
				at72: null,
				at91: 90,
			},
		);
	});

	it("shows a dismissed band again once the window resets", () =>
	{
		const dismissed =
		{
			"7d":
			{
				validUntil: weeklyReset,
				threshold: 70,
			},
		};
		expect(usageBand(summary([72, 11 * DAY]), NOW_MS, dismissed)?.kind).toBe("approaching");
	});

	it("shows the approaching band after the on-pace band was dismissed", () =>
	{
		const dismissed =
		{
			"7d":
			{
				validUntil: weeklyReset,
				threshold: -1,
			},
		};
		expect(
			{
				pace: usageBand(summary([40, 4 * DAY]), NOW_MS, dismissed),
				approaching: usageBand(summary([72, 4 * DAY]), NOW_MS, dismissed)?.kind,
			},
		).toStrictEqual(
			{
				pace: null,
				approaching: "approaching",
			},
		);
	});

	it("keeps a session dismissal from hiding the weekly band", () =>
	{
		const dismissed =
		{
			"5h":
			{
				validUntil: weeklyReset,
				threshold: 90,
			},
		};
		expect(usageBand(summary([72, 4 * DAY]), NOW_MS, dismissed)?.kind).toBe("approaching");
	});
});

describe("formatPaceBannerReset", () =>
{
	it("formats the weekly reset with weekday, month, day and time", () =>
	{
		const otherDay = Date.UTC(2026, 9, 1, 12, 0);
		expect(formatPaceBannerReset(Date.UTC(2026, 9, 6, 4, 0) / 1000, otherDay, "UTC")).toBe(
			"Resets Tue, Oct 6, 4:00 AM",
		);
	});

	it("reads 'Resets at 5:40 PM' on the reset's own day, as upstream does", () =>
	{
		const morning = Date.UTC(2026, 9, 14, 9, 0);
		expect(formatPaceBannerReset(Date.UTC(2026, 9, 14, 17, 40) / 1000, morning, "UTC")).toBe("Resets at 5:40 PM");
	});
});

describe("usage band dismissal storage", () =>
{
	beforeEach(() =>
	{
		localStorage.clear();
	});

	it("round-trips a per-window dismissal", () =>
	{
		expect(readUsageBandDismissals()).toStrictEqual({});
		writeUsageBandDismissal(
			"7d",
			{
				validUntil: NOW_SECONDS + DAY,
				threshold: 70,
			},
		);
		writeUsageBandDismissal(
			"5h",
			{
				validUntil: NOW_SECONDS + HOUR,
				threshold: 90,
			},
		);
		expect(readUsageBandDismissals()).toStrictEqual(
			{
				"7d":
				{
					validUntil: NOW_SECONDS + DAY,
					threshold: 70,
				},
				"5h":
				{
					validUntil: NOW_SECONDS + HOUR,
					threshold: 90,
				},
			},
		);
	});

	it("treats corrupt storage as never dismissed", () =>
	{
		localStorage.setItem("ccp-usage-band-dismissed", "not json");
		expect(readUsageBandDismissals()).toStrictEqual({});
	});
});

describe("UsagePaceBand", () =>
{
	it("renders the upstream band text and dismisses", () =>
	{
		const onDismiss = vi.fn<() => void>();
		render(<UsagePaceBand usedPct={29} resetText="Resets Tue, Oct 6, 4:00 AM" onDismiss={onDismiss} />);

		const band = screen.getByRole("status");
		expect(band.textContent).toBe("On pace to hit your weekly limit early29% used · Resets Tue, Oct 6, 4:00 AM");
		const headline = screen.getByText("On pace to hit your weekly limit early");
		const detail = screen.getByText("29% used · Resets Tue, Oct 6, 4:00 AM");
		const words = detail.parentElement;
		const dismiss = screen.getByRole(
			"button",
			{
				name: "Dismiss",
			},
		);
		// Upstream's band shell `uc`: icon slot, wrapping body > words (10px gap), Dismiss slot.
		expect(
			{
				ariaLive: band.getAttribute("aria-live"),
				band: band.className,
				icon: band.firstElementChild?.className,
				glyph:
				{
					className: band.firstElementChild?.firstElementChild?.getAttribute("class"),
					size: band.firstElementChild?.firstElementChild?.getAttribute("style"),
					paths: [...(band.firstElementChild?.querySelectorAll("path") ?? [])].map((path) =>
						path.getAttribute("d"),
					),
				},
				body: words?.parentElement?.parentElement?.className,
				wordsWrapper: words?.parentElement?.className,
				words: words?.className,
				headline: headline.className,
				detail: detail.className,
				dismissWrapper: dismiss.parentElement?.className,
				dismiss: dismiss.className,
			},
		).toStrictEqual(
			{
				ariaLive: "polite",
				band: "flex gap-[5px] w-full min-h-[40px] p-[8px] rounded-r7 bg-alpha-1 items-start py-[calc((40px-1lh)/2)] text-body usage-band-enter",
				icon: "flex h-[1lh] shrink-0 items-center",
				glyph:
				{
					className: "text-muted-as-secondary",
					size: "flex-shrink: 0; font-size: calc(1rem * var(--cds-rem-scale, 1));",
					paths: USAGE_GAUGE_MIDDLE,
				},
				body: "flex min-w-0 flex-1 flex-wrap gap-x-[8px] gap-y-[8px] items-start",
				wordsWrapper: "min-w-0 max-w-full flex-auto",
				words: "flex flex-wrap items-baseline gap-x-2.5 gap-y-0.75",
				headline: "min-w-0 text-primary",
				detail: "min-w-0 text-ink-muted",
				dismissWrapper: "ms-1.25 flex h-[1lh] shrink-0 items-center",
				dismiss:
					"inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-alpha-1 hover:text-primary cursor-pointer",
			},
		);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Dismiss",
				},
			),
		);
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});
});

describe("UsagePaceBand approaching", () =>
{
	it("renders the approaching headline and reset with no percent", () =>
	{
		render(
			<UsagePaceBand
				headline="Approaching weekly usage limit"
				resetText="Resets Tue, Oct 27, 4:00 AM"
				onDismiss={() =>
				{
				}}
			/>,
		);
		expect(screen.getByRole("status").textContent).toBe(
			"Approaching weekly usage limitResets Tue, Oct 27, 4:00 AM",
		);
	});
});

describe("usage limit reached", () =>
{
	it("names the exhausted window still before its reset, weekly first, as upstream's composer banner", () =>
	{
		expect([
			limitReached(summary([100, 6 * DAY]), NOW_MS),
			limitReached(summary([40, 6 * DAY], [100, HOUR]), NOW_MS),
			limitReached(summary([100, -HOUR]), NOW_MS),
			limitReached(summary([99, 6 * DAY]), NOW_MS),
		]).toStrictEqual([
			{
				headline: "Weekly limit reached",
				resetsAt: NOW_SECONDS + 6 * DAY,
			},
			{
				headline: "Session limit reached",
				resetsAt: NOW_SECONDS + HOUR,
			},
			null,
			null,
		]);
	});

	it("draws the exceeded band in danger ink with the reset countdown and no dismiss", () =>
	{
		vi.useFakeTimers();
		vi.setSystemTime(Date.UTC(2026, 9, 20, 16, 0));
		try
		{
			render(<UsageLimitBand headline="Weekly limit reached" resetsAt={Date.UTC(2026, 9, 20, 18, 0) / 1000} />);
			const band = screen.getByRole("status");
			const headline = screen.getByText("Weekly limit reached");
			const detail = screen.getByText("Resets at 6:00 PM");
			expect(
				{
					text: band.textContent,
					icon: band.firstElementChild?.firstElementChild?.getAttribute("class"),
					glyph: [...(band.firstElementChild?.querySelectorAll("path") ?? [])].map((path) =>
						path.getAttribute("d"),
					),
					headline: headline.className,
					detail: detail.parentElement?.className,
					dismiss: screen.queryByRole(
						"button",
						{
							name: "Dismiss",
						},
					),
				},
			).toStrictEqual(
				{
					text: "Weekly limit reachedResets at 6:00 PM",
					icon: "text-danger",
					glyph: USAGE_GAUGE_HIGH,
					headline: "min-w-0 text-danger-000",
					detail: "min-w-0 text-ink-muted",
					dismiss: null,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});
});

describe("usage limit band with held messages", () =>
{
	const NOW = Date.UTC(2026, 9, 20, 16, 0);
	const RESETS_AT = Date.UTC(2026, 9, 20, 18, 0) / 1000;

	function held(overrides: Partial<HeldNotice> = {}): HeldNotice
	{
		return {
			count: 2,
			willAutoSend: true,
			resetsAt: RESETS_AT,
			archived: false,
			flushing: false,
			sendAnyway: vi.fn<() => void>(),
			...overrides,
		};
	}

	function bandState()
	{
		const band = screen.getByRole("status");
		const sendAnyway = screen.getByRole(
			"button",
			{
				name: "Send anyway",
			},
		);
		return {
			text: band.textContent,
			sendAnyway:
			{
				disabled: sendAnyway.hasAttribute("disabled"),
				busy: sendAnyway.getAttribute("aria-busy"),
			},
		};
	}

	beforeEach(() =>
	{
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
	});

	afterEach(() =>
	{
		vi.useRealTimers();
	});

	it("appends the held count to the reset and offers a Send anyway link that flushes", () =>
	{
		const notice = held();
		render(<UsageLimitBand headline="Weekly limit reached" resetsAt={RESETS_AT} held={notice} />);
		const before = bandState();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Send anyway",
				},
			),
		);
		expect(
			{
				before,
				flushed: vi.mocked(notice.sendAnyway).mock.calls.length,
			},
		).toStrictEqual(
			{
				before:
				{
					text: "Weekly limit reachedResets at 6:00 PM · 2 held messages will send automaticallySend anyway",
					sendAnyway:
					{
						disabled: false,
						busy: null,
					},
				},
				flushed: 1,
			},
		);
	});

	it("reads the held count without auto-send, busy while flushing", () =>
	{
		render(
			<UsageLimitBand
				headline="Weekly limit reached"
				resetsAt={RESETS_AT}
				held={held(
					{
						count: 1,
						willAutoSend: false,
						flushing: true,
					},
				)}
			/>,
		);
		expect(bandState()).toStrictEqual(
			{
				text: "Weekly limit reachedResets at 6:00 PM · 1 message heldSend anyway",
				sendAnyway:
				{
					disabled: true,
					busy: "true",
				},
			},
		);
	});

	it("replaces the detail with the archived copy and disables Send anyway", () =>
	{
		render(
			<UsageLimitBand
				headline="Weekly limit reached"
				resetsAt={RESETS_AT}
				held={held(
					{
						archived: true,
					},
				)}
			/>,
		);
		expect(bandState()).toStrictEqual(
			{
				text: "Weekly limit reachedThis session is archived, so held messages won’t send. Unarchive it to send them.Send anyway",
				sendAnyway:
				{
					disabled: true,
					busy: null,
				},
			},
		);
	});

	it("draws the standalone held band with the parked bar's band props when no limit band shows", () =>
	{
		const notice = held();
		const {rerender} = render(<UsageHeldBand held={notice} />);
		const band = screen.getByRole("status");
		const sendAnyway = screen.getByRole(
			"button",
			{
				name: "Send anyway",
			},
		);
		fireEvent.click(sendAnyway);
		const resting =
		{
			text: band.textContent,
			icon: band.querySelector("svg"),
			sendAnyway: cdsButtonAnatomy(sendAnyway),
		};
		rerender(
			<UsageHeldBand
				held={
				{
					...notice,
					flushing: true,
				}}
			/>,
		);
		fireEvent.click(sendAnyway);
		expect(
			{
				resting,
				flushing:
				{
					...bandState().sendAnyway,
					anatomy: cdsButtonAnatomy(sendAnyway),
				},
				flushed: vi.mocked(notice.sendAnyway).mock.calls.length,
			},
		).toStrictEqual(
			{
				resting:
				{
					text: "You hit your usage limit. Held messages will send when it resets.Resets at 6:00 PMSend anyway",
					icon: null,
					sendAnyway: restingCdsButton("secondary", "Send anyway", "sm", "shrink-0"),
				},
				flushing:
				{
					disabled: true,
					busy: "true",
					anatomy:
					{
						...restingCdsButton("secondary", "Send anyway", "sm", "shrink-0"),
						// The spinner overlay.
						others: 1,
					},
				},
				flushed: 1,
			},
		);
	});
});

/*
 * The UsageGauge glyphs' shared dial, redrawn as strokes on upstream's measured geometry: a 266° arc and a hub
 * at (12, 13.2); the needle points up (Middle) or 30° below horizontal toward the dial's high end (High).
 */
const USAGE_GAUGE_ARC = "M5.94 19.66a8.86 8.86 0 1 1 12.12 0";
const USAGE_GAUGE_HUB = "M13.15 13.2a1.15 1.15 0 1 1-2.3 0 1.15 1.15 0 0 1 2.3 0Z";
const USAGE_GAUGE_MIDDLE = [USAGE_GAUGE_ARC, "M12 13.2V8.86", USAGE_GAUGE_HUB];
const USAGE_GAUGE_HIGH = [USAGE_GAUGE_ARC, "m12 13.2 3.76 2.17", USAGE_GAUGE_HUB];

const BANNER_CLASS =
	"flex items-start gap-xs py-[calc(var(--cds-pad-md)+2px)] font-sans text-body font-normal break-words px-md rounded-composer bg-page shadow-[inset_0_0_0_1px_var(--banner-line)] text-primary @container";

describe("usage band as a notice card", () =>
{
	it("draws the reached band through upstream's cds Banner: neutral icon and headline, sr-only absolute reset, no Dismiss", () =>
	{
		vi.useFakeTimers();
		vi.setSystemTime(Date.UTC(2026, 9, 20, 16, 0));
		try
		{
			const {container} = render(
				<InRegionContext.Provider value>
					<UsageLimitBand headline="Weekly limit reached" resetsAt={Date.UTC(2026, 9, 20, 18, 0) / 1000} />
				</InRegionContext.Provider>,
			);
			const banner = container.querySelector('[data-cds="Banner"]');
			const [iconSlot, body] = [...(banner?.children ?? [])];
			const content = body?.firstElementChild;
			const words = content?.firstElementChild;
			const [headline, detail] = [...(words?.children ?? [])];
			const countdown = screen.getByTestId("reset-countdown");
			expect(
				{
					attributes: Object.fromEntries(
						[...(banner?.attributes ?? [])].map((attribute) => [attribute.name, attribute.value]),
					),
					childCount: banner?.children.length,
					iconSlot: iconSlot?.className,
					icon: iconSlot?.querySelector("svg")?.getAttribute("class"),
					gauge: iconSlot?.querySelector("svg")?.getAttribute("data-testid"),
					glyph: [...(iconSlot?.querySelectorAll("svg path") ?? [])].map((path) => path.getAttribute("d")),
					body: body?.className,
					content: content?.className,
					words:
					{
						tag: words?.tagName,
						atomic: words?.getAttribute("aria-atomic"),
						className: words?.className,
					},
					headline:
					{
						className: headline?.className,
						text: headline?.textContent,
					},
					detail: detail?.className,
					countdown: [...countdown.children].map((child) => (
					{
						hidden: child.getAttribute("aria-hidden"),
						className: child.className,
						text: child.textContent,
					})),
					statusRoles: container.querySelectorAll("[role=status]").length,
					dismiss: screen.queryByRole(
						"button",
						{
							name: "Dismiss",
						},
					),
				},
			).toStrictEqual(
				{
					attributes:
					{
						"data-cds": "Banner",
						"data-prose-box": "",
						"data-icon-layout": "first-line",
						"data-cta-layout": "inline",
						"data-action-align": "first-line",
						"data-banner-variant": "neutral",
						"data-composer-keyline": "glyph",
						"data-testid": "usage-limit-reached-card",
						class: BANNER_CLASS,
					},
					childCount: 2,
					iconSlot: "flex min-h-[1lh] shrink-0 items-center ms-[4px] -me-[4px] text-secondary",
					icon: null,
					gauge: "usage-limit-card-gauge",
					glyph: USAGE_GAUGE_HIGH,
					body: "flex min-w-0 flex-wrap items-start gap-y-sm gap-x-md flex-1 ms-[4px]",
					content: "max-w-full min-w-0 flex-auto [text-wrap:pretty]",
					words:
					{
						tag: "SPAN",
						atomic: "true",
						className: "flex flex-wrap items-baseline gap-x-2.5 gap-y-0.75",
					},
					headline:
					{
						className: "min-w-0",
						text: "Weekly limit reached",
					},
					detail: "min-w-0 text-muted-as-secondary",
					countdown: [
						{
							hidden: "true",
							className: "",
							text: "Resets at 6:00 PM",
						},
						{
							hidden: null,
							className: "sr-only",
							text: "Resets at 6:00 PM",
						},
					],
					statusRoles: 0,
					dismiss: null,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("puts the pace band's Dismiss in the Banner's ghost X slot", () =>
	{
		const onDismiss = vi.fn<() => void>();
		const {container} = render(
			<InRegionContext.Provider value>
				<UsagePaceBand usedPct={29} resetText="Resets Tue, Oct 6, 4:00 AM" onDismiss={onDismiss} />
			</InRegionContext.Provider>,
		);
		const banner = container.querySelector('[data-cds="Banner"]');
		const dismiss = screen.getByRole(
			"button",
			{
				name: "Dismiss",
			},
		);
		fireEvent.click(dismiss);

		expect(
			{
				testId: banner?.getAttribute("data-testid"),
				gauge: [...(banner?.querySelectorAll('[data-testid="usage-limit-card-gauge"] path') ?? [])].map(
					(path) => path.getAttribute("d"),
				),
				detail: banner?.querySelector("[aria-atomic] > :last-child")?.className,
				text: banner?.textContent,
				lastChild: banner?.lastElementChild === dismiss.parentElement,
				slot: dismiss.parentElement?.className,
				dismiss: dismiss.className,
				glyph: dismiss.querySelector("svg")?.getAttribute("class"),
				calls: onDismiss.mock.calls.length,
			},
		).toStrictEqual(
			{
				testId: "usage-limit-approaching-card",
				gauge: USAGE_GAUGE_MIDDLE,
				detail: "min-w-0 text-muted-as-secondary",
				text: "On pace to hit your weekly limit early29% used · Resets Tue, Oct 6, 4:00 AM",
				lastChild: true,
				slot: "-me-[2px] flex h-[1lh] shrink-0 items-center",
				dismiss:
					"inline-flex h-control w-control aspect-square shrink-0 cursor-pointer items-center justify-center rounded-[var(--upstream-radius)] px-0 text-secondary transition-colors hover:bg-fill-ghost-hover stacks:hover:bg-fill-button-ghost-hover hover:text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus",
				glyph: "lucide lucide-x size-4",
				calls: 1,
			},
		);
	});
});

describe("ResetCountdown", () =>
{
	const NOW = Date.UTC(2026, 9, 20, 16, 0);

	beforeEach(() =>
	{
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
	});

	afterEach(() =>
	{
		vi.useRealTimers();
	});

	function countdown(secondsAhead: number, inNoticeCard = false)
	{
		render(<ResetCountdown resetsAt={NOW / 1000 + secondsAhead} inNoticeCard={inNoticeCard} />);
		return screen.getByTestId("reset-countdown");
	}

	it("shows the absolute reset an hour or more ahead", () =>
	{
		const node = countdown(2 * HOUR);
		expect(node.outerHTML).toBe('<span data-testid="reset-countdown">Resets at 6:00 PM</span>');
	});

	it("keeps the absolute reset under an hour, with no minute countdown", () =>
	{
		expect(countdown(37 * 60).outerHTML).toBe('<span data-testid="reset-countdown">Resets at 4:37 PM</span>');
	});

	it("keeps the absolute reset under ten minutes without ticking seconds", () =>
	{
		const node = countdown(9 * 60 + 5);
		expect(node.textContent).toBe("Resets at 4:09 PM");
		act(() =>
		{
			vi.advanceTimersByTime(5000);
		});
		expect(node.textContent).toBe("Resets at 4:09 PM");
	});

	it("flips to 'Resetting…' at the reset instant", () =>
	{
		const node = countdown(9 * 60 + 5);
		act(() =>
		{
			vi.advanceTimersByTime((9 * 60 + 5) * 1000);
		});
		expect(node.outerHTML).toBe(
			'<span data-testid="reset-countdown"><span aria-live="off">Resetting\u2026</span></span>',
		);
	});

	it("reads 'Resetting…' once the reset arrives, outside the live region", () =>
	{
		expect(countdown(0).outerHTML).toBe(
			'<span data-testid="reset-countdown"><span aria-live="off">Resetting\u2026</span></span>',
		);
	});

	it("hides the visible text from readers in a notice card and reads the absolute reset instead", () =>
	{
		expect(countdown(37 * 60, true).outerHTML).toBe(
			'<span data-testid="reset-countdown"><span aria-hidden="true">Resets at 4:37 PM</span><span class="sr-only">Resets at 4:37 PM</span></span>',
		);
	});
});
