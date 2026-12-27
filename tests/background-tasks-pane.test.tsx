// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, renderHook, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import type {ToastOptions} from "../src/components/toast-context";
import {BackgroundTasksList} from "../src/components/panes/background-tasks-pane";
import
{
	preloadBackgroundTasksPane,
	useRegisterBackgroundTasksPane,
	useSessionLoops,
} from "../src/components/panes/background-tasks-pane-entry";
import {PaneHostContext, type PaneHostApi} from "../src/components/panes/pane-host-context";
import {usePaneDefinitions} from "../src/components/panes/pane-registry";
import {SettingsProvider} from "../src/components/settings-provider";
import {resetStoppingLoops, useLoopStop} from "../src/hooks/use-loop-stop";
import
{
	type BackgroundTaskStop,
	resetStoppingTasks,
	useBackgroundTaskStop,
} from "../src/hooks/use-background-task-stop";
import type {SendHerdrPromptOptions} from "../src/lib/api/herdr";
import {sessionLoopsQueryOptions} from "../src/lib/api/routines";
import {sessionQueryKeys} from "../src/lib/api/sessions";
import type {BackgroundTask, BackgroundTaskGroups} from "../src/lib/background-tasks";
import type {SessionLoop} from "../src/lib/routines";
import
{
	openTaskRows,
	pushedTaskAgent,
	pushTaskAgent,
	requestBackgroundTaskFocus,
	setTaskRowsOpen,
} from "../src/lib/background-task-focus";
import {iconFontSize} from "../src/lib/icon-sizes";
import {defaultPaneLayout} from "../src/lib/pane-layout";
import {takePendingSubagentFocus} from "../src/lib/subagent-focus-requests";
import type {Subagent} from "../src/lib/subagents";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function hostOpening(openPane: PaneHostApi["openPane"]): PaneHostApi
{
	return {
		layout: defaultPaneLayout(),
		openKinds: [],
		isOpen: () => false,
		openPane,
		closePane: () =>
		{
		},
		togglePane: () =>
		{
		},
	};
}

function withPaneHost(host: PaneHostApi, node: ReactNode)
{
	return <PaneHostContext.Provider value={host}>{node}</PaneHostContext.Provider>;
}

function task(overrides: Partial<BackgroundTask> & Pick<BackgroundTask, "id">): BackgroundTask
{
	return {
		parentTaskId: null,
		toolUseId: null,
		kind: "bash",
		description: "",
		command: null,
		status: "running",
		output: null,
		summary: null,
		outputFile: null,
		startedAt: null,
		stopsAt: null,
		completedAt: null,
		durationMs: null,
		...overrides,
	};
}

const NO_SUBAGENTS: Subagent[] = [];

const GROUPS: BackgroundTaskGroups =
{
	running: [
		task(
			{
				id: "bfab1serve",
				description: "Serve the fabricated app",
				command: "pnpm dev",
			},
		),
		task(
			{
				id: "afab1review",
				kind: "agent",
				description: "Review the fabricated diff",
			},
		),
	],
	finished: [
		task(
			{
				id: "bfab1build",
				description: "Build the fabricated app",
				command: "pnpm build",
				status: "completed",
				output: "built in 1.2s",
			},
		),
	],
};

function sections()
{
	return screen.getAllByRole("heading").map((heading) => heading.textContent);
}

/** Each row's title text, in DOM order. */
function cards()
{
	return [...document.querySelectorAll("[data-background-task] [data-task-title]")].map((title) => title.textContent);
}

/** A row's opener button, found by its title: upstream gives it no aria-label, so its name is its content. */
function opener(title: string): HTMLElement
{
	const button = screen
		.getByText(
			title,
			{
				selector: "[data-task-title] span",
			},
		)
		.closest<HTMLElement>("button[data-task-opener]");
	if (button === null)
	{
		throw new Error(`no opener button for ${title}`);
	}
	return button;
}

function finishedToggle()
{
	return screen.getByRole(
		"button",
		{
			name: /^Finished/,
		},
	);
}

/** The caret's cds Icon: its lucide glyph classes (CaretDown → chevron-down), motion, and 16px (1rem, rem-scaled) box. */
function caretGlyph(caret: Element | null | undefined)
{
	const icon = caret?.querySelector("[data-cds=Icon]");
	return {
		className: icon?.getAttribute("class"),
		fontSize: icon instanceof SVGElement ? icon.style.fontSize : null,
	};
}

const CARET_ICON_CLASS = "lucide lucide-chevron-down transition-transform duration-fast motion-reduce:transition-none";
const OPEN_CARET =
{
	className: CARET_ICON_CLASS,
	fontSize: "calc(1rem * var(--cds-rem-scale, 1))",
};
const CLOSED_CARET =
{
	className: `${CARET_ICON_CLASS} -rotate-90 page-rtl:rotate-90`,
	fontSize: "calc(1rem * var(--cds-rem-scale, 1))",
};

const POLL_GROUPS: BackgroundTaskGroups =
{
	running: [],
	finished: [
		task(
			{
				id: "bfab1poll",
				description: "Poll PR",
				command: "gh pr checks 42 --watch",
				status: "completed",
				output: "all checks passed",
			},
		),
	],
};

function regionSummary(name: string)
{
	const region = screen.getByRole(
		"region",
		{
			name,
		},
	);
	return {
		tag: region.tagName,
		text: region.textContent,
		className: region.className,
		prompt: region.querySelector('[aria-hidden="true"]')?.outerHTML ?? null,
	};
}

const TASK_PRE =
	"max-h-[200px] overflow-y-auto rounded-sm font-mono text-code leading-5 text-muted-as-secondary focus-visible:shadow-focus focus-visible:outline-hidden whitespace-pre-wrap break-all";

const PROMPTS: ReadonlyMap<string, string> = new Map([["agent-afab1review", "Audit the fabricated diff."]]);

function RegisteredPane({
	sessionId,
	groups,
	stop,
}: {
	sessionId: string;
	groups: BackgroundTaskGroups;
	stop: BackgroundTaskStop;
})
{
	useRegisterBackgroundTasksPane(sessionId, groups, NO_SUBAGENTS, PROMPTS, null, undefined, stop);
	const definition = usePaneDefinitions().get("background-tasks");
	if (definition === undefined) return null;
	return (
		<section data-pane-root aria-label={definition.title}>
			{definition.headerActions}
			{definition.render(
				{
					moveHandle: null,
					controls: null,
				},
			)}
		</section>
	);
}

/** The pane as the session page registers it, its agents' transcripts empty. */
function renderRegisteredPane(sessionId: string, groups: BackgroundTaskGroups, stop: BackgroundTaskStop)
{
	const queryClient = new QueryClient();
	for (const agent of [...groups.running, ...groups.finished].filter(({kind}) => kind === "agent"))
	{
		queryClient.setQueryData(
			sessionQueryKeys.transcript(`agent-${agent.id}`),
			{
				records: [],
				byteOffset: 0,
				startIndex: 0,
				precedingMessageCount: 0,
				hiddenUuids: [],
				cuts: [],
				chainVersion: "v1",
				chapters: [],
				goalRows: [],
			},
		);
	}
	render(
		<QueryClientProvider client={queryClient}>
			<SettingsProvider>
				{withPaneHost(
					hostOpening(() =>
					{
						throw new Error("opened another pane");
					}),
					<RegisteredPane sessionId={sessionId} groups={groups} stop={stop} />,
				)}
			</SettingsProvider>
		</QueryClientProvider>,
	);
}

/** What the registered pane shows: its name, header controls, Finished section and pushed transcript. */
function paneFacts()
{
	const root = document.querySelector("[data-pane-root]");
	const names = ["Back", "Clear finished tasks"];
	return {
		title: root?.querySelector("[data-pane-title]")?.textContent ?? root?.getAttribute("aria-label"),
		controls: [...(root?.querySelectorAll("button") ?? [])]
			.map((button) => button.getAttribute("aria-label") ?? "")
			.filter((name) => names.includes(name)),
		finished:
			screen
				.queryByRole(
					"button",
					{
						name: /^Finished/,
					},
				)
				?.getAttribute("aria-expanded") ?? null,
		prompt: root?.querySelector("[data-subagent-prompt]")?.textContent ?? null,
		activity: screen.queryByText("No activity yet") !== null,
	};
}

describe("useSessionLoops", () =>
{
	it("reads the session's loops only while its process runs, a one-time prompt until 2 minutes after its time", () =>
	{
		vi.useFakeTimers(
			{
				now: 0,
			},
		);
		const loop: SessionLoop =
		{
			id: "10091a5e",
			cron: "*/5 * * * *",
			humanSchedule: "Every 5 minutes",
			recurring: true,
			prompt: "Poll the fabricated queue",
			nextRunAt: 252_000,
		};
		const client = new QueryClient();
		const once: SessionLoop =
		{
			...loop,
			id: "10092a5e",
			recurring: false,
			nextRunAt: 60_000,
		};
		client.setQueryData(sessionLoopsQueryOptions("session-alice").queryKey, [loop, once]);
		const {result, rerender} = renderHook(
			({live}) => useSessionLoops("session-alice", live),
			{
				initialProps:
				{
					live: true,
				},
				wrapper: ({children}: {children: ReactNode}) => (
					<QueryClientProvider client={client}>{children}</QueryClientProvider>
				),
			},
		);
		const running = result.current;
		act(() =>
		{
			vi.advanceTimersByTime(179_999);
		});
		const inGrace = result.current;
		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		const afterGrace = result.current;
		rerender(
			{
				live: false,
			},
		);

		expect([running, inGrace, afterGrace, result.current]).toStrictEqual([[loop, once], [loop, once], [loop], []]);
	});
});

