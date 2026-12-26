// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {useState} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {useRegisterChangesPane} from "../src/components/changes/changes-pane-entry";
import {usePaneHost} from "../src/components/panes/pane-host-context";
import {TileHost} from "../src/components/panes/tile-host";
import {SettingsProvider} from "../src/components/settings-provider";
import {DEFAULTS} from "../src/components/settings-context";
import {ToastProvider} from "../src/components/toast";
import {sessionDiffQueryOptions, sessionDiffScopesQueryOptions} from "../src/lib/api/session-diff";
import {defaultPaneLayout, loadPaneLayout, openPane, savePaneLayout, type PaneKind} from "../src/lib/pane-layout";
import {installLocalStorage} from "./fake-storage";

const harness = vi.hoisted(() =>
{
	let finish!: () => void;
	const ready = new Promise<void>((resolve) =>
	{
		finish = resolve;
	});
	return {
		ready,
		finish,
		fail: true,
		imports: 0,
	};
});

vi.mock("../src/components/changes/changes-pane", async (importOriginal) =>
{
	harness.imports++;
	await harness.ready;
	const actual = await importOriginal<typeof import("../src/components/changes/changes-pane")>();
	return {
		...actual,
		get ChangesPane()
		{
			if (harness.fail)
				throw new Error(
					"Failed to fetch dynamically imported module: https://example.com/assets/changes-pane.js",
				);
			return actual.ChangesPane;
		},
	};
});

const LOADED_STATE =
{
	buttons: ["Diff scope: Session edits", "Changes settings", "Expand", "Close", "Move Changes"],
	error: null,
	loading: null,
	chunkError: null,
};
const SESSION = "session-alice";
let queryClient: QueryClient;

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

function OpenChanges()
{
	const host = usePaneHost();
	return (
		<button
			type="button"
			onClick={() =>
			{
				host.openPane("changes");
			}}
		>
			Open changes
		</button>
	);
}

function App({requested}: {requested?: PaneKind})
{
	useRegisterChangesPane(SESSION);
	const [requestedPane, setRequestedPane] = useState(requested);
	return (
		<TileHost
			sessionId={SESSION}
			onExpandWithoutPane={() =>
			{
			}}
			requestedPane={requestedPane}
			onRequestedPaneHandled={() =>
			{
				setRequestedPane(undefined);
			}}
		>
			<OpenChanges />
		</TileHost>
	);
}

function renderApp(requested?: PaneKind)
{
	return render(
		<QueryClientProvider client={queryClient}>
			<SettingsProvider>
				<ToastProvider>
					<App
						{...(requested === undefined
							? {}
							:
								{
									requested,
								})}
					/>
				</ToastProvider>
			</SettingsProvider>
		</QueryClientProvider>,
	);
}

function chunkErrorOf(pane: HTMLElement)
{
	const root = pane.querySelector<HTMLElement>("[data-chunk-error]");
	const copyId = root?.querySelector("button")?.getAttribute("aria-describedby");
	const copy = copyId === null || copyId === undefined ? null : document.getElementById(copyId);
	return root === null
		? null
		:
			{
				state: root.dataset["chunkError"],
				copy: copy?.textContent,
				role: copy?.getAttribute("role"),
			};
}

function paneState()
{
	const pane = screen.getByRole(
		"region",
		{
			name: "Changes",
		},
	);
	return {
		loading: within(pane).queryByRole("status")?.textContent ?? null,
		error: within(pane).queryByRole("alert")?.textContent ?? null,
		chunkError: chunkErrorOf(pane),
		buttons: within(pane)
			.getAllByRole("button")
			.map((button) => button.getAttribute("aria-label") ?? button.textContent),
	};
}

beforeEach(() =>
{
	installLocalStorage();
	queryClient = new QueryClient(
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
	queryClient.setQueryData(
		sessionDiffQueryOptions(
			SESSION,
			"branch",
			{
				hideWhitespace: DEFAULTS.diffHideWhitespace,
			},
		).queryKey,
		{
			scope: "branch",
			source: "git",
			root: "/repo",
			stats:
			{
				files: 0,
				additions: 0,
				deletions: 0,
			},
			files: [],
		},
	);
	queryClient.setQueryData(
		sessionDiffScopesQueryOptions(SESSION).queryKey,
		{
			kind: "no-git",
			repos: [],
		},
	);
	vi.stubGlobal("ResizeObserver", FakeObserver);
	vi.stubGlobal("IntersectionObserver", FakeObserver);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				width: 1200,
				height: 800,
			},
		),
	);
});

