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
			interrupted: false,
		},
	);

const failed = (text: string, toolUseResult: unknown = `Error: ${text}`, interrupted = false) =>
	bashOutputView(
		{
			text,
			toolUseResult,
			isError: true,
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

	it('keeps the "..." that ends a saved preview', () =>
	{
		const saved =
			"Output too large (106.3KB). Full output saved to: /x/tool-results/a.txt\n\nPreview (first 2KB):\n1\n2\n...";
		expect(
			succeeded(
				saved,
				{
					stdout: "1\n2",
					stderr: "",
					persistedOutputPath: "/x/tool-results/a.txt",
				},
			),
		).toStrictEqual(
			{
				text: saved,
			},
		);
	});
});
