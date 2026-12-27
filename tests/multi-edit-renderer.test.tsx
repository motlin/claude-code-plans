// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {EditRenderer} from "../src/components/tool-renderers/edit-renderer";
import type {ClientToolCall} from "../src/components/tool-renderers/types";
import {SessionChat} from "../src/components/session-chat";
import {processTranscript} from "../src/lib/transcript";
import {summarizeToolCallStats} from "../src/lib/session-utils";
import {fakeSettings} from "./helpers/fake-settings";

vi.mock("../src/components/tool-renderers/inline-diff-view", async () =>
{
	const {buildUnifiedHunk} = await import("../src/lib/diff-utils");
	return {
		useInlineDiffView: ({filePath, oldStr, newStr}: {filePath: string; oldStr: string; newStr: string}) =>
			buildUnifiedHunk(oldStr, newStr, filePath),
	};
});
vi.mock("../src/components/tool-renderers/inline-diff", () => (
{
	InlineDiffBody: ({view}: {view: string}) => <div data-testid="diff-view">{view}</div>,
}));

vi.mock("../src/components/settings-context", () => (
{
	useSettings: () => fakeSettings(),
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

afterEach(cleanup);

const FILE_PATH = "/Users/craig/projects/app/src/cache.ts";

/** Two edits to one file: +1/-1 on the first, +3/-2 on the second. */
const EDITS = [
	{
		old_string: "const a = 1;",
		new_string: "const a = 2;",
	},
	{
		old_string: "const b = 1;\nconst c = 1;",
		new_string: "const b = 2;\nconst c = 2;\nconst d = 3;",
	},
];

function multiEditCall(overrides: Partial<ClientToolCall> = {}): ClientToolCall
{
	return {
		id: "tool-multiedit-1",
		name: "MultiEdit",
		input:
		{
			file_path: FILE_PATH,
			edits: EDITS,
		},
		param: FILE_PATH,
		result: "Applied 2 edits to /Users/craig/projects/app/src/cache.ts",
		sourceUuid: "uuid-multiedit-1",
		...overrides,
	};
}

function diffTexts(container: HTMLElement): string[]
{
	return [...container.querySelectorAll('[data-testid="diff-view"]')].map((node) => node.textContent);
}

describe("MultiEdit rendering", () =>
{
	it("renders one diff of every edit, the edits' sides joined by a … line, instead of the raw result", () =>
	{
		const {container} = render(<EditRenderer toolCall={multiEditCall()} />);

		expect(diffTexts(container)).toStrictEqual([
			"diff --git a//Users/craig/projects/app/src/cache.ts b//Users/craig/projects/app/src/cache.ts\n" +
				"--- a//Users/craig/projects/app/src/cache.ts\n" +
				"+++ b//Users/craig/projects/app/src/cache.ts\n" +
				"@@ -1,4 +1,5 @@\n" +
				"-const a = 1;\n" +
				"+const a = 2;\n" +
				" …\n" +
				"-const b = 1;\n" +
				"-const c = 1;\n" +
				"+const b = 2;\n" +
				"+const c = 2;\n" +
				"+const d = 3;",
		]);
		expect(container.querySelector("pre")).toBe(null);
	});

	it("gives the call one file-path header and one copy button", () =>
	{
		const {container} = render(<EditRenderer toolCall={multiEditCall()} />);

		const headers = [...container.querySelectorAll(`[title="${FILE_PATH}"]`)];
		expect(headers.map((header) => header.textContent)).toStrictEqual([FILE_PATH]);
		expect(container.querySelectorAll("button").length).toBe(1);
	});

	it("still renders exactly one diff for a single-edit Edit call", () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={multiEditCall(
					{
						name: "Edit",
						input:
						{
							file_path: FILE_PATH,
							old_string: "const a = 1;",
							new_string: "const a = 2;",
						},
					},
				)}
			/>,
		);

		expect(diffTexts(container).length).toBe(1);
	});

	it("falls back to the raw result when a MultiEdit call carries no edits", () =>
	{
		const {container} = render(
			<EditRenderer
				toolCall={multiEditCall(
					{
						input:
						{
							file_path: FILE_PATH,
							edits: [],
						},
						result: "File has not been read yet",
					},
				)}
			/>,
		);

		expect(diffTexts(container)).toStrictEqual([]);
		expect(container.querySelector("pre")?.textContent).toBe("File has not been read yet");
	});
});

describe("MultiEdit diff stats", () =>
{
	it("shows aggregate +added/-removed on the collapsed tool row", () =>
	{
		const {lines, toolResultMap} = processTranscript([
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
							name: "MultiEdit",
							input:
							{
								file_path: FILE_PATH,
								edits: EDITS,
							},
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
							content: "Applied 2 edits",
						},
					],
				},
			},
		]);

		const {container} = render(
			<SessionChat
				sessionId="test-session"
				lines={lines}
				toolResultMap={toolResultMap}
				showCompactSummaries
				showTranscriptOnly
				showThinking
			/>,
		);

		expect(
			[...(container.querySelector('[data-cds="DiffIndicator"]')?.children ?? [])].map(
				(side) => side.textContent,
			),
		).toStrictEqual(["+4", "−3", "4 added, 3 removed"]);
	});

	it("aggregates MultiEdit stats into the collapsed turn summary", () =>
	{
		expect(
			summarizeToolCallStats([
				{
					name: "MultiEdit",
					input:
					{
						file_path: FILE_PATH,
						edits: EDITS,
					},
				},
			]),
		).toStrictEqual(
			{
				segments: [
					{
						verb: "Edited",
						rest: "cache.ts",
						file:
						{
							path: FILE_PATH,
							preferDiff: true,
						},
					},
				],
				trailing: null,
				added: 4,
				removed: 3,
				failed: 0,
				blocked: 0,
			},
		);
	});
});
