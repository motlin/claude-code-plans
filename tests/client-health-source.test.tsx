// @vitest-environment jsdom

import {act, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {ClientHealthSource} from "../src/components/client-health-source";
import {ToastProvider} from "../src/components/toast";
import {createStreamDropStore, EventStreamStatusContext} from "../src/hooks/use-claude-events";
import {browserStaleChunkDeps} from "../src/lib/stale-chunk-reload";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

function renderSource(builds: {tab?: string; server: string | null})
{
	if (builds.tab !== undefined) vi.stubGlobal("__CCB_BUILD_SHA__", builds.tab);
	stubClaudeEvents(
		{
			serverBuildSha: builds.server,
		},
	);
	const stream = createStreamDropStore();
	render(
		<EventStreamStatusContext.Provider value={stream}>
			<ToastProvider>
				<ClientHealthSource />
			</ToastProvider>
		</EventStreamStatusContext.Provider>,
	);
	return stream;
}

function pinned()
{
	const card = document.querySelector("[data-pinned]");
	if (card === null) return null;
	return {
		title: card.querySelector(".font-medium")?.textContent,
		icon: card.querySelector("[data-toast-icon]")?.getAttribute("data-toast-icon"),
		buttons: [...card.querySelectorAll("button")].map(
			(button) => button.getAttribute("aria-label") ?? button.textContent,
		),
	};
}

const LOST_CONNECTION =
{
	title: "Lost connection to the local server. Live updates are paused.",
	icon: "warning",
	buttons: [],
};

const NEW_BUILD =
{
	title: "A new version of Claude Code Browser is available.",
	icon: "info",
	buttons: ["Reload", "Dismiss"],
};

describe("ClientHealthSource", () =>
{
	beforeEach(() =>
	{
		vi.useFakeTimers();
	});

	afterEach(() =>
	{
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("pins the lost connection after 10s down, reopen attempts included, over a new build until it reconnects", () =>
	{
		const stream = renderSource(
			{
				tab: "abc1234",
				server: "def5678",
			},
		);
		const after = (status: "reconnecting" | "connecting" | null, ms: number) =>
		{
			act(() =>
			{
				stream.set(status);
			});
			act(() =>
			{
				vi.advanceTimersByTime(ms);
			});
			return pinned();
		};

		expect(
			{
				before: pinned(),
				downFor5s: after("reconnecting", 5000),
				downFor9s: after("connecting", 4000),
				downFor10s: after("reconnecting", 1000),
				reconnected: after(null, 0),
				downAgainFor9s: after("reconnecting", 9000),
				backBefore10s: after(null, 60_000),
			},
		).toStrictEqual(
			{
				before: NEW_BUILD,
				downFor5s: NEW_BUILD,
				downFor9s: NEW_BUILD,
				downFor10s: LOST_CONNECTION,
				reconnected: NEW_BUILD,
				downAgainFor9s: NEW_BUILD,
				backBefore10s: NEW_BUILD,
			},
		);
	});

	it("reloads the page from the new build's notice", () =>
	{
		const reload = vi.spyOn(browserStaleChunkDeps, "reload").mockReturnValue(undefined);
		renderSource(
			{
				tab: "abc1234",
				server: "def5678",
			},
		);
		const before = reload.mock.calls.length;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Reload",
				},
			),
		);

		expect([before, reload.mock.calls.length]).toStrictEqual([0, 1]);
	});

	it.each([
		{
			when: "the builds match",
			tab: "abc1234",
			server: "abc1234",
		},
		{
			when: "the server hasn't said",
			tab: "abc1234",
			server: null,
		},
		{
			when: "the server's build is unknown",
			tab: "abc1234",
			server: "unknown",
		},
		{
			when: "the tab's build is unknown",
			server: "abc1234",
		},
	])("pins nothing when $when", ({when: _when, ...builds}) =>
	{
		renderSource(builds);

		expect(pinned()).toBeNull();
	});
});
