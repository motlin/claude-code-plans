// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createElement} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {BashRenderer, MonitorRenderer} from "../src/components/tool-renderers/bash-renderer";
import {ToolOutcomeRows} from "../src/components/tool-renderers/tool-outcome";
import
{
	type BackgroundTasksOpener,
	BackgroundTasksOpenerProvider,
} from "../src/components/background-tasks-opener-context";
import {FileRefsProvider} from "../src/components/file-refs-context";
import {ToolAwaitingResultContext} from "../src/components/tool-renderers/tool-awaiting-result-context";
import {TurnWorkingContext} from "../src/components/turn-working-context";
import type {FileRef} from "../src/lib/file-refs";
import type {ClientToolCall} from "../src/components/tool-renderers/types";
import type {FileStubOptions} from "./helpers/rendered-file-stub";
import {openTooltip} from "./helpers/tooltip-hover";

const FAKE_GH = `ghp_${"A".repeat(36)}`;
const MASKED_GH = `ghp_AAAA${"•".repeat(32)}`;

/** The masked labelled region (upstream `X`): the 400px cap with its 10-spacing scroll fade. */
const MASKED_CAP =
	"max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0";

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
}));

/** The tile's pierre `File`, drawn as a bare `diffs-container` holding the code it was given, then reported rendered. */
vi.mock("@pierre/diffs/react", async (importOriginal) =>
{
	const {useReportRendered} = await import("./helpers/rendered-file-stub");
	return {
		...(await importOriginal<typeof import("@pierre/diffs/react")>()),
		File: ({
			file,
			options,
		}: {
			file:
			{
				contents: string;
				lang?: string;
			};
			options?: FileStubOptions;
		}) =>
			createElement(
				"diffs-container",
				{
					ref: useReportRendered(options),
					"data-lang": file.lang,
				},
				file.contents,
			),
	};
});

/** A file's diff as the props it was drawn from. */
vi.mock("../src/components/tool-renderers/inline-diff", () => (
{
	InlineDiff: ({
		filePath,
		oldStr,
		newStr,
		patch,
	}: {
		filePath: string;
		oldStr: string;
		newStr: string;
		patch?: unknown;
	}) =>
		createElement(
			"div",
			{
				"data-testid": "diff-view",
			},
			JSON.stringify(
				{
					filePath,
					oldStr,
					newStr,
					patch,
				},
			),
		),
}));

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const CARD = "epitaxy-diff epitaxy-code-card rounded-lg flex overflow-clip px-md py-xs text-code";

const CALL: ClientToolCall =
{
	id: "tool-bash-1",
	name: "Bash",
	input:
	{
		command: "git status",
	},
	param: "git status",
	result: "$ git status\nnothing to commit",
	sourceUuid: "uuid-1",
};

const REJECTED_NOTICE =
	"The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
const REJECTED = `${REJECTED_NOTICE} STOP what you are doing and wait for the user to tell you how to proceed.`;
const STOPPED_WHILE_RUNNING = `${REJECTED} Correction to the text above: this call was stopped while running, not refused before it ran. It may have run in part or in full, and its changes may have been written. No permission prompt was involved. Work it started elsewhere (a remote command, a background process) may still be running, so check before starting the same work again. The instruction to stop and wait still stands.`;

/** A call the user turned down with a typed reply, as the transcript builds it. */
const DENIED_WITH_REPLY =
{
	result: `${REJECTED_NOTICE} To tell you how to proceed, the user said:\nwatch the other log`,
	isError: true,
	denied: true,
	neverRan: true,
	deniedReply: "watch the other log",
};

const REJECTED_CALL =
{
	result: REJECTED,
	isError: true,
	stopped: true,
	neverRan: true,
};

function layout(container: HTMLElement)
{
	const card = container.querySelector(".epitaxy-code-card");
	const output = container.querySelector("[data-bash-output]");
	return {
		body: card?.parentElement?.className,
		card: card?.className,
		cardText: card?.textContent,
		action: card?.lastElementChild?.className,
		copyInAction: card?.lastElementChild?.querySelector("button[aria-label='Copy command']") !== null,
		output: output?.className,
		outputText: output?.textContent,
	};
}

const POWERSHELL_CALL: ClientToolCall =
{
	...CALL,
	name: "PowerShell",
	input:
	{
		command: "Get-ChildItem",
	},
	param: "Get-ChildItem",
	result: "a.txt",
};

const SHELL_TILES = [
	{
		call: CALL,
		label: "Bash",
		cardText: "$\u{a0}git status",
		lang: "bash",
		outputText: "nothing to commit",
	},
	{
		call: POWERSHELL_CALL,
		label: "PowerShell",
		cardText: ">\u{a0}Get-ChildItem",
		lang: "powershell",
		outputText: "a.txt",
	},
];

/** The language the tile's `File` highlights in, once its lazy chunk has loaded. */
async function tileLang(container: HTMLElement)
{
	const file = await waitFor(() =>
	{
		const found = container.querySelector(".epitaxy-code-card diffs-container");
		if (found === null) throw new Error("Expected the tile's File to mount.");
		return found;
	});
	return file.getAttribute("data-lang");
}

