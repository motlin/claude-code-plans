// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, renderHook, screen, within} from "@testing-library/react";
import {useState} from "react";
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";

import
{
	type BackgroundTasksOpener,
	BackgroundTasksOpenerProvider,
} from "../src/components/background-tasks-opener-context";
import {type PaneHostApi, PaneHostContext} from "../src/components/panes/pane-host-context";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {SessionRailCards, type SessionRailInputs} from "../src/components/session-rail/session-rail-cards";
import {ToastProvider} from "../src/components/toast";
import type {ToastOptions} from "../src/components/toast-context";
import {Shortcut} from "../src/components/ui/shortcut";
import {createStreamDropStore, EventStreamStatusContext} from "../src/hooks/use-claude-events";
import {useShortcutKeys} from "../src/hooks/use-shortcut";
import {resetStoppingLoops, useLoopStop} from "../src/hooks/use-loop-stop";
import {resetStoppingTasks, useBackgroundTaskStop} from "../src/hooks/use-background-task-stop";
import type {StreamDrop} from "../src/lib/stream-drop";
import {customizeMcpServersQueryOptions, type McpServerSummary} from "../src/lib/api/customize";
import {fileRefStatusQueryOptions} from "../src/lib/api/file-refs";
import type {HerdrPaneIndexData, SendHerdrPromptOptions} from "../src/lib/api/herdr";
import {sessionDiffQueryOptions, sessionDiffScopesQueryOptions} from "../src/lib/api/session-diff";
import
{
	sessionDevServersQueryOptions,
	sessionMcpStatusQueryOptions,
	sessionOpenInQueryOptions,
	type SessionMcpStatus,
} from "../src/lib/api/sessions";
import type {BackgroundTask} from "../src/lib/background-tasks";
import type {CompactActionState} from "../src/lib/compact-action";
import type {ContextBreakdown} from "../src/lib/context-breakdown";
import {prefillEmptyVerdict, registerComposer} from "../src/lib/context-attach";
import {toConnectorSlug} from "../src/lib/customize/mcp-tool-permissions";
import {onFileOpenRequest} from "../src/lib/file-open-requests";
import type {FileRef} from "../src/lib/file-refs";
import {iconFontSize} from "../src/lib/icon-sizes";
import {outsideProvider} from "../src/lib/outside-provider";
import {changesTileId} from "../src/lib/pane-layout";
import {RAIL_NO_CONNECTORS_KEY} from "../src/lib/rail-no-connectors";
import type {SessionLoop} from "../src/lib/routines";
import
{
	DEFAULT_RAIL_SECTIONS_STATE,
	RAIL_SECTIONS_STORAGE_KEY,
	readRailPrEntriesHeight,
	recordRailPrEntriesHeight,
} from "../src/lib/session-rail-store";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {installLocalStorage} from "./fake-storage";
import {stubSettings} from "./helpers/fake-settings";
import {installFrameQueue, stubReducedMotion} from "./helpers/frame-queue";
import {longhandStyle} from "./helpers/longhand-style";

const SESSION_ID = "8f0c2c7e-1111-4222-8333-944445555666";
/** Upstream's Context headline `re` (c2d611398), ported with its comfortable token classes. */
const HEADLINE_BLOCK_CLASS = "flex flex-col gap-1 px-xs pt-1 pb-1.5";
const HEADLINE_CLASS = "flex min-w-0 items-baseline justify-between gap-sm text-body";
const USED_CLASS = "shrink-0 text-primary tabular-nums";
const SUMMARY_CLASS = "min-w-0 truncate text-footnote text-muted-as-secondary tabular-nums";

type HerdrPane = HerdrPaneIndexData["panes"][number];

const PANE: HerdrPane =
{
	host: "herdr",
	paneId: "p1",
	terminalId: "t1",
	workspaceId: "w1",
	tabId: "tab1",
	focused: false,
	cwd: "/Users/alice/projects/avalonlogs",
	foregroundCwd: null,
	agentStatus: "working",
	agent: "claude",
	terminalTitle: "claude",
	agentSessionId: SESSION_ID,
	revision: 1,
	sessionId: SESSION_ID,
	via: "env",
	viewedState:
	{
		currentMessageIndex: 3,
		lastViewedMessageIndex: 3,
		reviewTargetMessageIndex: 3,
		newMessageCount: 0,
		viewedInCcp: true,
		viewedInHerdr: false,
		viewedAnywhere: true,
	},
};

const BASE: SessionRailInputs =
{
	sessionId: SESSION_ID,
	homeRoot: "/Users/alice",
	cwd: "/Users/alice/projects/avalonlogs",
	gitBranch: "alice/sync-upstream",
	model: "Opus 4.7",
	herdrPane: null,
	live: true,
	working: false,
	usage: null,
	breakdown: null,
	artifacts: [],
	outputFiles: [],
	backgroundTasks:
	{
		running: [],
		finished: [],
	},
	loops: [],
	pr: null,
	prStatus: null,
	goal: null,
};

const FULL: SessionRailInputs =
{
	...BASE,
	usage:
	{
		contextTokens: 190_200,
		contextWindowSize: 1_000_000,
		contextPercent: 19,
		fiveHour:
		{
			usedPercentage: 42,
			resetsAt: Math.floor(Date.now() / 1000) + 3600,
		},
		weekly: null,
		updatedAt: null,
	},
	artifacts: [
		{
			url: "https://claude.ai/artifact/abc",
			id: "abc",
			kind: "html",
			title: "Rail report",
			previewable: false,
			lastEventAt: 1,
		},
	],
	backgroundTasks:
	{
		running: [
			{
				id: "b1",
				parentTaskId: null,
				toolUseId: "toolu_1",
				kind: "bash",
				description: "Run the dev server",
				command: "just dev",
				status: "running",
				output: null,
				summary: null,
				outputFile: null,
				startedAt: null,
				stopsAt: null,
				completedAt: null,
				durationMs: null,
			},
		],
		finished: [
			{
				id: "b2",
				parentTaskId: null,
				toolUseId: "toolu_2",
				kind: "bash",
				description: "Build",
				command: "just build",
				status: "completed",
				output: null,
				summary: null,
				outputFile: null,
				startedAt: null,
				stopsAt: null,
				completedAt: null,
				durationMs: null,
			},
		],
	},
	pr:
	{
		number: 42,
		url: "https://github.com/alice/avalonlogs/pull/42",
		repository: "alice/avalonlogs",
	},
	prStatus:
	{
		number: 42,
		state: "open",
		title: "Sync fork with upstream",
	},
};

function seed(client: QueryClient)
{
	client.setQueryData(customizeMcpServersQueryOptions.queryKey, [
		{
			id: "user:github",
			name: "github",
			scope: "user",
			transport: "http",
			urlOrCommand: "https://api.github.com/mcp",
			enabled: true,
			envKeys: [],
			headerKeys: [],
			needsAuth: false,
			offIn: [],
		},
		{
			id: "user:linear",
			name: "linear",
			scope: "user",
			transport: "http",
			urlOrCommand: "https://mcp.linear.app",
			enabled: true,
			envKeys: [],
			headerKeys: [],
			needsAuth: true,
			offIn: [],
		},
		{
			id: "user:off",
			name: "off",
			scope: "user",
			transport: "stdio",
			urlOrCommand: "off",
			enabled: false,
			envKeys: [],
			headerKeys: [],
			needsAuth: false,
			offIn: [],
		},
	]);
	client.setQueryData(
		sessionDevServersQueryOptions(SESSION_ID, true).queryKey,
		{
			servers: [
				{
					url: "http://localhost:7611",
					live: true,
				},
			],
		},
	);
	client.setQueryData(
		sessionDiffQueryOptions(SESSION_ID, "uncommitted").queryKey,
		{
			scope: "uncommitted",
			source: "git",
			root: "/repo",
			stats:
			{
				files: 3,
				additions: 120,
				deletions: 8,
			},
			files: [],
		},
	);
}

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
	takeRecords()
	{
		return [];
	}
}

const unregisters: Array<() => void> = [];

beforeEach(() =>
{
	installLocalStorage();
	vi.stubGlobal("ResizeObserver", FakeObserver);
	// Seeded queries refetch on mount; leave those requests pending so the seeds stand.
	vi.stubGlobal("fetch", async () => new Promise<Response>(() => {}));
});