describe("BackgroundTasksList", () =>
{
	it("groups running and finished rows under upstream's headings, loops before the running tasks, Finished collapsed while something runs", () =>
	{
		const now = new Date(2026, 8, 28, 10, 0).getTime();
		vi.useFakeTimers(
			{
				now,
			},
		);
		const loop = (overrides: Partial<SessionLoop> & Pick<SessionLoop, "id">): SessionLoop => (
		{
			cron: "*/5 * * * *",
			humanSchedule: "Every 5 minutes",
			recurring: true,
			prompt: "",
			nextRunAt: now + 252_000,
			...overrides,
		});
		const loops = [
			loop(
				{
					id: "10093a5e",
					cron: "30 14 28 9 *",
					humanSchedule: "30 14 28 9 *",
					recurring: false,
					nextRunAt: null,
				},
			),
			loop(
				{
					id: "10092a5e",
					cron: "30 14 28 9 *",
					humanSchedule: "30 14 28 9 *",
					recurring: false,
					prompt: "Check the fabricated deploy",
					nextRunAt: new Date(2026, 8, 28, 14, 30).getTime(),
				},
			),
			loop(
				{
					id: "10091a5e",
					prompt: "Poll the fabricated queue",
				},
			),
			loop(
				{
					id: "10094a5e",
					cron: "0 * * * *",
					humanSchedule: null,
					nextRunAt: now + 3_600_000,
				},
			),
		];
		const {rerender} = render(<BackgroundTasksList groups={GROUPS} loops={loops} />);
		const loopRows = () =>
			screen
				.getAllByRole(
					"group",
					{
						name: /^(Loop|Once): /,
					},
				)
				.map((row) => [
					row.getAttribute("aria-label"),
					...[...row.children].map((line) =>
						[...line.children]
							.filter((part) => part.getAttribute("role") !== "status")
							.map((part) => part.textContent),
					),
				]);
		const recurringRow = screen.getByRole(
			"group",
			{
				name: "Loop: Poll the fabricated queue",
			},
		);
		const taskList = document.querySelector("section [data-task-list]");

		expect(
			{
				sections: sections(),
				cards: cards(),
				toggle: finishedToggle().getAttribute("aria-expanded"),
				meta: screen.queryByText("Bash · Running"),
				loops: loopRows(),
				precedeTasks: taskList?.previousElementSibling?.contains(recurringRow),
				tabStop: recurringRow.getAttribute("tabindex"),
				countdown: recurringRow.querySelector("span.tabular-nums > span.tabular-nums")?.outerHTML,
				chip: recurringRow.querySelector("bdi")?.outerHTML,
			},
		).toStrictEqual(
			{
				sections: ["Running6", "Finished1"],
				cards: ["Serve the fabricated app", "Review the fabricated diff"],
				toggle: "false",
				meta: null,
				loops: [
					[
						"Loop: Poll the fabricated queue",
						["Poll the fabricated queue", "Next 4m 12s"],
						["Every 5 minutes", "*/5 * * * *"],
					],
					["Loop: Recurring loop", ["Recurring loop", "Next 1h"], ["0 * * * *"]],
					[
						"Once: Check the fabricated deploy",
						["Check the fabricated deploy", "Next 4h 30m"],
						["today at 2:30 PM"],
					],
					["Once: Scheduled prompt", ["Scheduled prompt", ""], ["30 14 28 9 *"]],
				],
				precedeTasks: true,
				tabStop: "-1",
				countdown: '<span class="tabular-nums">Next 4m 12s</span>',
				chip: '<bdi dir="ltr" class="inline-block max-w-full text-muted-as-secondary">*/5 * * * *</bdi>',
			},
		);
		expect(document.querySelector("h3 .text-danger")).toBeNull();

		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		const ticked = loopRows()[0]?.[1];
		rerender(<BackgroundTasksList groups={POLL_GROUPS} loops={loops.slice(2, 3)} />);

		expect(
			{
				ticked,
				loopOnly: sections(),
				finishedOpen: finishedToggle().getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				ticked: ["Poll the fabricated queue", "Next 4m 11s"],
				loopOnly: ["Running1", "Finished1"],
				finishedOpen: "false",
			},
		);
	});

	it("sums failed finished tasks after the Finished count, like upstream's '· 1 failed'", () =>
	{
		render(
			<BackgroundTasksList
				groups={
				{
					running: GROUPS.running,
					finished: [
						...GROUPS.finished,
						task(
							{
								id: "bfab1lint",
								description: "Lint the fabricated app",
								status: "failed",
							},
						),
					],
				}}
			/>,
		);
		const toggle = finishedToggle();
		const summary = toggle.lastElementChild;

		expect(
			{
				text: toggle.textContent,
				toggle: toggle.className,
				headings: screen.getAllByRole("heading").map((heading) => heading.className),
				summary: summary?.className,
				summaryHidden: summary?.getAttribute("aria-hidden"),
				parts: [...(summary?.children ?? [])].map((part) => [
					part.textContent,
					part.className,
					part.getAttribute("aria-hidden"),
				]),
			},
		).toStrictEqual(
			{
				text: "Finished2, ·1 failed",
				toggle: "-mx-1.5 flex min-h-5 min-w-0 cursor-pointer items-center gap-1 rounded px-1.5 hide-focus-ring hover:text-secondary-control focus-visible:shadow-focus focus-visible:outline-hidden",
				headings: [
					"flex min-h-5 min-w-0 items-center text-footnote text-muted-as-secondary",
					"flex min-h-5 min-w-0 items-center text-footnote text-muted-as-secondary",
				],
				summary: "relative flex min-w-0 gap-1",
				summaryHidden: "false",
				parts: [
					[", ", "sr-only", null],
					["·", "", "true"],
					["1 failed", "truncate text-danger", null],
				],
			},
		);
	});

	it("expands the finished section on click", () =>
	{
		render(<BackgroundTasksList groups={GROUPS} />);

		fireEvent.click(finishedToggle());

		expect(
			{
				toggle: finishedToggle().getAttribute("aria-expanded"),
				cards: cards(),
			},
		).toStrictEqual(
			{
				toggle: "true",
				cards: ["Serve the fabricated app", "Review the fabricated diff", "Build the fabricated app"],
			},
		);
	});

	it("opens Finished by default when nothing runs, with the caret first in its toggle", () =>
	{
		render(<BackgroundTasksList groups={POLL_GROUPS} />);
		const toggle = finishedToggle();

		expect(
			{
				expanded: toggle.getAttribute("aria-expanded"),
				caretFirst: toggle.firstElementChild?.hasAttribute("data-task-caret"),
				caret: caretGlyph(toggle.firstElementChild),
				parts: [...toggle.children].slice(1).map((part) => [part.textContent, part.className]),
				className: toggle.className,
				heading: toggle.closest("h3")?.className,
			},
		).toStrictEqual(
			{
				expanded: "true",
				caretFirst: true,
				caret: OPEN_CARET,
				parts: [
					["Finished", ""],
					["1", "text-ink-muted"],
				],
				className:
					"-mx-1.5 flex min-h-5 min-w-0 cursor-pointer items-center gap-1 rounded px-1.5 hide-focus-ring hover:text-secondary-control focus-visible:shadow-focus focus-visible:outline-hidden",
				heading: "flex min-h-5 min-w-0 items-center text-footnote text-muted-as-secondary",
			},
		);
	});

	it("latches Finished open after a click inside it, so collapsing that row keeps the section open", () =>
	{
		render(<BackgroundTasksList groups={GROUPS} />);
		fireEvent.click(finishedToggle());
		const row = opener("Build the fabricated app");

		fireEvent.click(row);
		fireEvent.click(row);

		expect(
			{
				finished: finishedToggle().getAttribute("aria-expanded"),
				row: row.getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				finished: "true",
				row: "false",
			},
		);
	});

	it("lays out upstream's pane content in its own one-edge stable scroller: 220px minimum, 32px between sections, density-aware pads", () =>
	{
		const {container} = render(<BackgroundTasksList groups={GROUPS} />);

		const scroller = container.firstElementChild;
		expect(
			{
				scroller:
				{
					tag: scroller?.tagName,
					tabIndex: scroller?.getAttribute("tabindex"),
					role: scroller?.getAttribute("role"),
					className: scroller?.className,
					children: scroller?.childElementCount,
				},
				status: scroller?.firstElementChild?.outerHTML,
				root: scroller?.children[1]?.className,
				sections: [...container.querySelectorAll("section")].map((section) => section.className),
				lists: [...container.querySelectorAll("[data-task-list]")].map((list) => list.className),
			},
		).toStrictEqual(
			{
				scroller:
				{
					tag: "DIV",
					tabIndex: "-1",
					role: "group",
					className:
						"h-full overflow-y-auto scroll-py-2.5 outline-none [scrollbar-gutter:stable] in-data-box-floats:pb-(--box-room) in-data-box-floats:scroll-pb-[var(--box-line-room,var(--box-room))]",
					children: 2,
				},
				status: '<span class="sr-only" role="status"></span>',
				root: "flex min-w-[220px] flex-col gap-8 px-p8 py-p8",
				sections: ["flex flex-col gap-g6", "flex flex-col gap-g6"],
				lists: [""],
			},
		);
	});

	it("draws each task as upstream's rounded fill-card piece around a 44px row and a 36px opener", () =>
	{
		render(<BackgroundTasksList groups={GROUPS} />);
		const wrapper = document.querySelector('[data-task-id="bfab1serve"]');
		const piece = wrapper?.querySelector("[data-task-piece]");
		const row = piece?.firstElementChild;
		const opener = row?.querySelector("[data-task-opener]");
		const label = opener?.firstElementChild;

		expect(
			{
				wrapper: wrapper?.className,
				pieces: document.querySelectorAll("[data-task-piece]").length,
				piece: piece?.className,
				row: row?.className,
				step: row instanceof HTMLElement ? row.style.getPropertyValue("--task-step") : null,
				opener: opener?.className,
				label: label?.className,
				caretFirst: label?.firstElementChild?.hasAttribute("data-task-caret"),
				caret: caretGlyph(label?.firstElementChild),
				titleClass: label?.querySelector("[data-task-title]")?.className,
				taskLine: row?.hasAttribute("data-task-line"),
				listsPerSection: [...document.querySelectorAll("section")].map(
					(section) => section.querySelectorAll("[role=list]").length,
				),
				items: screen.getAllByRole("listitem").map((item) => (
				{
					className: item.className,
					list: item.parentElement?.getAttribute("role"),
					taskId: item.firstElementChild?.getAttribute("data-task-id"),
				})),
			},
		).toStrictEqual(
			{
				wrapper: "contents",
				pieces: 2,
				piece: "relative flex min-w-0 flex-col rounded-t-[10px] rounded-b-[10px] bg-fill-card",
				row: "group/row relative flex h-11 min-w-0 items-center px-1.5 scroll-mb-24",
				step: "0",
				opener: "flex h-9 w-full min-w-0 items-center gap-g6 rounded ps-[calc(var(--task-step,0)*1.25rem+0.375rem)] pe-1.5 text-start text-body cursor-pointer hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-hidden active:bg-alpha-2 not-touch:group-has-[[data-task-stop]:hover]/row:bg-fill-ghost-hover",
				label: "flex min-w-0 flex-1 items-center gap-1 text-start text-body-medium text-primary",
				caretFirst: true,
				caret: CLOSED_CARET,
				titleClass: "flex min-w-0",
				taskLine: true,
				listsPerSection: [1, 0],
				items: [
					{
						className: "first:scroll-mt-7",
						list: "list",
						taskId: "bfab1serve",
					},
					{
						className: "first:scroll-mt-7",
						list: "list",
						taskId: "afab1review",
					},
				],
			},
		);
	});

	it("draws an agent's own tasks as a family: its row, then a toggle summing them over their nested rows, the settled ones folded away while it runs", () =>
	{
		const sessionId = "5e5510a0-0000-4000-8000-0000000fab3a";
		const groups: BackgroundTaskGroups =
		{
			running: [
				task(
					{
						id: "agent-1",
						kind: "agent",
						description: "Review the fabricated diff",
					},
				),
				task(
					{
						id: "bfab1serve",
						parentTaskId: "agent-1",
						description: "Serve the fabricated app",
						startedAt: "2000-01-01T00:00:01.000Z",
					},
				),
			],
			finished: [
				task(
					{
						id: "bfab1lint",
						parentTaskId: "agent-1",
						description: "Lint the fabricated app",
						status: "failed",
						startedAt: "2000-01-01T00:00:02.000Z",
					},
				),
				task(
					{
						id: "bfab1build",
						parentTaskId: "agent-1",
						description: "Build the fabricated app",
						status: "completed",
						startedAt: "2000-01-01T00:00:03.000Z",
					},
				),
			],
		};
		render(<BackgroundTasksList groups={groups} sessionId={sessionId} />);
		const family = () =>
			screen.getByRole(
				"group",
				{
					name: "Review the fabricated diff",
				},
			);
		const toggle = screen.getByRole(
			"button",
			{
				name: "3 tasks, 1 failed",
			},
		);
		const pieces = () => [...family().querySelectorAll("[data-task-piece]")].map((piece) => piece.className);
		const nestedRows = () =>
			[...family().querySelectorAll<HTMLElement>("[data-task-id]")].map((wrapper) =>
			{
				const line = wrapper.querySelector<HTMLElement>("[data-task-line]");
				return {
					id: wrapper.dataset["taskId"],
					root: wrapper.firstElementChild?.className,
					line: line?.className,
					step: line?.style.getPropertyValue("--task-step"),
					label: line?.querySelector("[data-task-opener]")?.firstElementChild?.className,
				};
			});
		const closed =
		{
			sections: sections(),
			expanded: toggle.getAttribute("aria-expanded"),
			danger: [...toggle.querySelectorAll(".text-danger")].map((part) => part.textContent),
			toggle: toggle.className,
			pieces: pieces(),
			rows: nestedRows(),
		};

		fireEvent.click(toggle);
		const rows = nestedRows();
		const openedPieces = pieces();
		const finishedFold = () =>
			screen.getByRole(
				"button",
				{
					name: "1 finished",
				},
			);
		const foldFacts = () =>
		{
			const fold = finishedFold();
			return {
				expanded: fold.getAttribute("aria-expanded"),
				className: fold.className,
				label: fold.firstElementChild?.className,
				caret: caretGlyph(fold.querySelector("[data-task-caret]")),
				line: fold.parentElement?.className,
				step: fold.parentElement?.style.getPropertyValue("--task-step"),
			};
		};
		const foldClosed = foldFacts();
		fireEvent.click(finishedFold());
		const openInStore = [...openTaskRows(sessionId)];
		cleanup();
		render(<BackgroundTasksList groups={groups} sessionId={sessionId} />);
		const remounted =
		{
			fold: foldFacts(),
			rows: nestedRows(),
		};
		cleanup();
		setTaskRowsOpen(sessionId, ["agent-1", "agent-1/finished"], false);
		vi.stubGlobal("requestAnimationFrame", () => 0);
		vi.stubGlobal("cancelAnimationFrame", () => undefined);
		requestBackgroundTaskFocus(
			sessionId,
			{
				taskId: "bfab1build",
				finished: true,
			},
		);
		render(<BackgroundTasksList groups={groups} sessionId={sessionId} />);

		const nested = (id: string, step: string) => (
		{
			id,
			root: "flex min-w-0 flex-col",
			line: "group/row relative flex h-9 min-w-0 items-center px-1.5 scroll-mb-24",
			step,
			label: "flex min-w-0 flex-1 items-center gap-1 text-start",
		});
		const fold =
		{
			className:
				"flex h-9 w-full min-w-0 items-center gap-g6 rounded ps-[calc(var(--task-step,0)*1.25rem+0.375rem)] pe-1.5 text-start text-footnote text-muted-as-secondary cursor-pointer hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-hidden active:bg-alpha-2 not-touch:group-has-[[data-task-stop]:hover]/row:bg-fill-ghost-hover",
			label: "flex min-w-0 flex-1 items-center gap-1 text-start",
			line: "group/row relative flex h-9 min-w-0 items-center px-1.5",
			step: "1",
		};
		const familyPieces = [
			"relative flex min-w-0 flex-col rounded-t-[10px] bg-fill-card",
			"relative flex min-w-0 flex-col rounded-b-[10px] bg-fill-card",
		];
		expect(
			{
				closed,
				rows,
				openedPieces,
				foldClosed,
				openInStore,
				remounted,
				focusRequestOpens:
				{
					cards: cards(),
					fold: finishedFold().getAttribute("aria-expanded"),
					step: nestedRows().at(-1)?.step,
				},
			},
		).toStrictEqual(
			{
				closed:
				{
					sections: ["Running1"],
					expanded: "false",
					danger: ["1 failed"],
					toggle: "flex h-auto min-h-9 w-full min-w-0 items-center gap-g6 rounded ps-[calc(var(--task-step,0)*1.25rem+0.375rem)] pe-1.5 py-1 text-start text-footnote text-muted-as-secondary cursor-pointer hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-hidden active:bg-alpha-2 not-touch:group-has-[[data-task-stop]:hover]/row:bg-fill-ghost-hover",
					pieces: familyPieces,
					rows: [],
				},
				rows: [nested("bfab1serve", "1"), nested("bfab1lint", "1")],
				openedPieces: familyPieces,
				foldClosed:
				{
					...fold,
					expanded: "false",
					caret: CLOSED_CARET,
				},
				openInStore: [
					["agent-1", "whileRunning"],
					["agent-1/finished", true],
				],
				remounted:
				{
					fold:
					{
						...fold,
						expanded: "true",
						caret: OPEN_CARET,
					},
					rows: [nested("bfab1serve", "1"), nested("bfab1lint", "1"), nested("bfab1build", "2")],
				},
				focusRequestOpens:
				{
					cards: [
						"Review the fabricated diff",
						"Serve the fabricated app",
						"Lint the fabricated app",
						"Build the fabricated app",
					],
					fold: "false",
					step: "2",
				},
			},
		);
	});

	it("folds an opened family closed when it ends, unless a row inside it was opened, and keeps one opened after its end", () =>
	{
		const groupsOf = (status: "running" | "completed"): BackgroundTaskGroups =>
		{
			const tasks = ["agent-1", "agent-2"].flatMap((id) => [
				task(
					{
						id,
						kind: "agent",
						description: id,
						status,
					},
				),
				task(
					{
						id: `${id}-child`,
						parentTaskId: id,
						description: `${id} child`,
						status,
					},
				),
			]);
			return status === "running"
				?
					{
						running: tasks,
						finished: [],
					}
				:
					{
						running: [],
						finished: tasks,
					};
		};
		vi.stubGlobal("requestAnimationFrame", () => 0);
		vi.stubGlobal("cancelAnimationFrame", () => undefined);
		const sessionId = "5e5510a0-0000-4000-8000-0000000fab3b";
		const toggles = () =>
			screen.getAllByRole(
				"button",
				{
					name: "1 task",
				},
			);
		const state = () => (
		{
			expanded: toggles().map((toggle) => toggle.getAttribute("aria-expanded")),
			cards: cards(),
		});
		const {rerender} = render(<BackgroundTasksList groups={groupsOf("running")} sessionId={sessionId} />);
		act(() =>
		{
			requestBackgroundTaskFocus(
				sessionId,
				{
					taskId: "agent-1",
					finished: false,
				},
			);
		});
		fireEvent.click(toggles()[1]!);
		fireEvent.click(opener("agent-2 child"));
		const running = state();

		rerender(<BackgroundTasksList groups={groupsOf("completed")} sessionId={sessionId} />);
		const ended = state();
		fireEvent.click(toggles()[0]!);
		fireEvent.click(opener("agent-2 child"));

		expect(
			{
				running,
				ended,
				reopened: state(),
				store: [...openTaskRows(sessionId)],
			},
		).toStrictEqual(
			{
				running:
				{
					expanded: ["true", "true"],
					cards: ["agent-1", "agent-1 child", "agent-2", "agent-2 child"],
				},
				ended:
				{
					expanded: ["false", "true"],
					cards: ["agent-1", "agent-2", "agent-2 child"],
				},
				reopened:
				{
					expanded: ["true", "true"],
					cards: ["agent-1", "agent-1 child", "agent-2", "agent-2 child"],
				},
				store: [
					["agent-1", true],
					["agent-2", true],
					["agent-2-child", false],
				],
			},
		);
	});

	it("titles finished rows in text-body and running ones in text-body-medium", () =>
	{
		render(<BackgroundTasksList groups={POLL_GROUPS} />);

		expect(document.querySelector("[data-task-opener]")?.firstElementChild?.className).toBe(
			"flex min-w-0 flex-1 items-center gap-1 text-start text-body text-primary",
		);
	});

	it("clips each title in upstream's OverflowTooltip, whose full-description tooltip opens only when the title is clipped", () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		const long = "Serve the fabricated app on a port far too long for the pane";
		vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement)
		{
			return this.textContent === long && this.parentElement?.closest("[data-task-title]") ? 200 : 0;
		});
		render(
			<BackgroundTasksList
				groups={
				{
					running: [
						task(
							{
								id: "bfab1long",
								description: long,
							},
						),
						task(
							{
								id: "bfab1short",
								description: "Lint",
							},
						),
					],
					finished: [],
				}}
			/>,
		);
		const text = (title: string) =>
			screen.getByText(
				title,
				{
					selector: "[data-task-title] span",
				},
			);
		const hover = (title: string) =>
		{
			fireEvent.pointerEnter(text(title).parentElement!);
			act(() =>
			{
				vi.advanceTimersByTime(300);
			});
			const tips = [...document.querySelectorAll('[role="tooltip"]')].map((tip) => tip.textContent);
			fireEvent.pointerLeave(text(title).parentElement!);
			return tips;
		};

		expect(
			{
				text: text(long).className,
				clipped: hover(long),
				fits: hover("Lint"),
			},
		).toStrictEqual(
			{
				text: "block overflow-x-clip text-ellipsis whitespace-nowrap min-w-0",
				clipped: [long],
				fits: [],
			},
		);
	});

	it("ends each row with its status: a narrow-hidden duration, Stopped, or a danger Failed, after a running Monitor's Stops in", () =>
	{
		const now = Date.parse("2026-09-28T10:01:05.000Z");
		const stopsAt = now + 18 * 60_000;
		vi.useFakeTimers(
			{
				now,
			},
		);
		const groups: BackgroundTaskGroups =
		{
			running: [
				task(
					{
						id: "bfab1serve",
						description: "Serve",
						startedAt: "2026-09-28T10:00:00.000Z",
					},
				),
				task(
					{
						id: "bfab1untimed",
						description: "Untimed",
					},
				),
				task(
					{
						id: "bfab1watch",
						kind: "monitor",
						description: "Watch",
						startedAt: "2026-09-28T10:00:00.000Z",
						stopsAt,
					},
				),
			],
			finished: [
				task(
					{
						id: "bfab1lint",
						description: "Lint",
						status: "failed",
					},
				),
				task(
					{
						id: "bfab1tail",
						description: "Tail",
						status: "stopped",
					},
				),
				task(
					{
						id: "bfab1test",
						description: "Test",
						status: "completed",
						durationMs: 8000,
					},
				),
				task(
					{
						id: "bfab1watched",
						kind: "monitor",
						description: "Watched",
						status: "completed",
						stopsAt,
						durationMs: 8000,
					},
				),
			],
		};
		render(<BackgroundTasksList groups={groups} />);
		fireEvent.click(finishedToggle());
		/** What follows the title in a row's opener. */
		const columnsOf = (id: string) =>
			[...document.querySelectorAll(`[data-task-id="${id}"] [data-task-opener] > span:not(:first-child)`)].map(
				(column) => (
				{
					text: column.textContent,
					className: column.className,
					inner: column.firstElementChild?.className,
				}),
			);
		const STATUS = "shrink-0 text-end text-footnote text-muted-as-secondary tabular-nums";

		const elapsed = (text: string) => (
		{
			text,
			className: STATUS,
			inner: "@max-[296px]:hidden",
		});
		const columns =
		{
			serve: columnsOf("bfab1serve"),
			untimed: columnsOf("bfab1untimed"),
			watch: columnsOf("bfab1watch"),
			lint: columnsOf("bfab1lint"),
			tail: columnsOf("bfab1tail"),
			test: columnsOf("bfab1test"),
			watched: columnsOf("bfab1watched"),
		};
		vi.setSystemTime(stopsAt - 1500);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});

		expect(
			{
				columns,
				watchAtDeadline: columnsOf("bfab1watch"),
			},
		).toStrictEqual(
			{
				columns:
				{
					serve: [elapsed("1m 05s")],
					untimed: [],
					watch: [
						{
							text: "Stops in 18m",
							className: `${STATUS} @max-[296px]:hidden`,
							inner: "tabular-nums",
						},
						elapsed("1m 05s"),
					],
					lint: [
						{
							text: "Failed",
							className: STATUS,
							inner: "text-danger",
						},
					],
					tail: [
						{
							text: "Stopped",
							className: STATUS,
							inner: "",
						},
					],
					test: [elapsed("8s")],
					watched: [elapsed("8s")],
				},
				// Upstream keeps the empty column once less than a second is left.
				watchAtDeadline: [
					{
						text: "",
						className: `${STATUS} @max-[296px]:hidden`,
						inner: undefined,
					},
					elapsed("19m 05s"),
				],
			},
		);
	});

	it("names each card button by its content, with only upstream's type, data-task-opener and aria-expanded", () =>
	{
		render(<BackgroundTasksList groups={POLL_GROUPS} />);
		const button = opener("Poll PR");

		expect(
			{
				named:
					screen.getByRole(
						"button",
						{
							name: "Poll PR",
						},
					) === button,
				attributes: button.getAttributeNames().filter((name) => name !== "class"),
				expanded: button.getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				named: true,
				attributes: ["type", "data-background-task", "data-task-opener", "aria-expanded"],
				expanded: "false",
			},
		);
	});

	it("expands a row into upstream's plain capped Command and Output pres, indented one step", () =>
	{
		render(<BackgroundTasksList groups={POLL_GROUPS} />);
		const card = opener("Poll PR");

		fireEvent.click(card);
		const detail = card.closest("[data-task-piece]")?.lastElementChild as HTMLElement | null | undefined;

		expect(
			{
				expanded: card.getAttribute("aria-expanded"),
				detail: detail?.className,
				step: detail?.style.getPropertyValue("--task-step"),
				inPiece: detail?.parentElement?.hasAttribute("data-task-piece"),
				children: [...(detail?.children ?? [])].map((child) => [child.tagName, child.getAttribute("role")]),
				separator: detail?.querySelector('[role="separator"]')?.outerHTML,
				command: regionSummary("Command for Poll PR"),
				output: regionSummary("Output for Poll PR"),
			},
		).toStrictEqual(
			{
				expanded: "true",
				detail: "flex flex-col gap-g6 pe-p8 pb-p8 ps-[calc(var(--task-step,0)*1.25rem+0.75rem)] select-text [&>div]:leading-5",
				step: "1",
				inPiece: true,
				children: [
					["PRE", "region"],
					["DIV", "separator"],
					["PRE", "region"],
				],
				separator:
					'<div role="separator" aria-orientation="horizontal" data-orientation="horizontal" class="h-px w-stretch shrink-0 bg-border"></div>',
				command:
				{
					tag: "PRE",
					text: "$ gh pr checks 42 --watch",
					className: TASK_PRE,
					prompt: '<span aria-hidden="true" data-find-omitted="" class="select-none">$&nbsp;</span>',
				},
				output:
				{
					tag: "PRE",
					text: "all checks passed",
					className: TASK_PRE,
					prompt: null,
				},
			},
		);
	});

	it("shows a PowerShell task's command behind upstream's > prompt", () =>
	{
		render(
			<BackgroundTasksList
				groups={
				{
					running: [
						task(
							{
								id: "bfab1list",
								description: "List files",
								command: "Get-ChildItem",
								shell: "powershell",
							},
						),
					],
					finished: [],
				}}
			/>,
		);
		fireEvent.click(opener("List files"));

		expect(regionSummary("Command for List files")).toStrictEqual(
			{
				tag: "PRE",
				text: ">\u{a0}Get-ChildItem",
				className: TASK_PRE,
				prompt: '<span aria-hidden="true" data-find-omitted="" class="select-none">&gt;&nbsp;</span>',
			},
		);
	});

	it("notes a task with no output: No output yet while it runs, No output captured. once finished", () =>
	{
		const groups: BackgroundTaskGroups =
		{
			running: [
				task(
					{
						id: "bfab1serve",
						description: "Serve",
					},
				),
			],
			finished: [
				task(
					{
						id: "bfab1build",
						description: "Build",
						status: "completed",
					},
				),
			],
		};
		render(<BackgroundTasksList groups={groups} />);
		fireEvent.click(finishedToggle());
		for (const title of ["Serve", "Build"])
		{
			fireEvent.click(opener(title));
		}

		expect(
			["No output yet", "No output captured."].map((text) =>
			{
				const note = screen.getByText(text);
				return [note.tagName, note.className, note.parentElement?.querySelector('[role="separator"]') ?? null];
			}),
		).toStrictEqual([
			["DIV", "text-footnote text-muted-as-secondary", null],
			["DIV", "text-footnote text-muted-as-secondary", null],
		]);
	});

	it("follows the output's tail as it grows, until the user scrolls up more than 16px", () =>
	{
		const running = (output: string): BackgroundTaskGroups => (
		{
			running: [
				task(
					{
						id: "bfab1tailfollow",
						description: "Follow",
						output,
					},
				),
			],
			finished: [],
		});
		const {rerender} = render(<BackgroundTasksList groups={running("one")} />);
		fireEvent.click(opener("Follow"));
		const pre = screen.getByRole(
			"region",
			{
				name: "Output for Follow",
			},
		);
		Object.defineProperty(
			pre,
			"scrollHeight",
			{
				configurable: true,
				value: 500,
			},
		);
		Object.defineProperty(
			pre,
			"clientHeight",
			{
				configurable: true,
				value: 200,
			},
		);

		rerender(<BackgroundTasksList groups={running("one\ntwo")} />);
		const followed = pre.scrollTop;
		pre.scrollTop = 200;
		fireEvent.scroll(pre);
		rerender(<BackgroundTasksList groups={running("one\ntwo\nthree")} />);

		expect(
			{
				followed,
				afterScrollUp: pre.scrollTop,
			},
		).toStrictEqual(
			{
				followed: 500,
				afterScrollUp: 200,
			},
		);
	});

	it("opens an agent's transcript inside the pane from its whole row, one level deep until Back, and leaves its family's toggle and its Stop their own jobs", async () =>
	{
		const sessionId = "5e5510a0-0000-4000-8000-0000000fab2a";
		const groups: BackgroundTaskGroups =
		{
			running: [
				task(
					{
						id: "afab1review",
						kind: "agent",
						description: "Review the fabricated diff",
					},
				),
				task(
					{
						id: "afab1summary",
						kind: "agent",
						description: "Summarise",
						summary: "Found 2 issues",
					},
				),
				task(
					{
						id: "bfab1serve",
						parentTaskId: "afab1review",
						description: "Serve",
					},
				),
			],
			finished: GROUPS.finished,
		};
		const stop = vi.fn<(task: BackgroundTask) => void>();
		await preloadBackgroundTasksPane();
		renderRegisteredPane(
			sessionId,
			groups,
			{
				stop,
			},
		);
		fireEvent.click(finishedToggle());
		const list = paneFacts();
		const row = opener("Review the fabricated diff");
		const caret = row.querySelector("[data-task-title]")?.nextElementSibling;
		const rowFacts =
		{
			name: row.textContent,
			label: row.getAttribute("aria-label"),
			expanded: row.getAttribute("aria-expanded"),
			nestedButtons: row.querySelectorAll("button").length,
			hover: row.className.includes("hover:bg-fill-ghost-hover"),
			caret: caret?.className,
			caretGlyph: caret?.querySelector("[data-cds=Icon]")?.getAttribute("class"),
			summaryExpanded: opener("Summarise").getAttribute("aria-expanded"),
		};

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "1 task",
				},
			),
		);
		const serveExpanded = opener("Serve").getAttribute("aria-expanded");
		fireEvent.click(
			screen.getAllByRole(
				"button",
				{
					name: "Stop this task",
				},
			)[0]!,
		);
		const openedByOthers = pushedTaskAgent(sessionId);
		fireEvent.click(row);
		const pushed = paneFacts();
		act(() =>
		{
			pushTaskAgent(
				sessionId,
				{
					id: "afab1summary",
					description: "Summarise",
				},
			);
		});
		const pushedAgain = paneFacts();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Back",
				},
			),
		);

		const listFacts =
		{
			title: "Background tasks",
			controls: ["Clear finished tasks"],
			finished: "true",
			prompt: null,
			activity: false,
		};
		expect(
			{
				rowFacts,
				serveExpanded,
				stopped: stop.mock.calls.map(([stopped]) => stopped.id),
				openedByOthers,
				list,
				pushed,
				pushedAgain,
				back: paneFacts(),
				subagentsPane: takePendingSubagentFocus(sessionId),
			},
		).toStrictEqual(
			{
				rowFacts:
				{
					name: "Review the fabricated diff",
					label: null,
					expanded: null,
					nestedButtons: 0,
					hover: true,
					caret: "shrink-0 text-ink-muted flex",
					caretGlyph:
						"lucide lucide-chevron-right transition-transform duration-fast motion-reduce:transition-none",
					summaryExpanded: null,
				},
				serveExpanded: "false",
				stopped: ["afab1review"],
				openedByOthers: null,
				list: listFacts,
				pushed:
				{
					title: "Review the fabricated diff",
					controls: ["Back"],
					finished: null,
					prompt: "Audit the fabricated diff.",
					activity: true,
				},
				pushedAgain:
				{
					title: "Summarise",
					controls: ["Back"],
					finished: null,
					prompt: null,
					activity: true,
				},
				back: listFacts,
				subagentsPane: null,
			},
		);
	});

	it("leaves Clear finished tasks to the pane header, out of the Finished heading", () =>
	{
		render(<BackgroundTasksList groups={GROUPS} />);
		fireEvent.click(finishedToggle());

		expect(
			{
				sections: sections(),
				clear: screen.queryByRole(
					"button",
					{
						name: "Clear finished tasks",
					},
				),
			},
		).toStrictEqual(
			{
				sections: ["Running2", "Finished1"],
				clear: null,
			},
		);
	});

	it("shows upstream's placeholder when there is no background work", () =>
	{
		render(
			<BackgroundTasksList
				groups={
				{
					running: [],
					finished: [],
				}}
			/>,
		);

		const title = screen.getByText("Background tasks appear here");
		expect(
			{
				tag: title.tagName,
				className: title.className,
				icon: title.previousElementSibling?.getAttribute("class")?.includes("text-muted-as-secondary"),
				old: screen.queryByText("No background tasks in this session."),
			},
		).toStrictEqual(
			{
				tag: "P",
				className: "max-w-[36ch] text-pretty break-words text-body text-primary",
				icon: true,
				old: null,
			},
		);
	});
});