describe("BashRenderer code card", () =>
{
	it.each(SHELL_TILES)(
		"draws $label's prompt and command in the shared code tile with the Copy in its first-line action column",
		async ({call, label, cardText, lang, outputText}) =>
		{
			const {container} = render(<BashRenderer toolCall={call} />);

			const header = container.firstElementChild;
			expect(
				{
					...layout(container),
					lang: await tileLang(container),
					header:
					{
						className: header?.className,
						text: header?.textContent,
						findOmitted: header?.getAttribute("data-find-omitted"),
					},
					label: header?.firstElementChild?.className,
				},
			).toStrictEqual(
				{
					header:
					{
						className: "flex items-center gap-1 pb-xs",
						text: label,
						findOmitted: "",
					},
					label: "flex-1 text-body text-secondary",
					body: "flex min-w-0 flex-col epitaxy-code-size gap-md text-code",
					card: CARD,
					cardText,
					lang,
					action: "flex h-[1lh] shrink-0 items-center gap-1",
					copyInAction: true,
					output: `${MASKED_CAP} whitespace-pre-wrap break-words [font-variant-ligatures:none] text-secondary`,
					outputText,
				},
			);
		},
	);

	it.each(SHELL_TILES)(
		"uses $label's same tile inside a grouped row without its header, with the Copy still inside it",
		async ({call, cardText, lang, outputText}) =>
		{
			const {container} = render(<BashRenderer toolCall={call} nested />);

			expect(
				{
					...layout(container),
					lang: await tileLang(container),
					text: container.textContent,
				},
			).toStrictEqual(
				{
					text: `${cardText}${outputText}`,
					body: "flex-1 min-w-0 flex flex-col justify-center epitaxy-code-size gap-md text-code",
					card: CARD,
					cardText,
					lang,
					action: "flex h-[1lh] shrink-0 items-center gap-1",
					copyInAction: true,
					output: `${MASKED_CAP} whitespace-pre-wrap break-words [font-variant-ligatures:none] text-secondary`,
					outputText,
				},
			);
		},
	);
	it("scrolls a command over 300 characters in the Command frame, but not a short multi-line one", () =>
	{
		const framed = (command: string, nested: boolean) =>
		{
			const {container} = render(
				<BashRenderer
					toolCall={
					{
						...CALL,
						input:
						{
							command,
						},
					}}
					nested={nested}
				/>,
			);
			const found = container.querySelector(".epitaxy-code-card [role=group][aria-label=Command]") !== null;
			cleanup();
			return found;
		};
		expect([framed("x".repeat(301), false), framed("x".repeat(301), true), framed("a\nb\nc", false)]).toStrictEqual(
			[true, true, false],
		);
	});

	it("copies only the command as upstream `jy`'s Copy command, always visible while the call runs", async () =>
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());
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
		const wrappers: (string | undefined)[] = [];
		const copy = async (call: ClientToolCall) =>
		{
			const {container} = render(<BashRenderer toolCall={call} />);
			const button = container.querySelector<HTMLElement>("button[aria-label='Copy command']")!;
			wrappers.push(button.closest(".epitaxy-code-card > .gap-1 > div")?.className);
			fireEvent.click(button);
			await act(async () =>
			{
				await Promise.resolve();
			});
			cleanup();
		};
		await copy(CALL);
		const {result: _result, ...noResult} = CALL;
		await copy(noResult);
		await copy(
			{
				...CALL,
				result: "$ git status\n\u001b[31mred\u001b[0m",
			},
		);
		await copy(
			{
				...CALL,
				input:
				{
					command: "echo \u202Ered\u0007\r\ngit status \r\n",
				},
			},
		);
		expect(
			{
				writes: writeText.mock.calls,
				runningWrapper: wrappers[1],
				finishedVisible: wrappers[0] === "flex shrink-0",
			},
		).toStrictEqual(
			{
				writes: [["git status"], ["git status"], ["git status"], ["echo [U+202E]red[U+0007]\ngit status"]],
				runningWrapper: "flex shrink-0",
				finishedVisible: false,
			},
		);
	});

	it("ends an open body with a Running row, timed from 10s by the call's own start, only while the call runs", () =>
	{
		vi.useFakeTimers(
			{
				now: new Date("2020-01-01T00:01:00Z"),
			},
		);
		const {result: _result, ...unanswered} = CALL;
		const startedAgo = (seconds: number): ClientToolCall => (
		{
			...unanswered,
			startedAt: new Date(Date.now() - seconds * 1000).toISOString(),
		});
		const open = (
			call: ClientToolCall,
			{
				awaiting = true,
				turn = 0,
				nested = false,
			}:
			{
				awaiting?: boolean;
				turn?: number | null;
				nested?: boolean;
			} = {},
		) =>
		{
			cleanup();
			const {container} = render(
				<TurnWorkingContext.Provider value={turn}>
					<ToolAwaitingResultContext value={awaiting}>
						<BashRenderer toolCall={call} nested={nested} />
					</ToolAwaitingResultContext>
				</TurnWorkingContext.Provider>,
			);
			return () =>
			{
				const last = container.querySelector(".epitaxy-code-card")?.parentElement?.lastElementChild;
				return last?.matches(".epitaxy-code-card, .contents") === true ? null : last?.outerHTML;
			};
		};
		const row = (time: string) =>
			`<div data-find-omitted="" class="flex min-h-control flex-wrap items-center gap-x-1.25 font-sans text-body text-secondary"><span class="flex items-center gap-1 whitespace-nowrap leading-none"><span>Running</span>${time}</span></div>`;

		const ticking = open(startedAgo(9));
		const atNine = ticking();
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		expect(
			{
				atNine,
				atTen: ticking(),
				pastAMinute: open(startedAgo(65))(),
				noStart: open(unanswered)(),
				nested: open(
					startedAgo(5),
					{
						nested: true,
					},
				)(),
				heldByPermission: open(
					startedAgo(65),
					{
						awaiting: false,
					},
				)(),
				turnNotWorking: open(
					startedAgo(65),
					{
						turn: null,
					},
				)(),
				finished: open(
					{
						...startedAgo(65),
						result: "",
					},
				)(),
				blocked: open(
					{
						...startedAgo(65),
						blocked: true,
					},
				)(),
			},
		).toStrictEqual(
			{
				atNine: row(""),
				atTen: row('<span class="tabular-nums">· 10s</span>'),
				pastAMinute: row('<span class="tabular-nums">· 1m 5s</span>'),
				noStart: row(""),
				nested: row(""),
				heldByPermission: null,
				turnNotWorking: null,
				finished: null,
				blocked: null,
			},
		);
	});

	it("shows a policy-blocked command's invisible characters, and leaves an unblocked one raw", () =>
	{
		const command = "rm\u200B -rf x";
		const tileText = (blocked: boolean) =>
		{
			const {container} = render(
				<BashRenderer
					toolCall={
					{
						...CALL,
						input:
						{
							command,
						},
						...(blocked
							?
								{
									blocked: true,
								}
							: {}),
					}}
				/>,
			);
			const text = container.querySelector(".epitaxy-code-card > .min-w-0")?.textContent;
			cleanup();
			return text;
		};
		expect([tileText(true), tileText(false)]).toStrictEqual(["rm[U+200B] -rf x", command]);
	});

	it("covers only the command's secrets with the strip toggle and cloaks each output secret, as upstream live", () =>
	{
		const token = `ghp_${"A".repeat(36)}`;
		const masked = `ghp_AAAA${"•".repeat(32)}`;
		const secrets = (command: string, output: string) =>
		{
			const {container} = render(
				<BashRenderer
					toolCall={
					{
						...CALL,
						input:
						{
							command,
						},
						result: `$ ${command}\n${output}`,
					}}
				/>,
			);
			const toggle = container.querySelector(".epitaxy-code-card [data-reveal-secrets]");
			const region = container.querySelector("[aria-label='Tool output']");
			const state =
			{
				toggle: toggle &&
				{
					label: toggle.getAttribute("aria-label"),
					cds: toggle.getAttribute("data-cds"),
					ghost: toggle.getAttribute("data-cds-ghost"),
					iconOnly: toggle.getAttribute("data-cds-icon-only"),
					size: toggle.getAttribute("data-size"),
				},
				cloaks: [...(region?.querySelectorAll("[data-redacted-secret] > button") ?? [])].map((button) =>
					button.getAttribute("aria-label"),
				),
				outputText: region?.textContent,
			};
			cleanup();
			return state;
		};
		expect([secrets("echo hi", `token ${token}`), secrets(`echo ${token}`, "done")]).toStrictEqual([
			{
				toggle: null,
				cloaks: ["Reveal GitHub token"],
				outputText: `token Redacted GitHub token${masked}`,
			},
			{
				toggle:
				{
					label: "Reveal secret",
					cds: "Button",
					ghost: "",
					iconOnly: "",
					size: "xs",
				},
				cloaks: [],
				outputText: "done",
			},
		]);
	});

	it("paints an uncoloured diff's hunk lines or word marks, and leaves coloured, failed and hunkless output alone", () =>
	{
		const hunk = "--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@ fn\n one\n-two\n+TWO\n three\nafter\n";
		const draw = (command: string, output: string, extra: Partial<ClientToolCall> = {}) =>
		{
			const {container} = render(
				<BashRenderer
					toolCall={
					{
						...CALL,
						input:
						{
							command,
						},
						result: `$ ${command}\n${output}`,
						...extra,
					}}
				/>,
			);
			const region = container.querySelector("[data-bash-output]");
			const drawn =
			{
				wholeText: region?.textContent === output,
				children: [...(region?.children ?? [])].map((child) => (
				{
					text: child.textContent,
					className: child.className,
					style: child.getAttribute("style"),
					lineGroup: child.getAttribute("data-code-line-group"),
					cloaks: child.querySelectorAll("[data-redacted-secret]").length,
				})),
			};
			cleanup();
			return drawn;
		};
		const block = (text: string, kind: "added" | "removed", cloaks = 0) => (
		{
			text,
			className: "",
			style: `display: block; background: var(--upstream-bg-git-${kind});`,
			lineGroup: "",
			cloaks,
		});
		const word = (text: string, kind: "added" | "removed") => (
		{
			text,
			className: "",
			style: `background: var(--upstream-bg-git-${kind});`,
			lineGroup: null,
			cloaks: 0,
		});
		const coloured = draw("git diff", `${hunk}\u001b[31mred\u001b[0m`);
		expect(
			{
				lines: draw("git diff", hunk),
				words: draw("git diff --word-diff", "@@ -1 +1 @@\nthe [-old-] {+new+} word\n"),
				secret: draw("git diff", `@@ -1 +1 @@\n-a\n+b ${FAKE_GH} c\n`).children,
				coloured: coloured.children.map(({text, style}) => [text, style]),
				failed: draw(
					"git diff",
					hunk,
					{
						isError: true,
					},
				),
				noHunk: draw("git diff", "-a\n+b\n"),
			},
		).toStrictEqual(
			{
				lines:
				{
					wholeText: true,
					children: [block("-two\n", "removed"), block("+TWO\n", "added")],
				},
				words:
				{
					wholeText: true,
					children: [word("[-old-]", "removed"), word("{+new+}", "added")],
				},
				secret: [block("-a\n", "removed"), block(`+b Redacted GitHub token${MASKED_GH} c\n`, "added", 1)],
				coloured: [["red", "color: rgb(204, 0, 0);"]],
				failed:
				{
					wholeText: true,
					children: [],
				},
				noHunk:
				{
					wholeText: true,
					children: [],
				},
			},
		);
	});

	it("puts the exit code, an empty output and how the call ended on their own line, and reddens only output without one", () =>
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());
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
		const column = (extra: Partial<ClientToolCall>) =>
		{
			const {container} = render(
				<BashRenderer
					toolCall={
					{
						...CALL,
						...extra,
					}}
					nested
				/>,
			);
			const row = container.querySelector(".epitaxy-code-card")?.nextElementSibling;
			const rows = [...((row?.querySelector(".flex-col") ?? row)?.children ?? [])].map((child) => (
			{
				className: child.className,
				text: child.textContent,
				output: child.hasAttribute("data-bash-output"),
				findOmitted: child.hasAttribute("data-find-omitted"),
			}));
			writeText.mockClear();
			const copyOutput = row?.querySelector("button[aria-label='Copy output']");
			if (copyOutput) fireEvent.click(copyOutput);
			cleanup();
			return {
				className: row?.className,
				rows,
				copied: writeText.mock.calls.flat(),
			};
		};
		const line = (text: string, ink: string) => (
		{
			className: `font-sans text-body ${ink}`,
			text,
			output: false,
			findOmitted: true,
		});
		const output = (text: string, ink: string) => (
		{
			className: `${MASKED_CAP} whitespace-pre-wrap break-words [font-variant-ligatures:none] ${ink}`,
			text,
			output: true,
			findOmitted: false,
		});
		expect(
			{
				exitCodeWithOutput: column(
					{
						result: "Exit code 3\nbefore",
						isError: true,
						bashOutput:
						{
							text: "before",
							exitCode: 3,
						},
					},
				),
				exitCodeAlone: column(
					{
						result: "Exit code 4",
						isError: true,
						bashOutput:
						{
							text: "",
							exitCode: 4,
						},
					},
				),
				noOutput: column(
					{
						result: "(Bash completed with no output)",
						bashOutput:
						{
							text: "",
							state: "no-output",
						},
					},
				),
				hint: column(
					{
						result: "before\nHINT",
						bashOutput:
						{
							text: "before",
						},
					},
				),
				failedWithoutExitCode: column(
					{
						result: "boom",
						isError: true,
					},
				),
				rejected: column(REJECTED_CALL),
				deniedWithReply: column(DENIED_WITH_REPLY),
				killed: column(
					{
						result: "Exit code 137\nbefore",
						isError: true,
						stopped: true,
						interrupted: true,
						bashOutput:
						{
							text: "before",
							state: "stoppedRunning",
						},
					},
				),
			},
		).toStrictEqual(
			{
				exitCodeWithOutput:
				{
					className: "flex min-w-0 items-start gap-xs",
					rows: [line("Exit code 3", "text-danger"), output("before", "text-secondary")],
					copied: ["Exit code 3\nbefore"],
				},
				exitCodeAlone:
				{
					className: "flex min-w-0 items-start gap-xs",
					rows: [line("Exit code 4", "text-danger")],
					copied: ["Exit code 4"],
				},
				noOutput:
				{
					className: "contents",
					rows: [line("No output", "text-secondary")],
					copied: [],
				},
				hint:
				{
					className: "flex min-w-0 items-start gap-xs",
					rows: [output("before", "text-secondary")],
					copied: ["before"],
				},
				failedWithoutExitCode:
				{
					className: "flex min-w-0 items-start gap-xs",
					rows: [output("boom", "text-danger")],
					copied: ["boom"],
				},
				rejected:
				{
					className: "contents",
					rows: [line("Denied", "text-secondary")],
					copied: [],
				},
				deniedWithReply:
				{
					className: "flex min-w-0 items-start gap-xs",
					rows: [
						{
							className: MASKED_CAP,
							text: "Denied: watch the other log",
							output: false,
							findOmitted: false,
						},
					],
					copied: ["watch the other log"],
				},
				killed:
				{
					className: "flex min-w-0 items-start gap-xs",
					rows: [
						output("before", "text-secondary"),
						line("Stopped while running. Some or all of it may have taken effect.", "text-secondary"),
					],
					copied: ["before"],
				},
			},
		);
	});

	it("says how a background command is going, and opens its output in the Background tasks pane", () =>
	{
		const path = "/x/tasks/bg1.output";
		type Status = "running" | "completed" | "failed" | "stopped";
		const draw = (
			status: Status | null,
			background: Partial<NonNullable<NonNullable<ClientToolCall["bashOutput"]>["background"]>> = {},
			text = "",
		) =>
		{
			const open = vi.fn<BackgroundTasksOpener["open"]>();
			const call = (
				<BashRenderer
					toolCall={
					{
						...CALL,
						result: `${text}Command running in background with ID: bg1.`,
						bashOutput:
						{
							text,
							state: "background",
							background:
							{
								taskId: "bg1",
								path,
								...background,
							},
						},
					}}
					nested
				/>
			);
			const {container} = render(
				<BackgroundTasksOpenerProvider
					value={
					{
						open,
						running: new Map(),
						launched: new Map(
							status === null
								? []
								: [
										[
											CALL.id,
											{
												id: "bg1",
												status,
											},
										],
									],
						),
					}}
				>
					{call}
				</BackgroundTasksOpenerProvider>,
			);
			const outputRow = container.querySelector(".epitaxy-code-card")?.nextElementSibling;
			const column = outputRow?.querySelector(".flex-col") ?? outputRow;
			const first = column?.firstElementChild;
			const line = first?.matches(".font-sans.flex") === true ? first.firstElementChild : first;
			const link = column?.querySelector<HTMLElement>("button.text-link");
			const facts =
			{
				line: line?.textContent,
				className: line?.className,
				link: link?.textContent,
				copy: outputRow?.querySelector("button[aria-label='Copy output']") !== null,
				output: column?.querySelector("[data-bash-output]")?.textContent,
			};
			if (link) fireEvent.click(link);
			const row = link
				?
					{
						className: first?.className,
						children: [...(first?.children ?? [])].map((child) => [
							child.tagName,
							child.className,
							child.getAttribute("aria-hidden"),
							child.hasAttribute("data-find-omitted"),
							child.textContent,
						]),
						linkClass: link.className,
						tooltip: openTooltip(link).textContent,
					}
				: null;
			cleanup();
			return {
				facts,
				row,
				opened: open.mock.calls.flat(),
			};
		};
		const drawn = (line: string, link = true, ink = "text-secondary", output?: string) => (
		{
			line,
			className: `font-sans text-body ${ink}`,
			link: link ? "Open the output" : undefined,
			copy: output !== undefined,
			output,
		});
		const completed = draw("completed");
		const running = draw("running");
		const limit =
		{
			timedOutAfterMs: 600_000,
		};
		expect(
			{
				completed,
				runningOpened: running.opened,
				lines: [
					running,
					draw("failed"),
					draw("stopped"),
					draw(null),
					draw("running", limit),
					draw(null, limit),
					draw(
						"running",
						{
							timedOutAfterMs: 90_000,
						},
					),
					draw(
						"running",
						{
							...limit,
							mainAgentCapApplied: true,
						},
					),
					draw("completed", limit, "before"),
				].map(({facts}) => facts),
			},
		).toStrictEqual(
			{
				completed:
				{
					facts: drawn("Finished in background"),
					row:
					{
						className: "flex min-w-0 flex-wrap gap-x-1 font-sans text-body text-secondary",
						children: [
							["DIV", "font-sans text-body text-secondary", null, true, "Finished in background"],
							["SPAN", "", "true", true, "· "],
							["DIV", "flex min-w-0", null, true, "Open the output"],
						],
						linkClass: "cds-reset text-link inline cursor-pointer text-inherit",
						tooltip: path,
					},
					opened: [
						{
							taskId: "bg1",
							finished: true,
						},
					],
				},
				runningOpened: [
					{
						taskId: "bg1",
						finished: false,
					},
				],
				lines: [
					drawn("Running in background"),
					drawn("Failed in background", true, "text-danger"),
					drawn("Stopped in background"),
					drawn("Started in background", false),
					drawn("Moved to the background after its time limit of 10 minutes"),
					drawn("Moved to the background after its time limit of 10 minutes", false),
					drawn("Moved to the background after its time limit of 1 minute and 30 seconds"),
					drawn("Moved to the background after 10 minutes"),
					drawn("Finished in background", true, "text-secondary", "before"),
				],
			},
		);
	});

	it("says how much of a cut-off output shows, and links to the saved file or names it when it can't open", async () =>
	{
		const path = "/x/tool-results/a.txt";
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>(async () =>
				Promise.resolve(
					Response.json(
						{
							statuses:
							{
								[path]: "exists",
							},
						},
					),
				),
			),
		);
		const open = vi.fn<(ref: FileRef) => void>();
		const draw = async (
			sizes: Omit<NonNullable<NonNullable<ClientToolCall["bashOutput"]>["saved"]>, "path">,
			opens: boolean,
		) =>
		{
			const call = (
				<BashRenderer
					toolCall={
					{
						...CALL,
						result: "Output too large",
						bashOutput:
						{
							text: "1\n2",
							saved:
							{
								...sizes,
								path,
							},
						},
					}}
					nested
				/>
			);
			const {container} = render(
				<QueryClientProvider client={new QueryClient()}>
					{opens ? (
						<FileRefsProvider
							value={
							{
								sessionId: "test-session",
								cwd: "/x",
								sessionPaths: [],
								open,
							}}
						>
							{call}
						</FileRefsProvider>
					) : (
						call
					)}
				</QueryClientProvider>,
			);
			if (opens) await screen.findByTestId("file-ref-link");
			const link = container.querySelector<HTMLElement>("[data-file-ref]");
			const output = container.querySelector("[data-bash-output]");
			const row = output?.previousElementSibling;
			if (link) fireEvent.click(link);
			const facts =
			{
				className: row?.className,
				text: row?.textContent,
				children: [...(row?.children ?? [])].map((child) => [
					child.tagName,
					child.className,
					child.textContent,
				]),
				output: output?.textContent,
				link: link && [link.className, openTooltip(link).textContent],
			};
			cleanup();
			return facts;
		};
		const total = "106.3KB";
		const shown = "2KB";
		const line = "font-sans text-body text-secondary";
		const linkClass = "cds-reset text-link inline cursor-pointer text-inherit";
		const linked = (text: string) => (
		{
			className: "flex min-w-0 flex-wrap gap-x-1 font-sans text-body text-secondary",
			text: `${text}Open the full output`,
			children: [
				["DIV", line, text],
				["DIV", "flex min-w-0", "Open the full output"],
			],
			output: "1\n2",
			link: [linkClass, path],
		});
		const named = (text: string) => (
		{
			className: "flex min-w-0 flex-col gap-xs",
			text: `${text}${path}`,
			children: [
				["DIV", line, text],
				["DIV", "text-footnote text-secondary break-words", path],
			],
			output: "1\n2",
			link: null,
		});
		expect(
			{
				linked: await draw(
					{
						total,
						shown,
					},
					true,
				),
				linkedEnds: await draw(
					{
						total,
					},
					true,
				),
				opened: open.mock.calls.map(([ref]) => ref.path),
				named: await draw(
					{
						total,
						shown,
					},
					false,
				),
				namedEnds: await draw(
					{
						total,
					},
					false,
				),
				capped: await draw(
					{
						shown,
					},
					false,
				),
			},
		).toStrictEqual(
			{
				linked: linked("Showing the first 2KB of 106.3KB."),
				linkedEnds: linked("Showing the start and end of 106.3KB."),
				opened: [path, path],
				named: named("Showing the first 2KB of 106.3KB. The full output is saved."),
				namedEnds: named("Showing the start and end of 106.3KB. The full output is saved."),
				capped:
				{
					className: line,
					text: "This is the start of a longer result. Only part of the rest is saved, in a.txt.",
					children: [["SPAN", "", "a.txt"]],
					output: "1\n2",
					link: null,
				},
			},
		);
	});

	it("draws a Monitor command in the same tile with a Copy command that copies only the command, as upstream `Py`", async () =>
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());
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
		const monitor: ClientToolCall =
		{
			id: "tool-monitor-1",
			name: "Monitor",
			input:
			{
				command: "echo \u202Ered\u0007\r\ntail -f log.txt \r\n",
				description: "Watch the log",
			},
			param: "tail -f log.txt",
			sourceUuid: "uuid-2",
		};
		const {container} = render(<MonitorRenderer toolCall={monitor} />);
		const button = container.querySelector<HTMLElement>("button[aria-label='Copy command']")!;
		const wrapper = button.closest(".epitaxy-code-card > .gap-1 > div")?.className;
		const before = layout(container);
		const outer = container.firstElementChild?.className;
		const header = container.textContent.includes("Bash");
		fireEvent.click(button);
		await act(async () =>
		{
			await Promise.resolve();
		});
		cleanup();
		const blocked = render(
			<MonitorRenderer
				toolCall={
				{
					...monitor,
					input:
					{
						command: "tail\u200B -f log.txt ",
					},
					blocked: true,
				}}
			/>,
		);
		const blockedText = blocked.container.querySelector(".epitaxy-code-card > .min-w-0")?.textContent;
		fireEvent.click(blocked.container.querySelector<HTMLElement>("button[aria-label='Copy command']")!);
		await act(async () =>
		{
			await Promise.resolve();
		});
		expect(
			{
				...before,
				outer,
				header,
				blockedText,
				alwaysVisible: wrapper === "flex shrink-0",
				writes: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				body: "flex-1 min-w-0 flex flex-col justify-center epitaxy-code-size gap-md text-code",
				outer: "flex-1 min-w-0 flex flex-col justify-center epitaxy-code-size gap-md text-code",
				card: CARD,
				cardText: "$\u{a0}echo \u202Ered\u0007\r\ntail -f log.txt ",
				action: "flex h-[1lh] shrink-0 items-center gap-1",
				copyInAction: true,
				output: undefined,
				outputText: undefined,
				header: false,
				blockedText: "tail[U+200B] -f log.txt ",
				alwaysVisible: false,
				writes: [["echo [U+202E]red[U+0007]\ntail -f log.txt"], ["tail[U+200B] -f log.txt"]],
			},
		);
	});

	it("says how a refused or cut-short call ended, and nothing for one that failed on its own", () =>
	{
		const rows = (extra: Partial<ClientToolCall>) =>
		{
			const {container} = render(
				<ToolOutcomeRows
					toolCall={
					{
						...CALL,
						isError: true,
						...extra,
					}}
				/>,
			);
			const texts = [...container.children].map((child) => child.textContent);
			cleanup();
			return texts;
		};
		const cutShort = (result: string): Partial<ClientToolCall> => (
		{
			result,
			stopped: true,
			interrupted: true,
		});
		expect(
			{
				denied: rows(REJECTED_CALL),
				deniedWithReply: rows(DENIED_WITH_REPLY),
				stoppedRunning: rows(cutShort(STOPPED_WHILE_RUNNING)),
				neverBegan: rows(
					{
						result: "[Tool call skipped: the turn ended to deliver the message that follows before this call ran. Nothing refused it; re-run it if still needed.]",
						neverRan: true,
						interrupted: true,
					},
				),
				interrupted: rows(cutShort("[Request interrupted by user for tool use]")),
				interruptedWithoutOutput: rows(
					{
						result: "<error>x</error>",
						isError: false,
						bashOutput:
						{
							text: "",
							state: "interrupted",
						},
					},
				),
				cutShortWithItsOwnError: rows(cutShort("Exit code 1\nbefore")),
				failed: rows(
					{
						result: "boom",
					},
				),
			},
		).toStrictEqual(
			{
				denied: ["Denied"],
				deniedWithReply: ["Denied: watch the other log"],
				stoppedRunning: ["Stopped while running. Some or all of it may have taken effect."],
				neverBegan: ["Stopped before it started"],
				interrupted: ["Stopped"],
				interruptedWithoutOutput: ["Stopped"],
				cutShortWithItsOwnError: [],
				failed: [],
			},
		);
	});

	it("draws each Monitor outcome as upstream `Py`'s output column: the error with its secrets cloaked, a denial's reply, or an outcome row", () =>
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());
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
		const column = (extra: Partial<ClientToolCall>) =>
		{
			const {container} = render(
				<MonitorRenderer
					toolCall={
					{
						id: "tool-monitor-2",
						name: "Monitor",
						input:
						{
							command: "tail -f log.txt",
						},
						param: "tail -f log.txt",
						sourceUuid: "uuid-2",
						...extra,
					}}
				/>,
			);
			const row = container.querySelector(".epitaxy-code-card")?.nextElementSibling;
			const rows = [...((row?.querySelector(".flex-col") ?? row)?.children ?? [])].map((child) => (
			{
				className: child.className,
				text: child.textContent,
			}));
			writeText.mockClear();
			const copyOutput = row?.querySelector("button[aria-label='Copy output']");
			if (copyOutput) fireEvent.click(copyOutput);
			cleanup();
			return {
				rows,
				copied: writeText.mock.calls.flat(),
			};
		};
		expect(
			{
				started: column(
					{
						result: "Monitor started (task b1)",
						resultUuid: "r1",
					},
				),
				failed: column(
					{
						result: `\u001b[31mtail: log.txt\u001b[0m: denied for ${FAKE_GH}`,
						isError: true,
					},
				),
				denied: column(DENIED_WITH_REPLY),
				rejected: column(REJECTED_CALL),
			},
		).toStrictEqual(
			{
				started:
				{
					rows: [],
					copied: [],
				},
				failed:
				{
					rows: [
						{
							className:
								"max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0 whitespace-pre-wrap break-words [font-variant-ligatures:none] text-danger",
							text: `tail: log.txt: denied for Redacted GitHub token${MASKED_GH}`,
						},
					],
					copied: [`tail: log.txt: denied for ${MASKED_GH}`],
				},
				denied:
				{
					rows: [
						{
							className:
								"max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0",
							text: "Denied: watch the other log",
						},
					],
					copied: ["watch the other log"],
				},
				rejected:
				{
					rows: [
						{
							className: "font-sans text-body text-secondary",
							text: "Denied",
						},
					],
					copied: [],
				},
			},
		);
	});

	it("draws a websocket Monitor as upstream `Py`'s url span with the Copy beside the body, not the tile", async () =>
	{
		const writeText = vi.fn<Clipboard["writeText"]>(async () => Promise.resolve());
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
		const {container} = render(
			<MonitorRenderer
				toolCall={
				{
					id: "tool-monitor-ws",
					name: "Monitor",
					input:
					{
						ws:
						{
							url: "ws://127.0.0.1:3100/api/v1/events",
						},
						description: "ladder edits",
					},
					param: "",
					result: `\u001b[31mconnection refused\u001b[0m for ${FAKE_GH}`,
					isError: true,
					sourceUuid: "uuid-3",
				}}
			/>,
		);
		const column = container.firstElementChild;
		const copy = container.querySelector<HTMLElement>("button[aria-label='Copy']")!;
		const copyBesideColumn = column?.nextElementSibling?.contains(copy);
		fireEvent.click(copy);
		await act(async () =>
		{
			await Promise.resolve();
		});
		expect(
			{
				column: column?.className,
				parts: [...(column?.children ?? [])].map((child) => [
					child.tagName,
					child.className,
					child.textContent,
				]),
				error: container.querySelector(".text-danger")?.className,
				tile: container.querySelector(".epitaxy-code-card") !== null,
				copyBesideColumn,
				writes: writeText.mock.calls,
			},
		).toStrictEqual(
			{
				column: "flex-1 min-w-0 flex flex-col justify-center epitaxy-code-size gap-md text-code",
				parts: [
					[
						"SPAN",
						"text-code text-secondary whitespace-pre-wrap break-all select-text [text-align:-webkit-match-parent] supports-[text-align:match-parent]:[text-align:match-parent]",
						"ws://127.0.0.1:3100/api/v1/events",
					],
					["DIV", "contents", `connection refused for Redacted GitHub token${MASKED_GH}`],
				],
				error: "max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0 whitespace-pre-wrap break-words [font-variant-ligatures:none] text-danger",
				tile: false,
				copyBesideColumn: true,
				writes: [[`ws://127.0.0.1:3100/api/v1/events\n\nconnection refused for ${MASKED_GH}`]],
			},
		);
	});
	it("draws each file a command changed as a header and diff, marks new and deleted files, and counts the rest", () =>
	{
		const deletedHunk =
		{
			oldStart: 1,
			oldLines: 2,
			newStart: 0,
			newLines: 0,
			lines: ["-export A=1", "-"],
		};
		const modifiedHunk =
		{
			oldStart: 4,
			oldLines: 1,
			newStart: 4,
			newLines: 2,
			lines: [" builds/", "+.envrc"],
		};
		const call = (bashEditDiff: NonNullable<ClientToolCall["resultMeta"]>["bashEditDiff"]): ClientToolCall => (
		{
			...CALL,
			input:
			{
				command: "rm .envrc && echo .envrc >> .gitignore",
			},
			result: "",
			...(bashEditDiff === undefined
				? {}
				:
					{
						resultMeta:
						{
							bashEditDiff,
						},
					}),
		});
		const drawn = (toolCall: ClientToolCall) =>
		{
			const {container, unmount} = render(<BashRenderer toolCall={toolCall} />);
			const section = container.querySelector<HTMLElement>("[data-bash-edit-diff]");
			const result =
				section === null
					? null
					:
						{
							className: section.className,
							parts: [...section.children].map((child) =>
								child.matches("[data-bash-edit-file]")
									?
										{
											header: child.firstElementChild?.className,
											path: child.querySelector("[title]")?.getAttribute("title"),
											note: child.querySelector("[data-bash-edit-note]")?.textContent ?? null,
											diff:
												child.querySelector("[data-testid='diff-view']")?.parentElement
													?.className ?? null,
											props: JSON.parse(
												child.querySelector("[data-testid='diff-view']")?.textContent ?? "null",
											),
										}
									: [child.className, child.textContent],
							),
						};
			unmount();
			return result;
		};

		expect(
			{
				both: drawn(
					call(
						{
							files: [
								{
									filePath: "/repo/.envrc",
									patch: [deletedHunk],
									deleted: true,
								},
								{
									filePath: "/repo/.gitignore",
									patch: [modifiedHunk],
								},
								{
									filePath: "/repo/empty.txt",
									created: true,
								},
							],
							moreFiles: 2,
						},
					),
				),
				none: drawn(call(undefined)),
			},
		).toStrictEqual(
			{
				both:
				{
					className: "flex flex-col gap-md",
					parts: [
						{
							header: "flex items-center gap-g3",
							path: "/repo/.envrc",
							note: "Deleted file",
							diff: "max-h-[400px] overflow-y-auto text-code",
							props:
							{
								filePath: "/repo/.envrc",
								oldStr: "export A=1\n",
								newStr: "",
								patch: [deletedHunk],
							},
						},
						{
							header: "flex items-center gap-g3",
							path: "/repo/.gitignore",
							note: null,
							diff: "max-h-[400px] overflow-y-auto text-code",
							props:
							{
								filePath: "/repo/.gitignore",
								oldStr: "builds/",
								newStr: "builds/\n.envrc",
								patch: [modifiedHunk],
							},
						},
						{
							header: "flex items-center gap-g3",
							path: "/repo/empty.txt",
							note: "New file",
							diff: null,
							props: null,
						},
						["font-sans text-body text-muted-as-secondary", "+2 more files"],
					],
				},
				none: null,
			},
		);
	});
});