afterEach(() =>
{
	for (const unregister of unregisters.splice(0)) unregister();
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function renderCards(
	inputs: SessionRailInputs,
	prepare: (client: QueryClient) => void = () =>
	{
	},
	opener: BackgroundTasksOpener | null = null,
	stream: StreamDrop = null,
	/** Replaces the TileHost's own pane host for the cards; null leaves them without one. */
	paneHost?: PaneHostApi | null,
)
{
	const client = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
				},
			},
		},
	);
	prepare(client);
	const streamDropStore = createStreamDropStore(stream);
	let setInputs: (next: SessionRailInputs) => void = () =>
	{
	};
	function Cards()
	{
		const [current, set] = useState(inputs);
		setInputs = set;
		const rail = <SessionRailCards inputs={current} />;
		if (paneHost === undefined) return rail;
		return <PaneHostContext.Provider value={paneHost}>{rail}</PaneHostContext.Provider>;
	}
	const rootRoute = createRootRoute(
		{
			component: () => (
				<TileHost sessionId={SESSION_ID}>
					<BackgroundTasksOpenerProvider value={opener}>
						<Cards />
					</BackgroundTasksOpenerProvider>
				</TileHost>
			),
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute,
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	render(
		<QueryClientProvider client={client}>
			<EventStreamStatusContext.Provider value={streamDropStore}>
				<ToastProvider>
					<RouterProvider router={router} />
				</ToastProvider>
			</EventStreamStatusContext.Provider>
		</QueryClientProvider>,
	);
	await act(async () =>
	{
		await router.load();
	});
	/** Re-renders the cards with new inputs. */
	return (next: SessionRailInputs) =>
	{
		act(() =>
		{
			setInputs(next);
		});
	};
}

/** Context starts collapsed upstream; a hand toggle in another session makes it start open. */
function openContextByDefault()
{
	localStorage.setItem(
		RAIL_SECTIONS_STORAGE_KEY,
		JSON.stringify(
			{
				state:
				{
					...DEFAULT_RAIL_SECTIONS_STATE,
					startsOpen:
					{
						context: true,
					},
				},
				version: 0,
			},
		),
	);
}

/** Seeds upstream's `epitaxy.railNoConnectors.v1` memory. */
function rememberConnectors(
	map: Record<
		string,
		{
			none: boolean;
			count?: number;
			at: number;
		}
	>,
)
{
	localStorage.setItem(RAIL_NO_CONNECTORS_KEY, JSON.stringify(map));
}

function rememberedConnectors(): unknown
{
	const raw = localStorage.getItem(RAIL_NO_CONNECTORS_KEY);
	return raw === null ? null : JSON.parse(raw);
}

function cards(): Array<[string, string | null]>
{
	return [...document.querySelectorAll<HTMLElement>("[data-rail-section]")].map((section) => [
		section.dataset["railSection"] ?? "",
		section.querySelector("[data-rail-summary]")?.textContent ?? null,
	]);
}

function rows(section: string): Array<[string, string | null]>
{
	const card = screen.getByRole(
		"region",
		{
			name: new RegExp(`^${section}`),
		},
	);
	// Upstream's preview lists hold their rows in a presentation wrapper; its rows count as the list's own.
	return [...within(card).getByTestId("rail-rows").children]
		.flatMap((child) => (child.getAttribute("role") === "presentation" ? [...child.children] : [child]))
		.map((row) =>
		{
			// Upstream's Changes row has no label: its stat button's name and digits stand in.
			const changesStat = row.querySelector("[data-rail-changes-row] button[aria-label^='Open changes']");
			if (changesStat !== null)
				return [
					changesStat.getAttribute("aria-label") ?? "",
					hintText(changesStat.querySelector("[dir='ltr']")),
				];
			// Upstream's stacked PR row: its title link, then the sub-line's "#N" and stat.
			const prTitle = row.querySelector("a[target='_blank']");
			const subLine = row.querySelector(".text-footnote.text-muted-as-secondary");
			if (prTitle !== null && subLine !== null)
			{
				const stat = subLine.querySelector("[dir='ltr']");
				return [
					prTitle.textContent,
					[subLine.querySelector(".shrink-0")?.textContent, hintText(stat)]
						.filter((part) => part != null)
						.join(" "),
				];
			}
			return [
				row.querySelector("[data-rail-row-label]")?.textContent ?? "",
				hintText(row.querySelector("[data-rail-row-hint]")),
			];
		});
}

/** A hint's visible text: a diff stat's aria-hidden digits, else the hint itself. */
function hintText(hint: Element | null): string | null
{
	if (hint === null) return null;
	return (hint.querySelector("[aria-hidden='true']") ?? hint).textContent;
}

describe("Environment card", () =>
{
	function bridge(client: QueryClient)
	{
		client.setQueryData(
			sessionOpenInQueryOptions(SESSION_ID).queryKey,
			{
				cwd: BASE.cwd,
				bridgeSessionId: "cse_bridge",
				remoteHistory: null,
				githubUrl: null,
				remoteControl:
				{
					state: "on",
					url: "https://claude.ai/code/session_bridge",
				},
			},
		);
	}

	/** The CLI still runs, but its registry entry says the bridge was torn down. */
	function bridgeTornDown(client: QueryClient)
	{
		client.setQueryData(
			sessionOpenInQueryOptions(SESSION_ID).queryKey,
			{
				cwd: BASE.cwd,
				bridgeSessionId: "cse_bridge",
				remoteHistory: null,
				githubUrl: null,
				remoteControl:
				{
					state: "off",
					url: null,
				},
			},
		);
	}

	/** Bridged once (the JSONL records it), but no live registry entry: the process ended. */
	function bridgeProcessEnded(client: QueryClient)
	{
		client.setQueryData(
			sessionOpenInQueryOptions(SESSION_ID).queryKey,
			{
				cwd: BASE.cwd,
				bridgeSessionId: "cse_bridge",
				remoteHistory: null,
				githubUrl: null,
				remoteControl: null,
			},
		);
	}

	function noBridge(client: QueryClient)
	{
		client.setQueryData(
			sessionOpenInQueryOptions(SESSION_ID).queryKey,
			{
				cwd: BASE.cwd,
				bridgeSessionId: null,
				remoteHistory: null,
				githubUrl: null,
				remoteControl: null,
			},
		);
	}

	function remoteControl()
	{
		const row = document.querySelector<HTMLElement>("[data-rail-remote-control]");
		if (row === null) return null;
		const label = row.querySelector("label");
		const control = label === null ? null : document.getElementById(label.htmlFor);
		const options = within(row).queryByRole(
			"button",
			{
				name: "Remote Control options",
			},
		);
		return {
			label: label?.textContent ?? null,
			switch: control === null ? null : [control.getAttribute("role"), control.getAttribute("aria-checked")],
			options:
				options === null
					? null
					:
						{
							hidden: options.closest(".opacity-0") !== null,
						},
		};
	}

	it("labels a session no terminal host owns Local, with its branch, model and a missing herdr pane", async () =>
	{
		await renderCards(BASE, noBridge);

		expect(
			{
				rows: rows("Environment"),
				remoteControl: remoteControl(),
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "Local"],
					["alice/sync-upstream", null],
					["Opus 4.7", null],
					["herdr", "No pane"],
				],
				remoteControl: null,
			},
		);
	});

	it("holds the Remote Control row's place after the branch with a 28px skeleton while a live session's bridge loads", async () =>
	{
		await renderCards(BASE);
		const pending = document.querySelector("[data-rail-remote-control-pending]");

		expect(
			{
				rows: rows("Environment"),
				remoteControl: remoteControl(),
				skeleton: pending?.querySelector("[data-cds=Skeleton]")?.className.includes("w-7") ?? null,
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "Local"],
					["alice/sync-upstream", null],
					["Remote Control", null],
					["Opus 4.7", null],
					["herdr", "No pane"],
				],
				remoteControl: null,
				skeleton: true,
			},
		);
	});

	it("shows a switched-off Remote Control row with no options while the CLI runs with its bridge torn down", async () =>
	{
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
			},
			bridgeTornDown,
		);
		const row = document.querySelector("[data-rail-remote-control]");
		const allowed = row === null ? null : fireEvent.contextMenu(row);

		expect(
			{
				rows: rows("Environment"),
				remoteControl: remoteControl(),
				contextMenuAllowed: allowed,
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "Local"],
					["Remote Control", null],
					["herdr", "No pane"],
				],
				remoteControl:
				{
					label: "Remote Control",
					switch: ["switch", "false"],
					options: null,
				},
				contextMenuAllowed: true,
			},
		);
	});

	it("hides the Remote Control row once a bridged session's process ended", async () =>
	{
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
				live: false,
			},
			bridgeProcessEnded,
		);

		expect(
			{
				rows: rows("Environment"),
				remoteControl: remoteControl(),
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "Local"],
					["herdr", "No pane"],
				],
				remoteControl: null,
			},
		);
	});

	it("notes on a bridged Remote Control row that the session's history never reached claude.ai, titled with the suppression cause", async () =>
	{
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
			},
			(client) =>
			{
				client.setQueryData(
					sessionOpenInQueryOptions(SESSION_ID).queryKey,
					{
						cwd: BASE.cwd,
						bridgeSessionId: "cse_bridge",
						remoteHistory:
						{
							reason: "Vetoed for another account",
						},
						githubUrl: null,
						remoteControl:
						{
							state: "on",
							url: "https://claude.ai/code/session_bridge",
						},
					},
				);
			},
		);
		const hint = document.querySelector<HTMLElement>("[data-rail-remote-control] [data-rail-row-hint]");

		expect(
			{
				rows: rows("Environment"),
				title: hint?.title ?? null,
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "Local"],
					["Remote Control", "History not synced"],
					["herdr", "No pane"],
				],
				title: "Remote history not synced to claude.ai · Vetoed for another account",
			},
		);
	});

	it("places the Remote Control row after the folder and branch rows", async () =>
	{
		await renderCards(
			{
				...BASE,
				model: null,
			},
			bridge,
		);

		expect(
			{
				rows: rows("Environment"),
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "Local"],
					["alice/sync-upstream", null],
					["Remote Control", null],
					["herdr", "No pane"],
				],
			},
		);
	});

	it("opens the Remote Control options menu at the trigger on right-click", async () =>
	{
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
			},
			bridge,
		);
		const row = document.querySelector("[data-rail-remote-control]");
		const allowed = row === null ? null : fireEvent.contextMenu(row);
		const menu = await screen.findByRole("menu");

		expect(
			{
				contextMenuAllowed: allowed,
				items: within(menu)
					.getAllByRole("menuitem")
					.map((item) => item.textContent),
			},
		).toStrictEqual(
			{
				contextMenuAllowed: false,
				items: ["Open in claude.ai", "Copy link"],
			},
		);
	});

	it("opens the bridged session in claude.ai from the options menu", async () =>
	{
		const open = vi.fn<typeof window.open>(() => null);
		vi.stubGlobal("open", open);
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
			},
			bridge,
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Remote Control options",
				},
			),
		);
		fireEvent.click(
			await screen.findByRole(
				"menuitem",
				{
					name: "Open in claude.ai",
				},
			),
		);

		expect(open.mock.calls).toStrictEqual([
			["https://claude.ai/code/session_bridge", "_blank", "noopener,noreferrer"],
		]);
	});

	it("toasts Link copied when Copy link copies the bridged session's link, and stays silent when it fails", async () =>
	{
		const seen: Record<string, unknown> = {};
		for (const [name, succeeds] of [
			["copied", true],
			["failed", false],
		] as const)
		{
			const writeText = vi.fn<(text: string) => Promise<void>>(async () =>
				succeeds ? Promise.resolve() : Promise.reject(new Error("denied")),
			);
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
			await renderCards(
				{
					...BASE,
					gitBranch: null,
					model: null,
				},
				bridge,
			);
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Remote Control options",
					},
				),
			);
			fireEvent.click(
				await screen.findByRole(
					"menuitem",
					{
						name: "Copy link",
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
			seen[name] =
			{
				copied: writeText.mock.calls,
				toast: document.querySelector("[data-toast-message]")?.textContent ?? null,
			};
			cleanup();
		}

		expect(seen).toStrictEqual(
			{
				copied:
				{
					copied: [["https://claude.ai/code/session_bridge"]],
					toast: "Link copied",
				},
				failed:
				{
					copied: [["https://claude.ai/code/session_bridge"]],
					toast: null,
				},
			},
		);
	});

	it("hints the folder row with the dropped event stream's state, keeping the terminal host in its title", async () =>
	{
		const states: Record<string, StreamDrop> =
		{
			reconnecting: "reconnecting",
			connecting: "connecting",
			connected: null,
		};
		const seen: Record<string, unknown> = {};
		for (const [name, stream] of Object.entries(states))
		{
			await renderCards(
				{
					...BASE,
					gitBranch: null,
					model: null,
					herdrPane: PANE,
				},
				() => {},
				null,
				stream,
			);
			const card = screen.getByRole(
				"region",
				{
					name: /^Environment/,
				},
			);
			const hint = within(card).getAllByText((_, el) => el?.hasAttribute("data-rail-row-hint") === true)[0];
			seen[name] =
			{
				hint: hint?.textContent,
				status: hint?.getAttribute("data-stream-status") ?? null,
				title: hint?.closest("[title]")?.getAttribute("title"),
			};
			cleanup();
		}

		expect(seen).toStrictEqual(
			{
				reconnecting:
				{
					hint: "Reconnecting",
					status: "reconnecting",
					title: "/Users/alice/projects/avalonlogs · herdr",
				},
				connecting:
				{
					hint: "Connecting",
					status: "connecting",
					title: "/Users/alice/projects/avalonlogs · herdr",
				},
				connected:
				{
					hint: "herdr",
					status: null,
					title: "/Users/alice/projects/avalonlogs",
				},
			},
		);
	});

	it("shows the dropped event stream's state on a plain environment row when the transcript has no cwd", async () =>
	{
		const states: Record<string, StreamDrop> =
		{
			reconnecting: "reconnecting",
			connected: null,
		};
		const seen: Record<string, unknown> = {};
		for (const [name, stream] of Object.entries(states))
		{
			await renderCards(
				{
					...BASE,
					cwd: null,
					gitBranch: null,
					model: null,
					herdrPane: PANE,
				},
				() => {},
				null,
				stream,
			);
			const card = screen.getByRole(
				"region",
				{
					name: /^Environment/,
				},
			);
			seen[name] =
			{
				rows: rows("Environment"),
				status: [...card.querySelectorAll("[data-stream-status]")].map((el) => [
					el.textContent,
					el.getAttribute("data-stream-status"),
					el.hasAttribute("data-rail-row-hint"),
				]),
				menuButtons: within(card).queryAllByRole(
					"button",
					{
						name: /herdr/,
					},
				).length,
			};
			cleanup();
		}

		expect(seen).toStrictEqual(
			{
				reconnecting:
				{
					rows: [
						["herdr", "Reconnecting"],
						["herdr", "working"],
					],
					status: [["Reconnecting", "reconnecting", true]],
					menuButtons: 0,
				},
				connected:
				{
					rows: [["herdr", "working"]],
					status: [],
					menuButtons: 0,
				},
			},
		);
	});

	it("labels a herdr session herdr and links its live pane's agent status to its terminal", async () =>
	{
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
				herdrPane: PANE,
			},
			noBridge,
		);
		const card = screen.getByRole(
			"region",
			{
				name: /^Environment/,
			},
		);

		expect(
			{
				rows: rows("Environment"),
				href: within(card)
					.getByRole(
						"link",
						{
							name: /herdr/,
						},
					)
					.getAttribute("href"),
				remoteControl: remoteControl(),
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "herdr"],
					["herdr", "working"],
				],
				href: `/terminals/${SESSION_ID}`,
				remoteControl: null,
			},
		);
	});

	it("shows a switched-on Remote Control row with hover-revealed options under a bridged herdr session", async () =>
	{
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
				herdrPane: PANE,
			},
			bridge,
		);

		expect(
			{
				rows: rows("Environment"),
				remoteControl: remoteControl(),
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "herdr"],
					["Remote Control", null],
					["herdr", "working"],
				],
				remoteControl:
				{
					label: "Remote Control",
					switch: ["switch", "true"],
					options:
					{
						hidden: true,
					},
				},
			},
		);
	});

	it("makes the Remote Control switch toggleable only where it can type into the session's pane, disabled mid-turn", async () =>
	{
		const switchState = () =>
		{
			const control = document.querySelector("[data-rail-remote-control] [role=switch]");
			return [control?.hasAttribute("aria-readonly") ?? null, control?.hasAttribute("data-disabled") ?? null];
		};
		const seen: Record<string, unknown> = {};
		for (const [name, inputs] of [
			[
				"readOnly",
				{
					...BASE,
					herdrPane: PANE,
				},
			],
			[
				"idle",
				{
					...BASE,
					herdrPane: PANE,
					canToggleRemoteControl: true,
				},
			],
			[
				"working",
				{
					...BASE,
					herdrPane: PANE,
					canToggleRemoteControl: true,
					working: true,
				},
			],
		] as const)
		{
			await renderCards(inputs, bridge);
			seen[name] = switchState();
			cleanup();
		}

		expect(seen).toStrictEqual(
			{
				readOnly: [true, false],
				idle: [false, false],
				working: [false, true],
			},
		);
	});

	it("names a herdr named session beside herdr, bridged or not", async () =>
	{
		const named =
		{
			...PANE,
			paneId: "wM:p1@later",
			workspaceId: "wM@later",
		};
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
				herdrPane: named,
			},
			noBridge,
		);
		const plain = rows("Environment");
		cleanup();
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
				herdrPane: named,
			},
			bridge,
		);

		expect(
			{
				plain,
				bridged: rows("Environment"),
			},
		).toStrictEqual(
			{
				plain: [
					["~/projects/avalonlogs", "herdr · later"],
					["herdr", "working"],
				],
				bridged: [
					["~/projects/avalonlogs", "herdr · later"],
					["Remote Control", null],
					["herdr", "working"],
				],
			},
		);
	});

	it("labels a tmux session by its tmux session and shows its pane id, without a terminal link", async () =>
	{
		const tmux: SessionRailInputs =
		{
			...BASE,
			gitBranch: null,
			model: null,
			herdrPane:
			{
				...PANE,
				host: "tmux",
				paneId: "%7",
				workspaceId: "work",
				agentStatus: "unknown",
				via: "process",
			},
		};
		await renderCards(tmux, noBridge);
		const card = screen.getByRole(
			"region",
			{
				name: /^Environment/,
			},
		);
		const plain =
		{
			rows: rows("Environment"),
			links: within(card).queryAllByRole("link"),
		};
		cleanup();
		await renderCards(tmux, bridge);

		expect(
			{
				plain,
				bridged: rows("Environment"),
			},
		).toStrictEqual(
			{
				plain:
				{
					rows: [
						["~/projects/avalonlogs", "tmux · work"],
						["tmux", "%7"],
					],
					links: [],
				},
				bridged: [
					["~/projects/avalonlogs", "tmux · work"],
					["Remote Control", null],
					["tmux", "%7"],
				],
			},
		);
	});

	it("labels a headless session Headless and shows its turn status, without a terminal link", async () =>
	{
		await renderCards(
			{
				...BASE,
				gitBranch: null,
				model: null,
				herdrPane:
				{
					...PANE,
					host: "headless",
					paneId: `headless:${SESSION_ID}`,
					workspaceId: "headless",
					agentStatus: "blocked",
				},
			},
			noBridge,
		);
		const card = screen.getByRole(
			"region",
			{
				name: /^Environment/,
			},
		);

		expect(
			{
				rows: rows("Environment"),
				links: within(card).queryAllByRole("link"),
			},
		).toStrictEqual(
			{
				rows: [
					["~/projects/avalonlogs", "Headless"],
					["Headless", "blocked"],
				],
				links: [],
			},
		);
	});

	function withGitHub(client: QueryClient)
	{
		client.setQueryData(
			sessionOpenInQueryOptions(SESSION_ID).queryKey,
			{
				cwd: BASE.cwd,
				bridgeSessionId: null,
				remoteControl: null,
				remoteHistory: null,
				githubUrl: "https://github.com/alice/avalonlogs",
			},
		);
	}

	async function openRowMenu(name: RegExp): Promise<string[]>
	{
		const card = screen.getByRole(
			"region",
			{
				name: /^Environment/,
			},
		);
		const trigger = within(card).getByRole(
			"button",
			{
				name,
			},
		);
		fireEvent.click(trigger);
		const menu = await screen.findByRole("menu");
		return [
			trigger.getAttribute("aria-haspopup") ?? "",
			...within(menu)
				.getAllByRole("menuitem")
				.map((item) => item.textContent),
		];
	}

	it("opens a folder menu to open the folder in Finder or copy its path", async () =>
	{
		const writeText = vi.fn<(text: string) => Promise<void>>(async () => Promise.resolve());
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
		await renderCards(BASE);

		const items = await openRowMenu(/avalonlogs/);
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Copy path",
				},
			),
		);
		await act(async () =>
		{
			await Promise.resolve();
		});

		expect(
			{
				items,
				copied: writeText.mock.calls,
				toast: document.querySelector("[data-toast-message]")?.textContent,
			},
		).toStrictEqual(
			{
				items: ["menu", "Open in Finder", "Copy path"],
				copied: [["/Users/alice/projects/avalonlogs"]],
				toast: "Copied to clipboard.",
			},
		);
	});

	it("lines the folder menu button like upstream: 32px tall, its label 38px in past an icon padded 8px", async () =>
	{
		await renderCards(BASE);
		const card = screen.getByRole(
			"region",
			{
				name: /^Environment/,
			},
		);
		const trigger = within(card).getByRole(
			"button",
			{
				name: /avalonlogs/,
			},
		);
		const overlay = trigger.parentElement?.querySelector(".pointer-events-none");
		const picked = (element: Element | null | undefined, wanted: readonly string[]) =>
			wanted.filter((each) => element?.className.split(" ").includes(each));

		expect(
			{
				trigger: picked(trigger, ["h-8", "h-6.5", "gap-2.5", "ps-[38px]", "ps-8", "pe-2", "pe-1"]),
				overlay: picked(overlay, ["ps-2", "ps-1"]),
			},
		).toStrictEqual(
			{
				trigger: ["h-8", "gap-2.5", "ps-[38px]", "pe-2"],
				overlay: ["ps-2"],
			},
		);
	});

	it("opens a branch menu to copy the branch name, without GitHub for a repo with no GitHub remote", async () =>
	{
		await renderCards(BASE);

		expect(await openRowMenu(/alice\/sync-upstream/)).toStrictEqual(["menu", "Copy branch name"]);
	});

	it("adds Open branch on GitHub to the branch menu when the repo has a GitHub remote", async () =>
	{
		const open = vi.fn<typeof window.open>(() => null);
		vi.stubGlobal("open", open);
		await renderCards(BASE, withGitHub);

		const items = await openRowMenu(/alice\/sync-upstream/);
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Open branch on GitHub",
				},
			),
		);

		expect(
			{
				items,
				opened: open.mock.calls,
			},
		).toStrictEqual(
			{
				items: ["menu", "Copy branch name", "Open branch on GitHub"],
				opened: [
					["https://github.com/alice/avalonlogs/tree/alice/sync-upstream", "_blank", "noopener,noreferrer"],
				],
			},
		);
	});

	it("opens the branch row's own dropdown on right-click, as upstream's rail rows do", async () =>
	{
		await renderCards(BASE, withGitHub);
		const card = screen.getByRole(
			"region",
			{
				name: /^Environment/,
			},
		);
		const trigger = within(card).getByRole(
			"button",
			{
				name: /alice\/sync-upstream/,
			},
		);

		const notPrevented = fireEvent.contextMenu(trigger);
		const menu = await screen.findByRole("menu");
		const positioner = menu.parentElement;

		// Upstream's row dropdown: end-aligned, 6px below the row, and at least the row's width.
		expect(
			{
				prevented: !notPrevented,
				expanded: trigger.getAttribute("aria-expanded"),
				items: within(menu)
					.getAllByRole("menuitem")
					.map((item) => item.textContent),
				align: positioner?.getAttribute("data-align"),
				sideOffset: positioner?.getAttribute("data-side-offset"),
				anchorWidth: menu.classList.contains("!min-w-[var(--anchor-width)]"),
			},
		).toStrictEqual(
			{
				prevented: true,
				expanded: "true",
				items: ["Copy branch name", "Open branch on GitHub"],
				align: "end",
				sideOffset: "6",
				anchorWidth: true,
			},
		);
	});
});

describe("Goal card", () =>
{
	const GOAL =
	{
		condition: "fake goal",
		iterations: 0,
		setAt: 1,
		editText: "fake goal",
	};

	function goalSection(): HTMLElement
	{
		return screen.getByRole(
			"region",
			{
				name: /^Goal/,
			},
		);
	}

	function goalLines()
	{
		return [...goalSection().querySelectorAll("bdi")].map((line) => (
		{
			text: line.textContent,
			className: line.className,
		}));
	}

	/** A composer whose draft is `text`, prefilled the way the session composer does. */
	function fakeComposer(draft = "")
	{
		const box =
		{
			text: draft,
		};
		unregisters.push(
			registerComposer(
				SESSION_ID,
				{
					insertText: () =>
					{
					},
					focus: () =>
					{
					},
					prefillEmpty: (text, replaceable) =>
					{
						const verdict = prefillEmptyVerdict(
							box.text,
							text,
							replaceable,
							{
								bashMode: false,
								sending: false,
							},
						);
						if (verdict === "has_draft") return "has_draft";
						box.text = text;
						return "inserted";
					},
				},
			),
		);
		return box;
	}

	it("comes second, open, with the condition and Not checked yet on two clamped lines", async () =>
	{
		rememberConnectors(
			{
				[SESSION_ID]:
				{
					none: true,
					at: 1,
				},
			},
		);
		await renderCards(
			{
				...BASE,
				goal: GOAL,
			},
		);

		expect(
			{
				cards: cards().map(([id]) => id),
				open: goalSection().hasAttribute("data-open"),
				dir: goalSection().querySelector("bdi")?.parentElement?.getAttribute("dir"),
				lines: goalLines(),
				toggle: within(goalSection()).queryByRole(
					"button",
					{
						name: "Show more",
					},
				),
			},
		).toStrictEqual(
			{
				cards: ["environment", "goal", "context"],
				open: true,
				dir: "auto",
				lines: [
					{
						text: "fake goal",
						className: "text-primary line-clamp-2",
					},
					{
						text: "Not checked yet",
						className: "text-footnote text-muted-as-secondary line-clamp-2",
					},
				],
				toggle: null,
			},
		);
	});

	it("sums the turns in the header and adds the last check's reason to the status line", async () =>
	{
		await renderCards(
			{
				...BASE,
				goal:
				{
					...GOAL,
					iterations: 2,
					lastReason: "fake reason",
				},
			},
		);

		expect(
			{
				summary: cards().find(([id]) => id === "goal")?.[1],
				status: goalLines()[1]?.text,
			},
		).toStrictEqual(
			{
				summary: "2 turns",
				status: "2 turns · last check: fake reason",
			},
		);
	});

	it("offers Show more once a line is cut, even by new text under the same goal, and toggles both clamps", async () =>
	{
		const scrollHeight = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(40);
		vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
		const rerender = await renderCards(
			{
				...BASE,
				goal: GOAL,
			},
		);
		const fits = within(goalSection()).queryByRole(
			"button",
			{
				name: "Show more",
			},
		);
		scrollHeight.mockReturnValue(60);
		rerender(
			{
				...BASE,
				goal:
				{
					...GOAL,
					iterations: 7,
					lastReason: "fake long reason",
				},
			},
		);
		const toggle = within(goalSection()).getByRole(
			"button",
			{
				name: "Show more",
			},
		);
		const collapsed = toggle.getAttribute("aria-expanded");
		fireEvent.click(toggle);

		expect(
			{
				fits,
				collapsed,
				expanded: toggle.getAttribute("aria-expanded"),
				label: toggle.textContent,
				lines: goalLines().map((line) => line.className),
			},
		).toStrictEqual(
			{
				fits: null,
				collapsed: "false",
				expanded: "true",
				label: "Show less",
				lines: ["text-primary", "text-footnote text-muted-as-secondary"],
			},
		);
	});

	it("shows Edit goal and Clear goal only with a composer mounted, and only Clear without edit text", async () =>
	{
		const buttons = () =>
			within(goalSection())
				.queryAllByRole("button")
				.map((button) => button.getAttribute("aria-label"))
				.filter((label) => label?.endsWith(" goal"));
		const rerender = await renderCards(
			{
				...BASE,
				goal: GOAL,
			},
		);
		const none = buttons();
		act(() =>
		{
			fakeComposer();
		});
		const both = buttons();
		const icons = ["Edit goal", "Clear goal"].map((label) =>
		{
			const icon = goalSection().querySelector(`[aria-label='${label}'] [data-cds='Icon']`);
			return {
				label,
				glyph: icon?.getAttribute("class"),
				style: icon?.getAttribute("style"),
			};
		});
		const anatomy = ["Edit goal", "Clear goal"].map((name) =>
		{
			const button = within(goalSection()).getByRole(
				"button",
				{
					name,
				},
			);
			return [
				cdsButtonAnatomy(button),
				button.getAttribute("data-size"),
				button.getAttribute("data-cds-ghost"),
				button.getAttribute("data-cds-icon-only"),
			];
		});
		const wrapper = goalSection().querySelector("[aria-label='Edit goal']")?.closest("div")?.className;
		const row = goalSection().querySelector("[aria-label='Edit goal']")?.closest("div")?.parentElement?.className;
		const {editText: _, ...noEditText} = GOAL;
		rerender(
			{
				...BASE,
				goal: noEditText,
			},
		);

		expect(
			{
				none,
				both,
				icons,
				anatomy,
				wrapper,
				row,
				clearOnly: buttons(),
			},
		).toStrictEqual(
			{
				none: [],
				both: ["Edit goal", "Clear goal"],
				icons: [
					{
						label: "Edit goal",
						glyph: "lucide lucide-pencil",
						style: "flex-shrink: 0; font-size: calc(1rem * var(--cds-rem-scale, 1));",
					},
					{
						label: "Clear goal",
						glyph: "lucide lucide-trash lucide-trash-2",
						style: "flex-shrink: 0; font-size: calc(1rem * var(--cds-rem-scale, 1));",
					},
				],
				anatomy: [
					[restingCdsButton("ghost", "", "xs", undefined, true), "xs", "", ""],
					[restingCdsButton("ghost", "", "xs", "-me-1", true), "xs", "", ""],
				],
				wrapper:
					"flex shrink-0 opacity-0 empty:hidden group-hover/railcard:opacity-100 group-has-[:focus-visible]/railcard:opacity-100 touch:opacity-100",
				row: "flex items-start gap-xs px-2 py-1",
				clearOnly: ["Clear goal"],
			},
		);
	});

	it("prefills /goal with the edit text, then /goal clear in its place, without a toast", async () =>
	{
		const box = fakeComposer();
		await renderCards(
			{
				...BASE,
				goal: GOAL,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Edit goal",
				},
			),
		);
		const edited = box.text;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Clear goal",
				},
			),
		);

		expect(
			{
				edited,
				cleared: box.text,
				refused: document.body.textContent.includes("Can’t"),
			},
		).toStrictEqual(
			{
				edited: "/goal fake goal",
				cleared: "/goal clear",
				refused: false,
			},
		);
	});

	it("leaves another draft alone and warns once, the edit refusal replacing the clear one", async () =>
	{
		const box = fakeComposer("other fake draft");
		await renderCards(
			{
				...BASE,
				goal: GOAL,
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Clear goal",
				},
			),
		);
		const clearToast = document.body.textContent.includes(
			"Can’t clear the goal while the message box has a draft. You can send or clear the draft first.",
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Edit goal",
				},
			),
		);
		const text = document.body.textContent;

		expect(
			{
				draft: box.text,
				clearToast,
				editToast: text.includes(
					"Can’t edit the goal while the message box has a draft. You can send or clear it first.",
				),
				clearToastAfterEdit: text.includes("Can’t clear the goal while"),
			},
		).toStrictEqual(
			{
				draft: "other fake draft",
				clearToast: true,
				editToast: true,
				clearToastAfterEdit: false,
			},
		);
	});

	it("fades the card out over 200ms when the goal ends, inert until the fade finishes", async () =>
	{
		let finish: () => void = () =>
		{
		};
		const animate = vi.fn<
			() =>
			{
				finished: Promise<void>;
				cancel: () => void;
			}
		>(() => (
		{
			finished: new Promise<void>((resolve) =>
			{
				finish = resolve;
			}),
			cancel: () =>
			{
			},
		}));
		Object.defineProperty(
			HTMLElement.prototype,
			"animate",
			{
				configurable: true,
				value: animate,
			},
		);
		onTestFinished(() =>
		{
			Reflect.deleteProperty(HTMLElement.prototype, "animate");
		});
		const rerender = await renderCards(
			{
				...BASE,
				goal: GOAL,
			},
		);
		rerender(
			{
				...BASE,
				goal: null,
			},
		);
		const slot = document.querySelector("[data-rail-card='goal']");
		const during =
		{
			mounted: slot !== null,
			inert: slot?.hasAttribute("inert"),
			calls: animate.mock.calls,
		};
		await act(async () =>
		{
			finish();
			await Promise.resolve();
		});

		expect(
			{
				during,
				after: document.querySelector("[data-rail-card='goal']"),
			},
		).toStrictEqual(
			{
				during:
				{
					mounted: true,
					inert: true,
					calls: [
						[
							[
								{
									opacity: 0,
								},
							],
							{
								duration: 200,
								easing: "ease-out",
								fill: "forwards",
							},
						],
					],
				},
				after: null,
			},
		);
	});
});

