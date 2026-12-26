// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {UsageRing} from "../src/components/composer-chin";

class FakeObserver
{
	observe()
	{
	}
	unobserve()
	{
	}
	disconnect()
	{
	}
}

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

describe("Usage popover context chunk", () =>
{
	it("loads the lazy context section on a cold open and keeps that same section across re-renders", async () =>
	{
		vi.stubGlobal("ResizeObserver", FakeObserver);
		vi.stubGlobal("fetch", async () => new Promise(() => {}));
		const client = new QueryClient();
		const ring = (contextPercent: number) => (
			<QueryClientProvider client={client}>
				<UsageRing
					usage={
					{
						contextTokens: 656_200,
						contextWindowSize: 1_000_000,
						contextPercent,
						fiveHour: null,
						weekly: null,
						updatedAt: "2026-11-04T12:00:00.000Z",
					}}
					context={
					{
						breakdown: null,
						breakdownFetching: false,
						working: false,
						sessionId: "test-session",
						homeRoot: "/Users/test",
						cwd: null,
						mcpServers: [],
					}}
				/>
			</QueryClientProvider>
		);
		const {rerender} = render(ring(66));
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Usage/,
				},
			),
		);
		const dialog = screen.getByRole("dialog");
		const toggle = await within(dialog).findByRole(
			"button",
			{
				name: /^Context window/,
			},
		);
		/* A usage update re-renders the section; swapping the lazy wrapper for the loaded module would remount it. */
		rerender(ring(67));
		expect(
			{
				sameToggle:
					within(dialog).getByRole(
						"button",
						{
							name: /^Context window/,
						},
					) === toggle,
				connected: toggle.isConnected,
			},
		).toStrictEqual(
			{
				sameToggle: true,
				connected: true,
			},
		);
	});
});
