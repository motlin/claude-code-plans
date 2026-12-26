// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {Composer} from "../src/components/composer";
import {preloadComposerSurfaces} from "../src/components/composer-surfaces-entry";
import {ToastContext, type ToastOptions} from "../src/components/toast-context";

beforeAll(async () =>
{
	await preloadComposerSurfaces();
});

afterEach(() =>
{
	cleanup();
	localStorage.clear();
});

function setup(variant: "session" | "home", turnActive = false)
{
	const handlers =
	{
		onSend: vi.fn<(prompt: string) => void>(),
		show: vi.fn<(text: string) => void>(),
		openSettings: vi.fn<() => void>(),
		showStats: vi.fn<(text: string) => void>(),
		toast: vi.fn<(options: ToastOptions) => void>(),
	};
	render(
		<ToastContext.Provider value={handlers.toast}>
			<Composer
				variant={variant}
				draftKey={variant === "home" ? "home" : "session-alice"}
				onSend={(prompt) =>
				{
					handlers.onSend(prompt);
				}}
				usageCommand={
				{
					turnActive,
					show: variant === "session" ? handlers.show : null,
					openSettings: handlers.openSettings,
				}}
				onShowStats={variant === "session" ? handlers.showStats : undefined}
			/>
		</ToastContext.Provider>,
	);
	const textarea = screen.getByRole<HTMLTextAreaElement>(
		"textbox",
		{
			name: "Prompt",
		},
	);
	function submit(text: string)
	{
		fireEvent.change(
			textarea,
			{
				target:
				{
					value: text,
				},
			},
		);
		fireEvent.keyDown(
			textarea,
			{
				key: "Enter",
			},
		);
	}
	return {
		handlers,
		textarea,
		submit,
	};
}

function outcome({handlers, textarea}: ReturnType<typeof setup>)
{
	return {
		onSend: [...handlers.onSend.mock.calls],
		show: [...handlers.show.mock.calls],
		openSettings: handlers.openSettings.mock.calls.length,
		toast: [...handlers.toast.mock.calls],
		text: textarea.value,
	};
}

describe("/usage and /cost", () =>
{
	it("show the Usage card on an idle session instead of sending, with the command as typed, and clear the draft", () =>
	{
		const composer = setup("session");
		composer.submit(" /usage ");
		composer.submit("/cost");

		expect(outcome(composer)).toStrictEqual(
			{
				onSend: [],
				show: [["/usage"], ["/cost"]],
				openSettings: 0,
				toast: [],
				text: "",
			},
		);
	});

	it("open Settings › Usage mid-turn with no toast, clearing the draft", () =>
	{
		const composer = setup("session", true);
		composer.submit("/usage");

		expect(outcome(composer)).toStrictEqual(
			{
				onSend: [],
				show: [],
				openSettings: 1,
				toast: [],
				text: "",
			},
		);
	});

	it("open Settings › Usage on the home composer without starting a session", () =>
	{
		const composer = setup("home");
		composer.submit("/cost");

		expect(outcome(composer)).toStrictEqual(
			{
				onSend: [],
				show: [],
				openSettings: 1,
				toast: [],
				text: "",
			},
		);
	});

	it("band trailing arguments, keeping the text", () =>
	{
		const composer = setup("session");
		composer.submit("/usage foo");
		const band = screen.getByText(
			"/usage doesn’t take arguments here. Remove the text after the command, then send it again.",
		);

		expect(
			{
				band: band.textContent,
				banded: outcome(composer),
			},
		).toStrictEqual(
			{
				band: "/usage doesn’t take arguments here. Remove the text after the command, then send it again.",
				banded:
				{
					onSend: [],
					show: [],
					openSettings: 0,
					toast: [],
					text: "/usage foo",
				},
			},
		);
	});
});

describe("/stats", () =>
{
	it("shows the Stats card on a session, mid-turn too, bands extra text, and reaches the CLI from home", () =>
	{
		const results = (["session", "mid-turn", "home"] as const).map((where) =>
		{
			const composer = setup(where === "home" ? "home" : "session", where === "mid-turn");
			composer.submit(" /stats ");
			composer.submit("/stats now");
			const {onSend, text} = outcome(composer);
			const showStats = [...composer.handlers.showStats.mock.calls];
			cleanup();
			localStorage.clear();
			return {
				where,
				onSend,
				showStats,
				text,
			};
		});

		expect(results).toStrictEqual([
			{
				where: "session",
				onSend: [],
				showStats: [["/stats"]],
				text: "/stats now",
			},
			{
				where: "mid-turn",
				onSend: [],
				showStats: [["/stats"]],
				text: "/stats now",
			},
			{
				where: "home",
				onSend: [["/stats"], ["/stats now"]],
				showStats: [],
				text: "",
			},
		]);
	});
});