describe("cards from local data", () =>
{
	it("shows only Environment and Context's placeholder when the session has nothing else", async () =>
	{
		openContextByDefault();
		rememberConnectors(
			{
				[SESSION_ID]:
				{
					none: true,
					at: 1,
				},
			},
		);
		await renderCards(BASE);

		expect(
			{
				cards: cards(),
				context: screen
					.getByRole(
						"region",
						{
							name: /^Context/,
						},
					)
					.querySelector("[data-rail-body]")?.textContent,
			},
		).toStrictEqual(
			{
				cards: [
					["environment", "alice/sync-upstream"],
					["context", null],
				],
				context: "Send a message to see context usage.",
			},
		);
	});

	it("renders every card with content in upstream's order, with its summary", async () =>
	{
		await renderCards(FULL, seed);

		expect(cards()).toStrictEqual([
			["environment", "alice/sync-upstream"],
			["context", "19%"],
			["connectors", "1 to reconnect"],
			["outputs", "1"],
			["pullRequests", "1 pull request"],
			["servers", "1 running"],
			["backgroundTasks", "1 running"],
		]);
	});

	it("lists each card's rows once expanded", async () =>
	{
		await renderCards(FULL, seed);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Connectors/,
				},
			),
			{
				altKey: true,
			},
		);

		expect(
			{
				connectors: rows("Connectors"),
				progress: screen.queryByRole(
					"region",
					{
						name: /^Progress/,
					},
				),
				outputs: rows("Outputs"),
				changes: rows("Changes"),
				servers: rows("Servers"),
				backgroundTasks: rows("Background tasks"),
				railGlyphMarkers: document.querySelectorAll("[data-rail-glyph]").length,
				context: screen
					.getByRole(
						"progressbar",
						{
							name: "Context window",
						},
					)
					.getAttribute("aria-valuenow"),
				usage: screen.queryByRole(
					"progressbar",
					{
						name: "Session limit",
					},
				),
			},
		).toStrictEqual(
			{
				connectors: [
					["Linear", "Authenticate"],
					["Github", null],
				],
				progress: null,
				outputs: [["Rail report", null]],
				changes: [["Sync fork with upstream", "#42 +120−8"]],
				servers: [["localhost:7611", null]],
				backgroundTasks: [
					["Run the dev server", null],
					["1 finished", null],
				],
				railGlyphMarkers: 0,
				context: "19",
				usage: null,
			},
		);
	});

	describe("Changes row", () =>
	{
		const DIFF_KEY = sessionDiffQueryOptions(SESSION_ID, "uncommitted").queryKey;
		const NO_PR: SessionRailInputs =
		{
			...FULL,
			pr: null,
			prStatus: null,
		};

		/** Upstream draws the row form only when no PR is linked. */
		async function renderChanges(inputs: SessionRailInputs = NO_PR): Promise<QueryClient>
		{
			let captured: QueryClient | undefined;
			await renderCards(inputs, (client) =>
			{
				seed(client);
				captured = client;
			});
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: /^Connectors/,
					},
				),
				{
					altKey: true,
				},
			);
			if (captured === undefined) throw new Error("renderCards did not prepare a client");
			return captured;
		}

		/** Writes new diff stats; the query cache notifies observers on a 0ms timer. */
		async function setDiff(client: QueryClient, additions: number, deletions: number)
		{
			await act(async () =>
			{
				client.setQueryData(
					DIFF_KEY,
					{
						scope: "uncommitted",
						source: "git",
						root: "/repo",
						stats:
						{
							files: 3,
							additions,
							deletions,
						},
						files: [],
					},
				);
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});
		}

		function changesRow(): HTMLElement
		{
			return screen.getByRole(
				"button",
				{
					name: /^Open changes,/,
				},
			);
		}

		describe("while the diff loads", () =>
		{
			beforeEach(() =>
			{
				vi.useFakeTimers(
					{
						toFake: ["setTimeout", "clearTimeout"],
					},
				);
			});

			afterEach(() =>
			{
				vi.useRealTimers();
			});

			async function renderPending(): Promise<QueryClient>
			{
				const clients: QueryClient[] = [];
				await renderCards(NO_PR, (client) =>
				{
					seed(client);
					client.removeQueries(
						{
							queryKey: DIFF_KEY,
						},
					);
					clients.push(client);
				});
				const [client] = clients;
				if (client === undefined) throw new Error("no query client");
				return client;
			}

			async function landDiff(client: QueryClient, files: number)
			{
				await act(async () =>
				{
					client.setQueryData(
						DIFF_KEY,
						{
							scope: "uncommitted",
							source: "git",
							root: "/repo",
							stats:
							{
								files,
								additions: files * 5,
								deletions: files,
							},
							files: [],
						},
					);
					await vi.advanceTimersByTimeAsync(0);
				});
			}

			function advance(ms: number)
			{
				act(() =>
				{
					vi.advanceTimersByTime(ms);
				});
			}

			/** The Changes card's body: its reserve's look, or its stat button's name; null without a card. */
			function changesBody()
			{
				const body = document.querySelector("[data-rail-section='pullRequests'] [data-rail-body]");
				if (body === null) return null;
				const reserve = body.querySelector<HTMLElement>("[data-rail-pr-entries-reserve]");
				if (reserve === null)
					return body.querySelector("button[aria-label^='Open changes']")?.getAttribute("aria-label");
				return {
					first: body.firstElementChild === reserve,
					height: reserve.style.height,
					className: reserve.className,
					bars: [...reserve.querySelectorAll("[data-rail-placeholder]")].map((each) => [
						each.getAttribute("data-rail-placeholder"),
						each.querySelectorAll("[data-skeleton]").length,
					]),
					statuses: body.querySelectorAll("[role='status']").length,
				};
			}

			const RESERVE =
			{
				first: true,
				height: "82px",
				className: "relative shrink-0 overflow-hidden",
				bars: [
					["entry", 3],
					["row", 2],
				],
				statuses: 0,
			};

			it("reserves the remembered height until the diff lands, then records the settled body's height after 1000ms", async () =>
			{
				const resizes: Array<() => void> = [];
				vi.stubGlobal(
					"ResizeObserver",
					class extends FakeObserver
					{
						constructor(callback: ResizeObserverCallback)
						{
							super();
							resizes.push(() =>
							{
								callback([], this);
							});
						}
					},
				);
				vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32);
				recordRailPrEntriesHeight(SESSION_ID, 82);
				const client = await renderPending();
				const pending = changesBody();
				advance(2000);
				const unsettled = readRailPrEntriesHeight(SESSION_ID);
				await landDiff(client, 1);
				const landed = changesBody();
				for (const resize of resizes) resize();
				advance(999);
				const early = readRailPrEntriesHeight(SESSION_ID);
				advance(1);
				const settled = readRailPrEntriesHeight(SESSION_ID);
				await landDiff(client, 0);
				advance(1000);

				expect(
					{
						pending,
						unsettled,
						landed,
						early,
						settled,
						emptied: [changesBody(), readRailPrEntriesHeight(SESSION_ID)],
					},
				).toStrictEqual(
					{
						pending: RESERVE,
						unsettled: 82,
						landed: "Open changes, 5 added, 1 removed",
						early: 82,
						settled: 32,
						emptied: [null, 0],
					},
				);
			});

			it("drops the reserve after 6000ms, and shows no card when no height is remembered", async () =>
			{
				await renderPending();
				const unremembered = changesBody();
				cleanup();
				recordRailPrEntriesHeight(SESSION_ID, 82);
				await renderPending();
				advance(5999);
				const late = changesBody();
				advance(1);

				expect(
					{
						unremembered,
						late,
						timedOut: changesBody(),
					},
				).toStrictEqual(
					{
						unremembered: null,
						late: RESERVE,
						timedOut: null,
					},
				);
			});
		});

		it("renders upstream's animated rail stat with the Open changes label", async () =>
		{
			stubReducedMotion(false);
			await renderChanges();
			const row = changesRow();
			expect(
				{
					label: row.getAttribute("aria-label"),
					stat: row.lastElementChild?.innerHTML,
				},
			).toStrictEqual(
				{
					label: "Open changes, 120 added, 8 removed",
					stat: '<span dir="ltr" class="tabular-nums [font-feature-settings:\'case\'] inline-flex shrink-0 gap-1 text-body"><span class="sr-only">120 additions, 8 deletions</span><span aria-hidden="true" class="contents"><span class="text-git-added">+120</span><span class="text-git-removed">−8</span></span></span>',
				},
			);
		});

		it("eases the hint to new diff counts, with the label and sr line at the new counts at once", async () =>
		{
			stubReducedMotion(false);
			const client = await renderChanges();
			const frames = installFrameQueue();
			await setDiff(client, 1220, 8);
			const read = () => (
			{
				label: changesRow().getAttribute("aria-label"),
				visible: hintText(changesRow().querySelector("[dir='ltr']")),
				sr: changesRow().querySelector(".sr-only")?.textContent,
			});
			const seen = [read()];
			for (const ts of [200, 400])
			{
				act(() =>
				{
					frames.frame(ts);
				});
				seen.push(read());
			}
			const final =
			{
				label: "Open changes, 1,220 added, 8 removed",
				sr: "1,220 additions, 8 deletions",
			};
			expect(seen).toStrictEqual([
				{
					...final,
					visible: "+120−8",
				},
				{
					...final,
					visible: "+1083−8",
				},
				{
					...final,
					visible: "+1220−8",
				},
			]);
		});

		it("snaps the hint to new diff counts under reduced motion", async () =>
		{
			stubReducedMotion(true);
			const client = await renderChanges();
			const frames = installFrameQueue();
			await setDiff(client, 220, 8);
			expect(
				{
					visible: hintText(changesRow().querySelector("[dir='ltr']")),
					pending: frames.pending(),
				},
			).toStrictEqual(
				{
					visible: "+220−8",
					pending: [],
				},
			);
		});

		function changesRowDiv(): HTMLElement
		{
			const row = document.querySelector<HTMLElement>("[data-rail-changes-row]");
			if (row === null) throw new Error("no Changes row");
			return row;
		}

		function moreOptions(): HTMLElement
		{
			return screen.getByRole(
				"button",
				{
					name: "More options for alice/sync-upstream",
				},
			);
		}

		function registerChangesPane()
		{
			unregisters.push(
				registerPane(
					"changes",
					{
						title: "Changes",
						render: () => <p>changes pane body</p>,
					},
				),
			);
		}

		async function flush()
		{
			await act(async () =>
			{
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});
		}

		it("draws upstream's row form: a div with the plus-minus glyph, the stat button, a spacer and the sr-only menu", async () =>
		{
			stubReducedMotion(false);
			await renderChanges();
			const row = changesRowDiv();
			const button = changesRow();
			const {result} = renderHook(() => useShortcutKeys("toggle_changes"));
			const statButton = restingCdsButton("ghost", "120 additions, 8 deletions+120−8", "xxs", "-mx-1.5");
			expect(
				{
					outer: [
						row.parentElement?.tagName,
						row.parentElement?.getAttribute("role"),
						row.parentElement?.className,
					],
					row: [row.tagName, row.getAttribute("role"), row.className, row.getAttribute("title")],
					slots: [...row.children].map((child) => [child.tagName, child.className]),
					uncommitted: screen.queryByText("Uncommitted changes"),
					keyShortcuts: button.getAttribute("aria-keyshortcuts"),
					buttonAnatomy: cdsButtonAnatomy(button),
					buttonStep: [button.getAttribute("data-step"), button.getAttribute("data-size")],
					mouseDownAllowed: fireEvent.mouseDown(button),
				},
			).toStrictEqual(
				{
					outer: ["DIV", "none", "flex min-w-0 flex-col gap-sm"],
					row: [
						"DIV",
						null,
						"flex min-h-8 w-full min-w-0 items-center gap-sm gap-x-2.5 px-2 text-body",
						null,
					],
					slots: [
						["SPAN", "flex size-5 shrink-0 items-center justify-center text-secondary [&_svg]:size-4"],
						["BUTTON", statButton.root],
						["SPAN", "flex-1"],
						["SPAN", "sr-only flex shrink-0 focus-within:not-sr-only has-[[data-popup-open]]:not-sr-only"],
					],
					uncommitted: null,
					keyShortcuts: result.current.ariaKeyShortcuts,
					buttonAnatomy: statButton,
					buttonStep: ["1", null],
					mouseDownAllowed: false,
				},
			);
		});

		it("groups large counts in the stat button's name", async () =>
		{
			stubReducedMotion(true);
			const client = await renderChanges();
			await setDiff(client, 1234, 5);
			expect(changesRow().getAttribute("aria-label")).toBe("Open changes, 1,234 added, 5 removed");
		});

		it("shows the Open changes tooltip with the toggle-changes keys on focus", async () =>
		{
			stubReducedMotion(true);
			await renderChanges();
			const {result} = renderHook(() => useShortcutKeys("toggle_changes"));
			act(() =>
			{
				changesRow().focus();
			});
			const tooltip = await screen.findByRole("tooltip");
			const keycaps = render(<Shortcut keys={result.current.keys} variant="text" />).container.textContent;
			expect(tooltip.textContent).toBe(`Open changes${keycaps}`);
		});

		it("opens the Changes pane from the stat button", async () =>
		{
			stubReducedMotion(true);
			registerChangesPane();
			await renderChanges();
			fireEvent.click(changesRow());
			await flush();
			expect(screen.queryAllByText("changes pane body").map((body) => body.tagName)).toStrictEqual(["P"]);
		});

		it("draws a row per repository from the diffs the Changes panes read, with the PR on the cwd's only, and toggles another repository's own pane", async () =>
		{
			stubReducedMotion(true);
			stubSettings(
				{
					diffHideWhitespace: true,
				},
			);
			onTestFinished(() =>
			{
				outsideProvider.settings = null;
			});
			const definition = (title: string) => (
			{
				title,
				render: () => <p>{`${title} body`}</p>,
			});
			unregisters.push(
				registerPane(
					"changes",
					{
						...definition("Changes"),
						forRepo: (root) => definition(`Changes: ${root}`),
					},
				),
			);
			const repoDiff = (root: string, files: number) => (
			{
				scope: "uncommitted",
				source: "git" as const,
				root,
				stats:
				{
					files,
					additions: files * 5,
					deletions: files,
				},
				files: [],
			});
			await renderCards(FULL, (client) =>
			{
				seed(client);
				client.setQueryData(
					sessionDiffScopesQueryOptions(SESSION_ID).queryKey,
					{
						kind: "no-git",
						repos: [
							{
								root: "/w/main",
								primary: true,
							},
							{
								root: "/w/peer",
								primary: false,
							},
							{
								root: "/w/clean",
								primary: false,
							},
						],
					},
				);
				for (const [repo, files] of [
					[undefined, 2],
					["/w/peer", 1],
					["/w/clean", 0],
				] as const)
					client.setQueryData(
						sessionDiffQueryOptions(
							SESSION_ID,
							"uncommitted",
							{
								hideWhitespace: true,
								repo,
							},
						).queryKey,
						repoDiff(repo ?? "/w/main", files),
					);
			});
			const changesRows = () =>
				screen
					.getAllByRole(
						"button",
						{
							name: /^Open changes,/,
						},
					)
					.map((button) =>
					{
						const row = button.closest("[role='group']");
						return {
							name: row
								?.getAttribute("aria-labelledby")
								?.split(" ")
								.map((id) => document.getElementById(id)?.textContent)
								.join(" "),
							stat: button.getAttribute("aria-label"),
							links: [...(row?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href")),
						};
					});
			const panes = () =>
				[...document.querySelectorAll("[data-pane-kind]")].map((pane) => pane.getAttribute("data-pane-kind"));
			const drawn = changesRows();
			const seen: Array<Array<string | null>> = [];
			for (const name of [/^Open changes, 5 added/, /^Open changes, 10 added/, /^Open changes, 5 added/])
			{
				fireEvent.click(
					screen.getByRole(
						"button",
						{
							name,
						},
					),
				);
				await flush();
				seen.push(panes());
			}

			expect(
				{
					drawn,
					seen,
				},
			).toStrictEqual(
				{
					drawn: [
						{
							name: "Sync fork with upstream main #42",
							stat: "Open changes, 10 added, 2 removed",
							links: ["https://github.com/alice/avalonlogs/pull/42"],
						},
						{
							name: "peer",
							stat: "Open changes, 5 added, 1 removed",
							links: [],
						},
					],
					seen: [[changesTileId("/w/peer")], [changesTileId("/w/peer"), "changes"], ["changes"]],
				},
			);
		});

		it("keeps the More options trigger sr-only until focused, named for the branch", async () =>
		{
			stubReducedMotion(true);
			await renderChanges();
			const trigger = moreOptions();
			expect(
				{
					wrapper: trigger.closest("[data-rail-changes-row] > span:last-child")?.className,
					expanded: trigger.getAttribute("aria-expanded"),
				},
			).toStrictEqual(
				{
					wrapper: "sr-only flex shrink-0 focus-within:not-sr-only has-[[data-popup-open]]:not-sr-only",
					expanded: "false",
				},
			);
		});

		it("opens View changes from a right-click on the row", async () =>
		{
			stubReducedMotion(true);
			registerChangesPane();
			await renderChanges();
			fireEvent.contextMenu(changesRowDiv());
			const items = await screen.findAllByRole("menuitem");
			const names = items.map((item) => item.textContent);
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name: "View changes",
					},
				),
			);
			await flush();
			expect(
				{
					names,
					pane: screen.queryAllByText("changes pane body").map((body) => body.tagName),
				},
			).toStrictEqual(
				{
					names: ["View changes"],
					pane: ["P"],
				},
			);
		});

		it("moves focus between the stat button and the menu trigger with the arrow keys", async () =>
		{
			stubReducedMotion(true);
			await renderChanges();
			const stat = changesRow();
			const trigger = moreOptions();
			const seen: Array<string | null> = [];
			const press = (key: string) =>
			{
				fireEvent.keyDown(
					document.activeElement ?? document.body,
					{
						key,
					},
				);
				seen.push(document.activeElement?.getAttribute("aria-label") ?? null);
			};
			act(() =>
			{
				stat.focus();
			});
			press("ArrowRight");
			press("ArrowLeft");
			press("End");
			press("Home");
			press("ArrowDown");
			expect(
				{
					seen,
					triggerName: trigger.getAttribute("aria-label"),
				},
			).toStrictEqual(
				{
					seen: [
						"More options for alice/sync-upstream",
						"Open changes, 120 added, 8 removed",
						"More options for alice/sync-upstream",
						"Open changes, 120 added, 8 removed",
						"More options for alice/sync-upstream",
					],
					triggerName: "More options for alice/sync-upstream",
				},
			);
		});

		function stackedRow(): HTMLElement
		{
			const link = screen.getByRole(
				"link",
				{
					name: "Sync fork with upstream",
				},
			);
			const row = link.closest<HTMLElement>("[data-testid='rail-rows'] > *");
			if (row === null) throw new Error("no stacked Changes row");
			return row;
		}

		it("draws upstream's stacked form for a conflicting linked PR: one row with the PR glyph, title link, menu and a #N footnote with the stat", async () =>
		{
			stubReducedMotion(true);
			await renderChanges(
				{
					...FULL,
					prStatus:
					{
						number: 42,
						state: "open",
						...FULL.prStatus,
						conflicting: true,
					},
				},
			);
			const row = stackedRow();
			const link = screen.getByRole(
				"link",
				{
					name: "Sync fork with upstream",
				},
			);
			const stat = changesRow();
			const trigger = screen.getByRole(
				"button",
				{
					name: "More options for Sync fork with upstream",
				},
			);
			const subLine = stat.closest(".text-footnote.text-muted-as-secondary");
			expect(
				{
					rowCount: within(row.parentElement ?? row).queryAllByRole("link").length,
					row: [row.tagName, row.getAttribute("role"), row.getAttribute("aria-labelledby"), row.className],
					glyphSlot: row.firstElementChild?.className,
					glyph: [
						row.firstElementChild?.firstElementChild?.getAttribute("role"),
						row.firstElementChild?.firstElementChild?.getAttribute("aria-label"),
						row.firstElementChild?.firstElementChild?.className,
					],
					column: row.children[1]?.className,
					titleBlock: row.children[1]?.firstElementChild?.className,
					titleLine: link.parentElement?.parentElement?.className,
					titleSlot: [link.parentElement?.tagName, link.parentElement?.id, link.parentElement?.className],
					link: [
						link.getAttribute("href"),
						link.getAttribute("target"),
						link.getAttribute("rel"),
						link.className,
					],
					triggerClass: trigger.className.split(" ").includes("-my-0.5"),
					subLine: subLine?.className,
					wrap: subLine?.firstElementChild?.className,
					number: [
						subLine?.firstElementChild?.firstElementChild?.tagName,
						subLine?.firstElementChild?.firstElementChild?.id,
						subLine?.firstElementChild?.firstElementChild?.className,
						subLine?.firstElementChild?.firstElementChild?.innerHTML,
					],
					statWrapper: subLine?.firstElementChild?.children[1]?.className,
					statClass: stat.querySelector("[dir='ltr']")?.className,
					statName: stat.getAttribute("aria-label"),
					rowForm: document.querySelector("[data-rail-changes-row]"),
					uncommitted: screen.queryByText("Uncommitted changes"),
				},
			).toStrictEqual(
				{
					rowCount: 1,
					row: ["DIV", null, null, "flex min-w-0 gap-sm gap-x-2.5 px-2 py-1"],
					glyphSlot: "flex size-5 shrink-0 items-center justify-center",
					glyph: ["img", "Merge conflicts", "inline-flex shrink-0 text-git-conflicting"],
					column: "flex min-w-0 flex-1 flex-col gap-sm",
					titleBlock: "flex min-w-0 flex-col gap-0.5",
					titleLine: "flex h-5 min-w-0 items-center gap-sm",
					titleSlot: ["SPAN", "", "flex min-w-0 flex-1"],
					link: [
						"https://github.com/alice/avalonlogs/pull/42",
						"_blank",
						"noopener noreferrer",
						"min-w-0 text-primary hover:underline focus-visible:underline focus-visible:outline-hidden",
					],
					triggerClass: true,
					subLine: "flex min-h-4 min-w-0 items-center gap-1.5 text-footnote text-muted-as-secondary",
					wrap: "-my-0.5 flex h-5 min-w-0 flex-wrap content-start items-center gap-x-1.5 gap-y-1 overflow-y-clip focus-within:flex-nowrap focus-within:overflow-y-visible",
					number: ["SPAN", "", "flex h-5 min-w-0 items-center gap-1", '<span class="shrink-0">#42</span>'],
					statWrapper: "-my-0.5 flex shrink-0",
					statClass: "tabular-nums [font-feature-settings:'case'] inline-flex shrink-0 gap-1 text-footnote",
					statName: "Open changes, 120 added, 8 removed",
					rowForm: null,
					uncommitted: null,
				},
			);
		});

		it("opens the stacked row's PR menu from its trigger and from a right-click", async () =>
		{
			stubReducedMotion(true);
			registerChangesPane();
			await renderChanges(FULL);
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "More options for Sync fork with upstream",
					},
				),
			);
			const fromTrigger = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
			fireEvent.keyDown(
				document.activeElement ?? document.body,
				{
					key: "Escape",
				},
			);
			await flush();
			fireEvent.contextMenu(stackedRow());
			const fromRightClick = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
			fireEvent.click(
				screen.getByRole(
					"menuitem",
					{
						name: "View changes",
					},
				),
			);
			await flush();
			expect(
				{
					fromTrigger,
					fromRightClick,
					pane: screen.queryAllByText("changes pane body").map((body) => body.tagName),
				},
			).toStrictEqual(
				{
					fromTrigger: ["Open on GitHub", "Copy link", "View changes"],
					fromRightClick: ["Open on GitHub", "Copy link", "View changes"],
					pane: ["P"],
				},
			);
		});
	});

	it("opens a background task in the Background tasks pane, which swaps the rail out", async () =>
	{
		unregisters.push(
			registerPane(
				"background-tasks",
				{
					title: "Background tasks",
					render: () => <p>tasks pane body</p>,
				},
			),
		);
		await renderCards(FULL, seed);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open Run the dev server in background tasks",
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

		expect(
			screen
				.getAllByRole(
					"region",
					{
						name: "Background tasks",
					},
				)
				.flatMap((region) => within(region).queryAllByText("tasks pane body"))
				.map((body) => body.tagName),
		).toStrictEqual(["P"]);
	});
});

