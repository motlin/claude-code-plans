// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import type {useNavigate} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, renderHook} from "@testing-library/react";
import {type ComponentProps} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {NextActionChips} from "../src/components/next-action-chips";
import {ToastContext, type ToastOptions} from "../src/components/toast-context";
import {PaneHostContext, type PaneHostApi} from "../src/components/panes/pane-host-context";
import {SessionNextActions} from "../src/components/session-next-actions";
import {TurnPlanBoxCard} from "../src/components/turn-plan-box";
import {customizeMcpServersQueryOptions, type McpServerSummary} from "../src/lib/api/customize";
import {toConnectorSlug} from "../src/lib/customize/mcp-tool-permissions";
import {sessionFolderStatusQueryOptions} from "../src/lib/api/home-folder-status";
import {sessionMcpStatusQueryOptions} from "../src/lib/api/sessions";
import {prefillEmptyVerdict, registerComposer} from "../src/lib/context-attach";
import {clearStreakMemory, type FlintChip} from "../src/lib/flint-rules";
import {clearNextStepDismissals} from "../src/lib/next-step-dismissal";
import {PLAN_EXIT_HOLD_MS, usePlanExitHold} from "../src/lib/plan-exit-hold";
import type {PlanTodo} from "../src/lib/session-plan-model";
import {processTranscript} from "../src/lib/transcript";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

const navigate = vi.hoisted(() => vi.fn<ReturnType<typeof useNavigate>>());
vi.mock("@tanstack/react-router", async (importOriginal) => (
{
	...(await importOriginal<typeof import("@tanstack/react-router")>()),
	useNavigate: () => navigate,
}));

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	clearStreakMemory();
	clearNextStepDismissals();
	document.documentElement.removeAttribute("data-reduce-motion");
});

const TODOS: PlanTodo[] = [
	{
		content: "Read the config",
		status: "completed",
	},
	{
		content: "Fix the loader",
		status: "in_progress",
	},
	{
		content: "Run the tests",
		status: "pending",
	},
];

function steps(count: number, active: number): PlanTodo[]
{
	return Array.from(
		{
			length: count,
		},
		(_, index) => (
		{
			content: `Step ${index + 1}`,
			status: index < active ? "completed" : index === active ? "in_progress" : "pending",
		}),
	);
}

const openPane = vi.fn<(kind: string) => void>();
const HOST =
{
	openPane,
} as unknown as PaneHostApi;

const BASE =
{
	sessionId: "s1",
	todos: TODOS,
	closing: false,
	stale: false,
	working: true,
	parked: false,
	agentsRunning: 0,
} as const;

