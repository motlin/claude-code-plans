import {describe, expect, it} from "vite-plus/test";
import {bashOutputView} from "../src/lib/bash-output";

const SILENT =
{
	stdout: "",
	stderr: "",
};

const succeeded = (text: string, toolUseResult?: unknown) =>
	bashOutputView(
		{
			text,
			toolUseResult,
			isError: false,
			runInBackground: false,
			interrupted: false,
		},
	);

const failed = (text: string, toolUseResult: unknown = `Error: ${text}`, interrupted = false) =>
	bashOutputView(
		{
			text,
			toolUseResult,
			isError: true,
			runInBackground: false,
			interrupted,
		},
	);

describe("bashOutputView", () =>
{
	it("takes a failed command's exit code line off its output", () =>
	{
		expect(
			{
				withOutput: failed("Exit code 3\nbefore"),
				alone: failed("Exit code 4"),
				blankLineKept: failed("Exit code 2\n\nbefore\nafter"),
				success: succeeded("Exit code 3\nbefore", "Exit code 3\nbefore"),
				zero: failed("Exit code 0\nbefore"),
				notAlone: failed("Exit code 3 was returned"),
				laterLine: failed("before\nExit code 3"),
				objectResult: failed("Exit code 3\nbefore", SILENT),
			},
		).toStrictEqual(
			{
				withOutput:
				{
					text: "before",
					exitCode: 3,
				},
				alone:
				{
					text: "",
					exitCode: 4,
				},
				blankLineKept:
				{
					text: "\nbefore\nafter",
					exitCode: 2,
				},
				success:
				{
					text: "Exit code 3\nbefore",
				},
				zero:
				{
					text: "Exit code 0\nbefore",
				},
				notAlone:
				{
					text: "Exit code 3 was returned",
				},
				laterLine:
				{
					text: "before\nExit code 3",
				},
				objectResult:
				{
					text: "Exit code 3\nbefore",
				},
			},
		);
	});

	it("reads a cut-short command as stopped, without its error line or its exit code 137", () =>
	{
		const cutShort = (text: string, stdout: string) =>
			succeeded(
				text,
				{
					stdout,
					stderr: "",
					interrupted: true,
				},
			);
		expect(
			{
				printed: cutShort("before\n<error>Command was aborted before completion</error>", "before"),
				silent: cutShort("<error>Command was aborted before completion</error>", ""),
				errorNotLast: cutShort("<error>x</error>\nbefore", "before"),
				killed: failed("Exit code 137\nbefore", undefined, true),
				killedByAnother: failed("Exit code 137\nbefore"),
				otherExitCode: failed("Exit code 1\nbefore", undefined, true),
			},
		).toStrictEqual(
			{
				printed:
				{
					text: "before",
					state: "stoppedRunning",
				},
				silent:
				{
					text: "",
					state: "interrupted",
				},
				errorNotLast:
				{
					text: "<error>x</error>\nbefore",
					state: "stoppedRunning",
				},
				killed:
				{
					text: "before",
					state: "stoppedRunning",
				},
				killedByAnother:
				{
					text: "before",
					exitCode: 137,
				},
				otherExitCode:
				{
					text: "before",
					exitCode: 1,
				},
			},
		);
	});

	it("reads an empty result as no output only when the streams are empty and it is no image", () =>
	{
		const notice = "(Bash completed with no output)";
		const noOutput =
		{
			text: "",
			state: "no-output",
		};
		expect(
			{
				notice: succeeded(notice, SILENT),
				empty: succeeded("", SILENT),
				image: succeeded(
					"",
					{
						...SILENT,
						isImage: true,
					},
				),
				noObject: succeeded(notice),
				printed: succeeded(
					notice,
					{
						...SILENT,
						stdout: notice,
					},
				),
			},
		).toStrictEqual(
			{
				notice: noOutput,
				empty: noOutput,
				image:
				{
					text: "",
				},
				noObject:
				{
					text: notice,
				},
				printed:
				{
					text: notice,
				},
			},
		);
	});

	it("drops each trailing hint the CLI wrote for Claude, keeping the memory limit note last", () =>
	{
		const hinted = (text: string, hints: Record<string, string>) =>
			succeeded(
				text,
				{
					stdout: "a",
					stderr: "",
					...hints,
				},
			);
		expect(
			{
				single: ["ghRateLimitHint", "staleReadFileStateHint", "triggeredNote", "tailInputNote"].map((field) =>
					hinted(
						"a\nHINT",
						{
							[field]: "HINT",
						},
					),
				),
				memoryLimitAboveHint: hinted(
					"a\nMEMORY\nTAIL",
					{
						memoryLimitNote: "MEMORY",
						tailInputNote: "TAIL",
					},
				),
				memoryLimitBelowHint: hinted(
					"a\nTAIL\nMEMORY",
					{
						memoryLimitNote: "MEMORY",
						tailInputNote: "TAIL",
					},
				),
				middle: hinted(
					"a\nHINT\nb",
					{
						staleReadFileStateHint: "HINT",
					},
				),
				sameLine: hinted(
					"a HINT",
					{
						staleReadFileStateHint: "HINT",
					},
				),
				hintAlone: succeeded(
					"HINT",
					{
						...SILENT,
						staleReadFileStateHint: "HINT",
					},
				),
			},
		).toStrictEqual(
			{
				single: Array.from(
					{
						length: 4,
					},
					() => (
					{
						text: "a",
					}),
				),
				memoryLimitAboveHint:
				{
					text: "a\nMEMORY",
				},
				memoryLimitBelowHint:
				{
					text: "a\nMEMORY",
				},
				middle:
				{
					text: "a\nHINT\nb",
				},
				sameLine:
				{
					text: "a HINT",
				},
				hintAlone:
				{
					text: "",
					state: "no-output",
				},
			},
		);
	});

	it("takes a background command's launch message off its output, keeping its task, output file and time limit", () =>
	{
		const path = "/x/my tasks/bg1.output";
		const launch = `Command running in background with ID: bg1. Output is being written to: ${path}. You will be notified when it completes. To check interim output, use Read on that file path.\nSession cwd remains /x; directory changes made by the backgrounded command do not apply to subsequent commands.`;
		const timedOut = `Command did not complete within its 600s timeout and was moved to the background (ID: bg1). Output is being written to: ${path}. You will be notified when it completes.`;
		const delivered = `Command was moved to the background (ID: bg1) so that a message that arrived while it was running can reach you; it was not interrupted. Output is being written to: ${path}. If it exits while you wait, read it.`;
		const manual = `Command was manually backgrounded by user with ID: bg1. Output is being written to: ${path}`;
		const launched = (text: string, extra: Record<string, unknown> = {}) =>
			succeeded(
				text,
				{
					...SILENT,
					backgroundTaskId: "bg1",
					...extra,
				},
			);
		const withoutResult = (text: string, runInBackground: boolean) =>
			bashOutputView(
				{
					text,
					toolUseResult: undefined,
					isError: false,
					interrupted: false,
					runInBackground,
				},
			);
		const view = (text: string, extra: Record<string, unknown> = {}) => (
		{
			text,
			state: "background",
			background:
			{
				taskId: "bg1",
				path,
				...extra,
			},
		});
		expect(
			{
				launch: launched(launch),
				manual: launched(manual),
				delivered: launched(delivered),
				timedOutAfterOutput: launched(
					`before\n${timedOut}`,
					{
						stdout: "before",
						timedOutAfterMs: 600_000,
					},
				),
				capped: launched(
					timedOut,
					{
						timedOutAfterMs: 600_000,
						mainAgentCapApplied: true,
					},
				),
				otherTask: launched(launch.replace("bg1", "bg2")),
				textOnly: withoutResult(launch.split("\n")[0] ?? "", true),
				textOnlyNotAsked: withoutResult(manual, false),
				textOnlyAfterOutput: withoutResult(`before\n${manual}`, true),
			},
		).toStrictEqual(
			{
				launch: view(""),
				manual: view(""),
				delivered: view(""),
				timedOutAfterOutput: view(
					"before",
					{
						timedOutAfterMs: 600_000,
					},
				),
				capped: view(
					"",
					{
						timedOutAfterMs: 600_000,
						mainAgentCapApplied: true,
					},
				),
				otherTask:
				{
					text: launch.replace("bg1", "bg2"),
					state: "background",
					background:
					{
						taskId: "bg1",
					},
				},
				textOnly: view(""),
				textOnlyNotAsked:
				{
					text: manual,
				},
				textOnlyAfterOutput:
				{
					text: `before\n${manual}`,
				},
			},
		);
	});

	it("takes the header off an output the CLI cut and saved, keeping how much shows, the whole size and the file", () =>
	{
		const path = "/x/tool-results/a.txt";
		const header = `Output too large (106.3KB). Full output saved to: ${path}\n\nPreview (first 2KB):\n`;
		const cut = (text: string, extra: Record<string, unknown> = {}) =>
			succeeded(
				text,
				{
					stdout: "1\n2",
					stderr: "",
					persistedOutputPath: path,
					...extra,
				},
			);
		const saved =
		{
			total: "106.3KB",
			shown: "2KB",
			path,
		};
		const startAndEnd = `${header.replace("first 2KB", "start and end")}1\n2`;
		expect(
			{
				bare: cut(`${header}1\n2`),
				// The preview's own closing "..." stays, as upstream only trims the space after it.
				tagged: cut(`<persisted-output>\n${header}1\n2\n...\n</persisted-output>`),
				remote: cut(`<remote-control-device-report/>\n${header}1\n2`),
				noted: cut(
					`${header}1\n2\nMEMORY`,
					{
						memoryLimitNote: "MEMORY",
					},
				),
				cutShort: cut(
					`${header}1\n2\n<error>x</error>`,
					{
						interrupted: true,
					},
				),
				capped: cut(
					`Output exceeded the 1MB persist limit; only the first 1MB were saved to: ${path}\n\nPreview (first 2KB):\n1\n2`,
				),
				startAndEnd: cut(
					startAndEnd,
					{
						stdoutHoldsOutputEnd: true,
					},
				),
				unknownPreview: cut(startAndEnd),
				otherPath: cut(
					`${header}1\n2`,
					{
						persistedOutputPath: "/x/tool-results/b.txt",
					},
				),
				notFirst: cut(`before\n${header}1\n2`),
			},
		).toStrictEqual(
			{
				bare:
				{
					text: "1\n2",
					saved,
				},
				tagged:
				{
					text: "1\n2\n...",
					saved,
				},
				remote:
				{
					text: "1\n2",
					saved,
				},
				noted:
				{
					text: "1\n2\nMEMORY",
					saved,
				},
				cutShort:
				{
					text: "1\n2",
					state: "stoppedRunning",
					saved,
				},
				capped:
				{
					text: "1\n2",
					saved:
					{
						shown: "2KB",
						path,
					},
				},
				startAndEnd:
				{
					text: "1\n2",
					saved:
					{
						total: "106.3KB",
						path,
					},
				},
				unknownPreview:
				{
					text: startAndEnd,
				},
				otherPath:
				{
					text: `${header}1\n2`,
				},
				notFirst:
				{
					text: `before\n${header}1\n2`,
				},
			},
		);
	});
});
