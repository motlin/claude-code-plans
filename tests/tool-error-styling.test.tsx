// @vitest-environment jsdom

import {cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {EditRenderer} from "../src/components/tool-renderers/edit-renderer";
import {GlobRenderer} from "../src/components/tool-renderers/glob-renderer";
import {GrepRenderer} from "../src/components/tool-renderers/grep-renderer";
import {ReadRenderer} from "../src/components/tool-renderers/read-renderer";
import {ErrorBorder, KeyValueCard} from "../src/components/tool-renderers/shared";
import type {ClientToolCall} from "../src/components/tool-renderers/types";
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

	it("swaps the Read code card for a plain danger-red body when the read failed", () =>
	{
		const {container} = render(
			<ReadRenderer
				toolCall={failedCall(
					"Read",
					{
						file_path: "/test/alice.ts",
					},
					"File does not exist.",
				)}
			/>,
		);
		const body = firstCapped(container);

		expect(
			{
				bodyClass: body?.className,
				text: body?.textContent,
				gutters: container.querySelectorAll("[data-gutter]").length,
				rails: railCount(container),
			},
		).toStrictEqual(
			{
				bodyClass: `${MASKED_CAP} text-code font-mono whitespace-pre-wrap break-all ${DANGER}`,
				text: "File does not exist.",
				gutters: 0,
				rails: 0,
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