describe("TurnPlanBoxCard (upstream EpitaxyTurnBox UF → zF + KF)", () =>
{
	it("draws the card shell, the plan body and the muted-done checklist with a spinning active item", () =>
	{
		const {container} = render(<TurnPlanBoxCard {...BASE} />);
		const shell = container.firstElementChild;
		const wrapper = shell?.firstElementChild;
		const body = wrapper?.firstElementChild?.firstElementChild;
		const items = [...container.querySelectorAll("li")];
		expect(
			{
				shell: shell?.className,
				wrapper: wrapper?.className,
				inner: wrapper?.firstElementChild?.className,
				body: body?.className,
				group: body?.firstElementChild?.className,
				list: [container.querySelector("ul")?.getAttribute("role"), container.querySelector("ul")?.className],
				items: items.map((item) => item.className),
				marks: items.map((item) => item.firstElementChild?.className),
				doneGlyph: items[0]?.querySelector("svg") !== null,
				spinner: [
					items[1]?.querySelector("[data-spinner]")?.className,
					items[1]?.querySelector<HTMLElement>("[data-spinner]")?.style.width,
				],
				dotGrid: container.querySelectorAll(".running-spinner").length,
				pendingGlyph: items[2]?.querySelector("svg")?.getAttribute("class")?.includes("text-secondary"),
				text: items.map((item) => item.textContent),
				content: items[0]?.lastElementChild?.className,
			},
		).toStrictEqual(
			{
				shell: "mt-[var(--chat-turn-gap,15px)] epitaxy-root motion-safe:animate-fade-in text-body text-primary break-words overflow-x-clip rounded-card shadow-[inset_0_0_0_1px_var(--card-outline)] [&:not(:has(li:not([hidden]_li),button:not([hidden]_button):not([data-turn-dismiss]_button),p:not([hidden]_p)))]:hidden",
				wrapper:
					" [&:has(+[data-turn-next]_button:not([hidden]_button):not([data-turn-dismiss]_button))]:hidden [&:has(+[data-turn-next]_p:not([hidden]_p))]:hidden",
				inner: "min-h-0 min-w-0",
				body: "flex flex-col gap-md px-3 py-4",
				group: "flex flex-col gap-xs",
				list: ["list", "m-0 list-none p-0 flex flex-col text-body select-text gap-xs"],
				items: [
					"flex items-start gap-2 text-secondary [--code-chip-ink:currentColor]",
					"flex items-start gap-2 text-primary",
					"flex items-start gap-2 text-secondary [--code-chip-ink:currentColor]",
				],
				marks: [
					"epitaxy-markdown-first-line shrink-0 w-[calc(1rem*var(--cds-rem-scale,1))] flex items-center justify-center text-secondary",
					"epitaxy-markdown-first-line shrink-0 w-[calc(1rem*var(--cds-rem-scale,1))] flex items-center justify-center text-primary",
					"epitaxy-markdown-first-line shrink-0 w-[calc(1rem*var(--cds-rem-scale,1))] flex items-center justify-center",
				],
				doneGlyph: true,
				spinner: [
					"relative inline-block shrink-0 align-middle text-primary motion-safe:[&>span:last-child]:animate-[spin_1.6s_linear_infinite]",
					"0.75rem",
				],
				dotGrid: 0,
				pendingGlyph: true,
				text: ["doneRead the config", "in progressFix the loader", "not doneRun the tests"],
				content: "epitaxy-step-words min-w-0 flex-1",
			},
		);
	});
	it("draws every in-progress step in primary ink, else only the first pending one", () =>
	{
		const drawn = (statuses: string[]) =>
		{
			const todos = statuses.map((status, index) => (
			{
				content: `Step ${index + 1}`,
				status,
			}));
			const {container, unmount} = render(<TurnPlanBoxCard {...BASE} todos={todos} />);
			const result =
			{
				rows: [...container.querySelectorAll("li")].map((item) => item.className),
				spinners: container.querySelectorAll("[data-spinner]").length,
			};
			unmount();
			return result;
		};
		const active = "flex items-start gap-2 text-primary";
		const muted = "flex items-start gap-2 text-secondary [--code-chip-ink:currentColor]";
		expect(
			{
				twoInProgress: drawn(["completed", "in_progress", "in_progress", "pending"]),
				noneInProgress: drawn(["completed", "pending", "pending"]),
			},
		).toStrictEqual(
			{
				twoInProgress:
				{
					rows: [muted, active, active, muted],
					spinners: 2,
				},
				noneInProgress:
				{
					rows: [muted, active, muted],
					spinners: 0,
				},
			},
		);
	});
	it("says the plan is from before the last message and stops spinning when stale", () =>
	{
		const {container} = render(<TurnPlanBoxCard {...BASE} stale="prompt" />);
		const caption = container.querySelector("p");
		expect(
			{
				caption: [caption?.textContent, caption?.className],
				spinners: container.querySelectorAll("[data-spinner]").length,
			},
		).toStrictEqual(
			{
				caption: ["Plan from before your last message", "text-caption text-secondary select-text"],
				spinners: 0,
			},
		);
	});
	it("windows a long plan with earlier-steps and more-to-go captions", () =>
	{
		const {container} = render(<TurnPlanBoxCard {...BASE} todos={steps(16, 4)} />);
		expect(
			{
				captions: [...container.querySelectorAll("p")].map((p) => [p.textContent, p.className]),
				items: container.querySelectorAll("li").length,
			},
		).toStrictEqual(
			{
				captions: [
					["3 earlier steps", "ps-6 text-caption text-secondary"],
					["1 more to go", "ps-6 text-caption text-secondary"],
				],
				items: 12,
			},
		);
	});
	it("stops the spinner while parked (compacting)", () =>
	{
		const {container} = render(<TurnPlanBoxCard {...BASE} parked />);
		expect(container.querySelectorAll("[data-spinner]").length).toBe(0);
	});
	it("offers the running tasks on the active item once the turn ends with agents running", () =>
	{
		const {container} = render(
			<PaneHostContext.Provider value={HOST}>
				<TurnPlanBoxCard {...BASE} working={false} agentsRunning={2} />
			</PaneHostContext.Provider>,
		);
		const button = container.querySelector("button");
		act(() =>
		{
			if (button !== null) fireEvent.click(button);
		});
		expect(
			{
				button: button === null ? null : cdsButtonAnatomy(button),
				inActiveItem: button?.closest("li") === container.querySelectorAll("li")[1],
				opened: openPane.mock.calls,
			},
		).toStrictEqual(
			{
				button: restingCdsButton("ghost", "2 running tasks", "xs", "mt-0.5 max-w-full text-secondary"),
				inActiveItem: true,
				opened: [["background-tasks"]],
			},
		);
	});
	it("holds a closing plan inert in upstream's exit wrapper", () =>
	{
		const {container} = render(<TurnPlanBoxCard {...BASE} closing />);
		const shell = container.firstElementChild;
		const wrapper = shell?.firstElementChild;
		expect([
			shell?.classList.contains("overflow-clip"),
			shell?.classList.contains("overflow-x-clip"),
			wrapper?.hasAttribute("inert"),
			wrapper?.className.startsWith("epitaxy-plan-exit grid grid-rows-[1fr] overflow-clip "),
		]).toStrictEqual([true, false, true, true]);
	});
});