describe("Background tasks card", () =>
{
	function runningTask(index: number, startedAt: string | null = null): BackgroundTask
	{
		return {
			id: `b${index}`,
			parentTaskId: null,
			toolUseId: `toolu_${index}`,
			kind: "bash",
			description: `Task ${index}`,
			command: null,
			status: "running",
			output: null,
			summary: null,
			outputFile: null,
			startedAt,
			stopsAt: null,
			completedAt: null,
			durationMs: null,
		};
	}

	function finishedTask(): BackgroundTask
	{
		return {
			...runningTask(99),
			description: "Done",
			status: "completed",
		};
	}

	function withTasks(running: BackgroundTask[], finished: BackgroundTask[] = []): SessionRailInputs
	{
		return {
			...BASE,
			backgroundTasks:
			{
				running,
				finished,
			},
		};
	}

	const SIX = [1, 2, 3, 4, 5, 6].map((index) => runningTask(index));

	it("lists four running tasks, then a collapsed Show more", async () =>
	{
		await renderCards(withTasks(SIX));

		expect(
			{
				rows: rows("Background tasks"),
				expanded: screen
					.getByRole(
						"button",
						{
							name: "Show more",
						},
					)
					.getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				rows: [
					["Task 1", null],
					["Task 2", null],
					["Task 3", null],
					["Task 4", null],
					["Show more", null],
				],
				expanded: "false",
			},
		);
	});

	it("lines the task rows and Show more at upstream's 32px with an 8px row pad (the lined rail's min-h-6.5 to list-row rewrite)", async () =>
	{
		await renderCards(withTasks(SIX));
		const picked = (element: Element | null | undefined) =>
			["min-h-8", "min-h-6.5", "gap-2.5", "px-2", "px-1", "text-ink-muted", "text-muted-as-secondary"].filter(
				(each) => element?.className.split(" ").includes(each),
			);

		expect(
			{
				row: picked(
					screen.getByRole(
						"button",
						{
							name: "Open Task 1 in background tasks",
						},
					),
				),
				showMore: picked(
					screen.getByRole(
						"button",
						{
							name: "Show more",
						},
					),
				),
			},
		).toStrictEqual(
			{
				row: ["min-h-8", "gap-2.5", "px-2"],
				showMore: ["min-h-8", "px-2", "text-muted-as-secondary"],
			},
		);
	});

	it("expands in place to every running task with Show less, and collapses back", async () =>
	{
		await renderCards(withTasks(SIX));
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show more",
				},
			),
		);
		const expanded =
		{
			rows: rows("Background tasks"),
			expanded: screen
				.getByRole(
					"button",
					{
						name: "Show less",
					},
				)
				.getAttribute("aria-expanded"),
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show less",
				},
			),
		);

		expect(
			{
				expanded,
				collapsed: rows("Background tasks").length,
			},
		).toStrictEqual(
			{
				expanded:
				{
					rows: [
						["Task 1", null],
						["Task 2", null],
						["Task 3", null],
						["Task 4", null],
						["Task 5", null],
						["Task 6", null],
						["Show less", null],
					],
					expanded: "true",
				},
				collapsed: 5,
			},
		);
	});

	it("focuses the first newly shown row when Show more is pressed from the keyboard", async () =>
	{
		await renderCards(withTasks(SIX));
		const toggle = screen.getByRole(
			"button",
			{
				name: "Show more",
			},
		);
		toggle.focus();
		fireEvent.click(
			toggle,
			{
				detail: 0,
			},
		);

		expect(document.activeElement?.getAttribute("aria-label")).toBe("Open Task 5 in background tasks");
	});

	it("labels each row as opening it in background tasks", async () =>
	{
		await renderCards(withTasks([runningTask(1)]));

		expect(
			within(
				screen.getByRole(
					"region",
					{
						name: /^Background tasks/,
					},
				),
			)
				.getAllByRole(
					"button",
					{
						name: /^Open /,
					},
				)
				.map((row) => row.getAttribute("aria-label")),
		).toStrictEqual(["Open Task 1 in background tasks"]);
	});

	it("shows how long a running task has run, after the loops with their next run, which open the pane", async () =>
	{
		const now = new Date(2026, 8, 28, 10, 0).getTime();
		vi.spyOn(Date, "now").mockReturnValue(now);
		const open = vi.fn<BackgroundTasksOpener["open"]>();
		const inputs: SessionRailInputs =
		{
			...withTasks([runningTask(1, new Date(now - 2 * 3_600_000).toISOString())]),
			loops: [
				{
					id: "10092a5e",
					cron: "30 14 28 9 *",
					humanSchedule: null,
					recurring: false,
					prompt: "",
					nextRunAt: null,
				},
				{
					id: "10091a5e",
					cron: "*/5 * * * *",
					humanSchedule: "Every 5 minutes",
					recurring: true,
					prompt: "Poll the fabricated queue",
					nextRunAt: now + 252_000,
				},
			],
		};
		const rerender = await renderCards(
			inputs,
			undefined,
			{
				open,
				running: new Map(),
				launched: new Map(),
			},
		);
		const opener = screen.getByRole(
			"button",
			{
				name: "Open Poll the fabricated queue in Background tasks",
			},
		);
		fireEvent.click(opener);
		const listed = rows("Background tasks");
		const summary = cards().find(([title]) => title === "backgroundTasks");
		rerender(
			{
				...inputs,
				backgroundTasks:
				{
					running: [],
					finished: [],
				},
			},
		);

		expect(
			{
				listed,
				summary,
				title: opener.title,
				icon: opener.querySelector("svg")?.classList.contains("lucide-clock"),
				opened: open.mock.calls,
				loopsOnly: rows("Background tasks"),
			},
		).toStrictEqual(
			{
				listed: [
					["Poll the fabricated queue", "Next 4m 12s"],
					["Scheduled prompt", null],
					["Task 1", "2h 0m"],
				],
				summary: ["backgroundTasks", "3 running"],
				title: "Every 5 minutes */5 * * * *",
				icon: true,
				opened: [[undefined]],
				loopsOnly: [
					["Poll the fabricated queue", "Next 4m 12s"],
					["Scheduled prompt", null],
				],
			},
		);
	});

	it("gives the finished row the agents icon", async () =>
	{
		await renderCards(withTasks([runningTask(1)], [finishedTask()]));
		const finished = screen.getByRole(
			"button",
			{
				name: "1 finished",
			},
		);

		expect(finished.querySelector("svg")?.getAttribute("class")).toContain("lucide-bot");
	});

	it("opens Background tasks focused on the clicked row, the agent's transcript, or the Finished section", async () =>
	{
		const open = vi.fn<BackgroundTasksOpener["open"]>();
		const agent: BackgroundTask =
		{
			...runningTask(2),
			id: "a2",
			kind: "agent",
			description: "Review the diff",
		};
		await renderCards(
			withTasks([runningTask(1), agent], [finishedTask(), finishedTask()]),
			undefined,
			{
				open,
				running: new Map(),
				launched: new Map(),
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open Task 1 in background tasks",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open Review the diff in background tasks",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "2 finished",
				},
			),
		);

		expect(open.mock.calls).toStrictEqual([
			[
				{
					taskId: "b1",
				},
			],
			[
				{
					agent:
					{
						id: "a2",
						description: "Review the diff",
					},
				},
			],
			[
				{
					finished: true,
				},
			],
		]);
	});

	it("leaves the rail when only finished tasks remain", async () =>
	{
		await renderCards(withTasks([], [finishedTask()]));

		expect(document.querySelector('[data-rail-section="backgroundTasks"]')).toBe(null);
	});

	describe("per-row Stop", () =>
	{
		afterEach(() =>
		{
			resetStoppingTasks();
			resetStoppingLoops();
		});

		/** The session's real stop control over a stop request that never answers, or `answer` when given. */
		function liveStop(
			running: BackgroundTask[],
			answer: () => Promise<void> = async () => new Promise<void>(() => {}),
		)
		{
			return renderHook(() =>
				useBackgroundTaskStop(
					{
						sessionId: SESSION_ID,
						enabled: true,
						running,
						toast: () =>
						{
						},
						stop: answer,
					},
				),
			).result.current;
		}

		function stopButtons()
		{
			return screen.queryAllByRole(
				"button",
				{
					name: "Stop this task",
				},
			);
		}

		it("puts a flush-end ghost Stop after each running row's open button, in a pe-xs row", async () =>
		{
			const running = [runningTask(1), runningTask(2)];
			await renderCards(
				{
					...withTasks(running, [finishedTask()]),
					taskStop: liveStop(running),
				},
			);
			expect(
				stopButtons().map((button) => (
				{
					row: button.closest("[data-rail-task-row]")?.className,
					before: button.closest("[data-rail-task-row]")?.firstElementChild?.getAttribute("aria-label"),
					anatomy: cdsButtonAnatomy(button),
					glyph: button.querySelector<SVGElement>("[data-cds=Icon]")?.style.fontSize,
				})),
			).toStrictEqual([
				{
					row: "flex min-w-0 items-center pe-xs",
					before: "Open Task 1 in background tasks",
					anatomy: restingCdsButton("ghost", "", "xs", "-me-1", true),
					glyph: iconFontSize(16),
				},
				{
					row: "flex min-w-0 items-center pe-xs",
					before: "Open Task 2 in background tasks",
					anatomy: restingCdsButton("ghost", "", "xs", "-me-1", true),
					glyph: iconFontSize(16),
				},
			]);
		});

		it("draws no Stop when the session can't take writes", async () =>
		{
			await renderCards(
				{
					...withTasks([runningTask(1)]),
					taskStop: null,
				},
			);
			expect(stopButtons()).toStrictEqual([]);
		});

		it("reads Stopping… in a stopping row's hint, without opening the pane", async () =>
		{
			const open = vi.fn<BackgroundTasksOpener["open"]>();
			const running = [runningTask(1, new Date(Date.now() - 2 * 3_600_000).toISOString()), runningTask(2)];
			await renderCards(
				{
					...withTasks(running),
					taskStop: liveStop(running),
				},
				undefined,
				{
					open,
					running: new Map(),
					launched: new Map(),
				},
			);
			const stop = stopButtons()[0]!;
			fireEvent.click(
				stop,
				{
					detail: 2,
				},
			);
			const afterDoubleClick = stop.getAttribute("aria-busy");
			fireEvent.click(stop);
			expect(
				{
					rows: rows("Background tasks"),
					afterDoubleClick,
					busy: stop.getAttribute("aria-busy"),
					anatomy: cdsButtonAnatomy(stop),
					announced: (
						await screen.findByText(
							"Stopping…",
							{
								selector: "[role=status] > span",
							},
						)
					).parentElement?.parentElement?.tagName,
					opened: open.mock.calls,
				},
			).toStrictEqual(
				{
					rows: [
						["Task 1", "Stopping…"],
						["Task 2", null],
					],
					afterDoubleClick: null,
					busy: "true",
					anatomy:
					{
						...restingCdsButton("ghost", "", "xs", "-me-1", true),
						// The spinner overlay.
						others: 1,
					},
					announced: "BODY",
					opened: [],
				},
			);
		});

		it("asks Claude to cancel a loop, holds its row at Stop requested…, and announces it after the card left", async () =>
		{
			const loop: SessionLoop =
			{
				id: "abc123",
				cron: "*/5 * * * *",
				humanSchedule: "Every 5 minutes",
				recurring: true,
				prompt: "Poll the fabricated queue",
				nextRunAt: null,
			};
			const once: SessionLoop =
			{
				...loop,
				id: "def456",
				recurring: false,
				prompt: "Check the fabricated deploy",
			};
			const send = vi.fn<(sessionId: string, prompt: string, options: SendHerdrPromptOptions) => Promise<void>>(
				async () => Promise.resolve(),
			);
			const toast = vi.fn<(options: ToastOptions) => void>();
			const control = renderHook(
				(loops: readonly SessionLoop[]) =>
					useLoopStop(
						{
							sessionId: SESSION_ID,
							enabled: true,
							loops,
							toast,
							send,
						},
					),
				{
					initialProps: [loop, once],
				},
			);
			const inputs = (loops: readonly SessionLoop[]): SessionRailInputs => (
			{
				...withTasks([]),
				loops,
				loopStop: control.result.current,
			});
			const update = await renderCards(inputs([loop, once]));
			const stops = () =>
				screen
					.queryAllByRole(
						"button",
						{
							name: /^Stop this /,
						},
					)
					.map((button) => button.getAttribute("aria-label"));
			const announced = () =>
				screen
					.getAllByRole("status")
					.map((region) => region.textContent)
					.filter((text) => /stop/i.test(text));
			const idle = stops();
			await act(async () =>
			{
				screen
					.getByRole(
						"button",
						{
							name: "Stop this loop. Claude will cancel it.",
						},
					)
					.click();
				await Promise.resolve();
			});
			const requested =
			{
				rows: rows("Background tasks"),
				stops: stops(),
				announced: announced(),
			};
			update(inputs([]));
			act(() =>
			{
				control.rerender([]);
			});

			expect(
				{
					idle,
					requested,
					sent: send.mock.calls,
					card: cards().some(([title]) => title === "backgroundTasks"),
					announced: announced(),
				},
			).toStrictEqual(
				{
					idle: [
						"Stop this loop. Claude will cancel it.",
						"Stop this scheduled prompt. Claude will cancel it.",
					],
					requested:
					{
						rows: [
							["Poll the fabricated queue", "Stop requested…"],
							["Check the fabricated deploy", null],
						],
						stops: ["Stop this scheduled prompt. Claude will cancel it."],
						announced: ["Stop requested…"],
					},
					sent: [
						[
							SESSION_ID,
							"Cancel the recurring loop with job ID `abc123` by calling CronDelete, then confirm.",
							{
								midTurn: true,
							},
						],
					],
					card: false,
					announced: ["Loop stopped"],
				},
			);
		});

		it("moves focus to the list before the stopped row leaves, and announces Task stopped", async () =>
		{
			const running = [runningTask(1), runningTask(2)];
			const update = await renderCards(
				{
					...withTasks(running),
					taskStop: liveStop(running, async () => Promise.resolve()),
				},
			);
			const [first] = stopButtons();
			first?.focus();
			act(() =>
			{
				first?.click();
			});
			update(
				{
					...withTasks(
						[runningTask(2)],
						[
							{
								...runningTask(1),
								status: "stopped",
							},
						],
					),
					taskStop: liveStop([runningTask(2)]),
				},
			);
			const card = screen.getByRole(
				"region",
				{
					name: /^Background tasks/,
				},
			);
			expect(
				{
					focused: document.activeElement === within(card).getByTestId("rail-rows"),
					announced: within(card).getByRole("status").textContent,
				},
			).toStrictEqual(
				{
					focused: true,
					announced: "Task stopped",
				},
			);
		});
	});
});

