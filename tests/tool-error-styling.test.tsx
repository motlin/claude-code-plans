// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import type {ReactElement} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {EditRenderer} from "../src/components/tool-renderers/edit-renderer";
import {GlobRenderer} from "../src/components/tool-renderers/glob-renderer";
import {GrepRenderer} from "../src/components/tool-renderers/grep-renderer";
import {ReadRenderer} from "../src/components/tool-renderers/read-renderer";
import {ErrorBorder, KeyValueCard} from "../src/components/tool-renderers/shared";
import type {ClientToolCall} from "../src/components/tool-renderers/types";
import type {FileNote} from "../src/lib/tool-labels";
import {WriteRenderer} from "../src/components/tool-renderers/write-renderer";

vi.mock("../src/hooks/use-shiki", () => (
{
	useHighlightedLines: () => null,
	getHighlighterSync: () => null,
	getHighlighterVersion: () => 0,
	subscribeHighlighter: () => () =>
	{
	},
}));

/** Upstream paints failed tool bodies danger red instead of drawing a danger rail. */
const DANGER = "text-danger-ink";
/** The masked labelled region (upstream `X`): the cap with its 10-spacing scroll fade. */
const MASKED_CAP =
	"max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0";

function failedCall(name: string, input: Record<string, unknown>, result: string): ClientToolCall
{
	return {
		id: "tool-call-err",
		name,
		input,
		param: "",
		result,
		isError: true,
		sourceUuid: "source-err",
	};
}

function railCount(container: HTMLElement): number
{
	return container.querySelectorAll('[class*="border-l-2"]').length;
}

function firstCapped(container: HTMLElement): HTMLElement | null
{
	return container.querySelector<HTMLElement>('[class*="max-h-["]');
}

/** A code tile's first child as the notice it should be, and whatever follows the tile. */
function noticeInTile(container: HTMLElement)
{
	const tile = container.querySelector<HTMLElement>('[aria-label="Code"]');
	const notice = tile?.firstElementChild;
	return {
		testId: notice?.getAttribute("data-testid"),
		className: notice?.className,
		children: [...(notice?.children ?? [])].map((child) => (
		{
			tag: child.tagName,
			className: child.className,
			findOmitted: child.hasAttribute("data-find-omitted"),
			text: child.textContent,
		})),
		afterTile: tile?.nextElementSibling ?? null,
	};
}

