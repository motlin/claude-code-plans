// @vitest-environment jsdom

import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {useOpenCustomize, useOpenPluginsPage} from "../src/components/customize/open-customize";
import {PLUGINS_PAGE_HASH} from "../src/lib/settings-hash";

afterEach(() =>
{
	cleanup();
});

function OpenSkills()
{
	const openCustomize = useOpenCustomize();
	return (
		<button
			type="button"
			onClick={() =>
			{
				openCustomize("skills");
			}}
		>
			Open
		</button>
	);
}

function OpenPlugins()
{
	const openPluginsPage = useOpenPluginsPage();
	return (
		<button type="button" onClick={openPluginsPage}>
			Open
		</button>
	);
}

async function clickOpen(component: () => React.JSX.Element)
{
	const router = createRouter(
		{
			routeTree: createRootRoute(
				{
					component,
				},
			),
			history: createMemoryHistory(
				{
					initialEntries: ["/?q=1"],
				},
			),
		},
	);
	await router.load();
	render(<RouterProvider router={router} />);

	await act(async () =>
	{
		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: "Open",
				},
			),
		);
	});

	return {
		pathname: router.state.location.pathname,
		search: router.state.location.searchStr,
		hash: router.state.location.hash,
		historyLength: router.history.length,
	};
}

describe("useOpenPluginsPage", () =>
{
	// Upstream's `/skills` pushes the unified Plugins page (the Plugins nav row's target) over the current page.
	it("pushes the unified Plugins page over the current page", async () =>
	{
		expect(await clickOpen(OpenPlugins)).toStrictEqual(
			{
				pathname: "/",
				search: "?q=1",
				hash: PLUGINS_PAGE_HASH,
				historyLength: 2,
			},
		);
	});
});

describe("useOpenCustomize", () =>
{
	it("opens a Customize section's Yours list over the current page", async () =>
	{
		expect(await clickOpen(OpenSkills)).toStrictEqual(
			{
				pathname: "/",
				search: "?q=1",
				hash: "customize/skills/yours",
				historyLength: 2,
			},
		);
	});
});
