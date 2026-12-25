// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {useState} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {Composer} from "../src/components/composer";
import {TryAutoCoachMark} from "../src/components/try-auto-coach-mark";
import {TRY_AUTO_COACH_KEY, readTryAutoCoachSeenAt, tryAutoCoachEligible} from "../src/lib/try-auto-coach";
import {TITLED_LAYOUT, coachMarkLayout} from "./coach-mark-layout";
import {installLocalStorage} from "./fake-storage";

const NOW = 1_800_000_000_000;

function Harness({initiallyEligible = true}: {initiallyEligible?: boolean})
{
	const [eligible, setEligible] = useState(initiallyEligible);
	const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
	return (
		<>
			<button
				ref={setAnchor}
				type="button"
				onClick={() =>
				{
					setEligible(false);
				}}
			>
				Pick Auto
			</button>
			<TryAutoCoachMark eligible={eligible} anchor={anchor} />
		</>
	);
}

beforeEach(() =>
{
	installLocalStorage();
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
});

describe("TryAutoCoachMark", () =>
{
	it("opens 500 ms after it becomes eligible and stamps the seen time", () =>
	{
		render(<Harness />);
		act(() =>
		{
			vi.advanceTimersByTime(499);
		});
		expect([
			screen.queryByRole(
				"dialog",
				{
					name: "Try auto mode",
				},
			),
			readTryAutoCoachSeenAt(),
		]).toStrictEqual([null, 0]);
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		const dialog = screen.getByRole(
			"dialog",
			{
				name: "Try auto mode",
			},
		);
		expect([
			dialog.textContent,
			dialog.className.split(" ")[0],
			readTryAutoCoachSeenAt(),
			localStorage.getItem(TRY_AUTO_COACH_KEY),
		]).toStrictEqual([
			"Try auto modeClaude checks each tool call and runs ones that pass its safety checks. Choose Auto from this menu anytime.",
			"max-w-xs",
			NOW + 500,
			String(NOW + 500),
		]);
		// Upstream's titled layout: no leading icon, the title row holds the Dismiss, the body is plain white text.
		expect(coachMarkLayout(dialog)).toStrictEqual(
			{
				...TITLED_LAYOUT,
				actionInColumn: null,
				actionClass: null,
			},
		);
	});

	it("points at the home bar's mode chip, not the tucked mode trigger", async () =>
	{
		render(
			<Composer
				variant="home"
				draftKey="home-alice"
				onSend={() =>
				{
				}}
				chin={
				{
					mode: null,
					model: "Test model",
					modelId: "claude-opus-5-5",
					settingsModelId: "claude-opus-5-5",
					settingsDefault: null,
					availableModels: null,
					fastMode: false,
					fastModeBlocked: null,
					effort:
					{
						id: "high",
						label: "High",
					},
					usage: null,
				}}
				environment={<span>Alice's project</span>}
				launchOptions={
				{
					permissionMode: "default",
				}}
				onLaunchOptionsChange={() =>
				{
				}}
				tryAutoCoach={
				{
					autoModeIsDefault: true,
					setup:
					{
						offered: true,
						setupComplete: false,
					},
				}}
			/>,
		);
		await act(async () => import("../src/components/try-auto-coach-mark"));
		const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
		await act(async () => vi.advanceTimersByTimeAsync(500));
		screen.getByRole(
			"dialog",
			{
				name: "Try auto mode",
			},
		);
		const slots = new Set(
			measured.mock.contexts
				.map((element) => (element as HTMLElement).dataset["testid"])
				.filter((testId) => testId?.startsWith("environment-bar-mode")),
		);
		measured.mockRestore();

		expect([...slots]).toStrictEqual(["environment-bar-mode-chip"]);
	});

	it("closes when Auto is picked", () =>
	{
		render(<Harness />);
		act(() =>
		{
			vi.advanceTimersByTime(500);
		});
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Pick Auto",
				},
			),
		);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		expect(
			screen.queryByRole(
				"dialog",
				{
					name: "Try auto mode",
				},
			),
		).toBeNull();
	});

	it("closes on Dismiss and never comes back", () =>
	{
		const {unmount} = render(<Harness />);
		act(() =>
		{
			vi.advanceTimersByTime(500);
		});
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Dismiss",
				},
			),
		);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		expect(
			screen.queryByRole(
				"dialog",
				{
					name: "Try auto mode",
				},
			),
		).toBeNull();
		unmount();
		render(<Harness />);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		expect(
			screen.queryByRole(
				"dialog",
				{
					name: "Try auto mode",
				},
			),
		).toBeNull();
	});

	it("never shows once the key is set", () =>
	{
		localStorage.setItem(TRY_AUTO_COACH_KEY, "1");
		render(<Harness />);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		expect(
			screen.queryByRole(
				"dialog",
				{
					name: "Try auto mode",
				},
			),
		).toBeNull();
	});

	it("never shows while ineligible", () =>
	{
		render(<Harness initiallyEligible={false} />);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		expect([
			screen.queryByRole(
				"dialog",
				{
					name: "Try auto mode",
				},
			),
			readTryAutoCoachSeenAt(),
		]).toStrictEqual([null, 0]);
	});
});

describe("tryAutoCoachEligible", () =>
{
	const offer =
	{
		autoModeIsDefault: true,
		setup:
		{
			offered: true,
			setupComplete: false,
		},
	};

	it("holds only for an explicit Manual pick while setup is offered and not done", () =>
	{
		expect([
			tryAutoCoachEligible("default", offer),
			tryAutoCoachEligible(undefined, offer),
			tryAutoCoachEligible("acceptEdits", offer),
			tryAutoCoachEligible("auto", offer),
			tryAutoCoachEligible(
				"default",
				{
					...offer,
					autoModeIsDefault: false,
				},
			),
			tryAutoCoachEligible(
				"default",
				{
					...offer,
					setup:
					{
						offered: false,
						setupComplete: false,
					},
				},
			),
			tryAutoCoachEligible(
				"default",
				{
					...offer,
					setup:
					{
						offered: true,
						setupComplete: true,
					},
				},
			),
			tryAutoCoachEligible("default", undefined),
		]).toStrictEqual([true, false, false, false, false, false, false, false]);
	});
});