describe("Context card", () =>
{
	beforeEach(openContextByDefault);

	const SIXTEEN_HOURS_AGO = () => new Date(Date.now() - 16 * 3_600_000).toISOString();

	function contextInputs(updatedAt: string | null, working = false): SessionRailInputs
	{
		return {
			...BASE,
			working,
			usage:
			{
				contextTokens: 178_500,
				contextWindowSize: 1_000_000,
				contextPercent: 18,
				fiveHour: null,
				weekly: null,
				updatedAt,
			},
		};
	}

	function contextBody()
	{
		const body = screen
			.getByRole(
				"region",
				{
					name: /^Context/,
				},
			)
			.querySelector("[data-rail-body]");
		if (!body) throw new Error("no Context body");
		return body;
	}

	it("headlines the percent used over the token summary and a 4px meter, like upstream", async () =>
	{
		await renderCards(contextInputs(null));

		const body = contextBody();
		const summary = body.querySelector("[data-rail-context-summary]");
		const bar = within(body as HTMLElement).getByRole(
			"progressbar",
			{
				name: "Context window",
			},
		);
		expect(
			{
				text: body.textContent,
				summary: summary?.textContent,
				pct: summary?.getAttribute("data-rail-context-pct"),
				used: body.querySelector("[data-rail-context-used]")?.textContent,
				headline: summary?.parentElement?.className,
				usedClass: body.querySelector("[data-rail-context-used]")?.className,
				summaryClass: summary?.className,
				block: summary?.parentElement?.parentElement?.className,
				bar: bar.className,
				track: bar.style.backgroundColor,
				fill: bar.firstElementChild?.className,
			},
		).toStrictEqual(
			{
				text: "18% used178.5K / 1MSend a message to see the breakdown.",
				summary: "178.5K / 1M",
				pct: "18",
				used: "18% used",
				headline: HEADLINE_CLASS,
				usedClass: USED_CLASS,
				summaryClass: SUMMARY_CLASS,
				block: HEADLINE_BLOCK_CLASS,
				bar: "h-[4px] rounded-full overflow-hidden forced-color-adjust-none forced-colors:!bg-[color:Canvas] forced-colors:outline forced-colors:outline-[color:CanvasText]",
				track: "var(--chart-reference-tint)",
				fill: "h-full bg-fill-accent transition-[width]",
			},
		);
	});

	it("headlines only the token count when the estimated window is overrun, like upstream's null-percent `re`", async () =>
	{
		await renderCards(
			{
				...BASE,
				usage:
				{
					contextTokens: 250_000,
					contextWindowSize: 200_000,
					contextPercent: 125,
					estimatedWindow: true,
					fiveHour: null,
					weekly: null,
					updatedAt: null,
				},
			},
		);

		const body = contextBody();
		const summary = body.querySelector("[data-rail-context-summary]");
		const bar = within(body as HTMLElement).getByRole(
			"progressbar",
			{
				name: "Context window",
			},
		);
		const rollup = screen
			.getByRole(
				"button",
				{
					name: /^Context/,
				},
			)
			.querySelector("[data-rail-summary]");
		expect(
			{
				text: body.textContent,
				summary: summary?.textContent,
				summaryClass: summary?.className,
				pct: summary?.hasAttribute("data-rail-context-pct"),
				used: body.querySelector("[data-rail-context-used]"),
				rollup: rollup?.textContent,
				meterHidden: rollup?.querySelector('[data-testid="rail-meter"]')?.hasAttribute("hidden"),
				valueNow: bar.getAttribute("aria-valuenow"),
				valueText: bar.getAttribute("aria-valuetext"),
				bar: bar.className,
				fill: bar.firstElementChild,
			},
		).toStrictEqual(
			{
				text: "250KSend a message to see the breakdown.",
				summary: "250K",
				summaryClass: "min-w-0 truncate text-primary tabular-nums",
				pct: false,
				used: null,
				rollup: "250K",
				meterHidden: true,
				valueNow: null,
				valueText: "250K",
				bar: "h-[4px] rounded-full overflow-hidden forced-color-adjust-none forced-colors:!bg-[color:Canvas] forced-colors:outline forced-colors:outline-[color:CanvasText]",
				fill: null,
			},
		);
	});

	it.each([
		[74.4, "bg-fill-accent", "74%"],
		[74.5, "bg-usage-warning forced-colors:bg-[color:Highlight]", "75%"],
		[89, "bg-usage-warning forced-colors:bg-[color:Highlight]", "89%"],
		[89.5, "bg-usage-danger", "90%"],
		[100, "bg-usage-danger", "100%"],
	])(
		"tones the window-only bar at %s percent with %s and fills it to the rounded %s (upstream `G`, `le`)",
		async (contextPercent, fill, width) =>
		{
			const inputs = contextInputs(null);
			await renderCards(
				{
					...inputs,
					usage: inputs.usage &&
					{
						...inputs.usage,
						contextPercent,
					},
				},
			);
			const bar = within(contextBody() as HTMLElement).getByRole(
				"progressbar",
				{
					name: "Context window",
				},
			);
			expect(
				{
					bar: bar.className,
					fill: bar.firstElementChild?.className,
					width: (bar.firstElementChild as HTMLElement | null)?.style.width,
				},
			).toStrictEqual(
				{
					bar: "h-[4px] rounded-full overflow-hidden forced-color-adjust-none forced-colors:!bg-[color:Canvas] forced-colors:outline forced-colors:outline-[color:CanvasText]",
					fill: `h-full ${fill} transition-[width]`,
					width,
				},
			);
		},
	);

	const HINT_CLASS = "mt-1 flex min-h-6 items-center px-2 pb-1 text-[12px]/[15px] text-secondary";

	it("says a message brings the breakdown, with no Last updated footer, when only window totals are known", async () =>
	{
		await renderCards(contextInputs(SIXTEEN_HOURS_AGO()));

		const hint = contextBody().querySelector("[data-rail-context-hint]");
		expect(
			{
				text: hint?.textContent,
				className: hint?.className,
				footer: contextBody().querySelector("[data-rail-context-updated]"),
			},
		).toStrictEqual(
			{
				text: "Send a message to see the breakdown.",
				className: HINT_CLASS,
				footer: null,
			},
		);
	});

	it("drops the breakdown hint while the session is working", async () =>
	{
		await renderCards(contextInputs(SIXTEEN_HOURS_AGO(), true));

		expect(
			{
				hint: contextBody().querySelector("[data-rail-context-hint]"),
				footer: contextBody().querySelector("[data-rail-context-updated]"),
			},
		).toStrictEqual(
			{
				hint: null,
				footer: null,
			},
		);
	});
});