describe("BackgroundTasksList list limit", () =>
{
	const finished = Array.from(
		{
			length: 105,
		},
		(_, index) =>
			task(
				{
					id: `bfab1done${String(index).padStart(3, "0")}`,
					description: `Done ${index}`,
					status: "completed",
				},
			),
	);
	const groups: BackgroundTaskGroups =
	{
		running: [],
		finished,
	};
	let session = 0;
	function nextSession(): string
	{
		session += 1;
		return `5e5510a0-0000-4000-8000-0000000f1a${String(session).padStart(2, "0")}`;
	}
	const rowCount = () => document.querySelectorAll("[data-task-id]").length;
	const showMore = () =>
		screen.queryByRole(
			"button",
			{
				name: "Show more",
			},
		);

	it("lists the first 10 rows, then Show more reveals the rest and focuses the first new row", () =>
	{
		render(<BackgroundTasksList groups={groups} />);
		const before = rowCount();
		const toggle = showMore();
		const toggleLine = toggle?.parentElement?.className;

		if (toggle !== null) fireEvent.click(toggle);

		expect(
			{
				before,
				toggleLine,
				expanded: toggle?.getAttribute("aria-expanded"),
				after: rowCount(),
				less: screen
					.getByRole(
						"button",
						{
							name: "Show less",
						},
					)
					.getAttribute("aria-expanded"),
				focused: document.activeElement?.closest("[data-task-id]")?.getAttribute("data-task-id"),
			},
		).toStrictEqual(
			{
				before: 10,
				toggleLine: "ps-xs pt-xs text-footnote text-muted-as-secondary",
				expanded: "false",
				after: 105,
				less: "true",
				focused: "bfab1done010",
			},
		);
	});

	it("keeps running, failed, toggled and focus-requested rows past the limit, in order, before Show more", () =>
	{
		vi.stubGlobal("requestAnimationFrame", () => 0);
		vi.stubGlobal("cancelAnimationFrame", () => undefined);
		const sessionId = nextSession();
		setTaskRowsOpen(sessionId, ["bfab1done102"], false);
		requestBackgroundTaskFocus(
			sessionId,
			{
				taskId: "bfab1done104",
				finished: true,
			},
		);

		const running = Array.from(
			{
				length: 12,
			},
			(_, index) =>
				task(
					{
						id: `bfab1run${String(index).padStart(2, "0")}`,
						description: `Run ${index}`,
					},
				),
		);
		const failedChild = task(
			{
				id: "bfab1failed",
				parentTaskId: "bfab1done100",
				description: "Failed child",
				status: "failed",
			},
		);
		render(
			<BackgroundTasksList
				groups={
				{
					running,
					finished: [...finished, failedChild],
				}}
				sessionId={sessionId}
			/>,
		);
		const ids = [...document.querySelectorAll("[data-task-id]")].map((row) => row.getAttribute("data-task-id"));

		expect(
			{
				ids,
				lastBeforeToggle:
					showMore()?.parentElement?.previousElementSibling?.lastElementChild?.firstElementChild?.getAttribute(
						"data-task-id",
					),
			},
		).toStrictEqual(
			{
				ids: [
					...running.map((row) => row.id),
					...finished.slice(0, 10).map((row) => row.id),
					"bfab1done100",
					"bfab1done102",
					"bfab1done104",
				],
				lastBeforeToggle: "bfab1done104",
			},
		);
	});

	it("draws a family's first 10 tasks, plus those running, failed or opened, then Show more for the rest", () =>
	{
		const children = Array.from(
			{
				length: 14,
			},
			(_, index) =>
				task(
					{
						id: `bfab1child${String(index).padStart(2, "0")}`,
						parentTaskId: "agent-1",
						description: `Child ${index}`,
						status: "completed",
						completedAt: `2000-01-01T00:00:${String(30 - index).padStart(2, "0")}.000Z`,
					},
				),
		);
		const sessionId = nextSession();
		setTaskRowsOpen(sessionId, ["bfab1child12"], false);
		const family = (status: "running" | "completed") =>
		{
			const agent = task(
				{
					id: "agent-1",
					kind: "agent",
					description: "Review",
					status,
				},
			);
			return (
				<BackgroundTasksList
					groups={
						status === "running"
							?
								{
									running: [agent],
									finished: children,
								}
							:
								{
									running: [],
									finished: [agent, ...children],
								}
					}
					sessionId={sessionId}
				/>
			);
		};
		const childIndexes = () =>
			[...document.querySelectorAll("[data-task-id^=bfab1child]")].map((row) =>
				Number(row.getAttribute("data-task-id")?.slice(-2)),
			);
		const click = (name: string) =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name,
					},
				),
			);
		};
		const toggleRow = () =>
		{
			const row = showMore()?.parentElement?.parentElement;
			return {
				className: row?.className,
				step: row?.style.getPropertyValue("--task-step"),
				indent: showMore()?.parentElement?.className,
			};
		};
		const {rerender} = render(family("completed"));
		click("14 tasks");
		const first = childIndexes();
		const settledToggle = toggleRow();
		click("Show more");
		const all = childIndexes();
		const focused = document.activeElement?.closest("[data-task-id]")?.getAttribute("data-task-id");
		click("Show less");
		const less = childIndexes();
		rerender(family("running"));
		const foldClosed =
		{
			rows: childIndexes(),
			showMore: showMore(),
		};
		click("14 finished");

		const firstTen = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
		const toggle =
		{
			className: "group/row relative flex h-9 min-w-0 items-center px-1.5 text-footnote text-muted-as-secondary",
			indent: "ps-[calc(var(--task-step,0)*1.25rem)]",
		};
		expect(
			{
				first,
				settledToggle,
				all,
				focused,
				less,
				foldClosed,
				folded: childIndexes(),
				foldedToggle: toggleRow(),
			},
		).toStrictEqual(
			{
				first: [...firstTen, 12],
				settledToggle:
				{
					...toggle,
					step: "1",
				},
				all: [...firstTen, 10, 11, 12, 13],
				focused: "bfab1child10",
				less: [...firstTen, 10, 12],
				foldClosed:
				{
					rows: [10, 12],
					showMore: null,
				},
				folded: [...firstTen, 10, 12],
				foldedToggle:
				{
					...toggle,
					step: "2",
				},
			},
		);
	});
});

