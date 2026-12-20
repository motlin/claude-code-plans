// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionChat} from "../src/components/session-chat";
import {BashRenderer} from "../src/components/tool-renderers/bash-renderer";
import {ReadRenderer} from "../src/components/tool-renderers/read-renderer";
import {CopyButton, KeyValueCard, TerminalOutput} from "../src/components/tool-renderers/shared";
import {EditRenderer} from "../src/components/tool-renderers/edit-renderer";
import {WriteRenderer} from "../src/components/tool-renderers/write-renderer";
import type {ClientToolCall} from "../src/components/tool-renderers/types";
import {processTranscript} from "../src/lib/transcript";
import {TOUCH_REVEAL} from "../src/lib/touch-reveal";
import {fakeSettings} from "./helpers/fake-settings";

/** The code tile's lazily loaded pierre File, as a bare `diffs-container` holding its code. */
vi.mock("../src/components/code-tile-file", async () =>
{
	const {createElement} = await import("react");
	return {
		CodeTileFile: ({code}: {code: string}) => createElement("diffs-container", null, code),
	};
});

vi.mock("../src/components/settings-context", () => (
{
	useSettings: () => fakeSettings(),
}));
/** The settings stub carries no code themes, so the code tile keeps its fallback background. */
vi.mock("../src/hooks/use-code-theme-background", () => (
{
	CODE_CARD_BG_FALLBACK: undefined,
	useCodeThemeBackground: () => undefined,
	useCodeThemeVars: () => undefined,
}));
vi.mock("../src/lib/hmr-persist", () => (
{
	hmrPersist: <T,>(_key: string, initialize: () => T): T => initialize(),
}));
vi.mock("../src/hooks/use-claude-events", () => (
{
	useClaudeEvents: () => (
	{
		failedTools: new Map(),
	}),
}));
vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
	getHighlighterSync: () => null,
	getHighlighterVersion: () => 0,
	subscribeHighlighter: () => () =>
	{
	},
}));
vi.mock("../src/components/tool-renderers/inline-diff", () => (
{
	InlineDiff: () => <div data-testid="diff-view" />,
}));

class NoopResizeObserver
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
	takeRecords(): ResizeObserverEntry[]
	{
		return [];
	}
}

globalThis.ResizeObserver = NoopResizeObserver;

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
});

function oneToolCall(name: string, input: Record<string, unknown>, result: string): unknown[]
{
	return [
		{
			type: "assistant",
			uuid: "a1",
			message:
			{
				role: "assistant",
				content: [
					{
						type: "tool_use",
						id: "t1",
						name,
						input,
					},
				],
			},
		},
		{
			type: "user",
			uuid: "r1",
			parentUuid: "a1",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: "t1",
						content: result,
					},
				],
			},
		},
	];
}

function renderTranscript(records: unknown[]): HTMLElement
{
	const {lines, toolResultMap} = processTranscript(records);
	return render(
		<SessionChat
			sessionId="test-session"
			lines={lines}
			toolResultMap={toolResultMap}
			showCompactSummaries
			showTranscriptOnly
			showThinking
			shouldScrollToEnd={false}
		/>,
	).container;
}

function toolCall(name: string, input: Record<string, unknown>, result?: string): ClientToolCall
{
	return {
		id: "tool-call-1",
		name,
		input,
		param: "",
		result,
		sourceUuid: "source-1",
	};
}

interface Region
{
	label: string | null;
	tabIndex: number;
	text: string | null;
	/** Upstream `X`'s scroll fade: its mask classes plus the overflow-gated inline mask. */
	masked: boolean;
	isolated: boolean;
}

function regions(container: HTMLElement): Region[]
{
	return [...container.querySelectorAll<HTMLElement>('[role="group"]')].map((element) => (
	{
		label: element.getAttribute("aria-label"),
		tabIndex: element.tabIndex,
		text: element.textContent,
		masked: element.classList.contains("scroll-fade-y") && element.style.maskImage !== "",
		isolated: element.classList.contains("isolate") && element.classList.contains("scroll-pb-10"),
	}));
}