describe("Context card breakdown", () =>
{
	beforeEach(openContextByDefault);

	const MCP_TOOLS = Array.from(
		{
			length: 13,
		},
		(_, i) => (
		{
			name: `mcp__github__tool_${i}`,
			serverName: "github",
			tokens: 100 + i,
		}),
	);

	const BREAKDOWN: ContextBreakdown =
	{
		categories: [
			{
				name: "System prompt",
				tokens: 3_100,
				kind: "used",
			},
			{
				name: "System tools",
				tokens: 14_500,
				kind: "used",
			},
			{
				name: "MCP server instructions",
				tokens: 1_500,
				kind: "used",
			},
			{
				name: "MCP tools (deferred)",
				tokens: 94_200,
				kind: "deferred",
			},
			{
				name: "System tools (deferred)",
				tokens: 26_700,
				kind: "deferred",
			},
			{
				name: "Custom agents",
				tokens: 1_200,
				kind: "used",
			},
			{
				name: "Memory files",
				tokens: 6_300,
				kind: "used",
			},
			{
				name: "Skills",
				tokens: 9_900,
				kind: "used",
			},
			{
				name: "Messages",
				tokens: 143_500,
				kind: "used",
			},
			{
				name: "Autocompact buffer",
				tokens: 33_000,
				kind: "buffer",
			},
			{
				name: "Free space",
				tokens: 787_000,
				kind: "free",
			},
		],
		totalTokens: 180_000,
		rawMaxTokens: 1_000_000,
		percentage: 18,
		mcpTools: MCP_TOOLS,
		memoryFiles: [
			{
				path: "/Users/alice/.claude/CLAUDE.md",
				type: "User",
				tokens: 1_200,
			},
			{
				path: "/Users/alice/.claude/projects/-Users-alice-projects-avalonlogs/memory/MEMORY.md",
				type: "AutoMem",
				tokens: 900,
			},
		],
		agents: [
			{
				agentType: "Explore",
				source: "built-in",
				tokens: 340,
			},
		],
		fetchedAt: "2026-10-20T13:50:04.000Z",
		source: "context-command",
		autoCompactThreshold: 967_000,
	};

	const INPUTS: SessionRailInputs =
	{
		...BASE,
		usage:
		{
			contextTokens: 180_000,
			contextWindowSize: 1_000_000,
			contextPercent: 18,
			fiveHour: null,
			weekly: null,
			updatedAt: null,
		},
		breakdown: BREAKDOWN,
	};

	function body(): HTMLElement
	{
		const found = screen
			.getByRole(
				"region",
				{
					name: /^Context/,
				},
			)
			.querySelector<HTMLElement>("[data-rail-body]");
		if (!found) throw new Error("no Context body");
		return found;
	}

	function legendRows(): string[][]
	{
		return [...body().querySelectorAll("[data-rail-context-row]")].map((row) =>
			[...row.children].map((cell) => cell.textContent),
		);
	}

	function toggle(label: string): HTMLElement
	{
		return within(body()).getByRole(
			"button",
			{
				name: new RegExp(`^${label}\\d+$`),
			},
		);
	}

	it("headlines the breakdown's used tokens over a stacked meter", async () =>
	{
		await renderCards(INPUTS);

		const meter = within(body()).getByRole(
			"img",
			{
				name: /^Context window/,
			},
		);
		expect(
			{
				headline: body().querySelector("[data-rail-context-summary]")?.parentElement?.textContent,
				used: body().querySelector("[data-rail-context-used]")?.textContent,
				headlineClass: body().querySelector("[data-rail-context-summary]")?.parentElement?.className,
				usedClass: body().querySelector("[data-rail-context-used]")?.className,
				summaryClass: body().querySelector("[data-rail-context-summary]")?.className,
				block: body().querySelector("[data-rail-context-summary]")?.parentElement?.parentElement?.className,
				label: meter.getAttribute("aria-label"),
				tabIndex: meter.tabIndex,
				className: meter.className,
				style: meter.getAttribute("style"),
			},
		).toStrictEqual(
			{
				headline: "18% used180K / 1M",
				used: "18% used",
				headlineClass: HEADLINE_CLASS,
				usedClass: USED_CLASS,
				summaryClass: SUMMARY_CLASS,
				block: HEADLINE_BLOCK_CLASS,
				label: "Context window: Messages: 143.5K, 14%; System tools: 14.5K, 1.5%; Skills: 9.9K, 0.99%; Memory files: 6.3K, 0.63%; Other: 5.8K, 0.58%; Autocompact buffer: 33K, 3.3%",
				tabIndex: 0,
				className:
					"relative w-full overflow-hidden forced-colors:outline forced-colors:outline-solid forced-colors:outline-[color:CanvasText] rounded-full outline-none focus-visible:outline-hidden focus-visible:shadow-focus shrink-0",
				style: "background-color: var(--chart-reference-tint); container-type: inline-size; height: 4px;",
			},
		);
	});

	it("floors the meter's small segments to 2px plus a 1px seam at upstream's 246px rail width", async () =>
	{
		const measure = HTMLElement.prototype.getBoundingClientRect;
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement)
		{
			return this.matches('[data-cds="StackedMeter"]') ? new DOMRect(0, 0, 246, 4) : measure.call(this);
		});
		await renderCards(INPUTS);

		const meter = within(body()).getByRole(
			"img",
			{
				name: /^Context window/,
			},
		);
		expect(
			[...meter.children].map((segment) => (
			{
				className: segment.className,
				style: longhandStyle(segment),
			})),
		).toStrictEqual(
			[
				["calc(0% + 0px)", "calc(13.104% + 0px)", "categorical-1", "2px", "1px"],
				["calc(13.104% + 1px)", "calc(1.429% - 1px)", "categorical-2", "1px", "1px"],
				["calc(14.533% + 1px)", "calc(1.22% - 1px)", "categorical-3", "1px", "1px"],
				["calc(15.752% + 1px)", "calc(1.22% - 1px)", "categorical-4", "1px", "1px"],
				["calc(16.972% + 1px)", "calc(1.22% - 1px)", "reference", "1px", "1px"],
				["calc(18.191% + 1px)", "calc(3.109% - 1px)", "muted", "1px", "2px"],
			].map(([start, width, color, radiusStart, radiusEnd]) => (
			{
				className: "absolute inset-y-0 forced-color-adjust-none",
				style: `inset-inline-start: ${start}; width: ${width}; background-color: var(--chart-${color}); border-start-start-radius: ${radiusStart}; border-end-start-radius: ${radiusStart}; border-start-end-radius: ${radiusEnd}; border-end-end-radius: ${radiusEnd};`,
			})),
		);
	});

	it("draws a 4px dot in the largest series' color when the used run is narrower than the meter is tall", async () =>
	{
		await renderCards(
			{
				...INPUTS,
				usage: null,
				breakdown:
				{
					...BREAKDOWN,
					categories: [
						{
							name: "Messages",
							tokens: 3_000,
							kind: "used",
						},
						{
							name: "System prompt",
							tokens: 1_000,
							kind: "used",
						},
						{
							name: "Free space",
							tokens: 996_000,
							kind: "free",
						},
					],
					totalTokens: 4_000,
				},
			},
		);

		const meter = within(body()).getByRole(
			"img",
			{
				name: /^Context window/,
			},
		);
		expect([...meter.children].map((dot) => [dot.className, dot.getAttribute("style")])).toStrictEqual([
			[
				"absolute inset-y-0 start-0 rounded-full forced-color-adjust-none",
				"width: 4px; background-color: var(--chart-categorical-1);",
			],
		]);
	});

	describe("meter tooltips", () =>
	{
		beforeEach(() =>
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
		});

		afterEach(() =>
		{
			vi.useRealTimers();
		});

		const LINES = [
			"Messages: 143.5K, 14%",
			"System tools: 14.5K, 1.5%",
			"Skills: 9.9K, 0.99%",
			"Memory files: 6.3K, 0.63%",
			"Other: 5.8K, 0.58%",
			"Autocompact buffer: 33K, 3.3%",
		];

		function tooltips(): string[]
		{
			return [...document.querySelectorAll('[role="tooltip"]')].map((tip) => tip.textContent);
		}

		it("lists every series, one per line, when the meter is hovered", async () =>
		{
			await renderCards(INPUTS);

			const meter = within(body()).getByRole(
				"img",
				{
					name: /^Context window/,
				},
			);
			fireEvent.pointerEnter(meter);
			act(() =>
			{
				vi.advanceTimersByTime(300);
			});
			expect(tooltips()).toStrictEqual([LINES.join("\n")]);
		});

		it("lists every series when the meter takes keyboard focus", async () =>
		{
			await renderCards(INPUTS);

			act(() =>
			{
				within(body())
					.getByRole(
						"img",
						{
							name: /^Context window/,
						},
					)
					.focus();
			});
			expect(tooltips()).toStrictEqual([LINES.join("\n")]);
		});

		it("names a hovered segment's series, amount and share", async () =>
		{
			await renderCards(INPUTS);

			const meter = within(body()).getByRole(
				"img",
				{
					name: /^Context window/,
				},
			);
			fireEvent.pointerEnter(meter.children[1] as HTMLElement);
			act(() =>
			{
				vi.advanceTimersByTime(300);
			});
			expect(tooltips()).toStrictEqual(["System tools: 14.5K, 1.5%"]);
		});
	});

	it("lists used rows, buffer and free space, then deferred rows, in upstream's legend order", async () =>
	{
		await renderCards(INPUTS);

		expect(legendRows()).toStrictEqual([
			["", "Messages", "143.5K", "14.4%"],
			["", "System tools", "14.5K", "1.5%"],
			["", "Skills", "9.9K", "1.0%", "Manage skills"],
			["", "Memory files", "6.3K", "0.6%", "View memory files"],
			["", "System prompt", "3.1K", "0.3%"],
			["", "MCP server instructions", "1.5K", "0.2%", "Manage connectors"],
			["", "Custom agents", "1.2K", "0.1%", "View custom agents"],
			["", "Autocompact buffer", "33K", "3.3%"],
			["", "Free space", "787K", "78.7%"],
			["", "MCP tools (deferred)", "94.2K", "—"],
			["", "System tools (deferred)", "26.7K", "—"],
		]);
	});

	it("draws each row's swatch in its meter series color, folded rows in the reference color", async () =>
	{
		await renderCards(INPUTS);

		expect(
			[...body().querySelectorAll("[data-rail-context-row]")].map(
				(row) => row.querySelector<HTMLElement>("[data-rail-context-swatch]")?.style.background,
			),
		).toStrictEqual([
			"var(--chart-categorical-1)",
			"var(--chart-categorical-2)",
			"var(--chart-categorical-3)",
			"var(--chart-categorical-4)",
			"var(--chart-reference)",
			"var(--chart-reference)",
			"var(--chart-reference)",
			"var(--chart-muted)",
			"var(--chart-reference-tint)",
			"var(--chart-muted)",
			"var(--chart-muted)",
		]);
	});

	it("colours deferred rows' names, tokens and percents text-secondary like upstream", async () =>
	{
		await renderCards(INPUTS);

		const deferred = [...body().querySelectorAll("[data-rail-context-row]")].at(-1);
		expect([...(deferred?.children ?? [])].map((cell) => cell.className)).toStrictEqual([
			"flex w-3 shrink-0 items-center justify-center",
			"min-w-0 flex-1 truncate text-secondary",
			"shrink-0 tabular-nums text-secondary",
			"min-w-11 shrink-0 text-end tabular-nums whitespace-nowrap text-secondary",
		]);
	});

	it("links the Skills row to the skills page", async () =>
	{
		await renderCards(INPUTS);

		expect(
			within(body())
				.getByRole(
					"link",
					{
						name: /^Skills/,
					},
				)
				.getAttribute("href"),
		).toBe("/customize/skills");
	});

	it("links the MCP server instructions row to the connectors page", async () =>
	{
		await renderCards(INPUTS);

		expect(
			within(body())
				.getByRole(
					"link",
					{
						name: /^MCP server instructions.*Manage connectors$/,
					},
				)
				.getAttribute("href"),
		).toBe("/customize/connectors");
	});

	it("shows an action row's hint in a tooltip above it on hover", async () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		try
		{
			await renderCards(INPUTS);

			fireEvent.pointerEnter(
				within(body()).getByRole(
					"link",
					{
						name: /^Skills/,
					},
				).parentElement!,
			);
			act(() =>
			{
				vi.advanceTimersByTime(300);
			});
			expect(
				[...document.querySelectorAll('[role="tooltip"]')].map((tip) => [
					tip.textContent,
					tip.getAttribute("data-side"),
				]),
			).toStrictEqual([["Manage skills", "top"]]);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("opens the MCP tools expander, scrolling a list of more than 12 rows", async () =>
	{
		await renderCards(INPUTS);

		const mcp = toggle("MCP tools");
		expect(mcp.getAttribute("aria-expanded")).toBe("false");
		fireEvent.click(mcp);

		const list = mcp.nextElementSibling?.firstElementChild;
		expect(
			{
				expanded: mcp.getAttribute("aria-expanded"),
				count: mcp.textContent,
				list: list?.className,
				first: list?.firstElementChild?.textContent,
			},
		).toStrictEqual(
			{
				expanded: "true",
				count: "MCP tools13",
				list: "flex flex-col -mx-0.5 max-h-73 scroll-py-0.5 overflow-y-auto overscroll-contain p-0.5",
				first: "github · tool_0100",
			},
		);
	});

	it("gives expander rows upstream's 24px height, text-secondary cells and an overflow tooltip on long names", async () =>
	{
		await renderCards(INPUTS);

		const mcp = toggle("MCP tools");
		fireEvent.click(mcp);
		const row = mcp.nextElementSibling?.firstElementChild?.firstElementChild;
		const name = row?.children[1];
		expect(
			{
				row: row?.className,
				name: name?.className,
				clip: name?.querySelector("[data-rail-context-row-name]")?.className,
				tokens: row?.children[2]?.className,
				caret: mcp.querySelector("svg")?.getAttribute("class"),
				count: mcp.lastElementChild?.className,
			},
		).toStrictEqual(
			{
				row: "flex min-h-6 w-full min-w-0 items-center gap-2 px-1 text-[12px]/[15px]",
				name: "flex min-w-0 flex-1 text-secondary",
				tokens: "shrink-0 tabular-nums text-secondary",
				caret: "lucide lucide-chevron-right size-3 text-secondary transition-transform motion-reduce:transition-none rotate-90",
				count: "min-w-11 shrink-0 text-end tabular-nums whitespace-nowrap text-secondary",
				clip: "block min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap flex-1",
			},
		);
	});

	it("names an MCP tool without a local connector by upstream's fallback", async () =>
	{
		await renderCards(
			{
				...INPUTS,
				breakdown:
				{
					...BREAKDOWN,
					mcpTools: [
						{
							name: "mcp__claude_ai_Claude_Docs__batch",
							serverName: "claude_ai_Claude_Docs",
							tokens: 144,
						},
					],
				},
			},
		);

		const mcp = toggle("MCP tools");
		fireEvent.click(mcp);
		expect(mcp.nextElementSibling?.firstElementChild?.firstElementChild?.textContent).toBe(
			"claude ai Claude Docs · batch144",
		);
	});

	it("links an MCP tool row to its connector when the session can manage it", async () =>
	{
		await renderCards(INPUTS, seed);

		fireEvent.click(toggle("MCP tools"));
		const first = within(body()).getByRole(
			"link",
			{
				name: /^github · tool_0100/,
			},
		);
		expect(
			{
				name: first.textContent,
				href: first.getAttribute("href"),
				className: first.className,
			},
		).toStrictEqual(
			{
				name: "github · tool_0100Manage connector",
				href: `/customize/connectors/id/${toConnectorSlug("user:github")}`,
				className:
					"group/press relative text-start flex min-h-6 w-full min-w-0 items-center gap-2 px-1 text-[12px]/[15px] rounded focus-visible:outline-hidden focus-visible:shadow-focus hover:bg-fill-ghost-hover active:bg-alpha-2",
			},
		);
	});

	it("moves focus to the MCP tools toggle when the focused tool row goes away", async () =>
	{
		const update = await renderCards(INPUTS, seed);

		fireEvent.click(toggle("MCP tools"));
		within(body())
			.getByRole(
				"link",
				{
					name: /^github · tool_12112/,
				},
			)
			.focus();
		update(
			{
				...INPUTS,
				breakdown:
				{
					...BREAKDOWN,
					mcpTools: MCP_TOOLS.slice(0, 12),
				},
			},
		);
		expect(document.activeElement).toBe(toggle("MCP tools"));
	});

	it("reveals and focuses the Custom agents expander from its action row", async () =>
	{
		await renderCards(INPUTS);

		fireEvent.click(
			within(body()).getByRole(
				"button",
				{
					name: /^Custom agents.*View custom agents/,
				},
			),
		);

		const agents = toggle("Custom agents");
		expect(
			{
				expanded: agents.getAttribute("aria-expanded"),
				focused: document.activeElement === agents,
			},
		).toStrictEqual(
			{
				expanded: "true",
				focused: true,
			},
		);
	});

	describe("Memory files expander", () =>
	{
		const USER_PATH = "/Users/alice/.claude/CLAUDE.md";
		const AUTO_PATH = "/Users/alice/.claude/projects/-Users-alice-projects-avalonlogs/memory/MEMORY.md";
		const AUTO_LABEL = "~/.claude/projects/-Users-alice-projects-avalonlogs/memory/MEMORY.md";
		const OUTSIDE_PATH = "/Users/alice/elsewhere/CLAUDE.md";
		const OUTSIDE_REASON = "This file is outside this session’s folders, so it can’t be opened here.";
		const OPENER_CLASS =
			"flex flex-1 min-w-0 text-start text-muted-as-secondary hover:text-primary hover:underline underline-offset-[3px] outline-none focus-visible:shadow-focus rounded";
		const PLAIN_CLASS = "flex flex-1 min-w-0 text-muted-as-secondary";

		const MEMORY_INPUTS: SessionRailInputs =
		{
			...INPUTS,
			breakdown:
			{
				...BREAKDOWN,
				memoryFiles: [
					...BREAKDOWN.memoryFiles,
					{
						path: "~/notes.markdown",
						type: "User",
						tokens: 800,
					},
					{
						path: "/Library/Application Support/ClaudeCode/CLAUDE.md",
						type: "Managed",
						tokens: 700,
					},
					{
						path: "/Users/alice/notes.txt",
						type: "User",
						tokens: 600,
					},
					{
						path: "/Users/alice/projects/avalonlogs/CLAUDE.md",
						type: "Project",
						tokens: 500,
					},
					{
						path: "/Users/alice/projects/avalonlogs/CLAUDE.local.md",
						type: "Local",
						tokens: 400,
					},
					{
						path: OUTSIDE_PATH,
						type: "User",
						tokens: 300,
					},
				],
			},
		};

		/** The server has placed one listed file outside every folder it serves. */
		function blockOutsidePath(client: QueryClient)
		{
			client.setQueryData(fileRefStatusQueryOptions(OUTSIDE_PATH).queryKey, "outside");
		}

		function rows(): Element[]
		{
			return [...(toggle("Memory files").nextElementSibling?.firstElementChild?.children ?? [])];
		}

		function shownRows()
		{
			return rows().map((row) =>
			{
				const name = row.children[1];
				return {
					text: row.textContent,
					tag: name?.tagName,
					role: name?.getAttribute("role"),
					tabIndex: name?.getAttribute("tabindex"),
					className: name?.className,
					links: row.querySelectorAll("a").length,
				};
			});
		}

		const opener = (text: string) => (
		{
			text,
			tag: "SPAN",
			role: "button",
			tabIndex: "0",
			className: OPENER_CLASS,
			links: 0,
		});
		const plain = (text: string) => (
		{
			text,
			tag: "SPAN",
			role: null,
			tabIndex: null,
			className: PLAIN_CLASS,
			links: 0,
		});

		it("opens every markdown memory file in the Files pane, except one outside the session's folders", async () =>
		{
			const openPane = vi.fn<PaneHostApi["openPane"]>();
			const requested = vi.fn<(request: FileRef) => void>();
			onTestFinished(onFileOpenRequest(SESSION_ID, requested));
			await renderCards(
				MEMORY_INPUTS,
				blockOutsidePath,
				null,
				null,
				{
					openPane,
				} as unknown as PaneHostApi,
			);

			fireEvent.click(
				within(body()).getByRole(
					"button",
					{
						name: /^Memory files.*View memory files/,
					},
				),
			);
			const focused = document.activeElement === toggle("Memory files");
			const names = rows().map((row) => row.children[1]!);
			const [user, auto, home] = names;
			const blocked = names.at(-1)!.firstElementChild!;
			fireEvent.click(blocked);
			const unprevented =
			{
				click: fireEvent.click(user!),
				enter: fireEvent.keyDown(
					auto!,
					{
						key: "Enter",
					},
				),
				space: fireEvent.keyDown(
					home!,
					{
						key: " ",
					},
				),
				other: fireEvent.keyDown(
					user!,
					{
						key: "a",
					},
				),
			};

			expect(
				{
					focused,
					rows: shownRows(),
					blocked:
					{
						tabIndex: blocked.getAttribute("tabindex"),
						className: blocked.className,
						name: blocked.querySelector("[data-rail-context-row-name]")?.textContent,
						description: document.getElementById(blocked.getAttribute("aria-describedby")!)?.textContent,
					},
					unprevented,
					requested: requested.mock.calls,
					opened: openPane.mock.calls,
				},
			).toStrictEqual(
				{
					focused: true,
					rows: [
						opener("~/.claude/CLAUDE.md1.2K"),
						opener(`${AUTO_LABEL}900`),
						opener("~/notes.markdown800"),
						plain("/Library/Application Support/ClaudeCode/CLAUDE.md700"),
						plain("~/notes.txt600"),
						opener("CLAUDE.md500"),
						opener("CLAUDE.local.md400"),
						plain(`~/elsewhere/CLAUDE.md${OUTSIDE_REASON} ${OUTSIDE_PATH}300`),
					],
					blocked:
					{
						tabIndex: "0",
						className:
							"outline-none [&[data-initial-focus]:focus]:outline-hidden transition-shadow duration-fast [&[data-initial-focus]:focus]:shadow-focus rounded-sm focus-visible:outline-hidden focus-visible:shadow-focus flex min-w-0",
						name: "~/elsewhere/CLAUDE.md",
						description: `${OUTSIDE_REASON} ${OUTSIDE_PATH}`,
					},
					unprevented:
					{
						click: true,
						enter: false,
						space: false,
						other: true,
					},
					requested: [
						[
							{
								path: USER_PATH,
							},
						],
						[
							{
								path: AUTO_PATH,
							},
						],
						[
							{
								path: "/Users/alice/notes.markdown",
							},
						],
					],
					opened: [["files"], ["files"], ["files"]],
				},
			);
		});

		it("shows a shortened name's absolute path in a tooltip", async () =>
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			try
			{
				await renderCards(MEMORY_INPUTS, blockOutsidePath);
				fireEvent.click(toggle("Memory files"));

				expect(
					rows().map((row) =>
					{
						const anchor = row.querySelector("[data-rail-context-row-name]")!.parentElement!;
						fireEvent.pointerEnter(anchor);
						fireEvent.pointerOver(anchor);
						act(() =>
						{
							vi.advanceTimersByTime(300);
						});
						const tips = [...document.querySelectorAll('[role="tooltip"]')].map((tip) => tip.textContent);
						fireEvent.pointerLeave(anchor);
						fireEvent.pointerOut(anchor);
						return tips;
					}),
				).toStrictEqual([
					[USER_PATH],
					[AUTO_PATH],
					["/Users/alice/notes.markdown"],
					[],
					["/Users/alice/notes.txt"],
					["/Users/alice/projects/avalonlogs/CLAUDE.md"],
					["/Users/alice/projects/avalonlogs/CLAUDE.local.md"],
					[`${OUTSIDE_REASON} ${OUTSIDE_PATH}`],
				]);
			}
			finally
			{
				vi.useRealTimers();
			}
		});

		it("lists plain names without a pane host", async () =>
		{
			await renderCards(MEMORY_INPUTS, blockOutsidePath, null, null, null);

			fireEvent.click(toggle("Memory files"));
			expect(shownRows()).toStrictEqual([
				plain("~/.claude/CLAUDE.md1.2K"),
				plain(`${AUTO_LABEL}900`),
				plain("~/notes.markdown800"),
				plain("/Library/Application Support/ClaudeCode/CLAUDE.md700"),
				plain("~/notes.txt600"),
				plain("CLAUDE.md500"),
				plain("CLAUDE.local.md400"),
				plain("~/elsewhere/CLAUDE.md300"),
			]);
		});
	});

	describe("Memory dialog opener", () =>
	{
		function memoryRow(): HTMLElement
		{
			return within(body()).getByRole(
				"button",
				{
					name: /^Memory files.*memory files$/,
				},
			);
		}

		it("opens the Memory dialog from the Memory files row instead of revealing the list", async () =>
		{
			const openMemoryDialog = vi.fn<() => void>();
			await renderCards(
				{
					...INPUTS,
					openMemoryDialog,
				},
			);

			const row = memoryRow();
			fireEvent.click(row);
			expect(
				{
					hint: row.querySelector(".sr-only")?.textContent,
					className: row.className,
					opened: openMemoryDialog.mock.calls.length,
					expanded: toggle("Memory files").getAttribute("aria-expanded"),
				},
			).toStrictEqual(
				{
					hint: "Edit memory files",
					className:
						"group/press relative text-start flex min-h-6 w-full min-w-0 items-center gap-2 px-1 text-[12px]/[15px] rounded focus-visible:outline-hidden focus-visible:shadow-focus hover:bg-fill-ghost-hover active:bg-alpha-2",
					opened: 1,
					expanded: "false",
				},
			);
		});

		it("keeps the Edit memory files action when the breakdown lists no memory files", async () =>
		{
			await renderCards(
				{
					...INPUTS,
					breakdown:
					{
						...BREAKDOWN,
						memoryFiles: [],
					},
					openMemoryDialog: vi.fn<() => void>(),
				},
			);

			expect(memoryRow().querySelector(".sr-only")?.textContent).toBe("Edit memory files");
		});

		it("renders a plain Memory files row with neither an opener nor listed files", async () =>
		{
			await renderCards(
				{
					...INPUTS,
					breakdown:
					{
						...BREAKDOWN,
						memoryFiles: [],
					},
				},
			);

			const row = [...body().querySelectorAll("[data-rail-context-row]")].find(
				(candidate) => candidate.children[1]?.textContent === "Memory files",
			);
			expect(
				{
					tag: row?.tagName,
					text: row?.textContent,
				},
			).toStrictEqual(
				{
					tag: "DIV",
					text: "Memory files6.3K0.6%",
				},
			);
		});

		it("shows Edit memory files in a tooltip above the row on hover", async () =>
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			try
			{
				await renderCards(
					{
						...INPUTS,
						openMemoryDialog: vi.fn<() => void>(),
					},
				);

				fireEvent.pointerEnter(memoryRow().parentElement!);
				act(() =>
				{
					vi.advanceTimersByTime(300);
				});
				expect(
					[...document.querySelectorAll('[role="tooltip"]')].map((tip) => [
						tip.textContent,
						tip.getAttribute("data-side"),
					]),
				).toStrictEqual([["Edit memory files", "top"]]);
			}
			finally
			{
				vi.useRealTimers();
			}
		});
	});

	it("ignores a held Enter's auto-repeat on an expander toggle", async () =>
	{
		await renderCards(INPUTS);

		const mcp = toggle("MCP tools");
		const notPrevented = fireEvent.keyDown(
			mcp,
			{
				key: "Enter",
				repeat: true,
			},
		);
		expect(
			{
				notPrevented,
				expanded: mcp.getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				notPrevented: false,
				expanded: "false",
			},
		);
	});

	describe("footer", () =>
	{
		const SIXTEEN_HOURS_LATER = new Date(Date.parse(BREAKDOWN.fetchedAt) + 16 * 3_600_000);

		beforeEach(() =>
		{
			vi.useFakeTimers(
				{
					toFake: ["Date"],
				},
			);
			vi.setSystemTime(SIXTEEN_HOURS_LATER);
		});

		afterEach(() =>
		{
			vi.useRealTimers();
		});

		async function footer(source: ContextBreakdown["source"], working: boolean)
		{
			await renderCards(
				{
					...INPUTS,
					working,
					breakdown:
					{
						...BREAKDOWN,
						source,
					},
				},
			);
			const found = body().querySelector("[data-rail-context-updated]");
			return {
				text: found?.textContent,
				dateTime: found?.querySelector("time")?.getAttribute("datetime"),
				className: found?.className,
			};
		}

		const className = "mt-1 px-2 pb-1 text-[12px]/[15px] text-secondary";

		it("dates a /context breakdown by its run and says a new run refreshes it", async () =>
		{
			const results = [await footer("context-command", false)];
			cleanup();
			results.push(await footer("context-command", true));
			expect(results).toStrictEqual([
				{
					text: "Last updated 16 hours ago. Run /context to refresh.",
					dateTime: BREAKDOWN.fetchedAt,
					className,
				},
				{
					text: "Last updated 16 hours ago. Run /context to refresh.",
					dateTime: BREAKDOWN.fetchedAt,
					className,
				},
			]);
		});

		it("says a message refreshes a mod breakdown, or the turn's end while working", async () =>
		{
			const results = [await footer("mod", false)];
			cleanup();
			results.push(await footer("mod", true));
			expect(results).toStrictEqual([
				{
					text: "Last updated 16 hours ago. Send a message to refresh.",
					dateTime: BREAKDOWN.fetchedAt,
					className,
				},
				{
					text: "Last updated 16 hours ago. Refreshes when this turn ends.",
					dateTime: BREAKDOWN.fetchedAt,
					className,
				},
			]);
		});
	});

	describe("stale engine", () =>
	{
		const STALE: ContextBreakdown =
		{
			...BREAKDOWN,
			categories: [
				{
					name: "Messages",
					tokens: 100_000,
					kind: "used",
				},
				{
					name: "Free space",
					tokens: 100_000,
					kind: "free",
				},
			],
			totalTokens: 100_000,
			rawMaxTokens: 200_000,
			percentage: 50,
			source: "mod",
			autoCompactThreshold: 200_000,
			autocompactSource: "auto",
			model: "claude-opus-5",
		};

		async function renderStale(breakdown: Partial<ContextBreakdown>, engineVersion: string | null)
		{
			await renderCards(
				{
					...INPUTS,
					usage: null,
					engineVersion,
					breakdown:
					{
						...STALE,
						...breakdown,
					},
				},
			);
			const wrapper = body().querySelector<HTMLElement>("[data-rail-context-stale]");
			const notice = body().querySelector<HTMLElement>("[data-rail-context-notice]");
			const rollup = screen
				.getByRole(
					"button",
					{
						name: /^Context/,
					},
				)
				.querySelector<HTMLElement>("[data-rail-summary]");
			const warningIcon = rollup?.querySelector("[data-cds='Icon']");
			return {
				wrapperClass: wrapper?.className ?? null,
				wrapperText: wrapper?.textContent ?? null,
				beforeFooter: wrapper?.nextElementSibling?.matches("[data-rail-context-updated]") ?? null,
				rowClass: notice?.parentElement?.className ?? null,
				iconClass: notice?.previousElementSibling?.getAttribute("class") ?? null,
				noticeClass: notice?.className ?? null,
				headline: body().querySelector("[data-rail-context-summary]")?.parentElement?.textContent,
				rollup: rollup?.textContent,
				rollupTextClass: rollup?.querySelector(".text-warning")?.className ?? null,
				rollupIconClass: warningIcon?.getAttribute("class") ?? null,
				rollupIconAlt: warningIcon?.getAttribute("aria-label") ?? null,
				meter: rollup?.querySelector("[data-testid='rail-meter']:not([hidden])") !== null,
			};
		}

		it("shows upstream's Limited until Claude Code updates row and the warning rollup when the engine limits the window", async () =>
		{
			expect(
				await renderStale(
					{
						autocompactSource: "unknown-model",
						model: "claude-opus-5-5",
					},
					"2.1.400",
				),
			).toStrictEqual(
				{
					wrapperClass: "px-xs py-xs text-footnote text-secondary",
					wrapperText: "Limited until Claude Code updates",
					beforeFooter: true,
					rowClass: "flex items-center gap-sm",
					iconClass:
						"lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert shrink-0 text-fill-warning",
					noticeClass: "min-w-0 flex-1",
					headline: "50% used100K / 200K",
					rollup: "100K / 200K",
					rollupTextClass: "min-w-0 truncate data-percent:shrink-0 data-percent:tabular-nums text-warning",
					rollupIconClass:
						"lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert shrink-0 text-fill-warning",
					rollupIconAlt: "Limited until Claude Code updates",
					meter: false,
				},
			);
		});

		it("explains a misreported window and measures against the real one when the engine is only out of date", async () =>
		{
			expect(await renderStale({}, "2.1.218")).toStrictEqual(
				{
					wrapperClass: "px-xs py-xs text-footnote text-secondary",
					wrapperText:
						"The context limit shown is this session\u2019s actual limit. The engine running this session is out of date and misreports this model\u2019s context window. Update Claude Code where this session runs to fix it.",
					beforeFooter: true,
					rowClass: null,
					iconClass: null,
					noticeClass: null,
					headline: "10% used100K / 1M",
					rollup: "10%",
					rollupTextClass: null,
					rollupIconClass: null,
					rollupIconAlt: null,
					meter: true,
				},
			);
		});

		it("shows no notice for an up-to-date engine", async () =>
		{
			expect(await renderStale({}, "2.1.219")).toStrictEqual(
				{
					wrapperClass: null,
					wrapperText: null,
					beforeFooter: null,
					rowClass: null,
					iconClass: null,
					noticeClass: null,
					headline: "50% used100K / 200K",
					rollup: "50%",
					rollupTextClass: null,
					rollupIconClass: null,
					rollupIconAlt: null,
					meter: true,
				},
			);
		});
	});

	describe("compact action", () =>
	{
		const COMPACT_INPUTS: SessionRailInputs =
		{
			...INPUTS,
			usage:
			{
				contextTokens: 656_200,
				contextWindowSize: 1_000_000,
				contextPercent: 66,
				fiveHour: null,
				weekly: null,
				updatedAt: null,
			},
		};

		function withCompact(state: CompactActionState, onCompact: () => void = vi.fn<() => void>()): SessionRailInputs
		{
			return {
				...COMPACT_INPUTS,
				compact:
				{
					state,
					onCompact,
				},
			};
		}

		function row(): HTMLElement | null
		{
			return body().querySelector<HTMLElement>("[data-rail-compact-action]");
		}

		function compactButton(): HTMLButtonElement
		{
			return within(body()).getByRole<HTMLButtonElement>(
				"button",
				{
					name: "Compact session",
				},
			);
		}

		function wrapper(): HTMLElement
		{
			const found = compactButton().closest<HTMLElement>("[data-cds-disabled-reason-wrapper]");
			if (!found) throw new Error("no disabled-reason wrapper");
			return found;
		}

		it("shows the hint and an enabled Compact session described by it, after the breakdown and before the footer", async () =>
		{
			await renderCards(
				withCompact(
					{
						kind: "enabled",
					},
				),
			);
			const found = row();
			const hint = found?.querySelector("span[id]");
			expect(
				{
					className: found?.className,
					after: found?.previousElementSibling?.matches("[data-rail-context-updated]"),
					before: found?.nextElementSibling?.matches("[data-rail-context-updated]"),
					hint: hint?.textContent,
					hintClass: hint?.className,
					hintAnchor: hint?.firstElementChild?.className,
					hintClip: hint?.firstElementChild?.firstElementChild?.className,
					describedBy: compactButton().getAttribute("aria-describedby") === hint?.id,
					disabled: compactButton().disabled,
					buttonAnatomy: cdsButtonAnatomy(compactButton()),
					buttonSize: compactButton().getAttribute("data-size"),
					tabIndex: wrapper().getAttribute("tabindex"),
				},
			).toStrictEqual(
				{
					className: "flex min-h-[20px] items-center gap-sm px-xs py-xs text-footnote",
					after: false,
					before: true,
					hint: "310K until auto-compact",
					hintClass: "flex min-w-0 flex-1 text-secondary",
					hintAnchor: "relative inline-flex min-w-0 flex-1",
					hintClip: "block overflow-x-clip text-ellipsis whitespace-nowrap min-w-0",
					describedBy: true,
					disabled: false,
					buttonAnatomy: restingCdsButton("secondary", "Compact session", "xs", "min-w-0"),
					buttonSize: "xs",
					tabIndex: "-1",
				},
			);
		});

		it("calls onCompact once per click", async () =>
		{
			const onCompact = vi.fn<() => void>();
			await renderCards(
				withCompact(
					{
						kind: "enabled",
					},
					onCompact,
				),
			);
			fireEvent.click(compactButton());
			expect(onCompact.mock.calls).toStrictEqual([[]]);
		});

		it("disables the button behind a focusable wrapper that gives the reason", async () =>
		{
			await renderCards(
				withCompact(
					{
						kind: "disabled",
						reason: "replying",
					},
				),
			);
			const description = wrapper().getAttribute("aria-describedby");
			expect(
				{
					disabled: compactButton().disabled,
					tabIndex: wrapper().getAttribute("tabindex"),
					reason: description === null ? null : document.getElementById(description)?.textContent,
				},
			).toStrictEqual(
				{
					disabled: true,
					tabIndex: "0",
					reason: "Available when Claude finishes this turn",
				},
			);
		});

		it("draws no row when hidden or when no compact handler is given", async () =>
		{
			await renderCards(
				withCompact(
					{
						kind: "hidden",
					},
				),
			);
			const hidden = row();
			cleanup();
			await renderCards(COMPACT_INPUTS);
			expect([hidden, row()]).toStrictEqual([null, null]);
		});

		it("keeps the button at the trailing edge with no hint when the threshold is unknown", async () =>
		{
			await renderCards(
				{
					...withCompact(
						{
							kind: "enabled",
						},
					),
					breakdown:
					{
						...BREAKDOWN,
						autoCompactThreshold: null,
					},
				},
			);
			expect(
				{
					hint: row()?.querySelector("span[id]:not([data-cds-disabled-reason])") ?? null,
					describedBy: compactButton().getAttribute("aria-describedby"),
					wrapperClass: wrapper().className.split(" ").slice(-3),
				},
			).toStrictEqual(
				{
					hint: null,
					describedBy: null,
					wrapperClass: ["min-w-0", "shrink-0", "ms-auto"],
				},
			);
		});

		it("hands focus to the wrapper when the button turns disabled and back when it re-enables", async () =>
		{
			const rerender = await renderCards(
				withCompact(
					{
						kind: "enabled",
					},
				),
			);
			compactButton().focus();
			rerender(
				withCompact(
					{
						kind: "disabled",
						reason: "replying",
					},
				),
			);
			const disabledFocus = document.activeElement === wrapper();
			rerender(
				withCompact(
					{
						kind: "enabled",
					},
				),
			);
			expect([disabledFocus, document.activeElement === compactButton()]).toStrictEqual([true, true]);
		});

		it("shows the row in the window-only state too", async () =>
		{
			await renderCards(
				{
					...withCompact(
						{
							kind: "enabled",
						},
					),
					breakdown: null,
				},
			);
			expect(
				{
					hint: row()?.querySelector("span[id]:not([data-cds-disabled-reason])")?.textContent ?? null,
					button: compactButton().textContent,
				},
			).toStrictEqual(
				{
					hint: null,
					button: "Compact session",
				},
			);
		});
	});
});