const SESSION_ID = "5e5510a0-0000-4000-8000-00000000fab1";
const OUTPUT_FILE = "/private/tmp/claude-501/-Users-fab/dc5296db-0000-4000-8000-00000000fab1/tasks/bfab1lint.output";

function withQueryClient(node: ReactNode)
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
	return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

function stubFetch(body: unknown)
{
	const fetchMock = vi.fn<typeof fetch>(async () => Promise.resolve(Response.json(body)));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function fetchedUrls(fetchMock: ReturnType<typeof stubFetch>): string[]
{
	return fetchMock.mock.calls.map(([input]) => (input instanceof Request ? input.url : String(input)));
}

const LINT_GROUPS: BackgroundTaskGroups =
{
	running: [
		task(
			{
				id: "bfab1lint",
				description: "Lint the fabricated app",
				command: "pnpm lint",
				summary: "Background command still running",
				outputFile: OUTPUT_FILE,
			},
		),
	],
	finished: [],
};

describe("BackgroundTasksList artifact links", () =>
{
	const ARTIFACT_GROUPS: BackgroundTaskGroups =
	{
		running: [
			task(
				{
					id: "afab1publish",
					kind: "agent",
					description:
						"Publish artifact https://claude.ai/code/artifact/fab10000-1d2f-4a3b-9c8d-7e6f5a4b3c2d now",
					summary: "Published",
				},
			),
			task(
				{
					id: "bfab1publish",
					description:
						"Publish artifact https://claude.ai/code/artifact/fab20000-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
					command: "true",
				},
			),
		],
		finished: [],
	};

	const TEXT_LINK =
		"text-upstream-accent hover:underline underline-offset-[1px] focus-visible:outline-hidden hide-focus-ring focus-visible:shadow-focus rounded-r2";

	function cardOf(id: string)
	{
		const card = document.querySelector(`[data-task-id="${id}"]`);
		const row = card?.querySelector("[data-task-artifact-row]");
		const link = row?.querySelector("a");
		return {
			title: card?.querySelector("[data-background-task] [data-task-title]")?.textContent,
			titleLinks: card?.querySelectorAll("[data-background-task] a").length,
			label: card?.querySelector("[data-background-task]")?.getAttribute("aria-label") ?? null,
			artifactRow:
				row === undefined || row === null
					? null
					:
						{
							className: row.className,
							step: row.getAttribute("style"),
							links: row.querySelectorAll("a").length,
							link:
							{
								text: link?.textContent,
								href: link?.getAttribute("href"),
								target: link?.getAttribute("target"),
								rel: link?.getAttribute("rel"),
								className: link?.className,
							},
						},
		};
	}

	it("keeps a card title plain text and adds upstream's View artifact row for its first link, leaving bash cards plain", () =>
	{
		render(<BackgroundTasksList groups={ARTIFACT_GROUPS} />);

		expect(
			{
				agent: cardOf("afab1publish"),
				bash: cardOf("bfab1publish"),
			},
		).toStrictEqual(
			{
				agent:
				{
					title: "Publish artifact now",
					titleLinks: 0,
					label: null,
					artifactRow:
					{
						className:
							"ps-[calc(var(--task-step,0)*1.25rem+0.75rem)] pe-md flex min-h-5 items-center pb-sm text-footnote",
						step: "--task-step: 1;",
						links: 1,
						link:
						{
							text: "View artifact",
							href: "https://claude.ai/code/artifact/fab10000-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
							target: "_blank",
							rel: "noreferrer",
							className: `shrink-0 ${TEXT_LINK}`,
						},
					},
				},
				bash:
				{
					title: "Publish artifact https://claude.ai/code/artifact/fab20000-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
					titleLinks: 0,
					label: null,
					artifactRow: null,
				},
			},
		);
	});

	it("opening View artifact does not toggle the card", () =>
	{
		render(<BackgroundTasksList groups={ARTIFACT_GROUPS} />);
		const card = opener("Publish artifact now");

		fireEvent.click(
			screen.getByRole(
				"link",
				{
					name: "View artifact",
				},
			),
		);

		expect(card.getAttribute("aria-expanded")).toBe("false");
	});

	it("links the artifact word in an expanded agent card's summary, in upstream's footnote summary div", () =>
	{
		render(
			<BackgroundTasksList
				groups={
				{
					running: [],
					finished: [
						task(
							{
								id: "afab3done",
								kind: "agent",
								status: "completed",
								description: "Build the page",
								summary:
									"Done, see artifact https://claude.ai/code/artifact/fab30000-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
							},
						),
					],
				}}
			/>,
		);
		fireEvent.click(opener("Build the page"));

		const summary = document.querySelector(
			'[data-task-id="afab3done"] div.text-footnote.text-secondary.whitespace-pre-wrap.break-words',
		);
		expect(
			{
				tag: summary?.tagName,
				text: summary?.textContent,
				links: Array.from(summary?.querySelectorAll("a[data-artifact-link]") ?? [], (link) =>
					link.getAttribute("href"),
				),
			},
		).toStrictEqual(
			{
				tag: "DIV",
				text: "Done, see artifact",
				links: ["https://claude.ai/code/artifact/fab30000-1d2f-4a3b-9c8d-7e6f5a4b3c2d"],
			},
		);
	});
});

describe("BackgroundTasksList touch summary", () =>
{
	const SUMMARY_CLASS =
		"hidden truncate pe-p6 pb-p5 ps-[calc(var(--task-step,0)*1.25rem+0.75rem)] text-body text-secondary [@media(pointer:coarse)]:block";

	it("shows a failed or stopped task's summary inline on coarse pointers only, and not for completed tasks", () =>
	{
		const groups: BackgroundTaskGroups =
		{
			running: [],
			finished: [
				task(
					{
						id: "bfab1lint",
						description: "Lint the fabricated app",
						status: "failed",
						summary: "Background command failed with exit code 1",
					},
				),
				task(
					{
						id: "bfab1tail",
						description: "Tail the logs",
						status: "stopped",
						summary: "Stopped by user",
					},
				),
				task(
					{
						id: "bfab1done",
						description: "Build",
						status: "completed",
						summary: "Background command completed",
					},
				),
			],
		};
		render(<BackgroundTasksList groups={groups} />);

		expect(
			[...document.querySelectorAll("[data-background-task-summary]")].map((span) => (
			{
				text: span.textContent,
				className: span.className,
			})),
		).toStrictEqual([
			{
				text: "Background command failed with exit code 1",
				className: SUMMARY_CLASS,
			},
			{
				text: "Stopped by user",
				className: SUMMARY_CLASS,
			},
		]);
	});
});

describe("BackgroundTasksList output file", () =>
{
	// Open rows outlive the pane per session, so collapse this suite's cards between tests.
	afterEach(() =>
	{
		setTaskRowsOpen(SESSION_ID, ["bfab1lint", "afab1review"], false);
	});

	it("fetches a task's output file only once its card expands, and shows it in the Output region", async () =>
	{
		const fetchMock = stubFetch(
			{
				status: "ok",
				output: "\u001b[32m0 problems\u001b[0m\n",
				truncated: false,
			},
		);
		render(withQueryClient(<BackgroundTasksList groups={LINT_GROUPS} sessionId={SESSION_ID} />));

		const beforeExpand = fetchedUrls(fetchMock);
		fireEvent.click(opener("Lint the fabricated app"));
		const region = await screen.findByRole(
			"region",
			{
				name: "Output for Lint the fabricated app",
			},
		);

		expect(
			{
				beforeExpand,
				urls: fetchedUrls(fetchMock),
				text: region.textContent,
			},
		).toStrictEqual(
			{
				beforeExpand: [],
				urls: [`/api/sessions/${SESSION_ID}/task-output?file=${encodeURIComponent(OUTPUT_FILE)}`],
				text: "0 problems\n",
			},
		);
	});

	it("notes when the output was truncated to its tail", async () =>
	{
		stubFetch(
			{
				status: "ok",
				output: "last line\n",
				truncated: true,
			},
		);
		render(withQueryClient(<BackgroundTasksList groups={LINT_GROUPS} sessionId={SESSION_ID} />));

		fireEvent.click(opener("Lint the fabricated app"));
		const loading = screen.getByText("Loading output…").tagName;

		expect([loading, (await screen.findByText("Showing the last 64 KB of output.")).tagName]).toStrictEqual([
			"DIV",
			"DIV",
		]);
	});

	it("says the output is unavailable when the file was cleaned up", async () =>
	{
		stubFetch(
			{
				status: "missing",
			},
		);
		render(withQueryClient(<BackgroundTasksList groups={LINT_GROUPS} sessionId={SESSION_ID} />));

		fireEvent.click(opener("Lint the fabricated app"));

		expect((await screen.findByText("Output unavailable")).tagName).toBe("DIV");
	});

	it("shows an agent task's result and never fetches its output file", () =>
	{
		const fetchMock = stubFetch(
			{
				status: "ok",
				output: '{"type":"user"}',
				truncated: false,
			},
		);
		const groups: BackgroundTaskGroups =
		{
			running: [
				task(
					{
						id: "afab1review",
						kind: "agent",
						description: "Review the fabricated diff",
						summary: 'Agent "Review the fabricated diff" finished',
						output: "The fabricated diff looks good.",
						outputFile: OUTPUT_FILE,
					},
				),
			],
			finished: [],
		};
		render(withQueryClient(<BackgroundTasksList groups={groups} sessionId={SESSION_ID} />));

		fireEvent.click(opener("Review the fabricated diff"));

		expect(
			{
				urls: fetchedUrls(fetchMock),
				text: screen.getByRole(
					"region",
					{
						name: "Output for Review the fabricated diff",
					},
				).textContent,
			},
		).toStrictEqual(
			{
				urls: [],
				text: "The fabricated diff looks good.",
			},
		);
	});
});

describe("BackgroundTasksList focus requests", () =>
{
	let session = 0;
	function nextSession(): string
	{
		session += 1;
		return `5e5510a0-0000-4000-8000-0000000f0c${String(session).padStart(2, "0")}`;
	}

	function stubFrames()
	{
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
		{
			callback(0);
			return 0;
		});
		vi.stubGlobal("cancelAnimationFrame", () => undefined);
		return vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
	}

	function expandedCards()
	{
		return [
			...document.querySelectorAll('button[data-background-task][aria-expanded="true"] [data-task-title]'),
		].map((title) => title.textContent);
	}

	afterEach(() =>
	{
		vi.restoreAllMocks();
	});

	it("opens Finished, expands and scrolls to a task requested before the pane mounts, without moving focus", () =>
	{
		const scroll = stubFrames();
		const sessionId = nextSession();
		requestBackgroundTaskFocus(
			sessionId,
			{
				taskId: "bfab1build",
				finished: true,
			},
		);

		render(<BackgroundTasksList groups={GROUPS} sessionId={sessionId} />);

		expect(
			{
				finished: finishedToggle().getAttribute("aria-expanded"),
				card: opener("Build the fabricated app").getAttribute("aria-expanded"),
				scrollCalls: scroll.mock.calls,
				scrolled: scroll.mock.contexts.map((element) =>
					(element as Element).closest("[data-task-id]")?.getAttribute("data-task-id"),
				),
				active: document.activeElement === document.body,
			},
		).toStrictEqual(
			{
				finished: "true",
				card: "true",
				scrollCalls: [
					[
						{
							block: "start",
						},
					],
				],
				scrolled: ["bfab1build"],
				active: true,
			},
		);
	});

	it("adds a task requested after mount to the open rows, keeping the earlier one open", () =>
	{
		stubFrames();
		const sessionId = nextSession();
		requestBackgroundTaskFocus(
			sessionId,
			{
				taskId: "bfab1build",
				finished: true,
			},
		);
		render(<BackgroundTasksList groups={GROUPS} sessionId={sessionId} />);

		act(() =>
		{
			requestBackgroundTaskFocus(
				sessionId,
				{
					taskId: "bfab1serve",
					finished: false,
				},
			);
		});

		expect(expandedCards()).toStrictEqual(["Serve the fabricated app", "Build the fabricated app"]);
	});

	it("re-opens a Finished section the user collapsed", () =>
	{
		stubFrames();
		const sessionId = nextSession();
		requestBackgroundTaskFocus(
			sessionId,
			{
				taskId: "bfab1build",
				finished: true,
			},
		);
		render(<BackgroundTasksList groups={GROUPS} sessionId={sessionId} />);
		fireEvent.click(finishedToggle());
		const collapsed = finishedToggle().getAttribute("aria-expanded");

		act(() =>
		{
			requestBackgroundTaskFocus(
				sessionId,
				{
					taskId: "bfab1build",
					finished: true,
				},
			);
		});

		expect(
			{
				collapsed,
				reopened: finishedToggle().getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				collapsed: "false",
				reopened: "true",
			},
		);
	});

	it("keeps Finished and the expanded rows across a remount in the same session", () =>
	{
		stubFrames();
		const sessionId = nextSession();
		const first = render(<BackgroundTasksList groups={GROUPS} sessionId={sessionId} />);
		fireEvent.click(finishedToggle());
		fireEvent.click(opener("Build the fabricated app"));
		first.unmount();

		render(<BackgroundTasksList groups={GROUPS} sessionId={sessionId} />);

		expect(
			{
				finished: finishedToggle().getAttribute("aria-expanded"),
				expanded: expandedCards(),
			},
		).toStrictEqual(
			{
				finished: "true",
				expanded: ["Build the fabricated app"],
			},
		);
	});

	it("ignores a request for a task with no row", () =>
	{
		const scroll = stubFrames();
		const sessionId = nextSession();
		render(<BackgroundTasksList groups={GROUPS} sessionId={sessionId} />);

		act(() =>
		{
			requestBackgroundTaskFocus(
				sessionId,
				{
					taskId: "missing",
					finished: false,
				},
			);
		});

		expect(
			{
				scrollCalls: scroll.mock.calls,
				expanded: expandedCards(),
			},
		).toStrictEqual(
			{
				scrollCalls: [],
				expanded: [],
			},
		);
	});
});