afterEach(() =>
{
	cleanup();
	queryClient.clear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("deferred Changes renderer", () =>
{
	it("loads only when opened, keeps controls on load failure, retries, and reopens the actual pane without a fallback", async () =>
	{
		vi.spyOn(console, "error").mockImplementation(() => {});
		renderApp();
		const closed =
		{
			imports: harness.imports,
			pane: screen.queryByRole(
				"region",
				{
					name: "Changes",
				},
			),
		};
		cleanup();
		savePaneLayout(SESSION, openPane(defaultPaneLayout(), "changes"));
		renderApp();
		const loading = paneState();
		const coldSaved = loadPaneLayout(SESSION);
		act(() =>
		{
			harness.finish();
		});
		await within(
			screen.getByRole(
				"region",
				{
					name: "Changes",
				},
			),
		).findByText(
			"Couldn’t load this.",
			{},
			{
				timeout: 10_000,
			},
		);
		const failed = paneState();
		harness.fail = false;
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Retry",
				},
			),
		);
		await screen.findByText(
			"No changes to show",
			{},
			{
				timeout: 10_000,
			},
		);
		const loaded = paneState();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Close",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open changes",
				},
			),
		);
		expect(
			{
				closed,
				coldSaved,
				loading,
				failed,
				loaded,
				reopened: paneState(),
				body: screen.getByText("No changes to show").textContent,
				imports: harness.imports,
			},
		).toStrictEqual(
			{
				closed:
				{
					imports: 0,
					pane: null,
				},
				coldSaved:
				{
					expanded: null,
					focused: "changes",
					root:
					{
						kind: "stack",
						direction: "row",
						flex: 1,
						children: [
							{
								kind: "tile",
								tileId: "chat",
								flex: 2,
							},
							{
								kind: "tile",
								tileId: "changes",
								flex: 3,
							},
						],
					},
				},
				loading:
				{
					buttons: ["Expand", "Close", "Move Changes"],
					error: null,
					loading: "Loading changes…",
					chunkError: null,
				},
				failed:
				{
					buttons: ["Expand", "Close", "Move Changes", "Retry"],
					error: null,
					// The kept loading line is inert, and the copy speaks through the page announcer.
					loading: null,
					chunkError:
					{
						state: "retry",
						copy: "Couldn’t load this.",
						role: null,
					},
				},
				loaded: LOADED_STATE,
				reopened: LOADED_STATE,
				body: "No changes to show",
				imports: 1,
			},
		);

		// Exercise restored and requested entry points with the same successfully loaded module.
		for (const entry of ["saved", "requested"] as const)
		{
			cleanup();
			installLocalStorage();
			if (entry === "saved") savePaneLayout(SESSION, openPane(defaultPaneLayout(), "changes"));
			renderApp(entry === "requested" ? "changes" : undefined);
			await screen.findByText(
				"No changes to show",
				{},
				{
					timeout: 10_000,
				},
			);
			const loaded = paneState();
			const saved = loadPaneLayout(SESSION);
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Close",
					},
				),
			);
			expect(
				{
					loaded,
					saved,
					closed: screen.queryByRole(
						"region",
						{
							name: "Changes",
						},
					),
					savedAfterClose: loadPaneLayout(SESSION),
				},
			).toStrictEqual(
				{
					loaded: LOADED_STATE,
					saved:
					{
						expanded: null,
						focused: "changes",
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							// Changes as the only side pane takes upstream's 2:3 first split, measured or not.
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 2,
								},
								{
									kind: "tile",
									tileId: "changes",
									flex: 3,
								},
							],
						},
					},
					closed: null,
					savedAfterClose:
					{
						// Closing the last side pane records no slot (upstream Xc), so it reopens at the default split.
						expanded: null,
						focused: "chat",
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 1,
								},
							],
						},
					},
				},
			);
		}
	});
});
