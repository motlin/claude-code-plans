// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import type {JumpTargetWindow} from "../src/components/jump-target-context";
import {useRegisterBackgroundTasksPane} from "../src/components/panes/background-tasks-pane-entry";
import {consumeFilesFocus, requestFilesFocus} from "../src/components/panes/files-filter-focus";
import {useRegisterFilesPane} from "../src/components/panes/files-pane-entry";
import {useRegisterLinksPane} from "../src/components/panes/links-pane-entry";
import {useRegisterTerminalPane} from "../src/components/panes/terminal-pane-entry";
import {usePaneDefinitions} from "../src/components/panes/pane-registry";
import type {BackgroundTaskGroups} from "../src/lib/background-tasks";
import type {PaneKind} from "../src/lib/pane-layout";
import type {SessionFiles} from "../src/lib/session-files";
import type {Subagent} from "../src/lib/subagents";
import type {SessionLine} from "../src/lib/transcript";
import {showLazyChunks} from "./helpers/lazy-chunks";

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
		imports: [] as string[],
	};
});

vi.mock("../src/components/panes/files-pane", async () =>
{
	harness.imports.push("files");
	await harness.ready;
	return {
		FilesPane: ({sessionId}: {sessionId: string}) => <p>Files of {sessionId}</p>,
	};
});

vi.mock("../src/components/panes/links-pane", async () =>
{
	harness.imports.push("links");
	await harness.ready;
	return {
		LinksPane: ({sessionId}: {sessionId: string}) => <p>Links of {sessionId}</p>,
	};
});

vi.mock("../src/components/panes/background-tasks-pane", async () =>
{
	harness.imports.push("background-tasks");
	await harness.ready;
	return {
		BackgroundTasksList: ({sessionId}: {sessionId: string}) => <p>Background tasks of {sessionId}</p>,
	};
});

vi.mock("../src/components/panes/terminal-pane", async () =>
{
	harness.imports.push("terminal");
	await harness.ready;
	return {
		TerminalPane: ({sessionId}: {sessionId: string}) => <p>Terminal of {sessionId}</p>,
	};
});

const JUMP_TARGET_WINDOW: JumpTargetWindow =
{
	windowStartIndex: 0,
	requestMessageJump: () =>
	{
	},
};
const SESSION = "session-alice";
const NO_LINES: SessionLine[] = [];
const NO_BACKGROUND_TASKS: BackgroundTaskGroups =
{
	running: [],
	finished: [],
};
const NO_SUBAGENTS: Subagent[] = [];
const NO_PROMPTS: ReadonlyMap<string, string> = new Map();
const EMPTY_FILES: SessionFiles =
{
	files: [],
	totalCount: 0,
	counts:
	{
		read: 0,
		editWrite: 0,
		bash: 0,
		grepGlob: 0,
		other: 0,
		userMessage: 0,
		agentMessage: 0,
		thinking: 0,
	},
};

function Panes({shown}: {shown: PaneKind[]})
{
	useRegisterFilesPane(
		{
			sessionId: SESSION,
			cwd: undefined,
			windowFiles: EMPTY_FILES,
			windowStartIndex: 0,
			jumpTargetWindow: JUMP_TARGET_WINDOW,
		},
	);
	useRegisterLinksPane(
		{
			sessionId: SESSION,
			lines: NO_LINES,
			windowStartIndex: 0,
			jumpTargetWindow: JUMP_TARGET_WINDOW,
		},
	);
	useRegisterBackgroundTasksPane(SESSION, NO_BACKGROUND_TASKS, NO_SUBAGENTS, NO_PROMPTS, null);
	useRegisterTerminalPane(
		SESSION,
		{
			livePane: true,
			interactive: false,
			shells: false,
		},
	);
	const definitions = usePaneDefinitions();
	return (
		<>
			{shown.map((kind) => (
				<section key={kind} data-pane-root aria-label={definitions.get(kind)?.title}>
					{definitions.get(kind)?.render(
						{
							moveHandle: <button type="button">Move</button>,
							controls: null,
						},
					)}
				</section>
			))}
		</>
	);
}