describe("BackgroundTasksList per-row Stop", () =>
{
	afterEach(() =>
	{
		resetStoppingTasks();
		resetStoppingLoops();
	});

	function stopButtons()
	{
		return screen.queryAllByRole(
			"button",
			{
				name: "Stop this task",
			},
		);
	}

	it("puts a Stop after each running row's opener, described by the row's title, with its tooltip on the left, and none on finished rows", () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		const stop = vi.fn<(task: BackgroundTask) => void>();
		render(
			<BackgroundTasksList
				groups={GROUPS}
				sessionId="session-stop"
				stop={
				{
					stop,
				}}
			/>,
		);
		fireEvent.click(finishedToggle());
		expect(
			stopButtons().map((button) => (
			{
				slot: button.closest("[data-task-stop]")?.className,
				description: document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent,
				row: button.closest("[data-task-id]")?.getAttribute("data-task-id"),
				busy: button.getAttribute("aria-busy"),
				anatomy: cdsButtonAnatomy(button),
				glyph: button.querySelector<SVGElement>("[data-cds=Icon]")?.style.fontSize,
			})),
		).toStrictEqual([
			{
				slot: "absolute inset-y-0 end-0 flex w-10 items-center justify-end pe-3",
				description: "Serve the fabricated app",
				row: "bfab1serve",
				busy: null,
				anatomy: restingCdsButton("secondary", "", "xs", undefined, true),
				glyph: iconFontSize(16),
			},
			{
				// The agent row's opener is not a button, so upstream sets no data-task-stop on its slot.
				slot: undefined,
				description: "Review the fabricated diff",
				row: "afab1review",
				busy: null,
				anatomy: restingCdsButton("secondary", "", "xs", undefined, true),
				glyph: iconFontSize(16),
			},
		]);
		fireEvent.pointerEnter(stopButtons()[0]!);
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});
		expect(
			[...document.querySelectorAll('[role="tooltip"]')].map((tip) => [
				tip.textContent,
				tip.getAttribute("data-side"),
			]),
		).toStrictEqual([["Stop this task", "left"]]);
	});

	it("asks Claude once to cancel a loop, holds its row at Stop requested…, and announces when it goes", async () =>
	{
		const loop: SessionLoop =
		{
			id: "abc123",
			cron: "*/5 * * * *",
			humanSchedule: "Every 5 minutes",
			recurring: true,
			prompt: "Poll the fabricated queue",
			nextRunAt: Date.now() + 252_000,
		};
		const once: SessionLoop =
		{
			...loop,
			id: "def456",
			recurring: false,
			prompt: "Check the fabricated deploy",
			nextRunAt: Date.now() + 3_600_000,
		};
		const send = vi.fn<(sessionId: string, prompt: string, options: SendHerdrPromptOptions) => Promise<void>>(
			async () => Promise.resolve(),
		);
		const toast = vi.fn<(options: ToastOptions) => void>();
		function Pane({loops}: {loops: readonly SessionLoop[]})
		{
			const loopStop = useLoopStop(
				{
					sessionId: "session-stop",
					enabled: true,
					loops,
					toast,
					send,
				},
			);
			return (
				<BackgroundTasksList
					groups={
					{
						running: [],
						finished: [],
					}}
					loops={loops}
					sessionId="session-stop"
					loopStop={loopStop}
				/>
			);
		}
		const {container, rerender} = render(<Pane loops={[loop, once]} />);
		const announced = () => container.querySelector("[role=status]")?.textContent;
		const row = screen.getByRole(
			"group",
			{
				name: "Loop: Poll the fabricated queue",
			},
		);
		const button = row.querySelector("button");
		const labels = () => screen.getAllByRole("button").map((each) => each.getAttribute("aria-label"));
		const idle = labels();
		button?.focus();
		await act(async () =>
		{
			button?.click();
			await Promise.resolve();
		});
		button?.click();
		const requested =
		{
			labels: labels(),
			busy: button?.getAttribute("aria-busy"),
			status: row.querySelector("[role=status]")?.textContent,
			shown: row.querySelector("[aria-hidden=true]")?.textContent,
			focused: document.activeElement === row,
			announced: announced(),
		};
		rerender(<Pane loops={[once]} />);
		const loopGone = announced();
		await act(async () =>
		{
			screen
				.getByRole(
					"button",
					{
						name: "Stop this scheduled prompt",
					},
				)
				.click();
			await Promise.resolve();
		});
		rerender(<Pane loops={[]} />);

		expect(
			{
				idle,
				requested,
				loopGone,
				onceGone: announced(),
				sent: send.mock.calls,
				toasts: toast.mock.calls,
			},
		).toStrictEqual(
			{
				idle: ["Stop this loop", "Stop this scheduled prompt"],
				requested:
				{
					labels: ["Stop requested. Claude will cancel it.", "Stop this scheduled prompt"],
					busy: "true",
					status: "Stop requested…",
					shown: "Stop requested…",
					focused: true,
					announced: "",
				},
				loopGone: "Loop stopped",
				onceGone: "Scheduled prompt stopped",
				sent: [
					[
						"session-stop",
						"Cancel the recurring loop with job ID `abc123` by calling CronDelete, then confirm.",
						{
							midTurn: true,
						},
					],
					[
						"session-stop",
						"Cancel the recurring loop with job ID `def456` by calling CronDelete, then confirm.",
						{
							midTurn: true,
						},
					],
				],
				toasts: [],
			},
		);
	});

	it("clears the Stop with pe-9.5 on a running row's opener, and not on a finished one", () =>
	{
		render(
			<BackgroundTasksList
				groups={GROUPS}
				sessionId="session-stop"
				stop={
				{
					stop: vi.fn<(task: BackgroundTask) => void>(),
				}}
			/>,
		);
		fireEvent.click(finishedToggle());
		expect(
			[...document.querySelectorAll("[data-task-id] [data-background-task]")].map((opener) =>
				opener.className.split(" ").includes("pe-9.5"),
			),
		).toStrictEqual([true, true, false]);
	});

	it("draws no Stop when the session can't take writes", () =>
	{
		render(<BackgroundTasksList groups={GROUPS} sessionId="session-stop" stop={null} />);
		expect(stopButtons()).toStrictEqual([]);
	});

	it("stops once on a press, ignores a double-click's second press, and leaves the row closed", () =>
	{
		const stop = vi.fn<(task: BackgroundTask) => void>();
		render(
			<BackgroundTasksList
				groups={GROUPS}
				sessionId="session-stop"
				stop={
				{
					stop,
				}}
			/>,
		);
		const [first] = stopButtons();
		if (first === undefined) throw new Error("no Stop");
		fireEvent.click(
			first,
			{
				detail: 1,
			},
		);
		fireEvent.click(
			first,
			{
				detail: 2,
			},
		);
		expect(
			{
				stopped: stop.mock.calls.map(([stopped]) => stopped.id),
				expanded: document
					.querySelector("[data-task-id='bfab1serve'] [data-background-task]")
					?.getAttribute("aria-expanded"),
			},
		).toStrictEqual(
			{
				stopped: ["bfab1serve"],
				expanded: "false",
			},
		);
	});

	it("shows a stopping task busy, with Stopping… in its status column", () =>
	{
		const control = renderHook(() =>
			useBackgroundTaskStop(
				{
					sessionId: "session-stop",
					enabled: true,
					running: GROUPS.running,
					toast: () =>
					{
					},
					stop: async () => new Promise<void>(() => {}),
				},
			),
		);
		render(<BackgroundTasksList groups={GROUPS} sessionId="session-stop" stop={control.result.current} />);
		act(() =>
		{
			stopButtons()[0]?.click();
		});
		const row = document.querySelector("[data-task-id='bfab1serve']");
		expect(
			{
				busy: row?.querySelector("[data-task-stop] button")?.getAttribute("aria-busy"),
				status: row?.querySelector("[data-background-task] > span:last-child")?.textContent,
			},
		).toStrictEqual(
			{
				busy: "true",
				status: "Stopping…",
			},
		);
	});
});
