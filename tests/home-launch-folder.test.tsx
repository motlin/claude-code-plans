// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, render, renderHook, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";
import type {z} from "zod";

import {HOME_RECENT_LIMIT, useHomeLaunchFolder} from "../src/components/home/launch-folder";
import {HomeLaunchFolderProvider} from "../src/components/home/launch-folder-provider";
import {type ProjectListResponse, projectsQueryOptions} from "../src/lib/api/projects";
import {recentSessionsQueryOptions} from "../src/lib/api/sessions";
import {DISMISSED_RECENT_FOLDERS_STORAGE_KEY, dismissRecentFolder} from "../src/lib/dismissed-recent-folders-store";
import {installLocalStorage} from "./fake-storage";

type ProjectList = z.infer<typeof ProjectListResponse>;

function withQueries(children: ReactNode, projects: ProjectList = [])
{
	const client = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
					staleTime: Infinity,
				},
			},
		},
	);
	client.setQueryData(projectsQueryOptions().queryKey, projects);
	client.setQueryData(
		recentSessionsQueryOptions(HOME_RECENT_LIMIT).queryKey,
		{
			sessions: [],
			nextCursor: null,
		},
	);
	return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

type ConsumerName = "composer" | "card";

let setters: Partial<Record<ConsumerName, (launching: boolean) => void>> = {};

/** Stands in for the composer (sets launching) and the start card (reads it). */
function Consumer({
	name,
}: Readonly<
{
	name: ConsumerName;
}>)
{
	const {launching, setLaunching} = useHomeLaunchFolder();
	setters[name] = setLaunching;
	return <output aria-label={name}>{String(launching)}</output>;
}

function launchingOf(name: ConsumerName)
{
	return screen.getByRole(
		"status",
		{
			name,
		},
	).textContent;
}

beforeEach(() =>
{
	installLocalStorage();
});

afterEach(() =>
{
	cleanup();
	setters = {};
});

describe("useHomeLaunchFolder launching", () =>
{
	it("shares the composer's launching flag with every consumer under the provider", () =>
	{
		render(
			withQueries(
				<HomeLaunchFolderProvider>
					<Consumer name="composer" />
					<Consumer name="card" />
				</HomeLaunchFolderProvider>,
			),
		);
		expect([launchingOf("composer"), launchingOf("card")]).toStrictEqual(["false", "false"]);

		act(() => setters.composer?.(true));
		expect([launchingOf("composer"), launchingOf("card")]).toStrictEqual(["true", "true"]);

		act(() => setters.composer?.(false));
		expect([launchingOf("composer"), launchingOf("card")]).toStrictEqual(["false", "false"]);
	});

	it("keeps launching local to each consumer outside a provider", () =>
	{
		render(
			withQueries(
				<>
					<Consumer name="composer" />
					<Consumer name="card" />
				</>,
			),
		);

		act(() => setters.composer?.(true));
		expect([launchingOf("composer"), launchingOf("card")]).toStrictEqual(["true", "false"]);
	});
});

describe("useHomeLaunchFolder dismissed folders", () =>
{
	it("drops dismissed folders, falling back from a dismissed selection, and forgets revived dismissals", () =>
	{
		// Newest first; every folder's last session was created at 1000.
		const projects = [1, 2, 3].map((n) => (
		{
			id: `-users-dev-p${n}`,
			name: `p${n}`,
			projectPath: `/Users/dev/projects/p${n}`,
			sessionCount: 1,
			memoryCount: 0,
			planCount: 0,
			taskCount: 0,
			activeCount: 0,
			lastActivity: new Date(Date.UTC(2026, 9, 4 - n)).toISOString(),
			lastSessionCreatedAt: 1000,
		}));
		// p2 was dismissed after its last session; p3 had a session created since its dismissal.
		localStorage.setItem(
			DISMISSED_RECENT_FOLDERS_STORAGE_KEY,
			JSON.stringify(
				{
					"/Users/dev/projects/p2": 2000,
					"/Users/dev/projects/p3": 500,
				},
			),
		);
		const {result} = renderHook(
			() => useHomeLaunchFolder(),
			{
				wrapper: ({children}) => withQueries(children, projects),
			},
		);
		const snapshot = () => (
		{
			projects: result.current.projects.map((p) => p.id),
			selected: result.current.selected?.id,
		});
		const initial = snapshot();
		const stored: unknown = JSON.parse(localStorage.getItem(DISMISSED_RECENT_FOLDERS_STORAGE_KEY) ?? "null");
		act(() =>
		{
			result.current.select("-users-dev-p3");
		});
		const chosen = snapshot();
		act(() =>
		{
			dismissRecentFolder("/Users/dev/projects/p3");
		});

		expect(
			{
				initial,
				stored,
				chosen,
				chosenDismissed: snapshot(),
			},
		).toStrictEqual(
			{
				initial:
				{
					projects: ["-users-dev-p1", "-users-dev-p3"],
					selected: "-users-dev-p1",
				},
				stored:
				{
					"/Users/dev/projects/p2": 2000,
				},
				chosen:
				{
					projects: ["-users-dev-p1", "-users-dev-p3"],
					selected: "-users-dev-p3",
				},
				chosenDismissed:
				{
					projects: ["-users-dev-p1"],
					selected: "-users-dev-p1",
				},
			},
		);
	});
});
