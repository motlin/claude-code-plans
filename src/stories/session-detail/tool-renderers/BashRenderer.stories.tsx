import type {Meta, StoryObj} from "@storybook/react-vite";
import {BashRenderer} from "../../../components/tool-renderers/bash-renderer";
import {ToolAwaitingResultContext} from "../../../components/tool-renderers/tool-awaiting-result-context";
import type {ClientToolCall} from "../../../components/tool-renderers/types";
import {TurnWorkingContext} from "../../../components/turn-working-context";

function makeToolCall(
	overrides: Partial<ClientToolCall> &
	{
		input: ClientToolCall["input"];
	},
): ClientToolCall
{
	return {
		id: "tool-bash-1",
		name: "Bash",
		param: "",
		sourceUuid: "uuid-1",
		...overrides,
	};
}

const meta =
{
	title: "Session Detail/Tool Renderers/BashRenderer",
	component: BashRenderer,
} satisfies Meta<typeof BashRenderer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Success: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					command: "ls -la src/",
					description: "List files in src directory",
				},
				result: "$ ls -la src/\ntotal 48\ndrwxr-xr-x  12 user staff  384 Apr 19 10:00 .\ndrwxr-xr-x   8 user staff  256 Apr 19 09:55 ..\n-rw-r--r--   1 user staff 1234 Apr 19 10:00 index.ts\n-rw-r--r--   1 user staff  567 Apr 19 09:50 app.tsx",
				param: "ls -la src/",
			},
		),
	},
};

export const Error: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					command: "cat /nonexistent/file.txt",
					description: "Read nonexistent file",
				},
				result: "$ cat /nonexistent/file.txt\ncat: /nonexistent/file.txt: No such file or directory",
				isError: true,
				param: "cat /nonexistent/file.txt",
			},
		),
	},
};

export const ExitCode: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					command: "npm run ci:typecheck",
					description: "Verify TypeScript type checking",
				},
				result: "$ npm run ci:typecheck\nExit code 2\n\n> animal-kingdom@0.0.0 ci:typecheck\n> tsc --noEmit\n\nsrc/app.tsx(8,34): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
				isError: true,
				bashOutput:
				{
					text: "\n> animal-kingdom@0.0.0 ci:typecheck\n> tsc --noEmit\n\nsrc/app.tsx(8,34): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
					exitCode: 2,
				},
				param: "npm run ci:typecheck",
			},
		),
	},
};

export const NoOutput: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					command: "true",
				},
				result: "(Bash completed with no output)",
				bashOutput:
				{
					text: "",
					state: "no-output",
				},
				param: "true",
			},
		),
	},
};

export const Running: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					command: "sleep 100",
				},
				param: "sleep 100",
				startedAt: new Date(Date.now() - 65_000).toISOString(),
			},
		),
	},
	decorators: [
		(StoryComponent) => (
			<TurnWorkingContext.Provider value={0}>
				<ToolAwaitingResultContext value>
					<StoryComponent />
				</ToolAwaitingResultContext>
			</TurnWorkingContext.Provider>
		),
	],
};

export const Background: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					command: "npm run dev",
					run_in_background: true,
				},
				result: "Command running in background with ID: bg1. Output is being written to: /x/tasks/bg1.output",
				bashOutput:
				{
					text: "",
					state: "background",
					background:
					{
						taskId: "bg1",
						path: "/x/tasks/bg1.output",
					},
				},
				param: "npm run dev",
			},
		),
	},
};

export const SavedOutput: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					command: "seq 1 20000",
				},
				result: "Output too large (106.3KB). Full output saved to: /x/tool-results/a.txt\n\nPreview (first 2KB):\n1\n2\n...",
				bashOutput:
				{
					text: "1\n2\n...",
					saved:
					{
						total: "106.3KB",
						shown: "2KB",
						path: "/x/tool-results/a.txt",
					},
				},
				param: "seq 1 20000",
			},
		),
	},
};

export const AnsiEscapeCodes: Story =
{
	args:
	{
		toolCall: makeToolCall(
			{
				input:
				{
					command: "npm test",
					description: "Run the test suite",
				},
				result: "$ npm test\n\x1b[32m PASS \x1b[39m src/app.test.ts\n\x1b[32m PASS \x1b[39m src/utils.test.ts\n\x1b[1m\x1b[32mAll tests passed!\x1b[39m\x1b[22m\n\x1b[31m2 failed\x1b[39m, \x1b[33m1 skipped\x1b[39m, \x1b[32m10 passed\x1b[39m",
				param: "npm test",
			},
		),
	},
};