const FOLDER = "/fabricated/repo";

/** One settled turn: a prompt, an edit, and `command` when the turn ran one. */
function turnRecords(command?: string, prompt = "Fabricated request")
{
	const tools = [
		{
			id: "edit-1",
			name: "Edit",
			input:
			{
				file_path: `${FOLDER}/a.ts`,
				old_string: "old",
				new_string: "new",
			},
		},
		...(command === undefined
			? []
			: [
					{
						id: "bash-1",
						name: "Bash",
						input:
						{
							command,
						},
					},
				]),
	];
	return [
		{
			type: "user",
			uuid: "prompt-1",
			message:
			{
				role: "user",
				content: prompt,
			},
		},
		...tools.flatMap((tool) => [
			{
				type: "assistant",
				uuid: `call-${tool.id}`,
				message:
				{
					role: "assistant",
					content: [
						{
							type: "tool_use",
							...tool,
						},
					],
				},
			},
			{
				type: "user",
				uuid: `result-${tool.id}`,
				message:
				{
					role: "user",
					content: [
						{
							type: "tool_result",
							tool_use_id: tool.id,
							content: "ok",
						},
					],
				},
			},
		]),
	];
}

type NextActionsProps = ComponentProps<typeof SessionNextActions>;

const FAILING_PR: NextActionsProps["session"] =
{
	projectName: "fabricated",
	projectPath: FOLDER,
	cwd: FOLDER,
	gitBranch: "feat/fabricated",
	prStatus:
	{
		number: 7,
		state: "open",
		url: "https://github.com/fabricated/repo/pull/7",
		checks:
		{
			passed: 1,
			failed: 1,
			pending: 0,
		},
	},
};

const NO_PR: NextActionsProps["session"] =
{
	projectName: "fabricated",
	projectPath: FOLDER,
	cwd: FOLDER,
	gitBranch: "feat/fabricated",
	ghStatus: "ok",
};

function brokenServer(name: string): McpServerSummary
{
	return {
		id: `user:${name}`,
		name,
		scope: "user",
		transport: "stdio",
		urlOrCommand: "npx fabricated",
		enabled: true,
		envKeys: [],
		headerKeys: [],
		needsAuth: true,
		offIn: [],
	};
}

function renderNextActions({
	command,
	prompt,
	servers = [],
	failedServers = [],
	uncommittedFiles = 1,
	notices = [],
	toast = vi.fn<(options: ToastOptions) => void>(),
	...props
}: Partial<Omit<NextActionsProps, "lines" | "toolResultMap">> &
{
	command?: string;
	prompt?: string;
	servers?: McpServerSummary[];
	/** The names of the servers the session failed to connect. */
	failedServers?: string[];
	/** What the CLI answered to a command typed after the turn. */
	notices?: string[];
	toast?: (options: ToastOptions) => void;
	uncommittedFiles?: number;
})
{
	const {lines, toolResultMap} = processTranscript(
		[
			...turnRecords(command, prompt),
			...notices.map((content, index) => (
			{
				type: "system",
				subtype: "informational",
				level: "warning",
				uuid: `notice-${index}`,
				content,
			})),
		],
		0,
	);
	const client = new QueryClient();
	client.setQueryData(
		sessionFolderStatusQueryOptions(FOLDER, turnRecords(command).length - 1).queryKey,
		{
			exists: true,
			isGitRepo: true,
			headBranch: "main",
			defaultBranch: "main",
			uncommittedFiles,
			hasRemote: true,
		},
	);
	client.setQueryData(customizeMcpServersQueryOptions.queryKey, servers);
	client.setQueryData(
		sessionMcpStatusQueryOptions("s1", true).queryKey,
		{
			failed: failedServers.map((name) => (
			{
				name,
			})),
		},
	);
	const isResponding = props.isResponding ?? false;
	return render(
		<QueryClientProvider client={client}>
			<ToastContext.Provider value={toast}>
				<TurnPlanBoxCard
					{...BASE}
					todos={null}
					isResponding={isResponding}
					nextStep={
						<SessionNextActions
							sessionId="s1"
							session={FAILING_PR}
							lines={lines}
							toolResultMap={toolResultMap}
							slashCommands={[]}
							lastActivityMs={null}
							archiveHeldBack={false}
							onArchive={vi.fn<() => void>()}
							onNewSession={vi.fn<() => void>()}
							onSend={vi.fn<(text: string) => void>()}
							{...props}
							isResponding={isResponding}
						/>
					}
				/>
			</ToastContext.Provider>
		</QueryClientProvider>,
	);
}