describe("expanded tool bodies expose labelled, focusable scroll regions", () =>
{
	it("names an expanded Skill row's input scroller 'Tool call input' and its output 'Tool output'", async () =>
	{
		const container = renderTranscript(
			oneToolCall(
				"Skill",
				{
					skill: "alice-skill",
				},
				"Launching skill",
			),
		);
		fireEvent.click(container.querySelector('[role="button"]')!);

		await waitFor(() =>
		{
			expect(regions(container)).toStrictEqual([
				{
					label: "Tool call input",
					tabIndex: 0,
					text: "skill: alice-skill",
					masked: true,
					isolated: false,
				},
				{
					label: "Tool output",
					tabIndex: 0,
					text: "Launching skill",
					masked: true,
					isolated: false,
				},
			]);
		});
		const masked = (label: string) =>
		{
			const region = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
			return {
				className: region.className,
				maskImage: region.style.maskImage,
			};
		};
		expect([masked("Tool call input"), masked("Tool output")]).toStrictEqual([
			{
				className:
					"max-h-40 overflow-y-auto scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0",
				maskImage: "if(style(--scroll-fade-y-active: 0): none; else: revert-layer)",
			},
			{
				className:
					"max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0",
				maskImage: "if(style(--scroll-fade-y-active: 0): none; else: revert-layer)",
			},
		]);
	});

	it("names an expanded Bash row's output 'Tool output'", async () =>
	{
		const container = renderTranscript(
			oneToolCall(
				"Bash",
				{
					command: "ls",
				},
				"alice.ts",
			),
		);
		fireEvent.click(container.querySelector('[role="button"]')!);

		await waitFor(() =>
		{
			expect(regions(container)).toStrictEqual([
				{
					label: "Tool output",
					tabIndex: 0,
					text: "alice.ts",
					masked: true,
					isolated: false,
				},
			]);
		});
	});

	it("names the Bash and terminal output scrollers 'Tool output' and the Read, Write and Edit code cards 'Code'", () =>
	{
		const bash = regions(
			render(
				<BashRenderer
					toolCall={toolCall(
						"Bash",
						{
							command: "ls",
						},
						"$ ls\nalice.ts",
					)}
				/>,
			).container,
		);
		cleanup();
		const read = regions(
			render(
				<ReadRenderer
					toolCall={toolCall(
						"Read",
						{
							file_path: "/a.ts",
						},
						"1→const alice = 1;",
					)}
				/>,
			).container,
		);
		cleanup();
		const readError = regions(
			render(
				<ReadRenderer
					toolCall={
					{
						...toolCall(
							"Read",
							{
								file_path: "/a.ts",
							},
							"ENOENT",
						),
						isError: true,
					}}
				/>,
			).container,
		);
		cleanup();
		const write = regions(
			render(
				<WriteRenderer
					toolCall={toolCall(
						"Write",
						{
							file_path: "/a.ts",
							content: "x",
						},
					)}
				/>,
			).container,
		);
		cleanup();
		const writeNoContent = regions(
			render(
				<WriteRenderer
					toolCall={toolCall(
						"Write",
						{
							file_path: "/a.ts",
						},
						"File created",
					)}
				/>,
			).container,
		);
		cleanup();
		const writeError = regions(
			render(
				<WriteRenderer
					toolCall={
					{
						...toolCall(
							"Write",
							{
								file_path: "/a.ts",
								content: "x",
							},
							"EACCES",
						),
						isError: true,
					}}
				/>,
			).container,
		);
		cleanup();
		const terminal = regions(render(<TerminalOutput content="hello" />).container);
		cleanup();
		const edit = regions(
			render(
				<EditRenderer
					toolCall={
					{
						...toolCall(
							"Edit",
							{
								file_path: "/a.ts",
								old_string: "a",
								new_string: "b",
							},
							"EACCES",
						),
						isError: true,
					}}
				/>,
			).container,
		);
		cleanup();
		const editNoDiff = regions(
			render(
				<EditRenderer
					toolCall={toolCall(
						"Edit",
						{
							file_path: "/a.ts",
						},
						"No changes",
					)}
				/>,
			).container,
		);
		cleanup();
		const failedDetails = regions(
			render(
				<KeyValueCard
					params={[
						{
							key: "query",
							value: "alice",
						},
					]}
					result="boom"
					isError
				/>,
			).container,
		);

		expect(
			{
				bash,
				read,
				readError,
				write,
				writeNoContent,
				writeError,
				terminal,
				edit,
				editNoDiff,
				failedDetails,
			},
		).toStrictEqual(
			{
				bash: [
					{
						label: "Tool output",
						tabIndex: 0,
						text: "alice.ts",
						masked: true,
						isolated: false,
					},
				],
				read: [
					{
						label: "Code",
						tabIndex: 0,
						text: "1const alice = 1;",
						masked: true,
						isolated: true,
					},
				],
				readError: [
					{
						label: "Tool output",
						tabIndex: 0,
						text: "ENOENT",
						masked: true,
						isolated: false,
					},
				],
				write: [
					{
						label: "Code",
						tabIndex: 0,
						text: "",
						masked: true,
						isolated: true,
					},
				],
				writeNoContent: [
					{
						label: "Tool output",
						tabIndex: 0,
						text: "File created",
						masked: true,
						isolated: false,
					},
				],
				writeError: [
					{
						label: "Code",
						tabIndex: 0,
						text: "",
						masked: true,
						isolated: true,
					},
					{
						label: "Tool output",
						tabIndex: 0,
						text: "EACCES",
						masked: true,
						isolated: false,
					},
				],
				terminal: [
					{
						label: "Tool output",
						tabIndex: 0,
						text: "hello",
						masked: true,
						isolated: false,
					},
				],
				edit: [
					{
						label: "Code",
						tabIndex: 0,
						text: "",
						masked: true,
						isolated: true,
					},
					{
						label: "Tool output",
						tabIndex: 0,
						text: "EACCES",
						masked: true,
						isolated: false,
					},
				],
				editNoDiff: [
					{
						label: "Tool output",
						tabIndex: 0,
						text: "No changes",
						masked: true,
						isolated: false,
					},
				],
				failedDetails: [
					{
						label: "Tool call details",
						tabIndex: 0,
						text: "boomquery: alice",
						masked: true,
						isolated: false,
					},
				],
			},
		);
	});

	it("renders the key label at 12/17 mono, opacity .7", () =>
	{
		const {container} = render(
			<KeyValueCard
				params={[
					{
						key: "pattern",
						value: "alice",
					},
				]}
			/>,
		);
		const label = [...container.querySelectorAll("span")].find((span) => span.textContent === "pattern:");

		expect(label?.className).toBe("text-[12px]/[17px] font-mono opacity-70");
	});
});

