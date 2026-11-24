// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {usePaneHost} from "../src/components/panes/pane-host-context";
import {useRegisterTerminalPane} from "../src/components/panes/terminal-pane-entry";
import {TileHost} from "../src/components/panes/tile-host";
import {browserStaleChunkDeps, STALE_CHUNK_RELOAD_KEY} from "../src/lib/stale-chunk-reload";
import {installLocalStorage} from "./fake-storage";

const harness = vi.hoisted(() => (
{
	mode: "stale" as "stale" | "render",
}));

vi.mock("../src/components/panes/terminal-pane", () => (
{
	get TerminalPane()
	{
		if (harness.mode === "stale")
			throw new Error("Failed to fetch dynamically imported module: https://example.com/assets/terminal-pane.js");
		return function Crashes(): never
		{
			throw new Error("Example xterm failure");
		};
	},
}));

const SESSION = "session-alice";

function App()
{
	useRegisterTerminalPane(
		SESSION,
		{
			livePane: true,
			interactive: false,
			shells: false,
		},
	);
	const host = usePaneHost();
	return (
		<button
			type="button"
			onClick={() =>
			{
				host.openPane("terminal");
			}}
		>
			Open terminal
		</button>
	);
}

async function openTerminal()
{
	render(
		<TileHost
			sessionId={SESSION}
			onExpandWithoutPane={() =>
			{
			}}
		>
			<App />
		</TileHost>,
	);
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Open terminal",
			},
		),
	);
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

/** The copy a chunk ErrorView's control is described by. */
function chunkErrorCopy(view: Element | null | undefined): string | null
{
	const id = view?.querySelector("button")?.getAttribute("aria-describedby");
	return id === null || id === undefined ? null : (document.getElementById(id)?.textContent ?? null);
}

function terminalBody()
{
	const section = document.querySelector('section[data-pane-kind="terminal"]');
	const placeholder = section?.querySelector("[data-pane-placeholder]");
	return {
		frame: placeholder?.parentElement?.parentElement?.className ?? null,
		alert: [...(placeholder?.querySelectorAll("[role=alert] p") ?? [])].map((p) => p.textContent),
		chunkError: chunkErrorCopy(section?.querySelector("[data-chunk-error] [data-cds=Banner]")),
		buttons: [...(section?.querySelectorAll("button") ?? [])].map(
			(button) => button.getAttribute("aria-label") ?? button.textContent,
		),
	};
}

beforeEach(() =>
{
	vi.stubGlobal("sessionStorage", installLocalStorage());
	installLocalStorage();
	harness.mode = "stale";
	vi.spyOn(console, "error").mockImplementation(() => {});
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
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("Terminal pane chunk fallbacks", () =>
{
	it("shows upstream's Couldn’t load the terminal placeholder once the reload guard has fired", async () =>
	{
		const reload = vi.spyOn(browserStaleChunkDeps, "reload").mockImplementation(() => {});
		sessionStorage.setItem(STALE_CHUNK_RELOAD_KEY, String(Date.now()));
		await openTerminal();
		const body = terminalBody();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Reload",
				},
			),
		);
		expect(
			{
				body,
				reloads: reload.mock.calls.length,
			},
		).toStrictEqual(
			{
				body:
				{
					frame: "absolute inset-0",
					alert: ["Couldn’t load the terminal", "Reload the page to try again."],
					chunkError: null,
					buttons: ["Expand", "Close", "Move Terminal", "Reload"],
				},
				reloads: 1,
			},
		);
	});

	it("shows the terminal lazy's inline Couldn’t load the terminal. Retry for a retryable failure", async () =>
	{
		await openTerminal();
		expect(terminalBody()).toStrictEqual(
			{
				frame: null,
				alert: [],
				chunkError: "Couldn’t load the terminal.",
				buttons: ["Expand", "Close", "Move Terminal", "Retry"],
			},
		);
	});

	it("sends a terminal render crash to the pane crash boundary", async () =>
	{
		harness.mode = "render";
		await openTerminal();
		expect(terminalBody()).toStrictEqual(
			{
				frame: "contents",
				alert: ["Something went wrong"],
				chunkError: null,
				buttons: ["Expand", "Close", "Move Terminal", "Try again"],
			},
		);
	});
});