const GROUP = "[role=group][aria-label='Suggested next actions']";

/** A message box registered as the session's composer; a submit empties it. */
function fakeComposer()
{
	const box = document.body.appendChild(document.createElement("textarea"));
	const submitted: string[] = [];
	const unregister = registerComposer(
		"s1",
		{
			insertText: vi.fn<(text: string) => void>(),
			focus: () =>
			{
				box.focus();
			},
			submit: () =>
			{
				submitted.push(box.value);
				box.value = "";
			},
			prefillEmpty: (text) =>
			{
				const verdict = prefillEmptyVerdict(
					box.value,
					text,
					undefined,
					{
						bashMode: false,
						sending: false,
					},
				);
				if (verdict === "has_draft") return "has_draft";
				box.value = text;
				box.focus();
				return "inserted";
			},
		},
	);
	return {
		box,
		submitted,
		unregister: () =>
		{
			unregister();
			box.remove();
		},
	};
}

function drawnButtons(container: HTMLElement): HTMLButtonElement[]
{
	return [...container.querySelectorAll<HTMLButtonElement>(`${GROUP} > div:first-child button`)];
}

function drawnLabels(container: HTMLElement): (string | null | undefined)[]
{
	return drawnButtons(container).map((button) => button.querySelector(".truncate")?.textContent);
}