describe("CopyButton", () =>
{
	function buttonShape(container: HTMLElement)
	{
		const button = container.querySelector("button");
		const svg = button?.querySelector("svg");
		return {
			className: button?.className,
			iconWidth: svg?.getAttribute("width"),
			iconHeight: svg?.getAttribute("height"),
		};
	}

	it("shows the dark 'Copy' tooltip on hover", () =>
	{
		vi.useFakeTimers();
		render(<CopyButton text="alice" />);
		const button = screen.getByRole(
			"button",
			{
				name: "Copy",
			},
		);

		fireEvent.pointerEnter(button.parentElement as Element);
		act(() =>
		{
			vi.advanceTimersByTime(300);
		});

		expect(screen.getByRole("tooltip").textContent).toBe("Copy");
	});

	it("clears its Copied reset timer when unmounted mid-reset", () =>
	{
		vi.useFakeTimers();
		Object.defineProperty(
			navigator,
			"clipboard",
			{
				configurable: true,
				value:
				{
					writeText: async () => Promise.resolve(),
				},
			},
		);
		const {unmount} = render(<CopyButton text="alice" />);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Copy",
				},
			),
		);
		const pendingWhileCopied = vi.getTimerCount();

		unmount();

		expect(
			{
				pendingWhileCopied,
				pendingAfterUnmount: vi.getTimerCount(),
			},
		).toStrictEqual(
			{
				pendingWhileCopied: 1,
				pendingAfterUnmount: 0,
			},
		);
	});

	it("reveals its hover-only wrapper on touch", () =>
	{
		const {container} = render(<CopyButton text="alice" />);

		expect(container.firstElementChild?.className.includes(TOUCH_REVEAL)).toBe(true);
	});

	it("sizes the default button 24x24 with a 16px icon", () =>
	{
		const {container} = render(<CopyButton text="alice" />);

		expect(buttonShape(container)).toStrictEqual(
			{
				className:
					"inline-flex size-6 items-center justify-center border-0 cursor-default select-none rounded-r4 text-secondary hover:text-primary hover:bg-t2 transition-colors",
				iconWidth: "16",
				iconHeight: "16",
			},
		);
	});

	it("sizes the xs button 20x20 with a 12px icon", () =>
	{
		const {container} = render(<CopyButton text="alice" size="xs" />);

		expect(buttonShape(container)).toStrictEqual(
			{
				className:
					"inline-flex size-5 items-center justify-center border-0 cursor-default select-none rounded-r4 text-secondary hover:text-primary hover:bg-t2 transition-colors",
				iconWidth: "12",
				iconHeight: "12",
			},
		);
	});

	it("uses the xs size for the Copy in the Bash code tile's action column", () =>
	{
		const {container} = render(
			<BashRenderer
				toolCall={toolCall(
					"Bash",
					{
						command: "ls",
					},
					"$ ls\nalice.ts",
				)}
			/>,
		);
		const action = container.querySelector<HTMLElement>(".epitaxy-code-card > .flex.h-\\[1lh\\]")!;
		const button = action.querySelector("button[aria-label='Copy command']");

		expect(
			{
				size: button?.getAttribute("data-size"),
				className: button?.className,
			},
		).toStrictEqual(
			{
				size: "xs",
				className:
					"inline-flex shrink-0 cursor-pointer items-center justify-center text-plain-secondary outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus transition-colors hover:bg-fill-ghost-hover hover:text-primary size-[var(--cds-h-control--xs)] rounded-[var(--cds-radius--xs)]",
			},
		);
	});
});