describe("Outputs card", () =>
{
	function artifact(index: number): SessionRailInputs["artifacts"][number]
	{
		return {
			url: `https://claude.ai/artifact/a${index}`,
			id: `a${index}`,
			kind: "html",
			title: `Artifact ${index}`,
			previewable: false,
			lastEventAt: index,
		};
	}

	it("counts its outputs and lists five newest first, then Show more", async () =>
	{
		await renderCards(
			{
				...BASE,
				artifacts: [1, 2, 3, 4, 5, 6, 7].map(artifact),
			},
		);

		expect(
			{
				summary: cards().find(([id]) => id === "outputs")?.[1],
				rows: rows("Outputs"),
			},
		).toStrictEqual(
			{
				summary: "7",
				rows: [
					["Artifact 7", null],
					["Artifact 6", null],
					["Artifact 5", null],
					["Artifact 4", null],
					["Artifact 3", null],
					["Show more", null],
				],
			},
		);
	});

	it("expands in place to every output", async () =>
	{
		await renderCards(
			{
				...BASE,
				artifacts: [1, 2, 3, 4, 5, 6, 7].map(artifact),
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show more",
				},
			),
		);

		expect(rows("Outputs").map(([label]) => label)).toStrictEqual([
			"Artifact 7",
			"Artifact 6",
			"Artifact 5",
			"Artifact 4",
			"Artifact 3",
			"Artifact 2",
			"Artifact 1",
			"Show less",
		]);
	});

	it("draws a written file's monochrome 16px glyph, never a coloured file-type icon", async () =>
	{
		localStorage.setItem("ccp-code-theme-light", "github-light");
		await renderCards(
			{
				...BASE,
				artifacts: [],
				outputFiles: [
					{
						path: "/tmp/data.json",
						at: 2,
					},
				],
			},
		);
		const card = screen.getByRole(
			"region",
			{
				name: /^Outputs/,
			},
		);
		const svg = within(card)
			.getByRole(
				"button",
				{
					name: "Open data.json in Files",
				},
			)
			.querySelector("svg");

		expect(
			{
				coloured: card.querySelector("[data-file-type-icon]") !== null,
				className: svg?.getAttribute("class"),
				width: svg?.style.width,
			},
		).toStrictEqual(
			{
				coloured: false,
				className: "lucide lucide-code-xml lucide-code-2 shrink-0",
				width: "16px",
			},
		);
	});

	it("lists a written file by its basename among the artifacts by time, opening it in the Files pane", async () =>
	{
		unregisters.push(
			registerPane(
				"files",
				{
					title: "Files",
					render: () => <p>files pane body</p>,
				},
			),
		);
		await renderCards(
			{
				...BASE,
				artifacts: [artifact(1), artifact(3)],
				outputFiles: [
					{
						path: "/tmp/report.md",
						at: 2,
					},
				],
			},
		);
		const labels = rows("Outputs");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open report.md in Files",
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

		expect(
			{
				labels,
				pane: screen.queryAllByText("files pane body").map((body) => body.tagName),
			},
		).toStrictEqual(
			{
				labels: [
					["Artifact 3", null],
					["report.md", null],
					["Artifact 1", null],
				],
				pane: ["P"],
			},
		);
	});
});