function paneRegion(name: string)
{
	return screen.getByRole(
		"region",
		{
			name,
		},
	);
}

function paneText(name: string)
{
	return paneRegion(name).textContent;
}

/** The "list" request left pending after a press in the named pane. */
function filesFocusAfterPressIn(name: string)
{
	requestFilesFocus("list");
	fireEvent.pointerDown(paneRegion(name));
	return consumeFilesFocus();
}

afterEach(() =>
{
	cleanup();
});

describe("deferred Files, Links, Terminal and Background tasks panes", () =>
{
	it("register immediately, load their renderers only when shown, keep the Files and Terminal headers while loading, and drop a Files focus request on a press elsewhere only until Files loads", async () =>
	{
		const view = render(<Panes shown={[]} />);
		const registered =
		{
			imports: [...harness.imports],
		};
		view.rerender(<Panes shown={["files", "links", "terminal", "background-tasks"]} />);
		const loading =
		{
			files: paneText("Files"),
			links: paneText("Links"),
			terminal: paneText("Terminal"),
			backgroundTasks: paneText("Background tasks"),
		};
		const loadingFrames = ["Files", "Terminal"].map((name) =>
		{
			const row = screen
				.getByRole(
					"region",
					{
						name,
					},
				)
				.querySelector(":scope > [data-pane-corner-row]");
			return {
				toolbar: row?.querySelector(":scope > [role=toolbar]")?.getAttribute("aria-label"),
				actions: row?.querySelector("[role=toolbar] [data-pane-actions]") !== null,
				titleClasses: row?.querySelector("[data-pane-title]")?.className.split(" "),
			};
		});
		const loadingPresses =
		{
			inside: filesFocusAfterPressIn("Files"),
			elsewhere: filesFocusAfterPressIn("Links"),
		};
		act(() =>
		{
			harness.finish();
		});
		await showLazyChunks();
		await screen.findByText("Files of session-alice");
		await screen.findByText("Links of session-alice");
		await screen.findByText("Terminal of session-alice");
		await screen.findByText("Background tasks of session-alice");
		expect(
			{
				registered,
				loading,
				loadingFrames,
				loadingPresses,
				loadedPressElsewhere: filesFocusAfterPressIn("Links"),
				loaded:
				{
					files: paneText("Files"),
					links: paneText("Links"),
					terminal: paneText("Terminal"),
					backgroundTasks: paneText("Background tasks"),
				},
				imports: harness.imports.toSorted((left, right) => left.localeCompare(right)),
			},
		).toStrictEqual(
			{
				registered:
				{
					imports: [],
				},
				loading:
				{
					files: "FilesMoveLoading files…",
					links: "Loading links…",
					terminal: "TerminalMoveLoading terminal…",
					backgroundTasks: "Loading background tasks…",
				},
				loadingFrames: [
					{
						toolbar: "Files controls",
						actions: true,
						titleClasses: [
							"block",
							"min-w-0",
							"truncate",
							"px-1",
							"text-body",
							"font-control-regular",
							"text-primary",
							"select-none",
						],
					},
					{
						toolbar: "Terminal controls",
						actions: true,
						titleClasses: [
							"block",
							"min-w-0",
							"truncate",
							"px-1",
							"text-body",
							"font-control-regular",
							"text-primary",
							"select-none",
						],
					},
				],
				loadingPresses:
				{
					inside: "list",
					elsewhere: null,
				},
				loadedPressElsewhere: "list",
				loaded:
				{
					files: "Files of session-alice",
					links: "Links of session-alice",
					terminal: "Terminal of session-alice",
					backgroundTasks: "Background tasks of session-alice",
				},
				imports: ["background-tasks", "files", "links", "terminal"],
			},
		);
	});
});