describe("Suggested next actions (upstream ccc416cfd Fe in MF's [data-turn-next])", () =>
{
	it("draws the fired rules in rule order under the closing message, all secondary with no \u2318\u21a9 hint", () =>
	{
		const onSend = vi.fn<(text: string) => void>();
		const {container} = renderNextActions(
			{
				onSend,
			},
		);
		const next = container.querySelector("[data-turn-next]");
		const group = container.querySelector(GROUP);
		const buttons = drawnButtons(container);
		const commit = buttons.at(1);
		if (commit !== undefined) fireEvent.click(commit);
		expect(
			{
				planItems: container.querySelectorAll("li").length,
				next: [next?.className, next?.hasAttribute("hidden")],
				group: group?.className,
				row: group?.firstElementChild?.className,
				copy: [
					group?.lastElementChild?.className,
					group?.lastElementChild?.getAttribute("aria-hidden"),
					group?.lastElementChild?.hasAttribute("inert"),
				],
				chips: buttons.map((button) => [
					button.querySelector(".truncate")?.textContent,
					button.getAttribute("aria-keyshortcuts"),
					button.querySelector("[data-cds-part=paint]")?.classList.contains("bg-fill-primary"),
				]),
				sent: onSend.mock.calls,
			},
		).toStrictEqual(
			{
				planItems: 0,
				next: [
					"p-4 [&:not(:has(button:not([hidden]_button):not([data-turn-dismiss]_button),p:not([hidden]_p)))]:hidden motion-safe:animate-step-in",
					false,
				],
				group: "flex min-w-0 relative w-full",
				row: "-mx-1.5 flex min-w-0 flex-1 items-center overflow-x-clip px-1.5 flex-nowrap gap-sm",
				copy: ["pointer-events-none invisible absolute inset-0 overflow-clip", "true", true],
				chips: [
					["Fix CI", null, false],
					["Commit changes", null, false],
				],
				sent: [["Commit the working tree changes with a sensible message."]],
			},
		);
	});
	it("offers Fix merge conflicts or Merge it by whether the approved, green PR conflicts and is on GitHub", () =>
	{
		const pressFirst = (
			pr: Pick<NonNullable<NextActionsProps["session"]["prStatus"]>, "url" | "conflicting">,
			remote: Pick<NextActionsProps["session"], "githubRemote"> = {},
		) =>
		{
			const onSend = vi.fn<(text: string) => void>();
			const {container, unmount} = renderNextActions(
				{
					session:
					{
						...FAILING_PR,
						...remote,
						prStatus:
						{
							number: 7,
							state: "open",
							checks:
							{
								passed: 2,
								failed: 0,
								pending: 0,
							},
							review: "APPROVED",
							...pr,
						},
					},
					uncommittedFiles: 0,
					onSend,
				},
			);
			const labels = drawnLabels(container);
			const first = drawnButtons(container).at(0);
			if (first !== undefined) fireEvent.click(first);
			unmount();
			clearStreakMemory();
			return {
				labels,
				sent: onSend.mock.calls,
			};
		};
		const url = "https://github.com/fabricated/repo/pull/7";
		const onGitHub =
		{
			githubRemote: true,
		};
		expect(
			{
				conflicting: pressFirst(
					{
						url,
						conflicting: true,
					},
				),
				mergeable: pressFirst(
					{
						url,
						conflicting: false,
					},
				),
				conflictUnknown: pressFirst(
					{
						url,
					},
				),
				branchOnlyGitHubRemote: pressFirst(
					{
						conflicting: false,
					},
					onGitHub,
				),
				branchOnlyNoGitHubRemote: pressFirst(
					{
						conflicting: false,
					},
				),
				otherHostGitHubRemote: pressFirst(
					{
						url: "https://git.fabricated.example/fabricated/repo/pull/7",
						conflicting: false,
					},
					onGitHub,
				),
			},
		).toStrictEqual(
			{
				conflicting:
				{
					labels: ["Fix merge conflicts"],
					sent: [
						[
							"PR #7 (https://github.com/fabricated/repo/pull/7) has merge conflicts with its base branch. Merge the base branch in, resolve the conflicts, and push.",
						],
					],
				},
				mergeable:
				{
					labels: ["Merge it"],
					sent: [["The PR is approved and green. Merge it."]],
				},
				conflictUnknown:
				{
					labels: [],
					sent: [],
				},
				branchOnlyGitHubRemote:
				{
					labels: ["Merge it"],
					sent: [["The PR is approved and green. Merge it."]],
				},
				branchOnlyNoGitHubRemote:
				{
					labels: [],
					sent: [],
				},
				otherHostGitHubRemote:
				{
					labels: [],
					sent: [],
				},
			},
		);
	});
	it("offers Create PR and Verify by what the last turn did", () =>
	{
		const labels = (command: string | undefined, uncommittedFiles: number) =>
		{
			const {container, unmount} = renderNextActions(
				{
					session: NO_PR,
					uncommittedFiles,
					...(command === undefined
						? {}
						:
							{
								command,
							}),
				},
			);
			const drawn = drawnLabels(container);
			unmount();
			clearStreakMemory();
			return drawn;
		};
		expect(
			{
				edited: labels(undefined, 1),
				verified: labels("cd app && CI=1 pnpm exec vitest run", 1),
				committed: labels("git -C . commit -m 'Fabricated'", 0),
				looked: labels("grep 'git commit' notes.md", 1),
			},
		).toStrictEqual(
			{
				edited: ["Create PR", "Commit changes", "Verify the changes"],
				verified: ["Create PR", "Commit changes"],
				committed: ["Create PR", "Verify the changes"],
				looked: ["Create PR", "Commit changes", "Verify the changes"],
			},
		);
	});
	it("loads a \u2318-clicked chip's prompt into an empty box and refuses over a draft, which a plain click ignores", () =>
	{
		const onSend = vi.fn<(text: string) => void>();
		const toast = vi.fn<(options: ToastOptions) => void>();
		const {box, unregister} = fakeComposer();
		const {container} = renderNextActions(
			{
				onSend,
				toast,
			},
		);
		const press = (init?: MouseEventInit) =>
		{
			box.blur();
			const commit = drawnButtons(container).find((button) => button.textContent === "Commit changes");
			if (commit !== undefined) fireEvent.click(commit, init);
			return {
				draft: box.value,
				focused: document.activeElement === box,
				sent: onSend.mock.calls.length,
			};
		};
		const loaded = press(
			{
				metaKey: true,
			},
		);
		box.value = "Fabricated draft";
		const refused = press(
			{
				ctrlKey: true,
			},
		);
		const sent = press();
		unregister();
		const PROMPT = "Commit the working tree changes with a sensible message.";
		expect(
			{
				loaded,
				refused,
				sent,
				prompts: onSend.mock.calls,
				toasts: toast.mock.calls.map(([{signal, ...options}]) => [options, signal?.aborted]),
			},
		).toStrictEqual(
			{
				loaded:
				{
					draft: PROMPT,
					focused: true,
					sent: 0,
				},
				refused:
				{
					draft: "Fabricated draft",
					focused: false,
					sent: 0,
				},
				sent:
				{
					draft: "Fabricated draft",
					focused: true,
					sent: 1,
				},
				prompts: [[PROMPT]],
				toasts: [
					[
						{
							kind: "warning",
							uniqueKey: "flint-prefill-blocked",
							durationMs: null,
							message:
								"Send or clear your draft first, then hold \u2318 or Ctrl and click the chip to load its prompt.",
						},
						true,
					],
				],
			},
		);
	});
	it("runs a mistyped command's correction once, unless the box holds a draft or the command had arguments, and its X hides the row until the next command", async () =>
	{
		const toast = vi.fn<(options: ToastOptions) => void>();
		const {box, submitted, unregister} = fakeComposer();
		box.value = "Fabricated draft";
		const slashCommands: NextActionsProps["slashCommands"] = [
			{
				name: "compact",
				description: "Fabricated",
				source: "builtin",
			},
		];
		const {container, unmount} = renderNextActions(
			{
				notices: ["Unknown command: /compcat"],
				slashCommands,
				toast,
			},
		);
		const explainer = (root: HTMLElement) => root.querySelector("[data-turn-next] p")?.textContent;
		const before = [explainer(container), ...drawnLabels(container)];
		const run = () =>
		{
			const chip = drawnButtons(container).at(0);
			if (chip !== undefined) fireEvent.click(chip);
			return submitted.length;
		};
		const refused = run();
		box.value = "";
		const sent = run();
		const pressed = drawnLabels(container);
		await act(async () =>
		{
			await new Promise(requestAnimationFrame);
		});
		const after = [explainer(container), ...drawnLabels(container)];
		const xAfter = container.querySelector("[data-turn-dismiss]");
		unmount();
		const mistyped = (...notices: string[]) =>
			renderNextActions(
				{
					notices,
					slashCommands,
				},
			);
		const typedWithArguments = mistyped("Unknown command: /compcat", "Args from unknown skill: now");
		const withArguments = [explainer(typedWithArguments.container), ...drawnLabels(typedWithArguments.container)];
		typedWithArguments.unmount();
		const dismissible = mistyped("Unknown command: /compcat");
		const row = dismissible.container.querySelector("[data-turn-dismiss]")?.parentElement;
		const x = row?.querySelector("button");
		const drawnX =
		{
			row: row?.className,
			sentence: row?.firstElementChild?.className,
			slot: row?.lastElementChild?.className,
			label: x?.getAttribute("aria-label"),
			button: x && cdsButtonAnatomy(x),
		};
		box.value = "Fabricated draft";
		box.blur();
		if (x) fireEvent.click(x);
		const dismissed =
		{
			next: dismissible.container.querySelector("[data-turn-next]")?.innerHTML,
			focused: document.activeElement === box,
			draft: box.value,
			sent: submitted.length,
		};
		dismissible.unmount();
		const reopened = mistyped("Unknown command: /compcat");
		const stillDismissed = [explainer(reopened.container), ...drawnLabels(reopened.container)];
		reopened.unmount();
		const again = mistyped("Unknown command: /compcat", "Unknown command: /compcat");
		const nextCommand = [explainer(again.container), ...drawnLabels(again.container)];
		again.unmount();
		unregister();
		expect(
			{
				before,
				refused,
				sent,
				submitted,
				toasts: toast.mock.calls.map(([{message}]) => message),
				pressed,
				after,
				xAfter,
				drawnX,
				dismissed,
				stillDismissed,
				nextCommand,
				withArguments,
			},
		).toStrictEqual(
			{
				before: [
					"Your last message isn\u2019t a command here, but it\u2019s close to one.",
					"Run /compact",
					"Fix CI",
					"Commit changes",
				],
				refused: 0,
				sent: 1,
				submitted: ["/compact "],
				toasts: [
					"The chip won\u2019t replace what\u2019s in the message box. Clear it, then click the chip again.",
				],
				pressed: ["Run /compact", "Fix CI", "Commit changes"],
				after: [undefined, "Fix CI", "Commit changes"],
				xAfter: null,
				drawnX:
				{
					row: "flex min-w-0 items-start gap-sm",
					sentence: "min-w-0 flex-1",
					slot: "flex h-[1lh] shrink-0 items-center",
					label: "Dismiss",
					button: restingCdsButton(
						"ghost",
						"",
						"default",
						"text-muted-as-secondary hover:text-primary me-outset [--cds-outset-x:calc((var(--cds-h-control)_-_1rem*var(--cds-rem-scale,1))/2)] [--upstream-radius:0.4375rem]",
						true,
					),
				},
				dismissed:
				{
					next: "",
					focused: true,
					draft: "Fabricated draft",
					sent: 1,
				},
				stillDismissed: [undefined],
				nextCommand: [
					"Your last message isn\u2019t a command here, but it\u2019s close to one.",
					"Run /compact",
					"Fix CI",
					"Commit changes",
				],
				withArguments: [undefined, "Fix CI", "Commit changes"],
			},
		);
	});
	it("offers Archive session and New session when the person comes back to a shipped session after an hour", () =>
	{
		vi.useFakeTimers();
		const MINUTE = 60_000;
		const onArchive = vi.fn<() => void>();
		const onNewSession = vi.fn<() => void>();
		const shipped: Parameters<typeof renderNextActions>[0] =
		{
			session:
			{
				...NO_PR,
				prStatus:
				{
					number: 7,
					state: "merged",
					url: "https://github.com/fabricated/repo/pull/7",
				},
			},
			uncommittedFiles: 0,
			lastActivityMs: Date.now(),
			onArchive,
			onNewSession,
		};
		const comeBackAfter = (minutes: number) =>
		{
			act(() =>
			{
				window.dispatchEvent(new Event("blur"));
				vi.advanceTimersByTime(minutes * MINUTE);
				window.dispatchEvent(new Event("focus"));
			});
		};
		const {container, unmount} = renderNextActions(shipped);
		comeBackAfter(58);
		const early = drawnLabels(container);
		comeBackAfter(4);
		const glancedAway = drawnLabels(container);
		comeBackAfter(5);
		const back = drawnLabels(container);
		for (const button of drawnButtons(container)) fireEvent.click(button);
		unmount();
		const held = renderNextActions(
			{
				...shipped,
				archiveHeldBack: true,
			},
		).container;
		expect(
			{
				early,
				glancedAway,
				back,
				runs: [onArchive.mock.calls, onNewSession.mock.calls],
				held: drawnLabels(held),
			},
		).toStrictEqual(
			{
				early: [],
				glancedAway: [],
				back: ["Archive session", "New session"],
				runs: [[[]], [[]]],
				held: [],
			},
		);
	});
	it("offers to reconnect the broken connectors the last turn named, opening the first one's page", () =>
	{
		const onSend = vi.fn<(text: string) => void>();
		const {box, submitted, unregister} = fakeComposer();
		box.value = "Fabricated draft";
		const imcp =
		{
			...brokenServer("imcp"),
			needsAuth: false,
		};
		const servers = [imcp, brokenServer("test-mail")];
		const draw = (props: Parameters<typeof renderNextActions>[0]) =>
		{
			const {container, unmount} = renderNextActions(
				{
					session: NO_PR,
					servers,
					failedServers: ["imcp"],
					onSend,
					...props,
				},
			);
			const explainer = container.querySelector("[data-turn-next] p");
			const chip = drawnButtons(container).find((button) => button.textContent.startsWith("Reconnect"));
			const drawn =
			{
				labels: drawnLabels(container),
				explainer: explainer && [explainer.textContent, explainer.getAttribute("dir"), explainer.className],
				long: chip?.className.endsWith(" min-w-24 max-w-max shrink-0 grow basis-24"),
				short: chip?.className.endsWith(" min-w-0 !shrink"),
			};
			navigate.mockClear();
			if (chip !== undefined)
			{
				fireEvent.click(chip);
				fireEvent.click(
					chip,
					{
						metaKey: true,
					},
				);
			}
			unmount();
			return {
				...drawn,
				opened: navigate.mock.calls.map(([options]) => options),
			};
		};
		const imcpPage =
		{
			to: "/customize/connectors/id/$serverId",
			params:
			{
				serverId: toConnectorSlug("user:imcp"),
			},
		};
		const explained = [
			"A connector this session uses needs to reconnect.",
			"auto",
			"text-body text-primary select-text break-words",
		];
		expect(
			{
				one: draw(
					{
						prompt: "is imcp ok?",
					},
				),
				two: draw(
					{
						prompt: "are imcp and test-mail ok?",
					},
				),
				afterFixCi: draw(
					{
						prompt: "is imcp ok?",
						session: FAILING_PR,
					},
				),
				unnamed: draw({}),
				sent: onSend.mock.calls,
				submitted,
				draft: box.value,
			},
		).toStrictEqual(
			{
				one:
				{
					labels: ["Reconnect Imcp", "Create PR", "Commit changes"],
					explainer: explained,
					long: false,
					short: true,
					opened: [imcpPage, imcpPage],
				},
				two:
				{
					labels: ["Reconnect 2 connectors", "Create PR", "Commit changes"],
					explainer: explained,
					long: true,
					short: false,
					opened: [imcpPage, imcpPage],
				},
				afterFixCi:
				{
					labels: ["Fix CI", "Reconnect Imcp", "Commit changes"],
					explainer: null,
					long: false,
					short: true,
					opened: [imcpPage, imcpPage],
				},
				unnamed:
				{
					labels: ["Create PR", "Commit changes", "Verify the changes"],
					explainer: null,
					long: undefined,
					short: undefined,
					opened: [],
				},
				sent: [],
				submitted: [],
				draft: "Fabricated draft",
			},
		);
		unregister();
	});
	it("draws no group while responding or without a live pane", () =>
	{
		const responding = renderNextActions(
			{
				isResponding: true,
			},
		).container;
		const readOnly = renderNextActions(
			{
				onSend: null,
			},
		).container;
		expect([responding, readOnly].map((container) => container.querySelector(GROUP))).toStrictEqual([null, null]);
	});
	it("folds the chips that don't fit into a +N menu above the row", () =>
	{
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement)
		{
			return new DOMRect(0, 0, this.getAttribute("role") === "group" ? 400 : 100, 20);
		});
		const chips: FlintChip[] = (
			["resolve_conflicts", "fix_ci", "address_comments", "commit", "verify"] as const
		).map((ruleId) => (
		{
			key: `rule:${ruleId}`,
			ruleId,
			kind: "send",
		}));
		const onShown = vi.fn<(shown: readonly FlintChip[]) => void>();
		const onPress = vi.fn<(chip: FlintChip, event: unknown) => void>();
		const {container} = render(<NextActionChips chips={chips} onShown={onShown} onPress={onPress} />);
		const more = drawnButtons(container).at(-1);
		if (more !== undefined) fireEvent.click(more);
		const items = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
		const side = document.querySelector("[role=menu]")?.getAttribute("data-side");
		const verify = items.at(1);
		if (verify !== undefined) fireEvent.click(verify);
		expect(
			{
				drawn: drawnLabels(container),
				more: [more?.textContent, more?.getAttribute("aria-label")],
				side,
				items: items.map((item) => item.textContent),
				shown: onShown.mock.lastCall,
				pressed: onPress.mock.calls.map(([chip]) => chip),
			},
		).toStrictEqual(
			{
				drawn: ["Fix merge conflicts", "Fix CI", "Address comments", undefined],
				more: ["+2", "Show 2 more"],
				side: "top",
				items: ["Commit changes", "Verify the changes"],
				shown: [chips.slice(0, 3)],
				pressed: [chips[4]],
			},
		);
	});
});