describe("Servers card", () =>
{
	function withServers(
		servers: ReadonlyArray<
		{
			url: string;
			name?: string;
			live: boolean;
		}>,
	)
	{
		return (client: QueryClient) =>
		{
			client.setQueryData(
				sessionDevServersQueryOptions(SESSION_ID, true).queryKey,
				{
					servers: [...servers],
				},
			);
		};
	}

	function ports(...numbers: number[])
	{
		return numbers.map((port) => (
		{
			url: `http://localhost:${port}`,
			live: true,
		}));
	}

	it("opens a running server in the browser under upstream's Open {name} in Browser name", async () =>
	{
		await renderCards(BASE, withServers(ports(7611)));
		const link = within(
			screen.getByRole(
				"region",
				{
					name: /^Servers/,
				},
			),
		).getByRole("link");

		expect(
			{
				name: link.getAttribute("aria-label"),
				href: link.getAttribute("href"),
				target: link.getAttribute("target"),
				rel: link.getAttribute("rel"),
			},
		).toStrictEqual(
			{
				name: "Open localhost:7611 in Browser",
				href: "http://localhost:7611",
				target: "_blank",
				rel: "noopener noreferrer",
			},
		);
	});

	it("labels a named server by its name with localhost:<port> trailing", async () =>
	{
		await renderCards(
			BASE,
			withServers([
				{
					url: "http://localhost:5173",
					name: "web",
					live: true,
				},
			]),
		);

		expect(
			{
				rows: rows("Servers"),
				name: screen.getByRole(
					"link",
					{
						name: "Open web in Browser",
					},
				).tagName,
			},
		).toStrictEqual(
			{
				rows: [["web", "localhost:5173"]],
				name: "A",
			},
		);
	});

	it("counts only live servers and draws a dead one as a plain Not responding row", async () =>
	{
		await renderCards(
			BASE,
			withServers([
				{
					url: "http://localhost:7611",
					live: true,
				},
				{
					url: "http://localhost:9000",
					live: false,
				},
			]),
		);
		const card = screen.getByRole(
			"region",
			{
				name: /^Servers/,
			},
		);

		expect(
			{
				summary: cards().find(([id]) => id === "servers")?.[1],
				rows: rows("Servers"),
				links: within(card)
					.queryAllByRole("link")
					.map((link) => link.getAttribute("aria-label")),
				deadTag: within(card).getByText("localhost:9000").closest("a, button, div")?.tagName,
			},
		).toStrictEqual(
			{
				summary: "1 running",
				rows: [
					["localhost:7611", null],
					["localhost:9000", "Not responding"],
				],
				links: ["Open localhost:7611 in Browser"],
				deadTag: "DIV",
			},
		);
	});

	it("says 0 running when no server responds", async () =>
	{
		await renderCards(
			BASE,
			withServers([
				{
					url: "http://localhost:9000",
					live: false,
				},
			]),
		);

		expect(cards().find(([id]) => id === "servers")?.[1]).toBe("0 running");
	});

	it("lists four servers, then Show more, which expands in place and back", async () =>
	{
		await renderCards(BASE, withServers(ports(1, 2, 3, 4, 5, 6)));
		const collapsed =
		{
			rows: rows("Servers").map(([label]) => label),
			expanded: screen
				.getByRole(
					"button",
					{
						name: "Show more",
					},
				)
				.getAttribute("aria-expanded"),
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show more",
				},
			),
		);

		expect(
			{
				collapsed,
				expanded: rows("Servers").map(([label]) => label),
			},
		).toStrictEqual(
			{
				collapsed:
				{
					rows: ["localhost:1", "localhost:2", "localhost:3", "localhost:4", "Show more"],
					expanded: "false",
				},
				expanded: [
					"localhost:1",
					"localhost:2",
					"localhost:3",
					"localhost:4",
					"localhost:5",
					"localhost:6",
					"Show less",
				],
			},
		);
	});

	it("focuses the fifth server when Show more is pressed from the keyboard", async () =>
	{
		await renderCards(BASE, withServers(ports(1, 2, 3, 4, 5, 6)));
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show more",
				},
			),
			{
				detail: 0,
			},
		);

		expect(document.activeElement?.getAttribute("aria-label")).toBe("Open localhost:5 in Browser");
	});

	it("wraps its rows in upstream's unfocusable flex column", async () =>
	{
		await renderCards(BASE, withServers(ports(7611)));
		const list = within(
			screen.getByRole(
				"region",
				{
					name: /^Servers/,
				},
			),
		).getByTestId("rail-rows");

		expect(
			{
				tabIndex: list.getAttribute("tabindex"),
				className: list.className,
			},
		).toStrictEqual(
			{
				tabIndex: "-1",
				className: "flex flex-col outline-none",
			},
		);
	});
});

describe("Connectors card", () =>
{
	function mcp(name: string, overrides: Partial<McpServerSummary> = {}): McpServerSummary
	{
		return {
			id: `user:${name}`,
			name,
			scope: "user",
			transport: "stdio",
			urlOrCommand: `${name}-mcp`,
			enabled: true,
			envKeys: [],
			headerKeys: [],
			needsAuth: false,
			offIn: [],
			...overrides,
		};
	}

	function withConnectors(servers: McpServerSummary[]): (client: QueryClient) => void
	{
		return (client) =>
		{
			seed(client);
			client.setQueryData(customizeMcpServersQueryOptions.queryKey, servers);
		};
	}

	/** github, linear (needs auth), zeta (needs auth), alpha (off for the cwd), then a fifth healthy server. */
	const FIVE = [
		mcp("github"),
		mcp(
			"linear",
			{
				needsAuth: true,
			},
		),
		mcp(
			"zeta",
			{
				needsAuth: true,
			},
		),
		mcp(
			"alpha",
			{
				offIn: [FULL.cwd ?? ""],
			},
		),
		mcp("gmail-cmotlin-imap"),
	];

	function openConnectors()
	{
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: /^Connectors/,
				},
			),
			{
				altKey: true,
			},
		);
	}

	function card(): HTMLElement
	{
		return screen.getByRole(
			"region",
			{
				name: /^Connectors/,
			},
		);
	}

	function showMore(): HTMLElement
	{
		return within(card()).getByRole(
			"button",
			{
				name: /^Show (more|less)$/,
			},
		);
	}

	it("lists needs-auth rows first, each group by name, three of them, then Show more, which expands in place", async () =>
	{
		await renderCards(FULL, withConnectors(FIVE));
		openConnectors();
		const collapsed =
		{
			rows: rows("Connectors"),
			expanded: showMore().getAttribute("aria-expanded"),
		};
		fireEvent.click(showMore());

		expect(
			{
				collapsed,
				expanded: rows("Connectors"),
				summary: cards().find(([id]) => id === "connectors")?.[1],
			},
		).toStrictEqual(
			{
				collapsed:
				{
					rows: [
						["Linear", "Authenticate"],
						["Zeta", "Authenticate"],
						["Alpha", "Off"],
						["Show more", null],
					],
					expanded: "false",
				},
				expanded: [
					["Linear", "Authenticate"],
					["Zeta", "Authenticate"],
					["Alpha", "Off"],
					["Github", null],
					["Gmail cmotlin imap", null],
					["Show less", null],
				],
				summary: "2 to reconnect",
			},
		);
	});

	it("tones Authenticate as a warning and Off as muted footnotes, with no title and no Manage connectors footer", async () =>
	{
		await renderCards(FULL, withConnectors(FIVE));
		openConnectors();
		fireEvent.click(showMore());
		const hints = [...card().querySelectorAll("[data-rail-row-hint]")];

		expect(
			{
				hints: hints.map((hint) => [hint.textContent, hint.className]),
				titles: [...within(card()).getByTestId("rail-rows").querySelectorAll("[title]")].length,
				manage: within(card()).queryByRole(
					"link",
					{
						name: "Manage connectors",
					},
				),
			},
		).toStrictEqual(
			{
				hints: [
					["Authenticate", "shrink-0 text-footnote text-warning"],
					["Authenticate", "shrink-0 text-footnote text-warning"],
					["Off", "shrink-0 text-footnote text-muted-as-secondary"],
				],
				titles: 0,
				manage: null,
			},
		);
	});

	it("focuses the fourth row when Show more is pressed from the keyboard", async () =>
	{
		await renderCards(FULL, withConnectors(FIVE));
		openConnectors();
		fireEvent.click(
			showMore(),
			{
				detail: 0,
			},
		);

		expect(document.activeElement?.querySelector("[data-rail-row-label]")?.textContent).toBe("Github");
	});

	it("clips each row label in upstream's OverflowTooltip slot, whose full-label tooltip opens only when the label is clipped", async () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement)
		{
			return this.hasAttribute("data-rail-row-label") && this.textContent === "Linear" ? 200 : 0;
		});
		try
		{
			await renderCards(FULL, withConnectors(FIVE));
			openConnectors();
			const label = (name: string) =>
				within(card()).getByText(
					name,
					{
						selector: "[data-rail-row-label]",
					},
				);
			const hover = (name: string) =>
			{
				fireEvent.pointerEnter(label(name).parentElement!);
				act(() =>
				{
					vi.advanceTimersByTime(300);
				});
				const tips = [...document.querySelectorAll('[role="tooltip"]')].map((tip) => tip.textContent);
				fireEvent.pointerLeave(label(name).parentElement!);
				return tips;
			};

			expect(
				{
					slot: label("Linear").parentElement?.parentElement?.className,
					label: label("Linear").className,
					clipped: hover("Linear"),
					fits: hover("Zeta"),
				},
			).toStrictEqual(
				{
					slot: "flex min-w-0 flex-1 text-start text-primary",
					label: "block overflow-x-clip text-ellipsis whitespace-nowrap min-w-0 flex-1",
					clipped: ["Linear"],
					fits: [],
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("wraps the rows in upstream's presentation div that swallows a held Enter, and the Show more button in a plain div", async () =>
	{
		await renderCards(FULL, withConnectors(FIVE));
		openConnectors();
		const list = within(card()).getByTestId("rail-rows");
		const [rowsWrapper, showMoreWrapper] = [...list.children];
		const firstRow = rowsWrapper?.firstElementChild;
		if (firstRow == null) throw new Error("no first connector row");

		expect(
			{
				wrappers: [...list.children].map((child) => [
					child.tagName,
					child.getAttribute("role"),
					child.className,
					[...child.children].map((row) => row.querySelector("[data-rail-row-label]")?.textContent),
				]),
				showMoreInPlainDiv: showMoreWrapper?.firstElementChild === showMore(),
				repeatEnterNotCancelled: fireEvent.keyDown(
					firstRow,
					{
						key: "Enter",
						repeat: true,
					},
				),
				enterNotCancelled: fireEvent.keyDown(
					firstRow,
					{
						key: "Enter",
					},
				),
			},
		).toStrictEqual(
			{
				wrappers: [
					["DIV", "presentation", "contents", ["Linear", "Zeta", "Alpha"]],
					["DIV", null, "", ["Show more"]],
				],
				showMoreInPlainDiv: true,
				repeatEnterNotCancelled: false,
				enterNotCancelled: true,
			},
		);
	});

	it("still mounts with every server off for the cwd, reading 0 connected", async () =>
	{
		const off = [FULL.cwd ?? ""];
		await renderCards(
			FULL,
			withConnectors([
				mcp(
					"github",
					{
						offIn: off,
					},
				),
				mcp(
					"linear",
					{
						offIn: off,
						needsAuth: true,
					},
				),
			]),
		);

		expect(cards().find(([id]) => id === "connectors")).toStrictEqual(["connectors", "0 connected"]);
	});

	describe("failed servers", () =>
	{
		const SERVERS = [mcp("imcp"), mcp("github")];

		function withStatus(failed: SessionMcpStatus["failed"] | null): (client: QueryClient) => void
		{
			return (client) =>
			{
				withConnectors(SERVERS)(client);
				if (failed !== null)
				{
					client.setQueryData(
						sessionMcpStatusQueryOptions(SESSION_ID, true).queryKey,
						{
							failed,
						},
					);
				}
			};
		}

		it("labels a failed server Reconnect in warning ink, first, without its error", async () =>
		{
			await renderCards(
				FULL,
				withStatus([
					{
						name: "imcp",
						errorCode: "CONNECT_TIMEOUT",
						error: "timed out",
					},
				]),
			);
			openConnectors();

			expect(
				{
					summary: cards().find(([id]) => id === "connectors"),
					rows: rows("Connectors"),
					hint: card().querySelector("[data-rail-row-hint]")?.className,
					titles: card().querySelectorAll("[title]").length,
					tooltips: document.querySelectorAll("[role='tooltip']").length,
					errorShown: card().textContent.includes("timed out"),
				},
			).toStrictEqual(
				{
					summary: ["connectors", "1 to reconnect"],
					rows: [
						["Imcp", "Reconnect"],
						["Github", null],
					],
					hint: "shrink-0 text-footnote text-warning",
					titles: 0,
					tooltips: 0,
					errorShown: false,
				},
			);
		});

		it.each([
			["none failed", []],
			["the status is still loading", null],
		] as const)("reads every server as connected when %s", async (_, failed) =>
		{
			await renderCards(FULL, withStatus(failed === null ? null : [...failed]));
			openConnectors();

			expect(
				{
					summary: cards().find(([id]) => id === "connectors"),
					rows: rows("Connectors"),
				},
			).toStrictEqual(
				{
					summary: ["connectors", "2 connected"],
					rows: [
						["Github", null],
						["Imcp", null],
					],
				},
			);
		});
	});

	describe("while the list loads", () =>
	{
		const BASE_CARDS = [
			["environment", "alice/sync-upstream"],
			["context", null],
		];

		afterEach(() =>
		{
			vi.useRealTimers();
		});

		/** Renders BASE, handing back its query client so a test can land the list later. */
		async function renderLoading(): Promise<QueryClient>
		{
			const clients: QueryClient[] = [];
			await renderCards(BASE, (client) =>
			{
				clients.push(client);
			});
			const [client] = clients;
			if (client === undefined) throw new Error("no query client");
			return client;
		}

		/** Lands the list, then runs Query's setTimeout(0) notify so the rail re-renders. */
		async function land(client: QueryClient, servers: McpServerSummary[])
		{
			await act(async () =>
			{
				client.setQueryData(customizeMcpServersQueryOptions.queryKey, servers);
				await vi.advanceTimersByTimeAsync(0);
			});
		}

		it("shows the card at once with no summary and one Manage connectors row over an 84×12 skeleton", async () =>
		{
			await renderLoading();
			openConnectors();
			const link = within(card()).getByRole(
				"link",
				{
					name: "Manage connectors",
				},
			);

			expect(
				{
					cards: cards(),
					links: within(card()).getAllByRole("link").length,
					href: link.getAttribute("href"),
					label: link.querySelector(":scope > span:last-child")?.className,
					skeleton: link
						.querySelector("[data-cds='Skeleton']")
						?.className.split(" ")
						.filter((each) => ["h-3", "w-[84px]"].includes(each)),
				},
			).toStrictEqual(
				{
					cards: [...BASE_CARDS, ["connectors", null]],
					links: 1,
					href: "/customize/connectors",
					label: "min-w-0 flex-1 truncate text-start text-primary",
					skeleton: ["h-3", "w-[84px]"],
				},
			);
		});

		it.each([
			["the session", SESSION_ID],
			["the last session, for an unseen one", "last:"],
		])("skips the card when %s is remembered to have none", async (_, key) =>
		{
			rememberConnectors(
				{
					[key]:
					{
						none: true,
						at: 1,
					},
				},
			);
			await renderLoading();

			expect(cards()).toStrictEqual(BASE_CARDS);
		});

		it("reserves spare rows for the remembered count while loading, and for 3s after the list lands", async () =>
		{
			rememberConnectors(
				{
					[SESSION_ID]:
					{
						none: false,
						count: 5,
						at: 1,
					},
				},
			);
			const client = await renderLoading();
			openConnectors();
			// Each spare row as [has an icon skeleton, its text skeleton's width class].
			const spare = () =>
				[...document.querySelectorAll<HTMLElement>("[data-testid='rail-spare-row']")].map((row) => [
					row.querySelector(":scope > span [data-cds='Skeleton']") !== null,
					[...(row.querySelector(":scope > [data-cds='Skeleton']")?.classList ?? [])].find((each) =>
						each.startsWith("w-["),
					) ?? null,
				]);
			const loading = spare();
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			await land(client, [mcp("github"), mcp("linear")]);
			const landed = spare();
			act(() =>
			{
				vi.advanceTimersByTime(2999);
			});
			const late = spare();
			act(() =>
			{
				vi.advanceTimersByTime(1);
			});

			expect(
				{
					loading,
					landed,
					late,
					settled: spare(),
				},
			).toStrictEqual(
				{
					// Five remembered: three rows plus Show more is four, less the Manage connectors row.
					loading: [
						[true, "w-[64px]"],
						[true, "w-[96px]"],
						[false, "w-[72px]"],
					],
					landed: [
						[true, "w-[64px]"],
						[false, "w-[96px]"],
					],
					late: [
						[true, "w-[64px]"],
						[false, "w-[96px]"],
					],
					settled: [],
				},
			);
		});

		it("drops the card and remembers none when the list lands empty", async () =>
		{
			const client = await renderLoading();
			vi.spyOn(Date, "now").mockReturnValue(7);
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			await land(client, []);

			expect(
				{
					cards: cards(),
					stored: rememberedConnectors(),
				},
			).toStrictEqual(
				{
					cards: BASE_CARDS,
					stored:
					{
						[SESSION_ID]:
						{
							none: true,
							count: 0,
							at: 7,
						},
						"last:":
						{
							none: true,
							count: 0,
							at: 7,
						},
					},
				},
			);
		});

		it("fills the card and remembers some when servers land", async () =>
		{
			const client = await renderLoading();
			vi.spyOn(Date, "now").mockReturnValue(7);
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			await land(client, [
				mcp(
					"linear",
					{
						needsAuth: true,
					},
				),
				mcp("github"),
			]);

			expect(
				{
					summary: cards().find(([id]) => id === "connectors"),
					stored: rememberedConnectors(),
				},
			).toStrictEqual(
				{
					summary: ["connectors", "1 to reconnect"],
					stored:
					{
						[SESSION_ID]:
						{
							none: false,
							count: 2,
							at: 7,
						},
						"last:":
						{
							none: false,
							count: 2,
							at: 7,
						},
					},
				},
			);
		});

		it("drops the card without remembering anything when the list fails to load", async () =>
		{
			vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
			await renderLoading();
			await act(async () =>
			{
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});

			expect(
				{
					cards: cards(),
					stored: rememberedConnectors(),
				},
			).toStrictEqual(
				{
					cards: BASE_CARDS,
					stored: null,
				},
			);
		});

		it("holds the last servers for 3s after the list drops to empty", async () =>
		{
			const client = await renderLoading();
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			await land(client, [mcp("github")]);
			await land(client, []);
			const summary = () => cards().find(([id]) => id === "connectors")?.[1] ?? null;
			const dropped = summary();
			act(() =>
			{
				vi.advanceTimersByTime(2999);
			});
			const late = summary();
			act(() =>
			{
				vi.advanceTimersByTime(1);
			});

			expect([dropped, late, summary()]).toStrictEqual(["1 connected", "1 connected", null]);
		});
	});
});
