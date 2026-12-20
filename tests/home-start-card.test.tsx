// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {HOME_RECENT_LIMIT, useHomeLaunchFolder, useHomeWorktree} from "../src/components/home/launch-folder";
import {HomeLaunchFolderProvider} from "../src/components/home/launch-folder-provider";
import {ProjectPicker} from "../src/components/home/project-picker";
import {WorktreeToggleChip} from "../src/components/home/worktree-toggle-chip";
import {HomeQuietStartRows} from "../src/components/home/start-card";
import {projectsQueryOptions} from "../src/lib/api/projects";
import {recentSessionsQueryOptions} from "../src/lib/api/sessions";
import {requestHomeLaunchFolder} from "../src/lib/home-composer-focus";
import {HOME_WORKTREE_STORAGE_KEY} from "../src/lib/home-worktree-pref";
import {selectNextSteps, type NextStepCandidate} from "../src/lib/home-next-steps";
import {installLocalStorage} from "./fake-storage";

afterEach(() =>
{
	cleanup();
});

/** The home quiet-start rows under their launch-folder provider, with p1 the most recently active project. */
function renderQuietStartRows(nextSteps?: Parameters<typeof HomeQuietStartRows>[0]["nextSteps"])
{
	const queryClient = new QueryClient(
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
	queryClient.setQueryData(
		projectsQueryOptions().queryKey,
		[1, 2].map((n) => (
		{
			id: `-users-dev-p${n}`,
			name: `p${n}`,
			projectPath: `/Users/dev/projects/p${n}`,
			sessionCount: 1,
			memoryCount: 0,
			planCount: 0,
			taskCount: 0,
			activeCount: 0,
			lastActivity: new Date(Date.UTC(2026, 9, 3 - n)).toISOString(),
		})),
	);
	queryClient.setQueryData(
		recentSessionsQueryOptions(HOME_RECENT_LIMIT).queryKey,
		{
			sessions: [],
			nextCursor: null,
		},
	);
	return render(
		<QueryClientProvider client={queryClient}>
			<HomeLaunchFolderProvider>
				<HomeQuietStartRows nextSteps={nextSteps} />
				<FolderChip />
			</HomeLaunchFolderProvider>
		</QueryClientProvider>,
	);
}

/** Stands in for the composer's environment bar: the folder chip and the Worktree chip on the shared state. */
function FolderChip()
{
	const {projects, selected, select} = useHomeLaunchFolder();
	const worktree = useHomeWorktree();
	return (
		<>
			<ProjectPicker projects={projects} selected={selected} onSelect={select} />
			<WorktreeToggleChip
				on={worktree.enabled}
				pending={false}
				onChange={worktree.set}
				onPressed={() =>
				{
				}}
			/>
		</>
	);
}

/** The env row picker's folder, read off its combobox label. */
function currentFolder()
{
	return (
		screen
			.getByRole("combobox")
			.getAttribute("aria-label")
			?.replace(/^Folder: /, "") ?? null
	);
}

describe("home launch-folder request", () =>
{
	it("selects a folder requested before home mounts, once", () =>
	{
		requestHomeLaunchFolder("-users-dev-p2");
		const first = renderQuietStartRows();
		const requested = currentFolder();
		first.unmount();
		renderQuietStartRows();

		expect(
			{
				requested,
				next: currentFolder(),
			},
		).toStrictEqual(
			{
				requested: "p2",
				next: "p1",
			},
		);
	});

	it("selects a folder requested while home is mounted", () =>
	{
		renderQuietStartRows();
		const before = currentFolder();
		act(() =>
		{
			requestHomeLaunchFolder("-users-dev-p2");
		});

		expect(
			{
				before,
				after: currentFolder(),
			},
		).toStrictEqual(
			{
				before: "p1",
				after: "p2",
			},
		);
	});
});

describe("Next steps Dismiss at comfortable density", () =>
{
	it("grows the Dismiss button to upstream's comfortable 32px square around an sm cds X Icon in both densities (coarse pointer)", () =>
	{
		const candidate: NextStepCandidate =
		{
			id: "worktree-apart",
			kind: "worktree",
			subject: "/Users/dev/projects/p1",
			stamp: 0,
			title: "Turn on Worktree",
			detail: "Session running here",
			tooltipText: "Worktree",
			dismissLabel: "Dismiss the Worktree suggestion",
		};
		renderQuietStartRows(
			{
				rows: selectNextSteps(
					{
						candidates: [candidate],
						dismissed: {},
					},
				),
				onOpen: () =>
				{
				},
				onDismiss: () =>
				{
				},
			},
		);
		const dismiss = screen.getByRole(
			"button",
			{
				name: "Dismiss the Worktree suggestion",
			},
		);
		const comfortable = (element: Element | null) =>
			(element?.getAttribute("class") ?? "").split(" ").filter((name) => name.startsWith("comfortable:"));

		const icon = dismiss.querySelector<SVGElement>("svg");

		expect(
			{
				button: comfortable(dismiss),
				icon: [
					icon?.getAttribute("data-cds"),
					icon?.style.fontSize,
					icon?.getAttribute("stroke-width"),
					comfortable(icon),
				],
			},
		).toStrictEqual(
			{
				button: ["comfortable:size-8", "comfortable:rounded-r6"],
				icon: ["Icon", "calc(1rem * var(--cds-rem-scale, 1))", "1.875", []],
			},
		);
	});
});

describe("Next steps Turn on Worktree", () =>
{
	const worktreeApart: NextStepCandidate =
	{
		id: "worktree-apart",
		kind: "worktree",
		subject: "/Users/dev/projects/p1",
		stamp: 0,
		title: "Turn on Worktree",
		detail: "Session running here",
		tooltipText:
			"Another session is running in this folder. Worktree gives this session its own copy, so their changes stay apart.",
		dismissLabel: "Dismiss the Worktree suggestion",
	};

	it("flips the environment bar's Worktree chip on and stores the preference", () =>
	{
		const storage = installLocalStorage();
		renderQuietStartRows(
			{
				rows: selectNextSteps(
					{
						candidates: [worktreeApart],
						dismissed: {},
					},
				),
				onOpen: () =>
				{
				},
				onDismiss: () =>
				{
				},
			},
		);

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /Turn on Worktree/,
				},
			),
		);

		expect(
			{
				checked: screen
					.getByRole(
						"switch",
						{
							name: "Worktree",
						},
					)
					.getAttribute("aria-checked"),
				stored: storage.getItem(HOME_WORKTREE_STORAGE_KEY),
			},
		).toStrictEqual(
			{
				checked: "true",
				stored: "true",
			},
		);
	});
});