describe("usePlanExitHold (upstream WF)", () =>
{
	function hold(initial: {todos: PlanTodo[] | null; working: boolean})
	{
		return renderHook(
			({todos, working}) => usePlanExitHold(todos, working),
			{
				initialProps: initial,
			},
		);
	}
	it("keeps a dropped working plan closing for the exit's duration, then clears it", () =>
	{
		vi.useFakeTimers();
		const {result, rerender} = hold(
			{
				todos: TODOS,
				working: true,
			},
		);
		rerender(
			{
				todos: null,
				working: false,
			},
		);
		const closing = result.current;
		act(() =>
		{
			vi.advanceTimersByTime(PLAN_EXIT_HOLD_MS);
		});
		expect([closing, result.current, PLAN_EXIT_HOLD_MS]).toStrictEqual([
			{
				todos: TODOS,
				closing: true,
			},
			{
				todos: null,
				closing: false,
			},
			200,
		]);
	});
	it("drops the plan at once under reduced motion, or from the non-working state", () =>
	{
		const idle = hold(
			{
				todos: TODOS,
				working: false,
			},
		);
		idle.rerender(
			{
				todos: null,
				working: false,
			},
		);
		document.documentElement.setAttribute("data-reduce-motion", "true");
		const reduced = hold(
			{
				todos: TODOS,
				working: true,
			},
		);
		reduced.rerender(
			{
				todos: null,
				working: false,
			},
		);
		expect([idle.result.current, reduced.result.current]).toStrictEqual([
			{
				todos: null,
				closing: false,
			},
			{
				todos: null,
				closing: false,
			},
		]);
	});
});