/** A file call's body, as its wrapper, its column's children and whether Copy sits beside it. */
function fileBody(element: ReactElement)
{
	const {container} = render(element);
	const body = container.firstElementChild;
	const column = body?.firstElementChild;
	const summary =
	{
		bodyClass: body?.className,
		columnClass: column?.className,
		children: [...(column?.children ?? [])].map((child) => (
		{
			tag: child.tagName,
			role: child.getAttribute("role"),
			className: child.className,
			findOmitted: child.hasAttribute("data-find-omitted"),
			text: child.textContent,
		})),
		copyButtons: [...container.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
		code: container.querySelectorAll("pre, [data-gutter]").length,
	};
	cleanup();
	return summary;
}

/** The body of a failed Read of a fake file. */
function readBody(result: string, extra: Partial<ClientToolCall> = {})
{
	return fileBody(
		<ReadRenderer
			toolCall={
			{
				...failedCall(
					"Read",
					{
						file_path: "/tmp/fake.txt",
					},
					result,
				),
				...extra,
			}}
		/>,
	);
}

/** The body of a failed Write of nothing to a fake file. */
function emptyWriteBody(result: string, extra: Partial<ClientToolCall> = {})
{
	return fileBody(
		<WriteRenderer
			toolCall={
			{
				...failedCall(
					"Write",
					{
						file_path: "/tmp/fake.txt",
						content: "",
					},
					result,
				),
				...extra,
			}}
		/>,
	);
}

/** What `fileBody` gives for the path row and then `line`. */
function noteBody(
	{
		copy,
	}:
	{
		copy: boolean;
	},
	line: object,
)
{
	return {
		bodyClass: "relative flex w-full",
		columnClass: "flex-1 min-w-0 flex flex-col justify-center gap-xs text-body",
		children: [
			{
				tag: "DIV",
				role: null,
				className: "flex min-w-0",
				findOmitted: true,
				text: "/tmp/fake.txt",
			},
			line,
		],
		copyButtons: copy ? ["Copy"] : [],
		code: 0,
	};
}

afterEach(cleanup);

describe("failed tool bodies", () =>
{
	it("recolors the body instead of drawing a danger rail", () =>
	{
		const {container} = render(
			<ErrorBorder isError>
				<span data-testid="body">boom</span>
			</ErrorBorder>,
		);
		const wrapper = container.firstElementChild;

		expect(
			{
				tag: wrapper?.tagName,
				className: wrapper?.className,
				keepsChild: wrapper?.querySelector("[data-testid='body']") !== null,
			},
		).toStrictEqual(
			{
				tag: "DIV",
				className: DANGER,
				keepsChild: true,
			},
		);
	});

	it("leaves a successful body untouched", () =>
	{
		const {container} = render(
			<ErrorBorder isError={false}>
				<span data-testid="body">ok</span>
			</ErrorBorder>,
		);

		expect(container.innerHTML).toBe('<span data-testid="body">ok</span>');
	});

	it("puts the KeyValueCard error message above the params in danger red", () =>
	{
		const {container} = render(
			<KeyValueCard
				isError
				params={[
					{
						key: "pattern",
						value: "alice",
					},
				]}
				result="rg: unrecognized flag"
			/>,
		);
		const column = container.querySelector<HTMLElement>('[class*="flex-1"]');
		const scroller = firstCapped(container);

		expect(
			{
				columnClass: column?.className,
				children: [...(scroller?.children ?? [])].map((child) => (
				{
					className: child.className,
					text: child.textContent,
				})),
				rails: railCount(container),
			},
		).toStrictEqual(
			{
				columnClass: "flex-1 min-w-0 flex flex-col gap-g4 text-body whitespace-pre-wrap break-words",
				children: [
					{
						className: DANGER,
						text: "rg: unrecognized flag",
					},
					{
						className: "text-secondary flex flex-col gap-g2",
						text: "pattern: alice",
					},
				],
				rails: 0,
			},
		);
	});

	it("keeps the successful KeyValueCard column secondary with the result in an Output section below the Input", () =>
	{
		const {container} = render(
			<KeyValueCard
				params={[
					{
						key: "pattern",
						value: "alice",
					},
				]}
				result="alice.ts"
			/>,
		);
		const column = container.querySelector<HTMLElement>('[class*="flex-1"]');

		expect(
			{
				columnClass: column?.className,
				regions: [...container.querySelectorAll('[role="group"]')].map((region) => [
					region.getAttribute("aria-label"),
					region.textContent,
				]),
			},
		).toStrictEqual(
			{
				columnClass:
					"flex-1 min-w-0 flex flex-col justify-center gap-sm text-body text-secondary whitespace-pre-wrap break-words",
				regions: [
					["Tool call input", "pattern: alice"],
					["Tool output", "alice.ts"],
				],
			},
		);
	});

	it("renders the failed Grep message in danger red above its params", () =>
	{
		const {container} = render(
			<GrepRenderer
				toolCall={failedCall(
					"Grep",
					{
						pattern: "alice",
					},
					"rg exited with code 2",
				)}
			/>,
		);
		const scroller = firstCapped(container);

		expect(
			{
				first:
				{
					className: scroller?.firstElementChild?.className,
					text: scroller?.firstElementChild?.textContent,
				},
				rails: railCount(container),
			},
		).toStrictEqual(
			{
				first:
				{
					className: DANGER,
					text: "rg exited with code 2",
				},
				rails: 0,
			},
		);
	});

	it("renders the failed Glob message in danger red above its params", () =>
	{
		const {container} = render(
			<GlobRenderer
				toolCall={failedCall(
					"Glob",
					{
						pattern: "**/*.ts",
					},
					"EACCES: denied",
				)}
			/>,
		);
		const scroller = firstCapped(container);

		expect(
			{
				first:
				{
					className: scroller?.firstElementChild?.className,
					text: scroller?.firstElementChild?.textContent,
				},
				rails: railCount(container),
			},
		).toStrictEqual(
			{
				first:
				{
					className: DANGER,
					text: "EACCES: denied",
				},
				rails: 0,
			},
		);
	});

	it("swaps the Read code card for the path and the raw error when the read failed", () =>
	{
		expect(readBody("File does not exist.")).toStrictEqual(
			noteBody(
				{
					copy: true,
				},
				{
					tag: "DIV",
					role: "group",
					className: `${MASKED_CAP} text-danger whitespace-pre-wrap break-words`,
					findOmitted: false,
					text: "File does not exist.",
				},
			),
		);
	});

	it("draws a Read with nothing to show as its path and one line", () =>
	{
		const refusals: [result: string, line: string][] = [
			["File does not exist. Note: your current working directory is /tmp.", "File not found"],
			["EISDIR: illegal operation on a directory, read '/tmp'", "Can’t read a folder as a file"],
			[
				"This tool cannot read binary files. The file appears to be a binary .bin file.",
				"Can’t read a binary file as text",
			],
		];
		const notes: [fileNote: FileNote, line: string][] = [
			[
				{
					kind: "empty",
				},
				"This file is empty",
			],
			[
				{
					kind: "past-end",
				},
				"Past the end of the file",
			],
			[
				{
					kind: "unchanged",
				},
				"File unchanged",
			],
			[
				{
					kind: "pdf",
					bytes: 577,
				},
				"PDF, 577 bytes",
			],
			[
				{
					kind: "pdf",
				},
				"PDF",
			],
			[
				{
					kind: "pdf",
					bytes: 577,
					pages: 1,
				},
				"1 page of a PDF",
			],
			[
				{
					kind: "pdf",
					pages: 3,
				},
				"3 pages of a PDF",
			],
		];
		const line = (className: string, text: string) =>
			noteBody(
				{
					copy: false,
				},
				{
					tag: "DIV",
					role: null,
					className,
					findOmitted: true,
					text,
				},
			);

		expect(
			{
				refusals: refusals.map(([result]) => readBody(result)),
				notes: notes.map(([fileNote]) =>
					readBody(
						"PDF file read: /tmp/fake.txt",
						{
							isError: false,
							resultMeta:
							{
								fileNote,
							},
						},
					),
				),
			},
		).toStrictEqual(
			{
				refusals: refusals.map(([, text]) => line("text-danger", text)),
				notes: notes.map(([, text]) => line("text-secondary", text)),
			},
		);
	});

	it("keeps a blocked, denied or answered Read's path above how it ended", () =>
	{
		const notice = "The user doesn't want to proceed with this tool use.";
		const denied =
		{
			stopped: true,
			denied: true,
		};

		expect(
			{
				blocked: readBody(
					"Permission for this action was denied by the Claude Code auto mode classifier.",
					{
						blocked: true,
						blockedReason: "[Test Reason]",
					},
				),
				denied: readBody(notice, denied),
				answered: readBody(
					notice,
					{
						...denied,
						deniedReply: "Test reply",
					},
				),
			},
		).toStrictEqual(
			{
				blocked: noteBody(
					{
						copy: true,
					},
					{
						tag: "DIV",
						role: null,
						className: "flex flex-col items-start gap-xs font-sans text-body text-secondary",
						findOmitted: false,
						text: "Blocked by auto mode: [Test Reason]",
					},
				),
				denied: noteBody(
					{
						copy: false,
					},
					{
						tag: "DIV",
						role: null,
						className: "font-sans text-body text-secondary",
						findOmitted: true,
						text: "Denied",
					},
				),
				answered: noteBody(
					{
						copy: true,
					},
					{
						tag: "DIV",
						role: "group",
						className: MASKED_CAP,
						findOmitted: false,
						text: "Denied: Test reply",
					},
				),
			},
		);
	});

	it("draws an empty or failed Write as its path and how it went", () =>
	{
		const emptied = "The file /tmp/fake.txt has been updated successfully.";

		expect(
			{
				created: emptyWriteBody(
					"File created successfully at: /tmp/fake.txt",
					{
						isError: false,
						resultMeta:
						{
							writeType: "create",
							fileNote:
							{
								kind: "created-empty",
							},
						},
					},
				),
				failed: emptyWriteBody("EACCES: permission denied"),
				blocked: emptyWriteBody(
					"Permission for this action was denied by the Claude Code auto mode classifier.",
					{
						blocked: true,
						blockedReason: "[Test Reason]",
					},
				),
				emptied: emptyWriteBody(
					emptied,
					{
						isError: false,
					},
				),
			},
		).toStrictEqual(
			{
				created: noteBody(
					{
						copy: false,
					},
					{
						tag: "DIV",
						role: null,
						className: "text-secondary",
						findOmitted: true,
						text: "Created an empty file",
					},
				),
				failed: noteBody(
					{
						copy: true,
					},
					{
						tag: "DIV",
						role: "group",
						className: `${MASKED_CAP} text-danger whitespace-pre-wrap break-words`,
						findOmitted: false,
						text: "EACCES: permission denied",
					},
				),
				blocked: noteBody(
					{
						copy: true,
					},
					{
						tag: "DIV",
						role: null,
						className: "flex flex-col items-start gap-xs font-sans text-body text-secondary",
						findOmitted: false,
						text: "Blocked by auto mode: [Test Reason]",
					},
				),
				emptied:
				{
					...noteBody(
						{
							copy: false,
						},
						{
							tag: "PRE",
							role: "group",
							className: `${MASKED_CAP} text-code font-mono whitespace-pre-wrap break-all text-secondary`,
							findOmitted: false,
							text: emptied,
						},
					),
					code: 1,
				},
			},
		);
	});

	it("says why an Edit or Write was not applied inside its tile, above the diff", () =>
	{
		const EDIT =
		{
			file_path: "/test/alice.ts",
			old_string: "a",
			new_string: "b",
		};
		const edit = (result: string, extra: Partial<ClientToolCall> = {}) =>
		{
			const {container} = render(
				<EditRenderer
					toolCall={
					{
						...failedCall("Edit", EDIT, result),
						...extra,
					}}
				/>,
			);
			const notice = noticeInTile(container);
			cleanup();
			return notice;
		};
		const write = noticeInTile(
			render(
				<WriteRenderer
					toolCall={failedCall(
						"Write",
						{
							file_path: "/test/alice.ts",
							content: "a",
						},
						"EACCES: denied",
					)}
				/>,
			).container,
		);
		cleanup();

		const errorRow = (text: string) => (
		{
			tag: "DIV",
			className: "text-danger whitespace-pre-wrap break-words",
			findOmitted: false,
			text,
		});
		const outcomeRow = (text: string) => (
		{
			tag: "DIV",
			className: "font-sans text-body text-secondary",
			findOmitted: true,
			text,
		});
		const notApplied =
		{
			tag: "P",
			className: "text-secondary",
			findOmitted: true,
			text: "Not applied",
		};
		const notice = (...children: object[]) => (
		{
			testId: "failed-edit-notice",
			className: "flex flex-col gap-xs px-md py-xs font-sans text-body",
			children,
			afterTile: null,
		});

		expect(
			{
				failed: edit("String to replace not found"),
				missing: edit("File does not exist. Note: your current working directory is /tmp."),
				blocked: edit(
					"Permission for this action was denied by the Claude Code auto mode classifier.",
					{
						blocked: true,
						blockedReason: "[Test Reason]",
					},
				),
				refused: edit(
					"The user doesn't want to proceed with this tool use.",
					{
						stopped: true,
						denied: true,
					},
				),
				neverBegan: edit(
					"[Tool call skipped: the turn ended to deliver the message that follows before this call ran. Nothing refused it; re-run it if still needed.]",
					{
						neverRan: true,
						interrupted: true,
					},
				),
				interrupted: edit(
					"[Request interrupted by user for tool use]",
					{
						stopped: true,
						interrupted: true,
					},
				),
				write,
			},
		).toStrictEqual(
			{
				failed: notice(errorRow("String to replace not found"), notApplied),
				missing: notice(
					{
						tag: "DIV",
						className: "text-danger",
						findOmitted: true,
						text: "File not found",
					},
					notApplied,
				),
				blocked: notice(
					{
						tag: "DIV",
						className: "flex flex-col items-start gap-xs font-sans text-body text-secondary",
						findOmitted: false,
						text: "Blocked by auto mode: [Test Reason]",
					},
					notApplied,
				),
				refused: notice(outcomeRow("Denied"), notApplied),
				neverBegan: notice(outcomeRow("Stopped before it started")),
				interrupted: notice(outcomeRow("Stopped")),
				write: notice(errorRow("EACCES: denied"), notApplied),
			},
		);
	});
});
